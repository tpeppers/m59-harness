# Seafarer's Peak — room 515, r20c17

## Production FleetScript entry

In the deployed FleetScript REPL, keep the runner open through the `NODE`
receipt. Supply the exact game endpoint verified against the selected roster.

```text
mana-node agents=<agent> node=peak mode=meld expectedGame=<host:port>
```

The script now travels to The Hills (516) and lets the same keeper take the
checked fine opening into Peak (515) before climbing to the node. The former
coarse r1c19 anchor used a different shelf and repeatedly exhausted exits.
Characters already in Peak start at their current confirmed footing.
This includes characters left near r38c25 by an earlier failed attempt. The
planner can join the measured rail there through a checked walk. A planner
startup failure stops movement and is reported in the `NODE` receipt.

On December 2, 2026 a quiet native regression started at The Hills' normal
arrival from Druid Hills, crossed the north boundary at r1c20, made both
declared falls inside Peak, and melded the live node. The run took 263.736s
at 36/36 HP. The server reported the meld, and MAX mana settled from 21 to 27.
The isolated baseline was restored. This was an authored arrival in The Hills.
Receipt SHA-256 `4bd28773d63f96c48d13531df87f13133f6e9d1c42bf6b98c247da2f6d623b13`.

## 2026-12-01: normal-entry room traversal verified on the current controller

A current quiet native run started at the normal room-local entrance r50c31,
reached r20c17 through the two independently declared running falls, and walked
back to r50c31 in **141,974ms**, with sampled **36HP** and the native baseline
restored. No node activation, monster survival or ordinary town approach is
claimed. The broad NavMesh rollout was reverted; this run uses the existing
checked rail/native movement controllers. The two fall declarations retain
their historical exact-landing evidence and pass current timed-motion proof.

See the sanitized current receipt in
`docs/reproductions/mana-node-movement-2026-12-01.json` and historical flight
proofs in `docs/reproductions/peak-falls-2026-11-12.json`. This supersedes the
old normal-boarding uncertainty below, without promoting acquisition/circuit
status.

## 2026-10-06: upper-stair section verified; normal boarding still missing

A quiet native character started at an **authored high staircase point**, client
x5824/y24000, floor 8448. It walked to x7952/y25584 on 11136, made one
model-checked timed fall to x10128/y23408 on 10080 (zero confirmed XY error),
walked to r20c17 on 11104, and returned on foot to the normal entry r50c31.
105,452 ms, 59/59 HP, owned native baseline restored. No activation. This is a
partial section proof, not entrance-to-node access. Receipt:
`node-path-1791338329191.json` in the full report's private evidence directory.

The original a15c90a7 planner refused the same high-start objective. Repairs:
failed low takeoffs no longer erase landings for later high takeoffs; raw
candidates undergo actual-centre-floor, timed wall/body-radius and integer-wire
proofs before consuming the branch budget; the redundant downhill-only gate is
removed while shared fall bounds remain. `m59-node-jump-audit.mjs` gives rejected
predicates and wall IDs from an exact body seed. No new declared jump or circuit
promotion was made.

The first partial trial refused `fall_start_unsettled` at takeoff and sent no
fall. The local lab runner honors the existing settling timer before confirming
and proving the fall again. Keep that refusal receipt too:
`node-path-1791338127553.json`.

The normal entrance is still client x31232/y50688 on 5056. Repaired two-fall,
branch-four search tested 14 closures and did not connect it to the upper stairs.
Next question: where is the retail player's first legal boarding edge onto the
western upper staircase? Do not seed from a coarse square's highest shelf or
repeat the older million-point flood without a new edge/predicate hypothesis.
See [the full report](../../../../docs/m59-vale-peak-node-pathing.md).

## 2026-09-28: `peak_lower_shelf_boarding`

Quiet local shadow trial `peak-1790612701261` started r50c31,
client (31232,50688), floor 5056. A bounded normal walk stopped after 28 steps
at r38c25, client (25552,38304), **still floor 5056**. Receipt says
`kept ending up somewhere other than the planned square`. Health stayed 20/20;
no activation, administrative recovery to room 52 afterward.

Exact-endpoint floods from the entrance at 128 and 64 units visited 57,909 and
229,775 points respectively, reached zero meld-box points, and had highest floor
8896. These are planner bounds, not proof of impossibility. Runtime files:
`peak-flood128.json`, `peak-flood64.json`, `peak-1790612701261-commands.jsonl`.

Do not seed a new plan from a representative point in the reported square: `m59-gap 515
--from 38,25` selects footing (24704,38016) on **12432**, 7376 above the actual body. Its
`peak-frontier.json` output is retained as evidence of that starting-state
mismatch, not as the live body's frontier. The square centre (25088,38400)
itself is on 5056; calling 12432 the centre height would also be wrong.

Next experiment: sample a boarding chain from the actual (25552,38304)/5056
floor, keeping every rise at or below 384 client units and checking the exact
body radius. Test a finer/lattice-shifted approach to the 8896 frontier before
inventing a jump. Jumps do not buy height. Roomview: `m59-roomview.mjs 515`.

The follow-up actual-phase audit seeds the exact stopped body, without snapping:
64-unit phase (16,32) visits 228,323 points; 32-unit phase (16,0) visits 914,598.
Neither hits its 1,500,000 cap. Both have zero meld-box samples, highest floor
8896, and nearest r25c13 on floor 5824. See `peak-actual-phase-floods.json` and
`peak-phase-audit.mjs`. The next experiment should inspect an alternate entrance
or a specific wall-459 collision disagreement rather than repeat this flood.

`peak-highest-frontier.json` records the exact highest visited point at the
128-unit resolution: client (7296,12288), floor 8896. Its immediate neighbors
descend or remain level; there is no adjacent higher point in that sampled
component (`peak-upper-boundary.json`). A jump to the node would have to gain
height. The remaining question is an alternate fine passage, not a larger jump.

Reusable bounded recipe: `node-trial node=peak row=50 col=31 route=coarse
quiet=true` through FleetScript. No verified route, meld, or walking escape yet.
