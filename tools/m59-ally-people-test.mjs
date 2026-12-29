// Offline: bridge players as people who can be asked, the order kinds that need `orders2`, what a person
// shares, and orders in a bot's words. A hand-wound clock and no broker, game or fleet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonOrders } from './m59-person-orders.mjs';
import { OrderGuests, guestAgent } from './m59-order-guests.mjs';
import { parseGuide, renderGuideRequest } from './m59-guide-format.mjs';
import { allyDetail, nextExitSquare, spellSafety } from './m59-ally-data.mjs';

const dirs = []; after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const ROOMS = { 8: ['North Road', 1008], 11: ['Old Inn', 1011], 12: ['Far Field', 1012], 1: ['The Underworld', 1001] };
const MAP = { rooms: { 8: { num: 8, name: 'North Road', rows: 40, cols: 40, goExits: [{ row: 5, col: 6, to: 11 }], edgeExits: [] },
  11: { num: 11, name: 'Old Inn', rows: 20, cols: 20, goExits: [{ row: 9, col: 1, to: 8 }, { row: 2, col: 3, to: 12 }], edgeExits: [] }, 12: { num: 12, name: 'Far Field', rows: 60, cols: 60, goExits: [{ row: 1, col: 2, to: 11 }], edgeExits: [] } } };
const SERVER = '127.0.0.1:5959', AGENT = guestAgent(SERVER, 'Test Rowan');
const rat = (id, col = 15, row = 20) => ({ id, name: 'giant rat', col, row, is_player: false, can: ['attack'] });
const herb = (id, col = 14, row = 20) => ({ id, name: 'test herb', col, row, is_player: false, can: ['get'] });
const lead = (id = 502, col = 14, row = 22) => ({ id, name: 'Test Lead', col, row, is_player: true, can: [] });

function world() {
  const w = { now: 1766500000000, facts: [], leaderRoom: null, n: 0,
    me: { character: 'Test Rowan', server: SERVER, session: 's1', player_id: 501, room: 8, col: 12.5, row: 20.5, objects: [], accepting: true, display: true, share: {}, carried: {} } };
  const dir = mkdtempSync(join(tmpdir(), 'm59-people-')); dirs.push(dir);
  w.guests = new OrderGuests({ now: () => w.now, roomBy: r => { const n = Object.keys(ROOMS).find(k => ROOMS[k][1] === r); return n ? { num: +n, name: ROOMS[n][0], size: { cols: 60, rows: 60 } } : null; }, taken: n => n === 'Fleet Bot' });
  w.book = new PersonOrders({ dir, fleet: 'fixture', brokerPid: 7, now: () => w.now, tickMs: 0, facts: () => null, pidAlive: () => false, agents: () => [], guests: w.guests,
    roomInfo: n => ROOMS[n] ? { name: ROOMS[n][0], room_resource: ROOMS[n][1] } : null, whereIs: n => n === 'Test Lead' ? w.leaderRoom : null, nextExit: (a, b, at) => nextExitSquare(MAP, a, b, at), spellSafety,
    safeRoom: () => 11, neverRoom: n => n === 12 ? 'a trap' : null, formationSquare: ({ at, leader, place }) => ({ col: (leader ?? at).col + place, row: (leader ?? at).row }) });
  w.report = () => w.guests.report({ ...w.me, room_resource: ROOMS[w.me.room][1], room_security: 7, facts: w.facts });
  w.run = async (ms, each = () => {}) => { for (const end = w.now + ms; w.now < end;) { w.now += 250; each(); if (!w.silent) w.report(); w.book.allyRows(); await w.book.tick(); } };
  w.ask = order => w.book.ask({ id: `mcs.${++w.n}:x`, agent: AGENT, order, from: 'Test Lead' });
  w.refused = (code, order) => assert.rejects(w.ask(order), e => e.code === code || assert.fail(`${e.code}: ${e.message}`));
  w.screen = () => w.book.drawn(AGENT);
  w.say = fact => { const o = w.screen().at(-1); w.facts.push({ order_id: o.id, rev: o.rev, fact }); };
  w.row = () => w.book.allyRows()[0];
  w.book.setEnabled(true); w.book.start(); w.report();
  return w;
}

