#!/usr/bin/env node
// The lasting orders over the gateway's own socket: who may ask, what is refused, and that every step
// goes out as an ordinary lease-bound broker call. A pretend broker, but the REAL order book for people behind its real
// socket: a stand-in there once said yes to orders the book refuses. Two loopback servers on free ports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrokerReader, createGatewayServer } from './m59-rts-gateway.mjs';
import { createServer } from 'node:http';
import { formationSquare } from './m59-ally-formation.mjs';
import { OrderGuests, guestAgent } from './m59-order-guests.mjs';
import { PersonOrders, servePersonOrders } from './m59-person-orders.mjs';
import { ScriptRuns } from './m59-script-runs.mjs';

const TOKEN = 'fixture-control-token-123', LEASE = 'm59l_fixture_commander_lease', GAME = { host: '127.0.0.1', port: 5959 };
let lease = 'active', calls = [], me = { col: 5, row: 5 }, down = false, asks = [], polls = 0;
const dir = mkdtempSync(join(tmpdir(), 'm59-ally-gw-')), KEY = 'orders-key-1-fixture-of-32-chars-or-more';
writeFileSync(join(dir, 'token'), KEY);
// Cora plays on a bridge and reports once a second, as mcs/shared/ally-me.mjs does; Dora's client is from before the new kinds.
const guest = (character, more) => ({ character, server: '127.0.0.1:5959', session: 's1', player_id: 501, room_resource: 70, room_security: 7, col: 12.5, row: 20.5, accepting: true, display: true, share: { pack: true }, carried: {},
  pack: [{ id: 9, name: 'mace', amount: 1 }], worn: [], objects: [{ id: 502, name: 'Anna', col: 14, row: 22, is_player: true, can: [] }], facts: [], ...more });
const CORA = guest('Cora', { kinds: ['retreat', 'formation', 'give', 'use', 'equip', 'rest'] }), DORA = guest('Dora', { player_id: 503 }), PERSON = { agent: guestAgent('127.0.0.1:5959', 'Cora') }, OLD = guestAgent('127.0.0.1:5959', 'Dora');
const book = new PersonOrders({ dir, fleet: 'lab', brokerPid: 1234, tickMs: 0, facts: () => null, pidAlive: () => false, agents: () => [], roomInfo: n => n === 200 ? { name: 'Inn', room_resource: 70 } : null,
  guests: new OrderGuests({ roomBy: r => r === 70 ? { num: 200, name: 'Inn', size: { cols: 60, rows: 60 } } : null, taken: () => false }), safeRoom: () => 11, formationSquare });
book.setEnabled(true); book.start();
const report = async () => { for (const p of [CORA, DORA]) book.guests.report(p); book.allyRows(); await book.tick(); };
const peopleServer = createServer((req, res) => servePersonOrders(req, res, { orders: book, local: true, token: KEY }));
await new Promise(r => peopleServer.listen(0, '127.0.0.1', r)); await report(); await report(); const reports = setInterval(report, 500);
const health = () => ({ pid: 1234, fleet: 'lab', game_server: GAME, sessions: ['t1', 't2'], session_game_servers: { t1: GAME, t2: GAME }, person_orders: { token_file: join(dir, 'token') } });
const aggregate = agents => ({ schema: 'm59-broker-rts-read/v1', read_only: true, observed_at: new Date().toISOString(), sequence: `${Date.now()}-1234`,
  health: health(), agents, equipment: {}, spells: {}, inventory: {}, commerce: {},
  looks: Object.fromEntries(agents.map(a => [a, { room: { num: 200, name: 'Inn', size: { rows: 9, cols: 9 } }, you: { object_id: 1, ...me }, vitals: { health: { value: 9, max: 10 } }, objects: [] }])),
  commander: { enabled: true }, control: Object.fromEntries(agents.map(a => [a, { lease_state: lease, lease_id: 'x' }])),
  fleet: { fleet: agents.map(a => ({ agent: a, character: `Bot ${a}`, autopilot: { running: true } })) } });
