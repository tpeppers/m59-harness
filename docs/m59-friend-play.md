# Lending a character to a friend

A friend plays one of your characters from their own computer, in the debug client. You see them in C&C like any
other character and can ask them to do things; they accept or decline. They never get the password.

    friend's client -> m59-gate.mjs play  ==sealed line over Tailscale==>  m59-gate.mjs serve -> second proxy -> game

Tools: `tools/m59-gate.mjs` (keys, line, commands), `tools/m59-gate-friend.mjs` (the rules),
`tools/m59-guide-relay.mjs` (order files). Tests: `m59-gate-test.mjs`, `m59-gate-friend-test.mjs`.

## At home, once

1. The broker must be new enough to answer `operator_speech:false` to a claim. The gate refuses friends otherwise.
2. Start the second proxy. It has its own ports and its own folder for its advert, so your own clients never go
   through it. `serve` prints the exact line when it is missing:

   ```bash
   M59_EVIDENCE_DIR=<repo>/substrate/friend-proxy node tools/m59-proxy.mjs --listen 5972 --bind 127.0.0.1 \
     --server <game server> --observe --gate-control 8941 --attach 8942 --fleet-state <the roster file>
   ```
3. Start the gate on this computer's Tailscale address. Any other address except this computer itself is refused.
   With `m59-tsrelay -forward 8950` instead of the Tailscale program, leave `--listen` out.

   ```bash
   node tools/m59-gate.mjs serve --fleet prod --listen 100.x.y.z:8950
   ```

## For each friend

1. The friend runs `node tools/m59-gate.mjs keygen` and sends you the line it prints. It is not a secret.
2. `node tools/m59-gate.mjs authorize robin ed25519:... --role friend --agents t4` (30 days; `--days N` for another time).
3. Share this computer with the friend in Tailscale, limited to port 8950.
4. Give them the client. First run `node tools/m59-gate.mjs check-folder <folder> --fleet prod`: it looks for saved
   logins, roster accounts and passwords, keys, dumps and files that belong to this computer. It names files, never
   what is in them. Never give out your own client folder unchecked.
5. The friend sets `M59_CLIENT_CONTEXT_DIR` to an empty folder, starts the client with it, and runs
   `node tools/m59-gate.mjs play 100.x.y.z:8950 --context <that folder>`. Then they log in at `127.0.0.1:5961` as `t4`,
   with any password. The first time, compare the key it prints with `node tools/m59-gate.mjs fingerprint` at home.

**To end it:** `node tools/m59-gate.mjs revoke robin`. They are out within 5 seconds and the bot takes over.
`node tools/m59-gate.mjs peers` lists who may do what.

## What a friend can and cannot do

- Only the characters you named, one at a time, and only the character in the roster, not others on the same account.
- No broker, dashboard or web page. Nothing they say in the game is an instruction to the fleet.
- These end the connection before the server sees them: changing the password, suicide, deleting or creating a
  character, administrator commands, and a second login. The password one matters most: this server accepts a change
  with a **wrong** old password.
- **They can still do everything a player can:** attack people, give or drop your things, die, spend money, speak in
  your character's name. Lend a character you can afford to lose something with.

## When something breaks

| what | then |
|---|---|
| The friend closes the client, or their internet goes | the bot is back after the session is gone; at most about 40 s if the line just goes silent |
| The gate or its window is closed or crashes | the stand-in process ends with it, and the claim too |
| The broker restarts or crashes | play goes on; the claim is made again within 5 s. What the friend says stays ordinary chat: their keeper remembers it, and the gate checks it every 5 s |
| The broker goes back to an old release | the friend is out within about 5 s, because it would obey them. Stop the gate first |
| You log in with the character at home | the friend is disconnected and your claim is left alone |
| The second proxy stops | everybody on it is disconnected; no login until it runs |
| The roster file is damaged | no login, no `L` through the gate. Neither the friend nor the log is told what is in it |
| `authorized_peers.json` is damaged | nobody is admitted, and those inside are out after about 4 s |

**No live view although they play?** The keeper tries again after 15 s, then every minute.
The gate's own output says why. **Orders not shown?** Orders must be switched on in the broker,
and the friend's client must be a build with order marks and have `M59_CLIENT_CONTEXT_DIR` set.

## Your own second computer (Steam Deck)

`L` in the fleet terminal takes the same road by itself when the Deck has a key: run `keygen` there once, then at home
`authorize deck ed25519:... --role operator --agents "*"`. With no key, no gate or no second proxy, `L` works as it
always did (a lease and a direct login), and orders then travel through the operator gateway while the lease lives. On
that road C&C knows the Deck's own position but not the creatures around it, so "attack" and "cast" are not offered.
The two roads are never used for one character at the same time. `M59_TUI_GATE=0` switches the first one off;
`M59_GATE_ADDR` names a gate that is not at `<broker's address>:8950`.

