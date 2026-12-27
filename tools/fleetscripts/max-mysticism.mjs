// MAX MYSTICISM: A PRINCESS SOLDIER SHIELD AT "A GREAT WARRIOR", PLUS THE MARION ROSE BOON.
//
//   max-mysticism agents=t2                         everything that is not already true (mode=full)
//   max-mysticism agents=t2 mode=maintain           only what has lapsed: the rose boon, the shield's rank
//   max-mysticism agents=t2 mode=status             report: each stage, what is due and when (a RUN: it takes the
//                                                   keeper lease; the lease-free read is readStatus(), which the
//                                                   background keeper uses: max-mysticism-keeper.mjs --status)
//   max-mysticism agents=t2 goal=supreme home=714   rank to the top band; walk back to 714 afterwards
//   bring-to agents=t20 to=t2 item=rose amount=1    a fleetmate's Rose is brought over FIRST, by the operator:
//                                                   this script never moves (or trades with) another body
//   max-mysticism agents=t2 halls=714,713           which guild halls' chests may be searched for a Rose
//
// Operator's request, 2026-12-26: Pepe joins the Princess, earns her soldier shield, kills enemy soldiers
// for its +5, finds a Rose (his pack, the cached guild chests of his guild and its allies; a fleetmate's
// Rose is named with the bring-to line that fetches it), drops it under the mimosa in Marion with no stranger near enough to take it, and picks the
// SAME rose back up -- and the whole thing composable, so a timer can re-drop the rose and re-rank the
// shield in the background of his reveal training (~/m59-supervisors/max-mysticism-keeper.mjs).
//
// WHAT IT BUYS, read from the kod (Meridian59/kod):
//   * PrincessShield (prinshld.kod UpdateRankPowers) adds to BOTH mysticism and intellect: 0 at rank <= 2,
//     +3 at rank 3-6, +5 at rank >= 7. A new shield is rank 4 ("an average soldier"); rank 7 is the band
//     "a great warrior", three enemy-troop kills on. So goal=great is the default -- supreme buys nothing more.
//   * The Marion rose (marnrm/marion.kod OfferingDroppedOnTree): a Rose landing with new_row 44-46 and
//     new_col 6-8 (TREE_ROW 45, TREE_COL 7, big squares, 1-based -- the game square r45c7) while its owner
//     is a player gives SID_MYSTICISM_BOON, AddBoon #days=1 #amount=5: "You pause to reflect on the fallen,
//     and feel your spirit refreshed despite the sorrow." then "You feel more magically powerful!". If the
//     boon is already on: "You pause to ponder the meaning of life." and NOTHING is added or refreshed.
//     The drop lands at the dropper's own square, so the body must stand inside that 3x3 box.
//   * The boon is an enchantment (boon.kod): days=1 is HOURS_LOGGED_ON_PER_DAY = 2 hourly ticks, i.e. about
//     two to three hours of LOGGED-IN time (timers freeze at logoff), then "You suddenly feel less magically
//     powerful." Death, Purge and Purify remove it. Picking the rose back up does not.
//   * GetMysticism = bound(base + mods, 1, 70), so 40 + 5 + 5 counts in full; spell.kod's soft cap divides the
//     improve chance by 4 once ability > 2 * requisite - 1, so mysticism 50 lifts the Shal'ille cap past 99.
//
// HOW IT IS BUILT: COMPOSED, NOT COPIED. The join and the shield are faction-shield.mjs (faction=princess);
// the rank is max-faction-shield.mjs (goal=great). Their steps are spliced in through `composeTask`, under
// `onlyWhen`, so a stage that the world says is already done (or a mode that excludes it) is skipped as done
// without its steps resolving anything. Each stage re-reads the world first.
//
// THE ROSE IS NEVER LEFT ON THE FLOOR ON PURPOSE. Any player whose square is within 7 (Manhattan) of the
// item can take it (user.kod UserGet: iRow_dist + iCol_dist > 7 is refused) and nothing protects a dropped
// item, so the drop waits (bounded) until no non-fleet player is within that reach plus a margin, the get
// is sent straight after the drop (the tree's answer is read afterwards from a cursor taken before), the
// get-it-back step is `always` and runs whenever a drop was SENT and no successful read has shown the rose
// back, the walk home is skipped while it may still be on the floor, and success is the Rose counted back
// in the pack.
//
// STATE THAT OUTLIVES A RUN goes to substrate/max-mysticism/<agent>.json (gitignored: written by a running
// fleet): when the boon was applied, the mysticism it was measured against, the rank last read, the quest
// trail (a letter still running, a soldier stage and its kill, a "join"/"soldier" met by silence -- written AS
// IT HAPPENS, so a run killed half-way still leaves it; the next run resumes from it, see questLocks) and the
// last status in the status view (what full would do), which is what the background keeper reads.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walk, verify, walkTo, crawlTo, gate, ungate, observe, onlyWhen, knownCharacters, vitalsOf }
  from '../m59-fleetscript.mjs';
import { composeTask } from '../m59-fleetlib.mjs';
import { fleetName } from '../m59-fleetpath.mjs';
import { script as factionShield, proseSince, cursorNow, membership, JOIN_SILENCE, SOLDIER_SILENCE }
  from './faction-shield.mjs';
import { script as maxFactionShield, readShield, meetsGoal, goalKey, goalTitle, killsToMax }
  from './max-faction-shield.mjs';
import { withdrawWithRecovery } from '../m59-hall-access.mjs';
import { StorageCache, GUILD_HALL_ROOMS } from '../m59-storage.mjs';
import { GuildRegistry } from '../m59-guild-registry.mjs';

const lower = s => String(s ?? '').trim().toLowerCase();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- the pure half (tested offline)

/** The mimosa: Marion (200), game square r45c7 (marion.kod TREE_ROW 45, TREE_COL 7). */
export const TREE = Object.freeze({ room: 200, row: 45, col: 7, box: 1 });
/** user.kod UserGet: a floor item is out of reach when iRow_dist + iCol_dist > 7. */
export const PICKUP_REACH = 7;
/** prinshld.kod's bonus steps, by rank: the first rank of each band it changes at. */
export const ROSE_RE = /^roses?$/i;
export const BOON_AMOUNT = 5;
export const MODES = Object.freeze(['full', 'maintain', 'status']);
/** Where Roses come from (no merchant sells one), for a run that found none. */
export const ROSE_SOURCES_HINT =
  'No merchant sells a Rose. Sources in the kod: Living Statue soldiers drop one on a 1-in-101 roll ' +
  '(monster/lvstatue.kod), the Marion crypt 3a treasure table at 1% (monsroom/marcry3a.kod), Ko\'catan forest ' +
  'vent items (kcforest/ka0.kod), the dungeon random find list, and some quest prize lists. Roses are also lute-' +
  'quest cargo, so a fleet rose can be handed away by a quest delivery';

export const isRose = item => [item?.name, item?.identified_as].some(n => n != null && ROSE_RE.test(String(n).trim()));
export const roseCount = (items = []) => items.filter(isRose).reduce((n, i) => n + (Number(i.amount) || 1), 0);

/** Standing inside the box the tree hears a drop from (new_row 44-46, new_col 6-8). */
export const inTreeBox = p => !!p && Number.isFinite(Number(p.row)) && Number.isFinite(Number(p.col)) &&
  Math.abs(Number(p.row) - TREE.row) <= TREE.box && Math.abs(Number(p.col) - TREE.col) <= TREE.box;

/** The squares to try, nearest the tree first (the 3x3 box, centre excluded: the trunk). */
export const TREE_SPOTS = Object.freeze([[44, 7], [46, 7], [45, 8], [45, 6], [44, 8], [46, 6], [44, 6], [46, 8]]
  .map(([row, col]) => Object.freeze({ row, col })));

/** What the mysticism bonus of a PrincessShield is at this rank band (prinshld.kod). */
export function shieldBonus(rank) {
  if (!rank) return 0;
  if (rank.max <= 2) return 0;
  if (rank.min >= 7) return 5;
  return 3;
}

/** The tree's answer to a drop, from the lines heard after it. */
export function readTreeReply(lines = []) {
  const text = lines.map(String).join('\n');
  if (/pause to reflect on the fallen|feel more magically powerful/i.test(text)) return 'granted';
  if (/ponder the meaning of life/i.test(text)) return 'already';
  if (/falls softly on a bed of dried flower petals/i.test(text)) return 'not_a_rose';
  return null;
}
/** The boon wearing off, heard in a line. */
export const boonExpiredLine = (lines = []) => lines.some(l => /suddenly feel less magically powerful/i.test(String(l)));

