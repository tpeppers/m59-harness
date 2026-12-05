// MOVE A GROUP OF CHARACTERS THROUGH A CHAIN OF WAYPOINTS, TIMED BACKWARDS FROM A DEADLINE.
//
// The planner half of `tools/fleetscripts/group-walk.mjs`: pure functions for the schedule, the stand squares, the
// single-file order and the straggler rule, plus a small IN-PROCESS coordinator (barriers, a FIFO relay, pacing) that
// the group's `verify` steps share. It imports no broker and opens no socket, so all of it is tested offline
// (tools/m59-groupwalk-test.mjs).
//
// WHY A GROUP NEEDS ITS OWN PLANNER. FleetScript runs every agent's step list in parallel in one process and nothing
// synchronizes them but a named mutex (`gate`), which serializes one body and is not a barrier. The 2026-12-04 06:05Z
// Ukgoth batch (four bodies, one meld) lost three melds to exactly the gaps this fills:
//   * bodies aimed at ONE point (the relic stage) and blocked each other there (`object_blocked`) -- so every waypoint
//     hands each body its OWN stand square, at least a body-width apart (assignSlots / railSlots);
//   * one body missed the hour (`ukgoth_gate_order_interrupted`) -- so the schedule is worked BACKWARDS from the
//     deadline and a run that cannot make it is refused before it starts, naming the largest group that still fits
//     (planSchedule / maxBodiesFor);
//   * a stage run in one process and a meld run in another let the keeper settle the body onto its posting between
//     them ("movement cancelled by a newer command") -- so ONE fleetScript run holds every body from muster to the
//     end, and the barriers below exist only inside that process.
//
// UNITS. Every point here is in CLIENT units (1024 to a square; row is y, col is x; docs/m59-coordinates.md). A
// square is `{row, col}`, 1-based; its centre is ((col-1)*1024+512, (row-1)*1024+512).

export const SQUARE = 1024;
/** MIN_NOMOVEON: a body blocks a move that would end within 256 client units of it (m59-roo.mjs). */
export const BODY_RADIUS = 256;
/** Two bodies queued along a rail: past the blocking radius with margin. */
export const MIN_RAIL_GAP = 384;
/** Two bodies waiting on open floor: a square apart, so neither stands in the other's step. */
export const MIN_OPEN_GAP = SQUARE;
/** The largest group one run takes (the keeper's rail convoy admits 25). */
export const MAX_GROUP = 20;
/** Conservative in-room walking speed, squares per second, when no receipt says better. */
export const DEFAULT_SQUARES_PER_S = 0.85;
/** Extra time for any declared rail jump on a leg. */
export const JUMP_MS = 2000;

// ------------------------------------------------------------------ geometry helpers (pure)
export const squareCentre = ({ row, col }) => ({ x: (col - 1) * SQUARE + SQUARE / 2, y: (row - 1) * SQUARE + SQUARE / 2 });
export const squareOf = ({ x, y }) => ({ row: Math.floor(y / SQUARE) + 1, col: Math.floor(x / SQUARE) + 1 });
export const sqName = (p) => { const s = Number.isFinite(p?.row) ? p : squareOf(p); return `r${s.row}c${s.col}`; };
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** A point from `{row,col}` or `{x,y,units:'client'}`; a bare {x,y} without units is refused (docs/m59-coordinates.md). */
export function toPoint(p) {
  if (!p || typeof p !== 'object') throw TypeError(`not a point: ${JSON.stringify(p)}`);
  if (Number.isInteger(p.row) && Number.isInteger(p.col)) return { ...squareCentre(p), row: p.row, col: p.col };
  if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
    if (p.units !== 'client') throw TypeError(`a fine point must say units:'client' (got ${JSON.stringify(p)})`);
    return { x: p.x, y: p.y, ...squareOf(p) };
  }
  throw TypeError(`not a point: ${JSON.stringify(p)}`);
}
export function parseSquare(s) {
  if (s && typeof s === 'object') return { row: s.row, col: s.col };
  const m = /^r(\d+)c(\d+)$/i.exec(String(s ?? '').trim());
  if (!m) throw Error(`not a square: ${JSON.stringify(s)} (want rNcM)`);
  return { row: Number(m[1]), col: Number(m[2]) };
}
/** Every square in the Chebyshev box of radius `within` around `{row,col}` (the shape TryActivate checks). */
export function boxSquares({ row, col, within }) {
  const out = [];
  for (let r = row - within; r <= row + within; r++) for (let c = col - within; c <= col + within; c++) out.push({ row: r, col: c });
  return out;
}

