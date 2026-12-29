// THE SECOND LOT OF LASTING ORDERS: retreat, support, equip, unequip, use, eat, receive, formation, say, rest until
// recovered; which of several bots can do a thing (`pick`); and what a client shows of an order (title, where to).
// Contract: section 13 of the ally contract, summed up in docs/m59-ally-orders.md. Stances are in m59-ally-stance.mjs,
// errands in m59-ally-errand.mjs, spoken orders in m59-ally-talk.mjs, the geometry in m59-ally-formation.mjs.
//
// These are METHODS OF THE ORDER BOOK (m59-ally-orders.mjs puts them on AllyOrders) and hold to its rules: every step
// is a lease-bound broker call, done is what the world shows, a detail is a sentence for a player.
import { formationSquare, SHAPES_OF_FORMATION } from './m59-ally-formation.mjs';
import { itemNameKey } from './m59-items.mjs';
import { loadSpells } from './m59-spells.mjs';
import { HEAL_COSTS } from './m59-recovery-heal.mjs';

const STEP_TRIES = 3, SHOWS_MS = 6_000, REAIM_MS = 700, RECEIVE_MS = 60_000, TRADE_ASK_MS = 700, REACH = 3;
const SETTLED_MS = 1_500;         // a leader who stood this long is not walking: now the places are taken exactly
const CAST_TRIES = 5;             // casts that failed by a blow or by chance, before it is said
const TOO_HURT = 0.35, FIT_TO_GO = 0.45, FULL = 0.999, BUFF_LASTS_MS = 3 * 60_000;
// The server's own no to a sentence (user.kod user_no_*). Anything else that is heard is not about it.
const NOT_SAID = /you cannot speak|cannot send a message|not belong to a guild|no words escape/i;
const GEAR = new Set(['weapon', 'armor', 'shield', 'helmet']);
const CURSED = /amulet of shadows|ring of lethargy/i;       // they go on and never come off (m59-game.mjs CURSED_ITEMS)

const list = v => Array.isArray(v) ? v : [];
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const sq = o => Number.isFinite(o?.col) && Number.isFinite(o?.row) ? { col: Math.floor(o.col), row: Math.floor(o.row) } : null;
const apart = (a, b) => a && b ? Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) : Infinity;
const whole = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
export const sameItem = (a, b) => same(a, b) || itemNameKey(a) === itemNameKey(b);

// ---------------------------------------------------------------- shapes
export const MORE_KINDS = Object.freeze(['retreat', 'support', 'equip', 'unequip', 'use', 'eat', 'errand', 'receive', 'formation', 'stance', 'say']);
/** Beside the current order, not instead of it. */
export const SIDE_KINDS = Object.freeze(['safety', 'stance', 'say']);
export const STANCES = Object.freeze(['passive', 'defensive', 'aggressive']);
export const MORE_SHAPES = {
  retreat: [[], ['room']],
  support: [['leader', 'what'], []],
  equip: [[], ['item', 'what']],
  unequip: [['item'], []],
  use: [['item'], []],
  eat: [[], ['item']],
  errand: [['what'], ['item', 'amount', 'bank_rest', 'leader']],
  receive: [['leader'], ['item', 'amount', 'shillings']],
  formation: [['leader', 'shape'], ['facing', 'col', 'row', 'first_place']],
  stance: [['stance'], []],
  say: [['text'], ['to']],
  rest: [[], ['until']],
};
/** Orders only a person takes. The harness asks; it never drives them (m59-person-orders.mjs). */
export const PERSON_SHAPES = { give: [['leader', 'item'], ['amount']], retreat: [[], ['room', 'destination_room']] };
const oneOf = (...v) => x => v.includes(x);
const word = (v, max = 160) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
export const MORE_FIELDS = {
  what: word, bank_rest: v => typeof v === 'boolean', shillings: v => whole(v, 1, 100_000_000), shape: oneOf(...SHAPES_OF_FORMATION),
  facing: v => whole(v, 0, 359), first_place: v => whole(v, 1, 40), stance: oneOf(...STANCES), text: v => word(v, 200), to: v => word(v, 60),
  until: oneOf('recovered'), destination_room: v => whole(v, 1, Number.MAX_SAFE_INTEGER),
};
/** What one kind asks of its fields together. A sentence, or null. */
export function moreRules(kind, o) {
  if (kind === 'support' && !['heal', 'buff'].includes(o.what)) return 'support: what is heal or buff';
  if (kind === 'equip' && (o.item === undefined) === (o.what === undefined)) return 'equip needs an item, or what: best';
  if (kind === 'equip' && o.what !== undefined && o.what !== 'best') return 'equip: what is best';
  if (kind === 'errand') {
    if (!['buy', 'sell', 'bank', 'restock'].includes(o.what)) return 'errand: what is buy, sell, bank or restock';
    if (o.what === 'buy' && (o.item === undefined || o.amount === undefined)) return 'errand: to buy, name the item and the amount';
    if (o.what !== 'buy' && (o.item !== undefined || o.amount !== undefined)) return `errand: ${o.what} takes no item`;
    if (o.what === 'buy' && o.amount > 5000) return 'errand: 5000 at a time at most';
  }
  if (kind === 'receive' && o.amount !== undefined && o.item === undefined) return 'receive: an amount needs an item';
  return null;
}