/**
 * WHO COULD TAKE AN ITEM DROPPED AT `at`. `objects` is a `look`'s object list (each with is_player,
 * is_self, name, row, col); `fleet` a Set (or Map) of lowercased fleet character names and agent ids.
 * A player is a stranger when it is not us and not ours; `near` when its square is within the pickup
 * reach plus `margin` squares (Manhattan, as the kod measures it). An unreadable look is `unknown`, which
 * a caller must treat as unsafe: this check exists to fail closed.
 */
export function strangersNear(objects, { fleet = new Set(), at = TREE, reach = PICKUP_REACH, margin = 3 } = {}) {
  if (!Array.isArray(objects)) return { unknown: true, why: 'the room could not be read', near: [], far: [] };
  if (objects.length && !objects.some(o => typeof o?.is_player === 'boolean'))
    return { unknown: true, why: 'the look carried no is_player flags, so players cannot be told from scenery', near: [], far: [] };
  const ours = n => fleet.has(lower(n));
  const out = { unknown: false, near: [], far: [] };
  for (const o of objects) {
    if (!o?.is_player || o.is_self || ours(o.name)) continue;
    const row = Number(o.row), col = Number(o.col);
    const dist = Number.isFinite(row) && Number.isFinite(col)
      ? Math.abs(row - at.row) + Math.abs(col - at.col) : null;
    const entry = { name: o.name ?? '?', dist, at: dist == null ? null : `r${row}c${col}` };
    // A player whose square is unreadable could be standing on the drop square: near, on purpose.
    (dist == null || dist <= reach + margin ? out.near : out.far).push(entry);
  }
  return out;
}

/** The two REPL lines that bring a fleetmate's Rose over, run by the operator (this script moves only its own body). */
export const bringRoseLine = (donor, me) => `bring-to agents=${donor} to=${me} item=rose amount=1`;

/**
 * WHERE THE ROSE COMES FROM, IN ORDER: our own pack; a cached chest in a hall this character may open (newest
 * reading first). A FLEETMATE'S ROSE IS NEVER TAKEN FROM INSIDE THIS RUN: handing it over drives the donor's body
 * (a trade, or the broker's `supply` walking it across the map), and that body was never declared, locked or
 * checked for another job, an operator override or a DUM claim -- a raw call() inside a verify gets past every
 * guarantee the runner gives the bodies it holds. So a fleet Rose is listed, not usable, with the `bring-to` line
 * that brings it over first (rose_from=<agent> names the one to suggest). Everything found but not usable is listed
 * with why, so a refusal can say where the roses ARE. `override` narrows it: 'pack', '<agent>', 'hall:<room>' / '<room>'.
 */
export function rankRoseSources({ me = null, own = 0, here = null, fleet = [], chests = [], halls = [], override = null } = {}) {
  const ov = override == null || override === '' ? null : lower(override);
  const ovHall = ov && /^(hall:)?\d+$/.test(ov) ? Number(ov.replace('hall:', '')) : null;
  const out = [];
  if (own > 0) out.push({ kind: 'pack', count: own, usable: !ov || ov === 'pack', why: 'already carried' });
  for (const f of fleet) {
    if (!f || f.agent === me || !(f.count > 0)) continue;
    const named = ov === lower(f.agent) || (f.character && ov === lower(f.character));
    const colocated = here != null && Number(f.room) === Number(here);
    const why = (f.piloted ? 'a person is piloting this character; ' : '') +
      `in room ${f.room ?? '?'} -- this script never moves another character: run "${bringRoseLine(f.agent, me ?? '<me>')}" ` +
      'first, then this again';
    out.push({ kind: 'fleet', agent: f.agent, character: f.character ?? null, room: f.room ?? null,
               count: f.count, colocated, named, usable: false, why });
  }
  const allowed = new Set(halls.map(Number));
  const chestRows = chests.filter(c => c && c.count > 0)
    .sort((a, b) => (b.observed_at ?? 0) - (a.observed_at ?? 0));
  for (const c of chestRows) {
    const may = allowed.has(Number(c.hall));
    const named = ovHall != null && ovHall === Number(c.hall);
    const usable = may && (!ov || named);
    out.push({ kind: 'chest', hall: Number(c.hall), square: c.square ?? null, count: c.count,
               observed_at: c.observed_at ?? null, usable,
               why: !may ? `hall ${c.hall} is not one this character's guild (or an ally) holds -- pass halls=${c.hall} if it may`
                    : ov && !named ? 'rose_from names another source' : 'a cached chest reading (it may have been emptied since)' });
  }
  // Not usable, a fleet Rose still sorts the one rose_from named (then a colocated one) first, for the refusal.
  const rank = s => (s.kind === 'pack' ? 0 : s.kind === 'chest' ? 1 : s.named ? 2 : s.colocated ? 3 : 4);
  return out.sort((a, b) => (Number(b.usable) - Number(a.usable)) || (rank(a) - rank(b)));
}

/** "where it looked", in a sentence, for a run that found no usable Rose. */
export function describeRoseSearch(sources = [], { looked = [] } = {}) {
  const parts = [];
  if (looked.length) parts.push(`looked in: ${looked.join('; ')}`);
  const seen = sources.filter(s => !s.usable);
  if (seen.length) parts.push('roses seen but not usable: ' + seen.map(s =>
    s.kind === 'fleet' ? `${s.character ?? s.agent} (${s.agent}) x${s.count} -- ${s.why}`
      : s.kind === 'chest' ? `hall ${s.hall} chest ${s.square ?? ''} x${s.count} -- ${s.why}` : `${s.kind}: ${s.why}`).join('; '));
  else parts.push('no Rose anywhere this script can see');
  return `${parts.join('. ')}. ${ROSE_SOURCES_HINT}`;
}

/**
 * IS THE BOON ON? Measured when possible: the record keeps the mysticism the drop was measured against
 * with the shield's bonus taken out (`base`), so now - bonus(now) - base >= 5 says it is on whatever the
 * shield's rank has done since. When there is no measurement it falls back to the clock: the boon cannot
 * have lapsed before `boonHours` of logged-in time, and wall-clock time is at least that, so before
 * `due_at` it is presumed on, after it presumed off (a drop while it is still on costs a walk and says
 * "ponder", nothing worse). Returns { active: true|false|null, how, due_at }.
 */
export function boonState({ now = Date.now(), record = null, mysticism = null, rank = null, rankKnown = true, boonHours = 2 } = {}) {
  const b = record?.boon ?? null;
  const dueAt = b?.applied_at ? b.applied_at + boonHours * 3600_000 : null;
  // MEASURED ONLY WHEN THE SHIELD'S SHARE IS KNOWN. A shield worn but unread (its rank line, or the pack itself,
  // did not come back) still adds its +3/+5 to the mysticism read, so subtracting 0 for it would read a lapsed
  // boon as on -- and nothing would be re-dropped. `rankKnown` false sends the reading to the clock instead.
  if (rankKnown && b && Number.isFinite(b.base) && mysticism != null && Number.isFinite(Number(mysticism))) {
    const above = Number(mysticism) - shieldBonus(rank) - b.base;
    return { active: above >= BOON_AMOUNT, how: 'measured', above, due_at: dueAt };
  }
  if (dueAt) return { active: now < dueAt, how: 'clock', due_at: dueAt };
  return { active: null, how: 'never applied by this script', due_at: null };
}

/**
 * THE QUEST ENGINE'S CLOCKS, FROM THE RECORD. Both Princess quests leave a trail a second run must respect:
 *   * the join hands a Letter with a 1 h deadline (questengine.kod node 4). While it runs, a fresh "join" is
 *     ignored (the quest is already active), so a re-run must RESUME it (faction-shield join_ask=<recipient>);
 *     once it has run out the quest has failed, and Q_PLAYER_NOTTRIED_RECENTLY refuses another for
 *     piQuestHistoryRecentTime (3600 s of logged-in time -- `lockoutHours`).
 *   * the soldier quest's kill nodes have 3 h each (nodes 212, 213); same rule: resume within it
 *     (faction-shield resume=1|2), locked out for `lockoutHours` after it.
 *   * a "join" or "soldier" said and answered by SILENCE is recorded as tried (`join_tried_at`,
 *     `soldier_tried_at`): silence is what a lockout sounds like, so it locks for `lockoutHours` too.
 * Wall-clock time is at least logged-in time, so a lock computed on the wall clock can only end EARLY (a retry
 * that meets silence and is recorded again) -- never strand a quest that could have been resumed: a resume
 * window closes `marginMin` before its node's deadline.
 * Returns { join: { resume_target, until, why }, soldier: { resume, until, why } } (fields null when not set).
 */
