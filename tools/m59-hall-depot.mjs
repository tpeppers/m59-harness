#!/usr/bin/env node
// WHICH HALL IS THE FLEET'S DEPOT: a local order, not a constant.
//
//   node tools/m59-hall-depot.mjs                 the depot this checkout names, and who may use it
//   node tools/m59-hall-depot.mjs --json
//   node tools/m59-hall-depot.mjs --example       the shape of substrate/hall-depot.json
//
// Until 2026-12-28 "the hall" a reagent errand walked to was 714 written into the code
// (m59-hall-access.mjs HALL, fleetscripts/hall-draw.mjs HALL), and a keeper's own stockpile draws and
// guild-want deposits went to its OWN guild's hall -- 714 for the Second Swines, 703 for Rizzo's
// Revenge, 704 for Hallibearton, and NOTHING for the Rowlfs of War, who own no hall. The operator then
// stocked The Wryn's Keep (704, Hallibearton) and asked for it to be the fleet's reagent depot:
// drillers draw what they practise, farmers deposit their surplus. Which hall that is, is this
// machine's opinion about this fleet, so it lives in a gitignored file (.claude/rules/local-policy.md):
//
//   substrate/hall-depot.json        { "hall": 704, "keeper": true, "guilds": null }
//   substrate/hall-depot.example.json  the shape, committed
//
//   hall     the depot's room. Only a hall with a surveyed passage (m59-guild-passage.mjs
//            SURVEYED_HALLS) is accepted: walking one hall's doors in another room walks into walls.
//   keeper   true: a keeper's OWN stockpile draws, guild-want deposits and the chest readings they
//            plan from use the depot instead of its own guild's hall (autopilot/hall.mjs stockHall).
//            false or absent: only the errands (fleetscripts) default to the depot.
//   guilds   null: every guild the depot's owner admits (itself and its allies). A list of guild
//            names: only those switch to the depot; the rest keep their own hall.
//
// THE FOUR RULES (docs/m59-policy.md). Silence means the behaviour that was already there: no file,
// and every caller gets its old answer (714 for an errand, its own hall for a keeper). A file that
// will not parse is NOT an empty file and says so. An unusable value keeps the old answer rather than
// unsetting it. An unrecognised key is reported, never applied.
//
// WHO MAY USE IT is the server's rule, not ours: CanEnter (ghall.kod:1039) admits members of the
// owning guild and of the guilds THE OWNER lists as allies (`Send(poGuild_owner,@IsAlly)`), at rank
// SIR (2) or above, and ReqTakeFromGuildChest (ghall.kod:1386) lets exactly those take from a chest.
// So a keeper switches only when the registry says the depot's owner would admit it; otherwise it
// keeps its own hall and the reason is in `why`.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SURVEYED_HALLS } from './m59-guild-passage.mjs';
import { hallName } from './m59-storage.mjs';

// M59_HALL_DEPOT_FILE points a test (or a second fleet's checkout) elsewhere.
export const HALL_DEPOT_FILE = process.env.M59_HALL_DEPOT_FILE
  || fileURLToPath(new URL('../substrate/hall-depot.json', import.meta.url));
// The hall an errand meant before there was a choice; what silence still means.
export const LEGACY_DEPOT_HALL = 714;
const KNOWN_KEYS = new Set(['hall', 'keeper', 'guilds']);
const RANK_SIR = 2;   // blakston.khd RANK_SIR; CanEnter's floor

/**
 * Read the local depot order. Never throws.
 * @returns {{ hall: number|null, keeper: boolean, guilds: string[]|null, file: string, present: boolean,
 *             problems: string[], unreadable?: string }}  `hall` null means: no depot named, the old behaviour.
 */
