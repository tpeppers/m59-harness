// THE UKGOTH MANA NODE FOR A GROUP: muster outside Castle Victoria, cross into Ukgoth (599) single file, queue on the
// relic plateau, cross the relic floor ONE BODY PER SPEECH BEFORE HOUR 0, wait on separate squares inside the meld
// box, and meld together at hour 0 + 5 s. Built on group-walk (tools/fleetscripts/group-walk.mjs); docs/m59-group-walk.md.
//
//   ukgoth-group-node agents=a,b,c,d dry=true                      the schedule and every body's reads; drives nothing
//   ukgoth-group-node agents=a,b,c,d [home=38] [window=next|<ISO>] [cycleMs=25000] [spares=2] [expectedGame=host:port]
//   ukgoth-group-node agents=<9..20 bodies> accept=long_box_wait   more than 8 waits up to ~10 min in the troll box
//
// THE ROUTE (the operator's A -> B -> C, 2026-12-04):
//   M  room 2, Outside Castle Victoria: a stand square each near the 599 door (r20c1); barrier, stragglers sent home
//   A  599 r2c27, the landing: the hop from room 2, single file, 10 s apart (r3c26 is 0.8 squares wide); nobody waits
//   B  599 plateau: a QUEUE SLOT each along the relic stage's own rail (gate.before), never the stage itself
//   -  the relay: in file order, one body walks onto the stage, its `approach` run is started FIRST and waits staged,
//      THEN one relic is spoken (by itself if it carries one, else by a carrier on the plateau), it crosses, and the
//      next body's turn begins once it is past gate.clear and at least cycleMs after the last turn (speeches >= 17 s
//      apart: a second speech inside the 10 s window does not extend the floor, i9.kod)
//   C  599 meld box, range(27,61,2): a distinct square each, off the stone, off the leg-2 approach and the outlet
//   *  hour 0 + 5 s: every box body melds from where it stands (m59-node-objectives: a body INSIDE the box needs no
//      floor window), 1 s apart; then `mode=return` 10 s apart through the r28c59 pinch to 589, and home
//
// WHY BEFORE HOUR 0. The speech works at any hour and from anywhere in the room (i9.kod SomeoneSaid checks only the
// words and the speaker's pack), and `mode=approach` skips the hour checks; only the meld needs the node, which
// exists for five real minutes. Crossing during the hour, one body per speech, fits about 7 bodies; crossing before it
// fits the group, and leaves the whole window for the melds.
//
// What the 06:05Z four-body batch taught (1 meld of 4) is built in rather than remembered: a stand square each (no
// object_blocked at the stage), one driver for the whole trip (no posting walk cancelling a staged body), the approach
// started before the speech (the proven order), a schedule worked back from the hour that refuses to start late, and a
// crosser that fails has its run ended -- never left alive to cross on a later window and strand itself on the lift.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { walk } from '../m59-fleetscript.mjs';
import { asAgents } from '../m59-fleetlib.mjs';
import { readAnchorMs, nextGameHourStart, gameHourAt, GAME_HOUR_MS } from '../m59-dayclock.mjs';
import { planSchedule, maxBodiesFor, legEstimate, orderSingleFile, assignSlots, railSlots, boxSquares, squareCentre,
         dist, sqName, formatSchedule, utc, pacific, invocationId, MAX_GROUP } from '../m59-groupwalk.mjs';
import { fineRecoveryInterruption } from '../m59-fine-recovery-gate.mjs';
import { isActiveRecoveryDecision } from '../m59-survival-decision.mjs';
import { compileGroupWalk, readPosition, readHealth, readPosture, receipt } from './group-walk.mjs';

