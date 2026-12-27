#!/usr/bin/env node
// Offline tests for tools/m59-faction-ask.mjs — asking the court about faction standings.
//
// The vocabulary is checked against library.kod (every word a real trigger of its NPC, none a mood
// trigger or a quest phrase), the NPC table against the kod's rooms and squares, the earshot rule at
// its boundary, every gate of askVerdict by name, the word choice, the shared lock between two
// simulated keepers, every reply outcome, and the four local-policy rules for the fleet file.
// Writes only to a temp directory. The kod checks are skipped when there is no tree.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ASK_NPCS, TOWN_WORDS, LIEGE_WORDS, VOCABULARY, MOOD_TRIGGERS, QUEST_PHRASES, npcEntry, npcForRoom,
         wordAllowedAt, DEFAULT_FACTION_ASK, normalizeFactionAsk, fleetFactionAsk, effectiveFactionAsk,
         needsFrom, chooseWord, askVerdict, askPaths, reserveAsk, releaseAsk, inflightAt, readAskState,
         FactionAsker } from './m59-faction-ask.mjs';
import { foldIntel, readIntelRows, COUNCILORS } from './m59-faction-intel.mjs';

let n = 0;
const ok = (name, fn) => { try { fn(); n++; } catch (e) { e.message = `${name}: ${e.message}`; throw e; } };

const ROOT = process.env.M59_ROOT || 'C:/code/Meridian59';
const kodFile = rel => { const p = join(ROOT, 'kod', rel); return existsSync(p) ? readFileSync(p, 'latin1') : null; };
const library = kodFile('util/library.kod'), khd = kodFile('include/blakston.khd');

// ------------------------------------------------------------------ vocabulary against the kod
if (library) ok('every ask word is a real trigger of its NPC in library.kod', () => {
  const LT = new Map();
  for (const m of library.matchAll(/^\s*(LT_\w+)\s*=\s*"([^"]*)"/gm)) LT.set(m[1], m[2]);
  // Every Cons block for a class: [&cls, [ ...entries... ]]
  const blocks = cls => [...library.matchAll(new RegExp(`\\[\\s*&${cls}\\s*,\\s*\\[([\\s\\S]*?)\\]\\s*\\]\\s*,\\s*plSpeech[Ll]ib`, 'gi'))].map(m => m[1]);
  const entries = cls => blocks(cls).flatMap(b => [...b.matchAll(/\[\[([^\]]*)\]\s*,\s*([^,]+),\s*\[([^\]]*)\](?:\s*,\s*(\d+))?\s*\]/g)]
    .map(m => ({ words: m[1].split(',').map(s => LT.get(s.trim()) ?? s.trim()), action: m[3], key: m[4] ?? null })));
  for (const npc of ASK_NPCS.filter(x => x.kind === 'town')) {
    const es = entries(npc.cls);
    assert.ok(es.length, `${npc.cls} has speech entries`);
    for (const [fac, word] of Object.entries(TOWN_WORDS)) {
      const e = es.find(x => x.words.includes(word));
      assert.ok(e, `${npc.name} answers ${word}`);
      assert.match(e.action, new RegExp(`LIBACT_RUMOR_COURT_STATE\\s*,\\s*FACTION_${fac.toUpperCase()}`), `${npc.name} ${word} -> ${fac}`);
    }
    const moods = es.filter(x => x.key).flatMap(x => x.words.map(w => w.toLowerCase()));
    for (const m of moods) assert.ok(MOOD_TRIGGERS[npc.key].includes(m), `${npc.name}: kod mood trigger '${m}' is in MOOD_TRIGGERS`);
    for (const w of Object.values(TOWN_WORDS)) for (const m of moods) assert.ok(!w.toLowerCase().includes(m), `${w} contains mood trigger ${m}`);
  }
  const fac = entries('factions');
  for (const w of LIEGE_WORDS) assert.ok(fac.some(x => x.words.includes(w)), `the lieges answer ${w}`);
  for (const c of COUNCILORS) assert.match(fac.find(x => x.words.includes(c)).action, /LIBACT_COUNCILOR_REPORT/);
  const rebelMoods = entries('RebelLiege').filter(x => x.key).flatMap(x => x.words.map(w => w.toLowerCase()));
  assert.ok(rebelMoods.includes('duke') && rebelMoods.includes('princess'));
  for (const w of LIEGE_WORDS) for (const m of rebelMoods) assert.ok(!w.toLowerCase().includes(m), `${w} contains Jonas's mood trigger ${m}`);
  // The court entries for &towns are commented out: Neutral is never rumoured.
  assert.match(library, /%\s*\[\[LT_court\],LIBRES_NOT_NEWBIE/);
});

