import { readToolSource } from './autopilot/source.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Autopilot, HANDLED } from './m59-autopilot.mjs';
import { isCommander } from './m59-faculty-claim.mjs';

// Execute the keeper's actual dispatch cases with an offline Autopilot. This catches
// authority being written to the dormant broker shell, or a mismatched wire field.
const source = readToolSource(new URL('./m59-keeper-process.mjs', import.meta.url), 'utf8');
const start = source.indexOf("case 'autopilot_claim':");
const end = source.indexOf('// WHO IS ACTUALLY STANDING HERE', start);
assert.ok(start > 0 && end > start);
// Async, as the real handler is: a commander's claim waits until the body is free.
const AsyncFunction = (async () => {}).constructor;
const dispatch = new AsyncFunction('name', 'args', 'autopilot', 'json', 'stateCache', 'isCommander', 'errands',
  `switch (name) { ${source.slice(start, end)} }`);
const keeper = Object.assign(Object.create(Autopilot.prototype), {
  running: true, claims: new Map(), policy: {},
  s: { cancelMovement: () => ({ cancelled: true }) },
  note() {}, progress() {},
});
let result;
const call = (name, args) => { dispatch(name, args, keeper, x => { result = x; }, { invalidate() {} }, isCommander, { note() {}, released() {}, async end() { return {}; } }); return result; };
assert.deepEqual(call('autopilot_claim', { by: 'director', faculties: ['work', 'mortality'],
  lease_ms: 120000 }).granted, ['work']);
