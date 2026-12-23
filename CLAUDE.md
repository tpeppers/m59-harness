# m59-harness — instructions for an agent working in this repository

This repository lets an agent play Meridian 59 as a real player character, and runs a fleet of them.

**This file is loaded on every turn of every session, so it holds only what every session needs.**
Everything else loads when it becomes relevant: each file in [`.claude/rules/`](.claude/rules/)
names the code it is about (`paths:`), and Claude Code loads it the moment you read or edit a
matching file. The table below is for the moments no file is open yet. `node tools/m59-claudemd.mjs
--check` holds this file to a budget in the pre-commit hook — **a lesson goes where it bites, not
here** (see the last section).

## Before you touch anything

**Which fleet.** A fleet is a named roster, and passing the wrong one operates on the wrong fleet
quietly. Resolution, most explicit first: `--fleet <name>`, `M59_FLEET`, `substrate/fleet-default`,
then `substrate/fleet-state.json`; `--fleet -` asks for that unnamed fleet on purpose.

```bash
node tools/m59-which.mjs            # which fleet, which roster, what the broker holds
node tools/m59-fleets.mjs           # every roster on this machine, and who is holding it
```

`m59-which` exits non-zero on a mismatch **and** on `INDETERMINATE` (a port that did not answer). If
it does, stop: that is the failure that once took down a live 46-session broker while every step
reported success. A broker is ours only when its `/health` state path IS our roster file, never
because its label matches. The argument: [`.claude/rules/fleet-identity.md`](.claude/rules/fleet-identity.md).

**Who else is here.** The fleet run lock lives in each checkout's own `substrate/`, so two
checkouts never see each other's lock and both drive the same characters. Before any fleet-down,
keeper restart or broker restart, `ListAgents` then `SendMessage`. Point a prod tool run from a clone
at the deploy's lock: `M59_RUNLOCK_DIR=/c/code/m59-lab/prod-deploy/substrate`. After a swap, check it
took: the broker's process start time against the mtime of what you swapped.

**Urgent player combat.** For an authorized urgent order, use
`node tools/m59-combat-order.mjs "Kill Player" --fleet prod --room "Room Name"` from the deployed
checkout immediately, or MCP `combat_order` with the expected absolute `fleet_state`. Its identity
check replaces the `m59-which` preflight for this entry. Do not inspect fleet/look, author a script
or deploy before dispatch. Use the room already given in the conversation; Upstairs in Castle
Victoria is map 39. Human-piloted characters are excluded. **Against an INNOCENT target (not a
murderer, outlaw or war enemy) a kill needs `--accept go_red`** (MCP `accept: ["go_red"]`), because
striking an innocent makes every unit an outlaw. For conditional attacks during farming:
`--when-absent farm --maps 39,544` (MCP `when_absent: "farm", rooms: [39,544]`), restricted to the
operator's maps. Detail: [combat mode](docs/m59-combat-mode.md).

## Rules that have no exceptions

- **Attach to the broker, do not spawn a second one.** `.mcp.json` points at `m59-mcp-attach.mjs`,
  which forwards to an existing broker and holds no state. Keep it that way.
- **Start, stop and restart the broker only through the service** — `restart` is a live handover and
  `restart-keepers` a handoff; nobody leaves the world. Keepers are child processes of the broker
  and pick up new code only when they are themselves restarted.

  ```bash
  node tools/m59-service.mjs start|status|restart|restart-keepers|stop|logs  --fleet prod
  ```
- **Shut down only with `node tools/m59-shutdown.mjs`, never a bare `docker stop`.** blakserv has no
  SIGTERM handler and saves every 180 minutes by default. It keeps two snapshots; report where they
  went, and do not delete old ones without being asked.
- **Never call the `leave` tool** on a fleet anyone cares about. It drops the roster, and the roster
  is the only record of the account passwords.
- **`substrate/fleet-accounts.json` is the only copy of the passwords** for characters
  `m59-makefleet.mjs` created. It is gitignored. Never commit it, never print its contents into a
  shared transcript, and never delete it. Restore plans by default and refuses a roster that would shrink.
