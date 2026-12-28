// AN ERRAND THAT HAS TO LEAVE A FARMER'S CONFINEMENT LIFTS IT, AND PUTS THE EXACT ORDERS BACK.
//
// The guarantee `confineLift` in m59-fleetscript.mjs; this file is its pure half (what may be lifted,
// what is saved, what is pushed, what has to read back) plus the one file a killed run leaves behind.
//
// THE INCIDENT, twice on 2026-12-28. `depot-deposit agents=t10` refused its first walk within a second:
// "the keeper is confined to 563/583/.../113 and refuses every journey to 704" -- Animal's farm strategy
// (touch-zap-fungus) confines him to the fungus rooms, and the depot hall is not one of them. The same
// hour the planned-learning errand (`buy_next_planned_skills` -> fleetscripts/learn-skill.mjs) refused
// Janice's walk to Alzahakar in 37 the same way (cv-skeleton-laps), run_end false. The refusal text told
// the operator what to do -- clear the confinement for the errand and restore it after -- and the operator
// did it by hand for each errand, exactly as the reagent-buy supervisor already did in code: save the
// orders, `autopilot start mode:'survive' farm_strategy:null confine_rooms:[] hunt:[]`, run the errand, put
// the saved orders back. Four fleetscripts (hall-sell-mundane, assassin-join, faction-shield,
// disciple-robes via m59-errand-posture) each carried their own copy. A refusal whose remedy is
// mechanical and always the same is a guarantee nobody compiled.
//
// WHY `confine_rooms: []` ALONE DOES NOTHING. A farm strategy owns its keys: the keeper keeps a pushed
// value UNDER the file's overlay ("a restatement ... goes into the order copy but not over the live
// overlay", m59-keeper-process.mjs), so the effective confinement stays the file's. Unassigning the file
// is what releases it, and the strategy engine gives back the shadowed orders even while movement is
// leased (releaseKey, m59-strategy-engine.mjs). Hence `farm_strategy: null` in the lift and the file's
// name in the restore.
//
// WHAT IS NEVER LIFTED -- a confinement that exists for SAFETY rather than for work:
//   * the no-combat lock (`lockNoCombat`): a lockdown's room is wherever the body stands, decided by the
//     keeper every pass (autopilot/sanctuary.mjs). Lifting it walks a body out of the lockdown;
//   * a POSTURE that is on over this character and owns the confinement (m59-posture.mjs, an active save
//     whose `before` holds confine_rooms, lock_no_combat, assigned_room, mode or farm_strategy): a lockdown applied fleet-wide, and its tend loop
//     would re-push it under the errand anyway;
//   * a movement REGION (`movementRegion`) that does not hold the destination: the rooms a character may be
//     in AT ALL, survival included -- a different key, never touched here, and lifting the confinement
//     would not make the walk legal;
//   * a destination in `bannedDestinations`: an operator ban, same reasoning;
//   * orders that cannot be read well enough to put back (no mode): a lift nobody can undo is not lifted.
// Everything else -- a farm strategy's confinement, a station's `confine_rooms` from routine orders, a bot's
// -- is the character's WORK, and the errand is work that outranks it for its duration.

