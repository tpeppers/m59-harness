---
paths:
  - "tools/m59-client*.mjs"
  - "tools/m59-parse*.mjs"
  - "tools/m59-broker.mjs"
  - "tools/m59-keeper-process*.mjs"
  - "tools/m59-teachprobe*.mjs"
  - "tools/m59-ally*.mjs"
  - "tools/m59-reveal*.mjs"
  - "tools/m59-makefleet*.mjs"
  - "docs/m59-protocol-traps.md"
---
# Wire, kod and the shape of a reply; object ids; the payload rebuild

*Loaded by Claude Code when a file matching `paths` above is read or edited. Moved verbatim from the root `CLAUDE.md` on 2026-12-08, which now carries only what every session needs; `node tools/m59-claudemd.mjs --check` holds that line. Add to this file, not to the root.*

## Traps that will waste your time if you do not know them

One line each. **Every one of these has cost somebody a session**, and the sentence here
is only enough to make you go and read the entry — none of them is safe to act on from
the summary alone.

**Silence is the default failure mode of this game.** A merchant refusal is a sentence
spoken to the room, not an error on the wire. A guild command you lack the bit for sends
nothing at all. A skill you cannot learn is simply absent from the shop list. A malformed
character request is silently replaced with `3/1/4/1/5/9`. **No error has never meant
success here** — verify by reading the world back.

**AND SOME OF THAT SILENCE WAS OURS. ANY CONCLUSION OF THE FORM "THE SERVER SAID NOTHING",
REACHED BEFORE `6cc1fe4`, IS UNSAFE.** `M59Client.check` threw away every message whose format
string read FEWER parameters than the server sent — a perfectly decoded sentence, discarded
because four unread bytes left the cursor short of the end. Nothing kod does stops a spare
parm, so this is a CLASS of message, not one line. Measured 2026-09-18: Priestess Qerti'nya
answered six questions and the fleet heard two; the four it lost were every ability above the
disciple gate, announced with `#parm1=<ability name>` against a string containing no `%s`
(`monster.kod:4511`, `temples.kod:18`). The refusal that says *"you are not my disciple"* was
the one sentence this harness could not receive.

Because the game's whole idiom is refusal-by-silence, a dropped message and a genuine refusal
were indistinguishable — so the three traps in the paragraph above are exactly the shape most
likely to have been misread. `doneFormatted` in `tools/m59-parse.mjs` now counts trailing whole
words as unread parameters (`unused_parms`) after a format that RESOLVED, and still fails a
truncated tail. **A keeper picks that up only when it restarts**, so until every keeper on a
fleet has been through one, prefer a DIFFERENTIAL reading — ask something you know answers,
then the thing in question, and read the difference. `tools/m59-teachprobe.mjs` prints
`DROPPED <what>: <why>` for exactly this.

Wire, kod and the shape of a reply — [`docs/m59-protocol-traps.md`](../../docs/m59-protocol-traps.md):

