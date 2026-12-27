// Offline: the order book. A scripted client, a scripted room, a hand-wound clock, a temporary
// folder and one loopback server on a free port. No broker, no game, no fleet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, utimesSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonOrders, servePersonOrders, REMOTE_CLIENT_PID } from './m59-person-orders.mjs';
import { parseGuide, renderGuideRequest } from './m59-guide-format.mjs';
import { REMOTE_PID_BASE } from './m59-plan-relay.mjs';

const T0 = 1766500000000, PID = 4242, SELF = 501, ROOM = 8, RES = 1008, SEC = 305419896;
const ROOMS = { 8: ['North Road', 1008], 11: ['Old Inn', 1011], 12: ['Far Field', 1012], 1: ['The Underworld', 1001] };
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const rat = (id = 900, col = 15, row = 20, extra = {}) =>
  ({ id, name: 'Giant Rat', col, row, x: col * 64 + 32, y: row * 64 + 32, is_player: false, can: ['attack', 'look'], ...extra });
const friend = (id = 502, col = 14, row = 20) => ({ ...rat(id, col, row), name: 'Test Sable', is_player: true });

function world(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'm59-orders-')); dirs.push(dir);
  mkdirSync(join(dir, 'guide', 'in'), { recursive: true }); mkdirSync(join(dir, 'native'));
  let serial = 0;
  const w = { dir, now: T0, alive: new Set([PID]), lines: [],
    // the person's client
    client: { pid: PID, session: 'feedface01', server: '127.0.0.1:5959', account: 'fixture1', character: 'Test Rowan', player_id: SELF,
      room_object: 77, room_resource: RES, room_security: SEC, caps: ['orders'], front: true, display: true, idle_s: 0,
      col: 12, row: 20, target: null, facts: [], writing: true },
    // what the broker knows
    facts: { holder: 'person', claimPid: PID, account: 'FIXTURE1', character: 'Test Rowan', server: '127.0.0.1:5959', health_pct: 80 },
    room: { num: ROOM, live: true, objects: [rat()], self: SELF } };
  w.look = () => ({ room: { num: w.room.num, name: ROOMS[w.room.num][0], size: { cols: 60, rows: 60 } },
    room_wire: { resolved_room_num: w.room.num, room_resource_id: ROOMS[w.room.num][1], room_security_u32: SEC },
    you: { object_id: w.room.self, col: 12, row: 20 }, objects: w.room.live ? w.room.objects : [],
    observation: { holder: 'person', contents: { source: 'watcher', quality: w.room.live ? 'live' : 'none', at_ms: w.now }, position: { source: 'client', quality: 'live', at_ms: w.now - 400 } } });
  w.book = new PersonOrders({ dir, fleet: 'fixture', brokerPid: 777, now: () => w.now, tickMs: 0, log: s => w.lines.push(s),
    pidAlive: p => w.alive.has(p), agents: () => ['t1', 't2'], roomInfo: n => ROOMS[n] ? { name: ROOMS[n][0], room_resource: ROOMS[n][1] } : null,
    facts: a => a === 't1' ? { ...w.facts, look: w.look() } : { holder: 'keeper', look: null }, ...options });
  w.write = () => {
    const c = w.client; if (!c.writing) return;
    writeFileSync(join(dir, 'guide', 'in', c.pid + '.tsv'), renderGuideRequest({ ...c, at: w.now,
      position: { x: Math.round((c.col - 0.5) * 1024), y: Math.round((c.row - 0.5) * 1024), angle: 0 } }));
  };
  // Let time pass, a tick at a time. `each` runs before every tick. The commander keeps asking.
  w.run = async (ms, each = () => {}) => {
    for (const until = w.now + ms; w.now < until;) { w.now += until - w.now > 4000 ? 1000 : 250; each(); w.write(); if (!w.alone) w.book.people(); await w.book.tick(); }
  };
  w.order = (action, target, extra = {}) => ({ id: String(++serial).padStart(32, '0'), clicked_at: w.now,
    binding: { fleet: 'fixture', broker_pid: 777, agent: 't1', character: 'Test Rowan', player_id: w.client.player_id, room: ROOM, room_resource_id: RES, room_security_u32: SEC, ...extra }, action, target });
  w.submit = (action, target, safety, extra) => { w.write(); return w.book.submit(w.order(action, target, extra), { safety }); };
  w.refused = (code, ...args) => assert.rejects(w.submit(...args), e => e.code === code || assert.fail(`${e.code}: ${e.message}`));
  w.screen = (pid = PID) => { const p = join(dir, 'guide', 'out', pid + '.tsv'); return existsSync(p) ? parseGuide(readFileSync(p, 'utf8'), w.now) : null; };
  w.say = (fact, distance = null) => { const o = w.screen().orders.at(-1); w.client.facts.push({ order_id: o.id, rev: o.rev, fact, distance }); };
  w.is = (id, state, code = '') => { const v = w.book.state(id); assert.equal(v.state + '/' + v.code, state + '/' + code); return v; };
  w.walk = (step, until = 24) => () => { w.client.col = Math.min(until, w.client.col + step); };
  w.book.setEnabled(true); w.book.start();
  return w;
}
const MOVE = { col: 24, row: 20 }, RAT = { object_id: 900, name: 'Giant Rat' }, SABLE = { object_id: 502, name: 'Test Sable' };
const EXIT = { kind: 'edge', destination_room: 11, col: 1, row: 9.5, how: 'walk west', trigger: '' };
const SPARK = { spell_id: 31, spell_name: 'test spark', ...RAT }, MEND = { spell_id: 32, spell_name: 'test mend', object_id: SELF, name: 'Test Rowan' };
const STORM = { spell_id: 33, spell_name: 'test storm', object_id: 0, name: '' };
const HARM = { harmful: true, area: false }, KIND = { harmful: false, area: false }, AREA = { harmful: true, area: true };