export const UKGOTH = 599, OUTSIDE_CV = 2, OUTLET_ROOM = 589;
export const ENTRY = { row: 2, col: 27 };            // where the hop from room 2 lands
export const DOOR_IN_ROOM_2 = { row: 20, col: 1 };   // the 599 edge exit in room 2
export const STONE = { row: 27, col: 61 };
export const BOX = { ...STONE, within: 2 };
/** Squares a waiting body must not stand on: the stone, and the leg-2 approach / outlet path through the box. */
export const BOX_PATH = Object.freeze([{ row: 27, col: 61 }, { row: 27, col: 60 }, { row: 28, col: 59 }, { row: 29, col: 59 }]);
/** Stone Troll spawn squares at hour 0 (i9.kod): usable, but taken last. */
export const BOX_SPAWNS = Object.freeze([{ row: 28, col: 63 }, { row: 25, col: 61 }]);
export const BOX_ENTRY = { row: 29, col: 59 };
export const SPEECH = 'Qor the Vile';
export const SPEECH_GAP_MS = 17_000;     // the floor is fully back up ~16.3 s after a speech
export const STAGED_RADIUS = 48;         // the staged wait accepts a body within 48 client units of gate.stage
export const DEFAULT_MAX_BODIES = 8;     // more waits up to ~10 minutes in the box; accept=long_box_wait
/** A crosser has this long from the start of its turn to stand staged on the stage. */
export const STAGE_MS = 60_000;
/** Speech to "in the box" (receipts: ~44-46 s speech to meld-ready), with a little margin. */
export const CROSS_MS = 50_000;
/**
 * ONE APPROACH RUN'S WHOLE BUDGET: staged, the speech pace, the crossing. A run that outlives it is a body that
 * will not cross, and it is holding the stage; the old 150 s let a hurt body (which is never cancelled) hold the
 * relay for six cycles (review, 2026-12-04).
 */
export const APPROACH_MAX_MS = STAGE_MS + SPEECH_GAP_MS + CROSS_MS;
/**
 * THE LAST USEFUL SPEECH, counted back from the end of hour 0: the crossing (CROSS_MS), the walk from the box entry
 * to the body's own square with its reads (~25 s), and the meld itself (~16 s). A body spoken for later than this
 * spends a relic and reaches the box after the node has gone.
 */
export const LAST_SPEECH_BEFORE_END_MS = CROSS_MS + 25_000 + 16_000;
/** A meld that finds no node yet is asked again until this long after hour 0 (the hour tick is not to the second). */
export const MELD_RETRY_UNTIL_MS = 60_000;
/** Never `cancel_movement` a body under this fraction, or with an active keeper recovery, or whose state is unknown. */
export const CANCEL_SAFE_HEALTH = 0.8;
/** Leg estimates (2026-12-04): travel_estimate p90 2->599 22.2 s; r2c27 -> plateau checked cut 97.9 squares. */
export const ESTIMATES = Object.freeze({ musterMs: 180_000, hop: { kind: 'hop', p90Ms: 22_200 }, toPlateau: { kind: 'room', squares: 98 },
                                         hopGapMs: 10_000, plateauSlackMs: 60_000, boxWalkMs: 40_000 });

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
let RAILS = null;
/** gate.before / stage / clear from the committed rail book (client units). */
export function ukgothGate() {
  RAILS ??= JSON.parse(readFileSync(`${ROOT}substrate/m59-ukgoth-node-rails.json`, 'utf8'));
  return RAILS.gate;
}
const isRelic = i => /relic of qor/i.test(String(i?.name ?? ''));
export const relicsIn = items => (items ?? []).filter(isRelic).reduce((n, i) => n + Math.max(1, Number(i.amount) || 1), 0);
const inBox = p => p && p.room === UKGOTH && Math.abs(p.row - STONE.row) <= BOX.within && Math.abs(p.col - STONE.col) <= BOX.within;

/** Muster squares in room 2: a block west of centre, nearest the 599 door first. */
export function musterCandidates() {
  const out = [];
  for (let r = 17; r <= 24; r++) for (let c = 2; c <= 7; c++) out.push({ row: r, col: c });
  return out;
}
/** Box squares: off the path, the deepest from the entry first, the troll spawns last. */
export function boxCandidates() {
  const off = s => !BOX_PATH.some(p => p.row === s.row && p.col === s.col);
  const spawn = s => BOX_SPAWNS.some(p => p.row === s.row && p.col === s.col);
  const d = s => Math.max(Math.abs(s.row - BOX_ENTRY.row), Math.abs(s.col - BOX_ENTRY.col)) * 10 + Math.abs(s.row - BOX_ENTRY.row) + Math.abs(s.col - BOX_ENTRY.col);
  return boxSquares(BOX).filter(off).sort((a, b) => (spawn(a) - spawn(b)) || (d(b) - d(a)) || (a.row - b.row) || (a.col - b.col));
}
/** Queue slots on the stage's rail, slot 1 first (r50c42 at index 2432), 512 client units apart. */
export function queueSlots(count, gate = ukgothGate()) {
  return railSlots(gate.before, { fromIndex: gate.before.length - 1, count, minGap: 512, headGap: 1024, head: gate.stage });
}

