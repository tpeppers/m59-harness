#!/usr/bin/env node
// Offline tests for tools/m59-faction-intel.mjs and the /faction board (m59-faction-page.mjs):
// every overheard sentence parses to the right observation, the log folds duplicates, the power
// estimate follows parlia.kod's arithmetic, the benefit table matches its Effects Part, and the
// page renders with its tab. Writes only to a temp directory.
//
// When an M59_ROOT (or C:/code/Meridian59) tree is present, the sentences are checked against
// the kod resources they were copied from, so a reworded server fails here.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseFactionLine, recordIntel, noteFactionLine, readIntelRows, foldIntel, estimatePower,
         powerBand, powerContribution, benefitValue, BENEFITS, MEMBERSHIP_BUCKETS, seatOfToken, uttKey, membershipFactor,
         bandPoints, inferStandings, IntelTail, COUNCILORS } from './m59-faction-intel.mjs';
import { factionReport, renderFaction } from './m59-faction-page.mjs';
import { TABS } from './m59-page-chrome.mjs';
import { isDashboardOnlyPath } from './m59-dashboard-route.mjs';

let n = 0;
const ok = (name, fn) => { try { fn(); n++; } catch (e) { e.message = `${name}: ${e.message}`; throw e; } };

const ROOT = process.env.M59_ROOT || 'C:/code/Meridian59';
const kod = f => { const p = join(ROOT, 'kod', f); return existsSync(p) ? readFileSync(p, 'latin1') : null; };
const parl = kod('util/parlia.kod'), flag = kod('object/active/flag.kod'), token = kod('object/item/passitem/token.kod'),
      council = kod('object/active/holder/nomoveon/battler/monster/council.kod');

if (parl) ok('the sentences are the kod\'s', () => {
  for (const s of ['sense a shift in the balance of power at the Royal Court', 'wield unsurpassable influence',
    'completely lack any influence', "I've heard that the Duke and his servants now",
    'Techniques learned from %s help guide your attack', 'If %s were more favored, your spells would have more power'])
    assert.ok(parl.includes(s), s);
  if (flag) assert.ok(flag.includes('who has successfully claimed %s%s in the name of %s!'));
  if (token) assert.ok(token.includes('who has returned %s%s to the Meridian Council.'));
  if (council) assert.ok(council.includes('I will pay more attention to the matters which concern the Duke.'));
  assert.match(parl, /piBalanceFactor = 25/);
});

ok('broadcasts parse, and keep no player name', () => {
  const f = parseFactionLine('~IAll hail Bob, who has successfully claimed the Bleak Pass in the name of Princess Kateriina!');
  assert.deepEqual(f, { type: 'flag', place: 'the Bleak Pass', holder: 'princess' });
  assert.equal(parseFactionLine('All hail X, who has successfully claimed a hill in the name of the rebel forces!').holder, 'rebel');
  assert.equal(parseFactionLine('Al has bravely staked a claim to the Bleak Pass in the name of Duke Akardius!').faction, 'duke');
  assert.deepEqual(parseFactionLine('~IAll hail Al who has returned the jade cat token to the Meridian Council.~n'),
    { type: 'token_returned', token: 'jade cat token' });
  assert.equal(parseFactionLine('~IYou sense a shift in the balance of power at the Royal Court.').type, 'power_shift');
  assert.ok(!JSON.stringify(f).includes('Bob'));
});

