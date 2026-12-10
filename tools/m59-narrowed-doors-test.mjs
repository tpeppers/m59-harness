#!/usr/bin/env node
// A DOOR SET NARROWED TO THE WANTED SIDE IS NOT OVERRIDDEN BY THE BAKED ANCHOR. Offline: the real map, the real World,
// the real Session.travel and leaveViaAny against a fake client; only `leaveVia` (the walk to one door) is replaced, by a
// recorder. No socket, no roster; every ledger the walkers touch is redirected to a scratch directory.
//
//   node tools/m59-narrowed-doors-test.mjs
//
// THE DEFECT, measured on prod to 2026-12-10. Castle Victoria (38) has four doors up to 39, and 39 is two halves that do
// not join: the c17 doors land r8c23 (west), the c19 doors r8c28 (east). `Session.travel` narrows the doors to the side
// the caller asked for (`arriveNear`, the prey-side book: r8c6, west) and then called `leaveViaAny` WITHOUT `exact`,
// which put the baked anchor for 38 -> 39 -- r2c19, an EAST door -- back at the head of the list. The keeper logs carry
// 3,514 lines `[exit] room 38: injected 2,19 for 39`, a line that prints only when the anchor had been narrowed out.
// Each one is an arrival on the wrong half, repaired afterwards by the combat faculty's out-and-back bridge.
//
// WHAT IS PINNED: a narrowing that REMOVED a door goes first and alone (`exact`); only when those doors are exhausted do
// the doors that were set aside get the ordinary walk; a hop the narrowing removed nothing from is exactly as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'm59-narrowed-doors-'));
for (const [k, v] of Object.entries({ M59_LEDGER_DIR: 'ledger', M59_TACTICS_DIR: 'tactics', M59_TRAILS_DIR: 'trails',
  M59_SPOT_CLAIMS_DIR: 'claims', M59_SHELTER_DIR: 'shelter', M59_CROSSINGS_LEARNED: 'crossings.json',
  M59_TRACKS: 'tracks.json' }))
  process.env[k] = join(scratch, v);
process.env.M59_RUNTIME_PROFILE = 'lab'; process.env.M59_EXIT_DEBUG = '0';

const { World } = await import('./m59-world.mjs');
const { Session } = await import('./m59-game.mjs');
const { attachStepMasks, activeRoutes, anchorFor } = await import('./m59-routes.mjs');
const { geometryFor } = await import('./m59-safespots.mjs');
const { loadMap } = await import('./m59-map.mjs');
const { configureSpotClaimStore } = await import('./m59-spotclaims.mjs');
configureSpotClaimStore({ enabled: false });

const map = existsSync(join(HERE, '..', 'substrate', 'm59-map.json')) ? loadMap() : null;
const attached = map ? attachStepMasks(map) : null;
const skip = !map?.rooms?.[38] || !map?.rooms?.[39] ? 'rooms 38/39 are not in the map on disk'
  : !attached?.ok ? `no routing table attached (${attached?.why})` : false;

const at = e => `r${e.stand_on?.row}c${e.stand_on?.col}`;
const WEST = ['r2c17', 'r1c17'], EAST = ['r2c19', 'r1c19'];

// The walker of m59-edge-guard-travel-test, standing on a named square. `leaveVia` records the door it was asked to
// walk to and refuses, so the ORDER leaveViaAny chose is the whole observation and nothing moves.
function walker(roomNum, row, col) {
  const room = map.rooms[roomNum], geo = geometryFor(room), packets = [];
  const self = { id: 1, flags: 4, x: col * 64 + 32, y: row * 64 + 32, row, col, predicted: false };
  const c = { selfId: 1, self, evSeq: 0, rsc: new Map(), roomNameRsc: room.nameRsc, roomRsc: room.roomRsc,
    room: { id: roomNum, security: geo.security, flags: 0, objects: new Map([[1, self]]) },
    vitals: () => ({ health: { value: 119, max: 119 }, vigor: { value: 200, max: 200 } }), face() {}, stand() {},
    roomContents() { return 1; }, async waitFor() { return { events: [] }; },
    predictSelf(p) { this.self = { ...this.self, ...p, predicted: true }; this.room.objects.set(1, this.self); },
    moveTo(nx, ny) { packets.push({ x: nx, y: ny }); this.predictSelf({ x: nx, y: ny, row: Math.floor(ny / 64), col: Math.floor(nx / 64) }); } };
  const s = Object.assign(Object.create(Session.prototype), { client: c, movementGeneration: 0, name: 'offline-narrowed-doors',
    need: () => c, moveSpeed: () => 18, movementWasCancelled: g => g !== s.movementGeneration,
    pacer: { async submit(_k, run) { return run(); } }, async confirmPosition() { c.self.predicted = false; return c.self; },
    async _askStrategies() { return null; }, _blinkPointHere: () => null,
    noteTransit() {}, planSameRoomDoors: () => null });
  Object.defineProperty(s, 'live', { value: true }); s.threatsHere = () => [];
  s.world = new World(c, map); s._blockingBodies = Session.prototype._blockingBodies;
  s.edgeConfinement = () => null;
  const walked = [], batches = [];
  s.leaveVia = async exit => { walked.push(at(exit)); return { left: false, reason: 'offline: this door refuses', stage: 'walk', crossing_packet_sent: false }; };
  const real = s.leaveViaAny;
  s.leaveViaAny = function (cands, opts) { batches.push({ doors: cands.map(at), exact: opts?.exact === true }); return real.call(this, cands, opts); };
  return { s, c, packets, walked, batches };
}
const journey = (s, to, opts) => s.travel(to, { allowRescue: false, maxHops: 1, maxStumbles: 0, ...opts });

