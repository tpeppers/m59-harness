// Where each creature actually lives, and what else lives there.
//
// Monsters in Meridian 59 do not roam the world looking for you. Every room has a
// generator with a fixed spawn table, and a creature appears in a room only if that
// room's table names it. So "where do I find giant rats" is a LOOKUP, and a keeper
// that wanders room to room hoping to trip over one is running the wrong algorithm
// entirely — it walks a character across the map into the Princess's castle to hunt
// vermin that were never going to be there.
//
// Built from compendium/data/spawns.json, which is extracted from the kod room
// sources and carries the spawn chance, the population cap, and the cite line for
// every entry. NOT from the rendered creature pages: groundwormlarva.html used to claim
// "no room in the world declares this creature", while the data shows it generated
// at 70% in OutdoorsF6 and again in OutdoorsF7 — which is exactly where a character
// of mine kept dying to something the page said could not be there. (The pages keyed
// rooms by the spelling a room used, &Groundworm, not the class GroundWorm; fixed in
// extract-zones.mjs 2026-10-21, but this file still reads the extracted data directly.)
//
// Levels and karma come from tools/monsters.json (viLevel / viKarma straight out of
// the class definitions), because the danger of a room is the level of the WORST
// thing in it, not of the thing you meant to hunt.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A CREATURE'S DECLARED LEVEL IS NOT ALWAYS THE LEVEL YOU FIGHT.
//
// Everything downstream reads viLevel and viDifficulty off the class and treats them as
// facts about the thing that will hit you. For faction troops they are not. Every troop
// runs `FactionTroop.Constructor` (troop.kod:215), which calls `SetEquipment`, and that
// method OVERWRITES both from two random rolls made at the moment of creation:
//
//     viDifficulty = piBaseDifficulty + iBonusModifier    % from the WEAPON roll
//     viLevel      = piBaseLevel      + iBonusModifier    % from the ARMOUR roll
//
// and then a gauntlet roll adds +20 level and +1 difficulty on top of that. No subclass
// overrides either method, so it applies to all four.
//
// So "soldier of the Duke's army" — declared level 50, difficulty 2, rating 270 — is
// really anywhere from 70/3 (rating 390) to 145/7 (rating 855), averaging about
// 101/4.5 for a rating of 572.
//
// THAT DIFFERENCE IS THE WHOLE ARGUMENT FOR GOING THERE. 270 puts a soldier just above a
// fungus beast's 210 and reads as a soft target you could farm for its armour; 572 puts
// it between a zombie (405) and a groundworm (600), harder than the graveyard night
// shift rather than easier. CLAUDE.md carried the 270 reading and concluded they were
// "barely more dangerous than the current prey" — and the death record disagrees, with
// faction soldiers present at 241 of the 403 attended deaths on disk.
//
// THE LEVEL BONUS COMES FROM THE ARMOUR, which is the thing you would be farming one for.
// The 30% wearing scale are +75 levels; the soldier carrying the best prize is the one
// you least want to meet.
//
// Recorded as a RANGE, with the top-level level/difficulty/attack_rating carrying the
// WORST case — every consumer of those three is either a safety gate (refuseEngagement,
// capBlockers) or a room-danger ranking, and for those, guessing low is the expensive
// direction. Anything asking the opposite question — "is this worth killing at all",
// which wants the floor — should read `rolled.level.min` instead of the top-level number.
const TROOP_ROLLS = {
  cite: 'kod/object/active/holder/nomoveon/battler/monster/troop.kod:531',
  // random(1,100) over a weapon, whose iBonusModifier becomes the DIFFICULTY bonus.
  difficulty: [
    { p: 35, d: 3, what: 'Longsword' },
    { p: 20, d: 2, what: 'Axe' },
    { p: 10, d: 2, what: 'Hammer' },
    { p: 10, d: 1, what: 'Mace' },
    { p: 15, d: 1, what: 'ShortSword' },
    { p: 10, d: 4, what: 'Scimitar' },
  ],
  // A SECOND random(1,100), over armour, and this one sets the LEVEL.
  level: [
    { p: 35, d: 20, what: 'LeatherArmor' },
    { p: 35, d: 50, what: 'ChainArmor' },
    { p: 30, d: 75, what: 'ScaleArmor' },
  ],
  // `if iRandomNumber < 20` against random(1,100) is 1..19 — NINETEEN percent, not the
  // twenty it reads as. Kept exact because it is the only roll that moves both numbers.
  both: [
    { p: 19, level: 20, difficulty: 1, what: 'Gauntlet' },
    { p: 81, level: 0,  difficulty: 0, what: 'bare arms' },
  ],
};

// WHAT A SOLDIER ACTUALLY LEAVES BEHIND, WHICH THE TREASURE TABLE DOES NOT KNOW.
//
// Every troop resolves to `TID_NONE` — `notres.kod`, the treasure type that drops
// nothing — so `loot` on these rows is empty and truthful and completely misleading.
// Their gear is not treasure: it is the contents of `plUsing`, dropped by `DropEquipment`
// (troop.kod:1040) on a SEPARATE roll the treasure extractor never sees.
//
// Three things about that roll decide whether farming one is worth the walk:
//
//   * `EQUIPMENT_DROP_PERCENT = 20`, rolled PER ITEM (troop.kod:33). One kill in five
//     yields any given piece it was carrying.
//   * What does not drop is `Delete`d, not left on the corpse. There is no second chance.
//   * **THE SHIELD NEVER DROPS.** `AND (NOT IsClass(oUsedItem,vcShieldClass))`, commented
//     "Don't drop the shield! It's a quest/special item!". Every soldier carries one and
//     none of them can ever be collected, which is the opposite of what CLAUDE.md said.
//
// So the number that matters is carried% x 20%: leather is 35% x 20% = SEVEN PERCENT, or
// about fourteen soldiers per leather armour — each of which rates a mean 572.
const TROOP_DROPS = {
  cite: 'kod/object/active/holder/nomoveon/battler/monster/troop.kod:1040',
  per_item_percent: 20,
  carried: [
    { item: 'Longsword',    slot: 'weapon',  carried_percent: 35 },
    { item: 'Axe',          slot: 'weapon',  carried_percent: 20 },
    { item: 'ShortSword',   slot: 'weapon',  carried_percent: 15 },
    { item: 'Hammer',       slot: 'weapon',  carried_percent: 10 },
    { item: 'Mace',         slot: 'weapon',  carried_percent: 10 },
    { item: 'Scimitar',     slot: 'weapon',  carried_percent: 10 },
    { item: 'LeatherArmor', slot: 'armour',  carried_percent: 35 },
    { item: 'ChainArmor',   slot: 'armour',  carried_percent: 35 },
    { item: 'ScaleArmor',   slot: 'armour',  carried_percent: 30 },
    { item: 'Gauntlet',     slot: 'gauntlet', carried_percent: 19 },
    // Listed rather than omitted, with the reason. A shield absent from the table looks
    // like an oversight; a shield present at 0% is a finding.
    { item: 'Shield',       slot: 'shield',  carried_percent: 100, never_drops: true },
  ],
};

/** The per-kill drop chance of each thing a troop carries. */
export function troopDrops() {
  return {
    how: 'equipment',
    cite: TROOP_DROPS.cite,
    per_item_percent: TROOP_DROPS.per_item_percent,
    note: 'carried gear dropped on a separate per-item roll, NOT from a treasure table ' +
          '(these classes are TID_NONE). What does not drop is deleted. Shields never drop.',
    items: TROOP_DROPS.carried.map(c => ({
      ...c,
      per_kill_percent: c.never_drops
        ? 0 : round1(c.carried_percent * TROOP_DROPS.per_item_percent / 100),
    })),
  };
}

const round1 = (n) => Math.round(n * 10) / 10;

/** Declared base in, {level, difficulty, attack_rating} each as {min, mean, max}. */
export function rolledTroopStats(base) {
  const span = (rows, key) => ({
    min:  Math.min(...rows.map(r => r[key])),
    max:  Math.max(...rows.map(r => r[key])),
    // The rolls are independent, and level and difficulty each enter GetAttackAbility
    // linearly, so summing the per-roll means gives the mean of the total exactly.
    mean: rows.reduce((a, r) => a + r.p * r[key], 0) / 100,
  });
  const wep = span(TROOP_ROLLS.difficulty, 'd');
  const arm = span(TROOP_ROLLS.level, 'd');
  const gL  = span(TROOP_ROLLS.both, 'level');
  const gD  = span(TROOP_ROLLS.both, 'difficulty');

  const level = { min:  base.level + arm.min + gL.min,
                  mean: round1(base.level + arm.mean + gL.mean),
                  max:  base.level + arm.max + gL.max };
  const difficulty = { min:  base.difficulty + wep.min + gD.min,
                       mean: round1(base.difficulty + wep.mean + gD.mean),
                       max:  base.difficulty + wep.max + gD.max };
  const rate = (l, d) => 3 * l + 60 * d;
  return {
    level, difficulty,
    attack_rating: { min:  rate(level.min, difficulty.min),
                     mean: round1(rate(level.mean, difficulty.mean)),
                     max:  rate(level.max, difficulty.max) },
    // Kept so a reader can see how far off the declared reading was, rather than having
    // to take it on trust that overwriting the class properties was the right call.
    declared: { level: base.level, difficulty: base.difficulty,
                attack_rating: rate(base.level, base.difficulty) },
    why: 'FactionTroop.Constructor calls SetEquipment, which sets viLevel from the armour ' +
         'roll and viDifficulty from the weapon roll; gauntlets add +20/+1 again',
    cite: TROOP_ROLLS.cite,
  };
}

// CLASS NAMES ARE CASE-INSENSITIVE IN KOD, AND A Map LOOKUP IS NOT.
//
// `crnthtwn.kod` declares CorNothTown; `cngrocer.kod` says `is CornothTown`. The compiler
// sees one class. A case-sensitive walk stops at the first hop — silently, and in the
// direction that looks like a legitimate "no, it does not descend from that" — which is
// exactly how m59-merchants.mjs reported a stationary merchant as a wanderer for months.
export function inheritsClass(parentByClass, child, ancestor) {
  const wanted = String(ancestor || '').toLowerCase();
  let current = String(child || '').toLowerCase();
  const visited = new Set();
  while (current && !visited.has(current)) {
    if (current === wanted) return true;
    visited.add(current);
    current = String(parentByClass.get(current) || '').toLowerCase();
  }
  return false;
}