// ------------------------------------------------------------------ the deadline and the clock
/**
 * A deadline as epoch ms. `{at}` is absolute; `{gameHour, offsetMs}` is the NEXT start of that game hour (an hour
 * already under way counts as current only when `current: true`) plus an offset, from the injected clock helper
 * (m59-dayclock nextGameHourStart, passed in so this module stays pure).
 */
export function resolveDeadline(deadline, { now = Date.now(), nextHourStart = null } = {}) {
  if (Number.isFinite(deadline)) return deadline;
  if (Number.isFinite(deadline?.at)) return deadline.at;
  if (Number.isInteger(deadline?.gameHour)) {
    if (typeof nextHourStart !== 'function') throw Error('a game-hour deadline needs the clock (nextHourStart)');
    return nextHourStart(deadline.gameHour, now, { current: !!deadline.current }) + (Number(deadline.offsetMs) || 0);
  }
  throw Error(`not a deadline: ${JSON.stringify(deadline)}`);
}

// ------------------------------------------------------------------ how long a leg takes
/**
 * One body's p90-ish duration for a leg, in ms.
 *   {kind:'hop', p90Ms}                         a room hop (travel_estimate's p90 -- 2->599 is 22.2 s, 38->2 12.1 s)
 *   {kind:'room', squares, medianMs?, jumps?}   an in-room walk: a receipt median if there is one, otherwise the path
 *                                               length at a conservative 0.85 squares/s; +2 s per declared jump
 *   {kind:'fixed', ms}                          anything else the caller measured
 */
export function legEstimate(leg = {}) {
  const jumps = (Number(leg.jumps) || 0) * JUMP_MS;
  if (leg.kind === 'hop') {
    if (!Number.isFinite(leg.p90Ms)) throw Error('a hop leg needs p90Ms (travel_estimate)');
    return Math.ceil(leg.p90Ms) + jumps;
  }
  if (leg.kind === 'room') {
    if (Number.isFinite(leg.medianMs)) return Math.ceil(leg.medianMs) + jumps;
    if (!Number.isFinite(leg.squares)) throw Error('a room leg needs squares or medianMs');
    return Math.ceil((leg.squares / (leg.squaresPerS ?? DEFAULT_SQUARES_PER_S)) * 1000) + jumps;
  }
  if (leg.kind === 'fixed' && Number.isFinite(leg.ms)) return Math.ceil(leg.ms);
  throw Error(`unknown leg kind: ${JSON.stringify(leg)}`);
}

/**
 * THE SCHEDULE, WORKED BACKWARDS FROM THE DEADLINE.
 *
 *   legs: [{ id, ms, departGapMs = 0, slackMs = 0 (a margin AFTER this leg), serial? : { cycleMs, tailMs = 0, reserveMs = 0 } }]
 *   bodies: N
 *   deadlineAt: when the LAST leg must be finished, before `marginMs` is taken off ("no harm a minute early")
 *
 * The last leg ends at `deadlineAt - marginMs`. A leg walked single file takes `ms + (N-1)*departGapMs` (the tail
 * of the file); a SERIAL leg (a relay: one body at a time through a scarce place) takes `N*cycleMs + tailMs + reserveMs`
 * (the last body's own walk after its turn, and room for turns that overrun their cycle -- a turn that fails holds
 * the scarce place longer than one that works, and without a reserve every overrun is paid by the END of the file). Each leg starts that long before it ends, and ends its own `slackMs` before
 * the next leg starts (T_end[k] = T_start[k+1] - slackMs[k]). Body i departs leg k at `start[k] + i*departGapMs` (serial: `start + i*cycleMs`).
 *
 * `latestMusterAt` is the start of leg 0; `fits` is `now <= latestMusterAt`. A run that does not fit is REFUSED by
 * the caller, never run late -- arriving early is free, because the next barrier simply waits.
 */
