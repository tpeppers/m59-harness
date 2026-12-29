import {cooperativeReconnectRefusal,cooperativeWaitActive} from './m59-cooperative-logoff.mjs';
import{executeDeliveryCacheDrop}from'./m59-delivery-cache.mjs';
import{receiveDeliveryNotice,deliveryNoticesOf}from'./m59-delivery-notices.mjs';
import { allyKeeperAct } from './m59-ally-act.mjs';
import { noteOrderedGear } from './m59-ally-gear.mjs';
import { isCommander, ledBy } from './m59-faculty-claim.mjs';
import { classifyCast } from './m59-castoutcomes.mjs';
import { isVaultmanName, vaultsSaid, isBankerLine } from './m59-vaults.mjs';
import {holdStationaryTrade,releaseStationaryTrade,requireStationaryTrade} from './m59-stationary-trade.mjs';
// m59-keeper-process.mjs — One process per character. Runs the GOAP loop
// and a small HTTP API.
//
// Usage:
//   node tools/m59-keeper-process.mjs --agent t1 --port 8911 --fleet substrate/fleet-state.json
process.env.M59_KEEPER = '1';
//
// The process:
//   1. Reads its agent ID, port, and fleet file from argv
//   2. Loads credentials from the fleet file
//   3. Creates a Session (imported from the broker module)
//   4. Joins the game
//   5. Starts the GOAP autopilot
//   6. Serves a small HTTP API on its port
//   7. Coalesces reader-refreshed state to disk and flushes once on shutdown
//   8. Handles SIGTERM gracefully

import { configureInterestStore } from './m59-interest-store.mjs';
import { withCastRite } from './m59-castrite.mjs';
import { minorHealBlockedByKarma } from './m59-spells.mjs';
import { attributesIncomplete, attrHealDue, droppedStatMessages, statTraceOf, loginSettling, combatReadyOverdue, ATTR_HEAL_TICK_MS } from './m59-attr-heal.mjs';
import { carryFile, captureCarry, writeCarry, readCarry, consumeCarry, policyToAdopt, leasesToAdopt } from './m59-keeper-carry.mjs';
// WHO SET EACH POLICY KEY, and which faculty a strategy-governed key belongs to (a push that lands
// while a bot holds that faculty is the bot's). See m59-policy-sources.mjs, m59-strategy-schema.mjs.
import { sourceForPush, sameValue } from './m59-policy-sources.mjs';
import { KEY_FACULTY } from './m59-strategy-schema.mjs';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { writeSpectateBeat } from './m59-spectate-route.mjs';
import {publishPlan,saleBlocked} from './m59-inventory-intent.mjs';
import {executeExactDrop} from './m59-inventory-drop.mjs';
import {currentSurvivalDecision,isActiveRecoveryDecision} from './m59-survival-decision.mjs';
import { attachHooks as ledgerAttachHooks } from './m59-ledger.mjs';
import { createServer } from 'http';
import { resolve } from 'node:path';
import { Session, Pacer } from './m59-session.mjs';
import { disconnectKeeperClient } from './m59-keeper-disconnect.mjs';
import {declaredJumpMoveOptions,prepareDeclaredJump} from './m59-jump-takeoff.mjs';
// The addressing predicate, and WHY an order is not ours. Lifted out of this file so it can
// be tested without starting a keeper — see m59-keeper-address.mjs.
import { addressMismatch, describeMismatch } from './m59-keeper-address.mjs';
import { autopilotFor, dropAutopilot, autopilotIfAny, releaseSpot } from './m59-autopilot.mjs';
import { reagentCoopCommand } from './m59-reagent-coop-runtime.mjs';
import {captureCachedScene} from './m59-scene-capture.mjs';
import {survivalTraceSnapshot} from './m59-survival-trace.mjs';
import { TickLoop } from './m59-tick.mjs';
import { makeDecider, DEFAULT_GOALS, intend, INTENTS } from './m59-decide.mjs';
import { Router, routeIntent } from './m59-route.mjs';
import { protocolToClient, clientToProtocol, buildAllRoomGeometry } from './m59-roo.mjs';
import { loadMap, buildReverseEdges, resolveRoom } from './m59-map.mjs';
import { policyDiff, formatPolicyDiff, coerceSpotPair } from './m59-policydiff.mjs';
// The operator teleport, and the loopback check that is the reason it may exist at all.
import { relocate, isLoopbackHost } from './m59-dm.mjs';
import { attachStepMasks, applyDoorState, doorStates, assertDoorStates } from './m59-routes.mjs';
import { recordTactic } from './m59-tactics.mjs';
import inspector from 'node:inspector';
import * as watchdog from './m59-watchdog.mjs';
import './m59-navgeom.mjs';   // installs the height model + lenient fine path onto RoomGeometry
import { resolveFleet, fleetName as resolvedFleetName, ledgerDirFor } from './m59-fleetpath.mjs';
import { createSightingsObserver, makeClassifier, TICK_MS as SIGHTINGS_TICK_MS } from './m59-sightings.mjs';
import { FactionAsker, FACTION_STATUS_DIR } from './m59-faction-ask.mjs';
import { FactionStatusCache } from './m59-faction-status.mjs';
import { createWorldObserver } from './m59-worldbook.mjs';
import { lootPolicyStatus } from './m59-loot-policy-runtime.mjs';
import { hostileBasis } from './m59-ally.mjs';
import { menageriePathFor } from './m59-menagerie-roster.mjs';
import { rtsJobReport, rtsCastArityOk, rtsStepSquare } from './m59-rts-safety.mjs';
import { ErrandWatch } from './m59-errand-end.mjs';
import { ExitRows } from './m59-exit-rows.mjs';
import { startTacticalJob, endOwnWalk, giveWayToKeeper, requireNotToCover, tacticalJobStatus, walkCourse, walkOnTo } from './m59-tactical-job.mjs';
import { listenAfterCast } from './m59-plain-words.mjs';
import { audioView } from './m59-audio-observations.mjs';
import { intentObservation,setIntentTarget } from './m59-intent-observations.mjs';
import { OF, playerClassName } from './m59-parse.mjs';
import * as swarmFollow from './m59-swarm-follow.mjs';
import { readWho } from './m59-who.mjs';
import { combatWatchStore } from './m59-combat-watch-store.mjs';
import { renderState } from './m59-world.mjs';
import * as skills from './m59-skills.mjs';
import { swingPace } from './m59-fight-cadence.mjs';
import { FLEET_KEEP, gradedRow } from './m59-items.mjs';
import * as party from './m59-party.mjs';
import * as war from './m59-war.mjs';
import { chatterFor, fleetChatter } from './m59-chatter.mjs';
import {
  configureSpotClaimStore, rememberFileSpotPartner, spotClaimNamespace,
} from './m59-spotclaims.mjs';
import { verifyFleetLockGuard } from './runtime/fleet-lock.mjs';
import { planAccountLeases } from './runtime/account-leases.mjs';
import { DemandSnapshot } from './runtime/demand-snapshot.mjs';
import { DeferredLatest } from './runtime/deferred-latest.mjs';
import { fallJumpsIn, selectDeclaredFall } from './m59-falljump.mjs';
import { declaredJumpNear, livePreconditionState } from './m59-jump-precondition.mjs';
import { keepsAlive, liveMoveOrder, moveOrigin, movementReport, withMoveOrder , exceptionCancelRefusal } from './m59-move-origin.mjs';
import { DORMANCY_ENV, decodeDormancy, normalizeDormancy, withLogoff, dormancyVerdict } from './m59-dormancy.mjs';
import { PENDING_ENV } from './runtime/pending-successors.mjs';
import { PvpStrategyHost } from './m59-pvp-strategy.mjs';
import { JointHost } from './m59-joints.mjs';
import { postRequest } from './rpg/requests.mjs';
import { normalizePurseLease } from './m59-purse-lease.mjs';
import { appendDecision } from './m59-pvp.mjs';
import { locStamp as jointLocStamp } from './m59-pvp-telemetry.mjs';

// EVERYTHING THAT REACHES THIS PROCESS OVER HTTP IS SOMEBODY ELSE'S ORDER. The broker forwards
// the MCP caller's origin; a caller that names none is recorded as such (m59-move-origin.mjs).
const callerOrigin = (args, name = 'unattributed') =>
  moveOrigin(args?.origin ?? null, { source: 'mcp', name });
// A walk ordered from outside is a move order, registered here where the cancels happen.
const asWalkOrder = (args, to, fn) =>
  withMoveOrder(session, { kind: 'walk', to, origin: callerOrigin(args) }, fn);
// A square walk ordered from outside goes through the room's own doors (Session.navigateTo,
// m59-navigate.mjs). `nav: false` is the bare walker; `bridge: false` keeps the walk inside the
// room number even when the other half is joined only through a neighbour.
const walkOrNavigate = (s, args, options) => {
  const col = Number(args.col), row = Number(args.row);
  // `steps` is KeeperProxy.step: one square, never a door.
  if (args.nav === false || args.steps != null || typeof s.navigateTo !== 'function') return s.walkTo(col, row, options);
  return s.navigateTo({ row, col }, {
    controlToken: options?.controlToken ?? args.control_token,
    ...(typeof options?.beforeMutation === 'function' ? { beforeMutation: options.beforeMutation } : {}),
    ...(args.bridge === false ? { allowBridge: false } : {}),
    walkOptions: options,
  });
};

// ---------------------------------------------------------------- args

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const agent = arg('--agent');
let port = Number(arg('--port') || 0);
// SPECTATE MODE (tools/m59-spectate-keeper.mjs, tools/m59-spectate-route.mjs). The same keeper, attached
// to a PERSON's client connection through the proxy instead of logged in (M59_KEEPER_ATTACH). The
// launcher has already pointed M59_STATE_FILE at a password-free roster copy. Here it changes four
// things and nothing else: no broker ownership permit (it never logs in, and the broker did not spawn
// it), an ephemeral HTTP port published in the heartbeat so the broker can route to it, no carry
// (its assignments are the roster's), and it exits once the attachment has been gone for 15s.
const SPECTATE = (() => {
  if (!process.env.M59_KEEPER_SPECTATE) return null;
  try { const v = JSON.parse(process.env.M59_KEEPER_SPECTATE); return v && typeof v === 'object' && v.beat ? v : null; }
  catch { return null; }
})();
if (process.env.M59_KEEPER_SPECTATE && !SPECTATE) {
  console.error('[keeper] M59_KEEPER_SPECTATE is set but unreadable; refusing to start');
  process.exit(2);
}
if (SPECTATE && !process.env.M59_KEEPER_ATTACH) {
  // Without the attachment this process would LOG IN, with no ownership permit and no password.
  console.error('[keeper] spectate mode without M59_KEEPER_ATTACH; refusing to start');
  process.exit(2);
}
const fleetName = arg('--fleet') || process.env.M59_FLEET || 'default';
const host = arg('--host') || process.env.M59_HOST || '127.0.0.1';
const serverPort = Number(arg('--server-port') || process.env.M59_PORT || 8899);

if (!agent || (!port && !SPECTATE)) {
  console.error('usage: m59-keeper-process.mjs --agent <id> --port <port> [--fleet <name>]');
  process.exit(1);
}

console.error(`[keeper] ${agent} starting on port ${port} (fleet: ${fleetName})`);

// ---------------------------------------------------------------- load credentials

// WHERE A NAMED ROSTER ACTUALLY LIVES — and asked of the module that decides, not copied.
//
// This resolved it itself, as `substrate/fleet-<name>.json`. That file has never existed
// here: the convention is `substrate/fleets/<name>.json`, which `stateFileFor` has always
// known. So every keeper started against a named fleet died on ENOENT before it read a
// credential, the broker's 30s readiness wait timed out, and the rejoin sweep respawned it
// for ever — 116 respawns with three keepers alive out of twenty-one.
//
// A second copy of a path convention is how that happens, so there is no second copy now.
// `resolveFleet` reads the same argv this process was given and honours M59_STATE_FILE and
// M59_FLEET exactly as every other tool does.
const resolvedFleet = resolveFleet(process.argv.slice(2));
const fleetPath = resolvedFleet.stateFile;

let fleet;
try {
  fleet = JSON.parse(readFileSync(fleetPath, 'utf8'));
} catch (e) {
  console.error(`[keeper] ${agent} cannot read fleet file ${fleetPath}: ${e.message}`);
  process.exit(1);
}

// A KEEPER SERVES BOTH ROSTERS, BECAUSE A KEEPER IS PLUMBING.
//
// The menagerie is a second roster beside the fleet's — hosts, which run a script instead
// of taking orders (docs/m59-menagerie.md). They are logged in by the same broker and each
// gets its own keeper process exactly as a fleet character does, so this process has to be
// able to find a host's credentials or the host never joins.
//
// Measured on shadow, 2026-09-09, which is why this comment exists: the split landed with
// the broker reading both files and the keeper reading only one, so both hosts spawned on
// their ports, exited immediately with "not found in shadow.json", and the broker reported
// `keeper process did not become ready`. Nothing said the word "menagerie" anywhere in the
// failure. It is the same shape as the fleet-mate check that was installed only in the
// broker process and left every keeper calling the fleet strangers (Statler, 2026-08-27):
// the broker knowing a thing is not the keeper knowing it.
//
// What this does NOT do is make a host commandable. That refusal lives at the broker's MCP
// door, in callTool, and nowhere else.
const menageriePath = menageriePathFor(fleetPath);
let menagerieRoster = {};
try { menagerieRoster = JSON.parse(readFileSync(menageriePath, 'utf8')); }
catch { /* no menagerie on this fleet, which is the ordinary case */ }

const entry = fleet[agent] ?? menagerieRoster[agent];
if (!entry?.credentials) {
  console.error(`[keeper] ${agent} not found in ${fleetPath}` +
    (Object.keys(menagerieRoster).length ? ` or ${menageriePath}` : '') + `, or has no credentials`);
  process.exit(1);
}

// WHO IS US, IN A PROCESS THAT HAS NO BROKER IN IT.
//
// `party.isFleetmate` is the one test that keeps this keeper from writing a fleetmate into
// the grudge book and then returning fire on it, and the roster fallback it consults was
// installed only by the broker (`parties.setRosterSource(fleetCharacters)`). In here that
// meant it answered "stranger" for every character in the fleet — for two days, on prod,
// until a mis-click turned one of them red and four keepers killed him. The argument, and
// the assertion that keeps this line here, are above `rosterFileSource` in m59-party.mjs.
//
// Seeded with the roster just parsed so the first answer is right before the first stat;
// re-read on mtime so a character added by hand reaches this process without a restart.
// AND THE MENAGERIE'S HOSTS ARE US TOO.
//
// "Do not shoot" and "obey a fleet order" are different questions with different answers,
// and this is the first one. A host is a character of ours standing in a town — often the
// busiest town — and a keeper that reads it as a stranger is one mis-click away from the
// exact incident above, with a merchant as the victim. The broker answers this correctly
// via alliedCharacters(); a keeper process that did not would be the same bug one process
// deeper, which is how it went unnoticed for two days last time.
//
// Carried in `extra` rather than as a second watched file: `withExtra` is re-applied on
// every refresh, so hosts stay in the set for the life of the process, and the fleet roster
// remains the one thing whose mtime is watched.
const hostCharacters = Object.values(menagerieRoster)
  .map(e => e?.credentials?.character).filter(Boolean);
party.setRosterSource(party.rosterFileSource(fleetPath, {
  seed: fleet, extra: [entry.credentials.character, ...hostCharacters],
}));
console.error(`[keeper] ${agent} knows ${party.rosterCharacterNames(fleet).size} fleetmate(s) ` +
  `from ${fleetPath}` + (hostCharacters.length ? ` plus ${hostCharacters.length} menagerie host(s)` : ''));

const { account, character } = entry.credentials;
// An attached client never sends a password, and the spectate roster copy has none to give.
const password = SPECTATE ? '(attached; never sent)' : entry.credentials.password;
// Attached keepers still use the real roster, ownership guards and HTTP control surface.
// A malformed attachment must fail closed BEFORE Session can fall back to a normal login.
let keeperAttachment = null;
if (process.env.M59_KEEPER_ATTACH && !SPECTATE) {
  try {
    keeperAttachment = JSON.parse(process.env.M59_KEEPER_ATTACH);
    for (const [key, max] of [['port', 65535], ['gate_control', 65535], ['client_pid', 0x7fffffff], ['player', 0xffffffff]])
      if (!Number.isInteger(keeperAttachment[key]) || keeperAttachment[key] < 1 || keeperAttachment[key] > max)
        throw Error(`invalid ${key}`);
    if (keeperAttachment.agent !== agent) throw Error('attachment names a different agent');
  } catch (e) {
    console.error(`[keeper] ${agent} refused malformed attachment: ${e.message}`);
    process.exit(3);
  }
}
// WATCHING, NOT DRIVING (m59-proxy-attach.mjs, "A WATCHER"). The broker attaches this keeper to the
// person's own connection while they play, so `/state` -- and every broker tool built on it -- stays
// live instead of freezing at the moment their login bumped us. A watcher builds its Autopilot (its
// status projection is what readers see) and never starts it; it never fights, never answers a
// player, and its client could not log in even if asked, because an attached client only attaches.
const WATCHING = keeperAttachment?.watch === true;
if (WATCHING) console.error(`[keeper] ${agent} WATCHING a person's connection: autopilot held, combat off, read-only`);
const credHost = entry.credentials.host || host;
const credPort = entry.credentials.port || serverPort;
// THE BOOT ORDERS, AND THEY ARE RE-APPLIED ON EVERY REJOIN — so they are `let`, not
// `const`. `join()` ends with `autopilot.mode = mode; Object.assign(autopilot.policy,
// policy)`, which means the roster snapshot this process read at startup is re-imposed
// every time the character reconnects: the 45s sweep, a phantom recovery, a pilot handing
// the character back. A policy pushed over /policy that updated only the live Autopilot
// would therefore survive until the next rejoin and then silently revert to the boot
// orders — the same disappearing-order bug the push was added to end, just on a longer
// fuse and far harder to catch. /policy updates these too, so a rejoin re-applies the
// CURRENT orders rather than the ones this process happened to start with.
// WHAT THE ROSTER SAID AT BOOT, before any push mutates it (`policy` below IS the roster entry's
// object). The carry compares against it: see tools/m59-keeper-carry.mjs.
// `let` for one reason: a PENDING SUCCESSOR (below) re-reads both when it is woken, hours after boot.
let bootPolicy = structuredClone(entry.autopilot?.policy || {});
let bootMode = entry.autopilot?.mode || 'goap';
let policy = entry.autopilot?.policy || {};
let mode = entry.autopilot?.mode || 'goap';
// A CHARACTER'S ASSIGNMENTS OUTLIVE ITS KEEPER PROCESS (tools/m59-keeper-carry.mjs). The keeper
// this one replaces wrote what it had been told -- claims, busy, live policy, mode -- when it was
// told to hand off or stop. Policy and mode are adopted here, before the first join; claims and
// busy when the Autopilot is built. A field the roster has changed since is left to the roster.
const CARRY_FILE = carryFile(fleetPath, agent);
let carried = null;
if (!SPECTATE) try { carried = readCarry(CARRY_FILE, { agent, character: entry.credentials?.character, pid: process.pid }); }
catch (e) { console.error(`[keeper] ${agent} carry unreadable: ${e.message}`); }
if (carried) {
  const a = policyToAdopt(carried, bootPolicy, bootMode);
  Object.assign(policy, a.fields);
  if (a.mode) mode = a.mode;
  console.error(`[keeper] ${agent} carried from pid ${carried.pid} (${carried.reason}): ` +
    `${carried.claims.length} claim(s), busy ${carried.busy ? 'yes' : 'no'}, policy ${Object.keys(a.fields).join(',') || 'none'}` +
    (a.mode ? `, mode ${a.mode}` : '') + (a.skipped.length ? `; roster changed, not carried: ${a.skipped.join(',')}` : ''));
}
// A PENDING SUCCESSOR (tools/runtime/pending-successors.mjs): restart-keepers started this process on the
// new code while a person was playing the character, dormant on a record of its own, to take over when
// they log off. Until its first login it NEVER HELD THE BODY, and everything a keeper does on its way
// out in the body's name is somebody else's to do: it writes no carry (it was told nothing, and an
// empty carry would overwrite the old keeper's), saves no final state over the old keeper's snapshot,
// and releases no safe-spot claim -- the claim is keyed by agent, so releasing it would free the OLD
// keeper's wall. The env value is the broker's give-up time; past it (plus a margin) a successor that
// was never woken exits by itself, which is what ends one orphaned by a broker crash.
const PENDING_SUCCESSOR = (() => {
  const raw = process.env[PENDING_ENV];
  if (!raw || SPECTATE) return null;
  const deadline = Number(raw);
  return { deadline: Number.isFinite(deadline) && deadline > 1e12 ? deadline : null };
})();
let everJoined = false;
const neverHeldBody = () => !!PENDING_SUCCESSOR && !everJoined;
if (PENDING_SUCCESSOR) console.error(`[keeper] ${agent} PENDING SUCCESSOR: dormant until the person playing this character ` +
  `logs off` + (PENDING_SUCCESSOR.deadline ? `; exits by itself after ${new Date(PENDING_SUCCESSOR.deadline + 5 * 60_000).toISOString()}` : ''));

/**
 * THE ORDERS AS THEY ARE NOW, for a pending successor about to log in. It read the roster at boot,
 * possibly hours ago, and the old keeper it replaces has been told things since: so the roster entry
 * is read again, and the carry the old keeper wrote when it was fenced (POST /handoff) is adopted on
 * top of it, by the same rule as at boot (tools/m59-keeper-carry.mjs).
 */
function refreshPendingOrders() {
  let fresh = null;
  try { fresh = JSON.parse(readFileSync(fleetPath, 'utf8'))?.[agent] ?? null; }
  catch (e) { console.error(`[keeper] ${agent} pending successor: roster re-read failed (${e.message}); keeping the boot orders`); }
  if (!fresh) try { fresh = JSON.parse(readFileSync(menageriePath, 'utf8'))?.[agent] ?? null; } catch {}
  if (fresh?.autopilot) {
    entry.autopilot = fresh.autopilot;
    bootPolicy = structuredClone(fresh.autopilot.policy || {});
    bootMode = fresh.autopilot.mode || 'goap';
    policy = fresh.autopilot.policy || {};
    mode = fresh.autopilot.mode || 'goap';
  }
  try { carried = readCarry(CARRY_FILE, { agent, character: entry.credentials?.character, pid: process.pid }); }
  catch (e) { carried = null; console.error(`[keeper] ${agent} carry unreadable: ${e.message}`); }
  let adopted = null;
  if (carried) {
    adopted = policyToAdopt(carried, bootPolicy, bootMode);
    Object.assign(policy, adopted.fields);
    if (adopted.mode) mode = adopted.mode;
  }
  console.error(`[keeper] ${agent} pending successor: orders re-read from the roster (mode ${mode})` +
    (carried ? `; carried from pid ${carried.pid} (${carried.reason}): ${carried.claims.length} claim(s), ` +
               `policy ${Object.keys(adopted.fields).join(',') || 'none'}` : '; no carry'));
}

/** Write what this keeper has been told, for the process that replaces it. */
function writeAssignmentCarry(reason) {
  if (SPECTATE) return;   // a spectate keeper's assignments are the roster's; the next real keeper must not adopt them
  if (neverHeldBody()) return;   // a pending successor was told nothing; see PENDING_SUCCESSOR
  try {
    writeCarry(CARRY_FILE, captureCarry({ agent, character: entry.credentials?.character, pid: process.pid, reason,
      claims: autopilot?.claims, busy: autopilot?.busy, bootPolicy, livePolicy: policy, bootMode, liveMode: mode }));
  } catch (e) { console.error(`[keeper] ${agent} could not write its carry: ${e.message}`); }
}

// Every character has its own process, so safe-wall reservations need a shared store.
// Scope it to BOTH the resolved roster and the game endpoint: two fleets may use the same
// handles, and one roster may be pointed at two servers. The directory is hidden runtime
// state under substrate (or an explicitly isolated test directory).
try {
  configureSpotClaimStore({
    directory: process.env.M59_SPOT_CLAIMS_DIR || resolve('substrate', '.spot-claims'),
    namespace: process.env.M59_SPOT_CLAIMS_NAMESPACE || spotClaimNamespace({
      fleetPath, host: credHost, port: credPort,
    }),
  });
  rememberFileSpotPartner(agent, policy.partner ?? null);
  // THE FLEET'S WANTS / NEEDS / SPARE BOARD, scoped exactly like the wall claims: every keeper of
  // this roster on this server reads and writes the same directory (m59-interest-store.mjs).
  configureInterestStore({
    directory: process.env.M59_INTEREST_DIR || resolve('substrate', '.interest'),
    namespace: process.env.M59_SPOT_CLAIMS_NAMESPACE || spotClaimNamespace({
      fleetPath, host: credHost, port: credPort,
    }),
  });
} catch (e) {
  // Leave the store configured so selection fails closed instead of silently falling back
  // to the per-process Map and recreating the wall pile-up this guard exists to prevent.
  console.error(`[keeper] ${agent} wall claim store unavailable: ${e.message}`);
}
// Log the mode source so a silent revert to 'survive' is visible. This is the value this
// process read from the fleet file at startup. If the broker later rewrites the file, the
// /mode endpoint's file_now field will differ from this.
console.error(`[keeper] ${agent} mode from file at startup: ${JSON.stringify(mode)} (entry.autopilot.mode=${JSON.stringify(entry.autopilot?.mode ?? 'MISSING')})`);

// A KEEPER MAY OUTLIVE ITS BROKER ON WINDOWS. Before constructing a Session or opening a
// game socket, prove that this exact child PID has been installed into both the broker's
// fleet claim and this account's endpoint-normalized claim. The parent passes tokens but
// not credentials in one base64url envelope, then writes our PID immediately after spawn.
// If the parent dies or loses either claim first, verification never succeeds and this
// process exits without logging in.
async function requireKeeperOwnership() {
  const encoded = process.env.M59_KEEPER_OWNERSHIP;
  let permit;
  try {
    permit = JSON.parse(Buffer.from(String(encoded ?? ''), 'base64url').toString('utf8'));
  } catch {
    throw new Error('ownership permit is missing or malformed');
  }
  if (permit?.version !== 1 || permit?.agent !== agent || !permit?.fleet || !permit?.account)
    throw new Error('ownership permit does not name this keeper');
  const expectedAccount = planAccountLeases([{ agent, credentials: {
    account, character, host: credHost, port: credPort,
  } }])[0];
  if (resolve(permit.fleet.path) !== resolve(resolvedFleet.lockFile))
    throw new Error('ownership permit names a different fleet roster lock');
  if (resolve(permit.account.path) !== resolve(expectedAccount.path) ||
      permit.account.subject !== expectedAccount.subject)
    throw new Error('ownership permit does not match the roster credentials read by this keeper');
  const checks = [permit.fleet, permit.account];
  for (let attempt = 0; attempt < 50; attempt++) {
    const held = checks.every(claim => verifyFleetLockGuard(claim.path, {
      pid: claim.pid,
      token: claim.token,
      kind: claim.kind,
      subject: claim === permit.account ? expectedAccount.subject : null,
      guardPid: process.pid,
    }).ok);
    if (held) return;
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  throw new Error('broker did not install both ownership guards before login');
}

if (SPECTATE) console.error(`[keeper] ${agent} SPECTATE: attached to player ${SPECTATE.player} via proxy port ` +
                            `${SPECTATE.attach_port}; no ownership permit (this process never logs in)`);
else try { await requireKeeperOwnership(); }
catch (error) {
  console.error(`[keeper] ${agent} refused before Session/login: ${error.message}`);
  process.exit(3);
}

// ---------------------------------------------------------------- session

const session = new Session(agent, {
  communicationStateFile: fleetPath,
  neverAttackOrdered: () => policy.neverAttack === true,
});
// The exits an RTS client draws and names in its order: see m59-exit-rows.mjs.
const exitRows = new ExitRows(() => session.live ? session.world : null);
session.publishedExits = () => exitRows.current()?.rows ?? null;
const attachmentView = () => keeperAttachment ? { agent,
  client_pid: keeperAttachment.client_pid, attach_port: keeperAttachment.port,
  gate_control: keeperAttachment.gate_control, player: session.client?.selfId ?? keeperAttachment.player,
  ...(keeperAttachment.watch === true ? { watch: true } : {}),
  // Not used here. A broker that starts afresh learns from it whether this person's speech is an order.
  ...(typeof keeperAttachment.operator_speech === 'boolean' ? { operator_speech: keeperAttachment.operator_speech } : {}) } : null;
// `save game` renumbers the player object. Every subsequent attach must use the last
// player ID actually observed on this shared connection, not the original launch ID.
const refreshAttachment = () => {
  if (!keeperAttachment) return;
  if (session.client?.selfId) keeperAttachment.player = session.client.selfId;
  process.env.M59_KEEPER_ATTACH = JSON.stringify(keeperAttachment);
};
session.replayCaptureEnabled = process.env.M59_REPLAY_CAPTURE !== '0';
session.pacer; // exists from constructor

let autopilot = null;
// What a FleetScript run leaves here ends with it, also when its process was killed (m59-errand-end.mjs).
const errands = new ErrandWatch({ session: () => session, keeper: () => autopilot, log: line => { stateCache.invalidate(); console.error(`[keeper] ${agent} ${line}`); } });
setInterval(() => { errands.tick().catch(e => console.error(`[keeper] ${agent} errand watch: ${e.message}`)); }, 1000).unref();
session.combat.keeper = () => autopilot;
session.combat.character = () => character;
session.combat.watchEligibility = () => !!autopilot && joinWanted && !errandHold && !autopilot.inert &&
  (autopilot.mode === 'farm' && autopilot.running ||
   autopilot.mode === 'tick' && autopilot.policy?.hunt && autopilot._tickLoop?.timer && !autopilot._tickLoop._frozen);
const watchStore = combatWatchStore({
  directory: process.env.M59_COMBAT_WATCH_DIR || resolve('substrate', 'combat-watches'),
  fleetPath, host: credHost, port: credPort, agent, character,
});
session.combat.saveWatch = watch => watchStore.write(watch);
try { session.combat.restoreWatch(watchStore.read()); }
catch (error) {
  session.combat.watchLoadError = error.message;
  console.error('[keeper] combat watch was not restored: ' + error.message);
}
let defaultPolicy = null;
// The deterministic responder, held so `/state` can report whether this character can
// actually hear -- see the attach in join(). Keeper stderr is discarded by the spawner
// (`stdio: 'ignore'`), so a log line is not evidence of anything and the state is.
let chatter = null;
let inGame = false;
let startedAt = Date.now();
// Every successful login starts a new connection epoch. The broker uses this to discard
// `connected:false` evidence gathered against the previous socket instead of immediately
// declaring a freshly rejoined character phantom.
let connectionRevision = 0;
let initialJoinRetryTimer = null;
// DORMANT: THIS KEEPER WANTS TO BE OFFLINE (tools/m59-dormancy.mjs). `joinWanted` was always the
// switch, but it had no reason, no end and no wake rule, and nothing outside this process could
// see it -- so the broker's rejoin sweep read every deliberate absence as a drop and undid it. A
// record says why (a person is playing, an operator asked, or the keeper is evading), what ends
// it, and -- once the character has actually left an unsafe room -- when the SERVER will start
// punishing the abandoned body. A broker can hand one over at spawn (M59_KEEPER_DORMANT), so a
// replacement keeper never logs in at all until it is told it may.
let dormancy = decodeDormancy(process.env[DORMANCY_ENV]);
let lastPenalty = null;                // the latest unsafe logoff's window, for the server's 120 s rule
let joinWanted = !dormancy;
let joinGeneration = 0;
let keeperJoinInFlight = null;
session.combat.pvpEligibility = () => joinWanted && !WATCHING;

// THE WAR RESTART HANDOFF. A restart used to be a LOGOFF: the old keeper stopped, the character
// left the world, and the broker's sweep logged it back in later -- one at a time over a minute
// or two, mid-fight, with a node window flashing for each (operator, 2026-09-30: "allowing our
// enemies to kill everyone one at a time as they log back in"). A handoff never leaves the world:
// this keeper is told first, keeps playing and fighting exactly as before, but will NOT reconnect
// by any path; the broker then starts the replacement, whose login makes the server drop this
// connection ("new connection overrides old one"), and the drop is this keeper's cue to save and
// exit. If no replacement arrives before the deadline the handoff lapses and nothing changed.
let attrHealTimer = null, attrHealAskedAt = 0;
const attrHealReported = new WeakSet(), attrHealGuardLogged = new WeakSet();   // per client (per login); tools/m59-attr-heal.mjs
const COMBAT_READY_GRACE_MS = 20_000;   // see the heal tick: a login buffer, never a state to stay in
let handoff = null;                              // { since, deadline } while being replaced
const handoffActive = () => !!handoff && Date.now() < handoff.deadline;
session.cooperativeLoginAllowed = () => joinWanted && !dormancy && !handoffActive() && !autopilot?.stopping;
// Session.rejoin is the autopilot's own reconnect (Autopilot.reconnect), and it goes around
// join() and joinWanted entirely. Refuse it during a handoff or it logs the old keeper back in
// and kicks the replacement straight back out.
{
  const rejoinOriginal = typeof session.rejoin === 'function' ? session.rejoin.bind(session) : null;
  if (rejoinOriginal) session.rejoin = async (...args) => {
    if (handoffActive()) throw new Error('keeper is handing off to its replacement; not reconnecting');
    if (dormancy) throw new Error(`keeper is dormant (${dormancy.reason}); not reconnecting`);
    refreshAttachment();
    return rejoinOriginal(...args);
  };
}
setInterval(() => {
  if (!handoff) return;
  if (!handoffActive()) {
    log(`[keeper] ${agent} handoff lapsed: no replacement took the connection; carrying on`);
    handoff = null; consumeCarry(CARRY_FILE); return;
  }
  // The replacement's login dropped us. Save and go -- never reconnect.
  if (inGame && !session.live) {
    log(`[keeper] ${agent} handed off: the replacement holds the connection; exiting`);
    handoff = null;
    try { autopilot?.stop('handed off to a replacement keeper'); } catch {}
    try { saveFinalState(); } catch {}
    setImmediate(async () => { try { await session.playerEvidence?.close?.(); } finally { process.exit(0); } });
  }
}, 250).unref?.();

// THE WAR RESPONSE (tools/m59-war.mjs). On for every fleet character this process holds; off for
// a menagerie host, which is ours for "do not shoot" and never a combatant. The kill switches are
// `warResponse: false` in this character's roster policy and M59_WAR_RESPONSE=0 for the process.
// It needs no switch to stay quiet outside a war: it acts only on the server's own enemy mark,
// on a guild the war book lists, or on a fleetmate's alarm about a fight in this same map.
const isHostCharacter = !fleet?.[agent] && !!menagerieRoster[agent];
session.combat.fleetmate = name => party.isFleetmate(name);
session.combat.warEligibility = () => joinWanted && !isHostCharacter && !war.isNoncombatant(character) &&
  !WATCHING && process.env.M59_WAR_RESPONSE !== '0' && (autopilot?.policy ?? policy)?.warResponse !== false;
// AND EVERY CHARACTER, HOSTS INCLUDED, IS A SENTINEL: it reports a war enemy it sees to the whole
// fleet (a `sighted` alarm) and never fights because of it. A host is the point -- Loial stands
// Outside Castle Victoria, on Morpheus's road to the stairs. `warSentinel: false` or
// M59_WAR_SENTINEL=0 turn the reporting off.
// A PVP STRATEGY (m59-pvp-strategy.mjs): this machine's choice of answer to a player, per character,
// from gitignored files. No assignment file -- every fresh clone -- is no strategy, and CombatMode keeps
// the behaviour it always had. Re-read off the event path every 2s, so an assignment edit needs no restart.
session.combat.pvpStrategy = new PvpStrategyHost({ fleet: fleetName, agent, character, isHost: isHostCharacter,
  log: line => log(line) });
void session.combat.pvpStrategy.refresh();
setInterval(() => { void session.combat.pvpStrategy.refresh(); }, 2000).unref?.();
// THE JOINTS (tools/m59-joints.mjs): this machine's paks, per character, from gitignored files. No
// assignment file -- every fresh clone -- is no pak, and every joint answers default. Same 2 s refresh,
// so an assignment or a pak edit needs no restart. Every answer is recorded twice: a `joint_decision`
// line in this keeper's combat log, and a row in the PvP decisions stream the fight pages read.
session.joints = new JointHost({ fleet: fleetName, agent, character, isHost: isHostCharacter, log: line => log(line),
  effects: {
    request: r => postRequest({ ...r, fleet: fleetName, room: session.world?.room?.num ?? null }),
    note: text => { try { autopilot?.note?.(text); } catch {} },
    record: row => {
      const room = session.world?.room?.num ?? null;
      let loc = null; try { loc = jointLocStamp(room, session.client?.self ?? null); } catch {}
      session.recorder?.line?.('combat', { event: 'joint_decision', ...row });
      appendDecision({ ...row, room, loc, fight: session.combat?.active?.pvp?.decision_id ?? null });
    },
  } });
void session.joints.refresh();
setInterval(() => { void session.joints.refresh(); }, 2000).unref?.();
// THE PVP REAGENT RESERVE (m59-reagent-reserve.mjs): who this is, so client.cast can read this fleet's reserve file.
session.reserveWho = { fleet: fleetName, agent, character };
session.combat.sentinelEligibility = () => joinWanted &&
  !WATCHING && process.env.M59_WAR_SENTINEL !== '0' && (autopilot?.policy ?? policy)?.warSentinel !== false;
// WARBAND COMBAT (CombatMode.warbandTick): on while a swarm holds this character -- the terminal's S
// key claims movement+work as `swarm/<leader>@terminal`. Never a host or a war noncombatant.
session.combat.agentId = agent;
session.combat.warbandEligibility = () => joinWanted && !isHostCharacter && !war.isNoncombatant(character) &&
  /^swarm\//.test(String(autopilot?.heldStatus?.()?.by ?? ''));
// THE SWARM LEASH (m59-war.mjs): the operator's character -- the swarm leader named in the claim,
// swarm/<agent>@terminal -- is whose 'go', 'hold' and death the leash listens for.
session.combat.leaderCharacter = () => {
  const m = /^swarm\/([^@]+)@/.exec(String(autopilot?.heldStatus?.()?.by ?? ''));
  return m ? fleet?.[m[1]]?.credentials?.character ?? menagerieRoster?.[m[1]]?.credentials?.character ?? null : null;
};
setInterval(() => { session.combat.warbandTick?.().catch?.(() => {}); }, 250).unref?.();
// PVP STRATEGY SORTIES (CombatMode.sortieTick): end a posted sortie when its map goes quiet or the body leaves it.
setInterval(() => { try { session.combat.sortieTick?.(); } catch { /* the next tick retries */ } }, 250).unref?.();
// SWARM FOLLOW (m59-swarm-follow.mjs): the driver's state, read at most once a second, and this
// keeper's SIGHTING written once a second while a swarm is on -- the room it is in, whether it sees
// the leader, its maximum health. Only a keeper that sees the leader knows his room NUMBER, and
// sightings are how the driver admits whoever walks into his room. Nothing is written when no
// swarm is running, and a host or a noncombatant says so, so the driver can refuse it by name.
const swarmCharOf = a => fleet?.[a]?.credentials?.character ?? menagerieRoster?.[a]?.credentials?.character ?? null;
let swarmCache = { at: 0, state: null };
const swarmState = () => {
  const now = Date.now();
  if (now - swarmCache.at > 1000) swarmCache = { at: now, state: swarmFollow.readState(resolvedFleetName()) };
  return swarmCache.state;
};
session.combat.swarmContext = () => {
  const st = swarmState();
  const m = swarmFollow.membership(st, agent);
  if (!m.on) return null;
  return { ...m, me: agent, leaderCharacter: swarmCharOf(st.leader), leaderRoom: st.leader_room ?? null,
           members: new Map(Object.keys(st.members ?? {}).map(a => [a, st.members[a]?.character ?? swarmCharOf(a)])) };
};
setInterval(() => {
  try {
    const st = swarmState();
    if (!st || st.ended_at || !inGame) return;
    const c = session.client, room = session.world?.room?.num;
    if (!c?.self || !(room > 0)) return;
    const wanted = String(swarmCharOf(st.leader) ?? '').toLowerCase();
    let leaderSquare = null;
    for (const o of c.room?.objects?.values?.() ?? []) {
      if (!(o.flags & OF.PLAYER) || o.id === c.selfId) continue;
      if (wanted && String(c.rsc?.get?.(o.nameRsc) ?? o.name ?? '').toLowerCase() === wanted) leaderSquare = { row: o.row, col: o.col };
    }
    swarmFollow.writeSighting(resolvedFleetName(), agent, {
      // The leader's own keeper (a bot leader, or the lab) IS the leader's room; a human-piloted
      // leader has no keeper, and his room comes only from the followers who can see him.
      agent, character, at: Date.now(), room, sees_leader: !!leaderSquare || agent === st.leader,
      leader_square: leaderSquare ?? (agent === st.leader ? { row: c.self.row, col: c.self.col } : null),
      max_health: c.vitals?.()?.health?.max ?? null, host: isHostCharacter,
      noncombatant: !!war.isNoncombatant(character), piloted: false,
      following: session.combat.swarmFollow ?? null,
    });
  } catch { /* a sighting is evidence for the driver; failing to write one never costs the body */ }
}, 1000).unref?.();
// The zone alarm: one line in a shared file, watched rather than polled by a keeper pass, so a
// fleetmate's fight reaches this character in milliseconds instead of on its next decision.
try { war.watchAlarms(a => session.combat.onWarAlarm(a)); }
catch (e) { console.error(`[keeper] ${agent} war alarm watch unavailable: ${e.message}`); }

// SIGHTINGS (tools/m59-sightings.mjs): every non-fleet player login and logoff the server
// advertises, written ONCE per fleet however many keepers hear it, plus a plain-text enemy alert.
// Beside the fleet ledger (same `ledgerDirFor`), never in it: that file is keyed by OUR characters.
// Fleet-mates and hosts are excluded through the roster source installed above -- the keeper's
// own, per the 2026-08-27 correction. Off with M59_SIGHTINGS=0. A host is a sentinel too: it hears
// the same broadcast and costs nothing.
if (process.env.M59_SIGHTINGS !== '0') {
  try {
    session.sightings = createSightingsObserver({
      dir: ledgerDirFor(resolvedFleetName()), agent, character,
      isFleetmate: name => party.isFleetmate(name),
      classify: makeClassifier({ hostileBasis, membership: war.membership, playerClassName }),
      // A read, through the pacer like `who`: after a save renumbers ids, and after a watch gap.
      refresh: () => session.pacer?.submit?.('read', () => session.client?.players?.())?.catch?.(() => {}),
      log: m => console.error(`[keeper] ${agent} ${m}`),
    });
    setInterval(() => session.sightings?.tick(session.client, { watching: inGame && !!session.live }),
      SIGHTINGS_TICK_MS).unref?.();
  } catch (e) { console.error(`[keeper] ${agent} sightings unavailable: ${e.message}`); }
}

// ASK THE COURT (tools/m59-faction-ask.mjs): the observing half on every keeper -- an answering NPC's reply is paired
// with the word one of ours said, or recorded once as overheard -- and the asking half (SocialPart.factionAsk, the
// keeper's pass preamble) only when this keeper drives its own body: never for a watcher (a person plays it), never for
// a menagerie host, never with M59_FACTION_ASK=0. Fleet-wide policy: substrate/faction-ask-<fleet>.json.
try {
  const statuses = new FactionStatusCache({ dir: FACTION_STATUS_DIR });
  session.factionAsker = new FactionAsker({
    agent, fleet: resolvedFleetName(), dir: ledgerDirFor(resolvedFleetName()),
    canAsk: !WATCHING && !isHostCharacter && process.env.M59_FACTION_ASK !== '0',
    context: () => {
      const c = session.client;
      return { server: c?.host ? `${c.host}:${c.port}` : null, character: c?.me?.name ?? character,
               room: session.world?.room?.num ?? null, selfId: c?.selfId ?? null };
    },
    memberOf: name => statuses.read(name)?.faction ?? null,
    log: m => console.error(`[keeper] ${agent} ${m}`),
    report: m => console.error(`[keeper] ${agent} ${m}`),
  });
  // Deadlines resolve even while the autopilot is inert or busy: an unanswered word is written down as no_answer.
  setInterval(() => { try { session.factionAsker?.tick(); } catch {} }, 1000).unref?.();
} catch (e) { console.error(`[keeper] ${agent} faction asker unavailable: ${e.message}`); }

// THE WORLD BOOK (tools/m59-worldbook.mjs): the NPCs in the room this keeper stands in, and any
// buy list it opens, written to one file per fleet so every script and the broker's `world` tool
// can ask "where was Maleval last seen" or "what was Izzio selling". The keeper already holds the
// whole room; this is the half of it the sightings ledger does not keep. Writes are rate-limited
// in the observer (on change, or once a minute while a sighting holds). Off with M59_WORLDBOOK=0.
if (process.env.M59_WORLDBOOK !== '0') {
  try {
    const book = createWorldObserver({ dir: ledgerDirFor(resolvedFleetName()), agent,
      log: m => console.error(`[keeper] ${agent} ${m}`) });
    session.worldbook = book;
    setInterval(() => {
      try {
        const c = session.client, room = session.world?.room;
        if (!inGame || !c?.self || !(room?.num > 0)) return;
        const name = o => c.rsc?.get?.(o.nameRsc) ?? o.name ?? null;
        const objects = [];
        for (const o of c.room?.objects?.values?.() ?? [])
          if (o.id !== c.selfId) objects.push({ name: name(o), flags: o.flags, row: o.row, col: o.col });
        const bl = c.buyList;
        book.tick({ room: room.num, room_name: room.name ?? null, objects,
          buyList: bl?.seller ? { raw: bl, seller: name(bl.seller),
            items: (bl.items ?? []).map(i => ({ name: name(i), cost: i.cost, amount: i.amount || undefined })) } : null });
      } catch { /* the book is evidence for scripts; failing to write it never costs the body */ }
    }, 5000).unref?.();
  } catch (e) { console.error(`[keeper] ${agent} world book unavailable: ${e.message}`); }
}

function cancelInitialJoinRetry() {
  if (initialJoinRetryTimer !== null) clearTimeout(initialJoinRetryTimer);
  initialJoinRetryTimer = null;
}

function scheduleInitialJoinRetry() {
  if (!joinWanted) return false;
  if (initialJoinRetryTimer !== null) return false;
  let handle = null;
  const retry = async () => {
    if (initialJoinRetryTimer !== handle) return;
    initialJoinRetryTimer = null;
    if (!joinWanted) return;
    if (inGame && session.live) return;
    try { await join(); }
    catch { if (joinWanted) scheduleInitialJoinRetry(); }
  };
  handle = setTimeout(retry, 30_000);
  initialJoinRetryTimer = handle;
  handle.unref?.();
  return true;
}

function changeJoinIntent(wanted) {
  joinWanted = wanted;
  if (!wanted && session.combat.active?.pvp) session.combat.stop('operator suspended connection');
  joinGeneration++;
  cancelInitialJoinRetry();
  return joinGeneration;
}

function assertJoinIntent(generation) {
  if (joinWanted && generation === joinGeneration) return;
  if (session.client) { try { session.client.close(); } catch {} }
  inGame = false;
  throw new Error('keeper join was superseded by a newer leave/rejoin intent');
}

// GO DORMANT: leave the world if we are in it, and stay out until the record says otherwise. A
// logoff from inside the world is RECORDED -- room, time, and the server's penalty window -- because
// that window is the deadline every later decision about this character has to respect.
async function goDormant(rec) {
  const wasIn = !!(inGame && session.live);
  const room = session.world?.room?.num ?? null;
  const lastLoginAt = session.loggedInAt ?? null;
  changeJoinIntent(false);
  if (autopilot) autopilot.stop(`dormant: ${rec.reason}`);
  if (session.client) { try { session.client.close(); } catch {} }
  await keeperJoinInFlight?.promise?.catch(() => null);
  if (session.client) { try { session.client.close(); } catch {} }
  inGame = false;
  dormancy = wasIn ? withLogoff(rec, { at: Date.now(), room, lastLoginAt, prior: lastPenalty }) : rec;
  if (dormancy.penalty) lastPenalty = dormancy.penalty;
  log(`[keeper] ${agent} DORMANT (${dormancy.reason}, wakes ${dormancy.wake}` +
      (dormancy.until ? ` at ${new Date(dormancy.until).toISOString()}` : '') + `) by ${dormancy.by}` +
      (wasIn ? `; left room ${room ?? '?'}` + (dormancy.penalty
        ? `, penalty window ${new Date(dormancy.penalty.earliest).toISOString()}..${new Date(dormancy.penalty.latest).toISOString()}`
        : ', a safe-logoff room') : '; was not in the world'));
  return dormancy;
}

// WAKE: the one way back from dormancy. Clears the record FIRST, so the join it starts is allowed.
async function wakeFromDormancy(why, by = 'unattributed') {
  const was = dormancy;
  if (!was) return { woke: false, why: 'not dormant' };
  dormancy = null;
  changeJoinIntent(true);
  log(`[keeper] ${agent} waking from ${was.reason} dormancy: ${why} (by ${by})`);
  try { await join(); }
  catch (e) { scheduleInitialJoinRetry(); throw e; }
  return { woke: true, was: was.reason, why };
}

// THE KEEPER'S OWN CLOCK. A deadline and the penalty guard are decided HERE as well as by the
// broker, so a broker that is down or restarting cannot leave an abandoned body to the server's
// strike. A pilot wait is not: only the broker knows whether a person is at the controls, so it
// is passed as held and never ends on this clock.
setInterval(() => {
  if (!dormancy) return;
  const v = dormancyVerdict(dormancy, { pilotHeld: dormancy.wake === 'pilot_released' });
  if (v.wake) wakeFromDormancy(v.why, 'keeper clock').catch(e => log(`[keeper] ${agent} wake failed: ${e.message}`));
}, 1000).unref?.();

// ------------------------------------------------------- the errand hold
//
// AN ERRAND'S HOLD ON A CHARACTER, WHICH THE BROKER USED TO TAKE BY REACHING INTO A
// KEEPER OBJECT IT NO LONGER HAS.
//
// `supplyBetween` in m59-broker.mjs held both ends of a trade still with
// `autopilotIfAny(name).stop(...)` and put them back with `.start()`. That was right when
// the keeper ran inside the broker. It is now a no-op: `resumeFleet` calls
// `dropAutopilot` for every keeper-backed character, so `autopilotIfAny` answers
// undefined and the hold silently did nothing — both keepers kept driving straight
// through the four-step trade handshake, which is the failure the hold was written to
// prevent (see the note on `holdStill` over there: a receiver's keeper cancelling an
// offer leaves the goods in a dead trade window, and the next three deliveries then
// report "carrying nothing matching food").
//
// So the hold lives here now, with the body. Two drivers, two ways to stop one:
//
//   goap/bt  `goInert` — the documented state for an ERRAND (m59-autopilot.mjs:376 names
//            a supply exchange as its example). The keeper keeps LOOKING; it stops
//            moving, swinging, speaking and trading.
//   tick     `loop._frozen` — the tick driver's own hold, already used by the cast
//            override for the same reason: a decide at 10Hz sends move packets that
//            interrupt whatever else is being attempted. `autopilot.stop()` is NOT usable
//            here — in tick mode `start` is `() => {}`, so a stopped tick loop can never
//            be restarted and the hold would be permanent.
//
// ONE HOLD AT A TIME, AND IT IS NAMED. A second caller is refused rather than layered,
// because the failure that matters is two errands each reviving the other's hold. The
// token is what a release must present, and a release with the wrong token is refused.
//
// AND IT HAS A DEADLINE. `goInert` carries its own (INERT_MAX_MS) and `_frozen` carries
// none at all, so a broker that died mid-exchange would freeze a tick-driven character
// for the rest of the session. The timer below is that floor, for both kinds.
let errandHold = null;      // { token, why, at, maxMs, kind, timer }
let errandHoldSeq = 0;

function holdReport() {
  if (!errandHold) return null;
  return { token: errandHold.token, why: errandHold.why, kind: errandHold.kind,
           since: errandHold.at, seconds: Math.round((Date.now() - errandHold.at) / 1000),
           max_ms: errandHold.maxMs };
}

// AND A HOLD HAS TO BE RE-ASSERTABLE BY WHOEVER TOOK IT.
//
// The deadline below exists so a caller that dies cannot silence a character for ever, and
// it does not know how long the caller's errand is. The broker's travel tool has the same
// note and learned it the hard way: "a stale supply hold lapsed mid-walk, the keeper woke
// up, and the character was being driven by the keeper and by travel at the same time — the
// exact contention this is for". A supply exchange walks one character to the other and
// then trades, and the walk can outlast the hold the walk itself took.
//
// So presenting the token in force RENEWS it rather than being refused. Presenting no token,
// or the wrong one, is still refused: this must not become a way to take somebody else's.
function renewHold(maxMs) {
  clearTimeout(errandHold.timer);
  errandHold.maxMs = maxMs;
  errandHold.renewedAt = Date.now();
  // The keeper's own inert deadline is a separate clock and would otherwise wake it on the
  // original one. `goInert` returns early when already inert, so this moves it in place.
  if (errandHold.kind === 'inert' && autopilot?.inert) {
    autopilot.inert.at = Date.now();
    autopilot.inert.maxMs = maxMs;
  }
  const token = errandHold.token;
  errandHold.timer = setTimeout(() => {
    if (errandHold?.token !== token) return;
    console.error(`[keeper] ${agent} errand hold expired after ${Math.round(maxMs / 1000)}s — releasing`);
    releaseKeeper('hold deadline — whoever took it never gave it back', token);
  }, maxMs);
  errandHold.timer.unref?.();
  return { held: true, ours: true, renewed: true, hold: holdReport() };
}

function holdKeeper(why, maxMs, token = null) {
  if (session.combat?.active) return { held: false, reason: 'combat override owns the body' };
  if (errandHold) {
    if (token && token === errandHold.token) return renewHold(maxMs);
    return { held: false, ours: false, reason: `already held: ${errandHold.why}`, hold: holdReport() };
  }
  if (!autopilot)
    return { held: false, reason: 'nothing is driving this character, so there is nothing to hold' };
  const tick = !!autopilot._tickLoop;
  if (tick) {
    const loop = autopilot._tickLoop;
    // Somebody else's freeze — the cast override holds it the same way. Leave it: taking
    // it would mean releasing it, and releasing a cast's freeze breaks the cast.
    if (loop._frozen)
      return { held: false, reason: 'the tick loop is already frozen by something else' };
    loop._frozen = true;
  } else {
    if (autopilot.inert)
      return { held: false, reason: `already held: ${autopilot.inert.why ?? 'no reason given'}` };
    autopilot.goInert?.(why, { maxMs });
  }
  errandHold = { token: `hold-${agent}-${++errandHoldSeq}`, why, at: Date.now(), maxMs,
                 kind: tick ? 'tick' : 'inert' };
  const holdToken = errandHold.token;
  errandHold.timer = setTimeout(() => {
    if (errandHold?.token !== holdToken) return;
    console.error(`[keeper] ${agent} errand hold expired after ${Math.round(maxMs / 1000)}s — releasing`);
    releaseKeeper('hold deadline — whoever took it never gave it back', holdToken);
  }, maxMs);
  errandHold.timer.unref?.();
  console.error(`[keeper] ${agent} held (${errandHold.kind}) — ${why}`);
  return { held: true, ours: true, hold: holdReport() };
}

function releaseKeeper(why, token) {
  if (!errandHold) return { released: false, reason: 'nothing was holding this character' };
  if (token && token !== errandHold.token)
    return { released: false, reason: 'that is not the hold in force', hold: holdReport() };
  const h = errandHold;
  errandHold = null;
  clearTimeout(h.timer);
  try {
    if (h.kind === 'tick') { if (autopilot?._tickLoop) autopilot._tickLoop._frozen = false; }
    else autopilot?.revive?.(why);
  } catch (e) {
    console.error(`[keeper] ${agent} release failed: ${e.message}`);
    return { released: false, reason: e.message };
  }
  console.error(`[keeper] ${agent} released after ${Math.round((Date.now() - h.at) / 1000)}s — ${why}`);
  return { released: true, held_ms: Date.now() - h.at, was: h.why };
}

// ---------------------------------------------------------------- join

async function joinGenerationOnce(generation) {
  try {
    refreshAttachment();
    await session.join({
      account, password, character,
      host: credHost, port: credPort,
    });
    assertJoinIntent(generation);
    if (keeperAttachment) {
      const c = session.client;
      // AN ATTACHED CLIENT DOES NOT KNOW ITS OWN NAME AT FIRST. A player's name is a DYNAMIC
      // resource, pushed once at the person's login, long before we attached; until the who-list
      // (BP_PLAYERS, asked for by connectAttached) arrives the lookup answers `<dynamic N>`, and
      // comparing that refused every watcher on prod (Loial, 2026-11-16). Wait for a real name.
      const nameOf = () => {
        const n = c?.rsc?.get?.(c?.self?.nameRsc) ?? c?.self?.name ?? c?.me?.name;
        return typeof n === 'string' && !/^<(dynamic|rsc)\b/.test(n) ? n : null;
      };
      for (let waited = 0; !nameOf() && waited < 10_000; waited += 250) {
        if (waited % 2000 === 0) try { c?.players?.(); } catch { /* asked again below */ }
        await new Promise(r => setTimeout(r, 250));
      }
      const observed = nameOf();
      if (String(observed ?? '').normalize('NFKC').trim().toLowerCase() !==
          String(character ?? '').normalize('NFKC').trim().toLowerCase()) {
        try { c?.sock?.destroy(); } catch {}
        throw Error('attached proxy player does not match the roster character');
      }
      c.me = { ...(c.me ?? {}), id: c.selfId, name: observed };
      refreshAttachment();
    }
    inGame = true;
    everJoined = true;
    connectionRevision++;
    cancelInitialJoinRetry();
    console.error(`[keeper] ${agent} joined as ${session.client?.me?.name ?? character}`);

    // ASK FOR THE ATTRIBUTES ONCE, HERE, BECAUSE NOTHING ELSE EVER WILL.
    //
    // Group 2 — might, intellect, stamina, agility, mysticism, aim, karma — is sent only
    // in reply to a request naming that group (user.kod:2679-2692), and the keeper's
    // routine loop asks for group 1 only. So on a fleet driven by keeper processes these
    // six numbers were never fetched by anybody, and every consumer downstream read them
    // as unknown: PlayerCanLearn ran with intellect 0 and inflated the learning threshold
    // for all 21 characters, and the shadow clone copied characters with no attributes.
    //
    // Once is enough and once is correct: attributes are fixed at CREATION
    // (player.kod:796-801) and never move, so this is not a poll — it is the one read that
    // was missing. Fire-and-forget after a short delay so it cannot slow a join; the
    // `refresh` action re-asks on demand for anything that wants to be sure.
    setTimeout(() => {
      session.pacer?.submit('read', () => session.client?.stats?.(2))
        ?.catch(() => { /* a keeper that cannot read its own stats still plays fine */ });
    }, 1500);
    // AND IF THE BLOCK IS MISSING, ASK AGAIN (tools/m59-attr-heal.mjs). Every drop measured on
    // -20 followed a fresh in-process LOGIN whose own group-2 read never landed, so this is fast
    // right after a login and slow after; the first report per drop names any dropped stat message.
    attrHealTimer ??= setInterval(() => {
      const cl = session.client, now = Date.now();
      const since = cl?.loginStartedAt ?? session.loggedInAt ?? null;
      const overdue = combatReadyOverdue(cl, { now, since, graceMs: COMBAT_READY_GRACE_MS });
      const iso = new Date(now).toISOString();
      if (!inGame || !session.live || handoffActive()) {
        // A GUARD THAT HIDES A DEAF CLIENT SAYS SO. On 2026-10-03 t9 sat combat_ready:false after an
        // in-process relog and the backstop below never fired; nothing said whether this guard was
        // why. Once per client, past the grace.
        if (overdue && !attrHealGuardLogged.has(cl)) {
          attrHealGuardLogged.add(cl);
          console.error(`[keeper] ${agent} ${iso} combat not ready ${Math.round((now - since) / 1000)}s after login, ` +
            `but the heal is held: inGame=${inGame} live=${!!session.live} handoff=${handoffActive()} ` +
            `phase=${cl.loginPhase ?? '?'} | trace ${JSON.stringify(statTraceOf(cl))}`);
        }
        return;
      }
      // COMBAT READINESS IS A LOGIN BUFFER, NEVER A STATE TO STAY IN. While `combatReady` is false
      // CombatMode.event ignores everything -- war response, PvP survival, warband. A login that
      // never finished its reads left it false (t17, t4 on 2026-10-02). Past COMBAT_READY_GRACE_MS
      // after the login, a keeper that is in the world declares itself ready, once, and says so.
      if (overdue) {
        cl.combatReady = true;
        console.error(`[keeper] ${agent} ${iso} combat was not ready ${Math.round((now - since) / 1000)}s ` +
          `after login (phase ${cl.loginPhase ?? '?'}); declared ready | trace ${JSON.stringify(statTraceOf(cl))}`);
      }
      // A LOGIN STILL IN PROGRESS IS NOT A DROP. The client is installed -- `live` -- before its
      // login reads run, and this tick could judge it then -- the suspected reading of the 2026-10-03
      // reports on t9 (nothing asked, nothing failed, combat not ready). Inside the grace, a client
      // whose login has not reached 'ready' is left alone; `phase` in the report says which it was.
      if (loginSettling(cl, { now, since, graceMs: COMBAT_READY_GRACE_MS })) return;
      const bad = attributesIncomplete(cl?.statsById);
      if (!bad) return;
      if (!attrHealDue({ now, loggedInAt: since, lastAskAt: attrHealAskedAt })) return;
      // ONCE PER CLIENT (per login), not once per drop: a second relog inside one drop was invisible.
      if (!attrHealReported.has(cl)) {
        attrHealReported.add(cl);
        console.error(`[keeper] ${agent} ${iso} attribute block incomplete (${bad.why}); re-asking group 2 | ` +
          `${JSON.stringify(bad.snapshot)} | joined ${since ? new Date(since).toISOString() : '?'}` +
          ` phase ${cl?.loginPhase ?? '?'}` +
          (session.lastRejoin ? ` | last rejoin ${new Date(session.lastRejoin.at).toISOString()} (${session.lastRejoin.why})` : '') +
          ` | dropped ${JSON.stringify(droppedStatMessages(cl))}` +
          ` | trace ${JSON.stringify(statTraceOf(cl))}`);
      }
      attrHealAskedAt = now;
      session.pacer?.submit('read', () => session.client?.stats?.(2))?.catch(() => {});
    }, ATTR_HEAL_TICK_MS);
    attrHealTimer.unref?.();

    // THE DOORS THAT ARE FLOORS — move the bake to the state the SERVER says it is in.
    //
    // A Meridian 59 door is usually a sector that lifts past the 384-unit step limit, and
    // the .roo ships whichever state the room was authored in. So the bake held the Duke's
    // feast door shut for ever: four journeys walked eleven hops to Blackstone Keep, could
    // not take the last step, and the doctrine reported the hall LOCKED for a day while it
    // stood open. `applyDoorState` swaps in the mask baked for the live state and moves the
    // sector heights under it, so the router and the mover change their minds together —
    // the mask alone moves only the router, and that is a plan the mover then refuses.
    //
    // ARRIVAL IS COVERED, not just changes we happen to witness. room.kod's SetSector keeps
    // every change in `plSector_changes` and `SendSectorChanges` replays the lot at speed 0
    // to a user "when gets into new room" — so a character walking into a room whose door
    // opened yesterday is told about it, and this fires on that just as it does on a door
    // moving in front of us.
    // Session owns the observer so recovery reconnects attach it to the new client too.

    // LISTEN. THIS IS WHERE THE SOCKET IS, AND FOR A YEAR IT WAS NOWHERE.
    //
    // `m59-broker.mjs` attaches a Chatter on join and its comment explains why: "the
    // conversational machinery was all present and none of it was switched on... `fleet`
    // dutifully reported `listening: false` for all twenty-five and it read as a field
    // rather than a fault." That fix is real and it is on the IN-PROCESS path -- the
    // fallback. Every keeper-backed character, which is every character in both live
    // fleets, goes down the other branch and was never given one.
    //
    // So the whole deterministic responder has been dead since the fleet moved to keeper
    // processes: the same symptom, `listening: false` twenty-one times, in a different
    // place. It has to be here because the keeper owns the socket and therefore `onSaid`;
    // the broker holds a KeeperProxy whose client is a picture, not a wire.
    //
    // The hooks are the ones this process can answer honestly. The keeper knows its own
    // autopilot and its own roster, so peers, status, the debug report and the freeze are
    // all local facts. It does NOT know which client a human is sitting at -- that is the
    // broker's `pilotedSpeaker`, bound to a live local pid -- so `isOperator` and
    // `operatorInstruction` are simply not offered, and the chatter treats their absence
    // as "this is a stranger", which is the safe reading.
    // OPT IN, PER FLEET. See DEFAULT_CHATTER_POLICY.listen: attaching for everybody would
    // put prod into conversation with real players as a side effect of fixing a bug.
    const wantChat = fleetChatter(fleetName);
    if (!wantChat.listen) {
      console.error(`[keeper] ${agent} stays silent — fleet "${fleetName}" has not asked to listen`);
    } else try {
      chatter = chatterFor(session, {
        policy: { ack: true, smallTalk: true, faceSpeaker: true, escalate: true, ...wantChat },
        hooks: {
          // Two auto-responders greeting each other do so for ever and the server does
          // not rate limit speech. The roster is the keeper's own -- see the 2026-08-27
          // correction about a keeper process calling its whole fleet strangers.
          // The id is an object in the room; `isFleetmate` wants a NAME, so it is resolved
          // through this keeper's own client. A speaker we cannot name is not a peer, which
          // errs toward answering a stranger rather than ignoring a fleetmate -- the wrong
          // way round would be two bots talking to each other for ever.
          isPeer: (id) => {
            try {
              const c = session.client;
              const o = c?.room?.objects?.get?.(id);
              const nm = o ? c.rsc?.get?.(o.nameRsc) : null;
              return nm ? party.isFleetmate(nm) : false;
            } catch { return false; }
          },
          autopilotStatus: () => { try { return autopilot?.status?.() ?? null; } catch { return null; } },
          debugReport: () => { try { return autopilot?.debug ? autopilot.debugLines() : null; }
                               catch { return null; } },
          keeperFrozen: () => !!(autopilot?.frozenUntil && Date.now() < autopilot.frozenUntil),

          // WHICH ROOMS COULD THAT BE. `resolveRoom` already answers a number, an exact
          // name, or a single partial, and THROWS with `err.ambiguous` listing the rest --
          // which is exactly the shape the rule wants, so the throw is turned back into
          // data rather than being treated as a failure.
          resolveRooms: (q) => {
            try {
              const map = loadMap();
              try {
                const num = resolveRoom(map, q);
                if (num == null) return { matches: [] };
                return { matches: [{ num, name: map.rooms[String(num)]?.name ?? String(num) }] };
              } catch (e) {
                if (Array.isArray(e.ambiguous)) return { matches: e.ambiguous };
                return { error: e.message };
              }
            } catch (e) { return { error: e.message }; }
          },

          // AND TAKE THEM THERE. The two refusals are the whole safety argument and both are
          // checked here, before anything is sent:
          //
          //   * LOOPBACK ONLY. The maintenance port is unauthenticated, and `m59-dm.mjs`
          //     refuses a non-loopback host for that reason. This checks the same fact about
          //     the game server this keeper is logged in to, so the capability cannot exist
          //     on prod even if a chatter file turned the policy on by mistake.
          //   * IT MOVES THE SPEAKER. Never this character, never a third party -- the name
          //     comes from the speech event, and the worst outcome of any confusion is that
          //     the operator is standing somewhere they did not expect.
          //
          // Fired and not awaited: the reply should arrive with the move, not after a
          // round-trip to the admin socket, and a failure is logged rather than spoken twice.
          teleportOperator: (num, who) => {
            if (!isLoopbackHost(credHost))
              return { queued: false, why: `${credHost} is not loopback` };
            if (!who) return { queued: false, why: 'I could not tell who asked' };
            relocate([who], num, {}, { env: process.env })
              .then(r => console.error(`[keeper] ${agent} sent ${who} to room ${num}: ` +
                                       `${r?.ok === false ? r.why : 'ok'}`))
              .catch(e => console.error(`[keeper] ${agent} could not send ${who} to ${num}: ${e.message}`));
            return { queued: true };
          },
        },
      });
      chatter.reattach();
      console.error(`[keeper] ${agent} is listening` +
        (wantChat.debugAnswers ? ' (debug answers on)' : ''));
    } catch (e) {
      console.error(`[keeper] ${agent} could not listen: ${e.message}`);
    }

    // Start the autopilot: GOAP (default) or tick driver
    // THE STEP MASKS GO ON WHATEVER MODE THIS KEEPER IS IN.
    //
    // They were attached inside the `tick` warm-up below, and these keepers run `idle`/goap.
    // So `geo.hasStepMask` was false for every live character, and `World.exits()` reads
    // exactly that flag: `moverBySquare = geo.hasStepMask ? flood(true) : coarseBySquare`.
    // With no mask the mover flood silently BECOMES the coarse flood, and the coarse grid
    // has no falls and no heights -- it is symmetric, so it happily walks back up a cliff.
    //
    // Measured in Ukgoth from the gutter at 61,27: the mover flood reaches 319 squares and
    // not the Castle Victoria door; the coarse flood reaches 4,673 and does. The router
    // therefore planned a single hop 599 -> 2 at a door on top of a cliff the character
    // cannot climb, which is how characters that miss the jump die down there rather than
    // taking the long way round through 589.
    //
    // `attachStepMasks` is cheap and idempotent -- it is the reverse-edge and geometry build
    // beside it that costs ~12s, and those stay where they were. The bake exists to be
    // planned on; a keeper that never attaches it is planning on the map the bake replaced.
    try { attachStepMasks(loadMap()); }
    catch (e) { console.error(`[keeper] ${agent} could not attach step masks: ${e.message}`); }

    // AND THE DOORS THIS MACHINE KNOWS ARE OPEN THAT THE SERVER WILL NOT MENTION.
    //
    // The wire only reports a door that MOVES, and duke2.kod moves the feast hall's floor
    // solely when an actor walks the door square — the server's real gate is
    // `RID_DUKE4 @IsLocked`. So a hall unlocked any other way is open, walkable, and
    // completely silent, and our bake goes on enforcing the wall. Applied at startup, and
    // deliberately the weakest claim in the system: any BP_SECTOR_MOVE for that room
    // afterwards replaces it, because the server is the authority and this only stands in
    // for its silence.
    try {
      const file = new URL('../substrate/door-states.local.json', import.meta.url);
      const asserted = JSON.parse(readFileSync(file, 'utf8'));
      delete asserted._;                    // the file's own explanation, not a room
      const applied = assertDoorStates(loadMap(), asserted);
      for (const a of applied)
        console.error(`[keeper] ${agent} room ${a.room} doors asserted ${a.key}` +
                      (a.applied ? ' — applied' : ` — NOT applied: ${a.why ?? 'refused'}`));
    } catch (e) {
      // Absent is the ordinary case and not worth a line; anything else is worth one,
      // because a file that will not parse is not an empty file.
      if (e.code !== 'ENOENT')
        console.error(`[keeper] ${agent} could not read door-states.local.json: ${e.message}`);
    }

    assertJoinIntent(generation);
    // PRIVATE HOOKS RUN WHERE THE AUTOPILOT DOES, WHICH IS HERE.
    //
    // recordEvent -> fireEvent is PROCESS-LOCAL, and the autopilot lives in this process, not
    // in the broker. Loading hooks only in the broker meant every event a keeper wrote --
    // which is nearly all of them -- reached no handler at all. Live on prod 2026-09-06:
    // `larder_empty` fired 105 times and the town circuit ran zero times, because the
    // listener was in the wrong process. Nothing failed; it was simply never called.
    //
    // Best-effort, exactly as in the broker: a hook that throws is disabled by the loader,
    // and a loader that throws is caught here. No hooks is the shipped behaviour.
    try {
      const hooks = await import('./m59-hooks.mjs');
      await hooks.loadHooks();
      const rows = hooks.hookStatus();
      if (rows.length) {
        hooks.attachTo(ledgerAttachHooks);
        const live = rows.filter((r) => !r.disabled);
        console.error(`[hooks] keeper: ${live.length} handler(s) registered`);
        for (const r of rows.filter((r) => r.disabled))
          console.error(`[hooks] keeper REFUSED ${r.name}: ${r.why}`);
      }
    } catch (e) {
      console.error(`[hooks] keeper: not loaded (${e.message})`);
    }
    if (mode === 'tick' && !WATCHING) {
      // WARM THE MAP THIS KEEPER'S ROUTER WILL USE, before the Router loads it.
      // loadMap() is cached per process, so calling it here (and building on the SAME map
      // object) means the Router's own loadMap() gets the warmed instance. Without this,
      // the first findPath the router runs pays a ~13s reverse-edge/geometry build on the
      // FIRST tick, stalling the loop. See m59-broker.mjs / m59-game.mjs for the rationale.
      // A keeper lives one login session; a single ~12s warm at startup is acceptable (it is
      // not repeated per rejoin in a way that matters, and it is off the tick path).
      try {
        const _wt0 = Date.now();
        const _wmap = loadMap();
        attachStepMasks(_wmap);
        buildReverseEdges(_wmap);   // no-ops if already built (idempotent)
        buildAllRoomGeometry(_wmap);
        console.error(`[keeper] ${agent} map warmed at startup in ${Date.now() - _wt0}ms` +
                      ` (reverse=${_wmap.__reverse?.size ?? 0} rooms)`);
      } catch (e) {
        console.error(`[keeper] ${agent} map warm failed (${e.message}); will build lazily on first use`);
      }
      const router = new Router({ session });
      session._mover = router.mover;
      session._router = router;
      INTENTS.travel = routeIntent(router);

      const plannerDecide = makeDecider({ session, goals: DEFAULT_GOALS,
        onDecision: (d) => {
          // Log decisions that change, not every tick.
          const line = `${d.goal ?? 'idle'}${d.action ? ' -> ' + d.action : ''}${d.what ? ' (' + d.what + ')' : ''}${d.why ? ' — ' + d.why : ''}`;
          if (line !== lastTickLog) {
            lastTickLog = line;
            console.error(`[tick] ${agent} ${line}`);
          }
        }
      });
      let lastTickLog = '';
      let decideTimes = [];  // rolling window of decide durations
      let lastMetricsLog = 0;
      session._tickDecide = plannerDecide;  // expose for state/3D target
      const decide = (frame, act, loop) => {
        const t0 = Date.now();
        if (router.dest != null) {
          const r = intend('travel', frame, act, { client: session.client, session, ws: {} });
          if (r.sent) { decideTimes.push(Date.now() - t0); _maybeLogMetrics(); return; }
        }
        plannerDecide(frame, act, loop);
        decideTimes.push(Date.now() - t0);
        _maybeLogMetrics();
      };
      function _maybeLogMetrics() {
        const now = Date.now();
        if (now - lastMetricsLog < 30000) return; // every 30s
        if (decideTimes.length < 10) return;
        lastMetricsLog = now;
        const sorted = [...decideTimes].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        const p99 = sorted[Math.floor(sorted.length * 0.99)];
        const max = sorted[sorted.length - 1];
        const avg = Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length);
        console.error(`[tick-metrics] ${agent} n=${decideTimes.length} median=${median}ms p99=${p99}ms max=${max}ms avg=${avg}ms`);
        decideTimes = []; // reset window
      }

      const loop = new TickLoop({
        session, decide, hz: 10,
        onSessionDead: ({ staleMs }) => {
          // The session is a ghost: no server data for staleMs while we believed
          // we were in game. The client is replaying stale in-memory state — the
          // character is invisible to anyone actually on the server (this is what
          // happened to JayB in the Mausoleum: 0% CPU, "fighting" a frozen
          // position). The fix is a fresh login, not a local reset — the in-memory
          // world is wrong, so we must let the broker rejoin us. Stop the loop and
          // exit; the broker's reconcile (45s) restarts a clean keeper.
          console.error(`[keeper] ${agent} LIVENESS: session stale (${Math.round(staleMs/1000)}s no server data) — exiting for rejoin`);
          try { loop.stop(); } catch {}
          // Give the log a beat to flush, then exit non-zero so it is distinguishable
          // from a crash. process.exitCode is set, not process.exit, so any pending
          // writes get a chance to flush on the natural tick end.
          setTimeout(() => process.exit(42), 500);
        },
      });
      // Expose the loop on the session so the /action cast override can freeze it
      // (hold the character still) while a spell is casting — movement breaks
      // concentration and fails the cast.
      session._tickLoop = loop;
      // The survival floor: watchdog over the tick driver.
      const { safetyFor } = await import('./m59-skills.mjs');
      const wdHost = {
        s: session, watch: null, inert: false, hold: null,
        doing: router.dest != null ? 'travelling' : null,
        passes: 0, passStartedAt: null, lastFrameAt: 0, tally: {},
        safety: () => safetyFor(session.client, {}),
        recordFrame() { this.lastFrameAt = Date.now(); },
        note: (what, d) => console.error(`[keeper] ${agent} ! ${what}${d?.why ? ' — ' + d.why : ''}`),
        progress: () => {},
      };
      // The dynamic import above yields. A leave/rejoin may have invalidated this attempt
      // while it loaded, so check again before either driver is allowed to start.
      assertJoinIntent(generation);
      autopilot = { start: () => {}, stop: () => { loop.stop(); watchdog.stop(wdHost); }, mode, policy,
                    _tickLoop: loop, _router: router, _wdHost: wdHost };
      loop.start();
      watchdog.start(wdHost);
      console.error(`[keeper] ${agent} tick driver started (10hz, watchdog on)`);
    } else {
      autopilot = autopilotFor(session);
      defaultPolicy ??= structuredClone(autopilot.policy);
      autopilot.mode = mode;
      const beforeJoin = { ...autopilot.policy };
      Object.assign(autopilot.policy, policy);
      // CREDIT WHAT THE JOIN CHANGED: the roster's value, or a push this process (or the one it
      // replaced, via the carry) received — `policy` holds both. Unchanged keys keep their writer.
      autopilot.policySources?.markChanged(beforeJoin, autopilot.policy,
        k => sameValue(policy[k], bootPolicy[k]) ? 'roster' : 'carry');
      // Carried leases, before the first pass. A holder that already claimed on this keeper keeps
      // its claim; each carried lease keeps its own expiry, so the holder still has to heartbeat.
      if (carried) {
        const { claims, busy } = leasesToAdopt(carried);
        for (const [f, c] of claims) {
          const mine = autopilot.claims?.get(f);
          if (!mine || mine.until <= Date.now()) (autopilot.claims ??= new Map()).set(f, c);
        }
        if (busy && !(autopilot.busy && autopilot.busy.until > Date.now())) autopilot.busy = busy;
        if (claims.size || busy) autopilot.note?.('assignments carried', { from_pid: carried.pid,
          faculties: [...claims.keys()], owners: [...new Set([...claims.values()].map(c => c.owner))], busy: busy?.kind ?? null });
        carried = null;
        consumeCarry(CARRY_FILE);
      }
      assertJoinIntent(generation);
      if (WATCHING) {
        console.error(`[keeper] ${agent} watching (mode=${mode} held, never started)`);
        return;
      }
      // The farming strategy (if one is assigned) over the orders just re-imposed, before the first
      // pass reads them. The file's keys never enter `policy` above: only the assignment is an order.
      await autopilot.applyFarmStrategy?.('join');
      assertJoinIntent(generation);
      // A restarted offline waiter has a fresh body now. Spend its distraction
      // on reaching cover before the first discretionary farming pass.
      await autopilot.resumeCooperativeReturn?.();
      assertJoinIntent(generation);
      autopilot.start();
      console.error(`[keeper] ${agent} autopilot started (mode=${mode}, hunt=${policy.hunt ?? 'none'})`);
    }
  } catch (e) {
    console.error(`[keeper] ${agent} join failed: ${e.message}`);
    throw e;
  }
}

// One keeper-level join at a time. Session.join coalesces the socket login itself; this
// wrapper also coalesces all of the post-login chatter/autopilot setup and serializes a new
// rejoin intent behind an older attempt. A leave increments joinGeneration and waits for
// the old attempt to observe that invalidation before it can report the character out.
async function join() {
  if (dormancy) throw new Error(`keeper is dormant (${dormancy.reason}): not logging in until woken`);
  if (!joinWanted) throw new Error('keeper is intentionally left out of game');
  if (handoffActive()) throw new Error('keeper is handing off to its replacement; not logging in');
  const generation = joinGeneration;
  const current = keeperJoinInFlight;
  if (current) {
    if (current.generation === generation) return current.promise;
    await current.promise.catch(() => null);
    assertJoinIntent(generation);
    if (inGame && session.live) return session.snapshot('already in game');
  }
  if (inGame && session.live) return session.snapshot('already in game');
  const promise = joinGenerationOnce(generation);
  const record = { generation, promise };
  keeperJoinInFlight = record;
  try { return await promise; }
  finally { if (keeperJoinInFlight === record) keeperJoinInFlight = null; }
}

// ---------------------------------------------------------------- state

let lastInventoryPlanPublication=0;
function state() {
  const c = session.client;
  const me = c?.me;
  const roomBinding = session.world?.roomBinding ?? null;
  const room = roomBinding?.room ?? session.world?.room;
  const roomWire = roomBinding?.room_wire ?? null;
  if(session.live&&Date.now()-lastInventoryPlanPublication>=1500) {
    lastInventoryPlanPublication=Date.now();
    try {
      publishPlan(session,skills.inventorySalePlan(session,{
        loadout:autopilot?.loadout?.()??null,protect:autopilot?.protectedItemNames?.()??[],
        maxWeapons:autopilot?.policy?.maxWeapons??null,
        weaponPriority:autopilot?.weaponPriorityNow?.()??null,
      }),{room:room?.num??null,room_wire:roomWire});
    } catch { /* Display telemetry may not interrupt a keeper. Missing/stale reports fail closed in the UI. */ }
  }
  const v = c?.vitals?.() || {};
  // THE AUTHORITATIVE KEEPER STATUS CROSSES THE PROCESS BOUNDARY AS ONE OBJECT.
  //
  // The broker used to reconstruct this object from a handful of fields in `/state` and
  // fill everything else with plausible zeroes/nulls.  In production every keeper is in
  // this process, so that made `did.deaths`, safe-wall evidence, threat, recent decisions,
  // coordination and the live policy permanently stale or absent in the broker and TUI.
  // `status()` already owns the definitions; publish its non-full form rather than growing
  // a second, inevitably drifting list here.  It is computed locally and sends no packet.
  let autopilotStatus = null;
  try { autopilotStatus = autopilot?.status?.({ full: false }) ?? null; }
  catch (e) {
    // A status projection must never take the keeper down.  The surrounding snapshot still
    // carries vitals/position and the explicit error distinguishes missing telemetry from 0.
    autopilotStatus = { projection_error: e.message, running: !!autopilot?.running,
                        mode: autopilot?.mode ?? mode };
  }
  return {
    agent,
    character: me?.name ?? character,
    pid: process.pid,
    in_game: inGame,
    combat: session?.combat?.status(),
    player_evidence: session?.playerEvidence?.status()??{enabled:false},
    sightings: session?.sightings?.status?.() ?? { enabled: false },
    worldbook: session?.worldbook?.status?.() ?? { enabled: false },
    loot_policies: autopilot ? lootPolicyStatus(autopilot) : { protocol: 1, available: false, error: 'No running keeper autopilot' },
    connection_revision: connectionRevision,
    ridealong: attachmentView(),
    // WHAT WE BELIEVE vs WHAT THE SOCKET SAYS.
    //
    // `inGame` is set true on a successful join and cleared ONLY by /leave and /rejoin —
    // nothing clears it when the SERVER drops us, which is what happens every time a
    // person logs in on the character. The keeper then reports in_game:true for ever on a
    // dead connection: every plan succeeds, every action comes back "not in game", and
    // hp/vigor/pack freeze at the last values read. Four of twenty-one prod characters
    // were in that state when this was written.
    //
    // `connected` is the Session's own liveness (client.state === 'game'). It is reported
    // BESIDE in_game rather than replacing it because the state field LAGS after a rejoin
    // — see the rawmove note below — so a reader that treats one false sample as death
    // will rejoin healthy characters. Judge them together, with hysteresis.
    connected: !!session.live,
    // OUT ON PURPOSE (m59-dormancy.mjs), with the verdict as this process sees it: why, what ends
    // it, and `must_wake_by` -- the server's logoff-penalty deadline -- for anything planning around it.
    dormancy,
    dormancy_verdict: dormancy ? dormancyVerdict(dormancy, { pilotHeld: dormancy.wake === 'pilot_released' }) : null,
    intent_observation: intentObservation(session),
    // Stable room RID and live room object id are different namespaces. The latter is
    // renumbered by server saves and is the generation guard used by RTS packets.
    room: room ? { name: c?.rsc?.get?.(room.nameRsc) ?? room.name, num: room.num,
                   object_id: c?.room?.id ?? null } : null,
    // Exact BP_PLAYER provenance. Null means the complete resource pair did not
    // select one configured map row; never substitute the runtime object id or a
    // checksum/resource read from that map.
    room_wire: roomWire,
    hp: v.health ? { value: v.health.value, max: v.health.max } : null,
    safety: session.safetyOn?.() ?? null,      // Meridian's own; null when nobody can say
    vigor: v.vigor ? { value: v.vigor.value, max: v.vigor.max } : null,
    mana: v.mana ? { value: v.mana.value, max: v.mana.max } : null,
    // THE SIX ATTRIBUTES, WHICH THIS SNAPSHOT HAS NEVER CARRIED — and that omission is why
    // the whole fleet has been reading intellect 0.
    //
    // Group 2 is poll-only (user.kod:2679-2692): the server sends might, intellect,
    // stamina, agility, mysticism and aim ONLY in reply to a request naming that group,
    // and the keeper's ordinary loop asks for group 1. Even once the `refresh` action
    // above fixes that, the numbers live in THIS process — and the broker's client is this
    // snapshot, so anything not listed here simply does not exist on the far side.
    //
    // What it cost, measured 2026-09-08: PlayerCanLearn's threshold subtracts
    // `intellect * 2 * POINTS_SLOPE / 5`, so intellect 0 inflated `need` to 227 for every
    // character. Four of them — Gonzo 154, Robin 151, Beaker 143, Scooter 142 — hold more
    // than enough for a level-3 Weaponcraft skill and were being told they could not learn
    // one. The shadow clone had the same hole: it copied characters with no attributes at
    // all, because the sheets it reads are filled from this snapshot.
    //
    // Names are lowercased on the way out. The server's resource strings are capitalised
    // ("Intellect"), every reader here asks in lowercase, and that mismatch is its own
    // bug — fixed in m59-client.mjs noteStat, and not worth re-introducing here.
    // false only while a login is buffering combat; anything else is a deaf CombatMode.
    combat_ready: c?.combatReady ?? null,
    attributes: (() => {
      const out = {};
      for (const k of ['might', 'intellect', 'stamina', 'agility', 'mysticism', 'aim', 'karma']) {
        const st = c?.statsById?.get(k) ?? c?.statsById?.get(k[0].toUpperCase() + k.slice(1));
        if (st && st.value != null) out[k] = st.value;
      }
      return Object.keys(out).length ? out : null;
    })(),
    gold: me?.gold ?? null,
    // WHAT YOU ARE WEARING IS NOT A FILTER ON WHAT YOU CARRY, and this was.
    //
    // `client.equipment()` is the only answer — it is the first line of the protocol traps
    // note and it was being ignored here in favour of `flags & 0x04` over the pack. The
    // result: Kermit wielding a mace reported `equipment: []` with "mace" listed under
    // `pack`, so every consumer of this snapshot believed the fleet was unarmed. The broker
    // proxy builds its whole emulated client from this object, so one wrong list here is
    // wrong everywhere the broker looks.
    equipment: (() => {
      try {
        const eq = c?.equipment?.();
        return (eq?.equipped ?? []).map(o => o.name ?? c?.rsc?.get?.(o.nameRsc) ?? '').filter(Boolean);
      } catch { return []; }
    })(),
    // THE SAME LIST WITH THE FIELDS A NAME CANNOT CARRY, and `equipment` above stays a
    // plain array of strings because a dozen things read it and a wrong list here is wrong
    // everywhere the broker looks.
    //
    // WHY THIS EXISTS. A cursed weapon can never be put down — the one irreversible mistake
    // in this game — and `rarity` 200 is the server's own word for cursed, the same field
    // `reveal` reads for 100/unidentified. The broker rebuilt its emulated `equipment()`
    // from the name strings above and manufactured `{id: -1 - i, name, nameRsc: name}`, so
    // on every keeper-backed character — which is all of prod — the grade did not exist.
    // Rizzo stalled 56 passes on a cursed mace and three checks in a row could not see it:
    // a refusals list that a keeper restart clears, and then an equipment reply whose JSON
    // has no `cursed` in it to match. The information had never left this process.
    //
    // Same family as `rarity` missing from the inventory rebuild, which is already in
    // CLAUDE.md. Adding a field to a serializer is not adding it to what the broker returns.
    equipment_items: (() => {
      try {
        const eq = c?.equipment?.();
        // THE GRADE IS ON THE INVENTORY OBJECT, NOT ON THE USE-LIST ONE, and passing the
        // use-list row through unchanged is why this field shipped and still answered null.
        //
        // Measured on prod 2026-09-12, the same object id read two ways:
        //   equipment -> { id: 8376, name: 'mace', rarity: null }
        //   inventory -> { id: 8376, name: 'mace', rarity: 100, unidentified: true }
        //
        // BP_USE_LIST carries ids and little else; the rarity arrives with ToCliInventory. So
        // join on the id, which is safe here and nowhere else: both lists come from the SAME
        // client in the same process at the same moment, which is the one condition under
        // which an object id may be trusted (they are renumbered on every save and recycle
        // within hours). `rarity` stays null when the pack has not been read yet — an absent
        // grade must not read as a real one.
        const byId = new Map();
        for (const o of (c?.inventory ?? [])) if (o?.id != null) byId.set(o.id, o);
        return (eq?.equipped ?? []).map(o => {
          const inv = o.id != null ? byId.get(o.id) : null;
          return {
            name: o.name ?? c?.rsc?.get?.(o.nameRsc) ?? '',
            nameRsc: o.nameRsc ?? null,
            id: o.id ?? null,
            flags: o.flags ?? inv?.flags ?? null,
            rarity: o.rarity ?? inv?.rarity ?? null,
          };
        }).filter(o => o.name);
      } catch { return []; }
    })(),
    // STRUCTURED, BECAUSE `pack` IS PROSE. "elderberry (x30)" is for a human reading a
    // dashboard; a tool that wants to know whether twenty elderberry are aboard has to
    // parse English out of it. Both are kept: `pack` is unchanged for everything already
    // reading it, `items` is what the proxy's `client.inventory` is built from.
    // WHAT `view()` NEEDS, BECAUSE THE BROKER CANNOT BUILD IT.
    //
    // `arrivalReport` — used by `travel`, `go_through` and `leave` — calls `s.view()` and
    // then `v.objects.filter(...)`. The proxy returned this raw state object, which has no
    // `objects` and no `exits`, so every one of those tools died with
    // "Cannot read properties of undefined (reading 'filter')" on a keeper-backed broker.
    // That is the whole of "twenty-one of twenty-one travels refused": not a movement bug,
    // a shape bug, one property deep.
    //
    // Compact on purpose. The full object list is what `/room-view` is for; this is polled
    // every two seconds for every character, so it carries what the report actually reads —
    // where we are, what is here and what it can do — and nothing else.
    you: (() => {
      const me = c?.self;
      // THE OBJECT ID, WITHOUT WHICH THE BROKER'S SELF IS A PLACEHOLDER.
      //
      // The emulated client filled `selfId` with -1 because this did not carry one, and -1
      // is a number the server has never heard of. Everything that acts ON the character
      // therefore aimed at nothing: `apply(food, selfId)` is how eating works (food.kod:56)
      // and `look(selfId)` is how the faction read refreshes. Both are packets that would
      // have been sent to object -1 the moment the broker gained a mutation path.
      //
      // `objects` below already filters self out by the same id, so nothing that reads the
      // room changes shape because this is now real.
      return me ? { id: c.selfId ?? null, col: me.col, row: me.row,
                    x: me.x, y: me.y, facing: me.facing ?? null } : null;
    })(),
    objects: (() => {
      try {
        const me = c?.self;
        return [...(c?.room?.objects?.values?.() ?? [])]
          .filter(o => o.id !== c.selfId)
          .map(o => ({
            id: o.id,
            name: c.rsc?.get?.(o.nameRsc) ?? '',
            // THE RAW FLAGS, not a guess at what they mean. The broker rebuilds an object
            // list from this and its callers test `o.flags & OF.ATTACKABLE` themselves —
            // 0x0008 attackable, 0x0004 player, per m59-bt-combat.mjs. Re-deriving booleans
            // here and flags there is two homes for one fact, and the second one is always
            // the one that is wrong.
            flags: o.flags ?? 0,
            is_player: !!((o.flags ?? 0) & 0x0004),
            // AND WHERE IT IS. The travel guard asks `Math.hypot(o.col - me.col, o.row -
            // me.row) <= 2` — "what is close enough to be swinging at us" — so an object
            // list without positions answers "nothing is near" for a character being eaten.
            col: o.col ?? null, row: o.row ?? null,
            // AND WHERE IN THE SQUARE, for the same reason the row above exists: a square is
            // a summary. Two bodies fit inside one, so "is something on that square" and "can
            // I get past it" are different questions and only these answer the second. The
            // mover threads on them (`bodiesInSquare` / `aimInto`), and a state view that
            // cannot show them cannot be used to tell a squeeze from a collision — which is
            // exactly the diagnosis this projection was needed for on 2026-08-27.
            x: o.x ?? null, y: o.y ?? null,
            amount: o.amount ?? 0,
            attention: (o.flags & 0x0008) && !(o.flags & 0x0004)
              ? c.monsterAttention?.view(o.id,c.selfId) ?? null : null,
          }));
      } catch { return []; }
    })(),
    exits: (() => {
      try { const cached=session.world?.exits?.({cachedOnly:true});
        return Array.isArray(cached)?cached.map(e=>({to:e.to,direction:e.direction})):null; }
      catch { return null; }
    })(),
    // AMOUNT AS THE WIRE REPORTED IT, WHICH FOR A NON-STACK IS ZERO AND NOT ONE.
    //
    // This said `?? 1`, and that one character destroys the only distinction that decides
    // how an item may be OFFERED. `extractObject` files an amount only for an object the
    // server tagged as a NumberItem and zero for everything else, and `UserDropItems` pairs
    // a PARALLEL number list against exactly those — positionally. So an offer has to carry
    // a count for every stack and none for anything else, and coercing every item to 1 made
    // a sword indistinguishable from a herb.
    //
    // Measured: Hhhh could hand Jjjj neither its elderberry nor its herbs — handshake
    // complete, `may_accept` true, nothing moved, in both directions. Nobody was full; the
    // id list was malformed. `tag` is the server's own answer and is carried beside it, so
    // `dropSpec` can ask the authoritative question rather than infer from a quantity.
    // WHAT AN ITEM LOOKS LIKE IS EVIDENCE ABOUT WHAT IT IS, and it was being thrown away
    // here. Every `Wand` subclass shares one icon (wand6.bgf) and is told apart by its
    // PALETTE TRANSLATION — `viColor`, which the server sends per object and
    // `extractPaletteTranslation` (m59-parse.mjs:168) already parses. Blue (XLAT_TO_BLUE,
    // 0x06) is the wand of identification and nothing else; grey is the four Qor wands.
    // A wand reads as the bare word "wand" until identified, so without these two fields
    // there is no way to tell a wand of identification from a wand of immobilization
    // except by spending a charge and reading the refusal — which is exactly what happened
    // on 2026-09-08, twice, and was misread as the CASTER lacking karma when it was in fact
    // a Qor wand refusing a caster whose karma was too HIGH.
    // Carried raw. What the numbers mean is a fleet's business, not this file's.
    // Existing cache only: no SEND_ENCHANTMENTS or LOOK requests. Coverage is
    // observed-only, with exact player/room scope and original event times.
    enchantment_observations: c?.enchantmentStatus?.() ?? null,
    items: c?.inventory ? c.inventory.map(o => ({
      id: o.id,
      name: c.rsc?.get?.(o.nameRsc) ?? '',
      amount: o.amount ?? 0,
      tag: o.tag ?? null,
      flags: o.flags ?? 0,
      icon_rsc: o.iconRsc ?? null,
      translation: o.translation ?? 0,
      // The wire's rarity grade, which both serializers used to drop. 100 means at least one
      // attribute is still hidden and is the only thing `reveal` can act on; see ITEM_RARITY
      // in m59-items.mjs for why cursed (200) is not in that set.
      rarity: o.rarity ?? null,
    })).filter(o => o.name) : [],
    // WHICH SAVE THESE IDS BELONG TO (m59-idgen.mjs). Every system save renumbers every object
    // id, so an id is only meaningful with its generation: `ids_as_of` says when the pack was
    // last read off the wire and when the last save ended; `id_generations` is the pack as it
    // stood at the start of each recent save (id -> name), which is what lets the broker
    // re-resolve a pre-save id by name; `saves` feeds the broker's fleet-wide save clock.
    // THREE FILES: the client keeps them, this publishes them, KeeperProxy carries them across
    // its rebuild — a field missing from any one of the three is missing from prod.
    ids_as_of: c?.idsAsOf?.() ?? null,
    id_generations: c?.idGenerations ?? [],
    saves: c?.saveHistory ?? [],
    // Load is derived beside the live client because might and the authoritative
    // inventory both live here. The broker's KeeperProxy cannot reconstruct might;
    // publishing the measured result lets same-room transfers fail closed on receiver
    // capacity instead of treating an unknown load as empty.
    carry: c ? skills.carryCapacity(c) : { known: false, why: 'client is unavailable' },
    pack: c?.inventory ? c.inventory
      .filter(o => !(o.flags & 0x04))
      .map(o => {
        const name = c.rsc?.get?.(o.nameRsc) ?? '';
        return o.amount > 1 ? `${name} (x${o.amount})` : name;
      })
      .filter(Boolean) : [],
    // Which lists have come, so that an empty one can mean "knows none".
    abilities_read: { skills: c?.skillsAt != null, spells: c?.spellsAt != null },
    skills: (c?.skills ?? []).map(s => ({
      name: c.rsc?.get?.(s.nameRsc) ?? '',
    })).filter(s => s.name),
    spells: (c?.spells ?? []).map(s => ({
      id: s.id,
      name: c.rsc?.get?.(s.nameRsc) ?? '',
      school: s.school,
      mana: s.mana,
      targets: s.numTargets,
    })).filter(s => s.name),
    // STUCK, AS A FACT THE FLEET BOARD CAN READ.
    //
    // The keeper has known this all along — `stalledSince` is set after five idle passes and
    // `stalledWhy` says what it was trying to do — and none of it left this process. The
    // broker's proxy answered `stalled: false` unconditionally, so on the architecture
    // production now runs the fleet board could not report a stuck character at all: it said
    // everything was fine while a body stood in a corner for twenty minutes.
    //
    // Published here rather than derived over there, because "did anything happen in the last
    // five passes" is a question only the process running the passes can answer.
    // `lever` and `repeats` travel with it for the same reason the rest does: "stuck for
    // 27 minutes" and "stuck for 27 minutes with nothing that can act on it" are different
    // facts, and only the second one is an emergency. See `stallLever` in m59-autopilot.mjs.
    stuck: (autopilot?.stalledSince)
      ? { since: autopilot.stalledSince,
          seconds: Math.round((Date.now() - autopilot.stalledSince) / 1000),
          why: autopilot.stalledWhy ?? null,
          lever: autopilot.stalledLever ?? null,
          repeats: autopilot.stallRepeats ?? 0 }
      : null,
    // IS THIS CHARACTER IN THE MIDDLE OF SOMETHING. `KeeperProxy.jobReport()` returns a
    // hardcoded `null`, so on a keeper-backed broker — every broker — `busy` was absent
    // from `status` and from every fleet row, and absent reads as `false` to everything
    // downstream. That is not a cosmetic gap: `m59-circuit.mjs` abandons a leg when a
    // character is not busy and has not changed room for three polls, so it declared 0/21
    // arrived on a fleet that was still walking, and its own comment describes being
    // caught by exactly this once before with a different cause. The job slot lives here,
    // with the body; the broker holds a snapshot and cannot see it.
    // WHERE THE EVENT STREAM HAD GOT TO WHEN THIS SNAPSHOT WAS TAKEN.
    //
    // The broker's emulated client answered `waitFor` with "there is no event stream here",
    // which was true and cost eight MCP tools: everything that sends a packet and then
    // reads what the server said — attack, cast, shop, act, look — either threw or reported
    // that it had seen nothing. The stream is on this process's socket and stays here; what
    // crosses is a WINDOW into it (`/action {name:"events"}`), and a window needs a mark to
    // start from. This is that mark. It is as old as the snapshot carrying it, so a wait
    // anchored on it reaches slightly further back than the caller meant — which errs
    // toward returning the reply rather than missing it, and every caller filters by kind.
    ev_seq: session.client?.evSeq ?? null,
    // WHAT THE SERVER HAS SAID ABOUT THIS ROOM'S MOVING FLOORS, and what we did about it.
    //
    // Without this the door machinery is unfalsifiable from outside. It logs only when a
    // state CHANGES, so "the server replayed the shut state" and "the server said nothing
    // at all" produce identical silence — and those want opposite fixes: the first means
    // the hall really is closed and our model is right, the second means the packet never
    // arrived and the model is stuck on whatever the .roo shipped. On 2026-09-04 a courier
    // reached Blackstone Keep, failed to enter the feast hall, and there was no way to tell
    // those two apart from any log on the machine.
    //
    // `observed` is straight off the wire (BP_SECTOR_MOVE, sector -> kod height) and
    // `applied` is the door state the routing model is actually in — null meaning "as the
    // .roo shipped it".
    doors: {
      movements: Object.fromEntries([...(session.client?.room?.sectorHeights ?? new Map())]
        .map(([sector,value])=>[sector,{height:value?.height,type:value?.type,speed:value?.speed,at:value?.at}])),
      settling_until: session.client?.room?.collisionInvalidated?.until ?? null,
      observed: Object.fromEntries(
        [...(session.client?.room?.sectorHeights ?? new Map())]
          .map(([sector, v]) => [sector, v?.height ?? null])),
      applied: doorStates()[Number(session.world?.room?.num)] ?? null,
      // EVERY ROOM THIS PROCESS HAS MOVED A DOOR IN, not only the one underfoot. The
      // per-room field answers "is the door beside me open"; this answers "did the
      // assertion at startup take", which is a question nobody can otherwise ask without
      // walking a character across the world to stand in the room and look.
      all: doorStates(),
    },
    job: rtsJobReport(session.job) ?? null,
    // WHO IS STEERING THE BODY, AND WHO LAST TOOK A MOVE FROM ITS ORDERER (m59-move-origin.mjs).
    // Published here as well as in autopilot_status so a keeper with no autopilot still answers.
    movement: {...movementReport(session),rail:session.railProgress??null},
    // AND WHETHER SOMEBODY ELSE IS HOLDING IT STILL. `KeeperProxy.status()` reported
    // `inert: null` unconditionally, so a character standing still because a supply
    // exchange had deliberately stopped its keeper was indistinguishable on the board from
    // one that had stalled. That is the distinction m59-supervise.mjs unsticks on, and
    // unsticking a character mid-trade is the contention the hold exists to prevent.
    hold: holdReport(),
    goap: autopilot ? {
      goal: autopilot._goapKeeper?.state()?.goal ?? null,
      action: autopilot._currentAction ?? null,
      // In tick mode the driver is session._tickDecide, NOT autopilot.running
      // (which stays false because the autopilot's own loop isn't the driver).
      // Report running=true when EITHER is active, or the broker's proxy sees
      // goap.running undefined and reports "no keeper" for a character that is
      // actually being driven — the dashboard then says nothing is driving JayB
      // while the tick driver is swinging at mummies.
      running: autopilot.running || !!(session._tickDecide),
      mode: autopilot.mode,
      useGOAP: autopilot.policy?.useGOAP ?? false,
      plan: autopilot._goapKeeper?.state() ?? null,
      // Tick driver target (for the 3D viewer).
      target: (autopilot.mode === 'tick' && session._tickDecide)
        ? (() => {
            const tid = session._tickDecide.state?.()?.targetId ?? null;
            if (tid == null) return null;
            const t = c?.room?.objects?.get?.(tid);
            if (!t) return null;
            return { id: tid, col: t.col, row: t.row, name: c?.rsc?.get?.(t.nameRsc) ?? '', in_band: true };
          })()
        : null,
    } : null,
    // Full live autopilot projection used by KeeperProxy.status() and the terminal TUI.
    // `goap` above stays as the compact movement/render shape; this is the operational
    // status shape.  Keeping both named prevents a reader from mistaking one for the other.
    autopilot_status: autopilotStatus,
    cooperative_wait: cooperativeWaitActive(session),
    delivery_cache: 1,
    delivery_notices: deliveryNoticesOf(session),
    // CAN THIS CHARACTER HEAR. The broker's `fleet` reported `listening: false` for every
    // keeper-backed character and it was TRUE -- the chatter was only ever attached on the
    // in-process fallback path. Reported from here now, because here is where the socket is.
    listening: !!chatter?.attached,
    chatter: chatter ? { debug_answers: !!chatter.policy?.debugAnswers,
                         small_talk: !!chatter.policy?.smallTalk } : null,
    uptime_s: Math.floor((Date.now() - startedAt) / 1000),
    // WHERE THIS CHARACTER'S TIME WENT, WHICH LEFT THE BUILDING WITH THE KEEPER.
    //
    // The fleet row carries `time` straight off the keeper's status, and `KeeperProxy`
    // hardcodes it to null — honestly, because the broker holds a snapshot. But the
    // ACCUMULATORS are right here, on the autopilot this process is running, and nothing
    // was sending them. So every activity clock downstream read zero: the strategy game's
    // Harness tab showed 0s in all eight buckets for twenty-one characters, and
    // `history time=true` filed `active_s: null` on every sample, which is why its numbers
    // are older than the fleet they describe.
    //
    // Read off `autopilot.time` rather than `autopilot.status().time`, and that is not
    // micro-optimisation: `status()` calls `threat()`, which scans the room, and this runs
    // once every two seconds per character. The keeper process exists to keep work off a
    // shared event loop; a status poll that walks the room contents would put it back.
    //
    // Absent rather than zeroed when there is no autopilot to ask — a tick-driven keeper
    // has no such buckets, and "we did not measure" must not read as "it did nothing".
    ...(autopilot?.time ? { time: (() => {
      const t = autopilot.time, r = n => Math.round(n || 0);
      const active = r(t.fighting) + r(t.pulling) + r(t.waiting) + r(t.recovering) +
                     r(t.zoning) + r(t.travelling) + r(t.trading);
      const total = active + r(t.stalled);
      return { fighting_s: r(t.fighting), pulling_s: r(t.pulling), waiting_s: r(t.waiting),
               recovering_s: r(t.recovering), zoning_s: r(t.zoning),
               travelling_s: r(t.travelling), trading_s: r(t.trading),
               stalled_s: r(t.stalled), active_s: active,
               stalled_pct: total ? +((100 * r(t.stalled)) / total).toFixed(1) : 0 };
    })() } : {}),
    // WHY IT IS NOT WORKING, AS DATA. Both of these are already on the autopilot and both
    // are one read: `refusals` is a Map of the decisions it declined to make and
    // `waiting_on` is what it is blocked behind. The broker's fleet row publishes them for
    // in-process keepers and published `[]` and `null` for every keeper-backed one, which
    // is the difference between "nothing is refusing" and "nobody asked".
    refusals: [...(autopilot?.refusals?.values?.() ?? [])],
    waiting_on: autopilot?.waitingOn ?? null,
  };
}

// ---------------------------------------------------------------- HTTP API

const logLines = [];
function log(line) {
  logLines.push(line);
  if (logLines.length > 200) logLines.splice(0, logLines.length - 200);
  console.error(line);
}

// The broker owns lease issuance; this process owns the socket and therefore performs
// the final authority check immediately before every RTS mutation. Exact-room and
// exact-faculty checks are correctness boundaries, not an artificial local/prod gate.
const RTS_COMMANDER_FACULTIES = ['work', 'movement', 'economy', 'social'];

function requireKeeperRtsAuthority(args, packet = 'action') {
  const expectedHost = String(args.server_host ?? '').trim().toLowerCase();
  const expectedPort = Number(args.server_port);
  if (String(credHost).trim().toLowerCase() !== expectedHost || Number(credPort) !== expectedPort)
    throw new Error(`RTS ${packet} server mismatch: keeper is on ${credHost}:${credPort}`);
  const room = Number(args.room);
  const actualRoom = Number(session.world?.room?.num);
  if (!Number.isSafeInteger(room) || room !== actualRoom)
    throw new Error(`RTS ${packet} room mismatch: expected ${room}, keeper is in ${actualRoom}`);
  const expectedRoomObjectId = Number(args.room_object_id);
  const actualRoomObjectId = Number(session.client?.room?.id);
  if (Number.isSafeInteger(expectedRoomObjectId) && Number.isSafeInteger(actualRoomObjectId) &&
      expectedRoomObjectId !== actualRoomObjectId)
    throw new Error(`RTS ${packet} room generation changed`);
  const owner = String(args.commander_owner ?? '');
  if (!owner) throw new Error(`RTS ${packet} has no commander owner`);
  if (!autopilot?.running || typeof autopilot.facultyOwner !== 'function')
    throw new Error(`RTS ${packet} has no running keeper authority`);
  for (const faculty of RTS_COMMANDER_FACULTIES) {
    const heldBy = autopilot.facultyOwner(faculty);
    if (heldBy !== owner)
      throw new Error(`RTS ${packet} lost ${faculty}; owner is ${heldBy}`);
  }
  return session.client;
}

// What an outside caller may not do to a body a person is leading. The commander's own steps are the
// `rts_` actions, which carry their lease; a trade made for the commander names the owner (commander_by).
// Reads, combat orders (urgent, by an operator), rescue and leaving the Underworld are not here.
const LED_ACTIONS = new Set(['travel', 'walk', 'fight', 'cancel', 'loot', 'walk_rail', 'press', 'walk_fine', 'step_fine', 'rest', 'face',
  'jump', 'short_hop', 'attack_rounds', 'sell_one', 'stand', 'operate_door', 'raw_go', 'hold', 'stationary_trade_hold', 'hall_post', 'hall_move',
  'chalice_ride', 'hall_withdraw', 'make_space', 'autopilot_town_trip', 'put', 'shop', 'bank', 'vault', 'drop', 'trade', 'go', 'go_exact',
  'attack', 'cast', 'rawmove', 'movetest', 'buyitem', 'sell_all', 'apply', 'unuse', 'pickup', 'activate', 'use', 'equip', 'delivery_cache_drop']);
function ledByCommander(by) {
  autopilot?.facultyOwner?.('movement');                 // lets an expired lease lapse first
  const c = autopilot?.claims?.get?.('movement');
  return c && isCommander(c.owner) && c.owner !== by ? ledBy(c.why) : null;
}

function keeperRtsCancelled(controlToken) {
  const job = session.job;
  return !job || job.done || job.controlToken !== controlToken ||
    job.cancelled === true || job.cancelRequestedAt != null ||
    session.movementWasCancelled(job.generation, controlToken);
}

// A header value must be Latin-1 printable or Node throws; a character name that is not is sent
// percent-encoded rather than crashing the reply. Muppet names never trigger it.
const identityHeader = v => { const s = String(v ?? ''); return /^[\x20-\x7e]*$/.test(s) ? s : encodeURIComponent(s); };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const path = url.pathname;
  // EVERY REPLY SAYS WHOSE KEEPER ANSWERED, at no extra request. Keeper ports move on every
  // restart, and a caller holding a stale one gets a perfectly good answer about SOMEBODY ELSE:
  // 2026-10-04, three `/state` reads aimed at Bunsen, Beaker and Robin came back as Lew, Statler
  // and Gonzo after a broker restart, and were read as the farmers'. `/live` and the addressed
  // reads already guard the tools; these headers make even a bare `curl -i` self-identifying.
  // Set here, before any handler, because writeHead merges them into every response path.
  // `tools/m59-keeper.mjs` checks them; the same names a caller SENDS to address a write.
  res.setHeader('x-m59-agent', identityHeader(agent));
  res.setHeader('x-m59-character', identityHeader(character));
  res.setHeader('x-m59-keeper-pid', String(process.pid));

  const json = (data, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  // TWO `/action` HANDLERS, AND THE SECOND ONE HAS NEVER RUN.
  //
  // There are two `if (req.method === 'POST' && path === '/action')` blocks in this
  // function. The first one answers every name it knows and answers `unknown action` with a
  // 400 for everything else, so the second — `go`, `attack`, `cast`, `rawmove`, `movetest`,
  // `shop`, `buyitem`, `use`, `equip`, `look` — is unreachable. Every one of those verbs
  // has been dead on a keeper-backed broker, which is every broker now: `shop` and
  // `buyitem` are how a character supplies itself, and `equip` is how it arms itself.
  //
  // It is the failure mode this file keeps writing down — code that looks written and does
  // nothing — one level up, in the routing rather than in a method. Rather than merge two
  // switches by hand and risk changing the half that works, the first one's `default` now
  // hands the name down here instead of refusing it. A name neither switch knows still ends
  // as `unknown action`, so nothing that was answered before is answered differently.
  //
  // The body is passed along already parsed. The request stream has been consumed by then,
  // so re-reading it would give `{}` and turn every delegated call into `unknown action:
  // undefined` — which is the same bug again, wearing the fix's clothes.
  let actionFallthrough = null;

  // AN ORDER ADDRESSED TO SOMEBODY ELSE IS REFUSED, AND THIS PROCESS IS THE ONLY ONE THAT
  // CAN TELL.
  //
  // Keeper ports are `KEEPER_PORT_BASE + index` with no override, so every broker on a
  // machine allocates from the same number and a broker that lost a slot falls back to
  // GUESSING that number — `keeperPort()` in m59-broker.mjs — and then commands whatever is
  // listening there. Its read path checks the reply's `agent` and refuses; its write paths
  // did not check anything at all.
  //
  // Measured 2026-08-26 with three brokers up: an `arena` broker posted its 45s `/rejoin`
  // sweep to a `shadow` fleet's keepers, and the server logged `ACCOUNT 64 (shadow05) in
  // use; new connection overrides old one` every 90 seconds for that broker's whole life,
  // wrecking a set of timed tours that had nothing to do with it. Nothing on either side
  // said a word.
  //
  // The check is here rather than there because a caller that has guessed a port has by
  // definition already lost track of who is on it. 409 rather than 400: it is a conflict
  // about identity, and the broker turns that into "drop the allocation and respawn".
  //
  // Writes fail closed on a complete agent/character/PID tuple. New brokers carry it in
  // headers so the flat JSON body remains compatible with an old keeper's policy schema;
  // direct diagnostic tools may carry the same fields in JSON. Unaddressed GET diagnostics
  // remain available on loopback, while a GET that claims an identity must claim all of it.
  // WHO WE ARE, for the addressing check. One object so the predicate can be asked the same
  // question offline; the name-normalising and part-present helpers moved there with it,
  // rather than being defined twice.
  const whoWeAre = () => ({ agent, character, keeperPid: process.pid });
  const mismatchFor = (claimed, claimedCharacter, claimedPid, opts) =>
    addressMismatch({ agent: claimed, character: claimedCharacter, keeperPid: claimedPid },
                    whoWeAre(), opts);
  const addressedToUs = (claimed, claimedCharacter, claimedPid, opts) =>
    mismatchFor(claimed, claimedCharacter, claimedPid, opts) === null;
  const addressedToUsQuery = (u) => addressedToUs(
    u.searchParams.get('agent'), u.searchParams.get('character'), u.searchParams.get('keeper_pid'),
    { required: false });
  const requestIdentity = (req, body = {}) => ({
    agent: req.headers['x-m59-agent'] ?? body?.agent,
    character: req.headers['x-m59-character'] ?? body?.character,
    keeperPid: req.headers['x-m59-keeper-pid'] ?? body?.keeper_pid,
  });
  const requireAddressedWrite = (req, body = {}) => {
    const identity = requestIdentity(req, body);
    const mismatch = mismatchFor(identity.agent, identity.character, identity.keeperPid);
    if (!mismatch) return true;
    refuseMisaddressed(mismatch);
    return false;
  };
  // NAME THE PART THAT IS WRONG. This printed `this keeper is "t14", not "t14"` for three of
  // the four ways the check can fail, because it was handed only the claimed AGENT and the
  // agent is equal in exactly those three cases. Measured on prod 2026-09-13: every character
  // in a fleet move logged that sentence and no journey was cancelled.
  const refuseMisaddressed = (mismatch) => {
    const why = describeMismatch(mismatch);
    console.error(`[keeper] ${agent} refused an order: ${why}`);
    json({ error: why, agent, mismatch: mismatch?.part ?? null,
           // Kept so an older broker still reads a field it recognises.
           claimed: mismatch?.theirs ?? null }, 409);
  };

  // A READ IS ADDRESSED THE SAME WAY, in the query string. `/chat` is a character's whole
  // transcript and `/room-view` is where it is standing; handed to a broker that guessed
  // this port, both come back looking exactly like answers about ITS character. `/health`
  // and `/state` are deliberately exempt — they NAME their own agent in the reply and the
  // broker checks it, and they are how a caller discovers whose port this is in the first
  // place. `/live` carries the same exact identity tuple without constructing state.
  // Refusing those would take away the tool that resolves the confusion.
  if (req.method === 'GET' && path !== '/health' && path !== '/state' && path !== '/live' &&
      !addressedToUsQuery(url)) {
    refuseMisaddressed(mismatchFor(url.searchParams.get('agent'),
                                   url.searchParams.get('character'),
                                   url.searchParams.get('keeper_pid'), { required: false }));
    return;
  }

  try {
    if (req.method === 'GET' && path === '/combat-strategies') {
      // Read-only process proof: initialize the cached loader without issuing a
      // combat order, inspecting inventory, or sending a game packet.
      json({ agent, character, pid: process.pid, ...await session.combat.combatStrategyStatus() });
      return;
    }
    if (req.method === 'GET' && path === '/live') {
      // Cheap process/session proof for the supervisor. This MUST NOT call stateSnapshot:
      // the enriched projection below includes routing, world objects, inventory and GOAP
      // status, and rebuilding it just to prove a PID still owns a socket was the broker's
      // dominant idle hot loop. Legacy `/health` remains rich for rolling compatibility.
      json({
        schema: 'm59-keeper-live/v1',
        cooperative_wait: cooperativeWaitActive(session),
        tactical_orders: 1, tactical_travel: 1,
        // POST /policy understands `replace: true` (see there). An older keeper would merge the
        // word in as a policy field, so a writer sends it only to a keeper that says this.
        policy_replace: 1,
        inventory_drop: 1,
        delivery_cache: 1,
        combat_mode: 3,
        // A SPECTATE keeper says so: it drives a person's connection, and the broker routes to it only
        // through the heartbeat (m59-spectate-route.mjs). null for an ordinary keeper.
        spectate: SPECTATE ? { player: SPECTATE.player ?? null, attach_port: SPECTATE.attach_port ?? null } : null,
        audio_observations: 1,
        intent_observations: 1,
        ok: !!(inGame && session.live),
        agent,
        character: session.client?.me?.name ?? character,
        pid: process.pid,
        in_game: inGame,
        connected: !!session.live,
        connection_revision: connectionRevision,
        ridealong: attachmentView(),
        // OUT ON PURPOSE. A dormant keeper is alive and deliberately not in the world; the record
        // says why and what ends it (m59-dormancy.mjs). null when it is not dormant.
        dormancy,
        // A PENDING SUCCESSOR that has not taken over yet (runtime/pending-successors.mjs): not this
        // character's keeper, and never to be adopted as one. null for every ordinary keeper.
        pending_successor: neverHeldBody() ? { deadline: PENDING_SUCCESSOR.deadline } : null,
        uptime_s: Math.floor((Date.now() - startedAt) / 1000),
        // The saves this client has seen, for the broker's fleet-wide save clock. Cheap — a
        // six-entry array already held — so it rides on the liveness poll the broker makes
        // anyway, and the clock learns of a save within one poll rather than one tool call.
        saves: session.client?.saveHistory ?? [],
      });
      return;
    }

    if (req.method === 'GET' && path === '/audio') {
      const c=session.client,epoch=url.searchParams.get('epoch')||'',raw=url.searchParams.get('after')||'0';
      if(!/^\d{1,12}$/.test(raw)||epoch.length>40){json({error:'invalid audio cursor'},400);return;}
      if(!c?.audioObservations){json({error:'audio capture unavailable'},503);return;}
      const after=Number(raw),same=epoch===c.audioObservations.epoch;
      // Existing event waiter, one second maximum; no world projection or game query.
      if(same&&after===c.audioObservations.sequence&&inGame)
        await c.waitFor({kinds:['audio','room-entered'],timeoutMs:1000}).catch(()=>null);
      json(audioView(c,{agent,character:c.me?.name??character,pid:process.pid,
        room:session.world?.room?.num,connected:inGame&&session.live&&session.client===c},
        epoch===c.audioObservations.epoch?after:null));return;
    }

    if (req.method === 'GET' && path === '/health') {
      // A bounded-staleness snapshot avoids rebuilding the expensive status projection
      // until somebody actually asks for it. Bursts share one value; an unobserved keeper
      // owns no cache timer and does no routing work.
      const snapshot = stateSnapshot();
      const s = snapshot.value;
      // The broker may survive-reuse this process across a Windows service restart.
      // Publishing the exact PID lets it adopt the existing keeper instead of spawning
      // a doomed duplicate on the occupied port and recording that dead child's PID.
      json({ ok: inGame, agent, pid: process.pid, ...s, as_of_ms: snapshot.ageMs, tactical_orders: 1, tactical_travel: 1 });
      return;
    }

    if (req.method === 'GET' && path === '/survival-trace') {
      // Bounded cached evidence for living movement failures, using the same
      // collector as postmortems. This sends no game request or movement.
      json({agent,trace:survivalTraceSnapshot(session)});return;
    }
    if (req.method === 'GET' && path === '/scene-capture') {
      json({scene:captureCachedScene(session,autopilot,{provenance:session.replayRecorder?.status()?.provenance??{pending:true}})});return;
    }
    if (req.method === 'GET' && path === '/state') {
      // CACHED BY DEFAULT AND RE-READ ON DEMAND, WITH THE AGE SAID OUT LOUD.
      //
      // The cache exists so a dashboard poll cannot block a character mid-swing, and that
      // is right. But the broker proxies READS here too, and a tool asking what a character
      // is carrying wants an answer about now — the old contract offered only the cache, so
      // the broker's `inventory` and `equipment` tools had to reach for the wire themselves
      // and hit `keeper-backed: pacer is in the keeper process`.
      //
      // `?fresh=1` asks this process — the one that owns the socket — to do the read it is
      // the only thing entitled to do. Everything else still gets the cache, and every
      // answer now carries `as_of_ms` so a caller can tell how old its evidence is rather
      // than assuming it is current.
      // An inventory refresh proves nothing about a body's fine position.
      // Position callers wait for this socket's own ordered room-contents read.
      if(url.searchParams.get('position')==='1'){
        let position=null;
        if(inGame)try{position=await session.confirmFinePosition({timeoutMs:3000});}catch{}
        const snapshot=stateSnapshot({fresh:true});
        json({...snapshot.value,as_of_ms:snapshot.ageMs,fresh:snapshot.refreshed,position_read:position});
        return;
      }
      const wantFresh = url.searchParams.get('fresh') === '1';
      if (wantFresh && inGame) {
        try {
          // WAIT FOR THE READ, NOT FOR AN EVENT. A reply that lands while a keepalive is
          // pending is consumed as the keepalive's and emits no `inventory` event, so waiting
          // on the event alone could time out on a read that had arrived — or return on an
          // `equipment` event from before it. `inventoryAt` moves on every pack read.
          const readBefore = session.client.inventoryAt ?? null;
          await session.pacer.submit('read', () => session.client.requestInventory());
          const until = Date.now() + 3000;
          while (Date.now() < until && (session.client.inventoryAt ?? null) === readBefore) {
            await session.client.waitFor({ kinds: ['inventory', 'equipment'],
                                           timeoutMs: Math.max(50, Math.min(250, until - Date.now())) })
                       .catch(() => null);
          }
        } catch { /* a refused read still answers from the cache below */ }
        const fresh = stateSnapshot({ fresh: true });
        json({ ...fresh.value, as_of_ms: fresh.ageMs, fresh: fresh.refreshed });
        return;
      }
      const snapshot = stateSnapshot();
      json({ ...snapshot.value, as_of_ms: snapshot.ageMs, fresh: snapshot.refreshed });
      return;
    }

    // THE HALF OF THE PROXY THAT WAS NEVER BUILT.
    //
    // `KeeperProxy` in m59-broker.mjs forwards every mutating tool here as
    // POST /action {name, args} — walk, fight, travel, cancel, pass. This endpoint did not
    // exist, so a broker holding keeper processes could READ a character and not MOVE one.
    // Measured: twenty-one of twenty-one travels refused, and the fleet could only be driven
    // by falling back to in-process keepers, which is the arrangement whose event-loop p99
    // is thirty times worse.
    //
    // The keeper is the right place for this. It holds the real Session, the real World and
    // the real geometry; the broker holds a cached snapshot. So an order arrives here as a
    // name and is executed by the thing that owns the body.
    //
    // ACTION COORDINATES. Square destinations are 1-based KOD coordinates in public
    // (col,row) order. walk_fine and step_fine carry protocol/KOD (x,y), 64 units per
    // square, and stride uses that same unit. Geometry checks below intentionally swap
    // public (col,row) into RoomGeometry's positional (row,col) convention.
    if (req.method === 'POST' && path === '/action') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let ask;
      try { ask = JSON.parse(body || '{}'); }
      catch (e) { json({ error: `unparseable action: ${e.message}` }, 400); return; }
      // Before anything is executed, and before `inGame` — a stranger's order must not even
      // learn whether this character is logged in.
      if (!requireAddressedWrite(req, ask)) return;
      const name = String(ask?.name ?? '');
      const args = ask?.args ?? {};
      if (name === 'combat' || name === 'combat_order') { try {
        const result = session.combat.issue(args);
        if (result.accepted && session.combat.active && errandHold) releaseKeeper('combat override accepted', errandHold.token);
        json(result);
      }
        catch (e) { json({ error: e.message }, 409); } return; }
      if(name==='delivery_notice'){try{if(args.notice?.recipient!==agent)throw Error('delivery notice recipient mismatch');json(receiveDeliveryNotice(session,args.notice));}catch(e){json({error:e.message},400);}return;}
      if (!inGame) { json({ error: `${agent}: not in game` }, 409); return; }
      // LED BY A PERSON: nobody else's order moves this body, whichever door it came by (docs/m59-ally-orders.md).
      const led = LED_ACTIONS.has(name) ? ledByCommander(args.commander_by) : null;
      if (led) { json({ error: led, code: 'commander' }, 409); return; }
      try {
        await session.runCommand(async () => {
        switch (name) {
          case 'delivery_cache_drop': {json(await executeDeliveryCacheDrop(session,autopilot,args));return;}
          case 'reagent_coop': {
            json(reagentCoopCommand(autopilot, session, args, fleetName));
            return;
          }
          case 'rts_tactical_intent': {
            json(await startTacticalJob(session, autopilot, args,
              // A journey changes rooms: its lease, server and faculties are rechecked before every
              // packet, its room only at the start (checkTacticalBinding).
              packet => requireKeeperRtsAuthority(args.action === 'travel'
                ? { ...args, room: session.world?.room?.num, room_object_id: session.client?.room?.id } : args, packet)));
            return;
          }
          // Whoever leads this bot answers a trade offered to it, or turns it (m59-ally-act.mjs). In this process, so
          // that the offer cannot change between the look and the answer.
          case 'ally_act': {
            json(await allyKeeperAct(args, { client: session.client, submit: (kind, fn) => session.pacer.submit(kind, fn),
              check: () => requireKeeperRtsAuthority({ ...args, room: session.world?.room?.num }, args.op) }));
            return;
          }
          case 'rts_tactical_status': {
            if (String(args.server_host).toLowerCase() !== String(credHost).toLowerCase() ||
                Number(args.server_port) !== Number(credPort))
              throw new Error('tactical status server mismatch');
            json(tacticalJobStatus(session.job, args, Date.now(), session));
            return;
          }
          case 'rts_move_intent': {
            const c = requireKeeperRtsAuthority(args, 'move-intent'); requireNotToCover(session, 'move-intent');
            const col = Number(args.col), row = Number(args.row);
            if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row)) {
              json({ error: 'move intent destination must be an integer col/row square' }, 400);
              return;
            }
            const geometry = session.world?.geometry;
            if (!geometry || row < 1 || row > geometry.rows || col < 1 || col > geometry.cols ||
                !geometry.standable(row, col)) {
              json({ error: `move intent destination ${col},${row} is outside the walkable room floor` }, 409);
              return;
            }
            const controlToken = String(args.control_token ?? '');
            const leaseToken = String(args.lease_token ?? '');
            const maxSteps = Math.max(1, Math.min(400, Math.trunc(Number(args.max_steps ?? 120))));
            // `retarget`: the same commander aims his own running walk somewhere else. The old one ends at its
            // next packet and the new one starts from there, so a follower turns without standing still first.
            const old = session.job;
            // Is the old aim on the way to the new one, it is not even cut short: a leg pays its walking time before
            // it is sent, so ending it gives that time away. The walk goes on from its first aim to the next.
            if (args.retarget === true && walkOnTo(old, { col, row, room: Number(args.room), leaseToken, me: session.client?.self })) {
              old.label = `move to ${col},${row} in room ${Number(args.room)}`;
              json({ accepted: true, extended: true, order_id: old.tacticalId, started_at: old.startedAt, destination: { col, row }, max_steps: maxSteps });
              return;
            }
            // A journey of the same lease too: the follower who has come into his leader's room walks up to him.
            if (args.retarget === true && old && !old.done && ['move', 'travel'].includes(old.kind) && old.leaseToken === leaseToken) {
              endOwnWalk(session, autopilot, old.controlToken, 'RTS walk aimed at a newer square',
                                     { origin: moveOrigin(args.origin ?? null, { source: 'operator', name: 'rts_controller' }) });
              await Promise.race([old.promise.catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
              requireKeeperRtsAuthority(args, 'move-intent');
            }
            const course = { to: { col, row }, room: Number(args.room), over: false };
            const job = session.startJob('move',
              `move to ${col},${row} in room ${Number(args.room)}`,
              movementGeneration => walkCourse(course, to => session.walkTo(to.col, to.row, {
                maxSteps, hardCap: 400, movementGeneration, controlToken,
                beforeMutation: (packet, detail) => {
                  requireKeeperRtsAuthority(args, packet);
                  giveWayToKeeper(session, autopilot, controlToken, packet);
                  if (keeperRtsCancelled(controlToken))
                    throw new Error(`RTS ${packet} cancelled before mutation`);
                  const next = rtsStepSquare(detail);
                  if (!next) throw new Error(`RTS ${packet} has no exact next-step square`);
                  const liveGeometry = session.world?.geometry;
                  if (!liveGeometry || next.row < 1 || next.row > liveGeometry.rows ||
                      next.col < 1 || next.col > liveGeometry.cols ||
                      !liveGeometry.standable(next.row, next.col))
                    throw new Error(`RTS ${packet} next step ${next.col},${next.row} is not walkable`);
                },
              }), () => session.movementWasCancelled(movementGeneration, controlToken) || Number(session.world?.room?.num) !== course.room),
              { controlToken, leaseToken });
            job.course = course;
            job.tacticalId = controlToken;      // so tactical_status can say how exactly this one ended
            json({ accepted: true, started_at: job.startedAt, destination: { col, row }, max_steps: maxSteps });
            return;
          }
          case 'rts_attack_intent': {
            const c = requireKeeperRtsAuthority(args, 'attack-intent');
            const target = Number(args.target);
            const liveTarget = c.room?.objects?.get?.(target);
            if (!Number.isSafeInteger(target) || !liveTarget || !(liveTarget.flags & OF.ATTACKABLE)) {
              json({ error: `attack target ${target} is absent or not attackable` }, 409);
              return;
            }
            if (liveTarget.flags & OF.PLAYER) {
              json({ error: `RTS attack target ${target} is a player; commander attacks are PvE-only` }, 409);
              return;
            }
            const controlToken = String(args.control_token ?? '');
            const leaseToken = String(args.lease_token ?? '');
            const swings = Math.max(1, Math.min(20, Math.trunc(Number(args.swings ?? 20))));
            const job = session.startJob('attack',
              `attack ${target} in room ${Number(args.room)}`, async () => {
                setIntentTarget(session,{kind:'attack',object_id:target});
                const log = [];
                for (let swing = 1; swing <= swings; swing++) {
                  if (keeperRtsCancelled(controlToken))
                    return { target, swings: log, cancelled: true };
                  const currentClient = requireKeeperRtsAuthority(args, 'attack');
                  const current = currentClient.room?.objects?.get?.(target);
                  if (!current || !(current.flags & OF.ATTACKABLE)) {
                    log.push({ swing, result: 'target is no longer here or attackable' });
                    break;
                  }
                  if (current.flags & OF.PLAYER)
                    throw new Error(`RTS attack refused: target ${target} is now a player`);
                  await session.faceToward(current, {
                    beforePacket: packet => requireKeeperRtsAuthority(args, packet),
                  });
                  const since = c.evSeq;
                  await session.pacer.submit('attack', () => {
                    const packetClient = requireKeeperRtsAuthority(args, 'attack');
                    if (keeperRtsCancelled(controlToken))
                      throw new Error('RTS attack cancelled before mutation');
                    const packetTarget = packetClient.room?.objects?.get?.(target);
                    if (!packetTarget || !(packetTarget.flags & OF.ATTACKABLE) ||
                        (packetTarget.flags & OF.PLAYER))
                      throw new Error(`RTS attack refused: target ${target} is absent, changed, or not PvE-attackable`);
                    if (swings > 1) {
                      const health = packetClient.vitals()?.health;
                      const maximum = health?.max ?? health?.scale_max;
                      const fraction = Number.isFinite(health?.value) &&
                        Number.isFinite(maximum) && maximum > 0 ? health.value / maximum : null;
                      if (!(fraction > 0.35))
                        throw new Error('RTS attack refused: multi-swing health must remain above 35%');
                    }
                    return packetClient.attack(target);
                  }, 1050);
                  const observed = await c.waitFor({ since, timeoutMs: 2500 })
                    .catch(() => ({ events: [] }));
                  log.push({ swing,
                    messages: (observed.events ?? []).filter(event => event.text)
                      .map(event => String(event.text)) });
                  if (!c.room?.objects?.has?.(target)) break;
                }
                return { target, swings: log };
              }, { controlToken, leaseToken });
            json({ accepted: true, started_at: job.startedAt, target, swings });
            return;
          }
          case 'rts_inventory_drop_intent': {
            json(await executeExactDrop(session,args,{authority:()=>requireKeeperRtsAuthority(args,'drop')}));
            return;
          }
          case 'rts_context_intent': {
            const c = requireKeeperRtsAuthority(args, 'context-intent');
            const action = String(args.action ?? '');
            const actions = new Set([
              'stand', 'rest_here', 'recover_here', 'grab_nearby', 'take', 'cast',
              'approach', 'face', 'equip_best', 'wear_best', 'eat_best', 'prepare',
              'item_use', 'item_unuse', 'item_eat', 'safety_on', 'safety_off',
            ]);
            if (!actions.has(action)) { json({ error: `unknown RTS context action ${action}` }, 400); return; }
            const controlToken = String(args.control_token ?? '');
            const leaseToken = String(args.lease_token ?? '');
            const col = Number(args.col), row = Number(args.row);
            const target = Number(args.target), itemId = Number(args.item);
            const targets = action === 'take' ? [target]
              : Array.isArray(args.targets) ? args.targets.map(Number) : [];
            const spellName = String(args.spell ?? '').trim();
            let item = null, itemName = null, spell = null;
            let spellIdentity = null, spellTargetIdentity = null;
            let spellHasTarget = false;

            if (action === 'rest_here' || action === 'recover_here') {
              const geometry = session.world?.geometry;
              if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row) || !geometry ||
                  row < 1 || row > geometry.rows || col < 1 || col > geometry.cols ||
                  !geometry.standable(row, col)) {
                json({ error: `${action} destination ${col},${row} is outside the walkable room floor` }, 409);
                return;
              }
            } else if (action === 'take' || action === 'grab_nearby') {
              if (!targets.length || targets.length > 12 ||
                  targets.some(id => !Number.isSafeInteger(id) || id < 1) ||
                  new Set(targets).size !== targets.length) {
                json({ error: `${action} requires 1-12 unique positive object ids` }, 400);
                return;
              }
              const missing = targets.find(id => {
                const object = c.room?.objects?.get?.(id);
                return !object || !(object.flags & OF.GETTABLE);
              });
              if (missing != null) {
                json({ error: `object ${missing} is absent or no longer gettable` }, 409);
                return;
              }
            } else if (action === 'approach' || action === 'face') {
              const object = c.room?.objects?.get?.(target);
              if (!Number.isSafeInteger(target) || !object ||
                  !Number.isFinite(object.col) || !Number.isFinite(object.row)) {
                json({ error: `target ${target} is no longer perceived` }, 409);
                return;
              }
            } else if (action.startsWith('item_')) {
              item = (c.inventory ?? []).find(value => value.id === itemId) ?? null;
              itemName = item ? c.rsc?.get?.(item.nameRsc) ?? '' : '';
              if (!item || !Number.isSafeInteger(itemId) ||
                  String(args.expected_item_name ?? '') !== itemName) {
                json({ error: `inventory item ${itemId} is absent or changed` }, 409);
                return;
              }
            } else if (action === 'cast') {
              spell = (c.spells ?? []).find(value =>
                String(c.rsc?.get?.(value.nameRsc) ?? '').toLowerCase() === spellName.toLowerCase()) ?? null;
              const observedSpellName = spell ? c.rsc?.get?.(spell.nameRsc) ?? '' : '';
              if (!spell || !spellName || !Number.isSafeInteger(spell.id)) {
                json({ error: `spell not found: ${spellName}` }, 409);
                return;
              }
              // THE SPELL ALLOWLIST WAS RETIRED 2026-09-19 — see the header of
              // m59-rts-safety.mjs for what it was and what was given up. This is the gate that
              // answered 409 "is not classified as safe for RTS casting" for everything except
              // create food, create weapon and blink. What replaces it is the server's own arity,
              // which is packet shape rather than policy.
              spellHasTarget = args.target !== undefined && args.target !== null;
              if (!rtsCastArityOk(Number(spell.numTargets), spellHasTarget)) {
                json({ error: Number(spell.numTargets) === 0
                  ? `${observedSpellName} accepts no target`
                  : `${observedSpellName} needs ${Number(spell.numTargets)} target(s)` }, 409);
                return;
              }
              if (spellHasTarget && (!Number.isSafeInteger(target) || target < 1)) {
                json({ error: 'cast target must be a positive object id' }, 400);
                return;
              }
              const targetObject = !spellHasTarget ? null
                : target === c.selfId ? c.self : c.room?.objects?.get?.(target);
              spellIdentity = {
                id: spell.id, nameRsc: spell.nameRsc, name: observedSpellName,
                targets: Number(spell.numTargets),
              };
              if (targetObject) {
                spellTargetIdentity = {
                  id: targetObject.id, nameRsc: targetObject.nameRsc,
                };
              }
            }

            const guard = (packet, detail = null) => {
              const live = requireKeeperRtsAuthority(args, packet);
              if (keeperRtsCancelled(controlToken))
                throw new Error(`RTS ${packet} cancelled before mutation`);
              if (detail && Number.isSafeInteger(detail.col) && Number.isSafeInteger(detail.row)) {
                const geometry = session.world?.geometry;
                if (!geometry || detail.row < 1 || detail.row > geometry.rows ||
                    detail.col < 1 || detail.col > geometry.cols ||
                    !geometry.standable(detail.row, detail.col))
                  throw new Error(`RTS ${packet} next step ${detail.col},${detail.row} is not walkable`);
              }
              return live;
            };
            const cancelled = () => keeperRtsCancelled(controlToken);
            const label = action === 'stand' ? `stand in room ${Number(args.room)}`
              : action === 'rest_here' ? `rest at ${col},${row} in room ${Number(args.room)}`
              : action === 'recover_here' ? `recover at ${col},${row} in room ${Number(args.room)}`
              : action === 'take' ? `take ${target} in room ${Number(args.room)}`
              : action === 'grab_nearby' ? `grab ${targets.length} nearby item(s)`
              : action === 'approach' || action === 'face' ? `${action} ${target}`
              : action.startsWith('item_') ? `${action.slice(5)} ${itemName}`
              : action === 'cast' ? `cast ${spellName}` : action.replaceAll('_', ' ');
            const job = session.startJob(`context:${action}`, label, async movementGeneration => {
              if (cancelled()) return { cancelled: true };
              if(action==='approach'||action==='take')setIntentTarget(session,{kind:action==='take'?'pickup':'approach',object_id:target});
              if (action === 'stand') {
                await session.pacer.submit('rest', () => { guard('stand'); return c.stand(); });
                return { resting: false };
              }
              if (action === 'rest_here' || action === 'recover_here') {
                const walk = await session.walkTo(col, row, {
                  maxSteps: 120, hardCap: 400, movementGeneration, controlToken,
                  beforeMutation: guard,
                });
                if (!walk.arrived || cancelled())
                  return { walk, resting: false, ...(cancelled() ? { cancelled: true } : {}) };
                if (action === 'rest_here') {
                  await session.pacer.submit('rest', () => { guard('rest'); return c.rest(); });
                  return { walk, resting: true };
                }
                const recovery = await skills.restUntil(session, {
                  health: 0.9, vigor: 0.9, maxSeconds: 120,
                  beforeMutation: guard, beforeCleanup: guard, shouldCancel: cancelled,
                });
                return { walk, recovery };
              }
              if (action === 'take' || action === 'grab_nearby')
                return session.lootFloor({
                  ids: targets, maxItems: Math.min(12, targets.length),
                  movementGeneration, controlToken, shouldCancel: cancelled,
                  stayPut: action === 'grab_nearby',
                  explicitIdsOverride: action !== 'grab_nearby', beforeMutation: guard,
                });
              if (action === 'approach' || action === 'face') {
                let walk = null;
                let object = c.room?.objects?.get?.(target);
                if (action === 'approach') {
                  const me = c.self;
                  const distance = me && object
                    ? Math.hypot(object.col - me.col, object.row - me.row) : Infinity;
                  if (distance > 1.5) {
                    const spot = object ? session.world?.approachSquare?.(object.col, object.row) : null;
                    if (!spot) return { target, in_position: false, reason: 'no reachable adjacent square' };
                    walk = await session.walkTo(spot.col, spot.row, {
                      maxSteps: Math.max(30, Math.min(400, (spot.steps ?? 0) + 10)), hardCap: 400,
                      movementGeneration, controlToken, beforeMutation: guard,
                    });
                  }
                }
                object = c.room?.objects?.get?.(target);
                if (!object) return { target, walk, reason: 'target left the room' };
                const facing = await session.faceToward(object, { beforePacket: guard });
                return { target, walk, facing_degrees: facing };
              }
              const options = { beforeMutation: guard, shouldCancel: cancelled };
              noteOrderedGear(session, () => autopilot.commanderLeads?.() ? autopilot.claims.get('movement').owner : null, action, itemName);
              if (action === 'equip_best') return skills.equipBest(session, options);
              if (action === 'wear_best') return skills.wearBest(session, options);
              if (action === 'eat_best')
                return skills.eat(session, { maxItems: 1, upToVigor: skills.VIGOR_MAX, ...options });
              if (action === 'prepare') {
                const weapon = await skills.equipBest(session, options);
                const armour = cancelled() ? null
                  : await skills.wearBest(session, { ...options, refresh: false });
                return { weapon, armour, ...(cancelled() ? { cancelled: true } : {}) };
              }
              // Off only here, under the lease of whoever commands the body: `guard` has just checked it.
              if (action === 'safety_on' || action === 'safety_off')
                return session.setSafety(action === 'safety_on', guard);
              if (action === 'item_use' || action === 'item_unuse') {
                await session.pacer.submit('use', () => {
                  guard(action === 'item_use' ? 'use' : 'unuse');
                  return action === 'item_use' ? c.use(itemId) : c.unuse(itemId);
                });
                return { item: itemId, name: itemName };
              }
              if (action === 'item_eat') {
                await session.pacer.submit('act', () => { guard('eat'); return c.apply(itemId, c.selfId); }, 1050);
                return { item: itemId, name: itemName };
              }
              // Nobody casts sitting down: the server refuses it, and a called bot was often resting.
              await session.pacer.submit('rest', () => { guard('stand'); return c.stand(); });
              // Nor at somebody behind his back ("You can't see your selected target").
              const aim = spellHasTarget && target !== c.selfId ? c.room?.objects?.get?.(target) : null;
              if (aim) await session.faceToward(aim, { beforePacket: guard });
              const heard = c.evSeq;
              await session.pacer.submit('cast', () => {
                const live = guard('cast');
                const currentSpell = (live.spells ?? []).find(value => value.id === spellIdentity.id);
                const currentName = currentSpell ? live.rsc?.get?.(currentSpell.nameRsc) ?? '' : '';
                // RE-READ INSIDE THE PACER CALLBACK, because the intent and the packet are not
                // the same moment. The retired allowlist was re-checked here too; what remains is
                // the part that was never policy — same spell, same wire arity, same target.
                if (!currentSpell || currentSpell.nameRsc !== spellIdentity.nameRsc ||
                    currentName !== spellIdentity.name ||
                    Number(currentSpell.numTargets) !== spellIdentity.targets)
                  throw new Error(`RTS cast refused: exact spell ${spellIdentity.name} is absent or changed`);
                const currentTarget = !spellHasTarget ? null
                  : target === live.selfId ? live.self : live.room?.objects?.get?.(target);
                if (spellTargetIdentity && (!currentTarget ||
                    currentTarget.id !== spellTargetIdentity.id ||
                    currentTarget.nameRsc !== spellTargetIdentity.nameRsc))
                  throw new Error(`RTS cast refused: exact target ${target} is absent or changed`);
                if (!rtsCastArityOk(spellIdentity.targets, spellHasTarget))
                  throw new Error(`RTS cast refused: ${spellIdentity.name} takes ${spellIdentity.targets} target(s)`);
                if (live.cast(currentSpell.id, spellHasTarget ? [target] : []) === false)
                  throw new Error(`RTS cast refused: ${spellIdentity.name} was vetoed before sending`);
              });
              const no = await listenAfterCast(c, heard, { cancelled, trance: () => session.pacer?.holdStatus?.().active === true });
              return { spell: spellName, ...(Number.isSafeInteger(target) ? { target } : {}), ...(no ? { server_refused: no } : {}) };
            }, { controlToken, leaseToken });
            job.tacticalId = controlToken;
            json({ accepted: true, started_at: job.startedAt, action,
                   ...(['rest_here', 'recover_here'].includes(action)
                     ? { destination: { col, row } } : {}),
                   ...(['take', 'approach', 'face'].includes(action) ? { target } : {}),
                   ...(action === 'grab_nearby' ? { targets } : {}),
                   ...(action === 'cast' ? { spell: spellName } : {}),
                   ...(action.startsWith('item_') ? { item: itemId, name: itemName } : {}) });
            return;
          }
          case 'rts_cancel': {
            const expectedHost = String(args.server_host ?? '').trim().toLowerCase();
            const expectedPort = Number(args.server_port);
            if (String(credHost).trim().toLowerCase() !== expectedHost ||
                Number(credPort) !== expectedPort) {
              json({ error: `RTS cancel server mismatch: keeper is on ${credHost}:${credPort}` }, 409);
              return;
            }
            const job = session.job && !session.job.done ? session.job : null;
            if (!job) { json({ cancelled: false, note: 'no background action is active' }); return; }
            if (!job.controlToken || job.controlToken !== String(args.control_token ?? '')) {
              json({ error: 'control_token does not own the active background action' }, 409);
              return;
            }
            if (!job.leaseToken || job.leaseToken !== String(args.lease_token ?? '')) {
              json({ error: 'lease_token does not own the active background action' }, 409);
              return;
            }
            if (job.kind === 'move' || job.kind === 'travel' || job.kind.startsWith('context:')) {
              json(endOwnWalk(session, autopilot, job.controlToken, 'RTS controller cancellation',
                                          { origin: moveOrigin(args.origin ?? null, { source: 'operator', name: 'rts_controller' }) }));
              return;
            }
            job.cancelled = true;
            job.cancelRequestedAt = Date.now();
            json({ cancelled: true, interrupted: { kind: job.kind, label: job.label },
                   note: 'action will stop before its next paced packet' });
            return;
          }
          case 'travel': {
            // BACKGROUND BY DEFAULT, because a journey outlives any sane HTTP timeout and
            // the caller polls /state to watch it. `travelJob` is the one definition of the
            // job slot and the keeper hold; calling `travel` directly would give this path
            // its own private copy of both, which is the bug the broker's travel tool has
            // a long comment about.
            // "TO THE NODE" IS A ROOM AND A SQUARE. `node: 'peak'` names both; `arrive_at: {row,col}`
            // names the square in an ordinary room destination (m59-crossing-overrides.mjs).
            let named = null;
            if (args.node != null) {
              const { nodeDestination } = await import('./m59-crossing-overrides.mjs');
              named = nodeDestination(args.node);
              if (!named) { json({ error: `no travelable node named "${args.node}"` }, 400); return; }
            }
            const dest = named ? named.room : Number(args.to ?? args.toRoomNum);
            if (!Number.isFinite(dest)) { json({ error: 'travel needs a destination room number' }, 400); return; }
            const rawAt = named?.at ?? args.arrive_at ?? args.arriveAt ?? null;
            const arriveAt = rawAt && Number.isFinite(Number(rawAt.row)) && Number.isFinite(Number(rawAt.col))
              ? { row: Number(rawAt.row), col: Number(rawAt.col) } : null;
            // A HAZARD ROOM NEEDS BOTH THE FLAG AND A REASON. `NEVER_ENTER` entries each
            // carry a kod citation and a post-mortem; overriding one is a decision somebody
            // made, and a decision with no reason attached is indistinguishable from a
            // mistake six weeks later. Refused loudly rather than ignored, so a caller that
            // forgets the reason finds out now and not from a body.
            const allowHazard = args.allow_hazard === true || args.allowHazard === true;
            const hazardWhy = String(args.hazard_why ?? args.hazardWhy ?? '').trim();
            if (allowHazard && !hazardWhy) {
              json({ error: 'allow_hazard needs hazard_why: say why this room is worth entering' }, 400);
              return;
            }
            if (allowHazard) log(`[keeper] ${agent} entering a hazard room on purpose: ${hazardWhy}`);
            // THE MEAL BEFORE A JOURNEY HAPPENS INSIDE THE JOB, NOT BEFORE THIS ANSWER. Autopilot.travel
            // already eats first (eatBeforeTravel), inside the travel job. The extra await that stood here
            // held the HTTP answer until the meal was done — seconds once, up to an overdrive's 30 minutes
            // now — and a caller whose request times out re-issues the journey into itself (Kermit,
            // 2026-09-28: a DUM travel order sat 29.5 min in a pre-journey overdrive).
            const job = session.travelJob(dest, {
              origin: callerOrigin(args),
              where: args.where, maxHops: Number(args.max_hops ?? args.maxHops ?? 25),
              controlToken: args.control_token ?? args.controlToken,
              runErrands: args.run_errands !== false && args.runErrands !== false,
              allowHazard, hazardWhy: hazardWhy || null,
              ...(Array.isArray(args.avoid) && args.avoid.length ? { avoid: args.avoid.map(Number).filter(Number.isFinite) } : {}),
              ...(arriveAt ? { arriveAt } : {}),
            });
            if (args.background === false) { json({ ...(await job.promise), destination: dest }); return; }
            json({ started: true, destination: dest, ordered_by: job.origin ? `${job.origin.source}:${job.origin.name}` : null,
                   note: 'walking now; poll /state — do not re-issue while busy' });
            return;
          }
          case 'walk': {
            const options={...args,...(Array.isArray(args.avoidSquares)?{avoidSquares:new Set(args.avoidSquares)}:{})};
            // THROUGH THE ROOM'S OWN DOORS (m59-navigate.mjs): in a room that is one floor this is
            // `walkTo` exactly; in Castle Victoria and the other split rooms it crosses the internal
            // door or the out-and-back bridge first. `nav: false` asks for the bare walker.
            const r = await asWalkOrder(args, `r${args.row}c${args.col}`,
              () => walkOrNavigate(session, args, options));
            json(r ?? { ok: true });
            return;
          }
          // FIGHT: CLOSE, THEN SWING, AND SAY WHICH HALF FAILED.
          //
          // This case used to be `await session.fight?.(args.target, args)` followed by
          // `json(r ?? { ok: true })`. **`session.fight` is not defined anywhere in this
          // tree**, so the optional call returned undefined and the handler answered
          // `{ok:true}` having done nothing at all — for every character, every time.
          //
          // Measured 2026-09-16 in room 27 with eight orcs in the room and a level-58 body at
          // full health: every combat path reported success and not one landed a blow. An
          // errand that says "go to the cave and kill an orc" completed every leg, sold
          // nothing, and reported two clean laps.
          //
          // The two primitives that DO reach the wire are `walkFine` and `attackRounds`, and
          // the missing piece between them is REACH. At three squares every swing came back
          // "The orc is too far away to hit with a mace" — sixteen times, cheerfully. So this
          // closes first, re-reading the quarry every pass because it moves and because an id
          // is a temporary handle, and it reports `closed` and `engaged` separately: "could
          // not get there" and "got there and missed" are different findings and the caller
          // must be able to tell them apart.
          //
          // KILLED IS READ OFF THE ROOM, NOT OFF THE REPLY. The corpse is the evidence.
          case 'fight': {
            const c = session.client;
            const want = String(args.target ?? '').trim().toLowerCase();
            const swings = Math.max(1, Math.min(Number(args.rounds ?? args.swings ?? 8), 40));
            // A FRACTION, and the whole safety of the verb: one more swing at 15% is a death.
            const abortBelow = args.abort_below == null ? 0.45 : Number(args.abort_below);
            // Two squares, measured rather than assumed: three is already too far for a mace.
            const reach = Number(args.reach ?? 2);
            const closeTries = Math.max(0, Math.min(Number(args.close_tries ?? 6), 20));

            const gap = (a, b) => Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));
            const here = () => [...(c?.room?.objects?.values?.() ?? [])]
              .filter(o => o.id !== c.selfId && o.col != null)
              .map(o => ({ id: o.id, name: String(c.rsc?.get?.(o.nameRsc) ?? ''),
                           is_player: !!((o.flags ?? 0) & 0x0004),
                           col: o.col, row: o.row, x: o.x, y: o.y }));
            const quarry = () => {
              const self = c?.self; if (!self) return null;
              const rows = here().filter(o => !o.is_player)
                .filter(o => !want || o.name.toLowerCase().includes(want))
                .map(o => ({ ...o, d: gap(self, o) }))
                .sort((a, b) => a.d - b.d);
              return rows[0] ?? null;
            };

            let t = quarry();
            if (!t) {
              json({ engaged: false, closed: false, killed: false, swings: 0,
                     why: want ? `nothing here matches "${args.target}"` : 'nothing here to fight',
                     attackable_here: here().filter(o => !o.is_player).map(o => o.name) });
              return;
            }

            // CLOSING IS A PLANNED PATH WALKED IN SHORT HOPS, NOT A STRAIGHT LINE AND NOT A
            // ROOM CROSSING. This is the wedge, and it had two halves.
            //
            // `walkFine` aims at a point and SLIDES along whatever it meets. It is right for a
            // few units of final approach and hopeless across a cave: from r27c19 it moved one
            // square toward a quarry ten away, reported `arrived: undefined`, and left the body
            // where it started.
            //
            // `walkTo` is the room crossing, and room 27's bake holds exactly TWO routes —
            // `57,45>18,30` and its reverse, anchor to anchor. Asked for any other square it
            // heads for an anchor instead: from r27c19 toward r31c29 (south-east) the body
            // walked 39 steps to r18c18, which is the ROW of the `go` anchor at r18c30, and
            // once crossed the room edge entirely. A through-route cannot express "walk over
            // there", and a melee approach is nothing else.
            //
            // The geometry can. `geo.path` is the in-room A* the mover already owns, over the
            // same step mask, and it finds what the bake cannot: 27 steps from the wedge to
            // that orc, 73 to one across the cave, 91 into the far pocket. So plan with it and
            // walk the waypoints in SHORT hops — a two-square `walkTo` reports "walked the
            // proved route" and works, and short legs are what keeps the body on the plan
            // instead of replanning from wherever a slide left it.
            let closed = t.d <= reach;
            const closeLog = [];
            const HOP = Math.max(1, Number(args.hop ?? 3));
            for (let i = 0; i < closeTries && !closed; i++) {
              const self = c?.self;
              if (!self) { closeLog.push({ try: i, why: 'own position unknown' }); break; }
              // SNAPSHOT THE COORDS, NOT THE OBJECT. `c.self` is the live belief and the client
              // mutates it in place, so holding the reference and comparing it afterwards
              // compares a value with itself and reports progress on every pass.
              const was = { row: self.row, col: self.col };
              const geo = session.world?.geometry;
              const plan = geo?.path?.(self.row, self.col, t.row, t.col, {}) ?? null;
              if (!plan?.found || !plan.steps?.length) {
                closeLog.push({ try: i, planned: false, why: plan?.reason ?? 'no path to the quarry' });
                break;
              }
              // Walk to a waypoint a few squares along rather than the whole way: the quarry
              // moves, and re-reading it between hops is what keeps this honest.
              const wp = plan.steps[Math.min(HOP, plan.steps.length) - 1];
              const w = await session.walkTo(wp.col, wp.row, { maxSteps: 30 });
              const again = quarry();
              if (!again) { t = null; break; }
              closeLog.push({ try: i, planned: plan.steps.length, aim: `r${wp.row}c${wp.col}`,
                              arrived: w?.arrived ?? null, reason: w?.reason ?? null, d: again.d });
              // NO PROGRESS IS AN ANSWER. A body that cannot leave its square will otherwise
              // burn every try from the same place; saying so beats timing out.
              const stuck = again.d >= t.d && was.row === c?.self?.row && was.col === c?.self?.col;
              t = again;
              closed = t.d <= reach;
              if (stuck && !closed) { closeLog.push({ try: i, why: 'no ground gained' }); break; }
            }
            if (!t) { json({ engaged: false, closed: false, killed: false, swings: 0,
                             why: 'the quarry left before contact', close_log: closeLog }); return; }
            if (!closed) {
              json({ engaged: false, closed: false, killed: false, swings: 0,
                     target: t.id, target_name: t.name, distance: t.d,
                     why: `could not close: stopped ${t.d} square(s) away and reach is ${reach}`,
                     close_log: closeLog });
              return;
            }

            // FIGHT UNTIL IT IS DEAD, NOT FOR A FIXED NUMBER OF SWINGS.
            //
            // One exchange does not kill an orc, and a loop that swings once per lap is a loop
            // that never earns anything. Measured 2026-09-17: twelve characters engaged over a
            // half-hour farm run and the ledger recorded ZERO kills, because each got a single
            // twelve-round exchange and walked away. By hand the same fight took two exchanges
            // — 25 swings then 4 — and then the orc died.
            //
            // So `rounds` is a budget for the whole fight rather than for one exchange, spent
            // in bursts with the quarry re-read between them: it moves, it can die, and an id
            // is a temporary handle. `abortBelow` still ends it the instant health says so,
            // which is the safety that matters and is checked per swing inside attackRounds.
            // ENGAGED MEANS BLOWS WERE TRADED, NOT THAT WE THOUGHT WE CLOSED.
            //
            // The server answers an out-of-range swing with a sentence — "The orc is too far
            // away to hit with a mace." — and `attackRounds` reports that as messages like any
            // other round. So a fight can spend its whole budget swinging at nothing and come
            // back looking successful. It did: verified 2026-09-17, a character reported the
            // fight step ok, finished on 61/61 with the orc alive, an empty pack and a 0sh
            // sale. That is this repository's oldest trap wearing my code —
            // "attack reports ok on a spoken refusal".
            //
            // So the refusals are counted, and a fight whose every swing was one did not
            // engage. Damage taken is kept as corroboration rather than as the test: a fight
            // can be real and one-sided.
            const OUT_OF_RANGE = /too far away|cannot reach|out of range/i;
            const BURST = 8;
            let spent = 0, lastR = null, killed = false, exchanges = 0;
            let landed = 0, refused = 0;
            // What actually left, across every burst: attackRounds reports each call's own (m59-fight-cadence.mjs).
            const swingAt = []; let turns = 0, polls = 0;
            const hp0 = c?.vitals?.()?.health?.value ?? null;
            while (spent < swings) {
              const take = Math.min(BURST, swings - spent);
              lastR = await session.attackRounds(t.id, take, { abortBelow });
              spent += take; exchanges++;
              swingAt.push(...(lastR?.swing_at ?? [])); turns += lastR?.turns ?? 0; polls += lastR?.polls ?? 0;
              for (const m of (lastR?.messages ?? [])) {
                if (OUT_OF_RANGE.test(String(m))) refused++; else landed++;
              }
              const gone = ![...(c?.room?.objects?.keys?.() ?? [])].some(id => id === t.id);
              if (gone) { killed = true; break; }
              // Health is the other terminator: attackRounds aborts on it, and carrying on
              // would just re-enter a fight it already refused.
              if (lastR?.aborted) break;
              // And so is a server that answered neither the last swing nor a health read (`stale`): every
              // further burst would be that same unanswered question, a second and a half at a time.
              if (lastR?.stale) break;
            }

            // THE CORPSE IS THE POINT, AND SO IS WHAT IT DROPPED. A kill nobody picks up is a
            // farm loop that sells an empty pack, which is exactly what the run measured.
            let loot = null;
            if (killed) {
              try { loot = await session.lootFloor?.({ room: c?.room?.num ?? null }); }
              catch (e) { loot = { error: e.message }; }
            }

            const hp1 = c?.vitals?.()?.health?.value ?? null;
            const traded = landed > 0;
            json({ engaged: traded, closed: true, killed,
                   target: t.id, target_name: t.name, distance: t.d,
                   exchanges, swings_spent: spent, exchanged: landed, out_of_range: refused,
                   damage_taken: hp0 != null && hp1 != null ? hp0 - hp1 : null,
                   close_log: closeLog,
                   looted: (loot?.taken ?? []).map(x => `${x.name}x${x.amount ?? 1}`),
                   why: traded ? undefined
                      : `closed to ${t.d} square(s) but every one of ${refused} swing(s) was ` +
                        `refused as out of range — reach is shorter than the distance reported`,
                   ...(lastR ?? {}),
                   // The last burst's own counts would read as the fight's; these are the fight's. `swings_spent`
                   // is budget consumed, `swings` is attack packets that left, `swing_ms` the mean gap between them.
                   ...swingPace(swingAt), swing_at: undefined, turns, polls });
            return;
          }
          // WHO IS ONLINE. The broker's `who` tool called `c.players()` on the picture client and
          // threw on every keeper-backed character; the request has to be made where the socket
          // is. READ-ONLY by contract: m59-who.mjs sends BP_SEND_PLAYERS and nothing else, and
          // m59-who-test.mjs pins that it never speaks to anybody.
          case 'who': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            json(await readWho(c, { pacer: session.pacer,
                                    timeoutMs: Math.max(500, Math.min(10_000, Number(args.timeout_ms ?? 3000) || 3000)) }));
            return;
          }
          // SPEECH, WHICH THE PROXY COULD NOT DO AT ALL.
          //
          // `c.say is not a function`, measured on the shadow fleet: the broker's emulated
          // client has no `say`, so on a keeper-backed broker — which is every broker now —
          // the `say` tool threw for every character and every channel. Nothing in the fleet
          // could speak, tell, broadcast or answer a question put to it, and the inbox and
          // the chatter both go out through that same tool.
          //
          // It belongs here for the same reason movement does: the socket is here. The
          // broker holds a two-second snapshot and no wire.
          //
          // THE ECHO IS THE RECEIPT. This game confirms nothing — a refusal is a sentence
          // spoken to the room, and a say that goes nowhere looks exactly like one that
          // worked. So this waits briefly for the server to send our own line back and
          // reports whether it did, rather than returning `{ok:true}` for a packet that was
          // merely written to a socket.
          case 'say': {
            const c = session.client;
            const text = String(args.text ?? '');
            if (!text) { json({ error: 'say needs text' }, 400); return; }
            const since = c.evSeq;
            const to = [].concat(args.to ?? []).filter(x => x !== null && x !== undefined);
            if (to.length) {
              // tell/send: object ids, so names are resolved against who is online NOW.
              await session.pacer.submit('read', () => c.players());
              await c.waitFor({ kinds: ['who'], timeoutMs: 3000 });
              const online = [...c.playersOnline.values()];
              const ids = [], unknown = [];
              for (const w of to) {
                const n = Number(w);
                const hit = Number.isFinite(n) && String(w).trim() !== ''
                  ? online.find(p => p.id === n)
                  : online.find(p => p.name && p.name.toLowerCase() === String(w).toLowerCase())
                    ?? online.find(p => p.name && p.name.toLowerCase().includes(String(w).toLowerCase()));
                if (hit) ids.push(hit.id); else unknown.push(w);
              }
              if (!ids.length) {
                json({ spoken: null, unknown, online: online.map(p => ({ id: p.id, name: p.name })),
                       note: 'nobody by that name is logged on, so there was nothing to send to' });
                return;
              }
              const sent = c.evSeq;
              await session.pacer.submit('say', () => c.sayGroup(ids, text));
              const { events } = await c.waitFor({ since: sent, kinds: ['said', 'message'], timeoutMs: 2500 });
              const mine = events.find(e => e.kind === 'said' && e.speaker === c.selfId);
              json({ spoken: text, to: ids.map(id => ({ id, name: c.playersOnline.get(id)?.name })),
                     ...(unknown.length ? { unknown } : {}),
                     echoed: mine ? mine.text : null,
                     messages: events.filter(e => e.text).map(e => e.text) });
              return;
            }
            const kind = Number(args.kind ?? 1);
            // A bare court word said near an NPC who answers it (a fleetscript, the broker's say tool, a bot) is
            // attributed like the keeper's own ask, so its reply is recorded with who asked and where.
            if (kind === 1) session.factionAsker?.noteOutgoing?.(text, { npcInRoom: npc =>
              [...(c.room?.objects?.values?.() ?? [])].some(o => String(c.rsc?.get?.(o.nameRsc) ?? o.name ?? '').toLowerCase().includes(npc.name.toLowerCase())) });
            await session.pacer.submit('say', () => c.say(text, kind));
            const { events } = await c.waitFor({ since, kinds: ['said', 'message'], timeoutMs: 2500 });
            const mine = events.find(e => e.kind === 'said' && e.speaker === c.selfId);
            json({ spoken: text, say_type: kind, echoed: mine ? mine.text : null,
                   messages: events.filter(e => e.text).map(e => e.text) });
            return;
          }
          case 'cancel': {
            // KEEP THE CALLER'S NAME. The broker already sends `why` with every cancel
            // (m59-broker.mjs:2402) and every in-process caller supplies one — the fight-back
            // edict, the flee line, each watchdog rung, a travel guard. This handler threw all
            // of that away and stamped its own name on the ledger, so 62 of the first 310
            // journeys after the 2026-09-05 deploy recorded "the keeper /action endpoint",
            // which says only that the cancel arrived over HTTP.
            //
            // That is the hole `011d288` was written for — "the cancel that left no trace was
            // 75 of 98 lost journeys" — left open on the one path where the reason had been
            // carried the whole way and was discarded at the last step. The operator's question
            // was "who is cancelling, because it is not me", and the ledger could not answer.
            const askedWhy = typeof args.why === 'string' && args.why.trim()
              ? args.why.trim().slice(0, 80)
              : 'the keeper /action endpoint, caller unnamed';
            const origin = callerOrigin(args);
            // AN EXCEPTION-TAGGED JOURNEY IS NOT RECALLED FROM OUTSIDE unless the caller names it (m59-move-origin.mjs).
            const exRefusal = exceptionCancelRefusal(session, args.accept ?? null);
            if (exRefusal) { json(exRefusal); return; }
            const r = autopilot?.cancelJourney
              ? autopilot.cancelJourney(askedWhy, args.control_token, origin)
              : session.cancelMovement?.(args.control_token, askedWhy, { origin });
            json({ cancelled: true, ...(r ?? {}) });
            return;
          }
          case 'loot': {
            const r = await session.lootFloor?.(args);
            json(r ?? { ok: true });
            return;
          }
          case 'node_route': {
            if(args.origin?.source==='fleetscript'&&session.keeperRecoveryTravel){json({arrived:false,reason:'keeper_recovery_trip_active',trip_id:session.keeperRecoveryTravel.id});return;}
            const recovery=currentSurvivalDecision(session),health=session.client?.vitals?.()?.health;
            if(args.origin?.source==='fleetscript'&&health?.value<health?.max&&isActiveRecoveryDecision(recovery)){
              json({arrived:false,reason:'keeper_recovery_active',decision_id:recovery.id});return;
            }
            const {runNodeRoute}=await import('./m59-node-acquire.mjs');
            json(await asWalkOrder(args,'node '+args.node+' '+(args.mode??'meld'),()=>runNodeRoute(session,args)));
            return;
          }
          case 'walk_rail': {
            if(args.origin?.source==='fleetscript'&&session.keeperRecoveryTravel){json({arrived:false,reason:'keeper_recovery_trip_active',trip_id:session.keeperRecoveryTravel.id});return;}
            const recovery=currentSurvivalDecision(session),health=session.client?.vitals?.()?.health;
            if(args.origin?.source==='fleetscript'&&health?.value<health?.max&&isActiveRecoveryDecision(recovery)){
              json({arrived:false,reason:'keeper_recovery_active',decision_id:recovery.id});return;
            }
            const {walkCheckedRail}=await import('./m59-rail-walk.mjs');
            json(await asWalkOrder(args,'checked rail in room '+args.room,()=>walkCheckedRail(session,args)));
            return;
          }
          // PRESS: straight at one point, no slide, no detour, retried until a gate opens (m59-press.mjs).
          case 'press': {
            if(args.origin?.source==='fleetscript'&&session.keeperRecoveryTravel){json({arrived:false,reason:'keeper_recovery_trip_active',trip_id:session.keeperRecoveryTravel.id});return;}
            const recovery=currentSurvivalDecision(session),health=session.client?.vitals?.()?.health;
            if(args.origin?.source==='fleetscript'&&health?.value<health?.max&&isActiveRecoveryDecision(recovery)){
              json({arrived:false,reason:'keeper_recovery_active',decision_id:recovery.id});return;
            }
            const {pressFine}=await import('./m59-press.mjs');
            json(await asWalkOrder(args,'press to '+args.x+','+args.y,()=>pressFine(session,{x:args.x,y:args.y,
              maxMs:args.max_ms??args.maxMs,tickMs:args.tick_ms??args.tickMs,strideKod:args.stride_kod??args.strideKod,
              arriveWithin:args.arrive_within??args.arriveWithin})));
            return;
          }
          case 'ice_node_route': {
            const recovery = currentSurvivalDecision(session);
            const health = session.client?.vitals?.()?.health;
            if (session.keeperRecoveryTravel || health?.value < health?.max && isActiveRecoveryDecision(recovery)) {
              json({ arrived: false, reason: 'keeper_recovery_active' });
              return;
            }
            const { runIceNodeRoute } = await import('./m59-ice-node-route.mjs');
            json(await asWalkOrder(args,'Ice Cave mana node',() => runIceNodeRoute(session,{
              mode:args.mode, maxMs:args.maxMs,
            })));
            return;
          }
          // FINE MOVEMENT, WHICH THE PROXY ANSWERED WITH null AND NOTHING ELSE.
          // `KeeperProxy.walkFine` used to return null without moving. Routes
          // in 579 and 108 rely on footing narrower than a coarse square.
          case 'walk_fine': {
            if(args.origin?.source==='fleetscript'&&session.keeperRecoveryTravel){json({arrived:false,reason:'keeper_recovery_trip_active',trip_id:session.keeperRecoveryTravel.id});return;}
            const recovery=currentSurvivalDecision(session),health=session.client?.vitals?.()?.health;
            if(args.origin?.source==='fleetscript'&&health?.value<health?.max&&isActiveRecoveryDecision(recovery)){
              json({arrived:false,reason:'keeper_recovery_active',decision_id:recovery.id});return;
            }
            // EVERY OPTION THIS FORWARDS HAS TO BE NAMED HERE, and one that is not is dropped
            // in silence — the proxy spreads `...opts` over the request and this end picks
            // fields out by hand. `holdShelf` was added to `walkFine` and passed by the
            // broker, and would have arrived, been ignored, and left the caller believing a
            // guard was on that was not.
            const r = await asWalkOrder(args, `x${args.x},y${args.y} (kod)`, () => session.walkFine(Number(args.x), Number(args.y), {
              maxSteps: Number(args.max_steps ?? args.maxSteps ?? 60),
              avoidSquares:Array.isArray(args.avoidSquares)?new Set(args.avoidSquares):args.avoidSquares,
              stride: args.stride != null ? Number(args.stride) : undefined,
              holdShelf: (args.hold_shelf ?? args.holdShelf) === true,
              exactArrival: (args.exact_arrival ?? args.exactArrival) === true,
              // HOW CLOSE COUNTS AS THERE, in kod units. The default is 40 — SIX HUNDRED AND
              // FORTY client units, near enough two thirds of a square — which is right for
              // walking somewhere and hopelessly coarse for standing on a take-off. Measured:
              // a line-up before jump 1 reported arrival 590 units short, the jump fired from
              // a square and a half off the declared point, and the body did not move.
              ...(args.arrive_within != null || args.arriveWithin != null
                  ? { arriveWithin: Number(args.arrive_within ?? args.arriveWithin) } : {}),
              controlToken: args.control_token ?? args.controlToken,
            }));
            json(r ?? { ok: true });
            return;
          }
          case 'step_fine': {
            const r = await session.stepFine(Number(args.x), Number(args.y));
            json(r ?? { ok: true });
            return;
          }
          // AND THE SURVIVAL VERBS. Same failure, higher stakes: `rest` and
          // `escapeUnderworld` were also `Promise.resolve(null)`, so a keeper-backed
          // character asked to recover did nothing and said it was fine.
          case 'rest': {
            const targets=skills.normalizeRestTargets(args);
            const maxSeconds = Math.max(5, Math.min(300,
              Number(args.max_seconds ?? args.maxSeconds ?? 90) || 90));
            const r = await skills.restUntil(session, {...targets,maxSeconds});
            json(r);
            return;
          }
          // THE SOCKET IS HERE, SO THE PACKET HAS TO BE SENT FROM HERE.
          //
          // `requestRescue` is a plain BP_USERCOMMAND and it lives on M59Client. The broker's
          // `rescue` tool called it on whatever `session.need()` returned — which for a
          // keeper-backed character is a KeeperProxy shim, and that shim had no such method.
          // So the tool threw `c.requestRescue is not a function` for EVERY character on this
          // fleet, since all of them are keeper-backed. Not a degraded answer: a TypeError.
          //
          // Nothing is verified here on purpose. The teleport is delayed 15s plus a random
          // 5-10s (rescue.kod:94-112, settings.kod:91), which is far longer than an action
          // round trip, so this reports that the request went out and the CALLER reads the
          // room back afterwards. Claiming otherwise would be inventing an answer.
          case 'rescue': {
            // Through the pacer, like every other packet this process sends — the broker used
            // to do this with its own `move` pacer and that pacer now lives here.
            await session.pacer.submit('move', () => c.requestRescue());
            json({ op: 'rescue', sent: true, seq: c.evSeq,
                   note: 'the teleport is delayed 15-25s and lands at the guild hall, the ' +
                         'hometown, or a region default — read the room back, do not trust this' });
            break;
          }

          // THE SAME BUG AS `rescue` ABOVE, ONE PACKET OVER, AND IT HAD SILENCED THE WHOLE FLEET.
          //
          // `setDescription` is a BP_CHANGE_DESCRIPTION (126) and it lives on M59Client, so it
          // is here and nowhere else. The broker's describe tool called it on `session.need()`,
          // which for a keeper-backed character is a KeeperProxy shim with no such method — so
          // `m59-describe.mjs --set` answered `c.setDescription is not a function` for every one
          // of the twenty-three, and had done since the fleet moved to keeper processes. The
          // descriptions on the board are all from before that move, which is why they read as
          // current while nothing could change one.
          //
          // Measured 2026-09-17, setting Loial's desk advertisement.
          //
          // VERIFIED BY READING IT BACK, NOT BY THE SEND. A description REPLACES the look text
          // (player.kod:1521) and the server acknowledges nothing, so "the packet went out" is
          // not evidence. The caller re-looks; this reports only what it did.
          case 'describe': {
            const text = String(args.text ?? args.description ?? '');
            // AN EMPTY STRING IS A REAL REQUEST — it is how a description is CLEARED, and
            // clearing is not the same as restoring the default prose. Refusing it here would
            // make `--clear` silently do nothing, which is the failure this whole block is about.
            await session.pacer.submit('describe', () => c.setDescription(text));
            json({ op: 'describe', sent: true, seq: c.evSeq, length: text.length,
                   note: 'the server acknowledges nothing — a description REPLACES the look ' +
                         'text, so read the character back rather than trusting this' });
            break;
          }

          case 'escape_underworld': {
            // The socket and live World belong to this keeper process. Calling an
            // optional Session method used to return {ok:true} even though Session has
            // no such method, leaving the character in the Underworld. Use the proven
            // survival implementation directly and report its actual room-changing
            // verdict; callers must still require `left:true`.
            const r = await skills.escapeUnderworld(session, {
              city: args.city ?? null,
              nearestTo: args.nearest_to ?? args.nearestTo ?? null,
              maxSeconds: Math.max(5, Math.min(300,
                Number(args.max_seconds ?? args.maxSeconds ?? 180) || 180)),
              allowRip: args.allow_rip ?? args.allowRip ?? true,
            });
            json(r);
            return;
          }
          case 'face': {
            const r = await session.faceToward?.(args.target ?? args, {});
            json(r ?? { ok: true });
            return;
          }
          // A JUMP NEEDS THE GEOMETRY, AND ONLY THIS PROCESS HAS IT.
          //
          // The broker's `jump` tool asks `s.world.geometry.declaredFallJumps(...)` and the
          // proxy's world has `geometry: null` on purpose — it holds a two-second-old
          // snapshot, not a World. So every jump on a keeper-backed broker answered
          // "no geometry for this room", which is true and unhelpful: the geometry is here.
          //
          // Same shape as `route`, which is already handled this way for the same reason.
          case 'jump': {
            if(args.origin?.source==='fleetscript'&&session.keeperRecoveryTravel){json({jumped:false,arrived:false,reason:'keeper_recovery_trip_active',trip_id:session.keeperRecoveryTravel.id});return;}
            const geo = session.world?.geometry;
            if (!geo?.declaredFallJumps) { json({ error: 'no geometry for this room' }, 409); return; }
            const me = session.client?.self;
            if (!me) { json({ error: 'own position unknown' }, 409); return; }
            const toRow = Number(args.to_row ?? args.toRow);
            const toCol = Number(args.to_col ?? args.toCol);
            // THE TAKE-OFF IS A LEDGE, NOT A SQUARE, AND ARRIVING ONE SQUARE SHORT IS NORMAL.
            //
            // This asked `declaredFallJumps(me.row, me.col)` for the body's EXACT square. The
            // broker's copy of the same verb has always allowed a one-square neighbourhood,
            // deliberately — you must leave from the ledge and the ledge is narrow, but where
            // on it you end up after a walk is not something a walk guarantees. Measured: a
            // character walked the whole Ancient Place spiral to the take-off, stopped at
            // r41c33 instead of r40c33, and was refused with `declared_here: []` while the
            // declaration sat one square north.
            //
            // AND THE FLOOR IS WHAT KEEPS IT HONEST. One square either way is "the same jump,
            // a step to the left" only if it is on the SAME SHELF; r40c33 spans 3520 to 10880
            // and the two halves are different places. Where the operator gave fine points
            // they say which shelf, because they were read off somebody making the jump.
            let match = null, from = { row: me.row, col: me.col };
            const declaredHere = geo.declaredFallJumps(me.row, me.col) ?? [];
            // CLIENT UNITS IN, ALWAYS. `me.x`/`me.y` are kod PROTOCOL units and
            // `floorBaseAtClient` wants client ones — 16 to a kod unit with a +64 origin. Feeding
            // it protocol coordinates does not fail, it answers about a completely different
            // part of the room: the body was standing on the 8640 ledge and this reported 3520,
            // so the shelf guard refused a jump it had already found (`declared_here: ["40,32"]`).
            // A wrong coordinate space is not an error, it is a confident wrong answer.
            const toClient = v => (v - 64) * 16;
            const floorClient = (x, y) => {
              try { return geo.floorBaseAtClient(x, y); } catch { return null; }
            };
            const myFloor = floorClient(toClient(me.x), toClient(me.y)) ??
              (() => { try { const p = geo.standPoint(me.row, me.col); return p ? floorClient(p.x, p.y) : null; }
                       catch { return null; } })();
            const raw = (() => { try { return fallJumpsIn(Number(session.world?.room?.num ?? NaN)) ?? []; }
                                 catch { return []; } })();
            const shelfOk = (row, col) => {
              const d = raw.find(x => x?.from && x.from_fine &&
                Number(x.from.row) === row && Number(x.from.col) === col);
              if (!d || myFloor == null) return true;          // nothing declared: do not invent a refusal
              const h = floorClient(d.from_fine.x, d.from_fine.y);
              return h == null || Math.abs(h - myFloor) <= 64;
            };
            const candidates=[];
            for (let r0 = me.row - 1; r0 <= me.row + 1; r0++)
              for (let c0 = me.col - 1; c0 <= me.col + 1; c0++) {
                if(!shelfOk(r0,c0))continue;
                for(const hit of geo.declaredFallJumps(r0,c0)??[])
                  if(Math.abs(hit.row-toRow)<=2&&Math.abs(hit.col-toCol)<=2)
                    candidates.push({from:{row:r0,col:c0},to:hit});
              }
            const selected=selectDeclaredFall(candidates,{from:{row:me.row,col:me.col},to:{row:toRow,col:toCol}});
            if(selected){match=selected.to;from=selected.from;}
            if (!match) {
              // A DECLARED JUMP THAT IS NOT A FALL RIGHT NOW. The geometry here carries the live
              // sector heights, so with Brax's lift down `declaredFallJumps` (correctly) does not
              // offer the north ledge -- it is uphill. Say WHY, by name, rather than "no such jump".
              const waiting = declaredJumpNear(Number(session.world?.room?.num ?? NaN), { row: me.row, col: me.col }, { row: toRow, col: toCol });
              const pre = waiting ? livePreconditionState(waiting, session.client?.room?.sectorHeights ?? null) : null;
              if (pre && pre.ok !== true) {
                json({ jumped: false, arrived: false, reason: pre.reason, precondition: pre });
                return;
              }
              json({ jumped: false,
                     reason: `no declared fall-jump from ${me.row},${me.col} to ${toRow},${toCol}`,
                     declared_here: declaredHere.map(j => j.row + ',' + j.col),
                     my_floor: myFloor });
              return;
            }
            // A JUMP THAT DID NOT MOVE THE BODY IS NOT A JUMP.
            //
            // This reported `jumped: true` whenever `step` returned at all, and a caller
            // reasonably read that as "you are on the far side now". Measured on the Ancient
            // Place: a character that had climbed the whole spiral fired jump 1 from one
            // square off the take-off, did not move an inch, was told JUMPED, and its runner
            // walked on along the post-jump route — off the ledge it was still standing on,
            // into the valley. `arrived` was already here and already false; nothing looked at
            // it because `jumped` said otherwise.
            const before = { row: me.row, col: me.col };
            // AIM AT THE DECLARED LANDING POINT, NOT THE MIDDLE OF ITS SQUARE. See `step`:
            // r40c32 spans 3200..10880 and its centre is the gully. The operator's `to_fine`
            // is the shelf.
            const land = raw.find(x => x?.from&&x?.to&&Number(x.from.row)===from.row&&Number(x.from.col)===from.col&&
              Number(x.to.row) === Number(match.row) && Number(x.to.col) === Number(match.col));
            const move=declaredJumpMoveOptions(land,session.client?.vitals?.()?.vigor?.value);
            if(!move.ok){json({jumped:false,arrived:false,reason:move.reason});return;}
            await asWalkOrder(args, 'declared jump to r'+toRow+'c'+toCol, async()=>{
            const posture=await prepareDeclaredJump(session);
            if(!posture.ok){json({jumped:false,arrived:false,...posture});return;}
            const r = await session.step(toCol, toRow, move.options);
            const now = session.client?.self;
            const moved = !!now && (now.row !== before.row || now.col !== before.col);
            json({ jumped: moved, asked: { row: toRow, col: toCol },
                   from: before, aimed_at_fine: !!land?.to_fine,
                   landed: now ? { row: now.row, col: now.col } : null,
                   arrived: !!now && now.row === toRow && now.col === toCol,
                   ...(moved ? {} : { reason: r?.reason?`declared jump refused: ${r.reason}${r.detail?': '+r.detail:''}`:'declared jump landing not observed' }),
                   ...(r?.precondition ? { precondition: r.precondition } : {}),
                   mover: r ?? null });
            });
            return;
          }
          // SWING AT SOMETHING. The broker's `fight` calls `Session.attackRounds`, and a
          // keeper-backed session is a KeeperProxy which did not have it — so `fight` died
          // with `s.attackRounds is not a function` and `attack`, which drives the wire
          // through `c.attack()`, was talking to a proxy client with no socket. Both are the
          // same shape as `sell_all`: the CLIENT is here, so the swinging is here.
          //
          // Measured 2026-09-04: a character that had climbed the whole Ancient Place spiral
          // could not clear the orc standing on the stairs, because neither combat verb
          // reached the body. A climb that cannot defend its own route is not an unattended
          // climb.
          // A SHORT HOP IS A STEP THE WALKER CANNOT SPELL, NOT A JUMP.
          //
          // The operator, 2026-09-04, having lept r37c33 -> r36c34 around a character standing
          // in the way: "the distance you fall while running across in that square is less than
          // the step-height for such a short run/drop". That is the whole rule. A declared jump
          // is a CLIFF — it needs somebody to have walked it because no model can be trusted
          // about that drop. A hop of a square or so, whose landing is within MAX_STEP_HEIGHT
          // of where it left, is not a claim about a cliff at all; it is the ordinary step the
          // walker refuses only because leaving the floor for an instant is not something
          // `slide` can express.
          //
          // WHY IT EXISTS: monster collision is height-agnostic, so anything standing on a
          // ledge is a wall to a walk — and three runs of the Ancient Place climb stalled on
          // one orc. Going around it in the air is what a person does.
          //
          // THE GUARD MUST STAND ASIDE FOR EXACTLY THIS MOVE, which is the interesting part.
          // `holdShelf` refuses any step whose landing leaves the shelf, and a hop leaves the
          // floor by construction. So the hop is NOT walked: it goes through `step(fall:true)`,
          // which has no shelf guard, and the safety is arithmetic instead —
          //
          //   * the landing must be within MAX_STEP_HEIGHT of the take-off, both read as the
          //     highest floor under the body's footprint. That is what makes it a step.
          //   * it must be SHORT. Past a square and a half this stops being a step the walker
          //     could not spell and starts being a cliff somebody should have walked first.
          //   * and the landing must have floor under it at all.
          //
          // Anything failing those is refused and told to use a declared jump.
          case 'short_hop': {
            const geo = session.world?.geometry;
            if (!geo) { json({ error: 'no geometry for this room' }, 409); return; }
            const me = session.client?.self;
            if (!me) { json({ error: 'own position unknown' }, 409); return; }
            const toRow = Number(args.to_row ?? args.toRow), toCol = Number(args.to_col ?? args.toCol);
            const KOD = 64, RAD = 15, MAX_STEP_KOD = 24;      // 384 client units
            const toClient = v => (v - 64) * 16;
            const floorAt = (px, py) => {
              let best = null;
              for (const dx of [-RAD, 0, RAD]) for (const dy of [-RAD, 0, RAD]) {
                try {
                  const cx = toClient(px + dx), cy = toClient(py + dy);
                  const leaf = geo.leafAtClient(cx, cy);
                  const h = leaf?.sector ? geo.floorBaseAtClient(cx, cy, leaf) : null;
                  if (h != null && (best == null || h > best)) best = h;
                } catch { /* keep looking */ }
              }
              return best;
            };
            // Aim at the point given, or the middle of the square asked for.
            const aimX = args.x != null ? Number(args.x) : toCol * KOD + 32;
            const aimY = args.y != null ? Number(args.y) : toRow * KOD + 32;
            const hFrom = floorAt(me.x, me.y), hTo = floorAt(aimX, aimY);
            const span = Math.hypot(aimX - me.x, aimY - me.y) / KOD;   // squares
            const maxSpan = Number(args.max_squares ?? 1.6);
            if (hTo == null) {
              json({ hopped: false, reason: 'nothing to land on there' }); return;
            }
            if (span > maxSpan) {
              json({ hopped: false, reason: `${span.toFixed(2)} squares is too far for a hop ` +
                     `(limit ${maxSpan}). A drop this long is a cliff — declare it as a fall-jump ` +
                     `and use \`jump\`.` }); return;
            }
            if (hFrom != null && Math.abs(hFrom - hTo) > MAX_STEP_KOD * 16) {
              json({ hopped: false, from_floor: hFrom, to_floor: hTo,
                     reason: `${hFrom} -> ${hTo} is ${Math.abs(hFrom - hTo)} units, past a step ` +
                     `(${MAX_STEP_KOD * 16}). That is a fall, not a hop — it needs a declaration.` });
              return;
            }
            const before = { row: me.row, col: me.col, x: me.x, y: me.y };
            const r = await session.step(toCol, toRow, { fall: true, aimX, aimY });
            // A FALL IS CONFIRMED BY THE SERVER, NOT BY THE REPLY — the same lesson the jump
            // verb paid for. The mover answers `predicted: true` and the body is still on the
            // take-off if you read it at once; a moment later it is on the landing. 1200ms was
            // not enough and reported a hop that worked as one that bounced back.
            await new Promise(res => setTimeout(res, 2500));
            const now = session.client?.self;
            const moved = !!now && (now.x !== before.x || now.y !== before.y);
            json({ hopped: moved, from: before, asked: { row: toRow, col: toCol, x: aimX, y: aimY },
                   from_floor: hFrom, to_floor: hTo, span_squares: Number(span.toFixed(2)),
                   landed: now ? { row: now.row, col: now.col, x: now.x, y: now.y } : null,
                   landed_floor: now ? floorAt(now.x, now.y) : null,
                   ...(moved ? {} : { reason: 'the hop was sent and the body did not move' }),
                   mover: r ?? null });
            return;
          }
          case 'attack_rounds': {
            const targetId = Number(args.target_id ?? args.targetId);
            if (!Number.isFinite(targetId)) { json({ error: 'attack_rounds needs a target_id' }, 400); return; }
            const swings = Math.max(1, Math.min(Number(args.swings ?? 4), 20));
            // `abort_below` is a health FRACTION and it is the whole safety of this verb:
            // one more swing at 15% is how a character dies mid-round.
            const abortBelow = args.abort_below == null ? null : Number(args.abort_below);
            try {
              const r = await session.attackRounds(targetId, swings, { abortBelow });
              json(r ?? { swings: 0 });
            } catch (e) { json({ error: e.message }, 500); }
            return;
          }
          case 'sell_one': {
            const item = args.item && typeof args.item === 'object'
              ? { id: Number(args.item.id), amount: args.item.amount }
              : { id: Number(args.item) };
            if (!Number.isFinite(item.id)) { json({ error: 'sell_one needs an item id' }, 400); return; }
            const expectedPrice = args.expected_price ?? null;
            if (expectedPrice !== null && (!Number.isSafeInteger(expectedPrice) || expectedPrice <= 0)) {
              json({ error: 'sell_one expected_price must be a positive integer' }, 400);
              return;
            }
            const merchant = session.client?.room?.objects?.get(Number(args.merchant));
            if (!(merchant?.flags & OF.BUYABLE) || (merchant.flags & OF.PLAYER)) {
              json({ error: 'sell_one needs a merchant in this room' }, 400);
              return;
            }
            try {
              const job = session.startJob('commerce:sell', `sell to ${merchant.id}`, async () => {
                const loop = session._tickLoop, wasFrozen = loop?._frozen;
                if (loop) loop._frozen = true;
                try { return await session.sellOne(merchant.id, item, args.confirm === true, { expectedPrice }); }
                finally { if (loop) loop._frozen = wasFrozen; }
              });
              const r = await job.promise;
              json(r ?? { sold: false });
            } catch (e) { json({ error: e.message }, 500); }
            return;
          }
          case 'confirm_position': {
            const r = await session.confirmPosition?.();
            json({ confirmed: r ?? false });
            return;
          }
          case 'stand': {
            const r = await session.standBeforeGo?.(args);
            json(r ?? { ok: true });
            return;
          }
          case 'operate_door': {
            const r=await asWalkOrder(args,'operate room door',()=>session.openOperableDoor({targets:args.targets??null}));
            json(r);return;
          }
          case 'raw_go': {
            // The bare GO, at the square the character is standing on. Distinct from the
            // 'go' action above, which resolves an exit and calls leaveViaAny.
            const r = await session.rawGo?.(args);
            json(r ?? { ok: true });
            return;
          }
          case 'pass': {
            const r = await autopilot?.pass?.();
            json({ passed: true, ...(r ?? {}) });
            return;
          }
          // A ROUTE IS A QUESTION, NOT AN ORDER, but it belongs here for the same reason:
          // only this process has the live World that can answer it.
          case 'route': {
            const dest = Number(args.to ?? args.toRoomNum);
            json(session.world?.route?.(dest) ?? { found: false, reason: 'no world' });
            return;
          }
          // STAND STILL WHILE SOMEBODY ELSE DRIVES. See holdKeeper above for why this is
          // here rather than in the broker, and why the tick driver is held a different
          // way from the goap one.
          case 'stationary_trade_hold': { json(holdStationaryTrade(session, String(args.why??'stationary exchange'), Number(args.max_ms??20000), args.token??null)); return; }
          case 'stationary_trade_release': { json(releaseStationaryTrade(session,args.token)); return; }
          case 'hold': {
            json(holdKeeper(String(args.why ?? 'an errand owns this character'),
                            Math.max(5000, Math.min(Number(args.max_ms ?? 180000), 900000)),
                            args.token ?? null));
            return;
          }
          case 'retire_pack_blocked_journey': {
            json(autopilot?.retirePackBlockedJourney(Number(args.to), callerOrigin(args), args.since) ?? { retired: false });
            return;
          }
          case 'release': {
            json(releaseKeeper(String(args.why ?? 'errand finished'), args.token ?? null));
            return;
          }
          case 'hold_status': { json({ hold: holdReport() }); return; }
          // TAKE NAMED ITEMS OUT OF THE HALL'S CHESTS for an errand standing in 714. The passage
          // and the chest reads live in the Autopilot (reachHallChests), so the door is opened
          // the one way that has been measured to work; see Autopilot.hallWithdraw.
          case 'hall_post': {
            if (typeof autopilot?.hallPostTo !== 'function') {
              json({ error: 'this keeper has no hall post' }, 409); return;
            }
            json(await autopilot.hallPostTo(String(args.where ?? ''))
              .catch(e => ({ ok: false, why: e?.message ?? String(e) })));
            return;
          }
          case 'hall_move': {
            if (typeof autopilot?.hallMove !== 'function') { json({ error: 'this keeper has no hall move' }, 409); return; }
            json(await autopilot.hallMove(Array.isArray(args.moves) ? args.moves : []));
            return;
          }
          // RIDE THE FLEET'S CHALICE TO THE GUILD HALL NOW, outside a town trip. The same stage
          // machine and the same ticket as a town trip's ride; m59-chalice-ride.mjs has the
          // refusals and why survival stays here. Answers when it has landed or refused.
          case 'chalice_ride': {
            if (typeof autopilot?.chaliceRideNow !== 'function') {
              json({ ok: false, landed: false, refused: 'off', why: 'this keeper has no chalice ride' }, 409); return;
            }
            json(await autopilot.chaliceRideNow(args)
              .catch(e => ({ ok: false, landed: false, refused: 'error', why: e?.message ?? String(e) })));
            return;
          }
          case 'hall_withdraw': {
            if (typeof autopilot?.hallWithdraw !== 'function') {
              json({ error: 'this keeper has no hall withdrawal' }, 409); return;
            }
            const wants = Array.isArray(args.wants) ? args.wants : [];
            json(await autopilot.hallWithdraw(wants, { stash: Array.isArray(args.stash) ? args.stash : null,
                                                       deposit: Array.isArray(args.deposit) ? args.deposit : null,
                                                       chestIdsAsOf: args.chest_ids_as_of ?? null })
              .catch(e => ({ ok: false, why: e?.message ?? String(e) })));
            return;
          }
          // THE SALE PLAN, READ-ONLY, and MAKE SPACE from it. One computation (Autopilot
          // ownSalePlan, tools/m59-make-space.mjs), so sale_plan shows exactly the rows make_space
          // would choose from. sale_plan sends nothing to the server; make_space drops by exact id
          // and amount, only sale-plan rows, and verifies each drop by re-reading the pack.
          case 'sale_plan': {
            if (typeof autopilot?.salePlanView !== 'function') {
              json({ ok: false, error: 'this keeper has no sale plan view' }, 409); return;
            }
            try { json(autopilot.salePlanView()); }
            catch (e) { json({ ok: false, error: e?.message ?? String(e) }); }
            return;
          }
          case 'make_space': {
            if (typeof autopilot?.makeSpaceNow !== 'function') {
              json({ ok: false, error: 'this keeper cannot make space' }, 409); return;
            }
            json(await autopilot.makeSpaceNow({ bulk: args.bulk ?? null, weight: args.weight ?? null,
                                                 why: String(args.why ?? 'make_space (operator)') })
              .catch(e => ({ ok: false, why: e?.message ?? String(e) })));
            return;
          }

          case 'end_errand': {
            const result = await errands.end({ by: String(args.by ?? ''), run_id: args.run_id == null ? null : String(args.run_id),
              why: String(args.why ?? 'the script ended').slice(0, 80), walk_only: args.walk_only === true });
            stateCache.invalidate();
            json(result);
            return;
          }
          // The broker owns the short commander capability; this process owns the
          // Autopilot and its per-faculty claims. Preserve that ownership API across the
          // keeper-process boundary so a split keeper can be driven without stopping its
          // survival, recovery, mortality, or identity faculties.
          case 'autopilot_claim':
          case 'commander_claim': {
            if (!autopilot?.running || typeof autopilot.claimFaculties !== 'function') {
              json({ error: 'running keeper does not expose faculty ownership' }, 409);
              return;
            }
            const pauseOthers = name === 'commander_claim' && args.pauseOthers === true && isCommander(args.by);
            // A supply or trade hold has another body waiting on this one.
            const exempt = pauseOthers ? exceptionCancelRefusal(session) : null;
            if (pauseOthers && (errandHold || exempt)) {
              json({ granted: [], refused: [{ faculty: 'work', code: 'errand', why: exempt?.why ?? `on an errand: ${errandHold.why}` }], faculties: autopilot.facultyStatus() });
              return;
            }
            const result = autopilot.claimFaculties({
              pauseOthers,
              faculties: Array.isArray(args.faculties) ? args.faculties : [],
              by: String(args.by ?? ''),
              leaseMs: Math.max(1000,
                Math.min(Number(args.leaseMs ?? args.lease_ms ?? 20000),
                  name === 'autopilot_claim' ? 900000 : 30000)),
              why: String(args.why ?? 'RTS commander lease'),
              mayYield: Array.isArray(args.mayYield ?? args.may_yield)
                ? (args.mayYield ?? args.may_yield) : [],
            });
            // What keeps it alive goes on, whoever leads: his orders wait for it (tacticalJob, "owner is inert").
            const forItsLife = () => keepsAlive(autopilot.inert?.origin) || keepsAlive(liveMoveOrder(session)?.origin);
            // The walk of the script that stood aside is not its claim: it goes on until it is ended.
            if (pauseOthers && !forItsLife() && result.granted.length && session.job && !session.job.done && !session.job.leaseToken) {
              const origin = { source: 'operator', name: 'commander_lease' };
              autopilot.cancelJourney('a commander leads this character', null, origin);
              result.stopped = session.job?.label ?? null;
            }
            // GRANTED MEANS FREE. The body's last trip ends at its next packet, and a trip that a rung was still
            // planning may have set off since the broker looked: until it has let go, every step of the new commander
            // is refused as busy ("lost work; owner is inert"). End it here, and answer when the body is his.
            if (name === 'commander_claim' && isCommander(args.by) && result.granted.length) {
              // A walk for its life is not ended, and a trip of its own that such a walk interrupted ends after it: that may
              // take longer than an answer should, so it goes on for a while behind the answer.
              const letGo = (async () => {
                for (const until = Date.now() + 30_000; Date.now() < until && autopilot.commanderLeads();) {
                  const trip = autopilot.inert?.travelling && !autopilot.inert.cancelled, job = session.job && !session.job.done && !session.job.leaseToken;
                  if (!trip && !job && !autopilot.inert?.travelling || keepsAlive(autopilot.inert?.origin)) break;
                  if (!forItsLife() && (trip || job && !session.job.cancelled)) autopilot.cancelJourney('a commander leads this character', null, { source: 'operator', name: 'commander_lease' });
                  await new Promise(r => setTimeout(r, 50));
                }
              })().catch(e => console.error('[lease] ending its own trip: ' + e.message));
              await Promise.race([letGo, new Promise(r => setTimeout(r, 4000))]);
            }
            if (result.granted.some(f => f !== 'social')) errands.note(args);
            // The broker decides who owns a faculty from /state: a cached copy refused the next commander.
            stateCache.invalidate();
            json(result);
            return;
          }
          case 'autopilot_heartbeat':
          case 'commander_heartbeat': {
            if (!autopilot?.running || typeof autopilot.heartbeatFaculties !== 'function') {
              json({ error: 'running keeper does not expose faculty ownership' }, 409);
              return;
            }
            const result = autopilot.heartbeatFaculties({
              by: String(args.by ?? ''),
              leaseMs: Math.max(1000,
                Math.min(Number(args.leaseMs ?? args.lease_ms ?? 20000),
                  name === 'autopilot_heartbeat' ? 900000 : 30000)),
            });
            if (result.renewed.length) errands.note(args);       // also after a handoff to a new keeper
            stateCache.invalidate();
            json(result);
            return;
          }
          case 'autopilot_yield':
          case 'commander_release': {
            if (!autopilot || typeof autopilot.releaseFaculties !== 'function') {
              json({ released: [], faculties: {} });
              return;
            }
            const result = autopilot.releaseFaculties({
              faculties: Array.isArray(args.faculties) ? args.faculties : null,
              by: String(args.by ?? ''),
            });
            errands.released(String(args.by ?? ''));
            stateCache.invalidate();
            json(result);
            return;
          }
          case 'autopilot_town_trip': {
            // Sets state and returns; the pass loop drives the trip (m59-town-favors.mjs).
            if (!autopilot || typeof autopilot.townTripCommand !== 'function') { json({ error: 'no autopilot in this keeper' }, 409); return; }
            json(autopilot.townTripCommand(args));
            return;
          }
          case 'autopilot_busy': {
            if (!autopilot?.running) { json({ error: 'keeper is not running' }, 409); return; }
            json(autopilot.declareBusy({ by: args.by ?? null,
              kind: args.kind ?? null, label: args.label ?? null, detail: args.why ?? null,
              leaseMs: Number(args.lease_ms ?? 300000),
              cargo: typeof args.cargo === 'boolean' ? args.cargo : null }));
            return;
          }
          case 'autopilot_free':
          case 'commander_free_busy': {
            if (!autopilot || typeof autopilot.freeBusy !== 'function') {
              json({ busy: null, was: null });
              return;
            }
            json(autopilot.freeBusy({ by: String(args.by ?? '') }));
            return;
          }

          // WHO IS ACTUALLY STANDING HERE, ASKED RATHER THAN REMEMBERED.
          //
          // `/state` carries a room object list, but it is whatever the client last happened
          // to be told — the poller never requests one — so after a walk it can still
          // describe the room we left. A trade needs the receiver to be VISIBLE to the giver
          // at the moment of the offer, and "X is not in the room with Y" while the two are
          // standing together is what comes of reading a stale snapshot. This puts
          // BP_SEND_ROOM_CONTENTS on the wire and waits for the reply.
          // A WINDOW ONTO THE EVENT STREAM, WHICH IS THE OTHER HALF OF EVERY MUTATION.
          //
          // This game answers almost nothing with an error: a merchant refusal is a
          // sentence spoken to the room, a skill you cannot learn is simply absent, a
          // malformed drop moves nothing and says so in prose. So "send the packet" is
          // never the whole of a tool — reading what the server said back is — and on a
          // keeper-backed broker the reading half did not exist. The broker's emulated
          // client said so honestly (`no_event_stream: true`) and eighty-odd call sites
          // treated that as "nothing happened".
          //
          // The socket stays here; only the window crosses. `since` comes from the
          // snapshot's `ev_seq` and may be a second or two old, which is the safe
          // direction: a caller that filters by kind would rather see one stale event than
          // miss the reply it is waiting for.
          case 'events': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const since = Number.isFinite(Number(args.since)) ? Number(args.since) : c.evSeq;
            const kinds = args.kinds ?? null;
            const w = await c.waitFor({
              since,
              kinds,
              // Bounded on this side too. A caller that asks for thirty seconds holds a
              // keeper's HTTP handler for thirty seconds, and the keeper has a body to
              // drive; the broker's own fetch timeout is the other half of this.
              timeoutMs: Math.min(20000, Math.max(0, Number(args.timeout_ms) || 4000)),
            });
            json({ events: w.events, seq: c.evSeq, since, timedOut: !!w.timedOut });
            return;
          }
          // LOOKING INSIDE ONE BOX, which is a different question from what is in the
          // room. `room_contents` is BP_SEND_ROOM_CONTENTS; this is
          // BP_SEND_OBJECT_CONTENTS, answered by BP_OBJECT_CONTENTS, and it is the only way
          // to learn what a guild chest holds — the server never pushes container contents.
          //
          // `UserObjectContents` (user.kod:3977) checks only that the target is a Holder and
          // `IsInSameRoom`. No distance, no walls: a chest behind a shut secret door reads
          // perfectly well from across the hall.
          case 'contents': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const target = Number(args.id ?? args.target);
            if (!Number.isFinite(target) || target <= 0) {
              json({ error: 'contents needs the container id' }, 400); return;
            }
            const since = c.evSeq;
            await session.pacer.submit('read', () => c.contents(target));
            const w = await c.waitFor({ since, kinds: ['container', 'message'],
                                        timeoutMs: Number(args.timeout_ms ?? 5000) })
                             .catch(() => null);
            const box = (w?.events ?? []).find(e => e.kind === 'container' && e.id === target)
                     ?? (w?.events ?? []).find(e => e.kind === 'container');
            // A CONTAINER ANSWERS THIS AND ANYTHING ELSE SAYS WHY OUT LOUD. Reporting an
            // empty list for "it would not tell us" is the one answer that must never be
            // given: the caller caches it as the chest's contents.
            json({ target, answered: !!box,
                   // WITH EACH OBJECT'S GRADE (gradedRow, m59-items.mjs): a chest says which piece is
                   // unidentified, and a reader that keeps only the name draws it.
                   items: (box?.items ?? []).map(gradedRow),
                   said: (w?.events ?? []).filter(e => e.text).map(e => String(e.text)).slice(0, 4) });
            return;
          }

          // PUTTING SOMETHING IN. The other half of a chest, and the half that needs the
          // secret door actually open — reading is allowed from anywhere in the room, moving
          // an item is not.
          case 'put': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const what = Number(args.id ?? args.what);
            const where = Number(args.into ?? args.where ?? args.target);
            if (!Number.isFinite(what) || !Number.isFinite(where)) {
              json({ error: 'put needs id and into' }, 400); return;
            }
            const since = c.evSeq;
            await session.pacer.submit('trade', () => c.put(what, where));
            const w = await c.waitFor({ since, kinds: ['inventory', 'message'],
                                        timeoutMs: Number(args.timeout_ms ?? 3000) })
                             .catch(() => null);
            // A CONTAINER REFUSAL IS A SENTENCE SPOKEN TO THE ROOM, never an error on the
            // wire, so the caller has to be handed what was said and judge by its own delta.
            json({ what, into: where, answered: !!w,
                   said: (w?.events ?? []).filter(e => e.text).map(e => String(e.text)).slice(0, 4) });
            return;
          }

          case 'room_contents': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const since = c.evSeq;
            await session.pacer.submit('read', () => c.roomContents());
            const w = await c.waitFor({ since, kinds: ['room-contents'],
                                        timeoutMs: Number(args.timeout_ms ?? 2500) })
                             .catch(() => null);
            const me = c.self;
            json({
              room: session.world?.room?.num ?? null,
              answered: !!w && !w.timedOut,
              you: me ? { col: me.col, row: me.row } : null,
              objects: [...(c.room?.objects?.values?.() ?? [])]
                .filter(o => o.id !== c.selfId)
                .map(o => ({ id: o.id, name: c.rsc?.get?.(o.nameRsc) ?? '',
                             flags: o.flags ?? 0, is_player: !!((o.flags ?? 0) & 0x0004),
                             col: o.col ?? null, row: o.row ?? null, amount: o.amount ?? 0 })),
            });
            return;
          }

          // THE TRADE HANDSHAKE, ONE STEP PER CALL.
          //
          // A trade is offer -> counter-with-nothing -> accept, interleaved across TWO
          // characters, and accepting before the counteroffer has arrived is logged by the
          // server as cheating and cancels the trade. Both ends used to be driven from the
          // broker against a live client it had in hand; on a keeper-backed broker there is
          // no client and no event stream over there, so every one of those steps was either
          // "not a function" or a `waitFor` that resolved null.
          //
          // The SEQUENCING stays in the broker — it is the only thing that can see both
          // characters — and each step is executed here, by the process that owns the socket.
          // Each waiting step takes an explicit `since` for a reason: the reply can arrive
          // before the broker gets round to asking about it, and `waitFor`'s default `since`
          // is "now", which steps straight over the event being waited for.
          // THE SHOP, WHICH A KEEPER-BACKED CHARACTER COULD NOT OPEN AT ALL.
          //
          // The broker's `shop` tool calls `c.find(name)`, `c.buy(id)`, `c.waitFor(...)` and
          // `c.buyItems(...)`. On a keeper-backed session `c` is KeeperProxy's emulated
          // client, which is REBUILT FROM A /state SNAPSHOT — a picture, not a wire — so the
          // tool died on the first of them with `c.find is not a function` and no character
          // in this fleet could buy anything. Measured 2026-08-29: a resupply run walked two
          // characters across the map to a shop that could not be opened when they arrived.
          //
          // The fix is NOT to fake `buy` on the picture. KeeperProxy's own note says it:
          // mutations go over /action, and "the wire is still only ever touched by the
          // process that owns it". So the two round trips that must touch the wire live
          // here, and the broker keeps the arithmetic — purse, weight and bulk clamping —
          // where it already is.
          //
          // Two ops rather than one: reading a shop and buying from it are separate wire
          // exchanges, and the clamping in between needs the item list and its prices before
          // it can decide what actually fits.
          // EVERY GUILD VERB TOUCHES THE WIRE, SO IT HAS TO HAPPEN HERE.
          //
          // Same seam and the same argument as `shop` below: the broker's emulated client is
          // a SNAPSHOT since the keeper-process migration, and `c.requestGuildInfo` simply is
          // not a function on it. The broker's whole guild tool — permission checks, the
          // induct choreography, hall renting — called those methods on the snapshot and
          // every single action died with `c.requestGuildInfo is not a function`. Founding a
          // guild was impossible fleet-wide and nothing said so until you tried it.
          //
          // This is the same gap that made `sell_all` fail keeper-backed. The capability was
          // never missing; it was on the wrong side of a process boundary.
          //
          // A GUILD COMMAND IS REFUSED BY TOTAL SILENCE — no message, no packet, just
          // `Debug(...)` in the SERVER log (user.kod:4848). So `said` is the entire
          // diagnosis and is always returned, and a caller must never read "no error" as
          // "it worked". `guild` comes back so the broker can populate `c.guild`.
          //
          // THE HALL LIST IS NOT A REQUEST — IT IS A HOOK ON A SHOPPING REQUEST, and that is
          // why the `halls` op below sends `askFrular` rather than asking for a list.
          //
          // There is no UC_GUILD_HALLS to send: merintr.c lists it incoming and NOT in
          // user_msg_table, and user.kod has no branch for it, so asking reaches "got unknown
          // UserCommand". What produces the dialog is GuildCreator.GetForSale, whose own
          // docstring calls itself hacky — "UserBuy() aborts if it gets $ returned from here,
          // so we can use it as a hook" (gcreator.kod:250). `askFrular` is exactly that `buy`.
          //
          // That op did not exist, and its absence made buying a guild hall impossible
          // fleet-wide: every character here is keeper-backed, the broker's emulated client
          // has no `askFrular`, and `guild action=halls` died with `c.askFrular is not a
          // function` — while `rent_hall` fell back to treating whatever number it was handed
          // as a hall id. On 2026-09-11 that took Gonzo across the world with 33,330
          // shillings to be refused at the counter as though he were broke.
          //
          // AND THE IDS IN THAT LIST ARE OBJECT IDS, NOT ROOM NUMBERS. user.kod:5776 sends
          // `AddPacket(4, i, ...)` where `i` is the hall OBJECT, and it omits every hall whose
          // GetPurchaseValue is -1 — so the list is the only source of both the id and of
          // whether this character may rent it at all.
          case 'guild': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const op = String(args.op ?? 'info');
            const wait = Number(args.timeout_ms) || 4000;
            const id = () => Number(args.id);
            const before = c.evSeq;
            const send = async (fn) => { await session.pacer.submit('guild', fn); };
            try {
              switch (op) {
                case 'info':        await send(() => c.requestGuildInfo()); break;
                case 'list':        await send(() => c.requestGuildList()); break;
                case 'create':      await send(() => c.guildCreate({
                                      name: String(args.name ?? ''),
                                      titles: [].concat(args.titles ?? []),
                                      secret: !!args.secret })); break;
                case 'invite':      await send(() => c.guildInvite(id())); break;
                case 'exile':       await send(() => c.guildExile(id())); break;
                case 'renounce':    await send(() => c.guildRenounce()); break;
                case 'abdicate':    await send(() => c.guildAbdicate(id())); break;
                case 'vote':        await send(() => c.guildVote(id())); break;
                case 'disband':     await send(() => c.guildDisband()); break;
                case 'ally':        await send(() => c.guildAlly(id())); break;
                case 'end_alliance':await send(() => c.guildEndAlliance(id())); break;
                case 'declare_war': await send(() => c.guildDeclareWar(id())); break;
                case 'make_peace':  await send(() => c.guildMakePeace(id())); break;
                case 'abandon_hall':await send(() => c.guildAbandonHall()); break;
                case 'set_password':await send(() => c.guildSetPassword(String(args.password ?? ''))); break;
                case 'set_rank':    await send(() => c.guildSetRank(id(), Number(args.rank))); break;
                case 'rent_hall':   await send(() => c.guildRentHall(Number(args.hall_id),
                                                                    String(args.password ?? ''))); break;

                // A hook on a SHOPPING request, not a request. See above `case 'guild':`.
                case 'halls': {
                  const frularId = Number(args.frular_id);
                  if (!Number.isFinite(frularId) || frularId <= 0) {
                    json({ error: 'halls needs frular_id: the GuildCreator in this room' }, 400);
                    return;
                  }
                  await send(() => c.askFrular(frularId));
                  break;
                }

                default: json({ error: `unknown guild op: ${op}` }, 400); return;
              }
            } catch (e) { json({ error: String(e?.message || e), op }, 500); return; }
            const { events, timedOut } = await c.waitFor({
              since: before, kinds: ['guild', 'guild_list', 'message'], timeoutMs: wait });
            json({
              op,
              // The parsed roster the client keeps. NO GUILD IS AN ANSWER, NOT A TIMEOUT:
              // UserGuildSendInfo (user.kod:1974) sends `user_no_guild` as prose and no
              // packet at all, so null-with-a-message is the guildless case.
              guild: c.guild ?? null,
              // The hall list the client parsed, so the broker side can hold one too. Sent on
              // every guild op rather than only on `halls`, for the same reason `guild` is:
              // the caller that needs it is not always the caller that asked for it.
              guild_halls: c.guildHalls ?? null,
              guild_list: (events ?? []).find(e => e.kind === 'guild_list')?.guilds ?? null,
              said: (events ?? []).map(e => e.text).filter(Boolean),
              timed_out: !!timedOut,
              seq: c.evSeq,
            });
            return;
          }
          case 'shop': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const op = String(args.op ?? 'list');
            if (op === 'list') {
              const seller = Number(args.seller_id);
              if (!Number.isFinite(seller)) { json({ error: 'shop list needs seller_id' }, 400); return; }
              await session.pacer.submit('buy', () => c.buy(seller)).catch(() => {});
              const { events, timedOut } = await c.waitFor({
                kinds: ['shop', 'message'], timeoutMs: Number(args.timeout_ms) || 4000 });
              const shop = (events ?? []).find(e => e.kind === 'shop');
              json(shop
                ? { seller_id: shop.sellerId, items: shop.items, seq: c.evSeq }
                : { seller_id: seller, items: [], timed_out: !!timedOut,
                    // The refusal is a SENTENCE SPOKEN TO THE ROOM here, never an error on
                    // the wire, so the messages are the whole diagnosis.
                    said: (events ?? []).map(e => e.text).filter(Boolean).join('; ') });
              return;
            }
            if (op === 'buy') {
              const seller = Number(args.seller_id);
              if (!Number.isFinite(seller)) { json({ error: 'shop buy needs seller_id' }, 400); return; }
              // {id, amount} SURVIVES THE TRIP. encodeIdList writes a BARE id as four plain
              // bytes with no tag nibble, so the server's number_list arrives empty and
              // UserBuyItems has no quantity to pair with the item — nothing is bought and
              // nothing is said. That is why this fleet has zero successful purchases in its
              // recorded history while selling always worked.
              const wanted = [].concat(args.items ?? []).map(i =>
                (i && typeof i === 'object')
                  ? { id: Number(i.id), amount: Number(i.amount) }
                  : Number(i));
              if (!wanted.length) { json({ error: 'shop buy needs items' }, 400); return; }
              const before = c.evSeq;
              await session.pacer.submit('buy', () => c.buyItems(seller, wanted));
              const after = await c.waitFor({ since: before,
                timeoutMs: Number(args.timeout_ms) || 4000 });
              // WHAT ARRIVED, NOT WHAT WAS ASKED FOR. Reporting the request back as
              // `bought` is a claim the wire never made: a merchant that refuses says so in
              // a SENTENCE to the room, or says nothing at all, and either way the packet
              // succeeded. Measured 2026-08-29: a buy of 4 herbs by a character with no
              // shillings returned `bought: [{id:521, amount:4}]` and moved nothing.
              // `got` is the only half of this answer that is evidence.
              const evs = after?.events ?? [];
              json({ asked: wanted, seq: c.evSeq,
                     got: evs.filter(e => e.kind === 'got').flatMap(e => e.items ?? []),
                     said: evs.map(e => e.text).filter(Boolean).join('; ') });
              return;
            }
            json({ error: `shop op must be list or buy, not "${op}"` }, 400);
            return;
          }
          // THE BANK, FOR THE SAME REASON AS THE SHOP ABOVE.
          //
          // `c.balance()`, `c.deposit()` and `c.withdraw()` are wire calls, and on a
          // keeper-backed character `c` in the broker is a /state snapshot with none of
          // them. Measured 2026-08-29 at the First Royal Bank of Tos, after walking a
          // character across the map to reach it:
          //
          //     balance  -> error: c.balance is not a function
          //     withdraw -> error: c.withdraw is not a function
          //
          // Same split as `shop`: the exchange happens here, and the broker keeps the
          // bookkeeping — the balance record, the arithmetic, the ledger line.
          case 'bank': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const op = String(args.op ?? '');
            if (args.stationary_token && ['offer','counter','accept'].includes(op)) requireStationaryTrade(session,args.stationary_token);
            let amount = Math.floor(Number(args.amount) || 0);
            // BANK EVERYTHING ABOVE A WALKING FLOAT. The broker sends `keep` instead of an
            // amount when the number could not be known where the request was built — the
            // last step of a sell circuit, where what there is to bank is whatever the shops
            // just paid. The purse is only a fact in this process: the broker's client is a
            // snapshot, and the snapshot after a sale is the one from before it.
            if (op === 'deposit' && args.keep != null && !(amount > 0)) {
              const float = Math.max(0, Math.floor(Number(args.keep) || 0));
              // Read the pack first. A sale that just completed has not necessarily landed in
              // the cached inventory, and this number decides how much money moves.
              await session.pacer.submit('read', () => c.requestInventory());
              await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => null);
              const purse = (c.inventory || [])
                .filter(i => /shilling/i.test(c.rsc.get(i.nameRsc) || ''))
                .reduce((sum, i) => sum + (i.amount ?? 1), 0);
              amount = purse - float;
              if (!(amount > 0)) {
                // Not an error. A character that sold nothing has nothing to deposit, and a
                // circuit must not stop on it.
                json({ op, amount: 0, purse, keep: float, nothing_above_float: true, said: [] });
                return;
              }
            }
            if (op !== 'balance' && !(amount > 0)) {
              json({ error: `${op || 'bank'} needs a positive amount` }, 400); return;
            }
            const fn = { balance: () => c.balance(),
                         deposit: () => c.deposit(amount),
                         withdraw: () => c.withdraw(amount) }[op];
            if (!fn) { json({ error: `bank op must be balance, deposit or withdraw, not "${op}"` }, 400); return; }
            const before = c.evSeq;
            await session.pacer.submit('bank', fn);
            // Inventory packets often arrive before the banker's receipt. They
            // confirm neither a withdrawal nor a deposit and must not end this wait.
            // WAIT FOR THE BANKER'S OWN SENTENCE (m59-vaults.mjs BANKER_SAID), not the first line of any kind: a guild
            // login hail arriving first was reported as the answer to a withdrawal (prod 2026-10-27).
            const after = await c.waitFor({ since: before, kinds: ['message', 'said'],
              timeoutMs: Number(args.timeout_ms) || 4000, match: e => isBankerLine(e.text) });
            // A BALANCE IS PROSE, SENT ONCE, and a withdrawal states the amount HANDED OVER
            // rather than the new balance. So the sentences are the answer and the broker
            // parses them; this hands them over untouched rather than guessing here.
            // `amount` IS THE ANSWER when the broker sent a float rather than a number —
            // it is the only place that arithmetic happened, and the broker reports it back
            // rather than re-deriving it from a snapshot that would give a different figure.
            // A WITHDRAWAL FOR AN ERRAND LEASES WHAT IT LEAVES (m59-purse-lease.mjs): without it the keeper's own banking
            // rules deposit the money straight back (prod 2026-10-26: 6000 withdrawn, re-banked at once, purse 400).
            let purseLease = null;
            if (op === 'withdraw' && args.lease_ms != null && autopilot?.policy) {
              await session.pacer.submit('read', () => c.requestInventory()).catch(() => {});
              await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => null);
              const purse = (c.inventory || []).filter(i => /shilling/i.test(c.rsc.get(i.nameRsc) || ''))
                .reduce((sum, i) => sum + (i.amount ?? 1), 0);
              try {
                purseLease = normalizePurseLease({ carry: purse, ms: args.lease_ms, owner: args.lease_owner ?? 'withdrawal' });
                autopilot.policy.purseLease = purseLease;
              } catch (e) { purseLease = { error: e.message }; }
            }
            json({ op, amount: op === 'balance' ? undefined : amount, seq: c.evSeq,
                   ...(args.keep != null ? { keep: Math.max(0, Math.floor(Number(args.keep) || 0)) } : {}),
                   ...(purseLease ? { purse_lease: purseLease } : {}),
                   said: (after?.events ?? []).map(e => e.text).filter(isBankerLine),
                   ...(after?.timedOut ? { banker_silent: true } : {}) });
            return;
          }
          // THE VAULT COUNTER, and the same seam as `bank` and `shop` for the same reason:
          // depositing is a wire exchange (BP_REQ_DEPOSIT) and the broker's emulated client
          // is a read-only snapshot, so `c.depositItems is not a function` was the whole of
          // what a keeper-backed character could do at Obert Cair'bre's counter. The
          // exchange happens here; the broker keeps the bookkeeping — the vault cache the
          // economy board reads, and the ledger line.
          //
          // THE VAULTMAN IS RESOLVED HERE, IN THE PROCESS THAT CAN SEE THE ROOM, and not
          // passed in as an id. Object ids are not stable across a room change, and the
          // broker's snapshot is a frame or two old — an id that has gone stale aims a
          // deposit at whatever now holds that number. The autopilot's own detour matches
          // on the same two names (m59-autopilot.mjs vaultRunIfPassing), so a name the
          // vaultman does not answer to fails identically in both places.
          case 'safety': {
            // ON is a favour anybody may do. OFF lets this character harm players, so it is the explicit order of
            // whoever commands it, by the lease; a missing or odd `on` is refused, never read as off.
            if (typeof args.on !== 'boolean') { json({ error: 'safety needs on: true or false' }, 400); return; }
            const mine = autopilot?.claims?.get?.('movement');
            if (!args.on && !(args.commander_owner && autopilot?.commanderLeads?.() && mine.owner === args.commander_owner)) {
              json({ error: 'only whoever commands them may turn their safety off' }, 409); return;
            }
            const done = await session.setSafety(args.on);
            stateCache.invalidate();
            json(done);
            return;
          }
          case 'vault': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const op = String(args.op ?? 'deposit');
            const vaultman = [...(c.room?.objects?.values?.() ?? [])].find(o =>
              isVaultmanName(c.rsc.get(o.nameRsc) || '') && !(o.flags & OF.PLAYER));
            if (!vaultman) {
              // 409, not 400: the request is well formed and the room is wrong. A banker's
              // absence reads as "the banker said nothing"; this says which room it looked in.
              json({ error: 'no vaultman in this room', room: session.world?.room?.num ?? null,
                     why: 'a deposit packet is never aimed at an inferred NPC' }, 409);
              return;
            }
            const name = c.rsc.get(vaultman.nameRsc) || null;
            if (op === 'list') {
              // READ THE VAULT BACK BY BUYING FROM IT. A vaultman's sell list IS your own
              // deposit, offered back at a retrieval fee — there is no "what is in my vault"
              // packet, and nothing about a vault is ever pushed.
              const since = c.evSeq;
              await session.pacer.submit('buy', () => c.buy(vaultman.id));
              const reply = await c.waitFor({ since, kinds: ['shop', 'message'],
                timeoutMs: Number(args.timeout_ms) || 4000 }).catch(() => ({ events: [] }));
              const shop = reply.events?.find(e => e.kind === 'shop');
              json({ op, vaultman: name,
                     items: (shop?.items ?? []).map(i => ({ name: i.name,
                       amount: i.amount ?? 1, cost: i.cost ?? null })),
                     opened: !!shop,
                     said: (reply.events ?? []).filter(e => e.text).map(e => String(e.text)).slice(0, 4) });
              return;
            }
            if (op !== 'deposit') {
              json({ error: `vault op must be deposit or list, not "${op}"` }, 400); return;
            }
            const items = [].concat(args.items ?? []).map(String).map(x => x.trim()).filter(Boolean);
            if (!items.length) { json({ error: 'vault deposit needs item names' }, 400); return; }
            // depositInVault does the part that makes this trustworthy: it reads the pack,
            // sends, reads the pack AGAIN and reports the delta. A vaultman who refuses says
            // so out loud and returns nothing, which is indistinguishable from success on the
            // wire — so the deposit is verified by what left the pack, never by the absence
            // of an error.
            const keep = args.keep && typeof args.keep === 'object' ? args.keep : null;
            const r = await skills.depositInVault(session, { vaultman: vaultman.id, items, keep })
              .catch(e => ({ deposited: [], error: e.message }));
            json({ op, vaultman: name, seq: c.evSeq, ...r });
            return;
          }
          // SHEDDING THE PACK, same seam as bank, shop and vault and for the same reason:
          // `drop` is a mutation and the broker's client is a snapshot, so `c.drop is not a
          // function` there. The decision about WHAT may go is the broker's; the pack read
          // before and after, which is the only thing that makes the answer trustworthy, is
          // here.
          case 'drop': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            // TWO VERBS WORE ONE NAME, AND THE DESTRUCTIVE ONE ANSWERED FIRST.
            //
            // `drop` here means SHED THE PACK. But the broker's proxy client sends
            // `drop: (ids) => act('drop', { items })` for a precise, single-item drop --
            // including `{id, amount}` for part of a stack -- and this handler ignored
            // `items` completely and ran dropAllExcept with an empty keep list. A caller
            // asking to put down five mushrooms put down everything it owned, and the
            // reply said `dropped: [...]` so it read as success.
            //
            // Measured 2026-09-09: `act drop amount:5` against a 225 stack emptied the
            // stack; against another character it emptied the whole pack onto the floor --
            // 166 mushrooms, 58 emeralds, 25 sapphires, 15 orc teeth. Earlier the same
            // day it destroyed a short sword that a caller was trying to keep, twice,
            // while the caller blamed the keeper's ownership of the body.
            //
            // So: an `items` request is the PRECISE drop and is answered as one. Only a
            // request with no items at all -- which is what `keep`/`max` callers send --
            // means shed the pack. The correct item path already existed further down
            // this file, in a switch the comment there notes "has never been reached".
            const asked = [].concat(args.items ?? args.id ?? []).filter(x => x != null);
            if (asked.length) {
              const sinceEv = c.evSeq ?? 0;
              let err = null;
              await session.pacer.submit('drop', () => c.drop?.(asked))
                .catch(e => { err = e.message; });
              json({ op: 'drop_items', items: asked, since: sinceEv,
                     room: session.world?.room?.num ?? null,
                     ...(err ? { error: err } : { sent: true }) });
              return;
            }
            const keep = [].concat(args.keep ?? []).map(String).filter(Boolean);
            const r = await skills.dropAllExcept(session, { keep, max: Number(args.max) || 60 })
              .catch(e => ({ dropped: [], error: e.message }));
            json({ op: 'drop_all_except', room: session.world?.room?.num ?? null, ...r });
            return;
          }
          case 'trade': {
            const c = session.client;
            if (!c) { json({ error: 'no client' }, 409); return; }
            const op = String(args.op ?? '');
            const view = () => (c.trade
              ? { role: c.trade.role ?? null, may_accept: c.trade.mayAccept ?? null,
                  revision: c.trade.revision ?? null }
              : null);
            const idList = (xs) => [].concat(xs ?? []).map(i =>
              (i && typeof i === 'object') ? { id: Number(i.id), amount: Number(i.amount) } : Number(i));
            switch (op) {
              // WHERE IN THE STREAM WE ARE, BEFORE ANYTHING IS SENT. The broker reads this
              // off the receiver first, so its later `await_offer` cannot miss an offer that
              // landed while the round trip was still in flight.
              case 'seq': { json({ seq: c.evSeq, trade: view() }); return; }
              case 'cancel': {
                await session.pacer.submit('trade', () => c.cancelOffer()).catch(() => {});
                json({ cancelled: true, seq: c.evSeq, trade: view() });
                return;
              }
              case 'offer': {
                const to = Number(args.to_id);
                if (!Number.isFinite(to)) { json({ error: 'offer needs to_id' }, 400); return; }
                // {id, amount} SURVIVES THE TRIP, because a bare id means ONE: the server
                // reads "is there a quantity here" from the tag nibble alone. Flattening a
                // stack to its id hands over a single item and reports complete — which is
                // what it did, one shilling out of 1,647.
                const items = idList(args.items);
                if (!items.length) { json({ error: 'offer needs items' }, 400); return; }
                const since = c.evSeq;
                // allow_quest_items: a quest hand-in (m59-quest-items.mjs); a sale never sets it.
                await session.pacer.submit('trade', () => { if(args.stationary_token) requireStationaryTrade(session,args.stationary_token); return c.offer(to, items, { allowQuestItems: args.allow_quest_items === true }); });
                json({ sent: true, since, to_id: to, count: items.length, trade: view() });
                return;
              }
              case 'await_offer': {
                const w = await c.waitFor({ since: args.since ?? undefined, kinds: ['offered-to-us'],
                                            timeoutMs: Number(args.timeout_ms ?? 6000) })
                                 .catch(() => null);
                json({ saw: !!w?.events?.length, timed_out: w?.timedOut ?? true,
                       seq: c.evSeq, trade: view() });
                return;
              }
              // COUNTER WITH NOTHING. That is how a gift is accepted here, and it is what
              // grants the GIVER permission to accept — `mayAccept` goes true on the
              // offerer's side only once a counteroffer has arrived.
              case 'counter': {
                const items = idList(args.items);
                const since = c.evSeq;
                await session.pacer.submit('trade', () => { if(args.stationary_token) requireStationaryTrade(session,args.stationary_token); return c.counterOffer(items); });
                json({ sent: true, since, count: items.length, trade: view() });
                return;
              }
              // WHAT THE SERVER SAID ABOUT THE TRADE, VERBATIM.
              //
              // A failed exchange is arithmetic on this side -- no count rose on the
              // receiver -- and arithmetic cannot say WHY. The server can, and does: when
              // `CanHoldWeightAndBulk` fails it messages BOTH sides by name and then
              // cancels (user.kod:5469-5478). Handing those lines back is the difference
              // between "nearly always full" and "full, and the server said so".
              //
              // Both `message` and `said` kinds, because the offer failures arrive as
              // server messages while a merchant's refusal arrives as speech, and a caller
              // trying to explain a dead trade wants whichever turned up.
              case 'said': {
                const w = await c.waitFor({ since: args.since ?? undefined,
                                            kinds: ['message', 'said'],
                                            timeoutMs: Number(args.timeout_ms ?? 1200) })
                                 .catch(() => null);
                json({ said: (w?.events ?? []).map(e => e.text).filter(Boolean),
                       seq: c.evSeq, trade: view() });
                return;
              }
              case 'await_countered': {
                const w = await c.waitFor({ since: args.since ?? undefined, kinds: ['countered'],
                                            timeoutMs: Number(args.timeout_ms ?? 6000) })
                                 .catch(() => null);
                json({ saw: !!w?.events?.length, timed_out: w?.timedOut ?? true,
                       seq: c.evSeq, trade: view() });
                return;
              }
              // THE ACCEPT, AND WHAT IT IS ALLOWED TO SAY ABOUT ITSELF. `may_accept` is
              // reported rather than enforced: `trade` lies in both directions and the only
              // proof that anything moved is the receiver's own count afterwards, which is
              // what the broker checks. It is here so a failed exchange can be read back —
              // a false `may_accept` means the counteroffer never arrived, and this accept
              // ENDED the trade rather than completing it.
              case 'accept': {
                const before = view();
                await session.pacer.submit('trade', () => { if(args.stationary_token) requireStationaryTrade(session,args.stationary_token); return c.acceptOffer(); });
                json({ sent: true, may_accept_before: before?.may_accept ?? null, trade: view() });
                return;
              }
              default:
                json({ error: `unknown trade op "${op}"` }, 400);
                return;
            }
          }

          default:
            // Not ours. See `actionFallthrough` at the top of this handler: the second
            // `/action` switch below owns a dozen more verbs and has never been reached.
            actionFallthrough = { name, args };
            break;
        }
        });
      } catch (e) {
        json({ error: e?.message ?? String(e) }, 500);
        return;
      }
      if (!actionFallthrough) return;
    }

    // WHAT THIS CHARACTER HAS HEARD, because the broker cannot hear anything.
    //
    // The `chat` tool reads `client.chatSince()` off the session, and the emulated client a
    // keeper-backed broker holds has no chat ring — so it hit `if (!c?.chat) continue` and
    // returned `count: 0` for the whole fleet, for ever. Not an error: a silent, permanent
    // "nobody has said anything", which is the worst possible answer about a shared server.
    // Everything anybody says to this character arrives on THIS socket, so the transcript
    // lives here and the broker asks for it.
    //
    // Sequences are per character and this endpoint is one character, so `since` means what
    // it says here in a way it cannot across a fleet.
    if (req.method === 'GET' && path === '/chat') {
      const c = session.client;
      if (!c?.chat) { json({ seq: 0, messages: [], note: 'not in game' }); return; }
      const q = url.searchParams;
      const channels = q.get('channels') ? q.get('channels').split(',').filter(Boolean) : null;
      const limit = Number(q.get('limit') ?? 50);
      const rows = c.chatSince(Number(q.get('since') ?? 0), {
        channels, includeSelf: q.get('include_self') !== 'false',
      });
      json({ pid: process.pid, seq: c.chatSeq, heard_by: c.me?.name ?? null,
             messages: rows.slice(-limit) });
      return;
    }

    // THE FLIGHT RECORDER, WHICH THE BROKER DOES NOT HAVE EITHER.
    //
    // Same shape of gap as /chat, and it cost a measurement rather than a fleet: the
    // `recording` tool reads `session.recorder` off the session, and a KeeperProxy has no
    // recorder, so on a keeper-backed broker every call threw
    // `Cannot read properties of undefined (reading 'tail')`. m59-circuit.mjs counts
    // incoming SWINGS off this to answer "did the road get more dangerous", and it was
    // reporting `0 swing(s) taken` for whole laps in which characters were being eaten --
    // the one survival number the experiment exists to produce, silently zero.
    //
    // The Session that owns the socket owns the recorder. The broker holds neither.
    if (req.method === 'GET' && path === '/recording') {
      const r = session.recorder;
      if (!r) { json({ lines: 0, recording: false, tail: [], note: 'no recorder on this session' }); return; }
      const q = url.searchParams;
      if (q.get('action') === 'status') {
        json({ recording: r.enabled, bytes_written: r.written,
               dropped_lines: r.dropped, buffered: r.buf?.length ?? 0 });
        return;
      }
      const kinds = q.get('kinds') ? q.get('kinds').split(',').filter(Boolean) : undefined;
      const lines = r.tail(Number(q.get('limit') ?? 120), kinds);
      json({ agent, lines: lines.length, recording: r.enabled, tail: lines });
      return;
    }

    if (req.method === 'GET' && path === '/pacerstats') {
      // Ground-truth packet rates for the server's 5/s throttle (user.kod:50).
      // prodRate = what the tick loop SUBMITS per second; sentRate = what actually
      // leaves the socket per second (what the server counts toward bSpam).
      const p = session.pacer;
      json({
        in_game: inGame,
        prod_per_sec: p ? +(p.prodRate()).toFixed(2) : null,
        sent_per_sec: p ? +(p.sentRate()).toFixed(2) : null,
        prod_by_kind: p ? p.prodByKindRate() : {},
        queue_depth: p ? p.depth : null,
        min_gap_ms: p ? p.minGapMs : null,
        note: 'server drops packets when sent_per_sec > 5 (INCOMING_PACKET_THROTTLE). prod > sent means a backlog.',
      });
      return;
    }

    if (req.method === 'GET' && path === '/mode') {
      // WHERE IS THIS KEEPER'S MODE COMING FROM? The mode silently reverting to 'survive'
      // was undiagnosable because nothing said which value won. This reports, in priority
      // order, every source of the mode so the winning one is visible:
      //   1. `running`   - what the autopilot object actually has NOW (ground truth).
      //   2. `from_file` - what THIS process read from the fleet file at startup (line 74).
      //   3. `file_now`  - what the fleet file says RIGHT NOW (re-read live). If this differs
      //                    from `from_file`, the broker overwrote it after we started.
      //   4. `tick_running` - is the tick driver actually up (session._tickDecide) and driving?
      let fileNow = null, fileNowErr = null, restartPolicy = null;
      try {
        const { readFileSync: rfs } = await import('node:fs');
        const fp = process.argv.includes('--fleet')
          ? null : 'substrate/fleet-state.json';
        // Resolve the same file the startup read. --fleet is passed to us; reuse the
        // fleetpath resolution so we read the identical file.
        const { resolveFleet } = await import('./m59-fleetpath.mjs');
        const rf = resolveFleet(process.argv.slice(2));
        const now = JSON.parse(rfs(rf.stateFile, 'utf8'));
        fileNow = now?.[agent]?.autopilot?.mode ?? null;
        restartPolicy = defaultPolicy ? { ...defaultPolicy, ...(now?.[agent]?.autopilot?.policy ?? {}) } : null;
      } catch (e) { fileNowErr = e.message; }
      json({
        agent,
        running: autopilot?.mode ?? null,
        from_file: mode,
        file_now: fileNow,
        restart_policy: restartPolicy,
        file_now_error: fileNowErr,
        tick_running: !!(session._tickDecide),
        in_game: inGame,
        note: 'running is ground truth. If file_now !== from_file, the broker rewrote the roster after this keeper started.',
      });
      return;
    }

    if (req.method === 'GET' && path === '/rxstats') {
      // Is the client actually RECEIVING server data? rxBytes/rxPackets are updated on
      // every socket chunk. If these aren't growing, the connection is dead/stale and
      // no command (attack, move, look) is reaching the server or getting a reply.
      const c = session.client;
      const lastRx = c?.lastRxAt ?? 0;
      json({
        in_game: inGame,
        rxBytes: c?.rxBytes ?? 0,
        rxPackets: c?.rxPackets ?? 0,
        lastRxAgo_ms: lastRx ? Date.now() - lastRx : null,
        totalSwingsSent: c?.attackLog?.length ?? 0,
      });
      return;
    }

    if (req.method === 'GET' && path === '/swingstats') {
      // Ground-truth swing rate: the timestamps of every REQ_ATTACK packet the
      // client actually sent (this.client.attackLog). This is the real rate,
      // independent of what the decider "decided" or what the log (which dedups
      // repeated lines) shows. Report the count, the rate over the last N, and
      // the gaps between consecutive swings so a stall or a too-slow cadence is
      // visible.
      const log = session.client?.attackLog ?? [];
      const now = Date.now();
      // Rate over the trailing 15s window.
      const recent = log.filter(e => now - e.at <= 15000);
      const n = recent.length;
      let gaps = null;
      if (n >= 2) {
        gaps = [];
        for (let i = 1; i < recent.length; i++) gaps.push(recent[i].at - recent[i-1].at);
        const avg = Math.round(gaps.reduce((a,b)=>a+b,0) / gaps.length);
        const min = Math.min(...gaps);
        const max = Math.max(...gaps);
        gaps = { avg, min, max };
      }
      json({
        in_game: inGame,
        total_swings: log.length,
        swings_last_15s: n,
        rate_per_sec: n ? +(n / 15).toFixed(3) : 0,
        one_every_ms: n >= 2 ? Math.round(15000 / n) : null,
        gaps_ms: gaps,
        last_swing_ago_ms: log.length ? now - log[log.length-1].at : null,
      });
      return;
    }

    if (req.method === 'GET' && path === '/combatstats') {
      // Ground-truth combat outcomes: the server's own prose for each swing
      // (hit / miss / out of range), classified and timestamped by the client
      // (this.client.combatLog). This tells us whether swings are actually
      // LANDING or silently whiffing — the question we kept assuming.
      const log = session.client?.combatLog ?? [];
      const now = Date.now();
      const count = (k, winMs) => log.filter(e => e.kind === k && (!winMs || now - e.at <= winMs)).length;
      const recent = log.filter(e => now - e.at <= 60000);
      const hits = recent.filter(e => e.kind === 'hit').length;
      const misses = recent.filter(e => e.kind === 'miss').length;
      const outOfRange = recent.filter(e => e.kind === 'out_of_range').length;
      const total = hits + misses + outOfRange;
      json({
        in_game: inGame,
        last_60s: { hits, misses, out_of_range: outOfRange, total,
                    hit_rate: total ? +(hits / total).toFixed(3) : null },
        all_time: { hits: count('hit'), misses: count('miss'), out_of_range: count('out_of_range') },
        recent: recent.slice(-12).map(e => ({ at: e.at, kind: e.kind, text: e.text })),
      });
      return;
    }

    if (req.method === 'GET' && path === '/vitals') {
      // THREE NUMBERS, for the bars of the bots somebody is looking at (broker `quickVitals`). The full
      // `/state` stays shared for two seconds whoever asks: rebuilding that for a bar is what must not happen.
      const v = session.client?.vitals?.() ?? {}, of = x => Number.isFinite(x?.value) ? { value: x.value, max: x.max ?? null } : null;
      json({ agent, pid: process.pid, live: !!(inGame && session.live), health: of(v.health), mana: of(v.mana), vigor: of(v.vigor) });
      return;
    }
    if (req.method === 'GET' && path === '/room-view') {
      // Live room view for the 3D map. Reads directly from the session's client.
      const c = session.client;
      const me = c?.self;
      const room = c?.room;
      const roomBinding = session.world?.roomBinding ?? null;
      const worldRoom = roomBinding?.room ?? session.world?.room ?? null;
      const roomWire = roomBinding?.room_wire ?? null;
      // WHETHER THIS PICTURE IS LIVE. A disconnected keeper still answers from memory, and a person's
      // session is heard through a proxy that may or may not copy their own moves, so say which.
      const liveness = {
        pid: process.pid, connected: !!session.live, in_game: inGame,
        // When we were last TOLD where we stand. Null while the position is our own prediction.
        self_pos_at: me && !me.predicted ? me.posAt ?? null : null,
        self_forward: WATCHING && c?.selfForward === true,
      };
      if (!room?.objects) return json({ error: 'no room data', ...liveness });
      const objects = [];
      for (const o of room.objects.values()) {
        objects.push({
          id: o.id, col: o.col, row: o.row,
          ...renderState(c, o),
          name: c?.rsc?.get?.(o.nameRsc) ?? '',
          is_self: o.id === c?.selfId,
          // OF.PLAYER is 0x0004 (m59-parse.mjs). The old 0x01 check was part of
          // NOMOVEON_MASK and mislabelled every NPC (mummies etc.) as a player,
          // which made the combat controller skip all of them.
          is_player: !!(o.flags & 0x0004),
          can_attack: !!(o.flags & 0x0008),
          // THE RAW FLAGS, SO NOBODY DOWNSTREAM HAS TO GUESS THE REST OF THEM.
          //
          // `is_player` and `can_attack` are two bits out of a word, and every consumer
          // that wanted a third had to either re-derive it from a hex constant of its own
          // or go without. The broker's render projection wants `affordances(flags)` — the
          // same closed list `World.objects()` publishes — so that a renderer can tell a
          // mummy from a bar stool. It cannot compute that from two booleans, which is why
          // /rts/v1/read had to collapse everything that was not a player into one bucket.
          // Sent as the word, parsed by the one function that owns its meaning.
          flags: o.flags ?? 0,
          degrees: o.degrees ?? null,
          ...(o.amount ? { amount: o.amount } : {}),
        });
      }
      json({
        ...liveness,
        cols: room.cols ?? 50,
        rows: room.rows ?? 48,
        self: me ? { col: me.col, row: me.row, degrees: me.degrees ?? null,
                     object_id: c?.selfId ?? null,
                     ...renderState(c, me) } : null,
        objects,
        ground_effects: session.world?.groundEffects?.() ?? [],
        combat: session.combat?.status(),
        room_name: c?.rsc?.get?.(c.roomNameRsc) ?? null,
        // The MAP room number (session.world.room.num), NOT the runtime room id
        // (c.room.id). The runtime id does not match the world map's numbering:
        // c.room.id is 2000 for "Raza Inn", but the map's room 2000 is a different
        // room (Ko'catan). The geometry lookup is by map number / name, so sending the
        // runtime id made the 3D view + geometry load the WRONG room's .roo — which is
        // why the character "spun in circles": the fine geometry model was for a
        // different room than the one the server had, so every validated step landed
        // somewhere unexpected and the walk re-planned in a loop. session.world.room.num
        // is the same source the /health endpoint uses (1011 for Raza Inn).
        room_num: worldRoom?.num ?? c?.room?.id ?? null,
        // Recomputed from the same synchronous client cache as this room view.
        // keeperView reconciles it with the independently cached /state tuple
        // before publishing bound provenance.
        room_wire: roomWire,
        // This room's exits as the live World measured them; null until it has. Reading this is what
        // begins it, a few milliseconds at a time, so a keeper nobody looks at does none of it.
        exits: exitRows.read(),
        exits_cost: exitRows.cost,
        // The decider's current target, for the 3D viewer.
        target: (() => {
          const tid = session._tickDecide?.state?.()?.targetId ?? null;
          if (tid == null) return null;
          const t = room.objects.get(tid);
          if (!t) return null;
          return { col: t.col, row: t.row, name: c?.rsc?.get?.(t.nameRsc) ?? '' };
        })(),
      });
      return;
    }

    if (req.method === 'GET' && path === '/grid') {
      // Debug: render the fine-walkable grid as ASCII around the character.
      // # = fine-blocked, . = fine-open, @ = self, T = target.
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      const wroom = session?.world?.room ?? null;
      if (!me) return json({ error: 'no self' });
      // Diagnostics: which room did the World resolve, and does its size match the .roo?
      const gridHeader = `self=(${me.col},${me.row}) worldRoom=${wroom ? wroom.name+' num='+wroom.num : 'null'} rooDims=${wroom?.roo ? wroom.roo.cols+'x'+wroom.roo.rows : '?'} clientRoomId=${c?.room?.id ?? '?'} `;
      const R = 8; // radius in squares
      const tid = session._tickDecide?.state?.()?.targetId ?? null;
      const t = tid != null ? c?.room?.objects?.get?.(tid) : null;
      const lines = [];
      lines.push(gridHeader);
      lines.push(`self=(${me.col},${me.row}) target=${t ? `(${t.col},${t.row})` : 'none'} fineHeightAt self=${geo?.fineHeightAt ? geo.fineHeightAt(me.col * 64 + 32, me.row * 64 + 32) : '?'} `);
      for (let r = me.row - R; r <= me.row + R; r++) {
        let line = '';
        for (let col = me.col - R; col <= me.col + R; col++) {
          if (col === me.col && r === me.row) { line += '@'; continue; }
          if (t && col === t.col && r === t.row) { line += 'T'; continue; }
          const f = geo?.fineWalkable ? geo.fineWalkable(r, col) : undefined;
          line += (f === false) ? '#' : '.';
        }
        lines.push(line);
      }
      json({ grid: lines.join('\n') });
      return;
    }
    if (req.method === 'GET' && path === '/raycast') {
      // Debug: trace the direct line from self to the target. Reports whether it's
      // clear, and if blocked, WHERE (the first collision point in client coords) +
      // the reason. This tells us if a wall/ledge is between them.
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      if (!me) return json({ error: 'no self' });
      const tid = session._tickDecide?.state?.()?.targetId ?? null;
      const t = tid != null ? c?.room?.objects?.get?.(tid) : null;
      if (!t || t.col == null) return json({ error: 'no target', pos: { col: me.col, row: me.row } });
      const sx = me.col * 64 + 32, sy = me.row * 64 + 32;
      const tx = t.col * 64 + 32, ty = t.row * 64 + 32;
      const trace = geo?.traceFineMoveClient ? geo.traceFineMoveClient(
        protocolToClient(sx), protocolToClient(sy),
        protocolToClient(tx), protocolToClient(ty), { slide: false }) : null;
      json({
        self: { col: me.col, row: me.row },
        target: { col: t.col, row: t.row, name: c?.rsc?.get?.(t.nameRsc) },
        trace: trace ? {
          available: trace.available, moved: trace.moved, blocked: trace.blocked,
          reason: trace.reason ?? null,
          // Convert the client stop point back to viewer col/row (1-indexed game squares).
          stopProtocolX: trace.x != null ? clientToProtocol(trace.x) : null,
          stopProtocolY: trace.y != null ? clientToProtocol(trace.y) : null,
          stopSquare: trace.x != null
            ? { col: Math.floor(clientToProtocol(trace.x) / 64), row: Math.floor(clientToProtocol(trace.y) / 64) }
            : null,
        } : 'no trace fn',
      });
      return;
    }
    if (req.method === 'GET' && path === '/edgecheck') {
      // Debug: trace the edge between two squares (?c1=&r1=&c2=&r2=) at several
      // radius/slide combos, so we can see what distinguishes a ledge wall
      // (must be rejected) from a corridor (must be allowed).
      const geo = session?.world?.geometry;
      if (!geo?.traceFineMoveClient) return json({ error: 'no geometry' });
      const u = new URL(req.url, 'http://x');
      const g = (k, d) => { const v = parseInt(u.searchParams.get(k), 10); return Number.isInteger(v) ? v : d; };
      const c1 = g('c1'), r1 = g('r1'), c2 = g('c2'), r2 = g('r2');
      const CF = 1024, HF = 512;
      const a = { x: (c1 - 1) * CF + HF, y: (r1 - 1) * CF + HF };
      const b = { x: (c2 - 1) * CF + HF, y: (r2 - 1) * CF + HF };
      const R = 248; // PLAYER_RADIUS
      const combos = [
        ['r1 nslide', { slide: false, playerRadius: 1 }],
        ['r1 slide',  { slide: true,  playerRadius: 1 }],
        ['R  nslide', { slide: false, playerRadius: R }],
        ['R  slide',  { slide: true,  playerRadius: R }],
      ];
      const out = combos.map(([name, opt]) => {
        const t = geo.traceFineMoveClient(a.x, a.y, b.x, b.y, opt);
        return { name, arrived: t.arrived, blocked: t.blocked, reason: t.reason ?? null };
      });
      return json({ from: [c1, r1], to: [c2, r2], results: out });
    }
    if (req.method === 'GET' && path === '/findpath') {
      // Debug: compute the fine A* from self to an arbitrary square (?c=&r=).
      // Used to diagnose "why is the mover oscillating" — shows exactly what
      // the A* finds (or doesn't) for a destination the router is targeting.
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      if (!me) return json({ error: 'no self' });
      const u = new URL(req.url, 'http://x');
      const dc = parseInt(u.searchParams.get('c'), 10);
      const dr = parseInt(u.searchParams.get('r'), 10);
      if (!Number.isInteger(dc) || !Number.isInteger(dr)) return json({ error: 'need ?c=<col>&r=<row>' });
      const F = 64, H = 32;
      const t0 = Date.now();
      const p = geo?.finePathProtocol
        ? geo.finePathProtocol(me.col * F + H, me.row * F + H, dc * F + H, dr * F + H, { step: 8, margin: 12 * F, maxNodes: 20000 })
        : { found: false, reason: 'no finePathProtocol' };
      return json({
        self: { col: me.col, row: me.row },
        to: { col: dc, row: dr },
        targetFineWalkable: geo?.fineWalkable ? geo.fineWalkable(dr, dc) : undefined,
        found: p.found,
        reason: p.reason ?? null,
        waypoints: (p.waypoints ?? []).map(w => ({ col: Math.round((w.x - H) / F) + 1, row: Math.round((w.y - H) / F) + 1 })),
        wpCount: p.waypoints?.length ?? 0,
        expanded: p.expanded ?? null,
        ms: Date.now() - t0,
      });
    }
    if (req.method === 'GET' && path === '/path3d') {
      // Debug: compute the fine path from self to the current target, plus a
      // raycast of the DIRECT line, for the 3D viewer. Waypoints are in
      // 0-indexed viewer coords (col/row, same as objects/self).
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      if (!me) return json({ error: 'no self' });
      const tid = session._tickDecide?.state?.()?.targetId ?? null;
      const t = tid != null ? c?.room?.objects?.get?.(tid) : null;
      if (!t || t.col == null) return json({ path: [], direct: null });
      const F = 64, H = 32; // KOD_FINENESS, half
      const sx = me.col * F + H, sy = me.row * F + H;
      const tx = t.col * F + H, ty = t.row * F + H;
      // The fine path (waypoints in protocol coords -> viewer col/row).
      let path = [];
      if (geo?.finePathProtocol) {
        try {
          const p = geo.finePathProtocol(sx, sy, tx, ty, { step: 8, margin: 12 * F, maxNodes: 4000 });
          if (p.found) {
            path = (p.waypoints ?? []).map(w => ({
              x: Math.round((w.x - H) / F) - 1, z: Math.round((w.y - H) / F) - 1,
            }));
          }
        } catch {}
      }
      // Raycast the DIRECT line (client coords for traceFineMoveClient).
      let direct = null;
      if (geo?.traceFineMoveClient) {
        try {
          const trace = geo.traceFineMoveClient(protocolToClient(sx), protocolToClient(sy), protocolToClient(tx), protocolToClient(ty), { slide: false });
          direct = {
            blocked: !!trace.blocked,
            moved: !!trace.moved,
            reason: trace.reason ?? null,
            // Where the direct line stops, in viewer col/row (0-indexed).
            stopX: trace.x != null ? Math.floor(clientToProtocol(trace.x) / 64) - 1 : null,
            stopZ: trace.y != null ? Math.floor(clientToProtocol(trace.y) / 64) - 1 : null,
          };
        } catch (e) { direct = { blocked: false, error: e.message }; }
      }
      json({ path, direct, self: { x: me.col - 1, z: me.row - 1 }, target: { x: t.col - 1, z: t.row - 1 } });
      return;
    }
    if (req.method === 'GET' && path === '/probe') {
      // Debug: report the character's position, neighbor walkability,
      // and the geometry state. Used to diagnose stuck-on-a-ledge.
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      if (!me) return json({ error: 'no self' });
      const neighbors = {};
      const dirs = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
      for (const [dir, [dc, dr]] of Object.entries(dirs)) {
        const nc = me.col + dc, nr = me.row + dr;
        const f = geo?.fineWalkable ? geo.fineWalkable(nr, nc) : undefined;
        const s = geo?.standable ? geo.standable(nr, nc) : undefined;
        neighbors[dir] = { col: nc, row: nr, fine: f, coarse: s };
      }
      // The target and the engage square
      const tid = session._tickDecide?.state?.()?.targetId ?? null;
      const t = tid != null ? c?.room?.objects?.get?.(tid) : null;
      // Reachability from me to the target
      let reach = null;
      if (t && geo?.finePathProtocol) {
        const p = geo.finePathProtocol(
          me.col * 64 + 32, me.row * 64 + 32,
          t.col * 64 + 32, t.row * 64 + 32,
          { step: 8, margin: 12 * 64, maxNodes: 20000 });
        reach = { found: p.found, waypoints: p.waypoints?.length ?? 0, expanded: p.expanded ?? null, reason: p.reason ?? null };
      }
      json({
        pos: { col: me.col, row: me.row },
        myHeight: geo?.fineHeightAt ? geo.fineHeightAt(me.col * 64 + 32, me.row * 64 + 32) : null,
        neighbors,
        target: t ? { col: t.col, row: t.row, name: c?.rsc?.get?.(t.nameRsc) } : null,
        reach,
        geoReady: !!geo?.collisionReady,
        // Equipment + inventory + spells, for debugging the caster combat.
        equipment: (() => { try { const e = c.equipment?.(); return e ? { known: e.known, equipped: e.equipped.map(o => o.name) } : null; } catch { return 'err'; } })(),
        inventory: (() => { try { const inv = c.inventory ?? []; return inv.map(o => ({ n: c.rsc?.get?.(o.nameRsc) ?? o.name ?? '', id: o.id ?? null, count: o.count ?? o.amount ?? 1, flags: o.flags ?? null, rarity: o.rarity ?? null })); } catch { return 'err'; } })(),
        spells: (c.spells ?? []).map(s => ({ name: s.name, id: s.id })),
        // Any active effects / enchantments the client tracks.
        effects: (c.effects && typeof c.effects === 'function') ? c.effects() : (c.activeEffects ?? null),
        abilities: (c.abilities && typeof c.abilities === 'function') ? c.abilities() : (c.abilities ?? null),
      });
      return;
    }

    if (req.method === 'GET' && path === '/stepmask') {
      // Debug: for each of the 8 neighbors of self, report fineWalkable, standable,
      // AND moverStepLands (the actual step validator walkTo uses). This distinguishes
      // "the square is walkable" from "you can actually STEP to it from where you are."
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      if (!me) return json({ error: 'no self' });
      const out = [];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = me.row + dr, nc = me.col + dc;
          out.push({
            dir: [dr, dc],
            to: { col: nc, row: nr },
            fine: geo?.fineWalkable ? geo.fineWalkable(nr, nc) : undefined,
            standable: geo?.standable ? geo.standable(nr, nc) : undefined,
            stepLands: geo?.moverStepLands ? geo.moverStepLands(me.row, me.col, nr, nc) : undefined,
          });
        }
      }
      json({ self: { col: me.col, row: me.row }, hasStepMask: !!geo?._stepMask, cols: geo?.cols, rows: geo?.rows, neighbors: out });
      return;
    }

    if (req.method === 'GET' && path === '/traceline') {
      // Debug: sample fineWalkable along the direct line from self to a target square,
      // showing which square along the path the fine grid says is NOT walkable. This is
      // the exact thing the per-microstep check in traceFineMoveClient blocks on.
      const c = session.client;
      const me = c?.self;
      const geo = session?.world?.geometry;
      if (!me || !geo) return json({ error: 'no self or geometry' });
      const url2 = new URL(req.url, 'http://x');
      const tcol = Number(url2.searchParams.get('col') ?? me.col + 1);
      const trow = Number(url2.searchParams.get('row') ?? me.row);
      const x0 = me.col * 64 + 32, y0 = me.row * 64 + 32;  // protocol center
      const x1 = tcol * 64 + 32, y1 = trow * 64 + 32;
      const samples = [];
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const n = Math.max(2, Math.ceil(dist / 8));  // sample every ~8 protocol units
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const sx = x0 + (x1 - x0) * t, sy = y0 + (y1 - y0) * t;
        const sc = Math.floor(sx / 64), sr = Math.floor(sy / 64);
        const fw = geo.fineWalkable ? geo.fineWalkable(sr, sc) : undefined;
        const st = geo.standable ? geo.standable(sr, sc) : undefined;
        samples.push({ t: +t.toFixed(2), sq: [sc, sr], fineWalkable: fw, standable: st });
      }
      // Collapse consecutive same-square samples
      const collapsed = [];
      for (const s of samples) {
        const last = collapsed[collapsed.length - 1];
        if (!last || last.sq[0] !== s.sq[0] || last.sq[1] !== s.sq[1]) collapsed.push(s);
      }
      json({ from: { col: me.col, row: me.row }, to: { col: tcol, row: trow }, path: collapsed });
      return;
    }

    if (req.method === 'GET' && path === '/movecheck') {
      // Debug: run validateFineTarget for the 4 cardinal neighbors and report the
      // exact refusal reason (room_security_unknown, geometry_blocked, etc.). This
      // distinguishes "the step mask says ok" from "validateFineTarget refuses the move."
      const c = session.client;
      const me = c?.self;
      if (!me) return json({ error: 'no self' });
      const geo = session?.world?.geometry;
      const out = {
        self: { col: me.col, row: me.row, x: me.x, y: me.y },
        roomSecurity: c?.room?.security,
        geoSecurity: geo?.security,
        collisionInvalidated: c?.room?.collisionInvalidated ?? null,
        inGame: c?.state,
      };
      if(url.searchParams.has('x')||url.searchParams.has('y')){
        const x=Number(url.searchParams.get('x')),y=Number(url.searchParams.get('y'));
        if(!Number.isFinite(x)||!Number.isFinite(y)||!url.searchParams.has('x')||!url.searchParams.has('y'))return json({error:'movecheck needs named finite x and y'},400);
        const options={slide:url.searchParams.get('slide')==='1',fall:url.searchParams.get('fall')==='1',timedFall:url.searchParams.get('timed_fall')==='1'};
        out.query={x,y,...options};out.vertical_motion=session.collisionVertical??null;
        out.validation=session.validateFineTarget(x,y,options);
        return json(out);
      }
      const half = 32;
      out.neighbors = [];
      for (const [dir, dc, dr] of [['E',1,0],['W',-1,0],['N',0,-1],['S',0,1]]) {
        const nc = me.col + dc, nr = me.row + dr;
        const tx = nc * 64 + half, ty = nr * 64 + half;
        let v = null;
        try { v = session.validateFineTarget?.(tx, ty, { slide: true }); } catch (e) { v = { error: e.message }; }
        out.neighbors.push({ dir, to: { col: nc, row: nr },
          validation: v ? { available: v.available, moved: v.moved, blocked: v.blocked, reason: v.reason, note: v.note } : null });
      }
      json(out);
      return;
    }

    if (req.method === 'GET' && path === '/log') {
      const n = Number(url.searchParams.get('n') || 50);
      json({ lines: logLines.slice(-n) });
      return;
    }

    // A DORMANT KEEPER IS NOT LOGGED IN BY A JOIN OR A REJOIN, only by /wake. Answered 423 and
    // never 409: a broker reads 409 from /rejoin as "this port belongs to somebody else" and retires
    // it, while any other refusal leaves a live keeper alone -- so even a broker that predates
    // dormancy does the right thing with a keeper that is deliberately out.
    const refuseWhileDormant = () => {
      if (!dormancy) return false;
      json({ ok: false, dormant: true, dormancy,
        error: `keeper is dormant (${dormancy.reason}, wakes ${dormancy.wake}); POST /wake to bring it back` }, 423);
      return true;
    };

    // GO DORMANT. The body is a dormancy request (m59-dormancy.mjs normalizeDormancy) inside the
    // usual addressed envelope; a malformed one is refused with its reason and changes nothing.
    if (req.method === 'POST' && path === '/dormant') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      const { agent: _a, character: _c, keeper_pid: _p, ...request } = asked;
      let rec;
      try { rec = normalizeDormancy(request); }
      catch (e) { json({ ok: false, error: e.message }, 400); return; }
      json({ ok: true, dormancy: await goDormant(rec) });
      return;
    }

    if (req.method === 'POST' && path === '/wake') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      try {
        if (asked.refresh_orders === true && neverHeldBody() && dormancy) refreshPendingOrders();
        const r = await wakeFromDormancy(String(asked.why ?? 'asked to wake'), String(asked.by ?? 'unattributed'));
        json({ ok: true, ...r, in_game: inGame, connected: !!session.live });
      } catch (e) {
        json({ ok: false, woke: true, error: `woke, but the login failed: ${e.message}; retrying` }, 502);
      }
      return;
    }

    if (req.method === 'POST' && path === '/join') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      if (refuseWhileDormant()) return;
      const cooperative=cooperativeReconnectRefusal(session,{host:credHost,port:credPort});
      if(cooperative){json(cooperative,423);return;}
      if (!joinWanted) changeJoinIntent(true);
      await join();
      json({ ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/leave') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      changeJoinIntent(false);
      if (autopilot) autopilot.stop('keeper leave');
      if (session.client) {
        try { session.client.close(); } catch {}
      }
      // A retry may already be inside login. It must see the invalidated generation and
      // settle before this endpoint can truthfully report that the character stayed out.
      await keeperJoinInFlight?.promise?.catch(() => null);
      if (session.client) { try { session.client.close(); } catch {} }
      inGame = false;
      json({ ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/rejoin') {
      // THE ONE THAT ACTUALLY DID THE DAMAGE. This handler ignores the posted body entirely
      // — `join()` below takes no arguments and uses this process's own account and
      // password — so a misaddressed rejoin never logged anybody in as somebody else. What
      // it did was drop a stranger's socket and re-log them in as themselves, every 45s, for
      // as long as the guessing broker was up. That is the `ACCOUNT ... in use; new
      // connection overrides old one` line in the server log.
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      if (refuseWhileDormant()) return;
      const cooperative=cooperativeReconnectRefusal(session,{host:credHost,port:credPort});
      if(cooperative){json(cooperative,423);return;}
      changeJoinIntent(true);
      if (autopilot) autopilot.stop('rejoin');
      if (session.client) {
        try { session.client.close(); } catch {}
      }
      inGame = false;
      await new Promise(r => setTimeout(r, 1000));
      await join();
      json({ ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/pass') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      if (WATCHING) { json({ ok: false, watching: true, error: 'watching a person play; this keeper never drives' }); return; }
      if (autopilot?.running) {
        log(`[keeper] ${agent} forced pass`);
        // Force a pass by stopping and restarting
        autopilot.stop('forced pass');
        await new Promise(r => setTimeout(r, 500));
        autopilot.start();
      }
      json({ ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/policy') {
      const body = JSON.parse(await readBody(req));
      // A WRITE IS ADDRESSED LIKE EVERY OTHER WRITE. See `keeperEnvelope` in
      // m59-broker.mjs: a broker that has guessed this port would otherwise re-policy a
      // stranger's character, and a policy is the least visible thing you can change —
      // no logout, no server line, just somebody else's fleet quietly hunting the wrong
      // creature in the wrong room. Fails OPEN on an unaddressed body, as everywhere else.
      if (!requireAddressedWrite(req, body)) return;
      // FIVE RESERVED KEYS, NONE OF WHICH IS A POLICY FIELD. `agent`, `character`, and
      // `keeper_pid` are the exact process identity envelope.
      // `mode` lives on the Autopilot object, not in `policy` — assigning it into the
      // policy would leave a `policy.mode` that looks authoritative and is read by nothing,
      // which is the `purpose`-shaped bug this repository has already paid for once.
      // `by` IS THE FIFTH RESERVED KEY, and it is what the one existing log line lacked.
      // Twenty-one `policy updated` lines in a single process, none of them naming a
      // writer, could not answer "who reverted my spot policy" — which was the entire
      // question after deaths #24, #25 and #26. Stripped here rather than applied, for
      // exactly the reason the two keys above it are: a `policy.by` that looks
      // authoritative and is read by nothing is the `purpose`-shaped bug again.
      // `replace` IS THE SIXTH: replace the ORDER COPY instead of merging into it. Orders merge
      // because a push is normally a few keys, and that is exactly wrong for installing a whole
      // order set — every key the old orders had and the new ones do not survives. It is taken
      // only while the keeper is OUT of the world: the next join builds a fresh autopilot from
      // defaults plus this copy, so the result is exact, and a live autopilot is never left
      // holding half of each. The shadow clone uses it to give each copy its original's orders.
      const { agent: _addressed, character: _character, keeper_pid: _keeperPid,
              mode: wantMode, by: writtenBy, replace: replaceOrders, ...fields } = body;
      if (replaceOrders === true) {
        if (inGame) { json({ ok: false, error: 'replace is taken only while out of the world (POST /leave first); it takes effect at the next join' }, 409); return; }
        policy = {};
        // The Autopilot object is CACHED per session (autopilotFor) and survives leave/join, so
        // its policy is put back to the defaults this process captured at its first join too —
        // otherwise the join merges the new orders over the old ones and nothing was replaced.
        if (autopilot?.policy && defaultPolicy) {
          for (const k of Object.keys(autopilot.policy)) delete autopilot.policy[k];
          Object.assign(autopilot.policy, structuredClone(defaultPolicy));
        }
      }
      const applied = [];
      let modeChange = null;
      // THE SPOT INVARIANT, ON THE RECEIVING SIDE TOO. The broker coerces before it pushes,
      // but a push can arrive from anything holding this port, and `Object.assign` below
      // will merge whatever it is handed. Two things happen here: `useSafeSpots` is forced
      // true (it is the always-on non-combat facility, not a choice), and a legacy
      // `requireSafeWall` is adopted into `pullToSafeWall` so a push written before the
      // 2026-09-10 rename keeps meaning what it said.
      const coercedSpots = coerceSpotPair(fields);
      // A FARM STRATEGY'S OWN VALUES ARE NOT ORDERS, even when a push carries them back. A writer
      // that read the effective policy and sent it whole (every broker before the fix, the
      // policy_control path, anything holding this port) hands the file's overlay back as if it
      // had been ordered; merged into the order copy below it was carried across every rejoin and
      // restart, credited 'carry', and survived the file's unassignment — Floyd's spareCreatures
      // ["spider"], 2026-10-03 (m59-strategy-engine.mjs, "THE LEAK"). An ECHO of the file's value
      // stays out of the order copy; a RESTATEMENT of what the file is shadowing goes into it but
      // not over the live overlay, which would only make the file reassert on every push.
      // `pushed` is everything the writer sent; `orderFields` is what reaches the order copy; and
      // `fields`, trimmed in place, is what reaches the live policy.
      const pushed = { ...fields };
      const strategyEcho = autopilot?.farmStrategyPushEcho?.(pushed) ?? { echo: [], restated: [] };
      const orderFields = { ...pushed };
      for (const k of strategyEcho.echo) { delete orderFields[k]; delete fields[k]; }
      for (const k of strategyEcho.restated) delete fields[k];
      // The boot orders move with the live ones. See the `let policy` / `let mode`
      // declarations: without this the push survives only until the next rejoin.
      Object.assign(policy, orderFields);
      if (wantMode) mode = wantMode;
      if (autopilot) {
        // Captured before the merge — a diff needs both sides and `Object.assign` destroys
        // the first one. Shallow is right: policy fields are compared by value below.
        const before = { ...autopilot.policy };
        Object.assign(autopilot.policy, fields);
        applied.push(...Object.keys(pushed));
        // ONE ANSWER PER KEY: credit only what this push CHANGED (the broker sends the whole policy
        // every time), to the faculty holder when one holds it, else to the push and its writer.
        autopilot.policySources?.markChanged(
          Object.fromEntries(Object.keys(fields).map(k => [k, before[k]])), fields,
          k => sourceForPush(k, { facultyOf: x => KEY_FACULTY[x] ?? null,
                                  ownerOf: f => autopilot.facultyOwner?.(f) ?? 'keeper' }),
          { by: writtenBy ?? null });
        // And the farming strategy answers for its keys again — at once, not a pass later — while
        // the keeper owns their faculties; a changed assignment loads (or releases) its file here.
        await autopilot.applyFarmStrategy?.('policy push');
        // A PUSH THE STRATEGY UNDID SAYS SO, OUT LOUD. The broker's autopilot tool reports
        // farm_strategy_shadows, but a policy_control push arrives here and its reply is read by
        // nobody: an operator's fleet-wide overfarm change (2026-10-02) would have been silently
        // reverted on every character with a file. So any pushed key that no longer reads what was
        // pushed, because the strategy reasserted it, is logged once per push at error level.
        if (autopilot.policy?.farmStrategy) {
          const undone = Object.keys(fields).filter(k => k !== 'farmStrategy'
            && JSON.stringify(autopilot.policy[k]) !== JSON.stringify(fields[k]));
          if (undone.length) console.error(`[strategy] ${agent} farm strategy "${autopilot.policy.farmStrategy}" ` +
            `kept its own value for ${undone.join(', ')}; the pushed value${undone.length > 1 ? 's are' : ' is'} ` +
            `held underneath and return if the strategy is unassigned | by ${writtenBy ?? 'unattributed'}`);
        }
        if (Object.hasOwn(fields, 'partner'))
          rememberFileSpotPartner(agent, autopilot.policy.partner ?? null);
        // `this.mode` is consulted fresh on every pass (m59-autopilot.mjs: `this.mode ===
        // 'farm'`), so this lands on the next decision without restarting the loop or
        // dropping the socket. Restarting the keeper was the only way to change a mode
        // before this, and it costs a logout and a rejoin sweep per character.
        if (wantMode && wantMode !== autopilot.mode) {
          modeChange = { from: autopilot.mode ?? null, to: wantMode };
          autopilot.mode = wantMode;
        }
        // WHAT IT WAS, NOT ONLY WHAT IT NOW IS.
        //
        // This line used to print the incoming fields flat, so a push and a revert of the
        // same flag looked identical — both just show the new value — and nothing said who
        // sent either. `before` is captured above the merge; the diff is the pair of
        // values, and `by` is the writer the broker now names on the wire. An older broker
        // sends no `by`, which reads as "unattributed" rather than as a lie.
        const rows = policyDiff(before, autopilot.policy)
          .filter(r => Object.hasOwn(fields, r.key));
        log(`[keeper] ${agent} policy updated: ` +
            (rows.length ? formatPolicyDiff(rows) : 'no field changed value') +
            ` | asked: ${JSON.stringify(pushed)}` +
            ` | by ${writtenBy ?? 'unattributed (a keeper-policy push that named no writer)'}` +
            (modeChange ? ` | mode ${modeChange.from} -> ${modeChange.to}` : '') +
            (coercedSpots.length
              ? ` | coerced ${coercedSpots.map(c => `${c.key} ${c.from} -> ${c.to}`).join(', ')}`
              : ''));
      }
      // REPORT WHAT LANDED, NOT `ok: true`. This endpoint exists because a policy change
      // that silently did nothing is indistinguishable from one that worked, so a bare
      // acknowledgement would rebuild the exact failure on the receiving side. `applied`
      // is also the version marker the broker reads to tell a real confirmation from an
      // older keeper's reflexive ok.
      json({ ok: true, agent, applied, mode: autopilot?.mode ?? null,
             mode_changed: modeChange, running: !!autopilot?.running,
             // Same argument as `applied`: a field that was accepted and then changed must
             // ride back, or the pusher believes it got what it asked for.
             ...(coercedSpots.length ? { coerced: coercedSpots } : {}),
             // Keys this push carried that were the strategy's own values (or what it shadows):
             // accepted, and kept out of the orders / the live overlay respectively.
             ...(strategyEcho.echo.length || strategyEcho.restated.length
               ? { strategy_echo: { not_orders: strategyEcho.echo, orders_underneath: strategyEcho.restated } } : {}),
             // A strategy is assigned: what it did with this push (applied, shadowed, yielded, refused).
             ...(autopilot?.policy?.farmStrategy ? { farm_strategy: autopilot.farmStrategyStatus?.() ?? null } : {}),
             no_autopilot: !autopilot });
      return;
    }

    if (req.method === 'POST' && path === '/pause') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      log(`[keeper] ${agent} pause requested`);
      if (autopilot) autopilot.stop('paused for testing');
      json({ ok: true, paused: true });
      return;
    }

    if (req.method === 'POST' && path === '/resume') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      log(`[keeper] ${agent} resume requested`);
      if (WATCHING) { json({ ok: false, watching: true, error: 'watching a person play; this keeper never drives' }); return; }
      if (autopilot && !autopilot.running) {
        autopilot.start();
        json({ ok: true, resumed: true });
      } else {
        json({ ok: true, already_running: true });
      }
      return;
    }

    // THE WAR RESTART HANDOFF (see `handoff` above). `{cancel: true}` withdraws it -- the
    // broker's replacement failed to come up, so this keeper simply carries on.
    if (req.method === 'POST' && path === '/handoff') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      if (asked.cancel) {
        handoff = null;
        consumeCarry(CARRY_FILE);
        log(`[keeper] ${agent} handoff cancelled; carrying on`);
        json({ ok: true, handoff: null });
        return;
      }
      const ms = Math.min(600_000, Math.max(10_000, Number(asked.timeout_ms) || 120_000));
      handoff = { since: Date.now(), deadline: Date.now() + ms };
      cancelInitialJoinRetry();
      writeAssignmentCarry('handoff');
      log(`[keeper] ${agent} handing off: no reconnect from here; exits when the replacement logs in`);
      json({ ok: true, handoff, connected: !!session.live, in_game: inGame });
      return;
    }

    if (req.method === 'POST' && path === '/stop') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      log(`[keeper] ${agent} stop requested`);
      armShutdownWatchdog('POST /stop');
      writeAssignmentCarry('stop');
      changeJoinIntent(false);
      if (autopilot) autopilot.stop('keeper stop');
      try { disconnectKeeperClient(session.client); } catch {}
      saveFinalState();
      // Let the acknowledgement reach the verified caller before ending the process.
      json({ ok: true });
      setImmediate(async () => {try{await session.playerEvidence?.close?.();}finally{process.exit(0);}});
      return;
    }

    // THE CANCEL THAT LEFT NO TRACE, AND IT WAS 75 OF THE FLEET'S 98 LOST JOURNEYS.
    //
    // This bumped `movementGeneration` directly. That is enough to stop the walk — every
    // movement checks the generation — and it skips `Session.cancelMovement`, which is the
    // only thing that writes `lastMovementCancel`. So the journey died reporting "movement
    // cancelled by a newer command", the ledger had no caller to name, and the commonest
    // way a journey ends in this fleet was also the one way that recorded nothing about
    // itself. Measured 2026-09-05: 98 cancelled journeys in twenty minutes, 23 with a name.
    //
    // Going through cancelMovement costs nothing here and buys attribution everywhere. The
    // caller may pass its own `why`; the default names the endpoint rather than pretending
    // to know who called it, because a guessed attribution is worse than an admitted gap.
    if (req.method === 'POST' && path === '/cancel') {
      const asked = JSON.parse(await readBody(req).catch(() => '{}') || '{}');
      if (!requireAddressedWrite(req, asked)) return;
      const led = ledByCommander(asked.commander_by);
      if (led && !(asked.control_token && asked.control_token === session.job?.controlToken)) { json({ ok: false, cancelled: false, error: led, code: 'commander' }, 409); return; }
      const why = typeof asked.why === 'string' && asked.why.trim()
        ? asked.why.trim().slice(0, 80)
        : 'POST /cancel with no caller named';
      const origin = moveOrigin(asked.origin ?? null, { source: 'unattributed', name: 'POST /cancel' });
      if (autopilot?.cancelJourney) autopilot.cancelJourney(why, asked.control_token ?? null, origin);
      else session.cancelMovement(asked.control_token ?? null, why, { origin });
      json({ ok: true, cancelled: true, why });
      return;
    }

    // THE SECOND `/action` SWITCH, REACHED ONLY BY FALLING OUT OF THE FIRST. Its guard used
    // to be a second `path === '/action'` test, which the first block always won — see the
    // note on `actionFallthrough` above. The body arrives already parsed because the request
    // stream was consumed up there.
    if (actionFallthrough) {
      const { name, args } = actionFallthrough;
      try {
        await session.runCommand(async () => {
        let result;
        switch (name) {
          case 'walk':
            result = await asWalkOrder(args, `r${args.row}c${args.col}`,
              () => walkOrNavigate(session, args, args));
            break;
          case 'travel': {
            // EVERY NAME THE PROXY HAS USED, AND A LOUD REFUSAL WHEN THERE IS NONE.
            //
            // The broker's KeeperProxy sent `toRoomNum` and this read `to ?? room`, so
            // `dest` was undefined and session.travel(undefined) answered "no route from
            // 586 to undefined in the graph" -- a sentence that looks exactly like a
            // routing failure and is actually a wiring failure. Every travel through the
            // broker went nowhere from the day the keeper split landed, and the fleet
            // reported it as bad terrain.
            const dest = args.to ?? args.room ?? args.toRoomNum;
            if (dest == null) {
              result = { error: 'travel: no destination given (expected to/room/toRoomNum)',
                         args_seen: Object.keys(args ?? {}) };
              break;
            }
            const maxHops = args.maxHops ?? 5;
            result = await session.travel(dest, { maxHops, origin: callerOrigin(args) });
            break;
          }
          case 'go': {
            // AN ARGUMENT THIS VERB DOES NOT TAKE IS A REFUSAL, NOT A DEFAULT.
            //
            // `go` takes a ROOM (`to`), and with no room it treats EVERY exit as a candidate
            // and leaves by whichever `leaveViaAny` prefers. So a caller that says
            // `{ direction: 'west' }` — a plausible thing to type, and not a key this verb has
            // — gets neither west nor an error: it gets 'go anywhere'.
            //
            // MEASURED 2026-09-10, on a 20-health character at 3 health in the Forest of Farol
            // with seven spiders in it. The west door was 15 rows away at r18c1; the exit this
            // chose was the SOUTH door at r49c27, 16 rows the other way and 26 columns across
            // the room. She died on the walk. The request was mine and it was malformed — and a
            // malformed request that silently becomes a different, longer errand is the failure
            // this repository names explicitly: an unrecognised key is REPORTED, never applied
            // and never dropped, because a setting that silently does nothing is how `purpose`
            // stayed out of a schema for a year with every audit switched off.
            //
            // The no-destination behaviour is left alone — something may rely on it — but it
            // can now only be reached by asking for it and nothing else.
            {
              const takes = ['to', 'room'];
              const unknown = Object.keys(args ?? {}).filter(k => !takes.includes(k));
              if (unknown.length) {
                result = { error: `go takes { to: <room number> } and does not take ` +
                                  `${unknown.join(', ')}. With no destination it leaves by ANY ` +
                                  `exit, which is not what a named direction meant to ask for: ` +
                                  `pass the room number, or use go_exact with to/col/row.`,
                           takes, ignored: unknown };
                break;
              }
            }
            const dest = args.to ?? args.room;
            const exits = session.world?.exits?.() ?? [];
            const candidates = dest != null ? exits.filter(e => e.to === Number(dest)) : exits;
            if (!candidates.length) {
              result = { error: `no exit to ${dest}`, exits: exits.map(e => ({ kind: e.kind, to: e.to, col: e.stand_on?.col, row: e.stand_on?.row })) };
            } else {
              result = await session.leaveViaAny(candidates);
            }
            break;
          }
          case 'go_exact': {
            // Use one specific exit square from the live world's published set. This is
            // intentionally narrower than `go`: it cannot reorder the candidates or inject
            // a stale baked anchor ahead of the square an operator has just observed. The
            // ordinary leaveVia path still performs the approach, BSP/fine-position checks,
            // outward-edge validation, pacing, and room-change confirmation.
            const dest = Number(args.to ?? args.room);
            const col = Number(args.col), row = Number(args.row);
            const c = session.need();
            const me = c.self;
            if (!Number.isFinite(dest) || !Number.isInteger(col) || !Number.isInteger(row)) {
              result = { error: 'go_exact requires integer to, col, and row' };
              break;
            }
            if (!me || me.col !== col || me.row !== row) {
              result = { error: 'not standing on the requested exit square',
                         expected: { col, row },
                         actual: me ? { col: me.col, row: me.row } : null };
              break;
            }
            const exits = session.world?.exits?.() ?? [];
            const exact = exits.find(e => Number(e.to) === dest
              && Number(e.stand_on?.col) === col && Number(e.stand_on?.row) === row);
            if (!exact) {
              result = { error: 'the live world does not publish that exact exit square',
                         requested: { to: dest, col, row },
                         exits: exits.filter(e => Number(e.to) === dest).map(e => ({
                           kind: e.kind, to: e.to, col: e.stand_on?.col, row: e.stand_on?.row,
                         })) };
              break;
            }
            result = await session.leaveVia(exact);
            break;
          }
          case 'attack': {
            const targetId = args.target ?? args.id;
            if (!targetId) {
              result = { error: 'no target id' };
            } else {
              const c = session.need();
              const tgt = c.room?.objects?.get?.(targetId);
              if (!tgt) {
                result = { error: `target ${targetId} not in room` };
              } else {
                const me = c.self;
                if (!me) {
                  result = { error: 'position unknown' };
                } else {
                  // Face the target
                  const deg = Math.atan2(tgt.row - me.row, tgt.col - me.col) * 180 / Math.PI;
                  await c.face(deg);
                  // Attack
                  c.attack(targetId);
                  await new Promise(r => setTimeout(r, 500));
                  // Check if it died
                  const after = c.room?.objects?.get?.(targetId);
                  result = { sent: true, killed: !after, target: tgt.nameRsc ? c.rsc?.get?.(tgt.nameRsc) : String(targetId) };
                }
              }
            }
            break;
          }
          case 'face': {
            const c = session.need();
            c.face(args.degrees ?? 0);
            result = { sent: true };
            break;
          }
          case 'cast': {
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const spellName = String(args.spell ?? '').toLowerCase();
            const spell = (c.spells ?? []).find(sp => {
              const n = c.rsc?.get?.(sp.nameRsc) ?? sp.name ?? '';
              return n.toLowerCase() === spellName;
            });
            if (!spell) {
              result = { error: `spell not found: ${spellName}` };
            } else if (minorHealBlockedByKarma(c.stat('karma'), spellName)) {
              result = { error: 'Minor Heal is disabled at negative karma' };
            } else {
              // A TARGETED SPELL SENT WITH NO TARGETS IS REFUSED IN SILENCE.
              //
              // This handler used to call `c.cast(spell.id, [])` unconditionally, dropping
              // `args.target` on the floor. It was written for the self-cast case — the
              // comment below is all about blink — and every spell that takes a target has
              // therefore been dead on a keeper-backed character, which is every character
              // on a keeper-process broker.
              //
              // The server says NOTHING about it. `GetNumSpellTargets` is 1 for remove
              // curse, and `CanPayCosts` opens with `if Length(lTargets) <> 1 return FALSE`
              // (remcurse.kod:70) — before any MsgSendUser — so the cast simply does not
              // happen: no message, no mana spent, no reagent consumed. Measured on prod
              // 2026-09-09: `cast: true` and `mana_spent: 0` for thirty consecutive casts
              // while the same spell worked perfectly through the broker's own path, which
              // resolves targets. That difference is the whole bug.
              //
              // Resolved the same way m59-broker.mjs:5617 `resolveTarget` does it — by id
              // when given a number, otherwise by name against what is in the room — so the
              // two paths agree about what "target" means.
              let targets = [];
              if (args.target !== undefined && args.target !== null && args.target !== '') {
                const raw = args.target;
                let hit = null;
                if (typeof raw === 'number' || /^\d+$/.test(String(raw))) {
                  hit = { id: Number(raw) };
                } else {
                  const found = c.find?.(String(raw)) ?? [];
                  hit = found[0] ?? null;
                }
                if (!hit) { result = { error: `nothing here matches "${raw}"` }; break; }
                targets = [hit.id];
              }
              // A cast needs CONCENTRATION: any move or turn packet we send while the
              // spell is charging interrupts it and the cast fails. The tick driver
              // sends move/turn at 10Hz, so it would break the cast instantly. Freeze
              // the loop (hold the character perfectly still) and wait for the cast
              // to actually resolve — blink takes SEVERAL seconds, not the ~1s a
              // simple attack does. We wait for the `moved` event (the server confirms
              // the character relocated) or a max timeout, rather than a fixed short
              // hold that would unfreeze too early and let the next move packet kill
              // the cast.
              // HOLD STILL FOR THE SPELL'S OWN TRANCE, NOT FOR A BLINK-SHAPED GUESS.
              //
              // This used to freeze the tick loop and then wait for a `moved` event, capped
              // at 15s. That is exactly right for BLINK, which is what it was written for:
              // the relocation IS the completion. It is wrong for every other spell with a
              // casting time, because no `moved` ever arrives — so the wait ran to its cap
              // and, for anything charging longer than 15s, unfroze the loop mid-cast.
              //
              // `enchant weapon` charges for THIRTY seconds (enchwp.kod:52) and every cast
              // of it on the shadow fleet fizzled inside two. Freezing the tick loop was
              // never enough on its own either: a keeper sits down from several paths the
              // loop does not own, and resting raises EVENT_REST, which breaks the trance
              // just as surely as a move packet does. So the hold goes on the PACER, which
              // is the single door every packet leaves by, and the caller sizes it from the
              // spell rather than from a default that suits one spell.
              // A CASTING STRATEGY MAY DRESS FOR THIS CAST FIRST (m59-castrite.mjs). Its gear steps
              // run BEFORE the hold below, because an item use during the trance fizzles it.
              const room = c.room?.id;
              const save = c.idsAsOf?.().last_save_at;
              const castBodyCurrent = () => session.client === c && c.room?.id === room &&
                c.idsAsOf?.().last_save_at === save;
              const standing = () => c.lastPostureCommand?.verb === 'stand' &&
                c.lastPostureCommand.room_object_id === room;
              await withCastRite(session, { spell, targets, why: 'keeper action' }, async () => {
                const loop = session._tickLoop;
                const pacer = session.pacer;
                const hold = Math.min(60_000, Number(args.holdMs) > 0 ? Number(args.holdMs) : 15_000);
                let holdUntil = null;
                let wasFrozen;
                const armHold = ms => {
                  if (holdUntil === null && loop) {
                    wasFrozen = loop._frozen;
                    loop._frozen = true;
                  }
                  holdUntil = pacer.holdForCast(ms, `casting ${spellName}`);
                };
                try {
                  // Both packets count against the server's five-per-second budget. Use the
                  // keeper's Pacer for each, and reuse a broker stand in this room. If we need
                  // to stand ourselves, fence queued rest before it can undo the preparation.
                  if (!standing()) {
                    const stood = await pacer.submit('stand', () => {
                      if (!castBodyCurrent() || pacer.holdStatus().active) return false;
                      armHold(Math.max(hold, 2000));
                      c.stand();
                      return true;
                    }, 0, { urgent: true });
                    if (stood !== true) {
                      result = { error: `${spellName} could not establish casting posture` };
                      return;
                    }
                  }
                  const sent = await pacer.submit('cast', () => {
                    if (!castBodyCurrent() || !standing() ||
                        !(c.spells ?? []).some(current => current.id === spell.id && current.nameRsc === spell.nameRsc))
                      return { error: `${spellName} casting conditions changed before sending` };
                    const held = pacer.holdStatus().active;
                    if (holdUntil === null ? held : !held || pacer.holdUntil !== holdUntil)
                      return { error: `${spellName} concentration hold changed before sending` };
                    armHold(hold);
                    const since = c.evSeq;
                    const startedAt = Date.now();
                    return c.cast(spell.id, targets) === false
                      ? { error: `${spellName} was vetoed before sending` } : { since, startedAt };
                  }, 1050, { urgent: true });
                  if (sent?.since == null) {
                    result = { error: sent?.error ?? `${spellName} was held before sending` };
                    return;
                  }
                  // Stop as soon as the server has decided, or wait out the full charge.
                  const w = await c.waitFor({
                    since: sent.since, kinds: ['moved', 'message'], timeoutMs: hold,
                    match: e => e.kind === 'moved'
                      || (e.kind === 'message' && /fizzles|unsuccessful in casting|is now dedicated|already/i.test(String(e.text ?? '')))
                      // A REFUSAL IS A DECISION TOO (2026-12-06: "too far away to hit with splash of acid", karma and
                      // reagent refusals each held the keeper frozen -- no move, no fight -- for the full 15 s).
                      || (e.kind === 'message' && classifyCast([String(e.text ?? '')]) != null),
                  });
                  const moved = (w.events ?? []).filter(e => e.kind === 'moved');
                  const said = (w.events ?? []).filter(e => e.kind === 'message').map(e => String(e.text));
                  result = { sent: true, spell: spellName, targets, held_ms: Date.now() - sent.startedAt,
                             relocated: moved.length > 0, timedOut: w.timedOut, said,
                             suppressed: pacer.holdStatus().dropped ?? null };
                } finally {
                  if (holdUntil !== null && pacer.holdUntil === holdUntil) pacer.releaseCastHold();
                  if (holdUntil !== null && loop && session._tickLoop === loop) loop._frozen = wasFrozen;
                }
              });
            }
            break;
          }
          case 'rest':
            result = { note: 'use goap instead' };
            break;
          case 'stand':
            // Use the pacer (the same path the tick driver's actuator uses), not
            // session.client.stand() directly — the pacer paces the packet and
            // handles the socket state. session.client can be undefined early in
            // the join, but the pacer is always present.
            await session.pacer.submit('stand', () => session.client?.stand?.()).catch(e => { result = { error: e.message }; });
            result = result ?? { sent: true };
            break;
          case 'rawmove': {
            // DEBUG: client-authoritative move, no geometry check. The server does NOT
            // validate movement against geometry (it's all client-side), so this places
            // the character directly. Use when the mover's cached geometry is stale
            // (e.g. the Raza Blacksmith is 50x48 on the live server but 10x10 in the
            // local map, so the mover thinks the character is out of bounds and won't
            // path).
            // Use session.client directly (not need()) — need() throws when
            // client.state !== 'game', but the client can be fully functional (the
            // tick driver drives it fine) while the state field lags after a rejoin.
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const col = Number(args.col), row = Number(args.row);
            if (Number.isNaN(col) || Number.isNaN(row)) { result = { error: 'no col/row' }; break; }
            const { KOD_FINENESS } = await import('./m59-parse.mjs');
            const half = KOD_FINENESS / 2;
            await session.pacer.submit('move', () => c.moveTo(col * KOD_FINENESS + half, row * KOD_FINENESS + half, 18, c.room?.id ?? 0), 100).catch(e => { result = { error: e.message }; });
            result = result ?? { sent: true, col, row };
            break;
          }
          case 'movetest': {
            // DEBUG: attempt a one-square move and return the SERVER'S REPLY.
            // Discriminates the stuck-state hypotheses: a blind/held character gets
            // "You are unable to go anywhere" (user_cant_go); a character wedged in
            // geometry gets a different reply (or the move just doesn't confirm).
            // Uses session.client directly (not need()).
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const me = c.self;
            const col = Number(args.col ?? (me ? me.col + 1 : 0));
            const row = Number(args.row ?? (me ? me.row : 0));
            const { KOD_FINENESS } = await import('./m59-parse.mjs');
            const half = KOD_FINENESS / 2;
            const since = c.evSeq ?? 0;
            await session.pacer.submit('move', () => c.moveTo(col * KOD_FINENESS + half, row * KOD_FINENESS + half, 18, c.room?.id ?? 0), 100).catch(e => { result = { error: e.message }; });
            let reply = null, confirmed = null;
            try {
              const ev = await c.waitFor({ since, kinds: ['message', 'moved'], timeoutMs: 2500 }).catch(() => null);
              if (ev?.events) {
                const m = ev.events.find(e => e.kind === 'message');
                if (m) reply = m.text ?? m.what;
                const mv = ev.events.find(e => e.kind === 'moved');
                if (mv) confirmed = { col: mv.col, row: mv.row };
              }
            } catch {}
            const after = c.self;
            result = { sent: true, from: { col: me?.col, row: me?.row }, to: { col, row },
                       reply, confirmed, now: { col: after?.col, row: after?.row } };
            break;
          }
          case 'shop': {
            // DEBUG: open a shop directly by object id, with the loop frozen so the
            // tick driver's move/turn packets don't interrupt the shop interaction.
            // This is the manual override for when the buy atomic's approach can't
            // position the character (stale geometry).
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const targetId = Number(args.id ?? args.object);
            if (!targetId) { result = { error: 'no object id' }; break; }
            const obj = c.room?.objects?.get(targetId);
            if (!obj) { result = { error: `object ${targetId} not in room` }; break; }
            const loop = session._tickLoop;
            if (loop) loop._frozen = true;
            const sinceEv = c.evSeq ?? 0;
            await session.pacer.submit('buy', () => c.buy(targetId)).catch(e => { result = { error: e.message }; });
            let shopItems = null, msg = null;
            try {
              const ev = await c.waitFor({ since: sinceEv, kinds: ['shop', 'message'], timeoutMs: 2500 }).catch(() => null);
              if (ev?.events) {
                const s = ev.events.find(e => e.kind === 'shop');
                if (s) shopItems = (s.items ?? []).map(i => ({ name: c.rsc?.get?.(i.nameRsc) ?? i.name, id: i.id, cost: i.cost }));
                const m = ev.events.find(e => e.kind === 'message');
                if (m) msg = m.text ?? m.what;
              }
            } catch {}
            if (loop) loop._frozen = false;
            result = { sent: true, targetId, name: c.rsc?.get?.(obj.nameRsc) ?? '', shopItems, msg };
            break;
          }
          case 'buyitem': {
            // DEBUG: buy an item directly. sellerId + itemId. Opens the shop first (to
            // activate the seller), then sends the real purchase packet (buyItems).
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const sellerId = Number(args.seller ?? args.seller_id ?? args.id);
            // A LIST, AND {id, amount} SPECS RATHER THAN BARE NUMBERS.
            //
            // This took exactly one bare item id, and `encodeIdList` writes a bare id as
            // four plain bytes with NO TAG NIBBLE — so the server's number_list arrives
            // empty, `UserBuyItems` has no quantity to pair with the item, and nothing is
            // bought and nothing is said. The broker's `shop` tool has always built
            // {id, amount} specs; there was no way to get one down here. Passed through
            // verbatim, because the tagging is `encodeIdList`'s job and re-deriving it here
            // is how the tag gets lost.
            const wanted = [].concat(args.items ?? args.itemId ?? args.item ?? [])
              .filter(i => i != null)
              .map(i => (i && typeof i === 'object')
                ? { id: Number(i.id), amount: Number(i.amount) }
                : Number(i));
            const itemId = wanted.length ? wanted : null;
            if (!sellerId || !itemId) { result = { error: 'need seller and itemId' }; break; }
            const loop = session._tickLoop;
            if (loop) loop._frozen = true;
            const sinceEv = c.evSeq ?? 0;
            try {
              // Open the shop to activate the seller.
              await session.pacer.submit('buy', () => c.buy(sellerId), 300).catch(() => {});
              await new Promise(r => setTimeout(r, 600));
              const before = c.evSeq ?? 0;
              // The real purchase packet.
              await session.pacer.submit('buy', () => c.buyItems(sellerId, wanted), 300).catch(() => {});
              const ev = await c.waitFor({ since: before, kinds: ['message', 'inventory', 'shop'], timeoutMs: 2500 }).catch(() => null);
              const msgs = (ev?.events ?? []).filter(e => e.text).map(e => e.text);
              // WHAT ARRIVED, NOT WHAT WAS ASKED FOR. A merchant that refuses says so in a
              // SENTENCE to the room, or says nothing at all, and either way the packet
              // succeeded — so echoing the request back as if it were the outcome is a
              // claim the wire never made. `got` is the only half of this that is evidence.
              result = { sent: true, sellerId, asked: wanted, msgs,
                         got: (ev?.events ?? []).filter(e => e.kind === 'got')
                                .flatMap(e => e.items ?? []),
                         allEvents: (ev?.events ?? []).map(e => e.kind) };
            } catch (e) { result = { error: e.message }; }
            if (loop) loop._frozen = false;
            break;
          }
          // SELL A PACK TO THE MERCHANT IN THIS ROOM. The broker's sell_all runs on its own
          // Session (m59-game.mjs, which has sellOne); a keeper-backed character runs the keeper's
          // Session, which does not — so the broker proxies sell_all here, where the CLIENT has the
          // raw trade packets. Quote-based and safe: an item with no counteroffer or a price below
          // min_price is cancelled and skipped, never handed over. Money and worn/wielded gear are
          // never offered, and any name matching `keep` is protected. A merchant with a per-offer
          // stack cap (the Barloque jeweler refuses a stack over 25, bqmerch.kod:113) is sold in
          // chunks of max_stack.
          case 'sell_all': {
            if (session.job && !session.job.done) { result = { error: `busy: ${session.job.label}` }; break; }
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const ref = args.merchant;
            let merchant = null;
            if (ref != null) {
              if (typeof ref === 'number' || /^\d+$/.test(String(ref))) merchant = c.room?.objects?.get(Number(ref));
              else if (typeof c.find === 'function') { const h = c.find(String(ref)); merchant = h && h[0]; }
            }
            if (!merchant) { result = { error: `no merchant matching "${ref}" in this room` }; break; }
            const merchId = merchant.id;
            const salePlan = () => skills.inventorySalePlan(session, {
              keep: args.keep ?? FLEET_KEEP, protect: autopilot?.saleProtectedNames?.() ?? autopilot?.protectedItemNames?.() ?? [],
              loadout: args.ignore_loadout ? null : autopilot?.loadout?.(),
              maxWeapons: args.max_weapons, weaponPriority: args.weapon_priority ?? autopilot?.policy?.weaponPriority,
            }).items.filter(i => !(autopilot?.heldBackIds?.() ?? new Set()).has(Number(i.id)));   // enchanted or just delivered
            const minPrice = Number(args.min_price ?? 1);
            const maxStack = args.max_stack == null ? null : Number(args.max_stack);
            const maxOffers = args.max_offers == null ? Infinity : Math.max(1, Math.min(200, Number(args.max_offers) || 1));
            const skippedNames = new Set((args.skip_names ?? []).map(String));
            const equipped = c.equipment?.();
            if (!equipped?.known) { result = { error: 'equipment is not known; no items offered' }; break; }
            const nameOf = (o) => c.rsc?.get?.(o.nameRsc) || '';
            const sellChunk = async (id, amount) => {
              const item = c.inventory.find(o => o.id === id);
              if(!item)return {sold:false};
              const intentItem={id,name:nameOf(item)};
              const blocked=saleBlocked(session,intentItem);
              if(blocked)return {sold:false,note:blocked};
              if (!salePlan().some(i=>i.id===id&&i.queued&&i.sale_amount>=amount))
                return {sold:false,note:'working stock is reserved'};
              const beforeAmount = item?.amount || 1;
              const before = c.evSeq;
              // NumberItem offers need a quantity even when the final chunk is
              // one. UserOffer consumes number_list for every NumberItem.
              await session.pacer.submit('trade', () => c.offer(merchId, [item?.amount > 0 ? { id, amount } : id]));
              const ev = await c.waitFor({ since: before, kinds: ['countered', 'trade-ended'], timeoutMs: 8000 }).catch(() => ({ events: [] }));
              if (!ev.events.find(e => e.kind === 'countered')) { await session.pacer.submit('trade', () => c.cancelOffer()).catch(() => {}); return { sold: false }; }
              const price = (c.trade?.theirs || []).reduce((n, i) => n + (i.amount || 1), 0);
              if (price < minPrice) { await session.pacer.submit('trade', () => c.cancelOffer()).catch(() => {}); return { sold: false, price }; }
              const held=await session.pacer.submit('trade', () => {
                const current=c.inventory.find(o=>o.id===id);
                const reason=!current||nameOf(current)!==intentItem.name
                  ? 'item changed during the offer' : saleBlocked(session,intentItem) ||
                    (!salePlan().some(i=>i.id===id&&i.queued&&i.sale_amount>=amount) ? 'working stock is reserved' : null);
                if(reason){c.cancelOffer();return reason;}
                c.acceptOffer();return null;
              });
              if(held)return {sold:false,price,note:held};
              await new Promise(r => setTimeout(r, 1200));
              await session.pacer.submit('read', () => c.requestInventory()).catch(() => {});
              await c.waitFor({ kinds: ['inventory'], timeoutMs: 4000 }).catch(() => {});
              const remaining = c.inventory.find(o => o.id === id);
              const removed = beforeAmount - (remaining ? remaining.amount || 1 : 0);
              return { sold: removed >= amount, price };
            };
            const job = session.startJob('commerce:sell', `sell to ${ref}`, async generation => {
            const loop = session._tickLoop, wasFrozen = loop?._frozen;
            if (loop) loop._frozen = true;
            const sold = [], refused = [];
            let offers = 0, more = false;
            const targets = [...new Set(salePlan().filter(i=>i.queued).map(i=>i.name))]
              .filter(nm => !skippedNames.has(nm));
            try {
              saleLoop:
              for (const nm of targets) {
                let guard = 0;
                while (guard++ < 200) {
                  const selected = salePlan().find(i=>i.name===nm&&i.queued&&i.sale_amount>0);
                  const it = selected?.o;
                  if (!it) break;
                  if (session.movementGeneration !== generation) throw new Error('sale cancelled');
                  if (offers >= maxOffers) { more = true; break saleLoop; }
                  const stack = Math.min(it.amount || 1, selected.sale_amount);
                  const amount = maxStack && stack > maxStack ? maxStack : stack;
                  offers++;
                  const r = await sellChunk(it.id, amount);
                  if (!r.sold) { skippedNames.add(nm); refused.push(nm + (r.price != null ? ` (${r.price} < ${minPrice})` : '')); break; }
                  sold.push({ name: nm, amount, price: r.price });
                  // Inventory was refreshed and the removal verified. Continue with
                  // another object of the same name, or the remainder of a capped stack.
                }
              }
            } finally { if (loop) loop._frozen = wasFrozen; }
            return { sold, refused, total_received: sold.reduce((n, s) => n + (s.price || 0), 0), count: sold.length,
              more, resume: { skip_names: [...skippedNames] } };
            });
            result = await job.promise;
            break;
          }
          // APPLY IS NOT USE, AND THE DIFFERENCE IS EATING.
          //
          // Food sends ReqEatSomething to the APPLY TARGET (food.kod:56), so `use` on a
          // loaf does nothing at all — no message, no error, no vigor. That matters more
          // here than anywhere: resting stops awarding vigor at 80 of 200, everything above
          // it has to be eaten, and a character sitting at 80 with bread in its pack is far
          // more likely to die than one above 85. The broker's `act` tool has an `eat` verb
          // for exactly this and it threw `c.apply is not a function` on every
          // keeper-backed character, which is every character in a running fleet.
          //
          // Defaults to applying to SELF, because that is what eating is and what every
          // caller here wants; an explicit `on` covers applying one thing to another.
          case 'apply': {
            const id = args.id ?? args.item;
            // A BROKER OLD ENOUGH TO STILL BELIEVE IN -1 MUST NOT SEND IT. That was the
            // emulated client's placeholder for "self" before /state carried the real id,
            // and forwarding it would apply the food to an object that does not exist —
            // which, this being Meridian, would report no error whatsoever.
            const asked = args.on ?? args.target;
            const onto = (asked == null || Number(asked) < 0) ? session.client?.selfId : asked;
            if (!id) { result = { error: 'no item id' }; break; }
            if (onto == null) { result = { error: 'apply: no target, and self is unknown' }; break; }
            const sinceEv = session.client?.evSeq ?? 0;
            await session.pacer.submit('act', () => session.client?.apply?.(id, onto))
              .catch(e => { result = { error: e.message }; });
            result = result ?? { sent: true, id, on: onto, since: sinceEv };
            break;
          }
          // THE REST OF THE `act` VERB SET, WHICH HAD NOWHERE TO LAND.
          //
          // The broker's `act` tool offers use, unuse, get, drop, activate, eat and go;
          // only `use` had a keeper equivalent, so on a keeper-backed character — every
          // character in a running fleet — the other five threw `c.<verb> is not a
          // function` in the broker before anything reached the wire.
          //
          // Each is one packet and the client already has it. They send and report the
          // send; what the server SAID about it is read separately through `events`,
          // because in this game the answer to a refused drop is a sentence to the room
          // and never an error on the socket.
          case 'unuse':
          case 'pickup':
          case 'activate': {
            const id = args.id ?? args.item;
            if (!id) { result = { error: `${name}: no item id` }; break; }
            const verb = name === 'pickup' ? 'get' : name;
            const sinceEv = session.client?.evSeq ?? 0;
            await session.pacer.submit('act', () => session.client?.[verb]?.(id))
              .catch(e => { result = { error: e.message }; });
            result = result ?? { sent: true, id, verb, since: sinceEv };
            break;
          }
          // DROP TAKES A LIST, AND A STACK IS NOT AN ITEM. Money, arrows, mushrooms and
          // herbs are one object carrying a count, and the server reads that count from a
          // separate list (UserDropItems, user.kod:3775) — so the id list has to arrive in
          // the tagged form. The broker builds those specs; this hands them straight to
          // `encodeIdList` rather than coercing them to bare numbers, which is the
          // malformed-id-list failure that completes the handshake and moves nothing.
          case 'drop': {
            const items = [].concat(args.items ?? args.id ?? []);
            if (!items.length) { result = { error: 'drop: no items' }; break; }
            const sinceEv = session.client?.evSeq ?? 0;
            await session.pacer.submit('drop', () => session.client?.drop?.(items))
              .catch(e => { result = { error: e.message }; });
            result = result ?? { sent: true, items, since: sinceEv };
            break;
          }
          case 'use':
          case 'equip': {
            const id = args.id ?? args.item;
            if (!id) { result = { error: 'no item id' }; break; }
            // Equip/use an item by id. Bypasses the decider so we can test whether
            // the server accepts the equip at all (diagnose the mace-not-equipping
            // case: is the item broken, is the character seated, is the id stale?).
            // Stand first (a seated character cannot equip), then use.
            await session.pacer.submit('stand', () => session.client?.stand?.()).catch(() => {});
            await new Promise(r => setTimeout(r, 300));
            const before = session.client.equipment?.()?.equipped?.map(o => o.id) ?? [];
            const sinceEv = session.client.evSeq ?? 0;
            await session.pacer.submit('use', () => session.client?.use?.(id)).catch(e => { result = { error: e.message }; });
            // Wait for the server's response — a broken weapon says so in prose
            // (player.kod:127 "You can't use X--it's broken"). Capture any message.
            let serverSaid = null;
            try {
              const ev = await session.client.waitFor({ since: sinceEv, kinds: ['equipment', 'message'], timeoutMs: 2500 }).catch(() => null);
              if (ev?.events?.length) {
                serverSaid = ev.events.map(e => e.text ?? e.what ?? e.kind).join(' | ');
              }
            } catch {}
            const after = session.client.equipment?.()?.equipped?.map(o => o.id) ?? [];
            result = result ?? { sent: true, id, before, after, equipped: after.includes(id), serverSaid };
            break;
          }
          // ASK FOR EVERY PAGE, BECAUSE NOTHING IS PUSHED UNTIL YOU DO.
          //
          // The server answers a stat GROUP only when asked for that group by number
          // (user.kod:2659-2724 ToCliStats): 1 is health/mana/vigor, 2 is the six
          // attributes plus karma, 3 is spells, 4 is skills. Group 1 is the only one the
          // keeper's ordinary loop requests, so everything else on the sheet is whatever
          // happened to arrive at login, or nothing.
          //
          // AND THE LISTS ARE A SEPARATE ASK AGAIN. A stat group is positional against
          // plSkills/plSpells and carries no names, so `requestSkills`/`requestSpells`
          // must go out too or the numbers arrive with nothing to label them.
          //
          // This exists because the broker CANNOT do it. Its client is a snapshot the
          // keeper sends, and on that object `requestInventory`/`requestSpells`/
          // `requestSkills` are stubs returning null — so every refresh the broker issued
          // was silently discarded and it then read the stale snapshot. Measured
          // 2026-09-07: the whole fleet reported `attributes: {}` and every skill ability
          // as null, which put intellect 0 into PlayerCanLearn and made the shadow clone
          // copy characters with neither attributes nor abilities.
          //
          // Ordering matters: lists first, then the groups, then settle. A group that
          // lands before the list that explains it is a number without a name.
          case 'refresh': {
            const c = session.client;
            if (!c) { result = { error: 'no client' }; break; }
            const want = new Set([].concat(args.pages ?? ['stats', 'attributes', 'skills',
                                                          'spells', 'inventory']));
            const asked = [];
            const ask = async (label, fn) => {
              await session.pacer.submit('read', fn).catch(() => {});
              asked.push(label);
            };
            if (want.has('skills'))    await ask('skill list',  () => c.requestSkills());
            if (want.has('spells'))    await ask('spell list',  () => c.requestSpells());
            if (want.has('inventory')) await ask('inventory',   () => c.requestInventory());
            // The lists are objects and arrive on their own opcode; give them a moment
            // before the positional groups that reference them.
            await new Promise(r => setTimeout(r, Number(args.list_settle_ms) || 500));
            if (want.has('stats'))      await ask('group 1 (vitals)',     () => c.stats(1));
            if (want.has('attributes')) await ask('group 2 (attributes)', () => c.stats(2));
            if (want.has('spells'))     await ask('group 3 (spell abilities)', () => c.stats(3));
            if (want.has('skills'))     await ask('group 4 (skill abilities)', () => c.stats(4));
            await new Promise(r => setTimeout(r, Number(args.settle_ms) || 900));

            // REPORT WHAT ARRIVED, NOT WHAT WAS ASKED FOR — the rule this file already
            // applies to buying. A refresh that requested five pages and got none back
            // must not read like a success.
            const attrs = {};
            for (const k of ['might', 'intellect', 'stamina', 'agility', 'mysticism', 'aim', 'karma']) {
              const st = c.statsById?.get(k);
              if (st && st.value != null) attrs[k] = st.value;
            }
            const known = c.abilitiesKnown?.() ?? { skills: [], spells: [] };
            const withAbility = rows => (rows || []).filter(r => r.ability != null).length;
            result = {
              asked,
              attributes: attrs,
              attributes_known: Object.keys(attrs).length,
              skills: { entries: (known.skills || []).length, with_ability: withAbility(known.skills) },
              spells: { entries: (known.spells || []).length, with_ability: withAbility(known.spells) },
              inventory_entries: (c.inventory || []).length,
            };
            break;
          }

          case 'arrival_readiness': {
            const {rescueTravelReadiness} = await import('./m59-rescue-travel.mjs');
            json(await rescueTravelReadiness(session, Number(args.to))); return;
          }
          case 'look': {
            const id = args.id ?? args.item;
            if (!id) { result = { error: 'no item id' }; break; }
            // Read the item's description (condition is in the description, weapon.kod:87-92).
            const sinceEv = session.client.evSeq ?? 0;
            await session.pacer.submit('look', () => session.client?.look?.(id)).catch(e => { result = { error: e.message }; });
            let desc = null;
            try {
              const ev = await session.client.waitFor({ since: sinceEv, kinds: ['look', 'message'], timeoutMs: 2500 }).catch(() => null);
              if (ev?.events?.length) desc = ev.events.map(e => e.text ?? e.description ?? e.what ?? e.kind).join('\n');
            } catch {}
            result = result ?? { sent: true, id, description: desc };
            break;
          }
          default:
            result = { error: `unknown action: ${name}` };
        }
        json(result);
        });
      } catch (e) {
        json({ error: e.message }, 500);
      }
      return;
    }

    // --- reroll: replace the character with a new one ---
    if (req.method === 'POST' && path === '/reroll') {
      const body = JSON.parse(await readBody(req));
      if (!requireAddressedWrite(req, body)) return;
      const { planCharacter } = await import('./m59-newchar.mjs');
      const plan = planCharacter({
        name: body.name || 'JayB',
        stats: body.stats || 'caster',
        loadout: body.loadout || 'selfSufficient',
        skills: body.skills || [],
      });
      if (!plan.ok) {
        json({ done: false, problems: plan.problems }, 400);
        return;
      }
      if (!body.confirm) {
        json({ done: false, note: 'pass confirm:true to proceed — this deletes the existing character' });
        return;
      }
      try {
        const c = session.client;
        if (!c) {
          json({ done: false, error: 'no game client — not in game' });
          return;
        }
        // Suicide the current character to set IsFirstTime
        console.error(`[keeper] ${agent} rerolling: suiciding current character`);
        c.suicide();
        await new Promise(r => setTimeout(r, 2000));
        // Join as new character
        console.error(`[keeper] ${agent} rerolling: creating new character ${plan.name} with stats ${JSON.stringify(plan.stats)}`);
        const made = await session.joinAsNewCharacter(plan, { userField: null });
        if (!made?.created) {
          json({ done: false, created: false, error: made?.error || 'character was not created', plan_summary: { name: plan.name, stats: plan.stats } });
          return;
        }
        // Verify stats
        const got = {};
        for (const [k, v] of (c.statsById ?? new Map()))
          if (!/^\d+\.\d+$/.test(k)) got[k] = v?.text !== undefined ? v.text : v.value;
        const asked = plan.stats;
        const STAT_ORDER = ['might', 'intellect', 'stamina', 'agility', 'mysticism', 'aim'];
        const haveReadings = STAT_ORDER.every(k => got[k] != null);
        const matched = haveReadings && STAT_ORDER.every(k => Number(got[k]) === asked[k]);
        const junk = haveReadings && STAT_ORDER.map(k => Number(got[k])).join('/') === '3/1/4/1/5/9';
        json({
          done: true, created: true,
          stats_now: got,
          max_health_now: c.vitals?.()?.health?.max ?? null,
          stats_as_asked: matched,
          stats_readable: haveReadings,
          looks_like_the_junk_default: junk,
          verdict: !haveReadings ? 'INCONCLUSIVE' : junk ? 'JUNK DEFAULT' : matched ? 'OK' : 'MISMATCH',
          plan_summary: { name: plan.name, stats: asked, ceiling: plan.max_health_ceiling, spells: plan.spells.map(s => s.name) },
        });
      } catch (e) {
        json({ done: false, error: e.message }, 500);
      }
      return;
    }

    json({ error: `unknown endpoint: ${req.method} ${path}` }, 404);
  } catch (e) {
    json({ error: e.message }, 500);
  }
});

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- state caching
//
// State projection includes route exits and the full operational status. Building that
// every two seconds in the background made an unobserved keeper spend CPU indefinitely.
// Readers now share a projection for two seconds; after that, the next reader rebuilds it.
// There is no cache timer and therefore no work when nobody is observing this keeper.

const stateCache = new DemandSnapshot(state, { maxAgeMs: 2_000, maxStaleMs: 2_000 });
// A spectate keeper writes its debugging snapshot beside its heartbeat, never over the normal keeper's.
const statePath = SPECTATE ? `${SPECTATE.beat.replace(/\.json$/, '')}-keeper.json` : `substrate/keeper-${agent}.json`;

function writeStateSnapshot(value) {
  try {
    mkdirSync('substrate', { recursive: true });
    writeFileSync(statePath, JSON.stringify(value, null, 2));
  } catch (e) {
    console.error(`[keeper] ${agent} state save failed: ${e.message}`);
  }
}

// This file is an operator/debugging snapshot; the keeper does not read it on restart.
// Only a real HTTP reader pays for the enriched projection. Refreshed snapshots within a
// 30s window collapse to the newest value and the persistence path never rebuilds state.
const statePersistence = new DeferredLatest(writeStateSnapshot, { delayMs: 30_000 });

// A projection of a room the body has left is wrong at any age: the broker binds orders to the room it
// names, and refused every order of the first two seconds after a door.
let snapshotRoomId = null;
function stateSnapshot(options) {
  const roomId = session?.client?.room?.id ?? null;
  const snapshot = stateCache.read(roomId === snapshotRoomId ? options : { ...options, fresh: true });
  if (snapshot.refreshed) { snapshotRoomId = roomId; statePersistence.push(snapshot.value); }
  return snapshot;
}

// EXIT EVEN IF THE TIDY-UP HANGS ON SOMETHING ASYNCHRONOUS.
//
// WHAT THIS DOES AND DOES NOT COVER, because the first version of this comment claimed more
// than a timer can deliver. A `setTimeout` fires from the event loop, so it catches a
// shutdown that is WAITING — an await that never resolves, a socket close that never calls
// back. It cannot fire while the loop is blocked, so a synchronous wedge inside
// `writeFileSync` would starve this watchdog exactly as it starves the exit line. Anything
// stronger than this needs a supervisor outside the process.
//
// The shutdown path is still worth insuring: everything before `process.exit(0)` —
// changeJoinIntent, autopilot.stop, client.close, saveFinalState — can wait on something,
// and a keeper that logged "stop requested" and never exited is a stranded character.
//
// AND IT IS NOT WHAT HAPPENED TO t4, which is worth writing down because the wrong
// diagnosis was mine. Pid 44176 on 2026-09-02 was not a JavaScript hang at all: Windows
// reported `HasExited` TRUE with one suspended thread, no CPU, and its listening port still
// bound. The JS had already finished; a filter driver never completed the pending I/O on the
// socket, so the process object could not be released. Nothing can kill that — there is
// nothing left to kill — and `process.kill(pid, 0)` keeps succeeding on it, which is why the
// broker's sweep read "recorded PID is alive" and left it alone for ever. The fix for THAT
// is in the sweep (retire the port and respawn elsewhere once HasExited reads true), not
// here. A watchdog inside the process cannot outlive the process.
//
// The SIGTERM handler already carried the right idea and could never run it:
//
//     process.exit(0);
//     setTimeout(() => process.exit(1), 5000);   // unreachable — exit(0) does not return
//
// So the timer is armed FIRST, before any of the work it is insuring. `unref()` so it
// cannot itself hold the process open when the ordinary path succeeds.
function armShutdownWatchdog(why, ms = 5000) {
  const t = setTimeout(() => {
    try { log(`[keeper] ${agent} shutdown watchdog fired after ${ms}ms (${why}) — exiting hard`); }
    catch { /* logging is part of what may be wedged */ }
    process.exit(1);
  }, ms);
  if (typeof t.unref === 'function') t.unref();
  return t;
}

let finalStateSaved = false;
function saveFinalState() {
  if (finalStateSaved) return false;
  // The snapshot file is keyed by agent: a pending successor that never logged in would overwrite the
  // live old keeper's with "not in game" (see PENDING_SUCCESSOR).
  if (neverHeldBody()) return false;
  finalStateSaved = true;
  // A graceful stop keeps the historical final snapshot contract. This is the only
  // unobserved path which constructs enriched state, and it happens once, not twice.
  statePersistence.flush(state());
  return true;
}

// ---------------------------------------------------------------- signal handling

async function shutdown(why = 'SIGTERM') {
  log(`[keeper] ${agent} ${why} received`);
  armShutdownWatchdog(why);
  writeAssignmentCarry('SIGTERM');
  changeJoinIntent(false);
  if (autopilot) autopilot.stop('SIGTERM');
  saveFinalState();
  try { disconnectKeeperClient(session.client); } catch {}
  try{await session.playerEvidence?.close?.();}finally{process.exit(0);}
}
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('SIGINT', () => process.kill(process.pid, 'SIGTERM'));

process.on('exit', () => {
  // The claim is keyed by agent: a pending successor releasing it would free the OLD keeper's wall.
  if (!neverHeldBody()) releaseSpot(agent);
  saveFinalState();
});

// THE ORPHAN BACKSTOP. The broker stops a pending successor at its give-up time; one whose broker
// crashed without handing its book on is stopped by nobody, so past that time (plus five minutes)
// a successor that was never woken leaves by itself. It never held the body, so it takes nothing
// with it.
if (PENDING_SUCCESSOR?.deadline) setInterval(() => {
  if (!neverHeldBody() || !dormancy || Date.now() < PENDING_SUCCESSOR.deadline + 5 * 60_000) return;
  log(`[keeper] ${agent} pending successor was never woken by its give-up time; exiting`);
  process.exit(0);
}, 60_000).unref?.();

// ---------------------------------------------------------------- spectate heartbeat
//
// WHERE THE BROKER FINDS THIS PROCESS (tools/m59-spectate-route.mjs). The heartbeat names the pid, the
// HTTP port it bound and the roster it serves; the broker routes reads and orders here only after this
// port's `/live` names the same agent, character and pid. It beats every second, says `driving` while
// the attachment is up, and `stopped: ...` on the way out, so a reader never routes to a corpse.
//
// THE ATTACHMENT IS THE WHOLE REASON TO EXIST. Not on the first closed client: the Session reconnects by
// itself (a renumbered object id after `save game`, a stale stream), and in attached mode that reconnect
// is a fresh attach the proxy accepts once the old one has detached. So it takes 15s without a live,
// attached client to stop -- the same rule the standalone spectate keeper had.
function startSpectateHeartbeat() {
  const beat = state => writeSpectateBeat(SPECTATE.beat, {
    pid: process.pid, at: Date.now(), agent, character: session.client?.me?.name ?? character,
    player: SPECTATE.player ?? null, port: SPECTATE.attach_port ?? null, attach_port: SPECTATE.attach_port ?? null,
    http_port: port, roster: SPECTATE.roster ?? null, fleet: fleetName, state,
  });
  let lastAttached = Date.now(), stopping = false;
  beat('starting');
  const timer = setInterval(() => {
    if (stopping) return;
    const c = session.client;
    if (c && c.state === 'game' && !c.sock?.destroyed) lastAttached = Date.now();
    if (Date.now() - lastAttached > 15_000) {
      stopping = true; clearInterval(timer);
      beat('stopped: attachment gone for 15s');
      shutdown('attachment gone for 15s');
      return;
    }
    beat(Date.now() - lastAttached < 2500 ? 'driving' : 'reattaching');
  }, 1000);
  process.on('exit', () => { stopping = true; beat('stopped: exited'); });
}

// ---------------------------------------------------------------- start

server.listen(port, '127.0.0.1', () => {
  // Port 0 (spectate mode) is the OS's choice; every later use of `port` means the bound one.
  port = server.address()?.port ?? port;
  log(`[keeper] ${agent} HTTP API on port ${port}`);
  if (SPECTATE) startSpectateHeartbeat();
  // THE EVENT-LOOP STALL MONITOR. blakserv logs a session out after 30 seconds of silence
  // (INACTIVE_GAME), and on 2026-09-01 the shadow fleet lost about five keepers a tour that
  // way while their own logs said nothing at all: the broker's /live probe went unanswered,
  // then "joined as" twice. A blocked loop cannot report itself while it is blocked, but it
  // can the moment it resumes: this timer measures how late it fired, and anything over the
  // threshold is written to this log WITH A CLOCK (the keeper log has none) and to the
  // tactics ledger as a `loop_stall` row carrying what the keeper was doing, so the next
  // stall names its own cause instead of leaving four hypotheses standing.
  {
    const EVERY_MS = 500;
    const REPORT_OVER_MS = Number(process.env.M59_LOOP_STALL_MS || 1500);
    // THE SELF-PROFILER. A blocked loop cannot say what blocked it — but V8's sampling
    // profiler runs on its own thread and keeps sampling the stack while the loop is
    // blocked, and `node:inspector` lets this process drive that profiler on itself with
    // no flags and no port. So it runs continuously at a 5 ms interval (about one percent
    // of a core), is restarted every two minutes to bound memory, and when the stall
    // monitor fires it takes the samples that fall inside the blocked window and names the
    // frames that owned them. On 2026-09-02 sixty-one stalls in one tour, thirty-five of
    // them in the Sewers of Barloque and the worst 70 seconds, carried `doing ?` and
    // nothing else; every offline reproduction of the suspects came back in milliseconds.
    // M59_KEEPER_PROFILE=0 switches it off.
    const profiler = (() => {
      if (process.env.M59_KEEPER_PROFILE === '0') return null;
      try {
        const session = new inspector.Session();
        session.connect();
        const post = (m, p = {}) => new Promise((res, rej) => session.post(m, p, (e, r) => e ? rej(e) : res(r)));
        let startedAt = 0;
        const start = () => post('Profiler.start').then(() => { startedAt = Date.now(); }).catch(() => {});
        post('Profiler.enable').then(() => post('Profiler.setSamplingInterval', { interval: 5000 })).then(start).catch(() => {});
        // Summarise the samples inside [fromMs, toMs] (wall clock) by self frame, top N.
        const hotDuring = async (fromMs, toMs, top = 5) => {
          let profile = null;
          try { ({ profile } = await post('Profiler.stop')); } catch { return null; }
          start();
          if (!profile?.samples?.length) return null;
          const byId = new Map(profile.nodes.map(n => [n.id, n]));
          const parentOf = new Map();
          for (const n of profile.nodes) for (const c of (n.children || [])) parentOf.set(c, n.id);
          const incl = new Map();                       // inclusive time by frame, our files only
          const OURS = /m59-(game|autopilot|world|safespots|skills|movement|supervise|keeper-process)\.mjs$/;
          // profile.startTime is µs on the profiler's monotonic clock; map it to wall time
          // by pinning the profile's end to now.
          const totalUs = profile.timeDeltas.reduce((a, b) => a + b, 0);
          const endWall = Date.now();
          let tUs = 0;
          const self = new Map();
          let inWindow = 0;
          for (let i = 0; i < profile.samples.length; i++) {
            tUs += profile.timeDeltas[i] || 0;
            const wall = endWall - (totalUs - tUs) / 1000;
            if (wall < fromMs || wall > toMs) continue;
            inWindow++;
            const f = byId.get(profile.samples[i])?.callFrame;
            if (!f) continue;
            const k = `${f.functionName || '(anon)'} ${(f.url || '').split('/').pop()}:${f.lineNumber + 1}`;
            self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0));
            // and every ancestor from our own files, once per sample
            const seen = new Set();
            for (let cur = profile.samples[i]; cur != null; cur = parentOf.get(cur)) {
              const a = byId.get(cur)?.callFrame;
              if (!a || !OURS.test(a.url || '')) continue;
              const ak = `${a.functionName || '(anon)'} ${(a.url || '').split('/').pop()}:${a.lineNumber + 1}`;
              if (seen.has(ak)) continue;
              seen.add(ak);
              incl.set(ak, (incl.get(ak) || 0) + (profile.timeDeltas[i] || 0));
            }
          }
          if (!inWindow) return null;
          const selfLine = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, top)
            .map(([k, us]) => `${k} ${Math.round(us / 1000)}ms`).join(', ');
          const callers = [...incl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
            .map(([k, us]) => `${k} ${Math.round(us / 1000)}ms`).join(', ');
          return selfLine + (callers ? ` | callers: ${callers}` : '');
        };
        // Bound memory: restart the profile every two minutes when nothing is being asked.
        const cycle = setInterval(() => { if (Date.now() - startedAt > 120_000) post('Profiler.stop').then(start).catch(() => {}); }, 30_000);
        if (typeof cycle.unref === 'function') cycle.unref();
        return { hotDuring };
      } catch { return null; }
    })();
    let lastTick = Date.now();
    const tick = () => {
      const now = Date.now();
      const late = now - lastTick - EVERY_MS;
      lastTick = now;
      if (late >= REPORT_OVER_MS) {
        let doing = null, to = null, roomNum = null, who = null;
        try {
          doing = autopilot?.doing ?? null;
          to = autopilot?.inert?.to ?? autopilot?.suspendedJourney?.to ?? null;
          roomNum = autopilot?.s?.world?.room?.num ?? session?.world?.room?.num ?? null;
          who = autopilot?.s?.client?.me?.name ?? session?.client?.me?.name ?? null;
        } catch { /* a stall report must not throw */ }
        const write = hot => {
          log(`[loop] ${agent} event loop was blocked ~${late}ms, resumed ${new Date(now).toISOString()} ` +
              `(room ${roomNum ?? '?'}, doing ${doing ?? '?'}${to != null ? ', travelling to ' + to : ''})` +
              (hot ? ` hot: ${hot}` : ''));
          try {
            recordTactic({ character: who ?? agent, room: Number(roomNum ?? 0), tactic: 'loop_stall',
                           trigger: 'event_loop', worked: false, ms: late, hp_lost: 0, attempted: false,
                           note: `blocked ~${late}ms; doing ${doing ?? '?'}${to != null ? '; travelling to ' + to : ''}; ` +
                                 `resumed ${new Date(now).toISOString()}` + (hot ? `; hot: ${hot}` : '') });
          } catch { /* evidence, not a dependency */ }
        };
        if (profiler) profiler.hotDuring(now - late - EVERY_MS, now).then(write, () => write(null));
        else write(null);
      }
      const t = setTimeout(tick, EVERY_MS);
      if (typeof t.unref === 'function') t.unref();
    };
    const t0 = setTimeout(tick, EVERY_MS);
    if (typeof t0.unref === 'function') t0.unref();
  }
  // SPAWNED DORMANT: no login at all. The broker (or this process's own clock) wakes it.
  if (dormancy) {
    log(`[keeper] ${agent} starting DORMANT (${dormancy.reason}, wakes ${dormancy.wake}) by ${dormancy.by}; not logging in`);
    return;
  }
  join().catch(e => {
    log(`[keeper] ${agent} initial join failed: ${e.message}`);
    // Stay alive so a transient startup failure can recover. A recursive one-shot owns no
    // timer after success (the previous fixed interval kept waking for the process lifetime).
    scheduleInitialJoinRetry();
  });
});
