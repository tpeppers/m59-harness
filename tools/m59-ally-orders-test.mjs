#!/usr/bin/env node
// Lasting orders for allies, against a small pretend room: bodies walk a square per step, creatures
// die after some swings, items leave the floor when taken. Offline, on a hand-wound clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkOnTo } from './m59-tactical-job.mjs';
import { AllyOrders, ORDER_KINDS, allyRoster, checkOrder, followSquare } from './m59-ally-orders.mjs';
import { callOffOwnTrip, heartbeatRow } from './m59-rts-command.mjs';
import { rtsStepSquare } from './m59-rts-safety.mjs';
import { attackRefusal, castRefusal, listenAfterCast, plain } from './m59-plain-words.mjs';

const LEASE = 'm59l_fixture_lease', PID = 77;
class World {
  constructor() {
    this.t = 1_000_000; this.calls = []; this.objects = []; this.bots = {}; this.lease = 'active'; this.pid = PID;
    this.exits = {}; this.wall = () => false; this.refuse = {}; this.fleet = [];
    this.orders = new AllyOrders({
      fleet: 'lab', server: { host: '127.0.0.1', port: 5959 },
      read: async agents => { if (this.deaf) throw new Error('timeout'); return this.read(agents); },
      everybody: async () => { this.asked = (this.asked ?? 0) + 1; if (this.deaf) throw new Error('timeout'); return this.read(Object.keys(this.bots)); },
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
    return { looks, control, health: { pid: this.pid }, agents, fleet: { fleet: [...this.fleet, ...Object.values(this.bots).filter(b => agents.includes(b.agent)).map(b => ({ agent: b.agent, character: b.name, room_num: b.room, ...(b.job ? { busy: b.job.kind } : {}), ...(b.failed ? { failed: b.failed } : {}), ...(b.did ? { last_action: b.did } : {}) }))] } };
  }
  call(tool, a) {
    this.calls.push([tool, a]);
    const b = this.bots[a.agent];
    if (tool === 'cancel_action') { if (b.job?.token === a.control_token) { b.last = { ...b.job, state: 'cancelled' }; b.job = null; } return {}; }
    if (tool === 'tactical_status') {
      const j = b.job?.token === a.control_token ? { ...b.job, state: 'running' } : b.last;
      if (j?.token !== a.control_token) throw new Error('the exact accepted job is no longer available');
      return { state: j.state, reason: j.reason };
    }
    assert.equal(a.lease_token, LEASE, 'every step carries the lease');
    if (tool === 'safety') { if (this.refuse.safety) throw new Error(this.refuse.safety); b.safety = a.on; return { safety: a.on }; }
    if (tool === 'commander_give') {
      if (a.action === 'cancel') { b.trade = null; return { cancelled: true }; }
      if (a.action === 'offer') { if (!b.pack?.[a.item]) return { held: 0, refused: 'none' }; if (b.pack[a.item] < a.amount) return { held: b.pack[a.item], refused: 'few' }; b.trade = { item: a.item, n: a.amount, to: a.to_id, at: this.t }; return { held: b.pack[a.item], sent: a.amount }; }
      if (b.trade && this.t - b.trade.at > 2000 && this.answer) { if (this.answer === 'yes') b.pack[a.item] -= b.trade.n; b.trade = null; }
      return { held: b.pack[a.item], trade: b.trade ? 'open' : null };
    }
    if (b.own && !['commander_give', 'safety'].includes(tool)) throw new Error(`RTS ${a.action ?? tool} lost work; owner is ${b.own}`);
    if (this.between?.(b)) throw new Error(`RTS ${tool} authority lost: session is in room ${b.room - 1}, not ${b.room}`);
    if (a.retarget && b.job?.kind === 'travel' && a.action === 'travel') { if (this.refuse.travel) throw new Error(this.refuse.travel); b.job.a = { ...b.job.a, target: a.target }; return { extended: true, order_id: b.job.token, started_at: b.job.at }; }
    // The rule of the bot's own process, not a copy of it.
    if (a.retarget && b.job?.kind === 'move' && tool === 'move_intent') {
      const course = { to: { col: b.job.a.col, row: b.job.a.row }, room: b.room };
      if (walkOnTo({ kind: 'move', leaseToken: LEASE, tacticalId: b.job.token, course }, { col: a.col, row: a.row, room: a.room, leaseToken: a.lease_token, me: b })) { b.job.then = { col: a.col, row: a.row }; return { extended: true, order_id: b.job.token, started_at: b.job.at }; }
    }
    if (a.retarget && ['move', 'travel'].includes(b.job?.kind)) b.job = null;
    if (b.job) throw new Error(`${a.agent} is busy: ${b.job.kind}`);
    const why = this.refuse[a.action ?? tool]; if (why) throw new Error(why);
    b.job = { token: a.control_token, kind: a.action ?? 'move', a, at: this.t };
    return { started_at: this.t };
  }
  over(b, state = 'completed', reason = null) { b.last = { ...b.job, state, reason }; b.job = null; }
  step() {      // a quarter second of the world
    this.t += 250;
    if (this.t % 1000 === 0) for (const b of Object.values(this.bots)) {
      const j = b.job; if (!j) continue;
      const go = (c, r) => { const nc = b.col + Math.sign(c - b.col), nr = b.row + Math.sign(r - b.row); if (this.wall(nc, nr) || b.stuck) return; b.col = nc; b.row = nr; };
      if (j.kind === 'move') { go(j.a.col, j.a.row); if (b.col === j.a.col && b.row === j.a.row) { if (j.then) { j.a = { ...j.a, ...j.then }; j.then = null; } else this.over(b); } }
      if (j.kind === 'travel' && this.lostWalker) { b.col = 10 + (this.t / 1000) % 3; continue; }
      if (j.kind === 'travel' && this.corridor) { b.col++; if (b.col > this.corridor) { b.room++; b.col = 1; b.throughAt = this.t; if (b.room === j.a.target.destination_room) this.over(b); } continue; }
      if (j.kind === 'travel') { j.n = (j.n ?? 0) + 1; if (j.n >= 3) { b.room = j.a.target.destination_room; b.col = 5; b.row = 5; this.over(b); } }
      if (j.kind === 'attack') {
        const o = this.objects.find(x => x.id === j.a.target.object_id);
        if (!o) this.over(b); else if (Math.max(Math.abs(o.col - b.col), Math.abs(o.row - b.row)) > 1) go(o.col, o.row); else if (--o.life <= 0) { this.objects = this.objects.filter(x => x !== o); this.over(b); }
      }
      if (j.kind === 'take') { const o = this.objects.find(x => x.id === j.a.target); if (!o) this.over(b); else if (o.col === b.col && o.row === b.row) { if (!o.nailed) this.objects = this.objects.filter(x => x !== o); this.over(b); } else go(o.col, o.row); }
      if (['cast', 'rest_here'].includes(j.kind)) { j.n = (j.n ?? 0) + 1; if (j.n > 1) this.over(b, j.kind === 'cast' && this.castEnds ? 'failed' : 'completed', this.castEnds ?? null); }
    }
  }
  async run(seconds, until = () => false) { for (let i = 0; i < seconds * 4; i++) { this.step(); if (i % 2) await this.orders.tick(); if (until()) return; } }
  give(agents, order, extra = {}) { return this.orders.submit({ id: extra.id ?? `o-${++this.n || (this.n = 1)}`, agents, order, lease_token: LEASE, broker_pid: PID, ...extra }); }
  state(a) { return this.orders.state(a); }
  sent(kind) { return this.calls.filter(([t, a]) => (a.action ?? t) === kind); }
}
const setup = () => { const w = new World(); w.bot('a', 10, 10); return w; };

test('orders are closed shapes', () => {
  for (const bad of [null, {}, { kind: 'dance' }, { kind: 'go' }, { kind: 'go', room: 1, col: 2 }, { kind: 'go', room: '1' }, { kind: 'rest', now: true }, { kind: 'safety' }, { kind: 'safety', on: 'no' },
    { kind: 'attack', target_id: 5 }, { kind: 'assist', leader: 'X', target_id: 5 }, { kind: 'follow', leader: '' }, { kind: 'follow', leader: 'a\nb' }])
    assert.throws(() => checkOrder(bad), { code: 'bad-order' });
  assert.equal(ORDER_KINDS.length, 24); assert.equal(new Set(ORDER_KINDS).size, 24);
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
  await w.run(10, () => !w.state('a').order); assert.equal(w.state('a').recent[0].detail, 'unsupported action');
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

test('attack all: those it could not reach are counted, not called none', async () => {
  const w = setup(); w.thing(1, 'rat', 12, 10); w.thing(2, 'rat', 30, 10); w.thing(3, 'rat', 32, 10); const call = w.call.bind(w);
  w.call = (tool, a) => { if (tool === 'tactical_status' && a.control_token === w.bots.a.job?.token && w.bots.a.job.kind === 'attack' && w.bots.a.job.a.target.object_id > 1) w.over(w.bots.a, 'failed', 'tactical: object_blocked'); return call(tool, a); };
  w.give(['a'], { kind: 'attack_all', name: 'rat' }); await w.run(90, () => !w.state('a').order);
  assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail, w.state('a').recent[0].count], ['done', '1 down, could not reach 2: something is standing in the way', 1]);
});

test('safety: switched under the lease while they go on with their order; done is what the server said', async () => {
  const w = setup(); w.bot('you', 30, 30); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(2);
  w.give(['a'], { kind: 'safety', on: false }); await w.run(2); const s = w.state('a');
  assert.equal(s.order.kind, 'follow'); assert.deepEqual([s.recent[0].kind, s.recent[0].state, s.recent[0].detail], ['safety', 'done', 'their safety is off']);
  assert.deepEqual([w.bots.a.safety, w.sent('safety')[0][1].lease_token], [false, LEASE]); w.refuse.safety = 'c.safety is not a function'; w.give(['a'], { kind: 'safety', on: true }); await w.run(2);
  assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['failed', 'it could not be done']);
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
    w.step = () => { const b = w.bots.a; if (b.job?.kind === 'take' && left > 0 && w.t - b.job.a.at0 > 500) { left--; over(b, 'failed', why); } else if (b.job) { b.job.a.at0 ??= w.t; b.failed = null; } step(); }; };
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

test('follow: a leader with no order here, already gone when they are told', async () => {
  const w = setup(); w.bot('b', 10, 12); w.bot('you', 12, 10, 4); w.give(['a', 'b'], { kind: 'follow', leader: 'Bot-you' });
  await w.run(20, () => w.bots.a.room === 4 && w.bots.b.room === 4); assert.deepEqual([w.bots.a.room, w.bots.b.room], [4, 4]);
  const n = w.asked; await w.run(5); assert.equal(w.asked, n, 'nobody asks while they see him');
  const v = setup(); v.give(['a'], { kind: 'follow', leader: 'Nobody' }); await v.run(9);
  assert.equal(v.state('a').order.detail, 'cannot see Nobody'); assert.ok(v.asked <= 7, `${v.asked} reads in nine seconds`);
});

test('follow: stuck says what the bot said, not only that he is out of reach', async () => {
  const w = setup(); w.bot('you', 40, 10); w.bots.a.stuck = true; w.give(['a'], { kind: 'follow', leader: 'Bot-you' });
  await w.run(60, () => { if (w.bots.a.job) w.over(w.bots.a, 'failed', 'approach did not arrive'); return w.state('a').order.state === 'stuck'; });
  assert.deepEqual([w.state('a').order.state, w.state('a').order.detail], ['stuck', 'they cannot get to it']);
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
  w.refuse.cast = 'spell not found: zap'; w.give(['a'], { kind: 'cast', room: 1, spell: 'zap' }); await w.run(3); assert.equal(w.state('a').recent[0].detail, 'they do not know that spell');
});

test('cast: when their safety stops it, the commander hears Meridian\'s own words', async () => {
  const w = setup(); w.thing(5, 'Stranger', 12, 10, { is_player: true });
  for (const [text, stopped] of [['Hey!  You almost hit Stranger!  Good thing your safety was on!', true], ['Helping an unlawful person such as Stranger will brand you as an outlaw.  Good thing your safety was on!', true], ['You heal Stranger.', false]]) {
    w.castEnds = castRefusal(text); w.give(['a'], { kind: 'cast', room: 1, spell: 'x', target_id: 5 }); await w.run(10, () => !w.state('a').order);
    const r = w.state('a').recent[0]; assert.equal(r.state, stopped ? 'failed' : 'done'); assert.equal(/safety stopped it/.test(r.detail), stopped);
  }
});

test('a journey that walks round one spot says so in half a minute, tries again, and ends', async () => {
  const w = setup(); w.lostWalker = true; w.give(['a'], { kind: 'go', room: 8 }); const start = w.t;
  await w.run(60, () => w.state('a').order?.state === 'stuck'); assert.ok(w.t - start < 40_000, `${w.t - start}`); assert.match(w.state('a').order.detail, /^getting nowhere in Room 1/);
  await w.run(400, () => !w.state('a').order); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['failed', 'they got stuck in Room 1']);
  assert.ok(w.t - start < 300_000, `${w.t - start}`); assert.equal(w.sent('travel').length, 3);
});

test('follow: off within a second of the leader, and near him while he walks', async () => {
  const w = setup(); const you = w.bot('you', 12, 10); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(3);
  you.col = 15; const at = w.t; await w.run(5, () => w.sent('move_intent').length); assert.ok(w.t - at <= 1000, `${w.t - at}`); await w.run(6);
  let most = 0; for (let i = 0; i < 25; i++) { you.col++; await w.run(1); most = Math.max(most, you.col - w.bots.a.col); }
  assert.ok(most <= 5, `${most} squares behind`); assert.equal(w.sent('cancel_action').length, 0, 'it was aimed anew, not stopped');
});

test('follow: a way that was blocked is tried again at once when he stands elsewhere', async () => {
  const w = setup(); const you = w.bot('you', 40, 10); w.wall = c => c === 20; w.give(['a'], { kind: 'follow', leader: 'Bot-you' });
  await w.run(60); assert.equal(w.state('a').order.detail, 'cannot reach you from here'); w.wall = () => false; you.col = 30; const n = w.sent('move_intent').length, at = w.t;
  await w.run(10, () => w.sent('move_intent').length > n); assert.ok(w.t - at <= 1500, `${w.t - at}`);
});

// Rooms 1, 2, 3 ... in a row, 12 squares each, everybody at one square a second. The leader does not wait.
// The gap at each door is what counts: it may not grow from room to room.
for (const lag of [0, 1500]) test(`follow: a leader who does not wait does not get away${lag ? ', though each door is heard of late' : ''}`, async () => {
  const w = setup(); w.corridor = 12; w.bots.a.col = 5; const you = w.bot('you', 8, 10); w.between = b => b.throughAt && w.t - b.throughAt < lag;
  w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(3); w.bots.a.throughAt = 0;
  const left = {}, came = {}; w.fleet = [{ character: 'Bot-you', get room_num() { return left[you.room] && w.t - left[you.room] < 1000 ? you.room - 1 : you.room; } }];
  you.job = { token: 'x', kind: 'travel', a: { target: { destination_room: 6 } } }; you.col = 10;
  for (let i = 0; i < 480; i++) { const [mine, his] = [w.bots.a.room, you.room]; await w.run(0.25); if (i % 2) await w.orders.tick(); if (you.room !== his) left[you.room] = w.t; if (w.bots.a.room !== mine) { came[w.bots.a.room] = w.t; assert.ok(w.bots.a.room > mine, 'never back through a door'); } }
  const gaps = [2, 3, 4, 5, 6].map(r => (came[r] - left[r]) / 1000); assert.ok(gaps.every(g => g <= 8), JSON.stringify(gaps));
  assert.ok(gaps.at(-1) <= gaps[0] + (lag ? 4 : 0.5), `falls behind: ${JSON.stringify(gaps)}`); assert.equal(w.state('a').order.detail, 'with you');
});

test('follow: a journey under way does not ride on to a room it may not enter; it stops and says why', async () => {
  for (const [room, refusal, words] of [[666, null, /will not follow there: it kills people/], [4, 'tactical: the destination is outside the keeper confinement', /confine|allowed|rooms/]]) {
    const w = setup(); w.corridor = 40; w.bot('you', 5, 5, 2); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(5);
    assert.equal(w.bots.a.job.kind, 'travel'); w.bots.you.room = room; if (refusal) w.refuse.travel = refusal; const before = w.calls.length;
    await w.run(4); assert.equal(w.bots.a.job, null, 'stopped'); assert.equal(w.bots.a.room, 1);
    await w.run(6); assert.equal(w.state('a').order.state, 'stuck'); assert.match(w.state('a').order.detail, words);
    const asked = w.calls.slice(before).filter(([t]) => t === 'tactical_intent').length; assert.ok(asked <= 3, `asked ${asked} times`);
  }
});
test('their own safety comes first: every order waits for it, says so, and goes on afterwards', async () => {
  for (const [order, kind, setUp] of [[{ kind: 'follow', leader: 'Bot-you' }, 'travel', w => w.bot('you', 5, 5, 4)], [{ kind: 'go', room: 4 }, 'travel', () => {}], [{ kind: 'go', room: 1, col: 30, row: 10 }, 'move', () => {}], [{ kind: 'follow', leader: 'Bot-you' }, 'move', w => w.bot('you', 30, 10)]]) {
    const w = setup(); w.corridor = 60; setUp(w); w.give(['a'], order); await w.run(2); const a = w.bots.a, what = `${order.kind} ${kind}`; assert.equal(a.job.kind, kind, what);
    a.own = 'inert:travelling to 61'; w.over(a, 'failed', `RTS move lost work; owner is ${a.own}`); const from = w.calls.length;
    await w.run(30); assert.deepEqual([w.state('a').order?.state, w.state('a').order?.detail], ['doing', 'seeing to their own safety first'], what);
    const says = new Set(); for (let i = 0; i < 12; i++) { await w.run(0.5); says.add(w.state('a').order.detail); } assert.deepEqual([...says], ['seeing to their own safety first'], 'said once, not in turns');
    const asked = w.calls.slice(from).filter(([t]) => /_intent$/.test(t)).length; assert.ok(asked >= 5 && asked <= 19, `${what}: asked ${asked} times in 36 s`);
    a.own = null; await w.run(3); assert.equal(a.job?.kind, kind, `${what} goes on`); assert.notEqual(w.state('a').order.detail, 'seeing to their own safety first');
  }
});
test('stopped again and again to rest at a wall: the order holds, leaves longer pauses, and is not without end', async () => {
  const why = 'ended by keeper:play_dead; owner is inert:walking to cover';
  for (const order of [{ kind: 'follow', leader: 'Bot-you' }, { kind: 'go', room: 4 }]) {
    const w = setup(); w.corridor = 900; w.bot('you', 5, 5, 4); w.give(['a'], order); await w.run(2); const at = [];
    for (let i = 0; i < 80; i++) { if (w.bots.a.job) { at.push(w.t); w.over(w.bots.a, 'failed', why); } await w.run(0.5); }
    assert.equal(w.state('a').order?.state, 'doing', `${order.kind}: after 40 s`); assert.ok(at.length <= 8, `called away ${at.length} times`); assert.ok(at.at(-1) - at.at(-2) >= 9000);
    for (let i = 0; i < 1300 && w.state('a').order?.state === 'doing'; i++) { if (w.bots.a.job) w.over(w.bots.a, 'failed', why); await w.run(0.5); }
    if (order.kind === 'go') assert.equal(w.state('a').recent[0].state, 'failed'); else assert.equal(w.state('a').order.state, 'stuck', 'a follower does not give up for good');
  }
});
test('taken out of a fight by its keeper: every fighting order waits at the wall, is never stuck, and fights on when it is well', async () => {
  for (const order of [{ kind: 'assist', leader: 'Bot-you', target_id: 1, target_name: 'orc' }, { kind: 'attack', target_id: 1, name: 'orc', room: 1 }, { kind: 'attack_all', name: 'orc' }]) for (const hp of [70, 20]) {
    const w = setup(), what = `${order.kind} at ${hp} %`; w.bot('you', 12, 11); w.thing(1, 'orc', 13, 10, { life: 900 }); w.give(['a'], order); await w.run(3); const a = w.bots.a; assert.equal(a.job?.kind, 'attack', what);
    a.hp = hp; w.over(a, 'failed', 'ended by keeper:play_dead; owner is inert:walking to cover'); a.own = `inert:resting at a wall (${hp}%)`;
    const seen = new Set(); for (let i = 0; i < 60; i++) { await w.run(0.5); const o = w.state('a').order; seen.add(`${o?.state} ${o?.detail}`); }
    assert.deepEqual([...seen], ['doing seeing to their own safety first', `doing resting at a wall until well (${hp} %)`], what);
    // The keeper has made no headway for a while, as at every rest: that is no call for help either.
    const world = w.read(['a']); world.fleet.fleet[0].stalled = 'resting (90s)'; assert.deepEqual(allyRoster(world, w.orders, { now: w.t }).flatMap(r => r.alerts.map(x => x.kind)), hp > 35 ? [] : ['hurt'], what);
    a.own = null; a.hp = 100; await w.run(4); assert.equal(a.job?.kind, 'attack', `${what}: goes on`); assert.equal(w.state('a').order.detail, 'attacking the orc');
  }
});
const FIGHTS = [{ kind: 'assist', leader: 'Bot-you', target_id: 1, target_name: 'orc' }, { kind: 'attack', target_id: 1, name: 'orc', room: 1 }, { kind: 'attack_all', name: 'orc' }];
const atTheWall = async order => {
  const w = setup(); w.bot('you', 12, 11); w.thing(1, 'orc', 13, 10, { life: 900 }); w.give(['a'], order); await w.run(3); const a = w.bots.a; assert.equal(a.job?.kind, 'attack');
  a.hp = 60; w.over(a, 'failed', 'ended by keeper:play_dead; owner is inert:walking to cover'); a.own = 'inert:resting at a wall (60%)'; await w.run(6); return { w, a };
};
test('at the wall out of a fight: called off it stays off, and a target that died meanwhile ends the order without another fight', async () => {
  for (const order of FIGHTS) {
    { const { w, a } = await atTheWall(order); w.give(['a'], { kind: 'stand_down' }); await w.run(2); a.own = null; a.hp = 100; await w.run(20);
      assert.equal(w.state('a').order, null, order.kind); assert.equal(a.job, null, `${order.kind}: called off`); }
    { const { w, a } = await atTheWall(order); w.objects = []; await w.run(8); const fights = w.sent('attack').length; a.own = null; a.hp = 100; w.thing(2, 'rat', 12, 10); await w.run(10);
      assert.equal(w.sent('attack').length, fights, `${order.kind}: not sent out again`);
      const { order: now, recent } = w.state('a'); if (order.kind === 'assist') assert.deepEqual([now.state, now.detail], ['doing', 'with you']); else assert.deepEqual([now, recent[0].state, recent[0].detail], [null, 'done', order.kind === 'attack' ? 'the orc is gone' : 'none left']); }
    { const { w, a } = await atTheWall(order); const kept = w.objects; w.objects = []; await w.run(2); w.objects = kept; await w.run(4); assert.equal(w.state('a').order?.state, 'doing', `${order.kind}: one empty picture is not a death`);
      a.own = null; a.hp = 100; await w.run(4); assert.equal(a.job?.kind, 'attack'); }
  }
});
test('no way to where the creature stands just now: tried again a moment later, three times in all, then said', async () => {
  const w = setup(); w.thing(1, 'orc', 13, 10, { life: 900 }); w.give(['a'], FIGHTS[1]); await w.run(3); const a = w.bots.a, no = 'tactical: no route the mover can walk through this geometry';
  w.over(a, 'failed', no); await w.run(1); assert.equal(w.state('a').order?.state, 'doing'); await w.run(3); assert.equal(a.job?.kind, 'attack', 'it goes again');
  w.over(a, 'failed', no); await w.run(4); w.over(a, 'failed', no); await w.run(2);
  assert.equal(w.state('a').order, null); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['failed', 'there is no way there on foot']);
});
test('taken out of a fight and out of the room: it goes back when it is well, and fights on', async () => {
  for (const order of FIGHTS.slice(1)) {
    const { w, a } = await atTheWall(order); a.room = 2; await w.run(8); assert.equal(w.state('a').order?.state, 'doing', order.kind);
    a.own = null; a.hp = 100; await w.run(2); assert.equal(a.job?.a.target.destination_room, 1, `${order.kind}: on its way back`); await w.run(12);
    assert.equal(a.room, 1); assert.equal(a.job?.kind, 'attack', order.kind);
  }
});
test('at 25 % nobody is sent into a fight, also when his keeper had him and lets go too early', async () => {
  for (const order of FIGHTS) {
    const { w, a } = await atTheWall(order), before = w.calls.length; a.hp = 25; await w.run(6); a.own = null; await w.run(6);
    assert.equal(w.calls.slice(before).filter(([, x]) => x.action === 'attack').length, 0, order.kind);
    // Its fight stops at 35 % by itself, a moment before its keeper takes it: the order waits. If no keeper comes it says why, and there is no fight either.
    for (const keeper of [true, false]) { const g = setup(); g.bot('you', 12, 11); g.thing(1, 'orc', 13, 10, { life: 900 }); g.give(['a'], order); await g.run(3); const b = g.bots.a, from = g.calls.length; b.hp = 25; g.over(b, 'failed', 'tactical: health is unknown or at/below 35%; returning control');
      const states = new Set(), see = async s => { for (let i = 0; i < s * 2; i++) { await g.run(0.5); states.add(g.state('a').order?.state); } }; await see(1); if (keeper) b.own = 'inert:resting at a wall (25%)'; await see(10);
      assert.equal(g.calls.slice(from).filter(([, x]) => x.action === 'attack').length, 0, order.kind); if (keeper) assert.deepEqual([...states], ['doing'], order.kind); else assert.match(order.kind === 'assist' ? 'too badly hurt' : g.state('a').recent[0].detail, /too badly hurt/); }
    const f = setup(); f.bot('you', 12, 11); f.thing(1, 'orc', 13, 10, { life: 900 }); f.bots.a.hp = 25; try { f.give(['a'], order); } catch { /* refused at once is as good */ } await f.run(5); assert.equal(f.sent('attack').length, 0, order.kind);
  }
});
test('their own safety: not waited for without end, and a lost lease is still said to be one', async () => {
  const w = setup(); w.bots.a.own = 'inert:travelling to 61'; w.give(['a'], { kind: 'go', room: 4 }); await w.run(590); assert.equal(w.state('a').order.state, 'doing');      // a rest from half health takes minutes
  await w.run(20); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['failed', 'seeing to their own safety first']);
  const l = setup(); l.bots.a.own = 'keeper'; l.give(['a'], { kind: 'go', room: 4 }); await l.run(5); assert.equal(l.state('a').order.detail, 'waiting to hear from them');      // the heartbeat will say
  l.lease = 'available'; await l.run(1); assert.equal(l.state('a').recent[0].detail, 'you no longer command them');
});
test('follow: a journey under way that is refused a new aim for the bot\'s own safety is not ended', async () => {
  const w = setup(); w.corridor = 40; w.bot('you', 5, 5, 2); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(3); const token = w.bots.a.job.token;
  w.bots.a.own = 'inert:walking to cover'; w.bots.you.room = 3; await w.run(4); assert.equal(w.bots.a.job?.token, token); assert.equal(w.sent('cancel_action').length, 0);
  w.bots.a.own = null; await w.run(4); assert.equal(w.bots.a.job.a.target.destination_room, 3);
});
test('a step that is stopped while the bot is asked how it stands trips nobody up', async () => {
  for (const [order, kind] of [[{ kind: 'go', room: 4 }, 'travel'], [{ kind: 'cast', spell: 'light', room: 1 }, 'cast']]) {
    const w = setup(); w.corridor = 40; const said = []; w.orders.log = m => said.push(String(m)); w.give(['a'], order); await w.run(1); const rec = w.orders.agents.get('a').current; assert.equal(rec.step?.what, kind);
    const call = w.call.bind(w); let cut = 0; w.call = (tool, a) => { const out = call(tool, a); if (tool === 'tactical_status' && !cut++) rec.step = null; return out; };
    await w.run(1); assert.equal(cut > 0, true); assert.doesNotMatch(JSON.stringify([w.state('a'), said]), /null \(reading|Cannot read/, kind);
  }
});
test('follow: while he walks on, their walk goes on; when he turns back it is aimed anew; either way it can be stopped', async () => {
  const w = setup(); const you = w.bot('you', 24, 10); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(1.5); const token = w.bots.a.job.token;
  for (let i = 0; i < 8; i++) { you.col += 2; await w.run(1); assert.equal(w.bots.a.job.token, token, 'one walk'); }
  assert.ok(w.sent('move_intent').length > 1, 'and it was aimed again'); assert.equal(w.orders.agents.get('a').current.step.token, token);
  you.col = 6; await w.run(5); assert.notEqual(w.bots.a.job?.token, token); assert.ok(w.bots.a.col < 19, `at ${w.bots.a.col}`);
  you.col = 40; await w.run(2); you.col = 48; await w.run(4); w.give(['a'], { kind: 'stand_down' }); await w.run(1.5); assert.equal(w.bots.a.job, null);
});
test('follow: stand down and a lost lease end a journey that has been extended, at once', async () => {
  for (const how of ['stand_down', 'lease']) {
    const w = setup(); w.corridor = 40; w.bot('you', 5, 5, 2); w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(4); const token = w.bots.a.job.token;
    w.bots.you.room = 3; await w.run(1); assert.deepEqual([w.bots.a.job.token, w.bots.a.job.a.target.destination_room], [token, 3], 'one journey, a new end');
    if (how === 'lease') w.lease = 'expired'; else w.give(['a'], { kind: 'stand_down' });
    await w.run(1.5); assert.equal(w.bots.a.job, null, how);
  }
});
test('a room that is really another one: asked quietly, then counted as a refusal', async () => {
  const w = setup(); w.bot('you', 5, 5, 2); w.between = () => true; w.give(['a'], { kind: 'follow', leader: 'Bot-you' });
  await w.run(10); assert.equal(w.orders.agents.get('a').current.tries, 0); assert.equal(w.bots.a.job, null);
  await w.run(45); assert.equal(w.state('a').order.state, 'stuck', 'not for ever');
});

test('follow: where the straight way is blocked he takes the way the leader went', async () => {
  const w = setup(); const you = w.bot('you', 12, 10); w.wall = (c, r) => c === 20 && r !== 14; w.give(['a'], { kind: 'follow', leader: 'Bot-you' }); await w.run(3);
  for (const [c, r] of [[14, 11], [16, 12], [18, 13], [19, 14], [20, 14], [21, 14], [22, 13], [24, 12], [26, 10], [28, 10], [30, 10]]) { you.col = c; you.row = r; await w.run(0.3); }
  const at = w.t; await w.run(40, () => w.bots.a.col >= 27); assert.ok(w.bots.a.col >= 27, `${w.bots.a.col},${w.bots.a.row}`); assert.ok(w.t - at < 25_000, `${w.t - at}`);
});

test('what the harness says is put into a sentence, and Meridian\'s own words are kept', () => {
  for (const [raw, said] of [['tactical: object_blocked', 'something is standing in the way'], ['movement_deviation', 'the ground there turns them back'],
    ['RTS context-intent lost work; owner is inert:travelling to 27', 'seeing to their own safety first'], ['RTS move-intent lost work; owner is combat:7', 'seeing to their own safety first'], ['RTS move-intent lost work; owner is keeper', 'you no longer command them'], ['tactical: health is unknown or at/below 35%; returning control', 'too badly hurt to go on'],
    ['ended by keeper:play_dead; owner is inert:walking to cover, only tired', 'resting, too tired to go on'],
    ['RTS journey waits; owner is inert:resting at a wall (75%)', 'resting at a wall until well (75 %)'], ['RTS journey waits; owner is inert:resting at a wall, only tired', 'resting, too tired to go on'],
    ['commander lease lost movement for t1; owner is script:x', 'you no longer command them'], ['some_new_code', 'it could not be done'], ['TypeError: x is not a function', 'it could not be done'],
    ['', 'it could not be done'], ['You are too tired to cast blink!', 'You are too tired to cast blink!'], ['the mace is too heavy', 'the mace is too heavy']]) assert.equal(plain(raw), said, raw);
  assert.match(castRefusal("Hey!  You almost hit Kermit!  Good thing your safety was on!"), /^their safety stopped it: Hey! You almost/);
  assert.equal(castRefusal("You don't have the reagents to cast ~Ibless~I!"), "You don't have the reagents to cast bless!"); assert.equal(castRefusal('Your eyes pulse briefly.'), null);
  for (const s of ['This spell risks turning you into an outlaw. You are not yet ready for conflict against other players.', 'You are not allowed to attack other players in this world.', "You can't make an antisocial cast; you don't want to attack innocents.",
    'You are not yet experienced enough to fight other players.', 'Your guardian angel tells you, "You are not ready to cast offensive spells on other players."', 'Your guardian angel tells you, "Stranger has attacked someone else too recently. Do not interfere."',
    "The incantation is on the tip of your tongue, but you can't get it off!", 'Your hands are too full to cast spells that would affect others.', 'An unseen force rips the words of the spell from your throat before you can fully utter them.']) assert.equal(castRefusal(s), s);
  assert.match(plain('no route from 27 to 101 in the graph; an illusion wall closes room 27'), /^an illusion closes/); assert.equal(plain('no route from 27 to 101 in the graph'), 'there is no way there on foot');
  assert.equal(attackRefusal("You can't attack the ~Ipoor~I cow!"), "You can't attack the poor cow!"); assert.equal(attackRefusal('You hit the rat.'), null);
});

test('a cast is listened to until the server had its say, and through a trance', async () => {
  let t = 0; const said = []; const client = { waitFor: async ({ timeoutMs, match }) => { t += timeoutMs; return { events: said.filter(e => e.at <= t && match(e)) }; } }, now = () => t;
  assert.equal(await listenAfterCast(client, 0, { now }), null); assert.ok(t >= 1200 && t < 1600);
  t = 0; said.push({ at: 900, text: 'You were unsuccessful in casting bless.' }); assert.match(await listenAfterCast(client, 0, { now }), /unsuccessful/);
  t = 0; said[0] = { at: 9000, text: 'Your concentration is broken and the enchant weapon spell fizzles.' };
  assert.match(await listenAfterCast(client, 0, { now, trance: () => t < 30_000 }), /concentration is broken/);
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
  // Led in another game: its orders are not known here, its leader is.
  const other = structuredClone(world), led = owner => { other.control.c = { lease_state: 'active', owner }; const r = allyRoster(other, w.orders)[2]; return [r.led_by, r.activity]; };
  assert.deepEqual([led('Ann'), led('cnc:t4'), led('mcs')], [['Ann', 'led by Ann'], ['C&C', 'led by C&C'], ['somebody else', 'led by somebody else']]);
  other.control.c = { lease_state: 'available', owner: null }; assert.equal(allyRoster(other, w.orders)[2].led_by, null);
  const [a, b, c] = allyRoster(world, w.orders);
  assert.deepEqual([a.driver, a.health, a.mana, a.vigor, a.at], ['bot', { value: 100, max: 100 }, { value: 5, max: 10 }, { value: 80, max: 200 }, { col: 10, row: 10 }]);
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
test('calling a bot that is saving its life: led at once, and its walk goes on', async () => {
  for (const name of ['survival_exit', 'shelter', 'underworld_escape']) {
    const c = caller([{}, { inert: { why: 'travelling to 61' }, movement: { order: { origin: { source: 'keeper', name } } } }]);
    assert.deepEqual([await callOffOwnTrip(c.io, c.opts), c.cancels()], [{ free: true, safety: true }, 0], name); }
  const c = caller([{}, { inert: { why: 'travelling to 2005' }, movement: { order: { origin: { source: 'keeper', name: 'town_trip' } } } }, {}]);
  assert.deepEqual([(await callOffOwnTrip(c.io, c.opts)).called_off, c.cancels()], [true, 1]);
});
test('an order that ends because the bot restarts says so', async () => {
  const w = setup(); w.give(['a'], { kind: 'go', room: 4 }); await w.run(1); const read = w.read.bind(w);
  w.read = names => { const out = read(names); out.control.a = { lease_state: 'available', blocked_reason: null, lead_lost: 'its keeper was restarted' }; return out; };
  await w.run(2); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['lease-ended', 'they are restarting; call them again in a moment']);
  // Before the heartbeat has told, the bot's refusals do not end the order with another reason. Nor does a short absence.
  const l = setup(); l.bots.a.own = 'keeper'; l.give(['a'], { kind: 'go', room: 4 }); await l.run(8); assert.equal(l.state('a').order.state, 'doing');
  l.bots.a.own = null; l.refuse.travel = 'ally-one: not in game (keeper-backed)'; await l.run(9); assert.equal(l.state('a').order.detail, 'waiting to hear from them');
  delete l.refuse.travel; await l.run(20, () => !l.state('a').order); assert.equal(l.state('a').recent[0].detail, 'arrived');
});
test('a moment without word from the bot is waited out, and no reason is made up', async () => {
  // One state without a room, as after a rest, was three refusals in three seconds: "it could not be done", and nothing asked for 20 s more.
  for (const why of ['RTS tactical-intent authority lost: stable room number is unavailable', 'RTS tactical-intent authority lost: live room object id is unavailable',
    'ally-one: keeper identity could not be verified; refusing write']) {
    const w = setup(); w.give(['a'], { kind: 'go', room: 4 }); w.refuse.travel = why; await w.run(5);
    assert.deepEqual([w.state('a').order?.state, w.state('a').order?.detail], ['doing', 'waiting to hear from them'], why);
    delete w.refuse.travel; await w.run(20, () => !w.state('a').order); assert.equal(w.state('a').recent[0].detail, 'arrived');
  }
  // A reason that only the harness understands is not shown as one.
  const u = setup(); u.refuse.travel = 'RTS xyzzy_code {inner}'; u.give(['a'], { kind: 'go', room: 4 }); await u.run(20, () => !u.state('a').order);
  assert.deepEqual([u.state('a').recent[0].state, u.state('a').recent[0].detail], ['failed', 'cannot get there']);
});
test('after a hand-back it says that they are no longer yours, not what they are at', async () => {
  for (const blocked_reason of ['work is held; owner is inert:walking to cover', 'keeper is already inert: travelling', 'a is busy: walk to 3']) {
    const w = setup(); w.give(['a'], { kind: 'go', room: 4 }); await w.run(1); const read = w.read.bind(w);
    w.read = names => { const out = read(names); out.control.a = { lease_state: 'blocked', blocked_reason }; return out; };
    await w.run(2); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['lease-ended', 'you no longer command them'], blocked_reason);
  }
});
test('a heartbeat that goes unanswered does not cost the leader the bot; a claim that is gone does', async () => {
  const F = ['work', 'movement'], row = { agent: 'a', character: 'Bot-a' }; let t = 0; const now = () => t;
  const beat = (renew, check = async () => {}) => heartbeatRow(row, { check, renew, faculties: F, now });
  const well = async () => ({ renewed: F }), slow = async () => { throw new Error('The operation was aborted due to timeout'); };
  assert.equal((await beat(well)).granted, true);
  for (t of [5000, 10000, 24000]) { const r = await beat(slow); assert.deepEqual([r.granted, /timeout/.test(r.waiting_for)], [true, true], `at ${t}`); }
  assert.equal((await beat(well)).waiting_for, undefined); t = 40000; assert.equal((await beat(slow)).granted, true, 'counted anew after an answer');
  t = 60001; assert.deepEqual([(await beat(slow)).granted], [false], 'not for ever');
  assert.match((await beat(async () => ({ renewed: ['work'] }))).blocked_reason, /movement is no longer owned/);
  assert.match((await beat(well, async () => { throw new Error('a person took the controls back'); })).blocked_reason, /took the controls/);
});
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
