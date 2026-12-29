#!/usr/bin/env node
// THE DEPOT LEDGER: what the depot hall holds against what the plan wants, and who put it there.
//
//   node tools/m59-depot.mjs --fleet prod              704's chests, per reagent, against its plan targets; deposits by day
//   node tools/m59-depot.mjs --fleet prod --days 14    a longer window of deposits
//   node tools/m59-depot.mjs --hall 713                another hall (the island fallback)
//   node tools/m59-depot.mjs --json
//   node tools/m59-depot-test.mjs                      the guard (offline)
//
// Operator, 2026-12-29: farm Goal B (every island spell below the top planned level, to 99) into the Wryn's Keep
// (704). Three things have to be visible to know whether that is working, and none of them was:
//
//   STOCK      what the chests held the last time somebody read them (substrate/storage/chests/<hall>/, written by
//              every hall_withdraw), summed per item -- it is a READING, so it carries its age;
//   TARGETS    the hall's plan (substrate/guild-plans/<hall>.json), and how much of each target is met;
//   ROOM       the chests' own ceiling. chest.kod:29 viBulk_hold_max = 24000 per chest, weight unlimited, and 704
//              builds three: 72,000 bulk. Goal B at the mid estimate is about 1.6 MILLION bulk of island reagents
//              (shaman blood 5 a unit, solagh 6, sap 5 ...), so the depot is a FLOW, not a store: drillers must draw
//              about as fast as farmers put in. This says how much room is left and what the targets would need.
//   DEPOSITS   every depot-haul run appends a receipt to substrate/depot-ledger.ndjson (gitignored): which character
//              put how much of what into which hall, and whether it was the depot or the island fallback. Summed
//              here per day per character.
//
// Nothing here moves a character or touches the wire. The bank trip is tools/fleetscripts/depot-haul.mjs, the
// trigger tools/m59-depot-farm.mjs.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { itemNameKey, weighPack } from './m59-items.mjs';

const SUBSTRATE = fileURLToPath(new URL('../substrate/', import.meta.url));
export const DEPOT_LEDGER_FILE = () => process.env.M59_DEPOT_LEDGER || join(SUBSTRATE, 'depot-ledger.ndjson');
export const STORAGE_DIR = () => process.env.M59_STORAGE_DIR || join(SUBSTRATE, 'storage');
export const CHEST_BULK_MAX = 24000;     // chest.kod:29 (m59-storage.mjs carries the same number)
// THE KO'CATAN HALLS, the fallback when the road to the depot is not walkable from the island: 713 (the Hall of the
// Slaughtered Command, guildh13, surveyed, with chest readings on prod) and 705 (the West Tower hall, unsurveyed).
export const KOCATAN_HALLS = Object.freeze([713, 705]);
export const DEFAULT_ISLAND_HALL = 713;

// --------------------------------------------------------------------------------------------- receipts

/** Append one depot receipt. Never throws (a ledger must not fail the errand it records). */
export function appendDepotReceipt(row, { file = DEPOT_LEDGER_FILE(), now = Date.now() } = {}) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ at: new Date(now).toISOString(), ...row }) + '\n');
    return true;
  } catch { return false; }
}

/** Every receipt, oldest first; a line that will not parse is skipped and counted. */
export function readDepotLedger({ file = DEPOT_LEDGER_FILE() } = {}) {
  const out = { rows: [], bad: 0, file, present: existsSync(file) };
  if (!out.present) return out;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.rows.push(JSON.parse(line)); } catch { out.bad++; }
  }
  return out;
}

/**
 * Deposits per UTC day per character, from the receipts that actually moved something.
 * @returns {{ day: string, who: string, hall: number|null, fallback: boolean, items: Record<string, number>, total: number }[]}
 */
export function depositsByDay(rows, { hall = null, fleet = null, sinceMs = 0 } = {}) {
  const groups = new Map();
  for (const r of rows ?? []) {
    if (r?.kind !== 'deposit' || !r.deposited) continue;
    if (fleet && r.fleet && r.fleet !== fleet) continue;
    if (hall != null && Number(r.hall) !== Number(hall)) continue;
    const t = Date.parse(r.at ?? '');
    if (!Number.isFinite(t) || t < sinceMs) continue;
    const day = new Date(t).toISOString().slice(0, 10);
    const who = r.character || r.agent || '?';
    const key = `${day}|${who}|${r.hall}|${!!r.fallback}`;
    const g = groups.get(key) ?? { day, who, hall: r.hall ?? null, fallback: !!r.fallback, items: {}, total: 0 };
    for (const [item, n] of Object.entries(r.deposited)) {
      const k = Number(n) || 0;
      if (k <= 0) continue;
      g.items[item] = (g.items[item] ?? 0) + k; g.total += k;
    }
    if (g.total > 0) groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.day.localeCompare(b.day) || b.total - a.total);
}

