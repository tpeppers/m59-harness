// THE GROUP WALK, OFFLINE: the clock, the backward schedule, stand squares, single-file order, the straggler rule, the
// in-process coordinator (barriers, the FIFO relay, pacing), a compiled group walk driven by a fake runner, and the
// Ukgoth group node trip planned for 1, 4, 10 and 20 bodies on the real rail book and map. Opens no socket.
//   node tools/m59-groupwalk-test.mjs
import assert from 'node:assert/strict';
import { gameHourAt, nextGameHourStart, GAME_HOUR_MS, CYCLE_MS } from './m59-dayclock.mjs';
import { writeFileSync, unlinkSync, mkdirSync, existsSync, utimesSync } from 'node:fs';
import { planSchedule, maxBodiesFor, legEstimate, resolveDeadline, orderSingleFile, assignSlots, railSlots, boxSquares,
         stragglerDecision, createGroupRun, groupRun, invocationId, squareCentre, squareOf, dist, toPoint, formatSchedule, MIN_OPEN_GAP } from './m59-groupwalk.mjs';
import { compileGroupWalk, normaliseSpec, specFromParams, defaultKey, stopFile, nextFile, stopRequestedFor, consumeNextFor,
         cutTargetOf, fineCutMover, LOG_DIR, script as groupScript, fineCutBudgetMs, FINE_CUT_MIN_MS, keeperCancelled,
         feedToVigor, safeLegsRefusal, dryReport, planShares, planFoodShares, foodStacks, handOver, shareAt } from './fleetscripts/group-walk.mjs';
import { planUkgothTrip, formatUkgothPlan, boxCandidates, queueSlots, ukgothGate, crossOnce, cancelSafeFrom, relayReserveMs,
         ukgothSpec, BOX_PATH, STONE, APPROACH_MAX_MS, LAST_SPEECH_BEFORE_END_MS, CANCEL_SAFE_HEALTH,
         SPEECH, SPEECH_GAP_MS, geometryStandable, relicsIn, script as ukgothScript, windowStart,
         musterSlots, DOOR_IN_ROOM_2, LANDING_FROM_599, LANDING_FROM_38, MUSTER_CLEAR_RADIUS, UKGOTH,
         waitOutRecovery, recoveryOf, isRelic, LANE_BLOCK_RADIUS, CORE_RADIUS, PRESS_LANES, pressCross } from './fleetscripts/ukgoth-group-node.mjs';
import { RoomGeometry, applySectorHeights } from './m59-roo.mjs';
import { loadMap } from './m59-map.mjs';
import { planFineCutWalk } from './m59-fine-cut-walk.mjs';
import { roomGeometry, reachability } from './m59-ground.mjs';
import { splitFood } from './m59-fleetscript.mjs';

let count = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const ANCHOR = Date.parse('2026-08-11T01:55:40.643Z');
const H0 = Date.parse('2026-12-04T08:05:40.643Z');
const at = s => Date.parse(s);

// ------------------------------------------------------------------ the clock
test('the clock: the 06:06:39Z receipt reads hour 0, 06:17Z hour 2, the anchor itself hour 22', () => {
  assert.equal(gameHourAt(at('2026-12-04T06:06:39Z'), ANCHOR), 0);
  assert.equal(gameHourAt(at('2026-12-04T06:17:00Z'), ANCHOR), 2);
  assert.equal(gameHourAt(ANCHOR, ANCHOR), 22);
  assert.equal(gameHourAt(H0 - 1, ANCHOR), 23); assert.equal(gameHourAt(H0, ANCHOR), 0);
  assert.equal(gameHourAt(H0 + GAME_HOUR_MS, ANCHOR), 1);
});
test('the clock: hour 0 next begins at :05:40.6 past an even UTC hour; current:true answers the window under way', () => {
  assert.equal(nextGameHourStart(0, at('2026-12-04T07:00:00Z'), ANCHOR), H0);
  assert.equal(nextGameHourStart(0, H0, ANCHOR), H0);
  assert.equal(nextGameHourStart(0, H0 + 1000, ANCHOR), H0 + CYCLE_MS);
  assert.equal(nextGameHourStart(0, H0 + 1000, ANCHOR, { current: true }), H0);
  assert.throws(() => nextGameHourStart(24, 0, ANCHOR), /0\.\.23/);
});
test('the clock without an anchor is the derived rule (hour 0 five real hours past an even epoch hour)', () => {
  assert.equal(gameHourAt(at('2026-12-04T05:00:00Z'), null), 0);
  assert.equal(gameHourAt(at('2026-12-04T05:05:00Z'), null), 1);
  assert.equal(nextGameHourStart(0, at('2026-12-04T05:30:00Z'), null), at('2026-12-04T07:00:00Z'));
});
test('a deadline: absolute, or a game hour plus an offset through the injected clock', () => {
  assert.equal(resolveDeadline({ at: 5 }), 5);
  const clock = (h, now, o) => nextGameHourStart(h, now, ANCHOR, o);
  assert.equal(resolveDeadline({ gameHour: 0, offsetMs: 5000 }, { now: at('2026-12-04T07:00:00Z'), nextHourStart: clock }), H0 + 5000);
  assert.throws(() => resolveDeadline({ gameHour: 0 }), /needs the clock/);
});

// ------------------------------------------------------------------ legs and the backward schedule
test('leg estimates: a hop is its p90, a room walk is squares at 0.85/s or a receipt median, +2 s a jump', () => {
  assert.equal(legEstimate({ kind: 'hop', p90Ms: 22_200 }), 22_200);
  assert.equal(legEstimate({ kind: 'room', squares: 85 }), 100_000);
  assert.equal(legEstimate({ kind: 'room', squares: 85, medianMs: 70_000, jumps: 1 }), 72_000);
  assert.throws(() => legEstimate({ kind: 'hop' }), /p90Ms/);
});
const LEGS = [{ id: 'muster', ms: 180_000 }, { id: 'hop', ms: 22_200, departGapMs: 10_000 }, { id: 'walk', ms: 115_000, slackMs: 60_000 },
              { id: 'relay', ms: 0, serial: { cycleMs: 25_000, tailMs: 40_000 } }];
test('the schedule is worked backwards and is monotone: every leg ends before the next starts, departures ascend', () => {
  for (const n of [1, 4, 10, 20]) {
    const p = planSchedule({ legs: LEGS, bodies: n, deadlineAt: H0, marginMs: 60_000, now: H0 - 3_600_000 });
    assert.equal(p.legs.at(-1).end, H0 - 60_000);
    for (const [k, l] of p.legs.entries()) {
      assert.ok(l.start <= l.end);
      if (k) assert.ok(p.legs[k - 1].end <= l.start, `leg ${k}`);
      for (let i = 1; i < l.depart.length; i++) assert.ok(l.depart[i] >= l.depart[i - 1]);
    }
    // single file adds the tail of the file; a relay costs N cycles plus the last body's walk
    assert.equal(p.legs[1].durationMs, 22_200 + (n - 1) * 10_000);
    assert.equal(p.legs[3].durationMs, n * 25_000 + 40_000);
    assert.equal(p.legs[3].start, H0 - 60_000 - 40_000 - n * 25_000);
    assert.equal(p.legs[2].end, p.legs[3].start - 60_000);
    assert.equal(p.latestMusterAt, p.legs[0].start);
  }
});
test('a late start is refused, and maxBodiesFor names the largest group that still fits', () => {
  const p20 = planSchedule({ legs: LEGS, bodies: 20, deadlineAt: H0, now: H0 - 3_600_000 });
  assert.equal(p20.fits, true);
  const late = p20.latestMusterAt + 1;
  assert.equal(planSchedule({ legs: LEGS, bodies: 20, deadlineAt: H0, now: late }).fits, false);
  const m = maxBodiesFor({ legs: LEGS, deadlineAt: H0, now: late });
  assert.ok(m >= 1 && m < 20);
  assert.equal(planSchedule({ legs: LEGS, bodies: m, deadlineAt: H0, now: late }).fits, true);
  assert.equal(planSchedule({ legs: LEGS, bodies: m + 1, deadlineAt: H0, now: late }).fits, false);
  assert.equal(maxBodiesFor({ legs: LEGS, deadlineAt: H0, now: H0 }), 0);
  assert.match(formatSchedule(p20), /FITS/);
  // a relay's overrun reserve moves its start earlier by exactly the reserve, and nothing after it
  const withReserve = LEGS.map(l => l.serial ? { ...l, serial: { ...l.serial, reserveMs: 100_000 } } : l);
  const r = planSchedule({ legs: withReserve, bodies: 10, deadlineAt: H0, now: H0 - 3_600_000 });
  const n = planSchedule({ legs: LEGS, bodies: 10, deadlineAt: H0, now: H0 - 3_600_000 });
  assert.equal(r.legs[3].start, n.legs[3].start - 100_000); assert.equal(r.legs[3].end, n.legs[3].end);
});

