#!/usr/bin/env node
// m59-possession-broker-test.mjs -- THE REAL BROKER WHILE CHARACTERS CHANGE HANDS.
//
//   node tools/m59-possession-broker-test.mjs            about five minutes
//   node tools/m59-possession-broker-test.mjs --keep     leaves the temporary folder and its log
//   ... --only=lease                                     the start, and the steps with this word in them
//
// The broker cannot be imported without starting one, so this starts one: a copy of tools/ and
// substrate/ in a temporary folder, its own roster of 26 invented characters, and a small stand-in in
// place of m59-keeper-process.mjs. The stand-in answers like a keeper and records every login. The
// person's client, the plan proxy and the game world are files and loopback sockets owned by this test.
//
// WHAT IT HOLDS THE BROKER TO:
//   the flag file: missing, trial, on, broken; one hung keeper of 26 costs a frame under 600 ms;
//   taking control, walking, a live broker handover, leaving: a row in EVERY frame, nothing to click
//   while nothing is live, no jump back, and nobody logged in over the person;
//   client exit, then the watcher's stop, then the keeper's login, without waiting for the 45 s sweep;
//   orders: token, Origin, forwarding, admission, delivery, the end at a handover, and back after a
//   handover that failed; a cold start beside a watched person; a friend's speech is not an instruction.
//
// Offline, 127.0.0.1 only, no window, no game server. Everything started here is stopped by its pid.

import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGuide, renderGuideRequest } from './m59-guide-format.mjs';

const KEEP = process.argv.includes('--keep'), ONLY = process.argv.find(a => a.startsWith('--only='))?.slice(7);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'm59-possession-broker-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms, what) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await f(); if (v) return v; }
  throw Error(`not within ${ms} ms: ${what}`);
};
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const writeFile = (file, text) => { writeFileSync(file + '.new', text); for (let i = 0; ; i++) try { return renameSync(file + '.new', file); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4); } };

// ---------------------------------------------------------------- the stand-in keeper
const KEEPER = `
import http from 'node:http'; import net from 'node:net'; import { readFileSync, appendFileSync } from 'node:fs';
const arg = n => process.argv[process.argv.indexOf('--' + n) + 1], agent = arg('agent'), dir = process.env.FIXTURE_WORLD;
const attach = process.env.M59_KEEPER_ATTACH ? JSON.parse(process.env.M59_KEEPER_ATTACH) : null;
let last = null;
const world = () => { try { last = JSON.parse(readFileSync(dir + '/' + agent + '.json', 'utf8')); } catch {} return last; };
const event = (what, extra = {}) => appendFileSync(dir + '/events.jsonl', JSON.stringify({ at: Date.now(), what, agent, pid: process.pid, ...extra }) + '\\n');
event('start', { attach }); process.on('exit', () => event('exit'));
let sock = null, connected = false, inGame = false, revision = 1, seen = null, selfAt = null;
const login = () => { if (world().person) event('BUMP'); else event('login'); connected = !world().person; inGame = true; revision++; look(); };
const look = () => { const w = world(); if (!attach && w.person) connected = false;
  if (connected && (!seen || !attach || attach.self)) { if (!seen || w.x !== seen.x || w.y !== seen.y || w.room !== seen.room) selfAt = Date.now(); seen = { ...w }; }
  else if (connected) seen = { ...w, x: seen.x, y: seen.y };
  return seen ?? w; };
if (attach && world().deaf) {} else if (attach) { sock = net.connect(attach.port, '127.0.0.1', () => { sock.write(JSON.stringify(attach) + '\\n'); connected = inGame = true; look(); });
  sock.on('error', () => {}); sock.on('close', () => { connected = false; }); }
else setTimeout(login, world().login_ms ?? 200);
setInterval(look, 50);
const wire = w => ({ resolved_room_num: w.room, room_resource_id: w.rsc, room_security_u32: w.room * 3 });
const body = o => ({ id: o.id, name: o.name, x: o.x, y: o.y, col: o.x >> 6, row: o.y >> 6, degrees: 0, angle: 0, flags: o.player ? 12 : 8, is_player: !!o.player, can_attack: true });
const head = () => ({ agent, character: world().character, pid: process.pid, in_game: inGame, connected, connection_revision: revision,
  ridealong: attach ? { agent, client_pid: attach.client_pid, attach_port: attach.port, gate_control: attach.gate_control, player: world().id, ...(attach.watch ? { watch: true } : {}), operator_speech: attach.operator_speech } : null });
http.createServer(async (req, res) => {
  while (world().hang) await new Promise(r => setTimeout(r, 50));
  let text = ''; try { for await (const c of req) text += c; } catch { return; }   // the broker gave up on it
  const send = v => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  const path = req.url.split('?')[0], w = look();
  if (path === '/live') return send({ schema: 'm59-keeper-live/v1', ok: inGame && connected, ...head(), dormancy: null, pending_successor: null, saves: [] });
  if (path === '/state') return send({ ...head(), as_of_ms: 0, room: { num: w.room, name: w.room_name }, room_wire: wire(w), you: { id: w.id, col: w.x >> 6, row: w.y >> 6, x: w.x, y: w.y },
    hp: { value: 40, max: 50 }, mana: { value: 10, max: 20 }, vigor: { value: 100, max: 200 }, objects: [], exits: [], inventory: [], skills: [], spells: [], saves: [] });
  if (path === '/room-view') { if (w.broken) return res.end('{"room_num":'); const me = body({ ...w, name: w.character, player: true });
    return send({ room_num: w.room, room_name: w.room_name, room_wire: wire(w), cols: 50, rows: 48, self: { ...me, object_id: w.id },
      objects: [{ ...me, is_self: true }, ...w.objects.map(body)], ...(w.legacy ? {} : { pid: process.pid, connected, in_game: inGame, self_pos_at: selfAt, self_forward: !!(attach?.watch && attach.self) }) }); }
  if (path === '/chat') { event('heard', { n: w.chat?.length ?? 0 }); return send({ agent, pid: process.pid, seq: w.chat?.length ?? 0, messages: (w.chat ?? []).map((m, i) => ({ seq: i + 1, ...m })) }); }
  if (path === '/action') { event('action', { body: JSON.parse(text) }); return send({ ok: true }); }
  if (path === '/rejoin') { event('rejoin'); login(); return send({ ok: true }); }
  if (path === '/stop') { send({ ok: true }); event('stop'); sock?.destroy(); setTimeout(() => process.exit(0), 30); return; }
  send({});
}).listen(Number(arg('port')), '127.0.0.1');
`;

