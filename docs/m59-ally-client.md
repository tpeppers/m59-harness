# Leading bots from the game client

A person playing a fleet character in the development client can lead the other bots of that fleet without
leaving the game: a list on the MANAGE tab, a menu on **right click** (its first entry is "View description"; clients from before 2026-12-29: Alt + right click), and typed orders. The orders
are the lasting ones of [`m59-ally-orders.md`](m59-ally-orders.md).

| file | job |
|---|---|
| `tools/m59-ally-desk.mjs` | who may lead, what the words mean, one lease for each bot, what the person is told |
| `tools/plans/allies.mjs` | the two rows `ally.order` and `ally.line` of the plan desk |
| `tools/m59-plan-desk.mjs` | protocols 3, 4 and 5 of the client's files (the header lists their rows) |
| `tools/plans/fleetscripts.mjs`, `tools/m59-script-runs.mjs` | scripts from the client: the form, dry runs, runs and `fs.stop` |
| `Meridian59/module/merintr/allyorders.c` | client: the menu and the commands |
| `Meridian59/clientd3d/orderpick.c` | client: which object and which floor square a click means |

**No gateway has to run.** The desk calls the gateway's own functions in its own process, so the request checks,
the lease and the broker calls are the same. The desk is started by the broker, as before.

## Who may lead whom

- Only the person the broker reports as playing that character (`pilot status`), from that same client process
  (or through a live relay lease), and not while Keeper has the controls. The request file alone proves nothing.
- Only bots of the same fleet. A bot busy with somebody's errand, or led by somebody else, says so and stays.
- Attack orders are for creatures. A player as target is refused before anything is sent, and again by the
  order layer. Spells are left to the caster's own safety on the server.
- Each bot is held by its own 20 s lease. "As you were" gives it back; so does closing the client, handing the
  controls to Keeper, or logging off (within about 10 s).

## Orders

    order <who> follow | assist | attack [all] <creature> | take [all] <item> | go here | go <room number>
                hold | rest | heal [name] | cast <spell> [at <name>] | bring [<how many>] <item>
                safety on | safety off | stop

- `who`: a name (half of it is enough when it is one person's), several with commas, one of the client's saved
  name groups, `all` or nothing (those in this room, and those already with you), or `fleet` (every bot).
  `all` is not the whole fleet on purpose: it would call twenty characters off their work in other towns.
- `attack` or `take` with no name means your own target. "rats" finds a rat. One item sends the nearest bot.
- `allies` prints the list.

Answers appear in the message area as `Allies: ...`, and so does what comes later: arrived, none left, stuck,
badly hurt.

## Protocol 4

What protocol 3 has, and: an ally's sheet (vitals, pack, vault, abilities), safe spots, places by name, script runs,
the state of the link, the progress of a journey, people who can be asked, and what you share of yourself
(`me.share`, `me.accept`). Nothing is shared until you turn it on; the choice is kept per character in
`<plan desk>/share/<agent>.json`. The client asks with a `Q` row for the page that is open, and the desk reads
nothing for a page that is not. The bars of the listed bots are read every 400 ms while the client is visible, and its
file is written again when one changes: a wound shows within about a second.

## Protocol 5

The orders of version 2 (`ALLY-CONTRACT.md` section 13), their marks, alerts and talk. **Everything of protocol 4 stays
as it is**; the rows below come on top. A protocol 4 client gets byte for byte what it got before: no new row, no new field,
no new choice in the form, no new typed word. An older desk does not answer a "5": fall back to 4 after 3 s, as from 4 to 3.

Rows are tab separated, text (`%`) is percent-encoded, `-` is "not known" or "none". Skip rows and trailing fields you
do not know. A row that belongs to an ally comes after that ally's `B` row.

### Client to desk

The header version is `5`. One row has a new last field; a client without it may leave it out:

```
P <room resource> <room security> <col> <row> <facing|->       facing: 0-359, 0 is east, 90 is north. Whole degrees
```

### Desk to client

```
OK <kinds for bots, comma> <kinds for people, comma>           always one: the orders this harness knows
AT <room number|->                                             always one: the room you stand in
BY <agent> <stance|-> <shape|-> <place|-> <purse|-> <room|-> <col|-> <row|-> <object id|-> <name%|->
                                                               one after each BX row
BQ <agent> <n> <kind> <title%> <room|-> <col|-> <row|-> <object id|-> <name%|->
                                                               one for each waiting order, n from 1, at most 8
V  <id%> <agent> <kind> <at> <room|-> <room name%|-> <text%>   an alert, oldest first, the last 20
TK <id%> <agent> <at> <from%> <text%>                          what a bot said to you, oldest first, the last 20
```

- `OK` is the contract's `order_kinds` (`LISTED_KINDS`: a new kind for bots stands there once it was seen to work on a real server; with
  `M59_ALLY_ALL_KINDS=1` all do) and what a person can be asked. A kind that is not in the list: do not offer it, for bots by
  the first list and for people by the second. "Heal me" in the menu is `cast` underneath, "safety on" and "safety off" are `safety`.
