# Group walk: many bodies, one chain of waypoints, one deadline

`tools/fleetscripts/group-walk.mjs` moves up to 20 characters through `muster -> A -> B -> C ...`, in a single
FleetScript run. Each body gets its own stand square at every waypoint. Narrow ground is walked single file, and
the whole trip is timed **backwards** from a deadline. Any waypoint can carry a barrier, an action and a
straggler rule. `tools/fleetscripts/ukgoth-group-node.mjs` is the first trip built on it: muster outside Castle
Victoria, cross Ukgoth, and meld the hour-0 node as a group.

The pure planner is `tools/m59-groupwalk.mjs`, tested offline by `tools/m59-groupwalk-test.mjs` (22 checks).

## Why a group needs its own planner

FleetScript runs each agent's steps in parallel inside one process. The only shared primitive is `gate`, a FIFO
mutex that lets one body through at a time; it is not a barrier. The 2026-12-04 06:05Z Ukgoth batch sent four
bodies and got one meld. Three failures each map to one rule here:

| failure | rule |
|---|---|
| bodies aimed at **one point** (the relic stage) blocked each other: `object_blocked` | every waypoint hands each body its **own** stand square, at least a body-width apart (`assignSlots`, `railSlots`) |
| one body missed the hour: `ukgoth_gate_order_interrupted` | the schedule is worked **backwards** from the deadline, and a run that cannot make it is **refused** before it starts, naming the largest group that still fits (`planSchedule`, `maxBodiesFor`) |
| a "stage" run and a separate "meld" run let the keeper settle the body onto its posting in between: *movement cancelled by a newer command* | **one driver**: one fleetScript run holds every body from the muster to the end; its barriers exist only inside that process |

Two more rules:

- **Never `cancel_movement` a hurt body.** A body that drops out is marked dropped: health under the floor, a
  failed step, or a straggler at a barrier. Marking it wakes every barrier, so it never stalls the group.
  The keeper's survival layer, which this run never leases, then owns it. Its tail only walks it home.
  "Hurt" is read from the keeper's own `/state` (`cancelSafeFrom`): a cancel needs that state in hand, no keeper
  recovery decision or recovery trip, and health known and at least 80% (and the group floor). An unread health
  is hurt, never healthy: a status read that timed out on a busy broker is no licence to cancel.
- **A crosser that will not cross has its run ended.** A cancellable body's run is cancelled and awaited before the
  next turn begins. One that may not be cancelled ends on its own budget (`APPROACH_MAX_MS`, one turn: staged
  within 60 s, the 17 s speech pace, a 50 s crossing), and the relay's schedule reserves one such overrun.
  A run must never be left waiting staged for somebody else's floor.

## The schedule

There is one leg per waypoint, or a script supplies `legs` itself. The schedule works back from
`deadline - marginMs`:

- A leg ends `slackMs` (its own margin) before the next leg starts.
- A single-file leg takes `ms + (N-1)*departGapMs`, the tail of the file.
- A **serial** leg (a relay through a scarce place) takes `N*cycleMs + tailMs + reserveMs`, the reserve being
  room for turns that overrun their cycle (a failed turn holds the scarce place longer than one that works).
- Body `i` departs leg `k` at `start[k] + i*gap`.

`latestMusterAt` is the start of leg 0. Arriving early costs nothing, because the next barrier simply waits.
Starting late is refused. Starting more than `maxLeadMs` (45 minutes) early is also refused, so a group does not
stand at a muster for two hours.

Leg estimates come from `legEstimate`:

- **Hop:** `travel_estimate` p90.
- **In-room walk:** a receipt median, or squares / 0.85 per second.
- **Declared jump:** +2 s.

## The plan

The REPL takes it as JSON. A script composes `compileGroupWalk(spec)` and returns `.steps(agent, state)`.

