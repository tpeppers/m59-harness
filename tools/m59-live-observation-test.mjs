#!/usr/bin/env node
// Offline. Invented characters, a fake clock and files in a temporary folder; no socket is opened.
// Looks are made by the real `keeperView`, and rows are read back through the real C&C snapshot builders.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LiveObservation, clientReader, contentsAreLive, indexRooms, parseNativePosition, wireFromNative } from './m59-live-observation.mjs';
import { keeperView } from './m59-render-projection.mjs';
import { renderGuideRequest } from './m59-guide-format.mjs';
import { buildRtsSnapshot } from './m59-rts-contract.mjs';
import { buildRtsSnapshotV8 } from './m59-rts-contract-v8.mjs';

const T0 = 1_800_000_000_000;
let now = T0;
const map = { rooms: Object.fromEntries([
  [500, 7000, 'Moss Hall', 20, 30], [501, 7001, 'Reed Path', 12, 12],
  [1001, 7010, 'Small Inn', 8, 11], [1011, 7010, 'Other Inn', 8, 11],
].map(([num, roomRsc, name, rows, cols]) => [num, { num, roomRsc, nameRsc: roomRsc + 500, name, rooFile: `r${num}.roo`, rows, cols }])) };
const wire = num => ({ resolved_room_num: num, room_resource_id: map.rooms[num].roomRsc, room_security_u32: num * 3 });
const body = (id, name, x, y, extra = {}) => ({ id, name, x, y, col: Math.floor(x / 64), row: Math.floor(y / 64), degrees: 0, angle: 0, facing_degrees: 0,
  flags: 0x08, is_player: false, can_attack: true, appearance: { icon_rsc: 9 }, appearance_revision: 1, ...extra });
const player = (id, name, x, y) => body(id, name, x, y, { flags: 0x04 | 0x08, is_player: true });
const CREATURE = body(900, 'moss crab', 8 * 64, 8 * 64);

// What the broker would hold for a keeper that is in `room` with this character at (x,y).
function look(room, x, y, { id = 41, objects = [CREATURE] } = {}) {
  const me = body(id, 'Alder', x, y);
  const state = { character: 'Alder', room: { num: room, name: map.rooms[room].name }, room_wire: wire(room), hp: { value: 50, max: 60 }, as_of_ms: 10 };
  const rv = { room_num: room, room_name: map.rooms[room].name, room_wire: wire(room), cols: 50, rows: 48,
    self: { ...me, object_id: id }, objects: [{ ...me, is_self: true }, ...objects] };
  return keeperView(state, rv, num => map.rooms[num]);
}
const keeper = (over = {}) => ({ holder: 'keeper', watchActive: false, transferring: false, claimPid: null, account: 'acct1', character: 'Alder',
  server: '127.0.0.1:5959', connected: true, inGame: true, keeperPid: 70, currentKeeperPid: 70, roomViewAt: now, selfPosAt: now, selfForward: false,
  loggedOff: false, legacyKeeper: false, ...over });
const watcher = (over = {}) => keeper({ holder: 'person', watchActive: true, claimPid: 321, selfForward: true, ...over });
const native = w => (w - 64) * 16;
const file = (room, x, y, over = {}) => ({ at: now, pid: 321, server: '127.0.0.1:5959', account: 'Acct1', character: 'Alder', player_id: 41,
  room_resource: map.rooms[room].roomRsc, room_security: room * 3, position: { x: native(x), y: native(y), angle: 1024 }, ...over });

function rig({ selfForward } = {}) {
  const r = { files: new Map(), facts: {}, looks: {} };
  r.live = new LiveObservation({ now: () => now, roomsByResource: indexRooms(map), readClient: pid => r.files.get(pid) ?? null, selfForward });
  r.frame = (l, f, extra = {}) => r.live.compose({ a1: l, ...extra.looks }, agent => agent === 'a1' ? f : extra.facts?.[agent]).a1;
  return r;
}
const at = row => [row.room.num, row.you.x, row.you.y, row.observation.position.source, row.observation.position.quality];
const GONE = { error: 'keeper unavailable' };
const notActionable = row => { assert.deepEqual([row.objects, row.exits], [[], []]); assert.equal(row.observation.contents.quality, 'none'); assert.equal(row.observation.contents.source, 'none'); };

