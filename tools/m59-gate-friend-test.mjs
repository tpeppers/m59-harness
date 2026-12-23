#!/usr/bin/env node
// THE FRIEND GATE: first everything it must refuse, then what it is for.
//
// The first half calls the rules directly. The second runs the real gate, the real connector and the
// real proxy against a game server and a broker that exist only here, on free loopback ports.
// Nothing leaves this machine; no fleet, no broker of yours and no password is touched.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { GateSession, ClientGuard, ServerView, Refused, parseLogin, rewriteLogin, frame, peerPolicy, mayUse, mayPlay, readPeers, findPeer, listenAddress, checkClientFolder, checkProxy } from './m59-gate-friend.mjs';
import { gateConnector, carryOrders } from './m59-remote-pilot.mjs';
import { GUIDE_RELAY_PATH, serveGuideRelay, leaseFacts, claimPidAlive, exchangeGuide, createGuideRelay } from './m59-guide-relay.mjs';
import { OpcodeToken } from './m59-proxy-token.mjs';
import { renderGuideRequest, parseGuideRequest, renderGuide, parseGuide } from './m59-guide-format.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, f, ms = 10_000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) assert.fail('never happened: ' + what); await wait(25); } };
const pbuf = b => { const o = Buffer.alloc(2 + b.length); o.writeUInt16LE(b.length); b.copy(o, 2); return o; };
const md = pw => { const d = crypto.createHash('md5').update(Buffer.from(pw, 'latin1')).digest(); for (let i = 0; i < 16; i++) if (!d[i]) d[i] = 1; return d; };
const login = (user, sys = 36) => Buffer.concat([Buffer.from([2, 50, 42]), Buffer.alloc(sys, 7), pbuf(Buffer.from(user, 'latin1')), pbuf(md('m59-gate'))]);
const F = (...b) => frame(Buffer.from(b), 1);
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const BEACON = [1, 255, 66, 76, 65, 75, 10, 13, 2];
const DAY = 86_400_000, NOW = Date.parse('2026-12-23T12:00:00Z');
const peer = o => ({ name: 'robin', key: 'K', role: 'friend', agents: ['t4'], added: new Date(NOW).toISOString(), ...o });

