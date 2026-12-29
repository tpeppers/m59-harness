#!/usr/bin/env node
// Offline: the fleet loot-ignore rule (m59-game lootIgnored). Operator, 2026-09-28: stop picking up
// the loot that does not pay its weight — gold round shields, small round shields, leather armor, maces.
//
//   node tools/m59-loot-ignore-test.mjs
import { lootIgnored } from './m59-game.mjs';
import { mergeLootIgnore } from './autopilot/chalice.mjs';

let pass = 0, fail = 0;
const ok = (what, cond) => { if (cond) { pass++; console.log(`  ok   ${what}`); } else { fail++; console.log(`  FAIL ${what}`); } };
const RULES = [{ name: 'gold round shield', unless_unworn: 'shield' }, { name: 'small round shield', unless_unworn: 'shield' },
               { name: 'leather armor', unless_unworn: 'armor' }, { name: 'mace' }];

ok('a gold round shield is left by a character already carrying a shield', lootIgnored('gold round shield', RULES, ['knight\'s shield', 'hammer']));
ok('but taken by one wearing no shield', !lootIgnored('Gold Round Shield', RULES, ['hammer']));
ok('leather armor is left by an armoured character', lootIgnored('leather armor', RULES, ['scale armor']));
ok('and taken by an unarmoured one', !lootIgnored('leather armor', RULES, ['short sword']));
ok('a mace is always left', lootIgnored('mace', RULES, []));
ok('exact names only: "mushroom" rules do not touch purple mushroom', !lootIgnored('purple mushroom', [{ name: 'mushroom' }], []));
const CAPS = [{ name: 'relic of qor', max_held: 1 }, { name: 'meat pie', max_held: 4 }];
ok('max_held: the first relic of Qor is taken', !lootIgnored('relic of Qor', CAPS, [], 0));
ok('max_held: the second is left', lootIgnored('relic of qor', CAPS, [], 1));
ok('max_held: meat pies are taken up to four', !lootIgnored('meat pie', CAPS, [], 3) && lootIgnored('meat pie', CAPS, [], 4));
ok('max_held: an item with no rule is untouched by a cap on another', !lootIgnored('emerald', CAPS, [], 99));
ok('max_held 0 is a plain refusal', lootIgnored('relic of qor', [{ name: 'relic of qor', max_held: 0 }], [], 0));
ok('long swords are not on the list', !lootIgnored('long sword', RULES, []));
ok('no rules, nothing ignored', !lootIgnored('mace', [], []));
ok('a bare string rule works too', lootIgnored('mace', ['mace'], []));

// A character's own list adds to the fleet file; it does not replace it (prod 2026-12-29, twelve stale copies).
const FLEET = [{ name: 'blue mushroom', max_held: 0 }, { name: 'relic of qor', max_held: 20 }];
const both = mergeLootIgnore(FLEET, [{ name: 'Relic of Qor', max_held: 1 }, 'axe']);
ok('own list: a fleet cap it does not name still applies', lootIgnored('blue mushroom', both, [], 0));
ok('own list: its own rule wins for a name in both', lootIgnored('relic of qor', both, [], 1));
ok('own list: its own extra name is ignored', lootIgnored('axe', both, []));
ok('own list empty or absent: the fleet file as it is', mergeLootIgnore(FLEET, []) === FLEET && mergeLootIgnore(FLEET, null) === FLEET);
ok('no fleet file: the own rules alone', mergeLootIgnore(null, ['axe']).length === 1 && mergeLootIgnore(undefined, undefined).length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
