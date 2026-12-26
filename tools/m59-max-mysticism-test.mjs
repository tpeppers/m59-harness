#!/usr/bin/env node
// Offline tests for tools/fleetscripts/max-mysticism.mjs -- the tree's box and its sentences, the shield's
// bonus bands, who could take a dropped Rose, where a Rose comes from, whether the boon is on, what is due,
// the per-agent record, the `onlyWhen` stage guard, and that every mode's plan compiles with its rooms
// declared. No broker: the world-facing reads run against a fake `call`.
//
// When an M59_ROOT (or C:/code/Meridian59) tree is present the tree's square and its three sentences, the
// boon's two sentences and the pickup reach are read from the kod, so a reworded resource fails here.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const TMP = mkdtempSync(join(tmpdir(), 'max-mysticism-'));
process.env.M59_MAX_MYSTICISM_DIR = TMP;
process.env.M59_FLEET ??= 'lab';

const mod = await import('./fleetscripts/max-mysticism.mjs');
const { TREE, PICKUP_REACH, TREE_SPOTS, inTreeBox, shieldBonus, readTreeReply, boonExpiredLine, strangersNear,
        rankRoseSources, describeRoseSearch, boonState, computeDue, allowedHalls, isRose, roseCount,
        readRecord, writeRecord, readLive, script, ROSE_SOURCES_HINT } = mod;
const { stepWhen, onlyWhen, trapCheck } = await import('./m59-fleetscript.mjs');
const { RANKS } = await import('./fleetscripts/max-faction-shield.mjs');

let n = 0;
const ok = (name, fn) => { try { fn(); n++; } catch (e) { e.message = `${name}: ${e.message}`; throw e; } };
const okAsync = async (name, fn) => { try { await fn(); n++; } catch (e) { e.message = `${name}: ${e.message}`; throw e; } };
const band = title => ({ ...RANKS.find(r => r.title === title), army: 'the Royal army' });

// ---------------------------------------------------------------- the kod, when it is here
const ROOT = process.env.M59_ROOT || 'C:/code/Meridian59';
const read = f => (existsSync(f) ? readFileSync(f, 'latin1') : null);
const marion = read(join(ROOT, 'kod/object/active/holder/room/marnrm/marion.kod'));
const boon = read(join(ROOT, 'kod/object/passive/spell/boon/mystboon.kod'));
const user = read(join(ROOT, 'kod/object/active/holder/nomoveon/battler/player/user.kod'));
const rsc = (src, name) => { const m = new RegExp(`${name}\\s*=\\s*\\\\?\\s*"([^"]*)"`).exec(src ?? ''); return m?.[1] ?? null; };

if (marion) ok('the tree square and sentences match marion.kod', () => {
  assert.match(marion, new RegExp(`TREE_ROW = ${TREE.row}\\b`));
  assert.match(marion, new RegExp(`TREE_COL = ${TREE.col}\\b`));
  assert.match(marion, /new_row >= \(TREE_ROW - 1\)\) AND \(new_row <= \(TREE_ROW \+ 1\)\)/);
  assert.equal(readTreeReply([rsc(marion, 'mimosa_rose_offering')]), 'granted');
  assert.equal(readTreeReply([rsc(marion, 'mimosa_rose_offering_spam')]), 'already');
  assert.equal(readTreeReply([rsc(marion, 'mimosa_other_offering')]), 'not_a_rose');
});
if (boon) ok('the boon sentences match mystboon.kod', () => {
  assert.equal(readTreeReply([rsc(boon, 'mystboon_inc')]), 'granted');
  assert.equal(boonExpiredLine([rsc(boon, 'mystboon_dec')]), true);
});
if (user) ok('the pickup reach matches user.kod UserGet', () => {
  assert.match(user, new RegExp(`\\(iRow_dist \\+ iCol_dist\\) > ${PICKUP_REACH}\\b`));
});

