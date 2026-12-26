// MAX MYSTICISM: A PRINCESS SOLDIER SHIELD AT "A GREAT WARRIOR", PLUS THE MARION ROSE BOON.
//
//   max-mysticism agents=t2                         everything that is not already true (mode=full)
//   max-mysticism agents=t2 mode=maintain           only what has lapsed: the rose boon, the shield's rank
//   max-mysticism agents=t2 mode=status             read-only report: each stage, what is due and when
//   max-mysticism agents=t2 goal=supreme home=714   rank to the top band; walk back to 714 afterwards
//   max-mysticism agents=t2 rose_from=t20           take the Rose from Lew even if he is not standing here
//   max-mysticism agents=t2 halls=714,713           which guild halls' chests may be searched for a Rose
//
// Operator's request, 2026-12-26: Pepe joins the Princess, earns her soldier shield, kills enemy soldiers
// for its +5, finds a Rose (his pack, the fleet's packs, the cached guild chests of his guild and its
// allies), drops it under the mimosa in Marion with no stranger near enough to take it, and picks the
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
// step is `always` (it runs on every failure path once the rose has been dropped), and success is the Rose
// read back in the pack, by id first and by name second.
//
// STATE THAT OUTLIVES A RUN goes to substrate/max-mysticism/<agent>.json (gitignored: written by a running
// fleet): when the boon was applied, the mysticism it was measured against, the rank last read, the last join
// attempt (the quest engine's "not tried recently" lockout) and the last status. mode=status writes its verdict
// there too, which is what the background keeper reads.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walk, verify, walkTo, crawlTo, gate, ungate, observe, onlyWhen, knownCharacters }
  from '../m59-fleetscript.mjs';
import { composeTask } from '../m59-fleetlib.mjs';
import { fleetName } from '../m59-fleetpath.mjs';
import { script as factionShield, proseSince, cursorNow, membership } from './faction-shield.mjs';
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

/**
 * WHERE THE ROSE COMES FROM, IN ORDER: our own pack; a fleetmate standing in our room; the fleetmate the
 * operator named (rose_from=<agent>, who is then walked over by the broker's `supply`); a cached chest in
 * a hall this character may open (newest reading first). Everything else found is listed as not usable,
 * with why, so a refusal can say where the roses ARE. `override` narrows it: 'pack', '<agent>', or
 * 'hall:<room>' / '<room>'.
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
    let usable = !f.piloted && !f.held && (named || (colocated && !ov));
    const why = f.piloted ? 'a person is piloting this character'
      : f.held ? `held: ${f.held}`
      : named ? (colocated ? 'named by rose_from, standing here' : 'named by rose_from: the broker walks it over')
      : colocated ? (ov ? 'standing here, but rose_from names another source' : 'standing in this room')
      : `in room ${f.room ?? '?'} -- name it with rose_from=${f.agent} to have it walked over`;
    if (ov && !named && !colocated) usable = false;
    out.push({ kind: 'fleet', agent: f.agent, character: f.character ?? null, room: f.room ?? null,
               count: f.count, colocated, named, usable, why });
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
  const rank = s => (s.kind === 'pack' ? 0 : s.kind === 'fleet' ? (s.colocated ? 1 : 2) : 3);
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
export function boonState({ now = Date.now(), record = null, mysticism = null, rank = null, boonHours = 2 } = {}) {
  const b = record?.boon ?? null;
  const dueAt = b?.applied_at ? b.applied_at + boonHours * 3600_000 : null;
  if (b && Number.isFinite(b.base) && Number.isFinite(Number(mysticism))) {
    const above = Number(mysticism) - shieldBonus(rank) - b.base;
    return { active: above >= BOON_AMOUNT, how: 'measured', above, due_at: dueAt };
  }
  if (dueAt) return { active: now < dueAt, how: 'clock', due_at: dueAt };
  return { active: null, how: 'never applied by this script', due_at: null };
}

/**
 * WHAT IS DUE, from a live reading. `live` = { faction, shield: {rank, in_use}|null, mysticism, rose };
 * returns per stage { due: bool, why } plus `next_due_at` (ms, or null when something is due now or
 * nothing can be predicted). maintain never joins or earns a shield; status reports what full would do.
 */