// Room keys in spawns.json are kod class names — "OutdoorsF7" — and the map records
// the same string as `cls`, so this join is exact. (The creature PAGES cite the .roo
// basename instead; different key, same rooms.)
export function buildSpawnIndex({ spawnsFile, mapFile, monstersFile, treasureFile, outFile }) {
  const raw = JSON.parse(readFileSync(spawnsFile, 'utf8'));
  const map = JSON.parse(readFileSync(mapFile, 'utf8'));
  const mons = JSON.parse(readFileSync(monstersFile, 'utf8'));

  // WHAT A KILL LEAVES BEHIND, from compendium/data/treasure.json.
  //
  // This file used to say a drop table could not be built without tracing item creation
  // through 172 monster kod files. That was wrong, and it was wrong in the way worth
  // recording: the compendium had already done it — extract-treasure.mjs reads the
  // TreasureType classes rather than the monsters, which is where the tables actually
  // live, and each type already carries the list of monster classes that resolve to it.
  // 42 treasure ids, 38 tables, 435 rows, 171 monsters mapped, and every row cited.
  //
  // Optional on purpose. The index is still built without it, and every consumer treats
  // a missing `loot` as "unknown", never as "drops nothing".
  const loot = new Map();               // monster class (lower) -> loot record
  if (treasureFile) {
    let tre = null;
    try { tre = JSON.parse(readFileSync(treasureFile, 'utf8')); } catch { tre = null; }
    for (const [tid, t] of Object.entries(tre?.types ?? {})) {
      const rec = {
        tid,
        // chancePercent is that row's share of ONE roll of the table. A monster rolls
        // the table more than once (1 + level/55 + random(0, difficulty/3)), so this is
        // a per-roll share and not a per-kill probability. Named so nobody reads it as one.
        items: (t.items ?? []).map(i => ({
          item: i.cls, per_roll_percent: i.chancePercent, count: i.count ?? 1, cite: i.cite,
        })),
        money: t.money
          ? { min: t.money.min, max: t.money.max, per_roll_percent: t.money.chancePercent,
              cite: t.money.cite }
          : null,
        cite: t.classCite ?? t.cite ?? null,
      };
      for (const m of t.monsters ?? []) loot.set(String(m).toLowerCase(), rec);
    }
  }

  const byCls = new Map();
  for (const r of Object.values(map.rooms))
    if (r.cls) byCls.set(String(r.cls).toLowerCase(), r);

  // class name -> { display name, level, karma }
  const info = new Map();
  for (const m of mons) {
    if (!m.class) continue;
    const disp = m._res?.[m.vrName]?.[0] || m.class;
    info.set(m.class.toLowerCase(), {
      name: disp,
      // The map is keyed lowercase so the case-insensitive class chain can be walked,
      // but the FILE'S OWN SPELLING is what gets published — a `cls` of "duketroop"
      // matches nothing a reader can grep for in the kod tree.
      cls: m.class,
      level: m.viLevel != null ? Number(m.viLevel) : null,
      karma: m.viKarma != null ? Number(m.viKarma) : null,
      // DIFFICULTY, WHICH IS WHAT ACTUALLY DECIDES HOW HARD A THING HITS YOU.
      //
      // It was read out of monsters.json and thrown away, so everything downstream
      // ranked prey by LEVEL — and level is close to the opposite of danger here. A
      // fungus beast is level 50 difficulty 1; a baby spider is level 25 difficulty 4.
      // GetAttackAbility is 3*viLevel + 60*viDifficulty (monster.kod), so the fungus
      // beast rates 210 against the baby spider's 315 and a centipede's 390: the
      // level-50 creature is the SAFER fight by a wide margin, and a band that sorts on
      // level will not offer it while happily offering the things that kill us.
      difficulty: m.viDifficulty != null ? Number(m.viDifficulty) : null,
    });
  }

  // WHAT THE CLASS DECLARES IS NOT WHAT THE CONSTRUCTOR LEAVES BEHIND — see TROOP_ROLLS.
  // Applied here, once, so that `creatures`, `rooms` and `danger` cannot disagree about
  // how hard a soldier hits: a quantity with two homes in this repository has always
  // ended up with two answers.
  const parentOf = new Map();
  for (const m of mons) if (m.class) parentOf.set(m.class.toLowerCase(), m.parent || '');
  // KARMA IS INHERITED LIKE ANY OTHER CLASS PROPERTY. DukeTroop, PrincessTroop and
  // RebelTroop declare no viKarma and get FactionTroop's 0 (troop.kod:189); the Xeochicatl
  // elementals get 0 and the mummy variants -20. Reading only the class's own line left the
  // soldiers at null, which every karma gate reads as "unknown" — allowed by the keeper,
  // refused by the planner — when kod says they are true neutral. Only a DECLARED value
  // up the chain counts: Monster's own default (monster.kod:225, 0) is not in
  // monsters.json, and a town NPC is better left unknown than guessed.
  for (const [cls, meta] of info) {
    if (meta.karma != null) continue;
    const seen = new Set([cls]);
    let up = String(parentOf.get(cls) || '').toLowerCase();
    while (up && !seen.has(up)) {
      seen.add(up);
      const k = info.get(up)?.karma;
      if (k != null) { meta.karma = k; break; }
      up = String(parentOf.get(up) || '').toLowerCase();
    }
  }
  for (const [cls, meta] of info) {
    meta.political_troop = inheritsClass(parentOf, cls, 'FactionTroop');
    if (!meta.political_troop) continue;
    // A troop that declares neither number has nothing to re-roll FROM. Leaving it null
    // keeps it in the "unrecognised, therefore refused" bucket, which is the safe one.
    if (meta.level == null || meta.difficulty == null) continue;
    meta.rolled = rolledTroopStats({ level: meta.level, difficulty: meta.difficulty });
    meta.level = meta.rolled.level.max;
    meta.difficulty = meta.rolled.difficulty.max;
    // Their gear is not treasure and the treasure table says so by saying nothing.
    meta.equipment_drops = troopDrops();
  }

  const creatures = {};                 // display name (lower) -> { ..., sites }
  const rooms = {};                     // room number -> [ { creature, level, karma, chance, cap } ]
  let joined = 0, unjoined = 0;
  const missingRooms = new Set();

  for (const [cls, entries] of Object.entries(raw.byMonster || {})) {
    const meta = info.get(cls.toLowerCase()) || { name: cls, level: null, karma: null, difficulty: null };
    const sites = [];
    for (const e of entries) {
      const room = byCls.get(String(e.room).toLowerCase());
      if (!room) { unjoined++; missingRooms.add(e.room); continue; }
      joined++;
      const site = { room: room.num, room_name: room.name, how: e.how,
                     chance: e.chance, cap: e.cap, count: e.count, cite: e.cite };
      sites.push(site);
      (rooms[room.num] ||= []).push({ creature: meta.name, cls, level: meta.level,
                                      difficulty: meta.difficulty,
                                      attack_rating: attackRating(meta),
                                      karma: meta.karma, chance: e.chance, cap: e.cap,
                                      // `generator` means the room keeps making these.
                                      // `create` means one was placed at construction —
                                      // a shopkeeper, a guard, a set piece. Quintor the
                                      // blacksmith is a `create`, which is why "does this
                                      // room spawn anything" said YES about a smithy.
                                      how: e.how, huntable: e.how === 'generator',
                                      ...(meta.rolled ? { rolled: meta.rolled } : {}) });
    }
    creatures[meta.name.toLowerCase()] = { name: meta.name, cls, level: meta.level,
                                           difficulty: meta.difficulty,
                                           attack_rating: attackRating(meta),
                                           karma: meta.karma, sites,
                                           ...(meta.political_troop
                                                 ? { political_troop: true } : {}),
                                           ...(meta.rolled ? { rolled: meta.rolled } : {}),
                                           ...(meta.equipment_drops
                                                 ? { equipment_drops: meta.equipment_drops } : {}),
                                           ...(loot.has(cls.toLowerCase())
                                                 ? { loot: loot.get(cls.toLowerCase()) } : {}) };
  }

  // TROOPS ARE SUMMONED BY FLAGPOLES, NOT GENERATED BY ROOMS, so `byMonster` — which is
  // built entirely from room spawn tables — has no entry for the Duke's or the Princess'
  // soldiers at all. Two of the three things a fleet standing outside Tos will meet were
  // therefore absent from this index, and a name with no row is one `refuseEngagement`
  // answers with "nothing is known about it".
  //
  // That refusal was right, for the wrong reason, and the wrong reason is load-bearing:
  // it made the two commonest faction soldiers indistinguishable from a typo. They are
  // now here with their real rolled numbers, so the same gate refuses them for being
  // rated 855, which is a judgement somebody can argue with, raise a band against, or
  // decide to accept. `sites` is empty because they genuinely have none — availability
  // is a property of the territory game, not of the map — and huntingGrounds walks
  // `sites`, so nothing will route to them by accident.
  for (const [cls, meta] of info) {
    if (!meta.rolled) continue;
    // FactionTroop ITSELF is abstract — it is the class that defines the roll, and the
    // thing every real soldier inherits it from. Nothing ever creates one, so injecting
    // it published a level-175 creature called "faction troop" that cannot be met.
    if (cls === 'factiontroop') continue;
    const key = meta.name.toLowerCase();
    if (creatures[key]) continue;
    creatures[key] = { name: meta.name, cls: meta.cls, level: meta.level, difficulty: meta.difficulty,
                       attack_rating: attackRating(meta), karma: meta.karma, sites: [],
                       political_troop: true,
                       rolled: meta.rolled,
                       ...(meta.equipment_drops
                             ? { equipment_drops: meta.equipment_drops } : {}),
                       summoned_by: {
                         how: 'flagpole',
                         cite: 'kod/object/active/holder/nomoveon/flag.kod:771',
                         note: 'generated on a timer by a claimed flagpole, and a flagpole ' +
                               'at FACTION_NEUTRAL generates nothing. Whether any exist is ' +
                               'decided by which flagpoles players currently hold, so this ' +
                               'creature can be absent from the world entirely.',
                       },
                       ...(loot.has(cls.toLowerCase())
                             ? { loot: loot.get(cls.toLowerCase()) } : {}) };
  }

  // Precompute the danger of each room once: the toughest thing its table can
  // produce. This is the number that decides whether a room is survivable, and it
  // is not the level of what you came to kill.
  const danger = {};
  for (const [num, list] of Object.entries(rooms)) {
    const worst = list.reduce((a, b) => ((b.level ?? 0) > (a?.level ?? 0) ? b : a), null);
    danger[num] = { toughest: worst?.creature ?? null, level: worst?.level ?? null,
                    kinds: list.length };
  }

  const withLoot = Object.values(creatures).filter(c => c.loot).length;
  const out = { creatures, rooms, danger,
                stats: { creatures: Object.keys(creatures).length, rooms: Object.keys(rooms).length,
                         sites_joined: joined, sites_unjoined: unjoined,
                         creatures_with_loot: withLoot,
                         unmapped_rooms: [...missingRooms].slice(0, 40) } };
  if (outFile) writeFileSync(outFile, JSON.stringify(out));
  return out;
}