ok('no ask word contains a mood trigger or a quest phrase', () => {
  const all = [...Object.values(MOOD_TRIGGERS).flat(), ...QUEST_PHRASES];
  for (const w of VOCABULARY) for (const t of all) assert.ok(!w.toLowerCase().includes(t.toLowerCase()), `${w} ⊃ ${t}`);
  assert.ok(!VOCABULARY.some(w => /^(duke|princess)$/i.test(w)));
});

if (khd) ok('the NPC table matches the kod rooms and squares', () => {
  const rid = name => Number(new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(khd)?.[1]);
  const town = { paddock: ['object/active/holder/room/monsroom/objroom/tosinn.kod', 'TosInnKeeper', 'RID_TOS_INN'],
                 dfranco: ['object/active/holder/room/crnthrm/corinn.kod', 'CorNothInnKeeper', 'RID_COR_INN'],
                 ranerhoth: ['object/active/holder/room/marnrm/marion.kod', 'MarionElder', 'RID_MARION'],
                 yevitan: ['object/active/holder/room/jasperrm/jasbank.kod', 'JasperBanker', 'RID_JAS_BANK'] };
  for (const [key, [file, cls, R]] of Object.entries(town)) {
    const src = kodFile(file); if (!src) continue;
    const e = npcEntry(key);
    assert.equal(rid(R), e.room, `${key} room`);
    const m = new RegExp(`Create\\(&${cls}[^)]*\\),\\s*#new_row=(\\d+),#new_col=(\\d+)`).exec(src);
    assert.ok(m, `${cls} placement in ${file}`);
    assert.deepEqual([Number(m[1]), Number(m[2])], [e.row, e.col], `${key} square`);
  }
  const lieges = { duke: ['duke.kod', 'RID_DUKE3'], princess: ['princess.kod', 'RID_CASTLE2C'], jonas: ['rebel.kod', 'RID_JAS_BAR'] };
  for (const [key, [file, R]] of Object.entries(lieges)) {
    const src = kodFile(`object/active/holder/nomoveon/battler/monster/factions/${file}`); if (!src) continue;
    const e = npcEntry(key);
    assert.equal(rid(R), e.room);
    assert.match(src, new RegExp(`viHomeroom = ${R}`));
    assert.equal(Number(/viMyRow = (\d+)/.exec(src)[1]), e.row);
    assert.equal(Number(/viMyCol = (\d+)/i.exec(src)[1]), e.col);
  }
  assert.equal(rid('SAY_RADIUS'), 50);
});

// ------------------------------------------------------------------ the verdict
const yev = npcEntry('yevitan');
const base = (over = {}) => ({
  policy: { ...DEFAULT_FACTION_ASK, on: true, source: 'default' }, watching: false, running: true, stopping: false, parking: false,
  travelling: false, inert: null, busy: null, frozen: false, combat: false, live: true, self: true, room: 376, roomNoCombat: true,
  npc: yev, npcSeen: { col: 5, row: 8 }, me: { col: 5 + 7, row: 8 + 1 }, castHold: false, trance: false, trade: false,
  healthFrac: 1, landing: 0, pvpWindow: false, grudges: 0, strangers: 0, movementHeld: null, pinned: null,
  approachedThisVisit: false, rate: { ok: true }, choice: { word: 'Akardius', kind: 'power', target: 'duke' }, ...over });

