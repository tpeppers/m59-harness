// THE WHOLE ROAD ON ONE COMPUTER, for the tests of possession and of orders to people.
//
//   import { Rig, FakeGame, BadLine } from './m59-possession-rig.mjs';
//
// Real, each in its own process: the broker, its keepers, its plan desk, the plan proxy, the friend gate with
// its own proxy, the connector and the lease holder of the far computer.
// Pretended: the game server (FakeGame, below), the person (m59-possession-rig-person.mjs, which logs in with
// the harness's own client and does what a debug client's order module does), and the line between two
// computers (BadLine).
//
// Everything runs from a COPY of tools/ and substrate/ in a temporary folder, on free 127.0.0.1 ports, with
// invented characters. Nothing here can reach a real fleet: the copy leaves out every roster and lock, and
// the environment is stripped of every M59 variable. `close()` stops exactly the processes it started.
//
// Not a test by itself. Used by m59-possession-rehearsal-test.mjs here, and by
// tests/m59/m59_person_orders_e2e_test.mjs in the m59-cnc repository.
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseLogin } from './m59-gate-friend.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
export const until = async (f, ms, what, step = 40) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(step)) { last = await f(); if (last) return last; }
  throw Error(`not within ${ms} ms: ${what}`);
};
export const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
export const percentile = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)] : null; };
async function freeBand() {                                  // the block of ports a broker gives its keepers
  for (let base = 21_000 + 100 * (process.pid % 200); base < 60_000; base += 100) {
    const free = await Promise.all(Array.from({ length: 30 }, (_, i) => new Promise(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(base + i, '127.0.0.1', () => s.close(() => r(true))); })));
    if (free.every(Boolean)) return base;
  }
  throw Error('no free ports');
}

// ================================================================ the game server
// As much of blakserv as the harness talks to: login, the security values (a wrong one hangs up, as there),
// two rooms with a door, creatures that can be killed, moves announced to everybody EXCEPT the mover, one
// session per account (a second login ends the first), saves that renumber every object, and the thirty
// second silence rule. It accepts any password and any square inside the room.
const crc16 = b => zlib.crc32(b) & 0xffff, HEADER = 7;
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const str = s => Buffer.concat([u16(s.length), Buffer.from(s, 'latin1')]);
const bytes = (...x) => Buffer.concat(x.map(v => typeof v === 'number' ? Buffer.from([v]) : v));
const SEEDS = [3571238106, 184153256, 462, 697447458, 184166115];
class Stream {
  constructor(seeds) { this.s = seeds.slice(); }
  step() { const s = this.s; for (let i = 0; i < 5; i++) s[i] = ((s[i] * 9301 + 49297) % 4294967296) % 233280; return s[4] % 4; }
  sec(p) { const i = this.step(); return ((this.s[i] & 0xffff) ^ p.length ^ ((((p[0] << 24) >> 24) << 4) & 0xffff) ^ crc16(p)) & 0xffff; }
}
const RAT_RSC = 20517;                                       // "giant rat" in the client's own resources