/** The window: the next hour-0 start (or the first one at/after an ISO time), from the observed anchor. */
export function windowStart(window = 'next', { now = Date.now(), anchorMs = readAnchorMs() } = {}) {
  if (!window || window === 'next') return nextGameHourStart(0, now, anchorMs);
  const t = Date.parse(window);
  if (!Number.isFinite(t)) throw Error(`window must be "next" or an ISO time, got ${JSON.stringify(window)}`);
  return nextGameHourStart(0, t - 60_000, anchorMs);
}
/** The schedule's legs for this trip: muster, the hop, the walk to the plateau, the relay. Deadline = H0. */
/** One turn that runs its whole approach budget instead of a cycle: what the relay reserves for a failure. */
export const relayReserveMs = (cycleMs = 25_000) => Math.max(0, APPROACH_MAX_MS - cycleMs);
export function ukgothLegs({ cycleMs = 25_000 } = {}) {
  return [
    { id: 'muster', ms: ESTIMATES.musterMs },
    { id: 'A:hop', ms: legEstimate(ESTIMATES.hop), departGapMs: ESTIMATES.hopGapMs },
    { id: 'B:plateau', ms: legEstimate(ESTIMATES.toPlateau), slackMs: ESTIMATES.plateauSlackMs },
    { id: 'relay', ms: 0, serial: { cycleMs, tailMs: ESTIMATES.boxWalkMs, reserveMs: relayReserveMs(cycleMs) } },
  ];
}

/**
 * THE WHOLE TRIP, PLANNED FROM READS (pure, tested offline; the dry run prints it; the run uses the same numbers).
 *   reads: { agent: { room, row, col, x, y, health, relics, survival, piloted } }
 * -> { h0, plan, order, slots: {muster, queue, box}, speakers, relics, warnings, refusals, ok, maxBodies }
 */
export function planUkgothTrip({ agents, reads = {}, now = Date.now(), anchorMs = null, h0 = null, window = 'next',
                                  cycleMs = 25_000, marginMs = 60_000, spares = 2, minHealth = 0.6, accept = '',
                                  gate = null, standable = null } = {}) {
  agents = asAgents(agents);
  const warnings = [], refusals = [];
  h0 ??= windowStart(window, { now, anchorMs });
  if (cycleMs < 20_000) refusals.push(`cycleMs ${cycleMs} is under 20 s: a crossing is about 20 s at best and speeches must be >= ${SPEECH_GAP_MS / 1000} s apart`);
  const cap = String(accept).split(/[\s,]+/).includes('long_box_wait') ? MAX_GROUP : DEFAULT_MAX_BODIES;
  if (agents.length > cap) refusals.push(`${agents.length} bodies: more than ${DEFAULT_MAX_BODIES} wait up to ~${Math.round((agents.length * cycleMs) / 60000)} min in the box with hour-0 trolls; say accept=long_box_wait (max ${MAX_GROUP})`);
  // Who is fit to go: refused bodies are named, never silently dropped.
  const fit = [];
  for (const a of agents) {
    const r = reads[a] ?? {};
    const why = r.piloted ? 'a person is piloting it' : r.survival === false ? 'survival is switched off'
      : r.health != null && r.health < minHealth ? `health ${(r.health * 100).toFixed(0)}% under ${(minHealth * 100).toFixed(0)}%`
      : r.room == null && Object.keys(reads).length ? 'no position from look' : null;
    if (why) warnings.push(`${a}: left out -- ${why}`); else fit.push(a);
  }
  const N = fit.length;
  if (!N) refusals.push('no body is fit to go');
  // Relics: one speech per crossing (today's code crosses one body per speech), plus spares for a retry.
  const relics = Object.fromEntries(fit.map(a => [a, Number(reads[a]?.relics) || 0]));
  const held = Object.values(relics).reduce((x, y) => x + y, 0);
  if (Object.keys(reads).length && held < N) refusals.push(`${held} relic(s) of Qor for ${N} crossings: carry ${N - held} more, or run with ${Math.max(0, held)} bodies`);
  else if (Object.keys(reads).length && held < N + spares) warnings.push(`${held} relics for ${N} crossings: fewer than the ${spares} spare(s) a failed crossing would retry with`);
  // File order: health, relic holders spread through the file, nearest the room-2 door first when already there.
  const door = squareCentre(DOOR_IN_ROOM_2);
  const order = orderSingleFile(fit.map(a => ({ agent: a, health: reads[a]?.health ?? 0, scarce: relics[a],
    pos: reads[a]?.room === OUTSIDE_CV && Number.isFinite(reads[a]?.x) ? reads[a] : null })), { head: door });
  // Stand squares.
  const muster = assignSlots(musterCandidates(), N, { from: door, standable: standable?.muster ?? null });
  const queue = queueSlots(N, gate ?? ukgothGate());
  const box = assignSlots(boxCandidates(), N, { minGap: 1024, exclude: BOX_PATH, excludeRadius: 512, standable: standable?.box ?? null });
  for (const [what, s] of [['muster', muster], ['queue', queue], ['box', box]]) if (!s.ok) refusals.push(`${what}: ${s.why}`);
  // Speakers: a body that carries a relic speaks for itself; otherwise the carrier with the most to spare.
  const budget = { ...relics }, speakers = {};
  for (const a of order) {
    let s = budget[a] > 0 ? a : order.filter(x => x !== a && budget[x] > (order.indexOf(x) > order.indexOf(a) ? 1 : 0))
      .sort((x, y) => budget[y] - budget[x])[0] ?? null;
    speakers[a] = s; if (s) budget[s]--;
  }
  // The schedule, worked back from H0.
  const legs = ukgothLegs({ cycleMs });
  const plan = planSchedule({ legs, bodies: Math.max(1, N), deadlineAt: h0, marginMs, now });
  const maxBodies = Math.min(maxBodiesFor({ legs, deadlineAt: h0, marginMs, now }), box.slots.length, queue.slots.length);
  if (!plan.fits) refusals.push(`too late for ${N} bodies: the muster had to close by ${utc(plan.latestMusterAt)}; ` +
    `${maxBodies ? `${maxBodies} still fit this window` : 'nobody fits this window'} -- or use window=<the next one>`);
  const relayLeg = plan.legs.find(l => l.id === 'relay');
  const slot = (s, i) => s.slots[i] ? sqName(s.slots[i]) : null;
  const bodies = order.map((a, i) => ({ agent: a, file: i + 1, muster: slot(muster, i), queue: slot(queue, i), queueIndex: queue.slots[i]?.index ?? null,
    box: slot(box, i), speaker: speakers[a], relics: relics[a], hopAt: plan.legs[1].depart[i], turnAt: relayLeg.depart[i] }));
  return { h0, meldAt: h0 + 5000, windowEndsAt: h0 + GAME_HOUR_MS, now, plan, order, bodies, relics, speakers,
           slots: { muster: muster.slots, queue: queue.slots, box: box.slots }, firstSpeechAt: relayLeg.start,
           warnings, refusals, ok: !refusals.length, maxBodies, cycleMs, hourNow: gameHourAt(now, anchorMs) };
}