test('who is listed: only one who takes orders or shares something', async () => {
  const w = world(); await w.run(250);
  assert.deepEqual([w.row().agent, w.row().askable, w.row().guest, w.row().vitals], [AGENT, true, true, null]);
  assert.deepEqual([w.row().room, w.row().at], [{ num: 8, name: 'North Road' }, { col: 12, row: 20 }]);
  w.me.accepting = false; await w.run(250); assert.deepEqual(w.book.allyRows(), []);
  w.me.share = { vitals: true }; w.me.vitals = { health: { value: 30, max: 40 }, mana: { value: 1, max: 9 }, vigor: null }; await w.run(250);
  assert.equal(w.row().askable, false); assert.deepEqual(w.row().vitals.health, { value: 30, max: 40 });
  await w.refused('hidden', { kind: 'follow', leader: 'Test Lead' });
  w.silent = true; await w.run(16_000); assert.deepEqual(w.book.allyRows(), []);
  assert.throws(() => w.guests.report({ ...w.me, character: 'Fleet Bot', room_resource: 1, room_security: 1 }), /roster/);
});

test('sharing: nothing until it is on, gone at once when it is off', () => {
  const w = world(); w.me.pack = [{ id: 9, name: 'mace', amount: 1, worn: true }]; w.report();
  const detail = () => { const g = w.guests.get(AGENT); return allyDetail({ agent: AGENT, character: g.character, driver: 'person', now: w.now, shared: g.share, vitals: g.vitals, pack: g.pack, vaults: g.vault, abilities: g.abilities }); };
  assert.equal(w.guests.get(AGENT).pack, null); assert.deepEqual(detail().pack, { state: 'not-shared' });
  w.me.share = { pack: true, vault: true }; w.report();
  assert.equal(detail().pack.state, 'known'); assert.equal(detail().pack.items[0].worn, true); assert.equal(detail().vault.state, 'unknown'); assert.equal(detail().abilities.state, 'not-shared');
  w.me.share = {}; w.report(); assert.deepEqual(detail().pack, { state: 'not-shared' }); assert.equal(w.guests.get(AGENT).pack, null);
});

test('attack all: marks move with the room, a kill is counted, done when none is left for 5 s', async () => {
  const w = world(); await w.refused('bad-target', { kind: 'attack_all', name: 'giant rat' });
  w.me.objects = [rat(900), rat(901, 30, 20), lead()]; await w.run(250);
  const o = await w.ask({ kind: 'attack_all', name: 'giant rat' });
  assert.deepEqual([o.kind, o.state, o.detail], ['attack_all', 'asked', 'asked']);
  await w.run(250); assert.deepEqual(w.screen()[0].objects.map(x => x.id), [900, 901]); assert.deepEqual(w.screen()[0].count, { done: 0, left: 2 }); assert.equal(w.screen()[0].from, 'Test Lead');
  w.say('seen'); w.say('accepted'); await w.run(500); assert.equal(w.row().order.detail, '2 left');
  w.me.objects = [rat(901, 30, 20)]; await w.run(3000); assert.deepEqual(w.screen()[0].count, { done: 1, left: 1 });
  w.me.objects = []; await w.run(4500); assert.equal(w.row().order.state, 'accepted');
  await w.run(1000); assert.equal(w.row().order, null); assert.equal(w.row().recent[0].state, 'completed'); assert.equal(w.screen()[0].state, 'completed');
  await w.run(3500); assert.deepEqual(w.screen(), []);
});

test('a save renumbers every rat, and none of them counts as killed', async () => {
  const w = world(); w.me.objects = [rat(900), rat(901)]; w.report(); await w.ask({ kind: 'attack_all', name: 'giant rat' }); await w.run(500);
  w.me.player_id = 601; w.me.objects = [rat(1900), rat(1901)]; await w.run(4000);
  assert.deepEqual(w.screen()[0].count, { done: 0, left: 2 });
});

