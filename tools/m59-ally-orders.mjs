// LASTING ORDERS FOR ALLIES: follow me, attack my target, kill all of those, bring in all of these,
// go there, hold, rest, as you were.
//
// The gateway's orders are single steps: one walk, one fight, one item. A player leading hirelings
// says one thing and expects it to go on being true. This module turns one sentence into steps, one
// at a time, and keeps a state for it that a client can show.
//
// IT HOLDS NO AUTHORITY OF ITS OWN. Every step is an ordinary lease-bound broker call
// (`move_intent`, `context_intent`, `tactical_intent`, `cancel_action`) carrying the commander lease
// the client acquired, and the broker and the bot's keeper recheck all of it before each packet. A
// lease that ends, ends the order. Survival stays the keeper's. Nothing here can do a thing that the
// client holding that lease could not do by hand, one click at a time.
//
// WHAT IT CANNOT AIM AT. Attack orders are for creatures, as at every other layer. A spell may be
// aimed at a player (operator, 2026-09-19 and 2026-12-26): what stops a bad one is the Meridian
// safety of the bot that casts it, on the server, exactly as for a person. See docs/m59-ally-orders.md.
//
// STATE IS READ, NOT ASSUMED. A step is over when the world says so (the square is reached, the
// creature is gone, the item left the floor), or when nothing has moved for a while. "No error" is
// never taken as success.
//
// Pure of sockets and timers: `io` supplies the reads and calls, the caller ticks it.
import { randomBytes } from 'node:crypto';
import { exitTakenFrom } from './m59-follow.mjs';

export const ALLY_ORDERS_SCHEMA = 'm59-ally-orders/1';
export const ORDER_KINDS = Object.freeze([
  'go', 'hold', 'follow', 'assist', 'attack', 'attack_all', 'take', 'take_all', 'cast', 'rest', 'bring', 'stand_down',
]);
export const LIVE_STATES = Object.freeze(['queued', 'accepted', 'doing', 'stuck']);
export const MAX_QUEUE = 8;

const KEPT_MS = 10 * 60_000, KEPT_PER_AGENT = 20;
const STALL_MS = 5_000;          // no movement for this long and a walk is over
const GRACE_MS = 1_500;          // a call accepted this recently has not had time to show
const BUSY_MS = 12_000;          // how long to wait for the body to come free
const NONE_LEFT_MS = 5_000;      // "all of those" is done when none was seen for this long
const LOST_SIGHT_MS = 3_000;
const FOLLOW_NEAR = 2, FOLLOW_FAR = 4;
const LIMIT_MS = { go: 45 * 60_000, attack: 3 * 60_000, take: 2 * 60_000, cast: 60_000, bring: 45 * 60_000 };
const OFFER_MS = 60_000;         // how long an offer stays open for the player to take
const TRADE_SHOWS_MS = 4_000;    // a new offer is on the table by then
const GIVE_NEAR = 3;
const CIRCLING_MS = 12_000;      // moving, but no nearer the spot for this long
const CLAIM_MS = 6_000;          // renewed every tick while a bot is still fetching the item
const CLOSE_ENOUGH = 3;          // squares: near enough when the spot itself cannot be reached
const STEP_TRIES = 3;
const JOB_SHOWS_MS = 2_000;      // a new job is in the bot's row by then; before, the row may show the last one
/** Why a walk ended short: the walk's own word for it, when it has one a person can use. */
const walkReason = row => {
  const why = !row.busy && typeof row.failed === 'string' ? row.failed.trim() : '';
  // The walker's own codes (movement_deviation, geometry_blocked) all mean one thing to a person.
  return !why ? 'something is in the way' : /^[a-z_]+$/.test(why) ? 'the ground there turns them back' : `could not get through: ${why.slice(0, 120)}`;
};
/** Why an item stayed on the floor: the server's words when it has some. */
const takeReason = failed => {
  const why = typeof failed === 'string' ? failed.trim() : '';
  if (!why) return null;
  return /^[a-z_]+$/.test(why) || /geometry|approach|get there/.test(why) ? 'they cannot get to it' : `could not pick it up: ${why.slice(0, 120)}`;
};
export const LOW_HEALTH = 0.35;

// MERIDIAN'S OWN SAFETY, IN ITS OWN WORDS. The server refuses the act and says one of these to whoever
// tried it (player.kod player_safety_caught, spell.kod spell_safety_no_unlawful, firewand.kod
// firewand_safety_on, shttrlck.kod, ghall.kod). Nothing here decides when a safety applies.
export const SAFETY_WORDS = /good thing your safety was on|(?:have|turn) your\s+safety off (?:in order|before)/i;

export class AllyOrderRefused extends Error {
  constructor(code, message, status = 409) { super(message); this.code = code; this.status = status; }
}
const refuse = (code, message, status) => { throw new AllyOrderRefused(code, message, status); };

const whole = (n, min = 1, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max;
const words = (s, max = 160) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !/[\x00-\x1f\x7f]/.test(s);
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const sq = o => Number.isFinite(o?.col) && Number.isFinite(o?.row) ? { col: Math.floor(o.col), row: Math.floor(o.row) } : null;
const apart = (a, b) => a && b ? Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) : Infinity;
const list = v => Array.isArray(v) ? v : [];

// Closed shapes: an unknown field is a client bug and is said, never ignored.
const SHAPES = {
  go: [['room'], ['col', 'row']],
  hold: [[], ['room', 'col', 'row']],
  follow: [['leader'], []],
  assist: [['leader'], ['target_id', 'target_name']],
  attack: [['room', 'target_id', 'name'], []],
  attack_all: [['name'], []],
  take: [['room', 'target_id'], []],
  take_all: [['name'], []],
  cast: [['room', 'spell'], ['target_id']],
  rest: [[], []],
  bring: [['item', 'leader'], ['amount']],
  stand_down: [[], []],
};
const FIELD = {
  room: v => whole(v), col: v => whole(v, 1, 4096), row: v => whole(v, 1, 4096),
  target_id: v => whole(v, 1, 0xffffffff), leader: v => words(v), name: v => words(v),
  target_name: v => words(v), spell: v => words(v, 120), item: v => words(v), amount: v => whole(v, 1, 100_000),
};

