#!/usr/bin/env node
// m59-long-leg-detour-test.mjs -- A LONG LEG AROUND A BODY IS WALKED TO ITS END. #movement
//
// King's Road (150), north door to the door r31c69 in the south-east, behind a wall. Seen live 2026-12-29: another
// character stood on the next step, so the walk went round it with 24 fine steps toward a bend 27 squares off. They
// ran out 4 squares short, the walk was given up, and the door was then felt for straight through the wall:
// 390 packets in 6.5 minutes over the same twenty points. The recorded points are the ones asserted here.
//
// Offline: real 150 geometry, no socket, no roster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bastionHarness } from './fixtures/bastion-fallback-client.mjs';

const h = await bastionHarness();
const road = (x, y, bodies = []) => {
  const f = h.fixture({ from: { room: 150, x, y }, bodies }, { bodies: true, maxPackets: 700, maxMs: 60000 });
  f.points = () => f.packets.map(p => `${p.x},${p.y}`);
  return f;
};
const body = (id, x, y, flags) => ({ id, x, y, row: y >> 6, col: x >> 6, flags });
// The other character on the next step, and any monster in the room: that is what makes the walk go round.
const LIVE = [body(4437, 2816, 384, 5), body(9, 1000, 2500, 1)];

test('the walk past the body goes on to the door', async () => {
  const f = road(2784, 336, LIVE);
  const r = await f.s.walkTo(69, 31, { maxSteps: 94 });
  assert.deepEqual(f.points().slice(0, 4), ['2800,392', '2840,432', '2880,472', '2912,520'], 'the live way round');
  assert.equal(f.points()[23], '3665,1777', 'where the 24 steps ended live');
  assert.equal(r.arrived, true, r.reason);
  assert.deepEqual([f.c.self.row, f.c.self.col], [31, 69]);
  assert.ok(f.packets.length <= 40, `${f.packets.length} packets`);
});

test('a detour that gets no nearer still ends the walk', async () => {
  const f = road(2784, 336, LIVE);
  const fine = f.s.walkFine; let asked = 0;
  f.s.walkFine = async function (...a) { asked++; return { arrived: false, reason: 'ran out of steps', steps: 24 }; };
  const r = await f.s.walkTo(69, 31, { maxSteps: 94 });
  f.s.walkFine = fine;
  assert.equal(r.arrived, false); assert.equal(asked, 1); assert.equal(f.packets.length, 0);
});

test('a fine walk that circles in front of a wall stops', async () => {
  const f = road(3665, 1777);
  const r = await f.s.walkFine(4448, 2016, { maxSteps: 94 });
  assert.equal(r.arrived, false); assert.equal(r.reason, 'ran out of steps');
  assert.ok(f.points().includes('4385,1884') && f.points().includes('4379,1887'), 'the live circle');
  assert.ok(f.packets.length < 130, `${f.packets.length} packets; it was over 500`);
});

test('a fine walk along a wall to an open goal is unchanged', async () => {
  const f = road(2912, 520);
  const r = await f.s.walkFine(3872, 1952, { maxSteps: 60 });
  assert.equal(r.arrived, true); assert.equal(f.packets.length, 22);
});
