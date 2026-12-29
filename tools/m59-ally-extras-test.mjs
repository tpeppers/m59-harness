#!/usr/bin/env node
// The second lot of lasting orders (retreat, support, equip, use, eat, errand, receive, formation, stance, say, rest until
// recovered), `pick`, alerts and talk, in a small pretend world on a hand-wound clock. Offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AllyOrders, allyRoster, checkOrder } from './m59-ally-orders.mjs';
import { formationSquare, headingOf, idealPlace } from './m59-ally-formation.mjs';
import { createAlerts } from './m59-ally-alerts.mjs';
import { addressed, heardOrder } from './m59-ally-talk.mjs';
import { actProblem, allyKeeperAct, asCommander, commanderAct, commanderArgs } from './m59-ally-act.mjs';
import { noteOrderedGear, orderedOff, weaponsAsOrdered } from './m59-ally-gear.mjs';
import { readFileSync } from 'node:fs';
import { RoomSceneStore } from './m59-rts-scene.mjs';
import { equipBest } from './m59-skills.mjs';
import { safeRoomFrom } from './m59-ally-kinds.mjs';
import { canPay, createMarket, priceAt, tooPoor } from './m59-ally-errand.mjs';

const PID = 77, INN = 9, SHOP = 7, BANK = 8, apart = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
class World {
  constructor() {
    this.t = 1_000_000; this.calls = []; this.objects = []; this.bots = {}; this.lost = new Set(); this.refuse = {}; this.wall = () => false; this.chat = {}; this.n = 0; this.people = [];
    this.price = 10; this.orders = new AllyOrders({
      fleet: 'lab', server: { host: '127.0.0.1', port: 5959 },
      read: async agents => this.read(agents), everybody: async () => this.read(Object.keys(this.bots)),
      call: async (tool, args) => this.call(tool, args), walkable: (room, c, r) => c <= 60 && r <= 60 && !this.wall(c, r), exits: () => null,
      hazard: room => room === 666 ? 'it kills people' : null, roomName: r => ({ 1: 'Tos', 7: 'Shop', 8: 'Bank', 9: 'Inn' })[r] ?? null,
      safe: r => [INN, SHOP, BANK].includes(r), havens: () => [INN, SHOP], shelter: () => [{ col: 12, row: 10 }], monster: name => !/^[A-Z]/.test(name),
      hears: async (agent, since) => { const all = this.chat[agent] ?? []; return { seq: all.length, messages: since === null ? [] : all.slice(since) }; },
      market: { sellers: want => want === 'elderberry' ? [{ merchant: 'Frisconar', cls: 'TosApothecary', room: SHOP, room_name: 'Shop', price: this.price, exact: true, hops: 1 }] : [],
        buyers: names => names.includes('mace') ? [{ merchant: 'Frisconar', cls: 'x', room: SHOP, room_name: 'Shop', hops: 1, takes: ['mace'] }] : [],
        banks: () => [{ merchant: 'Skivlat', cls: 'bank', room: BANK, room_name: 'Bank', hops: 2 }] },
    }, { now: () => this.t });
    this.thing(70, 'Frisconar', 5, 8, { room: SHOP, can: ['buy', 'attack'] }); this.thing(80, 'Skivlat', 5, 8, { room: BANK, can: ['buy'] });
  }
  bot(agent, col, row, extra = {}) { return this.bots[agent] = { agent, id: 100 + Object.keys(this.bots).length, name: `Bot-${agent}`, col, row, room: 1, hp: 100, mana: 50, job: null, pack: {}, worn: new Set(), spells: [], purse: 0, ...extra }; }
  thing(id, name, col, row, extra = {}) { const o = { id, name, col, row, room: 1, is_player: false, can: ['attack'], life: 3, ...extra }; this.objects.push(o); return o; }
  leader(col, row, extra = {}) { return this.anna = this.thing(50, 'Anna', col, row, { is_player: true, can: ['attack'], ...extra }); }
  rows(b) { return Object.entries(b.pack).map(([name, amount], i) => ({ id: b.id * 100 + i, name, amount, equipped: b.worn.has(name), role: /bread|apple/.test(name) ? 'food' : /mace|sword/.test(name) ? 'weapon' : 'other' })); }
  read(agents) {
    const looks = {}, control = {}, inventory = {}, spells = {}, commerce = {};
    for (const a of agents) {
      const b = this.bots[a]; control[a] = { lease_state: this.lost.has(a) ? 'available' : 'active', owner: this.owner ?? 'Anna' };
      inventory[a] = this.rows(b); spells[a] = b.spells.map((name, id) => ({ id, name, targets: 1 })); commerce[a] = { purse: { amount: b.purse } };
      looks[a] = { room: { num: b.room, name: this.orders.io.roomName(b.room) }, room_wire: { room_resource_id: 9, room_security_u32: 5 }, you: { object_id: b.id, col: b.col, row: b.row },
        vitals: { health: { value: b.hp, max: 100 }, mana: { value: b.mana, max: 50 }, vigor: { value: 80 } },
        objects: [...this.objects, ...Object.values(this.bots).filter(x => x !== b).map(x => ({ id: x.id, name: x.name, col: x.col, row: x.row, room: x.room, is_player: true, can: ['attack'] }))].filter(o => o.room === b.room).map(({ life, room, ...o }) => ({ ...o })) };
    }
    return { looks, control, inventory, spells, commerce, health: { pid: PID }, agents, people: this.people, fleet: { fleet: agents.map(a => ({ agent: a, character: this.bots[a].name, room_num: this.bots[a].room })) } };
  }
  call(tool, a) {
    this.calls.push([tool, a]); const b = this.bots[a.agent];
    if (tool === 'cancel_action') { if (b.job?.token === a.control_token) { b.last = { ...b.job, state: 'cancelled' }; b.job = null; } return {}; }
    if (tool === 'tactical_status') { const j = b.job?.token === a.control_token ? { ...b.job, state: 'running' } : b.last; if (j?.token !== a.control_token) throw new Error('gone'); return { state: j.state, reason: j.reason }; }
    if (tool === 'say') return a.to === 'Nobody' ? { spoken: null, unknown: ['Nobody'] } : { spoken: a.text, echoed: a.text, messages: [] };
    if (tool === 'loadout') return { loadout: {}, against: { buy: this.short ?? [] } };
    assert.equal(a.lease_token, `lease-of-${a.agent}`, 'each bot is driven under its own lease and no other');
    if (tool === 'commander_act') return this.act(a, b);
    if (a.retarget && b.job?.kind === 'move') b.job = null;
    if (b.job) throw new Error(`${a.agent} is busy: ${b.job.kind}`);
    const why = this.refuse[a.action ?? tool]; if (why) throw new Error(why);
    b.job = { token: a.control_token, kind: a.action ?? 'move', a }; return { started_at: this.t };
  }
  act(a, b) {
    if (a.do === 'face') { b.facing = a.degrees; return {}; }
    if (a.do === 'prices') return { items: [{ name: 'elderberry', cost: this.price }] };
    if (a.do === 'buy') { const { name, amount } = a.items[0]; b.pack[name] = (b.pack[name] ?? 0) + amount; b.purse -= amount * this.price; return { received: [{ name, arrived: amount }] }; }
    if (a.do === 'plan') return { ok: true, rows: this.rows(b).filter(i => i.name === 'mace').map(i => ({ ...i, state: 'sell', queued: true, sale_amount: i.amount })) };
    if (a.do === 'sell') { const n = b.pack.mace; delete b.pack.mace; b.purse += 40; return { sold: [{ name: 'mace', amount: n, price: 40 }], total_received: 40, more: false }; }
    if (a.do === 'bank') { const n = b.purse; b.purse = 0; return { amount: n, banker_said: n ? ['ok'] : [] }; }
    if (a.do === 'apply') { if (this.no) return { gone: false, said: [this.no] }; if (!this.deaf && --b.pack[a.name] === 0) delete b.pack[a.name]; return { gone: true, said: ['You feel better.'] }; }
    if (a.do === 'offer_status') return { trade: this.offer ? { ...this.offer } : null, pack: { ...b.pack } };
    if (a.do === 'offer_cancel' && this.offer && a.revision !== this.offer.revision) return { cancelled: false };
    if (a.do === 'offer_cancel') { this.turned = this.offer; this.offer = null; return { cancelled: true }; }
    if (a.do === 'offer_take') { this.taken = a; this.offer.answered = true; return { taken: true, pack: { ...b.pack } }; }
  }
  over(b, state = 'completed', reason = null) { b.last = { ...b.job, state, reason }; b.job = null; }
  step() {
    this.t += 250;
    if (this.t % 1000 === 0) for (const b of Object.values(this.bots)) {
      const j = b.job; if (!j) continue;
      const go = (c, r) => { const nc = b.col + Math.sign(c - b.col), nr = b.row + Math.sign(r - b.row); if (!this.wall(nc, nr) && !b.stuck) { b.col = nc; b.row = nr; } };
      if (j.kind === 'move') { go(j.a.col, j.a.row); if (b.col === j.a.col && b.row === j.a.row) this.over(b); }
      if (j.kind === 'travel') { j.n = (j.n ?? 0) + 1; if (this.noWay) this.over(b, 'failed', 'tactical: outside the keeper confinement'); else if (j.n >= 3) { b.room = j.a.target.destination_room; b.col = 5; b.row = 5; this.over(b); } }
      if (j.kind === 'attack') { const o = this.objects.find(x => x.id === j.a.target.object_id); if (!o) this.over(b); else if (apart(o, b) > 1) go(o.col, o.row); else if (--o.life <= 0) { this.objects = this.objects.filter(x => x !== o); this.over(b); } }
      if (['cast', 'rest_here', 'stand', 'item_use', 'item_unuse', 'item_eat', 'eat_best', 'prepare'].includes(j.kind)) {
        const it = this.rows(b).find(i => i.id === j.a.item);
        if (j.kind === 'rest_here') b.sits = true; if (['stand', 'cast'].includes(j.kind)) b.sits = false;
        if (!this.deaf) { if (j.kind === 'item_use') b.worn.add(it.name); if (j.kind === 'item_unuse') b.worn.delete(it.name); if (j.kind === 'prepare') for (const i of this.rows(b)) if (i.role === 'weapon') b.worn.add(i.name);
          if (j.kind === 'item_eat' && --b.pack[it.name] === 0) delete b.pack[it.name]; if (j.kind === 'eat_best') { const f = this.rows(b).find(i => i.role === 'food'); if (--b.pack[f.name] === 0) delete b.pack[f.name]; } }
        this.over(b, this.no ? 'failed' : 'completed', this.no ?? null);
      }
    }
    for (const b of Object.values(this.bots)) if (b.sits && this.t % 1000 === 0) { b.hp = Math.min(100, b.hp + 5); b.mana = Math.min(50, b.mana + 5); }
  }
  async run(seconds, until = () => false) { for (let i = 0; i < seconds * 4; i++) { this.step(); if (i % 2) { await this.orders.tick(); for (let k = 0; k < 12; k++) await null; } if (until()) return; } }
  give(agents, order, extra = {}) { return this.orders.submit({ id: `o-${++this.n}`, agents, order, leases: Object.fromEntries(agents.map(a => [a, `lease-of-${a}`])), broker_pid: PID, ...extra }); }
  state(a) { return this.orders.state(a); }
  async end(a, seconds = 60) { await this.run(seconds, () => !this.state(a).order); const r = this.state(a).recent[0]; return r && [r.state, r.detail]; }
  sent(kind) { return this.calls.filter(([t, a]) => (a.do ?? a.action ?? t) === kind); }
  say(text, { from = 'Anna', channel = 'say', to = Object.keys(this.bots) } = {}) { for (const a of to) (this.chat[a] ??= []).push({ channel, name: from, text: `${from} says, "${text}"` }); }
}
const setup = (extra = {}) => { const w = new World(); w.bot('a', 10, 10, extra); w.leader(14, 10); return w; };

