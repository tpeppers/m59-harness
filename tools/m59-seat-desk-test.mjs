#!/usr/bin/env node
// The MANAGE rows that open a second window in a bot's body (tools/plans/seat.mjs): offline, with a pretend door and a
// pretend waiting client that listens at the same named pipe as the real one. No window is opened.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrokerReader } from './m59-rts-gateway.mjs';
import { gatherEntries } from './m59-plan-desk.mjs';
import { createSeatProvider, waitingClient } from './plans/seat.mjs';

const box = mkdtempSync(join(tmpdir(), 'm59-seat-desk-')), TICKET = 'a1'.repeat(16), kids = []; after(() => { for (const k of kids) k.kill(); rmSync(box, { recursive: true, force: true, maxRetries: 5 }); });
const until = async (f, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t;) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 40)); } throw Error('waited too long: ' + f); };
const win32 = process.platform === 'win32';
test('the ticket goes through the pipe, never on the command line; a client that cannot wait is refused', { skip: !win32 }, async () => {
  const exe = join(box, 'client.bin'), got = join(box, 'got.txt'), body = join(box, 'client.mjs'); writeFileSync(exe, 'an older client'); await assert.rejects(waitingClient({ exe }), /needs a newer build/);
  writeFileSync(exe, '..M59STANDBY 1 ready %lu %d..');
  writeFileSync(body, `import net from 'node:net'; import { writeFileSync } from 'node:fs'; net.createServer(s => { s.on('error', () => {}); s.write('M59STANDBY 1 ready ' + process.pid + ' 1\\n'); let t = ''; s.on('data', d => { t += d; if (t.endsWith('end\\n')) { writeFileSync(${JSON.stringify(got)}, t); s.write('accepted\\n'); } }); }).listen('\\\\\\\\.\\\\pipe\\\\m59-standby-' + process.pid + '-' + process.env.M59_STANDBY);`);
  let child; const w = await waitingClient({ exe, start: (e, a, o) => { child = spawn(process.execPath, [body, ...a], { ...o, detached: false }); kids.push(child); return child; } });
  await w.give({ name: 't2', ticket: TICKET, host: '127.0.0.1', port: 4321 }); const hex = s => Buffer.from(s).toString('hex'), text = readFileSync(got, 'utf8');
  for (const l of [`account=${hex('t2')}`, `password=${hex(TICKET)}`, `host=${hex('127.0.0.1')}`, `port=${hex('4321')}`]) assert.ok(text.includes(l + '\n'), l);
  const line = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${child.pid}").CommandLine`], { encoding: 'utf8', windowsHide: true }); assert.ok(line.includes('standby-idle') && !line.includes(TICKET)); w.end(); await until(() => w.over);
});

