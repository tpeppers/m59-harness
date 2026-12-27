#!/usr/bin/env node
// Lasting orders for allies, against a small pretend room: bodies walk a square per step, creatures
// die after some swings, items leave the floor when taken. Offline, on a hand-wound clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AllyOrders, ORDER_KINDS, allyRoster, checkOrder, followSquare } from './m59-ally-orders.mjs';
import { callOffOwnTrip } from './m59-rts-command.mjs';
import { rtsStepSquare } from './m59-rts-safety.mjs';

const LEASE = 'm59l_fixture_lease', PID = 77;
class World {
  constructor() {
    this.t = 1_000_000; this.calls = []; this.objects = []; this.bots = {}; this.lease = 'active'; this.pid = PID;
    this.exits = {}; this.wall = () => false; this.refuse = {}; this.fleet = [];
    this.orders = new AllyOrders({
      fleet: 'lab', server: { host: '127.0.0.1', port: 5959 },
      read: async agents => { if (this.deaf) throw new Error('timeout'); return this.read(agents); },
      call: async (tool, args) => this.call(tool, args),
      walkable: (room, c, r) => c <= 60 && r <= 60 && !this.wall(c, r),
      exits: room => ({ exits: this.exits[room] ?? [], rows: 60, cols: 60 }),
      hazard: room => room === 666 ? 'it kills people' : null,
    }, { now: () => this.t });
  }
  bot(agent, col, row, room = 1, extra = {}) {
    this.bots[agent] = { agent, id: 100 + Object.keys(this.bots).length, name: `Bot-${agent}`, col, row, room, hp: 100, job: null, ...extra };
    return this.bots[agent];
  }
  thing(id, name, col, row, extra = {}) { const o = { id, name, col, row, room: 1, is_player: false, can: ['attack'], life: 3, ...extra }; this.objects.push(o); return o; }
  read(agents) {
    const looks = {}, control = {};
    for (const a of agents) {
      const b = this.bots[a];
      control[a] = { lease_state: this.lease };
      if (!b || b.hidden) { looks[a] = { error: 'no view' }; continue; }
      looks[a] = { room: { num: b.room, name: `Room ${b.room}` }, room_wire: { room_resource_id: 9, room_security_u32: 5 },
        you: { object_id: b.id, col: b.col, row: b.row }, vitals: { health: { value: b.hp, max: 100 }, mana: { value: 5, max: 10 }, vigor: { value: 80 } },
        objects: [...this.objects, ...Object.values(this.bots).filter(x => x !== b).map(x => ({ id: x.id, name: x.name, col: x.col, row: x.row, room: x.room, is_player: true, can: [] }))]
          .filter(o => o.room === b.room).map(({ life, room, ...o }) => ({ ...o })) };
    }
    return { looks, control, health: { pid: this.pid }, agents, fleet: { fleet: [...this.fleet, ...Object.values(this.bots).map(b => ({ agent: b.agent, character: b.name, room_num: b.room, ...(b.job ? { busy: b.job.kind } : {}), ...(b.failed ? { failed: b.failed } : {}), ...(b.did ? { last_action: b.did } : {}) }))] } };
  }
  call(tool, a) {
    this.calls.push([tool, a]);
    const b = this.bots[a.agent];
    if (tool === 'wait_for_event') return { cursor: 40 + (a.since ? 1 : 0), events: a.since ? this.said ?? [] : [] };
    if (tool === 'cancel_action') { if (b.job?.token === a.control_token) { b.last = { ...b.job, state: 'cancelled' }; b.job = null; } return {}; }
    if (tool === 'tactical_status') {
      const j = b.job?.token === a.control_token ? { ...b.job, state: 'running' } : b.last;
      if (j?.token !== a.control_token) throw new Error('the exact accepted job is no longer available');
      return { state: j.state, reason: j.reason };
    }
    assert.equal(a.lease_token, LEASE, 'every step carries the lease');
    if (tool === 'commander_give') {
      if (a.action === 'cancel') { b.trade = null; return { cancelled: true }; }
      if (a.action === 'offer') { if (!b.pack?.[a.item]) return { held: 0, refused: 'none' }; if (b.pack[a.item] < a.amount) return { held: b.pack[a.item], refused: 'few' }; b.trade = { item: a.item, n: a.amount, to: a.to_id, at: this.t }; return { held: b.pack[a.item], sent: a.amount }; }
      if (b.trade && this.t - b.trade.at > 2000 && this.answer) { if (this.answer === 'yes') b.pack[a.item] -= b.trade.n; b.trade = null; }
      return { held: b.pack[a.item], trade: b.trade ? 'open' : null };
    }
    if (b.job) throw new Error(`${a.agent} is busy: ${b.job.kind}`);
    const why = this.refuse[a.action ?? tool]; if (why) throw new Error(why);
    b.job = { token: a.control_token, kind: a.action ?? 'move', a };
    return { started_at: this.t };
  }
  over(b, state = 'completed', reason = null) { b.last = { ...b.job, state, reason }; b.job = null; }
  step() {      // a quarter second of the world
    this.t += 250;
    if (this.t % 1000 === 0) for (const b of Object.values(this.bots)) {
      const j = b.job; if (!j) continue;
      const go = (c, r) => { const nc = b.col + Math.sign(c - b.col), nr = b.row + Math.sign(r - b.row); if (this.wall(nc, nr) || b.stuck) return; b.col = nc; b.row = nr; };
      if (j.kind === 'move') { go(j.a.col, j.a.row); if (b.col === j.a.col && b.row === j.a.row) this.over(b); }
      if (j.kind === 'travel') { j.n = (j.n ?? 0) + 1; if (j.n >= 3) { b.room = j.a.target.destination_room; b.col = 5; b.row = 5; this.over(b); } }
      if (j.kind === 'attack') {
        const o = this.objects.find(x => x.id === j.a.target.object_id);
        if (!o) this.over(b); else if (Math.max(Math.abs(o.col - b.col), Math.abs(o.row - b.row)) > 1) go(o.col, o.row); else if (--o.life <= 0) { this.objects = this.objects.filter(x => x !== o); this.over(b); }
      }
      if (j.kind === 'take') { const o = this.objects.find(x => x.id === j.a.target); if (!o) this.over(b); else if (o.col === b.col && o.row === b.row) { if (!o.nailed) this.objects = this.objects.filter(x => x !== o); this.over(b); } else go(o.col, o.row); }
      if (['cast', 'rest_here'].includes(j.kind)) { j.n = (j.n ?? 0) + 1; if (j.n > 1) this.over(b); }
    }
  }
  async run(seconds, until = () => false) { for (let i = 0; i < seconds * 4; i++) { this.step(); if (i % 2) await this.orders.tick(); if (until()) return; } }
  give(agents, order, extra = {}) { return this.orders.submit({ id: extra.id ?? `o-${++this.n || (this.n = 1)}`, agents, order, lease_token: LEASE, broker_pid: PID, ...extra }); }
  state(a) { return this.orders.state(a); }
  sent(kind) { return this.calls.filter(([t, a]) => (a.action ?? t) === kind); }
}
const setup = () => { const w = new World(); w.bot('a', 10, 10); return w; };

