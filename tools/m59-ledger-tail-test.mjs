#!/usr/bin/env node
// THE KILL COUNT READS EACH LINE ONCE AND STILL SAYS WHAT THE WHOLE-FILE READER SAYS. Offline, invented names.
//
//   node tools/m59-ledger-tail-test.mjs               about ten seconds
//   node tools/m59-ledger-tail-test.mjs --measure     the time and the blocked event loop, old way and new, on a
//                                                     made-up day of 33 MB and 90,000 rows (what prod writes)
//
// The old way is not a copy kept here: readLedger still reads whole files, so it is the reference.
import assert from 'node:assert/strict';
import { appendFileSync, closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'm59-ledger-tail-')); process.env.M59_LEDGER_DIR = dir;
const { readLedger, countKills, killCounter, killsIn, KILL_WINDOW_MS } = await import('./m59-ledger.mjs');
const { LedgerTail } = await import('./runtime/ledger-tail.mjs');
const DAY = 86_400_000, NOON = Date.parse('2030-03-05T12:00:00Z'), MIDNIGHT = Date.parse('2030-03-06T00:00:00Z');
const file = t => join(dir, `fleet-${new Date(t).toISOString().slice(0, 10)}.jsonl`);
const clear = () => { for (let t = NOON - 5 * DAY; t < NOON + 5 * DAY; t += DAY) rmSync(file(t), { force: true }); };
const old = (ms, now) => countKills(readLedger({ sinceMs: ms, dir, now }).events, now - ms);
const list = m => [...m].sort(([a], [b]) => a < b ? -1 : 1);
const same = (count, ms, now, what) => assert.deepEqual(list(count({ ms, now })), list(old(ms, now)), what);

let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, pick = a => a[Math.floor(rnd() * a.length)];
const WHO = ['Ada', 'Bo', 'Çelik', 'Dörte', '東', 'killed'], WHAT = ['troll', 'giant rat', 'Ångström wisp', 'Troll '];
const kill = (t, x = {}) => ({ t, iso: new Date(t).toISOString(), creature: pick(WHAT), room: 'A room', ...x, type: 'event', character: pick(WHO), kind: 'killed' });
const other = t => pick([
  { t, type: 'sample', character: pick(WHO), level: 30, kills: 4, activity: 'killed', room: 'Ünder' },
  { t, type: 'event', character: pick(WHO), kind: 'cast', note: 'it was "killed" \u0001 by\nus' },
  { t, type: 'event', character: pick(WHO), kind: 'looted', what: 'x'.repeat(Math.floor(rnd() * 900)) }]);
const row = t => { const r = rnd(); return r < .35 ? kill(t) : r < .42 ? kill(t, { human: true }) : other(t); };
const text = r => JSON.stringify(r) + '\n';