const fetchBroker = async (url, init) => {
  const u = new URL(url), json = (v, status = 200) => ({ ok: status < 400, status, json: async () => v });
  if (down) throw new TypeError('fetch failed');
  if (u.pathname === '/health') return json(health());
  if (u.pathname === '/rts/v1/ally-detail') { const agent = u.searchParams.get('agent');
    return agent === 't9' ? json({ schema: 'm59-ally-detail/1', agent, driver: 'bot' }) : agent === 'zz' ? json({ error: 'nobody by that name', code: 'unknown' }, 404) : json({ schema: 'm59-ally-detail/1', agent, driver: agent === 't1' ? 'bot' : 'person', shared: { pack: true } }); }
  if (u.pathname.startsWith('/orders/v1/')) {
    asks.push([u.pathname, JSON.parse(init.body)]);
    return fetch(`http://127.0.0.1:${peopleServer.address().port}${u.pathname}`, init);
  }
  if (u.pathname === '/rts/v1/read') { const a = u.searchParams.getAll('agent'), v = aggregate(a.length ? a : ['t1', 't2']); if (u.searchParams.has('people')) { polls++; v.people = book.allyRows(); } return json(v); }
  const { params } = JSON.parse(init.body); calls.push(params);
  if (params.name === 'move_intent') me = { col: params.arguments.col, row: params.arguments.row };
  return json({ result: { content: [{ type: 'text', text: JSON.stringify({ accepted: true, started_at: 1 }) }] } });
};
const reader = new BrokerReader({ brokerUrl: 'http://127.0.0.1:1', expectedFleet: 'lab', ordersEnabled: true, controlServer: GAME, allowedAgents: ['t1', 't2'], controlToken: TOKEN, fetchImpl: fetchBroker });
const SCRIPT = { name: 'go-home', source: 'public', describe: 'home', params: { agents: { type: 'agents', required: true } }, steps: () => [] };
let started = 0;
const runs = new ScriptRuns({ fleet: 'lab', substrate: dir, harness: dir, scripts: async () => new Map([['go-home', SCRIPT]]), agents: () => [{ agent: 't1' }, { agent: 't2' }], alive: () => true,
  spawner: () => { started++; return { pid: 1, once() {}, kill() {}, stdin: { on() {}, end() {} } }; } });
const server = createGatewayServer({ reader, map: JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url))), scripts: { runs, ready: async () => runs } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
let n = 0;
const post = async (path, body, headers = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify({ order_id: `ally-${++n}-0000`, ...body }) }); return { status: r.status, ...await r.json() }; };
const order = (o, extra = {}) => ({ broker_pid: 1234, agents: ['t1'], lease_token: LEASE, order: o, ...extra });
const get = async path => { const r = await fetch(base + path); return { status: r.status, ...await r.json() }; };
test.after(() => { clearInterval(reports); server.close(); peopleServer.close(); peopleServer.closeAllConnections?.(); book.close?.(); rmSync(dir, { recursive: true, force: true }); });

test('the same locks as every other order', async () => {
  const o = order({ kind: 'rest' });
  assert.equal((await post('/v1/ally/orders', o, { authorization: 'Bearer nope' })).status, 401);
  assert.equal((await post('/v1/ally/orders', o, { origin: 'http://x' })).status, 403);
  assert.equal((await post('/v1/ally/orders', order({ kind: 'rest' }, { agents: ['t9'] }))).status, 403);
  assert.equal((await post('/v1/ally/orders', order({ kind: 'rest' }, { broker_pid: 9 }))).status, 409);
  assert.equal((await post('/v1/ally/orders', order({ kind: 'dance' }))).status, 400);
  assert.equal((await post('/v1/ally/orders', order({ kind: 'rest' }, { hurry: true }))).status, 400);
  lease = 'available'; assert.equal((await post('/v1/ally/orders', o)).status, 409); lease = 'active';
  assert.equal((await fetch(base + '/v1/ally/orders')).status, 405);
  assert.equal(calls.length, 0, 'nothing was sent');
});