export function checkOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) refuse('bad-order', 'an order is an object', 400);
  const { kind, ...fields } = order;
  const shape = SHAPES[kind];
  if (!shape) refuse('bad-order', `order kind must be one of: ${ORDER_KINDS.join(', ')}`, 400);
  const [needed, optional] = shape;
  const extra = Object.keys(fields).find(k => !needed.includes(k) && !optional.includes(k));
  if (extra) refuse('bad-order', `${kind} does not take "${extra}"`, 400);
  const missing = needed.find(k => fields[k] === undefined);
  if (missing) refuse('bad-order', `${kind} needs "${missing}"`, 400);
  for (const [k, v] of Object.entries(fields))
    if (!FIELD[k](v)) refuse('bad-order', `${kind}: invalid "${k}"`, 400);
  if ((fields.col === undefined) !== (fields.row === undefined)) refuse('bad-order', `${kind}: col and row go together`, 400);
  if (kind === 'assist' && (fields.target_id === undefined) !== (fields.target_name === undefined))
    refuse('bad-order', 'assist: target_id and target_name go together', 400);
  return { kind, ...fields };
}

/** Where follower number `index` stands: two rings of squares round the leader, never his own. */
export function followSquare(leader, index, me, walkable) {
  const ring = [];
  for (const r of [2, 1, 3]) for (let dc = -r; dc <= r; dc++) for (let dr = -r; dr <= r; dr++)
    if (Math.max(Math.abs(dc), Math.abs(dr)) === r) ring.push({ col: leader.col + dc, row: leader.row + dr, r });
  const open = ring.filter(p => p.col >= 1 && p.row >= 1 && walkable(p.col, p.row));
  if (!open.length) return null;
  // Nearest first, so nobody walks round the leader to reach "his" place; the index keeps two
  // followers standing together from choosing one square.
  open.sort((a, b) => apart(a, me) - apart(b, me) || a.r - b.r || a.col - b.col || a.row - b.row);
  const { col, row } = open[index % open.length];
  return { col, row };
}

export class AllyOrders {
  /**
   * io.read(agents)          -> the broker's aggregate read (looks, fleet, control, spells, health)
   * io.call(tool, args)      -> one broker tool
   * io.fleet, io.server      -> exact fleet name and {host, port}
   * io.walkable(room,col,row)-> boolean; unknown rooms answer true and the broker decides
   * io.exits(room)           -> {exits, rows, cols} from the static map, for "which door did he take"
   * io.hazard(room)          -> a reason never to go there, or null
   * io.progress(here, name, to, crossed) -> how far a traveller is, for the client's line (optional)
   */
  constructor(io, { now = Date.now, log = () => {} } = {}) {
    this.io = io; this.now = now; this.log = log;
    this.agents = new Map();       // agent -> { current, queue, past, lease }
    this.claims = new Map();       // item id -> { rec, at }: who is fetching it, or just did
    this.ticking = false; this.lastReadError = null; this.failedReads = 0;
  }

  book(agent) {
    if (!this.agents.has(agent)) this.agents.set(agent, { current: null, queue: [], past: [] });
    return this.agents.get(agent);
  }
  get active() { return [...this.agents.values()].some(b => b.current); }

  /** One sentence to one or more bots. Returns a receipt for each. */
  submit({ id, agents, order, lease_token: lease, broker_pid: pid, mode = 'replace' }) {
    const checked = checkOrder(order);
    if (!words(id, 80)) refuse('bad-order', 'an order needs an id', 400);
    if (!['replace', 'queue'].includes(mode)) refuse('bad-order', 'mode is replace or queue', 400);
    if (!words(lease, 200) || lease.length < 8) refuse('bad-order', 'an order needs the commander lease_token', 400);
    if (!whole(pid)) refuse('bad-order', 'an order needs broker_pid', 400);
    if (!Array.isArray(agents) || !agents.length || agents.length > 40 || new Set(agents).size !== agents.length ||
        agents.some(a => !/^[A-Za-z0-9_-]{1,64}$/.test(a ?? ''))) refuse('bad-order', 'agents must be 1-40 different names', 400);
    if (mode === 'queue')
      for (const agent of agents) if (this.book(agent).queue.length >= MAX_QUEUE) refuse('queue-full', `${agent} already has ${MAX_QUEUE} orders waiting`);
    const at = this.now();
    return agents.map(agent => {
      const rec = { id, agent, kind: checked.kind, order: { ...checked }, lease, pid, state: 'accepted', detail: null,
                    at, changed_at: at, step: null, tries: 0, seen_at: at, count: 0, skip: new Map() };
      const b = this.book(agent);
      if (checked.kind === 'stand_down') {
        for (const q of b.queue.splice(0)) this.end(b, q, 'cancelled', 'stood down');
        if (b.current) this.retire(b, 'cancelled', 'stood down');
        rec.stopping = b.stopping ?? null;
        b.current = rec;
      } else if (mode === 'queue' && b.current) {
        this.set(rec, 'queued'); b.queue.push(rec);
      } else {
        for (const q of b.queue.splice(0)) this.end(b, q, 'replaced', 'a newer order');
        if (b.current) this.retire(b, 'replaced', 'a newer order');
        b.current = rec;
      }
      return this.view(rec);
    });
  }

