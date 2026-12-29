#!/usr/bin/env node
// An RTS client's doors are the live World's own rows, measured beside the keeper's work. Offline.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMap } from './m59-map.mjs';
import { attachStepMasks, applyDoorState, resetDoorStates } from './m59-routes.mjs';
import { World } from './m59-world.mjs';
import { ExitRows } from './m59-exit-rows.mjs';
import { keeperView } from './m59-render-projection.mjs';
import { buildRtsSnapshot, toNativeSnapshot } from './m59-rts-contract.mjs';
import { startTacticalJob, tacticalExitDescriptor } from './m59-tactical-job.mjs';

const map = loadMap();
attachStepMasks(map);
const at = (row, col) => ({ id: 1, flags: 4, row, col, x: col * 64 + 32, y: row * 64 + 32 });
function body(num, row, col, id = 1000 + num) {
  const room = map.rooms[num], self = at(row, col);
  const client = { selfId: 1, self, rsc: new Map(), roomNameRsc: room.nameRsc, roomRsc: room.roomRsc,
                   room: { id, security: room.roo.security, objects: new Map([[1, self]]) } };
  return { client, world: new World(client, map, { fineConnectivityBudget: { maxMs: 60000 } }), stand: (r, c) => { client.self = at(r, c); } };
}
// The keeper's clock, by hand: every wait is one turn of its loop.
function watch(world, options = {}) {
  const queue = [], rows = new ExitRows(() => world, { wait: fn => queue.push(fn), ...options });
  const run = () => { let n = 0; while (queue.length) { queue.shift()(); n++; } return n; };
  return { rows, queue, run };
}
const plain = v => JSON.parse(JSON.stringify(v));
// Exactly one row for every door; where they are measured from does not matter to a door.
const doors = list => list.map(e => `${e.kind}:${e.to}:${e.reachable}`).sort();

// ---- the slices give the very rows World.exits() gives
for (const [num, row, col] of [[50, 30, 30], [27, 23, 16], [599, 61, 27], [576, 64, 45], [587, 33, 20]]) {
  const near = map.rooms[num].roo ? body(num, row, col) : null;
  const survey = near.world.exitSurvey();
  let step, turns = 0;
  do { step = survey.next(); turns++; } while (!step.done);
  const again = body(num, row, col); again.world._exitCache = null;            // measured afresh, not read back
  assert.deepEqual(plain(step.value.rows), plain(again.world.exits()), `room ${num}: the same rows`);
  assert.ok(turns > 10, `room ${num}: in slices (${turns})`);
}

// ---- nothing is measured until somebody looks, and then once
{
  const { client, world, stand } = body(50, 44, 28), { rows, queue, run } = watch(world, { sliceMs: 0 });
  assert.equal(rows.current(), null); assert.equal(queue.length, 0, 'an order alone begins nothing');
  assert.equal(rows.read(), null, 'unknown, not empty'); rows.read(); rows.read();
  assert.equal(queue.length, 1, 'three looks, one survey');
  const turns = run(); assert.ok(turns > 50, `many turns of the loop (${turns})`);
  const shown = rows.read();
  assert.ok(shown.length > 10 && shown.every(e => e.kind && e.how && e.stand_on), JSON.stringify(shown[0]));
  assert.ok(shown.some(e => e.steps_away > 0));
  const { from, region } = rows.known[0];
  const [r, c] = [...region].at(-1).split(',').map(Number); assert.notEqual(`${r},${c}`, from);
  stand(r, c);
  assert.deepEqual(rows.read().map(e => ({ ...e, steps_away: 0 })), shown.map(e => ({ ...e, steps_away: 0 })), 'the same doors a walk later');
  assert.ok(rows.read().every(e => e.steps_away === null), 'without a distance from somewhere else');
  assert.equal(queue.length, 0, 'and nothing was measured again');
  // a portal
  client.room.objects.set(9, { id: 9, flags: 2, row: 31, col: 31 });
  const wasPortal = world.exitEpoch(); client.room.objects.delete(9);
  assert.notEqual(wasPortal, world.exitEpoch(), 'a portal that appears is another room to the doors');
  // the room is left while it is being measured
  rows.known = []; rows.read(); client.room.id = 7777; run();
  assert.equal(rows.current(), null, 'an abandoned survey publishes nothing');
}