ok('councilors, rumours and personal hints', () => {
  assert.deepEqual(parseFactionLine('Thank you. You have done me a great service. Al I will look upon rebellion as a sign of good change.',
    { speaker: 'Councilor Cylill' }), { type: 'councilor', councilor: 'Cylill', faction: 'rebel', source: 'thanks' });
  assert.deepEqual(parseFactionLine('Bei Naq is suspected to be a dedicated believer in our desires.'),
    { type: 'councilor', councilor: 'Bei Naq', faction: 'princess', strength: 'dedicated', source: 'liege' });
  assert.deepEqual(parseFactionLine("I've heard that the Duke and his servants now show considerable influence in the decisions of the Meridian Council."),
    { type: 'rumour', faction: 'duke', band: 4 });
  assert.deepEqual(parseFactionLine("The rumors about Jonas say his rebels just don't seem to have much influence with the Meridian Council"),
    { type: 'rumour', faction: 'rebel', band: 2 });
  assert.deepEqual(parseFactionLine("~ITechniques learned from Jonas D'Accor help guide your attack."),
    { type: 'bonus', kind: 'hit', up: true, faction: 'rebel' });
  assert.deepEqual(parseFactionLine('~IIf Princess Kateriina were more favored, your spells would have more power.'),
    { type: 'bonus', kind: 'spell', up: false, faction: 'princess' });
  assert.equal(parseFactionLine('You killed the orc.'), null);
});

ok('the power bands follow FigurePowerFromCount', () => {
  // balance = 2000 * 25% = 500
  assert.deepEqual([1000, 750, 500, 250, 249].map(p => powerBand(p)), [5, 4, 3, 2, 1]);
  assert.equal(powerContribution(0), -10);
  assert.equal(powerContribution(500), 100);
  assert.equal(powerContribution(1000), 150);
  assert.equal(powerContribution(5000), 150);
});

ok('benefits follow the Effects Part', () => {
  const by = k => BENEFITS.find(b => b.kind === k);
  assert.equal(benefitValue(by('hit'), 'duke'), null);                       // Duke and Princess get no to-hit
  assert.deepEqual(benefitValue(by('hit'), 'rebel', { contribution: 150 }), { value: 150, max: 150 });
  assert.deepEqual(benefitValue(by('vigor'), 'duke', { contribution: 100 }), { value: 30, max: 45 });
  assert.deepEqual(benefitValue(by('defense'), 'princess', { contribution: -10 }), { value: -20, max: 300 });
  assert.deepEqual(benefitValue(by('defense'), 'neutral', { contribution: -10 }), { value: 0, max: 75 });   // never negative
  assert.deepEqual(benefitValue(by('spell'), 'duke', { intriguing: false }), { value: 3, max: 3, flat: true });
  assert.equal(benefitValue(by('damage'), 'rebel').value, 2);
  // parlia.kod GetFactionSpellPowerBonus returns 0 for FACTION_REBEL in every school (2026-12-09: this table said
  // 'every school'); the learn bonus is theirs on skills, so it stays.
  assert.equal(benefitValue(by('spell'), 'rebel'), null);
  assert.equal(benefitValue(by('spell'), 'rebel', { intriguing: false }), null);   // not even the flat 3
  assert.deepEqual(benefitValue(by('learn'), 'rebel', { contribution: 100 }), { value: 10, max: 15 });
});

