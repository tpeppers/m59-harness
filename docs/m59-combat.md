# What to fight, and what it costs

For immediate player orders, ambushes, scripted combat sequences and live ground
effects, see [Combat mode](m59-combat-mode.md). Ordinary farming rules below
continue to apply outside an explicit combat override.

Split out of [`CLAUDE.md`](../CLAUDE.md). The engagement ceiling, the spawn tables, the undead clock and the armour arithmetic.

- **THE ENGAGEMENT CEILING IS A PROPORTION NOW, IT HAS ONE HOME, AND IT USED TO HAVE FOUR.**
  `refuseEngagement` and the three other gates that decide what a character may be hit by
  all spelled `level + (maxThreatOver ?? 6)` separately — four copies of the quantity this
  repository has learned always ends up with two answers, and this is the one where the
  second answer is a dead character. They now all call `threatCeiling()`.

  **A FLAT BAND IS A DIFFERENT BET AT EACH END OF A ROSTER.** `+24` widens a 45-health
  character by 53% and an 88-health one by 27%, so one policy was reckless for the small and
  timid for the large. The default is now `{mode: 'percent', value: 150}` — max health IS
  the level here, so 150% is the same bet everywhere. `{mode: 'flat', value: 25}` is still
  available and is the right answer when a fleet is levelling past a fixed prey and wants
  the band to stop growing with it. **The mode is explicit** so the two can never silently
  disagree, and it is settable over MCP (`autopilot threat_ceiling=…`) and from a doctrine
  (`prey.threat_ceiling`).

  Two directions it deliberately fails safe. **An unknown max health returns null and every
  caller reads null as "refuse"** — a ceiling that defaults open is the one that kills
  somebody. And **an unusable setting falls back to 150%, never to "no ceiling"**.

  `max_threat_over` is still accepted, still stored, and **no longer consulted** — and the
  broker says so in its reply rather than letting it become a silent no-op, which is the
  failure [`CLAUDE.md`](../CLAUDE.md) exists to keep naming.

## Karma and kills — the server's arithmetic, not a sign test

A kill is an act worth the NEGATIVE of the victim's karma, scored by player.kod
`CalculateKarmaChangeFromKill` / `CalculateKarmaChangeFromAct`. `killKarmaChange(killer, victim)`
in `tools/m59-spawns.mjs` mirrors it line for line (hundredths of karma; cites in the comment), and
every karma gate — `karmaSafe`, the keeper's `karmaForbids` (karma_strict: pulls, fight-back,
sparing, cooperative, needle, wedge, roomOutranksUs), `capBlockers`, the planner's `farmKarmaOk`,
`preyFor` — reads it:

