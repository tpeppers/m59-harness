# The Sword of Riija, in three phases

The Monk of Riija (Ko'catan, room 2151) teaches Riija spells only to someone **wielding** a sword
of Riija bound to themselves (`kcrjmonk.kod` `CanAddSpell`). The sword assembles itself the moment
a character holds all four shards earned by the same quester (`swshard.kod:52-150`). The full
derivation with kod citations is `m59-research/reports/riija-sword-quest.md`. The data the scripts
share (rooms, NPC lines, both of Wulfgang's tables, the manifest, the pit puzzle) is
`tools/m59-riija.mjs`. Tests: `node tools/m59-riija-test.mjs` (21, offline).

| shard | NPC, room | say | what completes it |
|---|---|---|---|
| A tip | The Bone Priestess, **2141** | `riija` | an orc pit boss head (anyone's kill), within 1 h |
| B blade | Bahal zax'Ot, **2136** | `kohuzotz` | a live dragonfly queen from Cliff Hive **2111**, charmed with a meat pie and escorted into his hut, within 1 h |
| C crosspiece | Wulfgang zax'Ak, **2101** | `inventory` | the one shipment he names from his karma table, in one stack, within 1 h |
| D handle | Hanla zax'Ta, **2100** | `arrows` | good: nerudite to the Bone Priestess, feather back to Hanla. Evil: the quester kills an avar shaman and picks up the feather |

Speech counts only within five squares (squared distance 25). Karma must be **>= +10 or <= -10**.
Anything in between gets nothing from Wulfgang or Hanla, and the quester refuses that case before it
asks. Each node lasts one real hour. A failure locks a retry for one logged-in hour.

## The phases

All three are FleetScripts. Run them from the fleet REPL (`node tools/m59-fleet-repl.mjs --fleet <f>`,
`dry <script> ...` first). Each one resumes where it stopped. No public file names a character.

```text
# 1. PREP: stock hall 713 for the quester's side. Start with `plan`, which is read-only.
riija-prep agents=<courier> side=good mode=plan
riija-prep agents=<courier> side=good mode=buy where=island          # Moxal pies, Wulfgang apples, Tepal ore -> 713
riija-prep agents=<courier> side=good mode=buy where=mainland items=herbs,elderberry,mushroom,waterSkin
island-trip agents=<courier> task=riija-prep taskParams={"side":"good","mode":"deposit"}
riija-prep agents=<courier> side=good mode=dispense                  # Duke's Feast Hall 953: grapes (ale for evil)
riija-prep agents=<courier> side=good mode=draw fromHall=714 items=jewelOfFroz

# 2. PIT BOSS HEAD: team of four, first agent to chamber A, the rest to chamber B
riija-pitboss agents=<a>,<b1>,<b2>,<b3> [lever=<b1>] [holder=<a>] [stow=hall]

# 3. QUESTER: per shard, ask -> draw from 713 -> deliver -> verify; then prove and wield the sword
riija-quester agents=<quester> [shards=C,D,A,B] [home=<room>]
island-trip agents=<quester> task=riija-quester taskParams={"shards":"C,D,A,B"}   # from the mainland
```

**Prep** reads the hall's last chest readings (`m59-hall-chests.mjs --hall 713`) and compares them
with the side's manifest. The manifest is Wulfgang's whole table for that side, a chunk of nerudite
on the good side, `queenPies` spare pies, and the head. Each lap fetches at most `cap` of one item.
Use `skip=elderberry` (any manifest key) to fetch a row only when it is asked for. The courier must
be able to enter 713, which means being a guild member or ally of rank sir or higher.

**Getting to chamber A.** Grog's Antechamber (2507) has one door from the caves: the Archaic
Hollows' (2502) **north** edge (`orccave3.kod:68`, landing r164c25; the way back, `orcpita.kod:70`,
lands r3c41). Brog's (2508) is entered the same way over 2501's north edge (`orccave2.kod:67`).
The Hollows' north edge is the top of a corridor on its upper shelf (floor 9600), which the lower
Hollows cannot climb to, so `travel 2507` from where 2501 lets you in bounces and gives up after
25 hops. Chamber A's agent therefore takes the island's admitted Hollows transit and turns north at
the upper passage (`enterGrogsAntechamber`, `tools/m59-island-route.mjs`; `grog-antechamber
agents=<a>` on its own). It needs running vigor for the declared r40c33 > r40c29 crossing. Inside
2507 the corridor meets the chamber only through a ceiling-lift door at r92 that a `go` from
r93c24-26 opens for 60 s (`orcpita.kod:76-85`); that door is not yet confirmed live.

**Pit boss.** The lever at 2508 r48c29 solves the puzzle when the users in chamber A (2507) and
chamber B (2508) satisfy the kod's arithmetic: `A*3=B`, `A*2=B` or `A*2=B*3`, which is 1:3, 1:2 or
**3:2**. The kod comment's "2/3" is wrong, and 2:3 does not solve. Every user counts, so a stranger
in a chamber breaks the ratio. A barrier keeps the four bodies together: if any one is off its
square, all four stop before the lever. One farm posture on "orc pit boss" covers the boss and the
`OrcPitBossBody` it leaves behind. The head drops when the body dies. The holder loots it, plus a
mystic sword if one dropped (that is the evil table's cheapest row), and deposits both in 713.

**Which solution, and how each chamber gets out.** The lever moves each chamber's floor
(`SOLUTIONSECTOR`, sector 1; it rests at 500) for 60 s. Who stands on the marked squares decides
the heights (`orcpitb.kod:15-29`, `EvaluatePuzzle`):

- `squares`: someone on 2507 r83c25 and on 2508 r45c29 and r51c29. A goes to 600, B to 250.
- `plain`: anything else. A goes to 900, B to 0.

Measured on the mover's own step masks (`m59-orc-pit-floors-test`):

- B leaves at 0, 100 or 250, up its north spoke to the west edge to 2506 (r7c1).
- A leaves only at 600 (the east spoke, floor 600, ceiling 680) or at 750 (the north spoke).
- At 900, A's only open spoke is the west one. A zero-headroom sector seals it at r85-86 c12,
  and the south loop is a dead end, so `plain` strands chamber A.

**`squares` is therefore the default.** It works with three bodies: the puller stands on r45c29,
which is exactly 3 from the lever (`lever.kod:61-62`).

How the moving floor reaches the router:

- `m59-varsectors` reads the heights from `DoSolution`'s callers.
- The heights are baked as door states beside each room's corridor door (`m59-ceiling-doors.json`,
  `FLOOR_LIFTS`).
- The keeper applies them when the server's floor packet arrives.

The "through" step is two parts:

1. `leaveChamber` (`tools/m59-orc-pit-exit.mjs`) waits for that packet, then walks fine chords off
   the chamber onto a fixed spoke: A stops at r86c39, B at r41c28. Only this part races the 60 s.
2. An ordinary `walk(2506)` from the spoke.

**Both antechambers drain into a dead end next to the lair.**
- 2507's route out of chamber A drops down one-way ledges: the 600 spoke, then 500, then 450 at
  r57c37, 350 at r41c37 and 200 at r26c39. It ends in the room's north part (762 squares), whose
  only exit is the east edge to 2506. 2506's west edge also lands there, at r7c61.
- 2508 is the same shape: 2506's east edge lands at r8c4.

So `walk(2507)` from the lair puts a body somewhere it can never walk to r83c25. That is how Zoot
was left at r35c27 (09:58Z, 2026-11-14).

**The way back to a chamber is one room at a time** (`approachChamber`, `tools/m59-orc-pit-exit.mjs`):

1. 2506, then 2509, then 2500, then 2501.
2. Then 2501's north edge into 2508's corridor (B), or the Hollows transit into 2507's corridor (A).
3. Each corridor reaches its chamber through its ceiling door.

The script starts every run from wherever the body is, using this route.

**After the fight:**
- Once inside, the keeper's posture is pointed at 2506.
- With `after=stay` (the default), a body still in the lair keeps that posture, rather than going
  back to one that names a room it cannot reach.

**More heads (`mode=reenter`).** `orcpit1.kod:61` sets `viBossResetTime = 20000`, which overrides
the 30 minutes in `bossroom.kod`. Once the boss is dead, the last user leaving 2506 starts a
20-second timer, and the first user entering after it resets the boss (`LastUserLeft` /
`FirstUserEntered`). So from the lair, `mode=reenter`:

1. steps every body out to 2507's north part, one edge away;
2. waits until the whole team is out, plus `resetWaitMs` (30 s);
3. walks back in and fights again. No puzzle.

Any team size works.

**Taking the head home (`pit-to-hall agents=<one> items=orc%20pit%20boss%20head`).** This walks one
character from anywhere in 2500-2510 to Ko'catan and the hall (713 by default), then deposits the
named items. Route and reasons are in `tools/m59-pit-to-hall.mjs`.

1. **2507's north part:** a fine walk (`checkedIslandWalk`) to r6c59, then one hop east to 2506.
   Plain `travel` and `walk_to` chords stalled there (2026-11-15).
2. **2506:** door 1 is a ceiling slab on the c14/c15 line at r56-58. It rests shut and opens for
   9 s to a `go` from r56-57 c14-15 (`orcpit1.kod:201-213`). The script walks onto r57c15, says
   `go`, then walks row 57 west to r57c3 and hops to 2509.
   - Before this, `m59-varsectors` missed every door in this room, because its constants are mixed
     case (`SECTOR_DOOR1a`). The router therefore planned a coarse way round that the fine trace
     refuses, which is the `travel 2506>2509` budget failure.
   - 2506 is now in `m59-ceiling-doors.json`.
3. **2509:** one ordinary hop to 2500.
4. **2500 onward:** cave-walk-on's chain to Ko'catan, with 2502 and 2505 admitted one body at a
   time.

It resumes from wherever it stopped, and any failure names the step and the room and square.

**Quester.** It first draws a kit from 713 containing only what is certain to be needed: the head,
the ore on the good side, and pies. Then it asks each NPC. Wulfgang's request line goes into the
questbook (`substrate/questbook/<fleet>/`, gitignored) before anything else happens. The quester
then draws exactly that row and hands it over. Each shard is read back by class and by its binding
sentence. On a re-run, an open node resumes without being asked again. When an expired node has
failed on the server and the cooldown has passed, `reset=true` clears it from the questbook. Bahal's
leg waits for a queen to spawn, charms her, and escorts her hop by hop: at each exit it stops at the
departure square and waits for the same queen. The last step proves the sword names the quester and
wields it.

## Shard B: the queen escort, as the kod has it

Read 2026-12-15 from `dflyq.kod`, `monster.kod`, `questnode.kod`, `kc5.kod` (2135),
`kmadscih.kod` (2136) and `truce.kod`. Each line is a rule a helper script must follow.

- **The charm.** A meat pie charms a queen only if her master is nobody or a User
  (`dflyq.kod` GotWantedItem). The receipt is "...looks at you with obvious adoration"
  (`LINES.queen`); anything else means she has a non-user master. The pie is eaten either way.
- **What Bahal accepts.** The node (template 34, `QN_TYPE_MONSTER_BRING`) looks in the quester's
  room for a queen whose master is THE QUESTER, then for one with no master
  (`questnode.kod:747-786`). A queen mastered by a helper does not count. A pie from the quester
  takes her from the helper, because the helper is a User. The delivered queen is moved to the
  pen in 2135 with Bahal as her master.
- **Following across an exit.** When the master leaves, the queen follows only if
  `queenRow - leaveRow <= 3 AND queenCol - leaveCol <= 3` (`monster.kod` SomethingLeft). The test
  has no absolute value, so a queen anywhere north or west of the departure square always
  follows, and one more than 3 south or east never does. She also follows only if the new room
  holds fewer than 6 mastered monsters (`GotoMaster`).
- **2135 already holds five.** `kc5.kod` keeps `MAX_QUEENS = 5`. Its generators spawn queens in
  the pen (rows 31-39, cols 30-38), and the room makes each one Bahal's. With those five, any other
  pet in 2135 (a second charmed queen, anybody's summons) takes the mastered count to 6, and the
  escorted queen does not follow in. Every queen arriving in 2135 runs `CapQueens`, which deletes
  the extra **pen queens first**. Keep the escorted queen out of the pen squares.
- **The hut doors.** 2135 enters the hut from r31c23 and r32c23 (landing at hut r4c3) or from the
  pen door r35c30 (landing at hut r6c7). The hut's r4c2 door comes out at 2135 r31c22, outside the
  pen; its r6c8, r7c7 and r7c8 doors come out at r35c31, inside it. The router picks the pen door
  both ways (`findPath` 2111 -> 2136 ends `go r35c30`; 2136 -> 2125 starts `go r6c8`). The baked
  way out of the pen runs r37c32 > r38c31 > r38c28, through the five wild queens at r37c29-32, and
  that is the 12-06 wedge. Enter by r31c23 and leave by r4c2.
- **The road is seven hops**, not two: 2111 > 2112 > 2113 > 2114 > 2115 > 2125 > 2135 > 2136.
- **Truce** (`truce.kod`, Shal'ille level 4, 20 mana, 1 emerald + 1 yrxl sap) sets
  `ROOM_NO_MOB_COMBAT` on ONE room. While it lasts, no attack in that room may have a monster as
  attacker or victim, and no monster may cast (`room.kod` ReqSomethingAttack, ReqSpellCast). It
  covers the queen, the helper and everyone else in the room: farmers stop killing. It lasts
  `random((20+power)/2, 20+power)` seconds, 10-20 at power 1 and 60-120 at 99. It cannot be
  recast while it is active ("Combat with monsters is already impossible here"), nor in a
  no-combat room. An angeled caster is refused while another player who cannot be helped, or any
  logoff ghost, is in the room. That includes a fleet-mate who has just played dead there. Every
  room of the escort costs at least one cast. A long crossing costs more.

`queen-ferry` (a local pad, `substrate/fleetscripts/`) predates these rules and does not yet:
- check the adoration line;
- cast truce;
- choose the hut door;
- respect the one-sided follow test;
- refuse a room that already holds a pet;
- keep the queen out of the pen.

`riija-quester`'s B leg has the same gaps, except for the adoration line.

## Corrections to the report

- **Wulfgang's room is 2101, not 2144.** `tpost1.kod` is `RID_JUNGLE_TRADING_POST` = 2101. 2144
  (`RID_KD4`, aliased `RID_TRADING_POST`) is the jungle clearing outside the shop.
- **The third pit ratio is 3:2, not 2:3**, as described above.
- **The "all B squares" solution can never fire.** `OrcPitB.AllBUsed` sets `bBTwo` three times and
  never sets `bBThree` or `bBFour`. The reachable outcomes are `plain` (A 900 / B 0) and `squares`
  (A 600 / B 250).

## Not yet confirmed live

The table below lists what the scripts assume and what happens if an assumption is wrong. Each
failure is loud: the step stops and says why.

| assumption | if wrong |
|---|---|
| request-line wording after the client's markup | `readShipment` refuses, and the line stays in the questbook |
| the chamber squares in `PIT` are standable | the team aborts before the lever |
| the 2507 corridor door at r92 opens to a `go` from r93c24-26, and the chamber walk passes it | the walk stops short and the team aborts at the chamber check |
| the server's sector-1 packet arrives, the keeper applies the baked chamber state, and the fine exit lands on the spoke | `leaveChamber` aborts the team, naming the floor it saw or the refused chord |
| `walk(2506)` from the spoke reaches the boss area | the walk is refused, and the team aborts at the boss-area check |
| the keeper engages a level-115 boss, and an avar shaman on the evil route | `harvest` times out |
| `loot` takes the head and the feather off the floor | the holder or quester check fails |
| Tepal sells nerudite after `precious stones`; the Feast Hall dispensers' names and access | the prep lap reports nothing bought or dispensed |
| the queen follows across each hop | the escort stops and the node stays open |

Shop prices, Feast Hall access and the east-tower guard on the way into the jungle are covered in
the report. An evil captain takes a 1,000-shilling bribe (`kcguardE.kod:96-126`).
