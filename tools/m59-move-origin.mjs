// m59-move-origin.mjs — WHO ORDERED THIS MOVE, AND WHO CANCELLED IT.
//
// Every travel, walk and journey carries an ORIGIN: which issuer asked for it. Every cancel
// carries the canceller's origin too, and records the order it pre-empted, so the two sides
// of a preemption are written down at the one place they meet (`Session.cancelMovement`).
//
//   origin = { source: 'fleetscript'|'keeper'|'operator'|'bot'|'mcp'|'unattributed',
//              name,       // script name, keeper subsystem ('shelter', 'town_trip', 'chalice'), tool
//              run_id?,    // a fleetscript run, a bot's lease holder
//              session?,   // the agent session that issued it, when there is one
//              why?,       // a few words, for a cancel
//              at }        // when the order was given
//
// THE INCIDENT, prod 2026-10-04, t9 Camilla. A fleetscript errand (buy-spell) walked her to the
// guild hall 714 three times and three times reported "did not reach 714 in three attempts". The
// journeys were not refused by geometry: they were CANCELLED by other issuers — the errand's own
// clear-the-way cancel, and the keeper's survive-mode shelter logic ("chosen shelter approach
// interrupted: route uses the fallback walker") steering her back toward her assigned room 48.
// The ledger said `cancelled_by: <free text>`; nothing told the operator or the errand that the
// walk had been taken from under it, or by whom. This module is how both sides now say so.
//
// Pure and process-neutral: no broker, no session import, so it is exercised offline
// (m59-move-origin-test.mjs) and shared by the keeper, the broker and FleetScript.
//
// SILENCE IS NOT EMPTY. A caller that passes no origin is recorded as `unattributed`, never as
// nothing and never as a guess — a guessed attribution is worse than an admitted gap
// (the same rule `cancelMovement`'s `why` default has always followed).

export const MOVE_SOURCES = Object.freeze(['fleetscript', 'keeper', 'operator', 'bot', 'mcp', 'unattributed']);

const clip = (v, n = 80) => String(v).trim().slice(0, n);

/**
 * Normalise anything a caller hands over into an origin. Accepts an origin object, a
 * `"source:name"` string, or nothing (then `fallback`, then `unattributed`). An unknown source
 * is kept as `claimed_source` and filed under `unattributed` rather than invented into the enum.
 */
export function moveOrigin(input, fallback = null) {
  if (input == null || input === '') {
    if (fallback != null && fallback !== input) return moveOrigin(fallback, null);
    return Object.freeze({ source: 'unattributed', name: 'unattributed', at: Date.now() });
  }
  let o = input;
  if (typeof input === 'string') {
    const i = input.indexOf(':');
    o = i > 0 ? { source: input.slice(0, i), name: input.slice(i + 1) } : { source: input, name: null };
  }
  if (typeof o !== 'object') return moveOrigin(null, fallback);
  const raw = typeof o.source === 'string' ? o.source.trim().toLowerCase() : '';
  const known = MOVE_SOURCES.includes(raw);
  const name = typeof o.name === 'string' && o.name.trim() ? clip(o.name) : 'unattributed';
  const out = { source: known ? raw : 'unattributed', name };
  if (!known && raw) out.claimed_source = clip(raw, 40);
  for (const k of ['run_id', 'session', 'agent', 'why', 'resumed_by'])
    if (o[k] != null && String(o[k]).trim()) out[k] = clip(o[k], k === 'why' ? 160 : 80);
  // AN EXCEPTION THE JOURNEY CARRIES: which rule let it do what it is doing (a chalice refill leaving a confinement).
  // Operator, 2026-10-27: "the watcher should only cancel trips that don't have exception permissions and the Loial
  // refresh should be tagged as an intentional exception ... (for traceability in case he dies)". It rides the origin, so
  // status (movement.order), the journey ledger and the postmortem all carry it, and exceptionCancelRefusal reads it.
  const ex = normalizeException(o.exception);
  if (ex) out.exception = ex;
  out.at = Number.isFinite(Number(o.at)) && Number(o.at) > 0 ? Number(o.at) : Date.now();
  return Object.freeze(out);
}