// ------------------------------------------------------------------ order and slots
test('single file: nearest the head first, ties to the higher health, scarce holders spread through the file', () => {
  const head = { x: 0, y: 0 };
  assert.deepEqual(orderSingleFile([{ agent: 'far', pos: { x: 5000, y: 0 } }, { agent: 'near', pos: { x: 100, y: 0 } }], { head }), ['near', 'far']);
  assert.deepEqual(orderSingleFile([{ agent: 'a', health: 0.5 }, { agent: 'b', health: 0.9 }], { head }), ['b', 'a']);
  const bodies = Array.from({ length: 8 }, (_, i) => ({ agent: 'b' + i, pos: { x: i * 100, y: 0 }, scarce: i < 2 ? 3 : 0 }));
  const o = orderSingleFile(bodies, { head });
  assert.equal(o.length, 8); assert.equal(new Set(o).size, 8);
  const pos = ['b0', 'b1'].map(a => o.indexOf(a)).sort((x, y) => x - y);
  assert.ok(pos[1] - pos[0] >= 3, `holders bunched: ${o}`);
});
test('slots: distinct, at least the minimum gap apart, never on an excluded point, standable only', () => {
  const cands = boxSquares({ row: 27, col: 61, within: 2 });
  const r = assignSlots(cands, 12, { minGap: MIN_OPEN_GAP, exclude: [STONE, { row: 28, col: 59 }], excludeRadius: 512 });
  assert.equal(r.ok, true);
  for (const [i, a] of r.slots.entries()) for (const b of r.slots.slice(i + 1)) assert.ok(dist(a, b) >= MIN_OPEN_GAP);
  assert.ok(!r.slots.some(s => (s.row === 27 && s.col === 61) || (s.row === 28 && s.col === 59)));
  const s2 = assignSlots(cands, 30, { standable: p => p.row !== 25 });
  assert.equal(s2.ok, false); assert.equal(s2.slots.length, 20); assert.equal(s2.short, 10); assert.match(s2.why, /only 20 of 30/);
  assert.throws(() => toPoint({ x: 1, y: 2 }), /units:'client'/);
  assert.deepEqual(squareOf(squareCentre({ row: 49, col: 43 })), { row: 49, col: 43 });
});
test('rail queue slots on the Ukgoth stage rail: behind the stage, >= 512 apart, a square clear of the stage', () => {
  const gate = ukgothGate();
  const q = queueSlots(20, gate);
  assert.equal(q.ok, true); assert.equal(q.slots.length, 20);
  for (let i = 1; i < 20; i++) { assert.ok(dist(q.slots[i], q.slots[i - 1]) >= 512); assert.ok(q.slots[i].index < q.slots[i - 1].index); }
  for (const s of q.slots) assert.ok(dist(s, gate.stage) >= 1024);
  assert.equal(railSlots([{ x: 0, y: 0 }, { x: 10, y: 0 }], { count: 3 }).ok, false);
  // WHAT THE MOVER WALKS TO is the slot's exact point, never its square's centre: two slots may share a square
  // (review 2026-12-04: queueSlots(20) is 11 squares), and the targets the mover gets must still be >= 512 apart.
  const targets = q.slots.map(cutTargetOf);
  for (const [i, a] of targets.entries()) for (const b of targets.slice(i + 1)) assert.ok(dist(a, b) >= 512, 'two bodies sent to one point');
  assert.deepEqual(cutTargetOf({ row: 49, col: 43 }), squareCentre({ row: 49, col: 43 }));
});
test('a fine cut ends at the exact slot point, and refuses a point outside its square', () => {
  const gate = ukgothGate(), q = queueSlots(6, gate), geo = roomGeometry(599);
  const slot = q.slots[3], from = gate.before[Math.max(0, slot.index - 40)];
  const plan = planFineCutWalk(geo, { x: from.x, y: from.y }, { row: slot.row, col: slot.col }, { room: 599, at: { x: slot.x, y: slot.y } });
  assert.equal(plan.ok, true, plan.why);
  const end = plan.route.legs[0].waypoints.at(-1);
  assert.ok(dist(end, slot) <= 8, `cut ends ${Math.round(dist(end, slot))} from the slot point`);
  assert.equal(planFineCutWalk(geo, from, { row: slot.row, col: slot.col }, { at: { x: slot.x + 4096, y: slot.y } }).ok, false);
});

// ------------------------------------------------------------------ stragglers
test('stragglers: everyone accounted proceeds; before the deadline wait; after it a quorum proceeds and drops the rest', () => {
  const E = ['a', 'b', 'c', 'd'];
  assert.equal(stragglerDecision({ arrived: ['a', 'b'], dropped: ['c', 'd'], expected: E, now: 0, barrier: { deadlineAt: 10 } }).verdict, 'proceed');
  assert.equal(stragglerDecision({ arrived: ['a'], expected: E, now: 5, barrier: { deadlineAt: 10 } }).verdict, 'wait');
  const d = stragglerDecision({ arrived: ['a', 'b'], expected: E, now: 11, barrier: { deadlineAt: 10, min: 2, stragglers: 'drop' } });
  assert.equal(d.verdict, 'proceed'); assert.deepEqual(d.drop, ['c', 'd']);
  assert.deepEqual(stragglerDecision({ arrived: ['a', 'b'], expected: E, now: 11, barrier: { deadlineAt: 10, min: 2, stragglers: 'wait' } }).drop, []);
  assert.equal(stragglerDecision({ arrived: ['a'], expected: E, now: 11, barrier: { deadlineAt: 10, min: 0.75 } }).verdict, 'abort');
  assert.equal(stragglerDecision({ arrived: ['a'], expected: E, now: 11, barrier: { deadlineAt: 10, min: 0.75, onTimeout: 'proceed' } }).verdict, 'proceed');
  assert.equal(stragglerDecision({ arrived: [], dropped: E, expected: E, now: 0, barrier: {} }).verdict, 'abort');
  assert.equal(stragglerDecision({ arrived: [], expected: E, now: 11, barrier: { deadlineAt: 10, onTimeout: 'proceed' } }).verdict, 'abort');
});

// ------------------------------------------------------------------ the coordinator, on a virtual clock
function virtualClock() {
  let T = 1_000_000;
  return { now: () => T, sleep: async ms => { T += Math.max(1, ms); await new Promise(r => setImmediate(r)); } };
}
test('a barrier with a dropped body resolves at once; a straggler past the deadline is dropped', async () => {
  const c = virtualClock();
  const g = createGroupRun('t', ['a', 'b', 'c'], c);
  const pa = g.barrier('M', 'a', { deadlineAt: c.now() + 60_000, min: 1 });
  const pb = g.barrier('M', 'b', { deadlineAt: c.now() + 60_000, min: 1 });
  g.drop('c', 'hurt');
  assert.equal((await pa).verdict, 'proceed'); assert.equal((await pb).verdict, 'proceed');
  const g2 = createGroupRun('t2', ['a', 'b', 'c'], c);
  const d = await g2.barrier('M', 'a', { deadlineAt: c.now() + 30_000, min: 1, stragglers: 'drop' });
  assert.equal(d.verdict, 'proceed'); assert.deepEqual(d.drop.sort(), ['b', 'c']); assert.ok(g2.dropped.has('b'));
});
test('the relay is FIFO in file order, skips the dropped and drops a body that never came; pacing keeps 17 s', async () => {
  const c = virtualClock();
  const g = createGroupRun('r', ['a', 'b', 'c', 'd'], c);
  g.setOrder(['b', 'a', 'd', 'c']);
  const seen = [];
  const run = async (who) => { const t = await g.turn('x', who, { lateAfter: (n) => n === 'd' ? 'never came' : null });
    if (!t.ok) return; seen.push(who); await c.sleep(1000); g.release('x', who); };
  g.drop('a', 'hurt');
  await Promise.all(['a', 'b', 'c'].map(run));   // d never asks for its turn
  assert.deepEqual(seen, ['b', 'c']); assert.ok(g.dropped.has('d'));
  const s1 = await g.paced('speech', SPEECH_GAP_MS), s2 = await g.paced('speech', SPEECH_GAP_MS);
  assert.ok(s2.at - s1.at >= SPEECH_GAP_MS);
  g.stop('stop file');
  assert.equal((await g.waitUntil(c.now() + 99_999)).ok, false);
});
test('the stand-square mover: exact point, keeper budget under the call, bodyDetour, and a keeper recovery is waited out', async () => {
  const gate = ukgothGate(), slot = queueSlots(6, gate).slots[3], from = gate.before[Math.max(0, slot.index - 40)];
  const c = virtualClock(), sent = [];
  let pos = { x: from.x, y: from.y };
  const ctx = { agent: 'a', state: {},
    call: async (tool) => { assert.equal(tool, 'look'); const s = squareOf(pos);
      return { room: { num: 599 }, you: { x: pos.x / 16 + 64, y: pos.y / 16 + 64, row: s.row, col: s.col } }; },
    keeper: async (name, args, ms) => { sent.push({ name, args, ms });
      if (sent.length === 1) return { arrived: false, reason: 'keeper_recovery_active', decision_id: 'd1' };
      pos = { ...args.leg.waypoints.at(-1) }; return { arrived: true }; } };
  const r = await fineCutMover(ctx, { room: 599 }, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: 120_000 });
  assert.equal(r.ok, true, r.why); assert.equal(sent.length, 2, 'retried after the keeper finished mending');
  for (const m of sent) { assert.equal(m.args.bodyDetour, true); assert.ok(m.args.timeoutMs < m.ms, 'keeper budget must sit under the call'); }
  assert.ok(dist(pos, slot) <= 8, 'walked to the slot point');
});
test('a .next skip is the GROUP\'s: every body waiting ends its wait, not only the one that consumed the file', async () => {
  const c = virtualClock();
  let pending = false;
  const g = createGroupRun('skip', ['a', 'b', 'c'], { ...c, skipRequested: () => { const p = pending; pending = false; return p; } });
  const t0 = c.now(), until = t0 + 60_000;
  const waits = ['a', 'b', 'c'].map(a => g.waitUntil(until, a).then(r => ({ a, r, at: c.now() })));
  await c.sleep(2000); pending = true;
  const done = await Promise.all(waits);
  for (const d of done) { assert.equal(d.r.skipped, true, `${d.a} waited the full minute`); assert.ok(d.at < until); }
  // a wait that begins after the skip is not skipped by it
  await c.sleep(1); const later = await g.waitUntil(c.now() + 3000, 'a');
  assert.equal(later.skipped, undefined);
  // a split wait (health reads between pieces) still sees a skip taken between its pieces, through `since`
  const since = c.now(); await c.sleep(500); pending = true; g.checkSkip();
  assert.equal((await g.waitUntil(c.now() + 5000, 'b', { since })).skipped, true);
});
test('runs are per invocation: a stopped or finished run is never handed to the next attempt at the same key', () => {
  const tokA = ['x', 'y'], tokB = ['x', 'y'];
  assert.equal(invocationId(tokA), invocationId(tokA)); assert.notEqual(invocationId(tokA), invocationId(tokB));
  assert.equal(invocationId('x,y'), null);
  const g1 = groupRun('same-key', ['x', 'y'], { runId: invocationId(tokA) });
  g1.stop('too early: start after 07:30Z');
  assert.equal(groupRun('same-key', ['x', 'y'], { runId: invocationId(tokA) }), g1, 'one invocation shares one run');
  const g2 = groupRun('same-key', ['x', 'y'], { runId: invocationId(tokB) });
  assert.notEqual(g2, g1); assert.equal(g2.checkStop(), null);
  // without a run id (a hand-called steps), a finished run is still replaced
  const h1 = groupRun('no-id', ['x', 'y']); h1.begun.add('x'); h1.begun.add('y'); h1.ended.add('x'); h1.ended.add('y');
  assert.equal(h1.finished(), true); assert.notEqual(groupRun('no-id', ['x', 'y']), h1);
  // a body that never began and was dropped does not keep a run alive
  const h2 = createGroupRun('k', ['x', 'y']); h2.begun.add('x'); h2.ended.add('x'); h2.drop('y', 'never came');
  assert.equal(h2.finished(), true);
});
test('stop and skip files count only when touched after the run began; a stale one is ignored (and a stale skip removed)', () => {
  mkdirSync(LOG_DIR, { recursive: true });
  const key = 'gw-test-' + process.pid, sf = stopFile(key), nf = nextFile(key);
  try {
    writeFileSync(sf, ''); writeFileSync(nf, '');
    const old = (Date.now() - 3_600_000) / 1000; utimesSync(sf, old, old); utimesSync(nf, old, old);
    const g = { bornAt: Date.now() };
    assert.equal(stopRequestedFor(key)(g), false); assert.equal(consumeNextFor(key)(g), false); assert.equal(existsSync(nf), false);
    writeFileSync(sf, ''); writeFileSync(nf, '');
    assert.equal(stopRequestedFor(key)(g), true); assert.equal(consumeNextFor(key)(g), true); assert.equal(existsSync(nf), false);
  } finally { for (const f of [sf, nf]) { try { unlinkSync(f); } catch {} } }
});