/** Stand squares checked against the baked map: floor under the square's centre (m59-ground). Null when no map. */
export async function geometryStandable() {
  try {
    const { roomGeometry, floorAt } = await import('../m59-ground.mjs');
    const at = room => { const geo = roomGeometry(room); return geo ? p => floorAt(geo, p.x, p.y) != null : null; };
    return { muster: at(OUTSIDE_CV), box: at(UKGOTH) };
  } catch { return null; }
}

/** The dry-run text. */
export function formatUkgothPlan(t) {
  const L = [`UKGOTH GROUP NODE -- window H0 ${utc(t.h0)} (${pacific(t.h0)}), meld at ${utc(t.meldAt)}, window ends ${utc(t.windowEndsAt)}`,
    `now ${utc(t.now)} (${pacific(t.now)}), game hour ${t.hourNow}; first speech ${utc(t.firstSpeechAt)} (${pacific(t.firstSpeechAt)}), a turn every ${t.cycleMs / 1000} s; ` +
      `last useful speech ${utc(t.windowEndsAt - LAST_SPEECH_BEFORE_END_MS)}`,
    formatSchedule(t.plan, { label: 'H0', agents: t.order })];
  L.push('  file agent     muster  queue    box     speaker  relics  hop at     turn at');
  for (const b of t.bodies) L.push(`  ${String(b.file).padStart(4)} ${b.agent.padEnd(9)} ${String(b.muster).padEnd(7)} ${String(b.queue).padEnd(8)} ${String(b.box).padEnd(7)} ` +
    `${String(b.speaker ?? 'NONE').padEnd(8)} ${String(b.relics).padStart(6)}  ${utc(b.hopAt)}  ${utc(b.turnAt)}`);
  for (const w of t.warnings) L.push(`  warning: ${w}`);
  for (const r of t.refusals) L.push(`  REFUSED: ${r}`);
  L.push(t.ok ? `  -> fits: ${t.order.length} bodies, slack ${Math.round(t.plan.slackMs / 1000)} s` : `  -> would refuse; largest group that fits this window: ${t.maxBodies}`);
  return L.join('\n');
}

