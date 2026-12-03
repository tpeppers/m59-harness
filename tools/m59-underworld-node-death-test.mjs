#!/usr/bin/env node
// Offline: the keeper's Underworld node on death (m59-underworld-node-death.mjs, passUnderworld).
// Pins: first death without the node -> attempt; a character with it -> no attempt; a failed
// attempt -> the ordinary escape runs and the tries are capped; policy off -> no attempt.
// Opens no socket; node memory goes to a temporary directory.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'm59-uwnode-'));
process.env.M59_NODE_MEMORY_DIR = dir;
const { underworldNodeOnDeath, underworldNodeDecision, normUnderworldNode, UNDERWORLD_NODE_BIT,
        UNDERWORLD_NODE_MAX_ATTEMPTS } = await import('./m59-underworld-node-death.mjs');
const { readNodeMemory, updateNodeMemory } = await import('./m59-node-memory.mjs');
const { Autopilot } = await import('./m59-autopilot.mjs');
const { HANDLED } = await import('./m59-autopilot.mjs');

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed++; };

function session(character, { room = 1 } = {}) {
  return {
    credentials: { host: '127.0.0.1', port: 15959 }, name: character,
    walkFine() {}, confirmPosition() {}, movementWasCancelled() { return false; }, validateFineTarget() {},
    pacer: { submit: (_k, f) => f() }, world: { geometry: {}, room: { num: room } },
    client: { activate() {}, me: { name: character } },
    need() { throw new Error('probe: ordinary escape reached'); },
  };
}

