#!/usr/bin/env node
// Offline: no meal while a multi-caster chant is running (m59-skills eat, chantOf).
//
//   node tools/m59-chant-meal-test.mjs
import { eat, chantOf } from './m59-skills.mjs';

let pass = 0, fail = 0;
const ok = (what, cond) => { if (cond) { pass++; console.log(`  ok   ${what}`); } else { fail++; console.log(`  FAIL ${what}`); } };
const session = names => {
  const sent = [];
  const c = { evSeq: 0, selfId: 1, inventory: [], enchantments: () => names.map(name => ({ name, type: 1 })),
    vitals: () => ({ vigor: { value: 173, max: 200 } }), requestInventory: () => sent.push('inventory'), stats: () => sent.push('stats'),
    apply: () => sent.push('apply'), waitFor: async () => ({ events: [] }), rsc: new Map() };
  return { sent, need: () => c, pacer: { submit: async (_kind, fn) => fn() } };
};

const chanting = session(['Shadow Rift']);
const r = await eat(chanting, { upToVigor: 200 });
ok('a chanting caster eats nothing', r.ate.length === 0 && r.chanting === 'shadow rift');
ok('and sends nothing to the server', chanting.sent.length === 0);
ok('the vigor it has is still reported', r.vigor === 173);
const free = session(['bless']);
const f = await eat(free, { upToVigor: 200 });
ok('another enchantment does not stop a meal', !f.chanting && free.sent.includes('inventory'));
ok('no chant: chantOf is null', chantOf(free.need()) === null && chantOf(null) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
