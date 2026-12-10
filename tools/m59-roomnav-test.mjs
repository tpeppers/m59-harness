#!/usr/bin/env node
// THE ROOM CONNECTOR GRAPH — offline, the real map and the committed artifact, no socket.
//
//   node tools/m59-roomnav-test.mjs
//
// What it pins (tools/m59-roomnav.mjs, tools/m59-roomnav-bake.mjs):
//
//   - Castle Victoria (38): every ordered pair of the hall and its four chambers plans the
//     right door first, and a chamber to a chamber takes two doors through the hall. The step
//     mask walks chamber B -> D and C -> E through the wall; this graph must not.
//   - Every room that declares a door back into itself: for each kept door, a square on its
//     trigger side plans to a square on its landing side with that door.
//   - Upstairs (39): west and east halves join only by going down to 38 and up the other stair.
//     The bridge leaves by the START half's staircase and returns by the stair that lands in the
//     TARGET half; it is refused by name when confinement forbids 38 or bridges are off.
//   - A room that needs no connectors answers 'walk' without touching geometry; same-part pairs
//     answer 'walk'.
//   - A missing or stale book falls back to the fine proofs and still plans hall -> chamber.
//   - The artifact on disk is what a bake of 38 and 39 says now, and it is cheap to load and ask.
import { loadMap } from './m59-map.mjs';
import { attachStepMasks } from './m59-routes.mjs';
import { sharedRoomGeometry } from './m59-roo.mjs';
import { sameRoomDoors, sameRoomDoorPlan } from './m59-world.mjs';
import { loadRoomNav, forgetRoomNav, roomNavBookFrom, roomNavNeeded, planRoomNav, connectorsOf,
         roomNavLabels, describeRoomNav, ROOM_NAV_FILE } from './m59-roomnav.mjs';
