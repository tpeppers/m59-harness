---
paths:
  - "tools/m59-localpolicy*.mjs"
  - "tools/m59-tuning*.mjs"
  - "tools/m59-profiles*.mjs"
  - "tools/m59-loadout*.mjs"
  - "substrate/*.example.json"
  - ".gitignore"
  - "docs/m59-policy.md"
---
# Numbers and orders that are this checkout's, not git's

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## A number that is this checkout's opinion does not belong in git

`fight_above_vigor: 180` was two claims wearing one coat: a **mechanic** (resting stops
awarding vigor at 80 of 200, so everything above it has to be EATEN, and `create food`
costs 2 elderberry **and** 2 herbs) and a **bet** about whether this fleet's apothecary run
is keeping twenty-one characters fed. The mechanic is this repository's and stays committed
with its citation. The bet is this machine's and lives in gitignored local files.

```bash
node tools/m59-localpolicy.mjs --explain    # the overridable surface, and the mechanics behind each key
node tools/m59-profiles.mjs --room 70       # where the fleet is ALLOWED to be, and who is held back
node tools/m59-tuning.mjs --explain         # tactics, changed live, no restart
```

A fourth surface obeys the same rules and is not a number: **`travel_guard`**, what a
journey may interrupt itself for. All six faculties default ON, an unrecognised one is
refused, and `autopilot action=status` reports the effective guard whether or not anything
is travelling — because "what will this character do if something sends it across the
world" is a question that has to be answerable BEFORE the post-mortem.

All three obey the same four rules, and [`docs/m59-policy.md`](../../docs/m59-policy.md) argues
each of them: **silence means the behaviour that was already there, never an empty policy**;
a file that will not parse **is not an empty file** and says so; an unusable value keeps the
committed one rather than unsetting it; and an unrecognised key is **reported**, never
applied and never dropped — because a setting that silently does nothing is how `purpose`
stayed out of a schema for a year with every keeper's audit switched off.

`m59-tuning.mjs` is **not** `m59-tactics.mjs` — that one is the append-only ledger of which
walker tactic fired and whether it worked. This file was once written straight over it,
which took the broker down.

### AND NEITHER DO ORDERS. THE TOOLS ARE SHARED; THE FLEET IS NOT.

The same argument runs past thresholds. **A loadout, a tuning line, a guild plan and a
playbook are not descriptions of a character, they are INSTRUCTIONS TO ONE**, and an
instruction that arrives from somebody else's afternoon is obeyed silently — a file that
parses is a file the keeper acts on. So everything that tells a character what to do lives
on the machine that owns the roster, and git carries the SHAPE instead:

| this machine's | the shape, committed |
|---|---|
| `substrate/loadouts/<character>.json` | `substrate/loadouts.example.json` |
| `substrate/tuning.json` | `substrate/tuning.example.json` |
| `substrate/guild-plan.json` | `substrate/guild-plan.example.json` |
| `substrate/policy.local.json` | `node tools/m59-localpolicy.mjs --example` |
| `substrate/dibs-<fleet>.json` (floor items reserved per room) | `substrate/dibs.example.json` |
| `substrate/playbooks/`, `substrate/goap-goals.json` | `substrate/goap-goals.example.json` |
| `substrate/fleet-default`, `substrate/gy-cycle.json`, `substrate/overhead-last.json` | — one machine's answer; regenerate or re-anchor |

`.gitignore` carries the argument for each. **An example file goes BESIDE the directory the
tools enumerate, never inside it** — `listLoadouts()` reads every `.json` in
`substrate/loadouts/`, so an example in there is an extra character on the board.

A fresh clone therefore gets every tool for running a fleet and no orders for ours, which
is the only arrangement in which two people can both use this repository.