test('a move: asked, seen, accepted, doing, stalled, doing, completed', async () => {
  const w = world(), v = await w.submit('move', MOVE);
  assert.deepEqual(v, { id: v.id, agent: 't1', action: 'move', state: 'asked', done: false, code: '', distance: 12, expires_at: T0 + 180000, executed: false });
  const drawn = w.screen().orders[0];
  assert.deepEqual([drawn.title, drawn.ground, drawn.left_ms, drawn.quiet, drawn.room_resource], ['Move here', MOVE, 180000, false, RES]);
  await w.run(500); w.say('shown'); await w.run(250); w.is(v.id, 'asked');
  w.say('seen'); await w.run(250); w.is(v.id, 'seen');
  w.say('accepted'); await w.run(250); w.is(v.id, 'accepted');
  await w.run(1500, w.walk(0.75)); w.is(v.id, 'doing');
  await w.run(4500); w.is(v.id, 'doing');
  await w.run(1000); assert.equal(w.is(v.id, 'stalled').distance, 7.5);
  await w.run(1000, w.walk(0.75)); w.is(v.id, 'doing');
  await w.run(4000, w.walk(0.75)); w.is(v.id, 'doing');         // arriving is the client's fact
  w.say('near', 0.5); await w.run(250);
  assert.equal(w.is(v.id, 'completed').done, true);
  assert.equal(w.screen().orders[0].state, 'completed');
  await w.run(3250); assert.deepEqual(w.screen().orders, []);
  w.is(v.id, 'completed');
});

test('answering twice never finishes a move, attack, exit, regroup or route', async () => {
  for (const [action, target] of [['move', MOVE], ['attack', RAT], ['exit', EXIT], ['route', { destination_room: 12 }], ['regroup', SABLE]]) {
    const w = world(); w.room.objects = [rat(), friend()];
    const v = await w.submit(action, target);
    w.say('shown'); w.say('seen'); w.say('accepted'); await w.run(2000);
    w.say('done'); await w.run(2000); w.is(v.id, 'accepted');
  }
});

test('a cast or a hold is finished by saying so, 1.5 s after accepting and never before', async () => {
  for (const [action, target] of [['cast', MEND], ['hold', { col: 12, row: 20, seconds: 30 }]]) {
    const w = world(), v = await w.submit(action, target, KIND);
    w.say('done'); await w.run(2000); w.is(v.id, 'asked');         // done without accepting means nothing
    w.say('accepted'); await w.run(1500); w.is(v.id, 'accepted');
    await w.run(500); w.is(v.id, 'completed');
  }
});

test('hold: time over at the place completes; elsewhere it runs out', async () => {
  for (const [col, state, code] of [[13, 'completed', ''], [20, 'expired', 'time']]) {
    const w = world(), v = await w.submit('hold', { col: 12, row: 20, seconds: 20 });
    w.say('shown'); w.client.col = col; await w.run(19500); assert.equal(w.book.state(v.id).done, false);
    await w.run(31000); w.is(v.id, state, code);
  }
});

test('a route goes on in the rooms between: the answer counts, and so does the clock', async () => {
  const away = async w => { w.room.num = 11; w.client.room_resource = 1011; await w.run(250); };
  let w = world(), v = await w.submit('route', { destination_room: 12 });
  w.say('shown'); w.say('seen'); await w.run(250); w.is(v.id, 'seen');
  await away(w); w.is(v.id, 'seen'); w.say('accepted'); await w.run(250); w.is(v.id, 'accepted');
  w.say('near', 0.5); w.say('done'); await w.run(2000); w.is(v.id, 'accepted');       // neither is arriving
  // The same route again, clicked in this room: the answer stays, the order now belongs here.
  const again = await w.submit('route', { destination_room: 12 }, undefined, { room: 11, room_resource_id: 1011 });
  assert.equal(again.state, 'accepted'); w.is(v.id, 'replaced'); assert.equal(w.screen().orders[0].room_resource, 1011);
  w.room.num = 12; w.client.room_resource = 1012; await w.run(500); w.is(again.id, 'completed');

  w = world(); v = await w.submit('route', { destination_room: 12 }); w.say('shown'); await away(w);
  await w.run(45 * 60_000 - 1000); assert.equal(w.book.state(v.id).done, false); await w.run(2000); w.is(v.id, 'expired', 'time');
  w = world(); v = await w.submit('route', { destination_room: 12 }); await away(w); await w.run(31_000); w.is(v.id, 'failed', 'not-shown');
  w = world(); v = await w.submit('route', { destination_room: 12 }); w.say('shown'); await away(w);
  w.alone = true; await w.run(91_000); w.is(v.id, 'expired', 'time');                 // the commander is gone
});

