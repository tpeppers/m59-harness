#!/usr/bin/env node
// Legacy keeper pull rotation. Offline: no broker/server/fleet mutations.

import './m59-test-ledger.mjs';
import assert from 'node:assert/strict';
import {
  Autopilot, claimExclusiveSpot, crowdedSquares, releaseSpot,
  spotClaimedByAnotherExclusive,
} from './m59-autopilot.mjs';
import { beginPullProgress } from './m59-pull-progress.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    console.error(`FAIL  ${name}: ${error.message}`);
    process.exitCode = 1;
  }
}

function keeper() {
  const target = { id: 10, col: 15, row: 5, nameRsc: 10 };
  const objects = new Map([[10, target], [11, { id: 11, col: 20, row: 5, nameRsc: 11 }]]);
  const k = Object.create(Autopilot.prototype);
  Object.assign(k, {
    policy: {}, pullTargetCooldowns: new Map(), pullsWithoutContact: 0,
    foeId: 10, hold: { room: 544, col: 5, row: 5, quarry_id: 10 },
    noWallRooms: new Map(), notes: [], progressLog: [],
    s: {
      name: 'pull-follow-test',
      client: { room: { objects }, rsc: { get: id => id === 10 ? 'rat A' : 'rat B' } },
      world: { room: { num: 544, name: 'Valley of Ileria' } },
    },
    note(what, detail) { this.notes.push({ what, ...detail }); },
    progress(what) { this.progressLog.push(what); },
    noProgress(what) { this.progressLog.push('! ' + what); },
    releaseHold() { this.hold = null; this.pendingPull = null; },
    async takeSafeSpot(_why, quarry) {
      this.takenFor = quarry.id;
      this.hold = { room: 544, col: quarry.id, row: 6, quarry_id: quarry.id };
      return { took: true, spot: this.hold };
    },
  });
  const now = 1_000;
  k.pendingPull = {
    at: now, waitUntil: now + 60_000, target: 'rat A', target_id: 10, steps: 10,
    ...beginPullProgress(target, { room: 544, col: 5, row: 5 }, { now }),
  };
  return k;
}

await test('pending pull samples the exact id and detects three non-closing positions', () => {
  const k = keeper();
  for (const now of [4_000, 7_000]) {
    const waiting = k.pendingPullWait(now);
    assert.equal(waiting.stalled, false);
  }
  const stalled = k.pendingPullWait(10_000);
  assert.equal(stalled.stalled, true);
  assert.equal(stalled.target_position.col, 15);
  assert.equal(stalled.non_closing_samples, 3);
});

await test('a closer live position resets the non-closing count', () => {
  const k = keeper();
  k.pendingPullWait(4_000);
  k.s.client.room.objects.get(10).col = 13;
  const closer = k.pendingPullWait(7_000);
  assert.equal(closer.closer, true);
  assert.equal(closer.non_closing_samples, 0);
  k.s.client.room.objects.get(10).col = 12;
  assert.equal(k.pendingPullWait(10_000).stalled, false);
});

await test('stalled quarry rotates target and wall without condemning the old wall', async () => {
  const k = keeper();
  const waiting = { ...k.pendingPull, stalled: true, non_closing_samples: 3 };
  const result = await k.switchFromStalledPull(
    waiting,
    [...k.s.client.room.objects.values()],
    'three sampled checks made no progress',
  );
  assert.equal(result.switched, true);
  assert.equal(k.takenFor, 11);
  assert.equal(k.hold.quarry_id, 11);
  assert.ok(k.pullTargetCooling(544, 10), 'old target was not cooled');
  assert.equal(k.noWallRooms.size, 0, 'stalled target condemned the room');
});

await test('contact from another id cannot close the pulled target experiment', () => {
  const k = keeper();
  assert.equal(k.pullConverted(11, 'rat B'), false);
  assert.equal(k.pendingPull.target_id, 10);
  assert.equal(k.pullConverted(10, 'rat A'), true);
  assert.equal(k.pendingPull, null);
});

await test('legacy pull occupancy still recognizes a morphed player id', () => {
  const objects = new Map([[50, { id: 50, col: 19, row: 74, flags: 0 }]]);
  const playersOnline = new Map([[50, { id: 50, name: 'morphed player' }]]);
  const blocked = crowdedSquares(objects, 99, { radius: 0, playersOnline });
  assert.equal(blocked.has('19,74'), true);
});

await test('legacy quarry walls are reserved exclusively before arrival', () => {
  const a = 'pull-follow-claim-a', b = 'pull-follow-claim-b';
  releaseSpot(a); releaseSpot(b);
  assert.equal(claimExclusiveSpot(a, 544, 19, 74), true);
  assert.equal(spotClaimedByAnotherExclusive(b, 544, 19, 74), a);
  assert.equal(claimExclusiveSpot(b, 544, 19, 74), false);
  assert.equal(claimExclusiveSpot(b, 544, 20, 74), true);
  releaseSpot(a); releaseSpot(b);
});

