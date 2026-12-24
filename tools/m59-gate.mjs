#!/usr/bin/env node
// PLAY A FLEET CHARACTER FROM ANOTHER MACHINE WITHOUT THAT MACHINE EVER HOLDING A PASSWORD.
//
//   remote   node tools/m59-gate.mjs keygen                       # once; prints a public key line
//   home     node tools/m59-gate.mjs authorize robin <that line> --role friend --agents t4
//   home     node tools/m59-proxy.mjs ...                         # the second proxy; `serve` prints the line
//   home     node tools/m59-gate.mjs serve --fleet prod --listen <this PC's Tailscale address>:8950
//   remote   node tools/m59-gate.mjs play <that address>:8950     # one character, and orders from C&C
//   remote   node tools/m59-gate.mjs connect <address>:8950 --tui # your own machine: the TUI, as at home
//
// Lending a character to a friend, step by step, and what a friend can still do: docs/m59-friend-play.md.
//
// WHAT IT IS. `ssh -L` for a few named services, with the one thing ssh cannot do: the `login` service
// rewrites the game client's AP_LOGIN on its way past, so the client on the remote machine logs in as
// `t4` with any password, and the server sees the roster's real account and password digest. The
// roster never leaves this machine. The rules (who, what may pass, claims, orders) are in
// m59-gate-friend.mjs; this file is the keys, the sealed line and the command line.
//
// WHY NOT m59-lend.mjs. The lend door lends the MCP — driving a character by tool call.
// This lends the BODY to a real client, which the MCP cannot give: the server allows one
// connection per character, and a client needs a login to take it.
//
// WHO MAY. A peer is an ed25519 public key in m59-private/gate/authorized_peers.json, with a role
// (friend or operator), an end date and the characters it may play. What is not written is
// refused. Keys, not tokens, because a key can be written down in a git repository beside the rosters it guards and a token cannot: the public
// half authorizes and is useless to anyone who reads it. The host's own key sits
// there too, and a peer pins it on first use (~/.m59/known_gates.json) — so a relay that
// answers with a different key is refused rather than trusted.
//
// THE WIRE. Handshake in the clear, then everything sealed:
//   C -> S   { v, eph_c, nonce_c }                     X25519 ephemeral
//   S -> C   { host, eph_s, nonce_s, sig_s }           sig_s = Ed25519(host, H1)
//   C -> S   { peer, sig_c }                           sig_c = Ed25519(peer, H2)
// H1 binds both ephemerals and both nonces; H2 = sha256(H1 | peer). Keys are HKDF over
// the X25519 secret salted with H2, one AES-256-GCM key per direction, nonce = counter.
// Then one sealed request { service, agent? }, one sealed reply, and a sealed pipe.
//
// THE CLAIM. A client login bumps the broker's session, and the rejoin sweep then logs the keeper back
// in, unless the character is `pilot`-claimed. A claim is bound to a LOCAL pid, and the client is on
// another machine, so for each login the gate starts a stand-in process here that lives exactly as
// long as the session, and claims with its pid. A refused claim refuses the login.
//
// WHAT THIS DOES NOT DO. It does not encrypt the game session end to end — the game has no
// such thing — only the leg between the two machines. And it forwards ONLY to 127.0.0.1:
// a service name maps to a local port, never to a host the peer names.
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { resolveFleet, resolveControlUrl } from './m59-fleetpath.mjs';
import { GateSession, GateKeeper, peerPolicy, mayUse, mayPlay, pilotRow, readPeers, findPeer, writePeers, listenAddress, checkProxy, checkClientFolder,
         parseLogin, ALL_SERVICES, KEY_DAYS } from './m59-gate-friend.mjs';
import { createGuideRelay } from './m59-guide-relay.mjs';
import { callerHeaders } from './m59-caller.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = 'm59-gate/1';
const DEFAULT_PORT = 8950;
const HANDSHAKE_MS = 10_000;
const MAX_HANDSHAKE_MSG = 4096;
const MAX_RECORD = 1 << 20;

// What a peer can ask for, and where each lives on the HOME machine. The remote side
// listens on the same numbers so every tool there that hardcodes 127.0.0.1:<port> — the
// TUI does, five times — works unchanged.
export const SERVICES = {
  broker:    Number(process.env.M59_BROKER_PORT || 8901),
  dashboard: 8902,
  fleet:     3000,
  login:     Number(process.env.M59_PROXY_PORT || 5961),
  orders:    null,                     // no port: beside the login, see `play`
};

// ------------------------------------------------------------------ keys and files

