// A MOVE ORDER TO A SQUARE IN THIS ROOM, WHICHEVER PART OF THE ROOM THE SQUARE IS IN.
//
//   import { navigateTo } from './m59-navigate.mjs';
//   await navigateTo(session, { row, col }, { movementGeneration, controlToken });
//   node tools/m59-navigate-test.mjs          offline, fakes of the session and the real room 38/39 book
//
// `walkTo` plans on one floor. A room number is not one floor: Castle Victoria (38) is a hall and
// four chambers joined only by eight `go` exits back into 38, and its upstairs (39) is two halves
// joined only by going down to 38 and up the other stair. Asked for a square on the other side,
// `walkTo` fell back to a plan with collision off and walked into the wall (measured offline: 38
// r15c17 -> r5c32 answered `movement_deviation` after 3 packets; the fine walker spent 570 packets
// and 289 s and "ran out of steps"). The doors that join the parts were already modelled
// (`sameRoomDoorPlan`, `crossSameRoomDoor`) and nothing on the walk path asked them.
//
// So a walk asks the room connector graph first (m59-roomnav.mjs). In a room that needs nothing --
// 229 of 264 -- that is one Map lookup and the walk is exactly the walk it always was. Otherwise
// it crosses the first connector the plan names, re-plans from where the body actually landed, and
// walks the last leg with the ordinary walker. One leg at a time, because a door lands within two
// squares of where the map says and the next plan should start from the body, not from the map.
//
// WHAT IT WILL NOT DO, BY NAME:
//   - leave the room under a confinement that does not include the bridge's room
//     (`bridge_not_permitted`), or into a room this session has barred;
//   - leave the room at all when the caller passes `allowBridge: false` or a `beforeMutation`
//     lease check (a lease-checked walk is a walk inside one room by contract);
//   - try one door twice: a door that refused is avoided and the plan asked again, and when no
//     plan remains the answer says which doors refused (`connectors_exhausted`).
//
// SWITCH: `M59_ROOM_NAV=off` in the keeper's environment, or keeper policy `roomNav: false`, and
// every walk is `walkTo` again. COORDINATES: geometry `(row,col)` squares, fine points in KOD
// units (64 to the square), exactly as `client.self` carries them.
import { loadRoomNav, roomNavNeeded, planRoomNav } from './m59-roomnav.mjs';

const MAX_LEGS = 6;

// `policy` is the keeper's (Session.navigateTo hands it over); `roomNav: false` there turns it off
// for one character, live, through the ordinary keeper /policy push.
export function roomNavEnabled(policy = null) {
  const env = String(process.env.M59_ROOM_NAV ?? '').trim().toLowerCase();
  if (env === 'off' || env === '0' || env === 'false') return false;
  return !(policy && policy.roomNav === false);
}

// The rooms a bridge may pass through: inside the confinement when there is one, never a room this
// session has barred. Read live, because both change while a walk is in progress.
export function bridgeRoomPermitted(session, extra = null) {
  return roomNum => {
    const n = Number(roomNum);
    if (typeof extra === 'function' && !extra(n)) return false;
    let confine = null;
    try { confine = typeof session?.edgeConfinement === 'function' ? session.edgeConfinement() : null; } catch { confine = null; }
    if (Array.isArray(confine) && confine.length && !confine.map(Number).includes(n)) return false;
    if (session?.barredRooms?.has?.(n)) return false;
    return true;
  };
}

async function settleRoom(s) {
  const c = s.client;
  if (!c || typeof c.roomContents !== 'function') return;
  const before = c.evSeq;
  try {
    await s.pacer?.submit?.('read', () => c.roomContents());
    await c.waitFor?.({ since: before, kinds: ['room-contents'], timeoutMs: 2500 });
  } catch { /* a slow read is not a failed crossing; the room number is checked below */ }
}

/**
 * Leave by one of `leg.leave` into `leg.viaRoom`, then come back by one of `leg.back`. Both halves
 * `exact`: these doors were chosen for where they LAND, and the baked anchor for 38 -> 39 lands on
 * the other half (that is the bug that sent travel to the wrong stair). Reads the room back after
 * each door; a door that lands anywhere unexpected ends the leg and says where it went.
 */