// ---------------------------------------------------------------- the fixture
const map = JSON.parse(readFileSync(join(ROOT, 'substrate', 'm59-map.json'), 'utf8'));
const FIELD = map.rooms['3'], NEXT = map.rooms['5'];
const AGENTS = Array.from({ length: 26 }, (_, i) => `a${i + 1}`);
const NAME = Object.fromEntries(AGENTS.map((a, i) => [a, `Fixture ${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i]}rin`]));
const WORLD = join(tmp, 'world'), CTX = join(tmp, 'context'), FLEET = 'fixture', FLAGS = join(CTX, `possession-${FLEET}.json`);
const TOKEN_FILE = join(CTX, 'guide', `orders-${FLEET}.token`), ROSTER = join(tmp, 'tree', 'substrate', 'fleets', `${FLEET}.json`);
const LOG = join(tmp, 'broker.log');

const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
async function freeBand() {                                  // a hundred ports the broker will take as its own
  for (let base = 21_000; base < 48_000; base += 100) {
    const free = await Promise.all(Array.from({ length: 30 }, (_, i) => new Promise(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(base + i, '127.0.0.1', () => s.close(() => r(true))); })));
    if (free.every(Boolean)) return base;
  }
  throw Error('no free ports');
}

const people = {};
const put = (agent, change) => writeFile(join(WORLD, `${agent}.json`), JSON.stringify(Object.assign(people[agent], change)));
const events = (what, agent) => readFileSync(join(WORLD, 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(e => (!what || e.what === what) && (!agent || e.agent === agent));
const flags = v => writeFile(FLAGS, typeof v === 'string' ? v : JSON.stringify(v));

for (const [i, agent] of AGENTS.entries())
  people[agent] = { character: NAME[agent], id: 1000 + i, x: 640 + i * 64, y: 640, room: FIELD.num, room_name: FIELD.name, rsc: FIELD.roomRsc, person: false, objects: [{ id: 9000 + i, name: 'moss crab', x: 700 + i * 64, y: 700 }] };

// The plan proxy as the broker sees it: a status page and an attach port.
const proxy = { sessions: new Map(), attached: new Map() };
const attachServer = net.createServer(sock => {
  let me = null, text = '';
  sock.on('error', () => {});
  sock.on('data', d => { text += d; if (me || !text.includes('\n')) return; me = JSON.parse(text.split('\n')[0]); if (!proxy.sessions.has(me.agent)) return sock.destroy(); proxy.attached.set(me.agent, { sock, hello: me }); });
  sock.on('close', () => { if (me && proxy.attached.get(me.agent)?.sock === sock) proxy.attached.delete(me.agent); });
});
let gamePort, attachPort, gatePort;
const gate = http.createServer((req, res) => proxy.silent ? req.socket.destroy() : res.end(JSON.stringify({ pid: process.pid, attach_port: attachPort, gate_control: gatePort, server: { host: '127.0.0.1', port: gamePort },
  sessions: [...proxy.sessions].map(([agent]) => { const a = proxy.attached.get(agent); return { player_id: people[agent].id, in_game: true, gate: null, attached: a ? { agent, watch: a.hello.watch === true } : null }; }) })));

// A debug client: a real process to claim, and the files it writes.
const started = [];
const run = (args, options = {}) => { const c = spawn(process.execPath, args, { windowsHide: true, stdio: 'ignore', ...options }); started.push(c); return c; };
function enter(agent, { guide = false } = {}) {
  const child = run(['-e', 'setInterval(()=>{},1e6)']), w = people[agent];
  proxy.sessions.set(agent, true); put(agent, { person: true });
  const c = { agent, pid: child.pid, child, facts: [], session: `s${child.pid}` };
  const write = () => {
    const at = Date.now(), px = (w.x - 64) * 16, py = (w.y - 64) * 16;
    const head = [at, c.pid, encodeURIComponent(`127.0.0.1:${gamePort}`), `fixture-${agent}`, encodeURIComponent(w.character), w.id, 77, w.rsc, w.room * 3];
    writeFile(join(CTX, 'native', `${c.pid}.tsv`), `M59CTXREQ\t1\t${head.join('\t')}\nP\t${px}\t${py}\t0\nEND\n`);
    if (guide && existsSync(join(CTX, 'guide', 'in')))
      writeFile(join(CTX, 'guide', 'in', `${c.pid}.tsv`), renderGuideRequest({ at, pid: c.pid, session: c.session, server: `127.0.0.1:${gamePort}`, account: `fixture-${agent}`, character: w.character,
        player_id: w.id, room_object: 77, room_resource: w.rsc, room_security: w.room * 3, caps: ['orders'], front: true, display: true, idle_s: 0, position: { x: px, y: py, angle: 0 }, target: null, facts: c.facts }));
  };
  write(); c.timer = setInterval(() => { try { write(); } catch {} }, 200);   // the broker may be reading it: next time
  c.out = () => { try { return parseGuide(readFileSync(join(CTX, 'guide', 'out', `${c.pid}.tsv`), 'utf8'), Date.now()); } catch { return null; } };
  c.leave = async ({ closeAfter = 0 } = {}) => {
    clearInterval(c.timer); child.kill(); await sleep(closeAfter);
    c.closedAt = Date.now(); put(agent, { person: false }); proxy.sessions.delete(agent); proxy.attached.get(agent)?.sock.destroy();
  };
  return c;
}

const writeRoster = agents => writeFileSync(ROSTER, JSON.stringify(Object.fromEntries(agents.map(a => [a, { credentials: { account: `fixture-${a}`, password: 'unused', character: NAME[a], host: '127.0.0.1', port: gamePort }, autopilot: { mode: 'farm', policy: {} } }]))));

// The broker.
const url = {}, brokers = new Set();
async function startBroker(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(M59_|MERIDIAN)/i.test(k)) delete env[k];
  const fd = openSync(LOG, 'a');
  const child = spawn(process.execPath, [join(tmp, 'tree', 'tools', 'm59-broker.mjs'), '--http', String(url.port), '--dashboard', String(url.dash), '--fleet', FLEET], {
    cwd: join(tmp, 'tree'), windowsHide: true, stdio: ['ignore', fd, fd],
    env: { ...env, M59_KEEPER_PORT_BASE: String(url.band), M59_CLIENT_CONTEXT_DIR: CTX, M59_NO_PLAN_DESK: '1', M59_HOST: '127.0.0.1', M59_PORT: String(gamePort), M59_BIND: '127.0.0.1', M59_DASHBOARD_BIND: '127.0.0.1', M59_KEEPER_CONCURRENCY: '3', M59_ABILITY_SWEEP_MS: '0', FIXTURE_WORLD: WORLD, ...extra } });
  brokers.add(child.pid);
  await until(async () => { if (child.exitCode !== null) throw Error('the broker stopped'); return health().catch(() => null); }, 120_000, 'a broker');
  return child;
}
const get = async path => { const r = await fetch(`http://127.0.0.1:${url.port}${path}`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(20_000) }); return { status: r.status, body: await r.json() }; };
const health = async () => (await get('/health')).body;
const read = async (...agents) => { const r = await get('/rts/v1/read' + (agents.length ? `?agents=${agents}` : '')); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const tool = async (name, args) => {
  const r = await fetch(`http://127.0.0.1:${url.port}/`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const text = (await r.json()).result.content[0].text;
  try { return JSON.parse(text); } catch { return { error: text }; }
};
const claim = (c, extra = {}) => tool('pilot', { action: 'claim', agent: c.agent, pid: c.pid, ...extra });
const watch = c => tool('pilot', { action: 'watch', agent: c.agent, pid: c.pid, fleet_state: ROSTER, player: people[c.agent].id, attach_port: attachPort, gate_control: gatePort });
const call = async (what, body, { headers = {}, token = readFileSync(TOKEN_FILE, 'utf8').trim(), text } = {}) => {
  // node:http, because fetch will not send the headers a browser or a proxy would.
  const payload = text ?? JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: url.port, path: `/orders/v1/${what}`, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }, res => {
      let out = ''; res.on('data', d => { out += d; }); res.on('end', () => resolve({ status: res.statusCode, body: out ? JSON.parse(out) : null })); });
    req.on('error', reject); req.end(payload);
  });
};
let clicks = 0;
const click = async (agent, action, target) => {
  const w = people[agent];
  return { schema: 'm59-orders/1', order: { id: `click-${++clicks}`, clicked_at: Date.now(), action, target,
    binding: { fleet: FLEET, broker_pid: (await health()).pid, agent, character: w.character, player_id: w.id, room: w.room, room_resource_id: w.rsc, room_security_u32: w.room * 3 } } };
};

