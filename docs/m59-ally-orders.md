# Lasting orders for allies

A person leading bots says one thing and expects it to stay true: follow me, attack my target, kill
all the rats, hold here, as you were. The gateway's `/v1/orders` are single steps. This layer turns
one sentence into those steps, one at a time, and keeps a state a game client can show.

| file | job |
|---|---|
| `tools/m59-ally-orders.mjs` | the orders, their states and the roster. No sockets, no timers |
| `tools/m59-rts-gateway.mjs` | `POST /v1/ally/orders`, `POST /v1/ally/focus`, `GET /v1/allies` |
| `tools/m59-tactical-job.mjs` | `travel`: a journey to another room under the commander's lease |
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
| `attack_all` | `name` | when none of that name was seen for 5 s |
| `take` | `room`,`target_id` | when it left the floor; three tries, then the reason (too heavy, cannot get to it) |
| `take_all` | `name` | when none is left; several bots share the floor |
| `cast` | `room`,`spell`, optional `target_id` | after the cast |
| `bring` | `item`,`amount` | when the leader has it: the bot comes, offers exactly that many, and waits for the trade |
| `rest` | - | never; stays sitting |
| `stand_down` | - | at once: stops the running step, clears the queue |

`POST /v1/ally/focus {"order_id","lease_token","target":{"id","name"}|null}` is "my target is now this one".

## States

`queued`, `accepted`, `doing`, `stuck` are live. `done`, `failed`, `cancelled`, `replaced`, `lease-ended`
are over and kept for ten minutes. `detail` is a short sentence for the player. A step is over when the
world shows it (the square, the creature, the item), or when nothing has moved for 5 s; three tries, then
`failed` or `stuck`. A walk that moves but gets no nearer for 12 s is over too, and is tried once more; within
three squares it then counts as `done`, "as close as they can get". "Gone" is what can be seen: it does not say who killed or took it.

`GET /v1/allies` gives one row per ally: name, `driver` (bot, person, offline), room, square, health, mana,
vigor, order, queue and `alerts` (`dead`, `hurt` at 35% or less, `lost`, `stuck`). It never holds a token. `binding` beside the rows is what `acquire` asks for: fleet, broker pid and game server.

Each row also has `order.progress` for a journey (`crossed`, `left`, `destination_name`) and `paused_work`, the script set aside.

## What else the gateway answers

Shapes: `ALLY-CONTRACT.md` in the client repository. All are loopback and bearer, like the orders.

| route | |
|---|---|
| `GET /v1/link` | is the broker there; 503 `no-link`. Poll it |
| `GET /v1/ally/detail?agent=` | vitals, pack, vault, abilities, each with a `state` and its age. Never a game read |
| `GET /v1/safe-spots?room=`, `/v1/places?q=&from=` | from the harness's own books (`m59-ally-data.mjs`) |
| `GET /v1/scripts`, `/item?id=`, `/runs`; `POST /run`, `/stop` | one process for each run (`m59-script-runs.mjs`), only on bots the caller may lead |
| `POST /v1/ally/me` | a player with no harness client: what the server showed them, in return for the orders to draw |

People take the same `POST /v1/ally/orders`, without a lease: they are asked ([`m59-person-orders.md`](m59-person-orders.md)).
One request names bots or people, not both (`mixed`).

## Following somebody out of the room

A fleet character's room is known. For anybody else it is the door nearest to where they were last seen,
within 8 squares (`exitTakenFrom`). Further away than that it does not guess and says "lost sight of you".

## Players, and the safety

Attack orders are for creatures, here and at every layer below. A spell may be aimed at a player, also a
harmful one: the operator's decision of 2026-09-19, confirmed on 2026-12-26. **What stops a bad one is
Meridian's own safety, on the server**, for a bot exactly as for a person. It applies when the act would
make the caster an outlaw, turn them out of their faction, or help an outlaw. The bot hears "Good thing
your safety was on!", and this layer passes those words on as the reason the cast failed.

The gateway can turn a bot's safety on (`safety_on`). It still cannot turn one off.

## Tests

`m59-ally-orders-test.mjs` (the orders, in a pretend room), `m59-ally-gateway-test.mjs` (the socket),
`m59-tactical-job-test.mjs` (the journey's guard). All offline. Run for real on 2026-12-26: two keeper-driven
bots on a throwaway Meridian server went, followed, attacked all, took all, travelled to the next room and back,
rested and stood down on the Mideval Counterstrike lab (`protocol/lab-ally-orders.mjs` there). `cast` was not in that run.
On 2026-12-27 (`protocol/lab-ally-full.mjs` there): a script that asked for the bot every three seconds was refused for 36 s
and had it back afterwards; an errand with goods refused; a bot resting before a journey set out 1.3 s after it was called;
`bring` handed over exactly the number asked for; scripts ran dry, ran, and stopped; a player was asked and never moved.
