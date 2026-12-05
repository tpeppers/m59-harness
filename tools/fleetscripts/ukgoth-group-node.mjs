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
import { walk, splitFood, currentCallOrigin } from '../m59-fleetscript.mjs';
import { clientToProtocol } from '../m59-finepos.mjs';
import { asAgents } from '../m59-fleetlib.mjs';
import { readAnchorMs, nextGameHourStart, gameHourAt, GAME_HOUR_MS } from '../m59-dayclock.mjs';
import { planSchedule, maxBodiesFor, legEstimate, orderSingleFile, assignSlots, railSlots, boxSquares, squareCentre,
         dist, sqName, formatSchedule, utc, pacific, invocationId, MAX_GROUP, squareOf } from '../m59-groupwalk.mjs';
import { fineRecoveryInterruption } from '../m59-fine-recovery-gate.mjs';
import { isActiveRecoveryDecision } from '../m59-survival-decision.mjs';
import { compileGroupWalk, readPosition, readHealth, readPosture, receipt, safeLegsRefusal, vigorOf, planShares, planFoodShares, foodStacks,
         KEEPER_RECOVERY_REASONS } from './group-walk.mjs';

export const UKGOTH = 599, OUTSIDE_CV = 2, OUTLET_ROOM = 589;
export const ENTRY = { row: 2, col: 27 };            // where the hop from room 2 lands
export const DOOR_IN_ROOM_2 = { row: 20, col: 1 };   // the 599 edge exit in room 2
/** Where a body lands in room 2: from 599 (the 599 north edge) and from Castle Victoria (38). */
export const LANDING_FROM_599 = { row: 21, col: 3 };
export const LANDING_FROM_38 = { row: 4, col: 43 };
/**
 * MUSTER SPACING. No two muster squares touch, even corner to corner (> a square's diagonal), so in the two-square-wide
 * road a waiting body always leaves its neighbour square open as the lane; and nothing stands within two squares of the
 * 599 door or its landing, where arrivals from 599 appear (t15/t17 blocked on r21c3, 2026-12-04).
 */
export const MUSTER_GAP = 1449, MUSTER_CLEAR_RADIUS = 2048;
/** A body that sets out under this much vigor is fed at the muster (resting stops at 80; the road takes the rest). */
export const MUSTER_FEED_VIGOR = 150;
export const STONE = { row: 27, col: 61 };
export const BOX = { ...STONE, within: 2 };
/** Squares a waiting body must not stand on: the stone, and the leg-2 approach / outlet path through the box. */
export const BOX_PATH = Object.freeze([{ row: 27, col: 61 }, { row: 27, col: 60 }, { row: 28, col: 59 }, { row: 29, col: 59 }]);
/** Stone Troll spawn squares at hour 0 (i9.kod): usable, but taken last. */
export const BOX_SPAWNS = Object.freeze([{ row: 28, col: 63 }, { row: 25, col: 61 }]);
export const BOX_ENTRY = { row: 29, col: 59 };
export const SPEECH = 'Qor the Vile';
export const SPEECH_GAP_MS = 17_000;     // the floor is fully back up ~16.3 s after a speech
/** A body staged this soon after the last speech crosses on that speech's floor instead of spending a relic. */
export const FLOOR_SHARE_MS = Number(process.env.M59_UKGOTH_FLOOR_SHARE_MS ?? 5000);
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
export const isRelic = i => /relic of qor/i.test(String(i?.name ?? ''));
export const relicsIn = items => (items ?? []).filter(isRelic).reduce((n, i) => n + Math.max(1, Number(i.amount) || 1), 0);
const inBox = p => p && p.room === UKGOTH && Math.abs(p.row - STONE.row) <= BOX.within && Math.abs(p.col - STONE.col) <= BOX.within;

/**
 * Muster squares in room 2: every square of the room, nearest the 599 door first; the standable test (the floods from
 * both landings) keeps only the road. The old block (rows 17-24, cols 2-7) put half the group on the 9600 shelf above
 * the 8192 road, 1408 units up against a 384 step: unreachable from either door (2026-12-04 10:05Z window).
 */
export function musterCandidates(rows = 25, cols = 44) {
  const out = [];
  for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) out.push({ row: r, col: c });
  return out;
}
/** Without geometry: the road squares the 2026-12-04 floods from both landings reached, nearest the door first. */
export const MUSTER_ROAD_FALLBACK = Object.freeze([
  { row: 20, col: 5 }, { row: 20, col: 7 }, { row: 20, col: 9 }, { row: 20, col: 11 }, { row: 19, col: 13 },
  { row: 17, col: 13 }, { row: 16, col: 15 }, { row: 14, col: 16 }, { row: 12, col: 16 }, { row: 12, col: 18 }]);