test('the new shapes are closed too', () => {
  for (const ok of [{ kind: 'retreat' }, { kind: 'support', leader: 'A', what: 'heal' }, { kind: 'equip', what: 'best' }, { kind: 'eat' }, { kind: 'errand', what: 'buy', item: 'x', amount: 2, bank_rest: true }, { kind: 'receive', leader: 'A', shillings: 5 },
    { kind: 'formation', leader: 'A', shape: 'line', facing: 0, first_place: 3 }, { kind: 'stance', stance: 'passive' }, { kind: 'say', text: 'hi', to: 'A' }, { kind: 'rest', until: 'recovered' }]) assert.equal(checkOrder(ok).kind, ok.kind);
  for (const bad of [{ kind: 'support', leader: 'A', what: 'hurt' }, { kind: 'equip' }, { kind: 'equip', item: 'x', what: 'best' }, { kind: 'errand', what: 'buy', item: 'x' }, { kind: 'errand', what: 'sell', item: 'x' }, { kind: 'errand', what: 'rob' },
    { kind: 'receive', leader: 'A', amount: 5 }, { kind: 'formation', leader: 'A', shape: 'ring' }, { kind: 'formation', leader: 'A', shape: 'line', facing: 360 }, { kind: 'formation', leader: 'A', shape: 'line', col: 3 }, { kind: 'formation', leader: 'A', shape: 'line', first_place: 0 },
    { kind: 'stance', stance: 'angry' }, { kind: 'say', text: 'x'.repeat(201) }, { kind: 'say', text: 'a\nb' }, { kind: 'rest', until: 'monday' }, { kind: 'give', leader: 'A', item: 'x' }]) assert.throws(() => checkOrder(bad), { code: 'bad-order' }, JSON.stringify(bad));
  assert.equal(checkOrder({ kind: 'give', leader: 'A', item: 'x' }, { person: true }).kind, 'give');
});

test('equip: the server shows it worn; not carried, cursed and "it did not go on" are said', async () => {
  const w = setup({ pack: { mace: 1, 'ring of lethargy': 1 } }); w.give(['a'], { kind: 'equip', item: 'mace' });
  assert.deepEqual(await w.end('a'), ['done', 'wearing the mace']);
  w.give(['a'], { kind: 'unequip', item: 'mace' }); assert.deepEqual(await w.end('a'), ['done', 'the mace is off']);
  w.give(['a'], { kind: 'equip', item: 'long sword' }); assert.deepEqual(await w.end('a'), ['failed', 'has no long sword']);
  const n = w.sent('item_use').length; w.give(['a'], { kind: 'equip', item: 'ring of lethargy' }); assert.match((await w.end('a'))[1], /cursed/); assert.equal(w.sent('item_use').length, n);
  w.deaf = true; w.give(['a'], { kind: 'equip', item: 'mace' }); assert.deepEqual(await w.end('a'), ['failed', 'the mace did not go on']);
  w.deaf = false; w.give(['a'], { kind: 'equip', what: 'best' }); assert.deepEqual(await w.end('a'), ['done', 'wearing mace']);
});

test('eat: only when it left the pack; use: what the server says against it is told', async () => {
  const w = setup({ pack: { 'loaf of bread': 2, apple: 1, flask: 1 } });
  w.give(['a'], { kind: 'eat', item: 'apple' }); assert.deepEqual(await w.end('a'), ['done', 'ate apple']);
  w.give(['a'], { kind: 'eat' }); assert.deepEqual(await w.end('a'), ['done', 'ate loaf of bread']);
  w.give(['a'], { kind: 'eat', item: 'flask' }); assert.deepEqual(await w.end('a'), ['failed', 'flask is not food']);
  w.deaf = true; w.give(['a'], { kind: 'eat' }); assert.match((await w.end('a')).join(), /failed.*did not eat/);
  w.give(['a'], { kind: 'use', item: 'flask' }); assert.deepEqual(await w.end('a'), ['done', 'used the flask']);
  w.no = "You can't use that here."; w.give(['a'], { kind: 'use', item: 'flask' }); assert.deepEqual(await w.end('a'), ['failed', "You can't use that here."]);
});

test('use: a potion is drunk, not worn; it is applied, and a weapon is put on', async () => {
  const w = setup({ pack: { potion: 1, mace: 1 } }); w.give(['a'], { kind: 'use', item: 'potion' }); assert.deepEqual(await w.end('a'), ['done', 'used the potion']); assert.equal(w.bots.a.pack.potion, undefined); assert.equal(w.sent('item_use').length, 0);
  w.give(['a'], { kind: 'use', item: 'mace' }); assert.deepEqual(await w.end('a'), ['done', 'used the mace']); assert.equal(w.sent('item_use').length, 1);
  const c = { selfId: 7, evSeq: 0, inventory: [{ id: 5, nameRsc: 1 }], rsc: new Map([[1, 'potion']]), sent: [], apply(...x) { this.sent.push(x); this.inventory = []; } }, env = { client: c, submit: async (k, fn) => fn(), check() {} };
  await assert.rejects(allyKeeperAct({ op: 'apply', item: 5, name: 'mace' }, env), /no longer carried/); assert.equal((await allyKeeperAct({ op: 'apply', item: 5, name: 'potion' }, env)).gone, true); assert.deepEqual(c.sent, [[5, 7]]);
});
test('gear: what the leader had taken off stays off, and what he had put on stays on, while he leads', async () => {
  let by = 'commander:1'; const s = {}, led = () => by, names = ['mace', 'short sword', 'axe'].map(name => ({ name })), pick = () => weaponsAsOrdered(s, names).map(r => r.name);
  noteOrderedGear(s, led, 'item_unuse', 'Mace'); assert.deepEqual(pick(), ['short sword', 'axe']); assert.ok(orderedOff(s, 'mace'));
  noteOrderedGear(s, led, 'item_use', 'axe'); assert.deepEqual(pick(), ['axe', 'short sword']);
  noteOrderedGear(s, led, 'item_use', 'mace'); assert.deepEqual(pick(), ['mace', 'short sword', 'axe']);
  noteOrderedGear(s, led, 'item_unuse', 'mace'); by = null; assert.deepEqual(pick(), ['mace', 'short sword', 'axe'], 'the lead is over'); by = 'commander:2'; assert.ok(!orderedOff(s, 'mace'), 'and is not taken over by the next');
  noteOrderedGear(s, led, 'item_unuse', 'mace'); noteOrderedGear(s, led, 'prepare'); assert.equal(pick()[0], 'mace', 'put on your best');
  // The bot's own dresser asks.
  noteOrderedGear(s, led, 'item_unuse', 'mace'); const c = { rsc: new Map([[1, 'mace']]), inventory: [{ id: 5, nameRsc: 1, rarity: 100 }], sent: [], usingAt: 1, evSeq: 0, use(id) { this.sent.push(id); this.using = new Set([id]); }, using: new Set(), equipment: () => ({ known: true, equipped: [...c.using].map(id => ({ id })) }), waitFor: async () => ({ events: [] }), requestInventory() {} };
  Object.assign(s, { client: c, need: () => c, pacer: { submit: async (k, fn) => fn() } });
  await equipBest(s, { refresh: false }); assert.deepEqual(c.sent, []); by = null; await equipBest(s, { refresh: false }); assert.deepEqual(c.sent, [5]);
});