try {
  // ── the pure decision ──────────────────────────────────────────────────────────────
  const blank = { mask: 0, known_mask: 0, observations: {} };
  eq(underworldNodeDecision({ memory: blank }).attempt, true, 'first death without the node attempts');
  eq(underworldNodeDecision({ enabled: false, memory: blank }).attempt, false, 'policy off: no attempt');
  eq(underworldNodeDecision({ memory: { mask: 128, known_mask: 128, observations: {} } }).attempt, false,
     'a character with the node does not attempt');
  eq(underworldNodeDecision({ memory: { ...blank, attempts: { 128: { count: UNDERWORLD_NODE_MAX_ATTEMPTS } } } }).attempt,
     false, 'the cap ends retries');
  eq(underworldNodeDecision({ memory: null }).attempt, false, 'unreadable memory is not a guess');
  eq(underworldNodeDecision({ memory: blank, ready: { ok: false, why: 'x' } }).attempt, false, 'unready session');
  eq(normUnderworldNode(null), true, 'null resets to on');
  eq(normUnderworldNode(false), false, 'false is off');
  assert.throws(() => normUnderworldNode('maybe')); passed++;

  // ── a session without the walk (every existing fake) is skipped, never run ─────────
  let ran = 0;
  const bare = await underworldNodeOnDeath({ s: { client: {} }, character: 'X', run: async () => { ran++; } });
  eq([bare.attempted, ran], [false, 0], 'a session that cannot walk is not attempted');

  // ── first death without the node -> attempt; success records melded ────────────────
  const who = { server: '127.0.0.1:15959', character: 'Alpha' };
  const sA = session('Alpha');
  const first = await underworldNodeOnDeath({ s: sA, character: 'Alpha', run: async (s, o) => {
    ran++; ok(o.exit === true && o.maxMs <= 300_000, 'exits through the rip, bounded');
    o.onEvent({ kind: 'activate_node', verdict: { verdict: 'melded' } });
    s.world.room.num = 584;
    return { complete: true, status: 'melded', escaped: true, exit_room: 584, mana_grant: 5 };
  } });
  eq([first.attempted, first.left, first.arrived_in, first.status], [true, true, 584, 'melded'], 'first death melds and leaves');
  let mem = await readNodeMemory(who);
  ok(mem.mask & UNDERWORLD_NODE_BIT, 'node memory now holds NODE_CORPSENODE');
  eq(mem.attempts[UNDERWORLD_NODE_BIT].count, 1, 'one attempt recorded');
  // second death: already has it
  const again = await underworldNodeOnDeath({ s: session('Alpha'), character: 'Alpha', run: async () => { throw new Error('must not run'); } });
  eq(again.attempted, false, 'second death of a bonded character does not attempt');
  ok(/already has/.test(again.why), 'and says why');

  // ── "already bonded" from the server is recorded as having it ──────────────────────
  await underworldNodeOnDeath({ s: session('Beta'), character: 'Beta', run: async (s, o) => {
    o.onEvent({ kind: 'activate_node', verdict: { verdict: 'already' } }); s.world.room.num = 370;
    return { complete: true, status: 'already', escaped: true, exit_room: 370 };
  } });
  mem = await readNodeMemory({ server: who.server, character: 'Beta' });
  eq(mem.observations[UNDERWORLD_NODE_BIT].status, 'already', 'already bonded is remembered');

  // ── failed attempt -> fallback; capped ─────────────────────────────────────────────
  const fail = async () => { throw new Error('corpse_node_window_expired'); };
  const g1 = await underworldNodeOnDeath({ s: session('Gamma'), character: 'Gamma', run: fail });
  eq([g1.attempted, g1.left], [true, false], 'a failed attempt leaves the escape to the caller');
  ok(/window_expired/.test(g1.error), 'the failure is named');
  const g2 = await underworldNodeOnDeath({ s: session('Gamma'), character: 'Gamma', run: fail });
  eq(g2.attempted, true, 'one more death gets one retry');
  let g3ran = 0;
  const g3 = await underworldNodeOnDeath({ s: session('Gamma'), character: 'Gamma', run: async () => { g3ran++; } });
  eq([g3.attempted, g3ran], [false, 0], 'no third attempt, ever');
  mem = await readNodeMemory({ server: who.server, character: 'Gamma' });
  eq([mem.attempts[UNDERWORLD_NODE_BIT].count, mem.mask & UNDERWORLD_NODE_BIT], [2, 0], 'two tries, no node believed');
  ok(/failed: corpse_node_window_expired/.test(mem.attempts[UNDERWORLD_NODE_BIT].last_outcome), 'outcome kept');
  // A failure AFTER the bond (exit refused) still remembers the bond.
  await underworldNodeOnDeath({ s: session('Delta'), character: 'Delta', run: async (s, o) => {
    o.onEvent({ kind: 'activate_node', verdict: { verdict: 'melded' } }); throw new Error('corpse_node_exit_not_confirmed');
  } });
  mem = await readNodeMemory({ server: who.server, character: 'Delta' });
  ok(mem.mask & UNDERWORLD_NODE_BIT, 'a bond observed before a failed exit is still remembered');
  // An attempt is not a belief: the mask is untouched by attempt rows.
  await updateNodeMemory({ server: who.server, character: 'Eps' }, { kind: 'attempt', node: 'corpse', phase: 'start', evidence: 't' });
  mem = await readNodeMemory({ server: who.server, character: 'Eps' });
  eq([mem.mask, mem.known_mask], [0, 0], 'attempt rows change no node belief');

  // ── the keeper pass: real passUnderworld, faked body ───────────────────────────────
  const notes = [];
  const keeper = (s, policy = {}) => Object.assign(Object.create(Autopilot.prototype), {
    s, policy, tally: { deaths: 0, rooms_moved: 0 }, money: { carried_at_death: 0 }, lastSeenPurse: 0,
    passes: 1, passStartedAt: Date.now(), recent5: [],
    who: () => s.client.me.name, safety: () => ({ fleeAt: 0.4 }), recentText: () => [],
    note: (what, detail) => notes.push({ what, detail }), writePostMortem: () => null,
    awaitDeathBroadcast: async () => null, postMortem() { throw new Error('no record offline'); },
    journeyEndedInADeath() {}, answerWhere: async () => {},
    progress() {}, noProgress() {},
  });
  const room = { num: 1, name: 'The Underworld' };
  // success: the rip is the exit, the ordinary escape is never reached
  const sZ = session('Zeta'), kZ = keeper(sZ);
  let zRan = 0;
  kZ.underworldNodeRunner = async (s, o) => { zRan++; o.onEvent({ kind: 'activate_node', verdict: { verdict: 'melded' } });
    s.world.room.num = 584; return { complete: true, status: 'melded', escaped: true, exit_room: 584 }; };
  eq(await kZ.passUnderworld({ s: sZ, c: sZ.client, room }), HANDLED, 'the pass handles the death');
  eq(zRan, 1, 'the node walk ran once');
  const esc = notes.find(n => n.what === 'escaped the underworld');
  ok(esc && esc.detail.underworld_node === 'melded' && esc.detail.to === 584, 'escape noted with the node verdict');
  ok(kZ.recoverUntilWhole === true, 'ordinary recovery still follows');
  // failure: falls back to the ordinary escape in the same pass
  const sH = session('Eta'), kH = keeper(sH);
  kH.underworldNodeRunner = fail;
  await assert.rejects(kH.passUnderworld({ s: sH, c: sH.client, room }), /probe: ordinary escape reached/,
    'a failed node attempt falls through to the ordinary escape'); passed++;
  // a later pass of the same death does not try again
  let hRan = 0; kH.underworldNodeRunner = async () => { hRan++; };
  await assert.rejects(kH.passUnderworld({ s: sH, c: sH.client, room }), /probe: ordinary escape reached/); passed++;
  eq(hRan, 0, 'a second pass of the same death goes straight to the ordinary exit');
  // policy off: never runs
  const sO = session('Theta'), kO = keeper(sO, { underworldNode: false });
  let oRan = 0; kO.underworldNodeRunner = async () => { oRan++; };
  await assert.rejects(kO.passUnderworld({ s: sO, c: sO.client, room }), /probe: ordinary escape reached/); passed++;
  eq(oRan, 0, 'underworld_node false: no attempt');
  // the default policy carries the key ON
  ok(/\n\s+underworldNode: true,/.test(readFileSync(new URL('./m59-autopilot.mjs', import.meta.url), 'utf8')),
     'the default policy carries underworldNode: true');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`m59-underworld-node-death-test: ${passed} passed`);