test('take: only the pack proves it', async () => {
  const w = world(); w.me.objects = [herb(700)]; w.me.carried = { 'test herb': 2 }; w.report();
  await w.ask({ kind: 'take', room: 8, target_id: 700 }); await w.run(500);
  assert.deepEqual([w.screen()[0].col, w.screen()[0].row, w.screen()[0].objects[0].id], [14, 20, 700]);
  w.me.objects = []; w.me.carried = { 'test herb': 3 }; await w.run(500); assert.equal(w.row().recent[0].state, 'completed');
  w.me.objects = [herb(701)]; w.report(); await w.ask({ kind: 'take', room: 8, target_id: 701 }); await w.run(500);
  w.say('accepted'); w.say('done'); await w.run(3000); assert.equal(w.row().order.state, 'accepted', 'saying so is not enough');
  w.me.objects = []; await w.run(4500); assert.deepEqual([w.row().recent[0].state, w.row().recent[0].code], ['failed', 'not-carried']);
});

test('take all: the floor is empty and something is in the pack', async () => {
  const w = world(); w.me.objects = [herb(700), herb(701, 20, 20)]; w.me.carried = { 'test herb': 0 }; w.report();
  await w.ask({ kind: 'take_all', name: 'test herb' }); await w.run(250); assert.equal(w.screen()[0].count.left, 2);
  w.me.objects = [herb(701, 20, 20)]; w.me.carried = { 'test herb': 1 }; await w.run(2500); assert.deepEqual(w.screen()[0].count, { done: 1, left: 1 });
  w.me.objects = []; w.me.carried = { 'test herb': 2 }; await w.run(2500); assert.equal(w.row().recent[0].state, 'completed');
});

test('follow: goes through doors, shows the way, ends only when stood down', async () => {
  const w = world(); w.me.objects = [lead()]; w.leaderRoom = 8; w.report();
  await w.ask({ kind: 'follow', leader: 'Test Lead' }); await w.run(250); w.say('accepted'); await w.run(500);
  assert.equal(w.row().order.state, 'doing'); assert.equal(w.row().order.detail, 'with you'); assert.equal(w.screen()[0].next, null);
  w.leaderRoom = 12; w.me.objects = []; await w.run(4000);
  assert.deepEqual(w.screen()[0].next, { col: 6, row: 5, to: 11, to_name: 'Old Inn', rooms_left: 2 });
  assert.deepEqual([w.row().order.progress.left, w.row().order.progress.destination_name], [2, 'Far Field']);
  w.me.room = 11; await w.run(500); assert.deepEqual([w.screen()[0].next.col, w.screen()[0].next.to, w.screen()[0].here], [3, 12, true]); assert.equal(w.row().order.progress.crossed, 1);
  w.me.room = 12; w.me.objects = [lead()]; await w.run(60 * 60_000 / 60); assert.equal(w.row().order.state, 'doing'); assert.equal(w.screen()[0].next, null);
  await w.ask({ kind: 'stand_down' }); assert.equal(w.row().order, null); assert.equal(w.screen()[0].state, 'cancelled');
});

test('assist: the target changes with the commander, the answer is kept', async () => {
  const w = world(); w.me.objects = [lead(), rat(900), rat(901)]; w.report();
  await w.ask({ kind: 'assist', leader: 'Test Lead' }); await w.run(250); w.say('accepted'); await w.run(250);
  const id = w.screen()[0].id; assert.equal(w.screen()[0].objects[0].id, 502);
  await w.ask({ kind: 'assist', leader: 'Test Lead', target_id: 901, target_name: 'giant rat' }); await w.run(250);
  assert.deepEqual([w.screen().length, w.screen()[0].id, w.screen()[0].objects[0].id, w.screen()[0].quiet], [1, id, 901, true]); assert.notEqual(w.row().order.state, 'asked');
  w.me.objects = [lead(), rat(900)]; await w.run(3000); assert.equal(w.screen()[0].objects[0].id, 502, 'the target is gone: back beside the leader');
  await w.refused('bad-target', { kind: 'assist', leader: 'Test Lead', target_id: 502, target_name: 'Test Lead' });
});

