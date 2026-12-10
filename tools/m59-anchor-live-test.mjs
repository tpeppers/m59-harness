#!/usr/bin/env node
// AN ANCHOR THE CALLER LEFT OUT DOES NOT COME BACK CLAIMING SOMEBODY ELSE'S REACHABILITY. Offline: the real map, the real
// World and the real leaveViaAny against a fake client; `leaveVia` (the walk to one door) is a recorder. No socket.
//
//   node tools/m59-anchor-live-test.mjs
//
// THE DEFECT, measured on prod to 2026-12-10. `leaveViaAny` puts the baked anchor at the head of a non-exact list. When
// the anchor square was not in the list it injected `{ ...e, stand_on: anchor }` -- a copy of some OTHER candidate -- so
// the injected row inherited that candidate's `reachable: true`. A caller that had already filtered to reachable exits
// (pass-survival: `exits().filter(e => e.to != null && e.reachable !== false)`) therefore got the one door it had
// filtered OUT back at the front, marked reachable:
//   - Upstairs in Castle Victoria (39), west half: the anchor for 38 is r9c27, the EAST stair, which the west half cannot
//     walk to. 760 keeper log lines `[exit] room 39: injected 9,27 for 38`.
//   - Castle Victoria (38), a chamber: the anchor for the internal door 38 -> 38 is r8c32, in the other chamber pair. 48.
// `anchorContradictedLive` (m59-peninsula-test) guards only an anchor that is already IN the list.
//
// WHAT IS PINNED: the room's own row for the anchor door is consulted; a `go` anchor the room reads unreachable from here
// stays out while another door to that room is proven; otherwise it is injected carrying ITS OWN flags; an edge anchor
// (Ukgoth's r1c27) and an anchor already in the list behave exactly as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'm59-anchor-live-'));
for (const [k, v] of Object.entries({ M59_LEDGER_DIR: 'ledger', M59_TACTICS_DIR: 'tactics', M59_TRAILS_DIR: 'trails',
  M59_SPOT_CLAIMS_DIR: 'claims', M59_SHELTER_DIR: 'shelter', M59_CROSSINGS_LEARNED: 'crossings.json',
  M59_TRACKS: 'tracks.json' }))
  process.env[k] = join(scratch, v);
process.env.M59_RUNTIME_PROFILE = 'lab'; process.env.M59_EXIT_DEBUG = '0';

const { World, liveGoAnchorRow, absentAnchorRefusedLive } = await import('./m59-world.mjs');
const { Session } = await import('./m59-game.mjs');
const { attachStepMasks, activeRoutes, anchorFor } = await import('./m59-routes.mjs');
const { geometryFor } = await import('./m59-safespots.mjs');
const { loadMap } = await import('./m59-map.mjs');
const { configureSpotClaimStore } = await import('./m59-spotclaims.mjs');
configureSpotClaimStore({ enabled: false });

const map = existsSync(join(HERE, '..', 'substrate', 'm59-map.json')) ? loadMap() : null;
const attached = map ? attachStepMasks(map) : null;
const skip = !map?.rooms?.[38] || !map?.rooms?.[39] || !map?.rooms?.[599] ? 'rooms 38/39/599 are not in the map on disk'
  : !attached?.ok ? `no routing table attached (${attached?.why})` : false;

const at = e => `r${e.stand_on?.row}c${e.stand_on?.col}`;

function walker(roomNum, row, col) {
  const room = map.rooms[roomNum], geo = geometryFor(room);
  const self = { id: 1, flags: 4, x: col * 64 + 32, y: row * 64 + 32, row, col, predicted: false };
  const c = { selfId: 1, self, evSeq: 0, rsc: new Map(), roomNameRsc: room.nameRsc, roomRsc: room.roomRsc,
    room: { id: roomNum, security: geo.security, flags: 0, objects: new Map([[1, self]]) },
    vitals: () => ({ health: { value: 119, max: 119 }, vigor: { value: 200, max: 200 } }), face() {}, stand() {},
    roomContents() { return 1; }, async waitFor() { return { events: [] }; }, predictSelf() {}, moveTo() {} };
  const s = Object.assign(Object.create(Session.prototype), { client: c, movementGeneration: 0, name: 'offline-anchor-live',
    need: () => c, moveSpeed: () => 18, movementWasCancelled: g => g !== s.movementGeneration,
    pacer: { async submit(_k, run) { return run(); } }, async confirmPosition() { return c.self; },
    async _askStrategies() { return null; }, _blinkPointHere: () => null, noteTransit() {}, planSameRoomDoors: () => null });
  Object.defineProperty(s, 'live', { value: true }); s.threatsHere = () => [];
  s.world = new World(c, map); s._blockingBodies = Session.prototype._blockingBodies;
  const walked = [];
  s.leaveVia = async exit => { walked.push({ at: at(exit), reachable: exit.reachable, verified: exit.verified, from_anchor: exit.from_anchor === true, kind: exit.kind });
    return { left: false, reason: 'offline: this door refuses', stage: 'walk', crossing_packet_sent: false }; };
  return { s, walked };
}
// pass-survival's `ways`: every exit the room does not read unreachable from here.
const ways = (s, to) => s.world.exits().filter(e => e.to === to && e.reachable !== false);

test('the map still has the trap: 39\'s anchor for 38 is the east stair, unreachable from the west half', { skip }, () => {
  const { s } = walker(39, 8, 10);
  const anchor = anchorFor(activeRoutes(), 39, 38);
  assert.deepEqual({ row: anchor.row, col: anchor.col }, { row: 9, col: 27 });
  const row = liveGoAnchorRow(s.world.exits(), 38, anchor);
  assert.equal(row?.reachable, false, 'the room reads r9c27 unreachable from r8c10');
  assert.ok(!ways(s, 38).some(e => at(e) === 'r9c27'), 'so a caller that filters to reachable exits leaves it out');
  assert.deepEqual(ways(s, 38).map(at).sort(), ['r8c24', 'r9c24']);
});

