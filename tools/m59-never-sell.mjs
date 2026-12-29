#!/usr/bin/env node
// NEVER SOLD, NEVER THROWN AWAY: the depot's reagents, for every character, as one local list.
//
//   node tools/m59-never-sell.mjs              the list this checkout names, each name checked against the item index
//   node tools/m59-never-sell.mjs --json
//   node tools/m59-never-sell.mjs --example    the shape of substrate/never-sell.json
//   node tools/m59-never-sell-test.mjs         the guard (offline)
//
// Operator, 2026-12-29: "implement Goal B via farming rather than buying ... some assigned farming heroes stuff the
// guild hall chests with everything we need. Definitely make sure you mark things as not to be sold and all of that,
// and accumulate the reagents in the Wryn's Keep guild hall." Goal B is every island spell below a character's top
// planned level to 99: about 350,000 island reagents at the mid estimate, plus the mainland reagents the drills burn.
//
// Until this file a reagent was kept from a merchant only by an opinion somebody held about ONE character: its
// loadout's floors, its protect_items, the guild plan's shortfall. Each of those has a ceiling, and the island sale
// (m59-island-sale.mjs) deliberately gives every island reagent a character has no loadout row for a carry ceiling of
// ten casts -- so a farmer filling its pack with yrxl sap for the depot walked to Zala ix'Mecya and sold it. Lew lost
// his drill stock to a loadout max the same day. A list that has to be repeated on twenty-six characters is a list
// that is missing from the twenty-seventh.
//
// So this is a FLEET fact, not a character's: a name on it is
//   * never offered to a merchant -- inventorySalePlan blocks the row (every planned sale: town trips, the island
//     circuit, make_space, sale_plan, saleRelief, the sale pile a farmer ejects), and saleBlocked refuses it at the
//     counter inside sellOne itself, so an explicit `sell` call and every hand-rolled path is refused too;
//   * never dropped to make room -- make_space and the loot ejection drop only sale-plan rows, and the keeper's own
//     drop paths (the overfarm loot swap, makeRoom, the chalice's room planner, the unarmed remedy) read
//     `dropProtectedNames()`, which adds this list to the protect list;
//   * over every loadout ceiling and the island ten-cast cap, because the block is applied AFTER them.
// It is NOT added to `protectedItemNames()`. That list is also the reagent co-op's deposit filter and the giveable
// larder, and adding a reagent there is the 2026-09-17 deadlock (unsellable AND undepositable). So `trade`, `supply`,
// the depot deposit and the co-op still move these between our own characters and into the chests -- that is the
// whole point of not selling them. And carrying more than the body can lift is still the server's refusal: this list
// changes what leaves the pack, never what fits in it (a full pack goes to the depot: depot-haul).
//
// THE FOUR RULES (docs/m59-policy.md). Silence means the behaviour that was already there: no file, and nothing is on
// the list. A file that will not parse is NOT an empty file and says so (and holds nothing, which is the old
// behaviour, rather than guessing). An unrecognised key is reported, never applied. A name that does not resolve in
// the item index is reported and still applied as written -- a typo that protects nothing is visible here, and a
// name the index has not met (a new drop) is still protected.
//
//   substrate/never-sell.json            { "items": ["yrxl sap", "shaman blood", ...] }   gitignored: this fleet's order
//   substrate/never-sell.example.json    the shape, committed
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { itemNameKey } from './m59-items.mjs';

// M59_NEVER_SELL_FILE points a test (or a second fleet's checkout) elsewhere.
export const NEVER_SELL_FILE = () => process.env.M59_NEVER_SELL_FILE
  || fileURLToPath(new URL('../substrate/never-sell.json', import.meta.url));
const KNOWN_KEYS = new Set(['items']);
export const NEVER_SELL_REASON = 'never sold: a depot reagent (substrate/never-sell.json)';

/**
 * Read the list. Never throws.
 * @returns {{ items: string[], keys: Set<string>, file: string, present: boolean, problems: string[], unreadable?: string }}
 */
