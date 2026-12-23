# Operating the fleet

Split out of [`CLAUDE.md`](../CLAUDE.md). Shortcuts, the service, the front ends, backups, the DM socket, the reports, and lending characters out.

## Click-to-play shortcuts

`node tools/m59-shortcuts.mjs` writes one shortcut per character into
`shortcuts/` — a `.desktop` file on Linux, a `.lnk` on Windows — carrying that
character's **host, port, account and password** on the client's command line, so
opening it drops you into the world as that character with no dialog:

```
Meridian.exe /H:127.0.0.1 /P:5959 /U:fleet01 /W:<password> /Q /S
```

- `--desktop` copies them to the user's Desktop as well.
- `--proxy` points them at `m59-proxy.mjs` (5961) instead of the server, which is
  what you want if the broker should keep driving while a human is inside.
- `--list` shows the roster; `--show` prints the real command lines.

**Each shortcut is a plaintext password**, so `shortcuts/` is gitignored and
written `0700`, exactly like `substrate/fleet-accounts.json`. Terminal output
masks the password unless `--show` is given — do not pass `--show` in a shared
transcript, and do not commit or paste the files.

**On Linux the shortcut can only be `steam -applaunch 893390 …`**, because the
client is a Windows binary and Proton belongs to Steam. A non-Steam copy on Linux
is reported honestly rather than guessed at. Steam **Game Mode** does not show
`.desktop` files at all; there, put one character's arguments in the title's
Properties → Launch Options.

**Logging in bumps the broker off that character** — Meridian allows one
connection per character. That is expected, and is how `m59-fleet.mjs spec`
works; use `--proxy` when you do not want it.


## Running the broker as a service

### The page has buttons, on the broker machine only

The fleet page carries Rejoin / Restart / Stop when it is opened on `127.0.0.1`. It binds
to every interface so it can be read from a phone, so the controls are rendered only for
loopback **and** the POST behind them is refused at the socket for anything else — a
hidden button is not a permission check. There is no Start button and there cannot be:
when the broker is down, nothing is serving that page.

### It looks before it logs anybody in

A resume logs in every character in the roster, and Meridian allows one connection each —
so a restart is exactly the thing that throws a person out of the world. It happened here:
a restart to load new code bumped the operator off Zoot mid-sentence, and the auto-claim
only noticed twenty seconds later, because it matches against live sessions and at boot
there are none.

So before the first login, `resumeFleet` reads the command line of every running
`meridian.exe` (`/U:` is the account — `m59-shortcuts.mjs` puts it there), matches it
against the **roster** rather than against sessions, and claims those agents as piloted.
A claim is what the reconciler honours, so one call keeps the character out of the resume
*and* out of the 45s rejoin sweep.

**A claim records whether the keeper was driving, and a second claim must not forget the
first one's answer.** Claiming stops the keeper, so anything that recomputes "was it
running" afterwards reads *stopped* — and this boot-time claim runs before there is a
session to ask at all. Robin, 2026-08-27: claimed "keeper was running" when the operator
logged in, re-claimed "keeper was stopped" at a broker resume, released as "stays
stopped", and rejoined with no keeper. So an existing claim's answer stands, and the resume
path passes the roster's standing orders as the answer — a character with orders was
driving, whatever the empty shell says.

Then it checks. A command line says what a process was *asked* to do, not that anyone
reached the world, so another character reads the who list and looks for that name — and
if the character is **not** online, the claim is released and the character resumed after
all. Otherwise a client left at the login screen would strand a character out of the fleet
for as long as its window stayed open, silently, because standing down looks exactly like
working correctly.

The who list speaks names and the roster speaks accounts, which is why a successful login
now writes the character's name back into the roster entry. That is also why the resume
log says `resumed t1 (Kermit)` rather than `resumed t1 (?)`.

### The roster never shrinks by accident

`substrate/fleets/<fleet>.json` is the only record of the account passwords, and a save
writes whatever `fleetState` currently holds — which *during a resume* is "everyone
processed so far". Anything saving inside that loop, and a keeper starting does, published
a truncated roster to disk for a few seconds: watched live it went 13 of 21 and back. The
old guard noticed, kept a `.prev`, and wrote the smaller file anyway. Now entries on disk
that this process has not loaded are carried forward, and only `forget` removes one.

### It puts back characters that fall out

The broker rejoins sessions that drop, every 45s, and restarts their keepers. This exists
because twenty-one characters once sat logged out for twenty-five minutes while the
broker reported itself healthy and holding twenty-one sessions, every one of them
answering "not in game". Three things it will not do:

- **Undo a `leave`.** Without `forget` that means "out until a restart", and it is honoured.
- **Fight a human.** One connection per character, so a click-to-play shortcut bumps the
  broker off. A character that drops again within 90s of being rejoined is read as
  contention and the wait doubles, to a 15-minute cap. To play one yourself, `leave` it
  first or use `--proxy` shortcuts.
- **Restore orders that were stopped on purpose.** It restarts the keeper that was
  running when the drop happened, not whatever the roster last wrote down.

`--no-rejoin` or `M59_REJOIN=0` turns it off.

### Keeping a character OUT on purpose: dormancy

```bash
node tools/m59-dormant.mjs                      # who is held out, why, until when, penalty deadline
node tools/m59-dormant.mjs hold t20 --for 15    # out for 15 minutes (logs it off if it is in)
node tools/m59-dormant.mjs hold t20             # out until `wake`
node tools/m59-dormant.mjs wake t20
```

The sweep above exists to put back characters that FALL out, and until 2026-10-07 it could not
tell a fall from a decision, so it undid every deliberate absence within a lap. A **dormancy**
(`tools/m59-dormancy.mjs`) is a keeper that is alive and wants to be offline, with a `reason`
(`pilot`, `operator`, `evade`), a `wake` rule (`pilot_released`, `deadline`, `manual`), and --
once the character has actually left an unsafe room -- the server's `penalty` window. The keeper
process holds the record and acts on it; the broker keeps a copy in
`substrate/dormancy-<fleet>.json` (gitignored), so a keeper that crashes or is replaced comes back
dormant instead of logging in. The sweep reads that file before anything else and wakes a character
only when `dormancyVerdict` says so, and then through the keeper's `/wake`, never `/rejoin` (which
a dormant keeper answers with 423). An unreadable file stops the lap's rejoins, and a keeper spawned
while it is unreadable starts dormant-until-told: reading garbage as "nobody is held" would log every
held character in at once.

- **Before 2026-10-29 a hold did not log anybody off.** The keeper "closed" its client with
  `session.client.close()` inside `try {} catch {}`, and `M59Client` had no such method: the keeper
  recorded the character as out while the server still held it in the world. Fixed in
  `m59-client.mjs`; a keeper picks it up when it is restarted (`restart-keepers`), so until then read
  `pbLogged_on` or the broker's `session_characters`, not the keeper's `in_game`.
- **Logging off to escape.** Logging off is the one move in this game that breaks a fight -- the
  ghost it leaves cannot be attacked (`logghost.kod` has no combat handler) -- and the sweep used
  to log the keeper straight back in, onto the square you left. **Hold the character first, then
  log off.** The moment your client goes is stamped as the logoff (room unknown, treated as unsafe).