- A `send` reply names its RECEIVER before its answer, so a bare `/OBJECT (\d+)/` reads the wrong number.
- Three messages refill a vital and only one of them clamps; `GainHealth` caps at TWICE the maximum.
- Max mana LOOKS stored and is recomputed on every login.
- `create automated` makes a character with zero in every attribute, for ever. Use `m59-makefleet.mjs`.
- What you CARRY and what you are WEARING are two different lists; `client.equipment()` is the only answer.
- Ability levels are PUSHED — read once and keep, and never search `statsById` by name.
- The weapon proficiencies are called "mace fighting", "fencing" and "wielding", not what you would guess.
- `emit(kind, data)` spreads `data` over the event, so a payload field called `kind` silently wins.
- Looking at a player is `UC_LOOK_PLAYER`, not `BP_LOOK`; a packet nobody parses looks exactly like one nobody sends.
- An object id is a HANDLE: renumbered on every save, recycled within hours, and `look_at` sometimes answers with the previous call's object carrying its own wrong id.
- A description REPLACES the look text, clearing is not undoing, and the wire is Latin-1.
- `PF_*` is an ENUM, not a bitmask: `flags & PF.KILLER` is true for every Dungeon Master.
- The server's own safety flag already refuses ordinary players and allows murderers — leave it on.
- Self-defence needs a grudge AND a live flag AND the safety; the grudge book is fleet-wide and gitignored.
- A keeper PROCESS has to hold its own roster source, or it calls the whole fleet strangers — and a fleet-mate you turn red by hand is then shot by everyone with a false grudge. Statler, 2026-08-27.
- One or two of the five Underworld portals are unlit at any moment, not all of them, and an unlit one is silent.
- **`approach` is dead on every keeper-backed character, which is every character on every fleet** — the World is in the keeper and the broker holds a snapshot, so it answered `s.world.approachSquare is not a function`. Getting near an NPC is `walk_to` for the distance then `crawl_to` for the last few squares; only `crawl_to` asks the keeper what it can step onto.
- **"Another player" is not an ally.** A buff or heal goes only to a fleet-mate or a named friend, and never to anyone in the war book, the grudge book or a PvP-death record — `allyVerdict` in `tools/m59-ally.mjs`. Beaker blessed Morpheus thirty seconds after he killed six of ours, 2026-10-03.
- `who` is a KEEPER op now (`/action who`, `KeeperProxy.who()`); it was `c.players is not a function` on every prod character. Read-only by contract, and `refreshed` / `last_refreshed_ms` say how fresh the list is.
- A priestess sells NOTHING above level 2 until the character has done her school's DISCIPLE quest — say `disciple` to her from within FIVE squares, which is tighter than she can hear from. Four schools have one; Riija and Jala do not.

- **AN OBJECT ID IS A TEMPORARY HANDLE, NOT A NAME. DO NOT TRUST ONE, ANYWHERE.**
  Every id the server hands out — an item, a room, a monster, a player — names a *handle to a
  thing* rather than the thing. Operator, 2026-09-12: *"object IDs are better thought of as
  temporary handles. They don't even survive a system save."* Four separate ways this has cost
  us, and they fail in four different directions:

  **They are RENUMBERED on every system save**, alongside garbage collection. `c.room.id` is a
  live object id, so a post-mortem keyed on `1589` becomes unreadable the moment the server
  saves: an audit of stall decisions came back grouped as `{6: 29, 1581: 5, 1589: 12}`, which
  names no room anybody can go and look at. Use `world.room.num` — the map's own number, which
  does not move.

  **They are COMPARED, and a renumbering reads as movement.** `prev.room === last.room` is half
  the "has this character moved" test, so a mid-session renumber makes one room look like two,
  which silently resets the wedge detector — the same shape as the stillness bug that killed
  Cccc, arriving by a different door.

  **They RECYCLE within hours.** Measured over three days, 23% of stored ids named a DIFFERENT
  object by the end. A stale id does not merely fail to resolve; it can resolve to somebody
  else's property, which is worse than an error and looks exactly like success.

  **And a reply can carry the WRONG id in its own `id` field.** Measured on prod 2026-09-12,
  three rounds of `look_at` against one character's own pack:

      round 1:  ok 8325->8325      ok 8268->8268      ok 8334->8334
      round 2:  MISMATCH 8325->8334   ok 8268->8268   ok 8334->8334
      round 3:  ok 8325->8325      MISMATCH 8268->8325   ok 8334->8334

  Each mismatch returned the object the PREVIOUS call ended on — a request/reply correlation
  race, reproduced independently by two sessions with different items. Two calls in nine, and a
  single call looks perfectly fine. Anything that reads a description and does not re-check the
  id it got back is reading another item.

  **AND SOME IDS ARE NOT IDS AT ALL.** On the keeper-backed path — which is every character on
  prod — `equipment` does not report the server's ids. It REBUILDS the equipped list from names
  alone and synthesises an id as a negative counter — `m59-broker.mjs`, `KeeperProxy`'s
  `equipment()`: `equipped: (s.equipment ?? []).map((name, i) => ({ id: -1 - i, ... }))`.
  (CITE THE SYMBOL, NOT THE LINE. Two sessions cited this same code as `:1892` and `:1897` and
  both were right — one read the trunk checkout, one read prod-deploy, and the checkouts had
  diverged. A kod citation is stable because a report pins `repo_commit`; a harness-to-harness
  line number is pinned to nothing and rots the moment two trees differ, which is always. A
  symbol survives a rebase.) Measured live
  2026-09-12: every equipped item on prod answers `id: -1`. A negative id is an ARRAY INDEX
  wearing an id's field name, so handing one to another tool addresses nothing — and it reads
  back perfectly, because it is a number in a field called `id`. Treat a negative id as a
  refusal to answer, never as an answer.

  **So: prefer a name to an id, re-read before you act, and check the id that comes back.** A
  room is `world.room.num`; a character is its name; an item is a row re-read from `inventory`
  immediately before use. And an id resolved BEFORE the thing exists names nothing at all —
  `act` freezes its arguments when a fleetscript's step list is compiled, so a shilling stack
  id resolved before the withdrawal leg is a reference to an object that does not yet exist.
  That is what `verify` is for: it is handed `call` at RUN time.

