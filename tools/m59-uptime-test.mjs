// Offline. A death asks the uptime ledger one question; the answer must match the whole-file
// reader's and must not cost memory in proportion to the file (m59-uptime.mjs readLedgerAround).
//   node tools/m59-uptime-test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'm59-uptime-'));
const file = join(dir, 'ledger.jsonl');
process.env.M59_UPTIME_FILE = file;
const { outageAround, readLedger, readLedgerAround, GRACE_MS } = await import('./m59-uptime.mjs');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } };
const put = (rows, tail = '\n') => writeFileSync(file, rows.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n') + tail);
const T = 1_790_000_000_000;   // in the past: an open outage ends "now"

try {
  t('no ledger is no outage', () => assert.equal(outageAround('t1', T), null));

  t('an empty ledger is no outage', () => { put([], ''); assert.equal(outageAround('t1', T), null); });

  t('a death inside a closed outage, in the grace after it, and past the grace', () => {
    put([{ at: T, agent: 't1', event: 'start' }, { at: T + 1e6, agent: 't1', event: 'stop', why: 'x' },
         { at: T + 2e6, agent: 't1', event: 'revive' }]);
    assert.equal(outageAround('t1', T + 1.5e6).died_ms_into_outage, 5e5);
    assert.equal(outageAround('t1', T + 2e6 + GRACE_MS).after_resume, GRACE_MS);
    assert.equal(outageAround('t1', T + 2e6 + GRACE_MS + 1), null);
  });

  t('an outage that never closed is found behind any number of other rows', () => {
    const rows = [{ at: T, agent: 't1', event: 'stop', why: 'the broker crashed' }];
    for (let i = 1; i < 30000; i++) rows.push({ at: T + i * 1000, agent: i % 2 ? 't2' : 't1', event: i % 2 ? 'revive' : 'inert' });
    put(rows);
    const o = outageAround('t1', T + 3e7);
    assert.equal(o.open, true); assert.equal(o.why, 'the broker crashed');
  });

  t('a last line without its newline, a torn line and a blank line', () => {
    put([{ at: T, agent: 't1', event: 'start' }, '{"at":17,"agent":"t1","ev', '', { at: T + 5e5, agent: 't1', event: 'stop', why: 'é' }], '');
    assert.equal(outageAround('t1', T + 6e5).why, 'é');
  });

  t('the same answer as the whole-file reader, at every chunk size', () => {
    let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const agents = ['t1', 't10', 't2', 'hk1'], events = ['start', 'stop', 'stop', 'inert', 'revive', 'travelling'];
    const rows = []; let at = T;
    for (let i = 0; i < 3000; i++) {
      at += rnd(40_000);
      rows.push({ at: at - rnd(50), agent: agents[rnd(4)], event: events[rnd(6)], why: 'journey — ' + 'é'.repeat(rnd(30)) });
    }
    put(rows);
    const whole = readLedger(file);
    const strip = o => { if (!o) return o; const { ms, to, ...rest } = o; return o.open ? rest : o; };   // an open one ends "now"
    let found = 0;
    for (let i = 0; i < 400; i++) {
      const agent = agents[i % 4], when = T + rnd(at - T);
      const want = strip(outageAround(agent, when, whole));
      if (want) found++;
      for (const chunkBytes of [64, 1000, 1 << 20])
        assert.deepEqual(strip(outageAround(agent, when, readLedgerAround(agent, when, file, { chunkBytes }))), want, `${agent} ${when} ${chunkBytes}`);
    }
    assert.ok(found > 50 && found < 350, `the sample must hold both answers, found ${found}`);
  });

  t('it stops at the resume that settles the question', () => {
    const rows = []; for (let i = 0; i < 60000; i++) rows.push({ at: T + i * 1000, agent: `t${i % 20}`, event: 'revive', why: 'travel finished' });
    put(rows);
    const stats = {}; readLedgerAround('t3', T + 6e7, file, { stats, chunkBytes: 65536 });
    assert.ok(stats.bytes <= 131072, `read ${stats.bytes} bytes`);
  });

  // The crash itself: 60 MB of ledger under a 64 MB old space. The whole-file reader dies here.
  t('a ledger as large as the heap does not exhaust it, even when read to its start', () => {
    const fd = openSync(file, 'w');
    const block = Buffer.from((JSON.stringify({ at: T, agent: 't2', event: 'travelling', why: 'travelling to 2115', room: 2013,
      guard: { flee: true, fight_back: true, arm: true, rest: true, safe_spot: true, clear_path: false } }) + '\n').repeat(6000));
    writeSync(fd, JSON.stringify({ at: T, agent: 't1', event: 'stop', why: 'first row' }) + '\n');
    for (let n = 0; n < 60e6; n += block.length) writeSync(fd, block);
    closeSync(fd);
    const url = pathToFileURL(fileURLToPath(new URL('./m59-uptime.mjs', import.meta.url))).href;
    const r = spawnSync(process.execPath, ['--max-old-space-size=64', '--input-type=module', '-e',
      `const u = await import(${JSON.stringify(url)}); console.log(u.outageAround('t1', ${T + 1000}).why);`],
      { encoding: 'utf8', windowsHide: true, env: { ...process.env, M59_UPTIME_FILE: file } });
    assert.equal(r.status, 0, `exit ${r.status}: ${String(r.stderr).slice(-300)}`);
    assert.equal(r.stdout.trim(), 'first row');
  });
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`\nuptime: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