test('what the client draws for a cast on oneself, and how long they have touched nothing', async () => {
  const w = world(), v = await w.submit('cast', MEND, KIND), o = w.screen().orders[0];
  assert.deepEqual([o.title, o.object, o.spell, o.ground], ['Cast test mend', { object_id: SELF, name: 'Test Rowan', friendly: true }, { name: 'test mend', harmful: false }, null]);
  assert.equal(v.state, 'asked'); assert.equal(w.book.people()[0].idle_s, 0);
  w.client.idle_s = 20; await w.run(250); assert.deepEqual([w.book.people()[0].idle_s, w.book.people()[0].activity], [20, 'standing']);
  w.client.writing = false; await w.run(6500); assert.equal(w.book.people()[0].idle_s, null);
});

test('declined, cancelled, and cancelled by agent', async () => {
  const w = world(), a = await w.submit('move', MOVE);
  w.say('declined'); await w.run(250); w.is(a.id, 'declined');
  const b = await w.submit('attack', RAT);
  assert.deepEqual(await w.book.cancel({ id: b.id }), { cancelled: 1 }); w.is(b.id, 'cancelled');
  assert.equal(w.screen().orders.at(-1).state, 'cancelled');
  await w.submit('move', MOVE);
  assert.deepEqual(await w.book.cancel({ agent: 't1' }), { cancelled: 1 });
  assert.deepEqual(await w.book.cancel({ agent: 't1' }), { cancelled: 0 });
  assert.deepEqual(await w.book.cancel({ id: 'nobody' }), { cancelled: 0 });
});

test('a cancel right behind a submit waits for it, by id and by agent', async () => {
  for (const by of ['id', 'agent']) {
    const w = world(); w.write(); const o = w.order('move', MOVE), asked = w.book.submit(o, {});
    const [view, gone] = await Promise.all([asked, w.book.cancel(by === 'id' ? { id: o.id } : { agent: 't1' })]);
    assert.equal(view.id, o.id); assert.deepEqual(gone, { cancelled: 1 }); w.is(o.id, 'cancelled');
    await w.run(3500); assert.equal(w.screen()?.orders.length ?? 0, 0);
  }
  const w = world(); assert.deepEqual(await w.book.cancel({ id: 'nobody' }), { cancelled: 0 });
});

test('an old click is refused, also one that waited its turn; a repeated request is still answered', async () => {
  const w = world(), old = w.order('move', MOVE); await w.run(11_000);
  await assert.rejects(w.book.submit(old, {}), { code: 'changed' }); assert.equal(w.book.state(old.id), null);
  const fine = w.order('move', MOVE); await w.run(9_000); w.write(); await w.book.submit(fine, {});
  await w.run(5_000); assert.equal((await w.book.submit(fine, {})).id, fine.id);
});

test('not shown in 30 s fails; out of time expires; each action has its own time', async () => {
  let w = world(), v = await w.submit('move', MOVE);
  await w.run(29500); w.is(v.id, 'asked'); await w.run(500); w.is(v.id, 'failed', 'not-shown');
  for (const [action, target, ms] of [['move', MOVE, 180000], ['attack', RAT, 180000], ['regroup', SABLE, 180000], ['exit', EXIT, 300000], ['route', { destination_room: 12 }, 2700000], ['cast', MEND, 60000], ['hold', { col: 12, row: 20, seconds: 45 }, 75000]]) {
    w = world(); w.room.objects.push(friend()); v = await w.submit(action, target, KIND);
    assert.equal(v.expires_at - w.now, ms, action);
  }
  w = world(); v = await w.submit('cast', MEND, KIND); w.say('shown');
  await w.run(59750); w.is(v.id, 'asked'); await w.run(250); w.is(v.id, 'expired', 'time');
});

test('the commander goes silent: at most 90 s in all, and the full time if they return', async () => {
  const w = world(), v = await w.submit('move', MOVE); w.say('shown'); w.alone = true;
  await w.run(80000); assert.ok(w.screen().orders[0].left_ms <= 12000);
  assert.equal(w.book.state(v.id).expires_at, T0 + 180000);
  await w.run(80000); w.is(v.id, 'asked');
  const u = world(), x = await u.submit('move', MOVE); u.say('shown'); u.alone = true;
  await u.run(90250); u.is(x.id, 'expired', 'time');
});