const HOME_DIR = process.env.M59_GATE_HOME || join(homedir(), '.m59');
const PEER_KEY_FILE = join(HOME_DIR, 'gate_ed25519.pem');
const KNOWN_GATES = join(HOME_DIR, 'known_gates.json');

// m59-private, found the way m59-custody.mjs finds it, plus a flag — prod-deploy lives in
// a different parent directory from the trunk, so "beside this checkout" is not always it.
function privateDir(argv) {
  const i = argv.indexOf('--private');
  const dir = i >= 0 ? argv[i + 1] : (process.env.M59_PRIVATE || join(REPO, '..', 'm59-private'));
  if (!existsSync(join(dir, 'credentials')))
    throw new Error(`no m59-private at ${dir} (no credentials/ in it) — pass --private <dir> or set M59_PRIVATE`);
  return dir;
}
const gateDir = (argv) => join(privateDir(argv), 'gate');
const authorizedFile = (argv) => join(gateDir(argv), 'authorized_peers.json');
const hostKeyFile = (argv) => join(gateDir(argv), 'host_ed25519.pem');

const pubRaw = (key) => crypto.createPublicKey(key).export({ format: 'jwk' }).x;   // base64url
const pubFromRaw = (x) => crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
const xPubFromRaw = (x) => crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
export const fingerprint = (x) =>
  'SHA256:' + crypto.createHash('sha256').update(Buffer.from(x, 'base64url')).digest('base64').replace(/=+$/, '');

function loadOrMakeKey(file, what) {
  if (existsSync(file)) return crypto.createPrivateKey(readFileSync(file));
  mkdirSync(dirname(file), { recursive: true });
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.error(`made a new ${what} key at ${file}`);
  return privateKey;
}

function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`${file} will not parse: ${e.message} — refusing rather than treating it as empty`); }
}

// ------------------------------------------------------------------ the sealed stream

const sha = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' ? Buffer.from(p) : p);
  return h.digest();
};

// Length-prefixed messages over a socket, for both the clear handshake and the sealed
// records. Chunks arrive however TCP likes; this is the only reader.
class Reader {
  constructor(sock) { this.sock = sock; this.buf = Buffer.alloc(0); this.waiters = []; this.closed = false;
    sock.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this.pump(); });
    sock.on('close', () => { this.closed = true; this.pump(); });
    sock.on('error', () => {}); }
  pump() {
    while (this.waiters.length) {
      if (this.buf.length >= 4) {
        const n = this.buf.readUInt32BE(0);
        if (n > this.waiters[0].max) { this.waiters.shift().reject(new Error(`message of ${n} bytes`)); this.sock.destroy(); continue; }
        if (this.buf.length >= 4 + n) {
          const m = this.buf.subarray(4, 4 + n); this.buf = this.buf.subarray(4 + n);
          this.waiters.shift().resolve(Buffer.from(m)); continue;
        }
      }
      if (this.closed) { this.waiters.shift().reject(new Error('connection closed')); continue; }
      return;
    }
  }
  next(max) { return new Promise((resolve, reject) => { this.waiters.push({ resolve, reject, max }); this.pump(); }); }
}
const writeMsg = (sock, buf) => { const h = Buffer.alloc(4); h.writeUInt32BE(buf.length); sock.write(Buffer.concat([h, buf])); };
const writeJson = (sock, o) => writeMsg(sock, Buffer.from(JSON.stringify(o)));
const readJsonMsg = async (r) => JSON.parse((await r.next(MAX_HANDSHAKE_MSG)).toString());

function sealer(key) {
  let n = 0n;
  return (plain) => {
    const iv = Buffer.alloc(12); iv.writeBigUInt64BE(n++, 4);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  };
}
function opener(key) {
  let n = 0n;
  return (sealed) => {
    const iv = Buffer.alloc(12); iv.writeBigUInt64BE(n++, 4);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  };
}

function deriveKeys(ephPriv, theirEph, h2) {
  const shared = crypto.diffieHellman({ privateKey: ephPriv, publicKey: xPubFromRaw(theirEph) });
  const okm = Buffer.from(crypto.hkdfSync('sha256', shared, h2, VERSION + ' keys', 64));
  return { c2s: okm.subarray(0, 32), s2c: okm.subarray(32) };
}

// A sealed duplex: `send(buf)`, `recv()` for request/reply, then `onData` for the pipe.
function sealedChannel(sock, reader, sendKey, recvKey) {
  const seal = sealer(sendKey), open = opener(recvKey);
  return {
    send: (buf) => writeMsg(sock, seal(buf)),
    sendJson(o) { this.send(Buffer.from(JSON.stringify(o))); },
    async recvJson() { return JSON.parse(open(await reader.next(MAX_HANDSHAKE_MSG)).toString()); },
    // Hand the rest of the stream to `onData`, forever. A record that fails to open is a
    // tampered or desynchronised stream, and there is nothing to do but drop it.
    pipeTo(onData, onEnd) {
      (async () => {
        try { for (;;) onData(open(await reader.next(MAX_RECORD + 16))); }
        catch { onEnd(); }
      })();
    },
  };
}

