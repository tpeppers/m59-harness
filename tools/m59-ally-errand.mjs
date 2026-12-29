// A LED BOT GOES SHOPPING: buy, sell, bank, restock; then back to the leader, or to where it stood.
//
//   createMarket(map)     who sells what, who buys what, where the banks are, and how far. Reads files, moves nobody
//   errandOrders          methods of the order book (m59-ally-orders.mjs)
//
// The counters themselves are the broker's own tools, under the leader's lease (`commander_act`, m59-ally-act.mjs), so
// what they protect stays protected: the character's loadout and its keep list, never-sell items (depot reagents,
// vault notes), worn and reserved things. An errand adds no way round any of it.
//
// MONEY IS LOOKED AT TWICE. Before setting out, against the price seen at that counter, or what the server's own rule makes
// of it; and at the counter, against the price asked. Too little is said, and nothing is bought. When it cannot be told
// beforehand they go, and the order says that it may not be enough.
import { readFileSync } from 'node:fs';
import { BUY_RULES, willBuy } from './m59-buyers.mjs';
import { hazardReason } from './m59-map.mjs';
import { itemNameKey } from './m59-items.mjs';
import { foldName, loadMerchants } from './m59-merchants.mjs';
import { loadShopsSeen, withShopsSeen } from './m59-shops-seen.mjs';
import { PURCHASE_BANKS } from './m59-purchase-plan.mjs';
import { resolveBuyNames } from './m59-shop-names.mjs';
import { routeBetween } from './m59-ally-data.mjs';
import { purseOf } from './m59-ally-kinds.mjs';

const list = v => Array.isArray(v) ? v : [];
const sq = o => Number.isFinite(o?.col) && Number.isFinite(o?.row) ? { col: Math.floor(o.col), row: Math.floor(o.row) } : null;
const apart = (a, b) => a && b ? Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) : Infinity;
const STEP_TRIES = 3, ABSENT_MS = 6_000, COUNTER = 3, MAX_STOPS = 4, BACK_MS = 10 * 60_000, FRESH_MS = 60_000;
const BANK_ROOMS = PURCHASE_BANKS.map(b => ({ room: b.room, name: b.name }));
const BANKERS = { 54: 'Skivlat', 376: 'Yevitan', 2005: "Huital ko'Nosak" };
const STACKS = { BarloqueMerchant: 25, KocatanTailor: 100 };       // a bigger stack is refused without a word (m59-buyers.mjs maxNumber)
const SHOPS = 4;                                                    // so many counters are tried for one thing, nearest first
// WHAT A SHOP ASKS (Monster.GetPrice, monster.kod): value * (100 + 20 * markup) / 100, cut to a whole number, for one piece.
// A follower of the Princess pays 5 % less (parlia.kod). `viMerchant_markup` is a class variable, which the server's `show
// object` leaves out, so the catalogue has none. These are read from the kod, parents included; the rest are 3, the default.
const MARKUP = new Map(Object.entries({
  1: 'HazarApothecary HazarBlacksmith JasperBlacksmith TosBanker',
  2: 'BarloqueApothecary BarloqueMerchant CorNothTailor Izzio MarionHealer TosApothecary TosInnKeeper',
  3: 'BarloqueClerk BarloqueInnkeeper HazarBartender JasperBartender JasperInnKeeper MarionBlacksmith',
  4: 'BarloqueBartender BarloqueBlacksmith BarloqueTailor BasicInnKeeper CorNothGrocer KocatanApothecary KocatanBartender KocatanBlacksmith KocatanBowMaker KocatanInnkeeper KocatanShopkeeper KocatanTailor KocatanWeaponsMaster TosBlacksmith',
  5: 'CorNothSergeant JasperMerchant KocatanLanguageMaster MarionBartender MarionInnkeeper KocatanTradeMaster',
}).flatMap(([n, all]) => all.split(' ').map(cls => [foldName(cls), Number(n)])));
const asks = (worth, markup) => Math.max(1, Math.trunc(worth * (100 + 20 * markup) / 100)), forPrincess = n => Math.max(1, Math.trunc(n * 95 / 100));
/** One piece at this counter: { price, exact, least, most }. `worth` is the item's value, `seen` the price last read there. */
export function priceAt(cls, worth, seen = null) {
  const markup = MARKUP.get(foldName(cls ?? '')), rule = worth > 0 && markup ? asks(worth, markup) : null;
  // Read by one the Princess likes, it is 5 % more for the others.
  if (seen > 0) return { price: seen, exact: true, least: seen, most: rule && forPrincess(rule) === seen ? rule : seen };
  if (rule) return { price: rule, exact: false, least: forPrincess(rule), most: rule };
  return worth > 0 ? { price: asks(worth, 3), exact: false, least: forPrincess(asks(worth, 1)), most: asks(worth, 5) } : { price: null, exact: false };
}