test('a near click updates: the mark slides, the answer is kept, nothing makes a sound', async () => {
  const w = world(), a = await w.submit('move', MOVE);
  w.say('shown'); w.say('accepted'); await w.run(1000);
  const b = await w.submit('move', { col: 40, row: 20 });                      // within 10 s: far is fine
  w.is(a.id, 'replaced'); w.is(b.id, 'accepted');
  let o = w.screen().orders; assert.equal(o.length, 1);
  assert.deepEqual([o[0].id, o[0].rev, o[0].quiet, o[0].ground.col], [a.id, 2, true, 40]);
  w.client.facts.push({ order_id: a.id, rev: 1, fact: 'near', distance: 1 }); await w.run(250);
  w.is(b.id, 'accepted');                                                       // arrived at the OLD square
  assert.deepEqual(await w.book.cancel({ id: a.id }), { cancelled: 0 });
  await w.run(11000);
  const c = await w.submit('move', { col: 43, row: 23 }); w.is(b.id, 'replaced'); w.is(c.id, 'accepted');
  await w.run(11000);
  const d = await w.submit('move', { col: 20, row: 20 });                      // later and far: a new order
  w.is(c.id, 'replaced'); w.is(d.id, 'asked');
  o = w.screen().orders; assert.deepEqual(o.map(x => x.state), ['replaced', 'asked']); assert.notEqual(o[1].id, a.id); assert.equal(o[1].quiet, false);
});

test('another action or another creature replaces; the same creature again changes nothing', async () => {
  const w = world(); w.room.objects.push(rat(901, 17));
  const a = await w.submit('attack', RAT); w.say('shown'); w.say('accepted'); await w.run(500);
  const b = await w.submit('attack', RAT); w.is(b.id, 'accepted'); assert.equal(w.screen().orders[0].rev, 1);
  const c = await w.submit('attack', { object_id: 901, name: 'Giant Rat' }); w.is(b.id, 'replaced'); w.is(c.id, 'asked');
  assert.equal(w.screen().orders.at(-1).quiet, true);                          // one sound in 5 s
  await w.submit('move', MOVE); w.is(c.id, 'replaced'); w.is(a.id, 'replaced');
});

test('four orders a second, and a repeated request is one order', async () => {
  const w = world(), order = w.order('move', MOVE); w.write();
  const [a, b] = await Promise.all([w.book.submit(order), w.book.submit(order)]); assert.deepEqual(a, b);
  assert.deepEqual(await w.book.submit(order), a);
  const x = world(); for (let i = 0; i < 4; i++) await x.submit('move', MOVE);
  await x.refused('rate', 'move', MOVE); x.now += 1000; await x.submit('move', MOVE);
});

test('attack: doing means targeted or close; completed means gone for 2 s in a live room', async () => {
  const w = world(), v = await w.submit('attack', RAT); w.say('shown'); await w.run(500); w.is(v.id, 'asked');
  w.client.target = { ...RAT }; await w.run(250); w.is(v.id, 'doing');
  w.client.target = null; await w.run(5000); w.is(v.id, 'stalled');
  w.client.col = 14; await w.run(250); w.is(v.id, 'doing');
  w.room.objects = []; await w.run(1000); w.room.objects = [rat()]; await w.run(1000);
  w.room.objects = []; await w.run(1750); w.is(v.id, 'doing'); await w.run(500); w.is(v.id, 'completed');
});

test('killing one of two rats side by side is not mistaken for a renumbering', async () => {
  const w = world(); w.room.objects = [rat(900, 15), rat(901, 16)];
  const v = await w.submit('attack', RAT); await w.run(500);
  w.room.objects = [rat(901, 16)]; await w.run(2500); w.is(v.id, 'completed');
});

test('contents lost: an attack lasts 15 s, a cast 3 s, and neither is ever "gone"', async () => {
  let w = world(), v = await w.submit('attack', RAT); w.say('shown'); w.room.live = false;
  await w.run(15000); w.is(v.id, 'asked'); await w.run(500); w.is(v.id, 'failed', 'contents-lost');
  w = world(); v = await w.submit('cast', SPARK, HARM); w.room.live = false;
  await w.run(3000); w.is(v.id, 'asked'); await w.run(500); w.is(v.id, 'failed', 'contents-lost');
  await w.refused('bad-target', 'attack', RAT); await w.refused('bad-target', 'cast', STORM, AREA);
  w = world(); v = await w.submit('move', MOVE); w.say('shown'); w.room.live = false; await w.run(40000); w.is(v.id, 'asked');
});

test('a save renumbers the player and the target', async () => {
  const w = world(); w.room.objects = [rat(900, 15), rat(901, 30)];
  const v = await w.submit('attack', RAT); w.say('shown'); w.say('accepted'); await w.run(500);
  w.client.player_id = 601; w.room.self = 601; w.room.objects = [rat(1000, 16), rat(1001, 30)];
  await w.run(500); w.is(v.id, 'accepted');
  assert.equal(w.screen().orders[0].object.object_id, 1000);
  // ids shuffled so that the old number now names another rat, far away
  w.client.player_id = 701; w.room.self = 701; w.room.objects = [rat(1000, 30), rat(1003, 16)];
  await w.run(250); assert.equal(w.screen().orders[0].object.object_id, 1003); w.is(v.id, 'accepted');
  // two candidates: nobody can say which
  w.client.player_id = 801; w.room.self = 801; w.room.objects = [rat(1100, 16), rat(1101, 15)];
  await w.run(250); w.is(v.id, 'failed', 'target-changed');
});

