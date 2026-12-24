#!/usr/bin/env node
// OFFLINE. THE PER-CALL LOG (m59-calllog.mjs): one redacted, truncated JSONL line per broker call.
// Pinned: secrets never reach disk at any depth; results are clipped with their full length kept;
// errors and declines are lines too; lines are buffered and land per UTC day; a failing disk is
// swallowed and counted, never thrown; M59_CALL_LOG=0 (enabled:false) writes nothing; and a process
// that exits while an append is under way still leaves every line on the disk.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCallLog, redactDeep, clipResult, CALL_LOG_FORMAT } from './m59-calllog.mjs';

let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };

// --- redaction
const r = redactDeep({ agent: 't1', password: 'hunter2', command_auth: 'x', lease_token: 'y',
  nested: { credentials: { account: 'a', password: 'p' }, list: [{ api_key: 'k' }] }, author: 'kept', authority: 'kept', passage: 'kept' });
check(r.password === '[redacted]' && r.command_auth === '[redacted]' && r.lease_token === '[redacted]', 'top-level secrets redacted');
check(r.nested.credentials === '[redacted]' && r.nested.list[0].api_key === '[redacted]', 'nested secrets redacted');
check(r.author === 'kept' && r.authority === 'kept' && r.passage === 'kept' && r.agent === 't1', 'look-alike keys kept');
check(!JSON.stringify(r).includes('hunter2'), 'the password text appears nowhere');

// --- clipping
const big = clipResult({ text: 'x'.repeat(5000) }, 100);
check(big.result.length === 100 && big.result_truncated === true && big.result_chars > 5000, 'long result clipped, full length kept');
const small = clipResult({ ok: true }, 100);
check(small.result === '{"ok":true}' && !small.result_truncated, 'short result kept whole');
check(!clipResult({ password: 'hunter2' }, 100).result.includes('hunter2'), 'results are redacted too');

// --- buffered writes, per day
const files = new Map();
let timers = [];
const fake = {
  append: async (f, text) => { files.set(f, (files.get(f) ?? '') + text); },
  appendSync: (f, text) => { files.set(f, (files.get(f) ?? '') + text); },
  mkdirp: async () => {}, mkdirpSync: () => {},
  setTimer: fn => { timers.push(fn); return { unref() {} }; },
};
const day1 = Date.UTC(2026, 11, 23, 23, 59, 0), day2 = Date.UTC(2026, 11, 24, 0, 1, 0);
const log = createCallLog({ dir: 'D', fleet: 'prod', resultChars: 50, ...fake });
log.record({ tool: 'look', args: { agent: 't1' }, caller: { transport: 'http', local: true, tag: 'claude' }, ms: 12, out: { room: 38 },
  stateRef: { room: 38, row: 1, col: 2 }, at: day1 });
log.record({ tool: 'join', args: { agent: 't2', password: 'hunter2' }, caller: { transport: 'stdio', local: true }, ms: 5, error: new Error('nope'), at: day1 });
log.record({ tool: 'health', args: {}, caller: null, ms: 0, declined: 'p90 over budget', at: day2 });
check(files.size === 0, 'nothing written before the flush timer');
check(timers.length === 1, 'one flush timer for a burst');
await log.flush();
const f1 = files.get('D\\2026-12-23.jsonl') ?? files.get('D/2026-12-23.jsonl');
const f2 = files.get('D\\2026-12-24.jsonl') ?? files.get('D/2026-12-24.jsonl');
check(!!f1 && !!f2, 'lines land in the file of their UTC day');
const rows = (f1 ?? '').trim().split('\n').map(l => JSON.parse(l));
check(rows.length === 2 && rows[0].format === CALL_LOG_FORMAT && rows[0].fleet === 'prod', 'two rows on day 1, formatted');
check(rows[0].ok === true && rows[0].result === '{"room":38}' && rows[0].state_ref?.room === 38 && rows[0].caller?.tag === 'claude', 'success row: result, state_ref, caller tag');
check(rows[1].ok === false && rows[1].error === 'nope' && rows[1].args.password === '[redacted]' && !('result' in rows[1]), 'error row: redacted args, no result');
check(!(f1 ?? '').includes('hunter2'), 'the password reaches no file');
const d = JSON.parse((f2 ?? '{}').trim());
check(d.ok === false && d.declined === 'p90 over budget', 'declined row');
check(log.stats().written === 3 && log.stats().dropped === 0, 'stats count written lines');