/** { name, permission, granted_by, why } -> frozen and clipped, or null. */
export function normalizeException(e) {
  if (!e || typeof e !== 'object' || typeof e.name !== 'string' || !e.name.trim()) return null;
  const out = { name: clip(e.name, 60) };
  for (const k of ['permission', 'granted_by', 'why']) if (e[k] != null && String(e[k]).trim()) out[k] = clip(e[k], k === 'why' ? 160 : 80);
  return Object.freeze(out);
}

/**
 * MAY AN OUTSIDE CANCEL TAKE THIS BODY'S JOURNEY? Not one tagged with an exception, unless the canceller names it
 * (accept: ['cancel_exception']). The keeper's own survival rungs cancel in-process and never come through here: a
 * tagged journey still flees. -> null (go ahead) or { refused, exception, why }.
 */
export function exceptionCancelRefusal(s, accept = null) {
  const ex = liveMoveOrder(s)?.origin?.exception;
  if (!ex) return null;
  const ok = Array.isArray(accept) ? accept.includes('cancel_exception') : accept === 'cancel_exception';
  if (ok) return null;
  return { cancelled: false, refused: 'cancel_exception', exception: ex,
    why: `this journey is an exception (${ex.name}${ex.permission ? `, by ${ex.permission}` : ''}); cancelling it has to be said: accept: ["cancel_exception"]` };
}

/** A keeper subsystem's origin: `keeperOrigin('shelter')`. */
// The keeper's walks that keep a character alive. Taking command of it, or an order, never ends one of these.
const KEEPS_ALIVE = new Set(['survival', 'survival_exit', 'survival_preempt', 'shelter', 'wedge_shelter', 'safe_spot', 'retreat', 'bt_retreat',
  'underworld_escape', 'pvp_survival', 'recovery_detour', 'caster_exit', 'play_dead', 'cooperative_logoff']);
export const keepsAlive = origin => origin?.source === 'keeper' && KEEPS_ALIVE.has(origin.name);
export const keeperOrigin = (name, extra = {}) => moveOrigin({ ...extra, source: 'keeper', name });

/**
 * A claimant's `by` string as an origin. Claims are named `fleetscript:<script>` by FleetScript
 * and anything else (`dum/prod two bands@pid-11220`) by a bot, so an unknown prefix is a BOT
 * rather than an unattributed stranger: whoever holds a lease is, by definition, a driver.
 */
export function claimantOrigin(by, extra = {}) {
  const text = typeof by === 'string' ? by.trim() : '';
  if (!text) return moveOrigin(null);
  const i = text.indexOf(':');
  const head = i > 0 ? text.slice(0, i).toLowerCase() : '';
  if (MOVE_SOURCES.includes(head) && head !== 'unattributed')
    return moveOrigin({ ...extra, source: head, name: text.slice(i + 1) });
  return moveOrigin({ ...extra, source: 'bot', name: text });
}

/** `keeper:shelter`, `fleetscript:buy-spell#r7k2`. */
export function originLabel(o) {
  if (!o) return 'unattributed';
  return `${o.source ?? 'unattributed'}:${o.name ?? 'unattributed'}${o.run_id ? `#${o.run_id}` : ''}`;
}

/**
 * Same issuer: same source and name, and the same run when BOTH name one. A script cancelling its
 * own earlier walk is not a preemption. A claim's `by` (`fleetscript:buy-spell`) carries no run id,
 * so it matches the run that holds it rather than reading as a stranger taking that run's walk.
 */
export function sameIssuer(a, b) {
  if (!a || !b) return false;
  return a.source === b.source && a.name === b.name &&
    (a.run_id == null || b.run_id == null || a.run_id === b.run_id);
}

/** The order currently steering this session, or null. Generation-scoped: a cancel ends it. */
export function liveMoveOrder(s) {
  const o = s?.moveOrder;
  if (!o || o.ended_at) return null;
  if (o.generation != null && s.movementGeneration != null && o.generation !== s.movementGeneration) return null;
  return o;
}

