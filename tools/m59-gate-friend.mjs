// THE FRIEND GATE'S RULES: who may do what, what may pass, and what a lent character is held by.
// m59-gate.mjs is the door (keys, the sealed line, the command line). This is what stands behind it.
// How to use it and what a lent character means: docs/m59-friend-play.md.
//
//   far client -> m59-gate connector ==sealed==> gate -> second proxy -> game server
//
// The gate makes a player on another computer look exactly like a local one: a small stand-in process
// here holds the pilot claim, the broker's keeper watches through the proxy, and the order files are
// named after the stand-in. So nothing in the broker or in C&C knows that anybody is far away.
import net from 'node:net';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { join, extname } from 'node:path';
import { OpcodeToken } from './m59-proxy-token.mjs';
import { parsePlayer } from './m59-parse.mjs';
import { exchangeGuide, forgetGuide } from './m59-guide-relay.mjs';

export const ALL_SERVICES = Object.freeze(['broker', 'dashboard', 'fleet', 'login', 'orders']);
const ROLE_SERVICES = { friend: ['login', 'orders'], operator: ALL_SERVICES };
export const KEY_DAYS = 30;
const DAY = 86_400_000, HEADER = 7, MAX_CLIENT_MESSAGE = 6000;     // LEN_MAX_CLIENT_MSG, blakserv.h
const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- who may do what
// Everything not written down is refused: an entry with neither a role nor services may use nothing.
export function peerPolicy(peer, now = Date.now()) {
  const none = why => ({ ok: false, why, name: String(peer?.name ?? '?'), role: null, services: [], agents: [], speech: false });
  if (!peer || typeof peer !== 'object') return none('not an entry');
  const role = peer.role ?? null;
  if (role !== null && !Object.hasOwn(ROLE_SERVICES, role)) return none(`unknown role ${JSON.stringify(role)}`);
  if (peer.services !== undefined && !Array.isArray(peer.services)) return none('services is not a list');
  if (role === null && !peer.services) return none('the entry has no role and no services');
  const listed = (peer.services ?? ROLE_SERVICES[role]).filter(s => ALL_SERVICES.includes(s));
  // A friend's role is the limit, whatever the services say.
  const services = role === 'friend' ? ROLE_SERVICES.friend : listed;
  const agents = peer.agents ?? [];
  if (agents !== '*' && !(Array.isArray(agents) && agents.every(a => typeof a === 'string' && a))) return none('agents is not a list');
  if (role === 'friend' && (agents === '*' || agents.includes('*'))) return none('a friend needs named characters, not "*"');
  // Keys made for a role run out. Older entries, with services only, keep what they were given.
  const expires = peer.expires !== undefined ? Date.parse(peer.expires) : role ? Date.parse(peer.added) + KEY_DAYS * DAY : Infinity;
  if (!(expires > now)) return none(Number.isNaN(expires) ? 'the entry has no usable end date' : 'the key has expired');
  return { ok: true, why: null, name: String(peer.name ?? '?'), role, services, agents, expires, speech: role === 'operator' };
}
export const mayUse = (policy, service) => policy.ok && policy.services.includes(service);
export const mayPlay = (policy, agent) => mayUse(policy, 'login') && (policy.agents === '*' || policy.agents.includes(agent));

// A file that can not be read admits nobody. That is not the same as an empty one, so it says why.
export function readPeers(file) {
  if (!existsSync(file)) return { peers: [], why: null };
  try {
    const peers = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(peers)) throw new Error('it is not a list');
    return { peers, why: null };
  } catch (e) { return { peers: [], why: `${file} is unusable (${e.message}): NOBODY is admitted` }; }
}
export function findPeer({ peers }, key) {
  const mine = peers.filter(p => p?.key === key);
  return mine.length === 1 ? mine[0] : null;       // one key, two entries: nobody can say which holds
}
export function writePeers(file, peers) {
  writeFileSync(file + '.tmp', JSON.stringify(peers, null, 2) + '\n');
  renameSync(file + '.tmp', file);
}