test('support: comes within reach, casts on the leader; without spell, mana or herbs it says which', async () => {
  const w = setup({ spells: ['minor heal'], pack: { herb: 3 } }); w.anna.col = 20;
  w.give(['a'], { kind: 'support', leader: 'Anna', what: 'heal' }); assert.deepEqual(await w.end('a'), ['done', 'minor heal']);
  assert.equal(w.sent('cast')[0][1].target, 50); assert.ok(apart(w.bots.a, w.anna) <= 3);
  for (const [change, why] of [[{ spells: [] }, 'knows no healing spell'], [{ mana: 1 }, 'has no mana'], [{ pack: {} }, 'has no herb']]) {
    Object.assign(w.bots.a, { spells: ['minor heal'], mana: 50, pack: { herb: 3 } }, change);
    w.give(['a'], { kind: 'support', leader: 'Anna', what: 'heal' }); assert.deepEqual(await w.end('a'), ['failed', why]);
  }
  assert.equal(w.sent('cast').length, 1);
});

test('pick: the nearest is in the leader\'s room, though nobody can say where the leader is', async () => {
  const w = setup({ spells: ['minor heal'], pack: { herb: 5 }, room: SHOP }); w.anna.col = 40; w.bot('b', 10, 10, { spells: ['minor heal'], pack: { herb: 5 } }); w.bot('c', 30, 10, { spells: ['minor heal'], pack: { herb: 5 } });
  const all = ['a', 'b', 'c'], leases = Object.fromEntries(all.map(x => [x, `lease-of-${x}`])); assert.equal((await w.orders.pick({ agents: all, order: { kind: 'support', leader: 'Anna', what: 'heal' }, leases })).agent, 'c');
});
test('support: a spell that is broken off is begun again, a few times; then it is said', async () => {
  const w = setup({ spells: ['minor heal'], pack: { herb: 9 } }), over = w.over.bind(w); let breaks = 1, words = 'Your concentration is broken and the minor heal spell fizzles.';
  w.over = (b, state, reason) => b.job?.kind === 'cast' && breaks-- > 0 ? over(b, 'failed', words) : over(b, state, reason);
  w.give(['a'], { kind: 'support', leader: 'Anna', what: 'heal' }); assert.deepEqual(await w.end('a'), ['done', 'minor heal']); assert.equal(w.sent('cast').length, 2);
  const told = words; words = 'You were unsuccessful in casting minor heal.'; breaks = 1; w.give(['a'], { kind: 'support', leader: 'Anna', what: 'heal' }); assert.deepEqual(await w.end('a'), ['done', 'minor heal']); assert.equal(w.sent('cast').length, 4); words = told;
  breaks = 9; w.give(['a'], { kind: 'support', leader: 'Anna', what: 'heal' }); assert.match((await w.end('a')).join(), /^failed,.*concentration is broken/); assert.equal(w.sent('cast').length, 4 + 5);
});
test('pick: the nearest that can; the others keep their order; nobody can says why for each', async () => {
  const w = setup({ spells: [] }); w.bot('b', 30, 10, { spells: ['minor heal'], pack: { herb: 5 } }); w.bot('c', 20, 10, { spells: ['minor heal'], pack: { herb: 5 } }); w.bot('d', 15, 10, { spells: ['minor heal'], pack: { herb: 5 } });
  const all = ['a', 'b', 'c', 'd'], leases = Object.fromEntries(all.map(a => [a, `lease-of-${a}`])); delete leases.d;      // d is not led by us
  const order = { kind: 'support', leader: 'Anna', what: 'heal' };
  assert.equal((await w.orders.pick({ agents: all, order, leases })).agent, 'c');
  w.bots.b.mana = 0; w.bots.c.mana = 0;
  await assert.rejects(w.orders.pick({ agents: all, order, leases }), e => e.code === 'nobody-can' && e.status === 409 && e.message === 'one knows no healing spell, two have no mana, one is not led by you');
});

test('receive: exactly what was agreed, with nothing given; the pack decides', async () => {
  const offer = (items, more = {}) => ({ role: 'recipient', with_id: 50, with_name: 'Anna', revision: 4, items, ...more }), berries = n => [{ id: 9, name: 'elderberry', amount: n }];
  const w = setup(), want = { kind: 'receive', leader: 'Anna', item: 'elderberry', amount: 10 };
  w.give(['a'], want); await w.run(3); assert.match(w.state('a').order.detail, /waiting for you to offer 10 elderberry/);
  w.offer = offer(berries(10)); await w.run(2); assert.match(w.state('a').order.detail, /accept it on your side/); assert.deepEqual(w.taken.items, berries(10));
  w.offer = null; w.bots.a.pack.elderberry = 10; assert.deepEqual(await w.end('a'), ['done', 'got 10 elderberry']);
  // A different amount, or something beside it: turned down.
  for (const items of [berries(9), [...berries(10), { id: 3, name: 'mace', amount: 1 }]]) { w.taken = null; w.offer = offer(items); w.give(['a'], want); const [s, d] = await w.end('a'); assert.equal(s, 'failed'); assert.match(d, /not 10 elderberry; nothing changed hands/); assert.ok(w.turned); assert.equal(w.taken, null); }
  // The offer changed between the look and the no: it is looked at again, and "nothing changed hands" is only said of a closed window.
  { w.turned = null; w.offer = offer(berries(9)); w.give(['a'], want); const call = w.orders.io.call; let first = true; w.orders.io.call = async (tool, a) => { if (a.do === 'offer_cancel' && first) { first = false; w.offer = offer([...berries(9), { id: 3, name: 'mace', amount: 1 }], { revision: 5 }); } return call(tool, a); }; const [s, d] = await w.end('a'); w.orders.io.call = call; assert.equal(s, 'failed'); assert.match(d, /1 mace/); assert.equal(w.offer, null); assert.equal(w.turned.revision, 5); }
  // A stranger's gift is not the leader's.
  w.offer = offer(berries(10), { with_name: 'Mallory' }); w.give(['a'], want); await w.run(3); assert.equal(w.offer, null); assert.equal(w.taken, null); assert.equal(w.state('a').order.state, 'doing');
  // Taken, and then called off by the player.
  w.offer = offer(berries(10)); await w.run(2); w.offer = null; assert.match((await w.end('a')).join(), /failed.*called off; nothing changed hands/);
  w.give(['a'], { kind: 'receive', leader: 'Anna', shillings: 100 }); w.offer = offer([{ id: 2, name: 'shillings', amount: 100 }]); await w.run(2); w.offer = null; w.bots.a.pack.shillings = 100; assert.deepEqual(await w.end('a'), ['done', 'got 100 shillings']); assert.equal(w.orders.goods({ shilling: 100 }), '100 shillings');
  w.give(['a'], want); assert.match((await w.end('a', 70)).join(), /offered nothing for a minute/);
});

test('rest until recovered; an attack ends it; poison with nobody near does not', async () => {
  const w = setup({ hp: 60, mana: 10 }); w.give(['a'], { kind: 'rest', until: 'recovered' });
  await w.run(4); assert.ok(w.bots.a.sits); assert.equal(w.state('a').order.detail, 'resting');
  w.bots.a.hp -= 8; await w.run(1); assert.equal(w.state('a').order.detail, 'resting');
  assert.deepEqual(await w.end('a'), ['done', 'recovered']); assert.equal(w.bots.a.sits, false); assert.ok(w.bots.a.hp === 100 && w.bots.a.mana === 50);
  w.bots.a.hp = 60; w.give(['a'], { kind: 'rest' }); await w.run(4); w.thing(5, 'giant rat', 11, 10); await w.run(1); assert.ok(w.state('a').order);
  w.bots.a.hp -= 12; assert.deepEqual(await w.end('a', 5), ['failed', 'attacked while resting']); assert.equal(w.bots.a.sits, false);
});

test('retreat: to the nearest safe room, says so, and stays out of the next fight', async () => {
  const w = setup(); w.thing(5, 'giant rat', 11, 10, { life: 99 }); w.give(['a'], { kind: 'stance', stance: 'aggressive' }); w.give(['a'], { kind: 'attack', room: 1, target_id: 5, name: 'giant rat' }); await w.run(3); assert.equal(w.bots.a.job.kind, 'attack');
  w.give(['a'], { kind: 'retreat' }); await w.run(1); assert.equal(w.bots.a.job?.kind, 'travel', 'off within the second, out of a fight too'); assert.equal(w.calls.findLast(([t]) => t === 'tactical_intent')[1].retreat, true);
  await w.run(8); assert.equal(w.bots.a.room, INN); assert.deepEqual([w.state('a').order.state, w.state('a').order.detail], ['doing', 'safe in Inn']);
  const n = w.sent('attack').length; w.thing(6, 'giant rat', 6, 5, { room: INN }); await w.run(10); assert.equal(w.sent('attack').length, n); assert.equal(w.state('a').order.detail, 'safe in Inn');
  w.give(['a'], { kind: 'retreat', room: 666 }); assert.match((await w.end('a')).join(), /failed,they will not go there: it kills people/);
});
test('retreat: out of a fight it took up by itself, within the second', async () => {
  const w = setup(); w.thing(5, 'giant rat', 11, 10, { life: 99 }); w.give(['a'], { kind: 'stance', stance: 'aggressive' }); await w.run(3); assert.equal(w.bots.a.job?.kind, 'attack');
  w.give(['a'], { kind: 'retreat' }); await w.run(1); assert.equal(w.bots.a.job?.kind, 'travel');
});
test('retreat: too badly hurt to travel, it takes shelter; where it may not go is said', async () => {
  const w = setup({ hp: 20 }); w.give(['a'], { kind: 'retreat' }); await w.run(8); assert.deepEqual([w.bots.a.col, w.bots.a.row], [12, 10]); assert.equal(w.sent('travel').length, 0); assert.match(w.state('a').order.detail, /sheltering/);
  w.bots.a.hp = 80; await w.run(8); assert.equal(w.bots.a.room, INN);
  const v = setup(); v.noWay = true; v.give(['a'], { kind: 'retreat' }); assert.match((await v.end('a')).join(), /failed,they are not allowed to go there \(Inn, Shop\)/);
});