/**
 * WHAT A SURVIVAL PAUSE MUST HAND BACK BESIDES THE DESTINATION. Operator, 2026-11-05: "It should
 * never drop the order: if it stops to rest it should then continue the previous order when it
 * finishes resting." The order is the destination AND the issuer's options, so a suspended
 * journey carries these and the resume walks with them -- `avoid` above all, because a resume
 * that forgot it walked a room the issuer had ruled out (resume_journey kept only `to`).
 * `runErrands` is deliberately absent: a resumed walk is mid-journey, its errands were settled at
 * its start. A hazard override travels only with its reason, the rule the keeper enforces.
 */
export function journeyResumeOptions(o) {
  if (!o || typeof o !== 'object') return null;
  const out = {};
  const avoid = Array.isArray(o.avoid) ? o.avoid.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
  if (avoid.length) out.avoid = [...new Set(avoid)];
  const why = String(o.hazardWhy ?? '').trim();
  if (o.allowHazard === true && why) { out.allowHazard = true; out.hazardWhy = why.slice(0, 160); }
  const hops = Number(o.maxHops);
  if (Number.isFinite(hops) && hops > 0) out.maxHops = Math.floor(hops);
  return Object.keys(out).length ? out : null;
}

/**
 * WHERE ONE ISSUER'S WALK STANDS, read off `status.movement` and the keeper's
 * `autopilot_status`. A FleetScript walk asks this on every poll, because "not there yet" has
 * four different meanings and only one of them is a failure to count:
 *
 *   live    the body is walking this issuer's order to `to` -- including the keeper's resume
 *           of it after a survival pause (origin kept, `resumed_by` added)
 *   paused  the keeper's survival ladder took the body and HOLDS the order as a suspended
 *           journey to `to` ordered by this issuer; it resumes it when survival is done.
 *           Waiting through this is not a failed attempt.
 *   taken   somebody who is NOT the keeper ended it: an operator cancel, or a newer order from
 *           another issuer. Terminal, with that issuer's reason -- re-issuing would override them.
 *   refused the keeper holds the order suspended, but the trigger is its own POLICY refusing the
 *           walk (REFUSAL_TRIGGERS), not survival: its resume repeats the refusal. Terminal.
 *   gone    none of the above (the keeper dropped it, or never suspended it): the old budget rules.
 *
 * A keeper preemption is never `taken`: the keeper does not issue orders over a FleetScript walk,
 * it interrupts one to keep the body alive, and that is what `paused` is for.
 */
/**
 * SUSPENDED-JOURNEY TRIGGERS THAT ARE REFUSALS, NOT SURVIVAL. The keeper stores every travel that ends short as a
 * suspended journey, so a walk its own policy refused looked exactly like a pause -- and its resume re-sends the same
 * travel from the same square into the same refusal. Fozzie (t12), 2026-12-04: `safe_legs_required` from 599 r4c63,
 * over a hundred identical refusals in an hour, each logged as "the keeper PAUSED the walk ... for survival".
 */
export const REFUSAL_TRIGGERS = Object.freeze(['safe_legs_required']);
export function walkOrderState({ movement = null, autopilot = null } = {}, { mine = null, to = null, since = 0 } = {}) {
  if (!mine || to == null) return { state: 'gone' };
  const me = moveOrigin(mine), label = originLabel(me), dest = Number(to);
  const isMine = (origin, by) => origin ? sameIssuer(moveOrigin(origin), me) : by != null && by === label;
  const order = movement?.order ?? null;
  if (order && (order.kind ?? 'travel') === 'travel' && Number(order.to) === dest && isMine(order.origin, order.ordered_by))
    return { state: 'live', resumed: !!order.origin?.resumed_by, order };
  const held = (autopilot?.autopilot_status ?? autopilot)?.suspended_journey ?? null;
  if (held && Number(held.to) === dest && isMine(held.origin ?? null, held.ordered_by))
    return { state: REFUSAL_TRIGGERS.includes(held.trigger) ? 'refused' : 'paused', trigger: held.trigger ?? null,
             attempts: held.attempts ?? null, age_s: held.age_s ?? null, held };
  if (order && order.origin && order.origin.source !== 'keeper' && !isMine(order.origin, order.ordered_by))
    return { state: 'taken', by: order.ordered_by ?? originLabel(order.origin),
             why: `a newer order from ${order.ordered_by ?? originLabel(order.origin)}` +
                  `${order.to != null ? ` (walk to ${order.to})` : ''} replaced it` };
  const outside = preemptionsOf(movement, { mine: me, to: dest, since })
    .filter(r => (r.by?.source ?? String(r.by_label ?? '').split(':')[0]) !== 'keeper');
  const last = outside.at(-1);
  if (last) return { state: 'taken', by: last.by_label ?? originLabel(last.by),
                     why: last.summary ?? describePreemption(last), record: last };
  return { state: 'gone' };
}

