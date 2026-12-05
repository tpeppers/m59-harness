// A GROUP WALK: up to twenty characters through a chain of waypoints (muster -> A -> B -> C ...), each with its own
// stand square, single file where the ground is narrow, timed BACKWARDS from a deadline, with a barrier, an action
// and a straggler rule at any waypoint. One fleetScript run holds every body from the muster to the end.
//
//   group-walk agents=a,b,c plan=<json | path to .json>          walk the plan
//   group-walk agents=a,b,c plan=<...> dry=true                  print the schedule and the reads; drive nothing
//
// The plan as JSON (the REPL form; a script composes richer ones with compileGroupWalk, below):
//   { "key": "cv-to-tos", "home": 50, "deadline": {"at": "2026-12-04T08:00:00Z"} | {"gameHour": 0, "offsetMs": 5000},
//     "marginMs": 60000, "minHealth": 0.6,
//     "muster":    { "room": 2, "slots": ["r20c5","r20c7","r20c9"], "mover": "walkTo", "barrier": {"min": 1},
//                    "feed": {"above": 150} },
//     "waypoints": [ { "id": "A", "room": 599, "mover": "travel", "departGapMs": 10000, "estimate": {"kind":"hop","p90Ms":22200} },
//                    { "id": "B", "room": 599, "slots": "auto", "at": "r49c43", "mover": "fineCut",
//                      "estimate": {"kind":"room","squares":98} } ] }
//
// The pure planner (schedule, slots, single-file order, stragglers, the coordinator) is tools/m59-groupwalk.mjs and is
// tested offline by tools/m59-groupwalk-test.mjs; docs/m59-group-walk.md has the argument. Two rules that are the
// reason this exists rather than a shell loop over fleetscripts (the 2026-12-04 06:05Z Ukgoth batch):
//   * ONE DRIVER. Every barrier lives in this process; a run split into a "stage" process and a "go" process lets the
//     keeper settle each body onto its posting in between, which cancels the next walk ("movement cancelled by a newer
//     command"). liveStart refuses a body another live job holds.
//   * NEVER `cancel_movement` A HURT BODY. A body that drops out (health under the floor, a failed step, a straggler)
//     is marked dropped -- which wakes every barrier, so it never stalls the group -- and is left to the keeper's
//     survival layer, which this run never leases. Its tail only ever walks it home.
// Never stand a body on a door or its arrival square: a muster `slots` list (or `exclude`) must leave the landing of
// every door a group member can arrive by clear (the 2026-12-04 10:05Z run lost two bodies to that, plus a ledge).
// A muster `standable(point)` is a REACHABILITY test from those landings, never "is there floor here".
import { unlinkSync, mkdirSync, appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { walk, walkTo, crawlTo, verify, currentCallOrigin, healthFractionOf, splitFood, foodIn } from '../m59-fleetscript.mjs';
import { safeLegsFor } from '../m59-safelegs.mjs';
import { asAgents } from '../m59-fleetlib.mjs';
import { protocolToClient } from '../m59-finepos.mjs';
import { nextGameHourStart, readAnchorMs } from '../m59-dayclock.mjs';
import { groupRun, forgetRun, invocationId, planSchedule, maxBodiesFor, legEstimate, resolveDeadline, orderSingleFile, assignSlots,
         stragglerDecision, formatSchedule, toPoint, parseSquare, squareCentre, squareOf, dist, sqName,
         MAX_GROUP, MIN_OPEN_GAP, utc, pacific } from '../m59-groupwalk.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const LOG_DIR = join(ROOT, 'substrate', 'group-walks');
const safe = k => String(k).replace(/[^a-zA-Z0-9_.-]/g, '_');
export const stopFile = key => join(LOG_DIR, safe(key) + '.stop');
export const nextFile = key => join(LOG_DIR, safe(key) + '.next');
// A STOP OR SKIP FILE COUNTS ONLY IF IT WAS TOUCHED AFTER THE RUN BEGAN. One left behind by an earlier run of the
// same key (a crash, an abort the tail never cleaned) would otherwise stop every later attempt at that window.
const mtimeOf = f => { try { return statSync(f).mtimeMs; } catch { return null; } };
const freshFile = (f, bornAt) => { const m = mtimeOf(f); return m != null && m >= bornAt - 1000; };
export const stopRequestedFor = key => g => freshFile(stopFile(key), g?.bornAt ?? 0);
export const consumeNextFor = key => g => {
  const f = nextFile(key); const fresh = freshFile(f, g?.bornAt ?? 0);
  if (mtimeOf(f) == null) return false;
  try { unlinkSync(f); } catch {}
  return fresh;
};
const removeControlFiles = key => { for (const f of [stopFile(key), nextFile(key)]) { try { unlinkSync(f); } catch {} } };

/** A clock bound to this checkout's observed anchor (m59-dayclock), for game-hour deadlines. */
export const hourClock = (anchorMs = readAnchorMs()) => (hour, now, opts = {}) => nextGameHourStart(hour, now, anchorMs, opts);

/** One receipt row, appended (substrate/group-walks/<key>.jsonl; gitignored, written by a running fleet). */
export function receipt(key, row) {
  try { mkdirSync(LOG_DIR, { recursive: true });
        appendFileSync(join(LOG_DIR, safe(key) + '.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n'); }
  catch { /* a receipt is evidence, never a reason to stop a body */ }
}

/** Where a body stands, from `look` (never its fleet row): room, square, client point. */
export async function readPosition(call, agent) {
  const l = await call('look', { agent }, 30_000).catch(() => null);
  const y = l?.you, room = l?.room?.num ?? null;
  if (!y || !Number.isFinite(y.row) || !Number.isFinite(y.col)) return { room, row: null, col: null, x: null, y: null, look: l };
  // Protocol fine units on the wire (64 to a square, one square of margin); m59-finepos converts. A fine point that
  // disagrees with the square it came with is a stale half-read, so the square's centre stands in for it.
  const fine = Number.isFinite(y.x) && Number.isFinite(y.y) ? protocolToClient(y) : null;
  const c = fine && squareOf(fine).row === y.row && squareOf(fine).col === y.col ? fine : squareCentre(y);
  return { room, row: y.row, col: y.col, x: c.x, y: c.y, look: l };
}
export async function readHealth(call, agent) {
  const st = await call('status', { agent, brief: true }, 30_000).catch(() => null);
  return healthFractionOf(st);
}
export const vigorOf = st => { const v = Number(st?.vigor?.value ?? st?.vitals?.vigor?.value); return Number.isFinite(v) ? v : null; };
export async function readVigor(call, agent) {
  return vigorOf(await call('status', { agent, brief: true }, 30_000).catch(() => null));
}
/** The orders a body walks in under, and the posture it is given back afterwards. */
export async function readPosture(call, agent) {
  const st = await call('autopilot', { action: 'status', agent }, 30_000).catch(() => null);
  const pol = st?.policy ?? {};
  return { mode: st?.mode ?? null, farm_strategy: pol.farmStrategy ?? null, assigned_room: pol.assignedRoom ?? null,
           confine_rooms: Array.isArray(pol.confineRooms) ? pol.confineRooms : [], town_trips: pol.townTrips ?? null,
           survival: pol.survivalEnabled ?? st?.survivalEnabled ?? st?.survival_enabled ?? null,
           safe_legs: pol.safeLegs ?? null };
}

// ------------------------------------------------------------------ safe legs: a refusal, not a pause
/**
 * WILL THIS BODY'S KEEPER REFUSE TO CROSS ONE OF THESE ROOMS? `safe_legs.required: true` makes the keeper refuse any
 * crossing of a safe-leg room it cannot plan as a chain of walls -- and from some squares it never can (a declared
 * jump the fine-rail search cannot see; a corridor that does not reach the body). Fozzie (t12), 2026-12-04 10:05Z
 * window: a leftover Island posture made 599 mandatory, every walk to room 2 and home to 101 was refused within a
 * second for an hour, and the run read each refusal as a survival pause. Returns the refusal text, or null.
 *   rooms: every room the trip's walks cross or stand in (the waypoints, and the road to the muster)
 */
export function safeLegsRefusal(policy, rooms = []) {
  if (!policy || policy === false || policy.off === true || policy.required !== true) return null;
  const hit = [...new Set(rooms.map(Number).filter(Number.isFinite))].filter(r => safeLegsFor(r, policy));
  if (!hit.length) return null;
  return `its keeper REQUIRES safe legs in room${hit.length > 1 ? 's' : ''} ${hit.join(', ')} (safe_legs.required=true), ` +
    'and refuses every crossing it cannot plan as walls (safe_legs_required) -- set its safe_legs to null or required:false first';
}
/** Rooms on the road from `from` to `to` (the map's own route), or [] when the map cannot say. */
export async function roadRooms(from, to) {
  if (!Number.isFinite(Number(from)) || !Number.isFinite(Number(to)) || Number(from) === Number(to)) return [Number(from)].filter(Number.isFinite);
  try {
    const { loadMap, findPath } = await import('../m59-map.mjs');
    const p = findPath(loadMap(), Number(from), Number(to));
    return p?.found ? [Number(from), ...p.hops.map(h => Number(h.to))] : [Number(from)];
  } catch { return [Number(from)]; }
}

// ------------------------------------------------------------------ vigor: fed at the muster, not rested on the road
/**
 * EAT WHERE THE BODY STANDS UNTIL VIGOR IS ABOVE `above`, or until `until`. Resting stops at 80 of 200, and a body
 * that sets out near 80 crosses it within minutes of walking -- then any scratch is "hurt in a room that spawns
 * monsters", and the keeper's wall rung cancels the group's walk (Piggy, t14, 2026-12-04 09:56:41Z, vigor 79). The
 * biggest bite that cannot carry vigor past 200 (the server refuses those), never an inky cap; a bite that gains
 * nothing is a full stomach, so it waits for room. Never fails the body: it reports what it managed.
 */
const NEVER_EAT = /^inky.?cap/i;
export async function feedToVigor(ctx, { above = 150, until = Date.now() + 120_000, now = () => Date.now(),
                                          sleep = ms => new Promise(r => setTimeout(r, ms)), fullWaitMs = 45_000 } = {}) {
  const read = async () => vigorOf(await ctx.call('status', { agent: ctx.agent, brief: true }, 30_000).catch(() => null));
  const v0 = await read();
  let vigor = v0, meals = 0, why = 'time';
  while (now() < until) {
    if (vigor == null) { why = 'vigor unreadable'; break; }
    if (vigor > above) { why = 'above target'; break; }
    const inv = await ctx.call('inventory', { agent: ctx.agent }, 30_000).catch(() => null);
    const food = splitFood(inv?.items ?? []).food.filter(f => !NEVER_EAT.test(f.name) && f.nutrition > 0);
    if (!food.length) { why = 'no food'; break; }
    const bite = food.filter(f => vigor + f.nutrition <= 200).sort((a, b) => b.nutrition - a.nutrition)[0];
    if (!bite) { why = 'no bite fits under 200'; break; }
    await ctx.call('act', { agent: ctx.agent, verb: 'eat', target: bite.name }, 30_000).catch(() => null);
    await sleep(1500);
    const after = await read();
    if (after != null && after > vigor) { meals++; vigor = after; continue; }
    if (now() + fullWaitMs >= until) { why = 'stomach full, no time to wait'; break; }
    await sleep(fullWaitMs);
    vigor = await read();
  }
  return { ok: true, vigor_before: v0, vigor, meals, stopped: why, fed: vigor != null && vigor > above };
}

// ------------------------------------------------------------------ sharing inside the group
/**
 * WHO HANDS WHAT TO WHOM SO EVERY BODY CARRIES `each` (pure). `holdings` {agent: count}; `order` the bodies in file
 * order (recipients served in it). With `balance` (the default) the spares are spread too, so no one body carries the
 * group's margin: a body that drops takes only its own share with it (the 04:05Z run: t12 carried all 8 relics, hit
 * keeper_recovery_active at his turn, and the two bodies behind him had none). A donor never goes under its target.
 *   -> { moves: [{from, to, amount}], after: {agent: count}, short: [agents still under `each`] }
 */
export function planShares(holdings, { order = Object.keys(holdings), each = 1, balance = true } = {}) {
  const have = Object.fromEntries(order.map(a => [a, Math.max(0, Math.floor(Number(holdings[a]) || 0))]));
  const total = Object.values(have).reduce((x, y) => x + y, 0), n = Math.max(1, order.length);
  const base = Math.floor(total / n), extra = total - base * order.length;
  const target = Object.fromEntries(order.map((a, i) => [a, balance ? base + (i < extra ? 1 : 0) : each]));
  const moves = [];
  const give = (from, to, amount) => {
    have[from] -= amount; have[to] += amount;
    const m = moves.find(x => x.from === from && x.to === to);
    if (m) m.amount += amount; else moves.push({ from, to, amount });
  };
  // 1. THE FLOOR: every body up to `each`, from whoever has the most above `each`.
  for (const to of order) while (have[to] < each) {
    const d = order.filter(x => x !== to && have[x] > each).sort((x, y) => have[y] - have[x])[0];
    if (!d) break;
    give(d, to, Math.min(each - have[to], have[d] - each));
  }
  // 2. THE SPARES, spread: up to each body's target, from whoever is furthest above both its target and `each`.
  if (balance) for (const to of order) while (have[to] < target[to]) {
    const over = x => have[x] - Math.max(target[x], each);
    const d = order.filter(x => x !== to && over(x) > 0).sort((x, y) => over(y) - over(x))[0];
    if (!d) break;
    give(d, to, Math.min(target[to] - have[to], over(d)));
  }
  return { moves, after: have, short: order.filter(a => have[a] < each) };
}
/** Edible food in a pack, one row per stack WITH its id (foodIn keeps names only). Never an inky cap. */
export function foodStacks(items = []) {
  return (items ?? []).flatMap(i => { const f = foodIn([i])[0];
    return f && f.nutrition > 0 && !NEVER_EAT.test(f.name) ? [{ id: i.id ?? null, name: f.name, nutrition: f.nutrition, amount: f.amount }] : []; });
}
/**
 * WHO FEEDS WHOM AT THE MUSTER (pure). bodies: [{agent, vigor, food: foodStacks(...)}]. A body needs
 * `above + 1 - vigor` nutrition; what it carries covers that first. A donor gives only what is
 * beyond its own need and `keepMeals` meals, biggest bites first. Neediest (lowest vigor) first.
 *   -> { moves: [{from, to, name, amount, nutrition}], short: [{agent, missing}] }
 */
export function planFoodShares(bodies, { above = 150, keepMeals = 2 } = {}) {
  const sum = fs => fs.reduce((n, f) => n + f.nutrition * f.amount, 0);
  const B = bodies.filter(b => Number.isFinite(b.vigor)).map(b => ({ ...b, food: (b.food ?? []).map(f => ({ ...f })) }));
  const need = b => Math.max(0, above + 1 - b.vigor);
  const spare = b => {
    // What a donor can give: everything beyond its own need, keeping `keepMeals` of its biggest meals regardless.
    const own = need(b); const stacks = [...b.food].sort((x, y) => y.nutrition - x.nutrition);
    let kept = 0, keptN = 0; const give = [];
    for (const f of stacks) {
      let k = 0; while (k < f.amount && (keptN < keepMeals || kept < own)) { kept += f.nutrition; keptN++; k++; }
      if (f.amount - k > 0) give.push({ ...f, amount: f.amount - k });
    }
    return give;
  };
  const moves = [], short = [];
  for (const b of [...B].sort((x, y) => x.vigor - y.vigor)) {
    let missing = need(b) - sum(b.food);
    if (missing <= 0) continue;
    for (const d of B.filter(x => x !== b).sort((x, y) => sum(spare(y)) - sum(spare(x)))) {
      if (missing <= 0) break;
      for (const f of spare(d).sort((x, y) => y.nutrition - x.nutrition)) {
        if (missing <= 0) break;
        const amount = Math.min(f.amount, Math.ceil(missing / f.nutrition));
        if (!(amount > 0)) continue;
        const src = d.food.find(x => x.name === f.name && x.id === f.id); src.amount -= amount;
        const dst = b.food.find(x => x.name === f.name); if (dst) dst.amount += amount; else b.food.push({ ...f, id: null, amount });
        moves.push({ from: d.agent, to: b.agent, name: f.name, amount, nutrition: f.nutrition });
        missing -= amount * f.nutrition;
      }
    }
    if (missing > 0) short.push({ agent: b.agent, missing });
  }
  return { moves, short };
}
/** Count what matches in a pack (stacks count by amount). */
const countMatching = (items, match) => (items ?? []).filter(match).reduce((n, i) => n + Math.max(1, Number(i.amount) || 1), 0);
/**
 * ONE HAND-OVER BETWEEN TWO GROUP BODIES STANDING IN ONE ROOM, by id with its name and generation, nobody walking
 * (stationary supply), and VERIFIED BY COUNT on both sides afterwards -- `supply`'s own reply is a claim.
 *   match(item) -> bool picks the stacks; amount how many.
 */
export async function handOver(call, { from, to, match, amount, label = 'item', timeoutMs = 90_000 }) {
  const inv = async a => call('inventory', { agent: a }, 30_000).catch(() => null);
  const g0 = await inv(from), r0 = await inv(to);
  if (!g0?.items || !r0?.items) return { ok: false, moved: 0, why: `could not read ${!g0?.items ? from : to}'s pack` };
  const before = { from: countMatching(g0.items, match), to: countMatching(r0.items, match) };
  const stacks = g0.items.filter(i => match(i) && Number(i.id) > 0).sort((a, b) => (Number(b.amount) || 1) - (Number(a.amount) || 1));
  const what = []; let left = amount;
  for (const s of stacks) { if (left <= 0) break; const n = Math.min(left, Math.max(1, Number(s.amount) || 1));
    what.push({ id: Number(s.id), amount: n, name: String(s.name) }); left -= n; }
  if (!what.length) return { ok: false, moved: 0, why: `${from} carries no ${label}` };
  const reply = await call('supply', { from, to, what, who_travels: 'neither', stationary: true, no_dropoff: true,
    ...(Number.isFinite(g0.ids_as_of) ? { ids_as_of: g0.ids_as_of } : {}) }, timeoutMs).catch(e => ({ error: e.message }));
  const g1 = await inv(from), r1 = await inv(to);
  const after = { from: g1?.items ? countMatching(g1.items, match) : null, to: r1?.items ? countMatching(r1.items, match) : null };
  const moved = after.to == null ? 0 : Math.max(0, after.to - before.to);
  const ok = moved >= Math.min(amount, before.from);
  return { ok, moved, before, after, why: ok ? null : `${label} ${from} -> ${to}: ${moved} of ${amount} arrived` +
    `${reply?.error || reply?.reason ? ` (${reply.error ?? reply.reason})` : ''}` };
}
/**
 * THE SHARE AT A WAYPOINT, run once for the group (every body awaits the same promise). `w.share`:
 *   { items: [{ label, match(item) -> bool, each = 1, balance = true }], food: { above = 150, keepMeals = 2 },
 *     onShared(g, { counts }) }
 * -> { byAgent: { agent: { [label]: count, food_received } }, counts: { label: {agent: n} }, moves: [...] }
 */
export async function shareAt(call, g, w, { until = Infinity, say = () => {}, key = g.key, readyWp = null } = {}) {
  const here = () => g.live().filter(a => g.has(w.id, a));
  // NOBODY IS TRADED WITH MID-MEAL: wait for every body here to finish eating its own food first (bounded).
  if (readyWp) while (g.now() < until && !here().every(a => g.has(readyWp, a))) await g.sleep(1000);
  const byAgent = {}, counts = {}, done = [];
  const time = () => g.now() < until;
  const inv = async a => (await call('inventory', { agent: a }, 30_000).catch(() => null))?.items ?? null;
  for (const it of w.share.items ?? []) {
    const bodies = g.order.filter(a => here().includes(a));
    const holdings = {}; for (const a of bodies) { const items = await inv(a); holdings[a] = items ? countMatching(items, it.match) : 0; }
    const plan = planShares(holdings, { order: bodies, each: it.each ?? 1, balance: it.balance !== false });
    for (const m of plan.moves) {
      if (!time()) { say(`share ${it.label}: out of time before ${m.from} -> ${m.to}`); break; }
      if (!here().includes(m.from) || !here().includes(m.to)) continue;
      const r = await handOver(call, { from: m.from, to: m.to, match: it.match, amount: m.amount, label: it.label });
      done.push({ ...m, label: it.label, ok: r.ok, moved: r.moved, why: r.why });
      receipt(key, { kind: 'share', label: it.label, from: m.from, to: m.to, amount: m.amount, moved: r.moved, ok: r.ok, why: r.why });
      say(`share ${it.label}: ${m.from} -> ${m.to} x${m.amount}: ${r.ok ? 'verified' : r.why}`);
    }
    // THE COUNTS THE RELAY USES ARE READ BACK, never the plan's arithmetic.
    counts[it.label] = {};
    for (const a of bodies) { const items = await inv(a); counts[it.label][a] = items ? countMatching(items, it.match) : (holdings[a] ?? 0);
      (byAgent[a] ??= {})[it.label] = counts[it.label][a]; }
    const short = bodies.filter(a => counts[it.label][a] < (it.each ?? 1));
    if (short.length) say(`share ${it.label}: still under ${it.each ?? 1}: ${short.join(', ')}`);
  }
  if (w.share.food && time()) {
    const above = Number(w.share.food.above ?? 150);
    const bodies = [];
    for (const a of here()) {
      const v = vigorOf(await call('status', { agent: a, brief: true }, 30_000).catch(() => null));
      bodies.push({ agent: a, vigor: v, food: foodStacks(await inv(a) ?? []) });
    }
    const plan = planFoodShares(bodies, { above, keepMeals: w.share.food.keepMeals ?? 2 });
    for (const m of plan.moves) {
      if (!time()) { say(`share food: out of time before ${m.from} -> ${m.to}`); break; }
      const match = i => String(i?.name ?? '').trim().toLowerCase() === m.name.toLowerCase();
      const r = await handOver(call, { from: m.from, to: m.to, match, amount: m.amount, label: m.name });
      (byAgent[m.to] ??= {}).food_received = (byAgent[m.to].food_received ?? 0) + r.moved;
      done.push({ ...m, label: 'food', ok: r.ok, moved: r.moved, why: r.why });
      receipt(key, { kind: 'share', label: 'food', ...m, moved: r.moved, ok: r.ok, why: r.why });
      say(`share food: ${m.from} -> ${m.to} ${m.amount} ${m.name}: ${r.ok ? 'verified' : r.why}`);
    }
    for (const s of plan.short) say(`share food: ${s.agent} is still ${s.missing} nutrition short of ${above} (nobody has it to spare)`);
  }
  const out = { byAgent, counts, moves: done };
  if (typeof w.share.onShared === 'function') { try { await w.share.onShared(g, out); } catch (e) { say(`share: onShared: ${e.message}`); } }
  return out;
}

// ------------------------------------------------------------------ the spec
function normaliseWaypoint(wp, i, prev) {
  const id = wp.id ?? (i === 0 ? 'muster' : `wp${i}`);
  const room = Number(wp.room);
  if (!Number.isInteger(room) || room <= 0) throw Error(`waypoint ${id}: room must be a map number`);
  const mover = wp.mover ?? (prev && prev.room === room ? 'walkTo' : 'travel');
  const okMover = typeof mover === 'function' || ['travel', 'walkTo', 'crawl', 'fineCut', 'none'].includes(mover);
  if (!okMover) throw Error(`waypoint ${id}: mover must be travel | walkTo | crawl | fineCut | none | a function`);
  const at = wp.at == null ? null : toPoint(typeof wp.at === 'string' ? parseSquare(wp.at) : wp.at);
  let slots = wp.slots ?? null;
  if (Array.isArray(slots)) slots = slots.map(s => toPoint(typeof s === 'string' ? parseSquare(s) : s));
  else if (slots != null && slots !== 'auto' && typeof slots !== 'function') throw Error(`waypoint ${id}: slots must be 'auto', a list or a function`);
  return { ...wp, id, room, mover, at, slots, departGapMs: Number(wp.departGapMs) || 0, slackMs: Number(wp.slackMs) || 0,
           within: wp.within, order: wp.order ?? 'singleFile' };
}
export function normaliseSpec(spec) {
  const agents = asAgents(spec.agents);
  if (!spec.key) throw Error('a group walk needs a key (its receipts, stop file and convoy are named after it)');
  if (!agents.length) throw Error('a group walk needs agents');
  if (agents.length > MAX_GROUP) throw Error(`a group walk takes at most ${MAX_GROUP} characters (${agents.length} given)`);
  if (!spec.muster) throw Error('a group walk needs a muster waypoint');
  const raw = [{ id: 'muster', ...spec.muster }, ...(spec.waypoints ?? [])];
  const wps = []; for (const [i, w] of raw.entries()) wps.push(normaliseWaypoint(w, i, wps[i - 1]));
  const ids = new Set(); for (const w of wps) { if (ids.has(w.id)) throw Error(`duplicate waypoint id ${w.id}`); ids.add(w.id); }
  if (spec.parallel === false) throw Error('a group walk cannot run with parallel:false: its barriers would deadlock');
  return { ...spec, agents, waypoints: wps, marginMs: spec.marginMs ?? 60_000, minHealth: spec.minHealth ?? 0.6,
           home: spec.home == null ? null : Number(spec.home) };
}
/** Every room the trip's walks touch: the road to the muster, each waypoint, and the road home. */
export async function tripRooms(spec, startRoom) {
  const wps = spec.waypoints ?? [];
  const rooms = [...await roadRooms(startRoom, wps[0]?.room), ...wps.map(w => w.room)];
  if (spec.home != null && wps.length) rooms.push(...await roadRooms(wps.at(-1).room, spec.home));
  return [...new Set(rooms.filter(Number.isFinite))];
}
/** The legs the schedule is worked over: one per waypoint, the muster first. */
export function scheduleLegs(spec) {
  // A script that knows its trip better than one leg per waypoint supplies the legs itself (index k = waypoint k).
  if (Array.isArray(spec.legs)) return spec.legs;
  return spec.waypoints.map((w, k) => ({ id: w.id, ms: legEstimate(w.estimate ?? { kind: 'fixed', ms: k === 0 ? 180_000 : 0 }),
    departGapMs: w.departGapMs, slackMs: w.slackMs,
    ...(w.serialEstimate ? { serial: w.serialEstimate } : {}) }));
}
export function planFor(spec, { now = Date.now(), bodies = spec.agents.length, nextHourStart = hourClock() } = {}) {
  const deadlineAt = resolveDeadline(spec.deadline, { now, nextHourStart });
  const legs = scheduleLegs(spec);
  const plan = planSchedule({ legs, bodies, deadlineAt, marginMs: spec.marginMs, now });
  return { ...plan, maxBodies: maxBodiesFor({ legs, deadlineAt, marginMs: spec.marginMs, now }) };
}

// ------------------------------------------------------------------ actions (a closed set, so a plan stays checkable)
export const ACTION_KINDS = Object.freeze(['steps', 'waitUntil', 'serial', 'roles', 'all', 'seq']);
function checkAction(a, where) {
  if (!a) return;
  if (!ACTION_KINDS.includes(a.kind)) throw Error(`${where}: action kind must be one of ${ACTION_KINDS.join(', ')}`);
  if (a.kind === 'seq') a.actions.forEach((x, i) => checkAction(x, `${where}.seq[${i}]`));
}

/**
 * COMPILE A GROUP WALK into FleetScript steps for each body.
 *   -> { spec, steps(agent, state), group(), plan(now) }
 * `steps` is what a script returns from its own `steps` (or splices into a longer list). Every coordination step
 * is a `verify` over the in-process run `group()`; every body's tail runs `always`.
 */
export function compileGroupWalk(rawSpec) {
  const spec = normaliseSpec(rawSpec);
  for (const w of spec.waypoints) checkAction(w.action, `waypoint ${w.id}`);
  const key = spec.key, runId = spec.runId ?? null;
  // `runOptions` is the test seam (a virtual clock); a real run never passes it.
  const group = () => groupRun(key, spec.agents, { runId, stopRequested: stopRequestedFor(key), skipRequested: consumeNextFor(key), ...(spec.runOptions ?? {}) });
  const nextHourStart = spec.clock ?? hourClock();
  const say = (...a) => (spec.onLog ?? console.log)(`[group ${key}] ` + a.join(' '));

  // A STEP THAT FAILS MARKS NOTHING BY ITSELF, so every coordination step goes through here: a thrown error or a
  // refusal drops the body (waking every barrier) before the runner unwinds it to its tail.
  const gstep = (label, fn) => verify(async ctx => {
    const g = group();
    g.begun.add(ctx.agent);
    if (g.dropped.has(ctx.agent)) return { ok: false, why: `dropped: ${g.dropped.get(ctx.agent)}` };
    if (g.checkStop()) { g.drop(ctx.agent, g.stopped); return { ok: false, why: `run stopped: ${g.stopped}` }; }
    let r;
    try { r = await fn(ctx, g); } catch (e) { r = { ok: false, why: e.message }; }
    const ok = r !== null && typeof r === 'object' && 'ok' in r ? !!r.ok : !!r;
    if (!ok) { const why = (r && r.why) || `${label} failed`; g.drop(ctx.agent, `${label}: ${why}`); receipt(key, { agent: ctx.agent, step: label, ok: false, why }); }
    return r;
  }, `${label} (group ${key})`, label);

  const healthy = async (ctx) => {
    const h = await readHealth(ctx.call, ctx.agent);
    if (h != null && h < spec.minHealth) return { ok: false, why: `health ${(h * 100).toFixed(0)}% is under the group floor ${(spec.minHealth * 100).toFixed(0)}%` };
    return { ok: true, health: h };
  };
  /** Sleep to `t` in short pieces, re-reading health so a body hurt while it waits drops out instead of waiting hurt. */
  const waitHealthy = async (ctx, g, t, pollMs = 2000) => {
    const since = g.now();   // a group skip seen at any point of this wait ends it, between health reads included
    for (;;) {
      const r = await g.waitUntil(Math.min(t, g.now() + pollMs), ctx.agent, { since });
      if (!r.ok) return r;
      if (r.skipped) return { ok: true, skipped: true };
      const h = await healthy(ctx); if (!h.ok) return h;
      if (g.now() >= t) return { ok: true };
    }
  };

  // THE PLAN, made once by whichever body gets there first, from every body's live read.
  const planOnce = (g) => (g.data.planP ??= (async () => {
    const reads = g.data.reads ?? {};
    const live = g.live();
    const plan = planFor(spec, { now: g.now(), bodies: live.length, nextHourStart });
    const head = spec.waypoints[0].at ?? spec.waypoints[0].slots?.[0] ?? null;
    const order = spec.order ? spec.order(live, reads, g) : orderSingleFile(live.map(a => ({ agent: a,
      pos: reads[a]?.room === spec.waypoints[0].room ? reads[a] : null, health: reads[a]?.health ?? 0, scarce: reads[a]?.scarce ?? 0 })),
      { head });
    g.setOrder(order);
    // A body the plan left out (unfit, over the cap) leaves the group now rather than walking on unscheduled.
    for (const a of live) if (!order.includes(a)) g.drop(a, 'left out by the plan');
    g.data.plan = plan;
    // Slots per waypoint, in file order.
    for (const w of spec.waypoints) {
      let pts = null;
      if (typeof w.slots === 'function') pts = await w.slots(order, g, reads);
      else if (Array.isArray(w.slots)) {
        const a = assignSlots(w.slots, order.length, { minGap: w.minGap ?? MIN_OPEN_GAP, exclude: w.exclude ?? [] });
        if (!a.ok) return { ok: false, why: `waypoint ${w.id}: ${a.why}` };
        pts = a.slots;
      } else if (w.slots === 'auto' && w.at) {
        const cands = []; const r0 = w.at.row, c0 = w.at.col;
        for (let rad = 1; rad <= 4; rad++) for (let r = r0 - rad; r <= r0 + rad; r++) for (let c = c0 - rad; c <= c0 + rad; c++)
          if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) === rad && r > 0 && c > 0) cands.push({ row: r, col: c });
        const a = assignSlots(cands, order.length, { minGap: w.minGap ?? MIN_OPEN_GAP, exclude: [w.at, ...(w.exclude ?? [])], standable: w.standable ?? null });
        if (!a.ok) return { ok: false, why: `waypoint ${w.id}: ${a.why}` };
        pts = a.slots;
      }
      if (pts) for (const [i, a] of order.entries()) { if (!g.slots.has(w.id)) g.slots.set(w.id, new Map()); g.slots.get(w.id).set(a, pts[i]); }
    }
    if (typeof spec.onPlan === 'function') { const r = await spec.onPlan(g, plan, reads); if (r && r.ok === false) return r; }
    const fits = plan.fits || spec.allowLate === true;
    say(formatSchedule(plan, { agents: order }).split('\n').join('\n  '));
    receipt(key, { kind: 'plan', order, plan: { deadlineAt: plan.deadlineAt, latestMusterAt: plan.latestMusterAt, slackMs: plan.slackMs, fits: plan.fits, maxBodies: plan.maxBodies } });
    if (!fits) return { ok: false, why: `the schedule does not fit: ${live.length} bodies need to muster by ${utc(plan.latestMusterAt)} ` +
      `(${Math.round(-plan.slackMs / 1000)} s ago); the largest group that still fits is ${plan.maxBodies}` };
    if (Number.isFinite(spec.maxLeadMs) && plan.slackMs > spec.maxLeadMs)
      return { ok: false, why: `too early: the group would stand ${Math.round(plan.slackMs / 60000)} min at the muster (limit ${Math.round(spec.maxLeadMs / 60000)}); start after ${utc(plan.latestMusterAt - spec.maxLeadMs)}` };
    return { ok: true };
  })());
  const slotOf = (g, wpId, agent) => g.slots.get(wpId)?.get(agent) ?? null;
  const departAt = (g, k, agent) => g.data.plan?.legs?.[k]?.depart?.[Math.max(0, g.indexOf(agent))] ?? 0;

  function compileAction(a, agent, state, where) {
    if (!a) return [];
    switch (a.kind) {
      case 'steps': return a.steps(agent, state, group);
      case 'seq': return a.actions.flatMap((x, i) => compileAction(x, agent, state, `${where}.${i}`));
      case 'waitUntil': return [gstep(`${where}: wait`, async (ctx, g) => {
        const t = typeof a.at === 'function' ? a.at(g) : resolveDeadline(a.at, { now: g.now(), nextHourStart });
        say(`${ctx.agent} waits until ${utc(t)} (${pacific(t)})`);
        return waitHealthy(ctx, g, t);
      })];
      case 'serial': return [gstep(`${where}: serial`, async (ctx, g) => {
        const turnKey = a.key ?? where;
        const opts = { ready: a.ready ?? null, notBefore: a.notBefore ?? 0, lateAfter: a.lateAfter ?? null };
        const t = await g.turn(turnKey, ctx.agent, opts);
        if (!t.ok) return t;
        // `requeue()`: give the turn up unfinished, go to the back of the line, and resolve when it comes round again.
        const requeue = async () => { g.requeue(turnKey, ctx.agent); return g.turn(turnKey, ctx.agent, opts); };
        try { return await a.each(ctx, g, { index: t.index, release: () => g.release(turnKey, ctx.agent), requeue }); }
        finally { g.release(turnKey, ctx.agent); }
      })];
      case 'roles': return [gstep(`${where}: roles`, async (ctx, g) => {
        const memo = g.data[`roles:${where}`] ??= Object.fromEntries(Object.entries(a.roles).map(([r, pick]) => [r, pick(g.live(), g)]));
        let out = { ok: true };
        for (const [role, who] of Object.entries(memo)) if (who === ctx.agent && a.run?.[role]) { out = await a.run[role](ctx, g); if (out && out.ok === false) return out; }
        return out;
      })];
      case 'all': return [gstep(`${where}: all`, async (ctx, g) => {
        // THE STAGGER IS ANCHORED TO THE FIRST BODY THROUGH, not to each body's own arrival: body i goes no earlier
        // than first + i*staggerMs, and a body that arrives after its moment goes at once. Counting from each arrival
        // made a late crosser -- file 19, into the box at hour 0 + 4:24 -- wait a further 18 s for bodies that had
        // melded minutes before, and run out of hour (review, 2026-12-04).
        const i = g.live().filter(x => g.order.includes(x)).sort((x, y) => g.indexOf(x) - g.indexOf(y)).indexOf(ctx.agent);
        const first = (g.data[`all:${where}`] ??= g.now());
        if (a.staggerMs && i > 0 && g.now() < first + i * a.staggerMs) {
          const w = await g.waitUntil(first + i * a.staggerMs, ctx.agent); if (!w.ok) return w;
        }
        return a.run(ctx, g);
      })];
    }
    throw Error(`unknown action ${a.kind}`);
  }

  function steps(agent, state = {}) {
    const out = [];
    // 1. PREFLIGHT: every body reads itself, then one plan for the group.
    out.push(gstep('preflight', async (ctx, g) => {
      const pos = await readPosition(ctx.call, ctx.agent);
      const health = await readHealth(ctx.call, ctx.agent);
      const posture = await readPosture(ctx.call, ctx.agent);
      const extra = spec.read ? await spec.read(ctx, g) : {};
      (g.data.reads ??= {})[ctx.agent] = { ...pos, look: undefined, health, posture, ...extra };
      ctx.state.groupPosture = posture;
      let refusal = null;
      if (pos.room == null) refusal = 'no position from look';
      else if (health != null && health < spec.minHealth) refusal = `health ${(health * 100).toFixed(0)}% under the group floor`;
      else if (posture.survival === false) refusal = 'survival is switched off for this body';
      else if (posture.safe_legs?.required === true) {
        // A KEEPER THAT REQUIRES SAFE LEGS ON THIS TRIP'S ROAD IS RELAXED FOR THE TRIP, not dropped: the posture step
        // below sets required:false (the default, and what every other body crossed 599 under) BEFORE anything
        // walks, and the orders-back step puts the original back AFTER the walk home. The mover still plans safe legs
        // first; it only stops refusing when no wall chain exists (Fozzie, 599 r4c63 -> r2c27: "no plan (detour)").
        // `relaxSafeLegs: false`, or no posture step, keeps the refusal.
        const legs = safeLegsRefusal(posture.safe_legs, await tripRooms(spec, pos.room));
        if (legs && spec.posture !== false && spec.relaxSafeLegs !== false) {
          ctx.state.groupRelaxSafeLegs = posture.safe_legs;
          say(`${ctx.agent} ${legs.replace(/ -- set its .*$/, '')}: relaxed to required:false for this trip, restored after the walk home`);
        } else refusal = legs;
      }
      if (!refusal && safeLegsFor(pos.room, posture.safe_legs ?? null))
        say(`${ctx.agent} starts INSIDE a safe-leg room (${pos.room} at ${sqName(pos)}): its first walk is a crossing of that room`);
      if (!refusal && spec.check) { const c = await spec.check(ctx, g, g.data.reads[ctx.agent]); if (c && c.ok === false) refusal = c.why; }
      if (refusal) return { ok: false, why: refusal };
      const b = await g.barrier('preflight', ctx.agent, { min: 1, deadlineAt: g.now() + 90_000, stragglers: 'drop', onTimeout: 'proceed' });
      if (b.verdict === 'abort') return { ok: false, why: b.why };
      const p = await planOnce(g);
      if (!p.ok) { g.stop(p.why); return p; }
      return { ok: true };
    }));
    // 2. POSTURE, once, before anything walks: a body the claim lets go of must head home, never back to a farm.
    if (spec.posture !== false) out.push(gstep('posture', async (ctx) => {
      const during = { mode: 'survive', confine_rooms: [], town_trips: false,
        ...(spec.home ? { assigned_room: spec.home } : {}), ...(ctx.state.groupPosture?.farm_strategy ? { farm_strategy: null } : {}),
        ...(ctx.state.groupRelaxSafeLegs ? { safe_legs: { ...ctx.state.groupRelaxSafeLegs, required: false } } : {}),
        ...(spec.posture?.during ?? {}) };
      const r = await ctx.call('autopilot', { action: 'start', agent: ctx.agent, ...during, why: `group-walk ${key}: walking with the group` }, 60_000)
        .catch(e => ({ error: e.message }));
      if (r?.error) return { ok: false, why: `could not set the walking posture: ${r.error}` };
      ctx.state.groupPostureSet = true;
      return { ok: true };
    }));
    // 3. EACH WAYPOINT: wait for this body's departure, move, read back, barrier, action.
    let prevRoom = null;
    for (const [k, w] of spec.waypoints.entries()) {
      const hold = w.holdUntilDepart ?? (k > 0 && w.departGapMs > 0);
      if (hold) out.push(gstep(`${w.id}: depart`, async (ctx, g) => {
        const t = departAt(g, k, ctx.agent);
        if (t > g.now()) say(`${ctx.agent} departs for ${w.id} at ${utc(t)}`);
        return waitHealthy(ctx, g, t);
      }));
      else out.push(gstep(`${w.id}: health`, ctx => healthy(ctx)));
      if (w.room !== prevRoom && w.mover !== 'none') out.push(walk(w.room, { minHealth: spec.walkMinHealth ?? spec.minHealth, why: `group ${key}: ${w.id}` }));
      const slotted = w.slots != null;
      const sc = s => (s?.col ?? null), sr = s => (s?.row ?? null);
      if ((slotted || (w.at && w.mover !== 'travel')) && w.mover !== 'none') {
        const target = st => (slotted ? st.groupSlots?.[w.id] : null) ?? w.at;
        // The dynamic target reads state.groupSlots, which this fills just before the mover runs.
        out.push(gstep(`${w.id}: slot`, async (ctx, g) => {
          (ctx.state.groupSlots ??= {})[w.id] = slotOf(g, w.id, ctx.agent) ?? w.at;
          return ctx.state.groupSlots[w.id] ? { ok: true, slot: sqName(ctx.state.groupSlots[w.id]) } : { ok: false, why: `no stand square at ${w.id}` };
        }));
        if (w.mover === 'walkTo' || w.mover === 'travel') {
          // WALK FOR THE DISTANCE, CRAWL FOR THE LAST SQUARES, AND LET THE READ-BACK JUDGE. `walk_to` plans on the
          // coarse grid, and with bodies standing in the near lane it slid t19 into r20c12 -- the foot of the 9600
          // shelf, one square short of r19c13 -- and failed "no movement at r20c12 across two attempts", dropping a
          // body that was one square from its post (2026-12-05 01:20Z). Both moves are optional: the `arrived` step
          // below (within + 1 square of the stand square, read from `look`) is the only verdict.
          out.push(walkTo(st => sc(target(st)), st => sr(target(st)), { room: w.room, within: w.within ?? 0, deadlineMs: w.deadlineMs ?? 180_000,
            why: `group ${key}: ${w.id} stand square`, ...(w.finishCrawl === false ? {} : { optional: true }) }));
          if (w.finishCrawl !== false)
            out.push(crawlTo(st => sc(target(st)), st => sr(target(st)), { room: w.room, within: w.within ?? 0, bodyRetries: 8,
              deadlineMs: w.crawlDeadlineMs ?? 90_000, optional: true }));
        }
        else if (w.mover === 'crawl')
          out.push(crawlTo(st => sc(target(st)), st => sr(target(st)), { room: w.room, within: w.within ?? 0, bodyRetries: 8, deadlineMs: w.deadlineMs ?? 180_000 }));
        else if (w.mover === 'fineCut')
          out.push(gstep(`${w.id}: fine cut`, async (ctx) => fineCutMover(ctx, w, target(ctx.state),
            { key, agents: spec.agents, names: spec.names, timeoutMs: fineCutBudgetMs(w) })));
        else if (typeof w.mover === 'function')
          out.push(gstep(`${w.id}: move`, async (ctx, g) => w.mover(ctx, target(ctx.state), g)));
      }
      out.push(gstep(`${w.id}: arrived`, async (ctx, g) => {
        const p = await readPosition(ctx.call, ctx.agent);
        if (p.room !== w.room) return { ok: false, why: `in room ${p.room}, not ${w.room}` };
        const s = ctx.state.groupSlots?.[w.id] ?? (w.at && w.mover !== 'travel' ? w.at : null);
        if (s && Number.isFinite(p.x)) {
          const within = (w.within ?? 0) + 1;   // squares, Chebyshev, around the stand square
          if (Math.max(Math.abs(p.row - s.row), Math.abs(p.col - s.col)) > within)
            return { ok: false, why: `at ${sqName(p)}, not within ${within} of ${sqName(s)}` };
        }
        g.arrive(w.id, ctx.agent);
        receipt(key, { agent: ctx.agent, at_waypoint: w.id, room: p.room, square: sqName(p) });
        return { ok: true, at: sqName(p) };
      }));
      // FED BEFORE THE NEXT LEG, while the group waits anyway: bounded by this leg's own end in the schedule, and never
      // a reason to drop the body (a body that could not eat is still the keeper's to rest; it is said, not refused).
      if (w.feed) out.push(gstep(`${w.id}: feed`, async (ctx, g) => {
        const above = Number(w.feed.above ?? 150);
        const end = g.data.plan?.legs?.[k]?.end ?? Infinity;
        const until = Math.min(end - 15_000, g.now() + (Number(w.feed.maxMs) || 10 * 60_000));
        if (!(until > g.now())) { g.arrive(`${w.id}:fed`, ctx.agent); return { ok: true, skipped: 'no time to eat before the next leg' }; }
        const r = await feedToVigor(ctx, { above, until, now: () => g.now(), sleep: ms => g.sleep(ms) });
        if (r.meals || !r.fed) say(`${ctx.agent} vigor ${r.vigor_before ?? '?'} -> ${r.vigor ?? '?'} over ${r.meals} meal(s) (${r.stopped})` +
          (r.fed ? '' : `: under ${above}, a scratch on the road sends it to a wall`));
        receipt(key, { agent: ctx.agent, kind: 'feed', at_waypoint: w.id, ...r });
        g.arrive(`${w.id}:fed`, ctx.agent);
        return { ok: true, ...r };
      }));
      if (w.barrier) out.push(gstep(`${w.id}: barrier`, async (ctx, g) => {
        const b = w.barrier;
        const deadlineAt = typeof b.untilAt === 'function' ? b.untilAt(g) : Number.isFinite(b.untilAt) ? b.untilAt
          : Number.isFinite(b.timeoutMs) ? g.now() + b.timeoutMs : (g.data.plan?.legs?.[k]?.end ?? Infinity);
        const d = await g.barrier(w.id, ctx.agent, { ...b, deadlineAt });
        say(`${ctx.agent} at ${w.id}: ${d.verdict} (${d.why})${d.drop.length ? ` dropped ${d.drop.join(',')}` : ''}`);
        if (d.verdict === 'abort') { if (b.onTimeout !== 'proceed') g.stop(`barrier ${w.id}: ${d.why}`); return { ok: false, why: d.why }; }
        return { ok: !g.dropped.has(ctx.agent), why: g.dropped.get(ctx.agent) };
      }));
      // SHARED OUT INSIDE THE GROUP, once, while everybody stands at this waypoint: items so each body carries its
      // own (a relic each, not eight on one body that can drop), and food to the bodies that cannot feed themselves.
      // Then those bodies eat. Never a reason to drop anybody; what could not be shared is said.
      if (w.share) {
        out.push(gstep(`${w.id}: share`, async (ctx, g) => {
          const end = g.data.plan?.legs?.[k]?.end ?? Infinity;
          const until = Math.min(end - 20_000, g.now() + (Number(w.share.maxMs) || 6 * 60_000));
          const r = await (g.data[`share:${w.id}`] ??= shareAt(ctx.call, g, w, { until, say, key, readyWp: w.feed ? `${w.id}:fed` : null })
            .catch(e => { say(`share at ${w.id} failed: ${e.message} -- carrying on with what each body holds`); return { byAgent: {}, counts: {}, moves: [], error: e.message }; }));
          return { ok: true, ...(r.byAgent?.[ctx.agent] ?? {}) };
        }));
        if (w.share.food) out.push(gstep(`${w.id}: eat what was shared`, async (ctx, g) => {
          const got = g.data[`share:${w.id}`] ? (await g.data[`share:${w.id}`]).byAgent?.[ctx.agent]?.food_received ?? 0 : 0;
          if (!got) return { ok: true, skipped: 'received no food' };
          const above = Number(w.share.food.above ?? 150);
          const end = g.data.plan?.legs?.[k]?.end ?? Infinity;
          const until = Math.min(end - 15_000, g.now() + 5 * 60_000);
          if (!(until > g.now())) return { ok: true, skipped: 'no time to eat before the next leg' };
          const r = await feedToVigor(ctx, { above, until, now: () => g.now(), sleep: ms => g.sleep(ms) });
          say(`${ctx.agent} ate shared food: vigor ${r.vigor_before ?? '?'} -> ${r.vigor ?? '?'} over ${r.meals} meal(s) (${r.stopped})`);
          receipt(key, { agent: ctx.agent, kind: 'feed-shared', at_waypoint: w.id, ...r });
          return { ok: true, ...r };
        }));
      }
      out.push(...compileAction(w.action, agent, state, w.id));
      prevRoom = w.room;
    }
    out.push(gstep('done', async (ctx, g) => { ctx.state.groupDone = true; g.arrive('done', ctx.agent); return { ok: true }; }));
    // 4. THE TAIL, ALWAYS: mark a failed body dropped, its own retreat, the walk home, the orders back, the receipt.
    const always = s => ({ ...s, always: true });
    out.push(always(verify(async ctx => {
      const g = group();
      if (!ctx.state.groupDone) {
        const failed = Object.entries(ctx.state.results ?? {}).reverse().find(([, r]) => r && r.ok === false);
        g.drop(ctx.agent, failed?.[1]?.why ?? 'did not finish');
        if (typeof spec.dropTail === 'function') {
          try { await spec.dropTail(ctx, g, { reason: g.dropped.get(ctx.agent) }); } catch (e) { say(`${ctx.agent} drop tail: ${e.message}`); }
        }
      }
      return true;
    }, 'group bookkeeping', 'group: tail')));
    for (const s of (typeof spec.tail === 'function' ? spec.tail(agent, state) : spec.tail ?? [])) out.push(always(s));
    if (spec.home && !spec.tail) out.push(always(walk(spec.home, { why: `group ${key}: home` })));
    if (spec.posture !== false) out.push(always(verify(async ctx => {
      if (!ctx.state.groupPostureSet) return true;
      const o = ctx.state.groupPosture ?? {};
      const back = o.farm_strategy ? { mode: o.mode ?? 'farm', farm_strategy: o.farm_strategy }
        : { mode: o.mode ?? 'survive', assigned_room: spec.posture?.after?.assigned_room ?? spec.home ?? o.assigned_room, confine_rooms: o.confine_rooms ?? [] };
      if (o.town_trips != null) back.town_trips = o.town_trips;
      if (ctx.state.groupRelaxSafeLegs) back.safe_legs = ctx.state.groupRelaxSafeLegs;
      const r = await ctx.call('autopilot', { action: 'start', agent: ctx.agent, ...back, ...(spec.posture?.after ?? {}), why: `group-walk ${key}: orders restored` }, 60_000)
        .catch(e => ({ error: e.message }));
      receipt(key, { agent: ctx.agent, kind: 'posture-restored', back, error: r?.error ?? null });
      return true;
    }, 'restore the orders', 'group: orders back')));
    out.push(always(verify(async ctx => {
      const g = group();
      receipt(key, { agent: ctx.agent, kind: 'end', done: !!ctx.state.groupDone, dropped: g.dropped.get(ctx.agent) ?? null });
      // The last body out forgets the run and clears its stop and skip files, so the next attempt starts clean.
      g.ended.add(ctx.agent);
      if (g.finished()) { forgetRun(key, runId); removeControlFiles(key); }
      return true;
    }, 'receipt', 'group: receipt')));
    return out;
  }
  return { spec, steps, group, plan: (now = Date.now(), bodies) => planFor(spec, { now, bodies, nextHourStart }) };
}