  /** The player changed target while bots are assisting. null clears it: they come back and follow. */
  focus({ lease_token: lease, target }) {
    if (target !== null && !(whole(target?.id, 1, 0xffffffff) && words(target?.name) && Object.keys(target).length === 2))
      refuse('bad-order', 'target is {id, name} or null', 400);
    let n = 0;
    for (const b of this.agents.values()) {
      const rec = b.current;
      if (rec?.kind !== 'assist' || rec.lease !== lease) continue;
      const before = rec.order.target_id ?? null;
      if (target) { rec.order.target_id = target.id; rec.order.target_name = target.name; }
      else { delete rec.order.target_id; delete rec.order.target_name; }
      if (before !== (target?.id ?? null)) rec.dropStep = true;
      n++;
    }
    return { assisting: n };
  }

  set(rec, state, detail = rec.detail) {
    if (rec.state !== state || rec.detail !== detail) rec.changed_at = this.now();
    rec.state = state; rec.detail = detail;
  }
  end(b, rec, state, detail) {
    this.set(rec, state, detail); rec.ended_at = this.now(); rec.step = null; rec.lease = null;
    b.past.unshift(rec);
    b.past = b.past.filter(r => this.now() - r.ended_at < KEPT_MS).slice(0, KEPT_PER_AGENT);
  }
  /** End the current order and leave its running step to be stopped before anything else starts. */
  retire(b, state, detail) {
    const rec = b.current;
    if (rec.step?.token) b.stopping = { give: rec.step.what === 'give' ? rec.order.item : null, token: rec.step.token, lease: rec.lease, since: this.now(), asked: false };
    b.current = null; this.end(b, rec, state, detail);
  }
  finish(b, state, detail) {
    this.retire(b, state, detail);
    // A failed step in a queue stops the queue: the next order usually assumed the last one worked.
    if (state === 'failed' || state === 'lease-ended')
      for (const q of b.queue.splice(0)) this.end(b, q, 'cancelled', `the order before it ${state === 'failed' ? 'failed' : 'lost its lease'}`);
    const next = b.queue.shift();
    if (next) { this.set(next, 'accepted'); next.seen_at = this.now(); b.current = next; }
  }

