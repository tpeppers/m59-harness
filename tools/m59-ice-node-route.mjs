// Room 750's two doors have different triggers and clocks. Use the checked
// maze rails and prepare each crossing before waiting for its live opening.
import { readFileSync } from 'node:fs';
import { ceilingPassableKod, previewOpenedDoor } from './m59-ceiling-doors.mjs';
import { cutFineRailAsync } from './m59-fine-rail.mjs';
import { clientToProtocol, protocolToClient } from './m59-finepos.mjs';
import { meldVerdict } from './m59-nodecheck.mjs';
import { walkCheckedRail } from './m59-rail-walk.mjs';

const book = JSON.parse(readFileSync(new URL('../substrate/m59-ice-node-rails.json', import.meta.url), 'utf8'));
const room = 750;
const chamber = { row: 25, col: 20 };
const entrance = { row: 46, col: 25 };
const manaStage = { x: 20992, y: 25088 };
const manaFooting = { x: 22016, y: 25088 };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const floor = (geo, point) => geo.floorBaseAtClient(point.x, point.y, geo.leafAtClient(point.x, point.y));
const sameSquare = (a, b) => a?.row === b.row && a?.col === b.col;
const fits = (geo, a, b, movement = {}) => {
  if (distance(a,b) < 0.01) return Number.isFinite(floor(geo,a));
  const trace = geo.traceFineMoveClient(a.x, a.y, b.x, b.y, { ...movement, slide: false });
  return trace?.arrived === true && !trace.blocked && distance(trace, b) < 0.05;
};

export function iceNodeRail(geo, label) {
  const points = book.legs[label];
  if (geo?.security !== book.security || !points?.length) return null;
  if (!points.slice(1).every((p, index) => fits(geo, points[index], p))) return null;
  return { kind: 'walk', waypoints: points };
}

// Sector packets announce the destination. The native KOD door opens for two
// seconds from the event and reaches body clearance before that window ends.
export function iceManaWindow(observation, clearance, now = Date.now()) {
  if (observation?.type !== 5 || observation.height !== 510 || !Number.isFinite(observation.at) ||
      !Number.isFinite(observation.speed) || observation.speed < 0 || observation.at > now) return null;
  const deadline = observation.at + 2000;
  const from = observation.from ?? 380;
  if (!Number.isFinite(clearance) || clearance <= 380 || clearance >= 510 || from < 380 || from > 510) return null;
  const passableAt = observation.at + (observation.speed === 0 ? 0 :
    Math.ceil(Math.max(0, clearance - from) * 1000 / observation.speed) + 100);
  return passableAt < deadline && now < deadline ? { passableAt, deadline } : null;
}