export class FakeGame {
  // people: { agent: { account, character } }; rooms: two map numbers that share a door
  constructor({ people, rooms = [61, 73], map }) {
    this.nextId = 1000; this.log = []; this.sessions = new Set(); this.saves = 0;
    this.rooms = new Map(rooms.map(num => { const r = map.rooms[num]; return [num, { num, name: r.name, id: this.nextId++, rsc: r.roomRsc, nameRsc: r.nameRsc, security: r.roo?.security ?? num, cols: r.cols, rows: r.rows,
      doors: r.goExits.filter(e => rooms.includes(e.to)), creatures: [] }]; }));
    const first = this.rooms.get(rooms[0]);
    this.people = Object.fromEntries(Object.entries(people).map(([agent, p], i) => [agent, { agent, ...p, id: this.nextId++, nameRsc: 1_000_100 + i, room: rooms[0], x: 64 * (18 + 2 * i) + 32, y: 64 * 24 + 32, angle: 0, hp: 40, session: null }]));
    this.spawn(first.num, 40, 30); this.spawn(first.num, 44, 40);
    this.server = net.createServer(s => this.accept(s));
    this.quiet = setInterval(() => { for (const c of this.sessions) if (Date.now() - c.heard > 30_000) { this.note('silent', c.who?.agent); c.sock.destroy(); } }, 1000);
  }
  async listen(port = 0) { await new Promise(r => this.server.listen(port, '127.0.0.1', r)); this.port = this.server.address().port; return this; }
  note(what, agent, more = {}) { this.log.push({ at: Date.now(), what, agent, ...more }); }
  events(what, agent) { return this.log.filter(e => e.what === what && (!agent || e.agent === agent)); }
  spawn(room, col, row) { const c = { id: this.nextId++, x: col * 64 + 32, y: row * 64 + 32, hits: 0 }; this.rooms.get(room).creatures.push(c); this.tell(room, bytes(217, this.body(c.id, RAT_RSC, 8, c.x, c.y))); return c; }
  body(id, name, flags, x, y, angle = 0) { return bytes(u32(id), u32(1), u32(name), u32(flags), u32(0), u16(0), 1, u16(0), 0, u16(y), u16(x), u16(angle), 1, u16(0), 0); }
  inRoom(num) { return Object.values(this.people).filter(p => p.session && p.room === num); }
  tell(num, packet, except = null) { for (const p of this.inRoom(num)) if (p !== except) p.session.send(packet); }
  player(p) { const r = this.rooms.get(p.room); return bytes(130, u32(p.id), u32(1), u32(p.nameRsc), u32(r.id), u32(r.rsc), u32(r.nameRsc), u32(r.security), 0, 0, u32(0), u32(0), u32(0), u32(0), u32(0), u32(0)); }
  contents(num) {
    const r = this.rooms.get(num), who = this.inRoom(num);
    return bytes(134, u32(r.id), u16(who.length + r.creatures.length), ...who.map(p => this.body(p.id, p.nameRsc, 4 | 8, p.x, p.y, p.angle)), ...r.creatures.map(c => this.body(c.id, RAT_RSC, 8, c.x, c.y)));
  }
  who() { const on = Object.values(this.people).filter(p => p.session); return bytes(136, u16(on.length), ...on.map(p => bytes(u32(p.id), u32(p.nameRsc), str(p.character), u32(4)))); }
  stat(num, value, max) { return bytes(num, u32(1), 1, 1, u32(value), u32(0), u32(max), u32(max)); }
  vitals(p) { return bytes(132, 1, 3, this.stat(1, p.hp, 50), this.stat(2, 20, 20), this.stat(3, 120, 200)); }
  enter(p, session) { p.session = session; this.tell(p.room, bytes(217, this.body(p.id, p.nameRsc, 4 | 8, p.x, p.y)), p); session.send(this.who()); session.send(this.player(p)); session.send(this.vitals(p)); for (const o of Object.values(this.people)) if (o.session && o !== p) o.session.send(bytes(137, u32(p.id), u32(p.nameRsc), str(p.character), u32(4))); }
  leave(p) { p.session = null; this.tell(p.room, bytes(218, u32(p.id))); }
  goTo(p, num, col, row) { this.tell(p.room, bytes(218, u32(p.id)), p); Object.assign(p, { room: num, x: col * 64 + 32, y: row * 64 + 32 }); this.tell(num, bytes(217, this.body(p.id, p.nameRsc, 4 | 8, p.x, p.y)), p); this.note('room', p.agent, { room: num }); p.session?.send(this.player(p)); }
  // Every object gets a new number, and an old number can come back on something else.
  save() {
    const all = [...Object.values(this.people), ...[...this.rooms.values()].flatMap(r => [r, ...r.creatures])];
    const online = Object.values(this.people).filter(p => p.session);
    for (const p of online) p.session.send(Buffer.from([21]));
    const ids = all.map(o => o.id); all.forEach((o, i) => { o.id = i ? ids[i - 1] : this.nextId++; });
    this.saves++; this.note('save');
    for (const p of online) { p.session.send(Buffer.from([22])); p.session.send(Buffer.from([228])); }
  }
  hurt(agent, hp) { const p = this.people[agent]; p.hp = hp; p.session?.send(bytes(131, 1, this.stat(1, hp, 50))); }
  accept(sock) {
    const c = { sock, who: null, heard: Date.now(), game: false, stream: null, account: null };
    let buf = Buffer.alloc(0);
    c.send = p => { if (sock.destroyed) return; const o = Buffer.alloc(HEADER + p.length); o.writeUInt16LE(p.length, 0); o.writeUInt16LE(crc16(p), 2); o.writeUInt16LE(p.length, 4); o.writeUInt8(1, 6); p.copy(o, HEADER); sock.write(o); };
    this.sessions.add(c); sock.setNoDelay(true);
    sock.on('error', () => {});
    sock.on('close', () => { this.sessions.delete(c); if (c.who?.session === c) { this.leave(c.who); this.note('logoff', c.who.agent); } });
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= HEADER && buf.length >= HEADER + buf.readUInt16LE(0)) {
        const n = buf.readUInt16LE(0), sec = buf.readUInt16LE(2), p = Buffer.from(buf.subarray(HEADER, HEADER + n)); buf = buf.subarray(HEADER + n);
        c.heard = Date.now();
        if (c.game && c.stream.sec(p) !== sec) { this.note('bad-security', c.who?.agent, { op: p[0] }); return sock.destroy(); }
        this.handle(c, p);
      }
    });
    c.send(Buffer.from([21]));
  }
  menu(c) { c.game = false; c.stream = new Stream(SEEDS); c.send(bytes(22, ...SEEDS.map(u32))); }
  handle(c, p) {
    const op = p[0];
    if (!c.game) {
      if (op === 2) {
        const l = parseLogin(p), who = Object.values(this.people).find(x => x.account === l?.user); if (!who) return c.send(Buffer.from([24]));
        if (who.session) { this.note('BUMP', who.agent); who.session.sock.destroy(); this.leave(who); }
        c.account = who; this.note('login', who.agent); c.send(Buffer.from([23, 0])); this.menu(c);
      } else if (op === 4 && c.account) { c.send(Buffer.from([25])); c.game = true; c.send(bytes(58, u16(1))); }
      return;
    }
    const me = c.who, room = me && this.rooms.get(me.room);
    if (op === 45) return c.send(bytes(139, u16(1), u32(c.account.id), str(c.account.character), 0));
    if (op === 46) { c.who = c.account; return this.enter(c.who, c); }
    if (!me || me.session !== c) return;
    if (op === 54) { this.leave(me); c.who = null; this.note('quit', me.agent); c.send(Buffer.from([149])); return this.menu(c); }
    if (op === 40) return c.send(this.player(me));
    if (op === 41) return p[1] === 1 ? c.send(this.vitals(me)) : p[1] === 2 ? c.send(bytes(132, 2, 7, ...[1, 2, 3, 4, 5, 6, 7].map(n => this.stat(n, 25, 50)))) : c.send(bytes(132, p[1], 0));
    if (op === 42) return c.send(this.contents(me.room));
    if (op === 44) return c.send(this.who());
    if (op === 50) return c.send(bytes(141, u16(0)));
    if (op === 51) return c.send(bytes(144, u16(0)));
    if (op === 117) { c.send(bytes(208, u16(0))); return c.send(bytes(205, u16(0))); }
    if (op === 100 && p.length >= 10) {
      const y = p.readUInt16LE(1), x = p.readUInt16LE(3), speed = p[5];
      this.note('move', me.agent, { x, y });
      if (!speed || (p.readUInt32LE(6) & 0x0fffffff) !== room.id || x < 64 || y < 64 || x >= (room.cols + 1) * 64 || y >= (room.rows + 1) * 64) return;
      Object.assign(me, { x, y }); return this.tell(me.room, bytes(200, u32(me.id), u16(y), u16(x), speed), me);   // never to the mover
    }
    if (op === 101 && p.length >= 7) { me.angle = p.readUInt16LE(5); return this.tell(me.room, bytes(201, u32(me.id), u16(me.angle)), me); }
    if (op === 102) { const d = room.doors.find(d => Math.hypot(d.col - (me.x >> 6), d.row - (me.y >> 6)) <= 2.5); if (d) this.goTo(me, d.to, d.arriveCol, d.arriveRow); return; }
    if (op === 103 && p.length >= 6) {
      const id = p.readUInt32LE(2) & 0x0fffffff, rat = room.creatures.find(o => o.id === id);
      this.note('attack', me.agent, { id, player: Object.values(this.people).some(o => o.id === id) });
      if (rat && Math.hypot(rat.x - me.x, rat.y - me.y) <= 192 && ++rat.hits >= 3) { room.creatures.splice(room.creatures.indexOf(rat), 1); this.tell(me.room, bytes(218, u32(rat.id))); this.note('killed', me.agent, { id }); }
      return;
    }
    if (op === 110) return this.tell(me.room, bytes(206, u32(me.id), u32(me.nameRsc), p[1] ?? 1, p.subarray(2)));
    this.note('other', me.agent, { op });
  }
  close() { clearInterval(this.quiet); for (const c of this.sessions) c.sock.destroy(); this.server.close(); }
}

