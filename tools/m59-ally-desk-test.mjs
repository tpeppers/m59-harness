#!/usr/bin/env node
// Leading bots from the game client: who may, what the words mean, which broker calls go out, and what
// the client's file then says. A pretend broker behind `fetch`, the real gateway checks and order book.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { createAllyDesk, heldLease, parseOrderLine } from './m59-ally-desk.mjs';
import { createAlliesProvider } from './plans/allies.mjs';
import { enc, parsePlanRequest, renderPlanView, runRequest, gatherEntries } from './m59-plan-desk.mjs';

const GAME = { host: '127.0.0.1', port: 5959 }, WIRE = { room_resource_id: 7, room_security_u32: 99 };
class Broker {
  constructor() {
    this.calls = []; this.leases = new Map(); this.pilot = [{ agent: 'me', pid: 500, alive: true, human_held: true, binding: 'pid' }]; this.refuse = {}; this.pid = 1234;
    this.bots = { t1: { character: 'Kermit', id: 11, room: 200, col: 5, row: 5, hp: 90 }, t2: { character: 'Miss Piggy', id: 12, room: 200, col: 9, row: 9, hp: 50 }, t3: { character: 'Gonzo', id: 13, room: 300, col: 2, row: 2, hp: 80 } };
    this.floor = [{ id: 70, name: 'giant rat', is_player: false, can: ['attack'], col: 6, row: 5 }, { id: 71, name: 'Mace', is_player: false, can: ['get'], col: 9, row: 8 }, { id: 80, name: 'Stranger', is_player: true, can: [], col: 7, row: 7 }];
    this.fetch = async (url, init) => {
      const u = new URL(url), json = v => ({ ok: true, status: 200, json: async () => v });
      if (u.pathname === '/health') return json(this.health());
      if (u.pathname === '/rts/v1/read') { this.reads = (this.reads ?? 0) + 1; return json(this.read(u.searchParams.getAll('agent'))); }
      if (u.pathname === '/rts/v1/vitals') { this.asked = u.searchParams.getAll('agent'); return json({ broker_pid: this.pid, vitals: Object.fromEntries(this.asked.map(a => [a, { health: { value: this.bots[a].hp, max: 100 }, mana: null, vigor: null, seen_at: Date.now() }])) }); }
      const { params } = JSON.parse(init.body); this.calls.push([params.name, params.arguments]);
      let value; try { value = this.tool(params.name, params.arguments); } catch (e) { return json({ result: { isError: true, content: [{ type: 'text', text: e.message }] } }); }
      return json({ result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });
    };
  }
  health() { const s = ['me', ...Object.keys(this.bots)]; return { pid: this.pid, fleet: 'lab', game_server: GAME, sessions: s, session_game_servers: Object.fromEntries(s.map(a => [a, GAME])) }; }
  read(agents) {
    const of = f => Object.fromEntries(agents.map(a => [a, f(this.bots[a], a)]));
    return { schema: 'm59-broker-rts-read/v1', read_only: true, observed_at: new Date().toISOString(), sequence: `${Date.now()}-${this.pid}`, health: this.health(), agents, ...(this.people ? { people: this.people } : {}), equipment: {}, inventory: {}, commerce: {}, commander: { enabled: true },
      looks: of(b => ({ room: { num: b.room, name: `Room ${b.room}` }, room_wire: b.room === 200 || b.room > 1000 ? WIRE : { room_resource_id: 8, room_security_u32: 100 }, you: { object_id: b.id, col: b.col, row: b.row },
        vitals: { health: { value: b.hp, max: 100 }, mana: { value: 5, max: 20 }, vigor: { value: 80, max: 200 } }, objects: b.room === 200 ? this.floor : [] })),
      spells: of(b => b.id === 11 ? [{ id: 1, name: 'minor heal', targets: 1 }, { id: 2, name: 'light', targets: 0 }] : [{ id: 3, name: 'fireball', targets: 1 }]),
      control: of((b, a) => this.seated === a ? { lease_state: 'blocked', holder: 'person', blocked_reason: 'agent is being played by a local Meridian client' } : ({ lease_state: [...this.leases.values()].includes(a) ? 'active' : 'available', lease_id: 'x' })), fleet: { fleet: agents.map(a => ({ agent: a, character: this.bots[a].character, autopilot: { running: true } })) } };
  }
  tool(name, a) {
    if (name === 'pilot') return { piloted: this.pilot };
    if (name === 'chat' && this.chat) return { seq: { [a.agent]: this.chat.length }, messages: a.since ? this.chat.slice(a.since) : [] };
    if (name === 'commander_lease') {
      const agent = a.agents[0].agent;
      if (a.action === 'acquire') { if (this.refuse[agent]) return { agents: [{ agent, granted: false, blocked_reason: this.refuse[agent] }] }; const t = `m59l_lease_for_${agent}`; this.leases.set(t, agent); return { lease_token: t, owner: a.owner, broker_pid: a.broker_pid, agents: [{ ...a.agents[0], granted: true }] }; }
      if (a.action === 'release') this.leases.delete(a.lease_token);
      return { agents: [{ agent, granted: this.leases.has(a.lease_token) }] };
    }
    if (name === 'move_intent') { this.bots[a.agent].col = a.col; this.bots[a.agent].row = a.row; }
    if (name === 'tactical_status') return { state: 'running' };
    if (this.bots[a.agent] && a.action === 'take') this.floor = this.floor.filter(o => o.id !== a.target);
    return { accepted: true, started_at: 1 };
  }
  sent(name) { return this.calls.filter(([t]) => t === name).map(([, a]) => a); }
}
const AGENTS = ['me', 't1', 't2', 't3'].map(agent => ({ agent }));
function world({ pid = 500, ...client } = {}) {
  const broker = new Broker(), provider = createAlliesProvider({ fleet: 'lab', fetchImpl: broker.fetch, autoTick: false, loadMap: () => ({ rooms: { 200: { num: 200, rows: 60, cols: 60, roo: { security: 99 } } } }), log: () => {} });
  const st = { messages: [] };
  const ctx = () => ({ fleet: 'lab', agents: AGENTS, desk: st, log: () => {}, client: { agent: 'me', pid, character: 'Leader', player_id: 10, visible: true, room: [{ id: 80, name: 'Stranger' }], target: null, groups: [{ name: 'tanks', members: ['kermit', 'Somebody Else'] }], place: { resource: 7, security: 99, col: 8, row: 8 }, ...client } });
  const w = { broker, provider, st, client,
    async say(line) { const c = ctx(); return runRequest({ entry: 'ally.line', args: { line } }, await gatherEntries([w.provider], c), c); },
    async menu(args) { const c = ctx(); return runRequest({ entry: 'ally.order', args }, await gatherEntries([w.provider], c), c); },
    async rows() { const c = ctx(); await provider.entries(c); await new Promise(r => setTimeout(r, 30)); await provider.entries(c); return st.allies; } };
  return w;
}
const ready = async options => { const w = world(options); await w.rows(); return w; };

