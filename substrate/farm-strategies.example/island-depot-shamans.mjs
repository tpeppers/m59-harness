// ISLAND DEPOT FARM: avar shamans for the depot (operator 2026-12-29, Goal B "via farming rather than buying").
//
// The shaman (avarsht.kod) is the island's best reagent drop: shaman blood 40%, yrxl sap 13%, web moss 10%, rainbow fern
// 9%, kriipa claw 6%, uncut and polished seraphym 3% each. 2133 is the shaman-heaviest room on a kriipa-free road
// (2115 > 2125 > 2135 > 2134 > 2133): avar 60 / chieftain 15 / shaman 25, cap 20. Never 2124 (kriipa 100%).
//
// THE LOOP: the loot list takes only the depot reagents, coin and food; substrate/never-sell.json keeps the reagents
// from every sale and make-room drop, so the pack fills with them; tools/m59-depot-farm.mjs then runs the depot-haul
// fleetscript, which puts them in the depot hall (704) and walks back. Assign:
//   autopilot action=start agent=<a> mode=farm farm_strategy=island-depot-shamans
//   node tools/m59-depot-farm.mjs --fleet prod --agents <a,...> --watch     (detached; see docs/m59-economy.md)
// Body: these are level-120 avars hitting at 780; the village strategies run 150+ HP fighters. Not for a Qor who must
// keep evil karma: avars are karma +40, killing them is good-aligned.
import { DEPOT_LOOT } from './_island-depot-loot.mjs';

export default {
  name: 'island-depot-shamans',
  describe: "Ko'catan 2133: avar shamans first for the depot reagents (blood, sap, moss, fern, claws, seraphym); haul to 704.",
  hunt: ['peet-seeeep avar shaman', 'kyip-kyip-kreeet avar shaman',
         'peet-seeeep avar warrior', 'kyip-kyip-kreeet avar warrior',
         'peet-seeeep avar chieftain', 'kyip-kyip-kreeet avar chieftain'],
  huntPriority: ['peet-seeeep avar shaman', 'kyip-kyip-kreeet avar shaman',
                 'peet-seeeep avar warrior', 'kyip-kyip-kreeet avar warrior'],
  lootOnly: { '*': DEPOT_LOOT },
  weapons: { priority: ['long sword', 'axe', 'hammer', 'mace', 'scimitar', 'short sword'], banned: ['bow', 'crossbow'],
             preferMagic: false, style: 'normal' },
  confine: { rooms: [2133, 2134, 2135, 2125, 2115, 2013, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2008, 2009],
             station: 2133, roam: false },
  protect: ['Chalice of the Rain'],
  vigor: { fightAbove: 60, ceiling: 195 },
  // The keeper's own sale at 90% sells what is NOT never-sold (a stray weapon, a ring); the depot trigger hauls at 80%.
  sellAtLoad: 0.9,
  lootUnrevealedWeapons: 'desk',
  overfarm: null,
};