// ---------------------------------------------------------------- where the gate may listen
export function listenAddress(text, fallbackPort) {
  const m = /^(?:\[([^\]]+)\]|([^:]*)):(\d+)$/.exec(text) ?? /^()()(\d+)$/.exec(text);
  const host = m ? (m[1] || m[2] || '127.0.0.1') : text, port = m ? Number(m[3]) : fallbackPort;
  const v4 = net.isIPv4(host) ? host.split('.').map(Number) : null;
  const fine = v4 ? v4[0] === 127 || (v4[0] === 100 && v4[1] >= 64 && v4[1] < 128)
    : net.isIPv6(host) && (host === '::1' || /^fd7a:115c:a1e0:/i.test(host));
  if (!fine) throw new Error(`the gate listens on this computer or on its Tailscale address (100.64-127.x.x), not on "${host}"`);
  if (!(port > 0 && port < 65536)) throw new Error(`"${text}" has no usable port`);
  return { host, port };
}

// ---------------------------------------------------------------- the login packet
const AP_LOGIN = 2;
export const LOGIN_NAME_AT = 39;         // blakserv/synched.c reads the name at this fixed place
const mdpass = pw => {                   // as m59-client.mjs, 0x00 -> 0x01 included
  const d = crypto.createHash('md5').update(Buffer.from(pw, 'latin1')).digest();
  for (let i = 0; i < d.length; i++) if (d[i] === 0) d[i] = 1;
  return d;
};
const pbuf = b => { const o = Buffer.alloc(2 + b.length); o.writeUInt16LE(b.length); b.copy(o, 2); return o; };

// It ENDS with name and digest, so walk back from the digest to the one length that spans the gap.
export function parseLogin(payload) {
  if (payload[0] !== AP_LOGIN || payload.length < 1 + 2 + 2 + 18) return null;
  const pwAt = payload.length - 18;
  if (payload.readUInt16LE(pwAt) !== 16) return null;
  for (let i = pwAt - 2; i >= 1; i--)
    if (payload.readUInt16LE(i) === pwAt - (i + 2)) return { userAt: i, user: payload.subarray(i + 2, pwAt).toString('latin1') };
  return null;
}
export function rewriteLogin(payload, account, password) {
  const p = parseLogin(payload);
  return p && Buffer.concat([payload.subarray(0, p.userAt), pbuf(Buffer.from(account, 'latin1')), pbuf(mdpass(password))]);
}
// THE CLIENT DOES NOT SPEAK FIRST. It waits for this question (clientd3d/server.c HandleGetLogin) and the
// server asks it the moment a connection opens. The gate opens no connection before it knows who is
// there, so the gate asks, and the server's own question, a moment later, is not passed on: a client
// asked twice logs in twice.
const AP_GETLOGIN = 21;
class AskedAlready {
  constructor() { this.buf = Buffer.alloc(0); this.done = false; }
  push(chunk) {
    if (this.done) return chunk;
    this.buf = Buffer.concat([this.buf, chunk]);
    if (this.buf.length < HEADER + 1) return Buffer.alloc(0);
    this.done = true;
    const asked = this.buf.readUInt16LE(0) === 1 && this.buf[HEADER] === AP_GETLOGIN;
    return this.buf.subarray(asked ? HEADER + 1 : 0);
  }
}
export function frame(payload, epoch) {
  const out = Buffer.alloc(HEADER + payload.length);
  out.writeUInt16LE(payload.length, 0); out.writeUInt16LE(zlib.crc32(payload) & 0xffff, 2); out.writeUInt16LE(payload.length, 4);
  out.writeUInt8(epoch & 0xff, 6); payload.copy(out, HEADER);
  return out;
}

// ---------------------------------------------------------------- what may pass, far client -> game
//
// Closing is the only refusal there is: after login every packet is numbered by a secret stream, so
// one that is left out makes the server drop the connection anyway.
//
// THE BEACON. After an error the server stops counting packets and looks for these nine bytes, wherever
// they are, and starts counting again behind them. A packet hidden in the middle of an innocent one
// (a long line of chat) would then be read as a command this guard never saw. A healthy connection
// never carries them: the server starts in step. So the bytes themselves are refused, and with them
// every way of getting there: a resync request, two lengths that disagree, a wrong checksum.
const BEACON = Buffer.from([1, 255, 66, 76, 65, 75, 10, 13, 2]), DETECT = Buffer.from([7, 230, 98, 108, 97, 107, 10, 13, 8]);
const USE_CHARACTER = 46, USERCOMMAND = 155, SUICIDE = 8;
const REFUSED = new Map([
  [2, 'a second login, or a resync request'], [5, 'an administrator request'], [6, 'a resync request'],
  // game.c:511 has the old-password test the wrong way round: a WRONG old password is accepted.
  [23, 'a password change'],
  [47, 'deleting a character'], [48, 'creating a character'],
  [60, 'an administrator command'], [61, 'a game-master command'], [62, 'an administrator command'],
]);
export class Refused extends Error {}

