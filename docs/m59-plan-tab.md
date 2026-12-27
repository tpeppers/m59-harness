# The MANAGE tab (once PLAN): the fleet as a spellbook, and who holds the controls

## Debug client ride-along

The toolbar's robot button and MANAGE's **Release to Keeper** / **Reclaim from
Keeper** rows use the same transfer. Release registers a normal broker keeper
on the client's existing proxy connection. The character stays an automated
fleet member: DUM orders, keeper HTTP controls and FleetScripts address it
normally. Reclaim restores the native client's pilot claim before stopping
that keeper. The button disables while a transfer is pending or the desk
cannot be reached.

MANAGE → **Keeper debug log** enables a local text-window copy of this
character's keeper output. It defaults off per client and starts at the end
of the log. It never sends log lines as game speech. The normal
`substrate/keeper-<agent>.log` continues. Each viewer has its own cursor;
reads and displayed output are bounded, including across log rotation.
Updated clients advertise log support; older clients keep their protocol.

FleetScript forms and `fs <script> key=value` accept running automated
fleetmates, including the released watched character after the broker
confirms its attachment. Normal run locks and keeper leases still apply.
A live DUM errand remains busy and is refused by name; standing DUM claims
can be borrowed and resumed afterward. A DUM heartbeat cannot retake
faculties during another holder's busy operation.

The desk renews the input gate while the registered keeper is available.
Gate expiry or loss restores native pilot protection. Closing the client
lets the broker resume an ordinary connection after the shared proxy
session closes. An unconfirmed release is reported as such.

### Live reads while you play: the watcher (2026-11-16)

Your login bumps the character's keeper, because Meridian allows one connection per
character. Before this change, every broker read made after that point (`inventory`,
`status`, `equipment`, the fleet board, a Claude session asking where you are) came from
the keeper's last snapshot, frozen at your login.

Now, while you hold the controls, the desk asks the broker for **`pilot action=watch`**.
The broker stops the bumped keeper and starts the character's normal keeper **attached to
your proxy connection as a watcher**. The watcher works as follows:

- It hears every server frame of your session, so its `/state`, and every broker read built
  on it, is current.
- It never starts its autopilot. Combat, war response and the war sentinel are off, and
  `/pass` and `/resume` are refused.
- At the proxy, it may send only `WATCH_PASS` (`m59-proxy-attach.mjs`). These are resend
  requests for player, room, inventory and stats, one per 500 ms at most, held until the
  stream is calibrated. Everything else it sends is dropped, even if the gate names its
  agent.
- It keeps your pilot claim. The character stays human-held for every rule that protects a
  piloted character, and your own kills are still counted by the proxy (`m59-human-kills.mjs`
  only stops counting for a *driving* keeper).
- **Release to Keeper** displaces the watcher with a driver. **Reclaim** stops the driver,
  and the desk attaches a new watcher on its next tick.
- `restart-keepers` stops a watcher instead of refusing it, and the desk re-attaches one on
  the new code.
- When the client closes, the watcher is stopped and the ordinary keeper logs back in, as
  after a reclaim.

MANAGE shows **Broker reads: live** or **Broker reads: snapshot**. A read of a piloted
character carries `piloted: {live, ...}`, and the fleet row's `piloted.live` says the same.
Without a watcher (a stock client, or no proxy), the read says `live: false` and gives the
time the snapshot was taken.

Switches:

| switch | effect |
|---|---|
| `M59_PLAN_WATCH=0` | the desk never asks for a watcher |
| `M59_PILOT_WATCH=0` | the broker refuses `watch` |
| `--no-watch-inject` (or `M59_PROXY_WATCH_INJECT=0`) on the proxy | the watcher only listens, with no resend requests |

Regression: `m59-pilot-watch-test.mjs`.

This replaces the standalone spectate process described in the historical
sections below. Reclaim old spectate sessions and relaunch their clients
when updating. Install both patched `meridian.exe` and
`resource/merintr.dll` together for the new toolbar API.

L checks the proxy's running capability and server identity. If the old proxy
still carries clients, a compatible proxy starts beside it on free ports
(usually listen `5963`, gate `8933`, attach `8934`). Existing sessions stay
connected. Explicit port and context-directory settings are honored. A new
client follows its roster-matched desk's actual context directory.