test('a save renumbers a friend and a cast on oneself', async () => {
  let w = world(); w.room.objects = [friend()];
  let v = await w.submit('regroup', SABLE); assert.equal(w.screen().orders[0].object.friendly, true);
  w.room.objects = [friend(602, 40)]; await w.run(250); assert.equal(w.screen().orders[0].object.object_id, 602);
  w.say('near'); await w.run(250); w.is(v.id, 'completed');
  w = world(); v = await w.submit('cast', MEND, KIND);
  w.client.player_id = 601; w.room.self = 601; await w.run(250);
  assert.equal(w.screen().orders[0].object.object_id, 601); w.is(v.id, 'asked');
});

test('BP_PLAYER again, a dragged window and 10 s of silence end nothing; 15 s does', async () => {
  const w = world(), v = await w.submit('move', MOVE); w.say('shown');
  await w.run(2000, w.walk(0.75)); w.is(v.id, 'doing');
  w.client.room_object = 78; await w.run(500); w.is(v.id, 'doing');            // same session, new room object
  w.client.writing = false; await w.run(10000); assert.equal(w.book.state(v.id).done, false);
  w.client.writing = true; await w.run(500); assert.equal(w.book.state(v.id).done, false);
  w.client.writing = false; await w.run(15000); assert.equal(w.book.state(v.id).done, false);
  await w.run(500); w.is(v.id, 'failed', 'client-gone');
});

test('the wrong person never gets an order, and never keeps one', async () => {
  let w = world(); w.client.pid = 5555; w.alive.add(5555); await w.refused('no-client', 'move', MOVE);   // some other client
  w = world(); w.client.account = 'fixture2'; await w.refused('no-client', 'move', MOVE);                  // reused pid, other account
  w = world(); w.client.server = '127.0.0.1:15959'; await w.refused('no-client', 'move', MOVE);
  w = world(); w.client.character = 'Test Other'; await w.refused('no-client', 'move', MOVE);
  w = world(); await w.refused('changed', 'move', MOVE, null, { fleet: 'other' });
  w = world(); await w.refused('changed', 'move', MOVE, null, { broker_pid: 778 });
  w = world(); await w.refused('changed', 'move', MOVE, null, { player_id: 999 });
  w = world(); await w.refused('changed', 'move', MOVE, null, { room_resource_id: 1009 });
  w = world(); await w.refused('changed', 'move', MOVE, null, { room: 9 });
  w = world(); w.write(); w.client.writing = false; w.now += 3250; await w.refused('no-client', 'move', MOVE);

  w = world(); let v = await w.submit('move', MOVE); w.client.session = 'feedface02'; await w.run(250); w.is(v.id, 'failed', 'client-gone');
  w = world(); v = await w.submit('move', MOVE); w.client.account = 'fixture2'; await w.run(250); w.is(v.id, 'failed', 'client-gone');
  w = world(); v = await w.submit('move', MOVE); w.alive.delete(PID); await w.run(250); w.is(v.id, 'failed', 'client-gone');
  await w.run(3500); assert.equal(w.screen(), null);
  // two clients: the claim moves to the other one, which gets nothing of the first one's
  w = world(); v = await w.submit('move', MOVE); w.alive.add(5555); w.facts.claimPid = 5555; w.client.pid = 5555;
  await w.run(250); w.is(v.id, 'failed', 'client-gone'); assert.equal(w.screen(5555), null);
  const n = await w.submit('attack', RAT); assert.deepEqual(w.screen(5555).orders.map(o => o.id), [n.id]);
});

// ---- a client on another computer: a heartbeat lease and a relayed file (m59-guide-relay.mjs)
const FAR = REMOTE_CLIENT_PID + 123_000_000_000 + 4242;
function farWorld(until = 60_000) {
  const w = world(); w.alive.clear(); w.client.pid = FAR; w.facts.claimPid = FAR; w.facts.lease = { until: T0 + until };
  w.room.live = false;                                   // nobody listens on that connection
  return w;
}

test('a lease and its relayed file are a claim: a move goes out, and is answered', async () => {
  assert.equal(REMOTE_CLIENT_PID, REMOTE_PID_BASE);
  const w = farWorld(), v = await w.submit('move', MOVE); w.is(v.id, 'asked');
  assert.equal(w.screen(FAR).orders[0].title, 'Move here');
  assert.equal(w.book.people()[0].contents, 'none'); assert.equal(w.book.people()[0].display, 'ready');
  w.client.facts.push({ order_id: v.id, rev: 1, fact: 'shown', distance: null }, { order_id: v.id, rev: 1, fact: 'near', distance: 1 });
  await w.run(250); w.is(v.id, 'completed');
  await w.refused('bad-target', 'attack', RAT);          // no live creatures on this route
});

