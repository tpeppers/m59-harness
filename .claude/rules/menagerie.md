---
paths:
  - "tools/m59-menagerie*.mjs"
---
# The menagerie: characters on the broker that are not the fleet

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## THE MENAGERIE — characters on this broker that are NOT the fleet

A **host** is a character whose job is decided in advance: a merchant standing in Tos
selling the fleet's excess gear, telling passers-by what it has, answering whoever answers
back. Hosts share the fleet's broker, server, keeper band, safe-spot book and grudge book,
and **"the fleet" never means them.**

```bash
node tools/m59-menagerie.mjs status --fleet shadow    # what the menagerie is, and doing
node tools/m59-menagerie.mjs run    --fleet shadow    # the driver — a separate process
node tools/m59-menagerie.mjs enlist t9 --script merchant-tos --room 50
```

The requirement, in the operator's words: *"I don't ever want me to say 'send everyone to
Castle Victoria' and have it be interpreted to be ALSO one of these ride-along
characters."* So it is structural, not documented:

- **A host is a host because of the FILE it was loaded from.** `substrate/fleets/shadow.json`
  is the fleet; `substrate/fleets/shadow.menagerie.json` is the menagerie, derived from it
  so it can never be the wrong fleet's, and un-nameable as a fleet (`--fleet` allows no dot).
  Two maps in the broker, two writers, and `saveFleetState()` still opens only one file —
  because it carries forward everything already on disk, so a host written into the fleet
  roster by accident would be permanent.
- **Every MCP tool refuses a host, by agent name and by character name, in any argument at
  any depth. Reads included.** One door, `callTool`; the decision is a pure function in
  `m59-menagerie-guard.mjs`. `fleet` hides them and SAYS how many it hid.
- **What drives them is a different program with a different door.** `m59-menagerie.mjs`
  carries a token the broker minted at startup. That is a capability, not a security
  boundary — it stops the accident, which is the whole requirement.
- **But they ARE ours for "do not shoot".** `fleetCharacters()` includes hosts, in the
  broker and in every keeper process, because a host excluded from the fleetmate set is a
  stranger in a town full of our own armed characters. That is the Statler incident
  (2026-08-27) waiting to be reissued with a merchant as the victim.
- **The conversion is deliberate and one-directional at a time.** A character is created
  into the fleet and commanded normally until it is standing where it will live, then
  `enlist` moves its roster entry. It refuses while a broker holds the fleet, backs both
  files up, and writes the menagerie FIRST — a crash between the two writes leaves the
  character in both files, which the broker refuses to resume loudly, rather than in
  neither, which is a password gone.
- **A script is an instruction, so it is this machine's.** `substrate/menagerie/scripts/` is
  gitignored; `scripts.example/` beside it carries the shape. No language model is in the
  script engine — the input is a sentence typed by a stranger.

[`docs/m59-menagerie.md`](../../docs/m59-menagerie.md) has the argument for each of those, the
posture a host keeps (`survive`, `roam:false`, `assigned_room` — converged every round, or
the keeper walks the merchant off to hunt and the driver walks it back for ever), and the
traps. Guards: `m59-menagerie-test.mjs` (58) and `m59-menagerie-script-test.mjs` (40), both
offline.