```js
{ key, agents, home,                       // receipts, stop file and convoy are named after key (REPL default:
                                           // a hash of the plan and the sorted agents, never the clock)
  deadline: {at} | {gameHour, offsetMs},   // game hours from m59-dayclock (gameHourAt / nextGameHourStart)
  marginMs: 60000, minHealth: 0.6, maxLeadMs,
  muster: Waypoint, waypoints: [Waypoint...],
  legs?, read?, check?, order?, onPlan?,   // script hooks (ukgoth-group-node uses all of them)
  dropTail?: async (ctx, g, {reason}),     // a dropped body's own retreat (in-room); then `tail`
  tail?: Steps | (agent, state) => Steps,  // ALWAYS run (default walk(home)) }
Waypoint = { id, room, at?, slots?: 'auto' | [squares] | fn, mover: travel|walkTo|crawl|fineCut|none|fn,
             within, departGapMs, slackMs, holdUntilDepart, estimate, barrier?, action? }
barrier  = { min: count | fraction, untilAt | timeoutMs, onTimeout: 'proceed'|'abort', stragglers: 'drop'|'wait' }
action   = steps | waitUntil | serial (FIFO relay: turn, release, notBefore, lateAfter) | roles | all (staggerMs) | seq
           // all: body i goes no earlier than (first body through) + i*staggerMs; a late arrival goes at once
```

Each body's step list runs in this order:

1. **Preflight.** Each body reads itself with `look`, `status` and `autopilot status`; a fleet row is never used.
   The run waits for every body to read, then one plan is made for the group. A refusal stops the whole run.
2. **Posture, set once.** The body gets `survive`, `confine_rooms: []`, `town_trips: false` and
   `assigned_room: home`, and its `farm_strategy` is cleared. While FleetScript's claim holds, none of this moves the
   body. It matters only if the claim is lost, and then the body heads home, never back to a farm.
3. **Each waypoint**, in order:
   - wait for this body's departure time, or check its health if it has none;
   - `walk(room)` when the room changes;
   - move to its stand square;
   - read its position back;
   - the barrier, then the action.
4. **The tail**, which always runs: mark a failed body dropped, run its `dropTail`, walk home, put the orders back,
   and write a receipt.

Receipts go to `substrate/group-walks/<key>.jsonl`, which is gitignored. Touch `substrate/group-walks/<key>.stop`
to abort the run, which sends every body home. Touch `<key>.next` to end the current wait -- the GROUP's: every
body waiting when it is seen ends its wait. Either file counts only when touched after the run began, and the last
body's tail deletes both.

**A run is one invocation.** The coordinator is keyed by name and by the runner's agents array (`invocationId`),
and the last body's tail forgets it. The REPL runs scripts in-process, so a coordinator keyed by name alone was
handed, still stopped, to the next attempt at the same window ("too early", typed again half an hour later).

`fineCut` is the in-room mover for open ground. It cuts a checked fine path from the body's exact position
to the slot's exact point (`planFineCutWalk` with `at`; queue slots 512 apart may share a square, and walking both
to the square's centre is a body-block), then the keeper walks it with `walk_rail` (`bodyDetour`, and a keeper
`timeoutMs` 10 s under the call's, so a walk the script gives up on is not still walking). A
`keeper_recovery_active` refusal is waited out while the leg's budget allows, then the walk resumes. The call carries the group as a convoy and the
run's `origin`, which `verify`'s `keeper()` does not add by itself. Without that origin, the keeper's fleetscript
recovery guards do not apply to the walk.

## The Ukgoth group node trip

```
ukgoth-group-node agents=a,b,c,d dry=true          # read every body, print the plan; claims and moves nothing
ukgoth-group-node agents=a,b,c,d [home=38] [window=next|<ISO>] [cycleMs=25000] [spares=2] [expectedGame=host:port]
ukgoth-group-node agents=<9..20> accept=long_box_wait
```

| | where | how |
|---|---|---|
| M | room 2, a square each on the 8192 road, reachable from BOTH landings (r21c3 from 599, r4c43 from 38), no two touching, none within two squares of the 599 door or its landing | `walkTo`; eat to vigor > 150; barrier; stragglers sent home |
| A | 599 r2c27, the landing | the hop, single file, 10 s apart (r3c26 is 0.8 squares wide); nobody waits there |
| B | the plateau: a **queue slot** each on `gate.before`, 512 client units apart, at least a square clear of the stage | `fineCut` |
| relay | one body per turn, in file order | see below |
| C | a distinct square inside range(27,61,2): off the stone and the leg-2 / outlet path (r27c61, r27c60, r28c59, r29c59), troll spawns last | `crawl` |
| meld | H0 + 5 s, 1 s apart (anchored to the first; a late crosser melds at once); a `prerequisite_required` (no node seen yet) is asked again every 5 s until H0 + 60 s | `mana-node` `runSingleNode(mode:'meld')` from inside the box |
| out | 10 s apart | `mode:'return'` to 589, then `walk(home)` |

