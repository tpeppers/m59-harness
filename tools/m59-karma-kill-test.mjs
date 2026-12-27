#!/usr/bin/env node
// OFFLINE. What a kill does to the killer's karma, and the karma gates that read it.
//
// Operator, 2026-12-25: "0 karma doesn't actually pull anyone's karma -- true neutral karma
// creatures ... can be killed by anyone of any karma and will have no impact on their karma".
// That is player.kod CalculateKarmaChangeFromAct: an act worth 0 returns 0 before anything else.
// karmaSafe used to be a sign test (good takes < 0, evil > 0), so a karma-0 narthyl worm or
// faction soldier was refused to every good and every evil karma_strict character.
//
// Now: killKarmaChange mirrors the kod (as RUN, swing 10 — see m59-spawns.mjs), karma 0 is never
// refused, and with the character's own karma known a kill is refused only when its change is
// nonzero in the protected direction. FUNGUS BEASTS ARE NOT KARMA 0: kod fungbst.kod:59 says +10
// and the live server agrees (Loial 7 -> -1 on 2026-12-25 farming 544; Animal's fungus-only
// stretches went down 316 times out of 317). So a good karma_strict character still refuses them
// above karma -10, and this test pins that too.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  karmaChangeFromAct, killKarmaChange, karmaSafe, KILL_KARMA_AS_INTENDED, loadSpawns, creatureByName, preyFor,
} from './m59-spawns.mjs';
import { farmKarmaOk } from './m59-distill.mjs';
import { Autopilot } from './m59-autopilot.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`  ok   ${m}`); } else { fail++; console.log(`  FAIL ${m}`); } };
const eq = (a, b, m) => ok(a === b, `${m} (got ${a}, want ${b})`);

// ---------------------------------------------------------------- the arithmetic, as run (swing 10)
console.log('killKarmaChange, as run (hundredths)');
eq(killKarmaChange(7, 10), -86, 'karma 7 kills a fungus beast (+10): -0.86');
eq(killKarmaChange(0, 10), -50, 'karma 0 kills a fungus beast: -0.50');
eq(killKarmaChange(-5, 10), -25, 'karma -5 kills a fungus beast: -0.25');
eq(killKarmaChange(-10, 10), 0, 'karma -10 kills a fungus beast: nothing (iBase 0)');
eq(killKarmaChange(-50, 10), 0, 'karma -50 kills a fungus beast: nothing (same sign, weaker act)');
eq(killKarmaChange(7, -10), 15, 'karma 7 kills a larva (-10): +0.15');
eq(killKarmaChange(10, -10), 0, 'karma 10 kills a larva: nothing (iBase 0)');
eq(killKarmaChange(20, -10), 0, 'karma 20 kills a larva: nothing (a good act less good than you)');
eq(killKarmaChange(-50, -10), 386, 'karma -50 kills a larva: +3.86');
eq(killKarmaChange(20, 30), -300, 'karma 20 kills a groundworm (+30): -3.00');
eq(killKarmaChange(50, 30), -604, 'karma 50 kills a groundworm: -6.04');
for (const k of [-100, -50, -10, -1, 0, 1, 7, 10, 50, 100])
  eq(killKarmaChange(k, 0), 0, `karma ${k} kills a karma-0 creature: nothing`);
eq(killKarmaChange(7, null), 0, 'unknown victim karma ($): kod returns 0');
eq(killKarmaChange(null, 10), null, 'unknown killer karma: no answer, not a guess');
eq(karmaChangeFromAct(5, 0, 10), 0, 'CalculateKarmaChangeFromAct: act 0 is 0');

console.log('killKarmaChange, as intended (bIsMob passed: swing 6, neutral swing 3, clamp 150)');
eq(killKarmaChange(7, 10, KILL_KARMA_AS_INTENDED), -17, 'karma 7 kills a fungus beast: -0.17');
eq(killKarmaChange(-50, -10, KILL_KARMA_AS_INTENDED), 77, 'karma -50 kills a larva: +0.77');
eq(killKarmaChange(50, 30, KILL_KARMA_AS_INTENDED), -120, 'karma 50 kills a groundworm: -1.20');
eq(killKarmaChange(100, 100, KILL_KARMA_AS_INTENDED), -150, 'karma 100 kills a +100 mob: -8.40 clamped to -1.50');
eq(killKarmaChange(7, 0, KILL_KARMA_AS_INTENDED), 0, 'karma-0 mob: nothing');

