# The boards and the planner

`/practice` and `/couriers` show spell progress, explicit-target ETAs, courier
timing percentiles and quiet/PvP-hit lap history. See
[fleet operations boards](m59-fleet-insights.md) for metric definitions and coverage.

`/arrivals` compares fleet arrival P90s using inspected current resources or
explicit what-if assumptions. See [arrival estimates](m59-arrivals.md) for
evidence limits, whole-route simulation and the matching travel selector.

Split out of [`CLAUDE.md`](../CLAUDE.md). What each page can honestly answer, and which of them can write.

`/maximums` asks what the fleet can cast **between all of its characters**: every teachable
spell, every potion Distill can make, and every prism (multicast) spell with at least three
casters. Known comes from `substrate/abilities/`, planned from the loadouts expanded by
`plannedAbilities()`, and **a plan is only ever half a box**. A potion needs ONE character
holding both Distill and the spell, because Distill reads the caster's own ability in it.
Which spells bottle and which need a prism are `potion` / `multicast` in
`substrate/m59-spells.json`, compiled from kod by `m59-spells.mjs build`.
`m59-maximums-test.mjs` (21) pins it.

`/nodes` (also `/nodes.json`, or `?format=json`) shows which mana nodes each fleet character is
**recorded** as having melded: the seven basic nodes (Ukgoth, Seafarer's Peak, USOS, Ancient,
Castle Victoria, Icky Cave, Badlands) first, then every other KOD stone, with max HP, max mana and
a highlight on anyone over 65 HP still missing a basic node. It reads `substrate/node-memory/`
through `m59-node-memory.mjs`, and keeps three states apart: melded, known absent, and `?` —
**nothing recorded is not "not melded"**. Recording happens at the wire: every keeper's
`Session` passes each server message to `m59-node-record.mjs`, which turns a meld or "already
bonded" sentence heard in a stone's room into a node-memory observation, so every errand and a
hand-typed `activate` are all covered. `m59-node-backfill.mjs` (dry by default, `--write`)
imports old node-tour receipts and the September `mananodes/` records. `m59-nodes-test.mjs` (42)
pins the hook, the backfill and the board.

- **THERE ARE SIX BOARDS AND ONE TAB BAR, AND A PURSE HAS NO RECORD BUT THE SAMPLE.**
  `/` (fleet), `/deaths`, `/tougher`, `/economy`, `/skills` and `/stats`, all on the
  dashboard port (8902 — the MCP port serves only the fleet page). The nav, the stylesheet
  and the inlined treemap live in **`m59-page-chrome.mjs`**: a new board is one line in
  `TABS`, and it is one line because six hand-written copies of a tab list means the seventh
  board is invisible from whichever copy nobody remembered to edit. That had already
  happened once — the fleet page and the deaths page carried two separate copies.