test('the map still has the trap: the baked anchor for 38 -> 39 is an EAST door', { skip }, () => {
  const anchor = anchorFor(activeRoutes(), 38, 39);
  assert.ok(anchor, 'a baked anchor exists for 38 -> 39');
  assert.ok(EAST.includes(`r${anchor.row}c${anchor.col}`), `anchor r${anchor.row}c${anchor.col} is one of the east doors`);
  const lands = (map.rooms[38].goExits || []).filter(g => Number(g.to) === 39).map(g => `r${g.row}c${g.col}>${g.arriveCol}`);
  assert.deepEqual(new Set(lands), new Set(['r2c17>23', 'r1c17>23', 'r2c19>28', 'r1c19>28']), 'c17 lands west (col 23), c19 east (col 28)');
});

test('38 -> 39 wanting the WEST half: the first door walked to is r2c17 or r1c17, never the anchor', { skip }, async () => {
  const { s, walked, batches, packets } = walker(38, 15, 17);
  const out = await journey(s, 39, { arriveNear: { col: 10, row: 8 } });
  assert.ok(WEST.includes(walked[0]), `first door ${walked[0]} of ${walked.join(' ')}`);
  assert.deepEqual(batches[0], { doors: WEST, exact: true }, 'the narrowed set is handed over exact: no anchor injected');
  // Both west doors are spent before any east one is walked to.
  const firstEast = walked.findIndex(d => EAST.includes(d));
  assert.ok(firstEast === -1 || WEST.every(d => walked.slice(0, firstEast).includes(d)),
    `an east door was walked to before the west doors were spent: ${walked.join(' ')}`);
  assert.equal(packets.length, 0); assert.equal(out.arrived, false);
});

test('...and only when both west doors are exhausted does the hop fall back to the doors set aside', { skip }, async () => {
  const { s, walked, batches } = walker(38, 15, 17);
  const out = await journey(s, 39, { arriveNear: { col: 10, row: 8 } });
  assert.equal(batches.length, 2, `two batches: ${JSON.stringify(batches)}`);
  assert.deepEqual(batches[1], { doors: EAST, exact: false }, 'the fallback is the ordinary, anchor-first walk of the other doors');
  assert.deepEqual(walked.slice(0, 2).sort(), [...WEST].sort());
  assert.ok(walked.slice(2).length >= 1 && walked.slice(2).every(d => EAST.includes(d)), `then the east doors: ${walked.join(' ')}`);
  assert.equal(walked.length, new Set(walked).size, `no door is walked to twice: ${walked.join(' ')}`);
  const note = out.log.find(l => l.door_choice === 'wanted-side doors exhausted');
  assert.ok(note && note.falling_back_to === 2, `the log says the hop fell back: ${JSON.stringify(note)}`);
  assert.equal(out.reason?.startsWith('every square for that exit refused') || out.outcome === 'exit_candidates_exhausted', true);
});

test('38 -> 39 wanting the EAST half: the first door is r2c19 or r1c19, and a refused anchor is not put back', { skip }, async () => {
  const { s, walked, batches } = walker(38, 15, 17);
  await journey(s, 39, { arriveNear: { col: 40, row: 8 } });
  assert.ok(EAST.includes(walked[0]), `first door ${walked[0]} of ${walked.join(' ')}`);
  assert.deepEqual(batches[0], { doors: EAST, exact: true });
  assert.deepEqual(walked.slice(0, 2).sort(), [...EAST].sort());
  assert.equal(walked.length, new Set(walked).size, `the anchor r2c19 was refused once and is not walked to again: ${walked.join(' ')}`);
});

test('a hop the narrowing removed nothing from is unchanged: same batch, same order as leaveViaAny alone', { skip }, async () => {
  // No side asked for.
  const plain = walker(38, 15, 17);
  await journey(plain.s, 39, {});
  assert.equal(plain.batches.length, 1);
  assert.equal(plain.batches[0].exact, false, 'not exact: the anchor-first widening is the ordinary crossing');
  assert.deepEqual([...plain.batches[0].doors].sort(), [...WEST, ...EAST].sort());
  assert.ok(EAST.includes(plain.walked[0]), 'the baked anchor still leads an un-narrowed hop');
  const direct = walker(38, 15, 17);
  await direct.s.leaveViaAny(direct.s.world.exits().filter(e => e.to === 39));
  assert.deepEqual(plain.walked, direct.walked, 'identical order to the un-narrowed leaveViaAny');
  // A side asked for in a room whose doors all land together: doorsLandingNear has no opinion, nothing is narrowed.
  const same = walker(38, 15, 17);
  await journey(same.s, 2, { arriveNear: { col: 44, row: 6 } });
  assert.equal(same.batches.length, 1);
  assert.equal(same.batches[0].exact, false);
  assert.equal(same.batches[0].doors.length, same.s.world.exits().filter(e => e.to === 2).length, 'every door to 2 is still offered');
});
