#!/usr/bin/env node
// HOW MANY SIDES EACH PRISM HAS — read once from its LOOK text, held per object, shown on /inventory.
//
// Operator, 2026-12-22: "set our caches to track and 'inventory' page to display the information
// for each prism ... like for a 3-sided prism: 'prism (3-sided)' or if they are carrying 2x 5-sided
// prisms, I'd expect 'prism (5-sided) x2'".
//
// THE SIDE COUNT IS NOT IN THE NAME. Every prism is named "prism" (prism.kod prism_name_rsc); the
// count is `piNumSides` (3, 5 or 7, prism.kod SetNumSides) and reaches a client only in the
// description, which AppendDesc builds as prism_desc_rsc ending "...This prism has " + the
// cardinal WORD (system.kod AppendCardinalToTempString: "three"/"five"/"seven") + one of five
// endings chosen by charge level:
//
//   " sides."                                          (not charged)
//   " sides and glows faintly from within."
//   " sides and is glowing from a point at its center."
//   " sides and is glowing fairly brightly."           (in the resources; AppendDesc's list skips it)
//   " sides and glows extremely brightly."
//
// optionally followed by a Shadow Rift location sentence (parsePrismLook reads it: WHERE the prism is
// bound; m59-prism-registry.mjs keeps which prism is where). The count is also in the icon
// (sidesFromIconName); the binding is only in the look.
//
// WHY THIS IS NOT `substrate/item-looks.json`. That cache (m59-magicsort.mjs noteLook/lookFor) is
// keyed by ITEM NAME, which is exactly what prisms share. A fact about ONE object needs the object
// id — and an object id is a temporary handle (CLAUDE.md): renumbered by every save, recycled
// within hours. So an entry here is keyed by (character, id) and is believed only while
//   - no save has happened since it was read (the character's idsAsOf().last_save_at, the same
//     generation stamp m59-idgen.mjs uses everywhere else), and
//   - that character still carries that id under the name "prism" (`prune`), and
//   - it is younger than MAX_AGE_MS (a bound on anything the first two miss).
// A recycled id cannot plant a wrong count either: the text is only accepted when it parses as a
// prism description, which no other object's look text does.
//
// THE BROKER OWNS THE INSTANCE (in memory: a restart costs one look per prism, which is cheaper
// than trusting ids written down before a save). Its sweep finds prisms nobody has read, looks at
// them through the ordinary `look_at` tool, and `record`s the reply; the fleet row's `pack_items`
// are grouped by `groupPackItems`, which is what the /inventory board renders.

export const PRISM_NAME = 'prism';
export const isPrismName = (name) => String(name ?? '').trim().toLowerCase() === PRISM_NAME;

const CARDINALS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
                    nine: 9, ten: 10, eleven: 11, twelve: 12 };

// Charge-level endings, in prism.kod order. `null` glow = the plain " sides." ending.
const GLOWS = [
  ['glows faintly from within', 'faint'],
  ['is glowing from a point at its center', 'point'],
  ['is glowing fairly brightly', 'bright'],
  ['glows extremely brightly', 'extreme'],
];

const SIDES_RE = /This prism has (\w+) sides(?: and ([^.]+))?\./i;

/**
 * Read a prism's side count (and glow) out of its LOOK text. Null when the text is not a prism
 * description — which is the point: nothing else says "This prism has ... sides".
 * @returns {{sides:number, glow:null|'faint'|'point'|'bright'|'extreme'|'other'}|null}
 */
export function parsePrismSides(text) {
  const m = SIDES_RE.exec(String(text ?? '').replace(/\s+/g, ' '));
  if (!m) return null;
  const w = m[1].toLowerCase();
  const sides = CARDINALS[w] ?? (/^\d+$/.test(w) ? Number(w) : null);
  if (!Number.isInteger(sides) || sides <= 0) return null;
  let glow = null;
  if (m[2]) {
    const tail = m[2].trim().toLowerCase();
    glow = GLOWS.find(([t]) => t === tail)?.[1] ?? 'other';
  }
  return { sides, glow };
}

