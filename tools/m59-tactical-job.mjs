// Exact one-shot viewer orders. This module owns no sockets and changes no policy.
// The caller provides the keeper's endpoint/faculty authority check. All nested
// mover packets retain that guard through Pacer, including door stand/go helpers.
import { spreadEdges } from './m59-world.mjs';
import { withPacketScope } from './m59-packet-scope.mjs';
import { setIntentTarget } from './m59-intent-observations.mjs';
import { OF, blocksMovement } from './m59-parse.mjs';
import { rtsJobReport } from './m59-rts-safety.mjs';
import { attackRefusal } from './m59-plain-words.mjs';
import { keepsAlive, liveMoveOrder } from './m59-move-origin.mjs';
import { isNoCombatRoom } from './m59-hazards.mjs';
import { hazardReason } from './m59-map.mjs';
import { currentSurvivalDecision, isActiveRecoveryDecision } from './m59-survival-decision.mjs';

const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const requireThat = (test, message) => { if (!test) throw new Error(`tactical: ${message}`); };

// Something stood there, as against an order that was cancelled or refused.
const IN_THE_WAY = /blocked|ran out of steps|no progress|in the way/i;
const APPROACHES = 4;

/** The square beside a target to walk to next: none that was tried or that something stands on. The room's
 *  own answer comes first; it knows walls and not bodies, so it can name the very square of a fountain. */
export function nextApproach(session, target, tried) {
  const c = session.client, world = session.world, geo = world.geometry, me = c.self;
  const bodies = new Set(), scenery = new Set();
  for (const o of c.room.objects.values()) {
    if (o.id === c.selfId || o.id === target.id || !blocksMovement(o.flags ?? 0)) continue;
    bodies.add(`${o.row},${o.col}`);
    if (!(o.flags & (OF.PLAYER | OF.ATTACKABLE))) scenery.add(`${o.row},${o.col}`);
  }
  scenery.delete(`${me.row},${me.col}`);
  const free = s => s && Number.isFinite(s.col) && Number.isFinite(s.row) && !tried.has(`${s.row},${s.col}`) && !bodies.has(`${s.row},${s.col}`);
  const first = world.approachSquare(target.col, target.row);
  if (!geo?.path) return first && !tried.size ? { spot: first, avoid: scenery } : null;
  if (free(first)) return { spot: first, avoid: scenery };
  let best = null;
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    const spot = { row: target.row + dr, col: target.col + dc };
    if ((!dr && !dc) || !free(spot) || !geo.walkable(spot.row, spot.col)) continue;
    const p = geo.path(me.row, me.col, spot.row, spot.col, { clearance: 0, avoid: scenery });
    if (p.found && (!best || p.steps.length < best.steps)) best = { spot, avoid: scenery, steps: p.steps.length };
  }
  return best;
}

export function tacticalExitDescriptor(exit) {
  return { kind: text(exit.kind, 40), destination_room: exit.to,
    col: exit.stand_on?.col, row: exit.stand_on?.row,
    how: text(exit.how, 240), trigger: text(exit.trigger, 160) };
}

const EXIT_KEYS = ['kind', 'destination_room', 'col', 'row', 'how', 'trigger'];
const at = (spot, target) => !!spot && spot.col === target.col && spot.row === target.row;

