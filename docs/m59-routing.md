# Movement, collision and routing

Arrival estimates and opt-in Rescue/chalice chains are documented in
[m59-arrivals.md](m59-arrivals.md). Ordinary FleetScript walks use the same
Session travel selector, with native landings checked before a second use.

Fine travel retains its goal across repeated, positively owned shelter
recoveries until the original leg deadline. A fixed three-recovery count must
not strand a living fourth recovery. Each cycle still checks body identity,
room, movement ownership, cancellation and confirmed position; a dead, changed
or foreign body cannot resume. `m59-fine-traffic-refuge-test.mjs` reproduces four
recoveries through the real controller and fake keeper before any movement.

Wrong-exit masks may include an extra interior row or column. A confirmed
arrival on that guard can leave its connected interior buffer; the actual
boundary exclusions and existing current-cell departure allowance remain
unchanged. The full buffer returns once the body leaves it. Predicted or
unconfirmed positions cannot grant this departure. Each fine packet still
checks geometry, bodies and the resulting exclusions. The recorded Icky Cave
arrival at r58c44 exercises this through a complete ordinary fine-route proof.

Room-admission waiters inspect their holder through an identity-verified,
cached keeper projection. `status brief` still sends stats, spell and skill
requests, so it must not serve this polling role. Concurrent cached readers
share discovery and projection requests, rechecking identity after a restart.
The hint cannot release a claim: an outside-room hint still requires the
existing fresh ordered position proof. Ordinary status keeps its fresh
ability-list behavior.

Waiters also leave a live admitted driver's preceding-room approach alone.
Its reservation cannot be released before entry, so neither cached nor ordered
holder reads are useful in that phase. Each poll still checks the atomic lease.
Entered, stopped and dead drivers retain cached hints followed by a fresh,
confirmed outside position before release. The twenty-caller admission test
checks that nineteen waiters send no holder reads during the live approach.

An ordered occupancy observation is separate from a living traveler's health
check. A stopped predecessor may already be recovering in the Underworld at
positive health; that must not hide its confirmed exit from admission waiters.
The occupancy reader requires the same keeper and body, an ordered fresh pose,
matching room identity, and consistent fine coordinates. Cached or unconfirmed
hints still cannot release a claim. The traveler's own death refusal remains.

## Local combat approaches

An adjacent coarse square is not proof that the body can stand beside a quarry.
Local fights use one bounded fine search for any collision-proved point in the
player's melee square range, with the live bodies and room depths applied. The
same exact-move dispatcher checks position, ownership, room, target and blockers
again before every packet. A held safe spot is retained.

If that local search fails, the keeper briefly rotates the exact quarry rather
than grinding the same coarse approach. A moved quarry or immediate melee
contact reopens it, and the creature remains in threat calculations. Deviation,
unknown position, room change and cancellation return their movement evidence
without a second fallback or false swing accounting. The sanitized Cragged
fixture in `m59-combat-approach-test.mjs` also retains a complete route to map 38;
its socketless replies do not model combat survival.

Operable doors share a press, observed-opening and animation-settling contract.
The opening must finish within the door's remaining cycle measured from the
actual press, including response delay. Retry timing comes from that door's
declared cycle rather than an assumed five seconds. The normal opener also
checks cancellation, client, room, body and trigger again at paced dispatch.
Guild passage and counter doors use the same wait and retry routines; the
Bookmakers' password door retains its native five-second cycle. Konima's
sector 1 lifts from 1060 to 1150 at speed 50, with a ten-second close timer.

**An in-room walk works the door itself; a fleetscript must not.** `walkTo` asks
`walkThroughOperableDoor` before it plans: when the room has an operable door, the
live geometry has no path to the target, and either the ceiling-door table proves a
chain that opens the way (`planDoorChain`) or an ungated door's opening brings the
body's nearest reachable square closer (`doorBringsCloser`, the Temple of Qor's case,
one press per walk and remembered per target), it runs `openOperableDoor` and walks
on with `doors: false` while the door is up. Rooms without doors, sessions without
geometry, walks carrying `beforeMutation`, and the trigger walk itself are unchanged.
`openOperableDoor` now tries every trigger square of the chosen door, best first,
before calling it unreachable. Prod 2026-10-31: Raphael and Zoot failed 45 minutes of
`walk_to` toward Qerti'nya (801, r13c20) from r31c20/r32c21 with the door shut in
front of them; disciple-quest.mjs had carried its own copy of the door step.
`m59-inroom-door-test.mjs` pins it. `crawl_to` does not work doors: at about a square
every eight seconds it cannot use a ten-second window, and `walk_to` runs first.

**The door hook fires only when the BAKE agrees with the room, and in the Temple of Qor (802)
it did not, twice.** Prod 2026-10-31: `walk_to` Zuxana (r16c15) was refused at r21c17 stepping
into r20c16, from the door trigger it walked 73 steps back to the same refusal, and `travel` out
from her side failed for an hour. The collision router had NO path to her square with the north
door open or shut, so `walkTo` fell back to the coarse grid, which calls the 3200-unit pit around
her dais floor and planned straight into it. The dais is reached by a stepped bridge one square
wide whose edges are the centre lines of columns 14 and 15, so every bridge square's centre read
the pit; and from her side the doorway is a gap in a one-sided wall whose ends sit on r3c17's and
r4c17's centres, so the mask crossed the door from outside only. Both are the
fine-grid-is-the-reality trap, fixed the declared way (`substrate/m59-standpoints.json`, room 802
rebaked in `m59-routes.json` and `m59-ceiling-doors.json`). The third defect was the door's
clock: it lifts 192 -> 270 at speed 16 (4.98 s) and shuts 5.0 s after the press, so waiting for
the full lift "opened" it 25 ms before it closed. `waitForDoorOpen` now ends when a body fits
under a rising ceiling (`ceilingPassableKod`: floor + `PLAYER_HEIGHT`, 240 here, 3.1 s), and
`m59-doors.mjs` reads a constant with a trailing `%` comment (`RESET_TIME = 5000   % five
seconds` had been null). When `walk_to` into a door room plans a step the mover refuses, ask first
whether `path` finds the target at all in either door state; if it does not, the coarse fallback is
what you are watching.

Fresh room contents rebind the controlled body by its unique character name,
even when a save reused its old object ID for another visible player. If the
body cannot be identified, the client exposes no other player's pose and
requests its authoritative player packet. A successful position read must
refer to this body before it can certify routing or refuge progress.

Ordinary walking descents keep a conservative falling-height range that ages
between packets. The stock client's initial fall speed supplies the slow upper
bound after a 500 ms grace; crossing another lower floor preserves that clock.
Climbing onto a higher floor starts a new bound. Declared/timed falls and ranges
without an ordinary-fall clock retain their previous uncertainty. This changes
the validator's time model, never the body's height or movement speed.

Recovery can supplement a refused coarse approach with a nearby fine body
route. It searches closest candidates first within six squares, with one
300 ms allowance for the scan and at most eight travelled squares per proof.
The actual destination cell must be unoccupied; the fine endpoint retains
its proved coordinates. A fine return proof may establish that this refuge
can be left when the coarse reverse component misses it. The executor
re-proves against current bodies and validates every packet. Confirmed fine
progress can also keep its approach watchdog alive when the coarse path is
absent; predictions and oscillation do not renew it.

When recovery takes over an active FleetScript walk, it cancels that walk's
movement generation before starting the refuge approach. Merely replacing the
reported order lets both paced walkers steer the same body. The selected
recovery decision survives this handoff; a refused cancellation prevents the
replacement approach.

Routes with a constrained entrance may reserve a complete room transit before
entry. This uses a separate atomic claim from packet-level narrow passages.
An admitted driver waiting to enter cannot be displaced; a stopped or dead
driver retains the claim until its exact character is freshly observed outside.
Konima transits use this in both directions. Returners queue in the island inn,
then take ordinary hops through town after admission. Outward waiters use an
unoccupied checked refuge in Obfal. Passage collision checks still apply inside.

A declared crossing may explicitly offer its ordinary gutter after three
refused flights. Only recognized unchanged-takeoff refusals qualify. The walker
must still prove that escape; cancellation and unknown failures do not start it.
Konima's known walking gutters opt in, avoiding another return to retry staging
after the final refusal. Hollows has no proved lower escape and does not opt in.

Static refuge staging uses a checked fine footing rather than assuming that
the marked cell's centre is enterable. The layout resolver requires a known
non-rim refuge, an approach and a return proof from its geometry anchor. That
anchor is planning input, never a claimed player position. The executing
walker still proves its actual-body route against current geometry and bodies.

Nearest recovery searches stop considering farther walls once a conservative
distance bound cannot beat the checked choice. Fine footing retains a full
square of slack, equal-distance candidates still compete, and quarry/forward
preferences keep their full search. The exit remains a separate candidate.
A nearby emergency approach first retains a checked body route of at most
eight walking squares, then spends the remaining shared allowance optimizing
monster exposure. If only that optimization times out, the short checked
route remains usable. Actual body or terrain refusals do not qualify, and
an occupied refuge is still refused. The executor checks movement ownership
and collision again before sending it.

A hit during a short proved refuge leg can retain that route to cover while
ordered server position reads confirm movement within the last 2.5 seconds
and at most 20 travelled squares remain. This applies to general fine safe-leg
travel. The scope keeps the same client, room, owner, movement generation and
control token; a blocked step, stale progress, arrival or cancellation releases
the survival ladder immediately. It does not authorize packets or bypass live
collision checks. At the refuge, ordinary shelter and recovery still apply.

Protected fine-rail searches distinguish a temporarily body-blocked geometry
route from a terrain refusal. If a forward prefix cannot reach cover, they
may offer a nearby refuge approach within the prefix allowance plus two
squares, including a retreat. The full live-body and mandatory-edge checks
still apply. A traveler already at that refuge may wait within its existing
journey budget and re-observe; no refused path becomes a movement command.
The fine-cut worker also searches those alternatives from an already covered
body before choosing the wait. Previously that branch skipped the search
while covered and could sit beside a clear three-square approach indefinitely.
It excludes its current cell and previously used partial-refuge stops.
Side refuges now also need a bounded, checked way back to their route anchor.
That applies to both the short fine-cut fallback and protected full-room
legs. A covered pocket reached by a one-way descent is not a traffic detour.
Forward drops already on a complete route retain their ordinary checks.

An intermediate authored guide point may be occupied while its corridor is
clear. `cutFineRailAsync` accepts an explicit protocol `guideNext` for that
case, together with `allowBodyPrefix`. It advances only when a live body
occupies the original point, its geometry route exists, and the next authored
point has a complete current collision-checked route under the same floor
and avoidance constraints. The returned `guide_advance` names both points;
the follower changes its actual goal and re-proves every executing chord.
Exact destinations, required refuge positions, jump landings and door targets
have no look-ahead by default. A blocked or unproved next point keeps the
original covered wait. The native Hollows regression places a shadowbeast
on r52c14: its exact destination stays blocked, while the optional guide can
advance along the proved western continuation without moving that creature.
`FINE_GUIDE_ADVANCE_VERSION` is 1 for callers that must refuse older deployed
harnesses before starting or funding an expedition.

Nested position confirmation uses the existing hop, fine-leg or admission
deadline through `withIslandObservationDeadline`. A living body with a proved
movement lease may pause for an ordered confirmation beyond the standalone
reader's fifteen seconds; it still sends no movement from an unconfirmed
position. The scope belongs to that exact context, and nested deadlines can
only shorten it. Missing health, disconnection or broker errors retain a
separate fifteen-second bound. Death, foreign ownership and operator
cancellation still refuse immediately. A late queue read cannot acquire a
ticket after its deadline. Failure evidence retains the position timestamp
and room object handle so freshness failures can be distinguished later.

The shared declared-crossing controller can refine a takeoff from current
bodies, wait at an observed unoccupied reversible refuge, and resume after a
caller-verified keeper recovery. Recovery resumes from the actual healthy
body instead of retreating into a follower's staging cell. The existing
crossing queue remains held through landing clearance. Actual flight attempts
and the overall journey stay bounded; every new attempt re-proves its takeoff.
Configured lower-floor escapes retain the same floor fence during staging,
approach and refuge waits. An unknown escape is an explicit refusal.

When live bodies leave no required refuge prefix from a covered starting
cell, the fine planner reports that covered wait explicitly. The general
walker can turn there to wake the room after a reconnect, then re-observe
traffic within a bounded allowance. It never walks the refused path or
substitutes a direct route for the required chain.

Shared narrow-passage admission now runs at the validated packet send
boundary (`m59-passage-admission.mjs`). Connected one-square grid passages
have one incumbent, claimed atomically across keeper processes in the
fleet/server namespace. Confirmed departure releases admission; a predicted
move or cancelled controller does not evict a body still inside. Visible
human occupants also block entry. Incumbents can leave, and existing bounded
traffic handling and keeper survival remain armed. Broad staging areas and
isolated safe-wall pockets are excluded. Sub-square ledges continue to use
fine collision and body guards.

Safe-leg routing can now be mandatory: `safe_legs.required=true` refuses a
failed chain with `safe_legs_required` rather than falling back to the direct
walk. This is an opt-in transport constraint for protected cargo, not a claim
that every valid leg is immune to attacks. `cutRail` also checks alternate
nearby lattice seeds when the closest rounded seed cannot bridge from the
observed body. Both fixes apply to general movement consumers.

`safe_legs.fineLegs=true` proves refuge approaches from the body's actual fine
position. A short square-graph edge can require a long walk around a ledge;
the executor stops at a reachable refuge on that proved route within `maxLeg`
travelled squares. Searches share a 500 ms allowance and retain live body,
mandatory avoidance, ownership and send-time collision checks. Compatible
exit rails also work from a stage one or two cells inside their boundary.
`maxLegByRoom` supplies measured distances for individual rooms. The protected
Island controller supplies 28 for Ugol (2500), the Chamber (2501) and Konima (2505), and
36 for Merb (2503) and Obfal (2504). The Chamber has a proved 26-square
refuge gap; Konima's eastern return passage has a proved 22-square gap.
Merb's return from r60c77 needs a proved 35.3-square leg to r68c49.
Ugol's monster-priced route from r37c32 needs a measured 20-square refuge leg.
Obfal's southern return has a proved 29.4-square leg from r37c22 to r20c10.
An operator's explicit distances remain authoritative.

`island-trip outbound=walk` walks from Tos to the mainland cave before the
directional crossing. Both outbound modes continue to the Island Inn (2001)
by default, then run the named task. `island-home` first leaves an Island
interior for the settlement, crosses the return route, and recovers normally
in the mainland arrival pocket before departing for Tos.
Multi-agent `island-trip` departures are spaced by `departSpacingMs` (60 seconds
by default). The group waits at the destination before starting its spaced
return. Wave cleanup runs on failed steps as well as successful trips.

Fresh Island observations can wait up to 15 seconds through a keeper survival
reconnect while this controller's movement lease or suspended journey remains
verified. Missing health is never interpreted as being alive; a fresh body is
required before movement resumes. A death, operator cancellation, foreign or
expired lease, or recovery timeout refuses continuation.
A failed fresh status snapshot cannot prove that a journey stopped: the
controller continues bounded body observations while waiting for status.
A continuous cave journey may arrive in its next map injured. It rests at an
observed safe wall when available, otherwise retains ordinary keeper shelter
and survival on the next leg. A standalone hop retains its departure floor.
Fine-position readers request `/state?position=1`, which waits for the ordered
server room-contents response. Only its current-room `position_read` proof
certifies the fine body. `/state?fresh=1` refreshes inventory and can retain an
old body position; its projection freshness cannot certify arrival or shelter.
The shared rail threat price adds independent monster exposures, so a crowd
costs more than one monster at the same location.
Required refuge walks treat body refusals as transient traffic. They refresh
the server scene and replan with bounded waits, preserving movement ownership
and keeper preemption. A blocked body cannot mark a valid wall unreachable or
permit the required route to fall back to an exposed direct crossing.
Planner workers finish their bounded searches naturally after cancellation.
Their results are discarded; force-terminating an isolate during compilation
caused a Windows Node 25 V8 fatal error in the containing keeper.
Full-room refuge search has a ten-second worker allowance and a twelve-second
parent timeout. Threat samples from its immutable snapshot have a bounded cache;
ordinary live-threat callers remain uncached. A priced flood skips a collision
trace only when the edge's minimum permitted cost cannot improve the known
arrival. In a captured crowded Merb scene, the old search stopped at four seconds;
the optimized search retained the threat field and proved a refuge in 2.8 seconds.
Concurrent session reconnect requests share one socket replacement and login.
Every caller receives that attempt's result; success and failure both release
the next attempt. Overlapping survival requests previously destroyed each
other's connection and left a courier disconnected after its group-2 read.

When the local fine window or square graph cannot supply a leg, protected fine
travel can search the full room in a bounded worker. It keeps the observed
collision geometry, live bodies, avoidance and threat prices, and ends on a
proved refuge within the same distance limit. The keeper event loop stays free
to cancel it. A changed body, room or owner invalidates the result; packets are
checked again at send time. Worker startup has its own heap limit and does not
inherit the keeper's incompatible Node command-line heap flag.

Fine-leg travel prefers a route to the actual exit through the full geometry.
Local routes to coarse target walls can belong to another ledge and make the
body cycle, as measured in Ugol. Only the next short prefix is executed: bodies
outside that prefix do not disprove it, and are observed again at the next wall.
Visited walls remain ineligible as the next stop during the crossing.

An edge's fine opening is the routing target when available. A coarse staging
square can have its centre on the other side of a wall, as at Konima r73c2.
The worker can try the same exit's other published fine openings within one
search budget. Every final bridge is collision proved; an unproved opening is
never permission to cross a different boundary or to skip the sender's checks.

Operable-door predicates accept KOD's case-insensitive Row/Col spellings.
Konima's door has nine real buttons at r5–7c61–63; r6c59 is its arrival pocket,
not a button. A normal `go` from a button and an observed ceiling lift open the
fine route back into the cave. This supersedes the older closed-geometry claim
below that the Island return is physically unwalkable.

### Declared jumps: one proof, a precondition, and an outcome row

A declared jump is proved the way the mover flies it, by one function:
`proveDeclaredJump` in `m59-declared-jump.mjs` (`node tools/m59-declared-jump.mjs`
proves all of them). It traces with `LIVE_FALL_TRACE`, the options Session.step
sends a declared jump with (`slide:true, fall:true, timedFall:true`, `unclipped`).
It checks integer wire endpoints. Its span gate measures the AIR: `airPhases`
reads `traceFallMotion`'s frames, and a phase runs from the last grounded frame
to touchdown. So a take-off a run-up behind the lip is judged on the leap, not on
the level run before it. `proveCandidateFall` uses the same gate. Before
2026-10-31, `finenav-measure --jumps` traced with `slide:false` and the gate
measured the straight chord. Seven of the eighteen jumps read as refused that way
while characters were landing them (`docs/falljump-audit-2026-10-31.md`).

A jump that exists only in one room state says so in machine-readable form:
`"requires": {"sectors": {"3": 800, "4": 510}}`. The key is the kod sector id
(`#sectorID`, the .roo's serverId) and the value is the kod height.

- **Offline**, `geometryForDeclaration` applies the precondition to a fresh
  geometry, never the shared one the router reads.
- **Live**, Session.step compares it with `client.room.sectorHeights`, the
  server's own sector reports that Brax's `lift-validated` reads. A mismatch is
  refused as `jump_precondition_unmet`, with a detail such as `sector 3 is 250,
  needs 800`. A sector the server has not reported is refused as
  `jump_precondition_unknown`; the .roo is not the world there. Both are terminal
  movement reasons.
- **The jump verbs**, in the keeper and the broker, name the precondition when
  the live geometry does not offer the jump at all.
- **The static router** still drops a jump that reads uphill on the shipped
  .roo. Brax's north ledge therefore never becomes a baked edge; it is flown by
  the Brax tooling with the lift observed up.

Every declared jump the mover tries writes one row to
`substrate/history/<fleet>/jump-outcomes-YYYY-MM-DD.jsonl`
(`m59-jump-outcomes.mjs`). The row is written from Session.step, sent or refused.
It records:

- the declared take-off against the actual one, and the aim;
- the landing the client sent after paying the air time, with its floor;
- `landed_on_target`, and the precondition state.

`node tools/m59-jump-outcomes.mjs` prints a landed rate per jump. Until this
existed, the only declared-jump rows were written before the jump, as
`attempted:false`.

Explicit declared jumps, including their permitted one-square takeoff
variations, use timed stock gravity and retain the running-vigor guard.
`m59-jump-takeoff.mjs` can refine an approximate takeoff on the same ledge:
both the ordinary approach and the timed flight to the unchanged declared
landing must pass collision. The Hollows controller observes that precise
takeoff before dispatch. A refused flight is reported as refused, and a
predicted landing still needs a fresh position observation. Local departure
routes wait briefly for an active fall to settle before retrying a refused
overhang, preserving cancellation and shelter decisions during the wait.

Island controllers wait through a keeper survival reconnect only when its
preempted destination and movement owner match the original journey. Missing
health alone is insufficient. `rest_up` delegates one bounded rest to a keeper
instead of nesting its default rest inside a broker-side proxy recovery loop.

Split out of [`CLAUDE.md`](../CLAUDE.md). Read this before touching `m59-movement.mjs`, `m59-routes.mjs`, `m59-roo.mjs`, `m59-routebake.mjs` or the mover inside `m59-broker.mjs`.

**Coordinate legend:** MCP tools use named `col`/`row` fields; positional
movement helpers use `(col,row)`; `RoomGeometry`, KOD grids, and route-grid
calculations use `(row,col)`; fine `{x,y}` means X→column and Y→row; movement
bytes are serialized Y then X. Human-facing locations below use `rNcM`. Quoted
logs and commands retain their legacy positional spelling. Read
[`m59-coordinates.md`](m59-coordinates.md) before comparing or changing a
coordinate boundary.

## The collision map is EVIDENCE ABOUT A SERVER, NEVER AUTHORITY OVER ONE

`substrate/m59-map.json` carries baked BSP, sidedefs, sector heights and wall chains, and
the broker validates every in-room move against them with the same rules the stock client
uses — because the server accepts whatever coordinates you send and expects the CLIENT to
enforce collision. Using the server as a collision oracle is how bots walked through walls.

**A move that cannot be validated is refused, not retried.** `TERMINAL_MOVEMENT_REASONS`
in `m59-movement.mjs` is the closed list of failures that no other heading can fix —
`collision_geometry_unavailable`, `room_geometry_mismatch`, `room_security_unknown` and the
rest. They propagate instead of looping, which is what stops a bad route being learned.

### Animated sector identity

`BP_SECTOR_MOVE.sector` is a **server tag**, which can address several sectors.
`leaf.sectorNum` is a **one-based BSP array index**. They are different identities:
the Qor door in room 598 has tag 1 and BSP sector 114. Comparing the packet to
index 1 blocks unrelated terrain and misses the actual door.

Compact collision bakes now retain `sectorServerIds`, a two-byte-per-sector
table, with a separate checksum bound to the collision digest. Geometry and route
mask manifests stay unchanged. `toJSON` writes tags when the source has them;
`fromJSON` verifies their checksum and length. An old bake still loads but cannot
narrow a named animation without an explicit verified sector-index mapping.

To add tags to an existing map without rebuilding geometry or routes:

```text
node tools/m59-sector-bindings.mjs --map OLD_MAP.json --out NEW_MAP.json
```

The binder reads local `.roo` resources and requires every collision payload byte,
security value, wall and grid to match. It can try other available resource
directories to find an exact match; `--roo-dir DIR` restricts that search.
`--rooms 598,599` limits a diagnostic build. No file is written on a mismatch.
Deploy the verified tag-bearing map with the movement change, including any
selected local map override. Never treat a missing mapping as an array index.

Movement refusal receipts retain the animation tag, resolved indices and timing;
scene capture records the latest cached invalidation without a server request.
That observation does not restore native door animation phase during scene load.

### The router and mover must agree

The mover validates against the client's BSP; the router planned on the server's coarse
one-byte-a-square grid. A router planning on a different map from the one the mover
enforces does not produce a wrong route — **it produces a character sliding along a wall,
replanning into the same wall, and giving up.** The legacy `row,col` trail strings read
`4,15->5,15=5,15` / `5,15->4,16=4,15`, over and over, eight times, then "kept ending up
somewhere other than the planned square". Measured offline against the twelve boundaries
`m59-exitgap.mjs` complains about most, **that killed 59% of all walks to an exit**; on
prod it killed characters, who bounced between two squares in the Western border of the
Twisted Wood with spiders on them.

**THE PREDICATE THAT LOOKS RIGHT AND IS NOT.** `stepAllowedByCollision` asks whether the
straight line between two square CENTRES arrives exactly, with no sliding. That is a fair
question about a line and the wrong one about a character: the player is a disc of radius
248 in a square of 1024, so a centre within a quarter-square of a wall is a place nobody
stands, and a person walking that corridor never tries to. Asked that way, room 150 comes
out in 159 disconnected pieces and room 578 in 214 — which is why collision-aware routing
was measured, disbelieved and switched off.

**`moverStepLands` is the question that decides anything**: what `validateFineTarget` will
actually do — aim at the centre, SLIDE, quantize toward the start, and land IN the target
square, because `walkTo` compares squares. Same rooms: 150 in 15 pieces with 96% in one,
578 in **two** with 99.4% in one. `protocolToward` is exported from `m59-roo.mjs` so the
planning half and the sending half cannot drift; the test compares them directly.

Three things hold this up and each fails in the dangerous direction if inverted:

- **The mask is what makes it affordable, and it is baked offline.** `buildStepMask` is one
  byte a square, one bit a direction, in `STEP_MASK_DIRS` order — which may never be
  reordered, because a mask read against a different order is a confident map of the wrong
  doors and nothing downstream can detect it. `node tools/m59-routebake.mjs` writes it,
  `attachStepMasks` in `m59-routes.mjs` hands it to the geometry at broker start, and
  `path()` then defaults to `collision: this.hasStepMask`. **No table means the coarse grid,
  exactly as before** — a checkout that has never run the bake behaves precisely as it did.
  Running the trace live is what caused the rejoin storm: 0.44ms a pair, tens of thousands
  of pairs, on the one event loop twenty-one sessions share.
- **`walkTo` learns the EDGES it is refused, not the squares.** A wall sits between two
  squares; blaming the square removes a good place to stand that other neighbours reach,
  and a step that SLID recorded nothing at all, which is what made the bounce eternal. The
  edge is attributed from where the step was ASKED, never from where it landed — a slid
  step ends at neither end of the step it requested, and blaming the landing square blames
  an edge nobody tried. `object_blocked` is treated as the opposite fact: **a monster moves
  and a wall does not**, so only the first is worth waiting 700ms for.
- **A body is not a wall, and fanning around one is not a walk.** `walkFine` fans nine
  headings and slides, which finds the gap in a wall the straight line missed — and against
  a BODY shuffles two squares for the whole step budget, because each slid step counts as a
  few units of "progress". Castle Victoria, 2026-08-26: six fleet characters converged on
  one corner (two on the same square), every direct heading refused by a fleetmate, all
  "travelling — NOT MOVING" for a quarter of an hour with `require_safe_wall` on. Two
  rules, both pinned by `m59-collision-test` and `m59-takesafespot-test`: `walkFine` hands
  a body back as `object_blocked` after three fans without half a square of net progress
  (real progress around it resets the count), and the safe-spot selector skips squares
  another PLAYER stands on or next to for a non-combat shelter pass. Target-first pull
  selection uses the literal occupied square (plus any body marked `MOVEON.NO`) so an
  unoccupied closest wall is not discarded merely because somebody stands beside it.
  An atomic cross-process claim closes the choose-before-arrival race.
- **THE SAFE WALLS ARE THE RED SQUARES IN THE DEBUG CLIENT, AND THE KEEPER CHOOSES FROM
  EXACTLY THAT SET.** Corrected 2026-08-27 by the operator, who checked the minimap room by
  room. One function, `safeWalls()` in `m59-safespots.mjs`, is both the picture
  (`m59-overlay.mjs`, layer `F`) and the keeper's candidate list (`safeSpots()` iterates it
  and nothing narrows it). A red square is a coarse-walkable square from which **no square
  within monster reach has coarse line of sight** (`exposureAt().attackers === 0` —
  `Room.LineOfSight`, transcribed) **while at least one square within our own reach can be
  hit without answering** (`free_shots > 0`). That is the two grids disagreeing about the
  same square — the monster's grid says "cannot reach", ours says "can hit". Escape room,
  exposure, ledges and the room's outer ring are all still measured and they RANK the
  list; none of them removes a wall the picture shows. Two earlier definitions were wrong
  in opposite directions and both are gone: open floor graded by enclosure (pre-08-23), and
  only squares the coarse grid REFUSES (08-23 to 08-27) — the latter was disjoint from the
  picture by construction, so the fleet stood beside hundreds of verified walls and was
  told it had none. `m59-safespot-test` pins the identity; `node tools/m59-overlay.mjs
  --all` regenerates the picture.