// ================================================================ who may do what
test('no role and no services: nothing', () => {
  for (const p of [null, 'x', {}, { name: 'a', key: 'K', agents: '*' }, peer({ role: 'admin' }), peer({ role: '__proto__' }), peer({ role: undefined }), peer({ services: 'login' })]) {
    const r = peerPolicy(p, NOW);
    assert.equal(r.ok, false);
    for (const s of ['broker', 'dashboard', 'fleet', 'login', 'orders']) assert.equal(mayUse(r, s), false);
    assert.equal(mayPlay(r, 't4'), false);
  }
});
test('a friend gets the login and the orders of named characters, whatever else the entry says', () => {
  const r = peerPolicy(peer({ services: ['broker', 'dashboard', 'fleet', 'login'] }), NOW);
  assert.deepEqual([...r.services], ['login', 'orders']); assert.equal(r.speech, false);
  assert.equal(mayPlay(r, 't4'), true); assert.equal(mayPlay(r, 't5'), false);
  for (const agents of ['*', ['*'], ['t4', '*'], 't4', [4], ['']]) assert.equal(peerPolicy(peer({ agents }), NOW).ok, false, JSON.stringify(agents));
  assert.equal(mayPlay(peerPolicy(peer({ agents: undefined }), NOW), 't4'), false);
});
test('the operator\'s own key: any character, all services, and speech is heard', () => {
  const r = peerPolicy(peer({ role: 'operator', agents: '*' }), NOW);
  assert.ok(mayPlay(r, 't21') && mayUse(r, 'broker') && r.speech);
  assert.equal(peerPolicy({ name: 'old', key: 'K', services: ['login'], agents: ['t4'], added: '2020-01-01' }, NOW).ok, true);   // an entry from before roles
});
test('keys run out, and a date nobody can read is not "for ever"', () => {
  assert.equal(peerPolicy(peer(), NOW + 29 * DAY).ok, true); assert.equal(peerPolicy(peer(), NOW + 30 * DAY).ok, false);
  assert.equal(peerPolicy(peer({ expires: new Date(NOW + DAY).toISOString() }), NOW + 2 * DAY).ok, false);
  for (const o of [{ expires: 'soon' }, { expires: null }, { added: undefined }]) assert.equal(peerPolicy(peer(o), NOW).ok, false);
});
test('a broken or doubled peers file admits nobody', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm59-peers-')), f = join(dir, 'p.json');
  try {
    assert.deepEqual(readPeers(f), { peers: [], why: null });
    for (const t of ['[{"name":', '{}', '']) { writeFileSync(f, t); const r = readPeers(f); assert.equal(r.peers.length, 0); assert.match(r.why, /NOBODY/); }
    assert.equal(findPeer({ peers: [peer(), peer({ agents: ['t5'] })] }, 'K'), null);
    assert.equal(findPeer({ peers: [null, peer()] }, 'K').name, 'robin');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('it listens on this computer or on Tailscale, never on everything', () => {
  for (const a of ['0.0.0.0:8950', '[::]:8950', ':::8950', '192.168.1.5:8950', '100.63.0.1:8950', '100.128.0.1:8950', '8.8.8.8:1', 'example.org:8950', '127.0.0.1:0', '100.64.0.1'])
    assert.throws(() => listenAddress(a), a);
  assert.deepEqual(listenAddress('100.100.1.2:8950'), { host: '100.100.1.2', port: 8950 });
  assert.equal(listenAddress('8951').host, '127.0.0.1'); assert.equal(listenAddress('[fd7a:115c:a1e0::1]:8950').port, 8950);
});

// ================================================================ what may pass
const guard = (opts = {}) => new ClientGuard({ onLogin: p => rewriteLogin(p, 'fixture4', 'pw'), ...opts });
const inside = opts => { const g = guard(opts); g.push(frame(login('t4'), 1)); return g; };
const stops = (g, ...pieces) => {
  let through = [];
  assert.throws(() => { for (const p of pieces) through = through.concat(g.push(p)); }, Refused);
  assert.throws(() => g.push(F(4)), Refused, 'and it stays shut');
  return through;
};
test('the dangerous commands end the connection, with nothing of that piece sent on', () => {
  for (const [why, ...b] of [['password change', 23, 0, 0], ['second login', ...login('t5')], ['resync', 2], ['admin', 5], ['resync', 6], ['delete', 47, 1, 0, 0, 0], ['create', 48],
    ['admin', 60, 1], ['dm', 61, 1], ['admin', 62], ['suicide', 155, 8], ['suicide', 155, 8, 1, 2], ['cut short', 155]]) {
    assert.deepEqual(stops(inside(), F(...b)), [], why);
    assert.deepEqual(stops(inside(), Buffer.concat([F(4, 1), F(...b)])), [], why + ', behind an innocent packet');
    const f = F(...b); assert.deepEqual(stops(inside(), f.subarray(0, 8), f.subarray(8)).length, 0, why + ', in two pieces');
  }
  assert.equal(inside().push(Buffer.concat([F(155, 7), F(3), F(100, 23), F(4)])).length, 4);        // ordinary play
});
test('password change before the login is refused too', () => { stops(guard(), F(23, 1)); });
test('a packet hidden behind the resync signal never gets through', () => {
  const hidden = Buffer.from([20, 1, ...BEACON, ...F(23, 0, 0), 5]), f = frame(hidden, 1);
  stops(inside(), f);
  for (let cut = 1; cut < f.length; cut++) { const g = inside(); assert.throws(() => { g.push(f.subarray(0, cut)); g.push(f.subarray(cut)); }, Refused, `cut at ${cut}`); }
  // the signal split over two packets is not a signal to the server, but over the raw stream it is
  stops(inside(), Buffer.from(BEACON)); stops(guard(), Buffer.from(BEACON));
  stops(inside(), frame(Buffer.from([20, 7, 230, 98, 108, 97, 107, 10, 13, 8]), 1));
});
test('packets the server would answer with a resync', () => {
  const odd = F(4, 1); odd.writeUInt16LE(3, 4); stops(inside(), odd);
  stops(inside(), frame(Buffer.alloc(0), 1)); stops(inside(), frame(Buffer.alloc(6001, 4), 1).subarray(0, 7));
  assert.equal(inside().push(frame(Buffer.alloc(6000, 4), 1)).length, 1);
});
test('only the lent character of the account can be chosen', () => {
  const v = new ServerView(), t = new OpcodeToken();
  const name = n => pbuf(Buffer.from(n));
  const list = Buffer.concat([Buffer.from([139, 2, 0]), u32(501), name('Test Rowan'), Buffer.from([0]), u32(502), name('Test Sable'), Buffer.from([0])]);
  const g = inside({ mayBe: id => v.is(id, 'Test Rowan') });
  stops(inside({ mayBe: id => v.is(id, 'Test Rowan') }), F(46, 245, 1, 0, 0));       // before the list was seen
  // A real client pings: from then on the first byte of every packet is scrambled.
  const ping = Buffer.concat([Buffer.from([1, 0x55]), u32(0)]);
  const wire = Buffer.concat([ping, list].map(p => frame(t.encode(p), 1)));
  for (const b of wire) v.push(Buffer.from([b]));
  assert.equal(g.push(frame(Buffer.concat([Buffer.from([46]), u32(501)]), 1)).length, 1);
  stops(g, frame(Buffer.concat([Buffer.from([46]), u32(502)]), 1));
});
test('a login the server would read differently is refused at the door', () => {
  assert.equal(parseLogin(login('t4')).userAt, 39); assert.notEqual(parseLogin(login('t4', 52)).userAt, 39);
  assert.equal(parseLogin(Buffer.from([2, 0])), null);
});

// ================================================================ the order files
const ORDER = '0123456789abcdef0123456789abcdef';
const CLIENT = o => ({ at: Date.now(), pid: 777777, session: 'feedface01', server: '10.9.9.9:1', account: 'fixture9', character: 'Test Other', player_id: 31337,
  room_object: 9, room_resource: 1008, room_security: 12345, caps: ['orders'], front: true, display: true, idle_s: 3,
  position: { x: 11776, y: 19968, angle: 1024 }, target: null, facts: [{ order_id: ORDER, rev: 1, fact: 'shown', distance: 3 }], ...o });
const VIEW = (pid, title = 'Move here') => ({ at: Date.now(), pid, session: 'feedface01', status: '', orders: [{ id: ORDER, rev: 1, action: 'move', state: 'asked', left_ms: 60000,
  room_resource: 1008, room_security: 12345, quiet: false, title, ground: { col: 24, row: 20 }, object: null, destination: null, spell: null }] });
const folder = () => { const dir = mkdtempSync(join(tmpdir(), 'm59-guide-')); for (const d of ['in', 'out']) mkdirSync(join(dir, 'guide', d), { recursive: true }); return dir; };
const readIn = (dir, pid) => { try { return parseGuideRequest(readFileSync(join(dir, 'guide', 'in', pid + '.tsv'), 'utf8')); } catch { return null; } };
const WHO = { server: '127.0.0.1:5959', account: 'fixture4', character: 'Test Rowan', player: { id: 501, room_object: 77, room_resource: 1008, room_security: 12345 } };

test('a forged identity in a friend\'s order file is replaced, whole', async () => {
  const dir = folder();
  try {
    await exchangeGuide({ dir, pid: 99, who: WHO, text: renderGuideRequest(CLIENT({ at: 1 })), age_ms: 40 });       // its own time means nothing
    const r = readIn(dir, 99);
    assert.deepEqual([r.pid, r.server, r.account, r.character, r.player_id, r.room_object], [99, '127.0.0.1:5959', 'fixture4', 'Test Rowan', 501, 77]);
    assert.ok(Math.abs(Date.now() - r.at - 40) < 1000); assert.deepEqual(r.position, { x: 11776, y: 19968, angle: 1024 });
    assert.deepEqual(readdirSync(join(dir, 'guide', 'in')), ['99.tsv']);
    // still in the other room: no place, rather than a wrong one
    await exchangeGuide({ dir, pid: 99, who: WHO, text: renderGuideRequest(CLIENT({ room_resource: 2000 })), age_ms: 0 });
    assert.equal(readIn(dir, 99).position, null); assert.equal(readIn(dir, 99).room_resource, 1008);
    // old, unreadable or unbelievable: the file stays as it was
    const before = readFileSync(join(dir, 'guide', 'in', '99.tsv'), 'utf8');
    for (const [text, age_ms] of [[renderGuideRequest(CLIENT()), 6001], [renderGuideRequest(CLIENT()), -1], [renderGuideRequest(CLIENT()), 'x'], ['junk', 0], [null, 0]]) await exchangeGuide({ dir, pid: 99, who: WHO, text, age_ms });
    assert.equal(readFileSync(join(dir, 'guide', 'in', '99.tsv'), 'utf8'), before);
    // somebody else's orders are not handed over
    writeFileSync(join(dir, 'guide', 'out', '99.tsv'), renderGuide(VIEW(98)));
    assert.equal((await exchangeGuide({ dir, pid: 99, who: WHO })).text, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('orders switched off at home: no folder, nothing written', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm59-guide-'));
  try { assert.equal((await exchangeGuide({ dir, pid: 99, who: WHO, text: renderGuideRequest(CLIENT()), age_ms: 0 })).on, false); assert.deepEqual(readdirSync(dir), []); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});
test('beside the client: its own file by login name, and never a guess between two', async () => {
  const dir = folder(), sent = [];
  try {
    const relay = createGuideRelay({ dir, account: 'T4', send: async m => { sent.push(m); return { ok: true, on: true, text: renderGuide(VIEW(4711)), age_ms: 100 }; } });
    writeFileSync(join(dir, 'guide', 'in', '31.tsv'), renderGuideRequest(CLIENT({ pid: 31, account: 'somebody' })));
    await relay.tick(); assert.equal(sent.at(-1).text, null);
    writeFileSync(join(dir, 'guide', 'in', '30.tsv'), renderGuideRequest(CLIENT({ pid: 30, account: 't4' })));
    await relay.tick(); assert.equal(sent.at(-1).pid, 30);
    const v = parseGuide(readFileSync(join(dir, 'guide', 'out', '30.tsv'), 'utf8'));
    assert.equal(v.pid, 30); assert.equal(v.orders[0].title, 'Move here');
    writeFileSync(join(dir, 'guide', 'in', '32.tsv'), renderGuideRequest(CLIENT({ pid: 32, account: 't4' })));
    await relay.tick(); assert.equal(sent.at(-1).text, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('the lease route: only the live lease of that character', async () => {
  const dir = folder(), FAR = 8_000_000_004_242, pilots = { t4: { pid: null, lease: { id: 'L1', until: Date.now() + 60_000 } }, t5: { pid: null, lease: { id: 'L2', until: Date.now() + 60_000 } }, t6: { pid: 12 } };
  let isLocal = true, on = true;
  const srv = http.createServer((q, r) => serveGuideRelay(q, r, { dir, local: isLocal, enabled: () => on, pilotOf: a => pilots[a] ?? null, livePilots: () => Object.values(pilots), identity: () => WHO }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const ask = async (o, headers = {}) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ agent: 't4', lease_id: 'L1', pid: FAR, age_ms: 0, text: renderGuideRequest(CLIENT()), ...o }) }); return [r.status, await r.json()]; };
  try {
    for (const [o, code] of [[{ lease_id: 'L2' }, 409], [{ lease_id: '' }, 400], [{ agent: 't6', lease_id: undefined }, 400], [{ agent: 't6' }, 409], [{ agent: 't9' }, 409], [{ pid: 4242 }, 400]]) assert.equal((await ask(o))[0], code, JSON.stringify(o));
    assert.equal((await ask({}, { origin: 'http://x' }))[0], 403); assert.equal((await ask({}, { 'content-type': 'text/plain' }))[0], 415);
    isLocal = false; assert.equal((await ask({}))[0], 403); isLocal = true;
    on = false; assert.deepEqual((await ask({}))[1].on, false); on = true;
    assert.deepEqual(readdirSync(join(dir, 'guide', 'in')), []);
    assert.deepEqual(leaseFacts(pilots.t4), { claimPid: null, lease: { until: pilots.t4.lease.until } });
    assert.equal((await ask({}))[0], 200);
    assert.equal(readIn(dir, FAR).character, 'Test Rowan'); assert.equal(leaseFacts(pilots.t4).claimPid, FAR);
    assert.equal((await ask({ agent: 't5', lease_id: 'L2' }))[0], 409);                      // that client number is taken
    const alive = claimPidAlive(p => p === 12, () => Object.values(pilots));
    assert.deepEqual([alive(FAR), alive(FAR + 1), alive(12), alive(13)], [true, false, true, false]);
    pilots.t4.lease.until = 0; assert.equal((await ask({}))[0], 409);
    assert.deepEqual(leaseFacts(pilots.t6), { claimPid: 12 }); assert.deepEqual(leaseFacts(null), { claimPid: null });
  } finally { srv.close(); srv.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); }
});
test('the same road from the holder: orders reach the client, and stop with the lease', async () => {
  const home = folder(), far = folder(), pilot = { pid: null, lease: { id: 'L1', until: Date.now() + 60_000 } }, held = { leaseId: 'L1' }, said = [];
  let old = false;
  const srv = http.createServer((q, r) => down ? r.writeHead(502, { 'content-type': 'text/plain' }).end('nothing is serving 127.0.0.1:1\n') : old ? r.end(JSON.stringify({ jsonrpc: '2.0', error: {} })) : q.url === GUIDE_RELAY_PATH ? serveGuideRelay(q, r, { dir: home, local: true, pilotOf: () => pilot, identity: () => WHO }) : r.writeHead(404).end());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  let over = false, down = false; const pauses = [];
  const done = carryOrders({ broker: `http://127.0.0.1:${srv.address().port}/`, agent: 't4', account: 't4', dir: far, held, say: m => said.push(m), until: () => over, sleep: ms => { pauses.push(ms); return wait(20); } });
  try {
    writeFileSync(join(far, 'guide', 'in', '55.tsv'), renderGuideRequest(CLIENT({ pid: 55, account: 't4' })));
    const pid = await until('the claim has a client number', () => pilot.lease.guide_pid);
    await until('the file at home', () => readIn(home, pid));
    writeFileSync(join(home, 'guide', 'out', pid + '.tsv'), renderGuide(VIEW(pid)));
    await until('the order', () => existsSync(join(far, 'guide', 'out', '55.tsv')));
    down = true; await until('the gateway answers for a broker that is restarting', () => said.some(m => /no answer from the broker \(502\)/.test(m)));
    assert.ok(!pauses.includes(60_000), 'a restart is not an old broker'); down = false;
    old = true; await until('an old broker is asked once a minute', () => pauses.includes(60_000)); old = false;
    pilot.lease.until = 0; await until('refused', () => said.some(m => /does not hold/.test(m)));
    held.leaseId = null; await wait(100); const n = said.length; await wait(200); assert.equal(said.length, n);
  } finally { over = true; await done; srv.close(); srv.closeAllConnections(); for (const d of [home, far]) rmSync(d, { recursive: true, force: true }); }
});
test('a client folder with a saved login, a key or this computer\'s files is not given away', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm59-folder-'));
  const put = (n, t) => { mkdirSync(dirname(join(dir, n)), { recursive: true }); writeFileSync(join(dir, n), t); };
  try {
    put('meridian.ini', '[Miscellaneous]\r\nUserName=\r\n'); put('resource/a.bgf', 'pixels');
    assert.deepEqual(checkClientFolder(dir, [{ account: 'fixture4', password: 'pw-fixture' }]), []);
    put('old.ini', 'UserName=somebody\r\n'); put('run.cmd', 'meridian.exe /U:x /W:y'); put('deep/x.bin', Buffer.from('zzpw-fixturezz', 'utf16le')); put('client-context/plan/1.tsv', 'x'); put('host_ed25519.pem', 'x'); put('a.dmp', 'x');
    const bad = checkClientFolder(dir, [{ account: 'fixture4', password: 'pw-fixture' }]);
    assert.equal(bad.length, 6, bad.join('\n')); assert.ok(!bad.join().includes('pw-fixture'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ================================================================ the whole road
const W = { kids: [], tmp: mkdtempSync(join(tmpdir(), 'm59-friend-')) };
const free = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const alivePid = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const PEERS = join(W.tmp, 'private', 'gate', 'authorized_peers.json');

// A game server: asks who it is, as blakserv does the moment a connection opens (synched.c), says yes to a
// login, then puts the player into a room.
const G = { conns: [], bytes: () => Buffer.concat(G.conns.flatMap(c => c.got)) };
const game = net.createServer(s => {
  const c = { s, got: [], open: true }; G.conns.push(c);
  s.on('error', () => {}).on('close', () => { c.open = false; });
  s.write(frame(Buffer.from([21]), 0));
  s.on('data', d => {
    if (c.got.push(d) !== 1) return;
    const n = (...x) => Buffer.concat(x.map(u32));
    s.write(frame(Buffer.from([25]), 1));
    s.write(frame(Buffer.concat([Buffer.from([130]), n(501, 1, 2, 77, 1008, 3, 12345), Buffer.from([0, 0]), n(0, 0, 0, 0, 0, 0)]), 1));
  });
});
// A broker: remembers who holds what, as the real one does.
const B = { calls: [], held: new Map(), hold: null, echo: true, claims: true, watch: { ok: true, already: true }, cancels: 0, down: false };
const broker = http.createServer((req, res) => {
  let b = ''; req.on('data', d => { b += d; }); req.on('end', async () => {
    if (B.down) return req.socket.destroy();
    if (req.url === '/health') return res.end(JSON.stringify({ person_orders: { token_file: join(W.tmp, 'token') } }));
    if (req.url === '/orders/v1/cancel') { if (req.headers.authorization === 'Bearer sesame' && JSON.parse(b).agent === 't4') B.cancels++; return res.end('{}'); }
    const a = JSON.parse(b).params.arguments; B.calls.push({ ...a, playing: G.conns.some(c => c.open) });
    if (B.hold && a.action === B.hold.action) await B.hold.until;
    let r = {};
    if (a.action === 'status') r = { piloted: [...B.held].map(([agent, p]) => ({ agent, ...p, alive: p.alive ?? alivePid(p.pid) })) };
    if (a.action === 'claim') { if (B.claims) { B.held.set(a.agent, { pid: a.pid, ...(B.echo ? { operator_speech: a.operator_speech } : {}) }); r = { claimed: true, ...(B.echo ? { operator_speech: a.operator_speech } : {}) }; } else r = { error: 'no' }; }
    if (a.action === 'release') B.held.delete(a.agent);
    if (a.action === 'watch') r = B.watch;
    res.end(JSON.stringify({ result: { content: [{ text: JSON.stringify(r) }] } }));
  });
});
const called = action => B.calls.filter(c => c.action === action);
function run(file, args, env = {}) {
  const k = spawn(process.execPath, [join(HERE, file), ...args], { env: { ...process.env, M59_PRIVATE: join(W.tmp, 'private'), M59_STATE_FILE: W.roster, M59_FLEET: '', M59_CONTROL_URL: `http://127.0.0.1:${W.broker}/`,
    M59_EVIDENCE_DIR: join(W.tmp, 'evidence'), M59_TELEMETRY: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  W.kids.push(k); k.text = ''; for (const o of [k.stdout, k.stderr]) o.on('data', d => { k.text += d; });
  k.done = new Promise(r => k.on('exit', r));
  return k;
}
const startProxy = async () => { W.proxyProc = run('m59-proxy.mjs', ['--listen', W.proxy, '--bind', '127.0.0.1', '--server', `127.0.0.1:${W.game}`, '--observe', '--gate-control', W.pgate, '--attach', W.pattach, '--fleet-state', W.roster].map(String));
  await until('the proxy', () => fetch(`http://127.0.0.1:${W.pgate}/status`).then(r => r.ok, () => false)); };
const startGate = async () => { W.gateProc = run('m59-gate.mjs', ['serve', '--listen', `127.0.0.1:${W.gate}`, '--proxy', W.proxy, '--proxy-gate', W.pgate, '--proxy-attach', W.pattach, '--context', W.home].map(String));
  await until('the gate', () => /gate for fleet/.test(W.gateProc.text)); };
const lend = async (...more) => { const k = run('m59-gate.mjs', ['authorize', 'robin', W.key, ...(more.length ? more : ['--role', 'friend', '--agents', 't4'])]); await k.done; assert.equal(k.exitCode, 0, k.text); };
const revoke = async () => { const k = run('m59-gate.mjs', ['revoke', 'robin']); await k.done; assert.equal(k.exitCode, 0, k.text); };
const logsIn = async (user = 't4') => {
  const s = net.connect(W.near, '127.0.0.1'), c = { s, got: Buffer.alloc(0), over: false };
  s.on('data', d => { c.got = Buffer.concat([c.got, d]); }).on('error', () => {}).on('close', () => { c.over = true; });
  await new Promise(r => s.once('connect', r));
  // The client says nothing until it is asked (clientd3d/server.c HandleGetLogin), and is asked once.
  await until('the question', () => c.got.length >= 8 || c.over);
  if (c.over && !c.got.length) return c;                     // turned away at the door
  assert.deepEqual(c.got, frame(Buffer.from([21]), 0));
  s.write(frame(login(user), 1));
  return c;
};
const plays = async () => { const c = await logsIn(); await until('in the game', () => c.got.length > 60); assert.equal(c.got[8 + 7], 25, 'asked once: the next word is the login answer'); return c; };
const idle = async () => { await until('the character is free again', () => B.held.size === 0); await until('the game connection is gone', () => G.conns.every(c => !c.open)); G.conns.length = B.calls.length = 0; B.cancels = 0; };

test('the road is built: a key, the gate, the connector', async () => {
  mkdirSync(join(W.tmp, 'private', 'credentials'), { recursive: true });
  for (const [n, s] of [['game', game], ['broker', broker]]) W[n] = await new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
  for (const n of ['proxy', 'pgate', 'pattach', 'gate', 'near']) W[n] = await free();
  W.roster = join(W.tmp, 'fixture.json'); W.home = folder(); W.far = folder();
  writeFileSync(join(W.tmp, 'token'), 'sesame\n');
  writeFileSync(W.roster, JSON.stringify({ t4: { credentials: { account: 'fixture4', password: 'pw-fixture', host: '127.0.0.1', port: W.game, character: 'Test Rowan' } },
    t5: { credentials: { account: 'fixture5', password: 'pw-other', host: '127.0.0.1', port: W.game, character: 'Test Sable' } } }));
  const kg = run('m59-gate.mjs', ['keygen'], { M59_GATE_HOME: join(W.tmp, 'far-home') }); await kg.done; W.key = kg.text.match(/ed25519:\S+/)[0];
  await lend(); await startGate();
  W.connector = run('m59-gate.mjs', ['play', `127.0.0.1:${W.gate}`, '--port', String(W.near), '--context', W.far], { M59_GATE_HOME: join(W.tmp, 'far-home') });
  await until('the connector', () => /point the client at/.test(W.connector.text));
});
after(async () => {
  for (const k of W.kids) if (k.exitCode === null) k.kill();
  for (const s of [game, broker]) s.close(); broker.closeAllConnections(); for (const c of G.conns) c.s.destroy();
  await wait(300);
  for (const d of [W.tmp, W.home, W.far]) if (d) rmSync(d, { recursive: true, force: true });
});

test('no second proxy: no login, and no claim', async () => {
  const c = await logsIn(); await until('hung up', () => c.over);
  assert.match(W.gateProc.text, /no proxy, no login/); assert.equal(G.conns.length, 0); assert.equal(called('claim').length, 0);
  await startProxy();
  await assert.rejects(checkProxy({ listen: W.proxy, gate: W.pgate, attach: W.pattach }, { host: '10.0.0.1', port: W.game }), /another game server/);
  await assert.rejects(checkProxy({ listen: W.proxy + 1, gate: W.pgate, attach: W.pattach }, { host: '127.0.0.1', port: W.game }), /not the second proxy/);
});
test('another character, and the broker itself, are not for a friend', async () => {
  const c = await logsIn('t5'); await until('hung up', () => c.over); assert.match(W.gateProc.text, /may not play t5/);
  const k = run('m59-gate.mjs', ['connect', `127.0.0.1:${W.gate}`, '--services', 'broker'], { M59_GATE_HOME: join(W.tmp, 'far-home'), M59_BROKER_PORT: String(await free()) });
  await until('listening', () => /-> /.test(k.text)); const port = Number(k.text.match(/127\.0\.0\.1:(\d+) ->/)[1]);
  await fetch(`http://127.0.0.1:${port}/health`).then(() => assert.fail('it answered'), () => {});
  assert.match(W.gateProc.text, /may not use broker/); k.kill(); await k.done;
  assert.equal(B.calls.length, 0); assert.equal(G.conns.length, 0);
});
test('playing: the real account, a claim that ignores speech, the keeper watching, and orders both ways', async () => {
  const c = await plays();
  assert.ok(G.bytes().includes(md('pw-fixture')) && G.bytes().includes('fixture4') && !G.bytes().includes(md('m59-gate')));
  const claim = called('claim')[0]; assert.equal(claim.operator_speech, false); assert.equal(claim.playing, false, 'claimed before the login'); assert.ok(alivePid(claim.pid));
  const w = await until('watch', () => called('watch')[0]);
  assert.deepEqual([w.pid, w.player, w.attach_port, w.gate_control, w.fleet_state], [claim.pid, 501, W.pattach, W.pgate, W.roster]);
  // the friend's client says it is somebody else, on another server
  writeFileSync(join(W.home, 'guide', 'out', claim.pid + '.tsv'), renderGuide(VIEW(claim.pid, 'Help here')));
  writeFileSync(join(W.far, 'guide', 'in', '321.tsv'), renderGuideRequest(CLIENT({ pid: 321, account: 't4' })));
  const r = await until('the order file at home', () => readIn(W.home, claim.pid));
  assert.deepEqual([r.server, r.account, r.character, r.player_id, r.facts[0].fact], [`127.0.0.1:${W.game}`, 'fixture4', 'Test Rowan', 501, 'shown']);
  const v = await until('the order on the friend\'s screen', () => { try { return parseGuide(readFileSync(join(W.far, 'guide', 'out', '321.tsv'), 'utf8')); } catch { return null; } });
  assert.equal(v.orders[0].title, 'Help here'); assert.equal(v.pid, 321);
  c.s.destroy(); await until('released', () => called('release').length);
  assert.equal(called('release')[0].playing, false, 'given back only when the game connection was gone');
  assert.equal(B.cancels, 1); assert.equal(existsSync(join(W.home, 'guide', 'in', claim.pid + '.tsv')), false);
  await until('the stand-in ended', () => !alivePid(claim.pid)); await idle();
});
test('password change, suicide and a second login: closed, and the server never sees them', async () => {
  for (const [bad, mark] of [[F(23, 9, 9, 9, 9, 9), Buffer.from([23, 9, 9, 9, 9, 9])], [F(155, 8), Buffer.from([155, 8])], [frame(login('t4'), 1), Buffer.from('m59-gate')]]) {
    const c = await plays(), before = G.bytes().length;
    c.s.write(bad); await until('hung up', () => c.over); await until('released', () => called('release').length);
    assert.equal(G.bytes().length, before); assert.equal(G.bytes().includes(mark) && mark.length > 2, false); await idle();
  }
});
test('a broker that would obey the friend\'s speech, or refuses the claim: no login', async () => {
  for (const k of ['echo', 'claims']) { B[k] = false; const c = await logsIn(); await until('hung up', () => c.over); B[k] = true; assert.equal(G.conns.length, 0); await idle(); }
  assert.match(W.gateProc.text, /would obey what a friend says/);
});
test('a character somebody at home holds is left alone', async () => {
  B.held.set('t4', { pid: process.pid });
  const c = await logsIn(); await until('hung up', () => c.over);
  B.held.set('t4', { pid: null, holder: 'lease', alive: true });
  const d = await logsIn(); await until('hung up', () => d.over); await wait(300);
  assert.equal(called('claim').length, 0); assert.equal(called('release').length, 0); assert.equal(B.held.size, 1); B.held.clear(); await idle();
});
const during = async (action, act) => {
  let go; B.hold = { action, until: new Promise(r => { go = r; }) };
  const c = await logsIn(); await until(action, () => called(action).length); await act(c); await until('hung up', () => c.over); B.hold = null; go();
  await wait(400); assert.equal(G.conns.length, 0, 'the server never heard of it'); await idle();
};
test('the friend hangs up during the login: nothing is left behind', async () => {
  for (const a of ['status', 'claim']) await during(a, c => c.s.destroy());
});
test('revoked during the login', async () => {
  for (const a of ['status', 'claim']) { await during(a, revoke); await lend(); }
});
test('one person, one body: the same key again ends the first; a second key waits outside', async () => {
  const c = await plays(), d = await logsIn(); await until('the first ended', () => c.over); await until('the second plays', () => d.got.length > 60);
  assert.equal(called('claim').length, 2); assert.equal(called('claim')[1].playing, false, 'the first was really gone');
  const home = join(W.tmp, 'other-home'), kg = run('m59-gate.mjs', ['keygen'], { M59_GATE_HOME: home }); await kg.done;
  const au = run('m59-gate.mjs', ['authorize', 'sam', kg.text.match(/ed25519:\S+/)[0], '--role', 'friend', '--agents', 't4']); await au.done;
  const port = await free(), k = run('m59-gate.mjs', ['play', `127.0.0.1:${W.gate}`, '--port', String(port), '--context', W.far], { M59_GATE_HOME: home });
  await until('the second connector', () => /point the client at/.test(k.text));
  const near = W.near; W.near = port; const e = await logsIn(); W.near = near; await until('refused', () => e.over);
  assert.match(W.gateProc.text, /already being played by robin/); assert.equal(d.over, false); k.kill(); d.s.destroy(); await idle();
});
test('a far client that says nothing for 40 s is gone', async () => {
  const sock = Object.assign(new EventEmitter(), { destroyed: false, destroy() { this.destroyed = true; } }), said = [];
  const s = new GateSession({ sessions: new Set(), log: (...a) => said.push(a.join(' ')) }, { key: 'K', name: 'robin', from: 'x', sock, send() {} });
  s.state = 'open'; s.claimAt = Infinity; await s.tick(Date.now() + 39_000); assert.equal(sock.destroyed, false);
  await s.tick(Date.now() + 41_000); assert.equal(sock.destroyed, true); assert.match(said.join(), /nothing heard/);
});
test('the fleet terminal\'s way in: a port to log in at, or a reason to use the lease', async () => {
  const env = { ...process.env, M59_GATE_HOME: join(W.tmp, 'far-home') }, home = env.M59_GATE_HOME, target = `127.0.0.1:${W.gate}`, ask = o => gateConnector({ target, agent: 't4', dir: W.far, home, env, ...o });
  assert.deepEqual(await ask({ home: join(W.tmp, 'nobody') }), { ok: false, why: null });
  assert.match((await ask({ agent: 't5' })).why, /does not lend t5/);
  B.held.set('t4', { pid: null, holder: 'lease', alive: true }); assert.match((await ask({})).why, /already held here/); B.held.clear();
  assert.equal((await ask({ target: `127.0.0.1:${await free()}` })).ok, false);
  const r = await ask({}); assert.equal(r.ok, true, r.why);
  const near = W.near; W.near = r.port; const c = await plays(); W.near = near; c.s.destroy(); await until('released', () => called('release').length); process.kill(r.pid); await idle();
});
test('revoked while playing: out within 5 s, and refused afterwards', async () => {
  const c = await plays(), t = Date.now(); await revoke(); const r = Date.now();
  await until('hung up', () => c.over, 5000); assert.ok(Date.now() - r < 5000, `${Date.now() - t} ms`);
  await idle();
  const d = await logsIn(); await until('hung up', () => d.over); assert.equal(G.conns.length, 0); assert.equal(called('claim').length, 0); await lend();
});
test('a peers file somebody broke: nobody comes in, and nobody stays', async () => {
  const c = await plays(), good = readFileSync(PEERS); writeFileSync(PEERS, '[{');
  const d = await logsIn(); await until('hung up', () => d.over); assert.equal(c.over, false, 'half a second is not a reason');
  await until('hung up', () => c.over, 6000); assert.match(W.gateProc.text, /NOBODY is admitted/); writeFileSync(PEERS, good); await idle();
});
test('the broker starts afresh and is told again; somebody at home takes over and is not disturbed', async () => {
  const c = await plays(), pid = called('claim')[0].pid; await wait(200);
  B.down = true; await wait(6000); assert.equal(c.over, false, 'a broker that is away is no reason to stop'); B.down = false;
  B.held.clear(); await until('claimed again', () => called('claim').length === 2, 12_000); assert.equal(called('claim')[1].pid, pid);
  B.held.set('t4', { pid: process.pid }); await until('hung up', () => c.over, 12_000); await wait(800);
  assert.equal(called('release').length, 0); assert.equal(B.held.get('t4').pid, process.pid); B.held.clear(); await idle();
});
test('a broker that comes back and takes the friend for the operator is corrected, or the friend is out', async () => {
  const c = await plays(), pid = called('claim')[0].pid; await wait(200);
  B.held.set('t4', { pid, operator_speech: true });
  await until('claimed again', () => called('claim').length === 2, 12_000);
  assert.deepEqual([called('claim')[1].pid, called('claim')[1].operator_speech, B.held.get('t4').operator_speech], [pid, false, false]);
  await wait(6000); assert.equal(called('claim').length, 2, 'once is enough'); assert.equal(c.over, false);
  B.echo = false; B.held.set('t4', { pid });                 // an old broker, after a rollback
  await until('hung up', () => c.over, 12_000); B.echo = true; await until('released', () => called('release').length); await idle();
  assert.match(W.gateProc.text, /takes what they say for an instruction/);
});
test('a damaged roster: the friend and the log learn that it is damaged, not what is in it', async () => {
  const good = readFileSync(W.roster, 'utf8'), secret = 'Zebra-Lamp-fixture', env = { ...process.env, M59_GATE_HOME: join(W.tmp, 'far-home') };
  for (const bad of [good.replace('"pw-fixture"', secret), good.replace('"pw-fixture"', `\u201c${secret}\u201d`), good.slice(0, 40)]) {
    writeFileSync(W.roster, bad);
    const r = await gateConnector({ target: `127.0.0.1:${W.gate}`, agent: 't4', dir: W.far, home: env.M59_GATE_HOME, env });
    assert.equal(r.ok, false); assert.match(r.why, /the roster cannot be read there/); assert.ok(!r.why.includes('Zebra'), r.why);
    const c = await logsIn(); await until('hung up', () => c.over);
  }
  writeFileSync(W.roster, good);
  assert.match(W.gateProc.text, /the roster cannot be read: it is not valid JSON/);
  for (const k of W.kids) assert.ok(!/Zebra|Unexpected token/.test(k.text));
  const c = await plays(); c.s.destroy(); await until('released', () => called('release').length); await idle();
});
test('revoked when the second proxy has just died: still ends, still gives back', async () => {
  const c = await plays(); W.proxyProc.kill(); await revoke(); await until('hung up', () => c.over); await idle(); await lend(); await startProxy();
});
test('the gate is killed: the stand-in ends by itself, so the claim does too', async () => {
  const c = await plays(), pid = called('claim')[0].pid; W.gateProc.kill('SIGKILL');
  await until('hung up', () => c.over); await until('the stand-in ended', () => !alivePid(pid)); B.held.clear(); await idle();
  await startGate(); const d = await plays(); d.s.destroy(); await until('released', () => called('release').length); await idle();      // and the connector carries on
});
test('no secret and no order text in anything these programs print', () => {
  for (const k of W.kids) for (const s of ['pw-fixture', 'pw-other', 'sesame', 'Help here']) assert.ok(!k.text.includes(s));
});
