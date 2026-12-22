// PRACTISE AT THE DESK — and never spend what the next customer is owed.
//
// Operator, 2026-09-25: "a practice-while-running-a-service-desk setup for building spells. It
// keeps enough mana in reserve for 2x casts of its most expensive service."
//
// A service character spends most of its life standing at its post waiting for a ticket. Casting
// is the only way a spell improves, so that idle time is the cheapest practice this fleet has —
// but a desk that drilled itself down to empty mana would answer the next Reveal with a cast the
// server refuses in silence (`cast: true, mana_spent: 0`), which is the one failure a service
// must not have. So the reserve is not a number somebody picks. It is DERIVED from the desk:
//
//     reserve = reserve_casts (2) x the mana of ONE cast of the dearest service this desk
//               both OFFERS and KNOWS
//
// On a Shal'ille desk offering all three that is reveal, 30 mana (reveal.kod), so 60. A desk
// with reveal switched off (`chalice.reveal: false`) falls to forces of light, 12, so 24 — the
// reserve follows the menu rather than a constant that goes stale the day the menu changes.
// "Knows" matters for the same reason: a holder that has not learned reveal cannot serve it, and
// reserving 60 mana for a spell it cannot cast would idle the drill for nothing.
//
// REAGENTS GET THE SAME PROTECTION. The ask was mana, but mana is the half that comes back on its
// own: an emerald spent on `purify` practice is an emerald the next Remove Curse does not have,
// and it does not regenerate at the post. So practice also keeps back `reserve_casts` casts'
// worth of every offered service's reagents, ON TOP OF the holder's Rescue emeralds
// (`rescue_emeralds`, m59-chalice.mjs `reagentFloor`) — summed across services, because two
// services that both spend emeralds each need their own.
//
// THIS FILE IS PURE. It decides and explains; `Autopilot.practiceAtDesk` (m59-autopilot.mjs)
// stands the character up, casts, and reads the mana back. `m59-deskpractice-test.mjs` pins it.

import { minorHealBlockedByKarma } from './m59-spells.mjs';

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// WHAT EACH DESK SERVICE CASTS. `per_service` is how many casts one ticket spends — the keeper
// casts remove curse three times a ticket (`chaliceServeTicket`) and reveal once per item — kept
// for the report; the reserve is counted in CASTS, as asked. `ride` casts nothing: the traveller
// drinks from the cup, so it costs the desk no mana at all and is not in this table.
export const SERVICE_SPELLS = Object.freeze({
  uncurse: Object.freeze({ spell: 'remove curse', per_service: 3 }),
  reveal: Object.freeze({ spell: 'reveal', per_service: 1 }),
  fol: Object.freeze({ spell: 'forces of light', per_service: 1 }),
});

/** The services a desk OFFERS, from its chalice config — the same switches `deskMenu` reads. */
export function offeredServices(chalice) {
  if (!chalice || chalice.enabled === false) return [];
  const out = [];
  if (chalice.uncurse !== false) out.push('uncurse');
  if (chalice.reveal !== false) out.push('reveal');
  if (chalice.fol_room != null || chalice.fol_rooms?.length) out.push('fol');
  return out;
}

// ------------------------------------------------------------------------------ the catalogue
//
// Mana and reagents come from the kod, via `m59-spells.mjs build` -> substrate/m59-spells.json.
// The protocol carries a spell's name and target count and nothing else, so a hand-typed cost
// table here would be a second opinion about the kod that nobody re-checks.

const HERE = dirname(fileURLToPath(import.meta.url));
let _catalogue = null;
export function loadCatalogue(file = process.env.M59_SPELLS || join(HERE, '..', 'substrate', 'm59-spells.json')) {
  if (_catalogue) return _catalogue;
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'));
    _catalogue = new Map((d.spells ?? []).map(s => [String(s.name).toLowerCase(), s]));
  } catch { _catalogue = new Map(); }
  return _catalogue;
}

// THE KOD SPELLS REAGENTS AS CLASS NAMES, THE PACK SPELLS THEM AS ITEM NAMES. `ElderBerry` is
// the elderberry in the pack and `Herbs` is matched by `herb` (reagentOnHand matches by
// substring, the same way the chalice code asks for 'orc tooth' and 'emerald').
// CLASS NAME -> WHAT THE PACK CALLS IT, where the two differ. `Snack` is the edible mushroom
// (snack.kod name_rsc): relay's reagent read as "snack" matched nothing in any pack, ever.
// A CLASS NAME WITH NO INNER CAPITAL HAS NO WORD BREAK TO SPLIT ON: `Yrxlsap` is the pack's "yrxl sap",
// `orctooth` its "orc tooth", `Firesand` its "fire sand". Lew, 2026-12-22: every bramble wall practice was
// declined "short yrxlsap (0 on hand ...)" with 270 yrxl sap in the pack.
const REAGENT_NAMES = { elderberry: 'elderberry', herbs: 'herb', snack: 'edible mushroom',
                        yrxlsap: 'yrxl sap', orctooth: 'orc tooth', firesand: 'fire sand' };
