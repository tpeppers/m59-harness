# Money, merchants, gear and supply

`island-bows maxBows=true` buys the requested arrows first, then requests as
many practice bows as the remaining purse can pay for. The existing shop tool
clamps that order to weight and bulk. Live quotes and confirmed inventory/cash
changes are recorded in ignored `substrate/courier-purchases/` receipts.
Ambiguous purchases are never resent; short or refused orders are recorded
and the trip still attempts the return.

Courier loss overhead is lost cash plus cargo at acquisition cost divided by
cash plus cargo delivered home. Equal loads with half lost and half delivered
have 100% overhead. Held capital is reported separately. Cargo-only loss
overhead divides the same loss by delivered cargo cost, so returning unspent
cash cannot conceal a costly supply delivery. No deliveries or unreconciled
capital produce an unknown ratio, not zero. Worn kit and consumed provisions
are outside this cash-and-cargo measure unless separately priced.

Gauntlets have their own default equipment slot. The keeper equips usable,
unreserved pairs after looting and during its periodic empty-slot check;
`wear_best` includes them too. Existing armour, shield and helm slots are
independent. Gauntlets' +1 damage is an attack bonus, not damage absorption
(`gauntlet.kod`); their +15 defence alone makes wearing a sound pair preferable
to an empty slot. Broken, cursed, unrevealed and reserved items remain excluded.

Split out of [`CLAUDE.md`](../CLAUDE.md). Who buys what, what a loadout is, what a guild want is, and every way a trade can succeed while moving nothing.

## Who will actually pay you

- **"BUYS ANYTHING" IS USUALLY A ROBBERY, AND BOTH THE FLAGS AND THE INDEX SAY IT
  CHEERFULLY.** `substrate/m59-merchants.json` reports `buys_anything: true` for the
  bankers, and the object's affordances include `buy`. Both are accurate and neither
  means it will pay you. **Skivlat takes what you hand him, says thank you, and gives
  nothing back** — it is a trick played on new players, and nothing on the wire
  distinguishes it from a sale. This nearly emptied the fleet: a town-selling change
  was one trip away from handing twenty-one packs, 1,864 units of mushroom, gem and
  tooth, to a banker for nothing.

  Three different NPCs answer to "buys anything" and only one is a market:

  - **Roq** — the only NPC known to buy an unlimited quantity of anything. It is the
    Barloque assassin (`assassin.kod`, `Assassin is BarloqueTown`) and it is **not in
    the merchant index at all**, which is why nothing has ever sold to it. **Izzio** and
    the island vendor are close to it with rules of their own. **And this fleet no longer
    goes there**: the road into "A shadowy corner" (room 110) crosses a lupogg's ground
    with a jump in it, characters kept colliding with the lupogg on the jump and being
    eaten for a sale that pays poorly, so 2026-08-27 every prod character carries
    `banned_destinations: [110]`. That key is the general form — rooms a character must not set out
    for, for any reason the keeper can generate (sell, bank, farm). A destination ban,
    not an avoidance: a route that merely passes through one is not rerouted; a trip whose every
    destination is struck is dropped and noted once, never re-routed. It is an ORDER, so it
    lives in the roster, not here.
  - **The Ko'catan counters** are on `SELL_TO` since 2026-10-27, each for what its kod `ObjectDesired` takes: Ixla
    cha'Totlak (smithy, 2003: wearables and weapons), Pacal ix'Anoak (store, 2004: almost anything, finite shelf), Tepal
    ix'Zonak (tailor, 2006: gems and sundries) and Zala ix'Mecya (apothecary, 2002: non-gem reagents). All four are
    `MOB_BUYER`, which counter-offers cash at item value less markup (`monster.kod`). Before this every island sell trip
    stood at the smithy for ever. A circuit stop with no trusted buyer now ends as "sold nothing" and the circuit moves
    on; a failed sale is retried once. The circuit is smithy (2003), Zala (2002), tailor (2006) and **the store last**
    (2004): Pacal pays what the specialists pay (60% of value) but holds a finite shelf, so he is the catch-all.
  - **On the island a sell trip sells the island reagents** (2026-10-27, `m59-island-sale.mjs`). Dragonfly eye, rainbow
    fern, web moss, kriipa claw, yrxl sap, uncut and polished seraphym and shaman blood are what the island's farms drop
    (`avart.kod`, `dflyt.kod`, `avarsht.kod`), and every one is a non-gem reagent Zala buys: a NumberItem is
    `ITEMTYPE_REAGENT` (`numbitem.kod:40`), so seraphym is a reagent, not a gem. Packs filled with them because three
    things held them back: **rainbow fern scored as a weapon** (`/bow/` in "rain-bow"; `weaponScore` now asks the item
    index first, `isKnownNonWeapon`), the guild plan's **`everyone` dispel reagents** were held whole for a mainland hall
    chest a few short, and a mainland dispeller's **shortfall** held them as "wanted by the fleet". On Ko'catan a hold
    for a delivery the island cannot make no longer holds an island reagent (`islandSaleRelease`; the hall run is not a
    stop on an island trip), and each island reagent the loadout has no row for gets a carry ceiling of ten casts of
    what the character can cast with it, usually zero (`saleLoadout`). The character's own `protect_items`,
    `vault_items`, loadout keep list and carry rows still win. Off the island nothing changed.
  - **A sell trip goes at 90% of either weight or bulk** (`SELL_AT_LOAD`, operator 2026-10-27; it was 85%), the fuller of
    the two against `1700 + might*20`. Island reagents bind on bulk.
  - **The East Tower gate is a loot cap on the island** (2026-10-27). The guard lets 2 weapons and one each of armour,
    helmet, gauntlets and shield into the jungle, worn pieces included (`GATE_LIMITS`). So on the island the looter
    leaves a capped wearable on the floor once the character holds the limit, and nerudite ore or alcohol always
    (`gateCapFilter`, `gateLootCap`); body armour is bought at Ixla's smithy (chain, nerudite -- there is no leather on
    the island). If the gate still refuses, the first refusal sends the pack to the island counters, and a refusal three
    minutes to an hour after that walks to the Ko'catan vault (2005, inside town) and deposits the excess by exact id,
    never the worn piece (`kocatanGateVault`, `depositInVault({ids})`).
  - **The two vaults**, one mainland (Barloque) and one on the island. They "buy"
    anything and sell it back for about a shilling. They are **storage, not a market** —
    and storage that SURVIVES DEATH, which is the only thing in the game that does. That
    makes them the right tool for holding something the fleet will need later rather
    than dropping it on the next corpse, and for one character to leave something where
    another can collect it. Never sell into one by accident.
  - **Everyone else claiming it** — assume the robbery.

  So selling is an ALLOWLIST, not a check: `SELL_TO` and `NEVER_SELL_TO` in
  `m59-skills.mjs`, via `trustedBuyer()`. Being wrong about a buyer costs the whole
  pack; being wrong about a walk costs a walk.

## Money: banks, purses and signet rings

Shopping posts its purchase quantities, expected cost, reserve and purse shortfall before
departure (`shopping cost posted`, and `purchase_funding` in keeper status). The same
`purchasePlan` arithmetic sizes the withdrawal and the merchant order. Prices before a
visit are estimates, using previously seen quotes or the known food/reagent prices;
unpriced items are explicit. A live merchant quote is checked again before spending.

A bank withdrawal is a required dependency of an underfunded purchase. The keeper routes
to a reachable bank, asks for that account's balance, withdraws the exact shortfall, and
verifies the resulting purse. Tos/Jasper and Ko'catan are separate accounts. A resolved
withdrawal call alone is not success. Missing receipts, survival interruptions and failed
merchant approaches leave the shopping step pending. A confirmed insufficient balance
defers the purchase and lets the bot return to its assigned farming room. Poor farming
uses `no_food_vigor_floor` (70 by default) while preserving the fed settings. New funds
reopen shopping; otherwise `poor_supply_retry_ms` controls the recheck interval. Setting
`poor_farming: false` retains the mandatory waiting behavior. Selling
loot may precede funding; depositing surplus preserves the posted purchase budget.

If a quote requires more money, the keeper banks again and then reacquires the merchant
and item IDs before buying. Reagent orders carry the full requested quantity, split into
the protocol's bounded batches, and inventory gains confirm delivery. Offline regression:
`node tools/m59-purchase-funding-test.mjs`.

- **A BANK BALANCE IS PROSE, IT IS SENT ONCE, AND A WITHDRAWAL DOES NOT STATE IT.**
  There is no packet for the balance. The banker says it out loud — `Lm_bnkr_balance`,
  `monster.kod:136` — and never mentions it again, so the only way to *read* one is to
  walk a character to a counter and ask. That is why it is caught off the event stream
  and written to `substrate/banks/<character>.json` the moment it goes past, exactly as
  abilities are. `node tools/m59-bank.mjs` reads the whole fleet's balances back without
  moving anybody; the `fleet` tool carries `purse` and `banked` on every row.

  Two things about it are counter-intuitive. **A withdrawal reports the amount handed
  over, not the new balance** (`Lm_bnkr_did_withdraw`, `monster.kod:144`), so that one
  figure is arithmetic against the last stated balance and is flagged
  `observed: false` — do not report a derived number as though a banker said it. And
  **there are two accounts, not one per town**: Jasper and Tos both pay into bank 1,
  because `BANK_BASIC` and `BID_TOS` are both `1` (`blakston.khd:1275`) and `JasperBanker`
  is created with `#bid=BID_TOS`, while Ko'catan is bank 2. "But you only have N shillings
  in your **possession**" is the purse, not the account, and differs from the account line
  by one word.

  **Correction, 2026-08-12: this used to say Barloque was a third counter on bank 1, and
  there is no bank in Barloque at all.** `BarloqueBanker` — "Setag'lib", `bqbanker.kod:11` —
  is declared, compiled and present in `kodbase.txt`, and `Create(&BarloqueBanker)` occurs
  **nowhere in the room tree**; only `jasbank.kod`, `tosbank.kod` and `kocbank.kod` ever
  place one. A class that exists is not an NPC that stands somewhere, and a source-derived
  table cannot tell the two apart — which is how a banker nobody has ever spoken to got into
  three documents. The tooling was always right: `BANKS` in `m59-autopilot.mjs` lists 54 and
  376 and no Barloque room. Only the prose was wrong.

- **A SIGNET RING IS WORTH TEN TIMES MORE IN A SMALL CHARACTER'S HANDS, AND THE OWNER
  USUALLY HAS AN ADDRESS.** Returning one pays its value ten times over to a character
  that has not enabled player-killing and plain value to one that has (`ringsgnt.kod:94`)
  — and nobody here enables that deliberately. `EvaluatePKStatus` (`player.kod:11047`)
  sets it *for* you the moment base max health reaches 30, or you join a guild. Max health
  is the level here, so **a ring returned by a character under level 30 is worth ten times
  the same ring returned by anyone else**: up to 1500 shillings against up to 150. Which
  of them is holding it is decided by whoever happened to loot it, so `signets
  action=redistribute` moves them down and `action=return` sends them to be cashed.

  Three things about it read backwards. **1500 is a ceiling, not a price** — `GetValue`
  scales with a condition this class refuses to show (`vbShow_condition = FALSE`), so the
  real payout is anywhere from 100 to 1500 and cannot be predicted; read the purse
  afterwards. **The owners mostly do not wander** — I recorded that they did and that an
  NPC-location table would not help, and that was wrong: `CreateSignetRing`
  (`library.kod:4245`) draws from nineteen NPCs, fifteen of which stand in a fixed room in
  Barloque, Cor Noth, Jasper, Marion or Tos. `SIGNET_OWNERS` in `m59-skills.mjs` is that
  table, and two classes that exist in the kod are deliberately absent from it because
  nothing ever creates them. **And they expire** — the world holds twenty signets, and a
  twenty-first deletes the oldest out of whoever is carrying it (`library.kod:4288`), so
  hoarding one loses it.

## Faction service — a subscription with a four-hour warning

- **A FACTION IS A SUBSCRIPTION, THE BILL IS ONE SENTENCE, AND THE CLOCK RUNS WHILE THE
  CHARACTER IS LOGGED OUT.** `FactionServiceTimer` (`player.kod:11238`) re-arms every 20
  minutes and accumulates **wall-clock** unserved time. At `FACTION_WARN_TIME` (72000s,
  20h) it sends `player_faction_time` — *"Your liege is no longer convinced of your
  loyalty. You should visit your liege at court again."* At `FACTION_RESIGN_TIME` (86400s,
  24h) it calls `ResignFaction`. **Four hours between them**, and the expulsion announces
  itself only afterwards.

  There is no packet, no stat and nothing to poll — it is `MsgSendUser` prose, so it is
  caught off the event stream and written to `substrate/faction-status/<character>.json`
  exactly as a bank balance is. `node tools/m59-loyalty.mjs` reads the fleet back without
  moving anybody; `--serve <name>` plans the errand.

  Five things that read backwards:

  - **THE WARNING IS WHAT CREATES THE QUEST.** Service quests declare
    `QT_SCHEDULE_CHANCE = 0` (`questengine.kod:1657`), so the ordinary quest timer never
    makes one. Only `JoinFaction`, a completed previous service, and the warning branch
    itself (`#override=TRUE`) do. Saying "loyalty" to a liege that has not warned you does
    nothing at all, silently — and the warning is reliable evidence that a node is waiting.
  - **THE WARNING REPEATS EVERY 20 MINUTES AND IT IS THE SAME DEADLINE.** Re-dating on
    each repeat pushes the due time forward for ever, and the character is expelled while
    the record says it has hours left. `noteLoyaltyWarning` refuses to re-date an open one.
  - **ASKING TRADES FOUR HOURS FOR ONE, AND THE PENALTY IS EXPULSION.** Every faction's
    last node carries `#penaltylist = [[QN_PRIZETYPE_FACTION, QN_PRIZE_FACTION_NEUTRAL]]`
    on a one-hour timer (half an hour for the Duke), and arriving one second late awards
    the penalty rather than the prize (`questnode.kod:846`). Make the trade anyway — not
    asking loses the membership with certainty — but **carry the payment first**.
  - **THE LIEGE NAMES ONE ITEM OUT OF SEVEN.** `pCargo` is a single
    `GetRandomCargoFromQuestNodeTemplate` (`questnode.kod:226`) compared by CLASS
    (`:699`), so carrying a candidate is a one-in-seven head start, not readiness. Rook in
    **room 154** is the only reliable counter — `CorNothSergeant` does not declare
    `vbSellFromInventory`, so he cannot run out of long swords. Izzio can, and wanders.
  - **A SOLDIER IS WARNED FOR EVER AND NEVER EXPELLED.** `UpdateFactionService`
    (`player.kod:11203`) clamps the counter at the warn threshold while a `SoldierShield`
    is worn. Read naively that sends every soldier on the errand every 20 minutes for ever,
    so `loyaltyDebt` reports a soldier's debt with **no deadline** rather than as no debt.

  **A quest node is deaf beyond five squares and says nothing about it** — `SquaredDistanceTo
  > Q_NPC_CLOSE_ENOUGH^2` is checked before the message is (`questnode.kod:650`), so in a
  large chamber the word is spoken, the room hears it and the quest does not. Checked before
  speaking. **And a node belongs to ONE character** (`questnode.kod:800`): a fleet all
  shouting "loyalty" at one liege gets one quest and twenty silences.

  **The Duke is recognised and deliberately not automated** — his middle leg is "say `tax`
  to whichever townsperson I name", which would need a speech allowlist covering three
  towns, on two half-hour timers. `node tools/m59-faction-test.mjs` (63 more assertions)
  pins all of the above; the DUM side is `factions.keep_membership`.

## Faction standings — asking the court

**THE SERVER NEVER SAYS HOW STRONG A FACTION IS, BUT SEVEN NPCS WILL, IF ASKED THE RIGHT BARE WORD
FROM CLOSE ENOUGH.** Operator, 2026-12-24: whenever a character passes through an inn or a faction
leader's room, ask by default, and keep the answers in the Factions cache so `/faction` shows the
power standings. `tools/m59-faction-ask.mjs` is the table, the vocabulary, the policy and the
decision; `SocialPart.factionAsk` (`tools/autopilot/social.mjs`) is the keeper chore, run from the
pass preamble after the pool of vigor and once after a bank stop; the `FactionAsker` installed on
every keeper pairs each word with its reply off the event stream.