export function planSchedule({ legs, bodies, deadlineAt, marginMs = 60_000, now = Date.now() }) {
  const N = Math.max(1, Math.floor(Number(bodies) || 0));
  if (!Array.isArray(legs) || !legs.length) throw Error('a schedule needs at least one leg');
  if (!Number.isFinite(deadlineAt)) throw Error('a schedule needs a deadline');
  const out = new Array(legs.length);
  let next = deadlineAt - marginMs;
  for (let k = legs.length - 1; k >= 0; k--) {
    const leg = legs[k];
    const end = k === legs.length - 1 ? next : next - Math.max(0, Number(leg.slackMs) || 0);
    const ms = Math.max(0, Math.ceil(Number(leg.ms) || 0));
    const gap = Math.max(0, Number(leg.departGapMs) || 0);
    const serial = leg.serial ? { cycleMs: Math.max(0, Number(leg.serial.cycleMs) || 0), tailMs: Math.max(0, Number(leg.serial.tailMs) || 0),
                                  reserveMs: Math.max(0, Number(leg.serial.reserveMs) || 0) } : null;
    const durationMs = serial ? ms + N * serial.cycleMs + serial.tailMs + serial.reserveMs : ms + (N - 1) * gap;
    const start = end - durationMs;
    const step = serial ? serial.cycleMs : gap;
    out[k] = { id: leg.id ?? `leg${k}`, start, end, durationMs, ms, departGapMs: step, serial: !!serial,
               depart: Array.from({ length: N }, (_, i) => start + i * step) };
    next = start;
  }
  const latestMusterAt = out[0].start;
  return { bodies: N, deadlineAt, marginMs, now, legs: out, latestMusterAt, slackMs: latestMusterAt - now,
           fits: now <= latestMusterAt, finishAt: deadlineAt - marginMs };
}
/** The largest group (<= max) whose schedule still fits at `now`; 0 when not even one body does. */
export function maxBodiesFor({ legs, deadlineAt, marginMs = 60_000, now = Date.now(), max = MAX_GROUP }) {
  let best = 0;
  for (let n = 1; n <= max; n++) if (planSchedule({ legs, bodies: n, deadlineAt, marginMs, now }).fits) best = n; else break;
  return best;
}

// ------------------------------------------------------------------ who walks first
/**
 * SINGLE FILE. Front of the file: the body nearest the next leg's head (so nobody walks through anybody); ties to
 * the highest health. Holders of a SCARCE item (`scarce > 0`: a relic of Qor) are then spread evenly through the
 * file rather than bunched at the front, so a failure near the front does not strand every key behind it.
 *
 *   bodies: [{ agent, pos?: {x,y}, health?: 0..1, scarce?: n }]   head: {x,y} | null
 */
export function orderSingleFile(bodies, { head = null, spreadScarce = true } = {}) {
  const d = b => (head && b.pos && Number.isFinite(b.pos.x)) ? dist(b.pos, head) : Infinity;
  const sorted = [...bodies].sort((a, b) => (d(a) - d(b)) || ((b.health ?? 0) - (a.health ?? 0)) || String(a.agent).localeCompare(String(b.agent)));
  if (!spreadScarce) return sorted.map(b => b.agent);
  const holders = sorted.filter(b => (b.scarce ?? 0) > 0), others = sorted.filter(b => !((b.scarce ?? 0) > 0));
  if (!holders.length || !others.length) return sorted.map(b => b.agent);
  const N = sorted.length, H = holders.length, out = new Array(N).fill(null);
  for (let j = 0; j < H; j++) out[Math.floor((j * N) / H)] = holders[j];
  let o = 0;
  for (let i = 0; i < N; i++) if (!out[i]) out[i] = others[o++];
  return out.map(b => b.agent);
}

// ------------------------------------------------------------------ where each body stands
/**
 * A DISTINCT STAND SQUARE FOR EACH BODY. Candidates are taken in the order given (or nearest/farthest from `from`),
 * skipping any within `minGap` of one already taken, any on an `exclude` point (the stage, the stone, a pinch) or
 * within `excludeRadius` of one, and any `standable(point)` refuses (the caller's geometry: floor at the fine centre,
 * same floor component as the waypoint). Returns `{ ok, slots, short, why }`; `ok` only when `count` were found.
 */