- **A wall square is entered along the fine path, never along the line.** The straight
  line into a wall square from open floor is often exactly the step the geometry declines,
  and `walkFine`'s fan slides along the face for the whole budget: "could not walk back to
  the square — ran out of steps", one square out.
- **PULL COMBAT CHOOSES THE QUARRY FIRST, THEN ITS WALL.** Among canonical safe walls the
  closest Euclidean square to that exact object id wins, after three hard eligibility
  checks: the player can route to it, no other body/person occupies or has reserved it, and
  a flood from the quarry on the stock server's **coarse monster grid** reaches some square
  inside the player's radius-2 combat disc around it. A target/wall pair stays fixed across
  bounded walk legs; a true no-progress destination failure is excluded briefly rather
  than driven into again.
- **A TAGGED QUARRY HAS TO KEEP CLOSING.** Its exact live id and distance to the chosen wall
  are sampled every three seconds. A closer sample resets the counter; three consecutive
  non-closing samples cool that target and select a different quarry and that quarry's own
  closest valid wall. Lost aggro is target evidence, so this transition never writes the
  wall to `barrenSpots` or condemns the room.
- **A pull that cannot REACH the prey means the wall is too far, not that the wall is bad.**
  `pullAttemptFailed` (a failed *reach* — "the coarse grid found no route beside the target")
  used to add the square to `barrenSpots` and, three walls later via `noWallRooms`, abandon
  wall-fighting for the whole room. It now never blacklists and never abandons: it returns
  `relocate` and the keeper takes a wall biased hard toward the quarry (`nearQuarry` →
  `fromFightWeight` 3, so distance-to-prey beats distance-to-us) and pulls from there.
  Piggy and Lew, Valley of Ileria 2026-08-27: prey 26–44 cells off, every wall they took was
  too far, and the old path walked them in circles retiring good walls. This is a different
  failure from `pullDidNotConvert` (reached, hit, nothing followed — a cliff square), which
  still retires. `m59-safespot-test` pins both. `approachFine` now asks the geometry's own `finePathProtocol` (step 8 — the
  A* that `/findpath` and combat use) and follows its waypoints first, falling back to the
  line only when there is no path. **Not `finePath`**, `walkTo`'s 256-unit lattice detour:
  measured on the same three walls, the lattice answered "no fine route" for all three
  while `finePathProtocol` found each in five to seven waypoints — a wall square is
  standable only in a sliver, and a coarse lattice cannot land on a sliver. Do not read the broker `safe_spots` tool's default `limit: 8` as
  the room's supply of walls — it is a display cap.
- **A fine approach spends one budget across both strategies.** A finite planned
  detour can raise the caller's `maxSteps`, as the square router already does, so a
  healthy route is not cut short by a default limit. Each attempted protocol waypoint
  consumes one step; the sliding fallback receives only the remaining budget, and
  the result includes both counts. A zero budget sends no movement. A fallback step is
  one `walkFine` iteration, which may try several headings, not one wire packet.
  `returnToSpot` forwards its requested budget to the fine approach in either
  route order. The square and fine strategies retain separate budgets, and a final
  adjustment to a remembered fine point retains its existing six steps. Terminal
  geometry/confirmation failures return immediately with their original receipt;
  cancellation or client replacement during the last await cannot certify arrival.
  Healthy waypoint paths retain their movement requests and packet pacing.
- **The mask may only ever PREFER.** It is a model of somebody else's server and it is
  stricter than the world — on room 579's north boundary it offers no reachable staging
  square at all from 19 of 35 starting squares. So `exits()` floods twice and falls back to
  the coarse answer, flagged `grid_only`, rather than dropping the exit; `walkTo` relaxes
  occupancy first, then refused edges, then the collision view. **A bake must never be the
  reason a doorway disappears.** Being wrong about a wall costs a walk; refusing costs the
  errand, silently.

**AN ANCHOR BELONGS TO A DESTINATION, NOT TO A DIRECTION — AND GETTING THAT WRONG DOES NOT
FAIL, IT ARRIVES SOMEWHERE ELSE.** One wall can carry two exits to two different rooms,
split by a row or column condition. Western border of the Twisted Wood declares
`east -> 586 row<19` **and** `east -> 597 row>20`: the same boundary, and which room you
reach depends on where along it you step off. `exitAnchors` asked
`edgeApproachCandidates(dir)` — the per-DIRECTION question — took the first square offered
and gave **both** exits the anchor `r9c67`, which satisfies `row<19`. So a character asked
to walk to The Twisted Wood was routed to a square that puts it in Main gate to the city of
Tos. Every leg reported success. Nothing downstream compares where a walk MEANT to go with
where it went, so this is invisible from the trail, from the board and from the logs — it
shows up only as a character that is somehow in the wrong town, and then as a journey that
re-routes from there for ever.

The per-exit question already existed and the bake was reaching past it. `edgeCandidatesOf(room, e)`
runs `selectedEdgeAt`, which simulates `StandardLeaveDir`'s own ordered scan of
`plEdge_Exits` — and that scan is why testing the one condition in isolation is not enough:
a default entry is remembered but does **not** stop the scan, so a square can satisfy a
condition and still lose to a later unconditional edge. The world model had always used it.

Two things pin it, and the second is the one that is not derived from the same `.roo` the
anchors came from. `m59-routing-test.mjs` asserts that crossing AT an anchor fires the exit
it was baked FOR — **273 on-boundary anchors, and the assertion is about the destination
rather than about arriving**, because arriving was never the symptom. And
`substrate/m59-crossings.json` records where a real client actually crossed and what room it
turned up in: **25 recorded crossings, 25 agreements, 0 disagreements**. Ranking in
`exits()` is observation first, baked anchor second, derivation last, for that reason.

**A correct bake can still be BORROWED by direction, and that is the same mistake one layer
later.** `planRailDeparture` (`m59-pocket-rails.mjs`) recovers a refused walk by riding a baked
rail toward the goal's exit anchor, and when the goal is not itself an anchor it borrowed the
anchor of whatever exit sat on the same boundary row or column. Ko'catan's 2115 declares
`east -> 2125 row>20` and `east -> 2124 row<20`; 2125's anchor is `r26c62` (one column in) and
2124's is `r3c63` (on the edge), so every 2125 stage on column 63 found only `r3c63`, and a
walk toward the dragonfly farm departed along the rail to the kriipa doorway — the confinement
edge guard logged `refused a step from 2115 r3c64 into 2124` (2026-10-27). A borrowed anchor
must now be the exit `selectedEdgeAt` fires for the goal projected onto that side; with no map
room to read the condition from, only a side whose edge anchors all lead to one room lends one.
`m59-edge-condition-anchor-test.mjs` pins every layer of 2115 -> 2125.

**AND THE BAKE IS NOT ABOUT PLANNING COST — MEASURE BEFORE BUILDING A TABLE TO AVOID ONE.**
The natural reading of "why should getting from one exit to another take any real-time
planning" is that planning is expensive. It is not: measured on this map with masks
attached, `path()` costs **0.28 ms in room 587, 0.46 ms in 545 and 1.06 ms in The King's
Way** — and that was while a full bake was saturating the CPU. A flow field per anchor
would have bought about a millisecond a room for several megabytes. What the table is
actually worth is **correctness** (the anchor above), **proof** (which exits the room's body
can genuinely reach, which `steps` only guesses at) and **a cost that can be compared** —
`transitCost` prices a room crossing in PIVOTS rather than squares, because a client reports
position about once a second, so pivots are packets are seconds. The same six routes in 587
are 311 squares and 66 pivots: charging squares overstates a trip 4.7x and does it
*unevenly*, so ranking routes on square count prefers exactly the rooms that walk slowest.

**A SAFE SPOT IS THE LAST THING WORTH ROUTING THROUGH, AND A* DOES NOT KNOW THAT.** With a
flat step cost the router is indifferent between the middle of a gap and the tight side of
it, so it threads characters along the wall — where a step SLIDES, the mover lands somewhere
the plan did not expect, and the walker starts the bounce above. `clearanceField` adds cost
by how much of a square's step ring the MOVER refuses, measured off the baked mask because
the coarse grid calls the tight side of a gap open and agreeing with it here is how the plan
and the walk come apart. Measured on this bake: mean blocked neighbours per step across
random routes goes **1.35 -> 0.72 in room 587**, 1.28 -> 0.49 in 597 and 0.23 -> 0.05 in 544,
for 6-8% more steps.

**AND IT IS OFF UNLESS THE CALLER ASKS, BECAUSE A SAFE WALL IS A TIGHT SQUARE BY
DEFINITION.** This is the one setting in the router that can quietly teach the fleet out of
the game's central defensive mechanic, and it did: `world.reach` measures how far a wall is
and `nearestSafeSpot` ranks candidates at **-0.5 a step**, so with the preference on
everywhere it became a penalty ON THE SPOT ITSELF. Measured against the recorded book,
**36.7% of walks to a held safe wall came back longer, worst case +9 steps — 4.5 points
against a proof bonus of 20** — and it fell hardest on the walls that are hardest to walk
into, which are the best ones. So `path` and `clearanceField` both default to weight zero,
`leaveVia` opts in at 0.6 because crossing a room to a boundary is the long routing where
the wedge happens, and every tactical question — `world.reach`, `approachSquare`, a pull, a
melee approach, a walk back to a held wall — plans exactly as it did before any of this
existed. Three further properties: it is **cost, never a prohibition**, so a route that only
exists through a tight gap is still taken; **the destination is exempt**, because walking to
a wall corner is the whole point; and **no mask means no field at all**.

**AND THE BAKE'S "REGIONS" ARE THE SAFE SPOTS.** They are strongly connected components
now, not a flood fill, and a room coming out in ninety pieces is one body of floor plus a
scatter of corners the BSP hems in — the same geometric fact the safe-spot book measures
from the other side. Do not smooth them away to make the count look tidy. What the old
flood could not say, and this can, is the difference between a pocket you can leave but not
enter and one you can enter but not leave; for routing one is a trap and the other a
detour, and for a safe spot only the second is worth walking to. **"Outside the main body"
is not "cannot be walked to"** — a doorway is a pocket by design, which is why an exit
anchor is chosen from a staging square the body can REACH rather than the first one the
boundary publishes, and why the report says "go and look before believing it".

**THE CRAGGED MOUNTAINS CLIFF, STATED AS THE MECHANIC RATHER THAN AS A DIRECTION.** Enter
578 from The King's Way and you are at the BOTTOM: the other exits cannot be walked to at
all. Casting **blink** inside the room puts you on TOP of the cliff, and from up there every
exit is freely reachable. So the one-way is **north to south**, and it is one-way only for a
character that cannot blink — which is what "joined only by blink" always meant.

Walked by the operator 2026-08-17, in both directions: from the southern exits you CAN walk
north; from the north exit you cannot walk south.

**CORRECTION, same day, to a correction: an earlier version of this paragraph said the blink
note was wrong. It was not** — blink up the cliff is exactly the mechanic. What was wrong
was the claim that this is **"the one place in the world"**: the operator also names Ukgoth,
Under the shadow of the Sentinel, the Cragged Mountains/Ukgoth border and the Underworld.

**AND IT IS A CAPABILITY, NOT ONLY A GEOMETRY.** A route through this room from the north
is passable for a character holding blink and impassable for one that is not, so "can this
fleet walk King's Way -> Cragged -> An ancient place" is a question about the CHARACTER.
Nothing in the router asks that today.

**WHY THE MODEL LETS A BOT CLIMB IT: `MAX_STEP_HEIGHT` HAS EXACTLY ONE ENFORCEMENT SITE AND
IT IS INSIDE THE WALL TEST.** `canCrossWallAt` returns TRUE immediately for a null sidedef,
and at this face there is no sidedef — the wall there begins at z 4800, the TOP of the drop,
and runs up to the ceiling, so nothing at all spans the 1600 units between the 3200 floor
and the 4800 one. It is a bare discontinuity between two sectors. No wall is crossed, so no
height is ever checked, and `moverStepLands` says yes to a 1600-unit climb against a limit
of 384.

`traceFineMoveClient` takes `enforceStepHeight`, **off by default**, which adds the missing
check per microstep. Switched on it gets 578 exactly right — north exit reaches nothing,
southern exits still walk to it, 13 regions. It is off because it also refuses SLOPES, which
are continuous legal climbs: 3 controls in `m59-collision-test` and 1 in
`m59-impossible-test` break, all of them legitimate moves, and 578's routing view fragments
to 146 pieces. Narrowing it to a sector CHANGE is the right idea and does not fire, because
the microstep resolver reports no transition at that face. **The consequence of leaving it
off is known and bounded**: the router offers a walking route out of the basin that only a
character with blink can take.

Measured, so a fix can be judged: across 235,701 legal steps in ten rooms, 98.34% rise no
more than `MAX_STEP_HEIGHT` in any microstep, 1.66% would be refused, and almost all of
those are in 578. And the Underworld — which climbs hundreds of units and is entirely
legitimate — profiles as many small steps (2176 -> 2560, 3360 -> 3680), while the Cragged
Mountains face profiles flat at 3200 for seven eighths of a step and then 1600 in one. That
contrast is the signal any real fix has to key on.

**ONE-WAY COMES IN TWO KINDS AND ONLY ONE OF THEM HAS A HOME.** A link between two ROOMS
is recorded in `substrate/m59-oneway.json` and honoured by `passableExits` in
`m59-map.mjs`. A one-way *inside* a room cannot be expressed there at all, and room 578 is
that second kind: `path()` plans straight down the cliff, 48 steps from the north exit to
the southern ones, on a route that contains a **+1600 climb and four 1600-unit drops
against a `MAX_STEP_HEIGHT` of 384**. Terraces, walked like stairs. That is a live routing
bug — a character sent that way gets a confident plan it cannot execute — and it predates
the standable/stand-point work, which only made the same wrong route shorter.

**THE TABLE IS COMMITTED, AND THE ARGUMENT FOR THAT IS THE MANIFEST.** It used to be
gitignored on the grounds that it is "regenerated in seconds, so it is build output" and
that "a committed copy is actively misleading the moment the map is rebaked". The first
half is simply false — it is **about thirteen minutes** on this machine — and the second
half is backwards: the table carries `geometryManifestSha256` and is **refused outright**
when it does not match, so a stale committed copy is inert and says so
(`[routes] planning on the coarse grid — the routing table was baked from different
geometry`). What is genuinely misleading is its ABSENCE, which is silent and puts a fresh
clone straight back into walking into walls. `substrate/m59-map.json` (27 MB), `m59-spawns.json`
and `m59-items.json` are all committed derived data already; this is 1.4 MB of the same kind,
and it is regenerated in the same breath as the map it comes from.

```bash
node tools/setup.mjs routes        # bake it; `all` runs this, before the broker
node tools/setup.mjs doctor        # says whether the table on disk carries masks
node tools/m59-routebake.mjs --resume    # after a killed bake: keeps what is on disk
node tools/m59-routes.mjs                # what is baked, and whether it matches the map
node tools/m59-routes.mjs --verify       # re-walk every baked route
```

**A STALE TABLE IS NOT ALWAYS A STALE MAP, AND THE MANIFEST CANNOT TELL YOU.** It hashes the
GEOMETRY. When the anchor-SELECTION code changes, a table baked by the older code passes
every check here and is confidently wrong about where a doorway is. That is not
hypothetical: Ukgoth's north anchor to Outside Castle Victoria was baked at row 1, col 62 —
five grid-walkable squares with no coarse-grid connection to the room's other 1,679 — while
the current code answers `r2c26`, the operator's real doorway. Rebake after touching
`exitAnchors`, `edgeCandidatesOf` or `neighbors`; nothing will remind you.

Three more offline tools, and each answers a question the others cannot:

```bash
node tools/m59-walksim.mjs --cycle       # will the WALKER get stuck — the mover, not the router
node tools/m59-clipsweep.mjs --anchors   # doorways only a clip can reach
node tools/m59-falljump.mjs              # the jumps somebody walked and wrote down
```

`m59-walktrial.mjs --plan-only` asks whether a ROUTE EXISTS and is essentially perfect from
ordinary squares — it said so for months while the fleet stood in corners.
**`m59-walksim.mjs` asks whether the WALKER ARRIVES**, by driving the real `path`,
`standPoint` and `traceFineMoveClient` with the fine position carried forward, and that is
where the failures are: the router validates centre-to-centre, the mover slides, and after
the first slide the body is never on a centre again. It reproduces the two-square bounce
offline, on demand, with no server:

```bash
node tools/m59-walksim.mjs --room 598 --from 19,8 --to 64,19 --trace
```

That command's existing `--from`/`--to` grammar is `row,col` (`r19c8` to
`r64c19`). The command is intentionally not rewritten to accept `rNcM`.

`m59-clipsweep.mjs` counts where the collision view is more permissive than the coarse grid
— the invariant running backwards, 30,878 steps and, before the bake learned to prefer a
coarse-connected staging square, 116 rooms of 264 with an exit anchor only a clip can reach
(96 after). `CLIP_STEP_COST` in `m59-roo.mjs` prices those steps rather than forbidding
them, because 137 of 2,164 recorded human positions are squares the coarse grid calls wall.

Three things about running it that are not obvious. **`--resume` adopts only what was baked
from the same geometry AND the same view** — a half-table stitched from two maps is the one
kind of wrong nothing downstream could detect. **The partial table is flushed every minute
and carries `complete: false`**, because the whole thing used to be a single write after the
loop and a Ctrl-C at room 250 of 264 produced nothing at all. And **`doctor` counts MASKS,
not rooms**: a table baked before masks existed has all 264 rooms, matches the manifest, and
leaves the broker on the coarse grid — counting rooms put a green tick over exactly the
failure that line exists to catch.

**AND `--verify` WAS ASKING THE WRONG MAP, WHICH IS THIS FILE'S OWN CENTRAL MISTAKE
COMMITTED BY THE TOOL THAT EXISTS TO CATCH IT.** The table is baked `view: collision` — the
mover's fine BSP view — and `--verify` re-walked every step against `walkable()`, the coarse
one-byte grid. Those two disagree *by design*: the disagreement IS what a safe wall is, and
there are 17,402 such squares. So it reported healthy routes as broken wherever the views
differ, which is precisely where the interesting geometry lives.

Measured on the table in play: **1358 of 16293 routes "invalid" by the coarse predicate and
ZERO by `moverStepLands`.** Every one of the 1358 was a false alarm, and they were not
harmless — they read as "we have baked routes that walk through solid rock", which is the
opposite of what the table says, and sent a live investigation into rewriting a bake that
was correct. **A verifier that checks the wrong predicate does not merely fail to find bugs;
it manufactures them.** `--coarse` still asks the old question, and the output now names
which predicate it used and the table's view.

**AND THE ANCHOR IS THE OTHER HALF: ONE SQUARE PER EXIT, AIMED AT BY EVERY WALK, NEVER
CHECKED AGAINST THE SERVER.** `exitAnchors` bakes one staging square per exit and
`m59-world.mjs` ranks it first, so a room's whole traffic converges on it. Our geometry has
an opinion about whether it is standable; only the server's counts.

```bash
node tools/m59-anchorprobe.mjs --who <character>      # every anchor, placed and read back
node tools/m59-anchorprobe.mjs --report               # the last run, no server needed
```

**THE MEASUREMENT IS THE DISPLACEMENT, NOT THE RETURN VALUE.** `UtilGoNearSquare` never says
no — handed a square it will not stand you on it searches OUTWARD, puts you somewhere else
and returns 1 — so the only evidence is reading `piRow`/`piCol` back afterwards and
comparing. `m59-dm.mjs relocate --verify` does **not** do this: it checks only that the
character is in the right ROOM and then reports the square it ASKED for, which reads as a
confirmed placement and is not one.

First full sweep, 2026-08-20: **1341 anchors, 1313 exact, 5 displaced by at most 6 squares
(rooms 853 and 702), 23 landing in another room** — the last are `go` anchors on portal
squares, where being moved is the point. So the monorail terminals are sound, and an anchor
is not where to look when a fleet stalls.

**Issue #44 is the asymmetric coordinate test.** Room 563 is 34 rows by 76
columns. Protocol fine `{x:3936,y:1952}` decodes to `col=61,row=30`, or
`r30c61`, and that square genuinely has no floor. The diagnostic
`[exit] injected 34,65` and the travel-ledger square `"34,65"` are legacy
`row,col`, however: both mean the valid south anchor `r34c65`, whose 64-unit
fine centre is `{x:4192,y:2208}`. The east anchor `r27c76` centres at
`{x:4896,y:1760}`. Comparing the unlabeled strings made floorless `r30c61`
look like evidence against valid `r34c65`; labeling the coordinate spaces shows
that no floor or anchor calculation contradicts the other. See
[`m59-coordinates.md`](m59-coordinates.md).