test('bring: it must leave the pack while the asker is in the room', async () => {
  const w = world(); w.me.carried = { 'test herb': 12 }; w.leaderRoom = 11; w.report();
  await w.ask({ kind: 'bring', item: 'test herb', amount: 10, leader: 'Test Lead' }); await w.run(500);
  assert.deepEqual([w.screen()[0].item, w.screen()[0].amount, w.screen()[0].next.to], ['test herb', 10, 11]);
  w.me.carried = { 'test herb': 11 }; await w.run(500);                              // dropped on the way
  w.me.room = 11; w.me.objects = [lead()]; await w.run(500); w.me.carried = { 'test herb': 2 }; await w.run(500);
  assert.equal(w.row().order.state !== 'completed' && !!w.row().order, true, 'nine is not ten');
  w.me.carried = { 'test herb': 1 }; await w.run(500); assert.equal(w.row().recent[0].state, 'completed');
});

test('words of a bot: go is a move here and a route elsewhere; a kind his game cannot draw and a stale room are refused', async () => {
  const w = world(); w.me.objects = [rat(900)]; w.report();
  await w.ask({ kind: 'go', room: 8, col: 20, row: 20 }); assert.equal(w.screen().at(-1).kind, 'move');
  await w.ask({ kind: 'go', room: 12 }); await w.run(250); assert.deepEqual([w.screen().at(-1).kind, w.screen().at(-1).destination.name, w.row().order.progress.left], ['route', 'Far Field', 2]);
  w.now += 1000; await w.refused('no-display', { kind: 'rest' }); await w.refused('changed', { kind: 'attack', room: 12, target_id: 900, name: 'giant rat' });
  await w.refused('bad-target', { kind: 'follow', leader: 'Test Rowan' }); await w.refused('bad-target', { kind: 'take', room: 8, target_id: 900 });
  w.me.room = 12; await w.run(500); assert.equal(w.row().recent[0].state, 'completed');
  w.me.room = 8; w.me.objects = [rat(900), lead()]; await w.run(1250);
  await w.refused('players-near', { kind: 'cast', room: 8, spell: 'earthquake' });
  await w.refused('bad-target', { kind: 'cast', room: 8, spell: 'fireball', target_id: 502 });
  await w.ask({ kind: 'cast', room: 8, spell: 'minor heal', target_id: 502 }); assert.deepEqual([w.screen().at(-1).spell, w.screen().at(-1).harmful], ['minor heal', false]);
});

// ---- the newest kinds
const KINDS = ['retreat', 'formation', 'give', 'use', 'equip', 'rest'];
const able = () => { const w = world(); w.me.kinds = KINDS; w.me.worn = []; w.report(); return w; };

test('the newest kinds go only to a game that says it draws them, each by itself; the rest of a bot is refused in words', async () => {
  const w = world(), LEAD = { leader: 'Test Lead' }; w.me.objects = [lead()];
  const orders = { retreat: { room: 11 }, formation: { ...LEAD, shape: 'line' }, give: { ...LEAD, item: 'mace' }, use: { item: 'mace' }, equip: { item: 'mace' }, rest: {} };
  w.me.worn = []; w.report();
  for (const [kind, more] of Object.entries(orders)) { w.now += 1000; w.report(); await w.refused('no-display', { kind, ...more }); }
  assert.deepEqual(w.screen(), []);
  w.me.kinds = ['rest', 'dance']; w.now += 1000; w.report(); await w.ask({ kind: 'rest' }); assert.equal(w.screen()[0].kind, 'rest'); await w.refused('no-display', { kind: 'use', item: 'mace' });
  for (const order of [{ kind: 'support', what: 'heal' }, { kind: 'errand', what: 'sell' }, { kind: 'stance', stance: 'passive' }, { kind: 'say', text: 'x' }, { kind: 'eat' }, { kind: 'unequip', item: 'x' }, { kind: 'receive' }])
    await assert.rejects(w.ask(order), e => e.code === 'bad-order' && /^(a person|name the spell)/.test(e.message));
});

