#!/usr/bin/env node
// Leading bots from the game client: who may, what the words mean, which broker calls go out, and what
// the client's file then says. A pretend broker behind `fetch`, the real gateway checks and order book.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAllyDesk, parseOrderLine } from './m59-ally-desk.mjs';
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
      control: of((b, a) => ({ lease_state: [...this.leases.values()].includes(a) ? 'active' : 'available', lease_id: 'x' })), fleet: { fleet: agents.map(a => ({ agent: a, character: this.bots[a].character, autopilot: { running: true } })) } };
  }
  tool(name, a) {
    if (name === 'pilot') return { piloted: this.pilot };
    if (name === 'commander_lease') {
      const agent = a.agents[0].agent;
      if (a.action === 'acquire') { if (this.refuse[agent]) return { agents: [{ agent, granted: false, blocked_reason: this.refuse[agent] }] }; const t = `m59l_lease_for_${agent}`; this.leases.set(t, agent); return { lease_token: t, agents: [{ agent, granted: true }] }; }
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
function four(change = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'm59-desk4-')); writeFileSync(join(dir, 'token'), 'key');
  const broker = new Broker(), cora = CORA(), asked = [], plain = broker.fetch; broker.down = false; change(broker, cora);
  broker.fetch = async (url, init) => {
    const u = new URL(url), json = (v, status = 200) => ({ ok: status < 400, status, json: async () => v });
    if (broker.down) throw new TypeError('fetch failed');
    if (u.pathname === '/health') return json({ ...broker.health(), person_orders: { token_file: join(dir, 'token') } });
    if (u.pathname === '/orders/v1/ask') { const b = JSON.parse(init.body); asked.push(b); cora.order = { order_id: b.id, agent: b.agent, kind: b.order.kind, state: 'asked', detail: 'asked' }; return json({ order: cora.order }); }
    if (u.pathname === '/rts/v1/ally-detail') return json({ agent: u.searchParams.get('agent'), driver: 'bot', vitals: { state: 'known', at: 5 }, pack: { state: 'known', at: 5, items: [{ id: 1, name: 'giant mace', amount: 1, worn: true }, { id: 2, name: 'herb', amount: 30, worn: null }] },
      vault: { state: 'never-read', at: null }, abilities: { state: 'known', at: 6, skills: [{ name: 'dodge', percent: 41 }], spells: [], gains: [{ kind: 'skill', name: 'dodge', from: 40, to: 41, at: 7 }] } });
    if (u.pathname === '/rts/v1/read') { const v = broker.read(u.searchParams.getAll('agent')); v.inventory = { t1: [], t2: [{ id: 2, name: 'Herb', amount: 30 }], t3: [{ id: 3, name: 'Herb', amount: 3 }] }; if (u.searchParams.has('people')) v.people = [structuredClone(cora)]; return json(v); }
    return plain(url, init);
  };
  let now = Date.now(); const provider = createAlliesProvider({ fleet: 'lab', fetchImpl: broker.fetch, autoTick: false, log: () => {}, now: () => now, loadMap: () => JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url))) });
  const st = { messages: [] }, client = { version: 4, agent: 'me', pid: 500, character: 'Leader', player_id: 10, visible: true, room: [], target: null, groups: [], queries: [], vitals: { health: { value: 7, max: 9 } }, place: { resource: 7, security: 99, col: 8, row: 8 } };
  const ctx = () => ({ fleet: 'lab', dir, substrate: dir, harness: dir, agents: AGENTS, desk: st, log: () => {}, client });
  return { broker, cora, asked, st, client, dir, tick: ms => { now += ms; },
    async pass() { const c = ctx(); await provider.entries(c); await new Promise(r => setTimeout(r, 30)); return st; },
    async run(entry, args) { const c = ctx(); return runRequest({ entry, args }, await gatherEntries([provider], c), c); },
    file: () => renderPlanView({ version: 4, pid: 500, ack: 0, allies: st.allies, notices: st.notices, sheet: st.sheet }).split('\n'), end: () => rmSync(dir, { recursive: true, force: true }) };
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