// Every frame of one character, as C&C would poll it.
function sample(agent) {
  const frames = []; let on = true;
  const loop = (async () => { while (on) {
    const t = Date.now();
    // A poll whose connection closed under it at a handover is simply made again, and counted.
    try { const v = await read(agent).catch(e => { if (e.message !== 'fetch failed') throw e; S.cut = (S.cut ?? 0) + 1; return read(agent); }); frames.push({ t, took: Date.now() - t, row: v.looks[agent], control: v.control[agent], pid: v.health.pid }); }
    catch (e) { frames.push({ t, took: Date.now() - t, row: { error: `read: ${e.message}` } }); }
    await sleep(100);
  } })();
  return { frames, stop: async () => { on = false; await loop; return frames; } };
}
function soundFrames(frames, what) {
  const lost = frames.filter(f => f.row?.error);
  assert.deepEqual(lost.map(f => f.row.error), [], `${what}: a row in every one of ${frames.length} frames`);
  for (const { row, t } of frames) {
    const { contents, position } = row.observation;
    if (contents.quality !== 'live') assert.deepEqual([row.objects, row.exits, contents.source], [[], [], 'none'], `${what}: nothing to click while nothing is live`);
    else assert.ok(t - contents.at_ms <= 3700, `${what}: live contents are at most 3 s old`);
    assert.ok(Number.isFinite(row.you.x) && position.at_ms <= Date.now(), what);
  }
  let far = -Infinity;                                       // everybody here walks to the right
  for (const { row } of frames) { assert.ok(row.you.x >= far - 64, `${what}: back from ${far} to ${row.you.x}`); far = Math.max(far, row.you.x); }
}
const isLive = row => row?.observation?.contents.quality === 'live';
const noBump = what => assert.deepEqual(events('BUMP'), [], `${what}: nobody was logged in over a person`);

const tests = [];
const test = (name, f) => tests.push([name, f]);
const S = {};                                                 // what one step leaves for the next