- **EVERY BOARD CAN BE ASKED ABOUT ONE CHARACTER, AND EVERY FLEETMATE'S NAME IS A LINK.**
  Operator, 2026-11-04. One script, `m59-page-filter.mjs`, shipped inside `NAV()` so a board
  that has the tab bar has it too — including boards not written yet. It puts a filter bar
  (free text + a picker of the fleetmates that table mentions) on every table of 4+ rows,
  list/log of 8+, and card grid keyed by character; links every roster name to
  `/hero/<name>` (names from `/fleet-names.json`, the roster only, never a stranger); and
  honours **`?who=<name>`**, which the tab bar carries from page to page and a picker at its
  end sets. The broker also narrows the DATA for `?who=` on the boards whose cards and
  charts are per character (deaths, tougher, skills, travel, stats, economy, inventory,
  maximums, factions) via `narrowToWho`, so totals agree with the rows. **`/pvp` is
  deliberately not narrowed server-side**: `pvpReport` uses the roster to decide who is
  OURS, and a roster of one files every other fleetmate as an enemy. A table that should
  not get a bar carries `data-nofilter`; a text that should not be linked, `data-nolink`.

  `/hero/<name>` is a tabbed page: the character's own tabs (overview, pack, abilities, log,
  play) and one tab per board, each the board ITSELF framed as `?who=<name>&embed=1` and
  loaded on first open — not a second rendering, which would disagree with its source the
  first time either changed. In a frame the script hides the chrome, reports its height to
  the parent, and sends links to other pages to the top window. Only the own tabs refresh
  (every 20s, while visible); a meta refresh would re-run every framed board.

  What each board can answer is decided by whether the quantity leaves a trace.
  **A bank balance does** — a banker says it aloud and `substrate/banks/` catches it — so
  `/economy` can report it with the broker down. **A purse and a pack do not.** Nothing
  announces an inventory, so their only record is the ledger sample, `recordSample` writes
  them, and a purse column full of dashes means the broker predates that code rather than
  that the fleet is broke. `/economy` is therefore the ONE board that asks the running
  fleet: the broker passes live rows in and they win, and the record answers when nothing
  is running. Reagents have a third source — every `cast` and `cast_declined` event states
  the caster's stock — and the row says which of the three it got, because a two-hour-old
  figure and a live one must not render identically.

  **A PRISM SAYS HOW MANY SIDES IT HAS** (operator, 2026-12-22): `/inventory` prints
  "prism (3-sided)", "prism (5-sided) x2". Every prism is named "prism"; the count is only in its
  LOOK text, so the broker's prism sweep (every 30s, `M59_PRISM_SWEEP_MS`, two looks a tick, never
  through a piloted character or mid-save) looks at each unread one once and keeps the answer per
  (character, object id) in memory, dropped on a save after the read, on the prism leaving that
  pack, or after 12h. The fleet row's `pack_items` groups prisms by it (`label`, `sides`); a plain
  "prism" means not read yet. The /hero pack tab shows the count too. `m59-prism-sides.mjs`,
  pinned by `m59-prism-sides-test.mjs`. **Which prism is bound where** is the "Prisms" table below
  the packs, from the prism registry (`m59-prism-registry.mjs`, `node tools/m59-prisms.mjs`;
  [shadow rift doc](m59-shadow-rift.md#which-prism-is-where--the-prism-registry)).

  **TWO BANKS, AND `/economy` SAYS WHICH.** Ko'catan's Hungry Vaults (room 2005, account
  `kocatan`) are a separate account from the one Jasper and Tos share
  (`jasper-tos-barloque`): an island deposit cannot be drawn on the mainland. The bank column
  used to sum both without saying so. It now has a toggle in the URL — `?view=mainland` (the
  default, the page as it was built), `?view=island` (Ko'catan only) and `?view=combined`
  (both, each with its own age, and their sum) — with every view's total in a line under it.
  A balance is the newer of the bank book and the `cash.accounts` copy on a
  `town_trip_completed` ledger row; "no island sample" means nobody has heard Huital
  ko'Nosak speak to that character, never a balance of zero. `worth, all in` stays purse plus
  every account in every view. `m59-economy-island-test.mjs` (55) pins it.

  `/skills` reads `substrate/abilities/`, which exists because the numbers are PUSHED.
  **Read it for the atrophy**, which is the half nothing else would show: over a week the
  fleet gained 1846 points and lost 1558, with `relay` and `blink` losing hundreds and
  gaining nothing. The page never nets the two, because a fleet gaining 40 and losing 38
  is standing still and one number cannot say so.

  **`/stats` IS THE ONE BOARD WITH NO CLOCK ON IT, AND IT GROUPS RATHER THAN LISTS.**
  Attributes are fixed at creation and never move, so unlike a purse or a bank balance a
  reading of them cannot go stale — it reads `substrate/sheets/` and needs nothing live,
  carries no freshness pill, and takes no `?hours=`. It draws the client's own stats screen,
  read-only, one pane per **set of attributes** with every character rolled that way beside
  it: twenty-one characters here are **four builds** — 8, 5, 4 and 4 — and that shape is the
  finding, because it says how many bets this fleet has actually placed and a row-per-character
  table hid it behind a wall of repeated numbers. Two things it refuses to flatten. **A sheet
  with no attributes is not a build**: it is named apart, because `create automated` really
  does roll zeroes and "nobody has read this" must not render as "it rolled nothing". And
  **the tallest bar is not what a build is for** — every character in this fleet was rolled
  with 50 stamina, so stamina is the tallest bar in three of the four and distinguishes none
  of them; an attribute every build shares is stated once above the panes (one ceiling of 151
  for the whole fleet, which is why nine characters being stuck is a fleet-wide fact) and left
  out of the per-build line, where what remains is the attributes that build holds the fleet's
  best of. One build here leads in nothing at all, and no pane on its own could say so.

  The pane itself is **`compendium/tools/statpane.mjs`** — the same file the planner draws
  from, imported in node and inlined into `assets/statpane.js` + `assets/statpane.css` for the
  browser. Both panes therefore agree on the six stats, their order, the CSS and the three
  derived numbers (`101 + stamina`, `1700 + might*20`, points spent). The board's copy has no
  slider and no hatching, deliberately: attributes cannot move, so a bar you could drag would
  be offering a re-roll, which is the planner's job and not a board's.

- **THE PLANNER IS THE ONLY PAGE IN THE COMPENDIUM THAT CAN WRITE, and it looks like the
  game because it is editing the game's own four screens.** `compendium/planner/` rebuilds
  the client's right-hand panel — inventory, spells, skills, stats, same order, same stat
  bars, same stack counts in the corner of each cell — and everything in it is editable.
  It deliberately ignores the site's light/dark theme: the point is that it looks like the
  thing next to it on the desktop.

  `node tools/m59-planner-data.mjs` writes `compendium/data/planner.json`, which is what it
  reads: 22 skills with their requisite stat and level, 150 spells with school and level,
  202 items with weight, value and sprite, and the constants `PlayerCanLearn` runs on.

  **ITS STATS TAB IS NOT ONLY ITS OWN** — the fleet's `/stats` board draws the same pane,
  read-only, so `compendium/tools/statpane.mjs` owns the six stats, their order, the labels,
  the frame and bar CSS, and the three derived numbers. Same arrangement as `learn.mjs`
  below: imported in node by `m59-planner-data.mjs` and `m59-stats-page.mjs`, inlined into
  `assets/statpane.js` + `assets/statpane.css` for the browser. `planner.css` keeps only the
  editable half — the tab strip, the draggable bar, the hatching for a typed value — so a
  rule about the bars belongs in `statpane.mjs` or the two panes will drift.

  **THE LEARNING ARITHMETIC HAS ONE HOME**, `compendium/tools/learn.mjs`, imported by
  `m59-loadout.mjs` and inlined into `assets/learn.js` by the page's build — the same trick
  `creatures.mjs` uses for `calc.mjs`, and for the same reason. Three things about it:

  - **`POINTS_SLOPE` (7), `MIN_NEEDED_TO_ADVANCE` (75) and `piMaxLearnPoints` (16) are not
    in `koddb.json`** — the builder folds `.khd` includes and not a class's own `constants:`
    block. They are read out of the source tree with the line they came from, and stay
    `null` when it is absent: an invented cost curve reads as authoritative, which is worse
    than none. Anchor the regexes with `^[ \t]*`, not `^\s*` — `\s` matches a newline, so a
    declaration preceded by a blank line cites the wrong line, which is the one kind of
    wrong a citation must never be.
  - **THERE ARE SEVEN TRACKS, NOT SIX.** `iNeed` sums `GetLevelLearnPoints` over the six
    schools *and* over `iWeapon`, the highest `viSkill_level` of any skill known
    (`player.kod:10813`). A planner costing only the schools understates every build that
    has learned a proficiency.
  - **LEVEL 50 IS A SENTINEL AND IT IS FREE.** assess, thrust and kick declare
    `viSkill_level = 50` on a six-entry table — "granted, not sold", since `GetValue`
    doubles per level and 250·2⁵⁰ is nobody's price. `Nth(vlLevelPoints, 50)` falls off the
    end and returns NIL (`blakserv/list.c:178`), so that track contributes **nothing** —
    and because `iWeapon` is a MAX, knowing thrust *hides* the proficiency levels the
    character would otherwise be charged for. Clamping to the last entry is the natural
    thing to write and is wrong in the expensive direction.

  Two discounts sit outside the formula and are worth a factor of three: when the level
  below holds fewer than three abilities you cannot reach 297 at all, so `iNeed` is divided
  by 3 (prev level 1) or multiplied by 2/3 (prev level 2), `player.kod:10915`. That is why
  Faren level 2 costs Kermit 43 and Kraanan level 2 costs 129.


- **Communications** (/communications) retains incoming player, NPC/world-object, system and unknown messages by UTC day, with recipient/channel/text filters. It is loopback-only. See [incoming communications](m59-communications.md) for source evidence, retention, and receiver activation.

- **PVP** (/pvp) is every battle between this fleet and a player: our deaths to them, our kills of
  them, and every return-fire volley, refusal and hit between. Battles are grouped by time (ten minutes
  of quiet ends one, `?gap=` overrides it) and by shared enemy, and a battle may cross maps. It is
  loopback-only, because it names real players. **Our kills were recorded nowhere before it.** The server's
  kill line ("### Rick Deckard of the Human Resistance has been slaughtered by Gonzo of the The Second
  Swines in guild combat.", with the doubled article, system.kod:60) is a `message`, which the flight
  recorder refuses on purpose. Only a postmortem ever held one, and a postmortem is written when WE die.
  So each keeper now appends to `substrate/pvp/<fleet>/<UTC day>.jsonl` (gitignored), via
  `tools/m59-pvp.mjs`. It writes a death broadcast only when the line names that keeper's own
  character, so the line every keeper hears is written once. It also writes the PvP milestones of the
  combat mode. Our deaths come from the ledger as far back as it goes. War alarms are context: an
  enemy SEEN is not a battle, and a week of `war_flag` alone once read as forty battles in which
  nothing was hit. A battle rebuilt by hand from evidence that has since rotated away goes in
  `substrate/pvp/<fleet>/reconstructed/` and says what it was rebuilt from. The 0.49 s Rick Deckard
  volley of 2026-10-06 is the first.

## Hometown / Rescue board

`/hometowns` groups the current roster by hometown, with counts, fleet shares and
assigned names, followed by an alphabetical character table. All eight known towns
remain visible even when empty. Unknown (no confirmed reading) and Wandering (the
server's own fallback) are distinct. Home rooms are not promises of Rescue's final
landing: guild halls and regional rules can override them.

Readings live beside the exact roster in `<stateFile>.hometowns/`, keyed by a hash
of the character name. This keeps prod and shadow separate, including identical
character names. Each file retains check time, when the current assignment was
first observed, and a history of changed assignments. Missing or failed replies
never erase a confirmed reading. The report reads only disk, including offline
roster members; it neither sends speech nor travels or casts Rescue.

After `node tools/m59-which.mjs --fleet prod`, run
`node tools/m59-hometowns.mjs --fleet prod` to check missing entries, or add
`--refresh` to recheck all entries after a hometown change or a re-roll. The tool
checks the broker's exact roster path, verifies character identity, and looks at
the numeric self object id (self is absent from the room object list). Successful
self-look replies through the broker also update the cache automatically. The
Hall of Genealogy's assignment action and its lock status are never inferred from
a check; no hometown is assigned by this feature.

The collector also reads the cached scene to recover self IDs omitted by the
status projection. Human-piloted characters are never reconnected: a connected
fleetmate may inspect an exact named player seen in its current room. If nobody
can see that character, the cache remains explicitly unknown.