test('an order runs on its own, and the roster tells how it goes', async () => {
  const r = await post('/v1/ally/orders', order({ kind: 'go', room: 200, col: 8, row: 8 }));
  assert.equal(r.status, 202); assert.equal(r.orders[0].state, 'accepted');
  let row; for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); const body = await (await fetch(base + '/v1/allies')).json(); assert.deepEqual([body.binding.server_host, body.binding.server_port, body.binding.broker_pid], [GAME.host, GAME.port, body.broker_pid]); row = body.allies.find(a => a.agent === 't1'); assert.ok(!JSON.stringify(body).includes(LEASE)); if (!row.order) break; }
  assert.deepEqual([row.recent[0].state, row.recent[0].detail, row.character, row.driver], ['done', 'arrived', 'Bot t1', 'bot']);
  const [walk] = calls.filter(c => c.name !== 'chat'); assert.equal(walk.name, 'move_intent'); assert.equal(walk.arguments.lease_token, LEASE); assert.equal(walk.arguments.server_host, GAME.host);
});

test('the contract says what may be ordered', async () => {
  const c = await (await fetch(base + '/v1/contract')).json();
  assert.ok(c.capabilities.includes('ally-standing-orders')); assert.ok(c.command_endpoints.ally_order_kinds.includes('follow'));
});

// ---- a lease for each bot
const L1 = 'm59l_lease_of_t1_only', L2 = 'm59l_lease_of_t2_only';
const lead = () => { for (const [t, a] of [[L1, 't1'], [L2, 't2']]) reader.noteLease('acquire', { lease_token: t, owner: 'Anna', broker_pid: 1234, agents: [{ agent: a, character: `Bot ${a}`, granted: true }] }, null); };
const many = (leases, o = { kind: 'go', room: 200, col: 3, row: 3 }, more = {}) => ({ broker_pid: 1234, agents: ['t1', 't2'], leases, order: o, ...more });
test('a lease for each bot: one entry each, both or neither is refused, and a lease never orders another bot', async () => {
  lead(); await new Promise(r => setTimeout(r, 1200)); calls = [];
  for (const body of [many({ t1: L1 }), many({ t1: L1, t2: L2, t3: L2 }), many({ t1: L1, t2: L2 }, undefined, { lease_token: L1 }), many(undefined), many([L1, L2])]) { const r = await post('/v1/ally/orders', body); assert.deepEqual([r.status, r.code], [400, 'bad-request'], JSON.stringify(body)); }
  const crossed = await post('/v1/ally/orders', many({ t1: L2, t2: L1 })); assert.deepEqual([crossed.status, crossed.code], [409, 'lease']);
  assert.equal((await post('/v1/ally/orders', order({ kind: 'rest' }, { lease_token: L2 }))).status, 409, 'nor alone, as lease_token');
  assert.equal((await post('/v1/ally/orders', order({ kind: 'rest' }, { lease_token: 'm59l_made_up_by_somebody' }))).status, 409, 'nor one that nobody here has seen, while t1 is led');
  const half = await post('/v1/ally/orders', many({ t1: L2, t2: L2 })); assert.equal(half.status, 202, JSON.stringify(half)); assert.deepEqual([half.orders.map(o => o.agent), half.refused.map(r => [r.agent, r.code])], [['t2'], [['t1', 'lease']]]);
  await new Promise(r => setTimeout(r, 1500)); const steps = calls.filter(c => c.arguments.lease_token); assert.ok(steps.length > 0); assert.ok(steps.every(c => c.arguments.agent === 't2' && c.arguments.lease_token === L2), JSON.stringify(steps));
});
test('places keep the order of the list when somebody is refused; pick changes one bot only', async () => {
  lead(); const f = await post('/v1/ally/orders', many({ t1: L2, t2: L2 }, { kind: 'formation', leader: 'Anna', shape: 'line', col: 3, row: 3 })); assert.equal(f.status, 202, JSON.stringify(f));
  const row = (await get('/v1/allies')).allies.find(a => a.agent === 't2'); assert.deepEqual(row.formation, { shape: 'line', place: 2 });
  const p = await post('/v1/ally/orders', many({ t1: L1, t2: L1 }, { kind: 'rest' }, { pick: 'one' })); assert.deepEqual([p.status, p.picked, p.orders.length], [202, 't1', 1], JSON.stringify(p));
  assert.equal((await get('/v1/allies')).allies.find(a => a.agent === 't2').formation.place, 2, 'the other keeps its order');
  const no = await post('/v1/ally/orders', many({ t1: L1, t2: L2 }, { kind: 'support', leader: 'Anna', what: 'heal' }, { pick: 'one' })); assert.deepEqual([no.status, no.code, no.error], [409, 'nobody-can', 'two know no healing spell']);
  assert.equal((await post('/v1/ally/orders', many({ t1: L1, t2: L2 }, { kind: 'rest' }, { pick: 'two' }))).status, 400);
  await post('/v1/ally/orders', many({ t1: L1, t2: L2 }, { kind: 'stand_down' }));
});
test('the kinds, the alerts and the talk are in the roster and the link', async () => {
  const a = await get('/v1/allies'), l = await get('/v1/link'); assert.ok(a.order_kinds.includes('go')); for (const k of ['retreat', 'support', 'errand', 'receive', 'formation', 'say']) assert.ok(a.order_kinds.includes(k), `${k} was seen to work`); assert.deepEqual(l.order_kinds, a.order_kinds); assert.equal(a.orders, true); assert.ok(Array.isArray(a.alert_events) && Array.isArray(a.talk));
});