/**
 * THE IN-ROOM MOVER FOR OPEN, INTERESTING GROUND: a checked fine cut from the body's exact position to its stand
 * square (m59-fine-cut-walk), walked by the keeper's own checked-rail walker with the group as a convoy (so convoy
 * members share narrow-passage admission) and THIS RUN'S ORIGIN, without which the keeper's fleetscript recovery
 * guards never apply to the walk.
 */
/** Keeper refusals that mean "the keeper's own recovery has this body right now", not "this walk cannot work". */
export const KEEPER_RECOVERY_REASONS = Object.freeze(['keeper_recovery_active', 'keeper_recovery_trip_active']);
/** The exact client point to walk to: a fine slot (a queue point on a rail) is kept, a bare square is its centre. */
export const cutTargetOf = target => Number.isFinite(target?.x) && Number.isFinite(target?.y)
  ? { x: target.x, y: target.y } : squareCentre(target);
/**
 * THE STAND-SQUARE WALK'S BUDGET, FROM THE LEG. A fixed 240 s was a quarter of what a dense cut needed at the rail
 * walker's confirm-per-aim pace (t1/t13, 2026-12-04: 466 of 1692 aims in 230 s); the coalesced leg needs about a
 * tenth of that, and the budget is 2.5x the leg's own estimate with 240 s as the floor. `w.walkTimeoutMs` overrides.
 */
