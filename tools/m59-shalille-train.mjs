#!/usr/bin/env node
// TRAIN A SHAL'ILLE CASTER ON SOMEBODY WHO HURTS HIMSELF ON PURPOSE — AND THAT SOMEBODY MAY
// BE THE CASTER.
//
//   node tools/m59-shalille-train.mjs --healer hk1 --room 370                  # SOLO, plans only
//   node tools/m59-shalille-train.mjs --healer hk1 --room 370 --apply
//   node tools/m59-shalille-train.mjs --healer hk1 --patient t6 --room 370 --apply
//   node tools/m59-shalille-train.mjs --healer hk1 --patient t6 --apply --until-karma 50
//
// THE ENGINE, and it is the same in both shapes: an Amulet of Shadows. Putting it ON curses
// the wearer and does no damage; trying to take it OFF hurts him. Either way he becomes
// something to heal, and healing is the only thing that moves a Shal'ille spell's ability.
// `--mode curse` drills remove curse (level 2) and cannot hurt anybody; `--mode heal` drills
// the heal ladder — minor heal at level 1 and hospice at 3 — and is the one the
// health floors exist for, because the server refuses a heal on somebody with nothing to heal.
//
// TWO SHAPES, AND THE DIFFERENCE IS KARMA RATHER THAN TRAINING.
//
//   SOLO   (no --patient) the caster wears the amulet, pulls at it, and heals himself. Trains
//          the spell exactly as well as the pair, and needs no second body, no co-location
//          and no hand-over. IT CANNOT PUMP KARMA — see below.
//
//   PAIRED (--patient <agent>) a second character wears the amulet and hurts himself; the
//          caster heals him. Trains the spell AND moves the caster's karma, provided the
//          patient's karma is the higher of the two.
//
// WHY SOLO CANNOT EVER PUMP KARMA. Healing awards karma on the DIFFERENCE between the
// target's karma and the caster's. In solo the target IS the caster, so that difference is
// zero by construction — not because the partner was badly chosen or the run was unlucky.
// This file therefore refuses `--until-karma` in solo rather than accepting a threshold it
// could never reach, and its banner says which of the two things the run is buying.
//
// WHY SOLO IS USUALLY THE ONE YOU WANT ANYWAY. Every failure the paired rig suffered on
// 2026-09-10 came from the SECOND character rather than from the healing: a herb courier
// wedged 382->370 three times, a patient whose deaths and keeper restarts kept knocking the
// loop over, and two hand-overs that left a body inert with the symptom surfacing later as an
// unrelated call failing. Measured the same evening: solo carried hospice 62 -> 71 in an hour,
// roughly triple the paired rate, on one body that never left the inn.
//
// THE THREE THINGS THAT CAN GO WRONG, AND WHAT EACH ONE COSTS.
//
// 1. KILLING THE PATIENT. He is hurting himself on a timer and the healer is not always
//    able to answer — 25 mana buys eight minor heals and then nothing until he rests. So
//    the floor is checked BEFORE each self-harm and it is checked against the worst case,
//    not the current one: if the healer could not heal right now, the patient does not take
//    another hit. A dead farmer costs a point of maximum health for ever (m59-combat.md).
//    In SOLO the patient and the healer are one body, so this floor is also what stops the
//    caster killing himself — the same check, doing double duty.
//
// 2. THE PATIENT WALKING AWAY MID-LOOP. He is a farming character with `mode: farm`,
//    `hunt: [battered skeleton, zombie]` and an assigned room, and a DUM bot re-decides him
//    about every thirty seconds. `busy` will not stop either of them — it is broker-side
//    only, which this repository has already paid to learn. The only thing that holds him
//    is a commander lease on WORK and MOVEMENT, heartbeated for the whole run, and it is
//    released on the way out so he goes back to farming. In SOLO the lease is on the caster
//    himself, and it is just as necessary: a caster who is also a farming character is walked
//    off to his station by DUM mid-drill otherwise. What solo skips is the SECOND body.
//
// 3. THE HEALER DYING. He is a level-1 caster with twenty hit points. Nothing in this loop
//    hurts him — except in SOLO, where the amulet is his own — so the run refuses to start
//    anywhere the fleet fights and stops if his health moves in a way the amulet cannot
//    explain.
//
// IDENTITY, MORTALITY, SURVIVAL AND RECOVERY STAY WITH BOTH KEEPERS. The lease takes work,
// movement and economy and nothing else, so a patient held here still runs from something
// that wanders in — the protected-faculty rule, which is not this tool's to switch off.

import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { trainingLedger, codeIdentity } from './m59-training-ledger.mjs';
import { callerHeaders } from './m59-caller.mjs';

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const has = n => argv.includes(`--${n}`);
const die = (m, c = 1) => { console.error(m); process.exit(c); };

const HEALER = arg('healer') || die('--healer is required (the agent learning Shal’ille)');
// ONE UNIT OR TWO, AND THE DIFFERENCE IS KARMA — NOT WHETHER IT TRAINS.
//
// Omit `--patient` and the healer is his own patient: he pulls at the amulet himself and
// heals himself. That trains the spell exactly as well as the paired loop, and needs no
// second body, no co-location and no hand-over — worth saying plainly, because every failure
// the paired rig suffered on 2026-09-10 came from the SECOND character rather than from the
// healing. A herb courier wedged 382->370 three times, a patient whose deaths and keeper
// restarts kept knocking the loop over, and two hand-overs that left a body inert. Measured
// the same evening: solo took hospice 62 -> 71 in an hour, roughly triple the paired rate.
//
// WHAT SOLO CANNOT DO, EVER, IS PUMP KARMA. Healing awards karma in proportion to how much
// higher the TARGET's karma is than the caster's, and in solo the target IS the caster — the
// difference is zero by construction, not by bad luck or a badly chosen partner. So solo is
// a spell trainer and nothing else, and this file refuses to imply otherwise: `--until-karma`
// is rejected in solo rather than silently never being reached.
const PATIENT = arg('patient') || HEALER;
const SOLO = PATIENT === HEALER;
const ROOM = Number(arg('room') || 0) || null;
const APPLY = has('apply');
const UNTIL_KARMA = Number(arg('until-karma') || 0) || null;
if (SOLO && UNTIL_KARMA)
  die('--until-karma is meaningless in solo mode: the target is the caster, so the karma ' +
      'difference is always zero and the threshold could never be reached. Give a second ' +
      'character with --patient to pump karma, or drop --until-karma to train the spell.');