test('orders are closed shapes', () => {
  for (const bad of [null, {}, { kind: 'dance' }, { kind: 'go' }, { kind: 'go', room: 1, col: 2 }, { kind: 'go', room: '1' }, { kind: 'rest', now: true },
    { kind: 'attack', target_id: 5 }, { kind: 'assist', leader: 'X', target_id: 5 }, { kind: 'follow', leader: '' }, { kind: 'follow', leader: 'a\nb' }])
    assert.throws(() => checkOrder(bad), { code: 'bad-order' });
  assert.equal(ORDER_KINDS.length, 12);
  const w = setup();
  for (const extra of [{ agents: ['a', 'a'] }, { agents: ['../x'] }, { mode: 'soon' }, { lease_token: '' }, { broker_pid: 0 }])
    assert.throws(() => w.orders.submit({ id: 'x', agents: ['a'], order: { kind: 'rest' }, lease_token: LEASE, broker_pid: PID, ...extra }), { code: 'bad-order' });
});

test('go: walks to the square, then says arrived; no lease in what a client sees', async () => {
  const w = setup(); w.give(['a'], { kind: 'go', room: 1, col: 20, row: 14 });
  await w.run(2); assert.equal(w.state('a').order.state, 'doing');
  await w.run(20, () => !w.state('a').order);
  assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['done', 'arrived']);
  assert.ok(!JSON.stringify(w.state('a')).includes(LEASE));
});

