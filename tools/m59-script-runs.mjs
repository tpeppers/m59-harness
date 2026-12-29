// FLEETSCRIPTS FOR SOMEBODY WHO LEADS A FEW BOTS: the plan desk's own list and rules (tools/plans/fleetscripts.mjs),
// held to the bots he was given, with a record of each run that can be read and stopped.
//
// The RTS gateway and the plan desk both use it. A run is one m59-fleet-repl.mjs process with one line, as the
// MANAGE tab has always started them. What is new is the record beside its log, so that a list of runs survives
// the one who started them, and the stop file, because a detached Windows process cannot be interrupted.
//
//   <substrate>/history/<fleet>/plan-desk/runs/<run>.json   who, what, when, pid
//                                              <run>.log    what it printed
//                                              <run>.end    { ok, why } written by the run itself
//                                              <run>.stop   its presence asks the run to stop
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { applyDefaults, asAgents, checkParams } from './m59-fleetlib.mjs';
import { argId } from './m59-plan-kinds.mjs';
import { argsFor, fsId, replLine, runningScripts, scriptsOf, valuesFor } from './plans/fleetscripts.mjs';

export const SCRIPTS_SCHEMA = 'm59-scripts/1';
export const MAX_RUNNING = 8, KEPT_RUNS = 30, MAX_LINES = 40;
const STOP_KILL_MS = 45_000, LIST_MS = 30_000;

export class RunRefused extends Error { constructor(code, message, status = 409) { super(message); this.code = code; this.status = status; } }
const refuse = (code, message, status) => { throw new RunRefused(code, message, status); };
const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** The run's own words: not the prompt's greeting, its menu or its goodbye. */
export function readableLines(text) {
  const all = String(text ?? '').split(/\r?\n/), from = all.findIndex(l => l.startsWith('commands: list'));
  return all.slice(from + 1).map(l => l.replace(/^(?:> )+/, '').replace(/[\x00-\x1f\x7f]/g, ' ').trimEnd()).filter(l => l.trim() && l !== 'bye' && l !== '>').map(l => l.slice(0, 300));
}

/** Why a script cannot be kept to some bots, or null. */
export function cannotBeKept(script) {
  const named = Object.entries(script.params ?? {}).filter(([, s]) => s?.type === 'agents');
  if (!named.length) return 'it takes no named bots, so it cannot be kept to yours';
  if (!named.some(([k]) => k === 'agents')) return 'it does not take the bots to run on';
  return null;
}

export class ScriptRuns {
  #children = new Map(); #list = null; #serial = 0;
  /**
   * agents()        -> [{ agent, character }] this caller may use
   * state(agents)   -> { [agent]: { person, led } } who has each one now: led is somebody ELSE's name, or null
   * handBack(agents)   gives the caller's own bots back to their keepers before a real run
   * controlUrl         the broker the run speaks to
   */
  constructor({ fleet, substrate, harness, agents, state = async () => ({}), handBack = async () => {}, controlUrl = null, now = Date.now, alive = pidAlive, spawner = spawn, scripts = null, log = () => {} }) {
    Object.assign(this, { fleet, substrate, harness, agents, state, handBack, controlUrl, now, alive, spawner, log });
    this.load = scripts ?? (() => scriptsOf(substrate, harness));
    this.dir = join(substrate, 'history', fleet || 'default', 'plan-desk', 'runs');
  }