/** The muster slot assignment, as the plan makes it (pure; `standable` from musterStandable or null). */
export function musterSlots(count, standable = null, { lane = null } = {}) {
  // `standable` may be the reachability object geometryStandable makes ({ core, lane }) or a bare point test.
  const core = standable?.core ?? (typeof standable === 'function' ? standable : null);
  const fits = lane ?? standable?.lane ?? null;
  return assignSlots(core ? musterCandidates() : MUSTER_ROAD_FALLBACK, count, { from: squareCentre(DOOR_IN_ROOM_2), minGap: MUSTER_GAP,
    exclude: [DOOR_IN_ROOM_2, LANDING_FROM_599], excludeRadius: MUSTER_CLEAR_RADIUS, standable: core, fits });
}
/**
 * A MUSTER SQUARE A BODY CAN STAND IN THE MIDDLE OF, not on the corner of a shelf: every lattice point within
 * CORE_RADIUS of its centre is reachable. A guard: r19c13 and r20c11 are 48 of 64 sampled points floor (a shelf
 * corner) but their cores are clear, and they pass. t19's stall (2026-12-05 01:20Z) was at r20c12, the shelf's foot
 * (16 of 64, no core), where the coarse-grid `walk_to` slid him on the way to r19c13; the walk-then-crawl in
 * group-walk is that fix, this keeps a slot from ever being such a square.
 */
export const CORE_RADIUS = 192;
/**
 * A STANDING BODY'S BLOCKED DISC, for the lane check: a walker's centre is kept this far from a standing body's centre
 * -- two body radii (PLAYER_RADIUS 248), rounded up. Conservative on purpose: the client slides past closer than
 * that, but a lane the planner needs a slide for is the lane t19 stalled in.
 */
export const LANE_BLOCK_RADIUS = 512;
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
                                  gate = null, standable = null, relaxSafeLegs = true } = {}) {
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
    // Every road into room 2 crosses Ukgoth (east door r4c63 to north door r2c27), and legs B/C and the outlet are in
    // it: a keeper that REQUIRES safe legs there is refused from squares like r4c63 (Fozzie, 2026-12-04).
    // The group walk relaxes it to required:false for the trip and restores it after (relaxSafeLegs, default on).
    const legs = r.safeLegs?.required === true ? safeLegsRefusal(r.safeLegs, [UKGOTH, OUTSIDE_CV]) : null;
    const why = r.piloted ? 'a person is piloting it' : r.survival === false ? 'survival is switched off'
      : r.health != null && r.health < minHealth ? `health ${(r.health * 100).toFixed(0)}% under ${(minHealth * 100).toFixed(0)}%`
      : legs && !relaxSafeLegs ? legs
      : r.room == null && Object.keys(reads).length ? 'no position from look' : null;
    if (why) { warnings.push(`${a}: left out -- ${why}`); continue; }
    fit.push(a);
    if (legs) warnings.push(`${a}: safe_legs.required=true in 599 -- relaxed to required:false for this trip (restored after the walk home)`);
    if (r.room === UKGOTH) warnings.push(`${a}: starts INSIDE Ukgoth (599) at ${r.row != null ? sqName(r) : '?'}: its muster walk crosses 599 to the north door first`);
  }
  const N = fit.length;
  if (!N) refusals.push('no body is fit to go');
  // Relics. ONE SPEECH LOWERS THE FLOOR FOR EVERYBODY (operator 2026-12-05: "multiple people can cross on a single
  // relic"): a body staged while the floor is still down crosses on the last speech (FLOOR_SHARE_MS), so fewer relics
  // than bodies is a plan, not a refusal. At least one is needed; a body that finds the floor up and no relic left in
  // the group ends its run and walks home like any other failed crossing.
  const relics = Object.fromEntries(fit.map(a => [a, Number(reads[a]?.relics) || 0]));
  const held = Object.values(relics).reduce((x, y) => x + y, 0);
  if (Object.keys(reads).length && held < 1) refusals.push(`no relic of Qor in the group: at least one is needed to lower the floor`);
  else if (Object.keys(reads).length && held < N) warnings.push(`${held} relic(s) for ${N} bodies: ${N - held} must cross on a floor another body's speech lowered (within ${FLOOR_SHARE_MS / 1000} s of it), or go home`);
  else if (Object.keys(reads).length && held < N + spares) warnings.push(`${held} relics for ${N} crossings: fewer than the ${spares} spare(s) a failed crossing would retry with`);
  // File order: health, relic holders spread through the file, nearest the room-2 door first when already there.
  const door = squareCentre(DOOR_IN_ROOM_2);
  const order = orderSingleFile(fit.map(a => ({ agent: a, health: reads[a]?.health ?? 0, scarce: relics[a],
    pos: reads[a]?.room === OUTSIDE_CV && Number.isFinite(reads[a]?.x) ? reads[a] : null })), { head: door });
  // THE SHARE AT THE MUSTER (the run does the same with verified hand-overs and re-reads the counts): a relic each and
  // the spares spread, so no body carries the group's crossings; and food to the bodies that cannot feed themselves.
  const relicShare = planShares(relics, { order, each: 1 });
  const foodShare = planFoodShares(order.map(a => ({ agent: a, vigor: reads[a]?.vigor, food: reads[a]?.food ?? [] })), { above: MUSTER_FEED_VIGOR });
  if (Object.keys(reads).length && relicShare.short.length && held >= N) warnings.push(`relics: ${relicShare.short.join(', ')} would still carry none after the share`);
  for (const a of order) {
    const r = reads[a] ?? {};
    if (!(Number.isFinite(r.vigor) && r.vigor < MUSTER_FEED_VIGOR)) continue;
    const given = foodShare.moves.filter(m => m.to === a).reduce((n, m) => n + m.amount, 0);
    const short = foodShare.short.find(x => x.agent === a);
    warnings.push(`${a}: vigor ${r.vigor} -- ${r.meals > 0 ? `eats at the muster (${r.meals} meal(s) carried)` : given ? 'carries no food' : 'NO FOOD'}` +
      `${given ? `; the group hands it ${given} meal(s) at the muster` : ''}` +
      `${short ? `; still ${short.missing} nutrition short of ${MUSTER_FEED_VIGOR}: under 80 a scratch on the road sends it to a wall` : ''}`);
  }
  // Stand squares.
  if (!standable?.muster) warnings.push('no room-2 geometry: muster squares come from the fixed road list, unchecked against the floor');
  const muster = musterSlots(N, standable?.muster ?? null);
  const queue = queueSlots(N, gate ?? ukgothGate());
  const box = assignSlots(boxCandidates(), N, { minGap: 1024, exclude: BOX_PATH, excludeRadius: 512, standable: standable?.box ?? null });
  for (const [what, s] of [['muster', muster], ['queue', queue], ['box', box]]) if (!s.ok) refusals.push(`${what}: ${s.why}`);
  // Speakers, after the share: a body that carries a relic speaks for itself; otherwise the carrier with the most to spare.
  const budget = Object.keys(reads).length ? { ...relicShare.after } : { ...relics }, speakers = {};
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
    box: slot(box, i), speaker: speakers[a], relics: relics[a], relicsAfter: relicShare.after[a], vigor: reads[a]?.vigor ?? null,
    hopAt: plan.legs[1].depart[i], turnAt: relayLeg.depart[i] }));
  return { h0, meldAt: h0 + 5000, windowEndsAt: h0 + GAME_HOUR_MS, now, plan, order, bodies, relics, speakers, relicShare, foodShare,
           slots: { muster: muster.slots, queue: queue.slots, box: box.slots }, firstSpeechAt: relayLeg.start,
           warnings, refusals, ok: !refusals.length, maxBodies, cycleMs, hourNow: gameHourAt(now, anchorMs) };
}