test('go: something in the way is tried three times, then failed with a reason', async () => {
  const w = setup(); w.bots.a.stuck = true; w.give(['a'], { kind: 'go', room: 1, col: 20, row: 14 });
  await w.run(60, () => !w.state('a').order);
  assert.equal(w.state('a').recent[0].state, 'failed'); assert.match(w.state('a').recent[0].detail, /in the way/);
  assert.equal(w.sent('move_intent').length, 3);
});

test('go to another room: one leased journey, then the square; never into a room that kills', async () => {
  const w = setup(); w.give(['a'], { kind: 'go', room: 8, col: 9, row: 9 });
  await w.run(30, () => !w.state('a').order);
  assert.equal(w.state('a').recent[0].detail, 'arrived'); assert.equal(w.bots.a.room, 8);
  const [, trip] = w.sent('travel')[0];
  assert.deepEqual(trip.target, { destination_room: 8 }); assert.equal(trip.binding.fleet, 'lab'); assert.equal(trip.order_id, trip.control_token);
  w.give(['a'], { kind: 'go', room: 666 }); await w.run(2);
  assert.match(w.state('a').recent[0].detail, /will not go there: it kills people/); assert.equal(w.sent('travel').length, 1);
});

test('go to another room on a harness that cannot: fails with its words', async () => {
  const w = setup(); w.refuse.travel = 'tactical: unsupported action'; w.give(['a'], { kind: 'go', room: 8 });
  await w.run(10, () => !w.state('a').order); assert.match(w.state('a').recent[0].detail, /unsupported action/);
});

test('attack: only that creature, and gone is done', async () => {
  const w = setup(); w.thing(1, 'rat', 12, 10); w.thing(2, 'rat', 14, 10);
  w.give(['a'], { kind: 'attack', room: 1, target_id: 2, name: 'rat' });
  await w.run(30, () => !w.state('a').order);
  assert.equal(w.state('a').recent[0].state, 'done'); assert.deepEqual(w.objects.map(o => o.id), [1]);
});

test('attack: a player is never a target, not even one that says it can be attacked', async () => {
  const w = setup(); w.thing(5, 'Stranger', 12, 10, { is_player: true }); w.thing(6, 'Ghost', 12, 11, { is_player: undefined });
  for (const [id, name] of [[5, 'Stranger'], [6, 'Ghost']]) {
    w.give(['a'], { kind: 'attack', room: 1, target_id: id, name }); await w.run(2);
    assert.equal(w.state('a').recent[0].state, 'failed');
  }
  w.give(['a'], { kind: 'attack_all', name: 'Stranger' }); await w.run(8);
  w.give(['a'], { kind: 'assist', leader: 'Nobody', target_id: 5, target_name: 'Stranger' }); await w.run(3);
  assert.equal(w.sent('attack').length, 0);
});

test('attack all: every one of that name in turn, nothing else, then done with the count', async () => {
  const w = setup(); w.thing(1, 'giant rat', 12, 10); w.thing(2, 'Giant Rat', 20, 10); w.thing(3, 'orc', 11, 10);
  w.give(['a'], { kind: 'attack_all', name: 'giant rat' });
  await w.run(80, () => !w.state('a').order);
  const r = w.state('a').recent[0]; assert.deepEqual([r.state, r.count], ['done', 2]); assert.deepEqual(w.objects.map(o => o.id), [3]);
  w.give(['a'], { kind: 'attack_all', name: 'dragon' }); await w.run(8);
  assert.match(w.state('a').recent[0].detail, /no dragon here/);
});

test('attack all: badly hurt stops it', async () => {
  const w = setup(); w.thing(1, 'rat', 12, 10); w.bots.a.hp = 30; w.give(['a'], { kind: 'attack_all', name: 'rat' });
  await w.run(6); assert.match(w.state('a').recent[0].detail, /badly hurt/); assert.equal(w.sent('attack').length, 0);
});