test('a bot in the twin room of Hazar or Raza is not here; one in my own is', async () => {
  for (const [mine, bot, here] of [[1011, 1011, true], [1001, 1011, false], [null, 1011, false], [null, 200, true]]) {
    const w = world(); w.broker.bots.t1.room = bot; w.broker.bots.t2.room = 300;
    w.broker.people = mine ? [{ agent: 'me', room: { num: mine } }] : [];
    assert.equal((await w.rows()).find(r => r.agent === 't1').here, here, `${mine} and ${bot}`);
  }
});

test('words: who, which order, what', () => {
  const names = ['Kermit', 'Miss Piggy', 'Gonzo', 't1', 'tanks'], p = s => { const { who, kind, ...rest } = parseOrderLine(s, names); return [who.join('+'), kind, rest]; };
  assert.deepEqual(p('all follow'), ['all', 'follow', {}]);
  assert.deepEqual(p('follow me'), ['all', 'follow', {}]);
  assert.deepEqual(p('Miss Piggy attack all Giant Rats'), ['miss piggy', 'attack_all', { name: 'giant rats' }]);
  assert.deepEqual(p('kermit, gonzo take the mace'), ['kermit+gonzo', 'take', { name: 'mace' }]);
  assert.deepEqual(p('ker attack'), ['kermit', 'attack', {}]);
  assert.deepEqual(p('tanks go 38'), ['tanks', 'go', { room: 38 }]);
  assert.deepEqual(p('fleet go here'), ['fleet', 'go', {}]);
  assert.deepEqual(p('gonzo cast create food'), ['gonzo', 'cast', { spell: 'create food' }]);
  assert.deepEqual(p('gonzo cast bless on miss piggy'), ['gonzo', 'cast', { spell: 'bless', at: 'miss piggy' }]);
  assert.deepEqual(p('all as you were'), ['all', 'stand_down', {}]);
  assert.deepEqual(p('heal me'), ['all', 'heal', {}]);
  assert.deepEqual(p('kermit safety off'), ['kermit', 'safety', { on: false }]); assert.throws(() => p('all safety'), /safety on, or safety off/);
  assert.throws(() => p('Nobody follow'), /nobody here is called "nobody"/);
  assert.throws(() => p('kermit dance'), /order <name/);
  assert.throws(() => p('all go home'), /go where/);
  assert.throws(() => p('kermit rest a while'), /means nothing here/);
  assert.throws(() => p(''), /order <name/);
});

test('only the person the broker sees playing, from that very client', async () => {
  for (const [change, words] of [[b => { b.pilot = []; }, /does not see you playing/], [b => { b.pilot[0].pid = 501; }, /another client/], [b => { b.pilot[0].human_held = false; }, /Keeper has the controls/], [b => { b.pilot[0].alive = false; }, /does not see you/]]) {
    const w = world(); change(w.broker);
    assert.deepEqual(await w.rows(), []);
    const r = await w.say('all follow'); assert.equal(r.ok, false); assert.match(r.message, words);
    assert.equal(w.broker.sent('commander_lease').length, 0);
  }
  const remote = world({ pid: 8_000_000_000_500 }); remote.broker.pilot[0].binding = 'lease'; assert.equal((await remote.rows()).length, 3);   // through the relay
  const stranger = world({ agent: null }); assert.match((await stranger.say('all follow')).message, /not in the fleet/);
});

test('everyone is who is here; fleet is every bot; groups and names; each on a lease of its own', async () => {
  const w = await ready();
  const r = await w.say('all follow'); assert.deepEqual([r.ok, r.message], [true, 'follow me: Kermit, Miss Piggy']);
  assert.deepEqual(w.broker.sent('commander_lease').map(a => [a.action, a.agents.map(x => x.agent).join(), a.interrupt_own_trip, a.pause_scripts]), [['acquire', 't1', true, true], ['acquire', 't2', true, true]]);
  assert.match((await w.say('fleet follow')).message, /Kermit, Miss Piggy, Gonzo/);
  assert.match((await w.say('tanks hold')).message, /^hold here: Kermit$/);
  w.broker.refuse.t3 = 'agent is busy: supply'; const q = await ready(); q.broker.refuse.t3 = 'agent is busy: supply';
  assert.deepEqual(await q.say('gonzo rest'), { ok: false, message: 'Gonzo: they are busy with something else' });
  const far = await ready({ place: { resource: 1, security: 1, col: 1, row: 1 } });
  assert.match((await far.say('all follow')).message, /no bots are in this room/);
});

test('a clicked creature, a clicked item, a spot; never a player', async () => {
  const w = await ready();
  assert.match((await w.menu({ who: 'all', order: 'attack', id: '70', name: 'giant rat' })).message, /^attack giant rat: Kermit, Miss Piggy$/);
  assert.match((await w.menu({ who: 'all', order: 'take', id: '71', name: 'Mace' })).message, /^take Mace: Miss Piggy$/);        // the nearest one goes
  assert.match((await w.menu({ who: 't1', order: 'go', col: '4', row: '3' })).message, /^go there: Kermit$/);
  const leased = w.broker.sent('commander_lease').length;
  for (const args of [{ order: 'attack', id: '80', name: 'Stranger' }, { order: 'attack_all', id: '80', name: 'Stranger' }]) assert.match((await w.menu({ who: 'all', ...args })).message, /for creatures, not for players/);
  assert.match((await w.menu({ who: 'all', order: 'go', col: '4' })).message, /both column and row/);
  assert.match((await w.menu({ who: 'all', order: 'dance' })).message, /not one of the offered/);
  assert.equal(w.broker.sent('commander_lease').length, leased);
  assert.match((await w.say('all attack all giant rats')).message, /^attack all giant rat: /);     // the game's own word
  assert.match((await w.say('all attack dragon')).message, /no dragon here/);
});

test('my target, and those who fight beside me', async () => {
  const w = await ready({ target: { id: 70, name: 'giant rat' } });
  assert.match((await w.say('kermit attack')).message, /^attack giant rat: Kermit$/);
  assert.match((await w.say('kermit assist')).message, /^fight beside me: Kermit$/);
  const mine = await ready({ target: { id: 80, name: 'Stranger' } });
  assert.match((await mine.say('kermit attack')).message, /not for players/);
});

test('healing and spells: who knows them, and at whom', async () => {
  const w = await ready();
  assert.match((await w.say('all heal me')).message, /^heal: Kermit {2}\| {2}Miss Piggy: knows no healing spell$/);
  assert.match((await w.say('kermit cast light')).message, /^cast light: Kermit$/);
  assert.match((await w.say('miss piggy cast fireball')).message, /needs a target/);
  assert.match((await w.menu({ who: 't2', order: 'cast', spell: 'fireball', id: '80', name: 'Stranger' })).message, /^cast fireball: Miss Piggy$/);   // the caster's own safety decides, on the server
});