The operator's own key keeps your in-game speech commands. The dangerous commands above are refused there too:
change a password at home, never through the gate.

## Will it work over Tailscale?

**It should, and there is one thing to look at first on the real line: long silences.** This was rehearsed
on one computer (`m59-possession-rehearsal-test.mjs --long`): separate folders, keys and context folders
for "home" and "away", the away clock 90 s fast and then 90 s slow, and a relay between them that adds 40
to 120 ms each way and is cut. Tailscale itself, a Steam Deck, Proton, the C++ client and the real game
server were not part of it.

### The connections

| connection | listens on | started by | traffic measured |
|---|---|---|---|
| game and orders through the gate (one port, one connection each) | home's Tailscale address, 8950; `serve` refuses any other but loopback | you: `m59-gate serve` | 0.6 KB/s up, 0.3 KB/s down, about 6 messages a second |
| client to connector | away's `127.0.0.1:5961` | `play`, or `L` | the same |
| gate to second proxy; its gate control and attach ports | home's `127.0.0.1` 5972, 8941, 8942 | you, before the gate | the same |
| lease road: claim and orders over HTTP | home's Tailscale address, the operator gateway's 8901 | you: `m59-operator-gateway start` | 1.7 KB/s up, 1.2 KB/s down |
| lease road: the game | goes straight to the game server, not through home | the client | not measured |

The rehearsal's rooms hold a few creatures and nobody talks. A crowded room or a fight sends more down;
even a hundred times as much is little for any line that can carry a video call.

### What the rehearsal showed

| on the line | result |
|---|---|
| 40 to 120 ms each way | C&C sees their step after 0.1 to 0.2 s (p50), an order is on their screen after 0.45 s (p95 0.7 to 1.0 s) |
| 1 of 100 messages held for 2 s | the slowest orders take 2 to 2.5 s; p95 was 0.7, 1.0 and 2.0 s in three runs, so **the 1.5 s target is not always met** |
| clock 90 s wrong, either way | no difference. Files carry their age, never a time |
| cut for 5 s | nothing lost; the order goes on |
| on the lease road, a message held for 2 s | a click just then can be refused with "not in the game yet", because their file is over 3 s old. Click again |
| cut for 30 s | they stay in the game. The order ends after 15 s ("stopped playing") and has to be given again |
| cut for 5 min | the bot has the character after about 38 s and keeps it. When the line is back they log in again |
| they close the client | the bot is back after 4 to 5 s |
| `revoke` while playing | out after 1.1 s |
| the gate is stopped | they are out, the bot returns, nothing else notices |
| the lease road, slow line, stalls, a 5 s cut | own position and orders work; attack is refused, as described above |

At no time did a keeper log in over the person.

### What is only reasoned

- **A direct line or a relay.** Tailscale connects two computers directly or, when it cannot, through one of
  its relays. Both carry ordinary TCP. A relay adds delay, usually less than the rehearsal's.
- **Packet size.** Messages here are far below Tailscale's 1,280 bytes, and TCP splits larger ones.
- **Changing Wi-Fi.** The Tailscale addresses stay the same, so a connection should survive a change of
  network like a cut of the same length.
- **Sleep.** A sleeping Deck is a cut: after about 40 s the bot has the character. After waking, the old
  connection is dead and the client has to log in again. If the wake comes within 30 s, it should go on.
- **A silent death** (the Deck's power is gone) is noticed by the 40 s rule, not by TCP.

### What assumes one computer, and what was done about it

| assumption | answer |
|---|---|
| a claim is held by a live process id | gate: a stand-in process here. Lease: no process, a heartbeat |
| `guide/` files are named after a local process id | rewritten on the way, both ways. On the lease road the id is made up (13 digits), so it cannot be a local one |
| identity in the order file | written by home; what the file says about itself is ignored |
| file times | only ages cross the line |
| "only from 127.0.0.1" at the broker and the order book | the gate and the gateway pass on a fixed list of things; the order book also wants a token that stays at home |
| C&C and the companion | stay on the broker's computer. C&C on another computer is not supported |

### The first real session

1. `tailscale ping <the other computer>`: "via DERP" means a relay. Write the time down.
2. Before lending anything, from the other computer try `http://<home>:8902`. A friend must **not** reach
   it. If they do, the Tailscale rule is missing.
3. Take a character with `L` (or `play`). In C&C it should be live again within about 15 s. If only the
   position is there and no creatures, it went by the lease: the launch log says why.
4. Give one order of each kind and watch the text in C&C. On the Deck, answer with the right stick.
5. Let the Deck sleep for ten seconds, then for two minutes. After the second, the bot must have the
   character, and the client must say it is disconnected.
6. Leave, and see the bot return. Then `revoke` once while playing.