/**
 * WHERE A BODY CAN WALK TO, from every square it can arrive on: one flood of the mover's own edge test (m59-railcut
 * `flood` with m59-ground `edgeOf`, the trace the mover enforces) from each landing, kept as lattice point sets.
 * A point is standable only when EVERY flood reached its lattice point and its floor is within one step of the first
 * landing's. "Is there floor" let the 9600 shelf above the road through (r19c2, r18c2, r19c3, 2026-12-04).
 */
export function reachableFrom(geo, landings, { lattice = 64, edge: edgeIn = null } = {}) {
  return import('../m59-railcut.mjs').then(async ({ flood, MAX_STEP_HEIGHT }) => {
    const { edgeOf, floorAt } = await import('../m59-ground.mjs');
    const snap = v => Math.round(v / lattice) * lattice;
    const seeds = landings.map(l => ({ x: snap(squareCentre(l).x), y: snap(squareCentre(l).y) }));
    // THE EDGE TEST IS MEMOISED, so the lane check's re-flood (one per candidate square, with bodies on the chosen
    // squares) costs set lookups rather than geometry traces.
    const raw = edgeIn ?? edgeOf(geo), memo = new Map();
    const edge = (a, b) => { const k = `${a.x},${a.y}>${b.x},${b.y}`; let v = memo.get(k); if (v === undefined) { v = !!raw(a, b); memo.set(k, v); } return v; };
    const bounds = { w: geo.cols * 1024, h: geo.rows * 1024 };
    const sets = seeds.map(s => flood(s, { edge, bounds, lattice, cap: 2_000_000, maxMs: 30_000 }));
    const base = floorAt(geo, seeds[0].x, seeds[0].y);
    const point = p => {
      const k = `${snap(p.x)},${snap(p.y)}`;
      if (!sets.every(s => s.has(k))) return false;
      const f = floorAt(geo, p.x, p.y);
      return f != null && base != null && Math.abs(f - base) <= MAX_STEP_HEIGHT;
    };
    // The core: the whole disc of CORE_RADIUS around the point is standable.
    const core = p => {
      for (let dx = -CORE_RADIUS; dx <= CORE_RADIUS; dx += lattice) for (let dy = -CORE_RADIUS; dy <= CORE_RADIUS; dy += lattice)
        if (dx * dx + dy * dy <= CORE_RADIUS * CORE_RADIUS && !point({ x: p.x + dx, y: p.y + dy })) return false;
      return true;
    };
    // THE LANE: with a body standing on every chosen square (and on `p`), the landings are still joined -- nobody
    // plugs the road -- and every one of those squares can still be reached from them: the free ground touches the
    // rim of its blocked disc, its own core being clear. One flood per candidate, from the first landing.
    const lane = (chosen, p) => {
      const all = [...chosen, p];
      const blocked = q => all.some(s => dist(s, q) < LANE_BLOCK_RADIUS);
      const rim = LANE_BLOCK_RADIUS + lattice * 1.5;
      const reached = flood(seeds[0], { edge: (a, b) => !blocked(b) && edge(a, b), bounds, lattice, cap: 2_000_000, maxMs: 30_000 });
      if (!seeds.slice(1).every(s => reached.has(`${s.x},${s.y}`))) return false;
      const pts = [...reached.keys()].map(k => k.split(',').map(Number));
      return all.every(s => pts.some(([x, y]) => Math.hypot(x - s.x, y - s.y) <= rim));
    };
    return Object.assign(point, { core, lane });
  });
}
/** Stand squares checked against the baked map (m59-ground). Null when no map. */
export async function geometryStandable() {
  try {
    const { roomGeometry, floorAt } = await import('../m59-ground.mjs');
    const g2 = roomGeometry(OUTSIDE_CV), g599 = roomGeometry(UKGOTH);
    return { muster: g2 ? await reachableFrom(g2, [LANDING_FROM_599, LANDING_FROM_38]) : null,
             box: g599 ? p => floorAt(g599, p.x, p.y) != null : null };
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
    `${String(b.speaker ?? 'NONE').padEnd(8)} ${`${b.relics}${b.relicsAfter != null && b.relicsAfter !== b.relics ? `->${b.relicsAfter}` : ''}`.padStart(6)}  ${utc(b.hopAt)}  ${utc(b.turnAt)}`);
  const rs = t.relicShare?.moves ?? [];
  L.push(`  relic share at the muster: ${rs.length ? rs.map(m => `${m.from}->${m.to} x${m.amount}`).join(', ') : 'none needed'}` +
    (rs.length ? ` (verified by count; then ${t.order.map(a => `${a} ${t.relicShare.after[a]}`).join(', ')})` : ''));
  const fs = t.foodShare?.moves ?? [];
  L.push(`  food share at the muster (vigor under ${MUSTER_FEED_VIGOR}): ${fs.length ? fs.map(m => `${m.from}->${m.to} ${m.amount} ${m.name}`).join(', ') : 'none needed or none to spare'}`);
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
           relics: relicsIn(inv?.items), piloted: !!(st?.piloted?.by ?? st?.piloted === true),
           safeLegs: posture.safe_legs ?? null, vigor: vigorOf(st),
           meals: inv?.items ? splitFood(inv.items).food.filter(f => !/^inky.?cap/i.test(f.name) && f.nutrition > 0).reduce((n, f) => n + Math.max(1, Number(f.amount) || 1), 0) : null,
           food: inv?.items ? foodStacks(inv.items) : [] };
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
  let settled = null, spoke = false; approachP.then(r => { settled = r; }, e => { settled = { ok: false, failure: e.message }; });
  const finish = async (why) => {
    // A crosser that will not cross has its run ENDED, never left waiting staged for somebody else's floor -- but
    // only when the keeper's own state says nothing of its survival is running (cancelSafeFrom). Otherwise the
    // run ends on its own budget and the turn is held until it does.
    let cancel = null;
    if (!settled) { cancel = cancelSafeFrom(await keeperState(ctx), { floor: Number(p.minHealth) });
      if (cancel.safe) await ctx.call('cancel_movement', { agent: ctx.agent }, 30_000).catch(() => null); }
    const r = await approachP;   // held: the turn stays ours (the stage is still occupied) until the run has ended
    return { ok: false, why, spoke, approach: r?.status ?? null, reason: r?.result?.reason ?? r?.failure ?? null,
             cancelled: !!cancel?.safe, not_cancelled_because: cancel && !cancel.safe ? cancel.why : null };
  };
  // Staged: within 48 units of gate.stage for 1.5 s.
  let since = null; const stageBy = g.now() + STAGE_MS;
  for (;;) {
    if (settled) { if (settled.ok) release(); return { ok: !!settled.ok && ['approached', 'awaiting_mana_gate'].includes(settled.status), spoke: false, why: settled.result?.reason ?? settled.failure ?? `approach ended ${settled.status} before any speech` }; }
    if (g.now() > stageBy) return finish(`never staged within ${STAGE_MS / 1000} s`);
    if (!await healthyNow(ctx, Number(p.minHealth))) return finish('hurt while staging');
    const pos = await readPosition(ctx.call, ctx.agent);
    const on = pos.room === UKGOTH && Number.isFinite(pos.x) && dist(pos, gate.stage) <= STAGED_RADIUS;
    since = on ? (since ?? g.now()) : null;
    if (since && g.now() - since >= 1500) break;
    await g.sleep(500);
  }
  // THE FLOOR IS STILL DOWN from the last speech: cross on it, spend nothing. The floor drops for about 10 s per speech
  // (i9.kod) and stage -> clear is one square, so a body staged within FLOOR_SHARE_MS of the speech has time to cross.
  if (g.now() - (g.data.lastSpokeAt ?? -Infinity) <= FLOOR_SHARE_MS) {
    receipt(g.key, { agent: ctx.agent, kind: 'shared-floor', speaker: g.data.lastSpeaker ?? null, ageMs: g.now() - g.data.lastSpokeAt, attempt: t });
  } else {
  // The speech: this body if it carries a relic, else the carrier with the most to spare, >= 17 s after the last one.
  const live = g.live();
  // A speaker for somebody else must be IN 599 to be heard (it has reached A and not been dropped); most to spare first.
  const speaker = relics[ctx.agent] > 0 ? ctx.agent : live.filter(a => a !== ctx.agent && relics[a] > 0 && g.has('A', a))
    .sort((a, b) => relics[b] - relics[a])[0];
  if (!speaker) return finish('no relic of Qor left in the group');
  const pace = await g.paced('speech', SPEECH_GAP_MS);
  if (!pace.ok) return finish(pace.why);
  if (g.now() > g.data.lastSpeechAt) return finish('past the last useful speech before the hour');
  const said = await ctx.call('say', { agent: speaker, text: SPEECH }, 30_000).catch(e => ({ error: e.message }));
  if (said?.error) return finish(`${speaker} could not speak: ${said.error}`);
  relics[speaker]--; spoke = true;
  g.data.lastSpokeAt = g.now(); g.data.lastSpeaker = speaker;
  receipt(g.key, { agent: ctx.agent, kind: 'speech', speaker, attempt: t });
  }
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
  return ok ? { ok: true, status: r.status } : { ok: false, why: `crossing ${r?.status}: ${r?.result?.reason ?? r?.failure ?? '?'}`, crossed: false, spoke };
}

