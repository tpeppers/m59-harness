---
paths:
  - "tools/m59-movement*.mjs"
  - "tools/m59-rout*.mjs"
  - "tools/m59-coords*.mjs"
  - "tools/m59-fineclimb*.mjs"
  - "tools/m59-falljump*.mjs"
  - "tools/m59-safelegs*.mjs"
  - "tools/m59-collision*.mjs"
  - "tools/m59-crossingtrial*.mjs"
  - "tools/m59-portals*.mjs"
  - "tools/m59-needle*.mjs"
  - "tools/m59-epoch*.mjs"
  - "substrate/m59-falljumps.json"
  - "docs/m59-routing.md"
  - "docs/m59-coordinates.md"
---
# Movement: the collision map, coordinates, tolerances, and the #movement tag

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## The collision map is EVIDENCE ABOUT A SERVER, NEVER AUTHORITY OVER ONE

`substrate/m59-map.json` carries baked BSP, sidedefs, sector heights and wall chains, and
the broker validates every in-room move against them with the same rules the stock client
uses — because the server accepts whatever coordinates you send and expects the CLIENT to
enforce collision. Using the server as a collision oracle is how bots walked through walls.
**A move that cannot be validated is refused, not retried**; `TERMINAL_MOVEMENT_REASONS`
in `m59-movement.mjs` is the closed list of failures no other heading can fix, and they
propagate instead of looping, which is what stops a bad route being learned.

```bash
node tools/setup.mjs routes        # bake the routing table; `all` runs this, before the broker
node tools/setup.mjs doctor        # says whether the table on disk carries masks
node tools/m59-routes.mjs          # what is baked, and whether it matches the map
```

**Read [`docs/m59-routing.md`](../../docs/m59-routing.md) before changing any of it.** The five
things that will otherwise cost you a day: the router must plan on the map the mover
enforces (`moverStepLands`, not `stepAllowedByCollision`); an anchor belongs to a
DESTINATION and not to a direction, and getting that wrong does not fail, it arrives
somewhere else; a stale map is a warning rather than a refusal, on purpose; a safe spot is
a pocket the router frequently cannot plan out of, which is what breadcrumbs are for; and
**exits are not doors and are not 1:1** — a failed return trip is the normal case and is
not evidence of a one-way door.

Movement — [`docs/m59-routing.md`](../../docs/m59-routing.md):

