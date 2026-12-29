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
import { leaderWord } from './m59-faculty-claim.mjs';
import { plain } from './m59-plain-words.mjs';
import { createAlerts } from './m59-ally-alerts.mjs';
import { circleWords, goesAfter } from './m59-ally-circle.mjs';
import { createTalkLog, spokenOrders } from './m59-ally-talk.mjs';
import { errandOrders } from './m59-ally-errand.mjs';
import { MORE_FIELDS, MORE_KINDS, MORE_SHAPES, PERSON_SHAPES, SIDE_KINDS, moreOrders, moreRules, purseOf, titleOf, whereTo } from './m59-ally-kinds.mjs';
import { stanceOrders } from './m59-ally-stance.mjs';

export const ALLY_ORDERS_SCHEMA = 'm59-ally-orders/1';
export const ORDER_KINDS = Object.freeze([
  'go', 'hold', 'follow', 'assist', 'attack', 'attack_all', 'take', 'take_all', 'cast', 'rest', 'bring', 'safety', 'stand_down', ...MORE_KINDS,
]);
/**
 * What clients are told this harness can do (`order_kinds`). A kind stands here once it was seen to work on a real server,
 * not when it is only accepted. M59_ALLY_ALL_KINDS=1 lists the rest too, for labs and for clients being built.
 */
const PROVEN = new Set(['retreat', 'stance', 'say', 'equip', 'unequip', 'use', 'eat', 'receive', 'errand', 'formation', 'support']);
export const LISTED_KINDS = Object.freeze(ORDER_KINDS.filter(k => process.env.M59_ALLY_ALL_KINDS === '1' || !MORE_KINDS.includes(k) || PROVEN.has(k)));
export const LIVE_STATES = Object.freeze(['queued', 'accepted', 'doing', 'stuck']);
export const MAX_QUEUE = 8;

const KEPT_MS = 10 * 60_000, KEPT_PER_AGENT = 20;
const STALL_MS = 5_000;          // no movement for this long and a walk is over
const BUSY_MS = 12_000;          // how long to wait for the body to come free
const NONE_LEFT_MS = 5_000;      // "all of those" is done when none was seen for this long
const LOST_SIGHT_MS = 1_500;
const FOLLOW_NEAR = 2;
const WHERE_MS = 1_500;          // how old the answer to "where is he" may be
const LOST_WAY_MS = 3_000;       // a follower no nearer for this long takes the leader's own way instead
const NO_WAY = /illusion wall|one-way drop/i;    // the harness is sure of these; "no route" alone may be a room it has not made out yet
const SAFETY_MS = 600_000;       // the bot's own keeper has the body, to keep it alive or to rest it: the order waits this long
const SAFETY_ASK_MS = 2_000;     // and asks this often whether it is over
const REAIM_MS = 700;            // a follower's walk is aimed again at most this often
const REAIM_FAR_MS = 3_000;      // and this often while he is still far from the last aim: each new aim costs a stride
const REAIM_CLOSE = 5;
const STALE_ROOM_MS = 5_000;     // the fleet still names this room though the leader is out of sight: he is between two rooms
const STILL_MS = 30_000;         // on a journey and within ROAM squares of one spot for this long: said
const STILL_END_MS = 90_000;     // and for this long: that journey is stopped, and set out on again
const LOST_MS = 90_000;          // on a journey, always moving, and in no room it had not been in for this long: said
const LOST_END_MS = 150_000;     // and for this long: there is no way on there for it, and the next try would walk the same floor
const ROAM = 4;                  // a walker that circles moves all the time and gets nowhere
const LIMIT_MS = { go: 45 * 60_000, attack: 3 * 60_000, take: 2 * 60_000, cast: 60_000, bring: 45 * 60_000, support: 10 * 60_000, equip: 60_000, unequip: 60_000, use: 60_000, eat: 60_000, errand: 60 * 60_000 };
const OFFER_MS = 60_000;         // how long an offer stays open for the player to take
const TRADE_SHOWS_MS = 4_000;    // a new offer is on the table by then
const GIVE_NEAR = 3;
const CIRCLING_MS = 12_000;      // moving, but no nearer the spot for this long
const CLAIM_MS = 6_000;          // renewed every tick while a bot is still fetching the item
const CLOSE_ENOUGH = 3;          // squares: near enough when the spot itself cannot be reached
const STEP_TRIES = 3;
// Why the lease ended. What the bot is at now is no reason for it: after a hand-back it goes about its own business at once.
const leaseOver = c => !c?.lead_lost && /owner is|already inert|\bis busy\b/i.test(c?.blocked_reason ?? '') ? 'you no longer command them' : plain(c?.lead_lost ?? c?.blocked_reason, 'you no longer command them');
const MOVING = new Set(['walk', 'travel']);     // steps the harness turns into one another without a stop between
const LEADS_MS = 3_000;
const CAST_SHOWS_MS = 4_000;     // a cast nobody can account for after this long is said to be that
/** The bot is through a door and one of the two sides has not heard yet. Nothing was refused; it is asked again. */
const BETWEEN_ROOMS = /session is in room \d+, not \d+|room mismatch: expected|room generation changed|room wire identity changed/;
/** A step that ended for one of these may work from where it stopped; the server's own no will not change. */
// Out of the game for some seconds (to live, or restarting), or a new keeper that knows of no lead: the next heartbeat says which.
const OUT_OF_TOUCH = /owner is keeper\b|not in game|no running keeper|lost the running keeper|ECONN|fetch failed|socket hang up|(?:stable room number|live room object id) is unavailable|keeper identity could not be verified/i;
const SELF_CARE = /^(?:resting at a wall|seeing to their own safety)/;      // how an order says that it waits for that
const NO_ROUTE_NOW = /no route the mover can walk/;           // to where the creature stands just now, in this very room
const AGAIN_MS = 1_500;
const TOO_LOW = /health is unknown or at\/below 35%/;      // a fight stopped by itself; its keeper takes the bot a moment later
const OWN_SAFETY = /owner is (?:inert|combat)\b/i;      // the lease holds, the keeper has the body just now
const IN_THE_WAY = /something is (?:standing )?in the way|ground there|cannot get to it|too long/;
/** Why an item stayed on the floor: the server's words when it has some. */
const takeReason = failed => {
  const why = typeof failed === 'string' ? failed.trim() : '';
  if (!why) return null;
  return /^[a-z_]+$/.test(why) || /geometry|approach|get there/.test(why) ? 'they cannot get to it' : `could not pick it up: ${plain(why, 'something stopped them')}`;
};
export const LOW_HEALTH = 0.35;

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
  safety: [['on'], []],
  stand_down: [[], []],
  ...MORE_SHAPES,
};
const FIELD = {
  room: v => whole(v), col: v => whole(v, 1, 4096), row: v => whole(v, 1, 4096),
  target_id: v => whole(v, 1, 0xffffffff), leader: v => words(v), name: v => words(v),
  target_name: v => words(v), spell: v => words(v, 120), item: v => words(v), amount: v => whole(v, 1, 100_000), on: v => typeof v === 'boolean', ...MORE_FIELDS,
};