// THE DOOR A CLICK NAMES. Two bots in one room measure from different squares, so one may word the
// same door differently (`how` counts the openings it found) or put another opening of a wall first,
// and a merged snapshot keeps one wording. Word for word first; else the same kind, destination and
// door: a `go` tile by its square, a region by its trigger, a wall by its side and an opening both
// know. Everything that fits is returned, and the caller refuses more than one.
function sameTacticalExits(exits, target) {
  if (!target) return [];
  const rows = exits.map(exit => ({ exit, d: tacticalExitDescriptor(exit) }));
  const exact = rows.filter(({ d }) => EXIT_KEYS.every(key => d[key] === target[key]));
  if (exact.length) return exact.map(({ exit }) => exit);
  const side = /, then cross (north|south|east|west)\b/.exec(text(target.how, 240))?.[1];
  return rows.flatMap(({ exit, d }) => {
    if (d.kind !== target.kind || d.destination_room !== target.destination_room || d.trigger !== target.trigger) return [];
    if (exit.kind === 'go') return at(exit.stand_on, target) ? [exit] : [];
    if (exit.kind === 'region')
      return at(exit.stand_on, target) || exit.trigger_targets?.some(t => at(t.stand_on, target)) ? [exit] : [];
    if (exit.kind !== 'edge' || !side || exit.direction !== side) return [];
    if (at(exit.stand_on, target)) return [exit];
    const opening = spreadEdges([exit]).find(o => at(o.stand_on, target));
    if (!opening) return [];
    // The opening that was clicked is walked to first; the bot's own favourite stays behind it.
    const { stand_on, fine_stand_on, edge_target, fine_path, steps_away } = exit;
    return [{ ...opening, alternates: [
      { ...stand_on, fine_stand_on, edge_target, fine_path, steps: steps_away, ...(exit.verified === false ? { grid_only: true } : {}) },
      ...exit.alternates.filter(o => !at(o, target))] }];
  });
}

export function selectTacticalExit(exits, target, room, confine = []) {
  requireThat(target && Number.isSafeInteger(target.destination_room) && target.destination_room > 0,
    'exit destination is not known');
  requireThat(!confine.length || confine.map(Number).includes(target.destination_room),
    'exit is outside the keeper confinement');
  const matches = sameTacticalExits(exits, target);
  requireThat(matches.length === 1, 'clicked exit changed or is ambiguous; refresh and click again');
  const exit = matches[0];
  requireThat(['go', 'edge', 'region'].includes(exit.kind), 'unsupported or locked exit');
  // A go tile is often a geometry pocket. reachable:false is NOT a door refusal.
  requireThat(exit.kind === 'go' || exit.reachable !== false, 'exit approach is unreachable');
  return exit;
}

export function checkTacticalBinding(session, args) {
  const c = session.need();
  const b = args.binding;
  requireThat(b && b.agent === session.name && Number.isSafeInteger(b.player_id) &&
    b.player_id > 0 && b.player_id === c.selfId, 'selected character identity changed');
  requireThat(Number.isSafeInteger(b.room) && b.room === Number(session.world?.room?.num) &&
    b.room_resource_id === c.roomRsc && Number.isInteger(c.room?.security) &&
    b.room_security_u32 === (c.room.security >>> 0),
    'selected room wire identity changed');
  requireThat(typeof b.character === 'string' && b.character === c.rsc.get(c.self?.nameRsc),
    'selected character name changed');
  return c;
}

export function tacticalJobStatus(job, args, now = Date.now(), session = null) {
  requireThat(job && job.tacticalId === args.order_id && job.controlToken === args.control_token &&
    job.leaseToken === args.lease_token && job.startedAt === args.started_at,
    'the exact accepted job is no longer available');
  const report = rtsJobReport(job, now);
  // A travel job its own guard stopped was cancelled by the mechanism, not by a person: it failed, and says why.
  // The keeper took the body to keep it alive (to a wall, to rest): nothing failed, and the order may go on afterwards.
  const saved = job.done && keepsAlive(job.cancelledBy?.by);
  const reason = saved ? `ended by ${job.cancelledBy.by_label ?? 'the keeper'}; ${ownCare(session, now)}` : job.stopReason ?? (job.done && report.failed ? report.failed : null);
  return { order_id: job.tacticalId, observed_at: now,
    state: !job.done ? 'running' : job.stopReason || saved ? 'failed' : report.cancelled ? 'cancelled' : report.failed ? 'failed' : 'completed',
    ...(reason ? { reason: String(reason).slice(0, 240) } : {}) };
}