// ------------------------------------------------------------------ serve (home)

// THE ROSTER HOLDS THE PASSWORDS, and a JSON error quotes the text around the fault. So what went wrong is
// never said beyond this, neither to the far side nor in the log.
function readRoster(stateFile) {
  try { return JSON.parse(readFileSync(stateFile, 'utf8')) ?? {}; }
  catch (e) { throw new Error(`the roster cannot be read${typeof e.code === 'string' ? ` (${e.code})` : ': it is not valid JSON'}`); }
}
function rosterEntry(stateFile, name) {
  const s = readRoster(stateFile);
  const low = String(name).toLowerCase();
  for (const [agent, e] of Object.entries(s)) {
    const c = e?.credentials;
    if (!c) continue;
    if (agent.toLowerCase() === low || String(c.character ?? '').toLowerCase() === low
        || String(c.account ?? '').toLowerCase() === low)
      return { agent, creds: c };
  }
  return null;
}

async function brokerCall(name, args, ms = 15_000) {
  const { url, why } = resolveControlUrl();
  if (!url) throw new Error(why);
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...callerHeaders('m59-gate') },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(ms) });
  const j = await r.json();
  const text = j?.result?.content?.[0]?.text;
  if (j?.error || j?.result?.isError) return { error: j.error?.message ?? text ?? 'the broker refused' };
  try { return JSON.parse(text); } catch { return { error: 'the broker gave an unreadable answer' }; }
}

// Orders are cancelled through the broker's own order calls; the token file is named by its /health.
async function cancelOrder(agent) {
  const { url } = resolveControlUrl(), base = url.replace(/\/?$/, '/'), signal = AbortSignal.timeout(1000);
  const file = (await (await fetch(base + 'health', { signal })).json())?.person_orders?.token_file;
  if (!file) return;
  await fetch(base + 'orders/v1/cancel', { method: 'POST', signal, body: JSON.stringify({ agent }),
    headers: { 'content-type': 'application/json', ...callerHeaders('m59-gate'), authorization: `Bearer ${readFileSync(file, 'utf8').trim()}` } });
}

const MAX_HANDSHAKES = 8, MAX_WAITING_LOGINS = 2;