/** A new keeper move is not the stalled external driver it just replaced. */
export function keeperRecoveryRescueReady(s,bodyStillSince,now,minimumAgeMs){
  const order=liveMoveOrder(s);
  const approach=s?.keeperRecoveryApproach,progress=approach?.progress;
  if(order?.origin?.source==='keeper'&&approach?.generation===s.movementGeneration&&
      Number.isFinite(progress?.best)&&Number.isFinite(progress?.progressedAt)&&
      now>=progress.progressedAt&&now-progress.progressedAt<minimumAgeMs){
    // Fine movement inside a square is still progress. The actual approach
    // watcher owns this lease and validates client, room, life and decision;
    // predictions and repeated old positions cannot refresh its best distance.
    try{if(approach.isCurrent?.()===true)return false;}catch{ /* invalid proof permits rescue */ }
  }
  const began=order?.origin?.source==='keeper'&&Number.isFinite(order.at)?Math.max(bodyStillSince,order.at):bodyStillSince;
  return now-began>=minimumAgeMs;
}

/** A fresh keeper interruption of this issuer can recover an unsuccessful move. */
export function keeperMovementPreemption(status,orderedBy,{since=null}={}) {
  const m=status?.movement,pre=m?.last_preempted;
  if(!orderedBy||pre?.by?.source!=='keeper'||pre.preempted?.ordered_by!==orderedBy)return false;
  if(since!=null&&(!Number.isFinite(since)||!Number.isFinite(pre.at)||pre.at<since))return false;
  const cancel=m.last_cancel;
  if(Number.isFinite(cancel?.at)&&Number.isFinite(pre.at)&&cancel.at>=pre.at&&cancel.by?.source!=='keeper')return false;
  const order=m.order;
  if(order&&order.origin?.source!=='keeper'&&order.ordered_by!==orderedBy)return false;
  return true;
}

const orderView = (o, now = Date.now()) => o ? {
  kind: o.kind ?? 'travel', to: o.to ?? null, origin: o.origin, ordered_by: originLabel(o.origin),
  ...(o.origin?.exception ? { exception: o.origin.exception } : {}),
  since_s: Math.max(0, Math.round((now - (o.at ?? now)) / 1000)),
} : null;

/**
 * Run `fn` as a MOVE ORDER on session `s`. Registers `s.moveOrder` for the duration so a cancel
 * can name what it pre-empted, and restores the outer order afterwards.
 *
 * NESTING IS THE COMMON CASE. `travelJob` -> `Autopilot.travel` -> `Session.travel` is one order
 * seen three times; an inner call with no origin of its own, or the same issuer to the same
 * room, INHERITS the outer one rather than replacing it. An inner call with a different origin
 * (a keeper rung walking a hurt body to shelter inside a journey) is its own order.
 */
export async function withMoveOrder(s, { kind = 'travel', to = null, origin = null, generation = null } = {}, fn) {
  if (!s || typeof s !== 'object') return fn();
  const outer = liveMoveOrder(s);
  if (outer && origin == null) return fn();
  const mine = { kind, to: to ?? null,
                 origin: moveOrigin(origin, outer?.origin ?? null),
                 at: Date.now(), generation: generation ?? s.movementGeneration ?? null };
  if (outer && sameIssuer(outer.origin, mine.origin) && Number(outer.to) === Number(mine.to)) return fn();
  s.moveOrder = mine;
  try { return await fn(); }
  finally {
    mine.ended_at = Date.now();
    if (s.moveOrder === mine) {
      s.lastMoveOrder = mine;
      s.moveOrder = outer && !outer.ended_at ? outer : null;
    }
  }
}