import { readFileSync, writeFileSync, unlinkSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SUBSTRATE = join(HERE, '..', 'substrate');

/** What the lift pushes: the operator's own hand-written lift, 2026-12-28, verbatim. */
export const LIFT_ORDERS = Object.freeze({ mode: 'survive', confine_rooms: [], hunt: [] });

const unwrap = s => s?.autopilot_status ?? s ?? null;
const none = v => v == null || (Array.isArray(v) && v.length === 0);
const rooms = v => (Array.isArray(v) ? v.map(Number).filter(Number.isFinite) : []);

/** The EFFECTIVE confinement the keeper's travel() enforces, or null when there is none. */
export function confinementOf(status) {
  const c = rooms(unwrap(status)?.policy?.confineRooms);
  return c.length ? c : null;
}

/** Is `to` outside the effective confinement? */
export function confinedAway(status, to) {
  const c = confinementOf(status);
  return !!c && !c.includes(Number(to));
}

/**
 * A posture that is on over `agent` and owns its confinement, or null. Pure over the saves it is handed
 * (`readPostureSaves` reads them); a save with no `units[agent]` is not over this character.
 */
export function postureHolding(saves = [], agent) {
  for (const s of saves) {
    if (!s?.active) continue;
    const u = s.units?.[agent];
    if (!u) continue;
    const before = u.before ?? {};
    const keys = ['confine_rooms', 'lock_no_combat', 'assigned_room', 'mode', 'farm_strategy'].filter(k => Object.hasOwn(before, k));
    if (keys.length) return { name: s.name ?? '?', applied_at: s.applied_at ?? null, keys };
  }
  return null;
}

/**
 * WHY THIS CONFINEMENT MUST STAY, or null when it is the character's work and may be lifted for the errand.
 * Pure: `status` is the broker's `autopilot status`, `saves` the posture saves of this fleet.
 */
export function keepConfinement(status, to, { agent = null, saves = [] } = {}) {
  const st = unwrap(status);
  const pol = st?.policy ?? {};
  to = Number(to);
  if (pol.lockNoCombat === true)
    return 'it is under the no-combat LOCK (lock_no_combat), a lockdown, and a lockdown is not lifted for an errand';
  const posture = postureHolding(saves, agent);
  if (posture)
    return `posture "${posture.name}" is on over it (since ${posture.applied_at ?? '?'}) and owns ` +
           `${posture.keys.join('/')} -- release the posture, not the errand's problem to undo`;
  const region = pol.movementRegion;
  if (region && Array.isArray(region.rooms) && region.rooms.length && !region.rooms.map(Number).includes(to))
    return `its movement region "${region.id ?? '?'}" (the rooms it may be in at all) does not hold ${to}`;
  if (rooms(pol.bannedDestinations).includes(to))
    return `${to} is one of its banned destinations`;
  if (st?.mode == null)
    return 'its orders could not be read well enough to put back (no mode in the status)';
  return null;
}

/**
 * THE ORDERS TO PUT BACK, read from the ORDERS view (never the effective policy: writing a strategy's overlay
 * back as orders is THE LEAK, m59-strategy-engine.mjs). `orders` is `ordersFromStatus(status)`.
 */
export function ordersBefore(status, orders) {
  const st = unwrap(status);
  const o = orders ?? st?.policy ?? {};
  const saved = {
    mode: st?.mode ?? null,
    farm_strategy: typeof o.farmStrategy === 'string' && o.farmStrategy.trim() ? o.farmStrategy.trim() : null,
    confine_rooms: rooms(o.confineRooms),
    hunt: o.hunt == null ? [] : o.hunt,
    assigned_room: o.assignedRoom == null ? null : Number(o.assignedRoom),
  };
  if (typeof o.townTrips === 'boolean') saved.town_trips = o.townTrips;
  return saved;
}

/** The `autopilot start` arguments that lift the confinement. The strategy is unassigned only when there is one. */
export function liftArgs(saved) {
  return { ...LIFT_ORDERS, ...(saved?.farm_strategy ? { farm_strategy: null } : {}) };
}

/**
 * The `autopilot start` arguments that put the saved orders back. `requires_unmet` is accepted because this is
 * the assignment the character already had, not a new decision: if the body no longer meets the file's
 * requirements the keeper's own gate escalates it (desk, then fallback) exactly as it would have without the
 * errand, instead of the character being left in survive mode by a refused restore.
 */
export function restoreArgs(saved) {
  const out = { mode: saved.mode, confine_rooms: saved.confine_rooms ?? [], hunt: saved.hunt ?? [],
                assigned_room: saved.assigned_room ?? null };
  if (saved.farm_strategy) Object.assign(out, { farm_strategy: saved.farm_strategy, accept: ['requires_unmet'] });
  if (typeof saved.town_trips === 'boolean') out.town_trips = saved.town_trips;
  return out;
}

const same = (a, b) => (none(a) && none(b)) || JSON.stringify(a) === JSON.stringify(b);

/** What did not read back after a restore, as [{ key, wanted, got }] -- empty when every saved order is in place. */
export function restoreMisses(saved, status, orders) {
  const now = ordersBefore(status, orders);
  const out = [];
  for (const k of ['mode', 'farm_strategy', 'confine_rooms', 'assigned_room', 'town_trips']) {
    if (!Object.hasOwn(saved, k)) continue;
    const want = k === 'confine_rooms' ? rooms(saved[k]) : saved[k];
    if (!same(want, now[k])) out.push({ key: k, wanted: saved[k], got: now[k] ?? null });
  }
  // `hunt` normalises (one name becomes a string), so it is compared as a set of names.
  const names = v => [].concat(v ?? []).map(String).sort();
  if (!same(names(saved.hunt), names(now.hunt))) out.push({ key: 'hunt', wanted: saved.hunt, got: now.hunt });
  return out;
}

// ------------------------------------------------------------------ the file a killed run leaves

/** Where a run records a lift until it is restored. Gitignored; a running fleet writes it. */
export const liftDir = (fleet, env = process.env) =>
  join(env.M59_CONFINE_LIFT_DIR || join(SUBSTRATE, 'fleetscript-lifts'), String(fleet || 'default'));
const liftPath = (fleet, agent) => join(liftDir(fleet), `${String(agent).replace(/[^a-z0-9_-]+/gi, '_')}.json`);

export function readLift(fleet, agent) {
  try { return JSON.parse(readFileSync(liftPath(fleet, agent), 'utf8')); } catch { return null; }
}
export function writeLift(fleet, agent, row) {
  const f = liftPath(fleet, agent), tmp = `${f}.tmp`;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(tmp, JSON.stringify(row, null, 1));
  renameSync(tmp, f);
}
export function dropLift(fleet, agent) { try { unlinkSync(liftPath(fleet, agent)); } catch {} }

const pidAlive = pid => {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; } catch (e) { return e?.code === 'EPERM'; }
};

/**
 * IS A LIFT FILE AN ORPHAN? Its run is over when its owner process is gone, or when it is THIS process and no
 * run here holds the lift any more (a REPL that runs scripts back to back). An owner that is alive and is not
 * this process is a live run -- the run lock and liveStart would have refused us its body -- and is left alone.
 */
export function liftOrphaned(row, { activeHere = false, alive = pidAlive, self = process.pid } = {}) {
  if (!row) return false;
  if (Number(row.pid) === self) return !activeHere;
  return !alive(row.pid);
}

/** The posture saves of `fleet` (m59-posture.mjs keeps them; M59_POSTURE_SAVES overrides, as it does there). */
export function readPostureSaves(fleet, env = process.env) {
  const dir = env.M59_POSTURE_SAVES || join(SUBSTRATE, 'posture-saves', fleet || 'default');
  let files = [];
  try { files = readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) { try { out.push(JSON.parse(readFileSync(join(dir, f), 'utf8'))); } catch {} }
  return out;
}
