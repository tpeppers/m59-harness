---
paths:
  - "tools/m59-service*.mjs"
  - "tools/runtime/**"
  - "tools/m59-keeper-process*.mjs"
  - "tools/m59-broker.mjs"
  - "tools/m59-mcp-attach*.mjs"
  - "tools/m59-tui*.mjs"
  - "tools/m59-webui*.mjs"
  - "m59.sh"
  - "m59.ps1"
---
# Running the broker, the keepers, the front ends, and the run lock

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## Running the broker as a service

```bash
node tools/m59-service.mjs start   --fleet prod     # detached, survives this terminal
node tools/m59-service.mjs status  --fleet prod     # up/down, pid, how many are in game
node tools/m59-service.mjs restart --fleet prod     # the BROKER: live handover, nobody leaves
node tools/m59-service.mjs restart-keepers --fleet prod   # keepers onto new code, nobody leaves
node tools/m59-service.mjs stop    --fleet prod
node tools/m59-service.mjs logs    --fleet prod --follow
```

**Start it this way rather than by hand.** A broker started from a terminal belongs to
that terminal. One was found running with its whole ancestry dead — it had survived only
because Windows does not cascade-kill children — while its log went to a temp directory
that gets cleaned up. This gives it a pid file, a log in `substrate/broker-<fleet>.log`,
and a stop that finds it by `/health` rather than by process name.

It does **not** survive a reboot. `start` is one command; a Windows service would have
meant a third-party binary in a repository where every other tool is dependency-free.

