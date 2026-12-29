#!/usr/bin/env node
// A SCRIPT'S RUN ENDS: stopped, failed, killed. The bot stands, it is free for new orders, and the keeper's own work
// goes on. Offline: the real prompt and runner in a process of their own, against the keeper's real claims, busy mark,
// journey rules and errand watch behind a pretend socket. No game, no window.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Autopilot } from './m59-autopilot.mjs';
import { ErrandWatch } from './m59-errand-end.mjs';
import { recordMovementCancel, moveOrigin } from './m59-move-origin.mjs';
import { cancelSurvivalDecision, chooseSurvivalDecision, currentSurvivalDecision, finishSurvivalDecision } from './m59-survival-decision.mjs';
import { stateFileFor } from './m59-fleetpath.mjs';
import { runLockFile } from './m59-runlock.mjs';

const TOOLS = fileURLToPath(new URL('.', import.meta.url)), FLEET = 'stoptest', A = 'a1', GOAL = 700, box = mkdtempSync(join(tmpdir(), 'm59-errand-end-')), kids = [];
after(() => { for (const k of kids) k.kill(); rmSync(box, { recursive: true, force: true, maxRetries: 5 }); rmSync(runLockFile(FLEET, A), { force: true }); });
const until = async (what, f, ms = 15_000) => { for (const t = Date.now() + ms; Date.now() < t;) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw Error('waited too long: ' + what); };