const readJson = name => { try { return JSON.parse(readFileSync(new URL(`../substrate/${name}`, import.meta.url), 'utf8')); } catch { return null; } };

export function createMarket(map, { now = Date.now, merchants = null, seen = null, items = null, values = null } = {}) {
  let rows = null, at = -Infinity; const told = new Map();         // room and merchant -> the list it read out on an errand
  const stands = () => {
    if (!rows || now() - at > FRESH_MS) {
      try { rows = withShopsSeen(merchants ?? loadMerchants().merchants, seen ?? loadShopsSeen()).filter(m => m.name && m.room && !m.wanders && !hazardReason(m.room)); } catch { rows ??= []; }
      at = now();
    }
    return rows;
  };
  items ??= list(Object.values(readJson('m59-items.json')?.items ?? {})); values ??= readJson('m59-values.json')?.values ?? {};
  const classesOf = want => new Set(items.filter(i => itemNameKey(i.name) === itemNameKey(want)).map(i => foldName(i.cls)));
  const hops = (from, to) => from === to ? 0 : (routeBetween(map, from, to)?.length ?? 0) - 1;
  const near = (from, found) => found.map(f => ({ ...f, hops: hops(from, f.room), room_name: map?.rooms?.[f.room]?.name ?? null })).filter(f => f.hops >= 0).sort((a, b) => a.hops - b.hops || a.room - b.room);
  const valueOf = want => { const k = itemNameKey(want), direct = values[k] ?? values[`${k}s`]; if (direct > 0) return direct; for (const c of classesOf(want)) if (values[c] > 0) return values[c]; return null; };
  return {
    /** Counters with this on the shelf, nearest first. `price` is one piece; `exact` when it was read at that counter. */
    sellers(want, from) {
      const cls = classesOf(want), key = itemNameKey(want), worth = valueOf(want);
      return near(from, stands().flatMap(m => {
        const live = [...list(told.get(`${m.room}\0${m.name}`)), ...list(m.seen_live?.items)].find(i => itemNameKey(i.name) === key);
        if (!live && !list(m.sells).some(x => cls.has(foldName(x.cls)) || itemNameKey(x.name ?? x.cls) === key)) return [];
        return [{ merchant: m.name, cls: m.cls, room: m.room, ...priceAt(m.cls, worth, live?.cost) }];
      }));
    },
    /** What a merchant asked just now: the next errand need not walk there to hear it again. */
    heard(place, items) { told.set(`${place.room}\0${place.merchant}`, items); },
    /** Counters that take any of these names, nearest first, with the names each takes. */
    buyers(names, from) {
      return near(from, stands().filter(m => BUY_RULES[m.cls]).map(m => ({ merchant: m.name, cls: m.cls, room: m.room, takes: names.filter(n => willBuy(m.cls, n).buys === true) })).filter(m => m.takes.length));
    },
    banks: from => near(from, BANK_ROOMS.map(b => ({ merchant: BANKERS[b.room], cls: 'bank', room: b.room, bank: b.name }))),
  };
}