// ------------------------------------------------------------------ the Ukgoth trip
const agentsN = n => Array.from({ length: n }, (_, i) => 'u' + (i + 1));
const readsFor = (agents, relics = 1) => Object.fromEntries(agents.map((a, i) => [a,
  { room: 38, row: 10, col: 10, health: 1 - i * 0.01, relics, survival: true }]));
const standable = await geometryStandable();
test('the trip for 1, 4, 10 and 20 bodies: first speech = H0 - 60 - 40 - reserve - N*cycle; distinct squares everywhere', () => {
  for (const n of [1, 4, 10, 20]) {
    const agents = agentsN(n);
    const t = planUkgothTrip({ agents, reads: readsFor(agents), now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0,
      accept: n > 8 ? 'long_box_wait' : '', standable });
    assert.equal(t.ok, true, `${n}: ${t.refusals.join('; ')}`);
    assert.equal(t.firstSpeechAt, H0 - 60_000 - 40_000 - relayReserveMs(25_000) - n * 25_000);
    assert.equal(t.meldAt, H0 + 5000);
    assert.equal(t.order.length, n);
    for (const k of ['muster', 'queue', 'box']) {
      // muster and box: a square each; the queue is fine points on the stage rail, 512 apart (two may share a square,
      // and the mover walks to the point -- see cutTargetOf)
      assert.equal(new Set(t.bodies.map(b => k === 'queue' ? b.queueIndex : b[k])).size, n, `${n} ${k} stand points not distinct`);
      for (const [i, a] of t.slots[k].entries()) for (const b of t.slots[k].slice(i + 1)) assert.ok(dist(a, b) >= 512);
    }
    for (const s of t.slots.box) {
      assert.ok(Math.abs(s.row - 27) <= 2 && Math.abs(s.col - 61) <= 2, 'box square outside range(27,61,2)');
      assert.ok(!BOX_PATH.some(p => p.row === s.row && p.col === s.col), `box square on the path ${s.row},${s.col}`);
    }
    for (const b of t.bodies) assert.equal(b.speaker, b.agent);   // everyone carries one: speaks for itself
    assert.match(formatUkgothPlan(t), /fits/);
  }
});
test('the trip refuses more than 8 without accept=long_box_wait, and never more than the box holds', () => {
  const t = planUkgothTrip({ agents: agentsN(10), reads: readsFor(agentsN(10)), now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0 });
  assert.equal(t.ok, false); assert.match(t.refusals.join(), /long_box_wait/);
  assert.ok(boxCandidates().length >= 20 && boxCandidates().length <= 21);
});
test('relics: none at all is refused; fewer than one a body plans a shared floor (12-05); a body without one is given one at the muster', () => {
  const a = agentsN(4);
  const none = planUkgothTrip({ agents: a, reads: readsFor(a, 0), now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0 });
  assert.equal(none.ok, false); assert.match(none.refusals.join(), /no relic of Qor in the group/);
  // Operator 2026-12-05: "multiple people can cross on a single relic" -- 2 relics for 4 bodies is a plan with a warning.
  const short = planUkgothTrip({ agents: a, reads: { ...readsFor(a, 0), u1: { ...readsFor(a)['u1'], relics: 2 } }, now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0 });
  assert.equal(short.ok, true, short.refusals.join()); assert.match(short.warnings.join(), /2 relic\(s\) for 4 bodies: 2 must cross on a floor/);
  const r = { ...readsFor(a, 0), u1: { ...readsFor(a)['u1'], relics: 3 }, u2: { ...readsFor(a)['u2'], relics: 1 } };
  const t = planUkgothTrip({ agents: a, reads: r, now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0, spares: 0 });
  assert.equal(t.ok, true, t.refusals.join());
  const spoken = Object.values(t.speakers); assert.ok(spoken.every(Boolean));
  assert.ok(t.order.every(x => t.speakers[x] === x), JSON.stringify(t.speakers));
  assert.deepEqual(t.relicShare.moves.map(m => m.from), ['u1', 'u1']);
  assert.ok(Object.values(t.relicShare.after).every(n => n === 1));
  assert.equal(relicsIn([{ name: 'relic of Qor' }, { name: 'Relic of Qor', amount: 2 }, { name: 'elderberry', amount: 9 }]), 3);
});
test('a late start is refused with the number that still fits; a hurt or survival-off body is left out by name', () => {
  const a = agentsN(8);
  const t = planUkgothTrip({ agents: a, reads: readsFor(a), now: H0 - 9 * 60_000, anchorMs: ANCHOR, h0: H0 });
  assert.equal(t.ok, false); assert.match(t.refusals.join(), /too late for 8 bodies/);
  assert.ok(t.maxBodies >= 0 && t.maxBodies < 8);
  const r = readsFor(a); r.u3 = { ...r.u3, health: 0.3 }; r.u4 = { ...r.u4, survival: false };
  const t2 = planUkgothTrip({ agents: a, reads: r, now: H0 - 40 * 60_000, anchorMs: ANCHOR, h0: H0 });
  assert.equal(t2.order.length, 6); assert.match(t2.warnings.join(), /u3: left out -- health 30%/); assert.match(t2.warnings.join(), /u4: left out -- survival/);
});
test('the window is the next hour-0 start, or the first one at/after an ISO time', () => {
  assert.equal(windowStart('next', { now: at('2026-12-04T07:00:00Z'), anchorMs: ANCHOR }), H0);
  assert.equal(windowStart('2026-12-04T08:05:00Z', { anchorMs: ANCHOR }), H0);
  assert.equal(windowStart('2026-12-04T09:00:00Z', { anchorMs: ANCHOR }), H0 + CYCLE_MS);
  assert.throws(() => windowStart('soon'), /ISO/);
});

// ------------------------------------------------------------------ the crossing relay, with fakes
test('the relay: one speech per crosser, >= 17 s apart; a crosser that never stages is cancelled and AWAITED before the next turn', async () => {
  const c = virtualClock();
  const gate = ukgothGate();
  const agents = ['a', 'b', 'c'];
  const g = createGroupRun('relay', agents, c);
  g.setOrder(agents);
  g.data.relics = { a: 1, b: 1, c: 1 }; g.data.lastSpeechAt = Infinity;
  const pos = { a: { x: 42496, y: 50304 }, b: { x: 41984, y: 50432 }, c: { x: 41472, y: 50432 } };
  const log = [];
  const runs = {};
  const call = async (tool, args) => {
    const a = args.agent;
    if (tool === 'look') { const p = pos[a]; const pr = { x: p.x / 16 + 64, y: p.y / 16 + 64 }; const s = squareOf(p);
      return { room: { num: 599 }, you: { ...pr, row: s.row, col: s.col } }; }
    if (tool === 'status') return { hp: { value: 50, max: 50 } };
    if (tool === 'say') { log.push({ kind: 'say', agent: a, text: args.text, at: c.now() }); runs[a]?.onSpeech?.(); return { ok: true }; }
    if (tool === 'cancel_movement') { log.push({ kind: 'cancel', agent: a, at: c.now() }); runs[a]?.cancel(); return { ok: true }; }
    throw Error('unexpected ' + tool);
  };
  const node = {
    checkNodeRequest: async () => true,
    runSingleNode: (ctx, o) => new Promise(resolve => {
      const a = ctx.agent;
      assert.ok(o.maxMs <= APPROACH_MAX_MS, `approach budget ${o.maxMs} is longer than one turn's`);
      if (a === 'b') {   // never reaches the stage; ends only when cancelled
        runs[a] = { cancel: () => { log.push({ kind: 'settled', agent: a, at: c.now() }); resolve({ ok: false, status: 'stopped', failure: 'movement_cancelled' }); } };
        return;
      }
      pos[a] = { ...gate.stage };      // walks onto the stage and waits staged
      runs[a] = { onSpeech: () => { setImmediate(() => { pos[a] = { ...gate.clear, y: gate.clear.y - 64 };
        setImmediate(() => { log.push({ kind: 'settled', agent: a, at: c.now() }); resolve({ ok: true, status: 'approached' }); }); }); } };
    }),
  };
  const turnStart = {};
  await Promise.all(agents.map(async a => {
    const t = await g.turn('cross', a, {});
    if (!t.ok) return;
    turnStart[a] = log.length;
    log.push({ kind: 'turn', agent: a, at: c.now() });
    const ctx = { agent: a, call, state: {} };
    try { await crossOnce(ctx, g, { release: () => g.release('cross', a), t: 1, p: { minHealth: 0.6 }, node,
                                   keeperState: async () => ({ hp: { value: 50, max: 50 }, autopilot_status: {} }) }); }
    finally { g.release('cross', a); }
  }));
  const says = log.filter(e => e.kind === 'say');
  assert.deepEqual(says.map(s => s.agent), ['a', 'c']);
  assert.ok(says.every(s => s.text === SPEECH));
  assert.ok(says[1].at - says[0].at >= SPEECH_GAP_MS, `speeches ${says[1].at - says[0].at} ms apart`);
  assert.equal(g.data.relics.b, 1, 'no relic spent for a crosser that never staged');
  const bSettled = log.findIndex(e => e.kind === 'settled' && e.agent === 'b');
  const cTurn = log.findIndex(e => e.kind === 'turn' && e.agent === 'c');
  assert.ok(log.some(e => e.kind === 'cancel' && e.agent === 'b'));
  assert.ok(bSettled >= 0 && bSettled < cTurn, 'b\'s run was left alive into c\'s turn');
});

