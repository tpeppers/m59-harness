#!/usr/bin/env node
// WHICH PRISM IS BOUND WHERE, AND WHERE WAS IT LAST SEEN — one record per physical prism, kept
// across saves, in substrate/prism-registry.json (gitignored: a running fleet writes it).
//
// Operator, 2026-12-28: "We also need to track the location they are bound to for the individual
// prisms... because we'll now have 3 of the 3-sided prisms bound to different important locations,
// and we have over a dozen of the 3-sided prisms... so it's important to know which ones are located
// where (according to our last observations)!"
//
// WHAT A PRISM CAN TELL US, AND HOW (kod: prism.kod, shadrift.kod):
//   sides      piNumSides 3/5/7. In the LOOK text ("This prism has three sides") AND in the ICON
//              (prism3/5/7.bgf), so a chest reading or a vault list that carries icon_rsc knows it.
//   bound      plLocation = [room num, row, col, fine row, fine col], set by the FIRST shadow rift
//              cast through an unbound prism, from where it lay (shadrift.kod GetPortalLocation).
//              A client sees only the ROOM NAME, in the look text (parsePrismLook). The square is
//              known only to a witness: the shadow-rift run that did the bind records it here.
//   charge     the glow ending of the look text; transient, kept as `glow` for the record only.
//   where      who holds it: a character's pack, a vault (per depositor), a guild-hall chest
//              (by square), or the floor of a room.
//
// IDENTITY. An object id is a temporary handle (renumbered by every save, recycled within hours),
// so nothing here is keyed by it. Each prism gets a serial `pid` ("P7") when first seen, and every
// later observation is LINKED to an existing record by these rules, in order:
//
//   A. SAME OBJECT: same holder, same object id, same save generation (the reader's last_save_at,
//      as m59-idgen.mjs uses it). Certain.
//   B. SAME BINDING: a prism read as bound to room R with S sides is the one record bound to R with
//      S sides that is free to have arrived (missing, on a floor, here, or with `from`). Bound prisms
//      are unique per bind spot in practice. A record still PRESENT elsewhere is not taken (two
//      prisms bound to one room would flip-flop); a duplicate is made instead, and the moment the
//      old holder is read without it the two records MERGE (older pid kept). If two candidates
//      share the binding this rule abstains and C/D decide.
//   C. SAME HOLDER: among the records last seen with THIS holder, the best compatible signature
//      (sides equal, binding equal) wins; an unknown side count or binding is compatible with any,
//      and an unbound record may become bound (the bind) but a bound one never becomes unbound.
//   D. MOVED: a record that went MISSING from a holder that was read whole without it, or one last
//      seen on a floor, or one with the holder the caller names as `from` (a run that moved it).
//      Taken only when the side count is known on both sides or `from` names the holder — two
//      unknown-sided prisms are never linked by guesswork.
//   Otherwise: a new record.
// After a COMPLETE reading of a holder (a pack, a vault list, a chest's contents), every record
// still placed there that nothing matched is marked `missing` (last seen there, gone since then).
//
// WHAT THIS CANNOT KNOW — say it when you report from it:
//   * Unbound prisms of the same side count are indistinguishable. Rule C/D may swap two of them
//     between records; the COUNT per holder and per side count stays right, the history of one
//     particular unbound prism may not. Bound prisms are tracked by their binding and are reliable.
//   * A vault reading taken before icon_rsc was cached (2026-12-28) carries no side count, and no
//     vault or chest reading carries the binding (that needs a look, which a closed chest refuses).
//     Such records say sides "?" / binding "unknown" until a character carries and looks at them.
//   * Every row is "as last observed". A prism moved by someone the harness does not watch (a
//     human, another player, a floor wipe) stays where it was last seen until a holder is re-read.
//   * The bind SQUARE exists only for binds a shadow-rift run witnessed; otherwise only the room.
//   * Room names are not unique (Ko'catan's name is two rooms); `rooms` lists every match.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPrismName, sidesFromIconName } from './m59-prism-sides.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REGISTRY_FILE = 'prism-registry.json';
export const registryPath = (root = REPO) =>
  process.env.M59_PRISM_REGISTRY || join(resolve(root), 'substrate', REGISTRY_FILE);