const dir = mkdtempSync(join(tmpdir(), 'faction-intel-'));
try {
  const file = join(dir, 'intel.jsonl');
  ok('the log folds duplicates and keeps servers apart', () => {
    const S = '1.2.3.4:5959', t0 = 1_000_000;
    for (let i = 0; i < 3; i++)       // three keepers hear one broadcast
      noteFactionLine({ text: 'All hail A, who has successfully claimed the Bleak Pass in the name of Duke Akardius!', at: t0 + i }, { file, server: S, character: `c${i}` });
    noteFactionLine({ text: 'All hail A, who has successfully claimed the Bleak Pass in the name of the rebel forces!', at: t0 + 10 }, { file, server: S });
    noteFactionLine({ text: 'All hail A, who has successfully claimed Elsewhere in the name of the rebel forces!', at: t0 }, { file, server: 'other:1' });
    noteFactionLine({ text: '~IYou sense a shift in the balance of power at the Royal Court.', at: t0 }, { file, server: S, character: 'c1' });
    noteFactionLine({ text: '~IYou sense a shift in the balance of power at the Royal Court.', at: t0 + 5 }, { file, server: S, character: 'c2' });
    recordIntel({ type: 'rank', army: 'the ducal army', title: 'a great warrior' }, { file, agent: 't5', at: t0 });
    // a bonus hint is throttled per character and kind
    noteFactionLine({ text: '~IDuke Akardius\'s guidance helps you retain some of your vigor.', at: t0 }, { file, server: S, character: 'Kermit' });
    noteFactionLine({ text: '~IDuke Akardius\'s guidance helps you retain some of your vigor.', at: t0 + 1000 }, { file, server: S, character: 'Kermit' });
    const st = foldIntel(readIntelRows({ file, server: S, now: t0 + 20 }));
    assert.deepEqual(Object.keys(st.flags), ['the Bleak Pass']);
    assert.equal(st.flags['the Bleak Pass'].holder, 'rebel');                // the later claim wins
    assert.equal(st.shifts.length, 1);
    assert.equal(st.ranks.t5.title, 'a great warrior');
    assert.equal(st.bonuses.Kermit.vigor.up, 1);
    const est = estimatePower(st);
    assert.equal(est.seen_flags, 1);
    assert.deepEqual(est.factions.rebel.territory, [27, 1000]);              // 1/36 seen; all 36 at most
    assert.deepEqual(est.factions.duke.territory, [0, 972]);
  });

  ok('the board renders the fleet, the estimate and its tab', () => {
    const statusDir = join(dir, 'status'); mkdirSync(statusDir);
    writeFileSync(join(statusDir, 'Kermit.json'), JSON.stringify({ character: 'Kermit', faction: 'duke', soldier: true,
      observed_at: 1_000_000, loyalty: { warned_at: 900_000, served_at: 950_000 } }));
    const characters = [{ agent: 't5', character: 'Kermit' }, { agent: 't6', character: 'Gonzo' }];
    const r = factionReport({ characters, statusDir, intelFile: file, server: '1.2.3.4:5959', now: 1_000_100 });
    assert.equal(r.counts.duke, 1); assert.equal(r.counts.unknown, 1); assert.equal(r.soldiers, 1);
    const k = r.people.find(p => p.character === 'Kermit');
    assert.deepEqual(k.kills_to_max, { min: 1, max: 2 });                     // great warrior: rank 7 or 8
    assert.ok(k.benefits.some(b => b.kind === 'vigor') && !k.benefits.some(b => b.kind === 'hit'));
    assert.equal(r.people.find(p => p.character === 'Gonzo').benefits.length, 0);
    const html = renderFaction({ report: r });
    assert.match(html, /<h1>Factions<\/h1>/);
    assert.match(html, /href="\/faction" class="on"/);
    assert.match(html, /Kermit/); assert.match(html, /a great warrior/); assert.match(html, /the Bleak Pass/);
    assert.ok(TABS.some(t => t.key === 'faction' && t.href === '/faction'));
    assert.ok(isDashboardOnlyPath('/faction'));
  });

  ok('an empty log is an empty estimate, not a crash', () => {
    const r = factionReport({ characters: [], statusDir: join(dir, 'none'), intelFile: join(dir, 'none.jsonl') });
    assert.equal(r.rows, 0);
    assert.equal(r.power.unseen_flags, 36);
    assert.match(renderFaction({ report: r }), /No claim heard yet/);
  });
} finally { rmSync(dir, { recursive: true, force: true }); }

// ------------------------------------------------------------------ asked-for answers (m59-faction-ask.mjs)
const tokngame = kod('util/factgame/tokngame.kod');
if (parl) ok('the court\'s answers are the kod\'s', () => {
  for (const s of ['parliament_Duke_name = "Duke Akardius"', 'parliament_Princess_name = "Princess Kateriina"',
    'parliament_Rebel_name = "Jonas D\'Accor"', 'parliament_rumor_number = "Ah, followers of %s are %s"',
    'parliament_liege_number = "mine"', ...Object.values(MEMBERSHIP_BUCKETS).map(b => `"${b}.`),
    'someone on the Meridian Council is accepting favors from a faction in exchange for his vote. Oh, scandal!'])
    assert.ok(parl.includes(s), s);
  if (tokngame) for (const s of ['Under suspicion of accepting favors in exchange for votes, Councilman %s%s undertakes a pilgrimage',
    "I'm sorry, but I'll only tell members of my faction information on the rumored whereabouts of tokens.",
    'Our spy network reports %s%s was last seen near %s. See if thou canst bring it to me, or return it.',
    'Our spy network indicates that all the tokens are safely in the presence of their Councilor.',
    'I heard a rumor that %s%s had teleported away from its Councilor again, and was seen near %s. Hopefully'])
    assert.ok(tokngame.includes(s), s);
  assert.match(kod('include/blakston.khd') ?? 'COURT_STATE_WRONG_CHANCE = 10 TOKEN_LOCATION_WRONG_CHANCE = 15', /COURT_STATE_WRONG_CHANCE = 10[\s\S]*TOKEN_LOCATION_WRONG_CHANCE = 15/);
});

