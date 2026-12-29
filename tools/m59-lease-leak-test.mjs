#!/usr/bin/env node
// A LEAD THAT FAILED HALFWAY LEAVES NOTHING BEHIND (commander_lease acquire, m59-broker.mjs).
//   node tools/m59-lease-leak-test.mjs
// A real broker and a real keeper over a pretend game server. The broker's own calls to the keeper are made to fail once:
// as a keeper that is just coming up fails them, and as a line fails that drops after the keeper has done the work.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Rig, sleep, until } from './m59-possession-rig.mjs';

const box = mkdtempSync(join(tmpdir(), 'm59-lease-leak-')), fault = join(box, 'fault'), hook = join(box, 'hook.mjs'); let rig = null;
after(async () => { await rig?.close(); rmSync(box, { recursive: true, force: true }); });
// `identity`: the keeper cannot be asked who it is, from the moment a claim is on its way. `lost`: the claim arrives, its answer
// does not; nor does the first call to take it back. The fault file is used up by the first claim.
writeFileSync(hook, `import { readFileSync, rmSync } from 'node:fs'; const real = globalThis.fetch, file = ${JSON.stringify(fault)}; let lose = 0;
const mode = () => { try { return readFileSync(file, 'utf8'); } catch { return ''; } }, done = () => rmSync(file, { force: true });
globalThis.fetch = async (url, init) => {
  const u = String(url), body = typeof init?.body === 'string' ? init.body : '';
  // A proof of who the keeper is counts for 250 ms; the claim has to need a new one.
  if (mode() === 'identity' && /\\/state(\\?|$)/.test(u)) { const r = await real(url, init); await new Promise(ok => setTimeout(ok, 400)); return r; }
  if (mode() === 'identity' && /\\/live(\\?|$)/.test(u) && /claimFaculties/.test(trace())) { done(); throw new TypeError('fetch failed'); }
  if (mode() === 'lost' && body.includes('"commander_claim"')) { await (await real(url, init)).text(); done(); lose = 1; throw new TypeError('fetch failed'); }
  if (lose && body.includes('"commander_release"')) { lose--; throw new TypeError('fetch failed'); }
  return real(url, init);
};
function trace() { const n = Error.stackTraceLimit; Error.stackTraceLimit = 40; const s = new Error().stack; Error.stackTraceLimit = n; return s; }`);

const lease = async more => { const { pid } = await rig.health(); return rig.mcp('commander_lease', { fleet: rig.fleet, broker_pid: pid, server_host: '127.0.0.1', server_port: rig.game.port, agents: [{ agent: 't1', character: rig.who.t1.character }], ...more }); };
const acquire = owner => lease({ action: 'acquire', owner, lease_ms: 30_000, interrupt_own_trip: true, pause_scripts: true }), why = r => r.agents?.[0]?.blocked_reason ?? r.error ?? '';
const holds = async () => { for (let i = 0; i < 8; i++) { const k = await fetch(`http://127.0.0.1:${rig.band + i}/state`, { signal: AbortSignal.timeout(800) }).then(r => r.json(), () => null); if (k?.agent === 't1') return k.autopilot_status?.faculties?.work?.owner ?? null; } throw Error('no keeper'); };

test('a broker and a bot that can be led', async () => {
  rig = await new Rig({ agents: ['t1'], autopilot: { mode: 'farm', policy: {} } }).start({ desk: false, brokerEnv: { NODE_OPTIONS: `--import=${pathToFileURL(hook).href}` } });
  const l = await until(async () => { const r = await acquire('Lease Tester'); return r.lease_token && r; }, 90_000, 'the lead'); await lease({ action: 'release', lease_token: l.lease_token });
});
test('the keeper cannot be verified when the claim goes out: the very next try gets the lead', async () => {
  writeFileSync(fault, 'identity'); const first = await acquire('Lease Tester'); assert.match(why(first), /identity could not be verified/); assert.equal(first.lease_token, undefined);
  assert.deepEqual((await lease({ action: 'status' })).leases, [], 'no lease is left');
  const second = await acquire('Lease Tester'); assert.ok(second.lease_token, why(second)); await lease({ action: 'release', lease_token: second.lease_token });
});
test('the answer to the claim is lost: the keeper is freed too, though it could not be reached at first', async () => {
  writeFileSync(fault, 'lost'); const first = await acquire('Lease Tester'); assert.match(why(first), /fetch failed/); assert.match(await holds() ?? '', /^commander:/, 'the claim did reach the keeper');
  assert.deepEqual((await lease({ action: 'status' })).leases, []); await until(async () => !await holds(), 5000, 'the keeper to be free'); await sleep(50);
  const second = await acquire('Somebody Else'); assert.ok(second.lease_token, why(second)); await lease({ action: 'release', lease_token: second.lease_token });
});