- **ADDING A FIELD TO A PAYLOAD IS A THREE-FILE CHANGE, BECAUSE `KeeperProxy` REBUILDS
  RATHER THAN SERIALIZES.** Two places turn a client object into a tool's reply — the
  broker's own serializer and `m59-keeper-process.mjs` — and a third, `KeeperProxy` in
  `m59-broker.mjs`, RECONSTRUCTS a client object out of the keeper's `/state` snapshot by
  naming each field explicitly. Anything not named there is dropped, silently.

  **Every character on prod is keeper-backed, so that rebuild is the path `inventory`,
  `status`, `equipment` and `abilities` actually take for all twenty-three of them.** A
  field added to the two serializers and not to the rebuild is therefore live in the two
  places nothing reads and absent from the one place everything does. 2026-09-12: `rarity`
  — the grade that says an item is unidentified — was added to both serializers, and
  `m59-reveal.mjs sweep` answered "nothing in the fleet reads unidentified" while the
  keeper's own `/state`, read thirty seconds earlier, showed an unidentified wand and mace
  in Rizzo's pack. The comment directly above the rebuild already states the invariant —
  *"every reader downstream is written against a real client object and must not be able to
  tell which side produced it"* — and the field list under it had not kept up with it.

  So: **verify a new field through the BROKER on a keeper-backed character, never only
  through the keeper.** Reading it back from `/state` proves the half that was never in
  doubt. This is the same family as [`status` having two shapes](../../docs/m59-keeper.md) and as
  an object id that names a different object: a value that looks present and is not.

## SAY_RADIUS clips both ways, and the reply reaches every fleet-mate in earshot

Speech to a monster that is not MOB_FULL_TALK is dropped beyond squared distance 50 in squares
(`SayRangeCheck`, `holder.kod:604-627`), AND the NPC's SAY_RESOURCE answer is posted with
`Post(owner,@SomeoneSaid)` through the same check, so it reaches only users within about seven
squares of the NPC. Two consequences: a word said from across the room gets no answer and no error
(`m59-sayrange.mjs` decides before speaking; null is "unknown", never "heard"), and every keeper of
ours standing near the NPC receives the SAME reply on its own socket. Anything that records NPC
answers must claim the ask fleet-wide and de-duplicate by utterance (`m59-faction-ask.mjs`
`reserveAsk`/`inflightAt`, `uttKey`), or one sentence is written once per keeper. Player-to-player
speech is NOT clipped: every player in the room hears the word.