/** `person`: the few shapes only a person is asked (m59-person-orders.mjs has the last word on those). */
export function checkOrder(order, { person = false } = {}) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) refuse('bad-order', 'an order is an object', 400);
  const { kind, ...fields } = order;
  const shape = person && PERSON_SHAPES[kind] || SHAPES[kind];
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
  const wrong = moreRules(kind, fields);
  if (wrong) refuse('bad-order', wrong, 400);
  return { kind, ...fields };
}

/** Where follower number `index` stands: the rings of squares round the leader, never his own. */
export function followSquare(leader, index, me, walkable) {
  const ring = [];
  for (const r of [1, 2, 3]) for (let dc = -r; dc <= r; dc++) for (let dr = -r; dr <= r; dr++)
    if (Math.max(Math.abs(dc), Math.abs(dr)) === r) ring.push({ col: leader.col + dc, row: leader.row + dr, r });
  let open = ring.filter(p => p.col >= 1 && p.row >= 1 && walkable(p.col, p.row));
  const near = open.filter(p => p.r <= FOLLOW_NEAR);      // the outer ring only when the inner two are full
  if (near.length > index) open = near;
  if (!open.length) return null;
  // Nearest first, so nobody walks round the leader to reach "his" place; the index keeps two
  // followers standing together from choosing one square.
  open.sort((a, b) => apart(a, me) - apart(b, me) || a.r - b.r || a.col - b.col || a.row - b.row);
  const { col, row } = open[index % open.length];
  return { col, row };
}

/**
 * The next square of the leader's own way, for a follower the straight walk did not bring to him. He walked it, so
 * it is open ground; a plan over the map may cut across a ridge nobody can stand on. From the square of his way
 * nearest the follower, up to AHEAD squares on. Null when his way does not come near, or leads no further.
 */
const TRAIL_MAX = 60, TRAIL_AHEAD = 3, TRAIL_NEAR = 6;
export function trailSquare(trail, me) {
  let at = -1, best = TRAIL_NEAR + 1;
  trail.forEach((p, i) => { const d = apart(p, me); if (d <= best) { best = d; at = i; } });   // the later one of two as near
  if (at < 0) return null;
  const to = trail[best > 1 ? at : Math.min(trail.length - 1, at + TRAIL_AHEAD)];
  return apart(to, me) > 0 && to !== trail.at(-1) ? { col: to.col, row: to.row } : null;
}

/** The room of a character by name, bot or person, or null. */
const roomOf = (world, name) => Number(list(world?.fleet?.fleet).find(r => same(r?.character, name))?.room_num) ||
  Number(list(world?.people).find(p => same(p?.character, name))?.room?.num) || null;

export class AllyOrders {
  /**
   * io.read(agents)          -> the broker's aggregate read (looks, fleet, control, spells, health)
   * io.call(tool, args)      -> one broker tool
   * io.fleet, io.server      -> exact fleet name and {host, port}
   * io.walkable(room,col,row)-> boolean; unknown rooms answer true and the broker decides
   * io.steps(room,col,row,toCol,toRow) -> can that one step be made on foot (optional)
   * io.exits(room)           -> {exits, rows, cols} from the static map, for "which door did he take"
   * io.hazard(room)          -> a reason never to go there, or null
   * io.everybody()           -> the same read without naming anybody: where a leader is who has no order here (optional)
   * io.hears(agent, since)   -> {seq, heard_by, messages}: what it heard after that; the newest place for null (optional)
   * io.leads()               -> [{agent, lease, pid, owner}]: leases taken through here, for spoken orders (optional)
   * io.havens(room), io.safe(room), io.shelter(room), io.roomName(room) -> safe rooms by nearness; is it one; spots
   *                             in it that nothing reaches; its name (optional: without them retreat needs a room)
   * io.monster(name)         -> true for one of Meridian's monsters (optional: without it no stance strikes)
   * io.market                -> createMarket() of m59-ally-errand.mjs (optional: without it no errands)
   * io.progress(here, name, to, crossed) -> how far a traveller is, for the client's line (optional)
   */
  constructor(io, { now = Date.now, log = () => {} } = {}) {
    this.io = io; this.now = now; this.log = log;
    this.agents = new Map();       // agent -> { current, queue, past, lease }
    this.claims = new Map();       // item id -> { rec, at }: who is fetching it, or just did
    this.ears = new Map(); this.answers = [];      // agent -> where in its hearing we are; answers that wait for their order
    this.targets = new Map(); this.headings = new Map(); this.helped = new Map();
    this.alerts = createAlerts(); this.talk = createTalkLog();
    this.names = new Map(); this.others = []; this.played = new Map();      // agent -> name; people and their orders; agent -> when a person last played it
    this.ticking = false; this.lastReadError = null; this.failedReads = 0;
  }

  book(agent) {
    if (!this.agents.has(agent)) this.agents.set(agent, { current: null, queue: [], past: [], aside: [] });
    return this.agents.get(agent);
  }
  get active() { return [...this.agents.values()].some(b => b.current || b.aside.length || b.stance || b.guard) || this.answers.length > 0 || !!this.io.hears && this.leads().size > 0; }

