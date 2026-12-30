#!/usr/bin/env node
// THE SEAT DOOR: a game on this computer sits in the seat of a bot it leads, and gives it back.
//
//   node tools/m59-seat-door.mjs serve --fleet <name>        (m59-service.mjs starts and stops it: --seats)
//
//   game -> its bridge ==login with a ticket==> the door -> the door's own proxy -> the game server
//
// It is the friend gate (m59-gate-friend.mjs) on loopback, with a ticket in place of a key. The game logs in with
// the bot's agent id as the name and a ticket as the password. The door puts the real login in; no password ever
// leaves the harness. Claiming, the packet guard and giving back are the gate's, unchanged. docs/m59-seat-door.md.
//
// A TICKET is 128 random bits, good for 15 s, for one login, one bot and one commander lease. The door keeps only
// the digest that the login packet carries. It is never written to a file, a log or a command line.
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GateSession, Refused, checkProxy, pilotRow } from './m59-gate-friend.mjs';
import { callerHeaders } from './m59-caller.mjs';
import { resolveFleet } from './m59-fleetpath.mjs';
import { fleetIdentity } from './m59-rts-command.mjs';
import { movementMapFile } from './m59-map-path.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = join(HERE, '..');
export const TICKET_MS = 15_000, SEAT_MS = 2 * 60 * 60_000, WARN_MS = 5 * 60_000, KEEP_MS = 10 * 60_000, ENTER_MS = 20_000, DEAD_MS = 3000;
const AGENT = /^[A-Za-z0-9_-]{1,50}$/, UNDERWORLD = 1;
const wait = ms => new Promise(r => setTimeout(r, ms));
const coded = (status, code, message) => Object.assign(new Error(message), { status, code });
const loopback = a => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** The digest a login packet carries for this password: MD5, and blakserv's 0x00 -> 0x01. */
export function loginDigest(text) {
  const d = crypto.createHash('md5').update(Buffer.from(text, 'latin1')).digest();
  for (let i = 0; i < d.length; i++) if (d[i] === 0) d[i] = 1;
  return d.toString('hex');
}
/** Where a fleet's door says how to reach it. It holds the key of the door's own control port, never a ticket. */
export const seatFile = (fleet, root = REPO) => join(root, 'substrate', 'client-context', `seat-door-${fleet || 'default'}.json`);

/** Only this computer itself. Unlike the friend gate, not even Tailscale. */
export function seatAddress(text) {
  const m = /^(?:(\d{1,3}(?:\.\d{1,3}){3}|localhost|\[::1\]):)?(\d{1,5})$/.exec(String(text)), host = m?.[1] === 'localhost' ? '127.0.0.1' : m?.[1] ?? '127.0.0.1', port = Number(m?.[2]);
  if (!m || host !== '127.0.0.1' && host !== '[::1]' || port > 65535) throw new Error(`the seat door listens on 127.0.0.1 and nowhere else, not on "${text}"`);
  return { host: host === '[::1]' ? '::1' : host, port };
}

// Why a seat ended, in words for the player. The first that fits; what the door logs is longer.
const ENDS = [
  [/^the seat was given back/, 'left', 'you gave them back'], [/^the time is up/, 'time-up', 'your time in this body is up'], [/^they died/, 'died', 'they died'],
  [/^somebody at home took/, 'taken', 'somebody else took them over'], [/^nothing heard/, 'silent', 'your game stopped answering'], [/^the far side hung up/, 'left', 'the connection was closed'],
  [/^refused: /, 'refused', 'the harness does not allow that in a borrowed body'], [/saving their life/, 'survival', 'they are saving their life just now'], [/lead/, 'not-yours', 'you do not lead them any more'],
  [/already (held|being played)|got there first/, 'busy', 'somebody else is playing them'], [/^the ticket was not used/, 'not-used', 'nobody came in time'], [/took too long/, 'too-slow', 'it took too long to get in'],
  [/keeper does not answer|not in the game/, 'busy', 'they cannot be taken over just now'], [/^the door is closing/, 'door-closed', 'the harness closed the door'],
];
export const endOf = why => { const e = ENDS.find(([re]) => re.test(why)); return e ? { code: e[1], why: e[2] } : { code: 'ended', why: 'the harness ended it' }; };

