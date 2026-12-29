// WHAT A LEASE LETS THE ORDER BOOK DO AT A COUNTER, IN A TRADE WINDOW, AND ON THE SPOT.
//
// `shop`, `sell_all` and `bank` refuse a bot that is led: nobody may spend its money behind the leader's back. The
// leader himself may. So the broker has one more tool, `commander_act`, that takes the lease, checks it covers exactly
// this bot, and then runs those very tools, with the lease checked again before each thing sent to the bot
// (`asCommander`, read by the broker's keeperAction). Their own rules stay: the loadout, never-sell, protected and
// reserved items, the purse and what a back can carry.
//
// The trade half runs in the bot's own process (`allyKeeperAct`), because an offer can change between two processes
// and must not change between the look and the answer.
import { AsyncLocalStorage } from 'node:async_hooks';
import { itemNameKey } from './m59-items.mjs';

const command = new AsyncLocalStorage();
/** The commander's call that is running, or undefined: { agent, owner, check() }. `check` throws when the lease is gone. */
export const commanderCall = () => command.getStore();
export const asCommander = (call, fn) => command.run(call, fn);
/** What keeperAction adds to an action sent for a commander. Throws when the lease no longer covers this bot. */
export function commanderArgs(agent, args) {
  const call = command.getStore();
  if (!call || call.agent !== agent) return args;
  call.check();
  return { ...args, commander_by: call.owner };
}

const TRADE_HELD_MS = 4_000;
export const COMMANDER_ACTS = Object.freeze(['prices', 'buy', 'sell', 'bank', 'plan', 'offer_status', 'offer_take', 'offer_cancel', 'face', 'apply']);
const word = (v, max = 160) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const whole = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
/** Only these fields, only these values. Returns the error, or null. */
export function actProblem(a) {
  if (!COMMANDER_ACTS.includes(a?.do)) return `do must be one of ${COMMANDER_ACTS.join(', ')}`;
  if (['prices', 'buy', 'sell'].includes(a.do) && !whole(a.merchant, 1, 0xffffffff)) return `${a.do} needs the merchant's object id`;
  if (a.do === 'buy' && !(Array.isArray(a.items) && a.items.length > 0 && a.items.length <= 20 &&
      a.items.every(i => word(i?.name) && whole(i.amount, 1, 5000)))) return 'buy needs items: [{name, amount}]';
  if (a.do === 'offer_take' && !(whole(a.revision, 0, Number.MAX_SAFE_INTEGER) && whole(a.with_id, 1, 0xffffffff) && Array.isArray(a.items) && a.items.length)) return 'offer_take needs revision, with_id and items';
  if (a.do === 'apply' && !(whole(a.item, 1, 0xffffffff) && word(a.name))) return 'apply needs item and name';
  if (a.do === 'face' && !whole(a.degrees, 0, 359)) return 'face needs degrees, 0 to 359';
  return null;
}

/**
 * One act under a lease. `tool(name, args)` runs a broker tool's own body; `keeper(args)` sends `ally_act` to the bot.
 */
export async function commanderAct(a, { tool, keeper }) {
  const bad = actProblem(a); if (bad) throw new Error(bad);
  const agent = a.agent;
  if (a.do === 'prices') { const r = await tool('shop', { agent, seller: a.merchant }); return { items: (r?.items ?? []).map(i => ({ name: i.name, cost: i.cost })), note: r?.note ?? null }; }
  if (a.do === 'buy') return tool('shop', { agent, seller: a.merchant, buy_names: a.items });
  // `keep` is not given, so the fleet's own list holds; what the character's loadout and never-sell protect stays.
  if (a.do === 'sell') return tool('sell_all', { agent, merchant: a.merchant, max_offers: whole(a.max_offers, 1, 200) ? a.max_offers : 4, ...(whole(a.max_stack, 1, 1000) ? { max_stack: a.max_stack } : {}), ...(Array.isArray(a.skip_names) ? { skip_names: a.skip_names.map(String) } : {}) });
  if (a.do === 'bank') return tool('bank', { agent, action: 'deposit', keep: 0 });
  if (a.do === 'plan') return tool('sale_plan', { agent });
  const r = await keeper({ op: a.do, revision: a.revision, with_id: a.with_id, items: a.items, degrees: a.degrees, item: a.item, name: a.name });
  if (r?.error) throw new Error(String(r.error).slice(0, 200));
  return r;
}

