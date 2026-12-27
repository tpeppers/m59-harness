# Leading bots from the game client

A person playing a fleet character in the development client can lead the other bots of that fleet without
leaving the game: a list on the MANAGE tab, a menu on **Alt + right click**, and typed orders. The orders
are the lasting ones of [`m59-ally-orders.md`](m59-ally-orders.md).

| file | job |
|---|---|
| `tools/m59-ally-desk.mjs` | who may lead, what the words mean, one lease for each bot, what the person is told |
| `tools/plans/allies.mjs` | the two rows `ally.order` and `ally.line` of the plan desk |
| `tools/m59-plan-desk.mjs` | protocols 3 and 4 of the client's files (the header lists their rows) |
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

An older client keeps protocol 1 or 2 and sees only the two rows. An older desk does not answer protocol 3, and a
new client then falls back to 2 and 1 within a few seconds.

Tests: `tools/m59-ally-desk-test.mjs` (offline), and in the client `planpane_test.cpp` and `orderpick_test.cpp`.