export class ClientGuard {
  // onLogin(payload) -> the login to send instead; it throws to refuse. mayBe(id) -> is this object
  // the lent character?
  constructor({ onLogin, mayBe = () => false }) { this.onLogin = onLogin; this.mayBe = mayBe; this.buf = Buffer.alloc(0); this.tail = Buffer.alloc(0); this.loggedIn = false; this.dead = false; }

  // Returns what may be sent on. Throws Refused when the connection must end; then nothing of this
  // piece has been let through, and nothing ever will be.
  push(chunk) {
    if (this.dead) throw new Refused('the connection was already refused');
    try { return this.#push(chunk); } catch (e) { this.dead = true; this.buf = this.tail = Buffer.alloc(0); throw e; }
  }
  #push(chunk) {
    const seen = Buffer.concat([this.tail, chunk]);
    if (seen.includes(BEACON) || seen.includes(DETECT)) throw new Refused('resync bytes');
    this.tail = Buffer.from(seen.subarray(-8));
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    while (this.buf.length >= HEADER) {
      const len = this.buf.readUInt16LE(0);
      if (len !== this.buf.readUInt16LE(4)) throw new Refused('a packet with two lengths');
      if (len === 0 || len > MAX_CLIENT_MESSAGE) throw new Refused(`a packet of ${len} bytes`);
      if (this.buf.length < HEADER + len) break;
      const whole = Buffer.from(this.buf.subarray(0, HEADER + len)), payload = whole.subarray(HEADER);
      this.buf = Buffer.from(this.buf.subarray(HEADER + len));
      if (!this.loggedIn && payload[0] === AP_LOGIN) {
        out.push(frame(this.onLogin(payload), whole.readUInt8(6)));
        this.loggedIn = true;
        continue;
      }
      const why = REFUSED.get(payload[0]);
      if (why) throw new Refused(why);
      if (payload[0] === USERCOMMAND && (payload.length < 2 || payload[1] === SUICIDE)) throw new Refused('the suicide command');
      if (payload[0] === USE_CHARACTER && !(payload.length >= 5 && this.mayBe(payload.readUInt32LE(1)))) throw new Refused('another character on this account');
      out.push(whole);
    }
    return out;
  }
}

// ---------------------------------------------------------------- what the game says, game -> far client
// Read, never changed: the account's characters, and which body and room the client is in.
const BP_PLAYER = 130, BP_CHARACTERS = 139, id28 = n => n & 0x0fffffff;
export class ServerView {
  constructor({ token = new OpcodeToken() } = {}) { this.token = token; this.buf = Buffer.alloc(0); this.characters = null; this.player = null; }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= HEADER && this.buf.length >= HEADER + this.buf.readUInt16LE(0)) {
      const end = HEADER + this.buf.readUInt16LE(0), wire = this.buf.subarray(HEADER, end);
      this.buf = Buffer.from(this.buf.subarray(end));
      if (!wire.length) continue;
      const p = this.token.decode(wire);
      try {
        if (p[0] === BP_CHARACTERS) this.characters = readCharacters(p);
        else if (p[0] === BP_PLAYER) {
          const r = parsePlayer(p.subarray(1));
          if (r.exact && r.id && r.roomRsc) this.player = { id: r.id, room_object: r.roomId, room_resource: r.roomRsc, room_security: r.security };
        }
      } catch { /* not what it looked like */ }
    }
  }
  is(id, character) { return !!this.characters?.some(c => c.id === id28(id) && same(c.name, character)); }
}
function readCharacters(p) {
  const out = [];
  for (let i = 0, at = 3; i < p.readUInt16LE(1); i++) {
    const n = p.readUInt16LE(at + 4), id = id28(p.readUInt32LE(at));
    if (at + 7 + n > p.length) throw new RangeError('short list');
    out.push({ id, name: p.subarray(at + 6, at + 6 + n).toString('latin1') });
    at += 7 + n;
  }
  return out;
}