// Drift: a good character farming only fungus beasts settles at -10, where the cost stops.
{
  let pi = 700, n = 0;
  while (n < 1000) { const d = killKarmaChange(Math.trunc(pi / 100), 10); if (!d) break; pi += d; n++; }
  ok(Math.trunc(pi / 100) === -10 && n > 0 && n < 100, `fungus-only farming from 7 stops at -10 (after ${n} kills, piKarma ${pi})`);
}

// ---------------------------------------------------------------- karmaSafe
console.log('karmaSafe');
for (const want of ['good', 'evil', 'neutral'])
  for (const own of [null, -60, -10, -1, 0, 1, 7, 10, 60])
    ok(karmaSafe(0, want, own) === true, `karma-0 creature is safe for ${want}, own karma ${own}`);
ok(karmaSafe(10, 'good', 7) === false, 'good at 7: fungus beast refused (costs 0.86)');
ok(karmaSafe(10, 'good', -1) === false, 'good at -1: fungus beast still refused (costs 0.45)');
ok(karmaSafe(10, 'good', -15) === true, 'good at -15: fungus beast is free, so allowed');
ok(karmaSafe(-10, 'good', 20) === true, 'good at 20: larva is free, allowed');
ok(karmaSafe(-10, 'good', 7) === true, 'good at 7: larva raises karma, allowed');
ok(karmaSafe(10, 'evil', -20) === true, 'evil at -20: fungus beast is free, allowed');
ok(karmaSafe(10, 'evil', 5) === true, 'evil at 5: fungus beast lowers karma, allowed');
ok(karmaSafe(-10, 'evil', -5) === false, 'evil at -5: larva raises karma, refused');
ok(karmaSafe(-10, 'evil', -20) === false, 'evil at -20: larva raises karma, refused');
ok(karmaSafe(-30, 'evil', -40) === false, 'evil at -40: spider (-30) raises karma, refused');
ok(karmaSafe(10, 'neutral', 0) === false, 'neutral at 0: fungus beast moves it off 0, refused');
ok(karmaSafe(10, 'neutral', 5) === true, 'neutral at 5: fungus beast moves it toward 0, allowed');
ok(karmaSafe(-10, 'neutral', 5) === false, 'neutral at 5: larva moves it away from 0, refused');
console.log('karmaSafe, own karma unknown (the sign rule)');
ok(karmaSafe(10, 'good') === false && karmaSafe(-10, 'good') === true, 'good: +10 refused, -10 allowed');
ok(karmaSafe(10, 'evil') === true && karmaSafe(-10, 'evil') === false, 'evil: +10 allowed, -10 refused');
ok(karmaSafe(10, 'neutral') === false, 'neutral: a nonzero creature is refused');
ok(karmaSafe(null, 'good') === true && karmaSafe(10, null) === true, 'unknown creature / no school: allowed');
ok(karmaSafe(10, 'good', '') === false && karmaSafe(10, 'good', undefined) === false,
   'an empty or missing own-karma reading is unknown, not 0');
ok(karmaSafe(NaN, 'good', 5) === true && karmaSafe('abc', 'good', null) === true && karmaSafe('', 'good', 5) === true
   && karmaSafe('', 'neutral', 5) === true,
   'malformed creature karma (NaN, a word, an empty string) is unknown, and unknown is never forbidden');
// As run and as intended agree on sign AND on zero versus nonzero over integer karma (only the size
// differs), so karmaSafe never depends on which reading the server runs. Killer 20 vs victim -5 is the
// same-sign exemption (act +5, doer 20 > 5): 0 under both.
{
  let differ = 0;
  for (let killer = -100; killer <= 100; killer++) for (let victim = -100; victim <= 100; victim++) {
    const a = killKarmaChange(killer, victim), b = killKarmaChange(killer, victim, KILL_KARMA_AS_INTENDED);
    if (Math.sign(a) !== Math.sign(b)) differ++;
  }
  ok(differ === 0 && killKarmaChange(20, -5) === 0 && killKarmaChange(20, -5, KILL_KARMA_AS_INTENDED) === 0,
     `as run vs as intended: same sign and same zero/nonzero over [-100,100]^2 (${differ} differ)`);
}

