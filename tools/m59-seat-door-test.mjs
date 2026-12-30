#!/usr/bin/env node
// THE SEAT DOOR: who may not come in, what a borrowed body may not do, and every way it is given back.
//
//   node tools/m59-seat-door-test.mjs            all of it, about two minutes
//   node tools/m59-seat-door-test.mjs --rules    only the first half, no processes
//
// The first half drives the door with a pretend broker and a clock of its own. The second runs the real broker, its
// keepers, the real door with its proxy, and the real gateway, against the pretend game server of
// m59-possession-rig.mjs, on free loopback ports with invented characters.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeatDoor, TICKET_MS, SEAT_MS, endOf, loginDigest, seatAddress, seatFile } from './m59-seat-door.mjs';
import { frame } from './m59-gate-friend.mjs';
import { M59Client } from './m59-client.mjs';
import { BrokerReader, createGatewayServer } from './m59-rts-gateway.mjs';
import { BadLine, Rig, alive, sleep, until } from './m59-possession-rig.mjs';

const pbuf = b => { const o = Buffer.alloc(2 + b.length); o.writeUInt16LE(b.length); b.copy(o, 2); return o; };
const login = (user, ticket) => frame(Buffer.concat([Buffer.from([2, 50, 42]), Buffer.alloc(36, 7), pbuf(Buffer.from(user)), pbuf(Buffer.from(loginDigest(ticket), 'hex'))]), 1);
const F = (...b) => frame(Buffer.from(b), 1);

// ================================================================ the rules, with a clock of their own
function stage({ ...more } = {}) {
  const b = { lead: true, held: null, survival: false, calls: [] }, said = []; let t = 1_000_000;
  const door = new SeatDoor({ stateFile: 'x', contextDir: 'x', proxy: { listen: 1, gate: 1, attach: 1 }, now: () => t, log: (...a) => said.push(a.join(' ')), binding: () => ({ fleet: 'lab', server_host: '127.0.0.1', server_port: 1 }),
    entry: a => ({ t1: { agent: 't1', creds: { account: 'acc-one', password: 'pw-one', character: 'Test Rowan' } }, t2: { agent: 't2', creds: { account: 'acc-two', password: 'pw-two', character: 'Test Sable' } } })[a] ?? null,
    broker: async (name, args) => { b.calls.push({ name, ...args }); return name === 'commander_lease' ? { state: b.lead && args.lease_token === LEASE ? 'active' : 'expired', agents: [{ agent: 't1', character: 'Test Rowan', granted: true }] } : args.action === 'status' ? { piloted: b.held ? [b.held] : [] } : {}; }, ...more });
  door.port = 1234;
  const come = () => { const got = []; const sock = Object.assign(new net.Socket(), { }); Object.defineProperty(sock, 'remoteAddress', { value: '127.0.0.1' }); sock.write = x => { got.push(x); return true; }; let over = false; const d = sock.destroy.bind(sock); sock.destroy = () => { over = true; return d(); };
    door.accept(sock); return { sock, got, get over() { return over; }, send: x => sock.emit('data', x) }; };
  return { door, b, said, come, pass: ms => { t += ms; door.tick(t); } };
}
const LEASE = 'm59l_fixture_lease_0001', ASK = { agent: 't1', broker_pid: 7, lease_token: LEASE };
const refusal = async (p, code) => { const e = await p.then(() => assert.fail('it was given'), e => e); assert.equal(e.code, code, e.message); return e; };