ok('earshot: squared 50 is heard, 52 is not, unknown is refused', () => {
  assert.equal(askVerdict(base()).act, 'say');                                       // 7² + 1² = 50
  const far = askVerdict(base({ me: { col: 5 + 6, row: 8 + 4 } }));                  // 36 + 16 = 52
  assert.equal(far.act, 'approach');
  assert.deepEqual([far.target.col, far.target.row].every(Number.isFinite), true);
  assert.match(askVerdict(base({ me: { col: null, row: 8 } })).why, /unknown is not in earshot/);
});

ok('askVerdict names the first gate that fails', () => {
  const cases = [
    [{ policy: { ...DEFAULT_FACTION_ASK, on: false, source: 'env' } }, /off \(env\)/],
    [{ policy: { ...DEFAULT_FACTION_ASK, on: false, source: 'character' } }, /off \(character\)/],
    [{ watching: true }, /watching a person/],
    [{ running: false }, /not running/], [{ parking: true }, /not running/],
    [{ inert: 'DUM holds work, movement' }, /inert: DUM/],
    [{ socialHeld: 'lend:g1/a friend' }, /social faculty is held by lend:g1/],
    [{ travelling: true }, /journey/],
    [{ busy: 'buying' }, /busy: buying/], [{ frozen: true }, /frozen/], [{ combat: true }, /combat/],
    [{ live: false }, /not in the world/],
    [{ npc: null }, /not in a room where anyone answers/],
    [{ roomNoCombat: false }, /not NO_COMBAT/],
    [{ npcSeen: null }, /Yevitan is not in the room/],
    [{ castHold: true }, /cast/], [{ trance: true }, /trance/],
    [{ trade: true }, /trade/], [{ healthFrac: 0.4 }, /health/], [{ landing: 2 }, /landing/],
    [{ pvpWindow: true }, /player killed/], [{ grudges: 1 }, /grudge/],
    [{ strangers: 2 }, /not ours/],
    [{ choice: null }, /needs are met/],
    [{ rate: { ok: false, why: 'said a word 2s ago' } }, /2s ago/],
  ];
  for (const [over, re] of cases) {
    const v = askVerdict(base(over));
    assert.equal(v.act, 'none', JSON.stringify(over));
    assert.match(v.why, re, JSON.stringify(over));
  }
  assert.equal(askVerdict(base({ strangers: 2, policy: { ...DEFAULT_FACTION_ASK, on: true, strangers: 'ask' } })).act, 'say');
  const far = { me: { col: 5 + 6, row: 8 + 4 } };
  assert.match(askVerdict(base({ ...far, policy: { ...DEFAULT_FACTION_ASK, on: true, approach: false } })).why, /approach is off/);
  assert.match(askVerdict(base({ ...far, approachedThisVisit: true })).why, /already walked/);
  assert.match(askVerdict(base({ ...far, movementHeld: 'dum' })).why, /movement is held by dum/);
  assert.match(askVerdict(base({ ...far, socialHeld: 'rts:commander' })).why, /social faculty is held by rts/);   // before the walk-up, too
  assert.match(askVerdict(base({ ...far, pinned: 'lockdown posture' })).why, /pinned/);
  assert.match(askVerdict(base({ me: { col: 40, row: 8 } })).why, /35 squares away/);
});

// ------------------------------------------------------------------ policy
ok('policy precedence: env kill, then character, then fleet, then default on', () => {
  const fleetOff = normalizeFactionAsk({ enabled: false });
  assert.deepEqual(effectiveFactionAsk({ env: {} }), { on: true, source: 'default' });
  assert.deepEqual(effectiveFactionAsk({ env: { M59_FACTION_ASK: '0' }, character: true }), { on: false, source: 'env' });
  assert.deepEqual(effectiveFactionAsk({ env: {}, character: false }), { on: false, source: 'character' });
  assert.deepEqual(effectiveFactionAsk({ env: {}, character: true, fleet: fleetOff }), { on: true, source: 'character' });
  assert.deepEqual(effectiveFactionAsk({ env: {}, character: null, fleet: fleetOff }), { on: false, source: 'fleet' });
});