assert.ok(keeper.claims.get('work').until - Date.now() > 110000);
assert.ok(call('autopilot_busy', { by: 'director', kind: 'town', lease_ms: 300000 }).busy);
assert.equal(await keeper.passOutside({}), HANDLED, 'the socket owner stands down for a town job');
keeper.suspendedJourney = { to: 114 };
let resumed = 0;
keeper.resumeSuspendedJourney = async () => { resumed++; return HANDLED; };
assert.equal(await keeper.passOutside({}), HANDLED);
assert.equal(resumed, 1, 'a busy owner still gets its interrupted destination resumed');
// ...but NOT the keeper's own journey from before the operation began (2026-09-25 rehearsal: a
// held light-bearer resumed its pre-raid town trip and walked the raid's chalice out of the room).
keeper.suspendedJourney = { to: 104, at: keeper.busy.at - 60_000, why: 'town trip' };
assert.equal(await keeper.passOutside({}), HANDLED);
assert.equal(resumed, 1, 'a journey suspended before the busy operation began is not resumed');
assert.equal(keeper.suspendedJourney, null, 'and it is dropped, so it cannot resume later in the lease');
keeper.suspendedJourney = { to: 114, at: keeper.busy.at + 1 };
assert.equal(await keeper.passOutside({}), HANDLED);
assert.equal(resumed, 2, "the owner's own leg, suspended after the operation began, still resumes");
assert.deepEqual(call('autopilot_heartbeat', { by: 'director', lease_ms: 120000 }).renewed, ['work']);
assert.equal(call('autopilot_free', { by: 'stranger' }).refused, 'director owns it');
assert.equal(call('autopilot_free', { by: 'director' }).busy, null);
assert.deepEqual(call('autopilot_yield', { by: 'director' }).released, ['work']);
call('commander_claim', { by: 'rts', faculties: ['work'], leaseMs: 120000 });
assert.ok(keeper.claims.get('work').until - Date.now() <= 30000, 'RTS keeps its shorter lease');
{ // A PERSON CALLS A BOT THAT IS SAVING ITS LIFE. He leads it from that moment; the walk is not ended. A routine trip is.
  const { keepsAlive, keeperOrigin, liveMoveOrder } = await import('./m59-move-origin.mjs');
  const claim = new AsyncFunction('name', 'args', 'autopilot', 'json', 'stateCache', 'isCommander', 'session', 'errandHold', 'exceptionCancelRefusal', 'keepsAlive', 'liveMoveOrder', 'errands',
    `switch (name) { ${source.slice(start, end)} }`);
  const by = 'commander:1:lease_a', args = { by, faculties: ['work', 'movement', 'economy', 'social'], leaseMs: 20000, pauseOthers: true };
  const run = async (trip, order = null) => {
    const ended = [], s = { cancelMovement: () => ({}), moveOrder: order }, a = Object.assign(Object.create(Autopilot.prototype), { running: true, claims: new Map(), policy: {}, s, note() {}, progress() {}, clearSurvivalJam() {},
      inert: trip && { why: 'travelling to 61', travelling: true, origin: keeperOrigin(trip) }, cancelJourney(why) { ended.push(why); this.inert = null; } });
    let out; const from = Date.now(); const done = claim('commander_claim', args, a, x => { out = x; }, { invalidate() {} }, isCommander, s, null, () => null, keepsAlive, liveMoveOrder, { note() {} });
    return { a, s, ended, done, get out() { return out; }, ms: () => Date.now() - from };
  };
  const life = await run('survival_exit'); await life.done;
  assert.deepEqual([life.out.granted.length, life.ended.length, !!life.a.inert, life.ms() < 500], [4, 0, true, true], 'granted at once, and the walk goes on');
  assert.equal(life.a.facultyOwner('work'), 'inert:travelling to 61', 'so his orders are told to wait');
  const town = await run('town_trip'); await town.done; assert.deepEqual([town.out.granted.length, town.ended.length], [4, 1]);
  const nested = await run('town_trip', { kind: 'shelter', origin: keeperOrigin('shelter') }); await new Promise(r => setTimeout(r, 200));
  assert.equal(nested.ended.length, 0, 'on its way to a wall during a routine trip'); nested.s.moveOrder = null; await nested.done; assert.equal(nested.ended.length, 1, 'after it the routine trip ends');
}
{ // WHAT ENDS A LEAD, on the broker's own heartbeat code. Not one slow or logged-off bot; at once: handed back,
  // taken over by right, gone for good.
  const { heartbeatRow, CommanderLeaseStore, COMMANDER_FACULTIES } = await import('./m59-rts-command.mjs');
  const text = readToolSource(new URL('./m59-broker.mjs', import.meta.url), 'utf8'), from = text.indexOf('      const wait = { timeoutMs: 5_000 };'), to = text.indexOf('lease_token: record.token };', from);
  assert.ok(from > 0 && to > from);
  const beat = new AsyncFunction('a', 'record', 'commanderLeases', 'COMMANDER_DEFAULT_TTL_MS', 'COMMANDER_FACULTIES', 'heartbeatRow', 'routedSession', 'humanHeldNow', 'exactRosterAuthority', 'requireControlEndpoint', 'commanderKeeper', 'KeeperProxy', 'releaseCommanderClaims', 'commanderLeaseView', 'commanderKeeperState', 'leadLost',
    text.slice(from, to) + 'lease_token: record.token };');
  const world = () => {
    let t = 1000; const store = new CommanderLeaseStore({ now: () => t }), released = [], bots = {}, lost = new Map();
    class Proxy_ { constructor() { this.running = false; this.alive = true; this.renew = async () => ({ renewed: [...COMMANDER_FACULTIES] }); }
      _processAlive() { return this.alive; } _expectedIdentity() { return { pid: this.pid ?? 11 }; } heartbeatFaculties(o) { return this.renew(o); } }
    for (const n of ['a', 'b']) bots[n] = { keeper: new Proxy_(), person: false, session: { need() { throw new Error('not in game'); } } };
    const record = store.issue({ server: {}, agents: ['a', 'b'].map(agent => ({ agent, character: agent })), owner: 'me' });
    const go = () => beat({}, record, store, 20000, COMMANDER_FACULTIES, heartbeatRow, n => bots[n].session, async n => bots[n].person, () => {}, () => {}, n => bots[n].keeper, Proxy_,
      async (_r, rows) => { released.push(...rows.map(x => x.agent)); }, (_r, outcomes) => ({ agents: outcomes }), () => ({}), lost);
    return { store, record, released, bots, lost, go, at: v => { t = v; } };
  };
  const held = out => out.agents.map(x => x.granted).join();
  { const w = world(); assert.equal(held(await w.go()), 'true,true', 'out of the game to save its life'); assert.deepEqual(w.released, []); }
  { const w = world(); w.bots.a.keeper.renew = async () => { throw new Error('timeout'); }; const out = await w.go(); assert.equal(held(out), 'true,true'); assert.equal(out.agents[0].waiting_for, 'timeout'); }
  { const w = world(); w.bots.a.keeper.renew = async () => { w.at(24000); return { renewed: [...COMMANDER_FACULTIES] }; }; w.at(20000); assert.equal(held(await w.go()), 'true,true', 'asked in time, answered late'); }
  for (const [why, change, words] of [['a person took the controls', b => { b.person = true; }, /took the controls/], ['another owner by right', b => { b.keeper.renew = async () => ({ renewed: ['work'] }); }, /no longer owned/],
    ['its keeper has ended', b => { b.keeper.alive = false; }, /has stopped/], ['no keeper', b => { b.keeper = null; }, /no longer available/], ['no such bot any more', b => { b.session = null; }, /absent/]]) {
    const w = world(); change(w.bots.a); const out = await w.go();
    assert.equal(held(out), 'false,true', why); assert.match(out.agents[0].blocked_reason, words); assert.deepEqual(w.released, ['a'], `${why}: at once, and only that one`); assert.equal(w.store.activeForAgent('a'), null); assert.ok(w.store.activeForAgent('b')); }
  { // A rolling restart: the old process ends, or the new one is already there and knows of no claim. The player reads that, not that he lost them.
    const { plain } = await import('./m59-plain-words.mjs');
    for (const change of [k => { k.alive = false; }, k => { k.pid = 12; k.renew = async () => ({ renewed: [] }); }]) {
      const w = world(); await w.go(); change(w.bots.a.keeper); const out = await w.go();
      assert.equal(held(out), 'false,true'); assert.equal(plain(out.agents[0].blocked_reason), 'they are restarting; call them again in a moment'); assert.equal(plain(w.lost.get('a').why), 'they are restarting; call them again in a moment'); }
  }
  { const w = world(); w.bots.a.keeper.renew = async () => { w.store.release(w.record.token); return { renewed: [...COMMANDER_FACULTIES] }; };
    await assert.rejects(w.go(), /released/, 'handed back while a heartbeat was under way'); assert.equal(w.store.activeForAgent('a'), null); await assert.rejects(w.go(), /released/); }
}
const broker = readToolSource(new URL('./m59-broker.mjs', import.meta.url), 'utf8');
assert.match(broker, /s instanceof KeeperProxy && \['claim', 'heartbeat', 'yield', 'busy', 'free'\][\s\S]{0,200}keeperAction/);
assert.match(broker, /committed: s instanceof KeeperProxy \? st\?\.committed/,
  'the fleet board reports the actual socket owner commitment');
console.log('keeper authority dispatch and busy gate regressions passed');
