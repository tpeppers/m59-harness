// ORDERS ON THE SCREEN OF A CLIENT ON ANOTHER COMPUTER.
//
// A debug client and the broker exchange two small files about orders (m59-guide-format.mjs):
// guide/in/<pid>.tsv from the client, guide/out/<pid>.tsv to it. A client on another computer has the
// files and no broker. This carries them, by either of two routes:
//
//   the friend gate      one sealed channel beside the game connection (m59-gate.mjs). The files at
//                        home are named after the gate's own stand-in process.
//   the operator gateway POST GUIDE_RELAY_PATH to the broker, for a character held by a heartbeat
//                        lease (m59-remote-pilot.mjs). There is no process at home, so the files are
//                        named by the pid rule of m59-plan-relay.mjs.
//
// THE HOME SIDE BELIEVES NOBODY ABOUT WHO THEY ARE. It parses what arrived, puts in the pid, server,
// account and character IT knows, and writes a new file. What the far side is believed about: its
// session word, what its screen shows, and where the person stands.
//
// TWO COMPUTERS ARE NOT ONE CLOCK. Nobody compares a far time with a near one. The sender says how OLD
// its file is, measured on its own clock, and the receiver takes that from its own time. Only one
// exchange is under way at a time, so a line that stalls for a minute cannot deliver a minute of old
// files afterwards that all look new.
import { promises as fsp, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseGuideRequest, renderGuideRequest, parseGuide, renderGuide, GUIDE_FRESH_MS } from './m59-guide-format.mjs';
import { REMOTE_CLIENT_PID as REMOTE_PID_BASE } from './m59-person-orders.mjs';

export const GUIDE_RELAY_PATH = '/guide/v1/exchange';
const MAX_BODY = 65536;
const goodAge = n => Number.isSafeInteger(n) && n >= 0 && n <= GUIDE_FRESH_MS;
const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

async function writeWhole(file, text) {
  await fsp.writeFile(file + '.tmp', text);
  await fsp.rename(file + '.tmp', file);        // throws while a reader has it open; the next round retries
}

// ---------------------------------------------------------------- at home
// One exchange: what the far client wrote goes in, the newest orders for it come back.
// who: { server, account, character, player } and player, when known, { id, room_object, room_resource,
// room_security } from the game connection itself, which outranks what the far side says.
export async function exchangeGuide({ dir, pid, who, text = null, age_ms = 0, now = Date.now }) {
  // The broker makes this folder when orders are switched on. Without it nothing is written.
  const on = existsSync(join(dir, 'guide', 'in'));
  if (!on) return { ok: true, on, text: null, age_ms: null };
  const rec = typeof text === 'string' && goodAge(age_ms) ? parseGuideRequest(text, null) : null;
  if (rec) {
    const { player, server, account, character } = who, mine = { ...rec, server, account, character, pid, at: now() - age_ms };
    if (player) {
      // Between two rooms the client and the connection disagree for a moment. A place in the old
      // room must not be read as a place in the new one.
      if (rec.room_resource !== player.room_resource || rec.room_security !== player.room_security) mine.position = null;
      Object.assign(mine, { player_id: player.id, room_object: player.room_object, room_resource: player.room_resource, room_security: player.room_security });
    }
    await writeWhole(join(dir, 'guide', 'in', pid + '.tsv'), renderGuideRequest(mine)).catch(() => {});
  }
  let out = null;
  try { out = parseGuide(await fsp.readFile(join(dir, 'guide', 'out', pid + '.tsv'), 'utf8'), now()); } catch { /* no orders yet */ }
  if (!out || out.pid !== pid) return { ok: true, on, text: null, age_ms: null };
  return { ok: true, on, text: renderGuide(out), age_ms: Math.max(0, now() - out.at) };
}

export async function forgetGuide({ dir, pid }) {
  for (const f of ['in', 'out']) await fsp.rm(join(dir, 'guide', f, pid + '.tsv'), { force: true }).catch(() => {});
}

// ---- the broker's half of the lease route
// The claim as the order book and the position reader want it, for either kind of pilot.
export function leaseFacts(pilot) {
  if (!pilot) return { claimPid: null };
  return pilot.lease ? { claimPid: pilot.lease.guide_pid ?? null, lease: { until: pilot.lease.until } } : { claimPid: pilot.pid };
}
// A pidAlive that also knows the made-up pids of live leases. livePilots() -> the pilots held right now.
export const claimPidAlive = (pidAlive, livePilots) => pid =>
  pid >= REMOTE_PID_BASE ? [...livePilots()].some(p => p?.lease?.guide_pid === pid) : pidAlive(pid);