// prism.kod resources prism_3/5/7_icon_rsc, as compiled (run/server/rsc/prism.rsc: 29117 "prism",
// 29118 prism3.bgf, 29119 prism5.bgf, 29120 prism7.bgf) and as prod's chest readings carry them.
// A rebuilt server can renumber resources, so loadPrismIconMap re-reads prism.rsc when it can.
export const DEFAULT_PRISM_ICONS = Object.freeze({ 29118: 3, 29119: 5, 29120: 7 });

/** icon resource number -> sides, read from a compiled prism.rsc when one is found. */
export function loadPrismIconMap({ m59Root = process.env.M59_ROOT || 'C:/code/Meridian59' } = {}) {
  for (const rel of ['run/server/rsc/prism.rsc', 'kod/object/item/passitem/prism.rsc']) {
    try {
      const map = parseRscIcons(readFileSync(join(m59Root, rel)));
      if (Object.keys(map).length) return { map, source: join(m59Root, rel) };
    } catch { /* next */ }
  }
  return { map: { ...DEFAULT_PRISM_ICONS }, source: 'built-in (prism.rsc as compiled 2026-12)' };
}

/** A compiled .rsc: "RSC\x01", u32 version, u32 count, then count x (u32 id, NUL-terminated string). */
export function parseRscIcons(buf) {
  const out = {};
  if (!buf || buf.length < 12 || buf.toString('latin1', 0, 3) !== 'RSC') return out;
  const count = buf.readUInt32LE(8);
  let at = 12;
  for (let i = 0; i < count && at + 4 <= buf.length; i++) {
    const id = buf.readUInt32LE(at); at += 4;
    const end = buf.indexOf(0, at);
    if (end < 0) break;
    const s = buf.toString('latin1', at, end); at = end + 1;
    const n = sidesFromIconName(s);
    if (n) out[id] = n;
  }
  return out;
}

// ---------------------------------------------------------------- holders
/**
 * A holder: {kind:'character', name, agent?} | {kind:'vault', character, room} |
 * {kind:'chest', room, square} | {kind:'floor', room, square?}. The key is what continuity uses;
 * a floor is keyed by room (a prism on a floor is found again by room, not by square).
 */
export function holderKey(h) {
  if (!h) return null;
  if (h.kind === 'character') return `char:${h.name}`;
  if (h.kind === 'vault') return `vault:${h.room ?? '?'}:${h.character}`;
  if (h.kind === 'chest') return `chest:${h.room}/${h.square}`;
  if (h.kind === 'floor') return `floor:${h.room}`;
  return null;
}

export function holderText(h) {
  if (!h) return '?';
  if (h.kind === 'character') return `${h.name}'s pack`;
  if (h.kind === 'vault') return `${h.character}'s vault${h.room != null ? ` in ${h.room}` : ''}`;
  if (h.kind === 'chest') return `hall ${h.room} chest ${h.square}`;
  if (h.kind === 'floor') return `floor of ${h.room}${h.square ? ` at ${h.square}` : ''}`;
  return '?';
}

const sameBinding = (a, b) => !!a && !!b &&
  String(a.room_name).trim().toLowerCase() === String(b.room_name).trim().toLowerCase();

/**
 * How well an observation fits a record: null = incompatible, else a score (higher is better).
 * `item.bound`: object = read bound, null = read UNBOUND, undefined = not read.
 */
