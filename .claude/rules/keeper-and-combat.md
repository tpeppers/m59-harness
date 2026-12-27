---
paths:
  - "tools/m59-autopilot*.mjs"
  - "tools/autopilot/**"
  - "tools/m59-supervise*.mjs"
  - "tools/m59-combat*.mjs"
  - "tools/m59-hunt*.mjs"
  - "tools/m59-postmortem*.mjs"
  - "docs/m59-keeper.md"
  - "docs/m59-combat.md"
---
# Keepers, deaths, the numbers on the board, and what to fight

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

Keepers, deaths and the numbers on the board — [`docs/m59-keeper.md`](../../docs/m59-keeper.md):

- A postmortem knows WHAT killed a character and usually not WHERE. Nobody died in an inn.
- "Was the keeper up" is the wrong question: it usually was, and 81% of the time it was BLIND.
- The keeper is a long-await machine; the 500ms watchdog is the only thing watching during one, and it interrupts rather than decides.
- A counter that lives on the keeper is not a rate — keepers restart about once a minute.
- Poison cannot kill, so sheltering in place is right ONLY while nothing can reach the spot. Two stacked poisons are ONE icon (the id is the spell's), and a tick is told from a bite by the poison's 10 s clock, never by the icon. Reached with no health to spare, the keeper takes the best exit — the logoff once more even in a spent healing session. Waldorf, 2026-11-19.
- "You suddenly feel a little tougher." is the only announcement of the only thing this fleet is for.
- A keeper earning nothing looks exactly like a healthy one; that is what `yieldCheck` is for, and it was off for a year because `purpose` was missing from a schema.
- A character can be spoken for, and the board has to say so — ask `isTakeable(committed)`, never `!committed`.
- A character a PERSON is playing reads live only while a watcher is attached to their connection (`piloted.live: true`; docs/m59-plan-tab.md "Live reads while you play"). A stock client or a direct launch leaves every read frozen at their login, and the read says `live: false` rather than looking current.
- A broker that lost a keeper port guesses one and commands whoever is there; two fleets on a machine is the working limit.
- A wedge broken by a cancel is re-issued by the next pass with the SAME inputs — 589 breaks in 93 minutes, then 18 minutes dying on one square. The arm now counts breaks at a place, `travel()` sidesteps before re-planning and gives up out loud at five, and a hurt body that cannot move swings instead.
- A RETREAT THAT WAS REFUSED IS NOT A RETREAT. `retreat_to_inn` is off, so `retreatToSafety` returns `{arrived:false}` having moved nothing, and five callers reported `progress()` for it — which also hides the body from every stall detector. Four deaths, the last at 0.0 squares per second with the decision correct on every pass.
- Nothing "travels closer on the next pass". `fight()` caps its own approach at 6 grid steps and returns `out_of_reach` past it, so a quarry 22 cells off is permanently unreachable; `closeOnQuarry` is the walk that promise was describing, and without a wall it is also the right one.
- A STALL NAMES ITS LEVER AND `null` IS ONE OF THE ANSWERS. `stallLever` is the whole map; blink is the only keeper-side one, the supervisor's restart is the only other, and it fixes a keeper-local stall and re-enters a deterministic one every 90s while the log reads `restarted`. A leverless reason repeating 20 times declares `STALL_NO_LEVER`, and that bounds the restart at two.

What to fight — [`docs/m59-combat.md`](../../docs/m59-combat.md):

- A creature's LEVEL is not how dangerous it is; `viDifficulty` is. A level-50 fungus beast is the safer fight.
- Faction soldiers are summoned by FLAGPOLES, are level 70–145 rather than 50, and are above the band for every character this fleet has ever had.
- Do not farm soldiers for armour — the spider and the orc are both better and both fightable.
- Heavy armour is worse here, but BARE is worse than all of it.
- The Graveyard of Tos generates nothing for 85 minutes in every two hours, and the clock is arithmetic on the wall clock.
- The engagement ceiling is a proportion with ONE home; `max_threat_over` is accepted and no longer consulted.
- Karma gating is the server's arithmetic, not a sign test: a karma-0 creature is never refused, and a kill's cost is `killKarmaChange(own karma, victim)` as run (the paren bug scores monster kills at swing 10). Fungus beasts are +10, not 0. [Karma and kills](../../docs/m59-combat.md#karma-and-kills--the-servers-arithmetic-not-a-sign-test).
- A posted room caster is a PLACE, not a flag: roomEnchant unarmed exemptions apply only in `roomEnchant.rooms` or on a journey to one (`postedRoomCasterHere`); elsewhere it re-arms like any fighter.


- **Hunt bands are scaled by level, and the ceiling is not a safety net.**
  `floor(level/2)` when armed, `floor(level/4)` when unarmed. Ceiling = level + band.
  A lv21 character has ceiling 31, so lv30 giant rats are "in band" — but they are
  still too tough, and each death drops max HP by 1–2, starting a death spiral.
  Baby spiders (lv25) in the Deep Woods (rooms 534, 535, 545, 554, 568, 574, 575,
  593, 603) are the safe target for lv20–24. Giant rats (lv30) in the Sewers
  (room 377/600) are the target for lv25+. `nearestHuntRoom` uses the engagement
  ceiling, so a character in the Sewers sees giant rats as in-band even when
  over-level. If a character is losing HP over successive passes, route them to
  a weaker-mob room or an inn — do not raise the ceiling. See
  `docs/GOAP-HANDOFF.md` § "Scaled hunt bands" for the full table.

## A word said in a trance steers it

**THE PACER LETS `say` THROUGH A CAST HOLD** (`CONCENTRATION_SAFE`, `m59-game.mjs`), because for most
spells speech is harmless. It is not for all of them: speaking during PFLAG_TRANCE posts
`SomethingSaidDuringTrance` to the trance spell (`user.kod:4077-4090`), and distill, elusion, engrave,
illform, morph and hunt call `BreakTrance(EVENT_STEER)` and take the spoken word as their TARGET
(`elusion.kod:138-145`, `distill.kod:330-340`). A keeper chore that speaks on its own initiative
(`factionAsk`) must check `s.pacer.holdUntil` itself and stay silent while it is in the future.