// ---------------------------------------------------------------- the tree
ok('the box is r44-46 c6-8 and every spot tried is inside it', () => {
  assert.equal(inTreeBox({ row: 45, col: 7 }), true);
  assert.equal(inTreeBox({ row: 44, col: 6 }), true);
  assert.equal(inTreeBox({ row: 46, col: 8 }), true);
  assert.equal(inTreeBox({ row: 43, col: 7 }), false);
  assert.equal(inTreeBox({ row: 45, col: 9 }), false);
  assert.equal(inTreeBox(null), false);
  assert.equal(inTreeBox({ row: null, col: 7 }), false);      // Number(null) is 0, never a square
  for (const s of TREE_SPOTS) assert.equal(inTreeBox(s), true);
  assert.equal(TREE.room, 200);
});

ok('the tree\'s reply', () => {
  assert.equal(readTreeReply(['You pause to reflect on the fallen, and feel your spirit refreshed despite the sorrow.']), 'granted');
  assert.equal(readTreeReply(['You feel more magically powerful!']), 'granted');
  assert.equal(readTreeReply(['You pause to ponder the meaning of life.']), 'already');
  assert.equal(readTreeReply(['Your offering to the fallen falls softly on a bed of dried flower petals.']), 'not_a_rose');
  assert.equal(readTreeReply(['Pepe says, "hello"']), null);
  assert.equal(readTreeReply([]), null);
});

ok('the Princess shield bonus by band (prinshld.kod: 0 / +3 / +5)', () => {
  assert.equal(shieldBonus(null), 0);
  assert.equal(shieldBonus(band('a lowly peon')), 0);
  assert.equal(shieldBonus(band('an average soldier')), 3);
  assert.equal(shieldBonus(band('a notable fighter')), 3);
  assert.equal(shieldBonus(band('a great warrior')), 5);
  assert.equal(shieldBonus(band('a supreme hero')), 5);
});

ok('a rose by name or identity, counted by stack', () => {
  assert.equal(isRose({ name: 'rose' }), true);
  assert.equal(isRose({ name: 'Rose' }), true);
  assert.equal(isRose({ name: 'roses', amount: 2 }), true);
  assert.equal(isRose({ name: 'rosewood bow' }), false);
  assert.equal(isRose({ name: 'red rose petal' }), false);
  assert.equal(roseCount([{ name: 'rose' }, { name: 'roses', amount: 2 }, { name: 'herb', amount: 9 }]), 3);
});

// ---------------------------------------------------------------- strangers
ok('who could take the Rose: strangers within reach + margin, never us or ours', () => {
  const fleet = new Set(['pepe', 't2', 'lew', 't20']);
  const objs = [
    { name: 'Pepe', is_player: true, is_self: true, row: 45, col: 6 },
    { name: 'Lew', is_player: true, is_self: false, row: 45, col: 8 },
    { name: 'Morpheus', is_player: true, row: 50, col: 10 },          // 5 + 4 = 9 from r45c6: inside 7+3
    { name: 'Wanderer', is_player: true, row: 60, col: 30 },          // far
    { name: 'the mimosa tree', is_player: false, row: 45, col: 7 },
  ];
  const v = strangersNear(objs, { fleet, at: { row: 45, col: 6 } });
  assert.equal(v.unknown, false);
  assert.deepEqual(v.near.map(s => s.name), ['Morpheus']);
  assert.deepEqual(v.far.map(s => s.name), ['Wanderer']);
  assert.equal(strangersNear(objs, { fleet, at: { row: 45, col: 6 }, margin: 0 }).near.length, 0);   // 9 > 7
  assert.equal(strangersNear([{ name: 'Ghost', is_player: true }], { fleet }).near.length, 1);        // no square: near
  assert.equal(strangersNear(null).unknown, true);
  assert.equal(strangersNear([{ name: 'x' }]).unknown, true);       // no is_player flags: cannot tell
  assert.equal(strangersNear([]).unknown, false);
});