let n = 0; const test = async (name, f) => { clear(); await f(); n++; console.log('  ok   ' + name); };
try {
  await test('no folder, no file, an empty file', () => {
    const c = killCounter(join(dir, 'nowhere')); assert.equal(c({ now: NOON }).size, 0);
    const d = killCounter(dir); assert.equal(d({ now: NOON }).size, 0); writeFileSync(file(NOON), ''); assert.equal(d({ now: NOON }).size, 0);
  });

  await test('an added line costs its own bytes and nothing more', () => {
    writeFileSync(file(NOON), Array.from({ length: 5000 }, (_, i) => text(row(NOON - 5000 + i))).join('')); const c = killCounter(dir);
    same(c, KILL_WINDOW_MS, NOON); const { bytes } = c.stats, add = text(kill(NOON)); appendFileSync(file(NOON), add);
    same(c, KILL_WINDOW_MS, NOON); assert.equal(c.stats.bytes - bytes, Buffer.byteLength(add));
    same(c, KILL_WINDOW_MS, NOON); assert.equal(c.stats.bytes - bytes, Buffer.byteLength(add), 'nothing new, nothing read'); assert.equal(c.stats.restarts, 0);
  });

  await test('a line written a few bytes at a time, cut inside letters and before its newline', () => {
    writeFileSync(file(NOON), text(kill(NOON - 9))); const c = killCounter(dir);
    const bytes = Buffer.from(JSON.stringify({ ...kill(NOON), character: 'Dörte 東' }) + '\n');
    for (let i = 0; i < bytes.length; i += 3) { appendFileSync(file(NOON), bytes.subarray(i, i + 3)); same(c, KILL_WINDOW_MS, NOON, `after ${i + 3} bytes`); }
    assert.equal(c({ now: NOON }).get('Dörte 東'), 1); assert.equal(c.stats.restarts, 0);
  });

  await test('a whole last row without its newline counts once, before and after the newline comes', () => {
    writeFileSync(file(NOON), text(kill(NOON - 9)) + JSON.stringify({ ...kill(NOON), character: 'Zed' })); const c = killCounter(dir);
    assert.equal(c({ now: NOON }).get('Zed'), 1); same(c, KILL_WINDOW_MS, NOON);
    appendFileSync(file(NOON), '\n' + text({ ...kill(NOON), character: 'Zed' })); assert.equal(c({ now: NOON }).get('Zed'), 2); same(c, KILL_WINDOW_MS, NOON);
  });

  await test('a damaged line is skipped and the next one is read; escaped spelling is still a kill', () => {
    writeFileSync(file(NOON), text(kill(NOON)) + '{"kind":"killed","t":\n\n' + text(kill(NOON)) + `{"t":${NOON},"type":"event","character":"Esc","kind":"k\\u0069lled"}\r\n`);
    const c = killCounter(dir); same(c, KILL_WINDOW_MS, NOON); assert.equal(c({ now: NOON }).get('Esc'), 1);
  });

  await test('cut short, emptied, written over with the same size, written over and longer, replaced', () => {
    const c = killCounter(dir), body = k => Array.from({ length: k }, () => text(kill(NOON))).join(''), step = (what, f) => { const r = c.stats.restarts; f(); same(c, KILL_WINDOW_MS, NOON, what); assert.equal(c.stats.restarts, r + 1, what); };
    const later = () => { const t = statSync(file(NOON)).mtimeMs; while (Date.now() <= t + 20); };
    writeFileSync(file(NOON), body(50)); same(c, KILL_WINDOW_MS, NOON);
    step('cut short', () => { const fd = openSync(file(NOON), 'r+'); ftruncateSync(fd, 2000); closeSync(fd); });
    step('emptied', () => writeFileSync(file(NOON), ''));
    appendFileSync(file(NOON), body(20)); same(c, KILL_WINDOW_MS, NOON); later();
    step('same size', () => writeFileSync(file(NOON), readFileSync(file(NOON), 'utf8').replace('"Bo"', '"Xo"').replace('"Ada"', '"Xda"')));
    step('longer', () => writeFileSync(file(NOON), body(90)));
    step('replaced by a longer one with the same start', () => { writeFileSync(file(NOON) + '.new', readFileSync(file(NOON), 'utf8').replace(/.*\n$/, '') + body(9)); renameSync(file(NOON) + '.new', file(NOON)); });
    rmSync(file(NOON)); same(c, KILL_WINDOW_MS, NOON, 'gone'); writeFileSync(file(NOON), body(3)); same(c, KILL_WINDOW_MS, NOON, 'and back');
  });

  await test('midnight UTC: the window reaches back over it, late rows in the old file count, old days are dropped', () => {
    const c = killCounter(dir); let now = MIDNIGHT - 3 * 60_000;
    for (let i = 0; i < 400; i++) { now += 1000 * Math.floor(rnd() * 20); appendFileSync(file(now), text(row(now))); if (i % 9 === 0) appendFileSync(file(MIDNIGHT - 1), text(kill(MIDNIGHT - 5))); same(c, KILL_WINDOW_MS, now, `row ${i}`); }
    assert.ok(now > MIDNIGHT + 30 * 60_000); assert.equal(c.stats.restarts, 0);
    for (let d = 1; d < 5; d++) { appendFileSync(file(now + d * DAY), text(kill(now + d * DAY))); same(c, KILL_WINDOW_MS, now + d * DAY); }
  });

  await test('random days, random windows, three readers that read at different times, small reads', () => {
    const readers = [killCounter(dir), killCounter(dir), killCounter(dir)]; let now = NOON - DAY, checked = 0;
    for (let i = 0; i < 1500; i++) {
      now += Math.floor(rnd() * 150_000); let s = ''; for (let k = rnd() * 6; k > 0; k--) s += text(row(now - Math.floor(rnd() * 9000)));
      appendFileSync(file(now), s); for (const r of readers) if (rnd() < .2) { same(r, pick([60_000, KILL_WINDOW_MS, 6 * 3_600_000, 30 * 3_600_000, 200 * 3_600_000]), now, `step ${i}`); checked++; }
    }
    assert.ok(checked > 500); for (const r of readers) assert.equal(r.stats.restarts, 0);
    const keep = o => o.kind === 'killed' ? o : null, days = [NOON - DAY, NOON].map(file), whole = days.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(keep));
    for (const chunkBytes of [7, 100, 4096]) assert.deepEqual(new LedgerTail({ words: ['killed'], keep, chunkBytes }).read(days), whole, `${chunkBytes} bytes at a time`);
  });

  await test('while another process writes, no kill is lost, doubled or half read', async () => {
    const t = Date.now(), c = killCounter(dir), days = [file(t), file(t + DAY)];
    const code = `import { appendFileSync } from 'node:fs'; for (let i = 0; i < 4000; i++) appendFileSync(process.argv[1], JSON.stringify({ t: ${t}, type: 'event', character: 'W' + i % 7, creature: 'ö' + i, pad: 'x'.repeat(i % 700), kind: 'killed' }) + '\\n');`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, days[0]], { windowsHide: true, stdio: 'inherit' });
    let done = null, before = 0, looks = 0; child.on('exit', x => { done = x; });
    const total = () => [...c({ now: t + 1000 }).values()].reduce((a, b) => a + b, 0);
    while (done === null) { const k = total(); assert.ok(k >= before, 'never fewer'); before = k; looks++; await new Promise(r => setTimeout(r, 1)); }
    assert.equal(done, 0); assert.equal(total(), 4000); assert.ok(looks > 5); same(c, KILL_WINDOW_MS, t + 1000); for (const f of days) rmSync(f, { force: true });
  });

  await test('killsIn itself: a kept answer inside maxAgeMs, the file at 0', () => {
    const t = Date.now(); for (const d of [t, t + DAY]) rmSync(file(d), { force: true }); appendFileSync(file(t), text({ ...kill(t), character: 'Now' }));
    assert.equal(killsIn(undefined, 0).get('Now'), 1); appendFileSync(file(t), text({ ...kill(t), character: 'Now' }));
    assert.equal(killsIn().get('Now'), 1); assert.equal(killsIn(undefined, 0).get('Now'), 2); rmSync(file(t), { force: true });
  });

  if (process.argv.includes('--measure')) {
    clear(); const start = NOON - 12 * 3_600_000, rows = []; let bytes = 0;
    // The mix and the sizes of a real day: 16% kills, some large samples, 365 bytes a row on average.
    for (let i = 0; i < 90_000; i++) { const t = start + Math.floor(i * (DAY - 1000) / 90_000), r = rnd(); const o = r < .16 ? { ...kill(t), pad: 'k'.repeat(150) } : r < .24 ? { t, type: 'sample', character: pick(WHO), pad: Array.from({ length: 40 }, (_, k) => ({ k, v: 'abcdefgh' })) } : { t, type: 'event', character: pick(WHO), kind: 'travel', detail: { a: 1, b: [1, 2, 3], room: 'r'.repeat(170) } }; const s = text(o); bytes += s.length; rows.push(s); }
    writeFileSync(file(NOON), rows.join('')); const now = start + DAY - 1, q = l => { l.sort((a, b) => a - b); return `median ${l[l.length >> 1].toFixed(2)} ms, worst ${l.at(-1).toFixed(2)} ms`; };
    console.log(`\n  one day: ${(bytes / 1e6).toFixed(1)} MB, ${rows.length} rows`);
    const run = async (what, f, times) => { const h = monitorEventLoopDelay({ resolution: 1 }); await new Promise(r => setTimeout(r, 20)); h.enable(); const t = [];
      for (let i = 0; i < times; i++) { for (let k = 0; k < 60; k++) appendFileSync(file(NOON), text(row(now))); const a = performance.now(); f(); t.push(performance.now() - a); await new Promise(r => setTimeout(r, 5)); } h.disable(); console.log(`  ${what}: ${q(t)}; event loop blocked at worst ${(h.max / 1e6).toFixed(0)} ms`); };
    const c = killCounter(dir); await run('old, every read           ', () => old(KILL_WINDOW_MS, now), 15);
    await run('new, first read of the day', () => c({ now }), 1); await run('new, with 60 new rows     ', () => c({ now }), 200); same(c, KILL_WINDOW_MS, now);
  }
  console.log(`\n${n} passed, 0 failed`);
} finally { rmSync(dir, { recursive: true, force: true }); }