// ---------------------------------------------------------------- what a client shows
const roomWord = (n, name) => name ? name : `room ${n}`;
export function titleOf(o, roomName = () => null) {
  const some = o.amount > 1 ? `${o.amount} ` : '';
  switch (o.kind) {
    case 'go': return `Go to ${roomWord(o.room, roomName(o.room))}`;
    case 'hold': return 'Hold this spot';
    case 'follow': return `Follow ${o.leader}`;
    case 'assist': return o.target_name ? `Attack the ${o.target_name} with ${o.leader}` : `Fight beside ${o.leader}`;
    case 'attack': return `Attack the ${o.name}`;
    case 'attack_all': return `Attack every ${o.name}`;
    case 'take': return 'Pick it up';
    case 'take_all': return `Pick up every ${o.name}`;
    case 'cast': return `Cast ${o.spell}`;
    case 'bring': return `Bring ${some}${o.item}`;
    case 'rest': return o.until ? 'Rest until recovered' : 'Rest';
    case 'retreat': return o.room ? `Retreat to ${roomWord(o.room, roomName(o.room))}` : 'Retreat to safety';
    case 'support': return o.what === 'heal' ? `Heal ${o.leader}` : `Strengthen ${o.leader}`;
    case 'equip': return o.item ? `Put on ${o.item}` : 'Gear up';
    case 'unequip': return `Take off ${o.item}`;
    case 'use': return `Use ${o.item}`;
    case 'eat': return o.item ? `Eat ${o.item}` : 'Eat';
    case 'errand': return { buy: `Buy ${some}${o.item}`, sell: 'Sell what they can spare', bank: 'Pay money into the bank', restock: 'Restock' }[o.what];
    case 'receive': return o.item ? `Take ${some}${o.item} from ${o.leader}` : o.shillings ? `Take ${o.shillings} shillings from ${o.leader}` : `Take what ${o.leader} offers`;
    case 'formation': return `${o.shape[0].toUpperCase()}${o.shape.slice(1)} formation`;
    case 'stance': return `Be ${o.stance}`;
    case 'say': return 'Say something';
    case 'safety': return `Safety ${o.on ? 'on' : 'off'}`;
    default: return 'As you were';
  }
}
/** Where an order goes, or what it goes for; for a marker. Null when it goes nowhere. */
export function whereTo(rec) {
  const o = rec.order, st = rec.step, at = (room, p) => ({ room, col: p?.col ?? null, row: p?.row ?? null });
  if (st?.target?.object_id) return { object_id: st.target.object_id, name: st.target.name ?? o.name ?? o.item ?? null };
  if (o.target_id && ['attack', 'assist'].includes(o.kind)) return { object_id: o.target_id, name: o.name ?? o.target_name ?? null };
  if (st?.target?.destination_room) return at(st.target.destination_room, st.target.destination_room === o.room ? o : null);
  if (rec.goal) return at(rec.goal.room, rec.goal);
  if (st?.what === 'walk') return at(st.room, st.to);
  if (o.kind === 'go') return at(o.room, o);
  if (o.kind === 'hold') return rec.post ? at(rec.post.room, rec.post) : o.room ? at(o.room, o) : null;
  if (o.kind === 'retreat' && (rec.haven ?? o.room)) return at(rec.haven ?? o.room, null);
  return null;
}

// ---------------------------------------------------------------- what a bot can do
export const packOf = (world, agent) => Array.isArray(world?.inventory?.[agent]) ? world.inventory[agent] : null;
export const held = (pack, item) => list(pack).filter(i => sameItem(i.name, item)).reduce((n, i) => n + (i.amount || 1), 0);
export const purseOf = (world, agent) => { const n = world?.commerce?.[agent]?.purse?.amount; return Number.isFinite(n) ? n : null; };
let book = null;
const spellFacts = name => {
  if (!book) { try { book = new Map(loadSpells().spells.map(s => [String(s.name).toLowerCase(), s])); } catch { book = new Map(); } }
  return book.get(String(name).toLowerCase()) ?? null;
};
// Shown to help somebody else, best first. Only what the server lists as taking a target can be cast on a friend.
const BUFFS = ['armor of gort', 'bless', 'super strength', 'haste', 'magic shield', 'eagle eyes', 'free action', 'resist magic',
  'resist poison', 'resist fire', 'resist cold', 'resist shock', 'resist acid', 'night vision', 'detect invisible', 'cloak'];