test('an order runs, its end is told, and as you were hands the bot back', async () => {
  const broker = new Broker(), desk = createAllyDesk({ fleet: 'lab', fetchImpl: broker.fetch, autoTick: false, log: () => {}, loadMap: () => ({ rooms: {} }) }), st = {};
  const ctx = { agents: AGENTS, desk: st, client: { agent: 'me', pid: 500, character: 'Leader', player_id: 10, visible: true, room: [], target: null, groups: [], place: { resource: 7, security: 99, col: 8, row: 8 } } };
  assert.equal((await desk.order(ctx, { line: 'kermit go here' })).ok, true);
  for (let i = 0; i < 8; i++) await desk.tick();
  const move = broker.sent('move_intent')[0]; assert.deepEqual([move.agent, move.col, move.row, move.lease_token], ['t1', 8, 8, 'm59l_lease_for_t1']);
  assert.deepEqual(st.notices.map(n => [n.ok, n.text]), [[true, 'Kermit: arrived']]);
  desk.see(ctx); await desk.settle();
  const [k] = desk.view(desk.see(ctx)); assert.deepEqual([k.name, k.led, k.here, k.order, k.health.value], ['Kermit', true, true, 'waiting for orders', 90]);
  broker.bots.t1.hp = 20; desk.people.get('me').readAt = 0; desk.see(ctx); await desk.settle(); await desk.tick(); await desk.tick();
  assert.deepEqual(st.notices.slice(1).map(n => [n.ok, n.text]), [[false, 'Kermit: BADLY HURT']]);
  assert.match((await desk.order(ctx, { line: 'all stop' })).message, /^as you were: Kermit$/);
  for (let i = 0; i < 4; i++) await desk.tick();
  assert.equal(broker.leases.size, 0); assert.equal(st.notices.length, 2);
  assert.match((await desk.order(ctx, { line: 'kermit stop' })).message, /not under your orders/);
});

test('a client that closes, or a person who gives up the controls, keeps nobody', async () => {
  let t = Date.now(); const broker = new Broker(), desk = createAllyDesk({ fleet: 'lab', fetchImpl: broker.fetch, autoTick: false, log: () => {}, loadMap: () => ({ rooms: {} }), now: () => t });
  const ctx = { agents: AGENTS, desk: {}, client: { agent: 'me', pid: 500, character: 'Leader', player_id: 10, visible: true, room: [], target: null, groups: [], place: { resource: 7, security: 99, col: 8, row: 8 } } };
  broker.read = (r => a => { const x = r(a); return { ...x, sequence: `${t}-1234` }; })(broker.read.bind(broker));
  await desk.order(ctx, { line: 'all follow' }); assert.equal(broker.leases.size, 2);
  await desk.tick(); assert.equal(broker.leases.size, 2);
  t += 8_000; desk.see(ctx); await desk.settle(); await desk.tick(); assert.equal(broker.sent('commander_lease').filter(a => a.action === 'heartbeat').length, 2);
  t += 11_000; await desk.tick(); assert.equal(broker.leases.size, 0, 'closed');
  desk.see(ctx); await desk.settle(); await desk.order(ctx, { line: 'all follow' }); assert.equal(broker.leases.size, 2);
  broker.pilot[0].human_held = false; t += 4_000; desk.see(ctx); await desk.settle(); await desk.tick(); assert.equal(broker.leases.size, 0, 'gave up the controls');
});

test('the files: protocol 3 carries all of it, older clients see none of it', () => {
  const now = Date.now(), text = v => [`M59PLANREQ\t${v}\t${now}\t500\t${enc('h:1')}\tacc\tLeader\t10\t1`, 'P\t7\t99\t8\t9', `T\t70\t${enc('giant rat')}`, `G\ttanks\tKermit,${enc('Miss Piggy')}`, 'END', ''].join('\n');
  const r = parsePlanRequest(text(3), now);
  assert.deepEqual([r.place, r.target, r.groups], [{ resource: 7, security: 99, col: 8, row: 9 }, { id: 70, name: 'giant rat' }, [{ name: 'tanks', members: ['Kermit', 'Miss Piggy'] }]]);
  assert.equal(parsePlanRequest(text(2), now), null);
  const allies = [{ agent: 't1', name: 'Kermit', driver: 'bot', room: 'Inn', here: true, led: false, object_id: 11, health: { value: 9, max: 10 }, mana: null, vigor: { value: 80, max: 200 }, order: '', alert: 'badly hurt', spells: [{ name: 'light', targets: 0 }] }];
  const view = v => renderPlanView({ version: v, pid: 500, ack: 0, entries: Array.from({ length: 300 }, (_, i) => ({ id: `e${i}`, title: 'x' })), allies, notices: [{ seq: 5, ok: true, text: 'Kermit: arrived' }] }).split('\n');
  const three = view(3); assert.equal(three.filter(l => l.startsWith('E\t')).length, 300);
  assert.ok(three.includes('B\tt1\tKermit\tbot\tInn\t1\t0\t11\t9\t10\t-\t-\t80\t200\t\tbadly%20hurt')); assert.ok(three.includes('X\tt1\tlight\t0')); assert.ok(three.includes('S\t5\t1\tKermit%3A%20arrived'));
  const same = renderPlanView({ version: 3, pid: 1, ack: 0, entries: ['e1', 'e2'].map(id => ({ id, title: 'x', args: [{ id: 'who', type: 'choice', options: [{ value: 'a' }, { value: 'b' }] }] })) }).split('\n');
  assert.equal(same.filter(l => l.startsWith('O\t')).length, 2); assert.ok(same.includes('U\te2\twho\te1\twho'));
  const two = view(2); assert.equal(two.filter(l => l.startsWith('E\t')).length, 256); assert.ok(!two.some(l => /^[BXS]\t/.test(l)));
});

// ---- protocol 4
const CORA = () => ({ agent: 'p-0123456789ab', character: 'Cora', driver: 'person', askable: true, shared: { pack: true, vault: false, abilities: false, vitals: false }, room: { num: 200, name: 'Inn' }, seen_at: Date.now(), order: null, recent: [] });
function four(change = () => {}, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'm59-desk4-')); writeFileSync(join(dir, 'token'), 'key');
  const broker = new Broker(), cora = CORA(), asked = [], plain = broker.fetch; broker.down = false; change(broker, cora);
  broker.fetch = async (url, init) => {
    const u = new URL(url), json = (v, status = 200) => ({ ok: status < 400, status, json: async () => v });
    if (broker.down) throw new TypeError('fetch failed');
    if (u.pathname === '/health') return json({ ...broker.health(), person_orders: { token_file: join(dir, 'token') } });
    if (u.pathname === '/orders/v1/ask') { const b = JSON.parse(init.body); asked.push(b); cora.order = { order_id: b.id, agent: b.agent, kind: b.order.kind, state: 'asked', detail: 'asked' }; return json({ order: cora.order }); }
    if (u.pathname === '/rts/v1/ally-detail') return json({ agent: u.searchParams.get('agent'), driver: 'bot', vitals: { state: 'known', at: 5 }, pack: { state: 'known', at: 5, items: [{ id: 1, name: 'giant mace', amount: 1, worn: true }, { id: 2, name: 'herb', amount: 30, worn: null }] },
      vault: { state: 'never-read', at: null }, abilities: { state: 'known', at: 6, skills: [{ name: 'dodge', percent: 41 }], spells: [], gains: [{ kind: 'skill', name: 'dodge', from: 40, to: 41, at: 7 }] } });
    if (u.pathname === '/rts/v1/read') { const v = broker.read(u.searchParams.getAll('agent')); v.inventory = { t1: [], t2: [{ id: 2, name: 'Herb', amount: 30 }], t3: [{ id: 3, name: 'Herb', amount: 3 }] }; if (u.searchParams.has('people')) v.people = [structuredClone(cora), ...(broker.me ? [broker.me] : [])]; return json(v); }
    return plain(url, init);
  };
  let now = Date.now(); const provider = createAlliesProvider({ fleet: 'lab', fetchImpl: broker.fetch, autoTick: false, log: () => {}, now: () => now, loadMap: () => JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url))), ...options });
  const st = { messages: [] }, client = { version: 4, agent: 'me', pid: 500, character: 'Leader', player_id: 10, visible: true, room: [], target: null, groups: [], queries: [], vitals: { health: { value: 7, max: 9 } }, place: { resource: 7, security: 99, col: 8, row: 8 } };
  const ctx = () => ({ fleet: 'lab', dir, substrate: dir, harness: dir, agents: AGENTS, desk: st, log: () => {}, client });
  return { broker, cora, asked, st, client, dir, tick: ms => { now += ms; },
    async pass() { const c = ctx(); await provider.entries(c); await new Promise(r => setTimeout(r, 30)); return st; },
    async run(entry, args) { const c = ctx(); return runRequest({ entry, args }, await gatherEntries([provider], c), c); },
    ctx, file: (version = 4) => renderPlanView({ version, pid: 500, ack: 0, allies: st.allies, notices: st.notices, sheet: st.sheet }).split('\n'), end: () => rmSync(dir, { recursive: true, force: true }) };
}

