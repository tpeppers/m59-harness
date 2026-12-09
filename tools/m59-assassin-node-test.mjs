#!/usr/bin/env node
// Offline tests for tools/fleetscripts/assassin-join.mjs and assassin-node-run.mjs -- Roq's replies,
// the black dagger's name line, and the kill order around the ring (a closed ring, a stranger on one
// side, strangers on both, a member who never read its blade).
//
// When an M59_ROOT (or C:/code/Meridian59) tree is present, Roq's replies and the dagger's name line
// are read back out of the kod, so a reworded resource fails here and not in Barloque.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { roqVerdict, errandPosture, script as join_, ROQ_ROOM } from './fleetscripts/assassin-join.mjs';
import { parseDaggerTarget, planKills, isBack, isGhost, settleWait, script as run, INN_ROOM } from './fleetscripts/assassin-node-run.mjs';

let n = 0;
const ok = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

const ROOT = process.env.M59_ROOT || 'C:/code/Meridian59';
const read = rel => { const f = join(ROOT, 'kod', ...rel.split('/')); return existsSync(f) ? readFileSync(f, 'latin1') : null; };
const roqKod = read('object/active/holder/nomoveon/battler/monster/towns/barlqtwn/assassin.kod');
const daggerKod = read('object/item/passitem/weapon/bkdagger.kod');

if (roqKod) await ok('Roq\'s replies are the kod\'s own text', () => {
  for (const [rsc, joined] of [['assassin_new_combatant', true], ['assassin_already_combatant', true],
                               ['assassin_not_ready', false], ['assassin_not_yet', false]]) {
    const m = new RegExp(`${rsc}\\s*=\\s*\\\\?\\s*"([^"]*)"`).exec(roqKod);
    assert.ok(m, rsc);
    assert.equal(roqVerdict([{ text: m[1].replace(/^~I/, '') }]).joined, joined, rsc);
  }
  assert.match(roqKod, /assassin_blade = "blade"/);
});

if (daggerKod) await ok('the dagger\'s name line parses as the kod writes it', () => {
  const line = /BlackDagger_name = "([^"]*)"/.exec(daggerKod)[1].replace('%q', 'Kermit');
  assert.deepEqual(parseDaggerTarget('This elegant blade...\n\nAll four gems... ' + line), { inSession: true, target: 'Kermit' });
  const runes = /BlackDagger_runes = "([^"]*)"/.exec(daggerKod)[1];
  assert.equal(parseDaggerTarget(runes).inSession, false);
});

await ok('roqVerdict: in-session and silence', () => {
  assert.equal(roqVerdict(['You may not join in while a game is in session.  However...']).joined, false);
  assert.equal(roqVerdict([]).joined, null);
});

const names = { w: 'Winner', a: 'Alpha', b: 'Bravo', c: 'Charlie', d: 'Delta' };
const charOf = a => names[a] ?? a;
const agentOf = n => Object.entries(names).find(([, v]) => v.toLowerCase() === String(n).toLowerCase())?.[0] ?? null;
const T = o => new Map(Object.entries(o));

await ok('a closed ring is walked forward and ends with the winner', () => {
  const p = planKills({ winner: 'w', targets: T({ w: 'Alpha', a: 'Bravo', b: 'Charlie', c: 'Winner' }), charOf, agentOf });
  assert.deepEqual(p.forward, ['a', 'b', 'c']);
  assert.deepEqual(p.backward, []);
  assert.equal(p.closed, true);
});

await ok('a stranger forward: walk forward to it, then backward from the winner', () => {
  // ring: w -> a -> Stranger -> c -> b -> w   (so b holds the winner's name, c holds b's)
  const p = planKills({ winner: 'w', targets: T({ w: 'Alpha', a: 'Stranger', c: 'Bravo', b: 'Winner' }), charOf, agentOf });
  assert.deepEqual(p.forward, ['a']);
  assert.equal(p.blockedForward, 'Stranger');
  assert.deepEqual(p.backward, ['b', 'c']);
  assert.equal(p.closed, false);
  assert.deepEqual(p.order.map(o => o.via), ['primary', 'secondary', 'secondary']);
});

await ok('strangers both sides: fleet beyond them is unreachable and reported', () => {
  // ring: w -> a -> S1 -> d -> S2 -> b -> w
  const p = planKills({ winner: 'w', targets: T({ w: 'Alpha', a: 'S1', d: 'S2', b: 'Winner' }), charOf, agentOf });
  assert.deepEqual(p.forward, ['a']);
  assert.deepEqual(p.backward, ['b']);
  assert.deepEqual(p.outside, ['d']);
});

