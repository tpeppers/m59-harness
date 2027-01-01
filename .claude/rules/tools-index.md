---
paths:
  - "tools/m59-index*.mjs"
  - "tools/INDEX.md"
  - "docs/m59-tests.md"
  - "package.json"
---
# Before you write a tool

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## Working in this repository

- **BEFORE YOU WRITE A TOOL, ASK WHETHER IT IS ALREADY HERE.**
  `node tools/m59-index.mjs --find <word>`, or read [`tools/INDEX.md`](../../tools/INDEX.md).
  This directory went from 151 tools to 589 in twenty-four days with no index, and the cost
  is not disk — it is that the answer to "does this exist?" was unavailable, so it got
  written again. On 2026-09-05 a review was about to recommend building "one command that
  prints the whole operational picture" when `m59-status.mjs` already did exactly that, and
  `m59-fleet-repl.mjs` — a REPL that runs any fleetscript by name, with `dry` — had been
  rescued off the prod branch the day before and appeared in this file zero times. The index
  is GENERATED from the header comment every tool already has, so it cannot drift.
  `node tools/m59-index.mjs` rewrites it; `--check` fails a stale one.

- Every tool in `tools/` is standalone `.mjs`, zero dependencies, run with
  `node tools/<name>.mjs`. Only the chat responder and AI director use the SDK, opt-in:
  `npm install --no-save @anthropic-ai/sdk@0.117.1`.
- `M59_ROOT` points at the Meridian 59 source tree. The compendium's citations
  and the Python analysis scripts both read it.
- **The offline tests are safe to run any time** — they open no socket and touch no
  roster. `node tools/m59-safespot-test.mjs`, `m59-which-test` (the gate that decides
  which fleet everything else acts on), `m59-chat-test`, `m59-collision-test`,
  `m59-routing-test`, `m59-impossible-test`, `m59-guild-test`, `m59-loadout-test`,
  `m59-supply-test` (the two-sided hand-over, against fakes of both kinds of session) and two
  dozen more; [`docs/m59-tests.md`](../../docs/m59-tests.md) lists every one with its assertion
  count and **what it pins**, which is the part worth reading before you change the code it
  guards. The rest need a live server — `m59-autopilot-test`, `m59-skills-test` and
  `m59-coop-test` want a broker on 8899 and fail with `ECONNREFUSED` without one, which is
  not a regression.