- **A COORDINATE NEEDS ITS SPACE AND AXIS ORDER.** MCP tools use named `col`/`row` fields, positional movement helpers use `(col,row)`, geometry/KOD grids use `(row,col)`, and the movement payload is serialized Y then X. Use `rNcM` or named fields in human-facing text and read [`docs/m59-coordinates.md`](../../docs/m59-coordinates.md) before changing a boundary; existing command and artifact encodings are compatibility contracts.
- **THE FINE GRID IS THE REALITY. A SQUARE IS A SUMMARY, AND ON INTERESTING GROUND IT IS A FALSE ONE.** Ask the coarse grid where the floor is and it answers per square; ask it about a ledge and it lies. `r40c52` in the Ancient Place is `walkable: true` with NO FLOOR AT ITS CENTRE — 21 of 49 sampled points inside it are standable and the middle is not one. `r38c30` is `walkable: false` and you jump onto it anyway, because the footing is a sliver. `r40c33` spans 3520 to 10880: the valley floor and the high ledge, one square, one number. Every movement decision that matters — where to stand, whether a step lands, whether a jump clears — has to be asked of the BSP at fine resolution. Three separate failures in one day came from forgetting it: a walker aimed at square centres stepped off the ledge after thirteen waypoints, a jump finder could not see `r40c33` → `r40c32` because both halves are one square, and a height profile read off single fine points swung ±7000 because one unit either side of a ledge edge is a different sector. Use squares to talk to humans and to index the bake; use fine coordinates when the rubber hits the road.
- A `go` exit whose destination room IS this room is a DOOR BETWEEN TWO HALVES OF ONE ROOM, and a room graph discards it as a self-loop. Eleven rooms have one; it is why travel to 41 said "no route".
- A body in the way is not a wall and not a clearance — the client tests the move's ENDPOINT, lets you end inside the zone while moving away, and SLIDES. Two spiders 25 apart are passable; a clearance model says they are not.
- "One square wide" is a fact about the coarse grid. The .roo under Twisted Wood's one-wide corridor is 82–110 fine units, not 64.
- Melee reach is a disc of radius 2–3 SQUARES, and fine coordinates do not exist to it.
- A logoff ghost and an item on the ground have NO collision — `MOVEON_YES` on the wire — and a body list that counts any object reads a mushroom as a crowd that never leaves.
- A one-square pipe is TWO lanes: keep to the right wall for your own direction of travel and two characters pass; both aim at the centre line and they stall nose to nose. `keepRightAim`, always on.
- A journey's retreat may be the EXIT: crossing breaks every attack, so the onward square is a wall of `kind: 'exit'`, and the mending happens at the first wall on the far side.
- IN A CROWD THE ONLY WALL IS THE EXIT. 57 of 89 road deaths on one day were characters that had STOPPED at a "wall" in a room of 9–18 monsters and stood there for minutes; the divert rule sent them there at the first scratch. At or above `travelStopMaxThreats` (6) a journey makes no stops and a retreat considers only the exit. And a wall we can walk back from is always eligible — "reaches the exit" is an addition, never the gate; redefining it as the gate told a character in the Cragged Mountains there were no walls.
- A safe wall is the two grids disagreeing — measurable, dose-responsive, and the same fact that fragments the routing view.
- A planned trip accepts the risk of a FIGHT — but no longer of a death. **Corrected 2026-08-21:** this line used to read "the way out of an attack during travel is always THROUGH", and a journey held the keeper inert to enforce it. That is how Cccc was walked out of a sanctuary at 27% health and eaten in twenty-two seconds. Walking through is still the answer to being *hit*; it is not the answer to being below the flee line, or to losing health faster than the road ends. See `travel_guard`.
- `ms_since_moved` is about the KEEPER, not the character, and reads as a stall during every errand.
- A stall detector that requires STILLNESS misses the commonest way to stand still: a two-square shuffle against a wall resets it on every sample. Ask the damage rate instead.
- A keeper whose event loop is BLOCKED is silent, and the server logs it out at 30 s. The keeper profiles itself: a `loop_stall` row carries `hot:` and `callers:`, and the callers half is the cause. The needle solver is on a 400 ms clock (`M59_NEEDLE_MS`) because it was 29 s in a crowded room.
- IN A KILLING ROOM THE CROSSING IS WALL TO WALL, AND ALL THE THINKING HAPPENS ON A WALL. In `SAFE_LEG_ROOMS` (Ukgoth, 599) `travel` walks legs of at most 14 steps between safe walls, inside the corridor baked tracks have walked, and re-plans only while standing on one (`m59-safelegs.mjs`); the stop is a plan of at most 150ms, never a wait. Before it, planning in that room (`sheltersAlong`, `threatsHere`) blocked the keeper loop 1.6-5.2s at a time, in the open. `m59-crossingtrial.mjs` is the measurement; docs/m59-routing.md "Safe-spot legs".
- `start_has_no_floor` usually means the position and the geometry are from DIFFERENT ROOMS, not that the map has a hole — 1,535 of 2,361 hop failures in one window, mostly leaving a 10x13 room with every square walkable. It is `position_outside_room_geometry` when the coordinates are off the map.

- **A TOLERANCE CARRIES ITS UNIT TOO, AND A TOLERANCE LARGER THAN THE DISTANCE IS A REQUEST
  SATISFIED BY DOING NOTHING.** `arrive_within` is in KOD units — 64 to a square — so the
  broker's own schema default of **40 is 640 CLIENT units, two thirds of a square**, and the
  schema says so in as many words. What makes it a trap is that omitting a parameter is the
  commonest thing a caller does, and on a ledge, a jump take-off or a fine rail, two thirds of a
  square is the difference between the route and the drop.

  **Measured 2026-09-12 on a fine rail.** A 93-client-unit aim passed with `arrive_within: 8`
  (128 client units) produced **sixteen consecutive legs of `arrived: true` with the body
  stationary**, 96% of travel wasted and 64 revisited points. Independently, in the same
  session's step capture, **5 of 76 legs report `arrived: true` having moved less than one
  square**. The mover is behaving correctly throughout: it was asked for something it had
  already achieved.

  This is the SECOND instance of a shape already written down — `walk_to`'s fallback once had a
  1.5-square tolerance, so stepping one square out to cross an edge reported arrived with zero
  steps. Two instances make it a class rather than a bug: **scale the tolerance to the leg**, or
  a short final approach does nothing and says it worked.

  **The fleetscript constants are a hazard rather than a demonstrated defect, and the
  distinction is worth keeping.** `m59-fleetscript.mjs` passes `arriveWithin ?? 6` (96 client)
  and `?? 3` (48), and `m59-fineclimb.mjs` a constant 6. For a square-to-square walk the target
  is about 1024 client units away, so those are a tenth of the distance and fine. They bite only
  where the approach is shorter than the tolerance, and nobody has shown that fleetscript walks
  that short. The acute instance was a caller passing 8 against a 93-unit aim.

  **The durable fix is a refusal, not this paragraph.** A walk whose tolerance exceeds its own
  distance should say so before it sends — which is a guarantee in `m59-fleetscript.mjs`, per
  this file's own rule that a repeated operational failure becomes a check rather than another
  note. It is unwritten because that file was being edited by several sessions the night this
  was found, and a core-file conflict costs more than the fix saves. Worth doing when the tree
  is quiet.

