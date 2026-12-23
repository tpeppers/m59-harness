#!/usr/bin/env node
// OFFLINE. THE PER-CALL LOG (m59-calllog.mjs): one redacted, truncated JSONL line per broker call.
// Pinned: secrets never reach disk at any depth; results are clipped with their full length kept;
// errors and declines are lines too; lines are buffered and land per UTC day; a failing disk is
// swallowed and counted, never thrown; M59_CALL_LOG=0 (enabled:false) writes nothing.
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