test('no flag file: today\'s answer, plus who holds the character', async () => {
  const v = await until(async () => { const v = await read().catch(() => null); return v?.agents.length === 26 && AGENTS.every(a => v.looks[a]?.you?.x) && v; }, 240_000, 'all 26 characters');
  assert.ok(AGENTS.every(a => !('observation' in v.looks[a]) && v.looks[a].objects.length === 1 && v.control[a].holder === 'keeper'));
  const h = await health();
  assert.equal(h.possession.observation, 'off'); assert.ok(!('person_orders' in h)); assert.ok(!existsSync(TOKEN_FILE));
  assert.equal((await call('people', {}, { token: 'x'.repeat(64) })).status, 401);
});

test('trial touches only the characters it names; then on', async () => {
  flags({ observation: 'trial', agents: ['a1'], orders: false });
  const v = await until(async () => { const v = await read(); return v.looks.a1.observation && v; }, 7000, 'the trial');
  assert.ok(!('observation' in v.looks.a2)); assert.equal(v.looks.a2.objects.length, 1);
  assert.deepEqual({ ...v.looks.a1.observation, contents: { ...v.looks.a1.observation.contents, at_ms: 0 }, position: { ...v.looks.a1.observation.position, at_ms: 0 } },
    { holder: 'keeper', contents: { source: 'keeper', quality: 'live', at_ms: 0 }, position: { source: 'keeper', quality: 'live', at_ms: 0 } });
  flags('\uFEFF' + JSON.stringify({ observation: 'on', agents: [], orders: true }));       // as PowerShell writes it
  await until(async () => (await health()).person_orders, 7000, 'orders on');
  const w = await read(); assert.ok(AGENTS.every(a => isLive(w.looks[a])), JSON.stringify(AGENTS.filter(a => !isLive(w.looks[a]))));
});

test('a broken flag file changes nothing and is logged', async () => {
  flags('{ "observation": "on", "agents": [');
  await until(() => /possession-fixture\.json is not usable/.test(readFileSync(LOG, 'utf8')), 7000, 'the complaint');
  assert.equal((await health()).possession.observation, 'on'); assert.ok((await health()).person_orders);
  flags({ observation: 'sometimes', orders: true }); await sleep(5500);
  assert.equal((await health()).possession.observation, 'on');
  flags({ observation: 'on', agents: [], orders: true });
});

test('one hung keeper of 26 costs a frame less than 600 ms, and only its own row goes stale', async () => {
  await read(); put('a26', { hang: true });
  const beats = [Date.now()]; let beating = true; const beat = (async () => { while (beating) { await health(); beats.push(Date.now()); await sleep(40); } })();
  const took = [], slow = [], end = Date.now() + 16_000; let v, refused = 0, wentNone = null;
  for (const from = Date.now(); Date.now() < end; await sleep(150)) {
    const t = Date.now(); v = await read(); took.push(Date.now() - t); if (took.at(-1) >= 600) slow.push([t, Date.now()]);
    if (!AGENTS.slice(0, 25).every(a => isLive(v.looks[a]))) refused++;
    if (!isLive(v.looks.a26)) { wentNone ??= Date.now() - from; assert.deepEqual(v.looks.a26.objects ?? [], []); }
  }
  took.sort((a, b) => a - b); S.hung = { reads: took.length, p50: took[took.length >> 1], max: took.at(-1), contents_none_after_ms: wentNone };
  put('a26', { hang: false }); await sleep(1500);
  // When the broker's one thread stands still (a busy machine, or the learning summary it works out for
  // everybody once a minute) every request is late, hung keeper or not. A steady /health, which asks no
  // keeper anything, shows for how long. What is left of a slow frame without that time must fit.
  beating = false; await beat;
  const still = beats.slice(1).map((t, i) => [beats[i], t]).filter(([a, b]) => b - a >= 400), overlap = (a, b) => still.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
  const stood = overlap(end - 16_000, end), unexplained = slow.filter(([a, b]) => b - a - overlap(a, b) >= 600);
  S.hung.broker_stood_still_ms = stood;
  S.hung.over_600 = slow.length; S.hung.over_600_without_a_broker_stall = unexplained.length;
  assert.equal(unexplained.length, 0, JSON.stringify(S.hung)); assert.ok(took[Math.floor(took.length * 0.9) - 1] < 600, JSON.stringify(S.hung)); assert.equal(refused, 0, 'the other 25 stay live');
  assert.ok(wentNone > 2000 && wentNone < 4000 + stood, String(wentNone)); assert.ok(v.looks.a26.error, 'and after ten more seconds it is an error, as today');
  await until(async () => isLive((await read('a26')).looks.a26), 12_000, 'the hung keeper back');
});

test('one keeper that sends nonsense leaves the other 25 alone; the 3D page has places between squares', async () => {
  put('a24', { broken: true });
  const v = await until(async () => { const v = await read(); return !isLive(v.looks.a24) && v; }, 6000, 'a picture that cannot be read');
  assert.deepEqual(v.looks.a24.objects ?? [], []);
  assert.ok(AGENTS.filter(a => a !== 'a24').every(a => isLive(v.looks[a])));
  put('a24', { broken: false }); await until(async () => isLive((await read('a24')).looks.a24), 5000, 'and back');
  put('a3', { x: people.a3.x + 16 });
  const page = await until(async () => { const r = await fetch(`http://127.0.0.1:${url.dash}/room3d-data/${encodeURIComponent(NAME.a3)}`).then(r => r.json()); return r.self && r.self.x % 1 !== 0 && r; }, 5000, 'a place between squares');
  assert.equal(page.self.x, people.a3.x / 64 - 1.5); assert.equal(page.objects.find(o => o.t === 0).x, page.self.x);
});

test('an old keeper that does not say whether it is connected is live only while it plays', async () => {
  put('a25', { legacy: true }); await sleep(600);
  await until(async () => isLive((await read('a25')).looks.a25), 5000, 'live');
  const c = enter('a25'); await claim(c);
  const v = await until(async () => { const v = await read('a25'); return !isLive(v.looks.a25) && v; }, 6000, 'not live once it is bumped'); assert.equal(v.looks.a25.observation.position.source, 'client'); assert.equal(v.control.a25.holder, 'person');
  await c.leave(); put('a25', { legacy: false });
});