export const FINE_CUT_MIN_MS = 240_000;
export function fineCutBudgetMs(w) {
  if (Number.isFinite(w?.walkTimeoutMs)) return w.walkTimeoutMs;
  let est = 0; try { est = w?.estimate ? legEstimate(w.estimate) : 0; } catch { est = 0; }
  return Math.max(FINE_CUT_MIN_MS, Math.round(2.5 * est));
}
/** A walk the KEEPER cancelled (shelter, play_dead, travel_guard, a wall rung): survival, so a pause, never a drop. */
export const keeperCancelled = reply => reply?.cancelled === true &&
  (reply.cancelled_by_origin?.source === 'keeper' || /^keeper:/.test(String(reply.cancelled_by_label ?? reply.cancelled_by ?? '')));
/**
 * COALESCE THE DENSE CUT the way the proven Ukgoth approach does (m59-ukgoth-node-route: same-height, stock-traceable
 * chords only, never across a room exit's apron, at most 64-unit wire points). The rail walker confirms the server's
 * position before EVERY aim, so a 1670-aim leg walks at round-trip speed, ~0.12 squares/s; the same leg coalesced
 * is ~144 aims. A leg that cannot be coalesced is sent as it was.
 */
export async function coalesceCut(geo, room, leg, from) {
  try {
    const [{ coalesceCheckedRailLeg }, { roomExitSquares, loadMap }] = await Promise.all([import('../m59-rail-coalesce.mjs'), import('../m59-map.mjs')]);
    const rooms = loadMap().rooms ?? {};
    const avoid = roomExitSquares(rooms[room] ?? rooms[String(room)], { rows: geo.rows, cols: geo.cols, includeInland: true,
      from: from && Number.isInteger(from.row) ? { row: from.row, col: from.col, confirmed: true } : null });
    return coalesceCheckedRailLeg(geo, leg, { avoidSquares: avoid, maxDistance: 64 });
  } catch { return leg; }
}
export async function fineCutMover(ctx, w, target, { key, agents, names = null, timeoutMs = FINE_CUT_MIN_MS, recoveryPollMs = 5000,
                                                    maxSurvivalPauses = 6, plan: planner = null, geometry = null,
                                                    now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!target) return { ok: false, why: 'no stand square' };
  const [{ roomGeometry }, { planFineCutWalk }] = await Promise.all([import('../m59-ground.mjs'), import('../m59-fine-cut-walk.mjs')]);
  const geo = geometry ?? roomGeometry(w.room);
  const until = now() + timeoutMs;
  const at = cutTargetOf(target);
  let pauses = 0;
  for (;;) {
    const p = await readPosition(ctx.call, ctx.agent);
    if (p.room !== w.room || !Number.isFinite(p.x)) return { ok: false, why: `not in room ${w.room} with a fine position` };
    // ARRIVED is the exact point (a body's width), not the square: two queue slots 512 apart may share a square, and
    // stopping at the square's edge would leave this body inside the next one's step.
    if (dist(p, at) <= 128) return { ok: true, already: true };
    // THE FINE POINT, NOT THE SQUARE. Planning to {row,col} walked every body to the square's CENTRE, so queue slots
    // that share a square sent two bodies to one point -- the 06:05Z object_blocked again (review, 2026-12-04).
    const plan = (planner ?? planFineCutWalk)(geo, { x: p.x, y: p.y }, { row: target.row, col: target.col }, { room: w.room, at });
    if (!plan.ok) return { ok: false, why: `no checked cut ${sqName(p)} -> ${sqName(target)}: ${plan.why}` };
    const leg = await coalesceCut(geo, w.room, plan.route.legs[0], p);
    const characters = (names ? agents.map(a => names[a]).filter(Boolean) : []).slice(0, 25);
    const left = until - now();
    if (left < 15_000) return { ok: false, why: 'the stand-square walk ran out of time' };
    // The keeper's own walk budget sits UNDER this call's, so a walk the script gives up on is not still walking.
    const reply = await ctx.keeper('walk_rail', { room: w.room, leg, origin: currentCallOrigin(),
      bodyDetour: true, timeoutMs: left - 10_000,
      ...(characters.length ? { convoy: { key: `group:${key}`, characters } } : {}) }, left).catch(e => ({ arrived: false, reason: e.message }));
    if (reply?.arrived) return { ok: true, via: plan.via, aims: leg.waypoints?.length ?? null, coalesced_from: leg.coalesced_from ?? null };
    // THE KEEPER'S SURVIVAL TOOK THE BODY: a pause, not a drop. Piggy (t14), 2026-12-04 09:56:41Z: a wall rung
    // ("hurt in a room that spawns monsters", vigor 79, 146/149 HP) cancelled the cut; three seconds later the keeper
    // yielded the body back to the script, which had already dropped him. Wait, then RE-PLAN from wherever it rested.
    // Nothing here ever cancels the keeper (never `cancel_movement` a hurt body); a re-issue the keeper is still
    // mending through is refused by the keeper itself (keeper_recovery_active), which is waited out below.
    if (keeperCancelled(reply)) {
      if (++pauses <= maxSurvivalPauses && until - now() > recoveryPollMs + 15_000) { await sleep(recoveryPollMs); continue; }
      return { ok: false, why: `the keeper's survival took the body ${pauses} time(s) and the walk ran out of ${pauses > maxSurvivalPauses ? 'pauses' : 'time'}`,
               cancelled_by_origin: reply.cancelled_by_origin ?? null, cancelled_by_label: reply.cancelled_by_label ?? null };
    }
    if (reply?.cancelled) return { ok: false, why: 'movement cancelled', cancelled_by: reply.cancelled_by ?? null,
      cancelled_by_origin: reply.cancelled_by_origin ?? null, cancelled_by_label: reply.cancelled_by_label ?? null };
    // THE KEEPER IS MENDING THIS BODY: wait while the schedule allows, then walk on from wherever it rested. Dropping
    // a body because it sat down at 85% would cost the group a member the keeper was about to hand back.
    if (KEEPER_RECOVERY_REASONS.includes(reply?.reason) && until - now() > recoveryPollMs + 15_000) { await sleep(recoveryPollMs); continue; }
    // THE WALK'S OWN CLOCK RAN OUT. `rail_wait_budget_exhausted` is the whole leg's deadline, not a wait for a rail or
    // a convoy; with no body waits it means the walk was SLOW, and saying so keeps the next reader off traffic.
    if (reply?.reason === 'rail_wait_budget_exhausted' && !(Number(reply.body_waits) > 0))
      return { ok: false, why: `slow: the stand-square walk's ${Math.round(timeoutMs / 1000)} s budget ran out at aim ` +
        `${reply.completed_aims ?? '?'}/${reply.total_aims ?? leg.waypoints?.length ?? '?'} with no body in the way (rail_wait_budget_exhausted)` };
    return { ok: false, why: reply?.reason ?? reply?.error ?? 'the checked cut did not arrive' };
  }
}