export async function crossRoomBridge(s, leg, { movementGeneration = s.movementGeneration, controlToken } = {}) {
  const fromRoom = Number(s.world?.room?.num ?? NaN);
  const cancelled = () => typeof s.movementWasCancelled === 'function' && s.movementWasCancelled(movementGeneration, controlToken);
  const matching = (doors, to) => (s.world?.exits?.() ?? []).filter(e => e?.kind === 'go' && Number(e.to) === Number(to)
    && e.stand_on && doors.some(d => d.row === e.stand_on.row && d.col === e.stand_on.col));
  const out = matching(leg.leave, leg.viaRoom);
  if (!out.length) return { crossed: false, reason: 'bridge_door_not_offered',
    note: `none of ${leg.leave.map(d => `r${d.row}c${d.col}`).join(' ')} is a live exit to ${leg.viaRoom} from here` };
  let r = await s.leaveViaAny(out, { movementGeneration, controlToken, exact: true })
    .catch(e => ({ left: false, reason: e?.message ?? String(e) }));
  if (cancelled() || r?.cancelled) return { crossed: false, cancelled: true, reason: 'movement cancelled' };
  if (!r?.left) return { crossed: false, reason: r?.reason ?? 'bridge_leave_failed', leave: r?.tried ?? null };
  await settleRoom(s);
  const mid = Number(s.world?.room?.num ?? NaN);
  if (mid !== Number(leg.viaRoom))
    return { crossed: false, left_room: true, room: mid,
             reason: `the bridge's first door arrived in ${s.world?.room?.name ?? mid}, not ${leg.viaName ?? leg.viaRoom}` };
  const back = matching(leg.back, fromRoom);
  if (!back.length) return { crossed: false, left_room: true, room: mid, reason: 'bridge_return_not_offered',
    note: `in ${leg.viaName ?? mid}, and none of its doors back lands on the wanted side` };
  r = await s.leaveViaAny(back, { movementGeneration, controlToken, exact: true })
    .catch(e => ({ left: false, reason: e?.message ?? String(e) }));
  if (cancelled() || r?.cancelled) return { crossed: false, cancelled: true, left_room: true, room: mid, reason: 'movement cancelled' };
  if (!r?.left) return { crossed: false, left_room: true, room: mid, reason: r?.reason ?? 'bridge_return_failed' };
  await settleRoom(s);
  const end = Number(s.world?.room?.num ?? NaN);
  if (end !== fromRoom)
    return { crossed: false, left_room: true, room: end, reason: `the bridge's return door arrived in ${s.world?.room?.name ?? end}` };
  const me = s.client?.self;
  return { crossed: true, at: me ? { row: me.row, col: me.col } : null };
}

/**
 * Walk to `target` ({row, col}, optionally {x, y} in KOD units for a fine arrival) in the room the
 * body is in, through whatever internal doors and out-and-back bridges join its part of the floor
 * to the target's. The answer is the final walk's answer, plus `planner` ('walk' | 'roomnav' |
 * 'fine-proof'), `via` (the connectors crossed, in order) and, on a refusal, `nav`.
 */
