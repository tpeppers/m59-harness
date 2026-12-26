#!/usr/bin/env node
// Offline: leaving the Bookmaker's hall from the CHEST side (section 4) crosses the secret door
// first, and a crossing that stops in the doorway is not reported as a crossing.
//
//   node --test tools/m59-chestroom-exit-test.mjs
//
// PROD, 2026-10-01. Camilla (t9) stood in the chest corridor at r11c4 and every journey out of
// 714 failed with `guild door 53 trigger not reached`, the keeper logging "coarse grid failed
// (no route through the geometry), trying fine grid to ... [requested square r11c13]". Door 53's
// trigger is in section 3; she was in section 4. Two defects, either sufficient:
//
//   1. substrate/m59-ceiling-doors.json was baked at step-mask version 6 and the runtime enforces
//      7 (adba179). `applyCeilingDoors` refuses a table of another version WHOLESALE, so no
//      ceiling door in any of the 26 rooms ever opened in the mover's geometry: the password was
//      said, the server raised the door, and the mover still refused r7c7 -> r7c8.
//   2. `guildSection` filed r7c7 in section 3. Its membership test accepted the planner's goal
//      exemption, and the one step a shut door refuses is exactly the exempted last step. So the
//      body stopping in the doorway read as "crossed", the door shut behind the five-second
//      timer, and the next leg set off for door 53 from a square sealed in with the chests.
//
// The mover here is honest the way the live one is: a step lands only if `moverStepLands` says
// so, and a walk stops at the first step it cannot take.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sharedRoomGeometry, STEP_MASK_VERSION } from './m59-roo.mjs';
import { attachStepMasks } from './m59-routes.mjs';
import { applyCeilingDoors } from './m59-ceiling-doors.mjs';
import { guildPassage, guildSection, doors, doorwayAt, bodiesOn, HALLS, LANE_QUEUE_BUDGET_MS, waitForLane } from './m59-guild-passage.mjs';
import { OF } from './m59-parse.mjs';

const OPEN = { 59: 190, 55: 230, 53: 240, 3: 250 };
const onLane = p => doors[3].lane.some(([r, c]) => r === p.row && c === p.col);

// `world` shares one map, geometry, door state and set of bodies between two sessions (`selfId`
// tells them apart); `concurrent` makes every step and every clock sleep yield to the event loop,
// so two passages interleave square by square, and leaves the doors to the passages (no shut at the
// start of each walk, which would slam a door the other body just opened).
// The parsed map is read once (it is most of a run's time): a world never outlives the next one's
// creation, and creating one resets every door in the geometry with its own empty `observed`.
let MAP = null;
function makeWorld() {
  const map = MAP ??= (() => { const m = JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url)));
    attachStepMasks(m); return m; })();
  const g = sharedRoomGeometry(map.rooms[714]), observed = new Map();
  applyCeilingDoors(map, 714, observed);
  // `headOn` records every step one passage body refused because another stood on a LANE square:
  // the face-off in the one-square doorway the lane logic exists to prevent.
  return { map, g, observed, objects: new Map(), opened: [], headOn: [] };
}
const tick = () => new Promise(r => setImmediate(r));
const later = ms => new Promise(r => setTimeout(r, ms));

