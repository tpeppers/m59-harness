---
paths:
  - "tools/m59-savelog*.mjs"
  - "tools/m59-minimal*.mjs"
  - "tools/m59-overhead*.mjs"
  - "tools/m59-roomview*.mjs"
  - "tools/m59-recordjam*.mjs"
  - "tools/m59-critic*.mjs"
  - "tools/m59-postmortem*.mjs"
  - "tools/fixtures/**"
  - "docs/m59-evidence.md"
---
# Evidence: the save log, the reports, the room view, the critic, and reproductions

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## WHAT HAPPENED BETWEEN TWO SERVER SAVES — the half no checkpoint contains

```bash
node tools/m59-savelog.mjs                  # the last few windows
node tools/m59-savelog.mjs --write          # append closed ones; the broker does this every 15 min
node tools/m59-savelog.mjs --all --since 7d
```

The server's save holds the **stock** — every inventory, vault, chest and position — and
`m59-shutdown.mjs` keeps two copies of it. What no save can hold is the **flow**: what was
killed, how far anybody walked, what was earned, who died and to what, between one save and
the next. That is gone the instant it passes, and it is the only thing here a checkpoint
cannot give back. So this records flow and nothing else, and **aligns to the server's own
save**.

On a server we run, the checkpoint for that same instant then supplies the stock. **On prod it
does not** — that fleet plays on `76.214.42.186:5959`, which is not ours, and we can neither
hold nor trigger its saves. What the alignment buys there is that our windows begin and end
where the world committed its state, so two of them are comparable and neither straddles a
save. Do not write a plan that assumes a prod checkpoint exists.

The boundary is the server's, **observed rather than assumed**: `GarbageCollecting()` sends
every logged-in player `BP_WAIT` and then `BP_UNWAIT` (`user.kod:2154`, `:2182`), the client
raises those as `server-save`, and the ledger records them. It is not derived from
`[Auto] SavePeriod` — that lives in a config no tool here can read, and an assumed boundary
files one build's events under another's account.

Every window carries a `provenance` block: the prod harness SHA, the deploy tag, the **private
repo pin** and the DUM head. The private pin is the one that describes the whole fleet, code
**and orders** — two windows on the same harness commit with different loadouts are not the
same experiment. `promote.mjs` moves that pin as part of every production promotion.

**NEVER A COUNT WITHOUT ITS OPPORTUNITY.** `deaths per day` fell 84 → 5 across a fortnight of
`#movement` work while the journeys QUADRUPLED — the honest figure was 20.7 → 0.3 per thousand
journeys, a sixty-nine-fold improvement the daily count understated fourfold. So the denominator
is recorded beside every rate, and `deaths_per_1000_journeys` is **`null` and never `0`** when
no death in the window was classified.

**And the reader says what it did not count.** Each window carries `unaccounted`, naming every
event kind present that nothing tallies — because a reader's failure mode is not a crash, it is
a number that is wrong while everything around it still adds up. The first draft of this read
`k.what` for a kill against a ledger whose field is `creature`: correct totals, empty breakdown,
nothing anywhere saying so. `m59-savelog-test.mjs` (68, offline) pins that case and seven more, and crosses the
ledger-to-reader seam with the real `recordEvent` rather than rows it wrote itself.
[`docs/m59-evidence.md`](../../docs/m59-evidence.md) has the argument.

## The reports, and the two questions people actually ask

```bash
node tools/m59-minimal.mjs         # six numbers: min/max/avg max health, kills per minute
node tools/m59-overhead.mjs        # worst first: travel + trade against fighting
```

Asked for a "minimal summary", run the first: the same request gives the same shape every
time, so two readings can be compared. **Kills come from the ledger, never from a keeper's
own tally** — `Autopilot.tally.kills` is emptied in the constructor and keepers restart
constantly. Asked who is not fighting, run the second, and **read the castings column
rather than the reagent pair**: castings are `min(elderberry, herbs) / 2`, so 3/94 is ONE
casting and reads as well stocked to anything that sums. Both are explained in
[`docs/m59-operations.md`](../../docs/m59-operations.md).

## Asked WHERE a room goes wrong, rather than how often

```bash
node tools/m59-roomview.mjs 599            # one self-contained HTML file for that room
node tools/m59-roomview.mjs "Cragged"      # by name; two rooms share that one, and it says so
node tools/m59-roomview.mjs --list         # every room with a baked route
node tools/m59-recordjam.mjs --room 108 --region 38,25-48,29   # a live jam, sampled for 5s, as a redacted fixture
```

**Asked to capture a traffic jam as a test case** — a line of rats in a one-square sewer
pipe, a doorway with a crowd in it — `m59-recordjam.mjs` reads the fleet's own keepers in
that room over loopback, unions what they see for a few seconds, keeps one line for
anything that stood still and a trace for anything that wiggled, redacts every player to
`player A…`/`stranger A…` so the file can be committed, and measures the fine floor under
the region off the BSP so a needle test has the corridor and not just the bodies.
`tools/fixtures/sewers-108-row27.json` is the first: six giant rats one per square centre
on row 27 of the Sewers of Barloque, columns 39–41 exactly one square wide, and two
characters oscillating in the gaps for seventy seconds. `tools/fixtures/spidertrap1.json`
is the second, built from a single snapshot rather than a run: a character crossing the
Cragged Mountains (578) south to north on a journey to Barloque, held for twenty minutes
at `r45c16` by a black spider at `r44c13` — boarding the baked line from the west anchor and
slipping at the same index every seventy seconds, aiming an undeclared fall two rows north
with the spider on the line and never taking it, vigor falling four a minute — with its
vitals, load and policy under `subject` and the ledger's own rows under `trap`. A jam
fixture records the bodies; `m59-recordjam-test.mjs` checks every one on disk is still
roles and not names.