ok('membership, tokens, refusals, scandal and filler parse', () => {
  assert.deepEqual(parseFactionLine("Ah, followers of Jonas D'Accor are an incredibly large and unruly group.", { speaker: 'Yevitan' }),
    { type: 'membership', faction: 'rebel', bucket: 5, from: 'town' });
  assert.deepEqual(parseFactionLine('Ah, followers of mine are few but get much direct instruction.', { speaker: 'Princess Kateriina' }),
    { type: 'membership', faction: 'princess', bucket: 1, from: 'liege' });
  assert.deepEqual(parseFactionLine('Our spy network reports the demon skull token was last seen near the Ruins of Castle Victoria. See if thou canst bring it to me, or return it.', { speaker: 'Duke Akardius' }),
    { type: 'token_rumour', token: 'demon skull token', seat: 'Drechx', place: 'the Ruins of Castle Victoria', source: 'liege', wrong_chance: 15 });
  const town = parseFactionLine('I heard a rumor that a crystal sphere token had teleported away from its Councilor again, and was seen near the Bleak Pass. Hopefully someone is even now on their way to return it, but maybe some fiendish monster has picked it up!');
  assert.equal(town.source, 'town'); assert.equal(town.seat, 'Esseldi'); assert.equal(town.place, 'the Bleak Pass');
  assert.deepEqual(parseFactionLine('Our spy network indicates that all the tokens are safely in the presence of their Councilor.', { speaker: "Jonas D'Accor" }),
    { type: 'token_none', source: 'liege', faction: 'rebel' });
  assert.deepEqual(parseFactionLine("I'm sorry, but I'll only tell members of my faction information on the rumored whereabouts of tokens.", { speaker: 'Duke Akardius' }),
    { type: 'refused', reason: 'token_secret', faction: 'duke' });
  assert.deepEqual(parseFactionLine("~IUnder suspicion of accepting favors in exchange for votes, Councilman Cylill undertakes a pilgrimage to Shal'ille's temple for purification of his thoughts."),
    { type: 'scandal', councilor: 'Cylill' });
  assert.deepEqual(parseFactionLine('There are rumors that someone on the Meridian Council is accepting favors from a faction in exchange for his vote. Oh, scandal!'),
    { type: 'rumour_filler' });
  assert.equal(parseFactionLine('Ah, followers of %s are %s'), null);                 // an unresolved resource is not a fact
  assert.equal(parseFactionLine('Ah, followers of mine are small but growing in power.', { speaker: 'Somebody' }), null);
  assert.equal(seatOfToken('the jade cat token'), 'Cylill');
});