test('a new target for those who assist', async () => { assert.equal((await post('/v1/ally/focus', { lease_token: LEASE, target: null })).assisting, 0); });

test('people are asked, bots are driven, and one call is one or the other', async () => {
  const to = (agents, o, more = {}) => ({ broker_pid: 1234, agents, order: o, ...more });
  const r = await post('/v1/ally/orders', to([PERSON.agent], { kind: 'follow', leader: 'Anna' }, { from: 'Anna' }));
  assert.equal(r.status, 202, JSON.stringify(r)); assert.deepEqual([r.orders[0].state, r.asked], ['asked', [PERSON.agent]]); assert.equal(asks.at(-1)[1].from, 'Anna');
  const mixed = await post('/v1/ally/orders', to(['t1', PERSON.agent], { kind: 'follow', leader: 'Anna' }, { lease_token: LEASE })); assert.deepEqual([mixed.status, mixed.code], [400, 'mixed']);
  const no = await post('/v1/ally/orders', to([PERSON.agent], { kind: 'rest', until: 'recovered' })); assert.deepEqual([no.status, no.code, no.error], [400, 'bad-order', 'a person decides how long they rest']);
  assert.equal((await post('/v1/ally/orders', to(['p-ffffffffffff'], { kind: 'rest' }, { lease_token: LEASE }))).status, 403);
  assert.equal((await post('/v1/ally/me', { me: CORA })).agent, PERSON.agent); assert.equal((await post('/v1/ally/me', { me: {} }, { authorization: 'x' })).status, 401);
});

test('the new kinds reach a person through the real order book, and one whose game cannot draw them is refused in words', async () => {
  const once = (agents, o, more = {}) => post('/v1/ally/orders', { broker_pid: 1234, agents, order: o, from: 'Anna', ...more }), card = agent => book.drawn(agent).at(-1);
  // The book takes only so many a second; a player clicks slower than this test.
  const to = async (...a) => { for (;;) { const r = await once(...a); if (r.code !== 'rate') return r; await new Promise(r => setTimeout(r, 300)); } };
  // As the bridge sends the people's half of a mixed formation: three bots have places 1 to 3.
  const line = await to([PERSON.agent], { kind: 'formation', shape: 'line', facing: 90, col: 17, row: 14, leader: 'Anna', first_place: 4 }); assert.equal(line.status, 202, JSON.stringify(line));
  assert.deepEqual([line.orders[0].formation, card(PERSON.agent).kind, card(PERSON.agent).col, card(PERSON.agent).row, card(PERSON.agent).from], [{ shape: 'line', place: 4 }, 'formation', 11, 14, 'Anna'], 'her own square on her card');
  for (const o of [{ kind: 'retreat' }, { kind: 'equip', item: 'mace' }, { kind: 'use', item: 'mace' }, { kind: 'give', item: 'mace', leader: 'Anna' }, { kind: 'rest' }]) { const r = await to([PERSON.agent], o); assert.equal(r.status, 202, JSON.stringify(r)); assert.deepEqual([card(PERSON.agent).kind, card(PERSON.agent).state], [o.kind, 'asked']);
    const old = await to([OLD], o); assert.deepEqual([old.status, old.code], [409, 'no-display'], JSON.stringify(old)); assert.match(old.error, /^[a-z].* /i); assert.deepEqual(book.drawn(OLD), []); }
  await to([PERSON.agent], { kind: 'retreat' }); assert.deepEqual([card(PERSON.agent).destination_room, card(PERSON.agent).destination.room], [11, 11], 'the contract names destination_room');
  // Several people in one request: each a place of their own, in the order of the list.
  DORA.kinds = CORA.kinds; await report(); await new Promise(r => setTimeout(r, 1100));      // each person's own limit: a refusal of one is no refusal of the request
  const two = await to([OLD, PERSON.agent], { kind: 'formation', shape: 'column', facing: 0, col: 20, row: 20, leader: 'Anna', first_place: 2 }); assert.equal(two.status, 202, JSON.stringify(two));
  assert.deepEqual([OLD, PERSON.agent].map(a => [card(a).col, card(a).row]), [[18, 20], [16, 20]]); assert.deepEqual(two.orders.map(o => o.formation.place), [2, 3]);
  const picked = await to([PERSON.agent], { kind: 'rest' }, { pick: 'one' }); assert.deepEqual([picked.status, picked.code], [400, 'bad-request']); assert.equal((await to([PERSON.agent], { kind: 'give', leader: 'Anna' })).status, 400);
  // Which way she faces when nobody says: the bots' order book saw the leader walk.
  const free = await to([PERSON.agent], { kind: 'formation', shape: 'line', leader: 'Anna' }); assert.equal(free.status, 202); assert.equal(asks.at(-1)[1].heading, 90);
  await to([OLD, PERSON.agent], { kind: 'stand_down' });
});