// `stepMs` (a number, or a function returning one) delays every step, and `passwordMs` the server's
// answer to the word, in real time: the live round trip in which the door is not yet seen open.
function hall(start, { refuseAcross = false, bodies = [], onSleep = null, world = makeWorld(), selfId = 1,
                       concurrent = false, name = 'Self', stepMs = 0, passwordMs = 0, random = null } = {}) {
  const { map, g, observed, objects, opened, headOn } = world, log = [];
  const delay = v => typeof v === 'function' ? v() : v;
  const pace = async () => { const ms = delay(stepMs); if (ms > 0) await later(ms); else await tick(); };
  // Other bodies: players standing still, which the mover cannot step onto (object_blocked).
  for (const b of bodies) objects.set(b.id, { flags: OF.PLAYER, ...b });
  const trail = [{ ...start }], said = [];
  const c = { selfId, self: { ...start }, room: { id: 2572, sectorHeights: observed, objects }, evSeq: 0, events: [],
    waitFor: async ({ since, match }) => ({ events: c.events.filter(e => e.seq > since && (!match || match(e))) }) };
  // In a shared world this session's own body is one of the objects the other session sees.
  if (concurrent) objects.set(selfId, { id: selfId, flags: OF.PLAYER, name, get row() { return c.self.row; }, get col() { return c.self.col; } });
  const open = id => {
    // Concurrent, the door carries when it opened, as the live sector-height reading does: the other
    // body reads "open" from it (doorOpenNow) while it is open.
    opened.push(id); observed.set(id, { type: 5, height: OPEN[id], ...(concurrent ? { at: Date.now() } : {}) });
    c.events.push({ kind: 'sector-height', sector: id, room: 2572, height: OPEN[id], speed: 0,
      at: Date.now(), seq: ++c.evSeq });
    applyCeilingDoors(map, 714, observed);
  };
  const shutAll = () => { if (concurrent) return; observed.clear(); applyCeilingDoors(map, 714, observed); };
  c.go = () => {
    const { row, col } = c.self;
    if (col === 28 && [3, 4].includes(row)) open(59);
    else if (col === 10 && [18, 19].includes(row)) open(55);
    else if (col === 13 && [11, 13].includes(row)) open(53);
  };
  const occupied = (row, col) => [...objects.values()].some(o => o.id !== selfId && o.row === row && o.col === col);
  const blockedBy = (row, col) => {
    if (concurrent && onLane({ row, col })) headOn.push({ name, at: { ...c.self }, into: { row, col } });
    return 'object_blocked';
  };
  const lands = (row, col) => !occupied(row, col) && g.moverStepLands(c.self.row, c.self.col, row, col) &&
    !(refuseAcross && c.self.row === 7 && c.self.col === 7 && row === 7 && col === 8);
  const s = { need: () => c, world: { geometry: g }, pacer: { submit: async (_k, fn) => fn() },
    async step(col, row) {
      if (concurrent) await pace();
      if (!lands(row, col)) return { moved: false, reason: occupied(row, col) ? blockedBy(row, col) : 'the mover refused the step' };
      c.self = { row, col }; trail.push({ row, col }); return { moved: true };
    },
    // Every walk starts with the doors shut: they close five seconds after opening, and a
    // walk between two doors is longer than that.
    async walkTo(col, row) {
      shutAll();
      const path = g.path(c.self.row, c.self.col, row, col);
      if (!path.found) return { reason: 'coarse grid failed (no route through the geometry)' };
      for (const next of path.steps) {
        if (concurrent) await pace();
        if (!lands(next.row, next.col)) return { reason: occupied(next.row, next.col) ? blockedBy(next.row, next.col) : 'no_ground_gained' };
        c.self = { row: next.row, col: next.col }; trail.push({ ...c.self });
      }
      return { arrived: true };
    } };
  const slept = [];
  const k = { s, note: (what, facts) => log.push({ what, ...facts }), ...(random ? { random } : {}),
    sayHallPassword: async () => {
      said.push({ ...c.self, lane: bodiesOn(c, doors[3].lane).length });
      const ms = delay(passwordMs); if (ms > 0) await later(ms);
      open(3); return { ok: true };
    },
    // The lane queue runs on this clock: `onSleep` lets a test move the other bodies between waits.
    clock: { now: Date.now, sleep: async ms => {
      slept.push({ ms, at: { ...c.self } }); onSleep?.({ c, objects, slept });
      if (concurrent) await new Promise(r => setTimeout(r, Math.max(1, ms / 25)));
    } } };
  return { k, c, g, map, observed, opened, log, objects, trail, said, slept };
}
const sleptMs = slept => slept.reduce((t, w) => t + w.ms, 0);
// The commit settle at the column mouth r15c4 is a second look before committing, not a queue.
const atMouth = p => p.row === 15 && p.col === 4;
const queued = slept => slept.filter(w => !atMouth(w.at));

test('the shipped ceiling table is the version the runtime will apply', () => {
  const table = JSON.parse(readFileSync(new URL('../substrate/m59-ceiling-doors.json', import.meta.url)));
  assert.equal(table.version, STEP_MASK_VERSION,
    'a table of another version is refused wholesale, and every ceiling door stays shut in the mover');
});