// WHERE A PRISM IS BOUND (shadow rift). prism.kod AppendDesc, after the count and its glow ending:
//
//   if IsList(plLocation): prism_desc_location_rsc + oRoom GetCapDef + oRoom GetName + "."
//   prism_desc_location_rsc = "  If you peer closely you can see a miniature landscape inside the
//                              prism, it appears to be "
//
// plLocation is [room num, row, col, fine row, fine col] (shadrift.kod GetPortalLocation, taken from
// where the prism LAY on the first cast), but only the ROOM NAME reaches a client: the square is
// known only to whoever watched the bind (the shadow-rift run report, m59-prism-registry.mjs). A
// room's definite article is ARTICLE_NONE by default (room.kod viDefinite), so the sentence reads
// "it appears to be East Jasper." -- the room's own name, which may itself start with "The" ("The
// Streets of Tos") and may hold a comma ("Ko'catan, the Island Settlement"). No sentence = UNBOUND,
// which is a fact (the look always appends it when plLocation is a list), not an unknown.
const LOCATION_RE = /miniature landscape inside the prism, it appears to be (.+)\.\s*$/i;
const LOCATION_LAZY_RE = /miniature landscape inside the prism, it appears to be ([^.]+)\./i;

/**
 * Everything a prism's LOOK text says: sides, glow (charge) and where it is bound.
 * `bound` is null when the text carries no location sentence (UNBOUND), else {room_name}.
 * Null when the text is not a prism description at all.
 * @returns {{sides:number, glow:null|string, bound:null|{room_name:string}}|null}
 */
export function parsePrismLook(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const base = parsePrismSides(flat);
  if (!base) return null;
  const m = LOCATION_RE.exec(flat) ?? LOCATION_LAZY_RE.exec(flat);
  const name = m ? m[1].trim() : '';
  return { ...base, bound: name ? { room_name: name } : null };
}

// THE ICON SAYS THE SIDES TOO (prism.kod SetNumSides: prism3.bgf / prism5.bgf / prism7.bgf), and an
// icon travels in every object list -- pack, chest contents, a vault's withdrawal list -- where the
// look text does not. By NAME when the reader holds the resource table (a live client: c.rsc.get),
// which is authoritative; m59-prism-registry.mjs maps bare resource NUMBERS for cached readings.
export function sidesFromIconName(name) {
  const m = /^prism([357])\.bgf$/i.exec(String(name ?? '').trim());
  return m ? Number(m[1]) : null;
}

/** "prism (5-sided)", or plain "prism" when the count is not known. */
export function prismLabel(sides) {
  return Number.isInteger(sides) && sides > 0 ? `${PRISM_NAME} (${sides}-sided)` : PRISM_NAME;
}

/**
 * THE FLEET ROW'S `pack_items`: the carried stacks grouped by name — except prisms, which are
 * grouped by SIDE COUNT, so two 5-sided prisms are one row "prism (5-sided)" x2 and a 3-sided one
 * another. A prism nobody has read groups under plain "prism".
 *
 * Every row keeps `name` (the item's own name, which every other reader matches on); prism rows
 * add `label` (what to print) and `sides` (null = not read yet). Grade and tag are unanimous or
 * null, as before (see the broker's note over pack_items).
 *
 * @param inventory  client inventory objects ({id, nameRsc, amount, rarity, tag})
 * @param nameOf     o => the item's name
 * @param sidesOf    o => sides if known, else null (only asked for prisms)
 */
export function groupPackItems(inventory, { nameOf, sidesOf = () => null } = {}) {
  if (!Array.isArray(inventory)) return null;
  const by = new Map();
  for (const o of inventory) {
    const name = nameOf(o) || '';
    if (!name) continue;
    const prism = isPrismName(name);
    const sides = prism ? (sidesOf(o) ?? null) : undefined;
    const key = prism ? prismLabel(sides) : name;
    const row = by.get(key) ?? { name, amount: 0, rarity: undefined, tag: undefined,
                                 ...(prism ? { label: key, sides } : {}) };
    row.amount += (o.amount || 1);
    for (const k of ['rarity', 'tag']) {
      const v = o[k] ?? null;
      row[k] = row[k] === undefined ? v : (row[k] === v ? v : null);
    }
    by.set(key, row);
  }
  return [...by.values()]
    .map(r => ({ name: r.name, amount: r.amount, rarity: r.rarity ?? null, tag: r.tag ?? null,
                 ...(r.label !== undefined ? { label: r.label, sides: r.sides } : {}) }))
    .sort((a, b) => b.amount - a.amount || (a.label ?? a.name).localeCompare(b.label ?? b.name));
}