test('taking control: the row stays, is honest, and follows the person', async () => {
  S.s = sample('a1'); await sleep(500);
  const c = S.c = enter('a1', { guide: true }), entered = Date.now();
  await until(async () => (await read('a1')).looks.a1.observation.contents.quality === 'none', 3000, 'creatures withdrawn');
  assert.ok(!(await claim(c)).error);
  const v = await until(async () => { const v = await read('a1'); return v.looks.a1.observation.position.source === 'client' && v; }, 3000, 'the client\'s own position');
  assert.equal(v.control.a1.holder, 'person'); assert.equal(v.control.a1.lease_state, 'blocked');
  const w = await watch(c); assert.equal(w.ok, true, JSON.stringify(w));
  await until(async () => { const { a1 } = (await read('a1')).looks; return isLive(a1) && a1.observation.position.source === 'watcher'; }, 5000, 'the watcher');
  S.takeover = Date.now() - entered;
  const hello = proxy.attached.get('a1').hello; assert.deepEqual([hello.watch, hello.self], [true, true], 'it asks for the person\'s own moves');
  for (let i = 0; i < 12; i++) { put('a1', { x: people.a1.x + 60 }); await sleep(250); }
  await until(async () => (await read('a1')).looks.a1.you.x === people.a1.x, 1500, 'the last step');
  put('a1', { room: NEXT.num, room_name: NEXT.name, rsc: NEXT.roomRsc });
  await until(async () => { const { a1 } = (await read('a1')).looks; return a1.room.num === NEXT.num && isLive(a1); }, 1500, 'a new room, before the two-second state poll');
  const flipped = JSON.stringify({ observation: 'on', self_forward: false, orders: true });
  flags(flipped); await until(async () => (await read('a1')).looks.a1.observation.position.source === 'client', 7000, 'self_forward:false');
  flags({ observation: 'on', orders: true }); await until(async () => (await read('a1')).looks.a1.observation.position.source === 'watcher', 7000, 'self_forward:true');
  const sockThen = proxy.attached.get('a1').sock;
  proxy.silent = true; await sleep(5000); proxy.silent = false; await sleep(1500);
  assert.equal(proxy.attached.get('a1')?.sock, sockThen, 'a proxy that misses a status poll does not end the watch'); assert.ok(isLive((await read('a1')).looks.a1));
  noBump('taking control');
});

test('the orders door: token, browser, forwarded, wrong machine, size', async () => {
  const token = readFileSync(TOKEN_FILE, 'utf8').trim(); assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal((await health()).person_orders.token_file, TOKEN_FILE); assert.ok(!JSON.stringify(await health()).includes(token));
  assert.equal((await call('people', {}, { token: null })).status, 401);
  assert.equal((await call('people', {}, { token: 'f'.repeat(64) })).status, 401);
  for (const headers of [{ origin: 'http://127.0.0.1' }, { 'x-m59-operator': 'somebody' }, { 'x-forwarded-for': '10.0.0.9' }, { host: 'example.test' }])
    assert.equal((await call('people', {}, { headers })).status, 403, JSON.stringify(headers));
  assert.equal((await call('people', {}, { text: JSON.stringify({ x: 'y'.repeat(9000) }) })).status, 413);
  assert.equal((await call('people', {}, { text: '{' })).status, 400);
});

test('orders reach the person who is playing, and only them', async () => {
  const c = S.c, bot = await call('submit', await click('a2', 'move', { col: 12, row: 12 }));
  assert.deepEqual([bot.status, bot.body.code], [409, 'not-person']);
  const p = await until(async () => { const { people } = (await call('people', {})).body; return people.length === 1 && people[0].display === 'ready' && people[0]; }, 4000, 'one ready person');
  assert.deepEqual([p.agent, p.character, p.contents, p.health_pct], ['a1', NAME.a1, 'live', 80]);
  const order = await click('a1', 'move', { col: 30, row: 12 }), sent = Date.now(), r = await call('submit', order);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.state, 'asked');
  await until(() => c.out()?.orders?.some(o => o.id === order.order.id), 1000, 'the order on their screen'); S.shown = Date.now() - sent;
  c.facts = [{ order_id: order.order.id, rev: 1, fact: 'shown', distance: 5 }, { order_id: order.order.id, rev: 1, fact: 'accepted', distance: 5 }];
  await until(async () => (await call('state', { id: order.order.id })).body.state === 'accepted', 2000, 'accepted');
  const rat = await call('submit', await click('a1', 'attack', { object_id: 9000, name: 'moss crab' })); assert.equal(rat.status, 200, JSON.stringify(rat.body));
  const player = await call('submit', await click('a1', 'attack', { object_id: 1001, name: NAME.a2 })); assert.equal(player.body.code, 'bad-target');
  assert.deepEqual((await call('cancel', { agent: 'a1' })).body, { cancelled: 1 });
  const v = await read('a1', 'a2'); assert.ok(!v.control.a1.lease_id && v.control.a1.holder === 'person', 'no lease was taken');
  assert.deepEqual(events('action'), [], 'and no keeper was told to do anything');
});

test('order_agents: who may be asked, without touching anybody\'s picture', async () => {
  flags({ observation: 'on', orders: true, order_agents: ['a2'] });
  const off = await until(async () => { const r = await call('submit', await click('a1', 'move', { col: 30, row: 12 })); return r.body.code === 'off' && r; }, 7000, 'a1 is not asked');
  assert.equal(off.status, 409); assert.ok(isLive((await read('a1')).looks.a1), 'and its picture stays live');
  flags({ observation: 'on', orders: true });
  await until(async () => { const r = await call('submit', await click('a1', 'move', { col: 30, row: 12 })); return r.status === 200; }, 7000, 'asked again');
  assert.deepEqual((await call('cancel', { agent: 'a1' })).body, { cancelled: 1 });
});