ok('the fold: one sentence from many keepers is one vote; majority, epoch, staleness', () => {
  const S = 'S', t0 = 5_000_000;
  const rumour = (band, at, extra = {}) => ({ at, server: S, type: 'rumour', faction: 'duke', band, npc: 'Yevitan', room: 376, ...extra,
    utt: extra.utt ?? uttKey({ server: S, room: extra.room ?? 376, npc: extra.npc ?? 'Yevitan', text: `band ${band} ${extra.k ?? ''}` }) });
  const three = [rumour(4, t0, { character: 'a' }), rumour(4, t0 + 500, { character: 'b' }), rumour(4, t0 + 2900, { character: 'c' })];
  assert.equal(foldIntel(three, { now: t0 + 10_000 }).power.duke.n, 1);
  const two = [rumour(4, t0), rumour(4, t0 + 4000)];
  assert.equal(foldIntel(two, { now: t0 + 10_000 }).power.duke.n, 2);
  const otherNpc = [rumour(4, t0), rumour(4, t0 + 100, { npc: "D'Franco", room: 153 })];
  assert.equal(foldIntel(otherNpc, { now: t0 + 10_000 }).power.duke.n, 2);
  const votes = [rumour(4, t0, { k: 1 }), rumour(4, t0 + 10, { k: 2 }), rumour(2, t0 + 20, { k: 3 })];
  const st = foldIntel(votes, { now: t0 + 60_000 });
  assert.deepEqual([st.power.duke.majority, st.power.duke.agree, st.power.duke.n, st.power.duke.enough], [4, 2, 3, true]);
  assert.equal(st.power.duke.newest.npc, 'Yevitan');
  const shifted = foldIntel([...votes, { at: t0 + 100, server: S, type: 'power_shift' }], { now: t0 + 60_000 });
  assert.deepEqual([shifted.power.duke.majority, shifted.power.duke.stale], [null, true]);
  assert.match(shifted.power.duke.stale_reason, /power shift/);
  assert.equal(foldIntel(votes, { now: t0 + 7 * 3600_000 }).power.duke.stale, true);   // aged out
  // token_returned invalidates only its own councilor; a scandal makes him neutral and weak
  const cons = [{ at: t0, type: 'councilor', councilor: 'Cylill', faction: 'duke', strength: 'strong', source: 'liege' },
                { at: t0, type: 'councilor', councilor: 'Drechx', faction: 'duke', strength: 'weak', source: 'liege' },
                { at: t0 + 10, type: 'token_returned', token: 'jade cat token' },
                { at: t0 + 20, type: 'scandal', councilor: 'Drechx' }];
  const c = foldIntel(cons, { now: t0 + 100 }).councilors;
  assert.match(c.Cylill.stale_reason, /jade cat token/);
  assert.deepEqual([c.Drechx.faction, c.Drechx.strength, c.Drechx.stale_reason], ['neutral', 'weak', null]);
  // membership: M ranges, and a liege's count beats a town one that came soon after
  const mem = foldIntel([{ at: t0, type: 'membership', faction: 'duke', bucket: 3, from: 'liege' },
                         { at: t0 + 60_000, type: 'membership', faction: 'duke', bucket: 1, from: 'town' }], { now: t0 + 61_000 });
  assert.deepEqual([mem.membership.duke.bucket, mem.membership.duke.M], [3, [50, 100]]);
  assert.deepEqual([1, 2, 3, 4, 5].map(b => membershipFactor(b)), [[100, 100], [100, 100], [50, 100], [25, 50], [25, 25]]);
  assert.deepEqual(membershipFactor(5, { tiny: true }), [100, 100]);                 // b < 3: no penalty at all
  // the asks: by outcome, by room, and the unparsed sentences
  const asks = foldIntel([{ at: t0, type: 'ask_result', outcome: 'answered', room: 376 },
                          { at: t0 + 1, type: 'ask_result', outcome: 'unparsed', room: 376, text: 'Hm?', npc: 'Yevitan' },
                          { at: t0 - 25 * 3600_000, type: 'ask_result', outcome: 'no_answer', room: 52 }], { now: t0 + 2 }).asks;
  assert.deepEqual([asks.day, asks.by_outcome, asks.by_room['376'].unparsed, asks.unparsed[0].text], [2, { answered: 1, unparsed: 1 }, 1, 'Hm?']);
});