/** One keeper: the body walks until something cancels its movement. */
function keeperOf() {
  const s = { name: A, job: null, moveOrder: null, movementGeneration: 1, cancelledMovementTokens: new Set(), world: { room: { num: 101 } }, client: { trade: null, offers: 0, cancelOffer() { this.offers++; } },
    pacer: { submit: async (kind, f) => f() }, cancels: [],
    cancelMovement(token, why, more = {}) { const job = s.job && !s.job.done ? s.job : null, rec = recordMovementCancel(s, { why, origin: more.origin, job }); s.cancels.push(rec); s.movementGeneration++; cancelSurvivalDecision(s, why, more);
      if (job) { job.cancelled = job.done = true; if (ap.inert?.travelling) ap.inert = null; } if (s.moveOrder) s.moveOrder.ended_at = Date.now(); return { cancelled: true }; } };
  const ap = Object.assign(Object.create(Autopilot.prototype), { running: true, claims: new Map(), policy: {}, inert: null, suspendedJourney: null, s, note() {}, progress() {}, clearSurvivalJam() {} });
  const watch = new ErrandWatch({ session: () => s, keeper: () => ap });
  const walk = (to, origin) => { origin = moveOrigin(origin); s.job = { kind: 'travel', to, origin, done: false, label: `walk to room ${to}` }; s.moveOrder = { kind: 'travel', to, origin, at: Date.now(), generation: s.movementGeneration }; ap.inert = { travelling: true, to, origin, why: `travelling to ${to}` }; };
  return { s, ap, watch, walk, walking: () => !!s.job && !s.job.done };
}
/** The broker and the keeper as one small server; `sale` keeps a sale going until it is let go. */
async function world(more = {}) {
  const k = keeperOf(), w = { ...k, sent: [], sale: null, pack: [{ name: 'shilling', amount: 340 }, { name: 'herb', amount: 12 }], ...more };
  const broker = async (name, a) => { w.sent.push([name, a.action ?? a.to ?? null, Date.now()]);
    if (w.onTool) { const r = await w.onTool(name, a, w); if (r !== undefined) return r; }
    switch (name) {
      case 'status': return { where: { num: 101, name: 'room' }, hp: { value: 50, max: 50 }, you: { row: 5, col: 5 }, movement: {} };
      case 'look': return { room: { num: 101, name: 'room' }, you: { row: 5, col: 5 }, objects: [] };
      case 'inventory': return { items: w.pack };
      case 'travel_estimate': return { ms: 60_000, hops: 9 };
      case 'pilot': return { piloted: [] }; case 'jobs': return { jobs: [] };
      case 'travel': k.walk(a.to, a.origin); return { started: true };
      case 'cancel_movement': k.s.cancelMovement(null, a.why, { origin: a.origin }); return { cancelled: true };
      case 'autopilot': return a.action === 'busy' ? k.ap.declareBusy({ by: a.by, kind: a.kind, label: a.label, cargo: a.cargo, leaseMs: a.lease_ms }) : a.action === 'free' ? k.ap.freeBusy({ by: a.by }) : { ok: true };
      default: return { ok: true };
    } };
  const keeper = async (name, a) => {
    if (name === 'commander_claim') { const r = k.ap.claimFaculties({ faculties: a.faculties, by: a.by, leaseMs: a.lease_ms, why: a.why }); if (r.granted.length) k.watch.note(a); return r; }
    if (name === 'commander_heartbeat') { const r = k.ap.heartbeatFaculties({ by: a.by, leaseMs: a.lease_ms }); if (r.renewed.length) k.watch.note(a); return r; }
    if (name === 'commander_release') { k.watch.released(a.by); return k.ap.releaseFaculties({ faculties: a.faculties, by: a.by }); }
    if (name === 'autopilot_busy') return k.ap.declareBusy({ by: a.by, kind: a.kind, label: a.label, leaseMs: a.lease_ms });
    if (name === 'end_errand') return k.watch.end(a);
    return { released: false }; };
  const server = createServer(async (req, res) => { let text = ''; for await (const c of req) text += c; const body = text ? JSON.parse(text) : {}, json = v => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); };
    if (req.url === '/keeper/live') return json({ agent: A, character: 'Tester', pid: process.pid });
    if (req.url === '/keeper/action') return json(await keeper(body.name, body.args));
    if (req.url === '/keeper/cancel') return json(k.s.cancelMovement(null, body.why, { origin: body.origin }));
    if (req.method !== 'POST') return json({ ok: true, fleet: FLEET, state: stateFileFor(FLEET) });
    json({ result: { content: [{ text: JSON.stringify(await broker(body.params.name, body.params.arguments)) }] } }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); after(() => { server.closeAllConnections(); server.close(); });
  w.base = `http://127.0.0.1:${server.address().port}`; const beat = setInterval(() => k.watch.tick(), 100); beat.unref();
  w.orderable = () => { const r = k.ap.claimFaculties({ faculties: ['work', 'movement'], by: 'commander:test', leaseMs: 1000, why: 'Anna', pauseOthers: true }); return r.refused[0]?.why ?? 'yes'; };
  return w;
}
const PORT = 19950, bands = join(box, 'bands.json'); writeFileSync(bands, JSON.stringify({ [FLEET]: PORT }));
const patch = join(box, 'patch.mjs'); writeFileSync(patch, `const real = globalThis.fetch, base = process.env.STOP_TEST_BASE;
globalThis.fetch = (u, o) => { u = new URL(String(u)); if (Number(u.port) === ${PORT}) return real(base + '/keeper' + u.pathname, o); if (/^199\\d\\d$/.test(u.port)) return Promise.reject(Error('nobody here')); return real(u, o); };`);
let runs = 0;
/** The real prompt with one line, as m59-script-runs.mjs starts it; or a small program of its own. */
function start(w, { line = `ask-the-rent agents=${A}`, program = null } = {}) {
  const file = join(box, `run-${++runs}`), out = [];
  let entry = join(TOOLS, 'm59-fleet-repl.mjs'); if (program) writeFileSync(entry = file + '.mjs', program);
  const c = spawn(process.execPath, ['--import', pathToFileURL(patch).href, entry, '--fleet', FLEET], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, STOP_TEST_BASE: w.base, M59_CONTROL_URL: w.base + '/', M59_KEEPER_BAND_REGISTRY: bands, M59_KEEPER_BEAT_MS: '300', M59_STOP_FILE: file + '.stop', M59_RESULT_FILE: file + '.end', M59_CONFINE_LIFT_DIR: box, M59_POSTURE_SAVES: box } });
  kids.push(c); c.stdout.on('data', d => out.push(d)); c.stderr.on('data', d => out.push(d)); c.stdin.end(program ? '' : `${line}\nquit\n`);
  return { c, file, text: () => out.join(''), stop: () => writeFileSync(file + '.stop', 'now'), gone: once(c, 'exit') };
}
const walking = (w, r) => until('the walk; it said: ' + r.text().slice(-600), () => w.walking() && w.ap.busyStatus()?.cargo === true, 40_000).catch(e => { throw Error(e.message + r.text().slice(-1500)); });