test('with the secret door open, the mover can step from the doorway to its across square', () => {
  const { g, map, observed } = hall({ row: 11, col: 4 });
  assert.equal(g.moverStepLands(7, 7, 7, 8), false, 'shut, the slab refuses the step');
  observed.set(3, { type: 5, height: OPEN[3] });
  assert.ok(applyCeilingDoors(map, 714, observed), 'the open state is applied, not refused');
  assert.equal(g.moverStepLands(7, 7, 7, 8), true, 'open, the step lands');
});

test('the doorway square r7c7 is still the chest side', () => {
  for (const [r, c] of [[10, 4], [11, 4], [13, 4], [14, 4], [7, 4], [7, 7]])
    assert.equal(guildSection(r, c), 4, `r${r}c${c}`);
  assert.equal(guildSection(7, 8), 3, 'the across square is section 3');
});

test('from r11c4 the way out starts at the secret door, then 53, 55 and 59', async () => {
  const { k, c, opened, log } = hall({ row: 11, col: 4 });
  assert.equal(guildSection(c.self.row, c.self.col), 4);
  await guildPassage(k, 0, () => false);
  assert.equal(opened[0], doors[3].sector, 'the first door worked is sector 3, the spoken one');
  assert.deepEqual(opened, [3, 53, 55, 59]);
  assert.equal(guildSection(c.self.row, c.self.col), 0, 'out in the foyer');
  const first = log.find(e => e.what === 'guild door passage');
  assert.equal(first.sector, 3);
  assert.deepEqual(first.at, { row: 7, col: 8 }, 'the crossing ends ON the across square');
});

test('a crossing that stops in the doorway is not reported as crossed', async () => {
  const { k, c, log } = hall({ row: 11, col: 4 }, { refuseAcross: true });
  await assert.rejects(guildPassage(k, 0, () => false), /guild door 3 could not be crossed/,
    'not "guild door 53 trigger not reached" from a square sealed in with the chests');
  assert.deepEqual(c.self, { row: 7, col: 7 });
  const passages = log.filter(e => e.what === 'guild door passage');
  assert.equal(passages.length, 3);
  assert.ok(passages.every(e => e.sector === 3 && e.crossed === false));
});

// ------------------------------------------------------------------ the door-3 stub (prod 2026-12-25)
//
// Six bodies deadlocked in door 3's stub r7c4..r7c7 for five hours: r7c5..r7c7 are filed with the
// chests, so a body there read "at the chests" and, going out, walked WEST to the trigger r7c4 --
// where two bodies heading out needed the stub free to cross east.
const OTHER = (row, col, name = 'Janice', id = 77) => ({ id, row, col, name });

test('the stub r7c5..r7c7 is door 3\'s doorway; the trigger, the across square and every other hall have none', () => {
  for (const col of [5, 6, 7]) {
    const d = doorwayAt(7, col);
    assert.ok(d && d.index === 3 && d.door.sector === 3, `r7c${col} is door 3's doorway`);
    assert.equal(guildSection(7, col), 4, 'and still filed with the chests, all doors shut (a crossing needs that)');
  }
  for (const [r, c] of [[7, 4], [7, 8], [8, 4], [18, 4]]) assert.equal(doorwayAt(r, c), null, `r${r}c${c} is not a doorway`);
  // 713, 703 and 704: every trigger is adjacent to its door, so no door there has a stub to model.
  for (const room of [713, 703, 704]) assert.ok(HALLS[room].doors.every(d => !d.stub && !d.lane), `hall ${room} has no stub`);
  assert.equal(HALLS[714].doors.filter(d => d.stub).length, 1, '714 has exactly one');
});

test('going OUT from r7c6 with the trigger taken: east through the door, never west to the busy trigger', async () => {
  const { k, c, opened, trail } = hall({ row: 7, col: 6 }, { bodies: [OTHER(7, 4)] });
  await guildPassage(k, 0, () => false);
  assert.equal(opened[0], 3, 'door 3 first, said from where it stood');
  assert.ok(!trail.some(p => p.row === 7 && p.col < 6), 'never one square west of where it started');
  assert.equal(guildSection(c.self.row, c.self.col), 0, 'out in the foyer');
});

