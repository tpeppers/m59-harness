# The seat door

A person who leads a bot from a game on this computer can take its body for a while, play it, and give it back.
`tools/m59-seat-door.mjs`; the shapes a game uses are in the clients' contract, section 14.

```
game -> its bridge == login with a ticket ==> the seat door -> the door's own proxy -> the game server
```

It is off. `node tools/m59-service.mjs start --fleet <name> --seats` starts it after the broker, `stop` ends it first, a
live handover (`restart`) leaves it alone, because somebody may be in a seat. A game never starts it. While it runs,
`GET /v1/link` of the gateway says `"seats":true`.

- **Loopback only.** The door refuses to listen anywhere but on 127.0.0.1 or ::1, and closes every connection from elsewhere.
  Nobody waits at it without a ticket that is still good.
- **The ticket** is 128 random bits, shown once in the answer of `POST /v1/seat/lend`, good for 15 seconds and for one login as
  one bot. The door keeps only the digest of it. It is never written to a log, a file or a command line. The account's own
  password stays in the roster: the door puts it into the login packet, as the friend gate does.
- **The lead** is checked twice, when the ticket is asked for and again right before the claim: the commander lease must be
  live, cover this bot and belong to this broker. The claim ends that lease.
- **In the seat** the friend gate's rules hold (`m59-gate-friend.mjs`): no password change, no character deleted or made, no
  admin command, and what the person says is not an instruction to the fleet.
- **Never while survival has the bot.** The claim carries `unless_survival`; the broker refuses it while the keeper is saving
  the bot's life, or does not answer.
- **Back** goes the seat when it is given back, the connection ends, the bot dies (3 s in the Underworld), two hours are over
  (a warning five minutes before), nothing was heard for 40 s, somebody at home takes the bot, or the door or its proxy ends.
  Then the claim is released and the keeper goes on. If the door is killed, the claim ends with its process.

The door runs a proxy of its own with an advert folder of its own, so the fleet terminal never sends the owner's client
through it. The broker's watch for clients at home ignores a window whose address is the door (`withoutSeatWindows`),
or it would claim the bot for that window until it is closed.

**The Meridian client.** `tools/plans/seat.mjs` adds the rows "Be one of my bots" and "Leave ..." to MANAGE while the door is on.
The bot opens in a second window; the person's own character stays in the world and must stand in an inn or a hall. If it
is hurt or moves, the seat is given back at once. It needs a client that can wait for its login (`M59STANDBY`); an older one is refused.

Files, both under `substrate/client-context/` and never in git: `seat-door-<fleet>.json` (ports and the key of the control
port, mode 600, gone when the door stops) and `seat-proxy/<fleet>/`. Log: `substrate/seat-door-<fleet>.log`.

Tests: `m59-seat-door-test.mjs`, `m59-seat-desk-test.mjs`, `m59-seat-watch-test.mjs`. `m59-seat-window-lab.mjs` plays the second window with the real client on a hidden desktop (its head says how).