console.log('farmKarmaOk (the planner)');
ok(farmKarmaOk(0, 'good', true) === true && farmKarmaOk(0, 'evil', true) === true, 'strict: karma 0 assignable');
ok(farmKarmaOk(10, 'good', true, -15) === true, 'strict good at -15: fungus beast assignable (free)');
ok(farmKarmaOk(10, 'good', true, 7) === false, 'strict good at 7: fungus beast not assignable');
ok(farmKarmaOk(null, 'good', true) === false, 'unknown creature karma is still not assigned');

// ---------------------------------------------------------------- the creature data
console.log('creature data (substrate/m59-spawns.json)');
const spawns = loadSpawns(fileURLToPath(new URL('../substrate/m59-spawns.json', import.meta.url)));
const kOf = (n) => creatureByName(spawns, n)?.karma;
eq(kOf('fungus beast'), 10, 'fungus beast stays +10 (kod fungbst.kod:59, and the live karma record)');
eq(kOf('narthyl worm'), 0, 'narthyl worm 0 (nrthlwrm.kod:56)');
eq(kOf('groundworm larva'), -10, 'groundworm larva -10');
for (const n of ['rebel soldier', "soldier of the duke's army", "soldier of the princess' army"])
  eq(kOf(n), 0, `${n} inherits FactionTroop's 0 (troop.kod:189)`);
for (const want of ['good', 'evil']) {
  const prey = preyFor(spawns, 30, { want, over: 200, limit: 200 });
  ok(prey.length > 0 && prey.every(p => p.karma != null && (want === 'good' ? p.karma <= 0 : p.karma >= 0)),
     `preyFor ${want}: never the wrong sign, karma 0 allowed`);
  ok(prey.every(p => !/soldier/i.test(p.creature)), `preyFor ${want}: never recommends a faction soldier`);
  const moves = p => (want === 'good' ? p.karma < 0 : p.karma > 0);
  const firstNeutral = prey.findIndex(p => !moves(p));
  ok(firstNeutral === -1 || prey.slice(firstNeutral).every(p => !moves(p)),
     `preyFor ${want}: prey that moves karma toward the school ranks above karma-0 prey`);
}

// ---------------------------------------------------------------- the keeper gate
console.log('Autopilot.karmaForbids / refuseEngagement');
const keeper = (policy, karma) => {
  const k = new Autopilot({}, { mode: 'farm', policy: { hunt: ['groundworm larva', 'fungus beast'], ...policy } });
  if (karma !== undefined) k.s.client = { statsById: new Map([['karma', { name: 'karma', value: karma }]]) };
  return k;
};
let k = keeper({ karma: 'good', karmaStrict: true }, 7);
const f = k.karmaForbids('fungus beast');
ok(f?.karma_strict === true && f.karma_change === -0.86 && f.own_karma === 7,
   `strict good at 7: fungus beast refused, with its price named (${f?.why})`);
ok(k.karmaForbids('narthyl worm') === null, 'strict good at 7: narthyl worm (0) allowed');
ok(k.karmaForbids('rebel soldier') === null, 'strict good at 7: rebel soldier (0) allowed on karma');
ok(k.karmaForbids('groundworm larva') === null, 'strict good at 7: larva allowed');
ok(!k.refuseEngagement('narthyl worm')?.karma_strict, 'refuseEngagement never refuses a karma-0 creature on karma');
k = keeper({ karma: 'good', karmaStrict: true }, -15);
ok(k.karmaForbids('fungus beast') === null, 'strict good at -15: fungus beast costs nothing, allowed');
k = keeper({ karma: 'good', karmaStrict: true });
ok(k.ownKarma() === null, 'no karma stat yet: ownKarma is null, not 0');
ok(k.karmaForbids('fungus beast')?.karma_strict === true && k.karmaForbids('narthyl worm') === null,
   'own karma unknown: sign rule — fungus refused, karma 0 allowed');
k = keeper({ karma: 'evil', karmaStrict: true }, -20);
ok(k.karmaForbids('narthyl worm') === null && k.karmaForbids('fungus beast') === null,
   'strict evil at -20: narthyl worm and fungus beast allowed');
ok(k.karmaForbids('groundworm larva')?.karma_strict === true, 'strict evil at -20: larva refused');

// capBlockers reads the same karma (source pin: it is a room-object walk that needs a live client).
const books = readFileSync(fileURLToPath(new URL('./autopilot/hunt-books.mjs', import.meta.url)), 'utf8');
ok(/karmaSafe\(info\?\.karma, this\.policy\.karma, this\.ownKarma\?\.\(\) \?\? null\)/.test(books),
   'capBlockers passes the body\'s own karma to karmaSafe');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
