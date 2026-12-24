#!/usr/bin/env node
// A RELEASE GOES IN BY A COLD START, AND COMES OUT THE SAME WAY. No switch file anywhere.
//
//   node tools/m59-release-coldstart-test.mjs            about two minutes; --keep leaves the folder
//
// The rehearsal (m59-possession-rehearsal-test.mjs) covers the live handover from the release before the
// possession work and back. This is the other road: the broker is down when the new version arrives. Real broker,
// keepers, plan desk and proxy from m59-possession-rig.mjs; pretend game server, invented names, 127.0.0.1.
//   old, stopped -> new; new, stopped -> old; old, killed with its keepers (a stale lock) -> new;
//   new, killed while its keepers play on -> old, which adopts them; and the call log over a live handover.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Rig, ROOT, sleep, until, alive } from './m59-possession-rig.mjs';

const OLD = 'f748f2f7', NEW = join(ROOT, 'tools');
const rig = new Rig({ keep: process.argv.includes('--keep'), log: m => console.log('       ' + m) }), SECRET = 'pw-fixture';
const count = (what, from) => rig.game.log.filter(e => e.what === what && e.at >= from).length;
const swap = tools => { rmSync(join(rig.tree, 'tools'), { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); rig.install(tools); };   // as a checkout: old files go
const keepers = async () => { const out = []; for (let i = 0; i < 30; i++) await fetch(`http://127.0.0.1:${rig.band + i}/live`, { signal: AbortSignal.timeout(400) }).then(r => r.json()).then(v => { if (rig.agents.includes(v.agent)) out.push(v.pid); }).catch(() => {}); return out; };
const allIn = () => until(async () => { const v = await rig.read(...rig.agents).catch(() => null); return v && rig.agents.every(a => v.looks[a]?.you && v.looks[a].objects?.length && rig.game.people[a].session) && v; }, 120_000, 'everybody in the game');
async function stop() { const pid = (await rig.health()).pid; await fetch(`http://127.0.0.1:${rig.dash}/control/quiesce`, { method: 'POST' }); await until(() => !alive(pid), 60_000, 'the broker stopped'); await until(async () => !(await keepers()).length, 20_000, 'its keepers stopped'); }
// Off means off: nothing a reader of the old release would not know, and no order book.
async function plain(isNew) {
  const v = await allIn(), h = await rig.health(); assert.ok(!existsSync(rig.flagsFile), 'no switch file');
  assert.ok(!h.person_orders, 'orders off'); assert.ok(!existsSync(rig.tokenFile), 'no order token');
  for (const a of rig.agents) assert.equal(v.looks[a].observation, undefined, 'no observation');
  assert.equal(existsSync(join(rig.tree, 'tools', 'm59-person-orders.mjs')), isNew, 'the version meant');
}
const call = async (name, args, tag) => (await fetch(`http://127.0.0.1:${rig.port}/`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close', 'x-m59-caller': tag }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json();
const callText = () => { const d = join(rig.tmp, 'ledger', 'calls'); return existsSync(d) ? readdirSync(d).map(f => readFileSync(join(d, f), 'utf8')).join('') : ''; };
const lines = tag => callText().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.caller?.tag === tag);

const steps = [
  ['the old release, cold; stopped; the new one, cold, on what the old one left', async () => {
    const old = rig.file('old'); mkdirSync(old);
    const tar = spawnSync('git', ['-c', 'safe.directory=*', '-C', ROOT, 'archive', '--format=tar', '-o', join(old, 'a.tar'), OLD, 'tools'], { windowsHide: true, encoding: 'utf8' }); assert.equal(tar.status, 0, tar.stderr);
    const un = spawnSync('tar', ['-xf', 'a.tar'], { cwd: old, windowsHide: true, encoding: 'utf8' }); assert.equal(un.status, 0, un.stderr); rig.old = join(old, 'tools');
    await rig.start({ tools: rig.old }); await plain(false); assert.equal(callText(), '', 'the old release keeps no call log');
    await stop(); swap(NEW); const from = Date.now(); await rig.startBroker(); await plain(true); await sleep(3000);
    assert.deepEqual([count('login', from), count('BUMP', from)], [rig.agents.length, 0], 'one login each');
  }],
  ['the call log: the caller, the place, no password; and no line lost over a live handover', async () => {
    await call('look', { agent: 't1' }, 'a>look'); await call('pilot', { action: 'status', password: SECRET, nested: { token: SECRET } }, 'a>pilot');
    const before = (await rig.health()).pid; let on = true, answered = 0;
    const loop = (async () => { while (on) { const r = await call('pilot', { action: 'status' }, 'a>through').catch(() => null); if (r?.result) answered++; await sleep(40); } })();
    const h = await rig.handover(); assert.equal(h.ok, true, JSON.stringify(h)); assert.notEqual(h.pid, before); await sleep(500); on = false; await loop;
    await until(() => !alive(before), 60_000, 'the first broker gone'); await until(() => lines('a>through').length >= answered, 5000, `${answered} lines`).catch(e => { throw Error(`${e.message}: have ${lines('a>through').length}`); });
    assert.equal(lines('a>look')[0].state_ref?.source, 'keeper'); assert.ok(lines('a>look')[0].state_ref.room > 0); assert.equal(lines('a>pilot').length, 1); assert.ok(!callText().includes(SECRET), 'no password in it');
    console.log(`       ${answered} calls answered, ${lines('a>through').length} lines`); await plain(true);
  }],
  ['back: the new release stopped; the old one, cold, on what the new one left', async () => {
    await stop(); swap(rig.old); const from = Date.now(); await rig.startBroker(); await plain(false); await sleep(3000);
    assert.deepEqual([count('login', from), count('BUMP', from)], [rig.agents.length, 0]);
  }],
  ['the old release killed with its keepers, its lock left behind; the new one, cold', async () => {
    const pid = (await rig.health()).pid, all = [...await keepers(), pid]; for (const p of all) process.kill(p, 'SIGKILL'); await until(() => !all.some(alive), 10_000, 'all dead');
    assert.ok(existsSync(rig.roster + '.lock'), 'the lock is still there'); await until(() => rig.agents.every(a => !rig.game.people[a].session), 40_000, 'nobody in the game');
    swap(NEW); const from = Date.now(); await rig.startBroker(); await plain(true); await sleep(3000); assert.deepEqual([count('login', from), count('BUMP', from)], [rig.agents.length, 0]);
  }],
  ['back after a crash: the new broker killed, its keepers play on, and the old release adopts them', async () => {
    const pid = (await rig.health()).pid, had = (await keepers()).sort(); process.kill(pid, 'SIGKILL'); await until(() => !alive(pid), 10_000, 'dead');
    swap(rig.old); const from = Date.now(); await rig.startBroker(); await plain(false); await sleep(5000);
    assert.deepEqual([count('login', from), count('BUMP', from)], [0, 0], 'nobody logged in again'); assert.deepEqual((await keepers()).sort(), had, 'the same keepers');
  }],
];
let failed = 0, ran = 0;
for (const [name, f] of steps) {
  ran++; const t = Date.now();
  try { await f(); console.log(`  ok   ${name}  (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) { failed++; rig.keep = true; console.log(`  FAIL ${name}\n       ${String(e.stack ?? e).split('\n').slice(0, 9).join('\n       ')}`); break; }
}
if (rig.game?.log.some(e => e.what === 'bad-security')) { failed++; console.log('  FAIL the server hung up on a bad security value'); }
const left = await rig.close(); if (left.length) { failed++; console.log('  FAIL left behind: ' + left.join(', ')); } if (rig.keep) console.log('left for reading: ' + rig.tmp);
console.log(`\n${ran - Math.min(failed, ran)} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
