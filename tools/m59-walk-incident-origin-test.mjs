#!/usr/bin/env node
// A FAILED FLEETSCRIPT WALK SAYS WHERE IT FAILED, AND A PLANNED SKIP IS NOT A FAILURE. Offline:
// every broker call is answered by a fake, the ledger is a scratch directory.
//
//   node tools/m59-walk-incident-origin-test.mjs
//
// What it pins (prod movement-incident ledger, 2026-12-01..10): 229 of 334
// `fleetscript_walk_failed` incidents carried `room: null`, because the three refusals that return
// before the attempt loop (confined keeper, a destination that is not a room, an unreadable body)
// never read where the character stood. 222 of them were confinement refusals, 154 of those in
// Castle Victoria — invisible to every table keyed on the room. And 48 more were not failures at
// all: an `optional` walk whose run-time destination resolved to null, which is the committed
// idiom for a conditional leg.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRATCH = mkdtempSync(join(tmpdir(), 'm59-walkorigin-'));
const LEDGER = join(SCRATCH, 'ledger');
process.env.M59_LEDGER_DIR = LEDGER;
process.env.M59_RUNLOCK_DIR = SCRATCH;
process.env.M59_CONTROL_URL = 'http://127.0.0.1:1/';      // never actually reached
// A keeper band nothing serves: this suite must never probe a live fleet's ports.
writeFileSync(join(SCRATCH, 'keeper-bands.json'), JSON.stringify({ testfleet: 19900 }));
process.env.M59_KEEPER_BAND_REGISTRY = join(SCRATCH, 'keeper-bands.json');
process.env.M59_KEEPER_BEAT_MS = '400';
process.env.M59_INCIDENT_DEDUPE_MS = '0';                 // every failure is its own row here

const { stateFileFor } = await import('./m59-fleetpath.mjs');
const { fleetScript, walk, verify, plannedSkip } = await import('./m59-fleetscript.mjs');

let pass = 0, fail = 0;
const ok = (what, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${what}`); }
  else { fail++; console.log(`  FAIL ${what}${extra ? ` — ${extra}` : ''}`); }
};
const quiet = () => {};

// The smallest broker that lets a run reach its walk step: who holds the roster, where the body
// is, what the keeper's posture says, and a travel that lands.
function fakeBroker({ room = 38, you = { row: 13, col: 9 }, confineRooms = null } = {}) {
  const sent = [];
  const at = { room };
  globalThis.fetch = async (_url, opts) => {
    if (!opts || opts.method !== 'POST')
      return { json: async () => ({ ok: true, fleet: 'testfleet', state: stateFileFor('testfleet') }) };
    const { name, arguments: a } = JSON.parse(opts.body).params;
    sent.push({ name, ...a });
    let payload = { ok: true };
    if (name === 'status')
      payload = { where: { num: at.room, name: 'room' }, hp: { value: 50, max: 50 }, gold: null, you };
    else if (name === 'autopilot' && a.action === 'status')
      payload = { policy: { confineRooms } };
    else if (name === 'look')
      payload = { room: { num: at.room, name: 'room' }, you: you ? { col: you.col, row: you.row } : null, objects: [] };
    else if (name === 'travel') { at.room = a.to; payload = { started: true }; }
    else if (name === 'travel_estimate') payload = { ms: 1000, hops: 2 };
    else if (name === 'pilot' && a.action === 'status') payload = { piloted: [] };
    else if (name === 'jobs') payload = { jobs: [] };
    else if (name === 'inventory') payload = { items: [] };
    else if (name === 'cancel_movement') payload = { cancelled: true };
    return { json: async () => ({ result: { content: [{ text: JSON.stringify(payload) }] } }) };
  };
  return sent;
}

const incidents = () => {
  let rows = [];
  try {
    for (const f of readdirSync(LEDGER).filter(f => /^movement-incidents-/.test(f)))
      rows = rows.concat(readFileSync(join(LEDGER, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
  } catch { /* nothing written yet */ }
  return rows.filter(r => r.type === 'incident' && r.kind === 'fleetscript_walk_failed');
};

console.log('a walk refused before the attempt loop still says where the body stood');
{
  const before = incidents().length;
  fakeBroker({ room: 38, you: { row: 13, col: 9 }, confineRooms: [38] });
  const run = await fleetScript({ name: 'confined-buy', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(104)], onLog: quiet });
  const rows = incidents().slice(before);
  ok('the run fails: a confined keeper refuses the journey', run.ok === false);
  ok('and leaves exactly one incident', rows.length === 1, `got ${rows.length}`);
  const r = rows[0] ?? {};
  ok('the refusal is the confinement one', /confined to 38/.test(r.reason ?? ''), r.reason);
  ok('the incident names the room it was refused in', r.room?.num === 38, JSON.stringify(r.room));
  ok('and the origin room', r.from?.room === 38 || r.from === 38, JSON.stringify(r.from));
  ok('and the square', r.start?.at === 'r13c9', JSON.stringify(r.start));
  ok('and where it was going', r.target?.room === 104, JSON.stringify(r.target));
}

console.log('an optional walk whose run-time destination is nothing is a skip, not an incident');
{
  const before = incidents().length;
  const sent = fakeBroker({ room: 38 });
  let after = false;
  const run = await fleetScript({ name: 'conditional-leg', fleet: 'testfleet', agents: ['a1'],
    steps: [
      { ...walk(() => null, { candidates: [104] }), optional: true },
      verify(async () => { after = true; return true; }),      // needed that room: skipped with it
      walk(39),
    ], onLog: quiet });
  const rows = incidents().slice(before);
  ok('the run carries on past the skipped leg', run.ok === true, JSON.stringify(run.failure ?? run.why ?? null));
  ok('the steps that needed that room are skipped with it', after === false);
  ok('the next walk still happens', sent.some(c => c.name === 'travel' && c.to === 39));
  ok('and no movement incident is filed for a walk nobody asked for', rows.length === 0,
     rows.map(r => r.reason).join(' | '));
}

console.log('a null in a walk that is NOT a planned skip is still a recorded plan defect');
{
  const before = incidents().length;
  fakeBroker({ room: 2135, you: { row: 37, col: 31 } });
  const run = await fleetScript({ name: 'broken-plan', fleet: 'testfleet', agents: ['a1'],
    steps: [walk(null)], onLog: quiet, unsafe: { reason: 'a null destination cannot be trap-checked', waives: ['*'] } });
  const rows = incidents().slice(before);
  ok('the run fails', run.ok === false);
  ok('one incident', rows.length === 1, `got ${rows.length}`);
  const r = rows[0] ?? {};
  ok('it says the plan asked for a walk to null', /walk to null/.test(r.reason ?? ''), r.reason);
  ok('it names the room the body was standing in', r.room?.num === 2135, JSON.stringify(r.room));
  ok('and does not invent room 0 as the destination', (r.target?.room ?? null) !== 0, JSON.stringify(r.target));
}

console.log('plannedSkip is narrow');
{
  const nothing = { ok: false, no_destination: true };
  ok('optional + chosen at run time + no destination', plannedSkip(nothing, { optional: true, dynamicTo: true }) === true);
  ok('a static null in an optional walk is a typo, not a plan', plannedSkip(nothing, { optional: true, dynamicTo: false }) === false);
  ok('a run-time null in a required walk is a failure', plannedSkip(nothing, { optional: false, dynamicTo: true }) === false);
  ok('any other failure of an optional dynamic walk is recorded',
     plannedSkip({ ok: false, why: 'did not reach 104 in three attempts' }, { optional: true, dynamicTo: true }) === false);
}

rmSync(SCRATCH, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