test('take all: two bots share the floor, and a stuck item is given up', async () => {
  const w = setup(); w.bot('b', 30, 10);
  for (const [id, c] of [[1, 12], [2, 14], [3, 28], [4, 26]]) w.thing(id, 'herb', c, 10, { can: ['get'] });
  w.thing(9, 'herb', 20, 12, { can: ['get'], nailed: true }); w.thing(10, 'mace', 20, 13, { can: ['get'] });
  w.give(['a', 'b'], { kind: 'take_all', name: 'herb' });
  await w.run(200, () => !w.state('a').order && !w.state('b').order);
  assert.deepEqual(w.objects.map(o => o.id), [9, 10]);
  assert.equal(w.state('a').recent[0].count + w.state('b').recent[0].count, 4);
});

test('take all: a bot whose mates got everything is done, not failed', async () => {
  const w = setup(); w.bot('b', 40, 10); w.thing(1, 'herb', 11, 10, { can: ['get'] });
  w.give(['a', 'b'], { kind: 'take_all', name: 'herb' });
  await w.run(60, () => !w.state('a').order && !w.state('b').order);
  const ends = ['a', 'b'].map(x => w.state(x).recent[0]); assert.deepEqual(ends.map(x => x.state), ['done', 'done'], JSON.stringify(ends));
  assert.ok(ends.some(x => x.detail === 'the others got them all'));
});

test('take: a walk turned back once is tried again, and a hopeless one ends with its reason', async () => {
  const w = setup(); w.thing(1, 'mace', 14, 10, { can: ['get'] });
  // What the keeper's row says when its pick-up job ends empty-handed.
  const turnBack = (times, why) => { const over = w.over.bind(w), step = w.step.bind(w); let left = times;
    w.step = () => { const b = w.bots.a; if (b.job?.kind === 'take' && left > 0 && w.t - b.job.a.at0 > 500) { left--; const id = b.job.a.target; over(b); b.failed = why; b.did = `take ${id} in room ${b.room}`; } else if (b.job) { b.job.a.at0 ??= w.t; b.failed = null; } step(); }; };
  turnBack(1, 'movement_deviation'); w.give(['a'], { kind: 'take', room: w.bots.a.room, target_id: 1 });
  await w.run(40, () => !w.state('a').order);
  assert.equal(w.state('a').recent[0].state, 'done', w.state('a').recent[0].detail); assert.equal(w.sent('take').length, 2);
  w.thing(2, 'mace', 18, 10, { can: ['get'] }); turnBack(9, 'the mace is too heavy'); w.give(['a'], { kind: 'take', room: w.bots.a.room, target_id: 2 });
  await w.run(60, () => !w.state('a').order);
  assert.equal(w.state('a').recent[0].state, 'failed'); assert.match(w.state('a').recent[0].detail, /too heavy/); assert.equal(w.sent('take').length, 5);
});

test('follow: comes, keeps up, stands apart, and never on the leader', async () => {
  const w = setup(); w.bot('b', 11, 12); const you = w.bot('you', 30, 30);
  w.give(['a', 'b'], { kind: 'follow', leader: 'Bot-you' });
  await w.run(40); assert.equal(w.state('a').order.detail, 'with you');
  you.col = 50; await w.run(40);
  const { a, b } = w.bots;
  for (const x of [a, b]) assert.ok(Math.max(Math.abs(x.col - 50), Math.abs(x.row - 30)) <= 3);
  assert.notDeepEqual([a.col, a.row], [b.col, b.row]);
});

test('follow: called one by one they still stand apart', async () => {
  const w = setup(); w.bot('b', 10, 11); w.bot('c', 9, 10); w.bot('you', 40, 40);
  for (const a of ['a', 'b', 'c']) w.give([a], { kind: 'follow', leader: 'Bot-you' });
  await w.run(60); assert.equal(new Set(['a', 'b', 'c'].map(a => `${w.bots[a].col},${w.bots[a].row}`)).size, 3);
});

