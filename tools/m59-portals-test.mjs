// #movement: LIVE PLAYER PORTALS AS ROUTE EDGES (m59-portals.mjs). Offline.
//
//   node tools/m59-portals-test.mjs
//
// What each case pins:
//   1. liveness — fresh is live; stale by TTL, closed, failed-since-seen and malformed are not;
//      a sighting after a failure makes it live again;
//   2. the registry — add/touch/fail/close/remove round-trip; one open portal per casting room;
//      an unparseable file is reported and routes as "no portals";
//   3. the planner — a portal is spliced in only when it is shorter or the only way; chained
//      portals (Tos -> Ko'catan -> East Jasper shape); nothing at all with no live portal;
//   4. World.route — the real wrapper offers a portal edge while live and stops the moment the
//      entry is stale or this World has watched it fail;
//   5. the crossing — walks next to the portal, steps on, reads the room back; a missing portal,
//      a step that changes nothing, and a wrong landing each mark the entry failed and answer
//      `fallback`; a body left on the landing square steps off;
//   6. Session.crossingOverride — a portal hop with a stale entry is refused without moving;
//   7. Session.travel — a failed portal crossing re-plans on foot instead of ending the journey.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  portalLiveness, livePortals, planWithPortals, crossPortal, findPortalObject, upsertPortal, touchPortal,
  markPortalFailed, closePortal, removePortal, loadPortals, observeFromLook, DEFAULT_TTL_MS,
} from './m59-portals.mjs';
import { findPath } from './m59-map.mjs';
import { World } from './m59-world.mjs';
import { Session } from './m59-game.mjs';

const T0 = Date.parse('2026-12-29T00:00:00Z');
const iso = t => new Date(t).toISOString();
const entry = (over = {}) => ({ id: 'p', from: { room: 50, row: 12, col: 30 }, to: { room: 2009, row: 15, col: 15 },
  seen_at: iso(T0), holders: ['t5'], ...over });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'portals-')), 'portals.json');

test('liveness: fresh, stale, closed, failed, re-seen, malformed', () => {
  assert.equal(portalLiveness(entry(), { now: T0 + 60_000 }).live, true);
  assert.match(portalLiveness(entry(), { now: T0 + DEFAULT_TTL_MS + 1 }).why, /stale/);
  assert.equal(portalLiveness(entry({ ttl_ms: 3_600_000 }), { now: T0 + DEFAULT_TTL_MS + 1 }).live, true, 'an entry may ask for longer');
  assert.match(portalLiveness(entry({ closed_at: iso(T0) }), { now: T0 }).why, /closed/);
  assert.match(portalLiveness(entry({ failed_at: iso(T0 + 1000) }), { now: T0 + 2000 }).why, /failed/);
  assert.equal(portalLiveness(entry({ failed_at: iso(T0 - 1000) }), { now: T0 + 2000 }).live, true, 'seen open after the failure');
  assert.equal(portalLiveness(entry({ seen_at: undefined }), { now: T0 }).live, false);
  assert.equal(portalLiveness(entry({ from: { room: 50 } }), { now: T0 }).live, false, 'no square, no crossing');
  const live = livePortals({ portals: [entry(), entry({ id: 'q', closed_at: iso(T0) })], now: T0 + 1000 });
  assert.deepEqual(live.map(p => p.id), ['p']);
  assert.equal(livePortals({ portals: [entry()], now: T0, exclude: new Set(['p']) }).length, 0, 'a refused id is excluded');
});

test('registry round-trip; one open portal per casting room; unparseable is reported', () => {
  const file = tmp(), now = T0;
  const e = upsertPortal({ from: '50:r12c30', to: '2009:r15c15', holders: ['t5', 't6'] }, { file, now });
  assert.equal(e.id, '50-2009');
  assert.deepEqual(e.from, { room: 50, row: 12, col: 30 });
  assert.throws(() => upsertPortal({ from: '50', to: '2009' }, { file }), /square/);
  assert.throws(() => upsertPortal({ from: '50:r1c1', to: '50:r2c2' }, { file }), /own room/);
  markPortalFailed('50-2009', 'gone', { file, now: now + 1000 });
  assert.equal(livePortals({ file, now: now + 2000 }).length, 0);
  touchPortal('50-2009', { file, now: now + 3000 });
  assert.equal(livePortals({ file, now: now + 4000 }).length, 1, 'a sighting clears the failure');
  upsertPortal({ id: 'again', from: '50:r13c30', to: '2010:r1c1' }, { file, now });
  assert.deepEqual(loadPortals(file).portals.map(p => p.id), ['again'], 'the second open portal in 50 replaces the first');
  closePortal('again', { file, now });
  assert.equal(livePortals({ file, now }).length, 0);
  assert.equal(removePortal('again', { file }), true);
  assert.equal(loadPortals(file).portals.length, 0);
  fs.writeFileSync(file, '{not json');
  assert.throws(() => loadPortals(file), /portals\.json/);
  assert.deepEqual(livePortals({ file }), [], 'an unreadable registry routes as no portals');
});

