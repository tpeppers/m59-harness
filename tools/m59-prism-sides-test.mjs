#!/usr/bin/env node
// Offline tests for m59-prism-sides.mjs — a prism's side count read from its LOOK text, held per
// object, and grouped on /inventory as "prism (5-sided) x2".
//
// Pins: the parser against the exact sentences prism.kod AppendDesc builds (all three cardinals,
// every glow ending, the Shadow Rift location tail, and text that is not a prism); the label; the
// pack grouping (by side count, unread prisms as plain "prism", other items untouched); and the
// cache's validity rules (a save after the read, the prism leaving the pack, age, backoff).
//
//   node tools/m59-prism-sides-test.mjs
import { parsePrismSides, prismLabel, groupPackItems, packItemLabel, PrismSideCache,
         isPrismName } from './m59-prism-sides.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}  (got ${JSON.stringify(a)})`);

// prism.kod prism_desc_rsc, verbatim, then AppendCardinalToTempString + the chosen ending.
const DESC = 'When held up to the light, this prism refracts a pretty rainbow of colors.  ' +
  'If the legends of these magical items hold true, however, ' +
  'its true worth lies in its ability to focus the magical energies of multiple ' +
  'spellcasters for the casting of certain special spells.  ' +
  'According to the mages of antiquity, a prism must be placed upon the ground before a spell ' +
  'may be focused through it.  Once casting has begun, as many mages as the prism has sides ' +
  'may contribute to the energies stored within, and at least one mage must be casting at all ' +
  'times to keep the stored energy from dissipating.  The spell being chanted will fire ' +
  'when enough magical power has been stored in the prism and there is exactly one caster ' +
  'for each side of the prism.  This prism has ';
const ENDINGS = [
  [' sides.', null],
  [' sides and glows faintly from within.', 'faint'],
  [' sides and is glowing from a point at its center.', 'point'],
  [' sides and is glowing fairly brightly.', 'bright'],
  [' sides and glows extremely brightly.', 'extreme'],
];

console.log('parsePrismSides');
for (const [word, n] of [['three', 3], ['five', 5], ['seven', 7]])
  for (const [end, glow] of ENDINGS)
    eq(parsePrismSides(DESC + word + end), { sides: n, glow }, `${word}${end}`);
eq(parsePrismSides(DESC + 'five sides.  If you peer closely you can see a miniature landscape inside ' +
  'the prism, it appears to be the Castle Victoria.'), { sides: 5, glow: null },
  'a Shadow Rift location sentence after the count does not disturb it');
eq(parsePrismSides(DESC.replace(/  /g, '\n') + 'seven\nsides.'), { sides: 7, glow: null },
  'line breaks in the reply are whitespace');
eq(parsePrismSides(DESC + '9 sides.'), { sides: 9, glow: null }, 'a numeral (cardinal above twelve) still parses');
eq(parsePrismSides('A plain long sword.'), null, 'another item\'s text is not a prism');
eq(parsePrismSides(DESC), null, 'the shared prose alone, with no count, is not an answer');
eq(parsePrismSides(null), null, 'no text');
eq(parsePrismSides(DESC + 'many sides.'), null, 'an unknown cardinal is refused, not guessed');

console.log('labels');
eq(prismLabel(3), 'prism (3-sided)', '3');
eq(prismLabel(7), 'prism (7-sided)', '7');
eq(prismLabel(null), 'prism', 'unknown is plain prism');
ok(isPrismName('Prism') && isPrismName(' prism ') && !isPrismName('prismatic shard'), 'isPrismName is exact');