const map = { rooms: { 52: { num: 52, roomRsc: 700 }, 2500: { num: 2500, roomRsc: 701 }, 43: { num: 43, roomRsc: 702 }, 1: { num: 1, roomRsc: 703 } } };
const stages = []; after(() => { for (const s of stages) s.state = { state: 'ended' }; });
function stage() {
  let t = Date.now(); const s = { on: true, lent: [], held: null, returned: [], state: { state: 'in' }, windows: [], calls: [], granted: true, pilot: 77 }, desk = {}, client = { pid: 77, agent: 't1', character: 'Test Rowan', version: 5, vitals: { health: { value: 30, max: 30 } }, place: { resource: 700, security: 1, col: 4, row: 5 } };
  stages.push(s); const seats = { on: async () => s.on, lend: async b => { s.lent.push(b); if (s.busy) throw Error('somebody is playing them'); return { seat_id: 's1', character: 'Test Sable', name: 't2', ticket: TICKET, host: '127.0.0.1', port: 1 }; }, state: async () => s.state, giveBack: async id => { s.returned.push(id); s.state = { state: 'ended', code: 'left', why: 'you gave them back' }; } };
  const openClient = async o => { const w = { env: o.env, over: false, given: null, ended: false, give: async t => { w.given = t; }, end: () => { w.ended = true; } }; s.windows.push(w); return w; };
  // The real reader of the gateway, over a pretend broker's HTTP.
  const GAME = { host: '127.0.0.1', port: 5 }, health = { pid: 9, fleet: 'lab', game_server: GAME, sessions: ['t1', 't2'], session_game_servers: { t1: GAME, t2: GAME } };
  const fetchImpl = async (url, init) => {
    const u = new URL(url), json = v => ({ ok: true, status: 200, json: async () => v }); if (u.pathname === '/health') return json(health);
    if (u.pathname === '/rts/v1/read') return json({ schema: 'm59-broker-rts-read/v1', read_only: true, observed_at: new Date(t).toISOString(), sequence: `${t}-9`, health, agents: ['t2'], equipment: {}, spells: {}, inventory: {}, commerce: {}, commander: { enabled: true }, control: { t2: {} },
      looks: { t2: { character: 'Test Sable', room: { num: 200 }, you: { object_id: 2, col: 1, row: 1 }, vitals: {}, objects: [] } }, fleet: { fleet: [{ agent: 't2', character: 'Test Sable', autopilot: { running: true } }] } });
    const { name, arguments: a } = JSON.parse(init.body).params; s.calls.push([name, a.action]);
    return json({ result: { content: [{ type: 'text', text: JSON.stringify(name === 'pilot' ? { piloted: [{ agent: 't1', pid: s.pilot, alive: true }] } : { lease_token: 'm59l_fixture_token_0001', agents: [{ agent: 't2', character: 'Test Sable', granted: s.granted, blocked_reason: s.granted ? null : s.why ?? 'they are saving their life' }] }) }] } });
  };
  const makeReader = o => new BrokerReader({ ...o, fetchImpl });
  const provider = createSeatProvider({ seats, held: async () => s.held, openClient, makeReader, now: () => t, loadMap: () => map }), ctx = { fleet: 'lab', dir: box, desk, client, agents: [{ agent: 't1', character: 'Test Rowan' }, { agent: 't2', character: 'Test Sable' }] };
  const see = () => provider.entries(ctx), go = async () => { await see(); const r = await provider.run('seat.take', { who: 't2' }, ctx); await provider.people.get(77).opening; return r; };
  return { s, ctx, client, provider, see, go, said: () => (desk.notices ?? []).map(n => n.text).join(' | '), pass: ms => { t += ms; }, seat: () => provider.people.get(77).seat };
}
test('switched off: no row, and loading the code leaves nothing running', () => {
  const at = f => JSON.stringify(new URL(f, import.meta.url).href), out = execFileSync(process.execPath, ['--input-type=module', '-e', `const n = () => process.getActiveResourcesInfo().filter(r => /Timeout|Immediate|TCP|Pipe.*Server|Process/.test(r)).length; await import(${at('./m59-ally-desk.mjs')}); const was = n();
    await import(${at('./m59-seat-door.mjs')}); const { provider } = await import(${at('./plans/seat.mjs')}); const ctx = { fleet: 'nobody', substrate: ${JSON.stringify(join(box, 'substrate'))}, dir: '.', desk: {}, agents: [], client: { pid: 1, agent: 't1' } };
    const rows = await provider.entries(ctx); console.log(JSON.stringify([rows, n() - was]));`], { encoding: 'utf8', windowsHide: true });
  assert.equal(out.trim(), '[[],0]');
});
test('no rows while the door is off; one while it is on', async () => { const x = stage(); x.s.on = false; assert.deepEqual(await x.see(), []); x.s.on = true; const rows = await x.see(); assert.deepEqual(rows.map(r => r.id), ['seat.take']); assert.deepEqual(rows[0].args[0].options.map(o => o.value), ['t2']); });
test('in, and back by the row; the window closes and the lease went to the door only', async () => {
  const x = stage(); assert.deepEqual(await x.go(), { ok: true, message: 'Test Sable: a second window opens in a few seconds.' }); assert.ok(x.seat(), x.said()); assert.equal(x.s.windows[0].given.ticket, TICKET); assert.equal(x.s.windows[0].env.M59_SEAT, '1', 'the client knows it is a second body'); assert.deepEqual(x.s.lent, [{ agent: 't2', broker_pid: 9, lease_token: 'm59l_fixture_token_0001' }]); assert.ok(!x.said().includes(TICKET));
  assert.deepEqual((await x.see()).map(r => [r.id, !!r.disabled]), [['seat.take', true], ['seat.back', false]]); assert.equal((await x.provider.run('seat.back', {}, x.ctx)).ok, true); await until(() => !x.seat()); assert.deepEqual(x.s.returned, ['s1']); assert.equal(x.s.windows[0].ended, true);
});
test('a bot led already: the desk\'s lease is used, and never released from here', async () => {
  const x = stage(); x.s.held = Object.defineProperty({ broker_pid: 9 }, 'lease_token', { value: 'm59l_the_desks_own_token' }); await x.go(); assert.ok(x.seat(), x.said()); assert.deepEqual(x.s.lent, [{ agent: 't2', broker_pid: 9, lease_token: 'm59l_the_desks_own_token' }]); assert.equal(x.s.calls.some(c => c[0] === 'commander_lease'), false);
  const y = stage(); y.s.held = x.s.held; y.s.busy = true; await y.go(); assert.equal(y.seat(), null); assert.equal(y.s.calls.some(c => c[0] === 'commander_lease'), false, 'the desk still holds it');
  const z = stage(); z.s.busy = true; await z.go(); assert.deepEqual(z.s.calls.filter(c => c[0] === 'commander_lease').map(c => c[1]), ['acquire', 'release'], 'a lease of our own is given back');
});
test('asked again right after coming back: on its way, not lost; later the real reason, and another reason at any time', async () => {
  const x = stage(), again = async why => { Object.assign(x.s, { granted: false, why }); await x.go(); return x.said().split(' | ').at(-1); };
  await x.go(); await x.provider.run('seat.back', {}, x.ctx); await until(() => !x.seat());
  assert.equal(await again('keeper is not answering'), 'Test Sable: coming back, a moment.'); assert.match(await again('this character is being led by Somebody; try again when they let go'), /led by Somebody/);
  x.pass(13_000); assert.match(await again('keeper is not answering'), /lost contact/);
});
test('the group Allies stands above the scripts', async () => {
  const x = stage(), row = (id, group) => ({ id, group, title: id }), scripts = { id: 'fs', entries: async () => [row('fs.a', 'FleetScript'), row('fs.b', 'Allies'), row('fs.c', 'FleetScript')] };
  assert.deepEqual((await gatherEntries([scripts, x.provider], x.ctx)).entries.map(e => e.id), ['fs.b', 'seat.take', 'fs.a', 'fs.c']);
});
test('one\'s own body: only in a safe room, not just hurt', async () => {
  for (const resource of [701, 702, 703, 999]) { const x = stage(); x.client.place.resource = resource; const r = await x.go(); assert.equal(r.ok, false); assert.match(r.message, /inn first/); assert.equal(x.s.windows.length, 0); }
  const x = stage(); await x.see(); x.client.vitals.health.value = 20; await x.see(); assert.match((await x.go()).message, /just hurt/); x.pass(11_000); assert.equal((await x.go()).ok, true); assert.ok(x.seat(), x.said());
});
test('hurt, moved, or the window closed: back at once', async () => {
  for (const [what, why] of [[x => { x.client.vitals.health.value = 3; }, /was hurt/], [x => { x.client.place = { ...x.client.place, col: 9 }; }, /you moved/], [x => { x.s.windows[0].over = true; }, /you gave them back/]]) { const x = stage(); await x.go(); what(x); await x.see(); await until(() => !x.seat()); assert.deepEqual(x.s.returned, ['s1']); assert.match(x.said(), why); }
});
test('refused by the harness: the window that was loading goes, and nothing was lent', async () => {
  let x = stage(); x.s.granted = false; await x.go(); assert.equal(x.seat(), null); assert.equal(x.s.windows[0].ended, true); assert.equal(x.s.lent.length, 0); assert.match(x.said(), /saving their life/);
  x = stage(); x.s.pilot = 5; await x.go(); assert.match(x.said(), /does not see you/); assert.equal(x.s.windows[0].ended, true);
});
test('time up or died: told, and five minutes before', async () => { const x = stage(); await x.go(); x.s.state = { state: 'in', warn: true }; await until(() => /five minutes/.test(x.said())); x.s.state = { state: 'ended', code: 'died', why: 'they died' }; await until(() => !x.seat()); assert.match(x.said(), /they died/); assert.equal(x.s.windows[0].ended, true); });