// ---------------------------------------------------------------- in the bot's own process
const nameOf = (c, o) => c.rsc?.get?.(o.nameRsc) ?? '';
/** What is in the pack by name: the only proof that a trade happened. */
export const packCounts = c => {
  const out = {};
  for (const o of c.inventory ?? []) { const n = nameOf(c, o); if (n) out[n] = (out[n] ?? 0) + (o.amount > 0 ? o.amount : 1); }
  return out;
};
const table = items => (items ?? []).map(i => ({ id: Number(i.id), name: String(i.name ?? ''), amount: i.amount > 0 ? i.amount : 1 }));
export const offerOf = c => !c.trade || c.trade.acceptedAt ? null : { role: c.trade.role ?? null, with_id: c.trade.withId ?? null, with_name: c.trade.withName ?? null,
  revision: c.trade.revision ?? null, ours: table(c.trade.ours), items: table(c.trade.theirs) };
const sameTable = (a, b) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.amount === b[i].amount && itemNameKey(x.name) === itemNameKey(b[i].name));

/**
 * `client`: the live client. `submit(kind, fn)`: its pacer. `check()`: throws unless the commander still leads.
 * offer_take answers with NOTHING, and only when what is on the table is, to the piece, what the caller looked at.
 */
export async function allyKeeperAct(args, { client: c, submit, check }) {
  check();
  // Whoever leads the bot asks this while he waits for a trade: until he stops asking, the answer is his, and the bot's
  // own habit of taking every gift (autopilot/social.mjs) stands back. It would take what was never agreed.
  if (args.op === 'offer_status') c.tradeHeldUntil = Date.now() + TRADE_HELD_MS;
  if (args.op === 'offer_status') return { trade: offerOf(c), pack: packCounts(c),
    said: (c.eventsSince?.(Math.max(0, (c.evSeq ?? 0) - 40)) ?? []).filter(e => e.kind === 'message' && Date.now() - e.at < 4_000 && /carry|hold|heavy|weight|bulk|full/i.test(e.text ?? '')).map(e => String(e.text)) };
  if (args.op === 'offer_cancel') {
    const cancelled = await submit('trade', () => { check(); if (!c.trade || (args.revision !== undefined && c.trade.revision !== args.revision)) return false; c.cancelOffer(); return true; });
    return { cancelled: cancelled === true, pack: packCounts(c) };
  }
  if (args.op === 'offer_take') {
    const pack = packCounts(c);
    const taken = await submit('trade', () => {
      check();
      const at = offerOf(c);
      if (!at || at.role !== 'recipient' || at.revision !== args.revision || at.with_id !== args.with_id || at.ours.length || !sameTable(at.items, table(args.items))) return false;
      c.counterOffer([]);
      return true;
    });
    return { taken: taken === true, pack };
  }
  // Drunk, eaten or read on themselves: a potion is no weapon and no food, and the game applies it to the one who holds it.
  if (args.op === 'apply') {
    const it = (c.inventory ?? []).find(o => Number(o.id) === Number(args.item)), name = it ? nameOf(c, it) : null;
    if (!it || name !== args.name) throw new Error('that item is no longer carried');
    const before = packCounts(c)[name], since = c.evSeq ?? 0;
    await submit('act', () => { check(); c.apply(it.id, c.selfId); });
    const heard = () => (c.eventsSince?.(since) ?? []).filter(e => e.kind === 'message' && e.text).map(e => String(e.text));
    for (let i = 0; i < 12; i++) { if ((packCounts(c)[name] ?? 0) < before) return { gone: true, said: heard() }; await new Promise(r => setTimeout(r, 250)); }
    return { gone: false, said: heard() };
  }
  if (args.op === 'face') { await submit('turn', () => { check(); c.face(args.degrees); }); return { sent: true }; }
  throw new Error('unknown ally act');
}