test('retreat: the nearest safe room, the way there, done on arrival; never by saying so', async () => {
  const w = able(); await w.ask({ kind: 'retreat' }); await w.run(250);
  const o = w.screen()[0]; assert.deepEqual([o.kind, o.title, o.destination, o.next.to], ['retreat', 'Retreat to Old Inn', { room: 11, name: 'Old Inn' }, 11]);
  assert.deepEqual(w.row().order.to, { room: 11, col: null, row: null });
  w.say('accepted'); await w.run(2000); w.say('done'); await w.run(500); assert.equal(w.row().order.state, 'accepted');
  w.me.room = 11; await w.run(500); assert.deepEqual([w.row().recent[0].state, w.row().recent[0].detail], ['completed', 'safe']);
  await w.refused('bad-target', { kind: 'retreat' });                                   // there already
  await assert.rejects(w.ask({ kind: 'retreat', room: 12 }), /nobody is sent there: a trap/);
});

test('formation: on the ground it ends when he stands there; round the leader the square moves with him and never ends', async () => {
  const w = able(); await w.ask({ kind: 'formation', leader: 'Test Lead', shape: 'line', facing: 90, col: 20, row: 20, first_place: 3 }); await w.run(250);
  assert.deepEqual([w.screen()[0].col, w.screen()[0].row, w.screen()[0].shape, w.screen()[0].facing], [23, 20, 'line', 90]);
  assert.deepEqual(w.row().order.formation, { shape: 'line', place: 3 });
  w.say('shown'); w.say('accepted'); w.say('done'); await w.run(2500); assert.equal(w.row().order.state, 'accepted', 'saying so is not enough');
  w.me.col = 23.5; await w.run(500); assert.deepEqual([w.row().recent[0].state, w.row().recent[0].detail], ['completed', 'in place']);
  await w.refused('bad-target', { kind: 'formation', leader: 'Test Lead', shape: 'wedge' });             // the leader is elsewhere
  w.me.objects = [lead(502, 30, 20)]; await w.run(250); await w.ask({ kind: 'formation', leader: 'Test Lead', shape: 'wedge', first_place: 2 }); await w.run(250);
  const now = () => w.screen().at(-1), first = now(); assert.equal(first.col, 32); w.say('shown'); w.say('accepted');
  w.me.col = 32.5; await w.run(60_000); assert.deepEqual([w.row().order.state, w.row().order.detail], ['doing', 'in place']);
  w.me.objects = [lead(502, 36, 20)]; await w.run(1500);
  assert.deepEqual([now().id, now().col, now().quiet, now().rev > first.rev, w.row().order.state !== 'asked'], [first.id, 38, true, true, true]);
  await w.ask({ kind: 'stand_down' }); assert.equal(w.row().order, null);
});

test('give: it must leave the pack while the one who asked is in the room', async () => {
  const w = able(); w.me.carried = { 'test herb': 5 }; w.me.objects = [lead()]; w.report();
  await w.ask({ kind: 'give', item: 'test herb', amount: 2, leader: 'Test Lead' }); await w.run(500);
  assert.deepEqual([w.screen()[0].title, w.screen()[0].item, w.screen()[0].amount], ['Give Test Lead 2 test herb', 'test herb', 2]);
  w.say('accepted'); w.say('done'); await w.run(2000); assert.ok(w.row().order);
  w.me.carried = { 'test herb': 3 }; await w.run(500); assert.equal(w.row().recent[0].state, 'completed');
});