export function readHallDepot({ file = HALL_DEPOT_FILE } = {}) {
  const out = { hall: null, keeper: false, guilds: null, file, present: false, problems: [] };
  if (!existsSync(file)) return out;
  out.present = true;
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    out.unreadable = e.message;
    out.problems.push(`${file} will not parse (${e.message}) — every caller keeps its old hall until it is fixed`);
    return out;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    out.problems.push(`${file} is not an object — ignored`);
    return out;
  }
  for (const k of Object.keys(raw)) if (!k.startsWith('_') && !KNOWN_KEYS.has(k))
    out.problems.push(`unrecognised key "${k}" — not applied`);
  if (raw.hall != null) {
    const room = Number(raw.hall);
    if (!SURVEYED_HALLS.includes(room))
      out.problems.push(`hall ${raw.hall} has no surveyed passage (only ${SURVEYED_HALLS.join(', ')}) — not applied`);
    else out.hall = room;
  }
  if (raw.keeper != null) {
    if (typeof raw.keeper === 'boolean') out.keeper = raw.keeper;
    else out.problems.push(`keeper must be true or false, not ${JSON.stringify(raw.keeper)} — read as false`);
  }
  if (raw.guilds != null) {
    if (Array.isArray(raw.guilds) && raw.guilds.every(g => typeof g === 'string' && g.trim()))
      out.guilds = raw.guilds.map(g => g.trim());
    else out.problems.push('guilds must be null or a list of guild names — read as null (every admitted guild)');
  }
  return out;
}

/**
 * The hall an ERRAND defaults to when its caller named none: the depot, or `fallback` (714) in silence.
 * An explicit `hall=` on a script always wins over this; this is only the default.
 */
export function depotHall({ fallback = LEGACY_DEPOT_HALL, file = HALL_DEPOT_FILE, policy = null } = {}) {
  const p = policy ?? readHallDepot({ file });
  return p.hall ?? fallback;
}

const lc = s => String(s ?? '').trim().toLowerCase();

/**
 * Should THIS keeper's own stores live in the depot? Pure given the policy and a registry
 * (m59-guild-registry.mjs GuildRegistry, or anything with ownerOfHall/allied).
 * @returns {{ hall: number|null, owner: string|null, source: string|null, why: string|null }}
 *          `hall` null: keep the guild's own hall, `why` says why (null when no depot applies at all).
 */
export function depotFor({ guild = null, rank = null, registry = null, policy = null, file = HALL_DEPOT_FILE } = {}) {
  const p = policy ?? readHallDepot({ file });
  const no = why => ({ hall: null, owner: null, source: null, why });
  if (p.hall == null) return no(null);
  if (!p.keeper) return no(null);
  if (!guild) return no(`depot ${p.hall}: this character's guild is unknown, so its own hall (if any) is kept`);
  if (p.guilds && !p.guilds.some(g => lc(g) === lc(guild)))
    return no(`depot ${p.hall}: "${guild}" is not in the depot's guilds list`);
  const owner = registry?.ownerOfHall?.(p.hall) ?? null;
  if (!owner) return no(`depot ${p.hall} (${hallName(p.hall)}): no guild is recorded as its owner, so nobody can say ` +
    'whether its door admits us — record it: node tools/m59-guild-registry.mjs hall --room <n> --guild "<name>"');
  const admitted = lc(owner) === lc(guild) || !!registry?.allied?.(owner, guild);
  if (!admitted) return no(`depot ${p.hall} belongs to "${owner}", which does not list "${guild}" as an ally — ` +
    'CanEnter refuses that in silence (ghall.kod:1039)');
  if (rank != null && Number(rank) < RANK_SIR)
    return no(`depot ${p.hall}: rank ${rank} is below SIR (${RANK_SIR}); CanEnter refuses apprentices (ghall.kod:1039)`);
  return { hall: p.hall, owner, source: `depot policy (${p.file})`, why: null };
}

// ----------------------------------------------------------------- stock targets, for the depot errands
//
// `depot-stock` (fleetscripts/depot-stock.mjs) draws only what brings a body UP to its targets, and
// `depot-deposit` puts in only what is ABOVE its floors. Both are decided from the pack as read at the
// start of the run, here, so the arithmetic is tested without a broker.

/** "elderberry:100,herb:120" or JSON [{item, keep}] / {item: keep} -> [{item, keep}]. Throws on nonsense. */
export function parseStockTargets(raw) {
  if (raw == null || raw === '') return [];
  let v = raw;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t.startsWith('[') || t.startsWith('{')) v = JSON.parse(t);
    else v = t.split(',').map(x => x.trim()).filter(Boolean).map(x => {
      const i = x.lastIndexOf(':');
      if (i <= 0) throw new Error(`"${x}" is not item:keep`);
      return { item: x.slice(0, i).trim(), keep: Number(x.slice(i + 1)) };
    });
  }
  if (v && !Array.isArray(v) && typeof v === 'object') v = Object.entries(v).map(([item, keep]) => ({ item, keep }));
  if (!Array.isArray(v)) throw new Error('stock targets must be a list');
  return v.map(t => {
    const item = String(t?.item ?? '').trim(), keep = Number(t?.keep);
    if (!item) throw new Error(`a target names no item: ${JSON.stringify(t)}`);
    if (!Number.isFinite(keep) || keep < 0) throw new Error(`"${item}": keep must be a number >= 0, not ${JSON.stringify(t?.keep)}`);
    return { item, keep: Math.floor(keep) };
  });
}