await ok('a member that never read its blade blocks like a stranger', () => {
  // b is in the ring (a's primary) but has no entry: not ready.
  const p = planKills({ winner: 'w', targets: T({ w: 'Alpha', a: 'Bravo', c: 'Winner' }), charOf, agentOf });
  assert.deepEqual(p.forward, ['a']);
  assert.equal(p.blockedForward, 'Bravo');
  assert.deepEqual(p.backward, ['c']);
});

await ok('two-player ring: the one opponent is both primary and secondary, killed once', () => {
  const p = planKills({ winner: 'w', targets: T({ w: 'Alpha', a: 'Winner' }), charOf, agentOf });
  assert.deepEqual(p.order.map(o => o.agent), ['a']);
  assert.equal(p.closed, true);
});

await ok('a ghost is back only on positive evidence: a known room that is not the Underworld', () => {
  // 2026-12-08: a stalled keeper answered status with no room; read as "alive", two victims were
  // killed into a solve already under way.
  assert.equal(isBack({ ok: true, room: null, dead: false }), false);
  assert.equal(isBack({ ok: true, room: 1, dead: false }), false);
  assert.equal(isBack({ ok: false }), false);
  assert.equal(isBack({ ok: true, room: 153, dead: false }), true);
  assert.equal(isGhost({ ok: true, room: 1, dead: false }), true);
  assert.equal(isGhost({ ok: true, room: null, dead: true }), true);
  assert.equal(isGhost({ ok: true, room: null, dead: false }), false);
});

await ok('the next kill waits out the last node window, measured from the ghost return', () => {
  // 2026-12-08: Cccc killed 43 s into Jjjj's 60 s window found the node gone 31 s later.
  assert.equal(settleWait(null, 65, 1_000), 0);
  assert.equal(settleWait(1_000, 65, 1_000), 65_000);
  assert.equal(settleWait(1_000, 65, 50_000), 16_000);
  assert.equal(settleWait(1_000, 65, 70_000), 0);
});

await ok('the join plan lifts confinement, walks to Roq, says blade, verifies, and always restores the orders', async () => {
  const plain = await join_.steps({ agent: 'a', agents: ['a'] });
  assert.equal(plain[0].do, 'verify');                 // the posture: a confined keeper refuses the walk
  assert.equal(plain[1].to, ROQ_ROOM);
  assert.ok(plain.some(s => s.do === 'say' && s.text === 'blade'));
  assert.deepEqual(plain.filter(s => s.always).length, 1);
  assert.equal(plain.at(-1).always, true);             // the orders go back even when the join fails
  const home = await join_.steps({ agent: 'a', agents: ['a'], home: 52 });
  assert.equal(home.at(-2).to, 52);
  assert.equal(home.at(-2).always, true);
  assert.equal(home.at(-1).always, true);
});

await ok('the posture lifts confine_rooms and town trips, then puts back exactly what it found', async () => {
  const sent = [];
  const call = async (tool, args) => {
    sent.push(args);
    return args.action === 'status' ? { mode: 'farm', policy: { assignedRoom: 153, confineRooms: [153], townTrips: true } } : { ok: true };
  };
  const { set, restore } = errandPosture({ room: 110, label: 't' });
  const state = {};
  assert.equal((await set.fn({ agent: 'a', call, state })).ok, true);
  assert.deepEqual([sent[1].mode, sent[1].confine_rooms, sent[1].town_trips, sent[1].assigned_room], ['survive', [], false, 110]);
  assert.equal((await restore.fn({ agent: 'a', call, state })).ok, true);
  assert.deepEqual([sent[2].mode, sent[2].confine_rooms, sent[2].town_trips, sent[2].assigned_room], ['farm', [153], true, 153]);
  // nothing changed, nothing restored
  sent.length = 0;
  assert.equal((await restore.fn({ agent: 'a', call, state: {} })).ok, true);
  assert.equal(sent.length, 0);
});

await ok('the run plan: everyone gathers in the inn; only the winner has the killing step', async () => {
  const agents = ['w', 'a', 'b'];
  const p = { agents, winner: 'w', batch: 1, ghostWaitMin: 8, nodeWindowSec: 65, killBudgetSec: 120, gatherMin: 20, maxWaitMin: 360 };
  const w = await run.steps({ ...p, agent: 'w' }), a = await run.steps({ ...p, agent: 'a' });
  for (const plan of [w, a]) { assert.equal(plan[1].to, INN_ROOM); assert.equal(plan.at(-1).always, true); }
  assert.equal(w.length, a.length);
  assert.equal(w.filter(s => s.do === 'verify' && !s.always).length, 3);
  assert.ok(!w.some(s => s.do === 'walk' && s.to !== INN_ROOM));
  await assert.rejects(run.resolveAgents({ agents: ['a', 'b'], winner: 'w' }), /winner w must be one of agents/);
});

console.log(`m59-assassin-node-test: ${n} passed${roqKod && daggerKod ? '' : ' (no M59_ROOT: the kod text checks were skipped)'}`);