test('going OUT from r7c6, the door already open: walks through without saying the word again', async () => {
  const { k, c, map, observed, said, trail } = hall({ row: 7, col: 6 });
  observed.set(3, { type: 5, height: 250, at: Date.now() });
  applyCeilingDoors(map, 714, observed);
  await guildPassage(k, 3, () => false);
  assert.equal(said.length, 0, 'no saying while it is open (no 160/250 flicker)');
  assert.ok(trail.some(p => p.row === 7 && p.col === 8), 'across the door');
  assert.ok(trail.every(p => p.col >= 6), 'east only');
  assert.equal(guildSection(c.self.row, c.self.col), 3);
  assert.ok(!onLane(c.self), `and arrived OFF the lane, not on the across square the next body needs (r${c.self.row}c${c.self.col})`);
});

test('going IN from r7c6 with the trigger free: on down the column to the chest room, not "arrived" in the doorway', async () => {
  const { k, c } = hall({ row: 7, col: 6 });
  await guildPassage(k, 4, () => false);
  assert.equal(doorwayAt(c.self.row, c.self.col), null, 'out of the doorway');
  assert.ok(c.self.row >= 15, `in the chest room (r${c.self.row}c${c.self.col})`);
});

test('going IN from r7c6 with the trigger taken: out east, queue outside the lane, in once it clears', async () => {
  const { k, c, slept, trail, log } = hall({ row: 7, col: 6 }, { bodies: [OTHER(7, 4)],
    onSleep: ({ objects, slept }) => { if (slept.length >= 2) objects.delete(77); } });
  await guildPassage(k, 4, () => false);
  assert.ok(slept.length >= 2, 'it waited');
  assert.ok(slept.every(w => !onLane(w.at)), 'every wait was OUTSIDE the lane: ' + JSON.stringify(slept.map(w => w.at)));
  assert.deepEqual(slept[0].at, { row: 9, col: 10 }, 'on the hall side\'s waiting square');
  assert.ok(log.some(e => e.what === 'guild doorway busy: queueing outside it'));
  assert.ok(c.self.row >= 15 && guildSection(c.self.row, c.self.col) === 4, `then in, to the chest room (r${c.self.row}c${c.self.col})`);
  assert.ok(trail.some(p => p.row === 7 && p.col === 8), 'by way of the door, east then back west');
});

test('from the chest room, going OUT with the trigger taken: waits in the chest room, says nothing until it clears', async () => {
  const { k, c, slept, said, trail } = hall({ row: 17, col: 4 }, { bodies: [OTHER(7, 4)],
    onSleep: ({ objects, slept }) => { if (slept.length >= 3) objects.delete(77); } });
  await guildPassage(k, 0, () => false);
  assert.ok(slept.length >= 3);
  assert.ok(queued(slept).every(w => w.at.row === 17 && w.at.col === 2), 'queued at r17c2, off the column and its mouth');
  // Every wait was at r17c2, and the column (rows below 15) was entered only after the last visit there.
  const lastWaitSpot = trail.map(p => p.row === 17 && p.col === 2).lastIndexOf(true);
  const firstColumn = trail.findIndex(p => p.row < 15);
  assert.ok(lastWaitSpot > 0 && firstColumn > lastWaitSpot, 'did not set foot in the column while the lane was busy: ' + JSON.stringify(trail));
  assert.ok(said.length >= 1 && said.every(x => x.lane === 0), 'the word was only said with no other body on the lane');
  assert.equal(guildSection(c.self.row, c.self.col), 0);
});

test('a doorway that never clears: one bounded queue for the whole passage, then the refusal hall-access retries, and no word said', async () => {
  const { k, slept, said } = hall({ row: 17, col: 4 }, { bodies: [OTHER(7, 5, 'Piggy', 78)] });
  await assert.rejects(guildPassage(k, 0, () => false),
    /guild door 3 could not be crossed: the doorway is occupied \(Piggy at r7c5\)/);
  const total = sleptMs(slept);
  assert.ok(total >= LANE_QUEUE_BUDGET_MS && total < LANE_QUEUE_BUDGET_MS + 2000, `queued ${total} ms, the budget and no more`);
  assert.ok(slept.every(w => w.ms <= 500), 'in slices of half a second at most (an interruption is seen in time)');
  assert.equal(said.length, 0);
});

// ------------------------------------------------------------------ review of c8bc297a: the column and the east end

