#!/usr/bin/env node
// FLOYD, UKGOTH 599, 2026-12-10 00:54Z: A SPENT HEALING SESSION SAT AT A WALL THE ATTACKERS REACHED UNTIL IT DIED.
//
//   node tools/m59-reached-wall-test.mjs
//
// Offline: no socket, no roster; healing-session files go to a temp dir; the room is the real 599 geometry from
// substrate/m59-map.json. The postmortem (substrate/postmortems/Floyd-2026-12-10T00-54-26-725Z.json, prod) read:
//
//   00:45  28/148, 4 adjacent: rest_safe, reason_code one_logoff_per_session, hold r65c12 "behind a wall the geometry
//          confirms" (wall_here.attackers 0) -- the session's one logoff already spent
//   00:49  26/148, 5 adjacent: rest_safe again on r65c12
//   00:54  22/148, 3 adjacent (Guardians of Zjiria and trolls at r66c11, r66c12, r66c13): "cornered and cannot freeze
//          again yet"; the rest was "attacked while resting -- in_safe_spot true, crowd 3"; then "hit while resting,
//          staying put: this healing session already logged off once". Dead at r65c12. The exit to 589 was 10 steps away.
//
// Why: the only evidence that could give a spent session's wall up was the Ocean's ranged-wall check, and the damage
// stamp it reads (lastFleetDamage) is written only in room 552. Operator, 2026-12-10 ~19:30Z: once the one logoff is
// spent and attackers can still reach the wall, the character leaves the room instead of resting at it.
//
// What this pins:
//   1. the verdict (spentWallVerdict): leave only when spent, on the spot, something in melee reach AND a fresh hit, not
//      poisoned; the exit not re-walked inside its retry window;
//   2. 00:54 replayed through the real playDead and the real dispatcher: leave_room on the first pass, out to 589 by one
//      hop, the reached wall condemned and the hold given up -- and never a second logoff;
//   3. the same through restBroken ("hit while resting, staying put" is gone when the attackers are still in reach);
//   4. the operator's 2026-10-27 rule is unchanged where the wall works: nothing in reach, no fresh hit, or poisoned ->
//      rest_safe on the spot; and policy.leaveReachedWall:false restores the old answer everywhere;
//   5. Clifford, 599, 2026-12-11: a body at or above SPENT_WALL_FIGHT_FRAC health, hit at its wall, does not leave the
//      room -- the wall is condemned and the decision finished, so the ordinary ladder (fight back) decides;
//   6. the crowd amendment, 2026-12-11: in a crowd (crowded(), every attackable body against travelStopMaxThreats) the
//      health line does not apply -- leave_room at any health, the just-tried exit still finishing, poison still null.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.M59_HEALING_DIR = mkdtempSync(join(tmpdir(), 'm59-reached-wall-'));

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) pass++; else fail++;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail ? ' -- ' + detail : ''}`);
};

const H = await import('./m59-healing-session.mjs');
const { Autopilot } = await import('./m59-autopilot.mjs');
const { sharedRoomGeometry } = await import('./m59-roo.mjs');
const { World } = await import('./m59-world.mjs');
const { attachSurvivalDecisions, chooseSurvivalDecision, currentSurvivalDecision, survivalDecisionSnapshot } =
  await import('./m59-survival-decision.mjs');

const map = JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url), 'utf8'));
const ROOM = map.rooms['599'];
const GEO = sharedRoomGeometry(ROOM);
const CONFINE = [599, 589, 598];
const MONSTER = 0x60009;
const HOLD = { room: 599, row: 65, col: 12, proven: true };
// The three bodies adjacent at 00:54 (survival_decisions.history, the last rest_safe row).
const ADJACENT = [[13424, 66, 12, 'troll'], [18228, 66, 11, 'Guardian of Zjiria'], [18300, 66, 13, 'troll']];

// A keeper standing where Floyd stood at 00:54: real geometry, real exits, real playDead, real dispatcher and exit code.
// Faked: the wire (travel, reconnect), the refuge walk, and what is in reach (the bodies next to us).
function floyd({ name, bodies = ADJACENT, hitAgoMs = 2_000, poisoned = false, policy = {}, travelAnswer = null,
                 hp = { value: 22, max: 148 } } = {}) {
  const calls = { reconnect: 0, travel: [], refugeWalks: 0, notes: [], progress: [], spots: 0 };
  const health = { ...hp };
  const objects = new Map();
  for (const [id, row, col, n] of bodies) objects.set(id, { id, row, col, flags: MONSTER, name: n, nameRsc: n });
  const self = { id: 1, row: 65, col: 12, x: 784, y: 4216 };
  const c = { state: 'game', selfId: 1, self, room: { id: ROOM.objId, objects },
              roomNameRsc: ROOM.nameRsc, roomRsc: ROOM.roomRsc,
              vitals: () => ({ health, vigor: { value: 120, max: 200 } }), rsc: { get: x => x }, ailments: () => [],
              poisoned: () => poisoned };
  const world = new World(c, map);
  const s = { name, client: c, live: true, movementGeneration: 3, combat: null,
              damagedAt: hitAgoMs == null ? undefined : Date.now() - hitAgoMs,
              world: { room: { num: 599, name: 'Ukgoth, Holy Land of Trolls', los: 0 }, geometry: GEO, exits: () => world.exits() },
              cancelMovement: () => ({ cancelled: true }) };
  const inReach = () => [...objects.values()].filter(o => Math.max(Math.abs(o.row - self.row), Math.abs(o.col - self.col)) <= 1);
  const k = Object.assign(Object.create(Autopilot.prototype), {
    s, hold: { ...HOLD }, policy: { confineRooms: CONFINE, restBelow: 0.8, fleeBelow: 0.25, ...policy }, passes: 6631, tally: {},
    note: (w, d) => calls.notes.push({ w, d }), progress: w => calls.progress.push(w), noProgress() {},
    operatorSurvivalStandDown: () => false, playerThreatPresent: () => false, facultyHeld: () => false,
    checkFreeze: () => false, armedForSure: () => true, inReachOfUs: inReach,
    blinkPastSurvivalJam: async () => false, escapeIfWedgedAndHurt: async () => false,
    lureSparedBlocker: async () => false, tradeInPlaceIfWedged: async () => false,
    rememberSurvivalJam: () => null, survivalJam: () => null, observeBlockerLure: () => {},
    hitDamageTotal: () => 0, unreachableIn: () => null, safety: () => ({ fleeAt: 0.25, engageAt: 0.75 }),
    reconnect: async () => { calls.reconnect++; return { ok: true }; },
    suspendJourney: () => { throw new Error('playDead went past the one-logoff gate'); },
    takeSafeSpotObserved: async () => { calls.refugeWalks++; return { took: false, why: 'object_blocked' }; },
    takeRecoverySpot: async () => { calls.spots++; return { took: false }; },
    travel: async (room, opts) => {
      calls.travel.push({ room, origin: opts?.origin, maxHops: opts?.maxHops });
      return travelAnswer?.(room, s) ?? { arrived: false, reason: 'object_blocked' };
    } });
  attachSurvivalDecisions(s, { onCancel: (why, d) => k.replacementSurvivalChoice(why, d), epoch: 'test' });
  return { k, s, c, calls, health, objects };
}
const strategies = s => survivalDecisionSnapshot(s).history.map(h => h.strategy);
const leaves = (room, s) => { s.world.room = { num: room, name: 'Under the shadow of the Sentinel' }; return { arrived: true }; };

console.log('the room as it was: r65c12 is a wall by the geometry, and 589 is the nearest way out');
{
  const { k } = floyd({ name: 'room-check' });
  ok('the geometry calls r65c12 a recovery wall although Floyd was hit there for nine minutes',
     k.currentRecoveryWall()?.row === 65 && k.currentRecoveryWall()?.col === 12, JSON.stringify(k.wallHere()));
  const out = H.spentSessionExit(k.s.world.exits(), { here: 599, confine: CONFINE });
  ok('the nearest permitted exit is 589', out?.to === 589, JSON.stringify(out && { to: out.to, steps: out.steps_away }));
}

console.log('the verdict (spentWallVerdict)');
{
  const V = H.spentWallVerdict, base = { spent: true, onSpot: true, inReach: 3, hitAgoMs: 2_000 };
  ok('spent, on the spot, reached and hit: leave_room', V(base)?.strategy === 'leave_room'
     && V(base)?.reason_code === 'one_logoff_spent_wall_reached');
  ok('a logoff still available: not this rule', V({ ...base, spent: false }) === null);
  ok('off the spot: spentLogoffReplacement\'s case, not this one', V({ ...base, onSpot: false }) === null);
  ok('nothing in melee reach: keep the spot', V({ ...base, inReach: 0 }) === null);
  ok('no hit in the window: keep the spot', V({ ...base, hitAgoMs: H.SPENT_WALL_HIT_MS + 1 }) === null);
  ok('no hit recorded at all: keep the spot', V({ ...base, hitAgoMs: null }) === null);
  ok('poisoned: shelter in place (poison-exit decides)', V({ ...base, poisoned: true }) === null);
  ok('the exit just tried from here: finish, the ladder decides', V({ ...base, exitTriedRecently: true })?.finish === true);
  ok('never a logoff in any branch', [V(base), V({ ...base, exitTriedRecently: true })]
     .every(v => !/logoff/.test(String(v?.strategy ?? ''))));
}

console.log('00:54 replayed through playDead and the dispatcher: out to 589 on the first pass');
{
  const { k, s, calls } = floyd({ name: 'floyd-0054', travelAnswer: leaves });
  H.noteLogoff('floyd-0054', { why: 'logging off rather than dying', room: 599 });
  chooseSurvivalDecision(s, { strategy: 'logoff_safe', status: 'pending', reason: 'at 22 health with 3 adjacent, behind a wall the geometry confirms',
                              chosen_refuge: { ...HOLD } });
  const did = await k.playDead('at 22 health with 3 adjacent, behind a wall the geometry confirms');
  const d = currentSurvivalDecision(s);
  ok('the second logoff is still refused', did === false && calls.reconnect === 0);
  ok('and it is not rest_safe: leave_room, because the attackers reach this wall', d?.strategy === 'leave_room'
     && d.reason_code === 'one_logoff_spent_wall_reached', JSON.stringify(d && { s: d.strategy, rc: d.reason_code }));
  ok('the reached wall is condemned: neither reader will rest on it now', k.restSpotRefused(HOLD) === 'rest_failed'
     && k.currentRecoveryWall() === null && k.sessionSpotHere() === false);
  ok('and the hold is given up', k.hold == null);
  await k.continueSurvivalDecision();
  ok('the dispatcher walks the exit: 589, one hop, under the survival-exit origin', calls.travel.length === 1
     && calls.travel[0].room === 589 && calls.travel[0].maxHops === 1 && calls.travel[0].origin?.source === 'keeper',
     JSON.stringify(calls.travel));
  ok('recorded as left_room', survivalDecisionSnapshot(s).history.at(-1)?.outcome === 'left_room',
     strategies(s).join('>'));
  ok('no rest_safe anywhere in it', !strategies(s).includes('rest_safe'), strategies(s).join('>'));
  ok('and still no second logoff', calls.reconnect === 0);
}

console.log('the same through restBroken: a rest broken by the attackers no longer "stays put"');
{
  const { k, s, calls } = floyd({ name: 'floyd-rest', travelAnswer: leaves });
  H.noteLogoff('floyd-rest', { why: 'logging off rather than dying', room: 599 });
  await k.restBroken(s.world.room, k.inReachOfUs(), { interruptedByAttack: true });
  ok('no "staying put"', !calls.notes.some(n => /staying put/.test(n.w)), calls.notes.map(n => n.w).join(' | '));
  ok('leave_room is the decision', currentSurvivalDecision(s)?.strategy === 'leave_room');
  ok('no reconnect and no hunt for another wall in the same room', calls.reconnect === 0 && calls.spots === 0);
  await k.continueSurvivalDecision();
  ok('and the dispatcher takes the exit to 589', calls.travel[0]?.room === 589, JSON.stringify(calls.travel));
}

console.log('the operator\'s 2026-10-27 rule is unchanged where the wall works');
for (const [label, opts] of [
  ['nothing in melee reach (the bodies two squares off)', { bodies: [[13424, 67, 12, 'troll'], [18228, 63, 14, 'troll']] }],
  ['no hit in the last ten seconds', { hitAgoMs: 60_000 }],
  ['poisoned: shelter in place', { poisoned: true }],
  ['policy.leaveReachedWall:false', { policy: { leaveReachedWall: false } }],
]) {
  const name = 'keeps-' + label.replace(/\W+/g, '-').slice(0, 30);
  const { k, s, calls } = floyd({ name, ...opts });
  H.noteLogoff(name, { why: 'logging off rather than dying', room: 599 });
  chooseSurvivalDecision(s, { strategy: 'logoff_safe', status: 'pending', reason: 'at 22/148 on a safe wall', chosen_refuge: { ...HOLD } });
  const did = await k.playDead('at 22/148 on a safe wall');
  const d = currentSurvivalDecision(s);
  ok(`${label}: rest_safe on r65c12, the hold kept, nothing walks, no logoff`, did === false && d?.strategy === 'rest_safe'
     && k.hold?.row === 65 && k.hold?.col === 12 && calls.travel.length === 0 && calls.reconnect === 0,
     JSON.stringify({ d: d?.strategy, hold: k.hold && [k.hold.row, k.hold.col], travel: calls.travel.length }));
}

console.log('with the exit just tried from here, the ladder gets the pass and the exit is not re-walked');
{
  const { k, s, calls } = floyd({ name: 'floyd-tried' });
  H.noteLogoff('floyd-tried', { why: 'logging off rather than dying', room: 599 });
  k._spentExitTried = { room: 599, at: Date.now() - 5_000 };
  chooseSurvivalDecision(s, { strategy: 'logoff_safe', status: 'pending', reason: 'hit again', chosen_refuge: { ...HOLD } });
  const did = await k.playDead('hit again');
  ok('no decision left pinned: the logoff decision is finished, not replaced by a rest', did === false
     && currentSurvivalDecision(s)?.strategy !== 'rest_safe', JSON.stringify(currentSurvivalDecision(s)));
  ok('no walk this pass, and no logoff', calls.travel.length === 0 && calls.reconnect === 0);
  ok('the wall is still condemned', k.restSpotRefused(HOLD) === 'rest_failed' && k.hold == null);
}

console.log('a logoff still available is not this rule\'s business');
{
  const { k } = floyd({ name: 'floyd-fresh' });
  ok('leaveReachedWall does nothing while the session may still log off', k.leaveReachedWall('x') === false && k.hold?.row === 65);
}

// ZHENG HE (hk2, 54 HP), Castle Victoria 38, prod 2026-12-10 22:49:23Z. He took wall r2c17 (can_reach_you 0); 4 ms later
// this rule gave it up (held_s 0) on a hit 370 ms old, taken walking to the wall, and the leave-to-recover rung took the
// nearest door: 39, his farm station, six undead in it. He arrived at 4/54 and died. Room 2, which spawns nothing, was on
// the list (the critical edge pass offered [2, 40]).
console.log('Zheng He, CV 38: a hit taken walking to the wall is not the wall being reached');
{
  const V = H.spentWallVerdict, base = { spent: true, onSpot: true, inReach: 1, hitAgoMs: 370 };
  ok('a hit older than the hold (370 ms old, held 4 ms): keep the wall', V({ ...base, heldMs: 4 }) === null);
  ok('a hit after arriving (370 ms old, held 5 s): leave_room', V({ ...base, heldMs: 5_000 })?.strategy === 'leave_room');
  ok('a rest broken by an attack (hitAgoMs 0) counts however briefly held', V({ ...base, hitAgoMs: 0, heldMs: 0 })?.strategy === 'leave_room');
  ok('no hold time known (an adopted wall): the old ten-second window stands', V({ ...base })?.strategy === 'leave_room');
  ok('held long, hit long ago: still outside the window', V({ ...base, hitAgoMs: H.SPENT_WALL_HIT_MS + 1, heldMs: 60_000 }) === null);
}
{
  const { k } = floyd({ name: 'zheng-walked-in', hitAgoMs: 370 });
  H.noteLogoff('zheng-walked-in', { why: 'logging off rather than dying', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 4 };
  ok('the keeper keeps a wall it took 4 ms ago over a hit taken on the way', k.leaveReachedWall('x') === false && k.hold?.row === 65);
  ok('and does not condemn it', k.restSpotRefused(HOLD) !== 'rest_failed');
}
{
  const { k } = floyd({ name: 'zheng-hit-on-wall', hitAgoMs: 370 });
  H.noteLogoff('zheng-hit-on-wall', { why: 'logging off rather than dying', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 5_000 };
  ok('the same hit after five seconds on the wall: leave', k.leaveReachedWall('x') === true && k.hold == null);
}

// CLIFFORD (t15, 149 HP), Ukgoth 599, prod 2026-12-11. His rest line is high, so the keeper spent the session's one
// logoff at ~10:41Z at about 90% ("recovery needed while already at a safe wall"); a minute later a hit at that wall
// answered leave_room, reason_code one_logoff_spent_wall_reached, at hp {value:134, max:149}, and walked him to room 2.
// Zoot (t17, 150 HP) left 599 the same way at 09:59Z at about full. The session stays "spent" until full health or
// SESSION_MAX_MS, so every hit at a wall in that time sent a healthy troll farmer out of its farm.
console.log('Clifford, 599: a healthy body hit at its wall fights back, it does not leave the room');
{
  const V = H.spentWallVerdict, base = { spent: true, onSpot: true, inReach: 2, hitAgoMs: 1_000, heldMs: 30_000 };
  ok('the line is a named export, 0.75', H.SPENT_WALL_FIGHT_FRAC === 0.75);
  const healthy = V({ ...base, frac: 0.9 });
  ok('healthy (0.9) and hit at the wall: finish/refused, not leave_room', healthy?.finish === true
     && healthy.outcome === 'refused' && healthy.strategy == null && /healthy enough to fight back/.test(healthy.reason),
     JSON.stringify(healthy));
  ok('Clifford\'s own numbers (134/149): finish', V({ ...base, frac: 134 / 149 })?.finish === true);
  ok('exactly at the line: finish', V({ ...base, frac: H.SPENT_WALL_FIGHT_FRAC })?.finish === true);
  ok('just under the line: leave_room', V({ ...base, frac: H.SPENT_WALL_FIGHT_FRAC - 0.001 })?.strategy === 'leave_room');
  ok('below the line (0.5): leave_room as before', V({ ...base, frac: 0.5 })?.strategy === 'leave_room'
     && V({ ...base, frac: 0.5 })?.reason_code === 'one_logoff_spent_wall_reached');
  ok('health unknown (frac null): leave_room, the old answer', V({ ...base, frac: null })?.strategy === 'leave_room');
  ok('health unknown (NaN): leave_room, the old answer', V({ ...base, frac: NaN })?.strategy === 'leave_room');
  ok('Floyd-shaped (28/148 and 22/148, reached and hit): still leave_room',
     V({ ...base, inReach: 4, frac: 28 / 148 })?.strategy === 'leave_room' && V({ ...base, inReach: 3, frac: 22 / 148 })?.strategy === 'leave_room');
  ok('healthy with nothing in reach or no hit: null as before', V({ ...base, frac: 0.9, inReach: 0 }) === null
     && V({ ...base, frac: 0.9, hitAgoMs: null }) === null);
  ok('healthy and poisoned: null as before (poison-exit decides)', V({ ...base, frac: 0.9, poisoned: true }) === null);
  ok('healthy with the exit just tried: still finish', V({ ...base, frac: 0.9, exitTriedRecently: true })?.finish === true);
}
{
  // 10:42 replayed through the real playDead: the session logoff spent, resting on r65c12, hit there, 134/149.
  const { k, s, calls } = floyd({ name: 'clifford-1042', hp: { value: 134, max: 149 }, hitAgoMs: 1_000, travelAnswer: leaves });
  H.noteLogoff('clifford-1042', { why: 'recovery needed while already at a safe wall', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 60_000 };
  chooseSurvivalDecision(s, { strategy: 'logoff_safe', status: 'pending', reason: 'recovery needed while already at a safe wall',
                              chosen_refuge: { ...HOLD } });
  const did = await k.playDead('recovery needed while already at a safe wall');
  const last = survivalDecisionSnapshot(s).history.at(-1);
  ok('no second logoff', did === false && calls.reconnect === 0);
  ok('no leave_room anywhere: the pending decision is finished as refused', !strategies(s).includes('leave_room')
     && currentSurvivalDecision(s) == null && last?.outcome === 'refused' && /fight back/.test(last?.end_reason ?? ''),
     JSON.stringify({ hist: strategies(s), cur: currentSurvivalDecision(s)?.strategy, out: last?.outcome }));
  ok('and no rest_safe pinned on the wall being hit', !strategies(s).includes('rest_safe'));
  ok('the reached wall is still condemned and the hold given up', k.restSpotRefused(HOLD) === 'rest_failed' && k.hold == null);
  ok('the note says it stays and why, with the health', calls.notes.some(n => /not leaving/.test(n.w) && n.d?.health === 0.9),
     calls.notes.map(n => n.w).join(' | '));
  await k.continueSurvivalDecision();
  ok('the dispatcher walks nowhere: Clifford stays in his farm', calls.travel.length === 0, JSON.stringify(calls.travel));
}
{
  // The same through restBroken, the path a rest broken by the attack takes.
  const { k, s, calls } = floyd({ name: 'clifford-rest', hp: { value: 134, max: 149 }, travelAnswer: leaves });
  H.noteLogoff('clifford-rest', { why: 'recovery needed while already at a safe wall', room: 599 });
  await k.restBroken(s.world.room, k.inReachOfUs(), { interruptedByAttack: true });
  ok('restBroken at 134/149: no leave_room decision', currentSurvivalDecision(s)?.strategy !== 'leave_room'
     && !strategies(s).includes('leave_room'), JSON.stringify({ hist: strategies(s), cur: currentSurvivalDecision(s)?.strategy }));
  ok('it was the healthy verdict that answered: wall given up, "not leaving" noted, no "staying put"',
     k.hold == null && calls.notes.some(n => /not leaving/.test(n.w)) && !calls.notes.some(n => /staying put/.test(n.w)),
     calls.notes.map(n => n.w).join(' | '));
  await k.continueSurvivalDecision();
  ok('and no exit walked, no logoff', calls.travel.length === 0 && calls.reconnect === 0, JSON.stringify(calls.travel));
}
{
  // The same 149-HP body hurt (60/149, 40%) on the same wall still leaves: the line separates the two.
  const { k } = floyd({ name: 'clifford-hurt', hp: { value: 60, max: 149 } });
  H.noteLogoff('clifford-hurt', { why: 'logging off rather than dying', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 60_000 };
  ok('at 60/149 (40%) the keeper still leaves the reached wall', k.leaveReachedWall('x') === true
     && currentSurvivalDecision(k.s)?.strategy === 'leave_room');
}

// THE CROWD AMENDMENT, 2026-12-11 (peer review of 70470223). The healthy answer defers to the ordinary ladder, and the
// crowd line (travelStopMaxThreats, default 6) is where this keeper stops trusting a fight. A 75% body with six-plus
// trolls on it can lose that 75% in seconds; before the health line it left at once. Crowded at any health leaves again,
// and the crowd is counted the walking way: every attackable body, not only what advances us.
console.log('crowd amendment: a healthy body in a crowd still leaves the reached wall');
{
  const V = H.spentWallVerdict, base = { spent: true, onSpot: true, inReach: 2, hitAgoMs: 1_000, heldMs: 30_000 };
  const crowdedHealthy = V({ ...base, frac: 0.9, crowded: true });
  ok('healthy (0.9) and crowded: leave_room, the pre-health-line answer', crowdedHealthy?.strategy === 'leave_room'
     && crowdedHealthy.reason_code === 'one_logoff_spent_wall_reached' && crowdedHealthy.finish == null,
     JSON.stringify(crowdedHealthy));
  ok('at full health and crowded: leave_room', V({ ...base, frac: 1, crowded: true })?.strategy === 'leave_room');
  ok('healthy (0.9) and not crowded: still finish', V({ ...base, frac: 0.9, crowded: false })?.finish === true);
  ok('crowded defaults to false: healthy with no crowd given still finishes', V({ ...base, frac: 0.9 })?.finish === true);
  ok('crowded and the exit just tried: finish (the just-tried rule)',
     V({ ...base, frac: 0.9, crowded: true, exitTriedRecently: true })?.finish === true
     && V({ ...base, frac: 0.3, crowded: true, exitTriedRecently: true })?.finish === true);
  ok('below the line and not crowded: leave_room, unchanged', V({ ...base, frac: 0.5, crowded: false })?.strategy === 'leave_room');
  ok('below the line and crowded: leave_room', V({ ...base, frac: 0.5, crowded: true })?.strategy === 'leave_room');
  ok('health unknown and crowded: leave_room', V({ ...base, frac: null, crowded: true })?.strategy === 'leave_room');
  ok('crowded and poisoned: null (poison still shelters)', V({ ...base, frac: 0.9, crowded: true, poisoned: true }) === null
     && V({ ...base, frac: 0.3, crowded: true, poisoned: true }) === null);
  ok('a crowd alone does not fire the rule: nothing in reach, or no hit, is null',
     V({ ...base, frac: 0.9, crowded: true, inReach: 0 }) === null && V({ ...base, frac: 0.9, crowded: true, hitAgoMs: null }) === null);
  ok('not spent or off the spot: null, crowded or not', V({ ...base, frac: 0.9, crowded: true, spent: false }) === null
     && V({ ...base, frac: 0.9, crowded: true, onSpot: false }) === null);
}
// Clifford at 134/149 on r65c12, the three Floyd bodies in reach plus four more trolls in the room: seven attackable
// bodies, at the default line of 6. No troll advances a 149-HP body, so the fighting count is 1 (the Guardian).
const CROWD = [...ADJACENT, [20001, 60, 20, 'troll'], [20002, 58, 22, 'troll'], [20003, 70, 8, 'troll'], [20004, 72, 15, 'troll']];
{
  const { k } = floyd({ name: 'crowd-count', hp: { value: 134, max: 149 }, bodies: CROWD });
  ok('the keeper sees seven bodies and the default line of 6', k.threatCountHere() === 7 && k.travelStopMaxThreats() === 6,
     JSON.stringify({ n: k.threatCountHere(), cap: k.travelStopMaxThreats() }));
  ok('crowded() counts every body: crowded', k.crowded() === true);
  ok('the fighting count would not call it a crowd (trolls do not advance 149 HP)', k.crowded({ forFighting: true }) === false,
     `advancing ${k.advancingThreatCountHere()}`);
}
{
  // 10:42 replayed through playDead again, now with the crowd: the healthy body leaves, as it did before 3bca08c8.
  const { k, s, calls } = floyd({ name: 'clifford-crowd', hp: { value: 134, max: 149 }, hitAgoMs: 1_000, bodies: CROWD,
                                  travelAnswer: leaves });
  H.noteLogoff('clifford-crowd', { why: 'recovery needed while already at a safe wall', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 60_000 };
  chooseSurvivalDecision(s, { strategy: 'logoff_safe', status: 'pending', reason: 'recovery needed while already at a safe wall',
                              chosen_refuge: { ...HOLD } });
  const did = await k.playDead('recovery needed while already at a safe wall');
  const d = currentSurvivalDecision(s);
  ok('crowded at 134/149: no second logoff', did === false && calls.reconnect === 0);
  ok('crowded at 134/149: leave_room (one_logoff_spent_wall_reached)', d?.strategy === 'leave_room'
     && d.reason_code === 'one_logoff_spent_wall_reached', JSON.stringify(d && { s: d.strategy, rc: d.reason_code }));
  ok('the wall condemned and the hold given up', k.restSpotRefused(HOLD) === 'rest_failed' && k.hold == null);
  ok('the leaving note carries crowded:true and the health', calls.notes.some(n => /leaving the room/.test(n.w)
     && n.d?.crowded === true && n.d?.health === 0.9), JSON.stringify(calls.notes.map(n => [n.w, n.d?.crowded])));
  await k.continueSurvivalDecision();
  ok('the dispatcher walks the exit to 589', calls.travel.length === 1 && calls.travel[0].room === 589,
     JSON.stringify(calls.travel));
}
{
  // The same through restBroken.
  const { k, s, calls } = floyd({ name: 'clifford-crowd-rest', hp: { value: 134, max: 149 }, bodies: CROWD, travelAnswer: leaves });
  H.noteLogoff('clifford-crowd-rest', { why: 'recovery needed while already at a safe wall', room: 599 });
  await k.restBroken(s.world.room, k.inReachOfUs(), { interruptedByAttack: true });
  ok('restBroken crowded at 134/149: leave_room, no "staying put", no "not leaving"',
     currentSurvivalDecision(s)?.strategy === 'leave_room' && !calls.notes.some(n => /staying put|not leaving/.test(n.w)),
     calls.notes.map(n => n.w).join(' | '));
  await k.continueSurvivalDecision();
  ok('and the dispatcher takes the exit to 589, no logoff', calls.travel[0]?.room === 589 && calls.reconnect === 0,
     JSON.stringify(calls.travel));
}
{
  // Crowded with the exit just tried from here: the ladder gets the pass, nothing walks.
  const { k, s, calls } = floyd({ name: 'clifford-crowd-tried', hp: { value: 134, max: 149 }, bodies: CROWD });
  H.noteLogoff('clifford-crowd-tried', { why: 'recovery needed while already at a safe wall', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 60_000 };
  k._spentExitTried = { room: 599, at: Date.now() - 5_000 };
  ok('crowded, exit just tried: acts (finish), no leave_room, nothing walks',
     k.leaveReachedWall('x') === true && currentSurvivalDecision(s)?.strategy !== 'leave_room' && calls.travel.length === 0
     && calls.notes.some(n => /not leaving/.test(n.w) && n.d?.crowded === true));
}
{
  // A count that throws is not a crowd (crowded()'s own answer): the healthy body finishes, as without the amendment.
  const { k, s, calls } = floyd({ name: 'clifford-crowd-throws', hp: { value: 134, max: 149 }, bodies: CROWD });
  H.noteLogoff('clifford-crowd-throws', { why: 'recovery needed while already at a safe wall', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 60_000 };
  k.crowded = () => { throw new Error('count failed'); };
  ok('crowded() throwing: treated as not crowded, the healthy finish', k.leaveReachedWall('x') === true
     && currentSurvivalDecision(s)?.strategy !== 'leave_room' && calls.notes.some(n => /not leaving/.test(n.w) && n.d?.crowded === false));
}
{
  // policy.travelStopMaxThreats 0 disables the crowd guards; with it off the healthy body finishes even among seven.
  const { k, s } = floyd({ name: 'clifford-crowd-off', hp: { value: 134, max: 149 }, bodies: CROWD,
                           policy: { travelStopMaxThreats: 0 } });
  H.noteLogoff('clifford-crowd-off', { why: 'recovery needed while already at a safe wall', room: 599 });
  k.hold = { ...HOLD, takenAt: Date.now() - 60_000 };
  ok('travelStopMaxThreats 0: no crowd, the healthy finish', k.leaveReachedWall('x') === true
     && currentSurvivalDecision(s)?.strategy !== 'leave_room');
}

console.log('Zheng He, CV 38: the way out to recover is the room that spawns nothing');
{
  const spawns = JSON.parse(readFileSync(new URL('../substrate/m59-spawns.json', import.meta.url), 'utf8'));
  const spawnsIn = H.spawnsInFrom(spawns);
  ok('the table says 38, 39 and 40 spawn and 2 does not',
     spawnsIn(38) && spawnsIn(39) && spawnsIn(40) && spawnsIn(2) === false);
  // His three ways out at 22:49:23, nearest first, as the rung saw them.
  const exits = [{ to: 39, steps_away: 0.8 }, { to: 2, steps_away: 9 }, { to: 40, steps_away: 12 }];
  const { quiet, loud } = H.quietExitsFirst(exits, spawnsIn);
  ok('quiet: [2]; loud: [39, 40] in their order', JSON.stringify(quiet.map(e => e.to)) === '[2]'
     && JSON.stringify(loud.map(e => e.to)) === '[39,40]');
  ok('spentSessionExit with the edge pass takes 2, not the nearer 39',
     H.spentSessionExit(exits, { here: 38, confine: [39, 38], edge: to => to === 2 || to === 40, spawnsIn })?.to === 2);
  ok('without the edge pass only 39 is permitted, and it is still the answer',
     H.spentSessionExit(exits, { here: 38, confine: [39, 38], spawnsIn })?.to === 39);
  ok('no spawnsIn: unchanged, nearest first', H.spentSessionExit(exits, { here: 38 })?.to === 39);
  ok('an unreadable table invents no safe room', H.spawnsInFrom(null) === null
     && H.quietExitsFirst(exits, null).quiet.length === 0);
  ok('a throwing spawnsIn counts the room as loud', H.quietExitsFirst(exits, () => { throw new Error('x'); }).quiet.length === 0);
  // Floyd's own answer is untouched: from 599 every permitted door spawns, so the nearest (589) still wins.
  const { k } = floyd({ name: 'floyd-quiet' });
  ok('Floyd, 599: every permitted way out spawns, so 589 (nearest) is still the answer',
     H.spentSessionExit(k.s.world.exits(), { here: 599, confine: CONFINE, spawnsIn })?.to === 589);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
