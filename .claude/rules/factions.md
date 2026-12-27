---
paths:
  - "tools/m59-faction*.mjs"
  - "tools/fleetscripts/*faction*.mjs"
  - "substrate/faction-ask.example.json"
---
# Factions: what the court says, and how far it carries

*Loaded by Claude Code when a file matching `paths` above is read or edited. The argument is
[`docs/m59-economy.md`](../../docs/m59-economy.md) "Faction service" and "Faction standings — asking
the court"; the mechanics are `m59-research/reports/parliament-faction-intrigue.md`.*

- **NEVER ACT ON ONE RUMOUR LINE.** 10% of a townsperson's power lines are re-rolled at random
  (`COURT_STATE_WRONG_CHANCE`, `parlia.kod:734-736`), so about 8% are wrong. The fold takes the
  majority of at least three lines since the last power shift; a decision that reads `rumours[f]`
  (the latest single line, kept for old readers) instead of `power[f].majority` is reading noise.
  Membership buckets and a liege's councilor reports are exact; token locations are 15% wrong.
- **NEUTRAL IS NEVER RUMOURED.** The &towns court entries are commented out
  (`library.kod:1295-1299`), and no liege speaks for the unfactioned. Its row is the arithmetic
  from flags and councilors heard, and a "no rumour" there is not a gap to fill by asking harder.
- **EARSHOT CLIPS BOTH WAYS, AND SILENCE IS NOT AN ANSWER.** A word said more than about seven
  squares from the NPC (squared 50, `holder.kod:604-627`) is dropped, and the reply reaches only
  users that close to the NPC. Measure with `m59-sayrange.mjs`; a null distance is a refusal. An
  unanswered ask writes an `ask_result`, never an observation.
- **ONLY BARE KOD WORDS.** Triggers match by substring: the line holds the one word and nothing
  else, and never `duke` or `princess` (mood triggers at D'Franco, Yevitan and Jonas). A word that
  is not in `VOCABULARY` produces silence or a mood change. `m59-faction-ask-test.mjs` reads the
  vocabulary and every mood trigger out of `library.kod`; add a word there first.
- **EVERY KEEPER IN EARSHOT HEARS THE SAME REPLY.** A new writer of an NPC-spoken faction row must
  carry `utt` (`uttKey`) so the fold counts one sentence once, and must leave a reply to the keeper
  whose ask is in flight (`inflightAt`). Without both, one sentence becomes several votes.
- **READ THE LOG INCREMENTALLY IN A LONG-LIVED PROCESS.** `substrate/faction-intel.jsonl` passed
  11 MB (87k rows) by 2026-12-24. The broker and the keepers use `IntelTail`; `readIntelRows` is
  for the CLI and the tests. Never call it per request.