`node tools/m59-routing-test.mjs` (38) pins all of it, offline.

## Six-city routing matrix and wire proof

`m59-city-matrix.mjs` is a **wire proof for the six-inn fixture**, not the six-city
zero-death instrument. Six disposable characters at 10,000 health are placed by DM on a
staging square inside each city's inn and sent along the 25 walkable directed pairs between
those squares with `run_errands: false`; what a PASS proves is that every coordinate packet
the mover sent validates against the BSP, that the exit fallback was never enabled, and that
the capture is one complete ordered sequence `m59-collision-trace-verify.mjs` can replay.
It cannot observe deaths, damage, rests, wall detours or the time a real crossing takes — a
fixture at that health cannot die and a DM placement skips the approach — so whether a real
character can cross Meridian and live is `m59-solo-run.mjs` (one at a time, real health,
`--tour` for a circuit) and `m59-hoptest.mjs` (every doorway independently). It has **DM
authority** and is for a disposable loopback server only; it holds the fleet run lock
(`m59-runlock.mjs`) for the whole run. Start the broker through `m59-service.mjs`; do not
launch `m59-broker.mjs` directly. A proof run must use `--in-process`,
`M59_COLLISION_TRACE=1`, `M59_EXIT_FALLBACK=0`, and the default collision trace path (leave
`M59_COLLISION_TRACE_FILE` unset). The ordinary per-character keeper-process driver — the one
every real fleet runs — has six independent sequence counters and therefore cannot produce
one ordered fleet trace, and the runner refuses it from `/health.session_driver`.

A proof is one fresh capture. Stop the old broker before clearing the trace; deleting a
live process's file does not reset its in-memory sequence counter. Then clear and start the
disposable fleet through the supervisor, with the environment above set for the `start`:

```bash
node tools/m59-service.mjs stop --fleet routing-lab --http 8911 --dashboard 8912 --no-ui
node tools/m59-collision-trace.mjs --clear
node tools/m59-service.mjs start --in-process --fleet routing-lab --http 8911 --dashboard 8912 --no-ui
```

The runner refuses a fresh run if the trace already exists. It also independently refuses
to begin unless `/health` proves the exact checkout, named fleet roster, single in-process
driver, enabled default-path trace, six live agent-to-character and object-ID mappings,
common local game endpoint, empty geometry drift, and the effective disabled fallback.
Before any DM mutation—and again before every batch—it resolves all six names through the
admin socket and requires those live object IDs to match the broker sessions.

Generate the credential-free config shape, save the real participant mapping only under
the ignored `substrate/traces/` directory, and run either sweep:

```bash
node tools/m59-city-matrix.mjs --example
node tools/m59-city-matrix.mjs --config substrate/traces/city-matrix-config.json
node tools/m59-city-matrix.mjs --config substrate/traces/city-matrix-config.json --mode serial
```

Parallel mode runs the exact 25 physically walkable directed pairs in five batches, one
leg per pair. Serial mode preserves the stronger experiment: all six participants traverse
all 25 pairs, for 150 legs. Ko'catan's five physically impossible outbound directions are
recorded as expected exclusions, not failed routes. Every checkpoint is an atomic private
file; `--resume` accepts only a clean contiguous prefix made with the same config and
schedule and its existing trace. Every participant's exact staging square is rechecked
after all sequential relocations and immediately before movement begins. Reports name
characters and positions, so they stay under `substrate/traces/` and are never committed.

The wire verifier is offline and opens no socket:

```bash
node tools/m59-collision-trace-verify.mjs
```

It combines the default collision capture, matrix report, and exact movement map; replays
every sent coordinate against the BSP; proves off-map packets against declared exits; and
scores every matrix interval. A proof-bearing capture must begin at sequence 1 and account
for every row. Room continuity uses stable room numbers plus live/baked map security, never
transient room object IDs. Exit fallback must be proved false by recorded broker health (or
explicitly on every wire row); the old `--fallback-disabled` promise is deliberately
rejected. Deliberately raw keeper/exit fallback sends are recorded as unsafe rather than
silently omitted, which makes the verdict fail. Captures and verdicts are ignored private
artifacts.

**AND THE SAME FACT THAT MAKES A SQUARE SAFE MAKES IT A TRAP: THE WAY OUT OF A POCKET IS
THE WAY IN, WALKED BACKWARDS.** A safe wall IS the coarse grid and the BSP disagreeing —
that is the mechanism, measured — and the fleet seeks those squares out. Since the router
plans on the collision view, a character standing on one frequently **cannot plan a route
to its own room's exits**: room 587 is 68 regions with both exits in region 0, and there
are 17,402 such pockets world-wide. It tries, is refused, replans, tries again, forever;
the keeper pass never returns, so the board reports `travelling` while the character
twitches in a corner. Watched in the client 2026-08-16 — *"like a person pretending to get
stuck trying to find their way out the door right next to it"*.

`queueValidatedMove` therefore keeps the last 64 moves it sent, and `retreatAlongBreadcrumbs`
replays them in reverse when `walkTo` finds no route. **Every step replayed was accepted by
the fine validator on the way in, so it cannot invent an impossible traversal — it can only
undo one.** That is the whole argument for breadcrumbs over the obvious alternative: a
coarse-grid escape hatch was **considered and rejected**, because falling back to the
server's grid relaxes collision precisely where the two views disagree most, which is the
mechanism that let bots climb cliffs and cross boundaries no client can. The concern was
never that a bot slips slightly too deep into a safe spot.

Four things it does that read backwards:

- **A broken trail is dropped whole, never skipped.** A crumb that does not START where the
  character is standing means something else moved it — a teleport, a knockback, a room
  change — and the crumbs below it are no better connected than that one.
- **It stops the moment the route reappears.** The goal is to leave the pocket, not to undo
  the journey, so `until` is asked after every crumb.
- **A refused reverse step ends the retreat and says so.** It is the same validator, so a
  step it will not authorise is not forced; the walk then fails honestly, carrying
  `retreated`, rather than silently.
- **It runs once per walk.** Undoing the trail twice unwinds the journey.

`node tools/m59-breadcrumb-test.mjs` (32) pins all of it against a scripted validator —
including the one-way ledge, which is the case that must stop rather than teleport.

**THE BAKE IS LOCAL AND THE SERVER IS NOT.** The map is generated from a source tree here;
`prod` is somebody else's machine and can be patched on a Tuesday without telling us. Two
consequences the design turns on:

- **A stale map is a WARNING at startup, not a refusal.** It used to `return 1` — no
  broker at all. But the per-move validator already fails closed one room at a time,
  against the server's own announced security value, so refusing to start adds no safety
  and enormous blast radius: a map that drifted in four rooms would cost twenty-one
  characters, every room, and everything that is not movement. `--require-map` (or
  `M59_REQUIRE_MAP=1`) restores the refusal for a machine that should not run a fleet it
  cannot fully validate. It is opt-in because the failure it prevents is smaller than the
  one it causes.
- **Drift is recorded and reported, not merely refused.** Every room whose live security
  disagrees with the bake is written down and surfaced on `/health` as `geometry_drift`
  and on `m59-service.mjs status`. A refusal says a character did not walk; the record is
  what says the WORLD changed, which is the half anyone can act on. Refresh with
  `node tools/setup.mjs server`.

**A LIVE ROOM ANIMATION BLOCKS MOVEMENT, AND THE BLOCK HAS TO EXPIRE.** `BP_SECTOR_MOVE`
and the two collision-bearing `BP_CHANGE_TEXTURE` forms set `room.collisionInvalidated`,
because the stock client mutates its in-memory BSP on those packets and we cannot. The
refusal is right. **Refusing for ever is a cage**: the flag is cleared in exactly one
place — `BP_PLAYER`, which arrives on a ROOM CHANGE — and changing rooms requires the
movement the flag refuses. Any room that animates a sector traps whoever is standing in
it until a restart, a death or a teleport.

That is not hypothetical: within ten minutes of shipping it, Bunsen and Rizzo were held in
North Barloque and Scooter in room 589, each reporting `could not reach the bank` six times
over. So the record carries `until` (`M59_COLLISION_ANIMATION_MS`, 8s) and the check honours
it — while a record with **no** `until` still blocks, because "we do not know when this ends"
is not "it has ended".

Two things to know before editing that path:

- **`validateFineTarget` and `queueValidatedMove` are LIFTED OUT OF `m59-broker.mjs` BY
  TEXT and evaluated** by `m59-collision-test.mjs`, because the broker cannot be imported
  without taking the fleet lock. So **any module-scope symbol either of them calls must be
  declared in that test's `dependencies` map** — a free identifier that is fine at runtime
  is a `ReferenceError` in the test, which is how this was caught. `validateFineTarget`
  stays PURE and returns its evidence; the caller writes it down.
- **The map costs real memory.** Measured on this machine: 26.8 MB on disk, **5.6 s and
  ~399 MB RSS** to load and validate 264/264 rooms at broker start. The PR that introduced
  it measured 3.2 s and 303 MB elsewhere, so budget for the machine rather than the number.

`node tools/m59-collision-test.mjs` (153) pins it, and **10 of those skip without the raw
`.roo` files** — set `M59_ROO_DIR` (or `M59_ROOT`) to a tree containing `resource/rooms`
or the suite quietly reports 137 and calls it a pass.

**AND ALL 153 OF THOSE ASSERTIONS ARE POSITIVE, WHICH MEANS THE SUITE PASSES CLEANLY ON THE
DAY THE WALLS STOP WORKING.** Brownestone's doorway, the Limping Toad's half-wall, Icky,
Farol, Ukgoth, Cor Noth, the Temple, the Fey precision cases — every one of them asserts
that a legitimate move REMAINS USABLE. That is the right thing to protect and it is half a
contract: a bake exists to REFUSE, and nothing was testing the refusing.
`node tools/m59-impossible-test.mjs` (126) is the other polarity — checked-in fine traces
across the King's Way, both Cragged Mountains, the Twisted Wood and its western border,
Ukgoth, the Sentinel, the Icky Cave and the four floors of Castle Victoria, each asserting
a refusal AND naming the wall index that refused it, so "still refused, for a completely
different reason" cannot pass as unchanged. It carries **controls in the same rooms out of
the same bake**, because a suite that only asserts refusals passes perfectly when
everything is refused, which is the fleet standing still. And **observation cannot be the
oracle here**: players legitimately appear to phase through walls from another client's
view — that is lag compensation — so "I watched it happen" proves nothing about legality.
Assert against our own validator, which is the only thing this repository controls.


## The fine grid is the reality; a square is a summary

The coarse grid has one answer per square: walkable or not, and one floor height. That is a
fine index and a poor map, and on the ground this fleet keeps failing on it is simply false.

Measured in room 579, An ancient place, its origin forgotten:

| square | what the coarse grid says | what is actually there |
|---|---|---|
| `r40c52` | `walkable: true` | **no floor at its centre.** 21 of 49 sampled interior points are standable; the middle is not one of them |
| `r38c30` | `walkable: false` | a sliver at 8000 you deliberately jump onto — 14 of 49 points |
| `r40c33` | one height | spans **3520 to 10880** — the valley floor and the high ledge, in one square |
| `r47c40` | one height | a ramp, 7600 to 10752 |

Three failures in one day came from forgetting this, and they look nothing alike:

1. **A walker aimed at square centres stepped off the ledge.** `walk_to` takes col/row and
   aims at the middle, which is right in a room and is the drop on a ledge. A character
   walked thirteen waypoints of the Ancient Place climb and then walked into the air.
   `walk_to` now takes fine `x`/`y` for exactly this.
2. **A jump finder could not see the first jump.** Searching for cross-region hops on the
   coarse grid cannot find `r40c33` → `r40c32`, because both the take-off and the landing are
   inside squares the grid gives a single height to. The whole jump is sub-square.
3. **A height profile read off single fine points swung by 7000 units.** One unit either side
   of a ledge edge is a different sector, so sampling the exact point a client asked to move
   to reports the valley as often as the ledge. A body has width; sample its footprint, or do
   not report heights at all.

The rule that follows: **squares are for talking to humans and for indexing the bake. Fine
coordinates are for deciding anything.** Where to stand, whether a step lands, whether a jump
clears, how high something is — ask the BSP at fine resolution, through `leafAtClient` and
`floorBaseAtClient`, not `walkable(row, col)`.

And the corollary that made the Ancient Place climb solvable at all: **a fall is a wall.** A
ledge is not something to detect — it is what REMAINS when descending is forbidden. Running a
never-descend closure from the bottom of the climb reduced 1,660 walkable squares to a
41-square ribbon and reproduced a route the operator had walked, to an average of 0.79 squares
across nineteen recorded positions. The operator's phrase for it is the right one: these are
all just constraints in the bot's head.

## A rule the game does not have deletes ground, and the ground it deletes is a corridor

`_occupiable` — the predicate under `standPoint`, and therefore under everything the router
and the mover agree about — required a sector to be **taller than the player** before a body
could stand in it: `ceiling - floor >= PLAYER_HEIGHT` (768). Meridian 59 has no such rule.

The client tests height in exactly one place, at a wall crossing, and only when the wall
carries an above texture (`clientd3d/move.c:551`):

```c
(sidedef->above_bmap == NULL ||
 (sidedef->above_bmap != NULL && wall->z2 - z >= player.height))
```

That is the wall's upper edge against the player's **feet**. Nothing in the client, and
nothing server-side — `UserMove` bypasses `ReqSomethingMoved` — ever asks whether a body fits
under the ceiling it is standing beneath. `canCrossWall` already implements the real rule
faithfully, gating on `!sd.aboveType`; the standing test was a second, invented one.

**What it cost: the 52 -> 110 and 2 -> 110 legs, permanently.** Room 108's jump take-off at
`r29c43` is entered by a sewer pipe at col 47, rows 35-42 — eight squares of dead-flat floor,
961 of 961 fine points standable at one uniform height, with 704 units of headroom. All eight
were refused, `standPoint` returned null for every one, and the only way in vanished. The
take-off was stranded on a 12-square island no anchor reached, the bake wrote *"no baked line
to the anchor 21,37"* 91 times (`row,col`, or `r21c37`), and those two legs never completed
once in any run. The jump itself was never the problem: placed on the ledge,
`m59-jumptest.mjs` clears it 3 for 3.

Removing the invented rule returns 1.15% of the world — 3961 squares over 74 rooms — and
joins the take-off to room 108's body (578 -> 604 squares, 66 fragmented regions -> 29).

**HEIGHT DOES NOT SORT WALKABLE FROM UNWALKABLE, which is why no threshold is the answer.**
The rule was introduced on one counter-example: The Queen's Way `r22c10`, 512 units of headroom,
found on inspection to be the inside of a locked tower. But the distribution under 768 is a
continuum, and most of it is ground people walk on daily — the General Store of Jasper is
672, East Ende is 640 across 354 squares, The Hungry Vaults 592 across 308. There is no
number that keeps the tower out and lets the shop in.

**ENCLOSURE is what separates them, and the trace already decides enclosure.** Under the
corrected predicate the locked tower is a *sealed one-square region*: nothing steps into it,
because the walls around it are not crossable. An isolated pocket no route reaches costs bake
time. A deleted corridor costs a leg that can never run. That asymmetry is the whole argument
for `standable`'s stated posture — permissive here, because the trace is the real gate.

Filler sectors are still refused: the room compiler emits solid space outside the room with
`ceilingHeight` equal to `floorHeight`, and `ceiling - floor > 0` excludes all 3655 of them.

**A predicate change invalidates every baked step mask**, and the manifest cannot see it —
it hashes geometry, so a stale table verifies perfectly while encoding the wrong doors. That
is what `STEP_MASK_VERSION` is for; this change took it to **6**. Until the rebake lands the
router degrades to coarse-grid planning, which is *more* permissive, not less: the routing
suite's room 27 fixture starts offering the stranded 2500 boundary. Rebake before reading any
routing result.

## A slide that stops on the far side of a wall is not a landing (`STEP_MASK_VERSION` 7)

`_traceMoverStep` accepts a step when the slide ends inside the destination square at a
compatible height. The NEXT step is then planned from that square's stand point — not from
where the body stopped. When the two are on opposite sides of a wall, the mask holds two
legal-looking steps that cross it. Marion (200), 2026-09-30: the crypt yard's thin raised wall
(2240 on 1600) runs diagonally through r85c23's centre; r85c24 -> r85c23 slid along it and
stopped on the east side, r85c23 -> r84c22 went west from the stand point, and every baked
route to the crypt door (r80c15) crossed there. Characters ground against it at r85c23. The
locked crypt gate at r71.25 was crossed the same way.

So a deflected step now lands only if the body, from where it stopped, can reach every
square the stand point steps to STRAIGHT next — directly, or in two steps walked from where
the first one really leaves it (`_strandedByLanding`). Three exemptions keep it from eating
real ground, and each was measured doing so without one:

- **A stand point on a wall decides nothing** (`_standOnBoundary`: within a unit of a solid
  wall or of a wall between floors more than a step apart). Walls run on the half-square
  lattice and stand points are centres, so this is common, and the trace lets such a point
  leave its wall on either side. Without the exemption the Sewers of Jasper's pipe (377, whose
  squares' centres are its east wall) was cut off with 360 of 463 squares, and the Cragged
  Mountains' north pocket from its own King's Way exit.
- **A door square**: the body leaves the room on arrival anywhere in it. Locked doors
  (`ROOM_LOCKED_DOOR`, Marion's gate) are ordinary ground (`exitSquaresOf`).
- **Slides from the stand point do not count** as things it can do — only straight steps.

Where a wall runs through centres and the wrong side matters, the square gets a **declared
stand point** on its own side: `substrate/m59-standpoints.json`, keyed by `.roo`, read by
`standPoint` and therefore by the planner and the mover alike. Marion's r85c23, r86c22 and
r87c21 are the yard's. The same file opens the yard's real entrance: a half-square gap at
r88.5–r89.0 between the wall's end cap and the room's south boundary, passable by a 248-radius
body only at r88.75 (±8 units). No square-centre step can thread it; r88c20 and r88c21 now
stand on that line, and 62,58 -> 80,15 goes round through r88 in 47 steps.

**Finding them is a tool now: `m59-spawnreach.mjs`.** The Icky Cave's "trench" (27, r35c46-r35c48) was the same
shape the other way round: the ledge edge (wall 1032) runs along y = 35328, the centre line of row 35, so every centre
in that run stood on the edge and was pinned west and north, while the operator's client walked out of those squares a
dozen times in one evening along their south half. The tool reads every room's `plGenerators` from the kod
(`--extract`, cached in `substrate/m59-generators.json`), finds the room's home (the strongly connected region
holding most exits), and reports each spawn point that is off it and every TRAP region (reachable, no way back) -- a
region holding its own exit is another part of the room and is not counted. For each problem square it tries walk-log
positions (`--walks <dir> --walk-room <objId>:<room>`) and a 9x9 lattice as the stand point, re-traces every step
with `_traceMoverStep`, keeps the point that opens the most steps out, applies a region's points together and calls
the region VERIFIED only if it then joins home both ways. `--room <n> --write` records verified points here, with
the evidence in `why`; then `m59-routebake.mjs --rooms <n>` AND `m59-doorbake.mjs --room <n> --risk --write`:
**routebake drops the room's door-state variants**, and room 27 lost its Dispel Illusion state (the west exit to 2500)
that way until doorbake put it back -- four suites caught it. The first sweep: 60 of 111 spawn rooms have a spawn
point off home or a trap region; the Ko'catan jungle rooms carry most of the fixable traps (2121 20 of 20, 2125 13 of
13, 2113 9 of 11, 2122 8 of 8). Only room 27 has been written. `m59-spawnreach-test.mjs` (7) pins it.

**A `no_floor` spawn point is not a stand-point fault.** The five orc-cave rooms (2501-2508) put most of their
generators on squares this map calls solid, as written and with row and col swapped; their `.roo` and kod disagree
about the grid, and nothing here fixes that.

Measured over all 264 rooms against v6: 10,856 of 2,358,606 steps go (-0.46%, 155 rooms). From
the rooms' arrival points, reachable squares fall 249,239 -> 247,354, and a body-radius flood on
a 128-unit lattice from the same arrivals walks into **none** of the 1,410 interior squares
that went. The arrival-to-exit pairs that went (21 of 3,304; Marion gains 5) are Castle Victoria's sealed chamber
(38, left by its own door, 8,32 -> 10,32), Konima's Ascension's sealed door room (2505, reached
only by arriving in it) and one first-offered north-edge square in 2134 whose neighbours still
serve the exit. Ukgoth's gutter (599, r51c17) now reaches 589 and not 598 — the operator's
account in `substrate/m59-gutters.json`; the 598 route crossed the rail from r46c20 to r50c22.

**Compare a rebake against a fresh bake of the base, never against the committed table.** On
review (2026-09-30) this change read as 948 lost routes in 29 rooms, East Jasper's r52c26 among
them with zero. The committed v6 table was a stitched partial (`complete: false`) from older bake
code: 787 of those "losses" were the stale table's, most of them routes over undeclared
three-square jumps that current code no longer stores at all (574 in Ko'catan, 2009, alone). Against `origin/main` rebaked fully, the change costs 161 anchor routes and
170 reach pairs in 14 rooms and gains 39 and 45; at the level that matters, **exit to exit**, it
loses only Castle Victoria's trapdoor chamber (38: `go:41` to 2, 39 and 40, which were walks
through the north and east walls — the chamber is left by its own door, `sameRoomDoorPlan`), the
Winding Caverns' locked door (826: behind a solid two-sided wall at c41.33) and one reach pair in
Konima's Ascension (2505: through a closed zero-height door slab at c62.4–c62.6 that no door
variant opens), and gains Marion's crypt door and one pair in 2506. **East Jasper's r52c26 is not
the arrival from West Jasper**: those stairs land at r51c28, inside the stair tunnel, whose reach
is unchanged. r52c26 is the tunnel's other listed stair square, in a sealed yard on the outside
of the tunnel's diagonal wall, and every v6 route out of it went r51c26 -> r51c27 through that
wall. `m59-routing-test.mjs` pins both halves.

A body-walk that follows the body's own landing point (not the stand point) from every arrival
finds the rule's one real cost: in a room whose stand points sit in a filler sector — Faronath's
shape, where the filler is the same sector number as a piece of the playable ground, so
`m59-void-sectors.json` cannot declare it — the corridor's squares become unenterable. A Dark,
Humid Cavern (2110) is the case: 113 of 180 stand points in sector 1, reach from its one anchor
158 -> 1. No exit in the map leads into 2110. Elsewhere the squares a body stands in and the mask
now refuses are one-square slivers on the far side of a wall (1–9 per room), which lead nowhere
the stand point's side does not.

**Rebake after landing this**: `node tools/m59-routebake.mjs --jobs 8`, then
`node tools/m59-doorbake.mjs --write` (the variants are dropped when the predicate version
moves), then `node tools/m59-doorstate-test.mjs` and `npm run test:movement`.

## The bag of tricks for traffic, and the one that was missing

When something is standing in the way, the walker has a ladder: wait a lap (six laps if it
is a player -- see `QUEUE_PATIENCE`), then `sidestepAround` tries the squares either side,
then under fire it backs up to make the body follow, then it marks the square taken and
replans. A separate trick, `needle_backoff`, handles a *doorway* that publishes a single
staging square.

**Every rung of that ladder thinks in SQUARES, and that is why a one-square corridor was
unsolvable.** There is no side square. So the walk fell through to writing the square off,
and A* was asked for a route through a corridor with a hole punched in it.

`tools/fixtures/sewers-108-row27.json` is seventy seconds of the failure, recorded: six
giant rats one per square centre on row 27 of the Sewers, one square apart, that **never
moved**, while three characters oscillated in the gaps and not one of them got past.

The arithmetic says they should have. Taken from the recording, in wire units:

| | |
|---|---|
| corridor floor | y 1728 .. 1792 — 64 units, exactly one square |
| a body fits between the walls | y 1743.5 .. 1776.5 (`PLAYER_RADIUS` 15.5 off each) |
| a rat sits at | y 1760, blocking within `MIN_NOMOVEON` = 16 |
| so a pass needs | y ≤ 1744 **or** y ≥ 1776 |

Each window is **half a unit wide**, and the wire carries integers — so there is **exactly
one aim point on each side: 1744 and 1776**. The square's own centre is not one of them,
and the square centre is what the walker aims at. That is the seventy seconds.

**So the trick is: the pass is not a different square, it is a different fine `y` inside the
same one.** `lanePastBodies` (in `m59-roo.mjs`, shared with the fall lane so there is one
answer rather than two) shifts the step sideways, nearest offset first, keeping a lane only
if both ends still have floor. `Session.laneAroundBody` applies it to an ordinary step, once
per blocked square, *before* the square is written off; a refused lane costs one step and
falls through to the old recovery. The tactic is recorded as `body_lane`.

`node tools/m59-lane-test.mjs` pins all of it against the recording, including that the
straight line through the rats is refused and that cols 39-41 really are one square wide on
the baked map.