// --------------------------------------------------------------------------------------------- the haul's arithmetic

const packCount = (items, name) => (items ?? []).filter(i => itemNameKey(i.name) === itemNameKey(name))
  .reduce((n, i) => n + (Number(i.amount) || 1), 0);

/**
 * What a haul puts in: every listed item the pack holds, less its keep. Counted EXACTLY by name (singular/plural), not
 * as the substring a deposit entry matches, and returned as the exact pack name so the put matches only that item.
 * @param items  the pack, [{name, amount}]
 * @param names  the items to haul (default: the never-sell list)
 * @param keep   { name: units to keep }
 */
export function haulPuts(items, names, keep = {}) {
  const keepOf = name => {
    for (const [k, v] of Object.entries(keep ?? {})) if (itemNameKey(k) === itemNameKey(name)) return Math.max(0, Number(v) || 0);
    return 0;
  };
  const out = [];
  const seen = new Set();
  for (const name of names ?? []) {
    const key = itemNameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const have = packCount(items, name);
    const amount = have - keepOf(name);
    if (amount > 0) {
      // The pack's own spelling: "vials of solagh" is in the pack as whatever the server calls the stack.
      const as = (items ?? []).find(i => itemNameKey(i.name) === key)?.name ?? name;
      out.push({ item: as, amount, have, keep: keepOf(name) });
    }
  }
  return out;
}

/** Per item, how many left the pack between two inventory reads. */
export function depositedBetween(before, after, puts) {
  const out = {};
  for (const p of puts ?? []) {
    const n = packCount(before, p.item) - packCount(after, p.item);
    if (n > 0) out[p.item] = n;
  }
  return out;
}

// --------------------------------------------------------------------------------------------- which hall

/**
 * The island fallback hall: a Ko'catan hall recorded in substrate/storage/guild-halls.json, else one that has chest
 * readings on disk, else 713. Never throws.
 */
export function islandHall({ storageDir = STORAGE_DIR() } = {}) {
  try {
    const raw = JSON.parse(readFileSync(join(storageDir, 'guild-halls.json'), 'utf8'));
    for (const room of KOCATAN_HALLS)
      if (raw?.halls?.[room]) return { room, source: `guild-halls.json (${raw.halls[room].guild ?? 'owner unrecorded'})` };
  } catch { /* no registry file */ }
  for (const room of KOCATAN_HALLS)
    if (existsSync(join(storageDir, 'chests', String(room)))) return { room, source: 'chest readings on disk (no owner recorded in guild-halls.json)' };
  return { room: DEFAULT_ISLAND_HALL, source: 'default: the surveyed Ko\'catan hall (nothing recorded)' };
}

// --------------------------------------------------------------------------------------------- stock against targets

/** Sum the last readings of a hall's chests: { items: {key: {name, amount}}, chests: [{slot, bulk, fullness, observed_at}] }. */
export function hallStock(chests) {
  const items = new Map(), rows = [];
  for (const ch of chests ?? []) {
    const list = ch.items ?? [];
    const w = weighPack(list.map(i => ({ name: i.name, amount: Number(i.amount) || 1 })));
    rows.push({ slot: ch.slot, bulk: w?.bulk ?? null, unweighed: w?.unweighed ?? null,
      fullness: w?.bulk != null ? w.bulk / CHEST_BULK_MAX : null, observed_at: ch.observed_at ?? null, by: ch.opened_by ?? null });
    for (const i of list) {
      const key = itemNameKey(i.name);
      const row = items.get(key) ?? { name: i.name, amount: 0 };
      row.amount += Number(i.amount) || 1;
      items.set(key, row);
    }
  }
  return { items, chests: rows };
}

/**
 * Every plan target against the stock. A target's `also` names count toward it (as the guild plan does).
 * @returns rows [{ item, target, have, short, met, bulk_each, target_bulk }]
 */
export function stockVsTargets(plan, stock) {
  const rows = [];
  for (const [slot, entries] of plan?.chests ?? []) {
    for (const e of entries) {
      const names = [e.item, ...(e.also ?? [])];
      const have = names.reduce((n, name) => n + (stock.items.get(itemNameKey(name))?.amount ?? 0), 0);
      const each = weighPack([{ name: e.item, amount: 1 }]);
      rows.push({ item: e.item, chest: slot, target: e.target, have, short: Math.max(0, e.target - have),
        met: e.target > 0 ? Math.min(1, have / e.target) : 1,
        bulk_each: each?.bulk ?? null, target_bulk: each?.bulk != null ? each.bulk * e.target : null });
    }
  }
  return rows;
}

