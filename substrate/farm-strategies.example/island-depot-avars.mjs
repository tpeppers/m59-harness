// ISLAND DEPOT FARM: avar warriors in 2115 (95% avar, cap 12), the room next to Ko'catan's east road.
// avart.kod: rainbow fern 30%, kriipa claw 15%, web moss 8%, uncut seraphym 8%, yrxl sap 1% -- the fern and claw farm.
// Same loop as island-depot-shamans (loot list, never-sell, m59-depot-farm.mjs hauls to 704).
import shamans from './island-depot-shamans.mjs';
import { DEPOT_LOOT } from './_island-depot-loot.mjs';

export default {
  ...shamans,
  name: 'island-depot-avars',
  describe: "Ko'catan 2115: avar warriors for rainbow fern, kriipa claws, web moss and uncut seraphym; haul to 704.",
  hunt: ['peet-seeeep avar warrior', 'kyip-kyip-kreeet avar warrior', 'peet-seeeep avar shaman', 'kyip-kyip-kreeet avar shaman', 'dragonfly'],
  huntPriority: ['peet-seeeep avar shaman', 'kyip-kyip-kreeet avar shaman', 'peet-seeeep avar warrior', 'kyip-kyip-kreeet avar warrior'],
  lootOnly: { '*': DEPOT_LOOT },
  confine: { rooms: [2115, 2125, 2013, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2008, 2009], station: 2115, roam: false },
};
