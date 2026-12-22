#!/usr/bin/env node
// #movement OFFLINE. THE TEMPLE OF QOR IS NOT A ROAD: IT PUTS YOU BACK WHERE YOU CAME IN.
// (Nor is the Old Dwarven Hall, 706, whose foyers are parted by guild doors — see the end.)
//
// Measured 2026-12-22 on prod: seven characters on the road to the Ancient Place (579) trapped
// at 598 / 802. Floyd entered the temple from 598 and was put back in 598 twenty times in three
// minutes; walks from 802 reported "crossed into 598 instead of 589 — confirmed by a second
// read" and gave up after 25 hops. The plan from 598 was 598 > 802 > 589 > 579 whenever 599
// could not be used (a caller avoid holding 599, or a learned 598>599): every 802-free route
// crossed something else the caller avoided, the last resort of findPath drops the soft avoid,
// and 802's crossing is never refused because it has no baked anchor (transitOk null).
//
// tempqor.kod: the entrance in 598 is open only while 598 is piCurrentExit, the one in 589 only
// while 589 is, and LEAVE_SOUTH goes to piCurrentExit. So 598 > 802 > 589 cannot be walked.
// Pinned here, against the real map and bake:
//   - no plan crosses 802 as an INTERMEDIATE room, on any pass, under the live-like inputs
//     that produced the trap;
//   - 802 is still a destination and an origin;
//   - nothing loses reachability (802 is not a cut vertex);
//   - when only 802 is left, the answer is found:false naming it, not a 25-hop loop.
import { loadMap, movementMapFile, findPath, edgeExitsOf, AVOID_IN_TRANSIT, NO_THROUGH_ROAD } from './m59-map.mjs';
import { World } from './m59-world.mjs';
import { attachStepMasks } from './m59-routes.mjs';

let failed = 0;
const ok = (cond, what) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

const map = loadMap(movementMapFile());
const attached = attachStepMasks(map);
if (!attached.ok) {
  console.log(`  SKIP no current routing table (${attached.why}); this test needs the bake`);
  process.exit(0);
}
const world = new World({ on() {} }, map);
const live = { transitOk: world.transitOk(), transitRefused: world.transitRefused(), crossCost: world.crossCost() };
const rooms = r => (r.hops ?? []).map(h => h.to);
const through802 = r => rooms(r).slice(0, -1).includes(802);
const plan = r => `${r.found ? '' : 'NO ROUTE '}${rooms(r).join(' ')}`;

console.log('\nthe declaration');
ok(NO_THROUGH_ROAD.has(802) && AVOID_IN_TRANSIT.has(802),
   '802 is a no-through road, and still in AVOID_IN_TRANSIT');

console.log('\nthe trap, as it was planned on prod 2026-12-22');
// The Ancient Place strategy's confinement: 597, 598, 599, 589 and 802 are all outside it.
const confine = new Set([579, 578, 576, 587, 586, 585, 584, 583, 593, 102, 101, 103, 104, 106,
                         109, 110, 113, 714, 700, 574, 150, 575]);
const outside = new Set([...AVOID_IN_TRANSIT,
  ...Object.keys(map.rooms).map(Number).filter(n => !confine.has(n))]);
const cases = [
  ['a caller avoid of everything outside the confinement', { ...live, avoid: outside }],
  ['599 avoided', { ...live, avoid: new Set([...AVOID_IN_TRANSIT, 599]) }],
  ['598>599 learned bad, first hops 597 and 802', { ...live, blockedHops: new Set(['598>599']),
                                                     availableFirstHops: new Set([597, 802]) }],
  ['no live inputs at all', {}],
];
for (const [what, opts] of cases) {
  // availableFirstHops is about the ORIGIN, so that case is asked only from 598.
  const pairs = opts.availableFirstHops ? [[598, 579], [598, 589], [598, 27]]
    : [[598, 579], [598, 589], [597, 579], [589, 598], [589, 27], [599, 598]];
  for (const [from, to] of pairs) {
    const r = findPath(map, from, to, opts);
    ok(r.found && !through802(r), `${what}: ${from} -> ${to} never crosses 802: ${plan(r)}`);
  }
}
const viaWest = findPath(map, 598, 579, cases[2][1]);
ok(rooms(viaWest)[0] === 597, `with 598>599 learned bad, 598 -> 579 leaves by 597: ${plan(viaWest)}`);