export async function runIceNodeRoute(session, { mode = 'approach', maxMs = 600000, isInterrupted = () => false } = {}) {
  if (!['approach','return','meld'].includes(mode) || !Number.isFinite(maxMs) || maxMs <= 0)
    throw Error('invalid Ice Cave route request');
  const client = session.need();
  const roomId = client.room.id;
  const socket = client.sock;
  const bodyId = client.selfId;
  const generation = session.movementGeneration;
  const deadline = Date.now() + Math.min(maxMs, 600000);
  const position = () => {
    const p = client.self;
    return p ? { room: session.world?.room?.num, row: p.row, col: p.col, x: p.x, y: p.y } : null;
  };
  const result = (status, reason, extra = {}) => ({
    arrived: ['approached','returned','melded','already','awaiting_mana_gate'].includes(status),
    status, reason, position: position(), ...extra,
  });
  const current = () => session.client === client && client.sock === socket && client.selfId === bodyId && client.room.id === roomId &&
    Number(session.world?.room?.num) === room && !session.movementWasCancelled(generation) && !isInterrupted();
  const interrupted = () => !current() || Date.now() >= deadline;
  const geo = () => session.world?.geometry;
  const observed = () => client.room.sectorHeights ?? new Map();
  const confirm = async () => !interrupted() && !!await session.confirmPosition() && !interrupted() && !client.self?.predicted;
  const body = () => protocolToClient(client.self);
  const remaining = () => Math.max(0, deadline - Date.now());
  const movement = () => ({ roomFlags: client.room.flags ?? 0, overrideDepths: client.room.overrideDepths });

  async function walk(leg) {
    if (interrupted()) return { arrived: false, reason: 'ice_route_interrupted' };
    return walkCheckedRail(session, { room, leg, timeoutMs: remaining(), bodyDetour: false });
  }

  async function useStone() {
    const atStone = () => [...(client.room.objects?.values() ?? [])].filter(o => o.row === 25 && o.col === 23 &&
      /mana node/i.test(client.rsc?.get(o.nameRsc) ?? o.name ?? ''));
    const stones = atStone();
    if (stones.length !== 1) return result('refused','ice_mana_node_absent_or_ambiguous');
    const stoneId = stones[0].id;
    const since = client.evSeq;
    let sent = false;
    await session.pacer.submit('act', () => {
      const live = atStone();
      if (interrupted() || client.self?.predicted || distance(body(),manaFooting) > 48 ||
          live.length !== 1 || live[0].id !== stoneId) return;
      client.activate(stoneId);
      sent = true;
    });
    if (!sent) return result('refused','ice_mana_node_activation_not_sent');
    const isVerdict = e => !['unrelated','silent','ambiguous'].includes(meldVerdict(e.text).verdict);
    const reply = await client.waitFor({ since, kinds:['message'], timeoutMs:Math.min(2500,remaining()), match:isVerdict });
    const evidence = (reply?.events ?? []).find(isVerdict);
    if (!evidence) return result('refused','ice_mana_node_activation_unconfirmed',{activationSent:true});
    const activation = meldVerdict(evidence.text);
    return result(activation.verdict,activation.why,{activation});
  }

  function nearbyBoard(leg) {
    const here = body();
    const g = geo();
    const height = floor(g, here);
    const scored = leg.waypoints.map((point, index) => ({ point, index, gap: distance(point, here) }));
    return scored.filter(o => o.gap <= 2048 && Math.abs(floor(g,o.point)-height) <= 384)
      .sort((a,b) => a.gap-b.gap || b.index-a.index)
      .find(o => fits(g, here, o.point, movement()));
  }

  async function board(leg) {
    const join = nearbyBoard(leg);
    if (join) return walk({ kind: 'walk', waypoints: leg.waypoints.slice(join.index) });
    const target = leg.waypoints[0];
    const cut = await cutFineRailAsync(geo(), client.self, clientToProtocol(target), {
      ...movement(), maxMs: Math.min(4000,remaining()), objects:client.room.objects, selfId:client.selfId,
    }, { cancelled: interrupted, timeoutMs: Math.min(6000,remaining()) });
    if (!cut.ok || !cut.bridgeOk || distance(cut.waypoints.at(-1),target) > 128)
      return { arrived:false, reason:cut.why ?? cut.reason ?? 'ice_rail_boarding_unproved' };
    const approach = await walk({ kind: 'walk', waypoints: [...cut.waypoints, target] });
    return approach.arrived ? walk(leg) : approach;
  }

  // Reserve only the short throat for the timed part. The remaining corridor
  // is walked normally after the last edge that needs the lifted ceiling.
  async function throughFirstDoor(label, split) {
    const preview = previewOpenedDoor(session.world.map, room, 1, { observed: observed() });
    const leg = preview && iceNodeRail(preview.geometry, label);
    if (!leg) return { arrived:false, reason:'ice_first_door_preview_unproved' };
    if (distance(body(),leg.waypoints[0]) > 48 ||
        !fits(preview.geometry, body(), leg.waypoints[1], movement()))
      return { arrived:false, reason:'ice_first_door_origin_unconfirmed' };
    const opened = await session.openOperableDoor({ movementGeneration:generation, isInterrupted:interrupted });
    if (!opened.opened || opened.sector !== 1 || interrupted()) return { arrived:false, reason:opened.reason ?? 'ice_first_door_closed' };
    const event = observed().get(1);
    const expiry = event?.at + 10000;
    const gateCurrent = () => !interrupted() && observed().get(1)?.at === event?.at &&
      event?.type === 5 && event.height === 448 && Date.now() < expiry;
    for (const p of leg.waypoints.slice(1,split+1)) {
      if (!gateCurrent()) return { arrived:false, reason:'ice_first_door_window_expired' };
      const aim = clientToProtocol(p);
      if (distance(client.self,aim) < 0.01) continue;
      const move = await session.stepFine(aim.x,aim.y,{ bodyDetour:true,movementGeneration:generation,beforeMutation:gateCurrent });
      if (!move.moved || move.left_room) return { arrived:false, reason:move.reason ?? 'ice_first_door_crossing_refused' };
    }
    return walk({ kind:'walk', waypoints:leg.waypoints.slice(split+1) });
  }

  if (Number(session.world?.room?.num) !== room || !geo()?.collisionReady || geo().security !== book.security)
    return result('refused','ice_room_or_geometry_mismatch');
  if (!await confirm()) return result('refused','ice_position_unconfirmed');
  const doorApproach = iceNodeRail(geo(),'door-approach');
  const returnDoor = iceNodeRail(geo(),'return-door');
  if (!doorApproach || !returnDoor) return result('refused','ice_maze_rail_unproved');

  if (mode === 'return') {
    if (sameSquare(client.self, entrance)) return result('returned',null);
    if (distance(body(),manaFooting) <= 48) {
      const aim = clientToProtocol(manaStage);
      const leftRing = await session.stepFine(aim.x,aim.y,{bodyDetour:true,movementGeneration:generation,beforeMutation:()=>!interrupted()});
      if (!leftRing.moved || leftRing.left_room || !await confirm() || distance(body(),manaStage) > 48)
        return result('refused',leftRing.reason ?? 'ice_mana_gate_return_unconfirmed');
    }
    if (nearbyBoard(returnDoor)) {
      const staged = await board(returnDoor);
      if (!staged.arrived || !await confirm()) return result('refused',staged.reason ?? 'ice_inside_trigger_unconfirmed');
      const back = await throughFirstDoor('return',4);
      return back.arrived && await confirm() && sameSquare(client.self,entrance)
        ? result('returned',null) : result('refused',back.reason ?? 'ice_entrance_unconfirmed');
    }
    const maze = { kind:'walk', waypoints:book.legs.return.slice(4) };
    const back = await board(maze);
    return back.arrived && await confirm() && sameSquare(client.self,entrance)
      ? result('returned',null) : result('refused',back.reason ?? 'ice_entrance_unconfirmed');
  }

  if (mode === 'meld' && distance(body(),manaFooting) <= 48) return useStone();
  if (!sameSquare(client.self,chamber)) {
    const inside = nearbyBoard(returnDoor);
    const walkIn = iceNodeRail(geo(),'node-approach');
    const suffix = walkIn ?? { kind:'walk', waypoints:book.legs['node-approach'].slice(4) };
    let approached;
    if (inside || nearbyBoard(suffix)) approached = await board(suffix);
    else {
      const staged = await board(doorApproach);
      if (!staged.arrived || !await confirm()) return result('refused',staged.reason ?? 'ice_outside_trigger_unconfirmed');
      approached = await throughFirstDoor('node-approach',4);
    }
    if (!approached.arrived || !await confirm() || !sameSquare(client.self,chamber))
      return result('refused',approached.reason ?? 'ice_chamber_unconfirmed');
  }
  if (mode === 'approach') return result('approached',null);

  const stage = await board({kind:'walk',waypoints:[manaStage]});
  if (!stage.arrived || !await confirm() || distance(body(),manaStage) > 48)
    return result('refused',stage.reason ?? 'ice_mana_gate_stage_unconfirmed');
  const manaPreview = previewOpenedDoor(session.world.map,room,2,{observed:observed()});
  const clearance = ceilingPassableKod(session.world.map,room,2,{geometry:geo()});
  if (!manaPreview || !fits(manaPreview.geometry,body(),manaFooting,movement()))
    return result('refused','ice_mana_gate_crossing_unproved');

  let gate, window;
  while (!interrupted()) {
    gate = observed().get(2);
    window = iceManaWindow(gate,clearance);
    if (window && Date.now() >= window.passableAt && window.deadline - Date.now() > 350) break;
    await sleep(Math.min(25,remaining()));
  }
  if (interrupted()) return result(current()?'awaiting_mana_gate':'refused',current()?'ice_mana_gate_not_observed':'ice_route_interrupted');
  const gateCurrent = () => !interrupted() && observed().get(2)?.at === gate.at &&
    observed().get(2)?.height === 510 && Date.now() < window.deadline;
  const aim = clientToProtocol(manaFooting);
  const crossing = await session.stepFine(aim.x,aim.y,{bodyDetour:true,movementGeneration:generation,beforeMutation:gateCurrent});
  if (!crossing.moved || crossing.left_room || !await confirm() || distance(body(),manaFooting) > 48)
    return result('refused',crossing.reason ?? 'ice_activation_footing_unconfirmed');
  return useStone();
}