test('people are in the list and are asked; what became of it is told once', async () => {
  const w = four(); await w.pass(); await w.pass();
  const row = w.file().find(l => l.startsWith('BX\tp-')); assert.equal(row, 'BX\tp-0123456789ab\t1\tp\t' + row.split('\t')[4] + '\t-\t-\t-\t-\t-');
  assert.deepEqual(await w.run('ally.line', { line: 'cora follow' }), { ok: true, message: 'follow me: Cora (asked)' });
  assert.deepEqual([w.asked[0].order, w.asked[0].from], [{ kind: 'follow', leader: 'Leader' }, 'Leader']); assert.equal(w.broker.sent('commander_lease').length, 0);
  assert.match((await w.run('ally.line', { line: 'cora, kermit hold' })).message, /^hold here: Cora \(asked\), Kermit$/); assert.equal(w.broker.sent('commander_lease').length, 1);
  w.cora.recent = [{ ...w.cora.order, state: 'declined', detail: 'said no' }]; w.cora.order = null; w.tick(3000); await w.pass(); await w.pass();
  assert.deepEqual(w.st.notices.map(n => [n.ok, n.text]), [[false, 'Cora: said no']]);
  w.cora.askable = false; assert.match((await w.run('ally.line', { line: 'cora follow' })).message, /Cora: takes no orders/); w.end();
});

test('bring: typed, one bot, the nearest that has it', async () => {
  const w = four(); await w.pass();
  assert.match((await w.run('ally.line', { line: 'fleet bring 5 herbs' })).message, /^bring me 5 Herb: Miss Piggy$/);
  assert.match((await w.run('ally.line', { line: 'all bring emerald' })).message, /none of them has emerald/);
  assert.match((await w.run('ally.order', { who: 't3', order: 'bring', name: 'herb', amount: '2' })).message, /^bring me 2 Herb: Gonzo$/); w.end();
});

test('the open page: a sheet, safe spots, places, my own settings, the link', async () => {
  const w = four(); w.client.queries = [{ what: 'detail', arg: 't1' }, { what: 'places', arg: 'barloque' }, { what: 'safe', arg: '' }, { what: 'runs', arg: '' }]; await w.pass(); await w.pass(); await w.pass();
  const f = w.file(), has = l => assert.ok(f.includes(l), l + '\n' + f.join('\n').slice(0, 3000));
  has('D\tt1\tpack\tknown\t5'); has('D\tt1\tvault\tnever-read\t-'); has('DI\tt1\tpack\t1\tgiant%20mace\t1\t1\t-'); has('DI\tt1\tpack\t2\therb\t30\t-\t-'); has('DA\tt1\tskill\tdodge\t41'); has('DG\tt1\tskill\tdodge\t40\t41\t7'); has('ME\t1\t-');
  assert.ok(f.some(l => /^K\tup\t\d+\t-$/.test(l))); assert.ok(f.some(l => /^Y\t\d+\t.*[Bb]arloque/.test(l))); assert.ok(f.some(l => l.startsWith('FH\tknown\t200')));
  assert.equal((await w.run('me.share', { vitals: 'true' })).message, 'others see: vitals'); await w.pass();
  const kept = JSON.parse(readFileSync(join(w.dir, 'share', 'me.json'))); assert.deepEqual([kept.character, kept.vitals, kept.pack, kept.own.health.value], ['Leader', true, false, 7]);
  await w.run('me.accept', { on: 'false' }); await w.pass(); assert.ok(w.file().includes('ME\t0\ts'));
  w.broker.down = true; w.tick(1500); await w.pass(); w.tick(2500); await w.pass(); await w.pass(); assert.ok(w.file().some(l => l.startsWith('K\tlost'))); w.end();
});

test('protocol 4 is read, and 3 has none of its rows', () => {
  const now = Date.now(), text = v => [`M59PLANREQ\t${v}\t${now}\t500\t${enc('h:1')}\tacc\tLeader\t10\t1`, 'Q\tdetail\tt4', 'Q\tplaces\t-', 'H\t7\t9\t1\t2\t-\t-', 'END', ''].join('\n'), r = parsePlanRequest(text(4), now);
  assert.deepEqual([r.queries, r.vitals.health, r.vitals.vigor], [[{ what: 'detail', arg: 't4' }, { what: 'places', arg: '' }], { value: 7, max: 9 }, null]); assert.equal(parsePlanRequest(text(3), now), null);
  assert.ok(!/^(BX|K|ME)\t/m.test(renderPlanView({ version: 3, pid: 1, ack: 0, allies: [], sheet: {} })));
});

test('a wound is on a visible client within a second, for the listed bots only, and the full read stays at two seconds', async () => {
  const broker = new Broker(), dir = mkdtempSync(join(tmpdir(), 'ally-bars-')), provider = createAlliesProvider({ fleet: 'lab', fetchImpl: broker.fetch, autoTick: false, log: () => {}, loadMap: () => ({ rooms: {} }) }), st = { messages: [] };
  const ctx = { fleet: 'lab', dir, substrate: dir, harness: dir, agents: AGENTS, desk: st, log: () => {}, client: { version: 4, agent: 'me', pid: 500, character: 'Leader', player_id: 10, visible: true, room: [], target: null, groups: [], queries: [], vitals: null, place: null } };
  await provider.entries(ctx); await new Promise(r => setTimeout(r, 60)); await provider.entries(ctx);
  const hp = () => st.allies.find(r => r.name === 'Miss Piggy').health?.value;
  assert.equal(hp(), 50); const reads = broker.reads, from = Date.now(); broker.bots.t2.hp = 12; let told = false;
  while (hp() !== 12 && Date.now() - from < 1500) { await new Promise(r => setTimeout(r, 50)); told = provider.live(ctx) || told; }
  assert.equal(hp(), 12); assert.ok(told, 'the file is written again'); assert.ok(Date.now() - from <= 1000, `${Date.now() - from}`);
  assert.deepEqual([...broker.asked].sort(), ['t1', 't2', 't3']); assert.ok(broker.reads - reads <= 1);
  ctx.client.visible = false; assert.equal(provider.live(ctx), false, 'nothing for a client that shows nothing'); rmSync(dir, { recursive: true, force: true });
});