test('STOP: the walk, the claims and the mark end within seconds, an order is taken, and it says what is carried', async () => {
  const w = await world(), r = start(w); await walking(w, r); assert.match(w.orderable(), /money or goods: ask-the-rent/, 'as it was seen');
  const t = Date.now(); r.stop(); await until('the bot to stand: ' + r.text().slice(-500), () => !w.walking(), 5000); await r.gone; assert.ok(Date.now() - t < 8000, `${Date.now() - t} ms`);
  assert.equal(w.ap.busyStatus(), null); assert.equal(w.ap.heldStatus(), null); assert.equal(w.orderable(), 'yes'); assert.equal(w.watch.owner, null);
  const cancel = w.s.cancels.at(-1); assert.equal(cancel.by_label.replace(/#.*/, ''), 'fleetscript:ask-the-rent (public)', 'its own walk, ended by itself'); assert.equal(cancel.self_cancel, true);
  assert.match(r.text(), /\[a1\] stopped; still carries 340 shillings, 12 herb/); assert.ok(!existsSync(runLockFile(FLEET, A)), 'the lock is gone');
});

test('killed: the keeper sees that the process is gone and does the same', async () => {
  const w = await world(), r = start(w); await walking(w, r); r.c.kill('SIGKILL'); await r.gone;
  await until('the bot to stand', () => !w.walking(), 5000); await until('to be free', () => !w.ap.busyStatus() && !w.ap.heldStatus(), 5000); assert.equal(w.orderable(), 'yes');
});

const program = steps => `import { fleetScript, walk, act, verify } from ${JSON.stringify(pathToFileURL(join(TOOLS, 'm59-fleetscript.mjs')).href)}; import { existsSync } from 'node:fs';
let seen = false; setInterval(() => { if (!seen && existsSync(process.env.M59_STOP_FILE)) { seen = true; process.emit('SIGINT'); } }, 50).unref();
const r = await fleetScript({ name: 'trader', fleet: '${FLEET}', agents: ['${A}'], onLog: (...a) => console.log(...a), steps: [${steps}] }); console.log('RESULT ' + r.ok);`;

test('failed with its walk still going: the walk ends too', async () => {
  const w = await world({ onTool: async (name, a, w) => { if (name === 'chat') { w.walk(GOAL, a.origin ?? { source: 'fleetscript', name: 'trader' }); return { ok: true }; } } });
  const r = start(w, { program: program(`verify(async () => { const { call } = await import(${JSON.stringify(pathToFileURL(join(TOOLS, 'm59-fleetscript.mjs')).href)}); await call('chat', { agent: '${A}' }); return false; }, 'fails')`) });
  await r.gone; assert.match(r.text(), /RESULT false/); assert.equal(w.s.job?.to, GOAL, 'it did walk'); assert.equal(w.walking(), false); assert.equal(w.ap.busyStatus(), null); assert.equal(w.orderable(), 'yes');
});

test('in a sale: the sale is let finish, nothing new is sent, and the money it brought is told', async () => {
  let done; const w = await world({ onTool: (name, a, w) => name === 'sell_all' ? new Promise(r => { w.sale = true; w.s.client.trade = { id: 1 }; done = () => { w.s.client.trade = null; w.pack = [{ name: 'shilling', amount: 900 }]; r({ sold: ['herb'] }); }; }) : undefined });
  const r = start(w, { program: program(`act('sell_all', { merchant: 'x' }), act('vault', { action: 'deposit' })`) }); await until('the sale' + r.text(), () => w.sale, 40_000);
  r.stop(); await new Promise(x => setTimeout(x, 1500)); assert.equal(r.c.exitCode, null, 'it waits'); assert.equal(w.s.client.offers, 0, 'the sale is not broken off'); assert.match(w.orderable(), /trade|money or goods/);
  done(); await r.gone; assert.ok(!w.sent.some(([n]) => n === 'vault'), 'no further step'); assert.match(r.text(), /stopped; still carries 900 shillings/); assert.equal(w.orderable(), 'yes');
});

test('a trade nobody finishes is called off, by the keeper also when the script is dead', async () => {
  const by = 'fleetscript:trader', k = keeperOf(); k.ap.claimFaculties({ faculties: ['work', 'economy'], by, leaseMs: 30_000 }); k.ap.declareBusy({ by, label: 'trader' }); k.s.client.trade = { withId: 5 };
  assert.equal((await k.watch.end({ by, run_id: 'r1' })).trade, 'called-off'); assert.equal(k.s.client.offers, 1); assert.equal(k.s.client.trade, null, 'the server does not tell the side that cancels');
  let t = Date.now(); const d = keeperOf(); d.watch.now = () => t; d.watch.alive = () => false; d.ap.claimFaculties({ faculties: ['work'], by, leaseMs: 30_000 }); d.watch.note({ by, pid: 4242, run_id: 'r1' }); d.s.client.trade = { withId: 5 };
  await d.watch.tick(); assert.equal(d.s.client.offers, 0, 'the broker may still be finishing it'); assert.equal(d.ap.heldStatus(), null); d.s.client.trade = { withId: 5, mayAccept: true }; await d.watch.tick(); assert.equal(d.s.client.offers, 0); t += 11_000; await d.watch.tick(); assert.equal(d.s.client.offers, 1);
});

test('what the keeper does to stay alive goes on; the script\'s journey does not come back after it', async () => {
  const by = 'fleetscript:ask-the-rent', origin = { source: 'fleetscript', name: 'ask-the-rent', run_id: 'r1' }, args = { by, run_id: 'r1', why: 'stopped' };
  const lead = k => { k.ap.claimFaculties({ faculties: ['work', 'movement', 'economy'], by, leaseMs: 30_000 }); k.ap.declareBusy({ by, label: 'ask-the-rent', cargo: true }); k.s.cancels.length = 0; return k; };
  // Resting at a wall in the middle of the journey.
  const rest = lead(keeperOf()); rest.walk(GOAL, origin); chooseSurvivalDecision(rest.s, { strategy: 'rest_safe', status: 'recovering', reason: 'hurt' }); const id = currentSurvivalDecision(rest.s).id;
  assert.equal((await rest.watch.end(args)).walk, 'waits'); assert.equal(rest.s.cancels.length, 0); assert.equal(currentSurvivalDecision(rest.s).id, id); assert.equal(rest.ap.busyStatus(), null); assert.equal(rest.ap.suspendJourney('x'), false, 'not put off for later');
  await rest.watch.tick(); assert.equal(rest.s.cancels.length, 0, 'still resting'); finishSurvivalDecision(rest.s, id, 'recovered', 'well again'); await rest.watch.tick(); assert.equal(rest.s.cancels.length, 1, 'well again: now it ends'); assert.equal(rest.walking(), false);
  // On its way to a wall, with the journey put off until later.
  const run = lead(keeperOf()); run.walk('r3c4', { source: 'keeper', name: 'shelter' }); run.ap.suspendedJourney = { to: GOAL, origin: moveOrigin(origin) };
  await run.watch.end(args); await run.watch.tick(); assert.equal(run.s.cancels.length, 0); assert.equal(run.walking(), true); assert.equal(run.ap.suspendedJourney, null);
  // A walk that a tool of the script ordered carries no name of the script's; under its claim it is the script's, also after the claim is gone.
  const plain = lead(keeperOf()); plain.walk(GOAL, { source: 'mcp', name: 'unattributed' }); assert.equal((await plain.watch.end({ ...args, walk_only: true })).walk, 'ended'); assert.equal(plain.walking(), false);
  const hurt = lead(keeperOf()); hurt.walk(GOAL, { source: 'mcp', name: 'unattributed' }); chooseSurvivalDecision(hurt.s, { strategy: 'rest_safe', status: 'recovering', reason: 'hurt' });
  await hurt.watch.end({ ...args, walk_only: true }); await hurt.watch.end(args); assert.equal(hurt.walking(), true); finishSurvivalDecision(hurt.s, currentSurvivalDecision(hurt.s).id, 'recovered', 'well again'); await hurt.watch.tick(); assert.equal(hurt.walking(), false, 'its claim is gone, its walk ends all the same');
  // Somebody else's walk, claim and mark are not its business.
  const other = keeperOf(); other.walk(5, { source: 'fleetscript', name: 'come-home', run_id: 'r2' }); other.ap.claimFaculties({ faculties: ['movement'], by: 'fleetscript:come-home', leaseMs: 30_000 }); other.s.cancels.length = 0;
  assert.equal((await other.watch.end(args)).walk, 'none'); assert.equal(other.walking(), true); assert.equal(other.ap.heldStatus().by, 'fleetscript:come-home');
  // A later run of the same script keeps its walk; an order of the ended run that comes late does not.
  const next = lead(keeperOf()); await next.watch.end(args); next.walk(GOAL, { ...origin, run_id: 'r2' }); await next.watch.tick(); assert.equal(next.walking(), true); next.walk(GOAL, origin); await next.watch.tick(); assert.equal(next.walking(), false);
});

test('a script that let go by itself may end; one that lives keeps its bot', async () => {
  const by = 'fleetscript:x', k = keeperOf(); k.ap.claimFaculties({ faculties: ['movement'], by, leaseMs: 30_000 }); k.watch.note({ by, pid: process.pid, run_id: 'r1' }); k.walk(5, { source: 'fleetscript', name: 'x', run_id: 'r1' });
  await k.watch.tick(); assert.equal(k.walking(), true); k.watch.released(by); k.watch.alive = () => false; await k.watch.tick(); assert.equal(k.walking(), true, 'sent off on purpose');
  assert.match((await k.watch.end({ by: 'commander:7' })).error, /FleetScript/);
});

test('the keeper process is wired to it', () => {
  const src = readFileSync(join(TOOLS, 'm59-keeper-process.mjs'), 'utf8'); assert.match(src, /case 'end_errand'/); assert.match(src, /errands\.tick\(\)/); assert.equal(src.match(/errands\.note\(args\)/g).length, 2); assert.match(src, /errands\.released\(/);
});