async function serve(argv) {
  const { stateFile, label } = resolveFleet(argv);
  const authFile = authorizedFile(argv);
  const { host: lhost, port: lport } = listenAddress(flag(argv, '--listen') ?? `127.0.0.1:${DEFAULT_PORT}`, DEFAULT_PORT);
  const proxy = { listen: Number(flag(argv, '--proxy') ?? 5972), gate: Number(flag(argv, '--proxy-gate') ?? 8941), attach: Number(flag(argv, '--proxy-attach') ?? 8942) };
  if (!existsSync(stateFile)) throw new Error(`no roster at ${stateFile} (fleet ${label})`);
  const hostKey = loadOrMakeKey(hostKeyFile(argv), 'host');
  const hostPub = pubRaw(hostKey);
  const log = (...a) => console.error(new Date().toISOString(), ...a);
  const gate = { file: authFile, stateFile: resolve(stateFile), proxy, sessions: new Set(), lines: new Set(), log, broker: brokerCall, cancelOrder,
    contextDir: resolve(flag(argv, '--context') ?? process.env.M59_CLIENT_CONTEXT_DIR ?? join(REPO, 'substrate', 'client-context')),
    entry: name => rosterEntry(stateFile, name) };
  const keeper = new GateKeeper(gate);
  let handshakes = 0;

  const server = net.createServer(async (sock) => {
    const from = `${sock.remoteAddress}:${sock.remotePort}`;
    if (handshakes >= MAX_HANDSHAKES) { sock.on('error', () => {}); sock.destroy(); return log(from, 'refused: too many unfinished handshakes'); }
    handshakes++;
    sock.setKeepAlive(true, 10_000); sock.setNoDelay(true);
    const timer = setTimeout(() => { log(from, 'handshake timed out'); sock.destroy(); }, HANDSHAKE_MS);
    let done = false; const finished = () => { if (!done) { done = true; handshakes--; clearTimeout(timer); } };
    sock.on('close', finished);
    const reader = new Reader(sock);
    try {
      const c1raw = await reader.next(MAX_HANDSHAKE_MSG);
      const c1 = JSON.parse(c1raw.toString());
      if (c1.v !== VERSION) throw new Error(`speaks ${String(c1.v).slice(0, 40)}`);
      const eph = crypto.generateKeyPairSync('x25519');
      const ephS = eph.publicKey.export({ format: 'jwk' }).x;
      const nonceS = crypto.randomBytes(32).toString('base64url');
      const h1 = sha(VERSION, c1raw, hostPub, ephS, nonceS);
      writeJson(sock, { host: hostPub, eph_s: ephS, nonce_s: nonceS,
                        sig_s: crypto.sign(null, h1, hostKey).toString('base64url') });
      const c2 = await readJsonMsg(reader);
      // Re-read every connection, and once a second for those already in: authorizing or revoking a
      // peer needs no restart.
      const listed = findPeer(keeper.read(), c2.peer);
      if (!listed) throw new Error(`key ${fingerprint(String(c2.peer))} is not in ${authFile}`);
      const h2 = sha(h1, c2.peer);
      if (!crypto.verify(null, h2, pubFromRaw(c2.peer), Buffer.from(c2.sig_c, 'base64url')))
        throw new Error(`bad signature from ${listed.name}`);
      const policy = peerPolicy(listed);
      if (!policy.ok) throw new Error(`${policy.name}: ${policy.why}`);
      const keys = deriveKeys(eph.privateKey, c1.eph_c, h2);
      const ch = sealedChannel(sock, reader, keys.s2c, keys.c2s);
      const req = await ch.recvJson();
      finished();
      handle({ sock, ch, key: c2.peer, policy, req, from, log, gate });
    } catch (e) {
      finished();
      log(from, 'refused:', e.message);
      sock.destroy();
    }
  });
  await new Promise((yes, no) => { server.once('error', no); server.listen(lport, lhost, yes); });
  setInterval(() => keeper.tick(), 1000);
  log(`gate for fleet ${label} on ${lhost}:${lport}`);
  log(`host key ${fingerprint(hostPub)}  (peers pin this on first connect)`);
  log(`peers from ${authFile}: ${keeper.read().peers.map(p => p?.name).join(', ') || 'NONE: authorize one first'}`);
  await checkProxy(proxy, rosterServer(stateFile)).then(() => log(`logins go through the second proxy on ${proxy.listen}`),
    e => log(`NO LOGINS YET: ${e.message}. Start it with:\n  ${proxyCommand(proxy, stateFile)}`));
  // Leave tidily when asked. When killed, the stand-ins end by themselves and the broker does the rest.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, async () => {
    server.close();
    await Promise.race([Promise.all([...gate.sessions].map(s => s.close('the gate is closing'))), new Promise(r => setTimeout(r, 8000))]);
    process.exit(0);
  });
}

function rosterServer(stateFile) {
  const c = Object.values(readRoster(stateFile)).find(e => e?.credentials)?.credentials ?? {};
  return { host: c.host || '127.0.0.1', port: Number(c.port || 5959) };
}
// ITS OWN PLACE FOR ITS ADVERT (M59_EVIDENCE_DIR), or the fleet terminal would find it there and send
// the owner's own client through the friend's proxy.
function proxyCommand(p, stateFile) {
  const s = rosterServer(stateFile);
  return `M59_EVIDENCE_DIR=${join(REPO, 'substrate', 'friend-proxy')} node ${join(REPO, 'tools', 'm59-proxy.mjs')} --listen ${p.listen} --bind 127.0.0.1 ` +
    `--server ${s.host}:${s.port} --observe --gate-control ${p.gate} --attach ${p.attach} --fleet-state ${resolve(stateFile)}`;
}

// The far side gets one of these sentences and nothing else; what exactly went wrong is for the log here.
async function whyNot(gate, key, agent) {
  const at = async (sentence, f) => { try { return await f(); } catch (e) { gate.log('check', agent + ':', e.message); throw new Error(sentence); } };
  const c = (await at('the roster cannot be read there', () => gate.entry(agent)))?.creds;
  if (!c) return `no character ${agent} in the roster`;
  await at('the second proxy is not ready there', () => checkProxy(gate.proxy, { host: c.host || '127.0.0.1', port: Number(c.port || 5959) }));
  const row = await at('the broker does not answer there', async () => pilotRow(await gate.broker('pilot', { action: 'status' }, 4000), agent));
  const mine = row && [...gate.sessions].some(s => s.key === key && s.pid === row.pid);
  return row && !mine ? `${agent} is already held here` : null;
}

