// GETTING THINGS OUT OF THE GUILD HALL, THE ONE WAY EVERY ERRAND SHOULD DO IT.
//
// A dozen fleetscripts called `hall_withdraw` raw, each with its own (or no) idea of what a refusal
// means. On 2026-10-05 three draws in a row came back `took {}` — two curse cycles and a mushroom
// courier — while the chests held 3,556 emeralds; a probe showed why: a body that WALKS in lands in
// the foyer and the passage to the chests can refuse at a door trigger ("guild door 55 trigger not
// reached"), while one that rides the chalice lands past the doors. Nothing told the scripts apart.
//
// So this is the shared half:
//   withdrawWithRecovery(call, agent, wants)  one draw; a PASSAGE refusal (a door trigger, outside the
//                                             passage) is retried once after a pause, everything else is
//                                             returned as it came. The result always says why.
//   depositWithRecovery(call, agent, deposit) the other direction: put the named things (name substrings,
//                                             as hall_withdraw's `deposit`) into the chests, the same retry,
//                                             and the pack says what LEFT.
//   hallWithdrawRetrying(call, args, ms)      a DROP-IN for `call('hall_withdraw', args, ms)`: same
//                                             arguments, same reply shape, same throw -- with the passage
//                                             retry and the survival wait. For scripts whose own logic reads
//                                             the raw reply and should not change.
//   hallDrawSteps({ wants, holder, why })     the standard approach as fleetscript steps: the chalice
//                                             ride first when a holder is named (it lands past the
//                                             doors), the walk in as the fallback, then the recovering
//                                             draw. Compose your own walk home after it.
import { walk, verify, rideChalice } from './m59-fleetscript.mjs';
import { countDepositMatches } from './m59-hall-deposit.mjs';
import { depotHall } from './m59-hall-depot.mjs';

// The hall every older script meant. Kept as the export it always was; a caller that names no hall
// gets `defaultHall()` instead, which is the local depot order (substrate/hall-depot.json) or this.
export const HALL = 714;
export const defaultHall = (opts = {}) => depotHall({ fallback: HALL, ...opts });
// A refusal of the PASSAGE, not of the chests: worth one more try from wherever the body now stands.
export const PASSAGE_REFUSAL = /guild door \d+ trigger not reached|guild door \d+ could not be crossed|outside the known passage|not in the hall/i;
// THE DOOR REFUSED EVERY PRESS ("unable to go anywhere"), 2026-11-13. Twice in half an hour at door 59: the
// keeper's play_dead rung (rest at the safe wall) took the body mid-crossing because vigor had dipped under
// the 80 rest line on the walk in (76 and 78 at the press), so the presses went out six squares off the
// trigger. The refusal text does not carry the cancel, so this is waited out like a survival cancel.
export const DOOR_NOT_CROSSED = /guild door \d+ could not be crossed/i;

// A passage walk the KEEPER cancelled for survival (playing dead, resting at the wall): the body is
// hurt and the ladder is doing its job. Retrying 15 seconds later walks straight into the same cancel
// -- the 2026-10-05 rerun stopped at r13c18 after two steps, Statler at 72% after a road fight. So the
// retry waits for health first.
export const SURVIVAL_CANCEL = /cancelled by keeper:(play_dead|rest|shelter|flee|retreat|recover)|rest at the safe wall|playing dead/i;

