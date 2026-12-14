// A TEACHER'S OWN QUEST, AND WHETHER THIS CHARACTER HAS DONE IT.
//
// PlayerCanLearn is not the whole answer to "will this teacher offer it". The offer list is
// filtered per buyer by CanAddSkill / CanAddSpell (monster.kod:4840-4870); the base versions are
// PlayerCanLearn and nothing else (monster.kod:4429-4452), but a few teachers add
// `AND NOT HasDoneLearnQuest(who)` (monster.kod:4455-4473) and the ability is then simply ABSENT
// from what they offer — no sentence, no error, the same silence as an unearned ability:
//
//   Quintor (jssmith.kod:81-90, viQuestID = QST_ID_SCIMITAR_PROF at :37)   scimitar wielding
//   temple priestesses (temples.kod:52-73)                       every spell above level 2
//   Jasper elder, Barloque apothecary, minstrel, dark wizard     one or two listed spells
//
// 2026-12-13: Camilla, Robin and Kermit were flagged `expected_buyable` for scimitar wielding and
// Quintor offered it to none of them. The arithmetic was right — each knows parry, a second
// level-4 fencing skill, so PlayerCanLearn returns SUCCESS at its shortcut (player.kod:10625-10640)
// — and the gate was not modelled anywhere. `m59-merchants.mjs` now reads each gate out of the
// source onto the teach row (`learn_quest`); this file decides, per character, which gated
// teachers are open.
//
// THE QUEST HISTORY IS NOT ON THE WIRE, so "done" needs evidence, and absent evidence the gate is
// CLOSED: a planner that promises an ability walks a character across the world and spends a
// purchase attempt to learn that it was wrong. Evidence, in order:
//
//   1. substrate/learn-quests/<character>.json  {"done": {"QST_ID_SCIMITAR_PROF": {...}}}
//      — gitignored (it names characters). Write one when a quest is seen through by hand.
//   2. a disciple run in the questbook (m59-questbook.mjs) whose probe got any answer from BELOW
//      the gate (disciple-quest.mjs PROBE_ANSWERS), for this agent, after this character existed.
//   3. the character already KNOWS an ability that only teachers behind this same quest teach —
//      it could not have bought that without the quest.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));
export const LEARN_QUEST_DIR = process.env.M59_LEARN_QUEST_DIR || here('../substrate/learn-quests');

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const fileName = character => `${String(character).replace(/[^A-Za-z0-9 _'-]/g, '_')}.json`;

/** substrate/learn-quests/<character>.json, or null. */
export function loadLearnQuestRecord(character, dir = LEARN_QUEST_DIR) {
  if (!character) return null;
  try { return JSON.parse(readFileSync(join(dir, fileName(character)), 'utf8')); } catch { return null; }
}

/** quest -> Set(ability name) for abilities EVERY teacher of which is behind that one quest. */
export function questExclusiveAbilities(merchants = []) {
  const byAbility = new Map();
  for (const m of merchants ?? []) {
    for (const t of m.teaches ?? []) {
      const name = norm(t.skill || t.spell);
      if (!name) continue;
      if (!byAbility.has(name)) byAbility.set(name, []);
      byAbility.get(name).push(t.learn_quest?.quest ?? null);
    }
  }
  const out = new Map();
  for (const [name, quests] of byAbility) {
    const q = quests[0];
    if (!q || !quests.every(x => x === q)) continue;
    if (!out.has(q)) out.set(q, new Set());
    out.get(q).add(name);
  }
  return out;
}

// Every probe answer from below the temple gate (disciple-quest.mjs PROBE_ANSWERS, disciple: true).
const BELOW_THE_GATE = new Set(['qualified', 'short_on_percentage', 'already_known', 'no_base', 'school_exhausted']);
const DISCIPLE_QUEST = { shalille: 'QST_ID_SHALILLE_DISCIPLE', kraanan: 'QST_ID_KRAANAN_DISCIPLE',
                         faren: 'QST_ID_FAREN_DISCIPLE', qor: 'QST_ID_QOR_DISCIPLE' };

/** Quests the questbook proves done for `agent`. `since` (ms) drops runs older than the character
 *  now behind that agent — the questbook is keyed by agent, and an agent can be rerolled. */
export function questsDoneInQuestbook(runs = [], { agent, since = null } = {}) {
  const done = new Map();
  for (const r of runs ?? []) {
    if (!r || r.agent !== agent) continue;
    const at = Date.parse(r.at);
    if (since != null && !(at >= since)) continue;
    const school = /^disciple-(\w+)$/.exec(String(r.quest ?? ''))?.[1];
    const quest = DISCIPLE_QUEST[school];
    if (!quest) continue;
    const answer = [r.probe_after, r.probe_before].find(v => BELOW_THE_GATE.has(v));
    if (answer) done.set(quest, `questbook ${r.id ?? r.quest}: the priestess answered "${answer}"`);
  }
  return done;
}

/** Every questbook run for a fleet (unreadable files skipped). */
export function loadQuestbookRuns(dir) {
  let files = [];
  try { files = readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  return files.map(f => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } })
    .filter(Boolean);
}

/** gate -> reason string when done, else null. */
export function questDoneJudge({ record = null, questbook = new Map(), known = [], exclusive = new Map() } = {}) {
  const knownNames = new Set((known ?? []).map(k => norm(typeof k === 'string' ? k : k?.name)));
  return gate => {
    const q = gate?.quest;
    if (!q) return 'no quest';
    const rec = record?.done?.[q];
    if (rec) return `recorded in learn-quests${rec.note ? `: ${rec.note}` : ''}`;
    if (questbook.has(q)) return questbook.get(q);
    const proof = [...(exclusive.get(q) ?? [])].find(n => knownNames.has(n));
    if (proof) return `already knows ${proof}, which only teachers behind ${q} teach`;
    return null;
  };
}

/** Split teachers into those who will offer it and those whose quest is not done. */
export function gateTeachers(teachers = [], judge = () => null) {
  const open = [], closed = [];
  for (const t of teachers ?? []) (!t.learn_quest || judge(t.learn_quest) ? open : closed).push(t);
  return { open, closed };
}

/** One sentence for a planned ability every teacher of which is behind an undone quest. */
export function questGateBlocker(closed = []) {
  const who = closed.map(t => `${t.name}${t.room != null ? ` (${t.room})` : ''} wants ${t.learn_quest.quest}` +
    `${t.learn_quest.source ? ` [${t.learn_quest.source}]` : ''}`);
  return `taught only after a teacher's own quest this character has no record of: ${who.join('; ')}` +
    ' — HasDoneLearnQuest, monster.kod:4455';
}