/** Read-only reads for one body: position (look), health (status), survival (autopilot status), relics (inventory). */
export async function readBody(call, agent) {
  const p = await readPosition(call, agent);
  const health = await readHealth(call, agent);
  const posture = await readPosture(call, agent);
  const inv = await call('inventory', { agent }, 30_000).catch(() => null);
  const st = await call('status', { agent, brief: true }, 30_000).catch(() => null);
  return { room: p.room, row: p.row, col: p.col, x: p.x, y: p.y, health, survival: posture.survival,
           relics: relicsIn(inv?.items), piloted: !!(st?.piloted?.by ?? st?.piloted === true) };
}

// ------------------------------------------------------------------ the run
/** Fit to keep staging: an unread health does not end a turn by itself (it never licenses a cancel either). */
async function healthyNow(ctx, floor) { const h = await readHealth(ctx.call, ctx.agent); return h == null || h >= floor; }

/**
 * MAY THIS BODY'S MOVEMENT BE CANCELLED? Only with the keeper's own state in hand, no keeper recovery running or
 * travelling, and health known and at least CANCEL_SAFE_HEALTH (and the group floor). Anything else -- a health read
 * that timed out on a busy broker included -- is a body the keeper's survival may be moving, and `cancel_movement`
 * would end its escape (Statler, 2026-11-01).
 */
export function cancelSafeFrom(state, { floor = 0 } = {}) {
  if (!state || typeof state !== 'object') return { safe: false, why: 'no keeper state' };
  const stop = fineRecoveryInterruption(state);
  if (stop) return { safe: false, why: stop.reason };
  const d = state.autopilot_status?.survival_decisions?.current;
  if (isActiveRecoveryDecision(d)) return { safe: false, why: `keeper survival decision ${d.status}` };
  const hp = state.hp;
  if (!(Number.isFinite(hp?.value) && Number.isFinite(hp?.max) && hp.max > 0)) return { safe: false, why: 'health unknown' };
  const need = Math.max(CANCEL_SAFE_HEALTH, Number(floor) || 0);
  if (hp.value / hp.max < need) return { safe: false, why: `health ${Math.round((hp.value / hp.max) * 100)}% under ${Math.round(need * 100)}%` };
  return { safe: true };
}
/** The keeper's own /state for this body (the read mana-node's rail observer makes); null when it cannot be had. */
export async function keeperStateOf(ctx) {
  try { const { createRailObserver } = await import('../m59-rail-observer.mjs');
        return await createRailObserver({ fleet: ctx.fleet, agent: ctx.agent })(); }
  catch { return null; }
}

/**
 * ONE CROSSING, on this body's turn. Returns {ok} once the approach run has ended inside the meld box. The turn is
 * released early only by a body seen past gate.clear (the next may start), or by a success; a failure keeps the turn
 * until its run has ended -- the serial action releases it -- so a retry never shares the stage with the next body.
 */