- **The server's clock outranks every reason.** A logoff outside an inn, an adventurers' hall or
  your guild hall's interior leaves a ghost that is struck 540-660 s later (items dropped, spell and
  skill points lost, scaled by recent unsafe logoffs; `user.kod:665-689`, `logghost.kod`). A hold
  brings the character back by `earliest - 60 s` unless it says `--accept-penalty`. Logging back on
  for under 120 s does NOT reset that clock (`user.kod:680`), and the arithmetic knows it.
  `SAFE_LOGOFF_ROOMS` lists the 23 rooms that carry `ROOM_SAFELOGOFF`.
- **A person playing a character no longer leaves its keeper on old code.** `restart-keepers`
  used to skip a piloted character ("being played by a person"), and when the person logged out the
  OLD keeper was told to rejoin. Now a piloted character whose keeper is disconnected is replaced
  DORMANT: no handoff (there is no connection to hand), the replacement starts with a `pilot`
  record, the old keeper is stopped, and the sweep wakes the new one when the person is done. Where
  that swap is not safe right now -- a person playing THROUGH the keeper's own socket (`--proxy`), or
  an old keeper that will not say whether it is connected -- a **pending successor** waits for them
  instead (2026-11-02; [below](#a-person-playing-a-character-a-successor-waits-for-them-to-log-off)).

**Not built yet, and shaped for:** a keeper that logs ITSELF off to survive (`reason: 'evade'`).
The playbook verbs `logoff` and `call_for_help` already promise "stay off for `stay_off_s`" and say
the broker honours the window; it never did, and `breakOut` reconnects rather than staying off. The
keeper's `goDormant()` and the record's `must_wake_by` are what those verbs should call and read.

### A staged start: every keeper warm, nobody logged in

```bash
node tools/m59-service.mjs start --staged --fleet prod   # or M59_STAGED_START=1 on the broker
node tools/m59-tui.mjs --fleet prod                       # L scouts one; A (twice) logs on the rest
```

For looking at the server before the fleet walks into it. Before the first spawn the broker
writes an ordinary `operator` / `manual` dormancy, `by: "staged-start"`, for every roster
character that does not already carry one, so every keeper comes up warm (process, map, routes,
port) and dormant. Everything that already respects a dormancy respects this: the rejoin sweep,
`restart-keepers`, and a broker handover (an adopting successor writes no holds of its own and
the ones on disk carry over). `/health` reports `staged.held`.

`L` in the TUI launches the client as one of them, exactly as it always does; its keeper is out,
so nobody is bumped. `A` -- offered only while somebody is staged, and asked twice -- calls the
`dormancy` tool's `start_all`, which wakes every staged hold in lanes of
`M59_KEEPER_CONCURRENCY` (6). Holds anybody else wrote are left alone. The character you are
scouting with is not woken under you: its hold becomes a `pilot` one and its keeper logs in when
your client closes. **If you log the scout off BEFORE pressing A**, the release stamps a logoff
under an operator hold (room unknown, treated as unsafe), so the penalty guard logs that one
character back on about eight minutes later -- that is the ghost rule in the section above, not
a fault.

### Restarting keepers: hand them off, do not log them off

```bash
node tools/m59-service.mjs restart-keepers --fleet prod          # every keeper
node tools/m59-war-restart.mjs --fleet prod --agents t1,t8       # just these
node tools/m59-update.mjs --keepers --fleet prod                 # the same, from the update tool
```

**This is the standard way to put keepers onto new code, and it is a critical fix, not a
special mode.** Each keeper is handed off: a hidden replacement logs in, the server drops the
old connection, the old keeper exits (`war_restart`, `warRestartKeeper` in `m59-broker.mjs`).
Nobody leaves the world. The old way — `POST /stop` on the keeper port, then the 45s rejoin
sweep — is a LOGOFF: characters leave and come back one at a time, and on 2026-09-30 an enemy
player killed them one by one as they logged back in.

**It is gated on memory, and a fallback is announced.** A handoff runs a second keeper process
for that character for a moment, so `m59-keeper-restart.mjs` hands off only when

    free physical memory > (concurrency + 1) x per-keeper RSS + margin

— per-keeper RSS measured from the running keepers (largest one) when it can be read, else
`M59_KEEPER_RSS_MB`, else 600 MB; margin `M59_RESTART_MARGIN_MB`, else 2048 MB. A concurrency
that does not fit is lowered first; only a machine that cannot afford ONE handoff falls back to
the stop-and-sweep, and it prints `LOGOFF RESTART:` with the free memory and the threshold.
Even then the character's assignments survive: since 564887c the old keeper writes its claims,
busy, live policy and mode to `substrate/fleets/.keeper-carry/` on `/stop` (and on `/handoff`
and SIGTERM), and the respawned keeper adopts them (`m59-keeper-carry.mjs`).
Measured on prod 2026-09-30: 24 keepers at ~490 MB, 15.1 GB free of 63.8 GB, and a full 24/24
handoff at concurrency 1.

`M59_RESTART_MODE=handoff|logoff|auto` (or `--mode`) overrides it; default `auto`. A forced
handoff on a short machine goes ahead with a warning; an unrecognised value is reported and
treated as `auto`.

**Concurrency is one at a time unless the broker says otherwise.** Before fae8bd3 concurrent
handoffs probed the same free port and one died `EADDRINUSE` (nine of twenty-two at
concurrency 3). A broker with the port reservation advertises
`keeper_handoff: {port_reservation: true}` on `/health`, and only then does the default rise
to three.

#### A person playing a character: a successor waits for them to log off

```bash
node tools/m59-service.mjs restart-keepers --fleet prod                        # default: piloted ones get a successor
node tools/m59-service.mjs restart-keepers --fleet prod --skip-piloted         # leave them exactly as they are
node tools/m59-service.mjs restart-keepers --fleet prod --defer-max-minutes 240
node tools/m59-service.mjs status --fleet prod                                 # "successor  t18 pid ... waiting 12m"
```

A character a person is playing (a DebugClient or shortcut login, a remote pilot lease, or a spectate
keeper on their connection) cannot be handed off: the replacement's login would bump them. On
2026-11-02 `restart-keepers` skipped Gonzo (t18) **without a line** -- a live broker handover had
preserved his keeper under the pilot without a `keeperProcesses` record, and the restart only walked
that map -- and when the operator let go, the same old keeper resumed him on the old code. Operator:
*"add an option to that where the keeper's started inert and waiting for me to log off before it
logs on."* So now each such character gets one of three things, and the restart says which:

- **replaced dormant** (since 2026-10-07): its keeper is already out of the world (the person's client
  bumped it), so the replacement starts with a `pilot` hold, the old keeper is stopped, and the sweep
  wakes the new one when the person is done.
- **a pending successor**: the swap is not safe now -- the person plays through the keeper's own
  socket, or the old keeper would not say whether it is connected. A keeper on the new code is spawned
  warm and DORMANT on a record of its own (never the shared dormancy store), with the account's
  ownership guard beside the old keeper's, and registered as that character's successor
  (`runtime/pending-successors.mjs`). It is in none of the broker's maps, so no order, policy push,
  lease or rejoin reaches it, and it sends nothing to the server. The output line reads
  `t18   piloted: successor staged (pid 4242, port 9530) on the new code, inert; takes over when the
  pilot logs off, gives up ... (old pid 29352 keeps the body until then)`.
- **skipped**: `--skip-piloted` (tool argument `skip_piloted`) leaves every character a person holds
  exactly as it is -- no swap, no successor -- and says so.

**When the person lets go** (client exits, remote lease lapses, spectate heartbeat ends), the pilot
watch notices in seconds and the successor takes over the way a handoff does: the old keeper is
FENCED (`/handoff`: it will not reconnect by any path), the person's absence is checked once more, the
successor is woken (it re-reads the roster's orders and adopts the old keeper's carry) and logs in --
a still-connected old keeper is dropped by the server, which is its cue to exit -- and only when the
successor answers `in_game` and `connected` with its own pid are the broker's records swapped; then
the old keeper is told to stop, its socket already gone. A dormancy hold that does not end with the
person (an operator hold, an evade) is honoured: the successor takes that record instead of logging
in. The rejoin sweep steps over the character for the whole wait, so the OLD keeper is never
`/rejoin`ed onto the old code first.

**It never touches a held body, and it is bounded.** `occupied` is asked before anything is sent and
again immediately before the wake; a person who comes back in between keeps the body and the fence is
withdrawn. A successor is a whole keeper process (~500 MB), so it is staged only when the one-handoff
memory gate passes (`m59-keeper-restart.mjs`), and a short machine refuses with the numbers. It gives up
after `--defer-max-minutes` (tool `defer_max_minutes`; env `M59_PENDING_SUCCESSOR_MAX_MIN`; default
12 h): the successor is stopped, the reason logged and written to the character's ledger
(`keeper_successor`, `torn_down`), and the old keeper keeps the body on its code -- run
`restart-keepers --agents t18` once the person is done. A take-over that fails (the successor never
reaches the world, the old keeper will not take the fence) is tried ONCE: the successor is stopped, the
fence withdrawn, and the old keeper and the sweep carry on exactly as before. A second `restart-keepers`
replaces a waiting successor with one on the newer code.

**Where to see one.** `m59-service.mjs status` prints a `successor` line per waiting character;
`/health` carries `pending_successors`; each fleet row carries `pending_successor` (`{pid, port, since,
gives_up_at}`, null nearly always); the broker tool `pending_successors` lists them and `cancel`s one;
the ledger records `keeper_successor` rows (`staged`, `activated`, `torn_down`). A live broker handover
carries the book (pids and ports, never process handles) and only the broker that owns the fleet may
wake one; an orderly broker stop stops them. A successor whose broker crashed without handing its book
on exits by itself five minutes after its give-up time, and is never adopted as a surviving keeper.

### Restarting the broker: hand it over, do not log it off

```bash
node tools/m59-service.mjs restart --fleet prod          # live handover; nobody leaves
node tools/m59-service.mjs restart --cold --fleet prod   # the old way: every character logs off
```

**A broker restart no longer stops a keeper.** `restart` asks the running broker
(`/control/handoff`, loopback only) to start its successor warm beside itself — same program,
argv, environment and log, on a private IPC channel — and to give it the fleet. The successor
loads everything while owning nothing and serving nothing; then the predecessor freezes, HOLDS
new requests, transfers the fleet lock and every account lease to the successor's pid
(`transferFleetLock`, a compare-and-swap that keeps every keeper guard), sends a snapshot of
what only lives in its memory, waits while the successor adopts every running keeper in place,
and finally passes it the listening sockets themselves. The port never closes; held requests
are forwarded to the successor; the old broker drains what it had already accepted and exits
without touching a keeper. `runtime/broker-handover.mjs` has the protocol and its argument.
It reports `pid A -> B`, how many keepers were adopted in place, and how long requests were
held — measured on the lab fleet, about a second with keepers, 19 ms without.

**Until it commits, the old broker is still the broker.** Any failure — a successor that never
warms, cannot adopt a running keeper, or cannot serve on the sockets — kills the successor,
transfers ownership back with the tokens the predecessor itself generated, unfreezes, and runs
the held requests where they arrived. An aborted handover therefore exits non-zero and does
**not** fall back to a cold restart: the fleet is still fully up, and a cold restart is exactly
the outage this exists to avoid. `--cold` is the operator saying otherwise.

**A broker older than this cannot hand over**, so the first restart onto this code is cold, once.
Every restart after it is live. `/health` advertises `broker_handoff` when a broker can do it.

A human-piloted character is not resumed into a session during handover. Its existing
keeper is preserved only when the exact PID, port, agent, character and transferred
fleet/account guards agree. This includes an inactive game connection: preserving the
process does not log in, release the pilot or issue character orders. A missing identity
or guard still aborts the handover. This avoids an inactive piloted keeper blocking an
otherwise complete warm adoption.

**Keepers are spawned DETACHED, and before 2026-10-06 they were not, which made every keeper die
with its broker however the broker ended.** On Windows libuv puts each non-detached child into
one job object created with `KILL_ON_JOB_CLOSE`, so an orderly exit, a crash and `taskkill /F`
all killed the whole fleet with the broker. This file and the broker's comments said keepers
"deliberately survive a broker-only kill" and guarded adoption was built on it; no prod log ever
contained `adopted guarded surviving`, and the lab rehearsal of the handover found why — both
keepers adopted in place, then gone the instant the old broker exited. Detached, a keeper now
outlives a crashed broker and the next one adopts it. The orderly `stop` still stops every
keeper explicitly. The handover refuses while any keeper was started attached (by older code),
because those would still die with the old broker — `restart-keepers` replaces them first.

Deliberate logoffs stay where they are for their own reasons: `leave`, `m59-service.mjs stop`,
`restart --cold`, and `m59-shutdown.mjs`.

**Rehearsing it.** `M59_HANDOFF_FAULT=install|adopt|listen` in the environment a LAB broker was
started with makes its successors refuse at that stage, which is how the rollback was proven on
real processes: the old pid kept the fleet, the lock named it again, and the keepers never
noticed. Nothing sets it by default. Timeouts: `M59_HANDOFF_WARM_MS` (240 s),
`M59_HANDOFF_ADOPT_MS` (90 s), `M59_HANDOFF_DRAIN_MS` (120 s, how long a retired broker waits
for its in-flight requests), `M59_HANDOFF_ADOPT_CONCURRENCY` (24).

## The job board

```bash
node tools/m59-jobs.mjs                       # running / paused / orphaned / resumed / recent, and who is held
node tools/m59-jobs.mjs list --state paused   # one line per job (--agent t6, --kind fleetscript, --json)
node tools/m59-jobs.mjs pause --agents t5,t6  # stop every job holding them; --all; --force for finish-on-alert jobs
node tools/m59-jobs.mjs resume --all          # spawn each paused job's restart
node tools/m59-jobs.mjs cancel --agents t17,t20   # retire them: a live one is stopped, and nothing ever resumes them
```

**`cancel` exists because `pause` keeps the restart, on purpose, and an alert resumes what it paused.** A launch
taking characters that a tripwire-paused job holds (on 2026-10-29: `buy-sapphires [t17,t20]`, the solo avar-road
errand that had just killed Lew and Zoot) would otherwise see that job restart mid-launch. By ids or agents only —
there is no `--all`, because it is not undone. Broker tool `job_cancel`; a broker started before it does not have it.

**AND `cancel --agents` OVERRIDES THE BODY, NOT ONLY THE JOB** (`tools/m59-overrides.mjs`, 2026-11-17). Operator:
*"Can we add a 'cancel/override' functionality ... so that we don't keep letting things run that we know will fail?"*
Killing the job left three things running on a doomed chain: the supervisor that launched it went straight on to its
next step for the same body, the keeper lease outlived the job (Rowlf's cancelled `buy` held "is busy" for 18 more
minutes), and an open trade blocked the `make_space` that would have rescued him. So `cancel --agents` now also
releases each keeper lease and open trade, and writes `substrate/overrides-<fleet>.json`: **liveStart refuses every
fleetscript on an overridden body** — any supervisor, any session — for 15 min (`--hold N`, `--hold 0` for none), naming
who set it and how to lift it. `m59-jobs override` lists them, `override clear --agents t11` lifts one; a rescue that
must drive the body anyway waives `liveStart`, as it already must for a live job. An unreadable file refuses.

Every run that holds characters is a **job the broker holds** (`tools/m59-jobboard.mjs`, persisted to
`substrate/jobs-<fleet>.json`). Operator, 2026-10-25: *"any scripts can register themselves to be cancelled and/or
restarted by alerts ... a universal job board that's held open by the broker"* — the day a hostile login found
archers, a fire queue and a dozen one-off movers holding leases, and the retreat could not move a body until each was
found and killed by hand.

- **Fleetscripts are on it without doing anything.** The REPL hands the runner the line it ran (`setJobContext`),
  the runner registers after it takes the lock and ends the job with done/failed; the restart is that line, replayed
  from `substrate/scratch/repl-inputs/job-<run>.txt`. A script that must not be interrupted — the island ride —
  declares `finishOnAlert: true` on itself (or `finishOnAlert=true` on the line).
- **Any other script joins in one call**: `registerJob({ name, agents, restart, stopFile })` from
  `tools/m59-jobclient.mjs`, `addPid(child.pid)` for a REPL child holding the leases, `end()` when done. An
  unreachable broker makes it a no-op, said once: registration is bookkeeping, never a precondition.
- **An alert calls `job_pause`** (by agents, or all): each job's stop file is touched and its pids killed, so the
  retreat can move the bodies; finish-on-alert jobs are left running. After the quiet period, **`job_resume`** spawns
  each restart with `M59_JOB_RESUMES=<id>`, and the new run's job names the one it resumes. A paused job with no
  restart is cancelled rather than left paused for ever.
- **Orphans are found, not assumed**: a running job whose owner pid is gone, whose pid now belongs to a different
  process (start time), or whose promised heartbeat stopped reads `orphaned`, on every read and every minute.
- **It survives a live broker restart.** The handover snapshot carries the board (and flushes it); requests held
  during the freeze are forwarded, so job calls in the window are not lost; a job call admitted just before the
  freeze that finished after the snapshot reaches the successor as `late-state` before the commit; the successor
  re-verifies every running job before it commits and reports what it orphaned in the receipt (`report.jobs`). A
  warm successor never writes the file, a retired predecessor stops writing it, and a rollback leaves the
  predecessor's board exactly as it was. Pinned in `tools/runtime/broker-handover-test.mjs` and `m59-jobs-test.mjs`.

## The two front ends, and the one command that starts everything

```bash
./m59.sh                 # the fleet terminal (m59.ps1 on Windows)
./m59.sh up              # broker + field command page, for this checkout's fleet
./m59.sh status          # both of them, and which fleet
./m59.sh down            # both of them again
./m59.sh field           # just open the page
```

`npm run terminal|start|stop|status|field` are the same commands for anyone who reaches
for npm first. **Nothing lives in these scripts** — every behaviour is in `tools/`, so
prefer changing the tool.

There are two views of the same fleet and neither replaces the other. `m59-tui.mjs` is a
list and a keyboard: it is the only one that can start a program, which is what `L`, `B`,
`C` and `F` are for. **`maps/m59-strategy-game` is a map in a browser** — the world, the
roster on it, and a small order set that becomes ordinary broker calls. It holds no
credentials, starts no broker, pins itself to `127.0.0.1`, and its worker refuses
non-loopback hosts, because it is a control plane rather than a dashboard.

`m59-webui.mjs` owns its lifecycle, and `m59-service.mjs` starts and stops it with the
broker — **after** the broker answers, since a page that comes up first spends its first
seconds reporting a fleet that is not there. `F` in the terminal ensures it is running and
then opens a browser at it. `node tools/setup.mjs webui` installs it; `all` runs that.

Four things it does rather than documents:

- **IT NEVER BLOCKS THE BROKER.** The broker holds twenty-one irreplaceable sessions and a
  web page failing to build is not a reason for the fleet not to come up. An absent
  sibling, an uninstalled one and a failed start are all reported and `start` still exits 0.
- **IT IS A SEPARATE REPOSITORY AND MAY NOT BE HERE** — same arrangement `B` has with
  `maps/m59-boswars`. `M59_STRATEGY_DIR` names it when it does not live beside us, and
  "absent", "not installed" and "somebody else is on the port" are three different answers
  that the tool says apart.
- **IT NEVER STOPS SOMETHING IT DID NOT START.** The pid file is the authority; a port
  answering with no pid file of ours is reported as somebody else's and left alone. Stop
  signals the process GROUP, because `npm run dev` is npm with a child and a bare kill
  leaves the dev server orphaned and holding the port — which then reads as "not ours" for
  ever after.
- **It runs `npm run dev`, not the bundler directly**, because that script's `predev`
  refreshes the page's generated world and room maps out of this harness. Skipping it
  serves whatever the map looked like the last time somebody built.

A one-shot HTTP GET in that module has a hard timer under it and settles on `close` as
well as on `end`. The first version capped the body with `req.destroy()`, which emits no
`end` — so the promise never settled, the status line silently stopped printing, and the
only symptom was Node's "Detected unsettled top-level await" on the one code path where it
happened to be the last thing running.


## The client `L` starts is the patched one, and it does not log itself off

```bash
node tools/m59-devclient.mjs --check                # is a patched client built, and where
node tools/m59-devclient.mjs --universal            # write shortcuts/dev.bat and nothing else
node tools/m59-devclient.mjs --fleet arena TESTER   # dev-TESTER.bat: one `call` line into dev.bat
shortcuts\dev.bat <host> <port> <account> <password> [label]
```

There are two clients on this machine and they are different binaries. Steam's is a
stock 32-bit retail build. The one in the source tree's `run/localclient/` is built from
`clientd3d/` **as x64**, with `m59dbg.c` in it — the overlay, the caption that names the
room and the square, the F5 signal, the help key that opens the room view — and, since
2026-08-26, **without the idle logoff**. Stock, `LogoffTimerStart` arms a timer that quits
the session after `[Miscellaneous] Timeout` minutes (20 by default) with no key or click,
the setting is per-machine and rewritten on exit, and nothing on a launch line can turn it
off; a client left up overnight to gather data was gone by morning with a clean `REQ_QUIT`
in the log and no other trace. In the patched build the timer never arms. The Timeout
dialog still saves its number and the number is not read. Two more, since 2026-08-27:
**the safety is on at every login** — stock reads `[Interface] Aggressive` back from the ini
and merintr sends it as the `UC_SAFETY` on entering the game, so one `safetyoff` in an
earlier session came back for every session after it; the patched build never reads it,
and `safetyoff` or the preferences dialog still turns it off for the rest of that session
only. And **a stackable purchase opens at 50** (`DEFAULT_PURCHASE` in `buy.c`) instead of
the merchant's own stack size — the 5 herbs and 4 elderberries at Morrigan's that every
restock began by retyping; withdrawals still open at all of what is there. `M59_CLIENT`
names the binary when it is not in the default tree; the build line is what `--check` prints when nothing is
there (**`vcvars64`**, not 32 — the objects in `clientd3d
elease` are x64, and one x86
object among them fails the link rather than producing a wrong binary).

**`shortcuts/dev.bat` is the one file that knows how to start it.** It names no character:
the character is its five arguments, in the order host, port, account, password, label.
The per-character `dev-<name>.bat` files are one `call` line each into it, and the fleet
terminal's `L` key calls the same file with the same five arguments built by the same
function (`universalLauncherArgs`), so the terminal and the shortcuts cannot start two
different clients. Every launch that routes through it rewrites it first when it is stale,
so the file on disk is always the current tool's opinion. What the calling environment
already says — `M59_OVERLAY_DIR`, `M59_SIGNAL_PORT`, `M59_DEBUG_TITLE`, `M59_MAP_URL` —
wins over what the file would set. The endpoint is decided at start-up, not when the file
was written: `--endpoint <host> <port>` asks `substrate/proxies/` whether a live proxy is
fronting that server and answers with the proxy if so, which is what lets the broker keep
driving a character while you watch it. `M59_DEVCLIENT_DRYRUN=1` prints what it resolved
and starts nothing, which is how `m59-devclient-test.mjs` (31) exercises the real file.

The terminal prefers the patched client whenever `--check` would find one and falls back
to Steam's otherwise; `M59_TUI_STOCK_CLIENT=1` asks for Steam's on purpose. A `.bat` that
`start`s something cannot hand a pid back, and everything after the launch — the pilot
claim, the wait for a window, the injection — needs one, so the client is found afterwards
by the account on its command line and by having been created after the launch was asked
for; a second window somebody left open on the same account is excluded by the timestamp,
and a client that never appears is reported in `substrate/m59-launch.log` rather than
waited on for ever.

**Two architectures means two agent DLLs.** `m59agent.dll` is x86 and loads only into
Steam's client; `m59agent64.dll` is the same `m59agent.c` built x64 for the patched one
(`cl /LD /O2 /MT m59agent.c /link /OUT:m59agent64.dll ws2_32.lib user32.lib` under
`vcvars64`). `LoadLibrary` of the wrong one returns NULL with no other symptom, so
`m59-inject.ps1` asks each client which it is (`IsWow64Process`), injects the 64-bit
clients from the 64-bit PowerShell it starts in, and re-launches as 32-bit for the rest.

The password is on `dev.bat`'s command line rather than in its body, which is the same
exposure as the client's own command line, readable to anything that can list processes;
`shortcuts/` stays gitignored regardless.

## Archiving prod clutter: use the tool, never a bare `mv`

```bash
node tools/m59-substrate-archive.mjs check                        # every live import that does not resolve
node tools/m59-substrate-archive.mjs move <paths...>              # dry: what would move, and what refuses
node tools/m59-substrate-archive.mjs move <paths...> --apply      # into substrate/scratch/archive-<today>/substrate/
node tools/m59-substrate-archive.mjs move <paths...> --with-importers   # the whole closure instead of a refusal
node tools/m59-substrate-archive.mjs restore <file-or-module> [--apply]  # it, and its own archived imports
node tools/m59-substrate-archive.mjs restore-missing [--apply]    # everything `check` reports that an archive holds
# against prod (read-only until --apply): M59_SUBSTRATE_DIR=C:/code/m59-lab/prod-deploy/substrate
```

**On 2026-10-21 ~630 files were moved out of prod's `substrate/` with a bare `mv` to clear it for a
cut, and live code still imported some of them.** `pvp-strategies/bastion.mjs` lost seven guard
modules, so every keeper's PvP refresh failed and the keepers kept running the module they had
loaded before (FleeTA) for hours while reporting "bastion"; the courier lap would not import;
`strategies/chalice-farming.mjs` read as "off"; `cv-lockdown` stayed broken. Nothing errored loudly.

So archiving goes through `m59-substrate-archive.mjs`. It builds the import graph over the substrate
(static, `export ... from`, dynamic `import('<literal>')`, `new URL('<literal>.mjs', import.meta.url)`,
`?v=` queries stripped), plus the top-level modules of every directory in a `substrate/*-dirs.json`,
plus the strategy NAMES in `pvp-strategy[-<fleet>].json` and every `farm_strategy` value — and **`move`
refuses, moving nothing, when any file in the set is reached by a file staying behind or by an
assignment**, naming each importer. `--with-importers` archives the closure instead. Files are kept at
`substrate/<path>` inside the archive with `MOVED.txt` and `README.txt` beside them, which is the layout
restore reads. Data files are read by name rather than imported: one named by live code is a warning,
not a refusal. A string built at run time (`import(name)`) cannot be seen by any static scan; the
automatic restore below is the net under that.

**And reviving an old posture puts its modules back by itself.** When `loadFleetScripts`
(`m59-fleetlib.mjs`, so the REPL too), `PvpStrategyHost.refresh` (`m59-pvp-strategy.mjs`), the travel /
town strategy `load` (`m59-strategies.mjs`) or `loadFarmStrategy` hits `ERR_MODULE_NOT_FOUND`, every
missing in-substrate import that module reaches is restored from the newest
`substrate/scratch/archive-*/` (only from there, only to its original path in the same substrate,
never over an existing file; each one logged loudly and appended to the archive's `RESTORED.txt`), and
the import is retried once. With no archived copy the original error stands, plus the `check` hint.
A PvP strategy whose refresh is failing while an older module still answers now says so:
`combat.pvp_strategy.stale`, `loaded_strategy` and a `warning` reading `CONFIGURED "x" BUT RUNNING "y"`.
**A running keeper has the old loaders until it is restarted** (`m59-service.mjs restart-keepers`).

`m59-deploy.mjs --status`/`--verify` runs `check` against prod's substrate and lists what is broken,
with the restore command. `node tools/m59-substrate-archive-test.mjs` (56, offline) is the guard.

## Backing the fleet up, and putting it back

```bash
node tools/m59-backup.mjs                 # every destination, everything
node tools/m59-backup.mjs --list          # what exists, where, and how many rosters
node tools/m59-backup.mjs --credentials-only    # just the irreplaceable part, seconds
node tools/m59-backup.mjs --verify <dir>  # re-hash a backup against its own manifest
```

Two destinations by default — `C:\m59\backups` and `D:\m59\backups`, override with
`M59_BACKUP_DIRS` or repeated `--to` — because a backup on the same disk as the original
protects against somebody deleting a file and against nothing else.

**What is actually at risk, in order.** The **rosters** (`substrate/fleets/<name>.json`,
`substrate/fleet-state.json`, `substrate/fleet-accounts.json`) are the only record of the
account passwords: no reset, no email on the account, no way to ask the server. Lose one
and those characters are not deleted, just permanently unreachable. Then the **character
sheets**, which are the only snapshot of `prod` — `m59-shutdown.mjs` copies the *server's*
savegame aside, and prod's server is somebody else's machine, so run against prod it copies
a stale local save and reports success. Then the **records** (abilities, banks, tougher,
descriptions, history), none of which can be backfilled.

The backup refreshes the character export first (`m59-sheet.mjs --checkpoint`), and carries
on without it if the broker is down — saying so — because a backup that refuses to run when
the fleet is down is missing exactly when the rosters most need copying.

Four things it enforces rather than documents:

- **A backup with no roster in it is refused.** The failure that matters is not a crash, it
  is a nightly job reporting success while containing everything except the one file nobody
  can regenerate.
- **`*.lock` is never backed up.** `prod.json.lock` is 32 bytes naming a pid; restored it is
  a stale claim that stops a broker starting. It was also being *counted as a roster*, so a
  directory holding nothing but a lock would have satisfied the guard above.
- **Nothing is written inside the repository** — in there it is either committed (plaintext
  passwords in git, for ever) or gitignored and deleted by the next clean.
- **What was written is read back**, hashed. That caught a real bug on the first live run:
  hashing each file once but re-reading the source per destination gave D: different bytes
  for `substrate/hits/*.json`, which the running broker rewrites every few seconds. Sources
  are now read once and the same bytes go to every destination, so the copies are identical.

```bash
node tools/m59-restore.mjs --list
node tools/m59-restore.mjs --latest          # says what it WOULD do, changes nothing
node tools/m59-restore.mjs --latest --apply
```

**Restore is the dangerous half, in a specific way.** A roster gains entries over time — a
new character, a name written back after a first login — so a week-old backup is a smaller,
older, entirely valid-looking file that restores cleanly and silently loses every account
added since. So: it plans by default and needs `--apply`; it **refuses while a broker holds
the fleet**, which owns the roster and rewrites it from memory (stop it with
`m59-service.mjs stop` first); it copies whatever it replaces to
`substrate/.before-restore-<stamp>/` — gitignored, and holding rosters, so it is as secret
as the originals; and **a roster that would shrink is refused outright** unless you pass
`--force`. A backup that does not verify against its manifest is never restored at all.

`node tools/m59-backup-test.mjs` (42) pins all of that against scratch directories.

## Setting a test scenario up — DM powers, and a scenario in one file

Everything in this section is for a server running **on this machine**, and all three tools
refuse a host that is not loopback rather than trusting you to remember. The maintenance
port is unauthenticated and IP-restricted and that is its entire security model, so
pointing it at `prod` — somebody else's machine, with real players on it — is not a
configuration choice.

```bash
node tools/m59-dm.mjs where TESTER Alpha           # names -> object ids
node tools/m59-dm.mjs relocate Alpha,Bravo 60 --at 13,16 --verify
node tools/m59-dm.mjs kit TESTER --stats 50 --health 151 --karma -60 --spells 99
node tools/m59-dm.mjs heal Alpha,Bravo
node tools/m59-testbed.mjs up    scenarios/arena.json     # the whole scenario
node tools/m59-testbed.mjs reset scenarios/arena.json     # between rounds
node tools/m59-patrol.mjs --agents arena1,arena2 --room 60 --radius 5
```

**WALKING IS THE WRONG TOOL FOR PLACING A TEST CHARACTER.** Getting six characters from the
newbie island to the Tos arena by travelling took about twenty minutes and failed halfway
on five of them; the same placement over this socket is **0.22 seconds, verified**. The
primitive is `System.UtilGoNearSquare` (`util.kod:20`), whose own docstring is "Move any
object anywhere in any room" and which is what the DM rescue spell uses.

**A SCENARIO FILE IS A CREDENTIAL STORE**, because creating the account is the one step that
cannot go over the game protocol. `/scenarios/*.json` is gitignored for the same reason a
roster is; `*.example.json` is the exception and its passwords are placeholders.

Five things these tools do that are not obvious:

- **THE SOCKET NEEDS NO PACING AT ALL, and every other caller in this repository paces
  itself.** 70ms in `m59-godmode.mjs`, 400ms in `m59-makefleet.mjs` — and that pacing IS
  their runtime. Measured: **2000 commands written as one buffer got 2000 replies**, with
  no elapsed time beyond the settle wait the measurement itself imposed. `m59-dm.mjs`
  writes a batch in one go and reads until a sentinel, so a full character kit went from
  fourteen seconds to under one.
- **OBJECT IDS ARE NOT STABLE. The server renumbers them when it garbage-collects, which it
  does on every save** — `[Auto] SavePeriod` is 15 minutes here. In one session a character
  resolved as 7218, was configured as 7218 successfully, and half an hour later object 7218
  was a heartstone while the character had become 7124. Nothing errored. So resolve names in
  the same batch that uses them and **never cache an id across a call**; a broker holding
  stale ids goes quietly deaf and the cure is `m59-service.mjs restart`.
- **`reset` IS THE VERB THAT MATTERS**, because it runs between every round rather than once
  per scenario. It is deliberately the cheap one — ceilings, heal, place, all pure
  maintenance-socket batches, no broker, no walking, no logins.
- **A SPEC STATES AN END STATE, NOT AN ERRAND** — the same shape as the guild wants, and for
  the same reason. `reagents: 50` means "carries 50", so `give` reads the pack and creates
  only the shortfall. The first live `up` re-run doubled every stack to 100 before this was
  fixed, which is what a delivery does and not what a spec means. It tops up and never takes
  away: trimming would mean deleting objects out of a character to satisfy a number.
- **SAY A BOT'S NAME IN AN ARENA AND IT SAYS `challenge`.** `arenaCall` in `m59-chatter.mjs`,
  guarded on a loopback server AND an arena room AND the whole utterance being the name —
  not a substring, or a bot called Echo answers "echo location" and the keeper's own status
  line (which opens with the character's name) calls every bot in the room into the ring for
  ever. The keeper's `social()` stands down when it matches rather than answering first,
  which it used to: asked to challenge, Alpha replied "Alpha: not hunting anything, 88/50
  health."

## Asked for a "minimal summary"?

```bash
node tools/m59-minimal.mjs            # min/max/avg max health and kills per minute
node tools/m59-minimal.mjs --minutes 60
node tools/m59-minimal.mjs --json
```

Six numbers and nothing else, so the same request gives the same shape every time and
two readings can be compared. Max health because it IS the level here; kills per minute
because it is the rate that vigor, supply, safe spots and room choice all exist to
protect.

**Kills come from the ledger, never from a keeper's own tally.** `Autopilot.tally.kills`
is emptied in the constructor and keepers restart constantly, so that field means "since
the last restart" and cannot answer "is this character earning now". Do not answer this
question by averaging `fleet` rows.

## Who is not fighting, and what is stopping them

```bash
node tools/m59-overhead.mjs           # worst first: travel + trade against fighting
```

Overhead is travel plus trade. A character at 90% overhead and 0% fighting is not idle
and not stalled — it is busy doing something that is not the job, and the fleet board
cannot show that because every row looks healthy.

**Read the castings column, never the reagent pair.** Castings are
`min(elderberry, herbs) / 2`, so 3/94 is ONE casting and reads as well stocked to
anything that sums or averages. Measured on this fleet: every character at or below 3
castings ran 76-100% overhead with 0-8% fighting, and every character above 18 castings
ran under 55% overhead. Characters without reagents spend all their time getting reagents.

**And read the band.** `walking_money` is both the float kept after banking and the floor
`restockReagents` refuses to spend below, so what a character can actually spend is
`bank_above - walking_money`. At the shipped 500/400 that band is 100 shillings: purses
sat at 0-586 against bank balances of 10,000-36,000, restocks arrived 150 shillings at a
time against a 3,360sh full fill, and trading reached 54% of all active time against 17%
fighting. Raising `walking_money` makes it worse, not better — it is a floor.


## Your other machines: the operator gateway (Tailscale)

```bash
node tools/m59-operator-gateway.mjs status   # what it listens on, who it admits, is it up
node tools/m59-operator-gateway.mjs start    # detached; stop with `stop`
```

Every admin surface decides "is this the operator" by asking whether the socket is loopback, and
each is right to: 8901 is unauthenticated full control, the 8902 buttons stop the fleet, and field
command (3000) writes orders. The gateway does not widen any of them. It listens on THIS machine's
tailnet address only, on those same ports, admits only the addresses listed in
`substrate/operator-access.json` (gitignored; shape in `substrate/operator-access.example.json`,
argument in `tools/runtime/operator-access.mjs`), and forwards to loopback, so the surfaces see a
loopback caller. That is the trust model `m59-lend.mjs` already uses, with WireGuard as the identity
instead of a token.

- **Forgery protection survives.** A request with an `Origin` is forwarded only if that Origin is the
  gateway address the browser used; a page on another site gets 403 before the surface sees it.
- **Links follow the browser.** Redirects and absolute loopback links in HTML are rewritten to the
  host the Deck addressed.
- **No broker restart.** It binds beside the dashboard's own `0.0.0.0:8902`, and measured on Vecna a
  connection to the tailnet address goes to the more specific listener.
- **The TUI on another machine:** `M59_BROKER_HOST=vecna node tools/m59-tui.mjs`. Keeper columns read
  keeper ports directly and stay empty there; keepers are never exposed.
- **L from another machine holds the character by LEASE, not by pid.** The pilot claim that stops the
  rejoin sweep fighting your client is bound locally to the client's pid, which means nothing on the
  broker's machine. With `M59_BROKER_HOST` set, L spawns `tools/m59-remote-pilot.mjs hold` (detached,
  output in `substrate/m59-launch.log`): it claims `pilot` with `lease_ms` BEFORE the client logs in,
  renews every third of the lease while the client named by `/U:` runs here, and releases when it
  exits. If the holder dies, the lease lapses (60s) and the keeper takes the character back. It needs
  this machine's own copy of the roster for the password, as local L always did. **A broker older than
  the lease** answers "pid is required"; the holder then ANCHORS the claim on the broker's own pid and
  releases it itself, which has no self-expiry: kill the holder and `pilot release` the character by
  hand.
- **A released lease STAYS released.** `pilot release <agent>` by hand, a lapse, or a newer claim
  ends the lease, and the broker remembers that it ended (`createLeaseGraveyard`, six hours, in
  memory). A heartbeat for it is answered `released: true, reclaim: false` and the holder stops --
  it neither renews nor claims again. Only a broker that has NO memory of the lease (it restarted)
  answers `reclaim: true`, and the holder re-claims only when `/health` shows a DIFFERENT broker pid
  from the one that granted it. To hold the character again after a release, press L again.
  Raphael (hk3), 2026-10-02: released by hand, re-claimed by the Deck's next heartbeat within
  seconds, because "released" and "broker restarted" used to be the same answer.
- **Never widened:** `m59-dm.mjs`'s maintenance-port check, which is about the GAME server.

## LENDING CHARACTERS OVER THE INTERNET WITHOUT LENDING THE PASSWORD

The fleet cannot be handed over the way a session is handed over, and the server source
says why. `SynchedAcceptLogin` (`blakserv/synched.c:321`) is the whole of authentication —
`a = AccountLoginByName(name)` then `a->password != password` — re-checked on every TCP
connect. **There is no resume verb in the AP table**, so there is no session to pass. The
wire carries `MD5(password)` rather than the plaintext (`m59-client.mjs`, `mdpass`), but
that digest IS the credential: it is compared directly against what is stored, so shipping
digests instead of passwords moves the same authority under a different name.

Nor can the live connection travel. Every session holds anti-spoof state — `seeds[]`,
`secure_token`, `sliding_token` — advancing on **every packet** in lockstep with the server
(`commcli.c:160-177`); one step out of line sets `seeds_hacked` and the server drops you
silently. And the IP is not the obstacle people expect: it appears only in a ban list and
in `MaxPerIPAddress` (default `0`, unlimited), never binding a session to an address.

**So what moves is AUTHORITY.** The broker stays here holding the roster and the sockets;
somebody else drives part of it through a door that can be shut.

```bash
node tools/m59-handoff.mjs mint --to "a guildmate" --agents t1,t2 --for 4h   # owner
node tools/m59-lend.mjs --port 8931                                          # owner, behind a tunnel
node tools/m59-mcp-attach.mjs --host <tunnel> --port 8931 --token m59g_...   # borrower
```

The borrowed characters then appear in the borrower's own tooling as ordinary MCP tools.
`node tools/m59-handoff.mjs list` shows every grant and what it has been used for;
`revoke <id>` ends it on the next request.

- **A grant is FULL CONTROL by default**, including what cannot be undone. That is
  deliberate: half-lending a character produces a bot that stalls on the verb you withheld,
  and you find out from a silence rather than an error. `--safe` opts into withholding the
  irreversible ones (`leave`, `forget`, `reroll`, `pilot`, `describe`, and the destructive
  guild verbs). **`leave` and `forget` are the worst of them** — they drop the roster entry,
  and the roster is the only record of the account password.
- **What a grant still is not, even at full control**, is the reason it beats telling
  somebody the password: it is revocable in one command, it expires on its own, it is
  scoped to named characters rather than the account, every use is attributed — and the
  holder never learns the credential, so revoking actually ends it.
- **The token is never stored**, only a salted SHA-256, so a leaked grant file names who was
  trusted and grants nothing.
- **`fleet` comes back filtered** to the characters the grant covers. A borrower of two
  characters gets a board of two; otherwise every lend leaks the whole roster's positions,
  health and money.
- **`m59-lend.mjs` is a separate process from the broker and must stay one.** The broker's
  own port has no authentication — its controls render only for loopback and the POST is
  refused at the socket for anything else — which is right for something holding twenty-one
  irreplaceable accounts, and exactly what you do not bolt an internet-facing auth layer
  onto. The lend door owns no sessions, no roster and no lock, and can do nothing a local
  operator could not.
- **There is no TLS here.** Put it behind a VPN or an SSH tunnel; never expose either port
  directly. `substrate/grants/` is gitignored, like the roster.


## PLAYING A CHARACTER FROM ANOTHER MACHINE — A REAL CLIENT, STILL NO PASSWORD

The lend door lends the MCP. `tools/m59-gate.mjs` lends the **body**: a Steam Deck or a
second desktop runs the TUI as though it were at home, and **L** opens a real client on
that machine, logged in as the character, while the password stays here.

```bash
# remote, once — prints one public key line; the private half never leaves ~/.m59
node tools/m59-gate.mjs keygen
# home — the line goes into m59-private/gate/authorized_peers.json; commit it there
node tools/m59-gate.mjs authorize deck ed25519:... --role operator --agents t1,t4
# home — a second proxy that every login goes through; `serve` prints the line when it is missing
# home — the gate on loopback, and a relay that publishes only it on the tailnet
M59_PRIVATE=<m59-private> node tools/m59-gate.mjs serve --fleet prod
m59-tsrelay -forward 8950
# remote
node tools/m59-gate.mjs connect m59-fleet:8950 --tui
```

**Lending to a friend, the rules, the second proxy and what happens when something breaks:
[`m59-friend-play.md`](m59-friend-play.md).**

**How the password stays home.** The remote client logs in as the roster key (`t4`) with the
placeholder `m59-gate`. The gate frames the stream, and the one packet it changes is the
first `AP_LOGIN`: the username and the MD5 digest at its tail are replaced with the roster's.
Login is not checksummed against the security seeds, so that is safe; nothing after it is
touched, because everything after it is. A character the peer was not granted is refused
**before one byte reaches the server**.

**Why keys and not the handoff tokens.** A public key can be committed beside the rosters it
guards and is useless to whoever reads it; a token cannot be written down at all. The host key
lives there too, and a peer pins it on first connect (`~/.m59/known_gates.json`), so a relay
answering with a different key is refused. Revoking is `m59-gate.mjs revoke <name>` and takes
effect within 5 seconds, on running sessions too, with nothing restarted.

**The claim, and why the gate makes it.** A client login bumps the broker, and the 45s rejoin
sweep logs the keeper back in and bumps the client — unless the character is `pilot`-claimed,
and a claim is bound to a pid **the broker can poll on this machine**. The Deck's pid is not
one. So for each login the gate starts a placeholder process here, claims with its pid, and
kills it when the session closes; the broker's own poll gives the character back. In gate mode
the TUI skips its own claim and rearm, which would name a pid on the wrong machine.

**Why a relay and not the Tailscale client.** `tailscaled` on Windows insists on a control pipe
owned by Administrators — as an ordinary user it exits with *"This security ID may not be
assigned as the owner of this object"* even in userspace-networking mode — and the MSI wants
elevation. `tools/tsrelay` is `tsnet`: the same tailnet as a library, one process, no admin, no
adapter, no service. Build it once with a portable Go (`go build` in `tools/tsrelay`). **Forward
the gate, never the broker**: every device on the tailnet reaches whatever the relay publishes,
and 8901 checks nothing. One Tailscale account covers every device you own; a friend on their
own account needs the node shared to them from the admin console.

**Not covered.** The gate encrypts the leg between the two machines, not the game session
beyond it (there is no such thing). S (swarm) through the gate goes straight to the game server,
so the home proxy's view of that character is lost. `m59-gate-test.mjs` (29) pins the rest.

## A broker started from another checkout can only be stopped from there

`m59-service.mjs stop` refuses a broker whose `/health` reports a different repository root:

    port 8971 is held by a broker from C:\code\m59-lab\muster\

**`--force` does not override this, and should not.** `m59-runlock.mjs` writes its lock into
its OWN checkout's `substrate/`, so two checkouts cannot see each other's claim — the guard is
the only thing standing between "I am stopping my broker" and "I am stopping twenty-three
characters somebody else is driving". That is the failure that once took down a live 46-session
broker while every step reported success.

**The way through is not a flag. It is a `cd`.** Run the same command from the checkout that
owns it, and it stops first time:

```bash
cd /c/code/m59-lab/muster && node tools/m59-service.mjs stop --fleet shadow --http 8971 --dashboard 8972
```

Measured 2026-09-18: a shadow bring-up died at `m59-shadow-run.mjs`'s `play` stage for exactly
this. That stage passes `--force` and treats the failure as fatal, so **a shadow rehearsal is
dead in the water whenever another checkout owns the broker** — which, on a machine with
thirty-odd worktrees, is most of the time. The refusal now prints the command that works; until
every checkout has that version, the recipe above is the one to reach for.

**And this is why the checkout a broker is started FROM is a deployment decision.** Every keeper
is a child of the broker and runs the broker's checkout's code, so a rehearsal meant to test a
change has to be driven by a broker started from the checkout that HAS it. Starting one from a
stale tree gives a green run against the old code and nothing says so.

## PVP recording mode — the terminal's `V` key

`V` on a character makes it a camera for PvP fights in its room. Castle Victoria counts as rooms 38
and 39 together, and `M59_PVP_ROOMS` overrides the room. It starts three things:
- **The client:** the patched client is launched as `L` launches it, through the proxy and
  pilot-claimed. It also gets `M59_ANNOTATE_PORT`, which opens its loopback `turn=<0..4095>` command
  (`clientd3d/m59dbg.c`).
- **The camera:** `tools/m59-cameraman.mjs` reads the enemy's position from a fleet keeper in the
  same room and turns the client to face them. It sends nothing but turns.
- **The recorder:** `tools/m59-pvp-capture.mjs` records the window into a ring of segments with
  ffmpeg/NVENC. It keeps the two minutes either side of every PvP event in those rooms, under
  `Videos\NVIDIA\Meridian 59\`.

`V` again stops the camera and the recorder and leaves the client open. Their pids, logs and ring
are in `substrate/pvp-capture/<agent>/`.

Three things that were tried first and do not work:
- **The NVIDIA app's recorder ignores synthesized hotkeys.** It is hooked into the client, but
  Alt+F9 sent as virtual keys or as scan codes saves nothing, and it has no command line.
- **The proxy's `/turn` killed the client.** It forges `BP_TURN` towards the client, and the
  client died on the first forged packet, twice, on 2026-10-06.
- **A client launched outside the terminal is not pilot-claimed automatically.** Its `/H:` is the
  proxy, and the broker's host check refuses it. So the broker logs the keeper back in over it.
  Claim it with the broker's `pilot claim` and the client's pid.