const tests = [];
const test = (name, run) => tests.push([name, run]);

test('keeper mode: the look is unchanged except for the new field', () => {
  const r = rig(), l = look(500, 640, 640), row = r.frame(l, keeper({ selfPosAt: now - 90_000 }));
  const { observation, ...rest } = row;
  assert.deepEqual(rest, l);
  assert.deepEqual(observation, { holder: 'keeper', contents: { source: 'keeper', quality: 'live', at_ms: now }, position: { source: 'keeper', quality: 'live', at_ms: now } });
});

test('live needs every one of: fresh, connected, in game, tracked pid, no transfer, watch record', () => {
  const l = look(500, 640, 640);
  assert.equal(contentsAreLive(l, watcher(), now), true);
  for (const bad of [{ roomViewAt: now - 3001 }, { roomViewAt: null }, { connected: false }, { connected: undefined }, { inGame: false }, { keeperPid: 71 },
    { keeperPid: null, currentKeeperPid: null }, { transferring: true }, { watchActive: false }, { legacyKeeper: true }, { loggedOff: true }])
    assert.equal(contentsAreLive(l, watcher(bad), now), false, JSON.stringify(bad));
  assert.equal(contentsAreLive(l, keeper({ legacyKeeper: true, keeperPid: null }), now), true, 'old keeper code, keeper playing');
  assert.equal(contentsAreLive(l, keeper({ legacyKeeper: true, connected: false }), now), false);
  assert.equal(contentsAreLive(GONE, watcher(), now), false);
});

test('a keeper disconnected after the person logged in is never live, however good its answer looks', () => {
  const r = rig();
  r.frame(look(500, 640, 640), keeper());
  for (let i = 0; i < 20; i++) {
    now += 500;
    const row = r.frame(look(500, 640, 640), keeper({ holder: 'person', claimPid: 321, connected: false, inGame: true }));
    notActionable(row);
    assert.deepEqual(row.held_objects.map(o => o.name), ['moss crab']);
    assert.equal(row.observation.position.source, 'last');
    assert.equal(row.observation.position.at_ms, T0, 'its true age');
  }
});

test('watcher socket dead: no contents after 3 s, and the C&C snapshot has nothing to attack', () => {
  const r = rig(), l = look(500, 640, 640), seenAt = now, base = watcher({ roomViewAt: seenAt, selfPosAt: seenAt });
  const snapshot = row => buildRtsSnapshot({ health: { fleet: 'x', pid: 1 }, fleetPayload: { fleet: [{ agent: 'a1', character: 'Alder', room_num: 500 }] }, looks: { a1: row } });
  assert.deepEqual(snapshot(r.frame(l, base)).rooms[0].entities[0].attackable_by, ['a1']);
  now = seenAt + 3000; assert.equal(r.frame(l, base).observation.contents.quality, 'live');
  now = seenAt + 3001; const row = r.frame(l, base);
  notActionable(row);
  const s = snapshot(row);
  assert.equal(s.agents.length, 1); assert.deepEqual(s.errors, []); assert.deepEqual(s.rooms[0].entities, []);
});

test('watcher with copied moves: its position; standing still stays young through the client file', () => {
  const r = rig(), moved = now;
  r.frame(look(500, 640, 640), watcher());
  now += 20_000;
  let row = r.frame(look(500, 640, 640), watcher({ selfPosAt: moved }));
  assert.deepEqual(at(row), [500, 640, 640, 'watcher', 'live']); assert.equal(row.observation.position.at_ms, moved);
  r.files.set(321, file(500, 650, 640));
  row = r.frame(look(500, 640, 640), watcher({ selfPosAt: moved }));
  assert.deepEqual(at(row), [500, 640, 640, 'watcher', 'live']); assert.equal(row.observation.position.at_ms, now);
});