// ------------------------------------------------------------------ the REPL entry
function loadPlan(v) {
  if (v && typeof v === 'object') return v;
  const s = String(v ?? '').trim();
  if (!s) throw Error('plan= is required (JSON, or a path to a .json file)');
  return JSON.parse(s.startsWith('{') ? s : readFileSync(s, 'utf8'));
}
/**
 * A plan without a key is named after ITSELF (the plan and the sorted agents), never the clock: the runner calls
 * `steps` once per body, and a clock-named key put every body in a group of its own (review, 2026-12-04).
 */
export function defaultKey(raw, agents) {
  return 'group-walk-' + createHash('sha1').update(JSON.stringify(raw) + '|' + [...agents].sort().join(',')).digest('hex').slice(0, 10);
}
export function specFromParams(p) {
  const raw = loadPlan(p.plan);
  const agents = asAgents(p.agents);
  const deadline = raw.deadline?.at && typeof raw.deadline.at === 'string' ? { ...raw.deadline, at: Date.parse(raw.deadline.at) } : raw.deadline;
  return { ...raw, deadline, agents, key: raw.key ?? defaultKey(raw, agents), runId: invocationId(p.agents),
           minHealth: Number(p.minHealth ?? raw.minHealth ?? 0.6), maxLeadMs: raw.maxLeadMs ?? 45 * 60_000 };
}