// ================================================================ a line between two computers
// Everything between "home" and "far" goes through one of these. delay: [min, max] ms each way; now and then
// a stall of two seconds; cut(ms): nothing passes and nothing is closed, as when Wi-Fi goes, and new
// connections hang. `drop()` closes what is open.
export class BadLine {
  constructor({ to, toHost = '127.0.0.1', delay = [0, 0], stall = 0, host = '127.0.0.1' }) { Object.assign(this, { to, toHost, delay, stall, host, until: 0, bytes: { up: 0, down: 0 }, chunks: { up: 0, down: 0 }, pairs: new Set(), opened: 0 }); }
  async listen(port = 0) {
    this.server = net.createServer({ allowHalfOpen: false }, near => {
      this.opened++;
      const far = net.connect(this.to, this.toHost), pair = { near, far }; this.pairs.add(pair);
      for (const s of [near, far]) { s.setNoDelay(true); s.on('error', () => {}); s.on('close', () => this.pairs.delete(pair)); }
      this.pipe(near, far, 'up'); this.pipe(far, near, 'down');
    });
    await new Promise(r => this.server.listen(port, this.host, r)); this.port = this.server.address().port; return this;
  }
  pause() { const [a, b] = this.delay; return Math.max(a + Math.random() * (b - a) + (Math.random() < this.stall ? 2000 : 0), this.until - Date.now()); }
  pipe(from, to, way) {
    const queue = []; let due = 0, timer = null;             // one queue: a stream stays in order, however late
    const go = () => {
      timer = null;
      while (queue.length) {
        const w = Math.max(queue[0].due, this.until) - Date.now();
        if (w > 0) { timer = setTimeout(go, w); return; }
        const { d } = queue.shift(); if (to.destroyed) continue; if (d) to.write(d); else { to.end(); setTimeout(() => to.destroy(), 200); }
      }
    };
    from.on('data', d => { this.bytes[way] += d.length; this.chunks[way]++; due = Math.max(due, Date.now() + this.pause()); queue.push({ d, due }); if (!timer) go(); });
    // Hanging up takes as long as everything else, and comes after what was said before it.
    from.on('close', () => { due = Math.max(due, Date.now() + this.pause()); queue.push({ d: null, due }); if (!timer) go(); });
  }
  cut(ms) { this.until = Date.now() + ms; }
  drop() { for (const { near, far } of this.pairs) { near.destroy(); far.destroy(); } }
  close() { this.drop(); this.server.close(); }
}