function handle({ sock, ch, key, policy, req, from, log, gate }) {
  const service = String(req.service ?? ''), name = policy.name;
  const refuse = error => { log(from, name, 'refused:', error); ch.sendJson({ ok: false, error }); sock.end(); };
  // Who am I here? Proves the key and the address without starting anything.
  // With a character: would a login work now? The fleet terminal takes its other road if not.
  if (service === 'check') {
    const agent = typeof req.agent === 'string' && mayPlay(policy, req.agent) ? req.agent : null;
    (agent ? whyNot(gate, key, agent).catch(e => e.message) : Promise.resolve(null)).then(why => {
      if (sock.destroyed) return;
      ch.sendJson({ ok: true, name, role: policy.role, services: policy.services, agents: policy.agents, why }); sock.end();
    });
    return;
  }
  if (!(service in SERVICES)) return refuse(`no service ${service.slice(0, 40)}`);
  if (!mayUse(policy, service)) return refuse(`${name} may not use ${service}`);
  if (service === 'login') {
    if ([...gate.sessions].filter(s => s.key === key && s.state === 'login').length >= MAX_WAITING_LOGINS) return refuse('too many logins waiting');
    // Nothing is known until the client's AP_LOGIN names who it wants to be. The decision is made
    // there, and a refusal closes the connection before one byte of it has reached the server.
    const s = new GateSession(gate, { key, name, from, sock, send: b => ch.send(b) });
    ch.sendJson({ ok: true });
    s.ask();
    return ch.pipeTo(d => s.fromFar(d), () => s.close('the sealed line ended'));
  }
  const line = { key, service, sock };
  gate.lines.add(line); sock.on('close', () => gate.lines.delete(line));
  if (service === 'orders') {
    ch.sendJson({ ok: true });
    log(from, name, '-> orders');
    let busy = false;
    return ch.pipeTo(d => {
      // One question at a time, and little ones: a far side that does not wait for its answer is hung up on.
      if (busy || d.length > 65536) throw new Error('out of turn');
      const m = JSON.parse(d.toString()), s = [...gate.sessions].find(x => x.key === key && x.state === 'open' && !x.closing);
      if (!mayUse(gate.policyFor(key), 'orders')) throw new Error('permission withdrawn');
      busy = true;
      Promise.resolve(s ? s.orders(m) : { ok: true, on: false, text: null, age_ms: null })
        .catch(() => ({ ok: true, on: false, text: null, age_ms: null }))
        .then(r => { busy = false; if (!sock.destroyed) ch.sendJson({ ...r, agent: s?.agent ?? null }); });
    }, () => sock.destroy());
  }
  const up = net.connect(SERVICES[service], '127.0.0.1');
  up.on('connect', () => { ch.sendJson({ ok: true }); log(from, name, '->', service); });
  splice(sock, ch, up, (d) => up.write(d));
}

function splice(sock, ch, up, write) {
  up.on('data', (b) => ch.send(b));
  up.on('close', () => sock.end());
  up.on('error', () => sock.destroy());
  ch.pipeTo(write, () => up.destroy());
  sock.on('close', () => up.destroy());
}

// ------------------------------------------------------------------ connect (remote)

async function openTunnel(target, service, peerKey, pin, more = {}) {
  const [host, port] = target.includes(':') ? [target.slice(0, target.lastIndexOf(':')), Number(target.slice(target.lastIndexOf(':') + 1))] : [target, DEFAULT_PORT];
  const sock = net.connect(port, host);
  sock.setKeepAlive(true, 10_000); sock.setNoDelay(true);
  // Until the reply is in, a far side that says nothing must not hold a person at a dead login screen.
  const late = setTimeout(() => sock.destroy(new Error(`${target} did not answer in 8 s`)), 8000);
  sock.once('close', () => clearTimeout(late));
  await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  const reader = new Reader(sock);
  const eph = crypto.generateKeyPairSync('x25519');
  const c1raw = Buffer.from(JSON.stringify({ v: VERSION, eph_c: eph.publicKey.export({ format: 'jwk' }).x,
                                             nonce_c: crypto.randomBytes(32).toString('base64url') }));
  writeMsg(sock, c1raw);
  const s1 = await readJsonMsg(reader);
  pin(s1.host);
  const h1 = sha(VERSION, c1raw, s1.host, s1.eph_s, s1.nonce_s);
  if (!crypto.verify(null, h1, pubFromRaw(s1.host), Buffer.from(s1.sig_s, 'base64url')))
    throw new Error('the gate did not prove it holds its host key');
  const me = pubRaw(peerKey);
  const h2 = sha(h1, me);
  writeJson(sock, { peer: me, sig_c: crypto.sign(null, h2, peerKey).toString('base64url') });
  const keys = deriveKeys(eph.privateKey, s1.eph_s, h2);
  const ch = sealedChannel(sock, reader, keys.c2s, keys.s2c);
  ch.sendJson({ ...more, service });
  const rep = await ch.recvJson().catch(() => ({ ok: false, error: 'the gate closed the connection — is this key authorized? (the gate log says why)' }));
  clearTimeout(late);
  if (!rep.ok) { sock.destroy(); throw new Error(rep.error); }
  return { sock, ch, rep };
}