export const script = {
  name: 'group-walk',
  // A body another live job holds (or a person pilots) is left out by name, never a refusal of the whole group.
  partialStart: { min: 1 },
  describe: 'Walk up to 20 characters through muster -> A -> B ... with a stand square each, single file, timed back from a deadline, barriers and straggler drops',
  recipe: { run: 'group-walk agents=<a,b,...> plan=<json | path.json> [dry=true]',
    notes: ['docs/m59-group-walk.md: the plan shape, the schedule rule and the two rules (one driver; never cancel a hurt body)',
            'dry=true reads every body (look, status, autopilot status) and prints the schedule; it claims and moves nothing',
            'touch substrate/group-walks/<key>.stop to abort (every body walks home); <key>.next ends the current wait'] },
  params: {
    agents: { type: 'agents', required: true, describe: `the group, at most ${MAX_GROUP}` },
    plan: { type: 'string', required: true, describe: 'the waypoint plan as JSON, or a path to a JSON file' },
    minHealth: { type: 'number', default: 0.6, describe: 'a body under this health fraction drops out (the keeper takes it)' },
    dry: { type: 'string', default: 'false', describe: 'true: print the schedule from live reads and drive nothing' },
  },
  async resolveAgents(p) {
    const spec = compileGroupWalk(specFromParams(p)).spec;
    if (String(p.dry) !== 'true') return { agents: spec.agents };
    const { call } = await import('../m59-fleetscript.mjs');
    console.log(await dryReport(spec, call));
    return { agents: [], skipped: [{ agent: spec.agents.join(','), why: 'dry run: nothing was claimed or moved' }] };
  },
  steps(p, state) {
    return compileGroupWalk(specFromParams(p)).steps(p.agent, state);
  },
};