test('follow: standing still sends nothing', async () => {
  const w = setup(); w.bot('you', 11, 11); w.give(['a'], { kind: 'follow', leader: 'Bot-you' });
  await w.run(20); assert.equal(w.sent('move_intent').length, 0);
});

test('follow through a door: an ally\'s room is known, a stranger took the nearest door', async () => {
  const w = setup(); const you = w.bot('you', 12, 10); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(2);
  you.room = 4; await w.run(20, () => w.bots.a.room === 4); assert.equal(w.bots.a.room, 4);
  const v = setup(); const p = v.thing(50, 'Person', 12, 10, { is_player: true, can: [] });
  v.exits[1] = [{ to: 7, row: 10, col: 14 }, { to: 9, row: 50, col: 50 }];
  v.give(['a'], { kind: 'follow', leader: 'Person' }); await v.run(2);
  v.objects = v.objects.filter(o => o !== p); await v.run(20, () => v.bots.a.room === 7); assert.equal(v.bots.a.room, 7);
  const u = setup(); const q = u.thing(50, 'Person', 30, 30, { is_player: true, can: [] }); u.exits[1] = [{ to: 9, row: 50, col: 50 }];
  u.give(['a'], { kind: 'follow', leader: 'Person' }); await u.run(40); u.objects = u.objects.filter(o => o !== q); await u.run(10);
  assert.equal(u.bots.a.room, 1); assert.deepEqual([u.state('a').order.state, u.state('a').order.detail], ['stuck', 'lost sight of you']);
});

test('assist: follows, fights what you name, and comes back', async () => {
  const w = setup(); w.bot('you', 11, 11); w.thing(1, 'orc', 20, 11); w.thing(2, 'orc', 22, 11);
  w.give(['a'], { kind: 'assist', leader: 'Bot-you' }); await w.run(3); assert.equal(w.sent('attack').length, 0);
  assert.deepEqual(w.orders.focus({ lease_token: LEASE, target: { id: 2, name: 'orc' } }), { assisting: 1 });
  await w.run(60, () => w.objects.length === 1); assert.deepEqual(w.objects.map(o => o.id), [1]);
  await w.run(40); assert.equal(w.state('a').order.detail, 'with you');
  assert.equal(w.orders.focus({ lease_token: 'somebody-else', target: null }).assisting, 0);
});

test('assist: one bot finishing its target leaves the others\' orders alone', async () => {
  const w = setup(); w.bot('b', 40, 40); w.bot('you', 11, 11); w.thing(1, 'orc', 12, 11, { life: 1 });
  w.give(['a', 'b'], { kind: 'assist', leader: 'Bot-you', target_id: 1, target_name: 'orc' });
  assert.notEqual(w.orders.agents.get('a').current.order, w.orders.agents.get('b').current.order);
});

test('bring: comes through the door, offers exactly that, and done is when it left the pack', async () => {
  const w = setup(); w.bot('you', 30, 30, 3); w.bots.a.pack = { herb: 9 }; w.answer = 'yes';
  w.orders.io.progress = (here, name, to, crossed) => ({ here, here_name: name, to, left: here === to ? 0 : 1, crossed });
  w.give(['a'], { kind: 'bring', item: 'herb', amount: 4, leader: 'Bot-you' });
  await w.run(1); assert.match(w.state('a').order.detail, /1 room to go/); assert.equal(w.state('a').order.progress.to, 3);
  await w.run(120, () => !w.state('a').order);
  const r = w.state('a').recent[0]; assert.deepEqual([r.state, r.detail, r.name, r.amount, r.progress], ['done', 'you have it', 'herb', 4, undefined]);
  assert.equal(w.bots.a.pack.herb, 5); const offers = w.sent('offer'); assert.equal(offers.length, 1); assert.equal(offers[0][1].to_id, w.bots.you.id);
});