// A tiny world: mainland 90001-90002-90003(=Tos 50 stand-in)-90004, island 90010-90011-90012,
// East-Jasper side 90020-90021. Nothing connects them on foot.
const R = (num, to) => ({ num, name: `r${num}`, cls: 'X', rows: 10, cols: 10, flags: 0, edgeExits: [],
  goExits: to.map(t => ({ to: t, row: 1, col: 1 })), yellZone: [] });
const MAP = { rooms: {} };
for (const [n, t] of [[90001, [90002]], [90002, [90001, 90003]], [90003, [90002, 90004]], [90004, [90003]],
                      [90010, [90011]], [90011, [90010, 90012]], [90012, [90011]],
                      [90020, [90021]], [90021, [90020]]]) MAP.rooms[n] = R(n, t);
const plain = (a, b) => findPath(MAP, a, b, { danger: false });
const P1 = { id: 'tos-koc', from: { room: 90003, row: 2, col: 2 }, to: { room: 90010, row: 3, col: 3 }, cost: 2 };
const P2 = { id: 'koc-ej', from: { room: 90012, row: 4, col: 4 }, to: { room: 90020, row: 5, col: 5 }, cost: 2 };
const plan = (from, to, portals) => planWithPortals({ from, to, portals, start: b => plain(from, b), onFoot: plain, direct: plain(from, to) });

test('planner: only way, chained, not when walking is as good, nothing without portals', () => {
  assert.equal(plain(90001, 90012).found, false, 'the fixture really is two worlds');
  const one = plan(90001, 90012, [P1]);
  assert.deepEqual(one.hops.map(h => `${h.kind}:${h.from}>${h.to}`),
    ['go:90001>90002', 'go:90002>90003', 'portal:90003>90010', 'go:90010>90011', 'go:90011>90012']);
  assert.deepEqual(one.via_portals, ['tos-koc']);
  assert.deepEqual(one.hops[2].stand_on, { col: 2, row: 2 });
  const two = plan(90001, 90021, [P2, P1]);
  assert.deepEqual(two.via_portals, ['tos-koc', 'koc-ej'], 'Tos -> Ko\'catan -> East Jasper, in order');
  assert.equal(two.hops.at(-1).to, 90021);
  assert.equal(plan(90001, 90004, [P1]), null, 'walking is shorter: no portal');
  assert.equal(plan(90001, 90012, []), null);
  assert.equal(plan(90001, 90012, [P2]), null, 'a portal that does not help is not used');
  assert.equal(plan(90003, 90010, [P1]).hops.length, 1, 'standing in the casting room: the portal is the first hop');
});

const fakeWorld = (room, portals) => {
  const own = {
    map: MAP, refusedPortals: new Set(), portalSource: () => portals, room: { num: room, name: `r${room}` },
    _routeOnFoot(to) { const r = plain(room, to); return r.found ? { found: true, hops: r.hops.map(h => ({ ...h, from_name: h.fromName, to_name: h.toName })) } : r; },
    transitOk: () => null, transitRefused: () => null, crossCost: () => null,
  };
  const w = Object.create(World.prototype);
  for (const [k, v] of Object.entries(own)) Object.defineProperty(w, k, { value: v, writable: true, configurable: true });
  return w;
};