// POST { agent, lease_id, pid, age_ms, text }. pilotOf(agent) -> the live pilot or null.
// identity(agent) -> { account, character, server }.
export async function serveGuideRelay(req, res, { dir, local, enabled = () => true, pilotOf, identity, livePilots = () => [], now = Date.now }) {
  const reply = (status, body) => {
    const s = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(s) });
    res.end(s);
  };
  const no = (status, error) => { req.resume(); reply(status, { ok: false, error }); };
  if (!local) return no(403, 'the guide relay is loopback-only (use the operator gateway)');
  if (req.headers.origin !== undefined) return no(403, 'not for a web page');
  if (req.method !== 'POST' || !/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return no(415, 'POST JSON');
  let size = 0; const chunks = [];
  try { for await (const c of req) { size += c.length; if (size > MAX_BODY) return reply(413, { ok: false, error: 'too large' }); chunks.push(c); } }
  catch { return; }
  let b = null; try { b = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* refused below */ }
  if (typeof b?.agent !== 'string' || typeof b.lease_id !== 'string' || !b.lease_id) return reply(400, { ok: false, error: 'agent and lease_id are required' });
  if (!Number.isSafeInteger(b.pid) || b.pid < REMOTE_PID_BASE) return reply(400, { ok: false, error: `a relayed pid must be at least ${REMOTE_PID_BASE}` });
  try {
    const p = pilotOf(b.agent), who = identity(b.agent);
    if (!p?.lease || p.lease.id !== b.lease_id || now() >= p.lease.until) return reply(409, { ok: false, error: 'that lease does not hold this character' });
    if (!who?.character || !who.account || !who.server) return reply(409, { ok: false, error: 'this character has no complete roster entry' });
    if ([...livePilots()].some(o => o !== p && o?.lease?.guide_pid === b.pid)) return reply(409, { ok: false, error: 'another lease uses that client number' });
    if (!enabled()) return reply(200, { ok: true, on: false, text: null, age_ms: null });
    if (p.lease.guide_pid && p.lease.guide_pid !== b.pid) await forgetGuide({ dir, pid: p.lease.guide_pid });
    p.lease.guide_pid = b.pid;
    reply(200, await exchangeGuide({ dir, pid: b.pid, who, text: b.text ?? null, age_ms: b.age_ms, now }));
  } catch (e) { reply(500, { ok: false, error: e.message }); }
}

// ---------------------------------------------------------------- beside the far client
// send({ pid, text, age_ms }) -> the home side's answer. `account` is what the client logged in as.
export function createGuideRelay({ dir, account, send, now = Date.now, log = () => {} }) {
  const inDir = join(dir, 'guide', 'in');
  let shown = null, twice = false;
  // This client's file, by the name it logged in with. Never "the newest one": two that match is nobody.
  async function mine() {
    let names = []; try { names = (await fsp.readdir(inDir)).filter(f => /^\d+\.tsv$/.test(f)); } catch { return null; }
    const found = [];
    for (const f of names) {
      let text; try { text = await fsp.readFile(join(inDir, f), 'utf8'); } catch { continue; }
      const t = now(), rec = parseGuideRequest(text, t);
      if (rec && String(rec.pid) + '.tsv' === f && same(rec.account, typeof account === 'function' ? account() : account))
        found.push({ pid: rec.pid, text, age_ms: Math.max(0, t - rec.at) });
    }
    if (found.length > 1 && !twice) log(`two clients here say they are ${typeof account === 'function' ? account() : account}: orders go to neither`);
    twice = found.length > 1;
    return found.length === 1 ? found[0] : null;
  }
  return {
    async tick() {
      const file = await mine();
      const r = await send(file ?? { pid: null, text: null, age_ms: 0 });
      if (!r?.ok) return r;
      if (r.on) for (const d of ['in', 'out']) await fsp.mkdir(join(dir, 'guide', d), { recursive: true });
      // The same text is the same moment at home: writing it again would only make it look newer.
      if (file && r.text && goodAge(r.age_ms) && shown !== file.pid + r.text) {
        const view = parseGuide(r.text, null);
        if (view) {
          try { await writeWhole(join(dir, 'guide', 'out', file.pid + '.tsv'), renderGuide({ ...view, pid: file.pid, at: now() - r.age_ms })); shown = file.pid + r.text; }
          catch { /* the client is reading it: next round */ }
        }
      }
      return r;
    },
  };
}