  async #scripts() {
    if (!this.#list || this.now() - this.#list.at > LIST_MS) this.#list = { at: this.now(), scripts: await this.load() };
    return this.#list.scripts;
  }
  #mine() { return new Map((this.agents() ?? []).map(a => [a.agent, a])); }
  #args(script, scripts) {
    const mine = [...this.#mine().values()];
    return argsFor(script, { substrate: this.substrate, agents: mine }, scripts).map(a => ({
      id: a.id, title: a.key ?? a.title, type: a.type, optional: !!a.optional, default: a.type === 'agents' ? '' : a.default ?? '', help: a.help ?? '',
      ...(a.type === 'agents' ? { options: mine.map(b => ({ value: b.agent, label: b.character ? `${b.character} (${b.agent})` : b.agent })) }
        : a.options ? { options: a.options } : {}),
      ...(a.bounds ? { bounds: a.bounds.map(({ min, max, when }) => ({ min, max, ...(when ? { when } : {}) })) } : {}) }));
  }
  #about(name, script, running) {
    const why = cannotBeKept(script);
    return { id: fsId(name), title: name, describe: script.describe ?? '', running, runnable: !why, why };
  }

  async list() {
    const scripts = await this.#scripts(), running = runningScripts(this.substrate, this.fleet);
    for (const r of this.runs().runs) if (r.state === 'running' && !r.dry) running.set(r.title, ['running']);
    const rows = [...scripts].map(([name, s]) => this.#about(name, s, running.has(name)));
    return { schema: SCRIPTS_SCHEMA, scripts: rows.sort((a, b) => b.running - a.running || b.runnable - a.runnable || a.title.localeCompare(b.title)) };
  }
  async item(id) {
    const scripts = await this.#scripts(), name = [...scripts.keys()].find(n => fsId(n) === id);
    if (!name) refuse('unknown', 'there is no such script', 404);
    return { schema: SCRIPTS_SCHEMA, script: { ...this.#about(name, scripts.get(name), runningScripts(this.substrate, this.fleet).has(name)), args: this.#args(scripts.get(name), scripts) } };
  }

  #view(rec) {
    const file = join(this.dir, rec.run), end = readJson(file + '.end'), alive = this.#children.has(rec.run) || (!rec.ended_at && this.alive(rec.pid));
    let text = ''; try { text = readFileSync(file + '.log', 'utf8').slice(-65_536); } catch { /* nothing yet */ }
    const lines = readableLines(text).slice(-MAX_LINES);
    let state = 'running';
    if (!alive) {
      state = rec.stopped ? 'stopped' : end ? end.ok ? 'finished' : 'failed' : 'failed';
      if (!rec.ended_at) { rec.ended_at = end?.at ?? this.now(); this.#save(rec); }
    }
    const last = !alive && end?.why && state === 'failed' ? String(end.why).split('\n').map(x => x.trim()).filter(Boolean).join(' ').slice(0, 300) : lines.at(-1) ?? (alive ? 'starting' : state);
    return { run: rec.run, id: rec.id, title: rec.title, dry: rec.dry, agents: rec.agents, state, started_at: rec.started_at, ended_at: alive ? null : rec.ended_at, line: last, lines: lines.length ? lines : [last] };
  }
  #save(rec) { mkdirSync(this.dir, { recursive: true }); writeFileSync(join(this.dir, rec.run + '.json'), JSON.stringify(rec)); }
  #records() {
    let names = []; try { names = readdirSync(this.dir).filter(f => /^r-\d+-\d+\.json$/.test(f)); } catch { /* none yet */ }
    return names.map(f => readJson(join(this.dir, f))).filter(r => r?.run && Array.isArray(r.agents)).sort((a, b) => b.started_at - a.started_at || (a.run < b.run ? 1 : -1));
  }
  /** Runs on this caller's bots only: another one's run is none of his business. */
  runs() {
    const mine = this.#mine(), all = this.#records();
    for (const old of all.filter(r => r.ended_at).slice(KEPT_RUNS)) for (const e of ['.json', '.log', '.end', '.stop']) rmSync(join(this.dir, old.run + e), { force: true });
    return { runs: all.filter(r => r.agents.every(a => mine.has(a))).slice(0, KEPT_RUNS).map(r => this.#view(r)) };
  }

  async run({ id, args = {}, dry = false }) {
    if (typeof id !== 'string' || !args || typeof args !== 'object' || Array.isArray(args) || Object.values(args).some(v => typeof v !== 'string') || typeof dry !== 'boolean')
      refuse('bad-request', 'a run is {id, args, dry}, and every argument is a string', 400);
    const scripts = await this.#scripts(), name = [...scripts.keys()].find(n => fsId(n) === id), script = scripts.get(name);
    if (!script) refuse('unknown', 'there is no such script', 404);
    const cannot = cannotBeKept(script);
    if (cannot) refuse('bad-args', cannot, 400);
    const known = new Set(this.#args(script, scripts).map(a => a.id)), odd = Object.keys(args).find(k => !known.has(k));
    if (odd) refuse('bad-args', `${name} has no argument "${odd}"`, 400);
    let values; try { values = valuesFor(script, args, scripts); } catch (e) { refuse('bad-args', e.message, 400); }
    const full = applyDefaults(script, values), bad = checkParams(script, full);
    if (bad.length) refuse('bad-args', bad.join('; '), 400);
    const mine = this.#mine(), names = Object.entries(script.params).filter(([, s]) => s?.type === 'agents').map(([k]) => k);
    const agents = [...new Set(names.flatMap(k => asAgents(full[k])))];
    if (!asAgents(full.agents).length) refuse('bad-args', 'agents: choose who does it', 400);
    const stray = agents.find(a => !mine.has(a));
    if (stray) refuse('not-yours', `${stray} is not one of your bots`, 403);
    if (!dry) {
      const going = this.runs().runs.filter(r => r.state === 'running' && !r.dry), taken = going.find(r => r.agents.some(a => agents.includes(a)));
      if (taken) refuse('busy', `${taken.agents.find(a => agents.includes(a))} is on another run: ${taken.title}`);
      const has = await this.state(agents);
      for (const a of agents) {
        const who = mine.get(a).character ?? a;
        if (has[a]?.person) refuse('person', `${who} is being played by a person`);
        if (has[a]?.led) refuse('led', `${who} is led by ${has[a].led}`);
        const lock = readJson(join(this.substrate, `run-${this.fleet || 'default'}--${a}.lock`));
        if (lock?.pid && this.alive(lock.pid)) refuse('busy', `${who} is on another run: ${String(lock.label ?? 'a script').split(' ')[0]}`);
      }
    }
    if (this.#children.size >= MAX_RUNNING) refuse('busy', `${MAX_RUNNING} scripts are running already`);
    if (!dry) await this.handBack(agents);
    const line = (dry ? 'dry ' : '') + replLine(name, values), at = this.now();
    const rec = { run: `r-${at}-${++this.#serial}`, id, title: name, dry, agents, args: Object.fromEntries(Object.entries(args).filter(([k]) => known.has(argId(k)))), started_at: at, ended_at: null, pid: null };
    const file = join(this.dir, rec.run);
    mkdirSync(this.dir, { recursive: true });
    const out = openSync(file + '.log', 'a');
    let child;
    try {
      child = this.spawner(process.execPath, [join(this.harness, 'tools', 'm59-fleet-repl.mjs'), '--fleet', this.fleet || '-'], { cwd: this.harness, detached: true, windowsHide: true, stdio: ['pipe', out, out],
        env: { ...process.env, M59_STOP_FILE: file + '.stop', M59_RESULT_FILE: file + '.end', M59_ONLY_AGENTS: [...mine.keys()].join(','), ...(this.controlUrl ? { M59_CONTROL_URL: this.controlUrl } : {}) } });
    } finally { closeSync(out); }
    rec.pid = child.pid; this.#children.set(rec.run, child); this.#save(rec);
    const gone = () => { if (this.#children.delete(rec.run)) this.#view(readJson(file + '.json') ?? rec); };
    child.once('exit', gone); child.once('error', gone);
    child.stdin?.on('error', () => {}); child.stdin?.end(`${line}\nquit\n`); child.unref?.();
    this.log(`[scripts] ${rec.run}: ${line}`);
    return { run: this.#view(rec) };
  }

  async stop({ run }) {
    const rec = typeof run === 'string' ? this.#records().find(r => r.run === run) : null, mine = this.#mine();
    if (!rec || rec.agents.some(a => !mine.has(a))) refuse('unknown', 'there is no such run', 404);
    if (this.#view(rec).state !== 'running') return { run: this.#view(rec) };
    rec.stopped = true; this.#save(rec);
    writeFileSync(join(this.dir, rec.run + '.stop'), String(this.now()));
    // It frees its bots and leaves by itself; in a trade that takes a moment. One that does not is ended, if it is ours
    // to end, and each bot's keeper then frees the bot (m59-errand-end.mjs).
    const child = this.#children.get(rec.run);
    if (child) { const t = setTimeout(() => { if (this.#children.has(rec.run)) child.kill(); }, STOP_KILL_MS); t.unref?.(); }
    for (let i = 0; i < 12 && this.#view(rec).state === 'running'; i++) await new Promise(r => setTimeout(r, 250));
    return { run: this.#view(rec) };
  }
  get running() { return this.#children.size; }
  exists() { return existsSync(this.dir); }
}