// ================================================================ the processes
export class Rig {
  constructor({ agents = ['t1', 't2', 't3'], names = ['Test Rowan', 'Test Sable', 'Test Alder', 'Test Linden'], keep = false, log = () => {}, rooms = undefined, autopilot = { mode: 'idle', policy: {} } } = {}) {
    Object.assign(this, { agents, keep, log, rooms, autopilot, kids: new Set(), brokers: new Set(), lines: [], fleet: 'fixture', closed: false });
    this.tmp = mkdtempSync(join(tmpdir(), 'm59-rig-')); this.tree = join(this.tmp, 'tree'); this.ctx = join(this.tmp, 'home-context');
    this.map = JSON.parse(readFileSync(join(ROOT, 'substrate', 'm59-map.json'), 'utf8'));
    this.who = Object.fromEntries(agents.map((a, i) => [a, { account: `fixture-${a}`, character: names[i] }]));
    this.flagsFile = join(this.ctx, `possession-${this.fleet}.json`); this.tokenFile = join(this.ctx, 'guide', `orders-${this.fleet}.token`);
    this.roster = join(this.tree, 'substrate', 'fleets', `${this.fleet}.json`);
  }
  file(name) { return join(this.tmp, name); }
  // The environment of one process: nothing of this computer's fleet, then exactly what is given.
  env(extra = {}) {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(M59_|MERIDIAN)/i.test(k)) delete env[k];
    return { ...env, M59_CLIENT_CONTEXT_DIR: this.ctx, M59_EVIDENCE_DIR: join(this.tmp, 'evidence'), M59_TRAILS_DIR: join(this.tmp, 'trails'), M59_LEDGER_DIR: join(this.tmp, 'ledger'),
      M59_TELEMETRY: '0', M59_KEEPER_PROFILE: '0', M59_AUTOCLAIM: '0', ...extra };
  }
  // A process of ours. `clock`: milliseconds that computer's clock is ahead of this one's.
  run(args, { name = 'process', env = {}, clock = 0, stdio, cwd = this.tree } = {}) {
    const file = this.file(`${name}.log`), fd = openSync(file, 'a');
    const node = clock ? ['--import', pathToFileURL(this.file('clock.mjs')).href] : [];
    const child = spawn(process.execPath, [...node, ...args.map(String)], { cwd, windowsHide: true, stdio: stdio ?? ['ignore', fd, fd], env: this.env({ ...env, ...(clock ? { RIG_CLOCK_MS: String(clock) } : {}) }) });
    closeSync(fd); child.logFile = file; child.text = () => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
    child.done = new Promise(r => child.once('exit', r)); this.kids.add(child); child.once('exit', () => this.kids.delete(child));
    return child;
  }
  tool(name, ...args) { return [join(this.tree, 'tools', name), ...args]; }

  // `tools`: another version's tools folder to start with; install() then puts a version in place, as a deployment does.
  async start({ flags = null, desk = true, tools = null, brokerEnv = {} } = {}) {
    for (const d of [this.ctx, join(this.ctx, 'native')]) mkdirSync(d, { recursive: true });
    writeFileSync(this.file('clock.mjs'), 'const by=Number(process.env.RIG_CLOCK_MS),D=Date;globalThis.Date=class extends D{constructor(...a){a.length?super(...a):super(D.now()+by);}static now(){return D.now()+by;}};\n');
    const skip = /runtime-account-leases|[\\/]fleets($|[\\/])|fleet-|keeper-|recordings|client-context|\.lock$/;
    this.install(tools ?? join(ROOT, 'tools'));
    cpSync(join(ROOT, 'substrate'), join(this.tree, 'substrate'), { recursive: true, filter: f => !skip.test(f.slice(ROOT.length)) });
    cpSync(join(ROOT, 'compendium'), join(this.tree, 'compendium'), { recursive: true });
    for (const f of ['package.json', 'CLAUDE.md']) if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(this.tree, f));
    this.game = await new FakeGame({ people: this.who, map: this.map, rooms: this.rooms }).listen();
    mkdirSync(join(this.roster, '..'), { recursive: true });
    writeFileSync(this.roster, JSON.stringify(Object.fromEntries(this.agents.map(a => [a, { credentials: { ...this.who[a], password: 'pw-fixture', host: '127.0.0.1', port: this.game.port }, autopilot: this.autopilot }]))));
    this.band = await freeBand(); this.port = await freePort(); this.dash = await freePort();
    this.proxy = await this.startProxy('proxy');
    if (flags) this.flags(flags);
    this.desk = desk;
    await this.startBroker(brokerEnv);
    return this;
  }
  install(tools) { cpSync(tools, join(this.tree, 'tools'), { recursive: true, force: true, filter: f => !/node_modules/.test(f) }); }
  // The plan proxy, or a second one with its own ports and its own advert folder.
  async startProxy(name, ports = null) {
    ports ??= { listen: await freePort(), gate: await freePort(), attach: await freePort() };
    const child = this.run(this.tool('m59-proxy.mjs', '--listen', ports.listen, '--bind', '127.0.0.1', '--server', `127.0.0.1:${this.game.port}`, '--observe', '--gate-control', ports.gate, '--attach', ports.attach, '--fleet-state', this.roster),
      { name, env: { M59_STATE_FILE: this.roster, M59_EVIDENCE_DIR: join(this.tmp, name === 'proxy' ? 'evidence' : `${name}-evidence`) } });
    await until(() => fetch(`http://127.0.0.1:${ports.gate}/status`).then(r => r.ok, () => false), 20_000, `${name} answering`);
    return { ...ports, child };
  }
  async startBroker(extra = {}) {
    const child = this.run([...this.tool('m59-broker.mjs', '--http', this.port, '--dashboard', this.dash, '--fleet', this.fleet)], { name: 'broker', env: {
      M59_KEEPER_PORT_BASE: this.band, M59_HOST: '127.0.0.1', M59_PORT: this.game.port, M59_BIND: '127.0.0.1', M59_DASHBOARD_BIND: '127.0.0.1', M59_KEEPER_CONCURRENCY: 3, M59_ABILITY_SWEEP_MS: 0,
      M59_BROKER_PORT: this.port, M59_PLAN_BROKER_PORT: this.port, M59_WAR_SENTINEL: 0, M59_SIGHTINGS: 0, M59_WORLDBOOK: 0, ...(this.desk ? {} : { M59_NO_PLAN_DESK: 1 }), ...extra } });
    this.brokers.add(child.pid);
    await until(async () => { if (child.exitCode !== null) throw Error(`the broker stopped: ${child.text().slice(-1500)}`); return this.health().catch(() => null); }, 120_000, 'a broker');
    return child;
  }
  // The same handover the operator's page asks for. Returns its answer.