**What it is not.** It does not help when the corridor is genuinely narrower than a body,
and it is an aim rather than a promise — `_traceMoverStep` still decides whether the step
lands. It also does nothing about a body that is *hitting* you: that is `underFire`, and the
answer there is still to move, not to thread.

**AND THE LADDER ASSUMES THE BODY IS GOING SOMEWHERE.** Queue, sidestep, lane and perp walk all
wait for, or slip past, a blocker that is itself travelling. An IDLE body in a one-lane passage is
neither: there is no side, no lane, and it never leaves. East Jasper (350), 2026-10-16: the stairs
from West Jasper land at r51c28, inside a tunnel (r51c27..c34) that is the only way between the two
halves of the town, and `nearestSafeSpot` scored that square the room's best wall — `can_reach_you`
is zero anywhere in a pipe. So idle characters settled INTO the tunnel to rest, and Fozzie stood
behind Scooter there for forty-five minutes. `tools/m59-thoroughfare.mjs` is the fix, in two halves:
a square is a **choke** when its open neighbours cannot reach one another within three squares
without passing through it; resting (`restingSquare`) skips chokes (`avoidChokes`, combat walls
unchanged), and an idle keeper standing in one with another player within two squares walks out to
open ground away from them (`Autopilot.makeWay`, tactic `make_way`). `m59-thoroughfare-test.mjs`.

## FIVE SOURCES OF "AN EXIT", AND ONE VIEW THAT UNIONS THEM

```bash
node tools/m59-exits.mjs 48            # every way in and out of one room, with provenance
node tools/m59-exits.mjs 48 --json     # the same, for a script
node tools/m59-exits.mjs --orphans     # every room no route can end at, and where to look
node tools/m59-exits-test.mjs          # 64, offline
```

There is no single file that says how a room connects. There are five, and until 2026-09-10
**every tool that asked "what arrives here?" asked a different subset of them**:

| source | what it holds | who was reading it |
|---|---|---|
| `edgeExits` / `goExits` in the bake | the declared doors | everybody |
| `inferredExits` (the reverse table) | the far room declares an edge in and this one does not | the router |
| `substrate/m59-codeexits.json` | kod triggers — a room class hands you to a neighbour when you walk onto a region of floor | the router, and nothing else |
| `substrate/m59-falljumps.json` | intra-room affordances a person has made | the mover |
| `substrate/hoptests.json` | what has actually been crossed, and how often | the ledgers |
| a door in the bake with `to: -1` | a declared door whose DESTINATION the bake could not resolve — 362 of them, in 50 rooms | nobody, and it was counted as an ordinary exit |

**What that cost.** `m59-exitreport.mjs` printed `NOTHING IN THE WORLD GRAPH ARRIVES HERE`
about room 48, the Temple of Shal'ille — a room the router was planning fifteen-hop journeys
into — because the temple's only two ways in are triggers and that tool scanned declared exits
alone. The sentence even offered the right explanation in its second clause ("this room is
entered by a trigger or not at all") while making a false claim in its first: the triggers
ARE in the graph the router plans on.

`tools/m59-exits.mjs` is the union, and every entry carries **where the claim came from** and
**what the ledger has measured at that boundary**. Two things fell out of it the day it was
written, neither of which any single source could show:

- **A trigger knows exactly where you land** (`arrive: {row, col}`), which is a better answer
  than a door gives — an edge exit's arrival square is inferred from the boundary. So the exit
  report now answers "which doors can I take from where I landed" in a trigger-entered room
  without `--at`, which used to be the only form that worked there.

- **A kod `OR` was stored in a shape half the readers got wrong** — and, corrected the same day,
  **the defect was in the SENTENCE and not in the world.** The kod condition for the temple is
  `((new_row = 17) or (new_row = 18)) and (new_col = 12)`. The file stored those three as a flat
  list, and `inRegion` in [`tools/m59-codeexits.mjs`](../tools/m59-codeexits.mjs) has always read
  same-axis equalities as ALTERNATIVES — with the reason in its own comment, and it is the
  evaluator `World.exits()` uses to find the square to stand on. **So the trigger worked.** What
  was wrong is that THREE separate places that PRINTED a predicate joined the whole list with
  `and`, describing the two-square doorway as `row == 17 and row == 18 and col == 12`: an
  impossibility, about a crossing the fleet was making. The unified view's first version made it
  four readers, and went further — it called six of twenty-four triggers dead.

  **A description that contradicts the evaluator is worse than no description**, because it sends
  the reader hunting a defect in the world instead of in the sentence. That is this repository's
  own axiom ("'unreachable' is a fact about the file, not about the world") arriving as a fact about
  a predicate rather than a jump. So:

  - `m59-codeexits.mjs` **owns the predicate language** — parse, evaluate (`inRegion`), render
    (`describeWhen`), and judge (`deadWhen`, `ambiguousWhen`). `m59-map.mjs`, `m59-world.mjs` and
    the unified view all ask it. A renderer of its own is how three copies drifted apart.
  - **Deadness is MEASURED, not inferred**: `deadWhen` asks `inRegion` whether any square of a
    room that size satisfies the predicate. It therefore cannot disagree with the mover, and it
    catches the case a syntactic checker misses — inequalities on one axis DO conjoin, so
    `row < 5 and row > 9` is a region nothing can be in.
  - **The flat shape is reported as AMBIGUOUS**, which is a defect in the data and not in the
    world: `ambiguousWhen` names both readings and the shape to write instead. `values: [17, 18]`
    is that shape, and all six entries now use it.
  - **`satisfies` had to learn `values` in the same commit that wrote it into the data.** It did
    not, for about an hour: `v === c.value` against an absent `value` is false for every square,
    so `World.exits()` would have found no square to stand on for six LIVE triggers — including
    room 6 into the temple — and the mover would have refused before sending a packet. Writing a
    new shape into a data file without teaching the evaluator is the same class of failure as
    the one above, pointed the other way.
### THE 25 ROOMS NOTHING ARRIVES AT ARE MOSTLY ONE BUG, AND IT IS NOT A MISSING TRIGGER

`node tools/m59-exits.mjs --orphans` is the work list. 25 of 264 rooms have nothing arriving in
any source, so no route the mover could take ends in one — and **17 of them have a way OUT**,
which is evidence a person got in.

The first version of that list said "the missing affordance is a trigger nobody has written down",
and that was a guess dressed as advice. **A door is two-sided**, so the place to look is the room
an orphan LEAVES into — and those rooms are full of doors the bake could not resolve:

```
  351  Old Granary          leaves by d->382   <- look in 382 (15 unresolved door(s))
  352  Icehouse             leaves by d->382   <- look in 382
  ... twelve more, all of them leaving into West Jasper
   42  Chamber of the Forgotten Heroes  d->850  <- look in 850 (5 unresolved door(s))
  203  The home of the elder            d->200  <- look in 200 (4 unresolved door(s))
```

West Jasper (382) declares 33 ways out and **15 of them are `{ to: -1, locked: true }`** — the
bake's marker for a door whose destination it could not work out. Fourteen orphan buildings leave
into 382. That is the same fifteen doors seen from the other side, and it means the fix is
resolving 362 door destinations rather than hand-writing seventeen triggers that may not exist.

So `unresolved` is now its own exit kind in the view (`isUnresolved`), because counted as
`declared` it made rooms look better connected than they are, and `inboundVerdict` names the
neighbour and the door count in its refusal. **A room with no way out either gets the other
advice**, since there is no door to resolve — 1, 3, 43, 901, 902, 903, 9000 and 9001 are rooms the
bake knows the shape of and nothing else, and none of that is evidence of anything until somebody
stands in one.

### `mayArrive()` — and why BOTH the broker and fleetScript ask it

`inboundVerdict(map, room)` answers "is there any way in at all, and what did you consult?",
and `mayArrive(map, room, { waiver })` is the decision built on it. **The router's BFS expands
exactly the same three sources the verdict unions**, so `nothing_arrives` is not an opinion about
the world — it is the statement that no route the mover could take ends at that room, from
anywhere, ever. Asserted across the whole map in the test rather than argued: every room the
verdict refuses, `findPath` refuses too. 25 of 264 rooms are in that state.

That equivalence is what makes it safe to refuse on, and both callers do:

- **fleetScript** — guarantee 15 (`reachable`), refused in `compiledWalk` *before* the attempt
  loop and before `healToFloor` can spend two minutes resting a body for a journey that could
  never have ended anywhere. What it replaces: a walk to room 351 taking three attempts and the
  whole 490s budget to discover the same fact three times, logging `router gave no hops` —
  which reads as a bad route rather than as an unroutable destination.
- **the broker** — `KeeperProxy._arrivalGate`, asked before the health gate, against the
  `worldMap` the broker is already holding rather than a second copy. `despite_unreachable:
  { reason }` is the waiver.

Same arrangement as [`tools/m59-travelgate.mjs`](../tools/m59-travelgate.mjs) and for the same
reason: that one decides for the **body** (is it well enough to set out), this one for the
**destination**. The operator's rule is that "the way an LLM responds to 'send Statler to Marion'
needs to be fundamentally the same as the way the localhost:3000 field command sends units to
Marion" — and a gate only one caller consults is a gate the other walks past.

**AND IT IS STILL A FACT ABOUT THE FILE.** Seventeen of those 25 rooms have a way OUT, and a
room a person can leave is a room a person got into. So the refusal names the file to add the
missing trigger to, never says the place cannot be reached, and always offers the waiver —
because the errand that FINDS the missing affordance has to be able to aim at the room nothing
arrives at. A gate that stopped that would be the thing preventing the world model from
improving. See also the standing rule in [`CLAUDE.md`](../CLAUDE.md):
"'unreachable' is a fact about `substrate/m59-falljumps.json`, not about the world."

## Exits, reach and the safe wall

- **EXITS ARE NOT DOORS, AND THEY ARE NOT 1:1.** Walking from room A to room B through
  an edge does NOT put you where the return trip starts. You arrive somewhere in B, and
  the edge back to A can be a long way from there — often most of a room away. There is
  no turning round and stepping back through the way you came.

  This breaks the intuition every routing bug in this repo has been debugged with. A
  route that worked outbound failing on the return leg is the NORMAL case, not evidence
  of a one-way door, a broken boundary, or an unmapped region. `no floor anywhere on the
  <dir> boundary` in particular means only that the boundary column the router chose has
  no standable square — the connection can still be perfectly traversable by walking to
  where the real exit actually is.

  Do not conclude "unidirectional travel" or "sealed area" from a failed return trip.
  The map graph records that A and B connect; it does not record that the two ends are
  in the same place, and they usually are not.

- **AN EXIT REFUSAL IS NOT PROOF THAT THE EXIT REFUSED.** Resting sets `PFLAG_NO_MOVE`, so
  a seated character can fail every ordinary approach step without ever sending the one
  off-map packet that asks the server to cross a declared edge. `Session.leaveVia` therefore
  stands before rail boarding or any other approach movement. The failure record keeps
  `stage` (`walk` or `edge`) and `crossing_packet_sent`; only `stage: edge` with
  `crossing_packet_sent: true` means the crossing packet was actually sent.

  When the bounded candidate budget is spent, `leaveViaAny` returns
  `outcome: exit_candidates_exhausted` with separate `attempts`, `tried`, and `skipped`.
  Travel may block that exact directed hop (`from>to`) for the rest of the current journey.
  It never persists a declared edge as bad, and it never blocks the destination room as a
  whole. If the router has no strict alternative and offers the same exhausted hop again,
  travel stops before another boundary walk with
  `outcome: route_progressing_exits_exhausted`. That is a bounded executor result, not a
  claim that the map has no door.


- **A BODY IN THE WAY IS NOT A WALL, AND IT IS NOT A CLEARANCE EITHER — IT IS A SLIDE.**
  `clientd3d/move.c:666-697` is the whole rule, and three separate models of it shipped here
  before anyone read it. Walls are swept by `FindIntersection`; **objects are tested only at the
  ENDPOINT of a move**. You may END inside the exclusion zone provided you are farther from the
  obstacle than you were (`"Allowed to move away from object"`). And when a move really is
  refused, the client does not refuse it — it **clamps one coordinate to the obstacle's centre
  plus or minus `MIN_NOMOVEON`, re-checks the walls, and returns `MOVE_CHANGED`**. X in
  preference to Y, which is not symmetric.

  Three consequences, each of which cost a session:

  - **`MIN_NOMOVEON` is 16 kod and it is ONE exclusion zone, not two player radii.**
    `PLAYER_RADIUS` (15.5 kod) is the WALL rule and a different question. Adding them gave 32,
    double the truth, and made a corridor the operator had walked by hand read as impassable.
  - **"The line must stay 16 clear of every body" is an invention.** It is not in the client and
    it refuses crossings the game allows. Two bodies 25.3 apart cannot both be cleared by 16, so
    that rule calls the gap shut; the gap is crossed by twelve consecutive legal slides, and was
    walked on the live server with the stock client while recording.
  - **The approach heading decides it.** The slide clamps toward whichever side of the obstacle
    the attempt landed on, so a body arriving four units too far west grinds up the near face for
    ever while one four units east goes through. There is no clearance number that expresses
    this; ask `bodyWalkArrives`, which walks the leg the way the client walks it.

  `resolveBodyMove` and `bodyWalkArrives` in `m59-game.mjs` are the transcription, and
  `m59-collision-test.mjs` pins each line of it against the case that caught it.

- **"ONE SQUARE WIDE" IS A STATEMENT ABOUT THE COARSE GRID AND USUALLY NOT ABOUT THE FLOOR.**
  The Western border of the Twisted Wood pinches to row 29 alone at columns 44-46 — on
  `geo.walkable`. The .roo underneath is **82 to 110 fine units** across those columns against a
  square's 64, and at column 46 that is nearly two squares of floor the byte grid does not
  mention. A search confined to the coarse row therefore misses lanes that exist, which is
  exactly the failure the capitalised rule at the top of this file warns about, made by a file
  that quotes it. Use squares to index the bake; ask the BSP where the floor is.
- **MELEE REACH IS A DISC OF RADIUS 2–3 SQUARES, AND FINE COORDINATES DO NOT EXIST TO IT.**
  Both sides run the same test: `SquaredDistanceTo <= GetAttackRange^2`, where the
  distance is `(piRow-row)^2 + (piCol-col)^2` on **square** coordinates
  (`nomoveon.kod:121`) and the range is `Bound(2 + viDifficulty/6, 2, 3)` for a monster
  (`monster.kod:1682`) or 2–3 by weapon type for us (`weapon.kod:52`). So up to 28
  squares can hit you, not the 8 that touch you.

  `piFine_row`/`piFine_col` exist on every object and **nothing about being hit reads
  them** — the only consumer in the whole tree is `MonsterOrient`, choosing the angle a
  monster is *drawn* facing (`monster.kod:2189`). Standing hard against a wall inside a
  square is therefore worth exactly nothing, and an earlier "hug the wall by 24 of 64
  fine units" change was inert by construction. Do not reach for sub-square positioning
  to explain a safe spot; the answer is always in the squares.

- **A SAFE WALL IS THE TWO GRIDS DISAGREEING, AND THAT IS MEASURABLE RATHER THAN POETIC.**
  This started as an operator's hunch — that safe spots turn up exactly where the coarse
  walkable grid and the client's BSP disagree — and the recorded book bears it out.

  "Disagree" means: the one-byte-a-square grid offers a neighbour that
  `traceFineMoveClient` refuses. Measured across every tested square in
  `substrate/m59-safespots.json`:

  | | at a disagreeing square |
  |---|---|
  | squares that HELD | **44.0%** (405/920) |
  | squares that FAILED | 34.5% (688/1997) |
  | ordinary floor, same rooms | **23.9%** (3249/13594) |

  And it is dose-responsive, which is what makes it a mechanism rather than a coincidence
  — by how many of the grid's neighbours the BSP refuses:

  | refused | held |
  |---|---|
  | 0 | 28.2% (515/1824) |
  | 1 | 26.6% (175/657) |
  | 2 | 49.1% (141/287) |
  | 3 | 55.2% (58/105) |
  | 4+ | **70.5% (31/44)** |

  Not a room-level confound: comparing high- against low-disagreement squares WITHIN each
  room, 12 rooms favour it, 3 go against and 2 tie.

  **The mechanism is the asymmetry below, seen from the other side.** A square the BSP
  hems in is a square whose lines to the surrounding floor are broken — and it is exactly
  those lines that `Room.LineOfSight` tests for the monster and nothing tests for us. The
  disagreement and the safe wall are one geometric fact.

  Two things follow. A safe spot is **predictable from geometry** rather than only
  discoverable by standing somewhere and being hit for it, which is what the book pays for
  today. And the routing fragmentation those same disagreements cause is mostly harmless —
  it is tiny dead corners, not severed halves of a room — so it is a poor reason to refuse
  a route and a good reason to rank a wall.

- **The safe wall is an asymmetry in who checks line of sight.** `Monster.CanReach`
  calls `Room.LineOfSight` (`monster.kod:1782`); `Player.TargetWithinSightAndRange`
  (`player.kod:4115`) checks range and a facing cone and **never calls it**. So a square
  whose line to a patch of floor is broken, while that floor is still inside your weapon
  range, lets you hit what stands there and take nothing back. `free_shots` in
  `m59-safespots.mjs` counts exactly those. Only lich and revenant ignore walls
  (`AI_FIGHT_THROUGH_WALLS`).

  **And a blow already in the air is not the wall's fault.** Being hit is resolved on the
  server and reaches us as a packet; our arrival travels the other way. So a blow resolved
  while we were still a square short can land after we have reported standing on the spot,
  and the reading blames the square. A failure is **permanent** (`discredited()`), so one
  such reading retires a good square for ever and nothing about it looks wrong afterwards.
  `SETTLE_GRACE_MS` (250ms, `m59-autopilot.mjs`) discards any window that opens before we
  have been settled that long, measured from the LATER of "stopped moving" and "claimed
  the square". Both clocks, because the walked-in path was already covered by accident —
  `takeSafeSpot` stamps `movedAt` on arrival, so the first window is thrown out for "we
  moved" — while `steps_away === 0`, claiming a square we were already standing on, walks
  nowhere, stamps nothing, and opened a countable window the instant the hold was taken.

  The window is **discarded, not forgiven**: the same packet delay that hides a hit until
  later is what would make the square look quiet now, so a reading we will not trust for
  damage is not one we may trust for proof. And the grace is deliberately narrower than
  the round trip can be, because the asymmetry runs the other way — being wrong about a
  bad square costs a character, being wrong about a good one costs a walk to the next
  corner. `settled_ms`/`min_settled_ms` are recorded on every real failure so the width
  can be argued from the record rather than from intuition; widen it only against those.

- **A PLANNED TRIP ACCEPTS THE RISK OF DEATH, AND ABANDONING ONE IS NOT AN OPTION. THE WAY
  OUT OF AN ATTACK DURING TRAVEL IS ALWAYS THROUGH.** When a journey is planned the risk is
  taken at that moment; a character being attacked on the way does not get to reconsider it.
  It completes the journey AS FAST AS POSSIBLE WHILE BEING ATTACKED. It does not stop to
  fight, it does not turn back, and nothing else may cancel the trip on its behalf.

  This is doctrine, not an optimisation, and it is written down because the obvious-looking
  fixes all violate it. Two were tried here on one afternoon and both were reverted: giving
  the character back to its keeper when health dropped below a threshold (that ends the
  trip), and putting a timeout on the errand's calls so a "hung" leg could be retried (that
  was a fix for a hang which, on inspection, had never happened). A trip that is abandoned
  costs the character its armour money AND leaves it wherever it stopped, which is usually
  worse than the room it was walking to.

  **AND `ms_since_moved` IS ABOUT THE KEEPER, NOT THE CHARACTER — it is what made both of
  those look justified.** A post-mortem showing `doing: "stalled"` with eight minutes since
  it last moved reads exactly like a character standing still being eaten. It was not: the
  frames put that character in three different rooms over the same span. The field measures
  when the KEEPER last moved it, and during an errand the keeper is inert by design, so the
  number climbs while the errand walks. `watchdog.stood_down_for` on the same record says so
  outright, and `pass_blocked_ms` was 5.6 seconds rather than the eight minutes the other
  field implied. Read those three together or the instrument will invent a stall for you.

  What actually happened is what the doctrine describes: an errand walked a character at 1
  of 49 health through rooms holding six to nine things, and it died going through. That is
  an accepted outcome of a planned trip, not a defect to engineer around.

## A door that leads back into the room it is in

### Ground-floor combat must plan every walking leg

Castle Victoria (38) has four internal doors, with eight directional trigger
squares. Farming now consults `sameRoomDoorPlan` before combat or safe-wall
selection and executes one `crossSameRoomDoor` per pass. A chamber-to-chamber
route leaves the first chamber and enters the second; a confirmed crossing
refreshes the decision from the live position and quarry. Refused doors briefly
cool the target, while recovery and movement cancellation retain control.

The earlier square-grid observations below are insufficient for a live body.
Checking only the direct walk left subsequent door approaches and post-door
walks on the square grid. That sent targets in all four chambers toward the
northeast door at r9c32. With a live fine position, every graph leg now uses the
collision trace through `finePath`, including walks from declared landings.
Internal triggers must be reachable on their exact square; a neighbouring
square across the wall is not an approach to that side's door. The existing
square-only planning behavior remains available for callers without a live pose.

`node tools/m59-castle-chambers-test.mjs` checks all 25 ordered pairs of the
hall and four chambers, plus keeper crossing, replanning, refusal, recovery,
cancellation and confinement behavior. `m59-innerdoor-test.mjs` also protects
the basement route, exit lips and Blackstone's already-reachable landing.

**A room number is not necessarily one connected floor, and four rooms in this map are cut
in two by a wall with a door in it that the router could not see.**

`sameRoomIslandBridgePlan` has known the first half of this for a long time: Castle
Victoria's *upstairs* is one `Room` object with a solid wall down it, and a player changes
wings by going downstairs and taking the other staircase. What nothing modelled is the
shortcut the map authors wrote directly — a `go` exit whose destination room **is this
room**. `castle1.kod:88-98` declares four of them, each a pair one row either side of the
wall:

```
plExits = Cons([ 9, 32, RID_CASTLE1,  7, 32, ROTATE_NONE ])    stand south, land north
plExits = Cons([ 8, 32, RID_CASTLE1, 10, 32, ROTATE_NONE ])    stand north, land south
```

**A room graph discards a self-loop**, so no router ever planned through one. The bake was
not wrong about any of it — room 38's floor really is 23 disconnected regions, every
entrance (from 2, from 39, from 40) really does land in region 0, and the trapdoor down to
the Underbasement really is at `r4c33` in region 3. `anchorReach` answered `false` from
every square in the body, correctly: **there is no walk.** There is a door.

What that cost: `transitOk` refused room 38 for the pair `39 -> 41`, which removes the room
from the route graph entirely, so `travel(41)` reported *no route* to a basement people walk
to every day. Where a route did survive, the mover picked the trapdoor, could not reach it,
and ground against the internal wall until the job timed out. That is the crate errand's
whole failure — and it is why the fleet has never been able to work the castle's ground
floor, because every side room off that corridor is entered the same way.

**It is not a Castle Victoria fact.** Eleven rooms in this map declare a door back into
themselves, including Blackstone Keep (951) on the feast road and the Duke's Grand Ballroom
(954).

### It cannot be `leaveVia`, and the reason is in `UtilGoToSquare`

A `go` ends in `UtilGoNearSquare`, which branches on whether the destination room is the one
the body is already in (`util.kod:116`):

```
if Send(what,@GetOwner) = where     ->  Send(where,@SomethingMoved, ...)
else                                ->  Send(where,@NewHold, ...)
```

Only the second is a room change. **A same-room door takes the first branch, so no
`room-entered` ever arrives** — and `leaveVia` waits for exactly that, with a four-second
timeout. Routing an internal door through it would have called a door that worked a door
that failed, every single time.

So `crossSameRoomDoor` confirms by **position**, and confirms *loosely* on purpose: the
server does not put the body on the square the exit names. `UtilGoNearSquare` spirals
outward and takes the first square that accepts, which is the same reason CLAUDE.md says
that call never says no. Landing within two squares of the stated arrival is the door having
worked; landing where it started is the door not having fired — and a refusal
(`user_cant_go`) is a *sentence*, not an error, like everything else here.

The walk onto the square is the same shape `leaveVia` uses, and for the same reason:
`SomethingTryGo` (`room.kod:2777`) matches `piRow`/`piCol` against `plExits` with `=`. That
exact square or nothing.

### The wall is directed, and that is why one door is enough

Measured after the fix was live, by watching a character that had got in and asking the
geometry the question both ways round:

```
r1c19 -> r4c33   (stairs -> trapdoor)        no path, fine or coarse
r3c34 -> r1c19   (beside the trapdoor -> stairs)   yes, 27 steps
```