/** The spell this bot helps with, or the reason there is none as [singular, plural]. */
export function helpingSpell(what, { spells, mana, pack }, { worst = false, not = () => false } = {}) {
  const known = new Map(list(spells).filter(s => s.targets === 1).map(s => [String(s.name).toLowerCase(), s]));
  let can;
  if (what === 'heal') can = HEAL_COSTS.map(h => ({ name: h.name, mana: h.mana, reagents: [{ item: 'herb', count: h.herbs }] }));
  else can = BUFFS.map(name => { const f = spellFacts(name); return f ? { name, mana: f.mana ?? 0, reagents: list(f.reagents) } : null; }).filter(Boolean);
  can = can.filter(c => known.has(c.name));
  if (!can.length) return { why: what === 'heal' ? ['knows no healing spell', 'know no healing spell'] : ['knows no spell to strengthen you with', 'know no spell to strengthen you with'] };
  if (what === 'heal' && worst) can.reverse();
  can = can.filter(c => !not(c.name));
  if (!can.length) return { why: ['has done all they can for you', 'have done all they can for you'] };
  const paid = can.filter(c => !Number.isFinite(mana) || mana >= c.mana);
  if (!paid.length) return { why: ['has no mana', 'have no mana'] };
  const ready = pack === null ? paid : paid.filter(c => c.reagents.every(r => held(pack, r.item) >= (r.count ?? 1)));
  if (!ready.length) { const r = paid[0].reagents.find(x => held(pack, x.item) < (x.count ?? 1)); return { why: [`has no ${itemNameKey(r.item)}`, `have no ${itemNameKey(r.item)}`] }; }
  return { spell: known.get(ready[0].name).name };
}
/** Why this bot cannot do that, as [singular, plural], or null. */
export function cannot(order, s, world, agent) {
  if (!s) return ['cannot be seen just now', 'cannot be seen just now'];
  const o = order, pack = packOf(world, agent), mana = s.look.vitals?.mana?.value;
  if (['attack', 'attack_all', 'assist'].includes(o.kind) && s.health !== null && s.health <= TOO_HURT) return ['is too badly hurt', 'are too badly hurt'];
  if (o.kind === 'support') return helpingSpell(o.what, { spells: world.spells?.[agent], mana, pack }).why ?? null;
  if (o.kind === 'cast') {
    if (!list(world.spells?.[agent]).some(x => same(x.name, o.spell))) return [`does not know ${o.spell}`, `do not know ${o.spell}`];
    const cost = spellFacts(o.spell)?.mana; if (cost > 0 && Number.isFinite(mana) && mana < cost) return ['has no mana', 'have no mana'];
  }
  if (['equip', 'unequip', 'use', 'eat', 'bring'].includes(o.kind) && o.item && pack && held(pack, o.item) < (o.kind === 'bring' ? o.amount ?? 1 : 1)) return [`has no ${o.item}`, `have no ${o.item}`];
  if (o.kind === 'eat' && !o.item && pack && !pack.some(i => i.role === 'food')) return ['has nothing to eat', 'have nothing to eat'];
  if (o.kind === 'errand' && o.what === 'bank' && purseOf(world, agent) === 0) return ['has no money', 'have no money'];
  if (['attack', 'take'].includes(o.kind) && o.room && s.room !== o.room) return ['is not in that room', 'are not in that room'];
  return null;
}
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "one knows no healing spell, two have no mana" */
export function countReasons(reasons) {
  const by = new Map();
  for (const r of reasons) { const k = r[0]; by.set(k, { r, n: (by.get(k)?.n ?? 0) + 1 }); }
  return [...by.values()].map(({ r, n }) => `${COUNT[n] ?? n} ${n === 1 ? r[0] : r[1]}`).join(', ');
}

const enough = (v, of = FULL) => !(v?.max > 0) || v.value >= Math.floor(v.max * of);

/**
 * Where to retreat to from `room`: this one when it is safe, else the nearest inn, else the nearest other room without
 * fighting. Null when there is none. `safe` and `havens` as allySurroundings(map) gives them (m59-rts-gateway.mjs);
 * `not`: rooms already tried. For bots and people alike.
 */
export function safeRoomFrom(room, { safe, havens }, not = []) {
  if (safe?.(room) && !not.includes(room)) return room;
  return (havens?.(room) ?? []).find(r => !not.includes(r)) ?? null;
}