- **WHO ANSWERS, AND NOBODY ELSE.** Four townspeople give ONE random court rumour for a liege's bare
  name (`Akardius`, `Kateriina`, `Jonas`): Paddock (Tos inn, 52), D'Franco (Cor Noth inn, 153), Ran
  er'Hoth (Marion **town square**, 200) and Yevitan (Jasper bank, 376) — `library.kod:1366-1374,
  1534-1540, 1562-1568, 1625-1631`. The three lieges (Duke 952, Princess 852, Jonas 371) answer a
  councilor's name exactly, `members` exactly about their own faction, and `token` to their own
  members only (`library.kod:1302-1311`, `tokngame.kod:764-958`). The other innkeepers have no
  rumour entries, so "any inn" would be seven silences a day. **Neutral is never rumoured** — the
  &towns court entries are commented out (`library.kod:1295-1299`) — so its row is the arithmetic.
- **EARSHOT IS SEVEN SQUARES, BOTH WAYS.** `SayRangeCheck` (`holder.kod:604-627`) drops speech to a
  monster beyond squared distance 50 in squares and the NPC's reply reaches only users that close
  to it; nothing comes back either way. The asker measures with `m59-sayrange.mjs`, treats an
  unknown position as a refusal, may walk inside the room once per visit (unpinned, movement not
  held, NPC within 20 squares), and records `in_earshot` on every ask.
- **ONE LINE DECIDES NOTHING.** A town answer is a power line 59% of the time, a membership line
  30%, scandal filler 11% (`parlia.kod:709-805`), and 10% of power lines are re-rolled at random
  (`COURT_STATE_WRONG_CHANCE`), so about 8% are wrong: the board takes the majority of at least
  three lines since the last power shift and within six hours. Membership buckets and councilor
  reports are exact; token locations are 15% wrong.
- **SILENCE IS RECORDED AS SILENCE.** Every word is an `ask` row and one `ask_result`: answered,
  filler, refused, unparsed (the NPC's own sentence kept — the server words a line differently),
  no_answer, anonymous (a morphed or anonymous asker is ignored, `monster.kod:75-76`), left_room or
  not_sent. Only a parsed reply becomes an observation. A no_answer or unparsed backs that character
  off that NPC for ten minutes.
- **EVERY FLEET KEEPER IN EARSHOT HEARS THE SAME REPLY.** An ask in flight is claimed fleet-wide in
  `substrate/history/<fleet>/faction-ask-state.json` under `faction-ask.lock` (first writer wins,
  a busy lock is a skip, never a wait — the `m59-sightings.mjs` lock); a peer that hears the reply
  leaves it to the asker, and the fold de-duplicates one sentence by its utterance hash within 3 s.
  A line nobody of ours asked for is kept as `via: overheard`.
- **WHEN NOT TO SPEAK.** Policy off; a watcher (a person plays it) or a menagerie host; inert (a
  bot or a journey holds the body); busy, frozen, in combat; a cast hold or trance — the pacer lets
  `say` through a cast hold, and distill, elusion, engrave, illform, morph and hunt take a spoken
  word as their target; a trade open; health under half or something landing; a recent PvP death
  in the room or a live grudge; a player who is not ours in the room (every player hears our word;
  `strangers: 'ask'` overrides). Then the needs: nothing is said once they are met, about 60-80
  one-word lines a day for the whole fleet before that.
- **POLICY, OFF WINS.** `M59_FACTION_ASK=0` in the keeper's environment; the autopilot key
  `faction_ask` (true / false / null = the fleet's); `substrate/faction-ask-<fleet>.json`
  (gitignored; `substrate/faction-ask.example.json` is the shape, under the four local-policy rules).
  A broker handover inherits the old environment, so the fleet file is the switch to use.
  `autopilot action=status` reports `faction_ask {effective, source, last, why_not}`;
  `node tools/m59-faction-ask.mjs --fleet prod` prints the effective policy, what is still worth
  asking at each NPC, and the last day's outcomes.
- **A BODY WHOSE SOCIAL FACULTY SOMEONE ELSE HOLDS DOES NOT ASK.** A faculty claim (a lend
  borrower, the RTS commander, any bot through `autopilot action=claim`) writes the claim and never
  sets `inert`, so the chore checks `facultyHeld('social')` as well as `inert`, before both the word
  and the walk-up; such a body still records what it overhears. A word said through the keeper's `/action say` (a fleetscript, the broker's
  `say`) that is a court word near its NPC is attributed as `via: fleetscript`. Phase 2, not built:
  census steps in the faction-shield fleetscripts, a `faction_ask_now` action for DUM, and a word at
  a journey hop boundary (`in_transit`, movement code, `#movement`).
- **WHAT THE BOARD DOES WITH IT.** `/faction` "Court standings": the band and its kod phrase, how
  many lines agree, from whom and when, STALE after a power shift; points as the band's range
  intersected with the claims heard (exact council half after a fresh five-councilor census); flags
  implied at 27.8 points each beside the untouched-server prior 4/4/4/24; the membership bucket and
  its factor M; the power factor A; and each benefit as a range of base × A × M ÷ 10000
  (`CalcFactionBonus`, `parlia.kod:998-1074`) — an unknown membership is M 25–100, not 100. The
  council table marks weak councilors as levers (one returned token flips one, 200 points), token
  sightings carry their 15% wrong chance, and an ask health card shows the last day's outcomes and
  every reply that did not parse. The full mechanics are the research report
  `m59-research/reports/parliament-faction-intrigue.md`.

## Trading, packs and what a character may hold

- **A CHARACTER CAN BECOME UNABLE TO RECEIVE, AND IT LOOKS EXACTLY LIKE A BROKEN TRADE
  PROTOCOL.** It can still GIVE, still fight, and reads as completely healthy on the board —
  but every attempt to hand it a new item fails, with `supply` reporting only *"the trade
  did not complete — nothing moved"*. Nothing names the pack.

  This cost two check-ins on one character. Lew sat at zero kills for five of them, unarmed,
  standing in a room where one fleetmate carried 22 weapons and another 19. Its keeper said
  so plainly — `UNARMED_NO_DONOR`, *"unarmed — 10 mana, needs 15 to make one"*, remedy
  *"hand it a weapon"* — and thirteen donors in the same room all failed identically.
  **Shedding four heavy stacks fixed it instantly** and it killed something within a minute.

  **CORRECTION, same day: this entry first said the limit was 14 STACKS. That is WRONG.**
  Written from one character at 14 that could not receive and could at 10, which is a sample
  of one and a coincidence of counting. Measured across the fleet an hour later: characters
  routinely carry **26, 28, 30, 34 and 35 stacks**, and one that had just failed to receive
  at 22 accepted an item at 19 — while another accepted at 28. There is no 14. What the
  successful fix actually removed was **WEIGHT and BULK**: the four stacks shed from Lew were
  55 red mushrooms, 59 mushrooms and 34 emeralds, and its pack went from 74% to 35% in one
  step. `pack.binding` on the fleet row already says which of the two is the live ceiling,
  and it differs per character (`1700 + might*20`, so 2000–2700 here).

  The honest state of this trap: **a character that cannot receive is nearly always full,
  the board's `pack.percent` and `pack.binding` are the numbers to read, and shedding the
  heaviest stacks is the fix.** Do not go looking for a stack count. And note what the wrong
  version cost — nothing, because the remedy was the same either way, which is exactly why
  it survived a commit without anybody noticing.

  **Every diagnosis that fits the symptom is wrong in a way that wastes a session.** It is
  not the keeper (it fails with the keeper stopped). It is not the room (`supply` checks,
  and says so when they are apart). It is not the trade tooling: the CONTROL matters
  here, and it is one call. Ask three questions, not one:

  | | Lew | reading |
  |---|---|---|
  | can it RECEIVE a light item? | no | — |
  | can it GIVE? | **yes** | so its session and the protocol are fine |
  | can two OTHER characters trade? | **yes** | so the tooling is fine |

  One-directional failure is the signature. **`pack.percent` and `pack.binding` are the
  numbers to read — not `carrying`**, which is what the first version of this entry said and
  is what led it to invent a stack limit that does not exist.

  **`trade` lies in BOTH directions and must never be trusted over a re-read.** It returned
  `offered: false` on an offer that had in fact landed with the item on the table — so the
  natural response, retrying, cancels a working trade. It then returned `accepted: true`
  with `carried_before` equal to `carried_after`, having transferred nothing. Watch the
  recipient's `mayAccept`: it stayed **false** through a successful counter, so the giver's
  accept was the only one and it ENDED the trade rather than completing it. **Use `supply`**
  — it drives both ends and verifies the receiver actually holds the goods afterwards, which
  is the whole reason it exists.

  **BUT READ `supplied`, NOT `!error`.** A refused exchange answers with a complete, honest,
  well-shaped account of the refusal and **no `error` field anywhere in it**:

      { supplied: false,
        reason: "Loial the Ogier is not in the room with Floyd",
        giver_in: 544, receiver_in: 370,
        players_the_giver_can_see: [ ... ] }

  A caller testing `!r.error` therefore reads every refusal as a success, and the failure
  surfaces at whatever step next asks the world a question — which points at the wrong half
  of the errand entirely. That cost three diagnosed runs on 2026-09-09, each blamed on a
  different innocent step: a lease released too early, then a mover that could not move,
  then an arrival that had not happened. All three were real and none of them was why the
  item had not moved. `reason` had been saying so the whole time, unread.

  This is the ordinary shape of an answer here, not a quirk of `supply`: **an outcome field
  and a prose reason, with `error` reserved for the call going wrong rather than the errand
  being refused.** Test the field that names the outcome.

- **A HELD CHARACTER CANNOT BE WALKED BY `supply`.** `who_travels` will happily name an end
  to move, and `m59-supply.mjs` says why it then does not: *"the mover is deliberately NOT
  held; `travelJob` already stops its keeper driving and leaves it able to defend itself."*
  So if your script has already taken work/movement/economy with `commander_claim` — which
  every fleetScript does — the travel is refused as busy, and the exchange still returns
  without an `error` because it did issue what it meant to issue. Measured 2026-09-09: both
  ends held, supply's step reporting ok, and the courier still standing in room 544 seven
  minutes later having never taken a step.

  **Issue the journey through the script that holds the body** — fleetScript's `walk(room)`,
  which carries the same lease, health floor and journey guards as any other movement — and
  call `supply` with `who_travels: 'neither'` once they are standing together. And wait for
  them to actually BE together by reading the two keepers, not the fleet rows: a fleet row is
  a snapshot with an age on it, and `supply` checks the live world.

- **A HAND-OVER THAT COMPLETES THE HANDSHAKE AND MOVES NOTHING IS USUALLY A MALFORMED ID
  LIST, NOT A FULL PACK.** `may_accept` true, the counteroffer seen, the accept sent, and
  zero counts move: the entry above says read `pack.percent`, and that is right most of the
  time and was wrong here. Measured on shadow 2026-08-26: Hhhh, carrying one elderberry and
  one herb, could hand Jjjj neither — **in either direction**, which is the one signature the
  full-pack diagnosis cannot produce, and two other characters traded fine between the same
  two attempts.

  The cause is written down in `dropSpec`'s own note in `m59-parse.mjs` and `supply` was on
  the wrong side of it: **the test is the TAG, not whether there is more than one.**
  `extractObject` files an amount only for an object the server tagged as a NumberItem, so a
  stack with ONE left carries `amount: 1` — and `supply` encoded with `amount > 1 ? {id,
  amount} : id`, which sent that stack as a bare id. A bare id contributes nothing to the
  PARALLEL number list `UserDropItems` walks, and that list is paired POSITIONALLY against
  the ids the server thinks are NumberItems. So one untagged stack slides every count after
  it onto the wrong item and the **whole offer** fails, not just that entry. `Split` then
  refuses each one and, as far as the wire is concerned, the request succeeded.

  Two things follow, and the second is the one that will catch somebody again:

  - `dropSpec(o, want)` is the one place that question is answered. Anything encoding an id
    list for the wire should go through it rather than testing a quantity.
  - **A keeper-backed session has to publish the amount the WIRE reported, which for
    anything that is not a stack is ZERO and not one.** `m59-keeper-process.mjs` was
    coercing every item to `amount: 1`, which makes a sword indistinguishable from a herb
    and defeats the tag test at the source. It now sends the real amount and the server's
    own `tag` beside it, and `KeeperProxy` hands both through unchanged.

  `node tools/m59-supply-test.mjs` pins the encoding from both ends: a stack of one still
  goes out with its count, and an ordinary item beside it still goes out bare.

- **"BOUGHT X BUT WON'T WIELD IT" IS ALMOST ALWAYS "CAN'T PUT DOWN Y", AND THERE ARE
  EXACTLY TWO THINGS THAT DO IT.** A character that buys a mace and keeps swinging a long
  sword is not a ranking bug and not a failed purchase — something already in its hands
  refuses to come off, and both culprits are silent about it in the ways these notes keep
  warning about.

  **A CURSED WEAPON CANNOT BE PUT DOWN, EVER.** `WeapAttCursed.ItemReqUnuse`
  (`wacursed.kod:97`) tests nothing at all — it returns FALSE unconditionally and says
  *"%s%s seems to cling to your hand!"* — and `ItemReqLeaveOwner` refuses the drop for as
  long as the item is in `getplayerusing`. So **wielding one is the only irreversible
  mistake in this repository**: no swap, no sale, no handover, no drop, for the life of
  the character.

  And it is a **downgrade, not a trade-off**: `ModifyDamage` and `ModifyHitRoll` both
  return `x - 2*power`, so it is strictly worse than what it replaced at hitting *and* at
  hurting. There is no upside to weigh against being stuck with it.

  Nothing in the harness knew the attribute existed. The name is `"cursed %s"`, so a
  cursed long sword matches `/long ?sword/` and scored **7** — ahead of every mace in the
  pack. It is **10% of the item-attribute treasure table**
  (`AddToItemAttTreasureTable(#percent=10)`) and this fleet loots a weapon from almost
  every kill, so it is a live hazard rather than a curiosity. `isCursed` in
  `m59-skills.mjs` keeps it out of `weaponRanking`.

  **The guard is on WIELDING only, and that is deliberate.** One that is merely carried is
  harmless and still sellable — `ItemReqLeaveOwner` refuses only while it is in the use
  list — so it stays a weapon to `weaponScore`, `sellable` and the equipment plan, and the
  ordinary sell rules shed it. Scoring it zero would make it invisible to the very code
  that should be getting rid of it. **Unwieldable, not invisible.**

  **AN UNREAD WEAPON IS WIELDED, AND A CURSE PROVES ITSELF (operator, 2026-10-23).** The guard
  used to refuse every weapon graded 100 (unidentified) as well, on the argument above. The cost
  was a fleet that fought trolls with conjured short swords while carrying Kraanan-dedicated
  hammers that happened to read 100 (Statler, Ukgoth, 2026-10-23). Now `weaponRanking` ranks an
  unread weapon like any other and only lets it lose a tie to a read twin. A curse is then known
  the only way that matters: the hand will not release it, and the server SAYS so
  ("seems to cling to your hand" on unuse and on drop). The keeper marks it, publishes
  `weapon_magic.curse_suspect` for the uncurse desk, and after the remove curse
  `Autopilot.sweepCursed` drops it, because a remove curse unuses the item but leaves the
  attribute on it. Armour keeps the unread guard.

  **The other culprit is a TOKEN**, which takes both hand slots and is already on the
  fleet row as `holding_token` — see the note in `m59-broker.mjs` about why it is a flag
  rather than a reading. Check that first; it is free.

## What each merchant deals in

- **ASK FOR A MERCHANT BY THE NAME ON THE COUNTER, AND JUDGE A PURCHASE BY THE PACK — READ
  FRESH.** Two defects, one afternoon (2026-10-03, prod). `merchants {show:"Morrigan"}` said
  *no merchant matches* while the catalogue held her (MarionInnkeeper, 202, herbs and
  elderberry) — the lookup read the class and the room and never the person's name; and
  `{here:true}` in 202 reported Tova twice, because it attached the room's FIRST row to every
  object and let that row's name overwrite the live one. `findMerchants` / `merchantForObject`
  in `m59-merchants.mjs` are the lookups now, and every shop a character opens is kept in
  `substrate/m59-shops-seen.json` (gitignored) so a merchant seen live is found next time
  even if the built catalogue never had him. Separately, `shop` with `buy_ids` answered
  *nothing arrived* for a 120-herb order that had delivered 50: on a keeper-backed session it
  counted the pack off the snapshot literal the tool started with, which never moves, so
  chunk 1 read as empty and chunks 2 and 3 were never sent. The loop is
  `m59-shop-arrival.mjs` now — a fresh read off the proxy's CURRENT client, polled until the
  pack settles — and the reply carries `received: [{name, asked, arrived, short}]` and a
  `shortfall` naming why it stopped. `got` is still the raw frames and is still usually empty
  on a keeper; read `received`.

- **A SMITH DOES NOT BUY MUSHROOMS, AND OFFERING HIM ONE IS A SUCCESSFUL CALL THAT RETURNS
  A SILENCE.** What a merchant deals in is `ObjectDesired`, declared per class.
  `Monster.ObjectDesired` (`monster.kod:4707`) returns TRUE and its own docstring says
  *"This is set in individual buyers. It allows them to pick and choose what they want to
  buy."* — **fifteen classes in the tree override it**, each in a couple of lines of
  category tests. That is the whole vocabulary, and `m59-buyers.mjs` is it with citations.

  The categories are **not** the item kinds, and nothing else groups them this way:

  | predicate | is | `monster.kod` |
  |---|---|---|
  | `IsObjectWeapon` | Weapon | :4142 |
  | `IsObjectWearable` | Armor, Helmet, Gauntlet, Necklace, **Shield**, Pants | :4183 |
  | `IsObjectSundry` | Torch, Flask, Mug, **Food** | :4152 |
  | `IsObjectMisc` | Chalice, Scepter, SpecialWand, SpellItem, Book, Arsenic, SpiderEgg(Shell), Key | :4165 |
  | `IsObjectGem` | JewelofFroz, Emerald, Ruby, Sapphire, Diamond, **Ring** | :4198 |
  | `IsObjectReagent` | `IsItemType(ITEMTYPE_REAGENT)` — asks the item | :4213 |

  **A GEM IS ALSO A REAGENT**, which is why three of the four apothecaries name the
  exclusion explicitly (`TsApoth.kod:66`, `bqapoth.kod:128`, `kcapoth.kod:49`) and why
  **Hazar is the only apothecary that takes one** (`hzapoth.kod:55`). `Ring` counting as a
  gem is how a signet ring gets refused by a counter buying every other reagent. And the
  smiths are not interchangeable: five buy weapons *and* wearables, but **Marion's buys
  weapons and shields and no body armour** (`MrSmith.kod:80`), so folding the six into one
  rule sells his leather to a silence.

  **`buys_anything` on the merchant row does not answer this and inverts it.** It is
  computed as "did this class override `ObjectDesired`", which is accurate and is a
  different question: it is TRUE for the bankers who take your goods and thank you, and
  FALSE for every merchant actually worth walking to.

  This cost real trips. `sell_all` offered whatever the loadout marked sellable to whoever
  was standing there, so a run at Quintor's Smithy in Jasper offered him sapphires,
  mushrooms and water skins — each a full offer/cancel round trip plus 900ms of pacing,
  each returning `no counteroffer came back`, and together burying the one line that
  mattered. It now partitions first and returns **`not_offered`** beside `sold` and
  `refused`, with a reason and a citation per item.

  ```bash
  node tools/m59-buyers.mjs                              # the whole table
  node tools/m59-buyers.mjs Quintor "long sword" sapphire
  node tools/m59-buyers.mjs --who-buys sapphire          # who takes it — ask BEFORE the walk
  ```

  The MCP tool is `who_buys`, and it moves nobody. **`refused` and `not_offered` are
  different facts**: the first was turned down at the counter, the second never left the
  pack and is still saleable somewhere else.

  **CANNOT SAY IS NOT NO, and that asymmetry is the whole safety argument.** An
  unrecognised merchant class or an item missing from the index answers `null`, and every
  caller offers it anyway. Being wrong about a category costs a round trip; holding
  something back that would have sold costs the sale **invisibly** — the trip reports
  success, the goods are still in the pack, and nothing says why.