test('a lease that runs out is a client that has gone', async () => {
  const w = farWorld(5000), v = await w.submit('move', MOVE);
  w.client.facts.push({ order_id: v.id, rev: 1, fact: 'shown', distance: null });
  await w.run(4750); w.is(v.id, 'asked');
  await w.run(250); w.is(v.id, 'failed', 'client-gone');
  await w.refused('no-client', 'move', MOVE);            // the file is still fresh; the claim is not
  w.facts.lease.until = w.now + 60_000; await w.submit('move', MOVE);
  // the broker drops the claim itself: the same answer
  w.facts = { ...w.facts, holder: 'keeper', claimPid: null, lease: undefined }; await w.run(250);
  assert.equal(w.book.state(String(3).padStart(32, '0')).code, 'client-gone');
  await w.run(3500); assert.equal(w.screen(FAR), null);
});

test('a relayed file with no lease, another lease or another identity is nobody', async () => {
  let w = farWorld(); delete w.facts.lease; await w.refused('no-client', 'move', MOVE);
  w = farWorld(); w.alive.add(FAR); delete w.facts.lease; await w.refused('no-client', 'move', MOVE);   // never judged as a process
  w = farWorld(); w.facts.claimPid = FAR + 1; await w.refused('no-client', 'move', MOVE);
  w = farWorld(); w.facts.claimPid = null; await w.refused('no-client', 'move', MOVE);                  // leased, nothing relayed yet
  w = farWorld(); w.client.account = 'fixture2'; await w.refused('no-client', 'move', MOVE);
  w = farWorld(); w.client.character = 'Test Other'; await w.refused('no-client', 'move', MOVE);
  // and a lease can not borrow a local process
  w = world(); w.facts.lease = { until: T0 + 60_000 }; await w.refused('no-client', 'move', MOVE);
});

test('control returned to the keeper ends it, and a bot is never asked', async () => {
  const w = world(), v = await w.submit('move', MOVE); w.facts.holder = 'keeper'; await w.run(250);
  w.is(v.id, 'failed', 'control-returned'); await w.refused('not-person', 'move', MOVE);
  assert.deepEqual(w.book.people(), []);
});

test('a read that misses the file while the client replaces it does not make it an old client', async () => {
  const w = world(); await w.run(500); await w.submit('move', MOVE);
  writeFileSync(join(w.dir, 'native', PID + '.tsv'), 'x'); utimesSync(join(w.dir, 'native', PID + '.tsv'), w.now / 1000, w.now / 1000);
  w.client.writing = false; rmSync(join(w.dir, 'guide', 'in', PID + '.tsv'));
  assert.equal(w.book.people()[0].display, 'ready'); const v = await w.submit('move', { col: 40, row: 40 }); assert.equal(v.state, 'asked');
});

test('an old client, a hidden display, no client, switched off', async () => {
  let w = world(); w.client.writing = false; await w.refused('no-client', 'move', MOVE);
  writeFileSync(join(w.dir, 'native', PID + '.tsv'), 'x'); utimesSync(join(w.dir, 'native', PID + '.tsv'), w.now / 1000, w.now / 1000);
  await w.refused('no-display', 'move', MOVE); assert.equal(w.book.people()[0].display, 'no-display');
  w = world(); w.client.caps = []; await w.refused('no-display', 'move', MOVE);
  w = world(); w.client.display = false; await w.refused('hidden', 'move', MOVE); assert.equal(w.book.people()[0].display, 'hidden');
  w = world(); w.alive.clear(); await w.refused('no-client', 'move', MOVE);
  w = world(); w.book.setEnabled(true, ['t2']); await w.refused('off', 'move', MOVE); assert.equal(w.book.people()[0].display, 'off');
  w = world(); const v = await w.submit('move', MOVE); w.book.setEnabled(false); await w.run(250); w.is(v.id, 'cancelled');
  assert.equal(w.screen().orders[0].state, 'cancelled');
});

test('rooms: a door taken, a third room, the wrong room, a death', async () => {
  const go = (w, num, look = num) => { w.client.room_resource = ROOMS[num][1]; w.room.num = look; w.room.objects = []; };
  let w = world(), v = await w.submit('exit', EXIT);
  let o = w.screen().orders[0]; assert.deepEqual([o.ground, o.destination], [{ col: 1, row: 9 }, { room_resource: 1011, name: 'Old Inn' }]);
  go(w, 11, 8); await w.run(1000); w.is(v.id, 'asked');                        // the watcher has not caught up
  w.room.num = 11; await w.run(250); w.is(v.id, 'completed');
  w = world(); v = await w.submit('exit', EXIT); go(w, 12); await w.run(250); w.is(v.id, 'expired', 'left-room');
  for (const [a, t, s] of [['move', MOVE], ['attack', RAT], ['cast', MEND, KIND], ['hold', { col: 12, row: 20, seconds: 30 }]]) {
    w = world(); v = await w.submit(a, t, s); go(w, 11); await w.run(250); w.is(v.id, 'expired', 'left-room');
  }
  w = world(); v = await w.submit('move', MOVE); go(w, 11, 8); await w.run(2500); w.is(v.id, 'asked'); await w.run(1000); w.is(v.id, 'expired', 'left-room');
  w = world(); v = await w.submit('route', { destination_room: 11 }); w.say('shown'); assert.equal(w.screen().orders[0].title, 'Go to Old Inn');
  go(w, 12); await w.run(30000); w.is(v.id, 'asked'); go(w, 11); await w.run(250); w.is(v.id, 'completed');
  for (const [a, t] of [['move', MOVE], ['route', { destination_room: 11 }], ['exit', EXIT]]) {
    w = world(); v = await w.submit(a, t); go(w, 1); await w.run(250); w.is(v.id, 'expired', 'died');
    w = world(); v = await w.submit(a, t); w.facts.health_pct = 0; await w.run(500); w.facts.health_pct = 90;
    await w.run(3000); go(w, 12); await w.run(250); w.is(v.id, 'expired', 'died');
  }
});

