// ISLAND DEPOT FARM: dragonflies in 2125 (100%, cap 12), with 2112/2113 (100%) beside it.
// dflyt.kod: dragonfly eye 30%, web moss 20%, rainbow fern 15%, kriipa claw 7%, yrxl sap 1% (and meat pies, 20%).
// The lightest island fight; the eye and moss farm. Same loop as island-depot-shamans. Never 2124 (kriipa 100%).
import shamans from './island-depot-shamans.mjs';
import { DEPOT_LOOT } from './_island-depot-loot.mjs';

export default {
  ...shamans,
  name: 'island-depot-dragonflies',
  describe: "Ko'catan 2125: dragonflies for dragonfly eyes, web moss and rainbow fern; haul to 704.",
  hunt: ['dragonfly'],
  huntPriority: ['dragonfly'],
  lootOnly: { '*': DEPOT_LOOT },
  weapons: { priority: ['axe', 'hammer', 'mace', 'scimitar', 'long sword', 'short sword'], banned: ['bow', 'crossbow'],
             preferMagic: false, style: 'normal' },
  confine: { rooms: [2125, 2115, 2013, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2008, 2009], station: 2125, roam: false },
  vigor: { fightAbove: 100, ceiling: 195 },
};