- `AT` is the number that `room` in `BY`, `BQ` and `V` is to be compared with. `-` when the harness cannot tell, and never a guess: Hazar and Raza
  share their room files, so there it is `-` until the broker itself says which of the two you are in.
- `BY`: `stance` is `passive`, `defensive` or `aggressive`; `-` for a person and for a bot nobody leads. `shape` is `line`,
  `column` or `wedge`, and `place` its number in the formation, from 1. `purse` is in shillings.
- **The last five fields of `BY` and `BQ` say where an order goes, for a marker.** With an object id: that creature, person or
  item, called `name`. Without one: the square `col`,`row` of `room`, or only a room when the square is `-`. All five `-`: nothing to mark.
  The current order's kind and state are in `BX`. Draw a mark only when `room` is `-` or the number in `AT`; ids change on a save, so take them new from every file.
- `V`: `kind` is `hurt`, `dead`, `lost` or `stuck`. The same `id` stays in the file while it is one of the last 20: show each id once.
  After the client starts, show only those whose `at` is later than the start. An alert is not told a second time in an `S` row.
  `B`'s alert field goes on saying how it is now.
- `TK`: the same rule for `id`. `from` is the name to show as the speaker.
- `at` is epoch milliseconds.

### Requests

All are `R` rows with the entry `ally.order`, as today. `who` and `order` are always there. **The desk takes every argument
of this table, also one that has no `A` row**: `A` rows are what the form offers, a menu sends what it needs.
`name` may also be written `item`. The person's own name as `leader` is filled in by the desk.