test('PvE only, at the click', async () => {
  const w = world(); w.room.objects = [rat(), friend(), rat(903, 20, 20, { name: 'Unmarked', is_player: undefined }), rat(904, 21, 20, { name: 'Shopkeeper', can: ['look'] })];
  await w.refused('bad-target', 'attack', SABLE);
  await w.refused('bad-target', 'attack', { object_id: 900, name: 'Other Rat' });
  await w.refused('bad-target', 'attack', { object_id: 999, name: 'Giant Rat' });
  await w.refused('bad-target', 'attack', { object_id: 903, name: 'Unmarked' });
  await w.refused('bad-target', 'attack', { object_id: 904, name: 'Shopkeeper' });
  await w.refused('no-safety', 'cast', SPARK); await w.refused('no-safety', 'cast', SPARK, { harmful: true });
  await w.refused('bad-target', 'cast', { ...SPARK, ...SABLE }, HARM);          // fleet characters included
  await w.refused('bad-target', 'cast', { ...SPARK, object_id: SELF, name: 'Test Rowan' }, HARM);
  await w.refused('players-near', 'cast', STORM, AREA); await w.refused('players-near', 'cast', STORM, HARM);
  await w.refused('players-near', 'cast', { ...SPARK }, AREA);
  await w.refused('bad-target', 'regroup', RAT); await w.refused('bad-target', 'move', { col: 61, row: 2 });
  await w.submit('cast', { ...MEND, ...SABLE }, KIND);                           // kindness to a friend is fine
  assert.equal(w.screen().orders[0].object.friendly, true);
});

test('PvE only, for as long as the order lives', async () => {
  let w = world(), v = await w.submit('cast', STORM, AREA); await w.run(500);
  w.room.objects = [rat(), friend()]; await w.run(250); w.is(v.id, 'failed', 'players-near');
  w = world(); v = await w.submit('attack', RAT); w.room.objects = [rat(900, 15, 20, { is_player: undefined })]; await w.run(250); w.is(v.id, 'failed', 'bad-target');
  w = world(); v = await w.submit('cast', SPARK, HARM); w.room.objects = [rat(900, 15, 20, { is_player: true })]; await w.run(250); w.is(v.id, 'failed', 'bad-target');
  w = world(); v = await w.submit('attack', RAT); w.say('invalid'); await w.run(250); w.is(v.id, 'failed', 'bad-target');
  // a look at some other room proves nothing about this one
  w = world(); v = await w.submit('attack', RAT); w.say('shown'); w.room.num = 11; w.room.objects = []; await w.run(3000); w.is(v.id, 'asked');
});

test('people: what each person is doing, in the broker\'s own words', async () => {
  const w = world(); await w.run(250);
  const [p] = w.book.people();
  assert.deepEqual(p, { agent: 't1', character: 'Test Rowan', session: 'feedface01', display: 'ready', contents: 'live', position_age_ms: 0,
    activity: 'standing', activity_target: '', health_pct: 80, idle_s: 0, order: null });
  await w.run(1000, w.walk(0.5)); assert.equal(w.book.people()[0].activity, 'moving');
  w.client.target = { object_id: 900, name: 'client text' }; await w.run(3000);
  assert.deepEqual([w.book.people()[0].activity, w.book.people()[0].activity_target], ['fighting', 'Giant Rat']);
  w.client.idle_s = 30; await w.run(250); assert.equal(w.book.people()[0].activity, 'idle');
  w.client.front = false; await w.run(250); assert.equal(w.book.people()[0].activity, 'away');
  const v = await w.submit('move', MOVE); assert.deepEqual(w.book.people()[0].order, v);
});

test('files: written on a change and every 2 s, a clean screen after, nothing at all when nobody plays', async () => {
  const w = world(); await w.run(5000); assert.equal(w.screen(), null);
  await w.submit('move', MOVE); const at = () => w.screen().at, first = at();
  await w.run(1750); assert.equal(at(), first); await w.run(250); assert.equal(at(), first + 2000);
  writeFileSync(join(w.dir, 'guide', 'in', PID + '.tsv'), 'M59GUIDEREQ\t1\tcut'); await w.book.tick();   // a broken file is only silence
  assert.equal(w.screen().orders.length, 1);
  assert.deepEqual(readdirSync(join(w.dir, 'guide', 'out')), [PID + '.tsv']);
  const idle = world(); rmSync(join(idle.dir, 'guide'), { recursive: true }); idle.facts.holder = 'keeper'; idle.client.writing = false;
  await idle.run(1000); assert.equal(existsSync(join(idle.dir, 'guide')), false);
});