/**
 * PRESS LANES (operator, 2026-12-05: "line up everyone ... grind against the wall until it comes down"). Instead of the
 * single-file relay over gate.stage, every body stands on its OWN plateau square and presses (keeper `press`, m59-press.mjs:
 * straight steps, no slide, no detour) at its own landing on the inner shelf. One speech drops the floor for ~10 s and
 * every body walks through at once. Computed offline from the 599 BSP with the relic lift (sector 63, server id 1) up
 * (7040) and down (5440): each lane is blocked with the lift up and clear with it down, every landing joins the inner rail
 * (same shelf, within 1024, a clear line), and no lane passes within 600 of another. Two columns of three, client units,
 * listed leaders first: a follower starts 576 behind its leader on the same line and lands 576 short of it, so a column
 * walks through together and nobody waits on the lift.
 */
export const PRESS_LANES = Object.freeze([
  { start: { x: 44288, y: 49152 }, land: { x: 43292, y: 47110 } },
  { start: { x: 44928, y: 49024 }, land: { x: 43876, y: 46867 } },
  { start: { x: 44541, y: 49670 }, land: { x: 43545, y: 47628 } },
  { start: { x: 45181, y: 49542 }, land: { x: 44128, y: 47385 } },
  { start: { x: 44793, y: 50187 }, land: { x: 43797, y: 48145 } },
  { start: { x: 45433, y: 50059 }, land: { x: 44381, y: 47902 } },
]);
/** One press's budget: the line forms, up to three speeches 17 s apart, the walk through. */
export const PRESS_MS = 90_000;
/** After the whole line is pressing, a moment for every body to close up against the gate before the speech. */
export const PRESS_SETTLE_MS = 3000;
/** The floor is down ~10 s after a speech: the caller waits this long before deciding whether to speak again. */
export const PRESS_WALK_MS = 12_000;