export function questLocks(record = null, now = Date.now(), { lockoutHours = 1, letterHours = 1, nodeHours = 3,
                                                               joinMarginMin = 5, nodeMarginMin = 15 } = {}) {
  const H = 3600_000, L = lockoutHours * H;
  const out = { join: { resume_target: null, until: null, why: null }, soldier: { resume: null, until: null, why: null } };
  const lockFrom = (slot, until, why) => { if (until > now && until > (slot.until ?? 0)) { slot.until = until; slot.why = why; } };
  const j = record?.join;
  if (j?.asked_at && j.target) {
    const end = j.asked_at + letterHours * H;
    if (now < end - joinMarginMin * 60_000) {
      out.join.resume_target = j.target;
      out.join.why = `the letter for ${j.target} was handed at ${new Date(j.asked_at).toISOString()} -- deliver it (1 h node)`;
    } else lockFrom(out.join, end + L, `the letter for ${j.target} ran out at ${new Date(end).toISOString()}`);
  }
  if (record?.join_tried_at) lockFrom(out.join, record.join_tried_at + L,
    `"join" met silence at ${new Date(record.join_tried_at).toISOString()}`);
  const s = record?.soldier;
  if (s?.assigned_at && (s.stage === 1 || s.stage === 2)) {
    const end = s.assigned_at + nodeHours * H;
    if (now < end - nodeMarginMin * 60_000) {
      out.soldier.resume = s.stage;
      out.soldier.why = `soldier stage ${s.stage} (${s.target ?? '?'}) assigned at ${new Date(s.assigned_at).toISOString()}` +
        `${s.killed ? ', killed, not yet reported' : ''} -- resume it (3 h node)`;
    } else lockFrom(out.soldier, end + L, `soldier stage ${s.stage} ran out at ${new Date(end).toISOString()}`);
  }
  if (record?.soldier_tried_at) lockFrom(out.soldier, record.soldier_tried_at + L,
    `"soldier" met silence at ${new Date(record.soldier_tried_at).toISOString()}`);
  return out;
}

/**
 * WHAT A RUN OF faction-shield LEFT BEHIND, as a record patch -- pure, from its run state (the composed steps share
 * `state` with this script). `prev` is the record before; `runStartedAt` keeps a "tried" stamp to the first one of
 * this run; `last` is the return value of the step that has just run (the run records it into state.results only
 * afterwards). Returns null when nothing changed.
 *   * a shield (or a promotion): every quest trail cleared.
 *   * joined: the join trail cleared.
 *   * a letter handed (state.joinAsk, not a resumed one): join = { target, room, asked_at }.
 *   * "join" said and the liege silent (JOIN_SILENCE): join_tried_at -- and ONLY then: a walk refused before the
 *     word was said is not a try, and blocks nothing.
 *   * a soldier stage named (state.stage): soldier = { stage, target, assigned_at, killed }, assigned_at kept while
 *     the stage number stays the same (a resume continues the same node).
 *   * "soldier" said and the liege silent (SOLDIER_SILENCE): soldier_tried_at.
 */
export function questProgress({ prev = null, state = {}, now = Date.now(), runStartedAt = 0, last = null,
                                joinSilence = null, soldierSilence = null } = {}) {
  const p = prev ?? {};
  const patch = {};
  const failedWith = why => why != null && [...Object.values(state.results ?? {}), last]
    .some(r => r && r.ok === false && r.why === why);
  if (state.hasShield || state.promoted) {
    for (const k of ['join', 'join_tried_at', 'soldier', 'soldier_tried_at']) if (p[k] != null) patch[k] = null;
    return Object.keys(patch).length ? patch : null;
  }
  if (state.joined || (state.joinAsk && state.needJoin === false)) {
    if (p.join != null) patch.join = null;
    if (p.join_tried_at != null) patch.join_tried_at = null;
  } else if (state.joinAsk && !state.resumedJoin && lower(p.join?.target) !== lower(state.joinAsk.target)) {
    patch.join = { target: state.joinAsk.target, room: state.joinAsk.room ?? null, asked_at: now };
  } else if (!state.joinAsk && failedWith(joinSilence) && !(p.join_tried_at >= runStartedAt)) {
    patch.join_tried_at = now;
  }
  const st = state.stage;
  if (st?.n === 1 || st?.n === 2) {
    const same = p.soldier?.stage === st.n;
    const next = { stage: st.n, target: st.target ?? p.soldier?.target ?? null,
                   assigned_at: same && p.soldier?.assigned_at ? p.soldier.assigned_at : now, killed: !!st.killed };
    if (!same || p.soldier.killed !== next.killed || p.soldier.target !== next.target) patch.soldier = next;
  } else if (failedWith(soldierSilence) && !(p.soldier_tried_at >= runStartedAt)) {
    patch.soldier_tried_at = now;
  }
  return Object.keys(patch).length ? patch : null;
}

/** INTRIGUING (player.kod PlayerIsIntriguing): PFLAG_PKILL_ENABLE -- set by base max health >= 30 (PKILL_ENABLE_HP)
 *  or a guild -- AND base max health >= 40 (INTRIGUE_ENABLE_HP) or a level-5 spell at the enabling percent. The
 *  in-game SAFETY toggle is a different flag (user.kod UC_SAFETY sets PFLAG_SAFETY 0x4; intrigue reads
 *  PFLAG_PKILL_ENABLE 0x400) and has nothing to do with it. Only the health half is readable on the wire, so a
 *  body under 40 is reported, not presumed: an adept may still qualify. */
export const INTRIGUE_HP = 40;
export const SOLDIER_HP = 75;

/**
 * WHAT IS DUE, from a live reading. `live` = { faction, shield: {rank, in_use}|{unreadable}|null, mysticism,
 * max_health, rose }; returns per stage { due: bool, why } plus `next_due_at` (ms, or null when something is due
 * now). maintain never joins or earns a shield; status reports what full would do.
 * AN UNREADABLE SHIELD DECIDES NOTHING: the rank, the tree (whose measurement needs the shield's share) and the
 * join/shield stages are all `blocked`, so a failed pack read never sends a body to the Princess for a shield it
 * already wears, and never reads a lapsed boon as on.
 */
