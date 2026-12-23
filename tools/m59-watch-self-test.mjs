#!/usr/bin/env node
// m59-watch-self-test.mjs — A WATCHING KEEPER FOLLOWS THE PERSON WHO IS WALKING.
//
//   node tools/m59-watch-self-test.mjs              everything
//   node tools/m59-watch-self-test.mjs --no-keeper  without starting a real keeper process
//
// The server never echoes your own move to you, so a keeper listening on a person's connection heard
// everything in the room except that person: its position froze at the last room burst while they
// walked, and C&C, the atlas and every broker read showed it standing at the door. The proxy sees the
// person's moves and copies them to the watcher (m59-proxy-attach.mjs, "THE PERSON'S OWN MOVES").
//
// 1. the rule alone; 2. thirty moves through the real proxy arrive exactly, and nothing extra reaches
// the server or the person; 3. what must NOT be copied, and packets that must not stop the proxy;
// 4. a watcher that did not ask; 5. the REAL keeper process: /room-view moves; 6. how often a watcher
// is asked for, counted in rooms reloaded on the person's client.
//
// Offline, loopback only: a fake blakserv that checks every security value and, like the real one,
// records a user's move without telling them, and a fake lockstep human client. Invented names.

import net from 'node:net';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'm59-watch-self-'));
process.env.M59_TRAILS_DIR = join(tmp, 'trails');      // read once, when the client module loads
delete process.env.M59_KEEPER_ATTACH;
const { ProxySession } = await import('./m59-proxy.mjs');
const attach = await import('./m59-proxy-attach.mjs');
const { serveAttach, WATCH_GAP_MS } = attach;
const { M59Client } = await import('./m59-client.mjs');
const { flushTrails } = await import('./m59-trails.mjs');
const { RidealongControls } = await import('./m59-ridealong.mjs');
const { createControlProvider } = await import('./plans/control.mjs');

let passed = 0, failed = 0;
const ok = (what, cond, extra = '') => {
  if (cond) { passed++; console.log('  ok   ' + what); }
  else { failed++; console.log('  FAIL ' + what + (extra ? '  ' + extra : '')); }
};
const tick = (ms = 40) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return true; await tick(20); } return false; };
const crc16 = b => zlib.crc32(b) & 0xffff;
class Stream {
  constructor(seeds) { this.s = seeds.slice(); }
  step() { const s = this.s; for (let i = 0; i < 5; i++) s[i] = ((s[i] * 9301 + 49297) % 4294967296) % 233280; return s[4] % 4; }
  sec(p) { const i = this.step(); return ((this.s[i] & 0xffff) ^ p.length ^ ((((p[0] << 24) >> 24) << 4) & 0xffff) ^ crc16(p)) & 0xffff; }
}
const frame = (p, sec, epoch = 1) => { const o = Buffer.alloc(7 + p.length); o.writeUInt16LE(p.length, 0); o.writeUInt16LE(sec, 2); o.writeUInt16LE(p.length, 4); o.writeUInt8(epoch, 6); p.copy(o, 7); return o; };
const plain = p => frame(p, crc16(p));
function frames(sock, on) {
  let buf = Buffer.alloc(0);
  sock.on('data', d => { buf = Buffer.concat([buf, d]); for (;;) { if (buf.length < 7) return; const n = buf.readUInt16LE(0); if (buf.length < 7 + n) return; const w = buf.subarray(0, 7 + n); buf = buf.subarray(7 + n); on(Buffer.from(w.subarray(7)), w.readUInt16LE(2)); } });
}
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const str = s => Buffer.concat([u16(s.length), Buffer.from(s, 'latin1')]);
const bytes = (...x) => Buffer.concat(x.map(v => typeof v === 'number' ? Buffer.from([v]) : v));

const PLAYER_ID = 4464, RAT_ID = 5100, ROOM = 345, OTHER_ROOM = 346, NAME = 'Wren Fixture', NAME_RSC = 1_000_123;
const map = JSON.parse(readFileSync(fileURLToPath(new URL('../substrate/m59-map.json', import.meta.url)), 'utf8'));
const FIELD = map.rooms['3'];           // any mapped room of at least 60 x 60 squares
const bpPlayer = (room = ROOM) => bytes(130, u32(PLAYER_ID), u32(1), u32(NAME_RSC), u32(room), u32(FIELD.roomRsc), u32(FIELD.nameRsc), u32(0xffffffff),
  0, 0, u32(0), u32(0), u32(0), u32(0), u32(0), u32(0));