"Ukgoth crossed 7 times out of 190" is true and tells you nothing about where. This draws
the room the way the mover sees it — the coarse grid, the BSP floor, the step degree, the
.roo walls — with the baked route, the packets the rail actually sends, the declared
fall-jumps and the tactics ledger's failures plotted on top of it. Hovering a square says
what every predicate thinks of it. **Its first run answered a question that had cost two
sessions**: square `r5c65` in Ukgoth is walkable, has seven of eight mover steps out and zero
refused approaches, and 84 boarding failures happen on it — so the geometry is not what is
refusing, and `no_ground_gained` is firing on a walk the map supports.

Everything it draws is read through the modules the broker moves on, never re-derived: a
debugging view that computes its own geometry is a second opinion about the map rather than
a look at the one in play. It reports the step-mask count for the same reason — without
masks the picture is of a map the fleet is not walking on.

**It never writes a character name.** The ledgers it reads are full of them, including
inside the game's own sentences (`### <agent> was just killed by a groundworm`), so every
string it embeds is redacted against this machine's rosters. `/substrate/roomviews/` is
gitignored: the pages are derived, and regenerating one is a second.

## THE TWO ANSWERS THIS REPOSITORY IS NOT ALLOWED TO GIVE

```bash
node tools/m59-critic.mjs                       both lenses, worst first
node tools/m59-critic.mjs travel --since 48h    the non-PVP travel deaths, as bug reports
node tools/m59-critic.mjs node                  the stones, as missing affordances
node tools/m59-critic.mjs --rubric              the gates a verdict has to clear
```

Two questions come up constantly and both have a comfortable answer that is TRUE AND CLOSES
THE FILE. `.claude/skills/m59-critic/SKILL.md` is the voice that refuses them; the tool is the
cheap wide net under it and judges nothing.

**A TRAVEL DEATH THAT IS NOT PVP IS A CODING DEFECT.** The operator's axiom, and it is the
strong claim rather than the polite one: *top-tier players do not die to monsters for months to
years at a time, while playing intoxicated.* Not "rarely" — it does not happen to them. So the
gap between this fleet and that player is code, and the death is a bug report the fleet filed by
dying. Measured over 2,859 postmortems: 1,330 died `travelling`, 1,268 of those to a monster,
and **1,131 of them died with the keeper's own longest pass block over sixty seconds.** Eighty-
five per cent died while nobody was looking. `Ssss`, level 55, was stationary for 156 seconds
while twelve things killed it. **"Killed by a spider" is the observation, not a reading of it**,
and it is inadmissible as a finding — as are "overwhelmed", "unlucky" and "the roads are
dangerous". PVP is the one exemption and it must be SHOWN: a named non-fleet player, never an
unresolved `<dynamic …>` id, which is the mistake that turned six trolls into a PVP death once
already.

**"UNREACHABLE" IS A FACT ABOUT `substrate/m59-falljumps.json`, NOT ABOUT THE WORLD.** Every
mana node stands where a person can walk to it in the retail client — they are easter eggs and
players get them. So the agent is in that room BECAUSE the model is missing a jump, a ramp, a
passage or a trigger, and finding which IS the errand rather than the obstacle. The file
declares eighteen jumps in seven rooms (2026-10-31), and the column that predicts which stones the mover calls
reachable is not the terrain — it is **whether somebody wrote the jump down**. Room 27 is the
proof: four measurements called it unreachable on a night the operator had already melded it.
The "needs new jumping mechanics" row has since been wrong twice in one day (750 is one square
off, inside the meld box; 45 is three). `unreachable`, `impossible` and `needs new jumping
mechanics` are inadmissible as terminal verdicts. Name the missing affordance, or name the tool
that would find it.

Both lenses take a verdict through five gates — cite, mechanism, class, deliverable, and the
excuse argued at its strongest and then beaten — and `ingest` rejects one that fails any of
them. **The gates are the product.** A critic that can be talked past is a style guide.

- **A claim that contradicts what is already written down needs a reproduction before
  anything is decided on it.** The bar is two things at once: the claim cuts against this
  file, the kod or the extracted indexes, **and** something is about to be decided on it.
  Then measure the thing that must change if the claim is true — the purse before and after
  each call, not the wording of one response — and **repeat the call**, because "it stopped
  after one" and "I only asked once" produce identical evidence. The worked example, and
  why prod cannot answer this kind of question at all (the fleet is being driven, so the
  subject walks away mid-experiment), is in
  [`docs/m59-economy.md`](../../docs/m59-economy.md#the-reproduction-that-settled-it).
