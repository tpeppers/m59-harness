#!/usr/bin/env node
// FleetScripts on the bots somebody leads: what is listed, who may be used, how a run is recorded, stopped and read
// back. Offline: a pretend child process, a temp folder, and one real dry run that needs no broker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { KEPT_RUNS, ScriptRuns, readableLines } from './m59-script-runs.mjs';
import { onlyAgents } from './m59-fleetscript.mjs';

const HARNESS = fileURLToPath(new URL('..', import.meta.url));
const SCRIPTS = new Map(Object.entries({
  'walk-home': { describe: 'go home', params: { agents: { type: 'agents', required: true }, home: { type: 'number', required: true }, slow: { type: 'boolean' } } },
  'give-to': { describe: 'hand over', params: { agents: { type: 'agents', required: true }, other: { type: 'agents' } } },
  'whole-fleet': { describe: 'everybody', params: { room: { type: 'number' } } },
}).map(([name, s]) => [name, { name, source: 'public', file: name + '.mjs', steps: () => [], ...s }]));
const dirs = [];
function setup(more = {}) {
  const substrate = mkdtempSync(join(tmpdir(), 'm59-script-runs-')); dirs.push(substrate);
  const w = { substrate, t: 1_800_000_000_000, children: [], pids: new Set(), has: {}, back: [] };
  w.runs = new ScriptRuns({ fleet: 'lab', substrate, harness: HARNESS, controlUrl: 'http://127.0.0.1:9/', scripts: async () => SCRIPTS, now: () => w.t++, alive: pid => w.pids.has(pid),
    agents: () => [{ agent: 't1', character: 'Anna' }, { agent: 't2', character: 'Bert' }], state: async () => w.has, handBack: async a => { w.back.push(a); },
    spawner: (exe, args, options) => { const c = new EventEmitter(); Object.assign(c, { pid: 9000 + w.children.length, args, options, typed: '', unref() {}, kill() { this.killed = true; }, stdin: Object.assign(new EventEmitter(), { end: s => { c.typed = s; } }) });
      w.children.push(c); w.pids.add(c.pid); c.over = () => { w.pids.delete(c.pid); c.emit('exit', 0); }; return c; }, ...more });
  w.log = (c, text) => appendFileSync(c.options.env.M59_STOP_FILE.replace(/stop$/, 'log'), text);
  w.end = (c, v) => writeFileSync(c.options.env.M59_RESULT_FILE, JSON.stringify(v));
  return w;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });
const code = c => e => { assert.equal(e.code, c, e.message); return true; };

test('the list says what can be kept to your bots, and an item offers only them', async () => {
  const { runs } = setup(), { scripts } = await runs.list();
  assert.deepEqual(scripts.map(s => [s.id, s.runnable]), [['fs.give-to', true], ['fs.walk-home', true], ['fs.whole-fleet', false]]);
  assert.match(scripts[2].why, /no named bots/);
  const { script } = await runs.item('fs.walk-home');
  assert.deepEqual(script.args.map(a => [a.id, a.type, a.optional]), [['agents', 'agents', false], ['home', 'combo', false], ['slow', 'boolean', true]]);
  assert.deepEqual(script.args[0].options, [{ value: 't1', label: 'Anna (t1)' }, { value: 't2', label: 'Bert (t2)' }]);
  await assert.rejects(runs.item('fs.nothing'), code('unknown'));
});

test('refused, with nothing started: wrong values, other bots, people, other leaders, a busy bot', async () => {
  const w = setup(), go = (args, more = {}) => w.runs.run({ id: 'fs.walk-home', args, ...more });
  await assert.rejects(go({ agents: 't1' }), code('bad-args'));
  await assert.rejects(go({ agents: 't1', home: 'x' }), code('bad-args'));
  await assert.rejects(go({ agents: 't1', home: '5', nonsense: '1' }), code('bad-args'));
  await assert.rejects(go({ agents: 't1,t7', home: '5' }), code('not-yours'));
  await assert.rejects(w.runs.run({ id: 'fs.give-to', args: { agents: 't1', other: 't7' } }), code('not-yours'));
  await assert.rejects(w.runs.run({ id: 'fs.whole-fleet', args: {} }), code('bad-args'));
  await assert.rejects(go({ agents: 't1', home: 5 }), code('bad-request'));
  w.has = { t1: { person: true } }; await assert.rejects(go({ agents: 't1', home: '5' }), code('person'));
  w.has = { t1: { led: 'mb:Somebody' } }; await assert.rejects(go({ agents: 't1', home: '5' }), /led by mb:Somebody/);
  w.has = {}; writeFileSync(join(w.substrate, 'run-lab--t1.lock'), JSON.stringify({ pid: 777, label: 'farm-things (public)' })); w.pids.add(777);
  await assert.rejects(go({ agents: 't1', home: '5' }), /another run: farm-things/);
  assert.equal(w.children.length, 0); assert.equal(w.back.length, 0);
});