export function computeDue({ now = Date.now(), mode = 'full', goal = 'great', record = null, live = {},
                             boonHours = 2, recheckMin = 20, lockoutHours = 1 } = {}) {
  const g = goalKey(goal);
  const faction = live.faction ?? 'unknown';
  const shield = live.shield ?? null;
  const stages = {};
  const maintain = mode === 'maintain';
  const lockoutUntil = record?.join_tried_at ? record.join_tried_at + lockoutHours * 3600_000 : null;
  if (shield) stages.join = { due: false, why: 'carries the Princess shield' };
  else if (faction === 'princess') stages.join = { due: false, why: 'already a Princess member' };
  else if (['duke', 'rebel', 'jonas'].includes(faction))
    stages.join = { due: false, blocked: true, why: `in the ${faction} faction -- leaving it is not something this script does` };
  else if (faction === 'neutral') {
    stages.join = maintain ? { due: false, why: 'neutral, but maintain never joins (run mode=full)' }
      : lockoutUntil && now < lockoutUntil
        ? { due: false, blocked: true, until: lockoutUntil, why: `a join was tried at ${new Date(record.join_tried_at).toISOString()} -- ` +
            `the quest engine refuses a retry for ${lockoutHours}h of logged-in time (Q_PLAYER_NOTTRIED_RECENTLY)` }
        : { due: true, why: 'neutral: join the Princess' };
  } else stages.join = { due: false, blocked: true, why: `faction unreadable (${faction})` };

  stages.shield = shield ? { due: false, why: 'carries the Princess shield' }
    : stages.join.blocked ? { due: false, blocked: true, why: 'needs the join first' }
    : maintain ? { due: false, blocked: true, why: 'no Princess shield -- maintain never earns one (run mode=full)' }
    : { due: true, why: 'earn the Princess soldier shield' };

  if (shield) {
    const rank = shield.rank ?? null;
    if (!rank) stages.rank = { due: false, blocked: true, why: 'the shield\'s rank line could not be read' };
    else if (meetsGoal(rank, g)) stages.rank = { due: false, rank: rank.title, why: `"${rank.title}" meets the goal "${goalTitle(g)}"` };
    else { const k = killsToMax(rank, g);
      stages.rank = { due: true, rank: rank.title, kills: k.min === k.max ? k.min : `${k.min}-${k.max}`,
                      why: `"${rank.title}" is below "${goalTitle(g)}"` }; }
  } else stages.rank = { due: !maintain && stages.shield.due, why: stages.shield.due ? 'after the shield' : 'no shield' };

  const boon = boonState({ now, record, mysticism: live.mysticism, rank: shield?.rank ?? null, boonHours });
  stages.tree = boon.active === true
    ? { due: false, boon, why: `the boon is on (${boon.how})` }
    : { due: true, boon, why: boon.active === false ? `the boon is off (${boon.how})` : 'no boon on record' };

  const dueNow = Object.values(stages).some(s => s.due);
  const next = dueNow ? null
    : Math.min(...[stages.tree.boon?.due_at && stages.tree.boon.how === 'clock' ? stages.tree.boon.due_at : null,
                   now + recheckMin * 60_000].filter(Number.isFinite));
  return { mode, goal: g, due_now: dueNow, stages, next_due_at: Number.isFinite(next) ? next : null };
}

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

