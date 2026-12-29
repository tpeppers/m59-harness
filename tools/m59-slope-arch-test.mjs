#!/usr/bin/env node
// The arch at the foot of a slope: a body that has just come down is waited for, not turned away.
// Real An Enigmatic Chamber (2501) geometry, the real walkTo and mover, a virtual clock; no server.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(join(tmpdir(), 'm59-slope-'));
for (const k of ['M59_LEDGER_DIR', 'M59_TACTICS_DIR', 'M59_TRAILS_DIR', 'M59_SPOT_CLAIMS_DIR', 'M59_SHELTER_DIR']) process.env[k] = join(scratch, k);
process.env.M59_CROSSINGS_LEARNED = join(scratch, 'x.json');
process.env.M59_RUNTIME_PROFILE = 'lab'; process.env.M59_EXIT_DEBUG = '0';
const { Session } = await import('./m59-game.mjs');
const { attachStepMasks } = await import('./m59-routes.mjs');
const { sharedRoomGeometry } = await import('./m59-roo.mjs');
const { OF, MOVEON } = await import('./m59-parse.mjs');
const map = JSON.parse(readFileSync(fileURLToPath(new URL('../substrate/m59-map.json', import.meta.url)), 'utf8'));
attachStepMasks(map);
const geo = sharedRoomGeometry(map.rooms[2501]);
let now = 1e12; Date.now = () => now;
const later = globalThis.setTimeout; globalThis.setTimeout = (f, ms = 0, ...a) => later(() => { now += ms; f(...a); }, 0);

function body(row, col, ms) {
  const packets = [], self = { id: 1, flags: 4, ...geo.standPointWire(row, col), row, col, predicted: false };
  const c = { selfId: 1, self, evSeq: 0, rsc: new Map(), room: { id: 55, security: geo.security, flags: 0, objects: new Map([[1, self]]) },
    vitals: () => ({ health: { value: 76, max: 76 }, vigor: { value: 200, max: 200 } }), face() {}, stand() {}, roomContents() { return 1; }, async waitFor() { return { events: [] }; },
    predictSelf(p) { this.self = { ...this.self, ...p, predicted: true }; this.room.objects.set(1, this.self); },
    moveTo(x, y) { now += ms; packets.push([x, y]); this.predictSelf({ x, y, row: Math.floor(y / 64), col: Math.floor(x / 64) }); } };
  const s = Object.assign(Object.create(Session.prototype), { client: c, world: { map, room: map.rooms[2501], geometry: geo }, movementGeneration: 0, name: 'offline',
    need: () => c, moveSpeed: () => 18, movementWasCancelled: () => false, pacer: { async submit(_k, r) { return r(); } }, async confirmPosition() { c.self.predicted = false; return c.self; },
    async _askStrategies() { return null; }, _blinkPointHere: () => null, noteTransit() {}, planSameRoomDoors: () => null, threatsHere: () => [], async walkThroughOperableDoor() { return null; } });
  Object.defineProperty(s, 'live', { value: true });
  return { s, c, packets };
}
const high = () => ({ roomId: 55, min: 15372, max: 24000, lastFloor: 15372, updatedAt: now, graceUntil: now + 500, mode: 'walk', settleAt: now + 4000 });
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok   ${name}`); };

await test('down the slope and out west, however fast it walks', async () => {
  for (const ms of [150, 300, 1000]) {
    const { s, c, packets } = body(35, 43, ms), out = await s.walkTo(1, 31, { maxSteps: 900 });
    assert.equal(out.arrived, true, `${ms} ms: ${JSON.stringify(out).slice(0, 200)}`);
    assert.deepEqual([c.self.row, c.self.col], [31, 1]); assert.ok(packets.length < 30, `${packets.length} packets`);
  }
});
await test('the arch is still shut to a body that may be too high, and opens when it has come down', async () => {
  const { s, packets } = body(41, 18, 0); s.collisionVertical = high();
  assert.equal(s.validateFineTarget(1108, 2656, { slide: false }).reason, 'geometry_blocked');
  const began = now, out = await s.queueValidatedMove(1108, 2656, { slide: false });
  assert.equal(out.sent, true); assert.equal(packets.length, 1); assert.ok(now - began >= 1000 && now - began <= 4000, `${now - began} ms`);
});
await test('a wall is answered at once, and an order that changes ends the wait', async () => {
  const wall = body(41, 18, 0); wall.s.collisionVertical = high(); let began = now;
  const into = await wall.s.queueValidatedMove(18 * 64 + 32, 45 * 64, { slide: false });
  assert.equal(into.validation.reason ?? 'geometry_blocked', 'geometry_blocked'); assert.ok(wall.c.self.row < 45); assert.equal(now, began, 'no wait at a wall');
  const gone = body(41, 18, 0); gone.s.collisionVertical = high(); began = now;
  later(() => gone.s.movementGeneration++, 5);
  const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => later(() => { now += ms; f(...a); }, 10);
  try { assert.equal((await gone.s.queueValidatedMove(1108, 2656, { slide: false })).sent, false); } finally { globalThis.setTimeout = real; }
  assert.ok(now - began <= 200); assert.equal(gone.packets.length, 0);
});
const beast = (c, row, col) => c.room.objects.set(9, { id: 9, flags: OF.ATTACKABLE | MOVEON.NO, ...geo.standPointWire(row, col), row, col, nameRsc: 'troll' });
await test('a body under attack does not wait: it is refused at once', async () => {
  for (const attack of [b => { b.s.damagedAt = now - 1000; }, b => beast(b.c, 41, 20)]) {
    const b = body(41, 18, 0); b.s.collisionVertical = high(); attack(b);
    const began = now; await b.s.queueValidatedMove(1108, 2656, { slide: false });
    assert.equal(now, began, 'no wait'); assert.ok(b.c.self.col >= 17 && !(b.c.self.x === 1108), 'and not through the arch');
  }
  const b = body(41, 18, 0); b.s.collisionVertical = high(); const began = now;
  const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => later(() => { now += ms; if (now - began >= 300) beast(b.c, 41, 20); f(...a); }, 0);
  try { await b.s.queueValidatedMove(1108, 2656, { slide: false }); } finally { globalThis.setTimeout = real; }
  assert.ok(now - began >= 300 && now - began <= 500, `an attacker that comes near ends it: ${now - began} ms`);
});
await test('a fleeing body with another way takes it, without a pause', async () => {
  // Hurt on the way down, and sent back up to the hall: the way that is open.
  const b = body(41, 18, 200); b.s.collisionVertical = high(); b.s.damagedAt = now; beast(b.c, 39, 19);
  const began = now, out = await b.s.walkTo(36, 36, { maxSteps: 100 });
  assert.equal(out.arrived, true, JSON.stringify(out).slice(0, 200)); assert.ok(now - began <= b.packets.length * 200 + 1500, `${now - began} ms for ${b.packets.length} packets`);
});
await test('a fleeing body whose only way is the arch still gets out', async () => {
  const b = body(35, 43, 300); let asked = 0, out; const began = now;
  do { b.s.damagedAt = now; out = await b.s.walkTo(1, 31, { maxSteps: 900 }); asked++; now += 500; } while (!out.arrived && asked < 12);
  assert.equal(out.arrived, true, JSON.stringify(out).slice(0, 200)); console.log(`         ${asked} order(s), ${(now - began) / 1000} s, ${b.packets.length} packets`);
});
rmSync(scratch, { recursive: true, force: true });
console.log(`${n} passed, 0 failed`);
process.exit(0);