- **TWO MERCHANTS HOLD A REAL INVENTORY AND CAN RUN OUT — OF STOCK, AND OF SHELF SPACE.**
  Every other merchant assembles its list on demand and cannot run dry: `monster.kod`
  declares `vbSellFromInventory = FALSE` and only two classes in the whole tree override
  it, both `MOB_BUYER | MOB_SELLER` with `MAX_FORSALE = 25`.

  | | file | when full it says |
  |---|---|---|
  | **Izzio**, the wanderer | `izzio.kod:54` | "Look at my pack. Where would I put it?" |
  | **Ko'catan shopkeeper**, the island vendor that buys anything | `kcshopk.kod:54` | "I wish I could take that off of your hands for you, but mine are all full too!" |

  This cuts BOTH ways and the selling half is the one that will catch you. Each has three
  separate refusals — full (`length(lForSale) < MAX_FORSALE`), already-have-one
  (no duplicates), and *"I already have several of those for sale"* — and **every one of
  them is a sentence spoken to the room, not an error on the wire**. So a `sell_all` at
  these two can decline item by item while the call reports success, which is why
  `m59-reagents.mjs` reads the PURSE afterwards rather than trusting what the buy or sell
  was asked to do. Fill one up and it stops buying until somebody clears it.

  **Do not generalise a "the shop had none" reading to a merchant that is not one of these
  two.** I did, from a real run: Beaker and Sweetums were told "202 sells no elderberry or
  herbs after all", and 202 is MarionInnkeeper, which inherits `FALSE` and cannot run out
  — Statler bought twelve from that same counter seconds later. The tell that it was a
  failed interaction rather than an empty shop is that both had an UNCHANGED PURSE: every
  character that sold also bought. **Roq is Rook** (`cnsarge.kod:19`,
  `cornothsergeant_name_rsc = "Rook"`) and he does not declare it either.
  `m59-merchants.mjs` now resolves the flag and puts `finite_stock` on the row, so ask it
  rather than assuming.

  **And CLASS NAMES ARE CASE-INSENSITIVE TOO — that is the third kind of name in this
  tree that is, after resource names and property names.** `crnthtwn.kod` declares
  `CorNothTown`; `cngrocer.kod` says `CornothGrocer is CornothTown`. `kodbase.txt` lists
  it once, so they are one class to the compiler and were two keys to a plain `Map` —
  which stopped every walk up that chain at the first hop, silently and in the direction
  that looks like a legitimate answer. `descendsFrom` had been returning false for it all
  along, so Solomon in Cor Noth was reported as stationary whether or not he is. The class
  map is now case-insensitive on lookup while keeping the file's own spelling on iteration.

## Overfarming: which hundred percent of a full pack comes home

A pack is a fixed budget and a farming room is an unbounded supply, so "what did this lap
earn?" is decided almost entirely by WHICH pack-full came back — and the fleet answered it by
accident for a year, taking whatever was nearest until it was full and walking away from the
rest. `tools/m59-overfarm.mjs` is the policy that makes it a choice, driven from a DUM slider
(`overfarm` in the strategy catalogue) and executed by the keeper inside `lootFloor`.

```bash
node tools/m59-overfarm-test.mjs        # 70, offline
```

Three phases, by pack fullness, and the character loots exactly as it always did when the
policy is absent:

| phase | when | what it does |
|---|---|---|
| fill | below `selective_at` (85%) | take everything, nearest first — today's behaviour |
| selective | 85% to full | take a drop only if it outranks the worst thing already carried |
| overfarm | full, until `overfarm_percent` of capacity has been sifted | keep killing; trade the worst carried item for a better one on the floor |

- **`overfarm_percent` IS IN BULK SIFTED AGAINST PACK CAPACITY, NOT IN KILLS**, and the unit
  is what makes the setting predict its own outcome. Sift 150% of capacity out of a 50/50
  stream and you have handled 0.75 of a pack of each; keep the best 1.0 and you carry 0.75
  of the preferred and 0.25 of the other. **75/25, from nothing but the ratio** — which is
  exactly what the operator predicted before any of this was written, and is why
  `m59-overfarm-test.mjs` pins it as its first case. Kills would have been the obvious unit
  and it varies by room, by creature and by luck; no two characters would agree on one.

- **RANKING IS SHILLINGS PER UNIT OF BINDING COST, TIMES A PREFERENCE.** Not absolute value:
  a long sword is 560sh and costs 80, which is 7 per unit carried, while an orc tooth is 28sh
  for 3 — nearly a third better. Cost is `max(weight, bulk)`, the same rule `packFullness`
  uses to report `percent`, because either ceiling full means the pack is full.

- **AN UNPRICED ITEM IS UNRANKABLE, NEVER WORTHLESS, AND THIS IS THE COMMON CASE.** Measured
  2026-09-16: **160 of the 249 items in the weight table have no entry in the value table** —
  every unique, every magical item, most quest gear. Scoring them 0 would make them the first
  thing out of the pack every time, which is "a floor of zero is not a floor" with the sign
  flipped. They are taken while there is room and never dropped.

  Resolving kod's inheritance chain would "fix" the coverage and must not be done: `Item`
  declares `viValue_average: 10` and everything without its own value inherits it, so an
  amulet of the three would price at the same 10 as a rock — a confident wrong number in
  place of an honest unknown, which is strictly worse than the gap.

- **THE TWO TABLES DISAGREE ABOUT THE SINGULAR.** `resolveItemName` canonicalises to `herb`;
  `substrate/m59-values.json` keys the same reagent as `herbs`. A lookup that consults one
  spelling prices it at nothing and then holds it for ever, because an unpriced item is
  unrankable. `unitWorth` tries both, in both tables. Same family as the fleet board's
  reagent columns reading zero.

