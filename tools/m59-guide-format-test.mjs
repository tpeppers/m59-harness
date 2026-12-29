// Offline: the guide file format. No files, sockets or processes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from './m59-guide-format.mjs';
const { parseGuideRequest: readReq, renderGuideRequest: writeReq, parseGuide: readView, renderGuide: writeView } = F;

const AT = 1766500000000, NOW = AT + 500, ID = 'a'.repeat(32), ID2 = 'b'.repeat(32);
const tsv = (...rows) => rows.map(r => r.join('\t')).join('\n') + '\nEND\n';
const HEAD = ['M59GUIDEREQ', 1, AT, 4242, 'feedface01', '127.0.0.1%3A5959', 'fixture1', 'Test%20Rowan', 501, 77, 1008, 4294967295, 'orders', 1, 1, 3];
const REQUEST = { at: AT, pid: 4242, session: 'feedface01', server: '127.0.0.1:5959', account: 'fixture1', character: 'Test Rowan',
  player_id: 501, room_object: 77, room_resource: 1008, room_security: 0xffffffff, caps: ['orders'], front: true, display: true, idle_s: 3,
  position: { x: 11776, y: 19968, angle: 1024 }, target: { object_id: 900, name: 'Giant Rat' },
  facts: [{ order_id: ID, rev: 1, fact: 'shown', distance: 12 }, { order_id: ID, rev: 2, fact: 'accepted', distance: null }] };
const REQ_ROWS = [HEAD, ['P', 11776, 19968, 1024], ['T', 900, 'Giant%20Rat'], ['S', ID, 1, 'shown', 12], ['S', ID, 2, 'accepted', '-']];
const headWith = (i, v) => tsv(HEAD.with(i, v));

const VHEAD = ['M59GUIDE', 1, AT, 4242, 'feedface01', ''];
const O = (id, action, state = 'asked') => ['O', id, 1, action, state, 180000, 1008, 12345, 0, 'Do%20it'];
const none = { ground: null, object: null, destination: null, spell: null };
const order = (id, action, extra = {}) => ({ id, rev: 1, action, state: 'asked', left_ms: 180000, room_resource: 1008,
  room_security: 12345, quiet: false, title: 'Do it', ...none, ...extra });
const view = (...orders) => ({ at: AT, pid: 4242, session: 'feedface01', status: '', orders });

