// PLAN ROWS: INTO THE BODY OF A BOT, AND BACK. The person's own character stays in the world, in a safe room, with its
// window open; the bot opens in a second window of the same client, through the seat door (m59-seat-door.mjs).
// No rows while the door is switched off. docs/m59-seat-door.md.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { BrokerReader, dispatchCommanderRequest } from '../m59-rts-gateway.mjs';
import { DEV_CLIENT } from '../m59-devclient.mjs';
import { SAFE_LOGOFF_ROOMS } from '../m59-dormancy.mjs';
import { movementMapFile } from '../m59-map-path.mjs';
import { pilotRow } from '../m59-gate-friend.mjs';
import { seatClient } from '../m59-seat-door.mjs';
import { heldLease, seatEnded, whileComingBack } from '../m59-ally-desk.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms)), QUIET_MS = 10_000, READY_MS = 30_000, WAITS = Buffer.from('M59STANDBY 1 ready ');
// Where one's own body may stand alone: rooms without fighting. Not the Underworld, field1, Out of Grace or the god room.
const AWAY_ROOMS = new Set([...SAFE_LOGOFF_ROOMS].filter(n => ![1, 3, 43, 901].includes(n)));

/** A client that has loaded and waits at its pipe for a login. The ticket goes through the pipe and nowhere else. */
export async function waitingClient({ exe = DEV_CLIENT(), env = {}, start = spawn, readyMs = READY_MS } = {}) {
  let able = false; try { statSync(exe); able = readFileSync(exe).includes(WAITS); } catch { /* not there */ }
  if (!able) throw new Error('this client cannot open a second body yet; it needs a newer build');
  const nonce = randomBytes(16).toString('hex'), all = { ...process.env, ...env, M59_STANDBY: nonce, M59_STANDBY_PARENT: String(process.pid) };
  for (const k of ['M59_STATE_FILE', 'M59_GATE', 'M59_FLIGHT']) delete all[k];
  // The placeholder keeps the room its command line needs; the client writes /U /H /P there later, never the ticket.
  const child = start(exe, ['/U:m59-standby-idle', '-'.repeat(140)], { cwd: dirname(exe), env: all, detached: true, windowsHide: true, stdio: 'ignore' });
  let over = false; child.once('error', () => { over = true; }); child.once('exit', () => { over = true; }); child.unref?.();
  const end = () => { if (!over) child.kill(); }, pipe = `\\\\.\\pipe\\m59-standby-${child.pid}-${nonce}`;
  const open = () => new Promise((yes, no) => { const s = net.connect(pipe), t = setTimeout(() => { s.destroy(); no(Error('silent')); }, 2000); let text = '', next = null;
    const take = () => { const i = text.indexOf('\n'); if (next && i >= 0) { const f = next, l = text.slice(0, i); next = null; text = text.slice(i + 1); f(l); } };
    s.line = () => new Promise(r => { next = r; take(); }); s.on('data', d => { text += d; take(); }); s.on('error', no); s.on('close', () => { clearTimeout(t); next?.(null); no(Error('closed')); });
    s.on('connect', async () => { const l = await s.line(); clearTimeout(t); if (/^M59STANDBY 1 ready (\d+) \d$/.exec(l ?? '')?.[1] === String(child.pid)) yes(s); else { s.destroy(); no(Error('not ready')); } }); });
  let link = null; for (const until = Date.now() + readyMs; !link && !over && Date.now() < until;) link = await open().catch(() => sleep(100));
  if (!link) { end(); throw new Error('the second window did not come up'); }
  return { pid: child.pid, get over() { return over; }, end,
    async give({ name, ticket, host, port }) {
      const hex = s => Buffer.from(String(s)).toString('hex'), answer = link.line();
      link.write(`M59STANDBY 1\nnonce=${nonce}\naccount=${hex(name)}\npassword=${hex(ticket)}\nhost=${hex(host)}\nport=${hex(port)}\nflight=\nend\n`);
      const said = await Promise.race([answer, sleep(3000)]); link.destroy(); if (said !== 'accepted') { end(); throw new Error('the second window did not take the login'); }
    } };
}