await test('farm caller converts the id actually fought, never the stale claimed id', () => {
  // pullConverted() already proves that a bystander cannot close rat A's experiment.
  // This pins the other half of that contract at the call site: fight() is allowed to
  // select a different urgent target than the keeper's pre-fight claim, so passFarm must
  // report fight()'s returned identity and only after confirmed contact.
  const caller = Autopilot.prototype.passFarm.toString();
  assert.match(caller,
    /if \(\(f\.landed_hits \?\? 0\) > 0 \|\| f\.killed\) \{\s*this\.quarryContact\(room\?\.num, f\.target_id \?\? f\.foe_id\);\s*this\.pullConverted\(f\.target_id \?\? f\.foe_id, f\.target \?\? engageName\)/);
  assert.doesNotMatch(caller, /pullConverted\(claimedSwing/);
  assert.match(caller,
    /const quarryId = f\.nearest\?\.id \?\? claimedSwing;\s*const quarry = quarryId != null \? c\.room\.objects\.get\(quarryId\) \?\? null : null/);
});

// ESCALATING BACK-OFF PER QUARRY (pull.mjs quarryApproachFailed). t12, Ukgoth 599, 2026-12-26: the same Guardian of
// Zjiria ~25 squares off chosen every pass for 25+ minutes -- each 30 s "deferred until its inputs change" reopened by
// a moved quarry or body -- while the trolls beside the body went unfought.
function backoffKeeper({ guardian = { row: 30, col: 5 }, troll = { row: 6, col: 7 } } = {}) {
  const objects = new Map([
    [20, { id: 20, nameRsc: 20, x: 100, y: 100, ...guardian }],
    [21, { id: 21, nameRsc: 21, x: 200, y: 200, ...troll }],
  ]);
  const self = { row: 5, col: 5, x: 0, y: 0 };
  const walks = [];
  const k = Object.create(Autopilot.prototype);
  Object.assign(k, {
    policy: { huntPriority: ['guardian of zjiria', 'troll'] }, notes: [], progressLog: [], foeId: null,
    s: {
      name: 'quarry-backoff-test',
      client: { self, selfId: 1, room: { id: 7, objects }, rsc: { get: id => id === 20 ? 'Guardian of Zjiria' : 'troll' } },
      world: { room: { num: 599, name: 'Ukgoth' }, approachSquare: (col, row) => ({ col, row: row - 1, steps: 25 }) },
      async walkTo(col, row, opts) { walks.push({ col, row, ...opts }); return { arrived: false, reason: 'movement_deviation' }; },
    },
    huntMatch: want => name => String(name).toLowerCase().includes(String(want).toLowerCase()),
    note(what, detail) { this.notes.push({ what, ...detail }); },
    progress(what) { this.progressLog.push(what); },
    noProgress(what) { this.progressLog.push('! ' + what); },
  });
  return { k, objects, self, walks, guardian: objects.get(20), troll: objects.get(21) };
}
// passFarm's ranking, verbatim in shape: the cooldown filter (a monster within PLAYER_REACH exempt), then huntPriority.
function rank(k, now) {
  const me = k.s.client.self, found = [...k.s.client.room.objects.values()].filter(o => {
    if (!k.pullTargetCooling(599, o.id, now)) return true;
    return Math.hypot(o.col - me.col, o.row - me.row) <= 2;
  });
  return k.huntPriorityOrder(found, null).map(o => o.id);
}

await test('first failed approach is unchanged: ~30 s, keyed on its inputs', async () => {
  const { k, guardian } = backoffKeeper();
  const r = await k.closeOnQuarry(guardian);
  assert.equal(r.closed, false);
  const rec = k.pullTargetCooldowns.get('599:20');
  assert.ok(rec && !rec.backoff && rec.approachSignature, 'signature-keyed plain deferral');
  assert.ok(Math.abs(rec.until - rec.at - 30_000) < 5);
  assert.equal(k.notes.at(-1).what, 'quarry approach deferred until its inputs change');
  guardian.x += 64; // the quarry moves: a first failure reopens exactly as before
  assert.equal(k.pullTargetCooling(599, 20), null);
});

await test('repeated failures escalate 60 s, 2 min, 4 min, capped at 5 min, and say so', async () => {
  const { k, guardian } = backoffKeeper();
  let now = 1_000_000;
  const spans = [];
  for (let i = 0; i < 6; i++) {
    const rec = k.quarryApproachFailed(599, 20, 'approach refused: movement_deviation', { now, target: 'Guardian of Zjiria' });
    spans.push(rec.until - now);
    now = rec.until + 1;
  }
  assert.deepEqual(spans, [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
  const n = k.notes.filter(x => x.what.startsWith('quarry backed off'));
  assert.equal(n.length, 5);
  assert.equal(n[0].target, 'Guardian of Zjiria'); assert.equal(n[0].failures, 2); assert.ok(n[0].until);
  // A backed-off quarry is NOT reopened by its own movement.
  const rec = k.quarryApproachFailed(599, 20, 'x', { now });
  guardian.x += 500; guardian.col += 1;
  assert.equal(k.pullTargetCooling(599, 20, now + 1), rec);
});

await test('closeOnQuarry escalates on the second failure and the ranking then picks the troll', async () => {
  const { k, guardian } = backoffKeeper();
  assert.deepEqual(rank(k), [20, 21], 'huntPriority puts the Guardian first');
  await k.closeOnQuarry(guardian);
  guardian.x += 64; // reopened by movement -- the loop the incident showed
  assert.deepEqual(rank(k), [20, 21]);
  await k.closeOnQuarry(guardian);
  const rec = k.pullTargetCooldowns.get('599:20');
  assert.equal(rec.backoff, true); assert.equal(rec.failures, 2);
  assert.ok(Math.abs(rec.until - rec.at - 60_000) < 5);
  guardian.x += 64; guardian.row -= 1;
  assert.deepEqual(rank(k), [21], 'the backed-off Guardian is skipped and the troll is chosen');
});

await test('contact, proximity, a kill and leaving the room each reset the back-off', async () => {
  for (const reset of ['contact', 'proximity', 'gone', 'room']) {
    const { k, objects, guardian } = backoffKeeper();
    let now = 5_000;
    k.quarryApproachFailed(599, 20, 'x', { now }); now += 31_000;
    k.quarryApproachFailed(599, 20, 'x', { now });
    assert.ok(k.pullTargetCooling(599, 20, now + 1)?.backoff);
    if (reset === 'contact') k.quarryContact(599, 20);
    if (reset === 'proximity') Object.assign(guardian, { row: 8, col: 5 });
    if (reset === 'gone') objects.delete(20);
    if (reset === 'room') { k.approachBackoffRoom(598); k.approachBackoffRoom(599); }
    if (reset === 'gone') { assert.equal(k.pullTargetCooling(599, 20, now + 1), null); continue; }
    assert.equal(k.pullTargetCooling(599, 20, now + 1), null, reset);
    Object.assign(guardian, { row: 30, col: 5 });
    const next = k.quarryApproachFailed(599, 20, 'x', { now: now + 2 });
    assert.equal(next.failures, 1, `${reset} starts the count again`);
    assert.ok(!next.backoff);
  }
});

await test('a backed-off monster within reach is never skipped', async () => {
  const { k, guardian } = backoffKeeper();
  let now = Date.now();
  k.quarryApproachFailed(599, 20, 'x', { now: now - 40_000 });
  k.quarryApproachFailed(599, 20, 'x', { now });
  assert.deepEqual(rank(k, now + 1), [21]);
  Object.assign(guardian, { row: 6, col: 6 }); // it came for us
  assert.deepEqual(rank(k, now + 1), [20, 21], 'in reach: ranked, and first, as survival requires');
  assert.equal(k.combatApproachCooling(599, guardian), false);
});

await test('a fight() movement_deviation on a distant quarry counts, backing off only from the second', async () => {
  const { k } = backoffKeeper();
  const dev = { fought: false, reason: 'movement_deviation', target: 'Guardian of Zjiria', target_id: 20 };
  assert.equal(k.finishFailedCombatApproach(dev), true);
  assert.equal(k.pullTargetCooldowns?.get('599:20'), undefined, 'first: control returned, nothing deferred (unchanged)');
  assert.equal(k.finishFailedCombatApproach(dev), true);
  assert.equal(k.pullTargetCooldowns.get('599:20')?.backoff, true);
  // A cancelled approach never counts.
  const { k: k2 } = backoffKeeper();
  for (let i = 0; i < 3; i++) k2.finishFailedCombatApproach({ ...dev, cancelled: true });
  assert.equal(k2.pullTargetCooldowns, undefined);
});

await test('passFarm applies the cooldown filter, with its reach exemption, before huntPriority ranks', () => {
  const src = Autopilot.prototype.passFarm.toString();
  const filter = src.indexOf('const cooling = this.pullTargetCooling(room?.num, o.id);');
  const ranking = src.indexOf('found = this.huntPriorityOrder(found, preferId)');
  assert.ok(filter > 0 && ranking > filter);
  assert.match(src, /this\.approachBackoffRoom\(room\?\.num\);/);
  assert.match(src.slice(filter, ranking), /<= PLAYER_REACH/);
});

console.log(`\n${passed} pull-follow tests passed`);