- **A karma-0 creature is never refused, for anyone.** The act is worth 0 and the kod returns 0 before
  anything else. Narthyl worms, the faction soldiers (Duke / Princess / Rebel troops inherit
  FactionTroop's 0, troop.kod:189 — the spawn index now walks the class chain for viKarma), slimes,
  yetis, brambles, the Xeochicatl elementals.
- **With the character's karma known, a kill is refused only when its change is NONZERO in the protected
  direction**: good (Shal'ille) must not fall, evil (Qor) must not rise, neutral must not move away from
  0. A same-sign victim weaker than the killer is free (a karma-20 Shal'ille may kill a -10 larva; a
  karma -20 Qor may kill a +10 fungus beast).
- **Any nonzero cost counts, however small.** Shal'ille needs karma >= 10 x spell level to cast at all
  (spell.kod:482), and small costs add up.
- **Karma unknown** (stat not on the wire yet): the sign rule — good takes <= 0, evil >= 0.
- **The live server runs the kod AS WRITTEN, BUG INCLUDED.** The monster-kill call (player.kod:4920)
  drops `bIsMob=TRUE` on a misplaced parenthesis, so monster kills score on the player path: swing 10,
  divisor 1, about 5x the intended size. Animal's fungus-only stretches and Janice's frogman run fit
  swing 10; Loial's 2026-12-25 kills in 544 are consistent with it (starting fraction assumed 7.00), not
  with 6. `KILL_KARMA_AS_RUN` is the default; `KILL_KARMA_AS_INTENDED` is the fixed-server reading. The
  sign (and zero versus nonzero) never differs between them, only the size. As run, a Frenzy
  also zeroes monster kills; the gates ignore that (and the newbie/arena exemptions), which only refuses
  more.
- **The prey recommenders** (`preyFor`, `scorePrey`) allow karma-0 prey for a school but rank prey that
  actually moves karma toward it first, and never recommend a faction soldier (`political_troop`).

**FUNGUS BEASTS ARE +10, NOT 0** — in kod (fungbst.kod:59) and on the live server: 316 of Animal's 317
fungus-only five-minute stretches lowered his karma, and Loial went 7 -> -1 in three hours of 544 larvae
and fungus beasts (a larva kill RAISES a good character, so only positive fungus explains the fall). A fungus beast costs a karma-7 good character 0.86 a kill, and fungus-only farming settles a
good character at -10. So a good `karma_strict` character above karma -10 still refuses them on the
strict paths. Note that the MAIN hunt (`findCreature` in passFarm) does not consult karma at all: a
creature named in `hunt` is hunted whatever the karma gate says; `karma_strict` governs the other paths.

## Prey: what is worth fighting, and what is not

- **SOLDIERS ARE NOT SPAWNED BY ROOMS, THEY ARE SUMMONED BY FLAGPOLES — AND A NEUTRAL
  FLAGPOLE SUMMONS NOTHING.** `substrate/m59-spawns.json` lists one huntable soldier in the
  whole world (a rebel soldier in the Sewers of Jasper) and that is not an omission: troops
  have no room spawn table. `flag.kod` generates them on a timer from the flagpole object —
  `FACTION_DUKE -> &DukeTroop`, `FACTION_PRINCESS -> &PrincessTroop`, rebel likewise — and
  the function returns immediately `if piFaction = FACTION_NEUTRAL`. Troop availability is a
  property of the TERRITORY GAME, not of the map: it depends on which flagpoles players have
  claimed, and it changes without warning.

  Setting `hunt` to a soldier when none are present is therefore not a harmless miss. The
  keeper finds nothing, roams looking for it, and roams somewhere it has no business being —
  which sent Sweetums out of Ileria into the Decaying City of Brax, where six narthyl worms
  killed it, and left three others stalled on "no safe wall here and nowhere better to go".

  **The flagpoles are already under the fleet's feet.** Thirty-one rooms declare
  `viFlag_row`/`viFlag_col` and thirty are rooms this fleet already hunts in or walks
  through — 534 Deep Woods of Ileria, 544 Valley of Ileria, 562 the sandy shores, 583
  Outskirts of Barloque, 586 Main gate to Tos, 596 Outskirts of Tos, plus 535, 545, 552,
  556, 557, 576, 584, 585, 587, 593, 603 and the four town rooms. They are the paths BETWEEN
  the towns, which is where the territory game is played. Nothing needs to travel somewhere
  new to find troops; the flagpole beside it needs to be claimed.

  **All three factions match the word `soldier`** — `soldier of the Princess' army`,
  `soldier of the Duke's army`, `rebel soldier` — so one substring catches them all and
  naming a faction would miss two thirds.

  **THEY ARE NOT LEVEL 50, AND THIS ENTRY USED TO SAY THEY WERE.** It read the declared
  `viLevel = 50 / viDifficulty = 2` off `duketr.kod` and concluded they were "barely more
  dangerous than the current prey" at a rating of 270 against a fungus beast's 210. That
  is wrong, and it is wrong in the direction that sends a fleet somewhere it cannot come
  back from. `FactionTroop.Constructor` (`troop.kod:215`) calls `SetEquipment`, which
  **overwrites both numbers at the moment of creation**:

  | roll | | sets |
  |---|---|---|
  | weapon — Longsword 35%, Axe 20%, Hammer 10%, Mace 10%, ShortSword 15%, Scimitar 10% | `+1..+4` | `viDifficulty = piBaseDifficulty + bonus` |
  | armour — Leather 35%, Chain 35%, Scale 30% | `+20/+50/+75` | `viLevel = piBaseLevel + bonus` |
  | gauntlets, 19% (`if iRandomNumber < 20`) | | `viLevel +20` **and** `viDifficulty +1` |

  So a soldier is level **70–145**, difficulty **3–7**, attack rating **390–855, mean 572**
  — between a zombie (405) and a groundworm (600), and *harder than the graveyard night
  shift rather than easier*. The necromancer troop is 540–1005. **The level bonus comes
  from the armour**, so the 30% carrying the best prize are also the worst to meet.

  The death record always agreed: faction soldiers were present at 241 of the 403 attended
  deaths on disk, which is not what a rating of 270 looks like. `m59-spawns.mjs` now
  computes the range (`rolledTroopStats`, and `rolled` on the creature row); the top-level
  `level`/`difficulty`/`attack_rating` carry the **worst** case, because every consumer of
  those is a safety gate. Ask `rolled.level.min` for the floor.

  **THEY ARE ABOVE THE BAND FOR EVERY CHARACTER THIS FLEET HAS EVER HAD.** `refuseEngagement`
  refuses anything whose level exceeds `max_health + maxThreatOver` (6). The weakest possible
  soldier is level 70; the strongest character here is 50. There is no roll of the dice that
  produces a soldier a level-50 character may fight, and raising `maxThreatOver` to 95 to
  permit it would permit everything else in the world too.

  And what they carry is worth less than it looks. **`EQUIPMENT_DROP_PERCENT = 20`**
  (`troop.kod:33`), rolled per item, and what does not drop is `Delete`d — so any body
  armour is 1 kill in 5, and *leather specifically* is `0.35 × 0.20` = **7%, about fourteen
  soldiers per leather**. **The shield never drops at all**: `AND (NOT
  IsClass(oUsedItem,vcShieldClass))`, commented *"Don't drop the shield! It's a
  quest/special item!"* (`troop.kod:1043`). This entry claimed a shield on every soldier
  and that they dropped on death; both were wrong.

  **SO DO NOT FARM SOLDIERS FOR ARMOUR — THE SPIDER AND THE ORC ARE BOTH BETTER AND BOTH
  FIGHTABLE.** Every creature in the world that drops body armour, by how dangerous it is:

  | | level | rating | per kill | in the band? |
  |---|---|---|---|---|
  | **spider** | 50 | **390** | leather 2% + chain 1% per roll, ~1.5 rolls -> **~4.5%** | **yes** |
  | zombie | 55 | 405 | chain 1%/roll | no |
  | **orc** | 45 | **495** | leather 5%/roll, ~2 rolls -> **~10%** | **yes** |
  | troll | 100 | 750 | scale 3%/roll | no |
  | faction soldier | 70–145 | 572 mean | **20%** — best rate in the game | **NO, never** |

  The soldier has by far the best drop rate and is the only one on the list a character
  here may not fight. The orc beats it on leather anyway (10% against 7%) at a lower
  rating. **A fungus beast drops no armour at all**, which is why a fleet farming them can
  grind for a week and stay bare.

  Take spiders from **536 Forest of Farol** (70%, cap 12) or **556 Deep Forest of Farol**
  (55%, cap 16) — nothing in either table rates above 390. **Not 596 Outskirts of Tos**
  (groundworm, 600), **not 597 The Twisted Wood** (troll, 750), and **not 35 The Spider
  Nest**, where the queen rates 1035.

- **THE GRAVEYARD OF TOS IS OPEN THIRTY-FIVE MINUTES IN EVERY TWO HOURS, AND THE CLOCK IS
  ARITHMETIC ON THE WALL CLOCK.** `tosgrave.kod` holds
  `plMonsters = [[&Zombie, 85], [&Skeleton, 15]]` and gates creation on
  `iHour = Send(SYS,@GetHour); if iHour < 5 or iHour > 21` — outside that window
  `TryCreateMonster` returns without propagating and the room generates nothing at all. A
  fleet parked there by day is standing in an empty field.

  The hour needs no packet. `system.kod` derives it from real time and says so in its own
  comment: `iTime = GetTime() - 5*HOUR`, `iMinutes = (iTime mod (2*HOUR))/60` ("our day is 2
  hours long now"), `piHour = iMinutes/5`. A game day is TWO REAL HOURS, a game hour is FIVE
  REAL MINUTES, and the undead window is 35 real minutes in every 120.
  `BP_LIGHT_AMBIENT` (220) is pushed by the server on every light change and this client does
  not parse it; it would corroborate the clock but is not needed to compute it.
  `tools/m59-nightshift.mjs` is that arithmetic.

  **A window that short is shorter than the walk to it.** Re-tasking the fleet at the edge
  put one character in room 70 and killed zero undead; the other twenty spent the window
  walking from Ileria. The shift sets off with a lead (default 20 minutes), which costs the
  tail of the day shift and is the cheap end to spend.

  The prey is a real step up — zombie level 55 difficulty 4 (405), skeleton level 75
  difficulty 5 (525), against 210 — and worth it, because nine characters are stuck at 50
  and a level-50 fungus beast cannot advance them (the rule is STRICTLY greater). It is also
  roughly twice the incoming hit rate, so armour stops being optional.

## Danger, and what armour is worth

- **A creature's LEVEL is not how dangerous it is.** Level sets hit points and what
  the kill pays; what it hits you *with* is `viDifficulty`, via
  `GetAttackAbility = 3*viLevel + 60*viDifficulty` (`monster.kod`). A fungus beast is
  level 50 and difficulty 1, so it rates 210 — against a centipede's 390 at level 30.
  Damage is `Fuzzy(viLevel/Random(10,15))`, 3–5 against 2–3. The level-50 creature is
  the *safer* fight, and the `prey` band, which sorts on level alone, will not offer
  it. `tools/m59-supervise.mjs` documents the full arithmetic.

- **Heavy armour is worse here — BUT BARE IS WORSE THAN ALL OF IT, AND THAT IS A
  DIFFERENT QUESTION.** Each piece carries `viDefense_base` (how often you are hit) and
  `viDamage_base` (absorption). They pull opposite ways: leather is +50/0, plate is
  -200/6 with a -30 spell modifier. On a scale where a monster's whole attack rating is
  ~210, -200 is enormous — and a character fighting from a safe spot intends to be hit
  zero times, which absorption does nothing about. `wear_best` ranks on that, so it buys
  leather over plate deliberately.

  What that ranking was also doing, wrongly, was **refusing to wear anything at all**
  when the only armour in the pack scored below zero — leaving fourteen of twenty-one
  characters bare while carrying chain or scale. Bare skin is not the neutral baseline
  the score treats it as: it has no defence bonus **and** no absorption. Worked against
  this fleet (agility 45, base max health 50, block 90, so `iDefense` = 345,
  `player.kod:4320`), expected damage per fungus-beast swing is **bare 1.34, chain 1.18,
  leather 1.17, scale 0.71** — bare is last. So there is now a **floor**: with the slot
  EMPTY, the best available piece is worn provided it absorbs something, it is reported
  as `floor: true` rather than silently, and a negative piece is no longer stripped down
  to skin when nothing better exists.

  Two things the arithmetic depends on, both of which cut against absorption and are
  priced in above. It is `random(reduce/3, reduce)`, not the face value, and it is
  bounded to `damage-1` (`defmod.kod:108`) — **a blow always lands for at least 1**.

  **And the hit chance is `offense * 55 / defence` BOUNDED TO [10,95]** (`battler.kod:331`).
  That bound is why "more defence" is not always the answer: against anything that pins
  us at 95% — a faction soldier at 572 does, leather or not — extra defence buys
  *literally nothing* and absorption is the only thing still working. Against a fungus
  beast the bound does not bind and leather wins. `ABSORB_IS_WORTH` (10) was deliberately
  **not** raised, because anything over 25 flips leather-versus-scale fleet-wide as a side
  effect, and that question turns on block, on shields, and on the spell modifier the
  create-food loop runs on. See `ARMOUR` and `absorbsSomething` in `m59-skills.mjs`.

## Far stronger than the room — `overmatch`

A farmer whose maximum health is at least 1.8 times the level of the strongest thing that can stand in its room (every
spawn-table row, huntable or not, and every hostile creature in sight) is **overmatched**, and fights differently: no
wall for a fight, whatever `pull_to_safe_wall` and `wall_at_attackers` say; a rest for health only below a third of its
bar, ended at two thirds; a fight broken off below a quarter; and vigor a reason to sit only when spent. Operator,
2026-11-17/18: such farmers "could probably all just rely on second wind and constantly fight", and should not "be
caring about safe spots at all". One predicate, asked by the wall decision (`holdWorthwhile`), the health lines
(`safety()`, `healthLines()`), the rest gate, the fight floor and Second Wind farming alike, so they cannot disagree.

The room decides, not the quarry: 150 health in the Sewers is not overmatched, because the room also rolls a level-105
lupogg. Trolls are never it. The table of lines, the values `overmatch` takes, what it leaves alone and how to read it
on `autopilot status` are in [`docs/m59-policy.md`](m59-policy.md#overmatch-a-farmer-far-stronger-than-its-prey-fights-in-the-open-and-does-not-stop--overmatch);
`tools/m59-overmatch.mjs` is the predicate and `node tools/m59-overmatch-test.mjs` (34, offline) pins it.

## Touch spells are the weapon — `touch_spell`

A touch spell (acid touch, touch of flame, holy touch, icy fingers, zap) is a personal
enchantment that the server swings **instead of a fist, and only while the hand is empty**:
`Player.GetWeapon` returns a wielded weapon first and consults the touch enchantment only
when there is none (`player.kod:4712-4729`). A wielded weapon does not weaken the touch, it
hides it completely. A landed touch trains the SPELL (`ImproveStroke`, `touchatk.kod:99-104`).

```bash
autopilot action=start agent=t9 mode=farm hunt="living tree" touch_spell="acid touch"
autopilot action=start agent=t9 touch_spell=null            # off
autopilot action=status agent=t9                            # touch_spell: {active, recasts, ...}
```

On the assigned room in farm mode the keeper unuses any weapon (falling back to a direct
`unuse` by the equipment list's id), vetoes every `equipBest` on the session, fights with
`equip:false`, and before each swing keeps the buff on: it casts at its own numeric object id
when the server's stop line arrived, a swing read `Your punch …`, or it has not been told
since starting. The lines it reads are the kod's (`m59-touchspell.mjs` cites each): acid touch
starts with *"The corrosive spittle of Qor's love oozes from the pores of your hand."*, stops
with *"Your hands no longer drip with acidic ooze."*, and a cast while it is on answers
*"Your hands are already dripping with acidic ooze."* at no cost. A miss names no weapon and
proves nothing. Acid touch costs 10 mana and one entroot berry and lasts one to seven and a
half minutes by spell power (`touchatk.kod:390-400`). Short of either, `blocked_reason` says
so and the character fights bare. Off the room every ordinary arming rule stands.

**When it is cast — `touch_spell_timing`.** The operator, 2026-10-02: the buff lasts a minute or
two, so cast it once the next quarry is FOUND, not in the opening round of the fight and not in
an empty room. `on_target` (the default; `null` restores it) casts the moment the farm pass has
chosen its quarry, before the approach, and before a NEW quarry recasts a buff that may lapse:
the duration is never on the wire, so the estimate is the SHORTEST buff (10 ticks of 6s = 60s),
and a recast is due when under 20s of that may be left (`M59_TOUCH_REFRESH_MARGIN_MS`) or the
start was never seen. An *already* answer to that recast settles it for the margin rather than
being asked again on every target. `before_swing` is the old behaviour. Both keep the stop-line,
punch-line and unknown-state triggers and the same rate limit; `touch_spell.timing` and
`touch_spell.last_target_check` say what was decided. `touchRefreshDue` in
`m59-touchspell.mjs` is the whole rule.

## Chase on foot — walk as if to stand on the quarry

```bash
node tools/m59-chase.mjs plan --room 27 --from r35c45 --to r35c58   # one plan, drawn
node tools/m59-chase.mjs census --room 27                          # how often "near" is far on foot
node tools/m59-chase-test.mjs                                      # 16, offline
```

**A straight line is not a walk.** Choosing, filtering and approaching quarry all used straight distance, and the local
approach (`walkToMeleeRange`) searches a box around the two points widened by four squares for 100 ms. Pairs of
standable squares at most 8 apart that need a walk longer than straight+3, and those whose walk leaves that box:

| room | detour | leaves the box | no walk |
|---|---|---|---|
| 27 Icky Cave | 35% | 29% | 1% |
| 2144 Trading Post | 9% | 8% | 7% |
| 2143 Deep in the Jungle | 5% | 4% | 0% |

So in the cave a third of what the patrol engaged could not be approached: `combat_approach_blocked`, a 30 s deferral,
and "waiting" once everything in reach was deferred. The operator's order, 2026-11-05: *move as if trying to literally
stand atop the target, engaging as soon as it is in weapon range* -- including the long way round to the stairs.

**OFF UNLESS A FARM STRATEGY TURNS IT ON** (`chaseOnFoot: true`, policy `chaseOnFoot`, broker `chase_on_foot`). Off is
the old behaviour exactly; `fight()` takes `chase` and every other caller leaves it false. The rollout is staged:
`icky-cave-patrol` first, other farms once its kills/30m are in.

`m59-chase.mjs` asks the walker's own planner (`RoomGeometry.path`, A* on the baked step mask with declared jumps --
the plan `walkTo` will walk, so the two cannot disagree; p50 0.02 ms, p99 ~3 ms) and is used in four places:

- **Order** (`passFarm`, `orderByWalk`): quarry ranked by steps on foot, the nearest 8 planned within 20 ms from a
  per-keeper cache. No walk goes LAST, never away -- "no route" is a fact about the bake, and the fine search can
  still find ground the mask does not model.
- **Patrol radius** (`engageWalk`): see [docs/m59-strategies.md](m59-strategies.md#patrol-patrol-walk-the-spawn-points-in-a-loop).
- **Approach** (`fight()`): when the plan is a DETOUR, or the quarry is past 8 squares, walk one 12-step piece of it
  toward the quarry's square (stopping one short; you cannot stand on a body) and return `closing`, which
  `finishChasePiece` counts as progress and continues next pass. Also when `walkToMeleeRange` gives up because the quarry is past its
  local BOUNDS. **Not** when it searched its whole box, or ran out of its 100 ms, with bodies in the way on a direct
  route -- a crowd is what exhausts that budget, and a CPU-loaded keeper exhausts it on the same crowd: walking the
  geometry plan into a body wall is a grind, so that stays "blocked, choose another" as before. Two pieces that move nothing,
  or `chaseMaxPieces` (12) without contact, defer the quarry by time.
- **Close-on** (`closeOnQuarry`, no wall): a 20-step piece of the plan instead of a walk to one fixed square beside the
  quarry -- the square that was occupied in 371 `object_blocked` stalls in 2143 on 2026-11-05.

**In weapon range, swing -- whatever is between.** `TargetWithinSightAndRange` (player.kod) measures melee range on
integer squares (slash 2, thrust 3) and checks facing, not line of sight; line of sight only gates skill advancement
(one swing in 25 counts without it). So a quarry within `reach` across a ledge is hit from where we stand.

**A pocket is named, not escaped.** When a strict plan from the body expands only a handful of squares, `walkPlan`
answers `found: false, pocket: true` and the old behaviour stands -- it never plans out through the goal exemption,
which in the socketless harness burned a 900-packet budget. The cave's r35c48 was such a pocket and turned out to be
five stand points on a ledge edge, now declared ([docs/m59-routing.md](m59-routing.md), `m59-spawnreach.mjs`); the
east side really is a 1152-unit climb (three times `MAX_STEP_HEIGHT`, the operator's "only east-to-west"), so a chase
from the trench to r35c58 goes the long way round.

No step mask, no position, a floorless goal or holding a wall: every helper answers `known: false` and nothing changes.

## The swing clock — a swing a second, and a fight that is landing runs to the kill

```bash
node tools/m59-fight-cadence.mjs --fleet prod --since 30m   # the pace of that window's kills, off the ledger
node tools/m59-fight-cadence-test.mjs      # 113, offline: the real Session, Pacer and client on a virtual clock
```

**The server takes one melee swing a second and the farm loop was spending 1.7.** `Player.TryAttack` asks
`IsOkayAttackTime` with no argument (`player.kod:3974`) and its default is `time = 1000` (`player.kod:5305`); no weapon or
skill passes another value, and the only other callers share the same timer (a spell's post-cast time `spell.kod:760`, a
user action `user.kod:4873`, the staff of jolting). A swing sent sooner is refused **in silence**. Measured on prod
2026-11-18, four Castle Victoria farmers (143–149 max health) over six minutes of keeper journal:

| | n | p25 | median | p75 |
|---|---|---|---|---|
| seconds per round (gap between two fight outcomes / rounds) | 32 | 1.60 | **1.71** | 1.91 |
| rounds per kill | 33 | 5 | **7** | 10 |
| one 3-round `fight()` call | 37 | 3.39 s | 3.62 s | 4.71 s |
| the pass between two calls on one quarry | 14 | 1.40 s | 1.56 s | 1.72 s |

The swings inside one call were already about a second apart. The time went into **handing the fight back every three
rounds** (the farm pass never passed a round budget, so it inherited `fight()`'s parameter default; each hand-back cost
the pass plus the next call's room read, weapon check and two health reads) and into **three or four packets a swing**
(an unpaced turn in `fight()`, a paced turn in `attackRounds`, the attack, and a health read with a 1.5 s wait behind it)
against a server that drops everything past five packets in one second (`user.kod:50`, `:883`). On the model server the
suite runs, one ten-round kill was 4 calls, 15.4 s and 56 packets (10 attacks, 24 turns, 18 health reads, 4 room reads);
it is now 1 call, 10.3 s and 14 packets.

**What a swing costs now** (`Session.attackRounds`, `tools/m59-fight-cadence.mjs`): one packet when nothing has moved.

- **A turn only when the server could refuse the blow for it.** `TargetWithinSightAndRange` (`player.kod:4115`) skips the
  view test at squared distance ≤ 1 and otherwise refuses only a target *behind* the line perpendicular to our facing's
  own octant (`:4188`–`:4205`), on whole squares. So anything within 67.5° of our facing is always accepted, and
  `faceForSwing` turns when the bearing has left our facing by more than half an octant (`SWING_REFACE_DEG`, 22.5°), when
  we do not know where we face, or when the server has just said *"You can't see your selected target."*
- **Health is the pushed number, and it is asked for only when the server has gone quiet.** `LoseHealth` and
  `GainHealth` both end in `NewHealth` → `DrawHealth`, which sends `BP_STAT` on every change (`player.kod:5823`,
  `user.kod:6631`), on an ordered stream. So the health line (`abortBelow`, the fight's `disengageAt`) is still checked
  before every swing, when it is queued and again at the moment it is sent, against a number no older than the last
  thing the server said; and the question that gates the swing is *has the server spoken since my last swing left?* It
  nearly always has, because a hit and a miss both send a sentence. When it has not for `SWING_REPLY_MS` (1 s), one
  health read is sent and waited for (`VITALS_POLL_MS`), and **a swing whose health line cannot be read against an answer
  is not sent**: the exchange returns `stale`, `fight()` returns `stale_vitals`. The old loop swung blind into a silent
  connection for as long as its budget lasted.
- **The rest of the exchange is waited for, not paid for.** The resistance band follows the hit sentence a fraction
  later, and it is the only prod-safe read of whether a weapon is enchanted. After the last swing of a call the sweep
  waits until `SWING_SETTLE_MS` (250 ms) after the swing left; the next swing is not due for 1050. A target that
  vanishes ends the call at once.

Nothing else moved: `PACKETS_PER_SECOND` is 5, `ATTACK_INTERVAL_MS` is 1050, the cancel checks, body authority and the
healing-wand tick are where they were.

**A fight that is landing is pressed** (`fight()`'s `pressRounds` and `pressWhile`, decided by `pressVerdict`).
`rounds` (3 by default) is what a fight gets with no proof it is getting anywhere, and for every caller that passes
nothing else it is the whole budget, as before. With `pressRounds`, another round is granted past those while

- a blow has landed on this foe inside the last `rounds` rounds (so *"too far away"* and *"the geometry moved you"*
  still end it after three);
- the last swing was not refused as out of reach (it stepped away: one refused swing, then the next call walks up to it);
- the caller's gate, asked before each such round, returns nothing;
- and the cap has not been reached.

Only the farm pass presses (`farmFightPress` in `tools/autopilot/pass-farm.mjs`), to `policy.fightRounds` where an
operator set one (`fight_rounds`, the key the fight-back and the PvP fight already honour) and otherwise to
`FARM_PRESS_ROUNDS` = 12, which finishes three kills in four in one call and still returns the body to the pass inside
thirteen seconds. Its gate re-asks the pass's own questions a fight in progress can cross: health under
`safety().engageAt` (the line the pass will not *start* a fight below; the fight's own flee line is lower and is checked
every swing regardless), vigor fallen through the fighting floor the pass measured on the way in, and a wall
`holdWorthwhile` would now take that it did not want when the fight opened. Each is asked as a *change*, so a fight the
pass opened below the floor on an inky reserve, or in the open because no wall could be had, is not handed back for
what the pass already accepted. A training bout (one round), the covered pull's alternate, the needle, the buddy, the
fight-back, the lever fight and the broker's `fight` tool pass their own rounds and are not pressed.

Everything that ended a fight still ends a pressed one: the kill, the disengage line, `cancelFight` and a control token,
a held wall's quarry walking out of reach, a refused swing, a shattered weapon.

**Reading it after a deploy.** Every `fight()` result carries `swings` (attack packets that left), `swing_ms` (the mean
gap between two of them: about 1050; `null` with fewer than two), `fight_ms` (the call, first line to outcome, loot
excluded), `started_at`, and `handed_back.why` when the round budget and nothing else ended it (`rounds`, `cap`,
`quiet`, `out_of_reach`, `gate`). The farm pass writes them on the journal's `killed` / `broke off` lines, on
`farm_combat` in `autopilot status`, and on the ledger's `killed` row, which also carries the whole quarry however many
calls it took: `kill_calls`, `kill_rounds`, `kill_swings`, `kill_ms`. So, from `killed` rows, which is what
`node tools/m59-fight-cadence.mjs --fleet <name> --since 30m` prints per character (`--who`, `--json`, `--dir`):

| question | read | the report's column |
|---|---|---|
| is the swing interval the server's? | `swing_ms` ≈ 1050 | `swing_ms` (median) |
| seconds per round, hand-backs included (1.71 before) | `kill_ms / kill_rounds` | `s/round` (sum over sum) |
| rounds per kill (median 7 before) | `kill_rounds` | `rounds/kill` (median) |
| how often is a kill still handed back? | `kill_calls` > 1 | `handed back` |

A field that was not measured is absent, never zero (an older keeper behind a newer broker reports no `swings`), and
the report counts such a row in `kills` and not in `measured`: a keeper still on the old code shows kills with a dash
in every pace column, which is also how to see which keepers have not been handed off yet. A fight-back kill carries
its own call's pace and no kill totals.

## Which quarry first — `hunt_priority`

`hunt` is a SET; `hunt_priority` is an ORDER over it, opt-in and null by default
(`tools/m59-hunt-priority.mjs`). The operator's case, 2026-10-02: Kermit farms living trees in
Faronath (537), and the Qor casters there will not kill its spiders for the karma, so he should
take a spider first whenever one is engageable.

```bash
autopilot action=start agent=t1 hunt='["spider","living tree"]' hunt_priority='["spider","living tree"]'
autopilot action=start agent=t1 hunt_priority=null            # off
```

It only REORDERS the candidate list the keeper already built — after the hunt match,
confinement, the proved-unreachable avoid set, pull cooling and the island filter — so every
gate that shaped the list, and every gate after selection (engage health, vigor floor, wall,
flee line, crowd), still applies to whatever comes first. No engageable spider, and the next
entry (then the unlisted remainder, in the usual order) wins. The foe already wounded or being
pulled stays first, because a kill pays only its damager. A name `hunt` never produces is
reported as `hunt_priority.ignored`, never acted on.

## Only two-on-one — `gangUp`

A strategy key (`m59-gang-up.mjs`, [the argument](m59-strategies.md#gang-up-gangup-a-creature-fought-only-two-on-one)):
`gangUp: { 'guardian of zjiria': { min: 2, radius: 4 } }` makes a creature quarry only while `min - 1` OTHER
fleet-mates stand within `radius` squares (Chebyshev) of THAT creature in this keeper's own room view. Short of that it
is handled as if `hunt` did not name it: not chosen, approached or pulled, and a bystander if it comes to us — so the
engagement ceiling still refuses it for a body it outclasses. With the quorum it is prey, and prey is never measured
against the ceiling. Self-defence (the fight-back edict, fleeing, resting) never asks it. Operator, 2026-10-27, after
Janice fought the Guardians of Zjiria alone because two of the crew were in the same ROOM.

## Automatic healing wands

Farmers can opt into `heal_wand_below` (0–1 health fraction; 0 disables,
which is the default) through `autopilot`, tuning, or their loadout's `policy`.
The keeper checks between ordinary passes and combat swings. It applies one
identified **wand of healing** to itself below the threshold, with at least two
seconds between attempts. This does not override retreat, a control lease, an
inert/parked keeper, or a survival freeze.

`HealWand` restores 2–10 HP per application. `SpecialWand` starts with five charges,
but the protocol does not report the remaining count. The keeper therefore uses
LOOK: a fresh, matching “The once pristine wand is now a blackened mess.” confirms
an empty healing wand and allows dropping it, including during healthy farming
passes. Failed/missing/stale LOOK replies never authorize a drop. Unknown and
vampiric wands are neither applied nor discarded by this routine; existing saving
rules remain in force. Journal entries distinguish an application sent from healing
observed. Tests: `node tools/m59-healing-wands-test.mjs`.

The loot filter also leaves healing wands with the server's broken animation group
(3) on the ground, preventing pickup/drop loops across farmers and reconnects.


## Ordinary recovery healing and reconnect evidence

Active keeper recovery can use a known affordable heal before passive rest.
Minor heal costs three mana and one herb; the helper keeps a mana reserve and
rechecks socket, body, room, resources and recovery ownership at the actual
paced send. Healthy farmers can also heal a wounded fleetmate without requiring
the coop strategy. Ally HP comes from that character's own ready socket, with
matching game endpoint, room, body ID, name and a maximum age of five seconds.
Missing reports never become invented HP. A recycled target ID cancels the cast.
Mana paid and observed HP gain are separate measurements: a paid ally cast alone
does not prove how much health the recipient gained.

SessionEvidence starts before login and writes separate socket UUID records,
linked across reconnects and keeper handoffs. It retains bounded combat text,
health/mana/vigor, room/pose, paced action opcodes, login phases and close reasons.
Independent files prevent a late old-socket close from overwriting the new
keeper's evidence. Payloads, passwords and player speech are excluded. The
postmortem retains original event times and separate socket health baselines;
missing time is not synthesized into damage. Peer fleet sockets can preserve an
authoritative victim-specific server death notice. Multiple separate deaths in
an offline interval remain ambiguous.

The death-location helper only recovers a known non-Underworld room from a recent
fatal health push or personal death message. A last-alive room across an offline
gap is insufficient. This resolves the observed case where a zombie killed a
character in room 39 while its keeper had no decision frames: socket evidence
proved the location even though the old frame-only postmortem left it blank.

Ordinary health and mana regeneration timers can take up to 60 seconds in the
server. restUntil therefore allows 65 seconds without progress while one of
those requested resources is pending, bounded by the caller's original timeout.
Damage and cancellation still interrupt immediately. Vigor-only recovery still
reports a ceiling promptly: normal sitting restores at most 80 of 200 vigor.

Known self-healing also runs on ready health/resource events while ordinary
travel owns movement. One pending cast and a short cooldown prevent callback
races; login readiness waits for an already queued heal before resuming a road
journey. Socket, room, body, generation, resources, human control and protected
faculties are checked again at the paced send. This grants no spells or items.

Healing telemetry distinguishes unread inventories/spellbooks from known empty
ones, and records affordability, mana reserve, sent casts, mana payment,
observed HP gain and exact server success/failure feedback. The first mana
packet can precede the heal, so one bounded observation window follows later
feedback without sending another cast. Mana payment alone does not confirm
an ally heal. Critical self recovery can spend its last three mana on a known
minor heal; ordinary recovery keeps a one-mana reserve.

The native rest API accepts vigor as a fraction or an absolute value above one
on the 200 scale: 0.4 and 80 both mean the ordinary resting ceiling. Its default
and rest_up target that attainable ceiling, and native rest forwards explicit
mana targets. Health and mana remain fractions of their own maxima.

Reconnect evidence keeps login-ready, first/last health and up to eight fatal
observations outside each socket's rolling action window. The event count
dropped by that window is explicit. Killer-message and fatal-room attribution
read the preserved anchors too. This retains a login-to-death transition after
heavy action traffic; it does not infer damage or a killer during an offline
gap. Independent socket files preserve late old-keeper close observations.

Healing readiness diagnostics deduplicate unchanged resource refreshes by
functional state while retaining unread/ready distinctions. Repeated inventory
timestamps cannot crowd useful combat evidence out of the recent window.

A ready character that already knows cure poison may use its carried herbs and
elderberries through the same protected self-recovery path. Local cpoison.kod
costs10mana,2herbs and1elderberry; the selection keeps a one-mana reserve. A
successful cast can weaken the poison rather than remove it, so payment, exact
server weakening feedback and observed removal are recorded separately. No
spell, reagent or ally ailment is assumed.

Route transport failures retain bounded error names, messages, socket codes,
addresses, ports, stacks and nested causes, including the final failed read.
Arbitrary request and credential properties are excluded. A generic fetch
failure must not replace its underlying timeout or connection evidence.

Recovery healing establishes standing for the current room through the urgent
pacer before casting. Both sends recheck ownership. The pacer checks spell
concentration again when draining a queued packet: a rest or run queued before
a new cast cannot interrupt its trance, while safe reads remain available.

Cross-session evidence keeps the last structured healing result outside the
rolling event window. It retains mana payment, the server outcome, observed HP
gain and the last posture command; a command is not an authoritative posture
observation. An unpaid coincident regeneration tick is not a confirmed spell.
Ally healing contributes the same evidence, with the recipient's fresh own-socket
HP reports and timestamps. Those reports describe net observed health, not
damage or healing inferred across an offline gap. Structured fields are
whitelisted before any human-readable reason is clipped.

A fully healthy farmer with known gear, inventory and nearby matching prey may
hand a vigor-only rest back to farm work once it meets the existing effective
fighting floor (70 with an empty larder). The earlier rest gate must not demand
80 and prevent the later 70-vigor combat gate from running. Post-death recovery,
ailments, casting, wounded health, unread inventory and protected ownership
retain their recovery behavior. The farm rung still applies its full target,
weapon, food, vigor and engagement checks before attacking.

Ordinary idle keepers may provide the same observed-fleetmate healing as farmers.
The caster must still be healthy, know and afford the spell, and have no work
lease, PvP control, freeze or cast rite. The target must have a fresh matching
own-socket report, be below90% and miss at least3HP. This reaches the normal
readiness threshold without spending casts on nearly whole allies. Self-health
and send-time body, room, identity and ownership checks remain authoritative.


Resource telemetry preserves both current value and observed ceiling when
asynchronous stat pushes temporarily disagree, including around death.
An over-ceiling value alone does not establish an administrative grant.
Retain the raw sequence and report the cause as unestablished.

A full mana bar does not make an unknown or reagent-starved healing spell
available. Post-mortem readiness evidence distinguishes unread inventories,
zero herbs, unknown heals and affordable casts. Likewise, observed poison
before a disconnect and matching health on the next login do not establish
damage inside the offline gap. A later named victim-only death message can
identify the final killer while the earlier poison remains a separately
observed contributor.


Healing confirmation must respect explicit server failure even when the cast
spent mana and an ordinary regeneration tick raised HP in the same observation
window. Keep those three facts separate: mana paid, net observed HP change, and
server outcome. A failed or unnecessary cast is never a confirmed heal.

The farm observation helper retains every visible requested target, including
targets beyond the nearest twelve generic monsters. It records raw object flags,
distances, connection revision, prediction status, and the keeper's recent
combat, casting and recovery decisions. Full health, full mana, sufficient vigor
and nearby requested prey identify a sampled potential idle opportunity; they
do not prove line of sight, reachability or engagement eligibility. Report sample
counts as sample counts, not inferred idle durations. Missing socket samples and
new keeper/connection identities reset consecutive health-ceiling confirmations;
a missing first sample must not terminate the measurement.


The shared recovery predicate includes the native active state. The actual
keeper sets active before awaiting its logoff/reconnect action and can publish
that state while a previously awaited rest returns interrupted. Omitting it
misclassifies owned recovery as an ended handoff. Pending, active, approaching,
arrived, holding and recovering decisions remain protected until ended;
yield_to_controller is explicitly excluded. An announcement that an errand is
busy does not itself lease survival. A protected-faculty handoff remains
explicit.

Completed migration accounting uses the exact receipt set and the trial's end
timestamp. A later retry or another public run cannot supply an arrival for an
earlier failed run. Individual actor outcomes and positive living arrivals are
reported separately from aggregate dispatch success. Lift admissions, boarding
before launch and individual height validation are distinct observations;
duplicate raised receipts for the same group are one physical trip.

The readable death digest and death detail page expose the collected linked
socket history: each session's first and last observed HP, final combat messages,
fatal anchors, last structured healing verdict and last living reagent/spell
readiness. Within the retained evidence, the last combat messages are selected separately
from the last movement events. Older text already evicted by the bounded writer
window remains unavailable.
A post-death Underworld HP/inventory observation is displayed separately and
cannot replace fatal HP or the last living supply observation. Explicit observed
close-to-open gaps and overlapping handoffs remain distinct from unobserved
boundaries; no cross-session HP delta is presented as measured damage.
Fatal own-socket room evidence takes precedence over stale keeper frames.
Conflicting fatal rooms remain unplaced. Text from the new history is escaped
before rendering, and unrelated character evidence is refused.
The history is bounded to the retained four sessions; missing or dropped evidence
is reported rather than reconstructed. Reader changes take effect on the next
normal broker load and do not require restarting a live trial.