- **The DM tools refuse a host that is not loopback.** The maintenance port is unauthenticated.
- **PROD IS A VERSIONED DEPLOY OF MAIN, AND IS NEVER AHEAD OF IT.** `C:\code\m59-lab\prod-deploy` is a
  worktree detached at a `deploy-YYYY-MM-DD` tag. Work lands on `main`; `node tools/m59-deploy.mjs
  --cut` tags it, `--verify` exits 1 on drift. **Never check a branch out, or commit, in the prod
  worktree** (the pre-commit hook refuses the commit). Process: [`docs/m59-git-process.md`](docs/m59-git-process.md).
- **DONE MEANS LANDED AND CLEANED UP.** Work in a worktree of your own; when it has landed on `main`,
  remove that worktree and its branch: `node tools/m59-worktrees.mjs --done <path>` (refuses if anything
  in it, gitignored files included, exists nowhere else). A hook says so after each push to main; every deploy sweeps
  what an agent forgot (`--clean`, idle 7 days). [Rule 10](docs/m59-git-process.md#10-done-means-landed-and-cleaned-up).
- **The private server is on `127.0.0.1:15959`, not 5959** (admin 19998), a native `blakserv.exe`,
  so `docker ps` shows nothing. Check the listening port before concluding anything is down.
- **`[Channel] Flush` defaults to `No`**, and with it off every server log stays at 0 bytes — which
  looks exactly like a hook not firing.
- **A number or an order that is this checkout's opinion does not belong in git.** Loadouts, tuning,
  guild plans, playbooks, dibs and local policy live gitignored under `substrate/`; git carries an
  `*.example.json` BESIDE the directory, never inside it. [`.claude/rules/local-policy.md`](.claude/rules/local-policy.md).
- **Do not commit anything a running fleet writes** — `fleet-state.json`, `history/`, `recordings/`,
  `commissions/`, `compendium/assets/img/`. The `.gitignore` covers them; do not add exceptions.

## What this repository decides — the split is by CLOCK

| | decides at | owner |
|---|---|---|
| identity, mortality, survival, recovery | **1s** | **this repository, always** — never a bot, unless the roster consents (`PROTECTED_FACULTIES`, `may_yield`) |
| unstick a stalled keeper | 60s | this repository (`m59-supervise.mjs`) |
| work, movement, economy, social | minutes | a bot, when one is attached (`meridian59-dum-bot`, `meridian59-llm-bot`) |

An unattended character must still run from a fight it is losing; `node tools/m59-unattended-test.mjs`
fails the day a survival decision leaves this repository. **A journey is not an errand**: it steers
and keeps the survival ladder armed (`goTravelling`, `travel_guard`). [`.claude/rules/boundary.md`](.claude/rules/boundary.md).

## Giving the fleet an order

**ANY ORDER YOU GIVE THE FLEET GOES THROUGH FLEETSCRIPT. Do not write a script.** Declare the errand
as a `fleetScript` (`tools/fleetscripts/*.mjs`, `come-home.mjs` is the shape) and let it compile the
safeties in: one driver per fleet, the body held and the bot's lease taken, a health floor on every
journey, travel issued once, results read back, known trap rooms refused, and every run starting
from the world as it is (`liveStart`). `node tools/m59-fleet-repl.mjs` runs any of them by name,
with `dry`. **When a fleet operation goes wrong for a reason already written down, the fix is a new
guarantee in `m59-fleetscript.mjs` with its test, not a paragraph anywhere.** `unsafe: { reason,
waives: [...] }` is the escape hatch. Everything else: [`.claude/rules/fleetscript.md`](.claude/rules/fleetscript.md).

## Truths that cut across everything

- **Silence is the default failure mode of this game.** A refusal is a sentence to the room, a
  guild command you lack the bit for sends nothing, an unlearnable skill is simply absent. **No error
  has never meant success here** — verify by reading the world back.
- **An object id is a temporary handle**: renumbered on every save, recycled within hours, and a
  reply can carry the previous call's id. Prefer a name; a room is `world.room.num`; re-read before
  you act; a negative id is a refusal to answer. [`.claude/rules/protocol.md`](.claude/rules/protocol.md).
- **A coordinate carries its unit and its axis order.** Three spaces (1, 64, 1024 to the square);
  `tools/m59-coords.mjs` at every boundary; `rNcM` or named `col`/`row` in human-facing text.
- **A TRAVEL DEATH THAT IS NOT PVP IS A CODING DEFECT**, and "killed by a spider" is the observation,
  not a finding. **"UNREACHABLE" IS A FACT ABOUT `substrate/m59-falljumps.json`, NOT ABOUT THE WORLD.**
  Neither is an admissible verdict; `node tools/m59-critic.mjs` and the `m59-critic` skill gate them.
- **A claim that contradicts what is already written down needs a reproduction** before anything
  is decided on it: measure the thing that must change if it is true, and repeat the call.
- **A COMMIT THAT CHANGES HOW THE FLEET MOVES CARRIES `#movement` IN ITS MESSAGE** and clears
  `npm run test:movement`. The ledgers are keyed on that tag.
- **Kills come from the ledger, never a keeper's tally.** "Minimal summary" → `node tools/m59-minimal.mjs`;
  who is not fighting → `node tools/m59-overhead.mjs`, and read the castings column.
- **Money:** `trade` lies in both directions — use `supply`. "Buys anything" is usually a robbery.
  A cursed weapon can never be put down. A priestess sells nothing above level 2 until her disciple
  quest is done. `approach` is dead on every keeper-backed character: `walk_to`, then `crawl_to`.

## Where things are — read the entry before you touch the thing

| about to | read |
|---|---|
| install, set up, make a fleet (`node tools/setup.mjs doctor`, then `all 10`) | [`docs/INSTALL.md`](docs/INSTALL.md), [`.claude/rules/operations-safety.md`](.claude/rules/operations-safety.md) |
| a character a person plays: its row, orders to people; friends and the Deck | [`docs/m59-possession.md`](docs/m59-possession.md), [`docs/m59-friend-play.md`](docs/m59-friend-play.md) |
| run, back up, restore, lend out, shut down; the job board; dormancy | [`docs/m59-operations.md`](docs/m59-operations.md) |
| commit, merge, push, cut a deploy, or work alongside another session | [`docs/m59-git-process.md`](docs/m59-git-process.md) |
| find out whether a tool exists (`node tools/m59-index.mjs --find <word>`) | [`tools/INDEX.md`](tools/INDEX.md) |
| find out whether another agent is on your topic (`node tools/m59-intent.mjs nearby "<topic>"`) | [`docs/m59-fleetscratch.md`](docs/m59-fleetscratch.md) |
| work out an errand that does not exist yet, or use a DM power in the lab | [`docs/m59-fleetscratch.md`](docs/m59-fleetscratch.md) |
| move a character; the router, mover, anchors, bakes; a coordinate | [`docs/m59-routing.md`](docs/m59-routing.md), [`docs/m59-coordinates.md`](docs/m59-coordinates.md) |
| move a GROUP on one deadline, or the Ukgoth node trip | [`docs/m59-group-walk.md`](docs/m59-group-walk.md) |
| decide what to fight; threats, prey, spawns, armour; the swing clock | [`docs/m59-combat.md`](docs/m59-combat.md) |
| debug a keeper, a death, a stall, or a rate that reads zero | [`docs/m59-keeper.md`](docs/m59-keeper.md) |
| a keeper JOINT, a PAK, postures and lockdowns, tripwires, named hazards (`--accept <id>`) | [`docs/m59-joints.md`](docs/m59-joints.md) |
| buy, sell, trade, supply, bank, loadouts; farm towns, guild hall and chests, desks, loot, `make_space`, weapon reserve | [`docs/m59-economy.md`](docs/m59-economy.md) |
| reagent counts per lap (`m59-autobalance.mjs`) | [`docs/m59-reagent-autobalance.md`](docs/m59-reagent-autobalance.md) |
| a threshold, posture, area or tactic; `overmatch` | [`docs/m59-policy.md`](docs/m59-policy.md) |
| a FARMING STRATEGY file, its body requirements and kill floor, a kill needle | [`docs/m59-strategies.md`](docs/m59-strategies.md) |
| a PVP STRATEGY | [`docs/m59-pvp-strategies.md`](docs/m59-pvp-strategies.md) |
| cast from code, keep a trance, cast roles | [`docs/m59-cast-rites.md`](docs/m59-cast-rites.md) |
| orders: the stack, leases, stocks and flows | [`docs/m59-orders.md`](docs/m59-orders.md) |
| hand a bot a character, or take one back | [`docs/m59-boundary.md`](docs/m59-boundary.md) |
| a character that is NOT the fleet (merchant, host) | [`docs/m59-menagerie.md`](docs/m59-menagerie.md) |
| send a guild command, found or fund a hall | [`docs/m59-guilds.md`](docs/m59-guilds.md) |
| parse a packet, read a stat, trust a reply, hit a player | [`docs/m59-protocol-traps.md`](docs/m59-protocol-traps.md) |
| a board, the compendium, the planner | [`docs/m59-boards.md`](docs/m59-boards.md) |
| the DebugClient, its DUM and MANAGE tabs, FleetScript pickers | [`docs/m59-debugclient.md`](docs/m59-debugclient.md), [`docs/m59-plan-tab.md`](docs/m59-plan-tab.md) |
| a ledger, a number attributed to a build, a movement commit | [`docs/m59-evidence.md`](docs/m59-evidence.md) |
| run or extend the offline tests (safe any time; live ones want a broker on 8899) | [`docs/m59-tests.md`](docs/m59-tests.md) |
| loop the fleet toward its party-planner plans (`m59-distill-run.mjs`, dry by default) | [`docs/m59-distill.md`](docs/m59-distill.md) |
| preflight a launch (`m59-preflight.mjs`, then `muster-run`) | [`docs/m59-muster.md`](docs/m59-muster.md) |
| rehearse on a copy of prod; rebuild the shadow fleet (`m59-shadow-clone.mjs`) | [`docs/m59-shadow.md`](docs/m59-shadow.md) |
| level-3+ spells, Jala songs, Riija sword, Shadow Rift, practice bow | [`docs/m59-riija-sword.md`](docs/m59-riija-sword.md), [`docs/m59-shadow-rift.md`](docs/m59-shadow-rift.md) |
| **anything not above** — the long table: one row per feature, each with its section anchor | [`docs/m59-where-things-are.md`](docs/m59-where-things-are.md) |

## Things to tell the user rather than work around

- **Steam cannot be automated** — give them https://store.steampowered.com/app/893390/Meridian_59/ and carry on.
- **The client is optional for a fleet**; agents log in over the wire.
- **Docker's daemon is separate from its CLI**; if it is down, ask them to start Docker Desktop.
- **Either server tree works** (`M59_ROOT`); do not switch trees to fix an unrelated problem.

## Working in this repository

- Every tool in `tools/` is standalone `.mjs`, zero dependencies, run with `node tools/<name>.mjs`.
  **Before you write one, ask whether it is already here:** `node tools/m59-index.mjs --find <word>`.
- `M59_ROOT` points at the Meridian 59 source tree.
- **Do not `import` `m59-broker.mjs` to check it** — importing runs it. `node --check` is the syntax check.
- **WHERE A LESSON GOES.** Not here. A repeated operational failure becomes a FleetScript guarantee
  or a refusal in the tool, with a test. A trap in a piece of code goes in the `.claude/rules/` file
  whose `paths:` cover that code (add a new file with its own `paths:` if none does). A subsystem's
  argument goes in its `docs/` file. This file changes only when something becomes true of every
  session, and the pre-commit hook refuses it over budget — `node tools/m59-claudemd.mjs --check`
  says by how much, and why the budget exists.