export class SeatDoor {
  #seats = new Map(); #timer = null; #server = null;
  // broker(name, args, ms): one tool of the broker. binding(): { fleet, server_host, server_port }. deadRoom: the Underworld's resource.
  constructor({ stateFile, contextDir, proxy, broker, cancelOrder = async () => {}, entry, binding, deadRoom = null, log = () => {}, now = Date.now, seatMs = SEAT_MS, ticketMs = TICKET_MS, warnMs = WARN_MS }) {
    Object.assign(this, { binding, deadRoom, log, now, seatMs, ticketMs, warnMs, port: null });
    this.gate = { stateFile, contextDir, proxy, broker, cancelOrder, entry, log, sessions: new Set(), lines: new Set(), claimWith: { unless_survival: true },
      policyFor: key => this.#policy(key), admit: (s, p, payload) => this.#admit(s, p, payload), ready: s => this.#leads(this.#seats.get(s.key)), closed: (s, why) => this.#closed(s, why) };
  }

  // ---------------------------------------------------------------- the lead behind a ticket
  async #leads(seat) {
    const { agent, character, lease, pid } = seat;
    let r; try { r = await this.gate.broker('commander_lease', { action: 'status', ...this.binding(), broker_pid: pid, lease_token: lease }, 5000); }
    catch { throw coded(503, 'no-link', 'no word from the harness'); }
    const row = r?.state === 'active' && Array.isArray(r.agents) ? r.agents.find(a => a.agent === agent && a.character === character && a.granted !== false) : null;
    if (!row) throw coded(409, 'not-yours', 'you do not lead them any more');
  }

