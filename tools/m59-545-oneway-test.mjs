#!/usr/bin/env node
// #movement OFFLINE. ONE UNAVOIDABLE REFUSAL MUST NOT ERASE EVERY OTHER ONE.
//
// Measured 2026-12-24 (Pepe, t2): a "buy (public)" errand walked 703 -> 104 fine, and 104 -> 703
// planned ...554 > 545 > 556 > 557 > 382 > 350 > 568 > 703. West Merchant Way (545) is a road valley
// under a plateau: entering from 554, 544 or 535 lands in one component that reaches only those
// three exits, and the south doors to 556 and 546 are 1280-1664 units up a face the mover cannot
// climb. The bake knows it (`transitOk(545, 554|544|535, 556|546) === false`). But the bake also
// refuses the guild door's last crossing (568 -> 703), so every journey to 703 is planned by
// findPath's permissive pass, which used to drop every refusal at once — 545's included. Pepe
// walked at the plateau face, detoured into 535, and every replan from 535, 544 or 200 sent him
// straight back through 545 > 556: 233 room crossings between 19:07 and 21:02, until another
// session changed his destination. Zoot hit the same wall on 2026-12-22.
//
// Pinned here, against the real map and the real bake, and on a synthetic graph:
//   - the permissive pass gives up as few refusals as the journey needs (_fewerRelaxations);
//   - no plan from the valley side of 545 crosses it to a plateau door, from the errand's own
//     origin or from any of the replans the loop went through;
//   - the plateau side still reaches every exit (556 entrants are the ones who can);
//   - a route that gives up a single refusal is unchanged.
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const scratch = mkdtempSync(join(tmpdir(), 'm59-545-'));
for (const [k, v] of Object.entries({ M59_LEDGER_DIR: 'ledger', M59_TACTICS_DIR: 'tactics', M59_TRAILS_DIR: 'trails',
  M59_SPOT_CLAIMS_DIR: 'claims', M59_SHELTER_DIR: 'shelter', M59_CROSSINGS_LEARNED: 'crossings.json',
  M59_TRACKS: 'tracks.json' })) process.env[k] = join(scratch, v);
process.env.M59_RUNTIME_PROFILE = 'lab';
const { loadMap, movementMapFile, findPath } = await import('./m59-map.mjs');
const { World } = await import('./m59-world.mjs');
const { attachStepMasks } = await import('./m59-routes.mjs');
const { geometryFor } = await import('./m59-safespots.mjs');

let failed = 0;
const ok = (cond, what) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const rooms = r => (r.hops ?? []).map(h => h.to);

// ---------------------------------------------------------------------------------------------
// Synthetic first: the rule with nothing else in the way. Room numbers far from any real room,
// because `passableExits` also consults the real world's code exits by number.
console.log('\nsynthetic: the permissive pass gives up as few refusals as it can');
const B = 91000, N = n => B + n;
const DIRS = ['north', 'east', 'south', 'west'], CODES = { north: 2, east: 4, south: 1, west: 3 };
const room = (num, ...to) => ({ num: N(num), name: `r${num}`, cls: 'Room', goExits: [],
  edgeExits: to.map((t, i) => ({ to: N(t), leave: CODES[DIRS[i]], leaveName: DIRS[i] })) });
const graph = (...rs) => ({ rooms: Object.fromEntries(rs.map(r => [r.num, r])) });
const names = r => rooms(r).map(n => n - B).join(' ');
// 1 -> 2 -> 3 -> 9 is short; 1 -> 4 -> 5 -> 6 -> 3 -> 9 goes round. Room 2 is the plateau face
// (1 > 2 > 3 refused) and room 3 is the guild door (anything > 3 > 9 refused, unavoidably).
const g = graph(room(1, 2, 4), room(2, 3, 1), room(3, 2, 9, 6), room(4, 5, 1), room(5, 6, 4),
                room(6, 3, 5), room(9, 3));
const face = (r, a, b) => (r === N(2) && a === N(1) && b === N(3)) || (r === N(3) && b === N(9)) ? false : true;
const plain = { danger: false, avoid: new Set() };
const syn = findPath(g, N(1), N(9), { ...plain, transitOk: face });
ok(syn.found && names(syn) === '4 5 6 3 9',
   `the door refusal no longer takes the face down with it: 1 -> 9 goes round (${names(syn)})`);
ok(syn.transit_unverified === true && syn.relaxed?.length === 1 && syn.relaxed[0] === `${N(6)}>${N(3)}>${N(9)}`,
   'and the answer names the one refusal it gave up, and which ones the old answer gave up');
const doorOnly = (r, a, b) => (r === N(3) && b === N(9)) ? false : true;
const one = findPath(g, N(1), N(9), { ...plain, transitOk: doorOnly });
ok(one.found && names(one) === '2 3 9' && one.relaxed === undefined,
   `a route that gives up one refusal is exactly the old answer (${names(one)})`);
// A blocked hop is a refusal too: the first hop out of where the body stands, when exits() says
// that door is not walkable from here.
const blockedFirst = findPath(g, N(1), N(9), { ...plain, transitOk: doorOnly, blockedHops: new Set([`${N(1)}>${N(2)}`]) });
ok(blockedFirst.found && names(blockedFirst) === '4 5 6 3 9',
   `an unwalkable first door plus the unavoidable door refusal goes round (${names(blockedFirst)})`);