export function assignSlots(candidates, count, { minGap = MIN_OPEN_GAP, exclude = [], excludeRadius = BODY_RADIUS * 2,
                                                  standable = null, from = null, farthestFirst = false, fits = null } = {}) {
  let pts = candidates.map(toPointLoose);
  if (from) { const f = toPointLoose(from); pts = pts.map((p, i) => ({ p, i, d: dist(p, f) }))
    .sort((a, b) => (farthestFirst ? b.d - a.d : a.d - b.d) || a.i - b.i).map(x => x.p); }
  const ex = exclude.map(toPointLoose), slots = [];
  for (const p of pts) {
    if (slots.length >= count) break;
    if (ex.some(e => dist(e, p) < excludeRadius)) continue;
    if (slots.some(s => dist(s, p) < minGap)) continue;
    if (typeof standable === 'function' && !standable(p)) continue;
    // A SET-LEVEL TEST LAST (the expensive one): may this point join the slots already chosen? The muster's lane
    // check -- with a body on every chosen square, can every one of them still be walked to from every landing.
    if (typeof fits === 'function' && !fits(slots, p)) continue;
    slots.push(p);
  }
  const ok = slots.length >= count;
  return { ok, slots, short: Math.max(0, count - slots.length),
           why: ok ? null : `only ${slots.length} of ${count} stand squares fit (min gap ${minGap}, ${ex.length} excluded)` };
}
function toPointLoose(p) {
  if (Number.isInteger(p?.row) && Number.isInteger(p?.col) && !Number.isFinite(p?.x)) return { ...squareCentre(p), row: p.row, col: p.col };
  if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return { x: p.x, y: p.y, ...squareOf(p), ...(p.index != null ? { index: p.index } : {}) };
  throw TypeError(`not a point: ${JSON.stringify(p)}`);
}
/**
 * QUEUE SLOTS ALONG A RAIL, behind its head. Starting at `fromIndex` and walking back toward the rail's start, take
 * a point whenever it is at least `minGap` from the previous slot and `headGap` from the `head` (the exclusive
 * point: the stage). Slot 1 is the front of the queue. Each slot carries its rail `index`, so the body can be walked down the
 * rail's suffix from it.
 */
export function railSlots(rail, { fromIndex = rail.length - 1, count, minGap = MIN_RAIL_GAP * 1.25, headGap = minGap, head = null, standable = null } = {}) {
  const slots = [], h = head ?? rail[rail.length - 1];
  for (let i = Math.min(fromIndex, rail.length - 1); i >= 0 && slots.length < count; i--) {
    const p = { x: rail[i].x, y: rail[i].y, index: i };
    if (dist(p, h) < headGap) continue;
    if (slots.length && dist(p, slots.at(-1)) < minGap) continue;
    if (typeof standable === 'function' && !standable(p)) continue;
    slots.push({ ...p, ...squareOf(p) });
  }
  const ok = slots.length >= count;
  return { ok, slots, short: Math.max(0, count - slots.length), why: ok ? null : `the rail holds only ${slots.length} of ${count} queue slots` };
}

// ------------------------------------------------------------------ stragglers
/**
 * WHAT A BARRIER DOES NOW.
 *   barrier: { min: count | fraction(0..1], deadlineAt, onTimeout: 'proceed'|'abort', stragglers: 'drop'|'wait' }
 *   arrived, dropped: arrays (or Sets) of agents; expected: every agent in the group
 * -> { verdict: 'wait'|'proceed'|'abort', drop: [agents], why }
 * Everyone accounted for (arrived or dropped) proceeds at once. Before the deadline the barrier waits. After it, a
 * quorum proceeds and the missing are dropped (`stragglers:'drop'`) or left to catch up (`'wait'`); without a quorum
 * it aborts, or proceeds anyway with whoever is there when `onTimeout:'proceed'` -- never with nobody.
 */
