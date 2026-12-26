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
import { guildPassage, guildSection, doors, doorwayAt, bodiesOn, HALLS, LANE_BACKOFF_MS } from './m59-guild-passage.mjs';
import { OF } from './m59-parse.mjs';

const OPEN = { 59: 190, 55: 230, 53: 240, 3: 250 };

function hall(start, { refuseAcross = false, bodies = [], onSleep = null } = {}) {
  const map = JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url)));
  attachStepMasks(map);
  const g = sharedRoomGeometry(map.rooms[714]), observed = new Map(), opened = [], log = [];
  applyCeilingDoors(map, 714, observed);
  // Other bodies: players standing still, which the mover cannot step onto (object_blocked).
  const objects = new Map(bodies.map(b => [b.id, { flags: OF.PLAYER, ...b }]));
  const trail = [{ ...start }], said = [];
  const c = { selfId: 1, self: { ...start }, room: { id: 2572, sectorHeights: observed, objects }, evSeq: 0, events: [],
    waitFor: async ({ since, match }) => ({ events: c.events.filter(e => e.seq > since && (!match || match(e))) }) };
  const open = id => {
    opened.push(id); observed.set(id, { type: 5, height: OPEN[id] });
    c.events.push({ kind: 'sector-height', sector: id, room: 2572, height: OPEN[id], speed: 0,
      at: Date.now(), seq: ++c.evSeq });
    applyCeilingDoors(map, 714, observed);
  };
  const shutAll = () => { observed.clear(); applyCeilingDoors(map, 714, observed); };
  c.go = () => {
    const { row, col } = c.self;
    if (col === 28 && [3, 4].includes(row)) open(59);
    else if (col === 10 && [18, 19].includes(row)) open(55);
    else if (col === 13 && [11, 13].includes(row)) open(53);
  };
  const occupied = (row, col) => [...objects.values()].some(o => o.row === row && o.col === col);
  const lands = (row, col) => !occupied(row, col) && g.moverStepLands(c.self.row, c.self.col, row, col) &&
    !(refuseAcross && c.self.row === 7 && c.self.col === 7 && row === 7 && col === 8);
  const s = { need: () => c, world: { geometry: g }, pacer: { submit: async (_k, fn) => fn() },
    async step(col, row) {
      if (!lands(row, col)) return { moved: false, reason: occupied(row, col) ? 'object_blocked' : 'the mover refused the step' };
      c.self = { row, col }; trail.push({ row, col }); return { moved: true };
    },
    // Every walk starts with the doors shut: they close five seconds after opening, and a
    // walk between two doors is longer than that.
    async walkTo(col, row) {
      shutAll();
      const path = g.path(c.self.row, c.self.col, row, col);
      if (!path.found) return { reason: 'coarse grid failed (no route through the geometry)' };
      for (const next of path.steps) {
        if (!lands(next.row, next.col)) return { reason: occupied(next.row, next.col) ? 'object_blocked' : 'no_ground_gained' };
        c.self = { row: next.row, col: next.col }; trail.push({ ...c.self });
      }
      return { arrived: true };
    } };
  const slept = [];
  const k = { s, note: (what, facts) => log.push({ what, ...facts }),
    sayHallPassword: async () => { said.push({ ...c.self, lane: bodiesOn(c, doors[3].lane).length }); open(3); return { ok: true }; },
    // The lane backoff runs on this clock: `onSleep` lets a test move the other bodies between waits.
    clock: { now: Date.now, sleep: async ms => { slept.push({ ms, at: { ...c.self } }); onSleep?.({ c, objects, slept }); } } };
  return { k, c, g, map, observed, opened, log, objects, trail, said, slept };
}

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
const onLane = p => doors[3].lane.some(([r, c]) => r === p.row && c === p.col);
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
  assert.equal(slept.length, 3);
  assert.ok(slept.every(w => w.at.row === 16 && w.at.col === 5), 'queued at r16c5, off the column');
  // Every wait was at r16c5, and the column (rows below 15) was entered only after the last visit there.
  const lastWaitSpot = trail.map(p => p.row === 16 && p.col === 5).lastIndexOf(true);
  const firstColumn = trail.findIndex(p => p.row < 15);
  assert.ok(lastWaitSpot > 0 && firstColumn > lastWaitSpot, 'did not set foot in the column while the lane was busy: ' + JSON.stringify(trail));
  assert.ok(said.length >= 1 && said.every(x => x.lane === 0), 'the word was only said with no other body on the lane');
  assert.equal(guildSection(c.self.row, c.self.col), 0);
});

test('a doorway that never clears: a bounded wait, then the refusal hall-access retries, and no word said', async () => {
  const { k, slept, said } = hall({ row: 17, col: 4 }, { bodies: [OTHER(7, 5, 'Piggy', 78)] });
  await assert.rejects(guildPassage(k, 0, () => false),
    /guild door 3 could not be crossed: the doorway is occupied \(Piggy at r7c5\)/);
  assert.equal(slept.length, LANE_BACKOFF_MS.length, 'every backoff step, no more');
  assert.equal(said.length, 0);
});
