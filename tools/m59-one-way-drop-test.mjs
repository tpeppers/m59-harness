#!/usr/bin/env node
// #movement OFFLINE. A ONE-WAY DROP IS NOT A ROUTE, AND THE ORC PIT IS NOT A THROUGH-ROAD.
//
// Measured 2026-12-15 (Pepe, t2): `travel 2111` from Ugol's Warren Entrance (2500) planned
// 2500 > 2509 > 2506 > 2510 > 2504 > 2505 > Ko'catan. A Tranquil Place (2509) is two floors: the
// orc pit's drain (22400, its east edge to the lair 2506 at r16c43) above the cave (20800, its
// east edge to 2500). The upper floor drops onto the lower at r53-55 and nothing climbs back. The
// strict transit pass refused that crossing, and the Hollows (2502) and room 27 as well, so the
// permissive pass took the shortest refused route: up the ledge. Forty minutes, 25 hops between
// 2500 and 2509, every failed walk asking the survival ladder for shelter.
//
// Pinned here, against the real map and the real bake:
//   - confirmedOneWay says yes for 2509 and 2510 (the pit's two drains) and NO for every
//     crossing the first audit of the rule wrongly flagged (a door is several squares; a
//     doorstep is climbed by a fine move; a declared jump is a way up);
//   - findPath's permissive pass keeps a confirmed drop and drops everything else, and says so
//     when a drop is all that is left;
//   - the pit complex is avoided in transit, so 2500 / 2509 -> 2111 goes by the Hollows.
import { loadMap, movementMapFile, findPath, AVOID_IN_TRANSIT } from './m59-map.mjs';
import { World, confirmedOneWay } from './m59-world.mjs';
import { attachStepMasks, activeRoutes, applyDoorState } from './m59-routes.mjs';

let failed = 0;
const ok = (cond, what) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

const map = loadMap(movementMapFile());
const attached = attachStepMasks(map);
if (!attached.ok) {
  console.log(`  SKIP no current routing table (${attached.why}); this test needs the bake`);
  process.exit(0);
}
const table = activeRoutes();
const ins = (room, from) => (table.rooms[room]?.anchors ?? []).filter(a => Number(a.to) === from);
const world = new World({ on() {} }, map);
const live = { transitOk: world.transitOk(), transitRefused: world.transitRefused(), crossCost: world.crossCost() };
const rooms = r => (r.hops ?? []).map(h => h.to);
const crosses = (r, a, b) => (r.hops ?? []).some(h => h.from === a && h.to === b);

console.log('\nconfirmedOneWay: the pit drains are drops');
ok(!!confirmedOneWay(map, 2509, ins(2509, 2500), 2506),
   '2509 entered from 2500 cannot walk to its door to the lair (2506)');
ok(!!confirmedOneWay(map, 2509, { row: 105, col: 41 }, 2506),
   "and neither can a body on Pepe's square, r105c41");
ok(!!confirmedOneWay(map, 2510, ins(2510, 2504), 2506),
   '2510 entered from 2504 cannot walk to its door to the lair either');
ok(confirmedOneWay(map, 2509, ins(2509, 2506), 2500) === null,
   'the other way down the same ledge is walkable, so it is not refused');

console.log('\nconfirmedOneWay: the illusion wall of the Icky Cave, asked of the floor as it stands');
const open27 = new Map([1, 2, 3, 4, 5].map(id => [id, { height: 24 }]));
ok(/Dispel Illusions/.test(confirmedOneWay(map, 27, ins(27, 2500), 587)) && /Dispel/.test(confirmedOneWay(map, 27, ins(27, 587), 2500)), 'shut, neither side of 27 walks to the other');
ok(/Dispel/.test(confirmedOneWay(map, 27, { row: 13, col: 11 }, 5)), 'and a body in the pocket does not walk to the lake');
ok(confirmedOneWay(map, 27, ins(27, 587), 5) === null && confirmedOneWay(map, 27, ins(27, 5), 587) === null, 'the doors on one side of it still join');
applyDoorState(map, 27, open27);
ok(confirmedOneWay(map, 27, ins(27, 2500), 587) === null, 'dispelled, it is no wall');
applyDoorState(map, 27, new Map());
const caves = findPath(map, 2500, 101, live);
ok(!caves.found || !crosses(caves, 27, 587), `2500 -> 101 is not planned through the shut wall (${caves.found ? rooms(caves).join(' ') : caves.reason})`);
ok(findPath(map, 27, 584, { ...live, availableFirstHops: new Set([587, 5]) }).found, 'from the east side of 27 the way out is planned as before');

console.log('\nconfirmedOneWay: what it must NOT call one-way');
ok(confirmedOneWay(map, 2502, ins(2502, 2501), 2503) === null,
   'the Hollows (2502) carries a declared jump, so its refusal stays the model\'s opinion');
ok(confirmedOneWay(map, 2000, ins(2000, 2013), 2505) === null,
   "Ko'catan's door to 2505 is judged as a whole door, not by its anchor r42c54 in a pocket");
