---
paths:
  - "tools/m59-autopilot*.mjs"
  - "tools/autopilot/**"
  - "tools/m59-lease*.mjs"
  - "tools/m59-unattended*.mjs"
  - "tools/m59-travelling*.mjs"
  - "tools/m59-outfit*.mjs"
  - "tools/m59-supervise*.mjs"
---
# What this repository decides, and what a bot decides

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## The boundary: what this repository decides, and what it does not

Behaviour is split across three repositories and **the split is by CLOCK, not by
importance**. Anything that has to be right within a second stays here. Anything with no
single right answer, that can be re-decided in five minutes, belongs to whoever the
operator pointed at the fleet.

| | decides at | owner | examples |
|---|---|---|---|
| identity, mortality, survival, recovery | **1s** | **this repository, always** | am I dead; something is hitting me; sit down while I am hurt and safe; get out of the Underworld |
| unstick a stalled keeper | 60s | **this repository** | `m59-supervise.mjs`. Telling a deliberate refusal from a stall needs keeper internals, and it runs on bot-held characters too |
| work, movement, economy, social | minutes | **a bot**, when one is attached | what to hunt; which room; which errands to stop for; when to bank |

`meridian59-dum-bot` is the deterministic driver of the third row and
`meridian59-llm-bot` is the hands-on one. Neither may take the first row silently: the
four protected faculties are refused unless the **roster** consents
(`PROTECTED_FACULTIES`, `may_yield`), because an unattended character — one whose bot
crashed, was `Ctrl-C`'d, or was never started — must still run from a fight it is losing.

`node tools/m59-unattended-test.mjs` (55) is the guard, and it is the cheapest insurance
here: with nothing attached, every faculty answers `keeper`, a bot asking for all eight
gets only the directional four, an expired lease is the keeper's again, and the override
takes a character back from a bot rather than letting its next heartbeat reclaim it.
**It should fail the day somebody moves a survival decision out of this repository.**

**AND A JOURNEY IS NOT AN ERRAND.** An errand takes a character away — `goInert`, the
survival ladder off, which is right when `m59-outfit.mjs` is walking it across town. A
journey only *steers*, and giving it the errand's silence is what killed Cccc on
2026-08-21: re-sent a `travel` while dead, walked out of a sanctuary at 27% health against
a 70% flee threshold, eaten over twenty-two seconds with the keeper watching every frame.
`travelJob` takes **`goTravelling`** instead — the ladder stays armed, six faculties on two
clocks, every one of them switchable live per character with `travel_guard`. Mid-hop
triggers CANCEL the journey rather than fighting the mover for the body; hop-boundary ones
pause it. **None of them asks whether the character is moving** — his last pulses were a
two-square shuffle against a wall, which resets every stillness timer it meets.
`node tools/m59-travelling-test.mjs` (64) is that guard;
[`docs/m59-boundary.md`](../../docs/m59-boundary.md) has the table and the argument.

The rest of the split — the three moments a keeper asks a **playbook** about
(`attacked_by_player`, `died`, `improved`), the closed verb set, and the difference
between a bot **claiming** a character and declaring it **busy** — is in
[`docs/m59-boundary.md`](../../docs/m59-boundary.md). Two rules from it that get broken by
accident: **silence means the behaviour that was already there, never paralysis or an
empty policy**, and **`claim` leaves a character takeable while `busy` is what makes
everything step over it**, because `ms_since_moved` measures the KEEPER and climbs while
an errand is walking the character perfectly well.

**A FACULTY CLAIM NEVER SETS `inert`.** `claimFaculties` writes `this.claims`; only the legacy
whole-character `goInert` sets `this.inert`. A keeper chore on a directional faculty must ask
`facultyHeld('<that faculty>')`, not `this.inert`: the first cut of the faction ask checked only
`inert` and would have spoken for a character a lend borrower or the RTS commander held (social).
Test with a real `claimFaculties` claim, never a stubbed `facultyHeld: () => false`.