ok('the bands and inferStandings at the corners', () => {
  assert.deepEqual([5, 4, 3, 2, 1].map(b => bandPoints(b)), [[1000, 2000], [750, 999], [500, 749], [250, 499], [0, 249]]);
  for (const b of [1, 2, 3, 4, 5]) { const [lo, hi] = bandPoints(b); assert.equal(powerBand(lo), b); assert.equal(powerBand(hi), b); }
  const t0 = 1_000_000;
  const rows = [1, 2, 3].map(i => ({ at: t0 + i, type: 'rumour', faction: 'duke', band: 2, utt: `u${i}` }));
  const st = foldIntel(rows, { now: t0 + 10 });
  const inf = inferStandings(st, estimatePower(st), { now: t0 + 10 });
  const d = inf.factions.duke;
  assert.deepEqual([d.band, d.points, d.A], [2, [250, 499], [powerContribution(250), powerContribution(499)]]);
  assert.deepEqual(d.A, [45, 99]);
  assert.deepEqual(d.M, [25, 100]); assert.equal(d.members_known, false);
  const vig = d.benefits.find(b => b.kind === 'vigor');
  assert.deepEqual([vig.low, vig.high], [Math.floor(30 * 45 * 25 / 10000), Math.floor(30 * 99 * 100 / 10000)]);
  assert.equal(inf.factions.neutral.never_rumoured, true); assert.equal(inf.factions.neutral.band, null);
  // a fresh census makes the council half exact
  const census = COUNCILORS.map((c, i) => ({ at: t0, type: 'councilor', councilor: c, faction: i < 2 ? 'duke' : 'neutral', strength: 'weak', source: 'liege' }));
  const st2 = foldIntel([...rows, ...census, { at: t0, type: 'membership', faction: 'duke', bucket: 2, from: 'liege' }], { now: t0 + 10 });
  const d2 = inferStandings(st2, estimatePower(st2), { now: t0 + 10 }).factions.duke;
  assert.deepEqual([d2.census, d2.council_points, d2.points], [true, [400, 400], [400, 499]]);
  assert.deepEqual(d2.flags_implied, [0, 4]); assert.deepEqual(d2.M, [100, 100]);
  // a band that disagrees with the claims heard is reported, and the server's band wins
  const st3 = foldIntel([...[1, 2, 3].map(i => ({ at: t0 + i, type: 'rumour', faction: 'rebel', band: 1, utt: `r${i}` })), ...census.map(c => ({ ...c, faction: 'rebel' }))], { now: t0 + 10 });
  const r3 = inferStandings(st3, estimatePower(st3), { now: t0 + 10 }).factions.rebel;
  assert.deepEqual([r3.conflict, r3.points], [true, [0, 249]]);
});