ok(confirmedOneWay(map, 2007, ins(2007, 2000), 2014) === null,
   "the Hall of Heroes' door to 2014 is a step a fine move climbs");
ok(confirmedOneWay(map, 597, ins(597, 587), 37) === null,
   "the Twisted Wood's door to 37 is a step a fine move climbs");
ok(confirmedOneWay(map, 516, ins(516, 526), 515) === null,
   "the Hills' north edge to 515 is walked by the fine flood");
ok(confirmedOneWay(map, 2509, [], 2506) === null && confirmedOneWay(map, 99999, ins(2509, 2500), 2506) === null,
   'no start square, or no such room, is no opinion');
ok(confirmedOneWay(map, 2509, ins(2509, 2500), 2506, { budget: { ms: 0 } }) !== undefined,
   'a spent budget answers rather than throws');

console.log('\nthe pit complex is avoided in transit');
ok([2506, 2507, 2508].every(r => AVOID_IN_TRANSIT.has(r)) && AVOID_IN_TRANSIT.has(802),
   'AVOID_IN_TRANSIT holds the lair and both puzzle antechambers, and still 802');
for (const [from, to] of [[2500, 2111], [2509, 2111], [27, 2000], [2000, 2500], [2111, 2500]]) {
  const r = findPath(map, from, to, live);
  ok(r.found && !rooms(r).some(n => n === 2506 || n === 2507 || n === 2508),
     `${from} -> ${to} plans round the orc pit: ${rooms(r).join(' ')}`);
}
const pepe = findPath(map, 2500, 2111, live);
ok(rooms(pepe).slice(0, 5).join(' ') === '2501 2502 2503 2504 2505',
   '2500 -> 2111 is the Hollows transit the island route walks (2501 2502 2503 2504 2505)');
const pit = findPath(map, 2500, 2506, live);
ok(pit.found !== undefined && !crosses(pit, 2509, 2506),
   'sent to the lair BY NAME, the route still never climbs 2509\'s ledge into it');

console.log('\nfindPath: the permissive pass keeps a confirmed drop and only that');
// Without the avoid, the permissive pass must still refuse the ledge on its own evidence.
const bare = findPath(map, 2500, 2111, { ...live, avoid: new Set([802]) });
ok(bare.found && !crosses(bare, 2509, 2506), `with only 802 avoided, 2500 -> 2111 still never takes 2509 > 2506: ${rooms(bare).join(' ')}`);
const before = findPath(map, 2500, 2111, { transitOk: live.transitOk, crossCost: live.crossCost, avoid: new Set([802]) });
ok(crosses(before, 2509, 2506), 'and without transitRefused it is the route that was walked on 2026-12-15 (the regression this pins)');

// A synthetic graph: the same rule with nothing else in the way. Room numbers far from any real
// room, because `passableExits` also consults the real world's code exits by number.
const B = 90000, N = n => B + n;
const DIRS = ['north', 'east', 'south', 'west'], CODES = { north: 2, east: 4, south: 1, west: 3 };
const room = (num, ...to) => ({ num: N(num), name: `r${num}`, cls: 'Room', goExits: [],
  edgeExits: to.map((t, i) => ({ to: N(t), leave: CODES[DIRS[i]], leaveName: DIRS[i] })) });
const graph = (...rs) => ({ rooms: Object.fromEntries(rs.map(r => [r.num, r])) });
const names = r => rooms(r).map(n => n - B).join(' ');
const g = graph(room(1, 2, 4), room(2, 3, 1), room(3, 2, 6), room(4, 5, 1), room(5, 6, 4), room(6, 3, 5));
const refuseAll = () => false;                                  // the strict pass refuses every crossing
const plain = { transitOk: refuseAll, danger: false, avoid: new Set() };
const short = findPath(g, N(1), N(3), plain);
ok(short.found && names(short) === '2 3', `synthetic: with nothing confirmed, the permissive answer is unchanged (${names(short)})`);
const ledge = (r, a, b) => r === N(2) && a === N(1) && b === N(3);
const round = findPath(g, N(1), N(3), { ...plain, transitRefused: ledge });
ok(round.found && names(round) === '4 5 6 3', `synthetic: a confirmed ledge in 2 sends it the long way (${names(round)})`);
ok(round.one_way_avoided?.includes(`${N(1)}>${N(2)}>${N(3)}`), 'and the answer names the drop it went round');
const g2 = graph(room(1, 2), room(2, 3, 1), room(3, 2));
const none = findPath(g2, N(1), N(3), { ...plain, transitRefused: ledge });
ok(!none.found && /one-way drop/.test(none.reason ?? '') && none.one_way_drops?.includes(`${N(1)}>${N(2)}>${N(3)}`),
   'synthetic: when only the ledge is left, no route, and the reason names it rather than a hazard');
let asked = 0;
const strictOk = findPath(g, N(1), N(3), { transitOk: () => true, transitRefused: () => { asked++; return true; },
                                            danger: false, avoid: new Set() });
ok(strictOk.found && names(strictOk) === '2 3' && asked === 0, 'synthetic: a strict pass that succeeds never asks the confirmation at all');

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