// TO ANOTHER ROOM, WITH THE LEASE CHECKED BEFORE EVERY PACKET. The ordinary `travel` job rechecks
// nothing about who ordered it, which is why the gateway refuses it. This runs the same hop planner
// (never-enter rooms, learned refusals, confinement and all) inside the same packet scope an exact
// exit uses, so the walk stops at the next packet when the commander lets go.
//
// The room is bound at the START only: changing rooms is the order. Rescue shortcuts and errands are
// left out, because a person who said "go there" did not ask for them.
//
// `retarget`: the same lease has a walk or a journey running and names a new room. When the way there
// begins with the door the body is already walking to, that journey goes on and only its end moves:
// the answer is `extended`, with the order id it already had. Otherwise the old one ends at its next
// packet and a new one starts from there. Every check below is made again first, for the new room.
export const TRAVEL_DEADLINE_MS = 45 * 60_000;
const RETARGET_WAIT_MS = 1_500;
const walksToCover = session => { const o = liveMoveOrder(session); return o?.kind === 'shelter' && o.origin?.source === 'keeper'; };
/**
 * THE KEEPER HAS THE BODY, TO KEEP IT ALIVE: it seeks a wall, walks to one, rests there or leaves the room, until its own
 * decision is over. A led walk or journey pauses for all of that. It used to stop only for the walk itself, so a journey
 * under way took the bot off its wall again and again (120 times in four minutes, 192 to 151 health, 2026-12-28).
 */
export const keeperSaves = session => walksToCover(session) || isActiveRecoveryDecision(currentSurvivalDecision(session));
/** Why it seeks a wall, for the words only: in full health, not ailing, not hit just now and not above the 80 vigor that rest gives back, it is tired and in no danger. */
export function onlyTired(session, now = Date.now()) {
  try {
    const c = session?.client, v = c?.vitals?.(), h = v?.health, vigor = v?.vigor?.value, max = h?.max ?? h?.scale_max;
    return Number.isFinite(vigor) && vigor <= 80 && max > 0 && h.value >= max && !(c.ailments?.() ?? []).length && now - (session.damagedAt || 0) > 6_000 ? ', only tired' : '';
  } catch { return ''; }
}
/** What it is at, by name: on its way to a wall, or sitting at one and how well it is. */
export function ownCare(session, now = Date.now()) {
  const d = session ? currentSurvivalDecision(session) : null, h = session?.client?.vitals?.()?.health, max = h?.max ?? h?.scale_max, tired = onlyTired(session, now);
  const rests = isActiveRecoveryDecision(d) && d.status === 'recovering' && !walksToCover(session);
  return `owner is inert:${rests ? `resting at a wall${tired || !(max > 0) ? '' : ` (${Math.floor(100 * h.value / max)}%)`}` : 'walking to cover'}${tired}`;
}
/**
 * A RETREAT IS ITSELF A WAY TO SAFETY, so it may end a rest at a wall that any other order waits for: with half the
 * health or more, not hit for 6 s, not ailing, nothing that could attack within 3 squares, and only to a quiet room that
 * a way is known to. With 85 % or more a creature nearby does not hold it: one that waits beside the wall kept a bot of
 * 92 % there for over two minutes (lab, 2026-12-29). `riding` is asked on the way: there only the health and the last hit count. Hit again, the keeper
 * takes over as always.
 */