  /** One sentence to one or more bots. Returns a receipt for each. */
  submit({ id, agents, order, lease_token: one, leases = null, broker_pid: pid, mode = 'replace' }) {
    const checked = checkOrder(order);
    if (!words(id, 80)) refuse('bad-order', 'an order needs an id', 400);
    if (!['replace', 'queue'].includes(mode)) refuse('bad-order', 'mode is replace or queue', 400);
    const leaseOf = agent => leases ? leases[agent] : one;
    if (list(agents).some(a => !words(leaseOf(a), 200) || leaseOf(a).length < 8) || !words(one ?? 'by-agent', 200)) refuse('bad-order', 'an order needs the commander lease_token', 400);
    if (!whole(pid)) refuse('bad-order', 'an order needs broker_pid', 400);
    if (!Array.isArray(agents) || !agents.length || agents.length > 40 || new Set(agents).size !== agents.length ||
        agents.some(a => !/^[A-Za-z0-9_-]{1,64}$/.test(a ?? ''))) refuse('bad-order', 'agents must be 1-40 different names', 400);
    if (mode === 'queue')
      for (const agent of agents) if (this.book(agent).queue.length >= MAX_QUEUE) refuse('queue-full', `${agent} already has ${MAX_QUEUE} orders waiting`);
    const ring = this.circle(checked, agents.map(a => this.names.get(a)));
    if (ring) refuse('bad-target', ring);
    const at = this.now();
    return agents.map((agent, index) => {
      const lease = leaseOf(agent);
      const rec = { id, agent, kind: checked.kind, order: { ...checked }, lease, pid, state: 'accepted', detail: null,
                    at, changed_at: at, step: null, tries: 0, seen_at: at, count: 0, skip: new Map() };
      if (checked.kind === 'formation') { rec.place = (checked.first_place ?? 1) + index; rec.places = (checked.first_place ?? 1) + agents.length - 1; rec.facing = checked.facing ?? this.facingOf(checked.leader); }
      const b = this.book(agent);
      if (b.lead && b.lead.lease !== lease) this.endLead(b);
      b.lead = { seen_at: this.now(), ...b.lead, agent, lease, pid, leader: checked.leader ?? b.lead?.leader ?? null };
      // A switch, not a task: whatever they are doing goes on.
      if (SIDE_KINDS.includes(checked.kind)) { b.aside.push(rec); return this.view(rec); }
      if (checked.kind === 'stand_down') {
        for (const q of b.queue.splice(0)) this.end(b, q, 'cancelled', 'stood down');
        if (b.current) this.retire(b, 'cancelled', 'stood down');
        rec.stopping = b.stopping ?? null; b.stance = null;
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

  /** Names, and what people were asked to do, from any read of the harness. */
  learn(world) {
    for (const r of list(world?.fleet?.fleet)) if (r?.agent && r.character) this.names.set(r.agent, r.character);
    if (Array.isArray(world?.people)) this.others = world.people;
  }
  /** Would this order, given to these characters, close a ring of followers? A sentence, or null. */
  circle(order, asked) {
    const leader = goesAfter(order), after = new Map();
    if (!leader) return null;
    for (const p of this.others) if (p?.character && goesAfter(p.order)) after.set(p.character.trim().toLowerCase(), goesAfter(p.order));
    for (const [agent, b] of this.agents) { const name = this.names.get(agent), to = goesAfter(b.current?.order); if (name && to) after.set(name.trim().toLowerCase(), to); }
    return circleWords(leader, asked.filter(Boolean), after);
  }

  /** The player changed target while bots are assisting. null clears it: they come back and follow. */
  focus({ lease_token: lease, target }) {
    if (target !== null && !(whole(target?.id, 1, 0xffffffff) && words(target?.name) && Object.keys(target).length === 2))
      refuse('bad-order', 'target is {id, name} or null', 400);
    if (target) this.targets.set(lease, target); else this.targets.delete(lease);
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

  // Whatever the harness said, a client is told a sentence. The harness's own text goes to the log.
  words(rec, raw, otherwise) {
    const said = plain(raw, otherwise);
    if (raw && said !== raw) this.log(`[ally] ${rec.agent} ${rec.kind}: ${String(raw).slice(0, 300)}`);
    return said;
  }
  set(rec, state, detail = rec.detail) {
    if (state === 'doing' && rec.aside && detail && !detail.includes(rec.aside)) detail += `; ${rec.aside}`;       // what the leader should know while it goes on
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
    // One of several places to try (retreat, errand): that it cannot be reached is not yet the end of the order.
    if (state === 'failed' && b.current?.oneOfMany) { b.current.refusal = detail; b.current.tries = STEP_TRIES; return; }
    this.retire(b, state, detail ?? plain(null));
    // A failed step in a queue stops the queue: the next order usually assumed the last one worked.
    if (state === 'failed' || state === 'lease-ended')
      for (const q of b.queue.splice(0)) this.end(b, q, 'cancelled', `the order before it ${state === 'failed' ? 'failed' : 'lost its lease'}`);
    const next = b.queue.shift();
    if (next) { this.set(next, 'accepted'); next.seen_at = next.began = this.now(); b.current = next; }
  }

  view(rec) {
    return { order_id: rec.id, agent: rec.agent, kind: rec.kind, state: rec.state, detail: rec.detail,
             since: rec.at, changed_at: rec.changed_at, ...(rec.count ? { count: rec.count } : {}),
             ...(rec.order.name ?? rec.order.item ? { name: rec.order.name ?? rec.order.item } : {}), ...(rec.order.amount ? { amount: rec.order.amount } : {}), ...(rec.kind === 'safety' ? { on: rec.order.on } : {}),
             ...(rec.progress && LIVE_STATES.includes(rec.state) ? { progress: rec.progress } : {}), ...(rec.order.leader ? { leader: rec.order.leader } : {}),
             ...(rec.order.room ? { room: rec.order.room } : {}), title: titleOf(rec.order, r => this.io.roomName?.(r) ?? null), to: whereTo(rec) };
  }
  /** What a client may show. No lease or control token is ever in it. */
  state(agent) {
    const b = this.agents.get(agent);
    if (!b) return { order: null, queued: [], recent: [], stance: null, formation: null };
    return { stance: b.stance?.value ?? null, formation: b.current?.kind === 'formation' ? { shape: b.current.order.shape, place: b.current.place } : null, order: b.current ? this.view(b.current) : null, queued: b.queue.map(r => this.view(r)), recent: b.past.slice(0, 5).map(r => this.view(r)) };
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true; this.hurried = false;
    try {
      this.answer(); this.listen().catch(error => this.log(`[ally] listening: ${error?.message ?? error}`));
      const names = [...this.agents].filter(([, b]) => b.current || b.stopping || b.aside.length || b.stance || b.guard).map(([a]) => a);
      // A bot that only listens is looked at now and then: does the same person still lead it?
      if (this.io.hears && this.now() - (this.leadsAt ?? -Infinity) >= LEADS_MS) { this.leadsAt = this.now(); for (const a of this.leads().keys()) if (!names.includes(a)) names.push(a); }
      if (!names.length) return;
      let world;
      try { world = await this.io.read(names); this.lastReadError = null; this.failedReads = 0; }
      catch (error) {
        // A broker that stalls is not a broker that is gone. Nothing new is sent until it answers.
        this.lastReadError = String(error?.message || error).slice(0, 160); this.failedReads++;
        if (this.failedReads >= 3) for (const a of names) { const r = this.agents.get(a).current; if (r) this.set(r, 'stuck', 'no word from the harness'); }
        return;
      }
      this.learn(world); this.checkLeads(world);
      await Promise.all(names.map(agent => this.one(agent, world).catch(error => {
        const r = this.agents.get(agent).current;
        this.log(`[ally] ${agent}: ${error?.message || error}`);
        if (r) this.set(r, 'stuck', plain(error?.message, 'something went wrong; trying again'));
      })));
    } finally { this.ticking = false; if (this.hurried) setImmediate(() => this.tick().catch(() => {})); }
  }
  /** An order was given: begin now, or as soon as the look that is under way is over. */
  soon() { this.hurried = true; if (!this.ticking) setImmediate(() => this.hurried && this.tick().catch(() => {})); }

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
    for (const rec of b.aside.splice(0)) await this.sideOrder(b, rec, world.control?.[agent]?.lease_state === 'active' && world.health?.pid === rec.pid);
    // Called back out of the fight it took up by itself: that ends in the same breath.
    if (b.current?.kind === 'retreat' && b.guard?.step && !b.stopping) { b.stopping = { give: null, token: b.guard.step.token, lease: b.guard.lease, since: t, asked: false }; b.guard = null; }
    if (b.stopping) {
      if (!b.stopping.asked) {
        b.stopping.asked = true;
        if (b.stopping.give) await this.io.call('commander_give', { agent, action: 'cancel', item: b.stopping.give, lease_token: b.stopping.lease,
          server_host: this.io.server.host, server_port: this.io.server.port }).catch(() => null);
        else await this.io.call('cancel_action', { agent, control_token: b.stopping.token, lease_token: b.stopping.lease,
          server_host: this.io.server.host, server_port: this.io.server.port }).catch(() => null);
        b.stopping.at = this.now();
        // A retreat does not wait for the last packet to be over. Is the body still busy, it asks again.
        if (b.current?.kind !== 'retreat') return;
      }
      if (b.current?.kind !== 'retreat' && t - b.stopping.at < 700) return;      // the packet already on its way
      b.stopping = null;
    }
    if (await this.sideline(b, agent, world)) return;
    const rec = b.current;
    if (!rec) return;
    if (world.health?.pid !== rec.pid) return this.finish(b, 'lease-ended', 'the harness restarted');
    if (world.control?.[agent]?.lease_state !== 'active')
      // Standing down is what an ended lease already did.
      return rec.kind === 'stand_down' ? this.finish(b, 'done', 'as you were')
        : this.finish(b, 'lease-ended', leaseOver(world.control?.[agent]));
    const s = this.scene(agent, world);
    if (!s) { if (t - rec.seen_at > STALL_MS) this.set(rec, 'stuck', 'cannot see where they are'); return; }
    rec.seen_at = t;
    if (!rec.pos || rec.pos.room !== s.room || apart(rec.pos, s.me) > 0) { rec.pos = { ...s.me, room: s.room }; rec.moved_at = t; }
    if (!rec.spot || rec.spot.room !== s.room || apart(rec.spot, s.me) > ROAM) rec.spot = { ...s.me, room: s.room, at: t };
    if (rec.room !== s.room) { if (rec.room !== undefined && rec.going) rec.crossed = (rec.crossed ?? 0) + 1; rec.room = s.room; if (rec.going) this.way(rec, s, rec.going); }
    if (rec.dropStep) { rec.dropStep = false; if (await this.stopStep(b, rec)) return; }
    const limit = LIMIT_MS[rec.kind];
    if (limit && t - (rec.began ?? rec.at) > limit) return this.finish(b, 'failed', 'it took too long');
    if (!rec.step && t < (rec.safeUntil ?? 0)) return;
    await this[`do_${rec.kind}`](b, rec, s, world);
  }

  // ---------------------------------------------------------------- steps
  async stopStep(b, rec) {
    if (!rec.step) return false;
    b.stopping = { give: rec.step.what === 'give' ? rec.order.item : null, token: rec.step.token, lease: rec.lease, since: this.now(), asked: false };
    rec.step = null;
    return true;
  }

  /**
   * THE KEEPER KEEPS THE BOT ALIVE FIRST. While it walks out of danger every step here is refused; the lease holds.
   * The order waits and asks now and then, and goes on when the body is free. Too long, and it is a refusal like any other.
   */
  ownSafety(rec, why, stopped = false) {
    const t = this.now(); rec.busySince = null;
    // One spell of it lasts until nothing of the kind came for a while; walking a few steps in between does not start it anew.
    if (!rec.safeFrom || t - rec.safeLast > 10 * SAFETY_ASK_MS) { rec.safeFrom = t; rec.saved = 0; }
    rec.safeLast = rec.safeSince = t;
    // Stopped under way: it wants its wall. Each time a little longer before it is called away again.
    rec.safeUntil = t + SAFETY_ASK_MS * (stopped ? Math.min(5, ++rec.saved) : 1);
    if (t - rec.safeFrom > SAFETY_MS) { rec.safeSince = rec.safeFrom = null; rec.refusal = this.words(rec, why); rec.tries = STEP_TRIES; return; }
    this.set(rec, 'doing', this.words(rec, why));
  }

  /** Send one call. Returns true once it is under way; false while the body is busy or the call was refused. */
  async start(b, rec, tool, args, step) {
    if (this.now() < (rec.safeUntil ?? 0)) return false;
    const token = tool === 'tactical_intent' ? args.order_id : `ally.${randomBytes(12).toString('hex')}`;
    try {
      const out = await this.io.call(tool, { ...args, agent: rec.agent, control_token: token, lease_token: rec.lease,
        server_host: this.io.server.host, server_port: this.io.server.port });
      // `extended`: the walk or journey under way goes on to the new aim, under the order id it already had.
      rec.step = out?.extended ? { ...rec.step, ...step, ...(step.what === 'walk' ? { at: this.now(), best: undefined, trail: undefined } : {}) } : { ...step, tool, token, at: this.now(), started_at: out?.started_at ?? null };
      rec.moved_at = this.now(); rec.refusal = null; rec.busySince = null; rec.safeUntil = 0;
      if (rec.safeSince) { rec.safeSince = null; this.set(rec, 'doing', step.what === 'walk' ? 'coming' : step.what === 'attack' ? `attacking the ${step.target.name}` : 'on the way'); }
      return true;
    } catch (error) {
      const why = String(error?.message || error).slice(0, 300);
      if (OWN_SAFETY.test(why)) { this.ownSafety(rec, why); return false; }
      const away = OUT_OF_TOUCH.test(why);
      if (away) rec.safeUntil = this.now() + SAFETY_ASK_MS;
      if (away || /\bbusy\b|still walking|combat override/i.test(why) || BETWEEN_ROOMS.test(why)) {
        rec.busySince ??= this.now();
        if (this.now() - rec.busySince > BUSY_MS) { rec.busySince = null; rec.refusal = this.words(rec, why, null); rec.tries++; }
        else this.set(rec, rec.state === 'stuck' ? 'stuck' : 'doing', away ? 'waiting to hear from them' : 'finishing what they were doing');
      } else { rec.refusal = this.words(rec, why, null); rec.tries++; }      // no words for it: the caller's own ("cannot get there")
      return false;
    }
  }
  walk(b, rec, s, to, detail) {
    if (!rec.safeSince) this.set(rec, 'doing', detail);      // asking again while they see to their safety is not news
    // Over a walk of its own that still runs: aimed anew, not stopped and started.
    return this.start(b, rec, 'move_intent', { room: s.room, col: to.col, row: to.row, max_steps: 400, ...(MOVING.has(rec.step?.what) ? { retarget: true } : {}) },
      { what: 'walk', room: s.room, to });
  }
  binding(rec, s, world) {
    const wire = s.look.room_wire;
    if (!wire || !s.character) refuse('not-ready', 'waiting for the room to be identified');
    return { agent: rec.agent, fleet: this.io.fleet, broker_pid: world.health.pid, character: s.character, player_id: s.selfId,
             room: s.room, room_resource_id: wire.room_resource_id, room_security_u32: wire.room_security_u32 };
  }
  tactical(b, rec, s, world, action, target, detail) {
    if (!rec.safeSince) this.set(rec, 'doing', detail);      // asking again while they see to their safety is not news
    return this.start(b, rec, 'tactical_intent', { action, order_id: randomBytes(16).toString('hex'), binding: this.binding(rec, s, world), target, ...(action === 'travel' && MOVING.has(rec.step?.what) ? { retarget: true } : {}), ...(action === 'travel' && rec.kind === 'retreat' ? { retreat: true } : {}) },
      { what: action, room: s.room, target });
  }
  /** How this very step stands: running, completed, failed or cancelled with a reason, or gone. */
  async stepState(rec) {
    const st = rec.step;
    try {
      return await this.io.call('tactical_status', { agent: rec.agent, order_id: st.token, started_at: st.started_at,
        control_token: st.token, lease_token: rec.lease, server_host: this.io.server.host, server_port: this.io.server.port });
    } catch { return { state: 'gone', reason: null }; }
  }
  /** A walk is over when it arrived, when the bot says it ended, or when nothing has moved for a while. */
  async walkOver(rec, s, within = 1, circling = CIRCLING_MS) {
    const st = rec.step, t = this.now();
    if (st?.what !== 'walk') return null;
    if (st.room !== s.room) return 'left';
    if (apart(s.me, st.to) <= within) return 'arrived';
    // The walk's own end, a moment later and not five seconds: it may have stopped short.
    if (t - st.at >= REAIM_MS) {
      const own = await this.stepState(rec);
      if (rec.step !== st) return null;
      if (own.state !== 'running' && OWN_SAFETY.test(own.reason ?? '')) { rec.step = null; this.ownSafety(rec, own.reason, true); return null; }
      if (own.state === 'completed' || own.state === 'failed') { st.raw = own.reason ?? own.state; st.why = own.reason ? this.words(rec, own.reason, 'something is in the way') : 'something is in the way'; return 'ended'; }
    }
    // Moving is not getting there: a body can circle a rise for minutes. No nearer for this long is over too.
    const left = apart(s.me, st.to);
    if (st.best === undefined || left < st.best) { st.best = left; st.best_at = t; }
    if (t - st.best_at > circling) return 'circling';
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
      const under = rec.step, st = await this.stepState(rec), t = this.now(), here = s.look.room.name ?? `room ${s.room}`;
      if (rec.step !== under) return false;      // stopped, or another one begun, while the answer was on its way
      if (st.state === 'running') {
        // A new room is progress. Standing, or walking round and round one spot, is not.
        if (rec.step.in !== s.room) { if (rec.step.in !== undefined) rec.tries = 0; rec.step.in = s.room; }
        const still = t - Math.max(rec.step.at, rec.spot.at);
        // From wall to wall of a big room and back is movement too. Only a room that is new on this journey is progress.
        if (rec.trek?.to !== room) rec.trek = { to: room, been: new Set(), at: t };
        if (!rec.trek.been.has(s.room)) { rec.trek.been.add(s.room); rec.trek.at = t; }
        const lost = t - Math.max(rec.step.at, rec.trek.at);
        if (lost > LOST_END_MS) { rec.refusal = `they go to and fro in ${here} and find no way on`; rec.tries = STEP_TRIES; rec.noWayOn = true; await this.stopStep(b, rec); return false; }
        if (still > STILL_END_MS) { rec.refusal = `they got stuck in ${here}`; rec.tries++; await this.stopStep(b, rec); return false; }
        if (still > STILL_MS || lost > LOST_MS) this.set(rec, 'stuck', `getting nowhere in ${here}${far}`);
        else this.set(rec, 'doing', `on the way, in ${here}${far}`);
        // Who is followed went on: the journey goes on after him. It is not ended here and begun again there.
        // Refused (outside its rooms, say): it stops, and the refusal is counted and said like any other.
        if (rec.step.target.destination_room !== room && !await this.tactical(b, rec, s, world, 'travel', { destination_room: room }, rec.detail) && !rec.busySince && !rec.safeSince)
          await this.stopStep(b, rec);
        return false;
      }
      if (OWN_SAFETY.test(st.reason ?? '')) { rec.step = null; this.ownSafety(rec, st.reason, true); return false; }
      rec.step = null; rec.refusal = this.words(rec, st.reason, `they gave up in ${here}`);
      rec.tries = NO_WAY.test(st.reason ?? '') ? STEP_TRIES : rec.tries + 1;      // the map will not be another one in five seconds
    }
    if (rec.step && rec.step.what !== 'walk') { await this.stopStep(b, rec); return false; }
    if (rec.tries >= STEP_TRIES) { if (name !== 'you') this.finish(b, 'failed', rec.refusal ?? 'cannot get there'); return false; }      // a follower says he is stuck and tries again (chase)
    const hazard = this.io.hazard(room);
    if (hazard) { this.finish(b, 'failed', `they will not go there: ${hazard}`); return false; }
    await this.tactical(b, rec, s, world, 'travel', { destination_room: room }, `setting out for ${name ?? `room ${room}`}`);
    return false;
  }
  async toSquare(b, rec, s, to, detail, within = 1) {
    const over = await this.walkOver(rec, s, within);
    if (over === 'arrived' || !rec.step && apart(s.me, to) <= within) { rec.step = null; rec.tries = 0; return true; }
    if (over) {
      // A walk that stopped moving may still hold the body. Stop it before trying again.
      rec.tries = over === 'circling' ? Math.max(rec.tries + 1, STEP_TRIES - 1) : rec.tries + 1;   // one more go at it, not two
      rec.refusal = over === 'circling' ? 'the ground there turns them back' : rec.step.why ?? 'something is in the way';
      if (over === 'ended') rec.step = null; else await this.stopStep(b, rec);
      return false;
    }
    if (rec.step) return false;
    if (rec.tries >= STEP_TRIES) return null;
    await this.walk(b, rec, s, to, detail);
    return false;
  }

  // ---------------------------------------------------------------- the orders
  /** What goes beside the current order: a switch, or a sentence. */
  async sideOrder(b, rec, led) {
    if (rec.kind === 'safety') return this.switchSafety(b, rec, led);
    if (!led) return this.end(b, rec, 'lease-ended', 'you no longer command them');
    if (rec.kind === 'stance') return this.setStance(b, rec);
    void this.sayWords(b, rec);
  }
  /** Meridian's own safety, on or off. Done is what the server said; the broker takes OFF only under this lease. */
  async switchSafety(b, rec, led) {
    if (!led) return this.end(b, rec, 'lease-ended', 'you no longer command them');
    const word = rec.order.on ? 'on' : 'off';
    try {
      const got = await this.io.call('safety', { agent: rec.agent, on: rec.order.on, lease_token: rec.lease });
      this.end(b, rec, got?.safety === rec.order.on ? 'done' : 'failed', got?.safety === rec.order.on ? `their safety is ${word}` : `the server did not say that their safety is ${word}`);
    } catch (error) { this.end(b, rec, 'failed', this.words(rec, error?.message)); }
  }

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
      if (rec.trail?.room !== s.room) rec.trail = { room: s.room, way: [] };
      const way = rec.trail.way;
      if (!way.length || apart(way.at(-1), rec.lead) > 0) { way.push(sq(leader)); if (way.length > TRAIL_MAX) way.shift(); }
      const gap = apart(s.me, rec.lead);
      if (rec.step?.what === 'travel' && gap <= FOLLOW_NEAR) { await this.stopStep(b, rec); return; }
      const over = await this.walkOver(rec, s, rec.step?.trail ? 1 : 0, !rec.onTrail && trailSquare(rec.trail.way, s.me) ? LOST_WAY_MS : CIRCLING_MS);
      // A way that failed is worth another try at once when he stands somewhere else now.
      if (rec.tries && rec.balked && apart(rec.balked, rec.lead) > 1) { rec.tries = 0; rec.waitUntil = 0; rec.balked = null; }
      if (over === 'ended' || over === 'stalled' || over === 'circling') {
        const near = gap <= FOLLOW_NEAR + 1;
        if (!near) {
          rec.refusal = over === 'circling' ? 'the ground there turns them back' : rec.step.why ?? null;
          this.log(`[ally] ${rec.agent} follow: walk to ${rec.step.to.col},${rec.step.to.row} ${over} at ${s.me.col},${s.me.row}: ${rec.step.raw ?? 'no reason given'}`);
          rec.tries++; rec.balked = rec.lead; rec.short = null;
          // The straight way did not do it: his own way is next, and at once. If that fails too, the straight one again, later.
          rec.onTrail = !rec.onTrail && trailSquare(rec.trail.way, s.me) !== null; rec.waitUntil = rec.onTrail ? 0 : t + 1_000 * Math.min(rec.tries, 5); } else rec.short = rec.lead;
        if (over !== 'ended') { await this.stopStep(b, rec); return; }
        rec.step = null;
      } else if (over) { rec.step = null; rec.tries = 0; rec.short = null; }
      if (rec.step?.what === 'walk') {
        // He moved on while they walked: aimed again without stopping, at most every so often.
        if (gap <= FOLLOW_NEAR || apart(rec.step.to, rec.lead) <= FOLLOW_NEAR || t - rec.step.at < REAIM_MS) return;
        // Far from the last aim, and he has not turned back: that aim still lies on the way to him.
        const left = apart(s.me, rec.step.to);
        if (left > REAIM_CLOSE && gap >= left && t - rec.step.at < REAIM_FAR_MS) return;
        if (rec.step.trail && left > 1) return;             // on his way, step by step
      } else if (rec.step && rec.step.what !== 'travel') return;      // a journey becomes the walk up to him
      // One square further off is near enough when the last walk could get no closer to where he stands.
      if (gap <= FOLLOW_NEAR || gap === FOLLOW_NEAR + 1 && rec.short && apart(rec.short, rec.lead) === 0) { rec.tries = 0; rec.onTrail = false; this.set(rec, 'doing', 'with you'); return; }
      if (t < (rec.waitUntil ?? 0)) { if (rec.tries >= STEP_TRIES) this.set(rec, 'stuck', rec.refusal ?? 'cannot reach you from here'); return; }
      const behind = rec.onTrail ? trailSquare(rec.trail.way, s.me) : null;
      const to = behind ?? followSquare(rec.lead, this.place(rec), s.me, (c, r) => this.io.walkable(s.room, c, r));
      if (to && await this.walk(b, rec, s, to, 'coming') !== false && behind && rec.step) rec.step.trail = true;
      if (rec.tries >= STEP_TRIES) this.set(rec, 'stuck', rec.refusal ?? 'cannot reach you from here');
      return;
    }
    // Out of sight. A fleet character's room is known; anybody else took the nearest door.
    const room = roomOf(world, o.leader) ?? await this.askWhere(o.leader);
    if (room && room !== s.room) { rec.lost = null; return void await this.chase(b, rec, s, world, room); }
    if (rec.step?.what === 'travel') return void await this.chase(b, rec, s, world, rec.step.target.destination_room);
    if (!rec.lead) { this.set(rec, 'stuck', `cannot see ${o.leader}`); return; }
    // The fleet names this very room: that is where he was a moment ago. Which door he took is known in a
    // second or two; a guess now can be the wrong one, and walks them away from him.
    if (rec.lead.room === s.room && t - rec.lead.at > (room === s.room ? STALE_ROOM_MS : LOST_SIGHT_MS) && !rec.lost) {
      const { exits = [], rows = null, cols = null } = this.io.exits(s.room) ?? {};
      rec.lost = { from: s.room, to: exitTakenFrom(exits, rec.lead, { rows, cols })?.to ?? null };
      if (rec.lost.to) return void await this.chase(b, rec, s, world, rec.lost.to);
    }
    if (rec.lost?.to && rec.lost.to === s.room) rec.lead = { ...rec.lead, room: s.room, at: t };
    this.set(rec, 'stuck', 'lost sight of you');
  }
  /**
   * THE READ OF A TICK NAMES ONLY WHO HAS AN ORDER HERE, and a leader often has none: his own came to its end, or
   * another game leads him. So a follower who cannot see him asks for everybody, at most once in WHERE_MS for all of
   * them together. Apart from the tick's read on purpose: a leader who is offline must not stop anybody's orders.
   */
  async askWhere(name) {
    if (!this.io.everybody) return null;
    const t = this.now();
    if (!this.everybody || t - this.everybody.at >= WHERE_MS)
      this.everybody = { at: t, world: this.io.everybody().catch(() => null) };
    return roomOf(await this.everybody.world, name);
  }
  async chase(b, rec, s, world, room) {
    if (rec.tries >= STEP_TRIES) { this.set(rec, 'stuck', rec.refusal ?? 'cannot follow you there'); if (this.now() - rec.changed_at > 20_000) rec.tries = 0; return; }
    const hazard = this.io.hazard(room);
    // Said, and stood still: a journey that is under way does not ride on towards such a room.
    if (hazard) { if (MOVING.has(rec.step?.what)) await this.stopStep(b, rec); this.set(rec, 'stuck', `will not follow there: ${hazard}`); return; }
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
        rec.fightGone = null; rec.step = null; rec.tries = 0; rec.blocked = 0; return 'gone';
      }
      rec.fightGone = null;
      const st = await this.stepState(rec);
      if (st.state === 'running') return null;
      // Its keeper took it out of the fight, to a wall: the order waits like every other, and goes on when it is well.
      if (OWN_SAFETY.test(st.reason ?? '') || TOO_LOW.test(st.reason ?? '')) { rec.step = null; rec.fought = true; this.ownSafety(rec, st.reason, true); return null; }
      rec.step = null; rec.refusal = this.words(rec, st.reason, 'the fight was broken off');
      // Creatures walk about: a way that was blocked a moment ago is tried again before giving it up.
      const noRoute = NO_ROUTE_NOW.test(st.reason ?? '');
      if ((noRoute || IN_THE_WAY.test(rec.refusal)) && (rec.blocked = (rec.blocked ?? 0) + 1) < STEP_TRIES) { if (noRoute) rec.fightAt = this.now() + AGAIN_MS; return null; }
      rec.blocked = 0;
      return 'failed';
    }
    if (rec.step) { await this.stopStep(b, rec); return null; }
    if (s.health !== null && s.health <= LOW_HEALTH) {
      if (!rec.safeSince) { rec.refusal = 'too badly hurt to fight'; return 'failed'; }
      // Its keeper had it a moment ago. Whether it still mends it is asked with a walk to where it stands, never with a fight.
      await this.walk(b, rec, s, s.me, 'coming'); return null;
    }
    if (this.now() < (rec.fightAt ?? 0)) return null;
    const before = rec.tries;
    await this.tactical(b, rec, s, world, 'attack', { object_id: target.id, name: target.name }, `attacking the ${target.name}`);
    return rec.tries > before ? 'failed' : null;
  }

  /** Taken to a wall out of a fight, and what it fought is not in sight: dead or gone. One picture without it (it logs off and on) is not that yet. */
  leftTheFight(rec, target) {
    if (!rec.fought || target || rec.step?.what === 'attack') { rec.absent = null; return null; }
    rec.absent ??= this.now();
    return this.now() - rec.absent < NONE_LEFT_MS ? 'wait' : 'gone';
  }
  async do_attack(b, rec, s, world) {
    const o = rec.order;
    // Its keeper took it out of the fight and out of the room: it goes back there when it is well.
    if (rec.fought && s.room !== o.room) { await this.toRoom(b, rec, s, world, o.room); return; }
    const target = this.creature(s, x => x.id === o.target_id && same(x.name, o.name))[0];
    const left = s.room === o.room ? this.leftTheFight(rec, target) : null; if (left === 'wait') return;
    if (left === 'gone') return this.finish(b, 'done', `the ${o.name} is gone`);
    if (!target && rec.step?.what !== 'attack')
      return this.finish(b, 'failed', s.room === o.room ? `the ${o.name} is not there` : 'they are no longer in that room');
    const r = await this.fight(b, rec, s, world, target);
    if (r === 'gone') return this.finish(b, 'done', `the ${o.name} is gone`);
    if (r === 'failed') this.finish(b, 'failed', rec.refusal);
  }

  async do_attack_all(b, rec, s, world) {
    const o = rec.order, t = this.now();
    rec.home ??= s.room;
    if (rec.fought && s.room !== rec.home) { await this.toRoom(b, rec, s, world, rec.home); return; }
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
    // Those given up on still stand there: "none left" would be a lie about them.
    const standing = this.creature(s, x => same(x.name, o.name)).length;
    if (standing) return this.finish(b, rec.count ? 'done' : 'failed', `${rec.count ? `${rec.count} down, ` : ''}could not reach ${standing}${rec.refusal ? `: ${rec.refusal}` : ''}`);
    if (rec.count) return this.finish(b, 'done', `${rec.count} down, none left`);
    if (rec.fought) return this.finish(b, 'done', 'none left');
    this.finish(b, 'failed', rec.skip.size ? rec.refusal ?? `cannot reach any ${o.name}` : `there is no ${o.name} here`);
  }

  async do_assist(b, rec, s, world) {
    const o = rec.order;
    if (o.target_id !== undefined) {
      const target = this.creature(s, x => x.id === o.target_id && same(x.name, o.target_name))[0];
      if (target || rec.step?.what === 'attack') {
        const r = await this.fight(b, rec, s, world, target);
        if (r === 'gone') { rec.count++; delete o.target_id; delete o.target_name; }
        if (r === 'failed') { this.set(rec, 'stuck', rec.refusal ?? 'cannot get to it'); delete o.target_id; delete o.target_name; }
        return;
      }
      if (this.leftTheFight(rec, target) === 'gone') { rec.fought = false; delete o.target_id; delete o.target_name; }
    } else if (rec.step?.what === 'attack') { await this.stopStep(b, rec); return; }
    await this.do_follow(b, rec, s, world);
  }

  // One item. Returns 'got' | 'failed' | null.
  async fetchItem(b, rec, s, id) {
    const lying = s.others.find(o => o.id === id);
    if (rec.step?.what === 'take') {
      if (!lying) { rec.step = null; return 'got'; }
      // The job's own end. Else: standing still too long.
      const under = rec.step, st = await this.stepState(rec);
      if (rec.step !== under) return null;
      const why = st.state === 'failed' ? takeReason(st.reason) ?? 'could not pick it up' : null;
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
    const lies = s.others.filter(x => list(x.can).includes('get') && same(x.name, o.name) && rec.skip.has(x.id)).length;
    if (rec.count) return this.finish(b, 'done', lies ? `${rec.count} fetched, could not get ${lies}` : `${rec.count} fetched, none left`);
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
      // Meridian answers a cast in words to the caster. The bot listened for them (listenAfterCast), and its
      // job ends failed with what the server said. "Was cast" is said when nothing contradicted it.
      const under = rec.step, st = await this.stepState(rec);
      if (st.state === 'running' || rec.step !== under) return;
      if (st.state === 'gone') return t - rec.step.at < CAST_SHOWS_MS ? undefined : this.finish(b, 'failed', 'nobody can say whether it was cast');
      if (st.state !== 'completed') return this.finish(b, 'failed', this.words(rec, st.reason, 'the cast was broken off'));
      return this.finish(b, 'done', `${o.spell} was cast`);
    }
    if (s.room !== o.room) return this.finish(b, 'failed', 'they are no longer in that room');
    if (rec.tries) return this.finish(b, 'failed', rec.refusal);
    this.set(rec, 'doing', `casting ${o.spell}`);
    await this.start(b, rec, 'context_intent', { room: s.room, action: 'cast', spell: o.spell,
      ...(o.target_id === undefined ? {} : { target: o.target_id }) }, { what: 'cast', room: s.room });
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
      const got = await give('status').catch(error => { rec.refusal = this.words(rec, error?.message); return null; });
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
        rec.refusal = this.words(rec, error?.message); rec.gives = (rec.gives ?? 0) + 1;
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

  refuseOrder(code, message) { refuse(code, message); }
  /** Which way somebody last walked, or 90 (north) when nobody here saw it. The places of people go by the same number. */
  facingOf(name) { return this.headings.get(String(name ?? '').trim().toLowerCase())?.facing ?? 90; }
  /** toRoom, for one of several places: a failure is left in rec.refusal and rec.tries for the caller. */
  async tryRoom(b, rec, s, world, room, name) {
    rec.oneOfMany = true;
    try { return await this.toRoom(b, rec, s, world, room, name); } finally { rec.oneOfMany = false; }
  }
  roomOfName(world, name) { return roomOf(world, name); }
  leadName(owner) { const w = leaderWord(owner); return w === 'C&C' ? null : w; }
}
// The second lot of orders, in modules of their own: m59-ally-kinds, -stance, -errand, -talk.
Object.assign(AllyOrders.prototype, moreOrders, stanceOrders, errandOrders, spokenOrders);