test('a run: the desk\'s own line, held to its bots, handed back first, read back by a later reader', async () => {
  const w = setup(), { run } = await w.runs.run({ id: 'fs.walk-home', args: { agents: 't1', home: '5' } }), c = w.children[0];
  assert.equal(run.state, 'running'); assert.deepEqual(w.back, [['t1']]);
  assert.match(c.typed, /^walk-home agents=t1 home=5\nquit\n$/); assert.equal(c.options.windowsHide, true);
  assert.equal(c.options.env.M59_ONLY_AGENTS, 't1,t2'); assert.equal(c.options.env.M59_CONTROL_URL, 'http://127.0.0.1:9/');
  await assert.rejects(w.runs.run({ id: 'fs.walk-home', args: { agents: 't1,t2', home: '5' } }), code('busy'));
  w.log(c, 'm59 fleet repl\ncommands: list\n> walking\n  [t1] step 2 of 3\n');
  assert.equal(w.runs.runs().runs[0].line, '  [t1] step 2 of 3'); assert.equal((await w.runs.list()).scripts[0].id, 'fs.walk-home');
  w.end(c, { ok: true, at: w.t }); c.over();
  const later = setup({ substrate: w.substrate }).runs; const r = later.runs().runs[0];
  assert.deepEqual([r.run, r.state, r.lines.length], [run.run, 'finished', 2]); assert.ok(r.ended_at);
  const other = setup({ substrate: w.substrate, agents: () => [{ agent: 't2' }] }).runs; assert.deepEqual(other.runs().runs, []); await assert.rejects(other.stop({ run: run.run }), code('unknown'));
});

test('stopped by its stop file; ended without a word is failed', async () => {
  const w = setup(); const { run } = await w.runs.run({ id: 'fs.walk-home', args: { agents: 't2', home: '5' } }), c = w.children[0];
  const watch = setInterval(() => { if (existsSync(c.options.env.M59_STOP_FILE)) { clearInterval(watch); c.over(); } }, 20);
  assert.equal((await w.runs.stop({ run: run.run })).run.state, 'stopped'); assert.equal(c.killed, undefined);
  await w.runs.run({ id: 'fs.walk-home', args: { agents: 't2', home: '5' } }); w.children[1].over(); assert.equal(w.runs.runs().runs[0].state, 'failed');
  await w.runs.run({ id: 'fs.walk-home', args: { agents: 't2', home: '5' } }); w.end(w.children[2], { ok: false, why: 'the road is\n  closed' }); w.children[2].over();
  assert.equal(w.runs.runs().runs[0].line, 'the road is closed');
});

test('old runs are thrown away', async () => {
  const w = setup(); for (let i = 0; i < KEPT_RUNS + 3; i++) { await w.runs.run({ id: 'fs.walk-home', args: { agents: 't1', home: '5' }, dry: true }); w.children.at(-1).over(); }
  assert.equal(w.runs.runs().runs.length, KEPT_RUNS); assert.equal(readdirSync(w.runs.dir).filter(f => f.endsWith('.json')).length, KEPT_RUNS); assert.equal(w.back.length, 0, 'a dry run takes nobody');
});

test('a real dry run, in the real prompt, sends nothing and says what it would do', async () => {
  const substrate = mkdtempSync(join(tmpdir(), 'm59-script-runs-')); dirs.push(substrate);
  const runs = new ScriptRuns({ fleet: 'lab', substrate, harness: HARNESS, controlUrl: 'http://127.0.0.1:9/', agents: () => [{ agent: 't1', character: 'Anna' }] });
  await runs.run({ id: 'fs.come-home', args: { agents: 't1', home: '101' }, dry: true });
  let r; for (let i = 0; i < 240; i++) { await new Promise(x => setTimeout(x, 250)); r = runs.runs().runs[0]; if (r.state !== 'running') break; }
  assert.equal(r.state, 'finished', JSON.stringify(r)); assert.ok(r.lines.some(l => /nothing was sent/.test(l)), JSON.stringify(r.lines)); assert.ok(!r.lines.some(l => /^commands:/.test(l)));
});

test('words and limits', () => {
  assert.deepEqual(readableLines('x\ncommands: list a\n> > one\n\nbye\n'), ['one']);
  assert.equal(onlyAgents({}), null); assert.deepEqual([...onlyAgents({ M59_ONLY_AGENTS: 't1,t2' })], ['t1', 't2']);
});
