#!/usr/bin/env node
// OFFLINE. THE BUY ERRAND SAYS THE PLURAL, AND COUNTS -Y STACKS AS -IES (2026-12-23).
//
// A merchant registers a stacked good's spoken trigger from GetName, which answers vrName_plural
// whenever the count is not 1 (numbitem.kod:150-163); the match is case-insensitive substring
// containment of the whole trigger (FuzzyBufferContain, ccode.c:886-895). So
// `buy item=entroot%20berry` said "entroot berry", which never contains "entroot berries", and Tova
// listed nothing. And itemMatch("entroot berry") was /^entroot\s+berry(s|es)?$/, which never matched
// the shelf row or the pack stack "entroot berries" either. Pinned here: pluralOf and itemMatch.
import { pluralOf, itemMatch } from './fleetscripts/buy.mjs';

let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

for (const [item, want] of [
  ['entroot berry', 'entroot berries'], ['entroot berries', 'entroot berries'], ['Entroot Berry', 'Entroot Berries'],
  ['purple mushroom', 'purple mushrooms'], ['herbs', 'herbs'], ['orc tooth', 'orc teeth'], ['orc teeth', 'orc teeth'],
  ['ash', 'ashes'], ['dragonfly eye', 'dragonfly eyes'], ['elderberry', 'elderberries'],
]) check(pluralOf(item) === want, `pluralOf(${item}) = ${want} (got ${pluralOf(item)})`);

for (const [item, name, want] of [
  ['entroot berry', 'entroot berries', true], ['entroot berry', 'entroot berry', true], ['entroot berries', 'entroot berry', true],
  ['elderberry', 'elderberries', true], ['purple mushroom', 'purple mushrooms', true], ['purple mushrooms', 'purple mushroom', true],
  ['herbs', 'herb', true], ['herb', 'herbs', true],
  ['entroot berry', 'entroot ber', false], ['mushroom', 'purple mushroom', false], ['entroot berry', 'entroot berry tea', false],
]) check(itemMatch(item).test(name) === want, `itemMatch(${item}) ${want ? 'matches' : 'rejects'} "${name}"`);

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
