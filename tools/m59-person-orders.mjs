// THE ORDER BOOK: orders for a character a PERSON is driving.
//
// C&C orders a bot by driving it. A person is asked instead: the order is shown on their debug
// client, and what they do about it is reported back. This module never sends a game packet, takes
// no lease, stops no bot and calls no acting tool. It reads and writes two small text files
// (m59-guide-format.mjs) and answers four loopback calls. How it behaves: docs/m59-person-orders.md.
//
//   client  -> <dir>/guide/in/<claimed pid>.tsv   facts: "drawn", "accepted", "near"
//   broker  -> <dir>/guide/out/<claimed pid>.tsv  the orders to draw
//
// THE CLIENT REPORTS FACTS; THIS FILE DECIDES STATES. No text a client wrote is passed on.
//
// Orders live in memory only. A broker handover ends them all: the companion that sent them is tied
// to one broker pid, so nobody could control a carried order.
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { parseGuideRequest, renderGuide, FORMATION_SHAPES, ORDER_ACTIONS, ORDER_ACTIONS2, ORDER_ACTIONS3 } from './m59-guide-format.mjs';
import { headingOf } from './m59-ally-formation.mjs';
import { writeWhole } from './runtime/write-whole.mjs';

export const PERSON_ORDERS_SCHEMA = 'm59-orders/1';
export const PERSON_ORDERS_PATH = '/orders/v1/';
const TICK_MS = 250, HEARTBEAT_MS = 2000, MAX_BODY = 8192, MAX_REPORT = 256 * 1024;
const ADMIT_FRESH_MS = 3000, SILENT_MS = 15_000, LINGER_MS = 3000;
const LIMIT_MS = { move: 180_000, attack: 180_000, regroup: 180_000, exit: 300_000, route: 45 * 60_000, cast: 60_000,
  attack_all: 600_000, take: 120_000, take_all: 600_000, follow: 4 * 3_600_000, assist: 4 * 3_600_000, bring: 600_000,
  retreat: 45 * 60_000, give: 600_000, use: 120_000, equip: 120_000, rest: 30 * 60_000, formation: 180_000 };
const BESIDE_LIMIT_MS = 4 * 3_600_000;      // a formation that moves with its leader
const PLACE_NEAR = 1.5, PLACE_AGAIN_MS = 1000;
const NOT_SHOWN_MS = 30_000, COMMANDER_GONE_MS = 60_000, COMMANDER_GRACE_MS = 30_000;
const UPDATE_MS = 10_000, UPDATE_SQUARES = 5, RATE = 4, SOUND_MS = 5000;
// A click older than this is refused: the commander gave up on it, or a stall held it back.
export const CLICK_FRESH_MS = 10_000;
const GONE_MS = 2000, STALL_MS = 5000, TAP_AGAIN_MS = 1500, DEATH_MS = 10_000, ROOM_KNOWN_MS = 3000;
const CONTENTS_GRACE_MS = { attack: 15_000, attack_all: 15_000, take: 15_000, take_all: 15_000, cast: 3000 };
const KEPT_ENDED = 200, KEPT_ENDED_MS = 10 * 60_000;
const IN_ROOM = new Set(['move', 'attack', 'cast', 'hold', 'regroup', 'attack_all', 'take', 'take_all', 'formation']);
// These go where the leader goes: every room is theirs.
const ROAM = new Set(['follow', 'assist', 'bring', 'give']);
// About the person alone: there is no place to go, so no room is the wrong one.
const ANYWHERE = new Set(['use', 'equip', 'rest']);
const HANDS_OVER = new Set(['bring', 'give']), TO_ROOM = new Set(['route', 'retreat']);
// Nothing can measure these: the person says when it is done.
const BY_WORD = new Set(['cast', 'hold', 'use', 'rest']);
/** The kinds a person can be asked, in the words a bot takes (`give` is for people only). */
export const PERSON_KINDS = Object.freeze(['go', 'hold', 'follow', 'assist', 'attack', 'attack_all', 'take', 'take_all', 'cast', 'bring', ...ORDER_ACTIONS3, 'stand_down']);
const MANY = new Set(['attack_all', 'take_all']);
const NEW_KINDS = new Set(ORDER_ACTIONS2), NEWEST_KINDS = new Set(ORDER_ACTIONS3);
const NONE_LEFT_MS = 5000, PACK_WAIT_MS = 4000, LEADER_SEEN_MS = 3000, WITH_LEADER = 4;
const U32 = 0xffffffff;
// A client on ANOTHER COMPUTER has no pid here. Its claim is a heartbeat lease and its files carry a
// made-up pid from here up (m59-plan-relay.mjs REMOTE_PID_BASE; the test checks they agree).
export const REMOTE_CLIENT_PID = 8_000_000_000_000;

