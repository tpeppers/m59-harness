---
paths:
  - "tools/m59-which*.mjs"
  - "tools/m59-fleets*.mjs"
  - "tools/m59-combat-order*.mjs"
  - "tools/m59-combat-mode*.mjs"
  - "tools/m59-runlock*.mjs"
---
# Which fleet, which broker, and the urgent combat order

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## Which fleet — check this before you touch anything

For an authorized urgent player combat order, use
`node tools/m59-combat-order.mjs "Kill Player" --fleet prod --room "Room Name"`
from the deployed checkout immediately, or MCP `combat_order` with the expected
absolute `fleet_state`. Its identity check replaces the separate `m59-which`
preflight for this urgent entry. Do not inspect fleet/look, author a script or
deploy before dispatch. Use the room already specified in the conversation;
Upstairs in Castle Victoria is map 39. Keep selected automated units in their
assigned map and wait for exact-name visibility when the target is absent or
lost. Human-piloted characters are excluded. Verify `--check` readiness during
setup. **Against an INNOCENT target (not a murderer, outlaw or war enemy) a kill
needs `--accept go_red`** (MCP `accept: ["go_red"]`): without it safety stays on and
the server refuses the blow, because striking an innocent makes every unit an
outlaw. Against a murderer or outlaw it is not needed. See
[combat mode](../../docs/m59-combat-mode.md).

For conditional attacks during normal farming, use
`--when-absent farm --maps 39,544` with that CLI, or `combat_order` with
`when_absent: "farm", rooms: [39,544]`, restricted to the operator's requested
maps. A passive durable watch leaves `active` false; inspect `watch.enabled` and
`watch.phase`. It resumes after recovery and covers later arrivals while
preserving normal farming when the target is absent.

A fleet is a named roster, one per server, and **passing the wrong one operates on the
wrong fleet quietly**. Nothing errors; you just get a healthy broker holding characters
nobody is playing. So every fleet tool resolves the name the same way, most explicit
first:

| | |
|---|---|
| `--fleet <name>` | what this invocation said |
| `M59_FLEET=<name>` | what this shell said |
| `substrate/fleet-default` | what this checkout cares about — one line, gitignored |
| nothing | `substrate/fleet-state.json`, as it always was |
| `--fleet -` | that unnamed fleet, asked for on purpose |

```bash
node tools/m59-which.mjs            # which fleet, which roster, what the broker holds
```

Read-only, and it **exits non-zero on a mismatch** — when the broker is holding one fleet
and your next command would act on another. Every `/m59*` command runs it first for that
reason. If it reports a mismatch, stop: that is the failure that once took down a live
46-session broker while every step reported success.

**A broker is ours only when its `/health` state path IS our roster file** — never when its
fleet label merely matches, because two checkouts can each hold a fleet called `prod` and
they are not the same characters. It corroborates that against the roster lock, the pid
file, and the **process start time** of the pid answering, which is the checksum that tells
a genuine claim from a recycled pid wearing the same number.

**And it now has a third answer besides yes and no: `INDETERMINATE`, which also exits
non-zero.** A port that does not answer is a question, not a fleet. It used to fall back to
"some other broker that did answer" and report that as the verdict — so one slow reply from
the prod broker printed `MISMATCH: the broker is holding "shadow"`, naming 21 entirely
different characters, roughly one run in four. Prod's `/health` was measured at 1046ms idle
and 2573ms under load against 4ms for an idle broker, so **the busiest broker is the one
most likely to be missed, and it is always the one that matters**. `m59-which-test.mjs` (27)
pins all of it; run against the old code, another checkout's `prod` returned exit 0.

**But SILENCE is the question — a reply that is not HTTP is an ANSWER.** A port that speaks
something other than HTTP is definitely not a broker, and filing that under "could not ask"
is how a stale `broker-boscontrol.pid` naming port 8911, later handed to the RTS gateway,
made every run INDETERMINATE while the prod broker answered `/health` perfectly — and every
`/m59*` command gates on that exit code. The line is drawn at the status line and not past
it: a truncated body or an early EOF is what a REAL broker looks like when it is cut off
mid-answer, so those stay questions. **And when the LABEL matches but the roster file does
not**, it now names both paths and the checkout to run from, because telling the operator to
say `--fleet prod` is telling them to repeat what got them there.

`m59-which.mjs` answers for **one** fleet — the one the next command would touch. When
the question is *which fleets does this machine have at all*, ask the other one:

```bash
node tools/m59-fleets.mjs           # every roster here: slots, server, who is holding it
node tools/m59-fleets.mjs --json    # the same, for a launcher
```

A roster file **is** the credential store, so "the fleets with local credentials" is
exactly "the roster files under `substrate/`". It lists every one of them — named and
unnamed — with its slot names, the game server all its credentials agree on, whether a
broker is holding it and on which loopback HTTP port, and whether it is eligible for
local control. It never prints an account, a password or a character name, and it never
starts a broker. A broker is matched to a roster by the **state path** that broker's own
`/health` reports, never by fleet label: two checkouts can each hold a fleet called
`prod` and they are not the same characters.

`maps/m59-boswars`'s commander client is the first consumer — its main menu offers what
this reports rather than only what somebody typed on a command line.
