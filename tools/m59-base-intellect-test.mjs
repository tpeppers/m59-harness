#!/usr/bin/env node
// m59-base-intellect-test.mjs — offline. The base (raw) intellect the learn gate reads.
//
// Pins: PlayerCanLearn prices with GetRawIntellect (player.kod:10839), so a displayed intellect
// that includes a bonus must never make a character "ready"; Lew's 2026-12-13 bramble wall case
// (have 221 vs need 220 at displayed 15) is NOT ready with a Princess shield bonus, nor with no
// visible bonus while base intellect is unconfirmed; intellectToLearn finds the exact threshold
// and refuses to call a shortcut or level-1 ability a measurement; a refusal caps the record and a
// purchase floors it; contradicting evidence replaces the older bound; the book round-trips in a
// scratch directory and never touches the real substrate.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { intellectToLearn, RemainingRequiredToLearnNewSkills, PointsToNextLevelOfTarget } from '../compendium/tools/learn.mjs';
import { plannerCatalogue } from './m59-learners.mjs';
import { learningConstants } from './m59-loadout.mjs';
import { visibleIntellectModifiers, resolveBaseIntellect, applyEvidence, emptyRecord,
         recordEvidence, loadRecord, noteObservation, UNSEEN_ALLOWANCE } from './m59-base-intellect.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const catalogue = plannerCatalogue(), constants = learningConstants();

// Lew (t20), 2026-12-13: an archer, weapon track 5 (archery), Faren 1 and Kraanan 1.
const S = (name, ability) => ({ name, ability, kind: 'skill' });
const P = (name, school, ability) => ({ name, school, level: 1, ability, kind: 'spell' });
const lew = [
  S('second wind', 99), S('parry', 99), S('axe wielding', 99), S('fencing', 99), S('hammer wielding', 99),
  S('punch', 99), S('short sword fighting', 99), S('dodge', 99), S('brawling', 99), S('block', 99),
  S('slash', 99), S('archery', 97), S('fire', 96), S('mace fighting', 90),
  P('zap', 'Faren', 99), P('create weapon', 'Kraanan', 99), P('create food', 'Kraanan', 97),
  P('light', 'Faren', 76), P('blink', 'Riija', 49), P('fog', 'Faren', 46), P('sweep', 'Faren', 42),
  P('glow', 'Kraanan', 23), P('mystic touch', 'Faren', 20), P('relay', 'Kraanan', 14),
];
const bramble = x => RemainingRequiredToLearnNewSkills({ known: lew, catalogue, constants, intellect: x,
  name: 'bramble wall' }).candidates[0];

// The arithmetic, as the planner showed it: 221 vs 220 at displayed 15, 223 at 14.
ok(bramble(15).have === 221 && bramble(15).need === 220 && bramble(15).can_learn === true, 'Lew at 15: 221 vs 220, the old "ready"');
ok(bramble(14).need === 223 && bramble(14).can_learn === false, 'Lew at 14: need 223, refused');

// intellectToLearn: the least raw intellect at which bramble wall is offered.
const m = intellectToLearn({ known: lew, catalogue, constants, name: 'bramble wall', kind: 'spells' });
ok(m.informative === true && m.threshold === 15 && m.have === 221, `threshold 15, informative (${JSON.stringify(m)})`);
// Not a measurement: level 1, and a shortcut (knows another level-3 Faren spell).
ok(intellectToLearn({ known: lew, catalogue, constants, name: 'zap' }).informative === false, 'already known measures nothing');
const bunsenLike = [...lew, { name: 'resist shock', school: 'Faren', level: 3, ability: 99, kind: 'spell' }];
const sf = intellectToLearn({ known: bunsenLike, catalogue, constants, name: 'shocking fury' });
ok(sf.informative === false && /before the intellect arithmetic/.test(sf.why), 'a same-level shortcut measures nothing (Bunsen)');

// --- visible modifiers --------------------------------------------------------------------------
const PR = ['shield of the princess'];
ok(visibleIntellectModifiers({ equipment: PR, princessRank: 4 }).max === 3, 'average soldier: +3');
ok(visibleIntellectModifiers({ equipment: PR, princessRank: { min: 9, max: 10 } }).min === 5, 'supreme hero: +5');
const unk = visibleIntellectModifiers({ equipment: PR });
ok(unk.min === 0 && unk.max === 5, 'unknown rank: 0..5');
ok(visibleIntellectModifiers({ equipment: ['shield of the rebel militia'] }).max === 0, 'rebel shield leaves intellect alone');
ok(visibleIntellectModifiers({ equipment: [{ name: "shield of the Duke's army" }] }).max === 0, "Duke's shield leaves intellect alone");
ok(visibleIntellectModifiers({ equipment: ['Amulet of the Three'] }).max > 0, 'Amulet of the Three can add');
ok(visibleIntellectModifiers({ equipment: ['Sword of the Hunt'] }).max < 0, 'Sword of the Hunt takes away');
ok(visibleIntellectModifiers({ enchantments: [{ name: 'intellect effect' }] }).max > 0, 'a boon enchantment can add');

