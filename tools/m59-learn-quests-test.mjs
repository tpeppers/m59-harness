#!/usr/bin/env node
// m59-learn-quests-test.mjs — offline. "Expected buyable" means a teacher will OFFER it.
//
// Pins the 2026-12-13 scimitar refusals: Camilla (t9), Robin (t8) and Kermit (t1) were each
// flagged expected_buyable for scimitar wielding and Quintor offered it to none of them. The
// arithmetic was right — PlayerCanLearn returns SUCCESS for all three at its "knows another
// ability at this level, level > 2" shortcut (player.kod:10625-10640), because each knows parry,
// another level-4 SKS_FENCING skill — and the refusal is Quintor's own CanAddSkill
// (jssmith.kod:81-90): no scimitar until QST_ID_SCIMITAR_PROF. So: the gate is read out of the
// source onto the catalogue, a gated teacher is closed without evidence, the row is out of reach
// (it does not hold the stage barrier), and evidence opens it. Also: every sold skill really is
// one school (so lumping skills into one weaponcraft track is PlayerCanLearn's own grouping), an
// abstract parent is not counted by GetNumAtLevel, and Kermit's real hammer wielding purchase
// (learn-t1.log, 2026-09-10) is still expected buyable.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RemainingRequiredToLearnNewSkills, PointsToNextLevelOfTarget } from '../compendium/tools/learn.mjs';
import { plannerCatalogue, plannedAbilityRow, stageBarrier } from './m59-learners.mjs';
import { learningConstants } from './m59-loadout.mjs';
import { teachGateFromSource } from './m59-merchants.mjs';
import { questExclusiveAbilities, questsDoneInQuestbook, questDoneJudge, gateTeachers } from './m59-learn-quests.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogue = plannerCatalogue(), constants = learningConstants();
const merchants = JSON.parse(readFileSync(join(REPO, 'substrate', 'm59-merchants.json'), 'utf8')).merchants;
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The broker's taughtAbility, over the committed catalogue.
function taught(name, kind) {
  let answer = null;
  for (const m of merchants) for (const t of m.teaches ?? []) {
    if (norm(t.skill || t.spell) !== norm(name) || (kind && t.kind && t.kind !== kind)) continue;
    answer ??= { name: t.skill || t.spell, kind: t.kind, price: t.price ?? null, teachers: [] };
    if (m.room != null) answer.teachers.push({ name: m.name, room: m.room, ...(t.learn_quest ? { learn_quest: t.learn_quest } : {}) });
  }
  return answer;
}

// ---- 1. the gate, read out of the source -------------------------------------------------------
const quintorSrc = [
  'JasperBlacksmith is Towns', '', 'properties:', '   viQuestID = QST_ID_SCIMITAR_PROF', '', 'messages:',
  '   CanAddSkill(who=$,num=0)',
  '   "We require that a quest be done before one of the spells can be learned"',
  '   {',
  '      if (num = SKID_PROFICIENCY_SCIMITAR)',
  '         AND NOT send(self,@HasDoneLearnQuest,#who=who)',
  '      {',
  '         return FALSE;',
  '      }',
  '',
  '      propagate;',
  '   }', '',
].join('\r\n');
const qg = teachGateFromSource(quintorSrc, 'jssmith.kod');
ok(qg.skill?.rule === 'listed' && qg.skill.constants?.[0] === 'SKID_PROFICIENCY_SCIMITAR' && !qg.spell,
   `Quintor's CanAddSkill gates exactly scimitar: ${JSON.stringify(qg)}`);
const templeSrc = [
  'Temples is Monster', '', 'messages:',
  '   CanAddSpell(who=$,num=0,report=FALSE)', '   {', '      local oSpell;',
  '      oSpell = Send(SYS,@FindSpellByNum,#num=num);',
  '      if Send(oSpell,@GetLevel) > 2 ', '         AND NOT send(self,@HasDoneLearnQuest,#who=who)',
  '      {', '         return FALSE;', '      }', '      propagate;', '   }', '',
].join('\n');
const tg = teachGateFromSource(templeSrc, 'temples.kod');
ok(tg.spell?.rule === 'level_above' && tg.spell.level_above === 2, `temples gate every spell above level 2: ${JSON.stringify(tg)}`);
ok(Object.keys(teachGateFromSource('Plain is Monster\n   CanAddSkill(who=$,num=0)\n   {\n      propagate;\n   }\n')).length === 0,
   'an override without HasDoneLearnQuest is no gate');