test('use and rest end by his word, in any room; equip only when the server shows it worn', async () => {
  for (const order of [{ kind: 'use', item: 'mace' }, { kind: 'rest' }]) {
    const w = able(); await w.ask(order); await w.run(500); w.say('done'); await w.run(2000); assert.equal(w.row().order.state, 'asked');
    w.me.room = 12; await w.run(500); assert.deepEqual([w.screen()[0].here, w.screen()[0].col], [true, null]);
    w.say('accepted'); await w.run(2000); assert.equal(w.row().recent[0].state, 'completed', order.kind);
  }
  const w = able(); await w.ask({ kind: 'equip', item: 'mace' }); w.say('shown'); w.say('accepted'); w.say('done');
  w.me.worn = [77]; await w.run(3000); assert.equal(w.row().order.state, 'accepted', 'something else is worn');
  w.me.wearing = { mace: true }; await w.run(500); assert.deepEqual([w.row().recent[0].state, w.row().recent[0].detail], ['completed', 'wearing it']);
  await assert.rejects(w.ask({ kind: 'equip', item: 'mace' }), /wearing mace already/);
  w.me.wearing = {}; w.me.carried = { mace: 0 }; w.now += 1000; w.report(); await assert.rejects(w.ask({ kind: 'equip', item: 'mace' }), /they have no mace/); await assert.rejects(w.ask({ kind: 'use', item: 'mace' }), /they have no mace/);
  await w.refused('bad-order', { kind: 'equip', what: 'best' });
  w.me.carried = {}; w.me.share = { pack: true }; w.me.pack = [{ id: 77, name: 'mace' }]; w.now += 1000; w.report(); await assert.rejects(w.ask({ kind: 'equip', item: 'mace' }), /wearing mace already/, 'a shared pack names the ids');
  delete w.me.worn; w.now += 1000; w.report(); await assert.rejects(w.ask({ kind: 'equip', item: 'mace' }), /cannot be seen/);
});

test('a person is sent to the safe room the bots choose, and never to a hazard', async () => {
  const { safeRoomFrom } = await import('./m59-ally-kinds.mjs'), { allySurroundings } = await import('./m59-rts-gateway.mjs'), { hazardReason, loadMap } = await import('./m59-map.mjs'), around = allySurroundings(loadMap());
  const to = [101, 200, 38].map(n => safeRoomFrom(n, around)); assert.deepEqual(to, [103, 200, 52]); assert.ok(to.every(n => !hazardReason(n))); assert.equal(safeRoomFrom(999999, around), null);
});

test('formation: a person turns with the leader as the bots do, unless the order says which way', async () => {
  const { formationSquare } = await import('./m59-ally-formation.mjs'), w = able(); w.book.formationSquare = formationSquare; w.me.objects = [lead(502, 30, 20)]; await w.run(250);
  const at = () => { const t = w.screen().at(-1); return [t.col, t.row, t.facing]; };
  await w.book.ask({ id: 'mcs.90:x', agent: AGENT, from: 'Test Lead', heading: 0, order: { kind: 'formation', leader: 'Test Lead', shape: 'column' } }); await w.run(250); assert.deepEqual(at(), [28, 20, 0], 'he looks east: behind him is west');
  for (let row = 19; row > 14; row--) { w.me.objects = [lead(502, 30, row)]; await w.run(1000); } assert.deepEqual(at(), [30, 17, 90], 'he walked north: behind him is south');
  await w.ask({ kind: 'formation', leader: 'Test Lead', shape: 'column', facing: 180 }); await w.run(250); assert.deepEqual(at(), [32, 15, 180]);
  for (let row = 16; row < 20; row++) { w.me.objects = [lead(502, 30, row)]; await w.run(1000); } assert.deepEqual(at(), [32, 19, 180]);
});