export function createSeatProvider({ seats = null, openClient = waitingClient, held = heldLease, makeReader = o => new BrokerReader(o), now = Date.now, loadMap = () => JSON.parse(readFileSync(movementMapFile(), 'utf8')), root = process.env.M59_SEAT_ROOT,
  brokerUrl = `http://127.0.0.1:${Number(process.env.M59_PLAN_BROKER_PORT || process.env.M59_BROKER_PORT || 8901)}` } = {}) {
  const people = new Map(); let door = seats, rooms = null;                    // pid of the person's client -> what is known of it
  const doorOf = ctx => door ??= seatClient({ fleet: ctx.fleet, ...(root ? { root } : ctx.substrate ? { root: join(ctx.substrate, '..') } : {}) });
  const roomOf = place => { if (!place) return null; rooms ??= Object.values(loadMap().rooms ?? {}); return Number(rooms.find(r => r.roomRsc === place.resource)?.num) || null; };
  function look(ctx) {
    const c = ctx.client; let p = people.get(c.pid); if (!p) people.set(c.pid, p = { pid: c.pid, hurtAt: 0, health: null, place: null, seat: null, busy: false });
    const h = c.vitals?.health?.value ?? null; if (h !== null && p.health !== null && h < p.health) p.hurtAt = now(); if (h !== null) p.health = h;
    p.place = c.place ?? p.place; p.seenAt = now(); p.desk = ctx.desk; return p;
  }
  /** Null when the person's own body may be left standing, else why not. */
  function away(p) {
    if (!p.place) return 'this client does not say where you stand';
    if (now() - p.hurtAt < QUIET_MS) return 'your own character was just hurt';
    return AWAY_ROOMS.has(roomOf(p.place)) ? null : 'your own character stands where it can be harmed; go to an inn first';
  }
  const tell = (p, text, ok) => { const st = p.desk; if (!st) return; st.noticeSeq = Math.max(now(), (st.noticeSeq ?? 0) + 1); st.notices = [...st.notices ?? [], { seq: st.noticeSeq, ok, text }].slice(-12); };

  async function lease(ctx, agent) {
    const make = more => makeReader({ brokerUrl, expectedFleet: ctx.fleet || 'default', ...more }), game = (await make().health()).game_server; if (!game) throw new Error('the fleet is not on one game server');
    const reader = make({ ordersEnabled: true, allowedAgents: [agent], controlServer: { host: game.host, port: game.port }, controlToken: randomBytes(24).toString('hex') });
    // The bridge does this at its own login; here the claim must be this very client's.
    const mine = pilotRow(await reader.tool('pilot', { action: 'status' }, 8000), ctx.client.agent); if (mine?.pid !== ctx.client.pid) throw new Error('the harness does not see you playing your own character yet');
    const state = await reader.readAggregateState([agent]), character = state.looks?.[agent]?.character ?? ctx.agents.find(a => a.agent === agent)?.character;
    const body = { order_id: `seat-${randomBytes(12).toString('hex')}`, fleet: reader.expectedFleet, broker_pid: state.health.pid, server_host: game.host, server_port: game.port, agents: [{ agent, character }] };
    const { result } = await dispatchCommanderRequest(reader, 'acquire', { ...body, generation: state.sequence, owner: `${ctx.client.character} (client)`.slice(0, 80), lease_ms: 30_000, interrupt_own_trip: true, pause_scripts: true }, { now: now() });
    const got = result?.agents?.[0]; if (!result?.lease_token || !got?.granted) throw new Error(got?.blocked_reason ?? 'they cannot come now');
    return { broker_pid: state.health.pid, lease_token: result.lease_token, drop: () => dispatchCommanderRequest(reader, 'release', { ...body, order_id: body.order_id + '-r', lease_token: result.lease_token }).catch(() => {}) };
  }

  async function take(p, ctx, agent) {
    if (p.seat) return { ok: false, message: 'You are in another body already; go back first.' };
    if (p.busy) return { ok: false, message: 'One moment, that is being done.' };
    const no = away(p); if (no) return { ok: false, message: `Not now: ${no}.` };
    if (!agent || agent === ctx.client.agent) return { ok: false, message: 'Name one bot.' };
    const name = ctx.agents.find(a => a.agent === agent)?.character ?? agent;
    p.busy = true; p.opening = open(p, ctx, agent).catch(e => tell(p, `${name}: ${whileComingBack(agent, e.message, now())}.`, false)).finally(() => { p.busy = false; });
    return { ok: true, message: `${name}: a second window opens in a few seconds.` };
  }
  // Behind the pass that asked: the client needs seconds to load, and the desk serves every window here.
  async function open(p, ctx, agent) {
    let window = null, led = null;
    try {
      const seat = doorOf(ctx); window = await openClient({ env: { M59_CLIENT_CONTEXT_DIR: ctx.dir, M59_SEAT: '1' } });
      const still = away(p); if (still) throw new Error(still);
      // A bot this person leads already comes with the desk's own lease, which stays the desk's if anything fails here.
      const has = await held(ctx, agent); led = has ? { broker_pid: has.broker_pid, lease_token: has.lease_token } : await lease(ctx, agent); const t = await seat.lend({ agent, broker_pid: led.broker_pid, lease_token: led.lease_token });
      await window.give(t); p.seat = { id: t.seat_id, agent, character: t.character, window, place: JSON.stringify([p.place.resource, p.place.col, p.place.row]), warned: false }; const seated = p.seat; watch(p, seated).catch(() => {});
      tell(p, `${t.character}: you are in. Your own character stays here; close that window to come back.`, true);
    } catch (e) { window?.end(); await led?.drop?.(); throw e; }
  }
  // The seat, once a second, and the person's own body beside it.
  async function watch(p, s) {
    for (let missed = 0; p.seat === s;) {
      await sleep(1000);
      let v; try { v = await door.state(s.id); missed = 0; } catch (e) { if (e.code !== 'unknown' && ++missed < 10) continue; v = { state: 'ended', why: 'the harness closed the door', code: 'door-closed' }; }
      if (v.warn && !s.warned) { s.warned = true; tell(p, `${s.character}: five minutes left in this body.`, true); }
      if (v.state === 'ended') { p.seat = null; seatEnded(s.agent, now()); s.window.end(); tell(p, `${s.character} goes on by itself: ${s.why ?? v.why ?? 'the seat has ended'}.`, s.why === undefined && v.code === 'left'); return; }
      if (s.back) continue;
      if (now() - p.hurtAt < QUIET_MS) back(p, s, 'your own character was hurt');
      else if (now() - p.seenAt > 20_000) back(p, s, 'your own window is gone');
      else if (JSON.stringify([p.place.resource, p.place.col, p.place.row]) !== s.place) back(p, s, 'you moved your own character');
      else if (s.window.over) back(p, s);
    }
  }
  function back(p, s, why) { s.back = true; s.why = why; door.giveBack(s.id).catch(() => { s.back = false; }); }

  return {
    id: 'seat',
    async entries(ctx) {
      const p = look(ctx); if (!p.seat && !await doorOf(ctx).on()) return [];
      const no = p.seat ? 'you are in another body' : ctx.client.agent ? null : 'This account is not in the fleet';
      return [
        { group: 'Allies', icon: '', id: 'seat.take', title: 'Be one of my bots', disabled: !!no, describe: no ? `Not now: ${no}.` : 'Opens a second window in that bot\'s body. Your own character must stand in an inn or a hall meanwhile.',
          args: [{ id: 'who', title: 'Who', type: 'choice', options: ctx.agents.filter(a => a.agent !== ctx.client.agent).map(a => ({ value: a.agent, label: a.character ?? a.agent })) }] },
        ...(p.seat ? [{ group: 'Allies', icon: '', id: 'seat.back', title: `Leave ${p.seat.character}`, describe: 'The bot goes on by itself; its window closes.', args: [] }] : []) ];
    },
    async run(entry, args, ctx) {
      const p = look(ctx); if (entry === 'seat.take') return take(p, ctx, args.who);
      if (!p.seat) return { ok: false, message: 'You are in your own body.' }; const { character } = p.seat; back(p, p.seat); return { ok: true, message: `${character} goes on by itself in a moment.` };
    },
    get people() { return people; },
  };
}
export const provider = createSeatProvider();