  // THE TAKEOVER ENDS THE LEAD NOW. The broker ends it at the next heartbeat after a person took the bot; without one the
  // lease lapses by itself up to thirty seconds later, and a player who is back by then is refused by his own old lead.
  async #endLead(seat) {
    const args = { ...this.binding(), broker_pid: seat.pid, lease_token: seat.lease };
    for (let i = 0; i < 5 && seat.lease; i++) {
      const r = await this.gate.broker('commander_lease', { action: 'status', ...args }, 5000).catch(() => null), row = r?.agents?.find(a => a.agent === seat.agent && a.granted !== false);
      if (r && (r.error || r.state !== 'active' || !row)) return void (seat.lease = null);
      if (r) await this.gate.broker('commander_lease', { action: 'heartbeat', ...args, agents: r.agents.filter(a => a.granted !== false).map(a => ({ agent: a.agent, character: a.character })) }, 5000).catch(() => {});
      await wait(300);
    }
  }

  /** A ticket for one bot this lease leads. The caller proves the lead with the lease's own token. */
  async lend({ agent, broker_pid: pid, lease_token: lease }) {
    if (!AGENT.test(agent ?? '') || !Number.isInteger(pid) || typeof lease !== 'string' || lease.length < 16 || lease.length > 200) throw coded(400, 'bad-request', 'name one bot, the broker and the lease that leads it');
    const hit = this.gate.entry(agent);
    if (hit?.agent !== agent || !hit.creds?.character) throw coded(404, 'unknown', 'there is no such bot');
    const seat = { id: crypto.randomUUID(), agent, character: hit.creds.character, lease, pid, state: 'offered', at: this.now(), session: null, digest: null, tried: false, expires: 0, inAt: null, endsAt: null, endedAt: null, end: null, room: null };
    await this.#leads(seat);
    const held = pilotRow(await this.gate.broker('pilot', { action: 'status' }, 5000), agent);
    if (held || [...this.#seats.values()].some(s => s.agent === agent && s.session)) throw coded(409, 'busy', 'somebody is playing them');
    // Not where the bot is taken, only the early word: the claim itself asks again.
    const ticket = crypto.randomBytes(16).toString('hex');
    for (const s of this.#seats.values()) if (s.agent === agent && s.state === 'offered') this.#end(s, 'the ticket was not used: another was asked for');
    Object.assign(seat, { digest: loginDigest(ticket), expires: this.now() + this.ticketMs });
    this.#seats.set(seat.id, seat);
    this.log(`${agent}: a ticket was given out`);
    return { seat_id: seat.id, agent, character: seat.character, host: '127.0.0.1', port: this.port, name: agent, ticket, expires_in_ms: this.ticketMs, enter_within_ms: ENTER_MS };
  }

  // ---------------------------------------------------------------- the login
  #admit(session, login, payload) {
    const digest = payload.subarray(-16).toString('hex'), now = this.now();
    const seat = [...this.#seats.values()].find(s => s.digest !== null && s.digest === digest);
    if (!seat) throw new Refused('no such ticket');
    // One use, whatever comes of it.
    seat.digest = null; seat.tried = true;
    if (now > seat.expires) { this.#end(seat, 'the ticket was not used in time'); throw new Refused('the ticket is too old'); }
    if (login.user !== seat.agent) { this.#end(seat, 'refused: the ticket is for somebody else'); throw new Refused('the ticket is for somebody else'); }
    Object.assign(seat, { state: 'entering', session, at: now }); session.key = seat.id; session.name = `seat ${seat.id.slice(0, 8)}`;
  }
  // The gate asks this after every wait. A seat that ended may go no further.
  #policy(key) {
    const s = this.#seats.get(key), ok = !!s && ['entering', 'in'].includes(s.state);
    return { ok, name: 'seat', role: 'friend', why: ok ? null : 'the seat has ended', services: ok ? ['login', 'orders'] : [], agents: ok ? [s.agent] : [], speech: false };
  }

  // ---------------------------------------------------------------- the end
  #end(seat, why) { if (seat.state === 'ended') return; Object.assign(seat, { state: 'ended', digest: null, lease: null, session: null, endedAt: this.now(), end: seat.end ?? endOf(why) }); }
  #closed(session, why) { const seat = this.#seats.get(session.key); if (seat?.session === session) { this.#end(seat, why); this.log(`${seat.agent}: the seat is free`); } }
  async #close(seat, why) {
    if (seat.state === 'ended') return;
    if (!seat.session) return this.#end(seat, why);
    if (seat.state !== 'returning') Object.assign(seat, { state: 'returning', end: endOf(why) });
    await seat.session.close(why);
  }
  /** Give the bot back. Answers at once; `state` says when the seat is free. */
  giveBack(id) { const s = this.#find(id); this.#close(s, 'the seat was given back').catch(() => {}); return this.view(id); }

  #find(id) { const s = typeof id === 'string' ? this.#seats.get(id) : null; if (!s) throw coded(404, 'unknown', 'there is no such seat'); return s; }
  view(id) {
    const s = this.#find(id), now = this.now(), left = s.state === 'in' ? Math.max(0, s.endsAt - now) : null;
    return { seat_id: s.id, agent: s.agent, character: s.character, state: s.state, in_ms: s.inAt === null ? null : (s.endedAt ?? now) - s.inAt, left_ms: left, warn: left !== null && left <= this.warnMs, code: s.end?.code ?? null, why: s.end?.why ?? null };
  }

  tick(now = this.now()) {
    for (const s of this.#seats.values()) {
      if (s.state === 'offered' && now > s.expires) this.#end(s, 'the ticket was not used in time');
      if (s.state === 'ended') { if (now - s.endedAt > KEEP_MS) this.#seats.delete(s.id); continue; }
      const x = s.session; if (!x) continue;
      if (x.closing) { s.state = 'returning'; continue; }
      const room = x.view.player?.room_resource ?? null;
      if (s.state === 'entering' && x.state === 'open' && room !== null) Object.assign(s, { state: 'in', inAt: now, endsAt: now + this.seatMs, room }), this.#endLead(s).catch(() => {});
      if (s.state === 'entering' && now - s.at > ENTER_MS) { this.#close(s, 'it took too long to get in').catch(() => {}); continue; }
      if (s.state === 'in') {
        // Dying takes a body to the Underworld. The keeper's own way back from there is better than any player's.
        if (this.deadRoom !== null && room === this.deadRoom && s.room !== this.deadRoom && !s.diedAt) s.diedAt = now;
        s.room = room;
        if (s.diedAt && now - s.diedAt >= DEAD_MS) { this.#close(s, 'they died').catch(() => {}); continue; }
        if (now >= s.endsAt) { this.#close(s, 'the time is up').catch(() => {}); continue; }
      }
      x.tick(now).catch(e => this.log('tick:', e.message));
    }
  }

  // ---------------------------------------------------------------- the port the game logs in at
  accept(sock) {
    const from = `${sock.remoteAddress}:${sock.remotePort}`;
    sock.on('error', () => {});
    if (!loopback(sock.remoteAddress)) { this.log(from, 'refused: not from this computer'); return void sock.destroy(); }
    // Nobody waits here without a ticket that is still good, and never more than a few at a time.
    if (![...this.#seats.values()].some(s => s.digest !== null) || [...this.gate.sessions].filter(s => !s.agent).length >= 4) { this.log(from, 'refused: nobody is expected'); return void sock.destroy(); }
    sock.setNoDelay(true);
    const s = new GateSession(this.gate, { key: `door:${crypto.randomUUID()}`, name: 'nobody yet', from, sock, send: b => { if (!sock.destroyed) sock.write(b); } });
    sock.on('data', d => s.fromFar(d));
    s.ask();
  }
  async listen({ host = '127.0.0.1', port = 0 } = {}) {
    if (!loopback(host)) throw new Error('the seat door listens on 127.0.0.1 and nowhere else');
    this.#server = net.createServer(s => this.accept(s));
    await new Promise((yes, no) => { this.#server.once('error', no); this.#server.listen(port, host, yes); });
    this.port = this.#server.address().port;
    this.#timer = setInterval(() => this.tick(), 500);
    return this.port;
  }
  async close(why = 'the door is closing') {
    clearInterval(this.#timer); this.#server?.close();
    await Promise.race([Promise.all([...this.#seats.values()].map(s => this.#close(s, why))), wait(8000)]);
    for (const s of this.gate.sessions) s.sock.destroy();
  }
  get status() { const all = [...this.#seats.values()]; return { offered: all.filter(s => s.state === 'offered').length, seated: all.filter(s => s.session).map(s => s.agent) }; }
}

// ---------------------------------------------------------------- the door's control port
// For the gateway and the plan desk. Loopback, no browser, and the key in seatFile().
export function controlServer(door, token, leave = () => {}) {
  const want = Buffer.from(`Bearer ${token}`), calls = { lend: b => door.lend(b), state: b => door.view(b.seat_id), return: b => door.giveBack(b.seat_id), status: () => ({ ok: true, pid: process.pid, port: door.port, ...door.status }),
    // Windows has no signal that can be answered, so the service asks here.
    leave: () => { setTimeout(leave, 50); return { ok: true }; } };
  return http.createServer(async (req, res) => {
    const say = (status, v) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };
    try {
      const got = Buffer.from(String(req.headers.authorization ?? '')), call = Object.hasOwn(calls, req.url.slice(1)) ? calls[req.url.slice(1)] : null;
      if (!loopback(req.socket.remoteAddress) || req.headers.origin || !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '')) throw coded(403, 'forbidden', 'only for this computer');
      if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw coded(401, 'forbidden', 'the key of the seat door is required');
      if (req.method !== 'POST' || !call) throw coded(404, 'unknown', 'no such call');
      let text = ''; for await (const c of req) { text += c; if (text.length > 4096) throw coded(413, 'bad-request', 'too long'); }
      let body; try { body = JSON.parse(text || '{}'); } catch { throw coded(400, 'bad-request', 'not JSON'); }
      say(200, await call(body ?? {}));
    } catch (e) { if (!e.code) door.log('control:', e.message); say(e.status ?? 503, { error: e.status ? e.message : 'the harness could not do that', code: e.status ? e.code : 'failed' }); }
  });
}

/** The other side of that port. `root`: the harness the broker runs from. Throws what the door said. */
export function seatClient({ fleet, root = REPO, file = seatFile(fleet, root), fetchImpl = fetch } = {}) {
  const read = () => { try { const v = JSON.parse(readFileSync(file, 'utf8')); return Number.isInteger(v.control) && typeof v.token === 'string' && alive(v.pid) ? v : null; } catch { return null; } };
  async function call(name, body = {}, ms = 12_000) {
    const v = read(); if (!v) throw coded(409, 'off', 'taking over a bot is switched off');
    let r; try { r = await fetchImpl(`http://127.0.0.1:${v.control}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${v.token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }); }
    catch { throw coded(503, 'no-link', 'the seat door does not answer'); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw coded(r.status === 401 ? 503 : r.status, j?.code ?? 'failed', j?.error ?? 'the harness could not do that');
    return j;
  }
  return { on: async () => { if (!read()) return false; try { return (await call('status', {}, 500)).ok === true; } catch { return false; } }, port: () => read()?.port ?? null,
    leave: () => call('leave', {}, 3000), pid: () => read()?.pid ?? null, lend: b => call('lend', b), state: seat_id => call('state', { seat_id }, 3000), giveBack: seat_id => call('return', { seat_id }, 3000) };
}

// ---------------------------------------------------------------- the process
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

async function serve(argv) {
  const flag = n => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  const at = seatAddress(flag('--listen') ?? '0');
  const { stateFile, fleet: name, label: fleet } = resolveFleet(argv), roster = resolve(stateFile);
  const brokerPort = Number(flag('--http') ?? 8901), brokerUrl = `http://127.0.0.1:${brokerPort}/`;
  const log = (...a) => console.error(new Date().toISOString(), ...a);
  const read = () => { let j; try { j = JSON.parse(readFileSync(roster, 'utf8')); } catch { throw new Error('the roster cannot be read'); } return j; };
  const first = Object.values(read()).find(e => e?.credentials)?.credentials ?? {}, server = { host: first.host || '127.0.0.1', port: Number(first.port || 5959) };
  const broker = async (tool, args, ms = 15_000) => {
    const r = await fetch(brokerUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...callerHeaders('m59-seat-door') }, signal: AbortSignal.timeout(ms),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) });
    const j = await r.json(), text = j?.result?.content?.[0]?.text;
    if (j?.error || j?.result?.isError) return { error: j.error?.message ?? text ?? 'the broker refused' };
    try { return JSON.parse(text); } catch { return { error: 'the broker gave an unreadable answer' }; }
  };
  const cancelOrder = async agent => {
    const signal = AbortSignal.timeout(1000), file = (await (await fetch(brokerUrl + 'health', { signal })).json())?.person_orders?.token_file;
    if (file) await fetch(brokerUrl + 'orders/v1/cancel', { method: 'POST', signal, body: JSON.stringify({ agent }), headers: { 'content-type': 'application/json', ...callerHeaders('m59-seat-door'), authorization: `Bearer ${readFileSync(file, 'utf8').trim()}` } });
  };
  let deadRoom = null; try { deadRoom = JSON.parse(readFileSync(movementMapFile(), 'utf8')).rooms?.[UNDERWORLD]?.roomRsc ?? null; } catch { log('no map: a bot that dies is not given back by itself'); }

  // ITS OWN PROXY, with its own ports and its own advert folder, or the fleet terminal would send the owner's
  // client through it. It ends with this process, however that ends: its input closes.
  const proxy = { listen: await freePort(), gate: await freePort(), attach: await freePort() }, evidence = join(REPO, 'substrate', 'client-context', 'seat-proxy', fleet);
  mkdirSync(evidence, { recursive: true });
  const leash = 'data:text/javascript,' + encodeURIComponent('process.stdin.resume().on("end",()=>process.exit()).on("error",()=>process.exit())');
  let child = null, leaving = false, starts = 0;
  const startProxy = () => {
    const out = openSync(join(evidence, 'proxy.log'), 'w', 0o600);
    child = spawn(process.execPath, ['--import', leash, join(HERE, 'm59-proxy.mjs'), '--listen', String(proxy.listen), '--bind', '127.0.0.1', '--server', `${server.host}:${server.port}`, '--observe',
      '--gate-control', String(proxy.gate), '--attach', String(proxy.attach), '--fleet-state', roster, '--fleet', name || '-'], { cwd: REPO, stdio: ['pipe', out, out], windowsHide: true, env: { ...process.env, M59_EVIDENCE_DIR: evidence, M59_STATE_FILE: roster } });
    child.stdin.on('error', () => {});
    child.on('exit', () => { if (leaving) return; log('the proxy ended; starting it again'); setTimeout(startProxy, Math.min(30_000, 1000 * 2 ** starts++)); });
  };
  startProxy();

  const door = new SeatDoor({ stateFile: roster, contextDir: resolve(process.env.M59_CLIENT_CONTEXT_DIR ?? join(REPO, 'substrate', 'client-context')), proxy, broker, cancelOrder, deadRoom, log,
    entry: agent => { const c = read()[agent]?.credentials; return c ? { agent, creds: c } : null; }, binding: () => ({ fleet: fleetIdentity(name), server_host: server.host, server_port: server.port }) });
  for (let i = 0; ; i++) { try { await checkProxy(proxy, server); starts = 0; break; } catch (e) { if (i > 100) throw e; await wait(200); } }
  await door.listen(at);
  const file = seatFile(name);
  const leave = async () => {
    if (leaving) return; leaving = true;
    try { if (JSON.parse(readFileSync(file, 'utf8')).pid === process.pid) unlinkSync(file); } catch {}
    control.close(); await door.close(); child?.kill(); process.exit(0);
  };
  const token = crypto.randomBytes(24).toString('hex'), control = controlServer(door, token, leave);
  await new Promise((yes, no) => { control.once('error', no); control.listen(0, '127.0.0.1', yes); });
  writeFileSync(file + '.tmp', JSON.stringify({ pid: process.pid, at: Date.now(), fleet, port: door.port, control: control.address().port, token }), { mode: 0o600 }); renameSync(file + '.tmp', file);
  log(`seat door for fleet ${fleet} on 127.0.0.1:${door.port}`);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, leave);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd !== 'serve') { console.error('usage: m59-seat-door.mjs serve --fleet <name> [--http <broker port>] [--listen 127.0.0.1:<port>]'); process.exit(2); }
  serve(rest).catch(e => { console.error(e.message); process.exit(1); });
}
