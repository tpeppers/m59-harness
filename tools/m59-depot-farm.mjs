#!/usr/bin/env node
// THE DEPOT FARM'S TRIGGER: when an assigned farmer's pack is full of depot reagents, run its bank trip.
//
//   node tools/m59-depot-farm.mjs --fleet prod --agents t6,t8 --once --dry   who would haul now, and why not the rest
//   node tools/m59-depot-farm.mjs --fleet prod --agents t6,t8 --once         one pass: haul whoever is due, one at a time
//   node tools/m59-depot-farm.mjs --fleet prod --agents t6,t8 --watch        every --every seconds (120) until the stop file
//        [--at 80] [--min-units 50] [--cooldown 20] [--keep "kriipa claw:20"] [--hall 704] [--fallback 713|-1]
//   touch substrate/depot-farm.stop                                         ends a --watch at the next pass
//   node tools/m59-depot-farm-test.mjs                                      the decision table (offline)
//
// A depot farmer is a farm strategy (substrate/farm-strategies/island-depot-*.mjs) on a character whose packs fill with
// substrate/never-sell.json reagents. The keeper will not sell them and will not drop them (m59-never-sell.mjs), so its
// own sell trip is held as "full of kept stock" and it farms on with a full pack, looting nothing. Something has to walk
// the load to the depot: that is tools/fleetscripts/depot-haul.mjs, and this decides WHEN, from the fleet rows alone:
//
//   * the pack is at least --at percent of its ceiling (the fuller of weight and bulk; default 80, under the keeper's own
//     90% sell trigger, so the haul goes before the keeper walks to Ko'catan to sell what little else there is), and
//   * it holds at least --min-units of the hauled reagents (default 50 -- a full pack of other loot is the keeper's
//     sale, not a depot trip), and
//   * nobody is piloting the body, it is alive and in the world, and its last haul is --cooldown minutes old (default
//     20; a haul that moved NOTHING waits an hour, because a trip that cannot fix what opened it must not open again).
//
// ONE HAUL AT A TIME, through the fleet REPL (the same path an operator types), so every FleetScript guarantee applies:
// the run lock, the lease, the health floor, liveStart, confineLift and its restore. This file never moves a body itself.
// Launch a --watch detached (CLAUDE.md "Background / detached processes": ~/m59-supervisors launchDetached).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { haulPuts, readDepotLedger } from './m59-depot.mjs';
import { neverSoldNames } from './m59-never-sell.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const STOP_FILE = () => process.env.M59_DEPOT_FARM_STOP || join(ROOT, 'substrate', 'depot-farm.stop');
const COOL_FILE = () => process.env.M59_DEPOT_FARM_COOL || join(ROOT, 'substrate', 'depot-farm.cooldown.json');
export const DEFAULTS = Object.freeze({ at: 80, minUnits: 50, cooldownMin: 20, emptyCooldownMin: 60, everyS: 120 });

/**
 * Who is due a haul. Pure.
 * @param rows   fleet rows ({agent, character, pack: {percent}, pack_items: [{name, amount}], piloted, human_held, health, room_num})
 * @param opts   { agents: string[], names: string[], at, minUnits, cooldownUntil: {agent: ms}, now, keep }
 * @returns {{ due: {agent, character, percent, units, why}[], skip: {agent, why}[] }}
 */