// Against the real tree too, when one is on this machine.
const root = process.env.M59_ROOT || 'C:/code/meridian59';
const realSmith = join(root, 'kod/object/active/holder/nomoveon/battler/monster/towns/jasprtwn/jssmith.kod');
if (existsSync(realSmith)) {
  const real = teachGateFromSource(readFileSync(realSmith, 'utf8'), 'jssmith.kod');
  ok(real.skill?.constants?.includes('SKID_PROFICIENCY_SCIMITAR'), 'the real jssmith.kod reads the same');
}

// ---- 2. the gate, on the committed merchant catalogue -------------------------------------------
const scim = taught('scimitar wielding', 'skill');
ok(scim?.teachers.length === 1 && scim.teachers[0].name === 'Quintor' && scim.teachers[0].room === 374,
   'scimitar wielding: Quintor, 374, the only teacher');
ok(scim?.teachers[0].learn_quest?.quest === 'QST_ID_SCIMITAR_PROF' && scim.teachers[0].learn_quest.id === 5 &&
   /jssmith\.kod:81$/.test(scim.teachers[0].learn_quest.source), 'and he wants QST_ID_SCIMITAR_PROF (5), jssmith.kod:81');
ok(taught('night vision', 'spell')?.teachers.find(t => t.name === "Priestess Qerti'nya")?.learn_quest?.quest === 'QST_ID_KRAANAN_DISCIPLE',
   'a level-3 temple spell is behind the disciple quest');
ok(!taught('bless', 'spell')?.teachers.find(t => t.name === "Priestess Qerti'nya")?.learn_quest, 'a level-2 one is not');
ok(merchants.filter(m => m.cls === 'RiijaMonk').every(m => m.teaches.every(t => !t.learn_quest)),
   "Riija's monk: viQuestID = 0, so his gate is open (monster.kod:4466)");
ok(!taught('hammer wielding', 'skill')?.teachers.some(t => t.learn_quest), 'hammer wielding: nobody gates it');

// ---- 3. skills are one school, as PlayerCanLearn groups them -------------------------------------
const sold = catalogue.filter(r => r.kind === 'skill' && r.for_sale !== false && r.abstract !== true && r.level <= 6);
ok(sold.length > 10 && sold.every(r => r.school === 10 && r.discipline === 'fencing'),
   'every skill a teacher sells is SKS_FENCING (10): the weaponcraft track IS the school (blakston.khd:2039)');
ok(catalogue.filter(r => r.kind === 'skill' && r.school !== 10).every(r => r.for_sale === false || r.abstract === true),
   'the only SKS_BRAWLING abilities (kick, assess, the Unarmed parent) are never sold');

// ---- 4. the three refusals -------------------------------------------------------------------------
// Real ability lists (substrate/abilities/<character>.json in the deploy, read 2026-12-13).
const book = (skills, spells) => [
  ...Object.entries(skills).map(([name, ability]) => ({ name, ability, kind: 'skill' })),
  ...Object.entries(spells).map(([name, ability]) => ({ name, ability, kind: 'spell' })),
];
const camilla = book(
  { slash: 99, 'mace fighting': 71, block: 99, brawling: 99, dodge: 99, 'short sword fighting': 60, punch: 99,
    'hammer wielding': 98, fencing: 99, 'axe wielding': 98, parry: 99, fire: 61, 'second wind': 68, archery: 2 },
  { relay: 21, zap: 10, 'create food': 99, 'create weapon': 99, blink: 99, 'super strength': 67, bless: 99,
    'enchant weapon': 5, 'night vision': 99, shroud: 5, 'magic shield': 99, 'free action': 60, 'dispel illusion': 29,
    'mana bomb': 5, 'eagle eyes': 19, discordance: 36, cloak: 99, 'detect good': 76, darkness: 35, 'unholy weapon': 9,
    "Kara'hol's curse": 99, 'acid touch': 99, enfeeble: 94, 'poison fog': 99, defile: 8, hold: 98, 'splash of acid': 90,
    'vampiric drain': 17, animate: 8, 'shadow rift': 9, mend: 19 });
