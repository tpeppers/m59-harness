#!/usr/bin/env node
// The lasting orders over the gateway's own socket: who may ask, what is refused, and that every step
// goes out as an ordinary lease-bound broker call. A pretend broker; one loopback server on a free port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BrokerReader, createGatewayServer } from './m59-rts-gateway.mjs';

const TOKEN = 'fixture-control-token-123', LEASE = 'm59l_fixture_commander_lease', GAME = { host: '127.0.0.1', port: 5959 };
let lease = 'active', calls = [], me = { col: 5, row: 5 };
const aggregate = agents => ({ schema: 'm59-broker-rts-read/v1', read_only: true, observed_at: new Date().toISOString(), sequence: `${Date.now()}-1234`,
  health: { pid: 1234, fleet: 'lab', game_server: GAME, sessions: ['t1', 't2'], session_game_servers: { t1: GAME, t2: GAME } }, agents, equipment: {}, spells: {}, inventory: {}, commerce: {},
  looks: Object.fromEntries(agents.map(a => [a, { room: { num: 200, name: 'Inn', size: { rows: 9, cols: 9 } }, you: { object_id: 1, ...me }, vitals: { health: { value: 9, max: 10 } }, objects: [] }])),
  commander: { enabled: true }, control: Object.fromEntries(agents.map(a => [a, { lease_state: lease, lease_id: 'x' }])),
  fleet: { fleet: agents.map(a => ({ agent: a, character: `Bot ${a}`, autopilot: { running: true } })) } });
const fetchBroker = async (url, init) => {
  const u = new URL(url), json = v => ({ ok: true, status: 200, json: async () => v });
  if (u.pathname === '/rts/v1/read') { const a = u.searchParams.getAll('agent'); return json(aggregate(a.length ? a : ['t1', 't2'])); }
  const { params } = JSON.parse(init.body); calls.push(params);
  if (params.name === 'move_intent') me = { col: params.arguments.col, row: params.arguments.row };
  return json({ result: { content: [{ type: 'text', text: JSON.stringify({ accepted: true, started_at: 1 }) }] } });
};
const reader = new BrokerReader({ brokerUrl: 'http://127.0.0.1:1', expectedFleet: 'lab', ordersEnabled: true, controlServer: GAME, allowedAgents: ['t1', 't2'], controlToken: TOKEN, fetchImpl: fetchBroker });
const server = createGatewayServer({ reader });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
let n = 0;
const post = async (path, body, headers = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify({ order_id: `ally-${++n}-0000`, ...body }) }); return { status: r.status, ...await r.json() }; };
const order = (o, extra = {}) => ({ broker_pid: 1234, agents: ['t1'], lease_token: LEASE, order: o, ...extra });
test.after(() => server.close());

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
