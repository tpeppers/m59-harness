#!/usr/bin/env node
// A MOVE ORDER IN A ROOM THAT IS SEVERAL FLOORS — offline: the real map, the real room connector
// graph, and a fake session whose doors and walks are recorders. No socket, no roster.
//
//   node tools/m59-navigate-test.mjs
//
// What it pins (tools/m59-navigate.mjs, Session.navigateTo):
//   - a room the book does not list is one walkTo call with the caller's options, and nothing else;
//   - Castle Victoria (38): hall -> chamber E crosses door r9c32 then walks; chamber B -> chamber D
//     crosses r8c4 then r9c10; a refused door is not tried twice and the next plan avoids it;
//   - Upstairs (39): west -> east leaves by the WEST stair with `exact`, comes back by the stair
//     landing EAST with `exact`, reads the room back after each, then walks the last leg;
//   - a confinement without 38, a barred 38, `allowBridge:false` and a lease-checked walk
//     (`beforeMutation`) each refuse the bridge BY NAME and send nothing;
//   - a fine target ends in walkFine; the switch (`M59_ROOM_NAV=off`, policy `roomNav:false`)
//     makes every call the bare walker;
//   - a cancel between legs stops at once.
//   - the Dragonfly Queen pen (2135, Pepe 2026-12-13): a journey's exit walk from inside the fence
//     crosses the hut bridge (r35c30 -> 2136 -> r4c2 -> r31c22) even under a confinement that does
//     not list 2136 when the body stands OUTSIDE the confinement; inside it, still refused.
import { loadMap } from './m59-map.mjs';
import { navigateTo, crossRoomBridge, roomNavEnabled, bridgeTowardExits, bridgeRoomPermitted } from './m59-navigate.mjs';

