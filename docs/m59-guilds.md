# Guilds

Split out of [`CLAUDE.md`](../CLAUDE.md). A command space that refuses in total silence.

For shared reagent storage, chest reserves and the 20% shared-money tithe, see
the [reagent coop](m59-reagent-coop.md).

## More than one guild in the roster

Since 2026-11-01 a roster may hold several guilds (two at first, up to four), usually
allied, each with its own hall, rent, chests and chest plan.
`tools/m59-guild-registry.mjs` keeps track of which guild is whose. Every chest, rent and
plan decision follows four rules, and `node tools/m59-guild-registry-test.mjs` (58)
checks each one:

- **A chest belongs to the hall it stands in, not to the reader's guild.** A reading is
  filed under the room it was taken in. `StorageCache.writeChest` refuses a reading with
  no hall room number (701–715), because a square such as `r18c6` names a chest in
  *every* hall. Hall 714 keeps the old flat layout (`storage/chests/<square>.json`) and
  reads it as 714 whatever room id an old file recorded: prod's files say 2569, which is
  an object handle. Every other hall uses `storage/chests/<room>/`. So a member of guild A
  using guild B's chests updates B's books.
- **Rent belongs to the guild Frular names.** His answer is "The `<guild>` owes …", so
  `writeRent` files it under that name (`storage/rent/<guild>.json`). The old `rent.json`
  still answers for the guild its sentence names, and never for any other guild.
- **Membership comes from each character's own `UC_GUILDINFO`.** The session asks once
  per login (`M59_GUILD_ON_LOGIN=0` turns this off). A roster lists every member by name,
  so one read records the whole guild in `storage/guilds/<guild>.json`; the newest roster
  wins. Alliances come from `UC_GUILD_LIST`. The registry never stores the password that
  the roster sends to a guild master.
- **Each hall has one owner, learned or declared.** The ways an owner gets recorded:
  - A chalice landing. Rescue lands in the rider's *own* guild's hall (`rescue.kod:125`),
    so the landing room is the server naming that hall.
  - The operator: `node tools/m59-guild-registry.mjs hall --room <n> --guild "<name>"`.
  - A one-time adoption, used only when flat chest readings already exist. 714 goes to
    the guild that the old `rent.json` sentence names, which is the guild that has been
    paying for it. If no rent reading names a guild, it goes to the only guild seen, and
    only while that guild is the only one. Login order cannot decide this.

What changes for the keeper:

- **The keeper sends its guild's errands to its own hall.** Deposits, stockpile draws and
  chalice cargo all go there, and use that hall's plan (`substrate/guild-plan.json` for
  714, `substrate/guild-plans/<room>.json` for any other hall), that hall's chests and that
  guild's rent (`guildStores()`). Until any hall is recorded *and* while fewer than two
  guilds are known, the hall is 714, as it always was.
