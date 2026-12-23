// Offline: nobody's value is forgotten, whoever reads and however seldom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OldestFirst } from './oldest-first.mjs';

const KEYS = Array.from({ length: 26 }, (_, i) => `c${i + 1}`), TTL = 60_000, EVERY = 1500;

// Four hours. Boards read all keys in the same order each time; the timer turns once every 1.5 s.
function hours(boardEvery, { broken = null } = {}) {
  let now = 0, made = 0, worst = 0, burst = 0;
  const kept = new OldestFirst({ ttlMs: TTL, now: () => now });
  const make = key => () => { made++; if (key === broken && now > 0) throw Error('cannot be made'); return now; };
  const live = new Map(KEYS.map(k => [k, make(k)]));
  for (let nextBoard = 0; now < 4 * 3_600_000; now += EVERY) {
    if (now >= nextBoard) {
      const before = made; for (const k of KEYS) { const v = kept.get(k, live.get(k)); if (k !== broken) worst = Math.max(worst, now - v); }
      if (now > 0) burst = Math.max(burst, made - before);
      nextBoard = now + boardEvery;
    }
    const before = made; try { kept.renew(live); } catch (e) { assert.equal(e.message, 'cannot be made'); }
    assert.ok(made - before <= 1, 'one at a time');
  }
  return { worst, burst };
}

test('26 characters: no value is ever older than a minute and a half and a bit, read every second or every five minutes', () => {
  for (const every of [EVERY, 5000, 15_000, 60_000, 300_000]) {
    const { worst, burst } = hours(every);
    assert.ok(worst <= TTL + 26 * EVERY, `board every ${every} ms: ${worst} ms old`);
    assert.equal(burst, 0, 'a board never pays for a renewal');
  }
});
test('one that cannot be made does not hold up the other 25', () => {
  assert.ok(hours(5000, { broken: 'c1' }).worst <= TTL + 26 * EVERY);
});
test('more keys than turns: the limit still holds', () => {
  let now = 0; const kept = new OldestFirst({ ttlMs: 10_000, now: () => now }), live = new Map(Array.from({ length: 50 }, (_, i) => [`k${i}`, () => now]));
  for (const [k, m] of live) kept.get(k, m);
  let worst = 0; for (; now < 600_000; now += 1000) { kept.renew(live); for (const [k, m] of live) worst = Math.max(worst, now - kept.get(k, m)); }
  assert.ok(worst <= 60_000, String(worst));
});
test('somebody who left is forgotten, and made afresh when back', () => {
  let n = 0; const kept = new OldestFirst({ ttlMs: 1000, now: () => 0 }), make = () => ++n;
  assert.equal(kept.get('a', make), 1); kept.renew(new Map()); assert.equal(kept.get('a', make), 2);
});