// ---- protocol 5
/** The order layer, as the contract says it answers: a stand-in that keeps what it was sent. */
function five(answer = () => ({})) {
  const sent = [], lines = [], states = {};
  const book = { active: false, tick: async () => {}, state: a => states[a] ?? { order: null, queued: [], recent: [] }, talk: { list: () => lines } };
  const dispatchAlly = async (reader, allies, op, body) => { sent.push(body); const got = answer(body); if (got instanceof Error) throw got; return { orders: body.agents.map(agent => ({ agent })), ...got }; };
  const seen = [], createAlerts = () => { const events = []; return { note: rows => { seen.push(rows.map(r => r.agent)); for (const r of rows) if (r.health?.value === 50 && !events.length) events.push({ id: 't2-hurt-7', agent: r.agent, kind: 'hurt', at: 7, room: r.room, text: 'Miss Piggy is badly hurt' }); }, list: () => events }; };
  const w = four(() => {}, { makeOrders: () => book, dispatchAlly, makeAlerts: createAlerts }); let t = Date.now();
  w.client.version = 5; w.client.place.facing = 45;
  const sync = () => { const d = Date.now(); w.tick(d - t); t = d; };
  return Object.assign(w, { sent, lines, states, async say(line) { sync(); return w.run('ally.line', { line }); }, async menu(args) { sync(); return w.run('ally.order', args); }, last: () => sent.at(-1) });
}

test('a bot that drops offline is told within three seconds, while the list still shows it; one on the way back is not', async () => {
  let quiet = null, coming = [], t = Date.now();
  const x = four(() => {}, { fetchImpl: async (url, init) => { const u = new URL(url), r = await x.broker.fetch(url, init); if (!u.pathname.startsWith('/rts/v1/') || u.pathname.endsWith('detail')) return r;
    const v = await r.json(), at = Object.fromEntries(Object.keys(v.looks ?? v.vitals).map(a => [a, a === 't2' && quiet ? quiet : t])); v.coming = coming; if (v.looks) v.contact_at = at; else for (const a in v.vitals) v.vitals[a].seen_at = at[a]; return { ok: true, status: 200, json: async () => v }; } });
  x.client.version = 5; const go = async ms => { for (let i = 0; i < ms; i += 500) { x.tick(500); t += 500; await x.pass(); } }, lost = () => (x.st.sheet?.alerts ?? []).filter(e => e.kind === 'lost').map(e => e.agent);
  await go(4000); quiet = t; coming = ['t2']; await go(8000); assert.deepEqual(lost(), []); coming = []; quiet = null; await go(3000); assert.deepEqual(lost(), []);
  quiet = t; await go(3000); assert.deepEqual(lost(), ['t2']); await go(3000); assert.deepEqual(lost(), ['t2'], 'once');
  const row = () => { const r = x.st.allies.find(a => a.agent === 't2'); return [r.driver, r.here, r.health?.value ?? null]; }; assert.deepEqual(row(), ['offline', false, null]); quiet = null; await go(1000); assert.deepEqual(row(), ['bot', true, 50]); assert.equal(lost().length, 1); x.end();
});
test('a bot given back does not call for help, though nobody was ever given an order', async () => {
  const w = four(); const read = w.broker.read.bind(w.broker); w.broker.read = a => { const v = read(a); for (const r of v.fleet.fleet) if (r.agent === 't2') r.stalled = 'keeper stopped (mode goap)'; return v; };
  const help = () => w.st.allies.find(r => r.agent === 't2').alert; w.broker.seated = 't2'; await w.pass(); await w.pass(); w.broker.seated = null; w.tick(2500); await w.pass(); await w.pass(); assert.ok(!/needs help/.test(help()), help());
  for (let i = 0; i < 16; i++) { w.tick(2100); await w.pass(); } assert.match(help(), /needs help/, 'after half a minute it is meant'); w.end();
});
test('protocol 5: the words of the new orders', () => {
  const p = s => { const { who, kind, ...rest } = parseOrderLine(s, ['Kermit', 'Miss Piggy', 'tanks'], { version: 5 }); return [who.join('+'), kind, rest]; };
  for (const [line, ...want] of [
    ['kermit retreat', 'kermit', 'retreat', {}], ['all retreat to room 106', 'all', 'retreat', { room: 106 }], ['buff me', 'all', 'support', { what: 'buff' }], ['tanks gear up', 'tanks', 'equip', { what: 'best' }],
    ['kermit wear the Plate Armor', 'kermit', 'equip', { name: 'plate armor' }], ['kermit take off helmet', 'kermit', 'unequip', { name: 'helmet' }], ['kermit take helmet', 'kermit', 'take', { name: 'helmet' }],
    ['kermit use potion', 'kermit', 'use', { name: 'potion' }], ['all eat', 'all', 'eat', {}], ['kermit eat some bread', 'kermit', 'eat', { name: 'bread' }], ['kermit buy 20 herbs', 'kermit', 'errand', { what: 'buy', amount: 20, name: 'herbs' }],
    ['kermit bank', 'kermit', 'errand', { what: 'bank' }], ['kermit accept', 'kermit', 'receive', {}], ['kermit accept 100 shillings', 'kermit', 'receive', { shillings: 100 }], ['kermit accept 10 herbs', 'kermit', 'receive', { amount: 10, name: 'herbs' }],
    ['kermit give me 3 herbs', 'kermit', 'give', { amount: 3, name: 'herbs' }], ['all formation wedge', 'all', 'formation', { shape: 'wedge' }], ['form a line here', 'all', 'formation', { shape: 'line', here: true }],
    ['tanks passive', 'tanks', 'stance', { stance: 'passive' }], ['kermit say Hello  There, Friend', 'kermit', 'say', { text: 'Hello There, Friend' }], ['kermit tell miss piggy Come Here', 'kermit', 'say', { to: 'miss piggy', text: 'Come Here' }],
    ['kermit rest until recovered', 'kermit', 'rest', { until: 'recovered' }], ['all rest', 'all', 'rest', {}], ['one of tanks heal me', 'tanks', 'heal', { pick: 'one' }], ['one hold', 'all', 'hold', { pick: 'one' }], ['kermit then go 38', 'kermit', 'go', { mode: 'queue', room: 38 }],
  ]) assert.deepEqual(p(line), want, line);
  for (const [line, words] of [['kermit formation circle', /line, column or wedge/], ['kermit wear', /equip what/], ['kermit buy', /buy what/], ['kermit say', /say what/], ['kermit tell bob', /tell whom what/], ['kermit dance', /retreat/]]) assert.throws(() => p(line), words);
});