- **THE PACK IS FULL AT THE WEAPON RESERVE.** While a body carries no usable spare weapon, 90 units are counted as
  carried (`planPickup`'s `reserve`), so the overfarm phase starts a weapon's room short of the ceiling and trades up
  there. The sift target is still measured against the whole capacity. See
  [the weapon reserve](#the-weapon-reserve-room-for-the-next-weapon-weapon_reserve).

- **WHAT IS PROTECTED IS NOT A DROP CANDIDATE AT ANY SCORE.** The list is
  `protectedItemNames()` — vault items, temporary cargo, whatever the guild plan is short of,
  and the declared stockpile floors — so the things this fleet already refuses to SELL are
  also the things it refuses to trade away on the floor of a monster room.

- **`overfarm_minutes` IS A CLOCK INSTEAD OF A SIFT TARGET** (operator 2026-12-07: *"try not to do town trips
  more than hourly unless it's blocking"*). Set it and a full pack may not send the character to town until the lap
  is that many minutes old; until then it keeps killing and trades up, exactly as the sift phase does. So "town trips
  hourly / daily / every 20 minutes" is `overfarm: { enabled: true, overfarm_minutes: 60 | 1440 | 20 }`. It REPLACES
  `overfarm_percent` as the hold when set (the percent still scales how much is bought for the lap). Like the sift
  target it defers only the load and stack-ceiling triggers: `supply`, `unweighable` and an unarmed body with no
  room to conjure still leave at once, and a room that drops little simply goes home full at the hour. The lap's
  clock starts where a lap starts (the delivery below) and is stamped `started_at`; a keeper restart starts a new
  lap, so it can hold up to one more interval. `autopilot action=status` shows `overfarm.lap.age_minutes`.

- **A LAP ENDS WHERE THE GOODS DO.** The sift counter resets when the pack is emptied into a
  merchant, a vault or a chest, and only then: measured from a clock or a room change, a
  character that never delivers would farm for ever.

- **A LOWER BOUND IS NOT A MEASUREMENT.** `carryCapacity` withholds `room_for` when the pack
  holds something unweighable, and overfarming stands down entirely in that case rather than
  computing a pack emptier than it is and dropping things to make room it already had.

**What it was worth is recorded, and the comparison is the honest part.** `siftValue` replays
the lap's own stream twice — once in encounter order, which is what a greedy lap would have
carried home, and once best-first — and files the difference as an `overfarm`/`lap` detail
event. Both halves are blind to the same unpriced items, so the COMPARISON holds even though
the absolute shillings are an estimate off `viValue_average`; the row says `estimated: true`
and the number must never be reported as takings.

## A farm's own town (`town`): shop where the farm is

Operator, 2026-11-07, of the Farol mollusk farmers: *"buy/sell in marion for shopping (allowed: axes & leather armor from
colhorr, bread from tova in the inn ...)"*. Until then the keeper's town was decided by where it stood
(`townTable(room)`): the Avar Village's trading post, Ko'catan, and Barloque/Tos/Jasper everywhere else -- so a farmer two
rooms from Marion walked to Barloque to sell and to Tos for bread. A farm strategy's `town` (policy `farmTown`, broker
`farm_town`, `m59-farm-town.mjs`) names the counters instead:

```js
town: {
  name: 'Marion',
  sell: [{ seller: 'Morrigan', room: 202 }, { seller: 'Colhorr', room: 201 }],
  buy: { food: [{ seller: 'Tova', room: 202, items: ['loaf of bread'] }],
         weapons: [{ seller: 'Colhorr', room: 201, items: ['axe'] }],
         armor: [{ seller: 'Colhorr', room: 201, items: ['leather armor'] }] },
  bank: null,
  keep: ['elderberry', 'herbs', 'edible mushroom'],
},
```

- **Every mainland town trip uses these counters and no others.** `townTable(room, policy)` returns the farm town's table
  (sell circuit = `sell` in order, food shops = `buy.food`, apothecary = `buy.reagents[0]`, bank = `bank`). The island and
  the Avar Village keep their own towns: a trip from there never crosses back. Every keeper call passes `this.policy`, so
  a missed call site is a test failure, not a quiet Barloque walk.
- **It is an allowlist.** A kind with no counter is not bought at all (`purchaseEnabled`), anywhere: no `reagents` line
  means no reagent purchase. A counter sells us only what it lists for IT (`farmTownMenu` cuts the shelf before the food
  gap picks the cheapest vigor -- apples are cheaper than bread and are not allowed). The outfit errand
  (`m59-outfit.mjs`) shops at the listed counter, buys only the listed armour and weapon, and drops a slot with nothing
  listed (no shield in Marion, and no mace spares).
- **A sale goes to the named seller**, not to `SELL_TO` (which names neither Marion man), and never to a `NEVER_SELL_TO`
  name. `sellAll` still refuses an unquoted sale, so a named counter that pays nothing costs a refused offer, never the
  item.
- **`keep` is a sale exclusion at these counters, not `protect`.** Morrigan buys reagents and food; a kept elderberry is
  still a spare the sharing path (`m59-sharing.mjs`) may hand a fleet-mate who ran out, which `protect` would forbid.
- **No bank means the purse rides.** A deposit trip has no destination (one note, not a "banned" warning), and a
  purchase the purse cannot cover is deferred the way poor farming defers one -- never a walk to Tos for the price of a
  loaf. `bank: { room }` names one that is in `PURCHASE_BANKS`.
- **The confinement still rules.** A farm confined to its room refuses every town trip; the strategy has to confine the
  road and the counters too (546 > 545 > 535 > 200 > 201/202 for Farol).

Marion, from the kod (`towns/marntwn`): **Colhorr** (`MrSmith.kod`, 201) sells mace, short sword, metal shield, leather
armor and axe, and buys weapons and shields only; **Tova** (`mrbart.kod`, 202) sells bread and meat pie and is
`MOB_RECEIVE` without `MOB_BUYER` -- she takes an item and pays nothing; **Morrigan** (`mrinnk.kod`, 202, the innkeeper)
buys sundries, food, reagents and wearables and sells herbs, elderberry, pants and a torch; Lady Aftyn (205) and the
elder (200) take and pay nothing. **There is no bank in Marion.** `m59-merchants.mjs show 202` prints Tova only; Morrigan
appears under `show MarionInnKeeper`. **Lady Aftyn** (`mrhealer.kod`, 205) sells the purify, remove curse, cure poison and
cure disease potions and a flask.

### The guild hall instead of a bank, the rent, magic weapons and a cursed weapon (`town.hall`, `town.uncurse`, `guildTithe`)

Operator, 2026-11-07, of the same farmers: *"let them deposit in the guild chest instead of banking, also set them to tithe
for the guild rent"*, then *"pick up magic weapons and deposit them in the guild chest if they are not cursed. If they are
cursed they should go sell in Marion, then buy a remove curse potion from the potion shop and drop their cursed weapon
before doing any buying they need and going back out farming"*, and *"make sure they don't try to sell the cursed weapon
while it's equipped or it cancels the transaction"*.

```js
town: { ..., bank: null,
  hall: { room: 714, magicWeapons: true, weaponsTripAt: 3 },              // the Bookmaker's Guild House
  uncurse: { seller: 'Lady Aftyn', room: 205, item: 'remove curse potion' } },
guildTithe: { dailyAmount: 800 },
```

- **The trip, in order.** A Marion trip runs: sell (Morrigan, Colhorr) -> **lift the curse** -> **guild tithe** (Frular,
  700) -> **hall deposit** (714) -> back to Marion -> the buying (bread, axe, leather armour) -> home. Each is a town-trip
  step (`continueTownTrip`), resumable after a survival pause, and a no-op without its key.
- **Money goes to the hall when the purse is over `bank_above`** (`hallDepositPlan`), the same trigger as a bank walk, and
  then everything above walking money plus the posted shopping bill. A purse over `bank_above` OPENS a Marion trip by
  itself (`farmTownErrand`, at most once in 30 minutes) -- sell first, then the hall.
- **How coins actually get into a chest.** `hall_withdraw` with `deposit: ['shilling']` was measured moving no coins
  (2026-11-07). The reagent coop's cash tithe does move them -- a put with an explicit amount, verified by BOTH the pack and
  the chest delta, with receipts on prod (`substrate/stockpile/prod.coop.ndjson`, `deposit shilling` rows). So the hall
  visit IS that visit (`runReagentCoop(..., 'tithe')` with `hallVisitConfig(714)`: 100% of the bank-bound money, the 75,000
  chest cap, guild secrecy, the hall password and rank check, the guild passage) -- without switching the reagent coop on.
  The same visit puts the loot weapons in, by id, one chest at a time, each verified the same way.
- **The road leaves the confinement as a town trip, and only to three rooms**: North Barloque (101, the hall's public door),
  the hall, and Frular (700) -- `farmTownRoadRooms`. `Autopilot.travel({ townRoad: true })` lets those destinations past the
  confinement gate (like chalice duty), and hands the edge step guard a pass naming the rooms the route crosses into, for
  that journey's movement generation only (`edgePass.rooms`, twenty minutes at most). Every other journey is confined as
  before. Marion -> Barloque is about ten rooms (200 > 535 > 545 > 554 > 564 > 563 > 583 > 593 > 102 > 101), and `travelHunt`
  hunts it (origins `hall_deposit`, `guild_tithe`).
- **The rent is paid to Frular, never into a chest.** A guild's rent account is credited only by
  `GuildCreator.ReqOffer` (`gcreator.kod:325`); coins in a chest are the guild's savings, not its rent. So `guildTithe`
  is the existing `guild_tithe` policy (`m59-tithe.mjs`: at most `daily_amount` a day per character, from VERIFIED sale
  proceeds only, recorded by the purse delta) as a strategy key, and with a hall the walk to 700 uses the hall road. The
  Bookmaker's hall costs 12,000 a day (`guildh14.kod:191`), so fifteen farmers at 800 a day cover it alone.
- **Magic weapons are cargo** (`hall.magicWeapons`, default on with a hall). `isHallBoundWeapon`: a weapon the server grades
  unidentified (100) or magic (1, 2, 4) -- never grade 0 (mundane, and every Kraanan dedication), never 200 (cursed), never
  what is in hand, never the keeper's own dedicated weapon (`heldBackIds`) or conjured one. They are held back from the
  sale, the field weapon cap, sharing and the loot cap's count, and an unread one is NEVER WIELDED (`c._noUnreadWield`,
  `weaponRanking`), overriding the 2026-10-23 rule that unread weapons are candidates. `lootUnrevealedWeapons: 'always'` in
  the strategy says out loud that they are picked up. Three of them open a trip by themselves (`weaponsTripAt`).
- **A cursed weapon** (the server's "seems to cling to your hand", a certain curse suspect, or graded 200) opens a Marion
  trip (at most once in 15 minutes) and the trip's `lift the curse` step runs a state machine (`curseErrandNext`): **sell
  first**, then walk to Lady Aftyn (`MarionHealer`, `mrhealer.kod`, room 205, `MOB_SELLER`), buy one **remove curse
  potion** (`rmcursep.kod`, `viValue_average` 60, sold at `MERCHANT_DISCOUNT`), drink it (`apply` on self: `SID_REMOVE_CURSE`,
  RemoveCurseAllItems unuses every cursed item and leaves the attribute on it), **drop** the weapon and read the pack back --
  and only then the buying. A potion fills 10 of a 100 stomach (`potion.kod` `viFilling`, `player.kod` ReqEatSomething), so
  "too full to drink" waits a minute rather than spending an attempt -- which is also why the buying comes after the drink.
  Three failed buys, drinks or drops is `stuck`: the shopping goes on and the errand waits an hour.
- **The sale never offers a cursed weapon in hand, the hall cargo, or anything equipped.** A cursed item in the use list
  refuses to leave (`wacursed.kod` ItemReqLeaveOwner) and cancels the trade. `sellAll` takes `exclude` (the keeper's
  `saleExcludeIds`: the cursed weapon and the hall cargo), and re-reads the use list before EVERY offer, so an item equipped
  between the plan and the counter is refused at the counter, never offered. A cursed weapon out of the hand is offered as
  before (it can leave).

`node tools/m59-farm-hall-test.mjs` is the guard.

### Emptying a hall of its mundane gear, in laps (`hall-sell-mundane`)

Operator, 2026-11-18: *"Send someone to each guildhall to go in laps and sell (or just drop, for anything not able to be
sold quickly in the nearest town) all non-magic weapons and armors from the hall chests that can be rebought -- with a keep
list of exceptions: bows of all types, plate mail, and helms ... Non-magic shields also"*.

```
node tools/m59-hall-sell.mjs plan --hall 714            # read-only: candidates, keep, not-rebuyable, the buyer
node tools/m59-fleet-repl.mjs  ->  hall-sell-mundane agents=t10 hall=714
```

- **A candidate is a weapon, body armour, helmet or shield** (by the class's kod directory), **not on the keep list**
  (default `bow`, `plate armor`, `helm`, as name substrings; `keep=` replaces it), **that some merchant sells**
  (`m59-merchants.json`, via `m59-chest-evict` `sellersByItem`). A mystic sword, robes of the disciple or a herald shield
  nobody sells is left in the chests and the plan names it.
- **The buyer is the hall's town smith** (`HALL_BUYERS`: 714 Fehr'loi Qan @113, 703 Quintor @374, 713 Ixla cha'Totlak
  @2003) or `sell_at=Name@room`; another hall without `sell_at` is refused. What the smith refuses by its kod rule
  (`m59-buyers` `willBuy`: Quintor and nerudite) is planned as a drop, never walked to a counter.
- **Only a NORMAL grade is ever drawn, and it is drawn BY ID.** 2026-11-19 05:34Z, hall 714: the first version asked the
  chests for "short sword" by name, the chest handed over an UNIDENTIFIED one (grade 100) lying beside the plain one, and it
  wielded itself in Animal's hand in place of his hammer, cursed; 12 of the other 14 pieces drawn were graded unidentified or
  uncommon. The chest had sent every object's grade (see "A chest reading carries each object's grade" below). Now each lap
  reads the chests fresh (`hall_withdraw wants: []`, whose reply carries `contents` with ids and grades and a
  `chest_ids_as_of` stamp), plans from that reading with every uncommon / rare / legendary / unidentified / cursed and
  UNGRADED piece left in the chest and counted per name and grade in the plan (`excluded.graded`, "graded unidentified:
  left in the chest"), picks the ids of normal-graded pieces (`selectIds`), and draws those ids with the stamp. A save since
  the read voids the ids (`chest_ids_stale`): the lap re-reads and re-selects by name and grade, once. A fresh reading with
  no grades at all (a keeper older than graded chest reads) refuses the lap: nothing is ever drawn by name.
- **And magic is decided again in the pack.** A drawn piece is classified by its rarity grade AND its look text, re-checking
  the id the look answered for: a timed attribute (dedicated, glowing, holy, fiery, shrouded) grades `normal` and only the
  look shows it. Anything that cannot be proved mundane (no grade, no look) is `unknown` and goes back with the magic, by id;
  a normal-graded piece put back is counted aside and its id skipped while it stands.
- **Every sale is judged by the pack and the purse** (the id left, the shillings rose), one piece per call; a piece that
  left with no money is reported as given away. Refused pieces are dropped at the buyer (or `drop_room`), never in the hall.
- **The runner's own kit is a floor**: its carried count of every name at the first draw is never dipped under, and only
  ids that arrived in a lap's draw are offered. The weapon reserve (`m59-weapon-reserve`) is left free when sizing a lap.
- **Proceeds go into the chests** at the end (deposit the purse, draw back what was the runner's: the chalice hand-in's
  pattern); `proceeds=keep` leaves them with the runner.

`node tools/m59-hall-sell-test.mjs` is the guard.

### A chest reading carries each object's grade, and a draw listens to it (`hall_withdraw` by name, by id)

BP_OBJECT_CONTENTS sends every object in a container through the same ExtractObject as the pack (`m59-parse.mjs`
`extractObject`: icon, name, flags, **rarity**). Until 2026-11-19 the client's `container` event, the broker's `container`
tool, the keeper's `contents` op, `refreshChestCache` and the chest cache all kept `{id, name, amount}` and dropped the rest,
which is how hall-sell drew a cursed short sword by name (above). Now:

- **One row shape**, `gradedRow` (`m59-items.mjs`): `id, name, amount` as before, plus `rarity`, `rarity_name`, `icon_rsc`,
  `flags` (and `identified_as` from the broker tool). The `container` tool shows it; `node tools/m59-hall-sell.mjs plan
  --hall 714` shows what a reading excluded by grade.
- **The cache keeps one row per object with its grade, and no object ids** (`chestCacheRow`, `m59-storage.mjs`): a pile of
  eight long swords of mixed grades is eight rows, and a row written before 2026-11-19 has no grade and reads as UNKNOWN
  (`gradeOf`), never normal. Ids are handles every save renumbers; the only place to pick one is a `hall_withdraw` reply's
  `contents`, stamped `chest_ids_as_of` (the client's save count and whether a save was running, taken before the read).
- **By name, gear takes its class's plain grade only** (`drawGradeAllows`): a weapon or wearable (the kod buying categories,
  rings included) is taken only at grade normal -- or rare for the nine classes that are rare by themselves (nerudite bow,
  magic bow, gold sword, magic spirit helmet, the five school charms: `CLASS_GRADE`). Unidentified, attribute grades and
  ungraded rows stay in the chest (`diag[item].left_by_grade` says how many). `magic: true` on a want (a courier fetching a
  known magic weapon) or `grades: [...]` lifts it; **cursed is never drawn**. Reagents, shillings and wands by name are as
  before. The keeper's own stockpile draw follows the same rule.
- **By id: `wants: [{id, item, grade}]` with `chest_ids_as_of`** (`Autopilot.hallDrawIds`). Three refusals, never guesses:
  (1) a save that has begun since the stamp, or between this call's own chest read and the get, voids the ids
  (`chest_ids_stale`, `stopped`): re-read and re-select by name and grade; no stamp is refused too. (2) The object under that
  id in the chest must still carry the name and grade asked for, or it is `refused_ids`. (3) What arrives in the pack is judged
  by id, name AND grade; anything else (a recycled handle, a stray) is put straight back into the same chest (`returned_ids`)
  and the draw stops. `took_ids` lists what came. `"id:N"` strings are id wants as well, never names.

`node tools/m59-chest-grade-test.mjs` is the guard.

### Part of a stack into a chest (`hall_withdraw` `deposit: ["elderberry:150"]`)

A `deposit` entry used to mean WHOLE stacks: `"elderberry"` put all 432 in. The game has always taken part of one, and
it is not a split in the pack first -- it is one put carrying a count, the same number-tagged wire form a partial drop
uses. The client's Put dialog asks for amounts (`clientd3d/gameuser.c:339`, `LD_AMOUNTS`) and sends one
`RequestPut(obj, container)` per object (`:366`); `PARAM_OBJECT` writes the id and, for a number-tagged id, the
`temp_amount` after it (`clientd3d/protocol.c:216`). The server reads that count into `number_stuff`
(`blakserv/parsecli.c:378`), `BP_REQ_PUT` passes it to `UserPut` as `#number` (`user.kod:1002`), and `UserPut`
(`user.kod:3882`) Splits the NumberItem by it (`numbitem.kod:253`) and offers only the split-off part to the chest; a
refused part rejoins the pack. A guild chest is a plain `Chest`/StorageBox (`guildh1.kod:189`), whose `ReqNewHold`
(`storebox.kod:153`) checks only the room and `CanBeStoredInVault`.

| entry | means |
|---|---|
| `"elderberry"`, `{item: "elderberry"}` | every matching stack, whole (a substring of the name), as before |
| `"id:8123"`, `{id: 8123}` | that one object, whole, as before |
| `"elderberry:150"`, `{item: "elderberry", amount: 150}` | 150 in total across the matching stacks |
| `"id:8123:150"`, `{id: 8123, amount: 150}` | 150 out of that one stack |

A counted put is verified in UNITS, by re-reading the pack (the stack keeps its id with fewer in it, so "the row
vanished" cannot be the test), from the fresh row each time. A chest that takes only part of it, or none, moves the
remainder on to the next chest. The reply adds `deposited` (what went in, by name and amount), `deposit_short` (what a
counted entry could not place) and `deposit_refused` (malformed entries: a zero, a fraction, `id:` with no number --
refused and matching nothing, never read as "the whole stack"). A name containing `:` followed by digits would read as a
count; no item in this world is named that way. The pure half is `tools/m59-hall-deposit.mjs`;
`node tools/m59-hall-deposit-test.mjs` pins the parse, the sizing and the bytes on the wire. Coins are the open
question: a whole-purse `deposit: ['shilling']` was measured moving none (above), and a counted one has not been tried live.

### The depot hall: draw up to a target, put in above a floor (`depot-stock`, `depot-deposit`)

Operator, 2026-12-28: The Wryn's Keep (704, Hallibearton) is the fleet's reagent depot — drillers
draw what they practise, farmers put their surplus in. Which hall that is lives in
`substrate/hall-depot.json` (`{ "hall": 704, "keeper": true, "guilds": null }`, gitignored, shape
beside it; `node tools/m59-hall-depot.mjs` prints what each guild ends up using and why). Absent, every
errand defaults to 714 and every keeper to its own hall. The door is the server's: members of the
owner's guild and of the guilds THE OWNER lists as allies, rank ≥ SIR (`ghall.kod:1039`, `:1386`) —
on prod Hallibearton lists the Second Swines, the Rowlfs of War and Rizzo's Revenge, so the whole
fleet qualifies, and the Rowlfs, who own no hall, get one.

```bash
node tools/m59-fleet-repl.mjs   # then:
dry depot-stock agents=t3 stock=elderberry:100,herb:120        # draws keep - have of each, walks only if short
dry depot-deposit agents=t9 surplus=elderberry:40,herb:40       # puts have - keep of each as one counted put
```

Both read the pack once at the start, walk to the depot only when there is something to move, go
through `withdrawWithRecovery` / `depositWithRecovery` (`m59-hall-access.mjs`), and walk back to where
the body started (or `home=`) even after a refusal. A deposit floor is counted the way a deposit
entry matches — a substring — so `mushroom:20` keeps 20 mushrooms of all kinds; name the exact item to
keep the others out. The arithmetic is `stockWants` / `surplusDeposit` in `m59-hall-depot.mjs`;
`node tools/m59-hall-depot-test.mjs` pins it, the policy rules and the keeper's `stockHall()`.

**Before 704 works for anyone, two live facts are still owed:** a chest reading (nobody has ever read
704's chests, so `withdrawFromStockpile` plans nothing from it — "no chest has ever been opened"), and
a storage door that answers the recorded password (the one live walk, 2026-12-12, predates it).
`hall_withdraw {agent, wants: []}` by a member standing in 704 does both: the passage, then a
read-and-record of every chest.

### Never sold: the depot reagents (`substrate/never-sell.json`, `m59-never-sell.mjs`)

Operator, 2026-12-29: "make sure you mark things as not to be sold". `substrate/never-sell.json`
(gitignored; shape `substrate/never-sell.example.json`, `node tools/m59-never-sell.mjs --example`)
names items NO character ever offers to a merchant or drops to make room — farmer, carrier or
driller, over every loadout ceiling and over the island ten-cast cap (`m59-island-sale.mjs`). Names
match WHOLE through `itemNameKey`: `vial of solagh` holds "vials of solagh", not every vial. Prod
lists the ten Goal B island reagents (`yrxl sap`, `shaman blood`, `vial of solagh`, `firesand`, ...).

Where it bites, and only there:

| path | how |
|---|---|
| every merchant sale (town sell, island sale, `sellAll`, a hand-typed `sell`) | `saleBlocked` in `m59-inventory-intent.mjs` refuses by live name, inside `sellOne` |
| the sale plan: `sale_plan`, the keeper's sell trigger, `make_space`, the eject pile | `inventorySalePlan` (`m59-skills.mjs`) blocks the row with the never-sell reason, after the loadout ceiling |
| loot swaps (overfarm `planPickup`), chalice room-making, the retreat's make-room | `dropProtectedNames()` (autopilot `inventory.mjs`) = protected names + the list; never-sold names lose their carry floors there, so no overage is offered |
| a reserve drop (`reserveDropRules`) | refused with the never-sell reason |

**It is deliberately NOT in `protectedItemNames()`.** That list doubles as the co-op deposit filter
and the giveable larder, and an item in it is undepositable — the 2026-09-17 deadlock (unsellable and
undepositable at once). So `trade`, `supply`, `give` and `hall_withdraw` deposits between our own
characters still move these items; only merchants and the floor are closed. Carry weight is still
real: a pack full of never-sold stock holds its sell trip ("full of what it keeps") — which is the
moment the depot haul below takes it away.

**Keep the list to what is farmed for the depot.** A mainland gem on it would clog every CV skeleton
farmer's pack with emeralds it can no longer sell. `node tools/m59-never-sell-test.mjs` pins every path.

### The depot farm: farm, haul, count (`island-depot-*`, `depot-haul`, `m59-depot-farm.mjs`, `m59-depot.mjs`)

Goal B (every island-reagent spell to 99 for every plan) by FARMING, not buying. Three pieces:

1. **The farm** — strategies in `substrate/farm-strategies.example/`: `island-depot-shamans` (2133,
   shamans first: blood 40%, sap 13%, moss, fern, claws, seraphym), `island-depot-avars` (2115: fern
   30%, claws 15%, uncut 8%), `island-depot-dragonflies` (2125: eyes 30%, moss 20%, fern 15%). Their
   `lootOnly` is `_island-depot-loot.mjs` — the ten reagents, coin and food; keep its reagent half
   equal to `never-sell.json` (`m59-depot-test` pins the example). Copy into
   `substrate/farm-strategies/` and `autopilot action=start agent=<a> mode=farm farm_strategy=island-depot-shamans`.
2. **The haul** — `depot-haul agents=<a> [keep=item:n] [hall=704] [fallback=713|-1]` (FleetScript):
   reads the pack, walks to the depot, puts in every listed item less `keep`, walks back. The road is
   whatever `walk()` gives. When the depot walk fails while the body is still ON the island (no
   crossing in the router yet), it deposits in the island's hall instead — `islandHall()`:
   a Ko'catan hall in `storage/guild-halls.json`, else one with chest readings, else 713 — and says
   so. `node tools/m59-depot-farm.mjs --fleet prod --agents <a,b> --watch` is the trigger: a farmer
   whose pack is ≥ 80% (under the keeper's 90% sale) and holds ≥ 50 hauled units gets one haul through
   the REPL, one at a time, fullest first; never a piloted or dead body; 20 min between hauls, 60 after
   one that moved nothing. `--once --dry` says who is due and why not the rest. Stop: `substrate/depot-farm.stop`.
   Launch `--watch` detached (`~/m59-supervisors` `launchDetached`).
3. **The count** — `node tools/m59-depot.mjs --fleet prod [--days 14] [--json]`: each depot chest's
   last reading (bulk against 24,000), every plan target in `guild-plans/<hall>.json` and how much is
   met, what sits in the chests with no target, and deposits per day per character from
   `substrate/depot-ledger.ndjson` (every haul appends its receipts: `deposit` with amounts read off
   the pack, `route` when the depot walk failed, `no_deposit`).

**The depot is a flow, not a store.** A chest holds 24,000 bulk (`chest.kod` `viBulk_hold_max`), 704
builds three: 72,000. Goal B's island reagents at the mid estimate are about 1.6 million bulk (sap
alone, 44,100 × 5, is nine chests). The plan targets are the goal; the chests fill long before them,
and drillers must draw as farmers put in. The ledger prints the ratio.

The door: haulers must be members (rank ≥ SIR) of the depot owner's guild or a guild THE OWNER lists
as an ally. A body the door refuses unwinds home with a `no_deposit` receipt.

## Per-creature loot: `loot_only`

`loot_only: {"spider": ["purple mushroom"]}` — after killing a listed creature the keeper takes
ONLY those items from that kill; kills of anything else loot as before
(`tools/m59-loot-filter.mjs`, applied inside `lootFloor`). Item names match WHOLE, like the
supply tool, and must resolve in `m59-items.json` or the order is refused with a suggestion.
Spiders roll the generic `TID_MEDIUM_TOUGH` table, which is why this is an allow list and not
another ignore list.

The server never ties a dropped item to the monster that dropped it, so attribution is BY
NOVELTY: `fight()` snapshots the gettable ids on the floor when it picks its foe, and only items
new since then count as the kill's drop. What was left is remembered (id AND name, that room,
ten minutes) so the next tree kill, a clean-up sweep or the `loot` tool does not take it
anyway. Something dropped during the fight by another source reads as this kill's — it fails
toward leaving loot, never toward carrying spider junk. An explicit id list is never filtered.

### Say the word: stock no shop list shows

Some merchants sell an item only after its NAME is said to them. `InitCondSale` registers a
`LIBACT_CONDITIONAL` trigger (`util/library.kod`): saying the item's name adds it to that
merchant's buy list (`AddToConditionalList`) and the merchant speaks a sales line. Until then a
`shop` listing does not show it, and `m59-merchants.json` — built from standard inventories —
never will. The trigger is the item's `GetName` as created, which for a stack is the PLURAL.

| merchant | room | say | sells | price |
|---|---|---|---|---|
| Tova, the Limping Toad | Marion 202 | `entroot berries` | entroot berry | 200 each (`mrbart.kod`) |
| Ran er'Hoth, the elder | Marion (`marion.kod` 200) | `orc teeth` | orc tooth | 350 (`MrElder.kod`) |

Measured 2026-10-10: "entroot berry" (singular) listed nothing; "entroot berries" listed it, and
200 were bought in fifties with no stock cap. The elder answered no `shop` call in room 200 that
day ("no reply", no objects in the room), so his half is from the kod only.
`substrate/fleetscripts/zheng-he-run.mjs` (local) says the trigger before buying.

## Practice buys its own reagents where it stands (`buy_here`)

`practice_spells.buy_here` (operator, 2026-10-29: *"using the shillings he has to buy reagents as needed ... a new 'buy
reagents in the room you're in while you train' feature ... should be a standard feature"*). When a listed spell is
short of a reagent, the drill buys it from a counter **in the room the character is standing in**, topping each short
reagent up to `casts` casts' worth (default 10) out of the purse above `keep_shillings`, at most once per `every_ms`
(60 s). `say: ["vials of solagh"]` covers a counter that lists an item only after hearing it (above). It never walks:
a reagent nobody in the room sells is named (`not_sold_here`, once per ten minutes) and left for a person or a courier.
`true` is the defaults. `node tools/m59-practice-buy-here-test.mjs` (28).

Counted exactly, unlike `reagentOnHand`: Bless takes two plain **mushrooms** and two **sapphires** (bless.kod
`ResetReagents`), and a substring count reads a pack of blue mushrooms as a Bless supply. Frisconar (Tos, 53) sells
mushrooms and no sapphires; the First Royal Bank of Tos next door (54) and the Jasper and Barloque merchants sell
sapphires.

The guild chest is the OTHER supply line, and it belongs to town trips, not to the drill: `buyReagentsInTown` draws every
want from the chests (`withdrawFromStockpile`, with `guild_wants`) before it spends a shilling, and `reagent_coop` sources
the shopping list from the chest first. A drill in a lockdown room cannot walk to the hall, so it does not draw from it.

## Chalice farming: a free Rescue home instead of the walk

Operator's plan, 2026-09-23. One named HOLDER carries the fleet's Chalice of the Rain at a
STATION room; a farmer starting a town trip near it walks over, is handed the cup, tips the
holder if the trip can spare it, drinks (one sip is a power-1 Rescue, `chalice.kod:189`) and
drops the cup; the holder picks it up. The farmer lands in the guild hall 15-25s later and the
town leg starts from there. `tools/m59-chalice.mjs` has the protocol and its refusals,
`m59-chalice-test.mjs` (53) and `m59-chalice-flow-test.mjs` (28, three keepers against a fake
world) pin it offline.

```bash
node tools/m59-chalice-test.mjs && node tools/m59-chalice-flow-test.mjs
```

- **THE STATION MUST BE A REFILL ROOM.** Picking the cup up off a forest/jungle floor restores
  it to full (`GetShalilleBonus() > 20`), so drop-and-pick-up at such a station never drains
  it — and the LAST sip deletes the cup. A non-refill station is refused and farming turns
  itself off. Outside Castle Victoria (2) is MOUNTAIN/FOREST and qualifies.
- **IT LANDS IN THE HALL** because room 2 and every mainland hall share `RID_DEFAULT`
  (`room.kod:900-943`; only halls 12/13/15 are Ko'catan). `Session.travel` already walks out
  of 714 through the passage, so nothing downstream changed.
  **BUT ONLY FOR A GUILD MEMBER.** `rescue.kod` `CastSpell` sends the drinker to its guild's hall
  only when `GetGuild` answers one that has a hall; anyone else goes to its HOME room (`% Default:
  Go to our home room`). Measured 2026-10-10: Zheng He, a courier outside the guild, drank at the
  gate and woke in the Cibilo Creek Inn, Cor Noth (153) — his home — and a script expecting 714
  stopped there. Check a rider's guild before promising it the hall.
- **NEVER TWO CUPS ON ONE PERSON.** A cup arriving in a pack that already holds one is poured
  into it and deleted (`chalice.kod` `NewOwner`), or refused when the held one is full
  (`ReqNewOwner`). Two cups dropped in a refill room both refill, so two always beat one merged
  (operator, 2026-10-07). Every keeper registers whether it carries one (`ChaliceStore.carriers`);
  a carrier is never drafted (`draftAlternate`), passed to (`passTo`), returned to (`shouldRide`
  `second_cup`) or given one (`chaliceGive`), refuses an offer of one (`acceptDonations`,
  `social`), and `Session.lootFloor` lifts no second cup even by explicit id, and at most one per pass.
- **THE CONFIGURATION IS A PRIVATE STRATEGY** — hook `chalice`, because it names characters.
  No strategy, or one that answers null, is the old behaviour exactly.
- **A SKIP IS NEVER A FAILED TRIP.** No server on duty, a station too far off the route
  (`max_detour_hops`), no room and nothing cheap to drop, a wait past `wait_ms`, or no landing
  inside `landing_ms` (a refused sip: recent PvP, or resting) — each returns the trip to the
  walk it always took, and says why in a `chalice`/`ride_skipped` ledger row.
- **ROOM IS MADE, NOT ASSUMED.** An overfarmed pack is full by design and an enfeeble shrinks
  it further (capacity is `1700 + might*20`). The cup is 20 weight and 20 bulk; the traveller
  drops its cheapest loot by the overfarm ranking until it fits — never protected, worn or
  unrankable items.
- **THE ALTERNATE.** When the holder's own supply falls to `handover_below_casts` it hands the
  cup over at its post; the alternate serves, parks on a safe spot and neither farms nor goes
  to town until the holder is back and has asked for it. Both are marked busy in
  `commitment()` so DUM steps over them for the duration.
- **THE CONFINEMENT HAS ONE EXCEPTION**: chalice duty may walk to the station, the post and
  the forces-of-light room and nowhere else. A confined holder that could not step out would
  hold the only cup for ever.
- **THE HOLDER IS A SERVICE POST, NOT A CASTER IN A CROWD** (operator, 2026-09-23). It waits at
  the post (Outside Castle Victoria, which has no monster generator) and:
  - **forces of light on request** (`fol_room`): anyone standing there files a `fol` ticket
    when the shared clock (`ChaliceStore.fol`, written only by a cast that PAID) says it has
    lapsed; the holder steps in, casts until one pays (at most four), closes every request
    and steps straight back out. Never below its flee line, without mana or reagents, or
    while its own supply errand owns the body. At the post itself it casts nothing.
  - **remove curse and reveal** for a traveller holding the cup: remove curse targets the
    player and strips every cursed item (`remcurse.kod`); reveal reaches only the caster's
    own pack or floor (`reveal.kod:94`), so the traveller drops up to `reveal_max`
    unrevealed items at the holder's feet and picks them back up.
- **EVERY RIDE DECISION IS RECORDED, INCLUDING THE ONES THAT WALK** (`ride_declined`). A
  decline used to be the one step in the sequence that left no trace, so 105 chalice events
  in a live day contained not a single ride decision and the ledger could not tell
  "considered it and correctly walked" from "never considered it". It now carries the reason,
  the hop count, and how long any wait has left.
- **AND IT DECLINES BEFORE WALKING, FOR EVERY REASON THE CUP WOULD REFUSE.** The costly order
  of events is the one to avoid: walk up to `max_detour_hops`, wait out the hand-over, pay the
  tip, take the cup — and only then have the sip refused. `chalice.kod:168-177` is the gate,
  and an item cast SKIPS `Rescue.CanPayCosts`, so that is the only gate that matters:
  - **recently swung at a player** — `GetLastPlayerAttackTime + TeleportAttackDelaySec`, ten
    minutes (`util/settings.kod:88`), the same clock rescue and elusion use. Nothing sends
    that time to us, so the keeper stamps its OWN swing (`notePlayerSwing`, at the
    self-defence path, the general swing when the target carries `OF.PLAYER`, and combat
    mode's PvP attack). Rough on purpose: stamped at the swing rather than at a confirmed
    hit, which errs early and errs safe. **An absent stamp means GO** — the reverse of this
    repository's usual "unknown is not zero", because most keepers never swing at a person and
    reading silence as a ban would switch the chalice off for the whole fleet for ever.
  - **resting** (`PFLAG_NO_FIGHT`, refused *silently* by the kod) — handled at the drink stage,
    which stands the character up first.
  A **full pack is not a reason to decline**: `planRoom` drops the cheapest loot by the
  overfarm ranking, protecting protected items, and only gives up when even dropping every
  eligible candidate would not free the cup's 20 weight and 20 bulk.
- **THE FLEET KEEPS THE HOLDER STOCKED** (`holder_supply`). The holder publishes what it has
  against its targets; a traveller at the station donates spares above its own floors, and a
  traveller that LANDS IN THE HALL — beside the chests — pledges part of the remaining
  shortfall, draws it with `withdrawFromStockpile`, and hands it over at the station on the
  way back. Pledges stop two travellers carrying the same shortfall and expire in an hour.
- **AND IT BUYS THE REST, BECAUSE THE CHEST DRAW NEEDS A RIDE** (`supply_shops`,
  `restock_budget`). The draw above runs at exactly one moment — a traveller that rode the
  chalice and landed in the hall — so it is gated behind the very service it exists to keep
  running. Measured on prod 2026-09-24: the chest held **4,551 elderberries and 2,028
  emeralds and had been drawn from zero times**, because the service had never completed a
  single ride, while the holder ran down to nine castings on a nineteen-shilling purse.

  So a town trip now buys part of the shortfall after its own restocking —
  `chaliceBuyCargo`, the step after `buy reagents` — and tips it at the station on the way
  home, through the same `_holderCargo` path. It needs no ride and no landing. `supply_shops`
  names one counter per item because **the two halves of a room enchantment are not sold by
  the same merchant**: the apothecary has the berries and does not stock a gem, so a trip to
  one of them comes home able to keep the holder casting exactly as long as it left.

  What stops the fleet tipping itself broke is the order of subtraction: `walking_money` and
  the trip's own `shoppingPlan().required_purse` come out first, `restock_budget` caps what
  is left, and `restock_per_trip` caps each line. What actually arrives is measured off the
  PACK and never off the counter's reply — `buyItems` completes the handshake whether or not
  the purse could cover it.

## Wand duty: the wand bank at Castle Victoria's gate

Operator, 2026-10-06: every character **arriving and farming at Castle Victoria carries 2
lightning wands for PvP readiness**, and every character **leaving** — walking home or riding the
chalice — **hands its wands to Raphael first**. Raphael stands Outside Castle Victoria (room 2),
which is also the chalice station, so a chalice rider is already standing beside him.

- **Configured like the chalice**: a private strategy answers the `wandDuty` hook
  (`substrate/strategies/wand-duty.mjs` names the bank). Defaults and every rule are in
  `tools/m59-wand-duty.mjs`; `carry` 2, `wait_ms` 60 s, `station_room` 2, region 2/38/39.
- **Leaving** is a stage in `continueTownTrip` immediately before the chalice decision, and in an
  on-demand chalice ride. The farmer walks to the station, sends the service tell, offers every
  wand, and accepts the bank's empty counter. Verified by what left the pack.
- **Arriving** is a stage in `passErrand` beside chalice duty: a Castle Victoria farmer short of
  `carry` steps to the station, asks for the difference, and counters the bank's offer with
  nothing. One attempt per visit. One wand when two were wanted is a success, and the farm goes
  on. An empty bank (the bank's own published count, in `substrate/.wand-duty/`) is never walked
  to.
- **The bank** is either a keeper — it answers pickup tells by offering, and `acceptDonations`
  already takes every fleetmate's wand — or a person playing it, who answers the same tells by
  hand (see `docs/m59-human-controls.md`). The farmer's side is identical either way.
- **Nothing is dropped** except by the bank's own `drop_for_space` to make room.
- **A wand is a wand**: an unidentified `wand` counts the same as a `lightning wand`, because a
  living tree's treasure table holds exactly one wand, the lightning wand.
- **A confined farmer does NOT walk to a wand station outside its confinement** (it used to, by the same exception chalice duty has). Operator, 2026-10-10: "Lock everyone over 30HP into room 38" -- 199 of 204 journeys out of 38 in the next two hours were `keeper:wand_duty` to a station at the gate. `wandDutyStep` stands down and `travel()` refuses the walk; put the station inside the confinement (Raphael in 38) to keep the service.

`node tools/m59-wand-duty-test.mjs` (43) pins the rules and runs both flows on the real Autopilot
stage machines, against a keeper-run bank, a person, and a person who never answers.

## The curse cycle: remove curse as a generic identify for rings

Operator, 2026-10-19: a Shal'ille caster who knows **remove curse** picks up the unidentified rings
everybody else refuses, keeps the good ones for the guild hall, and puts the cursed ones back on the
floor. Configured like the chalice: a private strategy answers the `curseCycle` hook. The mechanics
and every refusal are in `tools/m59-curse-cycle.mjs`, which cites the kod for each one.

- **The default does not change.** With no strategy answering, `lootFloor` still refuses every
  unidentified ring and amulet, because a cursed one equips itself on pickup (`item.kod:514`).
- **Who may cycle** is decided per pass, on that body: it knows remove curse, has karma of at least
  +20, has 9 mana, and holds at least one emerald **over the reserve**. The reserve is the larger of
  the strategy's `reserve`, the loadout's emerald floor and the chalice holder's kept-back emeralds.
  Any of these failing just switches the cycle off for that pass. It is optional income, not an
  errand, so it never shops for emeralds.
- **One ring per sweep.** If the ring was a ring of
  lethargy, it equipped itself and revealed its name (`lethring.kod` NewUsed). `passCurseCycle`
  (below errands, above the farm) then casts remove curse on the caster's own id. The spell
  UNUSES every cursed item worn; the curse is on the wearer, not the item, so wearing it again
  brings the curse back. The stage then checks that the ring is off the finger
  and drops it, never before: dropping a worn lethargy ring drains the owner's vigor. The dropped
  ring lies on the floor named "ring of lethargy", so the `CURSED_ITEMS` name ban keeps everybody
  from picking it up again.
- **Only rings.** An amulet is refused when the answer is read (the Amulet of Shadows can kill its
  wearer). A cursed item worn on purpose (a trainee's Amulet of Shadows) does not stop the cycle:
  the cast takes it off with the ring, and the stage puts it back on and drops only the ring.
- **`keep`** is added to the protect lists, so those names are never sold, eaten or overfarmed
  away. **`hall`** names are carried to the guild chests on the next town trip, even with
  `guild_wants` off. That trip deposits only those lines of the plan, and only once `hall_min` are
  held. The chest and the target come from the guild plan, as for every other deposit.
- Every cycle writes a `curse_cycle` row to the character's ledger (cast, mana before/after, what
  was dropped, emeralds left).

`node tools/m59-curse-cycle-test.mjs` (52) pins the gate, the one-ring rule, the amulet refusal, the
wiring into `lootFloor`, `passOnce` and the hall run, and the stage itself against a stub body.

### A remove-curse desk without the chalice, and the amulet that goes back on

Operator, 2026-11-13: Pepe and Sweetums, karma-locked Shal'ille casters who never attack, stand in the Great
Ocean (552) as remove-curse desks so its farmers may loot unidentified weapons again. Two autopilot settings
(`m59-uncurse-service.mjs`, the keeper half in `autopilot/curse-cycle.mjs`):

- **`uncurse_desk: { enabled: true, room: 552, reserve, cooldown_ms }`** publishes an uncurse-only record on the
  service board (the chalice desk's shape) -- `ok` only while the body can cast there, `ok: false` the moment it
  cannot -- which is what `loot_unrevealed_weapons: "desk"` waits for. A farmer wearing a curse it did not choose
  posts `uncurse` on the request board (`tools/rpg/requests.mjs`, where `uncurse` and `remove curse` are now one
  service) while a desk offers in its room, and the desk casts Remove Curse on it through the keeper's own cast
  path. A chalice holder never runs one (its own desk already offers uncurse).
- **`rewear_cursed: ["amulet of shadows"]`** puts the named cursed item back on after a remove curse took it off
  (remcurse.kod unuses it and leaves it cursed), so `practice_spells` with `{ name: "remove curse", target: "self" }`
  always has something to practise on; that practice is chosen only while something cursed is worn.

Carrying what the farmers then loot is `fleetscripts/hall-courier.mjs` (`hall-courier agents=t2 from=room`).

## Standing orders: one-time tasks for the next town stop

`tools/m59-standing-orders.mjs`. An order in `substrate/town-orders.json` (private, it names
characters) says "at your next town stop, learn X from teacher Y". The keeper funds it on the
town trip — the bank step keeps the price back and a `standing orders` step tops the purse up
from the guild chests — and `node tools/m59-standing-orders.mjs watch --fleet prod` runs the
`learn-skill` FleetScript once that trip is over: walk, buy, VERIFY in the ability list, walk
home. One at a time, because fleetScript holds one lock per fleet. Exit 1 from the teacher leg
(attempted, not verified, money may have moved) marks the order `failed` and it is never
retried by itself; exit 2 (never reached the counter) waits for the next trip.

## Guild wants and the four containers

- **A GUILD WANT IS AN END STATE, NOT AN ERRAND, AND THAT IS WHAT MAKES IT SAFE TO GIVE TO
  TWENTY-ONE CHARACTERS.** A loadout says what one character should carry; a guild want says
  what should end up IN THE HALL, and it is answered by whoever walks past with the right
  thing. `substrate/guild-plan.json` holds it — per chest, per item, a target — written by
  the planner's **Guild hall** sheet and read by the keeper on every town trip. It is
  **gitignored**, because it is an instruction to a whole fleet about a hall on one server
  and it withholds goods from vendors until it is satisfied; `substrate/guild-plan.example.json`
  is the shape.

  Stating it as "chest 2 should hold 300 mushrooms" rather than "take 40 mushrooms to chest
  2" is the whole design: the shortfall shrinks as others contribute, nobody owns the
  errand, it cannot double-count, and **a satisfied plan produces no work and no walk**.
  That last part is the point — a check-in that walked to the hall on every sale to look at
  a full chest would be a tax on every town trip. `m59-guildwants.mjs` owns it and
  `contributionPlan(...).walk` is what the keeper honours.

  **THE ORDER IS pack -> the character's own floor -> the guild's chests -> sold -> banked**,
  and it has to be that order. A mushroom sold in the first line of a town trip cannot be
  un-sold into a chest in the last, so contributing runs BEFORE `sellInTown`; and a bank
  balance is the only unlimited store in the game and the only one that survives death, so
  it is where overflow ends up. **Guild-wanted items are protected from the vendor exactly
  while a chest is still short of them and become sellable the moment the target is met** —
  without the release half, a full hall would mean a fleet that could never sell anything
  again.

  Four refusals, each of which is the cheap mistake:

  - **It does nothing at all without a guild AND a hall**, checked from the cache, and it
    reports WHICH is missing rather than a bare false — "nobody has asked Frular" and "this
    guild has no hall" have different fixes. The planner sheet and the POST that saves it
    are gated the same way, because a plan against a hall the fleet does not own would sit
    on disk holding items back from every vendor for a chest that does not exist.
  - **The contributor keeps its own loadout floor.** A guild is not entitled to the
    elderberry a caster eats with — the same rule `deliverableSpare` follows.
  - **An unopened chest is never read as empty.** `never_opened` means nobody looked, which
    is the opposite fact, and treating it as empty would send the whole fleet to fill a
    chest that may already be full. The keep test goes the other way for the same reason:
    an unopened chest holds its whole target back, because selling is not reversible.
  - **Two chests wanting the same item cannot each be promised the whole stack**, and two
    lines for one item in one chest are a contradiction rather than a sum — the larger is
    kept and the collision is reported.

  **The hall is a SHEET, not a character.** It is `compendium/planner/guild-hall.html` and
  `/_guildplan`, not a loadout under a reserved name: a character called "GUILD HALL" would
  be indistinguishable from a real one to every tool that iterates loadouts, and the first
  of those to run would try to give it a weapon.

  `node tools/m59-guildwants-test.mjs` (39) pins all of it, including that an empty pack
  never walks and that a met target releases the item to the vendor.

- **FOUR CONTAINERS, FOUR DIFFERENT RULES, AND ONLY ONE OF THEM HAS TWO CEILINGS.**
  `m59-storage.mjs` owns all of it, because the arithmetic is different in each case and a
  page that averaged them would be confidently wrong four ways:

  | | limited by | ceiling | scope |
  |---|---|---|---|
  | a pack | **weight AND bulk** | `1700 + might*20` | one character |
  | a vault | bulk only | 3000 | **one character**, not one vault |
  | a guild chest | bulk only | **24000** | the whole hall |
  | a store box | bulk only | 4000 | the hall |

  **A pack is full when EITHER ceiling is reached** (`holder.kod:259` -> `:281`), so its
  fullness is the WORSE of the two fractions and the board says which one binds. The other
  three declare `viWeight_hold_max = $` — nil, meaning unlimited — so weighing them at all
  would invent a limit the server does not have. **A vault's 3000 is per depositor**:
  `CanDepositItems` sums `GetCurrentBulkStored(#who=who)` (`storage.kod:88-99`), so
  twenty-one characters have twenty-one separate 3000s in the same vault. A chest is one
  pool. The Bookmaker's hall builds **three** chests (`guildh14.kod:518,520,522`) and a hall
  may hold four, so the board keeps four slots.

  **NONE OF RENT, VAULT CONTENTS OR CHEST CONTENTS IS PUSHED**, so all three are the
  `substrate/banks/` pattern — caught when somebody happens to be told, written to
  `substrate/storage/`, and never rendered as current. Two consequences the board must keep:
  **"never looked" and "empty" are opposite facts** (an unopened chest renders hatched, not
  0%), and **rent's SIGN is its whole meaning** — positive is a debt that loses the hall,
  negative is credit, and an answer nobody parsed stores as `null` rather than as a guild
  that owes nothing.

  **`BP_WITHDRAWAL_LIST` (231) was declared and never parsed**, which is the `UC_LOOK_PLAYER`
  trap again: a packet nobody parses is indistinguishable from a packet nobody sends, so the
  vault looked unreadable. It carries the BUY_LIST shape (`user.kod:5741`), where the per-item
  u32 is `GetVaultRetrievalFee` rather than a price. Chest contents still have no such packet
  parsed — a look answers with prose — so a chest slot fills only when something records one.

  `node tools/m59-storage-test.mjs` (37) pins the ceilings against their citations and both
  never-looked-is-not-empty rules, against scratch directories.

## Buying skills, and the loadout that decides what to carry

- **A SKILL IS BOUGHT LIKE A HAT, AND FOR A YEAR NO LIVE MERCHANT APPEARED TO SELL ONE.**
  `plFor_sale` is four positional slots and `AssembleForSaleList` names them in its own
  docstring — **"(items, skills, spells, conditionals)"** (`monster.kod:4819`).
  `m59-merchants.mjs` read slot 3 as the abilities and called slot 2 `?`, so every skill
  sold by a merchant standing in the world was dropped on the floor. Nothing errored;
  `who-teaches block` simply answered with a WANDERER, because the only surviving trace
  of block was a source-derived entry for a class nobody had seen. The man who actually
  sells it — Jonas D'Accor — has been standing still in Pietro's Wicked Brews the whole
  time. Recovering slot 2 also found Rook in Cor Noth teaching **ten** skills, including
  every weapon proficiency.

  **A merchant is a CLASS; a person can wear more than one.** `RebelLiege` and
  `JealousGeneral` are both "Jonas D'Accor" and differ only in that one stands still and
  one walks a circuit — on the wire that is two ids and two class names and nothing else.
  The catalogue links them by NAME RESOURCE, and calls it the same man only when the ICON
  agrees too: the Barloque and Tos blacksmiths are both "Fehr'loi Qan" and are two
  different people, which is the counter-example that stops the name alone being trusted.

  **And the price is fixed by LEVEL with no markup** (`Skill.GetValue` skill.kod:128,
  `Monster.GetPrice` monster.kod:4880) — `250 * 2^level`, so a level 1 skill is **500**,
  not 250. That is why `m59-outfit.mjs --learn <name>` can withdraw the right amount at a
  bank before setting off, which it must: nobody in this fleet carries 500 shillings.

- **THE OFFER LIST IS FILTERED PER BUYER, AND A REFUSAL IS SILENCE.** A skill you already
  have, or cannot yet learn, is not refused — it is simply ABSENT from the shop list
  (`monster.kod:4855-4861`), with no message of any kind. So "the buy did not complain"
  means nothing, exactly as it means nothing for equipping. `--learn` re-reads
  `abilities` after every purchase and reports `paid N and DID NOT GET IT` rather than
  assuming. Whether a character *can* learn one is `PlayerCanLearn` (`player.kod:10509`),
  and it short-circuits to SUCCESS if you already know two abilities in that school at
  that level — which every character here does for weaponcraft, via *mace fighting* and
  *slash*.

- **EVERY BUY, SELL, KEEP AND DROP RULE USED TO BE ONE CONSTANT FOR TWENTY-ONE CHARACTERS.**
  `WANTS` in `m59-outfit.mjs` (a mace, leather, a shield). `KEEP` in `m59-reagents.mjs`.
  The `keep` regex in `makeRoom`. `REAGENT_TARGET` in the keeper. So a caster that needs
  forty mushrooms and a fighter that needs none were told the same number, and the only way
  to change it for one character was to edit a tool and restart the broker — which logs out
  the fleet.

  A **loadout** is that answer per character: `substrate/loadouts/<character>.json`, written
  in the compendium's planner (`P` on the fleet terminal, or
  `node tools/m59-compendium.mjs --open --to /planner/`) and read by the keeper every pass.
  `node tools/m59-loadout.mjs <name> --check` says what a character is short of; the
  `loadout` MCP tool says the same thing to an agent.

  **THE DIRECTORY IS GITIGNORED, and that reverses an earlier decision** — see the argument
  in `.gitignore`. A loadout is not a description of a character, it is an INSTRUCTION to
  one, and orders belong to the machine that gives them: committed, every clone's planner
  edits them back and two rosters hand each other conflicting orders through git, silently,
  because a loadout that parses is a loadout the keeper obeys. The SHAPE is committed as
  `substrate/loadouts.example.json`, deliberately outside the directory, because an example
  inside it would be an extra character to `listLoadouts()`.

  **IT IS AN OVERLAY, NOT A REPLACEMENT, and that is the property to preserve.** Silence
  means "carry on as before" — every helper returns `null` for an absent or empty loadout,
  and `null` means "the behaviour that was already there", never "protects nothing". A
  loadout saying only "twenty-four elderberry" must not start a character selling its
  armour. `m59-loadout-test.mjs` pins that directly: with no loadout, `skills.sellable`
  gives exactly its pre-loadout answer.

  Four things about it that read backwards:

  - **A NAMED WANT IS NOT SATISFIED BY THE FAMILY.** The fleet default says "a mace" and
    means "some weapon" — its fallback is `/sword|axe|hammer|mace/`, because one answer for
    twenty-one characters cannot be fussier. A loadout says "short sword", and a character
    holding a mace *is* missing it. The first version widened the loadout's fallback to the
    slot's family and thereby made every loadout mean what the default meant: Kermit, whose
    list says short sword and whose pack held a mace, reported `already stocked`.
  - **A FLOOR PROTECTS THE STACK UP TO THE FLOOR, so the keep test has to be able to count.**
    Twelve elderberry under a floor of twelve are all protected and the thirteenth is not.
    Asked without a pack it protects the whole stack, which is the safe direction.
  - **A CEILING BELOW A FLOOR IS A LOOP, NOT A PREFERENCE** — buy up to the floor, sell down
    to the ceiling, pay the vendor spread on every lap, for ever. `normalise` raises the
    ceiling and says so rather than honouring a pair that cannot both be satisfied.
  - **THE SELL LIST BEATS THE NAME GUARD, deliberately.** `keep` protects anything that
    *looks* like equipment or money, which is right by default and is why a character
    carrying fifty-six sapphires it will never cast with could not shed them without editing
    a regex twenty-one characters share. Worn still beats everything: `plUsing` is the
    server's own answer and no list can sell the shield off your arm.

  Keyed on the **character name**, never the agent handle — `t1` is this checkout's word for
  a roster slot, and a loadout follows the character. `loadoutFor` caches on mtime, so the
  per-pass cost is a `stat()`.

  **THE GEAR HALF IS THE ONE PART THAT IS ABOUT THE FLEET RATHER THAN ABOUT A CHARACTER**,
  and so it is the one part worth handing to all of them at once — *Apply gear to fleet* in
  the planner, or `node tools/m59-loadout.mjs <name> --gear-to-fleet --apply`. How many
  reagents a caster burns is its own business; "fight with a short sword and wear leather" is
  a decision about how the fleet plays, and saying it twenty-one times is how it ends up said
  twenty-one slightly different ways. Four things it does rather than documents:

  - **It copies `gear` and nothing else.** Every carry list, school plan, sell list, keep
    list, note and purse floor it passes over is left exactly as it was found, which is what
    makes it safe against characters somebody has already planned by hand.
  - **An empty gear list is REFUSED.** That is the ordinary state of a loadout nobody has
    filled in — not an instruction to clear twenty-one weapon preferences — and applying it
    would have reported success. `allowEmpty` is how somebody says they meant it.
  - **It plans first and the plan is the same function as the write**, `applyGearToAll` with
    `apply: false`. A preview computed by different code from the write it previews is a
    preview of something else, and this one writes a file per character.
  - **A loadout that will not parse is left alone**, not replaced with one holding only gear:
    the carry list that went missing would look like something nobody ever wrote.

  `gear.from` records which plan a character's gear arrived from, and the planner clears it
  the moment somebody edits the list — a line claiming the gear came from Kermit, over a list
  Kermit never had, is worse than no line.

## Supply: shortfalls, couriers and the trips they cause

- **A SHORTFALL THE BOARD CANNOT STATE IS INVISIBLE TO THE ONLY THING THAT FETCHES IT, AND
  A FLEET SWIMMING IN ONE HALF OF A RECIPE LOOKS WELL SUPPLIED.** `create food` is 2
  elderberry AND 2 herbs, so what a character can cast is `min(elder, herb) / 2` — and the
  fleet total is the one number that cannot say so. Measured 2026-08-11: 61 elderberry and 160
  herbs across twenty-one characters, and **twenty of them could cast zero times**, because
  the herb-rich (1/28, 1/26, 1/23) were standing next to the elderberry-rich (6/1, 6/1, 5/0).
  Read the per-character minimum, never the sum.

  Farm delivery is what is supposed to fix that, and three things stopped it:

  - **`declareInterest` merged the loadout's `wants` and `spare` but not its `needs`** — and
    `needs` is the only field `demandsForRoom` filters on. So only the two reagents with a
    hard-coded target could ever be delivered, and a caster short of forty mushrooms was
    unreachable by the mechanism built to reach it. `wantsOf` now returns quantities;
    **`wants` is a name for "may somebody sell this", `needs` is a number for "how many
    should a courier buy", and a want with no quantity is not a delivery order.**
  - **The recipient list was frozen at pickup.** A courier polls, walks to the apothecary,
    walks back — minutes — and the fleet has moved. Iterating the frozen list and looking
    each name up gave "farmer left the room or is dead" and carried the goods home. A
    delivery is now **addressed to a PLACE**: the board is re-read on arrival and the cargo
    goes to whoever is standing there and short, polled or not.
  - **It was addressed to one room**, so a character one door away got nothing.
    `radius_rooms` (default 2, capped at 3) lets the courier walk the neighbourhood, nearest
    first, stopping the moment the cargo is gone. `roomsWithin` in `m59-map.mjs` walks the
    same three exit sources the router does, so "next door" cannot drift from what `travel`
    believes.

  Two things it now reports rather than swallows. **A counter that does not stock a kind is
  named** (`counter_did_not_stock`) — the run that exposed all this hit one counter with no
  elderberry and another with no herbs and still reported itself loaded. And **what left the
  pack is counted, not what the offer asked for**: a trade that handshakes and moves nothing
  is the same family as Skivlat saying thank you, and only the count tells them apart.

  `node tools/m59-coordination-test.mjs` (25) pins all of it, including that a stale
  declaration and a zero shortfall are both refused as delivery orders.

- **A TRIP THAT CANNOT FIX THE THING THAT OPENED IT WILL RUN FOR EVER, AND EVERY LAP OF IT
  REPORTS SUCCESS.** `bankRun` has five doors and they have different remedies: a full pack
  is fixed by SELLING, a reagent shortfall only by BUYING, and buying needs money. The
  `supply` trigger was added to `checkIfShouldSell` long after `bankRun` learned to read
  that function's answer as `packFull`, so a shortfall was routed to a **market** — Roq
  buys and sells nothing — and the character arrived with an empty pack, sold nothing,
  walked one room to the apothecary with the two shillings it set out with, was refused,
  and walked back with the condition exactly as true as when it started.

  Measured 2026-08-16: **Fozzie made the 110 → 104 round trip every thirty-five seconds for
  over five hours** — 155 `buy_declined` in one day, every one reading `spendable: 2`, 0
  kills in the last half hour — **while holding 27,282 shillings in the bank**. Twelve of
  twenty-one were in the same loop and the fleet was sitting on **666,540 banked
  shillings**. Nothing errored, nothing stalled, and `m59-supervise.mjs` had nothing to
  unstick because the character was moving perfectly well.

  Three things kept it invisible, and all three are the general lesson:

  - **Every trip that was not the food one logged `going to the bank`**, including the ones
    walking to a market. The one line an operator had named neither the destination nor the
    reason, so an hour of ping-pong read as a fleet doing its banking. The note now names
    the errand and carries the trigger and the bill.
  - **THE CHARACTER WAS NOT POOR, IT WAS ILLIQUID** — and the door for that already existed.
    `needsCashFirst` sends a character to a bank before the shop and was written for hunger;
    nobody wired it to supply. A balance buys nothing while it is in the bank.
  - **The comment saying this trip "cannot spin, because it always achieves something" was
    true when it was written** and stopped being true when the trigger was added. A cooldown
    was declined on that reasoning, so the loop ran at one lap per keeper pass.

  `townDestinations` is now the single ordered answer to "which counter", written as a table
  so the next door added is a row rather than another arm of a nested conditional, and
  `reagentGapCost` is the single answer to "what does this errand cost" — the trip and the
  withdrawal both read it, and two answers there is how a character draws pocket money for
  an 8,400sh fill and is back on the road inside the hour. There is a cooldown as well as a
  destination, because the destination fix assumes there is a balance to fetch: with an
  empty bank too, the shortfall is real and unfixable this hour and the character should be
  farming rather than walking.


## The reproduction that settled it

The rule this is the worked example of — a claim that contradicts what is already written
down needs a reproduction before anything is decided on it — is in
[`CLAUDE.md`](../CLAUDE.md).

- **A CLAIM THAT CONTRADICTS WHAT IS ALREADY WRITTEN DOWN NEEDS A REPRODUCTION BEFORE
  ANYTHING IS DECIDED ON IT — and the private server is where that reproduction goes.**
  Not every fact needs an experiment; most observations are just observations, and
  demanding proof of each would stop the work. The bar is **two things at once**: the
  claim cuts against [`CLAUDE.md`](../CLAUDE.md), these notes, the kod, or the extracted
  indexes, **and** something is
  about to be decided on it. Contradicting the literature about a detail nobody acts on
  can wait. Contradicting it about a number a resupply plan rests on cannot.

  The failure this exists to stop, **and it was checked and is WRONG**: *"Meidei only
  sells one item per call"* went into a fleet report as a constraint on feeding
  twenty-one characters. It contradicted a source-cited fact three sections above, and
  the source settles it — `monster.kod:238` declares `vbSellFromInventory = FALSE` for
  every merchant in the tree, exactly **two** classes override it to TRUE
  (`kcshopk.kod:54`, `izzio.kod:54`), and Meidei is `BarloqueBartender is BarloqueTown`
  (`bqbart.kod:11`), which is neither. **She assembles her list on demand and cannot run
  out.** Ask again and she sells again.

  The evidence for overturning the literature had been ONE ambiguous reading: a `shop`
  call whose `got` field listed a single item, with no second call, no purse reading, and
  no catalogue check afterwards. The same session had already logged `apple x10` from
  that same merchant and did not notice the contradiction. **An inventory line saying
  `x1` is a STACK SIZE, not a refusal**, and the two are indistinguishable unless you
  measure the purse. Reading a one-item response as an empty shop also had a cost beyond
  being wrong: it argued for a second food vendor the fleet does not need.

  So when the bar is met: **measure the thing that must change if the claim is true** —
  the purse before and after each call, not the wording of one response — and **repeat
  the call**, because "it stopped after one" and "I only asked once" produce identical
  evidence. A merchant refusal is a sentence spoken to the room (see the Izzio/Ko'catan
  note above), never an error on the wire, so no error has never meant success here.

  **Prod cannot answer this kind of question at all: the fleet is being driven, so the
  subject walks away mid-experiment.** Five candidates in a row were walked out of the
  shop before a second buy. That is not a flaky test, it is the bot holding movement —
  and it is why the controlled reading has to happen on the private server.
# Weapon roulette and the unusable-weapon cap

When bans leave exactly one Create Weapon outcome eligible, reaching the three-item
unusable-weapon cap triggers inspection. Only ineligible summons whose own LOOK
description says “shimmers insubstantially” may be dropped. Equipped or protected
items remain protected, and an unknown description or refused drop cannot clear
the guard. Removal is verified from inventory before another roll.

Ordinary weapons are retained and do not block this specific roulette operation
once inspected; they still consume capacity. This matters for Lew's three looted
long swords, which the old name-only guard counted as failed summons. Beaker's
two short swords and axe were confirmed summons. The all-outcomes-banned and
deliberate-unarmed guards still prevent pointless casts.


## Loot ejection: farmers empty their sale pile into a station or courier they pass

Operator, 2026-10-26: *"a strong downward pressure on our farmer packs: when passing couriers, they should attempt to
offload all sell-planned loot to be sold by that courier. Any service stations with cache-usable space can have a
default (and first eject) of using spare space for sell-gear 'trade goods'"*. `tools/m59-loot-eject.mjs`;
`m59-loot-eject-test.mjs` (30) pins it.

| policy | on | shape | does |
|---|---|---|---|
| `loot_eject` (`lootEject`, also a farm-strategy field) | the giver | `{ to: [station, courier], every_s: 90, batch: 6 }` | when one of `to` (in order) is in the same room, offers it the heaviest rows of this keeper's own **sale plan** (`inventorySalePlan`, state `sell`), at most `batch` per `every_s`. A refusal backs that receiver off for 5 minutes |
| `accept_donations.trade_goods` | the receiver | `true` or `{ keep_free: 0.25, from: [characters] }` | takes a fleetmate's offer of anything, as long as its pack is still `keep_free` empty afterwards; an unweighed pack or offer is a no |

- **Only what a market visit would sell leaves.** The rows come from the same plan the counter uses, so equipped,
  protected, conjured and magic items, food, fleet reagents and loadout keeps stay. **Under a farm town** that is the
  farm town's own plan (`ownSalePlan`: its `keep` list and `sellReserve`/`sellOverflow` caps): since 2026-11-11 the
  Great Ocean farmers eject to Zheng He instead of walking to Marion, and the generic plan would have handed over the
  sapphires the operator reserves for PvP. The courier side is `tools/m59-ocean-courier-run.mjs` (acceptance only
  between laps) and `sellTradeGoods` in `tools/fleetscripts/ocean-courier.mjs` (only what was received, at the quote).
  Two farm-town keys exist for this: `release` (a roster vaultItems/protectedItems name this town sells, because no
  hall trip leaves from it: the Ocean releases blue dragon scales and dark angel feathers) and `reserveOnTop` (the
  sellReserve quantity is USABLE stock and the reserve book's PvP spell floor is added on top, not maxed with it: the
  Ocean keeps 20 sapphires plus 6 for a Bless caster). Both need a sellReserve quantity and a sellOverflow entry.
  Above a 2,000-shilling float the courier hands his purse to Raphael at the Toad (`depositPurseWithDesk`), judged by
  both purses.
- **A stack is offered by amount, and the offer is sized to the receiver** (2026-11-12). `giveItems` sent whole stacks
  as bare ids, which the server reads as ONE, so every ejection moved one or two of each kind while Waldorf stood at
  100% with 120 blue mushrooms. And with real amounts, an offer the receiver cannot hold is refused whole: the receiver
  now publishes its room for trade goods beside its `trade_goods` record (`publishAccepts ... room`), and the giver cuts
  its batch to 90% of it (`fitToRoom`), offering nothing while the courier is full.
- **A delivered stack is held as an amount under a farm town** (`townHeldBackIds`, 2026-11-12). The received-by-trade
  hold can only name a stack, and 29 elderberries from two fleet-mates held Kermit's whole stack of 167 out of every
  offer for three hours. A capped (`sellReserve`) stackable held because some of it arrived keeps its cap plus the
  arrived amount, and the rest is offered; anything else held stays held.
- **The Ocean courier serves the standing requests** (`substrate/courier-requests.json`, 2026-11-12). Each lap plan
  and each return, a requester standing in 552 (automated, quiet) is handed what Zheng holds above his working stock,
  up to its target and what fits, by stationary `supply` read back from both packs (`deliverRequestedReagents`); when
  he holds none, a farmer in 552 may give its surplus above the farm strategy's reserve (`OCEAN_FARMER_RESERVE`). What
  the requesters in 552 still lack is withheld from his sale (`oceanTradeGoodsSale`'s `withhold`, parcels included). A
  requester elsewhere is logged `courier request waiting` and skipped: nothing walks and nothing is held for it. A file
  that will not parse is logged every lap and the last reading that parsed stands. `m59-ocean-courier-requests-test.mjs`.
- **A station passes it on the same way.** It carries `loot_eject: { to: [courier] }`; the courier carries
  `trade_goods` and no `loot_eject`, or goods circulate.
- **Counted by what left the pack**, by id (`giveItems`), like every gift here: a handshake that moves nothing is not a
  delivery. Each one is a `loot_ejected` ledger row and `tally.loot_ejected`.
- **Best value first, worst value dropped.** Operator: *"The whole purpose is maximum income, if there's an overflow of
  loot just drop worst performing bulk/weight to value ratio"*. The offer is ordered by shillings per unit of pack
  (overfarm's `scoreItem`, at the courier's `merchant` tier), best first, so the courier's room goes to the best goods.
  With `overflow_at` (a pack fullness), a farmer with nobody to take its pile drops the WORST value per unit of pack
  where it stands until it is back under the line, at most `drop_max` a pass. Never an unpriced item (unrankable is
  not worthless), never an `extra` item, never on a station.
- **`extra`** names items to eject that the plan keeps (gems the fleet holds as reagents, say). It is the operator's
  explicit choice; nothing ejects gems without it.
- **A station passes on only what it was given** (`only_received: true`). Received trade goods are counted by name in
  `substrate/.trade-goods/<agent>.json` (ids are temporary handles), so a dedication desk whose own armoury is long
  swords passes on the traded long swords and keeps its own.
- Economy faculty: a bot holding economy turns it off. It runs in the sharing pass, so it needs the body quiet (health
  at least 80%, nothing landing, no trade open) and never walks anywhere.


## The floor around a cache is part of the cache (`floor_cache`, `no_dropoff`)

Operator, 2026-11-05: *"Ensure that for our cache/courier pickups the ground nearby is also checked for whatever's desired:
e.g., if an archer needs arrows but Zheng He is full of reagents and has no arrows, but there are arrows on the ground, the
archer should get the nerudite arrows (or regular "arrows") from the ground around Zheng He... and similarly with dropping
off, if Zheng He (or Raphael) can't carry everything to cache, the extra can be dropped off at the ground under them"*.
Refinement the same day: **pickups from the floor are automatic; the drop-off overflow is on by default and `no_dropoff:
true` switches it off** wherever a drop-off is configured or invoked. `tools/m59-floor-cache.mjs`; `m59-floor-cache-test.mjs`
(81) pins it.

| where | pickup (always) | drop-off overflow (default on) | switch |
|---|---|---|---|
| broker `supply` | the giver carries none of a NAMED `what` and both stand in one room: the receiver picks it up around the giver (`from_floor: true`) | the server says `receiver_full`: the giver drops the remainder at the receiver's feet (`to_receiver`, `to_floor`) | `no_dropoff: true` |
| broker `floor_cache` | `action=pickup agent near what amount radius` (`action=scan` is read-only) | `action=drop agent near items:[{name, amount}]` | `no_dropoff: true` refuses a drop |
| fleetscript `supply` step (and every script built on it, e.g. a local bring-to) | an `amount` the giver could not cover is picked up around the giver | through `supply` | `no_dropoff=true` on the step |
| autobalancer cache (`loops.<C>.cache`) | the cache-room restock picks the shortfall up around the cache character before buying | the hand-over's `supply` | `cache.no_dropoff: true` |
| keeper loot ejection (`loot_eject`) | -- | a receiver that takes this giver's trade goods but refused the batch FOR SPACE gets it at its feet, from within 4 squares (no walk) | `loot_eject.no_dropoff: true` |
| practice-bow `pullArrows`, bow-supply `pullBowArrows` | arrows still short after the givers: off the floor around each giver in the room | -- | -- |

- **Exact names, never a family by substring.** `arrows` is the one named family: nerudite arrows first, then arrows. Any
  other want matches its whole name, plural-insensitive, so `wand` never takes `wand of healing` (2026-10-13).
- **Around the HOLDER**, within `radius` squares (default 4, manhattan), nearest first; never a pile elsewhere in the room.
- **Reach is 7 squares** (user.kod:3634 "too far away"); the broker walks the picker within reach (`walk_to`), and a
  candidate it cannot reach is `skipped: too_far`.
- **Judged by the pack.** Each get and each drop is followed by an inventory read; a get or a drop the server refused moves
  nothing and is reported under `refused`, never counted. The server splits a stack to what the picker can hold by itself
  (UserGet: `GetNumberCanHold`), and whatever a whole stack brings in over `amount` is dropped straight back (`returned`).
- **AN OVERFLOW NEEDS TWO AFFIRMATIVE FACTS: WILLING AND FULL** (operator follow-up, 2026-11-05: "Distinguish 'full' from
  any form of 'not taking that'"). `overflowVerdict` in `m59-floor-cache.mjs` is the one rule.
  - *Willing*: for `supply`, the caller's order is the willingness. For loot ejection the RECEIVER's keeper publishes what it
    takes as trade goods every 30 s from `acceptDonations` (`substrate/.floor-signals/accepts-<character>.json`); no record,
    a record older than 5 minutes, `trade_goods` off, or a `from` list without this giver is a no.
  - *Full*: the server's own sentence ("can't carry all the items you have offered", `receiver_full`), or, for loot
    ejection, the receiver's keeper recording that THIS offer would fill its weighed pack past `keep_free`
    (`refusals-<character>.json`, kind `capacity`, written before it cancels). Every other refusal drops nothing: not on
    the take list, not a fleetmate, an unweighed pack or offer, a cursed item, busy, left, offline, a refused amount, a giver
    that no longer has it, no counteroffer, a silent wire. The keeper notes `loot ejection: not dropped at the receiver
    feet` with the reason, once per target and reason.
  - Only what the giver still holds is dropped, and only standing within `radius` of the receiver; a giver that cannot get
    there drops nothing and says so.
- **The stash is reserved.** Every sweep picks up `*` since deploy-2026-11-05-12, so each drop writes a DIBS claim
  (`m59-dibs.mjs addStashClaim`, `source: "floor-cache"`): that item, that room, within `near.radius` of the holder's square,
  for the holder, for 30 minutes. Everybody else's loot pass leaves it; the holder's own sweep may take it back; a pickup
  that wants it takes it by explicit id, which dibs never refuses. A stash claim sits BESIDE an operator's claim on the same
  item and is never replaced by one (any covering claim naming you lets you take it). Spent stash claims are pruned on the
  next write.
- **The floor is a buffer, not a vault.** room.kod `DisposeTimer` (every ~5 min): with nobody in the room every disposable
  floor item is destroyed; with somebody there and more than five floor objects the OLDEST fifth goes
  (docs/m59-coordination-research.md). A cache holder standing in its room keeps the first rule off; nothing keeps the
  second off in a busy room. Expect losses from a stash left long, and prefer the hall when the holder is FULL: the
  autobalancer still sends the farmer to the hall when the cache character is over `full_percent`; the overflow is for the
  part of a hand-over it could not take.
- **Rollout**: loot ejection is keeper code (keeper restart); `supply` and `floor_cache` are broker code (broker handover);
  fleetscripts and the autobalance supervisor pick it up on their next run.


## Make space: drop what was going to be sold (`make_space`, `sale_plan`)

Operator, 2026-11-05: *"A more general harness fix for anytime anyone needs up to maybe 400 bulk/weight space: just
drop items planned to be sold, it's fine.. (maybe have a fleetscript for it or something?? TryMakeSpace [amount] ?)"*.
The incident: Rizzo (t19) conjures his weapons, stood at 97% bulk reading `unarmed -- 60 bulk free, needs 70 to hold
one`, and while that refusal stood every journey to a merchant was refused too. Nothing regenerates pack space.
`tools/m59-make-space.mjs`; `m59-make-space-test.mjs` (43) pins it.

| where | what |
|---|---|
| `sale_plan agent=<a>` (broker tool, keeper op `sale_plan`, `Autopilot.salePlanView`) | READ-ONLY. The keeper's own sale plan on the counter's terms (`ownSalePlan()`: `MARKET_KEEP`, protected names with the island release, the sale loadout, `max_weapons`): every row with id, name, amount, sale_amount, role, recommended, blocked, reason, per-unit bulk/weight, estimated per-unit value, and `droppable` / `drop_block`. Totals: `sell` (what a town trip sells), `keep`, `droppable`; plus `capacity`. Sends nothing to the server. |
| `make_space agent=<a> bulk=N weight=M` (broker tool, keeper op `make_space`, `Autopilot.makeSpaceNow`) | Drops `droppable` rows of that SAME plan until N bulk / M weight is FREE (a target, not an amount to drop; each capped at 400). Returns `{ok, needed, freed, dropped:[{name, amount, why}], short_by}` and, when it fell short, `kept:[{name, amount, bulk, weight, why}]`: the biggest stacks still in the pack and what protects each. A `make_space` ledger row when anything was dropped or it fell short. |
| `run make-space agents=t19 bulk=70` (fleetscript, `tools/fleetscripts/make-space.mjs`) | The same, per agent, in place: no walking. |
| the unarmed remedy (`Autopilot.unarmedMakeSpace`, pass-combat) | For any unarmed body short of the [weapon reserve](#the-weapon-reserve-room-for-the-next-weapon-weapon_reserve): this plan first, to the reserve plus 10 (100 bulk and 100 weight), then the two steps beyond the plan described there, then `armSelf()` again. BEFORE the pack-full town trip. At most once per 10 minutes (`UNARMED_MAKE_SPACE_EVERY_MS`) when the pack was the answer, again after 30 s when the moment was (a trade open, the economy faculty leased); never while a bot holds the economy faculty. |

- **Only the plan.** A row is droppable when the plan recommends it, has queued it (`state: sell`) and blocks it for
  no reason: equipped gear, loadout keeps, protected names, fleet-wanted items, conjured (IA_MADE) items, operator
  keep vetoes and the keep list all stay. Under that, a floor nobody can talk past: never money, never food (the
  larder's call), never a bow, arrows or the chalice, never an id the keeper is holding back (enchanted, just
  delivered), and never more of a stack than the plan's `sale_amount`.
- **Least valuable per unit of what is short, first**, greedily on whichever of bulk/weight is further short;
  `m59-item-value.mjs` for the value and the static weight table for the space. An item of unknown value goes after
  every known one (unknown is not cheap); an unweighed item is never dropped (nothing could say what it freed).
- **Partial stacks**, by exact id and amount: 45 bulk short of fairy wings at 5 each drops 9 of 10.
- **Judged by the pack.** Every drop is followed by an inventory read; a drop the server did not take frees nothing and
  comes back under `refused_items`. Unknown equipment blocks every row, so it drops nothing; an open trade refuses.
- **Short is an answer, and it says what stayed.** When the plan cannot cover the target it drops what it can and says
  `short_by`, with `ok: false`, and `kept` names the biggest stacks left and what protects each (`the keep list`,
  `protected item`, `wanted by the fleet`, a loadout floor). `make_space` itself never reaches outside the plan to make
  up the difference. It used to answer an all-product pack with `dropped: []` and one sentence, every ten minutes, to
  four unarmed farmers for hours (2026-11-18). Quest items are blocked in the plan too: the client never sends a drop
  for one, so choosing it only spent the turn.
- Not the same as loot ejection's `overflow_at` above, which is a standing pack-fullness rule; this is a one-shot
  target, asked for by an operator, a fleetscript or the unarmed hook.


## The weapon reserve: room for the next weapon (`weapon_reserve`)

Prod, 2026-11-18. Gonzo stood unarmed in the Ancient Place for 5.3 hours reciting `unarmed -- 60 bulk free, needs 70
to hold one` 17,710 times with `stuck.lever: null`; Fozzie 3.3 hours at 51 free, Zoot 4.3 at 50 (his inside a town
trip the travel guard had paused for the empty hand), Waldorf at 61, Raphael at 9. Their packs were 400 to 820 orc
teeth and purple mushrooms: product the keep list, the protect lists, the farm town's `keep` and the fleet-wants board
all hold back from sale, so the sale plan was empty and `make_space` dropped nothing. Freed by hand, Zoot conjured and
then re-looted the same teeth to 8 bulk free.

Nothing kept room for the next weapon and nothing could make it. `tools/m59-weapon-reserve.mjs` is one definition
with four readers; `m59-weapon-reserve-test.mjs` (139) pins it.

**The size is the largest thing `create weapon` can hand over: an axe, 90 bulk and 90 weight** (`weaponReserveSize`,
measured off the weight table over the spell's seven results: mace 60/60, short sword 50/50, hammer 80/75, axe 90/90,
long sword 80/60, scimitar 85/70, mystic sword 60/60, weight/bulk). `ReqNewHold` refuses on either ceiling and
`creaweap.kod:116-129` deletes the weapon after the mana is spent, so both dimensions count. The 70-bulk preflight in
`makeWeapon` (`CONJURED_WEAPON_BULK`) is still the line under which a cast is declined; the reserve is what makes
every roll fit, and any ordinary bought, looted or handed-over weapon fits in it too.

**It is in force while a body that fights carries no usable spare weapon** (`Autopilot.weaponReserveNow`). "Usable" is
what `equipBest` would actually put in the hand: `weaponRanking` narrowed by `training_weapon_only`, so not junk,
broken, cursed, banned, PvP-only, magic-graded or unread hall cargo. With a usable spare aboard the reserve is
**waived** and the pack fills to the brim as it always did: the spare is the replacement. **A hoard is not a waiver:**
a body keeps its best two usable spares (`WEAPON_SPARES_KEPT`, by its own ranking), and while it carries a further
one that nothing protects (`surplus`: not enchanted, dedicated, delivered or hall-bound, not unread, not a protected or
loadout-kept name) the reserve stays in force, so the pack does not fill to the brim around the weapons that are
filling it. Kermit, 2026-11-18: six usable spares, "waived", 0 bulk free. It is off for
`never_attack`, a posted room caster, bare-handed training on its own ground, PvP gear, and an unread use list (an
unread hand is not an empty one). `autopilot status` shows it as `weapon_reserve: { in_force | waived, reserve, free,
short_by, reached, last_left, remedy, why }`.

| who asks | what it does |
|---|---|
| `Session.lootFloor` | A sweep leaves any item whose whole stack would take free space under the reserve, in either dimension, and says so: `WEAPON RESERVE — taking it would leave N bulk free, and the next weapon needs 90` on the refusal and therefore on the `kill_drop` row (`m59-lootfate` groups it as `weapon reserve`). A weapon this body may wield is never refused for it, and once one is aboard as a spare the rest of the sweep loots as before. An unweighed pack or item is taken as before: the reserve refuses only what it can show would breach it. Never applied to an explicit id request. |
| the same sweep | **An unarmed body does not pick up a weapon it may not wield** (`UNWIELDABLE — ...`): on its ban list, or outside its "only" weapon. Raphael, allowed nothing but a mace, was carrying four long swords and picked the same ones back up after they were dropped for him. Still taken when something collects it: a loot list that names it, a loot policy's pickup, hall cargo (`town.hall.magicWeapons`), a loadout that keeps or carries it, a vault list, a guild plan still short of it. A `protect` entry does not collect: it says what may not leave the pack, not what to pick up. The one weapon an empty hand may wield is not counted against `max_weapons`. An armed body takes unwieldable weapons as sale stock, as before. |
| the same sweep | **Not a third spare** (`SPARE WEAPONS — ...`): a weapon the body may wield is left once two usable spares are aboard, counting every usable weapon carried (protected names included) and what the sweep has already taken, unless a loot list, loot policy, hall cargo, loadout, vault list or guild want collects it. This does not depend on `drop_junk`: `drop_junk: false` switches the field weapon cap (`fieldWeaponCap`, `max_weapons`) off whole, pickup limit included, which is how Kermit came to carry seven. |
| `planPickup` (overfarm) | `reserve` is counted as carried, so an overfarm lap is full at the reserve line and trades up there. Without it the plan would take what "fits", the reserve would leave it, nothing would be sifted and the overfarm hold on the town trip would never release. |
| `checkIfShouldSell` | A pack that has stopped at the reserve line reads as full (`reserveReached`: within 10 units of it, or a pickup left for it in the last ten minutes with the pack no emptier). The pack now stops at about 95-97% of its ceiling, so every trigger below that fires exactly as before; a `sell_at_load` of 0.97 or 1 and the 97% "sell whatever it is worth" rule could otherwise never be reached. The verdict carries `at_weapon_reserve: true`. Loot ejection's `overflow_at` is not adjusted: set it under 0.94. |

### Unarmed and short of room: the ordered remedy

`passArm` asks it for every unarmed body short of the reserve, before any of the create-weapon branches, so it also
runs for a body that cannot conjure, for one waiting on mana, and on the wall a journey was paused at when the travel
guard's `arm` trigger fired. Each step re-reads the pack and stops as soon as the reserve is free.

1. **Wield a usable carried weapon** (`armSelf`, as always).
2. **Drop what was going to be sold** (`make_space` above, to the reserve plus 10). In the remedy a weapon the plan
   would sell goes first, whatever it is worth: a spare past `max_weapons` is 50 to 90 bulk of what filled the pack.
   (`make_space` asked by an operator still drops the cheapest first.)
3. **Drop gear the body may not use and nothing protects**: a weapon on its ban list or outside its "only" weapon, a
   broken weapon or broken armour, junk, a surplus spare past the two it keeps. Not a magic-graded or unread weapon,
   and not a name its protect, vault or guild lists or its loadout keep. What it drops goes on the looter's shed list,
   so it is not picked straight back up.
4. **Drop the minimum number of units of the least valuable PRODUCT stack**, to the reserve and not a unit past it:
   value per unit of the dimension that is short, cheapest first (orc teeth at 9.3 a bulk go before purple mushrooms at
   11.2 and gems at 21+). Stacks only, weighed and valued (unknown is not cheap, so herbs are never chosen). Then food,
   never the last of a food.
5. **Working stock last, and it says so.** The operator's standing rule is PvP > training > use > vault > sell, and the
   remedy's first prod drop was the wrong end of it: Lew's 14 elderberries, his light/fog practice stock, because they
   were the cheapest stack aboard. A stack is working stock **by name** when a spell the character practises
   (`practice_spells`: `training`), buffs allies with or heals with (`use`) consumes it, read off the same spell
   catalogue the drill costs a cast from (`spellCost`; "orctooth" is the pack's "orc tooth"); and **by quantity** up to
   its loadout carry minimum or create-food target (`use`), its training reserve (`training`) and its PvP reserve
   (`pvp`, `substrate/reagent-reserve-<fleet>.json`). All of it is a candidate only after every unit of product and
   food, in the order use, training, PvP, cheapest first within each. It may still be taken, because re-arming beats
   practising, and then the drop row carries `tier: working` and `stock_class`, the ledger row `took_working_stock`,
   and the journal line reads `made space beyond the sale plan: TOOK WORKING STOCK`.
6. **If the room still is not there, say so with a lever**: see [docs/m59-keeper.md](m59-keeper.md#unarmed-with-no-room-has-two-levers-and-its-own-code).

Never, at any step: anything worn or wielded, money, a bow, arrows, the chalice, a quest item, an id the keeper holds
back (enchanted or dedicated, just delivered by trade, hall-bound magic weapons), a holder's cargo, a curse-cycle
keep, the roulette's training weapon, a cursed item, an operator's keep veto or a loot policy that says keep. Never
while a bot holds the economy faculty, and never with a trade open or the use list unread.

**The dropped stock is reserved where it lies.** Steps 4 and 5 write a stash claim in the dibs book (`by: weapon-reserve`,
this character only, one square around where it stood, 30 minutes), so another farmer's sweep leaves it. Its own
sweep takes it back once it has room past the reserve, which in practice is after its next town or hall trip; a
fleet-mate or a courier that wants it takes it by id, which dibs never refuses. The floor is not a vault (the room's
dispose timer thins it every five minutes), so this is a buffer for the product, not a store: 13 orc teeth is what a
re-armed farmer cost on 2026-11-18. Steps 3 to 5 write one `make_space` ledger row with `beyond_plan: true` and, per
drop, `{name, amount, tier: gear | stock | food | working, stock_class?, why}`; a remedy that could not make the room writes
`unarmed_no_room` with every stack that stayed and what protects it.

**`weapon_reserve: false`** (broker `autopilot` argument, a strategy's `weaponReserve`, default `true`) is the old
behaviour whole: loot to the brim, pick up any sound weapon under the cap, and stop the remedy at the sale plan. It is
`economy`, like `lootOnly` and `overfarm`. Keepers pick the reserve up when they restart.

## An errand's purse is leased

Prod, 2026-10-26: a courier withdrew 6000 for a reagent run and the chalice holder's banking rule (keep the walking
float, deposit the rest at any bank) put it straight back, leaving 400. Every buy then read "sold out" for hours.
Operator: *"Do we not wanna consider this all a bug for allowing this back-and-forth to happen?"*
`tools/m59-purse-lease.mjs`; `m59-purse-lease-test.mjs` (22).

- `autopilot purse_lease={carry, ms, owner}`, or the bank tool's `withdraw` with `lease_ms` (leases the purse it
  leaves), stores `policy.purseLease = { carry, until, owner }`. An hour by default, 12 at most; `null` ends it.
- While it is live, **every** keeper float (`walkingFloat()`: the chalice holder's deposit, town trips, deliveries,
  coop buys) is at least `carry`, and `bank_above` (`bankAboveNow()`) is never below it, so no bank trip fires on the
  errand's money. The test fails if any keeper part reads `policy.walkingMoney` on its own again.
- It lapses by itself to the standard float, like `survival_off_ms`. Status reports it under `money.purse_lease`.
- Explicit orders (the bank tool's own deposit, a FleetScript's buy) are not standing rules and are not held back.


## A desk that follows its server

Operator, 2026-10-27: *"Have Loial's chalice desk be self-centered, wherever he goes it goes (add that if it doesn't
exist, we're gonna want that for other things)"*. `tools/m59-desk-follow.mjs` is the general half: a desk configured
with `'holder'` (or `'server'`, `'follow'`) in place of a room is wherever its server stands. The server reads its own
room; everyone else reads the server's published desk record, and a record older than two minutes means "no desk
known", never the room it was last seen in. `m59-desk-follow-test.mjs` (30).

The chalice desk is the first user: `station_room: 'holder'` in the chalice strategy's answer.

- **The holder never walks to a station.** Rides, desk services and the return all happen where it stands. The desk
  record is republished the moment it changes room, and a following desk is never reported "away".
- **The cup is rationed, because it has to be.** A Chalice of the Rain holds 3 to 5 sips, refills when it is DROPPED in
  a Shal'ille room (`REFILL_ROOMS`), and the last sip deletes it (chalice.kod). A fixed station is always a refill
  room; a following desk may stand anywhere. So the store keeps the cup's count: a refill sets it to 3 (the least a
  cup holds), each ride outside a refill room takes one, and a ride is claimed only while it leaves `cup_reserve` (1)
  behind. **An unknown count outside a refill room is a no.** Rides wait on the board (`rides_paused`) and the menu
  reads "cup needs a refill".
- **It goes and refills between uses** (`chaliceRefillTrip`). Operator: *"seek out the nearest/safest refresh room
  between uses capped at the safe maximum so it never gets emptied, and mark itself 'disabled' if it can't refresh
  until it can"*. When the count is short or unknown and no ride it can still serve is waiting, the holder walks to
  the nearest refill room inside its **risk profile**, tops the cup up there and walks back to `post_room`. The
  profile is the desk's `refill` block, and these are DEFAULTS, not limits: `max_spawn_level: 30` (nothing spawning
  there over level 30; the operator's example is the Lake of Jala's Song, and *"each city has 1-2 exits that fit
  that LVL30/refreshable definition, plus room 2 outside CV"*), `max_hops: 12`, `return: true`, and optional
  `rooms` (pin the list) and `avoid`. `refill: false` keeps the holder home.
- **`allow_exit_confinement_for_refresh`** (desk setting, off by default): `true` lets a refill trip leave the holder's
  confinement for any refill room in the profile; a room number or a list (`2`, `[2, 568]`) only for those. The
  journey names its one room to travel's chalice exception, and the walk back is to `post_room`.
- **The trip is a tagged exception.** Its journey order carries `exception: { name: 'chalice_refresh', permission:
  'allow_exit_confinement_for_refresh', granted_by, why }` (on `movement.order`, the journey ledger and the
  postmortem's `was.exception`), so a watcher can tell an intentional exception from a stray walk and a death on the way
  says which rule put him there. An outside cancel of a tagged journey (the keeper's `/action cancel`, `cancel_movement`)
  is refused unless it says `accept: ["cancel_exception"]`. The keeper's own survival rungs cancel in-process and are
  not affected: a tagged journey still flees. `m59-move-exception-test.mjs` (16).
- **"Disabled" is on the desk record.** No refill room in the profile within reach, the walk failing `fail_limit`
  (2) times, or a confinement in the way (a confinement is the operator's and is never walked through: lift
  `confine_rooms`; `post_room` is where it returns) marks the desk disabled. Travellers then decline it
  (`desk_disabled`) instead of waiting, the menu says so, and the trip is retried after `retry_ms` (10 min). A full
  cup clears it.
- **It refills on the way.** A holder standing in a Shal'ille room with its count short or unknown drops the cup and
  picks it straight back up (`chaliceTopUp`), never with a stranger in the room, at most every two minutes.


## A delivery is not a spare

Prod, 2026-10-27: Zheng He delivered six maces to the dedication desk (verified). The desk's keeper was handed off four
minutes later, and within six seconds the new keeper's field weapon cap (`capFieldWeapons`) dropped all six as spares
over `maxWeapons`, because its protected names held "long sword" but not "mace", and the old keeper's memory of the
delivery died with it. The desk then reported "no spare and no desk sword" with its stock on its own floor.
`tools/m59-received.mjs`; `m59-received-test.mjs` (9).

- **What arrives by trade is written down**, by name and count, per character, in `substrate/.received/`, so a
  replacement keeper reads it. The server's "trade over" is the same packet for a completed trade and a cancelled one,
  so the keeper (`noteReceivedGoods`, every pass) compares the pack before and after a trade in which it was the
  receiver: only names whose count went up arrived.
- **For three hours** (`M59_RECEIVED_PROTECT_MS`) the field weapon cap leaves that many of each delivered name alone. A
  delivery is somebody's decision; a standing rule is not entitled to undo it within the hour.
- **And an enchanted weapon is never a spare**: the cap now skips anything the weapon-magic reading book keeps (a
  dedication is not loot), as the overfarm swap already did.

- **One rule for every path that gives, sells, ejects or drops** (`heldBackIds`): a weapon the reading book knows is
  enchanted, and whatever arrived by trade within the window, stays. The field cap, the sharing gift
  (`giveFarmReagents`), loot ejection, the market-visit sale estimate and the counter's `sell_all` all ask it. Prod,
  2026-10-27: the sharing rule gave Piggy's only dedicated mace, sitting in the pack while he wielded a hammer, to a
  fleet-mate's weapon demand, twice in 32 seconds.
- **And what a keeper had read survives the handoff.** A fresh keeper read a dedicated mace as "unknown" until a look,
  so the magic-weapon preference could not prefer it and the fighter wielded a plain hammer after every handoff (Piggy,
  2026-10-27). The weapon-magic readings are saved after every sweep (`substrate/.weapon-magic/<agent>.json`) and a new
  keeper loads them as `carried`: believed at once, queued for a fresh look, dropped if the id now names another item.