test('World.route: the edge is offered while live and gone when stale or refused', () => {
  const file = tmp();
  upsertPortal({ id: 'tos-koc', from: '90003:r2c2', to: '90010:r3c3' }, { file, now: Date.now() });
  const w = fakeWorld(90001, null);
  w.portalSource = () => livePortals({ file });
  const r = w.route(90012);
  assert.equal(r.found, true);
  assert.deepEqual(r.via_portals, ['tos-koc']);
  assert.equal(r.hops.find(h => h.kind === 'portal').portal_id, 'tos-koc');
  assert.equal(w.route(90004).via_portals, undefined, 'an ordinary walk is untouched');
  w.refusedPortals.add('tos-koc');
  assert.equal(w.route(90012).found, false, 'a portal this World watched fail is never offered again');
  w.refusedPortals.clear();
  upsertPortal({ id: 'tos-koc', from: '90003:r2c2', to: '90010:r3c3', seen_at: iso(Date.now() - DEFAULT_TTL_MS - 5000) }, { file });
  assert.equal(w.route(90012).found, false, 'a stale entry is not an edge');
});

// ------------------------------------------------------------------ the crossing
const TELE = 0x100;
function fakeCrossSession({ room = 50, portalAt = { row: 12, col: 30 }, onStep = 'cross', self = { row: 12, col: 27 } } = {}) {
  const s = { calls: [], marks: [], room };
  const objects = new Map(portalAt ? [[7, { id: 7, flags: TELE, row: portalAt.row, col: portalAt.col, x: portalAt.col * 64 + 32, y: portalAt.row * 64 + 32 }]] : []);
  s.client = { selfId: 1, evSeq: 0, self: { ...self }, room: { objects }, roomContents: async () => {}, waitFor: async () => ({ events: [] }) };
  s.need = () => s.client;
  s.pacer = { submit: async (_k, fn) => fn() };
  s.world = { get room() { return { num: s.room }; }, approachSquare: (col, row) => ({ col: col - 1, row, steps: 2 }) };
  s.walkTo = async (col, row) => { s.calls.push(['walk', row, col]); s.client.self = { row, col }; return { arrived: true }; };
  s.stepFine = async () => {
    s.calls.push(['step']);
    if (onStep === 'cross') { s.room = 2009; s.client.self = { row: 15, col: 15 }; }
    else if (onStep === 'elsewhere') s.room = 51;
    return { moved: true };
  };
  s.deps = { isTeleporter: f => (f & TELE) !== 0, retryMs: 0, enterWaitMs: 0,
             record: { failed: why => s.marks.push(['failed', why]), seen: () => s.marks.push(['seen']) } };
  return s;
}

test('crossing: walks beside it, steps on, reads the room back, steps off the landing', async () => {
  const s = fakeCrossSession();
  const r = await crossPortal(s, entry(), { deps: s.deps });
  assert.equal(r.crossed, true, JSON.stringify(r));
  assert.deepEqual(s.calls[0], ['walk', 12, 29], 'next to it first: stepping on IS the crossing');
  assert.deepEqual(s.marks, [['seen']]);
  assert.equal(r.detail.stepped_off_landing, true, 'viMaxDistance 0: the bind square is left free for the next body');
});

test('crossing: portal gone / step changes nothing / wrong landing / wrong room', async () => {
  let s = fakeCrossSession({ portalAt: null });
  let r = await crossPortal(s, entry(), { deps: s.deps });
  assert.equal(r.crossed, false); assert.equal(r.fallback, true); assert.match(r.reason, /no portal seen/);
  assert.equal(s.calls.length, 0, 'nothing walks toward a portal that is not there');
  assert.equal(s.marks[0][0], 'failed');

  s = fakeCrossSession({ onStep: 'nothing' });
  r = await crossPortal(s, entry(), { deps: s.deps });
  assert.equal(r.fallback, true); assert.match(r.reason, /stayed in room 50/);
  assert.equal(s.calls.filter(c => c[0] === 'step').length, 3, 'three steps, then it is an answer');

  s = fakeCrossSession({ onStep: 'elsewhere' });
  r = await crossPortal(s, entry(), { deps: s.deps });
  assert.equal(r.fallback, true); assert.match(r.reason, /landed in room 51/);

  s = fakeCrossSession({ room: 49 });
  r = await crossPortal(s, entry(), { deps: s.deps });
  assert.equal(r.fallback, true); assert.equal(s.marks.length, 0, 'not being in the room says nothing about the portal');
});

test('findPortalObject and observeFromLook read the square, not the name alone', () => {
  const tele = f => f === 1;
  assert.equal(findPortalObject([{ flags: 1, row: 5, col: 5 }], { row: 9, col: 9 }, { isTeleporter: tele }), null);
  assert.equal(findPortalObject([{ flags: 1, row: 5, col: 6 }], { row: 5, col: 5 }, { isTeleporter: tele }).col, 6);
  const look = { room: { num: 50 }, objects: [{ name: 'portal', teleporter: true, row: 12, col: 30 }] };
  assert.equal(observeFromLook(entry(), look, { isTeleporter: () => false }).present, true);
  assert.equal(observeFromLook(entry(), { ...look, room: { num: 51 } }, { isTeleporter: () => false }).present, false);
});