  view(rec) {
    return { order_id: rec.id, agent: rec.agent, kind: rec.kind, state: rec.state, detail: rec.detail,
             since: rec.at, changed_at: rec.changed_at, ...(rec.count ? { count: rec.count } : {}),
             ...(rec.order.name ?? rec.order.item ? { name: rec.order.name ?? rec.order.item } : {}), ...(rec.order.amount ? { amount: rec.order.amount } : {}),
             ...(rec.progress && LIVE_STATES.includes(rec.state) ? { progress: rec.progress } : {}), ...(rec.order.leader ? { leader: rec.order.leader } : {}),
             ...(rec.order.room ? { room: rec.order.room } : {}) };
  }
  /** What a client may show. No lease or control token is ever in it. */
  state(agent) {
    const b = this.agents.get(agent);
    if (!b) return { order: null, queued: [], recent: [] };
    return { order: b.current ? this.view(b.current) : null, queued: b.queue.map(r => this.view(r)), recent: b.past.slice(0, 5).map(r => this.view(r)) };
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const names = [...this.agents].filter(([, b]) => b.current || b.stopping).map(([a]) => a);
      if (!names.length) return;
      let world;
      try { world = await this.io.read(names); this.lastReadError = null; this.failedReads = 0; }
      catch (error) {
        // A broker that stalls is not a broker that is gone. Nothing new is sent until it answers.
        this.lastReadError = String(error?.message || error).slice(0, 160); this.failedReads++;
        if (this.failedReads >= 3) for (const a of names) { const r = this.agents.get(a).current; if (r) this.set(r, 'stuck', 'no word from the harness'); }
        return;
      }
      await Promise.all(names.map(agent => this.one(agent, world).catch(error => {
        const r = this.agents.get(agent).current;
        this.log(`[ally] ${agent}: ${error?.message || error}`);
        if (r) this.set(r, 'stuck', String(error?.message || error).slice(0, 160));
      })));
    } finally { this.ticking = false; }
  }

  scene(agent, world) {
    const look = world.looks?.[agent];
    if (!look || look.error || !look.room?.num || !sq(look.you)) return null;
    const row = list(world.fleet?.fleet).find(r => r?.agent === agent) ?? {};
    const vitals = look.vitals?.health ?? {};
    return { look, row, room: Number(look.room.num), me: sq(look.you), selfId: look.you.object_id,
             others: list(look.objects).filter(o => o && o.id !== look.you.object_id),
             health: Number.isFinite(vitals.value) && vitals.max > 0 ? vitals.value / vitals.max : null,
             character: row.character ?? null };
  }

  async one(agent, world) {
    const b = this.agents.get(agent), t = this.now();
    if (b.stopping) {
      if (!b.stopping.asked) {
        b.stopping.asked = true;
        if (b.stopping.give) await this.io.call('commander_give', { agent, action: 'cancel', item: b.stopping.give, lease_token: b.stopping.lease,
          server_host: this.io.server.host, server_port: this.io.server.port }).catch(() => null);
        else await this.io.call('cancel_action', { agent, control_token: b.stopping.token, lease_token: b.stopping.lease,
          server_host: this.io.server.host, server_port: this.io.server.port }).catch(() => null);
        b.stopping.at = this.now();
        return;
      }
      if (t - b.stopping.at < 700) return;      // the packet already on its way
      b.stopping = null;
    }
    const rec = b.current;
    if (!rec) return;
    if (world.health?.pid !== rec.pid) return this.finish(b, 'lease-ended', 'the harness restarted');
    if (world.control?.[agent]?.lease_state !== 'active')
      // Standing down is what an ended lease already did.
      return rec.kind === 'stand_down' ? this.finish(b, 'done', 'as you were')
        : this.finish(b, 'lease-ended', world.control?.[agent]?.blocked_reason ?? 'you no longer command them');
    const s = this.scene(agent, world);
    if (!s) { if (t - rec.seen_at > STALL_MS) this.set(rec, 'stuck', 'cannot see where they are'); return; }
    rec.seen_at = t;
    if (!rec.pos || rec.pos.room !== s.room || apart(rec.pos, s.me) > 0) { rec.pos = { ...s.me, room: s.room }; rec.moved_at = t; }
    if (rec.room !== s.room) { if (rec.room !== undefined && rec.going) rec.crossed = (rec.crossed ?? 0) + 1; rec.room = s.room; if (rec.going) this.way(rec, s, rec.going); }
    if (rec.dropStep) { rec.dropStep = false; if (await this.stopStep(b, rec)) return; }
    const limit = LIMIT_MS[rec.kind];
    if (limit && t - rec.at > limit) return this.finish(b, 'failed', 'it took too long');
    await this[`do_${rec.kind}`](b, rec, s, world);
  }

  // ---------------------------------------------------------------- steps
  async stopStep(b, rec) {
    if (!rec.step) return false;
    b.stopping = { give: rec.step.what === 'give' ? rec.order.item : null, token: rec.step.token, lease: rec.lease, since: this.now(), asked: false };
    rec.step = null;
    return true;
  }

  /** Send one call. Returns true once it is under way; false while the body is busy or the call was refused. */
  async start(b, rec, tool, args, step) {
    const token = tool === 'tactical_intent' ? args.order_id : `ally.${randomBytes(12).toString('hex')}`;
    try {
      const out = await this.io.call(tool, { ...args, agent: rec.agent, control_token: token, lease_token: rec.lease,
        server_host: this.io.server.host, server_port: this.io.server.port });
      rec.step = { ...step, tool, token, at: this.now(), started_at: out?.started_at ?? null };
      rec.moved_at = this.now(); rec.refusal = null; rec.busySince = null;
      return true;
    } catch (error) {
      const why = String(error?.message || error).slice(0, 200);
      if (/\bbusy\b|still walking|combat override/i.test(why)) {
        rec.busySince ??= this.now();
        if (this.now() - rec.busySince > BUSY_MS) { rec.busySince = null; rec.refusal = why; rec.tries++; }
        else this.set(rec, rec.state === 'stuck' ? 'stuck' : 'doing', 'finishing what they were doing');
      } else { rec.refusal = why; rec.tries++; }
      return false;
    }
  }
  walk(b, rec, s, to, detail) {
    this.set(rec, 'doing', detail);
    return this.start(b, rec, 'move_intent', { room: s.room, col: to.col, row: to.row, max_steps: 400 }, { what: 'walk', room: s.room, to });
  }
  binding(rec, s, world) {
    const wire = s.look.room_wire;
    if (!wire || !s.character) refuse('not-ready', 'waiting for the room to be identified');
    return { agent: rec.agent, fleet: this.io.fleet, broker_pid: world.health.pid, character: s.character, player_id: s.selfId,
             room: s.room, room_resource_id: wire.room_resource_id, room_security_u32: wire.room_security_u32 };
  }
  tactical(b, rec, s, world, action, target, detail) {
    this.set(rec, 'doing', detail);
    return this.start(b, rec, 'tactical_intent', { action, order_id: randomBytes(16).toString('hex'), binding: this.binding(rec, s, world), target },
      { what: action, room: s.room, target });
  }
  async tacticalState(rec) {
    const st = rec.step;
    try {
      return await this.io.call('tactical_status', { agent: rec.agent, order_id: st.token, started_at: st.started_at,
        control_token: st.token, lease_token: rec.lease, server_host: this.io.server.host, server_port: this.io.server.port });
    } catch (error) { return { state: 'gone', reason: String(error?.message || error).slice(0, 160) }; }
  }
  /** A walk is over when it arrived, or when nothing has moved for a while. */
  walkOver(rec, s, within = 1) {
    const st = rec.step, t = this.now();
    if (st?.what !== 'walk') return null;
    if (st.room !== s.room) return 'left';
    if (apart(s.me, st.to) <= within) return 'arrived';
    // Moving is not getting there: a body can circle a rise for minutes. No nearer for this long is over too.
    const left = apart(s.me, st.to);
    if (st.best === undefined || left < st.best) { st.best = left; st.best_at = t; }
    if (t - st.best_at > CIRCLING_MS) return 'circling';
    return t - Math.max(st.at, rec.moved_at ?? 0) > STALL_MS ? 'stalled' : null;
  }

  /** Which follower of that leader this is. Clients send one order for each bot, so the order alone cannot say. */
  place(rec) {
    let n = 0;
    for (const [agent, b] of this.agents) if (agent < rec.agent && b.current && same(b.current.order.leader, rec.order.leader)) n++;
    return n;
  }

  /** What a client shows of a journey. `going` stays until they arrive. */
  way(rec, s, room) {
    if (room === null || room === s.room) { rec.going = null; rec.progress = null; rec.crossed = 0; return ''; }
    rec.going = room;
    rec.progress = this.io.progress?.(s.room, s.look.room.name ?? null, room, rec.crossed ?? 0) ?? null;
    const p = rec.progress;
    return p?.left > 0 ? ` (${p.left} ${p.left === 1 ? 'room' : 'rooms'} to go)` : '';
  }

  /** Get to another room. Returns true when already there. */
  async toRoom(b, rec, s, world, room, name) {
    const far = this.way(rec, s, room);
    if (s.room === room) { if (rec.step?.what === 'travel') rec.step = null; return true; }
    if (rec.step?.what === 'travel') {
      const st = await this.tacticalState(rec);
      if (st.state === 'running') { this.set(rec, 'doing', `on the way, in ${s.look.room.name ?? s.room}${far}`); return false; }
      rec.step = null; rec.refusal = st.reason ?? `the journey ${st.state}`; rec.tries++;
    }
    if (rec.step) { await this.stopStep(b, rec); return false; }
    if (rec.tries >= STEP_TRIES) { this.finish(b, 'failed', rec.refusal ?? 'cannot get there'); return false; }
    const hazard = this.io.hazard(room);
    if (hazard) { this.finish(b, 'failed', `they will not go there: ${hazard}`); return false; }
    await this.tactical(b, rec, s, world, 'travel', { destination_room: room }, `setting out for ${name ?? `room ${room}`}`);
    return false;
  }
  async toSquare(b, rec, s, to, detail, within = 1) {
    const over = this.walkOver(rec, s, within);
    if (over === 'arrived' || !rec.step && apart(s.me, to) <= within) { rec.step = null; rec.tries = 0; return true; }
    if (over) {
      // A walk that stopped moving may still hold the body. Stop it before trying again.
      rec.tries = over === 'circling' ? Math.max(rec.tries + 1, STEP_TRIES - 1) : rec.tries + 1;   // one more go at it, not two
      rec.refusal = over === 'circling' ? 'the ground there turns them back' : walkReason(s.row); await this.stopStep(b, rec); return false;
    }
    if (rec.step) return false;
    if (rec.tries >= STEP_TRIES) return null;
    await this.walk(b, rec, s, to, detail);
    return false;
  }

  // ---------------------------------------------------------------- the orders
  async do_stand_down(b, rec) { this.finish(b, 'done', 'as you were'); }

  async do_go(b, rec, s, world) {
    const o = rec.order;
    if (!await this.toRoom(b, rec, s, world, o.room)) return;
    if (o.col === undefined) return this.finish(b, 'done', 'arrived');
    const there = await this.toSquare(b, rec, s, o, 'on the way');
    if (there) return this.finish(b, 'done', 'arrived');
    if (there === null && apart(s.me, o) <= CLOSE_ENOUGH) return this.finish(b, 'done', 'as close as they can get');
    if (there === null) this.finish(b, 'failed', rec.refusal ?? 'cannot reach that spot');
  }

  async do_hold(b, rec, s, world) {
    const o = rec.order;
    rec.post ??= { room: o.room ?? s.room, col: o.col ?? s.me.col, row: o.row ?? s.me.row };
    if (!await this.toRoom(b, rec, s, world, rec.post.room)) return;
    const there = await this.toSquare(b, rec, s, rec.post, 'taking position');
    if (there) this.set(rec, 'doing', 'holding here');
    if (there === null) { this.set(rec, 'stuck', 'cannot get back to the spot'); if (this.now() - (rec.moved_at ?? 0) > 20_000) rec.tries = 0; }
  }

  leaderIn(rec, s) { return s.others.find(o => o.is_player !== false && same(o.name, rec.order.leader)) ?? null; }

  async do_follow(b, rec, s, world) {
    const o = rec.order, t = this.now();
    if (same(s.character, o.leader)) return this.finish(b, 'failed', 'they cannot follow themselves');
    const leader = this.leaderIn(rec, s);
    if (leader && sq(leader)) {
      rec.lead = { ...sq(leader), room: s.room, at: t }; this.way(rec, s, null);
      if (rec.step?.what === 'travel') { await this.stopStep(b, rec); return; }
      const gap = apart(s.me, rec.lead), over = this.walkOver(rec, s, 0);
      if (over === 'stalled' || over === 'circling') { rec.tries++; rec.waitUntil = t + 2_000 * Math.min(rec.tries, 5); await this.stopStep(b, rec); return; }
      if (over) { rec.step = null; rec.tries = 0; }
      if (rec.step) {
        // He moved on while they walked: aim again, but not on every step he takes.
        if (gap > FOLLOW_NEAR && apart(rec.step.to, rec.lead) > FOLLOW_FAR && t - rec.step.at > 1_000) await this.stopStep(b, rec);
        return;
      }
      if (gap <= FOLLOW_NEAR + 1) { rec.tries = 0; this.set(rec, 'doing', 'with you'); return; }
      if (t < (rec.waitUntil ?? 0)) { if (rec.tries >= STEP_TRIES) this.set(rec, 'stuck', 'cannot reach you from here'); return; }
      const to = followSquare(rec.lead, this.place(rec), s.me, (c, r) => this.io.walkable(s.room, c, r));
      if (to) await this.walk(b, rec, s, to, 'coming');
      if (rec.tries >= STEP_TRIES) this.set(rec, 'stuck', rec.refusal ?? 'cannot reach you from here');
      return;
    }
    // Out of sight. A fleet character's room is known; anybody else took the nearest door.
    const known = list(world.fleet?.fleet).find(r => same(r?.character, o.leader));
    const room = Number(known?.room_num) || Number(list(world.people).find(p => same(p?.character, o.leader))?.room?.num) || null;
    if (room && room !== s.room) { rec.lost = null; return void await this.chase(b, rec, s, world, room); }
    if (rec.step?.what === 'travel') return void await this.chase(b, rec, s, world, rec.step.target.destination_room);
    if (!rec.lead) { this.set(rec, 'stuck', `cannot see ${o.leader}`); return; }
    if (rec.lead.room === s.room && t - rec.lead.at > LOST_SIGHT_MS && !rec.lost) {
      const { exits = [], rows = null, cols = null } = this.io.exits(s.room) ?? {};
      rec.lost = { from: s.room, to: exitTakenFrom(exits, rec.lead, { rows, cols })?.to ?? null };
      if (rec.lost.to) return void await this.chase(b, rec, s, world, rec.lost.to);
    }
    if (rec.lost?.to && rec.lost.to === s.room) rec.lead = { ...rec.lead, room: s.room, at: t };
    this.set(rec, 'stuck', 'lost sight of you');
  }
  async chase(b, rec, s, world, room) {
    if (rec.tries >= STEP_TRIES) { this.set(rec, 'stuck', rec.refusal ?? 'cannot follow you there'); if (this.now() - rec.changed_at > 20_000) rec.tries = 0; return; }
    const hazard = this.io.hazard(room);
    if (hazard) { this.set(rec, 'stuck', `will not follow there: ${hazard}`); return; }
    await this.toRoom(b, rec, s, world, room, 'you');
  }

  creature(s, test) {
    return s.others.filter(o => o.is_player === false && list(o.can).includes('attack') && sq(o) && test(o))
      .sort((a, b) => apart(s.me, sq(a)) - apart(s.me, sq(b)) || a.id - b.id);
  }
  /** Fight one creature to its end. Returns 'gone' | 'failed' | null while it goes on. */
  async fight(b, rec, s, world, target) {
    if (rec.step?.what === 'attack') {
      if (!s.others.some(o => o.id === rec.step.target.object_id)) {
        rec.fightGone ??= this.now();
        if (this.now() - rec.fightGone < 700) return null;    // one missed frame is not a death
        rec.fightGone = null; rec.step = null; rec.tries = 0; return 'gone';
      }
      rec.fightGone = null;
      const st = await this.tacticalState(rec);
      if (st.state === 'running') return null;
      rec.step = null; rec.refusal = st.reason ?? 'the fight was broken off';
      return 'failed';
    }
    if (rec.step) { await this.stopStep(b, rec); return null; }
    if (s.health !== null && s.health <= LOW_HEALTH) { rec.refusal = 'too badly hurt to fight'; return 'failed'; }
    const before = rec.tries;
    await this.tactical(b, rec, s, world, 'attack', { object_id: target.id, name: target.name }, `attacking the ${target.name}`);
    return rec.tries > before ? 'failed' : null;
  }

  async do_attack(b, rec, s, world) {
    const o = rec.order;
    const target = this.creature(s, x => x.id === o.target_id && same(x.name, o.name))[0];
    if (!target && rec.step?.what !== 'attack')
      return this.finish(b, 'failed', s.room === o.room ? `the ${o.name} is not there` : 'they are no longer in that room');
    const r = await this.fight(b, rec, s, world, target);
    if (r === 'gone') return this.finish(b, 'done', `the ${o.name} is gone`);
    if (r === 'failed') this.finish(b, 'failed', rec.refusal);
  }

  async do_attack_all(b, rec, s, world) {
    const o = rec.order, t = this.now();
    rec.home ??= s.room;
    if (s.room !== rec.home) return this.finish(b, 'failed', 'they left the room');
    const near = this.creature(s, x => same(x.name, o.name) && (rec.skip.get(x.id) ?? 0) < 2);
    if (near.length || rec.step?.what === 'attack') {
      rec.none = null;
      const target = near[0], hitting = rec.step?.target?.object_id ?? target?.id;
      const r = await this.fight(b, rec, s, world, target);
      if (r === 'gone') { rec.count++; this.set(rec, 'doing', `${rec.count} down`); }
      if (r === 'failed') {
        if (s.health !== null && s.health <= LOW_HEALTH) return this.finish(b, 'failed', 'too badly hurt to fight');
        rec.skip.set(hitting, (rec.skip.get(hitting) ?? 0) + 1);
      }
      return;
    }
    rec.none ??= t;
    if (t - rec.none < NONE_LEFT_MS) { this.set(rec, 'doing', 'looking for more'); return; }
    if (rec.count) return this.finish(b, 'done', `${rec.count} down, none left`);
    this.finish(b, 'failed', rec.skip.size ? rec.refusal ?? `cannot reach any ${o.name}` : `there is no ${o.name} here`);
  }

  async do_assist(b, rec, s, world) {
    const o = rec.order;
    if (o.target_id !== undefined) {
      const target = this.creature(s, x => x.id === o.target_id && same(x.name, o.target_name))[0];
      if (target || rec.step?.what === 'attack') {
        const r = await this.fight(b, rec, s, world, target);
        if (r === 'gone') { rec.count++; delete o.target_id; delete o.target_name; }
        if (r === 'failed') { this.set(rec, 'stuck', rec.refusal); delete o.target_id; delete o.target_name; }
        return;
      }
    } else if (rec.step?.what === 'attack') { await this.stopStep(b, rec); return; }
    await this.do_follow(b, rec, s, world);
  }

  // One item. Returns 'got' | 'failed' | null.
  async fetchItem(b, rec, s, id) {
    const lying = s.others.find(o => o.id === id);
    if (rec.step?.what === 'take') {
      if (!lying) { rec.step = null; return 'got'; }
      // The job's own end, once this step's job is the one the row speaks of. Else: standing still too long.
      const why = this.now() - rec.step.at > JOB_SHOWS_MS && !s.row.busy && same(s.row.last_action, `take ${id} in room ${s.room}`)
        ? takeReason(s.row.failed) : null;
      if (!why && this.now() - Math.max(rec.step.at, rec.moved_at ?? 0) < STALL_MS) return null;
      if (await this.stopStep(b, rec)) { rec.refusal = why ?? 'could not pick it up'; return 'failed'; }
    }
    if (rec.step) { await this.stopStep(b, rec); return null; }
    if (!lying) return 'failed';
    this.set(rec, 'doing', `fetching the ${lying.name}`);
    const before = rec.tries;
    await this.start(b, rec, 'context_intent', { room: s.room, action: 'take', target: id }, { what: 'take', room: s.room, target: { object_id: id } });
    return rec.tries > before ? 'failed' : null;
  }
  async do_take(b, rec, s) {
    const o = rec.order;
    if (s.room !== o.room) return this.finish(b, 'failed', 'they are no longer in that room');
    if (!rec.step && !s.others.some(x => x.id === o.target_id)) return this.finish(b, 'failed', 'it is not there any more');
    const r = await this.fetchItem(b, rec, s, o.target_id);
    // "Gone from the floor" is what can be seen here. Somebody else may have been quicker.
    if (r === 'got') return this.finish(b, 'done', 'picked up, or somebody was quicker');
    // A walk turned back once often gets there from where it stopped.
    if (r === 'failed') {
      rec.misses = (rec.misses ?? 0) + 1;
      if (rec.misses >= STEP_TRIES) this.finish(b, 'failed', rec.refusal ?? 'could not pick it up');
    }
  }
  async do_take_all(b, rec, s) {
    const o = rec.order, t = this.now();
    rec.home ??= s.room;
    if (s.room !== rec.home) return this.finish(b, 'failed', 'they left the room');
    const claimed = this.claimed(rec);
    if (claimed.size && s.others.some(x => claimed.has(x.id) && same(x.name, o.name))) rec.shared = true;
    const lying = s.others.filter(x => list(x.can).includes('get') && sq(x) && same(x.name, o.name) &&
        !claimed.has(x.id) && (rec.skip.get(x.id) ?? 0) < 2)
      .sort((a, c) => apart(s.me, sq(a)) - apart(s.me, sq(c)) || a.id - c.id);
    const id = rec.step?.target?.object_id ?? lying[0]?.id;
    if (id !== undefined) {
      rec.none = null;
      // Claimed before the request goes out, and still claimed after it is gone: another bot's view of the
      // floor runs a moment behind, and it would go for, and count, an item that is already in a pack.
      this.claims.set(id, { rec, at: t });
      const r = await this.fetchItem(b, rec, s, id);
      if (r === 'got') { rec.count++; this.set(rec, 'doing', `${rec.count} so far`); }
      if (r === 'failed') { rec.skip.set(id, (rec.skip.get(id) ?? 0) + 1); this.claims.delete(id); }
      return;
    }
    rec.none ??= t;
    if (t - rec.none < NONE_LEFT_MS) { this.set(rec, 'doing', 'looking for more'); return; }
    if (rec.count) return this.finish(b, 'done', `${rec.count} fetched, none left`);
    if (rec.shared && !rec.skip.size) return this.finish(b, 'done', 'the others got them all');
    this.finish(b, 'failed', rec.skip.size ? rec.refusal ?? 'could not pick any up' : `there is no ${o.name} on the floor`);
  }
  /** Items other bots are walking to, or picked up a moment ago. */
  claimed(rec) {
    const ids = new Set(), t = this.now();
    for (const [id, c] of this.claims) {
      if (t - c.at > CLAIM_MS) this.claims.delete(id);
      else if (c.rec !== rec) ids.add(id);
    }
    return ids;
  }

  async do_cast(b, rec, s) {
    const o = rec.order, t = this.now();
    if (rec.step) {
      // Meridian answers a cast in words to the caster. Here only the end of the job can be seen.
      if (t - rec.step.at < GRACE_MS || s.row.busy) return;
      if (s.row.failed) return this.finish(b, 'failed', String(s.row.failed).slice(0, 160));
      const caught = await this.safetyCaught(rec);
      if (caught) return this.finish(b, 'failed', caught);
      return this.finish(b, 'done', `${o.spell} was cast`);
    }
    if (s.room !== o.room) return this.finish(b, 'failed', 'they are no longer in that room');
    if (rec.tries) return this.finish(b, 'failed', rec.refusal);
    this.set(rec, 'doing', `casting ${o.spell}`);
    rec.heard = o.target_id === undefined ? null : await this.hear(rec, null, 1);
    await this.start(b, rec, 'context_intent', { room: s.room, action: 'cast', spell: o.spell,
      ...(o.target_id === undefined ? {} : { target: o.target_id }) }, { what: 'cast', room: s.room });
  }

  // Their safety speaks to THEM, so the commander is told what they heard. Only for a cast at something,
  // the one order here that can be aimed at a person.
  async hear(rec, since, wait) {
    return this.io.call('wait_for_event', { agent: rec.agent, kinds: ['message'], timeout_ms: wait,
      ...(since === null ? {} : { since }) }).catch(() => null);
  }
  async safetyCaught(rec) {
    if (!Number.isFinite(rec.heard?.cursor)) return null;
    const got = await this.hear(rec, rec.heard.cursor, 400);
    const text = list(got?.events).map(e => String(e?.text ?? '')).find(x => SAFETY_WORDS.test(x));
    return text ? `their safety stopped it: ${text.replace(/\s+/g, ' ').trim().slice(0, 200)}` : null;
  }

  // BRING ME THAT. They come as for `follow`, then put exactly that in a trade window: the player takes it, as
  // from any person. "You have it" is said when it left their pack, never because the window closed.
  async do_bring(b, rec, s, world) {
    const o = rec.order, t = this.now(), amount = o.amount ?? 1, st = rec.step;
    const give = (action, more = {}) => this.io.call('commander_give', { agent: rec.agent, action, item: o.item, ...more, lease_token: rec.lease,
      server_host: this.io.server.host, server_port: this.io.server.port });
    if (st?.what === 'give') {
      if (t - (st.asked ?? 0) < 900) return;
      st.asked = t;
      const got = await give('status').catch(error => { rec.refusal = String(error?.message || error).slice(0, 160); return null; });
      if (!got) return;
      if (got.held <= st.held - amount) { rec.step = null; return this.finish(b, 'done', 'you have it'); }
      if (got.trade) st.open = true;
      const closed = !got.trade && (st.open || t - st.at > TRADE_SHOWS_MS);
      // The pack's own news of a trade can come a moment after the window has closed.
      if (closed) { st.closed ??= t; if (t - st.closed > 2_000) { rec.step = null; this.finish(b, 'failed', 'you did not take it'); } return; }
      if (t - st.at > OFFER_MS) this.finish(b, 'failed', 'you did not take it');        // retire() takes the offer back
      return;
    }
    const leader = this.leaderIn(rec, s);
    if (leader && sq(leader) && apart(s.me, sq(leader)) <= GIVE_NEAR) {
      if (rec.step) { await this.stopStep(b, rec); return; }
      this.way(rec, s, null);
      const what = `offering you ${amount} ${o.item}`;
      let got;
      try { got = await give('offer', { to_id: leader.id, to_name: leader.name, amount }); }
      catch (error) {
        rec.refusal = String(error?.message || error).slice(0, 160); rec.gives = (rec.gives ?? 0) + 1;
        if (rec.gives >= 10) return this.finish(b, 'failed', rec.refusal);
        this.set(rec, 'doing', /busy/.test(rec.refusal) ? 'finishing what they were doing' : 'coming'); return;
      }
      if (got.refused === 'none') return this.finish(b, 'failed', `no longer has ${o.item}`);
      if (got.refused === 'few') return this.finish(b, 'failed', `has only ${got.held} ${o.item}`);
      if (got.refused === 'worn') return this.finish(b, 'failed', 'it is worn; take it off first');
      rec.step = { what: 'give', tool: 'commander_give', token: `ally.${randomBytes(12).toString('hex')}`, at: t, held: got.held };
      this.set(rec, 'doing', what);
      return;
    }
    await this.do_follow(b, rec, s, world);
    if (b.current !== rec) return;
    if (rec.state === 'doing' && !rec.going) this.set(rec, 'doing', 'coming');
    if (rec.state !== 'stuck') { rec.lostAt = null; return; }
    rec.lostAt ??= t;
    if (t - rec.lostAt > 30_000) this.finish(b, 'failed', 'cannot reach you');
  }

  async do_rest(b, rec, s) {
    if (rec.resting) { this.set(rec, 'doing', 'resting'); return; }
    if (rec.step) { if (this.now() - rec.step.at > GRACE_MS && !s.row.busy) { rec.resting = true; rec.step = null; this.set(rec, 'doing', 'resting'); } return; }
    if (rec.tries >= STEP_TRIES) return this.finish(b, 'failed', rec.refusal);
    this.set(rec, 'doing', 'sitting down');
    await this.start(b, rec, 'context_intent', { room: s.room, action: 'rest_here', col: s.me.col, row: s.me.row }, { what: 'rest', room: s.room });
  }
}