/** Everything the stages decide on, read live and read-only. */
export async function readLive(call, agent) {
  const [st, inv, m] = [await statusOf(call, agent), await packOf(call, agent), await membership(call, agent)];
  const shield = await readShield(call, agent).catch(e => ({ error: e.message }));
  const princessShield = shield?.faction === 'princess' ? shield : null;
  return {
    room: Number(st?.where?.num ?? NaN), mysticism: mysticismOf(st),
    faction: princessShield ? 'princess' : shield?.faction && !shield.none ? shield.faction : m.faction,
    faction_via: princessShield ? 'shield' : m.via,
    shield: princessShield ? { rank: shield.rank ?? null, in_use: shield.in_use ?? null, title: shield.rank?.title ?? null } : null,
    other_shield: shield?.faction && shield.faction !== 'princess' ? shield.faction : null,
    rose: inv ? roseCount(inv.items) : null,
    pack_read: !!inv,
  };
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
    needs: ['maximum health 75+ for the soldier quest (Q_R2_HAS_HEALTH_LEVEL); safety OFF (intriguing) to join',
            'neutral, or already a Princess member -- any other faction is refused',
            'a Rose somewhere this script can see (own pack, a fleet pack, a cached guild chest)'],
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
    rose_from: { describe: 'pack | <agent> | hall:<room> -- force where the Rose comes from' },
    halls: { describe: 'comma list of guild hall rooms whose chests may be searched (default: the guild registry\'s ' +
             'hall for this character\'s guild and its allies)' },
    boon_hours: { type: 'number', default: 2, describe: 'logged-in hours a boon lasts at the least (boon.kod: 2 ticks)' },
    recheck_min: { type: 'number', default: 20, describe: 'status: how soon to look again when nothing is due' },
    lockout_hours: { type: 'number', default: 1, describe: 'join retry lockout after a failed join (questengine ' +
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
      const live = await readLive(call, me);
      if (Number.isFinite(live.room)) state.here = live.room;
      m.live = live;
      m.record = readRecord(me);
      m.mysticismStart = live.mysticism;
      m.due = computeDue({ mode, goal, record: m.record, live, ...opts });
      const s = m.due.stages;
      const report = { mode, goal, here: state.here ?? null, mysticism: live.mysticism, faction: live.faction,
        shield: live.shield ? live.shield.title ?? 'rank unreadable' : 'none', rose_in_pack: live.rose,
        due: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.due ? `DUE: ${v.why}` : v.why])),
        next_due_at: m.due.next_due_at ? new Date(m.due.next_due_at).toISOString() : null };
      writeRecord(me, { faction: live.faction, mysticism: live.mysticism,
        rank: live.shield?.rank ? { ...live.shield.rank, checked_at: Date.now() } : m.record?.rank ?? null,
        last_status: { at: Date.now(), mode, goal, due_now: m.due.due_now, next_due_at: m.due.next_due_at,
                       stages: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { due: v.due, why: v.why, ...(v.blocked ? { blocked: true } : {}) }])) } });
      if (live.other_shield)
        return { ok: false, outcome: 'other_faction', ...report, why: `carries the ${live.other_shield} soldier shield -- ` +
                 'a Princess shield needs that faction left first, which this script does not do' };
      if (mode === 'status') return { ok: true, outcome: m.due.due_now ? 'due' : 'nothing_due', ...report };
      // ANOTHER FACTION IS A REFUSAL; a join lockout or an unreadable faction only skips the join and the shield --
      // the rose does not depend on them.
      if (['duke', 'rebel', 'jonas'].includes(live.faction) && !live.shield)
        return { ok: false, outcome: 'other_faction', ...report, why: s.join.why };
      return { ok: true, ...report };
    }, 'preflight: the world');

    if (mode === 'status') return [preflight];

    // ------------------------------------------------------------ 1+2: join and shield (faction-shield)
    const shieldStage = mode === 'full'
      ? onlyWhen(st => due(st, 'join') || due(st, 'shield'), await composeTask('faction-shield',
          { faction: 'princess', ...(p.rooms ? { rooms: String(p.rooms) } : {}) }, p,
          { scripts: SCRIPTS, what: 'stage join+shield (faction-shield)' }))
      : [];
    const afterShield = { ...verify(async ({ agent: me, call, state }) => {
      const m = mm(state);
      if (!(due(state, 'join') || due(state, 'shield'))) return { ok: true, skipped: true };
      const s = await readShield(call, me).catch(() => ({}));
      if (s?.faction === 'princess') {
        m.due.stages.rank = s.rank && !meetsGoal(s.rank, goal) ? { due: true, why: `new shield "${s.rank.title}"` }
          : { due: false, why: s.rank ? `"${s.rank.title}"` : 'rank unreadable' };
        writeRecord(me, { faction: 'princess', join_tried_at: null }, { event: 'shield', rank: s.rank?.title ?? null });
        return { ok: true, shield: s.rank?.title ?? 'rank unreadable' };
      }
      const f = await membership(call, me);
      if (due(state, 'join') && f.faction === 'neutral')
        writeRecord(me, { join_tried_at: Date.now() }, { event: 'join_failed' });
      return { ok: true, warning: `no Princess shield after the stage (faction ${f.faction})` };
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
        const fl = await fleetRoses(call, me, fleet);
        looked.push(`${[...new Set(knownCharacters(fleet).values())].length - 1} fleet packs`);
        const { guild, halls } = hallsFor(names.characterOf(me), extraHalls);
        const chests = chestRoses();
        looked.push(`cached chests (${guild ? `guild ${guild}` : 'guild unknown'}; may open ${halls.length ? halls.join(', ') : 'none'})`);
        m.fleetRoses = fl;
        sources = rankRoseSources({ me, own, here: state.here, fleet: fl, chests, halls, override: p.rose_from });
      }
      m.sources = sources;
      m.rose = sources.find(s => s.usable) ?? null;
      if (!m.rose) return { ok: false, outcome: 'no_rose', looked, sources, why: describeRoseSearch(sources, { looked }) };
      return { ok: true, from: m.rose.kind, ...(m.rose.agent ? { agent: m.rose.agent } : {}),
               ...(m.rose.hall ? { hall: m.rose.hall } : {}), looked };
    }, 'no Rose to drop');
    const fromChest = st => (treeDue(st) && mm(st).rose?.kind === 'chest' ? mm(st).rose.hall : null);
    const fetchRose = [
      findRose,
      { ...walk(st => fromChest(st) ?? st.here, { candidates: HALL_ROOMS }), when: st => fromChest(st) != null },
      rv(async ({ agent: me, call, state }) => {
        const m = mm(state);
        if (m.rose.kind === 'pack') return { ok: true, carried: true };
        const before = roseCount((await packOf(call, me))?.items ?? []);
        let r;
        if (m.rose.kind === 'chest') {
          r = await withdrawWithRecovery(call, me, [{ item: 'rose', amount: 1 }]);
          r = { ok: r.ok, why: r.why };
        } else {
          // A FLEET DONOR: resolved here, at run time (an id is a handle), and the receiver's count decides.
          const inv = await packOf(call, m.rose.agent);
          const item = inv?.items?.find(isRose);
          if (!item) return { ok: false, why: `${m.rose.agent} no longer carries a Rose` };
          r = await call('supply', { from: m.rose.agent, to: me,
            what: [{ id: item.id, amount: 1, name: String(item.name) }],
            ...(Number.isFinite(inv.ids_as_of) ? { ids_as_of: inv.ids_as_of } : {}) }, 600_000)
            .catch(e => ({ error: e.message }));
          r = { ok: !!r?.supplied, why: r?.reason ?? r?.error ?? null };
        }
        const after = roseCount((await packOf(call, me))?.items ?? []);
        if (after > before) { writeRecord(me, {}, { event: 'rose', from: m.rose.kind, agent: m.rose.agent ?? null, hall: m.rose.hall ?? null });
          return { ok: true, from: m.rose.kind, roses: after }; }
        return { ok: false, why: `the Rose did not arrive from ${m.rose.kind === 'chest' ? `hall ${m.rose.hall}` : m.rose.agent}` +
                 (r.why ? `: ${r.why}` : '') };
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
      // THE DROP. The id is resolved from a fresh read immediately before it; the cursor is taken before.
      rv(async ({ agent: me, call, state }) => {
        const m = mm(state);
        const inv = await packOf(call, me);
        const rose = inv?.items?.find(isRose);
        if (!rose?.id) return { ok: false, why: 'no Rose in the pack to drop' };
        const st = await statusOf(call, me);
        m.before = mysticismOf(st);
        m.cursor = await cursorNow(call, me);
        m.rosesBefore = roseCount(inv.items);
        const r = await call('act', { agent: me, verb: 'drop', target: rose.id,
                                      ...(Number(rose.amount) > 1 ? { amount: 1 } : {}) }, 30_000)
          .catch(e => ({ error: e.message }));
        // DROPPED unless the pack still holds as many roses as before: the get must run whenever it might be down.
        await sleep(1500);
        const after = roseCount((await packOf(call, me))?.items ?? inv.items);
        m.dropped = after < m.rosesBefore ? { id: rose.id, at: Date.now() } : null;
        if (!m.dropped) return { ok: false, why: `the drop did not leave the pack${r?.error ? `: ${r.error}` : ''}` };
        const heard = await proseSince(call, me, m.cursor, 6000);
        m.heard = heard.lines;
        m.verdict = readTreeReply(heard.lines);
        return { ok: true, dropped: rose.id, reply: m.verdict ?? 'nothing recognised' };
      }, 'the drop'),
      // THE SAME ROSE BACK, ON EVERY PATH THAT DROPPED IT.
      { ...verify(async ({ agent: me, call, state }) => {
          const m = mm(state);
          if (!m.dropped || m.regrabbed) return { ok: true, skipped: 'nothing on the floor' };
          for (let i = 0; i < 6; i++) {
            const view = await call('look', { agent: me }, 30_000).catch(() => null);
            const you = view?.you;
            const floor = (view?.objects ?? []).filter(o => !o.is_player && isRose(o));
            const dist = o => (you ? Math.abs(Number(o.row) - Number(you.row)) + Math.abs(Number(o.col) - Number(you.col)) : 0);
            const pick = floor.find(o => o.id === m.dropped.id) ?? floor.sort((a, b) => dist(a) - dist(b))[0];
            if (pick) await call('act', { agent: me, verb: 'get', target: pick.id }, 30_000).catch(() => null);
            await sleep(1500);
            const n = roseCount((await packOf(call, me))?.items ?? []);
            if (n >= (m.rosesBefore ?? 1)) { m.regrabbed = true; return { ok: true, rose: 'back in the pack', same_id: pick?.id === m.dropped.id }; }
            if (!pick && i >= 2) break;
          }
          const view = await call('look', { agent: me }, 30_000).catch(() => null);
          const others = (view?.objects ?? []).filter(o => o.is_player && !o.is_self).map(o => o.name);
          writeRecord(me, {}, { event: 'rose_lost', near: others });
          return { ok: false, outcome: 'rose_not_recovered', why: `THE ROSE IS NOT BACK IN THE PACK after six tries. ` +
                   `Players in the room: ${others.join(', ') || 'none'} (a fleetmate's keeper may have looted it -- check fleet packs)` };
        }, 'the Rose was not picked back up'), roseCleanup: true },
      { ...ungate(TREE_GATE), roseCleanup: true },
      // THE BOON, MEASURED AND RECORDED.
      rv(async ({ agent: me, call, state }) => {
        const m = mm(state);
        await sleep(1500);
        const st = await statusOf(call, me);
        const now = mysticismOf(st);
        const s = await readShield(call, me, { record: false }).catch(() => ({}));
        const bonus = shieldBonus(s?.rank ?? null);
        const rose = m.verdict;
        const delta = Number.isFinite(now) && Number.isFinite(m.before) ? now - m.before : null;
        const granted = rose === 'granted' || (delta != null && delta >= BOON_AMOUNT);
        if (granted) {
          const base = Number.isFinite(m.before) ? m.before - bonus : null;
          writeRecord(me, { boon: { applied_at: Date.now(), base, with_boon: now, verdict: 'granted' } },
                      { event: 'boon', mysticism: [m.before, now] });
          return { ok: true, outcome: 'granted', mysticism: `${m.before} -> ${now}` };
        }
        if (rose === 'already') {
          const prev = readRecord(me)?.boon ?? {};
          writeRecord(me, { boon: { ...prev, base: Number.isFinite(now) ? now - bonus - BOON_AMOUNT : prev.base ?? null,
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
    // whenever a rose is on the floor or the gate is held.
    const roseGo = st => treeDue(st) && !mm(st).roseFailed;
    const roseStage = [...fetchRose, ...tree].map(s => {
      if (s.roseCleanup) return { ...s, always: true };
      const own = typeof s.when === 'function' ? s.when : null;
      return { ...s, always: true, when: st => roseGo(st) && (!own || own(st)) };
    });

    return [
      preflight,
      ...shieldStage, ...(mode === 'full' ? [afterShield] : []),
      hereNow,
      ...rankStage, afterRank,
      hereNow,
      ...roseStage,
      ...(home == null ? [] : [{ ...walk(st => (st.here != null && mm(st).due?.due_now ? home : st.here), { candidates: [home] }),
                                 always: true }]),
      { ...verify(async ({ agent: me, call, state }) => {
          const m = mm(state);
          const live = await readLive(call, me).catch(() => ({}));
          const due2 = computeDue({ mode: mode === 'full' ? 'maintain' : mode, goal, record: readRecord(me), live, ...opts });
          writeRecord(me, { mysticism: live.mysticism ?? null, last_run: { at: Date.now(), mode, goal,
            mysticism: [m.mysticismStart ?? null, live.mysticism ?? null], due_after: due2.due_now, next_due_at: due2.next_due_at } });
          return { ok: true, outcome: due2.due_now ? 'still_due' : 'max', mysticism: `${m.mysticismStart ?? '?'} -> ${live.mysticism ?? '?'}`,
                   shield: live.shield?.title ?? 'none', rose_in_pack: live.rose,
                   still_due: Object.entries(due2.stages).filter(([, v]) => v.due).map(([k, v]) => `${k}: ${v.why}`),
                   next_due_at: due2.next_due_at ? new Date(due2.next_due_at).toISOString() : null };
        }, 'could not read the end state'), always: true },
    ];
  },
};