**Every keeper is a child process of the broker** — `m59-keeper-process.mjs`, one per
character, each holding its own socket, on this fleet's port band (`substrate/keeper-bands.json`).
**Corrected 2026-08-27:** this line used to say every keeper ran *inside* the broker, and code
was written against that claim — the fleet-mate check's roster fallback was installed only in
the broker process, so inside every keeper it called the whole fleet strangers
(see [`docs/m59-keeper.md`](../../docs/m59-keeper.md#a-keeper-process-called-its-own-fleet-strangers)).
Two consequences: stopping the broker does **not** necessarily stop them, and a keeper
picks up new code only when it is itself restarted — **by handoff**, `m59-service.mjs
restart-keepers`: a replacement logs in and the old keeper exits, nobody leaves the world. It is
memory-gated and falls back, loudly, to the old `POST /stop` + 45s sweep only when a second
keeper process will not fit ([`docs/m59-operations.md`](../../docs/m59-operations.md#restarting-keepers-hand-them-off-do-not-log-them-off)). New fleet/account claims guard each exact keeper PID
before login. A broker restarting the exact same roster may atomically adopt verified
guarded survivors; a lab or copied/alias roster cannot. Claims predating keeper guards fail
closed and use the one-time `M59_ALLOW_UNGUARDED_TAKEOVER=1` migration in
[`docs/INSTALL.md`](../../docs/INSTALL.md#when-it-does-not-work), never lock deletion.

**A CHARACTER A PERSON IS PLAYING IS NO LONGER LEFT ON OLD CODE.** It cannot be handed off under them,
and `restart-keepers` used to skip it — once without a line (Gonzo, 2026-11-02: a live handover had
preserved his keeper with no record). Now it is replaced dormant if its keeper is already out of the
world, and otherwise gets a **pending successor**: a keeper on the new code, warm, inert, in none of
the broker's maps, that takes over as a handoff the moment the person logs off and sends nothing
while they hold the body. Memory-gated, gives up after 12 h (`--defer-max-minutes`), shown in
`m59-service.mjs status` and the `pending_successors` tool; `--skip-piloted` keeps the old
hands-off behaviour ([`docs/m59-operations.md`](../../docs/m59-operations.md#a-person-playing-a-character-a-successor-waits-for-them-to-log-off)).

**A BROKER RESTART IS A LIVE HANDOVER NOW, AND NOBODY LEAVES THE WORLD.** `restart` starts the
next broker warm beside the running one, transfers the fleet lock and every account lease to it
while both are alive (keeper guards kept, so no keeper notices), lets it adopt every running
keeper in place, and hands it the listening sockets — the port never closes, requests arriving
meanwhile are HELD and then forwarded, never refused. Until it commits the old broker is still
the broker, so any failure rolls back to exactly where it was, and an aborted handover never
falls back to a cold restart on its own (`--cold` is the old way). This existed because a broker
restart used to log all 24 characters off and back on one at a time, which in a fight is a
massacre. `runtime/broker-handover.mjs`; `node tools/runtime/broker-handover-test.mjs` (26);
[`docs/m59-operations.md`](../../docs/m59-operations.md#restarting-the-broker-hand-it-over-do-not-log-it-off).

**AND A KEEPER USED TO DIE WITH ITS BROKER, WHATEVER THIS FILE SAID.** On Windows libuv puts every
non-detached child into one kill-on-close job object, so the "guarded survivors" above never
survived anything — not an orderly exit, not a crash, not `taskkill /F`. Found 2026-10-06 when
the handover rehearsal adopted both keepers in place and then watched them die with the old
broker. Keepers are spawned `detached` since; the orderly `stop` still stops them explicitly.

Everything else about running it — the loopback-only buttons on the fleet page, the
piloted-client check it does before logging anybody in, why the roster never shrinks by
accident, and the 45s rejoin sweep and the three things it will not do — is in
[`docs/m59-operations.md`](../../docs/m59-operations.md).

## The two front ends

```bash
./m59.sh                 # the fleet terminal (m59.ps1 on Windows)
./m59.sh up              # broker + field command page, for this checkout's fleet
./m59.sh status          # both of them, and which fleet
./m59.sh down            # both of them again
./m59.sh field           # just open the page
```

`npm run terminal|start|stop|status|field` are the same commands. **Nothing lives in
these scripts** — every behaviour is in `tools/`, so prefer changing the tool. `m59-tui.mjs`
is a list and a keyboard; **`maps/m59-strategy-game` is a map in a browser**, a separate
repository that may not be here, and a web page failing to build **never blocks the
broker**. [`docs/m59-operations.md`](../../docs/m59-operations.md) has the lifecycle rules.

## Rules that have no exceptions

- **Attach to the broker, do not spawn a second one.** `m59-broker.mjs` with no
  arguments serves stdio MCP *and* resumes a fleet. With one already running,
  the second owner is refused before its listener opens and exits with status 3;
  it does not attach to the running process. `.mcp.json` points at
  `m59-mcp-attach.mjs`, which forwards to an existing broker and holds no state.
  Keep it that way.

- **BUT THAT LOCK DOES NOT SPAN CHECKOUTS, AND THE RULE ABOVE READS AS THOUGH IT DOES.**
  `m59-runlock.mjs` writes `run-prod.lock` into **its own** `REPO/substrate`. A tool run
  from a clone and one run from `prod-deploy` therefore take two *different* locks, see
  each other as absent, and both drive — or stop and restart — the same characters. The
  refusal above is real for a second broker within ONE checkout and buys nothing across two.

  Measured 2026-09-08: a session stopped the prod broker and all 21 keepers, did a
  checkout, and its own `m59-service.mjs start` answered *"already up"* — something had
  restarted the broker 62 seconds after the tree was written. It landed on the right side
  of the swap by luck; a little earlier and it would have come up on a half-swapped tree,
  with nobody having a reason to look. No supervisor was ever found: nothing in `tools/`
  daemonises a broker restart, the RTS gateway has no spawn path to one, and the TUI spawns
  a proxy rather than a broker. A *third session* running `m59-service.mjs start` from
  another checkout fits everything observed.

  So before any fleet-down, **ask who else is here** — `ListAgents`, then `SendMessage`.
  No lock will tell you, and that includes a keeper-only rolling restart, because another
  session's service may be talking to the same bodies. Point a prod tool run from a clone
  at the deploy's own lock: `M59_RUNLOCK_DIR=/c/code/m59-lab/prod-deploy/substrate`.
  And **check the swap actually took** — compare the broker's process start time against
  the mtime of the file you swapped, rather than trusting that a restart loaded what you
  wrote.

- **Do not `import` `m59-broker.mjs` to check it.** Importing runs it: it tries to
  take the fleet lock and start rejoin timers. `node --check tools/m59-broker.mjs`
  is the syntax check. `m59-supervise.mjs` had the same problem and now guards its
  main loop on being the entry point, so it can be imported for its pure helpers.