test('the lane runs from the column mouth r15c4 up c4 and along row 7 to r7c8; the waiting squares are off it', () => {
  const d = doors[3];
  for (let r = 8; r <= 15; r++) assert.ok(onLane({ row: r, col: 4 }), `r${r}c4 is lane`);
  assert.deepEqual(d.lane[0], [15, 4], 'ordered from the inner mouth');
  assert.deepEqual(d.lane[d.lane.length - 1], [7, 8], 'to the outer end');
  for (const side of ['inner', 'outer']) {
    assert.ok(!onLane({ row: d.wait[side][0], col: d.wait[side][1] }), `wait.${side} is off the lane`);
    assert.ok(!onLane({ row: d.clear[side][0], col: d.clear[side][1] }), `clear.${side} is off the lane`);
    assert.notDeepEqual(d.clear[side], d.wait[side], `an arrival does not walk onto the ${side} queue`);
  }
});

test('from the chest room, going OUT with a body in the COLUMN: queues at r17c2, never enters the column', async () => {
  const { k, c, slept, trail } = hall({ row: 18, col: 4 }, { bodies: [OTHER(11, 4)],
    onSleep: ({ objects, slept }) => { if (slept.length >= 4) objects.delete(77); } });
  await guildPassage(k, 3, () => false);
  assert.deepEqual(slept[0].at, { row: 17, col: 2 });
  const lastWaitSpot = trail.map(p => p.row === 17 && p.col === 2).lastIndexOf(true);
  assert.ok(trail.findIndex(p => p.row < 15) > lastWaitSpot, 'not into the column until it was clear');
  assert.equal(guildSection(c.self.row, c.self.col), 3);
});

test('going IN from the stub with a body in the COLUMN: out east and queue, never west onto the column', async () => {
  const { k, c, slept, trail } = hall({ row: 7, col: 6 }, { bodies: [OTHER(10, 4)],
    onSleep: ({ objects, slept }) => { if (slept.length >= 2) objects.delete(77); } });
  await guildPassage(k, 4, () => false);
  const firstWait = trail.findIndex(p => p.row === 9 && p.col === 10);
  assert.ok(firstWait > 0 && trail.slice(0, firstWait).every(p => p.col >= 6), 'east first: ' + JSON.stringify(trail.slice(0, firstWait + 1)));
  assert.deepEqual(slept[0].at, { row: 9, col: 10 });
  assert.ok(c.self.row >= 15, `then in (r${c.self.row}c${c.self.col})`);
});

test('the EAST END GIVES WAY: on r7c8 heading in with a body in the stub, it steps back to r9c10 and says nothing until it clears', async () => {
  const { k, c, slept, said, log } = hall({ row: 7, col: 8 }, { bodies: [OTHER(7, 6)],
    onSleep: ({ objects, slept }) => { if (slept.length >= 3) objects.delete(77); } });
  await guildPassage(k, 4, () => false);
  assert.ok(log.some(e => e.what === 'guild doorway: giving way' && e.where === 'outer end'));
  assert.deepEqual(slept[0].at, { row: 9, col: 10 }, 'queued on the hall side, off the lane');
  assert.ok(slept.every(w => !onLane(w.at)));
  assert.ok(said.length >= 1 && said.every(x => x.lane === 0), 'never said the word with the stub occupied');
  assert.ok(c.self.row >= 15, `then in (r${c.self.row}c${c.self.col})`);
});

test('the queue sleeps in slices and stops on an interruption', async () => {
  const { k } = hall({ row: 17, col: 2 }, { bodies: [OTHER(7, 5)] });
  let n = 0;
  const sleepFn = async ms => { assert.ok(ms <= 500, `a slice of ${ms} ms`); n++; };
  await assert.rejects(waitForLane(k, doors[3], 'inner', { sleepFn, guard: () => { if (n >= 3) throw new Error('guild passage paused for survival'); } }),
    /paused for survival/);
  assert.equal(n, 3, 'seen within a slice');
});