// ---------------------------------------------------------------- the stand-in
// A process that lives exactly as long as this gate wants it to. It ends when its input closes, and
// that happens by itself if the gate dies, however it dies.
export function startStandIn() {
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume().on("end",()=>process.exit()).on("error",()=>process.exit())'],
    { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  child.on('error', () => {}); child.stdin.on('error', () => {});
  return child;
}

// ---------------------------------------------------------------- one lent character
const LOGIN_MS = 30_000, SILENT_MS = 40_000, CLAIM_MS = 5000, GONE_MS = 30_000;
const EARLY_MS = 2500, EARLY_FOR_MS = 60_000, AGAIN_MS = 15_000, REFUSED_MS = 60_000, COSTLY_MAX = 2, COSTLY_WINDOW_MS = 120_000;

export class GateSession {
  // gate: { file, stateFile, contextDir, proxy:{listen,gate,attach}, broker(name,args,ms), entry(name),
  //         sessions:Set, lines:Set({ key, service, sock }), log, cancelOrder(agent), policyFor(key) }
  // The seat door (m59-seat-door.mjs) adds: admit(session, login, payload) says who may come in at all,
  // ready(session) looks again right before the claim, claimWith goes along with it, closed(session, why) hears the end.
  constructor(gate, { key, name, from, sock, send }) {
    Object.assign(this, { gate, key, name, from, sock, send, agent: null, creds: null, standIn: null, claimed: false, up: null, closing: null,
      state: 'login', view: new ServerView(), heardAt: Date.now(), pending: [], watch: { since: null, next: 0, failures: 0, costly: [], busy: false }, claimAt: 0 });
    this.guard = new ClientGuard({ onLogin: p => this.#onLogin(p), mayBe: id => !this.creds?.character || this.view.is(id, this.creds.character) });
    this.loginTimer = setTimeout(() => this.state === 'login' && this.close('no login arrived'), LOGIN_MS);
    gate.sessions.add(this);
    sock.on('close', () => this.close('the far side hung up'));
  }
  // Once the line is open: ask who it is.
  ask() { this.send(frame(Buffer.from([AP_GETLOGIN]), 0)); }
  log(...a) { this.gate.log(this.from, this.name, ...a); }
  get alive() { return !this.closing && !this.sock.destroyed; }
  get pid() { return this.standIn?.pid ?? null; }

  // Bytes from the far client.
  fromFar(d) {
    if (this.closing) return;
    this.heardAt = Date.now();
    let out;
    try { out = this.guard.push(d); } catch (e) { return void this.close(e instanceof Refused ? `refused: ${e.message}` : e.message); }
    if (this.state === 'open') { for (const b of out) this.up.write(b); return; }
    this.pending.push(...out);
    if (this.pending.reduce((n, b) => n + b.length, 0) > 262144) return void this.close('refused: too much before the login was answered');
    if (this.guard.loggedIn && this.state === 'login') { this.state = 'claiming'; clearTimeout(this.loginTimer); this.opening = this.#open(); this.opening.catch(e => this.close(`login refused: ${e.message}`)); }
  }

  #onLogin(payload) {
    const p = parseLogin(payload);
    // Two readings of one packet: the server finds the name by counting from the front, we from the back.
    if (!p || p.userAt !== LOGIN_NAME_AT) throw new Refused('an unreadable login');
    this.gate.admit?.(this, p, payload);
    const hit = this.gate.entry(p.user);
    if (!hit) throw new Refused(`no character ${JSON.stringify(p.user.slice(0, 40))} in the roster`);
    if (!mayPlay(this.gate.policyFor(this.key), hit.agent)) throw new Refused(`${this.name} may not play ${hit.agent}`);
    this.agent = hit.agent; this.creds = hit.creds;
    return rewriteLogin(payload, hit.creds.account, hit.creds.password);
  }

  // After every wait the far side may have gone, or lost its permission. Then nothing goes on.
  #still() {
    if (!this.alive) throw new Error('the far side hung up during the login');
    const p = this.gate.policyFor(this.key);
    if (!mayPlay(p, this.agent)) throw new Error(`${this.name} may no longer play ${this.agent}`);
    return p;
  }

  async #open() {
    const { gate, agent } = this;
    // One person, one body: a second login with the same key ends the first, a second key is refused.
    for (const o of [...gate.sessions]) if (o !== this && o.agent) {
      if (o.key === this.key) await o.close('the same key logged in again');
      else if (o.agent === agent) throw new Error(`${agent} is already being played by ${o.name}`);
    }
    this.#still();
    const host = this.creds.host || '127.0.0.1', port = Number(this.creds.port || 5959);
    await checkProxy(gate.proxy, { host, port });
    this.#still();
    const held = pilotRow(await gate.broker('pilot', { action: 'status' }), agent);
    this.#still();
    if (gate.ready) { await gate.ready(this); this.#still(); }
    if (held) throw new Error(`${agent} is already held here (${held.holder ?? `client pid ${held.pid}`})`);
    if ([...gate.sessions].some(o => o !== this && !o.closing && o.standIn && (o.agent === agent || o.key === this.key))) throw new Error('another login got there first');
    this.standIn = startStandIn();
    if (!this.standIn.pid) throw new Error('the stand-in process did not start');
    this.standIn.once('exit', () => this.close('the stand-in process ended'));
    // Before the session exists, so that the rejoin sweep can not take the character back in between.
    await this.#claim();
    this.#still();
    this.state = 'dialling';
    const up = this.up = net.connect(gate.proxy.listen, '127.0.0.1');
    const asked = new AskedAlready();
    up.on('data', d => { if (this.closing) return; const b = asked.push(d); if (b.length) { this.view.push(b); this.send(b); } });
    up.on('close', () => this.close('the game connection ended'));
    up.on('error', () => {});
    await new Promise((yes, no) => { up.once('connect', yes); up.once('close', () => no(new Error('the second proxy closed the connection'))); });
    this.#still();
    for (const b of this.pending.splice(0)) up.write(b);
    this.state = 'open'; this.claimAt = Date.now();
    this.log(`playing ${agent}; claimed by stand-in pid ${this.pid}`);
  }

  async #claim() {
    const { speech } = this.gate.policyFor(this.key);
    const r = await this.gate.broker('pilot', { action: 'claim', agent: this.agent, pid: this.pid, character: this.creds.character,
      ...(speech ? {} : { operator_speech: false }), ...(this.claimed === false && this.state !== 'open' ? this.gate.claimWith : {}) });
    if (r?.claimed !== true || r.error) throw new Error(`the broker refused the claim: ${r?.error ?? 'no answer'}`);
    this.claimed = true;
    // An older broker ignores the word and would take what a friend says in the game for an instruction.
    if (!speech && r.operator_speech !== false) throw new Error('this broker would obey what a friend says in the game: update it first');
  }

  // Once a second, from the gate.
  async tick(now = Date.now()) {
    if (this.state !== 'open' || this.closing || this.busy) return;
    this.busy = true;
    try {
      if (now - this.heardAt > SILENT_MS) return void this.close('nothing heard from the far client');
      if (now - this.claimAt >= CLAIM_MS) {
        this.claimAt = now;
        const status = await this.gate.broker('pilot', { action: 'status' }, 4000).catch(() => null);
        if (this.closing) return;
        if (Array.isArray(status?.piloted)) {
          const row = pilotRow(status, this.agent);
          // Somebody at home took the character, or the broker started afresh and knows of nobody.
          if (row && row.pid !== this.pid) { this.claimed = false; return void this.close('somebody at home took the character'); }
          // A broker that starts afresh takes the claim back from the watching keeper. One that does not know
          // that this is a friend, or an old one after a rollback, would obey what they say.
          const obeyed = row && !this.gate.policyFor(this.key).speech && row.operator_speech !== false;
          if (!row || obeyed) {
            this.log(obeyed ? 'the broker takes what they say for an instruction; claiming again' : 'the broker had lost the claim; claiming again');
            const had = this.claimed; this.claimed = false;
            try { await this.#claim(); }
            catch (e) {
              if (this.claimed || !/fetch|timeout|abort|ECONN/i.test(e.message)) return void this.close(e.message);
              this.claimed = had; this.claimAt = 0;          // not reached: again in a second
            }
          }
        }
      }
      await this.#watch(now);
    } finally { this.busy = false; }
  }

  // Ask for the listening keeper as the plan desk does for a local client. Every attachment makes the
  // far client reload its room, so only a refusal that touched nothing (`early`) is retried quickly.
  async #watch(now) {
    const w = this.watch, player = this.view.player;
    if (!player || w.busy || now < w.next) return;
    const row = await proxyRow(this.gate.proxy, player.id);
    if (!row?.in_game || row.attached || row.gate || this.closing) return;
    w.since ??= now; w.busy = true;
    // Not waited for: the broker stops one keeper and starts another, which takes many seconds.
    this.gate.broker('pilot', { action: 'watch', agent: this.agent, pid: this.pid, fleet_state: this.gate.stateFile,
      attach_port: this.gate.proxy.attach, gate_control: this.gate.proxy.gate, player: Number(row.player_id) }, 120_000)
      .catch(e => ({ ok: false, error: e.message, early: e?.cause?.code === 'ECONNREFUSED' }))
      .then(r => {
        const t = Date.now();
        if (r?.ok === false && r.early === true) { w.next = t + (t - w.since < EARLY_FOR_MS ? EARLY_MS : REFUSED_MS); return; }
        if (!r?.already) w.costly = [...w.costly.filter(x => t - x < COSTLY_WINDOW_MS), t];
        if (!r?.ok) { w.failures++; this.log(`no live view of ${this.agent}: ${r?.error ?? 'no answer'}`); }
        w.next = t + (r?.ok || w.failures === 1 ? AGAIN_MS : REFUSED_MS);
        if (w.costly.length >= COSTLY_MAX) w.next = Math.max(w.next, w.costly.at(-COSTLY_MAX) + COSTLY_WINDOW_MS);
      }).finally(() => { w.busy = false; });
  }

  // One line of the orders channel.
  // It does not count as hearing from the client: after a cut it can come back while the game connection is dead.
  async orders({ text, age_ms }) {
    if (this.state !== 'open' || this.closing) return { ok: true, on: false, text: null, age_ms: null };
    const c = this.creds, who = { server: `${c.host || '127.0.0.1'}:${c.port || 5959}`, account: c.account, character: c.character ?? '', player: this.view.player };
    if (!who.character) return { ok: true, on: false, text: null, age_ms: null };
    return exchangeGuide({ dir: this.gate.contextDir, pid: this.pid, who, text, age_ms });
  }

  // The one way out, whatever the reason. The order matters: the character goes back to its keeper
  // only when the game connection is really gone, or the two would fight over it.
  close(why) {
    this.closing ??= this.#close(why).catch(e => this.log('while closing:', e.message)).finally(() => { this.gate.sessions.delete(this); this.gate.closed?.(this, why); });
    return this.closing;
  }
  async #close(why) {
    clearTimeout(this.loginTimer);
    this.log(this.agent ? `${this.agent}: ${why}` : why);
    this.sock.destroy(); this.up?.destroy();
    // A login that was half way: let the question it had asked be answered, so that we know what we hold.
    await Promise.race([Promise.resolve(this.opening).catch(() => {}), wait(5000)]);
    const played = this.up !== null;
    if (played) {
      await Promise.race([this.gate.cancelOrder(this.agent).catch(() => {}), wait(1000)]);
      const until = Date.now() + GONE_MS;
      while (!await proxyLetGo(this.gate.proxy, this.view.player?.id ?? null)) {
        if (Date.now() > until) { this.log('the second proxy still shows the session; giving the character back all the same'); break; }
        await wait(250);
      }
    }
    const pid = this.pid;
    if (pid !== null) await forgetGuide({ dir: this.gate.contextDir, pid });
    // Only our own claim. `release` names a character, not a holder, and by now it may be somebody else's.
    if (this.claimed) try {
      if (pilotRow(await this.gate.broker('pilot', { action: 'status' }, 4000), this.agent)?.pid === pid) {
        await this.gate.broker('pilot', { action: 'release', agent: this.agent }, 8000); this.log('released', this.agent);
      }
    } catch (e) { this.log(`not released by word (${e.message}): the claim ends with the stand-in`); }
    this.standIn?.stdin.destroy(); this.standIn?.kill();
  }
}