test('cancel_movement only with the keeper\'s state, no recovery, and health known and high', () => {
  const ok = { hp: { value: 50, max: 50 }, autopilot_status: {} };
  assert.equal(cancelSafeFrom(ok).safe, true);
  assert.equal(cancelSafeFrom(null).safe, false);                                       // unreadable: never
  assert.equal(cancelSafeFrom({ autopilot_status: {} }).safe, false);                   // health unknown: never
  assert.equal(cancelSafeFrom({ ...ok, hp: { value: 33, max: 50 } }).safe, false);      // 66%: a flee line may be moving it
  assert.ok(CANCEL_SAFE_HEALTH >= 0.75);
  assert.equal(cancelSafeFrom({ ...ok, autopilot_status: { recovery_travel: { id: 'trip' } } }).safe, false);
  assert.equal(cancelSafeFrom({ ...ok, autopilot_status: { survival_decisions: { current: { source: 'keeper', status: 'approaching', strategy: 'nearest_refuge' } } } }).safe, false);
  assert.equal(cancelSafeFrom({ hp: { value: 45, max: 50 }, autopilot_status: {} }, { floor: 0.95 }).safe, false);
});
test('the last useful speech leaves room for the crossing, the box walk and the meld before hour 1', () => {
  // 46 s speech->meld-ready (receipts) + ~20 s crawl and reads + a meld reserve: at least 80 s before the hour ends
  assert.ok(LAST_SPEECH_BEFORE_END_MS >= 80_000, `${LAST_SPEECH_BEFORE_END_MS}`);
});
test('the meld stagger is anchored to the first body: a late crosser melds at once, not after N-1 staggers', async () => {
  const c = virtualClock();
  const agents = agentsN(5);
  const gw = compileGroupWalk({ key: 'stagger-' + Date.now(), agents, marginMs: 0, deadline: { at: c.now() + 1 }, onLog: () => {}, posture: false,
    runOptions: { now: c.now, sleep: c.sleep },
    muster: { room: 2, mover: 'none', estimate: { kind: 'fixed', ms: 0 } },
    waypoints: [{ id: 'C', room: 2, mover: 'none', estimate: { kind: 'fixed', ms: 0 },
      action: { kind: 'all', staggerMs: 1000, run: async (ctx, g) => { g.data.ranAt = { ...(g.data.ranAt ?? {}), [ctx.agent]: g.now() }; return { ok: true }; } } }] });
  const g = gw.group();
  g.setOrder(agents);
  const step = gw.steps('u1', {}).find(s => /C: all/.test(s.label ?? ''));
  assert.ok(step, 'the all step');
  const run = a => step.fn({ agent: a, call: async () => ({}), state: {} });
  // u1..u4 arrive together: staggered 1 s apart
  await Promise.all(['u1', 'u2', 'u3', 'u4'].map(run));
  const t1 = g.data.ranAt.u1;
  assert.ok(g.data.ranAt.u4 - t1 >= 3000);
  await c.sleep(60_000);                  // u5 arrives a minute later: its moment (t1 + 4 s) is long past
  const before = c.now(); await run('u5');
  assert.ok(g.data.ranAt.u5 - before < 1000, `late body waited ${g.data.ranAt.u5 - before} ms`);
});

// ------------------------------------------------------------------ compiling, and a compiled walk driven by a fake runner
test('a REPL plan without a key is named after itself, so every body of one run shares one group', () => {
  const plan = JSON.stringify({ muster: { room: 2 }, waypoints: [{ id: 'A', room: 3 }] });
  const agents = ['a', 'b', 'c'];
  const ka = specFromParams({ plan, agents, agent: 'a' }), kb = specFromParams({ plan, agents, agent: 'b' });
  assert.equal(ka.key, kb.key); assert.equal(ka.runId, kb.runId); assert.ok(ka.runId);
  assert.equal(defaultKey(JSON.parse(plan), ['c', 'b', 'a']), ka.key);
  assert.notEqual(specFromParams({ plan, agents: ['a', 'b', 'c'] }).runId, ka.runId, 'a new invocation is a new run');
  // the ukgoth trip keys its coordinator the same way
  assert.equal(ukgothSpec({ agents, window: 'next' }).runId, ukgothSpec({ agents, window: 'next' }).runId);
});
test('a spec is checked before anything walks: no key, >20 bodies, a bad mover, an unknown action, parallel:false', () => {
  const base = { key: 'k', agents: 'a,b', muster: { room: 2 } };
  assert.throws(() => normaliseSpec({ ...base, key: '' }), /key/);
  assert.throws(() => normaliseSpec({ ...base, agents: agentsN(21) }), /at most 20/);
  assert.throws(() => normaliseSpec({ ...base, waypoints: [{ room: 3, mover: 'teleport' }] }), /mover/);
  assert.throws(() => compileGroupWalk({ ...base, waypoints: [{ room: 3, action: { kind: 'dance' } }] }), /action kind/);
  assert.throws(() => normaliseSpec({ ...base, parallel: false }), /deadlock/);
});
test('the compiled step list: preflight, posture, the legs, and a tail that always runs (REPL dry shape, state undefined)', async () => {
  const steps = await groupScript.steps({ agents: 'a,b', agent: 'a', minHealth: 0.6, plan: JSON.stringify({ key: 'k', home: 50,
    deadline: { at: '2026-12-04T08:00:00Z' }, muster: { room: 2, slots: ['r20c3', 'r20c5'] }, waypoints: [{ id: 'A', room: 599, departGapMs: 10000, estimate: { kind: 'hop', p90Ms: 22200 } }] }) });
  const kinds = steps.map(s => s.do);
  assert.equal(steps[0].label, 'preflight'); assert.equal(steps[1].label, 'posture');
  assert.ok(kinds.includes('walk') && kinds.includes('walk_to'));
  const tail = steps.slice(steps.findIndex(s => s.label === 'group: tail'));
  assert.ok(tail.length >= 4 && tail.every(s => s.always));
  assert.ok(tail.some(s => s.do === 'walk' && s.to === 50));
  const u = await ukgothScript.steps({ agents: 'u1,u2', agent: 'u1', home: 38, window: 'next', cycleMs: 25000, minHealth: 0.6 });
  assert.ok(u.some(s => s.do === 'walk' && s.to === 2) && u.some(s => s.do === 'walk' && s.to === 599));
  assert.ok(u.some(s => s.do === 'crawl_to'));
  assert.ok(u.filter(s => s.always).some(s => s.do === 'walk' && s.to === 38));
});
test('a compiled group walk under a fake runner: a body whose walk fails is dropped, the barrier does not wait for it, and every tail runs', async () => {
  const where = {}, orders = [], walked = [];
  const call = async (tool, args) => {
    const a = args.agent;
    if (tool === 'look') { const r = where[a] ?? 38; return { room: { num: r }, you: { row: 20, col: 3 } }; }
    if (tool === 'status') return { hp: { value: 40, max: 40 } };
    if (tool === 'autopilot') { if (args.action === 'start') orders.push({ a, args }); return { mode: 'farm', policy: { assignedRoom: 70, confineRooms: [70], townTrips: true, survivalEnabled: true } }; }
    throw Error('unexpected ' + tool);
  };
  const now = Date.now();
  const gw = compileGroupWalk({ key: 'fake-' + now, agents: ['a', 'b', 'c'], home: 50, marginMs: 0,
    deadline: { at: now + 600 }, onLog: () => {},
    muster: { room: 2, estimate: { kind: 'fixed', ms: 300 }, barrier: { min: 1, stragglers: 'drop' } },
    waypoints: [{ id: 'A', room: 3, estimate: { kind: 'fixed', ms: 0 }, action: { kind: 'all', run: async ctx => ({ ok: true, did: ctx.agent }) } }] });
  async function runBody(agent) {
    const state = { results: {} }; const plan = gw.steps(agent, state); let failure = null;
    for (const [i, step] of plan.entries()) {
      if (failure && !step.always) continue;
      let r;
      if (step.do === 'verify') { const v = await step.fn({ agent, call, state, keeper: async () => ({}) });
        r = v && typeof v === 'object' && 'ok' in v ? v : { ok: !!v }; }
      else if (step.do === 'walk') { walked.push([agent, step.to]); r = agent === 'b' && step.to === 2 ? { ok: false, why: 'road refused' } : (where[agent] = step.to, { ok: true }); }
      else r = { ok: true };
      state.results[`${i}:${step.do}`] = r;
      if (!r.ok && !failure) failure = { at: i, why: r.why };
    }
    return { agent, failure, state };
  }
  const g = gw.group();
  const out = await Promise.all(['a', 'b', 'c'].map(runBody));
  assert.equal(g.finished(), true); assert.notEqual(gw.group(), g, 'the last tail forgets the run');
  assert.equal(out.find(o => o.agent === 'b').failure.why, 'road refused');
  assert.ok(g.dropped.has('b'));
  assert.equal(out.find(o => o.agent === 'a').failure, null, JSON.stringify(out.find(o => o.agent === 'a').failure));
  assert.equal(out.find(o => o.agent === 'c').failure, null);
  for (const a of ['a', 'b', 'c']) assert.ok(walked.some(([x, to]) => x === a && to === 50), `${a} walked home`);
  // orders: the walking posture once, then restored (the strategy-free posture back, with the destination)
  for (const a of ['a', 'c']) {
    const mine = orders.filter(o => o.a === a);
    assert.equal(mine[0].args.town_trips, false); assert.deepEqual(mine[0].args.confine_rooms, []); assert.equal(mine[0].args.assigned_room, 50);
    assert.deepEqual(mine.at(-1).args.confine_rooms, [70]); assert.equal(mine.at(-1).args.assigned_room, 50);
  }
});