test('formation: a place on blocked ground is given beside it, and the card and the roster say so as a bot does', async () => {
  const { formationSquare } = await import('./m59-ally-formation.mjs'), w = able(), said = 'beside it: the ground there is blocked'; let wall = (c, r) => c === 20 && r === 20;
  w.book.formationSquare = p => formationSquare({ ...p, walkable: (c, r) => !wall(c, r) });
  await w.ask({ kind: 'formation', leader: 'Test Lead', shape: 'line', facing: 90, col: 20, row: 20 }); await w.run(250);
  let o = w.screen().at(-1); assert.notDeepEqual([o.col, o.row], [20, 20]); assert.equal(o.title, `Form a line here, ${said}`);
  w.say('shown'); w.say('accepted'); w.me.col = o.col + 0.5; w.me.row = o.row + 0.5; await w.run(2500); assert.deepEqual([w.row().recent[0].state, w.row().recent[0].detail], ['completed', `in place, ${said}`]);
  wall = () => false; w.me.objects = [lead(502, 30, 20)]; await w.run(250); await w.ask({ kind: 'formation', leader: 'Test Lead', shape: 'column', facing: 90 }); await w.run(250);
  o = w.screen().at(-1); assert.equal(o.title, 'Form a column with Test Lead', 'free ground: nothing is said');
  w.say('shown'); w.say('accepted'); w.me.col = o.col + 0.5; w.me.row = o.row + 0.5; await w.run(500); assert.equal(w.row().order.detail, 'in place');
  wall = (c, r) => c === 30 && r === 23; w.me.objects = [lead(502, 30, 21)]; await w.run(2000); assert.match(w.screen().at(-1).title, new RegExp(said), 'he walked on, and now it is blocked');
  w.me.objects = [lead(502, 30, 25)]; await w.run(2000); assert.equal(w.screen().at(-1).title, 'Form a column with Test Lead');
});

test('nobody reads the roster any more: the order does not outlive its commander for long', async () => {
  const w = world(); w.me.objects = [lead()]; w.report(); await w.ask({ kind: 'follow', leader: 'Test Lead' });
  for (let i = 0; i < 4 * 95; i++) { w.now += 250; w.report(); if (i === 4) { w.say('shown'); } await w.book.tick(); }
  assert.equal(w.row().order, null); assert.equal(w.row().recent[0].code, 'time');
});

test('a debug client gets the new kinds only when it says orders2', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm59-people-')); dirs.push(dir); mkdirSync(join(dir, 'guide', 'in'), { recursive: true });
  let now = 1766500000000, caps = ['orders'];
  const look = () => ({ room: { num: 8, name: 'North Road', size: { cols: 60, rows: 60 } }, room_wire: { resolved_room_num: 8, room_resource_id: 1008, room_security_u32: 7 }, you: { object_id: 501, col: 12, row: 20 },
    objects: [rat(900), lead()], observation: { contents: { quality: 'live' }, position: { quality: 'live', at_ms: now } } });
  let accepting = true;
  const book = new PersonOrders({ dir, fleet: 'fixture', brokerPid: 7, now: () => now, tickMs: 0, pidAlive: () => true, agents: () => ['t1'], share: () => ({ parts: { vitals: true, pack: false, vault: false, abilities: false }, vitals: { health: { value: 1, max: 2 } }, accepting }),
    facts: () => ({ holder: 'person', claimPid: 42, account: 'fixture1', character: 'Test Rowan', server: SERVER, look: look(), health_pct: 90 }) });
  const write = () => writeFileSync(join(dir, 'guide', 'in', '42.tsv'), renderGuideRequest({ at: now, pid: 42, session: 'x1', server: SERVER, account: 'fixture1', character: 'Test Rowan', player_id: 501, room_object: 1, room_resource: 1008, room_security: 7, caps, front: true, display: true, idle_s: 0, position: null, target: null, facts: [] }));
  book.setEnabled(true); book.start(); write(); await book.tick();
  assert.equal(book.allyRows()[0].askable, true); assert.equal(book.allyRows()[0].vitals.health.value, 1);
  const ask = () => book.ask({ id: 'a' + now, agent: 't1', from: 'Test Lead', order: { kind: 'attack_all', name: 'giant rat' } });
  await assert.rejects(ask(), e => e.code === 'no-display');
  caps = ['orders', 'orders2']; now += 1000; write(); await ask(); now += 250; await book.tick();
  const o = parseGuide(readFileSync(join(dir, 'guide', 'out', '42.tsv'), 'utf8'), now).orders[0];
  assert.deepEqual([o.action, o.marks, o.count, o.from], ['attack_all', [{ object_id: 900, name: 'giant rat' }], { done: 0, left: 1 }, 'Test Lead']);
  const newest = () => book.ask({ id: 'n' + now, agent: 't1', from: 'Test Lead', order: { kind: 'use', item: 'mace' } });
  now += 1000; write(); await assert.rejects(newest(), e => e.code === 'no-display' && e.message === 'their client cannot show that kind of order');
  caps = ['orders', 'orders3']; now += 1000; write(); await assert.rejects(newest(), e => e.code === 'no-display');
  caps = ['orders', 'orders2', 'orders3']; now += 1000; write(); await newest(); now += 250; write(); await book.tick();
  const u = parseGuide(readFileSync(join(dir, 'guide', 'out', '42.tsv'), 'utf8'), now).orders.at(-1); assert.deepEqual([u.action, u.item, u.title], ['use', 'mace', 'Use mace']);
  accepting = false; now += 1000; write(); await assert.rejects(ask(), e => e.code === 'hidden'); assert.equal(book.allyRows()[0].askable, false);
  await book.close();
});

