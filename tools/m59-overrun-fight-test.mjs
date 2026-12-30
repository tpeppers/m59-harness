#!/usr/bin/env node
// A FIGHT THE LADDER STOPPED WAITING FOR DOES NOT WALK A BODY THAT SURVIVAL HAS TAKEN.
//
//   node tools/m59-overrun-fight-test.mjs
//
// Offline. The real runStageBounded, body authority, continueSurvivalDecision, leaveRoomForRecovery and
// takeRecoverySpot; the walks are loops that stop where the real walkers stop (the movement generation) and send
// through the real packet guard (bodyAuthority).
//
// PROD 2026-12-30, Ko'catan 2115. Scooter's passFarm overran at 30 s, Bunsen's passFightBack at 15 s. Each next pass took a
// wall and rested; the old fight kept walking on the same movement generation and pulled the body off that wall, then off
// its way out of the room, one step each: r11c21, r12c23, r11c20, r12c25, r11c19, r12c26. Both died.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.M59_HEALING_DIR = mkdtempSync(join(tmpdir(), 'm59-overrun-'));

const { Autopilot, STAGE_OVERRAN } = await import('./m59-autopilot.mjs');
const { bodyAuthority, withBodyStage } = await import('./m59-body-command.mjs');
const { attachSurvivalDecisions, chooseSurvivalDecision, currentSurvivalDecision } = await import('./m59-survival-decision.mjs');

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) pass++; else fail++;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail && !cond ? ' -- ' + detail : ''}`);
};
const wait = ms => new Promise(r => setTimeout(r, ms));

function body() {
  const steps = [], notes = [], cancels = [];
  const self = { id: 1, row: 12, col: 19 };
  const c = { state: 'game', selfId: 1, self, room: { id: 1091, objects: new Map() }, ailments: () => [],
              vitals: () => ({ health: { value: 95, max: 150 }, vigor: { value: 150, max: 200 } }) };
  const s = { name: 'overrun', client: c, live: true, movementGeneration: 12, combat: null,
    world: { room: { num: 2115 }, exits: () => [{ kind: 'go', to: 2013, stand_on: { row: 45, col: 24 }, steps_away: 33, reachable: true }] },
    movementWasCancelled: g => g !== s.movementGeneration,
    cancelMovement: (_t, why, opts) => { cancels.push({ why, ...opts }); s.movementGeneration++; return { cancelled: true }; } };
  // One walker: its generation is read when it starts, and every step passes the packet guard.
  const walk = async (who, n, { onStep = () => {} } = {}) => {
    const g = s.movementGeneration;
    for (let i = 0; i < n; i++) {
      await wait(4);
      if (s.movementWasCancelled(g)) return { arrived: false, cancelled: true };
      bodyAuthority(s).guard();
      steps.push(who); onStep();
    }
    return { arrived: true };
  };
  const k = Object.assign(Object.create(Autopilot.prototype), {
    s, policy: { confineRooms: [2115, 2013] }, passes: 1, tally: {}, hold: null, mode: 'farm',
    note: (w, d) => notes.push({ w, d }), progress() {}, noProgress() {}, safety: () => ({ fleeAt: 0.3 }),
    facultyHeld: () => false, operatorSurvivalStandDown: () => false, checkFreeze: () => false,
    currentRecoveryWall: () => null, rememberSurvivalJam: () => null, blinkPastSurvivalJam: async () => false,
    escapeIfWedgedAndHurt: async () => false, lureSparedBlocker: async () => false, inReachOfUs: () => [],
    armedForSure: () => false, retreatGoesOn: () => false, criticalEdgeExits: () => [], noteWalkBlocked() {},
    travel: async () => { self.row = 12; return walk('exit', 12, { onStep: () => self.row++ }); } });
  attachSurvivalDecisions(s, { onCancel: () => ({ strategy: 'reassess_survival', reason: 'cancelled', reason_code: 'x' }), epoch: 'test' });
  return { k, s, steps, notes, cancels, walk };
}
// The real ladder wait on a rung that keeps walking after its deadline.
async function overrun(b, stage) {
  process.env.M59_STAGE_DEADLINE_MS = '20';
  let ended = null;
  b.k[stage] = () => b.walk('old fight', 60).then(r => { ended = r; return r; }, e => { ended = e; throw e; });
  const verdict = await b.k.runStageBounded(stage, {});
  delete process.env.M59_STAGE_DEADLINE_MS;
  return { verdict, ended: () => ended };
}
const leave = b => chooseSurvivalDecision(b.s, { strategy: 'leave_room', status: 'pending',
  reason: 'hit while resting at a wall the attackers reach', reason_code: 'one_logoff_spent_wall_reached' });

for (const stage of ['passFarm', 'passFightBack']) {
  console.log(`\n${stage} overran, and the body leaves the room`);
  const b = body(), old = await overrun(b, stage);
  ok('the ladder stopped waiting and the fight is still walking', old.verdict === STAGE_OVERRAN && b.k.stageInFlight.has(stage));
  const d = leave(b), from = b.steps.length;
  const handled = await b.k.continueSurvivalDecision();
  const during = b.steps.slice(from);
  ok('the walk out arrives', handled === true && during.filter(w => w === 'exit').length === 12, JSON.stringify(during));
  ok('and the old fight took no step in it', !during.includes('old fight'), during.join(','));
  ok('the decision survived its own cancel', d.ended_at != null ? d.outcome === 'left_room' : currentSurvivalDecision(b.s) == null,
    JSON.stringify({ outcome: d.outcome }));
  await wait(20);
  ok('the old fight ended, so the farm may run again', !b.k.stageInFlight.has(stage) && old.ended() != null);
  ok('it is said once and counted', b.notes.filter(n => /overrun fight/.test(n.w)).length === 1 && b.k.tally.overrun_fights_fenced === 1);
}

console.log('\nthe rest at a wall, and the walk to one');
{
  const b = body(); await overrun(b, 'passFarm');
  const from = b.steps.length;
  // Off the wall by the time the dispatcher looks: what matters here is that nothing keeps walking under the rest.
  chooseSurvivalDecision(b.s, { strategy: 'rest_safe', status: 'recovering', reason: 'a wall before a rest' });
  await b.k.continueSurvivalDecision();
  await wait(40);
  ok('a rest stops the old fight', !b.steps.slice(from).includes('old fight'), b.steps.slice(from).join(','));

  const t = body(); await overrun(t, 'passFarm');
  t.k.adoptRecoveryWall = () => false;
  t.k.takeSafeSpot = async () => t.walk('wall', 8).then(() => ({ took: false }));
  const at = t.steps.length;
  await t.k.takeRecoverySpot('hurt in a room that spawns monsters');
  ok('so does the walk to a wall', t.steps.slice(at).join() === Array(8).fill('wall').join(), t.steps.slice(at).join(','));
}

console.log('\nan older walk nobody overran (a script or a person asked for it)');
{
  const b = body();
  b.s.moveOrder = { kind: 'walk', generation: 12, origin: { source: 'mcp', name: 'walk_to' } };
  const outside = b.walk('outside', 60).catch(() => null);
  const d = leave(b);
  await b.k.continueSurvivalDecision();
  await outside;
  ok('it ends when the body leaves the room', b.steps.filter(w => w === 'outside').length <= 1, b.steps.join(','));
  ok('and the cancel names this decision as the one to keep', b.cancels.length === 1 && b.cancels[0].preserveId === d.id);
}

console.log('\nwhat is not fenced');
{
  const b = body(); await overrun(b, 'passFarm');
  const token = b.k.stageTokens.get('passFarm');
  const own = withBodyStage(b.s, 'a nested helper', () => b.k.fenceOverrunFights('its own refuge'), token);
  ok('a fight that is itself taking cover, however deeply nested', own === false && !token.cancelled && !b.cancels.length);
  b.s.movementGeneration++; await wait(20);

  const e = body(); await overrun(e, 'passErrand');
  ok('a town trip', e.k.fenceOverrunFights('resting') === false && !e.cancels.length);
  e.s.movementGeneration++; await wait(20);

  const n = body();
  ok('nothing in flight, nothing cancelled', n.k.fenceOverrunFights('resting') === false && !n.cancels.length && !n.notes.length);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
