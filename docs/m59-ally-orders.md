# Lasting orders for allies

A person leading bots says one thing and expects it to stay true: follow me, attack my target, kill
all the rats, hold here, as you were. The gateway's `/v1/orders` are single steps. This layer turns
one sentence into those steps, one at a time, and keeps a state a game client can show.

| file | job |
|---|---|
| `tools/m59-ally-orders.mjs` | the orders, their states and the roster. No sockets, no timers |
| `tools/m59-rts-gateway.mjs` | `POST /v1/ally/orders`, `POST /v1/ally/focus`, `GET /v1/allies` |
| `tools/m59-tactical-job.mjs` | `travel`: a journey to another room under the commander's lease |
| `tools/m59-ally-kinds.mjs` | the second lot of orders (below), their fields and `pick`; with `-stance`, `-errand`, `-talk` beside it, methods of the same book |
| `tools/m59-ally-formation.mjs`, `-alerts.mjs` | which square is place 3 of a wedge; what happened, each once. Plain functions, the desk uses them too |
| `tools/m59-ally-act.mjs` | the broker's `commander_act`: counters and trade windows under the leader's lease |
| `tools/m59-ally-desk.mjs` | the same orders for a person in the game client: [`m59-ally-client.md`](m59-ally-client.md) |

**It has no authority of its own.** Every step is an ordinary broker call with the lease the client
acquired (`/v1/commander/acquire`, and heartbeat it). The broker and the bot's keeper recheck it before
every packet. When the lease ends, the order ends as `lease-ended`. Survival stays the keeper's.

**Come when called.** A bot walking somewhere of its own accord (a town trip, its farm) refuses the lease.
Acquire with `"interrupt_own_trip": true` and that journey is ended first. Only its own: a journey ordered by
a script, a bot or another person, and an errand's hold, still refuse, with the reason in `blocked_reason`.
Add `"pause_scripts": true` to set a script aside as well: it gets the bot back on release or lapse. Money or goods
in flight, a person at the keyboard, somebody else's lead and survival still refuse.

**A person outranks a script.** While a commander leads a bot, no script can claim it, at the broker or at the
keeper's own port: it hears "led by <name>". Fleetscripts wait for the bot and then go on. Before 2026-12-27 any
claim overwrote any other, and a supervisor took a bot one second into `follow`.

## Giving an order

```json
{"order_id":"<8-80 chars>","broker_pid":1234,"agents":["t1","t2"],"lease_token":"<lease>",
 "mode":"replace","order":{"kind":"follow","leader":"<exact character name>"}}
```

The same locks as `/v1/orders`: loopback, bearer, no browser `Origin`, exact keys, `order_id` answered once.
`mode` is `replace` (the default) or `queue`, up to 8 waiting. A failed order stops the queue behind it.

| kind | fields | ends |
|---|---|---|
| `go` | `room`, optional `col`,`row` | on arrival. Another room needs a keeper with `tactical_travel: 1` |
| `hold` | optional `room`,`col`,`row` | never; goes back when pushed off the spot |
| `follow` | `leader` | never; through doors too |
| `assist` | `leader`, optional `target_id`,`target_name` | never; follows, and fights what `/v1/ally/focus` names |
| `attack` | `room`,`target_id`,`name` | when that creature is gone |
| `attack_all` | `name` | when none of that name was seen for 5 s; those given up on are counted: "3 down, could not reach 1" |
| `take` | `room`,`target_id` | when it left the floor; three tries, then the reason (too heavy, cannot get to it) |
| `take_all` | `name` | when none is left; several bots share the floor |
| `cast` | `room`,`spell`, optional `target_id` | after the cast |
| `bring` | `item`,`amount` | when the leader has it: the bot comes, offers exactly that many, and waits for the trade |
| `rest` | optional `until`: `recovered` | never; with `until` when health and mana are full. An attack ends it: "attacked while resting" |
| `safety` | `on` (true, false) | when the server says so. A switch beside the current order, which goes on |
| `stand_down` | - | at once: stops the running step, clears the queue |

`POST /v1/ally/focus {"order_id","lease_token","target":{"id","name"}|null}` is "my target is now this one".

## The second lot

Fields and answers: `ALLY-CONTRACT.md` section 13. `order_kinds` in `/v1/link` and `/v1/allies` lists the kinds that were seen to work on a real server;
the others are accepted already. `M59_ALLY_ALL_KINDS=1` for the gateway lists them all.