Offline regressions: `m59-plan-control-test.mjs`,
`m59-plan-fleetscripts-test.mjs`, `m59-ridealong-test.mjs`,
`m59-faculty-busy-test.mjs`, plus the existing MANAGE, FleetScript,
proxy-gate and spectate suites. The native client has a matching
`module/merintr/planpane_test.cpp` Win32 UI regression test.

**Renamed 2026-10-21** (client `70a2b8dc`). Only what a person reads changed: the button says
MANAGE, the chat command is `manage` (`plan` still works). The files, ids, desk and this doc's name
keep PLAN, so a desk and a client of either age still find each other. The whole client is described
in [`m59-debugclient.md`](m59-debugclient.md); managing FleetScripts from the tab is
[below](#managing-fleetscripts).

The dev client (`shortcuts/dev.bat`, built from `C:\code\Meridian59` with the
`module/merintr/planpane.c` patch) has a **MANAGE** tab next to Inventory / Spells /
Skills / Stats / DUM. It is a list that works like Spells. Each row is something the
fleet can be asked to do: double-click it (or press Enter) to run it, and right-click it
to read what it does. A row that needs arguments opens them first, with the choices
supplied by the fleet itself. The rows also run from the chat box:

```
manage                                list every row (plan: the old name)
manage courier item=orc%20tooth count=40   run a row by unique prefix; %20 is a space
manage control                        opens the row's form if no arguments were typed
fs zheng-he-lap agents=hk2            a FleetScript REPL line, exactly as if typed there
```

## Running it

**The broker runs the desk.** `m59-service.mjs start` (any broker, from 2026-10-17) starts the
plan desk as a child on the broker's own substrate, restarts it if it dies, stops it when
the broker stops, and hands it to the successor across a live `restart`. `m59-service status`
shows it on the `plan desk` line; its log is `substrate/plan-desk-<fleet>.log`. It writes
into `M59_CLIENT_CONTEXT_DIR` if the broker was started with that set, otherwise into the
broker's checkout's `substrate/client-context` -- which is where `dev.bat` points when the
fleet terminal runs from the same checkout. `M59_NO_PLAN_DESK=1` (or `--no-plan-desk`) starts
a broker without one.

**One desk per client folder.** The heartbeat is `<client folder>/plan/desk.json` (and still
`<substrate>/plan-desk.json`). A desk already serving the folder, whoever started it, is
left alone: a broker waits for it to go, and a second desk refuses to start. A desk that
restarts picks up the last ack it wrote for each client, so it does not run a request again.

**A client with no desk is told where one is.** Each client reads its own checkout's client
folder, so a client launched from the trunk while the broker's desk runs in prod-deploy used to
say only "the plan desk is not answering". Now every desk also watches the client folders of
the repository's other checkouts (`git worktree list`, the ones with a `plan/` folder, re-listed
every five minutes). It answers any client there that no desk serves. The PLAN tab's status line and
a greyed-out **Desk** row say which checkout the desk runs from, which fleet it serves, and the
`m59-tui.mjs` command that launches the right client. Nothing runs for that client: a request
typed there is refused with the same note, so it is never left waiting for a desk that might
pick it up later. A folder whose own desk beat within the last minute is skipped, so the short
gap in a broker handover isn't answered as "no desk".