// ------------------------------------------------------------------ the 2026-12-04 10:05Z window, 0 of 6: each failure shape
const sq = (row, col) => ({ row, col, ...squareCentre({ row, col }) });
test('10:05Z muster: every room-2 slot for 6, 8 and 20 bodies is REACHABLE from both landings (r21c3 from 599, r4c43 from 38)', () => {
  const geo2 = roomGeometry(2);
  assert.ok(standable?.muster, 'the map gives a muster standable test');
  // The three slots that run got (r19c2, r18c2, r19c3) are on the 9600 shelf above the 8192 road: refused now.
  for (const s of [sq(19, 2), sq(18, 2), sq(19, 3), sq(17, 2)]) assert.equal(standable.muster(s), false, `r${s.row}c${s.col} is on the shelf`);
  for (const n of [6, 8, 20]) {
    const m = musterSlots(n, standable.muster);
    assert.equal(m.ok, true, `${n}: ${m.why}`);
    for (const s of m.slots) for (const from of [LANDING_FROM_599, LANDING_FROM_38]) {
      // an independent check: the mover's own reachability, from the landing's centre to the slot's
      const r = reachability(geo2, squareCentre(from), squareCentre(s));
      assert.equal(r.reached, true, `${n}: r${s.row}c${s.col} not reached from r${from.row}c${from.col} (${r.why})`);
    }
  }
});
test('10:05Z muster: no slot on or beside the 599 door or its landing; no two slots touch (a lane is always left)', () => {
  const m = musterSlots(20, standable.muster);
  for (const s of m.slots) {
    for (const p of [DOOR_IN_ROOM_2, LANDING_FROM_599]) assert.ok(dist(s, squareCentre(p)) >= MUSTER_CLEAR_RADIUS, `r${s.row}c${s.col} crowds r${p.row}c${p.col}`);
  }
  for (const [i, a] of m.slots.entries()) for (const b of m.slots.slice(i + 1)) assert.ok(Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col)) >= 2, 'two muster slots touch');
  // the planner uses the same slots
  const a = agentsN(6), t = planUkgothTrip({ agents: a, reads: readsFor(a), now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0, standable });
  assert.deepEqual(t.slots.muster.map(s => `${s.row},${s.col}`), musterSlots(6, standable.muster).slots.map(s => `${s.row},${s.col}`));
  assert.ok(!t.bodies.some(b => b.muster === 'r21c3' || b.muster === 'r20c1'));
  // with no geometry the fixed road list is used, still clear of the landing, and the plan says so
  const f = musterSlots(6, null); assert.equal(f.ok, true);
  for (const s of f.slots) assert.ok(dist(s, squareCentre(LANDING_FROM_599)) >= MUSTER_CLEAR_RADIUS);
  assert.match(planUkgothTrip({ agents: a, reads: readsFor(a), now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0 }).warnings.join(), /no room-2 geometry/);
});
test('10:05Z Fozzie: a body whose keeper REQUIRES safe legs in 599 goes, relaxed for the trip (left out only with relaxSafeLegs:false); one inside 599, or under 150 vigor, is said', () => {
  const a = agentsN(4), r = readsFor(a);
  r.u2 = { ...r.u2, safeLegs: { rooms: [599, 27, 2500], required: true, fineLegs: true } };
  r.u3 = { ...r.u3, room: UKGOTH, row: 4, col: 63, safeLegs: { rooms: [599], required: false } };
  r.u4 = { ...r.u4, vigor: 79, meals: 3 }; r.u1 = { ...r.u1, vigor: 60, meals: 0 };
  const t = planUkgothTrip({ agents: a, reads: r, now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0, standable });
  assert.ok(t.order.includes('u2')); assert.equal(t.order.length, 4);
  const w = t.warnings.join('\n');
  assert.match(w, /u2: safe_legs.required=true in 599 -- relaxed to required:false for this trip/);
  const t2 = planUkgothTrip({ agents: a, reads: r, now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0, standable, relaxSafeLegs: false });
  assert.ok(!t2.order.includes('u2')); assert.match(t2.warnings.join('\n'), /u2: left out -- .*REQUIRES safe legs in room 599/);
  assert.match(w, /u3: starts INSIDE Ukgoth \(599\) at r4c63/);
  assert.match(w, /u4: vigor 79 -- eats at the muster \(3 meal/); assert.match(w, /u1: vigor 60 -- NO FOOD/);
  assert.match(formatUkgothPlan(t), /warning: u2: safe_legs/);
  // the pure rule: required only matters for a room it covers; not-required never refuses
  assert.equal(safeLegsRefusal({ rooms: [599], required: true }, [2, 38]), null);
  assert.equal(safeLegsRefusal({ rooms: [599], required: false }, [599]), null);
  assert.equal(safeLegsRefusal(null, [599]), null);
  assert.match(safeLegsRefusal({ required: true }, [101, 599]), /599/, 'the default room list is 599');
});
test('10:05Z the compiled walk RELAXES a safe-legs-required body before anything walks and restores it after; the dry run names it and a body inside 599', async () => {
  const starts = [];
  const call = async (tool, args) => {
    const a = args.agent;
    if (tool === 'look') return a === 'b' ? { room: { num: 599 }, you: { row: 4, col: 63 } } : { room: { num: 38 }, you: { row: 20, col: 3 } };
    if (tool === 'status') return { hp: { value: 40, max: 40 }, vigor: { value: a === 'a' ? 79 : 190 } };
    if (tool === 'autopilot' && args.action === 'start') { starts.push(args); return { ok: true }; }
    if (tool === 'autopilot') return { mode: 'survive', policy: { survivalEnabled: true,
      safeLegs: a === 'c' ? { rooms: [599, 27], required: true } : a === 'b' ? { rooms: [599], required: false } : null } };
    if (tool === 'inventory') return { items: [] };
    throw Error('unexpected ' + tool);
  };
  const now = Date.now();
  const base = { home: 38, marginMs: 0, deadline: { at: now + 3_600_000 }, onLog: () => {},
    muster: { room: 2, estimate: { kind: 'fixed', ms: 300 }, feed: { above: 150 } }, waypoints: [{ id: 'A', room: 599, estimate: { kind: 'fixed', ms: 0 } }] };
  // one body, so the preflight barrier does not wait for the others
  const gw = compileGroupWalk({ ...base, key: 'legs-' + now, agents: ['c'] });
  const all = gw.steps('c', {});
  const state = {}, cctx = { agent: 'c', call, state, keeper: async () => ({}) };
  const r = await all[0].fn(cctx);
  assert.equal(r.ok, true, r.why);
  assert.ok(!gw.group().dropped.has('c'), 'not dropped');
  assert.deepEqual(state.groupRelaxSafeLegs, { rooms: [599, 27], required: true }, 'the original is kept for the restore');
  // the posture step: required:false BEFORE any walk, the other keys kept
  const pi = all.findIndex(s => s.label === 'posture'), wi = all.findIndex(s => s.do === 'walk');
  assert.ok(pi > 0 && wi > pi, 'the posture step comes before the first walk');
  assert.equal((await all[pi].fn(cctx)).ok, true);
  assert.deepEqual(starts.at(-1).safe_legs, { rooms: [599, 27], required: false });
  // the orders-back step (after the walk home) puts the original back
  const bi = all.findIndex(s => s.label === 'group: orders back');
  assert.ok(bi > all.findLastIndex(s => s.do === 'walk'), 'restored after the walk home');
  await all[bi].fn(cctx);
  assert.deepEqual(starts.at(-1).safe_legs, { rooms: [599, 27], required: true });
  // a body that is not relaxed never has safe_legs touched
  const st2 = {}, c2 = { agent: 'c', call: async (t, a) => (t === 'autopilot' && a.action === 'start') ? (starts.push(a), { ok: true }) : call(t, { ...a, agent: 'x' }), state: st2, keeper: async () => ({}) };
  const gw3 = compileGroupWalk({ ...base, key: 'legs-n-' + now, agents: ['c'] }); const s3 = gw3.steps('c', {});
  await s3[0].fn(c2); await s3.find(s => s.label === 'posture').fn(c2);
  assert.equal('safe_legs' in starts.at(-1), false);
  await s3.find(s => s.label === 'group: orders back').fn(c2);
  assert.equal('safe_legs' in starts.at(-1), false);
  // relaxSafeLegs:false keeps the refusal
  const gw2 = compileGroupWalk({ ...base, key: 'legs-r-' + now, agents: ['c'], relaxSafeLegs: false });
  const r2 = await gw2.steps('c', {})[0].fn({ agent: 'c', call, state: {}, keeper: async () => ({}) });
  assert.equal(r2.ok, false); assert.match(r2.why, /REQUIRES safe legs in room 599/);
  const three = compileGroupWalk({ ...base, key: 'legs-3-' + now, agents: ['a', 'b', 'c'] });
  const text = await dryReport(three.spec, call, { now, nextHourStart: () => now });
  assert.match(text, /c .*SAFE LEGS REQUIRED in a trip room: relaxed/); assert.match(text, /b .*STARTS INSIDE SAFE-LEG ROOM 599/);
  assert.match(text, /a .*vigor 79 .*LOW VIGOR \(eats at the muster\)/);
  const text2 = await dryReport({ ...three.spec, relaxSafeLegs: false }, call, { now, nextHourStart: () => now });
  assert.match(text2, /c .*SAFE LEGS REQUIRED \(refused\)/);
});
test('10:05Z t1/t13: the stand-square cut is COALESCED before it is sent, and its budget comes from the leg (not a fixed 240 s)', async () => {
  const gate = ukgothGate(), slot = queueSlots(6, gate).slots[0];
  const from = { x: 26176, y: 1984 };            // t14's recorded landing on r2c26, protocol (1700,188)
  const geo = roomGeometry(599);
  const dense = planFineCutWalk(geo, from, { row: slot.row, col: slot.col }, { room: 599, at: slot });
  assert.equal(dense.ok, true, dense.why);
  const c = virtualClock(), sent = [];
  let pos = { ...from };
  const ctx = { agent: 'a', state: {},
    call: async () => { const s = squareOf(pos); return { room: { num: 599 }, you: { x: pos.x / 16 + 64, y: pos.y / 16 + 64, row: s.row, col: s.col } }; },
    keeper: async (name, args, ms) => { sent.push({ name, args, ms }); pos = { ...args.leg.waypoints.at(-1) }; return { arrived: true }; } };
  const w = { id: 'B', room: 599, estimate: { kind: 'room', squares: 98 } };
  const budget = fineCutBudgetMs(w);
  assert.ok(budget >= 2.5 * legEstimate(w.estimate) && budget >= FINE_CUT_MIN_MS);
  assert.equal(fineCutBudgetMs({ walkTimeoutMs: 99_000 }), 99_000);
  const r = await fineCutMover(ctx, w, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: budget, geometry: geo });
  assert.equal(r.ok, true, r.why);
  const leg = sent[0].args.leg;
  assert.ok(dense.route.legs[0].waypoints.length > 1000, `the dense cut is ${dense.route.legs[0].waypoints.length} aims`);
  assert.ok(leg.waypoints.length * 5 < dense.route.legs[0].waypoints.length, `coalesced to ${leg.waypoints.length} aims, not ~10x fewer`);
  assert.equal(leg.coalesced_from, dense.route.legs[0].waypoints.length);
  assert.ok(sent[0].args.timeoutMs > 240_000 - 10_000, 'the keeper walk gets the leg-sized budget');
  // and the coalesced leg still ends on the exact queue point
  assert.ok(dist(leg.waypoints.at(-1), slot) <= 8);
});
test('10:05Z t1/t13: a walk that runs out of its own clock with nobody in the way says SLOW, with the aim count', async () => {
  const gate = ukgothGate(), slot = queueSlots(6, gate).slots[3], from = gate.before[Math.max(0, slot.index - 40)];
  const c = virtualClock();
  const ctx = { agent: 'a', state: {},
    call: async () => { const s = squareOf(from); return { room: { num: 599 }, you: { x: from.x / 16 + 64, y: from.y / 16 + 64, row: s.row, col: s.col } }; },
    keeper: async () => ({ arrived: false, reason: 'rail_wait_budget_exhausted', completed_aims: 466, total_aims: 1692, body_waits: 0 }) };
  const r = await fineCutMover(ctx, { room: 599 }, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: 120_000 });
  assert.equal(r.ok, false); assert.match(r.why, /^slow: .*aim 466\/1692 .*no body in the way/);
  const ctx2 = { ...ctx, keeper: async () => ({ arrived: false, reason: 'rail_wait_budget_exhausted', completed_aims: 3, total_aims: 90, body_waits: 7 }) };
  assert.equal((await fineCutMover(ctx2, { room: 599 }, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: 120_000 })).why, 'rail_wait_budget_exhausted');
});
test('10:05Z Piggy: a cut the KEEPER cancels (a wall rung) is a pause: re-planned from where it rested and walked; an operator cancel still drops', async () => {
  const gate = ukgothGate(), slot = queueSlots(6, gate).slots[3], from = gate.before[Math.max(0, slot.index - 40)];
  const c = virtualClock(), sent = [];
  let pos = { x: from.x, y: from.y };
  const look = async () => { const s = squareOf(pos); return { room: { num: 599 }, you: { x: pos.x / 16 + 64, y: pos.y / 16 + 64, row: s.row, col: s.col } }; };
  const ctx = { agent: 'a', state: {}, call: look,
    keeper: async (name, args) => { sent.push(args);
      if (sent.length === 1) { pos = { x: args.leg.waypoints[1]?.x ?? pos.x, y: args.leg.waypoints[1]?.y ?? pos.y };
        return { arrived: false, cancelled: true, reason: 'movement cancelled by a newer command',
                 cancelled_by_origin: { source: 'keeper', name: 'shelter' }, cancelled_by_label: 'keeper:shelter' }; }
      pos = { ...args.leg.waypoints.at(-1) }; return { arrived: true }; } };
  const r = await fineCutMover(ctx, { room: 599 }, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: 120_000 });
  assert.equal(r.ok, true, r.why); assert.equal(sent.length, 2, 're-issued once after the keeper\'s rung');
  const s0 = sent[1].leg.waypoints[0];
  assert.ok(dist(s0, sent[0].leg.waypoints[1] ?? s0) <= 128, 'the second cut starts where the body rested, not where the first began');
  // nobody cancels the keeper: no cancel_movement is ever called (ctx.call only answers look)
  pos = { x: from.x, y: from.y };   // back at the start: the cases below never move the body
  const opCtx = { ...ctx, keeper: async () => ({ arrived: false, cancelled: true, cancelled_by_origin: { source: 'operator', name: 'tim' }, cancelled_by_label: 'operator:tim' }) };
  const r2 = await fineCutMover(opCtx, { room: 599 }, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: 120_000 });
  assert.equal(r2.ok, false); assert.equal(r2.why, 'movement cancelled');
  // and a keeper that keeps taking it is bounded
  const busy = { ...ctx, keeper: async () => ({ arrived: false, cancelled: true, cancelled_by_origin: { source: 'keeper', name: 'play_dead' } }) };
  const r3 = await fineCutMover(busy, { room: 599 }, slot, { key: 'k', agents: ['a'], now: c.now, sleep: c.sleep, timeoutMs: 600_000, maxSurvivalPauses: 3 });
  assert.equal(r3.ok, false); assert.match(r3.why, /survival took the body 4 time/);
  assert.equal(keeperCancelled({ cancelled: true, cancelled_by_label: 'keeper:travel_guard' }), true);
  assert.equal(keeperCancelled({ cancelled: false, cancelled_by_origin: { source: 'keeper' } }), false);
});
test('10:05Z vigor: the muster feeds a body to above its line, biggest bite under 200, waits on a full stomach, never an inky cap', async () => {
  const c = virtualClock();
  let vigor = 79; const ate = [];
  const items = [{ name: 'inky-cap mushroom', amount: 5 }, { name: 'meat pie', amount: 4 }, { name: 'apple', amount: 9 }];
  const worth = Object.fromEntries(splitFood(items).food.map(f => [f.name, f.nutrition]));
  assert.ok(worth['meat pie'] > worth.apple && worth['inky-cap mushroom'] > worth['meat pie'], 'the fake assumes the food tree');
  const call = async (tool, args) => {
    if (tool === 'status') return { vigor: { value: vigor } };
    if (tool === 'inventory') return { items };
    if (tool === 'act') { ate.push(args.target); if (ate.length !== 2) vigor += worth[args.target]; return { ok: true }; }   // the 2nd bite: a full stomach
    throw Error(tool);
  };
  const r = await feedToVigor({ agent: 'a', call }, { above: 150, until: c.now() + 600_000, now: c.now, sleep: c.sleep });
  assert.equal(r.fed, true, JSON.stringify(r)); assert.ok(r.vigor > 150 && r.vigor <= 200);
  assert.ok(!ate.includes('inky-cap mushroom'), 'never an inky cap, though it is the biggest bite'); assert.equal(ate[0], 'meat pie');
  assert.ok(ate.length >= 4, 'a bite that gained nothing was waited out and eaten again');
  const none = await feedToVigor({ agent: 'a', call: async t => t === 'status' ? { vigor: { value: 70 } } : { items: [] } }, { above: 150, now: c.now, sleep: c.sleep, until: c.now() + 60_000 });
  assert.equal(none.fed, false); assert.equal(none.stopped, 'no food'); assert.equal(none.ok, true, 'never a failure');
});

