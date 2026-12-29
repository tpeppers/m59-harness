#!/usr/bin/env node
// THE BROKER'S CLIENT WATCH AND THE SECOND WINDOW. A person who takes a bot's seat in the Meridian client has a second
// meridian.exe, started with /U:<bot> /H:127.0.0.1 /P:<seat door>. The broker reads such command lines to see who plays
// at home, and must not claim the bot for that window a second time: the gate holds the claim, and only the gate gives back.
//
//   node tools/m59-seat-watch-test.mjs               with the fix: nothing is claimed for the window
//   node tools/m59-seat-watch-test.mjs --without     the same broker without it: shows what happens then
//
// The list of clients is a file the broker is made to read in place of tasklist; no meridian.exe runs, so no other
// broker on this computer sees anything.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, Rig, freePort, sleep, until } from './m59-possession-rig.mjs';
import { seatFile } from './m59-seat-door.mjs';

const without = process.argv.includes('--without'), box = mkdtempSync(join(tmpdir(), 'm59-seat-watch-')), list = join(box, 'clients.json'), hook = join(box, 'hook.mjs');
writeFileSync(list, '[]');
writeFileSync(hook, `import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; import { readFileSync } from 'node:fs'; import { promisify } from 'node:util';
const real = cp.execFile, list = () => JSON.parse(readFileSync(${JSON.stringify(list)}, 'utf8'));
const answer = (cmd, args) => cmd === 'tasklist' ? list().map(c => '"meridian.exe","' + c.pid + '","Console","1","9 K"').join('\\r\\n') : cmd === 'powershell' && /ProcessId=(\\d+)/.test(args.join(' ')) ? list().find(c => c.pid === Number(/ProcessId=(\\d+)/.exec(args.join(' '))[1]))?.cmd ?? '' : null;
cp.execFile = function (cmd, args, ...rest) { const a = answer(cmd, args ?? []); if (a === null) return real(cmd, args, ...rest); rest.at(-1)(null, a, ''); };
cp.execFile[promisify.custom] = async (cmd, args, o) => { const a = answer(cmd, args ?? []); return a === null ? real[promisify.custom](cmd, args, o) : { stdout: a, stderr: '' }; };
syncBuiltinESMExports();`);
class Watched extends Rig { startBroker(extra = {}) { return super.startBroker({ M59_AUTOCLAIM: '1', NODE_OPTIONS: `--import=${pathToFileURL(hook).href}`, ...extra }); } }
let tools = join(ROOT, 'tools');
if (without) {
  cpSync(tools, tools = join(box, 'tools'), { recursive: true, filter: f => !/node_modules/.test(f) });
  const f = join(tools, 'm59-localclient.mjs'), was = readFileSync(f, 'utf8'), now = was.replace(/(export function withoutSeatWindows\([^)]*\) \{)/, '$1 return clients;'); assert.notEqual(now, was); writeFileSync(f, now);
}
const rig = new Watched({ agents: ['t1', 't2'] }); let failed = false;
try {
  await rig.start({ tools, desk: false });
  await until(() => rig.agents.every(a => rig.game.people[a].session), 60_000, 'the bots');
  // A claim on a bot whose keeper does not run yet leaves it stopped afterwards, and nothing would bring it back.
  await until(async () => { for (let i = 0; i < 8; i++) { const k = await fetch(`http://127.0.0.1:${rig.band + i}/state`, { signal: AbortSignal.timeout(500) }).then(r => r.json(), () => null); if (k?.agent === 't1') return k.goap?.running; } }, 60_000, 't1 with a running keeper'); await rig.mcp('autopilot', { action: 'status', agent: 't1' }); await sleep(2500); await rig.mcp('autopilot', { action: 'status', agent: 't1' });
  // The window, still open on its last picture after the door ended the seat; the door's file names its port.
  const door = await freePort(), window = rig.run(['-e', 'setInterval(()=>{},1000)'], { name: 'window' });
  mkdirSync(dirname(seatFile(rig.fleet, rig.tree)), { recursive: true });
  writeFileSync(seatFile(rig.fleet, rig.tree), JSON.stringify({ pid: process.pid, port: door, control: 1, token: 'x' }));
  writeFileSync(list, JSON.stringify([{ pid: window.pid, cmd: `meridian.exe /U:t1 /H:127.0.0.1 /P:${door}` }]));
  const claim = async () => (await rig.mcp('pilot', { action: 'status' })).piloted.find(p => p.agent === 't1') ?? null, seen = {};
  // The gate's own claim ends, which makes the broker look for a client.
  const gate = rig.run(['-e', 'setInterval(()=>{},1000)'], { name: 'gate' });
  assert.equal((await rig.mcp('pilot', { action: 'claim', agent: 't1', pid: gate.pid, operator_speech: false })).keeper_was_running, true, 'the broker knows its keeper runs'); await sleep(1500); await rig.mcp('pilot', { action: 'release', agent: 't1' });
  // Only a bot whose keeper has it back can be claimed for a client; the sweep that brings it back runs every 45 s. Then any client that comes or goes makes the broker look.
  await until(() => /\[rejoin\] t1 .*is back/.test(readFileSync(rig.file('broker.log'), 'utf8')), 100_000, 't1 with its keeper again'); await rig.mcp('pilot', { action: 'rearm' }); await sleep(14_000); seen.afterSeat = (await claim())?.pid === window.pid;
  if (seen.afterSeat) await rig.mcp('pilot', { action: 'release', agent: 't1' });
  // A broker that starts while the window is open.
  const old = (await rig.health()).pid; process.kill(old); await until(() => rig.health().then(() => false, () => true), 10_000, 'the old broker to go'); await rig.startBroker(); await sleep(14_000); seen.atStart = (await claim())?.pid === window.pid;
  // The player's own window is still seen as before: the same broker, a client straight at the game server.
  writeFileSync(list, JSON.stringify([{ pid: window.pid, cmd: `meridian.exe /U:t1 /H:127.0.0.1 /P:${rig.game.port}` }])); if (await claim()) await rig.mcp('pilot', { action: 'release', agent: 't1' }); await rig.mcp('pilot', { action: 'rearm' });
  await sleep(14_000); seen.ownWindow = (await claim())?.pid === window.pid;
  console.log(without ? 'without the fix:' : 'with the fix:', JSON.stringify(seen));
  assert.deepEqual(seen, without ? { afterSeat: true, atStart: true, ownWindow: true } : { afterSeat: false, atStart: false, ownWindow: true }); console.log('ok');
} catch (e) { failed = true; console.log('FAILED:', e.message, '\n', (rig.brokers.size ? readFileSync(rig.file('broker.log'), 'utf8') : '').slice(-1500)); }
const left = await rig.close(); if (left?.length) console.log('left behind:', left); rmSync(box, { recursive: true, force: true }); process.exit(failed ? 1 : 0);
