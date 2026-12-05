// m59-press-test.mjs -- offline. PRESS grinds against a closed gate without moving sideways and walks through when it
// opens; it never slides, never re-plans, and ends on its budget, a room change or a cancel.
import assert from 'node:assert/strict';
import { pressFine } from './m59-press.mjs';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok', name); };

/** A fake session on a line y = 1000; the gate is the band 990..1000 > y > 950 (kod wire units), open when `open()`. */
function fake({ open, start = { x: 500, y: 1000 }, blocker = null }) {
  let T = 0, cancelled = false;
  const c = { room: { id: 7 }, self: { ...start } };
  const sent = [];
  const session = {
    client: null, movementGeneration: 1,
    need: () => c,
    movementWasCancelled: () => cancelled,
    stepFine: async (x, y, opts) => {
      sent.push({ x, y, opts });
      T += 40;
      const inGate = y < 990 && y > 950;
      if (inGate && !open(T)) return { moved: false, reason: 'geometry_blocked' };
      if (blocker && Math.hypot(x - blocker.x, y - blocker.y) < 40) return { moved: false, reason: 'object_blocked' };
      c.self = { x, y };
      return { moved: true };
    },
  };
  session.client = c;
  return { session, c, sent, clock: { now: () => T, sleep: async ms => { T += ms; } }, cancel: () => { cancelled = true; } };
}

await test('grinds at the closed gate, sends only straight steps with no slide, and walks through when it opens', async () => {
  const f = fake({ open: t => t >= 3000 });
  const r = await pressFine(f.session, { x: 500, y: 900, ...f.clock });
  assert.equal(r.arrived, true, JSON.stringify(r));
  assert.ok(r.refusals.geometry_blocked > 5, 'it pressed against the gate many times');
  assert.ok(f.sent.every(s => s.x === 500), 'never a sideways step');
  assert.ok(f.sent.every(s => s.opts?.bodyDetour === true), 'every step is all-or-nothing (no slide, no detour)');
  assert.ok(f.clock.now() >= 3000);
});
await test('a gate that never opens ends on the budget, naming the refusal', async () => {
  const f = fake({ open: () => false });
  const r = await pressFine(f.session, { x: 500, y: 900, maxMs: 5000, ...f.clock });
  assert.equal(r.arrived, false); assert.match(r.reason, /press_budget: geometry_blocked/);
  assert.ok(f.c.self.y >= 990, 'it stayed on the near side of the gate');
});
await test('a body in the way is retried like a wall, and the follower goes through once it moves', async () => {
  const blocker = { x: 500, y: 920 };
  const f = fake({ open: () => true, blocker });
  setTimeout(() => {}, 0);
  let n = 0; const orig = f.session.stepFine;
  f.session.stepFine = async (x, y, o) => { if (++n === 30) blocker.y = -1000; return orig(x, y, o); };
  const r = await pressFine(f.session, { x: 500, y: 900, ...f.clock });
  assert.equal(r.arrived, true); assert.ok(r.refusals.object_blocked >= 1);
});
await test('a cancel stops it at once', async () => {
  const f = fake({ open: () => false });
  let n = 0; const orig = f.session.stepFine;
  f.session.stepFine = async (x, y, o) => { if (++n === 3) f.cancel(); return orig(x, y, o); };
  const r = await pressFine(f.session, { x: 500, y: 900, ...f.clock });
  assert.equal(r.arrived, false); assert.equal(r.reason, 'movement_cancelled');
});
await test('a room change stops it', async () => {
  const f = fake({ open: () => true });
  f.session.stepFine = async () => { f.c.room = { id: 8 }; return { moved: true }; };
  const r = await pressFine(f.session, { x: 500, y: 900, ...f.clock });
  assert.equal(r.reason, 'press_left_room');
});
await test('an invalid target is refused before anything is sent', async () => {
  const f = fake({ open: () => true });
  const r = await pressFine(f.session, { x: 'a', y: 900, ...f.clock });
  assert.equal(r.status, 'refused'); assert.equal(f.sent.length, 0);
});
console.log(`${passed} press checks passed`);