/** The body that says the line for the press: the first in file order holding a relic and inside 599. */
export function pressCaller(g) {
  return g.data.pressCaller ??= g.order.find(a => g.live().includes(a) && (g.data.relics?.[a] ?? 0) > 0 && g.has('A', a)) ?? null;
}

/** The caller's half: wait for the line, speak, and speak again (a relic each time) while anybody is still pressing. */
export async function callPressFloors(ctx, g) {
  const relics = g.data.relics;
  const lineBy = Math.max(g.now(), g.data.trip.firstSpeechAt) + 20_000;
  while (g.now() < lineBy && g.live().some(a => !g.data.pressing?.has(a))) await g.sleep(500);
  await g.sleep(PRESS_SETTLE_MS);
  for (let n = 0; n < 6; n++) {
    const waiting = [...(g.data.pressing ?? [])].filter(a => g.live().includes(a) && !g.data.pressDone?.has(a));
    if (!waiting.length) return { ok: true, speeches: n };
    const speaker = relics[ctx.agent] > 0 ? ctx.agent
      : g.live().filter(a => relics[a] > 0 && g.has('A', a)).sort((a, b) => relics[b] - relics[a])[0];
    if (!speaker) { receipt(g.key, { agent: ctx.agent, kind: 'press-no-relic', waiting }); return { ok: false, why: 'no relic of Qor left in the group' }; }
    if (g.now() > g.data.lastSpeechAt) return { ok: false, why: 'past the last useful speech before the hour' };
    const pace = await g.paced('speech', SPEECH_GAP_MS);
    if (!pace.ok) return { ok: false, why: pace.why };
    const said = await ctx.call('say', { agent: speaker, text: SPEECH }, 30_000).catch(e => ({ error: e.message }));
    if (said?.error) { receipt(g.key, { agent: ctx.agent, kind: 'press-speech-failed', speaker, error: said.error }); return { ok: false, why: said.error }; }
    relics[speaker]--;
    g.data.lastSpokeAt = g.now(); g.data.lastSpeaker = speaker;
    receipt(g.key, { agent: ctx.agent, kind: 'speech', speaker, press: true, waiting });
    await g.sleep(PRESS_WALK_MS);
  }
  return { ok: true };
}