test('watcher contradicted by a client file 3 s newer and over a square away: the file wins', () => {
  const r = rig(), moved = now;
  r.frame(look(500, 640, 640), watcher());
  now += 2900; r.files.set(321, file(500, 960, 640));
  assert.equal(r.frame(look(500, 640, 640), watcher({ selfPosAt: moved })).observation.position.source, 'watcher');
  now += 200; r.files.set(321, file(500, 960, 640));
  const row = r.frame(look(500, 640, 640), watcher({ selfPosAt: moved }));
  assert.deepEqual(at(row), [500, 960, 640, 'client', 'live']);
  assert.equal(row.objects.length, 1); assert.equal(row.observation.contents.quality, 'live');
});

test('old proxy, or copying switched off: position from the client file, creatures live, distances from there', () => {
  for (const [r, over] of [[rig(), { selfForward: false }], [rig(), { selfForward: undefined }], [rig({ selfForward: () => false }), {}]]) {
    r.files.set(321, file(500, 512 + 128, 512));
    const row = r.frame(look(500, 1200, 1200), watcher(over));
    assert.deepEqual(at(row), [500, 640, 512, 'client', 'live']);
    assert.deepEqual([row.you.col, row.you.row, row.you.angle, row.you.facing_degrees, row.you.object_id], [10, 8, 1024, 90, 41]);
    assert.deepEqual(row.you.appearance, { icon_rsc: 9 });
    assert.equal(row.objects[0].distance, 2);
    assert.equal(row.observation.contents.source, 'watcher');
  }
});

test('old proxy and no client file: the row stays for as long as the watcher sees the room', () => {
  const r = rig(), entered = now;
  for (let i = 0; i < 200; i++) {
    const row = r.frame(look(500, 640, 640), watcher({ selfForward: false, selfPosAt: null }));
    assert.deepEqual(at(row), [500, 640, 640, 'last', 'held']);
    assert.equal(row.observation.position.at_ms, entered); assert.equal(row.objects.length, 1);
    now += 1000;
  }
});

test('client in another room: the new room and position, no creatures; it validates in the v8 snapshot', () => {
  const r = rig();
  r.frame(look(500, 640, 640), watcher());
  now += 500; r.files.set(321, file(501, 300, 300));
  const row = r.frame(look(500, 640, 640), watcher({ selfForward: false, roomViewAt: now }));
  assert.deepEqual(at(row), [501, 300, 300, 'client', 'live']); notActionable(row); assert.deepEqual(row.held_objects, []);
  const generation = { map_build_identity: 'test', getRoomBinding: n => ({ room_num: n, room_resource_id: map.rooms[n].roomRsc, roo_file: map.rooms[n].rooFile, rows: map.rooms[n].rows, cols: map.rooms[n].cols }) };
  const s = buildRtsSnapshotV8({ generation, health: {}, fleetPayload: { fleet: [{ agent: 'a1', character: 'Alder' }] }, looks: { a1: row } });
  assert.deepEqual([s.agents[0].room_num, s.agents[0].x, s.rooms[0].cols], [501, 300, 12]);
});

test('the watcher changes room first: the older client file does not pull the row back', () => {
  const r = rig();
  r.files.set(321, file(500, 640, 640)); r.frame(look(500, 640, 640), watcher({ selfForward: false }));
  now += 800;
  const row = r.frame(look(501, 200, 200), watcher({ selfForward: false }));
  assert.deepEqual(at(row).slice(0, 3), [501, 200, 200]); assert.equal(row.objects.length, 1);
  now += 400; r.files.set(321, file(501, 210, 200));
  assert.deepEqual(at(r.frame(look(501, 200, 200), watcher({ selfForward: false }))), [501, 210, 200, 'client', 'live']);
});

