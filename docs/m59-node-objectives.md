# Mana Node movement objectives

The source census contains thirteen node bits. `tools/m59-node-objectives.mjs`
provides their locations, entry mechanisms, useful targets, known returns and
observed acquisition conditions. The five-node circuit remains the same five
promoted recipes. A catalog entry or an offline path does not promote another
acquisition circuit.

| Node | Location | Movement evidence / remaining work | Outside action / acquisition condition |
|---|---|---|---|
| Victoria |39 r13c46| Existing connected native/circuit evidence; room38 entrance and return.| Actual live node, confirmed meld box and server verdict. |
| Sentinel |589 r45c32| Existing connected native/circuit evidence; enter from599, one declared running fall, exit west to579.| Running state and actual node. |
| Ancient |579 r52c30| Existing connected native/circuit evidence; three declared falls and exact narrow shelf footing; return north.| Running state and actual node. |
| Badlands |45 r63c46| Existing native mesa route and return; room49 connector is a separate crossing. Populated runs required worm clearance.| Monster survival is separate from geometry. |
| Icky Cave |27 r23c53| Existing quiet native/circuit evidence; trigger in587 r16c4, measured fall, stage r57c45 and separately cross to587.| Inferred fall remains experimental with bodies present. |
| Peak |515 r20c17| Historical quiet entrance/node/return trials and isolated boarding flights; both exact falls pass current native timed geometry. Current post-revert quiet native round trip passed in141.974s at sampled36HP, baseline restored.| No acquisition or town circuit promotion from movement trials. |
| Ice |750 r25c23; chamber r25c20| Current quiet entrance/chamber/return proof in176.986s at sampled36HP via triggers r24c10/11, baseline restored.| A non-node Yeti kill opens sector2 for2s. A separate actual gate-window activation melded after a maintenance-simulated external event; no Yeti combat proof. Closed-gate c21 is native-model legal and in range, but closed-gate activation remains untested. |
| Fey |532 r23c30| Connected quiet Marion/spawn/return evidence for observed karma floors.| Eight rooms align at one extreme; node/player karma must match. Opposite sign lashes10damage. Neutral0 can meld, but later appearance can strip ownership. |
| Underworld |1 r16c16| Existing-body native five-brazier puzzle, bond and portal return evidence; exact high-shelf return keeps60s window.| Already in room1; never request a death. Activate observed `rip in space` before stepping onto it. |
| Ukgoth |599 r27c61| Current quiet public worker staged from the authored eastern arrival, crossed the authentic440-to340/speed16 animation after external injection, used the canonical fall and reached the exact node. A checked outlet action reported599→589. A separate127.883s public return-wrapper trial began at the exact prior node endpoint and freshly confirmed589r21c43, baseline restored. Its confirmed destination is distinct from the earlier crossing record’s old-room position.| Relic of Qor and exact words consume the key. Node appears at hour0, disappears at hour1. Trials simulate the external relic condition; no consumed-key or acquisition claim. |
| Martyr |47 r57c45| Actual externally enabled599portal/47arrival/node/southwrap confirmed in a partial512.520s trial. Separate tail trials authored its exact observed northern landing and confirmed Hermit37r5c4:104.161s for the model plan,124.494s for the public declared executor. Exact join across runs; no single connected complete return claimed.| Five tokens on ground in Ukgoth r25..29,c59..63 plus the required spell open portal/place node. Return portal targets Hermit's Hut37. |
| Avar |2154 r34c52| Current quiet native authored arrivalr16c1/node location/return passed in135.391s, baseline restored. Offline wire paths pass both ways.| Value>=2000 or<=-2000, including equality, creates node for60s. Good rejects negative karma; evil rejects positive;0passes either. No faction or acquisition trial claimed. |
| Mausoleum |1006/1016 r35c5| Guest/demo variants and final chamber column/monster state remain separate objectives.| Guest-only boundary remains explicit; all-node intent does not change game rules. |

Current sanitized native evidence is in
[mana-node-movement-2026-12-01.json](reproductions/mana-node-movement-2026-12-01.json).
Each trial distinguishes a normal authored room arrival, frozen geometry, or a
maintenance-simulated external window. None establishes ordinary world travel,
populated-server survival, or an all-thirteen acquisition circuit.

The Peak historical fall evidence is preserved in
[peak-falls-2026-11-12.json](reproductions/peak-falls-2026-11-12.json). The broad
navigation-mesh rollout was explicitly reverted. Only measured affordances and
source-backed objective information are reused; its mesh runtime, artifacts
and movement adapters are not restored.

Conditional geometry proofs and exact endpoints are recorded separately in
`experiments/check/conditional-node-geometry.json`, reproduced by
`tools/m59-conditional-node-audit.mjs`. These are offline collision-model
proofs, not native server receipts. Existing dossiers retain original scopes.

## Public controller API

```text
mana-node agents=<a,b> node=<key> mode=approach
mana-node agents=<a,b> node=<key> mode=meld
mana-node agents=<a,b> node=<key> mode=return
mana-node agents=<a,b> node=ukgoth mode=stage
```

Ice and Fey default to approach. Other entries default to meld with the actual
node and prerequisites checked again at dispatch. Ukgoth staging reports
`relic_stage_ready` or `inner_path_ready` before any separate consumable action.
Return follows the catalogued local staging goal or explicit portal route; it
does not generally promise the original town. Staging never records a node bit.
Token placement, faction work, spells, guest
entry and relic consumption are not silently supplied by a movement request.

`nodeObjectiveGate(key,state,{purpose})` consumes current native observations.
`approach` permits useful location work; `prepare` guards portal entry or a
consumable; `meld` rechecks the observed node and eligibility. Fey/Avar require
observed node alignment and numeric player karma. `inMeldBox` must come from
the confirmed native body/current node. It bypasses access conditions only,
never guest, existing-body or karma rules.

`nodeAcceptanceCases()` lists all thirteen approaches, known returns and Ice
open/closed controls. Missing entries and unresolved returns remain explicit.
The bounded worker reuses checked rail books before searching. `not-proved`
is an offline planner limit: the controller retains a bounded existing Session
fallback. The promoted circuit remains supported with its own checked bake
and receipts. A worker-only acceptance scan does not exercise every fallback.

Offline controls:

```text
node tools/m59-node-objectives-test.mjs
node tools/m59-peak-falls-test.mjs
node tools/m59-node-objective-acceptance.mjs --run --node peak --out <report.json>
node tools/m59-stones-test.mjs
node tools/m59-node-evidence.mjs --in <private-node-lab-dir> --out <public-evidence.json>
```

The evidence tool projects an explicit whitelist. It never reads a roster and
omits private actor names, account state, credentials and arbitrary source text.