test('bring: not taken, not enough, and called off each end honestly', async () => {
  const w = setup(); w.bot('you', 11, 11); w.bots.a.pack = { herb: 2 }; w.answer = 'no';
  w.give(['a'], { kind: 'bring', item: 'herb', leader: 'Bot-you' }); await w.run(30, () => !w.state('a').order);
  assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['failed', 'you did not take it']);
  w.give(['a'], { kind: 'bring', item: 'herb', amount: 5, leader: 'Bot-you' }); await w.run(5, () => !w.state('a').order); assert.match(w.state('a').recent[0].detail, /only 2 herb/);
  w.give(['a'], { kind: 'bring', item: 'gem', leader: 'Bot-you' }); await w.run(5, () => !w.state('a').order); assert.match(w.state('a').recent[0].detail, /no longer has gem/);
  w.answer = null; w.give(['a'], { kind: 'bring', item: 'herb', leader: 'Bot-you' }); await w.run(3); assert.ok(w.bots.a.trade);
  w.give(['a'], { kind: 'stand_down' }); await w.run(3); assert.equal(w.bots.a.trade, null); assert.equal(w.bots.a.pack.herb, 2);
});

test('hold: goes back when pushed off the spot', async () => {
  const w = setup(); w.give(['a'], { kind: 'hold' }); await w.run(2); assert.equal(w.state('a').order.detail, 'holding here');
  w.bots.a.col = 15; await w.run(15); assert.ok(Math.abs(w.bots.a.col - 10) <= 1);
});

test('stand down: stops the running step first, clears the queue, and ends everything', async () => {
  const w = setup(); w.give(['a'], { kind: 'go', room: 1, col: 50, row: 50 }, { id: 'one' }); w.give(['a'], { kind: 'rest' }, { id: 'two', mode: 'queue' });
  await w.run(3); assert.equal(w.state('a').queued.length, 1);
  const token = w.sent('move_intent')[0][1].control_token;
  w.give(['a'], { kind: 'stand_down' }, { id: 'stop' }); await w.run(4);
  assert.equal(w.sent('cancel_action')[0][1].control_token, token); assert.equal(w.bots.a.job, null);
  const s = w.state('a'); assert.equal(s.order, null); assert.equal(s.queued.length, 0);
  assert.deepEqual(s.recent.map(r => [r.order_id, r.state]), [['stop', 'done'], ['one', 'cancelled'], ['two', 'cancelled']]);
});

test('a new order replaces the old one, and waits for its last step to stop', async () => {
  const w = setup(); w.thing(1, 'orc', 40, 10); w.give(['a'], { kind: 'go', room: 1, col: 10, row: 50 }); await w.run(3);
  w.give(['a'], { kind: 'attack', room: 1, target_id: 1, name: 'orc' }); await w.run(60, () => !w.objects.length);
  assert.equal(w.objects.length, 0); assert.equal(w.state('a').recent.at(-1).state, 'replaced');
  const order = w.calls.map(([t, a]) => a.action ?? t).filter(k => k !== 'tactical_status'); assert.ok(order.indexOf('cancel_action') < order.indexOf('attack'));
});

test('queue: runs in order, and a failed one stops the rest', async () => {
  const w = setup(); w.give(['a'], { kind: 'go', room: 1, col: 12, row: 10 }); w.give(['a'], { kind: 'attack', room: 1, target_id: 99, name: 'orc' }, { mode: 'queue' });
  w.give(['a'], { kind: 'rest' }, { mode: 'queue' }); await w.run(20, () => !w.state('a').order);
  assert.deepEqual(w.state('a').recent.map(r => r.state), ['cancelled', 'failed', 'done']);
  for (let i = 0; i < 9; i++) w.give(['a'], { kind: 'rest' }, { mode: 'queue' });
  assert.throws(() => w.give(['a'], { kind: 'rest' }, { mode: 'queue' }), { code: 'queue-full' });
});

test('the lease ends: so does the order, and nothing more is sent', async () => {
  const w = setup(); w.bot('you', 40, 40); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(3);
  w.lease = 'available'; const n = w.calls.length; await w.run(5);
  assert.equal(w.state('a').recent[0].state, 'lease-ended'); assert.equal(w.calls.slice(n).filter(([t]) => t !== 'cancel_action').length, 0);
  const v = setup(); v.give(['a'], { kind: 'rest' }); v.pid = 78; await v.run(1); assert.match(v.state('a').recent[0].detail, /restarted/);
});