test('39 west half, reachable exits only: the unreachable anchor is not injected; the west stairs are walked', { skip }, async () => {
  const { s, walked } = walker(39, 8, 10);
  await s.leaveViaAny(ways(s, 38));
  assert.deepEqual(walked.map(w => w.at).sort(), ['r8c24', 'r9c24'], `walked ${JSON.stringify(walked)}`);
  assert.ok(walked.every(w => w.reachable === true), 'nothing the room reads unreachable was walked to');
});

test('38 NW chamber, internal doors: the anchor in the other chamber pair (r8c32) is not injected', { skip }, async () => {
  const { s, walked } = walker(38, 7, 4);
  const anchor = anchorFor(activeRoutes(), 38, 38);
  assert.equal(`r${anchor.row}c${anchor.col}`, 'r8c32');
  assert.equal(liveGoAnchorRow(s.world.exits(), 38, anchor)?.reachable, false);
  await s.leaveViaAny(ways(s, 38));
  assert.ok(walked.length > 0 && !walked.some(w => w.at === 'r8c32'), `walked ${walked.map(w => w.at).join(' ')}`);
});

test('no proven alternative: the anchor is still injected, and it carries its OWN flags', { skip }, async () => {
  // The bargain anchorContradictedLive makes: only a door proven from here may displace the anchor. Here the single
  // candidate is goal-exempt (verified:false), so the anchor comes back -- reading unreachable, as the room says, not
  // reachable as the copied candidate did. orderExits therefore walks to it LAST instead of first.
  const { s, walked } = walker(39, 8, 10);
  const door = ways(s, 38).find(e => at(e) === 'r9c24');
  await s.leaveViaAny([{ ...door, verified: false }]);
  const anchor = walked.find(w => w.at === 'r9c27');
  assert.ok(anchor, `the anchor was injected: ${JSON.stringify(walked)}`);
  assert.equal(anchor.reachable, false, 'with the room\'s own verdict, not the candidate\'s');
  assert.equal(walked[0].at, 'r9c24', 'and a door the room cannot reach does not lead');
});

test('an anchor the room CAN reach is injected and leads exactly as before', { skip }, async () => {
  const { s, walked } = walker(39, 8, 40);                      // east half: r9c27 is reachable and proven
  await s.leaveViaAny(ways(s, 38).filter(e => at(e) === 'r8c27'));
  assert.equal(walked[0].at, 'r9c27'); assert.equal(walked[0].from_anchor, true);
  assert.equal(walked[0].reachable, true); assert.equal(walked[0].kind, 'go');
  assert.equal(walked[1]?.at, 'r8c27');
});

test('an EDGE anchor is injected as it always was (Ukgoth 599 -> 2, the door at r1c27)', { skip }, async () => {
  const { s, walked } = walker(599, 5, 27);
  const anchor = anchorFor(activeRoutes(), 599, 2);
  assert.equal(`r${anchor.row}c${anchor.col}`, 'r1c27');
  assert.equal(liveGoAnchorRow(s.world.exits(), 2, anchor), null, 'no go door there: the room has no verdict to give');
  await s.leaveViaAny(s.world.exits().filter(e => e.to === 2));
  assert.equal(walked[0].at, 'r1c27'); assert.equal(walked[0].from_anchor, true); assert.equal(walked[0].kind, 'edge');
});

test('an anchor already in the list is untouched: 38 -> 39 unfiltered still leads with r2c19', { skip }, async () => {
  const { s, walked } = walker(38, 15, 17);
  await s.leaveViaAny(s.world.exits().filter(e => e.to === 39));
  assert.equal(walked[0].at, 'r2c19'); assert.equal(walked[0].from_anchor, true);
});

test('the two helpers: go doors only, a positive unreachable, and a proven alternative', () => {
  const go = (row, col, extra = {}) => ({ kind: 'go', to: 7, stand_on: { row, col }, reachable: true, verified: true, ...extra });
  const live = [go(1, 1, { reachable: false, verified: false }), go(2, 2), { kind: 'edge', to: 7, stand_on: { row: 3, col: 3 }, reachable: true }];
  assert.equal(liveGoAnchorRow(live, 7, { row: 1, col: 1 })?.reachable, false);
  assert.equal(liveGoAnchorRow(live, 7, { row: 3, col: 3 }), null, 'an edge row is not a go door');
  assert.equal(liveGoAnchorRow(live, 8, { row: 1, col: 1 }), null, 'another destination');
  assert.equal(liveGoAnchorRow(null, 7, { row: 1, col: 1 }), null);
  assert.equal(absentAnchorRefusedLive([go(2, 2)], live[0]), true);
  assert.equal(absentAnchorRefusedLive([go(2, 2, { verified: false })], live[0]), false, 'goal-exempt is not proven');
  assert.equal(absentAnchorRefusedLive([go(2, 2, { to: 9 })], live[0]), false, 'proven, but to another room');
  assert.equal(absentAnchorRefusedLive([go(2, 2)], go(1, 1, { reachable: true, verified: false })), false, 'unverified is not unreachable');
  assert.equal(absentAnchorRefusedLive([go(2, 2)], go(1, 1, { reachable: null })), false, 'unknown is not unreachable');
  assert.equal(absentAnchorRefusedLive([go(2, 2)], null), false);
});