export const RETREAT_CALM_MS = 6_000, RETREAT_ASK_MS = 5_000, RETREAT_PAST_FOES = 0.85;
export function retreatMayGo(session, { room = null, riding = false, now = Date.now() } = {}) {
  try {
    const c = session.client, h = c.vitals()?.health, max = h?.max ?? h?.scale_max, me = c.self;
    if (!(max > 0) || !(h.value >= max / 2) || now - (session.damagedAt || 0) < RETREAT_CALM_MS) return false;
    if (riding) return true;
    if ((c.ailments?.() ?? []).length || !me || !isNoCombatRoom(room) || hazardReason(room)) return false;
    if (h.value < max * RETREAT_PAST_FOES) for (const o of c.room.objects.values())
      if (o.id !== c.selfId && (o.flags & OF.ATTACKABLE) && !(o.flags & OF.PLAYER) && Math.max(Math.abs(o.col - me.col), Math.abs(o.row - me.row)) <= 3) return false;
    return session.world.route(room, { avoid: session.barredRooms?.size ? new Set(session.barredRooms) : null })?.hops?.length > 0;
  } catch { return false; }
}
export function requireNotToCover(session, what) {
  if (keeperSaves(session)) throw new Error(`RTS ${what} waits; ${ownCare(session)}`);
}
/**
 * END AN ORDER'S WALK, AND ONLY THAT. `cancelMovement` stops whatever moves the body and makes the keeper choose
 * anew how to stay alive. While the keeper is doing that (out of a deadly room, to a wall, resting there) it is the
 * wrong call: on 2026-12-28, in three lab runs, orders ended fourteen trips out and nineteen walks to a wall, and
 * 51 times the keeper then chose to log off, some of them in full health. Here only this order's token ends.
 */
export function endOwnWalk(session, keeper, token, why, options) {
  if (!keeper?.inert && !walksToCover(session) && !isActiveRecoveryDecision(currentSurvivalDecision(session)))
    return session.cancelMovement?.(token, why, ...(options ? [options] : []));
  session.cancelledMovementTokens?.add(token);
  const job = session.job;
  if (job && !job.done && job.controlToken === token) { job.cancelled = true; job.cancelRequestedAt = Date.now(); }
  return { cancelled: true, note: 'this order ended; what the keeper does to stay alive goes on' };
}
/** Before each step of a led walk: the keeper wants the body, so this walk ends here and says why. */
export function giveWayToKeeper(session, keeper, token, kind) {
  try { requireNotToCover(session, kind); }
  catch (error) {
    const job = session.job;
    if (job && !job.done && job.controlToken === token && !job.stopReason) { job.stopReason = error.message; endOwnWalk(session, keeper, token, error.message); }
    throw error;
  }
}
/**
 * A WALK THAT GOES ON. `course.to` is where it ends; a newer aim that lies beyond it is `course.next`, and the walk
 * goes there when it has reached the first. `walkOnTo` says whether this job may be led on so: the same lease, the
 * same room, still running, and the old aim is nearer to the new one than the body is (else he turned back).
 */