// The pack's count of one item by NAME, singular or plural, as the keeper's draw matches it (same(),
// autopilot/hall.mjs). Amount 0 is ONE unstackable item, as everywhere else in this repository.
const one = s => String(s ?? '').trim().toLowerCase().replace(/s$/, '');
export const packCountExact = (items, item) => (items ?? []).filter(i => one(i.name) === one(item))
  .reduce((n, i) => n + (Number(i.amount) || 1), 0);
// The pack's count as a DEPOSIT entry matches it: a case-insensitive substring (m59-hall-deposit.mjs).
// "mushroom" is every mushroom; a floor is measured the way the put will take, or the put takes more.
export const packCountMatching = (items, item) => (items ?? [])
  .filter(i => String(i.name ?? '').toLowerCase().includes(String(item).trim().toLowerCase()))
  .reduce((n, i) => n + (Number(i.amount) || 1), 0);

/** What to draw: for each target, keep - have when positive. [{item, amount, have, keep}] */
export function stockWants(items, targets) {
  return targets.map(t => ({ item: t.item, keep: t.keep, have: packCountExact(items, t.item) }))
    .map(t => ({ ...t, amount: Math.max(0, t.keep - t.have) })).filter(t => t.amount > 0);
}

/** What to put in: for each floor, have - keep when positive, as a counted deposit entry. */
export function surplusDeposit(items, floors) {
  return floors.map(t => ({ item: t.item, keep: t.keep, have: packCountMatching(items, t.item) }))
    .map(t => ({ ...t, amount: Math.max(0, t.have - t.keep) })).filter(t => t.amount > 0);
}

export const EXAMPLE = Object.freeze({
  _what: 'The SHAPE of substrate/hall-depot.json, which is gitignored (tools/m59-hall-depot.mjs). Names the guild hall that is the fleet\'s reagent depot. Absent: errands default to 714 and every keeper uses its own guild\'s hall, as before.',
  hall: 704,
  keeper: true,
  guilds: null,
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('--example')) { console.log(JSON.stringify(EXAMPLE, null, 2)); process.exit(0); }
  const p = readHallDepot();
  const { GuildRegistry } = await import('./m59-guild-registry.mjs');
  const reg = new GuildRegistry();
  const rows = reg.guilds().map(g => {
    const lowest = (g.members ?? []).reduce((r, m) => Math.min(r, Number(m.rank ?? 99)), 99);
    const d = depotFor({ guild: g.name, rank: lowest === 99 ? null : lowest, registry: reg, policy: p });
    return { guild: g.name, own_hall: g.hall_room ?? null, keeper_uses: d.hall ?? g.hall_room ?? null, why: d.why };
  });
  const out = { ...p, errand_default: depotHall({ policy: p }), depot_owner: p.hall ? reg.ownerOfHall(p.hall) : null, guilds_now: rows };
  if (argv.includes('--json')) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
  console.log(p.present ? `${p.file}` : `${p.file} — absent: errands default to ${LEGACY_DEPOT_HALL}, keepers use their own hall`);
  if (p.unreadable) console.log(`  UNREADABLE: ${p.unreadable}`);
  for (const pr of p.problems) console.log(`  problem: ${pr}`);
  console.log(`errand default hall: ${out.errand_default} (${hallName(out.errand_default)})`);
  if (p.hall) console.log(`depot ${p.hall} owner: ${out.depot_owner ?? 'unknown'} · keeper stores switch: ${p.keeper}` +
    (p.guilds ? ` · guilds: ${p.guilds.join(', ')}` : ''));
  for (const r of rows) console.log(`  ${r.guild}: own hall ${r.own_hall ?? '—'} -> keeper uses ${r.keeper_uses ?? '—'}${r.why ? `  (${r.why})` : ''}`);
}
