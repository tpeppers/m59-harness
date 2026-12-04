// #movement: CHECKED CROSSING OVERRIDES — a hop the ordinary exit walk cannot take, and the
// procedure that takes it instead, looked up by Session.travel on every hop.
//
// WHY A TABLE AND NOT A FLEETSCRIPT. Seafarer's Peak (515) was reachable only by running
// `mana-node node=peak`, which knew the checked 516 -> 515 north-ledge entry and the 515 return
// rail. An ordinary `travel 515` planned 516>515 correctly and then walked at a coarse anchor
// that straddles two shelves; a journey OUT of 515 from the stone started inside a pocket the
// room-level exit walk cannot leave. Operator, 2026-12-04: "I'd like to just be able to give a
// movement order to the node and have whatever fixes/improvements take over from the background
// as a routing exception/override." So the procedure lives HERE, keyed by the hop, and every
// journey — broker `travel`, a fleetscript `walk`, the keeper's own relocation, a resumed
// journey after a survival pause — takes it without anybody remembering to.
//
// THREE KINDS, AND WHAT EACH PROMISES TO TRAVEL:
//   entry   — the procedure crosses the boundary itself. `crossed: true` means the body is now in
//             `to`; travel re-plans from there exactly as after any hop.
//   outlet  — the procedure walks the body to a STAGE inside `from` from which the ordinary exit
//             walk is known to work (`staged: true`); travel then crosses by its ordinary means.
//             It is skipped when the body already stands in the stage.
//   destination — on arrival in `room` with `arriveAt` inside `box`, walk the last part with the
//             room's checked node route. Arrival in the ROOM is still arrival; this only adds
//             the square the caller asked for.
//
// WHAT AN OVERRIDE MAY NOT DO. It is movement, not survival: it runs under the journey's own
// movement generation, so a keeper rung (play_dead, shelter, flee) that cancels movement cancels
// it, and the journey suspends and resumes exactly as an ordinary hop would — which is the fix for
// the first Peak failure class, where a one-shot script was cancelled by the keeper's own
// play_dead at 516 r39c4 and simply gave up. It never waives a guard, never sends an unproved
// move (every leg goes through walkCheckedRail / runNodeRoute and their native checks), and a
// failure is reported with its procedure's own reason rather than retried by travel.
//
// ADDING A NODE (or any special doorway). Append a row: `from`, `to`, `kind`, `node` (a key of
// m59-node-objectives) or `run` (an async (session, opts) procedure), a `why` naming the incident
// and an `evidence` path. A row whose procedure does not exist is refused at lookup, loudly.
import {nodeObjective} from './m59-node-objectives.mjs';

export const CROSSING_OVERRIDES = Object.freeze([
  Object.freeze({
    id: 'peak-entry', kind: 'entry', from: 516, to: 515, node: 'peak', procedure: 'peak-north-ledge',
    budgetMs: 600000,
    why: "The Hills' r1c19 anchor straddles two shelves; the checked cut to the published north " +
         'opening r1c20 is the only entry that has landed (Waldorf, Zoot, Beaker, Bunsen 2026-12-03/04).',
    evidence: 'tools/m59-peak-node-entry.mjs; substrate/node-tours/node-peak-*.json',
  }),
  Object.freeze({
    id: 'peak-outlet', kind: 'outlet', from: 515, to: 516, node: 'peak', procedure: 'node-return',
    budgetMs: 300000,
    why: 'The stone is reached by two one-way declared falls; walking out is the committed return ' +
         'rail to r50c31, after which an ordinary exit walk crosses (receipts node-peak-*-t5/t6/t17 mode=return).',
    evidence: 'substrate/m59-peak-node-rails.json (return); docs/reproductions/peak-falls-2026-11-12.json',
  }),
  Object.freeze({
    id: 'peak-stone', kind: 'destination', room: 515, node: 'peak', procedure: 'node-approach',
    budgetMs: 600000,
    why: 'The meld box at r20c17 is above two declared falls; an ordinary walk_to falls short.',
    evidence: 'substrate/m59-peak-node-rails.json (approach)',
  }),
]);

const box = (node) => {
  const o = nodeObjective(node);
  return o ? { room: Number(o.room), row: o.target.row, col: o.target.col, within: Number(o.target.range ?? 2) } : null;
};

export function crossingOverrideFor(from, to, { table = CROSSING_OVERRIDES } = {}) {
  const row = table.find(o => o.kind !== 'destination' && Number(o.from) === Number(from) && Number(o.to) === Number(to));
  if (!row) return null;
  if (!row.run && !(row.node && nodeObjective(row.node)))
    throw Error(`crossing override ${row.id} names no procedure`);
  return row;
}