// --- THE LEW CASE: displayed 221 vs need 220 must NOT be ready ------------------------------------
const progressAt = x => PointsToNextLevelOfTarget({ known: lew, catalogue, constants, intellect: x,
  plan: { learning_target: 'Faren' } });
ok(progressAt(15).ready_to_learn === true && progressAt(15).need === 220, 'fixture: priced at displayed 15 it said ready');
// (a) with a Princess shield bonus (rank 3-6, +3): base 12.
const withShield = resolveBaseIntellect({ shown: 15, modifiers: visibleIntellectModifiers({ equipment: PR, princessRank: 4 }) });
ok(withShield.intellect <= 12 && progressAt(withShield.intellect).ready_to_learn === false,
   `Lew with a Princess shield: NOT ready (priced at ${withShield.intellect})`);
// (b) as he really was, no visible bonus, nothing on record: unconfirmed, so not ready.
const bare = resolveBaseIntellect({ shown: 15, modifiers: visibleIntellectModifiers({ equipment: ['shield of the rebel militia'] }) });
ok(bare.certain === false && bare.basis === 'derived' && bare.high === 15 && bare.intellect === 15 - UNSEEN_ALLOWANCE,
   `no visible bonus, unconfirmed: ${bare.low}-${bare.high}`);
ok(progressAt(bare.intellect).ready_to_learn === false, 'Lew unconfirmed: NOT ready on a 1-point margin');
ok(progressAt(bare.high).ready_to_learn === true && /unconfirmed/.test(bare.note), 'and the row can say "ready only if base is 15"');
// (c) the refusal is recorded: raw < 15, so raw <= 14 — not ready however the display reads.
let rec = applyEvidence(emptyRecord('Lew'), { outcome: 'refused', threshold: m.threshold, ability: 'bramble wall', have: 221 });
ok(rec.hi === 14 && rec.lo === null && rec.evidence.length === 1 && rec.evidence[0].implies === 'raw <= 14', 'refusal caps at 14');
const afterRefusal = resolveBaseIntellect({ shown: 15, modifiers: visibleIntellectModifiers({}), record: rec, allowance: 0 });
ok(afterRefusal.high === 14 && progressAt(afterRefusal.high).ready_to_learn === false, 'after the refusal even the optimistic end is not ready');

// --- calibration ---------------------------------------------------------------------------------
rec = applyEvidence(rec, { outcome: 'learned', threshold: 14 });
ok(rec.lo === 14 && rec.hi === 14 && rec.base === 14, 'a purchase at threshold 14 pins base 14');
const pinned = resolveBaseIntellect({ shown: 99, modifiers: visibleIntellectModifiers({ equipment: PR }), record: rec });
ok(pinned.certain && pinned.intellect === 14 && pinned.basis === 'confirmed', 'confirmed base ignores the display');
// A purchase raises the floor above a derivation that was too pessimistic.
const floored = resolveBaseIntellect({ shown: 20, record: applyEvidence(emptyRecord('X'), { outcome: 'learned', threshold: 20 }) });
ok(floored.intellect === 20 && floored.certain === true, 'learned at 20 with displayed 20: base 20, no allowance left');
// Contradiction: newer evidence wins, the old bound is dropped with a note.
let c = applyEvidence(emptyRecord('Y'), { outcome: 'learned', threshold: 30 });
c = applyEvidence(c, { outcome: 'refused', threshold: 25 });
ok(c.hi === 24 && c.lo === null && /dropped lo 30/.test(c.evidence.at(-1).contradicted), 'contradiction keeps the newer bound');
ok(applyEvidence(emptyRecord('Z'), { outcome: 'refused', threshold: 0 }).evidence.length === 0, 'a nonsense threshold is ignored');
// Unread display, no evidence: priced at 0 (the old behaviour), and says so.
ok(resolveBaseIntellect({ shown: null }).intellect === 0, 'unread display prices at 0');

// --- the book, in a scratch directory -------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'm59-base-int-'));
try {
  ok(loadRecord('Lew', dir) === null, 'empty book');
  noteObservation('Lew', { shown: 15, modifiers: visibleIntellectModifiers({}) }, dir);
  ok(loadRecord('Lew', dir)?.observed?.shown === 15, 'observation noted');
  const r1 = recordEvidence('Lew', { outcome: 'refused', threshold: 15, ability: 'bramble wall', have: 221 }, dir);
  ok(r1.hi === 14 && loadRecord('Lew', dir).hi === 14 && loadRecord('Lew', dir).observed?.shown === 15, 'evidence persisted beside the observation');
  const raw = JSON.parse(readFileSync(join(dir, 'Lew.json'), 'utf8'));
  ok(raw.character === 'Lew' && Array.isArray(raw.evidence), 'one file per character');
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