test('a harness that does not answer: stuck, then on again', async () => {
  const w = setup(); w.give(['a'], { kind: 'go', room: 1, col: 30, row: 10 }); await w.run(2); w.deaf = true; await w.run(3);
  assert.deepEqual([w.state('a').order.state, w.state('a').order.detail], ['stuck', 'no word from the harness']);
  w.deaf = false; await w.run(40, () => !w.state('a').order); assert.equal(w.state('a').recent[0].state, 'done');
});

test('busy with somebody else\'s job: waits, then says so', async () => {
  const w = setup(); w.bots.a.job = { token: 'keeper', kind: 'errand', a: {} }; w.give(['a'], { kind: 'go', room: 1, col: 20, row: 10 });
  await w.run(5); assert.equal(w.state('a').order.detail, 'finishing what they were doing');
  w.bots.a.job = null; await w.run(30, () => !w.state('a').order); assert.equal(w.state('a').recent[0].state, 'done');
});

test('cast: a player may be the target (their safety decides, on the server); a refusal is shown', async () => {
  const w = setup(); w.thing(5, 'Stranger', 12, 10, { is_player: true }); w.give(['a'], { kind: 'cast', room: 1, spell: 'minor heal', target_id: 5 });
  await w.run(10, () => !w.state('a').order); assert.equal(w.state('a').recent[0].state, 'done'); assert.equal(w.sent('cast')[0][1].target, 5);
  w.refuse.cast = 'spell not found: zap'; w.give(['a'], { kind: 'cast', room: 1, spell: 'zap' }); await w.run(3); assert.match(w.state('a').recent[0].detail, /spell not found/);
});

test('cast: when their safety stops it, the commander hears Meridian\'s own words', async () => {
  const w = setup(); w.thing(5, 'Stranger', 12, 10, { is_player: true });
  for (const [text, stopped] of [['Hey!  You almost hit Stranger!  Good thing your safety was on!', true], ['Helping an unlawful person such as Stranger will brand you as an outlaw.  Good thing your safety was on!', true], ['You heal Stranger.', false]]) {
    w.said = [{ kind: 'message', text }]; w.give(['a'], { kind: 'cast', room: 1, spell: 'x', target_id: 5 }); await w.run(10, () => !w.state('a').order);
    const r = w.state('a').recent[0]; assert.equal(r.state, stopped ? 'failed' : 'done'); assert.equal(/safety stopped it/.test(r.detail), stopped);
  }
});

test('rest: sits once and stays', async () => { const w = setup(); w.give(['a'], { kind: 'rest' }); await w.run(20); assert.equal(w.state('a').order.detail, 'resting'); assert.equal(w.sent('rest_here').length, 1); });

test('a follower\'s place: walkable, beside, never on the leader', () => {
  const p = followSquare({ col: 1, row: 1 }, 3, { col: 9, row: 9 }, () => true); assert.ok(p.col >= 1 && p.row >= 1 && !(p.col === 1 && p.row === 1));
  assert.equal(followSquare({ col: 5, row: 5 }, 0, { col: 9, row: 9 }, () => false), null);
});

test('roster: who, where, how, and what is wrong', async () => {
  const w = setup(); w.bot('b', 5, 5, 1, { hp: 20 }); w.bot('c', 5, 5, 1, { hidden: true }); w.bots.a.stuck = true;
  w.give(['a'], { kind: 'hold', room: 1, col: 40, row: 40 }); await w.run(60, () => w.state('a').order.state === 'stuck');
  const world = w.read(['a', 'b', 'c']); world.control.b.blocked_reason = 'agent is being played by a local Meridian client';
  const [a, b, c] = allyRoster(world, w.orders);
  assert.deepEqual([a.driver, a.health, a.mana, a.vigor, a.at], ['bot', { value: 100, max: 100 }, { value: 5, max: 10 }, { value: 80, max: null }, { col: 10, row: 10 }]);
  assert.deepEqual([a.alerts[0].kind, b.driver, b.alerts[0].kind, c.driver, c.alerts[0].kind], ['stuck', 'person', 'hurt', 'offline', 'lost']);
  assert.ok(!JSON.stringify([a, b, c]).includes(LEASE));
});