export function decideHauls(rows, { agents = [], names = [], at = DEFAULTS.at, minUnits = DEFAULTS.minUnits,
                                    cooldownUntil = {}, now = Date.now(), keep = {} } = {}) {
  const due = [], skip = [];
  const byAgent = new Map((rows ?? []).map(r => [r.agent, r]));
  for (const agent of agents) {
    const r = byAgent.get(agent);
    if (!r) { skip.push({ agent, why: 'not on the fleet board' }); continue; }
    if (r.stalled || r.in_game === false) { skip.push({ agent, why: `not in the world (${r.stalled ?? 'out'})` }); continue; }
    if (r.piloted || r.human_held) { skip.push({ agent, why: 'a person is piloting it' }); continue; }
    const hp = /^(\d+)\/(\d+)$/.exec(String(r.health ?? ''));
    if (hp && Number(hp[1]) <= 0) { skip.push({ agent, why: 'dead' }); continue; }
    if ((cooldownUntil[agent] ?? 0) > now) {
      skip.push({ agent, why: `cooling down for ${Math.ceil((cooldownUntil[agent] - now) / 60_000)} more min` }); continue;
    }
    const percent = Number(r.pack?.percent);
    if (!Number.isFinite(percent)) { skip.push({ agent, why: 'pack load unknown' }); continue; }
    const units = haulPuts(r.pack_items ?? [], names, keep).reduce((n, p) => n + p.amount, 0);
    if (percent < at) { skip.push({ agent, why: `pack ${percent}% < ${at}% (${units} hauled units aboard)` }); continue; }
    if (units < minUnits) { skip.push({ agent, why: `pack ${percent}% but only ${units} hauled units (< ${minUnits}): the keeper's own sale` }); continue; }
    due.push({ agent, character: r.character ?? null, percent, units,
      why: `pack ${percent}% (>= ${at}%) holding ${units} depot reagent unit(s)` });
  }
  // The fullest first: it is the one losing loot.
  due.sort((a, b) => b.percent - a.percent || b.units - a.units);
  return { due, skip };
}

/** The REPL line for one haul. Pure. The REPL splits a line on whitespace and knows no quotes, so a space is typed %20
 *  (`m59-fleet-repl.mjs` unescape). Quoted, every haul with a keep list stopped at `""kriipa" is not item:keep` and moved
 *  nothing: six in a row on 2026-12-29, both island farmers standing at 96% packs. */
export function haulLine(agent, { keep = '', hall = 0, fallback = 0 } = {}) {
  return ['depot-haul', `agents=${agent}`, ...(keep ? [`keep=${String(keep).replace(/%/g, '%25').replace(/\s/g, '%20')}`] : []),
    ...(Number(hall) ? [`hall=${Number(hall)}`] : []), ...(Number(fallback) ? [`fallback=${Number(fallback)}`] : [])].join(' ');
}

/** After a haul: how long to wait before this agent may haul again. A run that moved nothing waits longer. */
export function cooldownAfter({ moved, now = Date.now(), cooldownMin = DEFAULTS.cooldownMin, emptyCooldownMin = DEFAULTS.emptyCooldownMin }) {
  return now + (moved ? cooldownMin : emptyCooldownMin) * 60_000;
}

// --------------------------------------------------------------------------------------------- the live half