export function computeDue({ now = Date.now(), mode = 'full', goal = 'great', record = null, live = {},
                             boonHours = 2, recheckMin = 20, lockoutHours = 1 } = {}) {
  const g = goalKey(goal);
  const faction = live.faction ?? 'unknown';
  const unreadable = live.shield?.unreadable === true;
  const shield = unreadable ? null : live.shield ?? null;
  const maxHp = live.max_health == null || !Number.isFinite(Number(live.max_health)) ? null : Number(live.max_health);
  const stages = {};
  const maintain = mode === 'maintain';
  const locks = questLocks(record, now, { lockoutHours });
  const at = t => new Date(t).toISOString();
  if (unreadable) stages.join = { due: false, blocked: true, why: 'the pack (and so the shield) could not be read' };
  else if (shield) stages.join = { due: false, why: 'carries the Princess shield' };
  else if (faction === 'princess') stages.join = { due: false, why: 'already a Princess member' };
  else if (['duke', 'rebel', 'jonas'].includes(faction))
    stages.join = { due: false, blocked: true, why: `in the ${faction} faction -- leaving it is not something this script does` };
  else if (faction === 'neutral') {
    stages.join = maintain ? { due: false, why: 'neutral, but maintain never joins (run mode=full)' }
      : maxHp != null && maxHp < INTRIGUE_HP
        ? { due: false, blocked: true, outcome: 'not_intriguing', why: `maximum health ${maxHp} is under ${INTRIGUE_HP}: not ` +
            '"intriguing" (player.kod PlayerIsIntriguing), so "join" would be ignored -- unless a level-5 spell qualifies' }
      : locks.join.resume_target ? { due: true, resume_target: locks.join.resume_target, why: locks.join.why }
      : locks.join.until ? { due: false, blocked: true, until: locks.join.until, why: `${locks.join.why} -- the quest engine ` +
            `refuses a retry until about ${at(locks.join.until)} (${lockoutHours}h of logged-in time, Q_PLAYER_NOTTRIED_RECENTLY)` }
      : { due: true, why: 'neutral: join the Princess' };
  } else stages.join = { due: false, blocked: true, why: `faction unreadable (${faction})` };

  stages.shield = unreadable ? { due: false, blocked: true, why: 'the shield could not be read' }
    : shield ? { due: false, why: 'carries the Princess shield' }
    : stages.join.blocked ? { due: false, blocked: true, why: 'needs the join first' }
    : maintain ? { due: false, blocked: true, why: 'no Princess shield -- maintain never earns one (run mode=full)' }
    : maxHp != null && maxHp < SOLDIER_HP ? { due: false, blocked: true, why: `maximum health ${maxHp} is under ` +
        `${SOLDIER_HP} (the soldier quest's Q_R2_HAS_HEALTH_LEVEL)` }
    : locks.soldier.resume ? { due: true, resume: locks.soldier.resume, why: locks.soldier.why }
    : locks.soldier.until ? { due: false, blocked: true, until: locks.soldier.until, why: `${locks.soldier.why} -- ` +
        `no new soldier quest until about ${at(locks.soldier.until)}` }
    : { due: true, why: 'earn the Princess soldier shield' };

  if (unreadable) stages.rank = { due: false, blocked: true, why: 'shield unreadable' };
  else if (shield) {
    const rank = shield.rank ?? null;
    if (!rank) stages.rank = { due: false, blocked: true, why: 'the shield\'s rank line could not be read' };
    else if (meetsGoal(rank, g)) stages.rank = { due: false, rank: rank.title, why: `"${rank.title}" meets the goal "${goalTitle(g)}"` };
    else { const k = killsToMax(rank, g);
      stages.rank = { due: true, rank: rank.title, kills: k.min === k.max ? k.min : `${k.min}-${k.max}`,
                      why: `"${rank.title}" is below "${goalTitle(g)}"` }; }
  } else stages.rank = { due: !maintain && stages.shield.due, why: stages.shield.due ? 'after the shield' : 'no shield' };

  const boon = boonState({ now, record, mysticism: live.mysticism, rank: shield?.rank ?? null,
                           rankKnown: !unreadable && (!shield || !!shield.rank), boonHours });
  stages.tree = unreadable ? { due: false, blocked: true, boon, why: 'shield unreadable: the boon cannot be measured' }
    : boon.active === true ? { due: false, boon, why: `the boon is on (${boon.how})` }
    : { due: true, boon, why: boon.active === false ? `the boon is off (${boon.how})` : 'no boon on record' };

  const dueNow = Object.values(stages).some(s => s.due);
  let next = null;
  if (!dueNow) {
    const recheck = now + recheckMin * 60_000;
    // A BOON MEASURED ON, WITH ITS DROP TIME KNOWN, CANNOT LAPSE BEFORE applied_at + boonHours (wall time is at least
    // logged-in time), so nothing is gained by looking sooner. A clock-only boon is looked at when it may lapse.
    const treeNext = boon.how === 'measured' && boon.active && boon.due_at ? Math.max(recheck, boon.due_at)
      : boon.how === 'clock' && boon.due_at ? Math.min(boon.due_at, recheck) : recheck;
    // A lock that ends sooner is worth a look then (full mode may have work at that moment).
    next = Math.min(treeNext, ...[stages.join.until, stages.shield.until].filter(u => Number.isFinite(u) && u > now));
  }
  return { mode, goal: g, due_now: dueNow, stages, next_due_at: next };
}

/** The record's `last_status` for a reading, the one shape the background keeper reads. */
export const statusRecord = (due, at = Date.now()) => ({
  at, mode: due.mode, goal: due.goal, due_now: due.due_now, next_due_at: due.next_due_at,
  stages: Object.fromEntries(Object.entries(due.stages).map(([k, v]) => [k, { due: v.due, why: v.why,
    ...(v.blocked ? { blocked: true } : {}), ...(v.until ? { until: v.until } : {}),
    ...(v.resume ? { resume: v.resume } : {}), ...(v.resume_target ? { resume_target: v.resume_target } : {}) }])),
});

/**
 * WHAT A DROP LEFT, from the pack read straight after the immediate get (null when that read failed) and the tree's
 * answer. `on_floor`: false only on a SUCCESSFUL read showing every rose back; true when the read shows fewer;
 * null when unknown -- and unknown is treated as on the floor by the get-it-back step. `dropped`: true when the tree
 * answered (it answers only a drop), false only when the rose never left (read back in full, no answer, the drop
 * call failed), null otherwise.
 */
export function roseAfterDrop({ before = 1, after = null, reply = null, dropError = false } = {}) {
  const read = after != null && Number.isFinite(Number(after));
  const on_floor = !read ? null : Number(after) < Number(before);
  const dropped = reply ? true : on_floor === true ? true : read && dropError ? false : null;
  return { on_floor, dropped };
}

/** The Manhattan distance from a body to a floor object, null when either square is unreadable. */
export const squaresBetween = (a, b) => {
  const v = [a?.row, a?.col, b?.row, b?.col];
  if (!v.every(x => x != null && Number.isFinite(Number(x)))) return null;   // Number(null) is 0, never a square
  const [r1, c1, r2, c2] = v.map(Number);
  return Math.abs(r1 - r2) + Math.abs(c1 - c2);
};

/** The halls this character may open: its guild's, its allies', plus any the operator listed. */
export function allowedHalls({ guild = null, hallOf = () => null, alliesOf = () => [], extra = [] } = {}) {
  const out = new Set(extra.map(Number).filter(Number.isFinite));
  if (guild) {
    const own = hallOf(guild); if (own != null) out.add(Number(own));
    for (const a of alliesOf(guild) ?? []) { const h = hallOf(a); if (h != null) out.add(Number(h)); }
  }
  return [...out];
}

// ---------------------------------------------------------------- the per-agent record

const RECORD_DIR = () => process.env.M59_MAX_MYSTICISM_DIR ||
  join(fileURLToPath(new URL('../../substrate/max-mysticism', import.meta.url)));