// ------------------------------------------------------------------ the 2026-12-05 batch: four operational failures
test('12-05 03:10Z: both group scripts declare a partial start, so one busy body never refuses the group', () => {
  assert.deepEqual(ukgothScript.partialStart, { min: 1 }); assert.deepEqual(groupScript.partialStart, { min: 1 });
});
test('12-05 04:05Z relics: a relic each, the spares spread, nobody donates below one; short bodies named', () => {
  const order = ['t12', 'hk5', 't19', 't2', 't9'];
  const r = planShares({ t12: 8, hk5: 0, t19: 0, t2: 0, t9: 0 }, { order });
  assert.deepEqual(r.after, { t12: 2, hk5: 2, t19: 2, t2: 1, t9: 1 });
  assert.equal(r.moves.length, 4, 'one hand-over per recipient (amounts merged)'); assert.ok(r.moves.every(m => m.from === 't12'));
  assert.deepEqual(r.short, []);
  const few = planShares({ a: 2, b: 0, c: 0 }, { order: ['a', 'b', 'c'] });
  assert.deepEqual(few.after, { a: 1, b: 1, c: 0 }); assert.deepEqual(few.short, ['c']);
  const flat = planShares({ a: 2, b: 1, c: 1 }, { order: ['a', 'b', 'c'] });
  assert.deepEqual(flat.moves, [], 'everyone already has one and the spread is within one: nothing moves');
  assert.deepEqual(planShares({ a: 1, b: 1, c: 3 }, { order: ['a', 'b', 'c'] }).after, { a: 2, b: 2, c: 1 }, 'a pile of spares is spread');
  assert.equal(planShares({ a: 5, b: 0 }, { order: ['a', 'b'], balance: false }).after.b, 1);
});
test('12-05 04:05Z food: the hungry are fed from what others have to spare; a donor keeps its own need and two meals', () => {
  const pie = { id: 9, name: 'meat pie', nutrition: 25 };
  const r = planFoodShares([{ agent: 't12', vigor: 82, food: [] }, { agent: 't19', vigor: 81, food: [] },
    { agent: 't2', vigor: 180, food: [{ ...pie, amount: 21 }] }], { above: 150 });
  const to = a => r.moves.filter(m => m.to === a).reduce((n, m) => n + m.amount * m.nutrition, 0);
  assert.ok(to('t12') >= 69 && to('t19') >= 70, JSON.stringify(r.moves)); assert.ok(r.moves.every(m => m.from === 't2'));
  assert.deepEqual(r.short, []);
  const poor = planFoodShares([{ agent: 'a', vigor: 80, food: [] }, { agent: 'b', vigor: 100, food: [{ ...pie, amount: 3 }] }], { above: 150 });
  assert.equal(poor.moves.length, 0, 'b needs its own 3 pies'); assert.equal(poor.short[0].agent, 'a');
  assert.deepEqual(foodStacks([{ id: 1, name: 'inky-cap mushroom', amount: 4 }, { id: 2, name: 'meat pie', amount: 2 }, { id: 3, name: 'sapphire' }]).map(f => f.id), [2]);
});
// A fake broker for hand-overs: packs per agent, `supply` moves what it is asked (or refuses), counts are read back.
const fakePacks = (packs, { refuse = new Set() } = {}) => {
  const sent = [];
  const call = async (tool, args) => {
    sent.push({ tool, ...args });
    if (tool === 'inventory') return { items: (packs[args.agent] ?? []).map(i => ({ ...i })), ids_as_of: 7 };
    if (tool === 'status') return { vigor: { value: packs[args.agent + ':vigor'] ?? 180 } };
    if (tool === 'supply') {
      if (refuse.has(args.to)) return { supplied: false, reason: 'receiver_full' };
      for (const w of args.what) {
        const src = packs[args.from].find(i => i.id === w.id); src.amount -= w.amount;
        const dst = (packs[args.to] ??= []).find(i => i.name === src.name);
        if (dst) dst.amount += w.amount; else packs[args.to].push({ id: 100 + sent.length, name: src.name, amount: w.amount });
      }
      packs[args.from] = packs[args.from].filter(i => i.amount > 0);
      return { supplied: true };
    }
    throw Error('unexpected ' + tool);
  };
  return { call, sent };
};
test('12-05 hand-over: by id with its name and generation, nobody walks, verified by the receiver\'s count', async () => {
  const { call, sent } = fakePacks({ a: [{ id: 5, name: 'relic of Qor', amount: 8 }], b: [] });
  const r = await handOver(call, { from: 'a', to: 'b', match: isRelic, amount: 2, label: 'relic' });
  assert.equal(r.ok, true, r.why); assert.equal(r.moved, 2);
  const s = sent.find(x => x.tool === 'supply');
  assert.deepEqual(s.what, [{ id: 5, amount: 2, name: 'relic of Qor' }]); assert.equal(s.who_travels, 'neither');
  assert.equal(s.stationary, true); assert.equal(s.no_dropoff, true); assert.equal(s.ids_as_of, 7);
  const bad = fakePacks({ a: [{ id: 5, name: 'relic of Qor', amount: 8 }], b: [] }, { refuse: new Set(['b']) });
  const r2 = await handOver(bad.call, { from: 'a', to: 'b', match: isRelic, amount: 1, label: 'relic' });
  assert.equal(r2.ok, false); assert.match(r2.why, /0 of 1 arrived.*receiver_full/);
});
test('12-05 the muster share: once for the group, relic counts READ BACK into the relay, food to the hungry, a failure never drops', async () => {
  const c = virtualClock();
  const packs = { t12: [{ id: 5, name: 'relic of Qor', amount: 8 }], t19: [], hk5: [], t2: [{ id: 9, name: 'meat pie', amount: 21 }],
                  't12:vigor': 82, 't19:vigor': 81, 'hk5:vigor': 160, 't2:vigor': 180 };
  const { call, sent } = fakePacks(packs, { refuse: new Set(['hk5']) });
  const g = createGroupRun('share', ['t12', 'hk5', 't19', 't2'], c);
  g.setOrder(['t12', 'hk5', 't19', 't2']); g.data.relics = { t12: 8, hk5: 0, t19: 0, t2: 0 };
  for (const a of g.agents) { g.arrive('M', a); g.arrive('M:fed', a); }
  const w = { id: 'M', share: { items: [{ label: 'relic of Qor', match: isRelic, each: 1 }], food: { above: 150 },
    onShared: (gg, r) => { for (const [a, n] of Object.entries(r.counts['relic of Qor'])) gg.data.relics[a] = n; } } };
  const lines = [];
  const [r1, r2] = await Promise.all([g.data.s ??= shareAt(call, g, w, { say: l => lines.push(l), key: 'share-test' }), g.data.s]);
  assert.equal(r1, r2, 'one share for the whole group');
  assert.equal(sent.filter(x => x.tool === 'supply' && isRelic({ name: 'relic of Qor' }) && x.what[0].id === 5).length, 3, 'three relic hand-overs');
  assert.deepEqual(g.data.relics, { t12: 4, hk5: 0, t19: 2, t2: 2 }, 'hk5 refused (full): the relay reads 0, not the plan\'s 2');
  assert.ok(lines.some(l => /still under 1: hk5/.test(l)));
  assert.ok(r1.byAgent.t12.food_received >= 3 && r1.byAgent.t19.food_received >= 3, JSON.stringify(r1.byAgent));
  assert.ok(!g.dropped.size, 'a share never drops anybody');
});
test('12-05 the relay: requeue gives the turn up unfinished and puts the body at the back of the line', async () => {
  const c = virtualClock();
  const g = createGroupRun('rq', ['a', 'b', 'c'], c); g.setOrder(['a', 'b', 'c']);
  const seen = [];
  await Promise.all(['a', 'b', 'c'].map(async who => {
    let t = await g.turn('x', who, {}); if (!t.ok) return;
    if (who === 'a' && !seen.includes('a?')) { seen.push('a?'); g.requeue('x', 'a'); t = await g.turn('x', 'a', {}); }
    seen.push(who); await c.sleep(1000); g.release('x', who);
  }));
  assert.deepEqual(seen, ['a?', 'b', 'c', 'a']);
});
test('12-05 02:05Z/04:05Z t12: a body the keeper is mending WAITS at its turn (back of the line while anyone waits), and is not dropped', async () => {
  const c = virtualClock();
  const mending = { hp: { value: 96, max: 150 }, autopilot_status: { survival_decisions: { current: { id: 'd1', source: 'keeper', status: 'active', kind: 'rest' } } } };
  assert.equal(recoveryOf(mending), 'keeper_recovery_active'); assert.equal(recoveryOf({ hp: { value: 150, max: 150 } }), null);
  assert.equal(recoveryOf(null), null);
  const g = createGroupRun('mend', ['t12', 'hk5', 't19'], c); g.setOrder(['t12', 'hk5', 't19']);
  g.data.lastSpeechAt = c.now() + 10 * 60_000;
  for (const a of g.agents) g.arrive('B', a);
  let healedAt = c.now() + 120_000;
  const keeperState = async () => (c.now() < healedAt ? mending : { hp: { value: 150, max: 150 } });
  const order = [];
  await Promise.all(g.agents.map(async who => {
    const opts = {};
    const t = await g.turn('cross', who, opts); if (!t.ok) return;
    const requeue = async () => { g.requeue('cross', who); return g.turn('cross', who, opts); };
    const fit = who === 't12' ? await waitOutRecovery({ agent: who }, g, { requeue, cycleMs: 25_000, keeperState }) : { ok: true };
    order.push([who, fit.ok, fit.requeues ?? 0]); await c.sleep(25_000); g.release('cross', who);
  }));
  assert.deepEqual(order.map(o => o[0]), ['hk5', 't19', 't12'], 't12 went to the back, the others crossed first');
  const t12 = order.find(o => o[0] === 't12'); assert.equal(t12[1], true); assert.ok(t12[2] >= 1);
  assert.ok(!g.dropped.has('t12'));
  // ...and when the mending outlasts the hour, it is a failure with the reason, not a hang
  const g2 = createGroupRun('mend2', ['x'], c); g2.setOrder(['x']); g2.data.lastSpeechAt = c.now() + 30_000; g2.arrive('B', 'x');
  const r = await waitOutRecovery({ agent: 'x' }, g2, { cycleMs: 25_000, keeperState: async () => mending });
  assert.equal(r.ok, false); assert.match(r.why, /outlasted the last useful speech/);
});
test('12-05 04:05Z the relay end to end: an approach refused keeper_recovery_active spends no relic and no attempt; the body crosses once mended', async () => {
  const c = virtualClock(), gate = ukgothGate();
  let mendedAt = c.now() + 40_000, approaches = 0;
  const pos = { x: gate.stage.x, y: gate.stage.y };
  const node = { checkNodeRequest: async () => true,
    runSingleNode: async () => { approaches++;
      if (c.now() < mendedAt) return { ok: false, status: 'refused', result: { reason: 'keeper_recovery_active' } };
      return { ok: true, status: 'approached' }; } };
  const spec = ukgothSpec({ agents: 't12', window: 'next', cycleMs: 25000, minHealth: 0.6 }, { node,
    keeperState: async () => c.now() < mendedAt ? { hp: { value: 96, max: 150 }, autopilot_status: { survival_decisions: { current: { id: 'd', source: 'keeper', status: 'active' } } } }
                                                : { hp: { value: 150, max: 150 }, autopilot_status: {} } });
  const each = spec.waypoints.find(w => w.id === 'B').action.each;
  const g = createGroupRun('e2e', ['t12'], c); g.setOrder(['t12']); g.arrive('B', 't12'); g.arrive('A', 't12');
  g.data.relics = { t12: 2 }; g.data.lastSpeechAt = c.now() + 10 * 60_000;
  const call = async (tool) => { if (tool === 'look') { const s = squareOf(pos); return { room: { num: 599 }, you: { x: pos.x / 16 + 64, y: pos.y / 16 + 64, row: s.row, col: s.col } }; }
    if (tool === 'status') return { hp: { value: 150, max: 150 } }; throw Error(tool); };
  const t = await g.turn('cross', 't12', {});
  const r = await each({ agent: 't12', call, state: {} }, g, { release: () => g.release('cross', 't12'),
    requeue: async () => { g.requeue('cross', 't12'); return g.turn('cross', 't12', {}); } });
  assert.equal(t.ok, true); assert.equal(r.ok, true, r.why);
  assert.equal(g.data.relics.t12, 2, 'no speech while mending: the approach ended staged-and-done before any say');
  assert.ok(c.now() >= mendedAt, 'it waited for the mending'); assert.ok(approaches >= 1);
  // the keeper's /state can lag its refusal: an approach refused keeper_recovery_active is retried, not an attempt
  mendedAt = c.now() + 20_000; approaches = 0;
  const spec2 = ukgothSpec({ agents: 't12', window: 'next', cycleMs: 25000, minHealth: 0.6 }, { node, keeperState: async () => ({ hp: { value: 150, max: 150 }, autopilot_status: {} }) });
  const g2 = createGroupRun('e2e2', ['t12'], c); g2.setOrder(['t12']); g2.arrive('B', 't12');
  g2.data.relics = { t12: 1 }; g2.data.lastSpeechAt = c.now() + 10 * 60_000;
  await g2.turn('cross', 't12', {});
  const r2 = await spec2.waypoints.find(w => w.id === 'B').action.each({ agent: 't12', call, state: {} }, g2,
    { release: () => g2.release('cross', 't12'), requeue: async () => ({ ok: true }) });
  assert.equal(r2.ok, true, r2.why); assert.ok(approaches >= 3 && approaches <= 7, `approaches ${approaches}`);
});
test('12-05 shared floor: a body staged within FLOOR_SHARE_MS of the last speech crosses on it, spending nothing', async () => {
  const c = virtualClock(), gate = ukgothGate();
  const pos = { x: gate.stage.x, y: gate.stage.y };
  let approaches = 0;
  const node = { checkNodeRequest: async () => true, runSingleNode: async () => { approaches++; await c.sleep(3000); pos.y = gate.clear.y; return { ok: true, status: 'approached' }; } };
  const spec = ukgothSpec({ agents: 'u1,u2', window: 'next', cycleMs: 25000, minHealth: 0.6 }, { node, keeperState: async () => ({ hp: { value: 150, max: 150 }, autopilot_status: {} }) });
  const each = spec.waypoints.find(w => w.id === 'B').action.each;
  const said = [];
  const call = async (tool, args) => { if (tool === 'look') { const s = squareOf(pos); return { room: { num: 599 }, you: { x: pos.x / 16 + 64, y: pos.y / 16 + 64, row: s.row, col: s.col } }; }
    if (tool === 'status') return { hp: { value: 150, max: 150 } }; if (tool === 'say') { said.push(args.agent); return { ok: true }; } throw Error(tool); };
  const g = createGroupRun('share', ['u1', 'u2'], c); g.setOrder(['u2', 'u1']); for (const a of ['u1', 'u2']) { g.arrive('A', a); g.arrive('B', a); }
  g.data.relics = { u1: 0, u2: 0 }; g.data.lastSpeechAt = c.now() + 10 * 60_000; g.data.trip = { ...(g.data.trip ?? {}), firstSpeechAt: c.now() };
  g.data.lastSpokeAt = c.now() - 1000; g.data.lastSpeaker = 'u9';   // somebody spoke a second ago: the floor is down
  await g.turn('cross', 'u2', {});
  const r = await each({ agent: 'u2', call, state: {} }, g, { release: () => g.release('cross', 'u2'), requeue: async () => ({ ok: true }) });
  assert.equal(r.ok, true, r.why); assert.deepEqual(said, [], 'no speech: it crossed on the shared floor');
  assert.equal(g.data.relics.u1 + g.data.relics.u2, 0);
});
test('12-05 press lanes: each is blocked with the relic lift up, clear with it down, lands on the inner shelf, and keeps a body width from every other lane', () => {
  const room = loadMap().rooms[599];
  const mk = h => { const g = RoomGeometry.fromJSON(room.roo); if (h) applySectorHeights(g, [{ index: 63, floor: h }], { mask: new Uint8Array(g.rows * g.cols) }); return g; };
  const up = mk(0), down = mk(5440);
  const fits = (g, a, b) => { const t = g.traceFineMoveClient(a.x, a.y, b.x, b.y, { slide: false }); return t?.arrived === true && !t.blocked && dist(t, b) < 0.05; };
  const fl = (g, q) => g.floorBaseAtClient(q.x, q.y, g.leafAtClient(q.x, q.y));
  assert.ok(PRESS_LANES.length >= 6);
  for (const [i, l] of PRESS_LANES.entries()) {
    assert.equal(fits(up, l.start, l.land), false, `lane ${i} is open with the lift up`);
    assert.equal(fits(down, l.start, l.land), true, `lane ${i} is shut with the lift down`);
    assert.ok(Math.abs(fl(up, l.start) - 5280) <= 16, `lane ${i} starts on the plateau`);
    assert.equal(fl(up, l.land), fl(down, l.land), `lane ${i} lands off the lift`);
    for (const [j, m] of PRESS_LANES.entries()) if (j > i) {
      assert.ok(dist(l.start, m.start) >= 560 && dist(l.land, m.land) >= 560, `lanes ${i},${j} too close`);
    }
  }
});
test('12-05 press: the whole line presses, ONE speech by the first relic holder, everybody walks through and approaches', async () => {
  const c = virtualClock();
  const agents = ['u1', 'u2', 'u3'];
  const g = createGroupRun('press', agents, c); g.setOrder(agents);
  for (const a of agents) { g.arrive('A', a); g.arrive('B', a); }
  g.data.relics = { u1: 0, u2: 1, u3: 0 };
  g.data.trip = { firstSpeechAt: c.now() + 5000 }; g.data.lastSpeechAt = c.now() + 10 * 60_000;
  g.data.pressLane = Object.fromEntries(agents.map((a, i) => [a, PRESS_LANES[i]]));
  let floorAt = Infinity; const said = [], pressed = [], approached = [];
  const node = { checkNodeRequest: async () => true,
    runSingleNode: async (ctx, o) => { approached.push([ctx.agent, o.mode]); return { ok: true, status: 'approached' }; } };
  const ctxOf = agent => ({ agent,
    call: async (tool, args) => { if (tool === 'say') { said.push(args.agent); floorAt = c.now(); return { ok: true }; } if (tool === 'status') return { hp: { value: 100, max: 100 } }; throw Error(tool); },
    keeper: async (name, args) => { assert.equal(name, 'press'); pressed.push(agent);
      while (c.now() < floorAt + 500) await c.sleep(150);   // grinding until the floor drops
      return { arrived: true, status: 'pressed', tries: 40, steps: 6, refusals: { geometry_blocked: 34 } }; } });
  const rs = await Promise.all(agents.map(a => pressCross(ctxOf(a), g, { p: { minHealth: 0.6 }, node })));
  for (const r of rs) assert.equal(r.ok, true, r.why);
  assert.deepEqual(said, ['u2'], 'one speech, by the relic holder');
  assert.equal(g.data.relics.u2, 0);
  assert.deepEqual(pressed.sort(), agents);
  assert.deepEqual(approached.map(x => x[1]), ['approach', 'approach', 'approach']);
});
test('12-05 01:20Z t19: muster squares have a standable CORE and leave a LANE with every other square occupied', () => {
  const m = musterSlots(8, standable.muster);
  assert.equal(m.ok, true, m.why);
  assert.ok(typeof standable.muster.core === 'function' && typeof standable.muster.lane === 'function');
  for (const s of m.slots) assert.equal(standable.muster.core(s), true, `r${s.row}c${s.col} core`);
  assert.equal(standable.muster.lane(m.slots.slice(0, -1), m.slots.at(-1)), true);
  // the shelf's foot, where t19 stopped, is not a stand square at all
  assert.equal(standable.muster.core(sq(20, 12)), false);
  // a plug across the road is refused by the lane test: bodies shoulder to shoulder across it at col 10. Two bodies a
  // square apart are NOT a plug (a body fits between them), which the test also pins.
  const col10 = [17, 17.6, 18.2, 18.8, 19.4, 20.0, 20.6].map(r => ({ x: 9 * 1024 + 512, y: Math.round(r * 1024) }));
  assert.equal(standable.muster.lane(col10.slice(0, -1), col10.at(-1)), false);
  assert.equal(standable.muster.lane([sq(19, 10)], sq(20, 10)), true);
  assert.ok(LANE_BLOCK_RADIUS > 256 && CORE_RADIUS >= 128);
});
test('12-05 01:20Z t19: a slotted stand square is walked, then CRAWLED, both optional; only the read-back judges', async () => {
  const steps = await groupScript.steps({ agents: 'a,b', agent: 'a', minHealth: 0.6, plan: JSON.stringify({ key: 'k2', home: 50,
    deadline: { at: '2026-12-04T08:00:00Z' }, muster: { room: 2, slots: ['r20c3', 'r20c5'] }, waypoints: [] }) });
  const i = steps.findIndex(s => s.do === 'walk_to');
  assert.equal(steps[i].optional, true); assert.equal(steps[i + 1].do, 'crawl_to'); assert.equal(steps[i + 1].optional, true);
  assert.match(steps[i + 2].label ?? '', /arrived/);
  const u = await ukgothScript.steps({ agents: 'u1,u2', agent: 'u1', home: 38, window: 'next', cycleMs: 25000, minHealth: 0.6 });
  const labels = u.map(s => s.label ?? s.do);
  const at = l => labels.findIndex(x => typeof x === 'string' && x.startsWith(l));
  assert.ok(at('M: barrier') < at('M: share') && at('M: share') < at('M: eat what was shared') && at('M: eat what was shared') < at('A: depart'), labels.join(' | '));
});
test('12-05 dry run: the plan prints the relic share and the food share', () => {
  const a = ['t12', 't19', 'hk5', 't2', 't9'];
  const reads = Object.fromEntries(a.map((x, i) => [x, { room: 101, row: 10, col: 10, health: 1 - i * 0.01, survival: true, relics: x === 't12' ? 8 : 0,
    vigor: x === 't2' ? 190 : 82, food: x === 't2' ? [{ id: 9, name: 'meat pie', nutrition: 25, amount: 21 }] : [] }]));
  const t = planUkgothTrip({ agents: a, reads, now: H0 - 30 * 60_000, anchorMs: ANCHOR, h0: H0, standable });
  assert.equal(t.ok, true, t.refusals.join());
  const txt = formatUkgothPlan(t);
  assert.match(txt, /relic share at the muster: t12->\w+ x\d/); assert.match(txt, /food share at the muster.*t2->\w+ \d+ meat pie/);
  for (const b of t.bodies) { assert.ok(b.relicsAfter >= 1); assert.equal(b.speaker, b.agent, 'after the share everyone speaks for itself'); }
  assert.match(txt, /8->2/);
});

for (const [name, fn] of tests) {
  await fn();
  count++; console.log('ok ' + name);
}
console.log(`${count} group walk checks passed`);
process.exit(0);