/** Can they pay for this at the counters they would go to, the nearest that has each thing? `poor`: no, in words. `doubt`: it
 *  may not be enough, or nobody can tell, in words. Their purse alone counts: an errand draws nothing from a bank. */
export function canPay(wants, purse, market, from) {
  if (purse === null) return { poor: null, doubt: null };
  const stops = []; let least = 0, most = 0, exact = true; const unknown = [];
  for (const w of wants) {
    const at = market.sellers(w.name, from).slice(0, SHOPS); if (!at.length) continue;
    const shop = at.find(p => stops.some(x => x.room === p.room && x.merchant === p.merchant)) ?? at[0]; stops.push(shop);
    const { price } = shop; exact &&= shop.exact === true;
    if (!(price > 0)) { unknown.push(w.name); least += w.amount; continue; }           // nothing is sold for less than one
    least += (shop.least ?? price) * w.amount; most += (shop.most ?? price) * w.amount;
  }
  const cost = `${exact ? '' : 'about '}${most}`;
  if (least > purse) return { poor: unknown.length ? `it costs more than the ${purse} they have` : `it costs ${cost} and they have ${purse}`, doubt: null };
  if (unknown.length) return { poor: null, doubt: `the ${purse} they have may not be enough: nobody knows the price of ${unknown.join(', ')}` };
  return { poor: null, doubt: most > purse ? `the ${purse} they have may not be enough: it costs ${cost}` : null };
}
export const tooPoor = (...a) => canPay(...a).poor;