test('a live handover while a person plays: the row stays, the order ends', async () => {
  const c = S.c, before = (await health()).pid, token = readFileSync(TOKEN_FILE, 'utf8').trim(), keeper = proxy.attached.get('a1').hello, sock = proxy.attached.get('a1').sock;
  const order = await click('a1', 'hold', { col: 10, row: 10, seconds: 60 }); assert.equal((await call('submit', order)).status, 200);
  let status = null; const looking = setInterval(() => { const o = c.out(); if (o?.status) status = o; }, 50);
  const r = await fetch(`http://127.0.0.1:${url.dash}/control/handoff`, { method: 'POST' }).then(r => r.json());
  assert.equal(r.ok, true, JSON.stringify(r));
  const after = (await health()).pid; brokers.add(after); assert.notEqual(after, before);
  await sleep(300); clearInterval(looking);
  assert.match(status?.status ?? '', /reconnecting/); assert.equal(status.orders.find(o => o.id === order.order.id)?.state, 'cancelled');   // older ones may still be fading
  await until(async () => (await health()).person_orders, 7000, 'orders on the new broker');
  assert.notEqual(readFileSync(TOKEN_FILE, 'utf8').trim(), token); assert.equal((await call('people', {}, { token })).status, 401);
  assert.equal((await call('state', { id: order.order.id })).status, 404, 'nothing was carried');
  const v = await read('a1'); assert.equal(v.control.a1.holder, 'person'); assert.ok(isLive(v.looks.a1));
  assert.equal(proxy.attached.get('a1').sock, sock, 'the same watcher on the same connection'); assert.equal(proxy.attached.get('a1').hello, keeper);
  await until(() => !alive(before), 15_000, 'the old broker gone');
  put('a1', { x: people.a1.x + 60 }); await until(async () => (await read('a1')).looks.a1.you.x === people.a1.x, 1500, 'still following');
  const fresh = await until(async () => { const r = await call('submit', await click('a1', 'move', { col: 20, row: 12 })); return r.status === 200 && r; }, 3000, 'an order from the new broker');
  await call('cancel', { id: fresh.body.id }); noBump('the handover'); S.handover = r.frozen_ms;
});

test('the client exits: the watcher stops, THEN the keeper logs in, well before the 45 s sweep', async () => {
  const from = Date.now(), watcher = events('start', 'a1').at(-1); assert.ok(watcher.attach);
  await S.c.leave({ closeAfter: 2500 });                     // the proxy notices a dead client late
  await until(async () => isLive((await read('a1')).looks.a1), 25_000, 'the keeper back');
  S.back = Date.now() - from;
  const stop = events('stop', 'a1').at(-1), start = events('start', 'a1').at(-1), login = events('login', 'a1').at(-1);
  assert.equal(stop.pid, watcher.pid); assert.equal(start.attach, null);
  assert.ok(S.c.closedAt <= stop.at && stop.at <= start.at && start.at <= login.at, JSON.stringify({ closed: S.c.closedAt, stop: stop.at, start: start.at, login: login.at }));
  noBump('leaving'); assert.ok((S.cut ?? 0) <= 1, `${S.cut} polls were cut`);
  const frames = await S.s.stop(); soundFrames(frames, 'the whole session');
  const kinds = [...new Set(frames.map(f => f.row.observation.position.source))]; S.frames = { n: frames.length, sources: kinds };
  assert.ok(['keeper', 'client', 'watcher'].every(k => kinds.includes(k)), kinds.join());
  assert.equal((await read('a1')).control.a1.holder, 'keeper');
});

test('a claim with no watcher that ends is picked up at once too', async () => {
  const c = enter('a5'); await claim(c); await sleep(1500);
  put('a5', { person: true }); const n = events('start', 'a5').length;
  await tool('pilot', { action: 'status' });
  // Out long enough for the broker to be sure that its own keeper lost the connection.
  await sleep(31_000); const from = Date.now(); await c.leave();
  await until(async () => isLive((await read('a5')).looks.a5), 12_000, 'its keeper'); S.back_unwatched = Date.now() - from;
  assert.equal(events('start', 'a5').length, n, 'the same keeper, logged in again'); assert.ok(events('rejoin', 'a5').length >= 1); noBump('an unwatched exit');
});

test('the client exits while its watching keeper is still starting: the bot comes back at once all the same', async () => {
  put('a9', { deaf: true }); const c = enter('a9'); await claim(c); const asked = watch(c);
  await until(() => events('start', 'a9').at(-1)?.attach, 10_000, 'a watcher that never gets through');
  put('a9', { deaf: false }); const from = Date.now(); await c.leave();
  const r = await asked; assert.equal(r.ok, false, JSON.stringify(r)); assert.ok(!r.early);
  await until(async () => isLive((await read('a9')).looks.a9), 15_000, 'its keeper'); S.back_unready = Date.now() - from;
  assert.equal(events('start', 'a9').at(-1).attach, null); noBump('an exit during the start');
});

test('a friend\'s speech is chat; the owner\'s is an instruction', async () => {
  const say = async c => { put('a7', { chat: [...(people.a7.chat ?? []), { at: Date.now(), speaker: people[c.agent].id, text: 'control' }] }); 
    const n = people.a7.chat.length; await until(() => events('heard', 'a7').filter(e => e.n === n).length >= 2, 30_000, 'the broker reading it');
    await sleep(1500); return events('action', 'a7').length; };
  const c = enter('a6'), r = await claim(c, { operator_speech: false }); assert.equal(r.operator_speech, false);
  assert.equal(await say(c), 0, 'nothing answered');
  assert.equal((await claim(c)).operator_speech, false, 'a plain claim for the same client does not promote it');
  assert.equal((await claim(c, { operator_speech: true })).operator_speech, true);
  assert.equal(await say(c), 1, 'the owner is answered'); await c.leave();
});

