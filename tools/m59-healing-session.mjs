// ONE PLAY-DEAD LOGOFF PER HEALING SESSION, AND A SESSION ENDS AT FULL HEALTH (OR AT THE BODY'S OWN RESUME LINE).
//
// Operator, 2026-10-27: "Once logging back in poisoned from a play-dead logoff the fate is sealed, it should only ever do
// the play-dead log-to-lose-aggro code once per healing session on a single safe spot until healed full, so it should
// [not] ever get stuck in a loop increasing the timer, make sure that's true".
//
// Why a loop was possible: playDead refused a second logoff only while no damage had arrived since the turn at the wall
// (cooperative.mjs, `s.damagedAt > this.turnedAt`), and a poison tick IS damage -- so every tick re-armed another logoff,
// and every logoff adds 3 s to a harmful enchantment (player.kod FreezeAllEnchantments). Fozzie, 2026-10-27: four relogs
// while poisoned, then a troll's one blow at 1 HP.
//
// THE SESSION: opened by the first play-dead logoff (a body under its line, taking a recovery spot), closed when health is
// back to FULL and at least SESSION_MIN_MS has passed since the logoff (a logoff taken at full health is not "healed") --
// or, for a body whose rests end short of full by design, when a rest ended recovered at its resume line (closeIfRecovered).
// Inside one session the logoff fires at most once, whatever the cause; after it the body keeps ONE safe spot until
// healed; a body that comes back OFF a spot flees to the nearest reachable one first (staysPut), and a refused logoff is
// replaced by something that moves it (spentLogoffReplacement). Persisted per character (substrate/.healing/), so a keeper
// handoff cannot hand out a second logoff.
// A later emergency can use cooperation after a separate, verified full recovery, without rearming routine logoffs.
// Pure apart from the small file.
import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HEALING_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'substrate', '.healing');
// Read at call time, so a test can point it at a temp dir after its imports have run.
const healingDir = () => process.env.M59_HEALING_DIR || HEALING_DIR;
// A session older than this is stale (a body that never reached full, a keeper that died): it is closed, not trusted.
export const SESSION_MAX_MS = 2 * 3_600_000;
// AND NOT BEFORE THIS LONG AFTER ITS LAST LOGOFF, however full health reads. Prod 2026-10-27, Robin (t8), room 599: a
// "logging off rather than dying" at 79/79 opened a session that the very next pass closed -- he was at full health --
// then a crowded-spot breakout did the same, then a hit-while-resting: three logoffs in two minutes. A logoff taken at
// full health is still the session's one logoff; "healed to full" has to mean healed AFTER it, and no healing session is
// shorter than this.
export const SESSION_MIN_MS = Number(process.env.M59_HEALING_MIN_MS || 5 * 60_000);
const fileOf = (agent, dir) => join(dir, `${String(agent ?? 'unknown').replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
const recoveredAfterLogoff = (s, now) => s?.logoffs === 1 && s.recovered_at > s.last_logoff_at && s.recovered_at <= now;
const settlesAt = s => Number(s.last_logoff_at ?? s.started_at) + SESSION_MIN_MS;

// A keeper always has a name; a nameless one is a test fake or a body not yet logged in, and gets no session -- one
// shared 'unknown' file would hand every such fake the same spent logoff.
const named = agent => String(agent ?? '').trim() !== '';

export function readSession(agent, { dir = healingDir(), now = Date.now() } = {}) {
  if (!named(agent)) return null;
  try {
    const s = JSON.parse(readFileSync(fileOf(agent, dir), 'utf8'));
    return s && now - Number(s.started_at) < SESSION_MAX_MS ? s : null;
  } catch { return null; }
}
function writeSession(agent, s, dir) {
  try {
    mkdirSync(dir, { recursive: true });
    const p = fileOf(agent, dir), tmp = `${p}.${process.pid}.tmp`;
    if (s == null) { try { unlinkSync(p); } catch {} return; }
    writeFileSync(tmp, JSON.stringify(s) + '\n'); renameSync(tmp, p);
  } catch { /* unwritable: this process still remembers it in memory */ }
}

/** Close the session when health is back to full. Returns the session still open, or null. */
export function closeIfHealed(agent, { hp = null, max = null, dir = healingDir(), now = Date.now() } = {}) {
  const s = readSession(agent, { dir, now });
  if (!s) return null;
  const settled = now >= settlesAt(s);
  if (settled && Number.isFinite(hp) && Number.isFinite(max) && max > 0 && hp >= max) { writeSession(agent, null, dir); return null; }
  return s;
}

// AND AT THE BODY'S OWN RESUME LINE, WHEN THAT IS WHERE ITS RESTS END. Floyd (t16), Ukgoth 599, 2026-12-10: an overmatched
// farmer's rest is over at its resume line (m59-overmatch.mjs; 134-140 of 148 for him), never at full, so closeIfHealed
// could not close his session at all. The one logoff of 00:40 was still "this session" at 00:54 after several whole
// fight/rest cycles, the doomed rung answered "cornered and cannot freeze again yet" at 22 health, and "one logoff per
// healing session" had quietly become "one logoff per life in this room". So a rest that ENDED recovered, with health at
// or above the line the keeper resumes work at, closes the session too -- still not before SESSION_MIN_MS after the
// logoff, which is what keeps Robin's three logoffs in two minutes impossible. The caller passes the line it actually
// resumed at; one under RESUME_LINE_MIN is refused, so a mis-set policy cannot call a third of a health bar "healed".
export const RESUME_LINE_MIN = 0.5;
/** Close the session when a rest ended recovered at `resume` (a fraction). Returns the session still open, or null. */
export function closeIfRecovered(agent, { hp = null, max = null, resume = null, dir = healingDir(), now = Date.now() } = {}) {
  const s = readSession(agent, { dir, now });
  if (!s) return null;
  const line = Number(resume);
  if (now >= settlesAt(s) && Number.isFinite(hp) && Number.isFinite(max) && max > 0 && resume != null &&
      Number.isFinite(line) && line >= RESUME_LINE_MIN && line <= 1 && hp / max >= line) {
    writeSession(agent, null, dir);
    return null;
  }
  return s;
}

const readyHealthSource = (session, client) => session.client === client && session.live &&
  client?.combatReady === true && client.sock?.destroyed !== true;

/** Close on a full native health edge even while the keeper is awaiting another rung. */
export function observeHealingHealth(session, client, { value, max, at = Date.now() }) {
  const agent = session.name;
  if (!readyHealthSource(session, client) || !Number.isSafeInteger(client.selfId) || client.selfId <= 0 || !named(agent)) return;
  const full = Number.isFinite(max) && max > 0 && value === max;
  const prior = session._healingFullHealth;
  const body = client.selfId, life = session.lifeBoundary;
  if (full && prior?.client === client && prior.agent === agent && prior.body === body && prior.life === life && prior.max === max) return;
  if (prior) {
    clearTimeout(prior.timer);
    session._healingFullHealth = null;
  }
  if (!full) return;

  const proof = session._healingFullHealth = { agent, client, body, life, max };
  const check = now => {
    const open = closeIfHealed(agent, { hp: max, max, now });
    const due = open && settlesAt(open);
    if (!(due > now)) return;
    proof.timer = setTimeout(() => {
      if (session._healingFullHealth !== proof) return;
      const health = client.vitals?.()?.health;
      if (session.name === agent && readyHealthSource(session, client) &&
          client.selfId === body && session.lifeBoundary === life && health?.value === max && health.max === max)
        check(Date.now());
      else session._healingFullHealth = null;
    }, Math.max(1, due - Date.now()));
    proof.timer.unref?.();
  };
  check(at);
}

/** Record a real recovery after the logoff, so a later emergency can request fleet assistance. */
export function noteHealingRecovery(agent, { decision, health, safeLogoff = null, dir = healingDir(), now = Date.now() } = {}) {
  const max = health?.max, low = decision?.min_hp;
  if (!Number.isFinite(max) || health.value !== max || decision?.hp?.max !== max ||
      !Number.isFinite(low) || low <= 0 || low >= max ||
      decision.status !== 'recovering' || !Number.isFinite(decision.chosen_at) || decision.chosen_at > now) return false;
  const s = readSession(agent, { dir, now });
  if (s?.logoffs !== 1 || s.recovered_at != null || !Number.isFinite(s.last_logoff_at)) return false;
  if (decision.strategy === 'rest_safe') {
    if (decision.chosen_at <= s.last_logoff_at) return false;
  } else {
    // A safe-wall logoff is chosen before its own logout. Require the caller's
    // current-body reconnect receipt and an actual below-full reading after it.
    const returned = safeLogoff?.returnedHealth;
    if (decision.strategy !== 'logoff_safe' || decision.phase !== 'reconnected_turn_and_heal' ||
        decision.room !== 552 || s.room !== decision.room || decision.damage_taken !== 0 ||
        !(decision.hp.value > 0 && decision.hp.value < max) ||
        typeof decision.epoch !== 'string' || safeLogoff?.epoch !== decision.epoch ||
        safeLogoff.decisionId !== decision.id || safeLogoff.logoffAt !== s.last_logoff_at ||
        decision.chosen_at > s.last_logoff_at || !(safeLogoff.returnedAt > s.last_logoff_at && safeLogoff.returnedAt <= now) ||
        returned?.max !== max || !(returned.value >= low && returned.value < max)) return false;
  }
  s.recovered_at = now;
  writeSession(agent, s, dir);
  return true;
}

/** Routine logoffs keep the five-minute guard. A completed recovery can rearm cooperation only. */
export function mayLogoff(agent, { afterRecovery = false, dir = healingDir(), now = Date.now() } = {}) {
  const s = readSession(agent, { dir, now });
  if (afterRecovery) return recoveredAfterLogoff(s, now);
  return !s || !(s.logoffs >= 1);
}
// PROJECTED DEATH OUTRANKS THE ONE-LOGOFF RULE -- ONCE. The rule exists to stop a logoff LOOP (every poison tick re-armed
// one, and every logoff adds time to a harmful enchantment); it was never meant to forbid the last exit. Waldorf (t4),
// 2026-11-19, Ancient Place: his one logoff spent at 112 health, the poison took him to 9 on the spot, and when the
// shelter stopped holding nothing could log him off again. So a body that is POISONED AND REACHED, with health (or health
// less the poison still to come) at its flee line or one blow from death (m59-poison.mjs poisonExitVerdict), may log off
// a second time in the session -- once. `overrides` counts it; a third logoff is never granted, and the session still
// ends only at full health. The override is recorded with its reason.
export const LOGOFF_OVERRIDES_PER_SESSION = 1;
/** May this body take the projected-death override logoff? Only inside a spent session that has not used it. */
export function mayOverrideLogoff(agent, { dir = healingDir(), now = Date.now() } = {}) {
  const s = readSession(agent, { dir, now });
  return !!s && s.logoffs >= 1 && (s.overrides ?? 0) < LOGOFF_OVERRIDES_PER_SESSION;
}
// AND SO DOES A BODY THAT CANNOT WALK ANYWHERE. Beaker (t6), 2026-11-19 18:12Z, the Barloque sewers (111), 143 max health,
// a karma-strict Qor caster in a room of twenty-five monsters, most of them giant rats he spares: his one logoff spent
// earlier in the session, the nearest safe spot "could not reach -- blocked, every heading refused", the permitted exit
// `object_blocked` three times a pass, the confinement refusing the other one -- and he stood on r35c47 from 104 health to
// 0 over twenty-five seconds, each pass deciding correctly to leave and none of them able to. The logoff is the one move
// that needs no walk at all, and a reconnect hands back the entry grace period, so the crowd that was blocking the walk
// has to notice the body again one at a time. So a body that is WALK-BLOCKED -- a safe-spot approach and a way out both
// failed from this room within WALK_BLOCKED_WINDOW_MS -- below its flee line, off any recovery wall and being reached,
// takes the same once-per-session override the poison exit takes (mayOverrideLogoff); a third logoff is still never
// granted. Pure, so the decision can be pinned without a keeper.
export const WALK_BLOCKED_WINDOW_MS = 30_000;
/**
 * `blocked`: `{ room, spotAt, spotWhy, exitAt, exitWhy }` (the keeper's noteWalkBlocked record). -> `{ grant, why }`.
 */
export function walkBlockedVerdict({ blocked = null, room = null, now = Date.now(), frac = null, fleeAt = null,
                                     onWall = false, reached = false, windowMs = WALK_BLOCKED_WINDOW_MS } = {}) {
  const fresh = at => Number.isFinite(at) && at <= now && now - at < windowMs;
  if (!blocked || room == null || Number(blocked.room) !== Number(room)) return { grant: false, why: 'not walk-blocked in this room' };
  if (!fresh(blocked.spotAt)) return { grant: false, why: 'no failed safe-spot approach here recently' };
  if (!fresh(blocked.exitAt)) return { grant: false, why: 'no failed way out of here recently' };
  if (!(Number.isFinite(frac) && Number.isFinite(fleeAt) && frac < fleeAt)) return { grant: false, why: 'not below the flee line' };
  if (onWall) return { grant: false, why: 'on a recovery wall: rest there' };
  if (!reached) return { grant: false, why: 'nothing is reaching the body' };
  return { grant: true, why: `walk-blocked at ${Math.round(frac * 100)}% (flee line ${Math.round(fleeAt * 100)}%): ` +
    `the safe spot (${blocked.spotWhy ?? 'unreached'}) and the way out (${blocked.exitWhy ?? 'unreached'}) both failed ` +
    'from here, and something is still reaching the body' };
}
/** Record the logoff, opening the session if none is open. `cooperative`: a fleet-mate's distraction logoff.
 *  `override`: the projected-death override (mayOverrideLogoff), with its reason. */
export function noteLogoff(agent, { why = null, room = null, cooperative = false, override = null, dir = healingDir(), now = Date.now() } = {}) {
  if (!named(agent)) return null;
  const prior = readSession(agent, { dir, now });
  const newEpisode = cooperative && recoveredAfterLogoff(prior, now);
  const s = newEpisode || !prior ? { started_at: now, logoffs: 0 } : prior;
  s.logoffs = (s.logoffs ?? 0) + 1; s.last_logoff_at = now; s.why = why; s.room = room;
  if (cooperative) s.cooperative = true;
  if (override && s.logoffs > 1) { s.overrides = (s.overrides ?? 0) + 1; s.override_why = String(override); s.override_at = now; }
  writeSession(agent, s, dir);
  return s;
}
/**
 * Inside a spent session, must the body stay exactly where it is? Only when it is ON a safe spot -- that is the one spot.
 * Operator, 2026-10-27: "if it logs in and it's not in a safe spot it basically should never stay still: the log-off for
 * protection behaviors best conditions is on a safe spot to rest, anything else should flee to the safe spot to try to
 * the nearest reachable heal spot there". So off a spot it flees to the nearest reachable one (never with a second logoff),
 * whatever caused the logoff; a cooperative one is only the commonest case.
 */
export function staysPut(agent, { holding = false, dir = healingDir(), now = Date.now() } = {}) {
  const s = readSession(agent, { dir, now });
  return !!s && s.logoffs >= 1 && !!holding;
}

// A REFUSED LOGOFF MUST LEAVE SOMETHING THAT MOVES THE BODY. Scooter (t21), Ko'catan 2115, prod 2026-10-27 13:10:44Z:
// the session's one logoff was spent at 13:08:12; a failed pull left him at r11c18 with no hold; the refuge search found
// nothing reachable ("nothing in this room is more defensible than open floor") and the survival ladder's replacement
// was `logoff_open`. playDead refused it (correctly: one logoff per session) and installed nothing, because its only
// replacement was `rest_safe` and that needed a hold. The un-executable logoff stayed pending; the dispatcher "handled" it
// every pass for 133 s while 8-9 avar warriors took him from 82/94 to 0, never moving and never swinging.
//
// This answers what the refused logoff becomes, and it never answers a logoff:
//   on its spot                                  -> null: the caller keeps the spot and heals (rest_safe), as before
//   off its spot, a refuge not yet tried         -> nearest_refuge: flee to the nearest reachable spot (staysPut's rule)
//   off its spot, the refuge search failed       -> leave_room: out by a permitted exit (the strategy's fall-back room)
//   ...and the exit was just tried from here     -> finish: end the logoff decision, so the ordinary ladder (fight back,
//                                                   trade in place, leave-to-recover) gets the pass instead of nothing
// `active` is the current survival decision. Only a PENDING logoff decision is replaced -- that is the one a caller has
// already chosen and is waiting to see carried out; anything else is not stranded by the refusal and is left alone.
// `hadHold`: a hold the body is no longer standing on. It used to be pinned with `rest_safe`; now it flees like any
// other body off its spot (unless an approach is already under way).
export const SPENT_EXIT_RETRY_MS = 30_000;
export function spentLogoffReplacement({ active = null, onSpot = false, hadHold = false, exitTriedRecently = false } = {}) {
  if (onSpot) return null;
  const logoffPending = !!active && active.status === 'pending'
    && (active.strategy === 'logoff_open' || active.strategy === 'logoff_safe');
  if (!logoffPending) {
    const approaching = !!active && ['pending', 'approaching'].includes(active.status)
      && ['nearest_refuge', 'route_refuge', 'leave_room'].includes(active.strategy);
    if (!hadHold || approaching) return null;
  }
  // A logoff_open in a pending state only follows a FAILED refuge approach: replacementSurvivalChoice picks it when the
  // previous decision was already logoff_open or had been re-planned at least once (safe-spots.mjs).
  const refugeFailed = logoffPending && active.strategy === 'logoff_open' && (active.replan_count ?? 0) >= 1;
  if (!refugeFailed) return { strategy: 'nearest_refuge', reason_code: 'one_logoff_spent',
    replan_count: Math.max(1, active?.replan_count ?? 0),
    mitigation: 'already logged off once this healing session and not on a safe spot: flee to the nearest reachable one' };
  if (!exitTriedRecently) return { strategy: 'leave_room', reason_code: 'one_logoff_spent_no_refuge',
    replan_count: (active.replan_count ?? 0) + 1,
    mitigation: 'no reachable safe spot here and the session logoff is spent: leave by the nearest permitted exit' };
  return { finish: true, outcome: 'refused',
    reason: 'one logoff per healing session, no reachable safe spot, and the way out was just tried: the ordinary ladder decides' };
}

// A WALL THE ATTACKERS REACH IS NOT THIS SESSION'S SPOT, AND WITH THE LOGOFF SPENT THE BODY LEAVES THE ROOM.
// Floyd (t16), Ukgoth 599, prod 2026-12-10 00:45-00:54Z: the session's one logoff was spent; his hold r65c12 was a wall
// the geometry confirmed (wall_here.attackers 0), and three to five Guardians of Zjiria and trolls stood at r66c11-13 and
// r64c13 hitting him there. Every doomed pass answered `rest_safe` (one_logoff_per_session) and every broken rest "hit
// while resting, staying put", because the one piece of evidence that could give the spot up -- the Ocean's ranged-wall
// check -- reads a damage stamp written only in 552. 148 -> 0 on a "proven" wall in nine minutes, never leaving the room.
// Operator, 2026-12-10 ~19:30Z, asked whether a character should leave the room instead of resting at the wall once the
// one logoff is spent and attackers can still reach that wall: yes.
//   not spent, or not on its spot                               -> null: unchanged (the logoff; spentLogoffReplacement)
//   nothing in melee reach, or no hit on this body lately        -> null: keep the spot and heal (the 2026-10-27 rule)
//   poisoned                                                     -> null: poison shelters in place (poison-exit decides)
//   reached and hit in a crowd (`crowded`), at any health        -> the two rows below: leave_room, or finish if just tried
//   reached and hit, health at or above SPENT_WALL_FIGHT_FRAC    -> finish: the ordinary ladder (fight back) decides
//   reached and hit, and the exit not just tried from here       -> leave_room
//   ...and the exit was just tried from here                     -> finish: the ordinary ladder (fight back) decides
// Never a logoff, in any branch.
//
// THE HIT HAS TO HAVE LANDED ON THE WALL (`heldMs`, how long the body has held it). Zheng He (hk2), Castle Victoria 38,
// prod 2026-12-10 22:49:23Z: he took wall r2c17 (can_reach_you 0) and this verdict gave it up 4 ms later, held_s 0, on a
// hit 370 ms old -- a blow taken WALKING to the wall, which says nothing about the wall. The leave that followed walked
// him into 39 and he died. A hit older than the hold is the walk's, not the wall's; with `heldMs` unknown (no hold
// object: an adopted wall) the old ten-second window stands.
//
// A HEALTHY BODY HIT AT ITS WALL FIGHTS BACK; IT DOES NOT LEAVE THE ROOM (`frac`, health / max, null when unknown).
// Clifford (t15, 149 HP), Ukgoth 599, prod 2026-12-11: his rest line is high, so at ~10:41Z the keeper spent the
// session's one logoff at about 90% ("recovery needed while already at a safe wall"); a minute later a hit at that wall
// answered leave_room (one_logoff_spent_wall_reached) at 134/149 and walked him to room 2. Zoot (t17, 150 HP) left 599
// the same way at 09:59Z at about full. A session closes only at full health (or the resume line), so a farmer back at
// work stays "spent" for up to SESSION_MAX_MS, and any hit at a wall in that time sent a healthy troll farmer out
// through troll country, losing its kills. This rule is for a body LOSING at the wall -- Floyd was at 28/148 and 22/148.
// At or above SPENT_WALL_FIGHT_FRAC the answer is finish, as for a just-tried exit; below it, or unknown, unchanged.
//
// BUT NOT IN A CROWD (`crowded`; 2026-12-11, crowd amendment). The healthy answer defers to "the ordinary ladder (fight
// back)", and the crowd line (travelStopMaxThreats, default 6) is where this keeper stops trusting a fight: the pull is
// refused there (pull.mjs) and, with tradeInPlaceWhenCrowded:false, so is trading blows in place. A 75% body with six-plus
// trolls on it in Ukgoth 599 can lose that 75% in seconds; before the health line such a body left at once, so for crowds
// the line was a regression (peer review of 70470223). Crowded at any health is therefore leave_room exactly as before,
// the just-tried exit still finishing. The caller counts EVERY attackable body (crowded() with forFighting false), not
// only what advances the body: this is a question about walking, and six weak things in a doorway are still six things
// between a body and the road. (No troll advances a 149-HP body, so the fighting count would call seven trolls around
// Clifford no crowd at all.) Unknown is not crowded, as crowded() itself answers on a failed count.
export const SPENT_WALL_HIT_MS = 10_000;
export const SPENT_WALL_FIGHT_FRAC = 0.75;
export function spentWallVerdict({ spent = false, onSpot = false, inReach = 0, hitAgoMs = null, poisoned = false,
                                   exitTriedRecently = false, heldMs = null, frac = null, crowded = false } = {}) {
  if (!spent || !onSpot || poisoned) return null;
  const sinceArrival = !Number.isFinite(heldMs) || (Number.isFinite(hitAgoMs) && hitAgoMs <= heldMs);
  const hitHere = Number.isFinite(hitAgoMs) && hitAgoMs >= 0 && hitAgoMs < SPENT_WALL_HIT_MS && sinceArrival;
  if (!(inReach > 0) || !hitHere) return null;
  if (!crowded && Number.isFinite(frac) && frac >= SPENT_WALL_FIGHT_FRAC) return { finish: true, outcome: 'refused',
    reason: `the wall is reached and the session logoff is spent, but at ${Math.round(frac * 100)}% health (line ` +
      `${Math.round(SPENT_WALL_FIGHT_FRAC * 100)}%) the body is healthy enough to fight back: the ordinary ladder decides` };
  if (exitTriedRecently) return { finish: true, outcome: 'refused',
    reason: 'the wall is reached, the session logoff is spent, and the way out was just tried: the ordinary ladder decides' };
  return { strategy: 'leave_room', reason_code: 'one_logoff_spent_wall_reached', replan_count: 1,
    mitigation: 'already logged off once this healing session and attackers reach this wall: leave by the nearest permitted exit' };
}

// WHICH WAY OUT. The nearest reachable exit into a room the confinement allows -- for a farm strategy that is its own
// fall-back (kocatan-avar-warriors: 2115 -> 2013, the guard tower). A confinement is the operator's and is not waived here
// by default (the leave-to-recover rung in passFleeAndRest refuses the same exits): with no permitted exit the answer is
// null. `edge` is the one exception: a predicate over an out-of-confinement room, true when the probationary survival
// edge pass (m59-survival-edge.mjs) lets a body at critical health out into it. The keeper passes one only below the
// flee line (Autopilot.criticalEdgeExits); then such an exit competes on distance with the permitted ones.
// With `spawnsIn`, a way into a room that spawns nothing comes before a nearer one that does (quietExitsFirst).
export function spentSessionExit(exits = [], { here = null, confine = null, edge = null, spawnsIn = null } = {}) {
  const allowed = Array.isArray(confine) && confine.length ? new Set(confine.map(Number)) : null;
  const passes = to => !allowed || allowed.has(to) || (typeof edge === 'function' && edge(to) === true);
  const usable = (Array.isArray(exits) ? exits : []).filter(e => e && e.to != null && e.reachable !== false
    && Number(e.to) !== Number(here) && Number(e.to) !== 1 && passes(Number(e.to)));
  usable.sort((a, b) => (a.steps_away ?? 999) - (b.steps_away ?? 999));
  return quietExitsFirst(usable, spawnsIn).quiet[0] ?? usable[0] ?? null;
}

// A WAY OUT TO RECOVER IS A WAY INTO A ROOM THAT SPAWNS NOTHING, WHEN THERE IS ONE.
// Zheng He (hk2, 54 HP), Castle Victoria 38, prod 2026-12-10 22:49Z: at 28% with ten undead in 38, the leave-to-recover
// rung had three ways out -- 39 (0.8 steps; battered skeletons and zombies, his own farm station) and the critical edge
// pass's 2 and 40 -- and took the nearest. Six undead stood in 39; he arrived at 4/54 and died there. Room 2 spawns
// nothing (PREFERRED_QUIET_RETREATS says so for 38 and 39), and "recover health outside the monster room" -- the rung's
// own stated purpose -- is a sentence only room 2 could satisfy. So the exits split into those whose destination spawns
// no monster (`spawnsIn(room) === false`) and the rest, each keeping its order. The caller tries the quiet ones first
// and falls back to the rest rather than re-sorting one list: Session.leaveViaAny orders its candidates itself (anchor,
// then distance), so a ranking handed to it is undone. A room `spawnsIn` cannot answer for counts as loud, so a missing
// table never invents a safe room; with no `spawnsIn` everything is loud and nothing changes.
export function quietExitsFirst(exits = [], spawnsIn = null) {
  const quiet = [], loud = [];
  for (const e of Array.isArray(exits) ? exits : []) {
    let spawns = true;
    if (typeof spawnsIn === 'function') { try { spawns = spawnsIn(Number(e?.to)) !== false; } catch { spawns = true; } }
    (spawns ? loud : quiet).push(e);
  }
  return { quiet, loud };
}

// A room's answer from m59-spawns.json (`loadSpawns(SPAWN_FILE)`, built from the KOD): false only when the table was
// read and lists no creature for that room. Unreadable table: null, so quietExitsFirst changes nothing.
export function spawnsInFrom(spawns) {
  const rooms = spawns?.rooms;
  if (!rooms || typeof rooms !== 'object') return null;
  return room => Array.isArray(rooms[String(room)]) && rooms[String(room)].length > 0;
}