/**
 * WRAP A PROTOTYPE'S MOVE METHODS, the way `installIntentObservers` wraps the walkers: the method
 * bodies (and the source-shape tests that read them) are untouched, and every call of
 * `travel(to, opts)` becomes a move order carrying `opts.origin`.
 *
 *   sessionOf(this)   the session the order is registered on (an Autopilot's is `this.s`)
 *   defaultOrigin     used ONLY when the caller named none AND no order is live to inherit —
 *                     an honest `keeper:unattributed` from inside the keeper, never a guess
 */
export function installMoveOrders(prototype, { methods = { travel: 'travel' }, sessionOf = x => x,
                                               defaultOrigin = null } = {}) {
  for (const [name, kind] of Object.entries(methods)) {
    const original = prototype[name];
    if (typeof original !== 'function' || original.__moveOrder) continue;
    const wrapped = function (to, opts, ...rest) {
      const s = sessionOf(this);
      let origin = opts?.origin ?? null;
      if (origin == null && !liveMoveOrder(s) && defaultOrigin)
        origin = typeof defaultOrigin === 'function' ? defaultOrigin(this) : defaultOrigin;
      return withMoveOrder(s, { kind, to, origin, generation: opts?.movementGeneration ?? null },
                           () => original.call(this, to, opts, ...rest));
    };
    Object.defineProperty(wrapped, '__moveOrder', { value: original });
    Object.defineProperty(prototype, name, { value: wrapped, writable: true, configurable: true, enumerable: false });
  }
}

/**
 * The record a cancel leaves behind. Called by `Session.cancelMovement` BEFORE the generation
 * is bumped, so the order it is ending is still live and can be named.
 *
 *   { why, at, room, by, by_label, preempted: {kind,to,origin,ordered_by}|null, self_cancel }
 *
 * A preemption by a DIFFERENT issuer is also kept on `s.lastPreempted` and in `s.preemptions`
 * (the last few), which is what `status`, `fleet` and a FleetScript walk read.
 */
export function recordMovementCancel(s, { why = 'unattributed', origin = null, job = null, now = Date.now() } = {}) {
  const by = moveOrigin(origin, null);
  const live = liveMoveOrder(s);
  const preempted = live ? orderView(live, now)
    : job && !job.done ? { kind: job.kind ?? null, to: job.to ?? null, label: job.label ?? null,
                           origin: job.origin ?? null, ordered_by: job.origin ? originLabel(job.origin) : null }
    : null;
  const self = !!(preempted?.origin && sameIssuer(preempted.origin, by));
  const rec = { why, at: now, room: s?.world?.room?.num ?? null, by, by_label: originLabel(by),
                preempted, self_cancel: self };
  if (live) live.cancelled = rec;
  if (preempted && !self && s && typeof s === 'object') {
    s.lastPreempted = rec;
    s.preemptions = [...(Array.isArray(s.preemptions) ? s.preemptions : []), rec].slice(-6);
  }
  return rec;
}

const hhmmss = t => new Date(t).toISOString().slice(11, 19) + 'Z';

/** "travel to 714 (fleetscript:buy-spell#r1) cancelled by keeper:shelter (chosen shelter…) at 22:03:22Z" */
export function describePreemption(rec) {
  if (!rec) return null;
  const p = rec.preempted;
  const what = p ? `${p.kind === 'travel' || p.kind == null ? 'walk' : p.kind}` +
                   `${p.to != null ? ` to ${p.to}` : p.label ? ` (${p.label})` : ''}` +
                   `${p.ordered_by ? ` ordered by ${p.ordered_by}` : ''}`
                 : 'movement';
  return `${what} cancelled by ${rec.by_label ?? originLabel(rec.by)}` +
         `${rec.why ? ` (${String(rec.why).slice(0, 120)})` : ''} at ${hhmmss(rec.at)}`;
}