// --------------------------------------------------------------------------------------------- the CLI

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const arg = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] != null ? argv[i + 1] : d; };
  const { readHallDepot } = await import('./m59-hall-depot.mjs');
  const depot = readHallDepot();
  const hall = Number(arg('--hall', depot.hall ?? 704));
  const fleet = arg('--fleet', null);
  const days = Math.max(1, Number(arg('--days', 7)) || 7);
  const { StorageCache, hallName } = await import('./m59-storage.mjs');
  const { guildPlan } = await import('./m59-guildwants.mjs');
  const chests = new StorageCache({ dir: STORAGE_DIR() }).allChests({ room: hall });
  const stock = hallStock(chests);
  const plan = guildPlan(hall);
  const rows = stockVsTargets(plan, stock);
  const ledger = readDepotLedger();
  const deposits = depositsByDay(ledger.rows, { fleet, sinceMs: Date.now() - days * 86_400_000 });
  const capacity = chests.length * CHEST_BULK_MAX;
  const used = stock.chests.reduce((n, c) => n + (c.bulk ?? 0), 0);
  const planBulk = rows.reduce((n, r) => n + (r.target_bulk ?? 0), 0);
  const planned = new Set(rows.map(r => itemNameKey(r.item)));
  const unplanned = [...stock.items.values()].filter(i => !planned.has(itemNameKey(i.name)));
  const out = { hall, hall_name: hallName(hall), fleet, chests: stock.chests, capacity_bulk: capacity, used_bulk: used,
    plan_target_bulk: planBulk, targets: rows, unplanned, deposits, ledger: { file: ledger.file, rows: ledger.rows.length, bad: ledger.bad },
    plan_problems: plan?.problems ?? null };
  if (argv.includes('--json')) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }

  const age = t => (t ? `${Math.round((Date.now() - t) / 3_600_000)}h ago` : 'never');
  console.log(`DEPOT ${hall} ${hallName(hall)}${fleet ? `  (fleet ${fleet})` : ''}`);
  if (!chests.length) console.log('  no chest of this hall has ever been read -- hall_withdraw {agent, wants: []} from inside it reads them all');
  for (const c of stock.chests)
    console.log(`  chest ${c.slot}: ${c.bulk ?? '?'} / ${CHEST_BULK_MAX} bulk (${c.fullness != null ? Math.round(c.fullness * 100) : '?'}%)` +
      `${c.unweighed ? `, ${c.unweighed} unweighed` : ''}  read ${age(c.observed_at)}${c.by ? ` by ${c.by}` : ''}`);
  if (chests.length) console.log(`  room: ${capacity - used} of ${capacity} bulk free; the plan's targets would need ${planBulk} bulk` +
    (planBulk > capacity ? ` -- ${Math.round(planBulk / Math.max(1, capacity))}x what the chests hold: the depot is a flow, drillers must draw as farmers put in` : ''));
  if (!plan) console.log(`  no plan for hall ${hall} (substrate/guild-plans/${hall}.json)`);
  else {
    console.log('\n  item                     have / target      met   chest   bulk each');
    for (const r of rows.sort((a, b) => a.met - b.met || b.short - a.short))
      console.log(`  ${r.item.padEnd(24)} ${String(r.have).padStart(6)} / ${String(r.target).padEnd(8)} ${String(Math.round(r.met * 100)).padStart(4)}%   ${r.chest}   ${r.bulk_each ?? '?'}`);
    for (const p of plan.problems ?? []) console.log(`  plan problem: ${p}`);
  }
  if (unplanned.length) console.log(`\n  in the chests with no target: ${unplanned.map(i => `${i.amount} ${i.name}`).join(', ')}`);
  console.log(`\n  DEPOSITS, last ${days} day(s)  (${ledger.file}${ledger.present ? '' : ' -- none yet'}${ledger.bad ? `, ${ledger.bad} bad line(s)` : ''})`);
  if (!deposits.length) console.log('  none recorded');
  for (const d of deposits)
    console.log(`  ${d.day}  ${d.who.padEnd(16)} -> ${d.hall}${d.fallback ? ' (island fallback)' : ''}  ${d.total}: ` +
      Object.entries(d.items).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', '));
}
