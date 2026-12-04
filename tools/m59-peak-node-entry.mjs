import { checkedExitCandidates } from './m59-checked-exit-candidates.mjs';
import { cutFineRailAsync } from './m59-fine-rail.mjs';
import { protocolToClient } from './m59-finepos.mjs';
import { roomExitSquares } from './m59-map.mjs';
import { coalesceCheckedRailLeg } from './m59-rail-coalesce.mjs';
import { walkCheckedRail } from './m59-rail-walk.mjs';

export const PEAK_ROOM = 515;
export const HILLS_ROOM = 516;

// The coarse r1c19 anchor straddles two shelves. Cut from the real body to
// a published fine opening, then let the existing checked mover cross it.
export async function enterPeakFromHills(session, { deadline, isInterrupted = () => false,
  bodyStallMs = 60000, bodyStallAttempts = 3 }, {
  cut = cutFineRailAsync, walk = walkCheckedRail, now = Date.now,
} = {}) {
  const client = session.need();
  const { id: sourceId } = client.room;
  const socket = client.sock, body = client.selfId, generation = session.movementGeneration;
  const geo = session.world.geometry;
  const room = () => Number(session.world.room.num);
  const remaining = () => Math.max(0,deadline-now());
  const owns = () => session.client===client && client.sock===socket && client.selfId===body &&
    !session.movementWasCancelled(generation) && !isInterrupted() && remaining()>0;
  const inHills = () => owns() && room()===HILLS_ROOM && client.room.id===sourceId && session.world.geometry===geo;
  const stopped = (reason, extra={}) => ({ arrived:false, reason, ...extra });

  if (!inHills() || !geo?.collisionReady) return stopped('peak_entry_geometry_unavailable');
  if (!await session.confirmPosition() || !inHills() || !client.self || client.self.predicted)
    return stopped('peak_entry_position_unconfirmed');

  const collision = { roomFlags:client.room.flags??0, overrideDepths:client.room.overrideDepths };
  const openings = checkedExitCandidates(session,PEAK_ROOM).filter(e=>e.kind==='edge'&&e.direction==='north');
  // A BODY PARKED BY THE LEDGE IS A BOUNDED WAIT, THEN A DIFFERENT LINE. Animal waited out the
  // whole 600 s leg budget twice at 516 r5c42 (2026-12-04: 1409 and 2176 body waits, 203/260 then
  // 1/58 aims, health full throughout) and nothing recorded what was in the way. The offline
  // geometry proves every chord of that rail, so it was a body. Collision is 2D (CLAUDE.md), so a
  // monster below the ledge that cannot climb to us blocks the rail and has no reason to leave
  // while we wait; that is the leading reading, and the stall now NAMES the blockers so the next
  // receipt can confirm or refute it. Each stall re-cuts from the actual body with the blockers'
  // squares avoided; the stalls ride the reply.
  const stalls = [], blocked = new Set();
  for (let attempt = 0; attempt < bodyStallAttempts; attempt++) {
    if (attempt>0 && (!await session.confirmPosition() || !inHills() || !client.self || client.self.predicted))
      return stopped('peak_entry_position_unconfirmed',{stalls});
    const from = { ...client.self, confirmed:true };
    const base = roomExitSquares(session.world.map.rooms[HILLS_ROOM],{
      rows:geo.rows, cols:geo.cols, to:PEAK_ROOM, includeInland:true, from,
    });
    // The ordinary arrival from Druid Hills starts in the south boundary cell.
    // The rail remains in the room while the body steps away from that cell.
    base.delete(`${from.row},${from.col}`);
    // Around the named blockers first; where the ledge leaves no other line, the same line
    // again, which is one more bounded wait rather than a verdict.
    const variants = blocked.size ? [new Set([...base,...blocked]),base] : [base];
    for (const v of variants) v.delete(`${from.row},${from.col}`);
    const distance = e => Math.hypot(from.x-e.fine_stand_on.x,from.y-e.fine_stand_on.y);
    const preferred = e => e.stand_on.col===20 ? 0 : 1;
    const ordered = [...openings].sort((a,b)=>preferred(a)-preferred(b)||distance(a)-distance(b));
    let walked = null;
    for (const avoid of variants) {
      if (walked) break;
      for (const opening of ordered) {
        if (!inHills()) return stopped('peak_entry_interrupted',{stalls});
        const goal = opening.fine_stand_on;
        const budget = Math.min(3500,remaining());
        const rail = await cut(geo,from,goal,{
          ...collision, avoidSquares:avoid, maxMs:budget,
        },{cancelled:()=>!inHills(),timeoutMs:Math.min(remaining(),budget+1000)});
        if (!inHills()) return stopped('peak_entry_interrupted',{stalls});
        if (!rail.ok || !rail.bridgeOk || rail.partial || !rail.waypoints?.length) continue;
        const end = rail.waypoints.at(-1), target = protocolToClient(goal);
        const gap = Math.hypot(end.x-target.x,end.y-target.y);
        if (gap>128) continue;
        const bridge = gap>0.05&&geo.traceFineMoveClient(end.x,end.y,target.x,target.y,{...collision,slide:false});
        if (gap>0.05&&(!bridge?.arrived||bridge.blocked||Math.hypot(bridge.x-target.x,bridge.y-target.y)>0.05)) continue;
        const waypoints = gap>0.05?[...rail.waypoints,target]:rail.waypoints;
        const leg = coalesceCheckedRailLeg(geo,{kind:'walk',waypoints},{avoidSquares:avoid,maxDistance:64});
        const exit = {to:PEAK_ROOM,row:opening.stand_on.row,col:opening.stand_on.col};
        const crossed = await walk(session,{room:HILLS_ROOM,leg,exit,bodyDetour:true,bodyStallMs,timeoutMs:remaining()});
        walked = {exit,crossed,around:avoid!==base};
        break;
      }
    }
    if (!walked) return stopped(openings.length?(stalls.length?'peak_entry_body_stall':'peak_entry_rail_not_proved'):'peak_entry_opening_not_published',{stalls});
    const {exit,crossed} = walked;
    if (crossed.reason==='rail_body_stall' && !crossed.left_room && owns() && room()===HILLS_ROOM) {
      stalls.push({at:crossed.position??null,stalled_ms:crossed.stalled_ms??null,around_blockers:walked.around,blockers:crossed.blockers??[]});
      for (const b of crossed.blockers??[]) {
        const r = Number.isInteger(b.row)?b.row:Math.floor(b.y/64), c = Number.isInteger(b.col)?b.col:Math.floor(b.x/64);
        for (let dr=-1;dr<=1;dr++) for (let dc=-1;dc<=1;dc++) blocked.add(`${r+dr},${c+dc}`);
      }
      continue;
    }
    if (!crossed.arrived || !crossed.left_room || !owns() || room()!==PEAK_ROOM)
      return stopped(crossed.reason??crossed.crossing?.reason??'peak_entry_crossing_unconfirmed',{exit,crossed,stalls});
    if (!await session.confirmPosition() || !owns() || room()!==PEAK_ROOM || !client.self || client.self.predicted)
      return stopped('peak_entry_landing_unconfirmed',{exit,crossed,stalls});
    const {row,col,x,y}=client.self;
    return {arrived:true,exit,opening:exit&&openings.find(o=>o.stand_on.row===exit.row&&o.stand_on.col===exit.col)?.fine_stand_on,landing:{room:PEAK_ROOM,row,col,x,y},crossed,...(stalls.length?{stalls}:{})};
  }
  return stopped('peak_entry_body_stall',{stalls});
}