/** Read-only: every body's room, square, health and survival switch, then the schedule. */
export async function dryReport(spec, call, { now = Date.now(), nextHourStart = hourClock() } = {}) {
  const lines = [];
  for (const a of spec.agents) {
    const p = await readPosition(call, a); const h = await readHealth(call, a); const po = await readPosture(call, a);
    const v = await readVigor(call, a);
    const legs = po.safe_legs?.required === true ? safeLegsRefusal(po.safe_legs, await tripRooms(spec, p.room)) : null;
    const relaxed = legs && spec.posture !== false && spec.relaxSafeLegs !== false;
    lines.push(`  ${a.padEnd(8)} room ${p.room ?? '?'} ${p.row != null ? sqName(p) : '?'}  hp ${h == null ? '?' : (h * 100).toFixed(0) + '%'}` +
      `  vigor ${v ?? '?'}` +
      `${po.survival === false ? '  SURVIVAL OFF (refused)' : ''}${h != null && h < spec.minHealth ? '  UNDER THE FLOOR (refused)' : ''}` +
      `${legs ? (relaxed ? '  SAFE LEGS REQUIRED in a trip room: relaxed to required:false for the trip, restored after'
                         : `  SAFE LEGS REQUIRED (refused): ${legs}`) : ''}` +
      `${p.room != null && safeLegsFor(p.room, po.safe_legs ?? null) ? `  STARTS INSIDE SAFE-LEG ROOM ${p.room}` : ''}` +
      `${v != null && v <= 100 ? `  LOW VIGOR (${spec.waypoints.some(w => w.feed) ? 'eats at the muster' : 'nothing feeds it: a scratch sends it to a wall'})` : ''}`);
  }
  const plan = planFor(spec, { now, nextHourStart });
  return [`group ${spec.key}: ${spec.agents.length} bodies`, ...lines, formatSchedule(plan, { agents: spec.agents }),
          plan.fits ? '' : `largest group that still fits: ${plan.maxBodies}`, '(dry: nothing was sent)'].filter(Boolean).join('\n');
}
export { stragglerDecision, dist };