export async function crossOnce(ctx, g, { release, t, p, node, keeperState = keeperStateOf }) {
  const gate = ukgothGate();
  const relics = g.data.relics;
  await node.checkNodeRequest(ctx, { node: 'ukgoth', mode: 'approach', expectedGame: p.expectedGame });
  // The approach run FIRST: it walks onto the stage and waits there for a floor event. Never awaited until the end.
  // Its budget is the turn's (APPROACH_MAX_MS), so a body that is neither crossing nor cancellable frees the stage.
  const approachP = node.runSingleNode(ctx, { node: 'ukgoth', mode: 'approach', maxMs: Math.min(Number(p.crossMaxMs) || APPROACH_MAX_MS, APPROACH_MAX_MS) });
  let settled = null; approachP.then(r => { settled = r; }, e => { settled = { ok: false, failure: e.message }; });
  const finish = async (why) => {
    // A crosser that will not cross has its run ENDED, never left waiting staged for somebody else's floor -- but
    // only when the keeper's own state says nothing of its survival is running (cancelSafeFrom). Otherwise the
    // run ends on its own budget and the turn is held until it does.
    let cancel = null;
    if (!settled) { cancel = cancelSafeFrom(await keeperState(ctx), { floor: Number(p.minHealth) });
      if (cancel.safe) await ctx.call('cancel_movement', { agent: ctx.agent }, 30_000).catch(() => null); }
    const r = await approachP;   // held: the turn stays ours (the stage is still occupied) until the run has ended
    return { ok: false, why, approach: r?.status ?? null, reason: r?.result?.reason ?? r?.failure ?? null,
             cancelled: !!cancel?.safe, not_cancelled_because: cancel && !cancel.safe ? cancel.why : null };
  };
  // Staged: within 48 units of gate.stage for 1.5 s.
  let since = null; const stageBy = g.now() + STAGE_MS;
  for (;;) {
    if (settled) { if (settled.ok) release(); return { ok: !!settled.ok && ['approached', 'awaiting_mana_gate'].includes(settled.status), why: settled.result?.reason ?? settled.failure ?? `approach ended ${settled.status} before any speech` }; }
    if (g.now() > stageBy) return finish(`never staged within ${STAGE_MS / 1000} s`);
    if (!await healthyNow(ctx, Number(p.minHealth))) return finish('hurt while staging');
    const pos = await readPosition(ctx.call, ctx.agent);
    const on = pos.room === UKGOTH && Number.isFinite(pos.x) && dist(pos, gate.stage) <= STAGED_RADIUS;
    since = on ? (since ?? g.now()) : null;
    if (since && g.now() - since >= 1500) break;
    await g.sleep(500);
  }
  // The speech: this body if it carries a relic, else the carrier with the most to spare, >= 17 s after the last one.
  const live = g.live();
  const speaker = relics[ctx.agent] > 0 ? ctx.agent : live.filter(a => a !== ctx.agent && relics[a] > 0).sort((a, b) => relics[b] - relics[a])[0];
  if (!speaker) return finish('no relic of Qor left in the group');
  const pace = await g.paced('speech', SPEECH_GAP_MS);
  if (!pace.ok) return finish(pace.why);
  if (g.now() > g.data.lastSpeechAt) return finish('past the last useful speech before the hour');
  const said = await ctx.call('say', { agent: speaker, text: SPEECH }, 30_000).catch(e => ({ error: e.message }));
  if (said?.error) return finish(`${speaker} could not speak: ${said.error}`);
  relics[speaker]--;
  receipt(g.key, { agent: ctx.agent, kind: 'speech', speaker, attempt: t });
  // The next turn may begin once this body is past gate.clear (north of the stage line) or its run has ended.
  for (;;) {
    if (settled) break;
    const pos = await readPosition(ctx.call, ctx.agent);
    if (pos.room === UKGOTH && Number.isFinite(pos.y) && pos.y <= gate.clear.y + 128) { release(); break; }
    await g.sleep(500);
  }
  const r = await approachP;
  const ok = !!r?.ok && ['approached', 'awaiting_mana_gate'].includes(r.status);
  receipt(g.key, { agent: ctx.agent, kind: 'crossing', ok, status: r?.status, reason: r?.result?.reason ?? r?.failure ?? null, receipt: r?.receipt ?? null });
  if (ok) release();
  return ok ? { ok: true, status: r.status } : { ok: false, why: `crossing ${r?.status}: ${r?.result?.reason ?? r?.failure ?? '?'}`, crossed: false };
}