// The reply can be lost with the broker that owed it; then the new pid is the answer, and `lost` says so.
  async handover() {
    const was = (await this.health()).pid; let r;
    try { r = await fetch(`http://127.0.0.1:${this.dash}/control/handoff`, { method: 'POST' }).then(r => r.json()); }
    catch (e) { r = { ok: await until(async () => { const h = await this.health().catch(() => null); return h && h.pid !== was; }, 60_000, 'another broker').then(() => true, () => false), lost: String(e.cause?.code ?? e.cause ?? e.message) }; this.log(`handover: no reply (${r.lost})`); }
    const pid = await until(() => this.health().then(h => h.pid, () => null), 20_000, 'the broker'); this.brokers.add(pid); return { ...r, pid };
  }
  async get(path) { const r = await fetch(`http://127.0.0.1:${this.port}${path}`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(20_000) }); return { status: r.status, body: await r.json() }; }
  async health() { return (await this.get('/health')).body; }
  async read(...agents) { const r = await this.get('/rts/v1/read' + (agents.length ? `?agents=${agents}` : '')); if (r.status !== 200) throw Error(JSON.stringify(r.body)); return r.body; }
  async mcp(name, args) {
    const r = await fetch(`http://127.0.0.1:${this.port}/`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const text = (await r.json()).result.content[0].text; try { return JSON.parse(text); } catch { return { error: text }; }
  }
  flags(v) { this.write(this.flagsFile, typeof v === 'string' ? v : JSON.stringify(v)); }
  write(file, text) { writeFileSync(file + '.new', text); for (let i = 0; ; i++) try { return renameSync(file + '.new', file); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4); } }
  live(row) { return row?.observation?.contents.quality === 'live'; }

  // A PERSON AT A DEBUG CLIENT. `port`: where the client logs in (the plan proxy unless told otherwise).
  // `claim`: the launcher's own claim, as the fleet terminal's L makes it at home.
  async person(agent, { port = this.proxy.listen, ctx = this.ctx, account = this.who[agent].account, server = `127.0.0.1:${this.game.port}`, claim = true, clock = 0, guide = true, name = agent, enter = true } = {}) {
    const child = this.run([join(ROOT, 'tools', 'm59-possession-rig-person.mjs'), JSON.stringify({ port, ctx, account, character: this.who[agent].character, server, guide })], { name: `person-${name}`, clock, stdio: ['pipe', 'pipe', 'pipe'] });
    const p = { agent, child, pid: child.pid, events: [], state: {}, say: o => { if (child.stdin.writable) child.stdin.write(JSON.stringify(o) + '\n'); } };
    let text = ''; child.stdin.on('error', () => {});
    child.stdout.on('data', d => { text += d; for (let i; (i = text.indexOf('\n')) >= 0; text = text.slice(i + 1)) { let e; try { e = JSON.parse(text.slice(0, i)); } catch { continue; } if (e.what === 'state') p.state = e; else p.events.push({ ...e, t: Date.now() }); } });
    let err = ''; child.stderr.on('data', d => { err = (err + d).slice(-3000); });
    await until(() => p.events.find(e => e.what === 'ready'), 30_000, 'the client program');
    p.enter = async () => {
      if (claim) { const r = await this.mcp('pilot', { action: 'claim', agent, pid: child.pid }); if (r.error) throw Error(r.error); }
      p.enteredAt = Date.now(); p.say({ cmd: 'login' });
      await until(() => { if (child.exitCode !== null) throw Error(`the person's client stopped: ${err}`); return p.events.find(e => e.what === 'in-game'); }, 20_000, `${agent}'s client in the game: ${err}`);
    };
    if (enter) await p.enter();
    p.leave = async () => { p.say({ cmd: 'quit' }); await Promise.race([child.done, sleep(3000)]); if (child.exitCode === null) child.kill(); await child.done; };
    return p;
  }

  // Every frame of one character, as C&C polls it.
  sample(agent, every = 100) {
    const frames = []; let on = true, cut = 0;
    const loop = (async () => { while (on) {
      const t = Date.now();
      try { const v = await this.read(agent).catch(e => { if (e.message !== 'fetch failed') throw e; cut++; return this.read(agent); }); frames.push({ t, took: Date.now() - t, row: v.looks[agent], holder: v.control[agent].holder, pid: v.health.pid }); }
      catch (e) { frames.push({ t, took: Date.now() - t, row: { error: `read: ${e.message}` } }); }
      await sleep(every);
    } })();
    return { frames, get cut() { return cut; }, stop: async () => { on = false; await loop; return frames; } };
  }

  async close() {
    if (this.closed) return []; this.closed = true;
    const left = [];
    await fetch(`http://127.0.0.1:${this.dash}/control/quiesce`, { method: 'POST' }).catch(() => {});
    const keepers = new Set();
    for (let i = 0; i < 30; i++) await fetch(`http://127.0.0.1:${this.band + i}/live`, { signal: AbortSignal.timeout(300) }).then(r => r.json()).then(v => { if (this.agents.includes(v.agent)) keepers.add([v.pid, this.band + i]); }).catch(() => {});
    for (const pid of this.brokers) { for (let i = 0; i < 300 && alive(pid); i++) await sleep(100); if (alive(pid)) { left.push(`broker ${pid}`); try { process.kill(pid); } catch {} } }
    for (const [pid, port] of keepers) { for (let i = 0; i < 50 && alive(pid); i++) await sleep(100); if (alive(pid)) { left.push(`keeper ${pid}`); await fetch(`http://127.0.0.1:${port}/stop`, { method: 'POST' }).catch(() => {}); } }
    for (const k of [...this.kids]) { k.kill(); await Promise.race([k.done, sleep(3000)]); }
    for (const l of this.lines) l.close();
    this.game?.close();
    await sleep(300);
    if (!this.keep) try { rmSync(this.tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }); } catch { left.push(`folder ${this.tmp}`); }
    return left;
  }
}
