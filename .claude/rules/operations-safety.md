---
paths:
  - "tools/m59-shutdown*.mjs"
  - "tools/m59-backup*.mjs"
  - "tools/m59-restore*.mjs"
  - "tools/m59-dm*.mjs"
  - "tools/m59-testbed*.mjs"
  - "tools/m59-handoff*.mjs"
  - "tools/m59-lend*.mjs"
  - "tools/setup.mjs"
  - "tools/m59-shortcuts*.mjs"
  - "tools/m59-deploy*.mjs"
  - "tools/hooks/**"
  - "docs/INSTALL.md"
  - "docs/m59-operations.md"
  - "docs/m59-git-process.md"
---
# Shutting down, backups, DM powers, lending characters, setup

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## The one-liner

```bash
node tools/setup.mjs all 10
```

That clones the server source, builds it in a container, starts it, starts the
broker, creates ten characters, and — if a client is installed — writes a
click-to-play shortcut for each of them. Ten to fifteen minutes, mostly
compiling.

**Run `node tools/setup.mjs doctor` first** and read what it says. It reports
each prerequisite and each port, and it is the fastest way to tell which of the
steps below still need doing. Every step is idempotent — running it twice finds
what the first run made and says so.

## The steps, if you are doing them one at a time

| | command | notes |
|---|---|---|
| 1 | `node tools/setup.mjs server` | clones + builds + runs `blakserv` in Docker |
| 2 | `node tools/setup.mjs client` | finds a Steam install; **cannot install one** |
| 3 | `node tools/setup.mjs broker` | starts the MCP broker on 8901, dashboard 8902 |
| 4 | `node tools/setup.mjs fleet 10` | creates ten characters |
| 5 | `node tools/setup.mjs shortcuts` | one click-to-play shortcut per character |

Step 5 needs both of the others: a client to launch and a roster to read. It is
skipped harmlessly when either is missing, and `all` runs it last for that reason.

## Click-to-play shortcuts

`node tools/m59-shortcuts.mjs` writes one per character. They carry the character's **host,
port, account and password** on the client's command line, so `shortcuts/` is gitignored
and `0700` and `--show` must never appear in a shared transcript. Logging in **bumps the
broker off that character** — one connection per character — which is expected; use
`--proxy` when you do not want it. The rest is in
[`docs/m59-operations.md`](../../docs/m59-operations.md).

## Backing the fleet up, DM powers, and a scenario in one file

```bash
node tools/m59-backup.mjs                 # every destination, everything
node tools/m59-backup.mjs --credentials-only    # just the irreplaceable part, seconds
node tools/m59-restore.mjs --latest       # says what it WOULD do, changes nothing
node tools/m59-dm.mjs where TESTER Alpha  # names -> object ids, on a LOOPBACK server only
node tools/m59-testbed.mjs up scenarios/arena.json
```

The **rosters** are what is actually at risk: they are the only record of the account
passwords, there is no reset and no email on the account. **Restore is the dangerous
half** — a week-old roster is a smaller, valid-looking file that restores cleanly and
silently loses every account added since — so it plans by default, refuses while a broker
holds the fleet, and refuses a roster that would shrink. The DM tools **refuse a host that
is not loopback**: the maintenance port is unauthenticated and pointing it at `prod` is not
a configuration choice. Both are in [`docs/m59-operations.md`](../../docs/m59-operations.md),
along with why **object ids are not stable** and why **`UtilGoNearSquare` never says no**.

## Asked to shut down, stop the server, or "we're done for now"?

```bash
node tools/m59-shutdown.mjs
```

**Always this, never a bare `docker stop`.** blakserv installs no SIGTERM
handler, and `[Auto] SavePeriod` defaults to 180 minutes, so stopping the
container directly can silently throw away three hours of play.

This keeps **two** snapshots under `docker/data/checkpoints/`, then stops the
broker and the server:

- `<time>-standing` — the save already on disk when the shutdown was asked for,
  copied aside untouched.
- `<time>-checkpoint` — a fresh `save game` taken right then.

Both, because the fresh one is the one that can be bad: if the fleet just walked
into something, or a re-roll went wrong, or errands are half-finished, the
checkpoint faithfully preserves that mess and the standing save is what you
actually want back. Do not "tidy up" by keeping only one.

Useful variants: `--checkpoint` (snapshot, stop nothing), `--keep-server`
(stop the broker only), `--label "before the raid"`, `--list`, and
`--restore <id>`. Restoring refuses while the server is up, because a live
server would overwrite it at the next save.

Report where the checkpoints went. Do not delete old ones without being asked.

## Things to tell the user rather than work around

**Steam cannot be automated.** It will not install a game the user does not own,
and will not log in for them. If step 2 finds nothing, give them the link —
https://store.steampowered.com/app/893390/Meridian_59/ — and carry on. Do not
attempt to script a Steam login or download the client from anywhere else.