{
  const dir2 = mkdtempSync(join(tmpdir(), 'faction-intel-ask-'));
  try {
    ok('the board shows court standings, staleness, the ask health and its JSON keys', () => {
      const file = join(dir2, 'intel.jsonl'), t0 = Date.now() - 60_000;
      const rows = [
        { at: t0, server: 'S', type: 'rumour', faction: 'duke', band: 2, npc: 'Yevitan', room: 376, character: 'Bunsen', via: 'ask', utt: 'a' },
        { at: t0 + 10_000, server: 'S', type: 'rumour', faction: 'duke', band: 2, npc: 'Yevitan', room: 376, character: 'Beaker', via: 'ask', utt: 'b' },
        { at: t0 + 20_000, server: 'S', type: 'rumour', faction: 'duke', band: 3, npc: "D'Franco", room: 153, character: 'Bunsen', via: 'ask', utt: 'c' },
        { at: t0 - 3600_000, server: 'S', type: 'rumour', faction: 'princess', band: 4, npc: 'Paddock', room: 52, character: 'Pepe', via: 'ask', utt: 'd' },
        { at: t0 - 1800_000, server: 'S', type: 'power_shift' },
        { at: t0 + 21_000, server: 'S', type: 'membership', faction: 'duke', bucket: 2, from: 'town', npc: 'Yevitan', room: 376, character: 'Bunsen' },
        { at: t0 + 22_000, server: 'S', type: 'ask_result', outcome: 'unparsed', room: 376, npc: 'Yevitan', word: 'Jonas', text: 'A strange new line.' },
        { at: t0 + 23_000, server: 'S', type: 'token_rumour', token: 'jade cat token', seat: 'Cylill', place: 'the Bleak Pass', source: 'town', npc: 'Solomon', room: 153 },
      ];
      writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
      const r = factionReport({ characters: [{ agent: 't5', character: 'Bunsen' }], statusDir: join(dir2, 's'), intelFile: file,
                                server: 'S', fleet: 'nosuchfleet', policyDir: dir2 });
      for (const k of ['standings', 'asks', 'tokenRumours', 'policy', 'power', 'state', 'people']) assert.ok(k in r, k);
      assert.deepEqual([r.standings.factions.duke.band, r.standings.factions.duke.votes.agree], [2, 2]);
      assert.equal(r.standings.factions.princess.votes.stale, true);
      assert.deepEqual([r.policy.on, r.policy.source], [true, 'default']);
      const html = renderFaction({ report: r });
      assert.match(html, /<h2>Court standings<\/h2>/);
      assert.match(html, /2 — just don&#39;t seem to have much influence|2 — just don't seem to have much influence/);
      assert.match(html, /2 of 3 agree/);
      assert.match(html, /from D&#39;Franco \(153\) via Bunsen|from D'Franco \(153\) via Bunsen/);
      assert.match(html, /STALE/);
      assert.match(html, /never rumoured — estimate only/);
      assert.match(html, /Asking is ON/);
      assert.match(html, /A strange new line\./);
      assert.match(html, /the Bleak Pass/);
      assert.match(html, /small but growing in power/);
      assert.match(html, /parlia\.kod:709-805/);
      JSON.parse(JSON.stringify(r));                                        // the ?format=json body serialises
    });

    ok('the incremental reader equals the whole-file fold and reads only what was appended', () => {
      const file = join(dir2, 'tail.jsonl'), t0 = 2_000_000;
      const rows = [];
      for (let i = 0; i < 200; i++) rows.push({ at: t0 + i * 1000, server: 'S', character: `c${i % 5}`,
        ...(i % 3 === 0 ? { type: 'bonus', kind: 'vigor', up: i % 2 === 0, faction: 'duke' }
          : i % 3 === 1 ? { type: 'rumour', faction: ['duke', 'princess', 'rebel'][i % 3], band: 1 + i % 5, utt: `u${i}` }
          : { type: 'rank', army: 'x', title: 'a lowly peon' }) });
      writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
      const now = t0 + 300_000;
      const tail = new IntelTail({ file, server: 'S' });
      const a = tail.snapshot({ now }), b = foldIntel(readIntelRows({ file, server: 'S', now }), { now });
      assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
      const before = tail.stats.bytes, line = JSON.stringify({ at: now, server: 'S', type: 'rumour', faction: 'rebel', band: 5, utt: 'new' }) + '\n';
      appendFileSync(file, line);
      const c = tail.snapshot({ now: now + 1 });
      assert.equal(tail.stats.bytes - before, Buffer.byteLength(line));      // only the new line was read
      assert.equal(c.votes.rebel.at(-1).band, 5);
      appendFileSync(file, '{"at":1,"type":"rum');                           // a half-written line waits
      tail.read(); appendFileSync(file, 'our","faction":"duke","band":3,"utt":"half"}\n');
      assert.equal(tail.read().votes.duke.at(-1).band, 3);
      writeFileSync(file, line);                                              // cut short: read again from the start
      assert.equal(tail.read()._rows, 1); assert.ok(tail.stats.restarts >= 1);
      // a typed reader parses only its kinds
      const typed = new IntelTail({ file: join(dir2, 'tail2.jsonl'), types: ['rumour'] });
      writeFileSync(join(dir2, 'tail2.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
      typed.read();
      assert.equal(typed.stats.parsed, rows.filter(r => r.type === 'rumour').length);
    });
  } finally { rmSync(dir2, { recursive: true, force: true }); }
}

console.log(`faction-intel: ${n} groups passed${parl ? ' (sentences read from the kod)' : ' (no kod tree)'}`);