export const moreOrders = {
  /** Which one of these does it: the nearest that can. Throws `nobody-can` with a reason for each that cannot. */
  async pick({ agents, order, leases, world = null }) {
    const w = world ?? await this.io.read(agents), no = [], can = [];
    // The leader is a person: the roster may not say where he is, but a bot that sees him does.
    const seenIn = order.leader ? agents.map(a => this.scene(a, w)).find(s => s && this.leaderIn({ order }, s))?.room ?? null : null;
    for (const agent of agents) {
      if (!leases?.[agent] || w.control?.[agent]?.lease_state !== 'active') { no.push(['is not led by you', 'are not led by you']); continue; }
      const s = this.scene(agent, w), why = cannot(order, s, w, agent) ?? this.errandWhy?.(order, s, w, agent) ?? null;
      if (why) { no.push(why); continue; }
      can.push({ agent, far: this.howFar(order, s, w, seenIn) });
    }
    if (!can.length) this.refuseOrder('nobody-can', countReasons(no) || 'nobody can do that');
    can.sort((a, b) => a.far - b.far || a.agent.localeCompare(b.agent));
    return can[0];
  },
  howFar(o, s, world, seenIn = null) {
    const mark = o.target_id ? s.others.find(x => x.id === o.target_id) : o.leader ? this.leaderIn({ order: o }, s) : null;
    if (mark && sq(mark)) return apart(s.me, sq(mark));
    const room = o.room ?? (o.leader ? this.roomOfName(world, o.leader) ?? seenIn : null);
    if (room && room !== s.room) return 1_000 * (this.io.progress?.(s.room, null, room, 0)?.left ?? 99);
    if (o.leader && !mark) return 99_000;                  // nobody knows where he is: behind everybody who sees him
    return o.col !== undefined ? apart(s.me, o) : 0;
  },

  /** One bounded harness call, never waited for inside a tick: undefined while it runs. A new key starts a new one. */
  async long(rec, key, call) {
    if (rec.job?.key !== key) {
      const job = rec.job = { key, done: false };
      Promise.resolve().then(call).then(v => { job.value = v; }, e => { job.error = e; }).finally(() => { job.done = true; });
    }
    if (!rec.job.done) return undefined;
    const job = rec.job, why = String(job.error?.message ?? job.value?.error ?? ''), t = this.now(); rec.job = null;
    // The body is still ending its walk through the door, or its keeper sees to its safety: nothing was refused. Asked again.
    // Some tools throw it, others (sell_all) hand it back as `error`.
    const wait = !why ? 0 : /owner is (?:inert|combat)\b/i.test(why) ? 120_000 : /\bbusy\b|still walking|room mismatch: expected/i.test(why) ? 15_000 : 0;
    if (wait && t - (rec.waits ??= t) < wait) return undefined;
    rec.waits = null;
    if (job.error) throw job.error;
    return job.value ?? null;
  },
  act(rec, what, args = {}) {
    return this.io.call('commander_act', { agent: rec.agent, do: what, ...args, lease_token: rec.lease, server_host: this.io.server.host, server_port: this.io.server.port });
  },
  /** One context action, to its end: null while it runs, then 'ended' (sent and not contradicted) or 'failed'. */
  async once(b, rec, s, args, detail) {
    if (rec.step?.what === 'act') {
      const st = await this.stepState(rec);
      if (st.state === 'running') return null;
      rec.step = null;
      if (st.state === 'completed' || st.state === 'gone') return 'ended';
      rec.refusal = this.words(rec, st.reason, 'it could not be done');
      return 'failed';
    }
    if (rec.step) { await this.stopStep(b, rec); return null; }
    if (rec.tries) return 'failed';
    this.set(rec, 'doing', detail);
    await this.start(b, rec, 'context_intent', { room: s.room, ...args }, { what: 'act', room: s.room });
    return rec.tries ? 'failed' : null;
  },

  // ---------------------------------------------------------------- the pack
  async do_equip(b, rec, s, world) {
    const o = rec.order, pack = packOf(world, rec.agent), t = this.now();
    if (!pack) return this.set(rec, 'doing', 'looking through their pack');
    const worn = () => pack.filter(i => i.equipped).map(i => i.name);
    if (o.what === 'best') {
      if (rec.sentAt) { if (t - rec.sentAt > 2_500) this.finish(b, 'done', worn().length ? `wearing ${worn().join(', ')}` : 'has nothing to put on'); return; }
      const r = await this.once(b, rec, s, { action: 'prepare' }, 'putting on their best');
      if (r === 'failed') return this.finish(b, 'failed', rec.refusal);
      if (r === 'ended') rec.sentAt = t;
      return;
    }
    const mine = pack.filter(i => sameItem(i.name, o.item)), on = mine.find(i => i.equipped);
    if (!mine.length) return this.finish(b, 'failed', `has no ${o.item}`);
    if (on) { if (rec.step) return void await this.stopStep(b, rec); return this.finish(b, 'done', `wearing the ${on.name}`); }
    if (mine.some(i => i.role === 'food')) return this.finish(b, 'failed', `the ${mine[0].name} is not something to wear`);
    if (CURSED.test(mine[0].name)) return this.finish(b, 'failed', `the ${mine[0].name} is cursed and would never come off`);
    await this.shown(b, rec, s, { action: 'item_use', item: mine[0].id, expected_item_name: mine[0].name }, `putting on the ${mine[0].name}`, `the ${mine[0].name} did not go on`);
  },
  async do_unequip(b, rec, s, world) {
    const o = rec.order, pack = packOf(world, rec.agent);
    if (!pack) return this.set(rec, 'doing', 'looking through their pack');
    const mine = pack.filter(i => sameItem(i.name, o.item)), on = mine.find(i => i.equipped);
    if (!mine.length) return this.finish(b, 'failed', `has no ${o.item}`);
    if (!on) return this.finish(b, 'done', `the ${mine[0].name} is off`);
    await this.shown(b, rec, s, { action: 'item_unuse', item: on.id, expected_item_name: on.name }, `taking off the ${on.name}`, `the ${on.name} did not come off`);
  },
  /** Send once, then wait for the world to show it: the caller looks first and ends the order itself. */
  async shown(b, rec, s, args, detail, otherwise) {
    if (rec.sentAt) { if (this.now() - rec.sentAt > SHOWS_MS) this.finish(b, 'failed', rec.refusal ?? otherwise); return; }
    const r = await this.once(b, rec, s, args, detail);
    if (r === 'failed') this.finish(b, 'failed', rec.refusal);
    if (r === 'ended') rec.sentAt = this.now();
  },
  async do_use(b, rec, s, world) {
    const o = rec.order, pack = packOf(world, rec.agent);
    if (!pack) return this.set(rec, 'doing', 'looking through their pack');
    const it = rec.item ??= pack.find(i => sameItem(i.name, o.item));
    if (!it) return this.finish(b, 'failed', `has no ${o.item}`);
    if (CURSED.test(it.name)) return this.finish(b, 'failed', `the ${it.name} is cursed`);
    // Weapons and armour are put on. Anything else is applied to themselves: a potion is drunk.
    if (!GEAR.has(it.role)) {
      if (rec.step) return void await this.stopStep(b, rec);
      this.set(rec, 'doing', `using the ${it.name}`);
      let got; try { got = await this.long(rec, 'apply', () => this.act(rec, 'apply', { item: it.id, name: it.name })); } catch (error) { return this.finish(b, 'failed', this.words(rec, error?.message)); }
      if (got === undefined) return;
      const no = got.gone ? null : list(got.said).find(m => /can't|cannot|can not|\bnot\b|unable|too full|fail/i.test(m));
      return no ? this.finish(b, 'failed', this.words(rec, no)) : this.finish(b, 'done', `used the ${it.name}`);
    }
    const r = await this.once(b, rec, s, { action: 'item_use', item: it.id, expected_item_name: it.name }, `using the ${it.name}`);
    if (r === 'failed') this.finish(b, 'failed', rec.refusal);
    if (r === 'ended') this.finish(b, 'done', `used the ${it.name}`);
  },
  async do_eat(b, rec, s, world) {
    const o = rec.order, pack = packOf(world, rec.agent);
    if (!pack) return this.set(rec, 'doing', 'looking through their pack');
    const food = pack.filter(i => i.role === 'food'), count = p => p.reduce((n, i) => n + (i.amount || 1), 0);
    if (rec.had === undefined) {
      if (o.item && !pack.some(i => sameItem(i.name, o.item))) return this.finish(b, 'failed', `has no ${o.item}`);
      if (o.item && !food.some(i => sameItem(i.name, o.item))) return this.finish(b, 'failed', `${o.item} is not food`);
      if (!food.length) return this.finish(b, 'failed', 'has nothing to eat');
      rec.had = count(food); rec.larder = new Map(food.map(i => [i.name, 0])); for (const i of food) rec.larder.set(i.name, rec.larder.get(i.name) + (i.amount || 1));
    }
    if (rec.sentAt && count(food) < rec.had) {
      const now = new Map(); for (const i of food) now.set(i.name, (now.get(i.name) ?? 0) + (i.amount || 1));
      const ate = [...rec.larder].find(([name, n]) => (now.get(name) ?? 0) < n)?.[0] ?? o.item;
      return this.finish(b, 'done', `ate ${ate}`);
    }
    const it = o.item ? food.find(i => sameItem(i.name, o.item)) : null;
    await this.shown(b, rec, s, it ? { action: 'item_eat', item: it.id, expected_item_name: it.name } : { action: 'eat_best' }, 'eating', 'they did not eat it; perhaps they are full');
  },

  // ---------------------------------------------------------------- help
  /** Come up to the leader. True when within reach. Ends the order when that goes on failing. */
  async comeTo(b, rec, s, world, reach = REACH) {
    const leader = this.leaderIn(rec, s);
    if (leader && sq(leader) && apart(s.me, sq(leader)) <= reach) {
      if (rec.step && ['walk', 'travel'].includes(rec.step.what)) { await this.stopStep(b, rec); return null; }
      this.way(rec, s, null); return leader;
    }
    await this.do_follow(b, rec, s, world);
    if (b.current !== rec) return null;
    if (rec.state === 'doing' && !rec.going) this.set(rec, 'doing', 'coming');
    if (rec.state !== 'stuck') { rec.lostAt = null; return null; }
    rec.lostAt ??= this.now();
    if (this.now() - rec.lostAt > 30_000) this.finish(b, 'failed', 'cannot reach you');
    return null;
  },
  async do_support(b, rec, s, world) {
    const o = rec.order, t = this.now();
    if (rec.step?.what === 'cast') {
      const under = rec.step, st = await this.stepState(rec), spell = rec.spell;
      if (rec.step !== under) return;
      if (st.state === 'running') return;
      if (st.state === 'gone') return t - rec.step.at < 4_000 ? undefined : this.finish(b, 'failed', 'nobody can say whether it was cast');
      rec.step = null;
      if (st.state === 'completed') { this.helped.set(`${rec.agent}\0${o.leader.toLowerCase()}\0${spell}`, t); return this.finish(b, 'done', spell); }
      const why = this.words(rec, st.reason, 'the cast was broken off');
      // A blow breaks a spell off, and any spell can simply fail: nothing was wrong with the order. Begun again, a few times.
      const luck = /concentration is broken/i.test(st.reason ?? '') ? 'the spell was broken off; again' : /unsuccessful in casting/i.test(st.reason ?? '') ? 'the spell failed; again' : null;
      if (luck && (rec.broken = (rec.broken ?? 0) + 1) < CAST_TRIES) return this.set(rec, 'doing', luck);
      // Already strengthened that way: the next one, not a failure.
      if (o.what === 'buff' && /already/i.test(why) && (rec.passed ??= new Set()).add(spell).size < 5) return;
      return this.finish(b, 'failed', why);
    }
    const him = list(world.people).find(p => same(p?.character, o.leader))?.vitals?.health ?? null;
    if (o.what === 'heal' && him?.max > 0 && him.value >= him.max) return this.finish(b, 'failed', `${o.leader} is not hurt`);
    const got = helpingSpell(o.what, { spells: world.spells?.[rec.agent], mana: s.look.vitals?.mana?.value, pack: packOf(world, rec.agent) },
      { worst: him?.max > 0 && him.value / him.max < 0.5, not: name => rec.passed?.has(name) ||
        (o.what === 'buff' && t - (this.helped.get(`${rec.agent}\0${o.leader.toLowerCase()}\0${name}`) ?? -Infinity) < BUFF_LASTS_MS) });
    if (got.why) return this.finish(b, 'failed', got.why[0]);
    const leader = await this.comeTo(b, rec, s, world);
    if (!leader || b.current !== rec) return;
    if (rec.tries >= STEP_TRIES) return this.finish(b, 'failed', rec.refusal);
    rec.spell = got.spell;
    this.set(rec, 'doing', `casting ${got.spell} on ${leader.name}`);
    await this.start(b, rec, 'context_intent', { room: s.room, action: 'cast', spell: got.spell, target: leader.id }, { what: 'cast', room: s.room, target: { object_id: leader.id, name: leader.name } });
  },

  // ---------------------------------------------------------------- receive
  // NOTHING LEAVES THIS PACK. The answer to an offer is an empty counter-offer, sent by the bot's own process only
  // while what lies on the table is exactly what was looked at here (m59-ally-act.mjs takeOffer). Then the player
  // accepts or not. What came is counted in the pack; a window that closed proves nothing.
  async do_receive(b, rec, s, world) {
    const o = rec.order, t = this.now();
    if (rec.got) { if (rec.step) return void await this.stopStep(b, rec); return this.finish(b, 'done', `got ${rec.got}`); }
    if (t - (rec.began ?? rec.at) > RECEIVE_MS && !rec.took) return this.finish(b, 'failed', 'you offered nothing for a minute');
    if (!rec.took && !rec.offered) {
      const leader = this.leaderIn(rec, s);
      if (!leader || apart(s.me, sq(leader)) > REACH) { await this.comeTo(b, rec, s, world); if (b.current !== rec) return; }
      else if (rec.step) return void await this.stopStep(b, rec);
      else this.set(rec, 'doing', o.item || o.shillings ? `waiting for you to offer ${this.wanted(o)}` : 'waiting for your offer');
    }
    if (t - (rec.askedAt ?? 0) < TRADE_ASK_MS && !rec.job) return;
    let at;
    try { at = await this.long(rec, 'trade', () => this.act(rec, 'offer_status')); }
    catch (error) { rec.askedAt = t; rec.misses = (rec.misses ?? 0) + 1; if (rec.misses >= 5) this.finish(b, 'failed', this.words(rec, error?.message)); return; }
    if (at === undefined) return;
    rec.askedAt = t; rec.misses = 0;
    rec.first ??= at.pack ?? {};
    // The pack is the only proof. A trade that somebody finished on the bot's side before this order answered it is over.
    if (!rec.took && !at.trade) {
      const more = {}; for (const [name, n] of Object.entries(at.pack ?? {})) if (n > (rec.first[name] ?? 0)) more[name] = n - (rec.first[name] ?? 0);
      if (Object.keys(more).length && (o.item !== undefined || o.shillings !== undefined ? !this.notAgreed(o, more) : rec.sawHis)) {
        rec.got = this.goods(more); return this.do_receive(b, rec, s, world);
      }
    }
    if (rec.took) {
      const got = Object.entries(rec.took.items).filter(([name, n]) => (at.pack?.[name] ?? 0) >= (rec.took.before[name] ?? 0) + n);
      if (got.length === Object.keys(rec.took.items).length) return this.finish(b, 'done', `got ${this.goods(rec.took.items)}`);
      if (at.trade) { rec.closed = null; if (t - rec.took.at > RECEIVE_MS) { await this.act(rec, 'offer_cancel').catch(() => null); this.finish(b, 'failed', 'you did not finish the trade; nothing changed hands'); } return; }
      rec.closed ??= t;
      if (t - rec.closed > 2_500) this.finish(b, 'failed', at.said?.length ? this.words(rec, at.said.at(-1)) : 'the trade was called off; nothing changed hands');
      return;
    }
    const offer = at.trade?.role === 'recipient' && at.trade.items?.length ? at.trade : null;
    if (!offer) { rec.offered = null; return; }
    rec.offered = offer.revision;
    // Somebody else's offer is turned down, and the waiting goes on.
    if (!same(offer.with_name, o.leader)) { await this.act(rec, 'offer_cancel', { revision: offer.revision }).catch(() => null); rec.offered = null; return; }
    rec.sawHis = true;
    const items = {}; for (const i of offer.items) items[i.name] = (items[i.name] ?? 0) + (i.amount || 1);
    const wrong = this.notAgreed(o, items);
    if (wrong) {
      // Not called off: the offer changed at that very moment. Looked at again, and nothing is said that is not so.
      const off = await this.act(rec, 'offer_cancel', { revision: offer.revision }).catch(() => null);
      if (off?.cancelled !== true) { rec.offered = null; return; }
      return this.finish(b, 'failed', `${wrong}; nothing changed hands`);
    }
    try {
      const r = await this.act(rec, 'offer_take', { revision: offer.revision, with_id: offer.with_id, items: offer.items });
      if (r?.taken !== true) { rec.offered = null; return; }                // it changed at that very moment: look again
      rec.took = { items, before: r.pack ?? at.pack ?? {}, at: t };
      this.set(rec, 'doing', `taking ${this.goods(items)}; accept it on your side`);
    } catch (error) { this.finish(b, 'failed', this.words(rec, error?.message)); }
  },
  goods: items => Object.entries(items).map(([name, n]) => `${n} ${/^shilling$/i.test(name) && n !== 1 ? 'shillings' : name}`).join(', '),
  wanted: o => [o.item ? `${o.amount ?? 1} ${o.item}` : null, o.shillings ? `${o.shillings} shillings` : null].filter(Boolean).join(' and '),
  /** With fields named, exactly those and nothing beside them. */
  notAgreed(o, items) {
    if (o.item === undefined && o.shillings === undefined) return null;
    const left = { ...items };
    for (const [want, n] of [[o.item, o.item === undefined ? 0 : o.amount ?? 1], ['shilling', o.shillings ?? 0]]) {
      if (!n) continue;
      const keys = Object.keys(left).filter(k => sameItem(k, want) || (want === 'shilling' && /^shillings?$/i.test(k)));
      if (keys.reduce((sum, k) => sum + left[k], 0) !== n) return `you offered ${this.goods(items)}, not ${this.wanted(o)}`;
      for (const k of keys) delete left[k];
    }
    return Object.keys(left).length ? `you offered ${this.goods(items)}, not ${this.wanted(o)}` : null;
  },

  // ---------------------------------------------------------------- rest and retreat
  // SITTING IS NOT BEING SAFE. Health that falls while a creature is in sight is an attack: they get up and it is said.
  async do_rest(b, rec, s) {
    const h = s.look.vitals?.health, m = s.look.vitals?.mana;
    if (rec.up) {
      const r = await this.once(b, rec, s, { action: 'stand' }, 'getting up');
      if (r) this.finish(b, rec.up.state, rec.up.detail);
      return;
    }
    const lost = Number.isFinite(h?.value) && Number.isFinite(rec.health) && h.value < rec.health;
    if (Number.isFinite(h?.value)) rec.health = h.value;
    if (rec.resting) {
      const why = lost && this.creature(s, c => apart(s.me, sq(c)) <= 10).length ? { state: 'failed', detail: 'attacked while resting' }
        : rec.order.until && enough(h) && enough(m) ? { state: 'done', detail: 'recovered' } : null;
      if (why) { rec.up = why; rec.tries = 0; return this.do_rest(b, rec, s); }
      if (apart(s.me, rec.seat) > 0) { rec.resting = false; rec.tries = 0; }       // carried off, or got up to fight: sit down again
      else return this.set(rec, 'doing', 'resting');
    }
    const r = await this.once(b, rec, s, { action: 'rest_here', col: s.me.col, row: s.me.row }, 'sitting down');
    if (r === 'ended') { rec.resting = true; rec.seat = s.me; return this.set(rec, 'doing', 'resting'); }
    if (r === 'failed') { rec.sits = (rec.sits ?? 0) + 1; rec.tries = 0; if (rec.sits >= STEP_TRIES) this.finish(b, 'failed', rec.refusal ?? 'cannot sit down here'); }
  },
  async do_retreat(b, rec, s, world) {
    const o = rec.order, name = this.io.roomName?.(s.room) ?? s.look.room.name ?? `room ${s.room}`;
    rec.haven ??= o.room ?? safeRoomFrom(s.room, this.io);
    if (!rec.haven) return this.finish(b, 'failed', 'they know no safe room from here');
    if (s.room === rec.haven) {
      if (rec.step) return void await this.stopStep(b, rec);
      this.way(rec, s, null); rec.tries = 0; rec.goal = null;
      return this.set(rec, 'doing', this.io.safe?.(s.room) === false ? `in ${name}` : `safe in ${name}`);
    }
    // Badly hurt they will not set out (the harness does not send anybody through a wild room like that). So first the
    // nearest spot here where nothing can reach them, and on when they can.
    if (rec.step?.what !== 'travel' && s.health !== null && s.health <= (rec.sheltered ? FIT_TO_GO : TOO_HURT)) {
      const spot = rec.sheltered ??= list(this.io.shelter?.(s.room)).sort((a, c) => apart(s.me, a) - apart(s.me, c))[0] ?? null;
      if (spot && apart(s.me, spot) > 0) { rec.goal = { room: s.room, ...spot }; const there = await this.toSquare(b, rec, s, spot, 'too badly hurt to travel; taking shelter here', 0); if (there === null) { rec.sheltered = null; rec.tries = 0; } return; }
      rec.goal = null; return this.set(rec, 'doing', spot ? 'sheltering here until they can walk on' : 'too badly hurt to travel, and no shelter here');
    }
    // One inn that cannot be reached is not all of them. A room that was named is.
    if (!o.room && !rec.step && rec.tries >= STEP_TRIES) {
      (rec.shut ??= []).push(rec.haven);
      // No way on from here is no way on to the next inn either: the map leads there over the same floor.
      const other = rec.shut.length < STEP_TRIES && !rec.noWayOn ? safeRoomFrom(s.room, this.io, rec.shut) : null;
      if (!other) return this.finish(b, 'failed', `${rec.refusal ?? 'cannot get there'} (${rec.shut.map(r => this.io.roomName?.(r) ?? `room ${r}`).join(', ')})`);
      rec.haven = other; rec.tries = 0;
    }
    await this[o.room ? 'toRoom' : 'tryRoom'](b, rec, s, world, rec.haven, this.io.roomName?.(rec.haven));
  },

  // ---------------------------------------------------------------- formation
  async do_formation(b, rec, s, world) {
    const o = rec.order, t = this.now(), n = rec.place, fixed = o.col !== undefined;
    let leader = null, facing = o.facing, still = 0;
    if (fixed) {
      if (!rec.post) rec.post = { room: this.roomOfName(world, o.leader) ?? await this.askWhere(o.leader) ?? s.room, col: o.col, row: o.row };
      if (!await this.toRoom(b, rec, s, world, rec.post.room)) return;
      facing = rec.facing;
    } else {
      const him = this.leaderIn(rec, s); leader = him && sq(him);
      if (!leader) { rec.goal = null; return void await this.do_follow(b, rec, s, world); }
      if (rec.step?.what === 'travel') return void await this.stopStep(b, rec);
      this.way(rec, s, null);
      const way = this.heading(o.leader, s.room, leader); facing ??= way.facing; still = t - way.moved;
    }
    const want = formationSquare({ shape: o.shape, place: n, at: fixed ? rec.post : null, facing, leader, walkable: (c, r) => this.io.walkable(s.room, c, r), steps: (...step) => this.io.steps?.(s.room, ...step) ?? true });
    if (!want) { if (rec.step) await this.stopStep(b, rec); return this.set(rec, 'stuck', `there is nowhere to stand for place ${n}`); }
    rec.goal = { room: s.room, col: want.col, row: want.row };
    if (rec.wanted !== `${want.col},${want.row}`) { rec.wanted = `${want.col},${want.row}`; rec.tries = 0; rec.waitUntil = 0; }
    const gap = apart(s.me, want), here = `in place ${n}${want.moved ? ', beside it: the ground there is blocked' : ''}`;
    const over = await this.walkOver(rec, s, 0);
    if (over) {
      if (over !== 'arrived') { rec.tries++; rec.refusal = over === 'circling' ? 'the ground there turns them back' : rec.step.why ?? 'something is in the way'; rec.waitUntil = t + 1_000 * Math.min(rec.tries, 5); }
      if (over === 'stalled' || over === 'circling') return void await this.stopStep(b, rec);
      rec.step = null;
    }
    if (rec.step?.what === 'walk') { if (apart(rec.step.to, want) <= (fixed ? 0 : 1) || t - rec.step.at < REAIM_MS) return; }
    else if (rec.step) return void await this.stopStep(b, rec);
    // One square off is in place while the leader walks, and when the last step cannot be made. Not where it touches a
    // neighbour's place: two that each stand one off, towards each other, block each other.
    const taken = gap === 1 && s.others.some(x => { const at = sq(x); return at && at.col === want.col && at.row === want.row; });
    const tight = gap === 1 && !fixed && !taken && !rec.tries && still > SETTLED_MS && [n - 2, n - 1, n + 1, n + 2].some(p => {
      const next = p > 0 && p <= rec.places && formationSquare({ shape: o.shape, place: p, facing, leader, walkable: (c, r) => this.io.walkable(s.room, c, r), steps: (...step) => this.io.steps?.(s.room, ...step) ?? true }); return next && apart(s.me, next) <= 1; });
    if (gap === 0 || (gap <= 1 && !tight && (!fixed || rec.tries))) { this.set(rec, 'doing', here); return void await this.face(rec, facing); }
    if (t < (rec.waitUntil ?? 0)) { if (rec.tries >= STEP_TRIES) this.set(rec, 'stuck', `cannot get to place ${n}: ${rec.refusal ?? 'something is in the way'}`); return; }
    rec.faced = null;
    await this.walk(b, rec, s, want, tight ? here : `taking place ${n}`);
    if (rec.tries >= STEP_TRIES) this.set(rec, 'stuck', `cannot get to place ${n}: ${rec.refusal ?? 'something is in the way'}`);
  },
  /** Look that way, once. Nothing depends on it, so nothing is said when it does not work. */
  async face(rec, degrees) {
    if (rec.faced === degrees) return;
    rec.faced = degrees;
    this.act(rec, 'face', { degrees }).catch(error => this.log(`[ally] ${rec.agent} could not turn: ${error?.message ?? error}`));
  },

  // ---------------------------------------------------------------- say
  sayWords(b, rec) {
    const o = rec.order;
    this.set(rec, 'doing', o.to ? `telling ${o.to}` : 'saying it');
    // Not waited for: the server's echo may take seconds, and nobody else's orders stand still for it.
    return this.io.call('say', { agent: rec.agent, text: o.text, ...(o.to ? { type: 'tell', to: o.to } : { type: 'say' }) }).then(r => {
      if (r?.spoken === null || r?.unknown?.length) return this.end(b, rec, 'failed', `nobody called ${o.to} is in the game`);
      // `messages` is everything heard in that moment, other people's lines and the bot's own among them.
      const no = r?.echoed ? null : list(r?.messages).find(m => NOT_SAID.test(m));
      if (no) return this.end(b, rec, 'failed', this.words(rec, no, 'it did not go out'));
      const lead = this.leads().get(rec.agent);
      if (o.to && same(o.to, lead?.leader ?? lead?.owner)) this.talk.add({ agent: rec.agent, from: this.ears.get(rec.agent)?.name ?? rec.agent, text: o.text, at: this.now() });
      this.end(b, rec, 'done', o.to ? `told ${o.to}` : 'said it');
    }).catch(error => this.end(b, rec, 'failed', this.words(rec, error?.message, 'it did not go out')));
  },
};