test('two bodies released on opposite sides in the same tick: both cross, no head-on, no refusal', async () => {
  const world = makeWorld();
  const A = hall({ row: 17, col: 2 }, { world, selfId: 1, concurrent: true, name: 'Out' });
  const B = hall({ row: 9, col: 10 }, { world, selfId: 2, concurrent: true, name: 'In' });
  const [ra, rb] = await Promise.allSettled([guildPassage(A.k, 3, () => false), guildPassage(B.k, 4, () => false)]);
  assert.equal(ra.status, 'fulfilled', `the body going out: ${ra.reason?.message}`);
  assert.equal(rb.status, 'fulfilled', `the body going in: ${rb.reason?.message}`);
  assert.equal(guildSection(A.c.self.row, A.c.self.col), 3);
  assert.ok(B.c.self.row >= 15 && guildSection(B.c.self.row, B.c.self.col) === 4, `in (r${B.c.self.row}c${B.c.self.col})`);
  assert.ok(!onLane(A.c.self) && !onLane(B.c.self), 'both off the lane at the end');
  // Neither body's walk was ever stopped by the other on the lane.
  const blocked = [...A.log, ...B.log].filter(e => e.what === 'guild door trigger not reached');
  assert.equal(blocked.length, 0);
  // Both orders of release, for the other tie.
  const world2 = makeWorld();
  const B2 = hall({ row: 9, col: 10 }, { world: world2, selfId: 2, concurrent: true, name: 'In' });
  const A2 = hall({ row: 17, col: 2 }, { world: world2, selfId: 1, concurrent: true, name: 'Out' });
  const r2 = await Promise.allSettled([guildPassage(B2.k, 4, () => false), guildPassage(A2.k, 3, () => false)]);
  assert.ok(r2.every(r => r.status === 'fulfilled'), r2.map(r => r.reason?.message).join(' | '));
});

// ------------------------------------------------------------------ the password window (review of 1d7e3fd5)
//
// Between the inbound body's lane check on r7c8 and the door being seen open (the password's round
// trip and the door event, ~0.3-1 s live), an outbound body at the column mouth read r7c8 as "the
// east end, it gives way" and committed to the column, while the inbound one walked into the stub:
// head-on. Reproduced with 200-500 ms of password latency and 60 ms a step, starts r16c4 and r7c9.
const seeded = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

async function release({ out, inn, outFirst = true, stepMs = 0, passwordMs = 0, seed = 1 }) {
  const world = makeWorld();
  const mk = (start, id, name) => hall(start, { world, selfId: id, concurrent: true, name, stepMs, passwordMs, random: seeded(seed * 31 + id) });
  const order = outFirst ? [['out', out, 1, 'Out'], ['in', inn, 2, 'In']] : [['in', inn, 2, 'In'], ['out', out, 1, 'Out']];
  const bodies = Object.fromEntries(order.map(([k, start, id, name]) => [k, mk(start, id, name)]));
  const runs = order.map(([k]) => guildPassage(bodies[k].k, k === 'out' ? 3 : 4, () => false));
  const [r1, r2] = await Promise.allSettled(runs);
  const res = Object.fromEntries(order.map(([k], i) => [k, i ? r2 : r1]));
  return { world, A: bodies.out, B: bodies.in, ra: res.out, rb: res.in };
}
function assertClean({ world, A, B, ra, rb }, label) {
  assert.equal(ra.status, 'fulfilled', `${label}: the body going out: ${ra.reason?.message}`);
  assert.equal(rb.status, 'fulfilled', `${label}: the body going in: ${rb.reason?.message}`);
  assert.equal(guildSection(A.c.self.row, A.c.self.col), 3, `${label}: out (r${A.c.self.row}c${A.c.self.col})`);
  assert.ok(B.c.self.row >= 15 && guildSection(B.c.self.row, B.c.self.col) === 4, `${label}: in (r${B.c.self.row}c${B.c.self.col})`);
  // The mouth r15c4 is lane: a body that arrived standing on it blocks the next body out.
  assert.ok(!onLane(A.c.self) && !onLane(B.c.self), `${label}: both off the lane (out r${A.c.self.row}c${A.c.self.col}, in r${B.c.self.row}c${B.c.self.col})`);
  assert.deepEqual(world.headOn, [], `${label}: no step refused by the other body on the lane`);
  const notReached = [...A.log, ...B.log].filter(e => e.what === 'guild door trigger not reached');
  assert.equal(notReached.length, 0, `${label}: no trigger missed`);
}

test('the password window: password latency and slow steps, out from r16c4 and in from r7c9, both orders -- no head-on', async () => {
  for (const outFirst of [true, false]) for (const passwordMs of [200, 350, 500]) {
    const r = await release({ out: { row: 16, col: 4 }, inn: { row: 7, col: 9 }, outFirst, stepMs: 60, passwordMs });
    assertClean(r, `${outFirst ? 'out' : 'in'} first, password ${passwordMs} ms`);
  }
});