// --- sync flush at exit
log.record({ tool: 'look', args: { agent: 't1' }, ms: 1, out: {}, at: day2 });
log.flushSync();
check(((files.get('D\\2026-12-24.jsonl') ?? files.get('D/2026-12-24.jsonl')) ?? '').trim().split('\n').length === 2, 'flushSync writes the buffer');

// --- an exit in a real process, on a real file, while an append is under way
for (const [how, end] of [['a sudden exit', 'process.exit(0)'], ['an orderly exit', 'await log.settle?.(); process.exit(0)']]) {
  const dir = mkdtempSync(join(tmpdir(), 'm59-calllog-'));
  try {
    const code = `import { createCallLog } from ${JSON.stringify(new URL('./m59-calllog.mjs', import.meta.url).href)};
      const log = createCallLog({ dir: process.env.CALLS_DIR }); process.on('exit', () => log.flushSync());
      for (let i = 0; i < 20; i++) log.record({ tool: 'n' + i, args: {} }); void log.flush(); ${end};`;
    const p = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, CALLS_DIR: dir }, windowsHide: true, encoding: 'utf8' });
    const got = readdirSync(dir).flatMap(x => readFileSync(join(dir, x), 'utf8').split('\n').filter(Boolean)).map(x => JSON.parse(x).tool);
    check(p.status === 0 && new Set(got).size === 20 && (how !== 'an orderly exit' || got.length === 20), `${how} during an append: ${new Set(got).size} of 20 lines, ${got.length} written`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
// ... and step by step, with a disk that answers when told to
{
  const disk = [], waiting = [], turn = () => new Promise(done => setImmediate(done));
  const l = createCallLog({ dir: 'D', ...fake, append: (f, text) => new Promise(done => waiting.push(() => { disk.push(text); done(); })),
    appendSync: (f, text) => disk.push(text) });
  const all = () => disk.join('').split('\n').filter(Boolean).map(x => JSON.parse(x).tool);
  l.record({ tool: 'one', args: {}, at: day1 }); l.record({ tool: 'two', args: {}, at: day2 });
  const f = l.flush(); await turn(); l.record({ tool: 'three', args: {}, at: day2 });
  l.flushSync();
  check(all().join() === 'one,two,three', 'flushSync writes the batch whose append has not answered, then the buffer');
  waiting.shift()(); await f;
  check(waiting.length === 0 && all().filter(t => t === 'two').length === 1, 'an append not yet begun is not made as well');
  check(l.stats().written === 3 && l.stats().dropped === 0, 'each line is counted once');
  l.record({ tool: 'four', args: {}, at: day1 }); void l.flush(); await turn();
  const t0 = Date.now(); await l.settle(60);
  check(Date.now() - t0 < 2000, 'settle gives up on a wedged disk');
  let settled = false; const s = l.settle(5000).then(() => { settled = true; });
  await turn(); check(!settled, 'settle waits for a running append');
  waiting.shift()(); await s; const n = all().length; l.flushSync();
  check(settled && all().length === n, 'after settle nothing is written twice');
}

// --- a failing disk is swallowed and counted
const bad = createCallLog({ dir: 'D', ...fake, append: async () => { throw new Error('EIO'); } });
bad.record({ tool: 'look', args: {}, ms: 1, out: {}, at: day1 });
let threw = false;
try { await bad.flush(); } catch { threw = true; }
check(!threw && bad.stats().dropped === 1, 'disk failure is dropped and counted, never thrown');

// --- off switch
const off = createCallLog({ dir: 'D', enabled: false, ...fake });
check(off.record({ tool: 'look', args: {}, at: day1 }) === null && off.stats().enabled === false, 'enabled:false records nothing');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