| kind | how it is done here |
|---|---|
| `retreat` | inns first, then other rooms without fighting, by nearness, never a hazard room. Up to three are tried. At 35 % health or less the bot takes a square nothing reaches first, and travels above 45 %. It is the one order that may end a rest at a wall: at half the health or more, not hit for 6 s, not ailing, no creature within 3 squares. All others wait for the rest and say `resting at a wall until well (75 %)` |
| `support` | comes within three squares, casts once. No spell, no mana, no reagent are said before anything is sent |
| `equip`, `unequip`, `eat` | over when the inventory shows it. A cursed thing is not put on |
| `use` | over when sent and not contradicted |
| `errand` | the broker's `shop`, `sell_all` and `bank`, so loadout, keep list and never-sell hold. The price is looked at before setting out and again at the counter. Then back to the leader, or to where it stood |
| `receive` | answers with nothing, only to the leader, only to exactly what was agreed; the pack before and after decides. Anything else is turned down |
| `formation` | a fixed square is place 1. Round a leader the formation stands behind him and turns when he has gone two squares another way. A blocked place becomes the nearest free one |
| `stance` | beside the order; never a player, never a shopkeeper. It interrupts `follow`, `hold`, `formation`, `rest` and an `assist` without a target, nothing else. `hold` without a stance answers a blow. Gone with the lead and with `stand_down` |
| `say` | beside the order too |

`"leases":{"t1":"..","t2":".."}` instead of `lease_token` gives each bot its own; those that do not fit are in `refused`. `"pick":"one"` gives the
order to the nearest that can do it. Meridian does not say who struck whom: a stance goes by health lost while a creature stood within two squares.

**Spoken orders.** While a bot is led, the gateway reads what it hears (`chat`) and takes a few fixed sentences from the character who leads it, by the
name the server gives the speaker. Nothing else said is read as anything, and a stranger gets no answer.

## States

`queued`, `accepted`, `doing`, `stuck` are live. `done`, `failed`, `cancelled`, `replaced`, `lease-ended`
are over and kept for ten minutes. `detail` is a short sentence for the player. A step is over when the
world shows it (the square, the creature, the item), or when nothing has moved for 5 s; three tries, then
`failed` or `stuck`. A walk that moves but gets no nearer for 12 s is over too, and is tried once more; within
three squares it then counts as `done`, "as close as they can get".
**A journey** that gets nowhere in a room for 30 s is `stuck` and says so. After 90 s it is stopped and set out again;
the third time ends it, so no journey stands still for longer than 5 minutes. "There is no way there" from a shut wall
or a ledge ends it at the first answer. "Gone" is what can be seen: it does not say who killed or took it.

`GET /v1/allies` gives one row per ally: name, `driver` (bot, person, offline), room, square, health, mana,
vigor, order, queue and `alerts` (`dead`, `hurt` at 35% or less, `lost`, `stuck`). It never holds a token. `binding` beside the rows is what `acquire` asks for: fleet, broker pid and game server.

**Every reason is a sentence.** `plain()` in `m59-plain-words.mjs` turns the harness's own codes ("tactical: object_blocked")
into one, for order details, refusals, alerts and the desk; the raw text goes to the log. The server's words are kept.
A new code reads "it could not be done" until a line is added there.

Each row also has `order.progress` for a journey (`crossed`, `left`, `destination_name`) and `paused_work`, the script set aside.
`led_by` names whoever holds a live lease, in whichever game; an order given through another gateway is not known here, so `activity` then reads "led by <name>".

## What else the gateway answers

Shapes: `ALLY-CONTRACT.md` in the client repository. All are loopback and bearer, like the orders.