export function readNeverSell({ file = NEVER_SELL_FILE() } = {}) {
  const out = { items: [], keys: new Set(), file, present: false, problems: [] };
  if (!existsSync(file)) return out;
  out.present = true;
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    out.unreadable = e.message;
    out.problems.push(`${file} will not parse (${e.message}) — nothing is held back by it until it is fixed`);
    return out;
  }
  if (Array.isArray(raw)) raw = { items: raw };      // a bare list is the obvious thing to type
  if (!raw || typeof raw !== 'object') { out.problems.push(`${file} is not an object — ignored`); return out; }
  for (const k of Object.keys(raw)) if (!k.startsWith('_') && !KNOWN_KEYS.has(k))
    out.problems.push(`unrecognised key "${k}" — not applied`);
  if (raw.items != null && !Array.isArray(raw.items)) {
    out.problems.push('items must be a list of item names — ignored');
    return out;
  }
  for (const v of raw.items ?? []) {
    const name = typeof v === 'string' ? v.trim() : '';
    if (!name) { out.problems.push(`an entry is not an item name: ${JSON.stringify(v)} — skipped`); continue; }
    const key = itemNameKey(name);
    if (out.keys.has(key)) continue;
    out.keys.add(key); out.items.push(name);
  }
  return out;
}

// THE HOT PATH IS A SALE PLAN, which asks once per pack row. Re-read only when the file's mtime moves (a stat per ask).
let cache = null;
function current(file = NEVER_SELL_FILE()) {
  let stamp = null;
  try { stamp = statSync(file).mtimeMs; } catch { stamp = null; }
  if (cache && cache.file === file && cache.stamp === stamp) return cache.list;
  const list = stamp == null ? { items: [], keys: new Set(), file, present: false, problems: [] } : readNeverSell({ file });
  cache = { file, stamp, list };
  return list;
}

/** The names on the list, as written. [] in silence. */
export const neverSoldNames = ({ file } = {}) => [...current(file).items];

/**
 * Is this item on the list? A WHOLE name, singular or plural ("vials of solagh" is "vial of solagh"), never a
 * substring: "mushroom" on the list is the plain mushroom, not every mushroom, exactly as the supply tool matches.
 * `list` (names) overrides the file, for a caller that has already read it.
 */
export function isNeverSold(name, { list = null, file } = {}) {
  const key = itemNameKey(name);
  if (!key) return false;
  if (list) return list.some(n => itemNameKey(n) === key);
  return current(file).keys.has(key);
}

export const EXAMPLE = Object.freeze({
  _what: 'The SHAPE of substrate/never-sell.json, which is gitignored (tools/m59-never-sell.mjs). Every name here is never offered to a merchant and never dropped to make room, by any character, over every loadout ceiling and the island ten-cast cap. Trade, supply and hall deposits between our own characters still move them. Absent: nothing is held back by it.',
  items: ['yrxl sap', 'kriipa claw', 'polished seraphym', 'shaman blood', 'vial of solagh', 'uncut seraphym',
    'web moss', 'firesand', 'rainbow fern', 'dragonfly eye'],
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('--example')) { console.log(JSON.stringify(EXAMPLE, null, 2)); process.exit(0); }
  const list = readNeverSell();
  const { resolveItemName } = await import('./m59-items.mjs');
  const rows = list.items.map(name => {
    try { return { name, resolves: resolveItemName(name) }; }
    catch (e) { return { name, resolves: null, problem: String(e.message).split(';')[0] }; }
  });
  if (argv.includes('--json')) { console.log(JSON.stringify({ ...list, keys: [...list.keys], rows }, null, 2)); process.exit(0); }
  console.log(list.present ? list.file : `${list.file} — absent: nothing is held back by it`);
  if (list.unreadable) console.log(`  UNREADABLE: ${list.unreadable}`);
  for (const p of list.problems) console.log(`  problem: ${p}`);
  for (const r of rows) console.log(`  ${r.name}${r.resolves ? (r.resolves !== r.name ? `  (= ${r.resolves})` : '') : `  NOT IN THE ITEM INDEX — still applied as written: ${r.problem}`}`);
  if (list.present && !list.items.length) console.log('  (the list is empty)');
}