test('client file refused: wrong pid, account, character, server, no claim, old, future, outside the room', () => {
  const refused = (over, facts = {}) => {
    const r = rig(); r.frame(look(500, 640, 640), keeper()); now += 1000;
    r.files.set(321, file(500, 900, 900, typeof over === 'function' ? over() : over));
    const row = r.frame(GONE, watcher({ connected: false, ...facts }));
    assert.equal(row.observation.position.source, 'last', JSON.stringify([over, facts])); assert.equal(row.you.x, 640);
  };
  refused({ pid: 322 }); refused({ account: 'acct2' }); refused({ character: 'Birch' }); refused({ server: '127.0.0.2:5959' }); refused({ server: '127.0.0.1:5960' });
  refused({}, { claimPid: null }); refused({}, { claimPid: 555 }); refused(() => ({ at: now - 6001 })); refused(() => ({ at: now + 5000 }));
  refused({ position: null }); refused({ position: { x: native(31 * 64), y: 0, angle: 0 } }); refused({ room_resource: 9999 });
  const r = rig(); r.files.set(321, file(500, 900, 900, { server: '127.0.0.1' }));
  assert.equal(r.frame(GONE, watcher({ connected: false })).observation.position.source, 'client', 'a server written without its port');
});

test('a resource shared by two rooms: the previous room if it matches, otherwise nothing', () => {
  for (const num of [1001, 1011]) {
    const r = rig(); r.frame(look(num, 200, 200), keeper()); now += 500; r.files.set(321, file(num, 260, 200));
    assert.deepEqual(at(r.frame(GONE, watcher({ connected: false }))), [num, 260, 200, 'client', 'live']);
  }
  const r = rig(); r.files.set(321, file(1001, 260, 200));
  assert.ok(r.frame(GONE, watcher({ connected: false })).error);
});

const friend = (objects, over = {}) => ({ looks: { a2: { ...look(500, 1000, 1000, { id: 77, objects }), character: 'Birch' } }, facts: { a2: keeper({ character: 'Birch', keeperPid: 80, currentKeeperPid: 80, ...over }) } });
test('witness: by exact name, players only, same room, live contents; its object id is taken', () => {
  const r = rig(); r.frame(look(500, 640, 640), keeper()); now += 1000;
  const f = keeper({ holder: 'person', connected: false });
  const see = (objects, over) => r.frame(GONE, f, friend(objects, over));
  let row = see([player(55, 'Alder', 700, 640)]);
  assert.deepEqual(at(row), [500, 700, 640, 'witness', 'live']); assert.equal(row.you.object_id, 55); assert.equal(row.you.is_player, undefined); notActionable(row);
  const other = rig(); other.frame(look(500, 640, 640), keeper()); now += 1000;
  for (const [objects, over] of [[[player(41, 'Birch', 700, 640)]], [[player(41, 'alder', 700, 640)]], [[body(41, 'Alder', 700, 640)]],
    [[player(1, 'Alder', 700, 640), player(2, 'Alder', 710, 640)]], [[player(55, 'Alder', 700, 640)], { connected: false }]])
    assert.equal(other.frame(GONE, f, friend(objects, over)).observation.position.source, 'last');
  const away = rig(); away.frame(look(501, 200, 200), keeper()); now += 1000;
  assert.equal(away.frame(GONE, f, friend([player(55, 'Alder', 700, 640)])).room.num, 501);
});

test('a save renumbers everybody: one body, with the number now in use', () => {
  const r = rig(); r.files.set(321, file(500, 640, 640)); r.frame(GONE, watcher({ connected: false }));
  now += 1500;
  const row = r.frame(GONE, watcher({ connected: false }), friend([player(1041, 'Alder', 640, 640)]));
  assert.deepEqual(at(row), [500, 640, 640, 'client', 'live']); assert.equal(row.you.object_id, 1041);
});

test('held 10 s, or 60 s while control is changing; then an error; a confirmed logoff ends it at once', () => {
  const lasts = (f) => { const r = rig(), start = now; r.frame(look(500, 640, 640), keeper()); while (!r.frame(GONE, f()).error) now += 500; return now - start; };
  assert.equal(lasts(() => keeper({ connected: false })), 10_500);
  assert.equal(lasts(() => keeper({ connected: false, transferring: true })), 60_500);
  assert.equal(lasts(() => keeper({ holder: 'person', claimPid: 321, connected: false })), 60_500);
  const r = rig(), start = now; r.frame(look(500, 640, 640), keeper());
  now = start + 30_000; assert.ok(!r.frame(GONE, keeper({ connected: false, transferring: true })).error);
  now += 1000; assert.ok(!r.frame(GONE, keeper({ connected: false })).error, 'a short gap between release and keeper start');
  assert.ok(r.frame(look(500, 640, 640), keeper({ loggedOff: true })).error);
  assert.ok(r.frame(GONE, keeper({ connected: false, transferring: true })).error, 'nothing is held after a logoff');
});