// `at` is a square ({row, col}) in `room`. Only a square inside the node's meld box selects the
// node approach: a caller asking for some other square in 515 gets ordinary arrival.
export function destinationOverrideFor(room, at, { table = CROSSING_OVERRIDES } = {}) {
  if (!at || !Number.isFinite(Number(at.row)) || !Number.isFinite(Number(at.col))) return null;
  for (const row of table) {
    if (row.kind !== 'destination' || Number(row.room) !== Number(room)) continue;
    const b = row.box ?? box(row.node);
    if (b && Math.abs(Number(at.row) - b.row) <= b.within && Math.abs(Number(at.col) - b.col) <= b.within) return row;
  }
  return null;
}

// A node destination named by its key: `{ room, at }` for travel, or null.
export function nodeDestination(key) {
  const o = nodeObjective(String(key ?? '').trim().toLowerCase());
  if (!o || o.guestOnly) return null;
  const goal = o.approachGoal?.kind === 'square' ? o.approachGoal : o.target;
  return { node: o.key, room: Number(o.room), at: { row: goal.row, col: goal.col } };
}

const inSquareBox = (self, goal, within = 0) => !!self && !!goal &&
  Math.abs(self.row - goal.row) <= within && Math.abs(self.col - goal.col) <= within;

// Run one override row. `isInterrupted` is the journey's own cancellation test; the procedures
// also fence on the session's movement generation, so either source stops them.
//   -> { applied, id, kind, crossed?, staged?, reached?, skipped?, cancelled?, reason?, detail }
export async function runCrossingOverride(session, row, { isInterrupted = () => false, now = Date.now, deps = {} } = {}) {
  const base = { applied: true, id: row.id, kind: row.kind };
  const budget = Math.max(1000, Number(row.budgetMs) || 300000);
  const cancelled = () => isInterrupted();
  if (row.run) {
    const r = await row.run(session, { isInterrupted, deadline: now() + budget });
    return { ...base, ...r, cancelled: cancelled() || !!r?.cancelled };
  }
  const objective = nodeObjective(row.node);
  if (row.kind === 'entry') {
    const enter = deps.enter ?? (row.node === 'peak' ? (await import('./m59-peak-node-entry.mjs')).enterPeakFromHills : null);
    if (!enter) return { ...base, crossed: false, reason: 'crossing_override_without_entry_procedure' };
    const r = await enter(session, { deadline: now() + budget, isInterrupted }, deps.enterDeps ?? {});
    const crossed = r?.arrived === true && Number(session.world?.room?.num) === Number(row.to);
    return { ...base, crossed, cancelled: cancelled(), reason: crossed ? null : (r?.reason ?? 'crossing_override_failed'),
      detail: r && { reason: r.reason ?? null, exit: r.exit ?? null, landing: r.landing ?? null, stalls: r.stalls ?? [],
        crossed: r.crossed && { reason: r.crossed.reason ?? null, completed_aims: r.crossed.completed_aims ?? null,
          total_aims: r.crossed.total_aims ?? null, body_waits: r.crossed.body_waits ?? null, position: r.crossed.position ?? null,
          cancelled_by: r.crossed.cancelled_by_label ?? null } } };
  }
  const route = deps.route ?? (await import('./m59-node-acquire.mjs')).runNodeRoute;
  if (row.kind === 'outlet') {
    const stage = objective?.returnGoal;
    if (!stage) return { ...base, staged: false, reason: 'outlet_without_return_goal' };
    if (stage.kind === 'square' && inSquareBox(session.client?.self, stage, 0))
      return { ...base, staged: true, skipped: true, reason: null };
    const r = await route(session, { node: row.node, mode: 'return', maxMs: budget, isInterrupted });
    const staged = r?.arrived === true && r.status === 'returned';
    return { ...base, staged, cancelled: cancelled(), reason: staged ? null : (r?.reason ?? r?.status ?? 'outlet_failed'), detail: summarize(r) };
  }
  if (row.kind === 'destination') {
    const goal = objective?.approachGoal;
    if (goal?.kind === 'square' && inSquareBox(session.client?.self, goal, 0))
      return { ...base, reached: true, skipped: true, reason: null };
    const r = await route(session, { node: row.node, mode: 'approach', maxMs: budget, isInterrupted });
    const reached = r?.arrived === true;
    return { ...base, reached, cancelled: cancelled(), reason: reached ? null : (r?.reason ?? r?.status ?? 'destination_failed'), detail: summarize(r) };
  }
  return { ...base, reason: 'unknown_override_kind' };
}

// The journey log keeps what happened, not every waypoint.
const summarize = r => r && {
  status: r.status ?? null, reason: r.reason ?? null, position: r.position ?? null,
  events: (r.events ?? []).map(e => ({ kind: e.kind, reason: e.reply?.reason ?? e.plan?.reason ?? null,
    arrived: e.reply?.arrived ?? e.reply?.moved ?? e.plan?.ok ?? null })),
};