/** ONE BODY'S PRESS: line up on its lane, press at its landing until the floor drops, then the approach to the box. */
export async function pressCross(ctx, g, { p, node }) {
  const lane = g.data.pressLane?.[ctx.agent];
  if (!lane) return { ok: false, why: 'no press lane for this body' };
  await node.checkNodeRequest(ctx, { node: 'ukgoth', mode: 'approach', expectedGame: p.expectedGame });
  // The line: every live body on its press square, or the first speech time, whichever is first.
  while (g.live().some(a => !g.has('B', a)) && g.now() < g.data.trip.firstSpeechAt) await g.sleep(1000);
  if (!await healthyNow(ctx, Number(p.minHealth))) return { ok: false, why: 'hurt at the press line' };
  const land = clientToProtocol(lane.land);
  (g.data.pressing ??= new Set()).add(ctx.agent);
  receipt(g.key, { agent: ctx.agent, kind: 'press-start', lane });
  const callerP = ctx.agent === pressCaller(g) ? callPressFloors(ctx, g) : null;
  const r = await ctx.keeper('press', { x: land.x, y: land.y, max_ms: PRESS_MS, origin: currentCallOrigin() }, PRESS_MS + 15_000)
    .catch(e => ({ arrived: false, reason: e.message }));
  (g.data.pressDone ??= new Set()).add(ctx.agent);
  receipt(g.key, { agent: ctx.agent, kind: 'press', arrived: !!r?.arrived, reason: r?.reason ?? r?.error ?? null, tries: r?.tries, steps: r?.steps, refusals: r?.refusals, ms: r?.ms });
  let out;
  if (!r?.arrived) out = { ok: false, why: `press ${r?.reason ?? r?.error ?? 'did not arrive'}` };
  else {
    const a = await node.runSingleNode(ctx, { node: 'ukgoth', mode: 'approach', maxMs: APPROACH_MAX_MS });
    const ok = !!a?.ok && ['approached', 'awaiting_mana_gate'].includes(a.status);
    receipt(g.key, { agent: ctx.agent, kind: 'crossing', press: true, ok, status: a?.status, reason: a?.result?.reason ?? a?.failure ?? null });
    out = ok ? { ok: true, status: a.status } : { ok: false, why: `approach ${a?.status}: ${a?.result?.reason ?? a?.failure ?? '?'}` };
  }
  if (callerP) await callerP;
  return out;
}

/** How many approach refusals for the keeper's own recovery one body may take at its turn before it is a failure. */
export const MAX_RECOVERY_REFUSALS = 6;
/** How often a mending body is looked at again, and how many times it may go to the back of the line. */
export const RECOVERY_POLL_MS = 5000, MAX_REQUEUES = 3;
/** The keeper's recovery, from its own /state: a reason, or null (no state is "not known to be mending"). */
export function recoveryOf(state) {
  if (!state || typeof state !== 'object') return null;
  const stop = fineRecoveryInterruption(state);
  return stop ? stop.reason : null;
}
/**
 * AT ITS TURN, A BODY THE KEEPER IS MENDING WAITS -- it is not dropped. t12, 2026-12-05 02:05Z and 04:05Z: a play-dead
 * logoff on the plateau a minute before his turn, then the healing session; every approach was refused
 * `keeper_recovery_active`, the run dropped him, and he was at full health two minutes later with half the hour left.
 * While anybody who has reached the plateau is still waiting behind it, it goes to the back of the line (at most
 * MAX_REQUEUES times); otherwise it waits in place. Either way only while one more crossing still fits before the last
 * useful speech. Nothing here moves or cancels the body (never `cancel_movement` a hurt one).
 */
export async function waitOutRecovery(ctx, g, { requeue = null, cycleMs = 25_000, keeperState = keeperStateOf,
                                                pollMs = RECOVERY_POLL_MS, maxRequeues = MAX_REQUEUES } = {}) {
  let requeues = 0, waitedMs = 0;
  for (;;) {
    const why = recoveryOf(await keeperState(ctx));
    if (!why) return { ok: true, requeues, waitedMs };
    if (g.now() + cycleMs > (g.data.lastSpeechAt ?? Infinity))
      return { ok: false, why: `the keeper's recovery (${why}) outlasted the last useful speech`, requeues, waitedMs };
    const t = g.turns.get('cross');
    const behind = g.live().filter(a => a !== ctx.agent && g.has('B', a) && !(t?.done?.has(a)));
    if (requeue && behind.length && requeues < maxRequeues) {
      requeues++;
      receipt(g.key, { agent: ctx.agent, kind: 'requeue', why, behind });
      console.log(`[group ${g.key}] ${ctx.agent}: the keeper is mending it (${why}) -- to the back of the line behind ${behind.join(', ')}`);
      const back = await requeue();
      if (!back.ok) return { ok: false, why: back.why, requeues, waitedMs };
      continue;
    }
    if (waitedMs === 0) receipt(g.key, { agent: ctx.agent, kind: 'recovery-wait', why });
    await g.sleep(pollMs); waitedMs += pollMs;
  }
}

