#!/usr/bin/env node
// The lasting orders over the gateway's own socket: who may ask, what is refused, and that every step
// goes out as an ordinary lease-bound broker call. A pretend broker; one loopback server on a free port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrokerReader, createGatewayServer } from './m59-rts-gateway.mjs';
import { ScriptRuns } from './m59-script-runs.mjs';

const TOKEN = 'fixture-control-token-123', LEASE = 'm59l_fixture_commander_lease', GAME = { host: '127.0.0.1', port: 5959 };
let lease = 'active', calls = [], me = { col: 5, row: 5 }, down = false, asks = [], polls = 0;
const dir = mkdtempSync(join(tmpdir(), 'm59-ally-gw-')), KEY = 'orders-key-1';
writeFileSync(join(dir, 'token'), KEY);
const PERSON = { agent: 'p-0123456789ab', character: 'Cora', driver: 'person', askable: true, shared: { pack: true, vault: false, abilities: false, vitals: false }, room: { num: 200, name: 'Inn' }, seen_at: Date.now(), order: null, recent: [] };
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
    if (init.headers.authorization !== `Bearer ${KEY}`) return json({ error: 'no' }, 401);
    const body = JSON.parse(init.body); asks.push([u.pathname, body]);
    if (u.pathname.endsWith('/me')) return json({ agent: PERSON.agent, enabled: true, orders: [] });
    if (body.order.kind === 'rest') return json({ error: 'a person rests when they like', code: 'bad-order' }, 400);
    return json({ order: { order_id: body.id, agent: body.agent, kind: body.order.kind, state: 'asked' } });
  }
  if (u.pathname === '/rts/v1/read') { const a = u.searchParams.getAll('agent'), v = aggregate(a.length ? a : ['t1', 't2']); if (u.searchParams.has('people')) { polls++; v.people = [PERSON]; } return json(v); }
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
test.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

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
  assert.equal(calls[0].name, 'move_intent'); assert.equal(calls[0].arguments.lease_token, LEASE); assert.equal(calls[0].arguments.server_host, GAME.host);
});

test('the contract says what may be ordered', async () => {
  const c = await (await fetch(base + '/v1/contract')).json();
  assert.ok(c.capabilities.includes('ally-standing-orders')); assert.ok(c.command_endpoints.ally_order_kinds.includes('follow'));
});

test('a new target for those who assist', async () => { assert.equal((await post('/v1/ally/focus', { lease_token: LEASE, target: null })).assisting, 0); });

test('people are asked, bots are driven, and one call is one or the other', async () => {
  const to = (agents, o, more = {}) => ({ broker_pid: 1234, agents, order: o, ...more });
  const r = await post('/v1/ally/orders', to([PERSON.agent], { kind: 'follow', leader: 'Anna' }, { from: 'Anna' }));
  assert.equal(r.status, 202, JSON.stringify(r)); assert.deepEqual([r.orders[0].state, r.asked], ['asked', [PERSON.agent]]); assert.equal(asks.at(-1)[1].from, 'Anna');
  const mixed = await post('/v1/ally/orders', to(['t1', PERSON.agent], { kind: 'follow', leader: 'Anna' }, { lease_token: LEASE })); assert.deepEqual([mixed.status, mixed.code], [400, 'mixed']);
  const no = await post('/v1/ally/orders', to([PERSON.agent], { kind: 'rest' })); assert.deepEqual([no.status, no.code], [400, 'bad-order']);
  assert.equal((await post('/v1/ally/orders', to(['p-ffffffffffff'], { kind: 'rest' }, { lease_token: LEASE }))).status, 403);
  assert.equal((await post('/v1/ally/me', { me: { character: 'Cora' } })).agent, PERSON.agent); assert.equal((await post('/v1/ally/me', { me: {} }, { authorization: 'x' })).status, 401);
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