test('at the column mouth, the outbound body counts a body on r7c8 as ahead with the door shut, and gives way', async () => {
  // Starting ON the mouth (on the lane) skips the outside queue: only the commit check stands between it
  // and the column. The door reads shut, as it does while the body on r7c8 waits for its password.
  const { k, c, slept, log } = hall({ row: 15, col: 4 }, { bodies: [OTHER(7, 8)],
    onSleep: ({ objects, slept }) => { if (slept.length >= 3) objects.delete(77); } });
  await guildPassage(k, 3, () => false);
  assert.ok(log.some(e => e.what === 'guild doorway: giving way' && e.where === 'column'), 'gave way at the mouth');
  assert.ok(slept.length >= 3, 'it waited for the body on the east end');
  assert.ok(queued(slept).every(w => !onLane(w.at)), 'off the lane: ' + JSON.stringify(slept.map(w => w.at)));
  assert.ok(!log.some(e => e.what === 'guild door trigger not reached'));
  assert.equal(guildSection(c.self.row, c.self.col), 3);
});

test('the inbound body re-reads the lane with the door open, before it steps into the stub, and gives way', async () => {
  // The column is clear when it lands on r7c8; a body reaches the mouth while the word is in flight.
  const t = hall({ row: 7, col: 8 }, {
    onSleep: ({ objects }) => objects.delete(77) });
  const say = t.k.sayHallPassword;
  let n = 0;
  t.k.sayHallPassword = async () => { if (n++ === 0) t.objects.set(77, { flags: OF.PLAYER, ...OTHER(15, 4) }); return say(); };
  await guildPassage(t.k, 4, () => false);
  const gave = t.log.filter(e => e.what === 'guild doorway: giving way');
  assert.ok(gave.some(e => e.where === 'door open'), 'gave way with the door open: ' + JSON.stringify(gave));
  assert.ok(t.trail.findIndex(p => p.row === 7 && p.col <= 7) > t.trail.findIndex(p => p.row === 9 && p.col === 10),
    'not into the stub before it had stepped back off the lane: ' + JSON.stringify(t.trail));
  assert.ok(t.c.self.row >= 15, `then in (r${t.c.self.row}c${t.c.self.col})`);
});

test('two-body release, randomized starts, latency and order (60 runs): both cross, never head-on', async () => {
  const outs = [[16, 2], [16, 4], [16, 6], [17, 2], [17, 4], [18, 3], [18, 4], [19, 5], [20, 4]];
  const ins = [[7, 9], [7, 10], [8, 9], [8, 10], [9, 9], [9, 10], [6, 9], [5, 10], [10, 8]];
  const rnd = seeded(714);
  for (let i = 0; i < 60; i++) {
    const [or, oc] = outs[Math.floor(rnd() * outs.length)], [ir, ic] = ins[Math.floor(rnd() * ins.length)];
    const pw = Math.floor(rnd() * 300), st = Math.floor(rnd() * 8), outFirst = rnd() < 0.5;
    const r = await release({ out: { row: or, col: oc }, inn: { row: ir, col: ic }, outFirst, seed: i + 1,
      passwordMs: pw, stepMs: () => st + Math.floor(Math.random() * 4) });
    assertClean(r, `run ${i}: out r${or}c${oc}, in r${ir}c${ic}, password ${pw} ms, step ~${st} ms, ${outFirst ? 'out' : 'in'} first`);
  }
});

// ------------------------------------------------------------------ adversarial review of 6a9b30c4

test('the walk to the column mouth stops short and the column fills: queues again, never enters the column with a body in it', async () => {
  const t = hall({ row: 18, col: 4 }, { onSleep: ({ objects, slept }) => { if (slept.length >= 4) objects.delete(77); } });
  const walk = t.k.s.walkTo;
  let first = true;
  t.k.s.walkTo = async (col, row, o) => {
    if (first && row === 15 && col === 4) {   // stopped short, and meanwhile a body went into the column
      first = false; t.objects.set(77, { flags: OF.PLAYER, ...OTHER(11, 4) });
      return { reason: 'no_ground_gained' };
    }
    return walk(col, row, o);
  };
  await guildPassage(t.k, 3, () => false);
  assert.ok(t.log.some(e => e.what === 'guild column mouth not reached: queueing again'));
  assert.ok(t.log.some(e => e.what === 'guild doorway busy: queueing outside it'), 'it queued');
  const lastWait = t.trail.map(p => p.row === 17 && p.col === 2).lastIndexOf(true);
  assert.ok(lastWait > 0 && t.trail.findIndex(p => p.row < 15) > lastWait, 'not into the column until it was clear: ' + JSON.stringify(t.trail));
  assert.ok(!t.log.some(e => e.what === 'guild door trigger not reached'));
  assert.equal(guildSection(t.c.self.row, t.c.self.col), 3);
});