test('the drawn way does not lead through the illusion wall of room 27', async () => {
  const { routeBetween } = await import('./m59-ally-data.mjs'), { loadMap } = await import('./m59-map.mjs'), map = loadMap();
  assert.equal(routeBetween(map, 2500, 101), null); assert.ok(routeBetween(map, 2500, 27)?.length); assert.ok(routeBetween(map, 101, 5)?.length);
});

test('Hazar and Raza share their files; the name the server sends tells each pair apart', async () => {
  const { TWIN_ROOMS, findRoom, safeSpotsOf } = await import('./m59-ally-data.mjs'), { loadMap } = await import('./m59-map.mjs'), map = loadMap(), byFile = new Map();
  for (const r of Object.values(map.rooms)) { const k = `${r.roomRsc}:${r.roo?.security}`; byFile.set(k, [...(byFile.get(k) ?? []), r]); }
  const pairs = [...byFile.values()].filter(v => v.length > 1);
  assert.equal(pairs.length, 8); assert.deepEqual(new Set(pairs.flat().map(r => r.num)), TWIN_ROOMS, 'a new pair on the map belongs in TWIN_ROOMS');
  for (const pair of pairs) for (const r of pair) {
    const seen = { resource: r.roomRsc, security: r.roo.security };
    assert.equal(findRoom(map, { ...seen, nameResource: r.nameRsc })?.num, r.num, r.name); assert.equal(findRoom(map, seen), null, 'without the name nobody can say');
    assert.equal(safeSpotsOf(map, { ...seen, nameResource: r.nameRsc }).room, r.num);
    const guests = new OrderGuests({ roomBy: (resource, security, nameResource) => { const x = findRoom(map, { resource, security, nameResource }); return x && { num: x.num, name: x.name, size: null }; } });
    const agent = guests.report({ character: 'Test Rowan', server: SERVER, session: 's1', player_id: 501, room_resource: r.roomRsc, room_security: r.roo.security, room_name_resource: r.nameRsc, accepting: true });
    assert.equal(guests.facts(agent).look.room_wire.resolved_room_num, r.num, r.name);
  }
  const alone = Object.values(map.rooms).find(r => r.num === 2500); assert.equal(findRoom(map, { resource: alone.roomRsc, security: alone.roo.security })?.num, 2500, 'an old client without the name goes on as before');
});

test('the sheet: what the client knows now, with the numbers of the book; a lost one goes', async () => {
  const { abilitiesFrom } = await import('./m59-ally-data.mjs'), book = { read_at: { skills: 5, spells: 5 }, skills: { dodge: { ability: 9 }, parry: { ability: 4 } }, spells: { light: { ability: 7 } } };
  const names = live => { const a = abilitiesFrom(book, live); return [a.skills.map(s => `${s.name} ${s.percent}`), a.spells.map(s => s.name)]; };
  assert.deepEqual(names(null), [['dodge 9', 'parry 4'], ['light']]);
  assert.deepEqual(names({ skills: [], spells: [] }), [['dodge 9', 'parry 4'], ['light']], 'lists that have not come say nothing');
  assert.deepEqual(names({ read: { skills: true, spells: true }, skills: [{ name: 'dodge' }, { name: 'slash' }], spells: [] }), [['dodge 9', 'slash null'], []]);
});