- **A COORDINATE CARRIES ITS UNIT. THERE ARE THREE SPACES AND `FINENESS` NAMES TWO OF THEM.**
  `FINENESS` is **64** in kod (`blakston.khd:1163`) and **1024** in the client
  (`clientd3d/drawdefs.h:42`) — the same identifier, 16x apart. The wire also subtracts one
  whole square, and sends **row first**, which the client stores as **y**: `row` IS `y` and
  `col` IS `x` (`clientd3d/server.c:176`). Use [`tools/m59-coords.mjs`](../../tools/m59-coords.mjs)
  — `squareCentre`, `protocolPoint`, `clientPoint`, `asClient`, and
  `expectUnit(p, 'client', where)` at every boundary. A bare number is refused, because a
  number cannot say whether it is 1, 64 or 1024 to the square. What it cost without this:
  `9fb1ad3`, kod PROTOCOL units fed to `floorBaseAtClient`, which wants CLIENT ones; and
  `abec3ac`, a declared jump that aimed at `col*64+32` — the square CENTRE — when the entire
  point of declaring it was to land somewhere specific. The arithmetic was never wrong.

- **THE SERVER IS TWO-DIMENSIONAL. HEIGHT IS OURS.** `CanMoveInRoomFine`
  (`blakserv/roomdata.c:235`) tests `ROOM_FLAG_WALKABLE` and a 2D `monster_grid`, and takes
  no z at all. Every height rule — `GetFloorBase`, falling, and the 24-unit step limit at
  `clientd3d/move.c:55` — exists **only in the client**, and we are the client. Two
  consequences that look unrelated and are the same sentence: **monster collision is
  height-agnostic**, so a body ten feet below a ledge still blocks a walk across it; and
  nothing upstream will ever stop us walking up a cliff. When a plan is refused for a reason
  that makes no three-dimensional sense, you have asked a 2D authority a 3D question.

- **A COMMIT THAT CHANGES HOW THE FLEET MOVES CARRIES `#movement` IN ITS MESSAGE.** The
  ledgers are keyed on that tag, so evidence recorded before it resets rather than being
  averaged in for ever. What it cost to not have this: Ukgoth's north door read
  `refused 182, crossings 0` — a boundary never once crossed — on a day it was crossing in
  three seconds six times out of six, and the tactics ledger answered "27% of crossings ride
  a rail" over five days against 48.5% over the last ninety minutes, because a third of the
  file was a bug fixed days earlier. **A counter that cannot come down is not a measurement,
  it is a monument.** No clock fixes that — a fortnight of quiet evidence is still good and
  four-hour-old evidence is worthless if the mover was rewritten in between; the clock does
  not know what changed and the commit does. Uncommitted movement code is its own epoch, so
  the half nobody has to remember works on its own. `node tools/m59-epoch.mjs` says which
  epoch is in play and which commit declared it, and **`npm run test:movement` is the dozen
  offline suites such a commit has to clear** — it baselines the already-red ones BY ASSERTION
  NAME rather than by count, so a new failure is caught even when the total is unchanged; the standard, and how to add a domain, is
  in [`docs/m59-evidence.md`](../../docs/m59-evidence.md).

- **A LIVE PLAYER PORTAL IS A ROUTE EDGE ONLY WHILE ITS REGISTRY ENTRY IS LIVE** (`tools/m59-portals.mjs`,
  `substrate/portals.json`, docs/m59-routing.md "Live player portals"). `World.route` splices it in over the
  walking route (never inside `findPath`, whose caches assume a static graph); `Session.crossingOverride` crosses a
  hop of `kind: 'portal'` and READS THE ROOM BACK. A crossing that does not land marks the entry failed and answers
  `fallback: true` — travel re-plans on foot; it must never end the journey or retry the same portal. Nobody may
  stand on a portal's LANDING square (the server places with `viMaxDistance = 0` and fails in silence), and a
  chain whose landing room is the next portal's casting room must open the portal that LANDS there first, then the one
  cast there (`PrismCast` refuses a portal whose target room already holds one).