test('another character on the same account inherits nothing', () => {
  const r = rig(); r.frame(look(500, 640, 640), keeper()); now += 500;
  assert.ok(r.frame(GONE, keeper({ character: 'Cedar', connected: false })).error);
  r.frame(look(500, 640, 640), keeper()); r.live.forget('a1');
  assert.ok(r.frame(GONE, keeper({ connected: false })).error);
});

test('one row that throws does not touch the others; inputs are not changed', () => {
  const live = rig().live, l = Object.freeze(look(500, 640, 640)), looks = Object.freeze({ a1: l, a2: l, a3: l });
  const bad = keeper(); Object.defineProperty(bad, 'connected', { get() { throw new Error('boom'); } });
  const out = live.compose(looks, agent => { if (agent === 'a1') throw new Error('no facts'); return agent === 'a2' ? bad : keeper(); });
  assert.match(out.a1.error, /no facts/); assert.match(out.a2.error, /boom/); assert.equal(out.a3.observation.position.source, 'keeper');
  assert.match(live.compose({ zz: GONE }, () => undefined).zz.error, /keeper unavailable/);
});

// The whole evening of one character: a person walks east at 2 squares a second through every change of
// control, while a fleetmate watches, and a save renumbers the room in the middle.
test('keeper, claim, gap, client file, watcher, save, gone, keeper: a row in every frame, honest ages, no jump back', () => {
  const r = rig(), start = now, x = t => Math.round(200 + Math.min(t, 11_500) * 0.128);   // their last reported step is where they leave the game
  const step = 250; let lastX = 0, lastAt = 0, frames = 0; const sources = new Set();
  let moved = 0, written = -1;
  for (let t = 0; t <= 14_000; t += step) {
    now = start + t;
    const id = t < 8000 ? 41 : 1041, person = t >= 1500 && t < 12_000, watching = t >= 5000 && t < 11_000;
    if (person && t - moved >= 1000) moved = t;                        // reported to the server once a second
    if (t >= 2500 && t < 11_500 && t % 1000 === 500) written = t;      // the client writes a little apart from that
    if (written >= 0) r.files.set(321, file(500, x(written), 640, { at: start + written, player_id: written < 8000 ? 41 : 1041 }));
    let l = GONE, f = keeper({ connected: false, transferring: true });
    if (!person && (t < 1500 || t >= 13_000)) { l = look(500, x(t), 640, { id }); f = keeper(); }
    if (person) f = watcher({ connected: false, watchActive: false });
    if (watching) { l = look(500, x(moved), 640, { id }); f = watcher({ selfPosAt: start + moved }); }
    const all = r.live.compose({ a1: l, a2: friend(t >= 12_000 && t < 13_000 ? [] : [player(id, 'Alder', x(moved), 640)]).looks.a2 }, a => a === 'a1' ? f : friend([]).facts.a2);
    const row = all.a1; frames++;
    assert.ok(!row.error, `row missing at ${t}: ${row.error}`);
    const o = row.observation; sources.add(o.position.source);
    assert.ok(o.position.at_ms <= now && o.position.at_ms >= now - 3000, `age at ${t}`);
    assert.ok(row.you.x >= lastX - 64, `jump back at ${t}: ${lastX} -> ${row.you.x} (${o.position.source})`);
    assert.ok(Math.abs(row.you.x - x(o.position.at_ms - start)) <= 128, `position is not from the time it claims at ${t}`);
    assert.ok(o.position.at_ms >= lastAt - 1500);
    assert.equal(o.contents.quality === 'live', row.objects.length > 0); assert.equal(o.holder, person ? 'person' : 'keeper');
    const bodies = new Set([row.you.object_id, ...all.a2.objects.map(b => b.id)]);
    assert.equal(bodies.size, 1, `two bodies at ${t}: ${[...bodies]} (${o.position.source})`);
    lastX = row.you.x; lastAt = o.position.at_ms;
  }
  assert.equal(frames, 57);
  for (const s of ['keeper', 'watcher', 'client', 'witness', 'last']) assert.ok(sources.has(s), `${s} was never used`);
});