const robin = book(
  { 'axe wielding': 99, block: 99, brawling: 99, dodge: 99, fencing: 99, 'hammer wielding': 98, parry: 99, punch: 99,
    slash: 99, 'mace fighting': 87, 'second wind': 39, 'short sword fighting': 32, fire: 5 },
  { 'acid touch': 99, bless: 99, 'create food': 99, 'create weapon': 99, "Kara'hol's curse": 99, 'super strength': 99,
    blink: 99, 'magic shield': 98, deflect: 97, enfeeble: 96, cloak: 99, 'night vision': 91, 'free action': 84,
    darkness: 69, hold: 63, 'poison fog': 68, 'splash of acid': 89, 'mystic touch': 51, discordance: 40, 'eagle eyes': 36,
    light: 30, haste: 26, 'detect good': 25, 'resist poison': 24, 'shadow rift': 24, 'dispel illusion': 21, fog: 20,
    'unholy weapon': 19, glow: 16, shroud: 15, defile: 7, relay: 7, zap: 7, 'vampiric drain': 7, 'enchant weapon': 6 });
const kermit = book(
  { 'mace fighting': 99, slash: 99, block: 99, brawling: 99, dodge: 99, 'short sword fighting': 62, punch: 99,
    'axe wielding': 99, fencing: 99, 'hammer wielding': 99, parry: 99, fire: 5, 'second wind': 92 },
  { 'create food': 99, 'create weapon': 99, blink: 90, relay: 7, zap: 99, 'enchant weapon': 13, 'resist poison': 99,
    haste: 85, bless: 99, 'super strength': 83, 'magic shield': 99, 'free action': 99, shroud: 24, 'night vision': 99,
    glow: 31, deflect: 17, 'mana bomb': 20, 'eagle eyes': 16, 'dispel illusion': 15, mend: 15, discordance: 13 });

const nobody = questDoneJudge({ exclusive: questExclusiveAbilities(merchants) });
// Camilla also knows archery (level 5), so hers is the "knows the level above" shortcut (player.kod:10619-10623).
const HIGHER = 'already knows a higher level in this track', PEER = 'already knows enough abilities at this level';
for (const [who, known, intellect, shortcut] of [['Camilla', camilla, 45, HIGHER], ['Robin', robin, 45, PEER],
                                                 ['Kermit', kermit, 30, PEER]]) {
  const cand = RemainingRequiredToLearnNewSkills({ known, catalogue, constants, intellect, kind: 'skills',
    name: 'scimitar wielding' }).candidates[0];
  // What PlayerCanLearn itself returns: SUCCESS, at the same-level shortcut, before any arithmetic.
  ok(cand?.can_learn === true && cand.shortcut === shortcut,
     `${who}: PlayerCanLearn allows scimitar (${shortcut}): ${JSON.stringify(cand)}`);
  const judge = questDoneJudge({ known, exclusive: questExclusiveAbilities(merchants) });
  const row = plannedAbilityRow({ entry: { name: 'scimitar wielding', kind: 'skill', queue_stage: 4 }, order: 0,
    row: cand, teacher: scim, questDone: judge });
  ok(row.expected_buyable === false, `${who}: NOT expected buyable — Quintor will not offer it`);
  ok(/QST_ID_SCIMITAR_PROF/.test(row.out_of_reach ?? '') && row.blocked_by?.some(b => /jssmith\.kod:81/.test(b)),
     `${who}: says which quest and where: ${row.out_of_reach}`);
  ok(row.learn_quest?.[0]?.teacher === 'Quintor', `${who}: names the closed teacher`);
  // Recorded as done (substrate/learn-quests/<character>.json), he offers it.
  const done = plannedAbilityRow({ entry: { name: 'scimitar wielding', kind: 'skill' }, row: cand, teacher: scim,
    questDone: questDoneJudge({ record: { done: { QST_ID_SCIMITAR_PROF: { note: 'by hand' } } }, known }) });
  ok(done.expected_buyable === true && !done.out_of_reach && done.teacher?.name === 'Quintor',
     `${who}: with the quest recorded, expected buyable from Quintor`);
}
ok(nobody({ quest: 'QST_ID_SCIMITAR_PROF' }) === null, 'no evidence, no pass');

// A gated row is out of reach, so it does not hold the queue behind it.
{
  const scimRow = plannedAbilityRow({ entry: { name: 'scimitar wielding', kind: 'skill', queue_stage: 4 },
    row: { name: 'scimitar wielding', kind: 'skill', level: 4, can_learn: true, remaining_required: 0 },
    teacher: scim, questDone: nobody });
  const archery = { name: 'archery', queue_stage: 5, out_of_reach: undefined, expected_buyable: true };
  const { activeStage, active } = stageBarrier([scimRow, archery]);
  ok(activeStage === 5 && active[0] === archery, 'a closed-gate ability does not hold the stage barrier');
}

