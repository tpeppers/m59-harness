---
paths:
  - "tools/fleetscripts/**"
  - "tools/m59-fleetscript*.mjs"
  - "tools/m59-livestart*.mjs"
  - "tools/m59-fleet-repl*.mjs"
  - "tools/m59-learnskill*.mjs"
---
# FleetScript, and whether a task is still true of the code

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## Which GENERATION — is this task still true of the code it was written against?

The check above asks whether you are pointed at the right characters. This one asks whether
the script you are about to run still matches the world it was written for, and it is the
same class of quiet failure: **nothing errors, and the breakage presents as the game
refusing.**

```js
import { checkProvenance } from './tools/m59-fleetscript.mjs';
checkProvenance({ pinned: '1fb1f51', touches: ['tools/m59-outfit.mjs'] });
// -> { status: 'green' | 'review' | 'unpinned' | 'unknown', why, changed: [...], behind }
```

Declare `provenance` on the task and `fleetScript` checks it before the lock and before
anything walks (guarantee 9). Call it directly to ask *without* running anything — deciding
whether a script will still work must never require driving a fleet to find out.

| status | meaning |
|---|---|
| `green` | nothing this task depends on has moved since it was last seen working |
| `review` | a dependency changed — it names the files, and the `git diff` to read |
| `unpinned` | nobody pinned this, so **nothing here can tell you** — not the same as green |
| `unknown` | the pin is not in this checkout, or this is not a git tree |

**Drift is not failure, so the default warns and still runs.** Most commits touching a
dependency change nothing a given script relies on, and a check that cried wolf on every one
would be switched off inside a week. Pass `refuseOnDrift: true` on tasks where being wrong
is expensive — anything that spends money at a counter.

**The failure this exists for, 2026-09-07.** `m59-outfit.mjs` worked. Then the fleet moved to
the keeper-process session driver, which put the World in the KEEPER and left the broker
holding a snapshot. Three things broke at once and every one was silent: `map` began
answering `route: {found: null, reason: "...a snapshot, not a World"}` and the script read
"I cannot answer" as "there is no route"; a 30-second RPC timeout was applied to a journey
that takes minutes, so a walk that was going fine read as refused and was **re-issued into
itself**; and the arrival check read `status.where.num`, a field the status tool does not
return. None of it presented as a version problem. The script was not wrong when it was
written — the ground moved under it, and a pin would have said so before it drove anything.

Same mechanic as `m59-research`'s report staleness (`repo_commit` + `sources`, stale when a
cited file changes), applied to an operation instead of a document, and for the same reason:
**a pin is what turns "this used to work" into a checkable claim.**

## ANY ORDER YOU GIVE THE FLEET GOES THROUGH FLEETSCRIPT. Do not write a script.

```bash
node tools/fleetscripts/come-home.mjs          # the shape: declare the errand, run it
node tools/m59-fleetscript-test.mjs            # 100, offline, ~80s
node tools/m59-learnskill-test.mjs             # 21, offline — the CAPABILITY, end to end
node tools/m59-learnskill-test.mjs --live --agent t4 --skill punch \
     --teacher-room 106 --teacher Rook --price 500 --home 39
```

**The second one is the demo: cross the world, spend money at a stranger, and prove the
character is different afterwards.** The other suite pins the GUARANTEES one case per
incident; this one pins the longest causal chain the repository can execute, and it is
deliberately outside the standard offline list because the half worth having is `--live`,
which walks a real body and spends real shillings.

**And it answers "what is food" so your script does not have to.** `splitFood(pack(agent))`
returns `{food, other, meals, kinds, vigor}`, `foodIn`/`nonFoodIn` are the halves on their
own, and `FOOD_KEEP` is a keep list for `sell`, `vault` and `drop_all`. All of it reads the
game's own Food class tree, which is the point: a hand-written list of foods has now been
wrong in FOUR places in this repository, and the same item each time. `spider eye` is one of
the seven things the Duke's tables hand out, nutrition 9 like a slice of pork — it was filed
as sellable stock by `smartloot` and shed by two keep lists, with six hundred of them in the
fleet's packs. Note the shape of the near miss too: an entry of `mushroom` holds all five of
this world's mushrooms and only two are edible, so `FOOD_KEEP` names the two exactly.

Move some characters, buy something, fetch somebody out of a hole — **declare it as a
`fleetScript` and let it compile the safeties in.** Not because a hand-written script
cannot work, but because the record is that it does not: five ad-hoc scripts drove this
fleet in one day and each got a *different* subset of the same mandatory concerns wrong.

The point is not that the traps are undocumented. **They are all documented, in this file,
and they were still walked into** — a rule you have to remember is a rule you forget at
02:00 with a character dying. So they live in
[`tools/m59-fleetscript.mjs`](../../tools/m59-fleetscript.mjs) as guarantees that **refuse before
anything walks**: one driver per fleet, the body held, a health floor on every journey,
waits sized from the journey's own p90, travel issued once and never re-issued while
walking, results read back from the world, the bot's lease taken, and a known trap room
refused outright.

**AND EVERY RUN STARTS FROM THE WORLD AS IT IS (`liveStart`, 2026-11-01).** Before the lock,
per character, the broker is asked: a body a PERSON is piloting is refused, naming the client
pid and how long it has been held, unless the script declares `codeKick: true` (or the
invocation says `codeKick=true`), in which case the claim is released, the keeper is waited back
into the world and the pilot state is READ AGAIN before step 0; a body another LIVE job on the
board holds is refused, naming the job, script and owner pid; a job whose owner is gone (pid dead,
or alive with a different start time, which is pid reuse) is taken over at once with its movement
cancelled first and its row retired. Then each body's room is read with `look` into
`state.startRoom`, and `steps(agent, state)` is built from it. Never plan a leg from the `fleet`
row: for a character a person has been playing, it is where the body stood BEFORE they took it.
That is how Piggy was walked off the island from 2143 while his row still said 537. `legFor` and
`liveRoom` (exported by the fleetscript module, `tools/m59-livestart.mjs`) decide legs from live
state; `substrate/fleetscripts/island-move-in.mjs` on prod is the worked example.