// This machine's key, and the gate's key as it was the first time.
function identity(argv) {
  const target = argv[1];
  if (!target || target.startsWith('--')) throw new Error(`${argv[0]} <host[:port]>: the gate, e.g. m59-fleet:8950 on your tailnet`);
  const peerKey = loadOrMakeKey(PEER_KEY_FILE, 'peer');
  const known = readJson(KNOWN_GATES, {});
  const pinFlag = flag(argv, '--host-key');
  const pin = (hostPub) => {
    const fp = fingerprint(hostPub);
    if (pinFlag && pinFlag !== fp) throw new Error(`gate key is ${fp}, --host-key says ${pinFlag}`);
    if (known[target] && known[target] !== hostPub)
      throw new Error(`THE GATE AT ${target} HAS A DIFFERENT KEY (${fp}) than the one pinned in ${KNOWN_GATES}. ` +
                      'If you rebuilt the gate on purpose, delete that entry; otherwise do not connect.');
    if (!known[target]) { known[target] = hostPub; mkdirSync(HOME_DIR, { recursive: true });
      writeFileSync(KNOWN_GATES, JSON.stringify(known, null, 2)); console.error(`pinned ${target} as ${fp}`); }
  };
  return { target, open: (service, more) => openTunnel(target, service, peerKey, pin, more) };
}
const listenHere = (srv, port) => new Promise((yes, no) => {
  srv.once('error', e => no(new Error(`127.0.0.1:${port}: ${e.code === 'EADDRINUSE' ? 'already in use here. Is a broker or proxy running on this machine?' : e.message}`)));
  srv.listen(port, '127.0.0.1', () => yes(srv.address().port));
});

// THE GAME CONNECTION, AND THE ORDERS BESIDE IT. The client connects to this port as to a game server.
// While it plays, a second sealed line carries its two order files (m59-guide-relay.mjs).
async function serveLogin({ open, port, dir, orders, onStart = () => {}, onEnd = () => {} }) {
  let now = null;
  const srv = net.createServer(async (local) => {
    local.pause(); local.on('error', () => {});
    const me = { local, user: null, head: Buffer.alloc(0), over: false };
    try {
      const { sock, ch } = await open('login');
      const end = () => { if (me.over) return; me.over = true; sock.destroy(); local.destroy(); if (now === me) now = null; onEnd(); };
      now = me; onStart();
      local.on('data', d => { if (me.user === null) sniff(me, d); ch.send(d); });
      local.on('close', end); sock.on('close', end);
      ch.pipeTo(d => local.write(d), end);
      if (local.destroyed) return end();
      local.resume();
      if (orders) carryOrders(me, { open, dir });
    } catch (e) { console.error(`login: ${e.message}`); local.destroy(); if (now === null) onEnd(); }
  });
  return listenHere(srv, port);
}
// The name the client logs in with is the name in its order file.
function sniff(me, d) {
  me.head = Buffer.concat([me.head, d]);
  while (me.head.length >= 7 && me.head.length >= 7 + me.head.readUInt16LE(0)) {
    const n = 7 + me.head.readUInt16LE(0), user = parseLogin(me.head.subarray(7, n))?.user;
    me.head = me.head.subarray(n);
    if (user) { me.user = user; me.head = null; return; }
  }
  if (me.head.length > 65536) { me.user = ''; me.head = null; }
}
async function carryOrders(me, { open, dir }) {
  let line = null, heard = null, said = null;
  const send = async file => {
    line ??= await openLine(open);
    try { return await line.ask({ text: file.text, age_ms: file.age_ms }); } catch (e) { line.close(); line = null; throw e; }
  };
  const relay = createGuideRelay({ dir, account: () => me.user ?? '', send, log: m => console.error(m) });
  while (!me.over) {
    let pause = 250;
    try { await relay.tick(); heard = Date.now(); said = null; }
    catch (e) {
      if (said !== e.message) console.error(`orders: ${said = e.message}`);
      pause = 2000;
      // It worked and then went silent: the game connection is as dead, and only looks alive.
      if (heard && Date.now() - heard > 40_000) { console.error('the home side is gone; closing the game connection'); me.local.destroy(); }
    }
    await new Promise(r => setTimeout(r, pause));
  }
  line?.close();
}
async function openLine(open) {
  const { sock, ch } = await open('orders');
  let waiting = null;
  const fail = () => { waiting?.no(new Error('the orders line closed')); waiting = null; };
  sock.on('close', fail);
  ch.pipeTo(d => { const w = waiting; waiting = null; w?.yes(JSON.parse(d.toString())); }, () => sock.destroy());
  return {
    close: () => sock.destroy(),
    ask: m => new Promise((yes, no) => {
      if (sock.destroyed) return no(new Error('the orders line closed'));
      const t = setTimeout(() => { no(new Error('no answer about orders in 10 s')); sock.destroy(); }, 10_000);
      waiting = { yes: v => { clearTimeout(t); yes(v); }, no: e => { clearTimeout(t); no(e); } };
      ch.send(Buffer.from(JSON.stringify(m)));
    }),
  };
}
const contextHere = argv => resolve(flag(argv, '--context') ?? process.env.M59_CLIENT_CONTEXT_DIR ?? join(REPO, 'substrate', 'client-context'));

