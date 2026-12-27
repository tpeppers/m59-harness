# A character that changes hands

A person can take a character from its keeper, play it in the debug client, and give it back. C&C, the
atlas, the web pages and `/rts/v1/read` should not notice, except where it matters: old facts are never
called live, and an order to a person is a request ([`m59-person-orders.md`](m59-person-orders.md)).
A person on another computer: [`m59-friend-play.md`](m59-friend-play.md).

**Built and rehearsed offline. Not deployed, and not yet seen with a real client on the live server.**

| file | job |
|---|---|
| `tools/m59-proxy-attach.mjs` | copies the person's own moves to the watching keeper. The server never echoes them, so without this the position froze |
| `tools/m59-live-observation.mjs` | one row per character: which source, how old |
| `tools/m59-broker.mjs`, "possession" | the wiring, the switch file, handovers |
| `tools/plans/control.mjs`, `tools/m59-ridealong.mjs` | when the watching keeper is started and retried |

## What a row says

`looks[agent].observation`, only while the switch is on:

```json
{ "holder": "keeper | person",
  "contents": { "source": "keeper | watcher | none", "quality": "live | none", "at_ms": 0 },
  "position": { "source": "keeper | watcher | client | witness | last", "quality": "live | held", "at_ms": 0 } }
```

- **Contents that are not live are empty.** The last known creatures are in `held_objects`, to look at
  only. A reader that knows nothing of this cannot aim at an old creature.
- `client`: the position from the client's own file. Normal with an old proxy, or with `self_forward` off.
- `witness`: another fleet character sees them. `last`: the last known place, 10 s, or 60 s while
  control changes hands. After that the row is an error, as before.
- `control[agent].holder` says who has it.

## The switch

`<client context>/possession-<fleet>.json`, read every 5 s. Nothing restarts.

```json
{ "observation": "off", "agents": [], "self_forward": true, "orders": false }
```

| value | meaning |
|---|---|
| no file | everything off, as before |
| `observation: "trial"` | only the characters in `agents`, for orders as well |
| `observation: "on"` | everybody; `agents` is ignored |
| `orders: true` | orders to people. Needs the observation |
| `order_agents: [...]` | who may be asked, when that is fewer than the observation covers. Absent: everybody it covers |
| `self_forward: false` | do not use the copied moves, use the client's file |
| a broken file | the last good values stay, and the broker log says so |

## Putting it into use

In this order. Every step was rehearsed offline with its way back; the rehearsal is
`m59-possession-rehearsal-test.mjs`. Each step on the live fleet needs the operator's word.

| step | how | back |
|---|---|---|
| 1. Broker handover to the new release, no switch file | the normal live handover, never a cold restart while somebody plays | hand over to the old release |
| 2. Restart the plan proxy | first see that its `/status` lists no session: everybody on it is disconnected. Same arguments and ports | the same with the old release |
| 3. `trial` for one character, look, then `on` | the switch file | the switch file |
| 4. New client, companion, viewer, **then** `orders: true` | an old viewer calls "declined" an error and gives up after 120 s | `orders: false` takes the marks off the screens |
| 5. Second proxy and gate, for other computers | [`m59-friend-play.md`](m59-friend-play.md) | stop the gate: everybody is out and the keepers return |

- **Before going back to the old broker, stop the friend gate.** The old release does not know that a
  friend's speech is no instruction. A gate that is still running notices within about 5 s and ends the session.
- **Before going back to the old broker, let a person who has just sat down get their watching keeper**
  (about ten seconds). The old release logs a keeper in over somebody whose watcher is not up yet. This
  one does not.
- **Keepers keep the code they started with.** They are read correctly either way.
- **A handover ends orders** ("reconnecting" on the person's screen): the companion belongs to one broker.

## Measured offline

Real broker, keepers, plan desk, proxy and gate on one busy computer; pretend game server and client
(2026-12-23). "p90" means nine of ten were at least this good. Ten changes of hands, 2,497 frames.

| what | target | measured |
|---|---|---|
| between two positions while a person walks | p50 1.1 s, p90 2.0 s | 1.0 s, 1.2 s |
| from their step to the picture | p50 1.5 s, p95 2.5 s | 0.2 s, 0.3 s |
| a character missing from the picture | never | 0 of 2,497 frames |
| shown over a square from anywhere it had been | none | 0 |
| taking control, until creatures are live | p90 12 s | 4.6 s; 7 to 12 s in the rehearsal, with a busier computer |
| leaving, until the keeper is live | p90 25 s | 4.5 s |
| the whole fleet with one hung keeper of 26 | under 0.6 s | 0.48 s (`m59-possession-broker-test`) |
| a click in C&C until the mark is on the screen, companion included | - | p50 0.19 s, p95 0.28 s |
| the same through the gate, 40 to 120 ms each way | p95 1.5 s | p95 0.7 to 1.0 s; with 1 % stalls of 2 s, 0.7 to 2.0 s |

**Expect the two changes of hands to take longer on the live server:** the pretend one answers a login at
once and has no penalty wait. The other numbers do not depend on it much. Nothing measured the C++ client,
C&C's own drawing or a full fleet over hours.

## Tests

`npm run test:possession` (about two minutes) and `npm run test:possession-long` (about fifteen).

| test | what is real |
|---|---|
| `m59-watch-self-test`, `m59-live-observation-test`, `m59-room3d-test`, `m59-person-orders-test`, `m59-guide-format-test` | one part each |
| `m59-possession-broker-test` | the broker, with stand-in keepers: 26 characters, one of them hung |
| `m59-possession-rehearsal-test` | everything but the game and the C++ client; two computers, a bad line and a broker that crashes under a friend; `--long` adds a five-minute cut |
| `m59-release-coldstart-test` | the other road in: the broker was down. Old release to this one and back by a cold start, after an orderly stop and after a crash; no switch file |
| `m59-possession-measure` | the numbers above; not a test |
| `tests/m59/m59_person_orders_e2e_test.mjs` in m59-cnc | the same, with C&C's order companion |

`m59-possession-rig.mjs` is the pretend game server and person that the last three use. Its game server
renumbers every object on a save, never echoes a mover's own move, checks every security value and hangs
up after 30 s of silence. It accepts any password and has no walls.