// ---- the illusion wall of the Icky Cave
try {
  const { world } = body(27, 23, 16), { rows, run } = watch(world);
  rows.read(); run();
  assert.ok(!rows.read().some(e => e.to === 2500), 'shut: no door behind the wall');
  applyDoorState(map, 27, new Map([1, 2, 3, 4, 5].map(id => [id, { height: 24 }])));
  assert.equal(rows.read(), null, 'the wall fell: unknown again'); run();
  assert.ok(rows.read().some(e => e.to === 2500), 'open: the door is there');
} finally { resetDoorStates(); }

// ---- over a drop the rows are measured anew: Ukgoth's gutter does not offer the cliff-top door
{
  const { world, stand } = body(599, 1, 27), { rows, run } = watch(world);
  rows.read(); run(); assert.ok(rows.read(), 'on top');
  stand(61, 27);
  assert.equal(rows.read(), null, 'fallen: the rows from the top are not shown'); run();
  const fresh = body(599, 61, 27).world.exits();
  assert.deepEqual(doors(rows.read()), doors(fresh));
}

// ---- from the keeper to the client's EXIT line, and back as an order
{
  const { client, world, stand } = body(50, 30, 30), { rows, run } = watch(world);
  rows.read(); run();
  const view = keeperView({ agent: 'b1', character: 'Fixture', room: { num: 50, name: 'Tos' }, hp: { value: 9, max: 9 } },
    { room_num: 50, room_name: 'Tos', self: { col: 30, row: 30, object_id: 1 }, objects: [], exits: rows.read() }, num => map.rooms[num]);
  const snapshot = buildRtsSnapshot({ health: { fleet: 'lab', pid: 1 }, fleetPayload: { fleet: [{ agent: 'b1', character: 'Fixture', room_num: 50 }] },
    looks: new Map([['b1', view]]), equipment: new Map(), spells: new Map(), inventory: new Map() });
  const sent = snapshot.rooms[0].exits;
  assert.ok(sent.length > 10); assert.equal(toNativeSnapshot(snapshot).match(/^EXIT\t/gm).length, sent.length);
  // The body walks on, and World.exits() would now stage an edge elsewhere; every published row is still good.
  const [r, c] = [...rows.known[0].region].at(-1).split(',').map(Number); stand(r, c);
  let accepted = 0;
  for (const row of sent.filter(e => ['go', 'edge', 'region'].includes(e.kind) && e.to && (e.kind === 'go' || e.reachable))) {
    let taken = null;
    client.rsc = new Map([[5, 'Fixture']]); client.self.nameRsc = 5; client.vitals = () => null;
    const s = { name: 'b1', world, need: () => client, publishedExits: () => rows.current()?.rows ?? null,
      startJob: () => { taken = true; return { startedAt: 1 }; } };
    startTacticalJob(s, { policy: {} }, { action: 'exit', order_id: 'a'.repeat(32), control_token: 'a'.repeat(32), lease_token: 'l'.repeat(20),
      binding: { agent: 'b1', player_id: 1, room: 50, room_resource_id: client.roomRsc, room_security_u32: client.room.security >>> 0, character: 'Fixture' },
      target: tacticalExitDescriptor(row) }, () => {});
    assert.ok(taken); accepted++;
  }
  assert.ok(accepted > 10, `${accepted} orders taken`);
}
const keeper = readFileSync(new URL('./m59-keeper-process.mjs', import.meta.url), 'utf8');
assert.ok(/exits: exitRows\.read\(\)/.test(keeper) && /session\.publishedExits = /.test(keeper), 'the keeper publishes them and answers orders from them');
console.log('exit rows: same rows as the live world, in slices, once per room, dropped with its doors, and an order takes every one');