export const recordPath = agent => join(RECORD_DIR(), `${String(agent).replace(/[^\w.-]/g, '_')}.json`);
export function readRecord(agent) {
  try { return JSON.parse(readFileSync(recordPath(agent), 'utf8')); } catch { return null; }
}
export function writeRecord(agent, patch = {}, event = null) {
  const prev = readRecord(agent) ?? { agent };
  const next = { ...prev, ...patch, agent, updated: new Date().toISOString() };
  if (event) next.history = [...(prev.history ?? []), { at: new Date().toISOString(), ...event }].slice(-30);
  try {
    mkdirSync(RECORD_DIR(), { recursive: true });
    const p = recordPath(agent), tmp = `${p}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(next, null, 1));
    renameSync(tmp, p);
  } catch (e) { next.unwritten = e.message; }
  return next;
}

// ---------------------------------------------------------------- the world-facing helpers

const statusOf = (call, agent) => call('status', { agent, brief: true }, 40_000).catch(() => null);
const mysticismOf = st => { const v = Number(st?.attributes?.mysticism?.value); return Number.isFinite(v) ? v : null; };
const packOf = async (call, agent) => {
  let r = await call('inventory', { agent }, 60_000).catch(() => null);
  for (let i = 0; i < 2 && r?.ids_stale === true; i++) { await sleep(2000); r = await call('inventory', { agent }, 60_000).catch(() => null); }
  return Array.isArray(r?.items) ? r : null;
};

/** Membership from the broker's cache, never a profile refresh (a quiet read for status). */
async function cachedMembership(call, agent) {
  const r = await call('faction_status', { agent, refresh: false }, 40_000).catch(() => null);
  return r?.faction && r.faction !== 'unknown' ? { faction: r.faction, soldier: !!r.soldier, via: 'faction_status (cached)' }
    : { faction: 'unknown', soldier: false, via: null };
}

/**
 * Everything the stages decide on, read live and read-only. `quiet` (status reads): no faction-intel line from the
 * shield read and no profile refresh -- nothing but reads. The shield comes back in three states, never two:
 *   null -- the pack was read and holds no Princess shield;
 *   { unreadable: true } -- the pack read failed, so whether a shield is worn is NOT known;
 *   { rank, in_use, title } -- worn (rank null when its line could not be read).
 */
export async function readLive(call, agent, { quiet = false } = {}) {
  const st = await statusOf(call, agent);
  const inv = await packOf(call, agent);
  const m = quiet ? await cachedMembership(call, agent) : await membership(call, agent);
  const shield = await readShield(call, agent, quiet ? { record: false } : {}).catch(e => ({ error: e.message }));
  const unreadable = !!shield?.error || !inv;
  const princessShield = !unreadable && shield?.faction === 'princess' ? shield : null;
  const vit = vitalsOf(st);
  return {
    room: Number(st?.where?.num ?? NaN), mysticism: mysticismOf(st),
    max_health: Number.isFinite(Number(vit?.max)) && vit?.max != null ? Number(vit.max) : null,
    faction: princessShield ? 'princess' : !unreadable && shield?.faction && !shield.none ? shield.faction : m.faction,
    faction_via: princessShield ? 'shield' : m.via,
    shield: unreadable ? { unreadable: true, why: shield?.error ?? 'the pack could not be read' }
      : princessShield ? { rank: shield.rank ?? null, in_use: shield.in_use ?? null, title: shield.rank?.title ?? null } : null,
    other_shield: !unreadable && shield?.faction && shield.faction !== 'princess' ? shield.faction : null,
    rose: inv ? roseCount(inv.items) : null,
    pack_read: !!inv,
  };
}

/**
 * A LEASE-FREE STATUS: the reads of mode=status without a fleetscript run around them -- no busy mark, no keeper
 * lease, no journey cancelled, no job on the board, no faction-intel line, no profile refresh. It writes
 * `last_status` to the record and returns { live, due }. The background keeper calls this every round
 * (~/m59-supervisors/max-mysticism-keeper.mjs), so a check costs reveal training nothing; mode=status (a run,
 * which takes the lease) is for a hand read inside a REPL session.
 */
export async function readStatus(call, agent, { goal = 'great', boonHours = 2, recheckMin = 20, lockoutHours = 1,
                                                now = Date.now() } = {}) {
  const live = await readLive(call, agent, { quiet: true });
  const record = readRecord(agent);
  const due = computeDue({ now, mode: 'status', goal, record, live, boonHours, recheckMin, lockoutHours });
  writeRecord(agent, { last_status: { ...statusRecord(due, now), via: 'readStatus' },
                       ...(live.mysticism != null ? { mysticism: live.mysticism } : {}) });
  return { live, due };
}

function fleetNamesFor(fleet) {
  const names = knownCharacters(fleet);              // lowercased name/agent -> agent
  return { set: new Set(names.keys()), characterOf: agent =>
    [...names.entries()].find(([k, v]) => v === agent && k !== lower(agent))?.[0] ?? null };
}

/** Every fleetmate's Rose count, room and pilot state; read-only, four at a time. */
async function fleetRoses(call, me, fleet) {
  const rows = (await call('fleet', {}, 60_000).catch(() => null))?.fleet ?? [];
  const agents = [...new Set([...knownCharacters(fleet).values()])].filter(a => a !== me);
  const out = [];
  for (let i = 0; i < agents.length; i += 4) {
    await Promise.all(agents.slice(i, i + 4).map(async a => {
      const inv = await call('inventory', { agent: a }, 30_000).catch(() => null);
      const count = Array.isArray(inv?.items) ? roseCount(inv.items) : 0;
      if (!count) return;
      const row = rows.find(r => r.agent === a) ?? {};
      const roseItem = inv.items.find(isRose);
      out.push({ agent: a, character: row.character ?? row.name ?? null, room: row.room_num ?? row.room ?? null,
                 count, piloted: !!row.piloted, held: null, item: roseItem ? { id: roseItem.id, name: roseItem.name } : null,
                 ids_as_of: inv.ids_as_of ?? null });
    }));
  }
  return out;
}

function chestRoses() {
  try {
    return new StorageCache({}).allChests()
      .map(c => ({ hall: c.room, square: `r${c.row}c${c.col}`, count: roseCount(c.items ?? []), observed_at: c.observed_at ?? null }))
      .filter(c => c.count > 0);
  } catch { return []; }
}

function hallsFor(character, extra) {
  try {
    const reg = new GuildRegistry({});
    const g = character ? reg.guildOf(character) : null;
    return { guild: g?.name ?? null, halls: allowedHalls({ guild: g?.name, hallOf: n => reg.hallOf(n),
                                                            alliesOf: n => reg.alliesOf(n), extra }) };
  } catch { return { guild: null, halls: extra.map(Number) }; }
}

// ---------------------------------------------------------------- the errand

const HALL_ROOMS = Object.keys(GUILD_HALL_ROOMS).map(Number);
const SCRIPTS = new Map([['faction-shield', factionShield], ['max-faction-shield', maxFactionShield]]);

export const script = {
  name: 'max-mysticism',
  describe: 'Princess soldier shield ranked to "a great warrior" (+5 mysticism/intellect) plus the Marion rose ' +
            'boon (+5 mysticism): join, shield, rank, find a Rose, drop it under the mimosa and take it back. ' +
            'Every stage reads the world first and skips what is already true; mode=maintain redoes only what ' +
            'lapsed, mode=status only reports.',
  recipe: {
    effect: 'Mysticism +10 over base: the Princess shield reads "a great warrior" or better and the Marion ' +
            'mysticism boon is on; the Rose is back in the pack.',
    run: 'max-mysticism agents=<a> [mode=full|maintain|status] [goal=great|supreme] [home=<room>] ' +
         '[rose_from=<agent|hall:room>] [halls=<rooms>] [minutes=180]',
    needs: ['maximum health 75+ for the soldier quest (Q_R2_HAS_HEALTH_LEVEL); "intriguing" to join -- base maximum ' +
            'health 40+ (or a level-5 spell at the enabling percent). The in-game safety toggle is NOT part of it ' +
            '(PFLAG_SAFETY 0x4 vs PFLAG_PKILL_ENABLE 0x400) and may stay on',
            'neutral, or already a Princess member -- any other faction is refused',
            'a Rose in the pack or in a cached chest of a hall this character may open. A fleetmate\'s Rose is ' +
            'brought over first by the operator (bring-to), never taken from inside this run'],
    cost: {
      money: 'nothing',
      time: 'join + shield: an hour or two; rank: three troop kills from a new shield; the tree: a walk to Marion',
      risk: 'A PRINCESS SOLDIER IS A LEGAL PVP TARGET for Duke and rebel soldier players; a death to one costs four ' +
            'ranks (and the shield at rank 3 or below). Troops are level 70-145. A dropped Rose can be taken by any ' +
            'player within 7 squares, which is why the drop waits for a clear room',
    },
    scales: 'One character at the tree at a time (a gate); one rose each.',
  },

  provenance: {
    pinned: 'a07fcf87',
    verified: '2026-12-26 (offline only)',
    touches: ['tools/fleetscripts/faction-shield.mjs', 'tools/fleetscripts/max-faction-shield.mjs',
              'tools/m59-fleetscript.mjs', 'tools/m59-hall-access.mjs', 'tools/m59-broker.mjs'],
    refuseOnDrift: false,
  },

  params: {
    agents: { type: 'agents', required: true, describe: 'who gets the mysticism' },
    mode: { default: 'full', describe: 'full = every stage not already true; maintain = only the rose boon and the ' +
            'rank when they lapsed (never joins); status = read and report, nothing moves' },
    goal: { default: 'great', describe: 'great = "a great warrior" (rank 7, the +5 band); supreme = "a supreme hero"' },
    home: { type: 'number', describe: 'room to walk back to afterwards (only if the run moved)' },
    minutes: { type: 'number', default: 180, describe: 'troop-farming budget for the rank stage' },
    rose_from: { describe: 'pack | hall:<room> -- force where the Rose comes from; <agent> only names the fleetmate ' +
                 'whose bring-to line a refusal suggests (another body is never moved by this script)' },
    halls: { describe: 'comma list of guild hall rooms whose chests may be searched (default: the guild registry\'s ' +
             'hall for this character\'s guild and its allies)' },
    boon_hours: { type: 'number', default: 2, describe: 'logged-in hours a boon lasts at the least (boon.kod: 2 ticks)' },
    recheck_min: { type: 'number', default: 20, describe: 'status: how soon to look again when nothing is due' },
    lockout_hours: { type: 'number', default: 1, describe: 'retry lockout after a failed join or soldier quest (questengine ' +
                     'piQuestHistoryRecentTime 3600 s of logged-in time; raise it if the server says otherwise)' },
    wait_s: { type: 'number', default: 180, describe: 'how long to wait at the tree for strangers to move off' },
    margin: { type: 'number', default: 3, describe: 'squares added to the 7-square pickup reach for the stranger check' },
    rooms: { describe: 'flag rooms for the shield and rank hunts, overriding their search' },
    minHealth: { type: 'number', default: 0.6, describe: 'health fraction required to set out on a walk' },
  },

  async steps(p) {
    const mode = lower(p.mode || 'full');
    if (!MODES.includes(mode)) throw new Error(`max-mysticism: unknown mode "${p.mode}" -- ${MODES.join(' | ')}`);
    const goal = goalKey(p.goal || 'great');
    const fleet = fleetName();
    const home = p.home == null || p.home === '' ? null : Number(p.home);
    const extraHalls = String(p.halls ?? '').split(',').map(Number).filter(Number.isFinite);
    const opts = { boonHours: Number(p.boon_hours) || 2, recheckMin: Number(p.recheck_min) || 20,
                   lockoutHours: Number(p.lockout_hours) || 1 };
    const mm = st => (st.mm ??= {});
    const due = (st, k) => mm(st).due?.stages?.[k]?.due === true;
    // What the reading means for the background keeper: always the status view (what full would do), whatever this
    // run's mode, so a maintain run never hides a lost shield from it.
    const statusOfLive = (record, live) => statusRecord(computeDue({ mode: 'status', goal, record, live, ...opts }));

    // THE QUEST TRAIL, READ AT COMPILE TIME: a letter still running is resumed (join_ask), a soldier stage still
    // inside its 3 h node is resumed (resume=1|2) -- saying "join" or "soldier" again while a quest is active is
    // answered by silence, so a re-run that did not resume failed every time until the node ran out.
    const runStartedAt = Date.now();
    const locks0 = questLocks(p.agent ? readRecord(p.agent) : null, runStartedAt, { lockoutHours: opts.lockoutHours });

    const hereNow = verify(async ({ agent: me, state }) => {
      const room = Number((await observe(me).catch(() => null))?.room);
      if (Number.isFinite(room)) state.here = room;
      return { ok: true, here: state.here ?? null };
    }, 'could not read where the body is');

    // ------------------------------------------------------------ read the world, decide what is due
    const preflight = verify(async ({ agent: me, call, state }) => {
      const m = mm(state);
      m.agent = me;
      m.mode = mode;
      const live = await readLive(call, me, { quiet: mode === 'status' });
      if (Number.isFinite(live.room)) state.here = live.room;
      m.live = live;
      m.record = readRecord(me);
      m.mysticismStart = live.mysticism;
      m.due = computeDue({ mode, goal, record: m.record, live, ...opts });
      const s = m.due.stages;
      const report = { mode, goal, here: state.here ?? null, mysticism: live.mysticism, max_health: live.max_health,
        faction: live.faction,
        shield: live.shield?.unreadable ? 'UNREADABLE' : live.shield ? live.shield.title ?? 'rank unreadable' : 'none',
        rose_in_pack: live.rose,
        due: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.due ? `DUE: ${v.why}` : v.why])),
        next_due_at: m.due.next_due_at ? new Date(m.due.next_due_at).toISOString() : null };
      writeRecord(me, { faction: live.faction, mysticism: live.mysticism,
        rank: live.shield?.rank ? { ...live.shield.rank, checked_at: Date.now() } : m.record?.rank ?? null,
        last_status: { ...statusOfLive(m.record, live), via: `preflight (${mode})` },
        // A shield READ in the pack ends every quest trail (a leftover would only ever be skipped, but it is not true).
        ...(live.shield && !live.shield.unreadable ? { join: null, join_tried_at: null, soldier: null, soldier_tried_at: null } : {}) });
      if (live.other_shield)
        return { ok: false, outcome: 'other_faction', ...report, why: `carries the ${live.other_shield} soldier shield -- ` +
                 'a Princess shield needs that faction left first, which this script does not do' };
      if (mode === 'status') return { ok: true, outcome: m.due.due_now ? 'due' : 'nothing_due', ...report };
      // ANOTHER FACTION IS A REFUSAL; a join lockout, a body that is not intriguing or an unreadable faction only
      // skips the join and the shield -- the rose does not depend on them.
      if (['duke', 'rebel', 'jonas'].includes(live.faction) && !live.shield)
        return { ok: false, outcome: 'other_faction', ...report, why: s.join.why };
      return { ok: true, ...(s.join.outcome ? { outcome: s.join.outcome } : {}), ...report };
    }, 'preflight: the world');

    if (mode === 'status') return [preflight];

    // ------------------------------------------------------------ 1+2: join and shield (faction-shield)
    // EVERY verify of the composed quest reports what it left to the record AS IT HAPPENS (questProgress), so a run
    // that dies or is killed half-way still leaves the trail the next run resumes from.
    const noteQuest = (me, state, last) => {
      const patch = questProgress({ prev: readRecord(me), state, now: Date.now(), runStartedAt, last,
                                    joinSilence: JOIN_SILENCE, soldierSilence: SOLDIER_SILENCE });
      if (patch) writeRecord(me, patch, { event: 'quest', ...Object.fromEntries(Object.entries(patch)
        .map(([k, v]) => [k, v && typeof v === 'object' ? (v.stage ?? v.target ?? true) : v])) });
      return patch;
    };
    const tracked = steps => steps.map(s => (s.do === 'verify' && typeof s.fn === 'function'
      ? { ...s, fn: async ctx => { const r = await s.fn(ctx); try { noteQuest(ctx.agent, ctx.state, r); } catch { /* the run goes on */ } return r; } }
      : s));
    const questParams = { faction: 'princess', ...(p.rooms ? { rooms: String(p.rooms) } : {}),
      ...(locks0.soldier.resume ? { resume: locks0.soldier.resume } : {}),
      ...(locks0.join.resume_target ? { join_ask: locks0.join.resume_target } : {}) };
    const shieldStage = mode === 'full'
      ? onlyWhen(st => due(st, 'join') || due(st, 'shield'), tracked(await composeTask('faction-shield', questParams, p,
          { scripts: SCRIPTS, what: 'stage join+shield (faction-shield)' })))
      : [];
    const afterShield = { ...verify(async ({ agent: me, call, state }) => {
      const m = mm(state);
      if (!(due(state, 'join') || due(state, 'shield'))) return { ok: true, skipped: true };
      noteQuest(me, state, null);
      const s = await readShield(call, me).catch(e => ({ error: e.message }));
      if (s?.faction === 'princess') {
        m.due.stages.rank = s.rank && !meetsGoal(s.rank, goal) ? { due: true, why: `new shield "${s.rank.title}"` }
          : { due: false, why: s.rank ? `"${s.rank.title}"` : 'rank unreadable' };
        writeRecord(me, { faction: 'princess', join: null, join_tried_at: null, soldier: null, soldier_tried_at: null },
                    { event: 'shield', rank: s.rank?.title ?? null });
        return { ok: true, shield: s.rank?.title ?? 'rank unreadable' };
      }
      // No shield: the rank stage has nothing to rank (max-faction-shield would refuse and unwind the plan).
      m.due.stages.rank = { due: false, why: s?.error ? 'shield unreadable after the quest' : 'no shield after the quest' };
      const rec = readRecord(me) ?? {};
      return { ok: true, warning: s?.error ? `the shield could not be read after the stage: ${s.error}` : 'no Princess shield after the stage',
               quest: { join: rec.join ?? null, join_tried_at: rec.join_tried_at ?? null,
                        soldier: rec.soldier ?? null, soldier_tried_at: rec.soldier_tried_at ?? null },
               resumes: questParams.resume || questParams.join_ask ? { resume: questParams.resume ?? null, join_ask: questParams.join_ask ?? null } : null };
    }, 'could not read the shield after the quest'), always: true };

    // ------------------------------------------------------------ 3: rank (max-faction-shield)
    const rankStage = onlyWhen(st => due(st, 'rank'), await composeTask('max-faction-shield',
      { goal, minutes: Number(p.minutes) || 180, ...(p.rooms ? { rooms: String(p.rooms) } : {}) }, p,
      { scripts: SCRIPTS, what: 'stage rank (max-faction-shield)' }));
    const afterRank = { ...verify(async ({ agent: me, call, state }) => {
      if (!due(state, 'rank')) return { ok: true, skipped: true };
      const s = await readShield(call, me).catch(() => ({}));
      if (s?.rank) writeRecord(me, { rank: { ...s.rank, checked_at: Date.now() } }, { event: 'rank', rank: s.rank.title });
      return { ok: true, rank: s?.rank?.title ?? 'unreadable', at_goal: meetsGoal(s?.rank, goal) };
    }, 'could not read the rank'), always: true };

    // ------------------------------------------------------------ 4: find a Rose
    const treeDue = st => due(st, 'tree');
    const rv = (fn, why) => verify(async ctx => {
      const r = await fn(ctx);
      if (r === false || r?.ok === false) mm(ctx.state).roseFailed = true;
      return r;
    }, why);
    const findRose = rv(async ({ agent: me, call, state }) => {
      const m = mm(state);
      const inv = await packOf(call, me);
      if (!inv) return { ok: false, why: 'could not read the pack' };
      const own = roseCount(inv.items);
      const looked = ['own pack'];
      let sources = rankRoseSources({ me, own, here: state.here, override: p.rose_from });
      if (!sources.some(s => s.usable)) {
        const names = fleetNamesFor(fleet);
        const { guild, halls } = hallsFor(names.characterOf(me), extraHalls);
        const chests = chestRoses();
        looked.push(`cached chests (${guild ? `guild ${guild}` : 'guild unknown'}; may open ${halls.length ? halls.join(', ') : 'none'})`);
        sources = rankRoseSources({ me, own, here: state.here, chests, halls, override: p.rose_from });
        if (!sources.some(s => s.usable)) {
          // Read-only: where the fleet's roses are, for the refusal. Nobody else is moved.
          const fl = await fleetRoses(call, me, fleet);
          looked.push(`${[...new Set(knownCharacters(fleet).values())].length - 1} fleet packs`);
          m.fleetRoses = fl;
          sources = rankRoseSources({ me, own, here: state.here, fleet: fl, chests, halls, override: p.rose_from });
        }
      }
      m.sources = sources;
      m.rose = sources.find(s => s.usable) ?? null;
      if (!m.rose) {
        const donor = sources.find(s => s.kind === 'fleet') ?? null;
        return { ok: false, outcome: donor ? 'rose_in_fleet' : 'no_rose', looked, sources,
                 ...(donor ? { bring: bringRoseLine(donor.agent, me) } : {}), why: describeRoseSearch(sources, { looked }) };
      }
      return { ok: true, from: m.rose.kind, ...(m.rose.hall ? { hall: m.rose.hall } : {}), looked };
    }, 'no Rose to drop');
    const fromChest = st => (treeDue(st) && mm(st).rose?.kind === 'chest' ? mm(st).rose.hall : null);
    const fetchRose = [
      findRose,
      { ...walk(st => fromChest(st) ?? st.here, { candidates: HALL_ROOMS }), when: st => fromChest(st) != null },
      rv(async ({ agent: me, call, state }) => {
        const m = mm(state);
        if (m.rose.kind === 'pack') return { ok: true, carried: true };
        const beforeInv = await packOf(call, me);
        if (!beforeInv) return { ok: false, why: 'could not read the pack before the draw' };
        const before = roseCount(beforeInv.items);
        const r = await withdrawWithRecovery(call, me, [{ item: 'rose', amount: 1 }]).catch(e => ({ ok: false, why: e.message }));
        const afterInv = await packOf(call, me);
        if (afterInv && roseCount(afterInv.items) > before) {
          writeRecord(me, {}, { event: 'rose', from: 'chest', hall: m.rose.hall });
          return { ok: true, from: 'chest', hall: m.rose.hall, roses: roseCount(afterInv.items) };
        }
        return { ok: false, why: `the Rose did not arrive from hall ${m.rose.hall}` +
                 (afterInv ? '' : ' (the pack could not be read back)') + (r?.why ? `: ${r.why}` : '') };
      }, 'the Rose did not arrive'),
    ];

    // ------------------------------------------------------------ 5: the tree
    const TREE_GATE = 'marion-mimosa';
    const tree = [
      walk(TREE.room),
      hereNow,
      { ...walkTo(TREE.col, TREE.row, { within: TREE.box, room: TREE.room, deadlineMs: 120_000, stallMs: 25_000 }), optional: true },
      crawlTo(TREE.col, TREE.row, { within: TREE.box, room: TREE.room, optional: true, maxSteps: 40, deadlineMs: 150_000 }),
      // THE BOX, READ BACK; and the box's other squares, one at a time, when walk_to settled a square short.
      rv(async ({ agent: me, call }) => {
        const pos = async () => (await call('look', { agent: me }, 30_000).catch(() => null));
        let view = await pos();
        if (Number(view?.room?.num) !== TREE.room) return { ok: false, why: `not in Marion (room ${view?.room?.num ?? '?'})` };
        for (const spot of TREE_SPOTS) {
          if (inTreeBox(view?.you)) break;
          await call('walk_to', { agent: me, col: spot.col, row: spot.row, arrive_within: 0 }, 90_000).catch(() => null);
          view = await pos();
        }
        if (!inTreeBox(view?.you))
          return { ok: false, why: `could not stand within one square of the mimosa (r${TREE.row}c${TREE.col}); ` +
                   `standing at r${view?.you?.row ?? '?'}c${view?.you?.col ?? '?'}` };
        return { ok: true, at: `r${view.you.row}c${view.you.col}` };
      }, 'not beside the mimosa'),
      gate(TREE_GATE, { timeoutMs: 10 * 60_000 }),
      // NOBODY WHO COULD TAKE IT. Bounded: waits for strangers to move off, refuses if they stay.
      rv(async ({ agent: me, call, state }) => {
        if (!state.gates?.has(TREE_GATE)) return { ok: false, why: 'did not get a turn at the tree (gate)' };
        const names = fleetNamesFor(fleet).set;
        const until = Date.now() + (Number(p.wait_s) || 180) * 1000;
        let v;
        for (;;) {
          const view = await call('look', { agent: me }, 30_000).catch(() => null);
          const at = view?.you ? { row: Number(view.you.row), col: Number(view.you.col) } : TREE;
          v = strangersNear(view?.objects ?? null, { fleet: names, at, margin: Number(p.margin) || 3 });
          if (!v.unknown && !v.near.length) break;
          if (Date.now() >= until) break;
          await sleep(10_000);
        }
        mm(state).strangers = v;
        if (v.unknown) return { ok: false, outcome: 'room_unreadable', why: `refusing to drop the Rose: ${v.why}` };
        if (v.near.length)
          return { ok: false, outcome: 'stranger_near', near: v.near, why: `refusing to drop the Rose: ` +
                   v.near.map(s => `${s.name} at ${s.at ?? '?'} (${s.dist ?? '?'} squares)`).join(', ') +
                   ` stayed within reach for ${Number(p.wait_s) || 180}s` };
        return { ok: true, clear: true, far: v.far.map(s => s.name) };
      }, 'a stranger could take the Rose'),
      // THE DROP, AND THE GET AT ONCE. The rose is ON THE FLOOR from the moment the drop is sent -- `m.dropped` is set
      // before the call, so a timed-out call, a failed read or anything else afterwards still sends the get-it-back
      // step to the floor. The get follows the drop with nothing in between: the tree hears the drop as the item
      // lands (marion.kod NewHold), so nothing is gained by leaving it there, and every second on the floor is a
      // second a passing player covers (a stranger check of reach + margin is a snapshot, not a fence). The tree's
      // answer is read AFTERWARDS from the cursor taken before the drop, so it is not missed. Only a SUCCESSFUL pack
      // read showing every rose back proves the floor is clear (roseAfterDrop).
      rv(async ({ agent: me, call, state }) => {
        const m = mm(state);
        const inv = await packOf(call, me);
        const rose = inv?.items?.find(isRose);
        if (!rose?.id) return { ok: false, why: 'no Rose in the pack to drop' };
        m.before = mysticismOf(await statusOf(call, me));
        m.cursor = await cursorNow(call, me);
        m.rosesBefore = roseCount(inv.items);
        m.dropped = { id: rose.id, at: Date.now() };
        const r = await call('act', { agent: me, verb: 'drop', target: rose.id,
                                      ...(Number(rose.amount) > 1 ? { amount: 1 } : {}) }, 30_000)
          .catch(e => ({ error: e.message }));
        // An object keeps its id from pack to floor; a split stack's dropped part does not -- the next step finds that one.
        await call('act', { agent: me, verb: 'get', target: rose.id }, 30_000).catch(() => null);
        const heard = await proseSince(call, me, m.cursor, 4000);
        m.heard = heard.lines;
        m.verdict = readTreeReply(heard.lines);
        const after = await packOf(call, me);
        const v = roseAfterDrop({ before: m.rosesBefore, after: after ? roseCount(after.items) : null,
                                  reply: m.verdict, dropError: !!r?.error });
        if (v.on_floor === false) m.regrabbed = true;
        if (v.dropped === false) return { ok: false, why: `the drop did not happen${r?.error ? `: ${r.error}` : ''}` };
        return { ok: true, dropped: rose.id, reply: m.verdict ?? 'nothing recognised',
                 rose: v.on_floor === false ? 'back in the pack' : v.on_floor ? 'still on the floor' : 'pack unread' };
      }, 'the drop'),
      // THE SAME ROSE BACK, ON EVERY PATH THAT MAY HAVE DROPPED IT: whenever a drop was sent and no successful read has
      // shown it back. Not grabFromFloor (m59-inventory.mjs): its success is "a rose is in the pack", which a body
      // carrying two reads as done with one still on the floor; this counts against the count before the drop.
      { ...verify(async ({ agent: me, call, state }) => {
          const m = mm(state);
          if (!m.dropped) return { ok: true, skipped: 'nothing was dropped' };
          if (m.regrabbed) return { ok: true, skipped: 'already back in the pack' };
          const want = m.rosesBefore ?? 1;
          for (let i = 0; i < 6; i++) {
            const inv = await packOf(call, me);
            if (inv && roseCount(inv.items) >= want) { m.regrabbed = true; return { ok: true, rose: 'back in the pack', tries: i }; }
            const view = await call('look', { agent: me }, 30_000).catch(() => null);
            const floor = (view?.objects ?? []).filter(o => !o.is_player && isRose(o));
            const dist = o => squaresBetween(view?.you, o) ?? 99;
            const pick = floor.find(o => o.id === m.dropped.id) ?? floor.sort((a, b) => dist(a) - dist(b))[0];
            if (pick) {
              // user.kod UserGet refuses SILENTLY past 7 squares (Manhattan): close in first, to 5 to be sure.
              const d = squaresBetween(view?.you, pick);
              if ((d == null || d > 5) && pick.col != null && pick.row != null)
                await call('walk_to', { agent: me, col: Number(pick.col), row: Number(pick.row), arrive_within: 1 }, 60_000).catch(() => null);
              await call('act', { agent: me, verb: 'get', target: pick.id }, 30_000).catch(() => null);
            } else if (view && inv && i >= 2) break;    // read twice over: no rose on the floor, none back -- taken
            await sleep(1500);
          }
          const inv = await packOf(call, me);
          if (inv && roseCount(inv.items) >= want) { m.regrabbed = true; return { ok: true, rose: 'back in the pack', tries: 6 }; }
          const view = await call('look', { agent: me }, 30_000).catch(() => null);
          const others = (view?.objects ?? []).filter(o => o.is_player && !o.is_self).map(o => o.name);
          writeRecord(me, {}, { event: 'rose_lost', near: others });
          return { ok: false, outcome: 'rose_not_recovered', why: `THE ROSE IS NOT BACK IN THE PACK after six tries` +
                   `${inv ? '' : ' (the pack could not be read)'}. Players in the room: ${others.join(', ') || 'none'} ` +
                   '(a fleetmate\'s keeper may have looted it -- check fleet packs). The body stays here: the walk home is skipped' };
        }, 'the Rose was not picked back up'), roseCleanup: true },
      { ...ungate(TREE_GATE), roseCleanup: true },
      // THE BOON, MEASURED AND RECORDED. The base is written only when the shield's share is KNOWN (no shield read, or
      // a Princess shield whose rank line was read); otherwise the record keeps no base and the clock decides later.
      rv(async ({ agent: me, call, state }) => {
        const m = mm(state);
        await sleep(1500);
        const st = await statusOf(call, me);
        const now = mysticismOf(st);
        const s = await readShield(call, me, { record: false }).catch(e => ({ error: e.message }));
        const known = !s?.error && (s?.none === true || (s?.faction === 'princess' ? !!s.rank : !!s?.faction));
        const bonus = s?.faction === 'princess' ? shieldBonus(s.rank ?? null) : 0;
        const rose = m.verdict;
        const delta = Number.isFinite(now) && Number.isFinite(m.before) ? now - m.before : null;
        const granted = rose === 'granted' || (delta != null && delta >= BOON_AMOUNT);
        if (granted) {
          const base = known && Number.isFinite(m.before) ? m.before - bonus : null;
          writeRecord(me, { boon: { applied_at: Date.now(), base, with_boon: now, verdict: 'granted' } },
                      { event: 'boon', mysticism: [m.before, now] });
          return { ok: true, outcome: 'granted', mysticism: `${m.before} -> ${now}`, ...(known ? {} : { note: 'shield unread: no base recorded' }) };
        }
        if (rose === 'already') {
          const prev = readRecord(me)?.boon ?? {};
          writeRecord(me, { boon: { ...prev, base: known && Number.isFinite(now) ? now - bonus - BOON_AMOUNT : prev.base ?? null,
                                    seen_active_at: Date.now(), verdict: 'already' } }, { event: 'boon_already_on' });
          return { ok: true, outcome: 'already_on', note: 'the tree said "ponder the meaning of life": the boon was already on' };
        }
        return { ok: false, outcome: rose ?? 'no_reply', heard: (m.heard ?? []).slice(-6),
                 why: rose === 'not_a_rose' ? 'the tree took the offering as not a Rose'
                   : `no boon: nothing the tree says was heard and mysticism went ${m.before} -> ${now}. Was the body inside r44-46 c6-8?` };
      }, 'no boon from the tree'),
    ];
    // THE ROSE DOES NOT DEPEND ON THE RANK. A failed rank hunt (no enemy flag room this hour) or a join refused
    // for the hour must not cost the boon, so the rose stage's steps are `always` -- they run while the plan
    // unwinds -- and guard themselves instead: each one is skipped once a rose step has failed (`roseFailed`,
    // set by every rose verify that fails), except the get-it-back step and the gate release, which run
    // whenever a rose may be on the floor or the gate is held.
    const roseGo = st => treeDue(st) && !mm(st).roseFailed;
    const roseStage = [...fetchRose, ...tree].map(s => {
      if (s.roseCleanup) return { ...s, always: true };
      const own = typeof s.when === 'function' ? s.when : null;
      return { ...s, always: true, when: st => roseGo(st) && (!own || own(st)) };
    });
    // A ROSE THAT MAY STILL BE ON THE FLOOR KEEPS THE BODY BESIDE IT: walking off leaves it to the room's dispose
    // timer (room.kod: at least 60 s after a drop) and to anyone passing.
    const roseLeftBehind = st => !!mm(st).dropped && !mm(st).regrabbed;

    return [
      preflight,
      ...shieldStage, ...(mode === 'full' ? [afterShield] : []),
      hereNow,
      ...rankStage, afterRank,
      hereNow,
      ...roseStage,
      ...(home == null ? [] : [{ ...walk(st => (st.here != null && mm(st).due?.due_now ? home : st.here), { candidates: [home] }),
                                 always: true, when: st => !roseLeftBehind(st) }]),
      { ...verify(async ({ agent: me, call, state }) => {
          const m = mm(state);
          const live = await readLive(call, me, { quiet: true }).catch(() => ({}));
          const record = readRecord(me);
          const due2 = computeDue({ mode: mode === 'full' ? 'maintain' : mode, goal, record, live, ...opts });
          writeRecord(me, { mysticism: live.mysticism ?? null,
            last_status: { ...statusOfLive(record, live), via: `end of run (${mode})` },
            last_run: { at: Date.now(), mode, goal, mysticism: [m.mysticismStart ?? null, live.mysticism ?? null],
                        due_after: due2.due_now, next_due_at: due2.next_due_at,
                        ...(roseLeftBehind(state) ? { rose_left_behind: true } : {}) } });
          return { ok: true, outcome: roseLeftBehind(state) ? 'rose_left_behind' : due2.due_now ? 'still_due' : 'max',
                   mysticism: `${m.mysticismStart ?? '?'} -> ${live.mysticism ?? '?'}`,
                   shield: live.shield?.unreadable ? 'UNREADABLE' : live.shield?.title ?? 'none', rose_in_pack: live.rose,
                   still_due: Object.entries(due2.stages ?? {}).filter(([, v]) => v.due).map(([k, v]) => `${k}: ${v.why}`),
                   next_due_at: due2.next_due_at ? new Date(due2.next_due_at).toISOString() : null };
        }, 'could not read the end state'), always: true },
    ];
  },
};