test('receive: a trade that was finished on the bot\'s side before the order answered it is still seen by the pack', async () => {
  const w = setup({ pack: { apple: 3 } }); w.anna.col = 30; w.give(['a'], { kind: 'receive', leader: 'Anna', item: 'apple', amount: 10 });
  await w.run(4); assert.equal(w.state('a').order.detail, 'coming'); w.bots.a.pack.apple = 13; assert.deepEqual(await w.end('a', 5), ['done', 'got 10 apple']);
  // Less than was agreed, or something else that came in, is not it.
  w.give(['a'], { kind: 'receive', leader: 'Anna', item: 'apple', amount: 10 }); await w.run(4); w.bots.a.pack.apple = 17; assert.match((await w.end('a', 70)).join(), /failed,you offered nothing/);
});
test('a journey that walks a big room up and down is said and ended, not called on the way for ever', async () => {
  const w = setup(), step = w.step.bind(w), start = w.t; let to = 60;
  w.step = () => { const b = w.bots.a; if (b.job?.kind === 'travel') { b.job.n = 0; if (b.col === to) to = to === 60 ? 5 : 60; b.col += Math.sign(to - b.col); } step(); };
  w.give(['a'], { kind: 'retreat' }); await w.run(60); assert.match(w.state('a').order.detail, /^on the way, in Tos/, 'a big room takes its time');
  await w.run(60, () => w.state('a').order?.state === 'stuck'); assert.match(w.state('a').order.detail, /^getting nowhere in Tos/); assert.ok(w.t - start < 100_000, `${w.t - start}`);
  const end = await w.end('a', 120); assert.deepEqual(end, ['failed', 'they go to and fro in Tos and find no way on (Inn)']); assert.ok(w.t - start < 165_000, `${w.t - start}`);
  assert.equal(w.bots.a.job, null, 'it is stopped');
});
test('retreat: the walk to shelter is not turned into a journey half way', async () => {
  const w = setup({ hp: 20 }); w.give(['a'], { kind: 'retreat' }); await w.run(1); assert.equal(w.state('a').order.detail, 'too badly hurt to travel; taking shelter here'); await w.run(1); assert.equal(w.sent('travel').length, 0);
});
test('an order that is stopped while the bot is asked how far it is does not stumble over it', async () => {
  const w = setup(), said = []; w.orders.log = l => said.push(l); w.orders.io.log = l => said.push(l); w.give(['a'], { kind: 'go', room: 7 }); await w.run(1); const rec = w.orders.agents.get('a').current, ask = w.orders.io.call; assert.equal(rec.step.what, 'travel');
  w.orders.io.call = async (tool, args) => { if (tool === 'tactical_status') rec.step = null; return ask(tool, args); };
  await w.run(1); w.orders.io.call = ask; assert.doesNotMatch(`${w.state('a').order.detail} ${said.join()}`, /null|went wrong/); assert.deepEqual(await w.end('a', 20), ['done', 'arrived']);
});

test('formation squares: places from 1, facing, blocked ones replaced, and the same for everybody', () => {
  const at = { col: 20, row: 20 }, p = (shape, place, facing = 90, more = {}) => { const q = formationSquare({ shape, place, at, facing, ...more }); return [q.col, q.row]; };
  assert.deepEqual([1, 2, 3].map(n => p('line', n)), [[20, 20], [18, 20], [16, 20]]);          // facing north, the right end is the east one
  assert.deepEqual([1, 2, 3].map(n => p('column', n)), [[20, 20], [20, 22], [20, 24]]);
  assert.deepEqual([1, 2, 3, 4].map(n => p('wedge', n)), [[20, 20], [22, 22], [18, 22], [24, 24]]);
  assert.deepEqual([1, 2].map(n => p('column', n, 0)), [[20, 20], [18, 20]]);
  for (let f = 0; f < 360; f++) for (const shape of ['line', 'column', 'wedge']) assert.equal(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(n => p(shape, n, f).join())).size, 8, `${shape} ${f}`);
  const walkable = (c, r) => !(c === 18 && r === 20), q = formationSquare({ shape: 'line', place: 2, at, walkable }); assert.equal(q.moved, true); assert.equal(apart(q, { col: 18, row: 20 }), 1);
  assert.equal(formationSquare({ shape: 'line', place: 2, at, walkable: () => false }), null);
  for (const shape of ['line', 'column', 'wedge']) for (let n = 1; n < 9; n++) assert.notDeepEqual(idealPlace({ shape, place: n, leader: at }), at);
  let h = headingOf(null, at); assert.equal(h.facing, 90); h = headingOf(h, { col: 21, row: 20 }); assert.equal(h.facing, 90); h = headingOf(h, { col: 23, row: 20 }); assert.equal(h.facing, 0); assert.equal(headingOf(h, { col: 23, row: 25 }).facing, 270);
});
test('formation squares: a place in the rock is replaced on this side of it, not beyond', () => {
  // Ugol's Warren Entrance, from the map the orders use. West of column 14 is rock; the cave goes on beyond it, a long way round.
  const scene = new RoomSceneStore(JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url), 'utf8'))).get(2500), flags = Buffer.from(scene.planes.flags, 'base64');
  const walkable = (c, r) => c >= 1 && r >= 1 && c <= scene.cols && r <= scene.rows && !!(flags[(r - 1) * scene.cols + c - 1] & 1); assert.ok(walkable(9, 16) && !walkable(11, 14) && !walkable(13, 14));
  const all = [1, 2, 3, 4].map(place => formationSquare({ shape: 'line', place, at: { col: 17, row: 14 }, facing: 90, walkable }));
  assert.deepEqual(all.map(p => p.moved), [false, false, true, true]); assert.ok(all.every(p => p.col >= 13 && walkable(p.col, p.row)), JSON.stringify(all)); assert.equal(new Set(all.map(p => `${p.col},${p.row}`)).size, 4);
  for (const [i, ideal] of [[2, 13], [3, 11]]) { const d = apart(all[i], { col: ideal, row: 14 }); for (let c = 13; c <= 20; c++) for (let r = 9; r <= 19; r++) if (walkable(c, r) && !all.some(p => p.col === c && p.row === r)) assert.ok(apart({ col: c, row: r }, { col: ideal, row: 14 }) >= d, `${c},${r} is nearer to place ${i + 1}`); }
});
test('formation squares: a place over a ledge is replaced by one that can be walked to', async () => {
  // The Streets of Tos, line of four at 19,24: 13,24 is floor, but a ledge parts it from 15,24. Number 4 stood below it for ever.
  const { stepsOf } = await import('./m59-ally-data.mjs'), { loadMap } = await import('./m59-map.mjs'), step = stepsOf(loadMap());
  const steps = (...s) => step(50, ...s); assert.equal(steps(15, 24, 14, 24), false);
  const all = [1, 2, 3, 4].map(place => formationSquare({ shape: 'line', place, at: { col: 19, row: 24 }, facing: 90, steps }));
  assert.deepEqual(all.map(p => p.moved), [false, false, false, true]); assert.equal(new Set(all.map(p => `${p.col},${p.row}`)).size, 4);
  const seen = new Set(['19,24']), next = [[19, 24]];
  for (const [c, r] of next) for (const dc of [-1, 0, 1]) for (const dr of [-1, 0, 1]) { const k = `${c + dc},${r + dr}`; if (!seen.has(k) && steps(c, r, c + dc, r + dr)) { seen.add(k); next.push([c + dc, r + dr]); } }
  assert.ok(all.every(p => seen.has(`${p.col},${p.row}`)), JSON.stringify(all)); assert.ok(!seen.has('13,24'));
  assert.equal(step(987654, 1, 1, 2, 2), true, 'a room the map does not have');
});
test('formation: each to its own place, turned that way; round a leader it moves with him', async () => {
  const w = setup(); w.bot('b', 11, 11); w.bot('c', 12, 12); w.bot('d', 13, 13);
  w.give(['c', 'a', 'd', 'b'], { kind: 'formation', leader: 'Anna', shape: 'line', facing: 90, col: 30, row: 20 }); await w.run(40);
  assert.deepEqual(['c', 'a', 'd', 'b'].map(a => [w.bots[a].col, w.bots[a].row]), [[30, 20], [28, 20], [26, 20], [24, 20]]);
  assert.deepEqual(w.state('a').formation, { shape: 'line', place: 2 }); assert.match(w.state('a').order.detail, /in place 2/); assert.equal(w.bots.a.facing, 90); assert.deepEqual(w.state('a').order.to, { room: 1, col: 28, row: 20 });
  w.give(['a', 'b'], { kind: 'formation', leader: 'Anna', shape: 'column', first_place: 3 }); assert.equal(w.state('b').formation.place, 4);
  await w.run(40); for (let i = 0; i < 12; i++) { w.anna.col++; await w.run(1); } await w.run(12);
  const { col, row } = w.anna; assert.ok(apart(w.bots.a, { col: col - 6, row }) <= 1, `${w.bots.a.col},${w.bots.a.row}`); assert.ok(apart(w.bots.b, { col: col - 8, row }) <= 1);
});