export function compatibility(rec, item) {
  let score = 0;
  if (rec.sides != null && item.sides != null) { if (rec.sides !== item.sides) return null; score += 4; }
  else score += 1;
  const recKnown = rec.bound_known === true, itemKnown = item.bound !== undefined;
  if (recKnown && itemKnown) {
    if (rec.bound && item.bound) { if (!sameBinding(rec.bound, item.bound)) return null; score += 4; }
    else if (!rec.bound && !item.bound) score += 3;
    else if (!rec.bound && item.bound) score += 0.5;          // the bind happened since
    else return null;                                          // bound never becomes unbound here
  } else score += 1;
  return score;
}

function mergeBound(old, now) {
  if (!now) return now;
  if (old && sameBinding(old, now)) return { ...old, ...Object.fromEntries(Object.entries(now).filter(([, v]) => v != null)) };
  return now;
}

const HISTORY_MAX = 12;

export class PrismRegistry {
  constructor(data = null, { roomsByName = null } = {}) {
    const d = data && typeof data === 'object' ? data : {};
    this.version = 1;
    this.next = Number(d.next) || 1;
    this.prisms = Array.isArray(d.prisms) ? d.prisms : [];
    this.holders = d.holders && typeof d.holders === 'object' ? d.holders : {};
    this.updated_at = d.updated_at ?? null;
    this.roomsByName = roomsByName;
  }

  toJSON() {
    return { version: this.version, note: 'one record per physical prism; tools/m59-prism-registry.mjs explains the matching rule and its limits',
             updated_at: this.updated_at, next: this.next, holders: this.holders, prisms: this.prisms };
  }

  byPid(pid) { return this.prisms.find(p => p.pid === pid) ?? null; }

  /** `gone` (missing) and `here` (present) are one prism: keep the OLDER pid, the newer whereabouts. */
  mergeMissingInto(gone, here) {
    const [keep, drop] = (gone.first_seen_at ?? 0) <= (here.first_seen_at ?? 0) ? [gone, here] : [here, gone];
    const cur = here;
    const merged = { ...cur, pid: keep.pid, first_seen_at: Math.min(gone.first_seen_at ?? Infinity, here.first_seen_at ?? Infinity),
      sides: cur.sides ?? gone.sides, bound: mergeBound(gone.bound, cur.bound),
      history: [...(gone.history ?? []), ...(here.history ?? [])].sort((a, b) => a.at - b.at)
        .concat([{ at: cur.observed_at, holder: cur.holder_key, event: `same binding as ${drop.pid}: one prism, merged` }]).slice(-HISTORY_MAX) };
    delete merged.missing_since;
    Object.keys(keep).forEach(k => delete keep[k]);
    Object.assign(keep, merged);
    this.prisms = this.prisms.filter(p => p !== drop);
  }

  _rooms(name) {
    if (!name || !this.roomsByName) return undefined;
    const r = this.roomsByName.get(String(name).trim().toLowerCase());
    return r?.length ? r : undefined;
  }

  _normBound(b) {
    if (b === undefined) return undefined;
    if (!b) return null;
    const out = { room_name: String(b.room_name ?? '').trim() };
    if (!out.room_name) return undefined;
    for (const k of ['room', 'square', 'bound_at', 'by']) if (b[k] != null) out[k] = b[k];
    if (out.room == null) { const rooms = this._rooms(out.room_name); if (rooms) out.rooms = rooms; }
    return out;
  }