**The client is optional for a fleet.** Agents log in over the wire; no
`Meridian.exe` is involved. The client is for *watching* the fleet, for the
click-to-play shortcuts, and for the compendium's sprite art. If the user only
wants a fleet, a missing client is not a blocker and you should not present it as
one.

**Either server tree works.** `setup.mjs` clones `Meridian59/Meridian59`
(upstream) by default. `tpeppers/Meridian59-deck` is a public fork adding gamepad
and Steam Deck support; it works too, from `2c6d8091` onward. Someone who wants
it sets `M59_ROOT`. Do not switch trees to "fix" an unrelated problem.

**Docker's daemon is separate from its CLI.** `docker --version` succeeding does
not mean anything can be built. If the daemon is down, say so and ask the user to
start Docker Desktop; do not try to start it yourself unless they ask.

- **Never call the `leave` tool** on a fleet anyone cares about. It drops the
  roster, and the roster is the only record of the account passwords.

- **`substrate/fleet-accounts.json` is the only copy of the passwords** for
  characters `m59-makefleet.mjs` created. It is gitignored. Never commit it,
  never print its contents into a shared transcript, and never delete it.

- **`[Channel] Flush` defaults to `No`**, and with it off every server log stays
  at 0 bytes for ever. This looks exactly like a hook not firing. The container
  turns it on; a native build may not have.

## LENDING CHARACTERS OVER THE INTERNET WITHOUT LENDING THE PASSWORD

There is no resume verb and no transferable session — `SynchedAcceptLogin` is the whole of
authentication and re-checks the password on every TCP connect, and the MD5 on the wire IS
the credential. So what moves is **authority**: the broker stays here holding the roster
and the sockets, and somebody else drives part of it through a door that can be shut.

```bash
node tools/m59-handoff.mjs mint --to "a guildmate" --agents t1,t2 --for 4h   # owner
node tools/m59-lend.mjs --port 8931                                          # owner, behind a tunnel
node tools/m59-mcp-attach.mjs --host <tunnel> --port 8931 --token m59g_...   # borrower
```

**A grant is FULL CONTROL by default** (`--safe` withholds the irreversible verbs), the
token is never stored, `fleet` comes back filtered to the granted characters, and
**there is no TLS** — put it behind a VPN or an SSH tunnel.
[`docs/m59-operations.md`](../../docs/m59-operations.md) has the argument for each of those.

- **PROD IS A VERSIONED DEPLOY OF MAIN, AND IS NEVER AHEAD OF IT.** `C:\code\m59-lab\prod-deploy`
  is a **git worktree** of this repository, checked out **detached at a `deploy-YYYY-MM-DD` tag**.
  Work lands on `main`; when it is worth shipping, cut another tag and move the worktree onto it.
  Rolling back is checking out the previous tag.

  ```bash
  node tools/m59-deploy.mjs --verify   # exit 1 on drift. For CI and for cron.
  node tools/m59-deploy.mjs --cut      # tag the trunk and print the two lines that ship it
  ```

  **Never check a branch out in the prod worktree.** The worktree was always shared — the objects
  were never in a separate repository — but a long-lived *branch* sitting in it is an invitation to
  commit there, and main then has no reason to merge it. That is the whole mechanism. On 2026-09-05
  prod was **fourteen commits and thousands of lines ahead** of main on `deploy-2026-09-02`,
  having already been rescued once (`f732112`, "adopt the five tools that only existed on the prod
  deploy branch"), and `Merge … 'origin/max-efficiency' into deploy-2026-09-02` appears **nine
  times** — it was not a deploy, it was an integration branch. The merge that reconciled the
  previous round silently deleted four lease guards.

  A tag cannot be committed to. `deploy-2026-09-02` and `max-efficiency` are both retired.

  **Runtime state under `substrate/` is not drift** — the fleet rewrites its own learning
  continuously and `--verify` exempts modified `substrate/*.json`. Untracked files still count
  everywhere: a `.superseded-handcopy` in production is exactly what this catches.

- **The private server is on `127.0.0.1:15959`, not 5959.** It is a native Windows
  `blakserv.exe`, its admin port moves with it (19998), and `docker ps` reports nothing
  because there is no container. A bare port check against 5959 returns `ECONNREFUSED`
  and reads exactly like "the server is down" — which is what the parent repository's
  notes still say, and it is wrong. Check the listening port of the running process
  before concluding anything is down.

- The compendium's sprites are not committed. `python tools/pull-client-assets.py`
  decodes them from a local client. Do not commit `compendium/assets/img/`.
- Do not commit anything a running fleet writes — `fleet-state.json`,
  `history/`, `recordings/`, `commissions/`. The `.gitignore` already covers
  them; do not add exceptions.
