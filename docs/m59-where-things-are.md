# Where things are — the long form

The routing table that the root `CLAUDE.md` carried until 2026-12-08, verbatim: one row per
feature, with the section anchor each one points at. The root now carries a short table that
links every destination below; this is the version with the anchors. Add a row here freely —
this file is read on purpose, not loaded on every turn.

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
| read FACTION POWER STANDINGS (/faction Court standings), or change whether characters ASK the court rumour NPCs and lieges (`faction_ask`, `substrate/faction-ask-<fleet>.json`, `node tools/m59-faction-ask.mjs`) | [`docs/m59-economy.md`](docs/m59-economy.md#faction-standings--asking-the-court), `tools/m59-faction-ask.mjs` |
| parse a packet, read a stat, trust a reply, or hit a player | [`docs/m59-protocol-traps.md`](docs/m59-protocol-traps.md) |
| touch a board, the compendium or the planner | [`docs/m59-boards.md`](docs/m59-boards.md) |
| launch or change the DebugClient (the patched client L starts), or its DUM / MANAGE tabs | [`docs/m59-debugclient.md`](docs/m59-debugclient.md), then [`docs/m59-plan-tab.md`](docs/m59-plan-tab.md) for MANAGE |
| give a FleetScript param a picker in the MANAGE tab (`type: 'merchant'`, `'item'`, `'room'`, `'script'`...) | [`docs/m59-plan-tab.md`](docs/m59-plan-tab.md#managing-fleetscripts) |
| show or order a character whoever plays it: the row while a person plays, orders to a person, the switch file (`possession-<fleet>.json`) | [`docs/m59-possession.md`](docs/m59-possession.md), [`docs/m59-person-orders.md`](docs/m59-person-orders.md) |
| let a friend or your Steam Deck play a character (the gate, `L` on another computer) | [`docs/m59-friend-play.md`](docs/m59-friend-play.md) |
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
| which PRISM is bound where and who holds it (one record per prism, across saves; `node tools/m59-prisms.mjs --fleet prod [--refresh --apply]`) | [`docs/m59-shadow-rift.md#which-prism-is-where--the-prism-registry`](docs/m59-shadow-rift.md#which-prism-is-where--the-prism-registry), `tools/m59-prism-registry.mjs` |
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