// Camilla's weaponcraft row, as the operator saw it: level 6 measured against archery alone.
{
  const p = PointsToNextLevelOfTarget({ known: camilla, catalogue, constants, intellect: 45 });
  ok(p.target === 'weaponcraft' && p.next_level === 6 && p.have === 2 && p.ready_to_learn === false,
     `Camilla: weaponcraft 6 has only archery (2) below it: ${JSON.stringify({ n: p.next_level, have: p.have, need: p.need })}`);
}

// ---- 5. a known-good skill purchase -------------------------------------------------------------
// Kermit bought hammer wielding on 2026-09-10 08:08 (learn-t1.log, BOUGHT), knowing axe wielding
// (09-09) and fencing (09-10 05:25) — two level-3 skills, so the shortcut decided it.
{
  const before = kermit.filter(r => r.kind === 'skill' && !['hammer wielding', 'parry', 'fire', 'second wind'].includes(r.name));
  const cand = RemainingRequiredToLearnNewSkills({ known: before, catalogue, constants, intellect: 30, kind: 'skills',
    name: 'hammer wielding' }).candidates[0];
  const row = plannedAbilityRow({ entry: { name: 'hammer wielding', kind: 'skill' }, row: cand,
    teacher: taught('hammer wielding', 'skill'), questDone: nobody });
  ok(cand?.can_learn === true && row.expected_buyable === true && row.teacher?.name === 'Rook' && !row.out_of_reach,
     `Kermit 2026-09-10: hammer wielding expected buyable from Rook: ${JSON.stringify(row)}`);
}

// ---- 6. GetNumAtLevel does not count an abstract parent -------------------------------------------
{
  const cand = RemainingRequiredToLearnNewSkills({ known: [{ name: 'slash', kind: 'skill', ability: 50 }], catalogue,
    constants, intellect: 30, kind: 'skills', name: 'dodge' }).candidates[0];
  ok(cand?.previous_level_abilities_in_game === 4,
     `level-1 fencing: block, mace, punch, slash — not the abstract "Weapon proficiency"/"Weapon stroke": ${cand?.previous_level_abilities_in_game}`);
}

// ---- 7. evidence of a quest done ----------------------------------------------------------------
{
  const ex = questExclusiveAbilities(merchants);
  ok(ex.get('QST_ID_SCIMITAR_PROF')?.has('scimitar wielding') && ex.get('QST_ID_KRAANAN_DISCIPLE')?.has('mana bomb'),
     'exclusive abilities: scimitar to Quintor, mana bomb to the Kraanan priestess');
  ok(questDoneJudge({ known: camilla, exclusive: ex })({ quest: 'QST_ID_KRAANAN_DISCIPLE' }),
     'Camilla knows mana bomb, so she has done the Kraanan disciple quest');
  ok(questDoneJudge({ known: kermit, exclusive: ex })({ quest: 'QST_ID_QOR_DISCIPLE' }) === null,
     'Kermit knows no Qor spell only the priestess teaches: no evidence');
  const at = '2026-12-05T10:57:05.725Z';
  const runs = [{ id: 'r1', agent: 't5', quest: 'disciple-faren', at, probe_before: 'not_a_disciple', probe_after: 'qualified' },
                { id: 'r2', agent: 't5', quest: 'disciple-qor', at, probe_before: 'not_a_disciple', probe_after: 'not_a_disciple' }];
  const qb = questsDoneInQuestbook(runs, { agent: 't5', since: Date.parse(at) - 1 });
  ok(qb.has('QST_ID_FAREN_DISCIPLE') && !qb.has('QST_ID_QOR_DISCIPLE'), 'questbook: an answer from below the gate proves it');
  ok(questsDoneInQuestbook(runs, { agent: 't5', since: Date.parse(at) + 1 }).size === 0,
     'questbook: a run older than the character now behind the agent proves nothing');
  ok(questsDoneInQuestbook(runs, { agent: 't6' }).size === 0, 'questbook: another agent proves nothing');
  const { open, closed } = gateTeachers(taught('night vision', 'spell').teachers, questDoneJudge({ known: camilla, exclusive: ex }));
  ok(open.length >= 1 && closed.length === 0, 'Camilla: the Kraanan priestess is open for night vision');
}

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