export function walkOnTo(job, { col, row, room, leaseToken, me }) {
  const course = job?.course, apart = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
  if (!job || job.done || job.cancelled || job.kind !== 'move' || !job.tacticalId || job.leaseToken !== leaseToken) return false;
  if (!course || course.over || course.room !== room || !Number.isFinite(me?.col) || !Number.isFinite(me?.row)) return false;
  const to = { col, row };
  if (apart(course.to, to) >= apart(me, to)) return false;
  course.next = to; return true;
}
export async function walkCourse(course, walk, stopped) {
  try {
    for (;;) {
      const out = await walk(course.to);
      if (!course.next || stopped()) return out;
      course.to = course.next; course.next = null;
    }
  } finally { course.over = true; }
}
async function retargetTravel(session, keeper, args, authority) {
  const old = session.job, destination = args.target.destination_room;
  const ours = job => job && !job.done && !job.cancelled && ['move', 'travel'].includes(job.kind) && job.leaseToken === args.lease_token;
  if (ours(old)) {
    if (old.course && old.tacticalId) {
      authority('move');
      const here = Number(session.world?.room?.num), course = old.course;
      // Between two hops `next` still names the room just entered: nothing is planned yet.
      const next = course.next === here ? null : course.next;
      const first = next === null ? null : session.world.route(destination, { avoid: session.barredRooms?.size ? new Set(session.barredRooms) : null })?.hops?.[0]?.to;
      if (next === null || Number(first) === next) {
        if (args.retreat === true) old.retreat = true;
        course.to = destination; old.label = `tactical travel to room ${destination}`;
        setIntentTarget(session, { kind: 'route', destination_room: destination });
        return { accepted: true, extended: true, order_id: old.tacticalId, started_at: old.startedAt };
      }
    }
    endOwnWalk(session, keeper, old.controlToken, 'RTS journey aimed at a newer room', { origin: { source: 'operator', name: 'rts_controller' } });
    await Promise.race([old.promise.catch(() => {}), new Promise(r => setTimeout(r, RETARGET_WAIT_MS))]);
  } else if (args.retreat === true && old && !old.done && old.leaseToken === args.lease_token) {
    // Out of a fight, or out of a walk that was called off a moment ago: over at its next packet, and no asking again until then.
    if (!old.cancelled) endOwnWalk(session, keeper, old.controlToken, 'RTS retreat', { origin: { source: 'operator', name: 'rts_controller' } });
    session.pacer?.wake?.(); // its next packet may be waiting out a long leg: that wait is over too
    await Promise.race([old.promise?.catch(() => {}), new Promise(r => setTimeout(r, RETARGET_WAIT_MS))]);
  }
  const { retarget, ...fresh } = args;
  return startTacticalTravel(session, keeper, fresh, authority, true);
}
export function startTacticalTravel(session, keeper, args, authority, settled = false) {
  const destination = args.target?.destination_room;
  requireThat(args.target && Object.keys(args.target).length === 1 && Number.isSafeInteger(destination) && destination > 0,
    'travel needs exactly one destination_room');
  // Whose body it is comes first: a journey that may not start must not touch the one under way.
  authority('tactical-intent');
  if (args.retreat === true && keeper) keeper.retreatAsked = { at: Date.now(), room: destination };      // the keeper ends its rest itself, when it may
  requireNotToCover(session, 'journey');
  const c = checkTacticalBinding(session, args);
  requireThat(destination !== args.binding.room, 'already in that room');
  const confined = Array.isArray(keeper.policy?.confineRooms) ? keeper.policy.confineRooms.map(Number) : [];
  requireThat(!confined.length || confined.includes(destination), 'the destination is outside the keeper confinement');
  if (!settled && (args.retarget === true || args.retreat === true && session.job && !session.job.done)) return retargetTravel(session, keeper, args, authority);
  const deadline = Date.now() + TRAVEL_DEADLINE_MS, course = { to: destination, next: null };
  const check = kind => {
    const job = session.job;
    requireThat(job && !job.done && job.controlToken === args.control_token && job.leaseToken === args.lease_token &&
      !job.cancelled && !job.cancelRequestedAt &&
      !session.movementWasCancelled(job.generation, args.control_token), 'order cancelled or superseded');
    if (kind === 'read') return;
    requireThat(Date.now() < deadline, 'order deadline expired');
    requireThat(['move', 'turn', 'rest'].includes(kind), `unexpected ${kind} packet`);
    requireNotToCover(session, kind);
    authority(kind);
    requireThat(session.need() === c && c.selfId === args.binding.player_id, 'client connection changed');
    const health = c.vitals()?.health, maximum = health?.max ?? health?.scale_max;
    requireThat(Number.isFinite(health?.value) && maximum > 0 && health.value / maximum > 0.35,
      'health is unknown or at/below 35%; returning control');
  };
  const guard = kind => {
    try { check(kind); }
    catch (error) {
      // The hop loop retries a failed step. A refused authority must not be retried: end the walk.
      const job = session.job;
      if (job && !job.done && job.controlToken === args.control_token && !job.cancelled && !job.stopReason) {
        job.stopReason = String(error.message).replace(/^tactical: /, '');
        endOwnWalk(session, keeper, args.control_token, `tactical travel stopped: ${job.stopReason}`);
      }
      throw error;
    }
  };
  const job = session.startJob('travel', `tactical travel to room ${destination}`, async generation => {
    await Promise.resolve();
    setIntentTarget(session, { kind: 'route', destination_room: destination });
    return withPacketScope(guard, async () => {
      guard('rest');
      await session.standBeforeGo();
      return session.travel(destination, { movementGeneration: generation, controlToken: args.control_token,
        allowRescue: false, course, origin: { source: 'operator', name: 'rts_controller' } });
    });
    // NO `to` ON THIS JOB. The keeper keeps an operator's walk that survival interrupted and walks it
    // again later (Autopilot.suspendPreemptedOrder, keyed on `to`). This one belongs to a lease that
    // may be over by then, so an interrupted leased journey ends, and the commander gives it again.
  }, { controlToken: args.control_token, leaseToken: args.lease_token });
  job.tacticalId = args.order_id; job.course = course; if (args.retreat === true) job.retreat = true;
  return { accepted: true, order_id: args.order_id, started_at: job.startedAt };
}