**AND A STEP MAY LEARN ITS ARGUMENT FROM AN EARLIER STEP, BECAUSE SOMETIMES THE SERVER PICKS.**
`walk`, `say` and `fight` take a function of the run state as well as a value — the same shape
`bank`'s `amount` has always had. It exists for the errands where the game names the destination
and names it once: a disciple quest rolls one monster of three, or one NPC of three to five, and
says so in a single private line that is never repeated. A run-time `walk` destination must ALSO
pass `{ candidates: [...] }` naming every room it could choose, because `Number(aFunction)` is
`NaN` and the trap check would otherwise wave it through while looking as though it had checked
it. `tools/fleetscripts/disciple-quest.mjs` is the worked example.

**AND A WALK OUT OF A FARMER'S CONFINEMENT LIFTS IT AND PUTS IT BACK (`confineLift`, 2026-12-28).** A
keeper confined by its farm strategy or station refuses every journey elsewhere, so an errand used to die on
its first walk with "clear confine_rooms for this errand (and restore it after)". Now the compiled walk saves
the EFFECTIVE policy the keeper runs (mode, strategy, station, confinement, hunt, town trips -- the fleet row's
fields; never `policy_orders`, which was stale on prod and would have restored Gonzo to confine [103] / hunt
"spider"), unassigns the strategy alone first (its keys are not orders), clears `confine_rooms`/`hunt` only if
the order copy still confines the walk, and runOne's `finally` pushes the orders back before the faculties are
released and reads the effective policy back after. A save in `substrate/fleetscript-lifts/` left by a killed
run is restored by the next run on that body only while the keeper still looks as the lift left it; otherwise,
and for saves of the first version (no `version: 2`), it is set aside, never pushed. A lockdown is NOT lifted:
the no-combat lock, a posture that owns the confinement, a movement region or banned destination
(`keepConfinement` in `tools/m59-confine-lift.mjs`). Opt out with `waives: ['confineLift']`, or
`walk(to, { keepConfinement: true })` for one walk. A supervisor that lifted first (farm-practice) nests: what
this run finds is what it puts back, and the outer restore runs after.

**Two of those are the ones a hand-written script always misses.**

- **`busy` does not stop the keeper, and it does not stop a bot.** `busy` is broker-side.
  The thing holding the socket is the keeper process, and a DUM bot re-decides about every
  thirty seconds — so an order given without a lease is quietly overwritten and you watch
  a character do the opposite of what you asked while every call reports success.
  `commander_claim` takes work, movement and economy off the keeper and leaves identity,
  mortality, survival and recovery with it. FleetScript does this for every agent.

- **A claim takes the FACULTIES, not the BODY.** A journey already in flight is a *job*,
  and it keeps running through a successful claim: every travel you then issue comes back
  `"<agent> is busy: walk to …"`. Measured 2026-09-04 — three characters stranded in
  Ukgoth, the claim granting movement every eight seconds for six minutes, all three still
  walking the castle patrol's route. `holdKeeper` now cancels the journey right after
  claiming, and that single call was the difference between "refused: is busy" every round
  and all three accepting the new destination.

**When a fleet operation goes wrong for a reason this file already covered, the fix is a
new guarantee in `m59-fleetscript.mjs`, not another paragraph here.** That is the entry
criterion for the list: every guarantee in it is a mistake somebody made twice. Add the
check, add its test, and name the incident in the comment — a refusal that cannot say why
it fired gets deleted by the next person in a hurry.

**THE LIST HAS TO CHURN.** Each entry in `UNSAFE_GUARANTEES` carries `since` and `incident`,
and `guarantees` in the REPL prints them oldest first. That is not decoration: it makes the
entry criterion checkable and, more usefully, makes the ABSENCE of new entries visible. If
the same class of bug keeps happening and the list is not growing, **the loop is broken, and
that is the finding rather than the bug.**

**AND IT IS NOT A WALL — `unsafe` IS THE ESCAPE HATCH.** People who did not write these
rules have to be able to drive this fleet, and some errands genuinely need the thing a
guarantee forbids: a rescue walks into a known trap on purpose. So, shaped like Rust's:

```js
export const script = {
  name: 'rescue-from-ukgoth',
  unsafe: { reason: 'Going into 599 on purpose to pull a stranded character out.',
            waives: ['trapCheck'] },
  ...
}
```

It turns off the guarantees you **name** and leaves the rest running; `waives: ['*']` is the
total waiver and is deliberately ugly to type. A **reason is mandatory** and is enforced at
LOAD time, so a malformed waiver surfaces on `list` rather than with a character already
walking — "I know about the trap" and "I forgot" have to look different on the page. Every
run prints a banner naming what is off and what is still on, and `unsafe` in the REPL
enumerates every waiver in the fleet: an escape hatch nobody can count is just a hole.

`KNOWN_TRAPS` is the same idea for geography. A collision map cannot see a lock, so a room
that cannot be left by any route the bake knows is learned by stranding somebody in it —
room 599 (Ukgoth) is the first entry, and `{ allowTraps: true }` is how a rescue says out
loud that it is going in on purpose.