let pass = 0, fail = 0;
const ok = (what, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${what}`); }
  else { fail++; console.log(`  FAIL ${what}${extra ? ` — ${extra}` : ''}`); }
};
const j = v => JSON.stringify(v);
const map = loadMap();
const quiet = () => {};

function fakeSession(roomNum, at, { refuseDoors = [], confine = null, barred = null, bridgeLandsIn = null } = {}) {
  const calls = [];
  const s = {
    name: 'Fake', movementGeneration: 1, calls,
    world: { map, geometry: null, room: map.rooms[roomNum],
             exits() { return (this.room.goExits ?? []).map(e => ({ kind: 'go', to: e.to, stand_on: { row: e.row, col: e.col },
                                                                    arriveRow: e.arriveRow, arriveCol: e.arriveCol })); } },
    client: { self: { ...at, x: at.col * 64 + 32, y: at.row * 64 + 32 } },
    movementWasCancelled: (g) => g !== s.movementGeneration,
    edgeConfinement: () => confine,
    barredRooms: barred ? new Set(barred) : undefined,
    place(room, row, col) { s.world.room = map.rooms[room]; s.client.self = { row, col, x: col * 64 + 32, y: row * 64 + 32 }; },
    async walkTo(col, row, opts) { calls.push(['walkTo', `r${row}c${col}`, opts]); s.place(s.world.room.num, row, col); return { arrived: true }; },
    async walkFine(x, y, opts) { calls.push(['walkFine', x, y, opts]); return { arrived: true }; },
    async crossSameRoomDoor(d) {
      calls.push(['door', `r${d.row}c${d.col}`]);
      if (refuseDoors.includes(`r${d.row}c${d.col}`)) return { crossed: false, reason: 'go_did_nothing' };
      s.place(s.world.room.num, d.arriveRow, d.arriveCol);
      return { crossed: true, at: { row: d.arriveRow, col: d.arriveCol } };
    },
    async leaveViaAny(cands, opts) {
      const e = cands[0];
      calls.push(['leave', `r${e.stand_on.row}c${e.stand_on.col}->${e.to}`, !!opts?.exact]);
      const dest = bridgeLandsIn ?? e.to;
      bridgeLandsIn = null;
      s.place(dest, e.arriveRow, e.arriveCol);
      return { left: true };
    },
  };
  return s;
}
const kinds = s => s.calls.map(c => c[0] === 'walkTo' ? `walk ${c[1]}` : c[0] === 'door' ? `door ${c[1]}`
  : c[0] === 'leave' ? `leave ${c[1]}${c[2] ? ' exact' : ''}` : c[0]);

console.log('\nOne floor: the bare walker');
{
  const s = fakeSession(45, { row: 5, col: 5 });
  const r = await navigateTo(s, { row: 30, col: 30 }, { walkOptions: { maxSteps: 30, origin: 'x' }, log: quiet });
  ok('Barloque Sewers (45): one walkTo and nothing else', j(kinds(s)) === j(['walk r30c30']), j(kinds(s)));
  ok('  with the caller\'s options passed through', s.calls[0][2].maxSteps === 30 && s.calls[0][2].origin === 'x');
  ok('  planner walk', r.arrived && r.planner === 'walk', j(r));
}

console.log('\nCastle Victoria (38)');
{
  const s = fakeSession(38, { row: 13, col: 18 });
  const r = await navigateTo(s, { row: 6, col: 32 }, { log: quiet });
  ok('hall -> chamber E: door r9c32, then the walk', j(kinds(s)) === j(['door r9c32', 'walk r6c32']), j(kinds(s)));
  ok('  arrived, planner roomnav, via names the door', r.arrived && r.planner === 'roomnav' && r.via?.[0]?.row === 9 && r.via[0].col === 32, j(r));
}
{
  const s = fakeSession(38, { row: 6, col: 4 });
  await navigateTo(s, { row: 6, col: 10 }, { log: quiet });
  ok('chamber B -> chamber D: r8c4 out, r9c10 in, walk', j(kinds(s)) === j(['door r8c4', 'door r9c10', 'walk r6c10']), j(kinds(s)));
}
{
  const s = fakeSession(38, { row: 13, col: 18 }, { refuseDoors: ['r9c32'] });
  const r = await navigateTo(s, { row: 6, col: 32 }, { log: quiet });
  const doors = kinds(s).filter(k => k.startsWith('door'));
  ok('a refused door is tried once', doors.filter(d => d === 'door r9c32').length === 1, j(kinds(s)));
  ok('  and the answer is a named refusal, not a walk into the wall', !r.arrived && r.refused && !kinds(s).includes('walk r6c32'), j(r));
  ok('  carrying which doors refused', r.reason === 'connectors_exhausted' && r.nav?.refused?.[0]?.row === 9, j(r));
}
{
  const s = fakeSession(38, { row: 13, col: 18 });
  const r = await navigateTo(s, { row: 15, col: 30 }, { log: quiet });
  ok('hall -> hall: just the walk', j(kinds(s)) === j(['walk r15c30']) && r.planner === 'walk', j(kinds(s)));
}
{
  const s = fakeSession(38, { row: 13, col: 18 });
  const r = await navigateTo(s, { row: 6, col: 32, x: 32 * 64 + 10, y: 6 * 64 + 50 }, { log: quiet });
  ok('a fine target crosses the door then ends in walkFine', j(kinds(s)) === j(['door r9c32', 'walkFine']) && r.arrived, j(kinds(s)));
}
{
  const s = fakeSession(38, { row: 13, col: 18 });
  const orig = s.crossSameRoomDoor;
  s.crossSameRoomDoor = async (d) => { const r = await orig(d); s.movementGeneration++; return r; };
  const r = await navigateTo(s, { row: 6, col: 10 }, { movementGeneration: 1, log: quiet });
  ok('a cancel after a leg stops before the next', r.cancelled && !kinds(s).some(k => k.startsWith('walk')), j(r));
}

console.log('\nUpstairs in Castle Victoria (39)');
{
  const s = fakeSession(39, { row: 8, col: 20 });
  const r = await navigateTo(s, { row: 8, col: 32 }, { log: quiet });
  const k = kinds(s);
  ok('west -> east: out by the west stair (c24), exact', /^leave r[89]c24->38 exact$/.test(k[0] ?? ''), j(k));
  ok('  back by the stair landing east (38 c19), exact', /^leave r[12]c19->39 exact$/.test(k[1] ?? ''), j(k));
  ok('  then the last leg', k[2] === 'walk r8c32' && k.length === 3, j(k));
  ok('  arrived, via a bridge through 38', r.arrived && r.via?.[0]?.kind === 'bridge' && r.via[0].via_room === 38, j(r));
}
{
  const s = fakeSession(39, { row: 8, col: 32 });
  await navigateTo(s, { row: 8, col: 20 }, { log: quiet });
  const k = kinds(s);
  ok('east -> west: out by c27, back by c17', /c27->38/.test(k[0] ?? '') && /c17->39/.test(k[1] ?? ''), j(k));
}
for (const [what, setup, opts] of [
  ['a confinement without 38', { confine: [39] }, {}],
  ['38 barred for this session', { barred: [38] }, {}],
  ['allowBridge:false', {}, { allowBridge: false }],
  ['a lease-checked walk (beforeMutation)', {}, { beforeMutation: () => true }],
]) {
  const s = fakeSession(39, { row: 8, col: 20 }, setup);
  const r = await navigateTo(s, { row: 8, col: 32 }, { log: quiet, ...opts });
  ok(`${what}: refused by name, nothing sent`, !r.arrived && r.refused && /bridge_not_(permitted|allowed)/.test(r.reason) && s.calls.length === 0, j({ r, k: kinds(s) }));
}
{
  const s = fakeSession(39, { row: 8, col: 20 }, { confine: [39, 38] });
  const r = await navigateTo(s, { row: 8, col: 32 }, { log: quiet });
  ok('a confinement that includes 38 lets the bridge through', r.arrived && r.via?.[0]?.kind === 'bridge', j(r));
}
{
  const s = fakeSession(39, { row: 8, col: 20 }, { bridgeLandsIn: 40 });
  const r = await navigateTo(s, { row: 8, col: 32 }, { log: quiet });
  ok('a bridge door that lands somewhere else stops and says where', !r.arrived && r.left_room && /arrived in/.test(r.reason), j(r));
}

console.log('\nThe switch');
{
  process.env.M59_ROOM_NAV = 'off';
  const s = fakeSession(38, { row: 13, col: 18 });
  await navigateTo(s, { row: 6, col: 32 }, { log: quiet });
  ok('M59_ROOM_NAV=off: the bare walker', j(kinds(s)) === j(['walk r6c32']), j(kinds(s)));
  delete process.env.M59_ROOM_NAV;
  const t = fakeSession(38, { row: 13, col: 18 });
  await navigateTo(t, { row: 6, col: 32 }, { log: quiet, policy: { roomNav: false } });
  ok('policy roomNav:false: the bare walker', j(kinds(t)) === j(['walk r6c32']), j(kinds(t)));
  ok('on by default', roomNavEnabled(null) && roomNavEnabled({}));
}

console.log('\ncrossRoomBridge on its own');
{
  const s = fakeSession(39, { row: 8, col: 20 });
  const r = await crossRoomBridge(s, { viaRoom: 38, leave: [{ row: 50, col: 50, to: 38 }], back: [] });
  ok('a leave door the room does not offer is refused before anything walks', !r.crossed && r.reason === 'bridge_door_not_offered' && !s.calls.length, j(r));
}

console.log('\nThe Dragonfly Queen pen (2135): a journey out through the hut (2136)');
{
  const s = fakeSession(2135, { row: 37, col: 29 }, { confine: [2505] });
  const r = await bridgeTowardExits(s, [{ row: 13, col: 1 }, { row: 14, col: 2 }], { log: quiet });
  const k = kinds(s);
  ok('from the pen, confined to 2505 (outside it): out by the hut door r35c30, exact', k[0] === 'leave r35c30->2136 exact', j(k));
  ok('  back by the hut\'s west door r4c2, exact', k[1] === 'leave r4c2->2135 exact' && k.length === 2, j(k));
  ok('  crossed, landing outside the fence r31c22', r?.crossed && r.via_room === 2136 && r.at?.row === 31 && r.at?.col === 22, j(r));
}
{
  const s = fakeSession(2135, { row: 31, col: 22 }, { confine: [2505] });
  const r = await bridgeTowardExits(s, [{ row: 13, col: 1 }], { log: quiet });
  ok('outside the fence: null, nothing sent (the ordinary exit walk runs)', r === null && s.calls.length === 0, j({ r, k: kinds(s) }));
}
{
  const s = fakeSession(45, { row: 5, col: 5 });
  const r = await bridgeTowardExits(s, [{ row: 30, col: 30 }], { log: quiet });
  ok('a room the book does not list: null, nothing sent', r === null && s.calls.length === 0, j(r));
}
{
  const s = fakeSession(2135, { row: 37, col: 29 }, { confine: [2135] });
  const r = await bridgeTowardExits(s, [{ row: 13, col: 1 }], { log: quiet });
  ok('confined to 2135 itself (inside it): the hut is refused, nothing sent', r === null && s.calls.length === 0, j(r));
}
{
  const s = fakeSession(2135, { row: 37, col: 29 }, { confine: [2505] });
  const allow = bridgeRoomPermitted(s);
  ok('bridgeRoomPermitted: outside the confinement every room is permitted', allow(2136) === true);
  s.world.room = map.rooms[2505];
  ok('  inside it, a room not listed is refused', allow(2136) === false && allow(2505) === true);
  s.world.room = null;
  ok('  an unknown room fails closed', allow(2136) === false);
}
{
  process.env.M59_ROOM_NAV = 'off';
  const s = fakeSession(2135, { row: 37, col: 29 });
  const r = await bridgeTowardExits(s, [{ row: 13, col: 1 }], { log: quiet });
  delete process.env.M59_ROOM_NAV;
  ok('M59_ROOM_NAV=off: null, nothing sent', r === null && s.calls.length === 0, j(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
