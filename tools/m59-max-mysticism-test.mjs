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
        readRecord, writeRecord, readLive, readStatus, script, ROSE_SOURCES_HINT, questLocks, questProgress,
        roseAfterDrop, squaresBetween, bringRoseLine, statusRecord, INTRIGUE_HP, SOLDIER_HP } = mod;
const { JOIN_SILENCE, SOLDIER_SILENCE } = await import('./fleetscripts/faction-shield.mjs');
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
ok('own pack first, then an allowed chest; a fleetmate\'s Rose is NEVER usable from inside the run', () => {
  const fleet = [
    { agent: 't20', character: 'Lew', room: 714, count: 1 },
    { agent: 't9', character: 'Far', room: 39, count: 1 },
    { agent: 't7', character: 'Busy', room: 714, count: 1, piloted: true },
  ];
  const chests = [{ hall: 703, square: 'r3c4', count: 1, observed_at: 2 }, { hall: 714, square: 'r18c2', count: 2, observed_at: 1 }];
  let s = rankRoseSources({ me: 't2', own: 1, here: 714, fleet, chests, halls: [714] });
  assert.equal(s[0].kind, 'pack');
  s = rankRoseSources({ me: 't2', own: 0, here: 714, fleet, chests, halls: [714] });
  assert.deepEqual(s.filter(x => x.usable).map(x => x.agent ?? x.hall), [714]);   // colocated Lew is NOT taken
  for (const a of ['t20', 't9', 't7']) assert.equal(s.find(x => x.agent === a).usable, false);
  assert.match(s.find(x => x.agent === 't20').why, /bring-to agents=t20 to=t2 item=rose amount=1/);
  assert.equal(s.find(x => x.hall === 703).usable, false);           // not our hall
  // rose_from=<agent> names the donor for the refusal, never makes it usable
  s = rankRoseSources({ me: 't2', own: 0, here: 714, fleet, chests: [], halls: [714], override: 't9' });
  assert.equal(s.some(x => x.usable), false);
  assert.equal(s[0].agent, 't9');                                    // the named one is suggested first
  assert.equal(bringRoseLine('t9', 't2'), 'bring-to agents=t9 to=t2 item=rose amount=1');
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
  assert.match(why, /bring-to agents=t9 to=t2/);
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
  // measured on, dropped an hour ago: it cannot lapse before applied_at + 2h, so the next look is then, not in 20 min
  assert.equal(d.next_due_at, T0 + H);
  d = computeDue({ now: T0, mode: 'maintain', goal: 'great', record: { boon: { applied_at: T0 - 5 * H, base: 30 } },
    live: { faction: 'princess', shield: { rank: band('a great warrior') }, mysticism: 40 }, recheckMin: 20 });
  assert.equal(d.next_due_at, T0 + 20 * 60_000);                    // on past the clock (logoffs): the recheck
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
  // ... except the walk home, whose only guard is a rose left on the floor.
  const homeWalk = s => !!s.always && s.do === 'walk' && Array.isArray(s.candidates) && s.candidates.length === 1 && s.candidates[0] === 714;
  for (const s of guarded) assert.equal(stepWhen(s, st), homeWalk(s), s.why ?? s.do);
  assert.equal(stepWhen(steps.find(homeWalk), { mm: { dropped: { id: 1 } } }), false);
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

// ---------------------------------------------------------------- review fixes, 2026-12-26
ok('the drop: only a successful read showing every rose back says the floor is clear', () => {
  assert.deepEqual(roseAfterDrop({ before: 1, after: 1, reply: 'granted' }), { on_floor: false, dropped: true });
  assert.deepEqual(roseAfterDrop({ before: 1, after: 0, reply: null }), { on_floor: true, dropped: true });
  // the read failed: unknown, and unknown goes to the floor (the old code fell back to the pre-drop pack: "not dropped")
  assert.deepEqual(roseAfterDrop({ before: 1, after: null, reply: null }), { on_floor: null, dropped: null });
  assert.deepEqual(roseAfterDrop({ before: 1, after: null, reply: 'already' }), { on_floor: null, dropped: true });
  // the call timed out after the server dropped it: the tree's answer proves the drop whatever the call said
  assert.deepEqual(roseAfterDrop({ before: 1, after: 0, reply: 'granted', dropError: true }), { on_floor: true, dropped: true });
  // the only "it never left": read back in full, no answer, and the drop call failed
  assert.deepEqual(roseAfterDrop({ before: 1, after: 1, reply: null, dropError: true }), { on_floor: false, dropped: false });
  assert.deepEqual(roseAfterDrop({ before: 2, after: 1, reply: null }), { on_floor: true, dropped: true });   // a stack of two
});

ok('squares between a body and a floor object: Manhattan, null when a square is unread', () => {
  assert.equal(squaresBetween({ row: 45, col: 6 }, { row: 47, col: 9 }), 5);
  assert.equal(squaresBetween({ row: 45, col: 6 }, { row: null, col: 9 }), null);
  assert.equal(squaresBetween(null, { row: 1, col: 1 }), null);
});

ok('quest locks: a running letter or soldier node is RESUMED, a lapsed one or a silence locks', () => {
  let l = questLocks({ join: { target: 'Lady Aftyn', room: 205, asked_at: T0 } }, T0 + 0.5 * H);
  assert.equal(l.join.resume_target, 'Lady Aftyn'); assert.equal(l.join.until, null);
  l = questLocks({ join: { target: 'Lady Aftyn', asked_at: T0 } }, T0 + 0.97 * H);      // inside the 5-min margin: no resume
  assert.equal(l.join.resume_target, null); assert.equal(l.join.until, T0 + 2 * H);      // fails at +1h, locked 1h more
  l = questLocks({ join: { target: 'Lady Aftyn', asked_at: T0 } }, T0 + 2.5 * H);
  assert.deepEqual([l.join.resume_target, l.join.until], [null, null]);                  // all over
  l = questLocks({ join_tried_at: T0 }, T0 + 0.5 * H, { lockoutHours: 24 });
  assert.equal(l.join.until, T0 + 24 * H);
  l = questLocks({ soldier: { stage: 2, target: 'rebel soldier', assigned_at: T0, killed: false } }, T0 + 2 * H);
  assert.equal(l.soldier.resume, 2);
  l = questLocks({ soldier: { stage: 1, assigned_at: T0 } }, T0 + 2.9 * H);              // inside the 15-min margin
  assert.equal(l.soldier.resume, null); assert.equal(l.soldier.until, T0 + 4 * H);
  l = questLocks({ soldier_tried_at: T0 }, T0 + 10 * 60_000);
  assert.equal(l.soldier.until, T0 + H);
  assert.deepEqual(questLocks(null, T0), { join: { resume_target: null, until: null, why: null },
                                           soldier: { resume: null, until: null, why: null } });
});

ok('quest progress: a letter, a silence, a soldier stage -- and a refused walk is NOT a try', () => {
  const run = { now: T0, runStartedAt: T0 - 60_000, joinSilence: JOIN_SILENCE, soldierSilence: SOLDIER_SILENCE };
  // the liege handed a letter
  let p = questProgress({ ...run, state: { joinAsk: { target: 'Lady Aftyn', room: 205 }, needJoin: true } });
  assert.deepEqual(p, { join: { target: 'Lady Aftyn', room: 205, asked_at: T0 } });
  // the same letter again (a later verify of the same run): nothing new
  assert.equal(questProgress({ ...run, prev: p, state: { joinAsk: { target: 'Lady Aftyn' }, needJoin: true } }), null);
  // a resumed letter is not a new one
  assert.equal(questProgress({ ...run, state: { joinAsk: { target: 'Herbutte' }, resumedJoin: true, needJoin: true } }), null);
  // joined: the trail is cleared
  p = questProgress({ ...run, prev: { join: { target: 'x', asked_at: 1 }, join_tried_at: 5 }, state: { joined: true } });
  assert.deepEqual(p, { join: null, join_tried_at: null });
  // "join" met silence (the step's return value, not yet in state.results)
  p = questProgress({ ...run, state: { needJoin: true, results: {} }, last: { ok: false, why: JOIN_SILENCE } });
  assert.deepEqual(p, { join_tried_at: T0 });
  // ... stamped once per run: a later verify does not move it
  assert.equal(questProgress({ ...run, now: T0 + 9e5, prev: { join_tried_at: T0 }, state: { results: { '9:verify': { ok: false, why: JOIN_SILENCE } } } }), null);
  // a walk refused before "join" was said: no try, no lock
  assert.equal(questProgress({ ...run, state: { needJoin: true, results: { '2:walk': { ok: false, why: 'no route to 852' } } } }), null);
  // a soldier stage named; kept across its kill; a new stage gets a new clock
  p = questProgress({ ...run, state: { stage: { n: 1, target: "soldier of the Duke's army" } } });
  assert.deepEqual(p.soldier, { stage: 1, target: "soldier of the Duke's army", assigned_at: T0, killed: false });
  const q = questProgress({ ...run, now: T0 + H, prev: p, state: { stage: { n: 1, target: "soldier of the Duke's army", killed: true } } });
  assert.equal(q.soldier.assigned_at, T0); assert.equal(q.soldier.killed, true);
  const r = questProgress({ ...run, now: T0 + 2 * H, prev: { ...p, ...q }, state: { stage: { n: 2, target: 'rebel soldier' } } });
  assert.equal(r.soldier.stage, 2); assert.equal(r.soldier.assigned_at, T0 + 2 * H);
  // a resume of stage 2 keeps the recorded clock
  assert.equal(questProgress({ ...run, now: T0 + 3 * H, prev: r, state: { stage: { n: 2, target: 'rebel soldier' } } }), null);
  // "soldier" met silence
  assert.deepEqual(questProgress({ ...run, state: { needShield: true }, last: { ok: false, why: SOLDIER_SILENCE } }), { soldier_tried_at: T0 });
  // the shield: everything cleared
  assert.deepEqual(questProgress({ ...run, prev: { soldier: r.soldier, join_tried_at: 1 }, state: { promoted: true } }),
                   { join_tried_at: null, soldier: null });
});

ok('computeDue: a recorded quest trail resumes, locks, and gates on health', () => {
  const live = { faction: 'princess', shield: null, mysticism: 30, max_health: 144 };
  let d = computeDue({ now: T0, record: { soldier: { stage: 2, target: 'rebel soldier', assigned_at: T0 - H } }, live });
  assert.equal(d.stages.shield.due, true); assert.equal(d.stages.shield.resume, 2);
  d = computeDue({ now: T0, record: { soldier: { stage: 2, assigned_at: T0 - 3.5 * H } }, live });
  assert.equal(d.stages.shield.due, false); assert.equal(d.stages.shield.blocked, true);
  assert.equal(d.stages.shield.until, T0 + 0.5 * H);
  assert.equal(d.stages.rank.due, false);
  d = computeDue({ now: T0, record: { join: { target: 'Lady Aftyn', asked_at: T0 - 0.25 * H } }, live: { ...live, faction: 'neutral' } });
  assert.equal(d.stages.join.due, true); assert.equal(d.stages.join.resume_target, 'Lady Aftyn');
  // not intriguing: the join is refused before any walk, the rose still runs
  d = computeDue({ now: T0, live: { faction: 'neutral', shield: null, max_health: INTRIGUE_HP - 1 } });
  assert.equal(d.stages.join.due, false); assert.equal(d.stages.join.outcome, 'not_intriguing');
  assert.equal(d.stages.shield.due, false); assert.equal(d.stages.tree.due, true);
  d = computeDue({ now: T0, live: { faction: 'princess', shield: null, max_health: SOLDIER_HP - 1 } });
  assert.equal(d.stages.shield.due, false); assert.match(d.stages.shield.why, /Q_R2_HAS_HEALTH_LEVEL/);
  // a lock that ends before the recheck brings the next look forward
  d = computeDue({ now: T0, record: { join_tried_at: T0 - 0.9 * H, boon: { applied_at: T0 - 0.5 * H, base: 30 } },
                   live: { faction: 'neutral', shield: null, mysticism: 35, max_health: 144 }, recheckMin: 60 });
  assert.equal(d.due_now, false); assert.equal(d.next_due_at, T0 + 0.1 * H);
  const sr = statusRecord(d, T0);
  assert.equal(sr.stages.join.blocked, true); assert.equal(sr.stages.join.until, T0 + 0.1 * H);
});

ok('computeDue: an UNREADABLE shield decides nothing -- no full, no false "boon on"', () => {
  const record = { boon: { applied_at: T0 - 5 * H, base: 30 } };
  const d = computeDue({ now: T0, mode: 'status', record, live: { faction: 'princess', shield: { unreadable: true }, mysticism: 35 } });
  for (const k of ['join', 'shield', 'rank', 'tree']) { assert.equal(d.stages[k].due, false, k); assert.equal(d.stages[k].blocked, true, k); }
  assert.equal(d.due_now, false);
  // a shield worn but its rank unread: 30 base + 5 shield = 35 must NOT read as the boon; the clock decides (lapsed)
  const e = computeDue({ now: T0, mode: 'maintain', record, live: { faction: 'princess', shield: { rank: null }, mysticism: 35 } });
  assert.equal(e.stages.tree.boon.how, 'clock'); assert.equal(e.stages.tree.due, true);
  assert.equal(boonState({ now: T0, record, mysticism: 35, rank: null, rankKnown: false }).how, 'clock');
});

const slow = ms => new Promise(r => setTimeout(r, ms));
await okAsync('readLive: a failed pack read is an UNREADABLE shield, not "no shield"', async () => {
  const call = async (tool) => {
    if (tool === 'status') return { where: { num: 714 }, attributes: { mysticism: { value: 35 } }, hp: { value: 144, max: 144 } };
    if (tool === 'inventory') return null;
    if (tool === 'faction_status') return { faction: 'princess' };
    return null;
  };
  const live = await readLive(call, 't2');
  assert.equal(live.shield.unreadable, true); assert.equal(live.rose, null); assert.equal(live.max_health, 144);
  assert.equal(computeDue({ now: T0, live, record: { boon: { applied_at: T0 - 5 * H, base: 30 } } }).due_now, false);
});

await okAsync('readStatus: reads only, no profile refresh, writes last_status', async () => {
  const seen = [];
  const READS = new Set(['status', 'inventory', 'faction_status', 'look_at']);
  const call = async (tool, args) => {
    seen.push([tool, args]);
    if (!READS.has(tool)) throw new Error(`readStatus sent a non-read: ${tool}`);
    if (tool === 'status') return { where: { num: 714 }, attributes: { mysticism: { value: 40 } }, hp: { value: 144, max: 144 } };
    if (tool === 'inventory') return { items: [{ id: -3, name: "shield of the princess' army", in_use: true }] };
    if (tool === 'faction_status') return { faction: 'princess' };
    if (tool === 'look_at') return { description: 'Your rank within the Royal army is: a great warrior.' };
    return null;
  };
  writeRecord('t2s', { boon: { applied_at: Date.now() - H, base: 30 } });
  const { due } = await readStatus(call, 't2s', { goal: 'great' });
  assert.equal(due.due_now, false);
  assert.ok(seen.filter(([t]) => t === 'faction_status').every(([, a]) => a.refresh === false));
  const rec = readRecord('t2s');
  assert.equal(rec.last_status.via, 'readStatus'); assert.equal(rec.last_status.due_now, false);
  assert.ok(rec.last_status.next_due_at >= Date.now() + 0.9 * H);   // not every 20 minutes
});

// THE DROP AND THE GET, against a fake broker that can fail a read or a call the way a live one does.
function fakeTree({ packFailsAfterDrop = false, dropTimesOut = false, getWorks = true, reply = 'You feel more magically powerful!' } = {}) {
  const w = { pack: [{ id: 77, name: 'rose' }], floor: [], dropped: false, calls: [] };
  let afterDrop = 0;
  const call = async (tool, args) => {
    w.calls.push([tool, args?.verb ?? null]);
    if (tool === 'inventory') {
      if (w.dropped && packFailsAfterDrop && afterDrop++ === 0) return null;
      return { items: w.pack.slice() };
    }
    if (tool === 'status') return { attributes: { mysticism: { value: 30 } } };
    if (tool === 'wait_for_event') {
      await slow(20);
      return args.since === undefined ? { cursor: 1 }
        : { cursor: 2, timed_out: true, events: w.dropped && reply ? [{ text: reply }] : [] };
    }
    if (tool === 'act' && args.verb === 'drop') {
      w.pack = w.pack.filter(i => i.id !== args.target); w.floor.push({ id: args.target, name: 'rose', row: 45, col: 6 });
      w.dropped = true;
      if (dropTimesOut) throw new Error('timeout');
      return { ok: true };
    }
    if (tool === 'act' && args.verb === 'get') {
      if (!getWorks) { getWorks = true; return { ok: true }; }     // the first get lost (e.g. sent too soon), later ones land
      const i = w.floor.findIndex(o => o.id === args.target);
      if (i >= 0) w.pack.push(w.floor.splice(i, 1)[0]);
      return { ok: true };
    }
    if (tool === 'look') return { you: { row: 45, col: 6 }, room: { num: 200 }, objects: w.floor.map(o => ({ ...o, is_player: false })) };
    if (tool === 'walk_to') return { ok: true };
    return null;
  };
  return { w, call };
}
const P2 = { agents: ['t2'], agent: 't2' };
const treeSteps = async () => {
  const steps = await script.steps({ ...P2, mode: 'maintain', home: 714 });
  return { drop: steps.find(s => s.why === 'the drop'), back: steps.find(s => s.why === 'the Rose was not picked back up'),
           home: steps.find(s => s.do === 'walk' && s.always && s.candidates?.length === 1 && s.candidates[0] === 714) };
};
const treeState = () => ({ agent: 't2', mm: { due: { due_now: true, stages: { tree: { due: true } } } }, gates: new Set(['marion-mimosa']), results: {} });

await okAsync('the drop: the get is sent straight after it, and a good read skips the floor search', async () => {
  const { drop, back } = await treeSteps();
  const { w, call } = fakeTree();
  const state = treeState();
  const r = await drop.fn({ agent: 't2', call, state });
  assert.equal(r.ok, true); assert.equal(r.reply, 'granted');
  const verbs = w.calls.filter(([t]) => t === 'act').map(([, v]) => v);
  assert.deepEqual(verbs, ['drop', 'get']);                        // nothing between them
  assert.equal(state.mm.regrabbed, true);
  assert.equal((await back.fn({ agent: 't2', call, state })).skipped, 'already back in the pack');
});

await okAsync('the drop: a failed read after it still sends the get-it-back step to the floor', async () => {
  const { drop, back, home } = await treeSteps();
  const { w, call } = fakeTree({ packFailsAfterDrop: true, getWorks: false });
  const state = treeState();
  const r = await drop.fn({ agent: 't2', call, state });
  assert.equal(r.ok, true);
  assert.ok(state.mm.dropped);                                     // the old code set this only on a read showing fewer
  assert.notEqual(state.mm.regrabbed, true);
  assert.equal(stepWhen(back, state), true);
  assert.equal(stepWhen(home, state), false);                      // not walking away from a rose on the floor
  const b = await back.fn({ agent: 't2', call, state });
  assert.equal(b.ok, true); assert.equal(b.rose, 'back in the pack');
  assert.equal(w.pack.length, 1); assert.equal(w.floor.length, 0);
  assert.equal(stepWhen(home, state), true);
});

await okAsync('the drop: a call that timed out after the server dropped it is still a drop', async () => {
  const { drop, back } = await treeSteps();
  const { w, call } = fakeTree({ dropTimesOut: true, getWorks: false });
  const state = treeState();
  const r = await drop.fn({ agent: 't2', call, state });
  assert.equal(r.ok, true); assert.equal(state.mm.verdict, 'granted');
  const b = await back.fn({ agent: 't2', call, state });
  assert.equal(b.ok, true); assert.equal(w.floor.length, 0);
});

await okAsync('full: a soldier stage on record is RESUMED (no second "soldier"), maintain composes no quest', async () => {
  const say = (steps, st) => steps.filter(s => s.do === 'say').map(s => (typeof s.text === 'function' ? s.text(st) : s.text));
  const st = { needShield: true, promoted: false, hasShield: false };
  writeRecord('t2r', { soldier: null });
  let steps = await script.steps({ agents: ['t2r'], agent: 't2r', mode: 'full' });
  assert.ok(say(steps, st).includes('soldier'), 'a fresh run asks for the soldier quest');
  writeRecord('t2r', { soldier: { stage: 2, target: 'rebel soldier', assigned_at: Date.now() - H, killed: false } });
  steps = await script.steps({ agents: ['t2r'], agent: 't2r', mode: 'full' });
  assert.ok(!say(steps, st).includes('soldier'), 'a resumed run must not say "soldier" again');
  // the composed quest's verifies are tracked: each one reports progress to the record as it happens
  const ask = steps.filter(s => s.why === 'could not read what the liege asked for').pop();
  const state = { agent: 't2r', needShield: true, results: {} };
  await ask.fn({ agent: 't2r', call: async () => null, state });
  assert.equal(state.stage.n, 2);
  assert.equal(readRecord('t2r').soldier.stage, 2);
});

rmSync(TMP, { recursive: true, force: true });
console.log(`max-mysticism: ${n} groups passed${marion ? ' (tree and sentences read from the kod)' : ' (no kod tree)'}`);