export function startTacticalJob(session, keeper, args, authority) {
  requireThat(/^[a-f0-9]{32}$/.test(args.order_id ?? ''), 'invalid order identity');
  requireThat(args.control_token === args.order_id && typeof args.lease_token === 'string' &&
    args.lease_token.length >= 16, 'missing order capability');
  requireThat(['attack', 'exit', 'travel'].includes(args.action), 'unsupported action');
  if (args.action === 'travel') return startTacticalTravel(session, keeper, args, authority);
  authority('tactical-intent');
  // A fight waits for a bot that seeks its wall or rests there, like every order but a retreat (retreatMayGo): an attack
  // sent out again from 60 % two seconds after its keeper had saved it, over and over (lab, 2026-12-29).
  requireNotToCover(session, args.action);
  const c = checkTacticalBinding(session, args);
  const roomObject = c.room.id;
  const deadline = Date.now() + 120_000;
  let targetIdentity = null, exit = null;
  const target = args.target;
  const currentTarget = () => {
    const object = c.room.objects.get(target?.object_id);
    requireThat(object && (object.flags & OF.ATTACKABLE) && !(object.flags & OF.PLAYER),
      'target is absent or no longer PvE-attackable');
    requireThat(c.rsc.get(object.nameRsc) === target.name &&
      (!targetIdentity || object.nameRsc === targetIdentity.nameRsc), 'target identity changed');
    return object;
  };
  if (args.action === 'attack') targetIdentity = { nameRsc: currentTarget().nameRsc };
  else {
    // The click names a row this keeper published (m59-exit-rows.mjs). World.exits() measures from
    // where the body stands NOW and may put the same door on another square a few steps later, so
    // the published rows answer first; they are gone once the room or its doors change.
    const confine = Array.isArray(keeper.policy?.confineRooms) ? keeper.policy.confineRooms : [];
    const published = session.publishedExits?.() ?? null;
    const known = published && sameTacticalExits(published, target).length;
    exit = selectTacticalExit(known ? published : session.world.exits(), target, args.binding.room, confine);
  }

  const guard = kind => {
    requireThat(Date.now() < deadline, 'order deadline expired');
    const job = session.job;
    requireThat(job && !job.done && job.controlToken === args.control_token &&
      job.leaseToken === args.lease_token && !job.cancelled && !job.cancelRequestedAt &&
      !session.movementWasCancelled(job.generation, args.control_token), 'order cancelled or superseded');
    // Post-crossing BP_PLAYER confirmation is a read. It cannot authorize another move.
    if (kind === 'read') return;
    requireThat(['move', 'turn', 'rest', 'attack'].includes(kind), `unexpected ${kind} packet`);
    authority(kind);
    requireThat(checkTacticalBinding(session, args) === c, 'client connection changed');
    requireThat(c.room.id === roomObject, 'room generation changed');
    const health = c.vitals()?.health;
    const maximum = health?.max ?? health?.scale_max;
    requireThat(Number.isFinite(health?.value) && maximum > 0 && health.value / maximum > 0.35,
      'health is unknown or at/below 35%; returning control');
    requireNotToCover(session, kind);
    if (args.action === 'attack') currentTarget();
    else { requireThat(kind !== 'attack', 'exit orders do not authorize combat'); }
  };
  const job = session.startJob(args.action === 'attack' ? 'attack' : 'exit',
    `tactical ${args.action}`, async generation => {
      // Session installs the job before calling us, but its result identity is set
      // after startJob returns. No packet can run before this microtask boundary.
      await Promise.resolve();
      setIntentTarget(session,exit?{kind:'exit',col:target.col,row:target.row,destination_room:target.destination_room}
        :{kind:'attack',object_id:target.object_id});
      return withPacketScope(guard, async () => {
        guard('rest');
        if (exit) {
          if (target.destination_room === args.binding.room) {
            const doors = (session.world.room.goExits ?? []).filter(door =>
              !door.locked && door.to === target.destination_room && door.col === target.col && door.row === target.row);
            requireThat(exit.kind === 'go' && doors.length === 1 &&
              Number.isFinite(doors[0].arriveCol) && Number.isFinite(doors[0].arriveRow),
              'internal door landing is unknown or ambiguous');
            await session.standBeforeGo();
            const result = await session.crossSameRoomDoor(doors[0], {
              movementGeneration: generation, controlToken: args.control_token });
            return { arrived: result?.crossed === true && c.room.id === roomObject,
              reason: result?.reason ?? 'internal doorway landing was not confirmed' };
          }
          const result = await session.leaveVia(exit, { movementGeneration: generation,
            controlToken: args.control_token, expectedRoomId: roomObject });
          return { arrived: result?.left === true &&
            Number(session.world?.room?.num) === target.destination_room && c.room.id !== roomObject,
            reason: result?.reason ?? 'the selected destination was not confirmed' };
        }
        await session.standBeforeGo();
        let swings = 0;
        const since = c.evSeq;
        // Keep the exact fight, not just a fixed number of swings. The deadline,
        // live lease, cancellation and survival guard still bound every packet.
        for (;; swings++) {
          if (!c.room.objects.has(target.object_id)) return { swings, target_gone: true };
          guard('attack');
          // The server's own no (its safety, a room where nobody fights) ends the fight in its own words.
          const no = swings ? (c.eventsSince?.(since) ?? []).filter(e => e.kind === 'message').map(e => attackRefusal(e.text)).find(Boolean) : null;
          if (no) throw new Error(no);
          let object = currentTarget();
          const tried = new Set();
          let refusal = null;
          while (Math.hypot(object.col - c.self.col, object.row - c.self.row) > 2) {
            const next = tried.size < APPROACHES ? nextApproach(session, object, tried) : null;
            requireThat(next, refusal ?? 'no validated approach to this target');
            tried.add(`${next.spot.row},${next.spot.col}`);
            const walked = await session.walkTo(next.spot.col, next.spot.row, {
              maxSteps: 120, hardCap: 400, movementGeneration: generation,
              controlToken: args.control_token, ...(next.avoid.size ? { avoidSquares: next.avoid } : {}) });
            object = currentTarget();
            if (walked?.arrived === true) break;
            refusal = walked?.reason ?? 'attack approach did not arrive';
            // Only what stood in the way is worth another side of the target.
            requireThat(IN_THE_WAY.test(refusal), refusal);
          }
          await session.faceToward(object);
          // `false`: the client's own veto dropped the blow. An order that cannot land one ends and says so.
          const sent = await session.pacer.submit('attack', () => c.attack(target.object_id), 1050);
          requireThat(sent !== false, 'their own rules hold back every blow at it');
        }
      });
    }, { controlToken: args.control_token, leaseToken: args.lease_token });
  // The character's own "leave these alive" (m59-spare.mjs) does not bind the person who leads it.
  if (args.action === 'attack') job.orderedTarget = Number(target.object_id);
  job.tacticalId = args.order_id;
  return { accepted: true, order_id: args.order_id, started_at: job.startedAt };
}