const MAX_CASTS = Number(arg('max-casts') || 200);
const EVERY_MS = Math.max(1500, Number(arg('every') || 3) * 1000);
// How long an outage (broker or keeper restart) may last before the run gives up, in minutes.
const PATIENCE_MS = Math.max(1, Number(arg('patience') || 15)) * 60_000;

// The patient never takes a hit below this much of his maximum. 0.6 leaves room for one
// amulet hit plus the gap before a heal lands, on a 60-health character.
const FLOOR = Math.min(0.95, Math.max(0.25, Number(arg('floor') || 0.6)));
// Below this the run STOPS rather than continuing to heal — something other than the
// amulet is hurting him, and this loop is not equipped to win that argument.
const ABORT = Math.min(FLOOR - 0.05, Number(arg('abort') || 0.35));

const BROKER = `http://127.0.0.1:${Number(arg('broker') || 8901)}/`;
const CURSED = /amulet of shadows/i;

// TWO MODES, AND THE FIRST ONE CANNOT KILL ANYBODY.
//
//   curse  the patient PUTS THE AMULET ON, which curses him and does no damage; the healer
//          casts remove curse; repeat. Nothing here can hurt the patient, so the whole
//          health-floor apparatus is inert - it stays armed anyway, because the room can
//          still hurt him and a floor that is only present in the dangerous mode is a floor
//          somebody removes.
//
//   heal   the patient TRIES TO TAKE IT OFF, which hurts him, and the healer heals. This is
//          the mode for practising hospice, and the one the floors exist for. It also needs
//          the patient to be BELOW full health before a heal will land at all - the server
//          refuses a heal on somebody who has nothing to heal.
//
// The operator's ladder runs curse first: remove curse is the level-2 spell whose ability
// unlocks the level-3 tier, and practising it costs one emerald and nine mana with no risk
// to a 60-health farmer at all.
const MODE = (arg('mode') || 'curse').toLowerCase();

// STOP THE MOMENT THE THING YOU ARE GRINDING FOR BECOMES BUYABLE.
//
// Practice has a cliff, not a slope: `PlayerCanLearn` is a threshold, so the ability point
// that crosses it is worth everything and the next hundred are worth nothing until the
// spell is actually bought. A loop that keeps grinding past the gate is burning reagents
// and an operator's evening to raise a number that has stopped mattering.
//
// So this polls the broker's own PlayerCanLearn reproduction — never a local guess at the
// formula, which is per-character and moves with RawIntellect — and exits cleanly when the
// named ability turns learnable. The exit is the signal: whatever is supervising this gets
// told by the process ending, rather than by having to poll it.
const STOP_WHEN = arg('stop-when-learnable') || null;

// STOP WHEN THIS ROOM HAS TAUGHT ALL IT WILL. Every improvement adds advancement points and a cast past
// ADVANCEMENT_LIMIT can never improve (player.kod CheckAdvancementPoints); a ROOM CHANGE takes two away
// (player.kod:1465, "give them a break on the botting imp cap"). The server says so only one refused
// improve in eight, in one of three sentences (player.kod:711-721) -- so the loop listens for any of them
// on the HEALER's tape and finishes cleanly, lease released, for the supervisor to send him on a journey.
// Operator, 2026-10-11: "train in place until receiving the 'you may not learn more' message (the one that
// gets fixed by travel!)". `--stop-file <path>` is the other clean exit: Windows cannot SIGINT a detached child.
const UNTIL_CAPPED = has('until-capped');
const CAP_RX = /practiced all you can in this location|training seems to have stagnated here|place holds no more lessons for you/i;
const STOP_FILE = arg('stop-file') || null;
let capCursor = null;
async function cappedNow() {
  const w = await call('wait_for_event', { agent: HEALER, kinds: ['message'], timeout_ms: 1,
    ...(capCursor != null ? { since: capCursor } : {}) }, 30_000).catch(() => null);
  if (w?.cursor !== undefined) capCursor = w.cursor;
  return (w?.events ?? []).some(e => CAP_RX.test(String(e?.text ?? '')));
}

async function learnable(name) {
  const r = await call('remaining_required_to_learn_new_skills', { agent: HEALER, name }, 45_000)
    .catch(() => null);
  const row = (r?.candidates ?? [])[0];
  if (!row) return { known: false };
  return { known: true, can: row.can_learn === true, need: row.need, have: row.have,
           gap: row.remaining_required };
}