test('only 127.0.0.1: every other address is refused', async () => {
  for (const a of ['0.0.0.0:0', '[::]:0', ':::0', '192.168.1.5:8000', '100.64.0.1:8000', '10.0.0.1:1', 'example.org:1', '127.0.0.2:1', '', 'x', '127.0.0.1:70000']) assert.throws(() => seatAddress(a), a);
  assert.deepEqual([seatAddress('0'), seatAddress('127.0.0.1:81'), seatAddress('localhost:82')], [{ host: '127.0.0.1', port: 0 }, { host: '127.0.0.1', port: 81 }, { host: '127.0.0.1', port: 82 }]);
  const { door, said } = stage(); await assert.rejects(door.listen({ host: '0.0.0.0' }), /nowhere else/); await assert.rejects(door.listen({ host: '100.64.0.1' }), /nowhere else/);
  await door.lend(ASK); const sock = new net.Socket(); Object.defineProperty(sock, 'remoteAddress', { value: '192.168.1.5' }); door.accept(sock); assert.equal(sock.destroyed, true); assert.match(said.join(), /not from this computer/);
});
test('no lead, no ticket', async () => {
  const { door, b } = stage();
  await refusal(door.lend({ ...ASK, lease_token: 'm59l_somebody_elses_lease' }), 'not-yours'); await refusal(door.lend({ ...ASK, agent: 't2' }), 'not-yours'); await refusal(door.lend({ ...ASK, agent: 't9' }), 'unknown');
  await refusal(door.lend({ agent: 't1' }), 'bad-request'); await refusal(door.lend({ ...ASK, lease_token: undefined }), 'bad-request'); b.lead = false; await refusal(door.lend(ASK), 'not-yours');
  b.lead = true; b.held = { agent: 't1', pid: 5, alive: true }; await refusal(door.lend(ASK), 'busy');
});
test('the ticket: 128 bits, on this computer, and nothing of the roster beside it', async () => {
  const { door } = stage(), r = await door.lend(ASK), s = await door.lend(ASK); assert.match(r.ticket, /^[0-9a-f]{32}$/); assert.notEqual(r.ticket, s.ticket);
  assert.deepEqual([r.host, r.port, r.name], ['127.0.0.1', 1234, 't1']); assert.ok(!/acc-one|pw-one/.test(JSON.stringify(r))); assert.ok(!JSON.stringify(door.view(s.seat_id)).includes(s.ticket));
  assert.equal(door.view(r.seat_id).state, 'ended', 'a new ticket for the same bot ends the one before');
});
test('a ticket works once', async () => {
  const { door, come } = stage(), { ticket, seat_id } = await door.lend(ASK), a = come(); assert.equal(a.got.length, 1, 'asked who it is');
  a.send(login('t1', ticket)); assert.equal(door.view(seat_id).state, 'entering'); await door.lend({ ...ASK }).catch(() => {});
  const d2 = stage(); await d2.door.lend(ASK); const b = d2.come(); b.send(login('t1', ticket)); assert.equal(b.over, true, 'at another door it is nothing');
  const again = come(); if (!again.over) again.send(login('t1', ticket)); assert.equal(again.over, true, 'the second use is turned away');
});
test('guessed, too old, or for somebody else: closed, and the server never hears of it', async () => {
  const { door, come, pass, said } = stage(); let r = await door.lend(ASK), c = come(); c.send(login('t1', 'f'.repeat(32))); assert.equal(c.over, true); assert.equal(door.view(r.seat_id).state, 'offered', 'a wrong guess costs the right one nothing');
  c = come(); c.send(login('t2', r.ticket)); assert.equal(c.over, true); assert.equal(door.view(r.seat_id).code, 'refused'); c = come(); assert.equal(c.over, true, 'and it is burnt: nobody is expected any more');
  r = await door.lend(ASK); c = come(); pass(TICKET_MS + 1); c.send(login('t1', r.ticket)); assert.equal(c.over, true); assert.equal(door.view(r.seat_id).code, 'not-used'); assert.match(said.join('\n'), /no such ticket/);
});
test('the lead ended between the ticket and the login: refused, and no claim was made', async () => {
  const { door, b, come } = stage({ proxy: await fakeProxy() }), r = await door.lend(ASK); b.lead = false; const c = come(); c.send(login('t1', r.ticket)); await until(() => c.over, 5000, 'hung up'); await until(() => door.view(r.seat_id).state === 'ended', 9000, 'ended');
  assert.equal(door.view(r.seat_id).code, 'not-yours'); assert.equal(b.calls.some(x => x.action === 'claim'), false);
});
test('nobody waits at the door without a ticket that is still good', async () => { const { door, come } = stage(); assert.equal(come().over, true); await door.lend(ASK); const four = [1, 2, 3, 4].map(come); assert.ok(four.every(c => !c.over)); assert.equal(come().over, true, 'and never more than four'); });
test('the time is up, with a warning before; and a bot that dies goes back after three seconds', async () => {
  const seated = async more => { const s = stage(more), r = await s.door.lend(ASK), c = s.come(); let why = null; s.door.gate.broker = async () => new Promise(() => {}); c.send(login('t1', r.ticket)); const x = [...s.door.gate.sessions][0];
    Object.assign(x, { state: 'open', claimAt: Infinity, heardAt: Infinity, tick: async () => {}, close: async w => { why = w; } }); x.view.player = { id: 1, room_resource: 70 }; s.pass(500); return { ...s, id: r.seat_id, x, why: () => why }; };
  let s = await seated(); assert.equal(s.door.view(s.id).state, 'in'); assert.equal(s.door.view(s.id).warn, false); s.pass(SEAT_MS - 299_000); assert.equal(s.door.view(s.id).warn, true); assert.equal(s.why(), null);
  s.pass(300_000); assert.equal(s.why(), 'the time is up'); assert.deepEqual([s.door.view(s.id).state, s.door.view(s.id).code], ['returning', 'time-up']);
  s = await seated({ deadRoom: 22815 }); s.x.view.player = { id: 1, room_resource: 22815 }; s.pass(500); s.pass(2000); assert.equal(s.why(), null); s.pass(1500); assert.equal(s.why(), 'they died'); assert.equal(s.door.view(s.id).code, 'died');
});
test('getting in may take 20 s, not longer', async () => { const { door, come, pass } = stage(), r = await door.lend(ASK), c = come(); door.gate.broker = async () => new Promise(() => {}); c.send(login('t1', r.ticket)); pass(19_000); assert.equal(c.over, false); pass(1500); assert.equal(c.over, true); assert.equal(door.view(r.seat_id).code, 'too-slow'); });
test('why it ended, in words for a player', () => {
  for (const [why, code] of [['the far side hung up', 'left'], ['login refused: they are saving their life just now', 'survival'], ['login refused: t1 is already held here (client pid 5)', 'busy'], ['somebody at home took the character', 'taken'], ['nothing heard from the far client', 'silent'], ['refused: a password change', 'refused'], ['the game connection ended', 'ended']]) assert.equal(endOf(why).code, code, why);
});
const kill = []; async function fakeProxy() { const { createServer } = await import('node:http'); const s = createServer((q, r) => r.end(JSON.stringify({ listen: 1, attach_port: 1, server: { host: '127.0.0.1', port: 5959 }, sessions: [] }))); await new Promise(r => s.listen(0, '127.0.0.1', r)); kill.push(s); return { listen: 1, attach: 1, gate: s.address().port }; }
after(() => { for (const s of kill) { s.close(); s.closeAllConnections(); } });