test('Session.crossingOverride: a portal hop whose entry went stale is refused without moving', async () => {
  const moved = [];
  const fake = { world: { refusedPortals: new Set() }, movementWasCancelled: () => false,
    portalEntries: () => [entry({ id: 'x', seen_at: iso(Date.now() - DEFAULT_TTL_MS - 1000) })],
    walkTo: async () => moved.push(1) };
  const r = await Session.prototype.crossingOverride.call(fake, 50, 2009, { hop: { kind: 'portal', portal_id: 'x' } });
  assert.equal(r.fallback, true); assert.match(r.reason, /not live/);
  assert.equal(moved.length, 0);
  assert(fake.world.refusedPortals.has('x'));
  const none = await Session.prototype.crossingOverride.call({ ...fake, portalEntries: () => [] }, 50, 2009, { hop: { kind: 'portal', portal_id: 'y' } });
  assert.match(none.reason, /no longer in the registry/);
});

// The real Session.travel loop, lifted by brace matching exactly as m59-travel-test does.
const src = fs.readFileSync(new URL('./m59-game.mjs', import.meta.url), 'utf8');
const start = src.indexOf('  async travel(toRoomNum, {');
const SIG_END = '} = {}) {';
let depth = 0, i = src.indexOf(SIG_END, start) + SIG_END.length - 1, end = -1;
for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (!depth) { end = i + 1; break; } } }
const travel = new Function('orderExits', 'BARRED_ON_ENTRY', 'readHealth', 'nearestSafeSpot', 'doorsLandingNear',
  `return ({ ${src.slice(start, end)} }).travel`)(c => c, /guardian angel/i, () => null, () => null, () => null);

test('Session.travel: a failed portal crossing re-plans on foot instead of ending the journey', async () => {
  const rooms = [1, 2, 3];
  const s = {
    name: 'test', at: 0, movementGeneration: 0, routes: [], noteTransit: () => {},
    pacer: { submit: async (_k, fn) => fn() },
    client: { get room() { return { id: 1000 + rooms[s.at] }; }, roomContents: async () => {}, waitFor: async () => {} },
    movementWasCancelled: () => false, cancelledMovement: ({ log }) => ({ arrived: false, cancelled: true, log }),
    world: {
      refusedPortals: new Set(),
      get room() { return { num: rooms[s.at], name: `room ${rooms[s.at]}` }; },
      route(to) {
        const portalLive = !s.world.refusedPortals.has('rift');
        s.routes.push(portalLive);
        if (rooms[s.at] === to) return { found: true, hops: [] };
        if (portalLive && s.at === 0) return { found: true, hops: [{ from: 1, to: 3, kind: 'portal', portal_id: 'rift', to_name: 'room 3' }] };
        return { found: true, hops: [{ from: rooms[s.at], to: rooms[s.at + 1], kind: 'go', to_name: `room ${rooms[s.at + 1]}` }] };
      },
      exits: () => (rooms[s.at + 1] == null ? [] : [{ to: rooms[s.at + 1], kind: 'go', stand_on: { col: 1, row: 1 } }]),
    },
    async rideTrack() { return { rode: false }; },
    async leaveViaAny() { s.at += 1; return { left: true, used_exit: { stand_on: { col: 1, row: 1 } } }; },
    planSameRoomDoors: () => null,
    crossings: [],
    async crossingOverride(from, to, { hop }) {
      s.crossings.push(hop?.kind);
      if (hop?.kind === 'portal') return { applied: true, id: 'rift', kind: 'portal', crossed: false, fallback: true, reason: 'no portal seen' };
      return null;
    },
  };
  const r = await travel.call(s, 3, {});
  assert.equal(r.arrived, true, JSON.stringify(r).slice(0, 800));
  assert.equal(s.at, 2);
  assert.equal(s.crossings[0], 'portal');
  assert(r.log.some(l => l.portal_fallback === 'rift'), 'the fallback is in the journey log');
  assert.equal(s.routes[0], true); assert.equal(s.routes[1], false, 'the re-plan no longer offers the refused portal');
});