test('protocol 5: every new order goes out in the contract\'s shape, from the menu and typed', async () => {
  const w = five(); await w.pass(); await w.pass(); const L = { leader: 'Leader' };
  for (const [args, order, message] of [
    [{ order: 'retreat' }, { kind: 'retreat' }, 'retreat'], [{ order: 'retreat', room: '106' }, { kind: 'retreat', room: 106 }, 'retreat (room 106)'], [{ order: 'support', what: 'heal' }, { kind: 'support', ...L, what: 'heal' }, 'heal me'],
    [{ order: 'equip', what: 'best' }, { kind: 'equip', what: 'best' }, 'gear up'], [{ order: 'equip', item: 'herbs' }, { kind: 'equip', item: 'Herb' }, 'wear Herb'], [{ order: 'unequip', name: 'herb' }, { kind: 'unequip', item: 'Herb' }, 'take off Herb'],
    [{ order: 'use', name: 'herb' }, { kind: 'use', item: 'Herb' }, 'use Herb'], [{ order: 'eat' }, { kind: 'eat' }, 'eat'], [{ order: 'errand', what: 'buy', name: 'Herb', amount: '20', bank_rest: 'true' }, { kind: 'errand', what: 'buy', item: 'Herb', amount: 20, bank_rest: true }, 'buy 20 Herb'],
    [{ order: 'errand', what: 'sell' }, { kind: 'errand', what: 'sell' }, 'sell'], [{ order: 'receive', shillings: '100' }, { kind: 'receive', ...L, shillings: 100 }, 'take 100 shillings from me'], [{ order: 'receive' }, { kind: 'receive', ...L }, 'take my trade'],
    [{ order: 'stance', stance: 'passive' }, { kind: 'stance', stance: 'passive' }, 'passive'], [{ order: 'say', text: 'Hello there', to: 'Cora' }, { kind: 'say', text: 'Hello there', to: 'Cora' }, 'tell Cora'], [{ order: 'rest', until: 'recovered' }, { kind: 'rest', until: 'recovered' }, 'rest until recovered'],
  ]) { assert.deepEqual(await w.menu({ who: 't2', ...args }), { ok: true, message: `${message}: Miss Piggy` }); assert.deepEqual(w.last().order, order); assert.deepEqual([w.last().agents, w.last().mode], [['t2'], undefined]); }
  assert.deepEqual(await w.say('miss piggy then go 38'), { ok: true, message: 'then go there (room 38): Miss Piggy' }); assert.equal(w.last().mode, 'queue');
  for (const [args, words] of [[{ order: 'errand' }, /which errand/], [{ order: 'errand', what: 'heal' }, /not one of the offered/], [{ order: 'equip' }, /wear what/], [{ order: 'say' }, /say what/], [{ order: 'say', text: 'x'.repeat(201) }, /200 characters/],
    [{ order: 'formation', shape: 'line', facing: '400' }, /0 to 359/], [{ order: 'give', name: 'herb' }, /is a bot: use bring/], [{ order: 'dance' }, /not one of the offered/]]) { const n = w.sent.length, r = await w.menu({ who: 't2', ...args }); assert.equal(r.ok, false); assert.match(r.message, words); assert.equal(w.sent.length, n); }
  w.end();
});

test('protocol 5: a formation is one request, a lease for each bot; people stand in the places after them', async () => {
  const w = five(); await w.pass(); await w.pass();
  assert.deepEqual(await w.say('cora, miss piggy, kermit formation wedge'), { ok: true, message: 'formation wedge: Cora (asked), Miss Piggy, Kermit' });
  assert.equal(w.sent.length, 1); assert.deepEqual([w.last().agents, w.last().leases, w.last().lease_token], [['t2', 't1'], { t2: 'm59l_lease_for_t2', t1: 'm59l_lease_for_t1' }, undefined]);
  assert.deepEqual(w.last().order, { kind: 'formation', leader: 'Leader', shape: 'wedge', facing: 45 }); assert.deepEqual(w.asked.at(-1).order, { ...w.last().order, first_place: 3 });
  await w.menu({ who: 't1', order: 'formation', shape: 'line', col: '4', row: '5', facing: '90' }); assert.deepEqual(w.last().order, { kind: 'formation', leader: 'Leader', shape: 'line', facing: 90, col: 4, row: 5 });
  await w.say('kermit formation line here'); assert.deepEqual([w.last().order.col, w.last().order.row], [8, 8]);
  w.broker.refuse.t3 = 'agent is busy: supply'; assert.match((await w.say('gonzo, cora formation line')).message, /^formation line: Cora \(asked\) {2}\| {2}Gonzo: they are busy/); assert.equal(w.asked.at(-1).order.first_place, 1); w.end();
});

test('protocol 5: one of them: the harness picks, the others go back to their work, and nobody says why', async () => {
  const w = five(b => b.pick ? { picked: 't2' } : {}); await w.pass(); await w.pass(); await w.say('gonzo hold');
  assert.deepEqual(await w.say('one of kermit, miss piggy, gonzo heal me'), { ok: true, message: 'heal me: Miss Piggy' });
  assert.deepEqual([w.last().order, w.last().pick, w.last().agents], [{ kind: 'support', leader: 'Leader', what: 'heal' }, 'one', ['t1', 't2', 't3']]);
  assert.deepEqual([...w.broker.leases.values()].sort(), ['t2', 't3'], 'Kermit was asked for nothing else; Gonzo was led before');
  assert.match((await w.say('one of cora hold')).message, /only bots/); w.end();
  const none = five(b => b.pick ? Object.assign(new Error('one knows no healing spell, one has no mana'), { code: 'nobody-can', status: 409 }) : {}); await none.pass(); await none.pass();
  assert.deepEqual(await none.say('one of kermit, miss piggy heal me'), { ok: false, message: 'one knows no healing spell, one has no mana' }); assert.equal(none.broker.leases.size, 0); none.end();
});

test('protocol 5 on the real order book: a formation, one of them, a stance, and the kinds that are listed', async () => {
  const w = four(); w.client.version = 5; w.client.place.facing = 90; let t = Date.now(); const sync = () => { const d = Date.now(); w.tick(d - t); t = d; };
  const say = async line => { sync(); return w.run('ally.line', { line }); }, rows = async () => { w.tick(2500); await w.pass(); await w.pass(); return w.file(5); };
  await w.pass(); await w.pass(); const line = await say('kermit, miss piggy, cora formation line here'); assert.equal(line.ok, true, line.message); assert.match(line.message, /^formation line: Kermit, Miss Piggy, Cora \(asked\)$/);
  assert.deepEqual([w.asked.at(-1).order.first_place, w.asked.at(-1).order.facing], [3, 90]);
  let f = await rows(); assert.match(f.find(l => l.startsWith('BY\tt1')), /^BY\tt1\t-\tline\t1\t/); assert.match(f.find(l => l.startsWith('BY\tt2')), /^BY\tt2\t-\tline\t2\t/);
  const { LISTED_KINDS } = await import('./m59-ally-orders.mjs'); assert.equal(f.find(l => l.startsWith('OK\t')).split('\t')[1], LISTED_KINDS.join(','));
  t = Date.now(); assert.equal((await say('kermit defensive')).ok, true); const one = await say('one of kermit, miss piggy rest until recovered'); assert.match(one.message, /^rest until recovered: Kermit$/, one.message);
  f = await rows(); assert.match(f.find(l => l.startsWith('BY\tt2')), /\tline\t2\t/, 'the other keeps its place'); w.end();
});