test('formation: one square off is not in place where it touches a neighbour, unless the place itself is taken', async () => {
  const w = setup(); w.anna.col = 20; w.anna.row = 20; const place = n => formationSquare({ shape: 'line', place: n, facing: 90, leader: { col: 20, row: 20 } });
  const p1 = place(1), p2 = place(2); assert.equal(apart(p1, p2), 2);
  w.bots.a.col = p1.col - 1; w.bots.a.row = p1.row; w.bot('b', p2.col, p2.row);      // both would call it done, side by side
  w.give(['a', 'b'], { kind: 'formation', leader: 'Anna', shape: 'line', facing: 90 }); await w.run(12);
  assert.deepEqual([w.bots.a.col, w.bots.a.row], [p1.col, p1.row]); assert.equal(apart(w.bots.a, w.bots.b), 2); assert.match(w.state('a').order.detail, /^in place 1/);
  // Somebody stands on it: then one off is as good as it gets, and nobody runs against him.
  const v = setup(); v.anna.col = 20; v.anna.row = 20; v.bots.a.col = p1.col - 1; v.bots.a.row = p1.row; v.thing(9, 'Mallory', p1.col, p1.row, { is_player: true }); v.bot('b', p2.col, p2.row);
  v.give(['a', 'b'], { kind: 'formation', leader: 'Anna', shape: 'line', facing: 90 }); await v.run(12); assert.equal(v.sent('move').length + v.sent('rts_move_intent').length, 0); assert.match(v.state('a').order.detail, /^in place 1/);
});
test('an order that closes a ring of followers is refused in words, for bots and for people', async () => {
  const w = setup(); w.bot('b', 11, 11); w.bot('c', 12, 12); w.give(['b'], { kind: 'follow', leader: 'Bot-a' }); await w.run(2); w.orders.learn(w.read(['a', 'b', 'c']));      // as the gateway does with what it reads before every order
  assert.throws(() => w.give(['a'], { kind: 'formation', leader: 'Bot-b', shape: 'line' }), e => e.code === 'bad-target' && /^Bot-b follows Bot-a already/.test(e.message));
  w.give(['c'], { kind: 'formation', leader: 'Bot-b', shape: 'line' }); await w.run(1);
  assert.throws(() => w.give(['a'], { kind: 'follow', leader: 'Bot-c' }), /^Error: Bot-c goes after Bot-b, who follows Bot-a already/);
  w.give(['a'], { kind: 'formation', leader: 'Bot-c', shape: 'line', facing: 90, col: 20, row: 20 });            // a fixed square goes after nobody
  // Anna, a person, was asked to follow Bob; Bob may not be asked to stand round her, and somebody else may.
  w.orders.learn({ people: [{ agent: 'p1', character: 'Anna', order: { kind: 'follow', leader: 'Bob' } }] });
  assert.match(w.orders.circle({ kind: 'formation', leader: 'Anna' }, ['Bob']), /^Anna follows Bob already/); assert.equal(w.orders.circle({ kind: 'formation', leader: 'Anna' }, ['Carl']), null);
  assert.equal(w.orders.circle({ kind: 'follow', leader: 'Bob' }, ['Anna']), null, 'their own old order goes away with it');
});
test('a bot a person plays, or has just given back, does not call for help', () => {
  const orders = { played: new Map(), state: () => ({ order: null, queued: [], recent: [] }) };
  const world = { agents: ['a'], looks: { a: { room: { num: 1, name: 'Tos' }, you: { object_id: 1, col: 2, row: 2 }, vitals: {}, objects: [] } }, fleet: { fleet: [{ agent: 'a', character: 'Kermit', stalled: 'stood still (400s)' }] }, control: { a: {} } };
  const stuck = (now, people = []) => allyRoster(world, orders, { now, people: new Set(people) })[0].alerts.some(x => x.kind === 'stuck');
  assert.equal(stuck(1_000_000), true); assert.equal(stuck(1_010_000, ['a']), false); assert.equal(stuck(1_015_000), false); assert.equal(stuck(1_041_000), true);
});
test('a bot whose keeper is being replaced does not call for help', () => {
  const world = { agents: ['a'], looks: { a: { room: { num: 1, name: 'Tos' }, you: { object_id: 1, col: 2, row: 2 }, vitals: {} } }, fleet: { fleet: [{ agent: 'a', stalled: 'keeper stopped (mode goap)' }] }, control: {} };
  assert.deepEqual([[], ['a']].map(coming => allyRoster({ ...world, coming })[0].alerts.map(x => x.kind)), [['stuck'], []]);
  world.fleet.fleet[0].stalled = 'not in game'; assert.deepEqual(allyRoster(world)[0].alerts, [], 'that is lost, or on its way');
});
test('formation without a direction: the way the leader walked, north when nobody saw him walk', async () => {
  const w = setup(); w.bot('b', 11, 11); w.give(['a'], { kind: 'follow', leader: 'Anna' }); await w.run(2); for (let i = 0; i < 6; i++) { w.anna.col++; await w.run(1); } assert.equal(w.orders.facingOf('anna'), 0); assert.equal(w.orders.facingOf('Bob'), 90);
  w.give(['a', 'b'], { kind: 'formation', leader: 'Anna', shape: 'column', col: 30, row: 20 }); await w.run(40); assert.deepEqual(['a', 'b'].map(a => [w.bots[a].col, w.bots[a].row]), [[30, 20], [28, 20]]); assert.equal(w.bots.a.facing, 0);
});
test('the safe room: where one stands when it is safe, else the nearest not tried yet', () => {
  const io = { safe: r => r === 9, havens: () => [9, 7] }; assert.equal(safeRoomFrom(9, io), 9); assert.equal(safeRoomFrom(1, io), 9); assert.equal(safeRoomFrom(1, io, [9]), 7); assert.equal(safeRoomFrom(1, io, [9, 7]), null); assert.equal(safeRoomFrom(1, {}), null);
});

test('stance: a switch beside the order; none strikes a player or a shopkeeper; defensive answers; passive does not', async () => {
  const w = setup(); w.thing(5, 'giant rat', 15, 10, { life: 3 }); w.thing(6, 'Mallory', 11, 10, { is_player: true }); w.thing(7, 'Skivlat', 9, 10);
  w.give(['a'], { kind: 'hold' }); w.give(['a'], { kind: 'stance', stance: 'passive' }); await w.run(2); assert.equal(w.state('a').stance, 'passive'); assert.equal(w.state('a').order.kind, 'hold');
  w.objects.find(o => o.id === 5).col = 11; w.objects.find(o => o.id === 5).row = 11; w.bots.a.hp = 80; await w.run(8); assert.equal(w.sent('attack').length, 0);
  w.give(['a'], { kind: 'stance', stance: 'defensive' }); await w.run(8); assert.equal(w.sent('attack').length, 0, 'nobody has struck since');
  w.bots.a.hp = 70; await w.run(10); assert.deepEqual([...new Set(w.sent('attack').map(([, a]) => a.target.object_id))], [5]); assert.equal(w.objects.some(o => o.id === 5), false);
  await w.run(5); assert.equal(w.state('a').order.detail, 'holding here'); assert.deepEqual([w.bots.a.col, w.bots.a.row], [10, 10]);
  w.give(['a'], { kind: 'stand_down' }); await w.run(2); assert.equal(w.state('a').stance, null);
  w.give(['a'], { kind: 'stance', stance: 'aggressive' }); w.thing(8, 'giant rat', 16, 10); await w.run(12); assert.equal(w.objects.some(o => o.id === 8), false);
  assert.ok(w.sent('attack').every(([, a]) => a.target.name === 'giant rat')); w.lost.add('a'); await w.run(2); assert.equal(w.state('a').stance, null);
});
test('stance: looks after the leader, and starts nothing when badly hurt; hold without a stance answers a blow', async () => {
  const w = setup(); w.give(['a'], { kind: 'stance', stance: 'defensive' }); w.give(['a'], { kind: 'follow', leader: 'Anna' }); await w.run(6); const rat = w.thing(5, 'giant rat', 22, 10);
  await w.run(3); assert.equal(w.sent('attack').length, 0); for (let c = 21; c >= 15; c--) { rat.col = c; await w.run(1); } await w.run(6); assert.equal(w.objects.includes(rat), false); await w.run(4); assert.equal(w.state('a').order.detail, 'with you');
  const v = setup({ hp: 30 }); v.thing(5, 'giant rat', 11, 10); v.give(['a'], { kind: 'stance', stance: 'aggressive' }); await v.run(5); assert.equal(v.sent('attack').length, 0);
  const u = setup(); u.thing(5, 'giant rat', 11, 10); u.give(['a'], { kind: 'hold' }); await u.run(3); assert.equal(u.sent('attack').length, 0); u.bots.a.hp = 90; await u.run(10); assert.equal(u.objects.some(o => o.id === 5), false);
});