export function ukgothSpec(p, { node, keeperState = keeperStateOf } = {}) {
  const agents = asAgents(p.agents);
  const key = p.key ?? `ukgoth-node-${new Date(windowStart(p.window)).toISOString().slice(0, 13)}`;
  // One coordinator per INVOCATION (the runner's agents array): a refused or stopped attempt at this window never
  // poisons the next one typed in the same REPL.
  const runId = invocationId(p.agents);
  const minHealth = Number(p.minHealth ?? 0.6), cycleMs = Number(p.cycleMs ?? 25_000);
  const home = Number(p.home ?? 38);
  const nodeLib = () => node ?? import('./mana-node.mjs');
  const relaxSafeLegs = !(p.relaxSafeLegs === false || p.relaxSafeLegs === 'false');
  const press = p.press === true || p.press === 'true';
  return {
    key, runId, agents, home, minHealth, relaxSafeLegs, marginMs: Number(p.marginMs ?? 60_000), maxLeadMs: Number(p.maxLeadMin ?? 45) * 60_000,
    deadline: { at: windowStart(p.window) },
    legs: ukgothLegs({ cycleMs }),
    // The trip's own planner replaces the generic order and slots, so the dry run and the run agree.
    read: async (ctx, g) => {
      g.data.standableP ??= geometryStandable().then(x => { g.data.standable = x; });
      await g.data.standableP;
      const b = await readBody(ctx.call, ctx.agent);
      return { relics: b.relics, scarce: b.relics, piloted: b.piloted, survival: b.survival, safeLegs: b.safeLegs, vigor: b.vigor, meals: b.meals, food: b.food };
    },
    order: (live, reads, g) => {
      const t = planUkgothTrip({ agents: live, reads, now: g.now(), anchorMs: readAnchorMs(), h0: windowStart(p.window),
        cycleMs, marginMs: Number(p.marginMs ?? 60_000), spares: Number(p.spares ?? 2), minHealth, accept: p.accept ?? '',
        standable: g.data.standable ?? null, relaxSafeLegs });
      g.data.trip = t; return t.order;
    },
    onPlan: async (g) => {
      const t = g.data.trip;
      console.log(formatUkgothPlan(t));
      if (!t.ok) return { ok: false, why: t.refusals.join('; ') };
      g.data.relics = { ...t.relics };
      // The last useful speech: the crossing, the walk to the box square and the meld must all fit before hour 1.
      g.data.lastSpeechAt = t.windowEndsAt - LAST_SPEECH_BEFORE_END_MS;
      if (press && t.order.length > PRESS_LANES.length) return { ok: false, why: `press: ${PRESS_LANES.length} lanes for ${t.order.length} bodies` };
      const pressSlots = PRESS_LANES.map(l => ({ ...l.start, ...squareOf(l.start) }));
      if (press) g.data.pressLane = Object.fromEntries(t.order.map((a, i) => [a, PRESS_LANES[i]]));
      for (const [wp, list] of [['M', t.slots.muster], ['B', press ? pressSlots : t.slots.queue], ['C', t.slots.box]]) {
        g.slots.set(wp, new Map(t.order.map((a, i) => [a, list[i]])));
      }
      return { ok: true };
    },
    muster: { id: 'M', room: OUTSIDE_CV, slots: () => null, mover: 'walkTo', within: 0, estimate: { kind: 'fixed', ms: ESTIMATES.musterMs },
              feed: { above: MUSTER_FEED_VIGOR },
              barrier: { min: 1, stragglers: 'drop', onTimeout: 'proceed' },
              // A RELIC EACH (spares spread) AND FOOD FOR THE HUNGRY, handed over at the muster and verified by count.
              // t12 carried all 8 relics at 04:05Z, dropped at his turn, and t19 and hk5 behind him had none.
              share: { items: [{ label: 'relic of Qor', match: isRelic, each: 1 }], food: { above: MUSTER_FEED_VIGOR, keepMeals: 2 },
                       onShared: (g, r) => {
                         // The relay counts from the READ-BACK, never the plan; a body not read keeps its planned count.
                         const c = r.counts?.['relic of Qor'] ?? {};
                         for (const [a, n] of Object.entries(c)) g.data.relics[a] = n;
                       } } },
    waypoints: [
      { id: 'A', room: UKGOTH, at: ENTRY, mover: 'travel', departGapMs: ESTIMATES.hopGapMs, estimate: ESTIMATES.hop },
      { id: 'B', room: UKGOTH, slots: () => null, mover: 'fineCut', within: 0, estimate: ESTIMATES.toPlateau, slackMs: ESTIMATES.plateauSlackMs,
        action: press ? { kind: 'all', run: async (ctx, g) => pressCross(ctx, g, { p: { ...p, minHealth }, node: await nodeLib() }) } : { kind: 'serial', key: 'cross',
          // First turn at the scheduled first speech; each later turn cycleMs after the one before it.
          // ...or AT ONCE while the last speech's floor is still down: the next body crosses on it (shared floor).
          notBefore: g => g.now() - (g.data.lastSpokeAt ?? -Infinity) <= FLOOR_SHARE_MS ? g.data.trip.firstSpeechAt
            : Math.max(g.data.trip.firstSpeechAt, ((g.turns.get('cross')?.startedAt.at(-1)?.at) ?? -Infinity) + cycleMs),
          // A body that never reached its queue slot, a minute past its own turn, does not hold the line.
          lateAfter: (a, g) => !g.has('B', a) && g.now() > (g.data.trip.bodies.find(b => b.agent === a)?.turnAt ?? Infinity) + 60_000 ? 'never reached the plateau queue' : null,
          each: async (ctx, g, { release, requeue }) => {
            const lib = await nodeLib();
            let r = null, mends = 0;
            for (let t = 1; t <= 2; t++) {
              // THE KEEPER IS MENDING THIS BODY: wait it out while the hour allows, at the back of the line when anybody
              // is behind it, instead of starting an approach the keeper refuses at once (t12, 02:05Z and 04:05Z).
              const fit = await waitOutRecovery(ctx, g, { requeue, cycleMs, keeperState });
              if (!fit.ok) return fit;
              r = await crossOnce(ctx, g, { release, t, p: { ...p, minHealth }, node: lib, keeperState });
              if (r.ok) return r;
              // A refusal for the keeper's own recovery BEFORE any speech spent nothing: not an attempt, wait again.
              if (KEEPER_RECOVERY_REASONS.includes(r.why) && !r.spoke && ++mends <= MAX_RECOVERY_REFUSALS &&
                  g.now() + RECOVERY_POLL_MS + cycleMs <= (g.data.lastSpeechAt ?? Infinity)) {
                receipt(g.key, { agent: ctx.agent, kind: 'recovery-refusal', why: r.why, n: mends });
                await g.sleep(RECOVERY_POLL_MS); t--; continue;
              }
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
  // ONE BUSY BODY DOES NOT REFUSE THE GROUP: held by another live job, piloted, or overridden, it is left out by name
  // and the rest go (2026-12-05 03:10Z: t2 held by come-home refused all five). The plan's own fitness check names the
  // rest (health, survival, no position).
  partialStart: { min: 1 },
  describe: 'Muster outside Castle Victoria, cross into Ukgoth single file, cross the relic floor one body per speech BEFORE hour 0, meld together at H0+5s, return home',
  recipe: { run: 'ukgoth-group-node agents=<a,b,...> [home=38] [window=next|<ISO>] [cycleMs=25000] [spares=2] [expectedGame=host:port] [dry=true]',
    needs: ['at least one relic of Qor: a body staged within FLOOR_SHARE_MS of a speech crosses on that floor; otherwise one per crossing (a carrier on the plateau speaks for a body without one)',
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
    relaxSafeLegs: { type: 'string', default: 'true', describe: 'true: a body whose keeper has safe_legs.required in 599 walks with required:false for the trip (restored after); false: it is left out' },
    dry: { type: 'string', default: 'false', describe: 'true: read every body and print the plan; claims and moves nothing' },
    press: { type: 'string', default: 'false', describe: 'true: every body presses at its own PRESS_LANES landing and crosses on one speech (keeper `press`), instead of the single-file relay' },
  },
  async resolveAgents(p) {
    const agents = asAgents(p.agents);
    if (String(p.dry) !== 'true') return { agents };
    const { call } = await import('../m59-fleetscript.mjs');
    const reads = {};
    for (const a of agents) reads[a] = await readBody(call, a).catch(e => ({ error: e.message }));
    const t = planUkgothTrip({ agents, reads, anchorMs: readAnchorMs(), window: p.window, cycleMs: Number(p.cycleMs),
      marginMs: Number(p.marginMs), spares: Number(p.spares), minHealth: Number(p.minHealth), accept: p.accept,
      standable: await geometryStandable(), relaxSafeLegs: !(p.relaxSafeLegs === false || p.relaxSafeLegs === 'false') });
    for (const a of agents) { const r = reads[a]; console.log(`  ${a.padEnd(8)} room ${r.room ?? '?'} ${r.row != null ? sqName(r) : '?'} hp ${r.health == null ? '?' : (r.health * 100).toFixed(0) + '%'}` +
      ` vigor ${r.vigor ?? '?'} meals ${r.meals ?? '?'} relics ${r.relics ?? '?'}` +
      `${r.safeLegs?.required === true ? ' SAFE-LEGS-REQUIRED' : ''}${r.room === UKGOTH ? ' INSIDE-599' : ''}${r.error ? ' ' + r.error : ''}`); }
    console.log(formatUkgothPlan(t));
    if (String(p.press) === 'true') console.log(t.order.length > PRESS_LANES.length ? `  PRESS: ${PRESS_LANES.length} lanes for ${t.order.length} bodies -- REFUSED` :
      t.order.map((a, i) => `  press ${a.padEnd(6)} lane ${i}: from ${sqName(squareOf(PRESS_LANES[i].start))} to ${sqName(squareOf(PRESS_LANES[i].land))}`).join(String.fromCharCode(10)));
    const lead = t.plan.latestMusterAt - Date.now();
    if (lead > Number(p.maxLeadMin) * 60_000) console.log(`  note: start no earlier than ${utc(t.plan.latestMusterAt - Number(p.maxLeadMin) * 60_000)} (maxLeadMin ${p.maxLeadMin})`);
    console.log('  (dry: nothing was claimed or moved)');
    return { agents: [], skipped: [{ agent: agents.join(','), why: 'dry run: nothing was claimed or moved' }] };
  },
  steps(p, state) {
    return compileGroupWalk(ukgothSpec(p)).steps(p.agent, state);
  },
};