export function ukgothSpec(p, { node } = {}) {
  const agents = asAgents(p.agents);
  const key = p.key ?? `ukgoth-node-${new Date(windowStart(p.window)).toISOString().slice(0, 13)}`;
  // One coordinator per INVOCATION (the runner's agents array): a refused or stopped attempt at this window never
  // poisons the next one typed in the same REPL.
  const runId = invocationId(p.agents);
  const minHealth = Number(p.minHealth ?? 0.6), cycleMs = Number(p.cycleMs ?? 25_000);
  const home = Number(p.home ?? 38);
  const nodeLib = () => node ?? import('./mana-node.mjs');
  return {
    key, runId, agents, home, minHealth, marginMs: Number(p.marginMs ?? 60_000), maxLeadMs: Number(p.maxLeadMin ?? 45) * 60_000,
    deadline: { at: windowStart(p.window) },
    legs: ukgothLegs({ cycleMs }),
    // The trip's own planner replaces the generic order and slots, so the dry run and the run agree.
    read: async (ctx, g) => {
      g.data.standableP ??= geometryStandable().then(x => { g.data.standable = x; });
      await g.data.standableP;
      const b = await readBody(ctx.call, ctx.agent);
      return { relics: b.relics, scarce: b.relics, piloted: b.piloted, survival: b.survival };
    },
    order: (live, reads, g) => {
      const t = planUkgothTrip({ agents: live, reads, now: g.now(), anchorMs: readAnchorMs(), h0: windowStart(p.window),
        cycleMs, marginMs: Number(p.marginMs ?? 60_000), spares: Number(p.spares ?? 2), minHealth, accept: p.accept ?? '',
        standable: g.data.standable ?? null });
      g.data.trip = t; return t.order;
    },
    onPlan: async (g) => {
      const t = g.data.trip;
      console.log(formatUkgothPlan(t));
      if (!t.ok) return { ok: false, why: t.refusals.join('; ') };
      g.data.relics = { ...t.relics };
      // The last useful speech: the crossing, the walk to the box square and the meld must all fit before hour 1.
      g.data.lastSpeechAt = t.windowEndsAt - LAST_SPEECH_BEFORE_END_MS;
      for (const [wp, list] of [['M', t.slots.muster], ['B', t.slots.queue], ['C', t.slots.box]]) {
        g.slots.set(wp, new Map(t.order.map((a, i) => [a, list[i]])));
      }
      return { ok: true };
    },
    muster: { id: 'M', room: OUTSIDE_CV, slots: () => null, mover: 'walkTo', within: 0, estimate: { kind: 'fixed', ms: ESTIMATES.musterMs },
              barrier: { min: 1, stragglers: 'drop', onTimeout: 'proceed' } },
    waypoints: [
      { id: 'A', room: UKGOTH, at: ENTRY, mover: 'travel', departGapMs: ESTIMATES.hopGapMs, estimate: ESTIMATES.hop },
      { id: 'B', room: UKGOTH, slots: () => null, mover: 'fineCut', within: 0, estimate: ESTIMATES.toPlateau, slackMs: ESTIMATES.plateauSlackMs,
        action: { kind: 'serial', key: 'cross',
          // First turn at the scheduled first speech; each later turn cycleMs after the one before it.
          notBefore: g => Math.max(g.data.trip.firstSpeechAt, ((g.turns.get('cross')?.startedAt.at(-1)?.at) ?? -Infinity) + cycleMs),
          // A body that never reached its queue slot, a minute past its own turn, does not hold the line.
          lateAfter: (a, g) => !g.has('B', a) && g.now() > (g.data.trip.bodies.find(b => b.agent === a)?.turnAt ?? Infinity) + 60_000 ? 'never reached the plateau queue' : null,
          each: async (ctx, g, { release }) => {
            const lib = await nodeLib();
            let r = null;
            for (let t = 1; t <= 2; t++) {
              r = await crossOnce(ctx, g, { release, t, p: { ...p, minHealth }, node: lib });
              if (r.ok) return r;
              // One retry, on a spare relic and only while there is time and the body never left the plateau.
              const spare = Object.values(g.data.relics).reduce((x, y) => x + y, 0) > g.live().filter(a => !g.has('C', a) && a !== ctx.agent).length;
              const pos = await readPosition(ctx.call, ctx.agent);
              const crossed = g.turnHolder('cross') !== ctx.agent;   // released past gate.clear: never cross twice
              if (t === 2 || crossed || !spare || inBox(pos) || g.now() + cycleMs > g.data.lastSpeechAt || !await healthyNow(ctx, minHealth)) break;
              receipt(g.key, { agent: ctx.agent, kind: 'retry', why: r.why });
            }
            return r;
          } } },
      { id: 'C', room: UKGOTH, slots: () => null, mover: 'crawl', within: 0, estimate: { kind: 'fixed', ms: 0 },
        action: { kind: 'seq', actions: [
          { kind: 'waitUntil', at: g => g.data.trip.meldAt },
          { kind: 'all', staggerMs: 1000, run: async (ctx, g) => {
            const lib = await nodeLib();
            await lib.checkNodeRequest(ctx, { node: 'ukgoth', mode: 'meld', expectedGame: p.expectedGame });
            let r;
            for (;;) {
              r = await lib.runSingleNode(ctx, { node: 'ukgoth', mode: 'meld', maxMs: Math.max(10_000, g.data.trip.windowEndsAt - 10_000 - g.now()) });
              receipt(g.key, { agent: ctx.agent, kind: 'meld', ok: r.ok, status: r.status, receipt: r.receipt ?? null });
              // NO NODE SEEN YET is not "no node": the server's hour tick is not aligned to the observed anchor to the
              // second, so a meld at hour 0 + 5 s that finds nothing asks again for a minute. The gate fails before any
              // movement, so asking again is free.
              if (r.ok || r.status !== 'prerequisite_required' || g.now() + 5000 > g.data.trip.meldAt + MELD_RETRY_UNTIL_MS) break;
              await g.sleep(5000);
            }
            g.data.melded = (g.data.melded ?? 0) + (r.ok ? 1 : 0);
            return r.ok ? { ok: true, status: r.status } : { ok: false, why: `meld ${r.status}: ${r.result?.reason ?? r.failure ?? '?'}` };
          } },
          { kind: 'all', staggerMs: 10_000, run: async (ctx) => returnFromBox(ctx, await nodeLib()) },
        ] } },
    ],
    // A dropped body in the box leaves by the outlet (the only way down); anywhere else the walk home does it.
    dropTail: async (ctx) => {
      const pos = await readPosition(ctx.call, ctx.agent);
      if (inBox(pos)) await returnFromBox(ctx, await nodeLib()).catch(() => null);
    },
    tail: () => [walk(home, { why: 'ukgoth-group-node: home' })],
  };
}
async function returnFromBox(ctx, lib) {
  const r = await lib.runSingleNode(ctx, { node: 'ukgoth', mode: 'return', maxMs: 300_000 });
  return r.ok ? { ok: true } : { ok: false, why: `return ${r.status}: ${r.result?.reason ?? r.failure ?? '?'}` };
}