test('say: goes beside the order; nobody by that name is said', async () => {
  const w = setup(); w.orders.io.leads = () => [{ agent: 'a', character: 'Bot-a', lease: 'lease-of-a', pid: PID, owner: 'Anna' }]; w.give(['a'], { kind: 'hold' }); w.give(['a'], { kind: 'say', text: 'hello', to: 'Anna' }); await w.run(2);
  assert.deepEqual([w.state('a').recent[0].kind, w.state('a').recent[0].state, w.state('a').order.kind], ['say', 'done', 'hold']); assert.equal(w.orders.talk.list().at(-1).text, 'hello');
  w.give(['a'], { kind: 'say', text: 'hello', to: 'Nobody' }); await w.run(2); assert.match(w.state('a').recent[0].detail, /nobody called Nobody/);
});

test('say: what others said meanwhile is not a refusal; the server\'s own no is', async () => {
  const w = setup(), call = w.orders.io.call; let heard = ['Fixture Ally B says, "Ready."', 'You killed the orc.'];
  w.orders.io.call = async (tool, a) => tool === 'say' ? { spoken: a.text, echoed: null, messages: heard } : call(tool, a);
  w.give(['a'], { kind: 'say', text: 'Ready.' }); await w.run(2); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['done', 'said it']);
  heard = ['Your words catch in your throat and you cannot speak.']; w.give(['a'], { kind: 'say', text: 'Ready.' }); await w.run(2); assert.equal(w.state('a').recent[0].state, 'failed'); assert.match(w.state('a').recent[0].detail, /cannot speak/);
});
test('errand: buys, pays the rest in, comes back; too little money is said before a step is taken', async () => {
  const w = setup({ purse: 500 }); w.give(['a'], { kind: 'errand', what: 'buy', item: 'elderberry', amount: 20, bank_rest: true });
  assert.deepEqual(await w.end('a', 120), ['done', 'bought 20 elderberry for 200; paid in 300']); assert.equal(w.bots.a.room, 1); assert.ok(apart(w.bots.a, { col: 10, row: 10 }) <= 1); assert.deepEqual([w.bots.a.pack.elderberry, w.bots.a.purse], [20, 0]);
  w.bots.a.purse = 120; w.price = 20; const n = w.sent('travel').length; w.give(['a'], { kind: 'errand', what: 'buy', item: 'elderberry', amount: 20 });
  assert.deepEqual(await w.end('a'), ['failed', 'it costs 400 and they have 120']); assert.equal(w.sent('travel').length, n);
  w.bots.a.pack.mace = 2; w.give(['a'], { kind: 'errand', what: 'sell' }); assert.deepEqual(await w.end('a', 120), ['done', 'sold 2 mace for 40']);
  w.short = [{ item: 'elderberry', short: 3 }]; w.give(['a'], { kind: 'errand', what: 'restock' }); assert.deepEqual(await w.end('a', 120), ['done', 'bought 3 elderberry for 60']);
  w.give(['a'], { kind: 'errand', what: 'bank', leader: 'Anna' }); assert.match((await w.end('a', 120)).join(), /done,paid in 100/); assert.ok(apart(w.bots.a, w.anna) <= 3);
  w.noWay = true; w.bots.a.purse = 900; w.give(['a'], { kind: 'errand', what: 'buy', item: 'elderberry', amount: 1 }); assert.match((await w.end('a', 120)).join(), /failed,.*not allowed to go there \(Shop\)/);
});
test('errand: what a counter will not take is offered at the next one; with none left it is said which and where', async () => {
  const w = setup({ pack: { mace: 1 } }), call = w.orders.io.call, asked = []; let two = true;
  w.thing(81, 'Quintor', 5, 8, { room: BANK, can: ['buy'] });
  w.orders.io.market.buyers = names => names.includes('mace') ? [{ merchant: 'Frisconar', cls: 'x', room: SHOP, room_name: 'Shop', hops: 1, takes: ['mace'] }, ...(two ? [{ merchant: 'Quintor', cls: 'y', room: BANK, room_name: 'Bank', hops: 2, takes: ['mace'] }] : [])] : [];
  w.orders.io.call = async (tool, a) => { if (a.do !== 'sell') return call(tool, a); asked.push(a.merchant); return a.merchant === 81 ? call(tool, a) : { sold: [], refused: ['mace'], total_received: 0, more: false, resume: { skip_names: ['mace'] } }; };
  w.give(['a'], { kind: 'errand', what: 'sell' }); assert.deepEqual(await w.end('a', 200), ['done', 'sold 1 mace for 40']); assert.deepEqual(asked, [70, 81]);
  two = false; w.bots.a.pack.mace = 1; w.give(['a'], { kind: 'errand', what: 'sell' }); assert.deepEqual(await w.end('a', 200), ['failed', 'Frisconar would not take mace']);
});
test('errand: a body that is still ending its walk at the counter is asked again, not given up', async () => {
  const w = setup({ pack: { mace: 1 } }), call = w.orders.io.call; let busy = 3;
  w.orders.io.call = async (tool, a) => { if (a.do === 'sell' && busy-- > 0) throw new Error('busy: tactical travel to room 7'); return call(tool, a); };
  w.give(['a'], { kind: 'errand', what: 'sell' }); assert.deepEqual(await w.end('a', 120), ['done', 'sold 1 mace for 40']);
  // The real tool hands the word back instead of throwing it.
  const thrown = w.orders.io.call; busy = 3; w.bots.a.pack.mace = 1;
  w.orders.io.call = async (tool, a) => a.do === 'sell' && busy-- > 0 ? { error: 'busy: tactical travel to room 7' } : call(tool, a);
  w.give(['a'], { kind: 'errand', what: 'sell' }); assert.deepEqual(await w.end('a', 120), ['done', 'sold 1 mace for 40']); w.orders.io.call = thrown;
  w.bots.a.pack.mace = 1; busy = 999; w.give(['a'], { kind: 'errand', what: 'sell' }); assert.equal((await w.end('a', 120))[0], 'failed');
});
test('errand: a square it cannot stand on again does not spoil the errand', async () => {
  const w = setup({ purse: 50 }); w.give(['a'], { kind: 'errand', what: 'bank' }); await w.run(3); w.wall = (c, r) => w.bots.a.room === 1 && c >= 9 && c <= 11 && r >= 9 && r <= 11;
  assert.deepEqual(await w.end('a', 200), ['done', 'paid in 50']); assert.equal(w.bots.a.room, 1);
});
test('the market: from the real tables, nearest first, never through a room that kills', async () => {
  const { readFileSync } = await import('node:fs'); const m = createMarket(JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url))), { seen: { shops: {} } });
  const s = m.sellers('elderberries', 52); assert.equal(s[0].room, 53); assert.ok(s.every((x, i) => !i || x.hops >= s[i - 1].hops)); assert.deepEqual(m.sellers('no such thing', 52), []);
  assert.equal(m.banks(52)[0].room, 54); assert.match(tooPoor([{ name: 'elderberry', amount: 20 }], 120, m, 52), /^it costs about \d+ and they have 120$/); assert.equal(tooPoor([{ name: 'elderberry', amount: 1 }], null, m, 52), null);
});

test('the market: what a shop asks, by the server\'s rule; the last price read there; and an honest doubt', async () => {
  const { readFileSync } = await import('node:fs'); const map = JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url))), berries = n => [{ name: 'elderberry', amount: n }];
  const m = createMarket(map, { seen: { shops: {} } }); assert.deepEqual(m.sellers('elderberry', 52)[0].price, 28, 'Frisconar: 20 and 40 %');
  assert.deepEqual(canPay(berries(120), 2500, m, 52), { poor: 'it costs about 3360 and they have 2500', doubt: null }); assert.deepEqual(canPay(berries(120), 3360, m, 52), { poor: null, doubt: null });
  assert.deepEqual(canPay(berries(120), 3300, m, 52), { poor: null, doubt: 'the 3300 they have may not be enough: it costs about 3360' }, 'the Princess\'s friends pay 5 % less');
  const read = cost => createMarket(map, { seen: { shops: { a: { name: 'Frisconar', room: 53, items: [{ name: 'elderberry', cost }] } } } });
  assert.equal(canPay(berries(120), 3500, read(30), 52).poor, 'it costs 3600 and they have 3500'); assert.equal(canPay(berries(120), 3500, read(29), 52).doubt, null);
  m.heard({ room: 53, merchant: 'Frisconar' }, [{ name: 'elderberry', cost: 31 }]); assert.equal(canPay(berries(120), 3500, m, 52).poor, 'it costs 3720 and they have 3500', 'heard on the last errand');
  // A shop nobody has a class for, and a thing nobody has a value for.
  assert.deepEqual(priceAt(null, 20), { price: 32, exact: false, least: 22, most: 40 }); assert.deepEqual(priceAt('TosApothecary', null), { price: null, exact: false });
  const dark = { sellers: () => [{ merchant: 'X', room: 1, ...priceAt('TosApothecary', null) }] };
  assert.deepEqual(canPay([{ name: 'odd thing', amount: 3 }], 50, dark, 1), { poor: null, doubt: 'the 50 they have may not be enough: nobody knows the price of odd thing' }); assert.equal(canPay([{ name: 'odd thing', amount: 3 }], 2, dark, 1).poor, 'it costs more than the 2 they have');
});
test('errand: with the price unknown it goes, and says that it may not be enough until the shop has told it', async () => {
  const w = setup({ purse: 500 }), sellers = w.orders.io.market.sellers, said = new Set(), heard = []; w.orders.io.market.heard = (p, items) => heard.push(`${p.merchant} ${items[0].cost}`); w.orders.io.market.sellers = (...a) => sellers(...a).map(s => ({ ...s, price: null, exact: false }));
  w.give(['a'], { kind: 'errand', what: 'buy', item: 'elderberry', amount: 20 }); for (let i = 0; i < 120 && w.state('a').order; i++) { said.add(w.state('a').order.detail); await w.run(1); }
  assert.deepEqual(heard, ['Frisconar 10']);
  assert.ok([...said].some(d => /may not be enough: nobody knows the price of elderberry$/.test(d)), [...said].join(' | ')); assert.ok(![...said].some(d => /^(buying|on the way back).*may not/.test(d))); assert.deepEqual([w.state('a').recent[0].state, w.state('a').recent[0].detail], ['done', 'bought 20 elderberry for 200']);
});