const body = (id, name, flags, x, y, angle = 0) => bytes(u32(id), u32(1), u32(name), u32(flags), u32(0), u16(0), 1, u16(0), 0,
  u16(y), u16(x), u16(angle), 1, u16(0), 0);
const contents = (room, me) => bytes(134, u32(room), u16(2), body(PLAYER_ID, NAME_RSC, 4, me.x, me.y), body(RAT_ID, 2, 8, 700, 700));
const reqMove = (x, y, speed = 18, room = ROOM) => bytes(100, u16(y), u16(x), speed, u32(room));
const reqTurn = angle => bytes(101, u32(PLAYER_ID), u16(angle));

const SEEDS = [3571238106, 184153256, 462, 697447458, 184166115];
const getChoice = bytes(22, ...SEEDS.map(u32));
const cleanups = [];

// One whole path: server <- proxy <- person, with an attach port. The server knows where the person is.
async function world() {
  const w = { received: [], toHuman: [], hungUp: null, me: { x: 640, y: 640 }, room: ROOM };
  const server = net.createServer(sock => {
    w.srv = sock; let st = null, game = false; sock.on('error', () => {});
    frames(sock, (p, sec) => {
      if (!game) { if (p[0] === 1) { sock.write(plain(getChoice)); sock.write(plain(Buffer.from([25]))); st = new Stream(SEEDS); game = true; } return; }
      if (st.sec(p) !== sec) { w.hungUp = `op ${p[0]} had a wrong security value`; sock.destroy(); return; }
      w.received.push(p);
      if (p[0] === 40) sock.write(plain(bpPlayer(w.room)));
      if (p[0] === 42) sock.write(plain(contents(w.room, w.me)));
      if (p[0] === 44) sock.write(plain(bytes(136, u16(1), u32(PLAYER_ID), u32(NAME_RSC), str(NAME), u32(4))));
      // A user's move is recorded and announced to everybody ELSE (user.kod): no reply.
      if (p[0] === 100 && p.length >= 10 && p[5] && p.readUInt32LE(6) === w.room) w.me = { y: p.readUInt16LE(1), x: p.readUInt16LE(3) };
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const front = net.createServer(sock => { w.session = new ProxySession(sock, { host: '127.0.0.1', port: server.address().port, observe: true, gateable: true }); });
  await new Promise(r => front.listen(0, '127.0.0.1', r));
  w.human = net.connect(front.address().port, '127.0.0.1');
  await new Promise(r => w.human.on('connect', r));
  let hst = null;
  frames(w.human, p => { w.toHuman.push(p); if (p[0] === 22 && !hst) hst = new Stream(SEEDS); });
  w.send = p => w.human.write(frame(p, hst.sec(p)));
  w.human.write(plain(Buffer.from([1])));
  await until(() => w.session?.inGame && hst);
  w.send(reqMove(640, 640)); w.send(reqMove(640, 640));
  w.enter = room => { w.room = room; w.srv.write(plain(bpPlayer(room))); };
  w.enter(ROOM);
  await until(() => w.session.locked && w.session.playerId === PLAYER_ID);
  const attachSrv = serveAttach(0, sel => (sel == null || sel === w.session.playerId) ? w.session : null, () => {});
  await new Promise(r => attachSrv.once('listening', r));
  w.port = attachSrv.address().port;
  w.close = () => { w.human.destroy(); front.close(); server.close(); attachSrv.close(); };
  cleanups.push(w.close);
  return w;
}
async function watcherOn(w, extra = {}) {
  process.env.M59_KEEPER_ATTACH = JSON.stringify({ port: w.port, agent: 't15', player: PLAYER_ID, watch: true, self: true, ...extra });
  const c = new M59Client({ verbose: false });
  delete process.env.M59_KEEPER_ATTACH;
  await c.login('t15', 'unused');
  await until(() => c.self?.x === w.me.x && c.rsc.get(NAME_RSC) === NAME);
  await tick(WATCH_GAP_MS * 7);                         // its opening requests, one per gap
  return c;
}
const at = c => c.self ? { x: c.self.x, y: c.self.y } : null;

// ------------------------------------------------------------------ 1. the rule alone
if (attach.selfCopyFor) {
  console.log('the rule');
  const { selfCopyFor } = attach, o = { playerId: 9, room: ROOM, dims: { rows: 20, cols: 30 } };
  const mv = selfCopyFor(reqMove(1000, 700, 36), o);
  ok('a move becomes BP_MOVE for the player, y first, same speed', mv?.equals(bytes(200, u32(9), u16(700), u16(1000), 36)), mv?.toString('hex'));
  ok('a turn becomes BP_TURN', selfCopyFor(reqTurn(1024), o)?.equals(bytes(201, u32(9), u16(1024))));
  ok('speed 0 is a failed exit and is not copied', selfCopyFor(reqMove(1000, 700, 0), o) === null);
  ok('nor a move past the room edge, or off the 1-based grid', !selfCopyFor(reqMove(31 * 64, 700), o) && !selfCopyFor(reqMove(1000, 21 * 64), o) && !selfCopyFor(reqMove(10, 700), o));
  ok('nor a move for another room, or before the room is known', !selfCopyFor(reqMove(1000, 700, 18, OTHER_ROOM), o) && !selfCopyFor(reqMove(1000, 700), { ...o, room: null }));
  ok('room ids are compared without their tag bits', !!selfCopyFor(reqMove(1000, 700, 18, (0x40000000 | ROOM) >>> 0), o));
  ok('nor anything when the player id is unknown', !selfCopyFor(reqMove(1000, 700), { ...o, playerId: null }) && !selfCopyFor(reqTurn(1), { ...o, playerId: null }));
  ok('an unmapped room still copies (nothing here can crash a client)', !!selfCopyFor(reqMove(1000, 700), { ...o, dims: null }));
} else ok('the proxy has a rule for copying the person\'s own moves', false, 'no selfCopyFor');

// ------------------------------------------------------------------ 2. thirty moves
console.log('thirty moves through the real proxy');
const w = await world();
const c = await watcherOn(w);
ok('(the watcher knows the person\'s place from the room burst)', at(c)?.x === 640 && w.session.attached?.watch === true && w.hungUp === null, w.hungUp ?? JSON.stringify(at(c)));
ok('the proxy says it copies the person\'s moves', c.selfForward === true);
{
  const seen = [], sent = [], r0 = w.received.length, h0 = w.toHuman.length;
  for (let i = 1; i <= 30; i++) {
    const p = { x: 640 + i * 37, y: 640 + i * 23 };
    w.send(reqMove(p.x, p.y, i % 2 ? 18 : 36)); sent.push(p); await tick(15); seen.push(at(c));
  }
  await tick(100);
  const right = seen.filter((p, i) => p?.x === sent[i].x && p.y === sent[i].y).length;
  ok('THE WATCHER FOLLOWS: thirty moves, thirty exact positions', right === 30,
     `${right}/30 right; person at ${JSON.stringify(sent.at(-1))}, watcher says ${JSON.stringify(seen.at(-1))}`);
  w.send(reqTurn(2048)); await tick(60);
  ok('and the way they face', c.self?.angle === 2048, String(c.self?.angle));
  ok('the server got the person\'s 31 packets, unchanged, and nothing else',
     w.received.length - r0 === 31 && w.received.slice(r0, r0 + 30).every((p, i) => p.equals(reqMove(sent[i].x, sent[i].y, (i + 1) % 2 ? 18 : 36))) && w.hungUp === null,
     w.hungUp ?? String(w.received.length - r0));
  ok('the person\'s client got nothing at all', w.toHuman.length === h0, w.toHuman.slice(h0).map(p => p[0]).join());
  const st = w.session.attached.stats;
  ok('counted', st.self_forwarded === 31 && st.self_dropped === 0, JSON.stringify(st));
  w.srv.write(plain(bytes(200, u32(RAT_ID), u16(900), u16(910), 18))); await tick(60);
  ok('a creature still moves as before', c.room.objects.get(RAT_ID)?.x === 910);
  w.srv.write(plain(bytes(200, u32(PLAYER_ID), u16(1200), u16(1300), 18))); await tick(60);
  ok('and the server moving the person still wins', at(c)?.x === 1300 && at(c)?.y === 1200);
}

// ------------------------------------------------------------------ 3. what is not copied
console.log('what is not copied');
{
  const stats = () => ({ f: w.session.attached?.stats.self_forwarded ?? 0, d: w.session.attached?.stats.self_dropped ?? 0 });
  const dropped = async (what, go) => {
    const before = stats(), pos = JSON.stringify(at(c)), h = w.toHuman.length;
    go(); await tick(80);
    const after = stats();
    ok(what, after.f === before.f && after.d > before.d && JSON.stringify(at(c)) === pos && w.toHuman.length === h, JSON.stringify({ before, after, pos, now: at(c) }));
  };
  await dropped('a failed exit (speed 0)', () => w.send(reqMove(1400, 1200, 0)));
  await dropped('a square outside the room', () => w.send(reqMove((FIELD.cols + 1) * 64, 1200)));
  w.session.setGate({ holder: 'somebody', reason: 'test' });
  await dropped('while anything holds the control gate', () => w.send(reqMove(1500, 1200)));
  w.session.clearGate('somebody');
  w.session.away = { by: 'test', phase: 'menu' };
  // The proxy swallows these before the server's stream moves on; the emit is what a real one makes.
  await dropped('while the character is logged off on the connection', () => w.session.emit('received-client-packet', reqMove(1500, 1200)));
  w.session.away = null;
  const id = w.session.playerId; w.session.playerId = null;
  await dropped('while the player id is unknown', () => w.session.emit('received-client-packet', reqTurn(5)));
  w.session.playerId = id;
  w.session.inGame = false;
  await dropped('while not in the game', () => w.session.emit('received-client-packet', reqMove(1500, 1200)));
  w.session.inGame = true;

  // A TELEPORT. The client's last moves for the old room are still on their way when the server has
  // already put the character somewhere else.
  w.me = { x: 2000, y: 2000 }; w.enter(OTHER_ROOM);
  await until(() => at(c)?.x === 2000);
  await dropped('a late move for the room just left', () => w.send(reqMove(1310, 1210, 18, ROOM)));
  w.send(reqMove(2040, 2010, 18, OTHER_ROOM)); await tick(80);
  ok('and the first move in the new room is copied', at(c)?.x === 2040 && at(c)?.y === 2010, JSON.stringify(at(c)));

  let threw = null;
  const junk = [bytes(100), bytes(101), bytes(100, u32(1)), bytes(101, u32(PLAYER_ID)), bytes(100, u32(1), u16(1), 1, 2), bytes(255, u32(7)), bytes(103), bytes(116)];
  try { for (const p of junk) w.send(p); await tick(80); for (const p of [Buffer.alloc(0), null, undefined, 'x']) w.session.emit('received-client-packet', p); } catch (e) { threw = e.message; }
  w.send(reqMove(2080, 2020, 18, OTHER_ROOM)); await tick(80);
  ok('short and garbage packets do not stop the proxy, and the next move is copied', threw === null && at(c)?.x === 2080 && w.hungUp === null, threw ?? w.hungUp ?? JSON.stringify(at(c)));
  const real = Object.getOwnPropertyDescriptor(w.session, 'gate');
  Object.defineProperty(w.session, 'gate', { configurable: true, get() { throw Error('boom'); } });
  try { w.session.emit('received-client-packet', reqTurn(9)); threw = null; } catch (e) { threw = e.message; }
  Object.defineProperty(w.session, 'gate', real ?? { value: null, writable: true, configurable: true });
  ok('even something unexpected inside the listener is only counted', threw === null, threw ?? '');

  flushTrails();
  const rows = (() => { try { return readdirSync(process.env.M59_TRAILS_DIR).flatMap(f => readFileSync(join(process.env.M59_TRAILS_DIR, f), 'utf8').trim().split('\n').map(JSON.parse)); } catch { return []; } })();
  ok('none of it entered the walkability record', !rows.some(r => r.id === PLAYER_ID), `${rows.length} row(s)`);

  const listeners = () => w.session.listenerCount('received-client-packet'), n = listeners();
  c.sock.destroy(); await until(() => w.session.attached === null);
  ok('detaching takes the listener away', listeners() === n - 1, `${n} -> ${listeners()}`);
  w.send(reqMove(2090, 2020, 18, OTHER_ROOM)); await tick(60);
  ok('and the person plays on', w.hungUp === null && w.received.at(-1)?.[0] === 100);
}

// ------------------------------------------------------------------ 4. nobody asked
console.log('a watcher that did not ask');
{
  const hello = h => new Promise(r => { const s = net.connect(w.port, '127.0.0.1', () => s.write(JSON.stringify(h) + '\n')); s.once('data', d => r({ s, reply: JSON.parse(String(d).split('\n')[0]) })); });
  const old = await watcherOn(w, { self: false }), here = JSON.stringify(at(old));
  w.send(reqMove(2200, 2100, 18, OTHER_ROOM)); await tick(80);
  ok('today\'s behaviour: no copy, no counter, selfForward false', JSON.stringify(at(old)) === here && old.selfForward === false && !('self_forwarded' in w.session.attached.stats), JSON.stringify(at(old)));
  old.sock.destroy(); await until(() => w.session.attached === null);
  const plainHello = await hello({ agent: 't15', player: PLAYER_ID, watch: true });
  ok('and no "self" in the reply', plainHello.reply.ok === true && !('self' in plainHello.reply), JSON.stringify(plainHello.reply));
  plainHello.s.destroy(); await until(() => w.session.attached === null);
  const driver = await hello({ agent: 't15', player: PLAYER_ID, self: true });
  ok('a DRIVER that asks is not given it', driver.reply.ok === true && !('self' in driver.reply), JSON.stringify(driver.reply));
  driver.s.destroy(); await until(() => w.session.attached === null);
}

// ------------------------------------------------------------------ 5. the real keeper process
if (!process.argv.includes('--no-keeper')) {
  console.log('the real keeper process');
  const { BROKER_FLEET_LOCK_KIND, claimFleetLock, addFleetLockGuard } = await import('./runtime/fleet-lock.mjs');
  const { AccountLeaseRegistry } = await import('./runtime/account-leases.mjs');
  const { resolveFleet } = await import('./m59-fleetpath.mjs');
  const k = await world();
  const freePort = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const roster = join(tmp, 'fleets', 'fixture.json');
  mkdirSync(join(tmp, 'fleets')); mkdirSync(join(tmp, 'substrate'));
  const credentials = { account: `fixture-${process.pid}`, password: 'unused', character: NAME, host: '127.0.0.1', port: 9 };
  writeFileSync(roster, JSON.stringify({ t15: { credentials, autopilot: { mode: 'farm', policy: {} } } }));
  const env = { ...process.env, M59_STATE_FILE: roster, M59_FLEET: '', M59_EVIDENCE_DIR: join(tmp, 'evidence'), M59_LEDGER_DIR: join(tmp, 'ledger'),
                M59_COMBAT_WATCH_DIR: join(tmp, 'watches'), M59_KEEPER_SPECTATE: '', M59_KEEPER_PROFILE: '0' };
  const lockFile = resolveFleet(['--fleet', '-'], env).lockFile;
  const claim = claimFleetLock(lockFile, { kind: BROKER_FLEET_LOCK_KIND, guards: [], adoptGuardedBroker: true });
  const leases = new AccountLeaseRegistry({ kind: BROKER_FLEET_LOCK_KIND, legacyRosterRoots: [] });
  leases.acquire('t15', credentials);
  const permit = { version: 1, agent: 't15', fleet: { path: lockFile, pid: claim.lock.pid, token: claim.lock.token, kind: claim.lock.kind }, account: leases.permitForAgent('t15') };
  const logFile = join(tmp, 'keeper.log'), fd = openSync(logFile, 'a');
  const child = spawn(process.execPath, [fileURLToPath(new URL('./m59-keeper-process.mjs', import.meta.url)), '--agent', 't15', '--port', String(freePort), '--fleet', '-'],
    { stdio: ['ignore', fd, fd], cwd: tmp, windowsHide: true, env: { ...env,
      M59_KEEPER_OWNERSHIP: Buffer.from(JSON.stringify(permit)).toString('base64url'),
      M59_KEEPER_ATTACH: JSON.stringify({ agent: 't15', port: k.port, player: PLAYER_ID, client_pid: process.pid, gate_control: 1, watch: true, self: true }) } });
  closeSync(fd);
  const gone = new Promise(r => child.once('exit', r));
  try {
    const g = leases.addGuard('t15', child.pid), f = addFleetLockGuard(lockFile, { ...claim.lock, guardPid: child.pid, guardStartedAt: Date.now() });
    ok('(the fixture roster is owned and the keeper guarded)', claim.ok && g.ok && f.ok, JSON.stringify({ g, f }));
    const view = () => fetch(`http://127.0.0.1:${freePort}/room-view`, { signal: AbortSignal.timeout(2000) }).then(r => r.json()).catch(() => null);
    let v = null;
    ok('(it attaches and recognises the person)', await until(async () => (v = await view())?.in_game && v.self?.x === k.me.x, 60_000), readFileSync(logFile, 'utf8').slice(-600));
    await tick(WATCH_GAP_MS * 8);
    const asks = () => k.received.filter(p => p[0] === 42).length, a0 = asks(), seen = [];
    for (let i = 1; i <= 8; i++) { k.send(reqMove(640 + i * 60, 640 + i * 20)); await tick(150); v = await view(); seen.push(v?.self?.x); }
    ok('/ROOM-VIEW, WHAT C&C IS DRAWN FROM, FOLLOWS THE PERSON', seen.every((x, i) => x === 640 + (i + 1) * 60), `person ends at ${k.me.x}, keeper said ${seen.join()}`);
    ok('without asking the server for the room again', asks() === a0, `${asks() - a0} request(s)`);
    ok('it says the picture is live, whose it is, and that own moves are included', v?.pid === child.pid && v.connected === true && v.in_game === true && v.self_forward === true, JSON.stringify({ pid: v?.pid, connected: v?.connected, in_game: v?.in_game, self_forward: v?.self_forward }));
    const heard = v?.self_pos_at;
    ok('and when it last heard where the person is', Math.abs(Date.now() - heard) < 2000, String(heard));
    k.session.attached?.kick?.();
    await until(async () => (v = await view())?.connected === false, 5000);
    ok('a watcher whose socket is dead says connected:false, and its age does not advance', v?.connected === false && v.self_pos_at === heard, JSON.stringify({ connected: v?.connected, at: v?.self_pos_at, heard }));
  } finally {
    child.kill(); await gone;
    leases.releaseAll(); claim.release();
  }
  k.close();
}

// ------------------------------------------------------------------ 6. asking for a watcher
console.log('asking for a watcher, counted in rooms reloaded');
{
  const stateFile = resolve('substrate', 'fleets', 'fixture-watch.json');
  // The real desk provider and the real broker transition over a real attachment; one tick is a second.
  const make = async () => {
    const x = await world(), asks = [], answers = [];
    let sock = null, pilot = { pid: 42, keeperWasRunning: true }, ready = true;
    const controls = new RidealongControls({ stateFile, credentials: () => ({ host: '127.0.0.1', port: 5959 }), pilot: () => pilot,
      keeper: () => ({ pid: 100 }), pidAlive: () => true, logPath: () => 'none', claim() {}, unclaim() {},
      proxyStatus: async () => ({ pid: 1, attach_port: x.port, gate_control: 1001, server: { host: '127.0.0.1', port: 5959 },
        sessions: [{ player_id: PLAYER_ID, in_game: true, gate: null, attached: x.session.attached }] }),
      stop: async () => { sock?.destroy(); sock = null; await until(() => !x.session.attached); return true; },
      start: async () => {
        const n = reloads();
        sock = net.connect(x.port, '127.0.0.1', () => { sock.write(JSON.stringify({ agent: 't1', player: PLAYER_ID, watch: true, self: true }) + '\n'); });
        sock.on('error', () => {}); sock.once('data', () => sock.write(plain(Buffer.from([40]))));
        return until(() => reloads() > n, 2000);
      },
      ready: async () => ready });
    const reloads = () => x.toHuman.filter(p => p[0] === 130).length;
    const provider = createControlProvider({ proxy: async () => ({ ok: true }),
      find: async () => ({ advert: { gate_control: 1001, attach: x.port }, session: { player_id: PLAYER_ID, in_game: x.playing !== false, gate: x.gate ?? null, attached: x.session.attached } }),
      callBroker: async a => { if (a.action !== 'watch') return { ok: true }; asks.push(ctx.now - t0); const r = x.reply ? await x.reply() : await controls.watch(a); answers.push(r); return r; } });
    const t0 = 1_000_000, ctx = { fleet: 'test', stateFile, substrate: '.', now: t0, client: { agent: 't1', pid: 42, player_id: PLAYER_ID, capabilities: {} }, desk: { messages: [] } };
    const run = async seconds => { for (let i = 0; i < seconds; i++) { await provider.tick(ctx); await ctx.desk.watchPending; ctx.now += 1000; } };
    return { x, asks, answers, run, reloads, ctx, base: reloads(), set: v => { if ('pilot' in v) pilot = v.pilot; if ('ready' in v) ready = v.ready; }, drop: () => sock?.destroy() };
  };

  const f = await make();
  f.set({ pilot: null });                                // the broker has not noticed the client yet
  await f.run(10);
  ok('refused before anything was touched: asked again 2.5 s later (3 ticks)', f.asks.join() === '0,3000,6000,9000' && f.answers.every(r => r.early === true), JSON.stringify({ asks: f.asks, early: f.answers.map(r => r.early) }));
  ok('and the person\'s room was reloaded 0 times', f.reloads() === f.base);
  f.set({ pilot: { pid: 42, keeperWasRunning: true } });
  await f.run(5);
  ok('once the client is claimed it is watched within 3 s, for one reload', f.answers.at(-1).ok === true && f.asks.at(-1) <= 12_000 && f.reloads() - f.base === 1, JSON.stringify({ asks: f.asks, reloads: f.reloads() - f.base }));

  const slow = await make(); slow.set({ pilot: null });
  await slow.run(190);
  const late = slow.asks.filter(t => t >= 60_000);
  ok('after a minute of refusals, once a minute', late.length === 3 && late[1] - late[0] >= 60_000 && late[2] - late[1] >= 60_000, late.join());

  const bad = await make(); bad.set({ ready: false });    // the keeper is stopped, attached, and never confirms
  await bad.run(119);
  ok('a failure after the old keeper was stopped is not early, and waits 15 s', bad.answers[0].ok === false && !('early' in bad.answers[0]) && bad.asks[1] >= 15_000 && bad.asks[1] <= 17_000, JSON.stringify({ asks: bad.asks, answer: bad.answers[0] }));
  ok('AT MOST TWO reloads in the first two minutes', bad.asks.length === 2 && bad.reloads() - bad.base === 2, JSON.stringify({ asks: bad.asks, reloads: bad.reloads() - bad.base }));
  await bad.run(60);
  ok('then it tries again', bad.asks.length === 3 && bad.asks[2] >= 120_000, bad.asks.join());

  const flap = await make(); await flap.run(1);
  ok('(attached at once)', flap.answers[0].ok === true);
  for (let i = 0; i < 60; i++) { flap.drop(); await until(() => !flap.x.session.attached, 500); flap.x.reply ??= async () => ({ ok: true, watching: true }); await flap.run(1); }
  ok('a watcher that keeps dying is not re-attached more than twice in two minutes', flap.asks.length === 2, flap.asks.join());

  const turn = await make(); turn.x.reply = async () => ({ ok: false, error: 'watching keeper did not start' });
  await turn.run(20); const before = turn.asks.length;
  turn.x.gate = { holder: 'keeper:t1' }; await turn.run(1); turn.x.gate = null; await turn.run(1);
  ok('taking the controls back starts afresh', before === 2 && turn.asks.length === 3, turn.asks.join());
  await turn.run(3); turn.ctx.now += 20_000; await turn.run(1);
  ok('so does logging in again (the desk is silent while the client is at its menu)', turn.asks.length === 4, turn.asks.join());

  const down = await make(); down.x.reply = async () => { throw Object.assign(Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  await down.run(4);
  ok('a broker that is not listening touched nothing: asked again soon', down.asks.join() === '0,3000', down.asks.join());
  const lost = await make(); lost.x.reply = async () => { throw Error('timed out'); };
  await lost.run(14);
  ok('a lost reply may have: it is not', lost.asks.length === 1, lost.asks.join());
}

for (const f of cleanups) f();
try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows may hold a log a moment longer */ }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