const sleep = ms => new Promise(r => setTimeout(r, ms));
// The status tool has two shapes (keeper-backed and in-process); read either.
export const healthFraction = st => {
  const h = st?.hp ?? st?.health ?? st?.vitals?.health ?? null;
  if (h && Number(h.max) > 0) return Number(h.value) / Number(h.max);
  if (Number(st?.max_health) > 0) return Number(st.health) / Number(st.max_health);
  return null;
};
// Wait until health is back to `atLeast` (or the clock runs out). Never throws; returns the last reading.
// Vigor and the line the keeper rests below, when the status says (either shape); null when unread.
export const vigorReading = st => {
  const v = st?.vigor ?? st?.vitals?.vigor ?? null;
  if (v == null) return null;
  const value = Number(typeof v === 'object' && v ? v.value : v);
  if (!Number.isFinite(value)) return null;
  const line = Number(typeof v === 'object' && v ? v.rest_threshold : NaN);
  return { value, line: Number.isFinite(line) ? line : 80 };
};
// Wait until health is back to `atLeast` AND vigor is back over the rest line (a rest at the wall is often
// about vigor alone, with health full), or the clock runs out. Never throws; returns the last reading.
export async function waitForRecovery(call, agent, { atLeast = 0.95, maxMs = 8 * 60_000, everyMs = 20_000, sleepFn = sleep, now = Date.now } = {}) {
  const until = now() + maxMs; let frac = null;
  for (;;) {
    const st = await call('status', { agent }, 60_000).catch(() => null);
    frac = healthFraction(st);
    const vig = vigorReading(st);
    if (frac != null && frac >= atLeast && (!vig || vig.value >= vig.line)) return { recovered: true, health: frac, vigor: vig?.value ?? null };
    if (now() >= until) return { recovered: false, health: frac };
    await sleepFn(everyMs);
  }
}
// A DOORWAY ANOTHER BODY IS STANDING IN (m59-guild-passage's lane queue ran out): nothing about this
// body to recover from -- waitForRecovery would return at once at full health -- so give the other
// body pauseMs to clear it.
export const DOORWAY_OCCUPIED = /the doorway is occupied/i;
// One pause between attempts: a survival cancel waits out the rest; anything else waits pauseMs.
async function pauseBefore(call, agent, why, { pauseMs, sleepFn, recovery }) {
  if (DOORWAY_OCCUPIED.test(String(why ?? ''))) { await sleepFn(pauseMs); return null; }
  if (SURVIVAL_CANCEL.test(String(why ?? '')) || DOOR_NOT_CROSSED.test(String(why ?? ''))) return waitForRecovery(call, agent, { sleepFn, ...recovery });
  await sleepFn(pauseMs); return null;
}
const countIn = (inv, item) => (inv?.items ?? [])
  .filter(i => String(i.name ?? '').toLowerCase().replace(/s$/, '') === String(item).toLowerCase().replace(/s$/, ''))
  // The inventory reports an UNSTACKABLE item (a wand, an axe) as amount 0, meaning one — so 0 counts
  // as 1, as everywhere else in this repository. A stack is never listed at zero.
  .reduce((n, i) => n + (Number(i.amount) || 1), 0);

/**
 * Drop-in for the raw broker call. A thrown call throws as before (it is not a passage refusal); a
 * passage refusal is retried after pauseBefore; the LAST reply is returned unchanged, with `attempts`.
 */
export async function hallWithdrawRetrying(call, args, timeoutMs = 620_000, { retries = 1, pauseMs = 15_000, sleepFn = sleep, recovery = {} } = {}) {
  let r = null;
  for (let attempts = 0; attempts <= retries; attempts++) {
    if (attempts) await pauseBefore(call, args?.agent, r?.why ?? r?.error, { pauseMs, sleepFn, recovery });
    r = await call('hall_withdraw', args, timeoutMs);
    if (r && typeof r === 'object') r.attempts = attempts + 1;
    if (r?.ok || !PASSAGE_REFUSAL.test(String(r?.why ?? r?.error ?? ''))) break;
  }
  return r;
}

/**
 * One hall withdrawal, retried once on a passage refusal. Never throws.
 * @returns {{ ok, took, short, why, attempts, arrived: {item: n} }} — `arrived` is read off the pack,
 *          which is the evidence; `took` is the keeper's own account.
 */
// A want that names ONE OBJECT ({id} or "id:N") rather than an item by name.
export const isIdWant = w => (w && typeof w === 'object' && w.id != null) || /^id:\d+$/i.test(String(w ?? ''));
const idOfWant = w => Number(typeof w === 'object' ? w.id : /^id:(\d+)$/i.exec(String(w))?.[1]);

/**
 * `wants` may mix names ({item, amount}) and objects ({id, item?, grade?}); an id want needs `chestIdsAsOf`, the
 * `chest_ids_as_of` stamp of the hall_withdraw reply whose `contents` it was picked from (the keeper refuses it when a
 * server save has begun since: `chest_ids_stale`, and that is NOT retried here -- the ids are void, so re-read and
 * re-select). `arrived` counts the names; `arrived_ids` lists the requested ids that are now in the pack and were not.
 */
