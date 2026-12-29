// A FLEET ERRAND, DECLARED — AND THE SAFETIES COMPILED IN RATHER THAN REMEMBERED.
//
//   import { fleetScript, walk, bank, shop, verify } from './m59-fleetscript.mjs';
//
//   await fleetScript({
//     name: 'bulk resupply',
//     agents: ['t16', 't20'],
//     steps: [ walk(54), bank('withdraw', ({ need }) => need), walk(53),
//              shop('Frisconar', [{ match: /herb/, amount: 150 }]), walk(39) ],
//   });
//
// WHAT THIS CANNOT REACH YET — THE MANA NODES, AND WHY. (Operator, 2026-09-09.)
//
// Recorded here rather than in a doc for the same reason the #movement epoch tag is: it is a
// statement about WHICH CODE was running, and it stops being true the moment somebody fixes
// the mover. There are seven mana nodes and they are the standing test of the fleet's
// movement stack, because each one is a POINT target at the end of the world's worst
// approach — arriving in the room is not arriving at the stone.
//
//   reachable with the code as it stands   27 Icky Cave, 39 Castle Victoria,
//                                          579 Ancient Place, 589 Sentinel
//   NOT reachable — do not read a failure   45 Badlands, 515 Seafarer's Peak,
//   here as a bug in the errand             750 Ice Caves, 1006 Mausoleum
//
// Melded so far: 27 (Loial the Ogier, 2026-09-09, max mana 25 -> 33). The 49 -> 45 hop was
// attempted six times and refuses every time; the router offers it as ONE direct hop, so
// that is a boundary the mover cannot cross rather than a route it cannot find. Expected,
// and not worth debugging as an errand fault.
//
// MEASURED 2026-09-10, AND THE TWO ROWS ABOVE ARE WRONG IN BOTH DIRECTIONS. The table was
// a claim about which stones a character had got to; this is a measurement of how close the
// MOVER gets, taken offline against the bake in play with
//
//     node tools/m59-exitreport.mjs <room> --to <rNcM> --box 2
//
// `--box 2` because the meld is `abs(drow) < 3 AND abs(dcol) < 3` per axis
// (mananode.kod:177) — a 5x5 BOX, not the stone's own square, which is frequently not
// standable BECAUSE THE STONE IS ON IT. Distances are Chebyshev, the metric the server
// range-tests with, measured from the square a body actually lands on coming in:
//
//   39   Castle Victoria   REACHABLE — but only from the EAST doorway. Room 39 is split:
//                          arriving at r8c28 (door r2c19/r1c19 in 38) reaches the stone;
//                          arriving at r8c23 (door r2c17/r1c17) is 22 squares off and
//                          cannot cross. The router's own choice is r2c19, which is right.
//   750  Ice Caves         REACHABLE. Nearest square is 1 off, inside the box. Filed above
//                          as needing new jumping mechanics; it needs none.
//   589  Sentinel          reachable ONLY across the declared fall r35c16 -> r38c19
//                          (operator, 2026-09-03), and only when entered from 599. By
//                          walking alone it is 9 squares off from either entrance.
//   45   Badlands          3 off — ONE square outside the box, from r60c46.
//   27   Icky Cave         4 off BY WALKING, and reached anyway — see the retraction below.
//   515  Seafarer's Peak   5 off.
//   1006 Mausoleum         10 off, and no route to the room from Tos anyway.
//
// EVERY "off" ABOVE IS A STATEMENT ABOUT WALKING AND NOTHING ELSE. `reachableFrom` floods
// with `moverStepLands` one square at a time; a fall is not a step, so a stone across one
// reads as unreachable at whatever distance the flood happens to stop. The report says "no
// DECLARED fall in this room bridges the gap" when `substrate/m59-falljumps.json` has no
// entry for the room — which is true, and reads as though it settles something. It does not.
//
// RETRACTED 2026-09-10, the same day, BY THE OPERATOR: room 27 IS reachable and Loial's meld
// on 2026-09-09 is confirmed — he went back for that node and found it already taken. So the
// four measurements behind "4 off" were all correct and none of them meant what they were
// read to mean: the mover cannot WALK there, and the route is a jump this repository has
// never declared.
//
// AND THE OPERATOR NAMES THE MECHANISM FOR THE INCONSISTENCY: A MONSTER STANDING IN A JUMP
// BLOCKS IT, and that is the commonest cause of "it worked yesterday and refuses today" he
// has seen. Monster collision is height-agnostic, so a body on the take-off, in the arc or on
// the landing refuses the move exactly like a wall — and room 27 carried six orcs on the night
// it refused. **A single afternoon's refusal is evidence about where the monsters were
// standing, not about the ground.** Two identical refusals inside one visit is not a finding;
// two across visits with the room in different states is.
//
// `750 Ice Caves` in the NOT-reachable row is still wrong — it is one square off, inside the
// meld box, by walking alone. See .claude/skills/node-runner/nodes/cave.md.
//
// What actually stands between us and the other four is not this file. It is exact .roo
// geometry, monster POSITIONS (collision is height-agnostic, so a body under a ledge blocks
// a hop over it), and jumps from location to location. Getting them needs enhancements to
// the MCP server's capabilities, to the fleetscripts, and to routing/pathing/jumping —
// three separate pieces of work, none of them a guarantee in this file.
//
// So: a node run that fails on one of the four right-hand entries is reporting the state of
// the mover, and belongs in the movement ledger under its #movement epoch, not in a bug
// report about the errand. See substrate/mananodes/<agent>.json for what a character holds
// and how each one was got, and `node tools/m59-fleetbook.mjs mana-nodes` for the recipe.

// WHY THIS EXISTS. Over one day, five separate ad-hoc scripts drove this fleet, and each one
// re-implemented the same handful of concerns and got a DIFFERENT subset of them wrong:
//
//   * no run lock, so three processes drove the same characters at once and every collision
//     surfaced as "movement cancelled by a newer command" — the sentence a genuine survival
//     interrupt produces, which is what made it expensive to find;
//   * no `busy`, so the keeper cancelled a walk home for its own town errand and the
//     character carrying the fleet's entire reagent stock wandered into Barloque;
//   * a fixed ten-second wait against journeys whose p90 is 317-740 seconds, reported as
//     "could not reach any of 373, 53, 104" — indistinguishable from there being no shop;
//   * re-issuing `travel` while the character was still walking, which the keeper refuses,
//     so every retry made it worse;
//   * a fixed sleep rather than a poll, so a courier that arrived in ninety seconds sat out
//     the remaining five minutes and one that died was watched for five minutes as a corpse;
//   * no health gate, so a recall walked a character out of the inn it was healing in at
//     1 of 44 health, straight back down the road that had just killed it;
//   * trusting the purchase call instead of reading the pack, when a handshake that moves
//     nothing is the commonest failure at a counter;
//   * and a `finally` that never ran because the process was force-killed, leaving six
//     characters stuck "driven" — which made the patrol re-send orders every pass for ever.
//
// None of those are interesting. All of them are mandatory. So they stop being the author's
// problem: a script DECLARES what it wants done and this compiles the guarantees around it.
//
// THE GUARANTEES, and none of them is optional:
//
//   1. ONE DRIVER PER CHARACTER, OVER THE SET THE SCRIPT DECLARED. A script says at the
//      top which characters it will control (`controls: ['t2','t3']`, or `'*'` for a
//      genuine whole-fleet script); the m59-runlock claim is taken over exactly that set,
//      in sorted order so two overlapping errands cannot deadlock; and driving a character
//      OUTSIDE the declaration is refused, because a body the script did not declare is a
//      body it did not lock. Refuses with the contended character's name, the holder's pid,
//      label, age and argv, exits 3. This used to be one lock over the whole fleet, which
//      contradicted its own next sentence: what contends is two drivers on the same
//      character, not two characters. Scripts that declare nothing derive the set from
//      `agents` and are WARNED rather than refused, so the twenty already on disk keep
//      working. It does NOT span checkouts — see the note in m59-runlock.mjs.
//   2. THE BODY IS HELD. Every agent is marked `busy` for the whole errand and freed in a
//      finally AND on signals AND on uncaught exceptions — the three ways today's scripts
//      leaked a stuck character.
//   3. A JOURNEY HAS A HEALTH FLOOR. No walk begins below `minHealth` (default 1 — full),
//      matching the harness's own travel_start_health. Unknown health is not permission.
//   4. WAITS ARE THE JOURNEY'S OWN LENGTH. Budgets come from travel_estimate p90, polled,
//      exiting the moment the character arrives or dies. Never a fixed sleep.
//   5. TRAVEL IS ASYNCHRONOUS. Issued once per attempt and never re-issued while the
//      character is still walking.
//   6. RESULTS ARE READ BACK. A step may declare `verify`, and the recorded outcome is what
//      the world says afterwards, not what the call claimed.
//   7. THE BOT'S LEASE IS TAKEN, AND THE JOURNEY IN FLIGHT IS CANCELLED. `busy` is
//      broker-side and does not stop the process holding the socket, and a bot re-decides
//      about every thirty seconds — so every agent's work, movement and economy are leased
//      off the keeper for the errand and heartbeaten, while identity, mortality, survival
//      and recovery stay where they belong. Then the journey already running is cancelled,
//      because a claim takes the faculties and not the body. See `holdKeeper`.
//   8. A ROOM WE KNOW TRAPS CHARACTERS IS REFUSED BEFORE ANYTHING WALKS. Some rooms cannot
//      be left by any route the bake knows — because leaving needs an item, a spoken word or
//      a mechanic no collision map models. Walking into one is unrecoverable without an
//      operator. `KNOWN_TRAPS` names them with the reason; see `trapCheck`.
//
// EVERY ONE OF THOSE IS A MISTAKE SOMEBODY MADE TWICE. That is the entry criterion, and the
// reason to reach for this file rather than write a script: when a trap gets written down in
// CLAUDE.md it still has to be REMEMBERED, and the record of this fleet is that it is not.
// So when a fleet operation goes wrong for a reason a rule already covered, the fix is a
// guarantee in here that refuses before anything walks — not another paragraph.
//
// A step that fails ends THAT AGENT's errand and no other's. One courier dying is not the
// operation failing, which is the difference between a fleet tool and a script.
import { readDevnotes, matchDevnotes, formatDevnote } from './m59-devnote.mjs';
import { routePreflight, roomsNamedBy, formatRoutePreflight,
         warningMode } from './m59-routecheck.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync, existsSync, appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { registerJob, getJobContext } from './m59-jobclient.mjs';
import { takeAgentLocks } from './m59-runlock.mjs';
import { pilotHold, pilotRefusal, judgeJobs, jobRefusal, liveRoom, formatAge } from './m59-livestart.mjs';
import { overridesPath, readOverrides, overridden, overrideRefusal } from './m59-overrides.mjs';
export { legFor, liveRoom } from './m59-livestart.mjs';
import { declaredControl, controlViolation } from './m59-control-guard.mjs';
import { fleetName, stateFileFor, resolveControlUrl } from './m59-fleetpath.mjs';
import { isNoCombatRoom } from './m59-hazards.mjs';
import { menageriePathFor } from './m59-menagerie-roster.mjs';
import { sayToNpc } from './m59-sayrange.mjs';
import { RAZA_ROOMS } from './m59-errandstate.mjs';
import { FLEET_KEEP, foodValue, allFoodNames, allWandAndScrollNames } from './m59-items.mjs';
import { recordEvent, readLedger } from './m59-ledger.mjs';
import { dispatchCombatOrders, oneCombatOrder } from './m59-combat-orders.mjs';
import { combatOrder } from './m59-combat-order.mjs';
import { moveOrigin, originLabel, preemptionsOf, describePreemption, postureConflict, walkOrderState } from './m59-move-origin.mjs';
import { createIncidentLog } from './m59-movement-incidents.mjs';
import { epochId } from './m59-epoch.mjs';
import { createRunTelemetry, scriptDomains } from './m59-activity-telemetry.mjs';
import { STALE_ID_REASON } from './m59-idgen.mjs';
import { confinementOf, confinedAway, keepConfinement, effectiveOf, liftFirstArgs, LIFT_SECOND, restoreArgs,
         effectiveMisses, LIFT_VERSION, liftRestorable, readLift, writeLift, dropLift, setAsideLift, liftOrphaned,
         readPostureSaves } from './m59-confine-lift.mjs';
export { attackPlayer, killPlayer, ambushPlayer } from './m59-combat-orders.mjs';
export { combatOrder } from './m59-combat-order.mjs';

// READING A FIGHT OFF THE SERVER'S PROSE — who swung, and did it land.
//
// Re-exported here because this is the import every fleetscript already has open, and four
// separate call sites each grew their own half-right regex for want of somewhere obvious to
// find one. Damage arrives as a stat packet naming nobody, so the words are the only record
// of WHO attacked WHOM: `isEnemySwing` is how a script asks whether anything is actually
// fighting it, and `isMySwing` is how it asks whether IT threw the first punch — which is the
// whole of the safe-wall contract, since a square protects a body only until it swings.
export { classifyCombatLine, isMySwing, isEnemySwing, isEnemyHit, isEnemyMiss, isPoisonTick,
         combatCounterparty, tallyCombat, VERB_TABLE, DAMAGE_VERBS, EVADE_VERBS,
         stripCodes as stripTextCodes } from './m59-combatlog.mjs';

// Explicit urgent entry point. The broker checks roster identity in the same
// request that dispatches the order; no health/snapshot preflight round trip.
export async function fleetCombat({ agents, room, rooms, order, fleet = fleetName(), beforeDispatch = null } = {}) {
  if (room != null || rooms != null) {
    if (typeof order === 'function') throw Error('room combat needs one shared order');
    beforeDispatch?.(agents ?? null);
    return combatOrder({ ...order, ...(room == null ? { rooms } : { room }), ...(agents ? { agents } : {}) }, { fleet });
  }
  return dispatchCombatOrders({ agents, order, beforeDispatch,
    send: (agent, command) => call('combat', { ...command, agent, fleet_state: stateFileFor(fleet) }, 8000) });
}

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// ---------------------------------------------------------------- GUARANTEE 9: PROVENANCE
//
// A SCRIPT IS ONLY KNOWN TO WORK AGAINST THE WORLD IT WAS WRITTEN FOR, and nothing here
// could previously say which world that was.
//
// The failure this exists for, measured 2026-09-07. `m59-outfit.mjs` had worked. Then the
// fleet moved to the keeper-process session driver, which put the World inside the KEEPER
// and left the broker holding a snapshot. Three things in that script broke at once, and
// every one of them failed SILENTLY:
//
//   * `map` began answering `route: {found: null, reason: "...the broker holds a snapshot,
//     not a World"}`, and the script's `if (rt?.route?.found)` read "I cannot answer" as
//     "there is no route" — so it reported "no teacher of punch reachable" about a
//     stationary merchant it had just successfully looked up;
//   * a 30-second RPC timeout was being applied to a journey that takes minutes, so a walk
//     that was going fine was recorded as "travel refused" and RE-ISSUED twice more, which
//     is the thing guarantee 5 exists to prevent;
//   * the arrival check read `status.where.num`, a field the status tool does not return,
//     so it never fired and a character standing in the right room was walked again.
//
// None of that presented as a version problem. It presented as the game refusing, and it
// cost an evening and one character's shillings to find. The script was not wrong when it
// was written. The ground moved under it.
//
// So a task may now declare the generation it was last developed and seen green against,
// and what it depends on. Before anything walks, this compares that pin against the tree as
// it is now and says GREEN or REVIEW. It is deliberately the same mechanic as
// m59-research's report staleness — `repo_commit` plus `sources`, where a report goes stale
// when a file it cited changes — applied to an operation rather than a document, and for
// the same reason: a pin is what turns "this used to work" into a checkable claim.
//
//   provenance: {
//     pinned:   '1fb1f51',                    // last commit this was seen green against
//     verified: '2026-09-07',                 // when, and by whom, it was last seen green
//     touches:  ['tools/m59-outfit.mjs',      // what it would break WITH
//                'tools/m59-broker.mjs'],
//     refuseOnDrift: false,                   // default: warn loudly, run anyway
//   }
//
// DRIFT IS NOT FAILURE, which is why warning is the default. Most commits touching a
// dependency change nothing a given script relies on, and a check that refused on every one
// would be switched off inside a week. What it buys is the thing nobody had on the night it
// was written: the script says "I was last green at X, and these dependencies have moved
// since" BEFORE it drives a fleet — so an agent reads a diff first, instead of discovering
// it in production one silent failure at a time.

const git = (args, cwd) => {
  try {
    return execFileSync('git', args, { windowsHide: true, cwd, encoding: 'utf8',
                                       stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return null; }
};

/**
 * Compare a task's pinned generation against the working tree.
 *
 * Exported on its own so an agent can ASK before it runs: deciding whether a script is
 * likely to work is a different act from executing it, and wanting that answer must never
 * require driving a fleet to get it.
 *
 * @returns {{status:'green'|'review'|'unpinned'|'unknown', why:string, changed:string[],
 *            behind:number|null, head:string|null, pinned:string|null}}
 */
// THE REPO IS THIS FILE'S REPO, NOT THE CALLER'S WORKING DIRECTORY.
//
// `cwd` defaulted to process.cwd(), so running an errand from anywhere but the checkout
// answered `unknown — not a git checkout` and the pin silently stopped meaning anything.
// Caught 2026-09-08 running fish-for-weapon from a scratch directory: the banner said
// "unknown" and I nearly read it as "this script has no pin". A guarantee that quietly
// downgrades when you move is not a guarantee.
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
// THE RESTART OF A REPL RUN IS THE SAME LINE, REPLAYED. Written to substrate/scratch/repl-inputs/ (the convention: an
// input file in substrate/ root blocks `m59-deploy --verify`), and the command the job board spawns after a pause.
function replRestart(line, fleet, runId) {
  const rel = `substrate/scratch/repl-inputs/job-${runId}.txt`;
  try {
    mkdirSync(join(REPO_ROOT, 'substrate/scratch/repl-inputs'), { recursive: true });
    writeFileSync(join(REPO_ROOT, rel), `${line}\nquit\n`);
  } catch { return null; }
  return { cmd: `node tools/m59-fleet-repl.mjs --fleet ${fleet || '-'} < ${rel} >> substrate/scratch/job-${runId}.out 2>&1`, cwd: REPO_ROOT };
}

export function checkProvenance(provenance, { cwd = REPO_ROOT } = {}) {
  if (!provenance?.pinned)
    return { status: 'unpinned', changed: [], behind: null, head: null, pinned: null,
             why: 'this task declares no `provenance.pinned`, so there is no generation to ' +
                  'compare against — it may well be current, and nothing here can tell you' };

  const head = git(['rev-parse', 'HEAD'], cwd);
  if (!head)
    return { status: 'unknown', changed: [], behind: null, head: null, pinned: provenance.pinned,
             why: 'not a git checkout, or git is unavailable, so the pin cannot be checked' };

  const pinned = provenance.pinned;
  if (git(['rev-parse', '--verify', `${pinned}^{commit}`], cwd) === null)
    return { status: 'unknown', changed: [], behind: null, head, pinned,
             why: `the pinned commit ${pinned} is not in this checkout — it may predate a ` +
                  'rebase, or belong to a different repository' };

  // WHAT MOVED, NOT HOW FAR. A count of commits is a number nobody can act on; the list of
  // dependencies that actually changed is a reading list.
  const touches = [].concat(provenance.touches ?? []).filter(Boolean);
  // The keeper is one class in many files (tools/autopilot/parts.mjs): depending on it is
  // depending on every part, so a pin that names it sees a change to any of them.
  if (touches.some(t => /(^|\/)m59-autopilot\.mjs$/.test(t)) && !touches.includes('tools/autopilot')) touches.push('tools/autopilot');
  const range = `${pinned}..HEAD`;
  const changed = (git(touches.length ? ['diff', '--name-only', range, '--', ...touches]
                                      : ['diff', '--name-only', range], cwd) || '')
    .split('\n').map(s => s.trim()).filter(Boolean);
  const behindRaw = git(['rev-list', '--count', range], cwd);
  const behind = behindRaw == null ? null : Number(behindRaw);

  if (!changed.length)
    return { status: 'green', changed: [], behind, head, pinned,
             why: (touches.length ? `nothing this task depends on has changed since ${pinned}`
                                  : `the tree has not changed since ${pinned}`) +
                  (behind ? ` (${behind} commit(s) back)` : '') };

  return { status: 'review', changed, behind, head, pinned,
           why: `${changed.length} dependenc${changed.length === 1 ? 'y has' : 'ies have'} ` +
                `changed since this task was last green at ${pinned}` +
                (behind ? `, ${behind} commit(s) back` : '') +
                ' — read the diff before trusting it against production' };
}

// WHICH BROKER. Resolved rather than defaulted — see resolveControlUrl in
// m59-fleetpath.mjs for why this checkout is allowed to refuse to guess.
const RPC = () => {
  const r = resolveControlUrl();
  if (!r.url) throw new Error(`no broker named: ${r.why}`);
  return r.url;
};
let seq = 0;

// A DROPPED SOCKET IS NOT AN ANSWER, AND ONLY A READ MAY BE ASKED TWICE.
//
// Node reuses keep-alive sockets and does not retry a POST, so a connection the broker closed
// while idle comes back as `TypeError: fetch failed / read ECONNRESET` in single-digit
// milliseconds — indistinguishable, to every caller in this file, from the broker saying no.
// `observe()` swallows it (`.catch(() => null)`) and the walk step reports "could not read
// the character", which ends the errand with the body standing there perfectly readable.
// Measured 2026-09-11: fund-loial-for-shalille-4 died at step 0 three runs in a row while an
// identical `status` from another process answered 200 in 2.9s throughout.
//
// THE RETRY IS FOR READS AND NOTHING ELSE. A reset socket cannot tell you whether the request
// reached the broker, so retrying `bank` is a second withdrawal, `shop` a second purchase and
// `supply` a second hand-over. Those have to fail loudly. This list is therefore an ALLOW
// list — a tool nobody has thought about is not retried.
const RETRYABLE_READS = Object.freeze(new Set([
  'status', 'inventory', 'equipment', 'abilities', 'fleet', 'look', 'map', 'merchants',
]));
const TRANSPORT_FAILURE = /econnreset|socket hang up|fetch failed|other side closed|econnrefused/i;
// Explicit lab simulation entry point; never runs as a side effect of compiling steps.
// WHAT AN UNIDENTIFIED WAND OR SCROLL IS. `inventory` rows carry `identified_as` when the icon resource
// id proves a class this machine names (substrate/item-identification.json); `itemName(row)` is that
// name when present and the wire name otherwise, so a script can count "hold wand" in a pack where the
// server only says "wand" (m59-item-signature.mjs).
export { itemName, identifiedAs, classOfIcon } from './m59-item-signature.mjs';
export {simulateScene} from './m59-scene-simulator.mjs';
export {simulatePostMortem,planPostMortemSimulation} from './m59-postmortem-sim.mjs';
export {capturePlayerLoadout,readLoadoutFile,readLoadoutBindings,writeLoadoutFile} from './m59-scene-loadout.mjs';

export const isTransportFailure = (e) =>
  !!e && e.name !== 'TimeoutError' && e.name !== 'AbortError' &&
  (e.name === 'TypeError' || TRANSPORT_FAILURE.test(String(e?.message ?? '')) ||
   TRANSPORT_FAILURE.test(String(e?.cause?.message ?? '')));

// EVERY MOVE THIS FILE SENDS SAYS WHO SENT IT (m59-move-origin.mjs). A fleetScript run stamps
// its own `{source: 'fleetscript', name, run_id}` on the steps it compiles; anything else that
// drives through this `call` — a standalone tool, a helper module — is an operator's script and
// is named after it. Explicit `args.origin` always wins.
const MOVE_TOOLS = new Set(['travel', 'walk_to', 'crawl_to', 'jump', 'cancel_movement',
  // AND THE ORDER WRITER: a policy push names its script on the keeper's `policy updated` line, so "who reset
  // practiceSpells to null right after the handoff" (prod 2026-10-27) is one grep, not a timestamp hunt.
  'autopilot']);
import {AsyncLocalStorage} from 'node:async_hooks';
const callOriginScope=new AsyncLocalStorage();
const activityScope = new AsyncLocalStorage();
let callOrigin = null;
const scriptOrigin = () => moveOrigin({ source: 'operator',
  name: String(process.argv[1] ?? 'a script').replace(/\\/g, '/').split('/').pop() || 'a script' });
/** Set the issuer stamped on moves this process sends; returns the previous one, for restoring. */
export function setCallOrigin(origin) { const scope=callOriginScope.getStore(),prev=scope?scope.origin:callOrigin;
  if(scope)scope.origin=origin?moveOrigin(origin):null;else callOrigin=origin?moveOrigin(origin):null;return prev; }
export const currentCallOrigin = () => callOriginScope.getStore()?.origin ?? callOrigin ?? scriptOrigin();
export const withCallOrigin = (origin,run) => callOriginScope.run({origin:moveOrigin(origin)},run);

/**
 * A BROKER REFUSAL IS AN ERROR, NOT A STRING. The incident, 2026-10-11 ~09:12Z: Robin (t8)
 * was sent `act('autopilot', { action: 'start', mode: 'survive', assigned_room: 599, ...,
 * practice_spells: { enabled: false } })`. The broker refused the WHOLE call — its tool handler
 * threw `practice_spells must be null or an enabled settings object`, which `handleRpc` returns
 * as `{ content: [{ text: 'error: ...' }], isError: true }`. This used to fall through
 * `JSON.parse` to the bare text, a STRING, and every caller tests `r?.error` — which a string
 * does not have. So the log read `t8 step 0 (act) ok`, nothing was applied, the character kept
 * `farm` in 576, was walked to 599, and its keeper walked it straight back out once the lease
 * went. Operator: "It can throw an error that's fine just not okay but do nothing."
 *
 * So every refusal shape comes back as the SAME shape a thrown call already produces through
 * `.catch(e => ({ error: e.message }))`, which is what the 81 call sites already test:
 *   - `isError: true` on the tool result (the broker's convention for a handler that threw);
 *   - a non-JSON text that begins `error:` even without the flag (an older or third broker);
 *   - a JSON-RPC `error` envelope (unknown method, a transport-level refusal).
 * Returned rather than thrown on purpose: some calls sit in cleanup paths with no catch, and a
 * throw there would trade a silent success for an unwind that never finishes.
 */
export function brokerReply(d) {
  if (d && typeof d === 'object' && d.error && d.result === undefined) {
    const m = d.error?.message ?? (typeof d.error === 'string' ? d.error : JSON.stringify(d.error));
    return { error: String(m), broker_error: true, rpc_code: d.error?.code ?? null };
  }
  const text = d?.result?.content?.[0]?.text;
  if (d?.result?.isError === true) {
    let parsed = null;
    try { parsed = JSON.parse(text); } catch {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return { ...parsed, error: String(parsed.error ?? parsed.why ?? parsed.reason ?? 'the broker refused'), broker_error: true };
    return { error: String(text ?? 'the broker refused without saying why').replace(/^error:\s*/i, ''),
             broker_error: true };
  }
  try { return JSON.parse(text); } catch {}
  if (typeof text === 'string' && /^\s*error:/i.test(text))
    return { error: text.replace(/^\s*error:\s*/i, ''), broker_error: true };
  return text ?? d;
}

/**
 * May this plan have money or goods in flight at any point? True unless every step is known to touch neither;
 * `act` runs code of its own, so it counts unless it says `cargo: false`.
 */
const NO_CARGO_STEPS = new Set(['walk', 'gate', 'place', 'heal', 'snapshot', 'restore', 'rest', 'cast', 'post', 'fight', 'walk_to',
  'crawl_to', 'say', 'verify', 'graze', 'harvest', 'leave_raza']);
export const planCarries = plan => !Array.isArray(plan) || plan.some(s => s?.cargo === false ? false : !NO_CARGO_STEPS.has(s?.do));

// A RUN STARTED FOR SOMEBODY WHO LEADS A FEW BOTS (m59-script-runs.mjs) MAY TOUCH THOSE AND NO OTHER, whatever
// list a script makes up for itself. Unset, which is every ordinary run: no limit.
export const onlyAgents = (env = process.env) => env.M59_ONLY_AGENTS ? new Set(env.M59_ONLY_AGENTS.split(',').filter(Boolean)) : null;
const ONLY = onlyAgents();
const LED_POLL_MS = Number(process.env.M59_LED_POLL_MS) || 3000, LED_WAIT_MS = 30 * 60_000;
/** Was this refused because a person is leading the character (m59-faculty-claim.mjs ledBy)? */
const isLed = r => [r?.error, r?.why, r?.result?.error].some(v => typeof v === 'string' && LED_WORDS.test(v));

// STOPPED FROM OUTSIDE (Ctrl-C, the stop file of m59-script-runs.mjs). From then on the steps send nothing more, and
// only the clean-up speaks. A tool that is in the middle of a sale or a purchase is let finish first.
let stopping = false;
const cleanUp = new AsyncLocalStorage(), going = new Set(), stoppers = new Set();
const GOODS_TOOLS = new Set(['shop', 'sell_all', 'sell', 'vault', 'bank', 'supply', 'trade', 'give', 'guild', 'buy_skill', 'learn', 'act', 'offer', 'equip_shop']);
const STOP_GOODS_MS = 20_000, STOP_ALL_MS = 40_000;
const sendable = () => { if (stopping && !cleanUp.getStore()) throw Error('the run was stopped'); };
const goodsDone = async agent => {
  const mine = () => [...going].find(g => GOODS_TOOLS.has(g.name) && [g.args?.agent, g.args?.from, g.args?.to].includes(agent));
  for (const until = Date.now() + STOP_GOODS_MS; mine() && Date.now() < until;) await new Promise(r => setTimeout(r, 100));
  return mine()?.name ?? null;
};
async function onStop() {
  if (stopping) process.exit(130);            // asked twice: now
  stopping = true;
  await Promise.race([cleanUp.run(true, () => Promise.allSettled([...stoppers].map(f => f()))), new Promise(r => setTimeout(r, STOP_ALL_MS))]);
  process.exit(130);
}
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
function addStopper(stop) {
  if (!stoppers.size) for (const sig of STOP_SIGNALS) try { process.on(sig, onStop); } catch { /* not here */ }
  stoppers.add(stop);
  return () => { if (stoppers.delete(stop) && !stoppers.size && !stopping) for (const sig of STOP_SIGNALS) process.off(sig, onStop); };
}

/** One broker call. Kept private so a step cannot bypass the pacing or the timeout. */
export async function call(name, args = {}, ms = 180_000) {
  sendable();
  const g = { name, args }; going.add(g);
  try { return await callBroker(name, args, ms); } finally { going.delete(g); }
}
async function callBroker(name, args, ms) {
  if (MOVE_TOOLS.has(name) && args && typeof args === 'object' && args.origin == null)
    args = { ...args, origin: currentCallOrigin() };
  if (ONLY && [args?.agent, args?.from].some(a => typeof a === 'string' && a && !ONLY.has(a)) && !RETRYABLE_READS.has(name))
    return { error: `${args.agent ?? args.from} is not one of the bots this run was given` };
  // A buy is a buy however it is spelled: `shop` is not on the list above, but naming the
  // condition here means a read that later grows a mutating argument cannot slip through.
  const mutates = !RETRYABLE_READS.has(name) || Array.isArray(args?.buy_ids) && args.buy_ids.length;
  const tries = mutates ? 1 : 4;
  let last, ledSince = null, ledSaid = false;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const r = await fetch(RPC(), {
        method: 'POST', headers: { 'content-type': 'application/json', ...callerHeaders('m59-fleetscript') },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'tools/call',
                               params: { name, arguments: args, telemetry: activityScope.getStore() ?? undefined } }),
        signal: AbortSignal.timeout(ms),
      });
      const d = await r.json();
      const said = brokerReply(d);
      if (!isLed(said)) return said;
      // A PERSON IS LEADING THIS CHARACTER. The order was refused before anything happened, so it is asked again
      // when they let go; an errand waits its turn and goes on (docs/m59-ally-orders.md).
      ledSince ??= Date.now();
      if (stopping || Date.now() - ledSince > LED_WAIT_MS) return said;
      if (attempt === 0 && !ledSaid) { ledSaid = true; console.log(`  [${args?.agent ?? '-'}] waiting: ${said.error ?? said.why}`); }
      await new Promise(r => setTimeout(r, LED_POLL_MS));
      attempt--;
    } catch (e) {
      last = e;
      // A TIMEOUT IS AN ANSWER — the broker had the request and took too long, and asking
      // again just spends the budget twice. Only a socket that never carried the question
      // is worth repeating.
      if (!isTransportFailure(e) || attempt + 1 >= tries) throw e;
      await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw last;
}
// THE SAME DECISION THE BROKER USES. This file's health floor was the ONLY one in the
// repository, which is exactly the problem the operator named: a script refused to set out
// hurt and every other driver had no floor at all. It is one function now, in one place, and
// what differs is the REMEDY -- a script rests to the floor and then goes, because it is
// patient and owns the body; the broker refuses and says so, because a bot asking for
// something impossible needs an answer rather than a body held while it heals.
import { mayStartJourney } from './m59-travelgate.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- reading a character
//
// One place that knows how to ask "where is it, how hurt is it, is it dead". Every script
// today wrote its own and they disagreed: one read `st.room.id` (which does not exist), one
// trusted the fleet board's `activity: idle` for characters that were demonstrably walking.
/**
 * WHAT THIS CHARACTER CAN ACTUALLY SPEND, read off the pack because that is where money is.
 * Callers that already hold an inventory should sum it themselves rather than call this —
 * it costs a round trip, so it does not belong in a poll loop.
 */
/** "still carries 340 shillings, 12 herb, long sword", for a run that was cut short. */
export function carriedWords(items) {
  if (!Array.isArray(items)) return 'what they carry could not be read';
  const n = new Map(); for (const i of items) if (i?.name) n.set(i.name, (n.get(i.name) ?? 0) + (Number(i.amount) || 1));
  const money = purseOf(items), goods = [...n].filter(([k]) => !/shilling/i.test(k)).map(([k, v]) => v > 1 ? `${v} ${k}` : k);
  const all = [...(money ? [`${money} shillings`] : []), ...goods];
  return all.length ? `still carries ${all.slice(0, 12).join(', ')}${all.length > 12 ? ` and ${all.length - 12} more` : ''}` : 'carries nothing';
}
export function purseOf(items = []) {
  return (items || []).filter(i => /shilling/i.test(i.name || ''))
                      .reduce((n, i) => n + (i.amount || 1), 0);
}

// ---------------------------------------------------------------- what is food, and what is not
//
// ASK THE GAME, NEVER A WORD LIST. `foodValue` reads the table built from the game's own Food
// class tree, so it knows all twenty-two foods and cannot be argued with.
//
// This is here because the same mistake has now been made in four places by four different
// hands, and each one cost something:
//
//   * m59-smartloot filed `spider eye`, `bunch of grapes` and `fortune cookie` as sellable
//     stock, because its FOOD was a pattern somebody typed.
//   * the sell circuit's keep list and the street giveaway's each named two of the SEVEN
//     things the Duke's tables hand out, so the other five were sold in Barloque or dropped
//     in the road — six hundred spider eyes among them, at nutrition 9, the same as pork.
//   * and a keep list that matched `mushroom` as a family would have held all five of this
//     world's mushrooms, four of which are casting reagents that are meant to be sold.
//
// So a script never has to decide what food is. It asks.
//
// VIGOR ABOVE 80 COMES ONLY FROM EATING — resting stops awarding it at 80 of 200 — which is
// why this matters at all: food in a pack is the only route to a character that fights at
// 150+, and every one of those four bugs was the fleet walking its own vigor to a merchant.

/**
 * The edible half of a pack, each with what it is worth.
 *
 * @param {Array<{name:string,amount?:number}|string>} items  from `pack(agent)`
 * @returns {Array<{name:string,amount:number,nutrition:number,vigor:number}>}
 *   `vigor` is nutrition * amount — what the whole stack is worth if it is all eaten.
 */
export function foodIn(items = []) {
  return (items || []).map(i => {
    const name = String(typeof i === 'string' ? i : (i?.name ?? '')).trim();
    const amount = typeof i === 'string' ? 1 : Number(i?.amount ?? 1) || 1;
    const f = name ? foodValue(name) : null;
    if (!f) return null;
    const nutrition = Number(f.nutrition) || 0;
    return { name, amount, nutrition, vigor: nutrition * amount };
  }).filter(Boolean);
}

/**
 * Everything else, in the shape it arrived in.
 *
 * Money is NOT filtered out here — a shilling is not food and belongs in "not food", which is
 * what a caller asking for non-food almost always means. Use `purseOf` when the question is
 * about money specifically; the two answers are different and both are wanted.
 */
export function nonFoodIn(items = []) {
  return (items || []).filter(i => {
    const name = String(typeof i === 'string' ? i : (i?.name ?? '')).trim();
    return !name || !foodValue(name);
  });
}

/**
 * Both halves and the arithmetic, in one pass — the usual call.
 *
 * `vigor` is the total if every bite were eaten. It is NOT vigor the character has: the
 * stomach admits 100 at a sitting and drains about 7.2 a minute (FOOD_USE_RATE, player.kod),
 * so a pack of 600 spider eyes is a fortnight of eating rather than a number to add to a
 * vitals reading. `meals` counts items, `kinds` counts distinct foods.
 */
export function splitFood(items = []) {
  const food = foodIn(items);
  return {
    food,
    other: nonFoodIn(items),
    meals: food.reduce((n, f) => n + f.amount, 0),
    kinds: new Set(food.map(f => f.name.toLowerCase())).size,
    vigor: food.reduce((n, f) => n + f.vigor, 0),
  };
}

/**
 * A keep list that spares every food this game has, for `sell`, `vault` and `drop_all`.
 *
 * Derived from the Food class tree rather than typed, for the reason at the top of this
 * section. Spread it into a longer list: `keep: [...FOOD_KEEP, 'wand', 'signet']`.
 *
 * The names are exact and never families. `mushroom` as an entry would hold all five of this
 * world's mushrooms and only two of them are edible; this list contains
 * `edible mushroom` and `inky-cap mushroom` and not the other three.
 */
export const FOOD_KEEP = Object.freeze(allFoodNames());

// ---------------------------------------------------------------- skills and spells
//
// A SKILL IS NOT GOODS, AND THE DIFFERENCE IS INVISIBLE AT THE COUNTER.
//
// A teacher's shelf arrives on BP_BUY_LIST as `{id, name, cost, amount}` — exactly the shape
// a potion has. Nothing on the wire says "this one is an ability". So a script that buys a
// skill with `shop` is making a mistake the protocol cannot warn it about, and `shop` cannot
// notice either: it judges a purchase by what entered the PACK. That is the right rule — a
// merchant that completes the handshake and hands over nothing looks like success on the
// wire — and the wrong question here, because `PlayerCanLearn` adds the ability silently
// (monster.kod:3865) and the pack is identical either side of a successful purchase.
//
// What that cost before this existed: the step waits out `packSettleMs`, reports `nothing
// entered the pack`, and — since a non-optional failure skips every later step without
// `always` — the verification that was the entire point never runs, and neither does the
// walk home. The character is left standing at the teacher, having paid, and the run reports
// a failure whose stated reason is about luggage.
//
// READ FROM THE GAME'S OWN CLASS TREE, never typed. Same discipline as FOOD_KEEP above and
// for the same reason: a hand-written list of abilities goes stale in silence. 22 skills and
// 177 spells carry a display name in `compendium/data/koddb.json` — a built artefact, absent
// from a fresh clone that has not built the compendium, in which case this answers "I do not
// know" and the runtime net in `case 'shop'` is what catches it. Not knowing must never
// become a refusal to run an errand that would have worked.
let ABILITY_NAMES;
export function abilityNames(file = here('../compendium/data/koddb.json')) {
  if (ABILITY_NAMES !== undefined) return ABILITY_NAMES;
  try {
    const cls = JSON.parse(readFileSync(file, 'utf8')).classes ?? {};
    const names = new Set();
    for (const root of ['skill', 'spell']) {
      // Walk the whole chain rather than trusting a depth: `attackspell` hangs off `spell`
      // and every bolt spell hangs off that.
      const tree = new Set([root]);
      for (let grew = true; grew;) {
        grew = false;
        for (const [n, c] of Object.entries(cls)) {
          const parent = String(c.parent ?? '').toLowerCase();
          if (parent && tree.has(parent) && !tree.has(n)) { tree.add(n); grew = true; }
        }
      }
      tree.delete(root);
      for (const n of tree) {
        const res = cls[n]?.resources ?? {};
        const key = Object.keys(res).find(k => /name_rsc$/.test(k));
        const value = key ? String(res[key].value ?? '').trim() : '';
        if (value) names.add(value.toLowerCase());
      }
    }
    ABILITY_NAMES = Object.freeze([...names].sort());
  } catch { ABILITY_NAMES = Object.freeze([]); }
  return ABILITY_NAMES;
}

/** Is this the name of a skill or a spell? False when the table is unavailable. */
export function isAbilityName(name) {
  const n = String(name ?? '').trim().toLowerCase();
  return n ? abilityNames().includes(n) : false;
}

// Which of a `shop` step's lines are really abilities. A line carries a RegExp rather than a
// name, so the question is asked the only way it can be: which known ability names does this
// pattern accept AS A WHOLE NAME.
//
// THE WHOLE-NAME RULE IS NOT FUSSINESS, IT IS THE DIFFERENCE BETWEEN THIS CHECK AND A
// BROKEN SUPPLY RUN. `resupply` buys reagents with a loose `/herb/i`, and `slitherbolt` is a
// spell — so a plain `rx.test(name)` refuses the errand that keeps twenty-one characters in
// reagents, on the grounds that it is secretly buying a bolt spell. Requiring the pattern to
// consume the entire ability name keeps `/^punch$/` and `/punch/i` (both of which really do
// name the skill) and drops `/herb/` against `slitherbolt`, which was never about it.
//
// A refusal that fires on a legitimate errand gets the whole check deleted by the next
// person in a hurry, and they would be right to.
export function abilitiesTargetedBy(lines = []) {
  const hits = [];
  for (const line of [].concat(lines ?? [])) {
    if (!(line?.match instanceof RegExp)) continue;
    for (const name of abilityNames()) {
      const m = name.match(line.match);
      if (m && m[0].length === name.length) hits.push(name);
    }
  }
  return [...new Set(hits)];
}

/**
 * ONE PLACE THAT KNOWS WHERE HEALTH LIVES. A keeper-backed character reports `hp`, a
 * broker-held one reports `vitals.health`, and a reader that knows only one of them turns a
 * perfectly readable 20/20 into "health is unreadable". Exported because `crawl_to` and the
 * `rest` guard both ask the same question and must not grow their own answers.
 */
export const vitalsOf = s => s?.hp ?? s?.vitals?.health ?? null;
export function healthFractionOf(s) {
  const vit = vitalsOf(s);
  return vit && Number.isFinite(vit.value) && vit.max > 0 ? vit.value / vit.max : null;
}

// A minimum departure floor does not end a keeper-owned shelter recovery.
// Explicit rescue/plateau overrides remain with their caller. This only preserves
// an active recovery behind cover until its health target is actually met.
//
// `leaveAt` (a walk's `leaveRecoveryAt`) lets an errand say how healed is healed enough to MOVE ON from that cover,
// never below the walk's own floor and never above full; unset, it is full, as it always was. The case it exists for
// (shadow rehearsal of the Avar Village, 2026-10-29): a body resting at a "proven safe spot" INSIDE an avar room was
// held there until 100% -- Lew's copy at 116/119, Rizzo's at 116/117 -- while the rest waited at the muster, the
// pattern that killed Animal on the road on prod. No shelter or flee threshold moves: this is only the bar to LEAVE a
// refuge, and the keeper's own play-dead still answers a hit taken while it rests.
export function recoveryDepartureFloor(status, floor, leaveAt = null) {
  const d = status?.survival_decisions?.current;
  const hp = status?.hp;
  const cover = status?.safe_spot;
  if (d?.status !== 'recovering' || !d.chosen_refuge || !cover?.works
      || status?.you?.predicted || status?.room?.num !== d.chosen_refuge.room
      || status?.you?.row !== d.chosen_refuge.row || status?.you?.col !== d.chosen_refuge.col
      || !Number.isFinite(hp?.value) || !(hp?.max > 0)) return floor;
  const leave = Number(leaveAt);
  return Math.max(floor, leaveAt != null && Number.isFinite(leave) ? Math.min(1, leave) : 1);
}

export async function observe(agent) {
  const s = await call('status', { agent }, 40_000).catch(() => null);
  // HEALTH LIVES UNDER TWO DIFFERENT KEYS AND ONLY ONE OF THEM WAS READ.
  //
  // A keeper-backed character's status carries `hp`; a character the broker holds directly —
  // one joined after the broker started, before the 45s sweep has given it a keeper — carries
  // `vitals.health` and no `hp` at all. This read only the first, so `observe()` returned
  // health: null for the second, and every journey then refused with "health is unreadable —
  // not setting out".
  //
  // That refusal is RIGHT when health is genuinely unknown (it is what catches a character
  // whose keeper has died) and it was firing on a character sitting at a perfectly readable
  // 20/20. Measured on prod 2026-09-09 with Loial, whose fleet row showed `health: "20/20"`
  // in the same breath as the script refusing to move him.
  const vit = vitalsOf(s);
  const hp = healthFractionOf(s);
  const roomName = s?.where?.name ?? s?.room?.name ?? '';
  return {
    ok: Boolean(s),
    room: s?.where?.num ?? s?.room?.num ?? null,
    roomName,
    // NULL IS NOT ZERO, AND ON THIS BROKER `status.gold` IS ALWAYS NULL. The money is not a
    // scalar on the character — it is a `shilling` stack in the pack, which is why the fleet
    // row builds `purse` by summing the inventory. `Number(null ?? 0)` turned "I do not know"
    // into a confident 0, and the resupply script then computed `withdraw = bill - 0` and
    // asked the banker for the full 5,540 on behalf of a courier already carrying it. A
    // banker refusal is a SENTENCE, so that ends the errand at the counter and the courier
    // walks home with nothing — the exact failure the operator was complaining about, just
    // relocated from Barloque to Tos. Callers that need the money read the pack; see
    // `purse()`. Reported by a peer session, 2026-09-03.
    // `Number(null)` is 0 and 0 is finite, so an isFinite guard alone lets the exact value
    // it was written to catch straight through. The null has to be tested first.
    gold: s?.gold == null || !Number.isFinite(Number(s.gold)) ? null : Number(s.gold),
    health: hp,
    // THE SIZE OF THE BODY, NOT THE FRACTION OF IT THAT IS LEFT. `health` above is
    // value/max and answers "is this one hurt"; this answers "is this one small", which is
    // the question that killed Loial. Null rather than 0 when unreadable — see fragileBody.
    maxHealth: Number.isFinite(vit?.max) ? Number(vit.max) : null,
    hpText: vit ? `${vit.value}/${vit.max}` : '?',
    // A character in the Underworld is dead however its hit points read on the way in.
    dead: vit?.value === 0 || /underworld/i.test(roomName),
    busy: s?.busy ?? null,
    // WHERE ON THE SQUARE GRID, when the status says (a keeper-backed one does, as `you`).
    you: s?.you ?? s?.position ?? null,
    // WHO IS STEERING THE BODY, AND WHO LAST TOOK A MOVE FROM ITS ORDERER. A walk step reads
    // this to say "cancelled by keeper:shelter" instead of "did not reach in three attempts".
    movement: s?.movement ?? null,
    ordered_by: s?.ordered_by ?? null,
  };
}

/** What the character is carrying. Separate from observe() because a pack read is a second
 *  call and most steps do not need one — but a script that ROUTES by cargo does, and it must
 *  ask before the plan is built rather than discovering it at the counter. */
export async function pack(agent) {
  const inv = await call('inventory', { agent }, 60_000).catch(() => ({ items: [] }));
  return inv.items ?? [];
}

// #unreliable — A KEEPER ANSWERS BEFORE IT KNOWS ANYTHING, AND THE ANSWER LOOKS LIKE A FACT.
//
// TAGGED FOR REPAIR, NOT FOR LIVING WITH. This is a workaround at the caller's end for a
// defect in the harness: `inventory` and `status` on a keeper-backed character return a
// well-formed answer built from a /state snapshot the keeper has not populated yet, and
// nothing in the reply distinguishes "the pack is empty" from "I do not know yet". The real
// fix belongs in the broker — a snapshot with no inventory frame should answer INDETERMINATE
// the way m59-which.mjs does, not `items: []`. Grep this repository for `#unreliable` to find
// every place a caller is papering over that, and delete them when it is fixed.
//
// WHAT IT COST, all on 2026-09-11 and all within an hour of a keeper restart:
//
//   * A drill exited with "out of Elderberry after 0 cast(s)" while the character stood in an
//     inn holding ninety-seven of them.
//   * Its preflight refused to start at all: "not enough reagents for a single cast — 0
//     Elderberry, 0 Emerald, ability null", against a pack of 33/34 and an ability of 47.
//   * A fleet report said two casters were carrying "0 items". Both were holding a weapon,
//     their reagents and over a thousand shillings. It was reported to the operator twice
//     before anyone re-read it.
//   * A walk refused with "health is unreadable, so this is not a body we know is fit to
//     travel" on a character at 14/20.
//
// Every one of those is a read that could not answer being filed as an observation. The shape
// of the fix is always the same: ask again, and believe it only when two reads AGREE.
//
// `same` decides agreement — default is a shallow equality on the JSON, which is right for a
// count and wrong for a whole pack, so callers comparing packs should pass their own. `empty`
// names the answer that is suspicious; an answer that is not suspicious is returned on the
// first read, because most reads are fine and a blanket double-read doubles every script's
// call count for nothing.
export async function readTwice(read, { gapMs = 6000, tries = 3,
                                        same = (a, b) => JSON.stringify(a) === JSON.stringify(b),
                                        empty = (v) => v == null ||
                                          (Array.isArray(v) && v.length === 0) } = {}) {
  let last = await read();
  if (!empty(last)) return { value: last, agreed: true, reads: 1 };
  for (let i = 1; i < Math.max(2, tries); i++) {
    await sleep(gapMs);
    const next = await read();
    // TWO SUSPICIOUS READS THAT AGREE ARE AN OBSERVATION. A pack that reads empty twice, six
    // seconds apart, really is empty — a cold snapshot fills in well under that.
    if (same(last, next)) return { value: next, agreed: true, reads: i + 1 };
    if (!empty(next)) return { value: next, agreed: true, reads: i + 1 };
    last = next;
  }
  // Still suspicious and still disagreeing: hand back the last answer AND the fact that it is
  // not trustworthy, rather than picking one. A caller that ignores `agreed` is no worse off
  // than it was; a caller that reads it can refuse instead of acting on a guess.
  return { value: last, agreed: false, reads: Math.max(2, tries) };
}

/** #unreliable — `pack()` with the double-read above. Use this anywhere a decision turns on
 *  the pack being EMPTY: "out of reagents", "nothing to sell", "carrying nothing". */
export async function packConfirmed(agent, opts = {}) {
  return readTwice(() => pack(agent), {
    // Two packs agree when they carry the same names in the same counts. Object ids recycle
    // and are not evidence of sameness; amounts are what every caller is actually asking about.
    same: (a, b) => JSON.stringify((a ?? []).map(i => [String(i.name).toLowerCase(), i.amount ?? 1]).sort())
                 === JSON.stringify((b ?? []).map(i => [String(i.name).toLowerCase(), i.amount ?? 1]).sort()),
    ...opts,
  });
}

// ---------------------------------------------------------------- rooms that keep characters
//
// A COLLISION MAP CANNOT SEE A LOCK. Every trap here is a room our geometry says is fine and
// the game does not, so no amount of routing work finds them — they are learned by stranding
// somebody, and the only way they stop costing us is by being written down where the code
// reads them rather than where a person has to remember them.
//
// Keyed by room number; the value is what an operator needs to hear.
export const KNOWN_TRAPS = Object.freeze({
  // ROOM 599 WAS THE FIRST ENTRY IN THIS LIST AND HAS BEEN REMOVED, 2026-09-12, because it
  // was wrong on its own terms.
  //
  // What it claimed: "leaving northward to Castle Victoria needs a Relic of Qor and a spoken
  // phrase ... a plan through the north exit walks for ever." Two things stand against that
  // and neither is an opinion:
  //
  //   * THE NORTH EXIT WORKS, AND IT IS A JUMP. It is declared in our own
  //     substrate/m59-falljumps.json — 599 r36c16 -> r38c10 (re-keyed r37c14 -> r39c12 on
  //     2026-10-31, docs/falljump-audit-2026-10-31.md), kind `fall`, requires running,
  //     noted there as "the notorious Ukgoth cliff jump ... the ONLY doorway to Outside
  //     Castle Victoria is at row 1, col 27, on the cliff top this reaches". The Relic is for
  //     climbing back after MISSING the jump, not for taking it. The entry above was written
  //     against a keeper that reported one exit, which is a fact about what that keeper could
  //     see, not about the room.
  //   * Operator, 2026-09-12: Ukgoth is navigable, always, including by a 20-max-health mule.
  //
  // AND THE CATEGORY ITSELF IS SUSPECT, WHICH MATTERS MORE THAN THE ENTRY.
  //
  // `unreachable` is already inadmissible as a verdict in this repository, because it is a
  // fact about m59-falljumps.json rather than about the world. A NON-PVP "trap" is the same
  // move one level up: it takes a defect in our routing or our travel rules and writes it
  // down as geography, and once it is geography nobody looks for the defect again.
  //
  // Measured the day this was removed: eleven deaths in fifteen minutes, four of them in 599
  // to five and six trolls, WHILE THIS ENTRY WAS IN FORCE. The list did not save anybody. It
  // just stopped the question being asked. The actual cause was a shelter-rest in rideTrack
  // that had never once executed — it read vitals as two numbers when they are `{value,max}`
  // — so a hurt character crossing troll country simply kept walking. That is fixed in
  // m59-game.mjs, and it is the mechanism the operator means by "monsters can always be
  // outsmarted if the routing and travel rules are correct".
  //
  // THE BAR FOR A NEW NON-PVP ENTRY HERE: name the mechanism, show it is about the WORLD and
  // not about our model of it, and say what would falsify it. PVP is different and always
  // was — a person choosing to camp a room is not a routing bug and cannot be fixed by one.
  // CORRECTED 2026-09-10, THE SAME NIGHT IT WAS ADDED, AND THE FIRST VERSION WAS WRONG.
  //
  // I entered this as "characters walk IN and cannot walk OUT" after eleven refused
  // departures. They were refused because I aimed at the wrong squares: my own closure
  // measurement said the reachable rim was rows 1-2 at columns 19-22 and rows 24-26 at
  // columns 12-17, and I then probed c12, c22, c23, r0 and r13c0 and concluded the room was
  // sealed. The operator said "he was right at the exit last I saw", and he was.
  //
  // WHAT IS ACTUALLY TRUE. Room 49 has two edge exits — LEAVE_NORTH to 593 and LEAVE_SOUTH
  // to 45, anchored at r1c21 and r27c20. The NORTH one works: a body walks the whole rim
  // r1c19..r1c22 in one step each. The SOUTH one is unreachable and that is real geometry
  // rather than a defect — the anchor sits at floor 6016 on the rim while the ground a body
  // can reach below it is 3840, against a 384 climb cap. Directed reachability, measured:
  // from the body you cannot reach the south anchor; from the south anchor you can reach the
  // body. It is a one-way drop.
  //
  // So the hazard is not the room, it is the DESTINATION BEHIND ITS SOUTH EDGE: room 45,
  // the Badlands mana node, which the operator has independently said the current mover
  // cannot reach. Kept as an entry because a journey planned through 49's south exit walks
  // for ever exactly as 599's north one does, and removing it entirely would invite that
  // again — but it no longer claims the room keeps you.
  //
  // What made the eleven refusals unreadable was a separate bug, now fixed in 2de4001
  // (#movement): walk_to's fallback used a 1.5-square arrival tolerance, so stepping one
  // square outward to cross a boundary reported `arrived: true, steps: 0` without moving.
  //
  // ROOM 49 HAS BEEN REMOVED TOO, 2026-10-18, and for the reason the 599 note gives. Operator:
  // "It's not a trap, you can just travel both ways if your movement code can handle it". The
  // "one-way drop" was our model: the room is a maze of one-sided fences at a single height,
  // and the way to the south exit is the loop r13c19 > r17c16 > r11c15 > r13c11 > r21c10 >
  // r25c19, which every leg of the re-threaded track 49:593>45 now proves with the mover's own
  // trace. The same day, t2 and t5 journeyed 547 > 45 through it and arrived. What failed the
  // others was a struck track and a bake that planned straight down column 19 through the
  // fences — routing defects, which this list exists to stop hiding.

  // 555 — THE FOREST SHRINE. The operator's answer to "what is actually a trap", and it is
  // the first entry that clears the bar the 599 removal set: name the mechanism, show it is
  // about the WORLD rather than our model of it, and say what would falsify it.
  //
  // THE MECHANISM, from the server's own source. `e5.kod` (RID_E5 = 555,
  // blakston.khd:549) is a PUZZLE ROOM, not a room with monsters in it. `SomethingMoved`
  // posts `CheckPlayerPosition` on every step, and a 2-second `CheckAllPositionsTimer`
  // re-checks regardless of whether anybody moved. Standing still is not safe. A wrong
  // square calls `PunishPlayer`:
  //
  //     iDamage = send(who,@GetBaseMaxHealth) / 3;
  //     Send(who,@AssessDamage, #damage=iDamage, #aspell=ATCK_SPELL_ACID, ...)
  //     ... if that returns $  ->  send(who,@killed)
  //     otherwise  ->  UtilGoNearSquare back to row 9, col 3, and the puzzle resets
  //
  // A THIRD OF MAX HEALTH PER MISTAKE, as acid, with death as the ordinary outcome of the
  // third one — and the teleport puts the character back at the start to try again, so a
  // keeper that treats "I did not arrive" as "walk at it again" loops through the damage.
  //
  // AND IT CANNOT BE BAKED AROUND, WHICH IS THE WHOLE POINT. The safe square is
  // `piNextSafeRow = Random(A,G)` — re-rolled by the room, not fixed geometry. There is no
  // route to learn, no anchor to declare and no fall-jump to write down; a collision map is
  // exactly as useful here as it is against a lock. That is the distinction the 599 entry
  // failed and this one passes: 599 was our routing being wrong about a jump we had already
  // declared, while this is the server rolling dice on every crossing.
  //
  // WHAT WOULD FALSIFY IT: a character crossing 555 without taking acid damage, or reaching
  // the far side by any route the bake plans. Either would mean the puzzle can be solved
  // from outside it, and this entry should go the way 599's did.
  //
  // `{ allowTraps: true }` is still how a script says it is going in on purpose.
  555: "The Forest Shrine - a PUZZLE room (e5.kod), not a monster room. Every step and a " +
       "2-second timer check position; a wrong square costs GetBaseMaxHealth()/3 as acid " +
       "damage and teleports back to r9c3, with death the ordinary third outcome. The safe " +
       "row is Random(A,G), re-rolled by the room, so there is no route to bake and no " +
       "anchor to declare. Walking a character through here is damage with no plan.",
});

// WHY THIS FILE NO LONGER SECOND-GUESSES THE ROUTER ABOUT TRAPS. MEASURED 2026-09-10.
//
// Operator: "There's no reason for anyone to get stuck in the gutter, that's the point of the
// gutter, to clean out people so they continue on naturally." And: "At no point should any
// bot ever be sitting in (col 21, row 48) or (col 27, row 48) in Ukgoth (599) trying to get to
// Outside Castle Victoria (2)."
//
// So I asked the keeper of a character standing in those gutters for a route to room 2. It
// answered, in nine hops, the operator's own loop:
//
//     599 -> 589 south | 589 -> 579 west | 579 -> 578 north (only when col<21)
//     578 -> 576 north | 576 -> 587 east | 587 -> 597 east (only when row>20)
//     597 -> 598 south | 598 -> 599 south | 599 -> 2 north
//
// THE ROUTER IS ALREADY RIGHT, AND IT IS RIGHT POSITIONALLY. From the gutter it does not offer
// the north door three rows above the body; it walks out south and comes the whole way round to
// re-enter 599 from 598, whose landing square (r4c63) CAN reach the east door and the declared
// fall three columns west onto the north door. That is what step masks bought when they were
// attached on the goap path.
//
// WHICH MAKES THE EIGHTH HOP `598 -> 599`, AND THAT IS WHAT BROKE. `routeCrossesTrap` refused
// any route with a KNOWN_TRAP anywhere in it. 599 is a trap entry, the only road to Castle
// Victoria passes through it, and this check had never actually run until 65ddcb1 fixed its
// addressing tonight. The hour it started working, EVERY journey to Castle Victoria became
// unplannable and four characters standing in the gutters were told "Get it out first; an
// errand started from here will not finish" -- a sentence addressed to a human who is not
// there at 01:00.
//
// The guarantee was written because Loial the Ogier died crossing 599 at 20 max health. That
// death was real and the diagnosis was wrong: the ROUTE was correct, the TROLLS killed him.
// Refusing the route to fix that is refusing to go to Castle Victoria, which nobody asked for.
// Danger belongs where the router already keeps it -- it volunteered `blocked_by_hazard: [555]`
// for the Forest Shrine without being asked -- and fragility belongs in the health floor, which
// this file already enforces on every journey.
//
// So: a trap as a DESTINATION still needs `allowTraps`, because aiming an errand into one is a
// deliberate act. A trap in TRANSIT is now advisory: logged, and walked.
//
// TRAP_WAY_OUT is kept as the measurement rather than as a plan. An earlier version of this fix
// had `compiledWalk` walk the body to the way-out room before planning, and it was wrong for
// the same reason the refusal was: it is ROOM-level, so a body standing on TOP of 599 -- which
// can reach the north door and is ONE hop from its destination -- would have been sent south to
// 589 and around the entire loop for nothing.
export const TRAP_WAY_OUT = Object.freeze({
  // The exit a keeper standing in the low part of each room reports, and the only one that
  // works from there. Read by diagnostics and by the stuck guide; NOT by the walker.
  599: 589,   // south, r71c2. From the 589 landing (r67c3) it is the only door reachable at all.
  // 555 has exactly ONE edge exit and no go-exits: west to 556, arriving r7c59. There is no
  // second door to get wrong. `PunishPlayer` teleports a failed crossing back to r9c3 — inside
  // the room, not out of it — so the west edge is the only way a character leaves under its
  // own power, and a keeper that has taken acid damage should be walked at it rather than at
  // the puzzle again.
  555: 556,
});
/**
 * Refuse a plan that walks into a room we know keeps characters, and say so about a
 * character already standing in one.
 *
 * Returns `null` when the plan is fine, or the sentence to refuse it with. `allowTraps`
 * exists for the errand that is deliberately going in to fetch somebody out — it has to be
 * written down at the call site, because "I know about the trap" and "I forgot" otherwise
 * produce the same script.
 */
// GUARANTEE 12: A ROUTE THROUGH A TRAP IS A TRAP, AND `trapCheck` COULD NOT SEE ONE.
//
// `trapCheck` reads the PLAN — where each step is aimed and where the body is standing. The
// router picks everything in between, and nothing was asking it what it had chosen.
//
// 2026-09-09, and it cost the character this rule exists to protect. Loial the Ogier (20 max
// health) was sent `walk(39)` — Upstairs in Castle Victoria, an ordinary destination that is
// not a trap and never has been. From Jasper the router planned
//
//     382 -> 350 -> 568 -> 567 -> 566 -> 576 -> 587 -> 597 -> 598 -> 599 -> 2 -> 38 -> 39
//
// straight through **599**, the single entry in `KNOWN_TRAPS`, and the guarantee written for
// exactly that room said nothing because 599 was not the destination. Six trolls, health
// 11/20 -> 4/20 -> dead, and the travel doctrine makes it worse rather than better: "a
// monster cannot end a journey", so the flee threshold deliberately did not apply.
//
// So the destination test was never the whole test. This asks the ROUTER what it intends
// before anything walks, and refuses a journey that crosses a room we have written down as
// one that keeps characters. It is advisory when the route cannot be read — an unanswerable
// router is a question, not a permit, but refusing every walk because a keeper was slow
// would ground the fleet for the wrong reason. Which is why it says which of the two it did.
export function routeCrossesTrap(hops = []) {
  if (!Array.isArray(hops)) return null;
  for (const hop of hops) {
    const room = Number(hop?.room ?? hop?.to ?? hop);
    // ADVISORY, NOT A REFUSAL, and `advisory: true` is what tells the caller so. The only road
    // to Castle Victoria runs through 599, so refusing transit refuses the destination.
    if (Number.isFinite(room) && KNOWN_TRAPS[room])
      return { room, why: KNOWN_TRAPS[room], advisory: true };
  }
  return null;
}

export function trapCheck(plan = [], { standingIn = null, allowTraps = false } = {}) {
  // A DESTINATION DECIDED AT RUN TIME MUST STILL DECLARE WHERE IT COULD GO.
  //
  // `walk(to)` may take a function of the run state (see DYNAMIC_FIELDS) so a script can walk
  // where the server just told it to. `Number(someFunction)` is NaN and `KNOWN_TRAPS[NaN]` is
  // undefined, so without this the trap guard would wave every such step through while
  // looking exactly as though it had checked it — the shape of failure this file keeps a
  // table of incidents about.
  //
  // The fix is not to guess: it is to make the script say. The candidate set is always known
  // when the plan is written (the quest engine's own NPC list is a fixed array in
  // questengine.kod), so `walk(fn, { candidates: [802, 45, 952] })` is a thing a script can
  // always produce, and a step that cannot produce one has not thought about where it is
  // going. Checked BEFORE `allowTraps`, because "I declared my rooms" and "I waived the trap
  // check" are different claims and a rescue should still have to name its rooms.
  const vague = plan.find(s => s?.do === 'walk' && typeof s.to === 'function' &&
                               !Array.isArray(s.candidates));
  if (vague) return `a walk whose destination is decided at run time must also pass ` +
                    `{ candidates: [...] } naming every room it could choose — otherwise ` +
                    `no trap, and no reviewer, can see where this errand goes.`;
  if (allowTraps) return null;
  const into = plan.find(s => s?.do === 'walk' && KNOWN_TRAPS[Number(s.to)]);
  if (into) return `walks to room ${into.to} — ${KNOWN_TRAPS[Number(into.to)]} ` +
                   `Pass { allowTraps: true } if this errand is the rescue.`;
  for (const s of plan) {
    if (s?.do !== 'walk' || !Array.isArray(s.candidates)) continue;
    const trap = s.candidates.find(r => KNOWN_TRAPS[Number(r)]);
    if (trap !== undefined)
      return `may walk to room ${trap} — ${KNOWN_TRAPS[Number(trap)]} ` +
             `It is one of this step's declared candidates. ` +
             `Pass { allowTraps: true } if this errand is the rescue.`;
  }
  // STANDING IN A TRAP IS NOT A REFUSAL. Measured 2026-09-10: asked for a route out of the
  // Ukgoth gutters, the keeper's own router answered the nine-hop way round without being told
  // anything at all. Refusing here does not protect the character, it strands it -- and it
  // strands it with a message addressed to an operator who is asleep. Getting out is the
  // router's job and the router can do it; see the note above TRAP_WAY_OUT for the measurement.
  return null;
}

// ------------------------------------------------------------------------ unsafe
//
// THE ESCAPE HATCH, AND WHY IT IS SHAPED LIKE RUST'S.
//
// This file exists because five hand-written scripts each got a different subset of the
// same mandatory concerns wrong. The answer to that cannot be "nobody may write anything
// else" — people who did not write these rules have to be able to drive this fleet, and
// some of them will need to do exactly the thing a guarantee here forbids. A rescue walks
// into a known trap on purpose. A test wants a character to set out at 4 health.
//
// So: not a wall, a declaration. `unsafe` does not turn the safeties off. It turns off the
// ones you NAME, leaves every other one running, and refuses to do even that without a
// reason written at the call site. That is the whole of Rust's bargain — the compiler stops
// checking, you start, and the block stays greppable so somebody can find every place the
// checking stopped.
//
//   export const script = {
//     name: 'rescue-from-ukgoth',
//     unsafe: {
//       reason: 'Rescue: going into 599 on purpose to pull a stranded character out.',
//       waives: ['trapCheck'],
//     },
//     ...
//   }
//
// FOUR PROPERTIES, EACH LOAD-BEARING:
//
//   1. NAMED, NOT BOOLEAN. `waives: ['trapCheck']` keeps the health floor. A single
//      `unsafe: true` would make "I wanted one exception" and "I turned everything off"
//      look identical in review — the failure `allowTraps` was already written to avoid.
//   2. A REASON IS MANDATORY. An unsafe block without one is refused, not warned about.
//      "I know about the trap" and "I forgot" have to look different on the page.
//   3. LOUD AT RUN TIME. Every run prints which guarantees are off and why, so the person
//      watching the log finds out before the character does.
//   4. GREPPABLE. `grep -rn "unsafe:" tools/fleetscripts/ substrate/fleetscripts/` is the
//      audit, and `unsafe` in the REPL prints it.
//
// `waives: ['*']` is the total waiver — a bare driver with a lock and nothing else. It is
// deliberately ugly to type and still demands a reason.

// EVERY GUARANTEE NAMES THE INCIDENT THAT CREATED IT, and that is a mechanism rather than a
// courtesy. The entry criterion in CLAUDE.md is already "a mistake somebody made twice" —
// writing the incident into the table is what makes that criterion checkable, and what makes
// the ABSENCE of new guarantees visible.
//
// THE LOOP THIS IS HALF OF. A class of bug recurs -> a guarantee is added that refuses it ->
// the class stops recurring. If we are hitting the same issues and this table is not growing,
// the loop is broken and that is the finding, not the bug. `node tools/m59-fleetscript.mjs
// --guarantees` prints the table with dates so the growth is countable.
//
// A guarantee with no incident is a guess. Do not add one.
// WHICH OF THESE AGENTS ARE MENAGERIE HOSTS.
//
// Read from the roster FILE rather than asked of the broker, deliberately: this runs before
// the lock and before anything walks, and "can I ask the broker" is a different question
// from "is this script well formed". A menagerie that cannot be read is reported as no
// hosts here — the authoritative refusal is still the broker's door, which cannot be
// bypassed; this one exists only to fail EARLY and legibly.
/**
 * EVERY NAME THAT IS A CHARACTER ON THIS FLEET — agent slot and character name both.
 *
 * The control guard only ever flags a string that is REALLY a character, so a step
 * mentioning "rescue" cannot trip it because somebody, somewhere, has a character called
 * Rescue. Both spellings are indexed because naming the character where the agent goes is
 * this repository's commonest identifier mistake (see m59-agent-name.mjs).
 */
export function knownCharacters(fleet = fleetName()) {
  const names = new Map();
  let roster = {};
  try { roster = JSON.parse(readFileSync(stateFileFor(fleet), 'utf8')); } catch { return names; }
  for (const [agent, entry] of Object.entries(roster ?? {})) {
    names.set(agent.toLowerCase(), agent);
    const c = entry?.credentials?.character;
    if (c) names.set(String(c).toLowerCase(), agent);
  }
  return names;
}

export function hostsAmong(agents, fleet = fleetName()) {
  let roster = {};
  try {
    roster = JSON.parse(readFileSync(menageriePathFor(stateFileFor(fleet)), 'utf8'));
  } catch { return []; }
  const names = new Map();
  for (const [agent, entry] of Object.entries(roster ?? {})) {
    names.set(agent.toLowerCase(), agent);
    const c = entry?.credentials?.character;
    if (c) names.set(String(c).toLowerCase(), agent);
  }
  const hit = new Set();
  for (const a of agents ?? []) {
    const found = names.get(String(a ?? '').toLowerCase());
    if (found) hit.add(found);
  }
  return [...hit];
}

export const UNSAFE_GUARANTEES = Object.freeze({
  runLock: {
    what: 'one driver per character, over the set the script declared in `controls`',
    since: '2026-09-02',
    incident: 'five ad-hoc scripts drove the fleet in one day; twenty-one keepers and one ' +
              'runner ended up on the same bodies all afternoon. Narrowed from the whole ' +
              'fleet to the declared characters 2026-09-10, after two learn-skill errands ' +
              'for Pepe and Statler — no character in common — serialised on a lock neither ' +
              'of them needed',
  },
  keeperLease: {
    what: 'the faculty lease that stops the keeper steering underneath you, and the cancel of ' +
          'the journey it started, before EVERY walk rather than only at claim time',
    since: '2026-09-02',
    incident: 'orders given without a lease were silently overwritten by a DUM bot ' +
              're-deciding every ~30s, while every call reported success. Widened 2026-09-10: ' +
              'a claim takes the FACULTIES and a journey is a JOB, so cancelling once at claim ' +
              'time leaves the keeper free to start walking the character back to its ' +
              '`assignedRoom` during the errand -- and every travel the errand then issues is ' +
              'refused `is busy`. Beaker spent nine minutes and three attempts on a hop that ' +
              'takes seven and a half seconds, because the errand\'s `home` equalled his ' +
              '`assignedRoom`, which is the common case -- three occurrences in one evening on ' +
              'the same pair, against 5554ms for a cancelled-then-issued travel. The reply was ' +
              'being discarded too, so each refusal was followed by polling out a 188s budget ' +
              'for a walk that had never sent a packet',
  },
  brokerHoldsFleet: {
    what: 'the broker this talks to is the one holding the fleet this names',
    since: '2026-09-09',
    incident: 'the control URL defaults to port 8901 and the fleet name comes from --fleet, ' +
              'so `M59_FLEET=shadow` with no M59_CONTROL_URL named the shadow fleet, took the ' +
              'shadow run lock, and sent every call to the PROD broker. Nothing errored: the ' +
              'agent simply did not exist there, so it read as an unreadable character',
  },
  menagerieCheck: {
    what: 'refusal to drive a MENAGERIE HOST as though it were a fleet character',
    since: '2026-09-09',
    incident: 'hosts share the broker, the server and the keeper band with the fleet, so a ' +
              'script written for "everyone" reaches them; the broker refuses each call, ' +
              'but only AFTER the lock is taken and the other characters have started ' +
              'walking. Refused here instead, before anything moves',
  },
  buyThenSell: {
    what: 'refusal to run a plan that BUYS something and then SELLS the same thing, because ' +
          'the sell step\'s keep list does not cover what the shop step fetched',
    since: '2026-09-11',
    incident: 'eighty-five sapphires were bought at Herbutte\'s counter in Barloque to keep ' +
              'four bless casters supplied, and the fleet\'s sell circuit sold them back — ' +
              'eighteen of them to the same merchant, ninety minutes later, in the same room. ' +
              'bless costs 2 mushroom + 2 sapphire and `mushroom` is not in VAULT_KEEP at all, ' +
              'so a plan that buys mushrooms and sells afterwards sheds them by default. From ' +
              'outside this is invisible: both steps report success, the purse goes up, and ' +
              'the only evidence is a caster that quietly stops casting an hour later',
  },
  trapCheck: {
    what: 'refusal to walk into — or THROUGH — a room KNOWN_TRAPS says keeps characters',
    since: '2026-09-03',
    incident: 'room 599 (Ukgoth) cannot be left by any route the bake knows; the fleet was ' +
              'fed into it repeatedly and learned about it by stranding somebody. Widened ' +
              '2026-09-09 to the ROUTE as well as the destination: `walk(39)` is an ' +
              'ordinary errand to an ordinary room, and from Jasper the router planned it ' +
              'through 599, where six trolls killed a 20-health caster. The destination ' +
              'test was never the whole test',
  },
  reachable: {
    what: 'refusal to walk to a room that NOTHING IN THE UNIFIED EXIT VIEW arrives at',
    since: '2026-09-10',
    incident: 'there are five sources of "an exit" -- the bake edgeExits/goExits, the ' +
              'inferred reverse edges, the kod triggers in m59-codeexits.json, the ' +
              'falljumps and the hoptests ledger -- and every tool that asked "what ' +
              'arrives here?" asked a DIFFERENT SUBSET. m59-exitreport.mjs printed "NOTHING ' +
              'IN THE WORLD GRAPH ARRIVES HERE" about room 48, a room the router was ' +
              'planning fifteen-hop journeys into, because the temple only inbound is a ' +
              'trigger and that tool scanned declared exits alone. The mirror of the same ' +
              'gap is what this refuses: 25 of 264 rooms have nothing arriving in the ' +
              'union, the router therefore cannot plan into any of them, and a walk to one ' +
              'burns three attempts and the whole budget before saying so. Asked of ' +
              'm59-exits.mjs, which is the ONE view all of it now agrees on',
  },
  routeCheck: {
    what: 'a per-character check, before the lock, that every body this errand names has a ' +
          'route the mover can plan to every room it names — ADVISORY by default',
    since: '2026-09-17',
    incident: 'asked for after a fleet-wide instance of the SHAPE, and deliberately not ' +
              'described as a fix for it. What happened on 2026-09-17 was that three ' +
              'characters were assigned to room 27 and every board and every keeper status ' +
              'read `assigned_room: 27` for forty minutes while none of them moved and not ' +
              'one travel to 27 was issued -- seventeen travel calls in that window, all to ' +
              '38, 39 or 544. The cause was a DUM doctrine allowlist (`station.rooms`) that ' +
              'the assignment did not share, and THIS CHECK WOULD HAVE PRINTED GREEN ON IT: ' +
              'the route 38 -> 27 exists and always did. What it does catch is the other door ' +
              'into the same room -- an errand that names a destination this particular body ' +
              'has no planned route to from where a death or an errand left it, which is the ' +
              'mirror of `reachable` (that asks whether ANYTHING arrives at a room, once and ' +
              'globally). 25 of 264 rooms have nothing arriving in the union, and a walk to ' +
              'one burns three attempts and the whole budget before saying so. It WARNS ' +
              'rather than refuses because "no route" is a fact about the bake and not about ' +
              'the world, and a check that grounded the fleet on a pessimistic router would ' +
              'be switched off in a week -- `warnings: "error"` is how an errand that cannot ' +
              'afford to be wrong opts in',
  },
  minHealth: {
    what: 'the health floor under every journey',
    since: '2026-09-03',
    incident: 'a recall written as a bare travel walked a character out of the inn it was ' +
              'healing in at 1 of 44 health, back down the road that had just killed it',
  },
  vaultBeforeSell: {
    what: 'vault before sell, so a sale cannot eat what you meant to bank',
    since: '2026-09-03',
    incident: 'sell_all offers the merchant everything, so a vault step after a sell banks ' +
              'the leftovers — and the sale reports success either way',
  },
  journeyBudget: {
    what: 'the patience floors that stop a walk being declared failed too early',
    since: '2026-09-04',
    incident: 'with the budget hard-coded at three minutes a failing walk took nine to reach ' +
              'its verdict, so no offline test ever covered the give-up path',
  },
  safeRest: {
    what: 'a rest happens in a safe spot, or it does not happen',
    since: '2026-09-09',
    incident: 'Waldorf died four times in one day, every one of them resting: three with ' +
              '`in_safe_spot: false` in a room holding six hostiles, at 5-10 health of 51. ' +
              'The survival ladder is quiet during a rest BY DESIGN — resting presupposes ' +
              'you walked somewhere unhittable first — so nothing reacted. restUntil does ' +
              'abort on damage, but on a 3s poll, and from six health one skeleton hit ' +
              'lands first. 7 of 37 fleet deaths in three days were inside a safe spot and ' +
              'the other 28 were not in one at all.',
  },
  fragileBody: {
    what: 'a MAXIMUM-health floor under every journey, which is a different question from ' +
          'the fraction that minHealth asks about',
    since: '2026-09-12',
    incident: 'minHealth is health/max, so a 20-of-20 character reads 1.0 and clears every ' +
              'check in this file while being two spider bites from death. Loial is 20 max ' +
              'health. He passed the health gate on every journey he was ever given and died ' +
              'on one, in the Forest of Farol, which is an ordinary road room — 70% spider, ' +
              'cap 12. Nothing refused, because nothing was asking about the size of the body: ' +
              'the fraction was perfect. The engagement ceiling scales with max health and so ' +
              'does the damage a road does to you, so the floor has to be absolute',
  },
  leaseRetaken: {
    what: 'a lease that lapsed is claimed again on the next beat, and the heartbeat goes to the ' +
          'keeper directly rather than waiting on a broker read',
    since: '2026-09-26',
    incident: 'the beat renewed only after an observe through the broker, and the keeper renews ' +
              'only claims it still holds. Rehearsal 28: twenty-two raiders buffing at the ghost ' +
              'door loaded the broker, the leases lapsed, and every keeper walked its body off on ' +
              'a sell circuit to Barloque while the script believed it held them — eighteen ' +
              '"could not get into room 40"',
  },
  leaseEndsAtDeath: {
    what: 'the faculty lease is handed back the moment the character dies, because movement ' +
          'is the faculty the escape needs',
    since: '2026-09-12',
    incident: 'the heartbeat re-asserted a 30s lease every 10s with no opinion about whether ' +
              'the body was still alive. Loial died holding one, arrived in the Underworld at ' +
              'full health, and stood there IDLE while the beat went on taking movement away ' +
              'from the only process that knows how to walk him to a portal. Leases fail back ' +
              'to the keeper on LAPSE, which is the right direction and the wrong clock — a ' +
              'long lease is a long paralysis, and the runner holding it was waiting for an ' +
              'errand that could never finish. Survival belongs to this repository at 1s ' +
              '(see the boundary table); a lease that outlives the body quietly takes it back',
  },
  liveStart: {
    what: 'every run starts from the world as it is: a body a PERSON is piloting is refused (or ' +
          'code-kicked, when the script declares `codeKick`, and read again after the kick), a body ' +
          'another LIVE job holds is refused (or, when a group script declares `partialStart`, left out ' +
          'by name while at least `min` bodies remain), a job whose owner is dead is taken over with its ' +
          'movement cancelled first, and the room each body stands in is read live (`look`) into ' +
          '`state.startRoom` -- never from the broker snapshot',
    since: '2026-11-01',
    incident: 'the operator was piloting Piggy (t14) and had walked him to 2143 on the island while ' +
              'the broker fleet row still said 537 on the mainland -- a pre-pilot snapshot. A ' +
              'session wrote island-move-in for a mainland start, code-kicked the operator and ran ' +
              'it: Piggy was walked from 2143 back OUT toward the Icky Cave (27). Minutes later the ' +
              'operator ran the same script on Waldorf (t4) from the TUI MANAGE tab and the same ' +
              'thing happened; neither side could see, or cancel, the job of the other in time. And ' +
              'the walk of the Piggy run kept going after its owner process died, while the next start ' +
              'reported only "took over a stale lock". 06:15-06:30Z',
  },
  confineLift: {
    what: "a walk out of the keeper's ROUTINE confinement (its farm strategy's, or its station's confine_rooms) " +
          'lifts it for the errand -- mode survive, the strategy unassigned, confine_rooms and hunt cleared -- and ' +
          'puts the exact saved orders back when the run ends, however it ends (failure, throw, Ctrl-C; a killed ' +
          "run's lift is put back by the next run on that body). A lockdown is still refused: the no-combat lock, " +
          'a posture that owns the confinement, a movement region or a banned destination. Waived, every walk out ' +
          'of a confinement is refused as before; `walk(to, { keepConfinement: true })` refuses one walk',
    since: '2026-12-28',
    incident: 'twice in one day the walk step refused "the keeper is confined to 563/583/.../113 and refuses every ' +
              'journey to 704 -- clear confine_rooms for this errand (and restore it after)": depot-deposit for ' +
              "Animal (touch-zap-fungus) and the planned-learning errand for Janice (cv-skeleton-laps, teacher in " +
              '37). The operator lifted and restored by hand for each errand, the reagent-buy supervisor did it in ' +
              'code, and four fleetscripts carried a copy each. And confine_rooms:[] alone does nothing under a ' +
              "farm strategy: the file's overlay keeps its own value, so the strategy has to be unassigned too",
  },
  livePortals: {
    what: 'a walk takes a LIVE player portal (a held Shadow Rift, substrate/portals.json via m59-portals.mjs) when it ' +
          "is shorter than walking or the only way: the keeper's World.route splices it in and Session.travel crosses it " +
          'by walking onto the portal square and reading the room back. An entry not re-confirmed within its TTL, closed, ' +
          'or failed since its last sighting is never planned; a crossing that does not land marks the entry failed and ' +
          're-plans on foot. The route preflight plans with the same registry. Waived, the preflight ignores portals ' +
          '(the keeper still uses a live one)',
    since: '2026-12-29',
    incident: 'the operator ordered a standing rift network (Tos 50 -> Ko\'catan, Ko\'catan 2009 -> East Jasper 350) to ' +
              'ship reagents for weeks, and the router knew nothing of player portals except the hard-coded Raza exit: ' +
              'every courier would have walked, or been refused, past a portal held open for it',
  },
  coordUnits: {
    what: 'coordinates carry their space (square / protocol / client) instead of being bare numbers',
    since: '2026-09-05',
    incident: 'kod PROTOCOL units fed to floorBaseAtClient, which wants CLIENT units — 16x ' +
              'and a one-square origin apart (9fb1ad3); and a declared jump that aimed at ' +
              'col*64+32, the square centre, when the point of declaring it was to land ' +
              'somewhere specific (abec3ac). See tools/m59-coords.mjs.',
  },
});

// The one-line form, for banners and messages.
export const guaranteeText = g =>
  (typeof UNSAFE_GUARANTEES[g] === 'string' ? UNSAFE_GUARANTEES[g] : UNSAFE_GUARANTEES[g]?.what)
  ?? g;

// THE LIST, OLDEST FIRST, WITH THE INCIDENT THAT BOUGHT EACH ONE. Read this when a fleet
// operation goes wrong: if the failure is a class already on the list, the guarantee has a
// hole; if it is not, the list is one entry short and that is the fix.
export function formatGuarantees() {
  const rows = Object.entries(UNSAFE_GUARANTEES)
    .map(([name, g]) => (typeof g === 'string' ? [name, { what: g }] : [name, g]))
    .sort((a, b) => String(a[1].since ?? '').localeCompare(String(b[1].since ?? '')));
  const out = [`${rows.length} guarantees, oldest first.`,
    'Each one is a mistake somebody made twice. A guarantee with no incident is a guess.', ''];
  for (const [name, g] of rows) {
    out.push(`  ${name}${g.since ? `  (since ${g.since})` : ''}`);
    out.push(`    ${g.what}`);
    if (g.incident) out.push(`    incident: ${g.incident}`);
    out.push('');
  }
  out.push('If the same class of bug keeps happening and this list is not growing,');
  out.push('the loop is broken — that is the finding, not the bug.');
  return out.join('\n');
}

// Validates and normalises a script's `unsafe` block. Throws rather than warns: a malformed
// waiver is the one case where carrying on is worse than stopping, because the author
// believes a guarantee is off when it is not, or on when it is not.
export function parseUnsafe(unsafe, { scriptName = 'script' } = {}) {
  if (unsafe == null) return { waived: new Set(), reason: null, all: false, owner: null };
  if (typeof unsafe !== 'object' || Array.isArray(unsafe))
    throw new Error(`${scriptName}: unsafe must be an object, e.g. { reason, waives: [...] }`);

  const reason = String(unsafe.reason ?? '').trim();
  if (!reason)
    throw new Error(
      `${scriptName}: unsafe needs a reason. Write why this errand has to bypass the ` +
      `guarantee — "I know about the trap" and "I forgot" are the same script otherwise.`);

  const waives = unsafe.waives;
  if (!Array.isArray(waives) || !waives.length)
    throw new Error(
      `${scriptName}: unsafe needs waives: [...] naming what to turn off. ` +
      `Known: ${Object.keys(UNSAFE_GUARANTEES).join(', ')}, or '*' for all of them.`);

  const all = waives.includes('*');
  const named = waives.filter(w => w !== '*');
  const unknown = named.filter(w => !(w in UNSAFE_GUARANTEES));
  if (unknown.length)
    throw new Error(
      `${scriptName}: unsafe waives unknown guarantee(s): ${unknown.join(', ')}. ` +
      `Known: ${Object.keys(UNSAFE_GUARANTEES).join(', ')}.`);

  const waived = new Set(all ? Object.keys(UNSAFE_GUARANTEES) : named);
  return { waived, reason, all, owner: unsafe.owner ?? null };
}

// ---------------------------------------------------------------- the step vocabulary

// `to` is a room number, or a function of the run state for a destination the SERVER chooses
// — see DYNAMIC_FIELDS above the step runner. A function `to` MUST be paired with
// `{ candidates: [rooms] }` naming every room it could return; `trapCheck` refuses the plan
// otherwise, because a destination nobody can read is a destination nobody can check.
export const walk = (to, opts = {}) => ({ do: 'walk', to, ...opts });
export const bank = (action, amount, opts = {}) => ({ do: 'bank', action, amount, ...opts });
export const shop = (seller, lines, opts = {}) => ({ do: 'shop', seller, lines, ...opts });
// SELL BEFORE YOU BUY. A character leaving a farm room is carrying the loot it earned
// there, the town it is walking to is where that loot is worth money, and the money is
// what pays for the reagents — so the sale is free: no extra journey, no extra room.
// `keep` holds back what the errand still needs (its reagents above all, which several
// merchants will happily buy back off you).
// WHAT MUST SURVIVE A SELL_ALL, whatever else goes.
//
// `sell_all` offers the merchant everything it will take, so anything worth keeping has to be
// named before the counter, not after. This is the floor under every sell step: the reagents
// the errand exists to fetch, the food that gets a character home, and the loot that is worth
// more in a vault than in a purse. A script may add to it and may not silently drop it.
//
// Read off the Castle Victoria loot survey: wands and scrolls have their spoil timer disabled
// (piGoBadTime = -1), so they keep for ever; the ring of invisibility only spends charges
// while worn; gems stack and cost one shilling a point to vault. The temporary attributes —
// shrouded, enchanted, glowing, holy/unholy/fiery/icy/shock/acid — are deliberately NOT here:
// they expire on a 1-24h timer that keeps running in the vault, so they are worth selling.
//
// FIVE OF THE SEVENTEEN ENTRIES HERE USED TO DO NOTHING, and the comment above was why
// nobody noticed: it argues correctly that the wand and scroll FAMILIES keep for ever, and
// the list then named them 'wand' and 'scroll'. But `itemNameMatches` is exact canonical
// identity -- deliberately, so that a configured "mushroom" protects the item named
// mushroom rather than all five of this world's mushrooms -- so 'wand' protected the single
// UNIDENTIFIED item literally called "wand" and sold the other twenty, including the four
// wands of striking the guild plan is trying to collect. 'scroll' sold sixteen of
// seventeen. And 'inky', 'dragon scale' and 'angel feather' matched nothing at all: the
// items are "Inky-cap mushroom", "blue dragon scale" and "dark angel feather".
//
// So the two halves are now written differently, because they are different KINDS of claim:
//
//   JUDGEMENT -- typed, one name per line, each the canonical spelling. Whether a thing is
//   worth more in a vault than in a purse is not a fact the class tree carries.
//
//   FAMILY -- derived, never typed. Same discipline as FOOD_KEEP above and for the same
//   reason: a hand-written list of wands would be wrong within a patch, and this one was
//   wrong from the day it was written.
// VAULT_KEEP IS FLEET_KEEP, AND THE LIST MOVED RATHER THAN BEING COPIED.
//
// It used to be defined here, which meant only a fleetscript `sell` step could consult it — a
// keeper selling on its own accord never saw it. It now lives in m59-items.mjs beside the item
// knowledge it is built from, where `sellAll` can default to it as well. The old name stays
// because it is what every existing caller and test says, and because "what we vault" and "what
// we refuse to sell" really are the same list here.
export { FLEET_KEEP as VAULT_KEEP } from './m59-items.mjs';

// `{ noVault: true }` acknowledges that this trip cannot or will not vault, and is
// REQUIRED when no vault() precedes the sell — see the plan check in fleetScript.
export const sell = (merchant, opts = {}) => ({ do: 'sell', merchant, ...opts });

// PUT THE KEEPERS SOMEWHERE THEY CANNOT BE SOLD OR DROPPED ON DEATH. Vaults are in Barloque
// and Ko'catan only, so a trip that does not pass one CANNOT vault — which is exactly why the
// keep list above is the real protection and this step is the bonus. Everything a character
// dies holding is on the floor where it fell; a vault is the only thing that is not.
export const vault = (vaultman, items = FLEET_KEEP, opts = {}) =>
  ({ do: 'vault', vaultman, items, ...opts });
// LEAVE THE NEWBIE ZONE, ONCE, AND READ BACK THAT IT HAPPENED.
//
// One-way and not routable: Raza's only exit is a portal in the Grand Museum that takes two
// touches, so `walk`/`travel` cannot express it and answers `started: true, hops: 0` for a
// character that then goes nowhere. Idempotent — a character already outside is skipped, so
// this is safe to put at the head of any errand that might be given a brand-new character.
export const leaveRaza = (opts = {}) => ({ do: 'leave_raza', ...opts });

// HAND GOODS FROM ONE OF OURS TO ANOTHER, AND THE FOUR WAYS THAT GOES WRONG SILENTLY.
//
// There was no step for this, so every caller reached for `act('supply', …)` or a hand-rolled
// call inside a `verify` — and in one session I wrote it four times and got it wrong four
// different ways, each of which moved nothing and reported success:
//
//   1. THE ARGUMENT NAMES. The tool takes {from, to, what}. `{agent, to, items}` answers
//      "error: no agent named — every fleet tool takes an `agent`", which reads like a bug in
//      the harness rather than in the call. Twice.
//   2. A BARE NAME MOVES THE DEFAULT AMOUNT, WHICH IS TWO. `what: 'orc tooth'` against a stack
//      of forty answered `asked: 2, received: 2` — a true success and a useless one.
//   3. A PARTIAL STACK NEEDS AN ID, AND `act` CANNOT CARRY ONE. Object ids are renumbered on
//      every save and recycle within hours, and `act` freezes its arguments when the step list
//      is COMPILED — so an id resolved there names something else, or nothing, by the time it
//      runs. This resolves inside the step, immediately before the call.
//   4. ONE BIG OFFER FAILS WHERE THREE SMALL ONES DO NOT. 172 slices of pork answered "the
//      offer never reached them"; the same pork in bites of 60 went through three times out of
//      three. So `bite` is a ceiling per offer, not a suggestion.
//
// AND THE RECEIVER'S OWN COUNT IS THE ONLY ANSWER. `trade` lies in both directions and even
// `supply` can complete a handshake having moved nothing; the broker tool already re-reads the
// receiver, and this reports that verdict rather than the fact that a call returned.
//
// `what` is a NAME here, matched across the whole family — `mushroom` covers red, blue, purple,
// edible and Inky-cap, which are five separate stacks and all valid reagents. A regex that
// anchored it (`/^mushroom$/`) read ONE against a pack holding sixty-four.
//
// AND A FAMILY IS THE WRONG ANSWER WHEN THE CALLER MEANT ONE THING. `what: 'wand'` covers
// "wand of healing" too, and 2026-10-13 01:19Z two of three "lightning wand" hand-overs in
// Castle Victoria delivered a healing wand instead: the giver's healing wand came first in the
// pack, and the receiver's count, read through the same family, rose and called it a success.
// So a caller can say exactly what it means, two ways that combine:
//
//   supply('t9', 't4', 'lightning wand')                     the identity name (see below)
//   supply('t9', 't4', 'wand', { exact: true })              the whole name: not "wand of healing"
//   supply('t9', 't4', 'wand', { icon_rsc: 30513 })          one kod class, whatever it is called
//
// An unidentified item reads only "wand" on the wire, but the broker's inventory rows carry
// `identified_as` (m59-item-signature.mjs: the icon resource id names the class), and that name
// is matched as well as the wire name — so 'lightning wand' takes only lightning wands, family
// or exact. `icon_rsc` is the sharpest key and needs no naming file at all.
export const supply = (from, to, what, opts = {}) =>
  ({ do: 'supply', from, to, what, ...opts });

/** The `supply` step's item test, pure: (row) => boolean over a broker inventory row. */
export function supplyMatcher(what, { exact = false, icon_rsc = null } = {}) {
  const norm = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const needle = norm(what);
  const icon = icon_rsc == null || icon_rsc === '' ? null : Number(icon_rsc);
  const nameHit = exact
    ? (n) => n === needle || n === `${needle}s` || `${n}s` === needle
    : (n) => n.includes(needle);
  return (row) => {
    if (icon != null && Number(row?.icon_rsc) !== icon) return false;
    if (!needle) return icon != null;
    return [row?.name, row?.identified_as].some(n => n != null && nameHit(norm(n)));
  };
}

export const act = (tool, args, opts = {}) => ({ do: 'act', tool, args, ...opts });

// RIDE THE FLEET'S CHALICE TO THE GUILD HALL, ON DEMAND (operator, 2026-10-03: "Build the direct
// ride the chalice now for couriers bit and enable that"). The keeper walks to the chalice station
// if it is within `maxHops`, is handed the cup by whoever is on duty, drinks, and is Rescued into
// the hall; m59-chalice-ride.mjs has the sequence and every refusal. It replaces `walk(714)` as an
// errand's way INTO the hall:
//
//   { ...rideChalice({ why: 'the guild hall chests' }), optional: true },
//   walk(714, { why: 'the guild hall chests (on foot, if the ride was refused)' }),
//
// Optional, because a refusal is ordinary (a PvP lockout, nobody on duty, the cup elsewhere) and
// the walk after it is then the fallback — and costs nothing when the ride landed, because a walk
// to the room the body is already in arrives at once.
//
// SUCCESS IS READ BACK FROM THE WORLD: the step passes only when `status` puts the rider in
// `expect` (714), whatever the keeper's reply said. A rider already standing there passes at once.
export const rideChalice = (opts = {}) => ({ do: 'ride_chalice', ...opts });

// KILL SOMETHING, THROUGH THE KEEPER, AND JUDGE IT BY THE CORPSE.
//
// `act('fight', …)` does not work and cannot: it calls the BROKER's fight tool, and on a
// keeper-backed character — which is every character on every fleet now — that tool holds a
// snapshot rather than a socket. Measured 2026-09-16 in room 27 with eight orcs present: four
// minutes, the body never moved, combat never went active, and the call eventually failed.
// The pad that used it completed two laps, killed one thing fleet-wide, and sold nothing.
//
// The socket is in the keeper, so the order goes there. `fight` closes by a planned path and
// then swings, and reports `closed` and `engaged` separately so "could not get there" and
// "got there and missed" stay distinguishable.
export const fight = (target, opts = {}) => ({ do: 'fight', target, ...opts });

// STAND SOMEWHERE AND EARN. The farming primitive, and the one that stops a script trying to
// farm with a step list.
//
// A SEQUENCE CANNOT FARM. Walking, selling and handing over are sequences — they happen once
// and they are done. Farming is a standing POSTURE plus a goal predicate: hunt this, here,
// until the pack holds enough. Driving it from the script means re-implementing combat one
// level too high, and 2026-09-17 measured what that costs — a thirty-minute run over room 27
// with eighteen fights "engaged", ZERO kills and fifteen 0sh sales. The same characters in
// the same room, given the posture and let go, killed three things in sixty seconds.
//
// So this sets the posture, HANDS THE BODY BACK, watches the pack, and takes it again when
// the goal is met or the budget runs out. The keeper does the fighting, because the keeper is
// the thing with the socket and the one-second clock, and it has always known how.
export const harvest = (opts = {}) => ({ do: 'harvest', ...opts });

// STAND A CHARACTER AT A POST AND HAND THE BODY BACK — the standing-still twin of `harvest`,
// and it exists for the same reason: the keeper is the thing with the socket and the
// one-second clock, and the behaviour being asked for is already inside it.
//
// `Autopilot.maintainRoomEnchantPost` takes a safe spot ("stationary room caster needs
// shelter"), keeps a room enchantment standing off its own clock, rests for mana between
// throws and accepts reagents a fleetmate walks over and offers. What it will NOT do is run
// while anything else is steering: `isRoomEnchantPost` requires `!facultyHeld('work') &&
// !facultyHeld('movement')`, so a script that set the posture and kept the lease would leave
// a character standing in the right room casting nothing, with every call in the transcript
// reporting success. THE `free` AT THE END IS THE STEP, not the tidy-up after it.
//
// WHY A CASTER IS NOT A FARMER, in one line: `harvest` needs `mode: 'farm'` because the hunt
// list is read in farm mode and nowhere else; a post needs `mode: 'idle'` for the mirror
// reason, and `isRoomEnchantPost` tests it by name.
export const post = (room, opts = {}) => ({ do: 'post', room, ...opts });

/** Cast a spell and prove it landed from the world, never from the reply. */
export const cast = (spell, opts = {}) => ({ do: 'cast', spell, ...opts });
// `label` is the step's short, STABLE name for timing (see recordStepTime); `why` is the prose a
// failure prints, and prose gets reworded — a timing history keyed on it would break its own trend.
export const verify = (fn, why, label) => ({ do: 'verify', fn, why, ...(label ? { label } : {}) });

// A STAGE THAT RUNS ONLY WHEN IT IS DUE, WHATEVER ITS STEPS ARE. `onlyWhen(pred, steps)` stamps a `when`
// predicate of the run state on every step; a step whose `when` answers false at run time is SKIPPED as
// done ({ok: true}), before any of its dynamic fields are resolved and before anything is sent. It exists for
// composition (max-mysticism.mjs, 2026-12-26): another script's steps -- faction-shield's join and shield
// quest, max-faction-shield's farm -- are spliced into one run, and whether each stage is due is only known
// once the run has read the world. Wrapping each kind of step by hand (a walk to where the body stands, a
// gate on nothing, a say of '', a harvest whose goal is already met) needed a different no-op per kind, and
// a kind with no no-op could not be composed at all. `always` steps keep their predicate: an always step of
// a stage that never ran has nothing to clean up. A predicate that throws counts as false (not due).
export function stepWhen(step, state) {
  if (typeof step?.when !== 'function') return true;
  try { return !!step.when(state); } catch { return false; }
}
export const onlyWhen = (pred, steps = []) =>
  steps.map(s => ({ ...s, when: typeof s.when === 'function' ? (st => !!pred(st) && !!s.when(st)) : pred }));

/**
 * EVERY STEP IS TIMED. With M59_STEP_TIMES naming a file, each step appends one JSON line:
 * {script, agent, at, do, label, why, to, t0, ms, ok, dead, outcome}. The raid runner points it at
 * the run directory and reduces it to p50/p90 per block against the git SHA that ran it — the
 * only way to tell whether a change made the fleet faster or merely different.
 */
/**
 * WHAT EACH AGENT IS DOING RIGHT NOW: agent -> {script, at, do, label, why, to, t0}. Set when a step
 * starts, cleared when it ends. A run's own sampler (m59-ghostraid track.jsonl) reads it to record
 * each character's current ORDERS beside its position — the "what was it told to do at this moment"
 * half of a replay.
 */
export const CURRENT_STEP = new Map();

export function recordStepTime(ctx, row) {
  const file = process.env.M59_STEP_TIMES;
  if (!file) return;
  try { appendFileSync(file, JSON.stringify({ script: ctx.name ?? null, ...row }) + String.fromCharCode(10)); } catch {}
}

/**
 * SAY SOMETHING, AND — WHEN IT IS AIMED AT AN NPC — STAND CLOSE ENOUGH TO BE HEARD FIRST.
 *
 *   say('rent', { to: 'Frular' })          walk into earshot, speak, return what came back
 *   say('hello')                            plain speech, no addressee, no range requirement
 *   say('rent', { to: 'Frular', approach: false })   refuse rather than move
 *
 * SPEECH TO A MONSTER IS RANGE-LIMITED AND THE LIMIT IS SILENT. `SayRangeCheck`
 * (holder.kod:604) drops a user's speech to a monster that is not `IsFullTalk` when the
 * SQUARED distance exceeds SAY_RADIUS 50 (blakston.khd:1299) — about seven squares. Nothing
 * is sent back when it is dropped, so from a script's side an unheard question and an NPC
 * with no answer are the same event.
 *
 * That cost this repository a month of a wrong fact. The guild rent balance was recorded as
 * unreadable — `credit_after` null on all eleven tithes since 2026-08-12, a guildmaster
 * asking twice and hearing only his own echo — and the cause was that he was standing across
 * the hall. Measured 2026-09-11: squared 148 against a limit of 50.
 *
 * So a `say` with a `to` is a MOVEMENT step as much as a speech one, and it fails loudly when
 * it cannot get into earshot rather than returning an empty reply the script would read as an
 * answer. Mark it `optional: true` if silence is genuinely acceptable.
 */
export const say = (text, opts = {}) => ({ do: 'say', text, ...opts });

/**
 * WALK TO A SQUARE INSIDE THE ROOM YOU ARE ALREADY IN, and judge it on the world rather
 * than on the reply.
 *
 * WRITTEN BY SESSION m59-harness-99, along with the cancel-before-reissue below and every
 * walkTo assertion in m59-fleetscript-test.mjs. It was uncommitted in a shared working tree
 * when session m59-harness-31 swept the tree and committed it in fffa0c3 under its own name
 * and in the first person. Recording it here rather than rewriting the history, because main
 * is shared across thirty-odd worktrees and a force-push to fix a credit line is a worse
 * trade than a comment that says who to ask.
 *
 * `walkTo(53, 23)` — positional `(col, row)`, matching every other movement helper here and
 * the `walk_to` tool's own named fields. See docs/m59-coordinates.md.
 *
 * Options:
 *   within       squares of slack. 0 means the exact square. The mana-node meld box is 2 on
 *                each axis, so `within: 2` is the honest tolerance for a stone.
 *   room         the room this walk happens in. Defaults to wherever the body is standing.
 *   leaveRoom    the destination is a TRIGGER: arriving on it is the failure and being moved
 *                out of the room is the success. Room 587 r16c4 is one — h7.kod teleports
 *                the body into the Icky Cave from under the walk.
 *   deadlineMs   how long the whole thing may take. Default four minutes.
 *   stallMs      how long without moving before ONE re-issue. Default 45s.
 *
 * Use this rather than `act('walk_to', ...)`: the broker caps its own RPC to the keeper at
 * 60 seconds and the keeper goes on walking, so `act` turns any walk longer than a minute
 * into a step failure and hands the body back mid-errand. See the `walk_to` case in
 * `runStep` for the incident.
 */
export const walkTo = (col, row, opts = {}) => ({ do: 'walk_to', col, row, ...opts });

/**
 * CRAWL TO A SQUARE ONE HOP AT A TIME, WAITING OUT WHATEVER IS STANDING IN THE WAY.
 *
 * `crawlTo(46, 13, { within: 2, healBelow: 0.5 })` — positional `(col, row)`.
 *
 * WHY NOT `walkTo`. `walk_to` PLANS, on the coarse grid, which in some rooms believes in
 * ground the mover refuses. Asked for the square NEXT DOOR in room 39 it routed a one-square
 * step as a forty-square loop back across the room: one step east from r13c40 put the body at
 * r4c27, with `connection_revision` unchanged — nothing logged it off, that was the planner.
 * `short_hop` moves the body and does not plan, so every step here is one of those.
 *
 * AND A MONSTER IN THE WAY IS NOT THE GROUND REFUSING. Collision is height-agnostic, so a
 * body blocks a step exactly like a wall — and it is the operator's own diagnosis of the
 * commonest inconsistency here. The keeper's `/movecheck` tells them apart:
 *
 *   object_blocked   WAIT. The orc moves. Re-ask, up to `bodyRetries`.
 *   geometry_blocked THIS ROW DOES NOT CROSS. Sidestep; never re-ask.
 *
 * Options: `within`, `room`, `healBelow`/`healTo`, `bodyWaitMs`, `bodyRetries`, `deadlineMs`,
 * `maxSteps`.
 */
export const crawlTo = (col, row, opts = {}) => ({ do: 'crawl_to', col, row, ...opts });

// ---------------------------------------------------------------- ONE AT A TIME, BY NAME
//
// A PLACE CAN BE THE SCARCE RESOURCE, AND NOTHING ELSE IN THIS FILE COULD SAY SO.
//
// `parallel` is all-or-nothing: every character at once, or one character at a time for the
// whole errand. Both are wrong for the shape that keeps coming up — a fleet-wide errand whose
// legs are independent except for ONE ROOM that only fits one body at a time.
//
// The disciple quests are the clean case and the one that forced this. A temple is entered by
// a kod trigger, so every character arrives on the SAME square, and the priestess has to be
// approached to within three squares of her. Six characters sent at once on 2026-09-18 all
// landed on r10c21 in room 48 and jammed: five of six runs failed, none of them on the quest.
// `parallel: false` would have fixed it and would also have serialized the two cross-country
// legs and the monster fight, turning a six-minute errand into forty.
//
// So the gate is named and held for a SPAN OF STEPS rather than for the run. Everything
// outside the span still runs at full width.
//
//   gate('temple-48', { timeoutMs: 15 * 60_000 })   // wait my turn
//   ... the steps that need the room to themselves ...
//   ungate('temple-48')                             // let the next one in
//
// THREE THINGS THAT MAKE IT SAFE TO USE:
//
//   * A HOLDER THAT DIES DOES NOT KEEP THE GATE. The agent's `finally` releases every gate it
//     still holds, on success, failure, throw or Ctrl-C — the same place and for the same
//     reason the keeper lease is handed back there.
//   * WAITING IS BOUNDED. `timeoutMs` is not optional in spirit: a gate with no deadline turns
//     one stuck character into a stuck fleet. On expiry the step FAILS rather than proceeding
//     silently, and a caller that would rather crowd than wait marks it `optional`.
//   * IT IS IN-PROCESS ONLY, and says so. Two runners in two terminals do not see each other's
//     gates. That is the same boundary as `m59-runlock.mjs` and has the same answer — the run
//     lock is what stops two runners from existing, and this is what orders the one that does.
const GATES = new Map();

const gateState = (key) => {
  let g = GATES.get(key);
  if (!g) { g = { holder: null, since: 0, queue: [] }; GATES.set(key, g); }
  return g;
};

/** Take the named gate, or wait for it. Resolves `{ ok, waitedMs, queued }`. */
export function gateAcquire(key, agent, timeoutMs = 600_000) {
  const g = gateState(key);
  if (!g.holder) {
    g.holder = agent; g.since = Date.now();
    return Promise.resolve({ ok: true, waitedMs: 0, queued: 0 });
  }
  const started = Date.now();
  const queued = g.queue.length + 1;
  const ahead = g.holder;
  return new Promise(resolve => {
    const entry = { agent, timer: null, take: null };
    entry.take = () => {
      clearTimeout(entry.timer);
      g.holder = agent; g.since = Date.now();
      resolve({ ok: true, waitedMs: Date.now() - started, queued });
    };
    entry.timer = setTimeout(() => {
      const i = g.queue.indexOf(entry);
      if (i >= 0) g.queue.splice(i, 1);
      resolve({ ok: false, waitedMs: Date.now() - started, queued, holder: g.holder,
                why: `waited ${Math.round((Date.now() - started) / 1000)}s for the "${key}" ` +
                     `gate and never got it — ${g.holder ?? 'somebody'} has held it since ` +
                     `${new Date(g.since).toISOString()}. That is a stuck holder, not a ` +
                     `queue: look at what ${g.holder ?? ahead} is doing.` });
    }, timeoutMs);
    // DELIBERATELY NOT `unref`. An unreferenced timer lets node exit while an agent is still
    // waiting its turn, and the whole run then ends with "unsettled top-level await" and no
    // result for the characters that were queueing. The wait is bounded by `timeoutMs`, so
    // keeping the loop alive for it is exactly as long as the errand meant to wait.
    g.queue.push(entry);
  });
}

/** Hand the named gate to whoever is next. Safe to call when we never held it. */
export function gateRelease(key, agent) {
  const g = GATES.get(key);
  if (!g || (agent != null && g.holder !== agent)) return false;
  g.holder = null;
  const next = g.queue.shift();
  if (next) next.take();
  return true;
}

/** Everything a test or a status line wants: who holds what, and who is waiting. */
export const gateStatus = () => [...GATES.entries()].map(([key, g]) =>
  ({ key, holder: g.holder, since: g.since || null, waiting: g.queue.map(e => e.agent) }));

/** For tests only — a module-level registry outlives a case otherwise. */
export const gateReset = () => GATES.clear();

/** Wait for the named gate. `key` may be a function of the run-time state. */
export const gate = (key, opts = {}) => ({ do: 'gate', key, ...opts });
/** Hand it on. Always pair it with `always: true` or a `finally` will do it for you. */
export const ungate = (key, opts = {}) => ({ do: 'gate', key, release: true, ...opts });

/** Chebyshev — the metric the server's own range tests use, per axis. */
const chebyshev = (a, b) => Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));

/**
 * THE WHOLE DECISION, AS A PURE FUNCTION, so it can be tested without a keeper.
 * Returns `{ move, verdict, bodies, ground }` — verdict 'step' | 'body' | 'around' |
 * 'sidestep' | 'boxed'.
 *
 * `waited` is how many times this crawl has already stood still for this body, and
 * `bodyPatience` is how many of those are worth spending before going AROUND instead. See the
 * note on the 'around' branch: the two-character deadlock has no other exit.
 */
export function crawlChoice({ neighbours = [], at, goal, avoid = [],
                              waited = 0, bodyPatience = 2 } = {}) {
  const here = chebyshev(at, goal);
  const closer = n => chebyshev(n, goal) < here;
  const shunned = n => avoid.some(a => a.row === n.row && a.col === n.col);
  const open = neighbours.filter(n => n.blocked === false);
  const blocked = neighbours.filter(n => n.blocked === true);

  // A REASON WE DO NOT RECOGNISE IS NOT A BODY. Waiting for a wall to walk away burns the
  // budget and reports nothing, so anything not explicitly an object is treated as ground.
  const isBody = n => /object/i.test(String(n.reason ?? ''));
  const bodies = blocked.filter(n => isBody(n) && closer(n));
  const ground = blocked.filter(n => !isBody(n) && closer(n));

  const improving = open.filter(closer).sort((a, b) => chebyshev(a, goal) - chebyshev(b, goal));
  if (improving.length) return { move: improving[0], verdict: 'step', bodies, ground };
  if (bodies.length) {
    // WAITING OUT A BODY ASSUMES THE BODY IS GOING SOMEWHERE, AND TWO OF OUR OWN CHARACTERS
    // ARE NOT.
    //
    // The wait exists for the orc: a wanderer crosses the square and the refusal fixes
    // itself, so walking around it would be wasted hops. That reasoning inverts exactly when
    // the blocker is another fleet character crawling the other way — each is the other's
    // `bodies`, each has `improving` empty, and both sit out the full retry budget looking
    // directly at each other. It is a deadlock rather than a delay, and no amount of patience
    // resolves it.
    //
    // Measured on the shadow fleet 2026-09-18, six characters into the Temple of Shal'ille:
    // every one of them landed on r10c21 — room 48 is entered by a kod trigger, so there is
    // one landing square and they all arrive on it — and then `a body blocks W, N` for
    // shadow07 and `a body blocks W, N, S` for shadow08, eight waits each, 50 seconds each,
    // both giving up 11 squares from the priestess. Five of six runs failed there, and the
    // quest itself was never the problem.
    //
    // So: spend `bodyPatience` waits on the hypothesis that it will move, then treat it as
    // furniture and go around. `avoid` already stops the sidestep from walking straight back,
    // and `maxSteps` still bounds the whole crawl, so the worst case is a longer route rather
    // than a loop.
    const around = open.filter(n => !shunned(n))
                       .sort((a, b) => chebyshev(a, goal) - chebyshev(b, goal));
    if (waited >= bodyPatience && around.length)
      return { move: around[0], verdict: 'around', bodies, ground };
    return { move: null, verdict: 'body', bodies, ground };
  }

  const sideways = open.filter(n => !shunned(n));
  if (sideways.length) return { move: sideways[0], verdict: 'sidestep', bodies, ground };

  // NOTHING OPEN AT ALL — AND STILL NOT BOXED IF ONE OF THE WALLS BREATHES. Measured on prod
  // 2026-09-10 at r10c27: E/W/N geometry_blocked, S object_blocked. South was an ORC. The
  // verdict looked for bodies only among directions that IMPROVE, so the one direction that
  // was not stone counted as boxed in.
  const anyBody = blocked.filter(isBody);
  if (anyBody.length)
    return { move: null, verdict: 'body', bodies: anyBody, ground, onlyWayOut: true };
  return { move: null, verdict: 'boxed', bodies, ground };
}

/**
 * Buy one skill or spell from the teacher who sells it, and prove the character holds it.
 *
 * THE VERB `shop` CANNOT BE. See the ability-table section above: `shop` is judged on the
 * pack and an ability enters nothing, so the purchase reads as a failure and every later
 * step is skipped. This is the same errand judged on the only evidence that exists — the
 * character's own skill and spell lists, asked for over the wire.
 *
 * THREE OUTCOMES, KEPT APART, because collapsing them is how money gets spent twice:
 *
 *   not offered  the shelf does not carry it. A teacher lists an ability only when
 *                PlayerCanLearn says SUCCESS and the character does not already hold it
 *                (monster.kod:4855-4862), so "not offered" means ALREADY HELD or NOT YET
 *                EARNED. Neither is an error and neither is worth retrying.
 *   learned      it appeared in the list afterwards. The purchase worked.
 *   charged_but_not_delivered  the purse moved and the ability did not. Measured on
 *                2026-09-07: a character standing with Rook, punch listed at 500, charged
 *                exactly 500, no skill, confirmed over 100 seconds of polling. That defect
 *                is unresolved and is not a scripting bug — which is exactly why this must
 *                be its own outcome and must never be retried in a loop. Each attempt costs
 *                the price again.
 *
 * The row id is DISCOVERED, never passed in: a shop row id is not stable and not derivable
 * from the name, so a hard-coded one buys whatever is in that slot today.
 */
/**
 * Sit down and recover — but only somewhere nothing can hit you.
 *
 * RESTING IS NOT AN ACTION, IT IS A BET THAT YOU CANNOT BE HIT. The survival ladder goes
 * quiet during a rest on purpose: you are meant to have walked somewhere unhittable first,
 * so there is nothing to react to. That is the whole contract, and when it is false the
 * quiet is not caution, it is a character sitting still while something kills it.
 *
 * WHAT IT COST. Waldorf died four times on 2026-09-08, every one of them `strategy:
 * fieldrest`. Three read `in_safe_spot: false` — he sat down in the open. His health trails
 * are `5 -> 6 -> 6 -> 1` of 51, `10 -> 2 -> 3 -> 4` of 51, `10 -> 7 -> 4 -> 5` of 52, with
 * six hostiles in the room each time, and his own fought_back rows show battered skeletons
 * hitting for 12, 13 and 16. From six health one hit is fatal.
 *
 * `restUntil` DOES abort on damage — that was checked, and `abortOnDamage` defaults to true
 * at all ten call sites. But it polls on `sleep(3000)` plus a stats read, so it can only
 * abort 3-5 seconds after the first blow lands. That window is survivable at full health
 * and fatal at a fifth of it. The abort is the second line of defence; standing somewhere
 * nothing reaches is the first, and nothing was enforcing it.
 *
 * So this verb walks to a spot BEFORE it rests, and refuses rather than resting in the open.
 * Preference order is the one `safe_spots` itself argues for: a PROVEN square that holds
 * outranks the geometry's best guess, and a square the book has discredited is never taken.
 *
 * `unsafe: { reason }` is the escape hatch, shaped like the script-level waiver and
 * deliberately as tedious to type: a rescue that must sit down in the open can say so, and
 * the reason is mandatory so "I meant it" and "I forgot" cannot look the same afterwards.
 */
export const rest = (opts = {}) => ({ do: 'rest', ...opts });

// ───────────────────────────────────────────────── SETTING A SCENARIO UP INSTEAD OF PLAYING IT
//
// THE FOUR STEPS BELOW EXIST FOR SPIKE SCRIPTS, and they were written the day the first one
// could not run without them. A spike asks a question about the world — "does this kind of
// square actually protect a body" — and the honest form of that question needs several
// characters in a known place, in a known state, at the same moment. Walked there, none of that
// holds: on 2026-09-20 six characters sent to three monster rooms took over seven minutes,
// arrived at different times, one arrived at 2 of 54 health and another never reached a square
// the keeper would call a safe spot at all. The measurement was of the roads, not of the walls.
//
// m59-dm.mjs already said why, in its own header: "setting a test scenario up by PLAYING it
// does not scale ... the same placement over this socket is one packet and about a millisecond,
// and it cannot fail halfway because there is no halfway." These wrap that for a step list.
//
// ═══ THESE ARE LAB POWERS AND THEY REFUSE TO TOUCH PRODUCTION ═══
//
// The DM socket has no authentication — the server's only protection is an IP mask — and it can
// move a body, rewrite its health and set its stats. That is exactly right for a scenario on a
// local test server and it is never right for the fleet people are actually playing. So every
// step here refuses unless the fleet is one the operator has named as a lab in
// `M59_LAB_FLEETS` (default: shadow). The refusal is a thrown error rather than a warning: a
// guard that can be skipped by not reading the log is not a guard.
//
// It is deliberately NOT keyed on the server being loopback. m59-dm.mjs already enforces that
// and it is a different question: "is this machine allowed to DM that server" versus "is this
// FLEET one we are willing to rewrite". Prod runs against a remote server today and could run
// against a local one tomorrow, and on the day it does, a loopback check would silently start
// permitting this.
const LAB_FLEETS = () => new Set(String(process.env.M59_LAB_FLEETS ?? 'shadow')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

export function assertLabFleet(what, fleet = fleetName()) {
  const name = String(fleet ?? '').toLowerCase();
  if (!LAB_FLEETS().has(name))
    throw new Error(
      `${what} is a LAB power and fleet "${fleet}" is not a lab. It moves bodies and rewrites ` +
      `health over an unauthenticated socket, which is a scenario setup on a test server and ` +
      `vandalism on a live one. Name the lab fleets in M59_LAB_FLEETS if this is wrong.`);
}

// PUT A BODY ON AN EXACT SQUARE. `at` is {row, col} in KOD/RoomGeometry order, which is the
// order m59-dm.mjs's CLI contract states and the opposite of the {col,row} a look() prints —
// the two orders are the single most reliable way to get a placement silently wrong, so this
// takes the named fields and never a pair.
export const place = (room, at = {}, opts = {}) =>
  ({ do: 'place', room, row: at.row, col: at.col, ...opts });

// BACK TO FULL, AND WITHOUT THE AILMENTS. A spike that starts one arm at 2 of 54 health has
// measured the survival ladder rather than the thing it came to measure. Poison is cleared for
// the same reason it is an EXCLUDED verdict rather than a failure in spike-safe-walls: a tick
// gets through any geometry ever built, so it is noise in every experiment about walls.
export const healUp = (opts = {}) => ({ do: 'heal', ...opts });

// WRITE DOWN WHERE EVERYONE WAS, AND PUT THEM BACK AFTERWARDS.
//
// A spike is run repeatedly and must not cost a fleet its afternoon: `snapshot` records each
// controlled character's room, square and health under a label, and `restore` puts them back.
// It is deliberately a SHALLOW save — position and health, not inventory or abilities — because
// those are what a scenario moves and restoring more than you moved is its own way to lose
// work. The file lands in substrate/spikes/, which is gitignored like the rest of substrate.
export const snapshot = (label, opts = {}) => ({ do: 'snapshot', label, ...opts });
export const restore = (label, opts = {}) => ({ do: 'restore', label, ...opts });


/**
 * FOUND A GUILD. Five thousand shillings, from the PURSE, standing next to Frular.
 *
 * `foundGuild('The Second Swines')` — titles default to the harness's ten.
 *
 * A guild cannot be renamed. `disband` and pay again is the only correction, so the name and
 * all ten rank titles are validated before anything is sent (validateGuild in m59-guild.mjs)
 * — and TEN is not a typo: five ranks times two genders, flat, in the order user.kod:1697
 * reads them. The wrong ORDER does not error; it gives every woman in the guild a man's
 * title for the life of the guild.
 */
/**
 * MAKE SURE THE CHARACTER IS ACTUALLY CARRYING `amount`, AND THAT IT GETS TO KEEP IT.
 *
 * `carryAtLeast(5000)` — withdraws the shortfall at a teller, then reads the purse back.
 *
 * The second half is the part that is not obvious. A keeper banks anything above its own
 * `bank_above` and leaves `walking_money`, and THAT POLICY IS NOT SUSPENDED BY A COMMANDER
 * HOLD. So an errand can withdraw exactly what it needs, report success, and have the money
 * deposited straight back by the character it is driving — which is what happened to Gonzo
 * on 2026-09-10: purse 1546, withdrew 6000, landed at 7546 against `bank_above: 7000`, and
 * the keeper put 6546 back before he could spend it.
 *
 * So this refuses outright when the ceiling is below what is being asked for, rather than
 * withdrawing into a bucket with a hole in it.
 */
export const carryAtLeast = (amount, opts = {}) => ({ do: 'carry_at_least', amount, ...opts });

export const foundGuild = (name, opts = {}) => ({ do: 'found_guild', name, ...opts });

export const learn = (teacher, ability, opts = {}) =>
  ({ do: 'learn', teacher, ability, ...opts });


// ---------------------------------------------------------------- casting, verified
//
// A CAST'S OWN REPLY CANNOT TELL YOU WHETHER IT HAPPENED, so nothing in this repository may
// decide anything from it. Measured 2026-09-11: `mana_spent` is 0 on every cast including
// ones that demonstrably worked (blink spent 15 and reported 0), `messages` is empty on
// successes and failures alike, and for a keeper-backed character the broker used to answer
// `cast: true` for a spell the keeper had refused outright. Three different fields, all
// confidently wrong.
//
// What cannot lie is the world before and after:
//
//   MANA went down by roughly the spell's cost      -> it was cast
//   REAGENTS went down by the recipe                -> it was cast, and paid for
//   neither moved                                   -> nothing happened, whatever was said
//
// Both are read, because either alone has a hole: a spell with no reagents leaves only mana,
// and mana regenerates while we look, so a small drop needs the reagent count to confirm it.
// A cast that spends HALF the mana is a failed roll (spell.kod), which is a real outcome and
// is reported as `rolled_and_failed` rather than as a refusal — they need different fixes.
export const REAGENT_RE = /elderberry|herb|mushroom|orc tooth|sapphire|emerald|snack|fairy wing|entroot|solagh|kriipa|seraphym|dragon scale|angel feather|fire sand|yrxlsap|shaman blood|web moss|rainbow fern|heartstone|inky/i;

export function countReagents(items = []) {
  const out = {};
  for (const i of items) {
    const n = String(i.name ?? '');
    if (REAGENT_RE.test(n)) out[n.toLowerCase()] = (out[n.toLowerCase()] ?? 0) + (i.amount || 1);
  }
  return out;
}

/**
 * Cast one spell and say honestly whether it landed.
 * `cost` is the spell's mana from the catalogue, used only to classify a partial spend.
 */
// The failures-only table and its classifier now live in m59-castoutcomes.mjs, with the kod
// citation on every entry. Re-exported so existing callers and tests are unaffected; the
// reason it moved is that this header is already 155 lines and lore does not belong in a
// compiler.
export { CAST_OUTCOMES, classifyCast, TRANCE_BREAK_EVENTS, TOOK_A_HIT } from './m59-castoutcomes.mjs';
import { classifyCast } from './m59-castoutcomes.mjs';
import { callerHeaders } from './m59-caller.mjs';
import { LED_WORDS } from './m59-faculty-claim.mjs';

// The catalogue knows every spell's casting trance. Imported lazily and guarded, because it
// reads the kod tree from M59_ROOT and a checkout without one must still be able to cast.
let BUFFS = null;
async function castTimeOf(spell) {
  if (BUFFS === null) {
    try { BUFFS = (await import('./m59-buffs.mjs')).buffCatalogue(); }
    catch { BUFFS = []; }
  }
  const hit = BUFFS.find(b => b.name === String(spell).toLowerCase());
  return hit?.cast_time_ms ?? 0;
}

// Shortest gap between two event polls of castVerified's ear: a poll that returns sooner (a message
// already queued, or an erroring keeper) waits out the rest, so one listener stays under 4 calls a second.
export const EAR_MIN_POLL_MS = 250;

/**
 * Cast one spell and say honestly whether it landed.
 *
 * ============================================================================
 * READ THE SENTENCE, NOT THE RECEIPT. 2026-09-11.
 * ============================================================================
 *
 * This used to decide from the COST: if the mana went or the reagents moved, it landed.
 * That is wrong for every spell with a casting trance, and wrong in the direction that does
 * real damage — it reports SUCCESS for a cast that did nothing at all.
 *
 * `enchant weapon` takes the mana and the reagents up front and then freezes the caster for
 * THIRTY SECONDS (enchwp.kod:52, `viCast_time = 30000`). Resting, running, attacking, using
 * an item, taking damage or changing room during those thirty seconds breaks the trance:
 * half the mana is refunded, the reagents are gone, and the spell does nothing. The cost is
 * therefore paid whether or not it worked, so reading it answers a question nobody asked.
 *
 * Measured on the shadow fleet: all three "successful" enchants had in fact fizzled inside
 * two seconds. The cast drops ~19 vigor, that put each caster below its keeper's
 * `vigorFloor`, and the keeper's own one-second pass sat it down to recover — EVENT_REST.
 * The raid then set out at a boss that resists mundane weapons 90% believing three weapons
 * were enchanted. None was. The server had said so every time, in plain words:
 * "Your concentration is broken and the enchant weapon spell fizzles."
 *
 * So: listen FIRST, cast, wait out the spell's own trance, and classify from what was said.
 * The cost is still measured — it separates "nothing happened" from "something did" — but it
 * never decides success on its own.
 */
export async function castVerified(agent, spell, { target = null, cost = null, settleMs = 3500,
                                                   castTimeMs = null, listen = true } = {}) {
  const trance = castTimeMs ?? await castTimeOf(spell);
  const before = await Promise.all([
    call('status', { agent, brief: true }, 40_000).catch(() => null),
    call('inventory', { agent }, 40_000).catch(() => null),
  ]);
  const manaBefore = before[0]?.mana?.value ?? null;
  const bagBefore = countReagents(before[1]?.items ?? []);

  // LISTEN BEFORE CASTING. The outcome sentence can arrive before a slow cast call returns,
  // and a listener started afterwards misses it — which is indistinguishable from silence.
  const said = [];
  let listening = listen;
  const ear = listening ? (async () => {
    // ONLY MESSAGES WAKE THE EAR, AND IT NEVER SPINS (2026-12-25). Unfiltered, the poll returned on
    // the first event of any kind, and a character in a fight or a trance emits several a second, so
    // farm-practice's listeners made ~9,900 broker calls in 30 min (715 in one second for one body),
    // a third of the call log, while the PC was stalling. A keeper that errors answers
    // no_event_stream at once, which spun the same way. kinds:['message'] is honoured end to end
    // (broker wait_for_event -> KeeperProxy.waitFor -> keeper 'events'); the floor covers the rest.
    while (listening) {
      const t0 = Date.now();
      const ev = await call('wait_for_event', { agent, kinds: ['message'], timeout_ms: 4000 }, 20_000).catch(() => null);
      for (const e of (ev?.events ?? [])) if (e?.kind === 'message' && e.text) said.push(String(e.text));
      if (listening && Date.now() - t0 < EAR_MIN_POLL_MS) await sleep(EAR_MIN_POLL_MS - (Date.now() - t0));
    }
  })() : null;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true; listening = false;
    try { await ear; } catch { /* the listener is best effort */ }
  };

  try {
    // Tell the keeper how long to hold still. It freezes its own tick loop for the duration;
    // without a hold sized from the SPELL, its 10Hz move/turn packets break the trance itself.
    const reply = await call('cast', { agent, spell, ...(target != null ? { target } : {}),
                                       ...(trance ? { holdMs: trance + 10_000 } : {}) },
                             Math.max(90_000, trance + 60_000))
      .catch(e => ({ error: e.message }));
    if (reply?.cast === false) {
      await stop();
      const byWord = classifyCast([reply.reason, ...said].filter(Boolean));
      return { landed: false, outcome: byWord?.outcome ?? 'refused', retryable: !!byWord?.retryable,
               in_effect: !!byWord?.in_effect, why: byWord?.why ?? reply.reason ?? 'refused',
               refused: true, spell, agent, said, reply };
    }

    // Wait out the trance, then settle. A spell with no trance settles immediately.
    await sleep(trance + settleMs);
    await stop();
    // THE CAST REPLY CARRIES THE SERVER'S OWN SENTENCES TOO. The listener above misses what the
    // keeper's wait consumed; the reply's `messages` (and `keeper_said.said`) are the same
    // sentences caught on the other side. Rehearsal 30: "You don't have the reagents to cast
    // enchant weapon!" sat in every reply while the verdict read "nothing happened".
    for (const m of [...(reply?.messages ?? []), ...(reply?.keeper_said?.said ?? [])])
      if (m && !said.includes(String(m))) said.push(String(m));

    const after = await Promise.all([
      call('status', { agent, brief: true }, 40_000).catch(() => null),
      call('inventory', { agent }, 40_000).catch(() => null),
    ]);
    const manaAfter = after[0]?.mana?.value ?? null;
    const bagAfter = countReagents(after[1]?.items ?? []);
    const spent = manaBefore != null && manaAfter != null ? manaBefore - manaAfter : null;
    const used = {};
    for (const [k, n] of Object.entries(bagBefore)) {
      const gone = n - (bagAfter[k] ?? 0);
      if (gone > 0) used[k] = gone;
    }
    const paid = Object.keys(used).length > 0;
    const full = cost != null && spent != null && spent >= cost - 1;

    // THE SENTENCE WINS. It is the server's own account, and the cost cannot tell a fizzle
    // from a success for any spell that charges up front.
    const byWord = classifyCast(said);
    if (byWord)
      return { landed: false, ...byWord, spell, agent, mana_spent: spent, reagents_used: used, said };

    // Nothing was announced. Paying in full is then good evidence it landed — but report it
    // as an inference, because an unheard sentence and a silent success look identical.
    if (paid || full)
      return { landed: true, outcome: 'landed', spell, agent, mana_spent: spent,
               reagents_used: used, said,
               why: said.length ? said[said.length - 1] : 'paid in full and nothing was refused' };
    return { landed: false, outcome: 'nothing_happened', retryable: true, spell, agent,
             mana_spent: spent, said,
             why: spent === 0 || spent === null
               ? 'no mana and no reagents moved — the cast did not happen'
               : `only ${spent} mana moved, which is regeneration rather than a cast` };
  } finally {
    await stop();
  }
}

// ---------------------------------------------------------------- healing before a journey
//
// A HURT CHARACTER IS NOT DISQUALIFIED, IT IS EARLY. The first version refused anything
// below the floor, which turned a 2.5% shortfall into a cancelled errand: Rizzo was turned
// away from a shopping trip at 39 of 40. The floor is right — the harness's own
// travel_start_health defaults to full, because an inn or a safe wall heals for free and
// the road does not — but the answer to being below it is to WAIT, not to give up.
//
// AND THE KEEPER DOES THE HEALING, NOT THIS. That is the part worth being careful about:
// `busy` makes the keeper INERT on purpose, so a script that sits and rests while holding
// the body is resting with the survival ladder switched off, in a room that may generate
// monsters. The keeper already knows how to find a wall nothing can reach, sit behind it,
// and stand up again — it is the one-second clock's whole job. So the body is HANDED BACK
// for the duration and re-claimed once it is well.
//
// The cost of handing it back is that something else may move the character meanwhile;
// that is fine and is why the walk re-observes afterwards rather than assuming.
async function healToFloor(ctx, agent, floor, budgetMs) {
  const at0 = await observe(agent);
  if (at0.dead) return { ok: false, why: 'dead' };
  ctx.log(agent, `at ${at0.hpText}, below the ${floor} floor — handing back to the keeper to heal`);

  // Give the body back so the survival ladder and the safe-wall book are live again.
  await call('autopilot', { agent, action: 'free', by: `fleetscript:${ctx.name}` }, 30_000).catch(() => {});
  await call('autopilot', { agent, action: 'revive' }, 30_000).catch(() => {});

  const until = Date.now() + budgetMs;
  let best = at0.health ?? 0, stalledSince = Date.now();
  try {
    while (Date.now() < until) {
      await sleep(ctx.pollMs);
      const now = await observe(agent);
      if (now.dead) return { ok: false, why: 'died while healing' };
      if (now.health != null && now.health >= floor) {
        const recovery = await call('autopilot', {agent, action:'status'}, 30_000).catch(() => null);
        const target = recoveryDepartureFloor(recovery, floor);
        if (now.health >= target) {
          ctx.log(agent, `healed to ${now.hpText} — setting out`);
          return { ok: true };
        }
      }
      // NOT IMPROVING IS ITS OWN ANSWER. Some rooms prevent rest, and a character at its
      // ceiling is not going to get better by being watched; either is worth reporting
      // rather than burning the whole budget in silence.
      // AN UNREADABLE READING IS NOT A STALL. On the 2026-09-25 rehearsal shadow15 was dropped from
      // the raid with "stopped improving at ?" — the keeper did not answer for a while, and every
      // blank sample counted as a sample that did not improve. Only real readings count; a body
      // whose health never becomes readable still ends, at the budget, and says so.
      if (now.health == null) continue;
      if (now.health > best + 0.01) { best = now.health; stalledSince = Date.now(); }
      else if (Date.now() - stalledSince > Math.min(120_000, budgetMs / 2))
        return { ok: false, why: `health stopped improving at ${now.hpText} (floor ${floor})` };
    }
    const end = await observe(agent);
    return { ok: false, why: `did not reach the floor in ${Math.round(budgetMs / 1000)}s ` +
                            `(${end.hpText}, floor ${floor})` };
  } finally {
    // Take it back either way: the caller still owns this errand and an unheld body is one
    // the patrol will re-task out from under the next step.
    await call('autopilot', { agent, action: 'busy', by: `fleetscript:${ctx.name}`, kind: 'fleetscript',
      label: ctx.name, lease_ms: BUSY_LEASE_MS }, 30_000).catch(() => {});
  }
}

// ---------------------------------------------------------------- the compiled walk
//
// Rules 3, 4 and 5 live here together because they are one behaviour: do not set out hurt,
// wait the road's own length, and do not shout at a character that is already walking.
// Ask the character's own keeper for the route it would take, and judge it against
// KNOWN_TRAPS. Returns {trap} to refuse, {unknown} when the router could not be asked, or
// null when the road is clear. A waived trapCheck waives this too — the rescue that walks
// into 599 on purpose is the same errand either way.
async function routeTrapAhead(ctx, agent, from, to) {
  if (ctx.allowTraps) return null;
  try {
    const ports = await keeperPorts(ctx.fleet);
    const entry = ports?.get?.(agent);
    if (!entry) return { unknown: 'no keeper port' };
    // THE MAP IS KEYED BY AGENT AND ITS VALUES DO NOT CARRY IT — SO PUT IT BACK.
    //
    // `keeperPorts` stores `{ port, character, pid }`; the agent is the KEY. `keeperCall`
    // sends `agent: who.agent`, which was `undefined` here, and a keeper refuses a partially
    // addressed write before it will answer anything — 409, `this keeper is "t16", not
    // "undefined"`. `holdKeeper` does `{ ...entry, agent }` for exactly this reason; this
    // call site did not.
    //
    // SO THIS CHECK HAS NEVER RUN. Every fleetScript walk logged `route X -> Y could not be
    // read (router gave no hops) — walking without a trap check on the path` and carried on,
    // and "no hops" reads as a map that cannot plan the route rather than as an address the
    // keeper rejected. Verified 2026-09-09 against a live keeper: the identical call answers
    // `found: true` with four hops WITH the agent field, and 409 without it.
    //
    // What that silently disarmed is guarantee 12 — the refusal written after a character
    // was walked into room 599 and died there. It has been a one-line advisory on every
    // walk, for every script, since it was written. Two sessions hit the log line on the
    // same night against different rooms, which is what made it look systemic rather than
    // like a bad route.
    const who = { ...entry, agent };
    const r = await keeperCall(who, 'route', { to });
    // AN ADDRESSING OR TRANSPORT FAILURE IS NOT "THE ROUTER HAS NO ROUTE". Reporting one as
    // the other is what sent two readers to the map instead of to the call.
    if (r?.error) return { unknown: `the keeper refused the route request: ${r.error}` };
    const hops = r?.route?.hops ?? r?.hops ?? r?.route ?? null;
    if (!Array.isArray(hops) || !hops.length) return { unknown: 'router gave no hops' };
    const trap = routeCrossesTrap(hops);
    return trap ? { trap } : null;
  } catch (e) {
    return { unknown: e?.message ?? String(e) };
  }
}

// GUARANTEE 15 -- MAY ANYTHING ARRIVE THERE AT ALL? Asked of the unified exit view.
//
// The router BFS expands exactly three sources: the bake declared exits, the inferred reverse
// edges, and the kod triggers. `inboundVerdict` unions the same three, so `nothing_arrives` is
// not an opinion about the world -- it is the statement that NO ROUTE THE MOVER COULD TAKE ends
// at this room, from anywhere, ever. Confirmed against the live map: every room the verdict
// refuses, `findPath` also refuses from 39.
//
// That equivalence is the whole reason this may refuse rather than warn. What it replaces is a
// walk to room 351 taking three attempts and the entire 490s budget to discover the same fact
// three times, logging `router gave no hops` -- which reads as a bad route rather than as a
// destination nothing can arrive at.
//
// AND THE OPERATOR AXIOM IS BUILT INTO THE WORDING: "'unreachable' is a fact about the FILE, not
// about the world." Seventeen of the twenty-five have a way OUT, and a room a person can leave
// is a room a person got into -- so the refusal names the file to add the missing trigger to and
// never says the place cannot be reached. `waives: ['reachable']` is how an errand says it is
// going to go and find out.
//
// AN UNREADABLE MAP IS NOT A REFUSAL. Unknown health is not permission because the danger there
// is to the BODY; here the cost of being wrong that way is grounding the whole fleet over a
// missing bake, while the cost of proceeding is the budget that would have been burned anyway.
// So a VERDICT refuses, and a failure to obtain one is an advisory.
let _exitsView = null;
async function inboundView() {
  if (_exitsView) return _exitsView;
  const [{ loadMap, movementMapFile }, { mayArrive }] = await Promise.all([
    import('./m59-map.mjs'), import('./m59-exits.mjs')]);
  // Paid once per run and only by a run that walks: the reverse-edge table behind the view
  // costs about 1.3s to build and nothing at all after that.
  _exitsView = { map: loadMap(movementMapFile()), mayArrive };
  return _exitsView;
}

async function arrivalAhead(ctx, to) {
  try {
    const v = await inboundView();
    // THE DECISION IS NOT THIS FILE'S. `mayArrive` is what the broker's own journey gate asks,
    // so a script and an LLM calling the travel tool are refused by the same sentence -- the
    // same arrangement m59-travelgate.mjs already has for the BODY's health.
    const verdict = v.mayArrive(v.map, to,
      { waiver: ctx.allowUnreachable ? (ctx.unreachableReason ?? 'waived by the script') : null });
    if (!verdict.ok) return { refuse: verdict.why, code: verdict.code };
    return verdict.note ? { note: verdict.note } : null;
  } catch (e) {
    return { unknown: e?.message ?? String(e) };
  }
}

// A REFUSAL SAYS WHY IN ONE OF FOUR FIELDS, depending on which layer refused. Read all of them
// rather than picking one: the broker's journey gate answers `refused`/`why`, the job slot
// throws and arrives as `error`, and the keeper's own refusals come back as `reason`.
const refusalText = (r) => String(r?.why ?? r?.refused ?? r?.error ?? r?.reason ??
                                  'the broker did not say');

// `<agent> is busy: walk to Yonder Inn of Jasper` — the job slot refusing because something
// else is already walking this body. Matched on the SENTENCE because that is what the layer
// produces; there is no code for it, which is itself worth fixing one day.
const isBusyRefusal = (r) => /\bis busy\b|\bbusy:/i.test(refusalText(r));
// ONE CLEAN CANCEL IS ENOUGH, and this loop is only for losing the race, not for grinding it.
//
// The first version of this said "measured: four cancel/re-issue passes were needed". That number
// was withdrawn by the session that produced it: their helper's CLI block was guarded on
// `process.argv[2]` rather than on being the entry point, so importing it tried to invoke a
// broker tool named after the agent, printed `unknown tool "t6"` once at the top where it read
// as noise, and every `cancel_movement` in their loop silently did nothing. Five cancel-less
// travels then failed `is busy` and the script concluded the hop was "genuinely refusing, not
// just contended". Cancel-then-travel wins on the FIRST attempt: 1 hop, 0 stumbles, 5554ms on
// the same 382 -> 370 pair.
//
// So the retry is not the fix -- the cancel before every send is. Two tries, because a race
// CAN be lost (the keeper may re-issue in the gap between our cancel and our travel) and one
// extra send costs 2.5s against the 180s of polling this replaces. A number that survives its
// own justification being withdrawn has to be justified again, not just kept.
const BUSY_RACE_TRIES = Number(process.env.M59_BUSY_RACE_TRIES ?? 2);
const UNREADABLE_WAIT_MS = Number(process.env.M59_UNREADABLE_WAIT_MS ?? 60_000);
const BUSY_RACE_MS = Number(process.env.M59_BUSY_RACE_MS ?? 2_500);
// HOW LONG ONE WALK WAITS, IN ALL, ON THE KEEPER'S SURVIVAL PAUSES. The keeper itself drops a
// suspended journey after `resumeTravelWithinMs` (30 min) -- a rest to full at a wall -- so this
// matches it: a walk never outwaits an order the keeper has already let go of.
const SURVIVAL_PAUSE_MS = Number(process.env.M59_SURVIVAL_PAUSE_MS ?? 30 * 60_000);

// ---------------------------------------------------------------- guarantee `confineLift`
//
// The lift and its restore. m59-confine-lift.mjs decides what may be lifted, what is saved and what has to read
// back; this half talks to the broker. ONE LIFT PER CHARACTER PER RUN. What is saved is the EFFECTIVE policy the
// keeper was running (the fleet row's fields), never the orders view, which was stale on prod (Gonzo, 2026-12-28:
// a save of confine [103] / hunt "spider" over a keeper running [563,...] / fungus beasts). Written to disk before
// anything is pushed, with what the keeper looked like right after the lift, so a killed run's save is put back
// only while the keeper still looks exactly that way (`restoreOrphanLift`).
//
// NESTED LIFTS. A supervisor that lifted first (farm-practice: survive, strategy off) leaves a keeper that is either
// no longer confined away -- then nothing here runs -- or confined only by its order copy; then THAT state is what
// is saved and put back, and the outer lifter's own restore runs after ours. Last in, first out.
const LIFT_CALL_MS = 60_000;
const LIFT_VERIFY_TRIES = Number(process.env.M59_LIFT_VERIFY_TRIES ?? 6);
const LIFT_VERIFY_GAP_MS = Number(process.env.M59_LIFT_VERIFY_GAP_MS ?? 5_000);
const ACTIVE_LIFTS = new Map();   // agent -> runId, for the lifts a run in THIS process still holds

async function autopilotStatus(agent) {
  return call('autopilot', { agent, action: 'status' }, 30_000).catch(() => null);
}
// WHAT COUNTS AS A REFUSAL. On a keeper-backed character -- every character on prod -- an accepted order answers
// `started: false, keeper_backed: true` ("recorded and pushed to that process rather than run in the broker"), with
// `keeper_push` saying whether it landed. 0c7af641 read every `started: false` as a refusal, so the first live lift
// (Rizzo, 2026-12-28 11:31Z, `icky-cave-orc-teeth`) "did not take (refused)" on an order the keeper had accepted.
// A refusal is a `started: false` that is NOT keeper-backed (it carries the broker's `reason`), a transport error,
// or a keeper push that says it failed. Whether the order TOOK is never this reply's to say: the read-back decides.
export function orderRefusal(r) {
  if (r?.error) return String(r.error);
  if (r?.started === false && r?.keeper_backed !== true) return String(r.reason ?? r.why ?? 'refused');
  if (r?.keeper_push && (r.keeper_push.error || r.keeper_push.ok === false))
    return `the keeper push failed: ${r.keeper_push.error ?? r.keeper_push.reason ?? 'not ok'}`;
  return null;
}
const pushOrders = (agent, args, why) => call('autopilot', { agent, action: 'start', ...args, why }, LIFT_CALL_MS)
  .then(r => { const refused = orderRefusal(r); return refused ? { error: refused, reply: r } : r; })
  .catch(e => ({ error: e?.message ?? String(e) }));
// A STATUS READ RIGHT AFTER A PUSH CAN STILL SHOW THE OLD ORDERS: the keeper applies the push and the broker's view
// catches up. Read until `ok(status)` or the tries run out; the last read is returned either way.
const LIFT_SETTLE_TRIES = Number(process.env.M59_LIFT_SETTLE_TRIES ?? 6);
const LIFT_SETTLE_GAP_MS = Number(process.env.M59_LIFT_SETTLE_GAP_MS ?? 2_000);
async function settled(agent, ok) {
  let st = null;
  for (let i = 0; i < Math.max(1, LIFT_SETTLE_TRIES); i++) {
    if (i) await sleep(LIFT_SETTLE_GAP_MS);
    st = await autopilotStatus(agent);
    if (st && ok(st)) return st;
  }
  return st;
}

async function liftConfinement(ctx, agent, to, status, { stepKeeps = false } = {}) {
  if (ctx.confineLiftWaived) return { ok: false, why: `the \`confineLift\` guarantee is waived by this script (${ctx.confineLiftWaived})` };
  if (stepKeeps) return { ok: false, why: 'this walk says keepConfinement: true' };
  const keep = keepConfinement(status, to, { agent, saves: readPostureSaves(ctx.fleet) });
  if (keep) return { ok: false, why: keep };
  if (ctx.liftFailed?.has(agent)) return { ok: false, why: 'an earlier lift in this run did not take' };
  const was = confinementOf(status);
  const why = `fleetscript ${ctx.name}: confinement lifted for the walk to ${to}`;
  // ALREADY LIFTED BY THIS RUN, and something (a keeper handoff re-imposing the roster) confined it again: the
  // saved state stays the one from before the first lift; only the lift is pushed again.
  let lift = ctx.lifts.get(agent);
  const fresh = !lift;
  if (fresh) {
    const effective = effectiveOf(status);
    lift = { version: LIFT_VERSION, agent, fleet: ctx.fleet ?? null, script: ctx.name ?? null, run: ctx.runId ?? null,
             pid: process.pid, at: new Date().toISOString(), to, confined: was, effective, underlying: null, lifted: null,
             restore: restoreArgs(effective) };
    try { writeLift(ctx.fleet, agent, lift); }
    catch (e) { return { ok: false, why: `the orders to put back could not be saved (${e.message}), so nothing was lifted` }; }
    ctx.lifts.set(agent, lift);
    ACTIVE_LIFTS.set(agent, ctx.runId);
  }
  const first = liftFirstArgs(lift.effective);
  const unconfined = st => !confinedAway(st, to);
  const fileOff = st => effectiveOf(st).farm_strategy == null && effectiveOf(st).mode === 'survive';
  const byFile = fresh && !!lift.effective.farm_strategy;
  let r = await pushOrders(agent, fresh ? first : { ...first, ...LIFT_SECOND }, why);
  let now = r?.error ? await autopilotStatus(agent) : await settled(agent, byFile ? fileOff : unconfined);
  if (byFile && !r?.error) {
    if (!now || !fileOff(now)) r = { error: 'the strategy never read back as unassigned' };
    else {
      // THE FILE IS OFF: what the keeper now runs for its keys is the order copy, seen rather than read from a view --
      // and only once the read-back SHOWS the file off, or the "order copy" recorded would be the file's own values.
      lift.underlying = effectiveOf(now);
      lift.restore = restoreArgs(lift.effective, lift.underlying);
      if (confinedAway(now, to)) {
        r = await pushOrders(agent, LIFT_SECOND, why);
        now = r?.error ? await autopilotStatus(agent) : await settled(agent, unconfined);
      }
    }
  }
  if (now && !r?.error && !confinedAway(now, to)) {
    lift.lifted = effectiveOf(now);
    try { writeLift(ctx.fleet, agent, lift); } catch {}
    ctx.log(agent, `confined to ${was.join('/')}, which does not hold ${to}: LIFTED for the errand; ` +
                   `the keeper was running ${JSON.stringify(lift.effective)}, put back with ${JSON.stringify(lift.restore)}`);
    try { recordEvent(agent, 'confine_lift', { what: 'lifted', script: ctx.name, run: ctx.runId, to, confined: was,
                                               effective: lift.effective, restore: lift.restore }); } catch {}
    return { ok: true, status: now };
  }
  // A LIFT THAT DID NOT TAKE IS PUT STRAIGHT BACK, so a refused walk never leaves a half-lifted farmer behind.
  const still = confinementOf(now);
  const whyNot = `the lift did not take (${r?.error ?? (now ? `still confined to ${still?.join('/')}` : 'status unreadable')})`;
  // Read back after the release, like every restore -- and no second lift in this run: until the keeper owns movement
  // again its effective policy is not the one to save.
  if (fresh) {
    await restoreConfinement(ctx, agent, { why: 'the lift did not take' });
    (ctx.liftFailed ??= new Set()).add(agent);
  }
  return { ok: false, why: whyNot };
}

// THE PUSH, before the faculties go back (so the keeper never gets the body in the errand's posture). The READ-BACK is
// `verifyRestored`, after the release: a strategy lays its movement keys back only once the keeper owns movement again.
async function restoreConfinement(ctx, agent, { why = 'the run is over' } = {}) {
  const lift = ctx.lifts?.get(agent);
  if (!lift) return null;
  ctx.lifts.delete(agent);
  if (ACTIVE_LIFTS.get(agent) === ctx.runId) ACTIVE_LIFTS.delete(agent);
  const r = await pushOrders(agent, lift.restore, `fleetscript ${ctx.name}: ${why}; orders put back`);
  if (r?.error) ctx.log(agent, `the push putting the orders back was refused: ${r.error}`);
  (ctx.restoring ??= new Map()).set(agent, { lift, error: r?.error ?? null });
  return r;
}

async function verifyRestored(ctx, agent) {
  const pending = ctx.restoring?.get(agent);
  if (!pending) return null;
  ctx.restoring.delete(agent);
  const { lift, error } = pending;
  let misses = null;
  for (let i = 0; i < Math.max(1, LIFT_VERIFY_TRIES); i++) {
    if (i) await sleep(LIFT_VERIFY_GAP_MS);
    const now = await autopilotStatus(agent);
    misses = now ? effectiveMisses(lift.effective, now) : null;
    if (Array.isArray(misses) && !misses.length) break;
  }
  const okBack = !error && Array.isArray(misses) && !misses.length;
  try { recordEvent(agent, 'confine_lift', { what: okBack ? 'restored' : 'restore_failed', script: ctx.name, run: ctx.runId,
                                             effective: lift.effective, misses, error }); } catch {}
  if (okBack) {
    dropLift(ctx.fleet, agent);
    ctx.log(agent, `orders put back after the confinement lift, and read back: ${JSON.stringify(lift.effective)}`);
    return { ok: true };
  }
  // KEPT ON DISK, SAID OUT LOUD. A later run restores it only while the keeper still looks exactly as it did after
  // the lift (restoreOrphanLift); otherwise it is set aside for a person, never pushed blind.
  ctx.log(agent, `WARNING: after the confinement lift the keeper did NOT read back as it was ` +
      `(${error ?? (misses ? misses.map(m => `${m.key} wanted ${JSON.stringify(m.wanted)} got ${JSON.stringify(m.got)}`).join('; ') : 'status unreadable')}). ` +
      `It was running ${JSON.stringify(lift.effective)}; the push was autopilot start ${JSON.stringify(lift.restore)} ` +
      `-- the save stays in substrate/fleetscript-lifts`);
  return { ok: false, misses, error };
}

// A LIFT A KILLED RUN LEFT BEHIND -- put back before this run plans anything, but ONLY while the keeper is still in
// exactly the state that lift left it in. A keeper that has moved on (another driver, an operator, a restore that
// half-landed) is not overwritten from an old file; nor is a save from an older version of this guarantee, which
// recorded the stale orders view (t1/t7/t10 on prod, 2026-12-28). Those are set aside with a sentence.
async function restoreOrphanLift(ctx, agent) {
  const row = readLift(ctx.fleet, agent);
  if (!row) return null;
  if (!liftOrphaned(row, { activeHere: ACTIVE_LIFTS.has(agent) })) {
    ctx.log(agent, `a confinement lift by ${row.script ?? '?'} (pid ${row.pid}) is still live; leaving its save alone`);
    return null;
  }
  const whose = `${row.script ?? '?'} (pid ${row.pid}, ${row.at})`;
  if (!liftRestorable(row)) {
    const to = setAsideLift(ctx.fleet, agent, 'old-format');
    ctx.log(agent, `a confinement lift left by ${whose} is from an older save format that recorded the orders view, ` +
                   `not what the keeper ran -- NOT restored; set aside at ${to ?? '(could not move it)'}`);
    return { ok: false, set_aside: to };
  }
  const now = await autopilotStatus(agent);
  const moved = now ? effectiveMisses(row.lifted, now) : null;
  if (!Array.isArray(moved) || moved.length) {
    const to = setAsideLift(ctx.fleet, agent, 'moved-on');
    ctx.log(agent, `a confinement lift left by ${whose} was never put back, but the keeper no longer looks as that lift ` +
                   `left it (${moved ? moved.map(m => `${m.key} ${JSON.stringify(m.got)}`).join('; ') : 'status unreadable'}) -- ` +
                   `NOT restored over whatever set it since; set aside at ${to ?? '(could not move it)'}`);
    return { ok: false, set_aside: to };
  }
  ctx.log(agent, `a confinement lift left by ${whose} was never put back, and the keeper is still as it left it -- restoring it first`);
  ctx.lifts.set(agent, row);
  await restoreConfinement(ctx, agent, { why: "an earlier run's lift" });
  return verifyRestored(ctx, agent);
}

// The walk, with the errand's own-walk marker cleared however it ends (see holdKeeper's take-back).
// A WALK THAT FAILED LEAVES A MOVEMENT INCIDENT (m59-movement-incidents.mjs) — where it set out
// from, where it was going, who cancelled it — so the failure is a chunk a script can replay
// rather than a sentence in one run's log.
async function compiledWalk(ctx, agent, to, opts) {
  const trace = { first: null, startedAt: Date.now() };
  let r = null;
  try { return (r = await compiledWalkInner(ctx, agent, to, { ...opts, trace })); }
  finally {
    ctx.holds?.get(agent)?.endOwnWalk?.();
    if (r && r.ok === false && !r.unreachable && !r.fragile && !plannedSkip(r, opts)) {
      trace.first ??= await whereRefused(agent);
      recordWalkIncident(ctx, agent, to, r, trace);
    }
  }
}

// AN INCIDENT WITH NO ROOM HIDES WHERE FLEETSCRIPTS FAIL. `trace.first` is filled by the attempt
// loop's first read, and three refusals return BEFORE that loop: a keeper confined elsewhere, a
// destination that is not a room, and a health gate nobody could read. Measured on prod
// 2026-12-01..10: 229 of 334 `fleetscript_walk_failed` incidents carried `room: null`, 222 of
// them confinement refusals -- 154 of those a body confined to Castle Victoria (38, or 39/38)
// asked to walk to 104, which no table keyed on the room could show. One bounded read on the
// failure path only; a walk that worked never pays for it.
const WHERE_REFUSED_MS = Number(process.env.M59_WHERE_REFUSED_MS ?? 10_000);
async function whereRefused(agent) {
  let timer = null;
  try {
    const at = await Promise.race([observe(agent),
      new Promise(r => { timer = setTimeout(() => r(null), WHERE_REFUSED_MS); timer.unref?.(); })]);
    return at?.ok ? at : null;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

// AN OPTIONAL WALK WHOSE RUN-TIME DESTINATION RESOLVED TO NOTHING IS THE SKIP THE PLAN MEANT.
// `{ ...walk(st => (cond(st) ? room : null), { candidates }), optional: true }` is the committed
// idiom for a conditional leg (riija-quester, jala-pupil, prism-quest): the step still answers
// `ok: false` so the run loop skips everything that needed that room, but nothing was asked to
// move and there is nothing to replay. It was being filed as a movement failure anyway -- 48
// `walk to null` occurrences on 2026-12-06, every one from one quest script, `target.room` 0.
// A null in a walk that is NOT optional, or not chosen at run time, is still a plan defect and
// still recorded.
export function plannedSkip(r, opts) {
  return !!(r?.no_destination && opts?.optional && opts?.dynamicTo);
}

const incidentLogs = new Map();
function recordWalkIncident(ctx, agent, to, r, trace) {
  try {
    const fleet = ctx.fleet ?? null;
    if (!incidentLogs.has(fleet)) incidentLogs.set(fleet, createIncidentLog({ fleet }));
    const at = trace.first ?? {};
    const last = (r.preempted_by ?? []).at(-1) ?? null;
    incidentLogs.get(fleet).record({
      agent, kind: 'fleetscript_walk_failed', source: 'fleetscript', fleet,
      reason: r.why ?? null,
      room: at.room != null ? { num: at.room, name: at.roomName ?? null } : null,
      from: at.room ?? null,
      start: at.you ? { room: at.room, row: at.you.row, col: at.you.col, x: at.you.x, y: at.you.y } : null,
      // `Number(null)` is 0, and room 0 is not where a walk to nothing was going.
      target: to != null && Number.isFinite(Number(to)) ? { room: Number(to) } : null,
      refusals: (r.refusals ?? []).length ? r.refusals.map(why => ({ why: String(why).slice(0, 160) })) : null,
      origin: ctx.origin ?? currentCallOrigin(),
      cancel: last ? { by: last.origin, by_label: last.by, why: last.why, at: last.at, summary: last.summary,
                       preempted: null } : null,
      vitals: at.hpText ? { health: Number(String(at.hpText).split('/')[0]) || null,
                            max_health: at.maxHealth ?? null } : null,
      ms: Date.now() - trace.startedAt,
      epoch: (() => { try { return epochId('movement'); } catch { return null; } })(),
    });
  } catch { /* a record never fails the errand */ }
}

async function compiledWalkInner(ctx, agent, to, { minHealth, despiteHazard = null, plateauOk = null, leaveRecoveryAt = null, keepConfinement: keepThisOne = false, trace = {} }) {
  // A WALK TO A NON-ROOM IS A REFUSAL, NOT A JOURNEY.
  //
  // Logged live on 2026-09-03: `t11 walking 53 -> null, budget 490s`. A destination that is
  // not a room number cannot be reached, cannot be planned, and — because this is the step
  // that brings a courier home, and that step is `always` — burns the entire budget doing
  // nothing at the end of an errand that has already been paid for. Whatever produced the
  // null (I could not reproduce it from the current script; `home` resolves to 39 through
  // both the dry and the live path), a compiled plan holding one should say so at once
  // instead of asking the mover to walk to it.
  if (to == null || !Number.isFinite(Number(to)))
    return { ok: false, no_destination: true,
             why: `the plan asked for a walk to ${JSON.stringify(to)}, ` +
                  'which is not a room number' };
  // AND A ROOM NUMBER THAT ARRIVED AS A STRING IS STILL A ROOM NUMBER — COERCE IT ONCE, HERE.
  //
  // The line above validates `Number.isFinite(Number(to))` and then everything below compared
  // the RAW value. `at.room` is a number off the wire, so `382 === '382'` is false and a body
  // standing exactly where it was asked to go never takes the early return: it re-issues a
  // walk to its own room, gets `router gave no hops` (correct — there is no route from a room
  // to itself), burns the whole budget, and does that three times before reporting
  // `did not reach 382 in three attempts`.
  //
  // Measured 2026-09-10 on the guild gather: 8 of 21 characters failed exactly this way, in
  // rooms they had ALREADY REACHED, and the log line reads `walking 382 -> 382` — which is the
  // bug printing itself in full and still being easy to miss. A caller passed `room` through
  // from a command line, which is where every string-shaped number in this repository comes
  // from, so refusing the string would only move the failure to the caller. Coerce.
  to = Number(to);

  // GUARANTEE 15, before the attempt loop -- and before healToFloor can spend two minutes
  // resting a body for a journey that could never have ended anywhere.
  const arrival = await arrivalAhead(ctx, to);
  if (arrival?.refuse)
    return { ok: false, unreachable: true, code: arrival.code,
             why: `${arrival.refuse} (refused before anything moved; ` +
                  `\`unsafe: { waives: ['reachable'] }\` to go and find out)` };
  if (arrival?.note) ctx.log(agent, arrival.note);
  if (arrival?.unknown)
    ctx.log(agent, `could not ask the unified exit view whether anything arrives at ${to} ` +
                   `(${arrival.unknown}) -- walking without that check`);

  // WHAT THE THREE ATTEMPTS ACTUALLY DID. Three attempts that never sent a packet are not the
  // same evidence as three that walked and failed, and they used to unwind identically -- so a
  // contention failure was filed as a movement defect. `#movement` ledgers are keyed on that
  // distinction being right.
  let launched = 0, waitedOnOwn = false, recoveryPlateauAccepted = false, pauseSpent = 0;
  const sends = [];
  // WHO TOOK THE WALK, when somebody did. Each entry is a cancel of THIS step's order by another
  // issuer — the keeper's shelter rung, a bot, an operator — read off `status.movement`.
  const mine = ctx.origin ?? currentCallOrigin();
  const preempted = [];
  const notePreemptions = (now, since) => {
    for (const p of preemptionsOf(now?.movement, { mine, to, since })) {
      if (preempted.some(q => q.at === p.at && q.by_label === p.by_label)) continue;
      preempted.push(p);
      ctx.log(agent, `the walk to ${to} was CANCELLED BY ANOTHER ISSUER: ${p.summary ?? describePreemption(p)}`);
    }
  };
  // WILL THE KEEPER'S POSTURE FIGHT THIS WALK? A claim takes work and movement, not survival,
  // and a survival rung that hands the body back mid-walk steers it toward the keeper's own
  // room. Said once, before setting out — a warning and a recorded cause, never a silent change
  // of the character's orders (docs/m59-boundary.md). The 2026-10-04 buy-spell walk to 714 was
  // fought this way by an assigned room of 48.
  let postureStatus = await call('autopilot', { agent, action: 'status' }, 30_000).catch(() => null);
  // GUARANTEE `confineLift`: A ROUTINE CONFINEMENT IS LIFTED FOR THE ERRAND, BEFORE THE POSTURE IS JUDGED.
  // The refusal below used to be the end of it, and its own text named the remedy -- which the operator then
  // applied by hand, errand after errand (2026-12-28: depot-deposit for Animal, learn-skill for Janice). The
  // remedy is mechanical, so it is compiled: save the orders, lift, walk, and put them back in runOne's finally.
  // A lockdown is not routine and is still refused, with the reason (m59-confine-lift.mjs keepConfinement).
  let liftRefusal = null;
  if (postureStatus && confinedAway(postureStatus, to)) {
    const lifted = await liftConfinement(ctx, agent, to, postureStatus, { stepKeeps: keepThisOne });
    if (lifted.ok) postureStatus = lifted.status ?? postureStatus;
    else liftRefusal = lifted.why;
  }
  const posture = postureStatus ? postureConflict(postureStatus, to) : null;
  if (posture) ctx.log(agent, `WARNING: ${posture}`);
  // A CONFINEMENT IS NOT A WARNING, IT IS A REFUSAL — and it arrives too late to see. The keeper's
  // travel() refuses any journey to a room outside `confine_rooms` (confinement_refused_travel),
  // but `travel` here is BACKGROUND, so the broker answers `started: true` first and the refusal
  // lands in a job nobody reads. Bunsen, 2026-10-19: two runs of 45 -> 113, three attempts each,
  // ~570s apiece polling a body that never left r26c19, ten refusals in the ledger. Lift the
  // confinement in the errand (and put it back) to walk out on purpose.
  // WHAT IS LEFT is a confinement the lift would not or could not touch (`liftRefusal` says which), or a waived
  // lift; either way it is the same refusal it always was, before a packet goes out.
  const confined = confinementOf(postureStatus);
  if (confined && !confined.includes(to))
    return { ok: false, never_started: true, confined, ...(liftRefusal ? { not_lifted: liftRefusal } : {}),
             why: `the keeper is confined to ${confined.join('/')} and refuses every journey to ${to} — ` +
                  (liftRefusal ? `not lifted for the errand: ${liftRefusal}`
                    : 'clear confine_rooms for this errand (and restore it after) to walk out on purpose') };
  const withCause = (why) => preempted.length
    ? `${why}. ${preempted.length === 1 ? 'Its journey was' : `Its journey was ${preempted.length} times`} ` +
      `cancelled by another issuer: ${preempted.map(p => p.summary ?? describePreemption(p)).join('; ')}` +
      (posture ? ` (${posture})` : '')
    : why;
  const preemptedFields = () => preempted.length
    ? { preempted_by: preempted.map(p => ({ by: p.by_label, origin: p.by, why: p.why, at: p.at,
                                            summary: p.summary ?? describePreemption(p) })),
        ...(posture ? { posture } : {}) }
    : {};
  for (let attempt = 0; attempt < 3; attempt++) {
    let at = await observe(agent);
    // UNREADABLE IS A MOMENT, NOT A VERDICT — ASK AGAIN BEFORE REFUSING. Unknown health is still
    // not permission to set out; but a keeper that did not answer ONE read (a reconnect, a busy
    // loop) is not a dead keeper, and on the 2026-09-25 rehearsal shadow17 was dropped from the
    // raid on its first muster read. Re-read for up to UNREADABLE_WAIT_MS before the gate decides.
    for (const until = Date.now() + UNREADABLE_WAIT_MS; at.health == null && !at.dead && Date.now() < until;) {
      await sleep(3000);
      at = await observe(agent);
    }
    if (!at.ok) return { ok: false, why: 'could not read the character' };
    trace.first ??= at;
    // Numeric on both sides on purpose; see the coercion note above.
    if (Number(at.room) === to) return { ok: true, room: to };
    if (at.dead) return { ok: false, why: 'died', dead: true };
    // GUARANTEE: IS THIS BODY BIG ENOUGH FOR A ROAD AT ALL?
    //
    // Asked here rather than at plan time on purpose: a fragile character standing still is
    // perfectly safe, and it is the JOURNEY that kills it. Same placement as the health gate
    // below, and the same remedy shape — except that this one cannot be waited out. Resting
    // fixes a fraction; nothing raises max health inside an errand, so this refuses rather
    // than healing and retrying.
    if (ctx.fragileBelow > 0 && Number.isFinite(at.maxHealth) && at.maxHealth < ctx.fragileBelow)
      return { ok: false, fragile: true,
               why: `max health ${at.maxHealth} is under the fragile floor of ${ctx.fragileBelow} — ` +
                    `this body does not survive an ordinary road encounter. Waive it with ` +
                    `unsafe: { reason: '...', waives: ['fragileBody'] } and say why, or lower ` +
                    `fragileBelow for an errand that stays inside a town` };
    // MAY THIS BODY SET OUT? Asked of m59-travelgate.mjs, which the broker's `travelJob` also
    // asks -- so a script and a bot now get the same answer to the same question. The two
    // rules this file earned are still the rules; they just live where everyone can reach
    // them: unknown health is not permission (it caught a character whose keeper had died),
    // and the Underworld is always leavable.
    const recoveryStatus = at.room !== 1 && at.health != null && at.health < 1
      ? await call('autopilot', {agent, action: 'status'}, 30_000).catch(() => null) : null;
    const departureFloor = recoveryPlateauAccepted ? minHealth : recoveryDepartureFloor(recoveryStatus, minHealth, leaveRecoveryAt);
    const gate = mayStartJourney({
      health: at.health, floor: departureFloor, from: at.room, to,
      // A script names its own destination, so `homeRoom` is not consulted here: the
      // recovery exemption is for a DRIVER that sent a hurt body somewhere, and a script
      // that wants to walk one home lowers `minHealth` and says so in the errand.
    });
    if (!gate.ok && gate.code === 'health_unreadable')
      return { ok: false, why: gate.why, hurt: true };
    if (!gate.ok) {
      // THE REMEDY IS THIS FILE'S, NOT THE GATE'S. A script is patient: rest to the floor and
      // set out, rather than refusing an errand somebody asked for.
      const healed = await healToFloor(ctx, agent, departureFloor, ctx.healMs);
      // A PLATEAU ABOVE `plateauOk` IS AS HEALED AS THIS BODY GETS. A ring of lethargy caps a rest
      // well short of full, and some rooms stop a rest altogether; resting there is not going to
      // reach the floor, and refusing the walk drops the character from the errand for good. On
      // the 2026-09-25 rehearsal a raider plateaued at 50/60 against a 0.9 floor and was lost to
      // the muster. A step that declares `plateauOk` sets out from its plateau and says so.
      if (!healed.ok && plateauOk != null && /stopped improving/.test(healed.why)) {
        const now = await observe(agent);
        if (now.health != null && now.health >= Number(plateauOk)) {
          ctx.log(agent, `health plateaued at ${now.hpText}, above ${plateauOk} — setting out from there`);
          minHealth = now.health - 0.001;
          recoveryPlateauAccepted = true; // the explicit override was validated at a real plateau
          continue;
        }
      }
      if (!healed.ok) return { ok: false, why: `could not reach the health floor: ${healed.why}`,
                               hurt: true, dead: /died|dead/.test(healed.why) };
      continue;   // re-observe: it may have been moved while the keeper held it
    }

    // GUARANTEE 12. Ask the router what it intends BEFORE the body moves. The broker holds a
    // snapshot for a keeper-backed character and answers "ask the keeper", so this asks the
    // keeper — the same process that will actually do the planning, which is the only answer
    // worth having.
    const crossing = await routeTrapAhead(ctx, agent, at.room, to);
    // A CROSSING IS NOW REPORTED AND WALKED, NOT REFUSED. See TRAP_WAY_OUT's note: the router
    // is positionally correct about these rooms, and the only route to Castle Victoria goes
    // through one of them, so a refusal here grounded the fleet the hour it began working. It
    // is still worth saying out loud, because these rooms are where this fleet loses bodies.
    if (crossing?.trap)
      ctx.log(agent, `the route ${at.room} -> ${to} crosses room ${crossing.trap.room} - ` +
                     `${crossing.trap.why} Walking it anyway: the router plans these ` +
                     'positionally, and refusing transit would refuse the destination too.');
    if (crossing?.unknown)
      ctx.log(agent, `route ${at.room} -> ${to} could not be read (${crossing.unknown}) — ` +
                     'walking without a trap check on the path');

    const est = await call('travel_estimate', { from: at.room, to, basis: 'p90' }, 30_000)
      .catch(() => null);
    const budget = Math.min(ctx.budgetCapMs,
      Math.max(ctx.budgetFloorMs, (Number(est?.ms) || 400_000) + 90_000));
    ctx.log(agent, `walking ${at.room} -> ${to}, budget ${Math.round(budget / 1000)}s`);
    ctx.holds?.get(agent)?.ownWalk?.(Date.now() + budget);
    // THE REPLY IS EVIDENCE AND IT USED TO BE THROWN AWAY.
    //
    // `await call('travel', ...).catch(() => ({}))` discarded the answer, so a travel that was
    // REFUSED -- `started: false` -- was followed by polling the character's room for the whole
    // budget. Three minutes of waiting for a walk that never sent a packet, three times, then
    // `did not reach 370 in three attempts`, which reads as a mover failure and is recorded as
    // one. It is not: nothing ever tried to move.
    //
    // A refusal now ends the wait immediately, and the two refusals that mean different things
    // are handled differently:
    //
    //   `is busy`  -- the keeper is walking this body somewhere of its own accord. That is a
    //                 RACE, not a failure, and the way to win it is measured: cancel the
    //                 keeper's journey and re-issue at once, which took 5554ms on the pair that
    //                 had been failing for nine minutes. A second try is kept for a lost race
    //                 and costs 2.5s, not 188.
    //   anything else -- a named refusal is an ANSWER (too hurt, nothing arrives there). Waiting
    //                 it out cannot change it, so it is reported.
    //
    // CARRY THE FLOOR THROUGH. The broker gates every journey now, and a script that has
    // already rested to ITS floor must not then be refused by a different one -- `come-home`
    // deliberately lowers `minHealth` for an escort, and that decision is the script's.
    const send = async () => {
      // END WHAT THE KEEPER STARTED, EVERY TIME, not only when the lease was taken. A claim
      // takes the faculties and a journey is a JOB, so it outlives the claim -- and the keeper
      // has had this whole errand to decide the character belongs in assignedRoom.
      await ctx.holds?.get(agent)?.cancelJourney?.(
        `clearing the way for the errand's own walk to ${to}`).catch(() => {});
      // AND THE BROKER'S SLOT. The hold's cancel releases the KEEPER's job; the "<agent> is busy:
      // walk to ..." refusal comes from the broker's job slot, which that does not always clear —
      // on the 2026-09-25 rehearsal a raider was dropped from the muster refused three times by a
      // journey to a room it was not going to. cancel_movement ends the broker's.
      await call('cancel_movement', { agent, why: `clearing the way for the errand's own walk to ${to}`,
                                      origin: mine }, 30_000)
        .catch(() => {});
      return call('travel', { agent, to, background: true, run_errands: false, origin: mine,
                              // A step that names a hazard room says WHY, and the keeper
                              // refuses the flag without it. See `walk(to, { despiteHazard })`.
                              ...(despiteHazard ? { despite_hazard: { reason: String(despiteHazard) } } : {}),
                              health_floor: minHealth }, 60_000)
        .catch(e => ({ error: e?.message ?? String(e) }));
    };
    let sent = await send();
    for (let race = 0; race < BUSY_RACE_TRIES && sent?.started !== true && isBusyRefusal(sent);
         race++) {
      ctx.log(agent, `the keeper is holding the body (${refusalText(sent)}) — cancelled its ` +
                     `journey and re-issuing (${race + 1} of ${BUSY_RACE_TRIES})`);
      await sleep(BUSY_RACE_MS);
      sent = await send();
    }
    if (sent?.started !== true) {
      const why = refusalText(sent);
      sends.push(why);
      ctx.log(agent, `the walk to ${to} was NOT STARTED (${why}) — not waiting out a ` +
                     `${Math.round(budget / 1000)}s budget for a journey that never began`);
      // OUR OWN JOURNEY, STILL RUNNING. Once this step has launched a walk, `is busy` on a retry is
      // most often that walk — slower than its p90 budget, and not cleared by the cancel. On the
      // 2026-09-25 rehearsal shadow16 was dropped from the raid with "busy: walk to Outside Castle
      // Victoria" twice: the very walk it had been sent on. So it gets ONE more budget to arrive
      // before the retry counts against it.
      if (isBusyRefusal(sent) && launched && !waitedOnOwn) {
        waitedOnOwn = true;
        ctx.log(agent, `still busy with a walk it was sent on — waiting one more budget for it to arrive`);
        const until2 = Date.now() + budget;
        while (Date.now() < until2) {
          await sleep(ctx.pollMs);
          const now = await observe(agent);
          if (Number(now.room) === to) return { ok: true, room: to, late: true };
          if (now.dead) return { ok: false, why: 'died en route', dead: true };
        }
        continue;
      }
      // A body the keeper will not let go of is worth one more OUTER attempt (it re-observes,
      // re-gates, and cancels again). Any other refusal is an answer and is returned.
      if (isBusyRefusal(sent)) continue;
      return { ok: false, why: `the broker refused the walk to ${to}: ${why}`,
               refused: sent?.refused ?? null, never_started: true };
    }
    launched++;
    const launchedAt = Date.now() - 2000;   // a little slack for clock skew between processes
    // NO SLACK FOR A VERDICT. `send()` itself cancels whatever was walking (the hold's release, the
    // broker's cancel_movement) moments before the travel is accepted; those clear-the-way cancels
    // must never read as somebody else ending this walk, so the terminal check starts here.
    const takenSince = Date.now();

    // A SURVIVAL PAUSE IS NOT A FAILED ATTEMPT, AND IT DOES NOT SPEND THE BUDGET.
    //
    // Robin (t8), prod 2026-11-05: walking 2143 -> 713 on a 327s budget, the keeper's play_dead
    // rung ("rest at the safe wall instead of logging off") took the body at 22:33:38 and HELD
    // the order as a suspended journey. The budget ran on through the rest, the walk counted the
    // attempt as failed, healed, cancelled the keeper's own resume of it to re-issue, and after
    // three attempts reported "did not reach 713" -- while the keeper went on walking the order
    // the script had already given up. Operator: "It should never drop the order: if it stops to
    // rest it should then continue the previous order when it finishes resting."
    //
    // So each poll asks WHERE THE ORDER STANDS (walkOrderState): paused by the keeper -> the
    // clock stops; resumed -> the walk gets a fresh budget from there; ended by somebody who is
    // not the keeper (an operator cancel, a newer order) -> terminal, with their reason, and never
    // re-issued over them. Bounded: at most `survivalPauseMs` of pause per walk, after which the
    // old rules (re-observe, heal, re-issue) apply.
    const pauseCap = Number.isFinite(ctx.survivalPauseMs) ? ctx.survivalPauseMs : SURVIVAL_PAUSE_MS;
    let until = Date.now() + budget, lastPoll = Date.now(), paused = null;
    const orderState = async (now) => {
      const quick = walkOrderState({ movement: now.movement }, { mine, to, since: takenSince });
      if (quick.state === 'live') return quick;
      const ap = await call('autopilot', { agent, action: 'status' }, 30_000).catch(() => null);
      const st = walkOrderState({ movement: now.movement, autopilot: ap }, { mine, to, since: takenSince });
      const decision = (ap?.autopilot_status ?? ap)?.last_decision;
      if (st.state === 'paused' && decision?.stage === 'passArm' &&
          Number.isFinite(decision.bulk_free) && decision.bulk_free < decision.needs) {
        const r = await ctx.holds?.get(agent)?.retirePackBlockedJourney?.(to, mine, launchedAt);
        if (r?.retired) return { state: 'pack_blocked', ...r };
      }
      return st;
    };
    while (Date.now() < until) {
      await sleep(ctx.pollMs);
      const now = await observe(agent);
      if (Number(now.room) === to) return { ok: true, room: to, ...preemptedFields(),
                                            ...(pauseSpent ? { survival_paused_s: Math.round(pauseSpent / 1000) } : {}) };
      notePreemptions(now, launchedAt);
      if (now.dead) return { ok: false, why: withCause('died en route'), dead: true, ...preemptedFields() };
      const st = await orderState(now);
      const t = Date.now(), dt = t - lastPoll;
      lastPoll = t;
      if (st.state === 'taken')
        return { ok: false, terminal: true, taken_by: st.by, ...preemptedFields(),
                 why: `the walk to ${to} was ended by ${st.by}, not by the keeper: ${st.why} — ` +
                      'not re-issued, because that would override them' };
      // A REFUSAL IS NOT A PAUSE. The keeper's policy refused the walk (safe_legs_required) and holds it suspended;
      // its resume re-sends the same travel from the same square into the same refusal (Fozzie, 2026-12-04).
      if (st.state === 'refused')
        return { ok: false, terminal: true, refused: st.trigger, ...preemptedFields(),
                 why: `the keeper REFUSED the walk to ${to} (${st.trigger}) — a policy refusal, not a survival ` +
                      'pause: re-issuing repeats it. ' + (st.trigger === 'safe_legs_required'
                        ? 'Its safe_legs.required makes a safe-leg room on this road impassable from where it stands; ' +
                          'set safe_legs to null (or required:false) or walk it out by another door first'
                        : 'Change the policy or the road first') };
      if (st.state === 'pack_blocked')
        return { ok: false, outcome: 'travel_pack_blocked', ...preemptedFields(),
                 why: `the walk to ${to} cannot resume unarmed with ${st.bulk_free}/${st.needs} free bulk — ` +
                      'the keeper retired the suspended route so the pack can be cleared' };
      if (st.state === 'paused') {
        if (!paused) {
          paused = { at: t, trigger: st.trigger };
          ctx.log(agent, `the keeper PAUSED the walk to ${to} for survival (${st.trigger ?? 'a survival rung'}) ` +
                         'and holds the order — waiting for it to resume; this is not a failed attempt');
        }
        const credit = Math.max(0, Math.min(dt, pauseCap - pauseSpent));
        pauseSpent += credit;
        until += credit;
        if (credit < dt && !paused.capped) {
          paused.capped = true;
          ctx.log(agent, `the walk to ${to} has been paused for survival for ${Math.round(pauseSpent / 1000)}s ` +
                         'in all — the pause allowance is spent, so the budget runs again');
        }
      } else if (paused) {
        const held = Math.round((t - paused.at) / 1000);
        if (st.state === 'live') {
          ctx.log(agent, `the keeper RESUMED the walk to ${to} after ${held}s of survival — ` +
                         'giving the resumed walk a fresh budget');
          if (pauseSpent < pauseCap) until = Math.max(until, t + budget);
        } else ctx.log(agent, `the survival pause on the walk to ${to} ended after ${held}s without a resume ` +
                              '— back to the ordinary budget');
        paused = null;
      }
    }
  }
  if (!launched)
    return { ok: false, never_started: true, refusals: sends,
             why: `never even set out for ${to}: every attempt was refused before a packet was ` +
                  `sent (${[...new Set(sends)].join('; ')}). This is CONTENTION, not a mover ` +
                  `failure — do not read it as one, and do not record it as one` };
  // A PRE-EMPTED WALK SAYS WHO PRE-EMPTED IT, FIRST. "did not reach 714 in three attempts" was
  // the whole account of a walk the keeper's shelter rung cancelled three times (2026-10-04).
  const last = preempted[preempted.length - 1];
  const cancelText = p => (p.summary ?? describePreemption(p)).replace(/^walk to \S+( ordered by \S+)? /, '');
  return { ok: false, launched, refusals: sends, ...preemptedFields(),
           why: (last ? `walk to ${to} ${cancelText(last)}; ` : '') +
                `did not reach ${to} in three attempts (${launched} of them actually set out` +
                `${sends.length ? `, ${sends.length} refused before sending a packet: ` +
                  `${[...new Set(sends)].join('; ')}` : ''})` +
                (preempted.length > 1 ? `; cancelled ${preempted.length} times by another issuer: ` +
                  preempted.map(cancelText).join('; ') : '') +
                (last && posture ? `; ${posture}` : '') };
}

/**
 * DEATH LOSES THE CARGO, NOT THE ERRAND.
 *
 * Operator correction, 2026-09-03: "death interrupts the selling portion, but technically for
 * our purposes you can still go to Tos, buy the reagents (using banked funds) and return to
 * Castle Victoria." That is right, and my first version was wrong — it ended the whole trip,
 * which throws away a journey that is still most of the way to being worth making. What death
 * actually destroys is the PACK: the loot is on the floor where it fell, and so is the purse.
 * The bank balance is untouched, and the bank is the point of the bank.
 *
 * So the body is handed back so the keeper's recovery faculty can get it out of the Underworld
 * on its own one-second clock — that decision is never ours — and this waits for it to come
 * back alive, then re-claims it and reports the purse that survived, which is normally zero.
 */
// ---------------------------------------------------------------- holding a KEEPER, not a shell
//
// `busy` DOES NOT STOP THE KEEPER DRIVING. It was never meant to: it says "an operation is in
// flight" so the fleet's stall detectors step over the character, and on a keeper-backed broker
// it is set on the broker's own shell object, which is not the thing holding the socket. The
// keeper's `/state` has no busy field at all.
//
// So for most of 2026-09-02 this runner and twenty-one keepers were steering the same bodies.
// A peer session measured it: t12 reached the Tos bank at 06:41:49, its own confine (roam:false,
// home 39) walked it back toward Castle Victoria, and the runner re-issued the walk from room 38
// — a second crossing of the killing ground for nothing. t11 went nowhere in twelve minutes
// because its keeper was homing while the runner believed it was walking to 54. And the keeper's
// economy stayed live throughout, banking t12's purse from 5,602 down to walking_money 1,000 the
// moment it stood next to a teller, which is why the errand's own withdrawal arithmetic kept
// coming out wrong.
//
// THE FIX IS NOT `stop`. `Autopilot.stop()` without `hard` calls `goInert`, which puts out the
// survival ladder — and walking an inert character across these roads is exactly what killed
// Cccc on 2026-08-21. An errand may do that inside a town; a journey across the Cragged
// Mountains may not.
//
// What reaches the real driver AND leaves the ladder armed is the faculty lease the keeper
// process exposes itself: `commander_claim` takes work, movement and economy and leaves the four
// protected ones — identity, mortality, survival, recovery — with the keeper, which is the
// boundary this repository is built around. The keeper caps the lease at 30s, so it has to be
// heartbeaten; that cap is the point, because a runner that dies stops beating and the character
// is its keeper's again within half a minute.
const KEEPER_FACULTIES = Object.freeze(['work', 'movement', 'economy']);
const KEEPER_LEASE_MS = 30_000;        // the keeper's own ceiling; asking for more is clamped
// OVERRIDABLE FOR ONE REASON: A TEN-SECOND BEAT IS UNTESTABLE, AND THE BUG BELOW LIVED IN THE
// BEAT. The same argument `budgetFloorMs` makes further down — a path no offline test can reach
// is a path bugs live in — and the same shape of fix.
const KEEPER_BEAT_MS = Number(process.env.M59_KEEPER_BEAT_MS) > 0
  ? Number(process.env.M59_KEEPER_BEAT_MS) : 10_000;
// AND THE BROKER-SIDE `busy` WINDOW, WHICH IS A SEPARATE LEASE ON A SEPARATE CLOCK AND WAS
// NEVER RENEWED.
//
// Two facts sit on a character and they are not the same fact. The keeper CLAIM says who is
// steering, and it is `takeable: true` on purpose — a bot quietly holding nine characters must
// not grey them out. `busy` is the one that says an operation is IN FLIGHT, and it is the only
// one that makes anything step over the character: `isTakeable` is false only while it is set,
// and that is the exact test DUM's first rule (`respect-commitment`), `m59-supervise.mjs`'s
// unstick round and the broker's own weapon-errand sweep all make.
//
// `declareBusy` leases it for five minutes by default and `busyStatus()` clears it on READ the
// moment it expires. `fleetScript` declared it once, at the start, and then heartbeat the
// KEEPER lease every ten seconds for the rest of the errand — so five minutes into any errand
// longer than five minutes, the character silently went back to `{kind:'bot', takeable:true}`
// and every one of those callers was free to retarget it. A disciple quest runs ten to thirty
// minutes. The claim held the whole time, which is why this never looked like a hole: the
// character was genuinely still held, and was advertised as available.
//
// Two minutes rather than the fifteen-minute ceiling for the same reason the keeper lease is
// thirty seconds against a ten-second beat: the lease is what protects the fleet from a runner
// that stopped answering, so it is sized to a handful of missed beats and not to the errand.
const BUSY_LEASE_MS = 120_000;

let keeperPortsPromise = null;
let keeperPortsAt = 0;
/**
 * Which port is whose. SCANNED, never computed: a keeper can be re-allocated off its default
 * slot, and a broker that guesses a port and commands whoever answers is a failure this
 * repository has already paid for. Every keeper names itself on `/live`, and the write path
 * refuses an order addressed to a different agent, so a wrong guess is refused rather than obeyed.
 */
async function keeperPorts(fleet, { wantAgent = null, maxAgeMs = 30_000 } = {}) {
  // A SCAN CACHED FOR EVER IS A MAP OF A FLEET THAT HAS MOVED ON. Keepers restart about once
  // a minute and each comes back with a NEW PID, so a driver that scanned once at startup is
  // addressing pids that are gone — and `addressedToUs` compares agent AND character AND pid,
  // so every write it sends is refused silently. Worse: one of those refused writes is the
  // ROUTE request, whose caller falls back to `walking without a trap check on the path`.
  const fresh = keeperPortsAt && Date.now() - keeperPortsAt < maxAgeMs;
  if (keeperPortsPromise && fresh) {
    const map = await keeperPortsPromise;
    if (!wantAgent || map.has(String(wantAgent))) return map;
  }
  keeperPortsAt = Date.now();
  keeperPortsPromise = (async () => {
    const found = new Map();
    let band;
    try {
      const mod = await import('./runtime/keeper-bands.mjs');
      // A CHECKOUT MAY HOLD ITS OWN REGISTRY. `substrate/keeper-bands.json` is this machine's
      // answer; a lab tree, or a suite that must not scan a live band, points somewhere else.
      // Absent, `registryPath(undefined)` is the default, so this changes nothing by itself.
      band = mod.lookupKeeperBand(fleet,
        { registryPath: process.env.M59_KEEPER_BAND_REGISTRY || undefined });
    } catch { return found; }
    if (!band) return found;
    const probes = [];
    for (let port = band.base; port <= band.end; port++)
      probes.push(fetch(`http://127.0.0.1:${port}/live`, { signal: AbortSignal.timeout(700) })
        .then(r => r.ok ? r.json() : null)
        // THE WHOLE IDENTITY TUPLE, because a write must carry all three. `addressedToUs`
        // requires agent AND character AND the keeper's own pid, and supplying only the agent
        // fails the check with the memorable message `this keeper is "t13", not "t13"` — every
        // part must be present before any part is compared. `/live` hands over all three,
        // which is exactly why it is exempt from the addressing rule it enforces.
        .then(v => { if (v?.agent) found.set(String(v.agent),
          { port, character: v.character, pid: v.pid }); })
        .catch(() => {}));
    await Promise.all(probes);
    // AND THE KEEPER THAT IS ACTUALLY DRIVING. A character a person relinquished to a spectate keeper
    // (m59-spectate-route.mjs) has its band keeper alive and OFFLINE; the lease below was taken there,
    // and the spectate keeper steering the body went on with nothing held. A proven spectate keeper
    // replaces the band entry, the same decision the broker and scanKeepers make.
    try {
      const { overlaySpectateKeepers } = await import('./m59-keeper.mjs');
      await overlaySpectateKeepers(found, { fleet });
    } catch { /* no spectate keeper is evidence of none; the band answer stands */ }
    return found;
  })();
  return keeperPortsPromise;
}

/**
 * ASK THE MOVER WHAT IT THINKS OF ITS OWN NEXT STEP. `/movecheck` runs `validateFineTarget`
 * for the four cardinals and reports the refusal reason per direction — the only thing in
 * this stack that has been right about a contested room.
 *
 * KNOWN LIMIT: FOUR CARDINALS ONLY, from where the body already is. Diagonals cannot be asked.
 */
async function keeperMovecheck(who) {
  const q = new URLSearchParams({ agent: who.agent, character: who.character ?? '',
                                  keeper_pid: String(who.pid ?? '') });
  const r = await fetch(`http://127.0.0.1:${who.port}/movecheck?${q}`,
                        { signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!Array.isArray(j?.neighbors)) return null;
  return j.neighbors.map(n => ({
    dir: n.dir, row: n.to?.row, col: n.to?.col,
    blocked: n.validation ? !!n.validation.blocked : null,
    reason: n.validation?.reason ?? null,
  }));
}

// THE TIMEOUT HAS TO FIT THE VERB, AND 20s DOES NOT FIT A FIGHT.
//
// This was a flat 20 seconds, which is generous for a read and far too short for an
// exchange: a swing is about 2.9s on the wire, so a twelve-round fight is half a minute
// before the closing walk that precedes it. Measured 2026-09-17 on the farm loop — seven
// fights landed and six came back "The operation was aborted due to timeout", and because
// the step is optional those read as a character that simply did not fight. A cap shorter
// than the action it is capping does not protect anything; it just loses the result of work
// the keeper went on to do anyway.
async function keeperCall(who, name, args, timeoutMs = 20_000) {
  sendable();
  const r = await fetch(`http://127.0.0.1:${who.port}/action`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...callerHeaders('m59-fleetscript') },
    // All three identity parts at the TOP level. The keeper checks the order is addressed to
    // it before it will even say whether the character is logged in, and a partial address is
    // refused rather than half-honoured.
    body: JSON.stringify({ name, agent: who.agent, character: who.character,
                           keeper_pid: who.pid, args }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return r.json().catch(() => ({}));
}

/**
 * ONE KEEPER ACTION FOR A VERIFY STEP, addressed the way the `fight` step addresses it. A long
 * verify loop (practice-bow) needs the keeper's own `fight` — close, swing, loot — and the broker's
 * snapshot session cannot run one on a keeper-backed character. Never throws.
 */
async function keeperActionFor(fleet, agent, name, args = {}, timeoutMs = 120_000) {
  try {
    const ports = await keeperPorts(fleet, { wantAgent: agent });
    const entry = ports?.get?.(agent);
    if (!entry) return { error: 'no keeper port for this agent' };
    return await keeperCall({ ...entry, agent }, name, args, timeoutMs);
  } catch (e) { return { error: e?.message ?? String(e) }; }
}

/**
 * Take work, movement and economy off the keeper for the duration and keep them. Returns a
 * release function that is safe to call twice.
 */
export async function holdKeeper(ctx, agent, fleet) {
  // `wantAgent`: a keeper that restarted since the last scan is on a NEW pid, and a claim
  // addressed to the old one is refused rather than obeyed — which reads as "the keeper would
  // not yield" and is really "we asked a ghost".
  const ports = await keeperPorts(fleet, { wantAgent: agent });
  const entry = ports.get(agent);
  const who = entry && { ...entry, agent };
  // A KEEPER THAT RESTARTS MID-RUN IS ON A NEW PID, AND AN ORDER ADDRESSED TO THE OLD ONE IS REFUSED:
  // "the order is addressed to a keeper process that has been replaced". `who` was resolved once for
  // the run's whole life, so after a rolling keeper restart every cancel and heartbeat went to a ghost
  // (2026-09-27, a disciple drill logged it twice after the roll). Re-scan on that refusal and retry
  // once, in place, so every closure below sees the new keeper.
  //
  // AND THE STANDARD RESTART MOVES THE KEEPER TO A NEW PORT. The no-logout keeper handoff
  // (warRestartKeeper) brings the replacement up on a free port in the band, so after a roll the
  // cached port is either silent or ANOTHER agent's keeper, which refuses with `mismatch` set --
  // "this keeper is agent t14, not t13" was a come-home run's release after the -19 roll
  // (prod-deploy-84, 2026-10-01). Any addressing refusal re-scans, and so does a REFUSED
  // CONNECTION -- but never a timeout: a slow verb (a fight) timing out has been delivered, and
  // re-sending it would issue it twice.
  const stale = r => r?.mismatch != null || r?.unreachable === true ||
    /has been replaced|addressed to a keeper process|this keeper is/i.test(String(r?.error ?? ''));
  const refused = e => /ECONNREFUSED|ECONNRESET/.test(String(e?.cause?.code ?? e?.code ?? ''));
  const refresh = async () => {
    const fresh = (await keeperPorts(fleet, { wantAgent: agent, maxAgeMs: 0 }).catch(() => null))?.get(agent);
    if (!fresh || !who || (fresh.port === who.port && fresh.pid === who.pid)) return false;
    Object.assign(who, fresh, { agent });
    return true;
  };
  const ask = async (name, args, timeoutMs) => {
    const r = await keeperCall(who, name, args, timeoutMs)
      .catch(e => { if (refused(e)) return { unreachable: true, error: e.message }; throw e; });
    return stale(r) && await refresh() ? keeperCall(who, name, args, timeoutMs) : r;
  };
  const cancelNow = async () => {
    const send = () => fetch(`http://127.0.0.1:${who.port}/cancel`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...callerHeaders('m59-fleetscript') },
      body: JSON.stringify({ agent: who.agent, character: who.character, keeper_pid: who.pid,
                             why: `fleetscript ${ctx.name} taking the body`.slice(0, 80),
                             origin: ctx.origin ?? currentCallOrigin() }),
      signal: AbortSignal.timeout(20_000) }).then(r => r.json())
      .catch(e => ({ error: e.message, ...(refused(e) ? { unreachable: true } : {}) }));
    const r = await send();
    return stale(r) && await refresh() ? send() : r;
  };
  if (!who) {
    // NOT FATAL AND NOT SILENT. A broker-run session has no keeper process to lease from, and
    // the broker-side claim is then the whole story. Saying so matters because the difference
    // between "held" and "believed held" is the bug this whole block exists to close.
    ctx.log(agent, 'no keeper process answered on this fleet band — running against the ' +
                   'broker shell alone, so the keeper cannot be steering');
    return { ok: false, cancelJourney: async () => {}, release: async () => {} };
  }
  // A KEEPER THAT STOPS ANSWERING BETWEEN THE SCAN AND THE CLAIM IS NOT AN ERRAND-KILLING
  // EXCEPTION. Keepers restart about once a minute, so that window genuinely contains keeper
  // deaths — and an uncaught `fetch` rejection here took the WHOLE agent out with a bare
  // `connection refused`, naming neither the character nor what was attempted. The branch
  // below already has an honest answer for a keeper we cannot lease from; this routes into it.
  const runner = { pid: process.pid, run_id: ctx.runId ?? null };     // so the keeper sees it when this process is gone
  const claimOnce = () => ask('commander_claim', {
    faculties: KEEPER_FACULTIES, by: `fleetscript:${ctx.name}`, ...runner,
    lease_ms: KEEPER_LEASE_MS, why: `fleet errand: ${ctx.name}`,
  }).catch(e => ({ error: `keeper :${who.port} did not answer the claim (${e.message}) — ` +
                          `it has probably restarted since the port scan` }));
  let claim = await claimOnce();
  const ledOf = c => c?.refused?.find?.(r => r.code === 'commander') ?? null;
  for (const until = Date.now() + LED_WAIT_MS, first = ledOf(claim); ledOf(claim) && Date.now() < until; claim = await claimOnce()) {
    if (first) ctx.log(agent, `waiting: ${ledOf(claim).why}`);
    await sleep(LED_POLL_MS);
  }
  if (ledOf(claim)) throw Error(`keeper lease refused: ${ledOf(claim).why}`);
  const got = (Array.isArray(claim?.granted) ? claim.granted : Object.keys(claim?.faculties ?? {}))
    .filter(f => KEEPER_FACULTIES.includes(f));
  const busyRefusal = claim?.refused?.find(r => r.code === 'busy');
  if (busyRefusal) throw Error(`keeper lease refused: ${busyRefusal.why}`);
  if (claim?.error || !got.length) {
    ctx.log(agent, `the keeper would not yield work/movement/economy: ${claim?.error ?? 'refused'}`);
    return { ok: false, cancelJourney: async () => {}, release: async () => {} };
  }
  ctx.log(agent, `holding ${got.join(', ')} on ${who.spectate ? 'the spectate keeper driving a relinquished character' : 'keeper'} ` +
                 `:${who.port} — survival stays with the keeper`);

  // AND THE JOURNEY THAT IS ALREADY IN FLIGHT, WHICH THE CLAIM DOES NOT TOUCH.
  //
  // Taking the faculties is not taking the body. A `travelJob` started before we arrived
  // keeps running — it is a JOB, not a faculty — and every travel this errand issues then
  // comes back `"<agent> is busy: walk to Upstairs in Castle Victoria"`. The claim reports
  // full success while it happens, so it reads as a working hold that is being ignored.
  //
  // Measured on prod, 2026-09-04: three characters stranded in Ukgoth, claim granting
  // movement/work/economy every eight seconds for six minutes, and all three still walking
  // the castle patrol's route — `commander_claim` answered
  // `social: {owner: "inert:travelling to Upstairs in Castle Victoria"}`, which is the only
  // place the in-flight journey was visible at all. Adding this one call was the difference
  // between "refused: is busy" on every round and all three accepting the new destination.
  //
  // `/cancel` and not `release`: release ends the job slot AND hands the faculties back,
  // which would undo the claim we just took. This only bumps the movement generation, which
  // is what ends the walk.
  const cancelled = await cancelNow();
  if (cancelled?.error) ctx.log(agent, `could not clear the journey in flight: ${cancelled.error}`);

  // Establish busy under the NEW socket owner's claim before returning the hold.
  // The broker's earlier announcement can belong to the prior director. Waiting
  // for its first renewal changes owner mid-walk and declareBusy cancels our own
  // journey (Raphael, 2026-09-28). This also covers a replacement keeper.
  const busy = await ask('autopilot_busy', { by: `fleetscript:${ctx.name}`,
    kind: 'fleetscript', label: ctx.name, lease_ms: BUSY_LEASE_MS });
  if (busy?.error || busy?.refused) {
    await ask('commander_release', { faculties: KEEPER_FACULTIES,
      by: `fleetscript:${ctx.name}` }).catch(() => {});
    throw Error(`keeper busy announcement refused: ${busy.error ?? busy.refused}`);
  }

  let done = false, renewal = null, retiredPackBlocked = false, lent = false, led = false;
  // GUARANTEE: A DEAD BODY DOES NOT KEEP ITS LEASE.
  //
  // This beat used to have no opinion about whether the character was still alive — it just
  // re-took work, movement and economy every ten seconds, for ever. Leases fail back to the
  // keeper on LAPSE, which is the right direction on the wrong clock: a runner that is still
  // waiting for a step to finish keeps beating, so the lapse never comes.
  //
  // What that costs is specific. Identity, mortality, survival and recovery are this
  // repository's at the one-second clock and are never leased away — but LEAVING THE
  // UNDERWORLD IS A WALK, and walking is `movement`, which is leased. So a character that
  // dies while held arrives at full health in room 1 and stands there, with the only process
  // that knows the way out holding no permission to move. Measured on Loial, 2026-09-12:
  // dead in the Forest of Farol, idle in the Underworld, beat still running.
  //
  // Releasing is strictly better than pausing. The errand is over either way — the body it
  // was driving is in the Underworld — and handing back early costs nothing a lapse would
  // not have cost thirty seconds later.
  const releaseNow = async (why) => {
    if (done) return;
    done = true;
    clearInterval(beat);
    await renewal;
    await ask('commander_release',
      { faculties: KEEPER_FACULTIES, by: `fleetscript:${ctx.name}` }).catch(() => {});
    ctx.log(agent, why ?? 'gave work, movement and economy back to the keeper');
  };
  // GUARANTEE: A LEASE THAT LAPSED IS TAKEN BACK, AND THE BEAT DOES NOT WAIT ON THE BROKER.
  //
  // The beat used to renew only after a successful `observe` through the BROKER, and the
  // keeper's heartbeat renews only claims it still holds — an expired one is deleted on the
  // next read. So three slow broker answers in a row (30 s) lost the lease for good while this
  // side went on believing it held the body. Rehearsal 28 (2026-09-26): twenty-two raiders
  // casting door buffs at once, and at 10:35:25 the keepers of the raiders standing at the
  // ghost's door each walked off on a sell circuit to Barloque (113, 109), through Ukgoth;
  // eighteen then failed "could not get into room 40". The heartbeat now goes straight to the
  // keeper every beat, and when it renews less than we hold, the claim is taken again and the
  // walk the keeper started in the gap is cancelled.
  const by = `fleetscript:${ctx.name}`;
  // OUR OWN WALK IS NOT "WHATEVER THE KEEPER STARTED". The take-back below cancels the keeper's
  // job, and a walk this errand issued is a job in the same slot. A competing claimant (another
  // bot's lease restored, a DUM re-asserting) takes work and movement between beats, the retake
  // is right — and the cancel then killed the errand's own journey, every 30 s, for good:
  // 2026-09-27, disciple-arm, Animal "walking 599 -> 48" cancelled after 6 s ten minutes running
  // and never left 599; a walk to 104 failed 3 of 3 the same way. While a walk of ours is in
  // flight the retake still happens and the cancel does not.
  const own = { walkUntil: 0 };
  // THE DRIVER CAN CHANGE UNDER A RUNNING ERRAND: a person relinquishes the character to a spectate
  // keeper, or takes it back and the spectate keeper exits. Either way the lease is on a keeper that is
  // no longer steering. One small file read per beat says so (m59-spectate-route.mjs), and the re-scan
  // then points `who` at the driver, whose heartbeat renews nothing -- which the take-back below handles.
  const driverMoved = async () => {
    try {
      const { readSpectateBeat, spectateHolds } = await import('./m59-spectate-route.mjs');
      const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };
      const held = spectateHolds(readSpectateBeat(agent), { agent, pidAlive: alive });
      return held.holds ? held.pid !== who.pid : !!who.spectate;
    } catch { return false; }
  };
  const beat = setInterval(() => {
    if (done || lent) return;   // LENT to the keeper (harvest): no renewal and no take-back
    renewal ??= driverMoved().then(async moved => {
      if (!done && moved && await refresh()) {
        who.spectate = (await keeperPorts(fleet, { wantAgent: agent }).catch(() => null))?.get(agent)?.spectate === true;
        ctx.log(agent, `the keeper driving this character changed -- now ${who.spectate ? 'a spectate keeper' : 'its own keeper'} :${who.port}`);
      }
    }).catch(() => {}).then(() => done ? null : ask('commander_heartbeat', { by, ...runner, lease_ms: KEEPER_LEASE_MS })).then(async hb => {
      if (done) return;
      const renewed = Array.isArray(hb?.renewed) ? hb.renewed : null;
      if (!renewed || KEEPER_FACULTIES.every(f => renewed.includes(f))) { if (renewed) led = false; return; }
      const again = await ask('commander_claim', {
        faculties: KEEPER_FACULTIES, by, ...runner, lease_ms: KEEPER_LEASE_MS,
        why: `fleet errand: ${ctx.name} (lease lapsed, taken back)` }).catch(() => null);
      const got = (Array.isArray(again?.granted) ? again.granted : Object.keys(again?.faculties ?? {}))
        .filter(f => KEEPER_FACULTIES.includes(f));
      // Set aside for a person who leads this character: the keeper keeps our place and gives it back.
      const person = again?.refused?.find?.(r => r.code === 'commander');
      if (person) { if (!led) ctx.log(agent, `standing aside: ${person.why}`); led = true; return; }
      led = false;
      // A walk issued by a helper module (m59-inventory walkRoom) counts as the errand's own too.
      const walking = own.walkUntil > Date.now() ||
        (globalThis.__m59OwnWalks?.get?.(agent) ?? 0) > Date.now();
      ctx.log(agent, `the lease had lapsed (renewed ${renewed.join(', ') || 'nothing'}) — ` +
                     (!got.length ? 'and the keeper would not give it back'
                       : walking ? `took ${got.join(', ')} back and left the errand's own walk running`
                       : `took ${got.join(', ')} back and stopped whatever the keeper started`));
      if (!done && got.length && !walking) await cancelNow();
    }).catch(() => {}).finally(() => { renewal = null; });
    // The read is what makes this a guard rather than a timer, so a failed read must not be
    // mistaken for a death — an unreadable character keeps its lease and the next beat asks
    // again. Only a positive `dead` releases.
    observe(agent).then(at => {
      if (at?.ok && at.dead)
        return releaseNow('died while held — handing movement back so the keeper can leave ' +
                          'the Underworld, which is a walk and therefore needs the faculty ' +
                          'this lease was holding');
    }).catch(() => {});
  }, KEEPER_BEAT_MS);
  beat.unref?.();
  return {
    ok: true,
    /**
     * STOP THE WALK WE STARTED. A runner that exits does not cancel the journey it issued:
     * `travelJob` lives in the KEEPER, so killing the runner leaves a character walking a
     * route nobody is watching any more. t10 died in the Cragged Mountains at 06:50:16Z on
     * 2026-09-03, one minute after its wave was killed, still carrying out the last travel
     * the dead runner had asked for. A stopped wave was not a stopped wave.
     *
     * The keeper's own `release` ends the job slot and the keeper hold, which is the one
     * definition of both — so this is the cancel, and it has to happen before the faculties
     * go back or the keeper inherits a journey it never chose.
     */
    cancelJourney: async why => {
      if (retiredPackBlocked) return;
      const r = await ask('release', { why: why ?? 'the errand ended' })
        .catch(e => ({ error: e.message }));
      if (r?.error) ctx.log(agent, `could not cancel the journey: ${r.error}`);
      return r;
    },
    release: () => releaseNow(),
    /** This run's walk ends, and nothing the keeper does for itself (m59-errand-end.mjs). `release` above ends a hold, not a walk. */
    endWalk: why => ask('end_errand', { by, ...runner, why, walk_only: true }).catch(e => ({ error: e.message })),
    /** All that is this run's in the keeper: walk, open trade, faculties, busy mark. */
    end: async why => {
      done = true; clearInterval(beat);
      const r = await ask('end_errand', { by, ...runner, why }).catch(e => ({ error: e.message }));
      if (r?.ended !== true) await ask('commander_release', { faculties: KEEPER_FACULTIES, by }).catch(() => {});
      return r;
    },
    /**
     * LEND THE BODY TO THE KEEPER, AND TAKE IT BACK. `harvest` hands the hunt to the keeper's farm posture, and a
     * keeper whose work faculty is leased yields directional action -- it reports "hunting" and never swings. The
     * step used to free only the fleet `busy` mark, while this beat kept renewing the faculty claim (and took it
     * back as "lapsed" if anything dropped it): 2026-11-14, three fighters stood 12 minutes beside the orc pit boss,
     * and every --farm-allow trip of the night farmed 0. Lending stops the beat and releases the faculties.
     */
    lend: async why => {
      if (done || lent) return;
      lent = true;
      await renewal;
      await ask('commander_release', { faculties: KEEPER_FACULTIES, by }).catch(() => {});
      ctx.log(agent, why ?? 'lent work, movement and economy to the keeper');
    },
    reclaim: async () => {
      if (done || !lent) return !done;
      lent = false;
      const again = await ask('commander_claim', { faculties: KEEPER_FACULTIES, by, ...runner, lease_ms: KEEPER_LEASE_MS,
        why: `fleet errand: ${ctx.name} (taking the body back after lending it)` }).catch(() => null);
      const got = (Array.isArray(again?.granted) ? again.granted : Object.keys(again?.faculties ?? {}))
        .filter(f => KEEPER_FACULTIES.includes(f));
      ctx.log(agent, got.length ? `took ${got.join(', ')} back` : 'the keeper would not give the body back');
      return got.length > 0;
    },
    isLent: () => lent,
    retirePackBlockedJourney: async (to, origin, since) => {
      const r = await ask('retire_pack_blocked_journey', { to, origin, since }).catch(() => null);
      if (r?.retired === true) retiredPackBlocked = true;
      return r;
    },
    /** A walk this errand issued, in flight until `untilMs`: a take-back must not cancel it. */
    ownWalk: untilMs => {
      retiredPackBlocked = false;
      own.walkUntil = Math.max(own.walkUntil, Number(untilMs) || 0);
    },
    endOwnWalk: () => { own.walkUntil = 0; },
  };
}

async function recoverFromDeath(ctx, agent, budgetMs) {
  await call('autopilot', { agent, action: 'free', by: `fleetscript:${ctx.name}` }, 30_000).catch(() => {});
  await call('autopilot', { agent, action: 'revive' }, 30_000).catch(() => {});
  const until = Date.now() + budgetMs;
  try {
    while (Date.now() < until) {
      await sleep(ctx.pollMs);
      const now = await observe(agent);
      // ON ITS FEET NEEDS A ROOM. A status with no room in it is not evidence of life: `dead` is
      // read off the room NAME, so a keeper that stalled mid-answer (3-7 s event-loop blocks in its
      // Underworld node solve, shadow fleet 2026-12-08) read as revived, "back on its feet in room
      // null". Re-taking the body then cancelled the keeper's walk -- the node solve itself -- and
      // spent one of the character's two lifetime node attempts.
      if (!now.ok || now.dead || now.room == null || Number(now.room) === 1) continue;
      const inv = await call('inventory', { agent }, 40_000).catch(() => ({ items: [] }));
      const purse = purseOf(inv.items || []);
      ctx.log(agent, `back on its feet in ${now.roomName || 'room ' + now.room} at ${now.hpText}` +
                     ` with ${purse}sh — the loot is gone, the bank is not`);
      return { ok: true, purse };
    }
    return { ok: false, why: `did not come back within ${Math.round(budgetMs / 1000)}s` };
  } finally {
    await call('autopilot', { agent, action: 'busy', by: `fleetscript:${ctx.name}`, kind: 'fleetscript',
      label: ctx.name, lease_ms: BUSY_LEASE_MS }, 30_000).catch(() => {});
  }
}

// ---------------------------------------------------------------- run-time step fields
//
// A STEP MAY LEARN ITS ARGUMENT FROM AN EARLIER STEP, AND THE GAME SOMETIMES INSISTS ON IT.
//
// `steps` is compiled ONCE per agent, before anything walks — which is most of what makes
// this file able to refuse a bad plan cheaply, and it is exactly wrong for the errands where
// the SERVER picks the destination. The disciple quests are the clean example: you say
// "disciple" to a priestess and she replies naming one monster out of three (Kraanan) or one
// NPC out of three to five (Shal'ille, Faren, Qor), rolled per quest instance. There is no
// way to know before the say, and the reply is the only place it is ever stated
// (questnode.kod:67, `NPC_quote_to_one`).
//
// The alternative a script reaches for is a hand-rolled leg inside a `verify` callback, and
// that is the thing this whole file exists to stop: the lease has taken movement, so the
// keeper is watching rather than driving, and a body walked by hand dies at 50% against a 70%
// flee line with every safety correctly armed and nobody holding them.
//
// So: the SHAPE stays static — every step, in order, checkable before the first footfall —
// and named fields may be a function of the run state instead of a value. `bank`'s `amount`
// has worked this way since it was written; this generalises that one line rather than
// inventing anything. `state.results` is keyed `"<index>:<verb>"`, so step 3 reads what step
// 1 heard.
//
// RESOLVED BEFORE THE CONTROL GUARD, deliberately. `controlViolation` reads strings out of
// the step to catch a plan that drives a character it never declared, and it cannot see
// through a closure. Resolving first means a run-time-chosen value is inspected exactly like
// a literal one — a dynamic field must not be a way to smuggle a character name past the
// guard that exists to catch exactly that.
const DYNAMIC_FIELDS = Object.freeze({
  walk: ['to'],
  say: ['text', 'to'],
  fight: ['target'],
  bank: ['amount'],
  // A purchase the errand did not know it would make until the game told it: a quest that
  // asks for an item names one the plan could not have known. `lines` stays a list of
  // `{match, amount}` either way — only WHICH list is decided at run time.
  shop: ['seller', 'lines'],
  // WHERE AN NPC IS STANDING IS NOT KNOWN UNTIL SOMEBODY LOOKS. A wanderer moves, and even a
  // `MOB_NOMOVE` one is only findable by reading the room — so an errand that has to get
  // within a few squares of a named NPC cannot write the square into its plan.
  // `room` alongside them, because a square only means anything in the room it was read in.
  // Both walkers already refuse when the body ends up somewhere else (`left_the_room`); what
  // they could not know is which room the TARGET came from, so a caller that looked in one room
  // and walked in another spent its whole budget on a coordinate that had stopped meaning
  // anything. See the `closeOn` note in fleetscripts/disciple-quest.mjs.
  crawl_to: ['col', 'row', 'room'],
  walk_to: ['col', 'row', 'room'],
  // THE SCARCE PLACE IS SOMETIMES CHOSEN AT RUN TIME TOO. A quest that sends every character
  // to whichever NPC the server rolled needs one gate per NPC, not one gate for the errand —
  // otherwise two characters with different destinations queue behind each other for nothing.
  gate: ['key'],
  // A FARM WHOSE ROOM IS FOUND BY SCOUTING. A soldier hunt does not know which flag room holds
  // troops until it has walked there and looked (fleetscripts/max-faction-shield.mjs).
  harvest: ['quarry', 'room'],
});

// A POSITION THE BROKER WITHHELD, ASKED OF `look` INSTEAD. `status` drops `you` whenever the keeper's
// state and its room view carry different room_wire tuples ("bound provenance withheld"), and on some
// rooms that is every read: Bunsen, 2026-10-07, in 598 under the Qor lift, twelve lift attempts in a row
// skipped because no crawl could aim -- while `look` answered r6c17 in 598 the whole time. So a status
// with no position is completed from `look`, and only when `look` names the SAME room: a position from
// another room is worse than none.
async function statusWithPosition(agent) {
  const st = await call('status', { agent, brief: true }, 30_000).catch(() => null);
  if (!st || (Number.isFinite(st?.you?.row) && Number.isFinite(st?.you?.col))) return st;
  const lk = await call('look', { agent }, 30_000).catch(() => null);
  const room = Number(st?.where?.num ?? st?.room?.num ?? st?.room_num ?? NaN);
  const lroom = Number(lk?.room?.num ?? NaN);
  if (Number.isFinite(lk?.you?.row) && Number.isFinite(lk?.you?.col) && Number.isFinite(room) && lroom === room)
    return { ...st, you: { ...(st.you ?? {}), col: lk.you.col, row: lk.you.row }, you_source: 'look' };
  return st;
}

// A SQUARE THAT RESOLVED TO NOTHING IS NOT A SQUARE, AND NULL IS THE WORST WAY TO SAY SO. `Number(null)` is 0, so a
// run-time col/row that came back null passed every finite test as r0c0 and was walked and crawled toward for a whole
// deadline: Raphael and Zoot in the Temple of Kraanan (801), 2026-10-31, "crawl_to: E -> r46c42 (46 from rnullcnull)" for
// minutes, and Zoot dragged off Qerti'nya's doorstep by disciple-quest's "nobody to approach" rungs. Both walk_to and
// crawl_to refuse it before moving; as an `optional` step that is the skip the plan meant.
const notASquare = v => v == null || v === '' || !Number.isFinite(Number(v));

export function resolveStep(step, state) {
  const fields = DYNAMIC_FIELDS[step?.do];
  if (!fields) return step;
  let out = step;
  for (const f of fields) {
    if (typeof step[f] !== 'function') continue;
    if (out === step) out = { ...step };
    out[f] = step[f](state);
  }
  return out;
}

async function runStep(ctx, agent, rawStep, state) {
  // A STAGE THAT IS NOT DUE (onlyWhen): skipped before its closures are resolved -- they may read run state the
  // stage's own first step would have set.
  if (!stepWhen(rawStep, state)) return { ok: true, skipped: 'not due (when)', when_skipped: true };
  // Every read below — including the control guard — sees values, never closures.
  const step = resolveStep(rawStep, state);
  // GUARANTEE 1, THE OTHER HALF: a script drives what it declared, and nothing else.
  //
  // The lock is taken over the DECLARED set, so a body outside it is a body this run never
  // locked — another driver may hold it and neither would be told. Most verbs take the
  // agent the step is running for, and for those this is nearly free; the case it exists
  // for is `act`, which forwards arbitrary arguments to any broker tool, so
  // `act('supply', { from: 't7', to: 't2' })` drives t7 from a script that named only t2.
  // That call is indistinguishable from a correct one until somebody reads the transit book.
  //
  // A DECLARED set REFUSES; a derived one WARNS ONCE. Every script written before `controls`
  // existed declares nothing, and a guard that breaks all of them the day it lands is a
  // guard that gets reverted rather than adopted. The warning is per-character rather than
  // per-step so a loop cannot bury the log.
  const bad = controlViolation({ step, agent, control: ctx.control, known: ctx.known });
  if (bad) return { ok: false, undeclared: bad.named, why: bad.error };
  if (ctx.control && !ctx.control.declared && !ctx.control.wildcard) {
    const stray = controlViolation({ step, agent, known: ctx.known,
                                     control: { ...ctx.control, declared: true } });
    if (stray && !ctx.controlWarned.has(stray.named)) {
      ctx.controlWarned.add(stray.named);
      ctx.log(agent, `WARNING — this step drives "${stray.named}", which the script never ` +
                     `declared. It is therefore NOT locked. Add controls: [...] at the top.`);
    }
  }
  switch (step.do) {
    case 'walk':
      return compiledWalk(ctx, agent, step.to, { minHealth: step.minHealth ?? ctx.minHealth,
                                                 despiteHazard: step.despiteHazard ?? null,
                                                 plateauOk: step.plateauOk ?? null, leaveRecoveryAt: step.leaveRecoveryAt ?? null,
                                                 keepConfinement: step.keepConfinement === true,
                                                 // for the incident record only: see plannedSkip
                                                 optional: !!rawStep.optional, dynamicTo: typeof rawStep.to === 'function' });

    // WAIT MY TURN AT A PLACE THAT ONLY FITS ONE. See the GATES block for the argument.
    case 'gate': {
      const key = step.key == null ? null : String(step.key);
      // A GATE ON NOTHING IS NOT A FREE PASS. A dynamic key that resolved to null would
      // otherwise serialize every agent behind the single gate called "null" — which is
      // exactly backwards from what a caller meant by leaving it open.
      if (!key) return { ok: true, skipped: 'no gate key — nothing to queue for' };
      state.gates ??= new Set();
      if (step.release) {
        const had = gateRelease(key, agent);
        state.gates.delete(key);
        return { ok: true, released: had, key,
                 ...(had ? {} : { skipped: `this character did not hold "${key}"` }) };
      }
      if (state.gates.has(key))
        return { ok: true, key, skipped: 'already held by this character' };
      const timeoutMs = step.timeoutMs ?? 900_000;
      const before = gateStatus().find(g => g.key === key);
      if (before?.holder && before.holder !== agent)
        ctx.log(agent, `waiting for "${key}" — ${before.holder} has it` +
                       (before.waiting.length ? `, ${before.waiting.length} ahead` : '') +
                       `, up to ${Math.round(timeoutMs / 1000)}s`);
      const got = await gateAcquire(key, agent, timeoutMs);
      if (!got.ok) return { ok: false, outcome: 'gate_timeout', key, ...got };
      state.gates.add(key);
      if (got.waitedMs > 1000)
        ctx.log(agent, `"${key}" is mine after ${Math.round(got.waitedMs / 1000)}s`);
      return { ok: true, key, waitedMs: got.waitedMs, queued: got.queued };
    }

    case 'bank': {
      const amount = typeof step.amount === 'function' ? step.amount(state) : step.amount;
      if (!(amount > 0)) return { ok: true, skipped: 'nothing to move' };

      // RULE 6 REACHES THE COUNTER TOO: THE PURSE IS THE RECEIPT, NOT THE SENTENCE.
      //
      // This step used to answer `ok` from the banker's PROSE alone — "Yevitan tells you,
      // 'Here are your 2500 shillings.'" — and never looked at whether the character was
      // carrying them afterwards. Shillings arrive on an event, exactly like a shop load, so
      // a read straight after the counter is a read of the past.
      //
      // Measured 2026-09-10, Loial at the Royal Bank of Jasper: the banker said the sentence
      // above and his purse read 0 for THIRTY SECONDS before showing 2500. Any caller that
      // withdrew and then sized a purchase against what it was carrying saw an empty purse
      // and concluded the withdrawal had failed. The same evening a resupply reported
      // `step 4 (shop) failed: nothing entered the pack`, honestly, because its courier
      // really did reach the merchant with three shillings — the bank leg had been skipped
      // and nothing checked.
      //
      // So wait for the EVIDENCE: first read that moves wins, and the timeout is only
      // reached when nothing is ever coming. The identical shape the shop step uses, for the
      // identical reason. A false negative unwinds a working errand; a false POSITIVE walks
      // a courier to a merchant it cannot pay, which is the more expensive of the two.
      // NOT `pack()`, DELIBERATELY. That helper swallows its own failure and answers `[]`,
      // which `purseOf` then reads as a purse of ZERO — the "null is not zero" trap this file
      // already carries a paragraph about, one layer down. An unreadable pack has to be
      // distinguishable from an empty one here or the guard below fires on a deposit whose
      // only sin was that the inventory call timed out.
      const purseNow = async () => {
        const inv = await call('inventory', { agent }, 60_000).catch(() => null);
        return Array.isArray(inv?.items) ? purseOf(inv.items) : null;
      };
      const purseBefore = await purseNow();
      // A WITHDRAWAL RAISES THE PURSE AND A DEPOSIT LOWERS IT, so the evidence is a MOVE in
      // the declared direction rather than a rise. Depositing and then reporting "the purse
      // never went up" would be a guard that fires on every correct deposit.
      const wantsMore = /withdraw/i.test(String(step.action));
      const settled = async (asked) => {
        if (purseBefore == null)
          // UNREADABLE IS NOT DISPROVEN. If the pack could not be read before the call there
          // is nothing to compare against, and calling that a failure would unwind an errand
          // over a missing instrument. Say so instead, and let the banker's sentence stand.
          return { ok: true, amount: asked, verified: false,
                   note: 'the purse could not be read, so the banker’s word is all there is' };
        const until = Date.now() + (ctx.packSettleMs ?? 15_000);
        let now = purseBefore;
        while (Date.now() < until) {
          const seen = await purseNow();
          if (seen != null) {
            now = seen;
            if (wantsMore ? now > purseBefore : now < purseBefore) break;
          }
          await sleep(Math.min(1500, ctx.pollMs));
        }
        const moved = wantsMore ? now - purseBefore : purseBefore - now;
        if (moved <= 0)
          return { ok: false, amount: asked, verified: false, purse: now,
                   outcome: 'counter_moved_nothing',
                   why: `the banker said yes and the purse did not move in ` +
                        `${Math.round((ctx.packSettleMs ?? 15_000) / 1000)}s ` +
                        `(${purseBefore} -> ${now}). Treat the sentence as unproven.` };
        return { ok: true, amount: asked, verified: true, moved, purse: now };
      };
      const ask = async n => {
        const r = await call('bank', { agent, action: step.action, amount: n }, 60_000)
          .catch(e => ({ error: e.message }));
        // The banker answers in PROSE and a refusal is a sentence, not an error.
        const said = String(r?.banker_said ?? r?.error ?? '');
        return { said, refused: /can't|cannot|only have|no /i.test(said) };
      };
      let out = await ask(amount);
      // THE REFUSAL NAMES THE ANSWER — TAKE IT.
      //
      // "But you only have 5313 shillings in your account!" is not a wall, it is a quote. On
      // 2026-09-03 t11 asked for 5,540 against a balance of 5,313, the step was skipped as
      // optional, and it walked to the apothecary with an empty purse and bought nothing —
      // 227 shillings short of a trip that had already cost a death. Withdrawing what the
      // banker just said is there turns a wasted journey into a full load.
      const named = out.refused && /withdraw/i.test(String(step.action))
        ? out.said.match(/only have\s+([\d,]+)\s+shilling/i) : null;
      if (named) {
        const affordable = Number(named[1].replace(/,/g, ''));
        if (Number.isFinite(affordable) && affordable > 0) {
          ctx.log(agent, `the banker refused ${amount} and named ${affordable} — taking that`);
          const retry = await ask(affordable);
          if (!retry.refused)
            return { ...(await settled(affordable)), said: retry.said.slice(0, 120),
                     asked: amount, note: 'withdrew the balance the banker named' };
          out = retry;
        }
      }
      if (out.refused)
        return { ok: false, said: out.said.slice(0, 120), amount,
                 why: `banker refused: ${out.said.slice(0, 80)}` };
      return { ...(await settled(amount)), said: out.said.slice(0, 120) };
    }


    // ─────────────────────────────────────────────── LAB SCENARIO STEPS. See `place` above for
    // why these exist and why they refuse on any fleet not named in M59_LAB_FLEETS.
    case 'place': {
      assertLabFleet('place()', ctx.fleet);
      const { row, col, room } = step;
      if (!Number.isInteger(row) || !Number.isInteger(col) || !Number.isInteger(Number(room)))
        return { ok: false, why: `place() needs an integer room and {row, col} — got ` +
                                 `room=${room} row=${row} col=${col}` };
      const D = await import('./m59-dm.mjs');
      const who = (await observe(agent).catch(() => null))?.character ?? ctx.characterOf?.(agent) ?? agent;
      const r = await D.relocate([who], Number(room), { row, col })
        .catch(e => ({ ok: false, why: e.message }));
      if (r?.ok === false) return { ok: false, why: `place(${room} @ ${col},${row}) refused: ${r.why}` };
      // READ IT BACK. A relocate that names an object the server renumbered lands somewhere
      // else and reports nothing — m59-dm.mjs's own header warns that ids move around a save.
      const now = await observe(agent).catch(() => null);
      const there = Number(now?.room) === Number(room);
      return { ok: there, room: now?.room ?? null,
               why: there ? undefined : `asked for room ${room}, ended in ${now?.room ?? 'nowhere'}` };
    }

    case 'heal': {
      assertLabFleet('healUp()', ctx.fleet);
      const D = await import('./m59-dm.mjs');
      const who = (await observe(agent).catch(() => null))?.character ?? ctx.characterOf?.(agent) ?? agent;
      await D.heal([who]).catch(() => null);
      const now = await observe(agent).catch(() => null);
      return { ok: true, health: now?.hpText ?? null };
    }

    case 'snapshot':
    case 'restore': {
      assertLabFleet(`${step.do}()`, ctx.fleet);
      const { join } = await import('node:path');
      const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
      const dir = join(REPO_ROOT, 'substrate', 'spikes');
      const file = join(dir, `${String(step.label ?? 'default').replace(/[^\w.-]/g, '_')}.json`);
      if (step.do === 'snapshot') {
        const seen = await observe(agent).catch(() => null);
        mkdirSync(dir, { recursive: true });
        // One file, many agents, merged — each agent's step writes its own row, and the runner
        // may be running them in parallel, so read-modify-write rather than overwrite.
        const held = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
        held[agent] = { room: seen?.room ?? null, health: seen?.hpText ?? null, at: Date.now() };
        writeFileSync(file, JSON.stringify(held, null, 1));
        return { ok: !!seen, saved: held[agent] };
      }
      if (!existsSync(file)) return { ok: false, why: `no snapshot named "${step.label}"` };
      const held = JSON.parse(readFileSync(file, 'utf8'))[agent];
      if (!held?.room) return { ok: false, why: `snapshot "${step.label}" has no row for ${agent}` };
      const D = await import('./m59-dm.mjs');
      const who = (await observe(agent).catch(() => null))?.character ?? agent;
      await D.relocate([who], Number(held.room), {}).catch(() => null);
      return { ok: true, restored_to: held.room };
    }

    case 'rest': {
      const want = { health: step.health ?? 0.9, vigor: step.vigor ?? null };
      // The SCRIPT-level waiver reaches here too, so `unsafe: { waives: ['safeRest'] }` on the
      // script is honoured exactly like the per-step one, banner and all.
      if (ctx.safeRestWaived && step.unsafe === undefined) step = { ...step, unsafe: { reason: ctx.safeRestWaived } };
      // THE WAIVER IS READ BEFORE ANYTHING WALKS, and a bare `unsafe: true` is refused.
      // A reason is the whole difference between a deliberate exception and a forgotten one,
      // and the same rule the script-level waiver keeps.
      if (step.unsafe !== undefined && step.unsafe !== null) {
        const reason = typeof step.unsafe === 'object' ? step.unsafe.reason : null;
        if (!reason || !String(reason).trim()) return { ok: false, outcome: 'unsafe_needs_reason',
          why: 'rest({ unsafe: true }) is refused. Resting in the open is what killed Waldorf ' +
               'four times on 2026-09-08; if an errand genuinely needs it, say why: ' +
               "rest({ unsafe: { reason: 'pulling a corpse out of 599, nowhere is safe' } })" };
        const r = await call('rest_up', { agent, to: want.health }, 300_000).catch(e => ({ error: e.message }));
        recordEvent(agent, 'rest_unsafe', { reason: String(reason).slice(0, 200), room: state.room ?? null });
        return { ok: !r?.error, outcome: 'rested_unsafe', waived: String(reason).slice(0, 200),
                 why: r?.error };
      }

      // A CHARACTER THAT IS NOT HURT DOES NOT NEED A WALL, AND WALKING IT TO ONE COSTS MORE
      // THAN THE REST WOULD HAVE GAINED. This step walked to a safe spot BEFORE asking whether
      // there was anything to heal: hk2 was standing at r8c28 in room 39 — the east doorway,
      // the ONE landing in that split room from which the mana node is reachable at all — and
      // a leading rest walked him to r2c4, into the crowd. Dead in four seconds.
      //
      // The order matters: this sits AFTER the waiver is judged, because `unsafe: true` with
      // no reason is a SHAPE error that must be refused whatever the body's health is.
      if (want.vigor == null) {
        const before = await observe(agent);
        if (before.ok && before.health != null && before.health >= want.health)
          return { ok: true, outcome: 'already_rested', at: before.hpText,
                   note: `${before.hpText} is already at or above the ${want.health} floor — ` +
                         `not walking to a wall for nothing` };
      }

      // IN A NO-COMBAT ROOM THE WHOLE ROOM IS THE SAFE SPOT. The server refuses every attack there (the room's own
      // NO_COMBAT flag, checked first in room.kod ReqSomethingAttack; m59-hazards isNoCombatRoom), so walking to a wall
      // buys nothing -- and the safe-spot book has no "working" wall in an inn, so this step refused to rest ANYBODY in
      // one: on 2026-10-29 every character of a shadow muster in the Aerie Guest House (2001) and Wulfgang's trading post
      // (2101) failed "not a place to sit down", in the two rooms where nothing can touch them. rest_up rests health AND
      // vigor (to the rest cap); the wall search below stays for every room where something can.
      const standing = await observe(agent);
      if (standing.ok && isNoCombatRoom(standing.room)) {
        const r = await call('rest_up', { agent, to: want.health }, 300_000).catch(e => ({ error: e.message }));
        return { ok: !r?.error, outcome: 'rested_in_a_no_combat_room', room: standing.room, why: r?.error };
      }

      const look = await call('safe_spots', { agent, reachable_only: true }, 60_000)
        .catch(e => ({ error: e.message }));
      if (look?.error) return { ok: false, outcome: 'no_safe_spot_read', why: look.error };

      // ALREADY STANDING IN ONE THAT WORKS. `in_a_safe_spot_now` is now a MEASUREMENT of the
      // square underfoot rather than a lookup in the retired book — see `standingVerdict` in
      // m59-safewall.mjs. Believe it rather than re-deriving it here.
      const here = look.in_a_safe_spot_now;
      if (here && typeof here === 'object' && here.works !== false) {
        const r = await call('rest_up', { agent, to: want.health }, 300_000).catch(e => ({ error: e.message }));
        return { ok: !r?.error, outcome: 'rested_in_place', at: here.at ?? null, why: r?.error };
      }

      // THE GEOMETRY'S ORDER IS THE ORDER. This used to promote squares the book called
      // `holds` above the geometry's own ranking, and to drop the ones it called
      // `does not work`. Both tiers came from a failure column that is 89% mis-recorded
      // retaliation and crowding (see m59-safewall.mjs), so the promotion preferred whichever
      // square the fleet had piled onto in August and the filter excluded sound walls.
      // `spots` already arrives best-first by geometry, which is the whole answer.
      const usable = (look.spots ?? []).filter(x => Number.isInteger(x.col)
                                                 && Number.isInteger(x.row));
      const target = usable[0] ?? null;
      if (!target) return { ok: false, outcome: 'nowhere_safe_to_rest',
        room: look.room ?? null,
        why: `nothing in ${look.room?.name ?? 'this room'} is safe to rest in — ` +
             `${(look.spots ?? []).length} candidate square(s), none usable. Move somewhere ` +
             'else, or pass unsafe: { reason } if this errand really must sit down here.' };

      const walked = await call('walk_to', { agent, col: target.col, row: target.row }, 120_000)
        .catch(e => ({ error: e.message }));
      // ARRIVING IS NOT ASSUMED. The whole failure this verb exists for is a character that
      // believed it was somewhere it was not, so the spot is re-read from the world and the
      // rest only happens if the keeper now agrees we are in one.
      const after = await call('safe_spots', { agent, reachable_only: true }, 60_000)
        .catch(() => null);
      const nowIn = after?.in_a_safe_spot_now;
      if (!(nowIn && typeof nowIn === 'object' && nowIn.works !== false))
        return { ok: false, outcome: 'could_not_reach_safe_spot',
                 wanted: { col: target.col, row: target.row,
                           can_reach_you: target.can_reach_you ?? null,
                           refused_approaches: target.refused_approaches ?? null },
                 why: `walked toward r${target.row}c${target.col} and the keeper still does not ` +
                      'report us in a working safe spot, so this is not a place to sit down' +
                      (walked?.error ? ` (${walked.error})` : '') };

      const r = await call('rest_up', { agent, to: want.health }, 300_000).catch(e => ({ error: e.message }));
      return { ok: !r?.error, outcome: 'rested_after_moving',
               at: nowIn.at ?? null, can_reach_you: target.can_reach_you ?? null,
               why: r?.error };
    }

    case 'carry_at_least': {
      const want = Number(step.amount);
      if (!(want > 0)) return { ok: true, skipped: 'nothing to carry' };
      // Headroom over the ask, so that spending it is not a photo finish.
      const margin = Number(step.margin ?? 200);

      const readPurse = async () => {
        const inv = await call('inventory', { agent }, 45_000).catch(() => null);
        return inv ? purseOf(inv.items ?? []) : null;
      };
      const before = await readPurse();
      if (before == null)
        return { ok: false, outcome: 'purse_unreadable',
                 why: 'could not read the pack, and an unreadable purse is not an empty one — ' +
                      'refusing rather than withdrawing blind' };
      if (before >= want) return { ok: true, outcome: 'already_carrying', purse: before };

      // THE CEILING THE KEEPER WILL ENFORCE THE MOMENT IT HAS ECONOMY BACK. A commander hold
      // does not suspend it, and it is the character's own policy rather than ours.
      const st = await call('autopilot', { agent, action: 'status' }, 45_000).catch(() => null);
      const pol = st?.policy ?? {};
      const ceiling = Number(pol.bankAbove ?? pol.bank_above);
      const need = want + margin;
      if (Number.isFinite(ceiling) && ceiling > 0 && ceiling < need)
        return { ok: false, outcome: 'bank_above_too_low',
                 purse: before, needs: need, bank_above: ceiling,
                 why: `this character banks anything over ${ceiling} and would deposit the ` +
                      `${need} straight back — a commander hold does NOT suspend that. Raise ` +
                      `bank_above above ${need} for the duration, or send a character whose ` +
                      'ceiling is already higher.' };

      const short = need - before;
      const r = await call('bank', { agent, action: 'withdraw', amount: short }, 60_000)
        .catch(e => ({ error: e.message }));
      const said = [].concat(r?.banker_said ?? r?.error ?? []).join(' ').trim();

      // THE BANKER'S OWN WORDS ARE THE FIRST SIGNAL, and they are a REFUSAL long before the
      // purse could show it. "You can't withdraw anything here!" is what a character outside
      // a bank gets: prose, not an error, and it settles the question immediately.
      if (/can't|cannot|only have|no bank/i.test(said))
        return { ok: false, outcome: 'banker_refused', purse: before, asked: short, said,
                 why: `the banker refused: "${said.slice(0, 140)}"` };

      // AND THE PURSE IS POLLED, NOT SAMPLED ONCE.
      //
      // The broker caches keeper state for two seconds (`_stateTtl`), and this whole step ran
      // in ONE on 2026-09-10 — so the read-back returned the very same cached snapshot the
      // step had started from and reported "the purse did not go up" about a withdrawal it
      // could not yet have seen. `fresh: false` was right there in the state and nothing was
      // reading it. Poll until the money appears or the window closes.
      const deadline = Date.now() + Number(step.settleMs ?? 12_000);
      let after = before;
      while (Date.now() < deadline) {
        await new Promise(res => setTimeout(res, 1500));
        const now = await readPurse();
        if (now != null) { after = now; if (now >= want) break; }
      }
      if (after != null && after >= want)
        return { ok: true, outcome: 'withdrew', purse: after, took: short,
                 said: said.slice(0, 120) };
      return { ok: false, outcome: 'still_short', purse: after, needs: want,
               asked: short, said: said.slice(0, 200),
               // THE BANKER'S SENTENCE, IN THE FAILURE LINE ITSELF. The first version put a
               // GUESS here ("either this room has no teller, or the balance is short") and
               // the guess is what got logged, so three runs were diagnosed from a hypothesis
               // while the actual answer sat unread in a field.
               why: said
                 ? `the purse is ${after} of ${want} after asking for ${short}. The banker `
                   + `said: "${said.slice(0, 140)}"`
                 : `the purse is ${after} of ${want} after asking for ${short}, and the banker `
                   + 'said NOTHING AT ALL — which is not silence-as-refusal here but a reply '
                   + 'that never arrived. Check the character is beside the banker.' };
    }

    case 'found_guild': {
      // THE PRICE COMES OUT OF THE PURSE, NOT THE BANK BALANCE (system.kod:243). A character
      // with 40,000 banked and an empty pocket is refused with `user_no_guild_broke`, which
      // is a sentence spoken to the room and not an error on the wire — so it reads exactly
      // like success to anything that only checks for a thrown error.
      const price = Number(step.price ?? 5000);
      const inv = await call('inventory', { agent }, 45_000).catch(() => null);
      const purse = purseOf(inv?.items ?? []);
      if (Number.isFinite(purse) && purse < price)
        return { ok: false, outcome: 'purse_short',
                 purse, needs: price,
                 why: `founding costs ${price} from the PURSE and this character is carrying ` +
                      `${purse}. A bank balance does not count — withdraw first, at Tos (54) ` +
                      'or Jasper (376); there is no teller in Barloque.' };

      const r = await call('guild', { agent, action: 'create', name: step.name,
                                      ...(step.titles ? { titles: step.titles } : {}),
                                      ...(step.secret ? { secret: true } : {}) }, 90_000)
        .catch(e => ({ error: e.message }));
      if (r?.error) return { ok: false, outcome: 'guild_call_failed', why: r.error };

      // READ BACK FROM THE WORLD, never from the reply's own optimism. The broker's create
      // action already re-reads the roster and reports `ok: !!after`, so this trusts that
      // field and NOT the absence of an error — the whole guild command space refuses in
      // total silence (user.kod:4848), and "no error" is the shape of fourteen different
      // refusals.
      if (!r?.ok)
        return { ok: false, outcome: 'not_founded', name: step.name,
                 said: r?.messages ?? r?.said ?? null,
                 refused_locally: r?.refused_locally ?? false,
                 why: r?.reason ?? r?.note ??
                      'the server said nothing and no guild exists afterwards' };
      return { ok: true, outcome: 'founded', name: r.name, price: r.price,
               guild: r.guild ?? null, maturity: r.maturity ?? null,
               said: r.messages ?? null };
    }

    case 'learn': {
      const rx = step.ability instanceof RegExp ? step.ability
        : new RegExp(`^${String(step.ability).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      // ONE ROW PER ATTEMPT, WHATEVER HAPPENED. The money defect this verb exists to catch
      // has been observed exactly once, by somebody who happened to be watching a console.
      // A row makes it a number: how often the fleet is charged for nothing, and for what.
      // It is also what the refusal above reads, so the two are one feature.
      //
      // `room` is the MAP NUMBER and never the room object id — `observe` reads it off
      // `status.where.num`, which is the map's own view. See m59-ledger-space-test.
      let learnRoom = null;
      const note = (outcome, extra = {}) => {
        try {
          recordEvent(agent, 'learn_attempt', {
            ability: String(step.ability), teacher: String(step.teacher),
            outcome, room: learnRoom, ...extra });
        } catch { /* a ledger write must never cost the errand */ }
      };
      const held = async (refresh) => {
        const a = await call('abilities', { agent, kind: 'both', refresh }, 60_000)
          .catch(() => null);
        return [...(a?.skills ?? []), ...(a?.spells ?? [])]
          .some(x => rx.test(String(x?.name ?? '')));
      };
      // ASK BEFORE BUYING. An ability already held is not on the shelf, so without this the
      // "not offered" branch below cannot tell "you have it" from "you have not earned it",
      // and the first is a success reported as a failure on every repeat run of an errand.
      if (await held(false)) return { ok: true, outcome: 'already_held', ability: step.ability };

      // "DO NOT RETRY IN A LOOP" WAS A COMMENT, AND A COMMENT IS NOT A GUARANTEE.
      //
      // The failure this exists for is not a bug in a step, it is a TRIP THAT CANNOT FIX THE
      // THING THAT OPENED IT: the ability is still missing, so the next sweep plans the same
      // errand, walks the same road, and pays again — reporting a clean, correct,
      // well-formed refusal every time. A sibling session watched exactly that shape on
      // 2026-09-08 in an identify sweep (`karma_too_low`, unfixable by repetition, and it
      // would have looped for ever once armed), and this verb carries the same hazard with
      // money attached.
      //
      // So a charge that bought nothing is remembered, and the SECOND attempt is refused
      // rather than merely deprecated in a comment. `retry: true` on the step is the way
      // past it, because an operator who has fixed the cause must be able to say so — the
      // same shape as `allowTraps`, and deliberately something you have to type.
      // MATCHED ON THE SAME KEY IT IS WRITTEN WITH, which here is the AGENT — as the
      // `vault_trip` row above already is. m59-ledger's own rule is that rows are keyed by
      // CHARACTER NAME, because an agent name is a broker slot and gets reassigned, and
      // fleetscript has been writing the slot instead. That is a real inconsistency and
      // fixing it is a migration of existing rows, not a line in this step; what matters
      // here is that the read and the write agree, so the refusal cannot silently miss.
      const priorCharge = step.retry ? null : (() => {
        try {
          return readLedger({ sinceMs: step.forgetChargeMs ?? 7 * 24 * 3600 * 1000 }).events
            .find(e => e.kind === 'learn_attempt' && e.character === agent
                    && e.outcome === 'charged_but_not_delivered'
                    && rx.test(String(e.ability ?? '')));
        } catch { return null; }   // an unreadable ledger must never block an errand
      })();
      if (priorCharge) return { ok: false, outcome: 'refused_after_charge',
        ability: step.ability, when: priorCharge.iso ?? null,
        why: `this character was already charged ${priorCharge.spent ?? '?'} for ` +
             `"${step.ability}" on ${String(priorCharge.iso ?? '?').slice(0, 19)} and never ` +
             'received it. Refusing rather than paying again — pass `retry: true` once the ' +
             'cause is understood.' };
      const list = await call('shop', { agent, seller: step.teacher }, 60_000).catch(() => null);
      const row = (list?.items || []).find(i => rx.test(String(i.name || '')));
      if (!row) return { ok: false, outcome: 'not_offered', ability: step.ability,
        why: `${step.teacher} is not offering "${step.ability}" and the character does not ` +
             'hold it — PlayerCanLearn says it has not been earned yet. Do not retry.' };
      learnRoom = (await observe(agent).catch(() => null))?.room ?? null;
      const purseBefore = purseOf((await call('inventory', { agent }, 60_000)
        .catch(() => ({ items: [] }))).items ?? []);
      await call('shop', { agent, seller: step.teacher, buy_ids: [{ id: row.id, amount: 1 }] },
                 600_000).catch(() => null);
      // POLLED, because the ability list lags the counter and asking once races it. A "no"
      // that survives the poll is the real answer.
      const until = Date.now() + (ctx.learnSettleMs ?? 15_000);
      for (let i = 0; ; i++) {
        await sleep(Math.min(2500, Math.max(200, ctx.pollMs)));
        if (await held(i > 0)) {
          note('learned', { paid: row.cost ?? null });
          return { ok: true, outcome: 'learned', ability: step.ability, paid: row.cost ?? null };
        }
        if (Date.now() >= until) break;
      }
      const purseAfter = purseOf((await call('inventory', { agent }, 60_000)
        .catch(() => ({ items: [] }))).items ?? []);
      const spent = purseBefore - purseAfter;
      const outcome = spent > 0 ? 'charged_but_not_delivered' : 'not_learned';
      note(outcome, { spent });
      return { ok: false, outcome, ability: step.ability, spent,
               why: spent > 0
                 ? `the purse went down ${spent} for "${step.ability}" and it never appeared ` +
                   'in the skill or spell list — do NOT retry in a loop, each attempt costs ' +
                   'the price again'
                 : `"${step.ability}" was offered but never appeared in the list, and the ` +
                   'purse did not move — the purchase did not happen' };
    }

    case 'shop': {
      // NOTHING TO BUY, OR NOBODY TO BUY IT FROM, IS A STEP THAT SHOULD NOT RUN — and with a
      // run-time `seller`/`lines` that is a state a plan can legitimately reach: a handler
      // whose kind is not the one in play resolves to no seller and an empty list. Without
      // this it still opened the shop, bought nothing, and then judged itself on a pack that
      // could not have changed. Pair a dynamic shop with `optional: true`.
      if (!step.seller || !Array.isArray(step.lines) || !step.lines.length)
        return { ok: false, outcome: 'nothing_to_buy',
                 why: !step.seller ? 'shop step has no seller' : 'shop step has no lines to buy' };
      let list = await call('shop', { agent, seller: step.seller }, 60_000).catch(() => null);
      let items = list?.items || [];
      // SOME GOODS ARE LISTED ONLY AFTER THEIR NAME IS SAID. Tova lists entroot berries only once a
      // customer says "entroot berries" (mrbart.kod), and Frisconar his solagh the same way; asked
      // straight, the shelf has no such row and this step used to fail with "has no row matching",
      // which reads as a merchant who does not sell it. 2026-11-19: a buy of entroot from Tova had to
      // be hand-written for exactly this. So when a line has no row and the step carries `say`, the
      // phrase is said to the room, the shelf is read again, and only then is the missing row a
      // refusal. A listing is good for ONE purchase (merchants restock instantly; the listed amount
      // is per request), which is why every lot is its own step and reads the shelf afresh.
      if (step.say && step.lines.some(line => !items.some(i => line.match.test(i.name || '')))) {
        await call('say', { agent, text: String(step.say) }, 60_000).catch(() => null);
        await sleep(1500);
        list = await call('shop', { agent, seller: step.seller }, 60_000).catch(() => null);
        items = list?.items || [];
      }
      const buy = [];
      for (const line of step.lines) {
        const row = items.find(i => line.match.test(i.name || ''));
        if (!row) return { ok: false, why: `${step.seller} has no row matching ${line.match}` +
          (step.say ? ` (even after saying "${step.say}")` : '') };
        // THE RUNTIME NET, for what the plan-time check could not see. `abilitiesTargetedBy`
        // reads a built artefact a fresh clone may not have, and a teacher can list an
        // ability under a name the table does not carry. Caught here the errand still stops
        // before the money moves, which is the part that matters — the plan-time refusal is
        // better only because it stops it before the character walks.
        if (isAbilityName(row.name)) return { ok: false, outcome: 'ability_needs_learn',
          why: `"${row.name}" on ${step.seller}'s shelf is a skill or spell, not goods. ` +
               '`shop` is judged on what enters the pack and an ability enters nothing, so ' +
               'this would have paid and then reported "nothing entered the pack". ' +
               `Use learn('${step.seller}', '${row.name}') instead.` };
        buy.push({ id: row.id, amount: line.amount });
      }
      const before = await inventoryCounts(agent, step.lines);
      const r = await call('shop', { agent, seller: step.seller, buy_ids: buy }, 600_000)
        .catch(e => ({ error: e.message }));
      // THE PACK ARRIVES ON AN EVENT, SO THE READ RIGHT AFTER THE COUNTER IS A READ OF THE
      // PAST. t12 bought 116 elderberry and 116 herbs at Frisconar's on 2026-09-03 and this
      // step reported "nothing entered the pack" two seconds later; the keeper's own state a
      // minute on showed the whole load aboard. A false negative here is worse than a slow
      // step: it unwinds a successful errand and tells an operator the supply run is broken
      // when the reagents are already in the character's hands.
      //
      // So wait for the evidence rather than for a fixed delay — first read that shows a gain
      // wins, and the timeout is only reached when nothing is ever coming.
      let after = before;
      const until = Date.now() + (ctx.packSettleMs ?? 15_000);
      while (Date.now() < until) {
        after = await inventoryCounts(agent, step.lines);
        if (after.some((n, i) => n > before[i])) break;
        await sleep(Math.min(1500, ctx.pollMs));
      }
      // RULE 6. What is in the pack now, minus what was there before. A merchant that
      // completes the handshake and hands over nothing looks like success on the wire.
      const gained = step.lines.map((l, i) => ({ match: String(l.match), got: after[i] - before[i],
                                                 asked: l.amount }));
      const anything = gained.some(g => g.got > 0);
      // A SKILL IS NOT AN ITEM AND NEVER ENTERS THE PACK, so "nothing entered the pack" is
      // not evidence about a skill purchase -- it is the only possible outcome of one. The
      // teacher lists abilities alongside goods and sells them with the same handshake
      // (monster.kod:3866-3874), but what arrives is a row in plSkills, not an object.
      //
      // Measured 2026-09-08. Scooter bought punch from Rook for 500. This step declared
      // "nothing entered the pack", the errand short-circuited, and the `verify` step that
      // WOULD have polled the skill list never ran. He had the skill the whole time -- it
      // read `ability: null` for several minutes first, which is how a freshly bought skill
      // looks before the server states a value.
      //
      // The cost of getting this backwards is not a confusing log line. A purchase reported
      // as failed is a purchase something will retry, and the sale takes the money whether
      // or not the skill was added (monster.kod:3873). `expectsPack: false` hands the
      // verdict to whatever check the caller actually wrote.
      // A SHORT ORDER IS NOT A SHORT SHELF, AND THIS STEP USED TO HIDE WHICH IT WAS.
      //
      // The broker cuts every line to what the purse, the weight ceiling and the bulk ceiling
      // allow, and says so under `clamped` with `limited_by`. This step reported only
      // `+21/200` and threw the reason away — so "asked for 200 sapphires and got 21" read as
      // a merchant that had run out, and the operator was told exactly that on 2026-09-11. It
      // was a full pack. The remedies are opposite: shed the pack, or go to another counter.
      //
      // AND THE LISTED QUANTITY IS NOT STOCK EITHER. Every apothecary offers "Herbs x4" and
      // none of them runs out; only a handful of NPCs can genuinely be emptied, mostly the
      // ones that travel. Nothing here should ever clamp an order to the number on the shelf.
      const clamped = Array.isArray(r?.clamped) ? r.clamped : [];
      if (clamped.length)
        ctx.log(agent, 'the order was cut by THIS CHARACTER, not by the shelf: ' +
          clamped.map(c => `${c.name ?? c.id} ${c.asked_for}->${c.buying} ` +
                           `(${(c.limited_by ?? []).join('+') || 'unstated'})`).join(', '));
      if (step.expectsPack === false)
        return { ok: true, gained, ...(clamped.length ? { clamped } : {}), note: r?.note ?? r?.error,
                 bought: anything ? 'and something entered the pack too'
                   : 'nothing entered the pack, which is what an ability purchase looks ' +
                     'like — the caller’s own verification decides whether it worked' };
      // AND WHEN NOTHING ARRIVED, SAY WHICH OF THE TWO IT WAS IN THE `why` ITSELF.
      //
      // The clamp reason was logged above and then thrown away here: the step still failed with
      // the bare words "nothing entered the pack". That sentence is read by whoever is unwinding
      // the errand and by whoever reads the log afterwards, and it is indistinguishable from a
      // merchant with an empty shelf.
      //
      // It cost exactly that on 2026-09-12. A courier bought orc teeth at Paddock, ran out of
      // money on the fourth round, and the run was written up — in a commit message, in a
      // measurement, and to the operator — as "Paddock runs dry at six teeth". He does not run
      // dry at all; you can buy as many as you can pay for. The operator had to correct it.
      //
      // `limited_by` was in the reply the whole time and said `purse`.
      const cut = clamped.filter(c => Number(c.buying) === 0);
      return { ok: anything, gained, ...(clamped.length ? { clamped } : {}),
               note: r?.note ?? r?.error,
               why: anything ? undefined
                 : cut.length
                   ? 'nothing entered the pack, and it was THIS CHARACTER that stopped it, not ' +
                     'the shelf: ' + cut.map(c => `${c.name ?? c.id} cut to 0 by ` +
                       `${(c.limited_by ?? []).join(' and ') || 'an unstated limit'}`).join('; ')
                   : 'nothing entered the pack, and the order was NOT cut by purse, weight or ' +
                     'bulk — so this is the shelf or the handshake, not this character' };
    }

    case 'sell': {
      // A READ THAT FAILED IS NOT AN EMPTY PACK. `call` hands back the broker's error TEXT when a
      // tool fails, so `inventory.items` was undefined, `|| []` made it an empty pack, and the
      // step then reported the whole purse as lost: Fozzie, 2026-10-07, "earned -36288sh, shed
      // 40 stack(s)" for a sale the ledger shows was eight long swords that PAID -- he bought 90
      // fairy wings and 76 purple mushrooms with the proceeds and drew no cash. So a read counts
      // only when it carries an items list whose ids a save has not just renumbered; otherwise it
      // is retried, and a step that still could not read says `unknown` rather than a number.
      const readPack = async () => {
        for (let i = 0; i < 3; i++) {
          const inv = await call('inventory', { agent }, 60_000).catch(() => null);
          if (Array.isArray(inv?.items) && inv.ids_stale !== true) return inv;
          await sleep(2000);
        }
        return null;
      };
      const purseOf = inv => inv ? inv.items.filter(i => /shilling/i.test(i.name || ''))
        .reduce((n, i) => n + (i.amount || 1), 0) : null;
      const before = await readPack();
      const purse0 = purseOf(before);
      const r = await call('sell_all', {
        agent, merchant: step.merchant,
        // The reagents this errand exists to fetch must never be sold back at the counter
        // that just sold them, and the food is what gets a character home alive.
        // MERGED, NEVER REPLACED. A script that passes its own `keep` is adding to the
        // floor, not choosing a different one — the commonest way to lose a vault item is a
        // narrower list written for one errand.
        // UN-KEEP WHAT THE VAULT JUST HANDED BACK. `state.sellAnyway` is written by the vault
        // step for surplus it withdrew over a stockpile cap. Dropping those names is safe
        // precisely BECAUSE the deposit ran first: the stock we mean to hold is in the vault,
        // so what carries that name in the pack now is the overflow we already decided to sell.
        keep: [...new Set([...FLEET_KEEP, ...(step.keep ?? [])])]
          .filter(n => !(state.sellAnyway ?? []).some(e =>
            String(e).trim().toLowerCase() === String(n).trim().toLowerCase())),
        min_price: step.minPrice ?? 1,
        // One wielded weapon and one spare. sell_all already keeps equipped gear and one
        // piece for an empty armour slot, which is the shape a farmer should walk home in.
        max_weapons: step.maxWeapons ?? 2,
      }, 600_000).catch(e => ({ error: e.message }));
      // THE MONEY ARRIVES ON AN EVENT, like a shop's goods (see `case 'shop'`), so the read right
      // after the counter can be a read of the past. Wait for the purse to move, bounded.
      const received = Number.isFinite(Number(r?.total_received)) ? Number(r.total_received) : null;
      let after = await readPack();
      const until = Date.now() + (ctx.packSettleMs ?? 15_000);
      while (after && purse0 != null && received > 0 && purseOf(after) <= purse0 && Date.now() < until) {
        await sleep(Math.min(1500, ctx.pollMs ?? 1500));
        after = (await readPack()) ?? after;
      }
      const purse1 = purseOf(after);
      // JUDGED ON THE PURSE, not on the reply. A merchant that will not deal answers with a
      // SENTENCE spoken to the room, and `sold: []` with no error looks identical to a
      // successful sale of nothing — so the money is the only honest evidence. The counter's
      // own total rides beside it as a second witness, and stands in only when the purse
      // could not be read.
      const earned = purse0 != null && purse1 != null ? purse1 - purse0 : null;
      // Stacks SHED are the ids that left, not a difference of list lengths: the counter's
      // shillings arrive as a new stack, and one bad read made the length difference 40.
      const shed = before && after
        ? before.items.filter(i => !after.items.some(j => j.id === i.id)).length : null;
      const unread = earned == null ? `the purse could not be read ${purse0 == null ? 'before' : 'after'} the sale` : null;
      return {
        ok: true,                       // selling nothing is disappointing, not a failure
        earned, shed, received,
        refused: r?.not_offered?.length ?? 0,
        why: unread ? `${unread}${received != null ? `; the counter says it paid ${received}` : ''}`
          : earned <= 0 ? `${step.merchant} bought nothing` : undefined,
      };
    }

    // THIS STEP STORED NOTHING FOR AS LONG AS IT EXISTED, and said `ok` every time.
    //
    // It called `container` with `action:'deposit'`, and `container` has no deposit: it is
    // BP_SEND_OBJECT_CONTENTS, it LOOKS INSIDE a box, and its schema is {agent, target, slot}.
    // So `action`, `container` and `items` were all ignored, `target` arrived undefined, and
    // the tool answered `nothing here matches "undefined"` - which is not a throw, so the
    // catch never fired, `r.error` stayed undefined, nothing left the pack, and the step
    // returned `{ok:true, vaulted:0}`. A silence that reads as success is this game's whole
    // failure mode and this was one of ours.
    //
    // `vault` is the tool that actually deposits. It resolves the vaultman off the live room
    // in the keeper process rather than trusting a name from here, and it reports what left
    // the pack rather than what it sent - so the arithmetic below is the tool's now, and this
    // step is thin on purpose.
    case 'vault': {
      const r = await call('vault', { agent, action: 'deposit', items: step.items,
                                      ...(step.keep ? { keep: step.keep } : {}) },
                           300_000).catch(e => ({ error: e.message }));
      const stored = Number(r?.stored ?? 0);
      // ok when something was stored OR when there was nothing to store. A pack with no
      // keepers in it is not a failed vault trip, and must not stop a circuit.
      const nothingToStore = !stored && !(r?.wanted?.length && r?.refused?.length);
      const ok = stored > 0 || (!r?.error && nothingToStore);
      // WHETHER THE FLEET REACHES ITS VAULTS IS A NUMBER WE HAD TO RECONSTRUCT BY HAND.
      //
      // For a fortnight every trip to room 114 failed and nothing said so: the journey
      // record said `route_progressing_exits_exhausted` like any other short walk, and the
      // only way to see that a DESTINATION was at 0% while its neighbours were at 100% was
      // to write a script that grouped journeys by `to`. That script is what found the
      // off-grid door. It should not have taken a script.
      //
      // So the vault step now says what happened, every time, in one row. `reached` is the
      // question that matters — arriving at the vaultman is the hard part and the part that
      // was broken; `vaulted` is what it was worth once there. A trip that arrives and
      // stores nothing is a healthy no-op and must read differently from one that never
      // arrived, which is why `nothing_to_store` is its own field rather than a zero.
      recordEvent(agent, 'vault_trip', {
        reached: !r?.error,
        vaulted: stored,
        offered: (r?.wanted ?? step.items ?? []).length,
        refused: (r?.refused ?? []).length,
        nothing_to_store: nothingToStore,
        ok,
        why: r?.error ?? r?.reason ?? r?.note ?? null,
      });
      // ALWAYS READ THE SHELF BACK AFTER DEPOSITING, even when this trip stored nothing. A
      // stockpile grows by deposits and shrinks by nothing else, so the only moment it can be
      // over its caps is just after one — and we are standing at the vaultman with the pack
      // already lightened, which is the cheapest this check will ever be.
      //
      // A FAILED EVICTION NEVER FAILS THE VAULT STEP. The deposit is the thing that had to
      // happen; tidying the shelf is a bonus, and a circuit that aborted because a retrieval
      // fee was short would strand a character mid-town having gained nothing.
      const eviction = ok
        ? await runEvictionCheck(ctx, agent, step, call).catch(e => ({ ran: false, why: e.message }))
        : { ran: false, why: 'the deposit did not succeed, so the shelf was not read back' };
      for (const e of (eviction.evicted ?? []))
        if (e.ok && e.disposition !== 'carry' && e.disposition !== 'drop')
          (state.sellAnyway ??= []).push(e.name);
      if (eviction.ran && (eviction.evicted ?? []).length)
        ctx.log(agent, `vault at ${eviction.pct ?? '?'}% — took back ` +
          eviction.evicted.map(e => `${e.evict} ${e.name} (${e.disposition})`).join(', '));
      return { ok,
               vaulted: stored, offered: (r?.wanted ?? step.items ?? []).length,
               deposited: r?.deposited ?? [], refused: r?.refused ?? [],
               said: r?.vaultman_said ?? [],
               eviction,
               why: r?.error ?? r?.reason ?? r?.note ?? null };
    }

    // LEAVE THE NEWBIE ZONE. One-way, and not a journey the router can plan.
    //
    // Raza has no door. The only way out is the portal standing in the Grand Museum
    // (room 1018) at col 11, row 2, and it takes TWO touches — the first bounces you off
    // with a warning. `travel` cannot express that: it returned `started: true, hops: 0`
    // for a character in the Raza Inn and moved it nowhere, which is the exact shape of
    // failure this repository keeps paying for. Nothing errored.
    //
    // The capability was already here twice — the broker's `leave_raza` tool and the
    // `leave_raza` atomic in m59-atomics.mjs — and FLEETSCRIPT HAD NO VERB FOR IT. So the
    // one thing every order is supposed to go through could not express the one move a new
    // character has to make first, and the obvious substitute (`travel`) fails silently
    // rather than refusing. That is the gap this closes: not a missing capability, an
    // unreachable one, which costs the same and is harder to see.
    //
    // TWO THINGS THIS DELIBERATELY DOES NOT DO.
    //
    // It does not use the tool's own `then_travel_to`. That would run a cross-world
    // journey inside a single tool call, outside every guarantee this file exists to
    // compile in — no health floor, no p90-sized wait, no once-only travel. The onward leg
    // is a separate `walk` step, which gets all of them.
    //
    // And it does not trust the reply. `left: true` is what the tool believes; the room
    // the character is standing in is what happened. Read back, always.
    case 'leave_raza': {
      // `observe`, NOT a hand-rolled status read. This file's own comment above observe()
      // says why: every script used to write its own and they disagreed, one reading
      // `st.room.id`, which does not exist. The first draft of this step made that exact
      // mistake one more time.
      const roomNow = async () => (await observe(agent)).room;
      const before = await roomNow();
      if (Number.isInteger(before) && !RAZA_ROOMS.includes(before))
        return { ok: true, skipped: `already outside the newbie zone (room ${before})` };

      const r = await call('leave_raza', { agent }, step.timeoutMs ?? 240_000)
        .catch(e => ({ error: e.message }));
      const after = await roomNow();
      const out = Number.isInteger(after) && !RAZA_ROOMS.includes(after);
      // An unreadable room is NOT success. It is the one answer that must never be
      // rounded to the convenient one — see the menagerie driver reading `where.num`.
      if (!Number.isInteger(after))
        return { ok: false, why: 'could not read which room it is in afterwards, so whether ' +
                 'it left is unknown — not assuming it did', result: r };
      return out
        ? { ok: true, result: { from: before, to: after, note: 'one-way; it cannot walk back in' } }
        : { ok: false, why: `still in the newbie zone (room ${after})` +
             (r?.error ? `: ${r.error}` : '. The portal is in room 1018 at col 11 row 2 and ' +
              'needs two touches; the first only warns.'), result: r };
    }

    // CASTING IS A STEP, and it verifies. Every script that casts anything goes through
    // `castVerified` so that "it was cast" means the world changed, not that a reply said so.
    case 'cast': {
      const r = await castVerified(agent, step.spell,
        { target: step.target ?? null, cost: step.cost ?? null });
      return { ok: r.landed, result: r, why: r.landed ? undefined : r.why };
    }

    // A STEP THAT SAYS OK MUST HAVE DONE SOMETHING.
    //
    // This used to be `ok: !r?.error`, which is right only for tools that report failure by
    // throwing. Several of the most important ones do not: they answer 200 with a field
    // saying it did not happen. `fight` replies `{fought:false, reason:"nothing here matches
    // orc"}`, and the keeper's own fight answered `{ok:true}` for a year while doing nothing
    // at all. Both read as success here, and the errand carried on to sell an empty pack.
    //
    // Measured 2026-09-16: a farm loop reported two complete laps for three characters, with
    // one kill in the entire fleet and every sale earning 0sh. Every leg was green.
    //
    // So an explicit negative in the reply is a failure, and the reply's own words are the
    // reason. This is the same rule the repository already applies to `verify`
    // (`Boolean({ok:false})` is true, which is how the read-it-back guarantee passed on every
    // failure) and to a merchant's spoken refusal: judge the world, not the envelope.
    case 'harvest': {
      // REQUIRED, NEVER GUESSED — the same rule the autopilot schema states for `hunt`. A
      // farm posture with no quarry is a character standing in a room with a policy that
      // names nothing.
      const quarry = [].concat(step.quarry ?? []).filter(Boolean);
      if (!quarry.length) return { ok: false, why: 'harvest needs a quarry: what should it hunt?' };
      const want = String(step.want ?? '').toLowerCase();
      const target = Number(step.count ?? 0);
      const budgetMs = Number(step.forMs ?? step.minutes * 60_000 ?? 0) || 10 * 60_000;
      const room = Number(step.room ?? (await observe(agent)).room);

      const held = async () => {
        if (!want) return 0;
        const inv = await call('inventory', { agent }, 60_000).catch(() => null);
        return (inv?.items ?? [])
          .filter(i => String(i.name ?? '').toLowerCase().includes(want))
          .reduce((n, i) => n + (Number(i.amount) || 1), 0);
      };
      const before = await held();

      // A GOAL THAT IS NOT A PACK COUNT. `until({agent, call, observe, state})` is asked before
      // the posture is pushed and after every poll; truthy (or `{done: true}`) ends the farm as
      // met. A shield's rank lives in its description, not in how many of anything is carried.
      const until = typeof step.until === 'function' ? step.until : null;
      let reached = null;
      const isDone = async () => {
        const v = await until({ agent, call, observe, state }).catch(e => ({ done: false, why: e.message }));
        reached = v;
        return v && typeof v === 'object' ? v.done === true : !!v;
      };
      if (until && await isDone())
        return { ok: true, result: { already: true, until: reached, quarry, room } };

      // MODE IS THE WHOLE THING, AND IT IS WHY THIS STEP EXISTS.
      //
      // `hunt` is read ONLY in farm mode — the schema says so in as many words, "creature
      // name for farm mode". A posture pushed with hunt, roam and assigned_room but no mode
      // leaves the keeper in SURVIVE, where the hunt list is stored, reported back in
      // /state, and read by nothing: running true, goal null, action null, standing still.
      // It cost a day, because with the quarry further off than fight()'s six-step approach
      // cap, out_of_reach is true as well and the whole thing reads as a movement bug.
      const posture = await call('autopilot', {
        agent, action: 'start', mode: 'farm', hunt: quarry, assigned_room: room,
        roam: step.roam === true, ...(step.pullToSafeWall == null ? {} : { pull_to_safe_wall: step.pullToSafeWall }),
      }, 60_000).catch(e => ({ error: e.message }));
      if (posture?.error) return { ok: false, result: posture, why: `could not set the farm posture: ${posture.error}` };

      // VERIFY THE VALUE, NOT THE INSTRUMENT. The push is reported as delivered; what decides
      // whether anything hunts is the mode the keeper is actually in afterwards.
      const status = await call('autopilot', { agent, action: 'status' }, 60_000).catch(() => null);
      const mode = status?.mode ?? status?.autopilot?.mode ?? null;
      if (mode && mode !== 'farm')
        return { ok: false, result: { posture, status },
                 why: `the posture was accepted but this keeper is in "${mode}" mode, not farm — ` +
                      'nothing reads the hunt list outside farm mode' };

      // Hand the body back: the keeper cannot hunt while the lease holds its work and legs. LEND it through the
      // hold (beat paused, faculties released) -- freeing only the busy mark left the faculty claim renewing.
      const lender = ctx.holds?.get?.(agent);
      await lender?.lend?.(`lent to the keeper to hunt ${[].concat(quarry).join(', ')}`);
      await call('autopilot', { agent, action: 'free', by: `fleetscript:${ctx.name}` }, 30_000).catch(() => {});

      const deadline = Date.now() + budgetMs;
      let now = before, done = false;
      while (Date.now() < deadline) {
        await sleep(Math.max(15_000, ctx.pollMs ?? 15_000));
        const at = await observe(agent);
        if (at.dead) break;                       // recovery is the keeper's; the runner handles it
        now = await held();
        if (until && await isDone()) { done = true; break; }
        if (!until && target > 0 && now - before >= target) break;
      }

      // Take it back so the delivery half can be driven. The runner's own handle is stale
      // after this, which is harmless: freeAll frees each agent's autopilot regardless.
      const re = lender?.reclaim ? await lender.reclaim().catch(() => null)
        : await holdKeeper(ctx, agent, ctx.fleet ?? fleet).catch(() => null);

      const gained = now - before;
      const met = until ? done : target <= 0 ? gained > 0 : gained >= target;
      return { ok: met, result: { gained, held: now, target, quarry, room, reclaimed: !!re,
                                  ...(until ? { until: reached } : {}) },
               why: met ? undefined
                  : until ? `the goal was not reached in ${Math.round(budgetMs / 60_000)} min` +
                            (reached?.why || reached?.note ? ` (last reading: ${reached.why ?? reached.note})` : '')
                  : `farmed ${gained} of ${target} ${want || 'item(s)'} in ` +
                    `${Math.round(budgetMs / 60_000)} min` };
    }

    // STAND STILL AND KEEP THE ROOM LIT. See the `post` constructor for the argument.
    case 'post': {
      const room = Number(step.room);
      if (!Number.isInteger(room))
        return { ok: false, why: 'post() needs the room number to stand in' };
      const spells = [].concat(step.enchant ?? []).map(s => String(s).trim().toLowerCase())
        .filter(Boolean);
      if (!spells.length)
        // REQUIRED, NEVER GUESSED — the same rule `harvest` states for its quarry. "All the
        // room enchantments it happens to know" is a policy that spends whatever reagents
        // the character is carrying on whatever it can afford.
        return { ok: false, why: 'post() needs `enchant`: which room enchantment to keep up' };

      // A CASTER WITH NO REAGENTS IS A CHARACTER STANDING IN A ROOM, and the refusal is free
      // here and expensive later. `forces of light` is 2 elderberry AND 1 emerald a throw
      // (forceslt.kod:57-58) and the pair is unbalanced in practice, so the count that
      // matters is the BINDING half rather than the total.
      if (Array.isArray(step.needs) && step.needs.length) {
        const inv = await call('inventory', { agent }, 60_000).catch(() => null);
        if (!inv?.items)
          // Unknown is not zero, and it is not permission either: posting a caster whose pack
          // could not be read is how a room reads as lit and is dark.
          return { ok: false, why: 'could not read the pack, so how many casts this character ' +
                                   'can pay for is unknown — which is not the same as enough' };
        const held = re => (inv.items ?? []).filter(i => new RegExp(re, 'i').test(String(i.name ?? '')))
          .reduce((n, i) => n + (Number(i.amount) || 1), 0);
        const casts = Math.min(...step.needs.map(n => Math.floor(held(n.match) / (n.per_cast || 1))));
        const floor = Number(step.minCasts ?? 1);
        if (!(casts >= floor)) {
          const have = step.needs.map(n => `${n.match} ${held(n.match)}`).join(', ');
          return { ok: false, result: { casts, have },
                   why: `${casts} cast(s) payable and the post wants at least ${floor} (${have})` };
        }
      }

      // MODE IS THE WHOLE THING, exactly as it is for `harvest` and for the mirror reason:
      // `isRoomEnchantPost` tests `mode === 'idle'` by name, so a posture pushed without it
      // leaves the keeper wherever it was and the post never runs.
      const orders = {
        agent, action: 'start', mode: 'idle',
        assigned_room: room, confine_rooms: [room], roam: false,
        // The flag that buys `takeRecoverySpot` — the safe spot is the whole request.
        use_safe_spots: true,
        room_enchant: { enabled: true, spells,
                        margin_ms: Number(step.marginMs ?? 8000),
                        ...(step.manaFloor == null ? {} : { mana_floor: Number(step.manaFloor) }) },
        ...(step.restBelow == null ? {} : { rest_below: Number(step.restBelow) }),
        ...(step.fleeBelow == null ? {} : { flee_below: Number(step.fleeBelow) }),
        ...(step.accept ? { accept_donations: { enabled: true, reagents: [].concat(step.accept),
                                                drop_for_space: [], min_bulk_free: 40 } } : {}),
        ...(step.protect ? { protect_items: [].concat(step.protect) } : {}),
      };
      const pushed = await call('autopilot', orders, 60_000).catch(e => ({ error: e.message }));
      if (pushed?.error)
        return { ok: false, result: pushed, why: `could not set the post: ${pushed.error}` };

      // VERIFY THE VALUE, NOT THE INSTRUMENT. The push reports as delivered; what decides
      // whether anything is cast is the mode the keeper is in and the policy it is holding.
      const status = await call('autopilot', { agent, action: 'status' }, 60_000).catch(() => null);
      const mode = status?.mode ?? status?.autopilot?.mode ?? null;
      const live = status?.policy ?? status?.autopilot?.policy ?? null;
      if (mode && mode !== 'idle')
        return { ok: false, result: { pushed, mode },
                 why: `the post was accepted but this keeper is in "${mode}" mode, not idle — ` +
                      'isRoomEnchantPost tests the mode by name, so nothing would be cast' };
      if (live && live.roomEnchant?.enabled !== true)
        return { ok: false, result: { pushed, roomEnchant: live.roomEnchant ?? null },
                 why: 'the orders were accepted and the keeper is not holding a room ' +
                      'enchantment — read the policy back rather than the reply' };

      // HAND THE BODY BACK. This is the step, not the tidy-up: the keeper will not maintain
      // a post while anything else holds work or movement, and the lease this script runs
      // under holds both.
      await call('autopilot', { agent, action: 'free', by: `fleetscript:${ctx.name}` }, 30_000).catch(() => {});
      const at = await observe(agent).catch(() => null);
      const there = Number(at?.room) === room;
      return { ok: there, result: { room: at?.room ?? null, mode, spells, handed_back: true },
               why: there ? undefined
                  : `the post is set for room ${room} and this character is in ` +
                    `${at?.room ?? 'a room nobody could read'} — walk it there first` };
    }

    // See the `fight` constructor above for why this does not go through `call`.
    case 'fight': {
      // AN EMPTY TARGET IS NOT "ANYTHING" — IT IS A SWING AT WHATEVER HAPPENS TO BE NEAREST.
      //
      // The keeper's `fight` action filters candidates by `o.name.includes(want)` and an empty
      // `want` filters nothing, so it picks the closest non-player in the room and hits it.
      // That is a reasonable default for a farm loop and a bad one for a step list: a step
      // whose target came out null — a dynamic target the run state never filled in, a param
      // the operator forgot — would attack a bystander rather than refuse, in a room the
      // script chose for an entirely different creature.
      //
      // Refused here rather than in the keeper, because the keeper's default is the one a
      // posture wants. Pair a dynamic target with `optional: true` and the leg simply does not
      // happen when there is nothing to fight.
      if (!String(step.target ?? '').trim())
        return { ok: false, why: 'fight needs a target — an empty one makes the keeper swing ' +
                                 'at whatever is nearest, which is not what a step list means' };
      const ports = await keeperPorts(ctx.fleet, { wantAgent: agent });
      const entry = ports?.get?.(agent);
      if (!entry) return { ok: false, why: 'no keeper port for this agent — nothing to address the fight to' };
      // THE MAP IS KEYED BY AGENT AND ITS VALUES DO NOT CARRY IT — SO PUT IT BACK. Exactly
      // what the note above `holdKeeper` says, and this walked into it anyway: the keeper
      // refuses a partially addressed write before it will answer anything, so the first run
      // of this step came back `addressed to "shadow03" but omits agent`.
      const who = { ...entry, agent };
      // Sized from the work: a swing is ~2.9s on the wire and the close walks first, so the
      // budget is the rounds plus a closing allowance, floored well above either.
      const rounds = step.rounds ?? 10;
      const budgetMs = step.timeoutMs ?? Math.max(120_000, rounds * 4_000 + 90_000);
      const r = await keeperCall(who, 'fight', {
        target: step.target, rounds,
        abort_below: step.abortBelow ?? 0.45,
        reach: step.reach, close_tries: step.closeTries,
      }, budgetMs).catch(e => ({ error: e.message }));
      if (r?.error) return { ok: false, result: r, why: r.error };
      // ENGAGED IS THE BAR, NOT "no error". A fight that could not close is a failure with a
      // reason, and the reason is the useful half — it names the square it stopped on.
      return { ok: !!r?.engaged, result: r,
               why: r?.engaged ? undefined : (r?.why ?? 'did not engage') };
    }

    case 'act': {
      const r = await call(step.tool, { agent, ...step.args }, step.timeoutMs ?? 120_000)
        .catch(e => ({ error: e.message }));
      const said = (k) => r && typeof r === 'object' && r[k] === false;
      // `started: false` is how `autopilot` and `travel` refuse WITHOUT throwing (a bad
      // farm_strategy, a missing hunt, a journey gate) — the same "ok but did nothing" as the
      // 2026-10-11 practice_spells refusal. EXCEPT `keeper_backed: true`, which is autopilot's
      // SUCCESS on every keeper-backed character: the order went to the keeper process instead
      // of a broker shell. There the proof is `keeper_push`, and `pushed: false` means the
      // keeper never got the order and keeps the posture it had.
      const keeperBacked = r && typeof r === 'object' && r.keeper_backed === true;
      const pushFailed = r && typeof r === 'object' && r.keeper_push?.pushed === false;
      const denied = said('ok') || said('done') || said('fought') || said('engaged') ||
                     said('accepted') || said('landed') ||
                     (said('started') && !keeperBacked) || pushFailed;
      return { ok: !r?.error && !denied, result: r,
               why: r?.error ?? (denied
                 ? (pushFailed && !(said('started') && !keeperBacked)
                     ? `the order was recorded but never reached the keeper: ${r.keeper_push.error ?? 'push refused'}`
                     : (r.why ?? r.reason ?? `${step.tool} reported it did not happen`))
                 : undefined) };
    }

    // See `rideChalice` above. The reply is a claim; the room the world reports is the result.
    case 'ride_chalice': {
      const expect = Number(step.expect ?? 714);
      const here = async () => { const o = await observe(agent); return o.ok ? Number(o.room) : null; };
      if (await here() === expect) return { ok: true, room: expect, already: true };
      const budget = Math.max(30_000, Math.min(Number(step.budgetMs ?? 480_000), 1_800_000));
      const r = await call('chalice_ride', { agent, why: step.why ?? `fleet errand: ${ctx.name}`,
        ...(step.maxHops != null ? { max_hops: Number(step.maxHops) } : {}),
        ...(step.queue != null ? { queue: step.queue !== false } : {}), budget_ms: budget },
        budget + 180_000).catch(e => ({ error: e.message }));
      // A STATUS READ RIGHT AFTER A LANDING CAN BE THE KEEPER'S LAST SNAPSHOT, so a reported landing
      // is given a few reads to show up before it is called a disagreement.
      let room = await here();
      for (let i = 0; room !== expect && r?.landed && i < 4; i++) { await sleep(1500); room = await here(); }
      if (room === expect)
        return { ok: true, room, ms: r?.ms ?? null, ticket: r?.ticket ?? null,
                 ...(r?.landed ? {} : { note: `the keeper did not report a landing, but the world puts the rider in ${expect}` }) };
      const why = r?.error ? `chalice_ride did not answer: ${r.error}`
        : r?.refused ? `ride refused (${r.refused}): ${r.why}`
        : r?.landed ? `the keeper reported a landing in ${r.room}, but the world puts the rider in ${room ?? 'an unreadable room'}`
        : (r?.why ?? 'the ride did not happen');
      return { ok: false, refused: r?.refused ?? null, room, why };
    }

    // See the `supply` step above for the four silent failures this exists to prevent.
    case 'supply': {
      const want = String(step.what ?? '').trim();
      if (!want && step.icon_rsc == null) return { ok: false, why: 'supply needs something to move' };
      // A SUBSTRING TEST ON LOWERCASED NAMES, AND DELIBERATELY NOT A REGEX. `what` is an
      // item name typed by a caller, so building a pattern out of it means escaping it —
      // and the family match is the whole point: `mushroom` has to cover red, blue, purple,
      // edible and Inky-cap, which are five stacks and all valid reagents. Anchoring it
      // (`/^mushroom$/`) read ONE against a pack holding sixty-four.
      //
      // `exact` and `icon_rsc` narrow it to one thing (see `supplyMatcher`), and the receiver's
      // count is read through the SAME test — a count read through the family is how a healing
      // wand handed over in place of a lightning wand was scored as delivered.
      const matches = supplyMatcher(want, { exact: step.exact === true || step.exact === 'true', icon_rsc: step.icon_rsc });
      const countIn = (inv) => (inv?.items ?? [])
        .filter(matches)
        .reduce((n, i) => n + (i.amount || 1), 0);
      const read = (who) => call('inventory', { agent: who }, 60_000).catch(() => null);

      const before = countIn(await read(step.to));
      const bite = Number(step.bite) > 0 ? Number(step.bite) : 60;
      const target = step.amount == null ? Infinity : Number(step.amount);
      let moved = 0, rounds = 0, last = null;

      // A PACK READ WHOSE IDS A SAVE HAS ALREADY RENUMBERED IS NOT A READ TO SEND FROM. The
      // broker stamps every reply carrying ids with `ids_stale`; true means the keeper's
      // post-save re-read has not landed yet, so wait a beat and read again rather than send
      // numbers the server no longer uses.
      const readFresh = async (who) => {
        let r = await read(who);
        for (let i = 0; i < 2 && r?.ids_stale === true; i++) { await sleep(2000); r = await read(who); }
        return r;
      };
      let staleRetried = false;
      while (moved < target && rounds++ < (Number(step.rounds) || 6)) {
        // RESOLVED EVERY ROUND, NOT ONCE. A hand-over SPLITS the giver's stack, so the id and
        // the amount both change underneath a loop that cached them — and a `keep` floor has
        // to be measured against what is actually left rather than what was there first.
        const donor = await readFresh(step.from);
        if (!donor?.items) return { ok: false, why: `could not read ${step.from}'s pack`, moved };
        const stacks = (donor.items)
          .filter(i => matches(i) && i.id != null)
          .sort((a, b) => (b.amount || 1) - (a.amount || 1));
        const held = stacks.reduce((n, i) => n + (i.amount || 1), 0);
        const spare = held - (Number(step.keep) || 0);
        if (spare <= 0 || !stacks.length) break;
        const s0 = stacks[0];
        const send = Math.max(1, Math.min(bite, spare, target - moved, s0.amount || 1));
        // THE ID TRAVELS WITH ITS NAME AND ITS GENERATION. An object id is a handle for one
        // server save; with the name and the read's `ids_as_of`, a save that lands between this
        // read and the offer (the exchange may walk for minutes) is followed to the same stack
        // by name instead of failing "carrying nothing matching those ids" — 2026-10-04 22:37Z.
        last = await call('supply', { from: step.from, to: step.to,
                                      what: [{ id: s0.id, amount: send, ...(s0.name ? { name: String(s0.name) } : {}) }],
                                      ...(Number.isFinite(donor.ids_as_of) ? { ids_as_of: donor.ids_as_of } : {}),
                                      ...(step.no_dropoff === true || step.no_dropoff === 'true' ? { no_dropoff: true } : {}) },
                          step.timeoutMs ?? 180_000).catch(e => ({ error: e.message }));
        // AND A STALE-ID REFUSAL IS RETRIED ONCE, AFTER A FRESH READ, rather than ending the
        // step. It is a refusal about the HANDLE, not about the goods: the stack is still there
        // under a new number, and the next read will say which.
        if (!last?.supplied && !staleRetried &&
            STALE_ID_REASON.test(String(last?.reason ?? last?.error ?? ''))) {
          staleRetried = true;
          ctx.log?.(agent, `supply ${step.from} -> ${step.to}: ${last?.reason ?? last?.error} — re-reading and retrying once`);
          rounds--;
          continue;
        }
        // A refusal here is the ordinary end of the loop, not a throw: the commonest one is
        // `receiver_full`, which is a true and useful answer about the RECEIVER.
        if (!last?.supplied) break;
        moved += send;
      }

      // THE FLOOR AROUND THE GIVER (m59-floor-cache.mjs, operator 2026-11-05), automatically: when an AMOUNT was asked and the
      // giver could not supply all of it, the receiver picks the rest up off the floor within a few squares of the giver --
      // exact names (the family 'arrows' is nerudite arrows then arrows), verified by its own pack. Same room only.
      let floor = null;
      if (Number.isFinite(target) && step.from !== step.to) {
        const short = target - (countIn(await read(step.to)) - before);
        if (short > 0 && want)
          floor = await call('floor_cache', { action: 'pickup', agent: step.to, near: step.from, what: want, amount: short }, step.timeoutMs ?? 180_000)
            .catch(e => ({ ok: false, got: 0, why: e.message }));
        if (floor?.got > 0) ctx.log?.(agent, `supply ${step.from} -> ${step.to}: ${floor.got} ${want} from the floor around ${step.from}`);
      }

      const after = countIn(await read(step.to));
      const received = after - before;
      // THE RECEIVER'S COUNT DECIDES. `moved` is what was asked for and believed; `received` is
      // what the receiver can be seen to hold.
      //
      // DELIBERATELY NOT CALLED `gained`. The `shop` step already returns a `gained` ARRAY of
      // {match, got, asked}, and the run formatter maps over it — so a number under that name
      // crashed the reporter with "r.gained.map is not a function" while the goods had moved
      // perfectly well. A field name is part of the contract even when the step is new.
      if (received > 0) return { ok: true, what: want, received, before, after, rounds: rounds - 1,
                                 ...(floor?.got > 0 ? { from_floor: floor.got } : {}),
                                 ...(last?.to_floor ? { to_floor: last.to_floor.dropped } : {}),
                                 ...(last?.reason ? { said: last.reason } : {}) };
      return { ok: false, what: want, before, after,
               why: last?.reason ?? last?.error ?? `${step.to} holds no more ${want} than before` };
    }


    // GUARANTEE 5, INSIDE ONE ROOM. `walk` already refuses to re-issue a journey while one
    // is walking; this is the same rule for the walk that happens after you arrive.
    //
    // WHAT IT COST, 2026-09-10 06:18:57Z. Marco Polo (20 max health) was walked across room
    // 587 with `act('walk_to', ...)`, and it came back
    //
    //     { error: "The operation was aborted due to timeout", timed_out_after_ms: 60000 }
    //
    // The 60 seconds is the BROKER's cap on its own RPC to the keeper — not fleetScript's
    // (`act` passes 120s and `call` defaults to 180s) and not the walk's budget. The keeper
    // was still walking; only the answer had stopped. `act` scored it as a step failure, the
    // script unwound, and the lease went back to the keeper in the middle of the Twisted
    // Wood. He was unheld and down to 12 of 20 inside the minute.
    //
    // So the reply is not the outcome, which is the oldest rule in this repository: no error
    // has never meant success, and an error has never meant failure either. This issues the
    // walk ONCE and then reads the world back.
    case 'walk_to': {
      if (notASquare(step.row) || notASquare(step.col))
        return { ok: false, outcome: 'no_square',
                 why: `the plan asked for a walk to r${step.row}c${step.col}, which is not a square. A run-time ` +
                      'target that resolved to nothing belongs in an `optional` step, which then skips it' };
      const within = step.within ?? 0;
      const deadline = Date.now() + (step.deadlineMs ?? 240_000);
      const stallMs = step.stallMs ?? 45_000;
      const square = () => statusWithPosition(agent);
      const posOf = s => ({ row: s?.you?.row ?? null, col: s?.you?.col ?? null,
                            room: Number(s?.where?.num ?? s?.room?.num ?? s?.room_num ?? NaN) });
      // THE LAST REFUSAL, KEPT FOR THE RECEIPT (2026-10-26: "did not reach r23c16 within the budget; last seen r56c48 in
      // 27" twice in a night, and nothing said whether a body, a wall or a deviation refused it). The reply is still not the
      // outcome -- the world is read back below -- but its reason is the only account of WHY it stopped.
      let lastWalk = null;
      const walkWhy = () => lastWalk == null ? null
        : lastWalk.error ? `last walk_to reply: ${lastWalk.error}`
        : [lastWalk.reason, lastWalk.fine_reason, lastWalk.note].filter(Boolean).join('; ') || null;
      const issue = () => call('walk_to', { agent, col: step.col, row: step.row,
                                            arrive_within: step.arriveWithin ?? 6 },
                               step.timeoutMs ?? 120_000)
        .then(r => { lastWalk = r ?? null; }).catch(e => { lastWalk = { error: e?.message ?? String(e) }; });
      const start = posOf(await square());
      // `leaveRoom: true` says the destination is a TRIGGER SQUARE — somewhere that moves the
      // body somewhere else — so arriving on it is the failure and leaving is the success.
      // Room 587's cave trigger is one; nothing else about the walk changes.
      const wantRoom = step.room ?? start.room;
      issue();
      let last = null, lastMoved = Date.now(), reissued = 0;
      for (;;) {
        await sleep(step.pollMs ?? 5000);
        const p = posOf(await square());
        const at = `r${p.row}c${p.col} in ${p.room}`;
        if (Number.isFinite(p.room) && Number.isFinite(wantRoom) && p.room !== wantRoom)
          return step.leaveRoom
            ? { ok: true, outcome: 'left_the_room', room: p.room, at }
            : { ok: false, outcome: 'left_the_room', room: p.room,
                why: `the walk ended in room ${p.room}, not ${wantRoom} — something moved the body` };
        if (p.row != null && Math.abs(p.row - step.row) <= within
                          && Math.abs(p.col - step.col) <= within)
          return step.leaveRoom
            ? { ok: false, outcome: 'arrived', at,
                why: `stood on r${step.row}c${step.col} and was NOT moved — the trigger did not fire` }
            : { ok: true, outcome: 'arrived', at, reissued };
        if (!last || last.row !== p.row || last.col !== p.col) { last = p; lastMoved = Date.now(); }
        else if (Date.now() - lastMoved > stallMs) {
          // ONE RE-ISSUE, AND NOT TWO. A second identical stall is the signal to stop moving
          // the body and start measuring the ground; proving the same refusal a third time is
          // the failure mode the node-runner skill exists to stop.
          if (reissued >= 1)
            return { ok: false, outcome: 'stalled', at, reissued, last_walk: walkWhy(),
                     why: `no movement at ${at} across two attempts — measure the ground ` +
                          `(node tools/m59-exitreport.mjs ${p.room}) rather than asking again` +
                          (walkWhy() ? ` (${walkWhy()})` : '') };
          reissued++; lastMoved = Date.now();
          ctx.log(agent, `walk_to r${step.row}c${step.col}: still at ${at} — cancelling, standing up, re-issuing once`);
          // CANCEL THE ONE THAT IS STILL WALKING BEFORE ISSUING ANOTHER. A `walk_to` whose
          // RPC has timed out is NOT a walk that has stopped — the keeper is still moving the
          // body — so a second order arrives on top of the first and the two fight for it.
          // Measured in room 39 on 2026-09-10: a re-plan read the body's square, the previous
          // order moved it two squares while the new route was being computed, and the first
          // waypoint of that route was then unreachable from where the body actually was.
          // Three rounds of that, each one planning from a position that had already expired.
          await call('cancel_movement', { agent, why: 'walkTo re-issue' }, 30_000).catch(() => {});
          // A RESTING CHARACTER CANNOT MOVE: player.kod:1162 sets PFLAG_NO_MOVE together with
          // PFLAG_NO_FIGHT and PFLAG_NO_MAGIC. Recovery is one of the four protected
          // faculties a commander hold deliberately leaves with the keeper, so the keeper can
          // sit the body down in the middle of an errand and nothing reports an error.
          await call('rest', { agent, stand: true }, 30_000).catch(() => {});
          issue();
        }
        if (Date.now() > deadline)
          return { ok: false, outcome: 'out_of_time', at, reissued, last_walk: walkWhy(),
                   why: `did not reach r${step.row}c${step.col} within the budget; last seen ${at}` +
                        (walkWhy() ? ` (${walkWhy()})` : '') };
      }
    }

    // See `crawlTo` above. Short version: `short_hop` moves and does not plan, `/movecheck`
    // says whether a refusal is a BODY or the GROUND, and those want opposite responses.
    case 'crawl_to': {
      const goal = { row: step.row, col: step.col };
      // A CRAWL TO NOWHERE IS NOT A SHORT CRAWL, IT IS A FULL DEADLINE SPENT ON NaN. `chebyshev`
      // against a null goal is NaN, every comparison against it is false, and the loop runs to
      // `maxSteps` asking the keeper for neighbours it will never use. Reachable the moment a
      // square is chosen at run time — which is the point of a dynamic `col`/`row` — so it is
      // refused here the same way `walk` refuses a destination that is not a room number.
      if (notASquare(goal.row) || notASquare(goal.col))
        return { ok: false, outcome: 'no_square',
                 why: `the plan asked for a crawl to r${goal.row}c${goal.col}, which is not a ` +
                      `square. A run-time target that resolved to nothing belongs in an ` +
                      `\`optional\` step, not in a walk that will spend its whole budget` };
      const within = step.within ?? 0;
      const healBelow = step.healBelow ?? 0.5;
      const bodyWaitMs = step.bodyWaitMs ?? 6000;
      const bodyRetries = step.bodyRetries ?? 8;
      // TWO WAITS IS TWELVE SECONDS, which is long enough for a wanderer to clear a square and
      // far short of the 50 seconds two deadlocked fleet-mates used to spend staring at each
      // other. `bodyRetries` still caps the total, so this only decides where the patience is
      // spent, never how much there is.
      const bodyPatience = step.bodyPatience ?? 2;
      // AND A DETOUR THAT GAINS NOTHING IS STILL A BODY IN THE WAY. Going around has to be
      // bounded by something other than `maxSteps`, or the honest diagnosis — "a body, not the
      // ground" — degrades into `out_of_steps`, which points a reader at the geometry.
      const aroundRetries = step.aroundRetries ?? 4;
      const deadline = Date.now() + (step.deadlineMs ?? 300_000);
      const maxSteps = step.maxSteps ?? 120;

      const ports = await keeperPorts(ctx.fleet, { wantAgent: agent });
      const entry = ports.get(agent);
      if (!entry)
        return { ok: false, outcome: 'no_keeper',
                 why: `no keeper process answered for ${agent} on this fleet's band — ` +
                      `crawl_to needs one, because /movecheck and short_hop both live there` };
      let who = { ...entry, agent };

      const posOf = s => ({ row: s?.you?.row ?? null, col: s?.you?.col ?? null,
                            room: Number(s?.where?.num ?? s?.room?.num ?? s?.room_num ?? NaN) });
      const read = async () => posOf(await statusWithPosition(agent));
      const start = await read();
      const wantRoom = step.room ?? start.room;

      let waited = 0, healed = 0, sidesteps = 0, hops = 0, probed = 0, readdressed = 0;
      // The closest this crawl has ever been, and how close it was when it first gave up on
      // waiting and started walking around. A detour is only working if the first comes below
      // the second.
      let arounds = 0, bestAway = Infinity, awayAtDetour = Infinity;
      // Consecutive status reads that carried no position. See the guard in the loop.
      let blind = 0;
      const blindTries = step.blindTries ?? 5;
      const recent = [];
      let lastGround = [];

      // A KEEPER CAN RESTART MID-CRAWL AND THEN THE TUPLE WE ADDRESS IS A GHOST. Measured on
      // prod 2026-09-10: the crawl resolved the keeper once at the top, and fifty seconds in
      // /movecheck went silent — while the same call by hand, with the pid read fresh from
      // /health, returned all four neighbours at once. So an empty movecheck is a QUESTION
      // about the address before it is an answer about the ground.
      const askNeighbours = async () => {
        const first = await keeperMovecheck(who).catch(() => null);
        if (first) return first;
        const rescanned = await keeperPorts(ctx.fleet, { wantAgent: agent, maxAgeMs: 0 });
        const now = rescanned.get(agent);
        if (!now || now.pid === who.pid) return null;
        ctx.log(agent, `crawl_to: keeper moved from pid ${who.pid} to ${now.pid} — re-addressing`);
        who = { ...now, agent };
        readdressed++;
        return keeperMovecheck(who).catch(() => null);
      };

      for (let i = 0; i < maxSteps; i++) {
        if (Date.now() > deadline) {
          const p = await read();
          return { ok: false, outcome: 'out_of_time', hops, waited, healed, readdressed,
                   at: `r${p.row}c${p.col}`, away: chebyshev(p, goal),
                   why: `ran out of time ${chebyshev(p, goal)} square(s) from r${goal.row}c${goal.col}` };
        }

        const st = await statusWithPosition(agent);
        const p = posOf(st);
        if (Number.isFinite(p.room) && Number.isFinite(wantRoom) && p.room !== wantRoom)
          return { ok: false, outcome: 'left_the_room', room: p.room,
                   why: `the crawl ended in room ${p.room}, not ${wantRoom}` };
        // A CRAWL THAT CANNOT SEE WHERE IT IS MUST STOP, NOT KEEP HOPPING.
        //
        // `you` can come back EMPTY on a keeper-backed character while everything around it
        // looks healthy. The broker fills it from the keeper's `/room-view`, and when that
        // fetch does not land it says so in `source` — "keeper snapshot — /room-view on the
        // keeper has the room contents" instead of "...plus the keeper's own room view" — and
        // returns `you: null` with `fresh: true`. Nothing errors.
        //
        // What that did to this loop before the check below: `chebyshev(null, goal)` is NaN,
        // every comparison against NaN is false, so the arrival test never fires, `crawlChoice`
        // finds nothing "closer" and nothing "blocking", and falls through to a SIDESTEP onto
        // whichever neighbour /movecheck offered. The body then wanders one square at a time
        // for the whole deadline and the step reports `out_of_time, at: rnullcnull` — a
        // sentence naming the symptom in a field that is literally the word null.
        //
        // Measured 2026-09-19 on shadow22 at the Temple of Qor's trigger square: 32 hops,
        // `away: 26`, deadline spent, nothing learned. Five of six characters read `you: null`
        // in the same minute while shadow01 read `r14c20` — so it is per-call rather than
        // fleet-wide, which is exactly what makes it survivable and invisible.
        //
        // Retried rather than refused on the first miss, because it IS transient; but bounded,
        // because a walk that reports progress it cannot see is worse than one that stops.
        if (p.row == null || p.col == null) {
          blind++;
          if (blind >= blindTries)
            return { ok: false, outcome: 'position_unreadable', at: null,
                     hops, waited, healed, arounds, readdressed, blind,
                     why: `the broker answered ${blind} status reads in a row with no position ` +
                          `(\`you\` empty, \`source\` says /room-view did not land). A crawl ` +
                          `cannot aim without knowing where it is, and hopping anyway spends ` +
                          `the deadline walking at random. The keeper is up — this is the ` +
                          `room-view fetch, not the character.` };
          ctx.log(agent, `crawl_to: no position in the status reply (${blind}/${blindTries}) — ` +
                         `re-reading rather than hopping blind`);
          await sleep(step.blindWaitMs ?? 1500);
          continue;
        }
        blind = 0;
        if (chebyshev(p, goal) <= within)
          return { ok: true, outcome: 'arrived', at: `r${p.row}c${p.col}`,
                   hops, waited, healed, sidesteps, arounds, probed, readdressed };
        bestAway = Math.min(bestAway, chebyshev(p, goal));

        // HEAL WHEREVER IT BECOMES NECESSARY, not once at the top. `rest` walks to a safe wall
        // and refuses the open; "nowhere here is safe" is a true answer and is not fatal.
        const health = healthFractionOf(st);
        if (health != null && health < healBelow) {
          ctx.log(agent, `crawl_to: ${Math.round(health * 100)}% health — resting at a safe wall first`);
          const r = await runStep(ctx, agent,
            { do: 'rest', health: step.healTo ?? 0.9, unsafe: step.restUnsafe }, state);
          healed++;
          if (!r.ok) ctx.log(agent, `crawl_to: could not rest safely (${r.why}) — carrying on hurt`);
          continue;
        }

        const neighbours = await askNeighbours();
        if (!neighbours)
          return { ok: false, outcome: 'no_movecheck', at: `r${p.row}c${p.col}`,
                   hops, waited, healed, readdressed,
                   why: `the keeper would not answer /movecheck even after re-addressing ` +
                        `(pid ${who.pid}), so there is no way to tell a body in the way from ` +
                        `ground that does not cross` };

        const choice = crawlChoice({ neighbours, at: p, goal, avoid: recent,
                                     waited, bodyPatience });
        lastGround = choice.ground;

        if (choice.verdict === 'body') {
          // THE ORC. The one refusal in this game that fixes itself, so it is waited out
          // rather than reported — but COUNTED, because a body that never moves is a
          // different finding from one that does.
          if (waited >= bodyRetries)
            return { ok: false, outcome: 'body_will_not_move', at: `r${p.row}c${p.col}`,
                     away: chebyshev(p, goal), hops, waited, healed, readdressed,
                     blockers: choice.bodies.map(b => `${b.dir}->r${b.row}c${b.col}`),
                     why: `something has been standing in the way for ${bodyRetries} tries at ` +
                          `r${p.row}c${p.col} — ${choice.bodies.map(b => b.dir).join(', ')} ` +
                          `blocked by a BODY, not by the ground, and no open square to go ` +
                          `around by. Clear it or come back.` };
          waited++;
          ctx.log(agent, `crawl_to: r${p.row}c${p.col} — a body blocks ` +
                         `${choice.bodies.map(b => b.dir).join(', ')}; waiting ${bodyWaitMs}ms ` +
                         `(${waited}/${bodyRetries})`);
          await sleep(bodyWaitMs);
          continue;
        }
        if (choice.verdict === 'boxed') {
          // FOUR REFUSED CARDINALS IS NOT FOUR WALLS — /movecheck cannot be asked about a
          // diagonal at all. Measured by hand in room 39 before this verb existed: boxed on
          // all four cardinals at r13c40, and a blind NE hop moved the body.
          const diagonals = [[-1, 1], [1, 1], [1, -1], [-1, -1]]
            .map(([dr, dc]) => ({ dir: `${dr < 0 ? 'N' : 'S'}${dc > 0 ? 'E' : 'W'}`,
                                  row: p.row + dr, col: p.col + dc }))
            .sort((a, b) => chebyshev(a, goal) - chebyshev(b, goal));
          let escaped = null;
          for (const d of diagonals) {
            await call('cancel_movement', { agent, why: 'diagonal probe' }, 20_000).catch(() => {});
            await call('short_hop', { agent, to_col: d.col, to_row: d.row }, 40_000).catch(() => {});
            hops++;
            await sleep(step.settleMs ?? 1200);
            const now = await read();
            if (now.row === d.row && now.col === d.col) { escaped = d; break; }
          }
          if (escaped) {
            probed++;
            ctx.log(agent, `crawl_to: no cardinal out of r${p.row}c${p.col} — ` +
                           `${escaped.dir} diagonal took it to r${escaped.row}c${escaped.col}`);
            recent.push({ row: p.row, col: p.col });
            if (recent.length > (step.memory ?? 4)) recent.shift();
            continue;
          }
          return { ok: false, outcome: 'boxed_in', at: `r${p.row}c${p.col}`,
                   away: chebyshev(p, goal), hops, waited, healed, probed, readdressed,
                   why: `every direction out of r${p.row}c${p.col} is refused, diagonals ` +
                        `included: ` +
                        neighbours.map(n => `${n.dir} ${n.blocked ? (n.reason ?? 'blocked') : 'open'}`)
                                  .join(', ') + '; all four diagonals probed and none moved the body' };
        }
        if (choice.verdict === 'sidestep') sidesteps++;
        if (choice.verdict === 'around') {
          // A DETOUR THAT NEVER GETS CLOSER IS NOT A DETOUR. `bestAway` is the closest this
          // crawl has managed; if four goes around a body have not improved on it, the body is
          // against something that the detour cannot get past, and saying `out_of_steps` here
          // would send the next reader to measure the floor.
          if (arounds >= aroundRetries && bestAway >= awayAtDetour)
            return { ok: false, outcome: 'body_will_not_move', at: `r${p.row}c${p.col}`,
                     away: chebyshev(p, goal), hops, waited, healed, arounds, readdressed,
                     blockers: choice.bodies.map(b => `${b.dir}->r${b.row}c${b.col}`),
                     why: `a body has been in the way at r${p.row}c${p.col} — ` +
                          `${choice.bodies.map(b => b.dir).join(', ')} blocked by a BODY, not ` +
                          `by the ground — through ${waited} wait(s) and ${arounds} attempt(s) ` +
                          `to walk around it, none of which got any closer than ${bestAway} ` +
                          `square(s). Clear it or come back.` };
          if (!arounds) awayAtDetour = bestAway;
          arounds++;
          ctx.log(agent, `crawl_to: r${p.row}c${p.col} — ` +
                         `${choice.bodies.map(b => b.dir).join(', ')} still blocked by a body ` +
                         `after ${waited} wait(s); going around via ${choice.move.dir}`);
        }

        const to = choice.move;
        await call('cancel_movement', { agent, why: 'crawl step' }, 20_000).catch(() => {});
        const hop = await call('short_hop', { agent, to_col: to.col, to_row: to.row }, 40_000)
          .catch(e => ({ error: e.message }));
        hops++;
        await sleep(step.settleMs ?? 1200);
        const after = await read();
        if (after.row === to.row && after.col === to.col) {
          recent.push({ row: p.row, col: p.col });
          if (recent.length > (step.memory ?? 4)) recent.shift();
          ctx.log(agent, `crawl_to: ${to.dir} -> r${after.row}c${after.col} ` +
                         `(${chebyshev(after, goal)} from r${goal.row}c${goal.col})`);
        } else {
          // The hop was sent and the body did not move. `short_hop` cannot say why; the reason
          // comes from asking /movecheck again on the next pass, which is where the split is.
          ctx.log(agent, `crawl_to: ${to.dir} did not take` +
                         (hop?.reason ? ` (${hop.reason})` : hop?.error ? ` (${hop.error})` : ''));
          recent.push({ row: to.row, col: to.col });
          if (recent.length > (step.memory ?? 4)) recent.shift();
        }
      }
      const end = await read();
      return { ok: false, outcome: 'out_of_steps', at: `r${end.row}c${end.col}`,
               away: chebyshev(end, goal), hops, waited, healed, sidesteps, arounds, probed, readdressed,
               ground: lastGround.map(g => `${g.dir}->r${g.row}c${g.col}`),
               why: `${maxSteps} hops and still ${chebyshev(end, goal)} square(s) out` };
    }

    case 'say': {
      return sayToNpc(step, {
        look: () => call('look', { agent }, 30_000).catch(() => null),
        walkTo: (target, opts) => call('walk_to',
          { agent, col: target.col, row: target.row, arrive_within: opts.arriveWithin }, opts.timeoutMs),
        log: text => ctx.log(agent, text),
        speak: async text => {
          const before = await call('chat', { agent }, 30_000).catch(() => null);
          const beforeSeq = Number(before?.seq?.[agent] ?? 0);
          const spoken = await call('say', { agent, text }, 30_000)
            .catch(error => ({ error: error.message }));
          await sleep(step.listenMs ?? 3000);
          const after = await call('chat', { agent }, 30_000).catch(() => null);
          const replies = (after?.messages ?? [])
            .filter(m => Number(m.seq ?? 0) > beforeSeq && !m.self)
            .map(m => ({ name: m.name ?? null, text: String(m.text ?? '') }));
          return { spoken_ok: !spoken?.error, replies };
        },
      });
    }

    case 'verify': {
      const v = await step.fn({ agent, observe, call, state, fleet: ctx.fleet,
                               minHealth: ctx.minHealth, fragileBelow: ctx.fragileBelow,
                               keeper: (name, args, ms) => keeperActionFor(ctx.fleet, agent, name, args, ms) });
      // AN OBJECT IS TRUTHY, AND THIS USED TO BE `Boolean(v)`.
      //
      // So a verify returning `{ ok: false, why: '...' }` — the shape every script on disk
      // and in this file's own documentation uses — was recorded as a PASS. The step that
      // exists to read the result back out of the world was the one step that could not
      // fail, unless its callback returned a falsy primitive or threw.
      //
      // The offline suite never caught it because it only ever exercised
      // `verify(async () => true)` and `verify(async () => false)`. Booleans work either
      // way; the convention actually in use did not.
      //
      // What it hid, 2026-09-12: `fund-loial.mjs` returns `true` on success and an
      // `{ok:false}` carrying "CHECK THE RECEIVER'S PURSE BEFORE RE-RUNNING" on failure —
      // a message that could never print. `buy-orc-teeth.mjs` ends with "are there teeth
      // aboard, and how many" and would have passed with none. And in one session I wrote
      // four checks that reported success over a failed outcome and went looking for the
      // fault in the game: a `supply` that answered `receiver_full` for both casters
      // returned `{ok:false,...}` and the run said `step 0 (verify) ok`.
      //
      // A BOOLEAN STILL MEANS WHAT IT MEANT. Both conventions are live, so honour `ok` when
      // the callback returns an object that HAS one, and fall back to truthiness otherwise —
      // an object with no `ok` (a bare `{room: 52}`) keeps meaning "it answered, so it
      // passed", which is what several callers rely on.
      const said = v !== null && typeof v === 'object' && 'ok' in v;
      const ok = said ? Boolean(v.ok) : Boolean(v);
      // AND CARRY WHAT IT SAID. `why` on a failure and the rest of the object on a pass:
      // a verify that measured something ("teeth: 30") was reporting only `ok`, so the run
      // result could not tell an operator what it had actually seen.
      const extra = (v !== null && typeof v === 'object') ? { ...v } : {};
      delete extra.ok; delete extra.why;
      return ok
        ? { ok: true, ...extra }
        : { ok: false, why: (said && v.why) || step.why || 'verification failed', ...extra };
    }

    default:
      return { ok: false, why: `unknown step "${step.do}"` };
  }
}

async function inventoryCounts(agent, lines) {
  const inv = await call('inventory', { agent }, 60_000).catch(() => ({ items: [] }));
  return lines.map(l => (inv.items || [])
    .filter(i => l.match.test(i.name || ''))
    .reduce((n, i) => n + (i.amount || 1), 0));
}

// ---------------------------------------------------------------- vault eviction
//
// THE CAPS LIVE WITH THE FLEET, NOT WITH THE HARNESS. `substrate/dumbot/vault-strategy.mjs`
// is this machine's file — gitignored, like substrate/loadouts — and it holds the per-item
// stockpile caps, the bulk/value tables the eviction ranks on, and the disposition rules.
// A machine without one simply does not evict, which is the correct behaviour for a fleet
// that has never said what it wants kept.
//
// It is loaded ONCE and cached. That is a real constraint worth stating: editing the caps
// does not take effect until the process restarts, the same as every other substrate hook.
// THREE PLACES, MOST SPECIFIC FIRST, and there is always an answer:
//
//   M59_VAULT_STRATEGY                      an explicit path. Testing, and one-off runs.
//   substrate/dumbot/vault-strategy.mjs     THIS MACHINE'S fleet, gitignored like loadouts.
//   tools/vault-strategies/keep-unbuyable   the default that ships — see that file.
//
// A fleet that has never said what it wants therefore still gets a defensible shelf rather
// than an unbounded one, which is the behaviour an operator expects from a feature that
// exists at all. Overriding is writing one file; there is nothing to switch on.
export const DEFAULT_VAULT_STRATEGY =
  join(REPO_ROOT, 'tools', 'vault-strategies', 'keep-unbuyable.mjs');

const vaultStrategyCache = new Map();
export async function fleetVaultStrategy() {
  const local = join(REPO_ROOT, 'substrate', 'dumbot', 'vault-strategy.mjs');
  const file = process.env.M59_VAULT_STRATEGY
    || (existsSync(local) ? local : DEFAULT_VAULT_STRATEGY);
  if (vaultStrategyCache.has(file)) return vaultStrategyCache.get(file);
  let mod = null;
  if (existsSync(file)) {
    try { mod = await import(pathToFileURL(file).href); }
    catch { mod = null; }                  // a broken strategy must not break a vault trip
  }
  vaultStrategyCache.set(file, mod);
  return mod;
}

const sameItemName = (a, b) =>
  String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * READ THE VAULT BACK AND TAKE OUT WHAT NO LONGER EARNS ITS SLOT.
 *
 * Runs after every deposit, because the deposit is the only moment we are standing in front
 * of the vaultman with the pack already unburdened. Reading it back is a BUY request — a
 * vaultman's sell list is your own deposit offered at a retrieval fee — so `list` is both
 * how we see the contents and how we open the menu we withdraw through.
 *
 * WHY WITHDRAWN SURPLUS IS SAFE TO SELL, which is the part that is not obvious: the circuit
 * vaults BEFORE any shop stop, deliberately, so that a wrong keep list cannot sell the
 * stock. That ordering gives the invariant this relies on — once the deposit has run, the
 * intended stockpile is in the VAULT, and anything of a capped name left in the pack is
 * surplus by construction. So the sell step may un-keep exactly the evicted names without
 * risking the collection.
 */
async function runEvictionCheck(ctx, agent, step, call) {
  const mod = await fleetVaultStrategy();
  if (!mod?.evictionPlan)
    return { ran: false, why: 'no usable vault strategy (not even the shipped default)' };

  const listed = await call('vault', { agent, action: 'list' }, 180_000)
    .catch(e => ({ error: e.message }));
  if (listed?.error || listed?.ok === false)
    return { ran: false, why: listed?.error ?? listed?.reason ?? 'the vaultman did not open a list' };
  const contents = listed.items ?? [];
  if (!contents.length) return { ran: true, held: 0, evicted: [], why: 'the vault is empty' };

  const plan = mod.evictionPlan(contents);
  const rows = (plan?.plan ?? []).filter(r => Number(r.evict) > 0);
  if (!rows.length)
    return { ran: true, held: contents.length, evicted: [],
             pct: plan?.pct ?? null, why: 'everything is under its cap' };

  // WITHDRAWAL IS A PURCHASE AND PURCHASES NEED IDS, which `vault list` does not carry — it
  // reports names and amounts. The shop tool lists the same menu WITH ids, so one extra read
  // buys the whole plan.
  const menu = await call('shop', { agent, seller: step.vaultman }, 180_000)
    .catch(e => ({ error: e.message }));
  const offered = menu?.items ?? [];

  const done = [];
  for (const r of rows) {
    const row = offered.find(i => sameItemName(i.name, r.name));
    if (!row) { done.push({ ...r, ok: false, why: 'the vaultman did not offer it back' }); continue; }
    const bought = await call('shop',
      { agent, seller: step.vaultman, buy_ids: [{ id: row.id, amount: r.evict }] }, 300_000)
      .catch(e => ({ error: e.message }));
    if (bought?.error) { done.push({ ...r, ok: false, why: bought.error }); continue; }

    // THE DISPOSITION DECIDES WHAT HAPPENS NEXT, AND SELL IS THE DEFAULT.
    //
    //   sell / hand-over-or-sell  leave it in the pack and un-keep the name for the shop
    //                             stops further down the circuit. A genuine hand-off needs a
    //                             two-sided trade with a character this errand is not driving,
    //                             so it degrades to selling and SAYS SO rather than pretending.
    //   carry                     leave it in the pack, still protected. Inky-caps are food.
    //   drop                      put it down here; it was not worth the retrieval fee.
    const disposition = r.disposition ?? 'sell';
    if (disposition === 'drop') {
      await call('act', { agent, verb: 'drop', target: r.name, amount: r.evict }, 120_000)
        .catch(() => null);
    }
    done.push({ ...r, ok: true, disposition,
                degraded: disposition === 'hand-over-or-sell'
                  ? 'no fleetmate is being driven by this errand, so it is sold' : undefined });
  }
  return { ran: true, held: contents.length, pct: plan?.pct ?? null,
           freed: plan?.freed ?? 0, evicted: done };
}
// ---------------------------------------------------------------- liveStart: who holds the body, read live
//
// GUARANTEE `liveStart` (UNSAFE_GUARANTEES). The decisions are pure and live in m59-livestart.mjs; this is the
// reading and the acting, in the order that keeps side effects last: the job board first (reads only), then the
// pilot claim (the kick is the one thing here that changes the world before the lock), the board AGAIN if a kick
// happened -- four minutes is long enough for somebody else to start something -- and only then the takeover of a
// dead job, whose first act is to stop the walk its dead owner left running.

/** Job ids THIS process has registered and not yet ended: a same-pid row outside this set is a leftover. */
export const ACTIVE_JOB_IDS = new Set();

const pilotStatusNow = async () => {
  const st = await call('pilot', { action: 'status' }, 30_000).catch(e => ({ error: e?.message ?? String(e) }));
  if (Array.isArray(st?.piloted)) return { pilotStatus: st, fleetRows: null };
  // The fleet row is the second source, asked only when the first could not answer: it is a big read on prod.
  const f = await call('fleet', {}, 60_000).catch(() => null);
  const rows = Array.isArray(f?.fleet) ? f.fleet : Array.isArray(f?.rows) ? f.rows : Array.isArray(f) ? f : null;
  return { pilotStatus: null, fleetRows: rows, error: st?.error ?? 'pilot status had no `piloted` list' };
};

const jobsNow = async () => {
  const r = await call('jobs', { state: 'running,orphaned,paused' }, 30_000)
    .catch(e => ({ error: e?.message ?? String(e) }));
  return Array.isArray(r?.jobs) ? { jobs: r.jobs } : { jobs: null, error: r?.error ?? 'no `jobs` list in the reply' };
};

/**
 * A KEEPER BACK IN THE WORLD FOR THIS AGENT, scanned fresh: `/live` answering `ok` (connected and in game) for the
 * agent, and NOT a spectate keeper -- a spectate keeper drives a person's own connection, which is the very thing
 * a kick exists to end.
 */
async function ownKeeperLive(fleet, agent) {
  let band;
  try {
    const mod = await import('./runtime/keeper-bands.mjs');
    band = mod.lookupKeeperBand(fleet, { registryPath: process.env.M59_KEEPER_BAND_REGISTRY || undefined });
  } catch { return null; }
  if (!band) return null;
  const probes = [];
  for (let port = band.base; port <= band.end; port++)
    probes.push(fetch(`http://127.0.0.1:${port}/live`, { signal: AbortSignal.timeout(1500) })
      .then(r => (r.ok === false ? null : r.json())).then(v => (v?.agent === agent ? { port, ...v } : null))
      .catch(() => null));
  const hits = (await Promise.all(probes)).filter(Boolean);
  return hits.find(v => v.ok === true && v.in_game !== false && !v.spectate) ?? null;
}

/**
 * THE CODE KICK, as substrate/scratch/code-kick.mjs does it (operator 2026-10-28): release the broker's pilot claim,
 * let the reconciler log the keeper back in -- that login is what bumps the person's client off -- and wait until
 * the keeper is connected and in the world. Then the caller reads the pilot state AGAIN; the kick is not trusted.
 */
async function codeKickOne({ agent, fleet, held, budgetMs, pollMs, log }) {
  const r = await call('pilot', { action: 'release', agent }, 30_000).catch(e => ({ error: e?.message ?? String(e) }));
  log(agent, `CODE KICK: releasing the pilot claim (${held.holder ? `remote ${held.holder}` : `client pid ${held.pid ?? '?'}`}, ` +
             `held ${held.heldMs == null ? '?' : formatAge(held.heldMs)}) -> ` +
             `${r?.error ? `error: ${r.error}` : r?.released ? 'released' : JSON.stringify(r).slice(0, 120)}`);
  const until = Date.now() + budgetMs;
  for (let n = 0; ; n++) {
    const { pilotStatus, fleetRows } = await pilotStatusNow();
    const still = pilotHold(agent, { pilotStatus, fleetRows });
    const k = still.held === false ? await ownKeeperLive(fleet, agent) : null;
    if (k) {
      log(agent, `CODE KICK: keeper back in the world (port ${k.port}, pid ${k.pid})`);
      keeperPortsAt = 0;          // the keeper the next scan must find is the one that just logged in
      return { ok: true, port: k.port };
    }
    if (Date.now() >= until)
      return { ok: false, why: `kicked ${agent}, but ${still.held ? 'the pilot claim is still held' : still.held === null
        ? 'the pilot state could not be read' : 'its keeper is not back in the world'} after ${formatAge(budgetMs)}` };
    if (n % 6 === 0) log(agent, `CODE KICK: waiting for the keeper to log in (pilot ${still.held ? 'still held' : 'released'})`);
    await sleep(Math.max(50, Math.min(pollMs, 5000)));
  }
}

/**
 * Returns `{ ok: true, tookOver: [{job, agents, why}], cancelled: Set<agent> }` or `{ ok: false, why, contended }`.
 * Nothing here takes a lock or walks; the only world changes are a kick the script declared and, for a job whose
 * owner is dead, a movement cancel and the retirement of its row.
 */
async function liveStartGate({ name, agents, fleet, codeKick, pollMs, log, warnMode }) {
  const now = () => Date.now();
  const kickBudget = (typeof codeKick === 'object' && codeKick ? Number(codeKick.budgetMs) : 0) || 240_000;

  const boardCheck = async () => {
    const { jobs, error } = await jobsNow();
    // THE BOARD IS BOOKKEEPING, NEVER A PRECONDITION (m59-jobclient.mjs): unreadable is said and run past. The run
    // lock still covers a rival in this checkout.
    if (!jobs) {
      log(`liveStart: the job board could not be read (${error}) -- carrying on without that check`);
      return { live: [], dead: [], paused: [] };
    }
    return judgeJobs(jobs, agents, { ownJobIds: ACTIVE_JOB_IDS, now: now() });
  };
  const refuseLive = verdict => {
    if (!verdict.live.length) return null;
    const why = verdict.live.map(x => jobRefusal(x, now())).join('\n');
    return { ok: false, why: `${name}: refusing -- ${why}`, contended: verdict.live.flatMap(x => x.agents),
             jobs: verdict.live.map(x => ({ id: x.job.id, name: x.job.name, owner_pid: x.job.owner_pid ?? null })) };
  };

  // 0. AN OPERATOR OVERRIDE (m59-overrides.mjs, `m59-jobs cancel --agents`): the operator has said "nothing drives this body
  // for N minutes" -- most often because the chain it was on is known to fail. Read before anything else, from this checkout's
  // substrate, and refused by name. Unreadable REFUSES: a guarantee that cannot be evaluated must not proceed (git-process §4).
  {
    let held;
    try { held = overridden(readOverrides(overridesPath(join(REPO_ROOT, 'substrate'), fleet)), agents, now()); }
    catch (e) { return { ok: false, why: `${name}: refusing -- the override file could not be read (${e.message})`, contended: agents }; }
    if (held.length)
      return { ok: false, why: `${name}: refusing -- ${held.map(o => overrideRefusal(o, now())).join('\n')}`,
               contended: held.map(o => o.agent), overridden: held };
  }

  let verdict = await boardCheck();
  let refused = refuseLive(verdict);
  if (refused) return refused;

  // a. A PERSON AT THE CONTROLS.
  let pilot = await pilotStatusNow();
  const holds = () => agents.map(a => ({ agent: a, ...pilotHold(a, pilot) }));
  let read = holds();
  const unknown = read.filter(h => h.held === null);
  if (unknown.length) {
    const line = `liveStart: could not tell whether a person is piloting ${unknown.map(h => h.agent).join(', ')} ` +
                 `(${pilot.error ?? 'no answer'})`;
    if (warnMode === 'error')
      return { ok: false, why: `${name}: refusing -- ${line}`, contended: unknown.map(h => h.agent) };
    log(`${line} -- carrying on, as an advisory (warnings: 'error' refuses)`);
  }
  const piloted = read.filter(h => h.held === true);
  if (piloted.length) {
    if (!codeKick)
      return { ok: false, why: `${name}: refusing -- ${piloted.map(h => pilotRefusal(h.agent, h)).join('\n')}`,
               contended: piloted.map(h => h.agent),
               piloted: piloted.map(h => ({ agent: h.agent, pid: h.pid, held_ms: h.heldMs })) };
    for (const h of piloted) {
      const k = await codeKickOne({ agent: h.agent, fleet, held: h, budgetMs: kickBudget, pollMs, log });
      if (!k.ok) return { ok: false, why: `${name}: refusing -- ${k.why}. Nothing has walked.`, contended: [h.agent] };
    }
    // AND READ IT AGAIN, AFTER THE KICK AND BEFORE STEP 0. A kick that "worked" is a claim, not an observation.
    pilot = await pilotStatusNow();
    read = holds();
    const still = read.filter(h => h.held === true);
    if (still.length)
      return { ok: false, why: `${name}: refusing -- still piloted after the kick: ` +
               still.map(h => pilotRefusal(h.agent, h)).join('\n'), contended: still.map(h => h.agent) };
    verdict = await boardCheck();
    refused = refuseLive(verdict);
    if (refused) return refused;
  }

  // b, the other half: A JOB WHOSE OWNER IS GONE IS TAKEN OVER AT ONCE -- no refusal, no retry delay (prism-guard
  // kills a REPL with taskkill /T /F and re-runs within a second) -- and its walk is stopped FIRST, because a dead
  // runner's journey lives in the keeper and keeps going (the Piggy run, 2026-11-01).
  const cancelled = new Set();
  for (const d of verdict.dead) {
    for (const a of d.agents) {
      if (cancelled.has(a)) continue;
      const c = await call('cancel_movement', { agent: a }, 30_000).catch(e => ({ error: e?.message ?? String(e) }));
      cancelled.add(a);
      log(a, `liveStart: taking over job ${d.job.id} "${d.job.name}" (${d.why}) -- its movement cancelled first` +
             (c?.error ? ` (cancel answered: ${c.error})` : ''));
    }
    // RETIRED, so the board stops reporting these bodies held by a run nobody is driving -- but only when every
    // body it names is one this run took: a row that still names somebody else's character stays, and reads
    // orphaned, which is the true answer for those. `job_end` and not `job_cancel`, because cancel KILLS the row's
    // pids when they answer -- and a pid this check has just judged dead may already belong to another process.
    const others = (d.job.agents ?? []).map(String).filter(a => !agents.map(String).includes(a));
    if (others.length) log(`liveStart: job ${d.job.id} also names ${others.join(', ')} -- left on the board for them`);
    else await call('job_end', { id: d.job.id, ok: false, state: 'cancelled',
      result: `taken over by ${name}: ${d.why}`.slice(0, 300) }, 30_000).catch(() => {});
  }
  for (const p of verdict.paused)
    log(`liveStart: note -- paused job ${p.job.id} "${p.job.name}" also names ${p.agents.join(', ')}; an alert ` +
        `release would resume it into this run. Cancel it (node tools/m59-jobs.mjs cancel ${p.job.id}) if this ` +
        'run replaces it.');
  return { ok: true, tookOver: verdict.dead, cancelled };
}

/** `partialStart` -> the fewest bodies a run may start with, or null when the script did not declare one. */
export function partialStartMin(partialStart) {
  if (partialStart == null || partialStart === false) return null;
  if (partialStart === true) return 1;
  const n = Number(typeof partialStart === 'object' ? partialStart.min ?? 1 : partialStart);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}
/**
 * WHICH BODIES A REFUSED GATE NAMES, each with its own line of the refusal (the line that names it, else the whole
 * refusal). Only bodies that are in `agents`; a refusal that names nobody (an unreadable override file) leaves nothing
 * out, so it still refuses the run.
 */
export function leaveOut(gate, agents) {
  const names = new Set(agents.map(String));
  const lines = String(gate?.why ?? '').split(/\n/).map(l => l.replace(/^.*?refusing -- /, '').trim()).filter(Boolean);
  const words = l => new Set(l.split(/[^\w]+/));
  return [...new Set((gate?.contended ?? []).map(String))].filter(a => names.has(a)).map(a => ({
    agent: a, why: lines.find(l => words(l).has(a)) ?? lines.join(' ') }));
}

// ---------------------------------------------------------------- the compiler
//
// `steps` may be an array, or a function of the agent so each courier can compute its own
// (a withdrawal sized to what it already carries, say).
export async function fleetScript({
  name, agents, steps, fleet = fleetName(), minHealth = 1, fragileBelow = 25, pollMs = 8000,
  telemetry = {},
  mode = 'errand',
  // WHICH CHARACTERS THIS SCRIPT WILL CONTROL, declared at the top of the script rather
  // than inferred from what it turns out to touch. This is the unit the lock is taken over
  // and the unit the guard enforces; see m59-control-guard.mjs for the argument. Omit it
  // and the set is derived from `agents`, which is what every script on disk did before
  // this existed — derived sets are WARNED about rather than refused, so nothing breaks on
  // the day this lands. `controls: '*'` is the deliberate whole-fleet script.
  controls = null,
  // DELIBERATELY GOING INTO A ROOM WE KNOW KEEPS CHARACTERS — a rescue, and nothing else.
  // It has to be written at the call site because "I know about the trap" and "I forgot"
  // otherwise produce exactly the same script. See KNOWN_TRAPS.
  allowTraps = false,
  // THE GENERAL FORM OF allowTraps. `{ reason, waives: ['trapCheck', ...] }` — see
  // UNSAFE_GUARANTEES. allowTraps stays because scripts already pass it, and the two
  // agree: either one waives the trap check, neither turns anything else off.
  unsafe = null,
  // THE FLOOR UNDER A WALK'S PATIENCE, and the only reason it is a parameter: with it
  // hard-coded at three minutes, the FAILING walk took nine minutes to reach its verdict,
  // so no offline test ever covered the path where a walk gives up. That is exactly the
  // path that stranded Zoot in Barloque with his cargo. Untestable code is where bugs live.
  budgetFloorMs = 180_000, budgetCapMs = 900_000,
  // How long one walk may wait, in all, on the keeper's survival pauses (SURVIVAL_PAUSE_MS).
  survivalPauseMs = SURVIVAL_PAUSE_MS,
  // How long to keep re-reading the pack for goods that are on their way in.
  packSettleMs = 15_000,
  // The same patience for an ABILITY, which arrives on a different clock and in a different
  // place: the skill and spell lists lag the counter, so asking once races the purchase.
  // Separate from packSettleMs because they are answers to different questions and a caller
  // tuning one must not silently retune the other.
  learnSettleMs = 15_000,
  // How long to wait for a keeper to walk a corpse out of the Underworld before giving up.
  reviveMs = 300_000,
  // How long a character may rest before a journey. Long enough to climb a full bar
  // at the resting rate (0.29 hp/s at 80 vigor is ~3 minutes for 50 points), bounded
  // so an errand cannot wait for ever on somebody who cannot heal where it stands.
  healMs = 300_000,
  force = process.argv.includes('--force'), parallel = true,
  // HOW LOUD AN ADVISORY IS. 'warn' (the default) prints and carries on; 'error' turns
  // every advisory in this file into a refusal. Overridden by M59_FLEETSCRIPT_WARNINGS, so an
  // operator can tighten a script they did not write without editing it.
  warnings = null,
  // GUARANTEE 9. `{ pinned, verified, touches, refuseOnDrift }` — the generation this task
  // was last seen green against. See checkProvenance above for why it exists.
  provenance = null,
  // THE JOB BOARD (m59-jobboard.mjs). `job: { line, restart?, finishOnAlert? }` puts this run on the broker's board so
  // an alert can pause it and replay `line` through the REPL afterwards; the REPL passes it for every script it runs
  // (setJobContext), so nothing here needs a caller to remember. Absent (tests, direct imports): no registration.
  // `finishOnAlert` is the script's own declaration that an alert must let it finish (the island ride).
  job = null, finishOnAlert = false,
  // THE CODE KICK, DECLARED (guarantee `liveStart`). A body a person is piloting is refused unless the script says
  // its first act is to take it: `true`, or `{ budgetMs }` for how long to wait for the keeper to log back in
  // (default 240 s). The kick releases the pilot claim, waits for the keeper to be in the world, and the pilot
  // state is then read AGAIN before step 0. Never implied by `unsafe`: kicking a person off is an act, not a waiver.
  codeKick = false,
  // A PARTIAL START, DECLARED (guarantee `liveStart`). A body another LIVE job holds, a person pilots, or an operator
  // override names is normally a refusal of the WHOLE run. `partialStart: { min: N }` (or `true`, min 1) leaves those
  // bodies out instead -- each named on the log with the reason, and in the result as `start_dropped` -- and runs the
  // rest when at least `min` remain. The caller's `agents` array is narrowed IN PLACE, so a script that reads its own
  // group from its params (group-walk) sees only the bodies that started. The 2026-12-05 03:10Z Ukgoth group: t2 was
  // held by a seven-minute-old come-home job and the other four bodies never left.
  partialStart = null,
  // Widen which devnotes this errand is shown. The rooms it walks to are matched
  // automatically, so most tasks need nothing here; `{ tags, touches }` adds topics and
  // files on top of that.
  devnotes = null,
  onLog = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a),
} = {}) {
  if (!Array.isArray(agents) || !agents.length) throw new Error('fleetScript needs agents');
  if (!steps) throw new Error('fleetScript needs steps');
  if (mode === 'combat') return fleetCombat({ agents, fleet,
    order: async agent => oneCombatOrder(typeof steps === 'function' ? await steps(agent, {}) : steps) });
  if (mode !== 'errand') throw new Error(`unknown FleetScript mode: ${mode}`);


  // BEFORE THE LOCK AND BEFORE ANYTHING WALKS, because the whole value of the answer is
  // having it while the fleet is still untouched. Reported on every path — including
  // `unpinned`, quietly — so that "nobody pinned this" and "this is current" never read
  // the same, which is the distinction the outfit errand did not have.
  // DEVNOTES, AT THE SAME MOMENT AND FOR THE SAME REASON AS PROVENANCE.
  //
  // Provenance asks "is this script still true of the code it was written against". A devnote
  // answers the other question — "what did the last person find out about this ROOM, this tool
  // or this topic" — and it is delivered here, before the lock and before anything walks,
  // because that is the only moment at which reading it is free.
  //
  // This repository's own verdict on documentation, from CLAUDE.md: the traps "are all
  // documented, in this file, and they were still walked into — a rule you have to remember is
  // a rule you forget at 02:00 with a character dying". Turning a rule into a REFUSAL is the
  // fix wherever a refusal is possible, and that is what the guarantees above are. Where it is
  // not — "this room does not behave the way the tool says it does" — the next best thing is a
  // note that arrives unbidden.
  //
  // The rooms are read off the errand's own steps, so it costs the author nothing: a script
  // that walks to 27 is shown the notes about 27 without declaring anything.
  try {
    const sample = typeof steps === 'function' ? await steps(agents[0], {}) : steps;
    const walkRooms = (Array.isArray(sample) ? sample : [])
      .filter(x => x && (x.do === 'walk' || x.do === 'graze'))
      .map(x => Number(x.to ?? x.room)).filter(Number.isFinite);
    const hits = matchDevnotes(readDevnotes(), {
      rooms: walkRooms,
      tags: devnotes?.tags ?? [],
      touches: [...(devnotes?.touches ?? []), ...(provenance?.touches ?? [])],
    });
    for (const n of hits.slice(0, 6)) onLog('\n' + formatDevnote(n));
    if (hits.length > 6) onLog(`  ...and ${hits.length - 6} more devnote(s) — node tools/m59-devnote.mjs list`);
  } catch { /* a note that cannot be read must never stop an errand */ }

  const prov = checkProvenance(provenance);
  if (prov.status === 'review') {
    onLog(`PROVENANCE: REVIEW — ${prov.why}`);
    for (const f of prov.changed.slice(0, 12)) onLog(`  moved: ${f}`);
    if (prov.changed.length > 12) onLog(`  ...and ${prov.changed.length - 12} more`);
    onLog(`  diff it with: git diff ${prov.pinned}..HEAD -- ${(provenance.touches ?? []).join(' ')}`);
    // A REFUSAL IS THE AUTHOR'S CALL, not this file's. Some errands are cheap to retry and
    // some spend money in a shop; only the author knows which, so the default runs and says
    // so loudly rather than blocking an operation on a diff that may change nothing.
    if (provenance?.refuseOnDrift && !force)
      throw new Error(`${name}: refusing — ${prov.why}. Re-verify and move \`provenance.pinned\`, ` +
                      'or pass --force if you have read the diff and it does not touch this task.');
  } else if (prov.status === 'green') {
    onLog(`provenance: green — ${prov.why}`);
  } else {
    onLog(`provenance: ${prov.status} — ${prov.why}`);
  }

  // Parsed BEFORE anything is claimed or walked: a malformed waiver must fail while the
  // fleet is still untouched, and the banner has to be on screen before the first step.
  const waiver = parseUnsafe(unsafe, { scriptName: name });
  const waived = waiver.waived;

  // GUARANTEE 16: CAN THESE BODIES ACTUALLY GET TO THESE ROOMS?
  //
  // Read the argument in m59-routecheck.mjs. In one line: `reachable` asks whether anything
  // in the world arrives at a room; this asks whether THIS character has a route from where
  // it is standing, and on 2026-09-17 those two disagreed for forty minutes while three
  // characters reported the right room and farmed the wrong one.
  //
  // Placed AFTER the waiver is parsed (so `waives: ['routeCheck']` is known) and BEFORE the
  // lock, the claim and the first heal — every one of which is wasted on an errand that could
  // never have arrived.
  const warn = warningMode({ script: warnings });
  if (warn.rejected) onLog(`warnings: ${warn.rejected} — keeping 'warn'`);
  if (!waived.has('routeCheck')) {
    try {
      const sample = typeof steps === 'function' ? await steps(agents[0], {}) : steps;
      const rooms = roomsNamedBy(Array.isArray(sample) ? sample : []);
      if (rooms.length) {
        // WHERE EVERYBODY IS, READ ONCE. `observe` is a status call per character; the rooms
        // are few and the agents are few, and this happens once per run rather than per step.
        const where = {};
        for (const a of agents) where[a] = (await observe(a).catch(() => ({})))?.room ?? null;
        const { loadMap, movementMapFile, findPath } = await import('./m59-map.mjs');
        const map = loadMap(movementMapFile());
        // PLAN ON THE MAP THE MOVER ENFORCES — the routing doc's first rule. `findPath` is
        // the same room-graph search the router uses, so a green here means the router agrees.
        // `findPath` ANSWERS `{ found, hops, reason }` AND IS ALWAYS TRUTHY. The first
        // version of this line read `p && p.length > 0`, which is true for every pair in the
        // game — including `38 -> 999`, where 999 is not a room. That is a check that cannot
        // fail, the same shape as `Boolean({ok:false})` passing a read-it-back guarantee.
        // Read `found`, and pass `reason` through: the router's own sentence already names
        // whether the obstacle is a hazard or the graph itself.
        // GUARANTEE `livePortals`: plan with the SAME live registry the keeper's travel plans with, so a walk
        // to Ko'catan from Tos is green while the rift is held and a warning the moment its entry goes stale.
        const { livePortals: liveRifts, planWithPortals } = await import('./m59-portals.mjs');
        const rifts = waived.has('livePortals') ? [] : liveRifts();
        const result = routePreflight({ agents, rooms, where,
          route: (from, to) => {
            const plain = (a, b) => findPath(map, a, b);
            const direct = plain(from, to);
            const p = (rifts.length && planWithPortals({ from, to, portals: rifts, start: b => plain(from, b), onFoot: plain, direct })) || direct;
            if (p?.found !== true) return { ok: false, why: p?.reason };
            if (p.via_portals) onLog(`  route ${from} -> ${to} takes live portal(s) ${p.via_portals.join(', ')} (${p.hops.length} hops; on foot: ${p.walk_cost ?? 'no route'})`);
            // A ROUTE THAT EXISTS AND CROSSES A KNOWN TRAP IS THE WORST ANSWER THIS CHECK CAN
            // GIVE, BECAUSE IT IS GREEN.
            //
            // `trapCheck` reads the rooms a plan NAMES. A journey's trap is usually not one of
            // them — it is a room the router picks on the way, which nothing in the plan
            // mentions and nobody chose. `findPath` has known the hops all along and this check
            // was throwing them away.
            //
            // Measured 2026-09-19, and it is the reason this exists. The disciple quest for the
            // school of Faren aims at room 45, the Badlands, where its priestess stands. 45's
            // only inbound edge is from room 49, Kardde's Canyon — which is ALREADY in
            // `KNOWN_TRAPS` above, with the measurement: its south anchor sits at floor 6016 on
            // a rim while the reachable ground below is 3840, against a 384 climb cap, so from
            // the room body you cannot reach it. 49's other edge, north to 593, is measured at
            // 1 success in 1,183 attempts. Five characters were sent, the route preflight
            // answered `routes: green — every one of 10 character/room pair(s) has a route`,
            // and all five ended up standing in the canyon re-issuing a walk that cannot
            // complete, with the way home almost as bad. The router was right that a route
            // exists; every step of it was correct; the destination is not reachable.
            //
            // CORRECTED 2026-10-18: 49 is no longer in KNOWN_TRAPS (see the note where it was).
            // The destination WAS reachable; the walk was what failed. The check stays, for the
            // traps that are real.
            //
            // Waived by the same waiver that waives `trapCheck`, because a rescue walks in on
            // purpose and this must not be the thing that stops it.
            if (!allowTraps && !waived.has('trapCheck')) {
              const crossed = [...new Set((p.hops ?? []).flatMap(h => [h.from, h.to]))]
                .map(Number).filter(n => n !== Number(to) && KNOWN_TRAPS[n]);
              if (crossed.length)
                return { ok: false, why:
                  `the only route from ${from} to ${to} crosses room ${crossed.join(', ')}, ` +
                  `which is a KNOWN TRAP: ${KNOWN_TRAPS[crossed[0]]} A route the router can ` +
                  `PLAN through it is not a route the mover can WALK, and a character left ` +
                  `there is hard to get back` };
            }
            return { ok: true };
          } });
        // A TRAP ON THE PATH REFUSES WHATEVER THE WARNING MODE SAYS, AND THE OTHER PROBLEMS
        // STILL OBEY IT.
        //
        // "No route" is usually a fact about the bake — a missing jump, a missing trigger —
        // and a warning is the right default for it, because the room is very often walkable
        // and the model is what is behind. A KNOWN_TRAPS crossing is the opposite kind of
        // claim: every entry in that list is there because somebody was measured getting
        // stranded, and the cost of being wrong is a character that has to be rescued rather
        // than a walk that fails. So it is refused by default, and `waives: ['trapCheck']`
        // is how a rescue says it is going in anyway.
        const trapped = result.problems.filter(p => /KNOWN TRAP/.test(String(p.why ?? '')));
        for (const line of formatRoutePreflight(result, { mode: warn.mode, scriptName: name }))
          onLog(line);
        if (trapped.length && !force)
          throw new Error(`${name}: refusing — ${trapped.length} character/room pair(s) can ` +
            `only be routed THROUGH A KNOWN TRAP. ${trapped[0].agent}: ${trapped[0].from} -> ` +
            `${trapped[0].to} — ${trapped[0].why} Name the missing affordance that would make ` +
            `the crossing walkable, or say \`unsafe: { waives: ['trapCheck'] }\`; --force ` +
            `overrides.`);
        if (result.problems.length && warn.mode === 'error' && !force)
          throw new Error(`${name}: refusing — ${result.problems.length} character/room pair(s) ` +
            'have no route the mover can plan. Re-bake, add the missing affordance, or say ' +
            "`unsafe: { waives: ['routeCheck'] }`; --force overrides.");
      }
    } catch (e) {
      // A CHECK THAT CANNOT RUN MUST NOT GROUND THE FLEET — unless it was the check itself
      // refusing, which is re-thrown. A missing bake is an advisory; `warnings: 'error'`
      // buys a refusal on a KNOWN-bad route, never on an unreadable map.
      if (/refusing —/.test(String(e?.message))) throw e;
      onLog(`routes: could not be checked (${e?.message ?? e}) — carrying on without that check`);
    }
  }
  if (waived.size) {
    onLog('─'.repeat(72));
    onLog(`UNSAFE — ${name} is running with ${waived.size} guarantee(s) OFF:`);
    for (const g of waived) onLog(`    ${g}: ${guaranteeText(g)}`);
    onLog(`  reason: ${waiver.reason}`);
    if (waiver.owner) onLog(`  owner: ${waiver.owner}`);
    onLog(`  still on: ${Object.keys(UNSAFE_GUARANTEES)
      .filter(g => !waived.has(g)).join(', ') || 'nothing'}`);
    onLog('─'.repeat(72));
  }
  // GUARANTEE 11. THE BROKER YOU ARE TALKING TO MUST BE HOLDING THE FLEET YOU NAMED.
  //
  // These arrive from two unrelated places: the fleet name from `--fleet`/`M59_FLEET`/the
  // fleet-default file, and the broker from `M59_CONTROL_URL`, which DEFAULTS TO 8901. So
  // `M59_FLEET=shadow node ...` names shadow, takes shadow's run lock, reports "fleet
  // shadow" in every log line, and sends every call to whatever is on 8901 — which on this
  // machine is production.
  //
  // Measured 2026-09-09, doing exactly that: a `graduate` run for a shadow character was
  // sent to the prod broker. It was harmless only because the agent name did not exist
  // there, so every call refused; had the two fleets shared an agent name — `t1`, or any
  // name a lab roster copies — it would have driven the wrong twenty-one characters and
  // said `fleet shadow` the whole way.
  //
  // This is m59-which.mjs's doctrine, which every /m59 command already runs and which
  // scripts had no equivalent of: a broker is ours only when its /health STATE PATH IS our
  // roster file, never when a label or a reachable port merely matches.
  if (!waived.has('brokerHoldsFleet')) {
    const want = stateFileFor(fleet);
    let held = null, why = null;
    try {
      const r = await fetch(new URL('/health', RPC()), { signal: AbortSignal.timeout(8000) });
      held = (await r.json())?.state ?? null;
    } catch (e) { why = String(e?.message ?? e); }
    // A BROKER THAT WILL NOT ANSWER IS A QUESTION, NOT A FLEET. Same third answer
    // m59-which.mjs had to grow: silence is INDETERMINATE and refuses, because the busiest
    // broker is the one slowest to reply and it is always the one that matters.
    if (held === null)
      throw new Error(`${name}: cannot tell whether the broker at ${RPC()} is holding fleet ` +
        `"${fleet}" (${why ?? 'no state path in /health'}). Refusing rather than guessing. ` +
        `Point it at the right one with M59_CONTROL_URL=http://127.0.0.1:<port>/`);
    if (resolve(held) !== resolve(want))
      throw new Error(`${name}: WRONG BROKER. You named fleet "${fleet}" (${want}) but ` +
        `${RPC()} is holding ${held}. A fleet is its ROSTER FILE and never its name. ` +
        `Set M59_CONTROL_URL=http://127.0.0.1:<port>/ for the broker that holds it.`);
  }

  // GUARANTEE 10. A MENAGERIE HOST IS NOT A FLEET CHARACTER.
  //
  // Hosts ride along on this fleet's broker and are refused by every MCP tool (see
  // docs/m59-menagerie.md), so a script naming one would fail anyway — but it would fail on
  // the call, which is after the run lock is taken and after every other character has
  // started walking. The whole argument for this file is that the refusals happen BEFORE
  // anything moves, so this is checked with the rest of them.
  if (!waived.has('menagerieCheck')) {
    const named = hostsAmong(agents, fleet);
    if (named.length)
      throw new Error(`${name}: ${named.length} of these agents are MENAGERIE HOSTS, not fleet ` +
        `characters: ${named.join(', ')}.
They are driven by tools/m59-menagerie.mjs and ` +
        `their behaviour is a script on disk, not an errand. Drop them from \`agents\`, or — if ` +
        `this script really is meant to drive one — say so with ` +
        `\`unsafe: { reason: '...', waives: ['menagerieCheck'] }\`.`);
  }

  // A waived floor is zero, not "skip the check": every downstream reader keeps working,
  // and a run that waives minHealth still reports the health it set out on.
  if (waived.has('minHealth')) minHealth = 0;
  // 25 catches the two 20-max-health host characters on this roster and nothing else: the
  // fleet proper runs 40-62. It is a floor rather than a ban — an errand that stays inside a
  // town can lower it, and a rescue that means to risk the body waives it and says why.
  if (waived.has('fragileBody')) fragileBelow = 0;
  if (waived.has('trapCheck')) allowTraps = true;
  const allowUnreachable = waived.has('reachable');
  // A REASON IS MANDATORY ON A WAIVER and the refusal quotes it back, so "I know about this"
  // and "I forgot" look different in the log rather than only on the page.
  const unreachableReason = allowUnreachable ? (waiver.reason ?? null) : null;
  if (waived.has('journeyBudget')) { budgetFloorMs = 0; budgetCapMs = Math.max(budgetCapMs, 0); }

  // GUARANTEE `liveStart`, a and b: WHO IS HOLDING THESE BODIES RIGHT NOW, read live, before the lock.
  //
  // 2026-11-01 06:15-06:30Z: the operator was piloting Piggy, the session ran a script on him anyway, then the operator
  // ran the same script on Waldorf from MANAGE -- two controllers, neither able to see or cancel the other. The run
  // lock could not have caught either: it is per CHECKOUT, a person's client takes no lock at all, and the TUI's runs
  // and a session's runs meet only on the broker. So the broker is asked -- its pilot claims and its job board --
  // and a dead owner's row is taken over with its walk cancelled first. See m59-livestart.mjs for the rules.
  let liveTakeover = { tookOver: [], cancelled: new Set() };
  const startDropped = [];
  if (!waived.has('liveStart')) {
    let gate = await liveStartGate({ name, agents, fleet, codeKick, pollMs, log: onLog, warnMode: warn.mode });
    const minStart = partialStartMin(partialStart);
    while (!gate.ok && minStart != null) {
      const out = leaveOut(gate, agents);
      if (!out.length || agents.length - out.length < minStart) break;
      for (const d of out) { startDropped.push(d); onLog(d.agent, `liveStart: left out of this run (partialStart) -- ${d.why}`); }
      const keep = agents.filter(a => !out.some(d => d.agent === String(a)));
      agents.splice(0, agents.length, ...keep);
      onLog(`liveStart: going on with ${agents.length} of ${agents.length + out.length}: ${agents.join(', ')}`);
      gate = await liveStartGate({ name, agents, fleet, codeKick, pollMs, log: onLog, warnMode: warn.mode });
    }
    if (!gate.ok) {
      for (const line of String(gate.why).split(/\n/)) onLog(`REFUSING -- ${line}`);
      return { ok: false, refused: true, why: gate.why, contended: gate.contended ?? [],
               ...(gate.piloted ? { piloted: gate.piloted } : {}), ...(gate.jobs ? { jobs: gate.jobs } : {}),
               results: {} };
    }
    liveTakeover = gate;
  }

  // RULE 1 — waivable, and the one most likely to be regretted: two drivers on one BODY is
  // how twenty-one keepers ended up fighting over the same characters. It is waivable
  // because a test harness driving a shadow fleet legitimately needs it.
  //
  // THE SCOPE IS THE CHARACTERS THE SCRIPT DECLARED, NOT THE FLEET. This used to take one
  // lock over the whole roster, which contradicted the sentence directly above it — what
  // contends is two drivers on the same character, not two characters. Operator, 2026-09-10:
  // "FleetScript should not enforce a fleet-wide lock unless it's actually a script that
  // uses the whole fleet, scripts should only lock characters it's using." Measured the same
  // day: minor heal had to be bought for Pepe and then Statler one after the other, disjoint
  // characters and the same teacher, because the fleet was the unit of exclusion.
  //
  // The whole-fleet case is not lost, it falls out: a script that declares all twenty-three
  // locks all twenty-three, and `takeAgentLocks` still contends with the fleet-wide lock the
  // direct callers of `takeRunLock` (solo-run, couriers, almoner, reagents, city-matrix,
  // node-run) continue to take.
  const control = declaredControl({ controls }, agents);
  const known = knownCharacters(fleet);
  const claim = waived.has('runLock')
    ? { ok: true, holder: null, tookOverFrom: [], release() {} }
    : takeAgentLocks(fleet, control.names, { label: `${name} [${control.names.join(',')}]`, force });
  if (!claim.ok) {
    const h = claim.holder ?? {};
    // NAME THE CHARACTER, NOT THE FLEET. "the fleet is busy" cannot tell an operator which
    // errand to wait for; "t3 is already being driven" can.
    onLog(`REFUSING — ${claim.why ?? `fleet "${fleet}" is already being driven`}.`);
    onLog(`  contended: ${claim.agent ?? '(whole fleet)'} of ${control.names.join(', ')}`);
    onLog(`  pid ${h.pid ?? '?'} | ${h.label ?? '?'} | ` +
          `${h.at ? Math.round((Date.now() - h.at) / 1000) + 's ago' : '?'}`);
    onLog(`  argv ${h.argv ?? '?'}`);
    onLog('Wait for it, stop that pid, or pass --force if you know it is dead.');
    return { ok: false, refused: true, holder: h, agent: claim.agent };
  }
  for (const stale of claim.tookOverFrom ?? []) {
    onLog(`note: took over a stale lock on ${stale.agent} — ${stale.why}`);
    // AND THE WALK ITS DEAD OWNER LEFT RUNNING. A runner's journey lives in the KEEPER, so a lock taken over from a
    // dead process is a body still walking somebody else's route (the Piggy run, 2026-11-01, "took over a stale lock"
    // and said nothing more). A board row already handled is not cancelled twice.
    if (waived.has('liveStart') || liveTakeover.cancelled.has(stale.agent)) continue;
    const c = await call('cancel_movement', { agent: stale.agent }, 30_000).catch(e => ({ error: e?.message ?? String(e) }));
    liveTakeover.cancelled.add(stale.agent);
    onLog(`  ${stale.agent}: cancelled the dead run's movement before anything else` +
          (c?.error ? ` (cancel answered: ${c.error})` : ''));
  }
  onLog(`controls ${control.names.join(', ')}` +
        (control.declared ? (control.wildcard ? ' (declared: whole fleet)' : ' (declared)')
                          : ' (derived from agents — undeclared control is warned, not refused)'));

  // WHO THIS RUN IS, on every move it sends (m59-move-origin.mjs): the script's name and a run
  // id, so a cancel can be told apart from one by an earlier run of the same script.
  const runId = `${Date.now().toString(36)}-${process.pid}`;
  const activity = createRunTelemetry({ call, run: runId, script: name, source: telemetry.source, code: telemetry.code });
  const origin = moveOrigin({ source: 'fleetscript', name, run_id: runId });
  const ctx = { log: (...a) => { if (!stopping || cleanUp.getStore()) onLog(...a); }, pollMs, minHealth, fragileBelow, healMs, budgetFloorMs, budgetCapMs, survivalPauseMs,
                reviveMs, packSettleMs, learnSettleMs, name, runId, origin,
                // THE DECLARATION AND THE NAMES THAT COUNT AS CHARACTERS. Carried on ctx so
                // the check happens at ONE door (runStep) rather than in each verb — the
                // same argument m59-menagerie-guard.mjs makes: a rule enforced per-verb is
                // a rule the next verb forgets.
                control, known, controlWarned: new Set(),
                // GUARANTEE 12 needs both: the fleet to find the keeper that will plan the
                // route, and the waiver so a rescue into 599 is still allowed to go.
                fleet, allowTraps,
                // Per-agent keeper holds, so any step can end a journey the keeper started
                // while the step before it was doing something else. See setHold.
                holds: new Map(),
                // GUARANTEE 15's waiver. An errand deliberately probing for the missing
                // trigger has to be able to aim at the room nothing arrives at.
                allowUnreachable, unreachableReason,
                // WIRED, not merely registered. `waives: ['safeRest']` has to actually reach
                // the step or the entry in UNSAFE_GUARANTEES is decoration — the same failure
                // as a setting that silently does nothing, which is how `purpose` stayed out
                // of a schema for a year with every audit switched off.
                safeRestWaived: waived.has('safeRest') ? (waiver.reason ?? 'waived by the script') : null,
                // GUARANTEE `confineLift`: the lifts this run holds, agent -> the saved orders. Restored in runOne's
                // finally and in the signal handler, which are the two ways a run ends that this process sees.
                lifts: new Map(),
                confineLiftWaived: waived.has('confineLift') ? (waiver.reason ?? 'waived by the script') : null };
  const held = new Set();

  // RULE 2, and the part every script got wrong: freeing on the abnormal exits too. A
  // force-killed run left six characters "driven", which makes the patrol re-send orders
  // every pass for ever — 15 sends across 15 passes before it was found.
  const freeAll = async () => {
    await Promise.all([...held].map(a =>
      call('autopilot', { agent: a, action: 'free', by: `fleetscript:${name}` }, 30_000).catch(() => {})));
    held.clear();
  };
  // Removed again in the finally: these are per-RUN, and a long-lived process that calls
  // fleetScript repeatedly would otherwise accumulate one set per call until node warns
  // about a leak — which is a real handle leak, not just noise.
  // The lifts go back BEFORE the free: a farmer handed back in the errand's survive posture is the failure
  // `confineLift` exists to prevent, and a Ctrl-C is the commonest way a run ends early.
  const restoreAllLifts = () => Promise.race([
    // The push only: a read-back would wait on a strategy that cannot lay its keys back while the body is still held.
    // The save stays, and the next run on the body sets it aside once it sees the keeper has moved on from the lift.
    Promise.all([...ctx.lifts.keys()].map(a => restoreConfinement(ctx, a, { why: 'the run was interrupted' }).catch(() => {}))),
    sleep(LIFT_CALL_MS)]);
  // STOPPED: every body stands, has its orders back and is free again before this process goes, and the last line says
  // what it carries: a run cut short may leave money or goods in the pack that were meant for somewhere else.
  const beats = new Map();
  let jobHandle = null;
  const stopRun = async () => {
    const bodies = [...new Set([...held, ...ctx.holds.keys()])], late = new Map();
    await Promise.all(bodies.map(async a => {
      clearInterval(beats.get(a));
      await ctx.holds.get(a)?.endWalk?.('the run was stopped');
      late.set(a, await goodsDone(a));
    }));
    await Promise.race([restoreAllLifts(), sleep(10_000)]).catch(() => {});
    await Promise.all(bodies.map(async a => {
      const r = await ctx.holds.get(a)?.end?.('the run was stopped');
      await call('autopilot', { agent: a, action: 'free', by: `fleetscript:${name}` }, 10_000).catch(() => {});
      const pack = await call('inventory', { agent: a }, 10_000).catch(() => null);
      const trade = late.get(a) ? `, "${late.get(a)}" was still going on` : r?.trade === 'called-off' ? ', the open trade was called off' : '';
      onLog(`  [${a}] stopped${r?.walk === 'waits' ? ' (the keeper is still bringing them to safety)' : ''}${trade}; ${carriedWords(pack?.items)}`);
    }));
    await Promise.race([jobHandle?.end?.({ ok: false, result: 'stopped' }), sleep(2_000)]).catch(() => {});
    claim.release();
  };
  const dropSignalHandlers = addStopper(stopRun);
  claim.yieldSignals?.();

  const results = {};
  const runOne = async agent => {
    const activityStarted = Date.now();
    let domains = scriptDomains({ name, description: telemetry.description, domains: telemetry.domains ?? [] });
    activity.event(agent, 'run_start', { domains, goals: telemetry.goals, school: telemetry.school });
    const activityBeat = setInterval(() => activity.event(agent, 'run_heartbeat', { domains }), 30000);
    activityBeat.unref?.();
    const state = { agent, results: {} };
    // Reassigned across a death, when the legs go back to the keeper and are taken again.
    // THE HOLD HAS TO BE REACHABLE FROM A STEP, not just from this closure.
    //
    // `holdKeeper` cancels the keeper's in-flight journey at CLAIM time, which is right and is
    // not enough: by the time an errand reaches its final `walk(home)` the keeper has had the
    // whole errand to notice the character is away from `assignedRoom` and start walking it
    // back. Every travel the errand then issues comes back `<agent> is busy: walk to ...`.
    // Measured on prod 2026-09-10 by the session driving Beaker: nine minutes and three
    // attempts on a hop that takes seven and a half seconds, because home EQUALLED
    // assignedRoom -- which is the common case, not the exotic one.
    let hold = { ok: false, cancelJourney: async () => {}, release: async () => {} };
    // The `busy` renewal, cleared in the `finally` below. Declared out here so the finally can
    // reach it however the errand ended.
    let busyBeat = null, busyRenewal = null, cargo = null;
    const setHold = h => { hold = h; ctx.holds.set(agent, h); return h; };
    setHold(hold);
    try {
      // TWO DIFFERENT HOLDS, AND BOTH ARE NEEDED. `busy` is for the FLEET — it is what makes
      // stall detectors and supervisors step over this character. The faculty lease is for the
      // KEEPER — it is the only one of the two that stops the process holding the socket from
      // steering. Sending only the first is what put this runner and twenty-one keepers on the
      // same bodies all afternoon.
      // Name OUR holder: with a DUM standing claim this first announcement can be refused
      // until holdKeeper takes the faculties and announces again. Borrowing DUM's owner
      // here would make its next missing-claim heartbeat cancel this errand's own walk.
      await call('autopilot', { agent, action: 'busy', by: `fleetscript:${name}`, kind: 'fleetscript', label: name,
                                lease_ms: BUSY_LEASE_MS }, 40_000)
        .catch(() => {});
      held.add(agent);
      // AND KEEP SAYING IT. `busy` is LEASED — `busyStatus()` clears it on read the moment it
      // expires — and this call used to be the only one. Five minutes into any longer errand
      // the character went back to reading `{kind: 'bot', takeable: true}`, which is what DUM's
      // `respect-commitment`, `m59-supervise.mjs`'s unstick round and the broker's weapon sweep
      // all consult. Held and advertised as available at the same time.
      //
      // HERE RATHER THAN ON THE KEEPER HEARTBEAT, which is where it went first and which is
      // wrong for the case that has no keeper: `holdKeeper` returns a no-op hold when no keeper
      // process answers — a broker-run session, a keeper that restarted, a waived lease — and
      // the beat that would have carried the renewal never starts. The character still needs
      // the fleet to leave it alone. This interval is the runner's, so it runs on every path.
      busyBeat = setInterval(() => {
        if (ctx.holds.get(agent)?.isLent?.()) return;   // lent to the keeper: the fleet mark stays off
        busyRenewal = call('autopilot', { agent, action: 'busy', by: `fleetscript:${name}`, kind: 'fleetscript', label: name,
                            ...(cargo === null ? {} : { cargo }), lease_ms: BUSY_LEASE_MS }, 20_000).catch(() => {});
      }, KEEPER_BEAT_MS);
      busyBeat.unref?.(); beats.set(agent, busyBeat);
      // Waivable, and the sharpest edge in the file: without the lease a DUM bot re-decides
      // about every thirty seconds and quietly overwrites the order while every call still
      // reports success. Anything waiving this is choosing to race the keeper.
      hold = setHold(waived.has('keeperLease')
        ? { ok: true, cancelJourney: async () => {}, release: async () => {} }
        : await holdKeeper(ctx, agent, fleet));
      // GUARANTEE `liveStart`, c: WHERE THIS BODY IS STANDING, READ LIVE, BEFORE THE PLAN IS BUILT.
      //
      // After the hold, so the keeper's own journey has been cancelled and the answer is not a moving target; before
      // `steps(agent, state)`, so a plan can be built from it. `look` and never `status`/`fleet`: for a character a
      // person has been playing those are where it stood BEFORE they took it -- Piggy's row said 537 while he stood
      // in 2143, and a mainland plan walked him off the island. No fallback to the snapshot: unreadable refuses.
      {
        const here = await liveRoom({ call, agent });
        state.startRoom = here.room;
        state.startRoomName = here.name;
        state.startAt = here.you;
        if (here.room == null && !waived.has('liveStart')) {
          const why = `could not read where ${agent} is standing (look: ${here.error ?? 'no room in the reply'}) -- ` +
                      'refusing to plan from a snapshot. Nothing has walked.';
          ctx.log(agent, `plan refused: ${why}`);
          results[agent] = { ok: false, at: 0, step: 'liveStart', why, never_started: true, state: state.results };
          return;
        }
        ctx.log(agent, `starts in room ${here.room ?? '?'}${here.name ? ` (${here.name})` : ''}, read live`);
      }
      // GUARANTEE `confineLift`: an earlier run's lift that was never put back goes back now, before the plan is
      // built and before any walk decides whether it needs to lift again.
      await restoreOrphanLift(ctx, agent).catch(e => ctx.log(agent, `could not check for an earlier confinement lift: ${e.message}`));
      const plan = typeof steps === 'function' ? await steps(agent, state) : steps;
      domains = scriptDomains({ name, description: telemetry.description, steps: Array.isArray(plan) ? plan : [], domains });
      activity.event(agent, 'run_plan', { domains, room: state.startRoom });
      cargo = planCarries(plan);     // said with every busy beat: only an errand without goods stands aside for a person
      call('autopilot', { agent, action: 'busy', by: `fleetscript:${name}`, kind: 'fleetscript', label: name, cargo,
                          lease_ms: BUSY_LEASE_MS }, 20_000).catch(() => {});

      // VAULT BEFORE SELL, CHECKED BEFORE ANYTHING WALKS.
      //
      // `sell_all` offers the merchant everything it will take, so a vault step AFTER a sell
      // is a vault of whatever the merchant did not want. The order is not a preference, it
      // is the difference between banking a ring of invisibility and selling it — and the
      // mistake is invisible afterwards, because the sale reports success either way.
      //
      // Refused up front rather than at the counter, the same contract the fleet-plan
      // interpreter keeps: a typo in step four must not be discovered by a character standing
      // in the wrong town with its loot already gone.
      // A KNOWN TRAP IS REFUSED FIRST, because every other check here is about an errand
      // going wrong and this one is about a character not coming back. Asked before the
      // first step so the refusal costs nothing, and asked per agent because where a
      // character is standing is part of the question.
      const trap = trapCheck(plan, { standingIn: state.startRoom ?? (await observe(agent)).room, allowTraps });
      if (trap) {
        ctx.log(agent, `plan refused: ${trap}`);
        results[agent] = { ok: false, at: 0, step: 'trap', why: trap, state: state.results };
        return;
      }

      // A SKILL BOUGHT WITH `shop` IS REFUSED BEFORE THE CHARACTER WALKS.
      //
      // Here rather than at the counter because the counter is on the far side of the world:
      // the mistake is cheap to catch and expensive to discover, and discovering it there
      // means a character has crossed a continent, paid, and been left standing at the
      // teacher with the run reporting a failure about luggage. `case 'shop'` keeps its own
      // net for what this cannot see, but by then the walk has happened.
      //
      // The test is the ability table, which is read from the game's own class tree — so a
      // fresh clone without a built compendium simply gets no opinion here and falls through
      // to the runtime net, exactly as it should. Silence is "I do not know", never "fine".
      const shopAbilities = plan.flatMap((s, at) => s.do !== 'shop' ? []
        : abilitiesTargetedBy(s.lines).map(name => ({ at, name, seller: s.seller })));
      if (shopAbilities.length) {
        const first = shopAbilities[0];
        const why = `step ${first.at} buys "${first.name}" from ${first.seller} with \`shop\`, ` +
          'and that is a skill or spell rather than goods. `shop` is judged on what enters ' +
          'the pack; an ability enters nothing (PlayerCanLearn adds it silently, ' +
          'monster.kod:3865), so this would pay and then report "nothing entered the pack", ' +
          'skipping every later step including the walk home. ' +
          `Use learn('${first.seller}', '${first.name}') instead.`;
        ctx.log(agent, `plan refused: ${why}`);
        results[agent] = { ok: false, at: first.at, step: 'shop', why,
                           abilities: shopAbilities.map(a => a.name), state: state.results };
        return;
      }

      const firstSell = waived.has('vaultBeforeSell')
        ? -1 : plan.findIndex(x => x.do === 'sell');
      const lastVault = plan.map(x => x.do).lastIndexOf('vault');
      if (firstSell >= 0 && lastVault > firstSell) {
        const why = `step ${lastVault} vaults AFTER step ${firstSell} sells — ` +
                    'sell_all would have offered the vault items to the merchant first';
        ctx.log(agent, `plan refused: ${why}`);
        results[agent] = { ok: false, at: lastVault, step: 'vault', why, state: state.results };
        return;
      }
      // AND A SELL WITH NO VAULT AT ALL HAS TO SAY SO OUT LOUD.
      //
      // Not every trip can vault — the vaults are in Barloque and Ko'catan only, so a Tos
      // errand physically cannot — and that is a fine thing to do. What is not fine is doing
      // it by omission, because "I decided the keep list is enough" and "I forgot" produce
      // exactly the same plan. `sell(merchant, { noVault: true })` is the acknowledgement:
      // it says the author considered the vault and is relying on VAULT_KEEP instead.
      const unacknowledged = waived.has('vaultBeforeSell') ? -1 : plan.findIndex((x, i) =>
        x.do === 'sell' && !x.noVault && !plan.slice(0, i).some(p => p.do === 'vault'));
      if (unacknowledged >= 0) {
        const why = `step ${unacknowledged} sells with no vault before it — add a vault() step, ` +
                    'or sell(merchant, { noVault: true }) to say the keep list is the plan';
        ctx.log(agent, `plan refused: ${why}`);
        results[agent] = { ok: false, at: unacknowledged, step: 'sell', why, state: state.results };
        return;
      }

      // AND A PLAN THAT BUYS SOMETHING AND THEN SELLS IT IS A ROUND TRIP TO NOWHERE.
      //
      // GUARANTEE 16. Measured 2026-09-11: eighty-five sapphires were bought at Herbutte's
      // counter in Barloque to keep four bless casters supplied, and the sell circuit sold
      // them back — eighteen to the SAME MERCHANT, ninety minutes later, in the same room.
      // From outside it is invisible: the shop step reports success, the sell step reports
      // success, the purse goes UP, and the only evidence is a caster that quietly stops
      // casting an hour later.
      //
      // The test is not "did somebody write the same word twice" — it is whether the sell
      // step's EFFECTIVE keep list covers what the shop step fetched. That list is
      // `VAULT_KEEP` merged with the step's own `keep`, and the hole this found is in the
      // committed floor rather than in any one script: `mushroom` is not in VAULT_KEEP, so
      // every plan that buys mushrooms and sells afterwards sheds them by default. Sapphire
      // IS in it, which is why this refuses on the merged list rather than on VAULT_KEEP
      // alone — the two must be able to disagree.
      //
      // A shop line carries a RegExp rather than a name, so the question is asked the only
      // way it can be: does any name on the keep list satisfy the pattern that was bought.
      if (!waived.has('buyThenSell')) {
        const bought = [];
        let clash = null, opaque = null;
        for (const [i, step] of plan.entries()) {
          if (step.do === 'shop') {
            // A SHOPPING LIST DECIDED AT RUN TIME CANNOT BE READ HERE, AND THE OLD CODE READ IT
            // ANYWAY. `for (const line of step.lines ?? [])` over a function throws
            // `function is not iterable`, which arrived as a bare per-agent ERROR with no step
            // and no plan in it — six characters, six identical lines, nothing naming `shop`.
            // Measured on the shadow fleet 2026-09-18, the first live run of a plan whose
            // purchase is chosen from what an NPC asked for.
            //
            // So: remember that this plan buys something UNKNOWABLE rather than pretending it
            // buys nothing. Nothing is refused on its own — a plan that never sells cannot
            // buy-then-sell — but a sell after it is refused below, because "I cannot see what
            // was bought" must not read the same as "nothing was bought".
            if (typeof step.lines === 'function') { opaque ??= i; continue; }
            for (const line of step.lines ?? [])
              if (line?.match instanceof RegExp) bought.push({ at: i, match: line.match });
            continue;
          }
          if (step.do === 'sell' && opaque !== null && opaque < i) {
            const why = `step ${i} sells after step ${opaque} buys a list this plan decides at ` +
                        `RUN TIME, so nothing here can tell whether the sale hands back what ` +
                        `the purchase crossed the world for. Give that sell an explicit ` +
                        `keep: [...], or waive \`buyThenSell\` if selling it is the point`;
            ctx.log(agent, `plan refused: ${why}`);
            results[agent] = { ok: false, at: i, step: 'sell', why, state: state.results };
            return;
          }
          if (step.do !== 'sell' || !bought.length) continue;
          const keep = [...new Set([...FLEET_KEEP, ...(step.keep ?? [])])];
          const unprotected = bought.find(b => !keep.some(k => b.match.test(String(k))));
          if (unprotected) { clash = { buy: unprotected, sell: i, keep }; break; }
        }
        if (clash) {
          const why = `step ${clash.sell} sells what step ${clash.buy.at} bought: nothing on ` +
                      `that sell's keep list matches ${String(clash.buy.match)}, so the errand ` +
                      'would hand back the goods it crossed the world for. Add the item to ' +
                      "sell(merchant, { keep: [...] }), or waive `buyThenSell` if selling it " +
                      'is the point';
          ctx.log(agent, `plan refused: ${why}`);
          results[agent] = { ok: false, at: clash.sell, step: 'sell', why, state: state.results };
          return;
        }
      }

      // THE PLAN RUNS IN LEGS, AND AN ABANDONED ERRAND STILL COMES HOME.
      //
      // ZOOT, 2026-09-02. The walk to the Barloque vault failed three times, this loop
      // returned on the spot, and a character was left standing in a foreign town holding
      // seven long swords, a wand and the entire point of the trip. An hour later DUM
      // recalled him to Castle Victoria still carrying all of it, and from the outside that
      // read as the bot losing interest. It was not: this loop dropped him. Two separate
      // things were wrong and they need separate fixes.
      //
      // FIRST, A NICETY KILLED THE ERRAND. Vaulting is a bonus — VAULT_KEEP is what actually
      // protects those items, at the counter, and it was doing its job. The vault stop is
      // worth attempting and never worth abandoning a sale for. `optional` marks such a stop.
      // When an optional WALK fails, every step up to the next walk is skipped with it,
      // because those steps were going to happen AT the place we could not reach — running
      // them where we are standing is how a vault deposit gets offered to a blacksmith.
      //
      // SECOND, NOTHING BROUGHT HIM HOME. A failure returned before the last walk. `always`
      // marks a step that still runs while the plan is unwinding — the same shape DUM's own
      // sell circuit uses for its return leg. A trip that ends in the wrong town is worse
      // than one that ends having bought nothing, because the wrong town is where the roads
      // that killed four characters this week begin.
      let failure = null;
      for (let i = 0; i < plan.length; i++) {
        const step = plan[i], at = i;
        // Unwinding: only the steps that promised to run anyway.
        if (failure && !step.always) continue;
        // NOTHING TO SELL AND NOTHING TO VAULT once the pack is on a floor in another room.
        // The buying half of the errand is still worth finishing; the carrying half is not.
        if (state.died && (step.do === 'sell' || step.do === 'vault')) {
          ctx.log(agent, `step ${at} (${step.do}) skipped: the cargo was lost on death`);
          continue;
        }
        const stepT0 = Date.now();
        activity.event(agent, 'step_start', { step: step.do, index: at, to: step.to, why: step.label ?? step.why });
        CURRENT_STEP.set(agent, { script: ctx.name ?? null, at, do: step.do, label: step.label ?? null,
                                  why: step.why ?? null, to: step.to ?? null, t0: stepT0 });
        let r;
        try { r = await runStep(ctx, agent, step, state); }
        catch (e) { r = { ok:false, why:e.message, outcome:'step_exception' }; }
        CURRENT_STEP.delete(agent);
        activity.event(agent, 'step_end', { step: step.do, index: at, to: step.to, ok: !!r.ok, duration_ms: Date.now() - stepT0, why: r.why });
        recordStepTime(ctx, { agent, at, do: step.do, label: step.label ?? null, why: step.why ?? null,
                              to: step.to ?? null, t0: stepT0, ms: Date.now() - stepT0, ok: !!r.ok,
                              dead: !!r.dead, outcome: r.outcome ?? null });
        state.results[`${at}:${step.do}`] = r;
        if (!r.ok) {
          // DEATH IS NOT A SKIPPED LEG, AND IT IS NOT THE END OF THE ERRAND EITHER.
          //
          // t18 died on the road to Barloque four minutes after the leg logic shipped, and
          // because the walk was marked `optional` the loop read a corpse as "could not reach
          // that room", skipped the leg, tried the next two stops and then ran the `always`
          // walk home — four orders to a body in the Underworld. `optional` is a claim about
          // a PLACE and `always` is a claim about finishing a trip; neither says whether the
          // character is alive.
          //
          // But ending the whole errand was also wrong. The pack is lost, not the journey:
          // the bank balance is untouched and the shopping is still worth doing. So the body
          // goes back to its keeper — INCLUDING the movement faculty, or the keeper cannot
          // walk it out of the Underworld — and the errand resumes once it is on its feet.
          if (r.dead) {
            ctx.log(agent, `step ${at} (${step.do}): DIED — handing the body back for recovery, ` +
                           'then finishing the shopping on banked funds');
            state.died = true;
            // Hand movement back first: recovery is the keeper's faculty and it cannot walk a
            // corpse out of the Underworld while we are holding the character's legs.
            await hold.release();
            const back = await recoverFromDeath(ctx, agent, ctx.reviveMs);
            if (back.ok) hold = setHold(await holdKeeper(ctx, agent, fleet));
            if (!back.ok) {
              failure = { at, step: step.do, why: `died and did not recover: ${back.why}`,
                          dead: true };
              break;
            }
            // The purse died with the body, so anything sized against it has to be re-read.
            state.purse = back.purse;

            // A STEP THAT KILLED THE CHARACTER IS NOT A STEP TO REPEAT. Retrying is right for
            // a shop or a bank — the counter did not kill anybody and the errand is still
            // affordable. It is wrong for a WALK, because the thing that killed the body is
            // the road, and the road has not changed while the corpse was being walked out of
            // the Underworld. The second attempt sets out on the same road, more hurt than the
            // first, and dies faster.
            //
            // Measured on prod 2026-09-10 with hk2, twice in one night: died at 11:54:50 on
            // `walk(39)`, revived, retried the identical walk, died again at 12:11:23. Same on
            // the Ice Caves road. Two of the five deaths that night were this line.
            //
            // `deathsPerStep` BOUNDS it rather than forbidding it, and the bound is ONE retry:
            // a single death is a bad road on a bad day and the existing guarantee — a death
            // loses the cargo, not the errand — depends on that retry happening. A SECOND death
            // on the same step is the road itself, and a third attempt is just a third corpse.
            state.deathsPerStep = state.deathsPerStep ?? {};
            const key = `${at}:${step.do}`;
            state.deathsPerStep[key] = (state.deathsPerStep[key] ?? 0) + 1;
            if (step.do === 'walk' && state.deathsPerStep[key] > (ctx.walkDeathsAllowed ?? 1)) {
              failure = { at, step: step.do, dead: true, diedTwice: true,
                          why: `died on the way to room ${step.to} and did not retry: the road ` +
                               `is what killed it, and it has not changed. Send an escort, a ` +
                               `tougher character, or a different route.` };
              ctx.log(agent, `step ${at} (walk): died en route to ${step.to} — NOT retrying the ` +
                             `same road. ${state.deathsPerStep[key]} death(s) on this step.`);
              break;
            }
            i = at - 1;          // retry the step that was interrupted, now alive
            continue;
          }
          if (step.optional) {
            let skipped = 0;
            // A STEP MARKED `anywhere` DOES NOT NEED THE ROOM, so the skip stops there. Without it, a
            // "wait here for the door to open, then try again" after an optional walk was skipped as
            // though it belonged to the room it is waiting to get into — Camilla at the Temple of Qor's
            // shut entrance, 2026-09-28, walked away 42 s after arriving instead of waiting one flip.
            if (step.do === 'walk')
              while (i + 1 < plan.length && plan[i + 1].do !== 'walk' && !plan[i + 1].anywhere) { i++; skipped++; }
            ctx.log(agent, `step ${at} (${step.do}) skipped, carrying on: ${r.why ?? '?'}` +
              (skipped ? ` (and ${skipped} step(s) that needed to be there)` : ''));
            continue;
          }
          ctx.log(agent, `step ${at} (${step.do}) failed: ${r.why ?? '?'}` +
            (plan.some(x => x.always) ? ' — unwinding to the steps that always run' : ''));
          // A MACHINE-READABLE FLAG TRAVELS WITH THE PROSE. `never_started` says the body was
          // never even asked to move -- the step was refused before a packet went out -- and a
          // caller or a ledger must be able to branch on that without parsing a sentence.
          // Filing contention as a movement failure corrupts the #movement evidence, which is
          // keyed on the distinction being right.
          // AND `outcome` FOR THE SAME REASON, which this record used to drop on the floor.
          // Half the steps in this file already name their failure — `body_will_not_move`,
          // `out_of_time`, `no_square`, `gate_timeout` — and every one of those names was
          // reaching the per-step state and then being thrown away at the run boundary, so a
          // caller asking "why did this errand fail" got a sentence and had to regex it.
          failure = { at, step: step.do, why: r.why,
                      ...(r.outcome ? { outcome: r.outcome } : {}),
                      ...(r.never_started ? { never_started: true } : {}),
                      ...(r.refused ? { refused: r.refused } : {}) };
          continue;
        }
        ctx.log(agent, `step ${at} (${step.do}) ok` +
          (r.gained ? ` — ${r.gained.map(g => `${g.match} +${g.got}/${g.asked}`).join(', ')}` : '') +
          (r.earned !== undefined ? ` — earned ${r.earned ?? 'unknown'}sh` +
            `${r.received != null && r.received !== r.earned ? ` (counter paid ${r.received})` : ''}` +
            `, shed ${r.shed ?? 'unknown'} stack(s)${r.earned == null && r.why ? ` — ${r.why}` : ''}` : '') +
          (r.vaulted !== undefined ? ` — vaulted ${r.vaulted}/${r.offered ?? 0}` : ''));
      }
      // SAY WHETHER THE CARGO IS STILL ABOARD. The operator's question after a failed supply
      // run is never "which step" — it is "is my character still carrying the loot", because
      // that decides whether the next thing to do is retry or rescue.
      const sells = plan.map((x, i) => [i, x]).filter(([, x]) => x.do === 'sell');
      const unsold = sells.length > 0 &&
                     sells.every(([i, x]) => state.results[`${i}:${x.do}`] === undefined);
      results[agent] = failure
        ? { ok: false, ...failure, unsold, state: state.results }
        : { ok: true, unsold: false, state: state.results };
    } catch (e) {
      results[agent] = { ok: false, why: e.message };
      ctx.log(agent, 'ERROR', e.message);
    } finally {
      clearInterval(activityBeat);
      activity.event(agent, 'run_end', { domains, ok: results[agent]?.ok === true, why: results[agent]?.why, duration_ms: Date.now() - activityStarted });
      // STOP SAYING BUSY BEFORE ANYTHING ELSE. A renewal that fires after the release would
      // re-mark a character the errand has already let go of, and nothing would ever take it
      // back — the lease would be the only thing that ever cleared it.
      if (busyBeat) { clearInterval(busyBeat); busyBeat = null; }
      // LET THE QUEUE THROUGH FIRST, AND DO IT HERE RATHER THAN IN THE PLAN.
      //
      // A gate released only by an `ungate` step is released only on the paths that reach it,
      // and the paths that do not reach it are exactly the interesting ones: a failed step
      // unwinds to the `always` steps, a thrown error unwinds past them, and a Ctrl-C unwinds
      // past everything. Any of those would leave the gate held by a character that is no
      // longer doing anything, and every other character waits out its full timeout behind a
      // ghost. Same argument as the keeper lease two lines down, and the same fix.
      for (const key of (state.gates ?? [])) {
        gateRelease(key, agent);
        ctx.log(agent, `released the "${key}" gate on the way out`);
      }
      state.gates?.clear();
      // CANCEL BEFORE HANDING BACK. Whatever ended this errand — success, a give-up after
      // three attempts, a thrown error, a Ctrl-C — the keeper may still be walking the route
      // we asked for. Handing the faculties back without cancelling gives it a journey it
      // never chose, across the roads that kill this fleet.
      if (stopping) return;      // stopRun gives the bodies back
      await hold.cancelJourney?.('the fleet errand ended').catch(() => {});
      // A run that failed may have left its walk going. One that went well may have sent them off on purpose.
      if (results[agent]?.ok !== true) {
        const w = await hold.endWalk?.('the script failed');
        if (w?.walk === 'waits') ctx.log(agent, 'the keeper is bringing them to safety first; the walk of this run ends after that');
        else if (w?.walk === 'ended') ctx.log(agent, 'the walk of this run was ended');
      }
      // GUARANTEE `confineLift`: THE ORDERS GO BACK BEFORE THE LEGS DO. Whatever ended the run, a confinement it
      // lifted is restored here, while the faculties are still held, so the keeper never gets the body back in the
      // errand's survive posture. Read back; a restore that did not take stays on disk and is said out loud.
      await restoreConfinement(ctx, agent).catch(e => ctx.log(agent, `could not put the orders back: ${e.message}`));
      // Faculties second: give the character its own legs back before anything else is
      // allowed to notice it is free.
      await hold.release().catch(() => {});
      // AND THE READ-BACK OF THOSE ORDERS, now that the keeper owns movement again and a strategy can lay its keys back.
      await verifyRestored(ctx, agent).catch(e => ctx.log(agent, `could not read the orders back: ${e.message}`));
      // A RENEWAL ALREADY ON THE WIRE LANDS AFTER THE FREE unless we wait for it: clearInterval
      // stops the next beat, not the one in flight, and on a busy broker that one re-marked the
      // character for a whole lease after the errand ended — Pepe's travels were refused
      // "busy: fleetscript (disciple-drill (local))" for five minutes, 2026-09-28.
      await busyRenewal?.catch?.(() => {});
      await call('autopilot', { agent, action: 'free', by: `fleetscript:${name}` }, 30_000).catch(() => {});
      held.delete(agent);
    }
  };

  ctx.log(`${name}: ${agents.length} agent(s), ${parallel ? 'in parallel' : 'one at a time'}` +
          ` — moves ordered as ${originLabel(origin)}`);
  // ON THE BOARD, AFTER THE LOCK: a job is a run that holds characters, and until the claim succeeded this one held
  // nobody. Never a precondition -- registerJob resolves to a no-op handle when the board is unreachable.
  const jobSpec = job ?? getJobContext();
  jobHandle = jobSpec ? await registerJob({
    name, kind: 'fleetscript', agents: control.names, onLog,
    finishOnAlert: finishOnAlert === true || jobSpec.finishOnAlert === true,
    restart: jobSpec.restart ?? (jobSpec.line ? replRestart(jobSpec.line, fleet, runId) : null),
    note: jobSpec.line ?? null,
  }).catch(() => null) : null;
  if (jobHandle?.registered) ctx.log(`job ${jobHandle.id} on the board${jobHandle.job?.finish_on_alert ? ' (finish on alert)' : ''}`);
  // OURS WHILE IT RUNS: another run in this same process must read this row as live (liveStart b), and a row this
  // process registered and no longer runs as a leftover.
  if (jobHandle?.id) ACTIVE_JOB_IDS.add(jobHandle.id);
  let threw = true;
  try {
    await activityScope.run(activity.context, () => withCallOrigin(origin,async()=>{
      if (parallel) await Promise.all(agents.map(runOne));
      else for (const a of agents) await runOne(a);
    }));
    threw = false;
  } finally {
    await freeAll();
    dropSignalHandlers();
    claim.release();
    await activity.flush();
    // A run that unwound with an error is a failed job, not a running one left for the orphan sweep to find.
    if (threw) { await jobHandle?.end?.({ ok: false, result: 'unwound with an error' }); ACTIVE_JOB_IDS.delete(jobHandle?.id); }
  }

  const ok = agents.filter(a => results[a]?.ok).length;
  ctx.log(`${name}: ${ok}/${agents.length} completed` + (startDropped.length ? ` (${startDropped.length} left out at the start: ${startDropped.map(d => d.agent).join(', ')})` : ''));
  await jobHandle?.end?.({ ok: ok > 0, result: `${ok}/${agents.length} completed` });
  ACTIVE_JOB_IDS.delete(jobHandle?.id);
  return { ok: ok > 0, results, ...(startDropped.length ? { start_dropped: startDropped } : {}) };
}
export {estimatePlayer as estimatePlayerCombat} from './m59-player-evidence.mjs';
export {readEvidence as readPlayerEvidence} from './m59-player-evidence-store.mjs';
export {modeledLoadout as modelPlayerLoadout} from './m59-player-intel.mjs';

export {scanTravelDeaths,runMovementDeathReview,summarizeMovementDeathReview} from './m59-movement-death-review.mjs';