test('take all: an item just picked up is not counted again by a bot that sees the floor late', async () => {
  const w = setup(); w.bot('b', 30, 10);
  for (const [id, c] of [[1, 12], [2, 20], [3, 28]]) w.thing(id, 'mace', c, 10, { can: ['get'] });
  const real = w.orders.io.read; let old = null;    // b is shown the floor one reading late
  w.orders.io.read = async a => { const now = structuredClone(await real(a)), was = old; old = structuredClone(now);
    if (was?.looks.b && now.looks.b) now.looks.b.objects = was.looks.b.objects; return now; };
  w.give(['a', 'b'], { kind: 'take_all', name: 'mace' });
  await w.run(200, () => !w.state('a').order && !w.state('b').order);
  assert.equal(w.state('a').recent[0].count + (w.state('b').recent[0]?.count ?? 0), 3, JSON.stringify([w.state('a'), w.state('b')]));
});

const caller = states => { let i = 0, cancels = 0; const at = () => states[Math.min(i, states.length - 1)]; let t = 0;
  return { io: { refresh: async () => { i++; }, state: at, inert: () => at().inert ?? null, cancel: async () => { cancels++; return { cancelled: true }; } },
    opts: { now: () => t, sleep: async ms => { t += ms; } }, cancels: () => cancels }; };
const trip = source => ({ inert: { why: 'travelling to 2005' }, movement: { order: { origin: { source } } } });
test('calling a bot off its own trip: its own ends, anybody else\'s does not', async () => {
  let c = caller([{}, trip('keeper'), { inert: { why: 'travelling to 2005' } }, {}]);
  assert.deepEqual([await callOffOwnTrip(c.io, c.opts), c.cancels()], [{ free: true, called_off: true }, 1]);
  c = caller([{}, {}]); assert.deepEqual([await callOffOwnTrip(c.io, c.opts), c.cancels()], [{ free: true, called_off: false }, 0]);
  for (const s of [trip('fleetscript'), trip('operator'), trip('unattributed'), { ...trip('keeper'), hold: { why: 'trading' } }, { inert: { why: 'an errand' } }, { job: { busy: 'move' } }]) {
    c = caller([s]); assert.equal((await callOffOwnTrip(c.io, c.opts)).free, false, JSON.stringify(s)); assert.equal(c.cancels(), 0); }
  c = caller([{}, { job: { busy: 'move' } }, { job: { busy: 'move' } }, {}]);   // the last commander's step, dying
  assert.deepEqual([await callOffOwnTrip(c.io, c.opts), c.cancels()], [{ free: true, called_off: false }, 0]);
  c = caller([trip('keeper')]); assert.match((await callOffOwnTrip(c.io, c.opts)).why, /did not end in time/);
});

test('the square a step lands in: named, or worked out from fine x/y; never guessed', () => {
  assert.deepEqual(rtsStepSquare({ col: 18, row: 14 }), { col: 18, row: 14 });
  assert.deepEqual(rtsStepSquare({ x: 1412, y: 1468 }), { col: 22, row: 22 });
  for (const bad of [null, {}, { col: 1.5, row: 2 }, { col: 3, x: 64, y: 64 }, { x: 64 }, { x: NaN, y: 1 }]) assert.equal(rtsStepSquare(bad), null, JSON.stringify(bad));
});

test('go: circling near the spot ends, and close by counts', async () => {
  for (const [far, state, detail] of [[2, 'done', /as close as/], [9, 'failed', /in the way|turns them back/]]) {
    const w = setup(); w.bots.a.stuck = true; let n = 0;
    const real = w.orders.io.read; w.orders.io.read = async a => { n++; w.bots.a.col = 20 - far - (n % 2); w.bots.a.row = 14; return real(a); };   // always moving, never nearer
    w.give(['a'], { kind: 'go', room: 1, col: 20, row: 14 }); await w.run(80, () => !w.state('a').order);
    assert.equal(w.state('a').recent[0]?.state, state, JSON.stringify(w.state('a'))); assert.match(w.state('a').recent[0].detail, detail);
  }
});