const dir = mkdtempSync(join(tmpdir(), 'faction-ask-'));
try {
  ok('the fleet file obeys the four local-policy rules', () => {
    const report = [];
    const absent = fleetFactionAsk('nofleet', { dir, report: m => report.push(m) });
    assert.equal(absent.exists, false); assert.equal(absent.policy.enabled, true); assert.equal(report.length, 0);
    writeFileSync(join(dir, 'faction-ask-broken.json'), '{ not json');
    const broken = fleetFactionAsk('broken', { dir, report: m => report.push(m) });
    assert.equal(broken.policy.enabled, true); assert.match(broken.problems[0], /will not parse/);
    writeFileSync(join(dir, 'faction-ask-t.json'), JSON.stringify({ _doc: 'x', enabled: 'yes', npc_gap_ms: 12000, bogus: 1,
      strangers: 'ask', rooms: [376, 999], needs: { power_votes: 5, nope: 1 }, word_gap_ms: { town: 9000 } }));
    const t = fleetFactionAsk('t', { dir, report: m => report.push(m) });
    assert.equal(t.policy.enabled, true);                                   // unusable value: default stands
    assert.ok(t.problems.some(p => /enabled: "yes" is not usable/.test(p)));
    assert.equal(t.policy.npc_gap_ms, 12000); assert.equal(t.policy.strangers, 'ask');
    assert.ok(t.problems.some(p => /bogus is not a faction_ask setting/.test(p)));   // unknown: reported, not applied
    assert.equal(t.policy.bogus, undefined);
    assert.deepEqual(t.policy.rooms, [376]);                                 // a list can only narrow
    assert.equal(t.policy.needs.power_votes, 5); assert.ok(t.problems.some(p => /needs.nope/.test(p)));
    assert.equal(t.policy.word_gap_ms.town, 9000); assert.equal(t.policy.word_gap_ms.liege, 5000);
    assert.ok(report.length >= 3);
    assert.equal(npcForRoom(52, { rooms: t.policy.rooms }), null);
    assert.equal(npcForRoom(376, { rooms: t.policy.rooms }).key, 'yevitan');
  });

  ok('the committed example parses with no problem', () => {
    const ex = JSON.parse(readFileSync(new URL('../substrate/faction-ask.example.json', import.meta.url), 'utf8'));
    assert.deepEqual(normalizeFactionAsk(ex).problems, []);
  });

  // ------------------------------------------------------------------ word choice
  const now = 10_000_000_000;
  const row = (type, extra, at) => ({ at, server: 'S', type, ...extra });
  const fullPower = at => ['duke', 'princess', 'rebel'].flatMap(f => [1, 2, 3].map(i => row('rumour', { faction: f, band: 2, utt: `${f}${i}` }, at + i * 10_000)));
  ok('chooseWord: town, liege, needs met, and a new epoch', () => {
    const empty = needsFrom(foldIntel([], { now }), DEFAULT_FACTION_ASK, { now });
    assert.deepEqual(chooseWord(yev, empty), { word: 'Akardius', kind: 'power', target: 'duke' });
    const some = needsFrom(foldIntel([row('rumour', { faction: 'duke', band: 3 }, now - 1000), row('rumour', { faction: 'princess', band: 3 }, now - 900)], { now }), DEFAULT_FACTION_ASK, { now });
    assert.equal(chooseWord(yev, some).word, 'Jonas');                       // the fewest current votes
    const duke = npcEntry('duke');
    assert.deepEqual(chooseWord(duke, empty), { word: 'Alzahakar', kind: 'council', target: 'Alzahakar' });
    const cons = COUNCILORS.map((c, i) => row('councilor', { councilor: c, faction: 'duke', strength: 'weak', source: 'liege' }, now - 5000 + i));
    const afterCensus = needsFrom(foldIntel(cons, { now }), DEFAULT_FACTION_ASK, { now });
    assert.equal(chooseWord(duke, afterCensus).word, 'members');
    const withMembers = needsFrom(foldIntel([...cons, row('membership', { faction: 'duke', bucket: 2, from: 'liege' }, now - 100)], { now }), DEFAULT_FACTION_ASK, { now });
    assert.equal(chooseWord(duke, withMembers), null);                       // not a member: no token
    assert.equal(chooseWord(duke, withMembers, { memberOf: 'duke' }).word, 'token');
    assert.equal(chooseWord(npcEntry('princess'), withMembers, { memberOf: 'duke' }).word, 'members');
    const membersAll = ['duke', 'princess', 'rebel'].map(f => row('membership', { faction: f, bucket: 1, from: 'town' }, now - 50));
    const met = needsFrom(foldIntel([...fullPower(now - 60_000), ...membersAll], { now }), DEFAULT_FACTION_ASK, { now });
    assert.equal(chooseWord(yev, met), null);
    const shifted = needsFrom(foldIntel([...fullPower(now - 60_000), ...membersAll, row('power_shift', {}, now - 10)], { now }), DEFAULT_FACTION_ASK, { now });
    assert.equal(chooseWord(yev, shifted)?.kind, 'power');                  // a new epoch reopens power asks
  });

  // ------------------------------------------------------------------ the shared lock
  ok('two keepers share one lock: in flight, gaps, caps, stale lock', () => {
    const p = askPaths(join(dir, 'shared'));
    const pol = { ...DEFAULT_FACTION_ASK, npc_gap_ms: 8000, npc_hour_cap: 3 };
    let t = now;
    assert.equal(reserveAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'a1', agent: 'tA', word: 'Akardius', now: t, pol }).ok, true);
    const b = reserveAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'b1', agent: 'tB', word: 'Jonas', now: t + 100, pol });
    assert.equal(b.ok, false); assert.match(b.why, /tA is already asking/);
    assert.ok(inflightAt(p, { room: 376, npcKey: 'yevitan', now: t + 100 }));
    releaseAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'a1' });
    assert.equal(inflightAt(p, { room: 376, npcKey: 'yevitan', now: t + 200 }), null);
    assert.match(reserveAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'b2', agent: 'tB', word: 'Jonas', now: t + 300, pol }).why, /npc_gap_ms/);
    assert.equal(reserveAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'b3', agent: 'tB', word: 'Jonas', now: t += 9000, pol }).ok, true);
    releaseAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'b3' });
    assert.equal(reserveAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'a2', agent: 'tA', word: 'Kateriina', now: t += 9000, pol }).ok, true);
    releaseAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'a2' });
    assert.match(reserveAsk(p, { room: 376, npcKey: 'yevitan', ask_id: 'a3', agent: 'tA', word: 'Jonas', now: t += 9000, pol }).why, /npc_hour_cap 3/);
    // an expired in-flight entry does not block
    assert.equal(reserveAsk(p, { room: 52, npcKey: 'paddock', ask_id: 'x', agent: 'tA', word: 'Jonas', now: t, pol }).ok, true);
    assert.equal(reserveAsk(p, { room: 52, npcKey: 'paddock', ask_id: 'y', agent: 'tB', word: 'Jonas', now: t + 60_000, pol }).ok, true);
    // a stale lock from a dead writer is broken; a live one is a skip, never a wait
    writeFileSync(p.lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: 0 }));
    const old = (Date.now() - 60_000) / 1000; utimesSync(p.lock, old, old);
    assert.equal(reserveAsk(p, { room: 852, npcKey: 'princess', ask_id: 'z', agent: 'tA', word: 'members', now: t, pol }).ok, true);
    writeFileSync(p.lock, JSON.stringify({ pid: process.pid, at: Date.now() }));
    const busy = reserveAsk(p, { room: 952, npcKey: 'duke', ask_id: 'w', agent: 'tA', word: 'members', now: t, pol });
    assert.match(busy.why, /lock is busy/);
    rmSync(p.lock, { force: true });
    assert.ok(readAskState(p).hour_by_npc.yevitan.length >= 3);
  });

  // ------------------------------------------------------------------ the reply
  const makeAsker = (agent, sub, extra = {}) => {
    const ctx = { server: 'S', character: agent.toUpperCase(), room: 376, selfId: 1 };
    let clock = now;
    const a = new FactionAsker({ agent, fleet: 't', dir: join(dir, sub), intelFile: join(dir, `${sub}.jsonl`), policyDir: dir,
      context: () => ctx, now: () => clock, report: () => {}, ...extra });
    return { a, ctx, tick: ms => { clock += ms; }, rows: () => readIntelRows({ file: join(dir, `${sub}.jsonl`), now: clock + 1 }) };
  };
  const RUMOUR = "I've heard that the Duke and his servants now just don't seem to have much influence with the Meridian Council.";
  const said = (name, text, speaker = 99) => ({ kind: 'said', name, text, speaker, at: now });
  const ask = (k, word = 'Akardius') => {
    const pol = k.a.policyFor(null);
    const r = k.a.reserve(yev, word, pol); assert.ok(r.ok, r.why);
    return k.a.begin({ npc: yev, word, kind: 'power', target: 'duke', ask_id: r.ask_id, in_earshot: true, pol });
  };

  ok('a reply is answered; a greeting before it does not matter', () => {
    const k = makeAsker('ta', 'r1');
    ask(k);
    assert.equal(k.a.observe(said('Yevitan', 'Welcome to the Royal Bank of Jasper.')), false);
    k.tick(300);
    assert.equal(k.a.observe(said('Yevitan', RUMOUR)), true);
    const rows = k.rows();
    assert.deepEqual(rows.map(r => r.type), ['ask', 'rumour', 'ask_result']);
    assert.equal(rows[1].via, 'ask'); assert.equal(rows[1].npc, 'Yevitan'); assert.equal(rows[1].room, 376);
    assert.equal(rows[1].band, 2); assert.equal(rows[1].character, 'TA'); assert.ok(rows[1].utt);
    assert.equal(rows[2].outcome, 'answered'); assert.equal(rows[2].latency_ms, 300); assert.equal(k.a.pending, null);
    assert.equal(inflightAt(k.a.paths, { room: 376, npcKey: 'yevitan', now }), null);
  });

  ok('a greeting only is unparsed with its text; nothing is no_answer; then a back-off', () => {
    const k = makeAsker('tb', 'r2');
    ask(k);
    k.a.observe(said('Yevitan', 'The bank is open.'));
    k.tick(5000); k.a.tick();
    let rows = k.rows();
    assert.equal(rows.at(-1).outcome, 'unparsed'); assert.equal(rows.at(-1).text, 'The bank is open.');
    assert.ok(!rows.some(r => r.type === 'rumour'));                      // no fact from silence
    k.tick(10_000);
    assert.match(k.a.rateCheck(yev, k.a.policyFor(null)).why, /backing off/);
    const k2 = makeAsker('tc', 'r3');
    ask(k2); k2.tick(4001); k2.a.tick();
    rows = k2.rows();
    assert.deepEqual(rows.map(r => r.type), ['ask', 'ask_result']); assert.equal(rows[1].outcome, 'no_answer');
  });

  ok('anonymous, left_room, and another NPC\'s line', () => {
    const k = makeAsker('td', 'r4');
    ask(k);
    k.a.observe({ kind: 'message', text: 'Yevitan looks at you with a peculiar expression, and does not respond.' });
    assert.equal(k.rows().at(-1).outcome, 'anonymous');
    const k2 = makeAsker('te', 'r5');
    ask(k2);
    k2.a.observe(said("D'Franco", RUMOUR));                                 // not the NPC we asked
    assert.ok(k2.a.pending);
    k2.ctx.room = 375; k2.a.tick();
    assert.equal(k2.rows().at(-1).outcome, 'left_room');
  });

  ok('an overheard line is recorded only when no fleet ask is in flight', () => {
    const shared = 'r6';
    const A = makeAsker('tf', shared), B = makeAsker('tg', shared);
    ask(A);
    assert.equal(B.a.observe(said('Yevitan', RUMOUR)), true);             // A writes it, B leaves it
    assert.equal(A.a.observe(said('Yevitan', RUMOUR)), true);
    let rows = A.rows();
    assert.equal(rows.filter(r => r.type === 'rumour').length, 1);
    assert.equal(rows.find(r => r.type === 'rumour').character, 'TF');
    assert.equal(B.a.observe(said('Yevitan', RUMOUR)), true);             // nothing in flight now
    rows = A.rows();
    const over = rows.filter(r => r.type === 'rumour' && r.via === 'overheard');
    assert.equal(over.length, 1); assert.equal(over[0].character, 'TG');
    assert.equal(B.a.observe(said('Yevitan', 'Good day.')), false);       // not a faction line
    assert.equal(B.a.observe(said('Somebody', RUMOUR)), false);           // not an answering NPC
  });

  ok('a word outside the vocabulary is refused; a fleetscript word is attributed', () => {
    assert.equal(wordAllowedAt(yev, 'duke'), false);
    assert.equal(wordAllowedAt(yev, 'members'), false);
    assert.equal(wordAllowedAt(npcEntry('duke'), 'Bei Naq'), true);
    const k = makeAsker('th', 'r7');
    assert.equal(k.a.noteOutgoing('hello'), null);
    assert.equal(k.a.noteOutgoing('members'), null);                       // Yevitan does not answer it
    const p = k.a.noteOutgoing('  akardius ');
    assert.equal(p.via, 'fleetscript'); assert.equal(p.word, 'Akardius');
    k.a.observe(said('Yevitan', RUMOUR));
    assert.equal(k.rows().find(r => r.type === 'rumour').via, 'fleetscript');
  });

  ok('a watcher or a killed keeper never asks, but still records', () => {
    const w = makeAsker('ti', 'r8', { canAsk: false });
    assert.equal(w.a.policyFor(true).on, false);
    const e = makeAsker('tj', 'r9', { env: { M59_FACTION_ASK: '0' } });
    assert.deepEqual([e.a.policyFor(true).on, e.a.policyFor(true).source], [false, 'env']);
    assert.equal(w.a.observe(said('Yevitan', RUMOUR)), true);
    assert.equal(w.rows().filter(r => r.via === 'overheard').length, 1);
  });

  ok('per-character word gap and hourly cap', () => {
    const k = makeAsker('tk', 'r10');
    const pol = { ...k.a.policyFor(null), character_hour_cap: 2 };
    ask(k); k.a.observe(said('Yevitan', RUMOUR));
    assert.match(k.a.rateCheck(yev, pol).why, /word_gap_ms.town/);
    k.tick(9000); assert.equal(k.a.rateCheck(yev, pol).ok, true);
    k.a.words.push(now + 9000);
    assert.match(k.a.rateCheck(yev, pol).why, /character_hour_cap 2/);
  });

  ok('the policy round trip is wired through broker, keeper and status', () => {
    const src = f => readFileSync(new URL(f, import.meta.url), 'utf8');
    const broker = src('./m59-broker.mjs');
    assert.match(broker, /faction_ask: \{ type: \['boolean', 'null'\]/);
    assert.match(broker, /p\.policy\.factionAsk = a\.faction_ask === null \? null : a\.faction_ask === true/);
    assert.match(src('./m59-autopilot.mjs'), /factionAsk: null,/);
    assert.match(src('./autopilot/status.mjs'), /faction_ask:/);
    assert.match(src('./m59-keeper-process.mjs'), /M59_FACTION_ASK/);
    assert.match(src('./m59-keeper-process.mjs'), /factionAsker\?\.noteOutgoing/);
  });

  // the keeper chore itself (SocialPart.factionAsk) on a fake body
  await (async () => {
    const { Autopilot } = await import('./m59-autopilot.mjs');
    const said = [], walks = [];
    const c = { selfId: 1, self: { col: 12, row: 9 }, me: { name: 'TZ' }, trade: null,
      room: { objects: new Map([[5, { id: 5, nameRsc: 'r5', col: 5, row: 8, flags: 0 }]]) }, rsc: new Map([['r5', 'Yevitan']]),
      vitals: () => ({ health: { value: 10, max: 10 } }), say: w => said.push(w) };
    const s = { name: 'tz', world: { room: { num: 376, flags: 2 } }, live: true, client: c, combat: { active: null },
      pacer: { holdUntil: 0, submit: async (k, fn) => fn() }, walkTo: async (col, row) => { walks.push([col, row]); } };
    const ctx = () => ({ server: 'S', character: 'TZ', room: s.world.room.num, selfId: 1 });
    s.factionAsker = new FactionAsker({ agent: 'tz', fleet: 'chorefleet', dir: join(dir, 'chore'), intelFile: join(dir, 'chore.jsonl'), policyDir: dir,
      context: ctx, report: () => {} });
    const keeper = { s, policy: { factionAsk: null }, running: true, stopping: false, parking: false, inert: null,
      busyStatus: () => null, threat: () => ({ landing: 0 }), note() {}, progress() {}, clearSurvivalJam() {} };
    // the REAL faculty logic, so a claim (which never sets inert) is what the chore sees
    for (const m of ['facultyOwner', 'facultyHeld', 'claimFaculties', 'releaseFaculties', 'facultyStatus'])
      keeper[m] = Autopilot.prototype[m].bind(keeper);
    const run = () => Autopilot.prototype.factionAsk.call(keeper, { throttle: false });
    assert.equal(await run(), false);
    assert.deepEqual(said, ['Akardius']);
    assert.equal(s.factionAsker.pending.word, 'Akardius');
    s.factionAsker.observe({ kind: 'said', name: 'Yevitan', speaker: 5, text: "I've heard that the Duke and his servants now are back to normal levels in their influence with the Meridian Council." });
    assert.equal(s.factionAsker.last.outcome, 'answered');
    // out of earshot: one walk this visit, then a named refusal
    c.self = { col: 20, row: 8 };
    s.factionAsker.lastWordAt = { town: 0, liege: 0 };
    assert.equal(await run(), true); assert.equal(walks.length, 1);
    assert.equal(await run(), false); assert.match(s.factionAsker.lastVerdict.why, /already walked/);
    keeper.policy.factionAsk = false;
    assert.equal(await run(), false); assert.match(s.factionAsker.status(false).why_not, /off \(character\)/);
    keeper.policy.factionAsk = null; c.self = { col: 6, row: 8 };
    c.room.objects.set(9, { id: 9, nameRsc: 'r9', col: 1, row: 1, flags: 0x04 });
    c.rsc.set('r9', 'Morpheus');
    await run();
    assert.match(s.factionAsker.lastVerdict.why, /1 player\(s\) here who are not ours/);
    // a lend borrower's claim (m59-lend.mjs CONTROL_FACULTIES) holds social without setting inert: the keeper is silent
    c.room.objects.delete(9);
    const claimed = keeper.claimFaculties({ faculties: ['work', 'movement', 'economy', 'social'], by: 'lend:g1/a friend' });
    assert.deepEqual(claimed.granted, ['work', 'movement', 'economy', 'social']);
    assert.equal(keeper.inert, null);
    const before = said.length, walksBefore = walks.length;
    assert.equal(await run(), false);
    assert.equal(said.length, before, 'no word said while another owner holds social');
    assert.match(s.factionAsker.lastVerdict.why, /social faculty is held by lend:g1\/a friend/);
    c.self = { col: 20, row: 8 }; s.factionAsker.lastWordAt = { town: 0, liege: 0 };
    assert.equal(await run(), false); assert.equal(walks.length, walksBefore, 'no walk-up while another owner holds social');
    assert.match(s.factionAsker.lastVerdict.why, /social faculty is held by/);
    keeper.releaseFaculties({ faculties: null });
    await run();
    assert.doesNotMatch(s.factionAsker.lastVerdict.why ?? '', /social faculty/);
    n++;
  })();
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`faction-ask: ${n} groups passed${library ? ' (vocabulary and table read from the kod)' : ' (no kod tree)'}`);
