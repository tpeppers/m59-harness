# m59-harness — instructions for an agent working in this repository

This repository lets an agent play Meridian 59 as a real player character. If
someone has just cloned it and asked you to **install the game and make them a
fleet**, this file is the whole procedure. Follow it in order.

The long version, with troubleshooting, is [`docs/INSTALL.md`](docs/INSTALL.md).

**This file is an index as much as a briefing.** Everything here was learned the
expensive way, and most of it now lives one file deeper, in `docs/`, so that this page
stays readable. **The pointers are not optional reading** — they are where the traps
are written down, and a trap you have not read costs a session. Read the one that
covers what you are about to touch, before you touch it. Comments across `tools/` that say
"see CLAUDE.md" mean the entry this table points at.

| about to | read |
|---|---|
| work out an errand that does not exist yet, or use a DM power in the lab | [`docs/m59-fleetscratch.md`](docs/m59-fleetscratch.md) |
| find out whether another agent is already working on your topic | `node tools/m59-intent.mjs nearby "<topic>"` — see [`docs/m59-fleetscratch.md`](docs/m59-fleetscratch.md) |
| move a character; edit the router, the mover, an anchor or a bake | [`docs/m59-routing.md`](docs/m59-routing.md) |
| decide what to fight; change a threat, prey, spawn or armour rule | [`docs/m59-combat.md`](docs/m59-combat.md) |
| change what happens BETWEEN TWO SWINGS (the turn, the health read, the settle), how long one farm fight runs before it is handed back (`pressRounds`, `fight_rounds`), or read a fight's pace off the ledger (`swing_ms`, `kill_rounds`, `kill_ms`) | [`docs/m59-combat.md`](docs/m59-combat.md#the-swing-clock--a-swing-a-second-and-a-fight-that-is-landing-runs-to-the-kill), `tools/m59-fight-cadence.mjs` |
| debug a keeper, a death, a stall, or a rate that reads zero | [`docs/m59-keeper.md`](docs/m59-keeper.md) |
| buy, sell, trade, supply, bank, or change a loadout | [`docs/m59-economy.md`](docs/m59-economy.md) |
| send any guild command, or found or fund a hall | [`docs/m59-guilds.md`](docs/m59-guilds.md) |
| parse a packet, read a stat, trust a reply, or hit a player | [`docs/m59-protocol-traps.md`](docs/m59-protocol-traps.md) |
| touch a board, the compendium or the planner | [`docs/m59-boards.md`](docs/m59-boards.md) |
| launch or change the DebugClient (the patched client L starts), or its DUM / MANAGE tabs | [`docs/m59-debugclient.md`](docs/m59-debugclient.md), then [`docs/m59-plan-tab.md`](docs/m59-plan-tab.md) for MANAGE |
| give a FleetScript param a picker in the MANAGE tab (`type: 'merchant'`, `'item'`, `'room'`, `'script'`...) | [`docs/m59-plan-tab.md`](docs/m59-plan-tab.md#managing-fleetscripts) |
| run, back up, restore, lend out or shut down the fleet | [`docs/m59-operations.md`](docs/m59-operations.md) |
| see what is driving characters, or pause/resume runs for an alert (the job board, `m59-jobs.mjs`) | [`docs/m59-operations.md`](docs/m59-operations.md#the-job-board) |
| keep a character OUT of the world on purpose, or log off to escape a fight (`m59-dormant.mjs`) | [`docs/m59-operations.md`](docs/m59-operations.md#keeping-a-character-out-on-purpose-dormancy) |
| change a threshold, a posture, an area or a tactic | [`docs/m59-policy.md`](docs/m59-policy.md) |
| ask why a strong farmer rests, walls up or waits for vigor against prey far below it, or put one back on its walls (`overmatch`: one predicate for the wall, the health lines, the vigor rest and `second_wind_farming`) | [`docs/m59-policy.md`](docs/m59-policy.md#overmatch-a-farmer-far-stronger-than-its-prey-fights-in-the-open-and-does-not-stop--overmatch) |
| decide HOW MANY casting reagents a farmer carries per lap (practice or buff upkeep), learn it lap by lap, tune it by hand, or stop a courier buying what a recipient cannot take (`m59-autobalance.mjs`) | [`docs/m59-reagent-autobalance.md`](docs/m59-reagent-autobalance.md) |
| write, assign or debug a FARMING STRATEGY file (one task's quarry, weapons, loot, maps), or ask who set a policy key | [`docs/m59-strategies.md`](docs/m59-strategies.md) |
| make a farm refuse a body that cannot do it (`requires: { magicWeapon: true }`), or escalate when it kills nothing (`floor`: ask a desk, then its `otherwise` catch-all, stop only when there is none) | [`docs/m59-strategies.md`](docs/m59-strategies.md#what-the-body-needs-the-kill-rate-floor-and-the-escalation) |
| make a farm SHOP IN ITS OWN TOWN (`town`: named sellers, an item allowlist, Marion for Farol), HUNT ON THE ROAD to it (`travelHunt`), or COOK from looted reagents (`cookFood`) | [`docs/m59-economy.md`](docs/m59-economy.md#a-farms-own-town-town-shop-where-the-farm-is), [`docs/m59-boundary.md`](docs/m59-boundary.md#a-journey-may-hunt-on-the-road-travelhunt-and-only-its-own) |
| make a farm town BANK IN THE GUILD HALL (`town.hall`), PAY THE RENT (`guildTithe`), carry LOOT MAGIC WEAPONS to the chests, or LIFT A CURSED WEAPON in town (`town.uncurse`: sell, potion, drink, drop, then buy) | [`docs/m59-economy.md`](docs/m59-economy.md#the-guild-hall-instead-of-a-bank-the-rent-magic-weapons-and-a-cursed-weapon-townhall-townuncurse-guildtithe) |
| take a WEAPON or ARMOUR out of a guild chest, read a chest's GRADES, or draw ONE OBJECT BY ID (`hall_withdraw` `{id, grade}` + `chest_ids_as_of`; by name, gear takes its plain grade only, never unidentified or cursed) | [`docs/m59-economy.md`](docs/m59-economy.md#a-chest-reading-carries-each-objects-grade-and-a-draw-listens-to-it-hall_withdraw-by-name-by-id) |
| make a desk go WHEREVER ITS SERVER GOES (`station_room: 'holder'`; the chalice rations its cup outside a refill room) | [`docs/m59-economy.md`](docs/m59-economy.md#a-desk-that-follows-its-server) |
| make farmers hand their SALE PILE to a station or courier they pass (`loot_eject`, `accept_donations.trade_goods`) | [`docs/m59-economy.md`](docs/m59-economy.md#loot-ejection-farmers-empty-their-sale-pile-into-a-station-or-courier-they-pass) |
| FREE UP TO 400 bulk/weight in place by dropping what a character was going to sell (`make_space`, `run make-space agents=t19 bulk=70`), or SEE its sale plan (`sale_plan`, read-only) | [`docs/m59-economy.md`](docs/m59-economy.md#make-space-drop-what-was-going-to-be-sold-make_space-sale_plan) |
| find out why a farmer LEFT LOOT ON THE FLOOR with room in its pack (`WEAPON RESERVE`: a replacement weapon's 90 bulk and 90 weight are kept free while it carries no usable spare), why an unarmed body DROPPED PRODUCT (the ordered remedy: sale plan, gear it may not use, then the fewest units of the cheapest protected stack), or switch it off (`weapon_reserve: false`) | [`docs/m59-economy.md`](docs/m59-economy.md#the-weapon-reserve-room-for-the-next-weapon-weapon_reserve), and `UNARMED_NO_ROOM` in [`docs/m59-keeper.md`](docs/m59-keeper.md#unarmed-with-no-room-has-two-levers-and-its-own-code) |
| design anything that sets, saves, restores or leases a character's orders (the stack, leases, stocks and flows) | [`docs/m59-orders.md`](docs/m59-orders.md) |
| cast a spell from code, keep a TRANCE unbroken, change gear around a cast (`castRite` / `idleGear` hooks; the policy is private), or tag a character's cast role | [`docs/m59-cast-rites.md`](docs/m59-cast-rites.md) |
| farm a room as a KILL NEEDLE (one melee striker at a choke the monsters cannot pass, archers behind it that nothing can see, a pull when it goes quiet), derive or check a needle's squares, or read its break-even (`m59-needle-farm.mjs`) | [`docs/m59-strategies.md`](docs/m59-strategies.md#the-needle-needle-one-striker-at-the-tip-archers-behind-it-a-pull-when-it-goes-quiet) |
| write, assign or debug a PVP STRATEGY (what a character does when a player hits it or is seen: flee to a room, engage, default) | [`docs/m59-pvp-strategies.md`](docs/m59-pvp-strategies.md) |
| replace a behaviour at a keeper JOINT (a firewall, a morph, a wand that is not landing, a curse), write or dry-run a PAK, or ask "my buffs / debuffs / resistances / am I cursed" in the game's own terms (`tools/rpg/`) | [`docs/m59-joints.md`](docs/m59-joints.md) |
| lock the fleet down and UNDO it (a posture: saved, pushed, read back), or write a battle plan as data (roles, zones, phases, expectations) | [`docs/m59-joints.md`](docs/m59-joints.md#postures-the-lockdown-and-the-undo-that-used-to-fail) |
| do something that cannot be undone or that a survival-off body cannot survive (go red, travel with survival off, survival off itself): every such act needs `accept: ["<id>"]` / `--accept <id>` | `tools/m59-hazards.mjs` (the list) and [`docs/m59-joints.md`](docs/m59-joints.md#named-hazards-say-it-or-it-is-refused) |
| make a lockdown go on BY ITSELF (an enemy in `who`, a war alarm, PvP deaths) and stand down after a fresh quiet -- a tripwire, off by default | [`docs/m59-joints.md`](docs/m59-joints.md#tripwires-a-posture-that-goes-on-by-itself-off-by-default) |
| edit the keeper (`m59-autopilot.mjs`): its methods live in `tools/autopilot/<faculty>.mjs`; tests read it whole through `readToolSource` | [`docs/m59-joints.md`](docs/m59-joints.md#the-keeper-is-in-parts-now) |
| hand a bot a character, or take one back | [`docs/m59-boundary.md`](docs/m59-boundary.md) |
| add a character that is NOT the fleet — a merchant, a host, anything scripted | [`docs/m59-menagerie.md`](docs/m59-menagerie.md) |
| buy a spell of LEVEL 3 or higher, or find out why a priestess will not sell one | `m59-research/reports/disciple-quests.md`, and `tools/fleetscripts/disciple-quest.mjs` |
| learn ANY Jala song (Parrin's pupil quest gates the whole school; then truth, mirth, melancholy, invigorate) | `m59-research/reports/jala-pupil-quests.md`, and `tools/fleetscripts/jala-pupil.mjs` |
| earn a SWORD OF RIIJA (the Riija monk teaches only its wielder): stock hall 713, the four-body orc-pit head raid, then the quester's four shards | [`docs/m59-riija-sword.md`](docs/m59-riija-sword.md), and `tools/fleetscripts/riija-prep.mjs` / `riija-pitboss.mjs` / `riija-quester.mjs` |
| open a SHADOW RIFT portal with a group (gather at the prism, pool feathers, one maxed primary chants, the rest mystic-touch it and fill the seats; `hold=true` keeps it open) | [`docs/m59-shadow-rift.md`](docs/m59-shadow-rift.md), `m59-research/reports/shadow-rift.md`, and `tools/fleetscripts/shadow-rift.mjs` |
| train FIRE / ARCHERY on a practice bow, or mend an item at a desk (the `mend` desk service) | `m59-research/reports/archery-training.md`, `reports/mend-and-item-repair.md`, and `tools/fleetscripts/practice-bow.mjs` |
| read a ledger, attribute a number to a build, or land a commit that changes how the fleet moves | [`docs/m59-evidence.md`](docs/m59-evidence.md) |
| commit, merge, push, cut a deploy, or work alongside another session | [`docs/m59-git-process.md`](docs/m59-git-process.md) |
| interpret, log, serialize, or compare a coordinate | [`docs/m59-coordinates.md`](docs/m59-coordinates.md) |
| run or extend the offline tests | [`docs/m59-tests.md`](docs/m59-tests.md) |
| loop the fleet toward its PARTY-PLANNER PLANS (learn, practise the gate, source the reagents: have -> farm -> buy; away limit; karma-safe) — `node tools/m59-distill-run.mjs --fleet <f> --home <room>`, dry by default | [`docs/m59-distill.md`](docs/m59-distill.md) |
| move a GROUP of characters through A -> B -> C on one deadline (a stand square each, single file, barriers, stragglers dropped home), or take a group to the UKGOTH MANA NODE (`ukgoth-group-node`: cross before hour 0, meld together at H0+5s) | [`docs/m59-group-walk.md`](docs/m59-group-walk.md), `tools/fleetscripts/group-walk.mjs` |
| PREFLIGHT a launch ("preflight the avar village"): who can go, what blocks them, what supplies are within N rooms, the plan — `node tools/m59-preflight.mjs <muster> --fleet <f>`, then `muster-run` | [`docs/m59-muster.md`](docs/m59-muster.md) |
| rehearse an errand on a copy of prod, or rebuild the shadow fleet — `node tools/m59-shadow-clone.mjs` (TUI `Z`) re-clones it in seconds | [`docs/m59-shadow.md`](docs/m59-shadow.md) |

## The one-liner

```bash
node tools/setup.mjs all 10
```

That clones the server source, builds it in a container, starts it, starts the
broker, creates ten characters, and — if a client is installed — writes a
click-to-play shortcut for each of them. Ten to fifteen minutes, mostly
compiling.

**Run `node tools/setup.mjs doctor` first** and read what it says. It reports
each prerequisite and each port, and it is the fastest way to tell which of the
steps below still need doing. Every step is idempotent — running it twice finds
what the first run made and says so.

## The steps, if you are doing them one at a time

| | command | notes |
|---|---|---|
| 1 | `node tools/setup.mjs server` | clones + builds + runs `blakserv` in Docker |
| 2 | `node tools/setup.mjs client` | finds a Steam install; **cannot install one** |
| 3 | `node tools/setup.mjs broker` | starts the MCP broker on 8901, dashboard 8902 |
| 4 | `node tools/setup.mjs fleet 10` | creates ten characters |
| 5 | `node tools/setup.mjs shortcuts` | one click-to-play shortcut per character |

Step 5 needs both of the others: a client to launch and a roster to read. It is
skipped harmlessly when either is missing, and `all` runs it last for that reason.

## Click-to-play shortcuts

`node tools/m59-shortcuts.mjs` writes one per character. They carry the character's **host,
port, account and password** on the client's command line, so `shortcuts/` is gitignored
and `0700` and `--show` must never appear in a shared transcript. Logging in **bumps the
broker off that character** — one connection per character — which is expected; use
`--proxy` when you do not want it. The rest is in
[`docs/m59-operations.md`](docs/m59-operations.md).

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
[`docs/m59-boundary.md`](docs/m59-boundary.md) has the table and the argument.

The rest of the split — the three moments a keeper asks a **playbook** about
(`attacked_by_player`, `died`, `improved`), the closed verb set, and the difference
between a bot **claiming** a character and declaring it **busy** — is in
[`docs/m59-boundary.md`](docs/m59-boundary.md). Two rules from it that get broken by
accident: **silence means the behaviour that was already there, never paralysis or an
empty policy**, and **`claim` leaves a character takeable while `busy` is what makes
everything step over it**, because `ms_since_moved` measures the KEEPER and climbs while
an errand is walking the character perfectly well.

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
[combat mode](docs/m59-combat-mode.md).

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

[`docs/m59-menagerie.md`](docs/m59-menagerie.md) has the argument for each of those, the
posture a host keeps (`survive`, `roam:false`, `assigned_room` — converged every round, or
the keeper walks the merchant off to hunt and the driver walks it back for ever), and the
traps. Guards: `m59-menagerie-test.mjs` (58) and `m59-menagerie-script-test.mjs` (40), both
offline.

## Which GENERATION — is this task still true of the code it was written against?

The check above asks whether you are pointed at the right characters. This one asks whether
the script you are about to run still matches the world it was written for, and it is the
same class of quiet failure: **nothing errors, and the breakage presents as the game
refusing.**

```js
import { checkProvenance } from './tools/m59-fleetscript.mjs';
checkProvenance({ pinned: '1fb1f51', touches: ['tools/m59-outfit.mjs'] });
// -> { status: 'green' | 'review' | 'unpinned' | 'unknown', why, changed: [...], behind }
```

Declare `provenance` on the task and `fleetScript` checks it before the lock and before
anything walks (guarantee 9). Call it directly to ask *without* running anything — deciding
whether a script will still work must never require driving a fleet to find out.

| status | meaning |
|---|---|
| `green` | nothing this task depends on has moved since it was last seen working |
| `review` | a dependency changed — it names the files, and the `git diff` to read |
| `unpinned` | nobody pinned this, so **nothing here can tell you** — not the same as green |
| `unknown` | the pin is not in this checkout, or this is not a git tree |

**Drift is not failure, so the default warns and still runs.** Most commits touching a
dependency change nothing a given script relies on, and a check that cried wolf on every one
would be switched off inside a week. Pass `refuseOnDrift: true` on tasks where being wrong
is expensive — anything that spends money at a counter.

**The failure this exists for, 2026-09-07.** `m59-outfit.mjs` worked. Then the fleet moved to
the keeper-process session driver, which put the World in the KEEPER and left the broker
holding a snapshot. Three things broke at once and every one was silent: `map` began
answering `route: {found: null, reason: "...a snapshot, not a World"}` and the script read
"I cannot answer" as "there is no route"; a 30-second RPC timeout was applied to a journey
that takes minutes, so a walk that was going fine read as refused and was **re-issued into
itself**; and the arrival check read `status.where.num`, a field the status tool does not
return. None of it presented as a version problem. The script was not wrong when it was
written — the ground moved under it, and a pin would have said so before it drove anything.

Same mechanic as `m59-research`'s report staleness (`repo_commit` + `sources`, stale when a
cited file changes), applied to an operation instead of a document, and for the same reason:
**a pin is what turns "this used to work" into a checkable claim.**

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
(see [`docs/m59-keeper.md`](docs/m59-keeper.md#a-keeper-process-called-its-own-fleet-strangers)).
Two consequences: stopping the broker does **not** necessarily stop them, and a keeper
picks up new code only when it is itself restarted — **by handoff**, `m59-service.mjs
restart-keepers`: a replacement logs in and the old keeper exits, nobody leaves the world. It is
memory-gated and falls back, loudly, to the old `POST /stop` + 45s sweep only when a second
keeper process will not fit ([`docs/m59-operations.md`](docs/m59-operations.md#restarting-keepers-hand-them-off-do-not-log-them-off)). New fleet/account claims guard each exact keeper PID
before login. A broker restarting the exact same roster may atomically adopt verified
guarded survivors; a lab or copied/alias roster cannot. Claims predating keeper guards fail
closed and use the one-time `M59_ALLOW_UNGUARDED_TAKEOVER=1` migration in
[`docs/INSTALL.md`](docs/INSTALL.md#when-it-does-not-work), never lock deletion.

**A CHARACTER A PERSON IS PLAYING IS NO LONGER LEFT ON OLD CODE.** It cannot be handed off under them,
and `restart-keepers` used to skip it — once without a line (Gonzo, 2026-11-02: a live handover had
preserved his keeper with no record). Now it is replaced dormant if its keeper is already out of the
world, and otherwise gets a **pending successor**: a keeper on the new code, warm, inert, in none of
the broker's maps, that takes over as a handoff the moment the person logs off and sends nothing
while they hold the body. Memory-gated, gives up after 12 h (`--defer-max-minutes`), shown in
`m59-service.mjs status` and the `pending_successors` tool; `--skip-piloted` keeps the old
hands-off behaviour ([`docs/m59-operations.md`](docs/m59-operations.md#a-person-playing-a-character-a-successor-waits-for-them-to-log-off)).

**A BROKER RESTART IS A LIVE HANDOVER NOW, AND NOBODY LEAVES THE WORLD.** `restart` starts the
next broker warm beside the running one, transfers the fleet lock and every account lease to it
while both are alive (keeper guards kept, so no keeper notices), lets it adopt every running
keeper in place, and hands it the listening sockets — the port never closes, requests arriving
meanwhile are HELD and then forwarded, never refused. Until it commits the old broker is still
the broker, so any failure rolls back to exactly where it was, and an aborted handover never
falls back to a cold restart on its own (`--cold` is the old way). This existed because a broker
restart used to log all 24 characters off and back on one at a time, which in a fight is a
massacre. `runtime/broker-handover.mjs`; `node tools/runtime/broker-handover-test.mjs` (26);
[`docs/m59-operations.md`](docs/m59-operations.md#restarting-the-broker-hand-it-over-do-not-log-it-off).

**AND A KEEPER USED TO DIE WITH ITS BROKER, WHATEVER THIS FILE SAID.** On Windows libuv puts every
non-detached child into one kill-on-close job object, so the "guarded survivors" above never
survived anything — not an orderly exit, not a crash, not `taskkill /F`. Found 2026-10-06 when
the handover rehearsal adopted both keepers in place and then watched them die with the old
broker. Keepers are spawned `detached` since; the orderly `stop` still stops them explicitly.

Everything else about running it — the loopback-only buttons on the fleet page, the
piloted-client check it does before logging anybody in, why the roster never shrinks by
accident, and the 45s rejoin sweep and the three things it will not do — is in
[`docs/m59-operations.md`](docs/m59-operations.md).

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
broker**. [`docs/m59-operations.md`](docs/m59-operations.md) has the lifecycle rules.

## The collision map is EVIDENCE ABOUT A SERVER, NEVER AUTHORITY OVER ONE

`substrate/m59-map.json` carries baked BSP, sidedefs, sector heights and wall chains, and
the broker validates every in-room move against them with the same rules the stock client
uses — because the server accepts whatever coordinates you send and expects the CLIENT to
enforce collision. Using the server as a collision oracle is how bots walked through walls.
**A move that cannot be validated is refused, not retried**; `TERMINAL_MOVEMENT_REASONS`
in `m59-movement.mjs` is the closed list of failures no other heading can fix, and they
propagate instead of looping, which is what stops a bad route being learned.

```bash
node tools/setup.mjs routes        # bake the routing table; `all` runs this, before the broker
node tools/setup.mjs doctor        # says whether the table on disk carries masks
node tools/m59-routes.mjs          # what is baked, and whether it matches the map
```

**Read [`docs/m59-routing.md`](docs/m59-routing.md) before changing any of it.** The five
things that will otherwise cost you a day: the router must plan on the map the mover
enforces (`moverStepLands`, not `stepAllowedByCollision`); an anchor belongs to a
DESTINATION and not to a direction, and getting that wrong does not fail, it arrives
somewhere else; a stale map is a warning rather than a refusal, on purpose; a safe spot is
a pocket the router frequently cannot plan out of, which is what breadcrumbs are for; and
**exits are not doors and are not 1:1** — a failed return trip is the normal case and is
not evidence of a one-way door.

## WHAT HAPPENED BETWEEN TWO SERVER SAVES — the half no checkpoint contains

```bash
node tools/m59-savelog.mjs                  # the last few windows
node tools/m59-savelog.mjs --write          # append closed ones; the broker does this every 15 min
node tools/m59-savelog.mjs --all --since 7d
```

The server's save holds the **stock** — every inventory, vault, chest and position — and
`m59-shutdown.mjs` keeps two copies of it. What no save can hold is the **flow**: what was
killed, how far anybody walked, what was earned, who died and to what, between one save and
the next. That is gone the instant it passes, and it is the only thing here a checkpoint
cannot give back. So this records flow and nothing else, and **aligns to the server's own
save**.

On a server we run, the checkpoint for that same instant then supplies the stock. **On prod it
does not** — that fleet plays on `76.214.42.186:5959`, which is not ours, and we can neither
hold nor trigger its saves. What the alignment buys there is that our windows begin and end
where the world committed its state, so two of them are comparable and neither straddles a
save. Do not write a plan that assumes a prod checkpoint exists.

The boundary is the server's, **observed rather than assumed**: `GarbageCollecting()` sends
every logged-in player `BP_WAIT` and then `BP_UNWAIT` (`user.kod:2154`, `:2182`), the client
raises those as `server-save`, and the ledger records them. It is not derived from
`[Auto] SavePeriod` — that lives in a config no tool here can read, and an assumed boundary
files one build's events under another's account.

Every window carries a `provenance` block: the prod harness SHA, the deploy tag, the **private
repo pin** and the DUM head. The private pin is the one that describes the whole fleet, code
**and orders** — two windows on the same harness commit with different loadouts are not the
same experiment. `promote.mjs` moves that pin as part of every production promotion.

**NEVER A COUNT WITHOUT ITS OPPORTUNITY.** `deaths per day` fell 84 → 5 across a fortnight of
`#movement` work while the journeys QUADRUPLED — the honest figure was 20.7 → 0.3 per thousand
journeys, a sixty-nine-fold improvement the daily count understated fourfold. So the denominator
is recorded beside every rate, and `deaths_per_1000_journeys` is **`null` and never `0`** when
no death in the window was classified.

**And the reader says what it did not count.** Each window carries `unaccounted`, naming every
event kind present that nothing tallies — because a reader's failure mode is not a crash, it is
a number that is wrong while everything around it still adds up. The first draft of this read
`k.what` for a kill against a ledger whose field is `creature`: correct totals, empty breakdown,
nothing anywhere saying so. `m59-savelog-test.mjs` (68, offline) pins that case and seven more, and crosses the
ledger-to-reader seam with the real `recordEvent` rather than rows it wrote itself.
[`docs/m59-evidence.md`](docs/m59-evidence.md) has the argument.

## The reports, and the two questions people actually ask

```bash
node tools/m59-minimal.mjs         # six numbers: min/max/avg max health, kills per minute
node tools/m59-overhead.mjs        # worst first: travel + trade against fighting
```

Asked for a "minimal summary", run the first: the same request gives the same shape every
time, so two readings can be compared. **Kills come from the ledger, never from a keeper's
own tally** — `Autopilot.tally.kills` is emptied in the constructor and keepers restart
constantly. Asked who is not fighting, run the second, and **read the castings column
rather than the reagent pair**: castings are `min(elderberry, herbs) / 2`, so 3/94 is ONE
casting and reads as well stocked to anything that sums. Both are explained in
[`docs/m59-operations.md`](docs/m59-operations.md).

## Asked WHERE a room goes wrong, rather than how often

```bash
node tools/m59-roomview.mjs 599            # one self-contained HTML file for that room
node tools/m59-roomview.mjs "Cragged"      # by name; two rooms share that one, and it says so
node tools/m59-roomview.mjs --list         # every room with a baked route
node tools/m59-recordjam.mjs --room 108 --region 38,25-48,29   # a live jam, sampled for 5s, as a redacted fixture
```

**Asked to capture a traffic jam as a test case** — a line of rats in a one-square sewer
pipe, a doorway with a crowd in it — `m59-recordjam.mjs` reads the fleet's own keepers in
that room over loopback, unions what they see for a few seconds, keeps one line for
anything that stood still and a trace for anything that wiggled, redacts every player to
`player A…`/`stranger A…` so the file can be committed, and measures the fine floor under
the region off the BSP so a needle test has the corridor and not just the bodies.
`tools/fixtures/sewers-108-row27.json` is the first: six giant rats one per square centre
on row 27 of the Sewers of Barloque, columns 39–41 exactly one square wide, and two
characters oscillating in the gaps for seventy seconds. `tools/fixtures/spidertrap1.json`
is the second, built from a single snapshot rather than a run: a character crossing the
Cragged Mountains (578) south to north on a journey to Barloque, held for twenty minutes
at `r45c16` by a black spider at `r44c13` — boarding the baked line from the west anchor and
slipping at the same index every seventy seconds, aiming an undeclared fall two rows north
with the spider on the line and never taking it, vigor falling four a minute — with its
vitals, load and policy under `subject` and the ledger's own rows under `trap`. A jam
fixture records the bodies; `m59-recordjam-test.mjs` checks every one on disk is still
roles and not names.

"Ukgoth crossed 7 times out of 190" is true and tells you nothing about where. This draws
the room the way the mover sees it — the coarse grid, the BSP floor, the step degree, the
.roo walls — with the baked route, the packets the rail actually sends, the declared
fall-jumps and the tactics ledger's failures plotted on top of it. Hovering a square says
what every predicate thinks of it. **Its first run answered a question that had cost two
sessions**: square `r5c65` in Ukgoth is walkable, has seven of eight mover steps out and zero
refused approaches, and 84 boarding failures happen on it — so the geometry is not what is
refusing, and `no_ground_gained` is firing on a walk the map supports.

Everything it draws is read through the modules the broker moves on, never re-derived: a
debugging view that computes its own geometry is a second opinion about the map rather than
a look at the one in play. It reports the step-mask count for the same reason — without
masks the picture is of a map the fleet is not walking on.

**It never writes a character name.** The ledgers it reads are full of them, including
inside the game's own sentences (`### <agent> was just killed by a groundworm`), so every
string it embeds is redacted against this machine's rosters. `/substrate/roomviews/` is
gitignored: the pages are derived, and regenerating one is a second.

## THE TWO ANSWERS THIS REPOSITORY IS NOT ALLOWED TO GIVE

```bash
node tools/m59-critic.mjs                       both lenses, worst first
node tools/m59-critic.mjs travel --since 48h    the non-PVP travel deaths, as bug reports
node tools/m59-critic.mjs node                  the stones, as missing affordances
node tools/m59-critic.mjs --rubric              the gates a verdict has to clear
```

Two questions come up constantly and both have a comfortable answer that is TRUE AND CLOSES
THE FILE. `.claude/skills/m59-critic/SKILL.md` is the voice that refuses them; the tool is the
cheap wide net under it and judges nothing.

**A TRAVEL DEATH THAT IS NOT PVP IS A CODING DEFECT.** The operator's axiom, and it is the
strong claim rather than the polite one: *top-tier players do not die to monsters for months to
years at a time, while playing intoxicated.* Not "rarely" — it does not happen to them. So the
gap between this fleet and that player is code, and the death is a bug report the fleet filed by
dying. Measured over 2,859 postmortems: 1,330 died `travelling`, 1,268 of those to a monster,
and **1,131 of them died with the keeper's own longest pass block over sixty seconds.** Eighty-
five per cent died while nobody was looking. `Ssss`, level 55, was stationary for 156 seconds
while twelve things killed it. **"Killed by a spider" is the observation, not a reading of it**,
and it is inadmissible as a finding — as are "overwhelmed", "unlucky" and "the roads are
dangerous". PVP is the one exemption and it must be SHOWN: a named non-fleet player, never an
unresolved `<dynamic …>` id, which is the mistake that turned six trolls into a PVP death once
already.

**"UNREACHABLE" IS A FACT ABOUT `substrate/m59-falljumps.json`, NOT ABOUT THE WORLD.** Every
mana node stands where a person can walk to it in the retail client — they are easter eggs and
players get them. So the agent is in that room BECAUSE the model is missing a jump, a ramp, a
passage or a trigger, and finding which IS the errand rather than the obstacle. The file
declares eighteen jumps in seven rooms (2026-10-31), and the column that predicts which stones the mover calls
reachable is not the terrain — it is **whether somebody wrote the jump down**. Room 27 is the
proof: four measurements called it unreachable on a night the operator had already melded it.
The "needs new jumping mechanics" row has since been wrong twice in one day (750 is one square
off, inside the meld box; 45 is three). `unreachable`, `impossible` and `needs new jumping
mechanics` are inadmissible as terminal verdicts. Name the missing affordance, or name the tool
that would find it.

Both lenses take a verdict through five gates — cite, mechanism, class, deliverable, and the
excuse argued at its strongest and then beaten — and `ingest` rejects one that fails any of
them. **The gates are the product.** A critic that can be talked past is a style guide.

## Backing the fleet up, DM powers, and a scenario in one file

```bash
node tools/m59-backup.mjs                 # every destination, everything
node tools/m59-backup.mjs --credentials-only    # just the irreplaceable part, seconds
node tools/m59-restore.mjs --latest       # says what it WOULD do, changes nothing
node tools/m59-dm.mjs where TESTER Alpha  # names -> object ids, on a LOOPBACK server only
node tools/m59-testbed.mjs up scenarios/arena.json
```

The **rosters** are what is actually at risk: they are the only record of the account
passwords, there is no reset and no email on the account. **Restore is the dangerous
half** — a week-old roster is a smaller, valid-looking file that restores cleanly and
silently loses every account added since — so it plans by default, refuses while a broker
holds the fleet, and refuses a roster that would shrink. The DM tools **refuse a host that
is not loopback**: the maintenance port is unauthenticated and pointing it at `prod` is not
a configuration choice. Both are in [`docs/m59-operations.md`](docs/m59-operations.md),
along with why **object ids are not stable** and why **`UtilGoNearSquare` never says no**.

## Asked to shut down, stop the server, or "we're done for now"?

```bash
node tools/m59-shutdown.mjs
```

**Always this, never a bare `docker stop`.** blakserv installs no SIGTERM
handler, and `[Auto] SavePeriod` defaults to 180 minutes, so stopping the
container directly can silently throw away three hours of play.

This keeps **two** snapshots under `docker/data/checkpoints/`, then stops the
broker and the server:

- `<time>-standing` — the save already on disk when the shutdown was asked for,
  copied aside untouched.
- `<time>-checkpoint` — a fresh `save game` taken right then.

Both, because the fresh one is the one that can be bad: if the fleet just walked
into something, or a re-roll went wrong, or errands are half-finished, the
checkpoint faithfully preserves that mess and the standing save is what you
actually want back. Do not "tidy up" by keeping only one.

Useful variants: `--checkpoint` (snapshot, stop nothing), `--keep-server`
(stop the broker only), `--label "before the raid"`, `--list`, and
`--restore <id>`. Restoring refuses while the server is up, because a live
server would overwrite it at the next save.

Report where the checkpoints went. Do not delete old ones without being asked.

## Things to tell the user rather than work around

**Steam cannot be automated.** It will not install a game the user does not own,
and will not log in for them. If step 2 finds nothing, give them the link —
https://store.steampowered.com/app/893390/Meridian_59/ — and carry on. Do not
attempt to script a Steam login or download the client from anywhere else.

**The client is optional for a fleet.** Agents log in over the wire; no
`Meridian.exe` is involved. The client is for *watching* the fleet, for the
click-to-play shortcuts, and for the compendium's sprite art. If the user only
wants a fleet, a missing client is not a blocker and you should not present it as
one.

**Either server tree works.** `setup.mjs` clones `Meridian59/Meridian59`
(upstream) by default. `tpeppers/Meridian59-deck` is a public fork adding gamepad
and Steam Deck support; it works too, from `2c6d8091` onward. Someone who wants
it sets `M59_ROOT`. Do not switch trees to "fix" an unrelated problem.

**Docker's daemon is separate from its CLI.** `docker --version` succeeding does
not mean anything can be built. If the daemon is down, say so and ask the user to
start Docker Desktop; do not try to start it yourself unless they ask.

## Traps that will waste your time if you do not know them

One line each. **Every one of these has cost somebody a session**, and the sentence here
is only enough to make you go and read the entry — none of them is safe to act on from
the summary alone.

**Silence is the default failure mode of this game.** A merchant refusal is a sentence
spoken to the room, not an error on the wire. A guild command you lack the bit for sends
nothing at all. A skill you cannot learn is simply absent from the shop list. A malformed
character request is silently replaced with `3/1/4/1/5/9`. **No error has never meant
success here** — verify by reading the world back.

**AND SOME OF THAT SILENCE WAS OURS. ANY CONCLUSION OF THE FORM "THE SERVER SAID NOTHING",
REACHED BEFORE `6cc1fe4`, IS UNSAFE.** `M59Client.check` threw away every message whose format
string read FEWER parameters than the server sent — a perfectly decoded sentence, discarded
because four unread bytes left the cursor short of the end. Nothing kod does stops a spare
parm, so this is a CLASS of message, not one line. Measured 2026-09-18: Priestess Qerti'nya
answered six questions and the fleet heard two; the four it lost were every ability above the
disciple gate, announced with `#parm1=<ability name>` against a string containing no `%s`
(`monster.kod:4511`, `temples.kod:18`). The refusal that says *"you are not my disciple"* was
the one sentence this harness could not receive.

Because the game's whole idiom is refusal-by-silence, a dropped message and a genuine refusal
were indistinguishable — so the three traps in the paragraph above are exactly the shape most
likely to have been misread. `doneFormatted` in `tools/m59-parse.mjs` now counts trailing whole
words as unread parameters (`unused_parms`) after a format that RESOLVED, and still fails a
truncated tail. **A keeper picks that up only when it restarts**, so until every keeper on a
fleet has been through one, prefer a DIFFERENTIAL reading — ask something you know answers,
then the thing in question, and read the difference. `tools/m59-teachprobe.mjs` prints
`DROPPED <what>: <why>` for exactly this.

Wire, kod and the shape of a reply — [`docs/m59-protocol-traps.md`](docs/m59-protocol-traps.md):

- A `send` reply names its RECEIVER before its answer, so a bare `/OBJECT (\d+)/` reads the wrong number.
- Three messages refill a vital and only one of them clamps; `GainHealth` caps at TWICE the maximum.
- Max mana LOOKS stored and is recomputed on every login.
- `create automated` makes a character with zero in every attribute, for ever. Use `m59-makefleet.mjs`.
- What you CARRY and what you are WEARING are two different lists; `client.equipment()` is the only answer.
- Ability levels are PUSHED — read once and keep, and never search `statsById` by name.
- The weapon proficiencies are called "mace fighting", "fencing" and "wielding", not what you would guess.
- `emit(kind, data)` spreads `data` over the event, so a payload field called `kind` silently wins.
- Looking at a player is `UC_LOOK_PLAYER`, not `BP_LOOK`; a packet nobody parses looks exactly like one nobody sends.
- An object id is a HANDLE: renumbered on every save, recycled within hours, and `look_at` sometimes answers with the previous call's object carrying its own wrong id.
- A description REPLACES the look text, clearing is not undoing, and the wire is Latin-1.
- `PF_*` is an ENUM, not a bitmask: `flags & PF.KILLER` is true for every Dungeon Master.
- The server's own safety flag already refuses ordinary players and allows murderers — leave it on.
- Self-defence needs a grudge AND a live flag AND the safety; the grudge book is fleet-wide and gitignored.
- A keeper PROCESS has to hold its own roster source, or it calls the whole fleet strangers — and a fleet-mate you turn red by hand is then shot by everyone with a false grudge. Statler, 2026-08-27.
- One or two of the five Underworld portals are unlit at any moment, not all of them, and an unlit one is silent.
- **`approach` is dead on every keeper-backed character, which is every character on every fleet** — the World is in the keeper and the broker holds a snapshot, so it answered `s.world.approachSquare is not a function`. Getting near an NPC is `walk_to` for the distance then `crawl_to` for the last few squares; only `crawl_to` asks the keeper what it can step onto.
- **"Another player" is not an ally.** A buff or heal goes only to a fleet-mate or a named friend, and never to anyone in the war book, the grudge book or a PvP-death record — `allyVerdict` in `tools/m59-ally.mjs`. Beaker blessed Morpheus thirty seconds after he killed six of ours, 2026-10-03.
- `who` is a KEEPER op now (`/action who`, `KeeperProxy.who()`); it was `c.players is not a function` on every prod character. Read-only by contract, and `refreshed` / `last_refreshed_ms` say how fresh the list is.
- A priestess sells NOTHING above level 2 until the character has done her school's DISCIPLE quest — say `disciple` to her from within FIVE squares, which is tighter than she can hear from. Four schools have one; Riija and Jala do not.

Money, merchants and supply — [`docs/m59-economy.md`](docs/m59-economy.md):

- "Buys anything" is usually a ROBBERY. Skivlat takes what you hand him and gives nothing back; selling is an allowlist.
- A smith does not buy mushrooms, and offering him one is a successful call that returns a silence.
- Exactly two merchants hold a real inventory and can run out — of stock and of shelf space.
- A bank balance is prose, sent once; a withdrawal states the amount handed over, not the new balance. There is no bank in Barloque.
- A character that cannot RECEIVE is nearly always full — read `pack.percent` and `pack.binding`, not `carrying`.
- `trade` lies in both directions. Use `supply`, which verifies the receiver actually holds the goods.
- A hand-over that completes the handshake and moves nothing is usually a malformed id list, not a full pack — the test is the TAG, not whether there is more than one.
- A cursed weapon can never be put down: wielding one is the only irreversible mistake here.
- A loadout is an OVERLAY — silence means the behaviour that was already there, and a named want is not satisfied by the family.
- A guild want is an END STATE, not an errand, which is what makes it safe to give to twenty-one characters.
- Four containers, four different rules, and only the pack has two ceilings.
- A trip that cannot fix the thing that opened it will run for ever, and every lap reports success.

Keepers, deaths and the numbers on the board — [`docs/m59-keeper.md`](docs/m59-keeper.md):

- A postmortem knows WHAT killed a character and usually not WHERE. Nobody died in an inn.
- "Was the keeper up" is the wrong question: it usually was, and 81% of the time it was BLIND.
- The keeper is a long-await machine; the 500ms watchdog is the only thing watching during one, and it interrupts rather than decides.
- A counter that lives on the keeper is not a rate — keepers restart about once a minute.
- Poison cannot kill, so sheltering in place is right ONLY while nothing can reach the spot. Two stacked poisons are ONE icon (the id is the spell's), and a tick is told from a bite by the poison's 10 s clock, never by the icon. Reached with no health to spare, the keeper takes the best exit — the logoff once more even in a spent healing session. Waldorf, 2026-11-19.
- "You suddenly feel a little tougher." is the only announcement of the only thing this fleet is for.
- A keeper earning nothing looks exactly like a healthy one; that is what `yieldCheck` is for, and it was off for a year because `purpose` was missing from a schema.
- A character can be spoken for, and the board has to say so — ask `isTakeable(committed)`, never `!committed`.
- A character a PERSON is playing reads live only while a watcher is attached to their connection (`piloted.live: true`; docs/m59-plan-tab.md "Live reads while you play"). A stock client or a direct launch leaves every read frozen at their login, and the read says `live: false` rather than looking current.
- A broker that lost a keeper port guesses one and commands whoever is there; two fleets on a machine is the working limit.
- A wedge broken by a cancel is re-issued by the next pass with the SAME inputs — 589 breaks in 93 minutes, then 18 minutes dying on one square. The arm now counts breaks at a place, `travel()` sidesteps before re-planning and gives up out loud at five, and a hurt body that cannot move swings instead.
- A RETREAT THAT WAS REFUSED IS NOT A RETREAT. `retreat_to_inn` is off, so `retreatToSafety` returns `{arrived:false}` having moved nothing, and five callers reported `progress()` for it — which also hides the body from every stall detector. Four deaths, the last at 0.0 squares per second with the decision correct on every pass.
- Nothing "travels closer on the next pass". `fight()` caps its own approach at 6 grid steps and returns `out_of_reach` past it, so a quarry 22 cells off is permanently unreachable; `closeOnQuarry` is the walk that promise was describing, and without a wall it is also the right one.
- A STALL NAMES ITS LEVER AND `null` IS ONE OF THE ANSWERS. `stallLever` is the whole map; blink is the only keeper-side one, the supervisor's restart is the only other, and it fixes a keeper-local stall and re-enters a deterministic one every 90s while the log reads `restarted`. A leverless reason repeating 20 times declares `STALL_NO_LEVER`, and that bounds the restart at two.

What to fight — [`docs/m59-combat.md`](docs/m59-combat.md):

- A creature's LEVEL is not how dangerous it is; `viDifficulty` is. A level-50 fungus beast is the safer fight.
- Faction soldiers are summoned by FLAGPOLES, are level 70–145 rather than 50, and are above the band for every character this fleet has ever had.
- Do not farm soldiers for armour — the spider and the orc are both better and both fightable.
- Heavy armour is worse here, but BARE is worse than all of it.
- The Graveyard of Tos generates nothing for 85 minutes in every two hours, and the clock is arithmetic on the wall clock.
- The engagement ceiling is a proportion with ONE home; `max_threat_over` is accepted and no longer consulted.

Movement — [`docs/m59-routing.md`](docs/m59-routing.md):

- **A COORDINATE NEEDS ITS SPACE AND AXIS ORDER.** MCP tools use named `col`/`row` fields, positional movement helpers use `(col,row)`, geometry/KOD grids use `(row,col)`, and the movement payload is serialized Y then X. Use `rNcM` or named fields in human-facing text and read [`docs/m59-coordinates.md`](docs/m59-coordinates.md) before changing a boundary; existing command and artifact encodings are compatibility contracts.
- **THE FINE GRID IS THE REALITY. A SQUARE IS A SUMMARY, AND ON INTERESTING GROUND IT IS A FALSE ONE.** Ask the coarse grid where the floor is and it answers per square; ask it about a ledge and it lies. `r40c52` in the Ancient Place is `walkable: true` with NO FLOOR AT ITS CENTRE — 21 of 49 sampled points inside it are standable and the middle is not one. `r38c30` is `walkable: false` and you jump onto it anyway, because the footing is a sliver. `r40c33` spans 3520 to 10880: the valley floor and the high ledge, one square, one number. Every movement decision that matters — where to stand, whether a step lands, whether a jump clears — has to be asked of the BSP at fine resolution. Three separate failures in one day came from forgetting it: a walker aimed at square centres stepped off the ledge after thirteen waypoints, a jump finder could not see `r40c33` → `r40c32` because both halves are one square, and a height profile read off single fine points swung ±7000 because one unit either side of a ledge edge is a different sector. Use squares to talk to humans and to index the bake; use fine coordinates when the rubber hits the road.
- A `go` exit whose destination room IS this room is a DOOR BETWEEN TWO HALVES OF ONE ROOM, and a room graph discards it as a self-loop. Eleven rooms have one; it is why travel to 41 said "no route".
- A body in the way is not a wall and not a clearance — the client tests the move's ENDPOINT, lets you end inside the zone while moving away, and SLIDES. Two spiders 25 apart are passable; a clearance model says they are not.
- "One square wide" is a fact about the coarse grid. The .roo under Twisted Wood's one-wide corridor is 82–110 fine units, not 64.
- Melee reach is a disc of radius 2–3 SQUARES, and fine coordinates do not exist to it.
- A logoff ghost and an item on the ground have NO collision — `MOVEON_YES` on the wire — and a body list that counts any object reads a mushroom as a crowd that never leaves.
- A one-square pipe is TWO lanes: keep to the right wall for your own direction of travel and two characters pass; both aim at the centre line and they stall nose to nose. `keepRightAim`, always on.
- A journey's retreat may be the EXIT: crossing breaks every attack, so the onward square is a wall of `kind: 'exit'`, and the mending happens at the first wall on the far side.
- IN A CROWD THE ONLY WALL IS THE EXIT. 57 of 89 road deaths on one day were characters that had STOPPED at a "wall" in a room of 9–18 monsters and stood there for minutes; the divert rule sent them there at the first scratch. At or above `travelStopMaxThreats` (6) a journey makes no stops and a retreat considers only the exit. And a wall we can walk back from is always eligible — "reaches the exit" is an addition, never the gate; redefining it as the gate told a character in the Cragged Mountains there were no walls.
- A safe wall is the two grids disagreeing — measurable, dose-responsive, and the same fact that fragments the routing view.
- A planned trip accepts the risk of a FIGHT — but no longer of a death. **Corrected 2026-08-21:** this line used to read "the way out of an attack during travel is always THROUGH", and a journey held the keeper inert to enforce it. That is how Cccc was walked out of a sanctuary at 27% health and eaten in twenty-two seconds. Walking through is still the answer to being *hit*; it is not the answer to being below the flee line, or to losing health faster than the road ends. See `travel_guard`.
- `ms_since_moved` is about the KEEPER, not the character, and reads as a stall during every errand.
- A stall detector that requires STILLNESS misses the commonest way to stand still: a two-square shuffle against a wall resets it on every sample. Ask the damage rate instead.
- A keeper whose event loop is BLOCKED is silent, and the server logs it out at 30 s. The keeper profiles itself: a `loop_stall` row carries `hot:` and `callers:`, and the callers half is the cause. The needle solver is on a 400 ms clock (`M59_NEEDLE_MS`) because it was 29 s in a crowded room.
- IN A KILLING ROOM THE CROSSING IS WALL TO WALL, AND ALL THE THINKING HAPPENS ON A WALL. In `SAFE_LEG_ROOMS` (Ukgoth, 599) `travel` walks legs of at most 14 steps between safe walls, inside the corridor baked tracks have walked, and re-plans only while standing on one (`m59-safelegs.mjs`); the stop is a plan of at most 150ms, never a wait. Before it, planning in that room (`sheltersAlong`, `threatsHere`) blocked the keeper loop 1.6-5.2s at a time, in the open. `m59-crossingtrial.mjs` is the measurement; docs/m59-routing.md "Safe-spot legs".
- `start_has_no_floor` usually means the position and the geometry are from DIFFERENT ROOMS, not that the map has a hole — 1,535 of 2,361 hop failures in one window, mostly leaving a 10x13 room with every square walkable. It is `position_outside_room_geometry` when the coordinates are off the map.

Boards, the compendium and the planner — [`docs/m59-boards.md`](docs/m59-boards.md):

- Six boards share one tab bar in `m59-page-chrome.mjs`; a seventh written by hand is invisible from whichever copy nobody edited.
- A bank balance leaves a trace and a purse does not, so a column of dashes means no sample, not a broke fleet.
- The planner is the only page that can WRITE, and it shares its stat pane with the `/stats` board rather than copying it.

Guilds — [`docs/m59-guilds.md`](docs/m59-guilds.md):

- A guild command you lack the bit for is refused by TOTAL SILENCE. Check the bitmask the server handed you, before the send.
- Lieutenant is capped at 2 and lord is uncapped, so spread to lord; the refusal goes to the promoter and is invisible from the member's side.
- An invitation is an object in the invitee's pack that dies if either of them walks, and an inviter may hold only one.

## ANY ORDER YOU GIVE THE FLEET GOES THROUGH FLEETSCRIPT. Do not write a script.

```bash
node tools/fleetscripts/come-home.mjs          # the shape: declare the errand, run it
node tools/m59-fleetscript-test.mjs            # 100, offline, ~80s
node tools/m59-learnskill-test.mjs             # 21, offline — the CAPABILITY, end to end
node tools/m59-learnskill-test.mjs --live --agent t4 --skill punch \
     --teacher-room 106 --teacher Rook --price 500 --home 39
```

**The second one is the demo: cross the world, spend money at a stranger, and prove the
character is different afterwards.** The other suite pins the GUARANTEES one case per
incident; this one pins the longest causal chain the repository can execute, and it is
deliberately outside the standard offline list because the half worth having is `--live`,
which walks a real body and spends real shillings.

**And it answers "what is food" so your script does not have to.** `splitFood(pack(agent))`
returns `{food, other, meals, kinds, vigor}`, `foodIn`/`nonFoodIn` are the halves on their
own, and `FOOD_KEEP` is a keep list for `sell`, `vault` and `drop_all`. All of it reads the
game's own Food class tree, which is the point: a hand-written list of foods has now been
wrong in FOUR places in this repository, and the same item each time. `spider eye` is one of
the seven things the Duke's tables hand out, nutrition 9 like a slice of pork — it was filed
as sellable stock by `smartloot` and shed by two keep lists, with six hundred of them in the
fleet's packs. Note the shape of the near miss too: an entry of `mushroom` holds all five of
this world's mushrooms and only two are edible, so `FOOD_KEEP` names the two exactly.

Move some characters, buy something, fetch somebody out of a hole — **declare it as a
`fleetScript` and let it compile the safeties in.** Not because a hand-written script
cannot work, but because the record is that it does not: five ad-hoc scripts drove this
fleet in one day and each got a *different* subset of the same mandatory concerns wrong.

The point is not that the traps are undocumented. **They are all documented, in this file,
and they were still walked into** — a rule you have to remember is a rule you forget at
02:00 with a character dying. So they live in
[`tools/m59-fleetscript.mjs`](tools/m59-fleetscript.mjs) as guarantees that **refuse before
anything walks**: one driver per fleet, the body held, a health floor on every journey,
waits sized from the journey's own p90, travel issued once and never re-issued while
walking, results read back from the world, the bot's lease taken, and a known trap room
refused outright.

**AND EVERY RUN STARTS FROM THE WORLD AS IT IS (`liveStart`, 2026-11-01).** Before the lock,
per character, the broker is asked: a body a PERSON is piloting is refused, naming the client
pid and how long it has been held, unless the script declares `codeKick: true` (or the
invocation says `codeKick=true`), in which case the claim is released, the keeper is waited back
into the world and the pilot state is READ AGAIN before step 0; a body another LIVE job on the
board holds is refused, naming the job, script and owner pid; a job whose owner is gone (pid dead,
or alive with a different start time, which is pid reuse) is taken over at once with its movement
cancelled first and its row retired. Then each body's room is read with `look` into
`state.startRoom`, and `steps(agent, state)` is built from it. Never plan a leg from the `fleet`
row: for a character a person has been playing, it is where the body stood BEFORE they took it.
That is how Piggy was walked off the island from 2143 while his row still said 537. `legFor` and
`liveRoom` (exported by the fleetscript module, `tools/m59-livestart.mjs`) decide legs from live
state; `substrate/fleetscripts/island-move-in.mjs` on prod is the worked example.

**AND A STEP MAY LEARN ITS ARGUMENT FROM AN EARLIER STEP, BECAUSE SOMETIMES THE SERVER PICKS.**
`walk`, `say` and `fight` take a function of the run state as well as a value — the same shape
`bank`'s `amount` has always had. It exists for the errands where the game names the destination
and names it once: a disciple quest rolls one monster of three, or one NPC of three to five, and
says so in a single private line that is never repeated. A run-time `walk` destination must ALSO
pass `{ candidates: [...] }` naming every room it could choose, because `Number(aFunction)` is
`NaN` and the trap check would otherwise wave it through while looking as though it had checked
it. `tools/fleetscripts/disciple-quest.mjs` is the worked example.

**Two of those are the ones a hand-written script always misses.**

- **`busy` does not stop the keeper, and it does not stop a bot.** `busy` is broker-side.
  The thing holding the socket is the keeper process, and a DUM bot re-decides about every
  thirty seconds — so an order given without a lease is quietly overwritten and you watch
  a character do the opposite of what you asked while every call reports success.
  `commander_claim` takes work, movement and economy off the keeper and leaves identity,
  mortality, survival and recovery with it. FleetScript does this for every agent.

- **A claim takes the FACULTIES, not the BODY.** A journey already in flight is a *job*,
  and it keeps running through a successful claim: every travel you then issue comes back
  `"<agent> is busy: walk to …"`. Measured 2026-09-04 — three characters stranded in
  Ukgoth, the claim granting movement every eight seconds for six minutes, all three still
  walking the castle patrol's route. `holdKeeper` now cancels the journey right after
  claiming, and that single call was the difference between "refused: is busy" every round
  and all three accepting the new destination.

**When a fleet operation goes wrong for a reason this file already covered, the fix is a
new guarantee in `m59-fleetscript.mjs`, not another paragraph here.** That is the entry
criterion for the list: every guarantee in it is a mistake somebody made twice. Add the
check, add its test, and name the incident in the comment — a refusal that cannot say why
it fired gets deleted by the next person in a hurry.

**THE LIST HAS TO CHURN.** Each entry in `UNSAFE_GUARANTEES` carries `since` and `incident`,
and `guarantees` in the REPL prints them oldest first. That is not decoration: it makes the
entry criterion checkable and, more usefully, makes the ABSENCE of new entries visible. If
the same class of bug keeps happening and the list is not growing, **the loop is broken, and
that is the finding rather than the bug.**

**AND IT IS NOT A WALL — `unsafe` IS THE ESCAPE HATCH.** People who did not write these
rules have to be able to drive this fleet, and some errands genuinely need the thing a
guarantee forbids: a rescue walks into a known trap on purpose. So, shaped like Rust's:

```js
export const script = {
  name: 'rescue-from-ukgoth',
  unsafe: { reason: 'Going into 599 on purpose to pull a stranded character out.',
            waives: ['trapCheck'] },
  ...
}
```

It turns off the guarantees you **name** and leaves the rest running; `waives: ['*']` is the
total waiver and is deliberately ugly to type. A **reason is mandatory** and is enforced at
LOAD time, so a malformed waiver surfaces on `list` rather than with a character already
walking — "I know about the trap" and "I forgot" have to look different on the page. Every
run prints a banner naming what is off and what is still on, and `unsafe` in the REPL
enumerates every waiver in the fleet: an escape hatch nobody can count is just a hole.

`KNOWN_TRAPS` is the same idea for geography. A collision map cannot see a lock, so a room
that cannot be left by any route the bake knows is learned by stranding somebody in it —
room 599 (Ukgoth) is the first entry, and `{ allowTraps: true }` is how a rescue says out
loud that it is going in on purpose.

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

- **Never call the `leave` tool** on a fleet anyone cares about. It drops the
  roster, and the roster is the only record of the account passwords.

- **`substrate/fleet-accounts.json` is the only copy of the passwords** for
  characters `m59-makefleet.mjs` created. It is gitignored. Never commit it,
  never print its contents into a shared transcript, and never delete it.

- **`[Channel] Flush` defaults to `No`**, and with it off every server log stays
  at 0 bytes for ever. This looks exactly like a hook not firing. The container
  turns it on; a native build may not have.

- **Hunt bands are scaled by level, and the ceiling is not a safety net.**
  `floor(level/2)` when armed, `floor(level/4)` when unarmed. Ceiling = level + band.
  A lv21 character has ceiling 31, so lv30 giant rats are "in band" — but they are
  still too tough, and each death drops max HP by 1–2, starting a death spiral.
  Baby spiders (lv25) in the Deep Woods (rooms 534, 535, 545, 554, 568, 574, 575,
  593, 603) are the safe target for lv20–24. Giant rats (lv30) in the Sewers
  (room 377/600) are the target for lv25+. `nearestHuntRoom` uses the engagement
  ceiling, so a character in the Sewers sees giant rats as in-band even when
  over-level. If a character is losing HP over successive passes, route them to
  a weaker-mob room or an inn — do not raise the ceiling. See
  `docs/GOAP-HANDOFF.md` § "Scaled hunt bands" for the full table.

## LENDING CHARACTERS OVER THE INTERNET WITHOUT LENDING THE PASSWORD

There is no resume verb and no transferable session — `SynchedAcceptLogin` is the whole of
authentication and re-checks the password on every TCP connect, and the MD5 on the wire IS
the credential. So what moves is **authority**: the broker stays here holding the roster
and the sockets, and somebody else drives part of it through a door that can be shut.

```bash
node tools/m59-handoff.mjs mint --to "a guildmate" --agents t1,t2 --for 4h   # owner
node tools/m59-lend.mjs --port 8931                                          # owner, behind a tunnel
node tools/m59-mcp-attach.mjs --host <tunnel> --port 8931 --token m59g_...   # borrower
```

**A grant is FULL CONTROL by default** (`--safe` withholds the irreversible verbs), the
token is never stored, `fleet` comes back filtered to the granted characters, and
**there is no TLS** — put it behind a VPN or an SSH tunnel.
[`docs/m59-operations.md`](docs/m59-operations.md) has the argument for each of those.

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

All three obey the same four rules, and [`docs/m59-policy.md`](docs/m59-policy.md) argues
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

## Working in this repository

- **BEFORE YOU WRITE A TOOL, ASK WHETHER IT IS ALREADY HERE.**
  `node tools/m59-index.mjs --find <word>`, or read [`tools/INDEX.md`](tools/INDEX.md).
  This directory went from 151 tools to 589 in twenty-four days with no index, and the cost
  is not disk — it is that the answer to "does this exist?" was unavailable, so it got
  written again. On 2026-09-05 a review was about to recommend building "one command that
  prints the whole operational picture" when `m59-status.mjs` already did exactly that, and
  `m59-fleet-repl.mjs` — a REPL that runs any fleetscript by name, with `dry` — had been
  rescued off the prod branch the day before and appeared in this file zero times. The index
  is GENERATED from the header comment every tool already has, so it cannot drift.
  `node tools/m59-index.mjs` rewrites it; `--check` fails a stale one.

- **AN OBJECT ID IS A TEMPORARY HANDLE, NOT A NAME. DO NOT TRUST ONE, ANYWHERE.**
  Every id the server hands out — an item, a room, a monster, a player — names a *handle to a
  thing* rather than the thing. Operator, 2026-09-12: *"object IDs are better thought of as
  temporary handles. They don't even survive a system save."* Four separate ways this has cost
  us, and they fail in four different directions:

  **They are RENUMBERED on every system save**, alongside garbage collection. `c.room.id` is a
  live object id, so a post-mortem keyed on `1589` becomes unreadable the moment the server
  saves: an audit of stall decisions came back grouped as `{6: 29, 1581: 5, 1589: 12}`, which
  names no room anybody can go and look at. Use `world.room.num` — the map's own number, which
  does not move.

  **They are COMPARED, and a renumbering reads as movement.** `prev.room === last.room` is half
  the "has this character moved" test, so a mid-session renumber makes one room look like two,
  which silently resets the wedge detector — the same shape as the stillness bug that killed
  Cccc, arriving by a different door.

  **They RECYCLE within hours.** Measured over three days, 23% of stored ids named a DIFFERENT
  object by the end. A stale id does not merely fail to resolve; it can resolve to somebody
  else's property, which is worse than an error and looks exactly like success.

  **And a reply can carry the WRONG id in its own `id` field.** Measured on prod 2026-09-12,
  three rounds of `look_at` against one character's own pack:

      round 1:  ok 8325->8325      ok 8268->8268      ok 8334->8334
      round 2:  MISMATCH 8325->8334   ok 8268->8268   ok 8334->8334
      round 3:  ok 8325->8325      MISMATCH 8268->8325   ok 8334->8334

  Each mismatch returned the object the PREVIOUS call ended on — a request/reply correlation
  race, reproduced independently by two sessions with different items. Two calls in nine, and a
  single call looks perfectly fine. Anything that reads a description and does not re-check the
  id it got back is reading another item.

  **AND SOME IDS ARE NOT IDS AT ALL.** On the keeper-backed path — which is every character on
  prod — `equipment` does not report the server's ids. It REBUILDS the equipped list from names
  alone and synthesises an id as a negative counter — `m59-broker.mjs`, `KeeperProxy`'s
  `equipment()`: `equipped: (s.equipment ?? []).map((name, i) => ({ id: -1 - i, ... }))`.
  (CITE THE SYMBOL, NOT THE LINE. Two sessions cited this same code as `:1892` and `:1897` and
  both were right — one read the trunk checkout, one read prod-deploy, and the checkouts had
  diverged. A kod citation is stable because a report pins `repo_commit`; a harness-to-harness
  line number is pinned to nothing and rots the moment two trees differ, which is always. A
  symbol survives a rebase.) Measured live
  2026-09-12: every equipped item on prod answers `id: -1`. A negative id is an ARRAY INDEX
  wearing an id's field name, so handing one to another tool addresses nothing — and it reads
  back perfectly, because it is a number in a field called `id`. Treat a negative id as a
  refusal to answer, never as an answer.

  **So: prefer a name to an id, re-read before you act, and check the id that comes back.** A
  room is `world.room.num`; a character is its name; an item is a row re-read from `inventory`
  immediately before use. And an id resolved BEFORE the thing exists names nothing at all —
  `act` freezes its arguments when a fleetscript's step list is compiled, so a shilling stack
  id resolved before the withdrawal leg is a reference to an object that does not yet exist.
  That is what `verify` is for: it is handed `call` at RUN time.

- **ADDING A FIELD TO A PAYLOAD IS A THREE-FILE CHANGE, BECAUSE `KeeperProxy` REBUILDS
  RATHER THAN SERIALIZES.** Two places turn a client object into a tool's reply — the
  broker's own serializer and `m59-keeper-process.mjs` — and a third, `KeeperProxy` in
  `m59-broker.mjs`, RECONSTRUCTS a client object out of the keeper's `/state` snapshot by
  naming each field explicitly. Anything not named there is dropped, silently.

  **Every character on prod is keeper-backed, so that rebuild is the path `inventory`,
  `status`, `equipment` and `abilities` actually take for all twenty-three of them.** A
  field added to the two serializers and not to the rebuild is therefore live in the two
  places nothing reads and absent from the one place everything does. 2026-09-12: `rarity`
  — the grade that says an item is unidentified — was added to both serializers, and
  `m59-reveal.mjs sweep` answered "nothing in the fleet reads unidentified" while the
  keeper's own `/state`, read thirty seconds earlier, showed an unidentified wand and mace
  in Rizzo's pack. The comment directly above the rebuild already states the invariant —
  *"every reader downstream is written against a real client object and must not be able to
  tell which side produced it"* — and the field list under it had not kept up with it.

  So: **verify a new field through the BROKER on a keeper-backed character, never only
  through the keeper.** Reading it back from `/state` proves the half that was never in
  doubt. This is the same family as [`status` having two shapes](docs/m59-keeper.md) and as
  an object id that names a different object: a value that looks present and is not.

- **A TOLERANCE CARRIES ITS UNIT TOO, AND A TOLERANCE LARGER THAN THE DISTANCE IS A REQUEST
  SATISFIED BY DOING NOTHING.** `arrive_within` is in KOD units — 64 to a square — so the
  broker's own schema default of **40 is 640 CLIENT units, two thirds of a square**, and the
  schema says so in as many words. What makes it a trap is that omitting a parameter is the
  commonest thing a caller does, and on a ledge, a jump take-off or a fine rail, two thirds of a
  square is the difference between the route and the drop.

  **Measured 2026-09-12 on a fine rail.** A 93-client-unit aim passed with `arrive_within: 8`
  (128 client units) produced **sixteen consecutive legs of `arrived: true` with the body
  stationary**, 96% of travel wasted and 64 revisited points. Independently, in the same
  session's step capture, **5 of 76 legs report `arrived: true` having moved less than one
  square**. The mover is behaving correctly throughout: it was asked for something it had
  already achieved.

  This is the SECOND instance of a shape already written down — `walk_to`'s fallback once had a
  1.5-square tolerance, so stepping one square out to cross an edge reported arrived with zero
  steps. Two instances make it a class rather than a bug: **scale the tolerance to the leg**, or
  a short final approach does nothing and says it worked.

  **The fleetscript constants are a hazard rather than a demonstrated defect, and the
  distinction is worth keeping.** `m59-fleetscript.mjs` passes `arriveWithin ?? 6` (96 client)
  and `?? 3` (48), and `m59-fineclimb.mjs` a constant 6. For a square-to-square walk the target
  is about 1024 client units away, so those are a tenth of the distance and fine. They bite only
  where the approach is shorter than the tolerance, and nobody has shown that fleetscript walks
  that short. The acute instance was a caller passing 8 against a 93-unit aim.

  **The durable fix is a refusal, not this paragraph.** A walk whose tolerance exceeds its own
  distance should say so before it sends — which is a guarantee in `m59-fleetscript.mjs`, per
  this file's own rule that a repeated operational failure becomes a check rather than another
  note. It is unwritten because that file was being edited by several sessions the night this
  was found, and a core-file conflict costs more than the fix saves. Worth doing when the tree
  is quiet.

- **A COORDINATE CARRIES ITS UNIT. THERE ARE THREE SPACES AND `FINENESS` NAMES TWO OF THEM.**
  `FINENESS` is **64** in kod (`blakston.khd:1163`) and **1024** in the client
  (`clientd3d/drawdefs.h:42`) — the same identifier, 16x apart. The wire also subtracts one
  whole square, and sends **row first**, which the client stores as **y**: `row` IS `y` and
  `col` IS `x` (`clientd3d/server.c:176`). Use [`tools/m59-coords.mjs`](tools/m59-coords.mjs)
  — `squareCentre`, `protocolPoint`, `clientPoint`, `asClient`, and
  `expectUnit(p, 'client', where)` at every boundary. A bare number is refused, because a
  number cannot say whether it is 1, 64 or 1024 to the square. What it cost without this:
  `9fb1ad3`, kod PROTOCOL units fed to `floorBaseAtClient`, which wants CLIENT ones; and
  `abec3ac`, a declared jump that aimed at `col*64+32` — the square CENTRE — when the entire
  point of declaring it was to land somewhere specific. The arithmetic was never wrong.

- **THE SERVER IS TWO-DIMENSIONAL. HEIGHT IS OURS.** `CanMoveInRoomFine`
  (`blakserv/roomdata.c:235`) tests `ROOM_FLAG_WALKABLE` and a 2D `monster_grid`, and takes
  no z at all. Every height rule — `GetFloorBase`, falling, and the 24-unit step limit at
  `clientd3d/move.c:55` — exists **only in the client**, and we are the client. Two
  consequences that look unrelated and are the same sentence: **monster collision is
  height-agnostic**, so a body ten feet below a ledge still blocks a walk across it; and
  nothing upstream will ever stop us walking up a cliff. When a plan is refused for a reason
  that makes no three-dimensional sense, you have asked a 2D authority a 3D question.

- **PROD IS A VERSIONED DEPLOY OF MAIN, AND IS NEVER AHEAD OF IT.** `C:\code\m59-lab\prod-deploy`
  is a **git worktree** of this repository, checked out **detached at a `deploy-YYYY-MM-DD` tag**.
  Work lands on `main`; when it is worth shipping, cut another tag and move the worktree onto it.
  Rolling back is checking out the previous tag.

  ```bash
  node tools/m59-deploy.mjs --verify   # exit 1 on drift. For CI and for cron.
  node tools/m59-deploy.mjs --cut      # tag the trunk and print the two lines that ship it
  ```

  **Never check a branch out in the prod worktree.** The worktree was always shared — the objects
  were never in a separate repository — but a long-lived *branch* sitting in it is an invitation to
  commit there, and main then has no reason to merge it. That is the whole mechanism. On 2026-09-05
  prod was **fourteen commits and thousands of lines ahead** of main on `deploy-2026-09-02`,
  having already been rescued once (`f732112`, "adopt the five tools that only existed on the prod
  deploy branch"), and `Merge … 'origin/max-efficiency' into deploy-2026-09-02` appears **nine
  times** — it was not a deploy, it was an integration branch. The merge that reconciled the
  previous round silently deleted four lease guards.

  A tag cannot be committed to. `deploy-2026-09-02` and `max-efficiency` are both retired.

  **Runtime state under `substrate/` is not drift** — the fleet rewrites its own learning
  continuously and `--verify` exempts modified `substrate/*.json`. Untracked files still count
  everywhere: a `.superseded-handcopy` in production is exactly what this catches.

- **A claim that contradicts what is already written down needs a reproduction before
  anything is decided on it.** The bar is two things at once: the claim cuts against this
  file, the kod or the extracted indexes, **and** something is about to be decided on it.
  Then measure the thing that must change if the claim is true — the purse before and after
  each call, not the wording of one response — and **repeat the call**, because "it stopped
  after one" and "I only asked once" produce identical evidence. The worked example, and
  why prod cannot answer this kind of question at all (the fleet is being driven, so the
  subject walks away mid-experiment), is in
  [`docs/m59-economy.md`](docs/m59-economy.md#the-reproduction-that-settled-it).

- **A COMMIT THAT CHANGES HOW THE FLEET MOVES CARRIES `#movement` IN ITS MESSAGE.** The
  ledgers are keyed on that tag, so evidence recorded before it resets rather than being
  averaged in for ever. What it cost to not have this: Ukgoth's north door read
  `refused 182, crossings 0` — a boundary never once crossed — on a day it was crossing in
  three seconds six times out of six, and the tactics ledger answered "27% of crossings ride
  a rail" over five days against 48.5% over the last ninety minutes, because a third of the
  file was a bug fixed days earlier. **A counter that cannot come down is not a measurement,
  it is a monument.** No clock fixes that — a fortnight of quiet evidence is still good and
  four-hour-old evidence is worthless if the mover was rewritten in between; the clock does
  not know what changed and the commit does. Uncommitted movement code is its own epoch, so
  the half nobody has to remember works on its own. `node tools/m59-epoch.mjs` says which
  epoch is in play and which commit declared it, and **`npm run test:movement` is the dozen
  offline suites such a commit has to clear** — it baselines the already-red ones BY ASSERTION
  NAME rather than by count, so a new failure is caught even when the total is unchanged; the standard, and how to add a domain, is
  in [`docs/m59-evidence.md`](docs/m59-evidence.md).

- **The private server is on `127.0.0.1:15959`, not 5959.** It is a native Windows
  `blakserv.exe`, its admin port moves with it (19998), and `docker ps` reports nothing
  because there is no container. A bare port check against 5959 returns `ECONNREFUSED`
  and reads exactly like "the server is down" — which is what the parent repository's
  notes still say, and it is wrong. Check the listening port of the running process
  before concluding anything is down.

- Every tool in `tools/` is standalone `.mjs`, zero dependencies, run with
  `node tools/<name>.mjs`. Only the chat responder needs `npm install`.
- `M59_ROOT` points at the Meridian 59 source tree. The compendium's citations
  and the Python analysis scripts both read it.
- **The offline tests are safe to run any time** — they open no socket and touch no
  roster. `node tools/m59-safespot-test.mjs`, `m59-which-test` (the gate that decides
  which fleet everything else acts on), `m59-chat-test`, `m59-collision-test`,
  `m59-routing-test`, `m59-impossible-test`, `m59-guild-test`, `m59-loadout-test`,
  `m59-supply-test` (the two-sided hand-over, against fakes of both kinds of session) and two
  dozen more; [`docs/m59-tests.md`](docs/m59-tests.md) lists every one with its assertion
  count and **what it pins**, which is the part worth reading before you change the code it
  guards. The rest need a live server — `m59-autopilot-test`, `m59-skills-test` and
  `m59-coop-test` want a broker on 8899 and fail with `ECONNREFUSED` without one, which is
  not a regression.
- **Do not `import` `m59-broker.mjs` to check it.** Importing runs it: it tries to
  take the fleet lock and start rejoin timers. `node --check tools/m59-broker.mjs`
  is the syntax check. `m59-supervise.mjs` had the same problem and now guards its
  main loop on being the entry point, so it can be imported for its pure helpers.
- The compendium's sprites are not committed. `python tools/pull-client-assets.py`
  decodes them from a local client. Do not commit `compendium/assets/img/`.
- Do not commit anything a running fleet writes — `fleet-state.json`,
  `history/`, `recordings/`, `commissions/`. The `.gitignore` already covers
  them; do not add exceptions.