import { checkRoomNav, roomNavCensus } from './m59-roomnav-bake.mjs';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (what, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${what}`); }
  else { fail++; console.log(`  FAIL ${what}${extra ? ` — ${extra}` : ''}`); }
};
const j = v => JSON.stringify(v);
const sq = p => `r${p.row}c${p.col}`;

const map = loadMap();
try { attachStepMasks(map); } catch { /* the fallback proofs only need geometry */ }
let t0 = performance.now();
const book = loadRoomNav({ mapManifest: map.geometryManifestSha256 });
const loadMs = performance.now() - t0;
ok('the artifact loads, fresh', book && !book.stale, book?.why ?? 'missing');
ok(`and loads fast (${loadMs.toFixed(1)} ms < 100)`, loadMs < 100);

const plan = (room, from, to, o = {}) => planRoomNav(map, room, null, from, to, { book, ...o });
const firstDoor = r => r?.legs?.[0]?.door ? sq(r.legs[0].door) : null;

// ------------------------------------------------------------------ room 38
console.log('\nCastle Victoria (38): the hall and four chambers');
const HALL = { name: 'hall', at: { row: 13, col: 18 } };
const CH = {
  B: { at: { row: 6, col: 4 },  in: 'r9c4',  out: 'r8c4'  },
  D: { at: { row: 6, col: 10 }, in: 'r9c10', out: 'r8c10' },
  C: { at: { row: 6, col: 26 }, in: 'r9c26', out: 'r8c26' },
  E: { at: { row: 6, col: 32 }, in: 'r9c32', out: 'r8c32' },
};
for (const [name, c] of Object.entries(CH)) {
  const inn = plan(38, HALL.at, c.at), out = plan(38, c.at, HALL.at);
  ok(`hall -> chamber ${name}: one door, ${c.in}`, inn.verdict === 'connectors' && inn.legs.length === 1 && firstDoor(inn) === c.in, j(inn));
  ok(`chamber ${name} -> hall: one door, ${c.out}`, out.verdict === 'connectors' && out.legs.length === 1 && firstDoor(out) === c.out, j(out));
  for (const [other, d] of Object.entries(CH)) {
    if (other === name) continue;
    const r = plan(38, c.at, d.at);
    ok(`chamber ${name} -> chamber ${other}: ${c.out} then ${d.in}`,
       r.verdict === 'connectors' && r.legs.length === 2 && firstDoor(r) === c.out && sq(r.legs[1].door) === d.in, j(r));
  }
}
ok('the mask walks chamber B to D through the wall; this does not',
   plan(38, CH.B.at, CH.D.at).verdict !== 'walk');
ok('hall to elsewhere in the hall is a walk', plan(38, HALL.at, { row: 15, col: 30 }).verdict === 'walk');
ok('inside one chamber is a walk', plan(38, { row: 5, col: 31 }, { row: 7, col: 33 }).verdict === 'walk');
ok('the trapdoor to 41 (r4c33) is behind door r9c32', firstDoor(plan(38, HALL.at, { row: 4, col: 33 })) === 'r9c32');
const avoided = plan(38, HALL.at, CH.E.at, { avoidDoors: new Set(['9,32']) });
ok('a door the caller avoids is not planned', avoided.verdict !== 'connectors' || firstDoor(avoided) !== 'r9c32', j(avoided));

// Agree with the fine proof where both can answer (a fine pose, so sameRoomDoorPlan proves every leg).
const geo38 = sharedRoomGeometry(map.rooms[38]);
const finePose = p => ({ ...p, x: (p.col - 1) * 64 + 32 + 64, y: (p.row - 1) * 64 + 32 + 64 });
let agree = 0, asked = 0;
for (const a of [HALL.at, ...Object.values(CH).map(c => c.at)])
  for (const b of [HALL.at, ...Object.values(CH).map(c => c.at)]) {
    if (a === b) continue;
    const proof = sameRoomDoorPlan(map, 38, geo38, finePose(a), [b]);
    if (!proof) continue;
    asked++;
    const mine = plan(38, a, b);
    const theirs = proof.doors.length ? `r${proof.doors[0].row}c${proof.doors[0].col}` : null;
    if ((mine.verdict === 'walk' ? null : firstDoor(mine)) === theirs) agree++;
    else console.log(`     disagree ${sq(a)} -> ${sq(b)}: roomnav ${j(mine)} fine-proof ${theirs}`);
  }
ok(`agrees with sameRoomDoorPlan's fine proof on the first door (${agree}/${asked})`, asked >= 10 && agree === asked);

// ------------------------------------------------------------------ every self-door room
console.log('\nEvery room with a door back into itself');
const selfRooms = Object.values(map.rooms).filter(r => sameRoomDoors(r).length).map(r => Number(r.num));
ok(`eleven rooms declare one (${selfRooms.join(' ')})`, selfRooms.length === 11);
for (const n of selfRooms) {
  const kept = connectorsOf(book, n).doors;
  const declared = sameRoomDoors(map.rooms[n]).length;
  if (!kept.length) { ok(`${n} ${map.rooms[n].name}: no kept door (every landing already a walk)`, declared <= 1); continue; }
  let good = 0;
  for (const d of kept) {
    // a square of the trigger's own component, and one of the landing's, that are not the door squares
    const from = { row: d.row, col: d.col };
    const to = { row: d.arriveRow, col: d.arriveCol };
    const r = plan(n, from, to);
    if (r.verdict === 'connectors' && r.legs.some(l => l.door && l.door.row === d.row && l.door.col === d.col)) good++;
    else if (r.verdict === 'walk' && roomNavLabels(book, n, d.row, d.col).some(l => d.land.includes(l))) good++;   // trigger square straddles the landing
    else console.log(`     ${n} door ${sq(d)}: ${j(r)}`);
  }
  ok(`${n} ${map.rooms[n].name}: ${good}/${kept.length} kept doors plan from trigger to landing`, good === kept.length);
}

// ------------------------------------------------------------------ room 39
console.log('\nUpstairs in Castle Victoria (39): two halves, joined through 38');
const W = { row: 8, col: 20 }, E = { row: 8, col: 32 };
const we = plan(39, W, E), ew = plan(39, E, W);
const leg = r => r?.legs?.[0];
ok('west -> east is one bridge via 38', we.verdict === 'connectors' && we.legs.length === 1 && leg(we).kind === 'bridge' && leg(we).viaRoom === 38, j(we));
ok('  leaving by the WEST stair (c24)', leg(we)?.leave?.every(l => l.col === 24 && l.to === 38), j(leg(we)?.leave));
ok('  returning by the stair that lands EAST (38 c19 -> 39 r8c28)', leg(we)?.back?.every(b => b.col === 19 && b.arriveCol === 28 && b.to === 39), j(leg(we)?.back));
ok('east -> west leaves by the EAST stair (c27)', leg(ew)?.leave?.every(l => l.col === 27), j(leg(ew)?.leave));
ok('  and returns by the stair that lands WEST (38 c17 -> 39 r8c23)', leg(ew)?.back?.every(b => b.col === 17 && b.arriveCol === 23), j(leg(ew)?.back));
const conf = plan(39, W, E, { roomPermitted: r => r !== 38 });
ok('confinement that excludes 38 refuses by name', conf.verdict === 'none' && conf.reason === 'bridge_not_permitted' && conf.viaRoom === 38, j(conf));
const nob = plan(39, W, E, { allowBridge: false });
ok('allowBridge:false refuses the same way', nob.verdict === 'none' && nob.reason === 'bridge_not_permitted', j(nob));
ok('west to west is a walk', plan(39, W, { row: 12, col: 6 }).verdict === 'walk');
ok('a bridge leave door the caller avoids is not used',
   (() => { const r = plan(39, W, E, { avoidDoors: new Set(['8,24']) }); return r.verdict !== 'connectors' || leg(r).leave.every(l => !(l.row === 8 && l.col === 24)); })());

// ------------------------------------------------------------------ rooms with no connectors
console.log('\nRooms that need nothing');
ok('Barloque Sewers (45) is not in the book', !roomNavNeeded(book, 45));
let touched = false;
const spyGeo = new Proxy({}, { get() { touched = true; return undefined; } });
const none45 = planRoomNav(map, 45, spyGeo, { row: 5, col: 5 }, { row: 30, col: 30 }, { book });
ok('it answers walk, source roomnav, without touching geometry', none45.verdict === 'walk' && none45.source === 'roomnav' && !touched, j(none45));
ok('38 and 39 are needed', roomNavNeeded(book, 38) && roomNavNeeded(book, 39));

// ------------------------------------------------------------------ fallback
console.log('\nNo book, a stale book: the fine proofs');
const fbFine = planRoomNav(map, 38, geo38, finePose(HALL.at), CH.E.at, { book: null });
ok('no book: hall -> chamber E still plans door r9c32 (fine-proof)', fbFine.source === 'fine-proof' && firstDoor(fbFine) === 'r9c32', j(fbFine));
const stale = roomNavBookFrom(JSON.parse(readFileSync(ROOM_NAV_FILE, 'utf8')));
stale.geometryManifestSha256 = 'not-this-map';
const fbStale = planRoomNav(map, 38, geo38, finePose(HALL.at), CH.E.at, { book: stale });
ok('a book pinned to other geometry is not planned on', fbStale.source === 'fine-proof' && firstDoor(fbStale) === 'r9c32', j(fbStale));
const oldVer = roomNavBookFrom({ ...JSON.parse(readFileSync(ROOM_NAV_FILE, 'utf8')), version: 0 });
ok('a book of another version is stale and says why', oldVer.stale && /rebake/.test(oldVer.why));
ok('the fallback never answers none for want of a proof',
   planRoomNav(map, 38, null, HALL.at, CH.E.at, { book: null }).verdict === 'walk');
forgetRoomNav();
ok('forget + reload is the same book shape', loadRoomNav({ mapManifest: map.geometryManifestSha256 })?.rooms?.[38] != null);

// ------------------------------------------------------------------ determinism, cost, census
console.log('\nThe artifact');
const check = checkRoomNav(map, { rooms: [38, 39, 154] });
ok('a bake of 38, 39 and 154 now equals the artifact on disk', check.ok, check.problems.join('; '));
const fresh = loadRoomNav({ mapManifest: map.geometryManifestSha256 });
plan(38, HALL.at, CH.E.at, { book: fresh });
t0 = performance.now();
for (let i = 0; i < 1000; i++) planRoomNav(map, 38, null, CH.B.at, CH.E.at, { book: fresh });
const planMs = performance.now() - t0;
ok(`1000 two-door plans in ${planMs.toFixed(1)} ms (< 100)`, planMs < 100);
const describe = describeRoomNav(fresh, 38);
ok('describe names the eight doors of 38', (describe.match(/^  door /mg) ?? []).length === 8, describe);
const census = roomNavCensus(fresh);
const open = census.filter(r => !r.joined).map(r => r.room);
ok('the census covers every kept room', census.length === Object.keys(fresh.rooms).length);
ok('38 and 39 have every entrance joined', !open.includes(38) && !open.includes(39));
console.log(`     (rooms whose entrances this graph does not join yet — missing-affordance candidates: ${open.join(' ') || 'none'})`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