- **Chests are worked only in a usable hall.** The keeper works the chests of the hall it
  is standing in only if all of these hold:
  - its passage is surveyed. 714's, 713's, 703's and 704's are (`SURVEYED_HALLS` and the per-hall
    `HALLS` table in `m59-guild-passage.mjs`), so every other hall is refused by name rather
    than walked with another hall's doors. **713 (the Hall of the Slaughtered Command,
    `guildh13.kod`) is three sections, not five:** foyer (r9c3, where a Rescue lands), hall
    proper (r5c28), chest room (r12c26). Its MAIN_DOOR (sector 4) is pressed from r3c7 /
    r3c8. Its chest room has **no door**: it is sealed by a wall, and the password said on
    r8c26 moves the speaker to r10c26, said on r9c26 to r7c26 (`WalkThroughSecretWall`,
    `guildh13.kod:191`). A character that is told "secret door" and waits for a ceiling to
    lift there will wait for ever.
    **703 (the Den of Shadows, `guildh3.kod`, Rizzo's Revenge) is three sections and its
    secret door is an ELEVATOR:** foyer (r5c4, viTeleport), hall proper (r12c16,
    viInner_teleport), far bank with both chests (r27c9; chests r26c9 and r29c9). ENTRANCE
    (sector 1, a ceiling) is pressed from r5c7 / r5c8. BRIDGE (sector 2) is a **floor**, and
    only the bridge's two end platforms (north r17c13-14, south r20c15-r21c17); the span
    between them is fixed at 654. The platforms rest UP at 654, 154 above both banks, so the
    bridge is a wall from either side. The password (said outside the foyer) drops both to
    500 at speed 16; a 10 s timer from the saying raises them again, and a saying while it runs
    is ignored. So the passage (`door.lift`, `rideLift`) says it on the bank (r16c14 or
    r22c16), steps onto the near platform when it is within a step of the bank, rides it up,
    walks the span, says it **again** on the far platform and steps off when that is down —
    the operator's "say it twice while riding it, first to go up, then for the elevator down".
    About 30 s a crossing. **Assumption to confirm live:** the river is treated as a moat
    (`HALLS[703].moat`, squares whose centre floor is below 497). The step mask itself lets a
    body wade it at r13-16 cols 16-18 and the server marks every river square walkable, so a
    plain walk could reach the chests without the bridge; section membership, and every
    baked 703 rail, refuse the water so the passage takes the lift. The lift's heights and
    masks are in `substrate/m59-ceiling-doors.json` (a `kind: 'floor'` door, opted in by room
    in `m59-ceiling-doorbake.mjs FLOOR_LIFTS`), so the live geometry follows the platforms
    from their sector-height packets (ANIMATE_FLOOR_LIFT, type 4).
    **704 (the Wryn's Keep, `guildh4.kod`) is four sections and its secret door is a run of seven
    FLOORS:** foyer (r50c27, viTeleport), hall proper (r40c25, the centre corridor and the great
    hall), west wing (r18c16, viInner_teleport, which lands in the wing), chest room (r41c15; chests
    r43c12, r43c15, r43c18). The entrance (sectors 1-3, a ceiling run) is pressed from r44c25 /
    r43c25; WESTDOOR (sector 4) from r29c22 / r29c19. STORAGE is sectors 8-14, a band of floor at
    256 on the south edge of row 38 (cols 13-16): the password, said outside the foyer, lowers them
    to 132 one second apart, and 10 s after the last one starts they rise again from sector 8. So the
    passage says it on r38c16, waits for sector 14's packet and its fall (~14 s), and steps to
    r39c16 before ~16 s; out the same way from r39c16. **Not walked live yet:** by the kod's numbers
    the window between the last floor down and the first rising is about 2 s. The east wing and the
    master's / assistant's rooms are off the line; a journey out of them is left to the ordinary
    door chain (`offPassage: 'router'`). **First live walk, 2026-12-13 (Fozzie):** the entrance and
    WESTDOOR worked; six sayings on r38c16 got no sector-14 packet within the wait. A refusal now
    names which storage floors moved since the saying ("no sector of the run moved at all" means the
    door did not take the word, or its counter is stuck past 6), a run that has started is waited for
    to its deadline rather than 7.5 s, and a retry waits the 23 s cycle. **That walk predates the
    recorded 704 password:** the prod secrets sidecar was last written 2026-12-13 14:34 PST, after
    the 2026-12-12 evening attempt, so the next live try is the first with the operator's word.
  - its owner is our guild or an ally.
  - the character's rank is at least sir (`hallHere()`).
- **A depot hall overrides the own hall for stores, by local order.** `substrate/hall-depot.json`
  (gitignored; shape `substrate/hall-depot.example.json`; `node tools/m59-hall-depot.mjs` shows what
  it decides for each guild) names one surveyed hall as the fleet's depot. Every errand that names no
  hall (`hallDrawSteps`, `hall-draw`, `depot-stock`, `depot-deposit`) defaults to it; with
  `"keeper": true` a keeper's own stores (`stockHall()` → `guildStores()`, `withdrawFromStockpile`,
  guild-want deposits) use it too, but only when the registry says the depot's OWNER admits that
  guild (itself or one of the owner's allies, rank ≥ SIR: `CanEnter`, `ghall.kod:1039`; chests:
  `ReqTakeFromGuildChest`, `ghall.kod:1386`). The plan read is the depot's
  (`substrate/guild-plans/<room>.json`) and the rent its owner's. `guildHall()` is unchanged: the
  chalice still lands in the rider's own hall. No file: everything as before.
- **Hall passwords are kept per hall room.** The door checks the *owner's* password
  (`ghall.kod:965`), so in an ally's hall the ally's word opens it. Record one with
  `node tools/m59-hallsecret.mjs set --fleet <f> --room <n> --password <w>`.
- **Pages pick a hall with `?hall=<room>`.** This applies to the Inventory board, the
  planner's GUILD HALL sheet and the Guild Chest page. The picker appears only when there
  is more than one hall.

Rent payments to Frular are public and separate from the secret chest visit.
After each payment, the payer uses FleetScript's shared NPC-speaking method to
approach Frular, verify it is within hearing range, and ask `rent`. It waits past
its own echo and unrelated messages for the actual rent answer, and refreshes
the shared rent cache. An unsuccessful approach prevents speech and leaves the
new balance unknown.
Payment receipts and the durable daily tithe book retain `due_after`,
`credit_after`, `rent_checked_at`, and `rent_check_ok`. A failed balance check
reports an unknown balance while retaining the verified payment; it never
repeats the payment or substitutes the previous cached balance for a fresh answer.

- **A GUILD COMMAND IS REFUSED BY TOTAL SILENCE — NOT A SENTENCE SPOKEN TO THE ROOM, WHICH
  IS THE REFUSAL EVERYTHING ELSE IN THIS FILE WARNS ABOUT, BUT NOTHING AT ALL.**
  `User.UserGuildCommand` (`user.kod:4848`) tests the caller's command bitmask and, when the
  bit is absent, takes the else branch: `Debug("Player ... trying to use a guild command he
  doesn't have!!!")` and returns. That line goes to the **server log**. The player is sent no
  message, no resource string, nothing on the wire. So for fourteen commands — invite, exile,
  set_rank, abdicate, vote, disband, the four alliance/war verbs, abandon_hall, set_password
  — an under-ranked send is **byte-for-byte identical to one that worked**.

  `m59-guild.mjs` is therefore a permission check that runs BEFORE the send, against
  `piGuild_commands` as the server itself handed it over in `UC_GUILDINFO`. Ask with the
  FLAGS, not with the rank: `ResetPowers` only re-runs on a rank change (`guild.kod:562`) and
  `RemoveGuildCommand` exists, so a bit can be missing from a rank the table says holds it.
  `mayI()` accepts either and says which it used.

  **The rank table has an asymmetry somebody will try to tidy up.** Invite is **LORD (3)**
  while exile and set_rank are **LIEUTENANT (4)** — there is a rank that can recruit and
  neither expel nor promote. `set_password` declares no `viRank_needed` of its own and
  inherits `GuildCommand`'s default of **MASTER** (`guildcmd.kod:41`); reading the absent
  declaration as "unrestricted" is the natural mistake and is wrong in the permissive
  direction.

  Four more things that read backwards:

  - **THE INVITATION IS AN OBJECT IN THE INVITEE'S PACK AND IT DIES IF EITHER OF THEM WALKS.**
    `SomethingLeft` and `OwnerChangedOwner` (`invitat.kod:145,155`) both delete it when the
    inductor OR the inductee leaves the room. It lives **two minutes** — `SELF_DELETE_DELAY`
    is 120000, and the invite command's own description resource saying "1 minute"
    (`gcinvite.kod:22`) is wrong. And `CheckInvitationList` allows the inviter exactly **one
    outstanding invitation**, refused with `return FALSE` and no message. So inducting a
    fleet is strictly serial with both parties standing still; a fan-out reports twenty
    successes and inducts one. `guild action=induct` is that choreography, and it plans
    unless `apply` is true.
  - **JOINING NEEDS `PFLAG_PKILL_ENABLE`, AND SO DOES FOUNDING.** Base max health 30 sets it
    (`EvaluatePKStatus`, `player.kod:11047`). Under that, `use` on the invitation is refused
    — *after* the inviter has burned its one slot for two minutes. Every character in this
    fleet is well past it.
  - **A HALL NEEDS THE GUILD MATURE, WHICH IS TICKS AND NOT A CLOCK.** 30 maintenance ticks
    of 6 minutes — three hours — for a plain guild, 60 for a secret one, and the tick only
    counts down while a member is logged on (`guild.kod:692`). **The last tick is conditional
    on three members** (`guild.kod:705`): a two-member guild holds at 1 for ever, three hours
    in, looking finished. Price is `quality * 5000`; `GetRentValue` is **hourly** but the
    packet carries `24 *` it, so the wire figure is a day.
  - **THE 50,000 WAR FORFEIT IS PREPAID RENT, NOT A PURSE.** `declare_war` is refused unless
    the guild's rent account is that far in credit (`guild.kod:2290`), so no character
    carrying the sum satisfies it. And only a **mutual** war can cost it: `UC_GUILD_LIST`
    carries four id lists and the last two are the one-sided `declared_*` forms, which the
    `guild list` action keeps separate for exactly that reason.

  Founding is 5,000 from the **purse**, not a bank balance (`system.kod:243`), standing next
  to Frular in **room 700, The Guildmaster's Hall** in Barloque. **There is no way to rename a
  guild** — the only correction is disband and pay again — so `validateGuild` checks the name
  and all ten rank titles first. Ten, not five: five ranks × two genders, flat, in the order
  `user.kod:1697` reads them, and the wrong order does not error, it gives every woman in the
  guild a man's title for the life of the guild.

  **SPREADING A GUILD ACROSS A FLEET IS A DIFFERENT OPERATION FROM GATHERING ONE, AND ONLY
  ONE OF THEM IS FREE.** `guild action=induct` walks everybody to one room, which costs each
  of them its errand. `guild action=spread` walks nobody: it asks each guilded character who
  is ALREADY standing next to it, invites those, and promotes them so they can do the same
  wherever they drift. A fleet that hunts together converts itself over a few rounds for the
  price of no travel at all — and a round that invites nobody stops early rather than
  spinning.

  **`promote_to` defaults to 4, lieutenant, and 3 would not do.** Rank 3 (lord) is enough to
  invite but NOT to promote — `set_rank` needs 4 — so a fleet promoted only to lord would
  recruit one generation and then dead-end, every new member able to invite and none able to
  pass the power on. That asymmetry is reported per invitee rather than silently leaving a
  member who cannot continue the chain.

  **WHO COUNTS AS OURS IS MATCHED BY OBJECT ID AGAINST THIS BROKER'S OWN LIVE SESSIONS,
  NEVER BY NAME.** `prod` is a shared server with real players on it and an invitation is an
  outward-facing act addressed to a stranger. Names are chosen by their owners and two
  characters can be made confusingly alike; a session's object id is the server's own answer
  to "is this a character this broker is driving". The map is rebuilt every call, because a
  rejoin changes the object id and a stale one could carry an id that now belongs to somebody
  else.

  **A RANK IS A SEAT AS WELL AS A PERMISSION, AND ONLY ONE RANK IS RATIONED.**
  `MAX_LIEUTENANT = 2` (`guild.kod:49`): `NewLieutenantOkay` counts the members already at
  rank 4 and refuses the third. `NewLordOkay` is two lines whose own docstring says
  *"Currently, always returns TRUE"*, so **lord is unlimited**. Measured live 2026-08-12:
  Piggy promoted Lew to lieutenant and was then refused for five more, all of whom stayed
  apprentices — **and the refusal goes to the PROMOTER, so from the member's side it is
  silent**, which is how a spread can report five promotions and produce one. So "promote
  everyone to the second-highest rank so they can recruit too" is not possible and is not
  needed: **invite needs only LORD**, which is uncapped. `promote_to` defaults to 3 for that
  reason, and `guild action=promote` exists separately because a promotion — unlike an
  invitation — needs neither the same room nor the same moment.

  **THE HALL LIST AND THE FOUNDING PRICES ARE PUSH-ONLY, AND WHAT TRIGGERS THEM IS A
  SHOPPING REQUEST THAT DELIBERATELY SELLS NOTHING.** There is no `UC_GUILD_HALLS` request:
  `merintr.c` lists it in the incoming table and NOT in `user_msg_table`, and `user.kod` has
  no branch for it — sending one reaches *"got unknown UserCommand"*. This repository had
  such a sender and it was silent in the usual way. What produces both dialogs is
  `GuildCreator.GetForSale`, whose own docstring calls itself hacky: *"user.kod:UserBuy()
  aborts if it gets $ returned from here, so we can use it as a hook"* (`gcreator.kod:250`).
  So **`shop` at Frular looks like a merchant with nothing for sale, and that is the same
  call**. A hall list can only be obtained standing in front of him.

  **AND THE SILENT-REFUSAL RULE IS NOT ONLY ABOUT PERMISSION BITS.** `guild action=spread`
  had two live failures that both came from trusting the wrong source for membership. A
  fresh broker found ZERO inviters inside a guild of six, because `client.guild` is filled
  only by `UC_GUILDINFO` and **nothing volunteers guild membership at login** — unlike
  health or equipment. Then a whole round spent eleven inviters on one character who was
  already a member, each told *"This person already belongs to your guild"* and none getting
  a scroll, which the slot-guard read as a burnt slot. **The roster is the answer to both**:
  `UC_GUILDINFO` carries every member's OBJECT ID (`user.kod:2020`), the same id our sessions
  carry, so one read identifies the whole fleet exactly. Ask the guild, not the characters.

  **PAYING RENT IS AN OFFER THAT THE SERVER REFUSES, AND THE REFUSAL IS THE SUCCESS.**
  `GuildCreator.ReqOffer` (`gcreator.kod:325`) intercepts the offer, sums its value,
  subtracts it from the payer's purse, credits the guild with `PayRent`, says *"I thank thee
  for thy payment"* — and returns FALSE, which cancels the trade. So the dialog closing with
  nothing handed over is exactly what a successful payment looks like, and the only proof is
  the purse going down. **`m59-tithe.mjs` owns all of that** — the payment, the rent parser,
  Frular's constants, a durable once-per-day book keyed `<fleet>-<agent>`, and the
  `guild_tithe` keeper policy that lets a bot tithe out of its sale proceeds without being
  asked. `m59-guild.mjs` re-exports the rent half rather than keeping a second copy: both
  files grew a `parseRentLine` on the same afternoon, from the same kod, and agreed by luck.
  The broker's `tithe` tool is a thin wrapper over that module and writes to the book **only
  the verified purse delta**, never the amount offered — recording the offer would make a
  refused tithe look paid for the rest of the day, which is exactly the day the fleet would
  then skip. The book's fleet name goes through `fleetName()`, the same resolver as every
  other fleet tool: the keeper had its own argv/env reading with a literal `default`
  fallback, so a broker started with no `--fleet` but a recorded `substrate/fleet-default`
  wrote `default-t14` while the tool read `prod-t14`, and `paid_today` would have read zero
  all day. **And the balance is prose sent once, exactly like a bank balance**: no packet,
  Frular answers the spoken word `rent` (`gcreator.kod:97`).

  **UNVERIFIED, 2026-08-12: Frular did not in fact answer `rent` when asked.** Piggy, a
  guildmaster standing in room 700, said it twice and got back only its own echo — and got
  nothing for the other keyword branch either (a guildmate's name, which `SomeoneSaid` should
  answer with active/inactive for a speaker of rank LORD or above). `MOB_LISTEN` is set
  (`gcreator.kod:74`), so either the speech never reaches his `SomeoneSaid` or something
  earlier in `Monster.SomeoneSaid` (`monster.kod:2581`) returns first. **Do not treat
  `tithe action=status` as working until somebody reproduces it**; the parser is pinned
  against the three sentences and is fine, but nothing has yet produced one. The paying half
  does not depend on it — `ReqOffer` is a different path entirely — though that too is
  untested against a guild that actually owes rent.

  THE SIGN IS THE WHOLE
  MEANING — *"owes N coins"* is a debt, *"has a positive balance of N"* is credit already
  negated for display. Worse, *"Thou belongest to no guild, and thus owest no rent"* CONTAINS
  the zero-rent phrase, so a parser that tests for zero first reads "this character has no
  guild" as "this guild owes nothing".

  **The Bookmaker's Guild House is room 714 and the general price formula gets its rent
  wrong.** Quality 5, so 25,000 to buy — but it overrides `GetRentValue` with a doubling of
  its own (`guildh14.kod:191`), giving 500/hour and **12,000 a day**. On a non-PK server
  that coincides with the non-PK doubling and one of the two is invisible; on a PK server the
  general formula would understate it by half. `KNOWN_HALLS` carries the real numbers with
  the citation, and `guild action=fund_hall` plans the pooling — **plan only, always**,
  because executing it is a dozen bank trips by characters whose keepers own their movement
  and money already moved cannot be rolled back. A hall is paid from the **buyer's purse**,
  so every banked contribution is a detour to Tos or Jasper first — never Barloque.

  `node tools/m59-guild-test.mjs` (192) pins the permission check, the four packet layouts
  against server-built fixtures, the title ordering, the rent sign and its overlapping
  sentences, the Bookmaker's override, and the pooling arithmetic.