export async function withdrawWithRecovery(call, agent, wants, { retries = 1, pauseMs = 15_000, sleepFn = sleep, recovery = {}, chestIdsAsOf = null } = {}) {
  const before = await call('inventory', { agent }, 60_000).catch(() => null);
  let r = null, attempts = 0;
  const args = { agent, wants, ...(chestIdsAsOf ? { chest_ids_as_of: chestIdsAsOf } : {}) };
  for (; attempts <= retries; attempts++) {
    if (attempts) await pauseBefore(call, agent, r?.why ?? r?.error, { pauseMs, sleepFn, recovery });
    r = await call('hall_withdraw', args, 620_000).catch(e => ({ ok: false, why: e?.message ?? String(e) }));
    if (r?.ok || r?.chest_ids_stale || !PASSAGE_REFUSAL.test(String(r?.why ?? ''))) break;
  }
  const after = await call('inventory', { agent }, 60_000).catch(() => null);
  const named = wants.filter(w => !isIdWant(w));
  const arrived = Object.fromEntries(named.map(w => [w.item, Math.max(0, countIn(after, w.item) - countIn(before, w.item))]));
  const had = new Set((before?.items ?? []).map(i => Number(i.id)));
  const now = new Set((after?.items ?? []).map(i => Number(i.id)));
  const arrivedIds = wants.filter(isIdWant).map(idOfWant).filter(id => now.has(id) && !had.has(id));
  const gotAny = Object.values(arrived).some(n => n > 0) || arrivedIds.length > 0;
  return { ok: !!r?.ok && gotAny, took: r?.took ?? {}, short: r?.short ?? {}, arrived,
           ...(wants.some(isIdWant) ? { arrived_ids: arrivedIds, took_ids: r?.took_ids ?? [], short_ids: r?.short_ids ?? [],
                                         refused_ids: r?.refused_ids ?? [], returned_ids: r?.returned_ids ?? [],
                                         stopped: r?.stopped ?? null, chest_ids_stale: !!r?.chest_ids_stale } : {}),
           why: r?.ok ? (gotAny ? (r?.stopped ?? r?.why ?? null) : (r?.stopped ?? r?.why ?? 'the keeper reported a draw but nothing arrived in the pack')) : (r?.why ?? r?.error ?? 'no reason given'),
           attempts: Math.min(attempts + 1, retries + 1) };
}

// What a deposit list names in a pack: case-insensitive substrings, as the keeper matches them
// (`id:<n>` entries name one object). Worn items are counted too; they never leave, so a fall is still
// the evidence and a pack holding only worn matches reads as "nothing to put in". A counted entry
// ("elderberry:150", {item, amount}) counts its whole matching stock; the fall is what went in.
const countMatching = (inv, deposit) => countDepositMatches(inv?.items, deposit);

/**
 * One deposit into the hall chests, retried once on a passage refusal. Never throws.
 * @returns {{ ok, before, left, why, attempts, reply }} — `left` is how many matching items left the pack.
 */
export async function depositWithRecovery(call, agent, deposit, { retries = 1, pauseMs = 15_000, sleepFn = sleep, recovery = {} } = {}) {
  const inv0 = await call('inventory', { agent }, 60_000).catch(() => null);
  const before = inv0 ? countMatching(inv0, deposit) : null;
  if (before === 0) return { ok: true, before, left: 0, why: 'nothing in the pack matches the deposit list', attempts: 0, reply: null };
  let r = null, attempts = 0;
  for (; attempts <= retries; attempts++) {
    if (attempts) await pauseBefore(call, agent, r?.why ?? r?.error, { pauseMs, sleepFn, recovery });
    r = await call('hall_withdraw', { agent, wants: [], deposit }, 620_000).catch(e => ({ ok: false, why: e?.message ?? String(e) }));
    const why = String(r?.why ?? r?.error ?? '');
    if (!PASSAGE_REFUSAL.test(why)) break;
  }
  const inv1 = await call('inventory', { agent }, 60_000).catch(() => null);
  const left = before != null && inv1 ? Math.max(0, before - countMatching(inv1, deposit)) : null;
  const refused = r?.ok === false || r?.error;
  return { ok: !refused && left !== 0, before, left, reply: r,
           why: refused ? (r?.why ?? r?.error ?? 'no reason given')
              : left === 0 ? 'the keeper reported a deposit but nothing left the pack'
              : left == null ? 'deposit reported; the pack could not be read back' : null,
           attempts: Math.min(attempts + 1, retries + 1) };
}

/** The standard approach and draw, as fleetscript steps. */
// `hall` is the hall to walk to when no ride landed us: the local depot (m59-hall-depot.mjs) by default,
// 714 when none is named (the one every older script meant); 713, 703 or 704 by name.
// The chalice lands in the RIDER'S OWN guild hall (Rescue, rescue.kod:125), so the ride is judged by
// whether it put the body in `hall`; a ride that lands elsewhere is refused (it is optional) and the
// walk goes on from wherever it did land.
export function hallDrawSteps({ wants, holder = null, why = 'the guild chests', onResult = null, hall = defaultHall() } = {}) {
  return [
    ...(holder ? [{ ...rideChalice({ why, expect: hall }), optional: true }] : []),
    walk(hall, { why: `${why} (on foot if no ride landed us; a no-op if one did)` }),
    verify(async ({ agent, call }) => {
      const r = await withdrawWithRecovery(call, agent, wants);
      console.log(`  ${agent}: hall draw ${JSON.stringify(r.arrived)} in ${r.attempts} attempt(s)` + (r.why ? ` — ${r.why}` : ''));
      onResult?.(r);
      return r.ok ? { ok: true } : { ok: false, why: `hall draw: ${r.why}` };
    }, 'draw from the guild chests'),
  ];
}