**Why the bodies cross before hour 0.** Saying `Qor the Vile` works at any hour and from anywhere in the room
(`i9.kod`). A body inside the meld box needs no floor window to meld (`m59-node-objectives.mjs`, `inside`), and
`mode:'approach'` skips the hour checks. Crossing during the hour fits about 7 bodies, one per speech. Crossing
before it fits the whole group and leaves the full five-minute window for the melds.

**One relay turn** runs in this order:

1. Start the body's `approach` run first; it walks onto the stage and waits there.
2. Once the body has stood within 48 units of `gate.stage` for 1.5 s, one relic is spoken. The body speaks if it
   carries one; otherwise the carrier with the most relics to spare speaks.
3. Speeches are at least 17 s apart. A second speech inside the 10 s window does not extend the floor.
4. The next turn may begin once this body is seen past `gate.clear`, and at least `cycleMs` after this turn began.
5. A failed crossing keeps the turn until its run has ended. It is retried once, on a spare relic, only if the
   body never got past `gate.clear` and there is still time.
6. No speech after `H1 - 91 s` (`LAST_SPEECH_BEFORE_END_MS`: the 50 s crossing, ~25 s to the box square with its
   reads, ~16 s for the meld). A later one spends a relic on a body that reaches the box after the node has gone.
7. A body that never reached its queue slot, a minute past its own turn, is dropped by the bodies behind it.

**The schedule.** H0 is the next hour-0 start, from the observed anchor; for example 08:05:40.6Z, which is
00:05:40 Pacific. The first speech is at `H0 − 60 s − 40 s − 102 s − N·cycleMs` (102 s is the relay reserve,
`APPROACH_MAX_MS − cycleMs`): about H0 − 11:42 for 20 bodies and H0 − 5:02 for 4. The hop starts about 6½ minutes before that, and the muster closes 3 minutes before the hop.
`dry=true` prints every time in UTC and Pacific, each body's three squares, its speaker and its relics, and when
to start (no earlier than `maxLeadMin` before the latest muster).

**Limits:**

- 8 bodies by default. Above that, bodies wait up to about 10 minutes in the box, where hour-0 Stone Trolls spawn,
  so a larger group needs `accept=long_box_wait`. The hard cap is 20, which is also the number of usable box
  squares.
- One relic per body is required. `spares` (default 2) more are wanted for retries.
- There is no in-window fallback. A run started after its latest muster is refused, with the number of bodies
  that still fit. Use `window=` to aim for the next window.

**What the 2026-12-04 10:05Z window (0 of 6) taught**, each pinned in `m59-groupwalk-test.mjs`:

- **Muster squares must be reachable, not merely floored.** r19c2, r18c2 and r19c3 are on the 9600 shelf above the
  8192 road (1408 up against a 384 step). Bodies arriving from 599 land on r21c3 and stood there `object_blocked`
  for two attempts (t15, t17). The muster is now a flood of the mover's own edge test from both landings
  (`reachableFrom`), and leaves the landing clear.
- **`safe_legs.required: true` is a refusal, not a pause.** With it, the keeper refuses any safe-leg-room hop it
  cannot plan as a wall chain (`m59-game.mjs`, `reason: 'safe_legs_required'`), and from 599 r4c63 toward the north
  door r2c27 there is often no chain (`no plan (detour)`). Without it the same hop falls back to the track and the
  exit walker, which is how every other body crossed. Fozzie (t12) carried `required: true` from an Island
  posture and was refused for an hour, logged as "PAUSED ... for survival". The group walk now sets
  `safe_legs.required: false` in its posture step, before anything walks, and puts the original back in the
  orders-back step, after the walk home (`relaxSafeLegs=false` leaves such a body out instead). Any other walk
  reads a held `safe_legs_required` journey as terminal (`REFUSAL_TRIGGERS`, `m59-move-origin.mjs`).