// ---------------------------------------------------------------- the roster a client shows
const part = v => Number.isFinite(v?.value) ? { value: v.value, max: Number.isFinite(v.max) ? v.max : null } : null;

/** One row for each ally: who, where, how they are, what they are doing, and what is wrong. */
// A picture older than this says nothing about how somebody is now.
export const OLD_VITALS_MS = 10_000;
export function allyRoster(world, orders = null, { agents = world.agents ?? [], people = new Set(), now = Date.now() } = {}) {
  const asked = new Map(list(world.people).map(p => [p.agent, p]));
  const rows = agents.map(agent => {
    const look = world.looks?.[agent], row = list(world.fleet?.fleet).find(r => r?.agent === agent) ?? {};
    const control = world.control?.[agent] ?? {};
    const seen = !!look && !look.error && !!look.room?.num;
    const person = people.has(agent) || asked.has(agent) || /played by a local/i.test(control.blocked_reason ?? '');
    const p = asked.get(agent) ?? null, at = p?.seen_at ?? world.seen_at?.[agent] ?? null, age = Number.isFinite(at) ? Math.max(0, now - at) : null;
    // What a person did not share is not shown, and what is old is not shown as if it were now.
    const v = person && world.people ? p?.vitals ?? {} : seen && (age === null || age <= OLD_VITALS_MS) ? look.vitals ?? {} : {};
    const health = part(v.health);
    const mine = orders?.state(agent) ?? { order: null, queued: [], recent: [] };
    const o = p ? { order: p.order ?? null, queued: [], recent: [...list(p.recent), ...mine.recent].slice(0, 5) } : mine;
    const alerts = [];
    if (!seen) alerts.push({ kind: 'lost', text: 'no contact' });
    if (health && health.max > 0 && health.value <= 0) alerts.push({ kind: 'dead', text: 'has died' });
    else if (health && health.max > 0 && health.value / health.max <= LOW_HEALTH) alerts.push({ kind: 'hurt', text: 'badly hurt' });
    if (o.order?.state === 'stuck') alerts.push({ kind: 'stuck', text: o.order.detail ?? 'stuck' });
    else if (row.stalled || row.needs_operator) alerts.push({ kind: 'stuck', text: 'needs help' });
    return { agent, character: row.character ?? null, driver: person ? 'person' : seen ? 'bot' : 'offline',
      room: seen ? { num: look.room.num, name: look.room.name ?? null } : null, at: seen ? sq(look.you) : null,
      object_id: seen ? look.you?.object_id ?? null : null,
      health, mana: part(v.mana), vigor: part(v.vigor),
      activity: typeof row.activity === 'string' ? row.activity.slice(0, 120) : null,
      command: control.lease_state ?? 'blocked', ...(control.blocked_reason ? { cannot_command: String(control.blocked_reason).slice(0, 160) } : {}),
      seen_at: at, age_ms: age, askable: p?.askable === true, shared: person ? p?.shared ?? { pack: false, vault: false, abilities: false, vitals: false } : null,
      paused_work: world.paused_work?.[agent] ?? null,
      order: o.order, queued: o.queued, recent: o.recent, alerts };
  });
  // Everybody else who takes orders or shares something: a fleet character played by a person, a bridge player.
  for (const p of list(world.people)) {
    if (agents.includes(p.agent) || !(p.askable || Object.values(p.shared ?? {}).some(Boolean))) continue;
    const v = p.vitals ?? {}, health = part(v.health);
    rows.push({ agent: p.agent, character: p.character ?? null, driver: 'person', room: p.room ?? null, at: p.at ?? null, object_id: p.object_id ?? null,
      health, mana: part(v.mana), vigor: part(v.vigor), activity: p.activity ?? null, command: 'blocked', cannot_command: 'a person plays them; they are asked',
      seen_at: p.seen_at ?? null, age_ms: Number.isFinite(p.seen_at) ? Math.max(0, now - p.seen_at) : null, askable: p.askable === true, shared: p.shared ?? null, paused_work: null,
      order: p.order ?? null, queued: [], recent: list(p.recent),
      alerts: health && health.max > 0 && health.value / health.max <= LOW_HEALTH ? [{ kind: health.value <= 0 ? 'dead' : 'hurt', text: health.value <= 0 ? 'has died' : 'badly hurt' }] : [] });
  }
  return rows;
}