export function stragglerDecision({ arrived = [], dropped = [], expected = [], now = Date.now(), barrier = {} }) {
  const arr = new Set(arrived), drp = new Set(dropped);
  const missing = [...expected].filter(a => !arr.has(a) && !drp.has(a));
  const present = [...expected].filter(a => arr.has(a) && !drp.has(a)).length;
  const live = expected.length - drp.size;
  const min = barrier.min == null ? 1 : (barrier.min > 0 && barrier.min <= 1 && !Number.isInteger(barrier.min))
    ? Math.ceil(barrier.min * expected.length) : Math.floor(barrier.min);
  const quorum = Math.max(1, Math.min(min, Math.max(1, live)));
  if (!missing.length) return present >= 1 ? { verdict: 'proceed', drop: [], why: 'everyone accounted for' }
                                           : { verdict: 'abort', drop: [], why: 'every body dropped out' };
  if (!(now >= barrier.deadlineAt)) return { verdict: 'wait', drop: [], why: `${missing.length} still coming` };
  if (present >= quorum)
    return { verdict: 'proceed', drop: barrier.stragglers === 'wait' ? [] : missing,
             why: `deadline passed with ${present}/${expected.length} present (quorum ${quorum})` };
  if (barrier.onTimeout === 'proceed' && present >= 1)
    return { verdict: 'proceed', drop: barrier.stragglers === 'wait' ? [] : missing, why: `deadline passed below quorum (${present}/${quorum}); proceeding as told` };
  return { verdict: 'abort', drop: [], why: `deadline passed with ${present}/${expected.length} present, quorum ${quorum}` };
}