test('close ends everything at once and tells the screen; nothing works before start or after close', async () => {
  const w = world(), v = await w.submit('move', MOVE), done = w.book.close();
  w.is(v.id, 'cancelled', 'closing'); await done;
  assert.deepEqual([w.screen().status, w.screen().orders[0].state], ['C&C reconnecting', 'cancelled']);
  await w.refused('off', 'move', MOVE); assert.deepEqual(w.book.people(), []);
  const text = readFileSync(join(w.dir, 'guide', 'out', PID + '.tsv'), 'utf8'); await w.run(5000);
  assert.equal(readFileSync(join(w.dir, 'guide', 'out', PID + '.tsv'), 'utf8'), text);
  w.book.start(); await w.submit('move', MOVE);                                 // a handover that was called off
  const cold = new PersonOrders({ dir: w.dir, fleet: 'fixture', facts: () => assert.fail('read before start'), pidAlive: () => true });
  cold.setEnabled(true); await cold.tick(); assert.deepEqual(cold.people(), []); assert.equal(cold.enabled, false); await cold.close();
});

test('it ticks by itself, and one failing character does not stop another', async () => {
  const w = world({ tickMs: 20, agents: () => ['broken', 't1'],
    facts: a => { if (a === 'broken') throw Error('boom'); return { ...w.facts, look: w.look() }; } });
  const v = await w.submit('move', MOVE); w.say('declined'); w.write();
  for (let i = 0; i < 100 && !w.book.state(v.id).done; i++) await new Promise(r => setTimeout(r, 20));
  w.is(v.id, 'declined'); await w.book.close();
  assert.equal(w.lines.filter(s => s.includes('boom')).length, 1);
});

test('http: the token, and only this computer\'s companion', async t => {
  const w = world(), token = 'k'.repeat(64); let local = true, orders = w.book;
  const server = createServer(async (req, res) => { if (!await servePersonOrders(req, res, { orders, local, token })) { res.writeHead(418); res.end('{}'); } });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const call = (path, body, { headers = {}, method = 'POST' } = {}) => new Promise((yes, no) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const req = request({ port: server.address().port, host: '127.0.0.1', path, method, agent: false,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers } }, res => {
      let s = ''; res.on('data', d => { s += d; }); res.on('end', () => yes([res.statusCode, JSON.parse(s)])); });
    req.on('error', no); req.end(text);
  });
  const code = async (status, word, ...args) => { const [s, b] = await call(...args); assert.deepEqual([s, b.code], [status, word]); };
  const people = '/orders/v1/people';
  assert.equal((await call('/elsewhere', {}))[0], 418);
  await code(401, 'forbidden', people, {}, { headers: { authorization: '' } });
  await code(401, 'forbidden', people, {}, { headers: { authorization: 'Bearer ' + 'j'.repeat(64) } });
  for (const h of ['origin', 'x-m59-operator', 'x-forwarded-for', 'forwarded']) await code(403, 'forbidden', people, {}, { headers: { [h]: 'x' } });
  local = false; await code(403, 'forbidden', people, {}); local = true;
  await code(405, 'bad-request', people, '', { method: 'GET' });
  await code(415, 'bad-request', people, {}, { headers: { 'content-type': 'text/plain' } });
  await code(413, 'bad-request', people, 'x'.repeat(9000)); await code(400, 'bad-request', people, 'not json'); await code(400, 'bad-request', people, '[]');
  await code(404, 'unknown', '/orders/v1/lead', {}); await code(404, 'unknown', '/orders/v1/state', { id: 'none' });
  await code(400, 'bad-request', '/orders/v1/cancel', {}); await code(400, 'bad-request', '/orders/v1/cancel', { id: 'a', agent: 't1' });
  await code(400, 'bad-request', '/orders/v1/submit', { schema: 'other', order: {} }); await code(400, 'bad-request', '/orders/v1/submit', { schema: 'm59-orders/1', order: null });

  w.write(); const order = w.order('move', MOVE);
  await code(400, 'bad-request', '/orders/v1/submit', { schema: 'm59-orders/1', order: { ...order, from: 'somebody' } });
  const [status, view] = await call('/orders/v1/submit', { schema: 'm59-orders/1', order }); assert.deepEqual([status, view.state], [200, 'asked']);
  assert.deepEqual(await call('/orders/v1/state', { id: view.id }), [200, view]);
  assert.equal((await call(people, {}))[1].people[0].order.id, view.id);
  await code(409, 'no-safety', '/orders/v1/submit', { schema: 'm59-orders/1', order: w.order('cast', SPARK) });
  assert.deepEqual(await call('/orders/v1/cancel', { agent: 't1' }), [200, { cancelled: 1 }]);
  w.book.setEnabled(false); await code(409, 'off', people, {}); orders = null; await code(409, 'off', people, {});
});
