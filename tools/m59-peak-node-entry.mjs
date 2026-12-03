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
export async function enterPeakFromHills(session, { deadline, isInterrupted = () => false }, {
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

  const from = { ...client.self, confirmed:true };
  const avoid = roomExitSquares(session.world.map.rooms[HILLS_ROOM],{
    rows:geo.rows, cols:geo.cols, to:PEAK_ROOM, includeInland:true, from,
  });
  // The ordinary arrival from Druid Hills starts in the south boundary cell.
  // The rail remains in the room while the body steps away from that cell.
  avoid.delete(`${from.row},${from.col}`);
  const openings = checkedExitCandidates(session,PEAK_ROOM).filter(e=>e.kind==='edge'&&e.direction==='north');
  const collision = { roomFlags:client.room.flags??0, overrideDepths:client.room.overrideDepths };
  const distance = e => Math.hypot(from.x-e.fine_stand_on.x,from.y-e.fine_stand_on.y);
  const preferred = e => e.stand_on.col===20 ? 0 : 1;
  openings.sort((a,b)=>preferred(a)-preferred(b)||distance(a)-distance(b));

  for (const opening of openings) {
    if (!inHills()) return stopped('peak_entry_interrupted');
    const goal = opening.fine_stand_on;
    const budget = Math.min(3500,remaining());
    const rail = await cut(geo,from,goal,{
      ...collision, avoidSquares:avoid, maxMs:budget,
    },{cancelled:()=>!inHills(),timeoutMs:Math.min(remaining(),budget+1000)});
    if (!inHills()) return stopped('peak_entry_interrupted');
    if (!rail.ok || !rail.bridgeOk || rail.partial || !rail.waypoints?.length) continue;
    const end = rail.waypoints.at(-1), target = protocolToClient(goal);
    const gap = Math.hypot(end.x-target.x,end.y-target.y);
    if (gap>128) continue;
    const bridge = gap>0.05&&geo.traceFineMoveClient(end.x,end.y,target.x,target.y,{...collision,slide:false});
    if (gap>0.05&&(!bridge?.arrived||bridge.blocked||Math.hypot(bridge.x-target.x,bridge.y-target.y)>0.05)) continue;
    const waypoints = gap>0.05?[...rail.waypoints,target]:rail.waypoints;
    const leg = coalesceCheckedRailLeg(geo,{kind:'walk',waypoints},{avoidSquares:avoid,maxDistance:64});
    const exit = {to:PEAK_ROOM,row:opening.stand_on.row,col:opening.stand_on.col};
    const crossed = await walk(session,{room:HILLS_ROOM,leg,exit,bodyDetour:true,timeoutMs:remaining()});
    if (!crossed.arrived || !crossed.left_room || !owns() || room()!==PEAK_ROOM)
      return stopped(crossed.reason??crossed.crossing?.reason??'peak_entry_crossing_unconfirmed',{exit,crossed});
    if (!await session.confirmPosition() || !owns() || room()!==PEAK_ROOM || !client.self || client.self.predicted)
      return stopped('peak_entry_landing_unconfirmed',{exit,crossed});
    const {row,col,x,y}=client.self;
    return {arrived:true,exit,opening:goal,landing:{room:PEAK_ROOM,row,col,x,y},crossed};
  }
  return stopped(openings.length?'peak_entry_rail_not_proved':'peak_entry_opening_not_published');
}