// Every second: has somebody been revoked, has a key run out, are the claims still there?
export class GateKeeper {
  #brokenAt = null; #said = null;
  constructor(gate) { this.gate = gate; gate.policyFor = key => this.policyFor(key); }
  read() {
    const r = readPeers(this.gate.file);
    if (r.why && r.why !== this.#said) this.gate.log('!!!!', r.why);
    this.#said = r.why;
    return r;
  }
  policyFor(key) { return peerPolicy(findPeer(this.read(), key)); }
  tick(now = Date.now()) {
    const r = this.read();
    // Somebody is saving the file right now, perhaps. A few seconds later it is simply broken, and a
    // revocation that was meant to be in it must not be lost.
    this.#brokenAt = r.why ? this.#brokenAt ?? now : null;
    for (const s of [...this.gate.sessions]) {
      if (s.closing) continue;
      if (r.why && now - this.#brokenAt < 3000) { /* wait */ }
      else {
        const p = peerPolicy(findPeer(r, s.key), now);
        if (!p.ok || !mayUse(p, 'login') || (s.agent && !mayPlay(p, s.agent))) { s.close(`permission withdrawn (${p.why ?? 'not this character'})`); continue; }
      }
      s.tick(now).catch(e => s.log('tick:', e.message));
    }
    // The other services have no session, only a line.
    for (const l of this.gate.lines) {
      if (r.why && now - this.#brokenAt < 3000) continue;
      if (!mayUse(peerPolicy(findPeer(r, l.key), now), l.service)) { this.gate.log(l.service, 'line closed: permission withdrawn'); l.sock.destroy(); }
    }
  }
}

// ---------------------------------------------------------------- the broker and the second proxy
export function pilotRow(status, agent) {
  if (!Array.isArray(status?.piloted)) throw new Error('the broker did not say who holds which character');
  return status.piloted.find(p => p.agent === agent && p.alive !== false) ?? null;
}
const proxyStatus = async proxy => {
  const r = await fetch(`http://127.0.0.1:${proxy.gate}/status`, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const local = h => ['localhost', '::1', '127.0.0.1'].includes(String(h).toLowerCase()) ? '127.0.0.1' : String(h).toLowerCase();
// Its own answer, not a file about it: a proxy for another server would log the person into another world.
export async function checkProxy(proxy, { host, port }) {
  let s; try { s = await proxyStatus(proxy); } catch (e) { throw new Error(`the second proxy does not answer on ${proxy.gate} (${e.cause?.code ?? e.message}): no proxy, no login`); }
  if (Number(s.listen) !== proxy.listen || Number(s.attach_port) !== proxy.attach) throw new Error('the proxy on that port is not the second proxy this gate was given');
  if (local(s.server?.host) !== local(host) || Number(s.server?.port) !== port) throw new Error('the second proxy is for another game server');
}
async function proxyRow(proxy, id) {
  try { return (await proxyStatus(proxy)).sessions?.find(s => id28(Number(s.player_id)) === id) ?? null; } catch { return null; }
}
async function proxyLetGo(proxy, id) {
  let s; try { s = await proxyStatus(proxy); } catch (e) { return e.cause?.code === 'ECONNREFUSED'; }     // no proxy, no session
  // A session that never got a body has no number to look for: any such one may still be ours.
  return !(s.sessions ?? []).some(x => id === null ? !x.in_game : id28(Number(x.player_id)) === id);
}

// ---------------------------------------------------------------- is this folder safe to give away?
// Looks for the roster's accounts and passwords, saved logins, and files that belong to this computer.
// It names files, never what it found in them.
const TEXT = new Set(['.ini', '.cfg', '.txt', '.log', '.json', '.jsonl', '.bat', '.cmd', '.ps1', '.lnk', '.tsv', '.reg', '.md', '']);
export function checkClientFolder(dir, credentials = []) {
  const bad = [], secrets = [];
  for (const c of credentials) for (const s of [c?.password, String(c?.account ?? '').length >= 5 ? c.account : null])
    if (s) secrets.push(Buffer.from(String(s), 'latin1'), Buffer.from(String(s), 'utf16le'));
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const at = join(d, e.name), name = rel + e.name;
      if (e.isSymbolicLink()) { bad.push(`${name}: a link to somewhere else`); continue; }
      if (e.isDirectory()) {
        if (/^(client-context|guide|native|plan|substrate|credentials|dumps?)$/i.test(e.name)) bad.push(`${name}/: belongs to this computer`);
        else walk(at, name + '/');
        continue;
      }
      if (/\.(pem|token|dmp|key)$/i.test(e.name) || /^(authorized_peers|known_gates|fleet-)/i.test(e.name)) { bad.push(`${name}: a key, a token or a dump`); continue; }
      if (statSync(at).size > 64 << 20) { bad.push(`${name}: too large to check`); continue; }
      const bytes = readFileSync(at);
      if (secrets.some(s => s.length >= 4 && bytes.includes(s))) { bad.push(`${name}: contains an account or a password from the roster`); continue; }
      if (TEXT.has(extname(e.name).toLowerCase())) {
        const t = bytes.toString('latin1').replaceAll('\0', '');
        if (/^\s*(user ?name|password)\s*=\s*\S/im.test(t) || /\/[UP]:\S/i.test(t)) bad.push(`${name}: a saved login`);
      }
    }
  };
  walk(dir, '');
  return bad;
}