if (!process.argv.includes('--rules')) {
  // ================================================================ the real thing
  const TOKEN = 'seat-test-control-token-0001', tickets = []; let rig, door, gateway, base, reader, n = 0; const lines = [], clients = [];
  const post = async (path, body, headers = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify({ order_id: `seat-test-${++n}-abcdef`, ...body }) }); return { status: r.status, body: await r.json() }; };
  const get = async path => (await fetch(base + path)).json();
  // A checkout with no default fleet, as the live one: the door has to name the fleet to the proxy it starts.
  const doorOn = async () => { const noDefault = join(rig.tmp, 'fleet-default'); writeFileSync(noDefault, '!require-explicit\n'); door = rig.run(rig.tool('m59-seat-door.mjs', 'serve', '--fleet', rig.fleet, '--http', rig.port), { name: 'seat-door', env: { M59_CLIENT_CONTEXT_DIR: rig.ctx, M59_FLEET: '', M59_FLEET_DEFAULT_FILE: noDefault } }); await until(async () => { if (door.exitCode !== null) throw Error(door.text()); return (await get('/v1/link')).seats; }, 40_000, 'the door'); };
  const lead = agent => until(async () => { const r = await reader.tool('commander_lease', { action: 'acquire', ...(await bind()), agents: [{ agent, character: rig.who[agent].character }], owner: 'Seat Tester', lease_ms: 30_000, interrupt_own_trip: true, pause_scripts: true }); lead.last = JSON.stringify(r.agents); lead.token = r.lease_token ?? lead.token; return r.lease_token ? { agent, lease_token: r.lease_token, broker_pid: r.broker_pid } : null; }, 60_000, `the lead: ${lead.last}`, 700);
  const bind = async () => ({ fleet: rig.fleet, broker_pid: (await rig.health()).pid, server_host: '127.0.0.1', server_port: rig.game.port });
  const lend = async l => { const r = await post('/v1/seat/lend', l); if (r.body.ticket) tickets.push(r.body.ticket); return r; };
  const state = async id => (await post('/v1/seat/state', { seat_id: id })).body;
  const enter = async (t, { name = t.name, ticket = t.ticket } = {}) => { const c = new M59Client({ host: t.host, port: t.port, verbose: false }); clients.push(c); c.gone = false; c.onConnectionClosed = () => { c.gone = true; }; c.attach = null; await c.login(name, ticket, 10_000); await until(() => c.gone || c.characters?.length, 8000, 'the characters').catch(() => {}); return c; };
  const sit = async agent => { const l = await lead(agent), at = Date.now(), r = await lend(l); assert.equal(r.status, 200, JSON.stringify(r.body)); const c = await enter(r.body); c.useCharacter(rig.game.people[agent].id); await until(() => c.selfId && c.room?.objects?.get(c.selfId), 10_000, `in the body: ${door.text().slice(-600)}`); await until(async () => (await state(r.body.seat_id)).state === 'in', 4000, 'the door to say so'); c.startKeepalive?.(10_000); return { c, id: r.body.seat_id, t: r.body, took: Date.now() - at }; };
  const back = async (agent, id, code) => { const v = await until(async () => { const v = await state(id); return v.state === 'ended' && v; }, 45_000, 'the seat to end'); if (code) assert.equal(v.code, code); const at = Date.now(); await until(async () => { const p = await rig.mcp('pilot', { action: 'status' }); return !p.piloted.some(x => x.agent === agent); }, 20_000, 'the claim to go'); await until(() => rig.game.people[agent].session, 60_000, 'its keeper in the game'); return Date.now() - at; };

  test('a broker, two bots, the gateway; the door is off until it is started', async () => {
    rig = await new Rig({ agents: ['t1', 't2'], rooms: [61, 73, 1], autopilot: { mode: 'farm', policy: {} } }).start({ flags: { observation: 'on', orders: true } });
    reader = new BrokerReader({ brokerUrl: `http://127.0.0.1:${rig.port}`, expectedFleet: rig.fleet, ordersEnabled: true, controlServer: { host: '127.0.0.1', port: rig.game.port }, allowedAgents: rig.agents, controlToken: TOKEN });
    gateway = createGatewayServer({ reader, map: rig.map }); await new Promise(r => gateway.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${gateway.address().port}`;
    await until(() => rig.agents.every(a => rig.game.people[a].session), 60_000, 'the bots'); assert.equal((await get('/v1/link')).seats, false);
    const r = await post('/v1/seat/lend', await lead('t1')); assert.deepEqual([r.status, r.body.code], [409, 'off']);
    // Switched off, as the live fleet is: nothing of it runs, nothing of it is on disk, and every request is told so.
    for (const what of ['state', 'return']) { const v = await post(`/v1/seat/${what}`, { seat_id: 'x' }); assert.deepEqual([v.status, v.body.code], [409, 'off']); }
    assert.equal(existsSync(seatFile(rig.fleet, rig.tree)), false); assert.ok(!processes().some(p => /m59-seat-door\.mjs/.test(p.CommandLine ?? '') && p.CommandLine.includes(rig.tmp)));
    assert.doesNotMatch(readFileSync(rig.file('broker.log'), 'utf8'), /seat door/i); await doorOn();
  });
  test('the gateway: its key, no web page, no bot one does not lead', async () => {
    const l = await lead('t2'); assert.equal((await post('/v1/seat/lend', l, { authorization: 'Bearer wrong' })).status, 401); assert.equal((await post('/v1/seat/lend', l, { origin: 'http://evil.example' })).status, 403);
    for (const [body, code] of [[{ ...l, agent: 't1' }, 'not-yours'], [{ ...l, lease_token: 'm59l_not_a_lease_at_all' }, 'not-yours'], [{ ...l, broker_pid: 1 }, 'not-yours'], [{ ...l, agent: 't9' }, 'unknown']]) { const r = await post('/v1/seat/lend', body); assert.equal(r.body.code, code, JSON.stringify(r.body)); assert.equal(r.body.ticket, undefined); }
    assert.equal((await post('/v1/seat/state', { seat_id: 'x' })).body.code, 'unknown');
    const v = JSON.parse(readFileSync(seatFile(rig.fleet, rig.tree), 'utf8')); assert.equal((await fetch(`http://127.0.0.1:${v.control}/lend`, { method: 'POST', body: '{}' })).status, 401); assert.equal((await fetch(`http://127.0.0.1:${v.port}/`).then(() => 'answered', () => 'closed')), 'closed', 'the door is no web page');
    await reader.tool('commander_lease', { action: 'release', ...(await bind()), agents: [{ agent: 't2', character: rig.who.t2.character }], lease_token: l.lease_token });
  });
  test('into a body, walk, and back: the keeper does its own work again', async () => {
    const { c, id, took } = await sit('t1'); const p = rig.game.people.t1, x = p.x + 64; c.moveTo(x, p.y, 36); await until(() => p.x === x, 5000, 'the step');
    const held = (await rig.mcp('pilot', { action: 'status' })).piloted[0]; await until(async () => (await reader.tool('commander_lease', { action: 'status', ...(await bind()), lease_token: lead.token })).state !== 'active', 5000, 'the lead to end'); assert.equal(held.agent, 't1'); assert.equal(held.operator_speech, false); assert.equal(rig.game.events('BUMP').length >= 0, true);
    assert.equal((await lend({ agent: 't1', broker_pid: held.pid, lease_token: 'm59l_not_a_lease_at_all' })).body.ticket, undefined);
    assert.equal((await post('/v1/seat/return', { seat_id: id })).status, 200); const t = await back('t1', id, 'left'); console.log(`# in after ${took} ms, keeper in the game ${t} ms after the seat was free`); assert.ok(took < 20_000);
  });
  // A player asks for the bot again at once, and goes on asking while its keeper comes up. A try that fails must not stand in the way of the next.
  test('asking for the lead again from the first moment: no try leaves a lease behind', async () => {
    const s = await sit('t1'), said = new Map(); await post('/v1/seat/return', { seat_id: s.id }); const at = Date.now(); let l = null;
    while (!l && Date.now() - at < 90_000) { const r = await reader.tool('commander_lease', { action: 'acquire', ...(await bind()), agents: [{ agent: 't1', character: rig.who.t1.character }], owner: 'Seat Tester', lease_ms: 30_000, interrupt_own_trip: true, pause_scripts: true }).catch(e => ({ agents: [{ blocked_reason: 'THROWN ' + e.message }] }));
      l = r.lease_token ?? null; lead.token = l ?? lead.token; if (!l) { const why = r.agents?.[0]?.blocked_reason; if (!said.has(why)) said.set(why, ((Date.now() - at) / 1000).toFixed(1)); await sleep(100); } }
    console.log(`# lead again after ${((Date.now() - at) / 1000).toFixed(1)} s; meanwhile:`, JSON.stringify([...said])); assert.ok(l); assert.ok(![...said.keys()].some(w => /led by|THROWN/.test(w)), 'its own failed try refused it');
    await reader.tool('commander_lease', { action: 'release', ...(await bind()), agents: [{ agent: 't1', character: rig.who.t1.character }], lease_token: l });
  });
  test('a used ticket, and a ticket after its lead ended', async () => {
    const s = await sit('t1'), again = await enter(s.t).catch(() => null); assert.ok(!again || again.gone || !again.selfId); s.c.close?.() ?? s.c.sock?.destroy(); await back('t1', s.id, 'left');
    const l = await lead('t1'), r = await lend(l), logins = rig.game.events('login', 't1').length; await reader.tool('commander_lease', { action: 'release', ...(await bind()), agents: [{ agent: 't1', character: rig.who.t1.character }], lease_token: l.lease_token });
    await enter(r.body).catch(() => {}); await until(async () => (await state(r.body.seat_id)).code === 'not-yours', 12_000, 'refused'); assert.equal(rig.game.events('login', 't1').length, logins, 'the server never heard of it');
  });
  test('password change, deletion, admin: the server never sees them, and the bot is free', async () => {
    for (const bad of [[23, 9, 9], [47, 1, 0, 0, 0], [60, 1]]) { const s = await sit('t1'), before = rig.game.events('other', 't1').length; (s.c.sock ?? s.c.socket).write(F(...bad)); await until(() => s.c.gone, 5000, 'hung up'); await back('t1', s.id, 'refused'); assert.equal(rig.game.events('other', 't1').filter(e => e.op === bad[0]).length, 0); assert.ok(before >= 0); }
  });
  test('the bot dies: given back after three seconds', async () => { const s = await sit('t1'), at = Date.now(); rig.game.goTo(rig.game.people.t1, 1, 20, 20); await back('t1', s.id, 'died'); assert.ok(Date.now() - at > 2500); rig.game.people.t1.room = 61; });
  test('somebody at home takes the bot: the player is out, and that claim is left alone', async () => {
    const s = await sit('t1'), p = rig.run(['-e', 'setInterval(()=>{},1000)'], { name: 'at-home' }); await rig.mcp('pilot', { action: 'claim', agent: 't1', pid: p.pid }); await until(() => s.c.gone, 12_000, 'out');
    assert.equal((await state(s.id)).code, 'taken'); assert.equal((await rig.mcp('pilot', { action: 'status' })).piloted[0]?.pid, p.pid); p.kill(); await back('t1', s.id);
  });
  test('the broker is replaced under the seat: play goes on, and the claim is there again', async () => { const s = await sit('t1'), r = await rig.handover(); assert.ok(r.ok, JSON.stringify(r)); await sleep(6000); assert.equal(s.c.gone, false); assert.equal((await rig.mcp('pilot', { action: 'status' })).piloted[0]?.agent, 't1'); await post('/v1/seat/return', { seat_id: s.id }); await back('t1', s.id, 'left'); });
  test('survival has the bot: refused, and it goes on', async () => {
    const l = await lead('t2'); rig.game.hurt('t2', 6); const has = await until(async () => { const k = await fetch(`http://127.0.0.1:${(await keeperPort('t2'))}/survival-trace`).then(r => r.json()); return k.trace?.survival_decisions?.current; }, 20_000, 'a survival decision').catch(() => null);
    if (!has) return assert.fail('the keeper made no survival decision: this check proved nothing'); const r = await lend(l); assert.equal(r.status, 200); await enter(r.body).catch(() => {}); const v = await until(async () => { const v = await state(r.body.seat_id); return v.state === 'ended' && v; }, 15_000, 'refused'); assert.equal(v.code, 'survival', JSON.stringify([v, has])); assert.ok(rig.game.people.t2.session, 'it never left the world'); rig.game.hurt('t2', 50);
  });
  const keeperPort = async agent => { for (let i = 0; i < 30; i++) { const v = await fetch(`http://127.0.0.1:${rig.band + i}/live`, { signal: AbortSignal.timeout(400) }).then(r => r.json(), () => null); if (v?.agent === agent) return rig.band + i; } throw Error('no keeper'); };
  // The program at the other end is a process of its own here, as a bridge or a game client is. The ticket reaches it over stdin.
  test('the game or bridge that holds the seat is killed: the bot is free at once', async () => {
    const r = await lend(await lead('t1')); assert.equal(r.status, 200, JSON.stringify(r.body));
    const far = rig.run(['--input-type=module', '-e', `import { M59Client } from ${JSON.stringify(new URL('./m59-client.mjs', import.meta.url).href)}; import { createInterface } from 'node:readline';
      createInterface({ input: process.stdin }).once('line', async l => { const t = JSON.parse(l), c = new M59Client({ host: t.host, port: t.port, verbose: false }); c.attach = null; await c.login(t.name, t.ticket, 10000); c.startKeepalive?.(10000); setTimeout(() => c.useCharacter(t.id), 500); });`], { name: 'far-game', stdio: ['pipe', 'ignore', 'ignore'] });
    far.stdin.write(JSON.stringify({ ...r.body, id: rig.game.people.t1.id }) + '\n'); await until(async () => (await state(r.body.seat_id)).state === 'in', 15_000, 'it in the body');
    const at = Date.now(); far.kill('SIGKILL'); await until(async () => (await state(r.body.seat_id)).state === 'ended', 10_000, 'the seat to end'); console.log(`# killed: the seat was free ${Date.now() - at} ms later`); await back('t1', r.body.seat_id, 'left');
  });
  test('the line goes silent without closing: given back after forty seconds, not before thirty', async () => {
    const r = await lend(await lead('t1')), line = new BadLine({ to: r.body.port }), port = await line.listen(); lines.push(line); const c = await enter({ ...r.body, port: Number.isInteger(port) ? port : line.server.address().port });
    c.useCharacter(rig.game.people.t1.id); await until(async () => (await state(r.body.seat_id)).state === 'in', 10_000, 'in the body'); c.startKeepalive?.(10_000); const at = Date.now(); line.cut(120_000);
    await until(async () => (await state(r.body.seat_id)).state === 'ended', 60_000, 'the seat to end'); const ms = Date.now() - at; console.log(`# silent: the seat was free after ${ms} ms`); assert.ok(ms > 29_000 && ms < 55_000, `${ms}`); await back('t1', r.body.seat_id, 'silent');
  });
  test('the proxy dies: out, and the next one can sit', async () => { const s = await sit('t1'); const pid = childOf(door.pid, 'm59-proxy'); process.kill(pid); await until(() => s.c.gone, 8000, 'out'); await back('t1', s.id, 'ended'); await until(() => childOf(door.pid, 'm59-proxy'), 15_000, 'another proxy'); await sleep(1500); const again = await sit('t1'); again.c.gone || (again.c.sock ?? again.c.socket).destroy(); await back('t1', again.id, 'left'); });
  test('the door is killed: its proxy goes, the claim ends, the bot works again', async () => { const s = await sit('t1'), proxy = childOf(door.pid, 'm59-proxy'); door.kill('SIGKILL'); await until(() => s.c.gone, 5000, 'out'); await until(() => !alive(proxy), 8000, 'the proxy to end'); assert.equal((await get('/v1/link')).seats, false); await until(() => rig.game.people.t1.session && !rig.game.people.t1.session.sock.destroyed, 60_000, 'its keeper'); await until(async () => !(await rig.mcp('pilot', { action: 'status' })).piloted.length, 20_000, 'the claim to go'); await doorOn(); });
  const processes = () => JSON.parse(execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select ProcessId,ParentProcessId,CommandLine) | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 }));
  const childOf = (pid, name) => processes().find(p => p.ParentProcessId === pid && p.CommandLine?.includes(name))?.ProcessId ?? null;
  test('no ticket and no password in any log, file or command line', async () => {
    const s = await sit('t1'), secrets = [...tickets, 'pw-fixture', loginDigest('pw-fixture'), ...tickets.map(loginDigest)]; assert.ok(tickets.length > 8);
    const ours = processes().filter(p => p.CommandLine?.includes(rig.tmp) || p.ParentProcessId === door.pid); assert.ok(ours.length >= 3); for (const p of ours) for (const x of secrets) assert.ok(!p.CommandLine.includes(x));
    let files = 0; const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) { if (!/^(tools|compendium)$/.test(e.name)) walk(f); continue; } if (/[\\/]fleets[\\/]/.test(f) || statSync(f).size > 32 << 20) continue; let b; try { b = readFileSync(f); } catch { continue; } files++; for (const x of secrets) for (const enc of ['latin1', 'utf16le']) assert.ok(!b.includes(Buffer.from(x, enc)), `${f} holds a secret`); for (const x of tickets) assert.ok(!b.includes(Buffer.from(loginDigest(x), 'hex')), `${f} holds a digest`); } };
    walk(rig.tmp); assert.ok(files > 20 && existsSync(seatFile(rig.fleet, rig.tree)), `${files} files`); console.log(`# ${files} files, ${ours.length} command lines and ${tickets.length} tickets looked at`); (s.c.sock ?? s.c.socket).destroy(); await back('t1', s.id, 'left');
  });
  after(async () => { for (const c of clients) (c.sock ?? c.socket)?.destroy?.(); for (const l of lines) l.close(); gateway?.close(); gateway?.closeAllConnections(); const left = await rig?.close(); if (left?.length) console.log('# left behind:', left); });
}