test('a client on another computer: a lease, its relayed files, the same orders', async () => {
  const FAR = 8_000_000_004_242, w = people.a8; put('a8', { person: true });
  const lease = await tool('pilot', { action: 'claim', agent: 'a8', lease_ms: 30_000, holder: 'fixture', operator_speech: false });
  assert.equal(lease.operator_speech, false, JSON.stringify(lease)); const id = lease.lease?.id ?? lease.lease_id; assert.ok(id, JSON.stringify(lease));
  assert.equal((await tool('pilot', { action: 'status' })).piloted.find(p => p.agent === 'a8').operator_speech, false);
  const relay = async (lease_id = id, headers = {}) => { const at = Date.now(), r = await fetch(`http://127.0.0.1:${url.port}/guide/v1/exchange`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close', ...headers },
    body: JSON.stringify({ agent: 'a8', lease_id, pid: FAR, age_ms: 0, text: renderGuideRequest({ at, pid: 77, session: 'far', server: 'elsewhere:1', account: 'anything', character: 'Somebody Else', player_id: w.id, room_object: 5, room_resource: w.rsc,
      room_security: w.room * 3, caps: ['orders'], front: true, display: true, idle_s: 0, position: { x: (w.x - 64) * 16 + 512, y: (w.y - 64) * 16, angle: 0 }, target: null, facts: [] }) }) }); return { status: r.status, body: await r.json() }; };
  assert.equal((await relay('not-the-lease')).status, 409); assert.equal((await relay(id, { origin: 'http://example.test' })).status, 403);
  let shown = null; const timer = setInterval(async () => { const r = await relay().catch(() => null); if (r?.body.text) shown = parseGuide(r.body.text, null); }, 400);
  try {
    const row = await until(async () => { const { a8 } = (await read('a8')).looks; return a8.observation?.position.source === 'client' && a8;   // nobody read this row before, so the first may have no place yet
      }, 6000, 'where the far client says it is');
    assert.ok(Math.abs(row.you.x - (w.x + 32)) <= 1, String(row.you.x)); assert.deepEqual([row.observation.contents.quality, row.objects], ['none', []]);
    const r = await until(async () => { const r = await call('submit', await click('a8', 'move', { col: 20, row: 12 })); return r.status === 200 && r; }, 5000, 'an order to the far client');
    await until(() => shown?.orders.some(o => o.id === r.body.id), 3000, 'the order at the far client');
  } finally { clearInterval(timer); }
  put('a8', { person: false }); await tool('pilot', { action: 'release', agent: 'a8', lease_id: id });
  await until(() => !existsSync(join(CTX, 'guide', 'in', `${FAR}.tsv`)), 3000, 'its file removed');
});

// Windows gives a dead keeper's number to the next process within minutes: a keeper that wrote its own exit is gone.
const keepersUp = () => { const last = new Map(); for (const e of [...events('start'), ...events('exit')].sort((a, b) => a.at - b.at)) last.set(e.pid, e.what);
  return [...last].filter(([pid, what]) => what === 'start' && alive(pid)).map(([pid]) => pid); };

test('a cold start beside a watched person: still watched, still theirs', async () => {
  // With three characters: checking who owned each account before takes seconds apiece on a busy machine.
  await fetch(`http://127.0.0.1:${url.dash}/control/quiesce`, { method: 'POST' }); await until(() => ![...brokers].some(alive), 60_000, 'the first broker stopped');
  assert.deepEqual(keepersUp(), [], 'and its keepers');
  writeRoster(['a1', 'a2', 'a3']); await startBroker(); await until(async () => isLive((await read('a2').catch(() => null))?.looks.a2), 60_000, 'a small fleet');
  const c = S.c2 = enter('a2', { guide: true }); await claim(c); assert.equal((await watch(c)).ok, true);
  // Beside the owner, a friend. Whose speech counts must survive the crash, and the end of the watcher.
  const f = enter('a3'); await claim(f, { operator_speech: false }); assert.equal((await watch(f)).ok, true);
  const speech = async a => (await tool('pilot', { action: 'status' })).piloted?.find(p => p.agent === a)?.operator_speech;
  const watcher = events('start', 'a2').at(-1).pid, old = (await health()).pid;
  process.kill(old, 'SIGKILL'); await until(() => !alive(old), 5000, 'the broker killed');
  put('a2', { x: people.a2.x + 60 });
  S.broker = await startBroker({ M59_HANDOFF_FAULT: 'adopt' });
  await until(async () => { const v = await read('a2').catch(() => null); return v && v.control.a2.holder === 'person' && isLive(v.looks.a2) && v.looks.a2.you.x === people.a2.x; }, 40_000, 'the watched row');
  const st = (await tool('pilot', { action: 'status' })).attached.find(a => a.agent === 'a2');
  assert.equal(st.watching, true, JSON.stringify(st)); assert.equal(st.automated, false); assert.equal(events('start', 'a2').at(-1).pid, watcher, 'the same watcher');
  await until(async () => await speech('a3') !== undefined, 20_000, 'the friend held again');
  assert.deepEqual([await speech('a2'), await speech('a3')], [true, false], 'the owner is the owner, the friend is not');
  await sleep(6000); assert.ok(isLive((await read('a2')).looks.a2), 'and it stays'); assert.equal(await speech('a3'), false);
  const theirs = events('start', 'a3').at(-1); assert.equal(theirs.attach.operator_speech, false); process.kill(theirs.pid);
  await until(async () => !(await tool('pilot', { action: 'status' })).attached.some(a => a.agent === 'a3'), 40_000, 'the dead watcher forgotten');
  assert.equal(await speech('a3'), false, 'nor after the watcher is gone');
  assert.equal((await watch(f)).ok, true); assert.deepEqual([await speech('a3'), events('start', 'a3').at(-1).attach.operator_speech], [false, false]);
  noBump('a cold start'); await f.leave();
});

