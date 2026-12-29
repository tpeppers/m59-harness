# Orders to a person who is playing

C&C can order a character whether the harness or a person is driving it. A bot is driven. **A person
is asked:** the order appears on their debug client, they do it or not, and C&C is told which.

Nothing here moves a character. The book takes no lease, stops no bot, calls no acting tool and
sends no game packet. A person who ignores every order plays exactly as before.

| file | job |
|---|---|
| `tools/m59-person-orders.mjs` | the order book (`PersonOrders`) and its four HTTP calls (`servePersonOrders`) |
| `tools/m59-guide-format.mjs` | the two text files the client and broker exchange; the only parser |
| `<client context>/guide/in/<pid>.tsv` | written by the client: where they are, what they did about an order |
| `<client context>/guide/out/<pid>.tsv` | written by the broker: the orders to draw |

`<pid>` is the client process that holds the pilot claim. The book reads that one file and never
looks for another. An old client writes no guide file and is reported as `no-display`.

**A client on another computer** has no process here. Its claim is a heartbeat lease, and its files are relayed
under a made-up pid of 13 digits (`m59-guide-relay.mjs`; the pid rule is `m59-plan-relay.mjs`'s). `facts` then gives
`lease: { until }` and that pid as `claimPid`. A lease that runs out is treated like a process that exited. Every
identity check is the same, and `at` in the file is the time the broker received it, less the age the sender gave.
A lease never vouches for a local pid, nor a process for a relayed one. On this route nobody hears the room, so
`attack` and `cast` are refused (`bad-target`); the friend gate's route has no such limit.

## Two rules that decide everything else

1. **The client reports facts; the book decides states.** The client says `shown`, `accepted` or
   `near`. It cannot say "completed", and no text it wrote is passed on to C&C.
2. **"I did it" is accepted only where nothing can be measured.** A cast, a hold, a use and a rest end when the
   person says so. A move, attack, exit, regroup or route ends only on evidence.

## States

| state | when |
|---|---|
| `asked` | stored |
| `seen` | the client drew it, with its window in front |
| `accepted` | the person pressed the answer key |
| `doing` | 3 squares closer within 3 s; for an attack, the creature is selected or within 2 squares. The words for an attack are "near the target" within 3 squares and "targeting it" beyond |
| `stalled` | was `doing`, nothing for 5 s. Goes back to `doing` on progress |
| `completed` | see below |
| `declined` | the person said no |
| `expired` | `time`, `left-room` or `died` |
| `failed` | `not-shown` (30 s), `client-gone`, `control-returned`, `target-changed`, `bad-target`, `contents-lost`, `players-near` |
| `cancelled` | by the commander, or `closing` when the broker hands over |
| `replaced` | a newer click took over |

| action | completed when | time limit |
|---|---|---|
| move, regroup | the client says it is within 1.5 squares | 180 s |
| attack | the creature has been gone from a live room for 2 s | 180 s |
| exit | they are in the destination room | 300 s |
| route | they are in the destination room, any way they like. The answer and the clock count in every room on the way | 45 min |
| cast | they answer again, 1.5 s or more after accepting | 60 s |
| hold | they answer again, or its time ends with them within 2 squares | its time + 30 s |
| take, take_all, bring | the pack shows it, or it left the floor or was handed over | take 120 s, the others 10 min |
| attack_all | none of that name was seen for a while, `count` says how many | 10 min |
| retreat | they are in that safe room | 45 min |
| formation | on fixed ground: they stand within 1.5 squares of their own square. Round a leader: never | 3 min; 4 h |
| give | as bring: that many left the pack while the one who asked was in the room | 10 min |
| equip | the server shows it worn | 2 min |
| use, rest | they say so, 1.5 s or more after accepting | 2 min, 30 min |
| follow, assist | never by itself: a stand down or a newer order ends it | 4 h |

**Players without a harness client** (the bridges of other games) are people here too. They report through
`POST /v1/ally/me` every second (`p-...` names, gone 10 s after the last report); the same book, the same evidence. For
`move` it is their bridge that says `near`, from the square the game server showed.

**The newest six kinds** (retreat, formation, give, use, equip, rest) go only to a screen that can draw them: the cap `orders3` beside
`orders2` in the guide file, or `kinds` in a bridge player's report. Anybody else is refused as `no-display`. `use`, `equip` and `rest` belong to
no room. Round a leader the formation square follows him, the answer given still counts, and nothing makes a sound. `equip` is refused when nobody
can see what they wear: for a fleet character without the watcher's picture of the pack, and for a bridge player whose report has no `worn`. A bridge
player who does not share his pack must say it by name in `wearing` (`{"mace":true}`, as `carried` does): ids alone name nothing.

If no companion has called for 60 s, an order has at most 30 s left. A companion that comes back gets
the full time back.

**A click that changes an order is not a new order.** A move or hold within 10 s of the last one, or
within 5 squares of it, slides the mark: the person's answer is kept and nothing makes a sound. So
does the same creature or exit clicked again. The older click then reads `replaced`, and the newer
one carries on in whatever state the order was. Any other click replaces the order, and must be
accepted again.

## Who gets it

At the click: a person holds the character, their claimed client is alive, its file is 3 s old or
less and names the roster's account, character and server, and the player, room and broker are the
ones C&C clicked on. After that, on every tick: the same process, the same session, the same names.
Fifteen seconds of silence ends the order. A dragged window or a slow room does not.

**A server save renumbers objects.** The order follows its target to the new number when exactly one
candidate has the same name (within 2 squares for a creature). More than one ends it as
`target-changed`. A new number is believed only if the character's own number changed as well, or that
object was not there a moment ago. Without that rule, killing one of two rats side by side would send
the player after the other one.

## Players are never a target

Checked at the click and on every tick:

- An attack needs a creature in this character's **live** room, with the same number and name, that
  is not a player and can be attacked. An object whose player flag is missing counts as a player.
- A harmful cast is never aimed at a player, the fleet's own included.
- An area cast, or a harmful one with no target, needs a room with no other player in it. If somebody
  walks in, the order ends at once.
- When the room cannot be seen, no attack or cast is accepted. A running cast ends after 3 s, a
  running attack after 15 s.

This limits orders, not the person. What they do by hand is theirs.

## The calls

`POST /orders/v1/submit`, `/state`, `/cancel` and `/people`, JSON, at most 8 KB. "Loopback only" is
not enough, because the operator gateway and the friend gate both forward to loopback. Each call
needs `authorization: Bearer <token>`, and a request with `Origin`, `x-m59-operator` or a forwarding
header is refused.

| answer | meaning |
|---|---|
| 200 | an order view, `{cancelled: n}`, or `{people: [...]}` |
| 409 + `code` | `not-person no-client no-display hidden changed bad-target players-near no-safety rate off` |
| 404 `unknown` | no such order (ended orders are kept for 10 minutes) or no such call |
| 400, 405, 413, 415 `bad-request`; 401, 403 `forbidden` | the request itself is wrong |

A click more than 10 s old when its turn comes is refused as `changed` (C&C and the broker share one clock).
A cancel waits behind the submit it cancels, so an order cannot appear after its commander gave up on it.

Sending the same order id again returns the order. It does not make a second one.

In `/people`, `idle_s` is the seconds since the person last touched anything, `null` when not known. C&C adds
"player idle" to an order that was seen from 10 s on; `activity` says `idle` only from 30 s.

## Wiring it into the broker

```js
const book = new PersonOrders({ dir, fleet, facts, pidAlive, isUnderworld, log, agents, roomInfo });
book.setEnabled(on, agentsOrNull);   // null: everyone. Safe to call again at any time.
book.start();                        // before this it reads nothing and refuses everything
await book.close();                  // orders end at once; the promise is the last write to the screens
if (await servePersonOrders(req, res, { orders: book, local, token })) return;
```

- `dir` is the client context folder itself, not `guide/`.
- `facts(agent)` returns `{ holder, claimPid, account, character, server, look, health_pct }` or null.
  `look` is a row from the live observation. It needs `observation`, `room.num`, `room_wire`, `you`
  and `objects`. **Without `observation.contents.quality: "live"` no attack or cast is accepted.**
- `agents()` lists every roster agent, so `/people` can show them. Without it only the agents named in
  `setEnabled` are looked at.
- `roomInfo(num)` returns `{ name, room_resource }` for exits and routes. Without it the player reads
  "Go to room 42".
- `submit`, `cancel`, `tick` and `close` are asynchronous; `state` and `people` are not.

Orders live in memory only. A handover ends them, because the companion is tied to one broker pid.

## Tests

`node tools/m59-person-orders-test.mjs` and `node tools/m59-guide-format-test.mjs`. Both are offline:
temporary folders, a hand-wound clock and one loopback server on a free port.