// ---------------------------------------------------------------- the rose's source
ok('own pack first, then a fleetmate here, then a named one, then an allowed chest', () => {
  const fleet = [
    { agent: 't20', character: 'Lew', room: 714, count: 1 },
    { agent: 't9', character: 'Far', room: 39, count: 1 },
    { agent: 't7', character: 'Busy', room: 714, count: 1, piloted: true },
  ];
  const chests = [{ hall: 703, square: 'r3c4', count: 1, observed_at: 2 }, { hall: 714, square: 'r18c2', count: 2, observed_at: 1 }];
  let s = rankRoseSources({ me: 't2', own: 1, here: 714, fleet, chests, halls: [714] });
  assert.equal(s[0].kind, 'pack');
  s = rankRoseSources({ me: 't2', own: 0, here: 714, fleet, chests, halls: [714] });
  assert.deepEqual(s.filter(x => x.usable).map(x => x.agent ?? x.hall), ['t20', 714]);
  assert.equal(s.find(x => x.agent === 't7').usable, false);         // piloted
  assert.equal(s.find(x => x.agent === 't9').usable, false);         // elsewhere, not named
  assert.equal(s.find(x => x.hall === 703).usable, false);           // not our hall
  s = rankRoseSources({ me: 't2', own: 0, here: 714, fleet, chests, halls: [714], override: 't9' });
  assert.equal(s[0].agent, 't9'); assert.equal(s[0].usable, true);
  assert.equal(s.find(x => x.agent === 't20').usable, false);        // the override wins over a colocated one
  s = rankRoseSources({ me: 't2', own: 0, here: 714, fleet, chests, halls: [714, 703], override: 'hall:703' });
  assert.equal(s[0].hall, 703);
  s = rankRoseSources({ me: 't2', own: 2, here: 714, fleet, override: 'pack' });
  assert.equal(s[0].kind, 'pack'); assert.equal(s[0].usable, true);
  assert.equal(rankRoseSources({ me: 't2', fleet: [{ agent: 't2', room: 714, count: 1 }], here: 714 }).length, 0);
});

ok('a search that found nothing says where it looked and where roses come from', () => {
  const s = rankRoseSources({ me: 't2', here: 714, fleet: [{ agent: 't9', character: 'Far', room: 39, count: 1 }] });
  const why = describeRoseSearch(s, { looked: ['own pack', '20 fleet packs'] });
  assert.match(why, /own pack/);
  assert.match(why, /Far \(t9\)/);
  assert.match(why, /rose_from=t9/);
  assert.ok(why.endsWith(ROSE_SOURCES_HINT));
  assert.match(describeRoseSearch([]), /no Rose anywhere/);
});

ok('halls: own guild, allies, and the operator\'s list', () => {
  const halls = { 'The Second Swines': 714, 'Rowlfs of War': 713 };
  assert.deepEqual(allowedHalls({ guild: 'The Second Swines', hallOf: g => halls[g] ?? null,
    alliesOf: () => ['Rowlfs of War', 'Nobody'] }).sort(), [713, 714]);
  assert.deepEqual(allowedHalls({ guild: null, extra: [703] }), [703]);
});

// ---------------------------------------------------------------- the boon and what is due
const H = 3600_000, T0 = Date.parse('2026-12-26T00:00:00Z');
ok('the boon: measured against the recorded base, shield bonus taken out', () => {
  const record = { boon: { applied_at: T0, base: 30 } };
  assert.equal(boonState({ now: T0 + H, record, mysticism: 35, rank: null }).active, true);
  assert.equal(boonState({ now: T0 + H, record, mysticism: 35, rank: band('a great warrior') }).active, false);  // the +5 is the shield's
  assert.equal(boonState({ now: T0 + H, record, mysticism: 40, rank: band('a great warrior') }).active, true);
  assert.equal(boonState({ now: T0 + H, record, mysticism: 33, rank: band('an average soldier') }).active, false);
  assert.equal(boonState({ now: T0 + 1, record: { boon: { applied_at: T0 } }, mysticism: null }).how, 'clock');
  assert.equal(boonState({ now: T0 + 1, record: { boon: { applied_at: T0 } } }).active, true);
  assert.equal(boonState({ now: T0 + 3 * H, record: { boon: { applied_at: T0 } } }).active, false);
  assert.equal(boonState({}).active, null);
});

ok('full mode: neutral joins, the shield and the rank follow, the tree is due', () => {
  const d = computeDue({ now: T0, mode: 'full', live: { faction: 'neutral', shield: null, mysticism: 30 } });
  assert.equal(d.stages.join.due, true);
  assert.equal(d.stages.shield.due, true);
  assert.equal(d.stages.rank.due, true);
  assert.equal(d.stages.tree.due, true);
  assert.equal(d.due_now, true);
  assert.equal(d.next_due_at, null);
});

