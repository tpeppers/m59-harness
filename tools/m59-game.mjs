import {cooperativeBeforeLogin,cooperativeAfterLogin,markCooperativeOffline,recordCooperativeSaveBoundary} from './m59-cooperative-logoff.mjs';
import {observeStationaryMutation} from './m59-stationary-trade.mjs';
import {guardRegionPacket} from './m59-movement-region.mjs';
import {guardNeverAttackPacket} from './m59-never-attack.mjs';
import{healReadiness}from'./m59-recovery-heal.mjs';
// m59-game.mjs — Session class and its dependencies, extracted from m59-broker.mjs.
//
// Phase 3: Per-character keeper processes. The Session class (3400 lines) and its
// immediate dependencies (Recorder, constants, helper functions) are extracted here
// so that keeper processes can import Session without loading the full HTTP gateway.
//
// Import surface:
//   import { Session, Pacer } from './m59-session.mjs';
//   import { Session } from './m59-game.mjs';  // direct
//
// The broker imports Session from here:
//   import { Session, Recorder } from './m59-game.mjs';

import { reagentRefusalSpell } from './m59-sharing.mjs';
import { sessionWalkPrototype } from './m59-session-walk.mjs';
import { LootPolicyStore, sessionLootDecision } from './m59-loot-policies.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { bindPacketScope } from './m59-packet-scope.mjs';
import { withBodyCommand, bodyAuthority } from './m59-body-command.mjs';
import {rememberRefugePosition} from './m59-refuge-leg.mjs';
import {verticalMotionRange,nextVerticalMotion} from './m59-vertical-motion.mjs';
import { CombatMode } from './m59-combat-mode.mjs';
import { classifyCombatLine } from './m59-combatlog.mjs';
import { groundEffectOnSegment, groundEffectSquares } from './m59-ground-effects.mjs';
import { hazardFacts } from './m59-joint-facts.mjs';
import { traceSurvival } from './m59-survival-trace.mjs';
import { observeHealingHealth } from './m59-healing-session.mjs';
import { cancelSurvivalDecision, observeSurvivalDecision, currentSurvivalDecision,
  finishSurvivalDecision } from './m59-survival-decision.mjs';
import {saleBlocked} from './m59-inventory-intent.mjs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { M59Client, KOD_FINENESS, BPNAME, BP } from './m59-client.mjs';
import { loadResources } from './m59-rsc.mjs';
import { checkCharacterName } from './m59-newchar.mjs';
import { isFleetmate } from './m59-party.mjs';
import { describeObject, affordances, OF, blocksMovement, prepareActTarget, readHealth,
         dropSpec } from './m59-parse.mjs';
import { planPickup, normalizeOverfarm, unitCost } from './m59-overfarm.mjs';
import { World, spreadEdges, distinctStagesFirst, boundedSilentGo, boundedRegionEntry,
         doorSettleMs, remainingDoorSettle , sameRoomDoorPlan} from './m59-world.mjs';
import { loadMap, movementMapReadiness, resolveRoom, forgetInferredExit, findPath, buildReverseEdges, edgeCrossedAt }
         from './m59-map.mjs';
import { CLIENT_FINENESS, elideLoops, protocolToClient, loadRoo, buildAllRoomGeometry, sharedRoomGeometry,
         MAX_STEP_HEIGHT, MIN_NOMOVEON, PLAYER_HEIGHT,
         lanePastBodies, perpWalkPastBodies, stepOffBodies, overlapExempt, keepRightAim } from './m59-roo.mjs';
import { isTerminalMovementReason } from './m59-movement.mjs';
// THE GATE THAT WAS NEVER WIRED IN. `traversable()` is the only thing that honours a
// declaration's `requires: {running: true}`, and until now this module was imported by
// nobody at all -- so every declared jump was attempted whatever the character's vigor,
// and a character that could not run fell into the gulley instead of clearing it. See the
// jump_rest block in rideTrack.
import { fallJumpsIn, traversable as fallJumpTraversable, physics as fallPhysics } from './m59-falljump.mjs';
import { loadMerchants } from './m59-merchants.mjs';
import { loadSpells, karmaAllows, requiredKarma, SCHOOLS } from './m59-spells.mjs';
import * as abilities from './m59-abilities.mjs';
import * as hitbook from './m59-hits.mjs';
import { observeAnnouncement } from './m59-tougher.mjs';
import * as transits from './m59-transits.mjs';
import * as bankbook from './m59-bank.mjs';
import { noteFactionLine } from './m59-faction-intel.mjs';
// Write-only, and safe to import anywhere: the ledger pulls in no keeper and no hook loader
// at module scope — `attachHooks` is wired by whoever actually loads hooks. See m59-ledger.mjs.
import { recordEvent } from './m59-ledger.mjs';
import { prepareKaraholHoldReconnect } from './m59-karahol-hold.mjs';
import * as descriptions from './m59-describe.mjs';
import { RemainingRequiredToLearnNewSkills, PointsToNextLevelOfTarget } from '../compendium/tools/learn.mjs';
import { StorageCache } from './m59-storage.mjs';
import { GuildRegistry } from './m59-guild-registry.mjs';
import { Recorder } from './m59-recorder.mjs';
import { CommunicationsArchive } from './m59-communications.mjs';
import {recordDeathNotice} from './m59-death-notices.mjs';
import {recordMeldMessage} from './m59-node-record.mjs';
import {publishFleetHealth} from './m59-fleet-health.mjs';
import {SessionEvidence,sessionEvidenceKind} from './m59-session-evidence.mjs';
import {attachPlayerEvidence} from './m59-player-evidence-store.mjs';

// ── IMPORTS THE PORTED SESSION NEEDS ────────────────────────────────────────────
//
// Upstream's Session grew these while it still lived in m59-broker.mjs, so they were in
// that file's module scope and needed no import. Moving the class here leaves them FREE
// IDENTIFIERS -- which do not fail at load, only when the branch that uses them runs.
// That is exactly how `joinSessionOnce` sat broken in Session.join() until the first
// outside caller found it. Named explicitly so the next move of this class fails loudly.
import { spawn } from 'node:child_process';
import { clientToProtocol } from './m59-roo.mjs';
import { fineRouteDetour, pullFine, pointOfSquare } from './m59-finepath.mjs';
import { traceMove, traceUnsafeWireMove, traceWireMove } from './m59-collision-trace.mjs';
import { isMutableGeometry } from './m59-mutable.mjs';
import { recordTactic } from './m59-tactics.mjs';
import { recallTrack, strikeTrack, clearStrikes } from './m59-tracks.mjs';
import { nearestSafeSpot, sheltersAlong, shelterAhead } from './m59-safespots.mjs';
import { activeRoutes, anchorFor, bakedPath } from './m59-routes.mjs';
import { isLoyaltyWarning, isLoyaltyLost } from './m59-factions.mjs';
import { rtsJobReport } from './m59-rts-safety.mjs';
import * as exitgap from './m59-exitgap.mjs';
// Safe as a plain import: m59-autopilot.mjs imports neither m59-session nor m59-game, so
// there is no cycle here. Checked rather than assumed -- a cycle would leave this in the
// temporal dead zone and throw only on the branch that calls it.
import { autopilotIfAny } from './m59-autopilot.mjs';
import { navigateTo as navigateInRoom, bridgeTowardExits } from './m59-navigate.mjs';
import { lapsedWeapon, dedicatedWeapon, alreadyDedicated } from './m59-weapon-magic.mjs';
import { planLootOnly, newLootOnlyMemory, isBodyArmor, floorAllowList, lootFloorRule, itemAllowed } from './m59-loot-filter.mjs';
import { WEAPON_SPARES_KEPT, reservePickup, spareLeftWhy, unwieldableLeftWhy } from './m59-weapon-reserve.mjs';
import { readDibs, dibsFile, dibsFilter } from './m59-dibs.mjs';
import { boundFarmFoodPile, FARM_FOOD_CACHE_ROOM, isFarmFoodCacheItem, readFarmFoodCache } from './m59-farm-food-cache-record.mjs';
import { boundFarmGearPiles, isFarmGearCacheItem, readFarmGearCache } from './m59-farm-gear-cache-record.mjs';
import { killDropItems } from './m59-killdrop.mjs';
import { unCursedFromSaid, UNCURSE_SAID } from './m59-skills.mjs';
import { tripStopPhrase } from './m59-trip-telemetry.mjs';
import { moveOrigin, originLabel, recordMovementCancel, describePreemption, installMoveOrders, journeyResumeOptions } from './m59-move-origin.mjs';
// Session.join() calls joinSessionOnce and the Phase 3 extraction left it behind: the
// BROKER imports it, and ESM modules do not share scope, so the reference here was free
// and `join()` threw ReferenceError wherever it was called. Nothing called it -- the
// keeper process uses joinOnce directly -- so a broken method sat in the class until the
// first outside caller found it.
import { joinSessionOnce } from './m59-session-readiness.mjs';
import { vetoSpared } from './m59-spare.mjs';

// noteGeometryDrift is defined in m59-broker.mjs and used here for
// drift logging. In the keeper process (no broker), it's undefined.
// Provide a no-op fallback so movement validation doesn't crash.
if (typeof noteGeometryDrift !== 'function') {
  globalThis.noteGeometryDrift = (session, drift) => {
    // Log drift to stderr for debugging
    if (process.env.M59_DEBUG_DRIFT) {
      console.error(`[drift] ${session.name ?? '?'} ${JSON.stringify(drift)}`);
    }
  };
}
import { loadSpawns } from './m59-spawns.mjs';
// A REFUSED ROOM MAY BE A SHUT ROOM. See `exhaustedRouteResult`: pure, file-backed, and it
// answers null when there is no door table, so a checkout without one is unaffected.
import { operableDoorsBlocking } from './m59-doorplan.mjs';
import * as skills from './m59-skills.mjs';
import { deathRoomOnEntry } from './m59-underworld.mjs';
import { isEmptyHealingWandObject } from './m59-healing-wands.mjs';
import { observeRefusal, vetoAttack, isGuildOnlyRefusal } from './m59-refused-targets.mjs';
import { SWING_REPLY_MS, SWING_SETTLE_MS, SWING_TRAIL_MS, VITALS_POLL_MS, swingFacing, notInViewText } from './m59-fight-cadence.mjs';

const SPAWN_FILE = process.env.M59_SPAWN_FILE ||
  fileURLToPath(new URL('../substrate/m59-spawns.json', import.meta.url));
const CURSED_ITEMS = /amulet of shadows|ring of lethargy/i;
// One per pack: a second is poured into the first and deleted (chalice.kod NewOwner). See lootFloor.
const CHALICE_OF_THE_RAIN = /chalice of the rain/i;

// MAY THIS CHARACTER LOOT THIS CURSED ITEM? Only when its policy names it (`pickupCursed`), and
// only ONE: not while one of that name is already carried or worn (`held`), and not a second in
// the same sweep (`taken`, updated here). A name not in CURSED_ITEMS is not this function's
// business and answers false, so it can never widen what the ban covers.
export function mayLootCursed(name, { allow = new Set(), held = () => false, taken = new Set() } = {}) {
  const key = String(name ?? '').trim().toLowerCase();
  if (!CURSED_ITEMS.test(key) || !allow.has(key) || held(key) || taken.has(key)) return false;
  taken.add(key);
  return true;
}

// THE SHAPES THAT EQUIP THEMSELVES AND NEVER COME OFF. A cursed weapon is refused at the
// WIELD by `weaponRanking`, which is a second chance this family does not get: `item.kod:514`
// posts `TryUseItem` on pickup, so for a ring or an amulet the pickup IS the wear.
export const UNREVEALED_JEWELLERY = /\b(ring|amulet|necklace|circlet)\b/i;
// Facing coalescing tolerance (degrees) for the turn-before-move in walkTo. A player only
// turns when the heading changes; we suppress the per-step re-face that pushed us over the
// server's 5-packet/s throttle. See docs/packet-throttle.md.
const FACE_EPS = 8;
// How long (ms) after the combat controller faces a target the walkTo turn-before-move must
// NOT re-face to the movement heading. Without this, closing the gap to a target oscillated
// the facing between the target and the walk direction, so every melee swing whiffed on the
// server's view-cone check (player.kod ~4185: a target behind the facing line is rejected).
const COMBAT_FACE_HOLD_MS = 1500;

// ---------------------------------------------------------------- constants
// Server hard limit: INCOMING_PACKET_THROTTLE = 5 (user.kod:50). Above this the server
// sets bSpam and SILENTLY DROPS the packet (no error, no response). We were at 12, which
// meant ~2.4x our packets were being dropped as spam -- the cause of the slow movement,
// the ~0.2/s swing rate, and the zero combat responses.
//
// 8 is a deliberate middle value, NOT the fix. The real fix is to stop PRODUCING more
// than ~5 packets/s (see docs/packet-throttle.md): the tick loop at 10Hz was submitting
// a move/face every 100ms regardless of whether it changed anything, so the queue grew
// faster than any drain rate could keep up. Capping the drain at 5 made it worse (attacks
// queued behind a flood of redundant moves). 8 keeps the backlog from growing unbounded
// while the production throttle is implemented; it is a stopgap, not a solution.
// Server throttle: INCOMING_PACKET_THROTTLE = 5 (user.kod:50). The server drops
// packets silently when it receives more than 5/s. We pace at exactly 5/s so we
// never trip the throttle. The old 8/s was 60% over the limit — the server was
// dropping our swings and moves.
const PACKETS_PER_SECOND = Number(process.env.M59_RATE || 5);
// How long a login read may wait for the pacer before it is sent directly (Session.joinOnce).
// How long a cast with a trance may go unannounced before the automatic hold decides no trance began.
export const TRANCE_CONFIRM_MS = Number(process.env.M59_TRANCE_CONFIRM_MS || 3000);
export const LOGIN_READ_STALL_MS = Number(process.env.M59_LOGIN_READ_STALL_MS || 5000);
// IsOkayAttackTime, plus a little: TryAttack asks it with no argument (player.kod:3974) and its default is
// `time = 1000` (player.kod:5305); no weapon or skill changes it. A swing sent sooner is refused in silence, so
// this is the gap between two ATTACK packets and nothing else may add to it: see m59-fight-cadence.mjs.
const ATTACK_INTERVAL_MS = 1050;

// WALKING AT ONE SQUARE A SECOND WAS COSTING US CHARACTERS.
//
// This was 1050ms — one move packet per second — and it was never a server rule. It
// was caution, and the caution was aimed at the wrong thing. What the kod actually
// does with movement (docs/m59-coordination-research.md, user.kod:2941-2971):
//
//   * every BP_REQ_MOVE bumps an anti-speedhack counter that decays one per second,
//     and exceeding MOVEMENT_COUNT_THRESHOLD **only writes a log line**. It does not
//     block the move, reject the packet, or snap you back.
//   * there is NO geometry or distance validation on a user move at all. UserMove
//     calls Room.SomethingMoved directly and ReqSomethingMoved is bypassed for users
//     — room.kod's own comment is "already been checked by client (HAHA!)".
//   * the ONE thing that does snap you back is speed above USER_WALKING_SPEED with
//     vigor under the run threshold, which moveSpeed() already guards.
//
// So the rate was self-imposed, and it was expensive: crossing a monster field at a
// square a second means standing next to every creature on the way for a full second
// each, taking a swing from each one, which is where nearly all of our travel deaths
// come from. A real player crosses the same ground several times faster and is hit a
// fraction as often.
//
// 250ms is four squares a second — still a walk rather than a teleport, still one
// square per packet with the server tracking every step, but fast enough that walking
// past something is walking past it rather than standing beside it.
const MOVE_INTERVAL_MS = Number(process.env.M59_MOVE_INTERVAL_MS || 250);

// HOW LONG A BOUNDARY CROSSING MAY TAKE TO COME BACK. Not the same question as a door,
// and not the same answer: the operator's account of doing this by hand is that under
// load you stop dead against the edge and are moved a beat later, so a slow crossing is
// the ordinary case rather than a failed one. At the old 4s this gave up on crossings
// that were still in flight and reported them as "stepping past the edge did nothing" —
// the reading that makes a working exit look like a phantom, and the one that would have
// had us delete a real edge from the map.
const EDGE_CROSSING_WAIT_MS = Number(process.env.M59_EDGE_CROSSING_WAIT_MS || 10000);

// The server may silently discard UserGo when it follows the final movement packet
// too closely. Preserve normal 250ms walking, but leave half a second between the
// most recent movement packet and every door request. Pacer waits only the remaining
// portion of this interval, so slow position confirmation does not add another 500ms.
const DOOR_SETTLE_MS = doorSettleMs(process.env.M59_DOOR_SETTLE_MS);

// HOW OFTEN THE ROOM MAY BE RE-READ WHILE WALKING. A hard cap, not a target.
//
// `step()` used to re-read the whole room after every single square, and that round trip
// is 1.2-5.6s regardless of how much is in the room. It is why the fleet walked at 0.55
// squares a second against a person's 4.1 in the same room, and why MOVE_INTERVAL_MS —
// tuned to 250ms specifically to make walking faster — did nothing at all.
//
// Six seconds is chosen to be far longer than a step and far shorter than a crossing: at
// four squares a second it is one read every ~24 squares instead of one per square, and
// nothing in a room changes so fast that a six-second-old object map makes a walk wrong.
const ROOM_RESYNC_MS = Number(process.env.M59_ROOM_RESYNC_MS || 6000);

// user.kod:46. At or below this you are walking; above it you are running, which
// needs vigor >= 10 and costs exertion quadratically in the speed.
const WALK_SPEED = 18;
// USER_RUNNING_SPEED, user.kod:47 — what the real client sends when it runs. This was
// 24, a number from nowhere: above the walking threshold, so it paid the full cheat
// check, but not what any client emits.
const RUN_SPEED  = Number(process.env.M59_RUN_SPEED || 36);
// The server snaps you back and logs you if speed > 18 with vigor < VIGOR_RUN_THRESHOLD
// = 10 (user.kod:54, :2958). This was 25 — a margin of fifteen over a hard limit of ten,
// which is not caution, it is walking. At 0.18 vigor a second the whole reason for the
// margin is gone: a character at 12 that runs for ten seconds is still above the
// threshold, and a character that walks because it is at 24 is walking through the
// exact ground that kills this fleet. Two points of headroom against a race between
// our reading of vigor and the server's.
const RUN_VIGOR_FLOOR = 12;

// HOW MANY PATIENT LAPS A PLAYER IN THE WAY IS WORTH BEFORE THE WALKER ROUTES AROUND IT.
//
// Each lap is the jittered 500-1000ms wait in `walkTo`, so six is three to six seconds of
// queuing -- long enough for a character walking a corridor to clear the square ahead, short
// enough that a genuinely parked body still gets routed around inside one walk. A monster
// gets one lap, as before: monsters wander but engaged ones do not, and patience next to
// something that is hitting you is how a character stands on one square and is eaten.
const QUEUE_PATIENCE = 6;

/**
 * DOES THIS DECLARED JUMP NEED A RUN — asked of the table, not of the geometry.
 *
 * Returns true when the declaration says so, false when it does not, and false when there
 * is no declaration for this pair at all, because a pair the table does not describe is
 * not a declared jump and this gate has nothing to say about it.
 *
 * Split out so the one caller reads as a decision rather than as a lookup, and so the
 * import above has a named reason to exist that a future reader can follow.
 */
function declaredJumpNeedsRun(roomNum, from, to) {
  try {
    const jump = fallJumpsIn(roomNum).find(j =>
      Number(j?.from?.row) === Number(from.row) && Number(j?.from?.col) === Number(from.col) &&
      Number(j?.to?.row) === Number(to.row) && Number(j?.to?.col) === Number(to.col));
    if (!jump) return false;
    // `running: false` asks the question of the declaration rather than of the character:
    // "would a walker be refused this?" The caller supplies the character's actual vigor.
    return fallJumpTraversable(jump, { running: false }).ok === false;
  } catch { return false; }
}

// WHAT RUNNING COSTS, ARITHMETIC RATHER THAN NERVES — because the caution here was
// expensive and was never priced.
//
// user.kod:3020 charges exertion once per second as EXERTION_PER_MOVE * (speed*5/6)^2,
// with EXERTION_PER_MOVE = 2 (user.kod:26). necroam.kod:518 gives the scale: 20000
// units is commented "2 vigor points", so 10000 units is one vigor point.
//
//   walking, speed 18:  2 * 15^2 =  450/s = 0.045 vigor/s
//   running, speed 36:  2 * 30^2 = 1800/s = 0.18  vigor/s
//
// So a full minute of unbroken sprinting costs about ELEVEN vigor. Dying costs
// vastly more than that and takes the character out of play besides. The old rule
// spent vigor only in rooms the spawn index called dangerous, which is precisely
// backwards: the spawn index describes where we choose to fight, and nearly every
// travel death is on ground in between. There is no such thing as safe travel here;
// speed is the safety mechanism. So we run whenever we can afford to, everywhere.
const VIGOR_UNIT = 10000;                                     // necroam.kod:518
export const exertionPerSecond = speed => 2 * Math.floor(speed * 5 / 6) ** 2;

// HOW FAST THE REAL CLIENT ACTUALLY MOVES, which is the thing we were never matching.
//
// move.c:184 moves 2*MOVEUNITS per MOVE_DELAY when the action is a *FAST one and
// MOVEUNITS otherwise; MOVEUNITS is FINENESS>>2 = 256 client units and MOVE_DELAY is
// 100ms (move.c:49,53, draw3d.h:53). So:
//
//   running  512 units / 100ms = 5120/s = 5.0 squares/second
//   walking  256 units / 100ms = 2560/s = 2.5 squares/second
//
// and move.c:59 tells the server at most once per MOVE_INTERVAL = 1000ms. That is the
// shape the speedhack comment describes from the other side — "normal players only
// send 1 movement packet per second" — and it is one packet covering about five
// squares, not five packets covering one square each.
//
// We were doing the opposite: one square per packet, four packets a second, 4 sq/s at
// the very best and measured at 1.18. Sending FEWER packets that each cover more
// ground is both faster and further from the cheat detector, which is a rare
// direction for a change to go.
const SQUARES_PER_SECOND = { [WALK_SPEED]: 2.5, [RUN_SPEED]: 5.0 };
const squaresPerSecond = speed => SQUARES_PER_SECOND[speed] ?? (speed > WALK_SPEED ? 5.0 : 2.5);

// The cap on one hop, and it is a real server rule rather than taste. user.kod:3072
// logs a suspected teleport and DRAINS VIGOR as a penalty when the squared distance
// from the position at the last second-boundary reaches 200 with under 3 seconds
// elapsed — so about 14 squares. One second of running is 5 squares, squared distance
// 25, comfortably inside it. Eight is the ceiling this uses, which is still only 64.
const MOVE_HOP_MAX_SQUARES = Number(process.env.M59_MOVE_HOP_MAX || 8);

// HOW MANY OFF-PLAN LANDINGS BEFORE THE WALKER STOPS TALKING IN SQUARES.
//
// Measured on room 587's approach to its western gap: 4 of 9 planned steps land somewhere
// other than the plan asked for from one start, 24 of 42 from another — so the rate is
// high enough that a threshold of two or three separates "the world moved" from "my plan
// is in the wrong unit", while a walk across open floor never reaches it at all. Three,
// because two is within the noise of a single monster stepping across a doorway.
//
// Raise it to disable the behaviour without removing it; the square walk below is
// unchanged and still ends the walk honestly on its own budget.
const OFFPLAN_BEFORE_FINE = Number(process.env.M59_OFFPLAN_BEFORE_FINE || 3);

// HOW FAR ONE FINE STEP MAY REACH, AND WHY IT USED TO BE A SIXTH OF A REAL CLIENT'S.
//
// Measured on the live fleet before this existed: a six-square fine walk on open floor in
// North Barloque took 7518ms over 8 steps — 940ms a step, 0.80 SQUARES PER SECOND. A person
// running covers about five. So the fleet walked its hardest ground at a sixth of the pace
// of the client it is imitating, and the whole cost was in two constants and one blocking
// read.
//
// The stride is the first. 48 KOD units is three quarters of a square, and it could never
// grow: the loop halves it when a step is refused and restores it on success, but the
// restore was capped at the stride it STARTED with, so open floor was walked at exactly the
// reach chosen for squeezing through a gap. The adaptation was already there and only ever
// pointed downwards.
//
// 80 units — a square and a quarter — is not a taste. At the 250ms move pacing that is
// 5 squares a second, which is USER_RUNNING_SPEED's 5.0 in SQUARES_PER_SECOND: the fleet
// now moves at a client's pace and not faster. The server's own teleport check
// (user.kod:3072) trips at a squared distance of 200 from the last second boundary, about
// 14 squares, so this stays a long way inside the rule it has to respect.
//
// IT ONLY APPLIES TO THE DEFAULT STRIDE. Three call sites deliberately pass 24, 32 and 40
// for delicate work — the last mile into a safe spot, an edge nudge, a two-step recovery —
// and a ceiling that overrode those would make every careful walk careless. See `strideMax`.
const FINE_STRIDE     = Number(process.env.M59_FINE_STRIDE || 48);
const FINE_STRIDE_MAX = Number(process.env.M59_FINE_STRIDE_MAX || 80);

// HOW MANY FINE STEPS MAY BE PREDICTED BEFORE ONE IS READ BACK.
//
// The second constant. Every fine step blocked on `confirmPosition()` — a full room-contents
// round trip, measured at 203ms on a healthy character — and that is not merely latency:
// it DOUBLES the packet rate. One move plus one read, four times a second, is eight packets
// a second against a server that drops anything over five (INCOMING_PACKET_THROTTLE). The
// fleet was rate-limiting itself into the throttle and then waiting for the replies it had
// caused to be dropped, which is where 940ms a step comes from rather than the 450ms the
// pacing and the read account for.
//
// The read is also unnecessary most of the time, and the comment that demanded it says why
// without meaning to: it argues that fine movement may clip or slide, so prediction cannot
// know the endpoint. But `validateFineTarget` COMPUTES the slide, `queueValidatedMove`
// sends `validation.target` — the already-clipped point — and the server takes whatever
// coordinates it is sent. The endpoint is known before the packet leaves. `predictSelf` is
// the established answer and three other movement paths already use it.
//
// Not never, though. A prediction is not a confirmation and drift is real, so one step in
// six is read back, and any step that could have gone somewhere unexpected is read back
// immediately — see `mustConfirm`. Set to 1 to restore a confirm on every step.
const FINE_CONFIRM_EVERY = Number(process.env.M59_FINE_CONFIRM_EVERY || 6);

// HOW CLOSE A TRACED LINE MUST LAND TO COUNT AS ARRIVING, when deciding whether several
// planned squares can be crossed in one packet.
//
// A sixteenth of a square. It is deliberately tight: the whole safety argument for
// skipping ground is that the line ARRIVED rather than slid, and a loose threshold would
// quietly readmit the sliding this is meant to avoid. Loosening it does not make walks
// succeed, it makes them skip ground nothing checked.
const PIVOT_ARRIVE_WITHIN = Number(process.env.M59_PIVOT_ARRIVE_WITHIN || 64);

// ---------------------------------------------------------------- storage
const storage = new StorageCache();
const guildRegistry = new GuildRegistry({ dir: storage.dir });
const resources = loadResources();
let worldMap = loadMap();

// Attach baked step masks so pathfinding uses the mover's own geometry
// (fine BSP) instead of the coarse grid (monster perspective).
import { attachStepMasks } from './m59-routes.mjs';
import { installDoorObserver } from './m59-ceiling-doors.mjs';
import { tranceMs, classifyTranceLine } from './m59-trance.mjs';
import { idleGearCheck } from './m59-castrite.mjs';
import { makeCastVeto } from './m59-reagent-reserve.mjs';
import { cycleMayLoot } from './m59-curse-cycle.mjs';
import { refusedWeaponPickup } from './m59-unrevealed-weapons.mjs';
let geometryStartupMode = 'eager';
try {
  const masks = attachStepMasks(worldMap, {
    lazy: process.env.M59_RUNTIME_PROFILE === 'lab',
  });
  geometryStartupMode = masks.lazy ? 'lazy' : 'eager';
  const usableMasks = (masks.attached ?? 0) + (masks.deferred ?? 0);
  if (usableMasks > 0) {
    console.error(`[routes] ${usableMasks} room(s) planning on the mover's own geometry` +
      (masks.deferred ? ` (${masks.deferred} deferred until first room use)` : '') +
      (masks.refused ? `, ${masks.refused} mask(s) refused as the wrong size` : ''));
  }
} catch (e) {
  console.error(`[routes] no step masks — ${e.message}`);
}

// EAGERLY BUILD THE INFERRED-REVERSE-EDGE TABLE. This is the ~10s map-global build that
// used to run lazily on the first world.exits() call — i.e. on a character's FIRST TICK
// after entering a room, stalling the tick loop for 24s (the cold-start stall). It is a
// pure, complete build (no budget, no truncation, no dropped edges), so moving it to
// startup only changes WHEN the cost is paid, not WHAT is computed. At startup the keeper
// is already busy loading geometry and masks, so the cost is off the tick path and
// invisible. inferredExits() still builds lazily as a fallback, so this is belt-and-braces
// rather than load-bearing.
try {
  const t0 = Date.now();
  buildReverseEdges(worldMap);
  console.error(`[routes] inferred-reverse table built at startup in ${Date.now() - t0}ms` +
                `, ${worldMap.__reverse?.size ?? 0} rooms (off the first tick)`);
} catch (e) {
  // A failure here means the lazy build will just happen on first use, as before.
  geometryStartupMode = 'eager';
  console.error(`[routes] startup reverse-edge build failed (${e.message}); will build lazily on first use`);
}

// EAGERLY PARSE EVERY ROOM'S GEOMETRY, off the tick path. The route search (findPath)
// visits many rooms, and the first access to each parses its .roo via RoomGeometry.
// fromJSON (~tens of ms each) — the ~12s half of the cold-start stall. Building them all
// at startup means the first tick does no geometry parsing. Same rationale as the
// reverse-edge build above: a pure, idempotent, complete build scheduled off the tick.
if (geometryStartupMode === 'lazy') {
  console.error('[routes] lab room geometry will decode lazily on first room use');
} else {
  try {
    const t0 = Date.now();
    const n = buildAllRoomGeometry(worldMap);
    console.error(`[routes] ${n} room geometries parsed at startup in ${Date.now() - t0}ms` +
                  ` (off the first tick)`);
  } catch (e) {
    console.error(`[routes] startup geometry build failed (${e.message}); will parse lazily on first use`);
  }
}

// ---------------------------------------------------------------- helpers

// Of several exits that all lead to the same place, try the reachable ones first
// and the nearest of those first. `reachable` is undefined for kinds the geometry
// cannot judge, so only an explicit false demotes a candidate.
// Stubs for broker-level infrastructure that the Session class references.
// These are fire-and-forget calls with .catch(), so a no-op stub is safe.
async function readFactionStatus(s, { refresh = false } = {}) {
  return { character: s.client?.me?.name ?? s.name, faction: 'unknown', soldier: false,
           observed_at: null, source: null, cached: false, max_health: null,
           note: 'faction read not available in keeper process' };
}
function chatterIfAny(name) { return null; }

// Monster levels, from the catalogue the repo already builds. viLevel is what
// AdvancementCheck compares against your max health, and the display name lives in
// the class's own resource block rather than anywhere on the wire, so the join is
// name -> level and has to be done here.
let _monsterLevels = null, _monsterKarma = null;
function loadMonsterLevels() {
  if (_monsterLevels) return _monsterLevels;
  _monsterLevels = new Map(); _monsterKarma = new Map();
  try {
    const raw = JSON.parse(readFileSync(new URL('./monsters.json', import.meta.url), 'utf8'));
    for (const m of Object.values(raw)) {
      const lvl = Number(m.viLevel);
      const krm = Number(m.viKarma);
      const put = (k) => {
        if (Number.isFinite(lvl)) _monsterLevels.set(k, lvl);
        if (Number.isFinite(krm)) _monsterKarma.set(k, krm);
      };
      if (m.class) put(String(m.class).toLowerCase());
      for (const v of Object.values(m._res || {}))
        if (Array.isArray(v) && typeof v[0] === 'string') put(v[0].toLowerCase());
    }
  } catch { /* catalogue missing — progress still reports the rule, just not levels */ }
  return _monsterLevels;
}
const monsterKarmaByName = (_, name) => {
  if (!_monsterKarma || !name) return null;
  const q = String(name).toLowerCase();
  if (_monsterKarma.has(q)) return _monsterKarma.get(q);
  let best = null, len = -1;
  for (const [k, v] of _monsterKarma)
    if ((k.includes(q) || q.includes(k)) && k.length > len) { best = v; len = k.length; }
  return best;
};

// Names on the wire are the display names ("giant rat"), and a caller may pass a
// partial. Exact first, then the longest containing match so "rat" does not win
// over "giant rat" by accident.
function monsterLevelByName(map, name) {
  if (!name) return null;
  const q = String(name).toLowerCase();
  if (map.has(q)) return map.get(q);
  let best = null, bestLen = -1;
  for (const [k, v] of map)
    if ((k.includes(q) || q.includes(k)) && k.length > bestLen) { best = v; bestLen = k.length; }
  return best;
}

// What arriving somewhere is worth saying. `travel` used to answer a request to
// MOVE with the entire destination room — every object, both map renderings — which
// is the single largest reply the broker produces and almost never what was asked
// for. A move should report that it moved, and what is worth knowing on arrival:
// is anything here hostile, is there loot, who else is standing about. Call `look`
// when the answer is yes.
const arrivalReport = (s) => {
  const v = s.view();
  const has = (o, verb) => Array.isArray(o.can) && o.can.includes(verb);
  return {
    room: v.room,
    you: v.you,
    vitals: v.vitals,
    here: {
      attackable: v.objects.filter(o => has(o, 'attack') && !o.is_player).length,
      players: v.objects.filter(o => o.is_player).length,
      on_the_floor: v.objects.filter(o => has(o, 'get')).length,
      merchants: v.objects.filter(o => has(o, 'buy')).length,
      other: v.objects.filter(o => !has(o, 'attack') && !has(o, 'get') && !has(o, 'buy') && !o.is_player).length,
      scenery: v.scenery?.total ?? 0,
    },
    // NULL IS AN ANSWER AND ZERO IS A LIE. A keeper snapshot carries no tactical exits --
    // `keeperView` sets `exits: []` unconditionally, because they need the live World that
    // lives in the keeper process -- so this line reported `0` for EVERY keeper-backed
    // character, which is every character in a running fleet. West Jasper declares thirty-five
    // ways out. `null` plus a note naming the instruments that CAN answer is the honest shape.
    exits: v.exits_unknown ? null : v.exits.length,
    ...(v.exits_unknown ? { exits_note: v.exits_note ?? 'not measurable from a snapshot' } : {}),
    note: 'arrival summary — call look for the full contents, or look with minimap:true for the picture',
  };
};

// WHICH DOOR LANDS WHERE — THE FIELD THE MAP HAS ALWAYS CARRIED AND NOTHING EVER READ.
//
// "A room's several ways to the same place are alternatives, not different journeys" is
// true right up until the destination is SPLIT, and then they are different journeys with
// the same name. Measured on prod 2026-08-27, room 38 into room 39:
//
//   door (19,2) and (19,1)  ->  arrives (28,8)
//   door (17,2) and (17,1)  ->  arrives (23,8)
//
// Four doors, two landing squares, one per disconnected island of Upstairs Castle Victoria.
// `orderExits` ranks by reachable-then-nearest, so a character wanting the far side takes
// the near door, arrives on the wrong island, and then stands looking at six battered
// skeletons it cannot path to — "the coarse grid found no route beside the target, and the
// fine grid could not reach one either". Six characters produced zero kills for an entire
// night that way, in a room with prey standing in it.
//
// `sameRoomIslandBridgePlan` already asks this question the right way round, filtering
// return doors by whether their LANDING can reach the goal. It could only ask it from
// inside the room, so a character part-way through the bridge — standing in the via room,
// which is exactly where they wedge — fell back to plain travel and picked by distance.
//
// Returns the set of door squares ("col,row", which is a `go` exit's own `stand_on`) whose
// arrival can walk to `target`, or null when the question cannot be answered — no target,
// no geometry, no arrival coordinates. Null means "no opinion", and the caller must then
// leave the ordering exactly as it was: a door set that silently narrowed to nothing would
// strand a character at a boundary it could otherwise have crossed.
function doorsLandingNear(map, fromRoomNum, toRoomNum, target) {
  if (!target || !Number.isFinite(Number(target.col)) || !Number.isFinite(Number(target.row)))
    return null;
  const from = map?.rooms?.[fromRoomNum], to = map?.rooms?.[toRoomNum];
  if (!from || !to?.roo) return null;
  let geo = null;
  try { geo = sharedRoomGeometry(to); } catch { geo = null; }
  if (!geo) return null;
  const onFloor = (p) => {
    if (geo.walkable(p.row, p.col)) return { row: p.row, col: p.col };
    const near = geo.nearestWalkable?.(p.row, p.col);
    return near ? { row: near.row, col: near.col } : null;
  };
  const goal = onFloor({ row: Number(target.row), col: Number(target.col) });
  if (!goal) return null;
  const ok = new Set();
  let asked = 0;
  for (const g of (from.goExits || [])) {
    if (g.locked || Number(g.to) !== Number(toRoomNum)) continue;
    if (g.arriveRow == null || g.arriveCol == null) continue;
    asked++;
    const landing = onFloor({ row: g.arriveRow, col: g.arriveCol });
    if (!landing) continue;
    if (geo.path(landing.row, landing.col, goal.row, goal.col, { fine: true }).found)
      ok.add(`${g.col},${g.row}`);
  }
  // No arrival coordinates anywhere, or every door reaches the goal: either way there is
  // nothing to choose between, and saying so is different from saying "none of them work".
  if (!asked || ok.size === asked) return null;
  return ok.size ? ok : null;
}

// THE DOOR WHOSE LANDING CAN STILL REACH THE NEXT HOP. The same question as
// `doorsLandingNear`, asked one hop further ahead, and the reason a through-route stopped
// stranding characters in Blackstone.
//
// WHY THE BACKTRACK MEMORY WAS NOT ENOUGH. `enteredVia` was added for this same trap, but it
// only fires when the hop goes back to the room we most recently came from — a BACKTRACK.
// The fleet's actual pattern is a through-route: Feast Hall 953 -> Keep 951 -> Courtyard 950
// -> home 39. Entering 951 from 953 and then wanting 950, the next room is not the one we
// came from, so the memory never applied, `orderExits` fell back to reachable-then-nearest,
// the south-east door was nearest, and it lands in a watch tower — a pocket of 950 with no
// floor connection to the main yard. Measured 2026-09-05: 950>39 and 951>39 both sat at
// 0-7% arrival while the character stood in a tower re-planning for ever.
//
// THE QUESTION IS NOT "WHICH DOOR IS NEAREST" BUT "WHICH LANDING CAN CONTINUE". When the
// route is A -> B -> C, a door out of A is only useful if the square it lands on in B can
// walk to a door of B that leads to C. That is exactly `doorsLandingNear` with the onward
// door as the target instead of the caller's final wish.
//
// B may publish several doors to C, so every one is asked and the answers unioned: a landing
// that reaches ANY way onward is a landing that works. Null means no opinion and the caller
// must leave the ordering alone — narrowing to nothing would refuse a boundary a wrong door
// could still have crossed, and a wrong side is recoverable where a refusal is not.
// COST IS THE WHOLE DESIGN HERE, not an afterthought. `doorsLandingNear` is one fine-grid
// `path()` per candidate door, and a path that FAILS explores the entire component — which is
// the common case, because the question is precisely about doors that do not connect. Naively
// this is |A->B| x |B->C| pathfinds: measured 100-400ms on real triples, 97% of them returning
// no opinion at all.
//
// That is not merely slow, it is the documented way this fleet dies. Every keeper shares ONE
// event loop and all geometry is synchronous (m59-broker.mjs:15148) — "while one character is
// planning, the other twenty get no timer service" — and a 1.2s cold path once "took twelve of
// twenty-one characters out of the world in five minutes" (m59-broker.mjs:618). A hot-path
// helper that blocks for 150ms on an ordinary journey is a fleet outage waiting for traffic.
//
// So two guards, in this order, and the cheap one first:
//
//   1. IDENTICAL LANDINGS ANSWER THEMSELVES, FOR FREE. If every A->B door arrives on the same
//      square then either all of them reach the onward door or none do, and `doorsLandingNear`
//      returns null for both. That is 83% of the triples this router can produce, decided by
//      comparing two integers instead of running a pathfind.
//   2. MEMOISE THE REST. Doors, geometry and step masks are fixed for a bake, so the answer
//      for (A,B,C) cannot change while it holds. The lock states ARE mutable — a door that
//      opens has to change the router's mind — so they go in the key rather than being
//      assumed, which costs a string and keeps the cache honest.
//
// MEASURED over all 1,293 triples this router can produce, with masks attached:
//
//   cold (first ask for a triple)   mean 2.81ms, worst 306ms, 25 asks over 40ms
//   warm (every ask after)          1ms TOTAL for all 1,293 — 0.001ms each
//   asks that narrow anything       35 of 1,293
//
// THE RESIDUAL RISK, STATED PLAINLY: the worst first-ask still blocks the shared loop for
// ~300ms, once, on a big room. That is paid once per triple for the life of the process and
// never again, against a failure mode where characters stand in a pocket until another
// player kills them. It is the right trade but it is not free, and if a cold stall is ever
// implicated in a fleet incident, this is the line to come back to.
const _onwardMemo = new Map();

function doorsLandingOnward(map, fromRoomNum, viaRoomNum, ontoRoomNum) {
  if (ontoRoomNum == null) return null;
  const via = map?.rooms?.[viaRoomNum];
  const from = map?.rooms?.[fromRoomNum];
  if (!via || !from) return null;

  const onward = (via.goExits || []).filter(g =>
    !g.locked && Number(g.to) === Number(ontoRoomNum) &&
    Number.isFinite(Number(g.col)) && Number.isFinite(Number(g.row)));
  if (!onward.length) return null;

  const inbound = (from.goExits || []).filter(g =>
    !g.locked && Number(g.to) === Number(viaRoomNum) &&
    g.arriveRow != null && g.arriveCol != null);
  if (inbound.length < 2) return null;   // nothing to choose between

  // GUARD 1 — free. One landing square means one answer for every door.
  const landings = new Set(inbound.map(g => `${g.arriveCol},${g.arriveRow}`));
  if (landings.size < 2) return null;

  // GUARD 2 — memo. Lock state is in the key because it is the one input that moves.
  const locks = `${inbound.length}:${landings.size}:${onward.length}`;
  const key = `${fromRoomNum}>${viaRoomNum}>${ontoRoomNum}|${locks}`;
  if (_onwardMemo.has(key)) return _onwardMemo.get(key);

  const union = new Set();
  let answered = false;
  for (const g of onward) {
    const ok = doorsLandingNear(map, fromRoomNum, viaRoomNum, { col: g.col, row: g.row });
    if (ok === null) continue;          // no opinion about this particular onward door
    answered = true;
    for (const k of ok) union.add(k);
  }
  const answer = answered && union.size ? union : null;
  _onwardMemo.set(key, answer);
  return answer;
}

const orderExits = (candidates) => candidates.slice().sort((a, b) =>
  (a.reachable === false) - (b.reachable === false) ||
  // THE BAKED ANCHOR GOES FIRST, AND DISTANCE MUST NOT OUTRANK IT.
  //
  // leaveViaAny puts the anchor at the head of the list; this used to sort it straight back
  // down again, because the anchor is frequently the FURTHEST crossing square — in Ukgoth the
  // door to Castle Victoria is at 1,27 and the edge scan's squares are at 1,62 and beyond, so
  // the real doorway sorted last and the four-candidate budget never reached it. Unshifting it
  // achieved nothing at all, which is the kind of fix that looks applied and is not.
  //
  // Nearest-first is right among squares that are equally good guesses. An anchor is a better
  // guess: the bake planned a walkable line to it, while a scanned square only has floor on it.
  (b.from_anchor === true) - (a.from_anchor === true) ||
  // A STAGE THE MOVER'S FLOOD REACHED BEATS ONE ONLY THE COARSE GRID DID, as it already
  // does inside `exits()`. Flattened by `spreadEdges` and re-sorted on distance alone, the
  // coarse-only squares came back to the front: in Outskirts of Tos (596) the north ledge
  // r1c20/r1c23 is near by the coarse grid and unreachable by the mover, while r2c42 is the
  // stage a body can actually walk to. Only reorders; nothing is dropped.
  ((a.grid_only === true || a.verified === false) - (b.grid_only === true || b.verified === false)) ||
  // AN EXIT WITH NO SQUARE TO STAND ON GOES LAST. Without a stand_on, leaveVia falls
  // back to scanning the whole boundary line for somewhere walkable — and when that
  // line has no floor it fails outright, which is the "no floor anywhere on the west
  // boundary" dead end. A sibling exit that names an actual square is strictly better,
  // even if it is further away, because it is the one that can be walked to.
  (a.stand_on == null) - (b.stand_on == null) ||
  (a.steps_away ?? Infinity) - (b.steps_away ?? Infinity));


async function readAbilitiesOnce(s, { why = 'read', kinds = 'both' } = {}) {
  if (!s.live) return null;
  await abilities.readLive(s, { kinds });
  return s.recordAbilities({ why });
}

// ---------------------------------------------------------------- Pacer

// WHAT MAY STILL BE SENT WHILE A SPELL IS CHARGING. An ALLOW list, not a deny list, and the
// polarity is the point: kod breaks a trance on EVENT_RUN, EVENT_REST, EVENT_USE,
// EVENT_ATTACK, EVENT_CAST, EVENT_DAMAGE and EVENT_NEWOWNER, and EVENT_USE alone is raised
// by using, eating, reading, buying, selling, banking and half a dozen other things that do
// not look alike from here. A deny list has to name all of them and is wrong the day somebody
// adds a packet kind; this is wrong only for kinds that are genuinely harmless, which fail
// safe by being suppressed for a few seconds.
//
// These five are speech and observation. They send no action the server can treat as the
// caster doing something, so they neither break the trance nor need to wait for it.
//
// `cast` is allowed for one reason only: the cast that OPENED the hold has to reach the
// wire. A second cast arriving mid-trance genuinely does break the first (EVENT_CAST), and
// that is correct behaviour rather than something to suppress — the caller changed its mind.
const CONCENTRATION_SAFE = new Set(['say', 'look', 'describe', 'safety', 'guild', 'cast']);

class Pacer {
  constructor(rate = PACKETS_PER_SECOND) {
    this.minGapMs = 1000 / rate;
    this.q = [];
    this.running = false;
    this.lastSent = 0;
    this.lastByKind = new Map();
    // Packet-rate accounting for the server's 5/s throttle (user.kod:50). production =
    // how many jobs the tick loop SUBMITS per second (the bug: >5/s); sent = how many
    // actually leave the socket per second (what the server counts). If production > sent
    // the queue is backing up; if sent > 5 the server is dropping us as spam. Exposed via
    // the keeper's /pacerstats for ground-truth measurement.
    this.prodTimes = [];   // submission timestamps (rolling)
    this.sentTimes = [];   // send timestamps (rolling)
    this.prodByKind = new Map();  // kind -> rolling submission timestamps
  }

  // Per-kind production rate, for diagnosing WHAT is flooding the queue.
  prodByKindRate() {
    const cutoff = Date.now() - 3000;
    const out = {};
    for (const [kind, times] of this.prodByKind) {
      while (times.length && times[0] < cutoff) times.shift();
      out[kind] = +(times.length / 3).toFixed(2);
    }
    return out;
  }

  // Rolling per-second counts. Keep a 3s window so a just-ended second is still visible.
  _rate(times) {
    const cutoff = Date.now() - 3000;
    while (times.length && times[0] < cutoff) times.shift();
    return times.length / 3;  // avg per second over the window
  }

  // ---------------------------------------------------------------------------
  // CONCENTRATION -- the one door, held shut, for exactly as long as a cast charges
  // ---------------------------------------------------------------------------
  //
  // A spell with `viCast_time` puts the caster in a TRANCE (trance.kod). The mana and the
  // reagents are taken up front and then the caster must do nothing at all until it ends:
  // EVENT_RUN, EVENT_REST, EVENT_USE, EVENT_ATTACK, EVENT_CAST, EVENT_DAMAGE and
  // EVENT_NEWOWNER each break it, half the mana is refunded, the reagents are not, and the
  // spell does nothing. `enchant weapon` charges for THIRTY SECONDS.
  //
  // WHY IT IS HERE AND NOT IN THE REST PATH. It was tried there first, and the trance still
  // broke: a keeper sits down from several places, and the tick loop's own move/turn packets
  // at 10Hz break it too. Every one of those reaches the wire through `submit`, so this is
  // the only place where "hold perfectly still" can be said once and be true. Same argument
  // as the menagerie guard's single `callTool` door.
  //
  // IT DROPS RATHER THAN QUEUES, and only the kinds that actually break concentration. A
  // queued move fires the instant the hold lifts, which is a move decided thirty seconds ago
  // by a tick that has long since been superseded. Dropping is also visible: `heldDropped`
  // counts what was suppressed and by kind, so a hold that misbehaves shows up as a number
  // rather than as a character that mysteriously stopped moving.
  holdForCast(ms, reason = 'casting', { auto = false, spell = null } = {}) {
    // BOUNDED, ALWAYS. A hold that outlives its cast is a deaf character, so it can never be
    // open-ended: the longest trance in the game is 30s and this allows double that.
    const capped = Math.max(0, Math.min(Number(ms) || 0, 60_000));
    this.holdUntil = Date.now() + capped;
    this.holdReason = reason;
    // AN AUTOMATIC HOLD is one the session opened itself because a cast with a trance left the
    // socket (Session.noteCastSent) -- as opposed to one a caller opened and will release. Only an
    // automatic hold is ended by the session's evidence (the trance broke, the cast was refused,
    // we were hit), because only for those is nobody else holding the other end.
    this.holdAuto = auto ? { spell, at: Date.now(), confirmed: false } : null;
    return this.holdUntil;
  }

  releaseCastHold() { this.holdUntil = 0; this.holdReason = null; this.holdAuto = null; }

  // THE SESSION'S EVIDENCE THAT AN AUTOMATIC TRANCE IS OVER (broken, refused, hit, changed room).
  // A caller's own hold is never touched here: the caller releases what it opened.
  endAutoTrance(why) {
    if (!this.holdAuto || !this.holdUntil) return false;
    this.lastTranceEnd = { spell: this.holdAuto.spell, why, at: Date.now() };
    this.releaseCastHold();
    return true;
  }

  // AN EXPLICIT DECISION TO BREAK CONCENTRATION. Nothing in the harness breaks a trance by
  // accident; something that genuinely means to (it would rather run than finish the spell) says
  // so here, and the reason is kept where holdStatus can show it.
  breakTrance(reason = 'explicit') {
    const was = this.holdStatus();
    if (!was.active) return false;
    this.lastTranceEnd = { spell: this.holdAuto?.spell ?? null, why: 'broken: ' + reason, at: Date.now() };
    this.releaseCastHold();
    return true;
  }

  /** Is concentration being held right now, and what has it suppressed? */
  holdStatus() {
    const active = !!this.holdUntil && Date.now() < this.holdUntil;
    return { active, reason: active ? this.holdReason : null,
             ms_left: active ? this.holdUntil - Date.now() : 0,
             auto: active && !!this.holdAuto, spell: active ? this.holdAuto?.spell ?? null : null,
             last_end: this.lastTranceEnd ?? null,
             dropped: Object.fromEntries(this.heldDropped ?? []) };
  }

  static CONCENTRATION_SAFE = CONCENTRATION_SAFE;

  submit(kind, fn, minGapForKind = 0, { walkInTrance = false, breakTrance = false, urgent = false } = {}) {
    const authority = this.authority?.();
    // Concentration first: a packet sent during a casting trance breaks it.
    if (this.holdUntil) {
      if (Date.now() >= this.holdUntil) { this.holdUntil = 0; this.holdReason = null; this.holdAuto = null; }
      // A SECOND CAST WAITS OUT AN AUTOMATIC TRANCE instead of breaking it (EVENT_CAST). The
      // session opened that hold because a spell is charging that nobody asked to abandon; a
      // caller that does want to abandon it says `breakTrance`. A caller's own hold is different:
      // its opening cast must reach the wire, which is why `cast` is concentration-safe at all.
      else if (kind === 'cast' && this.holdAuto && !breakTrance) {
        const until = this.holdUntil;
        return new Promise(resolve => setTimeout(resolve, Math.max(0, until - Date.now()) + 50))
          .then(() => this.submit(kind, fn, minGapForKind, { walkInTrance, breakTrance, urgent }));
      }
      else if (kind === 'cast' && breakTrance) this.breakTrance('a cast that chose to replace it');
      // WALKING DOES NOT BREAK A TRANCE; RUNNING DOES (user.kod:2958). A move whose caller has
      // said it must happen mid-trance goes out, and M59Client.moveTo clamps it to walking speed
      // while a trance is held, so it cannot be a run.
      else if (kind === 'move' && walkInTrance) { /* allowed through, at walking speed */ }
      // A READ IS A QUESTION, NOT AN ACTION: nothing raises a trance event for an inventory or stat
      // request (trance.kod:96 is sent only by the events listed above). A caller's own hold keeps
      // the stricter list it was written with; the automatic hold, which nobody asked for at the
      // call site, must not leave the code after a cast reading a stale pack.
      else if (kind === 'read' && this.holdAuto) { /* a query: allowed through */ }
      else if (!Pacer.CONCENTRATION_SAFE.has(kind)) {
        this.heldDropped = this.heldDropped ?? new Map();
        this.heldDropped.set(kind, (this.heldDropped.get(kind) ?? 0) + 1);
        return Promise.resolve({ held: true, kind, reason: this.holdReason,
                                 ms_left: this.holdUntil - Date.now() });
      }
    }
    this.prodTimes.push(Date.now());
    if (!this.prodByKind.has(kind)) this.prodByKind.set(kind, []);
    this.prodByKind.get(kind).push(Date.now());
    const job = { kind, fn: bindPacketScope(kind, authority?.bind ? authority.bind(fn) : fn), minGapForKind,
                  guard: authority?.guard, priority: authority?.priority ?? 0,
                  resolve: null, reject: null, queuedAt: Date.now(), walkInTrance, breakTrance };
    // PRIORITY: attack packets are time-critical (server cooldown = 1s). They jump
    // the queue ahead of move/turn/read packets so swings don't wait behind a backlog
    // of movement packets. Without this, a busy mover (move+turn every ~270ms) pushes
    // the swing to every 3s instead of every 1s.
    // A CAST RITE'S GEAR PACKETS (`urgent`, m59-castrite.mjs) go the same way: the cast they dress
    // for waits on them, so a robe queued behind a walk's moves is a cast delayed by the walk.
    job.urgent = urgent;
    const isUrgent = kind === 'attack' || kind === 'cast' || urgent;
    if (isUrgent) {
      // Insert after any other urgent packets but before non-urgent ones.
      let i = 0;
      while (i < this.q.length && (this.q[i].kind === 'attack' || this.q[i].kind === 'cast' || this.q[i].urgent)) i++;
      this.q.splice(i, 0, job);
    } else {
      this.q.push(job);
    }
    return new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
      this.wake?.();
      this.pump();
    });
  }

  // What the server sees: jobs that actually leave the socket, per second.
  sentRate() { return this._rate(this.sentTimes); }
  // What the tick loop is asking for: submissions per second. If this is >> sentRate()
  // the queue is backing up; if it is > 5 we are over the server's throttle.
  prodRate() { return this._rate(this.prodTimes); }

  static budget = new Map();
  static startedAt = Date.now();
  static note(kind, phase, ms) {
    const k = `${kind}.${phase}`;
    const b = Pacer.budget.get(k) ?? { ms: 0, n: 0 };
    b.ms += ms; b.n++;
    Pacer.budget.set(k, b);
  }

  get depth() { return this.q.length; }

  async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.q.length) {
        // Drop invalidated packets before they spend a pacing slot. A sleeping
        // low-priority packet must not hold up a newly arrived combat command.
        this.q = this.q.filter(job => {
          try { job.guard?.(); return true; }
          catch (e) { job.reject(e); return false; }
        });
        if (!this.q.length) break;
        this.q.sort((a, b) => b.priority - a.priority);
        const job = this.q[0];
        const now = Date.now();
        const waitGlobal = Math.max(0, this.lastSent + this.minGapMs - now);
        const lastKind = this.lastByKind.get(job.kind) || 0;
        const waitKind = job.kind === 'move' && job.minGapForKind === DOOR_SETTLE_MS
          ? remainingDoorSettle({ lastMovementAt: lastKind, now, settleMs: job.minGapForKind })
          : Math.max(0, lastKind + job.minGapForKind - now);
        const wait = Math.max(waitGlobal, waitKind);
        Pacer.note(job.kind, 'queued', Math.max(0, now - job.queuedAt));
        Pacer.note(job.kind, waitKind >= waitGlobal ? 'paced' : 'throttled', wait);
        if (wait > 0) {
          await new Promise(resolve => {
            const timer = setTimeout(done, wait);
            const pacer = this;
            function done() { clearTimeout(timer); pacer.wake = null; resolve(); }
            this.wake = done;
          });
          continue;
        }
        await new Promise(r => setImmediate(r));
        if (this.q[0] !== job) continue;
        // A cast may have started AFTER this packet entered the queue. Its
        // trance must fence the actual send as well as submit().
        if(this.holdUntil>Date.now()){
          if(job.kind==='cast'&&this.holdAuto&&!job.breakTrance){
            this.q.shift();const delay=Math.max(0,this.holdUntil-Date.now())+50;
            setTimeout(()=>{try{job.guard?.();this.submit(job.kind,()=>{job.guard?.();return job.fn();},job.minGapForKind,{urgent:job.urgent,walkInTrance:job.walkInTrance,breakTrance:job.breakTrance}).then(job.resolve,job.reject);}catch(error){job.reject(error);}},delay);continue;
          }
          if(job.kind==='cast'&&job.breakTrance)this.breakTrance('a queued cast that chose to replace it');
          else if(!(job.kind==='move'&&job.walkInTrance)&&!(job.kind==='read'&&this.holdAuto)&&!Pacer.CONCENTRATION_SAFE.has(job.kind)){
            this.q.shift();this.heldDropped??=new Map();this.heldDropped.set(job.kind,(this.heldDropped.get(job.kind)??0)+1);
            job.resolve({held:true,kind:job.kind,reason:this.holdReason,ms_left:this.holdUntil-Date.now()});continue;
          }
        }
        this.q.shift();
        try { job.guard?.(); } catch (e) { job.reject(e); continue; }
        this.lastSent = Date.now();
        this.lastByKind.set(job.kind, this.lastSent);
        this.sentTimes.push(this.lastSent);
        const t0 = Date.now();
        try { job.resolve(await job.fn()); } catch (e) { job.reject(e); }
        Pacer.note(job.kind, 'send', Date.now() - t0);
        await new Promise(r => setImmediate(r));
      }
    } finally { this.running = false; }
  }
}

// ---------------------------------------------------------------- session
// MOVED FROM m59-broker.mjs WITH THE CLASS THAT USES IT. Session calls this; leaving it
// behind made it a free identifier that loads fine and throws on the branch that runs
// it -- the same shape as joinSessionOnce. m59-collision-test extracts it by name, and
// that extraction failing is what caught it here.
// REFUSALS THAT ARE ABOUT THE CHARACTER RATHER THAN THE MOMENT, so retrying can only
// reproduce them. `player_no_enter` (player.kod) is a GuildHall turning away anyone
// without PFLAG_PKILL_ENABLE. Matched on the server's own words because there is no code
// on the wire: it arrives as ordinary prose, exactly like a merchant's refusal.
// PROVE THE ROUTE ONCE, NOT ONCE PER STEP.
//
// `stringPull` reaches as far along a route as the straight line still ARRIVES with
// `slide:false`, and the bake has used it for exactly this since routes were first baked —
// "doing it HERE rather than at walk time is the point of a bake". Nothing at runtime ever
// called it. Instead `walkTo` rediscovered the same thing per step, tracing up to seven
// fine BSP lines every single move, on the one event loop every session in the broker
// shares. Measured across the twenty rooms of the Tos/Castle Victoria/Barloque circuit,
// the same routes are 97,113 grid squares and 16,810 pivots: 5.8x more moves than needed,
// each one paying for its own proof.
//
// So the plan is pulled ONCE, and the walker is told which squares sit on a leg the pull
// PROVED. On a proved leg every intermediate point is safe to aim at — a prefix of a
// straight line that arrives also arrives — so the coalescer can take the furthest square
// its hop cap allows without asking the geometry anything.
//
// AIMED AT THE STAND POINT, NOT THE CENTRE, because that is what `step` sends. The bake
// pulls between centres, which is the older aim; matching the sender here is the same
// "the second aim has to match the first" rule the coalescer below is built on.
//
// A room with no collision model, a pull that throws, or a route of one step all return
// null, and null means "walk exactly as before".
// MEMOISED, two seconds, per geometry: the walker asks the same (from, steps) on consecutive
// iterations while the body has not moved, and each answer is a string pull with a trace
// per pivot — the keeper's own profiler put it in every stall left once the needle had its
// clock (2026-09-02). The call site is unchanged, so the fixtures that lift walkTo see the
// same free symbols.
const PROVED_MEMO = new WeakMap();
function provedSquares(geo, from, steps) {
  if (!geo?.collisionReady || typeof geo.stringPull !== 'function') return null;
  if (!Array.isArray(steps) || steps.length < 2 || !from) return null;
  const memoKey = `${from.row},${from.col}|${from.x},${from.y}|${steps.length}|${steps.map(s => s.row + ',' + s.col).join('>')}`;
  const now = Date.now();
  let perGeo = PROVED_MEMO.get(geo);
  if (!perGeo) { perGeo = new Map(); PROVED_MEMO.set(geo, perGeo); }
  const hit = perGeo.get(memoKey);
  if (hit && now - hit.at < 2000) return hit.value;
  const value = provedSquaresUncached(geo, from, steps);
  if (perGeo.size > 64) perGeo.clear();
  perGeo.set(memoKey, { at: now, value });
  return value;
}
function provedSquaresUncached(geo, from, steps) {
  const half = KOD_FINENESS >> 1;
  const pointOf = s => geo.standPoint?.(s.row, s.col)
    ?? { x: protocolToClient(s.col * KOD_FINENESS + half),
         y: protocolToClient(s.row * KOD_FINENESS + half) };
  try {
    const line = [from, ...steps];
    // Only the origin carries protocol fine coordinates. Route points use the
    // geometry's client-unit stand points, matching the step mover's targets.
    const points = line.map((st,i) => i===0 && Number.isFinite(from.x) && Number.isFinite(from.y)
      ? {x:protocolToClient(from.x),y:protocolToClient(from.y)} : pointOf(st));
    const pulled = geo.stringPull(points);
    if (!pulled?.points?.length || !pulled.proved) return null;
    // Walk the pulled points back onto the plan, so a square can be asked "is the leg you
    // are on one the pull proved". Matching by POSITION rather than by index, because the
    // pull returns a subsequence and the caller holds the full route.
    const key = pt => Math.round(pt.x) + ',' + Math.round(pt.y);
    const pivotAt = new Map(pulled.points.map((pt, i) => [key(pt), i]));
    const ok = new Set();
    let leg = -1;
    for (const [i,st] of line.entries()) {
      const hit = pivotAt.get(key(points[i]));
      if (hit !== undefined) leg = hit;               // we are standing on a pivot
      // `proved[leg]` is the leg LEAVING pivot `leg`; the final pivot has no leg after it.
      if (leg >= 0 && pulled.proved[leg]) ok.add(st.row + ',' + st.col);
    }
    return { squares: ok, pivots: pulled.points.length, unverified: pulled.unverified };
  } catch { return null; }
}


// ── CONSTANTS THE PORTED SESSION READS ──────────────────────────────────────────
//
// Verbatim from m59-broker.mjs, comments and all, because these are tuning decisions with
// reasoning attached and a re-derived number is a different decision wearing the same
// name. They were in the broker's module scope, so moving the class left them FREE --
// and a free CONSTANT is worse than a free function: my first scan looked for identifiers
// that were CALLED and missed every one of these, so the port loaded, passed every
// offline suite, and threw `LEAVE_VIA_CLEARANCE is not defined` the moment a live
// character tried to walk out of a room.
const BARRED_ON_ENTRY = /guardian angel holds you back/i;

// AND HOW LONG TO GO ON LOOKING AFTER THAT WAIT EXPIRES. Cheap insurance against a
// crossing that lands a moment late: the alternative to waiting three more seconds is
// walking the whole room again to try another square. See the confirmation poll in
// leaveVia's edge branch.
const EDGE_CONFIRM_MS = Number(process.env.M59_EDGE_CONFIRM_MS || 3000);

const EDGE_NUDGE_MAX_STEPS = Number(process.env.M59_EDGE_NUDGE_MAX_STEPS || 6);

const EDGE_NUDGE_WITHIN = Number(process.env.M59_EDGE_NUDGE_WITHIN || 16);
// HOW FAR SHORT OF THE OPENING A CHARACTER STILL WALKS IN RATHER THAN FEELING FOR IT.
// One square: the case the operator watched is a body standing beside a two-wide spur
// fanning nine headings for the doorway and sliding off the cliff instead. Two would start
// covering ground the ordinary approach walk should have covered.
const EDGE_STEP_IN_WITHIN = Number(process.env.M59_EDGE_STEP_IN_WITHIN || 1);

// HOW MANY WAYPOINTS MAY PASS WITH THE BODY NO FURTHER ALONG THE LINE before the follower
// stops asking for the next square and jumps. Small, because each one is a second or two
// spent standing in whatever room this is, and the Cragged Mountains is not a room to spend
// seconds in. The jump is short for the same reason a skip is: the line ahead is still the
// line, and `walkFine` covers a gap of a few squares perfectly well.
// HOW MUCH CLEAR GROUND TO PUT BETWEEN THE BODY AND A BOUNDARY AFTER ARRIVING.
//
// ONE IS NOT ENOUGH, and the map says why. Entering the Western border of the Twisted Wood
// from the Main gate to the city of Tos lands the character at row 8, column 66 — and that
// room is 55 rows by 67 columns, so the east boundary is one square away. That boundary
// carries TWO exits, split on the crossing row:
//
//     east -> 586  Main gate to the city of Tos   when row < 19
//     east -> 597  The Twisted Wood               when row > 20
//
// Row 8 is inside the first band. So the body arrives one slide from the door it just came
// through, and the tracer shows exactly that: `586->587` followed immediately by `587->586`.
// Stepping merely OFF the boundary does not help when the arrival square is already off it.
//
// Two squares costs one extra step and removes the whole class: a slide has to go wrong
// twice in the same direction before it crosses anything.
const INLAND_MARGIN_SQUARES = Number(process.env.M59_INLAND_MARGIN || 2);

const LEAVE_VIA_CLEARANCE = Number(process.env.M59_LEAVE_VIA_CLEARANCE ?? 0);

// How many packets a planned square may cost before the walk is called runaway. One would
// be right if the mover landed where the router aims it; it does not, and the argument and
// the measurement are at the `budget` line in walkTo.
const OFF_PLAN_STEP_BUDGET = Number(process.env.M59_STEP_BUDGET_FACTOR || 3);

// AND HOW FAR ONE MOVE MAY REACH ALONG A LEG THE STRING PULL ALREADY PROVED.
//
// Eight is the right cap for ground nobody has traced: a long move that fails costs its
// whole length. It is the WRONG cap for a leg the pull proved arrives, and chopping one is
// how the fleet lost the Cragged Mountains. The baked crossing of room 598 — its north
// doorway to its south — is 64 squares and SEVEN proved legs, of 20, 3, 9, 1, 1, 7 and 23
// squares. At a cap of eight the walker cannot take the 20 or the 23 in one move; it stops
// at an intermediate square CENTRE that nothing ever proved, aims at it, slides, and starts
// the bounce the rest of this file is about. The proof is "the straight line from here to
// there arrives"; a prefix of it aimed at a different point is not that proof.
//
// THIRTEEN, AND THE NUMBER IS THE SERVER'S. user.kod:3049 logs a possible speedhacker when
// a move covers `iSquaredDistance >= 200` with fewer than three seconds since the last
// update — 200 is 14.1 squares, so 13 (169) keeps a square of margin. `step` also paces a
// hop by its OWN duration as well as the one it owes, so a long move is never sent hard on
// the heels of a short one; without that the distance check is the only thing standing
// between a proved leg and a cheat log.
const PROVED_HOP_MAX_SQUARES = Number(process.env.M59_PROVED_HOP_MAX || 13);
// HOW CLOSE A BODY MAY COME TO ANOTHER BODY, IN KOD FINE UNITS — AND IT IS THE SERVER'S OWN
// NUMBER, NOT A DERIVATION FROM THE PLAYER'S WIDTH.
//
// `MIN_NOMOVEON` is `CLIENT_FINENESS / 4` = 256 client units (move.c:62), which is 16 kod.
// `_resolveObjectMicrostep` is the rule it feeds: an obstacle is ONE exclusion zone of that
// radius around its centre, and a move is refused only when it ends inside it AND closer than
// it started.
//
// I first set this to 32, reasoning "PLAYER_RADIUS is 15.5 kod, so two bodies need 31 apart".
// That is the wrong model and it was double the truth — the server does not add two radii, it
// tests one. The cost was not theoretical: the live walker sat at "clear by 16", which is
// EXACTLY the real limit, while this constant told it that was a collision. It spent ninety
// seconds refusing positions the server would have accepted, and the operator — who had
// walked the same corridor by hand — said so.
//
// WALL clearance really is `PLAYER_RADIUS`, and that is a different question asked by
// `_resolveClientMicrostep`. Two numbers, two rules; conflating them is what made a passable
// corridor read as impassable.
//
// No safety margin on purpose. With a body dead centre in a one-square corridor the passable
// band is y 1871.5..1872 — half a unit wide — and any margin at all closes it. Aiming exactly
// at the limit and letting the mover's own collision resolve the rest is what a person does.
// Keep-right lanes in corridors (see keepRightAim in m59-roo.mjs). On by default for every
// fleet; M59_KEEP_RIGHT=0 is the only way off, because a rule of the road only works when
// every keeper follows it.
const KEEP_RIGHT_OFF = process.env.M59_KEEP_RIGHT === '0';
const BODY_CLEARANCE_KOD =
  Number(process.env.M59_BODY_CLEARANCE ?? (MIN_NOMOVEON * KOD_FINENESS / CLIENT_FINENESS));
// HOW FINELY A LEG IS RESOLVED AGAINST BODIES, and how near counts as arriving. Both are
// modelling choices about the client's frame rate rather than facts on the wire, which is why
// they are named and overridable.
// FOUR, NOT EIGHT, AND THE NEGATIVE CASE IS WHAT SETTLED IT. The slide clamps a coordinate to
// the obstacle's centre plus or minus MIN_NOMOVEON, and WHICH SIDE depends on where the attempt
// landed: an attempt that overshoots past the body is clamped to the far side, which is a jump
// THROUGH it. A real client cannot do that because it resolves a few units at a time — about
// 5 kod a frame at a run — but a coarse simulation can, and at a stride of 8 three bodies
// abreast in one square became passable. They are not. Four is under the frame step and a
// divisor of the lattice.
// HOW LONG A HIT KEEPS THE WALKER ON SHORT LEGS. Long enough to cover the gap between
// blows from anything that is actually fighting us — the fleet's own hit book shows a
// character under attack taking one every one to two seconds — and short enough that a
// journey through a quiet room goes straight back to full-length legs. See walkPivots.
const SHELTER_HIT_WINDOW_MS = 4000;

const BODY_WALK_STRIDE = Number(process.env.M59_BODY_WALK_STRIDE || 4);
const BODY_WALK_ARRIVE = Number(process.env.M59_BODY_WALK_ARRIVE || 8);

/**
 * HOW CLOSE A STRAIGHT LINE COMES TO A POINT. Ordinary segment/point distance, clamped to
 * the segment so a body BEYOND the far end is not treated as being on the way to it.
 */
export function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * DOES THIS LINE GET PAST EVERYTHING STANDING NEAR IT.
 *
 * The half that was missing, and the reason the first threading attempt failed live. A
 * body-clear DESTINATION is not a body-clear MOVE: `traceFineMoveClient` validates against
 * walls, and the mover's own note says so outright — "a body in the way is the one collision
 * that is not in the .roo". So the aim was chosen on the far side of a spider and the line to
 * it still went straight through the spider, the step was refused, the square was marked
 * occupied, and the walker went round. Watched live on 2026-08-27: it touched the contested
 * square twice at clearances of 21 and 18 against a required 32, then wandered for two
 * minutes.
 *
 * Same clearance as the destination test, because it is the same question asked along the
 * whole segment rather than only at its end.
 */
export function lineClearsBodies(ax, ay, bx, by, bodies, clearance = BODY_CLEARANCE_KOD) {
  if (!bodies?.length) return true;
  for (const b of bodies) {
    // NEVER ASK FOR MORE ROOM THAN WE ALREADY HAVE.
    //
    // A segment's distance to a point is bounded by the distance at its START, so a flat
    // `>= clearance` test refuses EVERY move once the body is already inside the clearance —
    // including the move that walks away from it. The test poisons itself, and the walker
    // stops dead.
    //
    // Watched live on 2026-08-27: the walker settled 16 units from a body in the row-29
    // corridor and never moved again, while the offline fixture — which fed each step an
    // idealised start — happily produced aims 50 clear. That gap between the suite and the
    // server was this line.
    //
    // So the bar is "do not get CLOSER than you already are", capped at the clearance we
    // actually want. Far away it is the full body width; already squeezed, it is whatever
    // room we have, which is what lets a body finish a squeeze it is halfway through and what
    // lets one that has been shoved against a spider get out again.
    const already = Math.hypot(b.x - ax, b.y - ay);
    if (distanceToSegment(b.x, b.y, ax, ay, bx, by) < Math.min(clearance, already)) return false;
  }
  return true;
}

/**
 * ONE ATTEMPTED MOVE AGAINST THE BODIES, TRANSCRIBED FROM THE CLIENT RATHER THAN MODELLED.
 *
 * `clientd3d/move.c:666-697`, the `OF_MOVEON_NO` arm of the object loop, in kod units. Every
 * line of it matters and three of them are things this repository previously got wrong:
 *
 *   1. THE TEST IS ON THE MOVE'S ENDPOINT, NOT ON THE PATH IT TAKES. `dx = abs(r->motion.x -
 *      *new_x)` — the destination. Walls are swept (`FindIntersection`); bodies are not. So a
 *      line that passes near somebody and lands clear is not a collision, and every "the LINE
 *      has to clear too" rule written here was an invention.
 *
 *   2. "Allowed to move away from object" — `if (new_distance > old_distance) break;`. You may
 *      END INSIDE the zone as long as you are farther out than you were. This is what lets a
 *      body that has been shoved against somebody get out again.
 *
 *   3. WHEN IT DOES BLOCK, IT SLIDES. It does not refuse: it clamps one coordinate to the
 *      obstacle's centre plus or minus MIN_NOMOVEON, re-checks the walls, and returns
 *      MOVE_CHANGED. You move — just not where you asked. X is clamped in preference to Y,
 *      which is not symmetric and is exactly what the code says.
 *
 * The consequence is the whole reason this exists. Two bodies 25.3 apart cannot both be cleared
 * by 16, so a clearance model says the gap is shut — and the operator walked between them with
 * the stock client and recorded it. Under these rules that run is twelve consecutive slides,
 * each one legal, grinding between the pair. A rule that cannot express "grind through" cannot
 * predict what the game does.
 *
 * Returns the position the client would end at, and how it got there. The caller owns the wall
 * test, because it owns the geometry.
 */
export function resolveBodyMove(px, py, tx, ty, bodies, clearance = BODY_CLEARANCE_KOD) {
  let nx = tx, ny = ty;
  if (!bodies?.length) return { x: nx, y: ny, slid: false };
  for (const b of bodies) {
    let dx = Math.abs(b.x - nx), dy = Math.abs(b.y - ny);
    // Not in the zone at all. The square pre-check and the circle are both in the original;
    // the circle is inside the square, so the effective shape is a disc of radius MIN_NOMOVEON.
    if (dx > clearance || dy > clearance || dx * dx + dy * dy > clearance * clearance) continue;
    const newD = dx * dx + dy * dy;
    const odx = Math.abs(b.x - px), ody = Math.abs(b.y - py);
    if (newD > odx * odx + ody * ody) break;             // "Allowed to move away from object"
    // The slide. X first, exactly as written — `if (dx < MIN_NOMOVEON) ... else if (dy < ...)`.
    if (dx < clearance) nx = b.x > nx ? b.x - clearance : b.x + clearance;
    else if (dy < clearance) ny = b.y > ny ? b.y - clearance : b.y + clearance;
    return { x: nx, y: ny, slid: true, on: b };          // move.c returns on the first blocker
  }
  return { x: nx, y: ny, slid: false };
}

/**
 * CAN A BODY ACTUALLY WALK THIS LEG, THE WAY THE CLIENT WOULD WALK IT?
 *
 * The client resolves a move per frame, so a leg is a sequence of short attempts, each one
 * subject to `resolveBodyMove` and each one wall-checked. Sliding is not failing — it is how
 * the game gets people past each other — so this asks the only question that matters at the
 * end: did we arrive.
 *
 * `stride` is the granularity, and it is a modelling choice rather than a fact: too coarse and
 * a body steps over an obstacle it would have ground against, too fine and every leg costs
 * dozens of wall traces. Eight kod is about what a running character covers in a frame.
 *
 * NOT A REPLACEMENT FOR THE WALL TRACE. `wallOk` is passed in and asked on every sub-move,
 * because a slide moves the endpoint sideways and the .roo has to be re-asked about the line
 * that actually results.
 */
export function bodyWalkArrives(ax, ay, bx, by, bodies, {
  clearance = BODY_CLEARANCE_KOD,
  stride = BODY_WALK_STRIDE,
  wallOk = null,
  arriveWithin = BODY_WALK_ARRIVE,
} = {}) {
  const total = Math.hypot(bx - ax, by - ay);
  if (!(total > 0)) return true;
  if (!bodies?.length) return wallOk ? wallOk(ax, ay, bx, by) : true;
  // EACH ATTEMPT IS AIMED FROM WHERE WE ACTUALLY ARE, NOT SAMPLED OFF THE ORIGINAL LINE, and
  // that distinction is not cosmetic. The client computes `new_x` as the player's position plus
  // this frame's velocity; a simulation that walks a fixed parameterisation keeps offering
  // targets further along even after a slide has pushed it back, and the slide's choice of side
  // depends on which side of the obstacle the TARGET fell. Sampled off the line, a body pinned
  // at x 2896 was eventually offered x 2913 — past the obstacle's centre at 2912 — and the clamp
  // duly put it on the far side at 2928. It teleported through three bodies abreast, which is
  // the one configuration this must never allow.
  let px = ax, py = ay, stalled = 0;
  const budget = Math.ceil(total / stride) * 3 + 8;
  for (let i = 0; i < budget; i++) {
    const rem = Math.hypot(bx - px, by - py);
    if (rem <= arriveWithin) return true;
    const t = Math.min(1, stride / rem);
    const r = resolveBodyMove(px, py, px + (bx - px) * t, py + (by - py) * t, bodies, clearance);
    const moved = Math.hypot(r.x - px, r.y - py);
    // A slide that leaves us where we were is the bodies actually holding. Three attempts with
    // nothing to show is a grind that is not grinding, and continuing costs traces for nothing.
    if ((wallOk && !wallOk(px, py, r.x, r.y)) || moved < 0.5) {
      if (++stalled > 2) return false;
      continue;
    }
    stalled = 0; px = r.x; py = r.y;
  }
  return Math.hypot(px - bx, py - by) <= arriveWithin;
}

// Fine-positioning at a boundary opening before the outward step that actually crosses.
// Both are deliberately small: this is a nudge onto the opening, and the crossing does
// not depend on hitting it exactly. See leaveVia's edge branch.
// HOW HARD `leaveVia` PREFERS OPEN GROUND ON THE WAY TO A BOUNDARY — AND IT IS ZERO NOW.
//
// The argument for 0.6 was good and the measurement behind it was of the wrong thing. It
// counted PLAN-TIME blocked neighbours per step (1.35 -> 0.72 in room 587) on the reasoning
// that threading a walker along a wall is where a slid step starts the bounce. Measured
// instead on whether the walker ARRIVES — `m59-walksim.mjs --cycle --clearance 0,0.6`, the
// same starts, the same twelve walks a room to each room's own baked exit anchors:
//
//     clearance 0     218/252   86.5%   36.2 steps per arrival
//     clearance 0.6   211/252   83.7%   37.9
//
// No room is better with it on. Two are much worse, and one of them is the room that was
// blocking the whole itinerary: THE CRAGGED MOUNTAINS GOES 7/12 TO 2/12. Traced on the one
// walk a live character kept failing — 598, 30,24 to the Ukgoth doorway at 64,19 — it is
// 93 steps and arrives flat, and 118 steps and runs out of budget at clearance 0.6, with
// the off-plan landings going 14 to 26.
//
// That is the whole of "598 -> 599: every square for that exit refused (4 tried)", which
// the transit ledger recorded 49 times in a row: `leaveVia` walks to the boundary with this
// preference on, the walk never gets there, and the exit is blamed for it.
//
// Left as a named constant rather than deleted because the mechanism is real — a wall-hug
// IS where a slide starts — and somebody may yet find the right weight. The number to beat
// is 218/252, and `m59-walksim.mjs` is how to beat it.
// HOW CLOSE TO A DOOR MAKES A RAIL POINTLESS. A rail crosses a ROOM; inside this radius the
// ordinary walk is a short approach over ground the coarse grid expresses, and getting onto a
// line that starts somewhere else is strictly worse — sometimes catastrophically, when the
// line's start is itself a doorway to somewhere we do not want to go.
const RAIL_SKIP_WITHIN_SQUARES = Number(process.env.M59_RAIL_SKIP_WITHIN || 8);

// WHEN A CROSSING HAS GONE ON LONG ENOUGH THAT "YOU COULD WALK IT" STOPS BEING AN ANSWER.
//
// The operator's rule, 2026-09-03: past two minutes in a room, oscillating, offer blink
// whatever the reachability predicate thinks. Two minutes is his number and it is a long
// way above the honest crossings — 578 measured 20-22s over seven consecutive trials, and
// the rooms this repository complains about most are 88-208s at their worst. So this fires
// on a genuine outlier rather than on a slow room.
const CROSSING_STALL_MS = Number(process.env.M59_CROSSING_STALL_MS || 120_000);
// The footprint window, and how few distinct squares in it count as going round in circles.
// Twenty-four moves is long enough that an honest walk through a corridor cannot be mistaken
// for a loop, and six squares is wide enough to catch a shuffle that wanders a little.
const CROSSING_WINDOW = Number(process.env.M59_CROSSING_WINDOW || 24);
const CROSSING_DISTINCT = Number(process.env.M59_CROSSING_DISTINCT || 6);
// Do not ask the strategies about the same loop every tick; one ask per this many ms.
const CROSSING_ASK_EVERY_MS = Number(process.env.M59_CROSSING_ASK_EVERY_MS || 20_000);
// AND HOW LONG ON ONE SQUARE COUNTS AS COVERING NO GROUND. Sixty seconds: a body that has
// not changed square in a minute, inside a crossing already past its two-minute clock, is
// not walking anywhere. Deliberately far longer than any ordinary pause at a door.
const CROSSING_PINNED_MS = Number(process.env.M59_CROSSING_PINNED_MS || 60_000);
// HOW LONG TO SPEND BREAKING CONTACT BEFORE CASTING WITHOUT A WALL. The operator's number,
// 2026-09-03: five seconds. Long enough to back off a few proven crumbs and short enough
// that it cannot become a second way of standing still — which is the condition it is being
// asked to end. It bounds an attempt, never the cast: the cast follows either way.
const BLINK_EVADE_MS = Number(process.env.M59_BLINK_EVADE_MS || 5_000);

// THERE WAS A SECOND GUTTER THRESHOLD HERE AND IT WAS WRONG. Written down in case anybody
// reaches for it again: `RAIL_GUTTER_MIN_DOOR`, which declined a gutter rail whenever the
// door was already within 25 steps, on the argument that a gutter line is the long way
// round and cannot pay for itself over a short walk. The argument sounds right and the
// number came off a map the fleet does not walk — an unmasked `neighbors()` reading, which
// is the server's coarse grid (see the gutter head that used to be declared for 578).
//
// What kills it is Ukgoth. `67,15 -> 71,2` is the operator's terminal rail out of the lower
// basin, the one written after seven of thirteen deaths in one thirty-minute run happened
// down there, and on the masked graph that door is FIFTEEN steps away. The threshold would
// have declined the basin's only declared way out — re-breaking, quietly, the exact case
// that `railAcross` reading `r.gutters` was added to fix.
//
// A gutter head is not a hint that the walk is long. It is a hand-placed claim that the
// ordinary walk does not work from there, and distance is not what decides that.

const RAIL_STALL_JUMP = Number(process.env.M59_RAIL_STALL_JUMP || 3);

const RAIL_STALL_WAYPOINTS = Number(process.env.M59_RAIL_STALL_WAYPOINTS || 3);

// HOW MANY STEPS A WALK MAY TAKE WITHOUT EVER GETTING CLOSER. Generous enough to go round a
// building — the Streets of Tos crossing is 24 squares and its worst legitimate detour is a
// handful — and far short of the sixty-odd squares of oscillation that prompted it.
const WALK_STALL_STEPS = Number(process.env.M59_WALK_STALL_STEPS || 24);

const HOST = process.env.M59_HOST || '127.0.0.1';

const PORT = Number(process.env.M59_PORT || 5959);

// TWO BROKER-OWNED HOOKS, STUBBED RATHER THAN MOVED.
//
// `drainExitGaps` walks the broker's `sessions` registry and `saveFleetState` writes the
// broker's `fleetState` -- neither is Session's to own, and dragging them here would pull
// the broker's global state into a module the keeper processes load on their own. So they
// are declared inert here and the broker overrides them, exactly as noteGeometryDrift
// above already does. A keeper process therefore drains nothing and saves nothing, which
// is correct: it has no registry and no roster.
// FOUR broker-owned things now, not two. `factionStatuses` is the broker's status cache
// and `fleetState` is its roster Map -- a keeper process has neither, and creating our own
// would be two homes for one quantity, which is the shape this repository keeps paying
// for. So the broker's instances are shared through globalThis when there is a broker, and
// the defaults are inert: a keeper process reads no faction status and finds no roster
// entry, which is the truth rather than a guess.
if (!globalThis.factionStatuses)
  globalThis.factionStatuses = { read: () => null, observe: () => null,
                                 reconcileInventory: () => null };
if (!globalThis.fleetState) globalThis.fleetState = new Map();
const factionStatuses = globalThis.factionStatuses;
const fleetState = globalThis.fleetState;
if (typeof globalThis.drainExitGaps !== 'function') globalThis.drainExitGaps = () => {};
if (typeof globalThis.saveFleetState !== 'function') globalThis.saveFleetState = () => {};
const drainExitGaps = (...a) => globalThis.drainExitGaps(...a);
const saveFleetState = (...a) => globalThis.saveFleetState(...a);

// PURE GEOMETRY, MOVED WITH THE CLASS THAT USES IT. leaveVia calls this; left in the
// broker it was a free identifier that threw only on the branch that reached it.
function atEdgeOpening(position, opening, direction) {
  if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)
      || !Number.isFinite(opening?.x) || !Number.isFinite(opening?.y)) return false;
  const name = String(direction ?? '').toLowerCase();
  const fixedAxisMatches = name === 'north' || name === 'south'
    ? Number.isInteger(position.row) && position.row === Math.floor(opening.y / KOD_FINENESS)
    : name === 'west' || name === 'east'
      ? Number.isInteger(position.col) && position.col === Math.floor(opening.x / KOD_FINENESS)
      : false;
  return fixedAxisMatches
    && Math.abs(position.x - opening.x) <= KOD_FINENESS
    && Math.abs(position.y - opening.y) <= KOD_FINENESS;
}


const lootName = value => String(value ?? '').toLowerCase().trim();

/**
 * Is `name` on the loot-ignore list for a character wearing `worn` (names)? Pure. Exact names,
 * case-insensitive, never substrings. A rule with `unless_unworn: 'shield' | 'armor'` lets a
 * character with nothing of that kind on pick one up: that is how an unarmoured farmer gets armour. A rule with
 * `max_held: N` is a CAP rather than a refusal: ignored only once `held` (what the character already carries of
 * that name) reaches N.
 */
export function lootIgnored(name, rules = [], worn = [], held = 0) {
  const n = lootName(name);
  const r = (rules ?? []).find(x => lootName(x?.name ?? x) === n);
  if (!r) return false;
  // `max_held: N`: taken until the character holds N (whole items, stacks summed), left after that. Operator, 2026-10-26:
  // "nobody needs more than 1x relic of Qor or 4x meat pies if they're not being sold" -- the 16th relic is pack space.
  if (Number.isFinite(Number(r.max_held))) return Number(held) >= Number(r.max_held);
  if (!r.unless_unworn) return true;
  const w = (worn ?? []).map(x => String(x).toLowerCase());
  const wears = r.unless_unworn === 'shield' ? w.some(x => /shield/.test(x)) : w.some(x => /armor|armour|mail|plate/.test(x));
  return wears;
}

/**
 * The Ko'catan gate as a loot cap. Pure. `cap` is { classify(name) -> guard category | null, limits }. Counts what the
 * pack already holds (worn pieces are in the inventory too) and keeps a floor item only while its category is under its
 * limit; 'forbidden' is never kept and weapons are left to the field weapon cap. -> { keep, skipped: [names] }
 */
export function gateCapFilter(cands = [], inventory = [], nameOf = o => o?.name ?? '', cap = null) {
  if (!cap) return { keep: cands, skipped: [] };
  const { classify, limits } = cap, held = {}, skipped = [];
  for (const o of inventory) { const cat = classify(nameOf(o)); if (cat) held[cat] = (held[cat] ?? 0) + 1; }
  const keep = cands.filter(o => {
    const name = nameOf(o), cat = classify(name);
    if (cat === 'forbidden' || (cat && cat !== 'weapon' && Number.isFinite(limits[cat]) && (held[cat] ?? 0) >= limits[cat])) {
      skipped.push(name); return false;
    }
    if (cat) held[cat] = (held[cat] ?? 0) + 1;
    return true;
  });
  return { keep, skipped };
}

// ===================== THE SWING CLOCK'S THREE QUESTIONS (m59-fight-cadence.mjs) =====================
//
// Module functions that take the session, NOT methods on it. `Session.attackRounds` is called on session doubles
// (`Session.prototype.attackRounds.call(double, ...)`: m59-combat-safety-test, m59-healing-wands-test), and a
// double has the fields these read -- `client`, `pacer`, `faceToward`, `lastSwing` -- but not the prototype.

// HAS THE SERVER SPOKEN SINCE OUR LAST SWING LEFT? The stream is ordered and health is pushed on every change
// (player.kod:5823 NewHealth -> user.kod:6631 DrawHealth), so ANYTHING received after the swing means the
// health in memory is no older than that swing. `lastGameMsgAt` is stamped by the client on every game message
// it parses; the exchange's own wait marks the swing answered when it hands back an event.
function swingAnswered(session, c) {
  const last = session.lastSwing;
  if (!last || last.client !== c || last.answered) return true;
  if ((c.lastGameMsgAt ?? 0) > last.at) { last.answered = true; return true; }
  return false;
}

// ASK FOR HEALTH OUTRIGHT, because nothing has arrived since the last swing left. One paced read and a bounded
// wait for anything the server says after that swing: the stat reply, or the swing's own late sentence. False
// means it answered neither, and the caller must not swing on the number it holds.
async function askVitals(session, c) {
  const last = session.lastSwing?.client === c ? session.lastSwing : null;
  const asked = await session.pacer.submit('read', () => { if (session.client !== c) return false; c.stats(1); return true; });
  if (asked === true) {
    const got = await c.waitFor({ since: last?.seq ?? c.evSeq, kinds: ['stat', 'message', 'vanished'],
                                  timeoutMs: VITALS_POLL_MS });
    if (last && got?.events?.length) last.answered = true;
  }
  return swingAnswered(session, c);
}

// TURN BEFORE A SWING ONLY WHEN THE SERVER COULD REFUSE THE BLOW FOR IT (swingFacing, m59-fight-cadence.mjs).
// True when a turn was sent. `swingViewRefused` is the client the server last refused for view: what we believe
// about our own facing is then wrong (a turn it dropped, or it turned us), so the next swing turns regardless.
async function faceForSwing(session, c, target) {
  const verdict = swingFacing({ me: c.self, target, force: session.swingViewRefused === c });
  if (!verdict.turn) return false;
  if (session.swingViewRefused === c) session.swingViewRefused = null;
  await session.faceToward(target);
  return !!c.self;
}

// The server's own line and nobody's chat: a speaker's name stands before what a player says.
const safetyLine = text => { const m = /^(?:~.|[\s#])*your safety is now\s+(?:~.)*\s*(on|off)\b/i.exec(String(text ?? '')); return m ? m[1].toLowerCase() === 'on' : null; };
class Session {
  constructor(name, { communicationStateFile = null, neverAttackOrdered = null } = {}) {
    this.name = name;
    this.neverAttackOrdered = neverAttackOrdered;
    this.fleetStateFile = communicationStateFile;
    this.lootPolicyStore = communicationStateFile ? new LootPolicyStore(communicationStateFile) : null;
    this.communications = communicationStateFile ? new CommunicationsArchive({ stateFile: communicationStateFile, agent: name }) : null;
    this.pacer = new Pacer();
    this.combatEpoch = 0;
    this.combat = new CombatMode(this, { keeper: () => autopilotIfAny(this.name) });
    this.pacer.authority = () => bodyAuthority(this);
    this.client = null;
    this.world = null;
    // Fleet resume and an HTTP caller can request the same slot during broker
    // boot. They must share one login attempt instead of racing two sockets for
    // the same character.
    this.joining = null;
    this.cursor = 0;                    // last event seq this agent has been told about
    this.fine = false;                  // fine-movement mode — see walkFine
    this.recorder = new Recorder(name); // flight recorder; never surfaced in replies
    this.job = null;                    // one background action — see startJob
    // Every movement operation captures this generation when it starts. Bumping it
    // invalidates walks already in progress without poisoning later, independent
    // orders. This is deliberately session-local: one character has one body.
    this.movementGeneration = 0;
    // A FIGHT IS ITS OWN GENERATION, AND NOT MOVEMENT'S. Deliberately separate: almost
    // every `cancelMovement` caller in the keeper is the watchdog or a travel guard
    // saying "stop WALKING" — breaking a wedge, pulling out of a blind walk. If a fight
    // shared that counter, the watchdog breaking a movement wedge would also cancel the
    // trade-in-place swing, which is the one rung that exists precisely for a body that
    // cannot move. The cancelled-token set IS shared, so a commander that cancels by
    // token stops both, which is what "stop what you are doing" means from outside.
    this.fightGeneration = 0;
    this.cancelledMovementTokens = new Set();
    // BP_PLAYER/BP_MOVE do not carry the body's visual z. Keep a short-lived,
    // conservative range after changing floor height so a rapid follow-up packet
    // cannot assume an instantaneous climb/fall and slip through a low arch or up
    // the next step. Re-entering a room or the settle deadline resets it naturally.
    this.collisionVertical = null;
    // HOW GOOD THIS CHARACTER IS, kept across logins and across restarts of this
    // process. Loaded lazily by character name, because the agent name is which slot
    // of the fleet is driving and gets reassigned — the character is the thing that
    // has the skills. See m59-abilities.mjs.
    this.book = null;
    this.bookSaveTimer = null;
    // WHERE THIS CHARACTER GETS HURT, off the event stream rather than off the keeper.
    //
    // Health is PUSHED — one BP_STAT per change — so this records at full resolution
    // through the windows where nothing else is looking: mid-travel, mid-errand, and
    // while the keeper is inert with something else driving. Those windows are where the
    // fleet has been dying and are exactly what the post-mortem cannot see. See
    // m59-hits.mjs.
    this.hits = null;                   // the book, loaded lazily by character name
    this.lastHealth = null;             // to tell a hit from a heal
    this.damagedAt = 0;                 // when the last of those was a DROP — see noteHealth
    this.lastCombatLine = null;         // { at, who } — best-effort attribution
    this.hitsSaveTimer = null;
    // HOW LONG EACH MAP TAKES TO CROSS. The other half of the same question and the more
    // actionable one: damage on the road is normal and not a fault, but two minutes inside
    // one room is a slow crossing, and slow is something we control. See m59-transits.mjs.
    this.transits = null;
    this.transitSaveTimer = null;
    // A PvP target is never inferred from a name or a broadcast. The opt-in faction
    // game surface records only a freshly inspected player profile in this room and
    // expires it quickly; engage() rechecks the profile once more before attacking.
    this.factionGameTargets = new Map();
  }

  // The hit record for whoever this session is currently playing. Keyed by CHARACTER and
  // not by agent, for the same reason the ability book is: the agent name is which slot of
  // the fleet is driving and gets reassigned.
  hitBook() {
    const who = this.client?.me?.name ?? null;
    if (!who) return null;
    if (!this.hits || this.hits.character !== who) this.hits = hitbook.loadBook(who);
    return this.hits;
  }

  // The transit record for whoever this session is currently playing. Keyed by CHARACTER
  // for the same reason the others are — the agent name is a fleet slot and gets reused.
  transitBook() {
    const who = this.client?.me?.name ?? null;
    if (!who) return null;
    if (!this.transits || this.transits.character !== who) this.transits = transits.loadBook(who);
    return this.transits;
  }

  // ONE MAP, CROSSED ONCE. Called from travel()'s hop loop — see m59-transits.mjs.
  noteTransit(entry) {
    const book = this.transitBook();
    if (!book) return;
    try {
      transits.record(book, { at: Date.now(), ...entry });
      // On a timer, like the hit book: a journey writes one of these per room and there is
      // no reason to put the disk in the middle of a walk.
      if (!this.transitSaveTimer) {
        this.transitSaveTimer = setTimeout(() => {
          this.transitSaveTimer = null;
          try { transits.saveBook(this.transits); } catch { /* never let a write stop play */ }
        }, 10_000);
        this.transitSaveTimer.unref?.();
      }
    } catch { /* the record is a convenience; never let it interrupt play */ }
  }

  noteTravelMethod(method) {
    try {
      recordEvent(this.client?.me?.name ?? this.name, 'travel_method', {
        method, room: this.world?.room?.num ?? null, room_name: this.world?.room?.name ?? null,
      });
    } catch { /* telemetry must not interrupt a crossing */ }
  }

  // WHO IS SWINGING, when the server happens to have said so.
  //
  // Damage arrives as a stat packet and names nobody; the prose that names an attacker is
  // a separate message and there is no id tying the two together. They do arrive close
  // together, so a combat line within a couple of seconds of a health drop is almost
  // always about it — and "almost always" is the honest description, which is why this
  // lands in a `by` LIST on the segment rather than a `killed_by` field that would read as
  // authoritative. The death broadcast is the authoritative one and the post-mortem
  // already has it.
  // The parser used to live here as `/^(?:The|An?) ([a-z' -]+?) (?:[a-z]+s) you\b/i`, which
  // saw "The fungus beast nicks you with its attack." and NOT "You dodge the giant rat's
  // attack." — the exact complement of the blind spot m59-provewall and m59-circuit had, and
  // between the three of them the repository could see every incoming blow twice and none of
  // them completely. A swing that MISSED still names an attacker and is still evidence of who
  // was on us, which is precisely what `by` is for. Shared parser since 2026-09-20.
  noteCombatLine(ev) {
    const c = classifyCombatLine(ev.text || '');
    if (c?.kind === 'enemy-swing' && c.other)
      this.lastCombatLine = { at: ev.at ?? Date.now(), who: String(c.other).toLowerCase() };
  }

  noteToughness(ev, client) {
    const gain = observeAnnouncement(client, ev, this.client === client ? this.world?.room : null);
    if (!gain) return;
    const keeper = autopilotIfAny(this.name);
    if (keeper?.s === this) keeper.noteToughness(gain);
  }

  // "Your %s suddenly seems a little more... ordinary." (waench.kod, waEnchant_gone) is the only
  // word the server sends when an enchantment ends, and it goes to whoever holds the weapon at
  // that moment. Caught here, at the packet boundary, because the client's event ring is small
  // and a fight fills it; the keeper re-reads and swaps (Autopilot.noteEnchantLapse).
  // WHAT A REMOVE CURSE RELEASED (operator, 2026-09-27: uncursing is free to use as often as
  // desired, "but keepers should note what gets released"). The lines go only to the character
  // that was freed, so this is the one place they can be recorded; the keeper writes the ledger row.
  // A WEAPON HANDED BACK (BP_INVENTORY_ADD, `got`). Only the caster hears that a weapon was dedicated,
  // so the owner's keeper is told the ids that came back and re-reads any it had already read.
  noteWeaponArrived(ev) {
    const ids = (ev?.items ?? []).map(s => /\(id (-?\d+)\)/.exec(String(s))?.[1]).filter(Boolean).map(Number);
    if (!ids.length) return;
    const keeper = autopilotIfAny(this.name);
    if (keeper?.s === this) keeper.noteWeaponArrived?.(ids);
  }

  noteUncursed(ev) {
    const text = ev?.text;
    const item = unCursedFromSaid(text);
    if (!item && !UNCURSE_SAID.test(String(text ?? ''))) return;
    const keeper = autopilotIfAny(this.name);
    if (keeper?.s === this) keeper.noteUncursed?.(item, text);
  }

  // RAN OUT IN THE MIDDLE OF A CAST (spell.kod:52). The sentence goes only to the caster, so this is
  // the one place it can be caught; the keeper turns it into a need on the fleet board (m59-sharing.mjs).
  // A CAST WITH A TRANCE JUST LEFT THE SOCKET: HOLD STILL UNTIL IT ENDS.
  //
  // Only two of the harness's cast sites ever held concentration (the keeper's `/action cast` and
  // blink); the autopilot's own casts -- buffs, heals, create food, practice, room enchantments --
  // held nothing, so the next tick's move, sit or item use broke any of the sixty-odd spells that
  // charge (m59-trance.mjs). This is the one place every cast passes after it is sent, so the hold
  // is opened here, sized to the LONGEST the trance can last (spellpower 1). A caller that opened
  // its own hold keeps it; this never replaces one.
  //
  // It ends early on the evidence: no "You focus your whole will" within a few seconds means no
  // trance was entered (refused, failed the roll); "concentration is broken", a refusal, a hit or a
  // room change means it is already over. Completion has no generic sentence (trance.kod:58), so a
  // trance that runs its course ends by the clock.
  noteCastSent(info) {
    const pacer = this.pacer;
    if (!pacer || pacer.holdStatus?.().active) return;
    const ms = tranceMs(info?.name);
    if (!ms) return;
    const until = pacer.holdForCast(ms + 750, `trance ${info.name}`, { auto: true, spell: String(info.name).toLowerCase() });
    const auto = pacer.holdAuto;
    const t = setTimeout(() => {
      if (pacer.holdAuto === auto && pacer.holdUntil === until && !auto.confirmed)
        pacer.endAutoTrance('no trance started');
    }, this.tranceConfirmMs ?? TRANCE_CONFIRM_MS);
    t.unref?.();
  }

  // MERIDIAN'S SAFETY, AS THE SERVER LAST SAID IT. Our own flags carry it from the login; a change is
  // told in words ("### Your safety is now OFF"). Null: nobody can say.
  noteSafetyLine(ev, client = this.client) {
    const on = safetyLine(ev?.text);
    if (on !== null) this.safetySaid = { client, on };
  }
  safetyOn() {
    const c = this.client;
    if (this.safetySaid && this.safetySaid.client === c) return this.safetySaid.on;
    return Number.isInteger(c?.self?.flags) ? !!(c.self.flags & OF.SAFETY) : null;
  }
  /** Set it, and wait for the server to say so. */
  async setSafety(on, guard = null) {
    const c = this.need(), since = c.evSeq;
    await this.pacer.submit('safety', () => { guard?.('safety'); return c.safety(on === true); });
    const { events } = await c.waitFor({ since, kinds: ['message'], timeoutMs: 3000, match: e => safetyLine(e.text) !== null });
    return { requested: on === true, safety: this.safetyOn(), confirmed: events.length > 0 && this.safetyOn() === (on === true), server_said: events.map(e => String(e.text)) };
  }

  noteTranceLine(ev) {
    const said = classifyTranceLine(ev?.text);
    if (!said) return;
    const auto = this.pacer?.holdAuto;
    if (!auto) return;
    if (said.kind === 'start' && (!said.spell || !auto.spell || said.spell === auto.spell)) auto.confirmed = true;
    else if (said.kind === 'broken') this.pacer.endAutoTrance('concentration broken');
    else if (said.kind === 'refused' && !auto.confirmed) this.pacer.endAutoTrance('cast refused');
  }

  noteReagentRefusal(ev) {
    const spell = reagentRefusalSpell(ev?.text);
    if (!spell) return;
    const keeper = autopilotIfAny(this.name);
    if (keeper?.s === this) keeper.noteReagentRefusal?.(spell);
  }

  noteEnchantLapse(ev) {
    const name = lapsedWeapon(ev?.text);
    const keeper = () => { const k = autopilotIfAny(this.name); return k?.s === this ? k : null; };
    if (name) { keeper()?.noteEnchantLapse(name); return; }
    // And the two sentences that say a weapon IS magic: the caster's own success, and the refusal
    // for one that already was. Neither names an id, so the keeper re-reads rather than records.
    const dedicated = dedicatedWeapon(ev?.text);
    if (dedicated || alreadyDedicated(ev?.text)) keeper()?.noteDedication?.(dedicated);
  }

  // ONE HEALTH READING. Called for every health stat the server sends.
  //
  // A DROP IS A HIT AND A RISE IS NOT, and that is the whole of the logic that cannot live
  // in m59-hits.mjs — it sees one number at a time and has no way to tell regeneration
  // from damage. Resting, eating and a heal all push health the other way and must never
  // become segments.
  //
  // A LOGIN IS NOT A HIT EITHER. `lastHealth` is cleared on join, so the first reading
  // after a login establishes the baseline rather than being compared against whatever the
  // character had before it died.
  noteHealth(ev, client = this.client) {
    const now = ev.at ?? Date.now();
    const value = ev.value, max = ev.max;
    if (typeof value !== 'number') return;
    const before = this.lastHealth;
    this.lastHealth = value;
    observeSurvivalDecision(this, value);
    if (value <= 0) this.lifeBoundary = (this.lifeBoundary ?? 0) + 1;
    if (value <= 0) finishSurvivalDecision(this, currentSurvivalDecision(this)?.id, 'died', 'health reached zero');
    observeHealingHealth(this, client, ev);
    if (before == null || value >= before) return;      // a heal, or the first reading
    // TOOK A HIT. STAMP IT, BECAUSE THE WALKER NEEDS TO KNOW *NOW* AND NOT AT THE END OF
    // THE LEG IT IS IN THE MIDDLE OF.
    //
    // The shelter divert used to be read once per leg, and a proved leg coalesces up to
    // twenty-three squares into a single move — several seconds of walking with nothing
    // asked. Measured over 138 diverts on the shadow fleet: 42% fired more than 25 points
    // below their own threshold, median shortfall 20 points, worst 97 — one character
    // decided to run for cover at 3% health against a threshold of 100%. Two of the eight
    // deaths in that tour chose a wall at 5% and 3%.
    //
    // This is the only place in the session that can tell damage from regeneration, so it
    // is the only honest place to stamp it. Nothing is decided here: the walker reads the
    // stamp and re-asks its own question, because what counts as "hurt enough" belongs to
    // the keeper's policy and not to a packet handler.
    this.damagedAt = now;
    if (value > 0 && client === this.client && this.world?.room?.num === 552 && !client?.poisoned?.()) {
      this.lastFleetDamage = { at: now, client, bodyId: client?.selfId, roomId: client?.room?.id };
    }
    // ANY HEALTH LOST BREAKS A TRANCE (player.kod:5765), so an automatic hold is over: holding the
    // body still past this point would protect nothing and stop the survival ladder moving it.
    this.pacer?.endAutoTrance?.('hit');
    this.replayRecorder?.capture('health_loss',{before,value,max,at:now});
    if(value===0)this.replayRecorder?.death({reason:'fatal health push',where:{room:this.world?.room?.num??null},fatal_at:now});
    traceSurvival(this, 'health_loss', { pushed_at: now, before, value, max,
      lost: before - value }, { lane: 'damage' });
    const book = this.hitBook();
    if (!book) return;
    const me = this.client?.self;
    const keeper = autopilotIfAny(this.name);
    const line = this.lastCombatLine;
    try {
      hitbook.record(book, {
        at: now,
        room: this.world?.room?.num ?? null,
        roomName: this.world?.room?.name ?? null,
        col: me?.col ?? null, row: me?.row ?? null,
        // WHAT THE KEEPER THOUGHT IT WAS DOING. `doing` is cleared at the end of each
        // pass, so `lastDoing` is what a reading taken between passes should report — and
        // between passes is precisely when travel damage arrives.
        doing: keeper?.doing ?? keeper?.lastDoing ?? null,
        health: value, max: max ?? null,
        lost: before - value,
        by: line && now - line.at < 2500 ? line.who : null,
        evidence: hitbook.healthLossEvidence(this.client, now),
      });
      // Written on a timer rather than per hit: a character under six attackers takes one
      // every second or two, and a synchronous write each time would put the disk in the
      // packet path. Ten seconds is far shorter than any window we would want to explain.
      if (!this.hitsSaveTimer) {
        this.hitsSaveTimer = setTimeout(() => {
          this.hitsSaveTimer = null;
          try { hitbook.saveBook(this.hits); } catch { /* never let a write stop play */ }
        }, 10_000);
        this.hitsSaveTimer.unref?.();
      }
    } catch { /* the record is a convenience; never let it interrupt play */ }
  }

  get live() { return this.client && this.client.state === 'game'; }

  // The ability record for whoever this session is currently playing.
  abilityBook() {
    const who = this.client?.me?.name ?? null;
    if (!who) return null;
    if (!this.book || this.book.character !== who) this.book = abilities.loadBook(who);
    return this.book;
  }

  // Writes are batched. An advancement arrives as its own packet and a character in a
  // good fight can gain several in a minute; one file write each would be a lot of
  // syscalls to record a number that nothing reads until somebody asks.
  saveBookSoon() {
    if (this.bookSaveTimer) return;
    this.bookSaveTimer = setTimeout(() => {
      this.bookSaveTimer = null;
      if (this.book) abilities.saveBook(this.book);
    }, 5000);
    this.bookSaveTimer.unref?.();
  }

  // One advancement, as the server pushed it. This is the whole reason the cache does
  // not need polling: ChangeSkillAbility sends BP_STAT for the slot that moved, every
  // time (player.kod:7343), so the record is written as it happens rather than
  // reconstructed later from two reads and a subtraction.
  noteAdvancement(ev) {
    const book = this.abilityBook();
    if (!book) return;
    const changed = abilities.noteAdvancement(book, ev);
    if (changed.length) this.saveBookSoon();
  }

  // A BANK BALANCE GOES PAST ON THE WIRE AND IS NEVER MENTIONED AGAIN. Catch it here.
  //
  // Same reasoning as noteAdvancement above and the same seam, for a stronger reason:
  // an ability can at least be re-read for four requests, and a balance cannot be read
  // at all without walking the character to a counter. The server states it as PROSE
  // from a banker's mouth (monster.kod:136) and there is no packet to poll, so if this
  // line goes past unread the number is gone until someone spends the walk.
  //
  // It was going past unread. The only balances this fleet had on record were the ones
  // that happened to fall inside a flight recording still on disk, or inside the
  // postmortem of a character that died shortly after banking. Everything else had
  // already been pruned.
  //
  // Cheap enough to do on every message: m59-bank.mjs bails on the first regex for
  // anything that is not about an account, which is every line but a handful per hour.
  // What this character has on deposit, written down the moment the vaultman says it.
  //
  // The fee the packet carries per item is kept: it is `GetVaultRetrievalFee`, which is
  // what getting the thing back will cost, and that is a different number from what the
  // item is worth. Storing it means the board can say what emptying the vault would cost
  // without another trip.
  noteVault(ev) {
    const who = this.client?.me?.name ?? null;
    if (!who) return;
    try {
      const entry = storage.writeVault(who, ev.items || [],
        { at: ev.at ?? Date.now(), account: ev.vaultmanId ?? null, room: this.world?.room?.num ?? null });
      this.recorder.line('note', { what: 'vault contents recorded', character: who,
        items: entry.items.length });
    } catch { /* a record is a convenience; never let it interrupt play */ }
  }

  // AN ITEM LEFT THE PACK. THE COUNTERPART TO `looted`, AND IT DID NOT EXIST.
  //
  // `looted` records a floor drop becoming a carried item. Nothing recorded the other
  // direction, so the ledger could answer "what did this character pick up" and could not
  // answer "and where did it go" — which is how roughly two dozen magic items went missing
  // across 2026-09-07/08, the whole identification queue among them, leaving no row of any
  // kind behind. A sale leaves a purse trace, a death leaves `died`, and neither of those
  // had happened. Everything else an item can do was invisible.
  //
  // NO FILTER, ON PURPOSE. It is tempting to record only the interesting items and skip the
  // mushrooms and the arrows — but the filter would be a guess about the answer, and not
  // having the answer is the reason for the hunt. It costs a few thousand rows a day against
  // the twelve thousand `killed` rows already there; narrow it once it has spoken.
  //
  // The row's shape matches `looted` — a one-element `items` array — so a reader can put the
  // two directions side by side without special-casing either.
  noteLeftPack(ev) {
    const who = this.client?.me?.name ?? null;
    if (!who) return;
    try {
      recordEvent(who, 'left_pack', {
        agent: this.name ?? undefined,
        // The MAP NUMBER, never the room object id — the same distinction `looted` makes
        // at length above, and for the same reason: object ids are renumbered by `save game`.
        room: this.world?.room?.num ?? null,
        items: [{ id: ev.id, name: ev.name ?? null, amount: ev.amount,
                  icon_rsc: ev.icon_rsc, translation: ev.translation }],
        count: 1,
        // What we had asked for, if anything, and how long ago. `after: null` is the row
        // worth reading: the item left and we had requested nothing that could explain it.
        after: ev.after ?? null,
        after_ms: ev.after_ms ?? null,
        // The trade's counterparty, when one was open: a merchant's name is a sale, a
        // fleet-mate's is a hand-off. Omitted when no trade was involved.
        ...(ev.to ? { to: ev.to } : {}),
        // False means it was not in the inventory we were holding — a stale id, or a pack
        // we had never read. Still evidence something left; just not evidence of what.
        known: ev.known !== false,
      });
    } catch { /* bookkeeping must never interrupt play */ }
  }

  // THE ONLY NOTICE A FACTION MEMBER EVER GETS, CAUGHT ON ITS WAY PAST.
  //
  // `player_faction_time` (player.kod:160) is `MsgSendUser` prose, sent once when the
  // service counter crosses FACTION_WARN_TIME, and there is no packet, no stat and
  // nothing to poll. Four hours later `ResignFaction` runs and the character is out. So
  // this is the bank-balance pattern exactly: written down at the moment it is said, or
  // the fleet finds out by noticing a membership has quietly become 'neutral'.
  //
  // The expulsion line is caught too, because "the deadline passed" and "the server threw
  // this character out" are different claims and only the second one is observed.
  noteLoyalty(ev) {
    const who = this.client?.me?.name ?? null;
    if (!who) return;
    try {
      if (isLoyaltyWarning(ev.text)) {
        const status = factionStatuses.read(who);
        const entry = factionStatuses.noteLoyaltyWarning(who,
          { at: ev.at ?? Date.now(), soldier: status?.soldier === true });
        this.recorder.line('note', { what: 'faction loyalty warning', character: who,
          faction: entry.faction, due_at: entry.loyalty?.due_at ?? null,
          soldier: entry.loyalty?.soldier_at_warning === true });
      } else if (isLoyaltyLost(ev.text)) {
        factionStatuses.noteLoyaltyLost(who, { at: ev.at ?? Date.now() });
        this.recorder.line('note', { what: 'faction membership lost', character: who });
      }
    } catch { /* the record is a convenience; never let it interrupt play */ }
  }

  // THE STRUGGLE BETWEEN THE FACTIONS, OVERHEARD (m59-faction-intel.mjs). Flag claims, token
  // returns, councilor news, rumours of who holds power, and the 1-in-101 hint about this
  // character's own faction bonus — all prose said once. Appended to a shared JSONL log rather
  // than a broker cache, because this runs in every keeper process and the faction-status
  // cache is inert here.
  //
  // An answering NPC's line goes to the faction asker first (m59-faction-ask.mjs, installed by the keeper): it pairs a
  // reply with the word one of ours said, and leaves a line to the keeper whose ask is in flight, so one sentence is
  // written once. Everything else is recorded here with the room it was heard in and the speaker's name.
  noteFactionIntel(ev) {
    try {
      if (this.factionAsker?.observe?.(ev)) return;
      const c = this.client;
      noteFactionLine(ev, { server: c?.host ? `${c.host}:${c.port}` : null,
                            character: c?.me?.name ?? null, room: this.world?.room?.num ?? null });
    } catch { /* bookkeeping never costs an event */ }
  }

  noteBanker(ev) {
    const who = this.client?.me?.name ?? null;
    if (!who) return;
    try {
      const entry = bankbook.record(who, ev.text, {
        at: ev.at ?? Date.now(),
        // THE SAME SPACE CONFUSION AS THE `looted` EMITTER, FOUND WHILE FIXING THAT ONE.
        // This wrote the room OBJECT id into a durable ledger field called `room`, while
        // `world.room.name` — the map's own view of where we are — resolved on the very next
        // line. Dormant rather than broken: `bankFromLine` keys off the NAME, and
        // m59-bank.mjs:213 stores `room` without ever reading it back. But object ids are
        // renumbered by `save game`, so the column's meaning drifts and rows either side of a
        // checkpoint cannot be compared. Rows written before this keep an object id; nothing
        // ever consumed them.
        room: this.world?.room?.num ?? null,
        roomName: this.world?.room?.name ?? null,
      });
      if (entry) {
        this.lastBank = entry;
        this.recorder.line('note', { what: 'bank balance recorded', ...entry });
      }
    } catch { /* the record is a convenience; never let it interrupt play */ }
  }

  // The last balance we know of, for whichever account was touched most recently.
  // Null rather than zero when nothing has ever been recorded — "we have not seen this
  // character at a bank" and "this character has nothing" are different answers.
  bankKnown() {
    const who = this.client?.me?.name ?? null;
    if (!who) return null;
    try {
      const rows = bankbook.balancesFor(who);
      if (!rows.length) return null;
      const latest = rows[0];
      return {
        balance: latest.balance, account: latest.account, at: latest.at,
        observed: latest.observed,
        ...(rows.length > 1 ? { accounts: Object.fromEntries(rows.map(r => [r.account, r.balance])) } : {}),
      };
    } catch { return null; }
  }

  // Fold everything the client currently holds into the record. Called after the read
  // that follows a login, and after any refresh.
  recordAbilities({ why = 'read' } = {}) {
    const book = this.abilityBook();
    if (!book || !this.client) return null;
    const known = this.client.abilitiesKnown();
    const changed = abilities.mergeAbilities(book, {
      skills: known.known.skills ? known.skills : null,
      spells: known.known.spells ? known.spells : null,
    }, { why });
    abilities.saveBook(book);
    return changed;
  }

  // The server accepts one move packet per second and there is no way around that,
  // so a cross-map walk genuinely costs minutes of wall clock. For a single
  // character, blocking for those minutes is honest. For a fleet it is the wrong
  // shape: a supervisor moving twenty characters would spend twenty times the
  // longest walk, in series, purely because the reply is the only way to learn the
  // outcome. So: start it, return now, and let `status` and `fleet` carry the
  // result. One job at a time per session — the character has one body.
  runCommand(fn) { return withBodyCommand(this, fn); }

  groundEffectBlock(from, to) {
    const effect = groundEffectOnSegment(this.client, from, to, this.hazardOptions?.('step', from, to) ?? {});
    return effect ? { available: true, moved: false, blocked: true,
      reason: 'ground_effect_blocked', ground_effect: effect } : null;
  }

  // A STEP OVER AN EDGE INTO A ROOM OUTSIDE THE CONFINEMENT IS REFUSED (2026-10-27: Lew left 2115 over its east edge into
  // 2124, kriipa, and was walked on into 2133, eight avars, 90 -> 43 health; Kermit, walking out of 2125 to sell, crossed
  // its east edge into 2135, dragonfly queens, level 145). The server moves a body the instant a step lands past the room's
  // boundary, whichever faculty chose the step -- shelter, fight-back, clear-path, a chase, a walk -- so the guard sits
  // under all of them, on the step. No confinement, no guard: an unconfined keeper goes where its journey says.
  // And only a step that LEAVES the confinement: a body already outside it is on its way home (a farmer sent to an inn
  // crosses rooms it is not confined to), and travel's confinementAvoid keeps that walk on the confined road.
  //
  // `travel` asks the same question BEFORE it walks (`edgeIntoRefused`), because the guard throws from the step and the
  // router treats a confinement only as a preference (findPath drops `avoid` on its last pass). Prod 2026-10-27..31: a
  // journey whose confined hop was exhausted re-planned through a room outside the confinement, walked a hurt body across
  // the room to that edge, and threw here -- 2142 -> 2133, 2501 -> 2508, 599 -> 589, every ~30 s on resume.
  edgeConfinement() {
    const confine = autopilotIfAny(this.name)?.policy?.confineRooms;
    return Array.isArray(confine) && confine.length ? confine.map(Number) : null;
  }
  // A SURVIVAL EXIT'S PASS THROUGH THE GUARD (PROBATIONARY since 2026-10-30, revisit 2026-11-30; m59-survival-edge.mjs).
  // Autopilot.travel decides whether a survival or caster exit may leave the confinement (not into a banned room, not
  // into one where we died to a player within the PvP hold) and hands travel `edgePass: {to}`. It opens exactly one
  // crossing: from the room the journey set out from, into that room, while the journey's movement generation is live.
  // A cancel, a new order, arrival, or two minutes ends it -- nothing else the body does is let out.
  // A FARM TOWN'S HALL ROAD (m59-farm-town.mjs `hall`) is the other pass: `rooms` names every room the planned road crosses
  // into, and any crossing INTO one of them is let out, from whichever confined room the walk leaves by, for this journey's
  // movement generation only (a cancel, a new order or arrival ends it; twenty minutes at most).
  edgePassAllows(to) {
    const p = this.edgePass;
    if (!p) return false;
    if (Date.now() > p.until || this.movementGeneration !== p.generation) { this.edgePass = null; return false; }
    if (Array.isArray(p.rooms)) return p.rooms.includes(Number(to));
    if (Number(to) !== p.to) return false;
    return Number(this.world?.room?.num) === p.from;
  }
  // Would the guard below refuse a step over an EDGE from the room we stand in into room `to`? Go exits are not guarded.
  edgeIntoRefused(to, confine = this.edgeConfinement()) {
    const room = this.world?.room;
    if (!confine || !room || to == null || !confine.includes(Number(room.num))) return false;
    return !confine.includes(Number(to)) && !this.edgePassAllows(to);
  }
  edgeCrossingBlock(target) {
    const confine = this.edgeConfinement();
    if (!confine || !target) return null;
    const room = this.world?.room;   // the map's own record for the room we stand in (World, memoised)
    if (!room || !confine.includes(Number(room.num))) return null;
    const row = Math.floor(target.y / KOD_FINENESS), col = Math.floor(target.x / KOD_FINENESS);
    const to = edgeCrossedAt(room, row, col)?.edge?.to;
    if (to == null || confine.includes(Number(to))) return null;
    if (this.edgePassAllows(to)) {
      console.log(`[edge] ${this.name} survival exit crosses from ${room.num} r${row}c${col} out of the confinement ` +
                  `into ${to} (probationary pass: ${this.edgePass?.why ?? 'survival exit'})`);
      return null;
    }
    return { blocked: true, reason: 'edge_out_of_confinement', from: room.num, to, square: { row, col } };
  }

  hazardSquares() { return groundEffectSquares(this.client, this.hazardOptions?.('combat') ?? {}); }

  // THE movement.hazard JOINT (tools/m59-joints.mjs). With no pak answering it -- every fresh clone --
  // `crossable` is absent and every ground effect is avoided exactly as before. A pak that answers
  // `cross` lets this body step through THAT effect, for THAT purpose; every other check on the step
  // (collision, the floor, bodies) still applies. Answers are kept for a second per effect, so a walk
  // does not re-ask on every packet.
  hazardOptions(purpose, from = null, to = null) {
    if (!this.joints?.handles?.('movement.hazard')) return {};
    return { crossable: effect => this.hazardCrossable(effect, purpose, from, to) };
  }

  hazardCrossable(effect, purpose, from = null, to = null) {
    const key = `${purpose}|${effect.id}|${effect.row},${effect.col}`, now = Date.now();
    const memo = (this._hazardAnswers ??= new Map()).get(key);
    if (memo && now - memo.at < 1000) return memo.cross;
    let cross = false;
    try { cross = this.joints.ask('movement.hazard', hazardFacts(this, effect, purpose, from, to))?.do === 'cross'; } catch {}
    this._hazardAnswers.set(key, { at: now, cross });
    if (this._hazardAnswers.size > 64) this._hazardAnswers.delete(this._hazardAnswers.keys().next().value);
    return cross;
  }

  startJob(kind, label, fn, { controlToken = null, leaseToken = null, origin = null, to = null, resume = null } = {}) {
    if (this.combat?.active) throw new Error(`${this.name}: combat override owns the body`);
    // THE REFUSAL NAMES WHO HOLDS THE BODY. "is busy: walk to X" told a caller something was
    // walking; the origin says whose walk it is, which decides whether to wait or to cancel.
    // EXCEPT BY ITS OWN ISSUER, ONCE CANCELLED. A fleetscript run walks a sequence of legs, cancelling
    // the last one before ordering the next; when the old job had not wound down yet (a tail it could not
    // be interrupted out of), the run was refused by its own previous walk -- twice on 2026-10-12, Zheng
    // He "is busy: walk to South Barloque (ordered by fleetscript:entroot-supply ...)" from the very run
    // ordering the next leg. A cancelled job ordered by the same issuer is superseded, not a refusal; its
    // own code sees the changed movement generation and stops. Anybody else is still refused.
    if (this.job && !this.job.done) {
      const mine = this.job.cancelled && origin && this.job.origin
        && originLabel(this.job.origin) === originLabel(moveOrigin(origin));
      if (!mine) throw new Error(`${this.name} is busy: ${this.job.label}` +
        (this.job.origin ? ` (ordered by ${originLabel(this.job.origin)})` : ''));
      this.job.superseded = true; this.job.done = true; this.job.finishedAt = Date.now();
    }
    const generation = this.movementGeneration;
    const job = { kind, label, startedAt: Date.now(), done: false, generation,
                  ...(origin ? { origin: moveOrigin(origin) } : {}),
                  ...(to != null ? { to } : {}),
                  ...(controlToken ? { controlToken } : {}),
                  ...(leaseToken ? { leaseToken } : {}),
                  // HOW TO START THIS JOB AGAIN, for a job that must outlive this process. A keeper
                  // handoff replaces the process the job runs in; the broker reads this off /state
                  // and re-issues it on the replacement (m59-keeper-restart.mjs carriedTravel).
                  ...(resume ? { resume } : {}) };
    this.job = job;
    // KEPT SO A FOREGROUND CALLER CAN AWAIT THE SLOT IT JUST CLAIMED.
    //
    // Background callers poll `job.result`/`job.error` and that is unchanged. A
    // foreground one has to be able to await the same work WITHOUT a second code path,
    // because "there is another way to run a travel" is exactly how one of the two ways
    // ended up with no busy check at all — see the travel tool.
    job.promise = this.runCommand(() => withIntent(this,null,()=>fn(generation))).then(
      r => { job.result = r; return r; },
      e => { job.error = e.message; throw e; })
      .finally(() => { job.done = true; job.finishedAt = Date.now(); });
    // Nobody is obliged to await it, so absorb the rejection here or a failed background
    // job becomes an unhandled rejection and takes the broker — and its sessions — down.
    // `job.error` still carries the failure to every existing reader, exactly as before.
    job.promise.catch(() => {});
    return job;
  }

  // THE ONLY WAY ANYTHING IN THIS FILE SHOULD START A JOURNEY.
  //
  // `travel()` is the hop loop and knows nothing about who else wants the character. Two
  // things have to be true AROUND it, and both used to be the travel tool's private
  // business:
  //
  //   the JOB SLOT   — so a second journey is refused instead of driving the same body;
  //   the KEEPER HOLD — so the keeper is not taking safe spots and pulling monsters while
  //                     we walk, which is the same contention by a different door.
  //
  // Every other caller here — the faction errands, the Raza exit, the follow loop —
  // reached `travel()` directly and got NEITHER. So an errand could walk a character that
  // a travel call was already walking, and the thirty lines of comment on the travel tool
  // preventing exactly that protected only the callers that came through the tool.
  //
  // It THROWS when the body is taken, exactly as `startJob` does, and that is the useful
  // answer: an errand that cannot have the character should say so rather than fight for
  // it. Callers that already turn a throw into a failed leg need no change at all.
  // A JOURNEY STEERS. IT DOES NOT TAKE THE CHARACTER AWAY FROM ITS OWN SURVIVAL.
  //
  // This used to call `keeper.goInert()` and then `Session.travel` directly, and both
  // halves of that were wrong in the same way — they treated a journey like an errand:
  //
  //   goInert switched the survival ladder OFF for the whole walk. Cccc was walked out of
  //   a sanctuary at 27% health with a 70% flee threshold and eaten over twenty-two
  //   seconds by four giant rats while the keeper watched every frame of it. It is
  //   `goTravelling` now — see TRAVEL_GUARD_DEFAULTS in m59-autopilot.mjs for what that
  //   keeps armed and how each part of it is switched off.
  //
  //   `Session.travel` is the hop loop and nothing else. Going straight to it skipped
  //   `restBeforeSettingOut` (so a character asked to cross the world at 30% health set
  //   off at 30% health), skipped the `onHop` hook (so the mid-journey wall hold and the
  //   sanctuary rest could never fire — `travel_arm` reads null on every one of those
  //   post-mortems), and wrote no `travel_journey` row, so the travel-safety experiment
  //   could not see externally-driven journeys at all. Every one of those is a faculty
  //   that exists in this repository and was simply not reachable from the tool the fleet
  //   is actually driven by.
  //
  // So it goes through the KEEPER's travel when there is a keeper, and falls back to the
  // raw hop loop only when there is not — a session with no autopilot has nothing to ask.
  //
  // ONE BEHAVIOUR CHANGE WORTH STATING: `Autopilot.travel` enforces `confine_rooms`, so a
  // confined character now refuses an external travel out of its confinement instead of
  // quietly taking it. That is the documented intent of the setting — "the rooms this
  // character may be in AT ALL" — and the refusal is returned, not thrown.
  // `opts` reaches `travel` verbatim, so `allowHazard`/`hazardWhy` need no plumbing here —
  // but the announcement does, because a journey into a hazard room should be visible in the
  // job label rather than only in whatever asked for it.
  travelJob(dest, { where = `room ${dest}`, runErrands = true, ...opts } = {}) {
    const keeper = autopilotIfAny(this.name);
    // WHO ORDERED IT. Every journey through here is somebody's order; one that does not say is
    // recorded as `unattributed`, which is a named hole rather than a guess.
    opts.origin = moveOrigin(opts.origin ?? null);
    return this.startJob('travel', `walk to ${where}${opts.allowHazard ? ' (HAZARD ROOM, on purpose)' : ''}`, async movementGeneration => {
      let ours = null;
      // READ BEFORE THE WALK, BECAUSE THE ONLY USE FOR IT IS A COMPARISON. Read afterwards
      // it is the count that already includes the death it is supposed to detect — which is
      // exactly the bug this pairs with below.
      const deathsAtStart = Number(keeper?.tally?.deaths ?? NaN);
      // WHAT THE TRIP COST, FOR THE ANNOUNCEMENT AT THE END OF IT.
      //
      // A death is broadcast by the SERVER, so an operator watching from inside the game
      // sees every failure and no successes — the fleet looks like it does nothing but die
      // while 96% of hops are arriving. These are the three numbers that make an arrival
      // worth reading: where it came from, how close it came to not making it, and how many
      // walls it had to stop at on the way.
      const restsAtStart = Number(keeper?.tally?.rests ?? 0);
      const fromRoom = { num: Number(this.world?.room?.num ?? NaN),
                         name: String(this.world?.room?.name ?? '') };
      let lowHealth = null, lowMax = null;
      // ERRANDS FIRST, AND ONLY EVER HERE. `passErrand` stands down for the whole of a
      // journey — every branch of it walks the character somewhere and it is already going
      // somewhere — so this is the one moment they get. Default on, because a character
      // sent across the world should bank and stock up before it goes rather than discover
      // halfway through the Twisted Wood that it wants a bank.
      if (runErrands && keeper?.settleErrandsBeforeJourney)
        await keeper.settleErrandsBeforeJourney({ where }).catch(() => null);
      // RE-ASSERTED ON A TIMER, because a stood-down keeper WAKES ON A DEADLINE
      // (`INERT_MAX_MS`, so a crashed errand cannot silence one for ever) and that
      // deadline does not know a journey is in progress. Watched live before this
      // existed: a stale hold lapsed mid-walk and the character was being driven by the
      // keeper and by travel at once.
      //
      // And only ever revive a hold that is OURS — reviving somebody else's is how a
      // character ends up driven by two things again, which is the whole point of this.
      //
      // IT ALSO RE-ASSERTS AFTER A TAKE-BACK, and that is deliberate. When the travelling
      // guard cancels the journey the mover sees `movementWasCancelled` and unwinds within
      // a step or two; until it does, this timer must not put the character straight back
      // into the state the guard just left. So it re-asserts only while the movement
      // generation it was given is still the live one — once the guard has cancelled, this
      // journey is over and its hold is not reinstated.
      // `ours` is the hold OBJECT, not a boolean, and that is the whole of the release
      // check below. A take-back can end this journey and a second one can start before
      // this `finally` runs, at which point "is the keeper travelling" is true and is
      // about somebody else's walk — and reviving that is the two-drivers bug wearing a
      // different hat. Identity is the only question that survives the race.
      const assert_ = () => {
        // The health low-water mark, sampled on the timer that is already ticking. A
        // journey is minutes long and the keeper's own frames are not visible from here,
        // so this is the cheapest honest sample available: every two seconds, whatever the
        // walk is doing.
        try {
          const v = this.client?.vitals?.();
          const h = v?.health?.value, m = v?.health?.max;
          if (Number.isFinite(h) && (lowHealth === null || h < lowHealth)) { lowHealth = h; lowMax = m; }
        } catch { /* a vitals read is never worth ending a journey over */ }
        if (!keeper) return;
        if (this.movementWasCancelled(movementGeneration)) return;
        // A live driver is not an abandoned 15-minute lease. Refresh only our
        // own hold; neither a survival takeover nor a new owner is ours to renew.
        if (ours && keeper.inert === ours && !ours.cancelled) ours.at = Date.now();
        if (keeper.inert) return;
        keeper.goTravelling(`travelling to ${where}`, { to: dest, origin: opts.origin,
          // The issuer's options ride the hold, so a survival pause can resume THIS order.
          resume: { avoid: opts.avoid, allowHazard: opts.allowHazard, hazardWhy: opts.hazardWhy, maxHops: opts.maxHops,
            ...(opts.arriveAt ? { arriveAt: opts.arriveAt } : {}) } });
        ours = keeper.inert;
      };
      assert_();
      const timer = setInterval(assert_, 2000);
      timer.unref?.();
      let outcome = null;
      try {
        // Through the keeper, so the journey gets the pre-departure rest, the hop hook and
        // the ledger row. `Autopilot.travel` calls `Session.travel` underneath, so this is
        // one extra frame and no recursion.
        // `explicitOrder` marks this as SOMEBODY'S order (the broker's `travel` tool, a
        // FleetScript leg) rather than a keeper decision, so the PvP return delay — which
        // holds only the keeper's own choices — does not refuse it. Stripped by
        // `Autopilot.travel` before it reaches `Session.travel`.
        if (keeper && typeof keeper.travel === 'function')
          outcome = await keeper.travel(dest, { ...opts, movementGeneration, explicitOrder: true });
        else outcome = await this.travel(dest, { ...opts, movementGeneration });
        return outcome;
      } finally {
        clearInterval(timer);
        // Only if it is still the very hold we took.
        if (ours && keeper?.inert === ours) {
          // A JOURNEY THAT DID NOT ARRIVE IS NOT FINISHED, AND THIS IS WHERE IT WAS FORGOTTEN.
          //
          // `revive` hands the body back to the ordinary ladder and drops the objective with
          // it. That is right when the character got there, and wrong every other time — and
          // every other time is common: a journey ends short on stumbles, on a hop budget, on
          // a terminal refusal.
          //
          // Measured, from the harness's own account of what the character thought it was
          // doing:
          //
          //     +  0s  room  50  inert — travelling to Castle Victoria
          //     +213s  room 597  idle
          //     +219s  room 597  holding a proven safe spot
          //
          //     travel_journey: to 38 | legs 3 of 7 | 214s | hp 33 -> 17
          //
          // Three legs of seven, then idle in The Twisted Wood — and it sat there for the
          // remaining five hundred and seventy seconds of the leg, resting behind a wall with
          // a destination it no longer knew about. `suspended_journey` read null.
          //
          // Kept HERE rather than at the individual failure paths, because there are many of
          // those and this is the one place they all pass through. The resume machinery
          // already exists and already refuses the cases it should — died since, too many
          // tries, stale, too hurt, switched off — so all it needed was to be told.
          const arrived = outcome?.arrived === true;
          const here = Number(this.world?.room?.num ?? NaN);

          // SAY SO, WHEN IT WORKED. OFF BY DEFAULT, AND THAT IS NOT TIMIDITY.
          //
          // `broadcast` costs a percentage of MAXIMUM MANA per line, and this fleet spends
          // mana on `create food` at 15 a casting — which is the only way past the vigor
          // rest cap of 80. A fleet announcing every arrival to the whole server would pay
          // for the telemetry out of the larder. So the channel is an operator's choice:
          //
          //   M59_TRIP_ANNOUNCE=broadcast   the whole server — what a watcher on another
          //                                 account sees, and the only one that costs mana
          //   M59_TRIP_ANNOUNCE=yell        this room and its neighbours, free
          //   M59_TRIP_ANNOUNCE=say         this room only, free
          //   unset / off                   nothing, which is the committed default
          //
          // A FAILED JOURNEY SAYS NOTHING. The server already broadcasts deaths and the
          // transit ledger already records short trips; a character announcing its own
          // failures would be the noisiest thing on the server and the least informative.
          // THE CHARACTER'S OWN SETTING FIRST, THE MACHINE'S SECOND.
          //
          // The environment variable is all-or-nothing across a broker, so watching ONE
          // character run errands meant making the whole fleet broadcast — and a broadcast
          // costs mana the larder needs. `trip_announce` in that character's loadout is the
          // narrow answer: per character, live on the next pass after the file is saved, no
          // restart and no second broker. "off" in the file beats the variable being on,
          // which is the direction that has to work for a fleet-wide default to be usable.
          const channel = String(keeper?.policy?.tripAnnounce
                                 ?? process.env.M59_TRIP_ANNOUNCE ?? '').trim().toLowerCase();
          const kind = { say: 1, yell: 2, broadcast: 3 }[channel];
          if (arrived && kind && this.client?.say) {
            const rests = Math.max(0, Number(keeper?.tally?.rests ?? 0) - restsAtStart);
            const stops = tripStopPhrase(outcome, rests);
            const pct = (lowHealth !== null && lowMax) ? Math.round(100 * lowHealth / lowMax) : null;
            const toName = String(this.world?.room?.name ?? where);
            const line =
              `Arrived: ${fromRoom.name || ('room ' + fromRoom.num)} to ${toName}` +
              ` in ${outcome?.hops ?? '?'} hop(s)` +
              // "health down to 100%" is not a sentence anybody wants to read a hundred
              // times a night. Untouched is the good outcome and should read like one.
              (pct === null ? ''
               : pct >= 100 ? ', untouched'
               : `, health down to ${pct}% (${lowHealth}/${lowMax})`) +
              `, ${stops}.`;
            // Never let the announcement be the thing that fails a journey that arrived.
            // THE PACER FIRST, THE CLIENT IF IT REFUSES. In the broker's proxy Session
            // `pacer.submit` throws on purpose — "the pacer is in the keeper process" —
            // so choosing it merely because it EXISTS would mean this line never went out
            // from that side, silently, which is the failure mode this whole change is
            // trying to cure.
            try {
              try { await this.pacer.submit('say', () => this.client.say(line, kind)); }
              catch { await this.client.say(line, kind); }
            } catch { /* said nothing; the trip still happened */ }
          }
          // ARRIVING SETTLES THE TAB. Otherwise a character that reached Castle Victoria at
          // the cost of one death carries that death into the NEXT objective and is given
          // one fewer try for a road that has not charged it anything.
          if (arrived && keeper && Number(keeper.journeyDeaths?.to) === Number(dest))
            keeper.journeyDeaths = null;

          // A DEATH IS A FAILED JOURNEY, NOT AN INTERRUPTED ONE. THE OPERATOR'S RULE.
          //
          // Get out of the Underworld, go to the inn the exit lands in, and rest. Do not
          // pick the road back up: whatever killed the character is still on it, the body
          // has lost everything it was carrying, and max health has already been paid. A
          // second attempt on the same road with less of everything is how one death
          // becomes three.
          //
          // AND THIS LINE WAS ALREADY WRONG IN A WAY THAT DEFEATED THE EXISTING GUARD.
          // `resumeSuspendedJourney` refuses when `tally.deaths !== j.deaths_at` — "died
          // since it was suspended" — but `deaths_at` was being stamped HERE, in the
          // `finally`, which runs AFTER the death. So the two numbers agreed, the guard
          // never fired, and a character that had just been killed would set off again.
          //
          // THREE SIGNALS, BECAUSE ONE OF THEM IS NOT TRUSTWORTHY ON ITS OWN. Room 1 is
          // where the game puts the dead and the hop loop already treats it as a death
          // rather than a wrong doorway. `recoverUntilWhole` is set on the way out of the
          // Underworld and stays set until health, mana and vigor are all back, so it
          // survives the escape that room 1 does not. The counter is the weakest of the
          // three and is only ever used as a comparison against the value read before the
          // walk — keepers restart about once a minute and a tally is not a rate, which is
          // this repository's own warning and the reason it is not asked on its own.
          const diedOnTheWay = here === 1
            || keeper?.recoverUntilWhole === true
            || (Number.isFinite(deathsAtStart)
                && Number(keeper?.tally?.deaths ?? deathsAtStart) > deathsAtStart);

          if (diedOnTheWay) {
            // ONE COPY OF THE RULE, AND IT IS NOT THIS ONE. `journeyEndedInADeath` applies
            // `travel_deaths_allowed` and keeps the per-objective tally; it is also called
            // the moment a character wakes up dead, which is the door a death arrives
            // through when something OTHER than this job suspended the objective. Writing
            // it twice is how shadow02 came back from the Cragged Mountains still carrying
            // a destination a troll had already settled.
            //
            // The objective may not exist yet at this point — a journey that died before
            // anything suspended it — so hand the destination over first.
            if (keeper && !keeper.suspendedJourney && dest != null)
              keeper.suspendedJourney = {
                to: Number(dest), why: `travelling to ${where}`, at: Date.now(),
                trigger: 'died on the way',
                attempts: (keeper.inert?.attempts ?? 0) + 1,
                deaths_at: Number.isFinite(deathsAtStart) ? deathsAtStart
                                                          : (keeper.tally?.deaths ?? 0),
              };
            keeper?.journeyEndedInADeath?.('the travel job ended in a death');
          } else if (!ours.cancelled && !arrived && dest != null && here !== Number(dest)
                     // A SURVIVAL PAUSE ALREADY HOLDS THIS ORDER, with its guard and the issuer's
                     // options (Autopilot.suspendPreemptedOrder). Overwriting it with this thinner
                     // note is how a resume used to lose `avoid`.
                     && !(keeper.suspendedJourney && Number(keeper.suspendedJourney.to) === Number(dest))) {
            const resume = journeyResumeOptions(ours.resume ?? { ...opts });
            keeper.suspendedJourney = {
              ...(resume ? { resume } : {}),
              to: Number(dest), why: `travelling to ${where}`, at: Date.now(),
              // The order it belongs to, so a resume is still that issuer's journey.
              origin: opts.origin,
              // Keep a stable executor diagnosis visible to status/polling callers. This
              // field is reporting metadata, not retry policy; the generic sentence remains
              // the backward-compatible fallback for every older failure shape.
              trigger: outcome?.outcome ?? 'the travel job ended short of the destination',
              attempts: (keeper.inert?.attempts ?? 0) + 1,
              deaths_at: Number.isFinite(deathsAtStart) ? deathsAtStart
                                                        : (keeper.tally?.deaths ?? 0),
            };
          }
          keeper.revive('travel finished');
        }
      }
    }, { origin: opts.origin, to: dest,
         // Everything the keeper's `travel` action needs to send this walk again, verbatim. Not
         // `runErrands`: a resumed walk is mid-journey and the errands were settled at its start.
         resume: { to: dest, where, maxHops: opts.maxHops ?? null, controlToken: opts.controlToken ?? null,
                   allowHazard: !!opts.allowHazard, hazardWhy: opts.hazardWhy ?? null,
                   ...(Array.isArray(opts.avoid) && opts.avoid.length ? { avoid: [...opts.avoid] } : {}) } });
  }

  // The same thing for a caller that wants to WAIT. `travelJob` for one that does not.
  travelExclusive(dest, opts = {}) { return this.travelJob(dest, opts).promise; }

  movementWasCancelled(generation, controlToken) {
    return generation !== this.movementGeneration ||
      (!!controlToken && !!this.movementCancellationChecks?.get(controlToken)?.()) ||
      (!!controlToken && this.cancelledMovementTokens.has(controlToken));
  }

  // THE SAME QUESTION FOR A FIGHT, WHICH COULD NOT BE ASKED AT ALL UNTIL NOW.
  //
  // `fight()` took no token and no generation, and there was no `cancelAttack` anywhere
  // in the tree. Once the keeper entered a fight the only ways out were inside the loop:
  // the foe died, we died, the weapon shattered, health fell through the flee line, or
  // THE ROUND COUNT RAN OUT. So the round budget was not a tactical choice — it was the
  // only exit that anything outside the fight controlled, which is why the three call
  // sites disagree (3 by omission, 10 and 30 by choice) and why none of them argued.
  //
  // What that cost while it stood: a commander_claim, an errand, a park or a shutdown
  // could not reach a swinging character; vigor is not checked inside the loop at all, so
  // a long fight drains the bar that sets the health regeneration rate (1.0 hp/s at 200
  // against 0.29 at 80) with nothing watching; and the room is invisible in there, so a
  // threats can build while the keeper cannot interrupt combat to take shelter.
  fightWasCancelled(generation, controlToken) {
    return generation !== this.fightGeneration ||
      (!!controlToken && this.cancelledMovementTokens.has(controlToken));
  }

  /** Stop the fight this character is in. The counterpart to `cancelMovement`. */
  cancelFight(controlToken, why = 'unattributed') {
    this.lastFightCancel = { why, at: Date.now(), room: this.world?.room?.num ?? null };
    this.fightGeneration++;
    if (controlToken) {
      this.cancelledMovementTokens.add(controlToken);
      if (this.cancelledMovementTokens.size > 100)
        this.cancelledMovementTokens.delete(this.cancelledMovementTokens.values().next().value);
    }
    return { cancelled: true, why, generation: this.fightGeneration };
  }

  cancelledMovement(extra = {}) {
    return { arrived: false, left: false, cancelled: true,
             reason: 'movement cancelled by a newer command',
             // WHO PULLED THE HANDBRAKE, AND WHEN. Without this the transit book records
             // 45 of 46 hop failures as "movement cancelled by a newer command" and there
             // is no way to tell WHICH newer command — the flee watchdog, a travel guard
             // rung, an operator, or the keeper starting an errand of its own over the top
             // of a journey. Four different bugs behind one sentence.
             cancelled_by: this.lastMovementCancel?.why ?? 'unattributed',
             cancelled_ms_ago: this.lastMovementCancel
               ? Date.now() - this.lastMovementCancel.at : null,
             // AND WHO, AS AN ORIGIN RATHER THAN A SENTENCE: `keeper:shelter`,
             // `fleetscript:buy-spell#…`, `mcp:unattributed`. See m59-move-origin.mjs.
             cancelled_by_origin: this.lastMovementCancel?.by ?? null,
             cancelled_by_label: this.lastMovementCancel?.by_label ?? 'unattributed',
             ...extra };
  }

  // WHO CANCELLED THIS, RECORDED WHERE IT HAPPENS.
  //
  // A journey that ends "movement cancelled by a newer command" names the mechanism and not
  // the caller, and for one night that was the whole of what the fleet could say about 46 of
  // 46 failed journeys. The `why` argument has always existed and four callers were passing
  // nothing, so the answer was `unattributed` exactly where it mattered.
  //
  // `unattributed` is kept as the default deliberately rather than being made to guess: a
  // guessed attribution is worse than an admitted gap, and it now shows up in the journey
  // ledger as a named hole to go and close rather than as a plausible-looking caller.
  //
  // AND WHO, NOT ONLY WHY. `survival.origin` is the canceller's provenance (m59-move-origin.mjs):
  // `{source: 'keeper', name: 'shelter'}`, a FleetScript run, an MCP caller. It is recorded
  // here, BEFORE the generation moves, so the order being ended is still live and is named on
  // the same record: both sides of a preemption, written at the one place they meet. A cancel
  // with no origin is `unattributed`, for the reason given above.
  cancelMovement(controlToken, why = 'unattributed', survival = {}) {
    try { bodyAuthority(this).guard(); }
    catch { return { cancelled: false, reason: 'combat override owns this body or caller was preempted' }; }
    this.replayRecorder?.capture('before_movement_cancel',{why});
    const job = this.job && !this.job.done ? this.job : null;
    const cancelRecord = recordMovementCancel(this, { why, origin: survival?.origin ?? null, job });
    this.lastMovementCancel = cancelRecord;
    if (job) job.cancelledBy = cancelRecord;
    // THE KEEPER LOG LINE. A move taken from one issuer by another is said out loud, once, with
    // both names — the line that would have answered the 2026-10-04 buy-spell walk in a glance.
    if (cancelRecord.preempted && !cancelRecord.self_cancel) {
      try { console.error(`[move] ${this.name}: ${describePreemption(cancelRecord)}`); } catch {}
    }
    // A KEEPER CANCEL OF SOMEBODY ELSE'S WALK PAUSES THE ORDER; IT NEVER DROPS IT. Recorded BEFORE
    // the generation moves, so the order and the job it belonged to are still readable. The cancel
    // itself is untouched -- survival still has the body within a step -- only the order is kept.
    // See Autopilot.suspendPreemptedOrder (operator, 2026-11-05; Robin's walk to 713).
    if (cancelRecord.preempted && !cancelRecord.self_cancel && cancelRecord.by?.source === 'keeper') {
      try {
        const keeper = autopilotIfAny(this.name);
        if (keeper && keeper.s === this) keeper.suspendPreemptedOrder?.(cancelRecord, job);
      } catch { /* a bookkeeping failure must never stand between survival and the body */ }
    }
    // Release the old cast's pacing pause before a new controller takes over.
    // Its asynchronous finally must not change a new owner's pause later.
    if(this._blinkFreeze) {
      const lease=this._blinkFreeze;
      if(this._tickLoop===lease.loop)lease.loop._frozen=lease.frozen;
      this._blinkFreeze=null;
    }
    this.movementGeneration++;
    const replacement = cancelSurvivalDecision(this, why, survival);
    if (controlToken) {
      this.cancelledMovementTokens.add(controlToken);
      // Tokens are short-lived command leases, not history. Keep enough to cover
      // stale local requests without letting a long-running broker grow forever.
      if (this.cancelledMovementTokens.size > 100) {
        this.cancelledMovementTokens.delete(this.cancelledMovementTokens.values().next().value);
      }
    }
    if (job) {
      job.cancelRequestedAt = Date.now();
      job.cancelled = true;
    }
    traceSurvival(this, 'movement_cancelled', { why, by: cancelRecord.by_label,
      preempted: cancelRecord.preempted?.ordered_by ?? null,
      previous_generation: this.movementGeneration - 1,
      next_generation: this.movementGeneration, token_present: !!controlToken,
      survival_decision_id: replacement?.id ?? null,
      interrupted: job ? { kind: job.kind, label: job.label } : null });
    return {
      cancelled: true,
      interrupted: job ? { kind: job.kind, label: job.label } : null,
      cancelled_by: cancelRecord.by_label,
      ...(cancelRecord.preempted ? { preempted: cancelRecord.preempted } : {}),
      note: job
        ? 'the active movement will stop after its current paced server step'
        : 'any in-flight foreground walk will stop after its current paced server step',
    };
  }

  jobReport() {
    return rtsJobReport(this.job);
  }

  observeDoorGeometry(c) {
    // Recovery creates a new client inside the same keeper process. Attaching
    // only at process startup leaves its replacement with a frozen door mask.
    installDoorObserver(c, this.world.map,
      () => this.client === c ? this.world?.room?.num : NaN, (num, out) => {
        if (out?.changed) {
          this.impossibleEdges?.delete(num);
          this.recorder?.line('note', { what: 'door geometry changed', room: num, state: out.state });
        }
      });
  }

  async join(args) {
    return joinSessionOnce(this, args, async value => {
      await cooperativeBeforeLogin(this,{...value,host:value.host??HOST,port:value.port??PORT});
      const result=await this.joinOnce(value);
      cooperativeAfterLogin(this);
      return result;
    });
  }

  async joinOnce({ account, password, character, host = HOST, port = PORT }) {
    // Kept so the session can put itself back together. A `save game` renumbers
    // every object id, which leaves a live session holding a selfId the server has
    // stopped using — see Autopilot.pass. Logging in again is the only cure, and it
    // needs these.
    this.credentials = { account, password, character, host, port };
    const c = new M59Client({ host, port, verbose: false, resources });
    const resumeKarahol = this.resumeKaraholHold;
    this.resumeKaraholHold = null;
    try { resumeKarahol?.(c, { character, host, port }); } catch { /* telemetry never blocks login */ }
    // Install before login: fatal messages/stat pushes can precede this.client = c.
    let evidence=null;
    try{
      const identity={host:String(host).toLowerCase(),port:Number(port),character:String(character??'').trim().toLowerCase()};
      if(JSON.stringify(this.sessionEvidence?.identity)!==JSON.stringify(identity))this.sessionEvidence=new SessionEvidence({...identity,agent:this.name});
      evidence=this.sessionEvidence;
      const evidenceWorld=new World(c,worldMap);
      const body=event=>({room:evidenceWorld.room?.num??null,posture_command:c.lastPostureCommand??null,position:c.self?{row:c.self.row,col:c.self.col,x:c.self.x,y:c.self.y,predicted:!!c.self.predicted}:null,vitals:c.vitals?.()??null,ailments:(c.ailments?.()??[]).slice(0,16).map(e=>String(e.name??'').slice(0,80)),...(['login','connection','inventory','spells'].includes(event?.kind)||event?.kind==='stat'&&event.name==='health'||event?.kind==='action'&&['REQ_CAST','HEAL_CHECK','HEAL_RESULT'].includes(event.opcode)?{healing_resources:healReadiness(c)}:{})});
      const observe=event=>{if(!sessionEvidenceKind(event))return;try{evidence.observe(c,event,body(event));}catch{}};
      evidence.begin(c,{why:this.lastRejoin?.why??'join'});
      c.onConnectionClosed=()=>{try{evidence.end(c,'socket closed',body({kind:'connection'}));}catch{}};
      c.onPacketSent=opcode=>{if([BP.REQ_MOVE,BP.REQ_TURN,BP.REQ_ATTACK,BP.REQ_CAST,BP.REQ_USE,BP.REQ_APPLY,BP.ACTION,BP.USERCOMMAND].includes(opcode))observe({kind:'action',opcode:BPNAME[opcode]??opcode});};
      c.observeSessionEvidence=observe;
      c.sessionEvidenceBody=()=>body({kind:'connection'});
      observe({kind:'login',phase:'started'});
    }catch{ /* diagnostics never prevent login */ }

    c.onCommunication = ev => this.communications?.record(ev, c);
    this.travelObservedRoom = null;
    c.combatReady = false;
    const loginCombatEvents = [];
    // Everything the server says, straight to disk. This is the only place the raw
    // stream is kept — the in-memory event ring is small and is overwritten fast.
    //
    // Advancement is picked off the same stream on its way past. It has to be caught
    // here rather than polled for: the server sends one BP_STAT the instant an ability
    // moves and never mentions it again, so a poll that arrives later sees the number
    // but not the event, and cannot tell a gain from a value it had all along.
    // A FRESH LOGIN IS A FRESH BASELINE. Without this the first health reading after a
    // death would be compared against whatever the character had before it died and
    // recorded as one enormous hit in whatever room it woke up in.
    this.lastHealth = null;
    this.lastCombatLine = null;
    // The server's logoff-penalty clock counts from the last LOGIN (`piLastLoginTime`), and
    // the autopilot's logoff gate asks the same question. See LOGOFF_REFRESH_MS.
    this.loggedInAt = Date.now();
    // A PLAYER THE SERVER REFUSED US IN THIS ROOM ("Only those in guilds may attack each other
    // here.") is remembered by room number and name, and no attack packet is sent at them again
    // while we stand here. See m59-refused-targets.mjs.
    // AND A MONSTER THIS CHARACTER IS TOLD TO LEAVE ALIVE (policy.spareCreatures, m59-spare.mjs).
    // The buddy system (m59-buddy.mjs): a tagger with a tag out swings at nothing else, and at the tag
    // only until one blow has landed. Installed by Autopilot.passBuddy; absent, it vetoes nothing.
    c.attackVeto = id => vetoAttack(this, c, id) || vetoSpared(this, c, id) || !!this.buddyVeto?.(id);
    // THE PVP REAGENT RESERVE (m59-reagent-reserve.mjs). `reserveWho` is set by the keeper process; until then, and in
    // every session that never sets it, nothing is refused. A PvP fight that owns the body spends the reserve freely.
    c.castVeto = makeCastVeto(this, c, { who: () => this.reserveWho ?? null, inPvp: () => !!this.combat?.active?.pvp,
      log: line => console.log(line) });
    c.onEvent = ev => {
      if (ev.kind === 'server-save') {
        try { recordCooperativeSaveBoundary(this,ev); }
        catch (error) { console.error(`[cooperative] ${this.name} could not publish a save boundary: ${error.message}`); }
      }
      c.observeSessionEvidence?.(ev);
      this.observeAttackMessage(ev,c);
      if(ev.kind==='message')recordDeathNotice({host,port},ev,{observer:c.me?.name??character,sessionId:evidence?.active?.id,isFleetmate});
      // FIRST, so every consumer below -- the combat override included -- already knows.
      try { observeRefusal(this, c, ev); } catch { /* bookkeeping never costs an event */ }
      if (!c.combatReady && ev.kind === 'message') loginCombatEvents.push(ev);
      else this.combat?.event(ev, c);
      if (ev.kind === 'message') this.noteToughness?.(ev, c);
      // A MANA-NODE MELD IS RECORDED HERE, whichever errand (or hand) made it: every path's
      // reply comes down this one wire. Fire-and-forget; see m59-node-record.mjs.
      if (ev.kind === 'message' && ev.text) {
        try {
          recordMeldMessage({ server: `${host}:${port}`, character: c.me?.name ?? character, text: ev.text,
            room: this.client === c ? this.world?.room?.num : null, at: ev.at },
            { onError: e => console.error(`[node-memory] ${this.name} could not record a meld: ${e?.message ?? e}`) });
        } catch { /* bookkeeping never costs an event */ }
      }
      this.recorder.line('event', ev);
      this.playerEvidence?.event(ev,c);
      // WHO ELSE LOGGED ON OR OFF (m59-sightings.mjs). Installed by the keeper process only; it
      // takes `c` rather than `this.client` because the login's own full list arrives before
      // `this.client = c`. It runs after the combat override, which keeps its own listener.
      if (this.sightings && (ev.kind === 'logged-on' || ev.kind === 'logged-off' || ev.kind === 'who' ||
          ev.kind === 'server-save')) {
        try { this.sightings.event(ev, c); } catch { /* bookkeeping never costs an event */ }
      }
      if (ev.kind === 'ability') this.noteAdvancement(ev);
      if (ev.kind === 'message' && ev.text) { this.noteBanker(ev); this.noteCombatLine(ev); this.noteLoyalty(ev); this.noteEnchantLapse(ev); this.noteUncursed(ev); this.noteReagentRefusal(ev); this.noteTranceLine(ev); this.noteSafetyLine(ev, c); }
      // CHANGING ROOM BREAKS A TRANCE (player.kod:1457), so an automatic hold has nothing left to protect.
      if (ev.kind === 'room-entered') {
        this.pacer?.endAutoTrance?.('changed room');
        // A pending faction question is abandoned by leaving the room (left_room), never answered by the next one.
        try { this.factionAsker?.observe?.(ev); } catch { /* bookkeeping never costs an event */ }
        // LEAVING A ROOM IS WHEN IDLE GEAR IS CHECKED (a robe worn in the inn comes off at the door).
        // Off the event loop's back, and a no-op unless a strategy answers idleGear.
        const t = setTimeout(() => idleGearCheck(this, { why: 'room change', force: true }).catch(() => {}), 250);
        t.unref?.();
      }
      if ((ev.kind === 'message' || ev.kind === 'said') && ev.text) this.noteFactionIntel(ev);
      // A VAULT ANSWERS ONCE AND ONLY WHEN ASKED, so this is caught off the stream for
      // exactly the reason a bank balance is: whatever walked a character to a vaultman
      // has already paid for the trip, and if the reply goes past unread the contents are
      // unknown until somebody pays for it again.
      if (ev.kind === 'vault-list') this.noteVault(ev);
      // WHICH GUILD, OFF THE STREAM. A roster read files the WHOLE guild (every member by name) and
      // an alliance list files who may walk into its hall; whoever asked, for whatever reason, the
      // answer is kept. With more than one guild in the roster every hall, chest, rent and plan
      // decision starts from this (m59-guild-registry.mjs). The password the roster carries to a
      // guild master is NOT stored -- recordRoster drops it.
      if (ev.kind === 'guild') {
        try {
          if (ev.what === 'roster' && ev.guild?.name) guildRegistry.recordRoster(ev.guild, { by: c.me?.name ?? this.name });
          else if (ev.what === 'list' && c.guild?.name) guildRegistry.recordAllies(c.guild.name, ev.list);
        } catch { /* bookkeeping never costs an event */ }
      }
      // AND OFF THE STREAM FOR THE SAME REASON. An item leaving is announced once, by the
      // server, whatever took it; there is nothing to poll and nothing to ask afterwards,
      // because by then it is gone. See noteLeftPack.
      if (ev.kind === 'left') this.noteLeftPack(ev);
      // AND AN ITEM ARRIVING: a weapon handed back may have been dedicated while it was away.
      if (ev.kind === 'got') this.noteWeaponArrived(ev);
      // THE SERVER'S OWN SAVE, WRITTEN DOWN AS A BOUNDARY. BP_WAIT/BP_UNWAIT bracket the
      // pause (user.kod:2154, :2182), and m59-savelog.mjs uses these rows to partition the
      // ledger into windows — so what we record and what the checkpoint holds describe the
      // same instants. Their save has the STOCK; the window between two of them has the FLOW,
      // which nothing else keeps.
      //
      // Recorded by EVERY logged-in character, and that is deliberate: a client writes down
      // what it saw, and the reader collapses the burst. A single nominated observer would be
      // one restart away from a silently missing boundary.
      //
      // AND IT DOES NOT GO THROUGH THE AUTOPILOT, which is the difference between a boundary
      // that is usually there and one that is always there. `ledgerEvent` is a keeper method,
      // and a keeper has no autopilot until `autopilotFor` has run — so a save landing during
      // a fleet-wide resume would have been dropped by every character at once, silently, and
      // the two windows either side of a restart would have been welded into one. A restart is
      // exactly when the build changes, so that is the boundary that matters most.
      if (ev.kind === 'server-save') {
        const who = c.me?.name;
        if (who) {
          try {
            recordEvent(who, 'server_save',
              { agent: this.name ?? null, phase: ev.phase, held_ms: ev.held_ms ?? null });
          } catch { /* never let bookkeeping break play */ }
        }
      }
      // OFF THE STREAM, NOT OFF THE KEEPER. This is the one measurement that keeps
      // working while the keeper is inside a multi-minute travel await or held inert by
      // an errand — which is where 23 of the last 50 deaths happened. See m59-hits.mjs.
      if (ev.kind === 'stat' && ev.name === 'health') { this.noteHealth(ev, c); if(this.client===c)publishFleetHealth(this); }
      if (ev.kind === 'enchantment' && this.client === c && this.world?.room?.num === 552) publishFleetHealth(this);
      if (ev.kind === 'stat' && ev.name === 'vigor' && this.client === c && this.relayFarmVigorEnabled?.() &&
          Date.now() - (this._healthPublishedAt ?? 0) >= 1500) publishFleetHealth(this);
      if(this.client===c&&c.combatReady&&(ev.kind==='stat'&&ev.name==='health'||ev.kind==='inventory'||ev.kind==='spells'))void this.activeSelfHealTick?.(ev.kind==='stat'?'health_push':ev.kind+'_ready')?.catch(error=>c.observeSessionEvidence?.({kind:'action',opcode:'HEAL_ERROR',reason:String(error.message).slice(0,300)}));
      if (ev.kind === 'travel-cast') {
        try { recordEvent(c.me?.name ?? this.name, 'travel_cast', { spell: ev.spell }); } catch {}
      }
      // A travel await can enter AND leave the Underworld before the next keeper
      // pass. Observe the authoritative room event while it is still here. The
      // observer records only; the current movement owner remains the only escape.
      if (ev.kind === 'room-entered' && this.client === c) {
        this.lastFleetDamage = null;
        try {
          const room = this.world?.room;
          const previous = this.travelObservedRoom;
          if (Number.isFinite(room?.num) && previous?.num !== room.num) {
            // WHERE THIS LIFE ENDED, kept for whichever escape runs. A journey that dies on the
            // road escapes on its own (`leaveTheUnderworld` below) before the keeper has written
            // a post-mortem, and an island death must still find the rip home rather than the
            // nearest side portal — see `diedInKocatan` in m59-underworld.mjs. Every entry
            // overwrites the last, so it always describes THIS visit.
            if (room.num === 1) {
              try { this.lastDeathRoom = deathRoomOnEntry({ evidence: this.sessionEvidence, previous }); }
              catch { this.lastDeathRoom = null; }
            }
            recordEvent(c.me?.name ?? this.name, 'travel_map_entered', {
              room: room.num, room_name: room.name, from: previous?.num ?? null,
            });
            if (previous?.num === 1) this.noteTravelMethod('underworld');
            this.travelObservedRoom = { num: room.num };
          }
        } catch { /* telemetry must not delay observing a death */ }
        if (/underworld/i.test(ev.roomName ?? '')) this.lifeBoundary = (this.lifeBoundary ?? 0) + 1;
        const keeper = autopilotIfAny(this.name);
        if (keeper?.s === this)
          keeper.observeDeathRoom(ev)?.catch(e => keeper.note('death record failed', { why: e.message }));
      }
    };
    if (character) c.wantName = character;
    try {
      await c.login(account, password);
    } catch (error) {
      // A failed login never becomes this.client, so nobody else can close its socket.
      // Reconnect backoff would otherwise leak one connected/stalled socket per attempt.
      try { evidence?.end(c,'login failed: '+error.message); } catch {}
      try { c.stopKeepalive?.(); } catch {}
      try { c.sock?.destroy?.(); } catch {}
      throw error;
    }
    this.client = c;
    // THE LOGIN IS NOT OVER WHEN THE CLIENT IS INSTALLED. `live` is true from here, but the login
    // reads and combat readiness come later; anything that judges the client before
    // `loginPhase === 'ready'` is judging a login in progress (suspected: the 2026-10-03 t9 reports).
    c.loginStartedAt = Date.now();
    c.loginPhase = 'installed';
    c.observeSessionEvidence?.({kind:'login',phase:'installed'});
    // A NEW CONNECTION HAS NO TRANCE TO PROTECT. The cast hold lives on the PACER, which outlives
    // the socket, so a relog during a cast inherited it -- and the hold resolves every `read` as
    // `{held:true}` without sending it. Measured 2026-10-03 on t9 practising poison fog: two
    // "hit while resting" relogs logged in in ~650ms with group 2 never asked and no read
    // failures, because to observe() a held read looked like a delivered one.
    if (this.pacer?.holdStatus?.().active) {
      c.loginHoldReleased = this.pacer.holdStatus();
      this.pacer.releaseCastHold();
    }
    c.beforeGameMutation = (op, parts) => {
      bodyAuthority(this).guard();
      const policy = autopilotIfAny(this.name)?.policy;
      guardNeverAttackPacket(c, this.neverAttackOrdered?.() === true || policy?.neverAttack === true, op, parts);
      observeStationaryMutation(this, op);
      guardRegionPacket(this, policy?.movementRegion, op, parts);
    };
    // EVERY CAST WITH A TRANCE IS WAITED OUT, whichever of the harness's cast sites sent it
    // (noteCastSent), and no move sent while one charges can be a run (M59Client.moveTo).
    c.onCastSent = info => this.noteCastSent(info);
    c.inTrance = () => !!this.pacer?.holdStatus?.().active;
    c.beforeMove = target => {
      const hazard = this.groundEffectBlock(c.self, target);
      if (hazard) throw Object.assign(new Error('ground_effect_blocked'), {
        code: 'GROUND_EFFECT_BLOCKED', ground_effect: hazard.ground_effect });
      const edge = this.edgeCrossingBlock(target);
      if (edge) {
        if (Date.now() - (this._edgeRefusedLogAt ?? 0) > 10_000) {
          this._edgeRefusedLogAt = Date.now();
          console.log(`[edge] ${this.name} refused a step from ${edge.from} r${edge.square.row}c${edge.square.col} into ${edge.to}: outside the confinement`);
        }
        throw Object.assign(new Error('edge_out_of_confinement'), { code: 'EDGE_OUT_OF_CONFINEMENT', ...edge });
      }
    };
    this.world = new World(c, worldMap);
    this.observeDoorGeometry(c);
    attachPlayerEvidence(this).reset();
    this.playerEvidence.event({kind:'room-contents',at:Date.now()},c);

    // WRITE THE NAME DOWN. The roster records an account and a password; which CHARACTER
    // that account is only becomes known once the login gets as far as the character
    // list, and it was being thrown away every time. That is why the resume log prints
    // "resumed t1 (?)" for characters this broker has run for weeks.
    //
    // It matters beyond tidiness: the startup check that stands down for a person playing
    // one of ours has to ask the who list whether that character is online, and the who
    // list speaks names, not accounts. With nothing on record it can only take the client
    // command line's word for it.
    const learned = c.me?.name ?? null;
    if (learned && learned !== this.credentials.character) {
      this.credentials = { ...this.credentials, character: learned };
      const entry = fleetState.get(this.name);
      if (entry?.credentials) {
        fleetState.set(this.name, { ...entry, credentials: { ...entry.credentials, character: learned } });
        saveFleetState();
      }
    }
    // The server does not volunteer the world. Ask, paced, and let the replies
    // land before reporting.
    // Bootstrap observations may run while PvP retains ownership across login.
    // Only these reads inherit that owner; an old recovery caller does not.
    const loginRead = fn => withBodyCommand(this, () => this.pacer.submit('read', fn),
      this.combat?.active?.id ?? 'login-observation');
    // BUT NOT BEFORE THE CHARACTER IS IN THE WORLD. `c.login()` resolves on AP_GAME, which comes
    // BEFORE the character list; the client then sends BP_USE_CHARACTER on its own, and only when
    // the server processes that does `UserLogon` run and set `pbLogged_on`. A request that arrives
    // first is dropped in silence -- `ToCliStats` opens with `if not pbLogged_on return`
    // (user.kod:2663). The room and inventory are pushed by the server on entry anyway, so the
    // loss showed only in group 2, which is never pushed unasked: measured on prod 2026-10-01,
    // 13 logins in a day came up with no attributes and no karma at all, every one right after a
    // join (and handoffs, where the server is also closing the old connection, lost the race most).
    // BP_PLAYER -- our own object, sent from inside UserLogon -- is the signal that it has run.
    // NOT SUFFICIENT ON ITS OWN: -22 still showed the block missing after handoff joins with this in
    // place. So the wait's outcome is recorded on the client (`loginWait`) and reported by
    // tools/m59-attr-heal.mjs alongside what the client asked for and received.
    const waitFrom = Date.now();
    const hadSelf = c.selfId ?? null;
    for (const until = Date.now() + 10_000; !c.selfId && Date.now() < until;)
      await new Promise(r => setTimeout(r, 50));
    c.loginWait = { waited_ms: Date.now() - waitFrom, self_before: hadSelf, self_after: c.selfId ?? null,
                    timed_out: !c.selfId, at: Date.now() };
    // A LOGIN READ THAT IS PREEMPTED MUST NOT ABORT THE LOGIN. These are observations, bound to
    // the bootstrap's body command; a combat override that begins mid-login (an attack on
    // arrival, the war response, the warband) preempts that command, and the read threw out of
    // joinOnce. By then `this.client = c` was already live, so the keeper's retry got "already in
    // game" (joinSessionOnce) and KEPT the half-built client -- with no attribute block (the karma
    // loss, measured: t17 2026-10-01, `join failed: body command preempted by combat override`,
    // trace `group2_asked: []`) and, worse, `combatReady` still false, which makes
    // CombatMode.event ignore EVERYTHING: the war response and PvP survival deaf until the next
    // login. So each read is caught; a preempted one is re-sent under whatever owns the body now,
    // and the readiness below always runs.
    const loginReadFailures = (c.loginReadFailures = []);
    // AND A READ THE PACER NEVER DELIVERS MUST NOT HOLD THE LOGIN EITHER. The pump runs one job
    // at a time (`job.resolve(await job.fn())`), so a single job ahead of these that never
    // settles parks every later packet. Measured on prod 2026-10-02, t4 after a handoff:
    // trace `login_read_failures: []`, NOTHING asked (not even group 1), `combat_ready: false`.
    // joinOnce was still waiting on its first read while the keeper had moved on. So each
    // read gets LOGIN_READ_STALL_MS; past that it is sent directly (a read is harmless), and the
    // record names the job at the head of the queue, which is the blocker.
    const STALL = Symbol('stall');
    const delivered = p => Promise.race([p, new Promise(r => setTimeout(() => r(STALL), LOGIN_READ_STALL_MS))]);
    const sendDirect = (what, why, fn) => {
      loginReadFailures.push({ what, why, head: this.pacer.q?.[0]?.kind ?? null, depth: this.pacer.q?.length ?? null });
      try { return fn(); } catch (e) { loginReadFailures.push({ what, why: `direct: ${e?.message ?? e}` }); return null; }
    };
    const stalled = `pacer did not deliver in ${LOGIN_READ_STALL_MS}ms; sent directly`;
    const observe = async (what, fn) => {
      try {
        const r = await delivered(loginRead(fn));
        if (r?.held === true) return sendDirect(what, `held by ${r.reason ?? 'a cast'}; sent directly`, fn);
        return r === STALL ? sendDirect(what, stalled, fn) : r;
      } catch (e) {
        loginReadFailures.push({ what, why: e?.message ?? String(e) });
        try {
          const r = await delivered(this.pacer.submit('read', fn));
          return r === STALL ? sendDirect(what, `retry: ${stalled}`, fn) : r;
        } catch (e2) { loginReadFailures.push({ what, why: `retry: ${e2?.message ?? e2}` }); return null; }
      }
    };
    c.loginPhase = 'reads';
    try {
      await observe('room', () => c.roomContents());
      await observe('players', () => c.players());
      await observe('inventory', () => c.requestInventory());
      await observe('stats 1', () => c.stats(1));
      await observe('stats 2', () => c.stats(2));
      // Existing poison survives logout but its icon needs this initial read.
      // Without it, reconnecting recovery can mistake poison ticks for attacks
      // and repeatedly restart the rest. Subsequent changes arrive as pushes.
      await observe('enchantments', () => c.requestEnchantments());
      await new Promise(r => setTimeout(r, 600));
    } finally {
      c.combatReady = true;
      c.loginPhase = 'ready';
      c.observeSessionEvidence?.({kind:'login',phase:'ready'});
      c.loginReadyAt = Date.now();
      for(let healingRead=0;healingRead<2;healingRead++){const healed=await this.activeSelfHealTick?.('login_ready')?.catch(error=>c.observeSessionEvidence?.({kind:'action',opcode:'HEAL_ERROR',reason:String(error.message).slice(0,300)}));if(healed)break;}
      // ONE LINE PER LOGIN, with the clock: how long it took, what was asked and what came back,
      // and any read that failed or was sent around the pacer. The 2026-10-03 hunt had nothing
      // but a "joined" time to go on.
      const t = c.statTrace ?? {};
      console.error(`[session] ${this.name} ${new Date(c.loginReadyAt).toISOString()} login complete in ` +
        `${c.loginReadyAt - c.loginStartedAt}ms` +
        (this.lastRejoin && c.loginStartedAt - this.lastRejoin.at < 60_000 ? ` (rejoin: ${this.lastRejoin.why})` : '') +
        ` | group2 asked ${(t.asked?.[2] ?? []).length} got ${t.got?.[2] ? 'yes' : 'no'}` +
        ` | read failures ${JSON.stringify(loginReadFailures)}` +
        (c.loginHoldReleased ? ` | released cast hold ${JSON.stringify(c.loginHoldReleased)}` : ''));
    }
    for (const ev of loginCombatEvents) this.combat?.event(ev, c);
    this.combat?.event({ kind: 'room-contents' }, c);

    // ABILITIES, ONCE, HERE. Four more requests, and this is the only place they have
    // to be spent: from now on the server pushes every change, so the cache stays
    // true without anybody asking again.
    //
    // Deliberately not awaited. It is four paced requests and a settle, and a fleet
    // resume brings twenty-one sessions up at once — making each login wait for its
    // own ability read would add that to the time the fleet is not playing, to
    // populate something nothing needs in the first second.
    this.firstAbilityRead = readAbilitiesOnce(this)
      .catch(e => { this.recorder.line('note', { what: 'ability read failed', why: e.message }); });

    // FACTION MEMBERSHIP, ONCE, HERE, FOR THE SAME REASON — except that unlike abilities
    // the server never pushes a change, so this is the only moment it can be caught
    // cheaply. It is one paced `look` at ourselves, and `Player.TryLook` (user.kod:4374)
    // checks invisibility, checks the room and sends the profile: it moves nothing, breaks
    // no invisibility and touches no aggression timer, so there is no safe-moment to wait
    // for and nothing is attracted by asking.
    //
    // Deliberately not awaited, exactly as above: a fleet resume brings twenty-one sessions
    // up at once and none of them should wait on a profile read to start playing. A person
    // who joins a faction between logins therefore has it noticed at the next login rather
    // than never, which is what happened to Piggy — joined the Jonas rebels, and the board
    // reported neutral until somebody asked by hand.
    //
    // `M59_FACTION_ON_LOGIN=0` turns it off.
    if (process.env.M59_FACTION_ON_LOGIN !== '0')
      readFactionStatus(this, { refresh: true })
        .then(status => this.recorder.line('note', { what: 'faction read', faction: status?.faction }))
        .catch(e => { this.recorder.line('note', { what: 'faction read failed', why: e.message }); });
    // GUILD MEMBERSHIP, ONCE, HERE. Nothing volunteers it at login (docs/m59-guilds.md), and with
    // more than one guild in the roster a character that does not know its guild does not know its
    // hall, its rent or its chests. One paced UC_REQ_GUILDINFO: read-only, answered with a roster
    // (filed by the onEvent hook above) or, for the guildless, one line of prose. Not awaited.
    // `M59_GUILD_ON_LOGIN=0` turns it off.
    if (process.env.M59_GUILD_ON_LOGIN !== '0')
      this.pacer.submit('read', () => this.client?.requestGuildInfo?.())
        .catch(e => { this.recorder.line('note', { what: 'guild read failed', why: e.message }); });
    // A chatter binds to the CLIENT, not to the session, so a rejoin after a save-game
    // renumber leaves it listening to a socket that no longer exists. Rebind here rather
    // than making every caller remember to.
    chatterIfAny(this.name)?.reattach();
    return this.snapshot('joined');
  }

  // MAKE A NEW CHARACTER ON THIS ACCOUNT, at the one moment the server will accept
  // one: the character list, before anything has been taken into the world.
  //
  // The client already exposes the seam — `onCharacters` fires exactly there — so
  // this is the ordinary login with BP_NEW_CHARINFO substituted for BP_USE_CHARACTER,
  // then a USE of whatever id comes back in BP_CHARINFO_OK.
  //
  // The `user` field is the one part not documented anywhere in this repository, and
  // the server's habit of accepting bad input silently means a wrong value would look
  // like success and produce a junk character. So the caller is expected to have
  // verified this against a throwaway account before pointing it at anything real,
  // and `verify` below is what does that checking.
  // The `user` field is the OBJECT ID OF THE CHARACTER BEING REPLACED, and this is
  // not a guess any more — kod/util/system.kod:3719 reads it straight off the wire:
  //
  //     oUser = Nth(client_msg,2);
  //     if NOT Send(oUser, @IsFirstTime) { bLegal = FALSE; }
  //
  // BP_NEW_CHARINFO is a RECREATE, not a create-from-nothing: the server deletes the
  // old user, recycles the object, renames it and re-rolls it in place. So the id has
  // to name an existing character on this account, and that character has to be
  // first-time — which is what the suicide arranges (PerformSuicide sets
  // piLastLoginTime = 0, and IsFirstTime is exactly that test).
  //
  // Passing 0 is the failure we actually hit: Send(0,@IsFirstTime) does not throw, so
  // bLegal stays true, the handler runs on a null object, and AddPacket(4,oUser) sends
  // CHARINFO_OK carrying 0. It looks like success and produces nothing.
  async joinAsNewCharacter(plan, { userField = null } = {}) {
    if (!this.credentials) throw new Error('nothing to create against — this session never joined');
    // THE LAST DOOR BEFORE THE WIRE, AND THE ONLY ONE NOTHING CAN ROUTE AROUND. Every
    // caller asks `planCharacter` first, but a plan is an ordinary object: a hand-built
    // one, or a name edited after the plan was made, arrives here indistinguishable from a
    // checked one. So the name is re-checked against the server's own rule at the point of
    // no return, because of what the refusal costs by then — this method has already
    // SUICIDED the old character to make the slot first-time, and a name the server
    // dislikes comes back as a bare BP_CHARINFO_NOT_OK: one packet, no reason in it, and
    // nothing created. Throwing here costs a sentence.
    const named = checkCharacterName(plan?.name);
    if (!named.ok) throw new Error(`will not create a character: ${named.why}`);
    const { account, password, host = HOST, port = PORT } = this.credentials;
    // Isolated scene stand-ins verify stats through the lab admin read immediately
    // afterward. Ordinary character creation retains its existing settle waits.
    const fastReplay=this.replayFastReads===true&&Number(port)===17959&&
      ['127.0.0.1','localhost','::1'].includes(host);
    try { this.sessionEvidence?.end(this.client,'rejoin: '+why,this.client?.sessionEvidenceBody?.()??{room:this.world?.room?.num??null,vitals:this.client?.vitals?.()??null}); } catch {}
    try { this.client?.sock?.destroy(); } catch { /* already gone */ }
    this.client = null;
    if(!fastReplay)await new Promise(r => setTimeout(r, 900));

    const c = new M59Client({ host, port, verbose: false, resources });
    c.onCommunication = ev => this.communications?.record(ev, c);
    c.onEvent = ev => {this.recorder.line('event', ev);this.playerEvidence?.event(ev,c);};
    let asked = false, newId = null, refused = false, replaced = null, notFirstTime = null;
    c.onCharacters = (list) => {
      if (asked) return;
      asked = true;
      // PICK THE ONE THE SERVER WILL ACCEPT.
      //
      // system.kod:3725 refuses any character that is not IsFirstTime, and the
      // character list already says which one that is: the low bit of `flags` is set
      // on exactly the character a suicide has made available. Choosing by name or by
      // position instead sends a perfectly valid id for a character the server will
      // not re-roll, and the refusal is silent — no CHARINFO_OK, no CHARINFO_NOT_OK,
      // just a login that never completes.
      const want = String(this.credentials.character || '').toLowerCase();
      const firstTime = list.filter(x => x.flags & 1);
      // NO FIRST-TIME CHARACTER MEANS THE SUICIDE DID NOT LAND — AND THE USUAL REASON
      // IS THE COOLDOWN. user.kod:32 sets SUICIDE_REPEAT_TIME = 600, and :1520 refuses
      // a second suicide within ten minutes of the last one, per character. The
      // refusal is a message to the user, not an error, so a client that does not read
      // it carries on and sends a creation request for a character the server will
      // never re-roll.
      //
      // Sending it anyway is worse than useless: it burns the attempt and produces a
      // result that looks like a protocol bug. Refuse here instead, and say which of
      // the two it is.
      const pick = (want && firstTime.find(x => x.name.toLowerCase() === want)) || firstTime[0];
      if (!pick) {
        notFirstTime = list.map(x => x.name);
        return;   // leaves `asked` false; the caller reports why
      }
      replaced = pick ? { id: pick.id, name: pick.name } : null;
      const user = userField ?? pick?.id ?? 0;
      // THE FACE, WHICH USED TO BE OMITTED AND THEREFORE ALWAYS THE SAME MAN.
      //
      // Sending no faceparts is not "no preference" to this server: a list whose length is
      // not exactly five is its "hacking the protocol" branch, which stamps the default
      // male face and says nothing (player.kod:1997). So every character this repository
      // has ever created came out identical. `planCharacter` now resolves an appearance —
      // randomising when nobody chose — and it is passed here. See m59-appearance.mjs.
      c.newCharInfo({
        user, name: plan.name, gender: plan.appearance?.gender ?? plan.gender ?? 1,
        faceparts: plan.appearance?.faceparts ?? [],
        hair: plan.appearance?.hair ?? 0,
        skin: plan.appearance?.skin ?? 0,
        stats: plan.stat_list, spells: plan.spell_nums, skills: plan.skills ?? [],
      });
    };
    const priorEmit = c.emit?.bind(c);
    c.emit = (kind, data) => {
      // CHARINFO_OK carries the new object id, and taking it into the world is the
      // ordinary USE — the same call the normal login path makes once it has picked a
      // character off the list.
      if (kind === 'charinfo-ok' && data?.id != null) {
        newId = data.id;
        c.useCharacter(data.id);
        c.me = { id: data.id, name: plan.name };
      }
      if (kind === 'charinfo-not-ok') refused = true;
      return priorEmit(kind, data);
    };

    await c.login(account, password).catch(e => { throw new Error(`creation login failed: ${e.message}`); });
    this.client = c;
    this.world = new World(c, worldMap);
    this.observeDoorGeometry(c);
    attachPlayerEvidence(this).reset();
    this.playerEvidence.event({kind:'room-contents',at:Date.now()},c);
    this.credentials = { ...this.credentials, character: plan.name };
    await this.pacer.submit('read', () => c.stats(1));
    await this.pacer.submit('read', () => c.stats(2));
    if(!fastReplay)await new Promise(r => setTimeout(r, 800));
    return {
      created: !refused && !!c.selfId, refused, object_id: newId ?? c.selfId,
      name: plan.name, asked, replaced,
      ...(notFirstTime ? {
        blocked: 'no character on this account is available for creation',
        characters: notFirstTime,
        why: 'a character only becomes available after a suicide, and user.kod:32 sets ' +
             'SUICIDE_REPEAT_TIME = 600 — one suicide per character per ten minutes. Either ' +
             'the suicide was refused by that cooldown, or it never ran. Nothing was sent.',
      } : {}),
    };
  }

  // Drop the connection and log in again with the same credentials. The object id
  // is reissued at login, so this is what repairs a session whose selfId the server
  // renumbered underneath it.
  async rejoin(why = 'unspecified', options = {}) {
    // Survival and a travelling controller can notice the same dropout.
    // Concurrent logins destroyed each other's socket and left group 2
    // unreadable; every requester must await this one connection attempt.
    if(this.rejoinTask)return this.rejoinTask;
    const pending=this.rejoinConnection(why,options);this.rejoinTask=pending;
    try{return await pending;}finally{if(this.rejoinTask===pending)this.rejoinTask=null;}
  }
  async rejoinConnection(why = 'unspecified', { offlineMs = 0 } = {}) {
    if (!this.credentials) throw new Error('nothing to rejoin with — this session never joined');
    // SAY IT. An in-process relog leaves no "joined as" line (that is the keeper's own join), so the
    // 2026-10-03 investigation could not tell when, or why, a character had logged in again.
    this.lastRejoin = { at: Date.now(), why: String(why) };
    console.error(`[session] ${this.name} ${new Date().toISOString()} rejoin: ${why}`);
    // A recovery await begun before incoming PvP cannot disconnect the fighter.
    if (this.live) bodyAuthority(this).guard();
    // SPECTATE: an attached client's socket is not the character's connection, so closing it would
    // log nobody off. Ask the proxy to do it on the person's connection first (m59-proxy.mjs logoffAway).
    if (this.client?.attach) await this.client.attachedLogoff?.().catch(() => false);
    const pauseMs = Math.max(800, Math.min(60_000, Number(offlineMs) || 0));
    const resumeKarahol = prepareKaraholHoldReconnect(this, pauseMs);
    this.resumeKaraholHold = resumeKarahol;
    try { this.client?.sock?.destroy(); } catch { /* already gone */ }
    this.client = null;
    markCooperativeOffline(this);
    // `offlineMs`: stay out that long before logging back in (a private farmBuff strategy waiting out a hold).
    try {
      await new Promise(r => setTimeout(r, pauseMs));
      return await this.join(this.credentials);
    } finally {
      if (this.resumeKaraholHold === resumeKarahol) this.resumeKaraholHold = null;
    }
  }

  // "NOT IN GAME" IS TRUE OF TWO DIFFERENT FAULTS AND ONLY ONE OF THEM IS A CONNECTION.
  //
  // A session that HAS joined and dropped is the case this sentence was written for, and
  // "call join first" is the right advice for it. A session that has NEVER joined — no
  // client, no join in flight, no credentials — is a session nobody ever tried to log in,
  // and on this broker that has one overwhelmingly common cause: the name is wrong. A
  // character name where an agent name goes used to mint exactly such a session, and then
  // every call against it reported a connection problem for a naming one, which sends the
  // reader (or a monitoring layer, which is the point of this harness) to restart and
  // rejoin a character that was never unwell. session() in m59-broker.mjs now refuses that
  // name outright; this stays because it is the guard that was LYING, and a session can
  // still reach here unjoined by other routes.
  need() {
    if (!this.live) {
      if (!this.client && !this.joining && !this.credentials)
        throw new Error(`agent "${this.name}" was never joined — this session holds no ` +
                        `credentials and no connection was ever attempted for it. If the ` +
                        `character is in game, the agent name is probably wrong (an agent ` +
                        `name is not the character's name); otherwise join it with an ` +
                        `account and password.`);
      throw new Error(`agent "${this.name}" is not in game — call join first`);
    }
    return this.client;
  }

  snapshot(note) {
    const c = this.client;
    if (!c) return { note, in_game: false };
    const me = c.self;
    return {
      note,
      in_game: true,
      agent: this.name,
      character: c.me?.name,
      object_id: c.selfId,
      room: { id: c.room.id, name: c.rsc.get(c.roomNameRsc) },
      position: me ? { col: me.col, row: me.row, facing_degrees: me.degrees } : null,
      vitals: c.vitals(),
      // WHAT IS ON US, because health alone cannot tell poison from a fight.
      //
      // Poison takes a character to 1 health and then makes it rest to full once the
      // enchantment ends, so a poisoned journey spends minutes standing still through no
      // fault of the route — and from outside it is indistinguishable from a slow road. The
      // keeper has read `ailments()` since BP_ADD_ENCHANTMENT (147) was declared, and the
      // safe-spot book already refuses to discredit a wall for damage taken while poisoned,
      // but nothing put it where a timing could see it. Absent rather than empty when the
      // client cannot answer, so "we did not look" never reads as "nothing was on us".
      ailments: typeof c.ailments === 'function' ? (c.ailments() ?? []) : undefined,
      queued_requests: this.pacer.depth,
    };
  }

  // Everything known about where we are standing, joined into one thing: perception,
  // the room graph, and the walkability geometry the minimap is drawn from. This is
  // the call an agent should make at the start of every turn.
  view(opts = {}) {
    this.need();
    return { ...this.world.snapshot(opts), combat: this.combat?.status() };
  }

  // Raw cached perception for a renderer. Unlike view(), this never runs A* for
  // every object and exit. Keep tactical validation on view(); keep frames fast here.
  perception() {
    this.need();
    return { ...this.world.perception(), combat: this.combat?.status() };
  }

  // WHAT IS WORTH WALKING AROUND, AND HOW WIDE A BERTH IT IS WORTH.
  //
  // Every number here is the monster's own, from `monster.kod`:
  //
  //   GetVisionDistance()  4 + viDifficulty/2      (:1676) — "either 4, 5, or 6"
  //   GetAttackRange()     Bound(2 + viDifficulty/6, 2, 3)  (:1682)
  //
  // which leaves a band two to three squares wide where it has noticed you and still
  // has to close. Crossing that band at a run costs nothing; standing in it is a
  // fight. That is the whole case for routing round rather than through.
  //
  // `CanSee` is a plain distance test with no line-of-sight call, so a wall does not
  // hide us and the radius is a disc rather than a cone. Difficulty comes from the
  // spawn index, which cites the kod for each creature; anything we cannot identify
  // gets the top of the published range rather than the bottom, because being wrong
  // toward caution costs a short detour and being wrong the other way costs a fight.
  //
  // Deliberately NOT a hard avoid. A route that only exists through something's reach
  // is still a route, and refusing it would strand characters exactly as the coarse
  // grid does at doorways.
  //
  // ON A RETREAT, ONLY ITS OWN SQUARE FOR WHAT HAS ALREADY SEEN US. A creature that follows is on the way whichever way we go, and at every new
  // plan it stands somewhere else: its berth turned the walk round, out along one street and back along the other, with
  // the creature at its heels the whole time. One square is kept, so that the plan does not go through the body itself.
  threatsHere(view = null) {
    const calledBack = this.job?.retreat === true && !this.job.done ? this.client?.self : null;
    // THE OBJECT LIST, NOT THE WHOLE VIEW. Everything below reads name, square, fine position
    // and affordances, which `World.objects()` projects straight from the client's memory.
    // `view()` adds the tactical half on top — exits, and an `approachSquare` (up to eight A*
    // searches) for each of up to forty objects — and threw all of it away here. `walkTo` asks
    // this on every walk and every replan, and on 2026-09-24 the keeper profiler put
    // `threatsHere -> view -> snapshot -> approachSquare -> path` in a quarter of the event-loop
    // blocks logged in Ukgoth, 1 to 2.7 seconds each, while trolls were in the room — which is
    // exactly when the objects list is long and a blocked loop is expensive.
    const v = view ?? (this.world && typeof this.world.objects === 'function'
      ? { objects: this.world.objects() } : this.view());
    const creatures = loadSpawns(SPAWN_FILE)?.creatures ?? {};
    const out = [];
    for (const o of (v.objects ?? [])) {
      if (o.is_player) continue;
      if (!(Array.isArray(o.can) && o.can.includes('attack'))) continue;
      if (o.row == null || o.col == null) continue;
      const meta = creatures[String(o.name ?? '').toLowerCase()];
      const diff = meta?.difficulty;
      const vision = diff != null ? 4 + Math.floor(diff / 2) : 6;
      const follows = !!calledBack && Math.max(Math.abs(o.row - calledBack.row), Math.abs(o.col - calledBack.col)) <= vision;
      out.push({
        row: o.row, col: o.col, name: o.name,
        // WHERE IN THE SQUARE. Carried through because a square is a summary: two bodies fit
        // side by side inside one, so "there is a monster on that square" and "there is no
        // way past" are different claims and only the fine position can tell them apart.
        // Undefined on a session whose projection predates this, and every consumer must
        // treat that as "square resolution only" rather than as the origin.
        x: o.x, y: o.y,
        vision: follows ? 1 : vision,
        reach:  follows ? 0 : diff != null ? Math.min(3, Math.max(2, 2 + Math.floor(diff / 6))) : 3,
      });
    }
    return out;
  }

  // Re-read, then view. Perception is pull-only for room contents: the server sends
  // incremental BP_CREATE/BP_MOVE for things it already told you about, but never
  // volunteers a fresh list.
  async refresh(opts = {}) {
    const c = this.need();
    await this.pacer.submit('read', () => c.roomContents());
    await c.waitFor({ kinds: ['room-contents'], timeoutMs: 2500 });
    return this.view(opts);
  }

  // BP_PLAYER is the only message that NAMES the room, and its name resource is what
  // lets the world model find the room in the graph. It arrives on entering a room,
  // but after an admin teleport or a reconnect the broker can be holding a stale
  // name, so it is worth asking outright.
  async refreshRoomIdentity() {
    const c = this.need();
    const before = c.evSeq;
    await this.pacer.submit('read', () => c.requestPlayer());
    const observed = await c.waitFor({ since: before, kinds: ['room-entered'], timeoutMs: 2500 });
    const entered = observed.events?.find(event => event.kind === 'room-entered') ?? null;
    return { confirmed: !!entered, entered, timedOut: !!observed.timedOut,
             room_id: c.room?.id ?? null,
             room_num: Number(this.world?.room?.num ?? NaN) };
  }

  // Turn to face a target. Skipping this is the single most common way for an agent's
  // attacks to vanish: TargetWithinSightAndRange (player.kod:4115) rejects anything
  // behind you at distance > 1, and the refusal message is about view, not range, so
  // it reads like a different problem.
  async faceToward(target, { beforePacket = null } = {}) {
    const c = this.need();
    const me = c.self;
    if (!me || !target) return null;
    const dx = target.col - me.col, dy = target.row - me.row;
    if (dx === 0 && dy === 0) return me.degrees;
    // kod angle 0 is east and increases clockwise as rows grow downward, which is
    // exactly what atan2(dy, dx) gives in screen coordinates.
    const deg = ((Math.round(Math.atan2(dy, dx) * 180 / Math.PI)) % 360 + 360) % 360;
    await this.pacer.submit('turn', () => {
      if (typeof beforePacket === 'function') beforePacket('turn');
      return c.face(deg);
    });
    return deg;
  }

  // One paced step, then read back where we ended up. Reading back is not optional:
  // the server never confirms the mover's own move, because Room.SomethingMoved
  // builds the move packet for everyone else in the room and skips the mover.
  // FACE WHERE YOU ARE GOING, AND RUN WHEN IT MATTERS.
  //
  // Neither was being done. Every move went out at speed 18 — USER_WALKING_SPEED
  // exactly — with whatever angle the character happened to be left on, which is a
  // character strolling backwards through a field of groundworms.
  //
  // Running is the right default OUTDOORS and the wrong one indoors: exertion is
  // charged as (speed * 5/6)^2, so it is quadratic, and vigor is what sets the
  // health regeneration rate. Burning it in a town buys nothing; burning it crossing
  // a monster field buys the difference between arriving and not.
  // RUN EVERYWHERE. The previous rule ran only in rooms the spawn index called
  // dangerous, and walked everywhere else — which sounds prudent and is backwards.
  //
  // The spawn index describes where we go to FIGHT. It says nothing about the ground
  // between, and the ground between is where the fleet dies: 20 deaths at the border
  // of the Badlands, 17 of the last 23 travel deaths outbound to a hunting ground.
  // Every one of those was walked at half pace to save a resource that costs 0.18
  // vigor a second — about eleven for a whole minute of sprinting — while a death
  // costs the character its equipment, its position and the rest of the hour.
  //
  // So the gate is affordability, not location. The floor stays at 25 rather than the
  // server's 10 so that arriving somewhere still leaves enough vigor to fight.
  moveSpeed() {
    const c = this.client;
    const vigor = c?.vitals?.()?.vigor?.value ?? 0;
    if (this.walkOnly) return WALK_SPEED;
    if (vigor < RUN_VIGOR_FLOOR) return WALK_SPEED;      // too tired; the server would snap us back
    return RUN_SPEED;
  }

  // STAND UP BEFORE TRYING TO LEAVE THE ROOM.
  //
  // `Player.ResetFlags` (player.kod:1162) sets PFLAG_NO_MOVE, PFLAG_NO_FIGHT and
  // PFLAG_NO_MAGIC together whenever IsResting, and `UserGo` (user.kod:5657) refuses
  // on that flag with "You are unable to go anywhere." — which is 589 of our 700
  // failed hops, and reads in the transit log as the map being shut rather than as
  // the character being sat down.
  //
  // Nothing clears resting by itself, and at least one path sits deliberately: the
  // unarmed branch rests to regain mana and holds it. So the character can be seated
  // for a minute at a time with every exit attempt failing identically.
  //
  // Sent unconditionally rather than guarded on a cached "am I resting" flag, because
  // that flag is exactly the thing that goes stale — the server never announces the
  // rest ending, and a wrong `false` costs a whole journey while a redundant stand
  // costs one packet.
  async standBeforeGo({ shouldCancel = null } = {}) {
    const c = this.need();
    await this.pacer.submit('rest', () => {
      // A refuge decision may be replaced while this command is queued. Its
      // delayed stand must not disturb the replacement's stationary recovery.
      if (!shouldCancel?.()) c.stand();
    });
  }

  // ONE BARE `GO` AT THE SQUARE THE CHARACTER IS ALREADY ON, stood up first.
  //
  // This is what the broker's `act verb=go` means — press the key, here — and it is NOT
  // `leaveViaAny`, which picks an exit and walks to it. The two are different verbs and
  // conflating them would turn "use the door under my feet" into "find me any way out".
  //
  // It exists because the broker could not express it any more. `act verb=go` called
  // `c.go()` directly, and on a keeper-backed session `c` is the proxy, which forwards
  // `standBeforeGo` but has no `go` — so the one crossing path that DID remember to stand
  // up then threw `c.go is not a function`. Every character is keeper-backed, so that path
  // had been dead for as long as the split has existed.
  async rawGo() {
    const c = this.need();
    await this.standBeforeGo();
    await this.pacer.submit('move', () => c.go(), DOOR_SETTLE_MS);
    return { ok: true, sent: 'go' };
  }

  // AND CONFIRM WHERE THE SERVER THINKS WE ARE, ONCE, BEFORE CROSSING OUT.
  //
  // `Room.SomethingTryGo` matches the exit against `piRow`/`piCol` — the SERVER's
  // position, not ours — and its refusal is the same "You are unable to go anywhere."
  // that a seated character gets. Two causes, one message, opposite fixes.
  //
  // Walking is dead-reckoned now, deliberately: the server does not echo a mover's own
  // accepted move, so predicting is the only alternative to a 1.2-5.6s round trip per
  // square. That trade is right in the middle of a room and wrong at its edge — cant-go
  // went from 36% to 52% of all crossings when the resync cap shipped, because a
  // predicted square we never actually reached looks exactly like an exit that does not
  // work.
  //
  // So: one read per HOP, not one per square. That is a single round trip against a
  // whole room crossing, which keeps essentially all of the speed and removes the
  // entire class of failure. It also makes a retry meaningful — `approachSquare` is
  // computed from where we are, so re-planning from a predicted position returns the
  // identical answer forever, which is what a character stuck in a doorway loop is
  // actually doing.
  async confirmPosition({ timeoutMs = 8000 } = {}) {
    const c = this.need();
    this.lastRoomRead = Date.now();
    // There may already be a fire-and-forget room read in flight. Waiting for merely
    // "the next room-contents event" can consume that older snapshot and certify the
    // exact stale position this method was called to correct. The protocol returns
    // these reads in request order, so wait through any older replies until the local
    // ordinal for this request has arrived.
    //
    // A TIMED-OUT READ ANSWERS null, IT DOES NOT THROW. Callers already treat an
    // unknown position as a wrong one — goThrough leans into the doorway in fine units
    // rather than sending a `go` it has no evidence for — and that is the whole design.
    // Throwing here would turn a transient dropped reply into an exception out of the
    // middle of a walk, which is a worse answer than "I do not know where I am".
    const since = c.evSeq;
    const request = await this.pacer.submit('read', () => c.roomContents());
    const t0 = Date.now();
    let cursor = since, fresh = true;
    // BOUNDED IN WALL CLOCK, NOT ONLY PER REPLY. The per-wait timeout below only ends this
    // loop if replies STOP; every reply that arrives for an older request advances `cursor`
    // and sends it round again, so a stream of traffic keeps it spinning while the ordinal
    // it wants never lands. That is not hypothetical — measured on the live fleet, 18 of 21
    // characters sat inside one keeper pass for 300-1090s and CLIMBING, completing zero
    // passes, at ~38% CPU. Low CPU is the tell: they were not computing, they were waiting
    // 2s at a time, for ever. The board said "travelling" throughout and nobody moved.
    const CONFIRM_DEADLINE_MS = Math.max(1, Math.min(8000, Number(timeoutMs) || 8000));
    while ((c.roomContentsReceived ?? request) < request) {
      if (Date.now() - t0 >= CONFIRM_DEADLINE_MS) { fresh = false; break; }
      const reply = await c.waitFor({ since: cursor, kinds: ['room-contents'],
        timeoutMs: Math.min(2000, Math.max(1, CONFIRM_DEADLINE_MS - (Date.now() - t0))) });
      if (reply.timedOut) { fresh = false; break; }
      cursor = reply.seq;
    }
    Pacer.note('confirm_position', 'blocked', Date.now() - t0);
    if (!fresh) {
      // RETIRE WHAT WE JUST GAVE UP ON, or this call has poisoned every future one.
      //
      // `request` is an ordinal and the wait above is `received >= request`. Returning null
      // without retiring leaves the requested side one ahead for the rest of the session,
      // so the NEXT confirm asks for a higher ordinal that is also unreachable, and so on
      // forever. Measured: two characters, 1,180 consecutive `position_confirmation_timeout`
      // over four and a half hours, while fresh keepers in the same room confirmed in
      // 345ms. The room was never the problem; this line was.
      const lost = c.retireRoomContents?.(request) ?? 0;
      if (lost) this.log?.(`confirmPosition gave up on ${lost} room-contents reply(ies); ` +
                           `retired them so the next read can succeed`);
      return null;
    }
    this.releaseConfirmedPassage?.();
    return c.self ? { col: c.self.col, row: c.self.row } : null;
  }

  async confirmFinePosition({timeoutMs=3000}={}) {
    const client=this.client,roomObjectId=client?.room?.id;
    if(!client||client.state!=='game'||roomObjectId==null)return null;
    const read=await this.confirmPosition({timeoutMs});
    const pose=client.self;
    if(!read||this.client!==client||client.state!=='game'||client.room?.id!==roomObjectId||!pose||pose.predicted||
       ![pose.x,pose.y,pose.row,pose.col].every(Number.isFinite))return null;
    const observed={id:pose.id,x:pose.x,y:pose.y,row:pose.row,col:pose.col,room_object_id:roomObjectId,at:Date.now()};
    rememberRefugePosition(this,observed);return observed;
  }

  // "I DO NOT KNOW WHERE I AM" IS A QUESTION, NOT A VERDICT.
  //
  // `client.self` is `room.objects.get(selfId)`, so it is undefined whenever our own object
  // is not in the room map — and that is the ORDINARY state for a moment after a room is
  // rebuilt, not a fault. A boundary crossing brings a fresh BP_PLAYER, the client rebuilds
  // the room, and our own id is genuinely absent until the contents land. `step` deliberately
  // does not await that read, because nothing in the NEXT step needs it.
  //
  // So every site that treated the gap as terminal was abandoning a whole journey over a
  // reply that was milliseconds away. Measured on a 21-character run to Castle Victoria,
  // with the routes and the anchors both since proven correct: 47 of 51 hop failures were
  // `own_position_unknown`, 17 of 21 characters ended their journey on one, and NOBODY
  // DIED. The fleet was not killed and was not walled in — it stopped knowing where it was
  // and gave up.
  //
  // THIS RELAXES NO COLLISION, which is the objection to answer before believing it is
  // safe. It re-reads our own COORDINATES, which is the one thing the server is
  // authoritative about for a user — `UserMove` takes whatever we send — and every wall
  // test still runs against the baked geometry exactly as before. A walker that knows where
  // it is enforces the walls BETTER than one that does not; the failure mode being fixed is
  // a walker that gives up, never one that walks through something.
  //
  // Bounded and honest: `confirmPosition` already carries its own 8s deadline and answers
  // null rather than throwing, so a server that has genuinely gone quiet still ends the walk
  // — just with the same verdict as before instead of one taken prematurely.
  // AND THE READ THAT FIXES IT IS RE-IDENTIFY, NOT RE-READ. THIS IS THE WHOLE BUG.
  //
  // The first version of this asked `confirmPosition` — a fresh room-contents read — and it
  // did not help at all, because the thing that was wrong was not the room. `self` is
  // `room.objects.get(selfId)`, and it was `selfId` that had gone bad:
  //
  //   the broker's cached id for shadow01 ... 7454
  //   the server's actual id for Aaaa ....... 7424
  //   and 7424 was IN the room list .......... 7410,7375,7340,7347,7312,7424,3500
  //
  // THE SERVER RENUMBERS OBJECTS WHEN IT GARBAGE-COLLECTS, WHICH IT DOES ON EVERY SAVE, and
  // `[Auto] SavePeriod` here is fifteen minutes. So a save silently invalidates every cached
  // id at once — which is exactly what a whole fleet freezing in the same instant looks
  // like, with the server perfectly healthy and nobody dying. Re-reading the room can never
  // fix that: the new contents are keyed by the NEW id, and we go on asking for the old one.
  //
  // BP_SEND_PLAYER is the cure: the server answers with BP_PLAYER, whose handler assigns
  // `this.selfId = p.id` and then clears and re-requests the room contents. One packet
  // re-establishes who we are.
  //
  // AND IT WAS SENT AS A FREE VARIABLE THAT DOES NOT EXIST IN THIS FILE. The first version
  // of this said "the cure already existed" and wrote `c.send(BP_SEND_PLAYER)`. There is no
  // such binding here — the constants live on `BP` in m59-client.mjs and this module never
  // imports them — so both call sites threw ReferenceError the moment they were reached,
  // and the OTHER one, `refreshRoomIdentity`, had been shipped that way since the initial
  // commit. Measured live on the arena server, 2026-08-20: Aaaa walked Tos -> 586, the
  // server had renumbered it 7420 -> 7400, `look` reported "not present in room contents
  // yet" for four minutes, and the journey ended in `own_position_unknown` with the
  // recovery path unable to send its packet. It is `c.requestPlayer()` now, because a
  // method that does not exist fails at load and a free variable fails only when the world
  // has already gone wrong — which is exactly when a recovery path runs.
  //
  // Order matters. Re-identify FIRST, then refresh the room — the reverse repopulates the
  // object map and then looks up the stale key in it, which is the failure this replaces.
  async selfOrResync({ tries = 2 } = {}) {
    const c = this.need();
    if (c.self) return c.self;
    for (let i = 0; i < tries && !c.self; i++) {
      await this.pacer.submit('read', () => c.requestPlayer());
      // Polled rather than waited on an event kind, because the useful signal is the
      // FIELD appearing and a bounded poll cannot starve on a reply that never comes.
      // BP_PLAYER's own handler re-requests the contents, so what this waits for is the
      // new id and the list that carries it, not just the id.
      for (let w = 0; w < 20 && !c.self; w++)
        await new Promise(r => setTimeout(r, 100));
      if (c.self) break;
      // A new id still needs a room map that contains it.
      await this.confirmPosition();
    }
    return c.self ?? null;
  }

  // COORDINATE CONTRACT: `(x,y)` is a fine point in 64-units-per-square kod wire space.
  // A FALL IS PLANNED IN FALL MODE AND MUST BE ATTEMPTED IN FALL MODE — see `fall` below.
  // `landed` asks what the answer is once the body's own fall is over. A question only: no packet
  // is ever sent on it (waitForHeight in m59-session-walk.mjs).
  validateFineTarget(x, y, { slide = false, fall = false, timedFall = false, landed = false } = {}) {
    const c = this.need();
    const geo = this.world.geometry;
    const me = c.self;
    if (!me) return { available: false, moved: false, blocked: true,
                      reason: 'own_position_unknown' };
    if (!geo?.traceFineMoveClient) return {
      available: false, moved: false, blocked: true,
      reason: 'collision_geometry_unavailable',
      note: 'this room has no locally validated BSP collision geometry',
    };
    // BOUNDED, AND THE BOUND IS THE WHOLE FIX. This refusal is correct while a sector or
    // wall program is in flight — the stock client mutates its BSP on those packets and we
    // cannot. It was NOT correct for ever: the flag is cleared only by BP_PLAYER, which
    // arrives on a room change, and changing rooms needs the movement this refuses. Any
    // room that animates became a cage, and three characters were in one inside ten
    // minutes. `until` is stamped by the client; a legacy record without one still blocks,
    // which is the safe reading of "we do not know when this ends".
    //
    // Pure on purpose: m59-collision-test lifts this method out by text, so this may use
    // nothing but `this`, the injected dependencies and built-ins.
    // AND SCOPED TO THE SECTOR THAT MOVED, WHICH IS THE SECOND HALF OF THE SAME FIX.
    //
    // Bounding the refusal in TIME stopped a room being a permanent cage only while the
    // animation is rare. The Temple of Qor door in room 598 cycles faster than the 8s
    // window, so every packet re-armed the block and the bound never expired: reproduced
    // with the character claimed so nothing else could steer it, six attempts across
    // seventy seconds, never moved one square. The operator had already named that room as
    // THE exception to "the geometry does not change day to day".
    //
    // The refusal was always wider than its own justification. This file's note says it:
    // after the animation "the walls are still where the bake says — only sector HEIGHTS
    // can have shifted". One sector moved; the rest of the room is exactly as baked. So
    // refuse a move that STARTS OR ENDS in that sector, and let the rest of the room walk.
    //
    // `sector` absent means we could not tell which — a short packet, or a wall program
    // rather than a sector one — and that reads as "we do not know", so the whole room is
    // still refused. Same safe reading `until == null` already gets.
    const invalidated = c.room.collisionInvalidated;
    if (invalidated && (invalidated.until == null || Date.now() < invalidated.until)) {
      let touches = true, narrowed = false, sectorIndices = null;
      if (Number.isInteger(invalidated.sector) && typeof geo.leafAtClient === 'function') {
        // BP_SECTOR_MOVE names a server tag, not leaf.sectorNum's 1-based BSP
        // index. In room 598 tag 1 is BSP sector 114 (the Qor door), not sector 1.
        // Older compact bakes omitted tags; they cannot establish a narrow scope.
        sectorIndices = invalidated.sectorIndices ?? geo.sectorIndicesForServerId?.(invalidated.sector) ?? null;
        narrowed = Array.isArray(sectorIndices);
        const scale0 = CLIENT_FINENESS / KOD_FINENESS;
        const wx = Number.isFinite(me.x) ? me.x : me.col * KOD_FINENESS + (KOD_FINENESS >> 1);
        const wy = Number.isFinite(me.y) ? me.y : me.row * KOD_FINENESS + (KOD_FINENESS >> 1);
        const inSector = (cx, cy) => {
          const leaf = geo.leafAtClient(cx, cy);
          return leaf != null && sectorIndices.includes(leaf.sectorNum - 1);
        };
        if (narrowed) touches = inSector((wx - KOD_FINENESS) * scale0, (wy - KOD_FINENESS) * scale0)
                            || inSector((x - KOD_FINENESS) * scale0, (y - KOD_FINENESS) * scale0);
      }
      // A ROOM WE HAVE DECLARED TO BE PERMANENTLY IN MOTION DOES NOT GET TO CAGE US.
      //
      // Everywhere else, a record that does not name its sector reads as "we do not know
      // which part moved, so refuse the whole room" — the safe reading, and the right one
      // when a room is not supposed to change at all. In the Cragged Mountains, the Arena
      // of Kraanan, Castle Brax and North Barloque it is not caution, it is a cage: those
      // rooms are ALWAYS animating, so the unnarrowed record is permanent and the character
      // can never leave. See m59-mutable.mjs for the list and for the failure direction.
      //
      // Only the UNNARROWED case is relaxed. When the packet names its sector the ordinary
      // narrowing still applies and still refuses a move that really does cross the part
      // that moved, in these rooms exactly as in every other — which is the whole of "do
      // not care about the change unless you are travelling through it".
      if (touches && !Number.isInteger(invalidated.sector) && isMutableGeometry(c.room.id)) {
        touches = false;
      }
      // A SECTOR WITHIN A STEP OF WHERE IT IS GOING IS WHERE IT IS GOING.
      //
      // The refusal exists because our geometry takes the packet's DESTINATION height the
      // moment it arrives, while the stock client animates the sector there; mid-flight the
      // two disagree, and a step judged against the destination is not the step the client
      // would allow. But the disagreement is only ever the sector's REMAINING travel, which
      // the packet tells us (from, height, speed, at). Once that is within the client's own
      // step limit (MAX_STEP_HEIGHT, move.c), the destination geometry is the step the client
      // would judge, so the ordinary trace below decides it -- exactly as for a settled sector.
      //
      // Why it matters: a lift is ridden WHILE it moves. 703's bridge platforms reach the bank
      // 9.6 s after the word and start back up at 10.0 s, so a body that may not step until the
      // animation has finished can never board one (2026-11-16: Bad Polly and Rizzo, the lift
      // called four times each, never left the bank). What stays refused: any sector still more
      // than a step from its destination, and every record that does not say where it started,
      // how fast it moves or which sector it is.
      if (touches && narrowed && Number.isFinite(invalidated.height) && Number.isFinite(invalidated.from)
          && Number(invalidated.speed) > 0 && Number.isFinite(invalidated.at)) {
        const travel = Math.abs(invalidated.height - invalidated.from);
        const remaining = Math.max(0, travel - Number(invalidated.speed) * Math.max(0, Date.now() - invalidated.at) / 1000);
        if (remaining * (CLIENT_FINENESS / KOD_FINENESS) <= MAX_STEP_HEIGHT) touches = false;
      }
      if (touches) return {
        available: false, moved: false, blocked: true,
        reason: 'collision_geometry_changed',
        // THE EVIDENCE, NOT JUST THE REFUSAL. This block has already been narrowed once —
        // the Temple of Qor door in 598 cycles faster than the 8s window, so an
        // unnarrowed record caged anything standing in the Cragged Mountains. It is
        // firing again on the Tos -> Castle Victoria road, seven refusals in thirty-five
        // seconds, and from outside the process there is no way to tell WHICH of the two
        // reasons applies: the moving sector really is on our path, or the packet arrived
        // short so `sector` is null and the whole room is being refused again. Those want
        // opposite fixes, so the refusal now says which.
        animation: {
          sector: Number.isInteger(invalidated.sector) ? invalidated.sector : null,
          narrowed,
          sector_indices: sectorIndices,
          sector_identity_missing: Number.isInteger(invalidated.sector) && !narrowed,
          kind: invalidated.kind ?? null,
          // How long this record still has to run, so a caller can tell "it will clear in
          // 200ms" from "this has been re-armed continuously for a minute".
          expires_in_ms: invalidated.until == null ? null : Math.max(0, invalidated.until - Date.now()),
          armed_ms_ago: invalidated.at ? Date.now() - invalidated.at : null,
        },
        note: `${invalidated.kind} changed live room geometry` +
              (Number.isInteger(invalidated.sector) ? ` in sector ${invalidated.sector}` : '') +
              '; movement is fail-closed until that animation finishes or the room is re-entered',
      };
    }
    const roomSecurity = c.room.security;
    if (!Number.isInteger(roomSecurity) || !Number.isInteger(geo.security)) return {
      available: false, moved: false, blocked: true, reason: 'room_security_unknown',
      note: 'cannot bind baked collision geometry to the room version announced by the server',
    };
    // PURE, AND IT HAS TO STAY PURE. m59-collision-test.mjs lifts this method out of this
    // file by text and evals it, because the broker cannot be imported without taking the
    // fleet lock — so anything this function CALLS must also exist in that scope. The
    // evidence for the drift record is returned instead, and the caller writes it down.
    if ((roomSecurity & 0x0fffffff) !== (geo.security & 0x0fffffff)) {
      // In the keeper process, the baked .roo may be stale relative
      // to the server's room version. The geometry is still usable
      // for collision — the mismatch means the .roo needs re-baking,
      // not that movement should be blocked. Log the drift and
      // proceed with the available geometry.
      if (process.env.M59_KEEPER) {
        if (process.env.M59_DEBUG_DRIFT)
          console.error(`[drift] ${this.name ?? '?'} room geometry mismatch: live=${roomSecurity >>> 0} baked=${geo.security >>> 0}`);
        // Fall through and use the geometry anyway
      } else {
        return { available: false, moved: false, blocked: true, reason: 'room_geometry_mismatch',
                 // THE ROOM NUMBER IS WHAT A READER MEANS BY `room`; the object id goes under
                 // its own name. See tools/m59-roomref.mjs.
                 drift: { room: this.world?.room?.num ?? null, room_object_id: c.room.id,
                          live: roomSecurity >>> 0, baked: geo.security >>> 0 },
                 note: 'the server announced a different .roo security value; refresh collision geometry' };
      }
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)
        || x < 0 || x > 0xffff || y < 0 || y > 0xffff) return {
      available: false, moved: false, blocked: true, reason: 'invalid_move_target',
    };
    const scale = CLIENT_FINENESS / KOD_FINENESS;
    // Wire coordinates carry a +64 bias. The official client's ExtractCoordinates
    // subtracts it before entering 0-based 1024-unit BSP space, and RequestMove adds
    // it back. Keeping raw wire coordinates elsewhere is intentional; convert only
    // at this collision boundary.
    const toClient = value => (value - KOD_FINENESS) * scale;
    const toProtocol = (value, fromValue) => {
      const wire = value / scale + KOD_FINENESS;
      if (value > fromValue) return Math.floor(wire + 1e-9);
      if (value < fromValue) return Math.ceil(wire - 1e-9);
      return Math.round(wire);
    };
    const fromWireX = Number.isFinite(me.x) ? me.x : me.col * KOD_FINENESS + (KOD_FINENESS >> 1);
    const fromWireY = Number.isFinite(me.y) ? me.y : me.row * KOD_FINENESS + (KOD_FINENESS >> 1);
    const fromX = toClient(fromWireX), fromY = toClient(fromWireY);
    // A FLEET-MATE WE ALREADY OVERLAP IS LEFT OUT (overlapExempt, m59-roo.mjs): two of ours
    // stacked in a corner otherwise freeze each other -- Pepe and Statler, Limping Toad r3c1,
    // 2026-10-03. Everyone else's body keeps the client's rule in full.
    const isOurs = object => (object.flags & OF.PLAYER) !== 0
      && isFleetmate(c.rsc?.get?.(object.nameRsc) ?? null);
    const obstacles = [...c.room.objects.values()]
      .filter(object => object.id !== c.selfId && blocksMovement(object.flags ?? 0)
        && Number.isFinite(object.x) && Number.isFinite(object.y))
      .map(object => ({ id: object.id, x: toClient(object.x), y: toClient(object.y), ours: isOurs(object) }))
      .filter(o => !overlapExempt({ obstacle: o, fromX, fromY, isOurs: o.ours }));
    const vertical = this.collisionVertical;
    const now = Date.now();
    const motionZ = landed ? null : verticalMotionRange(vertical,c.room.id,now);
    if (vertical && !landed && (!motionZ || vertical.roomId !== c.room.id)) this.collisionVertical = null;
    // THE ROUTER PROVES A FALL WITH ONE PREDICATE AND THE MOVER ATTEMPTED IT WITH ANOTHER.
    // THAT IS THE WHOLE OF THE MOUNTAIN ROOMS.
    //
    // `fallTargets` offers a two-or-three square drop only after proving it:
    // `traceFineMoveClient(from, to, { slide: false, fall: true })` must ARRIVE. The mover
    // then sent the same two squares WITHOUT the flag, and the walk-mode trace refuses it —
    // measured in room 578, the step 45,16 -> 43,16 that begins every failing crossing:
    //
    //     { slide: false, fall: true }   arrived
    //     { slide: false }               blocked by wall 669
    //     { slide: true }                blocked by wall 669, slid sideways
    //
    // So the router planned a ledge the mover could not leave, the body slid along the
    // cliff instead, and the walker replanned into the same ledge. Every room on the
    // Castle Victoria road that crosses at exactly the theoretical minimum has ZERO jumps
    // in its plan; every room that fails has them, and the first deviation is always the
    // first jump. This is the repository's own rule — the router must plan on the map the
    // mover enforces — broken for exactly one kind of step.
    const traceOptions = {
      slide, fall, timedFall:fall && timedFall, obstacles,
      roomFlags: c.room.flags ?? 0,
      overrideDepths: c.room.overrideDepths ?? null,
      motionZ,
    };
    let requestedTrace = geo.traceFineMoveClient(fromX, fromY, toClient(x), toClient(y), traceOptions);

    // A TRACE FROM NOWHERE ANSWERS NOTHING, AND REFUSING ON IT IS A CAGE.
    //
    // `traceFineMoveClient` tests the leaf under the ORIGIN before it tests a single wall,
    // and answers `start_has_no_floor` when there is none. That refusal is about where we
    // ARE, not about where we are going — so it is identical for every heading, and the
    // fan in `walkFine` tries nine of them, at four reaches, and gets it thirty-six times.
    // Measured offline against room 587's real geometry: from the centre of square 2,4 the
    // walk to the west exit fails with `blocked — every heading refused` having sent
    // ZERO PACKETS, while from three of the surrounding squares — and from the parts of
    // 2,4 that do have floor, 21 of 64 points sampled — the identical call arrives in
    // three or four packets. A character whose position reads as such a point cannot move
    // by any path this file owns: `walkTo`'s off-grid recovery routes through here too,
    // which is why it reports `could not step back onto solid ground`.
    //
    // The server has no opinion about any of this. It does not validate player movement at
    // all — `ReqSomethingMoved` is bypassed for users — so the only thing holding the
    // character still is our own check, applied from an origin the check itself calls
    // invalid. That is the definition of failing closed on no information.
    //
    // SO: WHEN THE ORIGIN HAS NO FLOOR, THE DESTINATION DECIDES. Narrowly, and every
    // clause is load-bearing:
    //
    //   * only for `start_has_no_floor` — a wall between here and there is still a wall,
    //     and every other refusal is about the journey rather than the origin;
    //   * the destination must itself be standable, checked by the same BSP that just
    //     refused, so this can only ever move a character ONTO valid floor;
    //   * at most one square, so it is a recovery step and not a licence to cross a room;
    //   * and it is reported as `recovered_from_no_floor`, because a move nothing
    //     validated must be visible to whatever reads the result.
    //
    // This cannot widen what the fleet may traverse: the reachable set is unchanged for
    // every character standing anywhere the trace can start from. It only restores the
    // ability to leave a square the model cannot reason about — which the game plainly
    // allows, because a person walks off those squares without noticing they exist.
    let recovered = null;
    // The recovery radius is 3 cells (3×KOD_FINENESS) rather than 1, because
    // some rooms (e.g. the Twisted Wood, room 587) have coarse-grid pockets
    // where the character's position and several surrounding cells are all
    // marked unwalkable, but the server allows the character to stand there.
    // The nearest walkable square can be 2-3 cells away.
    const NO_FLOOR_RECOVERY_RADIUS = 3 * KOD_FINENESS;
    if (!timedFall && requestedTrace.reason === 'start_has_no_floor'
        && Math.abs(x - fromWireX) <= NO_FLOOR_RECOVERY_RADIUS
        && Math.abs(y - fromWireY) <= NO_FLOOR_RECOVERY_RADIUS
        && geo.leafAtClient(toClient(x), toClient(y))) {
      recovered = { from: { x: fromWireX, y: fromWireY } };
      requestedTrace = { available: true, moved: true, arrived: true, blocked: false,
                         slid: false, x: toClient(x), y: toClient(y),
                         reason: 'recovered_from_no_floor' };
    }
    if (!requestedTrace.available) return requestedTrace;
    if (!requestedTrace.moved) return requestedTrace;

    // Protocol coordinates are integer KOD units. Quantize toward the starting point,
    // then require that exact integer endpoint to be reachable. A trace can clip at a
    // leaf/headroom edge as well as a wall; wall-radius padding alone is not enough.
    let quantizedX = toProtocol(requestedTrace.x, fromX);
    let quantizedY = toProtocol(requestedTrace.y, fromY);
    let trace = null;
    // THE QUANTIZER RE-TRACES FROM THE SAME ORIGIN, so a recovery has to carry through it
    // or it is undone one line later — the loop below would ask the identical question,
    // get `start_has_no_floor` again, and refuse. The endpoint is already an exact integer
    // wire coordinate (it is the caller's own target, checked for floor above), so there
    // is nothing left for the quantizer to converge on.
    if (recovered) {
      quantizedX = Math.round(x); quantizedY = Math.round(y);
      trace = { ...requestedTrace, arrived: true };
    }
    for (let attempt = 0; !recovered && attempt < 8; attempt++) {
      trace = geo.traceFineMoveClient(fromX, fromY, toClient(quantizedX), toClient(quantizedY),
        traceOptions);
      if (!trace.available) return trace;
      if (trace.arrived) break;
      if (!trace.moved) return trace;
      const nextX = toProtocol(trace.x, fromX), nextY = toProtocol(trace.y, fromY);
      if (nextX === quantizedX && nextY === quantizedY) return {
        ...trace, moved: false, reason: trace.reason ?? 'geometry_blocked',
        note: 'no collision-safe integer protocol endpoint was available',
      };
      quantizedX = nextX; quantizedY = nextY;
    }
    if (!trace?.arrived) return { ...trace, moved: false,
      reason: trace?.reason ?? 'geometry_blocked',
      note: 'collision-safe protocol quantization did not converge' };
    if (!Number.isInteger(quantizedX) || !Number.isInteger(quantizedY)
        || quantizedX < 0 || quantizedX > 0xffff || quantizedY < 0 || quantizedY > 0xffff)
      return { available: false, moved: false, blocked: true, reason: 'invalid_move_target' };
    return {
      ...trace,
      target: { x: quantizedX, y: quantizedY },
      requested: { x: Math.round(x), y: Math.round(y) },
      // The verifier must replay the same geometry question the sender answered. These
      // options are live packet-bound evidence (moving objects, room flags and vertical
      // state), not defaults that can be reconstructed honestly after the run.
      trace_options: traceOptions,
      blocked: requestedTrace.blocked || trace.blocked,
      slid: requestedTrace.slid || trace.slid,
      reason: trace.reason ?? requestedTrace.reason,
      // Quantizing a clipped endpoint can produce a clear shorter trace. The
      // original collision still explains the refusal and owns its blocker ID.
      ...((trace.objectId??requestedTrace.objectId)==null?{}:{objectId:trace.objectId??requestedTrace.objectId}),
    };
  }

  // OUTSIDE queueValidatedMove ON PURPOSE. The collision suite lifts that queue method out
  // of this module as source text; a module-scope tracer call inside it becomes an undefined
  // free identifier in the isolated test. The queue therefore calls this instance method,
  // while this non-lifted boundary owns the import and the schema.
  //
  // This is invoked only AFTER M59Client.moveTo returns from its synchronous socket write.
  // If moveTo throws, no `sent:true` row is emitted. Conversely, a diagnostic failure after
  // a successful send must never make the queue claim the packet was refused.
  recordValidatedWireMove({ client, roomId, from, requested, to, speed,
                            slide = false, fall = false, offMap = false, validation }) {
    try {
      traceWireMove({
        agent: this.name,
        roomNum: this.world?.room?.num ?? null,
        roomId,
        liveSecurity: client?.room?.security ?? null,
        bakedSecurity: this.world?.geometry?.security ?? null,
        from,
        requested,
        to,
        speed,
        slide,
        fall,
        offMap,
        traceOptions: offMap ? null : validation?.trace_options ?? null,
        validation,
      });
    } catch {
      // A trace is evidence, never movement authority. The packet is already on the socket;
      // throwing here would falsely report it as unsent and could cause a duplicate retry.
    }
  }

  // The keeper and explicit exit fallback deliberately bypass sender geometry. They are
  // still real synchronous socket writes, so omitting them would make an unsafe capture
  // look like a complete validated proof. This separate boundary makes it impossible for
  // either path to accidentally inherit the validated row shape above.
  recordUnsafeWireMove({ client, roomId, from, requested, to, speed,
                         offMap = false, unsafeReason, priorValidation = null }) {
    try {
      traceUnsafeWireMove({
        agent: this.name,
        roomNum: this.world?.room?.num ?? null,
        roomId,
        liveSecurity: client?.room?.security ?? null,
        bakedSecurity: this.world?.geometry?.security ?? null,
        from,
        requested,
        to,
        speed,
        slide: false,
        fall: false,
        offMap,
        unsafeReason,
        priorValidation,
      });
    } catch {
      // The packet has already left. A trace failure cannot turn it into an unsent move or
      // cause the caller to retry a deliberately unvalidated packet.
    }
  }

  // COORDINATE CONTRACT: `(x,y)` is a fine point in kod wire units, not a grid tuple.
  async queueValidatedMove(x, y, { speed = 18, slide = true, fall = false, timedFall = false, beforeMutation = null, targetGuard = null,
                                    minGap = MOVE_INTERVAL_MS, expectedRoomId = null,
                                    offMap = false, unclipped = false, maxDeviation = null } = {}) {
    const c = this.need();
    const submitMove=async fn=>{
      const result=await this.pacer.submit('move',fn,minGap);
      return result?.held?{sent:false,validation:{available:false,moved:false,blocked:false,
        reason:'casting_hold',hold:result}}:result;
    };
    const roomId = expectedRoomId ?? c.room.id;
    if (c.room.id !== roomId) return { sent: false, validation: {
      available: false, moved: false, blocked: true, reason: 'room_changed_before_move',
    } };

    // OFF THE MAP IS A LEGAL DESTINATION, AND IT STILL NEEDS AN ATOMIC LOCAL PROOF.
    //
    // One move in the whole client deliberately targets a square that does not exist:
    // the outward step past a room boundary, which is the ONLY thing that reaches
    // `Room.SomethingMoved`'s `new_col < 1` branch and therefore the only thing that
    // triggers StandardLeaveDir (room.kod:2232-2258). `RoomGeometry` explicitly models
    // those minimum outside coordinates: a baked edge candidate exists only when its
    // inside-to-outside, no-slide trace arrives.
    //
    // `UserMove` BYPASSES
    // `ReqSomethingMoved` for users — room.kod's own comment is "already been checked by
    // client (HAHA!)" — so the proof is repeated synchronously from the live position
    // inside the paced callback. Proximity to a candidate is only a precondition; the exact
    // packet must also arrive through BSP geometry with no slide before it can be sent.
    //
    // It is opt-in per call and used by the ordinary edge path. The explicitly unvalidated
    // diagnostic fallback is separate and disabled by default. NO BREADCRUMB IS RECORDED:
    // the escape logic replays crumbs in reverse and its whole safety argument is that every
    // crumb was a move the validator accepted, so a crumb pointing off the map would let it
    // "undo" its way through a wall.
    if (offMap) {
      const target = { x: Math.round(x), y: Math.round(y) };
      return submitMove(() => {
        if (c.room.id !== roomId) return { sent: false, validation: {
          available: false, moved: false, blocked: true, reason: 'room_changed_before_move' } };
        const observed = c.self;
        if (!observed) return { sent: false, validation: {
          available: false, moved: false, blocked: true, reason: 'own position unknown' } };
        if (typeof beforeMutation === 'function') beforeMutation('move', { x, y });
        // The hook records mutation authority and may synchronously change session state.
        // Re-read both the room and position after it; no callback or await occurs between
        // the proof below and `moveTo`.
        if (c.room.id !== roomId) return { sent: false, validation: {
          available: false, moved: false, blocked: true, reason: 'room_changed_before_move' } };
        const before = c.self
          ? { x: c.self.x, y: c.self.y, col: c.self.col, row: c.self.row }
          : null;
        if (!before) return { sent: false, validation: {
          available: false, moved: false, blocked: true, reason: 'own position unknown' } };
        // This is the authority check, not merely a caller preflight. Pacing can delay the
        // callback while combat or dead reckoning changes `c.self`; approving the earlier
        // position and sending from the later one would reopen the wall bypass this guard
        // exists to close.
        if (typeof offMap !== 'object'
            || !atEdgeOpening(before, offMap.opening, offMap.direction))
          return { sent: false, validation: {
            available: false, moved: false, blocked: true, reason: 'not_at_edge_opening',
            note: 'the live send position is not at the BSP-proved boundary opening',
          } };
        // Prove the ACTUAL packet from the ACTUAL live origin. The baked candidate proves
        // opening -> outside, but a diagonally offset body could otherwise cut a corner on
        // its way there. `slide:false` must reach this exact integer endpoint; clipped,
        // recovered-from-no-floor, or merely-near results are not movement authority.
        const validation = this.validateFineTarget(target.x, target.y,
          { slide: false, fall: false });
        if (validation?.drift) noteGeometryDrift(this, validation.drift);
        const exact = validation?.target?.x === target.x && validation?.target?.y === target.y;
        if (!validation?.available || !validation?.moved || !validation?.arrived
            || validation?.blocked || validation?.reason === 'recovered_from_no_floor' || !exact)
          return { sent: false, validation: {
            ...validation, moved: false, blocked: true,
            reason: validation?.reason ?? 'off_map_path_unproved',
            note: validation?.note ??
              'the complete live path through the baked opening did not validate exactly',
          } };
        const sentValidation = { ...validation, available: true, moved: true, blocked: false,
                                 offMap: true, target };
        const eventSeq = c.evSeq;
        const hazard = this.groundEffectBlock?.(before, target);
        if (hazard) return { sent: false, validation: hazard };
        c.moveTo(target.x, target.y, speed, roomId);
        this.recordValidatedWireMove?.({
          client: c, roomId,
          from: { x: before.x, y: before.y },
          requested: target,
          to: target,
          speed,
          slide: false,
          fall: false,
          offMap: true,
          validation: sentValidation,
        });
        return { sent: true, roomId, eventSeq, before, target,
                 validation: sentValidation };
      });
    }

    // Ordinary route steps may slide a little; a large predicted miss is not
    // progress. Recheck inside the paced callback as well as before waiting.
    const deviationRefusal = validation => {
      if (validation?.reason==='object_blocked' || timedFall || !Number.isFinite(maxDeviation) || !validation?.available || !validation.target) return null;
      const error = Math.hypot(validation.target.x - x, validation.target.y - y);
      if (!(error > maxDeviation)) return null;
      return {sent:false,validation:{...validation,moved:false,blocked:true,reason:'movement_deviation',
        deviation:{phase:'predicted',requested:{x,y,row:Math.floor(y/64),col:Math.floor(x/64)},
          predicted:{...validation.target},error_units:error,tolerance_units:maxDeviation,
          geometry:{reason:validation.reason??null,blocked:!!validation.blocked,slid:!!validation.slid,wall_index:validation.wallIndex??null},
          from:c.self?{x:c.self.x,y:c.self.y,row:c.self.row,col:c.self.col}:null}}};
    };
    let initial = this.validateFineTarget(x, y, { slide, fall, timedFall });
    if (!fall && initial?.reason === 'geometry_blocked') {
      const height = await this.waitForHeight?.(x, y, { slide, roomId });
      // Somebody else moved the body, or ended the order, while it waited: this move is stale.
      if (height === 'stale') return { sent: false, validation: {
        available: false, moved: false, blocked: true, reason: 'movement_cancelled' } };
      if (height) initial = this.validateFineTarget(x, y, { slide, fall, timedFall });
    }
    const initialDeviation = deviationRefusal(initial); if (initialDeviation) return initialDeviation;
    if(unclipped && (initial.blocked || initial.target?.x!==Math.round(x) || initial.target?.y!==Math.round(y)))
      return {sent:false,validation:{...initial,moved:false,blocked:true,reason:initial.reason??'exact_move_refused'}};
    // WRITE DOWN THAT PROD MOVED. Otherwise a drifted room is only ever visible as a move
    // that did not happen — and the baked map is evidence about somebody else's server,
    // which can be patched without telling us.
    if (initial?.drift) noteGeometryDrift(this, initial.drift);
    if (!initial.available || !initial.moved || !initial.target)
      return { sent: false, validation: initial };
    // A timed fall includes waiting at an overhang while gravity lowers the body.
    // Pay that simulated time, then repeat the proof against the live scene.
    const fallDelayMs = timedFall ? initial.fall_motion?.elapsed_ms ?? 0 : 0;
    if (fallDelayMs > 0) await new Promise(resolve => setTimeout(resolve, fallDelayMs));
    return submitMove(() => {
      // Pacing can delay this callback while an asynchronous room entry, teleport,
      // or older room read changes the world beneath it. Bind the packet to the room
      // it was requested in and recompute from the live start immediately before send.
      if (c.room.id !== roomId) return { sent: false, validation: {
        available: false, moved: false, blocked: true, reason: 'room_changed_before_move',
      } };
      const validation = this.validateFineTarget(x, y, { slide, fall, timedFall });
      const pacedDeviation = deviationRefusal(validation); if (pacedDeviation) return pacedDeviation;
      if(unclipped && (validation.blocked || validation.target?.x!==Math.round(x) || validation.target?.y!==Math.round(y)))
        return {sent:false,validation:{...validation,moved:false,blocked:true,reason:validation.reason??'exact_move_refused'}};
      if (timedFall && (validation.fall_motion?.elapsed_ms ?? Infinity) > fallDelayMs)
        return { sent:false, validation:{...validation,moved:false,reason:'fall_changed_before_send'} };
      if (validation?.drift) noteGeometryDrift(this, validation.drift);
      const before = c.self ? { x: c.self.x, y: c.self.y, col: c.self.col, row: c.self.row } : null;
      if (!validation.available || !validation.moved || !validation.target || !before)
        return { sent: false, validation };
      if (validation.target.x === before.x && validation.target.y === before.y)
        return { sent: false, validation: { ...validation, moved: false } };
      if (typeof beforeMutation === 'function' && beforeMutation('move', { x, y })===false)
        return {sent:false,validation:{available:false,moved:false,blocked:true,reason:'movement_cancelled'}};
      const hazard = this.groundEffectBlock?.(c.self, validation.target);
      if (hazard) return { sent: false, validation: hazard };
      // A paced body slide may differ from the walker's earlier shelf prediction.
      // Refuse its resolved endpoint before acquiring passage admission for an unsent move.
      const targetRefusal = typeof targetGuard === 'function' ? targetGuard({from:before,to:validation.target,validation}) : null;
      if(targetRefusal)return {sent:false,validation:{...validation,...targetRefusal,moved:false,blocked:true}};
      // Atomic passage admission at the send boundary for steps, rails and jumps.
      const admission = this.claimPassageMove?.(validation.target);
      if (admission) return { sent: false, validation: admission };
      const eventSeq = c.evSeq;
      // BREADCRUMBS — the only record of how this character got where it is standing.
      //
      // A safe spot IS the coarse grid and the BSP disagreeing, which is what makes it
      // safe and what the fleet seeks out. Since the router plans on the collision view,
      // a character parked in such a pocket cannot plan a route out of it: room 587 is 68
      // regions and both exits are in region 0, and there are 17,402 such pockets
      // world-wide. It tries, is refused, replans, forever, and the board says
      // `travelling` while it twitches in a corner.
      //
      // Every crumb here is a move the fine validator ACCEPTED, immediately before it was
      // sent. Replaying them in reverse therefore cannot invent an impossible traversal —
      // it can only undo one. That is the whole safety argument for the escape, and it is
      // why the escape is breadcrumbs rather than a coarse-grid fallback: falling back to
      // the server's grid would relax collision precisely where the two views disagree
      // most, which is the mechanism that let bots climb cliffs no client can.
      //
      // Recorded here rather than in `step`, because this is the one choke point every
      // move in this file passes through, and it is the only place that knows both the
      // position the packet left from and the clipped endpoint it actually asked for.
      const crumbs = (this.breadcrumbs ??= []);
      const last = crumbs[crumbs.length - 1];
      if (!last || last.roomId !== roomId || last.to.x !== before.x || last.to.y !== before.y)
        crumbs.length = 0;             // a teleport, a room change, or somebody else moved us
      crumbs.push({ roomId, at: Date.now(),
                    from: { x: before.x, y: before.y },
                    to: { x: validation.target.x, y: validation.target.y } });
      if (crumbs.length > 64) crumbs.shift();
      c.moveTo(validation.target.x, validation.target.y, speed, roomId);
      this.recordValidatedWireMove?.({
        client: c, roomId,
        from: { x: before.x, y: before.y },
        requested: validation.requested,
        to: validation.target,
        speed,
        slide,
        fall,
        offMap: false,
        validation,
      });
      const destinationFloor = validation.destinationFloor;
      if (Number.isFinite(destinationFloor)) {
        // Ordinary falls settle between input packets. Age the conservative upper
        // height instead of restarting the entire drop at every new floor sample.
        // Timed/declared falls retain their separate, unmodelled flight envelope.
        this.collisionVertical=nextVerticalMotion(this.collisionVertical,roomId,
          validation.motionZ,destinationFloor,Date.now(),{normalWalk:!fall&&!timedFall,groundMax:validation.groundMax});
      }
      return { sent: true, roomId, eventSeq, before, target: validation.target, validation };
    });
  }

  // ONE SQUARE, AND NOT A ROOM RE-READ TO GO WITH IT.
  //
  // This used to end with a full `roomContents()` request and a wait for the reply, ONCE
  // PER SQUARE. That round trip measures 1.2 to 5.6 seconds — and it measures the same
  // whether the room holds two objects or fifteen, so it is latency and queueing, not
  // payload. It was the entire reason the fleet walked at 0.55 squares a second while the
  // operator, measured in the same room on the same evening, sustained 4.1.
  //
  // MOVE_INTERVAL_MS was tuned to 250ms — four squares a second — with a long comment
  // about how walking at one square a second was costing us characters. It never took
  // effect. It was never the binding constraint; this was.
  //
  // WHY DEAD RECKONING IS SAFE HERE, which is the part that has to be right:
  //
  //   * the server does not echo a user's own accepted move. Measured, not assumed: a
  //     six-square walk produced ONE self `moved` event. So there is no cheap confirmation
  //     to swap the re-read for — the choice is the re-read or prediction.
  //   * and there is nothing to confirm. `UserMove` calls `Room.SomethingMoved` directly
  //     and `ReqSomethingMoved` is BYPASSED for users — room.kod's own comment on that is
  //     "already been checked by client (HAHA!)". There is no geometry, distance or
  //     occupancy validation on a user move at all (docs/m59-coordination-research.md,
  //     user.kod:2941-2971). The one thing that snaps you back is speed above walking pace
  //     with vigor under the run threshold, and moveSpeed() already guards that.
  //
  // So the client is authoritative for its own movement, exactly as the real one is, and
  // predicting the position is not a guess about the server — it is the same thing the
  // server is about to do. The resync below is a correction for the things prediction
  // cannot cover: everything ELSE in the room moving, which is what the object map is for.
  //
  // `confirm: true` forces the read anyway, for the one caller that genuinely needs to
  // know whether a step happened rather than where we now are.
  // WALK INTO THE SQUARE, NOT AT ITS STAND POINT.
  //
  // THIS IS THE TWO-SQUARE BOUNCE, AND IT IS THE LAST OF IT. `moverStepLands` decides what
  // to PLAN by tracing stand point to stand point, and after the first slide the body is
  // never on a stand point again — so every step after that is being attempted from a
  // position the router never asked about. The straight line from where we actually are to
  // the next square's stand point clips the wall the plan was threading, slides, and lands
  // somewhere else; the walker replans from there and is sent straight back.
  //
  // Reproduced offline against the real baked geometry, room 598 from 23,17: the plan says
  // south to 24,17, the mover lands in 23,16; from 23,16 the plan says east to 23,17 and it
  // lands back at 23,17. Both moves report `geometry_blocked`. Live at the same time, a
  // character oscillated between col 8 rows 17-19 for twenty-two seconds and reported
  // "kept ending up somewhere other than the planned square" with `routed_around: []` —
  // nothing was in the way, the aim was.
  //
  // So when the stand point cannot be reached from HERE, ask the square for somewhere that
  // can. A person walking through a doorway does not aim at the middle of the far tile; it
  // aims into the tile. Nine sample points, tried nearest-to-the-stand-point first, each
  // proved by the same trace the mover enforces with SLIDING OFF — `arrived` means the
  // whole line is clear, so this cannot authorise a traversal the mover would refuse.
  //
  // Bounded and lazy: nothing runs at all unless the naive aim already fails, which is
  // 1406 of 1705 squares unchanged in the Western border of the Twisted Wood. The cost when
  // it does run is at most nine BSP traces — the same call `validateFineTarget` makes once
  // per step — against a replan, a re-plan and another packet, which is what it replaces.
  /**
   * WHAT IS STANDING IN THIS SQUARE, IN FINE UNITS.
   *
   * Read from `c.room.objects` rather than `world.objects()` for the reason `measureLineGap`
   * already documents: the projection does not carry `flags`, so `blocksMovement(o.flags ?? 0)`
   * asks MOVEON of zero — which is "walk through" — and quietly empties the list. The raw
   * store is also where `x`/`y` live, which is the whole point here.
   *
   * BLOCKERS ONLY, by the server's own MOVEON bits: a corpse the server marks walk-through
   * is not something to squeeze past, and the operator is explicit that dead bodies do not
   * block. Same predicate `queueValidatedMove` enforces, so the aim and the mover agree.
   *
   * Returns [] when nothing is there, when the session has no room, or when the objects
   * carry no fine position — and an empty list means "aim exactly as you always did".
   */
  // COORDINATE CONTRACT: positional grid arguments follow geometry order `(row,col)`.
  bodiesInSquare(row, col, spread = 0) {
    const c = this.client;
    if (!c?.room?.objects) return [];
    const out = [];
    for (const o of c.room.objects.values()) {
      if (o.id === c.selfId) continue;
      if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
      if (!blocksMovement(o.flags ?? 0)) continue;
      // `spread` widens this to the neighbouring squares, which is what the LINE test needs:
      // a step spans two squares, and a body sitting just inside the one we are leaving is on
      // the way even though it is not on the square we are entering.
      if (Math.abs(o.col - col) > spread || Math.abs(o.row - row) > spread) continue;
      out.push({ x: o.x, y: o.y, id: o.id, col: o.col, row: o.row });
    }
    return out;
  }

  // COORDINATE CONTRACT: the square is `(row,col)`; `from` and the returned aim
  // carry named `{x,y}` values in kod wire units.
  // THE LANE, in wire units: where `aimInto` should aim inside a square when the floor there
  // is a corridor — see keepRightAim. Null on wide floor, when the geometry cannot be asked,
  // or when the corridor is too narrow to shift in (the stand point is then the only lane).
  keepRightLane(from, home) {
    if (KEEP_RIGHT_OFF) return null;
    const geo = this.world?.geometry;
    if (!geo?.floorBaseAtClient || !from || !Number.isFinite(from.x) || !Number.isFinite(from.y)) return null;
    const hasFloor = (x, y) => { try {
      return Number.isFinite(geo.floorBaseAtClient(protocolToClient(x), protocolToClient(y)));
    } catch { return false; } };
    try {
      const lane = keepRightAim({ fromX: from.x, fromY: from.y, toX: home.x, toY: home.y, hasFloor });
      if (!lane?.corridor || !(lane.offset > 0)) return null;
      return { x: Math.round(lane.x), y: Math.round(lane.y), lane: 'right',
               width: lane.width, offset: lane.offset };
    } catch { return null; }
  }
  // Counted per session and written to the tactics ledger ONCE PER ROOM, so a tour says which
  // corridors were laned without a row per step.
  noteLane(aim, row, col) {
    const room = Number(this.world?.room?.num ?? 0);
    this.laneStats ??= { aims: 0, rooms: new Set() };
    this.laneStats.aims++;
    if (!this.laneStats.rooms.has(room)) {
      this.laneStats.rooms.add(room);
      try {
        recordTactic({ character: this.client?.me?.name ?? this.name ?? null, room,
                       tactic: 'keep_right', trigger: 'corridor', worked: true, ms: 0, hp_lost: 0,
                       attempted: true,
                       note: `first lane in this room at ${row},${col}: corridor ${aim.width} wide, ` +
                             `aiming ${aim.offset.toFixed(1)} right of the stand point` });
      } catch { /* evidence, not a dependency */ }
    }
    return aim;
  }
  aimInto(from, row, col) {
    const geo = this.world?.geometry;
    const half = KOD_FINENESS >> 1;
    const home = geo?.standPointWire?.(row, col)
              ?? { x: col * KOD_FINENESS + half, y: row * KOD_FINENESS + half };
    if (!from || !geo?.traceFineMoveClient || !Number.isFinite(from.x)) return home;

    const fx = protocolToClient(from.x), fy = protocolToClient(from.y);
    const wallOk = (ax, ay, bx, by) => {
      try {
        return geo.traceFineMoveClient(protocolToClient(ax), protocolToClient(ay),
                                       protocolToClient(bx), protocolToClient(by),
                                       { slide: false }).arrived === true;
      } catch { return false; }
    };
    // `arrived` with sliding OFF is the strict question: did the whole line stay clear.
    // WALLS AND BODIES ARE TWO DIFFERENT COLLISIONS AND BOTH HAVE TO BE ASKED.
    //
    // `traceFineMoveClient` is the .roo — walls, ledges, slopes — and the mover's own note
    // says what it leaves out: "a body in the way is the one collision that is not in the
    // .roo". Validating only the walls is what made the first version of this threading fail
    // in front of the operator: it picked an aim on the clear side of a spider and then drove
    // a line straight through the spider to get there.
    //
    // `spread: 1` because a step spans two squares — something sitting just inside the square
    // being LEFT is on the way out of it, and asking only about the destination square misses
    // exactly the body a walker is trying to edge around.
    const lineBodies = typeof this.bodiesInSquare === 'function'
      ? this.bodiesInSquare(row, col, 1) : [];
    //
    // AND THE BODY HALF IS THE CLIENT'S OWN RESOLUTION, NOT A CLEARANCE ALONG THE LINE. It used
    // to be `lineClearsBodies` — refuse if the segment ever passes within a body width — and
    // that rule is an invention: `move.c` tests the ENDPOINT of each move, lets you end inside
    // the zone if you are moving away, and SLIDES rather than refusing. Two bodies 25.3 apart
    // are impassable under the invented rule and the operator walked between them, on camera,
    // in twelve slides.
    const reaches = (wx, wy) =>
      geo.traceFineMoveClient(fx, fy, protocolToClient(wx), protocolToClient(wy),
                              { slide: false }).arrived === true
      && bodyWalkArrives(from.x, from.y, wx, wy, lineBodies, { wallOk });

    // ASKED BEFORE THE STAND POINT IS ACCEPTED, NOT AFTER.
    //
    // The stand point is almost always reachable — that is what makes it the stand point —
    // so a body check placed after `if (reaches(home)) return home` is a body check that
    // never runs. The first version of this sat below it and threaded exactly nothing: every
    // aim came back as the square's centre with a spider twenty units away, which is inside
    // a body width. The geometry question and the occupancy question are independent, and
    // the occupancy one has to be asked first because it is the one that can reject the
    // default answer.
    //
    // Guarded for the same reason `leaveVia` guards `world.wrongExitSquares`: this method is
    // lifted out of this file by text and evaluated against fixtures that have only what they
    // inject, and a bare call is a TypeError rather than a falsy answer.
    const bodies = typeof this.bodiesInSquare === 'function' ? this.bodiesInSquare(row, col) : [];
    // KEEP RIGHT IN A CORRIDOR, bodies or not. Guarded like the rest of this method: it is
    // lifted by text into fixtures that inject only what they have.
    const laneCandidate = typeof this.keepRightLane === 'function' ? this.keepRightLane(from, home) : null;
    // A corridor offset must still enter the square the planner requested.
    // Near an edge, an otherwise legal rightward offset can cross the boundary
    // instead of arriving at the selected shelter.
    const lane = laneCandidate && Math.floor(laneCandidate.x / KOD_FINENESS) === col
      && Math.floor(laneCandidate.y / KOD_FINENESS) === row ? laneCandidate : null;
    const laned = aim => typeof this.noteLane === 'function' ? this.noteLane(aim, row, col) : aim;
    if (!bodies.length) {
      if (lane && reaches(lane.x, lane.y)) return laned(lane);
      if (reaches(home.x, home.y)) return home;
    }

    // A quarter square in each direction, ordered by how far they move the aim — the
    // nearest usable point to the one the router priced is the one that keeps the plan
    // honest. The centre is included because `standPointWire` is only the centre for
    // squares a wall does not cut, and the two differ exactly where this matters.
    const q = KOD_FINENESS >> 2;
    const centre = { x: col * KOD_FINENESS + half, y: row * KOD_FINENESS + half };
    const offsets = [[0, 0], [-q, 0], [q, 0], [0, -q], [0, q],
                     [-q, -q], [-q, q], [q, -q], [q, q]];

    // SQUEEZE PAST, RATHER THAN DECIDE THE SQUARE IS BLOCKED.
    //
    // A square is 64 kod units across; a body is PLAYER_RADIUS = 248 client units, which is
    // 15.5 kod, so about 31 across. TWO BODIES FIT SIDE BY SIDE INSIDE ONE SQUARE with half
    // a body's width to spare. That is not a curiosity — it is how the one-square corridor
    // at cols 44-46 of the Western border of the Twisted Wood is walked. A spider on the
    // north side of 29,44 leaves the south side of 29,44 free, and a person goes past it.
    //
    // Everything upstream of here reasons in squares — the room projection used to stop at
    // col/row, the threat field penalises whole squares — so "there is a monster in that
    // square" became "there is no way through", and the fleet died in that corridor seven
    // times in one run. The information to do better was on the wire the whole time.
    //
    // So when something is standing in the square we are entering, the aim is no longer the
    // FIRST reachable point in the lattice — it is the reachable point FURTHEST FROM IT.
    // Same lattice, same "never aim outside this square" rule, same straight-line proof;
    // only the ordering changes, and only when there is a body to order against.
    if (bodies.length) {
      // Finer than quarters, because the whole margin here is half a body wide: eighths give
      // the aim somewhere to go along a wall instead of only to the middle of a quadrant.
      //
      // AND IT HAS TO REACH THE EDGES OF THE SQUARE, which the first version did not. Three
      // eighths either side of the centre is ±24 on a square that is ±32, so the outermost
      // seven units of each side were not candidates at all — and those are exactly the units
      // a squeeze needs. Measured on the random sweep: a walker at y 1904 with a body at 1900
      // in the square ahead had one legal lane, y ≥ 1916, and the lattice stopped at 1912. It
      // fell through to the unchecked stand point and drove a leg 8.4 units past the body.
      // The step is finer than the eighth for the same reason the eighth beat the quarter.
      const e = KOD_FINENESS >> 4;                      // 4 units
      const reach = (KOD_FINENESS >> 1) - e;            // 28 — the last point still inside
      const fine = [];
      for (let dx = -reach; dx <= reach; dx += e)
        for (let dy = -reach; dy <= reach; dy += e) fine.push([dx, dy]);
      const clearOf = (wx, wy) => Math.min(...bodies.map(b => Math.hypot(wx - b.x, wy - b.y)));
      // With a body in the square the lane is still the first choice when it clears the body:
      // the body is usually the oncoming character, and the lane is how we pass it.
      if (lane && clearOf(lane.x, lane.y) >= BODY_CLEARANCE_KOD && reaches(lane.x, lane.y)) return laned(lane);
      // HOLD A LINE RATHER THAN RE-MAXIMISING EVERY SQUARE.
      //
      // Taking the furthest point from the body in each square independently produces a
      // zig-zag — north, north, centre, north — and the DIAGONALS BETWEEN those choices are
      // what foul the next body, so a run that clears seven squares individually still fails
      // on the eighth. Measured on the dead-centre corridor: 7 of 8 squeezed, and the one that
      // failed had no candidate whose approach line was clear from the previous zig.
      //
      // The operator walks it differently, and it is obviously right once said: pick a side
      // and go straight. "42508,296668 to 52116,296668 is a straight 90-degree west-to-east
      // walk that bypasses the testing units" — one constant lateral offset, held for the
      // whole run. Checked against this room's BSP, y 1904..1916 is exactly that: a 13-unit
      // band where a straight line clears every dead-centre body AND stays on floor.
      //
      // So among the points that CLEAR, prefer the one that deviates least from the line we
      // are already walking — same lateral offset, carried forward — instead of the one that
      // maximises a number this square alone can see. Clearance is a threshold to meet, not a
      // quantity to maximise; once it is met, straightness is worth more than another unit of
      // room, because straightness is what makes the NEXT square's approach clear too.
      // AND THE OFFSET HAS TO BE PERPENDICULAR TO THE TRAVEL, WHICH IS THE WHOLE OF "A LANE".
      //
      // Euclidean clearance alone is not enough, and the way it fails is subtle: walking east
      // past a body, a point offset in X clears it by distance while sitting in the SAME lane.
      // It passes this square and is then refused on the next, because going straight on runs
      // through the body it just went "around". Measured: aims pinned to y=1888 — the bodies'
      // own line — clearing four squares by x-distance and failing the other four.
      //
      // Passing something while travelling east means being to the NORTH or SOUTH of it. So
      // the qualifying test is separation on the perpendicular axis, and once that is met the
      // tie-break is straightness: least drift from the lane we are already in. Together those
      // two produce the operator's line — pick a side, hold it, walk straight through.
      const goingEast = Math.abs(centre.x - from.x) >= Math.abs(centre.y - from.y);
      const lateral = (a, b) => goingEast ? Math.abs(a.y - b.y) : Math.abs(a.x - b.x);
      const inLaneOf = (wx, wy) =>
        bodies.some(b => lateral({ x: wx, y: wy }, b) < BODY_CLEARANCE_KOD);
      const drift = (wx, wy) => goingEast ? Math.abs(wy - from.y) : Math.abs(wx - from.x);
      // AND DOES THE LANE KEEP WORKING ONE SQUARE ON.
      //
      // Choosing a lane greedily picks whichever side is clear HERE, and a lane that dies two
      // squares later cannot be escaped in one move: switching sides means a diagonal, and the
      // diagonal runs through the body you were going around. Measured on the dead-centre
      // corridor — the north lane is clear at 43 and 44, blocked at 45, and the move that would
      // have crossed to the south lane passes 0.8 units from the body in 44.
      //
      // So a lane is only taken if it survives the NEXT square too. One square is enough: it is
      // the difference between committing to a side and discovering it, and it costs one trace
      // on a path that already pays for several.
      //
      // IT ASKS ABOUT BODIES AS WELL AS WALLS, and it did not at first. A wall-only lookahead
      // is the reason `inLaneOf` had to be a hard filter — with nothing else able to see a body
      // one square on, refusing to share a lane with one was the only proxy available. It is a
      // crude proxy, and on the random sweep it refused a legal squeeze: bodies at 2840,1884
      // and 2884,1908 are 50 apart, which is 32 of clearance plus 18 to spare, and the way past
      // is straight between them through 2862,1896 — a point in neither lane and clear of both
      // by 25. Asked the real question, the lookahead licenses it.
      const holdsAhead = (wx, wy) => {
        const ahead = goingEast
          ? { x: wx + (centre.x >= from.x ? KOD_FINENESS : -KOD_FINENESS), y: wy }
          : { x: wx, y: wy + (centre.y >= from.y ? KOD_FINENESS : -KOD_FINENESS) };
        let holds = true;
        try {
          holds = geo.traceFineMoveClient(
            protocolToClient(wx), protocolToClient(wy),
            protocolToClient(ahead.x), protocolToClient(ahead.y), { slide: false }).arrived === true;
        } catch { holds = true; }                       // cannot say is not a refusal
        return holds && bodyWalkArrives(wx, wy, ahead.x, ahead.y, lineBodies, { wallOk });
      };

      // TWO PASSES, AND THE STRICTER ONE FIRST. Holding a lane is still what is wanted whenever
      // it is available — it is what makes the next square's approach clear, and it is what the
      // operator walks. Sharing a lane is the answer only when there is no lane to be had, so
      // it is asked for second and never preferred.
      // THE SEARCH IS BOUNDED, because it runs on every step. Measured 2026-09-02 by the
      // keeper's own profiler: in a crowded room this loop, in grid order with no cap and run
      // twice, was thousands of traces per aim and the whole of every event-loop stall. The
      // candidates are ordered once by drift (then by clearance, widest first), so the first
      // one that arrives and holds IS the best and the loop stops there; a candidate is
      // traced at most once across both passes; and a square where the nearest-to-line
      // candidates all fail is a jam, not a search problem — a cap (M59_AIM_TRACE_CAP, off by
      // default: tours 9 and 10 died more with one on) would say so, and the callers
      // below handle "no aim" as they always did.
      const TRACE_CAP = Number(process.env.M59_AIM_TRACE_CAP || Infinity);
      const ordered = fine
        .map(([dx, dy]) => ({ wx: centre.x + dx, wy: centre.y + dy }))
        .filter(({ wx, wy }) => Math.floor(wx / KOD_FINENESS) === col && Math.floor(wy / KOD_FINENESS) === row)
        .map(p => ({ ...p, gap: clearOf(p.wx, p.wy), d: drift(p.wx, p.wy) }))
        .filter(p => p.gap >= BODY_CLEARANCE_KOD)        // must clear; below the bar is a collision
        .sort((a, b) => a.d - b.d || b.gap - a.gap);
      const verdicts = new Map();                         // "x,y" -> arrives && holds
      let traced = 0;
      const arrivesAndHolds = (wx, wy) => {
        const k = `${wx},${wy}`;
        if (verdicts.has(k)) return verdicts.get(k);
        traced++;
        const ok = reaches(wx, wy) && holdsAhead(wx, wy);
        verdicts.set(k, ok);
        return ok;
      };
      const search = (requireLane) => {
        for (const p of ordered) {
          if (traced >= TRACE_CAP) break;
          if (requireLane && inLaneOf(p.wx, p.wy)) continue;  // same lane as something: not past it
          if (!arrivesAndHolds(p.wx, p.wy)) continue;          // the line has to arrive, and hold
          return { best: { x: p.wx, y: p.wy, aimed_into: true, squeezed_past: bodies.length,
                           clearance: Math.round(p.gap), shared_lane: !requireLane || undefined },
                   bestClear: p.gap };
        }
        return { best: null, bestClear: -1 };
      };
      let { best, bestClear } = search(true);
      if (!best) ({ best, bestClear } = search(false));
      // NOTHING CLEARED THE BAR? Then take the roomiest reachable point anyway — a squeeze
      // that is tighter than ideal is still better than aiming at the body's own square
      // centre, which is what the fallback below would do.
      //
      // IT STILL HAS TO LOOK ONE SQUARE AHEAD. Dropping the lookahead here along with the bar
      // was the single largest remaining source of failed crossings on the random sweep, and
      // the margin it threw away was eight units: with bodies at 2840,1884 and 2884,1908 the
      // fallback picked 2820,1868, from which square 45 has ZERO legal entries, while 2820,1860
      // — the next lattice point north, equally roomy — has 4,679. Relaxing the clearance bar is
      // a decision about this square; walking into a pocket is a decision about the next one,
      // and they are not the same concession.
      if (!best) {
        for (const wantAhead of [true, false]) {
          for (const [dx, dy] of fine) {
            const wx = centre.x + dx, wy = centre.y + dy;
            if (Math.floor(wx / KOD_FINENESS) !== col || Math.floor(wy / KOD_FINENESS) !== row) continue;
            const gap = clearOf(wx, wy);
            if (gap <= bestClear || !reaches(wx, wy)) continue;
            if (wantAhead && !holdsAhead(wx, wy)) continue;
            best = { x: wx, y: wy, aimed_into: true, squeezed_past: bodies.length,
                     clearance: Math.round(gap), tight: true };
            bestClear = gap;
          }
          if (best) break;
        }
      }
      // TWO BODY RADII IS THE BAR — OR NOT GETTING WORSE, WHICHEVER IS EASIER TO MEET.
      //
      // A flat `>= BODY_CLEARANCE_KOD` has the same self-poisoning shape as the line test did:
      // a body that has drifted to 16 from a spider can never reach 32 in one step, so the
      // bar is unmeetable, the threading falls through, and the aim goes back to the square's
      // centre — straight at the thing it is trying to get past. That is precisely what the
      // live walker did: it sat at 16 and re-aimed at the centre for ninety seconds.
      //
      // So: full clearance if we can get it, otherwise any aim that does not make things
      // worse. Edging out of a squeeze is a sequence of small improvements, and a rule that
      // only accepts the finished state forbids every step toward it.
      const nowClear = Math.min(...bodies.map(b => Math.hypot(from.x - b.x, from.y - b.y)));
      if (best && (bestClear >= BODY_CLEARANCE_KOD || bestClear >= nowClear)) return best;
    }

    for (const base of home.x === centre.x && home.y === centre.y ? [centre] : [home, centre])
      for (const [dx, dy] of offsets) {
        const wx = base.x + dx, wy = base.y + dy;
        // Never aim outside the square we were told to enter: an aim that lands next door
        // is the very failure this exists to stop, dressed as a fix.
        if (Math.floor(wx / KOD_FINENESS) !== col || Math.floor(wy / KOD_FINENESS) !== row) continue;
        if (reaches(wx, wy)) return { x: wx, y: wy, aimed_into: true };
      }
    // Nothing in the square is reachable in a straight line. Hand back the stand point and
    // let the ordinary machinery slide, refuse and learn — this must never be the reason a
    // step stops being attempted.
    //
    // AND SAY SO. This is the one exit that returns a point nothing has proved: every other
    // one has been through `reaches`. Unlabelled, it is indistinguishable from a good aim, and
    // `threadInto` passed it straight through — 105 of 200 random corridors had a leg four
    // units from a body while their endpoints all sat above 21, because the endpoint of a
    // square's stand point is fine and the line to it was never asked about.
    //
    // AND A WALL IS AS MUCH A REASON TO SAY SO AS A BODY (2026-10-13). This used to label only the
    // contested case, so an aim that no straight line reaches because a WALL is in the way came
    // back looking proved, `threadInto` returned it untouched, and the mover slid along the wall
    // to wherever it stopped. Since deploy-2026-10-13 a slide that misses its aim by more than a
    // square is refused before it is sent (`movement_deviation`), so that slide no longer happens:
    // Zheng He stood at r12c4 of Herbutte's shop (109) for four laps, the exit step into r13c4
    // clipping the door frame and the walker's sidestep refused, the same pose every attempt.
    // Labelled, `threadInto` searches for the lane along the wall instead -- step to the
    // doorway's line first, then go through -- which is how a person walks it.
    return { ...home, unproved: true };
  }


  // ======================= THREADING A NEEDLE, PROPERLY =======================
  //
  // `aimInto` answers a question about ONE square: given where I am, what is the best point
  // inside that square. It is cheap, it is what almost every step needs, and it is greedy — and
  // a greedy chooser walks into pockets. Measured on a 200-corridor random sweep of row 29 of
  // the Western border of the Twisted Wood, one body per square, every body standing somewhere
  // the .roo actually allows: fifteen crossings failed, and not one of them failed because the
  // corridor was shut.
  //
  // The one that was checked by hand is worth stating in full, because it is the whole argument
  // for this method existing. Bodies at 2840,1884 and 2884,1908; the walker takes the north lane
  // at square 44 and lands on 2820,1868. From there square 45 has ZERO legal entries. Eight
  // units north, at 2820,1860 — same square, equally roomy, one lattice point away — there are
  // 4,679. The same configuration was then laid out on the live server and walked by a person,
  // who found two routes through it and looped the corridor twice.
  //
  // So the corridor was never the problem. What is needed is the thing a person does without
  // thinking: when the next square will not open, MOVE WITHIN THE ONE YOU ARE IN and try again.
  // That is a search, not a heuristic, and the honest way to write it is as a search.
  //
  //   * the unit is the FINE POINT, never the square — CLAUDE.md's standing rule, and the whole
  //     reason a spider does not close a corridor
  //   * a leg is legal when the .roo trace ARRIVES with sliding off and the line clears every
  //     body by MIN_NOMOVEON; both, always, because walls and bodies are different collisions
  //   * a destination is only worth reaching if the square AFTER it can be entered from it —
  //     the pocket test, and the one thing greedy cannot do
  //   * at most one intermediate waypoint, so the worst case costs one extra packet
  //
  // NOT ON THE COMMON PATH. Everything here runs only when `aimInto`'s answer is fouled or
  // unproved, which on the sweep is under a fifth of contested squares and zero uncontested
  // ones. An empty corridor still costs exactly what it always did.
  //
  // The three numbers are named rather than inline because movement is where the operator wants
  // to experiment, and a number worth tuning is one worth being able to find.
  //
  //   M59_NEEDLE_GOAL_STEP  lattice spacing for destinations   default 4  (finest useful)
  //   M59_NEEDLE_VIA_STEP   lattice spacing for the backtrack  default 8  (coarser; it is only
  //                                                                        a staging point)
  //   M59_NEEDLE_WORK       ceiling on legs tested             default 8000 (a hang guard, not
  //                                                                         a ration — see below)
  //   M59_NEEDLE_LEGS       most moves one squeeze may cost    default 3

  // SYMMETRIC, so it reaches both edges of the square and not just one.
  //
  // Starting at `step` and running while `< KOD_FINENESS` leaves the last `step` units of each
  // axis unsampled — at 8 that is y 1913..1919 of a row, and a squeeze lives in exactly those
  // units. This is the THIRD time that shape has cost a wrong answer here: `aimInto`'s candidate
  // set stopped at three eighths of a square either side of centre, the offline oracle stopped
  // at 56, and this one did too, which is what made a corridor the operator watched a character
  // walk through come back "no search has solved it". Its only entry ran along y 1916.
  //
  // Half a step in from each edge is the fix and it costs nothing: same count, centred.
  // THE WALL HALF OF A LEG, as one predicate, because four places now need it and a fifth
  // copy is a fifth chance to ask it with sliding on by mistake.
  _wallOk() {
    const geo = this.world?.geometry;
    if (typeof geo?.traceFineMoveClient !== 'function') return null;
    return (ax, ay, bx, by) => {
      try {
        return geo.traceFineMoveClient(protocolToClient(ax), protocolToClient(ay),
                                       protocolToClient(bx), protocolToClient(by),
                                       { slide: false }).arrived === true;
      } catch { return false; }
    };
  }

  // COORDINATE CONTRACT: the square is `(row,col)`; `step` and returned `{x,y}`
  // points are in kod wire units.
  _fineLattice(row, col, step) {
    const out = [];
    const x0 = col * KOD_FINENESS, y0 = row * KOD_FINENESS, half = Math.max(1, step >> 1);
    for (let dy = half; dy < KOD_FINENESS; dy += step)
      for (let dx = half; dx < KOD_FINENESS; dx += step) out.push({ x: x0 + dx, y: y0 + dy });
    return out;
  }

  // ONE LEG, ASKED OF BOTH COLLISIONS. A walk that clears the walls and goes through a spider is
  // not a walk, and a walk that misses every spider through a wall is not one either.
  _legIsLegal(a, b, bodies) {
    const geo = this.world?.geometry;
    if (typeof geo?.traceFineMoveClient !== 'function') return false;
    let arrived = false;
    try {
      arrived = geo.traceFineMoveClient(protocolToClient(a.x), protocolToClient(a.y),
                                        protocolToClient(b.x), protocolToClient(b.y),
                                        { slide: false }).arrived === true;
    } catch { arrived = false; }
    return arrived && bodyWalkArrives(a.x, a.y, b.x, b.y, bodies, { wallOk: this._wallOk() });
  }

  // IS THERE ANYWHERE IN THAT SQUARE TO STAND, FROM HERE? Early-exits on the first one found:
  // this is a yes/no about a pocket, not a request for the best point, and asking it as a
  // request is how a lookahead becomes too expensive to keep.
  // COORDINATE CONTRACT: the square is `(row,col)`; fine points and `step` use kod units.
  // The needle's clock reaches this through `_needleDeadline` on the instance, set by
  // threadInto around each entry check, so the signature the fixtures lift stays the same.
  _canEnter(from, row, col, step) {
    const deadline = Number.isFinite(this._needleDeadline) ? this._needleDeadline : Infinity;
    const geo = this.world?.geometry;
    if (!geo) return true;                              // no geometry is not a refusal
    if (typeof geo.inBounds === 'function' && !geo.inBounds(row, col)) return true;
    try { if (typeof geo.walkable === 'function' && !geo.walkable(row, col)) return true; }
    catch { /* a square we cannot ask about is not a pocket */ }
    const bodies = this.bodiesInSquare(row, col, 1);
    for (const p of this._fineLattice(row, col, step)) {
      if (Date.now() > deadline) return false;          // out of time is not an entry
      if (bodies.length
          && Math.min(...bodies.map(b => Math.hypot(p.x - b.x, p.y - b.y))) < BODY_CLEARANCE_KOD)
        continue;
      if (this._legIsLegal(from, p, bodies)) return true;
    }
    return false;
  }

  /**
   * Returns `{ aim }` for the ordinary case, `{ via, aim }` when getting past somebody needs a
   * reposition inside the current square first, and `{ aim, blocked: true }` when nothing legal
   * was found — in which case `aim` is still the ordinary one, labelled `unproved`, because
   * refusing to aim is how a step stops being attempted and this must never be that.
   */
  // COORDINATE CONTRACT: the square is `(row,col)`; `from`, `aim`, and `vias`
  // use named `{x,y}` points in kod wire units.
  // The clock cut a needle: one ledger row per session per 30 s, because a jam asks every step.
  _noteNeedleCut(row, col, bodyCount, tookMs, budgetMs) {
    const now = Date.now();
    if (this._needleCutAt > now - 30_000) return;
    this._needleCutAt = now;
    try {
      recordTactic({ character: this.client?.me?.name ?? this.name ?? null,
                     room: Number(this.world?.room?.num ?? 0),
                     tactic: 'needle_budget', trigger: 'clock', worked: false, ms: tookMs,
                     hp_lost: 0, attempted: true,
                     note: `needle into ${row},${col} cut at ${tookMs}ms (budget ${budgetMs}ms) with ` +
                           `${bodyCount} bodies in the square; answered blocked` });
    } catch { /* evidence, not a dependency */ }
  }
  threadInto(from, row, col) {
    const aim = this.aimInto(from, row, col);
    if (!from || !Number.isFinite(from.x) || !Number.isFinite(from.row)) return { aim };
    // GUARDED, for the same reason `aimInto` guards it: this method is lifted out of this file
    // by text and evaluated against fixtures that have only what they inject, and a bare call is
    // a TypeError rather than a falsy answer. A session with no room projection has no opinion
    // about bodies, and no opinion means aim exactly as we always did.
    if (typeof this.bodiesInSquare !== 'function') return { aim };
    // `spread` 1, for the same reason the line test uses it: a step spans two squares, and the
    // body to get past may be sitting in the one being left.
    const bodies = this.bodiesInSquare(row, col, 1);
    // NOTHING IN THE WAY AND A PROVED LINE: the ordinary step, unchanged to the byte.
    //
    // A WALL IN THE WAY IS THREADED TOO (2026-10-13). This returned for every uncontested step,
    // so the search below -- the reposition-inside-this-square that gets past a spider -- never ran
    // for a door frame, and the step aimed into the wall and slid. With no bodies every leg below
    // is asked of the walls alone (`_legIsLegal` with an empty list, `clearOf` is Infinity), so
    // the same bounded, clocked search finds "walk along the wall to the opening, then through"
    // and hands it back as `vias` + `aim`, each a straight line the mover will not slide on.
    if (!bodies.length && !aim.unproved) return { aim };

    // THE TRIGGER IS THE LINE, NOT THE ENDPOINT — the same distinction that had to be made
    // inside `aimInto`, and it had to be made again here for the same reason. `aimInto` ends
    // with an unchecked `return home`: when nothing in the square is reachable it hands back the
    // stand point deliberately, so the ordinary machinery slides, refuses and learns rather than
    // the step never being attempted. That is right, and it means the point it returns is
    // sometimes NOT proved clear of anything. Asked only whether the endpoint had room, this
    // passed it straight through: 105 of 200 random corridors had a leg passing four units from
    // a body while every endpoint sat above 21.
    const clearOf = (p) => Math.min(...bodies.map(b => Math.hypot(p.x - b.x, p.y - b.y)));

    const geo = this.world?.geometry;
    if (typeof geo?.traceFineMoveClient !== 'function') return { aim };

    const GOAL_STEP = Number(process.env.M59_NEEDLE_GOAL_STEP || 4);
    const VIA_STEP = Number(process.env.M59_NEEDLE_VIA_STEP || 8);
    const WORK = Number(process.env.M59_NEEDLE_WORK || 8000);
    // HOW MANY PACKETS A SQUEEZE MAY COST. Three is the cap because at four the search is no
    // longer describing "get past this spider" — it is finding a route, which is somebody else's
    // job and a different budget.
    const MAX_LEGS = Number(process.env.M59_NEEDLE_LEGS || 3);
    // THE CLOCK. Every leg below is a fine-move trace and a body walk, and the direct phase
    // alone can be 256 goals x 65 legs before the work budget applies. Measured 2026-09-02
    // by the keeper's own profiler: 29 s in one call, the whole of every stall that was
    // left. A needle that has not threaded in this long is a jam, and a jam is what the
    // walker's other tactics are for; the answer is the honest "blocked" below, and a
    // ledger row says the clock cut it. M59_NEEDLE_MS=0 removes the clock.
    const BUDGET_MS = Number(process.env.M59_NEEDLE_MS ?? 400);
    const startedAt = Date.now();
    const deadline = BUDGET_MS > 0 ? startedAt + BUDGET_MS : Infinity;
    let cut = false;
    const legal = (a, b, bs) => {
      if (Date.now() > deadline) { cut = true; return false; }
      return this._legIsLegal(a, b, bs);
    };

    // THE SQUARE AFTER THIS ONE, carried on in the same direction. Nothing here knows the route
    // — `step` is called one square at a time — so the continuation is inferred, which is enough
    // for the only question being asked of it: is the place we are about to stand a dead end.
    const ar = Math.sign(row - from.row), ac = Math.sign(col - from.col);
    const beyond = (ar || ac) ? { row: row + ar, col: col + ac } : null;
    const opensOn = (p) => {
      if (!beyond) return true;
      this._needleDeadline = deadline;
      try { return this._canEnter(p, beyond.row, beyond.col, VIA_STEP); }
      finally { this._needleDeadline = null; }
    };

    // AND THE POCKET TEST APPLIES TO THE CHOICE, NOT ONLY TO THE RESCUE.
    //
    // Asked only when the ordinary aim was already fouled, the search never sees the step that
    // causes the trouble. Traced on the dead-centre corridor: square 44 hands back 2820,1868 —
    // clear by 34, line proved, nothing wrong with it — and square 45 then has no legal entry at
    // all, so the solver is called for the first time from inside the pocket, where by
    // definition it cannot help. Backtracking one square is not something `step` can do; not
    // walking in is.
    //
    // So a good aim has to be good in three ways, and the third is about the next square. It
    // costs one `_canEnter` per contested step, which early-exits on the first point it finds.
    if (clearOf(aim) >= BODY_CLEARANCE_KOD
        && !aim.unproved
        && bodyWalkArrives(from.x, from.y, aim.x, aim.y, bodies, { wallOk: this._wallOk() })
        && opensOn(aim))
      return { aim };

    // Destinations first, ordered the way a person would take them: hold the lane you are
    // already in (least drift off the perpendicular), and among equals take the roomiest. That
    // ordering is what makes the search terminate early on almost every real corridor.
    const goingEast = Math.abs(col - from.col) >= Math.abs(row - from.row);
    const drift = (p) => goingEast ? Math.abs(p.y - from.y) : Math.abs(p.x - from.x);
    //
    // ORDERED, NOT TRIMMED. Keeping only the lowest-drift few is the obvious economy and it is
    // exactly wrong: low drift means "in the lane I am already in", so trimming to it discards
    // every lane change before the search has looked at one. Tried at 24 of 225, it turned two
    // passing hand-built cases into failures and took the random sweep from 15 bad crossings to
    // 31. The budget belongs on the WORK, further down, where it costs coverage of the rare
    // two-leg case rather than of the answer.
    const goals = this._fineLattice(row, col, GOAL_STEP)
      .map(p => ({ ...p, gap: clearOf(p), d: drift(p) }))
      .filter(p => p.gap >= BODY_CLEARANCE_KOD)
      .sort((a, b) => a.d - b.d || b.gap - a.gap);

    // The pocket test is the expensive half, so it is asked once per destination and only when
    // a leg has actually reached it.
    const opens = new Map();
    const isOpen = (g) => {
      const k = `${g.x},${g.y}`;
      if (!opens.has(k)) opens.set(k, opensOn(g));
      return opens.get(k);
    };

    // ONE LEG. The overwhelmingly common repair, and it costs nothing extra to send.
    for (const g of goals)
      if (legal(from, g, bodies) && isOpen(g))
        return { aim: { x: g.x, y: g.y, aimed_into: true, squeezed_past: bodies.length,
                        clearance: Math.round(g.gap) } };

    // MORE THAN ONE LEG, BECAUSE ONE IS NOT ALWAYS ENOUGH.
    //
    // This started as a single sideways waypoint — the move a person makes without noticing, and
    // the one a greedy chooser cannot make. It fixed the hand-built cases and most of the random
    // ones, and then the operator laid a configuration the suite had called SHUT out on the live
    // server and watched a character walk through it. A full breadth-first search agrees: that
    // configuration is crossable inside row 29 alone. One waypoint was simply not deep enough.
    //
    // So the repair is a bounded search rather than a fixed shape. Nodes are fine points in the
    // square being left; the goal is a fine point in the square being entered that is clear of
    // bodies and from which the square after THAT can be entered; edges are legs that arrive on
    // the .roo and clear every body. Breadth-first, so the answer found is the one with the
    // fewest packets, and depth-capped so a pathological room cannot hang a keeper mid-walk.
    //
    // It is still not a general path-finder and should not become one. It searches two squares
    // and hands back a handful of moves; the route is the router's job, and a walker that starts
    // solving mazes inside `step` has stopped being a walker.
    //
    // AND THE GROUND BEHIND COUNTS AS STAGING. Confined to the square it is standing in, the
    // search still missed two configurations a full search solves — and watching what the full
    // search did with one of them says why: it stepped BACK, west, to get the angle for a long
    // diagonal past two bodies straddling the boundary ahead. Backing up is not losing progress
    // when the alternative is not crossing; a person does it without thinking, and the aim still
    // has to land in the square the router asked for, so nothing downstream can tell the
    // difference. The square behind is the one opposite the way we are going.
    const behind = { row: from.row - ar, col: from.col - ac };
    const here = this.bodiesInSquare(from.row, from.col, 1);
    const clearHere = (p) => !here.length
      || Math.min(...here.map(b => Math.hypot(p.x - b.x, p.y - b.y))) >= BODY_CLEARANCE_KOD;
    const staging = this._fineLattice(from.row, from.col, VIA_STEP)
      .concat((behind.row !== from.row || behind.col !== from.col)
                ? this._fineLattice(behind.row, behind.col, VIA_STEP) : [])
      .filter(clearHere);

    // The budget bounds LEGS TESTED, which is the only cost here that is a product. Running out
    // means the repair went unexplored — a missed opportunity, and the step still happens.
    // Trimming the destinations instead, which was tried, means the answer was never a
    // candidate: it turned two passing hand-built cases into failures and took the random sweep
    // from fifteen bad crossings to thirty-one. It also has to be big enough to reach past the
    // preference order — the goals are sorted by least drift, so the cheap end of the list is
    // precisely the lane that has just failed, and a budget of 576 examined 23 goals of 180 and
    // called a corridor blocked that had 536 solutions.
    let work = WORK;
    const key = (p) => `${p.x},${p.y}`;
    const cameFrom = new Map();
    const seen = new Set([key(from)]);
    let frontier = [from];
    for (let depth = 1; depth <= MAX_LEGS && frontier.length && work > 0; depth++) {
      const next = [];
      for (const p of frontier) {
        if (work <= 0) break;
        // Can this node finish it? Goals are ordered the way a person would take them, so the
        // first that answers is the one that holds the lane.
        for (const g of goals) {
          if (--work <= 0) break;
          if (!legal(p, g, bodies)) continue;
          if (!isOpen(g)) continue;
          const vias = [];
          for (let at = p; at !== from; at = cameFrom.get(key(at)))
            vias.unshift({ x: at.x, y: at.y,
                           row: Math.floor(at.y / KOD_FINENESS), col: Math.floor(at.x / KOD_FINENESS),
                           lane_change: true });
          return { vias,
                   via: vias[0],                        // the one-waypoint case, unchanged
                   aim: { x: g.x, y: g.y, aimed_into: true, squeezed_past: bodies.length,
                          clearance: Math.round(g.gap) },
                   lane_changed: vias.length > 0 };
        }
        if (depth === MAX_LEGS) continue;               // no point expanding what cannot be used
        for (const v of staging) {
          const k = key(v);
          if (seen.has(k) || (--work <= 0)) continue;
          if (!legal(p, v, here)) continue;
          seen.add(k); cameFrom.set(k, p); next.push(v);
        }
      }
      frontier = next;
    }

    // NOTHING OPENS IT. Say so rather than passing off a line that goes through somebody: the
    // aim is still returned, so the step is still attempted, but it is labelled — and a caller
    // that wants to replan rather than bounce now has something to test.
    if ((cut || Date.now() > deadline) && typeof this._noteNeedleCut === 'function')
      this._noteNeedleCut(row, col, bodies.length, Date.now() - startedAt, BUDGET_MS);
    return { aim: { ...aim, unproved: true }, blocked: true, cut: cut || undefined };
  }

  // ===================== THE WALKING HALF LIVES IN m59-session-walk.mjs =====================
  //
  // walkPivots, step, stepFine, approachFine, walkFine, the breadcrumb and rail retreats,
  // walkTo, railAcross, followRail, leaveVia, leaveViaAny, rideTrack, blinkOut and the rest
  // were moved out VERBATIM and are copied back onto this prototype below the class. Half of
  // this file was those twenty-nine methods, walkTo alone being 1,827 lines, and movement is
  // the subsystem under active churn -- it has its own commit tag and its own evidence
  // epochs. Nothing about how they behave changed in the move.
  //
  // They still read this file's constants and helpers: those are passed to the factory, so
  // inside a method every name resolves exactly as it did when it lived here.


  // One paced round of swings, facing the target before each. Split out from the
  // `attack` tool so the composite skills can drive combat without going through the
  // MCP layer and re-resolving the target every time.
  // `abortBelow` is a health FRACTION, checked after every swing rather than after the
  // round. It is the difference between looking at your own health twice a second and
  // twice a minute.
  //
  // WE WERE SAMPLING AT HALF THE RATE WE DIE. A round is four swings, each paced at
  // ATTACK_INTERVAL_MS and each waiting up to 2500ms for the exchange — call it four
  // seconds — and the disengage test sat AFTER all four (m59-skills.mjs:1483), inside a
  // loop that runs twelve rounds. Meanwhile six centipedes land 12-18 damage a round on
  // a 27-health character: dead in about two seconds.
  //
  // It shows up in the ledger exactly as you would predict. Of 65 deaths, 42% never
  // recorded a health value BELOW their own flee threshold and 32% have a trail that
  // reads 27/27 -> 27/27 -> 27/27 -> dead. Not a threshold tuned wrong — a threshold
  // that was never read while it mattered.
  //
  // And the check is free. `c.vitals()` is already live: BP_STAT is PUSHED on every
  // change (player.kod:7343 calls DrawStatSkill on each one), so the number is sitting
  // in memory between swings. We were not failing to know it, we were failing to look.
  // `shouldCancel` is asked between swings, where the health abort already is. A swing is
  // ~2.9s on the wire, so this is the finest grain a cancel can land at without abandoning
  // an attack the server has already accepted.
  //
  // 2026-11-18, THE SWING CLOCK (m59-fight-cadence.mjs has the measurement and the kod). Three things used to
  // happen for every swing that the server never asked for: a turn, whether or not anything had moved; a health
  // read with a wait of up to 1.5s behind it, for a number that is pushed; and a 2.5s wait on a reply that arrives
  // in a tenth of a second. A swing now costs ONE packet when nothing has moved, and everything after it fits
  // inside the 1050 ms the server makes us wait anyway:
  //
  //   - TURN only when the bearing has left our facing by more than half an octant, when we do not know where we
  //     face, or when the server has just said "You can't see your selected target." (faceForSwing).
  //   - HEALTH is the pushed number, and it is as fresh as the last thing the server sent. So the question asked
  //     before every swing is "has the server spoken since my last swing left?" (swingAnswered). It nearly always
  //     has: a hit and a miss both send a sentence. When it has not, health is asked for outright (askVitals), and
  //     a swing whose health line cannot be read against an answer IS NOT SENT (`stale`). The old loop swung blind
  //     into a silent connection, once every four seconds, for as long as its budget lasted.
  //   - THE REST OF THE EXCHANGE is waited for only after the LAST swing of a call, until SWING_SETTLE_MS after it
  //     left: the band sentence follows the hit sentence, and this call's messages are all its caller will get.
  //     A target that vanishes ends the call at once.
  //
  // Every check that stops a swing is where it was: cancel, body authority and the health line before the swing
  // is queued and again at the moment it is sent; the healing reflex before each swing and after each exchange.
  observeAttackMessage(ev,c) {
    if(ev.kind!=='message'||!ev.text||!Number.isFinite(ev.seq)||this.client!==c)return;
    for(const observer of this.attackMessageObservers??[]){
      if(observer.client!==c||!observer.armed||ev.seq<=observer.after)continue;
      try { Promise.resolve(observer.report(ev.text)).catch(e=>this.recorder?.line('note',{what:'combat observer failed',why:e.message})); }
      catch(e) { this.recorder?.line('note',{what:'combat observer failed',why:e.message}); }
    }
  }

  async attackRounds(targetId, swings = 4, { abortBelow = null, shouldCancel = null, onMessages = null } = {}) {
    const c = this.need();
    const observers=(this.attackMessageObservers??=new Set());
    const authority=bodyAuthority(this),observer=typeof onMessages==='function'?{client:c,armed:false,after:c.evSeq,
      report:text=>{authority.guard();if(!shouldCancel?.())return onMessages([text]);}}:null;
    if(observer)observers.add(observer);
    try {
    // THE RESISTANCE SENTENCE ARRIVES AFTER THE HIT SENTENCE, AND THIS USED TO DROP IT.
    //
    // Each round waited from a `since` taken just before its own swing, and pushed only what
    // that wait returned. `waitFor` resolves the instant ONE matching event is there, so a
    // hit line resolved the wait and the line that follows it a fraction later — "The ghost
    // of Far'Nohl staggers backwards from the blow." — arrived after the resolve and before
    // the next round's `since`, into the gap, and was never reported to anybody.
    //
    // That sentence is the ONLY prod-safe read of whether the weapon in this hand is
    // enchanted (player.kod:9686 selects the band from the target's resistance to what was
    // just dealt), so losing it cost the raid its weapon check: 21 raiders reported
    // "first contact said nothing conclusive" while the server had said it 21 times.
    //
    // So the per-round wait is unchanged — it still paces the exchange and still decides when
    // to stop — but what is REPORTED is collected by sequence number into a map, and swept
    // once more at the end from the whole exchange. The map is keyed on `seq` so the sweep
    // cannot double-count what the rounds already saw, and a sweep that finds its start
    // trimmed out of the 500-event ring still keeps everything the rounds collected.
    const collected = new Map();
    const keep = ev => { for (const e of ev ?? []) if (e.kind === 'message' && e.text) collected.set(e.seq, e.text); };
    const exchangeFrom = c.evSeq;
    let aborted = null;
    let cancelled = null;
    // No swing was sent because the server has answered neither the last one nor a health read: see askVitals.
    let stale = null;
    // What this call put on the wire: when each attack left, and how many turns and health reads it cost.
    const swingAt = [];
    let turns = 0, polls = 0;
    let last = null;          // the swing of THIS call that left most recently
    let over = false;         // the target is gone or we are: nothing further in this exchange is worth waiting for
    const healthPct = () => {
      const h = c.vitals()?.health;
      return h?.max ? h.value / h.max : null;
    };
    const cancelNow = () => this.client !== c || (typeof shouldCancel === 'function' && shouldCancel());
    // "You can't see your selected target." may not be the first sentence after the swing, so it is looked for in
    // everything heard since that swing rather than in whichever line ended the wait.
    const heardViewRefusal = () => {
      const from = this.lastSwing?.client === c ? this.lastSwing.seq : null;
      if (from == null || typeof c.eventsSince !== 'function') return;
      if (c.eventsSince(from).some(e => e.kind === 'message' && notInViewText(e.text))) this.swingViewRefused = c;
    };
    for (let i = 0; i < swings; i++) {
      const o = c.room.objects.get(targetId);
      if (!o) { over = true; break; }
      // Before the swing, like the health abort below it: a cancel that arrives mid-round
      // must not buy one more packet.
      if (typeof shouldCancel === 'function' && shouldCancel()) {
        cancelled = { at_swing: i };
        break;
      }
      // The keeper's optional healing reflex also runs during multi-swing fights.
      // Recheck cancellation after its bounded LOOK/pacer await; healing never owns retreat.
      await this.healingWandTick?.(() => this.client !== c || shouldCancel?.() === true);
      if (this.client !== c || (typeof shouldCancel === 'function' && shouldCancel())) {
        cancelled = { at_swing: i }; break;
      }
      // Before the swing as well as after it: the previous exchange's damage has
      // already landed, and one more swing at 15% is how a character dies mid-round.
      if (abortBelow != null) {
        // AND AGAINST A NUMBER NO OLDER THAN THAT EXCHANGE. If the server has said nothing since the last swing
        // left, the health in memory may predate everything that swing provoked: ask, and do not swing unanswered.
        // Only where there is a line to hold: a cornered fight-back passes 0, which no health can be under.
        if (abortBelow > 0 && !swingAnswered(this, c)) {
          polls++;
          const answered = await askVitals(this, c);
          if (cancelNow()) { cancelled = { at_swing: i }; break; }
          if (!answered) { stale = { at_swing: i, silent_ms: Date.now() - (this.lastSwing?.at ?? Date.now()) }; break; }
        }
        const hp = healthPct();
        if (hp != null && hp < abortBelow) { aborted = { at_health: hp, swing: i }; break; }
      }
      // A player already refused us in this room: the client would not send it anyway.
      if (vetoAttack(this, c, targetId)) break;
      heardViewRefusal();
      if (await faceForSwing(this, c, o)) turns++;
      let sent = false, sentSeq = c.evSeq;
      await this.pacer.submit('attack', () => {
        if (this.client !== c || shouldCancel?.()) {
          cancelled = { at_swing: i };
          return;
        }
        // Turning and queuing can outlive the previous health check.
        if (abortBelow != null) {
          const hp = healthPct();
          if (hp != null && hp < abortBelow) { aborted = { at_health: hp, swing: i }; return; }
        }
        if (!c.room.objects.has(targetId)) return;
        if(observer){observer.after=c.evSeq;observer.armed=true;}
        // Taken BEFORE the packet, so everything the server says about this swing is after it.
        sentSeq = c.evSeq;
        const at = Date.now();
        // `false` is the client's own veto (m59-refused-targets, a spared creature, a cooperative fence): logged
        // there and never sent, so there is no reply to wait for and no swing to count.
        const result = c.attack(targetId);
        if (result === false) return result;
        sent = true;
        this.lastSwing = last = { client: c, at, seq: sentSeq, answered: false, repliedAt: null };
        swingAt.push(at);
        return result;
      }, ATTACK_INTERVAL_MS);
      if (!sent) break;
      // Combat results and disappearance are server messages.  Do not admit chat
      // (`said`) into the evidence window: another player can quote hit prose while
      // this swing is outstanding, and that must not turn a miss into progress.
      //
      // Bounded by the reply window and not by 2.5s: the next swing is not due for ATTACK_INTERVAL_MS, so a
      // reply that takes that long costs nothing, and one that takes longer is a question for askVitals.
      const ev = await c.waitFor({
        since: sentSeq, kinds: ['message', 'vanished'], timeoutMs: SWING_REPLY_MS,
      });
      const heard = ev?.events ?? [];
      keep(heard);
      if (heard.length) { last.answered = true; last.repliedAt = Date.now(); }
      if (heard.some(e => e.kind === 'vanished' && e.id === targetId)) { over = true; break; }
      if (!c.room.objects.has(c.selfId)) { over = true; break; }      // we died
      await this.healingWandTick?.(() => this.client !== c || shouldCancel?.() === true);
      if (this.client !== c || (typeof shouldCancel === 'function' && shouldCancel())) {
        cancelled = { at_swing: i + 1 }; break;
      }
      if (abortBelow != null) {
        const hp = healthPct();
        if (hp != null && hp < abortBelow) { aborted = { at_health: hp, swing: i + 1 }; break; }
      }
      // A refused swing is refused for the same reason for the whole round — nothing
      // inside a round clears PFLAG_NO_FIGHT — so the other three are three more
      // identical refusals bought at a packet each. Stop and let the caller act on it;
      // `fight` stands up and takes the round again, which is the usual cure.
      if ([...collected.values()].some((t) => skills.cannotSwingText(t))) break;
      // REFUSED FOR WHO THEY ARE, IN THIS ROOM ("Only those in guilds may attack each other
      // here.", room.kod room_guild_combat). Nothing inside a round changes that either.
      if ([...collected.values()].some(isGuildOnlyRefusal)) break;
    }
    // THE REST OF THE LAST EXCHANGE, WITHOUT A PACKET FOR IT.
    //
    // This used to be a health read and a wait of up to 1.5s after every call, "since the stat only arrives when
    // it changes". It does arrive when it changes, which is why the read was never needed for the number; what
    // the read did buy, by accident, was one pacer gap and a round trip for the band sentence to land in before
    // the sweep below. That time is given here on purpose and nothing is sent: until SWING_SETTLE_MS after the
    // swing left, or SWING_TRAIL_MS after its first sentence when that came late. It is cut short only by the
    // target vanishing. Not after an abort or a cancel (the caller is leaving), and not when the fight is over.
    if (last && !aborted && !cancelled && !stale && !over && this.client === c) {
      if (!c.room.objects.has(targetId)) over = true;
      const until = Math.max(last.at + SWING_SETTLE_MS, (last.repliedAt ?? 0) + SWING_TRAIL_MS);
      if (!over && until > Date.now())
        await c.waitFor({ since: last.seq, kinds: ['vanished'], match: e => e.id === targetId,
                          timeoutMs: until - Date.now() });
      // A swing the server said nothing about at all: ask now, so the vitals handed back below are an answer. And
      // if it answers that neither, say so here rather than leaving the next call to find out the same way.
      if (this.client === c && c.room.objects.has(targetId) && !swingAnswered(this, c)) {
        polls++;
        const answered = await askVitals(this, c);
        if (!answered && this.client === c) stale = { at_swing: swingAt.length, silent_ms: Date.now() - last.at };
      }
    }
    // The trailing sweep. `said` is still excluded by `keep` — another player quoting hit
    // prose must never become evidence — and ordering by seq puts the resistance band back
    // immediately after the blow it describes, which is how a reader tells them apart.
    // Guarded: a session double in a test has no ring to sweep, and the rounds' own
    // collection is already the answer there.
    if (typeof c.eventsSince === 'function') keep(c.eventsSince(exchangeFrom));
    const messages = [...collected.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
    // A view refusal of the LAST swing is the next call's to act on. With an event ring it is looked for since that
    // swing (an earlier one in this call was already turned for); a double with no ring has only this call's lines.
    if (typeof c.eventsSince === 'function') heardViewRefusal();
    else if (messages.some(notInViewText)) this.swingViewRefused = c;
    // SAY THAT THE SWING WAS REFUSED, on the path that nearly every character in this fleet
    // takes. The broker's own `attack` tool computes `could_not_swing` and prints the cure —
    // stand up and swing again — but only on the in-process branch. Keeper-backed sessions
    // return straight out of here, so the flag was simply absent, `r?.could_not_swing` read
    // `undefined`, and a raid read 590 refusals as 590 swings that did no damage.
    const couldNotSwing = messages.some(t => skills.cannotSwingText(t));
    const refusedHere = messages.some(isGuildOnlyRefusal) || vetoAttack(this, c, targetId);
    return { messages, vitals: c.vitals(), aborted, cancelled,
             // The pace of this call, for whoever adds it up (fight(), the keeper's own fight verb): how many
             // attack packets left and when, and what else it had to send to make them land.
             swings: swingAt.length, swing_at: swingAt, turns, polls,
             ...(stale ? { stale, note: 'the server has answered neither the last swing nor a health read, so ' +
                                        'no further attack was sent: the health line cannot be held against ' +
                                        'a number that old' } : {}),
             ...(refusedHere ? { refused_here: 'guild_only' } : {}),
             ...(couldNotSwing ? { could_not_swing: true,
                                   note: 'the swings were refused, not missed — the character is ' +
                                         'sitting down (PFLAG_NO_FIGHT, player.kod:1164). Send `rest` ' +
                                         'with stand:true and swing again. Hold, Dazzle, Blind and a ' +
                                         'DM freeze say the same thing and standing will not help those.' }
                                : {}) };
    } finally { if(observer)observers.delete(observer); }
  }

  /**
   * Install the overfarm policy this character is running, and what it may never drop.
   *
   * The sift counter is NOT reset here: a policy change mid-lap is still the same lap, and
   * zeroing it would hand the character a fresh 150% budget every time DUM re-asserted an
   * unchanged setting — which it does on a timer.
   */
  // ITEMS THE FLEET DOES NOT PICK UP (operator, 2026-09-28: "change the looting rules to not keep
  // everything we're keeping"). [{name, unless_unworn}] — exact names, never substrings, because
  // "mushroom" is a bless reagent while "gold round shield" is 225 weight for 350 shillings.
  // `unless_unworn: 'shield' | 'armor'`: still taken by a character wearing none of that kind.
  lootDisposition(item) { return sessionLootDecision(this, item); }
  setLootIgnore(list = [], stationPickup = null) {
    this._lootIgnore = Array.isArray(list) ? list : [];
    this._stationLootPickup = typeof stationPickup === 'function' ? stationPickup : null;
  }
  // THE KO'CATAN GATE AS A LOOT CAP: { classify(name) -> guard category | null, limits } while on the island, else null.
  setGateCap(cap = null) { this._gateCap = cap && typeof cap.classify === 'function' && cap.limits ? cap : null; }

  // PER-CREATURE LOOT ALLOW LIST (policy.lootOnly, m59-loot-filter.mjs). Installed every pass
  // by the autopilot like the two above; `matcherFor` is the keeper's hunt matcher, so a key
  // means the same creature it would mean in `hunt`. The memory of what was left survives a
  // policy re-assert and is dropped only when the policy is switched off.
  // `floor` is policy.lootOnlyFloor (null = the default: the list governs the whole floor, plus one body armour for a bare body).
  setLootOnly(spec = null, { matcherFor = null, floor = null } = {}) {
    this._lootOnly = spec ?? null;
    this._lootOnlyFloor = floor ?? null;
    this._lootOnlyMatcher = matcherFor;
    if (spec) this._lootOnlyMemory ??= newLootOnlyMemory();
    else this._lootOnlyMemory = null;
  }

  // THE WEAPON RESERVE (m59-weapon-reserve.mjs). `fn()` is the keeper's answer at the moment of the sweep
  // (Autopilot.weaponReserveNow): { reserve: { bulk, weight } | null, unarmed, mayWield(name, o) -> reason | null,
  // collects(name, o) -> bool }. A FUNCTION for the same reason keepIds is one below: a weapon breaks between passes,
  // and a snapshot installed at the top of the pass would be a fight old. Installed every pass like its neighbours;
  // null (and a provider that throws) is no reserve, which is the loot path this always was.
  setWeaponReserve(fn = null) { this._weaponReserve = typeof fn === 'function' ? fn : null; }
  weaponReserveState() {
    try { return this._weaponReserve?.() ?? null; } catch { return null; }
  }

  // `keepIds` is a FUNCTION returning ids, asked at the moment of the swap: the autopilot's weapon
  // book learns of a dedication between passes, and a set copied at install time would be a pass old.
  setOverfarmPolicy(policy = null, protect = [], floors = null, keepIds = null) {
    this._overfarmPolicy = policy ?? null;
    this._overfarmProtect = Array.isArray(protect) ? protect : [];
    this._overfarmKeepIds = typeof keepIds === 'function' ? keepIds : null;
    // {name: min} from the loadout's carry floors. `protect` says whether a thing may be
    // given up at all; this says how much of it must stay, which is what makes a surplus
    // droppable instead of the whole stack being untouchable.
    this._overfarmFloors = floors && typeof floors === 'object' ? floors : null;
    if (policy?.enabled) this._overfarm ??= { sifted: 0, stream: [], taken: 0, dropped: 0, left: 0, started_at: Date.now() };
  }

  /**
   * The cursed items this character has been ALLOWED to loot, lower-case names. Installed by
   * the autopilot every pass from `policy.pickupCursed`, like the overfarm policy above.
   */
  setCursedPickup(names = []) {
    this._cursedPickup = new Set([].concat(names ?? []).map(n => String(n).trim().toLowerCase()));
  }

  /**
   * The curse cycle's gate for this pass, `{ open, pickup }` or null (m59-curse-cycle.mjs).
   * Installed by the autopilot every pass, like the two above; null is the default refusal.
   */
  setCurseCycle(gate = null) {
    this._curseCycle = gate?.open ? { open: true, pickup: [...(gate.pickup ?? [])] } : null;
  }

  /**
   * May an UNIDENTIFIED WEAPON be picked up this pass? `{ mode, allow, why }` from
   * m59-unrevealed-weapons.mjs `unrevealedWeaponGate`, installed by the autopilot every pass from
   * `policy.lootUnrevealedWeapons`. null -- and `allow: null` -- is the old behaviour: looted.
   */
  setUnrevealedWeaponLoot(gate = null) {
    this._unrevealedWeaponLoot = gate && gate.mode != null
      ? { mode: gate.mode, allow: gate.allow === true ? true : gate.allow === false ? false : null, why: gate.why ?? null }
      : null;
  }

  /**
   * A LAP ENDS WHERE THE GOODS DO. Called when the pack is emptied into a merchant, a vault
   * or a guild chest — that is the moment the next 150% starts counting, and it is the only
   * moment, because a lap measured from anything else (a clock, a room change, a restart)
   * would let a character that never delivers farm for ever.
   *
   * Returns the finished lap so the caller can record it; the arithmetic of what the
   * overfarming was worth is `siftValue` in m59-overfarm.mjs.
   */
  endOverfarmLap() {
    const lap = this._overfarm ?? null;
    this._overfarm = this._overfarmPolicy?.enabled
      ? { sifted: 0, stream: [], taken: 0, dropped: 0, left: 0, started_at: Date.now() } : null;
    return lap;
  }

  // Pick up everything gettable within reach. Shared with the `loot` tool.
  // `stayPut` is for looting from a safe spot: UserGet reaches seven squares on its
  // own, so most of a kill's drops are already gettable from where you stand, and the
  // few that are not are not worth giving up the wall for. What is left behind is
  // reported rather than silently skipped.
  async lootFloor({ only = null, ids = null, maxItems = 12, stayPut = false,
                    movementGeneration = this.movementGeneration, controlToken = null,
                    shouldCancel = null, explicitIdsOverride = true,
                    beforeMutation = null,
                    // { name, before } — the creature this loot follows and the gettable ids on
                    // the floor when the fight began (fight() supplies it). Read only by the
                    // lootOnly filter; null for every loot that does not follow a kill.
                    kill = null,
                    // DEFAULTED FROM THE SESSION, NOT REQUIRED FROM THE CALLER. Six places
                    // call lootFloor and only one of them is inside the autopilot; asking
                    // each to remember to forward the policy is how a strategy ends up
                    // enabled on a character that never applies it. The autopilot installs
                    // it on the session (`setOverfarmPolicy`) and every path inherits it.
                    overfarm = this._overfarmPolicy ?? null,
                    protect = this._overfarmProtect ?? [] } = {}) {
    const c = this.need();
    const cancelled = () => typeof shouldCancel === 'function' && shouldCancel();
    if (cancelled())
      return { taken: [], refused: [], carrying: [], cancelled: true,
               note: 'loot intent was cancelled before its first server request' };
    await this.pacer.submit('read', () => c.roomContents());
    await c.waitFor({ kinds: ['room-contents'], timeoutMs: 2500 });
    const me0 = c.self;
    if (!me0) return { taken: [], refused: [], carrying: [], reason: 'own position unknown' };
    const manhattan = o => Math.abs(o.col - me0.col) + Math.abs(o.row - me0.row);

    let cands = [...c.room.objects.values()].filter(o => o.id !== c.selfId && (o.flags & OF.GETTABLE));
    // The whole floor, before any filter, for the `kill_drop` row below (m59-killdrop.mjs).
    const floorSeen = kill?.before instanceof Set
      ? cands.map(o => ({ id: o.id, name: c.rsc.get(o.nameRsc) || null, amount: o.amount || 1,
                          icon_rsc: o.iconRsc, unrevealed: skills.isUnrevealed(o) }))
      : null;
    const sweep = !ids?.length || !explicitIdsOverride;
    const cacheProtected = (id, name) => {
      if (!sweep || this.world?.room?.num !== FARM_FOOD_CACHE_ROOM) return false;
      if (isFarmFoodCacheItem(name) && boundFarmFoodPile(this, c, readFarmFoodCache())?.id === id) return true;
      return isFarmGearCacheItem(name) && boundFarmGearPiles(this, c, readFarmGearCache()).some(o => o.id === id);
    };
    const cacheSkipped = [];
    cands = cands.filter(o => {
      const name = c.rsc.get(o.nameRsc);
      if (!cacheProtected(o.id, name)) return true;
      cacheSkipped.push({ id: o.id, item: name, why: isFarmFoodCacheItem(name)
        ? 'reserved for counted farm food withdrawals' : 'reserved for exact farm gear withdrawals' });
      return false;
    });

    // NEVER PICK THESE UP.
    //
    // Two items in the game return TRUE from IsCursed, and picking one up is not a
    // mistake you can undo by dropping it. The Amulet of Shadows equips itself, costs
    // you light, applies a defence PENALTY so everything hits you more often, and
    // cannot be taken off without an uncurse spell — and shadowam.kod can call
    // @Killed on its owner outright. Its own source comments that handing them to
    // people is a known griefing tactic. The ring of lethargy is the other.
    //
    // A keeper looting a corpse field will happily take one, so this is not caution,
    // it is the difference between scavenging being profitable and being a trap. They
    // are REFUSED rather than silently skipped, so the reason is visible.
    const cursedSkipped = [];
    // UNLESS THIS CHARACTER WAS TOLD IT MAY — and then ONE. A Shal'ille trainee's practice runs
    // on an Amulet of Shadows (m59-shalille-train.mjs), so `policy.pickupCursed` lets a named
    // character take one. A second is never useful and would be a second curse, so a name is
    // allowed only while nothing of that name is already carried or worn.
    const allowCursed = this._cursedPickup ?? new Set();
    // A worn item is also in the pack list, but a cursed one that JUST equipped itself can be
    // in the use list before the next inventory read (m59-client.mjs equipment()), so both.
    const held = n => [...(c.inventory ?? []), ...(c.equipment?.()?.equipped ?? [])]
      .some(i => String((i?.nameRsc != null && c.rsc.get(i.nameRsc)) || i?.name || '').toLowerCase() === n);
    const takenCursed = new Set();
    const takenCycle = new Set();
    cands = cands.filter(o => {
      const n = c.rsc.get(o.nameRsc) || '';
      if (CURSED_ITEMS.test(n)) {
        if (mayLootCursed(n, { allow: allowCursed, held, taken: takenCursed })) return true;
        cursedSkipped.push(n); return false;
      }
      // AND THE ONES WHOSE NAME HAS NOT TOLD US YET.
      //
      // `CURSED_ITEMS` is a NAME ban, and a name cannot protect against an item whose name
      // is still hidden: an unidentified ring of lethargy is not called that until it has
      // been revealed, so the filter above reads it as an ordinary ring and takes it.
      //
      // PICKING IT UP IS WEARING IT. `item.kod:514` POSTS `TryUseItem` on the picker the
      // moment a cursed item enters the pack -- the item equips itself -- and a cursed ring
      // can never come off (`ItemReqUnuse` returns FALSE unconditionally). So the loot
      // decision IS the wear decision, and it is irreversible.
      //
      // Measured on prod 2026-09-19: four characters wearing rings of lethargy, each one
      // capped at 60 vigor of a 200 bar for as long as it lives, parked against a wall at
      // full health for nineteen minutes because the rest floor they can never reach was
      // the thing being waited for.
      //
      // JEWELLERY, UNREVEALED, ALWAYS. This does not refuse unidentified loot in general.
      // It used to argue that a cursed mace was only a bad afternoon "because the wield is a
      // separate decision that `weaponRanking` already guards" -- and that was WRONG:
      // `item.kod:508-514` posts `TryUseItem` for ANY item `IsCursed` answers for, and
      // `WeapAttCursed` is one, so a cursed weapon wields itself on pickup exactly as a ring
      // does and then clings (operator, 2026-10-30: "The axe seems to cling to your hand!" on
      // many of the fleet). Weapons are gated below, by `policy.lootUnrevealedWeapons`, and
      // opt-in, because silence is the behaviour that was there. And identify reaches an item
      // ON THE GROUND in the same room (`IsTargetInRange`), so leaving one where it lies costs
      // nothing: it can be read first and picked up afterwards.
      if (UNREVEALED_JEWELLERY.test(n) && skills.isUnrevealed(o)) {
        // UNLESS THIS CHARACTER CAN TAKE THE CURSE OFF ITSELF, and the curse cycle's gate is open
        // this pass (m59-curse-cycle.mjs). Then ONE, and the keeper reads the body back afterwards.
        if (cycleMayLoot(n, this._curseCycle, takenCycle)) { this._curseCycleTakenAt = Date.now(); return true; }
        cursedSkipped.push(`${n} (unidentified — a cursed ring equips itself on pickup)`);
        return false;
      }
      // AND AN UNIDENTIFIED WEAPON, WHEN THIS CHARACTER WAS TOLD SO. Same mechanism as the ring:
      // `item.kod:508-514` makes the pickup the wield, and `WeapAttCursed.ItemReqUnuse` never lets
      // go. `policy.lootUnrevealedWeapons` (m59-unrevealed-weapons.mjs): 'never' refuses every
      // unrevealed weapon, 'desk' refuses them while no remove-curse desk is on the service board,
      // and both refuse one already graded cursed. Unset or 'always' takes them as before. Bows
      // included: a cursed bow is a weapon and equips itself the same way. Applied to an explicit
      // id list too, like the ring above -- a caller naming the id cannot see the curse either.
      const weaponRefusal = refusedWeaponPickup(n, o, this._unrevealedWeaponLoot,
        { isWeapon: w => skills.weaponScore(w) > 0, isUnrevealed: skills.isUnrevealed });
      if (weaponRefusal) { cursedSkipped.push(weaponRefusal); return false; }
      return true;
    });

    const emptyWandsSkipped = [];
    if (!ids?.length || !explicitIdsOverride) {
      cands = cands.filter(o => {
        const name = c.rsc.get(o.nameRsc);
        if (!isEmptyHealingWandObject(name, o)) return true;
        emptyWandsSkipped.push(name); return false;
      });
    }
    // NOT WHAT WE JUST THREW AWAY, AND NOT ANOTHER SPARE WEAPON PAST THE CAP. The keeper sheds
    // spare weapons over `maxWeapons` in the field (Autopilot.capFieldWeapons, operator 2026-10-07:
    // "we don't want inventories filling up with unaccountable garbage"); without this the same
    // floor pass would pick each one straight back up. `_shedIds` is what it dropped (30 min), and
    // `_fieldWeaponCap` says how many spares are carried against the cap.
    const shedSkipped = [];
    // THE WEAPON RESERVE, ASKED ONCE PER SWEEP (m59-weapon-reserve.mjs; the keeper's answer, Autopilot.weaponReserveNow).
    // Never for an explicit id request: a caller naming the object it wants is choosing to take it.
    // (Read off the field, not through a method: this function is also called on bare session-shaped objects.)
    let weaponReserve = null;
    if (!ids?.length || !explicitIdsOverride) { try { weaponReserve = this._weaponReserve?.() ?? null; } catch { weaponReserve = null; } }
    const unwieldableSkipped = [];
    const replacementIds = new Set();   // the wieldable weapon an empty hand takes past the spare cap
    let sparesTaken = 0;                // wieldable weapons this sweep is taking, toward the two spares a body keeps
    if (!ids?.length || !explicitIdsOverride) {
      const shed = this._shedIds, cap = this._fieldWeaponCap, now = Date.now();
      let spares = cap ? Number(cap.count?.()) || 0 : 0;
      // What a loot list says to pick up, from any floor: the "*" list, or (scope floor) every creature rule's items.
      const listed = this._lootOnly ? floorAllowList(this._lootOnly, lootFloorRule(this._lootOnlyFloor)) : null;
      cands = cands.filter(o => {
        const name = c.rsc.get(o.nameRsc) || '';
        if ((shed?.get?.(o.id) ?? 0) > now - 1_800_000) { shedSkipped.push(name); return false; }
        // A farm town's hall takes loot magic weapons (m59-farm-town.mjs `hall.magicWeapons`, set on the client as
        // `_noUnreadWield`): a graded one is cargo for the chests, not a spare against the cap.
        const hallCargo = c._noUnreadWield === true && (Number(o.amount) || 0) <= 1 && [100, 1, 2, 4].includes(Number(o.rarity));
        // AN UNARMED BODY DOES NOT PICK UP A WEAPON IT MAY NOT WIELD. Prod 2026-11-18: Raphael, unarmed with 9 bulk
        // free and allowed nothing but a mace (training_weapon_only), carried four long swords and picked the same
        // ones back up after they were dropped for him in Colhorr's shop. A weapon it cannot put in its hand only
        // fills the room the one it can hold needs. Still taken when something COLLECTS it: hall cargo, a loot
        // policy's pickup, a loot list that names it, or the keeper's own answer (a loadout or guild want naming it).
        // AND THE ONE IT MAY WIELD IS NOT A SPARE AGAINST THE CAP: it is going into an empty hand. One per sweep.
        // AND NOT A THIRD SPARE. A weapon it MAY wield is a replacement only until two usable spares are aboard
        // (WEAPON_SPARES_KEPT); past that it is 50 to 90 bulk of pack. Kermit, 2026-11-18: six usable spares and a
        // pack at the brim, because `drop_junk: false` switches the field weapon cap below off whole. Counted by the
        // keeper over every usable weapon carried, protected names included, and over what this sweep has taken.
        if (weaponReserve && typeof weaponReserve.mayWield === 'function' && !hallCargo && skills.weaponScore(name) > 0 &&
            !this.lootDisposition?.(o)?.pickup) {
          let why = null;
          try { why = weaponReserve.mayWield(name, o) ?? null; } catch { why = null; }
          const collected = () => {
            try { return (!!listed && itemAllowed(name, listed, o.translation ?? null)) || weaponReserve.collects?.(name, o) === true; }
            catch { return true; }
          };
          if (why) {
            if (weaponReserve.unarmed && !collected()) { unwieldableSkipped.push({ id: o.id, item: name, why: unwieldableLeftWhy(name, why) }); return false; }
          } else {
            const sparesNow = (Number(weaponReserve.usable_carried) || 0) + sparesTaken - (weaponReserve.unarmed ? 1 : 0);
            if (sparesNow >= WEAPON_SPARES_KEPT && !collected()) { unwieldableSkipped.push({ id: o.id, item: name, why: spareLeftWhy(name) }); return false; }
            sparesTaken++;
            if (weaponReserve.unarmed && weaponReserve.reserve && !replacementIds.size) { replacementIds.add(o.id); return true; }
          }
        }
        if (!hallCargo && !this.lootDisposition?.(o)?.pickup && cap && Number.isFinite(cap.max) && skills.weaponScore(name) > 0) {
          if (spares >= cap.max) { shedSkipped.push(name); return false; }
          spares++;
        }
        return true;
      });
    }
    if (ids?.length) { const w = new Set(ids.map(Number)); cands = cands.filter(o => w.has(o.id)); }
    else if (only) { const q = String(only).toLowerCase(); cands = cands.filter(o => c.rsc.get(o.nameRsc).toLowerCase().includes(q)); }
    cands.sort((a, b) => manhattan(a) - manhattan(b));
    // NEVER A SECOND CHALICE OF THE RAIN, NOT EVEN BY ID. A cup arriving in a pack that already
    // holds one is POURED INTO it and deleted (chalice.kod NewOwner: `post(self,@Delete)`), or
    // refused outright when the held one is full (ReqNewOwner). Two cups dropped in a Shal'ille
    // room both refill; one merged cup is strictly worse (operator, 2026-10-07: "Two chalices are
    // always better than the single resulting chalice of pouring them together"). So: none while
    // one is carried, and at most one per pass when none is.
    const chaliceSkipped = [];
    {
      let cupHeld = (c.inventory ?? []).some(i => CHALICE_OF_THE_RAIN.test(c.rsc.get(i.nameRsc) || ''));
      cands = cands.filter(o => {
        if (!CHALICE_OF_THE_RAIN.test(c.rsc.get(o.nameRsc) || '')) return true;
        if (cupHeld) { chaliceSkipped.push(o.id); return false; }
        cupHeld = true; return true;
      });
    }
    cands = cands.slice(0, maxItems);

    // A WEAPON OR A PIECE OF ARMOUR IS PICKED UP ONLY WHEN A LOOK SAYS IT IS NOT BROKEN.
    //
    // A shattered weapon is worth nothing, cannot be wielded, cannot be sold, and is not
    // renamed — so it looks exactly like the real thing on the floor and gets taken every
    // time. That is where the fleet's dead maces came from: Floyd carrying six and Kermit
    // eight, all picked up off corpses, all indistinguishable until something tried to
    // wield one. Asking the server here costs one look per weapon-shaped candidate and
    // saves a pack slot carried across the world.
    //
    // ONLY AFFIRMATIVELY SOUND GEAR IS TAKEN (operator, 2026-10-31: "only pick up
    // affirmatively non-broken"). This used to take UNKNOWN as well, on the argument that
    // an empty look is not evidence of anything — and so is not evidence the item is sound
    // either. A broken longbow looks identical on the floor, and an archer carrying one
    // cannot shoot: on 2026-10-31 the fleet kept finding broken longbows in its packs, and
    // the Avar coordinator (substrate/fleetscripts/lib/avar-village-ops.mjs) had to hunt
    // them down and drop them. Leaving an unconfirmed item costs nothing: it is still on
    // the floor, and the next sweep looks at it again. So `broken` and `unknown` both stay
    // where they lie, and an inspection that THROWS takes none of the gear it was asked
    // about. Everything that is not weapon- or armour-shaped (arrows, shillings, reagents)
    // is not asked about and is unaffected.
    //
    // Only when nothing was asked for by id — an explicit `ids` request with
    // `explicitIdsOverride` is the caller naming the item it wants, on purpose.
    const brokenSkipped = [...emptyWandsSkipped];
    const unconfirmedSkipped = [];
    if ((!ids?.length || !explicitIdsOverride) && cands.length) {
      // ARMOUR AND SHIELDS BREAK THE SAME WAY AND WERE NOT BEING ASKED ABOUT.
      //
      // This checked weapon-shaped names only, and the comment above explains why — that
      // was the class whose brokenness we knew how to read. It is not: a broken shield
      // refuses on the use path with the same sentence a broken mace does ("You can't use
      // the gold round shield--it's broken."), and examining it answers the same way. So
      // dead armour was picked up off every corpse field exactly as the dead maces were,
      // and worse, it read as ARMOUR in every audit — a character carrying a shattered
      // breastplate looks equipped until something tries to wear it.
      const brokenish = cands.filter(o => {
        const n = c.rsc.get(o.nameRsc) || '';
        return skills.weaponScore(n) > 0 || !!skills.armourKind(n);
      });
      if (brokenish.length) {
        // A THROW IS NOT A VERDICT: nothing was confirmed sound, so nothing in `brokenish` is.
        const verdict = await skills.inspectForBroken(this, brokenish.map(o => o.id))
                                    .catch(() => ({ broken: [], sound: [], unknown: [] }));
        const dead = new Set(verdict?.broken || []);
        const sound = new Set(verdict?.sound || []);
        const gear = new Set(brokenish.map(o => o.id));
        cands = cands.filter(o => {
          if (!gear.has(o.id) || (sound.has(o.id) && !dead.has(o.id))) return true;
          (dead.has(o.id) ? brokenSkipped : unconfirmedSkipped).push(c.rsc.get(o.nameRsc) || 'a piece of gear');
          return false;
        });
      }
    }

    // THE FLEET'S IGNORE LIST, after the cursed and broken filters and before overfarming ranks
    // anything. Never applied to an explicit id list: a caller naming an item wants that item.
    const ignoredSkipped = [];
    const stationPickupIds = this._stationLootPickup ? new Set() : null;
    const lootRoom = c.room;
    const pickupAllowed = (id, name) => !cacheProtected(id, name) && (!stationPickupIds?.has(id) ||
      (this.client === c && c.room === lootRoom && this._stationLootPickup?.()?.some(item => lootName(item) === lootName(name))));
    if (!ids?.length && this._lootIgnore?.length) {
      const pickup = this._stationLootPickup?.();
      const stationNames = pickup?.length ? new Set(pickup.map(lootName)) : null;
      // A strategy only lifts unconditional legacy ignores, leaving gear exceptions and quantity caps intact.
      const rules = stationNames ? this._lootIgnore.filter(rule => rule?.unless_unworn ||
        Number.isFinite(Number(rule?.max_held)) || !stationNames.has(lootName(rule?.name ?? rule))) : this._lootIgnore;
      const worn = (c.equipment?.()?.equipped ?? []).map(e => e.name ?? '');
      // What is already carried, by lower-case name, for `max_held` caps; each candidate taken in this sweep counts too,
      // so a floor of five relics fills a cap of one with one.
      const held = new Map();
      for (const o of c.inventory ?? []) { const k = String(c.rsc.get(o.nameRsc) || '').toLowerCase().trim(); held.set(k, (held.get(k) ?? 0) + (Number(o.amount) || 1)); }
      cands = cands.filter(o => {
        const name = c.rsc.get(o.nameRsc) || '';
        const k = lootName(name), amountHeld = held.get(k) ?? 0;
        // A loot policy's named disposition (m59-loot-policies.mjs) overrides the ignore list for that item.
        const policyPickup = this.lootDisposition?.(o)?.pickup;
        if (policyPickup || !lootIgnored(name, rules, worn, amountHeld)) {
          if (!policyPickup && stationNames?.has(k) && lootIgnored(name, this._lootIgnore, worn, amountHeld))
            stationPickupIds.add(o.id);
          held.set(k, amountHeld + (Number(o.amount) || 1));
          return true;
        }
        ignoredSkipped.push(name);
        return false;
      });
    }

    // DIBS: an item reserved on THIS room's floor for named characters is left for them (m59-dibs.mjs). Operator 2026-11-05:
    // Gonzo's purple mushroom drop at Zheng He's feet in 2144 was looted by every farmer walking through, and the ignore list
    // above is per character and everywhere. Room- and item-scoped; a loot policy's disposition does NOT override it (the claim
    // is a person's decision about whose the thing is); never applied to an explicit id request, which is a caller choosing it.
    const dibsSkipped = [];
    if (!ids?.length && cands.length) {
      const book = readDibs(dibsFile());
      if (book.claims.length) {
        const { keep, left } = dibsFilter(cands, { book, room: this.world?.room?.num ?? null,
          character: [c.me?.name, this.name], nameOf: o => c.rsc.get(o.nameRsc) || '' });
        cands = keep;
        for (const l of left) dibsSkipped.push({ id: l.o.id, item: l.name, why: `DIBS — on this floor ${l.claim.item} is for ` +
          `${(l.claim.names ?? l.claim.for).join(', ')}${l.claim.why ? ` (${l.claim.why})` : ''}. Left on the floor.` });
      }
    }

    // THE KO'CATAN GATE, AS A LOOT CAP. Prod 2026-10-27: island farmers picked up a second body armour, helmet or shield
    // off avar kills and then the East Tower guard refused them the walk back into the jungle (2 weapons and one of each
    // wearable, worn pieces included; m59-island-chalice GATE_LIMITS). Body armour is sold at Ixla's smithy (kcsmith.kod),
    // so a spare is never worth a stranding: on the island a capped wearable is left on the floor once the character holds
    // the limit, and a forbidden one (nerudite ore, alcohol) always. Weapons stay with the field weapon cap. Never applied
    // to an explicit id request.
    let gateSkipped = [];
    if (!ids?.length && this._gateCap && cands.length) {
      const nameOf = o => c.rsc.get(o.nameRsc) || '';
      ({ keep: cands, skipped: gateSkipped } = gateCapFilter(cands, c.inventory ?? [], nameOf, this._gateCap));
    }

    // LOOT_ONLY: after a kill of a listed creature, only its listed items (m59-loot-filter.mjs).
    // Same placement rule as the ignore list: never against an explicit id request.
    const lootOnlyLeft = [];
    if (this._lootOnly && (!ids?.length || !explicitIdsOverride) && cands.length) {
      // BARE OF ARMOUR: nothing worn and nothing carried that is body armour (the one exception to the loot list).
      const wornNames = (c.equipment?.()?.equipped ?? []).map(e => e.name ?? '');
      const packNames = (c.inventory ?? []).map(o => c.rsc.get(o.nameRsc) || '');
      const bareOfArmor = ![...wornNames, ...packNames].some(isBodyArmor);
      const plan = planLootOnly({ spec: this._lootOnly, kill, memory: this._lootOnlyMemory,
        room: this.world?.room?.num ?? null, matcherFor: this._lootOnlyMatcher, floorRule: this._lootOnlyFloor, bareOfArmor,
        floor: cands.map(o => ({ id: o.id, name: c.rsc.get(o.nameRsc) || '', translation: o.translation ?? null })) });
      const leave = new Set(plan.leave.map(l => l.id));
      const overridden = new Set(cands.filter(o => this.lootDisposition?.(o)?.pickup).map(o => o.id));
      if (leave.size) { cands = cands.filter(o => !leave.has(o.id) || overridden.has(o.id)); lootOnlyLeft.push(...plan.leave.filter(o => !overridden.has(o.id))); }
    }

    const taken = [], refused = [];
    // A disposition is the shared pickup/town answer. Safety filters above are never undone.
    if (!ids?.length || !explicitIdsOverride) cands = cands.filter(o => {
      const d = this.lootDisposition?.(o);
      if (!d || d.pickup) return true;
      refused.push({ id: o.id, item: c.rsc.get(o.nameRsc), why: d.reason }); return false;
    });
    protect = [...protect, ...[...cands, ...(c.inventory || [])].filter(o => {
      const d = this.lootDisposition?.(o); return d && d.action !== 'sell';
    }).map(o => c.rsc.get(o.nameRsc) || '').filter(Boolean)];
    let wasCancelled = false;
    for (const l of lootOnlyLeft) refused.push({ id: l.id, item: l.name, why: l.why });
    refused.push(...dibsSkipped, ...cacheSkipped, ...unwieldableSkipped);
    for (const n of ignoredSkipped)
      refused.push({ item: n, why: 'IGNORED — on the fleet loot-ignore list (substrate/loot-ignore.json): not worth its weight. Left on the floor.' });
    for (const n of gateSkipped)
      refused.push({ item: n, why: "GATE — the Ko'catan East Tower guard would refuse it (one of each wearable, worn included); armour is sold at Ixla's smithy. Left on the floor." });

    // OVERFARMING: DECIDE WHICH OF THIS FLOOR IS WORTH THE PACK IT WOULD COST.
    //
    // Here rather than in a caller, because this function's own comment forty lines down
    // already says why: it is "the single place a floor drop becomes a carried item". Six
    // call sites reach it — the kill tick, the loot-runner errand, the clean-up sweep, the
    // `loot` tool, the corpse follow-up and the keeper action — and a policy installed in
    // one of them would be a policy four characters do not have.
    //
    // It runs AFTER the cursed and broken filters and never reverses them: those are
    // refusals about the item, this is a decision about the pack, and a thing we will not
    // touch cannot be ranked into it.
    let overfarmPlan = null;
    const ofPolicy = overfarm ? normalizeOverfarm(overfarm) : null;
    if (ofPolicy?.enabled && cands.length && !ids?.length) {
      const cap = skills.carryCapacity(c);
      // AN INEXACT LOAD IS A LOWER BOUND, and `carryCapacity` withholds `room_for` rather
      // than guess — the same rule the sell trigger follows. Overfarming on a lower bound
      // would compute a pack that is emptier than it is and then drop things to make room
      // it already had, so it stands down and loots normally instead.
      if (cap?.known && cap.load?.exact) {
        const named = o => c.rsc.get(o.nameRsc) || '';
        this._overfarm ??= { sifted: 0, stream: [], taken: 0, dropped: 0, left: 0, started_at: Date.now() };
        // NEVER TRADE AWAY A DEDICATED WEAPON OR ANYTHING WORN. Both are kept by ID: the name of a
        // dedicated hammer is "hammer" (m59-weapon-magic.mjs keepIds has the 2026-10-19 count).
        let keepIds = new Set();
        try { keepIds = new Set([...(this._overfarmKeepIds?.() ?? [])].map(Number)); } catch {}
        for (const e of (c.equipment?.()?.equipped ?? [])) if (Number(e?.id) >= 0) keepIds.add(Number(e.id));
        overfarmPlan = planPickup({
          floor: cands.map(o => ({ id: o.id, name: named(o), amount: o.amount || 1 })),
          pack: (c.inventory || []).map(o => ({ name: c.rsc.get(o.nameRsc) || o.name,
            amount: o.amount || 1, id: o.id,
            equipped: (c.equipment?.()?.equipped ?? []).some(e => e.id === o.id) })),
          policy: ofPolicy, protect, keepIds, floors: this._overfarmFloors, capacity: cap.weight_max,
          sifted: this._overfarm.sifted,
          // THE PACK IS FULL AT THE WEAPON RESERVE (m59-weapon-reserve.mjs): counted as carried, so the lap trades
          // up at the reserve line. Without it the plan would take what "fits", the reserve below would leave it,
          // nothing would be sifted, and the overfarm hold on the town trip would never release.
          reserve: weaponReserve?.reserve ? Math.max(weaponReserve.reserve.bulk, weaponReserve.reserve.weight) : 0,
        });

        // The swaps first: the pack has to have the room before the get is sent, or the
        // server refuses the pickup and we have thrown something away for nothing.
        for (const swap of overfarmPlan.swaps) {
          if (!pickupAllowed(swap.take.id, swap.take.name)) continue;
          for (const giving of swap.drop) {
            // An explicit planned ID never falls back to a different same-name object.
            const inv = c.inventory || [];
            const held = giving.id != null ? inv.find(o => o.id === giving.id) :
              inv.find(o => (c.rsc.get(o.nameRsc) || o.name) === giving.name && !keepIds.has(Number(o.id)));
            if ((c.equipment?.()?.equipped ?? []).some(e => e.id === held?.id)) continue;
            if (!held) continue;
            let stationWithdrew = false;
            await this.pacer.submit('drop', () => {
              if (!pickupAllowed(swap.take.id, swap.take.name)) { stationWithdrew = true; return; }
              if ((c.equipment?.()?.equipped ?? []).some(e => e.id === held.id)) return;
              if ([...(this._overfarmKeepIds?.() ?? [])].some(id => Number(id) === Number(held.id))) return;
              if (typeof beforeMutation === 'function') beforeMutation('drop', { target_id: held.id });
              return c.drop([dropSpec(held, giving.amount)]);
            }).catch(() => {});
            if (stationWithdrew) break;
            this._overfarm.dropped++;
            refused.push({ id: held.id, name: giving.name, dropped: true,
                           why: `traded away for ${swap.take.name}: ${swap.why}` });
          }
        }
        if (overfarmPlan.swaps.length) {
          await this.pacer.submit('read', () => c.requestInventory()).catch(() => {});
          await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
        }

        const wanted = new Set(overfarmPlan.take.map(t => t.id));
        for (const skipped of overfarmPlan.leave) {
          refused.push({ id: skipped.id, name: skipped.name, why: skipped.why });
          this._overfarm.left++;
        }
        cands = cands.filter(o => wanted.has(o.id));
      }
    }

    for (const n of brokenSkipped)
      refused.push({ item: n, why: 'BROKEN — the server says it has been shattered. It cannot be ' +
                                   'wielded or sold, and its name does not say so, which is why the ' +
                                   'fleet used to carry them for ever. Left on the floor.' });
    for (const n of unconfirmedSkipped)
      refused.push({ item: n, why: 'UNCONFIRMED — weapon or armour whose condition a look did not confirm ' +
                                   '(an empty look, or the inspection failed). Gear is taken only when a look ' +
                                   'says it is not broken; it stays on the floor and is looked at again next sweep.' });
    for (const n of [...new Set(shedSkipped)])
      refused.push({ item: n, why: 'a spare weapon past maxWeapons, or one this character just shed — ' +
                                   'left on the floor rather than carried until a rare town trip' });
    for (const n of cursedSkipped)
      refused.push({ item: n, why: 'CURSED — it equips itself, cannot be removed without an ' +
                                   'uncurse spell, and makes you easier to hit. Leave it.' });
    for (const id of chaliceSkipped)
      refused.push({ id, item: 'Chalice of the Rain', why: 'already carrying a chalice — a second one ' +
                                   'would be poured into the first and destroyed (chalice.kod NewOwner)' });
    // THE WEAPON RESERVE: A PICKUP MAY NOT TAKE THE ROOM THE NEXT WEAPON NEEDS (m59-weapon-reserve.mjs).
    //
    // Prod 2026-11-18: four farmers unarmed for one to five hours each, 50 to 62 bulk free against the 70 a conjured
    // weapon needs, because this loop filled every pack to the last unit and nothing regenerates pack space. While the
    // keeper says a reserve is in force (a body that fights, with no usable spare aboard), an item whose whole stack
    // would leave less than the reserve free in EITHER dimension stays on the floor and says so. A weapon this body
    // may wield is never refused for it -- that pickup is what the reserve is for -- and once one is aboard as a
    // spare the rest of the sweep fills the pack as before. Free space is the load as weighed (an upper bound when
    // something is unweighed), less what this sweep has already taken; an unweighed item is taken as before.
    const reserveNeed = weaponReserve?.reserve ?? null;
    let reserveFree = null, usablePicked = 0, reserveLeft = 0;
    if (reserveNeed) {
      const cap = skills.carryCapacity(c);
      if (cap?.known && cap.load)
        reserveFree = { bulk: cap.bulk_max - cap.load.bulk, weight: cap.weight_max - cap.load.weight };
    }
    // Waived mid-sweep only by a spare this sweep picked up -- never when the reserve is in force BECAUSE of a hoard of
    // surplus spares (`surplus`): those are what filled the pack, not a replacement.
    const reserveWaived = () => !weaponReserve?.surplus &&
      (Number(weaponReserve?.usable_carried) || 0) + usablePicked - (weaponReserve?.unarmed ? 1 : 0) >= 1;
    for (const o of cands) {
      if (cancelled()) { wasCancelled = true; break; }
      const name = c.rsc.get(o.nameRsc);
      if (!pickupAllowed(o.id, name)) continue;
      let reserveCost = null, isReplacement = false;
      if (reserveNeed && !reserveWaived()) {
        const unit = unitCost(name), n = Number(o.amount) > 0 ? Number(o.amount) : 1;
        reserveCost = unit.known ? { bulk: unit.bulk * n, weight: unit.weight * n } : null;
        try {
          isReplacement = replacementIds.has(o.id) || (skills.weaponScore(name || '') > 0 &&
            typeof weaponReserve.mayWield === 'function' && weaponReserve.mayWield(name, o) == null);
        } catch { isReplacement = false; }
        const verdict = reservePickup({ free: reserveFree, reserve: reserveNeed, cost: reserveCost, replacement: isReplacement });
        if (!verdict.take) { refused.push({ id: o.id, name, why: verdict.why }); reserveLeft++; continue; }
      }
      setIntentTarget(this,{kind:'pickup',object_id:o.id});
      const me = c.self;
      // UserGet measures MANHATTAN distance and refuses past 7, so only walk when
      // we actually have to — most drops are already in reach.
      if (me && (Math.abs(o.col - me.col) + Math.abs(o.row - me.row)) > 7) {
        if (stayPut) {
          refused.push({ id: o.id, name,
                         why: 'more than seven squares away, and we are holding a safe spot — ' +
                              'walking over to it would give up the wall' });
          continue;
        }
        const spot = this.world.approachSquare(o.col, o.row);
        if (!spot) { refused.push({ id: o.id, name, why: 'cannot reach it through the geometry' }); continue; }
        const walk = await this.walkTo(spot.col, spot.row, {
          maxSteps: Math.max(30, spot.steps + 10), movementGeneration, controlToken,
          beforeMutation: typeof beforeMutation === 'function'
            ? (packet, detail) => beforeMutation(packet, { ...detail, target_id: o.id })
            : null,
        });
        if (!walk.arrived) { refused.push({ id: o.id, name, why: walk.reason || 'could not get there' }); continue; }
      }
      if (cancelled()) { wasCancelled = true; break; }
      const before = c.evSeq;
      let sent = false;
      await this.pacer.submit('get', () => {
        if (!pickupAllowed(o.id, name)) return;
        if (typeof beforeMutation === 'function') beforeMutation('get', { target_id: o.id });
        sent = true;
        return c.get(o.id);
      });
      if (!sent) continue;
      const ev = await c.waitFor({ since: before, kinds: ['got', 'message', 'vanished'], timeoutMs: 3000 });
      const got = ev.events.find(e => e.kind === 'got');
      if (got) {
        taken.push({ id: o.id, name, amount: o.amount || undefined, icon_rsc: o.iconRsc });
        // What it took comes off the room this sweep may still use; a wieldable weapon counts toward the spare.
        if (isReplacement) usablePicked++;
        if (reserveFree && reserveCost) reserveFree = { bulk: reserveFree.bulk - reserveCost.bulk, weight: reserveFree.weight - reserveCost.weight };
      }
      else refused.push({ id: o.id, name, why: ev.events.filter(e => e.text).map(e => e.text).join('; ') || 'no reply' });
    }
    // The pack stopped at the reserve line this sweep: remembered so the sell trigger can call it full
    // (Autopilot.checkIfShouldSell, reserveReached), with the free space it stopped at.
    if (reserveLeft && reserveFree) this._weaponReserveLeft = { at: Date.now(), free: reserveFree, left: reserveLeft };
    setIntentTarget(this,null);
    if (!wasCancelled) {
      await this.pacer.submit('read', () => c.requestInventory());
      await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 });
    }

    // SOMETHING ENTERED THE PACK, AND UNTIL NOW NOTHING SAID SO.
    //
    // The ledger already records what a character kills, buys, spends and dies of — but not
    // what it PICKED UP, which is the one that decides whether the thing in the pack is worth
    // a trip. Anybody wanting to react to loot had to poll every pack and diff it.
    //
    // Emitted here because this is the single place a floor drop becomes a carried item: the
    // pickup atomic deliberately depends on nothing, and every other route in (a trade, a
    // purchase, the operator's own client) already has its own record or is outside the
    // harness entirely. `taken` is what the server CONFIRMED with a `got`, never what was
    // asked for — a refusal is a sentence spoken to the room here, as everywhere.
    //
    // WHAT SUBSCRIBES TO THIS IS NOT THIS REPOSITORY'S BUSINESS. Which loot is worth
    // abandoning a hunt for is a fleet's bet, and it lives in substrate/hooks. This states
    // the fact and stops.
    //
    // NOTE FOR A HANDLER: recordEvent fires hooks in whatever process calls it, and lootFloor
    // runs in the KEEPER — one keeper, the one that looted, not the broker and not all
    // twenty-one. A handler that starts a fleet-wide anything from here starts it once per
    // looting character. Act on `character`, or check argv[1] before doing something global.
    if (taken.length) {
      // The PvP record keeps what fell when an enemy died (m59-combat-mode.mjs notePvpLoot).
      try { this.combat?.notePvpLoot?.(taken, c); } catch { /* evidence only */ }
      try {
        recordEvent(c.me?.name ?? this.name ?? null, 'looted', {
          agent: this.name ?? undefined,
          // A ROOM IDENTIFIER CARRIES ITS SPACE, AND THERE ARE TWO OF THEM.
          //
          // `c.room.id` is the SERVER'S ROOM OBJECT ID, assigned from BP_PLAYER's `roomId`
          // (m59-client.mjs:1378). `world.room.num` is the MAP NUMBER — 39, 114, 544 — which
          // is what the bake, the router, `travel`, every ledger and every human use.
          // They are different spaces: the Valley of Ileria is object 1386 and room 544.
          //
          // This line has now been wrong twice, in opposite directions, and the second was
          // worse than the first. `c.room?.num` was always undefined, so every row read
          // `room: null` — honest, if useless. "Fixing" it to `c.room?.id` filled the field
          // with 1386, which is not a room number in any table anything else consults: a
          // confident answer in a language nothing else speaks. A null says "I do not know";
          // a wrong-space number says "544" and is believed.
          //
          // AND AN OBJECT ID IS NOT EVEN STABLE. They are renumbered by `save game` — which
          // is why this ledger is keyed on character NAME and not on object id. So `1386`
          // was not merely the wrong language, it was a language whose words change meaning
          // at the next checkpoint: rows written either side of a save would disagree about
          // the same room while both looked perfectly well-formed.
          //
          // `world.room` resolves by roomNameRsc/roomRsc against the baked map
          // (m59-world.mjs:493) and is the same idiom the hit book uses twelve hundred lines
          // up. If the map does not know the room this is null again, which is correct.
          room: this.world?.room?.num ?? null,
          // icon_rsc names an unidentified item's class (m59-item-signature.mjs).
          items: taken.map(t => ({ id: t.id, name: t.name, amount: t.amount, icon_rsc: t.icon_rsc })),
          count: taken.length,
        });
      } catch { /* a ledger write must never cost us the loot we just picked up */ }
    }

    // WHAT THIS KILL DROPPED, TAKEN OR NOT — the denominator `looted` cannot supply. Only after
    // a kill (fight() hands us `kill.before`); a sweep of an old floor is not a drop.
    if (floorSeen) {
      try {
        const items = killDropItems({ floor: floorSeen, before: kill.before, taken, refused,
                                      cancelled: wasCancelled });
        if (items?.length) recordEvent(c.me?.name ?? this.name ?? null, 'kill_drop', {
          agent: this.name ?? undefined,
          creature: kill.name ?? null,
          room: this.world?.room?.num ?? null,
          items,
          count: items.length,
          taken: items.filter(i => i.taken).length,
        });
      } catch { /* bookkeeping must never interrupt play */ }
    }

    // THE SIFT COUNTER IS WHAT MAKES `overfarm_percent` MEASURABLE, and it counts what the
    // hands passed over, not what came home: an item picked up and later traded away is the
    // whole evidence that overfarming happened. Accumulated from `taken` — what the server
    // CONFIRMED with a `got` — never from what was asked for.
    if (this._overfarm && taken.length) {
      for (const t of taken) {
        const cost = unitCost(t.name);
        if (cost.known) this._overfarm.sifted += cost.cost * (t.amount || 1);
        this._overfarm.stream.push({ name: t.name, amount: t.amount || 1 });
      }
      this._overfarm.taken += taken.length;
    }

    return { taken, refused,
             carrying: c.inventory.map(o => ({ id: o.id, name: c.rsc.get(o.nameRsc), amount: o.amount || undefined })),
             ...(overfarmPlan ? { overfarm: { phase: overfarmPlan.phase,
                                              pack_percent: overfarmPlan.pack_percent,
                                              sifted_percent: overfarmPlan.sifted_percent,
                                              swapped: overfarmPlan.swaps.length,
                                              why: overfarmPlan.why } } : {}),
             ...(wasCancelled ? { cancelled: true,
               note: 'loot intent stopped before the next paced item action' } : {}) };
  }

  // Offer one item to a merchant and either read the price or complete the sale.
  // Selling is the trade protocol, so this is offer -> wait for the money
  // counteroffer -> accept (or cancel, when we only wanted the quote).
  async sellOne(merchantRef, item, confirm, { expectedPrice = null } = {}) {
    const c = this.need();
    const liveItem=(c.inventory||[]).find(o=>o.id===item.id);
    if(!liveItem)return {sold:false,offered_price:null,note:'item is no longer carried'};
    const heldBefore=liveItem.amount||1, offeredAmount=liveItem.amount>0?item.amount:1;
    if (!(offeredAmount>0) || offeredAmount>heldBefore)
      return {sold:false,offered_price:null,note:'offered quantity is no longer carried'};
    const intentItem={id:item.id,name:c.rsc.get(liveItem.nameRsc)||liveItem.name||''};
    const blocked=saleBlocked(this,intentItem);
    if(blocked)return {sold:false,offered_price:null,note:blocked};
    const t = typeof merchantRef === 'object' && merchantRef !== null ? merchantRef : { id: Number(merchantRef) };
    const before = c.evSeq;
    await this.pacer.submit('trade', () => c.offer(t.id, [liveItem.amount > 0 ? { id: item.id, amount: item.amount } : item.id]));
    // Wait for the COUNTEROFFER specifically: our own echo always lands first, and
    // listening for both makes every sale look like a refusal.
    const ev = await c.waitFor({ since: before, kinds: ['countered', 'trade-ended'], timeoutMs: 8000 });
    const countered = ev.events.find(e => e.kind === 'countered');
    const all = c.eventsSince(before);
    const said = all.filter(e => e.kind === 'said' && e.speaker === t.id).map(e => e.text);
    if (!countered) {
      await this.pacer.submit('trade', () => c.cancelOffer());
      return { sold: false, offered_price: null, merchant_said: said,
               note: said.length ? 'the merchant refused out loud' : 'no counteroffer came back' };
    }
    const price = (c.trade?.theirs || []).reduce((n, i) => n + (i.amount || 1), 0);
    if (!confirm) {
      await this.pacer.submit('trade', () => c.cancelOffer());
      return { sold: false, offered_price: price, merchant_said: said, note: 'quote only' };
    }
    const held=await this.pacer.submit('trade', () => {
      const current=(c.inventory||[]).find(o=>o.id===item.id);
      const currentPrice = (c.trade?.theirs || []).reduce((n, i) => n + (i.amount || 1), 0);
      if (expectedPrice !== null && (price !== expectedPrice || currentPrice !== expectedPrice)) {
        c.cancelOffer();
        return 'merchant quote changed before acceptance';
      }
      const reason=!current||c.rsc.get(current.nameRsc)!==intentItem.name
        ? 'item changed during the offer' : saleBlocked(this,intentItem);
      if(reason){c.cancelOffer();return reason;}
      c.acceptOffer();return null;
    });
    if(held)return {sold:false,offered_price:price,merchant_said:said,note:held};
    await new Promise(r => setTimeout(r, 1400));
    await this.pacer.submit('read', () => c.requestInventory());
    await c.waitFor({ kinds: ['inventory'], timeoutMs: 4000 });
    const remaining=c.inventory.find(o=>o.id===item.id);
    const removed=heldBefore-(remaining?(remaining.amount||1):0);
    return { sold: removed>=offeredAmount, amount: removed, offered_price: price, merchant_said: said,
      ...(removed<offeredAmount?{note:'sale did not remove the offered quantity'}:{}) };
  }

  // CHECKED CROSSING OVERRIDES (m59-crossing-overrides.mjs): a hop the ordinary exit walk cannot
  // take, and the procedure that takes it instead. Session.travel asks on every hop; a session
  // without these methods (the text-lifted fake in m59-travel-test) behaves exactly as before.
  // `crossingOverrideDeps` is a test seam only (m59-crossing-overrides-test); nothing sets it live.
  //
  // A LIVE PLAYER PORTAL (m59-portals.mjs) is asked first, and only for a hop the planner named
  // `kind: 'portal'`: World.route spliced it in from the registry. A failed crossing marks the
  // entry failed in the registry AND in this World's own `refusedPortals`, and answers
  // `fallback: true` — travel then re-plans on foot instead of ending the journey.
  async crossingOverride(from, to, { movementGeneration = this.movementGeneration, controlToken, hop = null } = {}) {
    if (hop?.kind === 'portal' && hop.portal_id) {
      const { loadPortals, crossPortal, portalLiveness } = await import('./m59-portals.mjs');
      const refuse = (reason) => { (this.world.refusedPortals ??= new Set()).add(hop.portal_id);
        return { applied: true, id: hop.portal_id, kind: 'portal', crossed: false, fallback: true, reason }; };
      let entry = null;
      try { entry = (this.portalEntries?.() ?? loadPortals().portals).find(p => p.id === hop.portal_id) ?? null; }
      catch (e) { return refuse(`portal registry unreadable: ${e.message}`); }
      if (!entry) return refuse(`portal ${hop.portal_id} is no longer in the registry`);
      const l = portalLiveness(entry);
      if (!l.live) return refuse(`portal ${hop.portal_id} is not live: ${l.why}`);
      const r = await crossPortal(this, entry, { movementGeneration, controlToken,
        isInterrupted: () => this.movementWasCancelled(movementGeneration, controlToken),
        by: this.agentName ?? this.name ?? null, deps: this.portalCrossDeps ?? {} });
      if (!r.crossed && !r.cancelled) (this.world.refusedPortals ??= new Set()).add(hop.portal_id);
      return r;
    }
    const { crossingOverrideFor, runCrossingOverride } = await import('./m59-crossing-overrides.mjs');
    const row = crossingOverrideFor(from, to);
    if (!row) return null;
    return runCrossingOverride(this, row, { isInterrupted: () => this.movementWasCancelled(movementGeneration, controlToken),
      deps: this.crossingOverrideDeps ?? {} });
  }
  async destinationOverride(room, at, { movementGeneration = this.movementGeneration, controlToken } = {}) {
    const { destinationOverrideFor, runCrossingOverride } = await import('./m59-crossing-overrides.mjs');
    const row = destinationOverrideFor(room, at);
    if (!row) return null;
    return runCrossingOverride(this, row, { isInterrupted: () => this.movementWasCancelled(movementGeneration, controlToken),
      deps: this.crossingOverrideDeps ?? {} });
  }

  // Travel to another room, hop by hop, replanning at each arrival. Replanning per
  // hop rather than trusting the whole route up front matters because a conditional
  // edge exit's destination depends on where along the boundary we crossed, so the
  // room we actually land in is not always the one the plan named.
  // `onHop` IS A PAUSE POINT, NOT AN ABORT. It is awaited once per room, after arriving
  // and before choosing the next exit, and whatever it does the journey continues
  // afterwards.
  //
  // That asymmetry is the whole design and it is easy to get backwards. A journey is 3
  // rooms at the median and 10 at p90, and a character that gives up in the middle of one
  // is not safe — it is stranded in a worse room than either end, with the same walk still
  // to do and less health to do it with. Travel in this game is dangerous and there is no
  // version of it that is not; the only thing worth doing between rooms is stopping
  // somewhere defensible until you can go on. So the hook may take as long as it likes and
  // its return value is ignored: cancellation stays the caller's business, through
  // `cancelMovement`, which this loop already honours at the top of every iteration.
  //
  // It is awaited AFTER the arrival settle, so the room contents have landed and anything
  // deciding where to stand is looking at a room it can actually see.
  // ONE CALL IS THE WHOLE JOURNEY. `stumbles` is why.
  //
  // This used to return `arrived: false` the moment any single hop failed, which made a
  // cross-world trip a coin flip that the CALLER had to keep flipping — m59-supervise
  // wrapped it in three tries, and a run that did not (a rent errand, measured here) had
  // Clifford fail to reach a bank twice and Waldorf twice, from one attempt each, while
  // the identical call succeeded on the second or third go every time.
  //
  // The failures are transient and the route is RESUMABLE: each attempt re-plans from
  // wherever the character actually got to, so a retry continues the journey rather than
  // restarting it. "start is outside the room grid" is the classic one — the character
  // arrives at an edge, its coordinates read as off the grid for an instant, and the next
  // edge cannot be computed. Nothing is wrong; the position has not settled.
  //
  // So the retry belongs HERE, once, rather than in every caller — because a caller that
  // forgets it does not get a slower journey, it gets a character stranded halfway across
  // the world with the trip reported as finished.
  //
  // A STUMBLE IS NOT A HOP. They are counted separately so `maxHops` still means what it
  // says: re-settling in the same room must not eat the budget for crossing rooms, or a
  // long trip through one sticky doorway would run out of journey before it ran out of
  // patience.
  // A MOVE ORDER TO A SQUARE IN THIS ROOM, THROUGH THE ROOM'S OWN DOORS WHEN IT HAS THEM. See
  // m59-navigate.mjs: in a room that is one floor it is `walkTo` (or `walkFine` for a fine target)
  // and nothing else; in Castle Victoria and the other split rooms it crosses the internal doors or
  // the out-and-back bridge the room connector graph names, then walks the last leg.
  // COORDINATE CONTRACT: `target` is `{ row, col }`, plus `{ x, y }` in KOD units for a fine arrival.
  navigateTo(target, options = {}) {
    let policy = null;
    try { policy = autopilotIfAny(this.name)?.policy ?? null; } catch { policy = null; }
    return navigateInRoom(this, target, { policy, ...options });
  }
  // THE OUT-AND-BACK BRIDGE TO A JOURNEY'S EXIT (m59-navigate.mjs bridgeTowardExits): null when no
  // bridge is needed, else the crossing's answer. A method so travel's offline fixtures can omit it.
  bridgeTowardExits(targets, options = {}) {
    let policy = null;
    try { policy = autopilotIfAny(this.name)?.policy ?? null; } catch { policy = null; }
    return bridgeTowardExits(this, targets, { policy, ...options });
  }

  async travel(toRoomNum, {
    allowRescue = true,
    origin = null,
    // ROOMS THIS JOURNEY PLANS AROUND, on top of the session's barred rooms (operator, 2026-09-28:
    // "Marco can also detour around the flatlands if it's blocked by ants/spiders"). The router
    // already takes an avoid set (World.route); a journey could not say what to add to it.
    avoid = null,
    // Going into a room on the NEVER_ENTER list, on purpose, with a reason that is recorded.
    // Both halves are required: an override nobody has to justify is just a hole.
    allowHazard = false,
    hazardWhy = null,
    maxHops = 25,
    maxStumbles = 6,
    movementGeneration = this.movementGeneration,
    controlToken,
    onHop = null,
    // Baked-track stations rest inside rideTrack, below the room-boundary hook. Surface
    // those stops separately instead of turning them into another onHop, which would also
    // run boundary behaviour and change the journey merely to count it.
    onTrackRest = null,
    // WHICH SIDE OF THE DESTINATION, when the destination has sides. A square in the
    // destination room that the arrival must be able to walk to. Omit it and travel
    // behaves exactly as it always did. See doorsLandingNear.
    arriveNear = null,
    // A ROOM THAT IS WORKED, NOT WALKED. `(hereRoomNum, toRoomNum) => boolean`: true ends the
    // journey on arrival there with `handed_off: true`, before any route is planned, so the
    // caller's keeper can work the room (the lever puzzle in 2600, m59-leverpuzzle.mjs). The
    // bake models such a room with its doors shut, so walking at it only exhausts hops and
    // stumbles. Omit it and travel behaves exactly as it always did.
    handOffAt = null,
    // A SURVIVAL EXIT'S PASS THROUGH THE CONFINEMENT GUARD: `{ to, why }`, decided by Autopilot.travel
    // (m59-survival-edge.mjs, probationary). See `edgePassAllows`. Omit it and nothing changes.
    edgePass = null,
    // A SQUARE IN THE DESTINATION, `{ row, col }`. Arrival in the room is still arrival; when the
    // square is a declared destination override (a node's meld box, m59-crossing-overrides.mjs)
    // the room's checked node route walks the last part. Any other square changes nothing.
    arriveAt = null,
    // A DESTINATION THAT MOVES: `{ to, next }`, held by the caller. `to` is read again before every
    // hop is planned, so a follower goes on after his leader without ending one journey and starting
    // another; `next` is written back, the room this body is walking to now. A new journey in every
    // room forgets the door it came in by, and with it the recorded track across the room.
    course = null,
  } = {}) {
    // A SQUARE IN THE DESTINATION IS ALSO WHICH SIDE OF IT TO ARRIVE ON. 38 -> 39 has a stair into
    // each half of 39 and nothing between the halves; without this the journey took the baked
    // anchor's stair and the last leg had to go back down and up the other one.
    if (arriveAt && !arriveNear && Number.isFinite(Number(arriveAt.row)) && Number.isFinite(Number(arriveAt.col)))
      arriveNear = { row: Number(arriveAt.row), col: Number(arriveAt.col) };
    this.edgePass = edgePass && Number.isFinite(Number(edgePass.to))
      ? { to: Number(edgePass.to), from: Number(this.world?.room?.num), generation: movementGeneration,
          ...(Array.isArray(edgePass.rooms) ? { rooms: edgePass.rooms.map(Number).filter(Number.isFinite) } : {}),
          until: Date.now() + (Array.isArray(edgePass.rooms) ? 1_200_000 : 120_000), why: edgePass.why ?? null }
      : null;
    if (allowRescue) {
      const {tryRescueTravel} = await import('./m59-rescue-travel.mjs');
      const shortcut = await tryRescueTravel(this, toRoomNum, {origin, avoid, allowHazard, hazardWhy,
        maxHops, maxStumbles, movementGeneration, controlToken, onHop, onTrackRest, arriveNear, handOffAt});
      if (shortcut) return shortcut;
    }
    const log = [];
    // TIME EXPOSED, PER MAP. See m59-transits.mjs for why this is the number worth having
    // and why "damage taken in transit" is not: there is no safe travel in this game and
    // there is not meant to be. Every second inside a map is a second something can reach
    // you, so the crossing time is the part we actually control.
    //
    // The clock starts here rather than at the first hop, because "told to travel" to
    // "out of the first room" is time in the room exactly like any other.
    const journeyId = `${this.name}-${Date.now().toString(36)}`;
    let enteredAt = Date.now();
    let hops = 0, stumbles = 0, totalStumbles = 0, pocketEscaped = false, mainRegionEscaped = false;
    let overrideTried = null;
    // WHICH DOOR WE CAME IN BY, because that is half of a track's identity. A crossing of a
    // room is not one route, it is one per entrance — Western border of the Twisted Wood is
    // entered from three different rooms and leaves by three more — so a book keyed only on
    // the destination would hand every arrival the same approach, which is the mistake
    // `anchorFor` exists to make inexpressible. Null on the first hop: we did not walk in.
    let cameFromRoom = null;
    // Exact directed hops this journey has already exhausted. A room number is too broad:
    // failing A->B says nothing about reaching B from C, and says nothing about another
    // character. World.route accepts this exact `from>to` unit and may relax it only when
    // there is no other graph route; if that permissive pass hands the same hop back, the
    // loop below reports one stable terminal result instead of walking the same boundary
    // again. Nothing here is persisted beyond this journey.
    const exhaustedHops = new Map();
    // Hops walked to where the plan wanted, by `from>to`. The planner may answer a spent door with "out
    // to the neighbour and in again", or a landing that cannot go on with "back the way you came", and it
    // answers so every time: 2500 <-> 27 and 2501 <-> 2502 were walked until maxHops (lab, 2026-12-27).
    const walkedHops = new Map(); let plannedHop = null;
    const bridgeCrossings = new Map();   // room -> out-and-back bridges crossed this journey
    let retriedDirectBodyBlock = false;
    // ONE DOOR PER JOURNEY. A room that needs its door opened needs it once; a second attempt
    // after the first failed is a five-second cycle spent on the same refusal, which is the
    // loop this whole change exists to end rather than to relocate.
    let doorTried = false;
    // Doors worked before an exit walk this journey (see `exitsBehindShutDoor` below).
    const exitDoorsOpened = [];
    let exitDoorRefused = false;
    let guildExitTried = false;
    // A WRONG-ROOM LANDING DOES NOT BAN THE HOP IT AIMED FOR.
    //
    // This kept a journey-scoped set and added to it whenever a crossing landed in the wrong
    // room. It cascaded exactly as the operator warned it would: in one leg, ten wrong-room
    // crossings banned SIX GOOD HOPS —
    //
    //   586->585   50->61   587->576   587->597   586->596   586->50
    //
    // the first hop of a perfectly good road out of Tos, the way BACK to Tos, and both ways
    // onward from the Main gate. With those gone the router had almost nothing left and set
    // off for the border of the Badlands. Hops that had taken twenty seconds started taking
    // four hundred.
    //
    // None of those edges is false. Every one is walkable, and what fails is that the body
    // drifts across a boundary whose exit is chosen BY ROW, firing the neighbour's door
    // instead of ours. Deleting the door to work around a drift is how a movement bug
    // becomes a map that shrinks every time a character stumbles.
    //
    // `exhaustedHops` above is narrower evidence: leaveViaAny has actually spent its bounded
    // candidate set without leaving the room. That exact executor result may steer this one
    // journey; an unplanned landing, a guessed cause, or a remembered map opinion may not.

    // Let the position settle and the room re-publish itself, then try again from
    // wherever we actually are. Returns false when the patience is spent.
    //
    // TWO COUNTERS, because they answer different questions. `stumbles` is CONSECUTIVE and
    // is the patience budget — it resets on every real hop, so one sticky doorway early on
    // must not shorten the patience available to a sticky doorway later. `totalStumbles` is
    // the whole journey's, and is what gets reported: a trip that arrived after eleven
    // retries arrived, but it is not the same event as one that walked straight there, and
    // a report that reset to zero on success could not tell them apart.
    // DYING MID-JOURNEY PUTS YOU SOMEWHERE WITH NO EXITS, AND STUMBLING THERE IS FREE
    // ONLY IN THE SENSE THAT IT ACHIEVES NOTHING.
    //
    // The Underworld publishes no exits in the room graph — "six teleporters, and that is
    // all" — so a journey that dies on the way spends its whole stumble budget re-reading a
    // room and re-planning a route that cannot exist. Measured on Tos -> North Barloque: the
    // character died in The Flatlands and then stumbled seven times over THIRTEEN MINUTES,
    // each one reporting "no route from 1 to 101 in the graph". Two runs of that were
    // recorded at 795s and 799s and read, from outside, as a slow journey with a wrong turn.
    // It was a corpse.
    //
    // Escaping is a thing this repository already knows how to do, and it is what the
    // character needs before any route exists. One attempt, because a second is the same
    // attempt: if it did not work, the journey is genuinely over and should say so rather
    // than spend ten more minutes proving it.
    let escapedUnderworld = false;
    const leaveTheUnderworld = async () => {
      if (escapedUnderworld) return false;
      escapedUnderworld = true;
      log.push({ stumble: stumbles + 1, at: this.world.room?.name ?? null,
                 reason: 'died on the way — the Underworld has no exits in the graph',
                 note: 'escaping before re-planning' });
      const out = await this.escapeUnderworld?.({ movementGeneration, controlToken })
        .catch(() => null);
      if (out?.left) { escapedAfterDeath = true; return true; }
      const skills = await import('./m59-skills.mjs').catch(() => null);
      const r = await skills?.escapeUnderworld?.(this, {}).catch(() => null);
      if (r?.left) escapedAfterDeath = true;
      return !!r?.left;
    };
    // A DEATH ENDS THE JOURNEY. The escape above used to hand straight back to the loop, which re-planned to the old
    // destination and walked there at post-death health: Scooter (t21) died in Ko'catan 2125 on a survival_exit journey
    // to 2115 (2026-10-27 16:20), and an escape that lands him in the Aerie Guest House would have walked him back into
    // the jungle at ~7/93. Arriving dead-tired is the Cccc pattern (CLAUDE.md, "A JOURNEY IS NOT AN ERRAND"). So once the
    // body is out of the Underworld the journey reports `died_on_the_way` and the keeper's own recovery decides what next.
    let escapedAfterDeath = false;

    // BLEED SLOWLY ENOUGH AND ANY ROAD KILLS YOU. STOP AT A WALL AND HEAL.
    //
    // The operator's reading of the deaths, and it is a better model than the one I had:
    // what kills a traveller is not which room it crossed but how long it was out there
    // while hurt and never stopping. A slow trip that never heals arrives dead on a road a
    // fast one walks safely.
    //
    // A safe wall IS the coarse grid and the BSP disagreeing — the fleet's own book measures
    // 44% of held squares at such a disagreement against 24% of ordinary floor — and the
    // whole point of one is that a monster cannot reach you there. So mid-journey recovery
    // is not a detour into safety, it is a step to the nearest square the room already
    // offers, and then sitting until whole.
    //
    // Between hops, because that is where a journey has a choice: crossing a room is
    // committed, arriving somewhere new is the moment to look at the health bar. Doctrine
    // still holds — a planned trip completes as fast as possible while being attacked and
    // does not stop to FIGHT. This does not fight; it stands where nothing can swing.
    const healBelow = Number(process.env.M59_TRAVEL_HEAL_BELOW || 0.7);
    const healToward = Number(process.env.M59_TRAVEL_HEAL_TO || 0.95);
    const healMs = Number(process.env.M59_TRAVEL_HEAL_MS || 90000);
    let healed = 0;
    const healAtAWall = async () => {
      const c = this.need();
      const v = c.vitals?.() ?? {};
      const { hp, max } = readHealth(v);
      if (!Number.isFinite(hp) || !Number.isFinite(max) || max <= 0) return false;
      if (hp / max >= healBelow) return false;
      const geo = this.world?.geometry;
      const me = c.self;
      if (!geo?.collisionReady || !me) return false;
      // The nearest square the room offers where a body cannot be reached. Null is a
      // perfectly ordinary answer — plenty of rooms have none — and it means carry on.
      let spot = null;
      try {
        spot = nearestSafeSpot(geo, { row: me.row, col: me.col },
                               { within: 14, room: Number(this.world?.room?.num) || null,
                                 unreachable: this.shelterPolicy?.unreachable?.(this.world?.room?.num) ?? null });
      } catch { spot = null; }
      if (!spot) return false;
      const shelterRoom = this.world?.room?.num;
      const walked = await this.walkTo(spot.col, spot.row,
        { maxSteps: 40, movementGeneration, controlToken }).catch(() => null);
      if (!walked?.arrived || walked.left_room
          || this.movementWasCancelled(movementGeneration, controlToken)
          || this.world?.room?.num !== shelterRoom
          || c.self?.col !== spot.col || c.self?.row !== spot.row) return false;
      log.push({ healing_at: { row: spot.row, col: spot.col },
                 room: this.world?.room?.name ?? null, from: Math.round(100 * hp / max) + '%' });
      await this.pacer.submit('rest', () =>
        this.movementWasCancelled(movementGeneration, controlToken) ? false : c.rest()).catch(() => null);
      const until = Date.now() + healMs;
      let last = hp, quiet = 0;
      while (Date.now() < until) {
        if (this.movementWasCancelled(movementGeneration, controlToken)) break;
        await new Promise(r => setTimeout(r, 3000));
        const now = c.vitals?.()?.health?.value ?? c.vitals?.()?.health;
        if (!Number.isFinite(now)) break;
        if (now / max >= healToward) break;
        // FALLING means this is not shelter after all, and sitting still to be killed is
        // the opposite of the point.
        if (now < last) break;
        if (now === last && ++quiet >= 4) break;
        if (now > last) quiet = 0;
        last = now;
      }
      await this.pacer.submit('rest', () =>
        this.movementWasCancelled(movementGeneration, controlToken) ? false : c.stand()).catch(() => null);
      const after = c.vitals?.()?.health?.value ?? c.vitals?.()?.health;
      if (Number.isFinite(after) && after > hp) healed++;
      return true;
    };

    // The entry packet can precede our position in room contents. Capture once
    // after the inland nudge, or after contents settle if it was still unknown.
    // `door` remains in the source room for choosing the return door.
    const rememberEntryLanding = (observedAfter) => {
      const entry = this.enteredVia, me = this.world?.self ?? this.client?.self;
      if (!entry || entry.landing || entry.room !== Number(this.world?.room?.num)
          || !Number.isFinite(me?.col) || !Number.isFinite(me?.row)) return;
      entry.landing = { room: entry.room, col: me.col, row: me.row,
        x: me.x ?? null, y: me.y ?? null, observed_after: observedAfter };
    };

    // Every completed crossing pays the same recovery checks, including tracks.
    const finishHop = async () => {
      if (this.movementWasCancelled(movementGeneration, controlToken))
        return this.cancelledMovement({ log });
      await healAtAWall().catch(() => false);

      // Arriving brings a fresh BP_PLAYER, and with it the identity the world model
      // needs; give the room contents a moment to land as well.
      if (this.movementWasCancelled(movementGeneration, controlToken))
        return this.cancelledMovement({ log });
      await this.pacer.submit('read', () => this.client.roomContents());
      await this.client.waitFor({ kinds: ['room-contents'], timeoutMs: 2500 });
      rememberEntryLanding('arrival_settle');

      // THE PAUSE POINT. One per room, with the room already visible.
      if (this.movementWasCancelled(movementGeneration, controlToken))
        return this.cancelledMovement({ log });
      //
      // A p90 journey is ten of these, so this is the difference between one 87-second
      // await nothing can reach into and ten 9-second ones with a decision between each.
      // Whatever it does, we carry on afterwards — see the note on `onHop` above for why
      // stopping in the middle is not the safer option it looks like.
      //
      // It cannot break the journey by throwing, either. A hook that fails is a hook with
      // a bug in it, and a character halfway between two towns is the worst possible place
      // to discover one; the failure is logged against the hop and the walk continues.
      if (onHop) {
        const room = this.world.room;
        try {
          await onHop({
            room: room ? { num: room.num, name: room.name } : null,
            hop: hops, hops_done: hops, destination: toRoomNum,
            remaining: Math.max(0, (this.world.route(toRoomNum)?.hops?.length ?? 0)),
            journey: journeyId,
          });
        } catch (e) {
          log.push({ from: room?.name ?? null, onhop_failed: e.message,
                     note: 'the between-rooms hook threw; the journey carried on regardless' });
        }
        // The hook can take minutes — holding a wall until health comes back is the whole
        // point of it — so re-check cancellation before committing to another room rather
        // than trusting the check at the top of the next iteration to be soon enough.
        if (this.movementWasCancelled(movementGeneration, controlToken))
          return this.cancelledMovement({ log });
      }

      // The next room's clock starts once we have actually landed and can see. The settle
      // above is charged to arriving, not to the room we just left — otherwise every
      // room's time would carry the previous one's tail and the worst room would always
      // look like whichever came after the real problem.
      //
      // AND AFTER THE HOOK, not before it: a hold at a wall is time spent in the room we
      // are standing in, but it is not time the ROUTE cost, and charging it to the room
      // would make every room a character rested in look like the slowest map in the game.
      enteredAt = Date.now();
      return null;
    };

    // THE ARRIVAL GUARD. ASK WHETHER WE ARE THERE BEFORE REPORTING THAT WE ARE NOT.
    //
    // The destination test lives at the TOP of the loop, so every early return between one
    // top and the next reports failure without ever asking where the body is standing. The
    // check after the loop was added for exactly this reason in the max-hops case — "a
    // journey whose final hop is also its last permitted hop leaves the loop standing in the
    // right room and reported gave up" — and the same hole is open on all six of the others:
    // no route, room not in the graph, no exit to the next hop, an unreachable door, a barred
    // room, and a crossing that landed somewhere else.
    //
    // Every one of those is REACHED FROM SOMEWHERE, and where a hop lands is not always
    // where it aimed — that is now a routine outcome rather than a surprise, since a boundary
    // carrying two exits puts a character in a neighbouring room without asking. Sometimes
    // the neighbour is the destination. A journey that has arrived is finished, whatever the
    // reason it was about to give for stopping.
    const arrivedIfHere = (fallback) => {
      const at = this.world?.room;
      if (at && Number(at.num) === Number(toRoomNum))
        return { arrived: true, room: { num: at.num, name: at.name },
                 hops, stumbles: totalStumbles, log,
                 note: 'arrived — noticed while giving up for another reason: ' +
                       (fallback?.reason ?? 'unstated') };
      return fallback;
    };

    const exhaustedRouteResult = (here, preferredHop = null) => {
      const exhaustedHere = [...exhaustedHops.entries()]
        .filter(([, detail]) => Number(detail.from) === Number(here?.num));
      if (!exhaustedHere.length) return null;
      const [blockedHop, blockedDetail] = exhaustedHere.find(([hop]) => hop === preferredHop)
        ?? exhaustedHere[0];
      const exhausted = exhaustedHere.map(([hop, detail]) => ({ hop, ...detail }));
      // "NO EXIT PROGRESSES" IS A FACT ABOUT ONE SECTOR STATE, AND SOME ROOMS HAVE A SWITCH.
      //
      // The mover enforces the frozen bake, so a room whose doors are baked shut has no exits
      // and says so truthfully. Room 714 breaks into 28 regions that way, with its only exit
      // in one the body cannot reach — and on 2026-09-19 Zoot and Statler sat in it standing
      // ON `r4c28`, which is MAIN_DOOR's trigger, for hours. The verdict was right and the
      // conclusion a reader drew from it was wrong, and nothing in the record distinguished
      // "this room has no way out" from "this room's ways out are shut and can be opened".
      //
      // Additive on purpose: the outcome STRING is unchanged, because `m59-savelog.mjs` and
      // `m59-travel-test.mjs` key on it and a renamed reason would rewrite the stuck-loop
      // history rather than improve it. What changes is that the refusal now carries the
      // door, the square to stand on and the window to cross in.
      let doors = null;
      try {
        doors = operableDoorsBlocking(Number(here.num),
          { row: this.world?.self?.row ?? null, col: this.world?.self?.col ?? null });
      } catch { doors = null; }   // evidence, never a dependency
      log.push({ outcome: 'route_progressing_exits_exhausted', room: here.num,
                 blocked_hop: blockedHop, exhausted_hops: exhausted,
                 ...(doors ? { operable_doors: doors } : {}),
                 note: doors
                   ? 'the router has no untried route-progressing exit IN THE STATE THE BAKE ' +
                     'HOLDS — but this room has doors that open on request: ' + doors.why
                   : 'the router has no untried route-progressing exit from this room' });
      return arrivedIfHere({
        arrived: false,
        outcome: 'route_progressing_exits_exhausted',
        reason: 'route_progressing_exits_exhausted',
        note: `the remaining route reuses ${blockedHop}, whose exit candidates ` +
              'were already exhausted in this journey' +
              (doors ? `. ${doors.why}` : ''),
        // The plan a caller needs to free itself, rather than a verdict it can only report.
        ...(doors ? { operable_doors: doors } : {}),
        room: { num: here.num, name: here.name },
        destination: toRoomNum,
        blocked_hops: exhaustedHere.map(([hop]) => hop),
        exhausted_hops: exhausted,
        attempts: blockedDetail.attempts ?? null,
        refusals: blockedDetail.refusals ?? [],
        skipped: blockedDetail.skipped ?? [],
        hops, stumbles: totalStumbles, log,
      });
    };

    const stumble = async (why) => {
      // The Underworld is not a room to re-plan in; it is a room to leave.
      if (/no route from 1 to|The Underworld/i.test(String(why)) || Number(this.world?.room?.num) === 1) {
        if (await leaveTheUnderworld()) { stumbles = 0; return true; }
      }
      totalStumbles++;
      if (++stumbles > maxStumbles) return false;
      log.push({ stumble: stumbles, at: this.world.room?.name ?? null, reason: why,
                 note: 're-reading the room and re-planning from here' });
      await this.pacer.submit('read', () => this.client.roomContents()).catch(() => null);
      await this.client.waitFor({ kinds: ['room-contents'], timeoutMs: 2500 }).catch(() => null);
      return true;
    };

    while (hops < maxHops) {
      if (this.movementWasCancelled(movementGeneration, controlToken))
        return this.cancelledMovement({ log });
      if (Number.isSafeInteger(course?.to)) toRoomNum = course.to;
      if (escapedAfterDeath)
        return { arrived: false, log, reason: 'died_on_the_way: out of the Underworld at ' + (this.world.room?.name ?? '?') +
                 '; the keeper recovers before anything travels on', died_on_the_way: true,
                 room: this.world.room ? { num: this.world.room.num, name: this.world.room.name } : null, stumbles: totalStumbles };
      const here = this.world.room;
      // NOT A DEAD END — the coordinates have not settled yet. This is the same instant
      // that produces "start is outside the room grid", and it clears on its own.
      if (!here) {
        if (await stumble('current room is not in the graph')) continue;
        return arrivedIfHere({ arrived: false, log, reason: 'current room is not in the graph', stumbles: totalStumbles });
      }
      if (here.num === toRoomNum) {
        if (arriveAt && typeof this.destinationOverride === 'function') {
          const last = await this.destinationOverride(Number(here.num), arriveAt, { movementGeneration, controlToken })
            .catch(e => ({ applied: true, reached: false, reason: e?.message ?? String(e) }));
          if (last?.applied) {
            log.push({ destination_override: last.id ?? null, reached: !!last.reached, skipped: !!last.skipped,
                       reason: last.reason ?? null, detail: last.detail ?? null });
            if (this.movementWasCancelled(movementGeneration, controlToken)) return this.cancelledMovement({ log });
            return { arrived: true, room: { num: here.num, name: here.name }, hops, stumbles: totalStumbles, log,
                     at: { wanted: { row: Number(arriveAt.row), col: Number(arriveAt.col) }, reached: !!last.reached,
                           via: last.id ?? null, reason: last.reason ?? null } };
          }
        }
        // THE SQUARE ASKED FOR IS THE LAST LEG, THROUGH THE ROOM'S OWN DOORS. Arrival in the room is
        // still arrival -- `at` says whether the square was reached -- so a caller that only wanted the
        // room reads exactly what it always read. Before this the square was ignored everywhere but a
        // node's meld box, and `travel 39 at the west half` stopped wherever the stair happened to land.
        if (arriveAt && Number.isFinite(Number(arriveAt.row)) && Number.isFinite(Number(arriveAt.col))
            && typeof this.navigateTo === 'function') {
          const wanted = { row: Number(arriveAt.row), col: Number(arriveAt.col) };
          const nav = await this.navigateTo(wanted, { movementGeneration, controlToken,
            walkOptions: { maxSteps: 120 } })
            .catch(e => ({ arrived: false, reason: e?.message ?? String(e) }));
          if (this.movementWasCancelled(movementGeneration, controlToken)) return this.cancelledMovement({ log });
          log.push({ arrive_at: wanted, reached: !!nav?.arrived, via: nav?.via ?? [], planner: nav?.planner ?? null,
                     reason: nav?.arrived ? null : (nav?.reason ?? null) });
          const now = this.world.room ?? here;
          return { arrived: Number(now.num) === Number(toRoomNum), room: { num: now.num, name: now.name }, hops,
                   stumbles: totalStumbles, log,
                   at: { wanted, reached: !!nav?.arrived, via: nav?.via?.length ? nav.via : null,
                         planner: nav?.planner ?? null, reason: nav?.arrived ? null : (nav?.reason ?? null) } };
        }
        return { arrived: true, room: { num: here.num, name: here.name }, hops, stumbles: totalStumbles, log };
      }
      if (typeof handOffAt === 'function' && handOffAt(Number(here.num), Number(toRoomNum))) {
        log.push({ handed_off: here.name ?? here.num,
                   note: 'this room is worked by the keeper rather than walked; the journey stops here' });
        return { arrived: false, handed_off: true, room: { num: here.num, name: here.name },
                 hops, stumbles: totalStumbles, log,
                 reason: `room ${here.num} is handed to the keeper on the way to ${toRoomNum}` };
      }

      // Leave a surveyed guild hall (714, 713) through its known sequence of doors before an
      // ordinary exit walk tries to cross the shut entrance or blinks into a lift. 713's chest room
      // is sealed by a SPOKEN wall the router cannot plan through: gated on 714 alone, a journey out
      // of 713's chest room sat 7 minutes with 0 legs (Gonzo, prod 2026-11-05 06:02Z). So it is asked
      // once per ROOM and exitGuildHall itself decides: it answers {attempted:false} at once for any
      // room that is not a surveyed hall (and for a hall's foyer).
      if (guildExitTried !== Number(here.num) && this.exitGuildHall) {
        guildExitTried = Number(here.num);
        const passage = await this.exitGuildHall({ movementGeneration, controlToken });
        if (this.movementWasCancelled(movementGeneration, controlToken))
          return this.cancelledMovement({ log });
        if (passage.attempted) {
          log.push({ outcome: 'guild_exit_passage', ...passage });
          if (!passage.crossed)
            return arrivedIfHere({ arrived: false, reason: passage.reason ?? 'guild exit passage failed',
              outcome: 'guild_exit_failed', room: here, log, hops, stumbles: totalStumbles });
        }
      }

      const avoidNow = new Set([...(this.barredRooms ?? []), ...((avoid ?? []).map(Number).filter(n => n !== Number(toRoomNum)))]);
      const route = this.world.route(toRoomNum, {
        avoid: avoidNow.size ? avoidNow : null,
        blockedHops: exhaustedHops.size ? new Set(exhaustedHops.keys()) : null,
        allowHazard,
      });
      if (!route.found || exhaustedHops.has(`${here.num}>${route.hops?.[0]?.to}`)) {
        // BEFORE DECLARING A ROOM SEALED, TRY ITS DOORS. Once per journey, like the safe-wall
        // pocket escape below and for the same reason: the thing it fixes either works the
        // first time or is not what was wrong, and a second go would be a loop rather than a
        // retry. See `openOperableDoor` — the press is a `go` from the trigger square and the
        // wait is the server's own `sector-height` event, so if the sector moves the LIVE
        // geometry is different and `continue` re-plans against it. That is the whole of the
        // integration: no new router, just a room that is no longer lying about its exits.
        if (!doorTried) {
          doorTried = true;
          // OPTIONAL, BECAUSE A SESSION WITHOUT IT MUST BEHAVE EXACTLY AS BEFORE. Not
          // defensive programming for its own sake: `travel` is extracted and run against a
          // stripped fake by m59-travel-test.mjs, and a hard call there turns "this journey
          // has no doors to try" into a TypeError that ends the journey.
          const opened = this.openOperableDoor
            ? await this.openOperableDoor({ movementGeneration, controlToken })
                .catch(e => ({ opened: false, reason: e?.message ?? String(e) }))
            : null;
          if (opened?.opened) {
            // A failed crossing while the door was shut is stale evidence now.
            // Leaving it in blockedHops makes route() reject the exit we just opened.
            for (const key of exhaustedHops.keys())
              if (key.startsWith(`${here.num}>`)) exhaustedHops.delete(key);
            log.push({ outcome: 'operated_a_door', room: here.num, sector: opened.sector,
                       name: opened.name, at: opened.at, shuts_after_ms: opened.shuts_after_ms,
                       note: 're-planning against the geometry this opened — the exits were ' +
                             'not exhausted, they were shut' });
            continue;
          }
          if (opened?.reason && opened.reason !== 'this room has no door anybody can operate')
            log.push({ outcome: 'door_not_opened', room: here.num, sector: opened.sector ?? null,
                       gate: opened.gate ?? null, note: opened.reason });
        }
        const exhausted = exhaustedRouteResult(here);
        if (exhausted) return exhausted;
        // Behind a wall only a spell opens (SPELL_WALLS) there is no pocket to walk out of: say so now.
        if (route.sealed) return arrivedIfHere({ arrived: false, log, reason: route.reason });
        // SAFE-WALL POCKET ESCAPE, FOR THE FIRST HOP. A character parked on a safe wall is
        // standing in one of the 17,402 collision pockets the router cannot plan out of to its
        // own room's exits — a safe wall IS the coarse grid and the BSP disagreeing (see the
        // breadcrumb note above and docs/m59-routing.md). `walkTo` already retreats along the
        // breadcrumbs when a FINE target is cut off, but travel's ROOM-level route fails here,
        // before any walkTo runs — so without this a character that hunted on a safe wall can
        // never set off for town: travel acks `started:true`, stumbles six times against the
        // pocket, and hands the body back to the keeper, which reads as "started then never
        // moved". Undo the moves that walked it onto the wall until the route reappears, then
        // re-plan from where that lands. Once per journey — undoing the trail twice unwinds the
        // journey rather than the pocket, the same bound `walkTo`'s own escape keeps.
        // `typeof` guard because `travel` is lifted out of this file by text and evaluated
        // against a minimal fake session in m59-travel-test; the fake has no breadcrumb retreat,
        // and in that case this must fall through to the ordinary stumble exactly as before.
        if (!pocketEscaped && typeof this.retreatAlongBreadcrumbs === 'function') {
          pocketEscaped = true;
          const escaped = await this.retreatAlongBreadcrumbs({
            movementGeneration, controlToken,
            until: () => this.world.route(toRoomNum, { allowHazard,
              avoid: (() => { const a = new Set([...(this.barredRooms ?? []), ...((avoid ?? []).map(Number))]); return a.size ? a : null; })(),
              blockedHops: exhaustedHops.size ? new Set(exhaustedHops.keys()) : null,
            }).found,
          }).catch(() => null);
          if (escaped?.cancelled) return this.cancelledMovement({ log });
          if (escaped?.moved) {
            log.push({ pocket_escape: true, steps: escaped.steps,
                       note: 'retreated off a safe wall into the room\'s main region so the first hop could plan' });
            stumbles = 0;
            continue;   // re-plan from where the retreat landed
          }
        }
        // POCKET ESCAPE, PART TWO — walk to a square the room BODY reaches. The breadcrumb retreat
        // above only rescues a body that walked INTO the pocket seconds ago; a character parked and
        // fighting on a safe wall has breadcrumbs that are tiny in-place shuffles, so the retreat
        // returns moved:false and the route still cannot plan (from a pocket exits() reaches no
        // crossing square, availableFirstHops is empty, findPath skips every first hop). So leave
        // the pocket outright: walk to a from_body exit anchor — a square the bake proved the room's
        // MAIN body walks to — and standing on a go-anchor makes exits() offer that crossing at 0
        // steps, which is the first hop the pocket denied. Then re-plan. Once per journey. `typeof`
        // guard so the lifted-and-evaluated travel test falls straight through to the stumble.
        if (!mainRegionEscaped && typeof this.escapeToMainRegion === 'function') {
          mainRegionEscaped = true;
          const out = await this.escapeToMainRegion({ movementGeneration, controlToken }).catch(() => null);
          if (out?.cancelled) return this.cancelledMovement({ log });
          if (out?.moved) {
            log.push({ pocket_escape: 'main_region', to: out.target ?? null, steps: out.steps ?? null,
                       note: 'walked off a safe wall to a square the room body reaches so the first hop could plan' });
            stumbles = 0;
            continue;   // re-plan from where the escape landed
          }
        }
        // A route failure right after an arrival is the transient one. A route failure
        // that survives re-reading the room is real, and is reported as it always was.
        if (await stumble(route.reason || 'no route')) continue;
        return arrivedIfHere({ arrived: false, log, reason: route.reason || 'no route', stumbles: totalStumbles,
                 ...(this.barredRooms?.size ? { barred_rooms: [...this.barredRooms] } : {}) });
      }
      const nextHop = route.hops[0];
      if (course) course.next = Number(nextHop.to);

      // findPath deliberately relaxes a blocked hop when no strict route exists. That is
      // the right fail-open rule for an offline model; it is the wrong instruction for an
      // executor that has already watched this exact candidate set fail. Detect the relaxed
      // first hop before paying for the same room walk again and expose a stable result a
      // caller can act on.
      const nextHopKey = `${here.num}>${nextHop.to}`;
      if (exhaustedHops.has(nextHopKey)) return exhaustedRouteResult(here, nextHopKey);
      if (plannedHop && Number(here.num) === plannedHop.to) walkedHops.set(plannedHop.key, (walkedHops.get(plannedHop.key) ?? 0) + 1);
      plannedHop = null;
      // There and back twice settles it for this journey. Only hops that landed where they were aimed are
      // counted, so a body that drifts over a neighbour's boundary bars nothing (see above).
      if (walkedHops.get(nextHopKey) >= 2 && walkedHops.get(`${nextHop.to}>${here.num}`) >= 2) {
        const why = `walked to ${nextHop.to_name ?? `room ${nextHop.to}`} and straight back twice; there is no way on from there`;
        exhaustedHops.set(nextHopKey, { from: here.num, to: Number(nextHop.to), to_name: nextHop.to_name, reason: why,
          outcome: 'there_and_back', attempts: 2, refusals: [], skipped: [] });
        log.push({ there_and_back: nextHopKey, reason: why });
        continue;
      }
      plannedHop = { key: nextHopKey, to: Number(nextHop.to) };

      // A HOP WITH A CHECKED PROCEDURE OF ITS OWN (m59-crossing-overrides.mjs). An `entry` crosses
      // the boundary itself; an `outlet` stages the body where the ordinary exit walk below works.
      // Asked once per hop attempt: a failure is the procedure's own bounded verdict and ends the
      // journey with its reason, because re-planning cannot find a different way into a room the
      // table exists for. A keeper rung that cancels movement cancels the procedure too, and the
      // journey suspends and resumes like any other hop.
      if (overrideTried !== nextHopKey && typeof this.crossingOverride === 'function') {
        overrideTried = nextHopKey;
        const special = await this.crossingOverride(Number(here.num), Number(nextHop.to), { movementGeneration, controlToken, hop: nextHop })
          .catch(e => ({ applied: true, id: null, reason: e?.message ?? String(e),
                         ...(nextHop.kind === 'portal' ? { kind: 'portal', fallback: true } : {}) }));
        if (special?.applied) {
          log.push({ crossing_override: special.id, kind: special.kind ?? null, from: here.num, to: nextHop.to,
                     crossed: !!special.crossed, staged: !!special.staged, skipped: !!special.skipped,
                     reason: special.reason ?? null, detail: special.detail ?? null });
          if (special.cancelled || this.movementWasCancelled(movementGeneration, controlToken))
            return this.cancelledMovement({ log });
          if (special.crossed) {
            // The same bookkeeping as an ordinary crossing, minus stepInland: the procedure
            // chose its landing on purpose (Peak lands on the exact r50c31 its rails start from).
            hops++; stumbles = 0; overrideTried = null;
            cameFromRoom = Number(here.num);
            const interrupted = await finishHop();
            if (interrupted) return interrupted;
            continue;
          }
          // A PORTAL THAT DID NOT TAKE US is not the end of the journey: the entry is refused for
          // this World from now on (and marked failed in the registry), so re-plan — on foot, or
          // by another live portal — from wherever the body now stands.
          if (special.fallback) {
            if (special.kind === 'portal' && nextHop.portal_id) (this.world.refusedPortals ??= new Set()).add(nextHop.portal_id);
            overrideTried = null; stumbles = 0;
            log.push({ portal_fallback: nextHop.portal_id ?? special.id ?? null, reason: special.reason ?? null,
                       note: 're-planning without that portal' });
            continue;
          }
          if (!special.staged)
            return arrivedIfHere({ arrived: false, log, hops, stumbles: totalStumbles,
              outcome: 'crossing_override_failed', crossing_override: special.id,
              reason: `${special.id ?? 'crossing override'}: ${special.reason ?? 'failed'}` });
        }
      }

      // A room often publishes SEVERAL squares for the same doorway — the Royal
      // Bank of Jasper lists two, and the first has a brazier standing on it.
      // Taking whichever came first in the file is a coin flip, so try them all.
      // MATCH ON THE DESTINATION, NOT ON THE KIND.
      //
      // Requiring e.kind === nextHop.kind threw away every working way out. Cor Noth
      // publishes THREE exits to room 574: one declared `edge`/west with
      // reachable:false and stand_on:null, and two more at row 1 — the north boundary —
      // both reachable with real squares. The route planner names the west one, the
      // kind filter then discarded the two that work, and the hop failed with "no floor
      // anywhere on the west boundary" about a room with two usable doors to that
      // destination. It stranded every donor in that town for hours, and read as a
      // sealed area rather than as a bad pick.
      //
      // A room's several ways to the same place are alternatives, not different
      // journeys. Take them all and let orderExits choose — it already prefers
      // reachable ones and then the nearest.
      let candidates = this.world.exits().filter(e => e.to === nextHop.to);
      // AN EDGE THE STEP GUARD WILL REFUSE IS NOT A CANDIDATE. `edgeCrossingBlock` throws from the
      // step that crosses an edge out of the confinement, and the router only PREFERS the
      // confinement (findPath drops `avoid` on its last pass). So a journey whose confined hop was
      // exhausted re-planned through a room outside it, walked a hurt body across the room to that
      // edge, and threw at the boundary: 2142 -> 2133 (end r29c1), 2501 -> 2508 (r1c13),
      // 599 -> 589, prod 2026-10-27..31, re-issued every ~30 s by resume_journey. Ask the guard
      // here instead, and record the hop exhausted, which `world.route` keeps out of the first
      // expansion on every pass: the re-plan finds a confined way or ends with a reason, and
      // nothing walks. New information, so no stumble is charged. `typeof`: travel is lifted by
      // text into fakes without it.
      if (typeof this.edgeIntoRefused === 'function' && this.edgeIntoRefused(nextHop.to)) {
        const guarded = candidates.filter(e => e.kind === 'edge');
        candidates = candidates.filter(e => e.kind !== 'edge');
        if (guarded.length && !candidates.length) {
          exhaustedHops.set(nextHopKey, {
            from: here.num, to: Number(nextHop.to), to_name: nextHop.to_name,
            reason: 'edge_out_of_confinement', outcome: 'edge_out_of_confinement', attempts: 0,
            refusals: [], skipped: guarded.map(e => ({ stand_on: e.stand_on ?? null, why: 'edge_out_of_confinement' })),
          });
          log.push({ unreachable_exit: nextHop.to, blocked_hop: nextHopKey, name: nextHop.to_name,
                     reason: 'edge_out_of_confinement',
                     note: 'every way to that room is an edge out of the confinement, which the step guard ' +
                           'refuses — replanning without it rather than walking to it' });
          continue;
        }
      }
      // ...UNLESS THE DESTINATION HAS SIDES. See doorsLandingNear: when several doors lead
      // to the same room and that room is split, they are not alternatives, and picking by
      // distance arrives on the wrong island with the prey visible and unreachable. Only
      // consulted for the hop that actually ENTERS the destination, and only when the
      // caller said which side it wants.
      // WHERE WE WANT TO LAND, from whichever of the two things knows.
      //
      // `arriveNear` is the caller's wish and only applies to the hop that ENTERS the final
      // destination. The backtrack is this journey's own memory: if this hop goes back to the
      // room we most recently came from, the door we came in by is a landing we know reaches
      // where we were, and it beats "the nearest one" every time in a room whose exits do not
      // land together. The caller's wish wins where both have an opinion.
      const back = this.enteredVia;
      const backtrackTo = (back && Number(back.room) === Number(this.world?.room?.num)
                           && Number(back.from) === Number(nextHop.to)) ? back.door : null;
      const wantLanding = (arriveNear && Number(nextHop.to) === Number(toRoomNum))
        ? arriveNear : backtrackTo;

      // AND WHEN NEITHER KNOWS, ASK THE ROUTE. An intermediate hop has no `arriveNear` — the
      // caller only says where it wants to land in the FINAL room — and no backtrack unless
      // it happens to be doubling back. That left every middle hop of a through-route picking
      // by distance, which is how Blackstone stranded a fleet. See `doorsLandingOnward`.
      const onwardTo = route.hops[1]?.to ?? null;
      let wanted = null, doorChoice = null;
      // The full door list, kept only when the side narrowing below REMOVED something (see the exit walk).
      let narrowedFrom = null;
      if (wantLanding) {
        wanted = doorsLandingNear(this.world?.map, this.world?.room?.num,
                                  nextHop.to, wantLanding);
        doorChoice = backtrackTo === wantLanding ? 'the door we came in by' : 'landing side';
      } else if (onwardTo != null) {
        wanted = doorsLandingOnward(this.world?.map, this.world?.room?.num,
                                    nextHop.to, onwardTo);
        doorChoice = 'the landing that can still reach the next hop';
      }
      if (wantLanding || wanted) {
        const right = wanted
          ? candidates.filter(e => e.stand_on &&
              wanted.has(`${e.stand_on.col},${e.stand_on.row}`))
          : [];
        // Narrow only when something survives. An empty result means the map disagrees with
        // the published exits, and crossing by the wrong door beats not crossing at all.
        // `wantLanding` is null on the onward path — there the goal is a door in the NEXT
        // room rather than a square this journey asked for, so it is named as the hop.
        // Computed here so the narrowing below stays one short block: m59-doorside-test
        // pins `candidates = right` to within a few lines of `if (right.length)`, which is
        // what stops an empty answer ever being allowed to refuse a boundary.
        const wantsToReach = wantLanding
          ? { col: wantLanding.col, row: wantLanding.row }
          : `a door onward to ${onwardTo}`;
        if (right.length) {
          log.push({ door_choice: doorChoice, to: nextHop.to, to_name: nextHop.to_name,
                     kept: right.length, of: candidates.length, wants_to_reach: wantsToReach });
          if (right.length < candidates.length) narrowedFrom = candidates;
          candidates = right;
        } else if (wanted) {
          log.push({ door_choice: 'no door lands on the wanted side', to: nextHop.to,
                     of: candidates.length,
                     note: 'crossing anyway by the ordinary ordering — a wrong side is ' +
                           'recoverable, a refused boundary is not' });
        }
      }
      // THE DOOR INTO THE HALF OF THIS ROOM THE EXIT IS IN.
      //
      // Every candidate above can be a real, published, correctly baked exit and still be
      // one no body in this room can walk to, because a room number is not necessarily one
      // connected floor. Castle Victoria's is 23 regions: everything arrives in region 0,
      // and the trapdoor down to the Underbasement is in region 3. `anchorReach` says
      // false from every square in the body and it is RIGHT - there is no walk. There is a
      // door, four of them, declared in the map as `go` exits pointing back at room 38
      // (castle1.kod:88-98), and nothing had ever planned through one because a room graph
      // discards a self-loop.
      //
      // What that cost: travel to 41 picked the trapdoor, could not reach it, and ground
      // against the internal wall until the job timed out - the crate errand's whole
      // failure, and the reason the fleet has never been able to work the ground floor.
      // Eleven rooms in this map have doors into themselves.
      //
      // ASK THE PLANNER, NOT `reachable`. The obvious gate here is "every candidate says
      // reachable: false", and it is wrong: `exits()` says in as many words that a `go`
      // square IS the door tile, is a pocket by design, and is very often false while the
      // door is perfectly usable. Gating on it would open an internal door on ordinary
      // crossings all over the world.
      //
      // `planSameRoomDoors` answers the real question — can this body WALK to any of these
      // squares, allowing the doorway pocket — and returns `walkable: true` with no doors
      // when it can. It also returns null before touching geometry for a room that declares
      // no internal door, which is 253 of this map's 264, so this costs nothing anywhere
      // else.
      //
      // ONE DOOR PER PASS. `continue` re-reads the room from the far side of the wall and
      // re-plans, which is what makes a wrong guess cost a walk rather than a journey.
      {
        const plan = this.planSameRoomDoors(
          candidates.map(e => e.stand_on).filter(Boolean)
                    .map(p => ({ row: p.row, col: p.col })));
        if (plan?.doors?.length) {
          const door = plan.doors[0];
          const crossed = await this.crossSameRoomDoor(door, { movementGeneration, controlToken });
          log.push({ from: String(nextHop.from), to: nextHop.to_name, via: 'internal door',
                     stand_on: { col: door.col, row: door.row },
                     lands: { col: door.arriveCol, row: door.arriveRow },
                     doors_planned: plan.doors.length,
                     ok: crossed.crossed === true,
                     ...(crossed.crossed ? { at: crossed.at }
                                         : { reason: crossed.reason, note: crossed.note }) });
          if (crossed.cancelled) return this.cancelledMovement({ log });
          // A DOOR IS NOT A HOP. It moved the body inside one room, so nothing about the
          // route changed and `hops` must not advance - `continue` re-reads the exits from
          // the other side of the wall and the ordinary path takes it from there.
          if (crossed.crossed) continue;
          // It did not open. Fall through rather than returning: the candidates are still
          // there to be tried, and a refusal that has never sent a packet at the boundary
          // is not evidence that the boundary is shut.
        }
      }
      // AN OUT-AND-BACK BRIDGE BETWEEN THE BODY AND EVERY CANDIDATE: CROSS IT BEFORE WALKING.
      //
      // The branch above knows doors that lead back into this room. Some parts of a room are
      // joined to the rest only by leaving through a neighbour and coming back by another of its
      // doors -- the Dragonfly Queen pen in Ko'catan (2135) via the Mad Scientist's hut (2136).
      // Without this a body in the pen walked at the west edge every three seconds, for hours,
      // and the journey ended `route_progressing_exits_exhausted` (Pepe, prod 2026-12-10 and
      // 12-13). `bridgeTowardExits` answers null whenever any candidate is walkable, so this
      // costs one Map lookup in a room the connector book does not list. Twice per room per
      // journey at most: a bridge that keeps landing on the wrong side must not become a loop.
      {
        const key = Number(here.num);
        if ((bridgeCrossings.get(key) ?? 0) < 2 && typeof this.bridgeTowardExits === 'function') {
          const bridged = await this.bridgeTowardExits(
            candidates.map(e => e.stand_on).filter(Boolean).map(p => ({ row: p.row, col: p.col })),
            { movementGeneration, controlToken });
          if (bridged) {
            bridgeCrossings.set(key, (bridgeCrossings.get(key) ?? 0) + 1);
            log.push({ from: String(nextHop.from), to: nextHop.to_name, via: 'bridge', via_room: bridged.via_room,
                       toward: bridged.toward ?? null, ok: bridged.crossed === true,
                       ...(bridged.crossed ? { at: bridged.at ?? null }
                                           : { reason: bridged.reason ?? null, room: bridged.room ?? null }) });
            if (bridged.cancelled) return this.cancelledMovement({ log });
            // A BRIDGE IS NOT A HOP, and one that left us in another room re-plans from there.
            if (bridged.crossed || bridged.left_room) continue;
          }
        }
      }
      // A SHUT DOOR BETWEEN THE BODY AND EVERY CANDIDATE: OPEN IT BEFORE WALKING AT THE EXIT.
      //
      // The door branch further up only runs once the ROUTER has given up, and the router only
      // gives up after an exit walk has exhausted its candidates. An exit walk against a shut
      // door does not exhaust quickly — it grinds `walkTo` from coarse grid to fine grid on
      // every boundary square — so in The Wryn's Keep (704), whose only exit is behind a
      // three-sector entrance, Janice spent three whole `come-home` budgets walking at r51c26,
      // r50c26 and r50c27 from r42c28 and the entrance was never pressed (prod 2026-10-01).
      // `exitsBehindShutDoor` is true only when this room has operable doors and the mover's
      // geometry has no path to any candidate; then the door is worked first (press, wait for
      // the server's sector-height events, about 6.4s for that entrance) and `continue`
      // re-plans against the opened geometry.
      //
      // A CHAIN, NOT ONE DOOR. A hall can hold the body behind an inner door AND the entrance,
      // so up to three distinct doors are worked per journey, each skipping the ones already
      // opened (`exclude`), and `openOperableDoor` prefers a trigger the body can actually walk
      // to. The first refusal ends the chain — a refused press is not repeated here. Sets
      // `doorTried`, so the router-level branch below does not press again.
      // `typeof` guards: `travel` is lifted by text into fakes that have neither method.
      if (!exitDoorRefused && exitDoorsOpened.length < 3 && typeof this.openOperableDoor === 'function'
          && typeof this.exitsBehindShutDoor === 'function'
          && this.exitsBehindShutDoor(candidates.map(e => e.stand_on).filter(Boolean)
               .map(p => ({ row: p.row, col: p.col })))) {
        doorTried = true;
        const opened = await this.openOperableDoor({ movementGeneration, controlToken,
                                                     exclude: exitDoorsOpened,
                                                     targets: candidates.map(e => e.stand_on).filter(Boolean)
                                                       .map(p => ({ row: p.row, col: p.col })) })
          .catch(e => ({ opened: false, reason: e?.message ?? String(e) }));
        if (this.movementWasCancelled(movementGeneration, controlToken))
          return this.cancelledMovement({ log });
        if (opened?.opened) {
          exitDoorsOpened.push(Number(opened.sector));
          for (const key of exhaustedHops.keys())
            if (key.startsWith(`${here.num}>`)) exhaustedHops.delete(key);
          log.push({ outcome: 'operated_a_door', room: here.num, sector: opened.sector,
                     name: opened.name, at: opened.at, shuts_after_ms: opened.shuts_after_ms,
                     before: 'exit walk',
                     note: 'every exit candidate was behind a shut door; opened it and ' +
                           're-planning against the geometry it produced' });
          continue;
        }
        exitDoorRefused = true;
        log.push({ outcome: 'door_not_opened', room: here.num, sector: opened?.sector ?? null,
                   gate: opened?.gate ?? null, before: 'exit walk', note: opened?.reason ?? null });
      }
      const exit = orderExits(candidates)[0];
      if (!exit)
      {
        // The exit list is republished on arrival, so an exit that is missing right now is
        // usually one we asked about too early.
        if (await stumble('cannot find the exit to ' + nextHop.to_name + ' from here')) continue;
        return arrivedIfHere({ arrived: false, log, stumbles: totalStumbles,
                 reason: 'cannot find the exit to ' + nextHop.to_name + ' from here',
                 ...(this.barredRooms?.size ? { barred_rooms: [...this.barredRooms] } : {}) });
      }

      // A TRIGGER A LIFT HAS SHUT IS WAITED FOR, NOT WALKED INTO. See holdForGatedEntrance and
      // m59-gated-entrances.mjs: the Temple of Qor's entrances open in turn for ten minutes each,
      // and the shut one is a sealed corridor the planner still offers by a sliver no walker
      // can take. Optional, because `travel` is lifted out of this file and run against a
      // stripped fake in m59-travel-test: without the method, nothing changes.
      if (exit.kind === 'region' && typeof this.holdForGatedEntrance === 'function') {
        const gate = await this.holdForGatedEntrance(exit, { movementGeneration, controlToken })
          .catch(e => ({ held: true, opened: false, reason: e?.message ?? String(e) }));
        if (gate?.cancelled || this.movementWasCancelled(movementGeneration, controlToken))
          return this.cancelledMovement({ log });
        if (gate?.held) {
          log.push({ outcome: gate.opened ? 'gate_opened' : 'gate_stayed_shut', room: here.num,
                     to: nextHop.to, sector: gate.sector ?? null, waited_ms: gate.waited_ms ?? null,
                     ...(gate.reason ? { note: gate.reason } : {}) });
          if (!gate.opened)
            return arrivedIfHere({ arrived: false, log, hops, stumbles: totalStumbles,
                                   outcome: 'gate_shut', room: { num: here.num, name: here.name },
                                   reason: gate.reason ?? `the entrance to ${nextHop.to} stayed shut` });
          // The room is the same and the geometry under the trigger has changed: re-read the
          // exits from where the wait left us and take the hop on the next pass.
          continue;
        }
      }

      // Split so the record can say whether the time went on DECIDING or on DOING. Above
      // this line is routing and exit selection; below it is the walk. If the tail turns
      // out to be in the gap between them, the fix is in the planner, not the legs.
      const walkBegan = Date.now();
      const leavingRoom = Number(this.world?.room?.num ?? NaN);
      const leavingClient = this.client;
      const leavingBody = leavingClient?.selfId;
      const leavingRoomId = leavingClient?.room?.id ?? null;
      // A published room can blink for one observation. Stop source-room movement on the
      // first identity change, but count a hop only after an authoritative BP_PLAYER refresh
      // (or the stable-read fallback used by the lifted offline fixture) confirms it.
      const settlePublishedRoom = async () => {
        let confirmed = false;
        if (typeof this.refreshRoomIdentity === 'function') {
          const refreshed = await this.refreshRoomIdentity().catch(() => null);
          confirmed = refreshed?.confirmed === true;
        } else {
          let room0 = Number(this.world?.room?.num ?? NaN);
          let roomId0 = this.client?.room?.id ?? null;
          let stable = 0;
          for (let sample = 0; sample < 3 && stable < 2; sample++) {
            await new Promise(resolve => setTimeout(resolve, 25));
            const nextRoom = Number(this.world?.room?.num ?? NaN);
            const nextRoomId = this.client?.room?.id ?? null;
            if (nextRoom === room0 && nextRoomId === roomId0) stable++;
            else { room0 = nextRoom; roomId0 = nextRoomId; stable = 0; }
          }
          confirmed = stable >= 2;
        }
        return { confirmed,
                 cancelled: this.movementWasCancelled(movementGeneration, controlToken),
                 room: Number(this.world?.room?.num ?? NaN),
                 roomId: this.client?.room?.id ?? null };
      };
      // THE MONORAIL FIRST, THE PLANNER SECOND.
      //
      // This hop is exactly what a track describes — a crossing of THIS room, in by the door
      // we came through and out by the one we want — so if somebody has already walked it,
      // walking it again is strictly better evidence than planning it afresh. It is tried
      // first and it is allowed to fail: `rode:false` costs nothing and falls straight
      // through to the ordinary exit walk below, which is the whole safety argument for
      // shipping a book whose keys mostly have one observation each.
      // SAFE-SPOT LEGS FIRST, IN THE ROOMS THAT ASK FOR THEM. See crossBySafeLegs and
      // m59-safelegs.mjs: the crossing is walked wall to wall toward this exit and the last leg
      // is left to the track and `leaveViaAny` below. Null (not such a room, or no geometry) changes nothing. `typeof` guard because this
      // method is lifted by text into m59-travel-test against a fake without it.
      let legged = null;
      if (typeof this.crossBySafeLegs === 'function') {
        legged = await this.crossBySafeLegs(exit, { movementGeneration, controlToken,
                                                     fromRoom: cameFromRoom, toRoom: nextHop.to })
          .catch(e => {console.warn('[safe-legs] planner failed: '+(e?.stack??String(e)));
            return { ran: false, error: e?.message ?? String(e) };});
        if (legged?.cancelled || this.movementWasCancelled(movementGeneration, controlToken))
          return this.cancelledMovement({ log });
        if (legged?.refused || (legged?.error && this.safeLegPolicy?.required === true))
          return { arrived:false, reason:'safe_legs_required', why:legged.fallback ?? legged.error, log };
        if (legged) log.push({ from: String(nextHop.from), to: nextHop.to_name, via: 'safe_legs',
                               legs: legged.legs ?? 0, walls: legged.walls ?? [],
                               planned_legs: legged.planned_legs ?? null,
                               plan_ms_max: legged.plan_ms_max ?? null, failed: legged.failed ?? 0,
                               rested: legged.rested ?? 0, fallback: legged.fallback ?? null,
                               ...(legged.error ? { error: legged.error } : {}) });
      }
      // AND THEN THE TRACK, FROM WHERE THE LEGS LEFT US. A track joins at its nearest waypoint,
      // and from the last wall that is the tail of the crossing — the part somebody actually
      // walked through the doorway. Measured on the first live run: legs reached r8c14, twelve
      // squares from Ukgoth's north door, and the bare exit walker could not make that door in
      // the next three minutes, while the track's last four waypoints are exactly that approach.
      const ridden = legged?.left_room
        ? { rode: true, left_room: true, ms: legged.ms ?? 0, reached: legged.legs ?? 0 }
        // A STRUCK TRACK IS STILL THE WALKED APPROACH TO THE DOOR. Three failed END-TO-END rides
        // retire a track, and Ukgoth's north door fails often on its own (it is a jump; two or
        // three attempts is normal). Measured: once 599:598>2 was struck, legs still brought five
        // of six characters to r8c14 and the bare exit walker then timed out on four of them. So
        // after legs have handed over at the last wall, the tail is ridden regardless; the ride's
        // own strike and clear bookkeeping is unchanged.
        : await this.rideTrack(cameFromRoom, nextHop.to, { movementGeneration, controlToken,
                                                             ignoreStrikes: !!legged?.handed_over })
            .catch(() => ({ rode: false, why: 'ride threw' }));
      if ((ridden.rested ?? 0) > 0 && onTrackRest) {
        try {
          await onTrackRest({ stops: ridden.rested, held_ms: ridden.rested_ms ?? 0,
                              from: leavingRoom, to: nextHop.to });
        } catch (e) {
          log.push({ from: String(nextHop.from), to: nextHop.to_name,
                     track_rest_hook_failed: e.message,
                     note: 'the track rest happened; only its journey counter failed' });
        }
      }
      if (ridden.cancelled || this.movementWasCancelled(movementGeneration, controlToken))
        return this.cancelledMovement({ log });
      const afterRideRoom = Number(this.world?.room?.num ?? NaN);
      const afterRideRoomId = this.client?.room?.id ?? null;
      const roomChangedDuringRide = leavingRoomId != null && afterRideRoomId != null
        && afterRideRoomId !== leavingRoomId;
      if (ridden.left_room || ridden.room_changed || roomChangedDuringRide) {
        const settled = await settlePublishedRoom();
        if (settled.cancelled) return this.cancelledMovement({ log });
        const changedLogically = settled.confirmed
          && Number.isFinite(leavingRoom) && Number.isFinite(settled.room)
          && settled.room !== leavingRoom;
        if (changedLogically) {
          const reachedExpectedRoom = settled.room === Number(nextHop.to);
          cameFromRoom = Number.isFinite(leavingRoom) ? leavingRoom : null;
          log.push({ from: String(nextHop.from), to: nextHop.to_name,
                     via: 'track', ok: reachedExpectedRoom, ms: ridden.ms,
                     ...(reachedExpectedRoom ? {} : {
                       landed_in: settled.room,
                       reason: `track crossing landed in ${settled.room} instead of ${nextHop.to}`,
                     }),
                     ...((ridden.room_changed || roomChangedDuringRide) && !ridden.left_room
                       ? { late_room_change: true } : {}),
                     rode: { reached: ridden.reached ?? 0, blocked: ridden.blocked ?? 0,
                             rested: ridden.rested ?? 0 } });
          if (!reachedExpectedRoom) {
            const why = `track crossing landed in ${settled.room} instead of ${nextHop.to}`;
            if (await stumble(why)) continue;
            return arrivedIfHere({ arrived: false, log, reason: why, stumbles: totalStumbles });
          }
          hops++; stumbles = 0;
          const interrupted = await finishHop();
          if (interrupted) return interrupted;
          continue;
        }
        const why = 'room identity changed during track replay, but the settled logical room did not';
        log.push({ from: String(nextHop.from), to: nextHop.to_name, via: 'track', ok: false,
                   reason: why, late_room_change: true,
                   rode: { reached: ridden.reached ?? 0, blocked: ridden.blocked ?? 0,
                           rested: ridden.rested ?? 0 } });
        if (await stumble(why)) continue;
        return arrivedIfHere({ arrived: false, log, reason: why, stumbles: totalStumbles });
      }
      // EXIT CANDIDATES BELONG TO THE ROOM THAT PUBLISHED THEM.
      //
      // Even a track implementation that misses a late transition must not make those
      // coordinates executable in another room. Require both the graph room and, when it is
      // available, the protocol room object to still be the identities captured before the
      // await. Unknown is not "same": re-read and re-plan instead of guessing with stale
      // geometry.
      const candidatesStillCurrent = Number.isFinite(leavingRoom)
        && Number.isFinite(afterRideRoom) && afterRideRoom === leavingRoom
        && (leavingRoomId == null || afterRideRoomId === leavingRoomId);
      if (!candidatesStillCurrent) {
        const why = 'room identity changed while track replay reported no crossing';
        if (await stumble(why)) continue;
        return arrivedIfHere({ arrived: false, log, reason: why, stumbles: totalStumbles });
      }
      // DOORS NARROWED TO THE WANTED SIDE ARE THE WHOLE SET UNTIL THEY ARE SPENT. Without `exact`, leaveViaAny
      // put the baked anchor back at the head of a list it had just been narrowed OUT of: 38 -> 39 wanting the west
      // half crossed by r2c19 and landed in the east one (3,514 `room 38: injected 2,19 for 39` keeper log lines on
      // prod to 2026-12-10; the prey-side book wants r8c6, west). Only when the narrowing removed a door: a hop whose
      // doors all serve the wanted side keeps the anchor-first ordering. And a wrong side is recoverable where a
      // refused boundary is not, so once the narrowed doors are exhausted (not cancelled, not a deviation, not a room
      // change) the full list gets the ordinary walk, anchor and all, less the doors this hop was just refused at.
      let r = await this.leaveViaAny(candidates, { movementGeneration, controlToken,
                                                   ...(narrowedFrom ? { exact: true } : {}) });
      if (narrowedFrom && !r.left && !r.cancelled && !r.room_changed && r.outcome === 'exit_candidates_exhausted'
          && !this.movementWasCancelled(movementGeneration, controlToken)
          && Number(this.world?.room?.num ?? NaN) === leavingRoom) {
        const refusedAt = new Set((Array.isArray(r.tried) ? r.tried : []).map(t => t?.stand_on)
          .filter(Boolean).map(p => `${p.col},${p.row}`));
        const rest = narrowedFrom.filter(e => !(e.kind === 'go' && e.stand_on && refusedAt.has(`${e.stand_on.col},${e.stand_on.row}`)));
        log.push({ door_choice: 'wanted-side doors exhausted', to: nextHop.to, to_name: nextHop.to_name,
                   tried: r.attempts ?? null, falling_back_to: (rest.length ? rest : narrowedFrom).length,
                   note: 'crossing by a door on the other side rather than not crossing' });
        // The anchor is not put back a second time when it was one of the doors just refused.
        let anchor = null;
        try { anchor = anchorFor(activeRoutes(), leavingRoom, Number(nextHop.to)); } catch { anchor = null; }
        const wider = await this.leaveViaAny(rest.length ? rest : narrowedFrom, { movementGeneration, controlToken,
          ...(rest.length && anchor && refusedAt.has(`${anchor.col},${anchor.row}`) ? { exact: true } : {}) });
        r = { ...wider, attempts: (r.attempts ?? 0) + (wider.attempts ?? 0),
              ...(Array.isArray(r.tried) ? { tried: [...r.tried, ...(Array.isArray(wider.tried) ? wider.tried : [])] } : {}) };
      }
      if(r.reason==='movement_deviation')return {arrived:false,refused:true,reason:r.reason,
        deviation:r.deviation,detour:r.detour,log,position:r.deviation?.position??null};
      if (!r.left && r.room_changed) {
        const settled = await settlePublishedRoom();
        if (settled.cancelled) return this.cancelledMovement({ log });
        const changedLogically = settled.confirmed
          && Number.isFinite(leavingRoom) && Number.isFinite(settled.room)
          && settled.room !== leavingRoom;
        if (changedLogically) {
          r = { ...r, left: true, confirmed_room_change: true,
                arrived_in: this.world?.room?.name ?? String(settled.room) };
        } else {
          const why = 'room identity changed during exit execution, but the settled logical room did not';
          if (await stumble(why)) continue;
          return arrivedIfHere({ arrived: false, log, reason: why, stumbles: totalStumbles });
        }
      }
      // `tried` is exit-candidate evidence everywhere else in this pipeline. Older
      // region results used it for a numeric count; tolerate that legacy contract at
      // this boundary so evidence collection cannot turn a completed crossing into a
      // failed travel job.
      if (r?.tried != null && !Array.isArray(r.tried)) {
        const legacyRegionAttempts = Number(r.tried);
        r = { ...r,
              ...(r.region_attempts == null && Number.isFinite(legacyRegionAttempts)
                ? { region_attempts: legacyRegionAttempts } : {}),
              tried: [] };
      }
      // QUEUE THE GAP ON `this`, AND LET SOMETHING ELSE FILE IT.
      //
      // Three methods in this chain are lifted out of this file by text and evaluated —
      // validateFineTarget and queueValidatedMove by m59-collision-test, and `travel`
      // itself by m59-travel-test — so a module-scope call here is a ReferenceError in a
      // test rather than a runtime error, which is the good kind of caught but only if
      // somebody runs it. Pushing onto `this` needs nothing but the object we already
      // have; drainExitGaps() does the writing from outside the lifted region.
      (this.pendingExitGaps ??= []).push({
        room: here?.num ?? null,
        direction: r?.gap?.direction ?? r?.used_exit?.direction ?? null,
        left: !!r.left, reason: r.reason ?? null, outcome: r.outcome ?? null,
        attempts: r.attempts ?? null,
        region_attempts: r.region_attempts ?? null,
        believed: r?.gap?.believed ?? null,
        stood_on: r.stood_on ?? null,
        tried: (r.tried ?? []).slice(0, 8).map(t => ({ ...(t.stand_on ?? {}),
          stage: t.stage ?? null, crossing_packet_sent: t.crossing_packet_sent ?? null,
          why: t.why })),
        skipped: (r.skipped ?? []).slice(0, 8),
      });
      // Never log an empty reason: a hop that fails without saying why is exactly the
      // silent failure this whole broker exists to avoid, so surface whatever stage
      // it got to.
      const why = (r.cancelled && r.cancelled_by
                    ? `movement cancelled by ${r.cancelled_by}`
                    : r.reason) || r.note ||
        (r.stage ? `failed while trying to ${r.stage}` +
                   (r.blocked_at ? ` (blocked at ${r.blocked_at.col},${r.blocked_at.row})` : '')
                 : 'no reason reported');
      // Log the square that actually worked, not the one we happened to try first —
      // otherwise a hop that succeeded on the second candidate reports the square
      // that refused.
      const inRoomMs = Date.now() - enteredAt;
      log.push({ from: here.name, to: nextHop.to_name, via: exit.kind, ok: r.left,
                 stand_on: (r.used_exit ?? exit).stand_on,
                 // On the hop log too, so a caller reading a travel result sees where the
                 // time went without having to go to the transit book for it.
                 ms: inRoomMs,
                 ...(r.region_attempts != null ? { region_attempts: r.region_attempts } : {}),
                 ...(r.tried?.length ? { also_tried: r.tried } : {}),
                 ...(r.left ? {} : { reason: why }) });
      // RECORDED WHETHER OR NOT IT WORKED, and the failures are the ones worth having:
      // a hop that spent two minutes being refused by ten exit squares in turn is the
      // shape this is looking for, and it is invisible in a journey-level timing.
      // ONE HOP, ONE ROW. The wrong-room check below used to write a SECOND transit record
      // for the same crossing, so every one of these appeared twice — once as a success,
      // because the room really did change, and once as the failure it actually was. Reading
      // the book back, "OK then FAIL at the same timestamp" is one event wearing two hats,
      // and it inflated every count taken from it since the check was added.
      const landedNow = Number(this.world?.room?.num ?? NaN);
      // A ROOM NUMBER READ ONCE IS NOT A ROOM YOU ARE IN.
      //
      // This check used to believe a single reading, and the reading blinks. From the
      // collision trace, the same shape every time and for both characters:
      //
      //     room 587 x 6      six steps of the baked line
      //     room 586 x 1      ONE move reads the Main gate
      //     room 587 x 6      back again, and the line starts over
      //
      // The body was at 14,62 walking to 15,61 — south-west, FIVE columns from the boundary
      // and heading away from it. Nothing there can enter the Main gate to the city of Tos,
      // and a character that had would be there for many moves and would have to walk back
      // across an edge to return. It never left the Western border of the Twisted Wood.
      //
      // So the wrong-room check was firing on a phantom, tearing down a crossing that was
      // working, and the rail restarted from the anchor each time. Every conclusion built on
      // "crossed into 586 instead of 597" — the hop bans, the reroute through the Outskirts,
      // the three fixes aimed at a drift — was chasing an instrument, not a bug.
      //
      // Confirmed before it is believed: read the room back and require it to still disagree.
      // A real crossing survives that; a blink does not.
      const wrongRoom = r.left && Number.isFinite(landedNow) && nextHop.to != null
        && landedNow !== Number(nextHop.to);
      // A SECOND READ WAS TRIED HERE AND DID NOT HELP: it confirmed the same room every time,
      // and cost a room-contents round trip plus up to 1500ms on every attempt — enough that
      // neither character reached The Twisted Wood at all in that run, where the one before it
      // had. Removed rather than kept "just in case", because an instrument that costs a
      // second and changes no answer is a slower way to be wrong.
      //
      // WHAT IS STILL UNEXPLAINED. The tracer shows six steps in 587 and then ONE move
      // reading 586, from a body at 14,62 walking to 15,61 — south-west, five columns from
      // the boundary. Nothing there can enter the Main gate. But `walkFine` does not go
      // through `traceMove` (only the two `queueValidatedMove` sites do), so the crossing may
      // be happening in a move the trace cannot see. That is the next thing to instrument,
      // and it should be instrumented before anything else is changed.
      this.noteTransit({
        room: here.num, roomName: here.name, to: nextHop.to, toName: nextHop.to_name,
        ms: inRoomMs, walkMs: Date.now() - walkBegan, ok: r.left && !wrongRoom,
        ...(wrongRoom ? { landed_in: landedNow } : {}),
        // The one that worked plus the ones that did not. Above 1 means squares are being
        // refused, which is the suspicion this exists to confirm or kill.
        tried: r.attempts ?? ((r.tried?.length ?? 0) + 1),
        ...(r.outcome ? { outcome: r.outcome } : {}),
        ...(r.skipped?.length ? { skipped: r.skipped } : {}),
        // WHAT EACH SQUARE ACTUALLY SAID, AND NOT JUST HOW MANY THERE WERE.
        //
        // `leaveViaAny` computes a `why` per candidate square and this line dropped all of
        // them on the floor, keeping the count. So the transit book has been recording
        //
        //     to 598  every square for that exit refused (4 tried)   56.2s
        //
        // over and over — six times in one leg, four hundred and fifty seconds — and the
        // record could not say whether those four squares were blocked by a body, refused by
        // collision, unreachable from where the character stood, or never walked to at all.
        // Four different bugs, one sentence, and no way to tell them apart after the fact.
        // SERIALIZED CONTRACT: travel-ledger `refusals[].square` is a legacy
        // `"row,col"` string. Do not transpose or relabel the stored value.
        // A DELIBERATE SECOND ASK AT ONE SQUARE MUST NOT READ AS THE BUG THAT ASKED TWICE
        // BY ACCIDENT.
        //
        // `recentred` is carried because without it the two are indistinguishable in this
        // book, and this book is the first thing anybody reads when a leg detours. The
        // squares column for a re-centred crossing looks exactly like the duplicate-candidate
        // bug fixed in 814f377 — `1,21 | 1,21 | 2,21 | 2,21 | 2,20` — and the note that says
        // which it was is dropped by this very mapping.
        //
        // It caught its author out within twenty minutes of the deploy: the field check
        // written to CONFIRM that fix read those repeats and reported the bug still present,
        // in a boundary where it had in fact been fixed and the pairs were the new free
        // retry. The tactics ledger had the answer under `edge_recentre` all along, but a
        // reader should not need two instruments to answer one question.
        ...(r.tried?.length ? { refusals: r.tried.slice(0, 8).map(t => ({
              square: t.stand_on ? `${t.stand_on.row},${t.stand_on.col}` : null,
              stage: t.stage ?? null,
              crossing_packet_sent: t.crossing_packet_sent ?? null,
              ...(t.recentred === undefined ? {} : { recentred: t.recentred }),
              why: String(t.why ?? t.reason ?? '?').slice(0, 90),
            })) } : {}),
        // The best square the model could offer, so a refusal can be set against the square
        // a character is standing on when the same door works. See m59-exitgap.mjs.
        ...(r.gap?.believed ? { believed: r.gap.believed } : {}),
        // THE UNDERWORLD IS A DEATH, NOT A DOORWAY — AND THIS ROW DID NOT KNOW THAT.
        // The hop loop already special-cases room 1; this row was computed separately and
        // had no such case, so every death mid-hop was recorded as a wrong doorway — a
        // sentence about geometry describing a character being killed.
        reason: wrongRoom
          ? (landedNow === 1
              ? `died on the way to ${nextHop.to} — this is the Underworld, not a wrong doorway`
              : `crossed into ${landedNow} instead of ${nextHop.to} — that boundary carries more than one exit`)
          : (r.left ? null : why),
        journey: journeyId, hop: hops, destination: toRoomNum,
      });
      // A REFUSED DOORWAY IS THE ORDINARY CASE, NOT THE END OF THE JOURNEY. leaveViaAny has
      // already spent its bounded candidate budget for that destination; re-settling and
      // re-planning is what turns the second attempt into the one that works.
      if (!r.left) {
        // CANCELLATION OUTRANKS EVIDENCE FROM AN EARLIER CANDIDATE IN THE SAME BATCH.
        // `leaveViaAny` keeps `tried` when a newer command interrupts it. One candidate may
        // therefore contain a real guardian refusal even though the batch's final outcome
        // is cancellation. That history must not turn a survival command into a room ban.
        if (r.cancelled) return this.cancelledMovement({ log });
        // A DOOR THAT WILL NEVER OPEN FOR THIS CHARACTER IS NOT A STICKY DOORWAY, AND
        // RETRYING IT IS THE WHOLE FAILURE.
        //
        // `Player.CanEnterRoom` (player.kod, resource `player_no_enter`) refuses a
        // GuildHall outright to anyone without PFLAG_PKILL_ENABLE:
        //
        //   if IsClass(oRoom,&GuildHall) AND NOT CheckPlayerFlag(PFLAG_PKILL_ENABLE)
        //      MsgSendUser(player_no_enter); return FALSE;
        //
        // That is a property of the character, not of the moment, so re-settling and
        // asking again gets the identical refusal for ever. Measured on the arena fleet:
        // Delta spent two full attempts and 43 seconds being told this by The Old Dwarven
        // Hall, with a baby spider chewing on it throughout, and the journey then failed
        // with the hall still on the only route it would consider.
        //
        // So the refusal TEACHES THE ROUTER instead of being retried. The room goes into a
        // per-session barred set, the next plan routes around it, and the patience is not
        // spent — this is new information, which is exactly the case the stumble budget
        // should not be charged for.
        //
        // SESSION-SCOPED, because the answer is per character: a guildmate walks into the
        // same hall freely, and PK-enable arrives on its own at base max health 30. It is
        // a PREFERENCE in the router, so a barred room that is the ONLY way somewhere is
        // still attempted and still fails honestly, rather than the journey silently
        // becoming impossible.
        // AND THE OTHER HALF: THE DOOR WE CANNOT REACH FROM THIS SIDE OF THE ROOM.
        //
        // `findPath` plans over ROOMS, so a hop A -> B -> C assumes B can be crossed from
        // the door A left you at to the door C wants. Frequently it cannot. West Merchant
        // Way is the measured case: entering from Marion at 20,1 or 24,1, the exit to Deep
        // Forest of Farol at 49,70 is UNREACHABLE — the only route between them needs a
        // 1280-unit climb in one step against a limit of 384, so it is not a modelling
        // artifact, it is a wall of rock. The room graph says 545 connects to 556 and it
        // does; it just does not connect to it FROM HERE.
        //
        // The route planner already accepts exact directed `blockedHops`. Record the one
        // candidate set the executor watched fail, then replan. If no strict alternative
        // exists, findPath's permissive pass returns that same hop and the guard above stops
        // with a stable result before a second full boundary walk.
        //
        // JOURNEY-SCOPED, NOT SESSION-SCOPED, and that is the difference from the bar
        // above. "This character may never enter a guild hall" is true tomorrow; "I cannot
        // reach that door from where I am standing" stops being true the moment it stands
        // somewhere else, and a session-long memory of it would delete good doors from the
        // map for ever.
        // A SERVER ACCESS BAR OUTRANKS THE GENERIC CANDIDATE AGGREGATE. `leaveViaAny`
        // attaches `exit_candidates_exhausted` after trying a barred doorway too, but a
        // guardian-angel refusal is character/session policy, not evidence about this
        // approach or hop. Preserve the long-standing room-level avoidance for an
        // intermediate hall; the destination exception remains an honest failure below.
        // `leaveViaAny` reports its aggregate reason at the top level, so the useful
        // server refusal can live only on the individual candidate that reached the
        // crossing. Do not let that evidence disappear behind generic exhaustion prose.
        const barredWhy = BARRED_ON_ENTRY.test(why) ? why :
          (r.tried ?? []).map(t => t?.why ?? t?.reason ?? t?.note ?? '')
            .find(candidateWhy => BARRED_ON_ENTRY.test(String(candidateWhy)));
        if (barredWhy && nextHop.to != null && Number(nextHop.to) !== Number(toRoomNum)) {
          (this.barredRooms ??= new Set()).add(Number(nextHop.to));
          log.push({ barred: nextHop.to, name: nextHop.to_name, reason: barredWhy,
                     note: 'the server refuses this character entry, so it is off the map ' +
                           'for this session and the route is being replanned around it' });
          continue;
        }
        if (barredWhy && nextHop.to != null && Number(nextHop.to) === Number(toRoomNum)) {
          return arrivedIfHere({ arrived: false, log, reason: barredWhy,
                   ...(r.attempts != null ? { attempts: r.attempts } : {}),
                   ...(r.tried?.length ? { refusals: r.tried } : {}),
                   ...(r.skipped?.length ? { skipped: r.skipped } : {}),
                   stumbles: totalStumbles,
                   ...(this.barredRooms?.size ? { barred_rooms: [...this.barredRooms] } : {}) });
        }
        // Only the structured aggregate proves that the bounded candidate budget was attempted.
        // Prose such as "no floor" can describe one transient walk and must keep the ordinary
        // stumble/retry behaviour below.
        const candidatesExhausted = r.outcome === 'exit_candidates_exhausted';
        if (!retriedDirectBodyBlock && candidatesExhausted && r.blocked_by_bodies === true &&
            r.tried?.length && exit.kind === 'edge' && leavingRoom === 544 && nextHop.to === 552 && toRoomNum === 552 &&
            origin?.source === 'keeper' && ['hunt_relocation', 'station_return', 'station_approach'].includes(origin.name)) {
          // A crowd at a nearby direct return edge can clear before a long detour would leave
          // the room. Retry once with a fresh room view, using the ordinary crossing checks.
          const canRetry = () => {
            const me = this.client?.self;
            const health = this.client?.vitals?.()?.health;
            return leavingRoomId != null && leavingBody != null && this.client === leavingClient &&
              leavingClient.selfId === leavingBody && leavingClient.room?.id === leavingRoomId &&
              this.world?.room?.num === leavingRoom && me && !me.predicted && health?.value > 0 &&
              health.value === health.max && this.damagedAt < walkBegan - 2500 &&
              r.tried.every(t => t.stage === 'edge' && t.why === 'object_blocked' &&
                t.crossing_packet_sent === false && t.stand_on &&
                Math.max(Math.abs(me.row - t.stand_on.row), Math.abs(me.col - t.stand_on.col)) <= 2);
          };
          if (stumbles < maxStumbles && typeof this.confirmPosition === 'function' && canRetry()) {
            retriedDirectBodyBlock = true;
            const confirmed = await this.confirmPosition({ timeoutMs: 1200 }).catch(() => null);
            if (this.movementWasCancelled(movementGeneration, controlToken)) return this.cancelledMovement({ log });
            if (this.client !== leavingClient || leavingClient.selfId !== leavingBody)
              return { arrived: false, log, reason: 'body changed while checking the occupied return edge' };
            if (this.world?.room?.num !== leavingRoom || leavingClient.room?.id !== leavingRoomId) continue;
            if (confirmed && !confirmed.predicted && canRetry()) {
              totalStumbles++;
              log.push({ outcome: 'retry_occupied_return_edge', room: leavingRoom, to: nextHop.to });
              continue;
            }
          }
        }
        if (candidatesExhausted && nextHop.to != null && !exhaustedHops.has(nextHopKey)) {
          exhaustedHops.set(nextHopKey, {
            from: here.num, to: Number(nextHop.to), to_name: nextHop.to_name,
            reason: why, outcome: r.outcome ?? 'legacy_unreachable_exit',
            attempts: r.attempts ?? null,
            refusals: r.tried ?? [], skipped: r.skipped ?? [],
          });
          log.push({ unreachable_exit: nextHop.to, blocked_hop: nextHopKey,
                     name: nextHop.to_name, reason: why,
                     note: 'that exact route-progressing exit is exhausted for this journey — ' +
                           'replanning without it' });
          if (await stumble(why)) continue;
          return arrivedIfHere({ arrived: false, log, reason: why,
                   outcome: r.outcome ?? 'exit_candidates_exhausted',
                   attempts: r.attempts ?? null, refusals: r.tried ?? [], skipped: r.skipped ?? [],
                   blocked_hops: [...exhaustedHops.keys()], stumbles: totalStumbles });
        }
        if (await stumble(why)) continue;
        return arrivedIfHere({ arrived: false, log, reason: why,
                 ...(r.outcome ? { outcome: r.outcome } : {}),
                 ...(r.attempts != null ? { attempts: r.attempts } : {}),
                 ...(r.tried?.length ? { refusals: r.tried } : {}),
                 ...(r.skipped?.length ? { skipped: r.skipped } : {}),
                 stumbles: totalStumbles,
                 ...(this.barredRooms?.size ? { barred_rooms: [...this.barredRooms] } : {}) });
      }
      // A ROOM CHANGE IS NOT THE ROOM WE ASKED FOR.
      //
      // Every success path in `leaveVia` confirms a crossing with `c.room.id !== edgeStartRoom`
      // — that the room CHANGED — and none of them asks which room it changed to. On a
      // boundary carrying more than one exit that is not the same question, and the Western
      // border of the Twisted Wood is exactly that shape: its east edge leads to 586 at row 9
      // and to 597 at row 46, so walking south along col 67 to reach the second one runs ALONG
      // the first. Drift across it and the room changes, the check passes, and the crossing to
      // 597 is reported as having worked.
      //
      // Measured: Aaaa recorded `587 -> 597 OK` TEN TIMES IN A ROW, and every hop after each
      // one started from 587 again. The collision tracer never saw room 597 at all in that
      // run — 50, 52, 586 and 587, nothing else. The character never went there once.
      //
      // The cost is not just a wrong line in a book. Each false success spends a hop out of
      // `max_hops`, resets the stumble budget that would otherwise have forced a replan, and
      // leaves `remaining` where it was — which is the "hops climbing while remaining stands
      // still" signature that made a journey look like it was progressing while it walked in
      // a circle until the leg timed out.
      //
      // Being somewhere unplanned is not a failure to recover from: the loop re-reads the room
      // at the top and plans again from wherever the body actually is. It just must not be
      // counted as the hop that was asked for.
      const landedIn = Number(this.world?.room?.num ?? NaN);
      if (Number.isFinite(landedIn) && nextHop.to != null && landedIn !== Number(nextHop.to)) {
        // THE UNDERWORLD IS A DEATH, NOT A DOORWAY.
        //
        // Every other way of ending up somewhere unplanned is a boundary that carries more
        // than one exit. This one is the character having died on the way, and it read
        // `crossed into 1 instead of 599 — that boundary carries more than one exit`, which
        // is a sentence that would send the next person looking at Ukgoth's geometry for a
        // shared edge that does not exist. Room 1 is where the game puts the dead.
        //
        // Not learned as a bad hop either: the crossing is not what was wrong with it, and
        // barring the last door a character walked through before dying would take a good
        // route off the map for the rest of the journey.
        const died = landedIn === 1;
        const wrong = died
          ? `died on the way to ${nextHop.to} — this is the Underworld, not a wrong doorway`
          : `crossed into ${landedIn} instead of ${nextHop.to} — confirmed by a second read`;
        // NOT RECORDED AGAIN — the single transit row above already carries this, with the
        // room we actually landed in beside it.
        log.push({ from: here.name, to: nextHop.to_name, via: exit.kind, ok: false, reason: wrong });
        // LEARNED AS A HOP, so the replan below routes around it instead of trying it again.
        //
        // Not the room: 587 is perfectly crossable in other directions and 597 is somewhere
        // the journey still has to reach. It is this one crossing that does not work, and
        // there is another way to the same place — 586 -> 596 -> 597 — of the same length.
        // Journey-scoped, like the unreachable-door bar below and for the same reason: this
        // is a fact about where the body happens to be standing, not about the map.
        // NOT LEARNED AS A BAD HOP. THIS IS A MOVEMENT BUG WEARING A ROUTING BUG'S CLOTHES.
        //
        // The operator said so before the evidence did: "I'm pretty sure this journey doesn't
        // have any false routes and whatever we're badHopping here is a bug in our code." He
        // was right, and banning the hop turned one bad crossing into a cascade.
        //
        // Measured in a single leg, ten wrong-room crossings banned SIX GOOD HOPS:
        //
        //   586->585   50->61   587->576   587->597   586->596   586->50
        //
        // That is the first hop of a perfectly good route out of Tos, the way BACK to Tos,
        // and both ways onward from the Main gate. With those gone the router had almost
        // nothing left and set off for the border of the Badlands, which is not on the way to
        // anywhere it was going. Hops that had taken 20 seconds started taking 400.
        //
        // Every one of these edges is real and the crossing is walkable. What fails is that
        // the body drifts over a boundary whose exit is chosen BY ROW, so it fires the
        // neighbour's door instead of ours. The answer to that is to stop drifting, not to
        // delete the door: the loop already re-reads the room and plans again from wherever
        // the body actually is, which is all the recovery this needs.
        if (!died) {
          log.push({ wrong_room: `${here.num}>${nextHop.to}`, landed_in: landedIn, reason: wrong,
                     note: 'the crossing fired a neighbouring exit — replanning from where we ' +
                           'actually are. NOT barred: the hop is good, the drift is the bug' });
        } else {
          log.push({ died_in_transit: `${here.num}>${nextHop.to}`, reason: wrong,
                     note: 'the Underworld is where the dead go, not somewhere this hop led' });
        }
        // A stumble rather than a hop: the body moved, so the patience for THIS room is spent,
        // but the plan it was following is void and the next pass builds a new one from here.
        if (await stumble(wrong)) continue;
        return arrivedIfHere({ arrived: false, log, reason: wrong, stumbles: totalStumbles });
      }
      hops++;
      stumbles = 0;                      // it moved; the patience is for the NEXT sticky room
      // WHICH DOOR WE CAME IN BY, so the way out can be the same one.
      //
      // A room's several ways to the same place are alternatives only when that place is one
      // connected floor. Blackstone Keep has THREE pairs of doors back to the Courtyard and
      // they do not land together: two of them put a character in a watch tower, which is a
      // pocket of the Courtyard that the main yard cannot be walked to from. The tower is
      // there for shooting at people from, and the fleet has no business in one - but
      // `orderExits` ranks by reachable-then-nearest, so the nearest door won and the
      // character then spent vigor and minutes trying to path out of a tower before falling
      // back to a blink.
      //
      // The door square we just used is the one square in the room we are LEAVING that we
      // know connects to where we were. Storing it means the return trip can ask
      // `doorsLandingNear` the question it already knows how to answer.
      if (exit?.stand_on && Number.isFinite(leavingRoom))
        this.enteredVia = { room: Number(this.world?.room?.num ?? NaN), from: leavingRoom,
                            door: { col: exit.stand_on.col, row: exit.stand_on.row },
                            landing: null, at: Date.now() };
      // AND GET OFF THE DOORWAY BEFORE DOING ANYTHING ELSE. See stepInland: a crossing lands
      // on the far room's boundary, and the next movement from there is one square from
      // leaving again — sometimes into a different room than the one we came from.
      // Guarded: `travel` is lifted out of this file by text and evaluated against a fake
      // session elsewhere, and a bare call there is a TypeError rather than a no-op.
      if (typeof this.stepInland === 'function') await this.stepInland().catch(() => false);
      rememberEntryLanding('step_inland');
      cameFromRoom = Number.isFinite(leavingRoom) ? leavingRoom : null;
      const interrupted = await finishHop();
      if (interrupted) return interrupted;
    }
    // CHECK ARRIVAL ONE LAST TIME. The destination test lives at the TOP of the loop, so a
    // journey whose final hop is also its last permitted hop leaves the loop standing in
    // the right room and reported "gave up" — the one failure mode that is both wrong and
    // reassuringly plausible, since the hop count really had been spent.
    const finally_ = this.world.room;
    if (finally_ && finally_.num === toRoomNum)
      return { arrived: true, room: { num: finally_.num, name: finally_.name },
               hops, stumbles: totalStumbles, log };
    return arrivedIfHere({ arrived: false, log, stumbles: totalStumbles,
             reason: 'gave up after ' + maxHops + ' hops' });
  }
}

// `doorsLandingNear` and `doorsLandingOnward` are exported so a test can call the SHIPPED
// function rather than reimplement it. m59-doorside-test used to re-derive the logic and
// then grep this file's source to check it was still here, which pins the text and not the
// behaviour — and it silently omitted the `ok.size === asked -> null` rule that is the most
// consequential line in doorsLandingNear.
installIntentObservers(Session.prototype);
// EVERY JOURNEY IS A MOVE ORDER WITH AN ORIGIN (m59-move-origin.mjs). Wrapped like the intent
// observers above, so `travel`'s body and the tests that read it are untouched; a call with no
// `origin` inside a live order inherits it, and one with none at all is `unattributed`.
installMoveOrders(Session.prototype, { methods: { travel: 'travel' } });
export { Session, Recorder, Pacer, ATTACK_INTERVAL_MS, readAbilitiesOnce, loadMonsterLevels, monsterKarmaByName, monsterLevelByName, arrivalReport, orderExits, geometryStartupMode, doorsLandingNear, doorsLandingOnward };

import {installIntentObservers,setIntentTarget,withIntent} from './m59-intent-observations.mjs';

// ===================== INSTALL THE WALKING HALF =====================
//
// Copied onto the prototype rather than inherited, because Session already has a base and
// because a mixin that changes the prototype CHAIN changes `instanceof` and every
// `Object.getPrototypeOf` answer in the tree. Descriptors are copied so the methods stay
// non-enumerable, which is what a class body produces and what `for...in` over a session
// has always assumed.
{
  const walk = sessionWalkPrototype({
    ATTACK_INTERVAL_MS,
    BLINK_EVADE_MS,
    COMBAT_FACE_HOLD_MS,
    CROSSING_ASK_EVERY_MS,
    CROSSING_DISTINCT,
    CROSSING_PINNED_MS,
    CROSSING_STALL_MS,
    CROSSING_WINDOW,
    DOOR_SETTLE_MS,
    EDGE_CONFIRM_MS,
    EDGE_CROSSING_WAIT_MS,
    EDGE_NUDGE_MAX_STEPS,
    EDGE_NUDGE_WITHIN,
    EDGE_STEP_IN_WITHIN,
    FACE_EPS,
    FINE_CONFIRM_EVERY,
    FINE_STRIDE,
    FINE_STRIDE_MAX,
    INLAND_MARGIN_SQUARES,
    LEAVE_VIA_CLEARANCE,
    MOVE_HOP_MAX_SQUARES,
    MOVE_INTERVAL_MS,
    OFF_PLAN_STEP_BUDGET,
    PIVOT_ARRIVE_WITHIN,
    PROVED_HOP_MAX_SQUARES,
    Pacer,
    QUEUE_PATIENCE,
    RAIL_SKIP_WITHIN_SQUARES,
    RAIL_STALL_JUMP,
    RAIL_STALL_WAYPOINTS,
    ROOM_RESYNC_MS,
    RUN_VIGOR_FLOOR,
    SHELTER_HIT_WINDOW_MS,
    Session,
    WALK_STALL_STEPS,
    atEdgeOpening,
    bodyWalkArrives,
    declaredJumpNeedsRun,
    orderExits,
    provedSquares,
    resources,
    squaresPerSecond,
    MAX_STEP_HEIGHT,
    MIN_NOMOVEON,
    lanePastBodies,
    stepOffBodies,
    perpWalkPastBodies,
    sameRoomDoorPlan,
  });
  for (const name of Object.getOwnPropertyNames(walk)) {
    if (name === 'constructor') continue;
    if (Object.prototype.hasOwnProperty.call(Session.prototype, name))
      throw new Error(`m59-session-walk.mjs would overwrite Session.${name} — the seam has drifted`);
    Object.defineProperty(Session.prototype, name, Object.getOwnPropertyDescriptor(walk, name));
  }
}