**Region 3 is raised.** You can step down off it and you cannot step up onto it — exactly
the way a fall makes a room directed in Ukgoth. So the door is needed in ONE direction, and
a planner that asked for one in both would be wrong in an expensive way: it would send a
character that can simply walk home hunting for a doorway instead. `sameRoomDoorPlan` is
asymmetric because the room is.

### Three things that are easy to get wrong here

- **Do not gate on `reachable`.** The obvious test is "every candidate says
  `reachable: false`", and `exits()` says in as many words why it is wrong: a `go` square IS
  the door tile, is a pocket by design, and is *very often* false while the door is
  perfectly usable. Ask `planSameRoomDoors`, which answers whether the body can walk to any
  of the squares and returns `null` before touching geometry for the 253 rooms that declare
  no internal door.
- **A door is not a hop.** It moved the body inside one room; the route is unchanged. Count
  it and every journey through such a room over-reports its length and spends the stumble
  budget on progress.
- **Bound the snap to the floor.** `nearestWalkable` searches until it finds *something*, so
  an unbounded snap does not fail on an unreachable target — it silently becomes a different
  square and then succeeds at going there. A doorway pocket is one or two squares from real
  floor; three is the limit.

`transitOk` now answers `null` — this module's word for "the table cannot say" — rather than
`false` for a room that declares such a door, and only for a pair the region test just
refused. The rule it is following is the one already written beside its other `null`s: **a
bake must never be the thing that makes a doorway disappear.** Every other room keeps the
hard refusal, which is what stops this resurrecting the stranded exits the bake exists to
rule out.

`node tools/m59-innerdoor-test.mjs` (34) pins the data, the plan and both refusals.

### A move order is one order, however many floors the room is (`m59-navigate.mjs`)

Everything above was in the tree, but **only combat's `bridgeToQuarry` asked it**. A plain
`walk_to` from 38's hall to chamber E got a plan with collision switched off and walked into the
wall: `movement_deviation` after 3 packets. The fine walker spent 570 packets and 289 s and
ran out of steps. `travel` ignored its `at` square everywhere except a node's meld box.

**The room connector graph** (`tools/m59-roomnav-bake.mjs` → `substrate/m59-roomnav.json`,
runtime `tools/m59-roomnav.mjs`) records which part of a room's floor every square is in, and
which connectors join the parts:

- an **internal door**: a `go` exit back into the same room;
- an **out-and-back bridge**: out to a neighbour and back by a door that lands on the other
  side. 39 has one bridge for each half, through 38.

The parts come from the baked **footing graph** (`m59-finenav`), not the step mask, because the
step mask walks 38's chamber B→D and C→E through the wall. The footing graph matched an exact
body-sized flood in 38 and 39. The book has 35 of 264 rooms and is 70 KiB. It is pinned to the
geometry manifest and to a digest of every `go` exit. It loads in under 1 ms and answers in
microseconds. A missing or stale book falls back to `sameRoomDoorPlan` /
`sameRoomIslandBridgePlan`, and never answers "none" for want of a proof.

**`Session.navigateTo({row, col[, x, y]})`** is the executor. Keeper `/action walk`, and
therefore the broker's `walk_to`, now go through it:

- **One-floor rooms are unchanged.** A room the book does not list (229 of 264) gets exactly
  the `walkTo` it always got: one map lookup, then the walk.
- **Split rooms go one connector at a time, then re-plan from the body.** A door lands within
  two squares of the square the map names, so the next plan starts from where the body
  actually is. Doors use `crossSameRoomDoor`. Bridges use `crossRoomBridge`: `leaveViaAny`
  with `exact` both ways, and the room read back after each door.
- **The last leg is the ordinary walker.** It is `walkTo`, or `walkFine` for a fine target.
- **It refuses by name** in each of these cases:
  - **`bridge_not_permitted`**: the confinement or `barredRooms` excludes the bridge's room.
  - **`bridge_not_allowed`**: the caller passed `bridge:false`, or the walk is lease-checked
    (`beforeMutation`). A lease-checked walk stays inside one room by contract.
  - **`connectors_exhausted`**: every door the plan could use has refused. A refused door is
    never tried twice in one order.
- **The reply** names the connectors crossed in `via`, and `planner` says which source
  answered: `walk`, `roomnav` or `fine-proof`.

`travel` with `at`/`arriveAt` uses the square two ways:

- **It picks the side.** The square is also `arriveNear`, so the hop into the destination
  takes the door that lands on that side.
- **It is the last leg.** Arrival in the room is still arrival, and `at.reached` reports
  whether the square was reached.

The side narrowing calls `leaveViaAny` with `exact`. Without that, the baked 38→39 anchor
(r2c19, an EAST stair) was put back at the head of a list that had just narrowed it out. On prod
up to 2026-12-10 there are 3,514 `room 38: injected 2,19 for 39` keeper log lines. Each one is an
arrival on the wrong half. `m59-narrowed-doors-test.mjs` and `m59-anchor-live-test.mjs` cover
this.

**Switches:** `M59_ROOM_NAV=off` in a keeper's environment, or keeper policy `roomNav: false`
for one character. On one order, `nav:false` gets the bare walker.

**Rebake** after a map or exit change: `node tools/m59-roomnav-bake.mjs` (1 s). `--check`
says whether the book still matches, and `--census` lists the 14 kept rooms whose entrances the
graph does not join yet. Those are rooms joined by edge-exit bridges, jumps or lifts. They are
missing-affordance candidates, not unreachable rooms.

Tests: `m59-roomnav-test.mjs` (62) covers the planner and the artifact, and
`m59-navigate-test.mjs` (27) covers the executor.

## Two rules of the road in a one-square pipe

Both from the operator, 2026-09-01, after tour 6 of the shadow fleet timed out seven legs in
the Sewers of Barloque and wrote 200 of its 321 perp-walk rows there.

**A logoff ghost has no collision, and neither does an item on the ground.** In the kod a
`LogoffGhost` is a plain `ActiveObject`, and `Object` sets `viObject_flags = 0`, which is
`MOVEON_YES`; only `NoMoveOn` and its descendants (monsters, players) set `MOVEON_NO`. The
client walks straight through both. So every body list the walker builds goes through
`blocksMovement(flags)`, which reads exactly that bit — `bodiesInSquare`, the lane and perp
finders, the tracer's obstacles, the kill-and-continue blocker. The one place that did not was
the "is the next square still occupied" test that gates the breadcrumb retreat: it counted
ANY object, so a mushroom on the next square read as a crowd that never left, and the walker
backed off three crumbs for it on every attempt. It now asks `blocksMovement` like the rest.
If a ghost ever does block a step, the test is its flags on the wire, not its class.

**Keep to the right wall for your own direction of travel.** A sewer pipe is one COARSE
square wide — 64 fine units — and a character is a disc of radius 15.5 that blocks another
at 16 between centres (`MIN_NOMOVEON`). So a pipe fits two lanes: a body two units off each
wall leaves 29 between centres, nearly twice the blocking distance. Two characters that both
aim at the square's centre line meet nose to nose and stall, which is what both recorded jams
show; two that each keep right pass like ships in the night. `keepRightAim` in
`m59-roo.mjs` is the pure rule: probe the floor along the right-hand normal of the direction
of travel — `(-uy, ux)` in the game's y-down coordinates — and its opposite, and if the floor
is no wider than a square and a half, aim `right - 15.5 - 2` along the normal from the stand
point. `aimInto` in `m59-game.mjs` takes that lane as its FIRST choice, bodies in the square
or not, whenever the tracer says the lane point is reachable and (with a body present) it
clears the body; wide floor gets no lane and the stand point is what it always was. It is
always on, because the character coming the other way is usually not visible yet when the
lane is chosen, and because a rule of the road only works when every keeper follows it;
`M59_KEEP_RIGHT=0` is the only way off. Measured on the real BSP: the sewers' row 27 and
`r59c35`, and the Flatlands' row 35 up to `c33`, are 64-wide corridors with lanes 29 apart
each way; room 537, which had 95 perp-walk rows in the same tour, has 2,450 floor squares and
no corridor at all, so its jams are bodies on open floor and this rule does not touch them.
One `keep_right` row per room per session goes to the tactics ledger, with the corridor's
width and the offset taken, so a tour says which corridors were laned without a row per step.
`m59-lane-test.mjs` pins the geometry: east keeps south, west keeps north, south keeps west,
north keeps east, the lanes clear the walls and pass each other, wide floor and a slot too
narrow to shift in both keep the stand point, and the Flatlands fixture's own floor gives a
lane each way.

What it does NOT solve: a convoy of fleet-mates all going the same way down the pipe still
queues behind its own head, and a pipe full of rats is still a pipe full of rats. Those are
the perp walk, the walker's blink ask and kill-and-continue, above.

## The exit is a wall

**Recovery override, 2026-09-14.** Health/vigor recovery, withdrawal, and a journey
paused to recover initially use `takeRecoverySpot`: no quarry, no forward-progress bonus and no
exit candidate. The nearest canonical safe wall by passable approach length wins.
Its square must be unoccupied and exclusively reservable; the route avoids currently
visible players, attackable creatures and movement-blocking objects. Unlike the wider
legacy shelter buffer, a body beside the target is not itself a refusal when a clear
route reaches it. Geometry must offer the final step too (`goalExempt: false`). A
walk-through corpse is not a blocker. This is a cached snapshot, not a guarantee that
bodies will stay still during the approach.

This intentionally gives up forward progress, shared-wall capacity and some optimistic
fine-approach opportunities to reach local recovery cover. Quarry selection runs
separately once the existing readiness gates allow combat, and binds its own closest
valid wall. Recovery never crosses an internal partition to reach a quarry's side.
`m59-recovery-refuge-test.mjs` exercises these distinctions against the movement
geometry, occupancy and cross-keeper reservations.

The [explicit survival decision follow-up](m59-survival-decisions.md) records cancellation
and its replacement. A blocked approach may select another clear refuge or the onward
exit; current shelter prioritizes logoff, reconnect, turn and recovery in place.

The forward-preview search in `shelterForwardAndMend` and the duplicate one in
`withdraw` are gone. The selector logs `taking the selected safe spot` immediately
before walking to that selected square; it does not announce a throwaway target first.
An unsuccessful recovery search does not start another forward search in `withdraw`.

The general onward-exit mechanism below remains available to callers that explicitly
request a travel-biased safe-spot search; automatic route/track shelter callbacks retain
their own route-adjacent selection. The recovery override is independent of those.

Operator, 2026-09-01. A retreat on a journey looks for the nearest safe wall; **the room's
onward exit is one of them**. Crossing a room boundary breaks every attack on you, which is
the property a wall is chosen for. What the exit lacks is a place to heal, and the **first
available wall in the next room** supplies that — nearest by distance, no forward bias, and
never the next exit, so a retreat cannot chain room to room. It is a stopover, not the
destination; the journey resumes from it.

`nearestSafeSpot` adds the onward square to its candidates with `kind: 'exit'` whenever a
journey names one (`allowExit: false` withholds it, which is what the far-side search
passes), ranked like any wall: its walk counts against it and its progress — of which it
has the most — counts for it. `takeSafeSpot` sees the kind and crosses instead of standing:
one hop on the journey's own `travel` machinery, then `takeSafeSpot` again on the far side
with `nearestOnly`. A crossing that does not happen is a refusal that says so, never a hold
on a square in another room. The walker's wall-then-blink branch checks for it too: a wall
that turned out to be the exit means the walk ends with `left_room` and nothing is cast.

**And a correction from the same day.** When the forward preference was added, "can come
back" was redefined as "can reach the exit". From a pocket that cannot reach the exit at all
that rejects every wall as one-way — reproduced offline in the Cragged Mountains from
`r30c25`: 185 of 196 walls unreachable, two eligible without an exit named, **none** with one
— and a character under attack was told "nothing in this room is more defensible than open
floor" in a room with sixteen walls on file. The rule now: a wall we can walk back from is
always eligible; reaching the exit is an ADDITION, and only that kind earns the forward
bonus. The refusal carries its counters (considered, reachable, one-way, eligible) so the
ledger cannot say "no walls" when it means "no walls from this pocket".
`m59-forward-shelter-test.mjs` pins both.

## The needle has a clock

`threadInto` is the solver `step` runs on top of `aimInto` whenever the next square holds a
body: goal points on a fine lattice, each proven by a fine-move trace and a body walk, then a
multi-leg search through staging points with a work budget of 8000 legs. The budget never
covered the direct phase — up to 256 goals, each with an entry check of up to 64 more legs —
and in a crowded room that was thousands of traces per step. Measured 2026-09-02 by the
keeper's own profiler ([`docs/m59-keeper.md`](m59-keeper.md#a-stall-names-its-own-cause)):
29 seconds in one call, and the whole of every event-loop stall that remained once the aim
search was bounded.

So the needle has a wall clock: `M59_NEEDLE_MS` (400 ms; 0 removes it) across the whole
call, honoured by the entry check through `_needleDeadline` on the session so the signature
the fixtures lift is unchanged. A needle that has not threaded in that long is a jam, and a
jam is what the walker's other tactics — lane, perp walk, kill-and-continue, the blink ask,
the retreat — are for. It answers `blocked` honestly, and a throttled `needle_budget` row
says the clock cut it.

Two smaller bounds landed with it. `aimInto`'s body-aware search orders its 225 candidates
by drift once, so the first that arrives and holds is the best and the loop stops there, and
no candidate is traced twice across its two passes; a cap on traced candidates
(`M59_AIM_TRACE_CAP`) exists but is OFF by default, because tours 9 and 10 died more with one
on and the fleet's max health was decaying at the same time, which is not a measurement.
And `World.room`, which rebuilt and scanned the rooms array on every access, is memoised on
the client's room identity.
# Preserve moving-door states when rebuilding routes

`m59-routebake.mjs` preserves a room's `stepMaskVariants` only when its new baseline
mask, dimensions, security, geometry manifest, and movement-predicate version still
match. A full or partial route rebuild must not silently close the feast entrance or
Ukgoth's moving door. When those inputs change, regenerate the variants with
`node tools/m59-doorbake.mjs --write` and run `node tools/m59-doorstate-test.mjs`.
The latter checks the committed table and proves that the open feast state joins
the entrance to the keep in both the route mask and collision geometry.

## A crossing budget of three has to buy three different squares

`leaveViaAny` spends a bounded number of walks on a boundary — `M59_EXIT_CANDIDATES`, 3 —
and then lets `travel` re-plan. The argument for the bound is measured and still holds: a
square that works works in the first try or two, and the hops that cost 5–16 minutes are the
ones that ground through 5, 6, 7, 13 and 14 squares. **But the argument assumes the tries are
different places, and for a long time they were not.**

`spreadEdges` flattens every declared crossing of a wall plus every alternate into one list,
and several of those routinely name the SAME staging square: `_computeExits` spreads its
picks `MIN_FINE_APART` along the boundary and then appends whatever is left as a tail in
distance order, so one wall yields entries 16 fine units apart — a quarter of a square.
`orderExits` sorts on `steps_away`, which is equal for all of them, and a stable sort leaves
the near-duplicates adjacent at the head of the list.

Measured against the live bake, 2026-09-07: Outskirts of Barloque → Main gate of Barloque
offers 12 candidates on 7 distinct squares, and from **58 of 60** sampled start squares the
three the budget paid for were `r31c47 r31c47 r16c47`. The Sweet Grass Prairies → Deep Forest
of Farol is worse — 4 candidates, 2 distinct squares, and all 48 sampled starts get a repeat.
The fleet's own record agrees exactly: Waldorf's crossing on 2026-09-08 reads `tried: 3` with
all three refusals at `31,48` and the one skipped candidate that same square a fourth time.
**The whole budget was one question asked three times.**

What it cost is not the walk. `exhaustedHops` is journey-scoped and never retried, so a
boundary that loses its budget is deleted from the route for the rest of the journey — and
that boundary is not shut, it passes 431 of 826 attempts. One such loss turned a 3-hop walk
to the Royal Blacksmith into a 22-leg, eight-minute tour through Jasper and back. Over the
transit book's whole window the fleet spent **252 hours inside failed crossings against 231
inside successful ones** — more time lost at doors than spent going through them.

`distinctStagesFirst` (m59-world.mjs, beside `spreadEdges` so it can be tested without
starting a broker) puts one candidate per distinct attempt at the head and the rest in a
tail. Two things about it are worth keeping:

- **The key is not the staging square.** A wide wall approached down one corridor can stage
  every crossing on one square and still offer genuinely different OPENINGS to step out
  through — 599 → 598 and 382 → 377 both do, and those are different outward packets, not a
  repeat. The line between the two is not a judgement call: `atEdgeOpening` is what
  authorises the packet and it accepts the body within one fine square of the opening on both
  axes, so two candidates are the same attempt exactly when a body satisfying one satisfies
  the other. That is the test.
- **Nothing is deleted, only reordered.** A caller with a larger budget, or one that has
  exhausted every distinct square, still reaches the duplicates, and a stale bake degrades
  rather than stranding anybody.

### And a geometry refusal at a doorway is usually a pose, not a wall

`followRail` already acts on this — "`geometry_blocked` from a square the bake calls walkable
means the BODY is in the wrong part of its own square, not that the line is wrong" — and
adding `recentreInSquare` there cut room 586's geometry refusals. The crossing path never
learned it, and the crossing is where it matters most, because a refused hop deletes an edge
rather than skipping a waypoint.

The evidence that it is position and not geometry: these refusals carry
`crossing_packet_sent: false` — the outward packet was never sent — and the same boundary
still passes 52% of the time. A wall does not pass 52% of the time; what varies is where in
the square the body came to rest.

So a `geometry_blocked` or `not_at_edge_opening` refusal raised before the packet is sent now
buys **one re-centre at the same square**, and it does not consume the budget, for the same
reason the needle wait does not: the budget counts walks to different squares, and this is
the same square with the body standing properly on it. Bounded twice — once per candidate,
and `M59_EDGE_RECENTRES` (2) for the whole crossing — because a square that will not take a
crossing from its own centre is genuinely refusing, and the caller has a wall to route around
rather than a pose to correct. A re-centre that moves nothing hands the budget slot straight
back. The tactics ledger records it as `edge_recentre`, `worked: false`, because the next
attempt is what says whether it worked.

**None of this widens the candidate SET.** `exits()` already publishes every declared crossing
and every opening — that was checked, and the claim that it collapses them is wrong. What was
collapsing was the budget.

## A boundary's retry budget has to buy different squares — and that starts where they are made

`leaveViaAny` spends a bounded three walks on a boundary (`M59_EXIT_CANDIDATES`) and then lets
`travel` re-plan, because a candidate that works works in the first try or two. **That bargain
only holds if the three tries are different places.**

`distinctStagesFirst` (`814f377`) was the first defence: it reorders near-duplicate candidates
to the tail so the budget reaches distinct squares. Reordering cannot help when **every** entry
is a duplicate, and `_computeExits` was creating exactly that. Each crossing on a wall
contributed one candidate — `nearestIn(...)`, its single nearest staging square — and on a
short wall the nearest stage for every crossing is the *same* square. Four ways through
published four copies of one.

So a crossing whose nearest stage is already spoken for now falls through to its **next**
nearest, out of its own `stages` list. It cannot invent a square, and a boundary whose
crossings already stage apart is untouched. Measured over 120 rooms / 76 edge boundaries:
boundaries offering only one staging square fell from **26 to 6**.

**Kardde's Canyon is the case it was found on, and it cost a character 22.85 hours.** Room 49
leaves north to the Main gate of Barloque (593) over a rim four squares wide, with four
crossings at fine x 1392/1424/1440/1456. From anywhere in the room body the nearest stage for
all four is `r1c21` — **and `r1c21` is the one square on that boundary the collision model
refuses**, `geometry_blocked`, raised before any packet is sent. `r1c22` crosses on the first
try. But `r1c22` was only ever offered when the body was already standing on it, because only
then was it nearest.

A failed crossing leaves the body standing on the anchor. So the first attempt walks a
character onto `r1c21` and every attempt after that starts there with nothing else to try.
Marco Polo (20 max health) did it **13,777 times over 22.85 hours**, `legs: 0` every time; the
fleet's transit books hold **5,910 refusals on that boundary and every single one is at 1,21**,
against one success in 1,183.

Measured live on the lab server, same character, same square, same server:

| `go 593` standing on | before | after |
|---|---|---|
| `r1c21` (the bake anchor) | `left: false`, `exit_candidates_exhausted`, 5 tried all `{21,1}` | **`left: true`** via `r1c22`, 3 attempts |
| `r8c12` (room body) | one square offered | **`left: true`** via `r1c22`, 3 attempts |
| `r1c19` (the far corner) | fails | **still fails** — see below |

**It is an improvement, not a cure, and the remaining case says why.** From `r1c19` the list is
`r1c20, r1c21, r2c21, r1c22` and the three-walk budget is spent before reaching the square that
works. Ordering decides which three you buy, and nothing in the model knows which square
crosses until it is tried — which is exactly what the `witness` key (observed crossings) exists
to fix, and why an observation outranks a derivation there.

**The stall was invisible the whole time.** `stuck: null`, absent from `m59-stucks.mjs`,
`backUpToUnstick` never fired — because the ROUTER is fine. It plans twelve legs happily; the
first hop's crossing is what fails. Every stall detector asks whether a route exists, and this
is the case where one does and cannot be walked.

`node tools/m59-stagespread-test.mjs` (8, offline) pins it, and skips loudly rather than
passing when a checkout has no bake.

## A rail from the stone to the door, and back — and why the two are different questions

```bash
node tools/m59-noderails.mjs bake      # every stone, every exit, both directions
node tools/m59-noderails.mjs show      # what is baked
node tools/m59-noderails.mjs check     # re-walk every baked rail against the map
node tools/m59-fineclimb.mjs --agent shadow09 --rail ancient --exit edge:578:r1c17
```

`m59-routebake.mjs` plans between exit anchors on the **square** grid, because crossing a room
is what a journey needs. Every mana stone stands on ground where that is the wrong resolution —
`r40c33` in the Ancient Place spans 3520 to 10880, the valley floor and the high ledge in one
square with one number — so the square router asked to walk the spiral staircase plans through
the valley, because that is what the square says is there. Declaring the stone as a waypoint
(`substrate/m59-waypoints.json`, which room 27 already does) buys a route only where the square
grid is telling the truth: it cannot express a staircase whose treads are narrower than a
square, and it cannot express a jump at all.

So `m59-noderails.mjs` asks the same question on the fine grid with the whole affordance set —
`fineRouter`'s closure flood for walking and stairs, `substrate/m59-falljumps.json` for the
declared jumps, unbounded descent for the drops — and writes `substrate/node-rails.json`.

**That file is DERIVED and gitignored**, unlike `substrate/rail-714.json` beside it: the hall
bake is 137 KB of hand-declared door states, this is 2.1 MB of dense waypoints that changes
wholesale whenever the bake's own logic moves, and a rerun costs about four minutes from the
committed map and routing table. `show`, `check` and `m59-fineclimb --rail` each name the file
and the command when it is absent. A `--node` run carries forward the stones it did not touch,
so a partial bake cannot quietly leave a table of one — and it refuses to carry forward across a
different `max_jumps`, candidate policy or `NODERAIL_VERSION`, because a mixed table is worse
than a short one.

**First bake, 2026-09-18: 27 of 50 stone/exit pairs have a line, and the failures are almost
all INBOUND.** From nearly every stone you can walk out; into most of them you cannot walk in.

| | |
|---|---|
| both directions | `ancient` (579) from all three usable anchors, `victoria` (39) from two of four, `fey` (532), `avar` (2154) |
| stone -> door only | `cave` (27), `peak` (515), `sentinel` (589) west, `martyr` (47) south, `ukgoth` (599) all three |
| door -> stone only | `badlands` (45) both anchors, `martyr` (47) north, `sentinel` (589) east |
| neither | `ice` (750), `mausoleum` (1006), `corpse` (1, which has no exit anchor at all) |

That asymmetry is not bookkeeping. **A fall is one-way by construction** — 589's stone is
reached by the operator's declared `r35c16 -> r38c19` and nothing declares the climb back — and
**one wall in fourteen is climbable one way and capped the other**, because `move.c:530-539`
picks the sidedef facing the body, so the below-texture short-circuit is a property of a SIDE.
A symmetric model calls 589 connected when the return leg does not exist.

### What a rail is here, and three ways a bake can lie about one

The planner emits a **line**: waypoints decimated on a heading change, which is the right leash
for a follower and is not a validated path — the chord across two kept points is a line nobody
traced. So every span of it is re-walked at the 64-unit lattice, the chord stepped first
because that is what a walker does with an aim point, the flood used when the chord refuses,
and a span that survives neither kept, marked `u`, and counted. Three things went wrong
building it, and each is a general trap rather than a detail of this tool:

- **A slide that lands NEAR the aim and thousands of units below it passes every distance
  test.** Room 45, aim `(16714,7490)`: the trace answers `moved: true, arrived: false, blocked:
  true, slid: true, destinationFloor: 1152` with the body twenty units from an aim whose floor
  is 4096. Accepting it recorded a **+2,944-unit climb in one 64-unit step**, and the bake
  announced a walkable rail onto the Badlands mesa. This is `holdShelf`'s own sentence moved
  into the bake — judge the SLID LANDING, not the aim. `fineRouter`'s flood is safe from it
  because it keys on where the body actually landed; a lattice flood cannot, so it must refuse
  the step instead.
- **Heights read from a cache are a neighbour's heights.** `fineRouter`'s `floorAt` is memoised
  on `(x >> 5, y >> 5)`; on a ledge the two halves of a 32-unit cell are different worlds. The
  first bake invented two over-cap rises that were flat ground when re-read at the points
  themselves. Right trade for a flood, wrong number to write into a file somebody reads a drop
  off.
- **What is written must be what was checked.** Validating with `chordWalkable`'s fractional
  pieces and emitting the rounded ones made `check` refuse 6 of 27 rails at a handful of steps
  each, on ground the bake had just called walkable. Neither pass was wrong; they were asking
  about two different lines. The same fault at a joint: `cutRail` snaps the start to the lattice
  and reports `bridgeOk` without acting on it, so a flood span could open with a 21-unit hop —
  under the mover's 128-unit floor, so the trace will not move at all.

### Two lists ship, and throwing away either one loses something

`waypoints` is the proof: every leg one lattice step the mover's own trace accepted,
deliberately not decimated. `aims` is what a follower drives, decimated to **straight runs** —
a chord over steps that share a heading IS those steps, so merging them asks no new question
and costs no trace.

**An aim shorter than 128 client units is a no-op that reports success.** `walkFine` floors
every step at 8 protocol units and answers a closer aim with `arrived: true, steps: 0`.
Measured on this bake before the fix, on the Ancient Place's west rail: **410 of 602 aim gaps
were under 128, median 64** — two thirds of the round trips would have moved nobody, and each
one reads as arrival. A short run is now extended across the next corner and that chord is
*stepped* before it is accepted; where the geometry refuses the merge, the short aim survives
and is counted (`short_aims`), because dropping it would hand the walker a straight line round
a hairpin that nothing traced.

### `arrived in the square` is not `arrived at the stone`

`fineRouter` succeeds when the closure contains a point whose SQUARE is the goal, and on a
split square the valley half satisfies that exactly as the ledge does. So every route records
where it actually stopped — `arrival`, `target_floor`, `arrived_below`, `arrived_off_shelf` —
and inbound routes also record `meld_box`.

**The meld test is the server's, and it has no height term.** `abs(GetRow(who) -
GetRow(self)) < MANANODE_RANGE AND abs(GetCol(...)) < MANANODE_RANGE`, `MANANODE_RANGE = 3`
(`kod/object/passive/mananode.kod`, `TryActivate`): a 5x5 box judged per axis, and nothing
about z — the same sentence as "THE SERVER IS TWO-DIMENSIONAL. HEIGHT IS OURS". Both `victoria`
inbound rails end **512 units below** the stone's own footing and **inside** that box; `peak`'s
outbound rail ends 1,344 below its door, which for a door is a false arrival and is flagged.

**`unreachable` is still not an output.** A refusal carries its bound — `no route to R,C within
N jump(s)`, the largest closure the search reached, and the wall clock — because a bounded
search answering no is a statement about the bound. `node tools/m59-nodegap.mjs` is the tool
that names the missing affordance.
# Timed guild doors: confirm the opening before retrying an exit

`waitFor` resolves with `timedOut: true`; it does not throw on silence. Door callers
must find a matching sector and open-height event, then allow the animation's
height-span/speed duration. A fixed 2.2-second cap is insufficient for slow doors,
and an unrelated sector moving is not evidence that this door opened.

After a verified opening, travel clears exhausted outgoing hops for the current
room and replans. This recovery also applies when the route planner returns a
relaxed route through an already exhausted hop. Otherwise the executor rejects
the same exit after changing the geometry that made it fail. Camilla and Waldorf
were stuck in room 714's shopping retry loop on this path.

Room 714 departures now use `guildPassage` to reach the foyer before ordinary
travel. Live verification exposed a second failure: blind exit walking blinks
into the inner hall, where the nearest operable sector is a lift, not the
entrance. The known section sequence chooses the exit doors and verifies each
crossing; a refused passage returns its reason without trying that detour.

**Stand before every press, including in the hall.** `guildPassage` and
`openOperableDoor` sent a bare `go`. A seated character carries PFLAG_NO_MOVE, so
the server answers "You are unable to go anywhere." and never asks the room. A
character already on a trigger never walks, so nothing stood it up. On 2026-09-24
Kermit and Robin sat on door 55's outward trigger (r18c10) for 8 and 3 hours, about
1,900 failed journeys, all reported as `no matching opening event`, while Zoot stood
on the same square and walked out. Animal, seated at r19c10, could not walk to door
59 for 12 hours. The two fleet-mates facing each other across the doorway were the
visible symptom, not the cause. Both callers now stand before each walk and press,
and a refused press is reported as a refusal. Blink would not have helped:
resting also sets PFLAG_NO_MAGIC.

**A press that does not open is written down with its scene** (`door_press_refused`,
`tools/m59-door-refusal.mjs`). On 2026-11-01 between 23:30Z and 23:57Z the `tree-farm` hall
deposit failed three times for two characters with `guild door 59 could not be crossed: the
server refused 3 of 3 presses as "unable to go anywhere"`, while trips before and after crossed
and the operator saw nothing in the way, and nothing recorded where the body was. "Unable to go
anywhere" has two causes with opposite fixes: PFLAG_NO_MOVE (seated, held, webbed), or no
exit/trigger at the SERVER's square because the body is not where the client thinks. Every press
that does not open now leaves one fleet-ledger row, from `guildPassage` (and its counter door),
`openOperableDoor`, a same-room door, and a `leaveVia` go-exit the server refused:

| field | what |
|---|---|
| `source`, `verdict` | which crossing; `server_refused` (the server said so) or `not_verified` (nothing opened, nothing said) |
| `server_message`, `said`, `opening_reason` | the sentence, up to four heard after the press, and the wait's own reason |
| `room` | `{num, name, object_id_at_capture}` — the map number is the identity, the id a handle |
| `door`, `expected` | sector/kind/direction; the `trigger` square (`rNcM`), its `trigger_fine` centre in KOD units, and `across` |
| `actual.at_press`, `actual.after` | the pose copied IN the pacer callback that sent the `go`, and again at record time: square, KOD fine `{x,y}`, `predicted`, `on_trigger`, `off_trigger` |
| `posture` | `seated` from the last posture command in this room (`null` when unknown, never a guess), `held` from ailments, `keeper_doing` |
| `movement` | generation at press and now, the live move order and job with `ordered_by`, keeper rungs in flight, last cancel, last three pre-emptions, last six movement commands |
| `nearby` | up to ten objects within 3 squares of the trigger or body (name, kind, handle, square, fine), and `bodies_within_2` — players and monsters only, never items |
| `replay_seal`, `code`, `summary` | the sealed replay bundle, harness sha / deploy tag, and the one-liner |

The one-liner rides the error — `... refused 3 of 3 presses as "unable to go anywhere" (body at
r17c10, trigger r18c10, seated:false, 0 bodies within 2 sq, movement gen +1 since press; ledger
dp-...)` — and `press_scene` on `leaveVia`/`openOperableDoor` results. Bounded: at most six rows
per door per ten minutes, the next carrying `suppressed_since_last`. A `server_refused` press also
seals the keeper's replay ring under `substrate/replays/door_refused/` (once per door per ten
minutes): `m59-seal-replay/v1`, the last two minutes of client-observed `scene` frames, the same
frame shape `m59-shadow-replay.mjs` stages on the shadow server (docs/m59-shadow.md). The
`m59-death-replay.mjs` CLI still loads only `m59-death-replay/v1` bundles, so running a seal
there is a loader change nobody has made yet.

```bash
node tools/m59-door-refusal.mjs --room 714 --since 7d          # the rows, newest first
node tools/m59-door-refusal.mjs --export dp-3f2a9c01d4 --out tools/fixtures/<name>.json
```

`--export` writes a redacted fixture (`m59-door-press-fixture/1`): the subject is `player A`,
fleet-mates and strangers near the door become `player B` / `stranger A`, monsters keep their
names, and `replay` names the room, the square to stand on, the verb and the seal.

**A lead the record should settle.** `guildPassage` confirms the trigger square ONCE before its
three presses and never re-walks between them, so a body pulled off the trigger after the confirm
is refused three times in a row — the exact shape of the 2026-11-01 message. The test
`a body dragged off the trigger before the press is recorded where it actually was` reproduces it
offline. Whether that is what happened on prod is what `actual.at_press.on_trigger` will say.

The door observer belongs to each Session login, including recovery reconnects.
Attaching it only during keeper startup left Camilla's replacement client recording
opening packets while its movement geometry stayed shut. Replacement clients reset
and replay door geometry; events from the retired client cannot change it.

# An entrance that is there half the time: the Temple of Qor

802 has two entrances, both `SomethingMoved` code exits, and `tempqor.kod`'s ExitsTimer opens
them in turn for ten minutes each (`EXIT_DELAY` 600000, two candidates, always the other one).
598's is a ceiling lift (sector 1, open 348, shut 284) at the north end of a one-square
corridor, c26 r35-r38, trigger r38c26; 589's is a floor lift (sector 1, open 290, shut 350)
between a sunken pit and a corridor ending at r26c12. `substrate/m59-ceiling-doors.json`
carries 598's two states, so the mover's geometry follows the observed lift. Three things
still stopped Camilla on 2026-10-01, and none of them was the lift:

- **A code exit had no transit check.** It has no baked anchor, so `transitOk` said `null`
  ("carry on") for every trigger, and 579 -> 802 planned through 589, whose pit nothing in
  589 steps or falls into at any lift height (it is where `ExitFromQor` drops you leaving the
  temple). `codeExitTransit` now floods from the inbound anchor (`reachableFrom`, the mover's
  directed flood) and answers `false` when the trigger region is modelled by the mask but not
  reached from that door. Across every code exit and inbound anchor in the map, exactly three
  answers change: 589 from 579 and from 599, and 598 from 599 (its south door reaches neither
  the bowl nor the temple). A region the mask cannot enter at all, like the Icky Cave behind a
  sub-square gap, keeps `null`.
- **The plan entered the trigger through a sliver.** 68% of plans from 598's north door take
  the last step diagonally from r39c25, an edge that lands only from r39c25's exact stand point;
  the walker slides off wall 69, climbs back north and bounces at r27c23. A gated entrance now
  names its mouth (`via`, r34c26) and leaveVia walks there first; from the mouth the trigger is
  four straight steps.
- **Shut, it was still offered.** The ceiling at 284 refuses r34c26 -> r35c26, and the planner
  still reaches r38c26 by the same sliver. `holdForGatedEntrance` reads `client.room.sectorHeights`
  before travel takes the hop: SHUT, it walks to the mouth and waits, bounded by one cycle, for
  the server's open event plus the lift's travel time; open or never reported, it does nothing.

`tools/m59-gated-entrances.mjs` holds the declaration; `m59-qor-temple-test.mjs` the evidence.

**And it is never a road.** Whichever entrance is open is also the exit (`StandardLeaveDir`
LEAVE_SOUTH goes to `piCurrentExit`), so 598 > 802 > 589 lands back in 598, every time. Being
in `AVOID_IN_TRANSIT` did not stop it: that is a preference findPath's last resort drops, and
802 has no baked anchor, so `transitOk` says null. On 2026-12-22 seven characters on the 579
road looped 598 <-> 802 ("crossed into 598 instead of 589 — confirmed by a second read") because
599 was avoided or learned bad. `NO_THROUGH_ROAD` (m59-map.mjs) now bars 802 as an
intermediate room on every pass; origin and destination are exempt, and a route that only
exists through it comes back `found: false` with `no_through_road: [802]`.
The Old Dwarven Hall (706) is the same shape by guild doors: three foyers, each with its
own outer exit (537, 535, 536), joined only by doors that open for members (guildh7.kod).
The bake already refuses it between foyers; the permissive pass dropped that refusal when
Faronath's 547 door was object_blocked, and Lew looped 537 <-> 706 (2026-12-22). It is in
`NO_THROUGH_ROAD` too. `m59-qor-transit-test.mjs` pins both.
The remaining cost is 598's descent from the plateau into the bowl, a walk that slides at
r27c23 before it finds the fall at r27c30 -> r30c30; that is a mover question, not a gate one.

# A room worked by two keepers: the lever puzzle in 2600

Room 2600 (The crypt in Marion) is not a route to 2601, it is a puzzle
(`marcryp1.kod`, `gstlever.kod`): two levers at r27c4 and r27c9, each answering only
from one square away, must both be switched inside `SLAM_TIME` (2 s) to open the final
door (sector 3, 84 -> 172); the final area (rows 28-38, cols 1-10, plus west of col 3
below row 15) must then be cleared with a player inside it before FightTimer (10 s)
finds it empty and resets everything; the last kill opens the well (sectors 6/7) whose
go-exits r38c6/r38c7 lead to 2601, and shuts the final door behind the fighters.

So a journey to 2601 **stops in 2600 and hands the body to the keeper**:
`Session.travel` takes `handOffAt(here, to)` and returns `handed_off: true` before it
plans a route (the bake models the room with every door shut, so walking at it only
exhausts hops); `Autopilot.travel` answers `handed_off` at once when it is asked from
inside 2600. Neither is a failure: the relocation does not count it toward
`unreachable`, and the journey row carries `handed_off: true`. Then `passLeverPuzzle`
(first thing in `passErrand`, below every protected rung) works it one bounded step per
pass, from `decideLeverStep` in `tools/m59-leverpuzzle.mjs`:

- **who pulls** is settled in `substrate/lever-claims-<fleet>.json` (gitignored): a
  claim is refreshed every pass and expires after 60 s; a race is settled by reading the
  file back after the atomic rename;
- **when** is a shared wall-clock beat (5 s, like the wand volley's `beatOf`): the first
  keeper to see both levers manned writes the beat into the book and the partner adopts
  it while it is still ahead, so two passes a second apart pull inside the window without
  either process talking to the other;
- **whether it worked** is sector 3 at 172, read only while the world says the body is
  in 2600 (`trustedDoorHeights`). A `look` from Marion once carried 2600's last-visit
  heights and an errand sent six characters at a shut door. Nothing is latched: every
  pass re-reads the door.

A lone traveller takes a lever, rests and defends itself there, and its status reads
**"waiting for a second lever puller"** (`status().lever_puzzle.waiting`) instead of
wedging. A character already in 2601 is never brought back up. An assignment to 2601
yields to a movement lease; an ordered journey does not, because the order is the
lease holder's. The keeper never fights a player here; every swing is creature-only.

Getting INTO 2600 from Marion's yard is a separate problem (the south gap along row
88.75, PR #63). `node tools/m59-leverpuzzle.mjs` prints who holds which lever now.

## Safe-spot legs: cross a killing room wall to wall, and think on a wall

Operator, 2026-09-24: *"Fix Ukgoth pathing. One way to do it would be to path the route plan
'from safe spot to safe spot', such that time spent pausing for re-pathing is done from
safety. Anything you put in we probably want as generally available travel solutions."*

**What was wrong was two things, and the first one was ours.** A Ukgoth (599) crossing was one
long plan made at the door, walked in one go, and re-planned wherever the body happened to be
when the walker slid, was blocked or was hit. And the re-planning itself blocked the keeper's
event loop for **1.6 to 5.2 seconds at a time**, in the open, with trolls in reach — the keeper
profiler logged 67 such blocks in 599 on the day of the convoy rehearsal. Two callers owned
nearly all of it:

| caller | why it was slow | fix |
|---|---|---|
| `sheltersAlong -> nearestSafeSpot -> safeSpots -> exposureAt` | recomputed every wall in the room, and a 20,000-square reverse flood, **once per step of the plan** — 114 times for one crossing, 868 ms offline | `safeSpots` describes a room's walls once per geometry and step mask (`describedWalls`); `sheltersAlong` shares one return set, the route END's, for every step |
| `threatsHere -> view -> snapshot -> approachSquare -> path` | built a whole tactical view — up to eight A* searches for each of forty objects — to read four fields per monster, on every walk and replan | `threatsHere()` reads `World.objects()` |

`sheltersAlong` over a whole 599 crossing: **868 ms -> 6 ms** offline; live, the blocks with 250 ms
or more of our code in them went from 570 to 4 over 22-23 forward crossings. `m59-safelegs-test` pins it
under the 250 ms bound on the baked map.

**The second thing is the leg.** In a room on the safe-leg list, `travel` hands the hop to
`crossBySafeLegs` before the track and the exit walk. It plans the crossing as a chain of legs
of at most `maxLeg` (14) mover steps, each ending on a safe wall — `safeSpots`, attackers 0,
the squares `m59-wallproof` measured taking **zero** attacks in 1,290 seconds while the body did
not swing — walks the first leg, and plans again **standing on the wall it reached**, with the
monster positions of that moment. The last leg is the exit's and is left to `leaveViaAny`.

- **The planner** (`m59-safelegs.mjs`, pure): Dijkstra over {start, walls, exit}; an edge is a
  bounded flood on `neighbors({collision:true})` — the router's own step relation, falls and
  declared jumps included — priced as steps + `legCost` (3) per stop + `threatWeight` (6) for
  each step within `threatRadius` (4) of a live threat. Walls on the rim (StandardLeaveDir ejects
  you) and squares with no footing are not stops. Floods are cached per geometry and mask, so a
  re-plan from a wall is ~10 ms; a cold first plan in 599 is ~90 ms.
- **Inside the walked corridor.** The router's step relation is a model, and in 599 it is wrong
  exactly where the crossing starts: the first live run chose legs from the 598 door straight
  down the east side (r8c58 -> r20c52 / r22c46 / r21c45), which the router believes in and the
  walker could not make — `no_ground_gained` eighteen times over six characters, about a hundred
  seconds each. So when the room has baked tracks to this exit, legs are planned inside the band
  `corridorRadius` (4) squares either side of every one of them, struck tracks included (a strike
  says riding it end to end failed, not that nobody walked it), and `walkTo` is kept inside the
  band too (`avoidSquares`, which it relaxes before it gives up). 4 is measured: at 2 the band
  holds too few walls for a 14-step leg, at 5 it readmits the shortcut.
- **A convoy walks one chain.** A wall a fleet-mate is standing on may be a later stop but never
  the first (dropping held walls from the graph left the second character with `no_chain`), and
  a wall this crossing already stood on is never walked back to (threat pricing flipped
  r15c7 <-> r17c8 as a troll moved).
- **The door is still the track's.** After the legs hand over at the last wall, the track is
  ridden from its nearest waypoint — the walked approach through the doorway — even if it has
  been struck: Ukgoth's north door is a jump that fails two or three times as a matter of course,
  so strikes pile up on it, and with the tail refused the bare exit walker timed out on four of
  six characters that the legs had delivered to r8c14.
- **The stop is bounded to the planning.** `deadlineMs` (150) per attempt, at most four attempts
  with a `setImmediate` between them so the keeper's socket and survival clock run; a spent
  budget answers `deadline` and the direct walk runs. Nothing here waits. A hurt character rests
  on a wall only when the journey's own shelter policy says so (`shelterPolicy.need()` /
  `onArrive`) — the fuel-stop doctrine's "a trip is refuge to refuge, and a rest stop is skipped
  when it is not needed", unchanged.
- **It never strands a hop.** No chain, a chain longer than `maxDetour` (1.8) x the direct
  route + `slack` (12), a spent budget, or three legs that could not be walked all end the legs
  and hand the rest to the ordinary walker from wherever the body is — after any completed leg,
  a wall. A crossing that walked any leg does not ride the track (a track re-boards at its
  nearest waypoint, usually behind the last wall).
- **Which rooms.** `SAFE_LEG_ROOMS` is `[599]`. Not derived from the death ledger on purpose: a
  room joins when `m59-crossingtrial.mjs` says legs beat the direct walk THERE. Per character,
  `autopilot safe_legs=false` switches it off and `safe_legs={rooms:[...]}` replaces the list
  (planner keys `maxLeg`, `legCost`, `threatWeight`, `threatRadius`, `maxDetour`, `slack`,
  `deadlineMs` ride along); process-wide, `M59_SAFE_LEGS=0` and `M59_SAFE_LEG_ROOMS`.
- **The record.** One `safe_legs` row per crossing in the tactics ledger (legs, walls, plans,
  worst plan ms, failures, rests, fallback reason), and a `via: 'safe_legs'` entry in the
  journey log.

**Compatibility with the crowd rule.** CLAUDE.md's "IN A CROWD THE ONLY WALL IS THE EXIT" was
written from characters that STOPPED at a wall in a room of 9-18 monsters and stood there for
minutes. A leg stop is a plan, not a stand; the only stop longer than the plan is the existing
shelter rest, which this does not widen. (`travelStopMaxThreats` itself now gates combat pulls
only — see `Autopilot.crowded`.)

### What it bought, measured on the shadow fleet (2026-09-24/25)

Six characters (levels 37-74 max health) as one convoy, four trials each way, same harness,
same lab server, track strikes reset before each condition, keepers in `survive` and held:

| 598 -> 599 -> 2 (forward) | baseline (`6b6a131`) | safe legs |
|---|---|---|
| crossings | 23 | 22 |
| arrived | 22% | **95%** |
| stuck in 599 at the 6-minute timeout | 74% | 5% |
| median / p90 seconds in 599 | 354 / 355 | **60 / 82** |
| total damage taken in 599 | 724 | **36** |
| keeper loop blocks per crossing (>= 200 ms) | 27.5 | 0.4 |
| blocks with >= 250 ms of our own code | 570 | 4 (none from travel planning) |

| 2 -> 599 -> 598 (back; the router leaves by 589) | baseline | safe legs |
|---|---|---|
| crossings, all left the room alive | 24 | 24 |
| median / p90 seconds in 599 | 45 / 237 | 58 / 98 |
| total damage | 222 | 295 |
| blocks with >= 250 ms of our own code | 304 | 6 |

Deaths inside 599 were 0 in both final runs (an earlier baseline run lost 1 of 18 forward and
2 of 23 back; the rehearsal convoy lost 5 of 20). The back direction mostly lands where no
corridor chain reaches the 589 door and falls back to the ordinary walk, so its gain is the
stalls, not the route. What is left over 250 ms is not travel planning: the survival ladder's
refuge search (`takeRecoverySpot -> searchSafeSpot`, an A* per candidate wall, 0.3-1.2 s) and one
3.3 s synchronous open of the cross-process spot-claim file (`releaseSpot`).

### Measuring it: `m59-crossingtrial.mjs`

```bash
M59_LOOP_STALL_MS=200 node tools/m59-crossingtrial.mjs --agents shadow03,shadow21,... \
    --trials 4 --dir both --label legs --keeper-logs substrate      # lab only