console.log('\n802 is still somewhere to go, and somewhere to leave');
for (const from of [598, 589, 579, 597, 38]) {
  const r = findPath(map, from, 802, live);
  ok(r.found && rooms(r).at(-1) === 802 && !through802(r), `${from} -> 802 arrives: ${plan(r)}`);
}
for (const to of [579, 27, 598, 589]) {
  const r = findPath(map, 802, to, live);
  ok(r.found && !rooms(r).slice(1).includes(802), `802 -> ${to} leaves and does not come back: ${plan(r)}`);
}

console.log('\nwhen only the temple is left, say so');
const only = findPath(map, 598, 579, { ...live, availableFirstHops: new Set([802]) });
ok(!only.found && (only.no_through_road ?? []).includes(802) && /802/.test(only.reason ?? ''),
   `598 -> 579 with 802 as the only first hop is found:false naming 802: ${only.reason}`);
ok(!only.blocked_by_hazard, 'and 802 is not blamed as a hazard');

console.log('\nthe Old Dwarven Hall (706): Lew, 2026-12-22, the same shape by guild doors');
// Faronath's east door to 547 was object_blocked at r41c50 and exhausted for the journey; the
// permissive pass then planned 537 > 706 > 535, a crossing the bake refuses (three foyers in
// three regions) and the world refuses too (the inner guild doors open for members only).
const lew = { ...live, blockedHops: new Set(['537>547']), availableFirstHops: new Set([536, 706]) };
const lewPlan = findPath(map, 537, 703, lew);
ok(lewPlan.found && !rooms(lewPlan).slice(0, -1).includes(706),
   `537 -> 703 with the 547 door exhausted goes round 706: ${plan(lewPlan)}`);
ok(world.transitOk()(706, 537, 535) === false && world.transitOk()(706, 537, 536) === false,
   'the bake already refuses 706 between foyers; the permissive pass was what dropped it');
for (const [from, to] of [[714, 703], [703, 714], [536, 703], [535, 547]]) {
  const r = findPath(map, from, to, { ...live, avoid: new Set([...AVOID_IN_TRANSIT, 706]) });
  ok(r.found && !rooms(r).slice(0, -1).includes(706), `${from} -> ${to} never crosses 706: ${plan(r)}`);
}
for (const to of [537, 703]) {
  const r = findPath(map, 706, to, live);
  ok(r.found, `706 -> ${to} still leaves from inside: ${plan(r)}`);
}
// 19:47Z the same day, travel {to: 568, avoid: [706, 714]}: in 535 the doors to 536, 545 and
// 200 were all exit_candidates_exhausted, so the only first hop left was the foyer door to
// 706; the soft avoid was dropped by the last resort and the body walked into the NW foyer,
// whose only reachable way out is 535 again. Now the answer is found:false, naming 706.
const stuck535 = findPath(map, 535, 568, { ...live, avoid: new Set([...AVOID_IN_TRANSIT, 706, 714]),
  blockedHops: new Set(['535>536', '535>545', '535>200']), availableFirstHops: new Set([706]) });
ok(!stuck535.found && (stuck535.no_through_road ?? []).includes(706),
   `535 -> 568 with only the 706 foyer door left refuses rather than walk in: ${stuck535.reason}`);
const in706 = findPath(map, 537, 706, live);
ok(in706.found && rooms(in706).at(-1) === 706, `537 -> 706 still arrives: ${plan(in706)}`);

console.log('\nnothing loses reachability');
// A no-through room is a cut vertex only if two of its neighbours part without it.
for (const [room] of NO_THROUGH_ROAD) {
  const here = map.rooms[room];
  const nbrs = [...new Set([...edgeExitsOf(here), ...(here.goExits ?? [])].map(e => Number(e.to)))]
    .filter(n => n !== room && map.rooms[n]);
  const parted = [];
  for (const a of nbrs) for (const b of nbrs) {
    if (a === b) continue;
    if (!findPath(map, a, b, { danger: false, avoid: new Set() }).found) parted.push(`${a}->${b}`);
  }
  ok(nbrs.length > 1 && parted.length === 0,
     `${room}'s neighbours ${nbrs.join(', ')} still reach each other without it${parted.length ? ': ' + parted.join(', ') : ''}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