export async function navigateTo(s, target, {
  movementGeneration = s.movementGeneration,
  controlToken,
  beforeMutation = null,
  allowBridge = true,
  roomPermitted = null,
  maxLegs = MAX_LEGS,
  policy = null,                     // the keeper's policy, for the per-character switch
  fine = null,                       // true: the last leg is walkFine to target.x/y; null: when x/y are given
  walkOptions = {},
  fineOptions = {},
  log = (line) => console.log(line),
  deps = {},
} = {}) {
  const load = deps.loadRoomNav ?? loadRoomNav;
  const plan = deps.planRoomNav ?? planRoomNav;
  const needed = deps.roomNavNeeded ?? roomNavNeeded;
  const want = { row: Number(target?.row), col: Number(target?.col) };
  const hasFine = Number.isFinite(Number(target?.x)) && Number.isFinite(Number(target?.y));
  const useFine = fine === true || (fine == null && hasFine);
  if (useFine && !hasFine) return { arrived: false, reason: 'fine_target_needs_x_y' };
  if (!useFine && !(Number.isFinite(want.row) && Number.isFinite(want.col)))
    return { arrived: false, reason: 'target_needs_row_col' };
  // A fine target still needs its square for the plan.
  if (useFine && !(Number.isFinite(want.row) && Number.isFinite(want.col))) {
    want.row = Math.floor(Number(target.y) / 64); want.col = Math.floor(Number(target.x) / 64);
  }
  const cancelled = () => typeof s.movementWasCancelled === 'function' && s.movementWasCancelled(movementGeneration, controlToken);
  const finalWalk = async (extra) => {
    const r = useFine
      ? await s.walkFine(Number(target.x), Number(target.y), { movementGeneration, controlToken, ...fineOptions })
      : await s.walkTo(want.col, want.row, { movementGeneration, controlToken, beforeMutation, ...walkOptions });
    return { ...(r ?? {}), ...extra };
  };

  const room = s.world?.room;
  const map = s.world?.map;
  const roomNum = Number(room?.num ?? NaN);
  if (!roomNavEnabled(policy) || !map || !Number.isFinite(roomNum)) return finalWalk({ planner: 'walk' });
  let book = null;
  try { book = load({ mapManifest: map.geometryManifestSha256 ?? null }); } catch { book = null; }
  // THE FAST PATH: a fresh book that does not list this room says the room is one floor.
  if (book && !book.stale && !needed(book, roomNum)) return finalWalk({ planner: 'walk' });

  const bridges = allowBridge && typeof beforeMutation !== 'function';
  const permitted = bridgeRoomPermitted(s, roomPermitted);
  const avoidDoors = new Set();
  const via = [], refused = [];
  let source = null;
  for (let legs = 0; legs <= maxLegs; legs++) {
    if (cancelled()) return { arrived: false, cancelled: true, reason: 'movement cancelled', planner: source, via };
    if (Number(s.world?.room?.num ?? NaN) !== roomNum)
      return { arrived: false, left_room: true, reason: `the body is in ${s.world?.room?.name ?? '?'} now`, planner: source, via };
    const me = s.client?.self;
    if (!me) return { arrived: false, reason: 'own_position_unknown', planner: source, via };
    let p;
    try {
      p = plan(map, roomNum, s.world?.geometry ?? null, { row: me.row, col: me.col, x: me.x, y: me.y }, want,
               { book, allowBridge: bridges, roomPermitted: permitted, avoidDoors });
    } catch (e) { p = { verdict: 'walk', source: 'error', error: e?.message }; }
    source = p.source ?? source;
    if (p.verdict === 'walk') {
      if (via.length) log(`[roomnav] ${s.name ?? '?'} room ${roomNum}: ${via.length} connector(s) crossed, walking the last leg to r${want.row}c${want.col}`);
      return finalWalk({ planner: via.length ? source : 'walk', via });
    }
    if (p.verdict === 'none') {
      const why = p.reason === 'bridge_not_permitted' && !bridges ? 'bridge_not_allowed' : p.reason;
      log(`[roomnav] ${s.name ?? '?'} room ${roomNum}: no way to r${want.row}c${want.col} from r${me.row}c${me.col} (${why}${p.viaRoom != null ? `, via ${p.viaRoom}` : ''})`);
      return { arrived: false, refused: true, reason: refused.length ? 'connectors_exhausted' : why, planner: source, via,
               nav: { verdict: 'none', reason: why, via_room: p.viaRoom ?? null, refused,
                      from: { row: me.row, col: me.col }, to: want } };
    }
    if (legs === maxLegs) break;
    const leg = p.legs[0];
    if (leg.kind === 'door') {
      const d = leg.door;
      log(`[roomnav] ${s.name ?? '?'} room ${roomNum}: internal door r${d.row}c${d.col} -> r${d.arriveRow}c${d.arriveCol} toward r${want.row}c${want.col}`);
      const r = await s.crossSameRoomDoor(d, { movementGeneration, controlToken })
        .catch(e => ({ crossed: false, reason: e?.message ?? String(e) }));
      if (r?.cancelled || cancelled()) return { arrived: false, cancelled: true, reason: 'movement cancelled', planner: source, via };
      if (r?.left_room) return { arrived: false, left_room: true, reason: r.reason, planner: source, via };
      if (r?.crossed) { via.push({ kind: 'door', row: d.row, col: d.col, at: r.at ?? null }); continue; }
      refused.push({ kind: 'door', row: d.row, col: d.col, reason: r?.reason ?? null });
      avoidDoors.add(`${d.row},${d.col}`);
      continue;
    }
    if (leg.kind === 'bridge') {
      log(`[roomnav] ${s.name ?? '?'} room ${roomNum}: bridge via ${leg.viaRoom} (${leg.viaName ?? ''}) toward r${want.row}c${want.col}`);
      const r = await crossRoomBridge(s, leg, { movementGeneration, controlToken });
      if (r?.cancelled || cancelled()) return { arrived: false, cancelled: true, reason: 'movement cancelled', planner: source, via };
      if (r?.left_room) return { arrived: false, left_room: true, reason: r.reason, room: r.room ?? null, planner: source, via };
      if (r?.crossed) { via.push({ kind: 'bridge', via_room: leg.viaRoom, at: r.at ?? null }); continue; }
      refused.push({ kind: 'bridge', via_room: leg.viaRoom, reason: r?.reason ?? null });
      for (const l of leg.leave) avoidDoors.add(`${l.row},${l.col}`);
      continue;
    }
    // A leg kind this build does not execute: walk, and let the walker say what it found.
    return finalWalk({ planner: source, via, nav: { unexecuted_leg: leg.kind } });
  }
  return { arrived: false, refused: true, reason: 'too_many_connectors', planner: source, via, nav: { refused } };
}