node tools/m59-crossingtrial.mjs --report
node tools/m59-crossingtrial.mjs --restall --keeper-logs <dir>       # re-read stalls from logs
```

A trial is a convoy: K characters held (FleetScript's `holdKeeper`), DM-placed a few squares
short of the door into the danger room, healed, and all sent `travel` to the far side; the
harness then only watches, one `fleet` read a second. Per crossing it records outcome, seconds
in the room, damage (every drop, regeneration does not cancel it), lowest health, and the
keeper's own `[loop]` blocks in that room. **Start the broker with `M59_LOOP_STALL_MS=200`** or
the keepers only log blocks over 1.5 s. The stall column charges only what OUR code spent inside
the window (`code_ms`, the heaviest of our frames): on a machine running two fleets most late
timers are `(idle)` — the process was descheduled, not computing — and a planning fix cannot
move those.

## Peninsulas: a height wall is a wall, and the flood that forgets which way it runs

**Asked 2026-10-30, about The Clearing of the Trading Post (2144):** is the stuck traffic there
because "a wall built of height increases over the step limit is not a wall to the router,
especially when there is a path up it from somewhere" — and is the answer per-room bakes from
where people are standing, or fixing the height handling?

**At the step, the height handling is right.** Since `STEP_MASK_VERSION` 4 a climb of more than
`MAX_STEP_HEIGHT` is refused and a drop is allowed, per direction, which is the client's own
rule. 2144's palisade is 365 on a 300 floor (65 kod against 24) and its trading-post roof is
424-500: neither can be stepped onto from the ground and both can be fallen off. A body-sized
fine-lattice flood over the whole fort (`m59-peninsula-test`) agrees with the mask door for
door: of the eight `go` squares to 2101, only the west door r30c39/r31c39 can be entered.

**The peninsula is real, and it bites where the room is reasoned about by FLOODING FORWARD
FROM ONE SEED.** A raised pocket you can fall out of but never climb into has a forward flood of
itself PLUS EVERYTHING BELOW IT, so it always out-floods the floor it drains into. The bake's
`from_body` is "whichever square floods the most" (chosen over largest-SCC because of West
Jasper's sink pocket), so in 2144 the palisade line won — 2163 squares to the ground's 2153 —
its door r38c49 was `from_body`, and `anchorFor` made it THE anchor for 2101. Then at runtime
`leaveViaAny` flagged that anchor `from_anchor`, which `orderExits` ranks above the live
`verified` verdict, and `path()`'s goal exemption (the last step into a door is not asked of
the mover) offers all six doors the mover refuses. The three-walk budget bought
`r38c49 r30c39 r27c49` — exactly prod's ledger all day — and the hop was exhausted with the only
real door tried once, usually with a body in it.

Two fixes, both categorical:

- **The live verdict from where the body stands outranks the bake's position-free one.**
  `anchorContradictedLive` keeps a go anchor out of the lead when the mover cannot step into it
  from here and another door to the same room is proven; `provenDoorsBeforeExempt` sinks every
  refused door behind every proven one, re-applied after `deferNearRefusedStage`. Edge stages
  are untouched (their anchors are walked lines, the Ukgoth lesson). Needs no rebake.
- **Anchors are ranked on how much of the room can walk TO them** — `reverseReachCounts`,
  recorded as `reached_by`. Counting backwards is neutral to both shapes: a source pocket is
  reached by nobody, a sink pocket reaches no door. 2144's r38c49 is 10, the west door 2177.
  `anchorFor` prefers `from_body`, then the largest `reached_by`; a table without the field
  ranks as before, so this half takes effect at the next bake. Across all 264 rooms it changes
  16 anchors, among them 578 -> 579 (r49c44, reached by 171 -> r49c12, 947), Blackstone Keep
  951 -> 950 (84 -> 824) and Ko'catan 2000 -> 2009 (459 -> 3137).

**And a third place a position-free proof crept in: the fine connectivity check.** On the
current tree `exits()` marks a `go` door unverified when `fineReachableSquares` from the body's
exact point comes back COMPLETE without it. Its lattice is laid from that point, and from Piggy's
own position (kod 3125,1672) one phase sealed itself into 8 squares while every phase 64-192
units away walked the whole room — so all eight doors read unverified, no door was "proven",
and the palisade anchor led again (`r38c49 r27c49 r30c40`). A complete answer is now re-asked
once from another lattice phase and is the union, complete only if both exhaust
(`m59-finepath.mjs`); a square is ruled out only when two phases both miss it.

**So: bakes from snapshot positions are the wrong tool here.** Pepe and Piggy were standing on
the room's body; the router already plans from any square, and a bake per start square would
have baked the same anchor. What was wrong was which door, and why the bake believed in it.
The other 2144 failures are not geometry either: 2143 -> 2144 (147 exhaustions) and 2154 ->
2144 are `object_blocked` in flat three-to-four-square necks where the ARRIVAL square of the
reverse crossing sits on the staging squares, with keepers ping-ponging 2143 <-> 2144 on
`hunt_relocation` — traffic, the "bag of tricks" problem above.

**What is still not 1:1, and the categorical fix for it.** The graph has one node per square
and one stand point per node; the body has a fine position. A square holding two places the
body can be — two floors more than a step apart, or two sides of a pinch narrower than the
body — makes A* over squares neither complete nor sound. Sampled 4x4, **5.6% of standable
squares hold more than one floor layer** map-wide; 21.8% in The Cragged Mountains, 11.2% in
Ukgoth, 6.5% in 2144, 4.0% in Avar Village. In 2144 it errs conservative (the ramp onto the
north wall walk at r24c32-36 is climbable and invisible). In 578 it errs the dangerous way:
r2c11 -> r2c10 slides to x=10080, inside r2c10 but east of a pinch the body cannot pass, and
r2c10 -> r2c9 is then planned from a stand point the body never reached (`_standOnBoundary`
exempts it from `_strandedByLanding`) — pinned as a TODO in `m59-peninsula-test`. The fix is a
node per **(square, footing)**: each connected piece of floor inside a square, at
step-compatible heights and admitting a body-sized disc, with edges proved footing to footing
by the same trace and falls as one-way edges. It changes the mask format (`STEP_MASK_VERSION`),
the bake, and every consumer keyed on `"row,col"` (blocked edges, route strings, anchors), so it
is a project rather than a patch; `m59-fineroute.mjs` is the opt-in planner that already plans
this way for the places that need it.

**The project is designed and measured in [`m59-fine-nav-design.md`](m59-fine-nav-design.md)** (Stage 1:
the footing model, the before-numbers from `tools/m59-finenav-measure.mjs`, and the staged plan). The
578 case above is not a pinch: r2c10's stand point lies ON a one-sided wall (x=9728), which a point on
the line may leave either way and a body beside it may not cross back.

## The movement incident log

```bash
node tools/m59-movement-incidents.mjs                              # last 24h, newest first
node tools/m59-movement-incidents.mjs --room 48 --kind preempted --since 7d
node tools/m59-movement-incidents.mjs --agent t9 --json
node tools/m59-movement-incidents.mjs --export mi-3f2a9c01d4e7 --out tools/fixtures/<name>.json
```

Operator, 2026-10-04: *"a log (with saves of locations, & 'failing to reach'-targets) of these
errors that require corrections ... chunks that we can work with using scripts like the
mana-node/movement fleetscripts/fleetscratches."* **One self-contained record per movement
failure that needs correcting**, in `substrate/history/<fleet>/movement-incidents-YYYY-MM-DD.jsonl`
(beside the fleet ledger, gitignored with it, and redirected by `M59_LEDGER_DIR`).

| kind | written by | when |
|---|---|---|
| `preempted` | keeper, `Autopilot.travel` | the journey was cancelled by ANOTHER issuer (`docs/m59-boundary.md`, provenance) |
| `cancelled` | keeper | cancelled by its own issuer, or by one that did not say |
| `exits_exhausted` | keeper | every candidate stage of a crossing refused |
| `refused`, `died`, `not_arrived` | keeper | the other ways a journey ends short |
| `wedge` | keeper | the wedge gate gave up on a journey |
| `stall` | keeper | `STALL_NO_LEVER` was declared |
| `fleetscript_walk_failed` | FleetScript | a walk step failed (not one refused up front as unreachable or fragile) |

Each record (`m59-movement-incident/1`) carries the room, the **start** position as a square AND
a fine point (`{square: {row, col}, fine: {x, y, units: 'kod'}}`, 64 to the square — never an
unlabeled pair, per [`docs/m59-coordinates.md`](m59-coordinates.md)), the **end** position, the
**target** (destination room and, for a crossing, the `exit_stage` square it was failing to
reach — the first refusal's `stand_on`, else the current hop's), the planned **route** and the
hop it was on, `kind`/`reason`, the compact travel `refusals`, `ordered_by` and `cancelled_by`
with full provenance, the keeper's last position pulses as a **trail**, health and the
attackable **threats** in the room, and `code` (harness sha, deploy tag, `#movement` epoch).

**One incident per failure, not one per retry tick.** Camilla failed 48 -> 714 thirteen times in
two minutes on one stage; that is one incident seen thirteen times. A repeat of the same dedupe
key (agent, kind, from, to, target square, canceller, reason with digits folded) inside ten
minutes (`M59_INCIDENT_DEDUPE_MS`) writes a one-line `repeat` row, and the reader folds those into
`repeats` and `last_at`. A FleetScript walk that fails because the keeper pre-empted it leaves two
records — the keeper's `preempted` and the script's `fleetscript_walk_failed` — because they are
two processes' views of it and each carries what only it knew.

**`--export` writes a committable fixture** (`m59-movement-incident-fixture/1`), shaped beside the
jam fixtures (`m59-jam/1`): `subject` redacted to `player A` and every string scrubbed of this
machine's character names (`--keep-names` to keep them), `journey`, `target`, `failure`, `code`,
and a `replay` block — `walk: {to}` is the FleetScript step that reproduces it, `start_square` is
where to stand first, and `aim` is the stage square a `crawlTo`/mana-node style approach would
aim at. `tools/fixtures/` is where a promoted one goes. `node tools/m59-move-origin-test.mjs`
pins the write from a simulated failed journey and a pre-empted walk, the dedupe, and the export.

## Disconnected boundary openings

A BSP-valid outward step does not prove a player can reach its starting point.
In room 567, the north boundary publishes northwest island openings as well as the
real northeast doorway at r1c45. Coarse fallback joined the island through walls;
flattening exit alternatives then ranked the nearer island ahead of the doorway.
`leaveViaAny` now preserves anchor priority even when the anchor already exists.

When a boundary has a collision-reachable opening, `World.exits()` checks its
coarse-only alternatives against a directed fine-lattice flood from the live body.
An exhausted search excludes disconnected opening squares and reports them in
`excluded_openings` with reason `fine_disconnected_from_live_origin`. The search
uses the ordinary fine-path collision predicate, stays inside the room, and is
limited to 20,000 nodes and 500 ms per origin. Missing geometry, invalid origins,
budget exhaustion and declared moving rooms preserve the existing fallbacks.
This is a bounded model check, not proof about a different server's geometry.
Fine-origin cache keys prevent one side of a narrow tile from borrowing the other
side's exclusion. No entire room transition is deleted by this check.

For `go` doors, a final corrective step must be server-confirmed before `go` is
sent. A mismatch reports `doorway_position_not_confirmed` with predicted and
confirmed positions. West Jasper's tavern at r64c20/r64c21 is beside a locked door
at r64c22: a locked response does not prove the intended tavern tile was reached.


## Replan within the current walk after a blocked pivot

A body-clamped or damage-clamped pivot step that is refused or lands away from
its planned square returns immediately to `walkTo`. It must not repeat the stale
waypoint until the pivot budget is exhausted. `walkTo` confirms the server position,
rebuilds the route from that position and continues toward the same destination
under the existing movement owner. Cancellation, room transitions and survival
diversions still take priority. This avoids requiring the keeper to issue a new
travel request for a recoverable local obstacle; it cannot guarantee arrival time
when an exit is sealed or threats require shelter.

The continuity regression covers both short-step branches, displacement and
cancellation, plus an entire walk that reaches its original goal after one
blocked pivot and a confirmed-position detour.

Coarse recovery retains locally refused edges even when it relaxes the baked
collision view. Clearing transient occupancy also retains caller avoidance and
hazard squares, including during breadcrumb recovery. Otherwise the fallback
can repeatedly propose the wall it just learned or walk onto a wrong-door
trigger. The continuity suite drives the full walker through both failures:
one geometry refusal, a coarse detour, and confirmed arrival at the original
destination under the same movement owner.

A successful recenter inside the current square retains the refused waypoint
and any intermediate squares swallowed by coalescing. Its pulled proof is
rebuilt from the new fine pose. Recentring is an approach adjustment; it cannot
fulfil a declared fall or skip straight to the next waypoint.

Falls are also boundaries for fallback hop coalescing: send the fall waypoint
with fall mode before continuing, even if the surrounding squares are collinear
or an ordinary trace sees a clear line to a later point. A refused multi-square
fall at the start of a walk has no incoming approach to blame. Exclude its full
take-off-to-landing edge locally; excluding just an adjacent prefix does not
match the jump edge in the graph and repeatedly selects the same refused fall.
When the incoming approach is known, retain the existing approach exclusion so
the ledge can be tried from a different pose. These exclusions stay local and
never declare the fall permanently impossible.

## Large departure deviations

A normal square step, including an ordinary planner fall, refuses a predicted
endpoint more than one square (64 protocol units) from its requested endpoint.
The proof is repeated at the paced send boundary. Timed fall motion keeps its
existing contract, and body collisions retain the immediate local body-detour
path. A fresh position read has a 1500 ms deadline: an unanswered read yields
unknown position, never a certified cache. Movement-owner or room changes cancel
the old attempt.

The refusal carries requested and predicted fine endpoints, miss distance,
collision reason/wall index when available, confirmed row/col/x/y, confirmation
ordinals, and up to 16 nearby cached blocking bodies with observation time.
These bodies are evidence of occupancy, not authoritative monster aggro. The
receipt survives travel and movement-incident recording, including a later
survival cancellation.

From a confirmed pose, the walker can search around the pocket toward its local
goal using the same wall/body collision predicate as the sender. This rare
departure search is bounded to 24 squares of goal range, 12 squares of margin,
16000 nodes and 500 ms, on a 16-unit wire lattice. Its heap frontier avoids
repeated full-frontier sorting. Each waypoint is an integer protocol coordinate,
validated again against live bodies at send time; hazard/mandatory avoidance,
movement ownership and shelter preemption remain active. Only a fresh final
read establishes arrival. An unproved route returns a definitive refusal instead
of treating recovery at the old pose as permission to repeat the failed edge.

Rizzo's room-578 regression distinguishes a coarse stand-point fall proof from
its real take-off pose: r18c16 at x1072/y1200 cannot take the westward hop to
r18c13 without a 185-unit slide. The departure route heads east around the wall
first and rejoins the exit stage at r1c13. This is geometry-driven, not a room
exception or a new production order.


## Refuge square arrivals

Nearby recovery from a confirmed fine position uses the body tracer before the
coarse router, even when the coarse edge exists. It retains the actual entry
point and requires a proved return. A coarse square can straddle a ledge: in
the Hollows, r42c42 is eight wire units from the observed upper footing, while
aiming at its centre led a recovery walk into the lower cavern. Neither coarse
reverse reachability nor an onward coarse component overrides a failed fine
return proof. Distant and legacy position-only recovery retain their ordinary
router.

When an exact fine destination is occupied, the shared rail cutter keeps a
covered follower at its current refuge until the incumbent clears it. Moving
through a succession of other waiting walls cannot free that destination.
Traffic-refuge arrivals require both the observed refuge square and its fine
endpoint; a nearby position across the cell boundary is not cover.

Declared shelf approaches carry a minimum floor into the shared fine cutter
and local body planner. Checked intermediate aims must satisfy it too; the
existing shelf guard still validates the actual packet movement. This prevents
a threat-priced approach from deliberately walking down into a pocket before
trying to reach the higher takeoff. Long staging walks arm near the physical
takeoff rather than treating matching height elsewhere as the same shelf.

Declared crossings can finish a settled short landing on foot. The shared
planner requires a confirmed body within 32 protocol units of the declared
landing, a matching shelf, and a collision-proved ground route of at most 64
protocol units with a minimum-floor fence. Fresh position must then satisfy
the original landing tolerance before clearance. Retries already on that
shelf use the same proof before any staging walk or lower-floor gutter;
proximity or matching height alone never authorizes another flight. The
Hollows wrapper also checks this proof before staging, so a resumed landing
does not try to walk back across the gap.

Crossing admission can include the caller's guarded staging approach through
`prepare`. Konima uses this for both outbound jumps and its return drop:
followers wait at an observed nearby refuge before approaching staging. The
active traveler retains the staging refuge for a damage or refusal retry;
a follower cannot take that refuge while the incumbent is at the ledge.
These convoys use a separate bounded queue allowance; other callers retain
their original whole-crossing deadline.

Fine recovery leaves an active keeper approach to another chosen refuge
running before asking it to rest. An interrupted rest may wait for a live
owned replacement recovery under the same deadline. A stale approach label
at already confirmed cover still permits resting; cancellation or a foreign
lease ends continuation. Fine-walk budget failures retain their target,
progress counters and last cut for the next investigation.

The recovery decision's `source` is a context tag, not an issuer: ordinary
keeper shelter choices also use `recovery`, `travel` and `practice`. Shared
`isActiveRecoveryDecision` recognizes the lifecycle independently of that tag.
The script still needs its live movement lease/order, and keeper fine dispatch
refuses script moves while an injured body has active recovery. Explicit
operator movement and a fully recovered body retain their existing behavior.

`m59-entry-recovery.mjs` supplies bounded retreat/re-entry recovery for a
confirmed healthy arrival blocked by live bodies. Callers provide their normal
one-room travel, fresh health/position reads, cancellation checks and original
deadline. The Island ordinary-hop controller uses it only at an explicitly
reversible entry after a required safe-leg refusal; a failed route elsewhere
does not qualify. This avoids waiting through repeated shelter resumes at a
sealed arrival while preserving ordinary movement and ownership.

Journey rescue uses the shared suspension method before cancelling the live
order. This retains its original issuer and effective travel guards, including
through nested shelter detours. A disconnected status snapshot can arrive after
a positive body read; Island travel waits within its existing recovery budget
only while the matching journey or renewable movement lease still proves
ownership. Neither the missing order nor the earlier body read establishes that
the trip ended. Operator cancellation, foreign ownership and observed death
still stop it.

An unsuccessful fine-action reply can race a survival logout and say only that
the character is offline. Recovery therefore uses the shared movement-origin
receipt predicate rather than matching error prose: a keeper preemption must
belong to the current issuer and fall within this walk's recovery interval.
Later operator cancellation or a foreign live order invalidates it. After
shelter recovery the walker recuts from the confirmed body toward the same fine
goal; an old receipt cannot license another recovery.

The shared refuge rail planner also handles a body-disconnected full route. A
geometry guide supplies candidates, but only its prefix that passes the ordinary
live-body tracer can reach the next refuge. The existing wall selection and
distance allowance still apply, and occupancy is re-read there before another
leg. A clipped guide cannot append an unproved exit bridge or return an exposed
stopping point. This covers the populated Phobos r26c70 stop without a map-specific
exception.

Fine FleetScript movement yields to an active keeper recovery under its live
movement lease, including recovery that started while the rail worker was
planning. The keeper refuses a new fine request while that injury recovery is
active, before registering another order. The controller rests at the confirmed
refuge and resumes its fine goal only after full health returns.

`roomExitSquares` derives forbidden edge cells from the ordinary declared exit
selector, including an optional inland strip. Same-room fine routes avoid these
cells in their worker, chord checks and packet mover; the intended mainland and
final Island edge approaches declare the destination they permit. `walk_to`
accepts named `avoid_squares` objects, and both fine and square requests preserve
the set across the broker/keeper JSON boundary. This prevents a threat-priced
Hollows detour from using the north exit into Grog's Antechamber.

Fine movement now pays the duration of its actual stride at the selected walking
or running speed. Its queued packet also retains the movement generation and
control lease, so cancellation cannot leave a late packet behind. Longer checked
strides can cross exposed ground at normal running speed without exceeding it.

The fine rail cutter accepts optional live-threat edge pricing. Geometry still
decides which edges exist; pricing chooses among them. Chord simplification and
Island refuge aims preserve the original route's threat cost instead of cutting
straight through an avoided monster. Search exhaustion remains a refusal.

A new refuge asks for a square; a remembered explicit fine point remains an exact-point goal. The bounded local body router may finish at any collision-proved point inside a square goal, rather than insisting on its obstructed centre. This handles the Tos r2c1 fine-fallback failure without changing safe-wall geometry. Every packet still passes live collision, pacing and ownership checks. Confirmed arrival remains required: when a coarse prediction is revoked, returnToSpot invokes its fine fallback instead of abandoning the square with that fallback unused.

The native probe from the October12 last living r3c1 pose returned object_blocked on historical source and reached r2c1 in one confirmed move with the candidate. This is route-component evidence with static modeled bodies, not proof that the historical death is prevented. Paired full-travel shadows did not reproduce the new death.

## Bastion escape rail boarding

A body approaching within eight squares of a rail checks its next two fine
waypoints before boarding a broken head. Healthy continuations pay only the
bounded lookahead; a proven gap invokes the existing bounded fine reachability
search to board beyond it. This also covers Ukgoth's northeast arrival poses
that were outside the old 1.5-square probe radius.

Fine-only rail waypoints promise a square. The walker cuts a bounded live-body
fine route to any proved point inside that square, rather than repeatedly
fanning toward an inaccessible nominal stand point. Each packet still passes
the exact no-slide trace, current body/passage checks, pacing and ownership
guards. A fresh position read establishes arrival. Declared jumps retain their
timed-gravity path.

A displaced body may join a compatible baked pocket escape within one square
of any of its fine waypoints. Both the short bridge from the actual body and
the complete remaining baked suffix must validate against current geometry,
avoidance and bodies. A nearby coarse square alone grants no authority. This
uses the existing manifest/security-bound rail book and bounded search budget;
no character-specific route, collision exception or production order is added.

Declared rail jumps reach `step` with their declared landing unchanged. The
rail's planar clearance heuristic must not replace Ukgoth r38c10 with r38c8:
that longer, undeclared target loses the timed-gravity/unclipped-send guard and
can clip into the lower gully. The jump primitive retains responsibility for
its measured lanes and guarded landing alternatives. Its paced authority check
also retains the caller's movement generation and cancellation token.

Nearby fine-refuge proof accepts the executing walker's excluded squares,
excluded refuge cells, floor limit and room collision options. The exclusions
apply to both the approach and its return proof. An arrival cell may be allowed
as a departure without being eligible for queue parking. Obfal's r81c65 is a
recorded example: it has physical footing but lies inside an exit trigger.

`confirmRefugeCellArrival` handles a distance-tolerant walk that stops just
outside a partial refuge square. The caller retains room and movement ownership
checks. From a confirmed KOD pose within eight units of the planned point, it
allows one ordinary exact approach and bounded position confirmation. Only an
observed, covered target cell proves arrival; an optimistic movement reply,
prediction or cancellation cannot do so.

Island walking uses the shared traversal admission for both the Hollows (2502)
and Konima (2505). Admission is acquired in the preceding map and retained until
an actual exit is observed, including when the driver stops with its body still
inside. Followers wait at checked cover outside the map; Konima returners wait
in the Island Inn. This prevents the native arrival and one-way jump approach
from becoming a queue of overlapping travelers.

The traversal parking callback may return `false` when current bodies leave no
proved parking route. This grants no movement or admission. The queue continues
its original deadline and fresh ownership/position checks, retries admission
before parking, and retains keeper survival control. A traveler can therefore
leave a crowded upstream arrival when the held room actually clears instead
of failing merely because all nearby refuges are occupied. Cancellation and an
unconfirmed predecessor exit still prevent entry.

Island convoy wave and room-admission waits default to four hours, separately
from each active walking budget. Native Konima admissions, including the
preceding Obfal approach, took about five to eight minutes per traveler in the
queue component. Twenty serialized couriers can exceed the former two-hour
arrival barrier while continuing to make progress. `waveBudgetMs` and
`queueBudgetMs` remain positive, bounded settings; departure spacing, packet
pacing, collision checks and active-leg deadlines are unchanged.

The guide baker also generates six ordinary western Hollows links from the
declared landing through the existing human-walk points. The shared fine
cutter can reuse those links instead of repeatedly searching the same ground.
The declared jump remains its own operation. Current body obstruction,
mandatory avoidance, shelf limits and exact endpoint bridges still determine
whether a link is usable, with keeper recovery observing the executing walk.

Runtime provenance hashes the fine-guide book along with the map, route, track
and fall-jump data. Changes to those navigation inputs mark the executing
source dirty, so a recorded route identifies its actual guide content as well
as its code commit.


## Published fine doorways and convoy egress

A legacy coarse exit anchor may name the square beside its actual fine opening.
The prepared fine-exit check validates the confirmed body's canonical protocol
cell against fine_stand_on, the fine distance and terrain bridge. Walking back
to the coarse label can leave the doorway and re-enter a monster's reach.

For ordinary open-ground room exits, m59-queued-room-exit.mjs uses validated
edgeCandidatesOf tuples and bounded fine planning. Do not call World.exits()
repeatedly in a parent convoy coordinator: the Ukgoth origin floods measured
23.6 seconds per call and starved every actor's lease heartbeat. Parent planning
yields between actors. Direct native walk actions register the same own-walk
window as broker movement so a lease retake cannot cancel its own operation.

Native walk_rail accepts explicit convoy membership independently of queuePath.
Optional bodyDetour on open ground preserves the complete proved rail and finds
a bounded path around actual bodies to a later original bend. It never skips
through geometry directly to an arbitrary endpoint. Exact cliff queues retain
their strict lane rules. Captured return fixtures include stationary skeletons
as well as fleet bodies; player-only reproductions missed the original jam.

A returned, explicitly ended position-confirmation or same-actor not-in-game
error may be followed by a fresh owned body/recovery observation and bounded
replanning within the original deadline. Transport timeouts, reset connections,
foreign leases and another actor's error do not authorize repeating a POST.

The opening check also runs during a native leg and after each local detour
bend. Checking only at admission misses a body that enters the opening later
and makes it chase old waypoints backward into its followers. A positively
observed declared crossing during the approach is accepted only for the named
destination, same socket, unchanged movement generation and a living body.
Only explicitly unsent body refusals wait and retry; a sent or ambiguous
crossing is never repeated.