ok('maintain never joins and never earns a shield', () => {
  const d = computeDue({ now: T0, mode: 'maintain', live: { faction: 'neutral', shield: null } });
  assert.equal(d.stages.join.due, false);
  assert.equal(d.stages.shield.due, false);
  assert.equal(d.stages.rank.due, false);
  assert.equal(d.stages.tree.due, true);
});

ok('another faction is blocked; a recent join attempt is locked out', () => {
  let d = computeDue({ now: T0, live: { faction: 'duke', shield: null } });
  assert.equal(d.stages.join.blocked, true); assert.equal(d.stages.shield.due, false);
  d = computeDue({ now: T0, record: { join_tried_at: T0 - 0.5 * H }, live: { faction: 'neutral' }, lockoutHours: 1 });
  assert.equal(d.stages.join.due, false); assert.equal(d.stages.join.blocked, true);
  d = computeDue({ now: T0, record: { join_tried_at: T0 - 2 * H }, live: { faction: 'neutral' }, lockoutHours: 1 });
  assert.equal(d.stages.join.due, true);
});

ok('a shield below the goal is due for rank; at the goal with the boon on, nothing is due until the recheck', () => {
  let d = computeDue({ now: T0, mode: 'maintain', goal: 'great',
    live: { faction: 'princess', shield: { rank: band('an average soldier') }, mysticism: 30 } });
  assert.equal(d.stages.rank.due, true); assert.equal(d.stages.rank.kills, '3-4');
  d = computeDue({ now: T0, mode: 'maintain', goal: 'great', record: { boon: { applied_at: T0 - H, base: 30 } },
    live: { faction: 'princess', shield: { rank: band('a great warrior') }, mysticism: 40 }, recheckMin: 20 });
  assert.equal(d.due_now, false);
  assert.equal(d.next_due_at, T0 + 20 * 60_000);
  d = computeDue({ now: T0, mode: 'maintain', goal: 'supreme', record: { boon: { applied_at: T0 - H, base: 30 } },
    live: { faction: 'princess', shield: { rank: band('a great warrior') }, mysticism: 40 } });
  assert.equal(d.stages.rank.due, true);
  d = computeDue({ now: T0, mode: 'maintain', record: { boon: { applied_at: T0 - H } },
    live: { faction: 'princess', shield: { rank: band('a great warrior') }, mysticism: null }, boonHours: 2, recheckMin: 120 });
  assert.equal(d.next_due_at, T0 + H);                             // the clock says the boon may lapse in an hour
});

// ---------------------------------------------------------------- the record
ok('the per-agent record: written atomically, history capped', () => {
  writeRecord('t2', { boon: { applied_at: T0, base: 30 } }, { event: 'boon' });
  for (let i = 0; i < 40; i++) writeRecord('t2', {}, { event: `e${i}` });
  const r = readRecord('t2');
  assert.equal(r.agent, 't2'); assert.equal(r.boon.base, 30);
  assert.equal(r.history.length, 30); assert.equal(r.history.at(-1).event, 'e39');
  assert.equal(readRecord('nobody'), null);
});

// ---------------------------------------------------------------- the stage guard
ok('onlyWhen: a step whose stage is not due is skipped; predicates combine; a throwing one is not due', () => {
  const steps = onlyWhen(st => st.go, [{ do: 'walk', to: 5 }, { do: 'verify', when: st => st.also }]);
  assert.equal(stepWhen(steps[0], { go: true }), true);
  assert.equal(stepWhen(steps[0], { go: false }), false);
  assert.equal(stepWhen(steps[1], { go: true, also: false }), false);
  assert.equal(stepWhen(steps[1], { go: true, also: true }), true);
  assert.equal(stepWhen({ do: 'walk', when: () => { throw new Error('x'); } }, {}), false);
  assert.equal(stepWhen({ do: 'walk' }, {}), true);
});