// ONE CHARACTER AND NOTHING ELSE: what a friend runs, and what the fleet terminal's L starts.
//   play <gate> [--agent t4] [--port 5961|0] [--context <client context folder>] [--ready <file>] [--once]
// --ready writes { ok, port, pid } or { ok:false, why }; --once ends by itself when nobody plays for a while.
async function play(argv) {
  const readyFile = flag(argv, '--ready'), once = argv.includes('--once');
  const tell = o => { if (readyFile) { writeFileSync(readyFile + '.tmp', JSON.stringify(o)); renameSync(readyFile + '.tmp', readyFile); } };
  try {
    const { target, open } = identity(argv);
    const agent = flag(argv, '--agent');
    const asked = await open('check', agent ? { agent } : {}); asked.sock.destroy();
    const who = asked.rep;
    if (!who.services.includes('login')) throw new Error(`the gate gives ${who.name} no character`);
    if (agent && who.agents !== '*' && !who.agents.includes(agent)) throw new Error(`the gate does not lend ${agent} to ${who.name}`);
    if (who.why) throw new Error(who.why);
    let idle = null;
    const arm = ms => { clearTimeout(idle); if (once) idle = setTimeout(() => process.exit(0), ms); };
    const port = await serveLogin({ open, port: Number(flag(argv, '--port') ?? SERVICES.login), dir: contextHere(argv), orders: who.services.includes('orders'),
      onStart: () => clearTimeout(idle), onEnd: () => arm(600_000) });          // the person may log in again
    arm(180_000);
    tell({ ok: true, port, pid: process.pid });
    console.error(`${who.name}: point the client at 127.0.0.1:${port} and log in as ${who.agents === '*' ? 'any character' : who.agents.join(' or ')} (any password)`);
    console.error(`through ${target}. Leave this window open while you play.`);
  } catch (e) { tell({ ok: false, why: e.message }); throw e; }
}

async function connect(argv) {
  const { target, open } = identity(argv);
  // Prove the whole path once before listening, so a bad key or a wrong address fails here, loudly,
  // rather than as a TUI that cannot reach its broker.
  const asked = await open('check'); asked.sock.destroy();
  const wanted = flag(argv, '--services')?.split(',').filter(Boolean) ?? asked.rep.services;
  for (const service of wanted) {
    if (!(service in SERVICES)) throw new Error(`no service ${service}`);
    if (service === 'orders') continue;                        // goes with the login
    const port = SERVICES[service];
    try {
      if (service === 'login') await serveLogin({ open, port, dir: contextHere(argv), orders: asked.rep.services.includes('orders') });
      else await listenHere(net.createServer(async (local) => {
        local.pause();
        try {
          const { sock, ch } = await open(service);
          local.on('data', (d) => ch.send(d));
          local.on('close', () => sock.destroy());
          local.on('error', () => sock.destroy());
          ch.pipeTo((d) => local.write(d), () => local.end());
          sock.on('close', () => local.destroy());
          local.resume();
        } catch (e) { console.error(`${service}: ${e.message}`); local.destroy(); }
      }), port);
      console.error(`127.0.0.1:${port} -> ${target} ${service}`);
    } catch (e) { console.error(`${service}: ${e.message}`); }
  }
  if (argv.includes('--tui')) {
    const tui = spawn(process.execPath, [join(REPO, 'tools', 'm59-tui.mjs')],
                      { stdio: 'inherit', env: { ...process.env, M59_GATE: target } });
    tui.on('exit', (code) => process.exit(code ?? 0));
  }
}

