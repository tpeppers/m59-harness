#!/usr/bin/env node
// m59-narrow-passage-stand-test.mjs -- A WALK DOES NOT STAND STILL IN A NARROW PASSAGE. #movement
//
// Western border of the Twisted Wood (587), the three squares r29c44..46. Two causes, both seen in a lab with
// two followers behind a leader, up to 19 s a time, the order saying "coming" all along:
//
//   1. A monster stood on the next square's stand point. The leg walker's detour to that point was refused and
//      the walk ended, on every order, without a packet; the journey out of the room went round it in a second.
//   2. A side step inside the square went out, and the step after it was judged from the place the body had just
//      left: refused, so the same small step was sent again, 5 s a pass.
//
// Offline: real 587 geometry from substrate/m59-map.json, a clock that jumps, no socket, no roster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(), 'm59-passage-stand-'));
for (const [k, v] of Object.entries({ M59_LEDGER_DIR: 'ledger', M59_TACTICS_DIR: 'tactics', M59_TRAILS_DIR: 'trails',
  M59_SPOT_CLAIMS_DIR: 'claims', M59_SHELTER_DIR: 'shelters', M59_CROSSINGS_LEARNED: 'crossings.json' }))
  process.env[k] = join(scratch, v);
const { Session } = await import('./m59-game.mjs');
const { loadMap } = await import('./m59-map.mjs');
const { sharedRoomGeometry } = await import('./m59-roo.mjs');
const { attachStepMasks } = await import('./m59-routes.mjs');

const map = loadMap(); attachStepMasks(map);
const geo = sharedRoomGeometry(map.rooms[587]);
let now = 1e12; Date.now = () => now;
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(() => { now += ms; fn(...a); }, 0);
const at = (x, y) => ({ x, y, row: Math.floor(y / 64), col: Math.floor(x / 64) });

// A body at a fine place. As on the wire, the server keeps where it was sent and says so only when it is asked.
function walker(x, y, monster = null) {
  let server = at(x, y); const sent = [];
  const self = { id: 1, flags: 4, ...server, predicted: false };
  const c = { selfId: 1, self, evSeq: 0, rsc: new Map(),
    room: { id: 55, security: geo.security, flags: 0, objects: new Map([[1, self]]) },
    vitals: () => ({ health: { value: 76, max: 76 }, vigor: { value: 200, max: 200 } }),
    face() {}, stand() {}, roomContents: () => 1, waitFor: async () => ({ events: [] }),
    predictSelf(p) { this.self = { ...this.self, ...p, predicted: true }; this.room.objects.set(1, this.self); },
    moveTo(mx, my) { now += 200; server = at(mx, my); sent.push(server); } };
  if (monster) c.room.objects.set(9, { id: 9, flags: 9, ...at(...monster), name: 'orc' });
  const s = Object.assign(Object.create(Session.prototype), { client: c, name: 'offline', movementGeneration: 0,
    world: { map, room: map.rooms[587], geometry: geo }, need: () => c, moveSpeed: () => 18,
    movementWasCancelled: () => false, pacer: { submit: async (_k, run) => run() },
    async confirmPosition() { c.self = { ...c.self, ...server, predicted: false }; c.room.objects.set(1, c.self); return c.self; },
    _askStrategies: async () => null, _blinkPointHere: () => null, noteTransit() {}, planSameRoomDoors: () => null,
    threatsHere: () => [], walkThroughOperableDoor: async () => null });
  Object.defineProperty(s, 'live', { value: true });
  return { s, c, sent };
}
const clearOfMonster = (from, sent, [mx, my]) => {
  for (const p of sent) {
    const n = Math.ceil(Math.hypot(p.x - from.x, p.y - from.y)) || 1;
    for (let i = 0; i <= n; i++) if (Math.hypot(from.x + (p.x - from.x) * i / n - mx, from.y + (p.y - from.y) * i / n - my) < 15) return false;
    from = p;
  }
  return true;
};

for (const [name, from, monster] of [
  ['on the stand point of the next square', [2968, 1860], [2910, 1890]],
  ['at the south wall of the next square', [2968, 1860], [2902, 1898]],
  ['two squares on, at the end of a long leg', [2976, 1888], [2878, 1898]],
  ['in the passage, the walker still before it', [3056, 1824], [2902, 1898]],
]) test(`a monster ${name} does not end the walk`, async () => {
  const { s, c, sent } = walker(...from, monster);
  const r = await s.walkTo(37, 29, { maxSteps: 120, hardCap: 400 });
  assert.equal(r.arrived, true, JSON.stringify(r).slice(0, 300));
  assert.deepEqual([c.self.row, c.self.col], [29, 37]);
  assert(clearOfMonster(at(...from), sent, monster), 'no packet goes through the monster');
});

test('a monster that fills the passage still stops the walk, and nothing is sent through it', async () => {
  const { s, c, sent } = walker(2968, 1860);
  for (const [i, y] of [1866, 1882, 1898, 1914, 1930].entries()) c.room.objects.set(20 + i, { id: 20 + i, flags: 9, ...at(2870, y), name: 'orc' });
  const r = await s.walkTo(37, 29, { maxSteps: 120, hardCap: 400 });
  assert.notEqual(r.arrived, true);
  assert(sent.every(p => p.x > 2870), JSON.stringify(sent));
});

for (const col of [40, 38]) test(`the step after a side step goes from where the body is now: r29c45 to r29c${col}`, async () => {
  const { s, c, sent } = walker(2909, 1882);
  assert((s.threadInto(c.self, 29, col).vias ?? []).length > 0, 'this step needs a side step first');
  const r = await s.step(col, 29, {});
  assert.equal(r.moved, true, JSON.stringify(r).slice(0, 300));
  assert.equal(c.self.col, col);
  assert.equal(sent.length, 2, 'one side step, one step');
});