const cancelView = (rec, now) => rec ? {
  why: rec.why ?? null, at: rec.at ?? null,
  ago_s: rec.at ? Math.max(0, Math.round((now - rec.at) / 1000)) : null,
  by: rec.by ?? null, by_label: rec.by_label ?? (rec.by ? originLabel(rec.by) : 'unattributed'),
  preempted: rec.preempted ?? null, self_cancel: !!rec.self_cancel,
  summary: describePreemption(rec),
} : null;

/**
 * WHAT `status`, `fleet` AND `autopilot status` SHOW: the order steering the body now, the last
 * cancel of any kind, and the last time another issuer took a move away from its orderer.
 */
export function movementReport(s, now = Date.now()) {
  if (!s) return null;
  return {
    order: orderView(liveMoveOrder(s), now),
    last_cancel: cancelView(s.lastMovementCancel?.by ? s.lastMovementCancel : null, now),
    last_preempted: cancelView(s.lastPreempted, now),
    preemptions: (Array.isArray(s.preemptions) ? s.preemptions : []).map(r => cancelView(r, now)),
  };
}

/**
 * The journey ledger's half: this journey's own origin, and the canceller's provenance — but only
 * a cancel that happened DURING this journey. The row used to carry whatever the last cancel had
 * been, so an arrived journey could name the clear-the-way cancel that preceded it.
 */
export function journeyProvenance({ origin = null, cancel = null, startedAt = 0 } = {}) {
  const within = cancel && Number(cancel.at) >= Number(startedAt || 0);
  return {
    origin: origin ? moveOrigin(origin) : moveOrigin(null),
    ordered_by: originLabel(origin),
    ...(within && cancel.by ? { cancelled_by_origin: cancel.by, cancelled_by_label: originLabel(cancel.by),
                                ...(cancel.self_cancel ? { self_cancel: true } : {}) } : {}),
  };
}

/**
 * The preemptions of ONE order, out of a movement report: those after `since` whose pre-empted
 * order is `mine` (same issuer) — or, for an older keeper that does not report the pre-empted
 * order's origin, any non-self preemption of a walk to `to`.
 */
export function preemptionsOf(report, { mine = null, to = null, since = 0 } = {}) {
  const all = [...(report?.preemptions ?? []), report?.last_preempted].filter(Boolean);
  const seen = new Set(), out = [];
  for (const r of all) {
    if (!(Number(r.at) >= since) || r.self_cancel) continue;
    const key = `${r.at}|${r.by_label}`;
    if (seen.has(key)) continue;
    const p = r.preempted;
    const ours = p?.origin && mine ? sameIssuer(p.origin, mine)
      : to != null && p?.to != null && Number(p.to) === Number(to);
    if (!ours || (mine && sameIssuer(r.by, mine))) continue;
    seen.add(key); out.push(r);
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * WILL THIS KEEPER'S POSTURE FIGHT THE WALK? A character in `survive` (or farm) mode with an
 * assigned room that is not the destination has a keeper that will steer it home whenever a
 * survival rung hands the body back mid-walk. A claim takes work and movement, not survival, so
 * this is a WARNING and a recorded cause, never a silent change of orders. Returns a sentence or null.
 */
export function postureConflict(status, to) {
  const st = status?.autopilot_status ?? status;
  if (!st || to == null) return null;
  const pol = st.policy ?? {};
  const assigned = pol.assignedRoom ?? st.assigned_room ?? null;
  const confine = Array.isArray(pol.confineRooms) ? pol.confineRooms.map(Number) : null;
  const mode = st.mode ?? null;
  const bits = [];
  if (assigned != null && Number(assigned) !== Number(to))
    bits.push(`its assigned room is ${assigned}${mode ? ` (mode ${mode})` : ''}, so a survival rung that ` +
              'hands the body back mid-walk steers it toward that room, not this one');
  if (confine?.length && !confine.includes(Number(to)))
    bits.push(`it is confined to ${confine.join('/')}, which does not include ${to}`);
  return bits.length ? `the keeper's posture will fight a walk to ${to}: ${bits.join('; ')}` : null;
}