Same-floor rail coalescing is opt-in and retains the original dense rail. Each
chord is terrain-checked and avoids every mandatory exit square; jumps and
strict shelves retain their original boundaries. Healthy body-only suspended
journeys can resume at the ordinary travel reserve only after proof that the
owned job ended for traffic, with no wound, ailment, protected recovery,
cancellation or other active movement. This prevents tiny rest thresholds
from leaving healthy 69-vigor travelers waiting forever for an 80-vigor rest
that their policy never starts.

Passage reservations belong to the current keeper process as well as the actor.
A newly admitted convoy may retag only that process's own held reservation,
with the same confirmed body still inside its recorded zone and explicit
convoy membership. Another live holder remains authoritative. Exit flows use
the published destination/branch tuple, so nearby fine endpoints on the same
branch do not create opposing reservations. Native progress reports the
adoption and the last admission refusal, including its holder and zone.

A room-exit objective can explicitly follow the same living actor's current
owned keeper recovery across an ordinary room boundary. It clears its former
refuge fence and replans from the new confirmed body after recovery. Fixed-room
rails retain their room fence. Old preemption evidence alone, another actor,
a foreign lease or death cannot authorize the boundary handoff.

An ended movement deviation under a rest=false FleetScript may resume at the
ordinary road vigor reserve when fully healthy. Its terminal deviation must
belong to that exact job and destination, and the keeper first confirms its
current body under the same client, room and movement generation. It then
rechecks cancellation, ownership and recovery. A transport timeout is not an
ended deviation and does not authorize a repeated action.

Published GO exits use the same independent queue controller as boundary exits.
Their activation target is the exact published row/col, not necessarily its
center: a stair cell can contain a wall through its center and still have a
legal usable portion. A confirmed body already in that cell activates directly;
other bodies use stock-traceable fine routing to a point inside it. Locked and
unpublished cells are excluded. GO openings with the same directed arrival
share convoy admission. Brax travelers continue independently through39->38->2
and the ordinary2->599 boundary before the remaining road journey.

A keeper taking back a road journey captures its issuer, run and guard before
cancelling movement. Rearming or recovery must preserve that exact suspended
objective; a null owner makes an ordinary pause look like a lost controller.

Queued exit approaches shorten only stock-traceable chords on the same shelf.
They retain the original dense source, exact published activation/boundary cell,
all exit avoidance, jump boundaries, and native body-gap checks. Captured native
fixtures reduce castle-cohort movement from172–202 to71–82 packets; this is an
offline packet comparison, not a measured five-minute group arrival.

Terrain planning runs in two reusable worker isolates. A captured22-character
platform-to-north search previously occupied the controller event loop for52.9s,
expiring otherwise healthy HTTP reads. The off-loop replay retains all22 terrain
refusals while allowing heartbeat callbacks (largest observed gap93ms). A north
exit refusal does not prove that every homeward outlet is unreachable: test the
other published outlets before imposing another lift circuit. After awaiting a
plan, re-read the current body, room, sector heights, lease and cancellation;
a plan cannot authorize movement after ownership or recovery changes.

The fineclimb wrapper uses the native fine-walk recovery rule: protected keeper
trips retain movement, and active health recovery blocks a wounded body. A
completed recovery label on a full-health body alone does not block its next
walk. Confirmed lift activation is logged before the ascent wait; activation and
validated completion remain separate measurements if a run is interrupted.

A road's travelling hold retains its explicit issuer even before the live
Session move order exists. Capture the parent origin and guard before taking
a nested recovery wall; the inner cell walk cannot become the resumed road's
issuer. Repeated suspension and resume keep the same original run identity.
This preserves strict owner checks instead of licensing a new route after
an ambiguous transport failure or an unrelated cancellation.

Checked native exits use the raw map's physical fine stand/edge tuples, rather
than a coarse road boarding anchor that can sit behind the queue. A confirmed
body at an unlocked GO cell may activate an equivalent published GO cell only
when destination and directed arrival branch match exactly. Progress records
the requested and resolved cells and the leg endpoint with explicit units.
Neither change expands legal movement or relaxes collision checks.

Convoy preparation equips an actor's own carried travel weapon before shared
food or crowd waits. It prefers a carried hammer, verifies actual equipment
afterward, and respects active recovery and body/control changes. A temporary
hammer that has expired is an explicit travel gear shortfall; strict hammer
provisioning remains a separate farming prerequisite.

Exit search gives each of at most four selected published candidates its own
bounded terrain proof. A nearer unreachable opening cannot exhaust a shared
two-second cutoff and suppress the next legal opening. Candidate diagnostics
retain the actual stand point, result, refusal and search duration. The worker
queue and caller's absolute deadline still bound the overall planning request.

Brax travel clears hammer-only training while retaining the actual equipped
weapon and hammer preference. A conjured hammer expiring during travel must
not make a carrier of another usable weapon leave the route to rearm. Farming
orders separately restore and verify strict equipped hammers.

Narrow checked corridors may use clear-prefix queuing while retaining a checked
local detour when a known NPC blocks that prefix. A confirmed body already past
an aim advances only after a close, same-component geometry proof. It does not
backtrack into a follower merely to align with an old point. Players remain
live collision obstacles, and every detour retains the normal native proofs.

Stock move.c checks blocking objects in two dimensions, even during a fall.
A queued takeoff blocked by a known NPC may prove a forward or sideways
adjustment of at most a quarter square inside its original column. It retains
the full ground and flight collision proof, and never uses this adjustment to
bypass a player or cross the neighboring lane. Actual-only probes still wait.

Known cohorts of five or more stage one center operator and four corner
operators on unchanged platform floor while boarding. They still activate the
center first and verify puzzle readiness before each corner pull. Once the
lift is positively raised, a rider's unloading failure remains individual;
it cannot invalidate the solved puzzle for healthy peers. Every later ride
still waits for the complete observed reset deadline.

Native GO accounting records whether the paced callback actually emitted the
command, and the event ordinal at that moment. A concentration drop is unsent,
and pre-send spell feedback cannot suppress the bounded silent retry. Only a
wholly unsent cast hold permits the checked crossing to wait and re-plan; a
previously transmitted request retains its ambiguity.

Set M59_RAIL_TRACE_DIR to an ignored directory such as substrate/rail-inputs
for private reproduction evidence. Each supported native movement action saves
its consumed arguments and last observed scene before its single POST, plus a
wire-request digest and a separate outcome. Read kind, observation time, raw
body IDs, flags and moving floors remain explicit. Unknown fields, chat,
credentials and reusable control tokens are omitted. A missing outcome means
the action may have executed; it never licenses an automatic repeated write.


Declared jumps carry the same FleetScript origin through the broker and native
keeper as walks. The native jump owns its posture and actual step as one move
order, so a keeper interruption can name the exact preempted run. Brax and
precise rail followers use one identity-fenced native jump request and retain
its ordered input scene. They never repeat an ambiguous flight. Yielded or
ended survival labels are not active recovery; a positively owned active
recovery may finish only within the jump's original deadline.

A solved lift retires when every rider has either cleared or recorded an
individual failure. This transition is checked both on failure and on the
last healthy exit. Otherwise an early failed rider could leave the journal
permanently in its leaving phase even after every other rider had departed.
A historical all-terminal group still requires the normal observed puzzle
reset before another group can use the levers.

A reached rail endpoint can be recognized through an explicit nearby-distance,
actual-floor and ordinary ground-connection proof. Its default distance is
zero. Brax uses its existing bounded south-queue contract before replaying the
approach. Platform height does not determine whether a traveler reached the
separate cliff shelf. In particular, a body near r31c55 can be thousands of
floor units below the r32c55 ledge and must climb normally.

For a published edge crossing, an actual body in the same boundary cell may
reuse a terrain-connected stage within one square of its fine anchor.
This avoids walking back into a blocker merely to center on the anchor.
The outward movement still checks collision, directed exit identity and the
server's actual room transition. Wall-separated, predicted, other-cell and
distant poses cannot reuse that stage.


The public Brax cliff follower passes the same origin-keyed convoy and exact
character roster through fineclimb's CLI to each native checked walking leg.
The native walker derives the directed flow from the checked room and endpoint.
Without this handoff, a following fleetmate can be refused by an exclusive
passage claim even while following the same route. Standalone CLI calls without
a convoy retain exclusive admission. Foreign keys, empty/oversized rosters and
invalid names refuse before an action; physical collision, unknown occupants,
opposing flows, jump ordering and exact shelf checks remain authoritative.

Queued egress uses the existing distance-priced, goal-directed flood within
the same two bounded lattice phases. A breadth-first flood exhausted the fixed
budget exploring unrelated shelves in the recorded 17-body Ancient return
component. The goal-directed version proves those routes and the native replay
drains all17 bodies with the recorded NPCs retained. This is a geometry/packet
regression result, not a live travel-time or survival claim. Twenty-two captured
unreachable platform searches still refuse under bounded worker budgets while
the controller's timers remain responsive.


Brax boarding reserves each assigned landing column separately while keeping
alignment and flight under the original shared gate. The takeoff planner may
legitimately choose a diagonal trajectory, so independent flight gates would
not establish independent paths. Release the shared flight gate only after a
server-confirmed connected landing; retain the column reservation until the
landed body advances32 wire units onto the platform. This overlaps parking
with the next different-column fall. Every packet still obeys live collision
and declared-flight checks. A same-column follower waits for its own landing
clearance, and one owner cannot release another column's reservation.

City legs share the enclosing route deadline, with a bounded600-second leg
limit. A90-second survival freeze, an ordinary health tick up to60 seconds,
and the walking itself can exceed a separate180-second leg timer. Following
owned recovery under the original route budget is a continuation, not a retry
of an ambiguous transport operation.

The shadow trial was paused by the operator before a fresh all24 successful
migration or the requested new farming hour. The last completed outbound attempt
reached the Graveyard with23of24, on two positively validated lift trips carrying
18and5. This establishes useful route/queue fixes, not an all24 reliability or
five-minute p90 claim. Preserve individual failures and distinguish public route
qualification from private recovery/return attempts.

The native straight queue may advance up to96 wire units (1.5 squares) when its
entire prefix is collision-clear. The former48-unit horizon could strand the
captured five-person offset landing jam; the same retained-body native regression
clears with the existing1.5-square queue convention. Distance-based pacing,
actual-body confirmation, floor checks and final-send collision checks remain
unchanged. This is a bounded regression repair, not a new live migration result.

Ordinary narrow-passage admission and convoy line rules are documented in
[m59-convoy-queues.md](m59-convoy-queues.md).

## Checked crossing overrides: a hop with a procedure of its own (Seafarer's Peak)

`tools/m59-crossing-overrides.mjs` is a table of hops the ordinary exit walk cannot take, and
`Session.travel` asks it on every hop, so **every journey takes them** — the broker's `travel`,
a fleetscript `walk`, the keeper's own relocation, a journey resumed after a survival pause.
Before it, Seafarer's Peak (515) was reachable only through `mana-node node=peak`; an ordinary
`travel 515` planned `516>515` and ended `route_progressing_exits_exhausted` at the r1c19/r1c20
anchors, which straddle two shelves (reproduced offline at 23be8434 by
`m59-crossing-overrides-test.mjs`).

| kind | promise to travel | Peak row |
|---|---|---|
| `entry` | crosses the boundary itself; `crossed: true` = the body is in `to` | `peak-entry` 516->515: `enterPeakFromHills`, the checked cut to the published north opening |
| `outlet` | stages the body where the ordinary exit walk works, then travel crosses as usual; skipped when already staged | `peak-outlet` 515->516: the node return rail to r50c31 |
| `destination` | on arrival, with `arriveAt` inside the box, walks the last part | `peak-stone`: the node approach, both declared falls |

"To the node" is `travel` with `to: "node:peak"` (broker tool), `node: "peak"` (keeper
`/action travel`), or `at: {row, col}` inside the meld box. Arrival in the room is still arrival;
the reply's `at` says whether the square was reached.

**An override is movement, never survival.** It runs under the journey's movement generation, so a
keeper rung that cancels movement (play_dead, shelter, flee) cancels it and the journey suspends and
resumes like any hop — which is the fix for the first Peak failure class, a one-shot script cancelled
by the keeper's own `play_dead` at 516 r39c4 that then simply gave up. A failure ends the journey with
the procedure's own reason (`outcome: 'crossing_override_failed'`); travel does not re-plan around a
room the table exists for.

**Adding one:** a row with `from`, `to`, `kind`, a `node` key (entry/outlet/destination use that
node's objective) or a `run(session, {isInterrupted, deadline})` procedure, a `why` naming the
incident and an `evidence` path. A row with no procedure is refused at lookup.

**Two failure classes fixed underneath it (2026-12-04 receipts):**

- `rail_wait_budget_exhausted` at 516 r5c42 (Animal, twice, 600 s each, full health): every chord of
  that rail traces offline, so it was a body; collision is 2D, so a monster below the ledge that
  cannot climb blocks the rail and has no reason to leave. `walkCheckedRail` takes `bodyStallMs`
  (off by default) and ends a body wait as `rail_body_stall` with the blockers NAMED; the Peak entry
  passes 60 s, re-cuts around the named squares, falls back to the same line, and stops after three
  stalls as `peak_entry_body_stall`.
- The second Peak fall (r25c8 -> r23c10) refused from an early-joined takeoff one square short
  (`geometry_blocked` sliding into wall 143, `fall_changed_before_send`, `fall_blocked_by_body`), all
  UNSENT. `runNodeRoute` now retries an unsent refusal up to three times from the declared lip.

## Live player portals: a held Shadow Rift is a one-way edge while it is live

```bash
node tools/m59-portals.mjs                      # every entry, LIVE or stale, and why
node tools/m59-portals.mjs add --id tos-kocatan --from 50:r12c30 --to 2001:r10c10 --holders t5,t6,t7 --ttl-hours 24
node tools/m59-portals.mjs touch tos-kocatan    # "I just saw it open"
node tools/m59-portals.mjs refresh --watch 120  # a holder's look confirms it every 2 min (needs the broker)
node tools/m59-portals.mjs close tos-kocatan    # gone: no journey plans it from now on
node tools/m59-portals.mjs path 54 704          # what the router plans with the live entries
node tools/m59-portals-test.mjs                 # offline (also in npm run test:movement)
```

**The mechanic, from the kod** (`shadrift.kod`, `portal.kod`, `necport.kod`). The second Shadow Rift
cast with a bound prism creates a `NecropolisPortal` on the PRISM'S square, targeted at the exact spot
the prism was bound at. It is `MOVEON_TELEPORTER`: a PLAYER (monsters are refused) moving onto its
coarse square is put at the bind spot by `UtilGoNearSquare` with `viMaxDistance = 0` — so a body
standing on the landing square makes the move fail with nothing said to anyone. It stays while any
player is in its room and is deleted 30 s after the last one leaves. A body already on the square is not
moved until it steps off and on again. `PrismCast` refuses a portal whose target room already holds
one, so in a chain where one portal lands in the next one's casting room, open the one that lands there
first.

**The registry** is `substrate/portals.json` (gitignored; shape `substrate/portals.example.json`):
casting room + square, destination room + square, `opened_at`, `seen_at`, `holders`, optional `ttl_ms`
and `cost`. `shadow-rift hold=true leadsTo=<room>:r<row>c<col>` writes the entry when its portal opens;
the CLI adds, touches, closes and removes by hand. One open entry per casting room.

**Liveness is the only thing the router asks** (`portalLiveness`): seen within its TTL (default 15 min),
not closed, and not failed since the last sighting. A stale entry is not an edge, ever — there is no
waiver, because the failure it prevents is a body walked to an empty square in a monster room.

**The router.** `findPath` is untouched: it is cached per map and recursive, and a dynamic edge inside it
would poison every cache. `World.route` plans the walking route as before (`_routeOnFoot`) and then, only
when the registry holds a live portal, `planWithPortals` runs a small Dijkstra over "the start" and "just
came out of portal i", with ordinary walking routes as edge costs and `cost` (default 2 hops) per portal.
A portal is taken only when strictly shorter than walking or the only way; chains work
(54 -> 704 plans `54>61>50 =portal=> 2001>2000>2009 =portal=> 350>704`). A route through a portal carries
`via_portals`. Hop counts are rooms, not squares: raise an entry's `cost` if a portal is pulling
journeys that would rather walk.

**The crossing.** A hop of `kind: 'portal'` reaches `Session.crossingOverride` with the hop; it re-reads
the entry (refused without moving if it went stale), then `crossPortal`: refresh the room, find a
teleporter on the registered square (within one square), walk NEXT to it, step onto it (fine step, up to
three times), and read the room back. Crossed = the session's room number is the destination; it then
steps off the landing square and touches `seen_at`. Anything else — no portal on the square, three steps
and still here, landed in some other room — marks the entry failed in the registry and in this World's
`refusedPortals`, and answers `fallback: true`: `travel` logs `portal_fallback` and re-plans on foot (or by
another live portal) from wherever the body stands. It never ends the journey and never retries the
same portal.

**FleetScript** gets it with no new verb: `walk(704)` is a keeper `travel`, so the portal leg comes from
`World.route`. Guarantee `livePortals` makes the route preflight plan with the same registry (green for
an island destination while the rift is held, a warning the moment its entry goes stale).

**Not handled:** a holder's own keeper could plan through its portal if it were ever given a journey
while confined (confinement normally prevents one); a portal is offered to every body, including one
that would rather not visit the island.

## A ledge is not a route: confirmed one-way drops survive the permissive pass

`findPath` plans twice. The strict pass honours `transitOk` (can this room be crossed from the
door I came in by?); when it finds nothing, the permissive pass drops every refusal, because a
refusal is usually the bake being stricter than the world. That is right for the Hollows (2502),
whose 2501 -> 2503 crossing is a declared jump the step mask cannot express, and wrong for a
ledge.

**Measured 2026-12-15 (Pepe, t2).** `travel 2111` from Ugol's Warren Entrance (2500) planned
2500 > 2509 > 2506 > 2510 > 2504 > 2505 > Ko'catan. A Tranquil Place (2509) is two floors: the orc
pit's drain at 22400, whose east edge (`row < 39`, r16c43) leads into the lair 2506, and the cave
at 20800, whose east edge leads to 2500. The upper floor steps down onto the lower at r53-55 and
nothing steps back. The strict pass refused 2509, 2502 and room 27 alike, so the permissive pass
took the shortest refused route, up the ledge: 25 hops at a time between 2500 and 2509 for forty
minutes, every failed walk asking the survival ladder for shelter (the logoffs at 04:53 and 05:36
were that ladder at 131/144 and 134/144 HP, not a flight from full health). The same audit found
every island <-> mainland route planned through the pit (652 of 2,937 sampled pairs changed).

Two changes, `tools/m59-one-way-drop-test.mjs`:

- **`confirmedOneWay` (m59-world.mjs) and `findPath({ transitRefused })`.** The permissive pass
  plans as before, then checks each crossing on its own route that the strict pass refused; a
  CONFIRMED drop is barred and the route planned again (at most eight rounds). When only a drop
  is left the answer is `found: false` with `one_way_drops`, naming them. Confirmed means all of:
  the mover's directed square flood from every square of the entry door misses every square of
  the exit door (a `go` door is several squares and an edge is every boundary square its
  condition selects); the flood from the exit door reaches the entry (it is a DROP, not an
  unmodelled gap); the fine-move flood agrees (doorsteps a fine move climbs: the Hall of Heroes'
  door to 2014, the Twisted Wood's to 37, the Hills' north edge); and the room has no declared
  jump, internal door, moving floor or ceiling, mutable geometry, live door state or blink square
  on the door. The fine flood is bounded (1.5 s per route search, cached per component) and an
  unfinished one confirms nothing. `World.route` also drops a first hop whose door is above a
  confirmed drop from the body's own square.
- **The orc pit is no through-road.** 2506, 2507, 2508 are in `AVOID_IN_TRANSIT` (m59-map.mjs):
  the lair is entered only through the lever puzzle and its other doors are exits.

**Plain `travel` through the caves is still not the measured way to the island.** After the fix,
2500 -> 2111 plans 2501 > 2502 > 2503 > 2504 > 2505 > 2000, the Hollows transit. The island route
(`island-walk`, `tools/m59-island-route.mjs`) walks those rooms with admission into the single-
transit rooms (2502, 2505) and fine guides for the jumps; ordinary keeper travel has neither.
From the caves, go back to 27 and run `island-walk direction=out`.

## One unavoidable refusal does not erase the rest: the permissive pass relaxes as little as it can

Some rooms let a FEW entrances reach every exit and the rest only a few: which exits you can walk
to depends on where in the room you are. Ukgoth (599) and the Sentinel (589) are that shape, and
there the forbidden move happens to be a whole exit, so `substrate/m59-oneway.json` bans it on
every pass. West Merchant Way (545) is the same shape with the forbidden move a CROSSING: a body
entering from 554, 544 or 535 lands in a road valley that reaches only those three exits, while the
south doors to 556 and 546 are on a plateau 1280-1664 units up a face (step limit 384). A body
that came in from 556 reaches all five, so neither south exit can be banned. The directed bake
already says all of this (`transitOk(545, 554|544|535, 556|546) === false`).

**Measured 2026-12-24 (Pepe, t2).** The bake also refuses the Den of Shadows door's last crossing
(568 -> 703; its anchor r6c50 is a door-tile pocket no anchor reaches, though the fleet walks it
daily), so every journey to 703 fell to the permissive pass, which dropped every refusal at once,
545's included. 104 -> 703 planned ...554 > 545 > 556 > 557 > 382 > 350 > 568; the walk at the
plateau face failed, the replan from 545 correctly went west into 535, and the replan from 535
(permissive again, learned hops dropped) went straight back through 535 > 545 > 556. 233 room
crossings between 545, 535, 544 and 200 from 19:07 to 21:02, each journey ending "gave up after 25
hops" or `route_progressing_exits_exhausted` and `keeper:resume_journey` starting it again with an
empty memory. Zoot hit the same wall on 2026-12-22. `confirmedOneWay` could have kept 545's
refusal, but its fine flood needs 1.8-4.9 s in a 50x102 room and is capped at 1.5 s, so it never
confirms there.

**The fix (`_fewerRelaxations`, m59-map.mjs; `tools/m59-545-oneway-test.mjs`).** The permissive
pass now counts the refusals a route ignores (transit crossings the strict pass refused, and
blocked hops, which include the first door `exits()` says is not walkable from the body's square)
and, when the old permissive route ignores two or more, looks for one that ignores fewer within
the danger search's detour budget (twice the hops plus two), honouring the first-hop list,
NEVER_ENTER, NO_THROUGH_ROAD, the avoid set (as hard) and any confirmed drop. The refusals it
chooses are given up as "cross this room toward that door" and handed to the ordinary strict pass,
so danger and walk cost rank the result as always. A route that ignores one refusal is returned
exactly as before. The answer carries `relaxed` and `relaxed_instead_of`.

104 -> 703 is now the strict 104 -> 568 route plus the guild door (...554 > 545 > 535 > 536 > 537 >
547 > 382 > 350 > 568 > 703), and every replan the loop went through takes the same detour. An
audit of 800 random pairs changed 35, nearly all by refusing a crossing the walked tracks never
show: 576 > 578 > 568 / 579 / 826 (the fleet goes 576 > 566 > 567 > 568, or by 599 > 589 > 579),
and 535 > 545 > 556 itself.

Still open: the first-hop `confirmedOneWay` fine flood still costs about 1.5 s on every route
call from a new square in 545 (the keeper's `loop_stall` rows); `exhaustedHops` is still lost on
`keeper:resume_journey`; and a pacer `casting_hold` still counts toward
`exit_candidates_exhausted`.

## The arch at the foot of the slope: a height that is only not yet known is waited for

**Seen on a lab server, An Enigmatic Chamber (2501), on the way from the cave (2500) west to 2502.** The
room comes down a slope from floor 24000 to 15200 (r39 c33 to c17), and from c18 west an arch passes only a
body below about 16828. Refused there with `geometry_blocked` again and again, bots went to the other side of
the room and back for minutes. The baked walls allow the step (floor 15372 to 15200), and the server is sent
no height at all: what refused was our own upper bound on how high the body may still be.

Three faults in it (`m59-vertical-motion.mjs`):

- **No gravity.** The bound came down at the speed a fall STARTS with, 683 a second, so 24000 stayed over
  16828 for ten seconds. The client adds 5120 a second every second (moveobj.h); the bound now uses half.
- **A flight that never ended.** After any step sent as a fall the state is `unmodelled` and stands at full
  height for its window. Each later step onto another floor began the window again, on a slope for ever.
  Now a flight keeps its one window, and the ground walked since is aged beside it.
- **"Not yet" was taken for "no".** The walker crossed the way off. `waitForHeight`, at the one place moves
  are sent, waits (5 s at most) when a landed body could make the step, then proves it again as before.
  Not under attack: hit in the last 5 s, or with a monster within 3 squares, nobody waits.

Nothing is assumed that the client would not do: `m59-vertical-motion-test.mjs` runs the client's own fall
over random ground and the bound is never under it. A body that may be too high is still refused.
`tools/m59-slope-arch-test.mjs` walks the room.