function brokerCall(url = process.env.M59_CONTROL_URL || 'http://127.0.0.1:8901') {
  return async (name, args, ms = 120_000) => {
    const r = await fetch(url.replace(/\/?$/, '/'), { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-m59-caller': 'm59-depot-farm' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout(ms) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message ?? JSON.stringify(j.error));
    const t = j.result?.content?.[0]?.text ?? '';
    try { return JSON.parse(t); } catch { return t; }
  };
}

function runRepl(line, fleet) {
  return new Promise(res => {
    const p = spawn(process.execPath, [join(ROOT, 'tools', 'm59-fleet-repl.mjs'), '--fleet', fleet], {
      cwd: ROOT, env: { ...process.env, M59_FLEET: fleet }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', code => res({ code, out }));
    p.stdin.end(line + '\n');
  });
}

const readCool = () => { try { return JSON.parse(readFileSync(COOL_FILE(), 'utf8')); } catch { return {}; } };
const saveCool = c => { try { mkdirSync(dirname(COOL_FILE()), { recursive: true }); writeFileSync(COOL_FILE(), JSON.stringify(c, null, 1)); } catch {} };
const log = (what, data = {}) => console.log(`${new Date().toISOString().slice(0, 19)}Z ${what}${Object.keys(data).length ? ' ' + JSON.stringify(data) : ''}`);

async function pass(o, call) {
  const names = o.items.length ? o.items : neverSoldNames();
  if (!names.length) { log('nothing to haul: substrate/never-sell.json is absent or empty and no --items given'); return; }
  const keep = Object.fromEntries(String(o.keep || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { const i = s.lastIndexOf(':'); return [s.slice(0, i).trim(), Number(s.slice(i + 1)) || 0]; }));
  const fleet = await call('fleet', {}, 90_000).catch(e => ({ error: e.message }));
  if (!Array.isArray(fleet?.fleet)) { log('the fleet board could not be read', { why: fleet?.error ?? 'no rows' }); return; }
  const cool = readCool();
  const { due, skip } = decideHauls(fleet.fleet, { agents: o.agents, names, at: o.at, minUnits: o.minUnits, cooldownUntil: cool, keep });
  for (const s of skip) log(`  ${s.agent}: ${s.why}`);
  for (const d of due) log(`  ${d.agent}${d.character ? ` (${d.character})` : ''}: DUE -- ${d.why}`);
  if (o.dry) return;
  for (const d of due) {
    if (existsSync(STOP_FILE())) { log('stop file present: no more hauls this pass'); return; }
    const before = readDepotLedger().rows.length;
    const line = haulLine(d.agent, { keep: o.keep, hall: o.hall, fallback: o.fallback });
    log(`haul ${d.agent}: ${line}`);
    const r = await runRepl(line, o.fleet);
    const fresh = readDepotLedger().rows.slice(before).filter(x => x.agent === d.agent);
    const moved = fresh.some(x => x.kind === 'deposit');
    cool[d.agent] = cooldownAfter({ moved, cooldownMin: o.cooldown });
    saveCool(cool);
    const tail = r.out.trim().split(/\r?\n/).slice(-6).join(' | ');
    log(`haul ${d.agent} ${moved ? 'deposited' : 'MOVED NOTHING'}`, { exit: r.code,
      receipts: fresh.map(x => `${x.kind}@${x.hall}${x.fallback === true ? '(fallback)' : ''}`), tail: tail.slice(0, 400) });
    try { appendFileSync(join(ROOT, 'substrate', 'depot-farm.events.log'), JSON.stringify({ at: new Date().toISOString(), agent: d.agent, moved, exit: r.code, receipts: fresh.length }) + '\n'); } catch {}
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const arg = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] != null ? argv[i + 1] : d; };
  const o = {
    fleet: arg('--fleet', process.env.M59_FLEET || 'prod'),
    agents: String(arg('--agents', '')).split(',').map(s => s.trim()).filter(Boolean),
    items: String(arg('--items', '')).split(',').map(s => s.trim()).filter(Boolean),
    at: Number(arg('--at', DEFAULTS.at)), minUnits: Number(arg('--min-units', DEFAULTS.minUnits)),
    cooldown: Number(arg('--cooldown', DEFAULTS.cooldownMin)), keep: arg('--keep', ''),
    hall: Number(arg('--hall', 0)), fallback: Number(arg('--fallback', 0)),
    every: Math.max(30, Number(arg('--every', DEFAULTS.everyS))), dry: argv.includes('--dry'),
  };
  if (!o.agents.length) { console.error('--agents t6,t8 is required: which characters are depot farmers'); process.exit(2); }
  const call = brokerCall();
  if (!argv.includes('--watch')) { await pass(o, call); process.exit(0); }
  log('depot farm watch', { fleet: o.fleet, agents: o.agents, at: o.at, every_s: o.every, stop: STOP_FILE() });
  for (;;) {
    if (existsSync(STOP_FILE())) { log('stop file present: exiting'); process.exit(0); }
    await pass(o, call).catch(e => log('pass failed', { why: e.message }));
    await new Promise(r => setTimeout(r, o.every * 1000));
  }
}