// ---------------------------------------------------------------- small checks
const integer = (n, min = 1, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max;
const label = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && !/[\x00-\x1f\x7f]/.test(s);
const nonce = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const has = (o, keys) => !!o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const sameText = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const NO_SAFETY = Object.freeze({ harmful: false, area: false });

export class OrderRefused extends Error {
  constructor(code, message, status = 409) { super(message); this.code = code; this.status = status; }
}
const refuse = (code, message, status) => { throw new OrderRefused(code, message, status); };

const TARGETS = {
  move: t => has(t, ['col', 'row']) && integer(t.col, 1, 4096) && integer(t.row, 1, 4096),
  hold: t => has(t, ['col', 'row', 'seconds']) && integer(t.col, 1, 4096) && integer(t.row, 1, 4096) && integer(t.seconds, 1, 600),
  attack: t => has(t, ['object_id', 'name']) && integer(t.object_id, 1, U32) && label(t.name),
  regroup: t => has(t, ['object_id', 'name']) && integer(t.object_id, 1, U32) && label(t.name),
  route: t => has(t, ['destination_room']) && integer(t.destination_room),
  exit: t => has(t, ['kind', 'destination_room', 'col', 'row', 'how', 'trigger']) && integer(t.destination_room) &&
    [t.col, t.row].every(n => Number.isFinite(n) && n >= 1 && n <= 4096),
  cast: t => has(t, ['spell_id', 'spell_name', 'object_id', 'name']) && integer(t.spell_id, 0) && label(t.spell_name) &&
    (t.object_id === 0 ? t.name === '' : integer(t.object_id, 1, U32) && label(t.name)),
  attack_all: t => has(t, ['name']) && label(t.name),
  take: t => has(t, ['object_id', 'name']) && integer(t.object_id, 1, U32) && label(t.name),
  take_all: t => has(t, ['name']) && label(t.name),
  follow: t => has(t, ['leader']) && label(t.leader),
  assist: t => has(t, ['leader', 'object_id', 'name']) && label(t.leader) &&
    (t.object_id === 0 ? t.name === '' : integer(t.object_id, 1, U32) && label(t.name)),
  bring: t => has(t, ['item', 'amount', 'leader']) && label(t.item) && integer(t.amount, 1, 100000) && label(t.leader),
  give: t => TARGETS.bring(t),
  retreat: t => has(t, ['destination_room']) && integer(t.destination_room),
  // The person's own square. With a leader and a place it moves when he does.
  formation: t => typeof t.moved === 'boolean' && (has(t, ['shape', 'facing', 'col', 'row', 'moved']) || (has(t, ['shape', 'facing', 'col', 'row', 'moved', 'leader', 'place']) && label(t.leader) && integer(t.place, 1, 80))) &&
    FORMATION_SHAPES.includes(t.shape) && integer(t.facing, 0, 359) && integer(t.col, 1, 4096) && integer(t.row, 1, 4096),
  use: t => has(t, ['item']) && label(t.item),
  equip: t => has(t, ['item']) && label(t.item),
  rest: t => has(t, []),
};
const BINDING = ['fleet', 'broker_pid', 'agent', 'character', 'player_id', 'room', 'room_resource_id', 'room_security_u32'];

function checkedOrder(value) {
  const bad = why => refuse('bad-request', why, 400);
  if (!has(value, ['id', 'clicked_at', 'binding', 'action', 'target'])) bad('an order has id, clicked_at, binding, action and target');
  const { id, clicked_at, binding: b, action, target } = value;
  if (!nonce(id) || !integer(clicked_at)) bad('invalid order id or time');
  if (!has(b, BINDING) || !label(b.fleet) || !label(b.agent) || !label(b.character) || !integer(b.broker_pid) ||
      !integer(b.player_id, 1, U32) || !integer(b.room) || !integer(b.room_resource_id, 1, U32) ||
      !integer(b.room_security_u32, 0, U32)) bad('invalid binding');
  if (!ORDER_ACTIONS.includes(action)) bad('unknown action');
  if (!TARGETS[action](target)) refuse('bad-target', `not a valid ${action} target`);
  return structuredClone(value);
}

// ---------------------------------------------------------------- places: fractional 1-based squares
const centre = (col, row) => ({ col: Math.floor(col) + 0.5, row: Math.floor(row) + 0.5 });
const placeOf = o => Number.isFinite(o?.x) && Number.isFinite(o?.y) ? { col: o.x / 64, row: o.y / 64 }
  : Number.isFinite(o?.col) && Number.isFinite(o?.row) ? centre(o.col, o.row) : null;
const apart = (a, b) => a && b ? Math.hypot(a.col - b.col, a.row - b.row) : null;

// ---------------------------------------------------------------- the room, as the watcher sees it
const contentsLive = look => look?.observation?.contents?.quality === 'live' && Array.isArray(look.objects);
const selfId = look => look?.you?.object_id ?? look?.you?.id ?? null;
// A player whose flag is missing counts as a player.
const isPlayer = o => o.is_player !== false;
const others = look => look.objects.filter(o => o && !o.is_self && o.id !== selfId(look));
const canAttack = o => !isPlayer(o) && Array.isArray(o.can) && o.can.includes('attack');
const canTake = o => !isPlayer(o) && Array.isArray(o.can) && o.can.includes('get');
const keyOf = o => `${o.id}\t${o.name}`;
const roomNumber = look => { const n = typeof look?.room === 'number' ? look.room : look?.room?.num; return integer(n) ? n : null; };

// Which room is the character in? The client's own file is newest; the map number comes from the
// look, and only once the look has caught up with the client. num is null until then.
// `live` is only true for a look that shows the room the client is in.
function whereabouts(look, rec) {
  const wire = look?.room_wire ?? null, num = roomNumber(look), live = contentsLive(look);
  if (rec) {
    const agrees = wire ? wire.room_resource_id === rec.room_resource && wire.room_security_u32 === rec.room_security : live;
    return { resource: rec.room_resource, security: rec.room_security, num: agrees ? num : null, live: live && agrees };
  }
  return live && wire ? { resource: wire.room_resource_id, security: wire.room_security_u32, num, live } : null;
}

const harmsBystanders = o => o.action === 'cast' && (o.safety.area || (o.safety.harmful && !o.object));
const playersHere = look => others(look).some(isPlayer);

// ---------------------------------------------------------------- the book
export class PersonOrders {
  #timer = null; #busy = null; #open = false; #enabled = false; #only = null; #ready = false; #now; #logged = new Map();
  #slots = new Map(); #byId = new Map(); #asking = new Map(); #asked = 0; #askedAlly = 0;

  // dir: the client context folder (it holds guide/ and native/).
  // facts(agent) -> { holder, claimPid, account, character, server, look, health_pct, lease } or null
  //   lease: absent for a local client. For a remote one { until }: the claim lives until then, and
  //   claimPid is the made-up pid its relayed files are written under (null until the first arrives).
  // Optional: agents() -> every roster agent; roomInfo(num) -> { name, room_resource }; brokerPid;
  // isUnderworld({ num, name }); tickMs, where 0 means the caller ticks.
  // guests: bridge players (m59-order-guests.mjs). nextExit(from, to, at) -> the way out toward a room;
  // whereIs(name) -> a character's room number; share(agent) -> what a person shares, with vitals;
  // spellSafety(name, aimed) -> { harmful, area }. facts may carry `carried(name)`: how many are in the pack, and
  // `worn(name)`: is it worn (null: not known just now); without `worn` nobody can see that of this person.
  // safeRoom(from) -> the nearest safe room; neverRoom(num) -> why nobody is sent there;
  // formationSquare({ shape, place, facing, room, at or leader }) -> the square of that place, from 1 (m59-ally-formation.mjs):
  //   `at` is a square on the ground, `leader` where he stands now.
  constructor({ dir, fleet, now = Date.now, facts, pidAlive, isUnderworld = r => /underworld/i.test(r?.name ?? ''),
                log = () => {}, agents = null, roomInfo = () => null, brokerPid = process.pid, tickMs = TICK_MS,
                guests = null, nextExit = () => null, whereIs = () => null, share = () => null, spellSafety = () => ({ harmful: true, area: true }),
                safeRoom = () => null, neverRoom = () => null, formationSquare = null }) {
    this.dir = dir; this.fleet = fleet; this.facts = facts; this.pidAlive = pidAlive; this.isUnderworld = isUnderworld;
    this.log = log; this.agents = agents; this.roomInfo = roomInfo; this.brokerPid = brokerPid; this.tickMs = tickMs; this.#now = now;
    this.guests = guests; this.nextExit = nextExit; this.whereIs = whereIs; this.share = share; this.spellSafety = spellSafety;
    this.safeRoom = safeRoom; this.neverRoom = neverRoom; this.formationSquare = formationSquare;
  }

  get enabled() { return this.#open && this.#enabled; }

  start() {
    if (this.#open) return;
    this.#open = true; this.#asked = this.#askedAlly = this.#now();
    if (this.tickMs) {
      this.#timer = setInterval(() => { if (!this.#busy) this.tick().catch(e => this.#say('tick', e.message)); }, this.tickMs);
      this.#timer.unref();
    }
  }

  // agents: the ones orders are on for; null or undefined means all of them.
  setEnabled(on, agents = null) { this.#enabled = !!on; this.#only = Array.isArray(agents) ? new Set(agents) : null; }

  // Every order has ended when this returns; the promise is the last write to the screens.
  close(reason = 'C&C reconnecting') {
    if (!this.#open) return Promise.resolve();
    this.#open = false; clearInterval(this.#timer); this.#timer = null;
    const slots = [...this.#slots.values()].filter(s => s.order);
    for (const s of slots) this.#end(s, 'cancelled', 'closing');
    return Promise.resolve(this.#busy).catch(() => {}).then(() => Promise.all(slots.map(s => this.#publish(s, reason))))
      .then(() => { this.#slots.clear(); });
  }

  // ---- calls from the companion
  async submit(value, { safety, from = null, ally = null } = {}) {
    this.#heard();
    const order = checkedOrder(value), b = order.binding, known = this.#byId.get(order.id);
    if (known) return this.#view(known, order.id);          // a retry of a request whose reply was lost
    if (!this.#allows(b.agent)) refuse('off', 'orders to people are switched off');
    if (b.fleet !== this.fleet || b.broker_pid !== this.brokerPid) refuse('changed', 'the harness restarted; click again');
    if (order.action !== 'cast') safety = NO_SAFETY;
    else if (typeof safety?.harmful !== 'boolean' || typeof safety?.area !== 'boolean') refuse('no-safety', 'a cast needs its safety');
    const slot = this.#slot(b.agent);
    // One at a time for each person, in the order they were clicked. The age is asked when its turn
    // comes, so a click that waited out a stall is as old as it is. C&C and the broker share a clock.
    const mine = slot.lane.then(() => {
      if (Math.abs(this.#now() - order.clicked_at) > CLICK_FRESH_MS) refuse('changed', 'that click is too old; click again');
      return this.#admit(slot, order, safety, { from: label(from) ? from : 'Commander', ally });
    });
    this.#asking.set(order.id, slot);
    slot.lane = mine.catch(() => {}).finally(() => { if (this.#asking.get(order.id) === slot) this.#asking.delete(order.id); });
    return mine;
  }

  state(id) {
    this.#heard();
    const o = this.#byId.get(id);
    return o ? this.#view(o, id) : null;
  }

  async cancel({ id = null, agent = null } = {}) {
    this.#heard();
    // BEHIND THE CLICK IT CANCELS. A submit reads files before its order exists, and a cancel that did
    // not wait found nothing to cancel: the order then appeared after the commander had given up on it.
    const slot = id !== null ? this.#slots.get(this.#byId.get(id)?.agent) ?? this.#asking.get(id) : this.#slots.get(agent);
    if (!slot) return { cancelled: 0 };
    const mine = slot.lane.then(() => this.#cancelNow(id, agent));
    slot.lane = mine.catch(() => {});
    return mine;
  }

  async #cancelNow(id, agent) {
    const o = id !== null ? this.#byId.get(id) : this.#slots.get(agent)?.order;
    // An id whose click was taken over by a newer one no longer speaks for the order.
    if (!o || o.done || (id !== null && o.id !== id)) return { cancelled: 0 };
    const slot = this.#slots.get(o.agent);
    this.#end(slot, 'cancelled', '');
    await this.#publish(slot);
    return { cancelled: 1 };
  }

  people() {
    this.#heard();
    if (!this.#open) return [];
    const out = [];
    for (const agent of this.#roster()) {
      const f = this.#facts(agent);
      if (f?.holder === 'person') out.push(this.#person(agent, f));
    }
    return out;
  }

  // ---- the same orders in the words a bot takes (m59-ally-orders.mjs), through the RTS gateway
  // Whoever sends one says who he is only for the screen: `from` is shown, never trusted. `heading`: which way the leader
  // looks, as the bots' order book saw him walk; used while a formation names no `facing` of its own.
  async ask({ id, agent, order, from = null, heading = null } = {}) {
    this.#heardAlly();
    const bad = why => refuse('bad-order', why, 400);
    if (!nonceLike(id) || !label(agent) || !order || typeof order !== 'object') bad('an order has an id, an agent and an order');
    const { kind } = order;
    // One request may ask several people under one id. The same id for the same person is the same click; for another it is not.
    const whose = this.#byId.get(idKey(id))?.agent ?? this.#asking.get(idKey(id))?.agent, key = whose === undefined || whose === agent ? idKey(id) : idKey(`${id}/${agent}`);
    if (kind === 'stand_down') { const known = this.#slots.get(agent)?.order?.id ?? null; await this.cancel({ agent }); return this.#allyOrder(agent, known) ?? { order_id: id, agent, kind, state: 'done', detail: 'as you were' }; }
    if (NOT_FOR_PEOPLE[kind]) bad(NOT_FOR_PEOPLE[kind]);
    const f = this.#facts(agent);
    if (f?.holder !== 'person') refuse('not-person', 'no person is playing that character');
    const slot = this.#slot(agent);
    if (integer(f.claimPid)) await this.#read(slot, f.claimPid);
    const rec = slot.rec, look = f.look, where = rec ? whereabouts(look, rec) : null, room = where?.num ?? null;
    if (!rec || room === null) refuse('no-client', 'not in the game yet');
    if (order.room !== undefined && !['go', 'hold', 'retreat'].includes(kind) && order.room !== room) refuse('changed', 'they are no longer in that room');
    const named = objectId => { const o = others(look).find(x => x.id === objectId); return o ?? refuse('bad-target', 'that target is gone'); };
    let action = kind, target, safety;
    if (kind === 'go') {
      if (order.room === room && order.col === undefined) bad('they are in that room');
      [action, target] = order.room === room ? ['move', { col: order.col, row: order.row }] : ['route', { destination_room: order.room }];
    } else if (kind === 'hold') {
      if (order.room !== undefined && order.room !== room) refuse('changed', 'they are no longer in that room');
      const me = placeOf(look?.you);
      if (order.col === undefined && !me) refuse('no-client', 'not in the game yet');
      target = { col: order.col ?? Math.floor(me.col), row: order.row ?? Math.floor(me.row), seconds: 600 };
    } else if (kind === 'follow') target = { leader: order.leader };
    else if (kind === 'assist') target = { leader: order.leader, object_id: order.target_id ?? 0, name: order.target_name ?? '' };
    else if (kind === 'attack') target = { object_id: order.target_id, name: order.name };
    else if (kind === 'take') target = { object_id: order.target_id, name: named(order.target_id).name };
    else if (kind === 'attack_all' || kind === 'take_all') target = { name: order.name };
    else if (HANDS_OVER.has(kind)) target = { item: order.item, amount: order.amount ?? 1, leader: order.leader };
    else if (kind === 'retreat') {
      const to = order.room ?? this.safeRoom(room), never = to ? this.neverRoom(to) : null;
      if (!to) refuse('bad-target', 'no safe room is known from where they are');
      if (never) refuse('bad-target', `nobody is sent there: ${never}`);
      if (to === room) refuse('bad-target', 'they are in that safe room already');
      target = { destination_room: to };
    } else if (kind === 'formation') target = this.#ownPlace(order, look, room, integer(heading, 0, 359) ? heading : 90);
    else if (kind === 'use') target = { item: order.item };
    else if (kind === 'equip') { if (order.item === undefined) bad('name the item: a person knows best what suits them'); target = { item: order.item }; }
    else if (kind === 'rest') { if (order.until !== undefined) bad('a person decides how long they rest'); target = {}; }
    else if (kind === 'cast') {
      const aim = order.target_id === undefined ? null : order.target_id === rec.player_id ? { id: rec.player_id, name: f.character } : named(order.target_id);
      target = { spell_id: 0, spell_name: order.spell, object_id: aim?.id ?? 0, name: aim?.name ?? '' };
      safety = this.spellSafety(order.spell, !!aim);
    } else bad('they cannot be asked that');
    await this.submit({ id: key, clicked_at: this.#now(), action, target,
      binding: { fleet: this.fleet, broker_pid: this.brokerPid, agent, character: f.character, player_id: rec.player_id, room,
        room_resource_id: rec.room_resource, room_security_u32: rec.room_security } }, { safety, from, ally: { order_id: id, kind, order: { ...order } } });
    return this.#allyOrder(agent, key);
  }

  /** The square a person takes in a formation. `first_place` is this person's: whoever asks several counts it up. */
  #ownPlace(order, look, room, heading) {
    if (!this.formationSquare) refuse('bad-target', 'this harness cannot place a formation');
    const fixed = order.col !== undefined, place = order.first_place ?? 1;
    const him = fixed ? { col: order.col, row: order.row } : placeOf(others(look).find(x => isPlayer(x) && sameText(x.name, order.leader)));
    if (!him) refuse('bad-target', `${order.leader} is not in their room`);
    const facing = order.facing ?? heading, at = this.#placeSquare({ [fixed ? 'at' : 'leader']: him, shape: order.shape, facing, place, room });
    if (!at) refuse('bad-target', 'there is no room for them in that formation');
    // The bots turn with a leader who walks another way; a person's place turns with them (#watchLeader).
    return { shape: order.shape, facing, ...at, ...(fixed ? {} : { leader: order.leader, place }) };
  }
  #placeSquare({ at: ground, leader, ...rest }) {
    const whole = p => p && { col: Math.floor(p.col), row: Math.floor(p.row) };
    let at = null; try { at = this.formationSquare({ at: whole(ground) ?? null, leader: whole(leader) ?? null, ...rest }); } catch (e) { this.#say('formation', e.message); }
    return integer(at?.col, 1, 4096) && integer(at?.row, 1, 4096) ? { col: at.col, row: at.row, moved: at.moved === true } : null;
  }

  /** One row for each person who can be asked or who shares something: what the ally roster shows of them. */
  allyRows() {
    this.#heardAlly();
    if (!this.#open) return [];
    const out = [];
    for (const agent of this.#roster()) {
      const f = this.#facts(agent);
      if (f?.holder !== 'person') continue;
      const p = this.#person(agent, f), slot = this.#slots.get(agent), look = f.look ?? null, rec = slot?.rec, g = f.guest ? this.guests.get(agent) : null;
      const shared = (g ? g.share : this.#share(agent)?.parts) ?? { vitals: false, pack: false, vault: false, abilities: false };
      const num = rec && p.session ? whereabouts(look, rec).num : roomNumber(look), me = placeOf(look?.you);
      const vitals = shared.vitals ? (g ? g.vitals : this.#share(agent)?.vitals) ?? null : null;
      out.push({ agent, character: p.character, guest: !!f.guest, askable: p.display === 'ready', display: p.display, shared, vitals,
        room: num === null ? null : { num, name: look?.room?.name ?? this.#room(num).name }, at: me && num !== null ? { col: Math.floor(me.col), row: Math.floor(me.row) } : null,
        object_id: selfId(look), seen_at: g?.at ?? (rec && p.session ? rec.at : null), activity: p.activity,
        order: slot?.order ? this.#allyOrder(agent) : null,
        recent: (slot?.ended ?? []).slice(-5).reverse().map(o => this.#allyView(o)) });
    }
    return out;
  }

  /** What a bridge player's screen draws. */
  drawn(agent) {
    const slot = this.#slots.get(agent), now = this.#now(), g = this.guests?.get(agent);
    if (!slot || !g) return [];
    return [...slot.ended.filter(o => now - o.endedAt < LINGER_MS && o.session === g.session).slice(-3), ...(slot.order ? [slot.order] : [])].map(o => {
      const d = this.#drawn(o, now), place = o.action === 'formation' ? d.ground : o.many?.near?.place ?? o.object?.place ?? o.leadPlace ?? d.ground;
      return { id: o.guideId, rev: o.rev, kind: o.action, state: o.state, code: o.code || null, from: o.from ?? null, title: d.title, left_ms: d.left_ms, quiet: o.quiet,
        room: o.room, here: g.rec.room_resource === o.room_resource && g.rec.room_security === o.room_security,
        col: place ? Math.floor(place.col) : null, row: place ? Math.floor(place.row) : null,
        objects: (d.marks ?? []).map(m => ({ id: m.object_id, name: m.name })), count: d.count ?? null,
        next: d.next ? { col: d.next.col, row: d.next.row, to: d.next.room, to_name: d.next.name, rooms_left: d.next.rooms_left } : null,
        destination: d.destination ? { room: o.target.destination_room, name: d.destination.name } : null, destination_room: o.target.destination_room ?? null,
        name: o.object?.name ?? (o.target.name || null), shape: o.target.shape ?? null, facing: o.target.facing ?? null, item: o.target.item ?? null, amount: o.target.amount ?? null, spell: o.target.spell_name ?? null, harmful: o.action === 'cast' ? o.safety.harmful : null, leader: o.target.leader ?? null };
    });
  }

  #heardAlly() { this.#askedAlly = this.#now(); }
  #share(agent) { try { return this.share(agent) ?? null; } catch (e) { this.#say('share:' + agent, e.message); return null; } }
  #allyOrder(agent, id = null) {
    const o = id === null ? this.#slots.get(agent)?.order : this.#byId.get(id);
    return o ? this.#allyView(o) : null;
  }
  #allyView(o) {
    const a = o.ally, progress = o.progress ?? null;
    return { order_id: a?.order_id ?? o.id, agent: o.agent, kind: a?.kind ?? o.action, state: o.state, detail: inWords(o), since: o.createdAt, changed_at: o.endedAt ?? o.stateAt ?? o.createdAt,
      ...(o.code ? { code: o.code } : {}), ...(o.object && !ROAM.has(o.action) ? { name: o.object.name } : o.target.name ? { name: o.target.name } : {}), ...(o.target.leader ? { leader: o.target.leader } : {}),
      ...(o.target.item ? { name: o.target.item } : {}), room: o.target.destination_room ?? o.room, ...(o.many ? { count: o.many.done } : {}), to: goingTo(o), ...(o.target.shape && !o.done ? { formation: { shape: o.target.shape, place: a?.order?.first_place ?? 1 } } : {}), ...(progress ? { progress } : {}) };
  }

  // ---- one round: read each claimed client's file, judge its order, write what changed
  tick() {
    if (this.#busy) return this.#busy;
    if (!this.#open) return Promise.resolve();
    this.#busy = this.#round().finally(() => { this.#busy = null; });
    return this.#busy;
  }

  async #round() {
    this.#forget();
    const agents = new Set([...this.#roster().filter(a => this.#allows(a)), ...[...this.#slots.values()].filter(s => s.order || s.out).map(s => s.agent)]);
    await Promise.all([...agents].map(async agent => {
      try { await this.#visit(agent); } catch (e) { this.#say('round:' + agent, e.message); }
    }));
  }

  async #visit(agent) {
    const f = this.#facts(agent), known = this.#slots.get(agent);
    if (f?.holder !== 'person' && !known?.order && !known?.out) return;
    const slot = this.#slot(agent), pid = f?.holder === 'person' ? f.claimPid : slot.order?.pid;
    if (slot.order && !this.#allows(agent)) this.#end(slot, 'cancelled', '');
    if (integer(pid)) await this.#read(slot, pid);
    if (!this.#open) return;
    this.#observe(slot, f);
    if (slot.order) this.#judge(slot, this.#facts(agent));
    await this.#publish(slot);
  }

  #slot(agent) {
    let s = this.#slots.get(agent);
    if (!s) this.#slots.set(agent, s = { agent, pid: null, rec: null, order: null, old: false, ended: [], out: null, lane: Promise.resolve(),
      clicks: [], soundAt: -Infinity, zeroAt: -Infinity, trail: [], writing: Promise.resolve() });
    return s;
  }

  #roster() {
    const all = this.agents ? [...this.agents()] : this.#only ? [...this.#only] : [], guests = this.guests?.agents() ?? [];
    return [...(all.length ? all : this.#only ?? []), ...guests];
  }
  // A trial of a few fleet characters says nothing about bridge players: they said yes in their own game.
  #allows(agent) { return this.enabled && (!this.#only || this.#only.has(agent) || !!this.guests?.get(agent)); }
  #facts(agent) { try { return this.guests?.facts(agent) ?? this.facts(agent) ?? null; } catch (e) { this.#say('facts:' + agent, e.message); return null; } }
  // Is the client that holds this claim still there? A local one is a running process. A remote one is a
  // lease: its end is what a dead pid is for a local client. Neither kind can stand in for the other.
  #alive(pid, f) {
    if (pid >= REMOTE_CLIENT_PID) return f?.holder === 'person' && f.claimPid === pid && this.#now() < (f.lease?.until ?? 0);
    return !(f?.lease && f.claimPid === pid) && this.pidAlive(pid);
  }
  #heard() { this.#asked = this.#now(); }
  #say(key, text) {     // the same complaint at most once a minute
    const t = this.#now();
    if (t - (this.#logged.get(key) ?? -Infinity) < 60_000) return;
    this.#logged.set(key, t); this.log(`[orders] ${key}: ${text}`);
  }

  // ---- files
  async #folders() {
    if (this.#ready) return;
    // The client writes only when guide/in exists, so the folder is the invitation.
    for (const d of ['in', 'out']) await fsp.mkdir(join(this.dir, 'guide', d), { recursive: true });
    this.#ready = true;
  }

  async #read(slot, pid) {
    const guest = this.guests?.rec(slot.agent);
    if (guest) { if (slot.pid !== guest.pid) { slot.pid = guest.pid; slot.trail = []; } slot.rec = guest; slot.old = false; return; }
    if (this.enabled) await this.#folders();
    if (slot.pid !== pid) { slot.pid = pid; slot.rec = null; slot.trail = []; }
    let text = null;
    try { text = await fsp.readFile(join(this.dir, 'guide', 'in', pid + '.tsv'), 'utf8'); }
    catch (e) { if (e.code !== 'ENOENT') this.#say('read:' + slot.agent, e.code); }
    // While the client replaces its file, one read can miss it. A client that has written one is not an old one.
    slot.old = text === null && !slot.rec && await this.#oldClient(pid);
    const rec = text === null ? null : parseGuideRequest(text, this.#now());
    // A bad or half-seen file is only silence. Silence has its own, much longer, limit.
    if (rec && rec.pid === pid && slot.pid === pid && rec.at >= (slot.rec?.at ?? 0)) slot.rec = rec;
  }

  // Older clients write native/<pid>.tsv and no guide file: "has no order display" is not "not playing".
  async #oldClient(pid) {
    try { return Math.abs(this.#now() - (await fsp.stat(join(this.dir, 'native', pid + '.tsv'))).mtimeMs) < 10_000; }
    catch { return false; }
  }

  #publish(slot, status = '') {
    slot.writing = slot.writing.then(() => this.#write(slot, status)).catch(e => this.#say('write:' + slot.agent, e.code ?? e.message));
    return slot.writing;
  }

  async #write(slot, status) {
    const now = this.#now(), pid = slot.order?.pid ?? slot.out?.pid ?? slot.ended.at(-1)?.pid;
    if (!pid || slot.agent.startsWith('p-') && this.guests) return;       // his bridge asks for `drawn`
    const session = slot.order?.session ?? slot.ended.at(-1)?.session ?? slot.out?.session;
    const ended = slot.ended.filter(o => now - o.endedAt < LINGER_MS && o.pid === pid && o.session === session).slice(-3);
    const orders = [...ended, ...(slot.order ? [slot.order] : [])];
    const file = join(this.dir, 'guide', 'out', pid + '.tsv');
    if (!orders.length && !status) {
      // One empty file clears the screen, then silence. A client that is gone gets no file at all.
      if (!slot.out) return;
      if (!this.#alive(pid, this.#facts(slot.agent))) { slot.out = null; await fsp.rm(file, { force: true }); return; }
    }
    const shown = orders.map(o => { const d = this.#drawn(o, now); return slot.rec?.caps.includes('orders2') ? d : { ...d, marks: [], count: null, next: null, bring: null, leader: null, from: null, item: null, formation: null }; });
    const key = JSON.stringify([pid, session, status, shown.map((o, i) => ({ ...o, left_ms: this.#deadline(orders[i]) }))]);
    if (slot.out?.key === key && now - slot.out.at < HEARTBEAT_MS) return;
    await this.#folders();
    await writeWhole(file, renderGuide({ at: now, pid, session, status, orders: shown }), { tmp: join(this.dir, 'guide', 'out', pid + '.tmp') });
    slot.out = orders.length ? { key, at: now, pid, session } : null;
  }

  #drawn(o, now) {
    const t = o.target, at = ['exit', 'move', 'hold', 'formation'].includes(o.action);
    const marks = o.many ? o.many.here.map(x => ({ object_id: x.id, name: x.name })) : o.object ? [{ object_id: o.object.id, name: o.object.name }] : o.leadId ? [{ object_id: o.leadId, name: t.leader }] : [];
    const spot = o.action === 'take' && o.object?.place ? { col: Math.floor(o.object.place.col), row: Math.floor(o.object.place.row) } : null;
    const room = 'destination_room' in t ? this.#room(t.destination_room) : null;
    return { id: o.guideId, rev: o.rev, action: o.action, state: o.state, left_ms: o.done ? 0 : Math.max(0, this.#deadline(o) - now),
      room_resource: o.room_resource, room_security: o.room_security, quiet: o.quiet, title: titleOf(o, room),
      ground: at ? { col: t.col, row: t.row } : spot,
      marks: marks.slice(0, 32), count: o.many ? { done: o.many.done, left: o.many.here.length } : null, next: o.done ? null : o.next ?? null,
      bring: HANDS_OVER.has(o.action) ? { item: t.item, amount: t.amount, asker: t.leader } : null, leader: t.leader ?? null, from: o.from ?? null,
      item: ANYWHERE.has(o.action) ? t.item ?? null : null, formation: t.shape ? { shape: t.shape, facing: t.facing } : null,
      object: o.object ? { object_id: o.object.id, name: o.object.name,
        friendly: o.action === 'regroup' || o.action === 'take' || (o.action === 'cast' && !o.safety.harmful) } : null,
      destination: room, spell: o.action === 'cast' ? { name: t.spell_name, harmful: o.safety.harmful } : null };
  }

  #room(num) {
    let r = null; try { r = this.roomInfo(num); } catch (e) { this.#say('room', e.message); }
    return { name: label(r?.name) ? r.name : `room ${num}`, room_resource: integer(r?.room_resource, 0, U32) ? r.room_resource : 0 };
  }

  // ---- admission
  async #admit(slot, click, safety, { from, ally } = {}) {
    const b = click.binding, before = this.#facts(b.agent);
    if (before?.holder !== 'person') refuse('not-person', 'no person is playing that character');
    const pid = before.claimPid;
    if (!integer(pid) || !this.#alive(pid, before)) refuse('no-client', 'their client is not running');
    await this.#read(slot, pid);
    // Everything below is one uninterrupted step, on facts read again after the waiting.
    const now = this.#now(), f = this.#facts(b.agent), rec = slot.rec;
    if (!this.#allows(b.agent)) refuse('off', 'orders to people are switched off');
    if (f?.holder !== 'person') refuse('not-person', 'no person is playing that character');
    if (slot.old) refuse('no-display', 'no order display on their client');
    if (f.claimPid !== pid || slot.pid !== pid || !this.#alive(pid, f) || !rec || now - rec.at > ADMIT_FRESH_MS || !belongs(rec, f))
      refuse('no-client', 'not in the game yet');
    if (!rec.caps.includes('orders')) refuse('no-display', 'no order display on their client');
    if (NEW_KINDS.has(click.action) && !rec.caps.includes('orders2')) refuse('no-display', 'their client cannot show that kind of order');
    if (NEWEST_KINDS.has(click.action) && !(rec.kinds ? rec.kinds.includes(click.action) : rec.caps.includes('orders2') && rec.caps.includes('orders3')))
      refuse('no-display', 'their client cannot show that kind of order');
    if (!rec.display || this.#share(b.agent)?.accepting === false) refuse('hidden', 'orders are hidden on their screen');
    const where = whereabouts(f.look, rec);
    if (b.character !== f.character || rec.player_id !== b.player_id || rec.room_resource !== b.room_resource_id ||
        rec.room_security !== b.room_security_u32 || (where.num !== null && where.num !== b.room))
      refuse('changed', 'the character or its room changed; click again');
    const object = this.#target(click, safety, f.look, rec, where.live);
    this.#inHand(click, f);

    slot.clicks = slot.clicks.filter(t => now - t < 1000);
    if (slot.clicks.length >= RATE) refuse('rate', 'too many orders at once');
    slot.clicks.push(now);

    const next = { action: click.action, target: click.target, safety, object, from, ally };
    const o = slot.order;
    if (o && o.pid === pid && o.session === rec.session && isUpdate(o, next, now)) this.#update(slot, click, next, now);
    else {
      if (o) this.#end(slot, 'replaced', '');
      this.#create(slot, click, next, rec, now);
      const carried = ['take', 'take_all'].includes(click.action) ? click.target.name : HANDS_OVER.has(click.action) ? click.target.item : null;
      if (carried) slot.order.pack = { name: carried, base: this.#carried(f, carried), last: null, given: 0 };
      if (MANY.has(click.action)) slot.order.many = { here: [], done: 0, seen: 0, gone: new Map(), ids: new Set(), noneAt: null, watchId: null, near: null };
    }
    this.#byId.set(click.id, slot.order);
    this.#judge(slot, f);
    const mine = this.#byId.get(click.id);
    await this.#publish(slot);
    return this.#view(mine, click.id);
  }

  /** A person is not asked for what they plainly cannot do, nor for what nobody could see them do. */
  #inHand(click, f) {
    if (!['use', 'equip'].includes(click.action)) return;
    const { item } = click.target;
    if (click.action === 'equip') {
      if (typeof f.worn !== 'function') refuse('bad-target', 'what they wear cannot be seen from here, so nobody could tell when it is done');
      if (this.#wears(f, item) === true) refuse('bad-target', `they are wearing ${item} already`);
    }
    if (this.#carried(f, item) === 0) refuse('bad-target', `they have no ${item}`);
  }

  // The PvE rules. Everything a target must be, in the room as it is this moment.
  #target(click, safety, look, rec, live) {
    const { action, target: t } = click;
    if (action === 'move' || action === 'hold' || action === 'formation') {
      const size = look?.room?.size;
      if ((size?.cols && t.col > size.cols) || (size?.rows && t.row > size.rows)) refuse('bad-target', 'that square is outside the room');
      return null;
    }
    if (action === 'exit' || TO_ROOM.has(action) || ANYWHERE.has(action)) return null;
    if (ROAM.has(action)) {
      if (sameText(t.leader, click.binding.character)) refuse('bad-target', 'they cannot follow themselves');
      if (action !== 'assist' || !t.object_id) return null;
      const found = live ? others(look).find(o => o.id === t.object_id && o.name === t.name) : null;
      if (found && !canAttack(found)) refuse('bad-target', isPlayer(found) ? 'never at a player' : 'that cannot be attacked');
      return found ? { id: found.id, name: found.name, self: false, player: false, place: placeOf(found) } : null;   // he is not there yet
    }
    if (MANY.has(action)) {
      if (!live) refuse('bad-target', 'waiting to see what is around them');
      if (!others(look).some(o => sameText(o.name, t.name) && (action === 'attack_all' ? canAttack(o) : canTake(o)))) refuse('bad-target', action === 'attack_all' ? `there is no ${t.name} here` : `there is no ${t.name} on the floor`);
      return null;
    }
    const own = action === 'cast' && t.object_id === click.binding.player_id;
    if (own && t.name !== click.binding.character) refuse('bad-target', 'that is not this character');
    if (action !== 'regroup' && !live) refuse('bad-target', 'waiting to see what is around them');
    let object = null;
    if (own) object = { id: rec.player_id, name: t.name, self: true, player: true, place: null };
    else if (t.object_id) {
      if (action === 'regroup' && t.object_id === click.binding.player_id) refuse('bad-target', 'they are that character');
      const found = live ? others(look).filter(o => o.id === t.object_id && o.name === t.name) : [];
      if (live && found.length !== 1) refuse('bad-target', 'that target is gone');
      if (found[0] && action === 'regroup' && !isPlayer(found[0])) refuse('bad-target', 'that is not a player');
      if (found[0] && action === 'take' && !canTake(found[0])) refuse('bad-target', 'that cannot be picked up');
      if (found[0] && (action === 'attack' || safety.harmful) && !canAttack(found[0]))
        refuse('bad-target', isPlayer(found[0]) ? 'never at a player' : 'that cannot be attacked');
      object = { id: t.object_id, name: t.name, self: false, player: found[0] ? isPlayer(found[0]) : true, place: placeOf(found[0]) };
    }
    if (own && safety.harmful) refuse('bad-target', 'never at a player');
    if (action === 'cast' && harmsBystanders({ action, safety, object }) && playersHere(look)) refuse('players-near', 'other players are here');
    return object;
  }

  #create(slot, click, next, rec, now) {
    const loud = now - slot.soundAt >= SOUND_MS;
    if (loud) slot.soundAt = now;
    const b = click.binding;
    slot.order = { ...next, id: click.id, guideId: click.id, agent: slot.agent, pid: rec.pid, session: rec.session, rev: 1,
      state: 'asked', done: false, code: '', room: b.room, room_resource: b.room_resource_id, room_security: b.room_security_u32,
      createdAt: now, clickedAt: now, expiresAt: now + this.#limit(next), quiet: !loud, distance: null,
      shown: false, acceptedAt: null, liveAt: now, watchId: null, seenKeys: new Set(), goneAt: null, roomKey: b.room_resource_id + ':' + b.room_security_u32, changedAt: now, measured: null, anchor: null, progressAt: now, path: [] };
  }

  #update(slot, click, next, now) {
    const o = slot.order;
    // The click that asked before now reads "replaced"; the mark on the screen keeps its name, so
    // what the person already answered still counts.
    this.#byId.set(o.id, { ...o, state: 'replaced', done: true, code: '', endedAt: now });
    const moved = JSON.stringify([o.target, o.safety]) !== JSON.stringify([next.target, next.safety]);
    // The binding was checked just now, so the newest click also says where the person is.
    const b = click.binding;
    Object.assign(o, next, { id: click.id, clickedAt: now, createdAt: now, expiresAt: now + this.#limit(next), goneAt: null,
      room: b.room, room_resource: b.room_resource_id, room_security: b.room_security_u32 });
    if (moved) { o.rev++; o.quiet = o.shown || o.quiet; o.path = []; o.anchor = null; o.progressAt = now; o.seenKeys = new Set(); o.watchId = null; }
  }

  #limit(next) { return next.action === 'formation' && next.target.leader ? BESIDE_LIMIT_MS : next.action === 'hold' ? (next.target.seconds + 30) * 1000 : LIMIT_MS[next.action]; }
  // Nobody has asked about any order for a minute: it may not outlive the commander for long.
  // Worked out each time, so a commander who comes back gets the full time back.
  #deadline(o) {
    if (o.done) return o.expiresAt;
    // An order that came through the gateway is kept alive by whoever reads the ally roster.
    if (o.ally) return this.#now() - this.#askedAlly > COMMANDER_GONE_MS ? Math.min(o.expiresAt, this.#askedAlly + COMMANDER_GONE_MS + COMMANDER_GRACE_MS) : o.expiresAt;
    return this.#now() - this.#asked > COMMANDER_GONE_MS ? Math.min(o.expiresAt, this.#asked + COMMANDER_GONE_MS + COMMANDER_GRACE_MS) : o.expiresAt;
  }

  // ---- what the person is doing, order or not
  #observe(slot, f) {
    const now = this.#now(), rec = slot.rec;
    if (f?.health_pct === 0) slot.zeroAt = now;
    if (rec?.position && slot.trail.at(-1)?.at !== rec.at)
      slot.trail.push({ at: rec.at, room: rec.room_resource, col: rec.position.x / 1024 + 1, row: rec.position.y / 1024 + 1 });
    slot.trail = slot.trail.filter(p => now - p.at < 2500);
  }

  // ---- the judgement. First match wins; an ended order is never judged again.
  #judge(slot, f) {
    const o = slot.order, now = this.#now(), end = (state, code) => this.#end(slot, state, code);
    const rec = slot.rec && slot.rec.pid === o.pid ? slot.rec : null;

    // 1. Still the same person at the same client?
    if (!this.#alive(o.pid, f)) return end('failed', 'client-gone');
    if (f && f.holder !== 'person') return end('failed', 'control-returned');
    if (f && f.claimPid !== o.pid) return end('failed', 'client-gone');
    if (rec && (rec.session !== o.session || (f && !belongs(rec, f)))) return end('failed', 'client-gone');
    if (now - (rec?.at ?? o.createdAt) > SILENT_MS) return end('failed', 'client-gone');
    const heard = rec && now - rec.at <= 6000 ? rec : null, look = f?.look ?? null;

    // 2. Still in a room where the order means something?
    const where = whereabouts(look, heard);
    const along = ROAM.has(o.action) || ANYWHERE.has(o.action);
    if (along && where && (where.resource !== o.room_resource || where.security !== o.room_security || where.num !== null && o.room !== null && where.num !== o.room)) {
      if (where.num !== null && this.isUnderworld({ num: where.num, name: look?.room?.name ?? null })) return end('expired', 'died');
      Object.assign(o, { room_resource: where.resource, room_security: where.security, room: where.num ?? o.room, watchId: null, seenKeys: new Set() });
      if (o.action === 'assist') o.object = null;
    }
    if (along && where?.num) o.room = where.num;
    this.#way(o, where, look);
    const here = !where || (where.resource === o.room_resource && where.security === o.room_security && (where.num === null || where.num === o.room));
    const roomKey = where ? where.resource + ':' + where.security : o.roomKey;
    if (roomKey !== o.roomKey) { o.roomKey = roomKey; o.changedAt = now; }
    if (!here) {
      const known = where.num !== null, room = { num: where.num, name: known ? look?.room?.name ?? null : null };
      const died = (known && this.isUnderworld(room)) || (slot.zeroAt <= o.changedAt + 1000 && o.changedAt - slot.zeroAt <= DEATH_MS);
      if (known && !IN_ROOM.has(o.action) && where.num === o.target.destination_room) return end('completed', '');
      if (died) return end('expired', 'died');
      // Wait a moment for the room's number: it tells a death from a walk through a door.
      if (IN_ROOM.has(o.action) && (known || now - o.changedAt >= ROOM_KNOWN_MS)) return end('expired', 'left-room');
      if (o.action === 'exit' && known) return end('expired', 'left-room');
    }
    if (here && TO_ROOM.has(o.action) && where?.num === o.target.destination_room) return end('completed', '');

    if (o.action === 'equip' && this.#wears(f, o.target.item) === true) return end('completed', '');

    // 3. Still allowed? The same rules as at the click, for as long as the order lives.
    if (here && where?.live) {
      o.liveAt = now;
      const verdict = this.#watchMany(o, look, f, now) ?? this.#watchLeader(o, look, f, now) ?? this.#watchTarget(o, look, heard, now) ?? this.#watchPack(o, f, now);
      if (verdict) return end(...verdict);
      if (harmsBystanders(o) && playersHere(look)) return end('failed', 'players-near');
    } else {
      o.goneAt = null;
      if (here && now - o.liveAt > (CONTENTS_GRACE_MS[o.action] ?? Infinity)) return end('failed', 'contents-lost');
    }

    // 4. What the client reports. Each fact is repeated until the order goes, so nothing is missed.
    const facts = (heard?.facts ?? []).filter(s => s.order_id === o.guideId && s.rev <= o.rev);
    const said = fact => facts.some(s => s.fact === fact), saidNow = fact => facts.some(s => s.fact === fact && s.rev === o.rev);
    if (saidNow('invalid')) return end('failed', 'bad-target');
    if (said('declined')) return end('declined', '');
    if (facts.length) o.shown = true;
    if (said('accepted')) o.acceptedAt ??= now;
    // Away from the order's own room (most of a route) nothing can be measured or reached, but the answer
    // and the clock still count: steps 5 and 6 are for every room.
    if (here) this.#measure(o, slot, look, heard, now);
    else { o.measured = false; o.distance = null; o.progressAt = now; }
    if (here && saidNow('near') && (o.action === 'move' || o.action === 'regroup' || (o.action === 'exit' && o.target.destination_room === o.room)))
      return end('completed', '');
    if (here && o.action === 'formation' && !o.target.leader && o.shown && o.measured && o.distance <= PLACE_NEAR) return end('completed', '');
    // Only what nothing can measure is finished by saying so. Everything else needs evidence.
    if (saidNow('done') && BY_WORD.has(o.action) && o.acceptedAt !== null && now - o.acceptedAt >= TAP_AGAIN_MS)
      return end('completed', '');
    if (here && o.action === 'hold' && o.shown && now >= o.createdAt + o.target.seconds * 1000 && o.measured && o.distance <= 2) return end('completed', '');

    // 5. How it is going.
    const foe = o.action === 'attack' || (o.action === 'assist' && o.object) ? heard?.target?.object_id === o.object.id
      : o.action === 'attack_all' && !!heard?.target && o.many.ids.has(heard.target.object_id);
    const engaged = here && (foe || (['attack', 'attack_all'].includes(o.action) && o.measured && o.distance <= 2)
      || (['follow', 'assist'].includes(o.action) && o.acceptedAt !== null && o.measured && o.distance <= WITH_LEADER)
      || (o.action === 'formation' && o.acceptedAt !== null && o.measured && o.distance <= PLACE_NEAR));
    const before = o.state;
    const closer = o.measured && ['move', 'exit', 'regroup', 'take', 'take_all', 'attack_all', 'follow', 'assist', 'bring', 'give', 'formation'].includes(o.action) && o.path.some(p => now - p.at <= 3000 && p.d - o.distance >= 3);
    if (engaged) o.progressAt = now;
    if (o.state === 'doing') { if (now - o.progressAt >= STALL_MS) o.state = 'stalled'; }
    else if (o.state === 'stalled') { if (o.progressAt === now) o.state = 'doing'; }
    else if (engaged || closer) { o.state = 'doing'; o.progressAt = now; }
    else if (o.acceptedAt !== null) o.state = 'accepted';
    else if (said('seen')) o.state = 'seen';
    if (o.state !== before) o.stateAt = now;

    // 6. Out of time.
    if (!o.shown && now - o.createdAt >= NOT_SHOWN_MS) return end('failed', 'not-shown');
    if (now >= this.#deadline(o)) return end('expired', 'time');
  }

  // Follow the ordered object through this look. Returns an ending, or nothing.
  // SAVES RENUMBER OBJECTS, and a death beside a second rat looks almost the same. A new id is
  // believed only when the character's own id changed too, or the candidate was not here before.
  #watchTarget(o, look, rec, now) {
    if (!o.object) return null;
    if (o.object.self) { const id = rec?.player_id ?? selfId(look); if (integer(id) && id !== o.object.id) { o.object.id = id; o.rev++; o.quiet = true; } return null; }
    const here = others(look), mine = selfId(look), saved = o.watchId !== null && mine !== null && mine !== o.watchId;
    let hit = here.find(x => x.id === o.object.id && x.name === o.object.name) ?? null;
    if (!hit || saved) {
      const near = here.filter(x => x.name === o.object.name && (o.object.player ? isPlayer(x)
        : (apart(placeOf(x), o.object.place) ?? Infinity) <= 2) && (saved || o.object.player || !o.seenKeys.has(keyOf(x))));
      if (near.length > 1) return ['failed', 'target-changed'];
      if (near.length === 1) hit = near[0];
      else if (saved) return ['failed', 'target-changed'];
    }
    o.watchId = mine ?? o.watchId;
    o.seenKeys = new Set(here.map(keyOf));
    if (!hit) {
      o.goneAt ??= now;
      if (now - o.goneAt < GONE_MS || o.action === 'take') return null;           // a floor item: see #watchPack
      if (o.action === 'assist') { o.object = null; o.goneAt = null; o.rev++; o.quiet = true; return null; }
      return o.action === 'attack' ? ['completed', ''] : ['failed', 'target-changed'];
    }
    o.goneAt = null;
    if (['attack', 'assist'].includes(o.action) || o.safety.harmful) if (!canAttack(hit)) return ['failed', 'bad-target'];
    if (hit.id !== o.object.id) { o.object.id = hit.id; o.rev++; o.quiet = true; }
    o.object.player = isPlayer(hit);
    o.object.place = placeOf(hit) ?? o.object.place;
    return null;
  }

  // ---- the kinds that are about many things, about a leader, or about what is in the pack
  #carried(f, name) { try { const n = f?.carried?.(name); return Number.isFinite(n) ? n : null; } catch { return null; } }

  #wears(f, name) { try { const on = f?.worn?.(name); return typeof on === 'boolean' ? on : null; } catch { return null; } }

  /** All of one name, as they stand now. One that is gone for a moment is counted; a save, which renumbers all, is not. */
  #watchMany(o, look, f, now) {
    const m = o.many;
    if (!m) return null;
    const mine = selfId(look), saved = m.watchId !== null && mine !== m.watchId, fits = o.action === 'attack_all' ? canAttack : canTake;
    m.watchId = mine;
    m.here = others(look).filter(x => sameText(x.name, o.target.name) && fits(x));
    const ids = new Set(m.here.map(x => x.id));
    if (saved) m.gone.clear();
    else for (const id of m.ids) if (!ids.has(id)) m.gone.set(id, now);
    for (const [id, at] of m.gone) if (ids.has(id)) m.gone.delete(id); else if (now - at >= GONE_MS) { m.gone.delete(id); m.done++; }
    m.ids = ids;
    if (ids.size) { m.seen++; m.noneAt = null; } else m.noneAt ??= now;
    const me = placeOf(look?.you), near = m.here.map(x => ({ id: x.id, place: placeOf(x) })).filter(x => x.place);
    m.near = near.length ? near.reduce((a, b) => (apart(b.place, me) ?? 1e9) < (apart(a.place, me) ?? 1e9) ? b : a) : null;
    if (o.action === 'attack_all') return m.noneAt !== null && now - m.noneAt >= NONE_LEFT_MS ? ['completed', ''] : null;
    const have = this.#carried(f, o.target.name);
    if (o.pack.base === null) o.pack.base = have;
    if (m.noneAt === null || now - m.noneAt < GONE_MS) return null;
    if (have !== null && o.pack.base !== null && have > o.pack.base) return ['completed', ''];
    return now - m.noneAt < PACK_WAIT_MS ? null : ['failed', have === null ? 'pack-unknown' : 'not-carried'];
  }

  #watchLeader(o, look, f, now) {
    if (!ROAM.has(o.action) && !(o.action === 'formation' && o.target.leader)) return null;
    const him = others(look).find(x => isPlayer(x) && sameText(x.name, o.target.leader)) ?? null;
    o.leadId = him?.id ?? null; o.leadPlace = placeOf(him);
    if (him) o.leadAt = now;
    // The commander's new target may only now have come into sight.
    if (o.action === 'assist' && !o.object && o.target.object_id) {
      const foe = others(look).find(x => x.id === o.target.object_id && x.name === o.target.name);
      if (foe && canAttack(foe)) o.object = { id: foe.id, name: foe.name, self: false, player: false, place: placeOf(foe) };
    }
    if (o.action === 'formation' && him && now - (o.placedAt ?? 0) >= PLACE_AGAIN_MS) {
      const turns = o.ally?.order.facing === undefined, stands = { col: Math.floor(o.leadPlace.col), row: Math.floor(o.leadPlace.row) };
      if (turns) o.heading = headingOf(o.heading ?? null, stands, o.target.facing);
      const facing = turns ? o.heading.facing : o.target.facing;
      const at = this.#placeSquare({ leader: o.leadPlace, shape: o.target.shape, facing, place: o.target.place, room: o.room });
      if (at && (at.col !== o.target.col || at.row !== o.target.row || at.moved !== o.target.moved || facing !== o.target.facing)) {
        o.target = { ...o.target, ...at, facing }; o.rev++; o.quiet = true; o.placedAt = now; o.path = []; o.anchor = null; o.progressAt = now;
      }
    }
    if (!HANDS_OVER.has(o.action)) return null;
    const have = this.#carried(f, o.target.item), p = o.pack;
    if (have === null) return null;
    if (p.last !== null && have < p.last && now - (o.leadAt ?? -Infinity) <= LEADER_SEEN_MS) p.given += p.last - have;
    p.last = have;
    return p.given >= o.target.amount ? ['completed', ''] : null;
  }

  /** "It is gone from the floor" is not "you have it": somebody else may have been quicker. */
  #watchPack(o, f, now) {
    if (o.action !== 'take') return null;
    const have = this.#carried(f, o.object.name);
    if (o.pack.base === null) { o.pack.base = have; }
    if (o.goneAt === null) return null;
    if (have !== null && o.pack.base !== null && have > o.pack.base) return ['completed', ''];
    return now - o.goneAt < PACK_WAIT_MS ? null : ['failed', have === null ? 'pack-unknown' : 'not-carried'];
  }

  /** The way toward another room: worked out again in every room, never kept from the last one. */
  #way(o, where, look) {
    o.next = null; o.progress = null;
    const here = where?.num ?? null;
    if (here === null) return;
    let goal = TO_ROOM.has(o.action) ? o.target.destination_room : null;
    if (ROAM.has(o.action) && this.#now() - (o.leadAt ?? -Infinity) > LEADER_SEEN_MS) { try { goal = this.whereIs(o.target.leader) ?? null; } catch { goal = null; } }
    if (!integer(goal) || goal === here) return;
    if (o.lastRoom !== here) { if (o.lastRoom !== undefined) o.crossed = (o.crossed ?? 0) + 1; o.lastRoom = here; }
    let way = null; try { way = this.nextExit(here, goal, placeOf(look?.you)); } catch (e) { this.#say('way', e.message); }
    o.progress = { room: here, room_name: this.#room(here).name, crossed: o.crossed ?? 0, left: way?.rooms_left ?? null, destination: goal, destination_name: this.#room(goal).name };
    if (way && integer(way.col, 1, 4096) && integer(way.row, 1, 4096)) o.next = { col: way.col, row: way.row, room: way.to, name: way.to_name ?? `room ${way.to}`, rooms_left: way.rooms_left };
  }

  // Distance to the mark, from whichever position is newer: the client's or the watcher's.
  #measure(o, slot, look, rec, now) {
    const goal = o.many ? o.many.near?.place ?? null : ROAM.has(o.action) && !o.object ? o.leadPlace ?? null : o.object ? (o.object.self ? null : o.object.place) : 'col' in o.target ? centre(o.target.col, o.target.row) : null;
    const seen = look?.observation?.position, watcher = seen?.quality === 'live' && Number.isFinite(seen.at_ms) ? seen.at_ms : -Infinity;
    const own = rec?.position ? rec.at : -Infinity, at = Math.max(own, watcher);
    const me = own >= watcher && rec?.position ? { col: rec.position.x / 1024 + 1, row: rec.position.y / 1024 + 1 } : placeOf(look?.you);
    const d = now - at <= 3000 ? apart(goal, me) : null;
    o.measured = d !== null;
    // Not knowing where they are is not evidence that they stopped.
    if (d === null) { o.progressAt = Math.max(o.progressAt, o.state === 'doing' ? now : 0); return; }
    o.distance = Math.round(d * 10) / 10;
    o.path = o.path.filter(p => now - p.at <= 3000); o.path.push({ at: now, d });
    if (o.anchor === null || d > o.anchor) o.anchor = d;
    else if (o.anchor - d >= 1) { o.anchor = d; o.progressAt = now; }
  }

  #end(slot, state, code) {
    const o = slot.order;
    if (!o) return;
    o.state = state; o.code = code; o.done = true; o.endedAt = this.#now();
    slot.order = null; slot.ended.push(o);
  }

  #forget() {
    const now = this.#now();
    for (const s of this.#slots.values()) s.ended = s.ended.filter(o => now - o.endedAt < SILENT_MS);
    const ended = [...this.#byId].filter(([, o]) => o.done);
    ended.forEach(([id, o], i) => { if (now - o.endedAt > KEPT_ENDED_MS || i < ended.length - KEPT_ENDED) this.#byId.delete(id); });
  }

  // ---- views
  #view(o, id = o.id) {
    return { id, agent: o.agent, action: o.action, state: o.state, done: o.done, code: o.code, distance: o.distance,
      expires_at: this.#deadline(o), executed: false };
  }

  #person(agent, f) {
    const now = this.#now(), slot = this.#slots.get(agent), look = f.look ?? null, rec = slot?.rec && slot.pid === f.claimPid && now - slot.rec.at <= 6000 && belongs(slot.rec, f) ? slot.rec : null;
    const live = rec ? whereabouts(look, rec).live : contentsLive(look);
    const display = !this.#allows(agent) ? 'off' : !rec ? (slot?.old && slot.pid === f.claimPid ? 'no-display' : 'no-client')
      : !rec.caps.includes('orders') ? 'no-display' : rec.display && this.#share(agent)?.accepting !== false ? 'ready' : 'hidden';
    const seen = look?.observation?.position?.at_ms, at = Math.max(Number.isFinite(seen) && seen > 0 ? seen : -Infinity, rec?.position ? rec.at : -Infinity);
    const chosen = rec?.target && live ? others(look).find(o => o.id === rec.target.object_id) : null;
    const me = rec?.position ? { col: rec.position.x / 1024 + 1, row: rec.position.y / 1024 + 1 } : placeOf(look?.you);
    const fighting = chosen && canAttack(chosen) && (apart(placeOf(chosen), me) ?? Infinity) <= 3;
    const steps = (slot?.trail ?? []).filter(p => p.room === rec?.room_resource && now - p.at < 2500);
    const moving = steps.length > 1 && apart(steps[0], steps.at(-1)) >= 0.5;
    const activity = !rec ? 'idle' : !rec.front ? 'away' : rec.idle_s >= 30 ? 'idle' : fighting ? 'fighting' : moving ? 'moving' : 'standing';
    const last = slot?.order ?? slot?.ended.at(-1) ?? null;
    return { agent, character: String(f.character ?? ''), session: rec?.session ?? '', display, contents: live ? 'live' : 'none',
      position_age_ms: at > -Infinity ? Math.max(0, now - at) : null, activity,
      // The broker's own name for the thing, never the client's text.
      activity_target: activity === 'fighting' ? chosen.name : '',
      health_pct: Number.isFinite(f.health_pct) ? f.health_pct : null,
      // Seconds since they last touched anything, by their client: "idle" above only starts at 30.
      idle_s: rec ? rec.idle_s : null,
      order: last ? this.#view(last) : null };
  }
}

function belongs(rec, f) {
  return sameText(rec.account, f.account) && sameText(rec.server, f.server) && rec.character === f.character;
}

// A second click is the SAME order when it asks for the same thing, or shifts a walk. Accepting an
// attack on one creature is not accepting an attack on another, so a new target is a new order.
function isUpdate(o, next, now) {
  if (o.action !== next.action) return false;
  if (o.action === 'move' || o.action === 'hold')
    return now - o.clickedAt <= UPDATE_MS || apart(centre(o.target.col, o.target.row), centre(next.target.col, next.target.row)) <= UPDATE_SQUARES;
  // Beside the same leader the square moves; on the ground a shifted one is a walk like any other.
  if (o.action === 'formation') return sameText(o.target.leader, next.target.leader) && (!!o.target.leader ||
    now - o.clickedAt <= UPDATE_MS || apart(centre(o.target.col, o.target.row), centre(next.target.col, next.target.row)) <= UPDATE_SQUARES);
  if (o.action === 'follow' || o.action === 'assist') return sameText(o.target.leader, next.target.leader);
  if (o.object || next.object) return o.object?.id === next.object?.id && o.target.spell_id === next.target.spell_id;
  return JSON.stringify(o.target) === JSON.stringify(next.target);
}

function titleOf(o, room) {
  switch (o.action) {
    case 'move': return 'Move here';
    case 'hold': return 'Stay here';
    case 'exit': return 'Take this exit';
    case 'attack': return `Attack ${o.object.name}`;
    case 'cast': return `Cast ${o.target.spell_name}`;
    case 'attack_all': return `Attack all ${o.target.name}`;
    case 'take': return `Pick up ${o.object.name}`;
    case 'take_all': return `Pick up all ${o.target.name}`;
    case 'follow': return `Follow ${o.target.leader}`;
    case 'assist': return o.object ? `Help ${o.target.leader}: attack ${o.object.name}` : `Fight beside ${o.target.leader}`;
    case 'bring': return `Bring ${o.target.leader} ${o.target.amount} ${o.target.item}`;
    case 'give': return `Give ${o.target.leader} ${o.target.amount} ${o.target.item}`;
    case 'retreat': return `Retreat to ${room.name}`;
    case 'formation': return `Form a ${o.target.shape} ${o.target.leader ? `with ${o.target.leader}` : 'here'}${beside(o)}`;
    case 'use': return `Use ${o.target.item}`;
    case 'equip': return `Put on ${o.target.item}`;
    case 'rest': return 'Rest';
    default: return `Go to ${o.action === 'regroup' ? o.object.name : room.name}`;
  }
}

/** `give` is no order for a bot, so the bots' own check does not know it. */
export function checkGive(order) {
  const bad = why => refuse('bad-order', why, 400), { kind, item, amount, leader, ...more } = order, extra = Object.keys(more)[0];
  if (extra) bad(`give does not take "${extra}"`);
  if (!label(item) || !label(leader)) bad(`give needs "${label(item) ? 'leader' : 'item'}"`);
  if (amount !== undefined && !integer(amount, 1, 100000)) bad('give: invalid "amount"');
  return { ...order };
}

/** Where an order leads, for a marker on the commander's screen; null when there is no such place. */
function goingTo(o) {
  if (o.done || ANYWHERE.has(o.action)) return null;
  if (o.object && !o.object.self) return { object_id: o.object.id, name: o.object.name };
  if (o.leadId && o.target.leader && o.action !== 'formation') return { object_id: o.leadId, name: o.target.leader };
  if ('destination_room' in o.target) return { room: o.target.destination_room, col: null, row: null };
  return 'col' in o.target ? { room: o.room, col: Math.floor(o.target.col), row: Math.floor(o.target.row) } : null;
}

const NOT_FOR_PEOPLE = { safety: 'a person sets their own safety', stance: 'a person decides for themselves when to fight', support: 'name the spell for a person: a cast order',
  eat: 'a person eats when they like', unequip: 'a person takes off what they like', errand: 'a person does their own errands', receive: 'a person takes what they are offered by themselves',
  say: 'a person speaks for themselves' };

/** In the bots' own words (m59-ally-kinds.mjs): their square is not the one the shape gives them. */
const beside = o => o.target.moved ? ', beside it: the ground there is blocked' : '';

/** An order's state in the few words a commander's list has room for. */
function inWords(o) {
  const left = o.many ? `${o.many.here.length} left` : '';
  switch (o.state) {
    case 'asked': return 'asked';
    case 'seen': return 'has seen it';
    case 'accepted': return left || 'said yes';
    case 'doing': return left || (o.action === 'route' || o.next ? 'on the way' : o.action === 'follow' ? 'with you' : o.action === 'formation' ? (o.measured && o.distance <= PLACE_NEAR ? `in place${beside(o)}` : 'on the way to their place') : ['attack', 'assist'].includes(o.action) && o.object ? `at the ${o.object.name}` : 'doing it');
    case 'stalled': return left || 'not moving';
    case 'completed': return { formation: `in place${beside(o)}`, equip: 'wearing it', retreat: 'safe', use: 'has used it' }[o.action] ?? 'done';
    case 'declined': return 'said no';
    case 'cancelled': return 'stood down';
    case 'replaced': return 'a newer order';
    default: return ENDINGS[o.code] ?? o.code ?? o.state;
  }
}
const ENDINGS = { time: 'ran out of time', 'left-room': 'left the room', died: 'has died', 'not-shown': 'did not see it', 'client-gone': 'left the game', 'control-returned': 'the keeper has the character again',
  'target-changed': 'the target is gone', 'bad-target': 'that cannot be done', 'contents-lost': 'the room could not be seen', 'players-near': 'other players are here',
  'not-carried': 'it is gone, but they do not have it', 'pack-unknown': 'it is gone; their pack cannot be seen' };

// A gateway order id may hold dots and colons; the guide files take only a nonce.
const nonceLike = s => typeof s === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(s);
const idKey = id => /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 40);

// ---------------------------------------------------------------- POST /orders/v1/{submit,state,cancel,people}
// "Loopback only" is not enough here: the operator gateway and the friend gate both forward to
// loopback. So every call carries the token, and a browser page or a forwarded request is refused.
// Returns a promise of false when the path is not one of ours.
export async function servePersonOrders(req, res, { orders, local, token }) {
  const path = String(req.url ?? '').split('?')[0];
  if (!path.startsWith(PERSON_ORDERS_PATH)) return false;
  const reply = (status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text)});
    res.end(text); return true;
  };
  const no = (status, code, error) => { req.resume(); return reply(status, { error, code }); };
  const h = req.headers;
  if (!local || h.origin !== undefined || h['x-m59-operator'] !== undefined || h.forwarded !== undefined || h['x-forwarded-for'] !== undefined)
    return no(403, 'forbidden', 'orders are taken only from the companion on this computer');
  if (!tokenMatches(h.authorization, token)) return no(401, 'forbidden', 'the order token is missing or wrong');
  if (!orders?.enabled) return no(409, 'off', 'orders to people are switched off');
  if (req.method !== 'POST') return no(405, 'bad-request', 'POST only');
  if (!/^application\/json\s*(;|$)/i.test(h['content-type'] ?? '')) return no(415, 'bad-request', 'JSON only');
  const chunks = []; let size = 0; const most = path === PERSON_ORDERS_PATH + 'me' ? MAX_REPORT : MAX_BODY;
  try {
    for await (const c of req) {
      size += c.length;
      if (size <= most) chunks.push(c);              // read on, so that the answer can be delivered
      else if (size > 64 * MAX_BODY) return true;        // and hang up on anyone who does not stop
    }
  } catch { return true; }                               // the caller hung up
  if (size > most) return reply(413, { error: `over ${most >> 10} KB`, code: 'bad-request' });
  let body = null;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* refused below */ }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'not a JSON object', code: 'bad-request' });
  try {
    switch (path.slice(PERSON_ORDERS_PATH.length)) {
      case 'submit':
        if (body.schema !== PERSON_ORDERS_SCHEMA) refuse('bad-request', `schema must be ${PERSON_ORDERS_SCHEMA}`, 400);
        return reply(200, await orders.submit(body.order, { safety: body.safety }));
      case 'state': return reply(200, orders.state(body.id) ?? refuse('unknown', 'no such order', 404));
      case 'cancel':
        if ((typeof body.id === 'string') === (typeof body.agent === 'string')) refuse('bad-request', 'give an id or an agent', 400);
        return reply(200, await orders.cancel(typeof body.id === 'string' ? { id: body.id } : { agent: body.agent }));
      case 'people': return reply(200, { people: orders.people() });
      case 'ask': return reply(200, { order: await orders.ask(body) });
      // A bridge player's report, once a second; the answer is what his screen draws.
      case 'me': {
        if (!orders.guests) refuse('off', 'no bridge players here');
        if (body.leaving === true) { orders.guests.leave(String(body.agent)); return reply(200, { agent: String(body.agent), orders: [] }); }
        let agent; try { agent = orders.guests.report(body.me); } catch (e) { refuse(e.code ?? 'bad-request', e.message, e.status ?? 400); }
        return reply(200, { agent, enabled: orders.enabled, orders: orders.drawn(agent) });
      }
      default: return reply(404, { error: 'no such call', code: 'unknown' });
    }
  } catch (e) {
    if (e instanceof OrderRefused) return reply(e.status, { error: e.message, code: e.code });
    orders.log?.(`[orders] ${path}: ${e.message}`);
    return reply(500, { error: 'the order book failed', code: 'failed' });
  }
}

function tokenMatches(header, token) {
  if (typeof token !== 'string' || token.length < 16 || typeof header !== 'string') return false;
  const hash = s => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(header), hash(`Bearer ${token}`));
}