test('the roster has the people in it, and only ally reads keep them asked', async () => {
  const all = (await get('/v1/allies')).allies; const p = all.find(a => a.agent === PERSON.agent);
  assert.deepEqual([p.driver, p.askable, p.shared.pack, p.health], ['person', true, true, null]);
  assert.deepEqual((await get('/v1/allies?agent=t1')).allies.map(a => a.agent), ['t1']);
  const before = polls; await reader.aggregateState(['t1']); assert.equal(polls, before);
});

test('detail: yours, or a person who shares; nobody else', async () => {
  assert.equal((await get('/v1/ally/detail?agent=t1')).driver, 'bot'); assert.equal((await get('/v1/ally/detail?agent=' + PERSON.agent)).driver, 'person');
  for (const [q, status, code] of [['t9', 403, 'not-yours'], ['zz', 404, 'unknown'], ['', 400, 'bad-request']]) { const r = await get('/v1/ally/detail?agent=' + q); assert.deepEqual([r.status, r.code], [status, code]); }
});

test('safe spots and places, from the map', async () => {
  const p = await get('/v1/places?q=barloque&from=101'); assert.equal(p.status, 200, JSON.stringify(p)); assert.ok(p.places.length > 0);
  assert.equal((await get('/v1/safe-spots?room=' + p.places[0].room)).status, 200); assert.equal((await get('/v1/safe-spots')).code, 'bad-request'); assert.equal((await get('/v1/safe-spots?room=x')).status, 400);
});

test('scripts: listed, run on yours only, stopped', async () => {
  assert.deepEqual((await get('/v1/scripts')).scripts.map(s => s.id), ['fs.go-home']); assert.equal((await get('/v1/scripts/item?id=fs.no')).code, 'unknown');
  const no = await post('/v1/scripts/run', { id: 'fs.go-home', args: { agents: 't9' } }); assert.deepEqual([no.status, no.code], [403, 'not-yours']);
  const r = await post('/v1/scripts/run', { id: 'fs.go-home', args: { agents: 't1' }, dry: true }); assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(started, 1);
  assert.equal((await get('/v1/scripts/runs')).runs[0].run, r.run.run); assert.equal((await post('/v1/scripts/run', { id: 'x' }, { authorization: 'x' })).status, 401);
});

test('the link: up, and lost is said at once', async () => {
  assert.equal((await get('/v1/link')).state, 'up'); down = true;
  const r = await get('/v1/link'); assert.deepEqual([r.status, r.code, r.error], [503, 'no-link', 'the harness is not running']); down = false;
});