test('protocol 5: a person is asked for what a person can be asked; the refusal comes in words', async () => {
  const w = five(); await w.pass(); await w.pass();
  for (const [line, order] of [['cora retreat', { kind: 'retreat' }], ['cora use mace', { kind: 'use', item: 'mace' }], ['cora wear mace', { kind: 'equip', item: 'mace' }], ['cora rest', { kind: 'rest' }], ['cora give me 2 herbs', { kind: 'give', leader: 'Leader', item: 'herbs', amount: 2 }]]) { w.cora.order = null; assert.equal((await w.say(line)).ok, true, line); assert.deepEqual(w.asked.at(-1).order, order); }
  assert.match((await w.say('cora then hold')).message, /one order at a time/); assert.equal(w.broker.sent('commander_lease').length, 0); w.end();
});

test('protocol 5: the file: kinds, my room, stance, place, purse, marks, the queue, alerts and talk', async () => {
  const w = five(); w.states.t1 = { order: { order_id: 'x', kind: 'attack', state: 'doing', to: { object_id: 70, name: 'giant rat' } }, queued: [{ kind: 'go', title: 'Go to Tos', to: { room: 101, col: 4, row: 5 } }, { kind: 'rest', title: 'Rest', to: null }], recent: [] };
  await w.pass(); await w.pass(); await w.say('kermit hold'); w.tick(2500); await w.pass(); await w.pass(); const f = () => w.file(5), has = l => assert.ok(f().includes(l), l + '\n' + f().join('\n').slice(0, 2500));
  assert.match(f()[0], /^M59PLAN\t5\t/); has('AT\t200'); assert.match(f().find(l => l.startsWith('OK\t')), /^OK\tgo,hold,.*\tgo,hold,.*,retreat,formation,give,use,equip,rest,stand_down$/);
  assert.match(f().find(l => l.startsWith('BY\tt1')), /^BY\tt1\t-\t-\t-\t-\t-\t-\t-\t70\tgiant%20rat$/); has('BQ\tt1\t1\tgo\tGo%20to%20Tos\t101\t4\t5\t-\t-'); has('BQ\tt1\t2\trest\tRest\t-\t-\t-\t-\t-');
  has('V\tt2-hurt-7\tt2\thurt\t7\t200\tRoom%20200\tMiss%20Piggy%20is%20badly%20hurt');
  const order = f().map(l => l.split('\t')).filter(l => l[1] === 't1').map(l => l[0]); assert.deepEqual(order.slice(0, 5), ['B', 'BX', 'BY', 'BQ', 'BQ']);
  w.client.place = { resource: 1, security: 1, col: 1, row: 1 }; await w.pass(); await w.pass(); has('AT\t-');
  const row = { agent: 't1', name: 'K', driver: 'bot', room: '', spells: [], stance: 'defensive', formation: { shape: 'wedge', place: 2 }, purse: 120, to: { room: 101, col: null, row: null }, queued: [], order: '', alert: '' };
  const talk = [{ id: 't1-7-1', agent: 't1', from: 'Kermit', text: 'I hear you.', at: 7 }], lines = renderPlanView({ version: 5, pid: 1, ack: 0, allies: [row], sheet: { talk } }).split('\n');
  assert.ok(lines.includes('BY\tt1\tdefensive\twedge\t2\t120\t101\t-\t-\t-\t-')); assert.ok(lines.includes('TK\tt1-7-1\tt1\t7\tKermit\tI%20hear%20you.')); assert.ok(lines.includes('AT\t-')); w.end();
});

test('protocol 5: Hazar and Raza share files, and my room is said only when the broker knows it', async () => {
  const map = JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url))), raza = map.rooms[1012];
  for (const known of [null, 1012]) {
    const w = five(); w.client.place = { resource: raza.roomRsc, security: raza.roo.security, col: 5, row: 5 };
    if (known) w.broker.me = { agent: 'me', room: { num: known } };
    await w.pass(); await w.pass(); await w.pass(); assert.ok(w.file(5).includes(`AT\t${known ?? '-'}`), String(known)); w.end();
  }
});

test('protocol 5: the request, with the way the person looks', () => {
  const now = Date.now(), text = (v, p) => [`M59PLANREQ\t${v}\t${now}\t500\t${enc('h:1')}\tacc\tLeader\t10\t1`, p, 'END', ''].join('\n'), place = (v, p) => parsePlanRequest(text(v, p), now)?.place ?? null;
  assert.deepEqual(place(5, 'P\t7\t99\t8\t9\t270'), { resource: 7, security: 99, col: 8, row: 9, facing: 270 }); assert.deepEqual(place(5, 'P\t7\t99\t8\t9\t-'), { resource: 7, security: 99, col: 8, row: 9 });
  assert.deepEqual(place(5, 'P\t7\t99\t8\t9'), place(4, 'P\t7\t99\t8\t9')); assert.equal(place(4, 'P\t7\t99\t8\t9\t270'), null);
});

