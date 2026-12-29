import assert from 'node:assert/strict';
import { withPacketScope, bindPacketScope } from './m59-packet-scope.mjs';
import { startTacticalJob, tacticalJobStatus, selectTacticalExit, checkTacticalBinding,
  tacticalExitDescriptor } from './m59-tactical-job.mjs';
import { vetoSpared } from './m59-spare.mjs';
import { OF, blocksMovement } from './m59-parse.mjs';

let held = true, sent = [];
let queued;
withPacketScope(() => { if (!held) throw Error('lease expired'); }, () => {
  queued = bindPacketScope('move', () => sent.push('move'));
});
held = false;
assert.throws(queued, /expired/);
assert.deepEqual(sent, []);
bindPacketScope('attack', () => sent.push('survival'))();
assert.deepEqual(sent, ['survival']);
// A pump started inside a command may execute an unrelated job later. That job
// must clear the ambient scope, including for any packets its callback enqueues.
const unrelated = bindPacketScope('move', () => bindPacketScope('rest', () => 42)());
assert.equal(withPacketScope(() => { throw Error('wrong scope'); }, unrelated), 42);

const fixture = () => {
  const c = { selfId: 101, roomRsc: 111, room: { id: 201, security: -2,
    objects: new Map([[202, { id: 202, nameRsc: 20, flags: OF.ATTACKABLE, col: 4, row: 3 }]]) },
    self: { nameRsc: 10, col: 3, row: 3 },
    rsc: { get: id => ({ 10: 'Example', 20: 'Creature', 21: 'Replacement' })[id] },
    vitals: () => ({ health: { value: 100, max: 100 } }),
    attack: id => { sent.push(id); c.room.objects.delete(id); } };
  const exit = { kind: 'go', to: 8, stand_on: { col: 61.0009765625, row: 30.125 },
    how: 'exact door', reachable: false };
  const s = { name: 'unit-test', client: c, world: { room: { num: 7 }, exits: () => [exit] },
    need: () => c, movementWasCancelled: () => false,
    pacer: { submit: async (kind, fn) => { await Promise.resolve(); return bindPacketScope(kind, fn)(); } },
    standBeforeGo: async () => s.pacer.submit('rest', () => sent.push('stand')),
    faceToward: async () => s.pacer.submit('turn', () => sent.push('face')),
    leaveVia: async selected => {
      assert.equal(selected, exit);
      await s.pacer.submit('move', () => { c.room.id = 203; s.world.room.num = 8; });
      return { left: true };
    },
    startJob(kind, label, fn, opts) {
      if (this.job && !this.job.done) throw Error('busy');
      const job = this.job = { kind, label, ...opts, startedAt: Date.now(), generation: 0, done: false };
      job.promise = fn(0).then(r => { job.result = r; }, e => { job.error = e.message; })
        .finally(() => { job.done = true; job.finishedAt = Date.now(); });
      return job;
    } };
  const args = { order_id: '1'.repeat(32), control_token: '1'.repeat(32), lease_token: 'capability-1234567',
    action: 'attack', target: { object_id: 202, name: 'Creature' },
    binding: { agent: s.name, character: 'Example', player_id: 101, room: 7,
      room_resource_id: 111, room_security_u32: 4294967294 } };
  return { s, c, args, exit };
};
for (const action of ['attack', 'exit']) {
  sent = [];
  const { s, args, exit } = fixture();
  args.action = action;
  if (action === 'exit') args.target = tacticalExitDescriptor(exit);
  const receipt = startTacticalJob(s, { policy: {} }, args, () => {});
  await s.job.promise;
  assert.equal(s.job.error, undefined);
  assert.equal(tacticalJobStatus(s.job, { ...args, started_at: receipt.started_at }).state, 'completed');
  assert.throws(() => tacticalJobStatus(s.job, { ...args, started_at: receipt.started_at + 1 }), /exact accepted/);
}
for (const crossed of [true, false]) {
  const { s, c, args, exit } = fixture();
  exit.to = args.binding.room;
  args.action = 'exit'; args.target = tacticalExitDescriptor(exit);
  const door = { to: exit.to, col: exit.stand_on.col, row: exit.stand_on.row,
    arriveCol: 59.25, arriveRow: 30.125 };
  s.world.room.goExits = [door];
  s.crossSameRoomDoor = async (chosen, options) => {
    assert.equal(chosen, door); assert.equal(options.controlToken, args.order_id);
    await s.pacer.submit('move', () => {
      if (crossed) Object.assign(c.self, { col: door.arriveCol, row: door.arriveRow });
    });
    return { crossed };
  };
  const receipt = startTacticalJob(s, { policy: {} }, args, () => {});
  await s.job.promise;
  assert.equal(s.job.error, undefined);
  assert.equal(s.job.result.arrived, crossed);
  assert.equal(tacticalJobStatus(s.job, { ...args, started_at: receipt.started_at }).state,
    crossed ? 'completed' : 'failed', 'same-room door needs confirmed crossing');
}
// A long, healthy fight must not be reported complete after twenty swings.
{
  const { s, c, args } = fixture();
  let swings = 0;
  c.attack = id => { if (++swings === 25) c.room.objects.delete(id); };
  const receipt = startTacticalJob(s, { policy: {} }, args, () => {});
  await s.job.promise;
  assert.equal(swings, 25);
  assert.equal(s.job.result.target_gone, true);
  assert.equal(tacticalJobStatus(s.job, { ...args, started_at: receipt.started_at }).state, 'completed');
}
// The character's own "leave these alive" does not bind the person who leads it; a veto that stays ends the order aloud.
{
  const spared = () => { const f = fixture(); f.s.sparePatterns = () => ['creature']; let swings = 0;
    f.c.attack = id => { if (vetoSpared(f.s, f.c, id)) return false; if (++swings === 3) f.c.room.objects.delete(id); };
    f.swings = () => swings; return f; };
  const f = spared(); assert.equal(vetoSpared(f.s, f.c, 202), true, 'its own work spares it');
  startTacticalJob(f.s, { policy: {} }, f.args, () => {}); await f.s.job.promise;
  assert.equal(f.s.job.error, undefined); assert.equal(f.swings(), 3); assert.equal(f.s.job.result.target_gone, true);
  const held = fixture(); let tries = 0; held.c.attack = () => { tries++; return false; };
  startTacticalJob(held.s, { policy: {} }, held.args, () => {}); await held.s.job.promise;
  assert.match(held.s.job.error, /own rules hold back/); assert.equal(tries, 1);
}
for (const failure of ['cancel', 'authority', 'health', 'room', 'target', 'player', 'connection']) {
  const { s, c, args } = fixture();
  let denied = false;
  startTacticalJob(s, { policy: {} }, args, () => { if (denied) throw Error('lease lost'); });
  if (failure === 'cancel') s.job.cancelled = true;
  if (failure === 'authority') denied = true;
  if (failure === 'health') c.vitals = () => ({ health: { value: 10, max: 100 } });
  if (failure === 'room') c.room.id++;
  if (failure === 'target') c.room.objects.get(202).nameRsc = 21;
  if (failure === 'player') c.room.objects.get(202).flags |= OF.PLAYER;
  if (failure === 'connection') s.need = () => ({ ...c });
  sent = [];
  await s.job.promise;
  assert.ok(s.job.error, failure);
  assert.deepEqual(sent, [], failure);
}
// A JOURNEY THAT GOES ON: the same lease names a further room. By the same door the running job is kept and only
// its end moves; by another door, or with another lease, it is not.
for (const [name, more, expect] of [['same door', {}, 'extended'], ['between two hops', { next: 7 }, 'extended'], ['another door', { first: 5 }, 'new'],
  ['not my journey', { lease: 'someone-elses-1234' }, 'busy'], ['confined', { confine: [7, 8, 9] }, 'confined']]) {
  sent = []; const { s, c, args } = fixture(), courses = []; let end;
  Object.assign(args, { action: 'travel', target: { destination_room: 9 } });
  s.cancelMovement = () => { s.job.cancelled = true; end(); };
  s.world.route = () => ({ found: true, hops: [{ to: more.first ?? 8 }] });
  s.travel = (to, { course }) => { courses.push(course); course.next = more.next ?? 8; return new Promise(r => { end = () => r({ arrived: true }); }); };
  const keeper = { policy: more.confine ? { confineRooms: more.confine } : {} };
  const first = startTacticalJob(s, keeper, args, () => {}); await new Promise(r => setTimeout(r, 5));
  const again = { ...args, order_id: '2'.repeat(32), control_token: '2'.repeat(32), retarget: true, target: { destination_room: 10 }, ...(more.lease ? { lease_token: more.lease } : {}) };
  const got = await Promise.resolve().then(() => startTacticalJob(s, keeper, again, () => {})).catch(e => e); await new Promise(r => setTimeout(r, 5));
  if (expect === 'extended') { assert.deepEqual([got.extended, got.order_id, got.started_at], [true, args.order_id, first.started_at], name); assert.deepEqual(courses.map(k => k.to), [10], name); }
  else if (expect === 'new') { assert.equal(got.extended, undefined); assert.equal(got.order_id, again.order_id); assert.deepEqual(courses.map(k => k.to), [9, 10], name); }
  else { assert.match(got.message, expect === 'busy' ? /busy/ : /confinement/, name); assert.equal(courses[0].to, 9, name); assert.equal(s.job.cancelled, undefined, name); }
  end(); await s.job.promise;
}
// AN EXTENDED JOURNEY IS HELD BY THE SAME GUARD: a lost lease, low health or a stand down end it at the next packet.
for (const why of ['lease', 'health', 'stand down']) {
  sent = []; const { s, c, args } = fixture(); let held = true, go;
  Object.assign(args, { action: 'travel', target: { destination_room: 9 } }); s.world.route = () => ({ found: true, hops: [{ to: 8 }] });
  s.cancelMovement = () => { s.job.cancelled = true; };
  s.travel = async (to, { course }) => { course.next = 8; await new Promise(r => { go = r; }); await s.pacer.submit('move', () => sent.push('moved')); return { arrived: true }; };
  const authority = () => { if (!held) throw Error('lost movement; owner is keeper'); }, first = startTacticalJob(s, { policy: {} }, args, authority); await new Promise(r => setTimeout(r, 5));
  const id = '2'.repeat(32); assert.equal((await startTacticalJob(s, { policy: {} }, { ...args, order_id: id, control_token: id, retarget: true, target: { destination_room: 10 } }, authority)).extended, true);
  if (why === 'lease') held = false; else if (why === 'health') c.vitals = () => ({ health: { value: 30, max: 100 } }); else s.job.cancelled = true;
  sent = []; go(); await s.job.promise; assert.deepEqual(sent, [], why); assert.match(s.job.error, why === 'lease' ? /lost movement/ : why === 'health' ? /35%/ : /cancelled/);
  assert.notEqual(tacticalJobStatus(s.job, { ...args, started_at: first.started_at }).state, 'completed', why);
  if (why === 'lease') await assert.rejects(async () => startTacticalJob(s, { policy: {} }, { ...args, retarget: true }, authority).then?.(() => s.job.promise.then(() => { if (s.job.error) throw Error(s.job.error); })), /lost movement/);
}
// A WALK THAT IS LED ON: an aim beyond the old one follows it, without a stop; the way back, another room or lease does not.
{
  const { walkOnTo, walkCourse } = await import('./m59-tactical-job.mjs'), me = { col: 10, row: 10 };
  const job = over => ({ kind: 'move', leaseToken: 'L', tacticalId: 't', course: { to: { col: 20, row: 10 }, room: 7, over: false }, ...over });
  const next = (j, over = {}) => walkOnTo(j, { col: 28, row: 12, room: 7, leaseToken: 'L', me, ...over });
  assert.equal(next(job()), true);
  for (const [j, over, why] of [[job(), { col: 4 }, 'he turned back'], [job(), { room: 8 }, 'another room'], [job(), { leaseToken: 'M' }, 'another lease'], [job({ done: true }), {}, 'over'],
    [job({ cancelled: true }), {}, 'cancelled'], [job({ kind: 'travel' }), {}, 'a journey'], [job({ course: { to: { col: 20, row: 10 }, room: 7, over: true } }), {}, 'just ended'], [null, {}, 'none']]) assert.equal(next(j, over), false, why);
  const walked = [], j = job(); let end, stop = false;
  const run = walkCourse(j.course, to => { walked.push(to.col); return new Promise(r => { end = r; }); }, () => stop); next(j); next(j, { col: 30 }); end('first'); await new Promise(r => setTimeout(r, 1));
  assert.deepEqual(walked, [20, 30], 'the first aim is reached, then the newest'); next(j, { col: 40, me: { col: 21, row: 10 } }); stop = true; end('second');
  assert.equal(await run, 'second'); assert.deepEqual(walked, [20, 30], 'a cancelled walk goes nowhere else'); assert.equal(j.course.over, true);
}
// THE KEEPER KEEPS THE BOT ALIVE FIRST. On a trip of its own, on its way to a wall, or resting there: an order does not
// start over it, and an order that ends does not end it. (Each cancel made the keeper choose anew, often to log off.)
{
  const { endOwnWalk, requireNotToCover } = await import('./m59-tactical-job.mjs');
  const { chooseSurvivalDecision, currentSurvivalDecision } = await import('./m59-survival-decision.mjs');
  const { withMoveOrder, keeperOrigin } = await import('./m59-move-origin.mjs');
  const world = () => { const f = fixture(); f.s.cancelledMovementTokens = new Set(); f.s.movementGeneration = 3; f.cancels = 0; f.s.cancelMovement = () => { f.cancels++; return { cancelled: true }; }; Object.assign(f.args, { action: 'travel', target: { destination_room: 9 } }); return f; };
  const trip = world(), own = { policy: {}, inert: { why: 'travelling to 61', travelling: true } };      // out of a room that would kill it
  const authority = what => { throw Error(`RTS ${what} lost work; owner is inert:${own.inert.why}`); };
  for (const retarget of [false, true]) assert.throws(() => startTacticalJob(trip.s, own, { ...trip.args, ...(retarget ? { retarget } : {}) }, authority), /owner is inert:travelling/);
  assert.equal(trip.cancels, 0); assert.equal(trip.s.job, undefined, 'nothing was started and nothing was ended');
  // It begins while a leased journey runs: that journey ends, the trip does not.
  const late = world(), keeper = { policy: {}, inert: null }; let go;
  late.s.travel = async () => { await new Promise(r => { go = r; }); await late.s.pacer.submit('move', () => sent.push('moved')); };
  const receipt = startTacticalJob(late.s, keeper, late.args, what => { if (keeper.inert) authority(what); }); await new Promise(r => setTimeout(r, 5));
  keeper.inert = own.inert; sent = []; go(); await late.s.job.promise;
  assert.deepEqual([sent, late.cancels, late.s.job.cancelled, late.s.cancelledMovementTokens.has(late.args.control_token)], [[], 0, true, true]);
  assert.match(tacticalJobStatus(late.s.job, { ...late.args, started_at: receipt.started_at }).reason, /owner is inert:travelling/);
  // The keeper itself ends it, to rest at a wall: told as that, not as a failure of the way.
  for (const [origin, words] of [[keeperOrigin('play_dead'), /owner is inert:walking to cover/], [keeperOrigin('town_trip'), null], [{ source: 'operator', name: 'rts_controller' }, null]]) {
    const status = tacticalJobStatus({ tacticalId: 'i', controlToken: 'c', leaseToken: 'l', startedAt: 1, kind: 'travel', done: true, cancelled: true, cancelledBy: { by: origin, by_label: 'x', at: 1 } }, { order_id: 'i', control_token: 'c', lease_token: 'l', started_at: 1 });
    if (words) assert.match(status.reason, words); else assert.doesNotMatch(String(status.reason), /inert/); }
  { // What it says of itself: tired only when nothing else is wrong. The words change, not what happens.
    const { onlyTired } = await import('./m59-tactical-job.mjs');
    const s = (hp, vigor, ailments = [], damagedAt = 0) => ({ damagedAt, client: { vitals: () => ({ health: { value: hp, max: 200 }, vigor: { value: vigor } }), ailments: () => ailments } });
    assert.equal(onlyTired(s(200, 78)), ', only tired');
    assert.equal(onlyTired(s(200, 80)), ', only tired', 'the last moments of the rest');
    for (const other of [s(191, 78), s(200, 81), s(200, 78, ['poison']), s(200, 78, [], Date.now() - 1000), {}, null]) assert.equal(onlyTired(other), '');
    const status = tacticalJobStatus({ tacticalId: 'i', controlToken: 'c', leaseToken: 'l', startedAt: 1, kind: 'travel', done: true, cancelled: true, cancelledBy: { by: keeperOrigin('play_dead'), by_label: 'x', at: 1 } }, { order_id: 'i', control_token: 'c', lease_token: 'l', started_at: 1 }, Date.now(), s(200, 78));
    assert.equal(status.state, 'failed'); assert.match(status.reason, /owner is inert:walking to cover, only tired$/);
  }
  // On its way to a wall.
  const wall = world();
  await withMoveOrder(wall.s, { kind: 'shelter', to: 'r3c4', origin: keeperOrigin('shelter') }, async () => {
    assert.throws(() => startTacticalJob(wall.s, { policy: {} }, wall.args, () => {}), /owner is inert:walking to cover/); assert.equal(wall.s.job, undefined);
    endOwnWalk(wall.s, { policy: {} }, 'mine', 'test'); assert.equal(wall.cancels, 0);
  });
  requireNotToCover(wall.s, 'journey');
  // Resting there: its end leaves the choice alone.
  chooseSurvivalDecision(wall.s, { strategy: 'rest_safe', status: 'recovering', reason: 'hurt' }); const id = currentSurvivalDecision(wall.s).id;
  endOwnWalk(wall.s, { policy: {} }, 'mine', 'test'); assert.equal(wall.cancels, 0); assert.equal(currentSurvivalDecision(wall.s).id, id);
  const free = world(); endOwnWalk(free.s, { policy: {} }, 'mine', 'test'); assert.equal(free.cancels, 1, 'nothing to protect: as before');
}
{ // A FIGHT WAITS FOR THE WALL TOO: none is begun from a rest there, and one under way sends nothing more once the keeper has chosen a wall.
  const { chooseSurvivalDecision, currentSurvivalDecision, finishSurvivalDecision } = await import('./m59-survival-decision.mjs');
  const rest = fixture(); chooseSurvivalDecision(rest.s, { strategy: 'rest_safe', status: 'recovering', reason: 'hurt' }); sent = [];
  assert.throws(() => startTacticalJob(rest.s, { policy: {} }, rest.args, () => {}), /owner is inert:resting at a wall/); assert.equal(rest.s.job, undefined);
  finishSurvivalDecision(rest.s, currentSurvivalDecision(rest.s).id, 'recovered', 'well'); startTacticalJob(rest.s, { policy: {} }, rest.args, () => {}); await rest.s.job.promise;
  assert.equal(rest.s.job.error, undefined); assert.ok(sent.includes(202), 'well again, it fights');
  const mid = fixture(); sent = []; startTacticalJob(mid.s, { policy: {} }, mid.args, () => {}); chooseSurvivalDecision(mid.s, { strategy: 'nearest_refuge', status: 'approaching', reason: 'hurt' }); await mid.s.job.promise;
  assert.deepEqual(sent, []); assert.match(mid.s.job.error, /owner is inert:walking to cover/);
}
const { giveWayToKeeper, requireNotToCover, retreatMayGo } = await import('./m59-tactical-job.mjs');
{ // A RETREAT MAY END A REST AT A WALL, and only then: half its health, unhurt for 6 s, nothing near, a quiet room with a way to it.
  const body = ({ hp = 100, hitAgo = 60_000, foe = null, ails = [], hops = [{ to: 52 }] } = {}) => ({ damagedAt: Date.now() - hitAgo, world: { route: () => ({ hops }) },
    client: { selfId: 1, self: { col: 14, row: 39 }, vitals: () => ({ health: { value: hp, max: 200 } }), ailments: () => ails, room: { objects: new Map(foe ? [[9, { id: 9, flags: OF.ATTACKABLE, ...foe }]] : []) } } });
  const inn = { room: 52 };
  assert.equal(retreatMayGo(body(), inn), true); assert.equal(retreatMayGo(body({ foe: { col: 18, row: 39 } }), inn), true);
  for (const [what, b, to = inn] of [['under half', body({ hp: 99 })], ['just hit', body({ hitAgo: 5_000 })], ['a creature at 3', body({ foe: { col: 17, row: 41 } })], ['poisoned', body({ ails: ['poison'] })],
    ['no way', body({ hops: [] })], ['a room to fight in', body(), { room: 597 }], ['nobody', null]]) assert.equal(retreatMayGo(b, to), false, what);
  // With 85 % or more a creature beside the wall does not hold it; everything else still does.
  const beside = { hp: 170, foe: { col: 15, row: 39 } };
  assert.equal(retreatMayGo(body(beside), inn), true, '85 % goes past it'); assert.equal(retreatMayGo(body({ ...beside, hp: 169 }), inn), false, 'under 85 % it stays');
  for (const [what, more, to = inn] of [['just hit', { hitAgo: 5_000 }], ['poisoned', { ails: ['poison'] }], ['no way', { hops: [] }], ['a room to fight in', {}, { room: 597 }]])
    assert.equal(retreatMayGo(body({ ...beside, hp: 200, ...more }), to), false, `well, but ${what}`);
  const by = { foe: { col: 15, row: 39 } }; assert.equal(retreatMayGo(body(by), { riding: true }), true, 'on the way it walks past them'); assert.equal(retreatMayGo(body({ ...by, hitAgo: 100 }), { riding: true }), false, 'until one hits it');
}
{ // The Streets of Tos with an orc at its heels: the plan of a retreat does not turn round each time the orc is on the near side.
  const { Session } = await import('./m59-game.mjs'), { sharedRoomGeometry } = await import('./m59-roo.mjs'), { readFileSync } = await import('node:fs');
  const geo = sharedRoomGeometry(JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url), 'utf8')).rooms['50']);
  const first = (retreat, orc, done = false) => {
    const threats = Session.prototype.threatsHere.call({ job: { retreat, done }, client: { self: { col: 20, row: 47 } }, world: { objects: () => [{ name: 'orc', can: ['attack'], ...orc }] } });
    return { wide: threats[0].vision > 1, step: geo.path(47, 20, 54, 31, { threats }).steps[0].col };
  };
  assert.ok(first(undefined, { col: 22, row: 48 }).step < 20, 'any other walk gives it a berth: back west');
  assert.ok(first(true, { col: 22, row: 48 }).step > 20, 'a retreat goes on east');
  assert.equal(first(true, { col: 35, row: 30 }).wide, true, 'one that has not seen it is still given a berth'); assert.equal(first(true, { col: 22, row: 48 }, true).wide, true);
}
{ // The request says so to the keeper; any other journey does not.
  for (const retreat of [true, undefined]) { const { s, args } = fixture(), keeper = { policy: {} }; s.travel = async () => ({ arrived: true });
    startTacticalJob(s, keeper, { ...args, action: 'travel', target: { destination_room: 9 }, retreat }, () => {}); await s.job.promise;
    assert.equal(keeper.retreatAsked?.room, retreat ? 9 : undefined); assert.equal(s.job.retreat, retreat); }
}
{ // Out of a fight under way: it ends, and the retreat starts from there without being asked twice. Any other journey is told that he is busy.
  for (const retreat of [true, undefined]) { const { s, args } = fixture(); let end, woken = 0; s.pacer.wake = () => { woken++; }; s.travel = async () => ({ arrived: true });
    s.cancelMovement = () => { s.job.cancelled = true; setTimeout(end, 20); };
    s.job = { kind: 'attack', done: false, controlToken: 'x', leaseToken: args.lease_token, promise: new Promise(r => { end = r; }).then(() => { fight.done = true; }) }; const fight = s.job;
    const go = async () => startTacticalJob(s, { policy: {} }, { ...args, action: 'travel', target: { destination_room: 9 }, retreat }, () => {});
    if (!retreat) { await assert.rejects(go, /busy/); continue; }
    assert.equal((await go()).accepted, true); await s.job.promise; assert.equal(s.job.kind, 'travel'); assert.equal(s.job.result.arrived, true); assert.equal(woken, 1, 'a long leg that waits its turn does not hold it up'); }
}
// THE LED JOURNEY PAUSES WHILE THE KEEPER SEEKS OR HOLDS A WALL. It used to walk on beside the keeper: one follower was
// taken off its wall 120 times in four minutes and went from 192 to 151 health.
const { chooseSurvivalDecision, currentSurvivalDecision, finishSurvivalDecision } = await import('./m59-survival-decision.mjs');
for (const [strategy, status] of [['nearest_refuge', 'pending'], ['route_refuge', 'approaching'], ['rest_safe', 'recovering'], ['leave_room', 'approaching']]) {
  sent = []; const { s, args } = fixture(); let step, cancels = 0;
  Object.assign(args, { action: 'travel', target: { destination_room: 9 } }); s.cancelMovement = () => { cancels++; s.job.cancelled = true; };
  s.travel = async () => { for (let i = 0; i < 3; i++) { await new Promise(r => { step = r; }); await s.pacer.submit('move', () => sent.push(i)); } return { arrived: true }; };
  const first = startTacticalJob(s, { policy: {} }, args, () => {}), turn = () => new Promise(r => setTimeout(r, 5));
  await turn(); step(); await turn(); sent = sent.filter(x => x !== 'stand'); assert.deepEqual(sent, [0]);
  chooseSurvivalDecision(s, { strategy, status, reason: 'hurt' }); const id = currentSurvivalDecision(s).id;
  step(); await turn(); step(); await s.job.promise; assert.deepEqual(sent, [0], `${strategy}: no step beside the keeper's`);
  const st = tacticalJobStatus(s.job, { ...args, started_at: first.started_at }); const phase = status === 'recovering' ? /owner is inert:resting at a wall \(100%\)/ : /owner is inert:walking to cover/; assert.equal(st.state, 'failed'); assert.match(st.reason, phase, 'and names what it is at');
  assert.equal(cancels, 0, 'the keeper goes on'); assert.equal(currentSurvivalDecision(s).id, id);
  const next = { ...args, order_id: '3'.repeat(32), control_token: '3'.repeat(32) };
  assert.throws(() => startTacticalJob(s, { policy: {} }, next, () => {}), phase, 'and no new one starts');
  assert.throws(() => requireNotToCover(s, 'move-intent'), /owner is inert/);
  const walk = { ...s, job: { kind: 'move', done: false, controlToken: 'w', leaseToken: 'l', tacticalId: 'w', startedAt: 1 }, cancelledMovementTokens: new Set() };
  chooseSurvivalDecision(walk, { strategy, status, reason: 'hurt' }); assert.throws(() => giveWayToKeeper(walk, {}, 'w', 'move'), /owner is inert/);
  assert.ok(walk.cancelledMovementTokens.has('w')); walk.job.done = true; assert.match(tacticalJobStatus(walk.job, { order_id: 'w', control_token: 'w', lease_token: 'l', started_at: 1 }).reason, /owner is inert/, 'a walk within the room too');
  finishSurvivalDecision(s, id, 'recovered', 'rested'); startTacticalJob(s, { policy: {} }, next, () => {}); await turn(); step(); await turn(); sent = sent.filter(x => x !== 'stand'); assert.deepEqual(sent, [0, 0], 'it goes on when the keeper lets go');
  s.job.cancelled = true; step(); await s.job.promise;
}
// TRAVEL: the room changes, the lease does not. A refused packet ends the walk instead of being retried.
{
  const setup = () => {
    const f = fixture(); f.args.action = 'travel'; f.args.target = { destination_room: 9 };
    f.cancels = []; f.s.cancelMovement = (token, why) => { f.cancels.push([token, why]); f.s.job.cancelled = true; };
    f.s.travel = async (to, opts) => {
      f.travelled = { to, opts };
      for (const room of [8, 9]) for (let tries = 0; ; tries++) {
        try { await f.s.pacer.submit('move', () => { sent.push(room); f.c.room.id++; f.s.world.room.num = room; }); break; }
        catch (e) { f.retries = tries + 1; if (tries >= 2) return { arrived: false, reason: 'stumbled' }; }
      }
      return { arrived: true };
    };
    return f;
  };
  sent = []; const ok = setup(); const receipt = startTacticalJob(ok.s, { policy: {} }, ok.args, () => {}); await ok.s.job.promise;
  assert.deepEqual(sent.filter(Number.isFinite), [8, 9]); assert.equal(ok.travelled.opts.allowRescue, false); assert.equal(ok.travelled.opts.controlToken, ok.args.control_token);
  assert.equal(tacticalJobStatus(ok.s.job, { ...ok.args, started_at: receipt.started_at }).state, 'completed');
  assert.equal(ok.s.job.to, undefined, 'survival may not resume a leased journey after the lease');
  for (const why of ['lease', 'health']) {
    sent = []; const f = setup(); let held = true;
    const r = startTacticalJob(f.s, { policy: {} }, f.args, () => { if (!held) throw Error('lost movement; owner is keeper'); });
    if (why === 'lease') held = false; else f.c.vitals = () => ({ health: { value: 30, max: 100 } });
    await f.s.job.promise;
    const status = tacticalJobStatus(f.s.job, { ...f.args, started_at: r.started_at });
    assert.equal(status.state, 'failed'); assert.match(status.reason, why === 'lease' ? /owner is keeper/ : /35%/);
    assert.deepEqual(sent, []); assert.equal(f.cancels.length, 1);
  }
  for (const [target, keeper, why] of [[{ destination_room: 7 }, {}, /already/], [{ destination_room: 9, col: 1 }, {}, /exactly one/], [{ destination_room: 0 }, {}, /exactly one/], [{ destination_room: 9 }, { confineRooms: [7] }, /confinement/]]) {
    const f = setup(); f.args.target = target; assert.throws(() => startTacticalJob(f.s, { policy: keeper }, f.args, () => {}), why); assert.equal(f.s.job, undefined);
  }
}
const { s, args, exit } = fixture();
assert.throws(() => checkTacticalBinding(s, { binding: { ...args.binding, player_id: 999 } }), /identity/);
const target = tacticalExitDescriptor(exit);
assert.equal(selectTacticalExit([exit], target, 7), exit, 'go pocket is not refused');
assert.throws(() => selectTacticalExit([exit, exit], target, 7), /ambiguous/);
assert.throws(() => selectTacticalExit([exit], { ...target, col: 61 }, 7), /changed/);
assert.throws(() => selectTacticalExit([exit], target, 7, [7]), /confinement/);
assert.equal(selectTacticalExit([exit], target, 8), exit, 'same-room go uses position confirmation');
{ // Another bot's wording of the same door.
  const go = { kind: 'go', to: 9, stand_on: { col: 4, row: 5 }, reachable: false, how: 'mine' };
  const of = (e, more) => ({ ...tacticalExitDescriptor(e), ...more });
  assert.equal(selectTacticalExit([go], of(go, { how: 'theirs' }), 7), go, 'other words, same tile');
  for (const other of [{ destination_room: 8 }, { kind: 'region' }, { col: 5 }, { trigger: 'row < 3' }])
    assert.throws(() => selectTacticalExit([go], of(go, { how: 'theirs', ...other }), 7), /changed/, JSON.stringify(other));
  assert.throws(() => selectTacticalExit([go, { ...go, how: 'also mine' }], of(go, { how: 'theirs' }), 7), /ambiguous/);
  assert.equal(selectTacticalExit([go, { ...go, how: 'also mine' }], of(go), 7), go, 'word for word is no guess');
  const how = (c, r, side, n) => `walk_to {"col":${c},"row":${r}} (r${r}c${c}), fine-position at x=1, y=2 in KOD units, then cross ${side} — ${n} other square(s) on that boundary also cross`;
  const spot = (col, row) => ({ col, row, fine_stand_on: { x: col * 64, y: row * 64 }, edge_target: { x: 0, y: row * 64 }, fine_path: [], steps: 3 });
  const { col, row, steps, ...first } = spot(1, 20);
  const west = { kind: 'edge', direction: 'west', to: 70, stand_on: { col, row }, ...first, steps_away: steps, reachable: true, verified: true, alternates: [spot(1, 24), { ...spot(1, 28), grid_only: true }], how: how(1, 20, 'west', 2) };
  assert.equal(selectTacticalExit([west], of(west, { how: how(1, 20, 'west', 5) }), 7), west, 'same opening, other count');
  const theirs = { kind: 'edge', destination_room: 70, col: 1, row: 28, how: how(1, 28, 'west', 5), trigger: '' };
  const taken = selectTacticalExit([west], theirs, 7);
  assert.deepEqual([taken.stand_on, taken.fine_stand_on, taken.alternates.map(o => o.row)], [{ col: 1, row: 28 }, { x: 64, y: 28 * 64 }, [20, 24]], 'the clicked opening of the shared wall');
  assert.equal(taken.verified, false, 'with the doubt this bot has about that opening');
  for (const [other, why] of [[{ row: 32 }, 'an opening this bot does not know'], [{ destination_room: 71 }, 'another room'],
    [{ how: how(1, 28, 'north', 5) }, 'another wall at the same corner'], [{ how: 'somewhere' }, 'no wall named'], [{ kind: 'go' }, 'another kind']])
    assert.throws(() => selectTacticalExit([west], { ...theirs, ...other }, 7), /changed/, why);
  assert.throws(() => selectTacticalExit([west, { ...west, how: 'twin' }], theirs, 7), /ambiguous/, 'two walls fit');
  const zone = { kind: 'region', to: 27, stand_on: { col: 4, row: 16 }, reachable: true, trigger: 'row > 14', how: 'a', trigger_targets: [{ stand_on: { col: 2, row: 15 } }] };
  assert.equal(selectTacticalExit([zone], of(zone, { how: 'b', col: 2, row: 15 }), 7), zone);
  assert.throws(() => selectTacticalExit([zone], of(zone, { how: 'b', trigger: 'row > 40' }), 7), /changed/);
}
// Scenery on the nearest square beside the target: never aimed at, and a side that turns out blocked is left for another.
for (const [refuse, state, error] of [[['8,7'], 'completed'], [['8,7', '7,8', '9,7', '7,9', '8,9'], 'failed', /object_blocked/], [null, 'failed', /cancelled by its commander/]]) {
  sent = [];
  const { s, c, args } = fixture(), walks = [];
  Object.assign(c.self, { col: 4, row: 4 });
  Object.assign(c.room.objects.get(202), { col: 8, row: 8 });
  c.room.objects.set(300, { id: 300, flags: 1, col: 7, row: 7 });          // a fountain: MOVEON_NO, nothing to fight
  assert.equal(blocksMovement(1), true);
  s.world.approachSquare = () => ({ col: 7, row: 7 });
  s.world.geometry = { walkable: () => true, path: (r, k, row, col, { avoid }) => {
    assert(avoid.has('7,7')); return { found: true, steps: Array(Math.max(Math.abs(row - r), Math.abs(col - k)) + (col > 7 ? 1 : 0)) }; } };
  s.walkTo = async (col, row, { avoidSquares }) => {
    walks.push(`${row},${col}`); assert.deepEqual([...avoidSquares], ['7,7']);
    if (!refuse) return { arrived: false, reason: 'cancelled by its commander' };
    if (refuse.includes(`${row},${col}`)) return { arrived: false, reason: 'object_blocked' };
    Object.assign(c.self, { col, row }); return { arrived: true };
  };
  startTacticalJob(s, { policy: {} }, args, () => {});
  await s.job.promise;
  assert(!walks.includes('7,7'), 'the fountain is no place to stand'); assert.equal(new Set(walks).size, walks.length, 'no side twice');
  if (state === 'completed') { assert.equal(s.job.error, undefined); assert.equal(walks.length, 2); assert(sent.includes(202)); }
  else { assert.match(s.job.error, error); assert(!sent.includes(202)); assert(walks.length <= 4); if (!refuse) assert.equal(walks.length, 1); }
}
console.log('PASS tactical jobs: exact selected exit, PvE attack, queue guards, health/cancel/identity races and correlated status');