/** What a page prints for one pack row: the label if it has one. */
export const packItemLabel = (row) => row?.label ?? row?.name ?? '';

export const MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const RETRY_AFTER_MS = 5 * 60 * 1000;

/**
 * Per-object side counts, keyed by (character, id), with the validity rules in the header.
 * Pure apart from the clock, which is injectable for the test.
 */
export class PrismSideCache {
  constructor({ maxAgeMs = MAX_AGE_MS, retryAfterMs = RETRY_AFTER_MS, now = () => Date.now() } = {}) {
    this.maxAgeMs = maxAgeMs;
    this.retryAfterMs = retryAfterMs;
    this.now = now;
    this.entries = new Map();   // key -> {agent, id, sides, glow, read_at}
    this.wanted = new Map();    // key -> {agent, id, since, tried_at, tries, last_error}
  }

  static key(agent, id) { return `${agent}#${Number(id)}`; }

  /** The entry for this object if it is still believable, else null (and it is dropped). */
  get(agent, id, { lastSaveAt = null } = {}) {
    const k = PrismSideCache.key(agent, id);
    const e = this.entries.get(k);
    if (!e) return null;
    const stale = (Number.isFinite(lastSaveAt) && lastSaveAt > e.read_at)
               || this.now() - e.read_at > this.maxAgeMs;
    if (stale) { this.entries.delete(k); return null; }
    return e;
  }

  sidesFor(agent, id, opts) { return this.get(agent, id, opts)?.sides ?? null; }

  /** Ask for a look at this object, unless one is already known or queued. */
  want(agent, id, opts) {
    if (!Number.isFinite(Number(id)) || Number(id) <= 0) return false;
    if (this.get(agent, id, opts)) return false;
    const k = PrismSideCache.key(agent, id);
    if (!this.wanted.has(k))
      this.wanted.set(k, { agent, id: Number(id), since: this.now(), tried_at: 0, tries: 0, last_error: null });
    return true;
  }

  /** Wanted objects not tried within retryAfterMs, oldest first. */
  due({ limit = 2 } = {}) {
    const t = this.now();
    return [...this.wanted.values()]
      .filter(w => !w.tried_at || t - w.tried_at >= this.retryAfterMs)
      .sort((a, b) => a.since - b.since)
      .slice(0, limit);
  }

  /**
   * The look reply for one object. Accepted only if the text parses as a prism description;
   * otherwise the want stays queued (with a backoff) and the reason is kept.
   */
  record(agent, id, text, { readAt = this.now() } = {}) {
    const k = PrismSideCache.key(agent, id);
    const parsed = parsePrismSides(text);
    if (!parsed) {
      const w = this.wanted.get(k);
      if (w) { w.tried_at = this.now(); w.tries += 1;
               w.last_error = text ? 'look text is not a prism description' : 'no look reply'; }
      return null;
    }
    const bound = parsePrismLook(text)?.bound ?? null;
    const e = { agent, id: Number(id), sides: parsed.sides, glow: parsed.glow, bound, read_at: readAt };
    this.entries.set(k, e);
    this.wanted.delete(k);
    return e;
  }

  /** A failed attempt that never produced text (no session, look threw). */
  failed(agent, id, why) {
    const w = this.wanted.get(PrismSideCache.key(agent, id));
    if (w) { w.tried_at = this.now(); w.tries += 1; w.last_error = String(why ?? 'failed'); }
  }

  /**
   * Forget everything not currently carried. `carried` is the set of keys (PrismSideCache.key)
   * of prisms in packs right now; only characters in `seenAgents` are judged, so a character
   * whose pack could not be read this pass keeps its entries.
   */
  prune(carried, seenAgents) {
    for (const map of [this.entries, this.wanted])
      for (const [k, e] of map)
        if (seenAgents.has(e.agent) && !carried.has(k)) map.delete(k);
  }

  snapshot() {
    return { entries: [...this.entries.values()], wanted: [...this.wanted.values()] };
  }
}