**An idle desk costs almost nothing.** While a client is open, the desk works once a second,
because the client rewrites its request every second and calls a reply older than six seconds
"not answering" (`planpane.c` `Fresh`); going slower would need a client change. With no client
open, it reads nothing: it checks file timestamps only, waits on a watch of each `plan/` folder,
and wakes every ten seconds to write its heartbeat. Measured: 0.078% of a core idle (it was
0.94%, re-reading 57 closed clients' files and the 157 KB roster every second), and a client
opening mid-idle answered in 31 ms.

**The fleet terminal's L** starts the gate-capable proxy (5962, gate control 8931), and the
plan desk only if none is serving the client folder, and `dev.bat` goes through that proxy.
If a desk for the same fleet is running in another checkout, L starts none: it says in the
status line where that desk is, and the PLAN tab says the same.
`M59_TUI_NO_PLAN=1` launches the old way.

While prod-deploy predates this work (no deploy cut), run the terminal from the **trunk**
against the prod fleet, with the roster and the desk pointed at prod-deploy:

```powershell
cd C:\code\mindmap\maps\m59-harness
$env:M59_STATE_FILE     = 'C:\code\m59-lab\prod-deploy\substrate\fleets\prod.json'
$env:M59_PLAN_SUBSTRATE = 'C:\code\m59-lab\prod-deploy\substrate'
node tools/m59-tui.mjs --fleet prod
```

The live courier lap (prod-deploy's local `zheng-he-lap.mjs`) imports
`m59-human-handoff.mjs` from the trunk by absolute path until a deploy carries it.

**By hand**, the pieces are:

The client half needs only `M59_CLIENT_CONTEXT_DIR`, which `dev.bat` already sets. The
other half is the **plan desk**:

```
node tools/m59-plan-desk.mjs --fleet prod --substrate C:\code\m59-lab\prod-deploy\substrate
```

`--substrate` must be the substrate of the deployment that **runs** the fleet's loops,
because that is where the courier's request files and the loops' pid files live. With no
desk running, the tab says so and nothing can be queued.

For the lock you also need a proxy that serves the gate. Either start one yourself, or
set `M59_PROXY_GATE_CONTROL=8931` before the fleet terminal starts its swarm proxy:

```
node tools/m59-proxy.mjs --observe --gate-control 8931 --listen 5961 --server <prod-server>:5959
```

`dev.bat` finds the proxy by itself (`m59-devclient.mjs --endpoint`).

## Where the rows come from

Nothing in the tab is hard-coded in the client. The desk loads **providers** from
`tools/plans/*.mjs` and `<substrate>/plans/*.mjs`. Each provider exports `provider =
{ id, entries(ctx), run(entryId, args, ctx) }`:

| provider | rows | how it knows |
|---|---|---|
| `control` | Relinquish control to Keeper / Take control back | the proxy gate, found through the proxy's advert in `<evidence>/proxies/` |
| `courier` | Request a delivery · Carry my goods to sell · Next lap only… · cancel rows | **read out of the lap's own source**: its `SHOPPING` and `POOL` tables, plus `m59-merchants.json` for everything stocked in the towns those lines name |
| `fleetscripts` | one row per FleetScript, plus Run/Dry-run a line | **reflection over `script.params`**, the same schema the REPL's `describe` prints. A script may also export `plans` for intents that are not "run me" |

"Running" (the green dot) means a live per-agent run lock (`m59-runlock.mjs`) or a live
repeat loop (`substrate/fleetscripts/lib/repeat.mjs`) that names the script. Nobody
maintains these as a registry. They are what the runners already leave behind.

To add rows, drop a provider into `<substrate>/plans/`, or export `plans` from a
FleetScript. The desk re-imports a provider whenever its mtime changes.

## The courier rows, concretely

| row | writes | what the lap does with it |
|---|---|---|
| Request a delivery | `courier-requests.json` `{agent: {item: target}}` | buys the total of all requests and tops each requester up first (existing behaviour) |
| …an item the lap has no line for | `courier-wishlist.json` | **nothing** — kept separate so the gap is visible rather than silently ignored |
| Carry my goods to sell | `courier-holds.json` `{agent: {items, character}}` | lowers every fill threshold by `reservedPercent()` and, at home (38), waits for **you** to offer the goods |
| Next lap: bring back only… | `zheng-he-next-lap.json` | existing one-shot order, retired by the lap |

A character you are piloting has **no keeper session**, so the lap's usual `supply`
(which drives both ends of a trade) cannot reach it. The lap used to skip piloted
characters in eight places. It now owns one half of the trade
(`tools/m59-human-handoff.mjs`):

- **pickup:** you offer in your client → it counters with nothing (that is how a gift is accepted) → you accept;
- **delivery:** it offers → you counter with nothing → it accepts.

Both halves time out and cancel, so you can't leave a trade open that wedges its next
`supply`.

### Automated Courier: Full Auto or Manual

Double-click **Automated Courier** to open its settings window. Rows flagged as settings
open in their own window, like the Guild page; every row with arguments does too. It has:

- **Handling:** a dropdown.
  - *Full Auto:* the proxy carrying your client does your half of the trade
    (`tools/m59-proxy-trade.mjs`). No trade window opens. Items simply leave and arrive in
    your inventory.
  - *Manual:* you work the trade window yourself, as above.
- **With instruction text:** a checkbox. The courier sends you a private **tell**, never
  room speech, starting `[COURIER SERVICE]`. In Manual it says what to do ("type 'offer'
  and offer back 40 diamond…"). In Full Auto it says what is happening.

How Full Auto works:

- The client reports the players in your room by name (`W` rows), because only the
  client can resolve those names. The desk publishes them to
  `<substrate>/human-presence.json`.
- When the courier stands in your room, the desk tells the proxy
  `POST /trade/accept-from` (the courier's object id, 15 s lease). An offer from the
  courier is then answered with an empty counteroffer.
- When the lap reaches its pickup step it writes `courier-ready.json`. The desk then
  tells the proxy `POST /trade/give` with the held items' ids from your own pack. The
  proxy offers them and accepts once the courier counters.
- The proxy swallows every server→client packet of an automated trade.
- It never acts while you have a trade window of your own open (two minutes after your
  last trade packet).
- It needs a gate-capable proxy, the same precondition as the lock: the proxy must
  own the stream to inject. Only the harness-local copy of `zheng-he-lap.mjs` has this so far. **The
prod-deploy copy has not been changed.**

## Managing FleetScripts

Every FleetScript is a row, and since protocol 2 (2026-10-21) **every argument is a picker**: the form
offers the finite list the fleet already holds instead of a text box. `tools/m59-plan-kinds.mjs` decides
what each param becomes:

| the param | becomes | from |
|---|---|---|
| `type: 'agents'` | multi-select of the fleet, bank total on each label; the character you pilot is left out (and refused by name if typed) | the roster, `substrate/banks/*.json` |
| `type: 'boolean'` | checkbox | |
| `type: 'number'` | number box; a slider when it has `min`/`max`, or `bounds: 'balance', bank: '<param>'` (tops out at the most anyone has banked at the chosen bank; 0-0 with no bank) | the bank books |
| `type: 'room'` | every room, number and name; free text accepted | `compendium/data/zones.json` |
| `type: 'merchant'` | every merchant, with his room (or "wanders: ...") | `m59-merchants.json` |
| `type: 'item', of: '<param>'` | **what the merchant picked in <param> sells**: goods by display name, plus `learn:<ability>` for each spell or skill he teaches, with price | catalogue + `koddb.json` names |
| `type: 'bank'` | the three counters (Jasper 376, Tos 54, Ko'catan 2005), "none" when optional | the broker's bank tool |
| `type: 'wanderer'` | Maleval, Parrin, Miriana, Tendrath, Izzio, with their rooms | `m59-worldbook.mjs` |
| `type: 'script', paramsIn: '<param>'` | another FleetScript: pick it, press **Configure...**, fill its own form stacked on top; its params land in `<param>` as JSON | the loaded scripts |
| `options: [...]` | a fixed choice | the script |
| untyped, guessed | `home`, `room`, `bankRoom`, `...Room` → rooms; `seller`/`teacher`/`vaultman`/`smith`/`apothecary` → merchants; `npc` → wanderers. Always as an editable combo, so a wrong guess never blocks a value | |

So an old script gets most of this with no edit, and a script that declares its types gets all of it.
A value left at the script's default is not sent, so the script receives its default typed (60000, not
"60000"). A value with a space goes to the REPL as `%20`, which `m59-fleet-repl.mjs` decodes.

**Two public scripts make most one-off errands a form, not a new script:**

- `buy` -- agents, seller (any merchant), item (from **his** shelf, or `learn:` an ability), amount,
  optional withdrawal (bank picker, slider capped by what is banked), optional room to walk on to. A
  wandering seller is found first; `search` picks how: `sweep` (one body walks his rooms, last sighting
  first), `camp` (stand in one of his rooms and wait; cheap in walking, slow), `fleet` (the agents fan out
  one per room and the rest walk to whoever sees him), `auto` (fleet with two or more agents). Nobody buys
  from a rumour: the buyer looks and sees him first. It replaces local one-item pads like `buy-purple`.
- `chain` -- up to four FleetScripts back to back as one errand, each configured in its own nested form.
  Every stage compiles before anyone moves; a failed step stops the chain there. `island-trip`'s task
  uses the same composition (`composeTask` in `m59-fleetlib.mjs`).

A **protocol-1 client** (built before `70a2b8dc`) is still answered in protocol 1: six arguments, the new
types as text boxes, typed values still checked against the real type by the desk. The other way round, a new client facing a desk from before 2026-10-21 (prod until the next deploy) gets no answer to protocol 2 and drops to protocol 1 within about three seconds, so the tab works there, without the pickers.

From protocol 4 (2026-12-27) a form can also be tried first: the same row with `_dry=true` runs the script dry with
the form's own values. Each run is its own process (`m59-script-runs.mjs`) with a log the client can show, and `fs.stop`
ends it: the script puts down what it holds, then exits. A run touches only the bots the person may lead.

## The lock

"Relinquish control to Keeper" takes the proxy's **control gate** (`tools/m59-proxy-gate.mjs`)
for your character:

- The proxy stops forwarding your movement, turning, combat, item, trade and user-command
  packets. Chat, look, inventory, data requests and **logoff** still pass, so you can
  always leave. Leaving is releasing.
- Dropping a client packet desynchronises the anti-spoof stream by one step. The gate
  is therefore refused until the proxy has calibrated against the live stream, and from
  the first drop onward the proxy re-frames every client packet itself, exactly as it
  does after an injection. `tools/m59-proxy-gate-test.mjs` checks this against a fake
  server that runs blakserv's security arithmetic and hangs up on the first wrong value.
- The gate is a **lease** (2 min, renewed every 30 s by the desk). A desk that dies hands
  the controls back by itself.
- The client refuses the same actions locally and paints the tab button red with
  **KEEPER** on it. That is only so the screen does not pretend to move: a stock client
  through the same proxy is locked out just the same.

### Spectate: the keeper plays, you watch

"Relinquish control to Keeper" does two things:

1. It takes the gate (above).
2. It starts a **spectate keeper** (`tools/m59-spectate-keeper.mjs`) for your character.

The spectate keeper is the same keeper the broker runs: the same `Session` and `Autopilot`,
with the roster's standing orders. Its client does not log in, because your client holds
the one connection the server allows. Instead it **attaches** to your connection through
the proxy's attach port (`tools/m59-proxy-attach.mjs`, `--attach 8932`):

- It receives a copy of everything the server sends you. It rebuilds its picture by
  asking the server to resend player, room, inventory and stats. The gate lets those
  requests through, and your client just redraws.
- Its packets are injected **only while it holds the gate**. Taking control back silences
  it on its very next packet; nothing depends on the keeper noticing.
- **Your screen follows it.** The server never tells you about your own moves, so the
  proxy mirrors each keeper step and turn to your client. Steps are mirrored only inside
  the current room's grid, with the room size taken from `substrate/m59-map.json`. A
  forged out-of-room square crashes the client, so it is never sent: crossing into the
  next room arrives with the server's own room burst instead.
- **Take control back** releases the gate first, then stops the spectate keeper.
- **If the keeper dies while holding the gate**, the desk gives the controls back within
  about 20 seconds and tells you.
- **It is the keeper process itself.** `m59-spectate-keeper.mjs` is a launcher: it scrubs the
  roster, sets the attachment (`M59_KEEPER_ATTACH`) and runs `m59-keeper-process.mjs` in the same
  process in SPECTATE mode (`M59_KEEPER_SPECTATE`), with its full HTTP API on an ephemeral
  loopback port. Spectate mode skips the broker's ownership permit (it never logs in, and it
  refuses to start without the attachment), writes no carry, and stops 15 s after the
  attachment is gone.
- **The broker routes to it.** The heartbeat names the pid, the `http_port` and the roster it
  serves. While the heartbeat is fresh and that port's `/live` names this agent, character and
  pid, the broker's `KeeperProxy` reads `/state` there (`fleet`, `status`, `inventory`,
  `equipment`, `abilities`) and sends orders there (`/action`: travel, cast, act, supply,
  combat; and `/policy`, which also goes to the normal keeper so its rejoin re-applies the
  current orders). A port that answers for another agent or pid gets nothing, and neither does
  the offline normal keeper. When the spectate keeper exits, everything falls back to the
  normal keeper. The decision is `tools/m59-spectate-route.mjs` (pure, pinned by
  `m59-spectate-route-test.mjs`); `scanKeepers` in `tools/m59-keeper.mjs` makes the same one, so
  the coordinators that scan keepers see the driver too.
- The broker still marks the character piloted, but while a spectate keeper drives, the flag
  no longer black-holes commands (`humanHeld`): combat orders and the other piloted gates go
  through. With no spectate keeper running, a piloted character is hands-off as before. The
  `fleet` row's `driver` field says which keeper is driving, and `human_held` says whether to keep
  hands off (false for a relinquished character). A tool that steps over held characters asks
  `rowHumanHeld(row)` (`tools/m59-spectate-route.mjs`), never `row.piloted`; `pilot status`
  carries the same `human_held` per claim.
- **Leases and FleetScripts reach it.** `commander_lease` grants a relinquished character (the claim
  goes to the spectate keeper; survival, recovery, mortality and identity stay with it, as on any
  keeper) and ends the lease on the next heartbeat after you take control back. A FleetScript's
  hold leases the spectate keeper too (its band scan overlays it) and re-points the lease if you
  relinquish or take back mid-run. The MANAGE tab offers your own character to a FleetScript once
  you have relinquished it.
- **Chat reaches it.** The control-chat poller (desk services, `control` verbs from the operator at
  another character) listens to a relinquished character like any keeper-driven one.
- **A character played at broker start or at a live handover** has no proxy until it is relinquished;
  the broker makes one then (`routedSession`), so it appears on `fleet` and can be leased.
- **Taking control back** silences the keeper at the proxy on its next packet, then stops it. Nothing
  reconnects: the person's client keeps the one connection throughout, and the normal keeper stays
  offline (the rejoin sweep skips a piloted character) until the client exits.
- **One driver per character.** While any believable spectate heartbeat holds the character,
  the broker never asks the normal keeper to log in: the rejoin sweep skips it, a staged start
  leaves it alone, and `restart-keepers` replaces its keeper dormant.
- It runs against a password-free copy of the roster (`substrate/spectate/<agent>-roster.json`),
  because `Session` can write to its roster and the real one is the only copy of the passwords.
- A spectate keeper started before this change serves no HTTP API. The broker still keeps the
  normal keeper from logging in under it, but refuses orders for that character until it is
  restarted: take control back, then relinquish again.

To check it is driving, look at the Control row's description: it shows how many keeper
packets were sent and how many moves were mirrored. `GET http://127.0.0.1:8931/gate` shows
the same under `attached`. The spectate keeper's heartbeat is
`substrate/spectate/<agent>.json`.

**The keeper is handed a de-scrambled stream.** A real client pings, and the server answers
each ping by XOR-scrambling the opcode byte of every later message with a sliding token
(`tools/m59-proxy-token.mjs`). The harness's own client never pings and reads token 0, so the
proxy decodes the stream before the keeper and its own parsers see it. It re-encodes for your
client whenever it has forged or swallowed a message, because either one shifts your client's
token walk by one. The first live relinquish ran without this: the keeper read garbage, the
session fell back to character select, and the client crashed in `char.dll`. The spectate
keeper's output is in `substrate/spectate/<agent>.log`.

**Logging off to survive really logs off.** The keeper's last resort in a losing fight is
to leave the world and come straight back. A keeper with its own connection drops its socket.
The spectate keeper's socket is only its attachment, so at first that "logoff" just
re-attached, and the character stayed in the fight. Now an attached rejoin sends `BP_REQ_QUIT`
first, and the proxy does the round trip on your connection (`ProxySession.logoffAway`):

1. The server takes the character out of the world and drops to its menu, still logged in.
2. The proxy holds it there until the keeper re-attaches (about a second).
3. It sends `AP_REQ_GAME` and `BP_USE_CHARACTER`. No password is needed.

Your client sees none of the menu: the proxy swallows everything in between, both ways. The
character just reappears as if it had changed room. Taking control back mid-logoff brings it
back at once. If nothing asks within 20 seconds it comes back by itself. If the server refuses
any step, the proxy hangs up, which logs the character off.

**The keeper's looks stay off your screen.** The keeper inspects items with `REQ_LOOK`. Each
answer used to open an "Object Description" window on your client. The proxy now notes who
asked for each look and swallows the answers to the keeper's. The keeper still receives them.

A plan proxy started before this change has no attach port. Restart it (close it, then
press L again) or the desk will say the keeper cannot drive.

## Known problems, to fix later (2026-10-16)

- **Two desks can answer one client.** The single-desk guard is a heartbeat per *substrate*
  (`<substrate>/plan-desk.json`), but every desk writes replies into the same client folder
  (`substrate/client-context/plan/`). A terminal started without `M59_PLAN_SUBSTRATE` started
  a trunk-substrate desk beside the prod-deploy one already running. Both then handled each
  request: the reply file was rewritten twice a second, and a Full Auto courier tick could run
  twice. The fix: make the guard (and `m59-tui.mjs ensurePlanDesk`) key on the client folder,
  not the substrate, and say which substrate the running desk serves. A desk pass costs about
  8 ms, so this is a correctness problem, not a load problem.
  **Fixed 2026-10-17:** the guard is the client folder, and the heartbeat names its substrate.
- **The terminal's desk uses the wrong substrate.** Without `M59_PLAN_SUBSTRATE`, L's desk reads
  the trunk's `substrate/`, while the prod fleet's loops (and the courier's request files) live
  in the prod-deploy checkout's. **Mostly moot from 2026-10-17:** the broker's desk is on the
  broker's substrate and is already up when L looks, so L starts none. It still applies to a
  broker from before that, or one started with `M59_NO_PLAN_DESK=1`.
- **A spectated logoff that is meant to stay off is cut to 20 s.** `AWAY_MAX_MS` in
  `m59-proxy.mjs` caps it, but a farm-buff "wait it out" asks for up to 60 s. Raising the cap
  needs a live check of how long the server lets a connection sit on the character menu.
- **The client's `table_lookup` crash** (`meridian.exe+0x44095`) is not investigated.

The machine-wide slowdown while the dev client ran was the client, not the desk: performance
mode (`gpuefficiency=false`) presented up to 120 uncapped frames a second, focused or not.
Fixed in the client fork (`d9d78a6e`): it now presents on vblank and draws at most 30 fps
when the window isn't focused or is minimized.

## Files

| file | side | what |
|---|---|---|
| `Meridian59/module/merintr/planpane.c` | client | the tab, its forms (pickers, nested scripts), the typed commands, the local veto |
| `Meridian59/module/merintr/planpane_test.cpp` | client | offline: protocol 1, 2 and 3, allies, rows, forms, ack, lock and its expiry |
| `tools/m59-plan-desk.mjs` | harness | the desk: file protocol, provider registry, at-most-once execution |
| `tools/plans/{control,courier,fleetscripts}.mjs` | harness | the providers |
| `tools/plans/allies.mjs`, `tools/m59-ally-desk.mjs` | harness | leading bots from the client: [`m59-ally-client.md`](m59-ally-client.md) |
| `tools/m59-plan-kinds.mjs` | harness | what each FleetScript param becomes as a picker |
| `tools/fleetscripts/buy.mjs`, `chain.mjs` | harness | the general buy errand and script chaining |
| `tools/m59-proxy-gate.mjs` | harness | the gate rules (allowlist, lease) |
| `tools/m59-proxy.mjs` | harness | `setGate`/`clearGate`, `--gate`, `--gate-control` |
| `tools/m59-human-handoff.mjs` | harness | the courier's half of a trade with a person |
| `tools/m59-proxy-attach.mjs`, `tools/m59-spectate-keeper.mjs` | harness | spectate: the keeper attached to your connection |
| `tools/m59-spectate-test.mjs` | harness | offline: attach, gate handover, mirrored moves, edge safety |
| `tools/m59-spectate-route.mjs`, `tools/m59-spectate-route-test.mjs` | harness | which keeper the broker talks to while a spectate keeper drives |
| `tools/m59-plan-desk-test.mjs`, `tools/m59-proxy-gate-test.mjs` | harness | offline tests |

The file protocol is documented at the top of `m59-plan-desk.mjs` and mirrored in
`planpane.c`. It is separate from the DUM pane's files on purpose, because the DUM
parser rejects any line it doesn't know.
