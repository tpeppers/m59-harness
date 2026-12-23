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
| The broker restarts | play goes on; the claim is made again within 5 s |
| You log in with the character at home | the friend is disconnected and your claim is left alone |
| The second proxy stops | everybody on it is disconnected; no login until it runs |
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