  /**
   * One reading of one holder. `items`: [{id?, sides?, bound?, glow?}] — the prisms in it (bound:
   * object | null (read unbound) | undefined (not read)). `complete`: the reading is the holder's
   * whole content, so a record placed there and not matched has left. `generation`: the reader's
   * last save time (ids are comparable only within one). `from`: a holder the caller knows these
   * prisms came from (a run that dropped one). A reading older than the holder's last one is skipped.
   */
  observeHolder(holder, items = [], { at = Date.now(), generation = null, complete = true,
                                     source = null, from = null } = {}) {
    const key = holderKey(holder);
    if (!key) throw new Error('observeHolder: a holder needs kind and name/room');
    const last = this.holders[key];
    if (last && Number(last.observed_at) > at) return { applied: false, why: 'older than the last reading of this holder' };
    const fromKey = from ? holderKey(from) : null;
    const obs = items.map((it, i) => ({ i, id: Number.isFinite(Number(it.id)) && Number(it.id) > 0 ? Number(it.id) : null,
      sides: Number.isInteger(it.sides) && it.sides > 0 ? it.sides : null,
      bound: this._normBound(it.bound), glow: it.glow ?? null }));
    const used = new Set();
    const match = new Map();   // obs index -> record
    const take = (o, rec, how) => { match.set(o.i, { rec, how }); used.add(rec.pid); };
    const free = (rec) => !used.has(rec.pid);

    // A. same object
    if (generation != null)
      for (const o of obs) {
        if (o.id == null) continue;
        const rec = this.prisms.find(p => free(p) && p.holder_key === key && p.last_id === o.id &&
                                          p.generation === generation && compatibility(p, o) != null);
        if (rec) take(o, rec, 'same-object');
      }
    // B. same binding
    for (const o of obs) {
      if (match.has(o.i) || !o.bound) continue;
      // Only a record that is free to have come here: missing, on a floor, already here, or with
      // the named source. One still PRESENT in another holder is left alone (a duplicate is made and
      // merged back the moment that holder is read without it — see mergeMissingInto), because
      // taking it would flip-flop two genuinely separate prisms bound to one room.
      const cands = this.prisms.filter(p => free(p) && p.bound_known && p.bound && sameBinding(p.bound, o.bound) &&
                                            (p.sides == null || o.sides == null || p.sides === o.sides) &&
                                            (p.status === 'missing' || p.holder?.kind === 'floor' ||
                                             p.holder_key === key || (fromKey && p.holder_key === fromKey)));
      if (cands.length === 1) take(o, cands[0], 'binding');
    }
    // C. same holder, best fit first
    const pairs = (pool, how) => {
      const ps = [];
      for (const o of obs) if (!match.has(o.i))
        for (const rec of pool) if (free(rec)) { const s = compatibility(rec, o); if (s != null) ps.push({ o, rec, s }); }
      ps.sort((a, b) => b.s - a.s || (b.rec.observed_at ?? 0) - (a.rec.observed_at ?? 0));
      for (const { o, rec } of ps) if (!match.has(o.i) && free(rec)) take(o, rec, how);
    };
    pairs(this.prisms.filter(p => p.holder_key === key && p.status !== 'missing'), 'holder');
    pairs(this.prisms.filter(p => p.holder_key === key && p.status === 'missing'), 'holder');
    // D. moved: from the named source holder first, then missing or floor records with a known side count
    if (fromKey) pairs(this.prisms.filter(p => p.holder_key === fromKey), 'moved-from');
    {
      const pool = this.prisms.filter(p => p.holder_key !== key && (p.status === 'missing' || p.holder?.kind === 'floor'));
      const ps = [];
      for (const o of obs) if (!match.has(o.i) && o.sides != null)
        for (const rec of pool) if (free(rec) && rec.sides != null) {
          const s = compatibility(rec, o); if (s != null) ps.push({ o, rec, s });
        }
      ps.sort((a, b) => b.s - a.s || (b.rec.missing_since ?? b.rec.observed_at ?? 0) - (a.rec.missing_since ?? a.rec.observed_at ?? 0));
      for (const { o, rec } of ps) if (!match.has(o.i) && free(rec)) take(o, rec, 'moved');
    }

    let changed = false;
    const created = [], linked = [], missing = [];
    for (const o of obs) {
      let m = match.get(o.i);
      if (!m) {
        const rec = { pid: `P${this.next++}`, sides: null, bound: null, bound_known: false, first_seen_at: at, history: [] };
        this.prisms.push(rec);
        m = { rec, how: 'new' };
        created.push(rec.pid);
      } else linked.push({ pid: m.rec.pid, how: m.how });
      const rec = m.rec;
      const prevKey = rec.holder_key, prevBound = rec.bound_known ? (rec.bound?.room_name ?? null) : undefined, wasMissing = rec.status === 'missing';
      if (o.sides != null) rec.sides = o.sides;
      if (o.bound !== undefined) { rec.bound = mergeBound(rec.bound, o.bound); rec.bound_known = true; }
      rec.holder = { ...holder };
      rec.holder_key = key;
      rec.status = 'present';
      delete rec.missing_since;
      rec.observed_at = at;
      rec.generation = generation;
      rec.last_id = o.id;
      if (o.glow !== undefined) rec.glow = o.glow;
      if (source) rec.via = source;
      const nowBound = rec.bound_known ? (rec.bound?.room_name ?? null) : undefined;
      if (prevKey !== key || nowBound !== prevBound || wasMissing || m.how === 'new') {
        rec.history = [...(rec.history ?? []), { at, holder: key, event: m.how === 'new' ? 'first seen' : prevKey !== key ? `moved (${m.how})` : nowBound !== prevBound ? 'binding read' : 'seen again',
          ...(nowBound !== undefined ? { bound: nowBound } : {}), ...(source ? { source } : {}) }].slice(-HISTORY_MAX);
        changed = true;
      }
    }
    if (complete)
      for (const rec of this.prisms)
        if (rec.holder_key === key && rec.status !== 'missing' && !used.has(rec.pid) && !created.includes(rec.pid)) {
          rec.status = 'missing'; rec.missing_since = at;
          rec.history = [...(rec.history ?? []), { at, holder: key, event: 'not there any more' }].slice(-HISTORY_MAX);
          missing.push(rec.pid); changed = true;
        }
    // A BOUND record that just went missing, while another record with the same binding and sides
    // is present somewhere, is that same prism seen there before this holder was re-read: merge.
    for (const pid of missing.slice()) {
      const gone = this.byPid(pid);
      if (!gone?.bound) continue;
      const twins = this.prisms.filter(p => p !== gone && p.status !== 'missing' && p.bound && sameBinding(p.bound, gone.bound) &&
                                            (p.sides == null || gone.sides == null || p.sides === gone.sides));
      if (twins.length === 1) { this.mergeMissingInto(gone, twins[0]); missing.splice(missing.indexOf(pid), 1); }
    }
    const prevCount = last?.count;
    this.holders[key] = { holder: { ...holder }, observed_at: at, complete: !!complete, count: obs.length, ...(source ? { source } : {}) };
    if (prevCount !== obs.length) changed = true;
    this.updated_at = at;
    return { applied: true, changed, created, linked, missing };
  }