test('queue: three in order, each with its own time, and what comes next is shown', async () => {
  const w = setup(); w.thing(5, 'giant rat', 40, 10); w.give(['a'], { kind: 'go', room: 1, col: 30, row: 10 });
  w.give(['a'], { kind: 'go', room: 1, col: 38, row: 10 }, { mode: 'queue' }); w.give(['a'], { kind: 'attack', room: 1, target_id: 5, name: 'giant rat' }, { mode: 'queue' }); await w.run(1);
  assert.deepEqual(w.state('a').queued.map(q => [q.kind, q.title, q.to]), [['go', 'Go to Tos', { room: 1, col: 38, row: 10 }], ['attack', 'Attack the giant rat', { object_id: 5, name: 'giant rat' }]]);
  w.t += 200_000; await w.run(60, () => !w.state('a').order); assert.deepEqual(w.state('a').recent.map(r => r.state), ['done', 'done', 'done'], JSON.stringify(w.state('a').recent));
});

test('alerts: each once, hurt again only after it was well, and what was never seen is not lost', () => {
  const w = createAlerts(), row = (agent, hp, more = {}) => ({ agent, character: `Bot ${agent}`, driver: 'bot', room: { num: 101, name: 'Tos' }, health: { value: hp, max: 100 }, alerts: [], ...more }), gone = { driver: 'offline', health: null, room: null, alerts: [{ kind: 'lost' }] };
  const kinds = () => w.list().map(e => `${e.agent}-${e.kind}`);
  w.note([row('t4', 100), row('t9', null, { ...gone })], 1000); w.note([row('t4', 29), row('t9', null, gone)], 5000); assert.deepEqual(kinds(), ['t4-hurt']); assert.deepEqual(w.list()[0], { id: 't4-hurt-5000', agent: 't4', kind: 'hurt', at: 5000, room: { num: 101, name: 'Tos' }, text: 'Bot t4 is badly hurt in Tos' });
  for (const [hp, n] of [[25, 1], [45, 1], [28, 1], [51, 1], [29, 2]]) { w.note([row('t4', hp)], 6000 + n * hp); assert.equal(kinds().length, n, `${hp}`); }
  w.note([row('t4', null, gone)], 9000); w.note([row('t4', null, gone)], 10500); w.note([row('t4', null, gone)], 12500); assert.deepEqual(kinds().slice(2), ['t4-lost']);
  w.note([row('t4', 90)], 13000); w.note([row('t4', 60, { room: { num: 1, name: 'Underworld' } })], 14000); w.note([row('t4', 60, { room: { num: 1, name: 'Underworld' } })], 15000); assert.deepEqual(kinds().slice(3), ['t4-dead']); assert.equal(w.list().at(-1).room.num, 101);
  const stuck = { alerts: [{ kind: 'stuck', text: 'lost sight of you' }] }; w.note([row('t5', 90, stuck)], 16000); w.note([row('t5', 90, stuck)], 17000); assert.deepEqual(kinds().slice(4), ['t5-stuck']);
  for (let i = 0; i < 40; i++) { w.note([row('t6', 10)], 20000 + i * 10); w.note([row('t6', 90)], 20005 + i * 10); } assert.equal(w.list().length, 20); assert.equal(new Set(w.list().map(e => e.id)).size, 20);
});

test('alerts: a bot whose own process went quiet is lost within three seconds, though the roster still shows it', () => {
  const w = createAlerts(), row = { agent: 't4', character: 'Bot t4', driver: 'bot', room: { num: 101, name: 'Tos' }, health: { value: 90, max: 100 }, alerts: [] };
  for (let t = 1000; t <= 5000; t += 500) w.note([row], t, { t4: t - 100 }); assert.deepEqual(w.list(), []);
  for (let t = 5500; t <= 9000; t += 500) w.note([row], t, { t4: 4900 }); assert.deepEqual(w.list().map(e => [e.kind, e.at]), [['lost', 7000]]);
  w.note([row], 9500, { t4: 9400 }); w.note([row], 40_000, { t4: 9400 }); assert.equal(w.list().length, 1, 'nobody looked for half a minute: that is not silence');
});
test('alerts: one on the way back is not lost: a keeper replaced, a seat that ended, a new broker; one that never comes is', () => {
  const row = { agent: 't4', character: 'Bot t4', driver: 'bot', room: { num: 101, name: 'Tos' }, health: { value: 90, max: 100 }, alerts: [] }, gone = { ...row, driver: 'offline', room: null, health: null, alerts: [{ kind: 'lost', text: 'no contact' }] };
  const feed = (w, r, from, to, contact, more) => { for (let t = from; t <= to; t += 500) w.note([{ ...r }], t, { t4: contact === 'now' ? t : contact }, more); return w.list().length; };
  let w = createAlerts(); feed(w, row, 1000, 5000, 'now');
  assert.equal(feed(w, row, 5500, 15_000, 5000, { coming: ['t4'] }) + feed(w, gone, 15_500, 40_000, 5000, { coming: ['t4'] }) + feed(w, row, 40_500, 41_500, 5000), 0, 'its old silence is not counted when it is back');
  assert.equal(feed(w, row, 42_000, 50_000, 'now'), 0); assert.equal(feed(w, row, 50_500, 53_000, 50_000), 1, 'and the next drop is told as ever');
  w = createAlerts(); feed(w, row, 1000, 5000, 'now'); assert.equal(feed(w, gone, 5500, 130_000, 5000, { coming: ['t4'] }), 0); assert.equal(feed(w, gone, 130_500, 140_000, 5000, { coming: ['t4'] }), 1, 'not for ever');
  w = createAlerts(); feed(w, row, 1000, 5000, 'now', { broker: 1 }); assert.equal(feed(w, gone, 5500, 25_000, null, { broker: 2 }), 0); feed(w, row, 25_500, 27_000, 'now', { broker: 2 });
  assert.equal(feed(w, gone, 27_500, 30_000, 27_000, { broker: 2 }), 1, 'found, and then lost');
});
test('alerts: the row of one who is lost turns offline with the event, and back with its contact, not before', () => {
  const w = createAlerts(), row = () => ({ agent: 't4', character: 'Bot t4', driver: 'bot', room: { num: 101, name: 'Tos' }, at: { col: 1, row: 1 }, object_id: 4, health: { value: 200, max: 200 }, alerts: [] });
  const at = (t, contact, more) => { const r = row(); w.note([r], t, { t4: contact }, more); return [r.driver, r.health?.value ?? null, r.room?.num ?? null, r.alerts.map(a => a.kind).join(), w.list().length].join(' '); }, here = 'bot 200 101  ';
  assert.equal(at(1000, 1000), here + 0); assert.equal(at(2000, 2000), here + 0); assert.equal(at(3500, 2000), here + 0); assert.equal(at(4100, 2000), 'offline   lost 1');
  assert.equal(at(9000, 2000), 'offline   lost 1', 'seldom asked: lost all the same'); assert.equal(at(9500, 2000, { coming: ['t4'] }), 'offline   lost 1', 'a new keeper starts: not there yet'); assert.equal(at(10_000, 9900), here + 1);
  assert.equal(at(10_500, 9900, { gone: ['t4'] }), here + 1); assert.equal(at(11_000, 9900, { gone: ['t4'] }), 'offline   lost 2', 'its process ended: a second is enough');
  at(12_000, 12_000); assert.equal(at(13_500, 12_000, { gone: ['t4'], coming: ['t4'] }), here + 2);
});
test('alerts: a keeper that is only busy has eight seconds; one that says it is out, or has ended, is told at once', () => {
  const row = { agent: 't4', character: 'Bot t4', driver: 'bot', room: { num: 101, name: 'Tos' }, health: { value: 90, max: 100 }, alerts: [] };
  // Asked every 400 ms, last heard at 1000: after how long is it lost?
  const after = more => { const w = createAlerts(); for (let t = 1000; t <= 12_000; t += 400) { w.note([{ ...row }], t, { t4: 1000 }, more); if (w.list().length) return t - 1000; } return null; };
  const busy = after({ gone: [], out: [] }); assert.ok(busy >= 8000 && busy < 8800, `busy: ${busy}`);
  assert.ok(after({ gone: [], out: ['t4'] }) <= 2000); assert.ok(after({ gone: ['t4'], out: [] }) <= 1400); assert.ok(after({}) < 2800, 'an older broker');
  assert.equal(after({ gone: [], out: ['t4'], coming: ['t4'] }), null, 'on its way back');
});
test('talk: which words are orders, and whom they are for', () => {
  for (const [said, kind] of [['Follow me!', 'follow'], ['please follow me', 'follow'], ['stop', 'stand_down'], ['As you were.', 'stand_down'], ['hold here', 'hold'], ['attack my target', 'attack'], ['heal me please', 'heal'], ['rest', 'rest'], ['Retreat!!', 'retreat'],
    ['do not follow me', null], ['he said follow me', null], ['give me all your money', null], ['', null], ['attack Mallory', null]]) assert.equal(heardOrder(said), kind, said);
  assert.deepEqual(addressed('Kermit, follow me', ['Kermit', 'Fozzie Bear']), { to: 'Kermit', rest: 'follow me' }); assert.equal(addressed('fozzie stop', ['Fozzie Bear']).to, 'Fozzie Bear'); assert.equal(addressed('kermits', ['Kermit']).to, null);
  assert.deepEqual(addressed('Lab Two, stop', ['Lab One', 'Lab Two']), { to: 'Lab Two', rest: 'stop' }); assert.equal(addressed('Lab, stop', ['Lab One', 'Lab Two']).to, null);
});
test('talk: the leader is obeyed and answered; a stranger is neither; only the one that was named', async () => {
  const w = setup(); w.bot('b', 12, 12, { name: 'Kermit' }); w.bots.a.name = 'Fozzie';
  w.orders.io.leads = () => ['a', 'b'].map(agent => ({ agent, character: w.bots[agent].name, lease: `lease-of-${agent}`, pid: PID, owner: 'Anna' }));
  w.say('follow me'); await w.run(2); assert.equal(w.state('a').order, null, 'said before the lead began');
  w.say('follow me', { from: 'Mallory' }); await w.run(3); assert.equal(w.state('a').order, null); assert.equal(w.sent('say').length, 0);
  w.say('Kermit, follow me'); await w.run(4); assert.equal(w.state('b').order.kind, 'follow'); assert.equal(w.state('b').order.leader, 'Anna'); assert.equal(w.state('a').order, null); assert.equal(w.sent('say').length, 1);
  assert.deepEqual([w.orders.talk.list().length, w.orders.talk.list()[0].agent, w.orders.talk.list()[0].from], [1, 'b', 'Kermit']);
  w.say('hold here'); await w.run(4); assert.deepEqual(['a', 'b'].map(a => w.state(a).order.kind), ['hold', 'hold']);
  const n = w.sent('say').length; w.say('nice weather'); await w.run(3); assert.equal(w.sent('say').length, n + 1, 'one of them says that it heard');
  w.say('stop', { channel: 'group-one', to: ['a'] }); await w.run(4); assert.equal(w.state('a').order, null); assert.equal(w.state('b').order.kind, 'hold'); assert.deepEqual([w.sent('say').at(-1)[1].type, w.sent('say').at(-1)[1].to], ['tell', 'Anna']);
  w.bots.b.spells = ['minor heal']; w.bots.b.pack = { herb: 4 }; w.say('heal me'); await w.run(8); assert.equal(w.sent('cast').length, 1); assert.equal(w.sent('cast')[0][1].agent, 'b');
});