- **A keeper-cancelled stand-square walk is a pause.** Piggy's cut was taken by the keeper's shelter rung; the
  cut now waits, re-plans from where the body rested, and walks again (bounded; it never cancels the keeper).
- **Leg B was slow, not blocked.** The dense fine cut was ~1700 aims, each confirmed against the server, and its
  240 s budget ran out a quarter of the way (`rail_wait_budget_exhausted`, t1, t13). The cut is now coalesced like
  `m59-ukgoth-node-route.mjs` (~10x fewer aims) and budgeted at 2.5x the leg estimate.
- **Vigor near 80 sends a scratched body to a wall.** The muster now feeds each body above 150 (never an inky cap).

**What the 2026-12-05 batch taught** (00:05Z melded 5 of 6; three later runs failed for operational reasons), each
pinned in `m59-groupwalk-test.mjs` (and the partial start in `m59-fleetscript-test.mjs`):

- **One busy body refused the whole group** (03:10Z: t2 held by a seven-minute-old `come-home` job). Both group
  scripts declare `partialStart: { min: 1 }`: fleetScript's `liveStart` gate leaves a body another LIVE job holds, a
  person pilots or an operator override names OUT, by name with its own reason (on the log, and `start_dropped` in the
  result), and runs the rest while at least `min` remain. It narrows the runner's `agents` array in place, so the
  group's own roster is the bodies that started. Unfit bodies (health, survival off, no position) were already left
  out per body by the plan.
- **One relic carrier was a single point of failure** (04:05Z: t12 carried all 8, dropped at his turn; t19 and hk5
  had none). The muster now SHARES after its barrier, once for the group (`w.share`, `shareAt`): a relic each and the
  spares spread (`planShares`; 8 over 5 bodies is 2,2,2,1,1, still one hand-over per recipient), by stationary
  `supply` by id with its name and `ids_as_of`, nobody walking, VERIFIED BY COUNT on both sides. The relay's relic
  counts are the read-back, never the plan. A speaker for somebody else must have reached 599.
- **Food is shared too.** After every body has eaten its own (`M: feed`, unchanged), bodies still under vigor 150 get
  food from members with more than their own need plus two meals (`planFoodShares`), then eat it (`M: eat what was
  shared`). Nothing about a share ever drops a body; what could not be done is said.
- **`keeper_recovery_active` at a body's turn is a wait, not a drop** (t12, 02:05Z and 04:05Z: a play-dead logoff on
  the plateau about a minute before his turn -- `keeper-t12.log` "rejoin: logging off rather than dying" at 01:58:31Z
  and 04:00:53Z -- then the healing session; he was at full health two minutes later with half the hour left). At its
  turn a body the keeper is mending (`fineRecoveryInterruption` on its `/state`) goes to the BACK of the line while
  anybody on the plateau is behind it (`g.requeue`, at most 3 times), else waits in place, every 5 s, only while one
  more crossing still fits before the last useful speech. An approach refused `keeper_recovery_active` before any
  speech spends no relic and no attempt. Nothing here cancels or moves the body.
- **A muster slot one square away was a drop** (t19, 01:20Z: walking to r19c13 past bodies on r20c9 and r20c11,
  `walk_to` slid him into r20c12 -- the foot of the 9600 shelf, 16 of 64 sampled points floor -- and failed "no
  movement at r20c12 across two attempts"). The slot was reachable; the coarse-grid `walk_to` was the problem. A
  slotted stand square is now walked (optional), then CRAWLED (optional, `crawl_to` asks the keeper what it can step
  on), and only the `arrived` read-back (within one square) judges. Slot selection also requires a standable CORE
  (every point within 192 of the centre) and a LANE: with a body on every chosen square (blocked disc 512), the two
  landings stay joined and every square's rim is reached (`reachableFrom(...).lane`). Today's road slots pass both;
  they are guards.

**Follow-ups**, as separate `#movement` commits:

- Bake an `entry.north` rail from r2c27 to `gate.before`, so leg B becomes a `walk_rail` with a stop index.
- Retry `object_blocked` at the crossing.
- End the approach once inside the box.
- Add more lanes across the 4-square edge of the moving floor.
- Pre-advance the next body to slot 1 while the current one crosses. Today a turn begins with the walk from its
  queue slot, and the schedule margin absorbs that walk.