test('request: literal text and record agree in both directions', () => {
  assert.deepEqual(readReq(tsv(...REQ_ROWS), NOW), REQUEST);
  assert.equal(writeReq(REQUEST), tsv(...REQ_ROWS));
});
test('view: every action, literal text and record in both directions', () => {
  const CASES = [
    ['move', [['G', ID, 24, 20]], { ground: { col: 24, row: 20 } }],
    ['hold', [['G', ID, 12, 20]], { ground: { col: 12, row: 20 } }],
    ['regroup', [['B', ID, 502, 'Test%20Sable', 1]], { object: { object_id: 502, name: 'Test Sable', friendly: true } }],
    ['attack', [['B', ID, 900, 'Giant%20Rat', 0]], { object: { object_id: 900, name: 'Giant Rat', friendly: false } }],
    ['exit', [['G', ID, 1, 9], ['D', ID, 1011, 'North%20Road']], { ground: { col: 1, row: 9 }, destination: { room_resource: 1011, name: 'North Road' } }],
    ['route', [['D', ID, 0, 'Old%20Inn']], { destination: { room_resource: 0, name: 'Old Inn' } }],
    ['cast', [['B', ID, 900, 'Giant%20Rat', 0], ['Z', ID, 'spark', 1]],
      { object: { object_id: 900, name: 'Giant Rat', friendly: false }, spell: { name: 'spark', harmful: true } }],
    ['attack_all', [['M', ID, 900, 'Giant%20Rat'], ['M', ID, 901, 'Giant%20Rat'], ['C', ID, 1, 2], ['A', ID, 'Test%20Lead']],
      { marks: [{ object_id: 900, name: 'Giant Rat' }, { object_id: 901, name: 'Giant Rat' }], count: { done: 1, left: 2 }, from: 'Test Lead' }],
    ['take', [['G', ID, 24, 20], ['B', ID, 77, 'Test%20Herb', 1]], { ground: { col: 24, row: 20 }, object: { object_id: 77, name: 'Test Herb', friendly: true } }],
    ['take_all', [['C', ID, 0, 0]], { count: { done: 0, left: 0 } }],
    ['follow', [['N', ID, 1, 9, 11, 'Old%20Inn', 2], ['L', ID, 'Test%20Lead']], { next: { col: 1, row: 9, room: 11, name: 'Old Inn', rooms_left: 2 }, leader: 'Test Lead' }],
    ['assist', [['N', ID, 1, 9, 11, 'Old%20Inn', '-'], ['L', ID, 'Test%20Lead']], { next: { col: 1, row: 9, room: 11, name: 'Old Inn', rooms_left: null }, leader: 'Test Lead' }],
    ['bring', [['I', ID, 'Test%20Herb', 10, 'Test%20Lead'], ['L', ID, 'Test%20Lead']], { bring: { item: 'Test Herb', amount: 10, asker: 'Test Lead' }, leader: 'Test Lead' }],
    ['retreat', [['D', ID, 1011, 'Old%20Inn'], ['N', ID, 1, 9, 11, 'Old%20Inn', 1]], { destination: { room_resource: 1011, name: 'Old Inn' }, next: { col: 1, row: 9, room: 11, name: 'Old Inn', rooms_left: 1 } }],
    ['formation', [['G', ID, 24, 20], ['L', ID, 'Test%20Lead'], ['F', ID, 'wedge', 90]], { ground: { col: 24, row: 20 }, leader: 'Test Lead', formation: { shape: 'wedge', facing: 90 } }],
    ['give', [['I', ID, 'Test%20Herb', 10, 'Test%20Lead'], ['L', ID, 'Test%20Lead']], { bring: { item: 'Test Herb', amount: 10, asker: 'Test Lead' }, leader: 'Test Lead' }],
    ['use', [['E', ID, 'Test%20Herb']], { item: 'Test Herb' }], ['equip', [['E', ID, 'Test%20Mace']], { item: 'Test Mace' }], ['rest', [], {}],
  ];
  assert.deepEqual(CASES.map(c => c[0]).sort(), [...F.ORDER_ACTIONS].sort());
  for (const [action, rows, extra] of CASES) {
    const text = tsv(VHEAD, O(ID, action), ...rows), value = view(order(ID, action, extra));
    assert.deepEqual(readView(text, NOW), value, action);
    assert.equal(writeView(value), text, action);
  }
  assert.deepEqual(readView(tsv(VHEAD), NOW), view());
});
test('every state and every fact word survives a round trip', () => {
  for (const state of F.ORDER_STATES) assert.equal(readView(writeView(view(order(ID, 'move', { state }))), NOW).orders[0].state, state);
  for (const fact of F.GUIDE_FACTS) assert.equal(readReq(writeReq({ ...REQUEST, facts: [{ order_id: ID, rev: 1, fact }] }), NOW).facts[0].fact, fact);
});
test('a newer other side: unknown rows, trailing fields and words are skipped', () => {
  assert.deepEqual(readReq(tsv([...HEAD, 'later'], ['FUTURE', 'x', '%zz'], ...REQ_ROWS.slice(1).map(r => [...r, 'more']),
    ['S', ID, 1, 'dancing', '-'], ['constructor', 1]), NOW), REQUEST);
  assert.deepEqual(readView(tsv([...VHEAD, 'later'], ['Q', 1], [...O(ID, 'move'), 'more'], ['G', ID, 24, 20, 'more'],
    O(ID2, 'juggle'), ['G', ID2, 1, 1], ['G', 'nobody', 1, 1], ['toString', ID]), NOW),
  view(order(ID, 'move', { ground: { col: 24, row: 20 } })));
  assert.deepEqual(readView(tsv(VHEAD, O(ID, 'move', 'pondering')), NOW).orders, []);
});
test('cut short at any byte, over 32 KB or not text: null', () => {
  for (const [read, full] of [[readReq, tsv(...REQ_ROWS)], [readView, tsv(VHEAD, O(ID, 'move'), ['G', ID, 24, 20])]]) {
    for (let i = 0; i < full.length; i++) assert.equal(read(full.slice(0, i), NOW), null, `cut at ${i}`);
    assert.equal(read(full + full, NOW), null);
    const pad = n => full.replace('\nEND\n', '\nX\t' + 'x'.repeat(n) + '\nEND\n'), room = F.GUIDE_MAX_BYTES - full.length - 3;
    assert.ok(read(pad(room), NOW)); assert.equal(read(pad(room + 1), NOW), null);
    for (const junk of [null, undefined, 7, {}, Buffer.from(full), '', '\nEND\n', 'END\n']) assert.equal(read(junk, NOW), null);
  }
});
test('32 KB counts bytes, not characters', () => {
  assert.equal(readReq(tsv(HEAD, ['X', '\u00eb'.repeat(17000)]), NOW), null);
});
test('broken header fields: null', () => {
  for (const [i, values] of Object.entries({ 0: ['M59GUIDE', ''], 1: [2, ''], 2: ['', -1, '1e12', '0'], 3: [0, -4, '4242x', 2 ** 53], 4: ['', 'a b', 'x'.repeat(65), '../a'],
    5: ['', '%', '%zz', '%09', '%FF'], 6: [''], 7: ['', 'a%0Ab', 'x'.repeat(257)], 8: [0, 1.5], 9: ['x'], 10: [-1], 11: [2 ** 32], 12: ['', 'a b'], 13: [2, ''], 14: ['yes'], 15: ['-'] }))
    for (const v of values) assert.equal(readReq(headWith(Number(i), v), NOW), null, `field ${i} = ${v}`);
  assert.equal(readReq(tsv(HEAD.slice(0, 15)), NOW), null);
});
test('broken or repeated rows: null', () => {
  for (const r of [['P', 1, 2], ['P', 1, 2, 'x'], ['T', 1], ['T', 'x', 'y'], ['S', ID, 0, 'shown', 1], ['S', ID, 1, 'shown'], ['S', ID, 1, 'Shown!', 1], ['S', 'a b', 1, 'shown', 1], ['S', ID, 1, 'shown', -1], ['S', ID, 1, 'shown', 'NaN']])
    assert.equal(readReq(tsv(HEAD, r), NOW), null, r.join(' '));
  for (const r of [['P', 1, 2, 3], ['T', 0, '']]) assert.equal(readReq(tsv(HEAD, r, r), NOW), null);
  assert.equal(readReq(tsv(HEAD, ['END'], ['P', 1, 2, 3]), NOW), null);
  for (const r of [O(ID, 'move'), ['G', ID, 0, 1], ['G', ID, 1], ['B', ID, 0, 'x', 0], ['B', ID, 1, 'x', 2], ['D', ID, 1], ['Z', ID, 'x']])
    assert.equal(readView(tsv(VHEAD, O(ID, 'move'), r), NOW), null, r.join(' '));
  assert.equal(readView(tsv(VHEAD, O(ID, 'move'), ['G', ID, 1, 1], ['G', ID, 2, 2]), NOW), null);
});
test('too many facts or orders: null', () => {
  const s = Array.from({ length: 65 }, () => ['S', ID, 1, 'shown', '-']), o = Array.from({ length: 9 }, (_, i) => O('id' + i, 'move'));
  assert.equal(readReq(tsv(HEAD, ...s.slice(1)), NOW).facts.length, 64); assert.equal(readReq(tsv(HEAD, ...s), NOW), null);
  assert.equal(readView(tsv(VHEAD, ...o.slice(1)), NOW).orders.length, 8); assert.equal(readView(tsv(VHEAD, ...o), NOW), null);
});
test('a position outside the map is dropped, not the client', () => {
  for (const p of [[-1, 5, 0], [5, 1048576, 0], [5, 5, 4096]]) {
    const r = readReq(tsv(HEAD, ['P', ...p]), NOW); assert.ok(r); assert.equal(r.position, null);
  }
  assert.equal(readReq(tsv(HEAD), NOW).position, null);
});
test('no target, no capabilities, room not known yet', () => {
  const r = { ...REQUEST, target: null, caps: [], position: null, facts: [], room_object: 0, room_resource: 0 };
  assert.deepEqual(readReq(writeReq(r), NOW), r);
});
test('freshness: 6 s old and 1 s ahead are the limits; null skips the test', () => {
  for (const [read, t] of [[readReq, tsv(HEAD)], [readView, tsv(VHEAD)]]) {
    assert.ok(read(t, AT + 6000)); assert.equal(read(t, AT + 6001), null);
    assert.ok(read(t, AT - 1000)); assert.equal(read(t, AT - 1001), null);
    assert.ok(read(t, null)); assert.equal(read(t, undefined), null, 'a forgotten clock is still checked');
  }
});
test('text cannot break out of its field, whatever a name contains', () => {
  const name = "Zo\u00eb \u{1f409} 100% !'()*\\ \"q\"";
  const row = "a\tb\nEND\n\x7f";
  const t = writeReq({ ...REQUEST, character: name, target: { object_id: 1, name: row } });
  assert.match(t, /^[\x20-\x7e\t\n]*$/);
  const r = readReq(t, NOW);
  assert.equal(r.character, name); assert.equal(r.target.name, 'a b END  ');
  const long = readReq(writeReq({ ...REQUEST, character: '\u{1f409}'.repeat(400) }), NOW);
  assert.equal(long.character, '\u{1f409}'.repeat(256), 'long names are cut between characters and still parse');
  assert.equal(readReq(writeReq({ ...REQUEST, character: 'x\ud800' }), NOW).character, 'x\ufffd');
});
test('writers refuse what their reader would refuse', () => {
  for (const patch of [{ pid: 0 }, { at: NaN }, { session: 'a\tb' }, { account: '' }, { server: undefined }, { player_id: -1 }, { caps: ['a b'] },
    { position: { x: 1.5, y: 1, angle: 0 } }, { target: { object_id: 0, name: '' } }, { facts: [{ order_id: ID, rev: 1, fact: 'dancing' }] },
    { facts: [{ order_id: ID, rev: 1, fact: 'near', distance: Infinity }] }]) assert.throws(() => writeReq({ ...REQUEST, ...patch }), TypeError);
  for (const o of [{ id: 'x y' }, { rev: 0 }, { action: 'dance' }, { state: 'odd' }, { left_ms: NaN }, { room_security: -1 }, { ground: { col: 0, row: 1 } }, { object: { object_id: 0 } }])
    assert.throws(() => writeView(view(order(ID, 'move', o))), TypeError, JSON.stringify(o));
  assert.throws(() => writeView(view(order(ID, 'move'), order(ID, 'move'))), TypeError);
  const wide = '\u{1f409}'.repeat(256), big = i => order('id' + i, 'cast', { title: wide, object: { object_id: 1, name: wide }, spell: { name: wide } });
  assert.throws(() => writeView(view(...Array.from({ length: 8 }, (_, i) => big(i)))), RangeError);
});
test('writer rounding: door fractions floor, distance keeps two places, time never negative', () => {
  assert.deepEqual(readView(writeView(view(order(ID, 'exit', { left_ms: -3.2, ground: { col: 1.5, row: 9.99 } }))), NOW).orders[0],
    order(ID, 'exit', { left_ms: 0, ground: { col: 1, row: 9 } }));
  assert.equal(readReq(writeReq({ ...REQUEST, facts: [{ order_id: ID, rev: 1, fact: 'near', distance: 1.41421 }] }), NOW).facts[0].distance, 1.41);
});
test('the gate can re-address a friend\'s record with a wrong clock', () => {
  const friend = readReq(tsv(HEAD.with(2, AT - 3600000)), null);
  const mine = { ...friend, at: NOW, pid: 99, account: 'fixture2', character: 'Test Sable', server: 'local:1', player_id: 7 };
  assert.deepEqual(readReq(writeReq(mine), NOW), mine);
});
test('the made-up pid of a client on another computer fits, both ways', () => {
  const pid = 8_999_000_004_242;
  assert.equal(F.parseGuideRequest(F.renderGuideRequest({ ...REQUEST, pid }), NOW).pid, pid);
  assert.equal(F.parseGuide(F.renderGuide({ ...view(), pid }), NOW).pid, pid);
});