export function reagentName(cls) {
  const flat = String(cls ?? '').toLowerCase().replace(/\s+/g, '');
  if (REAGENT_NAMES[flat]) return REAGENT_NAMES[flat];
  return String(cls ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim();
}

// WHITESPACE AND CASE ARE NOT PART OF A REAGENT'S NAME. The server's spell list spells them run
// together ("1xYrxlsap") and the pack spells them apart ("yrxl sap"), so every comparison between a
// reagent name and a pack name goes through this, on BOTH sides.
export const reagentKey = (name) => String(name ?? '').toLowerCase().replace(/\s+/g, '');

/** A count kept in a `{reagent: n}` map, whatever spacing or case its key was written with. */
export function keptOf(map, item) {
  if (!map) return 0;
  if (map[item] != null) return Number(map[item]) || 0;
  const want = reagentKey(item);
  let n = 0;
  for (const [k, v] of Object.entries(map)) if (reagentKey(k) === want) n += Number(v) || 0;
  return n;
}

// THE CATALOGUE NAMES A SPELL BY ITS SID_ CONSTANT, THE GAME BY ITS RESOURCE. They agree except
// for punctuation: SID_KARAHOLS_CURSE is "karahols curse" here and "Kara'hol's curse" on the
// wire, so practice answered "no cost in the spell catalogue" and never cast it — Bunsen and
// Beaker drilled only cloak for a day with it at the head of their list. Apostrophes either way.
export function catalogueEntry(name, catalogue = loadCatalogue()) {
  const n = String(name ?? '').toLowerCase();
  return catalogue.get(n) ?? catalogue.get(n.replace(/['’]/g, '')) ?? null;
}

/** `{ name, mana, reagents: [[item, n], ...] }` for a spell, or null when the kod has no such spell. */
export function spellCost(name, catalogue = loadCatalogue()) {
  const s = catalogueEntry(name, catalogue);
  if (!s || !Number.isFinite(Number(s.mana))) return null;
  return { name: s.name, mana: Number(s.mana),
           reagents: (s.reagents ?? []).map(r => [reagentName(r.item), Number(r.count) || 1]) };
}

// ------------------------------------------------------------------------------ the config
export const PRACTICE_DEFAULTS = Object.freeze({
  enabled: true,
  // What to drill, tried in order. A string or `{ name, target: 'self' | 'none' }`. Without a
  // target the spell's own target count decides: none takes none, one or more is cast on self.
  spells: Object.freeze([]),
  // THE OPERATOR'S NUMBER. Casts of the dearest offered service kept back in mana (and reagents).
  reserve_casts: 2,
  // WHICH SERVICES THE RESERVE IS FOR. Empty means every service the desk offers. Naming a
  // subset lets a small mana pool practise at all: Loial has 65 max mana, and two reveals (60)
  // would leave five, so on the operator's order (2026-09-25) his reserve covers remove curse
  // and forces of light (2 x 12 = 24) and a reveal may have to wait for mana.
  reserve_services: Object.freeze([]),
  // An absolute mana floor under the derived one — for a character with no desk, or a desk
  // somebody wants to keep deeper than two casts. The larger of the two wins.
  mana_floor: 0,
  // One practice cast per this long. ADVANCEMENT_LIMIT is 10 improvements per random 15-22
  // minute window, spells and skills together (player.kod:66-68), and a spell improves on
  // roughly one cast in six, so casting much faster than this raises nothing and spends
  // reagents for it.
  gap_ms: 20_000,
  // A cast the mana says never happened (the server refused it in silence — a room already lit,
  // a heal on somebody whole) puts THAT spell aside for this long, so the next pass tries the
  // next one instead of re-sending the same refusal every twenty seconds.
  refused_ms: 300_000,
  // Where practice is allowed. Empty means the desk's own rooms: the post, the station, and the
  // keeper's assigned room. A practice caster that has walked off to town does not practise there.
  rooms: Object.freeze([]),
  // Sit for a few seconds after a cast to win the mana back, but only on a held wall — resting in
  // the open is what the keeper's survival rung exists to prevent, and it is not this pass's call.
  rest_seconds: 5,
  // REAGENTS PRACTICE LEAVES ALONE, by pack name: `{ "entroot berry": 10 }`. Operator, 2026-10-09:
  // Bunsen and Beaker drill acid touch and Kara'hol's curse on entroot berries "saving 10 entroot
  // berries for darkness". Honoured by the touch-spell trainer too (Autopilot.touchSpellKeep),
  // because acid touch spends the same berry from the same pack.
  keep: Object.freeze({}),
  // WHERE TO STAND (operator, 2026-10-27: "There's a big area just south of the chalice spawn with no monster spawns
  // that's usually quiet enough for practice" ... "no reason not to add it as a feature"). `{ room, row, col }`: in that room
  // the drill first walks to within 2 squares of the spot, then practises standing still as before. null: where it stands.
  spot: null,
  // BUY THE REAGENTS HERE (operator, 2026-10-29: "train Bless ... using the shillings he has to buy reagents as needed ...
  // a new 'buy reagents in the room you're in while you train' feature ... should be a standard feature"). null: off.
  // An object (or `true` for the defaults): when a listed spell is short of a reagent, the drill buys it from whoever in
  // THE ROOM IT STANDS IN sells it, topping each short reagent up to `casts` casts' worth (on top of what is kept), out of
  // the purse above `keep_shillings`, at most once per `every_ms`. `say`: words said first, for a counter that lists an
  // item only after hearing its name (Frisconar's "vials of solagh", Tepal's "sapphires"). It never walks anywhere.
  buy_here: null,
});

export const BUY_HERE_DEFAULTS = Object.freeze({ casts: 10, keep_shillings: 0, every_ms: 60_000, say: Object.freeze([]) });

/** `buy_here`: null (off), or { casts, keep_shillings, every_ms, say }. Bad values are reported and keep the default. */
export function normalizeBuyHere(v, problems = []) {
  if (v == null || v === false) return null;
  if (v === true) return { ...BUY_HERE_DEFAULTS, say: [] };
  if (typeof v !== 'object' || Array.isArray(v)) { problems.push('buy_here must be true, null or an object'); return null; }
  if (v.enabled === false) return null;
  const out = { ...BUY_HERE_DEFAULTS, say: [] };
  const range = { casts: [1, 200], keep_shillings: [0, 1_000_000], every_ms: [10_000, 3_600_000] };
  for (const [k, x] of Object.entries(v)) {
    if (k === 'enabled') continue;
    if (k === 'say') { out.say = [].concat(x ?? []).map(w => String(w).trim()).filter(Boolean).slice(0, 5); continue; }
    if (!range[k]) { problems.push(`buy_here.${k} is not a buy_here key, not applied`); continue; }
    const n = Number(x);
    if (Number.isFinite(n) && n >= range[k][0] && n <= range[k][1]) out[k] = n;
    else problems.push(`buy_here.${k} must be a number in [${range[k][0]}, ${range[k][1]}]; kept ${BUY_HERE_DEFAULTS[k]}`);
  }
  return out;
}

/** The pack names one catalogue reagent goes by: "mushroom" is "mushroom"/"mushrooms", never "blue mushroom". */
// Compared with whitespace removed on both sides (reagentKey): "Yrxlsap" is "yrxl sap".
export function reagentForms(name) {
  const w = reagentKey(name);
  return new Set([w, `${w}s`, `${w}es`, w.replace(/y$/, 'ies'), w.replace(/tooth$/, 'teeth'), w.replace(/s$/, '')]);
}
export const isReagent = (itemName, reagent) => reagentForms(reagent).has(reagentKey(itemName));

/**
 * WHAT TO BUY HERE, BEFORE ANYTHING IS ASKED OF A COUNTER. Pure.
 * For every listed spell this character knows, below 99, and not set aside: each of its reagents that is SHORT now (on hand
 * less what is kept, under one cast) is topped up to `casts` casts' worth plus what is kept. Counted EXACTLY ("mushroom" is
 * not "blue mushroom"), because a top-up that counts the wrong mushroom never buys the right one.
 * @returns { wants: Map item -> amount, for: Map item -> [spell names] }
 */
export function buyHereWants({ practice, spells = [], exact = () => 0, reserve = { reagents: {} }, refusedUntil = new Map(),
                               now = 0, catalogue = loadCatalogue() } = {}) {
  const wants = new Map(), forSpell = new Map();
  const cfg = practice?.buy_here;
  if (!cfg) return { wants, for: forSpell };
  const byName = new Map(spells.map(s => [String(s.name).toLowerCase(), s]));
  for (const want of practice.spells ?? []) {
    const s = byName.get(want.name);
    if (!s || Number(s.ability) >= 99 || (refusedUntil.get(want.name) ?? 0) > now) continue;
    const cost = spellCost(want.name, catalogue);
    if (!cost?.reagents?.length) continue;
    const kept = item => keptOf(reserve.reagents, item) + keptOf(practice.keep, item);
    for (const [item, n] of cost.reagents) {
      if (exact(item) - kept(item) >= n) continue;
      const amount = cfg.casts * n + kept(item) - exact(item);
      if (amount > (wants.get(item) ?? 0)) wants.set(item, amount);
      forSpell.set(item, [...(forSpell.get(item) ?? []), want.name]);
    }
  }
  return { wants, for: forSpell };
}

/** The `keep` map: pack name -> count, lower-case. Bad entries are reported and dropped. */
export function normalizeKeep(v, problems = []) {
  const out = {};
  if (v == null) return out;
  if (typeof v !== 'object' || Array.isArray(v)) { problems.push('keep must be an object of {reagent: count}'); return out; }
  for (const [k, n] of Object.entries(v)) {
    const item = String(k).trim().toLowerCase();
    const num = Number(n);
    if (!item || !(Number.isInteger(num) && num >= 0 && num <= 1000)) { problems.push(`keep.${k} must be a count 0..1000`); continue; }
    out[item] = num;
  }
  return out;
}

const NUMBERS = { reserve_casts: [0, 20], mana_floor: [0, 1000], gap_ms: [2000, 3_600_000],
                  refused_ms: [10_000, 3_600_000], rest_seconds: [0, 60] };

/**
 * Normalise what DUM (or an operator) pushed. Unknown keys and unusable values are REPORTED,
 * and an unusable value keeps the default rather than unsetting it (docs/m59-policy.md).
 * Returns null when practice is off — `null` and `{enabled: false}` are the same answer.
 */
export function normalizePractice(cfg) {
  if (cfg == null || cfg === false) return null;
  if (typeof cfg !== 'object' || Array.isArray(cfg))
    return { ...PRACTICE_DEFAULTS, enabled: false, problems: ['practice must be an object or null'] };
  if (cfg.enabled === false) return null;
  const out = { ...PRACTICE_DEFAULTS, problems: [] };
  for (const [k, v] of Object.entries(cfg)) {
    if (k === 'enabled' || k === 'problems') continue;
    if (!Object.hasOwn(PRACTICE_DEFAULTS, k)) { out.problems.push(`unrecognised key ${k}, not applied`); continue; }
    if (k === 'spells') {
      const list = [];
      for (const s of [].concat(v ?? [])) {
        const name = String(typeof s === 'string' ? s : s?.name ?? '').trim().toLowerCase();
        if (!name) { out.problems.push('spells has an unnamed entry'); continue; }
        const target = typeof s === 'object' && s?.target != null ? String(s.target).toLowerCase() : null;
        if (target != null && target !== 'self' && target !== 'none' && target !== 'creature' && target !== 'fleetmate') {
          out.problems.push(`spells.${name}.target must be "self", "none", "creature" or "fleetmate"`); continue;
        }
        // A FLEET-MATE TARGET (operator, 2026-09-28: troll hunters train relay on the low-vigor
        // characters waiting in the stage room, toward enchant weapon). Relay MOVES the caster's own
        // vigor to the target at 125% (relay.kod:121-151), so it is cast only while the caster has
        // `min_vigor` to spare; never on self (relay refuses), never on a stranger.
        let fleetExtra = {};
        if (target === 'fleetmate') {
          const mv = s?.min_vigor == null ? 150 : Number(s.min_vigor);
          if (!(mv >= 16 && mv <= 200)) { out.problems.push(`spells.${name}.min_vigor must be 16..200`); continue; }
          fleetExtra = { min_vigor: mv };
        }
        // A CREATURE TARGET NAMES WHICH CREATURES. Dazzle (Dazzle.kod CanPayCosts) wants a Battler
        // that is not the caster and not already dazzled; "any monster in the room" would pick
        // whatever is nearest, which in a mixed room is not what was asked for. So `on` is
        // required, and matched as a substring of the creature's name ("skeleton" matches
        // "skeleton" and not "zombie"; name a full phrase to be stricter).
        let on = null;
        if (target === 'creature') {
          on = [].concat(s?.on ?? []).map(x => String(x).trim().toLowerCase()).filter(Boolean);
          if (!on.length) { out.problems.push(`spells.${name}: target "creature" needs on: [creature names]`); continue; }
        }
        // A FRESH TARGET ONLY (operator, 2026-10-11: "make sure Janice's drills as a Qor caster won't have them
        // accidentally land killing blows on monsters ... picking an unattacked / full health target"). A damaging
        // drill (splash of acid) on a skeleton somebody is already fighting can land the killing blow, and a Qor
        // caster's karma pays for it. The client is never told a monster's health, so "full health" is read as
        // "untouched": no player within `clear_of` squares now or within `retarget_ms`, and not hit by this caster
        // within `retarget_ms`. Creature targets only; refused anywhere else so it cannot look like it does something.
        let freshExtra = {};
        if (typeof s === 'object' && (s?.fresh != null || s?.retarget_ms != null || s?.clear_of != null)) {
          if (target !== 'creature') { out.problems.push(`spells.${name}: fresh/retarget_ms/clear_of apply only to target "creature"`); continue; }
          const retarget_ms = s.retarget_ms == null ? 900_000 : Number(s.retarget_ms);
          const clear_of = s.clear_of == null ? 4 : Number(s.clear_of);
          if (!(retarget_ms >= 60_000 && retarget_ms <= 3_600_000)) { out.problems.push(`spells.${name}.retarget_ms must be 60000..3600000`); continue; }
          if (!(clear_of >= 1 && clear_of <= 15)) { out.problems.push(`spells.${name}.clear_of must be 1..15 squares`); continue; }
          if (s.fresh !== false) freshExtra = { fresh: true, retarget_ms, clear_of };
        }
        // A PRACTICE ROOM THAT IS NOT THE DESK. Operator, 2026-09-25: Loial practises dazzle on
        // the skeletons of Castle Victoria (38) while keeping the chalice at his post (2), which
        // has no monsters. An entry with `room` is practised ONLY in that room, and only by a
        // SESSION: the keeper steps in when nothing at the desk needs it, casts from a proven
        // wall for at most `session_ms`, and steps back. `every_ms` spaces the sessions.
        let extra = {};
        if (typeof s === 'object' && s?.room != null) {
          const room = Number(s.room);
          if (!(Number.isInteger(room) && room > 0)) { out.problems.push(`spells.${name}.room must be a room number`); continue; }
          const within = (v, lo, hi, dflt) => (v == null ? dflt : (Number(v) >= lo && Number(v) <= hi ? Number(v) : null));
          const session_ms = within(s.session_ms, 10_000, 600_000, 60_000);
          const every_ms = within(s.every_ms, 30_000, 3_600_000, 180_000);
          if (session_ms == null) { out.problems.push(`spells.${name}.session_ms must be 10000..600000`); continue; }
          if (every_ms == null) { out.problems.push(`spells.${name}.every_ms must be 30000..3600000`); continue; }
          // WHEN A SESSION STARTS. `interval` spaces them by every_ms. `mana_full` — operator,
          // 2026-09-26: "cast it constantly keeping his mana below max, wait until it's max, cast
          // it again" — starts one the moment mana is full and casts until the next cast would
          // eat the desk's reserve, so no regeneration is ever wasted at the cap.
          const when = s.when == null ? 'interval' : String(s.when).toLowerCase();
          if (when !== 'interval' && when !== 'mana_full') {
            out.problems.push(`spells.${name}.when must be "interval" or "mana_full"`); continue;
          }
          extra = { room, session_ms, every_ms, when };
        }
        list.push({ name, ...(target ? { target } : {}), ...(on ? { on } : {}), ...extra, ...fleetExtra, ...freshExtra });
      }
      out.spells = list;
      continue;
    }
    if (k === 'reserve_services') {
      const list = [].concat(v ?? []).map(x => String(x).trim().toLowerCase());
      const bad = list.filter(x => !Object.hasOwn(SERVICE_SPELLS, x));
      if (bad.length) out.problems.push(`reserve_services: ${bad.join(', ')} not a desk service ` +
        `(${Object.keys(SERVICE_SPELLS).join(', ')})`);
      out.reserve_services = list.filter(x => Object.hasOwn(SERVICE_SPELLS, x));
      continue;
    }
    if (k === 'keep') { out.keep = normalizeKeep(v, out.problems); continue; }
    if (k === 'buy_here') { out.buy_here = normalizeBuyHere(v, out.problems); continue; }
    if (k === 'spot') {
      if (v == null) { out.spot = null; continue; }
      const room = Number(v?.room), row = Number(v?.row), col = Number(v?.col);
      if (![room, row, col].every(n => Number.isInteger(n) && n > 0)) { out.problems.push('spot is { room, row, col }: whole positive numbers'); continue; }
      out.spot = { room, row, col };
      continue;
    }
    if (k === 'rooms') {
      const rooms = [].concat(v ?? []).map(Number).filter(n => Number.isInteger(n) && n > 0);
      if (rooms.length !== [].concat(v ?? []).length) out.problems.push('rooms must be room numbers');
      out.rooms = rooms;
      continue;
    }
    const [lo, hi] = NUMBERS[k];
    const n = Number(v);
    if (Number.isFinite(n) && n >= lo && n <= hi) out[k] = n;
    else out.problems.push(`${k} must be a number in [${lo}, ${hi}]; kept ${PRACTICE_DEFAULTS[k]}`);
  }
  if (!out.spells.length) out.problems.push('no spells to practise');
  return out;
}

// ------------------------------------------------------------------------------ the reserve

/**
 * What practice must leave untouched.
 *
 * @param practice  normalised practice config
 * @param services  the desk's offered services (`offeredServices(chalice)`)
 * @param known     spell names this character can cast, lower-case
 * @param keep      reagents already kept back for other reasons (the Rescue emeralds)
 * @returns { mana, reagents, dearest, why }
 */
export function deskReserve({ practice = PRACTICE_DEFAULTS, services = [], known = [],
                              keep = {}, catalogue = loadCatalogue() } = {}) {
  const knows = new Set(known.map(k => String(k).toLowerCase()));
  const casts = Number(practice.reserve_casts ?? PRACTICE_DEFAULTS.reserve_casts);
  const priced = [];
  const unpriced = [];
  const only = new Set([].concat(practice.reserve_services ?? []));
  for (const kind of services) {
    if (only.size && !only.has(kind)) continue;
    const svc = SERVICE_SPELLS[kind];
    if (!svc || !knows.has(svc.spell)) continue;
    const cost = spellCost(svc.spell, catalogue);
    if (!cost) { unpriced.push(svc.spell); continue; }
    priced.push({ kind, ...cost, per_service: svc.per_service });
  }
  const dearest = priced.reduce((a, b) => (b.mana > (a?.mana ?? -1) ? b : a), null);
  const derived = dearest ? casts * dearest.mana : 0;
  const floor = Number(practice.mana_floor) || 0;
  const mana = Math.max(derived, floor);

  const reagents = { ...Object.fromEntries(Object.entries(keep).map(([k, v]) => [k, Number(v) || 0])) };
  for (const p of priced)
    for (const [item, n] of p.reagents) reagents[item] = (reagents[item] || 0) + casts * n;

  const why = dearest
    ? `${casts} x ${dearest.name} (${dearest.mana} mana), the dearest service this desk offers and knows` +
      (only.size ? ` among ${[...only].join(', ')}` : '') +
      (floor > derived ? `; mana_floor ${floor} is higher and wins` : '')
    : (floor > 0 ? `no service this character can cast; mana_floor ${floor}`
                 : 'no service this character can cast, and no mana_floor: nothing kept back');
  return { mana, reagents, dearest: dearest ? { kind: dearest.kind, spell: dearest.name, mana: dearest.mana } : null,
           services: priced.map(p => p.kind), unpriced, why };
}

// ------------------------------------------------------------------------------ the choice

/**
 * The spell to practise now, or why not. Pure: everything it needs is passed in.
 *
 * @param spells    what the character can cast: `[{ name, targets }]`, names lower-case
 * @param mana      `{ value, max }`
 * @param have      `(item) => count` on hand
 * @param reserve   `deskReserve(...)`
 * @param refusedUntil  Map spell -> epoch ms it is set aside until
 * @returns { cast: { name, target: 'self'|'none', mana }, why } | { cast: null, why, blocked }
 */
export function choosePractice({ practice, spells = [], mana = null, have = () => 0,
                                 reserve, refusedUntil = new Map(), now = 0, vigor = null, karma = null,
                                 cursedWorn = null, catalogue = loadCatalogue() } = {}) {
  if (!practice) return { cast: null, why: 'practice is off', blocked: 'off' };
  if (!(mana && Number.isFinite(mana.value)))
    return { cast: null, why: 'mana is unreadable, so the reserve cannot be honoured', blocked: 'unreadable' };
  // A RESERVE THAT LEAVES NO ROOM FOR ANY LISTED SPELL is not "waiting for mana" — it never
  // fires, however long it waits. Said out loud, with the arithmetic, so it is not read as idle.
  if (Number.isFinite(mana.max) && reserve.mana < mana.max) {
    const known = new Set(spells.map(s => String(s.name).toLowerCase()));
    const costs = practice.spells.filter(w => known.has(w.name) && !minorHealBlockedByKarma(karma, w.name))
      .map(w => spellCost(w.name, catalogue)?.mana).filter(Number.isFinite);
    if (costs.length && Math.min(...costs) > mana.max - reserve.mana)
      return { cast: null, blocked: 'reserve_leaves_no_room',
               why: `max mana ${mana.max} less the ${reserve.mana} reserve (${reserve.why}) leaves ` +
                    `${mana.max - reserve.mana}, and the cheapest listed spell costs ${Math.min(...costs)} — ` +
                    'nothing can ever be practised; lower reserve_casts or narrow reserve_services' };
  }
  if (Number.isFinite(mana.max) && reserve.mana >= mana.max)
    return { cast: null, blocked: 'reserve_exceeds_max',
             why: `the reserve (${reserve.mana}: ${reserve.why}) is not below max mana ${mana.max} — ` +
                  'practice could never spend anything without eating into it' };
  const byName = new Map(spells.map(s => [String(s.name).toLowerCase(), s]));
  const tried = [];
  for (const want of practice.spells) {
    const s = byName.get(want.name);
    if (!s) { tried.push(`${want.name}: not known`); continue; }
    if (minorHealBlockedByKarma(karma, want.name)) { tried.push(`${want.name}: blocked by negative karma`); continue; }
    // A SPELL AT 99 HAS NOTHING LEFT TO LEARN (the cap; m59-farmpractice.mjs MAXED), so a practice cast
    // of it only spends the reagents -- two purple mushrooms a Hold. Operator, 2026-10-19: "have Robin stop
    // practicing it once her skill hits 99%". Skipped only when the ability was actually read; an unread
    // one is practised as before.
    if (Number(s.ability) >= 99) { tried.push(`${want.name}: at ${s.ability}, nothing left to learn`); continue; }
    if ((refusedUntil.get(want.name) ?? 0) > now) { tried.push(`${want.name}: refused recently`); continue; }
    // REMOVE CURSE ON SELF NEEDS A CURSE TO REMOVE. remcurse.kod CanPayCosts refuses a target with nothing cursed worn
    // (RemoveCurse_bad_target), so the drill would only set the spell aside. A trainee wears an Amulet of Shadows for it,
    // and the keeper puts it back on after each cast (policy.rewearCursed; operator, 2026-11-13). `cursedWorn` is how many
    // cursed items are worn now; null (unread) practises as before.
    if (want.name === 'remove curse' && (want.target ?? 'self') === 'self' && cursedWorn != null && !(Number(cursedWorn) > 0)) {
      tried.push(`${want.name}: nothing cursed is worn to practise on`); continue;
    }
    // A FLEET-MATE SPELL SPENDS THE CASTER'S OWN VIGOR (relay): only with min_vigor to spare.
    if (want.target === 'fleetmate' && !(Number(vigor) >= (want.min_vigor ?? 150))) {
      tried.push(`${want.name}: vigor ${vigor ?? '?'} under the ${want.min_vigor ?? 150} it may give from`); continue;
    }
    const cost = spellCost(want.name, catalogue);
    if (!cost) { tried.push(`${want.name}: no cost in the spell catalogue`); continue; }
    if (mana.value - cost.mana < reserve.mana) {
      tried.push(`${want.name}: ${cost.mana} mana would leave ${mana.value - cost.mana}, under the ${reserve.mana} reserve`);
      continue;
    }
    const kept = (item) => keptOf(reserve.reagents, item) + keptOf(practice.keep, item);
    const short = cost.reagents.filter(([item, n]) => have(item) - kept(item) < n);
    if (short.length) {
      tried.push(`${want.name}: short ${short.map(([item, n]) =>
        `${item} (${have(item)} on hand, ${kept(item)} kept, needs ${n})`).join(', ')}`);
      continue;
    }
    const target = want.target ?? ((Number(s.targets) || 0) > 0 ? 'self' : 'none');
    return { cast: { name: want.name, target, mana: cost.mana, ...(want.on ? { on: want.on } : {}),
                     ...(want.min_vigor ? { min_vigor: want.min_vigor } : {}),
                     ...(want.fresh ? { fresh: true, retarget_ms: want.retarget_ms, clear_of: want.clear_of } : {}) },
             why: `practice ${want.name} (${cost.mana} mana, ${mana.value} on hand, ${reserve.mana} kept for the desk)` };
  }
  const manaOnly = tried.length && tried.every(t => /under the \d+ reserve|refused recently|not known/.test(t))
    && tried.some(t => /reserve/.test(t));
  return { cast: null, why: tried.join('; ') || 'nothing to practise', blocked: manaOnly ? 'mana' : 'none' };
}

/**
 * WHICH CREATURE TO PRACTISE A ONE-TARGET SPELL ON, or null. Pure.
 *
 * Nearest first, because the caster never moves to practise — it stands on its wall — and a
 * near target is the one most likely in range. Players are never chosen (practising on a person
 * is an attack on a person), nor corpses ("dead orc"), nor anything not attackable. A creature
 * cast on within `recentlyUntil` is skipped: dazzle refuses a target that is still dazzled
 * (Dazzle.kod, "is already dazzled"), and its effect lasts at most 15 s (bound(iDuration,3,15)).
 *
 * THE ONE SOMEBODY IS FIGHTING COMES FIRST. Operator, 2026-09-26: "casting it targeting the
 * skeletons people are fighting or other skeletons in the room". Quarry claims live inside each
 * keeper process and are not shared, so "being fought" is read off the room itself: a creature
 * with a player (any player — the objects list carries fleet and strangers alike) within
 * `engagedWithin` squares, which is melee reach. Those rank ahead of the rest; distance from us
 * decides within each group.
 *
 * @param objects        room objects: `{ id, name, row, col, attackable, player }`
 * @param on             lower-case name fragments, from the practice entry
 * @param me             `{ row, col }` or null
 * @param recentlyUntil  Map id -> epoch ms that creature is set aside until
 * @param engagedWithin  squares from a player that count as being fought (default 2.5)
 */
export function pickCreatureTarget({ objects = [], on = [], me = null, recentlyUntil = new Map(), now = 0,
                                     engagedWithin = 2.5, fresh = false, clearOf = 4, touchedUntil = new Map() } = {}) {
  const want = on.map(x => String(x).toLowerCase());
  const ok = objects.filter(o => {
    const n = String(o.name ?? '').toLowerCase();
    return n && o.attackable && !o.player && !/^dead\b/.test(n)
      && want.some(w => n.includes(w)) && (recentlyUntil.get(o.id) ?? 0) <= now;
  });
  if (!ok.length) return null;
  const players = objects.filter(o => o.player && o.row != null && o.col != null);
  const dist = (a, b) => Math.hypot((a.row ?? 0) - b.row, (a.col ?? 0) - b.col);
  const d = o => me ? dist(o, me) : 0;
  if (fresh) {
    // UNTOUCHED ONLY, AND THE LEAST LIKELY TO BE TOUCHED: never one a player (the caster included) stands
    // within `clearOf` of, never one remembered as engaged or hit (`touchedUntil`), farthest from any player
    // first. No fresh creature is null -- a skipped cast, never a fallback to an engaged one.
    const near = [...players, ...(me?.row != null ? [me] : [])];
    const gap = o => near.length ? Math.min(...near.map(p => dist(o, p))) : Infinity;
    const clean = ok.filter(o => gap(o) > clearOf && !((touchedUntil.get(o.id) ?? 0) > now));
    if (!clean.length) return null;
    return clean.sort((a, b) => gap(b) - gap(a) || d(a) - d(b))[0];
  }
  const engaged = o => players.some(p => dist(o, p) <= engagedWithin);
  return ok.sort((a, b) => Number(engaged(b)) - Number(engaged(a)) || d(a) - d(b))[0];
}

/** The creatures that count as TOUCHED right now: attackable non-players within `clearOf` of a player or of
 *  `me`. The keeper remembers them for `retarget_ms`, so a skeleton that walked away from a fight is not fresh. */
export function touchedCreatures({ objects = [], me = null, clearOf = 4 } = {}) {
  const near = [...objects.filter(o => o.player && o.row != null && o.col != null), ...(me?.row != null ? [me] : [])];
  const dist = (a, b) => Math.hypot((a.row ?? 0) - b.row, (a.col ?? 0) - b.col);
  return objects.filter(o => o.attackable && !o.player && o.row != null && near.some(p => dist(o, p) <= clearOf))
    .map(o => o.id);
}