| `order` | arguments | who |
|---|---|---|
| `retreat` | `room` (a number) or none: the nearest safe room | bots, people |
| `support` | `what`=`heal` or `buff` | bots |
| `equip` | `name`, or `what`=`best` | bots; people with `name` only |
| `unequip` | `name` | bots |
| `use` | `name` | bots, people |
| `eat` | `name` or none: its best food | bots |
| `errand` | `what`=`buy`, `sell`, `bank`, `restock`; for `buy` also `name`, `amount`; `bank_rest`=`true`, `false` | bots |
| `receive` | none, or any of `name`, `amount`, `shillings` | bots |
| `give` | `name`, `amount` (none: one) | people. For a bot the same thing is `bring` |
| `formation` | `shape`=`line`, `column`, `wedge`; `facing` (none: the way you look, from the `P` row); `col` and `row`, or none: round you, and with you | bots, people |
| `stance` | `stance`=`passive`, `defensive`, `aggressive` | bots |
| `say` | `text` (200 characters), `to` (a character's name) or none: aloud | bots |
| `rest` | `until`=`recovered`, or none | bots, people |

With every order, old ones too:

| argument | |
|---|---|
| `pick`=`one` | one of `who` does it: the nearest that can. The answer names it; if nobody can, it says why for each. Bots only |
| `mode`=`queue` | after what they are doing now, up to 8. Without it the order replaces the others. Bots only: a person has one order at a time |

- Places in a formation count from 1, in the order of `who`; with a group or `all`, in the order of the `B` rows. 1 is the front: the point
  of a wedge, the head of a column, the right end of a line. Bots take the first numbers, people the ones after them. Whoever
  cannot come at the click is not counted; whoever drops out later leaves the place empty.
- `stance` and `safety` are switches: they do not replace the current order, and `mode` means nothing for them.
- Answers are `M` rows and what comes later is an `S` row, as today, with one part for each reason somebody cannot. Print them as they are.
- A person whose client is too old for a kind is refused in the `M` row: "their client cannot show that kind of order".

Typed orders (`ally.line`) that are new. `one` before the names means `pick`, `then` before the order means `queue`:

    order <who> retreat [<room number>] | buff [me] | wear <item> | gear up | take off <item> | use <item> | eat [<item>]
                buy [<n>] <item> | sell | bank | restock | accept [<n> <item> | <n> shillings] | give [<n>] <item>
                formation line|column|wedge [here] | passive | defensive | aggressive | say <words> | tell <name> <words>
                rest until recovered
    order one of <who> heal me            order kermit then go 38

### Orders to you: the guide files, cap `orders3`

Format 1 and all rows stay. A client that can draw the six kinds below writes `orders,orders2,orders3` in the caps field.
Without `orders3` these are not sent to it, and whoever asked reads why. `orders3` counts only beside `orders2`.
`O` rows may then have these actions:

| action | rows with it | completed when | time |
|---|---|---|---|
| `retreat` | `D` the safe room, `N` the exit to take | you are in that room | 45 min |
| `formation` | `F`, `G` your own square, `L` the leader when it moves with him | with a fixed square: you stand there. Round the leader: never, until stood down | 3 min; 4 h |
| `give` | `I` what, how many, to whom; `M` and `L` the leader; `N` while he is in another room | that many left your pack while he was in the room | 10 min |
| `use` | `E` | **you say so** (`done`, 1.5 s or more after `accepted`) | 2 min |
| `equip` | `E` | the server shows it worn | 2 min |
| `rest` | none | **you say so** | 30 min |

Two rows are new:

```
E <order> <item%>                       use, equip: the thing in your own pack
F <order> <line|column|wedge> <facing>  formation; facing as in the P row above: 0 is east, 90 north
```

- `retreat` and `give` go on from room to room, as `route` and `bring` do. `use`, `equip` and `rest` belong to no place: they stay when you
  walk into another room, and there is nothing to point at. Do not hide or grey them by the room in the `O` row.
- `formation` belongs to its room. Round a leader, `G` moves when he does: the order keeps its id, `rev` goes up and `quiet` is 1. Your answer still counts.
- Before `equip` is asked, the harness looks: somebody known not to have the item, or already wearing it, is not asked.
- Facts are written as before. `done` is read for `cast`, `hold`, `use` and `rest` only.

### Older clients and desks

An older client keeps protocol 1 or 2 and sees only the two rows. An older desk does not answer protocol 3, and a
new client then falls back to 2 and 1 within a few seconds.

The seat code ("be one of my bots") runs in the desk's process and asks `heldLease(ctx, agent)` of `m59-ally-desk.mjs`: `{ broker_pid, lease_token }` for a bot
this very client leads, else null. The desk keeps that lease alive until the seat is taken; then it shows the bot as a person's and says nothing
of a loss. The token is in no file, log or answer.

What a protocol 4 client gets is held by `tools/fixtures/plan-desk-protocol4.json`, written by the desk from before protocol 5
(form, file, answers and refusals). Do not write it again from newer code.

Tests: `tools/m59-ally-desk-test.mjs` (offline), and in the client `planpane_test.cpp` and `orderpick_test.cpp`.