// The search never trades a refusal for a room the caller avoids, nor for a confirmed drop.
const avoided = findPath(g, N(1), N(9), { ...plain, avoid: new Set([N(5)]), transitOk: face });
ok(avoided.found && names(avoided) === '2 3 9', `an avoided room is not the price of a refusal (${names(avoided)})`);
// Out of budget: the detour may cost at most what the danger search may (twice plus two).
const long = graph(room(1, 2, 10), room(2, 3, 1), room(3, 2, 9), room(9, 3), room(10, 11, 1),
  ...Array.from({ length: 11 }, (_, i) => room(11 + i, 12 + i, 10 + i)), room(22, 3, 21));
const longFace = (r, a, b) => (r === N(2) && a === N(1) && b === N(3)) || (r === N(3) && b === N(9)) ? false : true;
const far = findPath(long, N(1), N(9), { ...plain, transitOk: longFace });
ok(far.found && names(far) === '2 3 9', `a detour past the budget is not taken (${names(far)})`);

// ---------------------------------------------------------------------------------------------
const map = loadMap(movementMapFile());
const attached = attachStepMasks(map);
if (!attached.ok) {
  console.log(`  SKIP the real-map half: no current routing table (${attached.why})`);
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
}
const world = new World({ on() {} }, map);
const live = () => ({ transitOk: world.transitOk(), transitRefused: world.transitRefused(), crossCost: world.crossCost() });
const tOk = world.transitOk();
const VALLEY = [554, 544, 535], PLATEAU = [556, 546];
// Does this route cross 545 from a valley door to a plateau door? `cameFrom` is the room the
// route was in before 545; for a route that STARTS in 545 it is null and the first hop is judged.
const climbs = (r, origin) => {
  const hops = r.hops ?? [];
  for (let i = 0; i < hops.length; i++) {
    if (hops[i].from !== 545 || !PLATEAU.includes(hops[i].to)) continue;
    const cameFrom = i === 0 ? origin : hops[i - 1].from;
    if (cameFrom === 'valley' || VALLEY.includes(cameFrom)) return true;
  }
  return false;
};
const worldAt = (num, row, col) => {
  const rm = map.rooms[num], geo = geometryFor(rm);
  const self = { id: 1, flags: 4, x: col * 64 + 32, y: row * 64 + 32, row, col };
  return new World({ selfId: 1, self, rsc: new Map(), roomNameRsc: rm.nameRsc, roomRsc: rm.roomRsc,
                     room: { id: num, security: geo.security, objects: new Map([[1, self]]) }, on() {} }, map);
};

console.log('\nthe bake: 545 is one-way from the valley to the plateau, and only that way');
ok(VALLEY.every(a => PLATEAU.every(b => tOk(545, a, b) === false)),
   'every valley door (554, 544, 535) is refused a crossing to every plateau door (556, 546)');
ok(VALLEY.every(b => tOk(545, 556, b) !== false) && tOk(545, 556, 546) !== false,
   'a body that came in from 556 may leave by any other door');
const doorPremise = tOk(568, 350, 703) === false;
console.log(`  note 568 > 703 is ${doorPremise ? 'still refused by the bake, so every journey to 703 is permissive (the premise of the loop)'
                                             : 'no longer refused by the bake; the routes below are then strict and must still pass'}`);

console.log('\nfindPath: the errand that looped');
const errand = findPath(map, 104, 703, live());
ok(errand.found && !climbs(errand, null),
   `104 -> 703 never climbs 545's face: ${rooms(errand).join(' ')}`);
ok(rooms(errand).includes(568) && rooms(errand).at(-1) === 703, 'and it still arrives at the Den of Shadows by 568');
const strict568 = findPath(map, 104, 568, live());
ok(strict568.found && rooms(errand).slice(0, -1).join(' ') === rooms(strict568).join(' '),
   '104 -> 703 is the strict 104 -> 568 route plus the guild door');
for (const from of [535, 544, 554, 200, 534, 564]) {
  const r = findPath(map, from, 703, live());
  ok(r.found && !climbs(r, null), `${from} -> 703: ${rooms(r).join(' ')}`);
}

console.log('\nWorld.route: every replan the loop went through, from the squares Pepe stood on');
for (const [num, row, col, learned, why] of [
  [545, 34, 84, [], 'in the valley before any failure (the impossible first hop)'],
  [545, 34, 84, ['545>556'], 'in the valley after the plateau walk failed'],
  [535, 20, 47, ['545>556'], 'landed in Marion: was sent straight back into 545'],
  [545, 21, 6, ['545>556'], 'back in 545 at the Marion door'],
  [544, 79, 53, ['545>556'], 'landed in the Ice Pass'],
  [200, 83, 52, [], 'landed in 200 on the north leg of the loop'],
]) {
  const r = worldAt(num, row, col).route(703, { blockedHops: learned.length ? new Set(learned) : null });
  ok(r.found && !climbs(r, num === 545 ? 'valley' : null),
     `${num} r${row}c${col} ${why}: ${num} ${rooms(r).join(' ')}`);
}

console.log('\nthe plateau side keeps every exit');
const plateau = worldAt(545, 47, 71).route(557);
ok(plateau.found && rooms(plateau)[0] === 556, `from the plateau (r47c71) 545 -> 557 still leaves by 556: ${rooms(plateau).join(' ')}`);
const through = findPath(map, 557, 554, live());
ok(through.found && rooms(through).join(' ').startsWith('556 545'),
   `557 -> 554 still crosses 545 from the plateau down to the valley: ${rooms(through).join(' ')}`);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