// ---- "Be one of my bots": the seat code in this process gets the lease the desk holds
async function seatWorld() {
  const w = four(() => {}, { autoTick: true }); w.log = []; w.client.version = 5; const log = console.error; w.quiet = () => { console.error = log; }; console.error = (...a) => w.log.push(a.join(' '));
  w.pass5 = async ms => { w.tick(ms); await w.pass(); await new Promise(r => setTimeout(r, 600)); await w.pass(); }      // the desk's own half second;
  await w.pass(); await w.pass(); assert.equal((await w.run('ally.line', { line: 'kermit hold' })).ok, true); return w;
}
const shown = w => w.file(5).join('\n') + JSON.stringify(w.st) + w.log.join('\n');
test('the lease goes to the seat code of the same player and bot, and into no file, log or answer', async () => {
  const w = await seatWorld(); try {
    const got = await heldLease(w.ctx(), 't1'); assert.deepEqual([got.broker_pid, got.lease_token], [1234, 'm59l_lease_for_t1']);
    assert.ok(!(JSON.stringify(got) + inspect(got) + JSON.stringify({ ...got })).includes('m59l_'));
    assert.equal(await heldLease(w.ctx(), 't2'), null, 'not led'); assert.equal(await heldLease(w.ctx(), 'me'), null);
    for (const change of [{ desk: { messages: [] } }, { desk: undefined }, { client: { ...w.client, pid: 501 } }, { client: { ...w.client, agent: 't2' } }]) assert.equal(await heldLease({ ...w.ctx(), ...change }, 't1'), null, JSON.stringify(change));
    w.broker.pilot[0].human_held = false; assert.equal(await heldLease(w.ctx(), 't1'), null, 'a keeper has the controls'); w.broker.pilot[0].human_held = true;
    await w.pass5(8000); assert.ok(w.broker.sent('commander_lease').some(a => a.action === 'heartbeat' && a.lease_token === got.lease_token), 'kept alive until the seat is taken');
    assert.ok(!shown(w).includes('m59l_'), 'a token in a file, a log or an answer');
    await w.run('ally.line', { line: 'kermit as you were' }); await w.pass5(1000); await w.pass5(1000); assert.equal(await heldLease(w.ctx(), 't1'), null, 'let go');
  } finally { w.quiet(); w.end(); }
});
test('the seat is taken: the bot is shown as played by a person, and nobody is told he lost it', async () => {
  for (const lent of [true, false]) {
    const w = await seatWorld(); try {
      if (lent) assert.ok(await heldLease(w.ctx(), 't1'));
      w.broker.leases.clear(); if (lent) w.broker.seated = 't1';                   // the takeover ends the lease
      for (let i = 0; i < 8; i++) await w.pass5(2500);
      const row = w.file(5).find(l => l.startsWith('B\tt1')).split('\t'), said = JSON.stringify(w.st.notices ?? []);
      if (lent) { assert.equal(row[3], 'person'); assert.equal(row[6], '0', 'not led any more'); assert.doesNotMatch(said, /no longer|command them/); }
      else assert.match(said, /no longer listens/, 'a lease that was not lent is a loss, as before');
    } finally { w.quiet(); w.end(); }
  }
});
test('the seat did not come about and the lease ended: that is told, a little later', async () => {
  const w = await seatWorld(); try { assert.ok(await heldLease(w.ctx(), 't1')); w.broker.leases.clear(); for (let i = 0; i < 8; i++) await w.pass5(2500); assert.match(JSON.stringify(w.st.notices), /no longer listens/); } finally { w.quiet(); w.end(); }
});

test('a bot he leads obeys his spoken word and answers in the list; a stranger is not heard', async () => {
  const w = await seatWorld(); try {
    w.broker.chat = [{ name: 'x', channel: 'say', text: 'before' }]; await w.run('ally.line', { line: 'kermit defensive' }); await w.pass5(1500); await w.pass5(1500);
    w.broker.chat.push({ name: 'Stranger', channel: 'say', text: 'follow me' }); await w.pass5(1500); await w.pass5(1500); assert.ok(!w.file(5).some(l => l.startsWith('TK\t')));
    w.broker.chat.push({ name: 'Leader', channel: 'say', text: 'follow me' }); for (let i = 0; i < 4; i++) await w.pass5(1500);
    assert.equal(w.file(5).find(l => l.startsWith('BX\tt1')).split('\t')[5], 'follow'); assert.match(w.file(5).find(l => l.startsWith('TK\t')) ?? '', /\tt1\t\d+\tKermit\t/);
  } finally { w.quiet(); w.end(); }
});

// ---- a protocol 4 client sees what it saw. The fixture was written by the desk from before protocol 5
// (M59_WRITE_PROTOCOL4=<file> on that checkout); it is never written again from newer code.
async function whatFourSees() {
  let t = Date.now(); const sync = () => { const d = Date.now(); w.tick(d - t); t = d; };     // the broker's clock is the real one
  const w = four(), said = [], steady = l => l.replace(/\b1[0-9]{12}\b/g, 'TIME').replace(/^(BX\t[^\t]*\t[^\t]*\t[^\t]*\t)\d+/, '$1AGE').replace(/desk-[a-z0-9-]+/g, 'ID');
  w.client.queries = [{ what: 'detail', arg: 't1' }, { what: 'places', arg: 'barloque' }, { what: 'safe', arg: '' }]; await w.pass(); await w.pass(); await w.pass();
  const file = () => { const f = w.file().map(steady); f[0] = f[0].replace(/^(M59PLAN\t\d+)\t[^\t]+/, '$1\tTIME'); return f; }, first = file();
  for (const line of ['kermit hold', 'kermit, cora follow', 'gonzo bring 2 herbs', 'kermit retreat', 'all wear mace', 'one of all hold', 'kermit then hold', 'kermit passive', 'kermit say hello', 'all formation line', 'kermit rest until recovered', 'dance'])
    sync(), said.push([line, await w.run('ally.line', { line })]);
  for (const args of [{ who: 't1', order: 'retreat' }, { who: 't1', order: 'formation', shape: 'line' }, { who: 'all', order: 'hold', pick: 'one', mode: 'queue' }, { who: 't1', order: 'bring', item: 'herb' }, { who: 'cora', order: 'rest' }, { who: 'all', order: 'heal' }])
    sync(), said.push([args, await w.run('ally.order', { ...args })]);
  await new Promise(r => setTimeout(r, 2100)); sync(); await w.pass(); sync(); await w.pass(); const after = file();
  const c = { fleet: 'lab', dir: w.dir, substrate: w.dir, harness: w.dir, agents: AGENTS, desk: w.st, log: () => {}, client: w.client }, entries = (await gatherEntries([createAlliesProvider({ fleet: 'lab', fetchImpl: w.broker.fetch, autoTick: false, log: () => {} })], c)).entries;
  // Rows that carry all the new fields already: none of it may leak into an older reply.
  const row = { agent: 't1', name: 'Kermit', driver: 'bot', room: 'Inn', here: true, led: true, object_id: 11, health: { value: 9, max: 10 }, mana: null, vigor: null, order: 'holding', alert: '', spells: [], askable: false, shared: null, age_ms: 5,
    asked: { kind: 'hold', state: 'doing' }, stance: 'passive', formation: { shape: 'line', place: 2 }, purse: 12, to: { room: 200, col: 1, row: 2 }, queued: [{ kind: 'go', title: 'Go', to: null }] };
  const sheet = { link: { state: 'up', since: 1, why: null }, kinds: { bots: ['go'], people: ['go'] }, room: 200, alerts: [{ id: 'a', agent: 't1', kind: 'hurt', at: 1, room: null, text: 'x' }], talk: [{ id: 'b', agent: 't1', from: 'Kermit', text: 'x', at: 1 }] };
  const rendered = [1, 2, 3, 4].map(version => renderPlanView({ version, pid: 500, ack: 0, allies: [row], entries, notices: [{ seq: 5, ok: true, text: 'x' }], sheet }, 1e12));
  w.end(); return JSON.parse(JSON.stringify({ first, said, after, rendered }));
}
const PROTOCOL4 = new URL('./fixtures/plan-desk-protocol4.json', import.meta.url);
if (process.env.M59_WRITE_PROTOCOL4) writeFileSync(process.env.M59_WRITE_PROTOCOL4, JSON.stringify(await whatFourSees(), null, 1) + '\n');
else test('a protocol 4 client gets what it got before protocol 5: file, form, answers and refusals', async () => {
  const now = await whatFourSees(), was = JSON.parse(readFileSync(PROTOCOL4, 'utf8'));
  for (const k of Object.keys(was)) assert.deepEqual(now[k], was[k], k);
  assert.ok(was.said.find(([l]) => l === 'kermit retreat')[1].ok === false && was.after.length > 20);
});