// ------------------------------------------------------------------ printing
const fmt = (t, tz) => new Date(t).toLocaleTimeString('en-GB', { timeZone: tz, hour12: false });
export const utc = t => new Date(t).toISOString().slice(11, 19) + 'Z';
export const pacific = t => fmt(t, 'America/Los_Angeles') + ' PT';
const rel = (t, ref) => { const s = Math.round((t - ref) / 1000); const a = Math.abs(s); return `${s < 0 ? '-' : '+'}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`; };
/** The dry-run table: every leg's window in UTC and Pacific, relative to the deadline. */
export function formatSchedule(plan, { label = 'deadline', ref = plan.deadlineAt, agents = null } = {}) {
  const lines = [`${label}: ${utc(plan.deadlineAt)} (${pacific(plan.deadlineAt)}), finish by ${utc(plan.finishAt)} (margin ${Math.round(plan.marginMs / 1000)} s)`,
    `bodies: ${plan.bodies}; latest muster ${utc(plan.latestMusterAt)} (${pacific(plan.latestMusterAt)}, ${rel(plan.latestMusterAt, ref)}); ` +
    `slack now ${Math.round(plan.slackMs / 1000)} s -> ${plan.fits ? 'FITS' : 'DOES NOT FIT'}`];
  for (const l of plan.legs) {
    lines.push(`  ${String(l.id).padEnd(10)} ${utc(l.start)} -> ${utc(l.end)}  (${rel(l.start, ref)} .. ${rel(l.end, ref)}, ` +
      `${Math.round(l.durationMs / 1000)} s${l.serial ? `, serial every ${Math.round(l.departGapMs / 1000)} s` : l.departGapMs ? `, ${Math.round(l.departGapMs / 1000)} s apart` : ''})`);
    if (agents && (l.serial || l.departGapMs)) lines.push('             ' + l.depart.map((t, i) => `${agents[i] ?? '#' + i}@${utc(t)}`).join(' '));
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------ the in-process coordinator
/**
 * ONE RUN'S SHARED STATE: the shadow-rift `RUN` pattern, as a library. Valid only inside ONE fleetScript process --
 * a barrier in a second process would wait for ever, which is why group-walk refuses to be split.
 *
 *   const g = createGroupRun(key, agents, { now, sleep, stopRequested })
 *   g.arrive(wp, agent)            this body reached waypoint `wp`
 *   g.drop(agent, reason)          this body is out of the group; wakes every barrier, frees its slot and turn
 *   await g.barrier(wp, agent, b)  -> { verdict, drop, why } (stragglerDecision, re-asked on every change)
 *   await g.waitUntil(t, agent)    sleep to a wall-clock time; ends early on the stop file or a `.next` skip -- a skip
 *                                  is the GROUP's: every body waiting when it is seen ends its wait, not only the one
 *                                  that happened to consume the file
 *   await g.turn(key, agent, opts) FIFO relay: resolves when it is this body's turn (`order` set by setOrder)
 *   g.release(key, agent)          the current turn-holder is clear; the next may start
 *   g.requeue(key, agent)          the holder gives its turn up unfinished and goes to the back of the line
 *   await g.paced(key, gapMs)      reserve the next moment at least `gapMs` after the last one (a speech)
 */
export function createGroupRun(key, agents, { now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)),
                                              stopRequested = () => false, skipRequested = () => false, pollMs = 1000,
                                              runId = null } = {}) {
  const listeners = new Set();
  const changed = () => { for (const f of [...listeners]) f(); };
  const wake = (ms) => new Promise(resolve => {
    let t = null; const done = () => { listeners.delete(done); resolve(); };
    listeners.add(done); t = sleep(Math.max(0, Math.min(ms, pollMs))); Promise.resolve(t).then(done);
  });
  const g = {
    key, agents: [...agents], arrived: new Map(), dropped: new Map(), slots: new Map(), roleOf: new Map(),
    order: [...agents], turns: new Map(), pace: new Map(), log: [], stopped: null, data: {},
    now, sleep, runId, bornAt: now(), skipAt: null, begun: new Set(), ended: new Set(),
    note(agent, what) { g.log.push({ at: now(), agent, what }); },
    setOrder(order) { g.order = [...order]; changed(); },
    indexOf(agent) { const i = g.order.indexOf(agent); return i < 0 ? g.agents.indexOf(agent) : i; },
    arrive(wp, agent) { if (!g.arrived.has(wp)) g.arrived.set(wp, new Set()); g.arrived.get(wp).add(agent); changed(); },
    has(wp, agent) { return !!g.arrived.get(wp)?.has(agent); },
    drop(agent, reason) {
      if (g.dropped.has(agent)) return false;
      g.dropped.set(agent, String(reason ?? 'dropped')); g.note(agent, `dropped: ${reason}`);
      for (const [, t] of g.turns) if (t.holder === agent) { t.holder = null; t.done.add(agent); }
      changed(); return true;
    },
    live() { return g.agents.filter(a => !g.dropped.has(a)); },
    stop(why) { if (!g.stopped) { g.stopped = String(why ?? 'stopped'); changed(); } },
    checkStop() { if (!g.stopped && stopRequested(g)) g.stop('stop file'); return g.stopped; },
    /** A `.next` skip seen by any body ends every wait that began at or before it. */
    checkSkip() { if (skipRequested(g)) { g.skipAt = now(); g.note(null, 'skip'); changed(); } return g.skipAt; },
    /** Every body has run its last step, or never began and was dropped: the run is over and may be forgotten. */
    finished() { return g.agents.every(a => g.ended.has(a) || (g.dropped.has(a) && !g.begun.has(a))); },
    async barrier(wp, agent, spec = {}) {
      if (agent) g.arrive(wp, agent);
      const deadlineAt = typeof spec.deadlineAt === 'function' ? spec.deadlineAt(g) : (spec.deadlineAt ?? Infinity);
      for (;;) {
        if (g.checkStop()) return { verdict: 'abort', drop: [], why: g.stopped };
        if (agent && g.dropped.has(agent)) return { verdict: 'abort', drop: [], why: `dropped: ${g.dropped.get(agent)}` };
        const d = stragglerDecision({ arrived: [...(g.arrived.get(wp) ?? [])], dropped: [...g.dropped.keys()],
                                      expected: g.agents, now: now(), barrier: { ...spec, deadlineAt } });
        if (d.verdict !== 'wait') { for (const a of d.drop) g.drop(a, `straggler at ${wp}`); return d; }
        await wake(Number.isFinite(deadlineAt) ? deadlineAt - now() : pollMs);
      }
    },
    async waitUntil(t, agent = null, { since = now() } = {}) {
      for (;;) {
        if (g.checkStop()) return { ok: false, why: g.stopped };
        if (agent && g.dropped.has(agent)) return { ok: false, why: `dropped: ${g.dropped.get(agent)}` };
        if (now() >= t) return { ok: true };
        g.checkSkip();
        if (g.skipAt != null && g.skipAt >= since) return { ok: true, skipped: true };
        await wake(t - now());
      }
    },
    /** FIFO turns in `g.order`, skipping dropped bodies. `ready(g)` may add a condition (the stage is empty...). */
    async turn(key, agent, { ready = null, notBefore = 0, lateAfter = null } = {}) {
      if (!g.turns.has(key)) g.turns.set(key, { holder: null, done: new Set(), startedAt: [] });
      const t = g.turns.get(key);
      for (;;) {
        if (g.checkStop()) return { ok: false, why: g.stopped };
        if (g.dropped.has(agent)) return { ok: false, why: `dropped: ${g.dropped.get(agent)}` };
        const next = g.order.find(a => !g.dropped.has(a) && !t.done.has(a));
        // A BODY THAT NEVER CAME DOES NOT HOLD THE LINE. Asked by the bodies waiting behind it (the late one is not
        // waiting here at all): `lateAfter(next, g)` names a reason, and the late body is dropped from the relay.
        if (next && next !== agent && t.holder == null && typeof lateAfter === 'function') {
          const why = lateAfter(next, g);
          if (why) { g.drop(next, why); continue; }
        }
        const nb = typeof notBefore === 'function' ? notBefore(g) : notBefore;
        if (next === agent && t.holder == null && now() >= nb && (!ready || await ready(g))) {
          t.holder = agent; t.startedAt.push({ agent, at: now() }); changed();
          return { ok: true, index: t.startedAt.length - 1 };
        }
        await wake(now() < nb ? nb - now() : pollMs);
      }
    },
    /**
     * TO THE BACK OF THE LINE, NOT OUT OF IT: the holder gives the turn up without finishing it, and is moved behind
     * every body still waiting, so the next may go while this one mends (t12 at his turn, keeper_recovery_active,
     * 2026-12-05 02:05Z and 04:05Z). It waits its turn again with `turn`.
     */
    requeue(key, agent) {
      const t = g.turns.get(key);
      if (t && t.holder === agent) t.holder = null;
      g.order = [...g.order.filter(a => a !== agent), agent]; g.note(agent, `requeued at ${key}`);
      changed();
    },
    release(key, agent) {
      const t = g.turns.get(key); if (!t) return;
      t.done.add(agent); if (t.holder === agent) t.holder = null; changed();
    },
    turnHolder(key) { return g.turns.get(key)?.holder ?? null; },
    async paced(key, gapMs) {
      for (;;) {
        if (g.checkStop()) return { ok: false, why: g.stopped };
        const last = g.pace.get(key) ?? -Infinity, t = now();
        if (t >= last + gapMs) { g.pace.set(key, t); return { ok: true, at: t, sinceLastMs: t - last }; }
        await wake(last + gapMs - t);
      }
    },
  };
  return g;
}