  /**
   * Cached vault and chest readings (m59-storage.mjs StorageCache) as holder readings. Each is
   * applied only if newer than what this registry last took from that holder, so calling it often
   * is cheap and idempotent. Side counts come from icon_rsc through `icons` (resource -> sides).
   */
  ingestStorage(storage, { icons = DEFAULT_PRISM_ICONS } = {}) {
    const out = { vaults: 0, chests: 0, changed: false };
    const rows = (items) => (items ?? []).filter(i => isPrismName(i.name))
      .flatMap(i => Array.from({ length: Math.max(1, Number(i.amount) || 1) }, () =>
        ({ sides: icons[Number(i.icon_rsc)] ?? null })));
    let vaults = [];
    try { vaults = storage.allVaults(); } catch { vaults = []; }
    for (const v of vaults) {
      const readings = v.by_room && Object.keys(v.by_room).length
        ? Object.entries(v.by_room).map(([room, r]) => ({ room: Number(room), items: r.items, at: r.observed_at }))
        : [{ room: v.room ?? null, items: v.items, at: v.observed_at }];
      for (const r of readings) {
        if (!Number.isFinite(Number(r.at))) continue;
        const holder = { kind: 'vault', character: v.character, room: r.room };
        const last = this.holders[holderKey(holder)];
        if (last && Number(last.observed_at) >= Number(r.at)) continue;
        const items = rows(r.items);
        if (!items.length && !this.prisms.some(p => p.holder_key === holderKey(holder))) continue;
        const res = this.observeHolder(holder, items, { at: Number(r.at), complete: true, source: 'vault reading' });
        if (res.applied) { out.vaults++; out.changed ||= res.changed; }
      }
    }
    let chests = [];
    try { chests = storage.allChests(); } catch { chests = []; }
    for (const ch of chests) {
      if (!Number.isFinite(Number(ch.observed_at)) || ch.room == null) continue;
      const holder = { kind: 'chest', room: Number(ch.room), square: ch.slot };
      const last = this.holders[holderKey(holder)];
      if (last && Number(last.observed_at) >= Number(ch.observed_at)) continue;
      const items = rows(ch.items);
      if (!items.length && !this.prisms.some(p => p.holder_key === holderKey(holder))) continue;
      const res = this.observeHolder(holder, items, { at: Number(ch.observed_at), complete: true, source: 'chest reading' });
      if (res.applied) { out.chests++; out.changed ||= res.changed; }
    }
    return out;
  }