// ---------------------------------------------------------------- the world-facing reads, against a fake broker
await okAsync('readLive: neutral, no shield, a rose in the pack', async () => {
  const call = async (tool, args) => {
    if (tool === 'status') return { where: { num: 714 }, attributes: { mysticism: { value: 30 } } };
    if (tool === 'inventory') return { items: [{ id: 5, name: 'rose' }, { id: 6, name: 'long sword', in_use: true }] };
    if (tool === 'faction_status') return { faction: 'neutral', soldier: false };
    throw new Error(`unexpected ${tool} ${JSON.stringify(args)}`);
  };
  const live = await readLive(call, 't2');
  assert.deepEqual([live.room, live.mysticism, live.faction, live.shield, live.rose], [714, 30, 'neutral', null, 1]);
});

await okAsync('readLive: the shield in the pack decides the faction', async () => {
  const call = async (tool) => {
    if (tool === 'status') return { where: { num: 200 }, attributes: { mysticism: { value: 35 } } };
    if (tool === 'inventory') return { items: [{ id: -3, name: "shield of the princess' army", in_use: true }] };
    if (tool === 'faction_status') return { faction: 'unknown' };
    if (tool === 'look_at') return { description: 'Shields... Your rank within the Royal army is: a notable fighter.' };
    return null;
  };
  const live = await readLive(call, 't2');
  assert.equal(live.faction, 'princess');
  assert.equal(live.shield.title, 'a notable fighter');
});

// ---------------------------------------------------------------- the plans compile
const P = { agents: ['t2'], agent: 't2' };
await okAsync('status is one read-only step', async () => {
  const steps = await script.steps({ ...P, mode: 'status' });
  assert.equal(steps.length, 1);
  assert.equal(steps[0].do, 'verify');
});

await okAsync('full: every walk declares its rooms, traps pass, the composed stages are guarded', async () => {
  const steps = await script.steps({ ...P, mode: 'full', home: 714 });
  assert.equal(trapCheck(steps), null);
  for (const s of steps.filter(x => x.do === 'walk' && typeof x.to === 'function'))
    assert.ok(Array.isArray(s.candidates) && s.candidates.length, `a run-time walk without candidates: ${s.why ?? ''}`);
  // The composed faction-shield and max-faction-shield steps all carry a `when`.
  const guarded = steps.filter(s => typeof s.when === 'function');
  assert.ok(guarded.length > 40, `only ${guarded.length} guarded steps`);
  assert.ok(steps.some(s => s.do === 'harvest' && typeof s.when === 'function'));
  assert.ok(steps.some(s => s.do === 'walk' && s.to === TREE.room && s.always));
  // With nothing due, every guarded step is skipped.
  const st = { mm: { due: { stages: { join: { due: false }, shield: { due: false }, rank: { due: false }, tree: { due: false } } } } };
  for (const s of guarded) assert.equal(stepWhen(s, st), false);
});

await okAsync('maintain composes no join/shield quest; the rose stage runs while unwinding, cleanup always', async () => {
  const steps = await script.steps({ ...P, mode: 'maintain' });
  assert.ok(!steps.some(s => s.do === 'say'), 'maintain must not say "join" or "soldier"');
  const from = steps.findIndex(s => s.why === 'no Rose to drop');
  assert.ok(from > 0);
  assert.ok(steps.slice(from).every(s => s.always), 'every rose step (and the end read) runs while unwinding');
  const st = { mm: { due: { stages: { tree: { due: true } } }, roseFailed: true, dropped: { id: 5 } }, gates: new Set() };
  const getBack = steps.find(s => s.why === 'the Rose was not picked back up');
  assert.equal(stepWhen(getBack, st), true);                       // a dropped rose is always picked back up
  assert.equal(stepWhen(steps.find(s => s.do === 'walk' && s.to === TREE.room), st), false);   // after a rose failure: no more
});

await okAsync('a bad mode or goal refuses at compile time', async () => {
  await assert.rejects(() => script.steps({ ...P, mode: 'sometimes' }), /unknown mode/);
  await assert.rejects(() => script.steps({ ...P, goal: 'legendary' }), /unknown rank goal/);
});

rmSync(TMP, { recursive: true, force: true });
console.log(`max-mysticism: ${n} groups passed${marion ? ' (tree and sentences read from the kod)' : ' (no kod tree)'}`);
