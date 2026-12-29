// THE SECOND WINDOW FOR REAL: the Meridian client on a desktop nobody can see, a throwaway server, and the harness's own
// broker, keepers, plan desk, proxy and seat door. A person plays, picks "Be one of my bots" in MANAGE, plays the bot in
// the second window, and comes back. Run through the client's own test, with a client that can wait (clientd3d/standby.c):
//   node <client>/module/merintr/tabs-test.mjs --client <throwaway client folder> --exe <meridian.exe> --dll <merintr.dll>
//        --probe <tabs-probe.exe> --shots <folder> --with <this file> --mcs <mcs folder> --harness <m59-harness checkout>
// The broker is started from the hidden desktop, so all it starts is there too, the second window included. That is checked first.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = n => { const i = process.argv.indexOf('--' + n); return i < 0 ? null : process.argv[i + 1]; };
const mcs = resolve(arg('mcs')), harness = resolve(arg('harness')), shots = resolve(arg('shots')), stand = resolve(arg('client')), INN = 52, NODE = process.execPath;
const freePort = () => new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const ps = script => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim();

export default t => {
  const { sleep, until, ask, windows, shot, manage, openRow } = t, note = (...a) => console.log('    ', ...a);
  // As the test's own row(), but the live desk has more rows than the pretend one, and fills them in as it goes; ours come last.
  const row = (m, text) => until(async () => { const n = (await ask(`send ${m.list.hwnd} 395 0 0`)).result; for (let i = n - 1; i >= 0; i--) { await ask(`send ${m.list.hwnd} 390 ${i} 0`); await ask(`send ${m.panel.hwnd} 273 ${(1 << 16) | m.list.id} ${m.list.hwnd}`); const d = (await windows()).find(w => w.hwnd === m.detail.hwnd); if (d?.text.includes(text)) { note(`row ${i + 1} of ${n}`); return d.text; } } }, 40_000, `a row that says "${text}"`);
  let lab, proxy, me, one, context, root, m, log = '';
  const post = async (path, body) => { const { labJson } = await import(pathToFileURL(join(mcs, 'protocol', 'lab-broker.mjs')).href); return (await labJson(lab.allies.port, path, body && { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${lab.allies.token}` }, body: JSON.stringify(body) })).data; };
  const tool = async (name, args) => { const { labJson } = await import(pathToFileURL(join(mcs, 'protocol', 'lab-broker.mjs')).href); const { data } = await labJson(lab.allies.broker.port, '/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); return JSON.parse(data.result.content[0].text); };
  const plan = () => { try { return decodeURIComponent(readFileSync(join(context, 'plan', 'out', t.pid() + '.tsv'), 'utf8').replace(/%(?![0-9A-F]{2})/g, '%25')); } catch { return ''; } };
  const clients = () => { const s = ps(`@(Get-CimInstance Win32_Process -Filter "Name='m59stand.exe'" | ? { $_.ExecutablePath -like '${stand.replaceAll('/', '\\')}*' } | Select ProcessId,ParentProcessId,CommandLine) | ConvertTo-Json -Compress`); return s ? [JSON.parse(s)].flat() : []; };
  const second = () => clients().find(p => p.ProcessId !== t.pid()) ?? null, shotOf = (pid, name) => ask(`shot ${pid} ${join(shots, name + '.bmp')}`), playing = async pid => (await ask('windows ' + pid)).some?.(w => w.id === 1029);
  const piloted = async () => (await tool('pilot', { action: 'status' })).piloted ?? [];
  const say = async () => note('desk:', plan().split('\n').filter(l => /^(M|S)\t/.test(l)).slice(-4).join(' | '));
  const pick = async () => {
    m = await manage(); await row(m, 'second window in that bot'); await shot('row'); await openRow(m); await sleep(700); await shot('form');
    const all = await windows(), box = all.find(w => /combobox/i.test(w.cls) && w.y > 0); note('form:', JSON.stringify(all.filter(w => /combo|button/i.test(w.cls) && w.text).map(w => [w.cls, w.id, w.text]).slice(-12)));
    if (box) { await ask(`send ${box.hwnd} 334 0 0`); const parent = box.parent ?? (await ask('ui ' + t.pid())).dialog; await ask(`send ${parent} 273 ${(1 << 16) | box.id} ${box.hwnd}`); }
    const go = all.filter(w => /button/i.test(w.cls) && /^&?(run|ok|start|do it|go)$/i.test(w.text)).at(-1); assert(go, 'a button that runs it'); await ask(`post ${go.hwnd} 245 0 0`); return performance.now();
  };
  const inBody = async () => { const at = await pick(); let w = null; await until(async () => { w ??= second(); return w && await playing(w.ProcessId); }, 60_000, 'the second window in the game').catch(async e => { if (w) await shotOf(w.ProcessId, 'second-stuck'); await shot('first-stuck'); await say(); throw e; }); return { w, ms: performance.now() - at }; };
  const free = async w => { await until(() => !second(), 20_000, 'the second window to close'); await until(async () => !(await piloted()).some(p => p.agent === one.agent), 20_000, 'the bot to be free'); await until(async () => (await post('/v1/allies')).allies.find(a => a.agent === one.agent)?.driver === 'bot', 60_000, 'its keeper'); void w; };

  // Its keeper needs up to ten seconds after a seat before it can be led again.
  const settled = async () => { const row = async () => (await post('/v1/allies')).allies.find(a => a.agent === one.agent); let since = null; await until(async () => { const a = await row(); if (a?.driver !== 'bot' || !a.health) since = null; else since ??= performance.now(); await sleep(400); return since && performance.now() - since > 12_000; }, 60_000, 'the bot to settle'); const a = await row(); note('it does:', a.room?.name, a.activity, a.cannot_command ?? 'free'); };
  const steps = {
    async lab_begins() {
      // Where does a process land that a hidden one starts, twice removed, as the service starts the broker and the broker its desk?
      const desk = "Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class D{[DllImport(\"user32.dll\")]static extern IntPtr GetThreadDesktop(uint t);[DllImport(\"kernel32.dll\")]static extern uint GetCurrentThreadId();[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]static extern bool GetUserObjectInformationW(IntPtr h,int i,StringBuilder s,int n,out int r);public static string N(){var s=new StringBuilder(200);int r;GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),2,s,400,out r);return s.ToString();}}';[IO.File]::WriteAllText($env:SEAT_OUT,[D]::N())";
      const out = join(stand, 'desktop.txt'), hop = join(stand, 'hop.cjs');
      writeFileSync(hop, `const { spawn } = require('node:child_process'), o = { windowsHide: true, stdio: 'ignore' };
if (process.argv[2]) spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', '${Buffer.from(desk, 'utf16le').toString('base64')}'], o);
else spawn(process.execPath, [__filename, 'on'], { ...o, detached: true }).unref();\n`);
      await ask('env SEAT_OUT ' + out); const r = await ask(`run 1 ${stand}\t"${NODE}" ${hop}`); assert(r.ok);
      const name = await until(() => existsSync(out) && readFileSync(out, 'utf8'), 30_000, 'the name of the desktop'); note('a grandchild lands on the desktop', name); assert.match(name, /^m59tabs/, 'a second window would be seen: stop here');

      Object.assign(process.env, { MCS_M59_LAB_ORCS: 'none', MCS_M59_LAB_ROOM: `${INN}@6,6`, MCS_M59_LAB_ALLIES: harness, MCS_M59_LAB_ALLY_COUNT: '2' });
      const { startLab } = await import(pathToFileURL(join(mcs, 'mordhau', 'm59live', 'lab.mjs')).href);
      lab = await startLab({ harnessRoot: harness, character: 'Lab Commander', log: l => /failed|allies/.test(l) && note(l) }); [me, one] = lab.allies.bots; root = lab.allies.root;
      const state = join(root, 'substrate', 'fleets', `${lab.allies.fleet}.json`), mine = JSON.parse(readFileSync(state, 'utf8'))[me.agent].credentials, runtime = join(lab.stage, 'run', 'server'); context = join(root, 'substrate', 'client-context');
      for (const d of ['guide/in', 'guide/out', 'native', 'plan/in', 'plan/out']) mkdirSync(join(context, d), { recursive: true });
      const { dashboard } = JSON.parse(readFileSync(join(root, 'substrate', `broker-${lab.allies.fleet}.pid`), 'utf8')); await lab.allies.service('stop');
      const env = { M59_KEEPER_PORT_BASE: lab.allies.keeperBase, M59_BIND: '127.0.0.1', M59_DASHBOARD_BIND: '127.0.0.1', M59_HOST: '127.0.0.1', M59_PORT: mine.port, M59_RSC_DIR: join(runtime, 'rsc'), M59_ROO_DIR: join(runtime, 'rooms'), M59_MAP: join(root, 'substrate', 'm59-map.json'), M59_RTS_READ_TOKEN: lab.allies.broker.readToken, M59_CLIENT: join(stand, 'm59stand.exe') };
      for (const [k, v] of Object.entries(env)) await ask(`env ${k} ${v}`);
      assert((await ask(`run 1 ${root}\t"${NODE}" tools/m59-service.mjs start --seats --fleet ${lab.allies.fleet} --http ${lab.allies.broker.port} --dashboard ${dashboard} --no-ui`)).ok);
      await until(async () => (await post('/v1/link').catch(() => null))?.seats === true, 120_000, 'the broker and the door'); for (const k of Object.keys(env)) await ask(`env ${k} `);
      const ports = [await freePort(), await freePort(), await freePort()], clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(M59_|MCS_)/i.test(k)));
      proxy = spawn(NODE, [join(root, 'tools', 'm59-proxy.mjs'), '--listen', ports[0], '--bind', '127.0.0.1', '--server', `127.0.0.1:${mine.port}`, '--observe', '--gate-control', ports[1], '--attach', ports[2], '--fleet-state', state].map(String), { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, M59_STATE_FILE: state } });
      for (const s of [proxy.stdout, proxy.stderr]) s.on('data', d => { log = (log + d).slice(-2000); }); await until(() => fetch(`http://127.0.0.1:${ports[1]}/status`).then(r => r.ok, () => false), 20_000, 'the proxy');
      await until(async () => (await post('/v1/allies')).allies?.length >= 2, 90_000, 'the bots');
      await t.start({ user: mine.account, password: mine.password, port: ports[0], server: `127.0.0.1:${mine.port}`, context, started: async pid => { await tool('pilot', { action: 'claim', agent: me.agent, pid }); } });
      await until(async () => playing(t.pid()), 40_000, 'the game').catch(async e => { await shot('no-login'); throw Error(e.message + log.slice(-500)); });
      // Its keeper may have walked it out before this window took it.
      await lab.sendTo(0, 'UtilGoNearSquare', ` what OBJECT ${me.id} where OBJECT ${lab.roomId} new_row INT 6 new_col INT 6 fine_row INT 32 fine_col INT 32 max_distance INT 0`);
      await until(() => /seat\.take/.test(plan()), 60_000, 'the row').catch(e => { throw Error(`${e.message}: ${plan().slice(0, 900)}`); }); note(plan().split('\n').filter(l => /seat\./.test(l)).join(' | '));
    },
    async in_and_back() {
      const { w, ms } = await inBody(); await sleep(1500); await shotOf(w.ProcessId, 'second'); await shot('first-meanwhile'); note(`from the button to the bot's body on screen: ${(ms / 1000).toFixed(1)} s`);
      const line = second().CommandLine; note('its command line:', line.replace(stand.replaceAll('/', '\\'), '...')); assert.match(line, new RegExp(`/U:${one.agent}\\b`)); assert.ok(!/\/W:|[0-9a-f]{32}/i.test(line), 'no ticket on the command line');
      const p = await piloted(); assert.ok(p.some(x => x.agent === one.agent && x.pid !== w.ProcessId), 'the door holds the claim, not the window'); assert.ok(p.some(x => x.agent === me.agent && x.pid === t.pid()), 'my own character is still mine');
      m = await manage(); await row(m, 'its window closes'); await openRow(m); const at = performance.now(); await free(w); note(`by the row: window closed and bot at work after ${((performance.now() - at) / 1000).toFixed(1)} s`); await say(); await shot('back');
    },
    async a_bot_led_already() {
      await settled();
      await t.say('order fleet follow'); const mine = async () => (await post('/v1/allies')).allies.find(a => a.agent === one.agent); await until(async () => (await mine())?.led_by, 30_000, 'it to be led').catch(async e => { throw Error(`${e.message}: ${JSON.stringify(await mine()).slice(0, 900)}`); }); const { w, ms } = await inBody(); note(`led already: in after ${(ms / 1000).toFixed(1)} s`); await shot('led-meanwhile');
      m = await manage(); await row(m, 'its window closes'); await openRow(m); await free(w); await say();
    },
    async closing_the_window() { await settled(); const { w } = await inBody(), top = (await ask('windows ' + w.ProcessId)).find(x => x.hwnd === x.top && /meridian/i.test(x.cls)); await ask(`post ${top.hwnd} 16 0 0`); await free(w); await say(); },
    async own_body_hurt() { await settled(); const { w } = await inBody(); await lab.sendTo(me.id, 'LoseHealth', ' amount INT 5'); const at = performance.now(); await free(w); note(`hurt: back after ${((performance.now() - at) / 1000).toFixed(1)} s`); await until(() => /was hurt/.test(plan()), 5000, 'the reason').catch(e => { throw Error(e.message + ': ' + plan().split('\n').filter(l => /^S\t/.test(l)).slice(-2).join(' | ')); }); },
    async lab_ends() { await t.stop().catch(e => note(e.message)); proxy?.kill(); if (root) for (const f of readdirSync(join(root, 'substrate')).filter(f => /^seat-door.*log$/.test(f))) note(readFileSync(join(root, 'substrate', f), 'utf8').slice(-1500)); await lab?.stop(); },
  };
  for (const [name, fn] of Object.entries(steps)) if (name !== 'lab_ends') steps[name] = () => fn().catch(async e => { await shot('no-' + name).catch(() => {}); await say().catch(() => {}); throw e; });
  return steps;
};