console.log('groupPackItems');
{
  const inv = [
    { id: 11, nameRsc: 'prism', amount: 0 },
    { id: 12, nameRsc: 'prism', amount: 0 },
    { id: 13, nameRsc: 'prism', amount: 0 },
    { id: 14, nameRsc: 'prism', amount: 0 },
    { id: 20, nameRsc: 'herbs', amount: 40 },
    { id: 21, nameRsc: 'long sword', amount: 0, rarity: 1 },
    { id: 22, nameRsc: 'long sword', amount: 0, rarity: 2 },
  ];
  const sides = { 11: 5, 12: 5, 13: 3 };   // 14 not read yet
  const rows = groupPackItems(inv, { nameOf: o => o.nameRsc, sidesOf: o => sides[o.id] ?? null });
  const by = Object.fromEntries(rows.map(r => [packItemLabel(r), r]));
  eq(by['prism (5-sided)']?.amount, 2, 'two 5-sided prisms are one row x2');
  eq(by['prism (3-sided)']?.amount, 1, 'the 3-sided prism is its own row');
  eq(by['prism']?.amount, 1, 'an unread prism groups as plain "prism"');
  eq(by['prism']?.sides, null, 'and says its sides are not known');
  ok(rows.filter(r => r.label !== undefined).every(r => r.name === 'prism'), 'prism rows keep name "prism" for every other reader');
  eq(by['herbs'], { name: 'herbs', amount: 40, rarity: null, tag: null }, 'other items unchanged, no label field');
  eq(by['long sword']?.rarity, null, 'grade is unanimous or null, as before');
  eq(by['long sword']?.amount, 2, 'non-prism items still group by name');
  eq(rows[0].name, 'herbs', 'biggest amount first');
  eq(groupPackItems(null, { nameOf: o => o.nameRsc }), null, 'no inventory is null, not empty');
  const none = groupPackItems([{ id: 1, nameRsc: 'prism' }], { nameOf: o => o.nameRsc });
  eq(none.map(packItemLabel), ['prism'], 'without a sidesOf every prism is plain');
}

console.log('PrismSideCache');
{
  let t = 1_000_000;
  const cache = new PrismSideCache({ now: () => t, maxAgeMs: 10_000, retryAfterMs: 1_000 });
  ok(cache.want('t1', 11), 'an unread prism is queued');
  ok(cache.want('t1', 11) && cache.wanted.size === 1, 'queued once');
  eq(cache.due().map(w => w.id), [11], 'and is due');
  eq(cache.record('t1', 11, 'A plain long sword.'), null, 'a non-prism reply is refused');
  eq(cache.due(), [], 'and backs off');
  t += 1_000;
  eq(cache.due().map(w => w.id), [11], 'due again after the backoff');
  const e = cache.record('t1', 11, DESC + 'five sides.', { readAt: t });
  eq(e?.sides, 5, 'a prism reply is kept');
  eq(cache.wanted.size, 0, 'and leaves the queue');
  eq(cache.sidesFor('t1', 11), 5, 'read back by (character, id)');
  eq(cache.sidesFor('t2', 11), null, 'another character\'s id 11 is another object');
  ok(!cache.want('t1', 11), 'a known prism is not queued again');
  eq(cache.sidesFor('t1', 11, { lastSaveAt: t - 1 }), 5, 'a save BEFORE the read leaves it valid');
  eq(cache.sidesFor('t1', 11, { lastSaveAt: t + 1 }), null, 'a save AFTER the read drops it (ids renumbered)');
  ok(cache.want('t1', 11), 'and it is queued for a fresh look');
  cache.record('t1', 11, DESC + 'three sides.', { readAt: t });
  t += 10_001;
  eq(cache.sidesFor('t1', 11), null, 'an entry older than maxAge is dropped');

  cache.record('t1', 12, DESC + 'seven sides.', { readAt: t });
  cache.record('t2', 30, DESC + 'three sides.', { readAt: t });
  cache.want('t3', 40);
  cache.prune(new Set([PrismSideCache.key('t1', 99)]), new Set(['t1', 't3']));
  eq(cache.sidesFor('t1', 12), null, 'a prism no longer in t1\'s pack is forgotten');
  eq(cache.sidesFor('t2', 30), 3, 'a character whose pack was not read this pass keeps its entries');
  eq(cache.wanted.size, 0, 'a queued look for a prism no longer carried is dropped');
  ok(!cache.want('t1', -5) && !cache.want('t1', null), 'a negative or missing id is never queued');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