test('a walk to the trigger that stops short re-reads the lane before trying again, and gives way', async () => {
  const t = hall({ row: 18, col: 4 }, { onSleep: ({ objects, slept }) => { if (slept.length >= 4) objects.delete(77); } });
  const walk = t.k.s.walkTo;
  let first = true;
  t.k.s.walkTo = async (col, row, o) => {
    if (first && row === 7 && col === 4) {    // stopped at r12c4; a body stepped into the stub meanwhile
      first = false; t.c.self = { row: 12, col: 4 }; t.trail.push({ row: 12, col: 4 });
      t.objects.set(77, { flags: OF.PLAYER, ...OTHER(7, 6) });
      return { reason: 'no_ground_gained' };
    }
    return walk(col, row, o);
  };
  await guildPassage(t.k, 3, () => false);
  assert.ok(t.log.some(e => e.what === 'guild doorway: giving way' && e.where === 'approach'), 'gave way on the retry');
  assert.ok(t.said.length >= 1 && t.said.every(x => x.lane === 0), 'never said the word with the stub occupied');
  assert.equal(guildSection(t.c.self.row, t.c.self.col), 3);
});

test('arriving on the lane with the step-off blocked: tries again, and ends off the lane', async () => {
  const t = hall({ row: 9, col: 10 });
  const walk = t.k.s.walkTo;
  let refusals = 2;
  t.k.s.walkTo = async (col, row, o) => {
    if (row === 18 && col === 4 && refusals > 0) { refusals--; return { reason: 'object_blocked' }; }
    return walk(col, row, o);
  };
  await guildPassage(t.k, 4, () => false);
  assert.equal(refusals, 0, 'both refusals were spent');
  assert.ok(!onLane(t.c.self), `off the lane (r${t.c.self.row}c${t.c.self.col})`);
  assert.equal(guildSection(t.c.self.row, t.c.self.col), 4);
});

test('arriving on the lane with the step-off always blocked: a bounded number of tries, then arrival where it stands', async () => {
  const t = hall({ row: 9, col: 10 });
  const walk = t.k.s.walkTo;
  let tries = 0;
  t.k.s.walkTo = async (col, row, o) => {
    if (row === 18 && col === 4) { tries++; return { reason: 'object_blocked' }; }
    return walk(col, row, o);
  };
  await guildPassage(t.k, 4, () => false);
  assert.ok(tries >= 2 && tries <= 4, `${tries} step-off tries`);
  assert.equal(guildSection(t.c.self.row, t.c.self.col), 4);
  assert.ok(sleptMs(t.slept) < 10_000, 'and the pauses between them are short');
});

test('at the column mouth the lane is read a second time after a settle of at least 400 ms', async () => {
  // Clear on landing; a lagged position shows a body in the column during the settle.
  const t = hall({ row: 18, col: 4 }, { onSleep: ({ c, objects, slept }) => {
    if (c.self.row === 15 && c.self.col === 4 && !objects.has(77) && !slept.done) { slept.done = true; objects.set(77, { flags: OF.PLAYER, ...OTHER(10, 4) }); }
    else if (slept.length >= 6) objects.delete(77);
  } });
  await guildPassage(t.k, 3, () => false);
  const settle = t.slept.filter(w => atMouth(w.at));
  assert.ok(sleptMs(settle.slice(0, 1)) >= 400 || sleptMs(settle) >= 400, 'settled at the mouth: ' + JSON.stringify(settle));
  assert.ok(t.log.some(e => e.what === 'guild doorway: giving way' && e.where === 'column'), 'gave way on the second reading');
  assert.equal(guildSection(t.c.self.row, t.c.self.col), 3);
});