// ---------------------------------------------------------------- the roster a client shows
const part = v => Number.isFinite(v?.value) ? { value: v.value, max: Number.isFinite(v.max) ? v.max : null } : null;
// Vigor runs to 200 for everybody (player.kod). The look carries no maximum, and the server's own "max" is the 100 one
// rests to, so a client that drew what it was given drew no bar, or one that was always full.
const vigorPart = v => Number.isFinite(v?.value) ? { value: v.value, max: 200 } : null;

/** One row for each ally: who, where, how they are, what they are doing, and what is wrong. */
// A picture older than this says nothing about how somebody is now.
export const OLD_VITALS_MS = 10_000;
export function allyRoster(world, orders = null, { agents = world.agents ?? [], people = new Set(), now = Date.now(), played = orders?.played } = {}) {
  const asked = new Map(list(world.people).map(p => [p.agent, p]));
  const rows = agents.map(agent => {
    const look = world.looks?.[agent], row = list(world.fleet?.fleet).find(r => r?.agent === agent) ?? {};
    const control = world.control?.[agent] ?? {};
    // Every game has its own gateway: an order given in another one is not known here, but who leads is.
    const led_by = control.lease_state === 'active' ? leaderWord(control.owner) ?? 'somebody else' : null;
    const seen = !!look && !look.error && !!look.room?.num;
    const person = people.has(agent) || asked.has(agent) || /played by a local/i.test(control.blocked_reason ?? '');
    const p = asked.get(agent) ?? null, at = p?.seen_at ?? world.seen_at?.[agent] ?? null, age = Number.isFinite(at) ? Math.max(0, now - at) : null;
    // What a person did not share is not shown, and what is old is not shown as if it were now.
    const v = person && world.people ? p?.vitals ?? {} : seen && (age === null || age <= OLD_VITALS_MS) ? look.vitals ?? {} : {};
    const health = part(v.health);
    const mine = orders?.state(agent) ?? { order: null, queued: [], recent: [] };
    const o = p ? { order: p.order ?? null, queued: [], recent: [...list(p.recent), ...mine.recent].slice(0, 5) } : mine;
    const alerts = []; if (person) played?.set(agent, now);
    if (!seen) alerts.push({ kind: 'lost', text: 'no contact' });
    if (health && health.max > 0 && health.value <= 0) alerts.push({ kind: 'dead', text: 'has died' });
    else if (health && health.max > 0 && health.value / health.max <= LOW_HEALTH) alerts.push({ kind: 'hurt', text: 'badly hurt' });
    if (o.order?.state === 'stuck') alerts.push({ kind: 'stuck', text: o.order.detail ?? 'stuck' });
    // Nobody who is played by a person needs help, and what stood still under his hands says nothing about the bot after him.
    // Nor does one whose keeper is being replaced. "not in game" is told as `lost`, not as this as well.
    // Nor does one that rests at a wall or walks to it: its order says so.
    else if (!person && !SELF_CARE.test(o.order?.detail ?? '') && !list(world.coming).includes(agent) && ((row.stalled && !/^not in game/.test(row.stalled)) || row.needs_operator) && now - (played?.get(agent) ?? -Infinity) > STILL_MS) alerts.push({ kind: 'stuck', text: 'needs help' });
    return { agent, character: row.character ?? null, driver: person ? 'person' : seen ? 'bot' : 'offline',
      room: seen ? { num: look.room.num, name: look.room.name ?? null } : null, at: seen ? sq(look.you) : null,
      object_id: seen ? look.you?.object_id ?? null : null,
      health, mana: part(v.mana), vigor: vigorPart(v.vigor),
      led_by, activity: led_by && !o.order ? `led by ${led_by}` : typeof row.activity === 'string' ? plain(row.activity, 'busy').slice(0, 120) : null,
      command: control.lease_state ?? 'blocked', ...(control.blocked_reason ? { cannot_command: plain(control.blocked_reason, 'they cannot be led just now') } : {}),
      seen_at: at, age_ms: age, askable: p?.askable === true, shared: person ? p?.shared ?? { pack: false, vault: false, abilities: false, vitals: false } : null,
      paused_work: world.paused_work?.[agent] ?? null,
      order: o.order, queued: o.queued, recent: o.recent, alerts,
      stance: person ? null : mine.stance ?? null, formation: mine.formation ?? null, purse: person ? null : purseOf(world, agent) };
  });
  // Everybody else who takes orders or shares something: a fleet character played by a person, a bridge player.
  for (const p of list(world.people)) {
    if (agents.includes(p.agent) || !(p.askable || Object.values(p.shared ?? {}).some(Boolean))) continue;
    const v = p.vitals ?? {}, health = part(v.health);
    rows.push({ agent: p.agent, character: p.character ?? null, driver: 'person', room: p.room ?? null, at: p.at ?? null, object_id: p.object_id ?? null,
      health, mana: part(v.mana), vigor: vigorPart(v.vigor), activity: p.activity ?? null, command: 'blocked', cannot_command: 'a person plays them; they are asked',
      seen_at: p.seen_at ?? null, age_ms: Number.isFinite(p.seen_at) ? Math.max(0, now - p.seen_at) : null, askable: p.askable === true, shared: p.shared ?? null, paused_work: null,
      order: p.order ?? null, queued: [], recent: list(p.recent),
      alerts: health && health.max > 0 && health.value / health.max <= LOW_HEALTH ? [{ kind: health.value <= 0 ? 'dead' : 'hurt', text: health.value <= 0 ? 'has died' : 'badly hurt' }] : [] });
  }
  return rows;
}