let seq = 0;
async function call(tool, args = {}, timeoutMs = 45_000) {
  const r = await fetch(BROKER, {
    method: 'POST', headers: { 'content-type': 'application/json', ...callerHeaders('m59-shalille-train') },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'tools/call',
                           params: { name: tool, arguments: args } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json();
  if (j?.error) throw new Error(j.error.message ?? JSON.stringify(j.error));
  const t = j?.result?.content?.[0]?.text;
  if (typeof t !== 'string') return j?.result ?? null;
  if (t.startsWith('error:')) throw new Error(t.slice(7).trim());
  try { return JSON.parse(t); } catch { return t; }
}

// A KEEPER ACTION, because equipping an item is not a broker verb. Reached on the keeper's
// own port, which is DISCOVERED rather than computed: a port is not a name, and this
// repository has already had one broker read another fleet's keeper because the arithmetic
// happened to agree.
//
// THE WHOLE 9000s, AND THE CHARACTER AS WELL AS THE AGENT. This scanned 9011-9110 — one
// machine's band on one day — and on 2026-09-27 prod's keepers were on 9500-9560, so the run
// refused with "no keeper answered for t2" beside a keeper that was answering on 9512. And an
// agent handle is not unique across fleets: the shadow fleet has a `t2` too, on its own band,
// so a wider scan that matched the handle alone could command the wrong fleet's body. The
// character the BROKER holds for this agent is what makes the match.
async function findKeeper(agent) {
  const h = await (await fetch(`${BROKER}health`, { signal: AbortSignal.timeout(15_000) })).json().catch(() => ({}));
  const want = h?.session_characters?.[agent] ?? null;
  if (!want) return null;
  const ports = Array.from({ length: 1000 }, (_, i) => 9000 + i);
  for (const group of Array.from({ length: 10 }, (_, g) => ports.slice(g * 100, g * 100 + 100))) {
    const hits = await Promise.all(group.map(async p => {
      try {
        const r = await fetch(`http://127.0.0.1:${p}/health`, { signal: AbortSignal.timeout(1200) });
        const j = await r.json();
        return j?.agent === agent && j?.character === want
          ? { port: p, agent: j.agent, character: j.character, pid: j.pid } : null;
      } catch { return null; }
    }));
    const hit = hits.find(Boolean);
    if (hit) return hit;
  }
  return null;
}

// A WRITE TO A KEEPER MUST NAME ALL THREE PARTS OF ITS IDENTITY.
//
// `addressedToUs` (m59-keeper-process.mjs:1270) requires agent AND character AND
// keeper_pid, and refuses unless every one is present and the pid is its own. Sending only
// the agent produced the memorably useless refusal `this keeper is "t6", not "t6"` — the
// agent matched, and the OTHER TWO were missing, which the message does not say.
//
// The check exists because a broker that lost a keeper's port will guess one and command
// whoever answers; the pid is the part that makes a guess fail. So this passes the identity
// the keeper reported about ITSELF, never one computed here.
async function keeperAct(k, action, args = {}, timeoutMs = 20_000) {
  const r = await fetch(`http://127.0.0.1:${k.port}/action`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-m59-agent': k.agent,
      'x-m59-character': k.character,
      'x-m59-keeper-pid': String(k.pid),
    },
    // `name` and `args`, NOT `action` plus inline fields. The keeper reads `ask.name` and
    // `ask.args` (m59-keeper-process.mjs:1398), and anything else arrives as
    // `unknown action: ` with an empty name — which says nothing about which key was wrong.
    body: JSON.stringify({ agent: k.agent, character: k.character, keeper_pid: k.pid,
                           name: action, args }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return await r.json().catch(() => ({}));
}

const pct = v => (v?.max > 0 ? v.value / v.max : null);

// A SLOW KEEPER IS NOT A MISSING CHARACTER.
//
// A keeper mid-fight answers `keeper state refresh failed; cached snapshot is 4778ms old`
// or simply times out, and the first version of this treated either as fatal. Beaker is a
// farming character being pulled off a fight, so that is the NORMAL state at the moment the
// loop starts, not an exception. Two tries with a longer window, and only then give up.
async function read(agent, tries = 2) {
  let s = null;
  for (let i = 0; i < tries; i++) {
    s = await call('status', { agent }, 45_000).catch(e => ({ _err: e.message }));
    if (!s?._err) break;
    if (i + 1 < tries) await new Promise(r => setTimeout(r, 3000));
  }
  if (s?._err) return { ok: false, why: s._err };
  return {
    ok: true,
    room: Number(s?.where?.num ?? NaN),
    roomName: s?.where?.name ?? '',
    health: pct(s?.vitals?.health), hp: s?.vitals?.health,
    mana: s?.vitals?.mana, karma: s?.karma?.value ?? null,
    vigor: Number(s?.vigor?.value ?? s?.vitals?.vigor?.value ?? NaN),
    spells: (s?.spells ?? []).map(x => String(x.name ?? x).toLowerCase()),
    busy: String(s?.job?.busy ?? ''),
  };
}

// THE INVENTORY TOOL RETURNS TWO DIFFERENT SHAPES AND BOTH ARE REAL.
//
// A keeper-backed character answers `{items: [...]}`; one the broker holds directly answers
// a BARE ARRAY. Reading only `.items` gave `herbs 0  emerald 0` for a character standing
// there with 249 herbs and 178 emeralds — and because the loop stops when it runs out of
// reagents, that reads as "supply exhausted" rather than "I looked in the wrong place".
//
// Third time tonight: `status.hp` vs `status.vitals.health`, `where.room_id` vs
// `where.num`, and now this. The rule this repository keeps re-learning is that a field's
// ABSENCE means "ask somewhere else", never "the answer is zero".
async function packOf(agent) {
  const inv = await call('inventory', { agent }, 30_000).catch(() => null);
  if (Array.isArray(inv)) return inv;
  if (Array.isArray(inv?.items)) return inv.items;
  if (Array.isArray(inv?.inventory)) return inv.inventory;
  return [];
}
const countOf = (items, rx) => items.filter(i => rx.test(i.name || ''))
  .reduce((n, i) => n + (i.amount || 1), 0);

// WHICH HEAL TO CAST. Cheapest that fits the situation and the mana, because the pool is
// the rate limiter and a wasted 10-mana cast is three minor heals that did not happen.
// PRACTISE AT THE HIGHEST LEVEL YOU KNOW, NOT THE CHEAPEST SPELL YOU HAVE.
//
// This is the thing that decides whether the loop is worth running at all, and the obvious
// version gets it backwards. `PlayerCanLearn` gates a level-N spell on the combined ability
// percentage of the best THREE abilities at level N-1 — so what unlocks hospice (level 3) is
// practice of LEVEL 2 spells. Loial measured at need 101, have 60: forty-one points short,
// with karma already past its gate at 32/30.
//
// Minor heal is level 1. Casting it is nearly free and raises an ability that no longer
// gates anything — an hour of it moves the karma and leaves the ladder exactly where it was.
// So the list is ordered by LEVEL DESCENDING, and the cheapest-that-fits rule applies only
// among spells of the same level.
//
// Reagent costs are per cast and he is carrying 178 emeralds and 250 herbs, so the binding
// constraint is mana (25) and not supply: two level-2 casts per pool, then a rest.
const HEALS = [
  // Holy touch is a TouchAttackSpell, not a heal (holytch.kod). Never use it
  // to answer damage from the amulet; practice its enchantment separately.
  // level 3, once he has it: practising THIS is what unlocks forces of light
  { name: 'hospice', level: 3, mana: 10, reagent: /herb/i, need: 3 },
  // level 1 — the fallback, and only when nothing better is affordable
  { name: 'minor heal', level: 1, mana: 3, reagent: /herb/i, need: 1 },
].sort((x, y) => y.level - x.level);
const CURE = { name: 'remove curse', level: 2, mana: 9, reagent: /emerald/i, need: 1 };

function chooseSpell({ healer, patientCursed, pack }) {
  const mana = healer.mana?.value ?? 0;
  // REMOVE CURSE IS THE CURSE MODE'S SPELL, NOT THE HEAL MODE'S.
  //
  // Offering it in heal mode deadlocks the loop and looks like it is working: the amulet
  // goes on, the patient is cursed, remove curse strips it, the amulet goes on again — and
  // the patient never takes a single point of damage, so the heal being practised is never
  // castable. Eight rounds of "ok" and zero hospice. The two modes want opposite things
  // from the same amulet: curse mode wants him wearing it, heal mode wants him pulling
  // at it.
  if (MODE === 'curse' && patientCursed && healer.spells.includes('remove curse') &&
      mana >= CURE.mana && countOf(pack, CURE.reagent) >= CURE.need) return CURE;
  const hurt = (healer.patientHealth ?? 1) < 1;
  if (!hurt) return null;
  // HEALS is level-descending, so the first affordable entry is the most useful practice
  // rather than the cheapest cast.
  for (const h of HEALS) {
    if (!healer.spells.includes(h.name)) continue;
    if (mana < h.mana) continue;
    if (countOf(pack, h.reagent) < h.need) continue;
    return h;
  }
  return null;
}

// ------------------------------------------------------------------ preflight

const healer0 = await read(HEALER);
const patient0 = await read(PATIENT);
if (!healer0.ok) die(`healer ${HEALER}: ${healer0.why}`);
if (!patient0.ok) die(`patient ${PATIENT}: ${patient0.why}`);

const pack0 = await packOf(HEALER);
const ppack0 = await packOf(PATIENT);
const amulet = ppack0.find(i => CURSED.test(i.name || ''));

console.log(`healer   ${HEALER}  room ${healer0.room} ${healer0.roomName}`);
console.log(`         karma ${healer0.karma}  mana ${healer0.mana?.value}/${healer0.mana?.max}  hp ${healer0.hp?.value}/${healer0.hp?.max}`);
console.log(`         spells: ${healer0.spells.join(', ')}`);
console.log(`         herbs ${countOf(pack0, /herb/i)}  emerald ${countOf(pack0, /emerald/i)}`);
console.log(SOLO
  ? `patient  ${PATIENT} (SOLO — he is his own patient)`
  : `patient  ${PATIENT}  room ${patient0.room} ${patient0.roomName}`);
console.log(SOLO
  ? '         trains the spell; earns NO karma — the target is the caster, so the difference is zero'
  : `         trains the spell AND pumps karma while the patient's karma is the higher`);
console.log(`         karma ${patient0.karma}  hp ${patient0.hp?.value}/${patient0.hp?.max}`);
console.log(`         amulet: ${amulet ? `#${amulet.id} ${amulet.name}` : 'NOT IN HIS PACK'}`);
console.log(`floors   patient never takes a hit below ${Math.round(FLOOR * 100)}%; run aborts below ${Math.round(ABORT * 100)}%`);

const problems = [];
if (MODE === 'curse' && !healer0.spells.includes(CURE.name))
  problems.push(`${HEALER} must learn remove curse before starting the curse drill`);
if (!amulet) problems.push(`${PATIENT} is not carrying an Amulet of Shadows — the loop has no engine`);
if (!healer0.spells.some(s => HEALS.some(h => h.name === s) || s === CURE.name))
  problems.push(`${HEALER} knows none of: ${[...HEALS.map(h => h.name), CURE.name].join(', ')}`);
// BRINGING THEM TOGETHER IS PART OF THE JOB, not a precondition to complain about. Without
// --gather the run still refuses, because walking two characters across a live server is a
// thing the caller should have to ask for rather than get by surprise.
const GATHER = has('gather');
if (!GATHER) {
  if (ROOM && healer0.room !== ROOM) problems.push(`${HEALER} is in ${healer0.room}, not ${ROOM} (pass --gather to walk them)`);
  // Both vacuous in solo: one body is always in the same room as itself.
  if (!SOLO && ROOM && patient0.room !== ROOM) problems.push(`${PATIENT} is in ${patient0.room}, not ${ROOM} (pass --gather to walk them)`);
  if (!SOLO && healer0.room !== patient0.room)
    problems.push(`they are in different rooms (${healer0.room} vs ${patient0.room}) — a heal needs the same room`);
}
// PAIRED MODE ONLY. Karma is awarded on the DIFFERENCE between the target's and the
// caster's, so a low-karma patient makes a poor pump — but in solo that difference is zero
// by construction and complaining about it would be refusing a character for being himself.
// Solo is a spell trainer; it never claimed the karma.
if (!SOLO && (patient0.karma ?? 0) < 30)
  problems.push(`${PATIENT} karma is ${patient0.karma}; healing a LOW-karma character is not the pump`);
if (!SOLO && (patient0.karma ?? 0) <= (healer0.karma ?? 0))
  console.log(`  note: ${PATIENT} karma ${patient0.karma} is not above ${HEALER}'s ${healer0.karma}, ` +
              `so this run trains the spell but will not move karma`);
for (const p of problems) console.log(`  ! ${p}`);

if (problems.length) die('\nrefusing: fix the above.', 2);
if (!APPLY) { console.log('\n(plan only — pass --apply to run it)'); process.exit(0); }

// ------------------------------------------------------------------ hold the patient

// `let`, NOT `const`: A KEEPER RESTART CHANGES THE PID AND OFTEN THE PORT, and a keeper refuses
// any write that names a pid other than its own. So a run that found its keepers once and kept
// them for ever died at the first keeper restart. refreshKeepers() is called whenever a keeper
// write fails and after the broker comes back from an outage (operator, 2026-09-27: "set up the
// shalille trainings to survive restarts of the dum/keeper").
let kport = await findKeeper(PATIENT);
// The healer needs one too, only so he can be told to STAND before a cast.
let healerKeeper = await findKeeper(HEALER);
async function refreshKeepers() {
  const k = await findKeeper(PATIENT).catch(() => null);
  if (k) kport = k;
  healerKeeper = SOLO ? kport : ((await findKeeper(HEALER).catch(() => null)) ?? healerKeeper);
  return !!k;
}
// A keeper write that fails is retried ONCE against a freshly found keeper.
async function keeperDo(which, action, args = {}, timeoutMs = 20_000) {
  const k = which === 'patient' ? kport : healerKeeper;
  const r = k ? await keeperAct(k, action, args, timeoutMs).catch(e => ({ error: e.message })) : { error: 'no keeper' };
  if (!r?.error && r?.ok !== false) return r;
  await refreshKeepers();
  const k2 = which === 'patient' ? kport : healerKeeper;
  return k2 ? keeperAct(k2, action, args, timeoutMs).catch(e => ({ error: e.message })) : r;
}
if (!kport) die(`no keeper answered for ${PATIENT} — the amulet is toggled through its keeper`);
console.log(`\npatient keeper on ${kport.port} (pid ${kport.pid}, ${kport.character})`);

const health = await (await fetch(`${BROKER}health`)).json();
const owner = `shalille-train:${process.pid}`;
// WHO AND WHERE, FROM THE BROKER THAT HOLDS THEM. This used to name the patient 'Beaker' and
// the server <prod-server>:5959 outright, so it could lease exactly one character on exactly
// one fleet — the one it was written for. The lease is pinned to the exact roster character
// and game endpoint, so both have to be the broker's own answer for this agent, never a guess.
const CHARACTER = health.session_characters?.[PATIENT] ?? kport.character ?? null;
const ENDPOINT = health.session_game_servers?.[PATIENT] ?? health.game_server ?? null;
if (!CHARACTER || !ENDPOINT?.host || !ENDPOINT?.port)
  die(`the broker does not report a character and game server for ${PATIENT} — cannot lease it`);
// `let`: the lease is pinned to the BROKER'S PID, and a broker restart changes it, so every
// heartbeat after one fails. refreshPin() re-reads /health and the next claim uses the new pid.
let pin = { fleet: health.fleet, broker_pid: health.pid,
            server_host: ENDPOINT.host, server_port: Number(ENDPOINT.port) };
async function refreshPin() {
  const h = await (await fetch(`${BROKER}health`, { signal: AbortSignal.timeout(15_000) })).json().catch(() => null);
  if (!h?.pid) return false;
  pin = { ...pin, fleet: h.fleet, broker_pid: h.pid };
  return true;
}
async function selfObjectId() {
  const h = await (await fetch(`${BROKER}health`, { signal: AbortSignal.timeout(15_000) })).json();
  const id = Number(h?.session_object_ids?.[HEALER]);
  return Number.isInteger(id) && id > 0 ? id : null;
}
let lease = null;
// ON ITS OWN TIMER, NOT THE LOOP'S. The heartbeat used to fire every third round, and a round
// is two status reads plus a cast that can wait forty seconds on the keeper — so the lease
// ("commander lease expired", measured 2026-09-27) ran out between beats. The broker caps a
// commander lease at 30 s (lease_ms 5000-30000), so no per-round cadence can keep up with a
// slow round; a timer beating every 10 s beside the loop can, whatever the loop is waiting on.
const LEASE_MS = 30_000, BEAT_MS = 10_000;
let beating = false;
const beatTimer = setInterval(() => {
  if (beating) return;
  beating = true;
  heartbeat().catch(() => {}).finally(() => { beating = false; });
}, BEAT_MS);
beatTimer.unref?.();
async function beatIfDue() {}     // the timer does it; kept so the loop reads the same
const leasedAgents = () => [{ agent: PATIENT, character: CHARACTER }];
async function claim() {
  const out = await call('commander_lease', {
    action: 'acquire', ...pin,
    agents: leasedAgents(), owner, lease_ms: LEASE_MS,
  }, 30_000).catch(e => ({ error: e.message }));
  // THE TOKEN, NOT THE ID. The acquire reply carries BOTH: `lease_id` is the lease's public
  // name (the one "already held by lease <id>" prints) and `lease_token` is the secret every
  // heartbeat and release must present. This read `lease_id` first — a comment here called it
  // "what commander_lease actually returns" — so every heartbeat answered "unknown commander
  // lease token", measured 2026-09-27, and the caster was unheld thirty seconds into every run.
  lease = out?.lease_token ?? out?.token ?? null;
  return out;
}
async function heartbeat() {
  if (lease) {
    // THE AGENT LIST IS ECHOED ON EVERY CALL. The broker refuses a heartbeat or release whose
    // `agents` do not exactly match the acquire ("commander agents do not exactly match the
    // leased roster set"), and this sent none — so every heartbeat since this file was written
    // failed, and the lease quietly lapsed thirty seconds into every run.
    const r = await call('commander_lease', { action: 'heartbeat', ...pin, agents: leasedAgents(), lease_token: lease, owner, lease_ms: LEASE_MS }, 20_000)
      .catch(e => { lease = null; return { error: e.message }; });
    // A HEARTBEAT CAN SUCCEED AND STILL DROP US. The broker answers a heartbeat whose keeper did
    // not confirm every faculty by releasing that agent and returning normally, with the reason in
    // the row's `blocked_reason` — so "no exception" is not "still held". Read the row.
    const row = [...(r?.agents ?? []), ...(r?.outcomes ?? [])].find(x => x?.agent === PATIENT);
    if (r?.error || row?.granted === false) {
      console.log(`  heartbeat lost the lease: ${r?.error ?? row?.blocked_reason ?? JSON.stringify(r).slice(0, 200)}`);
      lease = null;
    }
  }
  // A LOST LEASE IS RE-TAKEN, NOT MOURNED. It is lost when the broker restarts (new pid, and
  // the lease table starts empty) or when a heartbeat is late; either way the answer is the
  // same — a fresh pin and a fresh claim — and without it the caster is unheld for the rest of
  // a run that may last hours.
  if (!lease && await refreshPin()) {
    await claim();
    if (lease) console.log('  lease re-taken');
  }
}
async function release() {
  if (!lease) return;
  await call('commander_lease', { action: 'release', ...pin, agents: leasedAgents(), lease_token: lease, owner }, 20_000).catch(() => {});
  lease = null;
}

const claimed = await claim();
console.log(`lease    ${lease ? 'held' : 'NOT HELD — ' + JSON.stringify(claimed).slice(0, 160)}`);
if (!lease)
  console.log('  WARNING: without a lease the DUM bot re-decides him in about 30s and he walks back to farming.');

// ---------------------------------------------------------------- gather

if (GATHER && ROOM) {
  console.log(`gathering both into room ${ROOM}`);
  const sent = new Set();
  for (let i = 0; i < 60; i++) {
    await beatIfDue();
    const h2 = await read(HEALER), p2 = await read(PATIENT);
    if (h2.room === ROOM && p2.room === ROOM) { console.log('  both there'); break; }
    for (const [ag, st] of [[HEALER, h2], [PATIENT, p2]]) {
      if (st.room === ROOM) { sent.delete(ag); continue; }
      // TRAVEL IS ISSUED ONCE. Re-issuing into a journey already running is one of the
      // three silent failures that broke m59-outfit.mjs; a journey takes minutes and this
      // loop ticks in seconds.
      if (sent.has(ag)) continue;
      await call('travel', { agent: ag, to: ROOM, background: true }, 25_000).catch(() => {});
      sent.add(ag);
      console.log(`  ${ag}: walking from ${st.room} to ${ROOM}`);
    }
    await new Promise(r => setTimeout(r, 15_000));
  }
  const h3 = await read(HEALER), p3 = await read(PATIENT);
  if (h3.room !== p3.room) {
    console.log(`could not get them together (${h3.room} vs ${p3.room}) — not starting the loop`);
    await release(); process.exit(1);
  }
  console.log(`both in room ${h3.room} ${h3.roomName}`);
}

let stop = false;
const finish = async (why) => {
  if (stop) return; stop = true;
  console.log(`\nstopping: ${why}`);
  // Stop the beat FIRST: a heartbeat that finds no lease re-takes one, which would put the
  // hold straight back on a character this is releasing.
  clearInterval(beatTimer);
  await release();
  console.log('lease released — he goes back to farming.');
  process.exit(0);
};
process.on('SIGINT', () => { finish('interrupted').catch(() => process.exit(1)); });

// ------------------------------------------------------------------ the loop

let casts = 0, hits = 0, hb = 0, misses = 0, landed = 0, apartFor = 0, outageSince = 0;
// THE TRAINING LEDGER (m59-training-ledger.mjs): one `cast` record per heal, success or fizzle read
// off the reagent. The run id comes from m59-keep-training.mjs when it started us, so these records
// land inside its run_start/run_end; run alone, this opens its own run. Never fatal.
let pendingCast = null;
const training = await trainingLedger({ agent: HEALER, run: process.env.M59_TRAINING_RUN || null,
  code: codeIdentity(fileURLToPath(import.meta.url)), health }).catch(() => null);
const startKarma = healer0.karma;

if (UNTIL_CAPPED) await cappedNow();   // the cursor starts NOW: a cap line from before this run is not this room's
for (let round = 1; !stop && casts < MAX_CASTS; round++) {
  await beatIfDue();

  const h = await read(HEALER);
  const p = await read(PATIENT);
  // VIGOR IS THE MANA CLOCK, AND RESTING STOPS AT 80. An inky cap is +50; eaten under 150 so it
  // never overshoots 200 (where `eat` refuses). This loop HOLDS the healer, so the keeper's own
  // eating (at <=150 since 097d456) never runs for him — measured 2026-09-27, Statler at 78 vigor
  // carrying 20 caps through a paired run. Measured on the drill: ~103 s a round -> ~68 s with caps.
  if (h.ok && Number.isFinite(h.vigor) && h.vigor < 150 && round % 3 === 1) {
    const pack = await packOf(HEALER);
    if (countOf(pack, /inky/i) > 0) {
      const r = await call('act', { agent: HEALER, verb: 'eat', target: 'Inky-cap mushroom' }, 30_000).catch(e => ({ error: e.message }));
      console.log(`  healer ate an inky cap at vigor ${h.vigor}${r?.error ? ' — ' + r.error : ''}`);
    }
  }
  if (!h.ok || !p.ok) {
    // Tolerate a bad read; give up only if it keeps happening. A keeper that is briefly
    // unreadable is the ordinary state of a character being pulled off a fight.
    //
    // AND A BROKER OR KEEPER RESTART IS MINUTES, NOT SECONDS. This used to give up after five
    // consecutive bad rounds — about fifteen seconds — which is shorter than any restart, so
    // every fleet deploy ended the run. It now waits on a CLOCK (--patience minutes, default
    // 15), backing off, and on recovery re-finds the keepers and re-takes the lease.
    if (!misses) outageSince = Date.now();
    misses++;
    const waitedS = Math.round((Date.now() - outageSince) / 1000);
    console.log(`[${round}] unreadable (${waitedS}s of ${PATIENCE_MS / 1000}s): ${h.why ?? p.why}`);
    if (Date.now() - outageSince > PATIENCE_MS) { await finish(`unreadable for ${waitedS}s`); break; }
    await new Promise(r2 => setTimeout(r2, Math.min(30_000, EVERY_MS * misses)));
    continue;
  }
  if (misses) {
    console.log(`  back after ${Math.round((Date.now() - outageSince) / 1000)}s — re-finding keepers and the lease`);
    await refreshKeepers();
    lease = null;                                  // a restarted broker forgot it anyway
    await heartbeat();
  }
  misses = 0;

  // Every twentieth round: cheap enough to be invisible against a loop that rests between
  // casts, frequent enough that the gate is never crossed by more than a minute.
  if (STOP_WHEN && round % 20 === 0) {
    const g = await learnable(STOP_WHEN);
    if (g.known) {
      console.log(`    gate ${STOP_WHEN}: have ${g.have}/${g.need}, gap ${g.gap}`);
      if (g.can) { await finish(`${STOP_WHEN} IS NOW LEARNABLE — buy it before grinding further`); break; }
    }
  }
  if (UNTIL_CAPPED && await cappedNow())
    { await finish('CAPPED HERE — this room has taught all it will; a change of scenery resets it'); break; }
  if (STOP_FILE) {
    const fs = await import('node:fs');
    if (fs.existsSync(STOP_FILE)) { try { fs.unlinkSync(STOP_FILE); } catch {} await finish('stop file'); break; }
  }
  if (UNTIL_KARMA && (h.karma ?? 0) >= UNTIL_KARMA)
    { await finish(`healer reached karma ${h.karma} (target ${UNTIL_KARMA})`); break; }
  if (p.health != null && p.health < ABORT)
    { await finish(`PATIENT AT ${Math.round(p.health * 100)}% — below the abort floor`); break; }
  // A ROOM MISMATCH IS A THING TO FIX, NOT A REASON TO STOP.
  //
  // This ended the run the moment the two were apart, and it fired on a character that was
  // ALREADY WALKING BACK on its own — `last_action: "walk to The Limping Toad Inn", ok:
  // true`. Twenty-three hospice casts in, at 4am, because something nudged Loial out of the
  // inn for six minutes. An overnight loop has to survive that: the fleet is shared, other
  // drivers exist, and a character being briefly elsewhere is the ordinary weather here.
  //
  // So: say it, walk him back if nothing already is, and carry on. Only give up if they
  // stay apart — `apartFor` counts consecutive rounds, and twenty of them (about two
  // minutes) means something is holding them apart rather than a journey in flight.
  if (h.room !== p.room) {
    apartFor++;
    const busy = /^walk to /i.test(h.busy);
    if (apartFor >= 20) { await finish(`apart for ${apartFor} rounds (${h.room} vs ${p.room})`); break; }
    if (!busy && apartFor % 5 === 1) {
      await call('travel', { agent: HEALER, to: ROOM ?? p.room, background: true }, 25_000).catch(() => {});
      console.log(`[${round}] apart (${h.room} vs ${p.room}) — walking the healer back`);
    } else {
      console.log(`[${round}] apart (${h.room} vs ${p.room}), round ${apartFor}/20 — waiting`);
    }
    await new Promise(r2 => setTimeout(r2, EVERY_MS));
    continue;
  }
  apartFor = 0;

  const hpack = await packOf(HEALER);
  // THE TRAINING LEDGER'S VERDICT ON LAST ROUND'S CAST: a success consumes its reagent, a failed
  // roll consumes none (spell.kod:1255), so the reagent count this round is the answer. Only
  // recorded when both counts were read — an unreadable pack is `unknown`, never a fizzle.
  if (pendingCast) {
    const now = countOf(hpack, pendingCast.reagent);
    const outcome = !hpack.length || pendingCast.before == null ? 'unknown'
      : now < pendingCast.before ? 'success' : 'fizzle';
    await training?.record({ kind: 'cast', spell: pendingCast.spell, school: "Shal'ille",
                             target: SOLO ? 'self' : PATIENT, outcome }).catch(() => {});
    pendingCast = null;
  }
  const ppack = await packOf(PATIENT);
  const am = ppack.find(i => CURSED.test(i.name || ''));
  const wearing = (await call('equipment', { agent: PATIENT }, 20_000).catch(() => null))
    ?.equipped?.some(e => CURSED.test(e.name || '')) ?? false;

  // 1. HEAL FIRST, ALWAYS. The patient is only allowed to hurt himself when there is
  //    nothing left to put right — so a round can never end with him damaged and the
  //    healer idle, which is the state that turns into a death.
  const spell = chooseSpell({
    healer: { ...h, patientHealth: p.health, spells: h.spells },
    patientCursed: wearing, pack: hpack,
  });
  if (spell) {
    // TARGET BY CHARACTER NAME, NOT AGENT HANDLE. `cast` resolves a target against what is
    // in the room, and the room contains "Beaker" — never "t6". Passing the agent gave
    // `nothing here matches "t6"`, which is the same identifier confusion m59-agent-name.mjs
    // exists for, one layer out: the fleet page prints both and only one is a thing that
    // exists in the world.
    // STAND UP FIRST. `rest_up` SITS HIM DOWN, and a seated character cannot cast - the
    // keeper's own equip handler stands before using an item for exactly this reason. This
    // loop rests whenever it runs dry, so from the first rest onward every cast was a
    // silent no-op: `cast: true`, no error, and `mana_spent: 0`.
    if (healerKeeper) await keeperDo('healer', 'stand').catch(() => {});
    // CAST THROUGH THE KEEPER, NOT THE BROKER TOOL.
    //
    // For a keeper-backed character the broker holds a SNAPSHOT rather than a live client,
    // so its `cast` reports `cast: true` and sends nothing — and computes `mana_spent` by
    // diffing two reads of the same stale snapshot, which is why it also says 0. The keeper
    // owns the socket, so the keeper is what can actually cast.
    //
    // Verified 2026-09-09: identical call, broker path 140 emeralds -> 140, keeper path
    // 140 -> 139.
    // IN SOLO THE TARGET IS THE CASTER, AND A CASTER'S OWN NAME DOES NOT RESOLVE: measured on
    // prod 2026-09-19, `target: "Camilla"` from Camilla answered "nothing here matches", and
    // `target: "me"` resolved to a STRANGER and reported success. What works is the numeric
    // object id — read fresh every cast, because ids are renumbered on every server save.
    const target = SOLO
      ? (await selfObjectId().catch(() => null)) ?? kport.character
      : kport.character;
    const r = healerKeeper
      ? await keeperDo('healer', 'cast', { spell: spell.name, target }, 40_000)
          .catch(e => ({ error: e.message }))
      : await call('cast', { agent: HEALER, spell: spell.name, target }, 40_000)
          .catch(e => ({ error: e.message }));
    casts++;
    if (r?.error) await training?.record({ kind: 'cast', spell: spell.name, school: "Shal'ille",
                                            target: SOLO ? 'self' : PATIENT, outcome: 'refused', why: r.error }).catch(() => {});
    else pendingCast = { spell: spell.name, reagent: spell.reagent, before: hpack.length ? countOf(hpack, spell.reagent) : null };
    // A CAST THAT SPENT NO MANA DID NOT HAPPEN. The broker says so in the reply and I was
    // not reading it: `what_the_mana_says` is "NOTHING was spent - the cast did not happen
    // at all". Counting those as successes is how a loop reports three hundred casts and
    // moves an ability by nothing.
    // THE KEEPER'S REPLY CARRIES NO mana_spent, so success is measured the way it was
    // proved: by the REAGENT LEAVING THE PACK. That is the harder evidence anyway — it is
    // what settled whether any of this was working at all.
    // WHAT COUNTS AS A REAL CAST, measured rather than asserted — but measured on the right
    // thing. The keeper's reply carries no `mana_spent`, and diffing the pack immediately
    // after the send races the server's own update, so both of those report a false NO-OP on
    // a cast that plainly worked (mana falling 21 -> 18 -> 15 and the ability climbing while
    // the log said nothing happened).
    //
    // The keeper echoes `targets`, and a non-empty target list with no error means the
    // packet went out with everything the server needs. The HARD evidence stays the gate
    // poll every twentieth round, which reads the ability itself — so this line is a
    // progress report and that one is the proof.
    const spent = Number(r?.mana_spent ?? 0);
    const aimed = Array.isArray(r?.targets) ? r.targets.length : 0;
    const real = !r?.error && (spent > 0 || aimed > 0);
    if (real) landed++;
    console.log(`[${round}] cast ${spell.name} -> ` +
      (r?.error ? 'FAILED ' + String(r.error).slice(0, 70)
        : real ? `ok (aimed at ${aimed} target)`
        : `NO-OP, 0 mana - ${String(r?.what_the_mana_says ?? '').slice(0, 60)}`) +
      `  (patient ${p.hp?.value}/${p.hp?.max}, healer mana ${h.mana?.value}, karma ${h.karma})`);
    await new Promise(r2 => setTimeout(r2, EVERY_MS));
    continue;
  }

  // 2. NOTHING TO HEAL. Either he is whole, or we cannot answer — and those are different.
  const mana = h.mana?.value ?? 0;
  // THE CHEAPEST SPELL THAT IS ANY USE RIGHT NOW, not the cheapest one he knows.
  //
  // With the patient CURSED the only spell that does anything is remove curse (9). Comparing
  // against the global cheapest (minor heal, 3) left him sitting at 5 mana "not dry" and
  // unable to act, waiting for natural regeneration instead of resting for it — a stall that
  // reads as working, on a loop meant to run for hours.
  const usable = wearing
    ? [CURE]
    : HEALS.filter(x => h.spells.includes(x.name));
  const cheapest = usable.length ? Math.min(...usable.map(x => x.mana)) : CURE.mana;
  if (mana < cheapest) {
    console.log(`[${round}] healer is dry (${mana} mana) — resting, patient holds at ${p.hp?.value}/${p.hp?.max}`);
    await call('rest_up', { agent: HEALER }, 60_000).catch(() => {});
    await new Promise(r2 => setTimeout(r2, EVERY_MS));
    continue;
  }
  if (countOf(hpack, /herb/i) < 1 && countOf(hpack, /emerald/i) < 1)
    { await finish('healer is out of both herbs and emeralds'); break; }

  // 3. ONLY NOW does the patient take a hit, and only above the floor.
  if (p.health != null && p.health < FLOOR) {
    console.log(`[${round}] patient at ${Math.round(p.health * 100)}% — under the floor, waiting rather than hitting him again`);
    await new Promise(r2 => setTimeout(r2, EVERY_MS));
    continue;
  }
  if (!am) { await finish('the amulet left the patient’s pack'); break; }

  // IN CURSE MODE THE AMULET ONLY EVER GOES ON. Taking it off is what does the damage,
  // and this mode has no reason to accept that risk: a cursed patient is already a
  // castable target for remove curse.
  if (MODE === 'curse' && wearing) {
    console.log(`[${round}] patient is cursed and the healer cannot cast — waiting rather than hurting him`);
    await new Promise(r2 => setTimeout(r2, EVERY_MS));
    continue;
  }
  const act = wearing ? 'unuse' : 'equip';
  const r = await keeperDo('patient', act, { id: am.id });
  hits++;
  console.log(`[${round}] patient ${act === 'equip' ? 'puts the amulet ON' : 'tries to take it OFF'}` +
    ` -> ${r?.error ? 'FAILED ' + String(r.error).slice(0, 60) : (r?.serverSaid ?? 'sent')}`);
  await new Promise(r2 => setTimeout(r2, EVERY_MS));
}

const end = await read(HEALER);
console.log(`\n${casts} cast(s), ${hits} amulet toggle(s). karma ${startKarma} -> ${end.karma}`);
await finish(casts >= MAX_CASTS ? `reached --max-casts ${MAX_CASTS}` : 'done');