test('talk: a bot that is handed back obeys and answers nobody, and nothing asks for it any more', async () => {
  const lead = (w, owner = 'Anna', n = '') => ({ agent: 'a', character: 'Bot-a', lease: `lease-of-a${n}`, pid: PID, owner, until: w.t + 30_000 });
  const ended = async (w, why) => {
    const said = w.sent('say').length, asked = w.asked; w.say('follow me'); w.say('stop', { channel: 'dm' }); await w.run(20);
    assert.equal(w.state('a').order, null, why); assert.equal(w.sent('say').length, said, `${why}: it answered`); assert.ok(w.asked - asked <= 1, `${why}: asked ${w.asked - asked} times`); assert.equal(w.orders.active, false, `${why}: something still runs`); assert.equal(w.state('a').stance, null);
  };
  const start = async () => { const w = setup(); let row = lead(w); w.lead = r => { row = r; }; w.asked = 0; const hears = w.orders.io.hears; w.orders.io.hears = (...a) => { w.asked++; return hears(...a); }; w.orders.io.leads = () => row ? [row] : [];
    w.give(['a'], { kind: 'stance', stance: 'defensive' }); await w.run(3); w.say('hold here'); await w.run(4); assert.equal(w.state('a').order.kind, 'hold'); w.give(['a'], { kind: 'stand_down' }); await w.run(3); return w; };
  let w = await start(); w.lead(null); await ended(w, 'given back, or run out');
  w = await start(); w.lost.add('a'); await w.run(4); await ended(w, 'lost at the harness, though the gateway still lists it');
  // Somebody else leads it now, through another gateway: his orders are not known here, and Anna is nobody.
  w = await start(); w.owner = 'Bob'; await w.run(4); await ended(w, 'replaced');
  // Without a list of leases (a lease that never came through here), the harness alone says it.
  w = await start(); w.orders.io.leads = undefined; w.give(['a'], { kind: 'stand_down' }); await w.run(2); w.lost.add('a'); await w.run(4); await ended(w, 'released elsewhere');
  // Led again: what was said in between is no order, and the new leader's word counts.
  w = await start(); w.lead(null); await w.run(2); w.say('follow me'); w.lead(lead(w, 'Anna', '')); await w.run(4); assert.equal(w.state('a').order, null); w.say('hold here'); await w.run(4); assert.equal(w.state('a').order.kind, 'hold');
});
test('an order under a lease that somebody else has replaced ends, and says so', async () => {
  const w = setup(); w.orders.io.leads = () => [{ agent: 'a', character: 'Bot-a', lease: 'lease-of-a', pid: PID, owner: 'Anna', until: w.t + 30_000 }]; w.give(['a'], { kind: 'hold' }); await w.run(5); w.owner = 'Bob'; assert.deepEqual(await w.end('a', 6), ['lease-ended', 'somebody else leads them now']);
});

test('the roster: stance, place, purse and where to', async () => {
  const w = setup({ purse: 120 }); w.give(['a'], { kind: 'stance', stance: 'defensive' }); w.give(['a'], { kind: 'go', room: 9 }); await w.run(2);
  const [row] = allyRoster(w.read(['a']), w.orders, { agents: ['a'] }); assert.deepEqual([row.stance, row.formation, row.purse, row.order.to], ['defensive', null, 120, { room: 9, col: null, row: null }]); assert.ok(!JSON.stringify(row).includes('lease-of'));
});

// ---------------------------------------------------------------- the counter and the trade window
test('commander_act: closed shapes; each act runs the tool that already has the rules', async () => {
  for (const bad of [{ do: 'attack' }, { do: 'buy', merchant: 5 }, { do: 'buy', merchant: 5, items: [{ name: 'x', amount: 0 }] }, { do: 'sell' }, { do: 'offer_take', revision: 1 }, { do: 'face', degrees: 400 }]) assert.ok(actProblem(bad), JSON.stringify(bad));
  const ran = [], tool = async (name, args) => { ran.push([name, args]); return {}; };
  await commanderAct({ agent: 't4', do: 'buy', merchant: 5, items: [{ name: 'x', amount: 2 }] }, { tool }); await commanderAct({ agent: 't4', do: 'sell', merchant: 5 }, { tool }); await commanderAct({ agent: 't4', do: 'bank' }, { tool });
  assert.deepEqual(ran.map(r => r[0]), ['shop', 'sell_all', 'bank']); assert.ok(!('ignore_loadout' in ran[1][1]) && !('keep' in ran[1][1]), 'the loadout and the keep list hold'); assert.deepEqual(ran[2][1], { agent: 't4', action: 'deposit', keep: 0 });
});
test('commander_act: the lease is looked at before everything that is sent, and never carries to another bot', async () => {
  let ok = true; const call = { agent: 't4', owner: 'commander:1', check: () => { if (!ok) throw new Error('lease expired'); } };
  await asCommander(call, async () => {
    assert.deepEqual(commanderArgs('t4', { a: 1 }), { a: 1, commander_by: 'commander:1' }); assert.deepEqual(commanderArgs('t5', { a: 1 }), { a: 1 });
    ok = false; await null; assert.throws(() => commanderArgs('t4', {}), /lease expired/);
  });
  assert.deepEqual(commanderArgs('t4', { a: 1 }), { a: 1 });
});
test('the trade window: answered with nothing, and only when it is still exactly that offer', async () => {
  const c = { rsc: new Map([[1, 'elderberry']]), inventory: [{ id: 3, nameRsc: 1, amount: 5 }], sent: [], counterOffer(items) { this.sent.push(items); }, cancelOffer() { this.sent.push('cancel'); this.trade = null; },
    trade: { role: 'recipient', withId: 50, withName: 'Anna', revision: 4, ours: [], theirs: [{ id: 9, name: 'elderberry', amount: 10 }] } };
  let led = true; const env = { client: c, submit: async (k, fn) => fn(), check: () => { if (!led) throw new Error('no longer led'); } }, at = await allyKeeperAct({ op: 'offer_status' }, env), take = more => allyKeeperAct({ op: 'offer_take', revision: 4, with_id: 50, items: at.trade.items, ...more }, env);
  assert.deepEqual(at.pack, { elderberry: 5 }); assert.ok(c.tradeHeldUntil > Date.now(), 'the bot itself leaves this trade alone');
  for (const other of [{ revision: 3 }, { with_id: 51 }, { items: [{ id: 9, name: 'elderberry', amount: 11 }] }]) assert.equal((await take(other)).taken, false);
  led = false; await assert.rejects(take()); led = true; assert.deepEqual(c.sent, []);
  assert.equal((await take()).taken, true); assert.deepEqual(c.sent, [[]]);
  assert.equal((await allyKeeperAct({ op: 'offer_cancel', revision: 9 }, env)).cancelled, false); assert.equal((await allyKeeperAct({ op: 'offer_cancel', revision: 4 }, env)).cancelled, true);
});