test('a handover that fails gives the orders back', async () => {
  await until(async () => (await health()).person_orders && (await call('people', {})).body.people?.some(p => p.agent === 'a2' && p.display === 'ready'), 9000, 'orders');
  const pid = (await health()).pid, r = await fetch(`http://127.0.0.1:${url.dash}/control/handoff`, { method: 'POST' }).then(r => r.json());
  assert.equal(r.ok, false); assert.equal(r.rolled_back, true, JSON.stringify(r)); assert.equal((await health()).pid, pid);
  const again = await until(async () => { const r = await call('submit', await click('a2', 'move', { col: 20, row: 12 })); return r.status === 200 && r; }, 5000, 'an order after the rollback');
  assert.equal(again.body.state, 'asked'); await until(() => S.c2.out()?.orders?.some(o => o.id === again.body.id), 1000, 'and it is shown');
});

test('switched off again: today\'s rows, no orders', async () => {
  rmSync(FLAGS); await until(async () => !(await health()).person_orders, 7000, 'off');
  assert.deepEqual([(await call('people', {})).status, (await call('people', {})).body.code], [409, 'off']);
  const v = await read('a1', 'a2'); assert.ok(!('observation' in v.looks.a1) && !('observation' in v.looks.a2)); assert.equal(v.control.a2.holder, 'person');
  await S.c2.leave();
});

// ---------------------------------------------------------------- run
let failed = 0, ran = 0;
// A mistake in this file must not leave twenty-six stand-ins running: note it and let `finally` do its work.
process.on('uncaughtException', e => { failed++; console.log(`  FAIL outside a step: ${e.stack}`); });
try {
  for (const d of [WORLD, join(CTX, 'native')]) mkdirSync(d, { recursive: true });
  appendFileSync(join(WORLD, 'events.jsonl'), '');
  cpSync(join(ROOT, 'tools'), join(tmp, 'tree', 'tools'), { recursive: true, filter: f => !/node_modules/.test(f) });
  cpSync(join(ROOT, 'substrate'), join(tmp, 'tree', 'substrate'), { recursive: true, filter: f => !/runtime-account-leases|[\\/]fleets($|[\\/])|fleet-|keeper-|recordings|client-context|\.lock$/.test(f.slice(ROOT.length)) });
  cpSync(join(ROOT, 'compendium'), join(tmp, 'tree', 'compendium'), { recursive: true });
  for (const f of ['package.json', 'CLAUDE.md']) if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(tmp, 'tree', f));
  writeFileSync(join(tmp, 'tree', 'tools', 'm59-keeper-process.mjs'), KEEPER);
  gamePort = await freePort(); url.band = await freeBand(); url.port = await freePort(); url.dash = await freePort();
  await new Promise(r => attachServer.listen(0, '127.0.0.1', r)); attachPort = attachServer.address().port;
  await new Promise(r => gate.listen(0, '127.0.0.1', r)); gatePort = gate.address().port;
  mkdirSync(join(ROSTER, '..'), { recursive: true });
  writeRoster(AGENTS); for (const a of AGENTS) put(a, {});
  S.broker = await startBroker();
  const chosen = ONLY ? tests.filter(([name], i) => i < 2 || name.includes(ONLY)) : tests;
  for (const [name, f] of chosen) {
    ran++;
    const t = Date.now();
    try { await f(); console.log(`  ok   ${name}  (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
    catch (e) {
      failed++; console.log(`  FAIL ${name}\n       ${String(e.stack ?? e).split('\n').slice(0, 12).join('\n       ')}`);
      if (name === tests[0][0]) break;                       // no fleet, so nothing below means anything
    }
  }
  console.log(`\nmeasured: ${JSON.stringify({ hung_keeper: S.hung, click_to_screen_ms: S.shown, take_control_to_live_ms: S.takeover, leave_to_keeper_live_ms: S.back, unwatched_leave_ms: S.back_unwatched, leave_during_watcher_start_ms: S.back_unready, handover_held_ms: S.handover, polls_cut_by_handover: S.cut ?? 0, frames: S.frames })}`);
} catch (e) { failed++; console.log(`  FAIL setup: ${e.stack}`); }
finally {
  await S.s?.stop?.();
  await fetch(`http://127.0.0.1:${url.dash}/control/quiesce`, { method: 'POST' }).catch(() => {});
  for (const pid of brokers) for (let i = 0; i < 300 && alive(pid); i++) await sleep(100);
  const mine = new Set([...brokers, ...started.map(c => c.pid), ...keepersUp()]);
  const left = [...mine].filter(alive);
  if (left.length) { failed++; console.log(`  FAIL ${left.length} process(es) did not stop by themselves: ${JSON.stringify(left.map(pid => brokers.has(pid) ? 'broker' : events('start').find(e => e.pid === pid)?.agent ?? 'client'))}`); }
  // Only what still answers as ours: a number may already belong to somebody else.
  const ours = new Set([...started.filter(c => c.exitCode === null && c.signalCode === null).map(c => c.pid)]);
  for (let i = 0; i < 30; i++) await fetch(`http://127.0.0.1:${url.band + i}/live`, { signal: AbortSignal.timeout(500) }).then(r => r.json()).then(v => { if (AGENTS.includes(v.agent) && mine.has(v.pid)) ours.add(v.pid); }).catch(() => {});
  for (const pid of [...ours, ...[...brokers].filter(alive)]) try { process.kill(pid); } catch {}
  for (const s of [attachServer, gate]) s.close();
  await sleep(300);
  if (KEEP || failed) console.log(`left for reading: ${tmp}`);
  else try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.log(`could not remove ${tmp}`); }
}
console.log(`\n${ran - Math.min(failed, ran)} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