// NAMES A CLASS WEARS AT RUNTIME, which the extractor cannot see. A stone troll takes its name
// in `NewOwner` (stntroll.kod): "Guardian of Zjiria" in Ukgoth (RID_I9), "stone troll" anywhere
// else — so the table carries the class name, `StoneTroll`, which is on no creature in the game.
// Every lookup by the name on the wire missed, and the keeper refused the Guardian as "nothing is
// known about it" while it killed ~200 of our characters. Keyed by class; add a row when another
// runtime-named creature turns up.
export const DISPLAY_ALIASES = Object.freeze({
  StoneTroll: Object.freeze(['Guardian of Zjiria', 'stone troll']),
  // THE AVARS TAKE THEIR CLAN'S NAME (avar.kod, avshaman.kod, avchief.kod SetClan): ka5.kod rolls pro-magic and anti-magic
  // 50/50, and the anti-magic half is "kyip-kyip-kreeet ..."; the bone faction's are "chyup-tewee ..."/"bone faction ...".
  // Same class, level, difficulty and drops. Prod 2026-10-27: only "peet-seeeep avar warrior" was in the table, so half of
  // 2115's warriors were "nothing is known about it" -- refused for pulls, fight-back and bystanding (98 and 75 refused
  // retaliations on two characters) -- and accumulated until the room's cap stopped it generating at all.
  Avar: Object.freeze(['peet-seeeep avar warrior', 'kyip-kyip-kreeet avar warrior', 'chyup-tewee faction warrior']),
  AvarShaman: Object.freeze(['peet-seeeep avar shaman', 'kyip-kyip-kreeet avar shaman', 'bone faction shaman', 'avar shaman']),
  AvarChieftain: Object.freeze(['peet-seeeep avar chieftain', 'kyip-kyip-kreeet avar chieftain',
                                'avar leader of the bone faction', 'avar chieftain']),
});

export function withDisplayAliases(spawns) {
  for (const c of Object.values(spawns?.creatures ?? {})) {
    const extra = DISPLAY_ALIASES[c.cls];
    if (extra) c.aliases = [...new Set([...(c.aliases ?? []), ...extra])];
  }
  return spawns;
}

/** The table's row for a creature by the name the server shows, aliases included. */
export function creatureByName(spawns, name) {
  const key = String(name ?? '').trim().toLowerCase();
  if (!key) return null;
  return Object.values(spawns?.creatures ?? {}).find(c =>
    String(c.name).toLowerCase() === key ||
    (c.aliases ?? []).some(a => String(a).toLowerCase() === key)) ?? null;
}

let cached;
export function loadSpawns(file) {
  if (cached !== undefined) return cached;
  try { cached = withDisplayAliases(JSON.parse(readFileSync(file, 'utf8'))); } catch { cached = null; }
  return cached;
}

// Every room that generates something matching `want`, best chance first.
//
// `maxDanger` is the whole point of the call: it drops rooms whose table can also
// produce something too strong, which is the check that distinguishes room 566 from
// room 603. Both list giant rats; one of them also rolls a level-35 groundworm larva
// seven times in ten.
// ROOMS THAT GENERATE ON PAPER AND PRODUCE NOTHING IN FACT.
//
// The spawn index describes what a room's GENERATORS are configured to make. It cannot
// describe what is standing in the room, and a room can be permanently full of something
// that never appears in its generator list at all — at which point the shared
// `piMonster_count_max` is already met and the generators never fire again.
//
// 2601, the Resting place of Marion's ancestors, is the case that found this. Looked at
// on 2026-08-14 it held 26 statues, of which TWENTY-THREE offer only `look` and no
// `attack`: Monster instances on the server, counted against the cap, and unkillable from
// the wire. `PlaceStatues` (marcryp2.kod:161) additionally refuses to reset the room while
// any statue remains, so it never recovers. The index still ranks it the BEST skeleton
// room in the game — 80% of rolls at a cap of 25 — so every keeper offered it walks back
// to it, and nine characters held safe walls there for hours killing nothing.
//
// This is deliberately a short, cited list and not a heuristic. "The room looks full of
// things we cannot hit" is a reasonable live observation and belongs in the keeper, where
// it can be measured; this is for the handful of rooms where the answer is permanent and
// already known, and where leaving them in the ranking costs a fleet its day.
export const DEAD_ROOMS = new Map([
  // Barren until cleared rather than permanent: marcryp2.kod seats 37 LivingStatues against
  // a cap of 25, and a dormant statue offers only `look` until a player within 3 squares
  // wakes it. Killable once awake; see doctrines/local/marionCrypt.jsonc in dum-head.
  [2601, 'over its cap of 25 with 37 statues until at least 13 are killed; a dormant ' +
         'statue offers no attack verb until a player walks within 3 squares of it'],
]);