export const script = {
  name: 'ukgoth-group-node',
  describe: 'Muster outside Castle Victoria, cross into Ukgoth single file, cross the relic floor one body per speech BEFORE hour 0, meld together at H0+5s, return home',
  recipe: { run: 'ukgoth-group-node agents=<a,b,...> [home=38] [window=next|<ISO>] [cycleMs=25000] [spares=2] [expectedGame=host:port] [dry=true]',
    needs: ['one relic of Qor per body (a body without one is spoken for by a carrier on the plateau), plus spares for a retry',
            'more than 8 bodies: accept=long_box_wait (up to ~10 min in the box with hour-0 Stone Trolls)',
            'start it within maxLeadMin (45) of the latest muster: dry=true prints that time'],
    notes: ['docs/m59-group-walk.md; touch substrate/group-walks/<key>.stop to send everyone home',
            'one driver: never run mana-node on these bodies alongside it'] },
  params: {
    agents: { type: 'agents', required: true, describe: `the group (default cap ${DEFAULT_MAX_BODIES}, ${MAX_GROUP} with accept=long_box_wait)` },
    home: { type: 'room', default: 38, describe: 'where everyone ends (and where a dropped body goes)' },
    window: { type: 'string', default: 'next', describe: 'next, or an ISO time at/just before the hour-0 window to aim for' },
    cycleMs: { type: 'number', default: 25_000, describe: 'one crossing every this many ms (>= 20000)' },
    spares: { type: 'number', default: 2, describe: 'relics beyond one per body, for a failed crossing' },
    marginMs: { type: 'number', default: 60_000, describe: 'the last body is in the box this long before H0' },
    maxLeadMin: { type: 'number', default: 45, describe: 'refuse to start more than this long before the latest muster' },
    minHealth: { type: 'number', default: 0.6, describe: 'a body under this fraction drops out to the keeper' },
    accept: { type: 'string', default: '', describe: 'long_box_wait: allow more than 8 bodies' },
    expectedGame: { type: 'string', describe: 'host:port of the game server (remote fleets)' },
    dry: { type: 'string', default: 'false', describe: 'true: read every body and print the plan; claims and moves nothing' },
  },
  async resolveAgents(p) {
    const agents = asAgents(p.agents);
    if (String(p.dry) !== 'true') return { agents };
    const { call } = await import('../m59-fleetscript.mjs');
    const reads = {};
    for (const a of agents) reads[a] = await readBody(call, a).catch(e => ({ error: e.message }));
    const t = planUkgothTrip({ agents, reads, anchorMs: readAnchorMs(), window: p.window, cycleMs: Number(p.cycleMs),
      marginMs: Number(p.marginMs), spares: Number(p.spares), minHealth: Number(p.minHealth), accept: p.accept,
      standable: await geometryStandable() });
    for (const a of agents) { const r = reads[a]; console.log(`  ${a.padEnd(8)} room ${r.room ?? '?'} ${r.row != null ? sqName(r) : '?'} hp ${r.health == null ? '?' : (r.health * 100).toFixed(0) + '%'} relics ${r.relics ?? '?'}${r.error ? ' ' + r.error : ''}`); }
    console.log(formatUkgothPlan(t));
    const lead = t.plan.latestMusterAt - Date.now();
    if (lead > Number(p.maxLeadMin) * 60_000) console.log(`  note: start no earlier than ${utc(t.plan.latestMusterAt - Number(p.maxLeadMin) * 60_000)} (maxLeadMin ${p.maxLeadMin})`);
    console.log('  (dry: nothing was claimed or moved)');
    return { agents: [], skipped: [{ agent: agents.join(','), why: 'dry run: nothing was claimed or moved' }] };
  },
  steps(p, state) {
    return compileGroupWalk(ukgothSpec(p)).steps(p.agent, state);
  },
};