// ------------------------------------------------------------------ keygen / authorize

function keygen() {
  const k = loadOrMakeKey(PEER_KEY_FILE, 'peer');
  const x = pubRaw(k);
  console.log(`ed25519:${x}`);
  console.error(`${fingerprint(x)} — send the line above to whoever runs the gate; the private key stays in ${PEER_KEY_FILE}`);
}

function authorize(argv) {
  const [, name, keyArg] = argv;
  const role = flag(argv, '--role'), services = flag(argv, '--services')?.split(',').filter(Boolean), agents = flag(argv, '--agents');
  if (!name || !keyArg || (!role && !services))
    throw new Error('authorize <name> <ed25519:...> --role friend --agents t4        one friend: play and see orders, nothing else\n' +
                    '          <name> <ed25519:...> --role operator --agents t1,t4|*   your own other computer\n' +
                    `          --days N (default ${KEY_DAYS}); --services ${ALL_SERVICES.join(',')} to name them one by one`);
  const key = keyArg.replace(/^ed25519:/, '');
  pubFromRaw(key);                                  // throws on a malformed key, before anything is written
  const days = Number(flag(argv, '--days') ?? KEY_DAYS);
  if (!(days > 0 && days <= 3650)) throw new Error('--days must be between 1 and 3650');
  const added = new Date();
  const entry = { name, key, ...(role ? { role } : {}), agents: agents === '*' ? '*' : (agents ? agents.split(',').filter(Boolean) : []),
                  ...(services ? { services } : {}), added: added.toISOString(), expires: new Date(added.getTime() + days * 86_400_000).toISOString() };
  const policy = peerPolicy(entry);
  if (!policy.ok) throw new Error(policy.why);
  const file = authorizedFile(argv), read = readPeers(file);
  if (read.why) throw new Error(read.why);
  mkdirSync(dirname(file), { recursive: true });
  writePeers(file, [...read.peers.filter(p => p?.name !== name && p?.key !== key), entry]);
  console.log(`${name} (${fingerprint(key)}) may use ${policy.services.join(', ')} until ${entry.expires.slice(0, 10)}; ` +
              `login as ${entry.agents === '*' ? 'ANY character' : entry.agents.join(', ') || 'NO character'}`);
  console.log(`written to ${file}: commit it in m59-private so it has a history`);
}

function revoke(argv) {
  const file = authorizedFile(argv), read = readPeers(file);
  if (read.why) throw new Error(read.why);
  const kept = read.peers.filter(p => p?.name !== argv[1]);
  if (kept.length === read.peers.length) throw new Error(`no peer called ${argv[1]} in ${file}`);
  writePeers(file, kept);
  console.log(`revoked ${argv[1]}; a running gate ends their session within 5 seconds`);
}

// Before a client folder is given to anybody.
function checkFolder(argv) {
  if (!argv[1] || argv[1].startsWith('--')) throw new Error('check-folder <client folder> --fleet <name>');
  const { stateFile } = resolveFleet(argv);
  const bad = checkClientFolder(resolve(argv[1]), Object.values(readRoster(stateFile)).map(e => e?.credentials));
  for (const b of bad) console.log(b);
  console.log(bad.length ? `NOT safe to give away: ${bad.length} thing(s) to remove` : 'nothing of this computer in it');
  if (bad.length) process.exitCode = 1;
}

function flag(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; }

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:path')).resolve(process.argv[1]);
if (isMain) {
  const argv = process.argv.slice(2);
  const cmds = { serve, connect, play, keygen, authorize, revoke, 'check-folder': checkFolder,
    peers: (a) => { const r = readPeers(authorizedFile(a)); if (r.why) throw new Error(r.why); for (const p of r.peers) { const q = peerPolicy(p);
      console.log(q.name, fingerprint(String(p?.key)), q.ok ? `${q.role ?? 'no role'}: ${q.services.join(',')} as ${q.agents}${Number.isFinite(q.expires) ? ` until ${new Date(q.expires).toISOString().slice(0, 10)}` : ''}` : `NOTHING: ${q.why}`); } },
    fingerprint: (a) => console.log(fingerprint(pubRaw(loadOrMakeKey(hostKeyFile(a), 'host')))) };
  const run = cmds[argv[0]];
  if (!run) { console.error('m59-gate.mjs keygen | authorize | revoke | peers | fingerprint | check-folder | serve | connect | play  — see the header'); process.exit(2); }
  Promise.resolve(run(argv)).catch((e) => { console.error(e.message); process.exit(1); });
}