// AN ORDER IS AN IDENTITY IF ANYTHING ANSWERS TO IT EXACTLY, AND A FAMILY ONLY WHEN
// NOTHING DOES. This is the one rule, and it has to be the one rule everywhere.
//
// Substring matching made `ant` match giANT rat, so an ant keeper ranked rat rooms
// ahead of its assignment and alternated between them forever. Strict equality alone is
// not the fix either: all three faction troops are `... soldier` — `rebel soldier`,
// `soldier of the Duke's army`, `soldier of the Princess' army` — nothing in the
// catalogue is called just "soldier", and one substring is what catches them as a
// family. Both readings are needed and they must never be chosen independently.
//
// So: normalize punctuation and case (a catalogue name "giant rat" and its class
// "GiantRat" are the same identity), look for an exact answer, and fall back to
// substring ONLY when the catalogue has none. `ant` resolves exactly, so `giant rat` can
// never satisfy it; `soldier` resolves to nothing, so it stays the family it always was.
//
// This used to be spelt four different ways — huntingGrounds, the keeper's in-room prey
// check, capBlockers, the bystander test and findCreature each had their own — which is
// this repository's oldest failure mode: a quantity with two homes ends up with two
// answers. `huntedCreatures` answers it for the CATALOGUE and `huntMatcher` for a LIVE
// display name we hold no row for; both go through the same resolution.
const creatureIdentity = (value) => String(value ?? '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

export function creatureMatchesHunt(creature, want) {
  const needle = creatureIdentity(want);
  if (!needle || !creature) return false;
  return [creature.name, creature.creature, creature.cls, ...(creature.aliases ?? [])]
    .some(value => creatureIdentity(value) === needle);
}

// AN ORDER MAY NAME SEVERAL CREATURES, AND "FIGHT BOTH" IS ONE ORDER, NOT TWO POLICIES.
// A room with two generators — Upstairs Castle Victoria makes battered skeletons AND
// zombies — used to be worked by splitting the cohort, one quarry each, because `hunt`
// held a single name. That leaves half the room standing next to something it is allowed
// to kill and declining to, and the room's spawn CAP is what pays for it: the cap is a
// room-wide total (monsroom.kod:242), so what nobody kills is what stops anything else
// appearing.
//
// THE LIST IS A SET OF ACCEPTABLE ANSWERS, NOT A PREFERENCE ORDER. Nothing here ranks
// them and no caller should: the keeper takes whichever is actually in front of it, which
// is what makes a two-generator room pay at the rate it spawns rather than at the rate of
// its rarer half.
export function huntNames(want) {
  return (Array.isArray(want) ? want : [want]).filter(w => creatureIdentity(w));
}

// How to say the order out loud. Every journal line, board column and refusal reads this,
// and a bare array renders as "zombie,battered skeleton" — which looks like a typo in a
// postmortem, at the exact moment somebody is trying to read one.
export function huntLabel(want) {
  const names = huntNames(want).map(n => String(n).trim());
  if (!names.length) return null;
  return names.length === 1 ? names[0]
    : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

// Which catalogue rows an order names. Exact answers win outright; the substring family
// is reached only when there are none — and that resolution is PER NAME, so one name
// resolving exactly does not suppress another name's family.
export function huntedCreatures(spawns, want) {
  const names = huntNames(want);
  if (!names.length || !spawns?.creatures) return [];
  const all = Object.values(spawns.creatures);
  const found = new Map();
  for (const name of names) {
    const exact = all.filter(c => creatureMatchesHunt(c, name));
    const loose = String(name).toLowerCase();
    const hits = exact.length ? exact
      : all.filter(c => String(c.name).toLowerCase().includes(loose));
    // Keyed, so two names resolving to the same row yield one row rather than a duplicate
    // that would double that creature's weight in every caller that counts these.
    for (const c of hits) found.set(c.cls ?? c.name, c);
  }
  return [...found.values()];
}

// The same question asked of a name off the wire. A live room object carries a display
// name and nothing else, so this closes over the catalogue resolution once and then
// answers per object — it is called for every monster in the room on every pass.
//
// The exact branch accepts every identity the resolved rows carry, not just the word
// that was typed: an order given as a CLASS (`RebelTroop`) has to match the display name
// the server sends (`rebel soldier`), and the two are the same creature.
//
// With no catalogue it degrades to substring, which is what the order meant before any
// of this existed — a missing spawn table must not silently stop a keeper recognising
// its own prey.
// Resolution is PER NAME here too, and that is the whole reason this is not simply
// `huntedCreatures(...).some(...)`: exact-vs-substring is decided for each name on its
// own, so `["skeleton", "zombie"]` matches the level-75 skeleton exactly WITHOUT the
// substring branch quietly dragging in the battered skeleton alongside it.
export function huntMatcher(spawns, want) {
  const names = huntNames(want);
  if (!names.length) return () => false;
  const each = names.map(name => {
    const needle = creatureIdentity(name);
    const hits = huntedCreatures(spawns, name);
    if (hits.some(c => creatureMatchesHunt(c, name))) {
      const identities = new Set([needle,
        ...hits.flatMap(c => [c.name, c.cls, ...(c.aliases ?? [])].map(creatureIdentity))].filter(Boolean));
      return live => identities.has(creatureIdentity(live));
    }
    const loose = String(name).toLowerCase();
    return live => String(live ?? '').toLowerCase().includes(loose);
  });
  return each.length === 1 ? each[0] : live => each.some(m => m(live));
}

export function huntingGrounds(spawns, want, { maxDanger = null, limit = 12 } = {}) {
  if (!spawns) return [];
  const hits = huntedCreatures(spawns, want);
  // Only rooms that GENERATE the creature are hunting grounds. A room that merely
  // had one placed at construction will never make another, so it is a location,
  // not a source.
  const generates = (roomNum, name) => (spawns.rooms[roomNum] || [])
    .some(x => x.huntable && x.creature === name);
  const rows = [];
  for (const c of hits) {
    for (const s of c.sites) {
      // A DEAD ROOM IS REJECTED, NOT SKIPPED. Skipping it hid it from the one caller allowed
      // to overrule a rejection — preyRooms' explicit assignment — so on 2026-09-30 seventeen
      // characters ordered into 2601 to clear its statues each walked to 39 instead, noting
      // "leaving for the explicitly assigned farming room" on the way. Every ranking still
      // drops rejected rows, so nothing chooses a dead room on its own.
      const dead = DEAD_ROOMS.get(s.room);
      if (s.how && s.how !== 'generator' && !generates(s.room, c.name)) continue;
      const here = spawns.rooms[s.room] || [];
      // THE THREAT CEILING IS ABOUT BYSTANDERS, NOT ABOUT THE PREY.
      //
      // Prey has to be ABOVE your level to pay anything at all — AdvancementCheck
      // needs monster_level > base_max_health — so measuring a room's danger with
      // the prey included rejects every room worth being in. A level-23 character
      // hunting level-30 giant rats had a ceiling of 29 and was told that all four
      // rat rooms were too dangerous, which left it with nowhere to go; nineteen
      // characters ended up standing in shops and inns because of it.
      //
      // What the ceiling is actually for is the thing you did NOT choose to fight:
      // the level-35 larva sharing a room with the rats, the level-50 spider next to
      // the ants. So exclude the quarry and judge the rest.
      const _others = here.filter(x => x.cls !== c.cls);
      // JUDGE THE NEIGHBOURS BY WHAT THEY HIT WITH, NOT BY THEIR LEVEL.
      //
      // Level is close to the opposite of danger here. GetAttackAbility is
      // 3*viLevel + 60*viDifficulty (monster.kod), so difficulty dominates at sixty per
      // point against three: a fungus beast is level 50 difficulty 1 and rates 210,
      // while a baby spider is level 25 difficulty 4 and rates 315 and a centipede
      // level 30 difficulty 5 rates 390. Damage per blow does scale with level —
      // Fuzzy(viLevel/Random(10,15)) — but difficulty decides how often a blow lands
      // at all, and that is what kills.
      //
      // Judging on level alone rejected rooms for containing the second-safest creature
      // in the game. "something OTHER than your prey here is level 50, above your limit
      // of 32" was a fungus beast, and rooms were thrown out for it while rooms full of
      // centipedes passed. Nine characters were left unplaceable, wandered instead of
      // hunting, and every creature on the death list — ant, spider, centipede, slime,
      // baby spider — is a difficulty-4-or-worse one.
      //
      // The ceiling is expressed in levels, so compare like with like: convert it to a
      // rating with the same formula at difficulty 1, which is what a caller passing
      // "level 32" has always meant to say — that much of a threat, no more.
      // The level test stays as it is, and a room it rejects gets ONE second chance: if
      // everything objectionable in it hits no harder than a fungus beast, keep it.
      //
      // Written this way on purpose. A threshold expressed directly in ratings would need
      // calibrating against how much punishment each level can take, and I do not have
      // that; guessing it low leaves the fleet unplaceable and guessing it high walks it
      // into centipedes. This can only ADD rooms the old rule threw away, never remove
      // one it allowed, so the worst case is the behaviour we already had.
      //
      // FORGIVING_RATING is the fungus beast: level 50, difficulty 1, rating 210, and the
      // creature this fleet demonstrably farms without dying to it. Anything at or under
      // that is not what is killing us — every creature on the death list (ant 360,
      // spider 390, centipede 390, slime 345, baby spider 315) is well above it.
      const others = _others;
      const worstOther = others.reduce((m, x) => Math.max(m, x.level ?? 0), 0);
      const d = spawns.danger[s.room] || {};
      const overLevel = maxDanger != null && worstOther > maxDanger;
      // Unknown difficulty means unknown danger, and unknown is not forgiven.
      const ratings = others.map(x => attackRating(x));
      const allGentle = ratings.length > 0 && ratings.every(r => r != null && r <= FORGIVING_RATING);
      const tooHot = overLevel && !allGentle;
      rows.push({
        room: s.room, room_name: s.room_name,
        creature: c.name, level: c.level, karma: c.karma,
        chance: s.chance, cap: s.cap, how: s.how,
        toughest_here: d.level != null ? `${d.toughest} (${d.level})` : null,
        also_here: here.filter(x => x.cls !== c.cls)
                       .sort((a, b) => (b.level ?? 0) - (a.level ?? 0))
                       .map(x => `${x.creature} ${x.level}${x.chance ? ` @${x.chance}%` : ''}`),
        ...(tooHot ? { rejected: `something OTHER than your prey here is level ${worstOther}, ` +
                                 `above your limit of ${maxDanger}` } : {}),
        ...(dead ? { rejected: `dead room: ${dead}` } : {}),
        ...(overLevel && allGentle
              ? { allowed_anyway: `level ${worstOther} is over the ${maxDanger} limit, but nothing ` +
                                  `here hits harder than ${Math.max(...ratings)} — a fungus beast ` +
                                  `rates 210 and a centipede 390` } : {}),
      });
    }
  }
  // RANK BY THE PREY'S SHARE OF THE ROOM, not by its raw spawn chance.
  //
  // Two rooms can both list centipedes at 50%, and be completely different places to
  // stand: one where the rest of the table is also centipedes, and one where the
  // other half is baby spiders that will attack you while you fight. Everything in a
  // room comes for you; only the share you are hunting pays you anything.
  //
  // This is not theoretical. Every room a Qor character may legally hunt in is 50-75%
  // baby spider and only 25-50% centipede — they are the one faction hunting the
  // MINORITY spawn everywhere they can go, and they accounted for thirteen of the
  // fleet's last twenty deaths.
  const share = (r) => {
    const here = spawns.rooms[r.room] || [];
    const total = here.reduce((a, x) => a + (x.chance ?? 0), 0);
    return total ? (r.chance ?? 0) / total : 0;
  };
  for (const r of rows) {
    r.share_of_room = +(share(r) * 100).toFixed(0);
    r.bystanders = (spawns.rooms[r.room] || [])
      .filter(x => x.cls !== rows.find(y => y === r)?.cls && x.creature !== r.creature)
      .reduce((a, x) => a + (x.chance ?? 0), 0);
  }
  const ok = rows.filter(r => !r.rejected)
    // Share first, then raw chance to break ties. A room that is mostly your prey is
    // worth more than a busier room that is mostly something else.
    .sort((a, b) => (b.share_of_room ?? 0) - (a.share_of_room ?? 0) || (b.chance ?? 0) - (a.chance ?? 0));
  const bad = rows.filter(r => r.rejected).sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0));
  // Rejected rooms are RETURNED, not hidden — a caller that cannot see why the
  // obvious room was skipped will keep trying to send characters there.
  return [...ok.slice(0, limit), ...bad.slice(0, 4)];
}