  /** Records for display: bound ones first (by binding), then the rest; missing ones last. */
  list({ includeMissing = true, now = Date.now(), forgetMissingAfterMs = 30 * 24 * 3600 * 1000 } = {}) {
    return this.prisms
      .filter(p => includeMissing ? !(p.status === 'missing' && now - (p.missing_since ?? 0) > forgetMissingAfterMs) : p.status !== 'missing')
      .slice()
      .sort((a, b) => (a.status === 'missing') - (b.status === 'missing')
        || (!!b.bound) - (!!a.bound)
        || String(a.bound?.room_name ?? '').localeCompare(String(b.bound?.room_name ?? ''))
        || String(a.holder_key).localeCompare(String(b.holder_key))
        || (a.sides ?? 99) - (b.sides ?? 99));
  }
}

/** "bound to East Jasper (350) at r40c54", "UNBOUND", or "binding not read". */
export function boundText(p) {
  if (!p?.bound_known) return 'binding not read';
  if (!p.bound) return 'UNBOUND';
  const b = p.bound;
  const room = b.room != null ? ` (${b.room})` : b.rooms ? ` (${b.rooms.join('/')})` : '';
  return `bound to ${b.room_name}${room}${b.square ? ` at ${b.square}` : ''}`;
}

export const sidesText = (p) => (p?.sides ? `${p.sides}-sided` : '?-sided');

// ---------------------------------------------------------------- the file
export function loadRoomsByName(root = REPO) {
  try {
    const rooms = JSON.parse(readFileSync(join(resolve(root), 'substrate', 'm59-map.json'), 'utf8')).rooms ?? {};
    const by = new Map();
    for (const r of Object.values(rooms)) {
      if (!r?.name) continue;
      const k = String(r.name).trim().toLowerCase();
      (by.get(k) ?? by.set(k, []).get(k)).push(Number(r.num));
    }
    return by;
  } catch { return null; }
}

export function loadRegistry(path = registryPath(), opts = {}) {
  let data = null;
  try { if (existsSync(path)) data = JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { throw new Error(`${path} will not parse (${e.message}) — fix or move it; it is never overwritten blind`); }
  return new PrismRegistry(data, opts);
}

export function saveRegistry(reg, path = registryPath()) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(reg.toJSON(), null, 1) + '\n');
  renameSync(tmp, path);
  return path;
}

/**
 * Load, apply, save — in one synchronous step, so two writers in one process never interleave and
 * two processes overwrite each other only inside one read-modify-write. `fn(reg)` returns whether
 * anything changed (truthy saves).
 */
export function updateRegistry(fn, { path = registryPath(), root = REPO } = {}) {
  const reg = loadRegistry(path, { roomsByName: loadRoomsByName(root) });
  const changed = fn(reg);
  if (changed) saveRegistry(reg, path);
  return { reg, changed: !!changed, path };
}