/**
 * Runs keyed by name AND INVOCATION, so every body's steps in one fleetScript run find the same coordinator and the
 * next run never does. The REPL runs scripts in-process, so a coordinator keyed by name alone outlived its run: a
 * trip refused as "too early" was still stopped when the same line was typed again half an hour later, and every
 * body failed its preflight with the old reason (review, 2026-12-04). `runId` names the invocation (invocationId).
 */
const RUNS = new Map();
const runKey = (key, runId) => runId == null ? String(key) : `${key}#${runId}`;
export function groupRun(key, agents, opts = {}) {
  const rk = runKey(key, opts.runId);
  const g = RUNS.get(rk);
  if (g && !g.finished() && g.agents.length === agents.length && agents.every(a => g.agents.includes(a))) return g;
  const fresh = createGroupRun(key, agents, opts); RUNS.set(rk, fresh); return fresh;
}
export const forgetRun = (key, runId = null) => RUNS.delete(runKey(key, runId));
/**
 * ONE ID PER INVOCATION. The runner calls a script's `steps` once per body (and again for its preflight samples), each
 * with a fresh params object but the SAME agents array, so that array's identity is what one invocation shares. A
 * token that is not an object (a test calling steps by hand with a string) gets no id, and the run is keyed by name.
 */
const INVOCATIONS = new WeakMap();
let invocationSeq = 0;
export function invocationId(token) {
  if (!token || typeof token !== 'object') return null;
  if (!INVOCATIONS.has(token)) INVOCATIONS.set(token, `${Date.now().toString(36)}-${++invocationSeq}`);
  return INVOCATIONS.get(token);
}