// WHAT SHOULD THIS CHARACTER BE KILLING RIGHT NOW.
//
// Two hard constraints, and they pull against each other.
//
// PAYS: AdvancementCheck only rolls when monster_level > base_max_health. Max health
// IS the level, so prey at or below your own level pays literally nothing — a room
// full of level-25 mummies is worthless to a level-25 character, and fifteen of mine
// ground away in one for the best part of an hour proving it.
//
// SURVIVABLE: and yet the prey must be ABOVE your level to pay at all, so "nothing
// above my level" is not available as a safety rule. `over` is the usable band, and
// what actually decides survival is not the prey but the TOUGHEST thing the room's
// table can roll — the level-35 larva sharing a room with the level-30 rats.
//
// KARMA is the third constraint and applies to the schools. A kill is an act worth
// the NEGATIVE of the victim's karma, so killing something evil pushes you good and
// vice versa:
//   want: 'evil'    (Qor)       kill POSITIVE-karma creatures, ranked first; karma-0
//                               ones are allowed (they cost nothing) but come after,
//                               because they never move a Qor toward his goal
//   want: 'good'    (Shal'ille) kill NEGATIVE-karma creatures first, then karma-0
//   want: 'neutral'             kill karma-0 creatures — no karma moves at all, so
//                               this is the prey that suits ANY character, and it is
//                               the only thing that works for a Qor student between
//                               level 30 and 50, where every positive-karma creature
//                               in the world is far too strong.
export function preyFor(spawns, level, { want = null, over = 20, limit = 6 } = {}) {
  if (!spawns || !level) return [];
  // Same rule as karmaSafe (karma 0 is free for everyone); unknown karma is still out,
  // because a recommendation is a choice, not a fight already on.
  const karmaOk = (k) => !want || (k != null && karmaSafe(k, want));
  // `want` asks for PROGRESS as well as safety: prey that actually moves karma toward
  // the school outranks karma-0 prey that merely leaves it alone.
  const movesKarma = (k) => (want === 'evil' && k > 0) || (want === 'good' && k < 0);
  // `ceiling` null means "accept any room" — used only by the relaxed second pass.
  const gather = (ceiling) => {
    const out = [];
    for (const c of Object.values(spawns.creatures)) {
      if (c.level == null || c.level <= level || c.level > level + over) continue;
      if (!karmaOk(c.karma)) continue;
      // Faction soldiers (karma 0 by inheritance) are political: killing one is a war act,
      // not farming (hunt-books capBlockers refuses them too). Never recommend one.
      if (c.political_troop === true) continue;
      let rooms = huntingGrounds(spawns, c.name, { maxDanger: ceiling, limit: 20 })
        .filter(r => !r.rejected && r.creature === c.name);
      if (!rooms.length) continue;
      // With a ceiling in force every surviving room is safe, so rank by how much
      // prey it produces. WITHOUT one, every room is over the line and ranking by
      // prey chance is actively dangerous: it picked, for a level-35 character, the
      // room with the best ant density AND a level-100 groundworm on 40% of the
      // table. When nothing is safe, the question stops being "where is the most
      // prey" and becomes "where is the least likely to kill me".
      if (ceiling == null) {
        const risk = (r) => {
          const here = spawns.rooms[r.room] || [];
          const bad = here.filter(x => (x.level ?? 0) > level + over);
          const share = bad.reduce((a, x) => a + (x.chance ?? 0), 0);
          const worst = bad.reduce((a, x) => Math.max(a, x.level ?? 0), 0);
          return share * 1000 + worst;          // share dominates; level breaks ties
        };
        rooms = rooms.sort((a, b) => risk(a) - risk(b) || (b.chance ?? 0) - (a.chance ?? 0));
      }
      const best = rooms[0];
      const overLevel = (spawns.rooms[best.room] || [])
        .filter(x => (x.level ?? 0) > level + over);
      out.push({
        creature: c.name, level: c.level, karma: c.karma,
        pushes: c.karma == null ? 'unknown' : c.karma > 0 ? 'you toward evil'
              : c.karma < 0 ? 'you toward good' : 'nothing — karma-neutral',
        best_room: best.room, best_room_name: best.room_name,
        chance: best.chance, cap: best.cap,
        rooms: rooms.map(r => r.room),
        ...(overLevel.length ? { risk: overLevel.map(x =>
              `${x.creature} is level ${x.level}${x.chance ? ` and takes ${x.chance}% of this room's table` : ''}`) }
          : {}),
      });
    }
    // Karma-moving prey first when a school is protected, then highest qualifying level:
    // the fastest advancement still inside the band.
    return out.sort((a, b) => movesKarma(b.karma) - movesKarma(a.karma) || b.level - a.level)
      .slice(0, limit);
  };

  const safe = gather(level + over);
  if (safe.length) return safe;

  // NOTHING CLEAN EXISTS, WHICH IS A FACT ABOUT THE WORLD AND NOT A FAILURE.
  // Between roughly level 35 and 45 every room that generates the right prey also
  // generates level-50 spiders — the ants live with them, and there is no third
  // room. Returning an empty list here would read as "no prey exists" and park a
  // character at 35 forever. Return the best compromise instead, labelled, so the
  // caller can decide whether the keeper's flee threshold covers it.
  return gather(null).map(p => ({ ...p, compromise: true,
    note: 'no room generates this without something well above your level; the ' +
          'keeper must be set to withdraw early' }));
}

// THE ROOM'S TOTAL MONSTER CAP, and it is a TOTAL — not a per-creature one.
//
// monsroom.kod:242 IsMonsterCountBelowMax gates the WHOLE generator on
// `piMonster_count < piMonster_count_max`, and only then rolls the weighted table to
// decide which creature. So the room does not keep a quota per species: whatever is
// standing in it occupies the same pool.
//
// The consequence is the one nobody plans for. A fleet that hunts centipedes and ignores
// baby spiders does not get a room of centipedes — it gets a room of baby spiders, and
// then a room of nothing, because the spiders it declined to kill fill the cap and the
// generator stops rolling at all. Found live: East Merchant Way, cap 10, eight baby
// spiders and two centipedes, with five characters in it hunting centipedes.
// HOW HARD IT HITS, from the game's own formula rather than from its level.
//
//   GetAttackAbility = 3 * viLevel + 60 * viDifficulty     (monster.kod)
//
// Damage per blow is Fuzzy(viLevel / Random(10,15)) and depends on level alone, so level
// still says how much a landed blow costs. Difficulty says how OFTEN one lands, and it
// dominates: sixty per point against three. Null when the kod does not declare a
// difficulty — say so rather than assuming the safe value, because assuming safety is how
// a fleet walks into a centipede.
// The fungus beast: level 50, difficulty 1, rating 210 — the creature this fleet farms
// without dying to it. Used as "gentle enough to share a room with".
export const FORGIVING_RATING = 210;

export function attackRating(m) {
  if (!m || m.level == null || m.difficulty == null) return null;
  return 3 * Number(m.level) + 60 * Number(m.difficulty);
}

export function roomCap(spawns, roomNum) {
  const list = spawns?.rooms?.[roomNum];
  if (!list?.length) return null;
  for (const e of list) if (e.cap != null) return e.cap;
  return null;
}

/**
 * IS THIS CHARACTER HUNTING SOMETHING THIS ROOM DOES NOT MAKE?
 *
 * MEASURED ON PROD, 2026-09-18, across sixty one-minute samples spanning three configuration
 * changes: **between four and seven characters of twenty-three were in this state at every
 * single sample**, and not one of the three changes moved that number. It is the largest single
 * waste in the fleet and it was invisible, because the board renders it as `hunting: skeleton`
 * — the healthy string — exactly like a character standing in a room with nine skeletons in it.
 *
 * Six at once, read live: Zoot hunting skeletons in the Bookmakers guild hall (714 generates
 * nothing at all), Scooter hunting zombies in room 2 (a town room), Piggy and Sweetums in 104
 * (one NPC), Statler in the Cragged Mountains (black spiders and trolls), Rizzo in the Sewers
 * (giant rats). Every one of them assigned to 27, 38 or 39.
 *
 * WHY THEY STAY THERE, which is the part that makes this a keeper concern and not a bot one.
 * `shouldRelocateToAssignedRoom` opens with `if (movementLeased) return false`, and DUM holds
 * movement on the whole fleet — so the keeper is forbidden from walking anybody home and the
 * only recall is the bot's, which is a per-pass decision competing with everything else it does.
 * That is the right division of labour and it is not what this fixes. What this fixes is that
 * the state has no name: `yieldCheck` audits the QUARRY against the character's own level and
 * never asks whether the room contains it, so a character hunting skeletons where no skeleton
 * can spawn passes the audit that exists to catch a keeper earning nothing.
 *
 * SILENT ON A ROOM NOBODY BAKED, UNLESS SOMEBODY IS STANDING IN IT. `spawns.rooms` holds 183
 * rooms and NONE of them has an empty generator list, because the index is built from the map and
 * only records rooms that make something. So a room absent from it either makes nothing, or is not
 * a room. Answering `dry` for both would be a guess; answering `null` for both hides the two worst
 * cases measured — Zoot in the guild hall (714) and Scooter in a town room (2), neither of which
 * is indexed, both of which generate precisely nothing.
 *
 * The caller resolves it for free: a keeper STANDING IN the room has already proved the room
 * exists, so an absent entry there is not missing data, it is the answer. `standingHere: true`
 * says so, and the verdict records which of the two questions was asked. Guessing without it
 * would flag every character shopping in a town — and a check that cries wolf is switched off
 * inside a week.
 */
export function huntRoomYield(spawns, roomNum, want, { standingHere = false } = {}) {
  const names = huntNames(want);
  if (!names.length) return null;                       // no order, nothing to be dry about
  const list = spawns?.rooms?.[roomNum];
  if (!Array.isArray(list)) return standingHere
    ? { dry: true, room: roomNum, hunting: names, generates: [], matched: [], indexed: false,
        why: `room ${roomNum} makes nothing — it is not one of the ${Object.keys(spawns?.rooms ?? {}).length} ` +
             `rooms with a generator, and this character is standing in it, so that is the answer ` +
             `rather than missing data. Hunting ${huntLabel(want)} here cannot succeed` }
    : { dry: null, room: roomNum, hunting: names, generates: null, matched: null, indexed: false,
        why: `nothing is baked for room ${roomNum}, and nobody is standing in it, so this cannot ` +
             'tell a room that makes nothing from a room number that is not a room' };
  const generates = list.map(e => e.creature ?? e.name).filter(Boolean);
  const matched = list.filter(e => names.some(n => creatureMatchesHunt(e, n)))
                      .map(e => e.creature ?? e.name);
  return {
    dry: matched.length === 0,
    room: roomNum, hunting: names, generates, matched, indexed: true,
    why: matched.length
      ? null
      : `room ${roomNum} generates ${generates.length ? generates.join(', ') : 'nothing'} and ` +
        `this character is hunting ${huntLabel(want)}; no pass here can find one`,
  };
}

/**
 * WHERE THIS REAGENT CAN BE FARMED — creature, rooms, drop rate, worst first by reachability.
 *
 * The other half of "do not buy it". An item the fleet refuses to pay for has to come from
 * somewhere, and the honest options are a chest that somebody filled or a creature that drops it.
 * This answers the second, so `farm <reagent>` can be a task with a destination rather than an
 * aspiration: 202 orc teeth are in the guild chest because orcs drop them at 40% and the fleet
 * already stands in a room full of orcs.
 *
 * IT JOINS THE DROP TABLE TO THE ROOM INDEX RATHER THAN NAMING ROOMS. A hardcoded room list is a
 * second opinion about the map that goes stale silently; `whoDrops` cites the kod treasure type
 * and `spawns.rooms` says where that creature actually generates, so a creature nothing spawns
 * comes back with an empty room list and says so instead of sending somebody nowhere.
 */
export function farmSourcesFor(spawns, item, { maxLevel = null } = {}) {
  const rows = whoDrops(spawns, item);
  const drops = Array.isArray(rows) ? rows : (rows?.creatures ?? rows?.rows ?? []);
  if (!drops.length) return { item, farmable: false, sources: [],
                              why: `nothing in the drop index drops ${item}` };
  const roomsOf = (creature) => {
    const out = [];
    for (const [room, list] of Object.entries(spawns?.rooms ?? {}))
      if ((list ?? []).some(g => creatureMatchesHunt(g, creature))) out.push(Number(room));
    return out.sort((a, b) => a - b);
  };
  const sources = drops.map(d => ({
    creature: d.creature, level: d.level ?? null, per_roll_percent: d.per_roll_percent ?? null,
    cite: d.cite ?? null, rooms: roomsOf(d.creature),
  })).sort((a, b) => (b.per_roll_percent ?? 0) - (a.per_roll_percent ?? 0));
  const reachable = sources.filter(x => x.rooms.length);
  // THE BEST SOURCE IS NOT THE BIGGEST NUMBER, and sorting by drop rate alone says it is.
  //
  // Sapphires, measured 2026-09-18: the rate order puts a level-105 lupogg at 12% on top and
  // buries the SPIDER at level 50 and 10% six rows down — in rooms 4, 6, 26, 27, 28, where this
  // fleet's cave cohort is already standing. A shortage report that answers "farm it off a lupogg"
  // is worse than one that answers nothing, because somebody might try.
  //
  // So `sources` stays in rate order, which is a fact about the game, and `best` is the pick a
  // caller can act on: the highest rate among creatures it can actually fight. No ceiling means
  // no opinion, and a ceiling that excludes everything says so rather than falling back to the
  // biggest number — silently relaxing the constraint is how the lupogg gets recommended anyway.
  const withinReach = maxLevel == null ? reachable
    : reachable.filter(x => Number.isFinite(x.level) && x.level <= maxLevel);
  return {
    item, farmable: reachable.length > 0, sources,
    best: withinReach[0] ?? null,
    max_level: maxLevel,
    best_why: withinReach.length ? null
      : (maxLevel == null ? null
         : `every creature that drops ${item} is above level ${maxLevel}` +
           (reachable.length ? ` (the softest is ${reachable[reachable.length - 1].creature} at ` +
                               `level ${reachable[reachable.length - 1].level})` : '')),
    why: reachable.length ? null
      : `${item} is dropped by ${sources.map(x => x.creature).join(', ')}, and none of them ` +
        'generates in any room the spawn index knows',
  };
}

// WHAT A KILL DOES TO THE KILLER'S KARMA — the server's arithmetic, not a sign test.
//
// Mirrors kod/object/active/holder/nomoveon/battler/player.kod, which is the only
// authority on this:
//
//   CalculateKarmaChangeFromKill (player.kod:6524-6595)
//     victim karma $                      -> 0
//     newbie region / arena               -> 0          (not knowable here; ignored)
//     chaos night (Frenzy) AND NOT bIsMob -> 0          (as run: every monster kill; ignored)
//     bIsMob AND victim = NEUTRAL (0)     -> 0
//     swing = KillKarmaSwingMonster (6) if bIsMob, else KillKarmaSwingPlayer (10)
//     bIsMob, opposite signs, |killer| > |victim| -> swing = KillKarmaSwingNeutral (3)
//     change = CalculateKarmaChangeFromAct(doer = killer, act = -victim, swing)
//     bIsMob -> clamp to +/-150
//
//   CalculateKarmaChangeFromAct (player.kod:6491-6522)
//     act = 0                                             -> 0   ("Neutral mobs ... do not change karma")
//     doer > 0, act > 0, doer > act  (or the mirror < 0)  -> 0   (a good act less good than you costs nothing)
//     iBase = doer - act
//     iChange = -((iBase^3)/2500 + 5*iBase)               (kod integer division truncates toward zero)
//     return iChange / (11 - bound(swing, 1, 10))
//
// Inputs are karma in NATURAL units (GetKarma = piKarma/100, truncated); the result is
// in HUNDREDTHS, which is what AddKarma adds.
//
// AS RUN, NOT AS INTENDED. The monster-kill call (player.kod:4920-4925) closes its
// parentheses one place early, so `#bIsMob=TRUE` becomes an argument of AddKarma, which
// ignores it: every monster kill is scored on the PLAYER path — swing 10, divisor 1, no
// neutral swing, no clamp. The live server is consistent with the bug, not the intent:
// Loial's 2026-12-25 kill order in 544 is consistent with his observed karma (7 6 4 2 0 -1
// -1) at swing 10 and not at swing 6 (starting fraction assumed 7.00), and Janice's
// 2026-10-11 frogman run (substrate/karma-run.log) fits swing 10 too. So KILL_KARMA_AS_RUN
// is the default; KILL_KARMA_AS_INTENDED is the fixed-server reading. Over integer karma the
// two agree on the sign AND on zero versus nonzero (checked over killer, victim in
// [-100, 100]): the neutral swing's divisor of 8 is reached only where killer and act share
// a sign with |killer| > |act|, which CalculateKarmaChangeFromAct already scores 0, and the
// smallest nonzero change (5) survives a divisor of 5. So karmaSafe gives the same answer
// under either; only the size differs. A zero-karma victim is free under both (act = 0).
// As run, a Frenzy (chaos night) also zeroes every monster kill, because `NOT bIsMob` is
// true on the player path (player.kod:6530); that is not knowable here and is ignored,
// which only ever refuses more, never less (as do the newbie-region and arena exemptions).
export const KILL_KARMA_AS_RUN = Object.freeze({ mob: false, swing: 10 });
export const KILL_KARMA_AS_INTENDED = Object.freeze({ mob: true, swing: 6, neutralSwing: 3 });

export function karmaChangeFromAct(doer, act, swing = 1) {
  if (doer == null || act == null) return 0;
  if (act === 0) return 0;
  if ((doer > 0 && act > 0 && doer > act) || (doer < 0 && act < 0 && doer < act)) return 0;
  const base = doer - act;
  const change = -(Math.trunc((base * base * base) / 2500) + 5 * base);
  const sw = Math.min(10, Math.max(1, swing));
  return Math.trunc(change / (11 - sw));
}

export function killKarmaChange(killerKarma, victimKarma, settings = KILL_KARMA_AS_RUN) {
  if (victimKarma == null) return 0;
  if (killerKarma == null || killerKarma === '') return null;
  const killer = Math.trunc(Number(killerKarma));
  const victim = Number(victimKarma);
  if (!Number.isFinite(killer) || !Number.isFinite(victim)) return null;
  const mob = settings?.mob === true;
  if (mob && victim === 0) return 0;
  let swing = settings?.swing ?? (mob ? 6 : 10);
  if (mob && ((killer > 0) !== (victim > 0)) && Math.abs(killer) > Math.abs(victim))
    swing = settings?.neutralSwing ?? 3;
  let change = karmaChangeFromAct(killer, -victim, swing);
  if (mob) change = Math.max(-150, Math.min(150, change));
  return change + 0;                                  // never -0
}

// WOULD KILLING THIS MOVE OUR KARMA THE WRONG WAY?
//
// `want` is the direction being protected: 'good' (Shal'ille) must not let karma FALL,
// 'evil' (Qor) must not let it RISE, 'neutral' must not let it move AWAY from 0.
//
// 1. A TRUE-NEUTRAL CREATURE (karma 0) IS ALWAYS SAFE, for every character and every
//    strictness: the act is worth -0 = 0, and CalculateKarmaChangeFromAct returns 0 for
//    act 0 before it looks at anything else. Narthyl worms, faction soldiers, slimes,
//    yetis, brambles... (NOT fungus beasts: they are +10 in kod AND on the live server —
//    see docs/m59-combat.md "Karma and kills".)
// 2. When the character's own karma is KNOWN (`ownKarma`, natural units), the answer is
//    killKarmaChange's sign: refused only when the change is nonzero in the wrong
//    direction. ANY nonzero cost counts — a fungus beast costs a karma-7 good character
//    0.86 a kill, a karma-0 one 0.50, and it adds up (Loial went 7 -> -1 in three hours),
//    and Shal'ille casting needs karma >= 10 x spell level (spell.kod:482). Equally, a
//    same-sign victim weaker than you is free (a karma-20 Shal'ille may kill a -10 larva,
//    and a karma -20 Qor may kill a +10 fungus beast: costs nothing either way).
// 3. When it is UNKNOWN, the sign rule, which is exact for every victim on the right
//    side and conservative for the rest: good takes karma <= 0, evil takes >= 0.
//
// Unknown CREATURE karma is NOT treated as forbidden. A prohibition invented from missing
// data would quietly stop a character clearing a room, and the failure would look like
// idleness rather than like a rule.
export function karmaSafe(creatureKarma, want, ownKarma = null, settings = KILL_KARMA_AS_RUN) {
  if (!want || creatureKarma == null) return true;
  const victim = Number(creatureKarma);
  // Malformed (NaN, '', a word) is unknown, and unknown is never forbidden (below) — '' in
  // particular must not slip through Number('') = 0 as "true neutral".
  if (creatureKarma === '' || !Number.isFinite(victim)) return true;
  if (victim === 0) return true;
  const own = ownKarma == null || ownKarma === '' ? NaN : Number(ownKarma);
  if (Number.isFinite(own)) {
    const change = killKarmaChange(own, victim, settings);
    if (change == null) return false;
    if (want === 'good') return change >= 0;
    if (want === 'evil') return change <= 0;
    if (want === 'neutral') {
      const before = Math.trunc(own) * 100;
      return Math.abs(before + change) <= Math.abs(before);
    }
    return true;
  }
  if (want === 'evil') return victim > 0;
  if (want === 'good') return victim < 0;
  if (want === 'neutral') return false;           // nonzero victim, own karma unknown
  return true;
}

// What is in a room, worst first. The other half of the same question.
export function roomThreats(spawns, roomNum) {
  const list = spawns?.rooms?.[roomNum];
  if (!list) return null;
  return [...list].sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
}

// ===================================================== WHAT THE FARMING IS *FOR*
//
// `preyFor` above answers exactly one question: what is worth killing to gain a HIT
// POINT. That was the only goal the fleet had, and it is not the only goal a character
// has. Farming divides into three purposes, and they rank prey differently:
//
//   money    sell what drops. Nearly everything drops something, so almost nothing is
//            disqualified; the ranking is safety first, then whatever advancement
//            happens to come free alongside the money.
//   items    a named thing — orc teeth, inky cap mushrooms. Searches the drop index by
//            item name; a caller may still name creatures directly. See THE DROP INDEX.
//   advance  raise something specific: max health, a skill, or a spell. Those three
//            advance under three DIFFERENT rules, and confusing them is how a
//            character grinds for an hour and gains nothing.
//
// -------------------------------------------------------------- THE THREE RULES
//
// Derived from the kod, not from playing memory. `node tools/m59-progression.mjs check`
// re-reads the constants, so this cannot quietly drift away from the game.
//
// HIT POINTS — player.kod:7736 AdvancementCheck
//   Rolls only when `monster_level > piBase_Max_health`. Prey at or below your own
//   level pays literally nothing. Stops entirely at `piBase_Max_health >= 101+stamina`.
//   The roll improves with the gap: `bound((monster_level - max_health)/5, 0, 10)`.
//   NOT subject to the advancement-point cap — there is no CheckAdvancementPoints call
//   anywhere in that path. Hit points are an uncapped track.
//
// SKILLS — skill.kod:294 ImproveAbility, factor at :414
//   factor = bound(2*difficulty - iAbility + 10, 50, 100),  difficulty = monster level
//   BUT for a SKILL, `iAbility` is read with `Send(who,@GetSpellAbility,#spell_num=
//   viSkill_num)` — a SPELL-table lookup keyed by a SKILL number. It yields 0. So:
//
//     *** A SKILL'S IMPROVE CHANCE DOES NOT DEPEND ON YOUR CURRENT SKILL PERCENT. ***
//
//   factor collapses to bound(2*level + 10, 50, 100): flat below level 20, rising to
//   level 45, saturated above it. Rats are exactly as good for slash at 31% as at 11% —
//   they are simply worse than a level-45 monster, at every ability. This is a bug in
//   the game, it is load-bearing here, and it is the one place where the obvious
//   intuition ("I have outgrown rats for slash") is wrong.
//
// SPELLS — same formula, real ability
//   Here `iAbility` IS the spell's ability, so the chance DOES fall as ability rises,
//   and collapses at the softcap once ability >= 2 x the requisite stat. One trap:
//   `difficulty` defaults to 60 and a MONSTER TARGET REPLACES IT with the monster's
//   level. Casting at a level-30 rat is therefore WORSE than casting at no monster at
//   all. Break-even is a level-60 monster.
//
// ------------------------------------------------------------ THE SHARED CEILING
//
// player.kod:7630 AddAdvancementPoints — "A player can only gain so many advancement
// points per hour, in spells / And skills combined." Ten per 15-22 minute window, with
// 2 refunded per room change (player.kod:1465, commented "give them a break on the
// botting imp cap").
//
// So the pools are NOT symmetric, and this is what decides how goals combine:
//
//   hit points          uncapped   — stacks with anything, for free
//   skills + spells     ONE shared capped pool
//
// Killing something above your max health with your weapon advances both tracks at
// once and the two do not compete. Chasing a skill AND a spell together does compete:
// the cap binds long before the odds do, so a second capped goal diversifies what you
// gain without raising throughput. combine() below encodes exactly that asymmetry.
//
// ------------------------------------------------------------------- THE DROP INDEX
//
// This block used to say a drop table could not be built, on the grounds that monsters
// carry items in inventory and spill them into a DeadBody (monster.kod:3056), so drops
// would have to be traced per-monster across ~172 kod files. That was wrong, and the
// mistake is worth keeping written down: I searched the MONSTERS for a loot list and
// concluded from finding none that there was none to find.
//
// The tables are not on the monsters. They are TreasureType classes — one per TID, with
// weighted rows — and `compendium/data/treasure.json` has held all of them the whole
// time: 42 treasure ids, 38 tables, 435 rows, 132 distinct items, 171 monsters mapped,
// zero unresolved, every row carrying its kod cite. buildSpawnIndex now joins it in, so
// every creature in the index carries `loot`.
//
// What the index does NOT cover, and neither does anything downstream:
//   * things that GROW IN ROOMS rather than dropping. Inky caps are generated by
//     kcforest/ka0.kod and marcry3a.kod. They are also a drop, which is exactly why
//     "is it a drop" is not answerable by intuition.
//   * merchant stock, and anything else acquired by trade rather than by killing.
// A creature with no `loot` key is UNKNOWN, never "drops nothing".

export const PURPOSES = ['money', 'items', 'advance'];

// WHO DROPS THIS.
//
// The caller types what the thing is called out loud and the kod holds a class name, and
// the two disagree in the ordinary ways: "orc teeth" against `OrcTooth`, "inky cap
// mushrooms" against `InkyCap`. A plain substring match answers "nothing drops that" to a
// perfectly good question, which is the worst available answer because it reads as a fact
// about the world rather than about the spelling.
//
// So: strip punctuation, singularise each word, and match if the joined form appears in
// the class name OR every word does. `suggest` exists for the remaining misses — an
// unmatched query should come back with the near names, not with silence.
const IRREGULAR = { teeth: 'tooth', feet: 'foot', mice: 'mouse', geese: 'goose',
                    children: 'child', men: 'man', women: 'woman', leaves: 'leaf',
                    knives: 'knife', wolves: 'wolf', lice: 'louse' };
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const singular = (w) => IRREGULAR[w]
  ?? (w.endsWith('ies') && w.length > 4 ? `${w.slice(0, -3)}y`
    : w.endsWith('ses') || w.endsWith('xes') || w.endsWith('hes') ? w.slice(0, -2)
    : w.endsWith('s') && !w.endsWith('ss') && w.length > 3 ? w.slice(0, -1) : w);
const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(singular);

export function whoDrops(spawns, item) {
  if (!spawns || !item) return [];
  const toks = words(item);
  if (!toks.length) return [];
  const joined = toks.join('');
  const matches = (cls) => {
    const n = norm(cls);
    // Three ways round, because callers both abbreviate and elaborate. "orc teeth" is
    // SHORTER than nothing and matches by tokens; "inky cap mushrooms" is LONGER than
    // `InkyCap` and matches only because the query contains the class name. The length
    // guard on that third case stops a three-letter class matching half the world.
    return n.includes(joined) || (n.length >= 4 && joined.includes(n))
        || toks.every(t => n.includes(t));
  };
  const out = [];
  for (const c of Object.values(spawns.creatures ?? {})) {
    const hit = (c.loot?.items ?? []).find(i => matches(i.item));
    if (hit) out.push({ creature: c.name, level: c.level, karma: c.karma,
                        item: hit.item, per_roll_percent: hit.per_roll_percent, cite: hit.cite });
  }
  return out.sort((a, b) => (b.per_roll_percent ?? 0) - (a.per_roll_percent ?? 0));
}

// Every item the drop index knows, for the "did you mean" on a miss.
export function knownDrops(spawns) {
  const s = new Set();
  for (const c of Object.values(spawns?.creatures ?? {}))
    for (const i of c.loot?.items ?? []) s.add(i.item);
  return [...s].sort();
}

// Near names for a query that matched nothing: anything sharing one of its words.
export function suggestDrops(spawns, item, limit = 8) {
  const toks = words(item);
  return knownDrops(spawns)
    .filter(n => toks.some(t => t.length > 2 && norm(n).includes(t)))
    .slice(0, limit);
}

// What one kill is worth in shillings, at the midpoint of the money range. Used only to
// ORDER candidates for `money` — the absolute number is a table midpoint, not a forecast,
// because the roll count varies with level and difficulty and the server's ItemFactor.
export const moneyPerKill = (c) => {
  const m = c?.loot?.money;
  if (!m) return null;
  return ((m.min + m.max) / 2) * ((m.per_roll_percent ?? 0) / 100);
};

// The advancement ceiling, and the reason a hit-point goal can be *finished*.
export const healthCeiling = (stamina) => 101 + (stamina ?? 0);

// One goal's opinion of one creature, normalised to 0..1 so goals can be added up.
// `pays: false` means this creature does nothing for this goal — for `advance` that
// disqualifies it, for `money` it merely scores no bonus.
export function goalYield(goal, creature, { maxHealth, stamina = 0 } = {}) {
  const level = creature.level;
  if (level == null) return { goal: goal.kind, pays: false, why: 'creature level unknown' };

  if (goal.kind === 'hp') {
    if (maxHealth >= healthCeiling(stamina))
      return { goal: 'hp', pays: false, done: true,
               why: `max health ${maxHealth} is at the ceiling of ${healthCeiling(stamina)} ` +
                    `(101 + stamina ${stamina}) — no kill raises it again` };
    if (level <= maxHealth)
      return { goal: 'hp', pays: false,
               why: `level ${level} is not above max health ${maxHealth}; AdvancementCheck never rolls` };
    // The roll bonus is the only part prey choice controls. It saturates 50 levels up,
    // which no safety band will ever reach, so inside the band higher is always better.
    const edge = Math.min(Math.max((level - maxHealth) / 5, 0), 10) / 10;
    return { goal: 'hp', pays: true, capped: false, value: 0.5 + 0.5 * edge,
             why: `level ${level} is ${level - maxHealth} above max health ${maxHealth}` };
  }

  if (goal.kind === 'skill') {
    // iAbility is 0 for skills — the GetSpellAbility lookup bug. Current percent is
    // deliberately NOT read here; including it would encode a rule the game does not have.
    const factor = Math.min(Math.max(2 * level + 10, 50), 100);
    const saturated = level >= 45;
    return { goal: `skill:${goal.name ?? '?'}`, pays: true, capped: true, value: factor / 100,
             why: `improve factor ${factor}/100 at monster level ${level}` +
                  (saturated ? ' (saturated — nothing above level 45 improves this further)'
                             : `; a level-45 target would give 100`),
             note: goal.ability != null
               ? `current ability ${goal.ability}% is irrelevant to a SKILL's improve chance ` +
                 `(skill.kod:414 reads the spell table by skill number and gets 0)`
               : undefined };
  }

  if (goal.kind === 'spell') {
    const ability = goal.ability ?? 0;
    const requisite = goal.requisite ?? null;
    if (requisite != null && ability >= 2 * requisite)
      return { goal: `spell:${goal.name ?? '?'}`, pays: false, softcapped: true,
               why: `ability ${ability} is at or past the softcap of 2 x requisite stat ` +
                    `${requisite} = ${2 * requisite}; the improve chance has collapsed` };
    const factor = Math.min(Math.max(2 * level - ability + 10, 50), 100);
    // The honest comparison is not "does this help" but "does this beat not targeting a
    // monster at all", because difficulty falls back to 60 without a monster target.
    const baseline = Math.min(Math.max(2 * 60 - ability + 10, 50), 100);
    return { goal: `spell:${goal.name ?? '?'}`, pays: factor >= baseline, capped: true,
             value: factor / 100,
             why: factor >= baseline
               ? `improve factor ${factor}/100 at monster level ${level}, at or above the ` +
                 `no-monster baseline of ${baseline}`
               : `improve factor ${factor}/100 at monster level ${level} is BELOW the ${baseline} ` +
                 `you would get casting at no monster — this prey actively costs you` };
  }

  return { goal: String(goal.kind), pays: false, why: `unknown goal kind ${goal.kind}` };
}

// How several goals add up for one creature. See THE SHARED CEILING: hit points are a
// separate uncapped track and stack freely; skills and spells share one capped pool, so
// the best capped goal sets the throughput and further capped goals add only a little.
const SECOND_CAPPED_GOAL_BONUS = 0.15;
function combine(yields) {
  const paying = yields.filter(y => y.pays);
  const uncapped = paying.filter(y => !y.capped).reduce((a, y) => a + (y.value ?? 0), 0);
  const capped = paying.filter(y => y.capped).map(y => y.value ?? 0).sort((a, b) => b - a);
  const cappedScore = capped.length
    ? capped[0] + SECOND_CAPPED_GOAL_BONUS * capped.slice(1).reduce((a, v) => a + v, 0)
    : 0;
  return { score: uncapped + cappedScore, satisfied: paying.length };
}

// WHAT SHOULD THIS CHARACTER BE KILLING, GIVEN WHAT IT IS TRYING TO GET.
//
// This RANKS and EXPLAINS. It does not choose, and nothing in the keeper calls it — prey
// selection stays with whoever is driving over MCP, because the trade-off between money,
// items and advancement is a decision about what the character is for, and the keeper
// has no business inventing one. See the keeper's `hunt`, which is still never guessed.
//
// `character`: { maxHealth, stamina }.  `goals`: [{kind:'hp'} | {kind:'skill',name,ability}
// | {kind:'spell',name,ability,requisite}].  `want`: karma school, as preyFor.
export function scorePrey(spawns, character, {
  purpose = 'advance', goals = [], over = 20, limit = 8, want = null, creatures = null,
  item = null,
} = {}) {
  if (!spawns) return { purpose, candidates: [], note: 'no spawn index loaded' };
  if (!PURPOSES.includes(purpose))
    return { purpose, candidates: [], note: `unknown purpose — one of ${PURPOSES.join(', ')}` };

  const maxHealth = character?.maxHealth ?? 0;
  const stamina = character?.stamina ?? 0;
  if (!maxHealth)
    return { purpose, candidates: [], note: 'character max health unknown; every rule keys on it' };

  // A finished goal is worth saying out loud rather than silently scoring zero for ever.
  const finished = goals
    .map(g => goalYield(g, { level: maxHealth + 1 }, { maxHealth, stamina }))
    .filter(y => y.done || y.softcapped)
    .map(y => ({ goal: y.goal, why: y.why }));

  // `items` searches the drop index imported from the compendium. A caller may still name
  // creatures instead, for a thing the index does not know about.
  let dropChance = null;
  if (purpose === 'items') {
    if (!item && !creatures?.length)
      return { purpose, candidates: [], finished,
               note: 'say what you are farming: pass `item` (e.g. "orc teeth") to search the ' +
                     'drop index, or `creatures` to name the quarry yourself.' };
    if (item) {
      const drops = whoDrops(spawns, item);
      if (!drops.length) {
        const near = suggestDrops(spawns, item);
        return { purpose, item, candidates: [], finished,
                 ...(near.length ? { did_you_mean: near } : {}),
                 note: `no monster treasure table lists anything matching "${item}". The index ` +
                       'covers monster drops only: things that grow in rooms and things sold by ' +
                       'merchants are not drops and will never appear here, however common they ' +
                       'are in the world.' };
      }
      dropChance = new Map(drops.map(d => [d.creature.toLowerCase(), d]));
    }
  }

  const pool = dropChance
    ? Object.values(spawns.creatures).filter(c => dropChance.has(c.name.toLowerCase()))
    : creatures?.length
      ? Object.values(spawns.creatures).filter(c =>
          creatures.some(n => c.name.toLowerCase().includes(String(n).toLowerCase())))
      : Object.values(spawns.creatures);

  const karmaOk = (k) => !want || (k != null && karmaSafe(k, want));   // karma 0 is free
  // ...but it does not advance a school: with `want` set, karma-moving prey outranks it.
  const movesKarma = (k) => (want === 'evil' && k > 0) || (want === 'good' && k < 0);

  const ceiling = maxHealth + over;
  // `over` (default 20) is the only hard limit: prey more than 20 levels above is a death
  // trap and is rejected. There is no `under` floor -- creature levels come in bands
  // (25, 30, 35, 40...) and a L20 character's nearest prey is L25 (5 above). Hard-
  // rejecting anything more than 10 above would leave characters with no target when
  // the band gap is wider than the threshold. Instead, closer prey scores higher in
  // the ranking: a L20 character prefers L25 over L30, but L30 is still a valid target
  // when L25 is not in a reachable room. Wide-range creatures like the fungus beast
  // (fought from L30 to L60) are found at the top of the band, not blocked by a floor.
  const rows = [];
  for (const c of pool) {
    if (c.level == null || !karmaOk(c.karma)) continue;
    if (c.political_troop === true) continue;           // a war act, never a farm (see preyFor)
    if (c.level > ceiling) continue;

    const yields = goals.map(g => goalYield(g, c, { maxHealth, stamina }));
    const { score, satisfied } = combine(yields);
    if (purpose === 'advance' && satisfied === 0) continue;

    const rooms = huntingGrounds(spawns, c.name, { maxDanger: ceiling, limit: 20 })
      .filter(r => !r.rejected && r.creature === c.name);
    if (!rooms.length) continue;
    const best = rooms[0];

    const money = moneyPerKill(c);
    const drop = dropChance?.get(c.name.toLowerCase());
    rows.push({
      creature: c.name, level: c.level, karma: c.karma,
      score: +score.toFixed(3), goals_satisfied: satisfied, goals_total: goals.length,
      best_room: best.room, best_room_name: best.room_name,
      chance: best.chance, share_of_room: best.share_of_room, rooms: rooms.map(r => r.room),
      ...(drop ? { drops: drop.item, drop_per_roll_percent: drop.per_roll_percent,
                   drop_cite: drop.cite } : {}),
      ...(money != null ? { money_per_kill: +money.toFixed(1) } : {}),
      ...(c.loot ? {} : { loot: 'unknown — this creature is not in the drop index' }),
      pays: yields.filter(y => y.pays).map(y => `${y.goal}: ${y.why}`),
      pays_nothing_for: yields.filter(y => !y.pays).map(y => `${y.goal}: ${y.why}`),
      notes: yields.map(y => y.note).filter(Boolean),
    });
  }

  // MULTI-GOAL PREY FIRST, whatever the purpose. That is the "satisfies more criteria"
  // preference, and it leads deliberately: two half-good tracks beat one excellent one
  // when they draw on different pools. What breaks the tie is what the farming is FOR —
  // shillings for money, drop share for items, advancement score for advance. With no
  // goals set, `money` is therefore ranked purely on money, which is what you want.
  const tiebreak = purpose === 'money'
    ? (a, b) => (b.money_per_kill ?? -1) - (a.money_per_kill ?? -1)
    : purpose === 'items'
      ? (a, b) => (b.drop_per_roll_percent ?? -1) - (a.drop_per_roll_percent ?? -1)
      : () => 0;
  // Closer to the character's level is safer and more efficient. When goals and score
  // tie, prefer the creature with the smallest level gap.
  rows.sort((a, b) => b.goals_satisfied - a.goals_satisfied
                   || movesKarma(b.karma) - movesKarma(a.karma)
                   || tiebreak(a, b)
                   || b.score - a.score
                   || Math.abs(a.level - maxHealth) - Math.abs(b.level - maxHealth)
                   || (b.share_of_room ?? 0) - (a.share_of_room ?? 0));

  const out = { purpose, band: { min_level: maxHealth + 1, max_level: ceiling,
                why: `max health ${maxHealth}, up to ${over} above` },
                candidates: rows.slice(0, limit) };
  if (!rows.length) out.limited_by = 'no prey in the band';
  if (item) out.item = item;
  if (finished.length) out.finished = finished;
  const unknown = rows.filter(r => r.loot).length;
  if (purpose === 'money')
    out.note = 'money_per_kill is the treasure table\'s midpoint times its chance, for ORDERING ' +
               'only — the real yield also depends on how many times the table is rolled ' +
               '(1 + level/55 + random(0, difficulty/3)) and on the server\'s ItemFactor. ' +
               'Goals still lead the ranking, so prey that pays twice comes first.' +
               (unknown ? ` ${unknown} of these are not in the drop index and are ranked last.` : '');
  // The single most useful thing to say when a skill goal is in play: what is stopping you.
  if (goals.some(g => g.kind === 'skill') && ceiling < 45)
    out.limited_by = `the safety band (${ceiling}), not the rule — a skill improves fastest ` +
                     `against level-45 prey, which is ${45 - ceiling} above what this ` +
                     `character can safely fight.`;
  // And the mirror: when the FLOOR is what emptied the list. A character whose only HP
  // targets sit above `floor` has outgrown what it can safely kill -- say that out loud
  // instead of pointing it at a mummy it will die on.
  if (rows.length === 0 && purpose === 'advance' && goals.some(g => g.kind === 'hp'))
    out.limited_by = `nothing in the spawn table is within ${over} levels above ` +
                     `this character (max health ${maxHealth}). It has outgrown its ` +
                     `reachable prey; either let it level or widen the band.`;
  return out;
}

if (process.argv[1]?.endsWith('m59-spawns.mjs')) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const idx = buildSpawnIndex({
    spawnsFile: root + 'compendium/data/spawns.json',
    mapFile: root + 'substrate/m59-map.json',
    monstersFile: root + 'tools/monsters.json',
    treasureFile: root + 'compendium/data/treasure.json',
    outFile: root + 'substrate/m59-spawns.json',
  });
  console.log(JSON.stringify({ ...idx.stats, unmapped_rooms: idx.stats.unmapped_rooms.length }));
  for (const w of ['giant rat', 'centipede']) {
    console.log(`\n${w} (nothing above level 32):`);
    for (const r of huntingGrounds(idx, w, { maxDanger: 32, limit: 6 }))
      console.log(`  ${String(r.room).padStart(4)} ${String(r.room_name).slice(0, 34).padEnd(35)} ` +
                  `${String(r.chance ?? '?').padStart(3)}% cap ${String(r.cap ?? '?').padStart(2)}  ` +
                  `${r.rejected ? 'REJECTED: ' + r.rejected : 'also: ' + (r.also_here.join(', ') || 'nothing')}`);
  }
}