export const errandOrders = {
  /** For `pick`: why this bot cannot run it, as [singular, plural], or null. */
  errandWhy(o, s, world, agent) {
    if (o.kind !== 'errand' || o.what !== 'buy' || !this.io.market) return null;
    if (!this.io.market.sellers(o.item, s.room).length) return [`knows no shop with ${o.item}`, `know no shop with ${o.item}`];
    return tooPoor([{ name: o.item, amount: o.amount }], purseOf(world, agent), this.io.market, s.room) ? ['has too little money', 'have too little money'] : null;
  },

  async do_errand(b, rec, s, world) {
    const o = rec.order, m = this.io.market, purse = purseOf(world, rec.agent);
    if (!m) return this.finish(b, 'failed', 'this harness has no list of shops');
    if (!rec.run) {
      const run = await this.planErrand(b, rec, s, world, m, purse);
      if (!run || b.current !== rec) return;
      rec.run = run; run.start = { room: s.room, ...s.me };
    }
    const run = rec.run, stop = run.stops[0];
    if (!stop) return this.homeward(b, rec, s, world);
    const place = stop.at[0];
    const next = why => { rec.tries = 0; rec.absent = null; stop.at.shift(); if (!stop.at.length) { run.stops.shift(); run.notes.push(why); } };
    // toRoom would end the whole order at the third failure. A counter that cannot be reached is one of several.
    if (rec.tries >= STEP_TRIES && !rec.step && !rec.job) return next(`${rec.refusal ?? 'cannot get there'} (${place.room_name ?? `room ${place.room}`})`);
    if (!rec.job) {
      rec.goal = { room: place.room };
      if (!await this.tryRoom(b, rec, s, world, place.room, place.room_name)) return;
      const who = s.others.find(x => foldName(x.name) === foldName(place.merchant));
      if (!who) { rec.absent ??= this.now(); this.set(rec, 'doing', `looking for ${place.merchant}`); if (this.now() - rec.absent > ABSENT_MS) next(`${place.merchant} is not there`); return; }
      rec.absent = null; stop.id = who.id;
      const at = sq(who);
      // People behind a counter cannot be walked up to. As near as it gets is near enough to ask.
      if (at && !stop.near) { const there = await this.toSquare(b, rec, s, at, `going up to ${place.merchant}`, COUNTER); if (there === false) return; stop.near = true; rec.tries = 0; }
    }
    try { if (await this[`counter_${stop.what}`](b, rec, s, world, stop, place, purse) === true) { rec.tries = 0; run.stops.shift(); } }
    catch (error) { rec.tries = 0; run.stops.shift(); run.notes.push(this.words(rec, error?.message)); }
  },

  /** The stops of this errand, or null while it is being worked out or after it was ended with a reason. */
  async planErrand(b, rec, s, world, m, purse) {
    const o = rec.order, run = { stops: [], bought: [], sold: [], got: 0, spent: 0, paid: null, notes: [] };
    const bank = () => { const at = m.banks(s.room); if (at.length) run.stops.push({ what: 'bank', at }); else run.notes.push('they know no bank from here'); };
    if (o.what === 'buy' || o.what === 'restock') {
      let wants = [{ name: o.item, amount: o.amount }];
      if (o.what === 'restock') {
        const got = await this.long(rec, 'loadout', () => this.io.call('loadout', { agent: rec.agent }));
        if (got === undefined) { this.set(rec, 'doing', 'looking at what they are short of'); return null; }
        if (!got?.loadout) { this.finish(b, 'failed', 'nobody has written down what they should carry'); return null; }
        wants = list(got.against?.buy).filter(x => !x.gear && x.short > 0).map(x => ({ name: x.item, amount: x.short }));
        if (!wants.length && !o.bank_rest) { this.finish(b, 'done', 'nothing is short'); return null; }
      }
      const { poor, doubt } = canPay(wants, purse, m, s.room); rec.aside = doubt;
      if (poor) { this.finish(b, 'failed', poor); return null; }
      for (const w of wants) {
        const at = m.sellers(w.name, s.room).slice(0, SHOPS);
        if (!at.length) { if (o.what === 'buy') { this.finish(b, 'failed', `no shop they can reach sells ${w.name}`); return null; } run.notes.push(`no shop sells ${w.name}`); continue; }
        // The same counter for two things is one stop.
        const with_ = run.stops.find(x => at.some(p => p.room === x.at[0].room && p.merchant === x.at[0].merchant));
        if (with_) { with_.items.push(w); with_.at.length = 1; } else run.stops.push({ what: 'buy', items: [w], at });
      }
      if (!run.stops.length && !o.bank_rest) { this.finish(b, 'failed', run.notes.join('; ')); return null; }
      if (o.bank_rest) bank();
    } else if (o.what === 'sell') {
      const plan = await this.long(rec, 'plan', () => this.act(rec, 'plan'));
      if (plan === undefined) { this.set(rec, 'doing', 'going through their pack'); return null; }
      if (plan?.ok === false) { this.finish(b, 'failed', this.words(rec, plan.error ?? plan.why, 'cannot tell what they may sell')); return null; }
      let names = [...new Set(list(plan?.rows).filter(r => r.state === 'sell' && r.queued && r.sale_amount > 0).map(r => r.name))];
      if (!names.length) { this.finish(b, 'done', 'has nothing to spare'); return null; }
      while (names.length && run.stops.length < MAX_STOPS) {
        const from = run.stops.at(-1)?.at[0].room ?? s.room, all = m.buyers(names, from);
        // Most of the pack for the least walking: a room is worth about one more kind of thing sold.
        const best = all.sort((a, c) => (c.takes.length - c.hops) - (a.takes.length - a.hops) || a.hops - c.hops)[0];
        if (!best) break;
        run.stops.push({ what: 'sell', at: [best], skip: [] }); names = names.filter(n => !best.takes.includes(n));
      }
      if (names.length) run.notes.push(`nobody they can reach buys ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' and more' : ''}`);
      if (!run.stops.length) { this.finish(b, 'failed', run.notes.join('; ')); return null; }
      if (o.bank_rest) bank();
    } else {
      if (purse === 0) { this.finish(b, 'failed', 'has no money to pay in'); return null; }
      bank();
      if (!run.stops.length) { this.finish(b, 'failed', run.notes.join('; ')); return null; }
    }
    return run;
  },

  async counter_buy(b, rec, s, world, stop, place, purse) {
    const run = rec.run;
    if (!stop.prices) {
      this.set(rec, 'doing', `asking ${place.merchant} for the price`);
      const r = await this.long(rec, 'prices', () => this.act(rec, 'prices', { merchant: stop.id }));
      if (r === undefined) return;
      if (!list(r?.items).length) throw new Error(`${place.merchant} would not trade`);
      stop.prices = r.items; this.io.market.heard?.(place, r.items);
      const missing = stop.items.filter(w => resolveBuyNames(r.items.map((i, n) => ({ ...i, id: n + 1 })), [w]).unmatched.length);
      if (missing.length) {
        stop.items = stop.items.filter(w => !missing.includes(w));
        // Another counter may have it; with none left it is said.
        const other = stop.at.slice(1);
        if (other.length && !stop.items.length) { stop.at.shift(); stop.items = missing; stop.prices = null; stop.near = false; return; }
        run.notes.push(`${place.merchant} has no ${missing.map(w => w.name).join(', ')}`);
        if (!stop.items.length) return true;
      }
      const cost = w => { const { buy_ids } = resolveBuyNames(r.items.map((i, n) => ({ ...i, id: n + 1 })), [w]); return Number(r.items[buy_ids[0].id - 1].cost) || 0; };
      stop.costs = new Map(stop.items.map(w => [w.name, cost(w)]));
      rec.aside = null;                                        // now the price is known
      const total = stop.items.reduce((n, w) => n + stop.costs.get(w.name) * w.amount, 0);
      if (purse !== null && total > purse) { run.notes.push(`it costs ${total} and they have ${purse}`); return true; }
    }
    this.set(rec, 'doing', `buying from ${place.merchant}`);
    const r = await this.long(rec, 'buy', () => this.act(rec, 'buy', { merchant: stop.id, items: stop.items }));
    if (r === undefined) return;
    for (const w of stop.items) {
      const n = list(r?.received).filter(x => itemNameKey(x.name) === itemNameKey(w.name)).reduce((sum, x) => sum + (x.arrived || 0), 0);
      if (n > 0) { run.bought.push({ name: w.name, amount: n }); run.spent += n * (stop.costs.get(w.name) ?? 0); }
      if (n < w.amount) {
        const cut = list(r?.clamped).find(c => itemNameKey(c.name) === itemNameKey(w.name))?.limited_by ?? [];
        run.notes.push(`${n ? `only ${n}` : 'no'} ${w.name} of ${w.amount}: ${cut.includes('purse') ? 'the money ran out' : cut.length ? 'they cannot carry more' : this.words(rec, list(r?.messages).at(-1) ?? r?.note, 'the shop gave no more')}`);
      }
    }
    return true;
  },
  // A few offers at a time, so that a new order is heard between them.
  async counter_sell(b, rec, s, world, stop, place) {
    const run = rec.run;
    this.set(rec, 'doing', `selling to ${place.merchant}`);
    const r = await this.long(rec, 'sell', () => this.act(rec, 'sell', { merchant: stop.id, skip_names: stop.skip, ...(STACKS[place.cls] ? { max_stack: STACKS[place.cls] } : {}) }));
    if (r === undefined) return;
    if (r?.error) throw new Error(r.error);
    for (const x of list(r?.sold)) { const had = run.sold.find(y => y.name === x.name); if (had) had.amount += x.amount; else run.sold.push({ name: x.name, amount: x.amount }); }
    run.got += Number(r?.total_received) || 0;
    // What this counter would not take is offered at the next one that deals in it. With none left it is said, never silent.
    const no = (stop.no ??= new Set()); for (const x of list(r?.refused)) no.add(String(x).replace(/ \(\d+ < \d+\)$/, ''));
    if (r?.more) { stop.skip = list(r.resume?.skip_names); return; }
    if (!list(r?.sold).length && !no.size && !run.sold.length) for (const n of place.takes ?? []) no.add(n);
    const been = (run.been ??= new Set()).add(`${place.room}\0${place.merchant}`);
    for (const name of no) {
      const other = run.stops.slice(1).some(x => x.what === 'sell' && x.at[0].takes?.includes(name)) || been.size >= MAX_STOPS ? null
        : this.io.market.buyers([name], s.room).find(x => !been.has(`${x.room}\0${x.merchant}`));
      if (other) run.stops.splice(1, 0, { what: 'sell', at: [other], skip: [] }); else run.notes.push(`${place.merchant} would not take ${name}`);
    }
    return true;
  },
  async counter_bank(b, rec, s, world, stop, place) {
    this.set(rec, 'doing', `paying in with ${place.merchant}`);
    const r = await this.long(rec, 'bank', () => this.act(rec, 'bank'));
    if (r === undefined) return;
    if (r?.amount > 0 && !list(r.banker_said).length) throw new Error('the banker said nothing; the money may still be in their purse');
    rec.run.paid = (rec.run.paid ?? 0) + (Number(r?.amount) || 0);
    return true;
  },

  /** Back to whoever sent them, or to where they stood. What was done is said even when the way back fails. */
  async homeward(b, rec, s, world) {
    const o = rec.order, run = rec.run, t = this.now(); run.backAt ??= t; rec.goal = null;
    const some = l => l.map(x => `${x.amount} ${x.name}`).join(', ');
    const did = [run.bought.length ? `bought ${some(run.bought)}${run.spent ? ` for ${run.spent}` : ''}` : null, run.sold.length ? `sold ${some(run.sold)} for ${run.got}` : null,
      run.paid ? `paid in ${run.paid}` : run.paid === 0 ? 'had nothing to pay in' : null].filter(Boolean);
    const end = more => this.finish(b, did.length ? 'done' : 'failed', [...did, ...run.notes, more].filter(Boolean).join('; ') || 'nothing came of it');
    if (t - run.backAt > BACK_MS) return end('could not get back');
    if (o.leader) {
      if (!rec.step && rec.state === 'stuck') { run.stuckAt ??= t; if (t - run.stuckAt > 60_000) return end('could not get back to you'); } else run.stuckAt = null;
      const him = this.leaderIn(rec, s);
      if (him && sq(him) && apart(s.me, sq(him)) <= COUNTER) { if (rec.step) await this.stopStep(b, rec); return end(null); }
      // Nobody can say where a player is who is out of sight. He was last seen where they set out.
      if (!him && !run.wasBack && !this.roomOfName(world, o.leader)) {
        if (rec.tries >= STEP_TRIES && !rec.step) return end('could not get back');
        if (!await this.tryRoom(b, rec, s, world, run.start.room, this.io.roomName?.(run.start.room))) return;
        run.wasBack = true;
      }
      await this.do_follow(b, rec, s, world);
      if (b.current === rec && rec.state === 'doing') this.set(rec, 'doing', 'on the way back to you');
      return;
    }
    // In the room they set out from. The very square may be a doorway that sends them out again: one such round is enough.
    if (s.room === run.start.room) run.wasBack = true;
    const out = run.wasBack && s.room !== run.start.room;
    if (out && rec.step?.what !== 'travel') run.wentOut ??= t;
    if (rec.tries >= STEP_TRIES && !rec.step) return end(run.wasBack && !out ? null : 'could not get back');
    if (run.wentOut && !out) { if (rec.step) await this.stopStep(b, rec); return end(null); }
    rec.goal = run.start;
    if (!await this.tryRoom(b, rec, s, world, run.start.room, this.io.roomName?.(run.start.room))) return;
    if (await this.toSquare(b, rec, s, run.start, 'on the way back', 1) !== false) end(null);
  },
};