| route | |
|---|---|
| `GET /v1/link` | is the broker there; 503 `no-link`. Poll it |
| `GET /v1/ally/detail?agent=` | vitals, pack, vault, abilities, each with a `state` and its age. Never a game read |
| `GET /rts/v1/vitals?agent=` (the broker's) | health, mana, vigor of the bots a client lists, between two full reads. The desk asks every 400 ms while its client is visible; nobody's full state is rebuilt for it. With 26 stand-in keepers the broker used 5.8 % of a core (5.3 % before) and a wound showed after 1.0 s at most (3.1 s before); a full read every 300 ms cost 8.7 to 11.4 % |
| `GET /v1/safe-spots?room=`, `/v1/places?q=&from=` | from the harness's own books (`m59-ally-data.mjs`) |
| `GET /v1/scripts`, `/item?id=`, `/runs`; `POST /run`, `/stop` | one process for each run (`m59-script-runs.mjs`), only on bots the caller may lead. However a run ends (stopped, failed, its process killed), its walk, its claims, its busy mark and an offer it left open end too, each bot's keeper sees to it (`m59-errand-end.mjs`), and a rescue in progress is not interrupted. A stop lets a sale that is going on finish first (20 s at most); the last line of the run says what the bot still carries. A run does not end with the client that started it |
| `POST /v1/ally/me` | a player with no harness client: what the server showed them, in return for the orders to draw |

People take the same `POST /v1/ally/orders`, without a lease: they are asked ([`m59-person-orders.md`](m59-person-orders.md)).
One request names bots or people, not both (`mixed`).

## Following

A follower is off within a second and stays within two squares. While he walks he is aimed anew (`move_intent` with
`retarget: true`, at most every 700 ms) and not stopped first. Where the straight way fails he takes the squares the
leader walked. In the lab he was at most 5 squares behind on a steady walk, and two exits took 12 s.

## Following somebody out of the room

A fleet character's room is known. For anybody else it is the door nearest to where they were last seen,
within 8 squares (`exitTakenFrom`). Further away than that it does not guess and says "lost sight of you".

## Players, and the safety

Attack orders are for creatures, here and at every layer below. A spell may be aimed at a player, also a
harmful one: the operator's decision of 2026-09-19, confirmed on 2026-12-26. **What stops a bad one is
Meridian's own safety, on the server**, for a bot exactly as for a person. It applies when the act would
make the caster an outlaw, turn them out of their faction, or help an outlaw. The bot hears "Good thing
your safety was on!", and the order ends `failed` with those words, for a cast and for a blow. "Was cast" is said only
when the server said nothing against it for 1.2 s after the cast, or for as long as a trance runs.

`{"kind":"safety","on":false}` turns it off, and `true` on. Off needs the lease: the keeper refuses it to anybody but
the commander of that very character. The detail's `safety` says how it stands. **Nothing turns it back on by itself**,
not the end of the lease either: whoever turned it off turns it on.

## An attack order beats the character's own "leave these alive"

A farm plan can name creatures its character spares (`spareCreatures`, `m59-spare.mjs`). That binds the character's own
work, not whoever leads it: an attack order at one creature lands its blows for as long as the order runs, and only on that
one. Until 2026-12-28 the veto dropped every packet of such an order in silence, and the bot stood beside its target.
An order whose blows are still held back (a war policy, a player rule) now ends, and says so.

Vigor in a roster row is out of 200, always.

## The orc caves have no way out on foot

Room 27's stairs are an illusion wall (`cave2.kod`), which Dispel Illusions opens for 30 s. A journey between 2500 and
the rest of the world used to be planned through it, and the bot walked round the pocket behind the west door. The planner now
treats the wall as shut while it is shut (`SPELL_WALLS`, `confirmedOneWay`), and the order says why it ended.

The walker itself circled too: after one refused door the plan was "out to the neighbour and in again", every time
(2500 and 27, 2501 and 2502). `travel` now gives up a doorway for the rest of the journey once it was walked there and
back twice (`walkedHops`), and takes another way or ends.

## Tests

`m59-ally-orders-test.mjs` (the orders, in a pretend room), `m59-ally-gateway-test.mjs` (the socket),
`m59-tactical-job-test.mjs` (the journey's guard). All offline. Run for real on 2026-12-26: two keeper-driven
bots on a throwaway Meridian server went, followed, attacked all, took all, travelled to the next room and back,
rested and stood down on the Mideval Counterstrike lab (`protocol/lab-ally-orders.mjs` there). `cast` was not in that run.
On 2026-12-27 (`protocol/lab-ally-full.mjs` there): a script that asked for the bot every three seconds was refused for 36 s
and had it back afterwards; an errand with goods refused; a bot resting before a journey set out 1.3 s after it was called;
`bring` handed over exactly the number asked for; scripts ran dry, ran, and stopped; a player was asked and never moved.