// ---------------------------------------------------------------- files
const nativeText = (over = {}, extra = '') => {
  const v = { at: now, pid: 321, server: '127.0.0.1:5959', account: 'acct1', character: 'Alder%20Wood', player: 41, x: 9216, y: 9232, ...over };
  return `M59CTXREQ\t1\t${v.at}\t${v.pid}\t${v.server}\t${v.account}\t${v.character}\t${v.player}\t88\t7000\t1500\thidden\t${v.at - 60000}\ttoken\ttoggle\tx\t\t\nP\t${v.x}\t${v.y}\t1024\n${extra}END\n`;
};
test('client files: the newer of the two, by this pid only; broken, old and dead ones are nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm59-live-'));
  try {
    mkdirSync(join(dir, 'native')); mkdirSync(join(dir, 'guide', 'in'), { recursive: true });
    const put = (kind, text, pid = 321) => writeFileSync(join(dir, ...kind.split('/'), `${pid}.tsv`), text);
    const guide = over => renderGuideRequest({ at: now, pid: 321, session: 's1', server: '127.0.0.1:5959', account: 'acct1', character: 'Alder Wood', player_id: 41,
      room_object: 88, room_resource: 7000, room_security: 1500, caps: ['orders'], front: true, display: true, idle_s: 0, position: { x: 100, y: 200, angle: 0 }, target: null, facts: [], ...over });
    let alive = true; const make = () => clientReader({ dir, now: () => now, pidAlive: () => alive });
    assert.equal(make()(321), null, 'no file');
    put('native', nativeText({}, 'C\tnonsense\n'));
    let got = make()(321); assert.deepEqual([got.position, got.character, got.room_security], [{ x: 9216, y: 9232, angle: 1024 }, 'Alder Wood', 1500]);
    assert.deepEqual([wireFromNative(9216), wireFromNative(9232), wireFromNative(15)], [640, 641, 64]);
    put('guide/in', guide({ at: now - 100 })); assert.equal(make()(321).position.x, 9216);
    put('guide/in', guide({ at: now + 100 })); assert.equal(make()(321).position.x, 100);
    put('guide/in', guide({ at: now + 100, position: null })); assert.equal(make()(321).position.x, 9216, 'same room and player: the older file still has the place');
    put('guide/in', guide({ at: now + 100, position: null, room_resource: 7001 })); assert.equal(make()(321).position, null, 'between rooms');
    put('guide/in', 'M59GUIDEREQ\t1\t'); assert.equal(make()(321).position.x, 9216);
    put('native', nativeText({ pid: 322 })); assert.equal(make()(321), null, 'a file that names another pid');
    put('native', nativeText({ at: now - 6001 })); assert.equal(make()(321), null);
    put('native', nativeText()); alive = false; assert.equal(make()(321), null, 'the client has exited'); alive = true;
    for (const pid of [null, 0, -1, 1.5, '321']) assert.equal(make()(pid), null);
    const kept = make(); assert.ok(kept(321)); put('native', 'cut'); now += 200; assert.equal(kept(321).position.x, 9216, 'caught during a rename');
    now += 6000; assert.equal(kept(321), null);
    for (const text of [null, '', nativeText().slice(0, -3), nativeText({ character: '%zz' }), nativeText({ at: 'x' })]) assert.equal(parseNativePosition(text), null);
    assert.equal(parseNativePosition(nativeText({ x: -5 })).position, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

let failed = 0;
for (const [name, run] of tests) {
  now = T0;
  try { run(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.stack}`); }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exitCode = failed ? 1 : 0;
