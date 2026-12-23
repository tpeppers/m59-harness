// node tools/runtime/write-whole-test.mjs     offline, about 12 seconds
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsp, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeWhole } from './write-whole.mjs';

const dir = mkdtempSync(join(tmpdir(), 'm59-whole-')), sleep = ms => new Promise(r => setTimeout(r, ms));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const failing = code => { const calls = []; return { calls, writeFile: async (f, t) => { calls.push('write ' + f); }, rm: async f => { calls.push('rm ' + f); },
  rename: async () => { calls.push('rename'); throw Object.assign(new Error(code), { code }); } }; };

test('a replacement that keeps failing goes straight into the file', async () => {
  const fs = failing('EPERM'); await writeWhole('a', 'x', { fs });
  assert.deepEqual(fs.calls, ['write a.tmp', 'rename', 'rename', 'rename', 'write a', 'rm a.tmp']);
});
test('a missing folder is still an error', async () => {
  const fs = failing('ENOENT'); await assert.rejects(writeWhole('a', 'x', { fs }), { code: 'ENOENT' }); assert.equal(fs.calls.length, 2);
});
test('twelve files, each polled by two readers: every write arrives at once', async () => {
  const end = Date.now() + 10_000; let writes = 0, half = 0, reads = 0;
  const reader = async (f, ms) => { while (Date.now() < end) { const t = await fsp.readFile(f, 'utf8').catch(() => null); if (t !== null) { reads++; if (!t.endsWith('\nEND\n')) half++; } await sleep(ms); } };
  const writer = async f => { while (Date.now() < end) { const text = `${++writes}\n${'x'.repeat(300)}\nEND\n`; await writeWhole(f, text); assert.equal(readFileSync(f, 'utf8'), text); await sleep(100); } };
  await Promise.all(Array.from({ length: 12 }, (_, i) => join(dir, i + '.tsv')).flatMap(f => [writer(f), reader(f, 60), reader(f, 100)]));
  assert.ok(writes > 300, `${writes} writes`); assert.ok(half <= reads / 100, `${half} of ${reads} reads saw half a file`);
  assert.deepEqual(readdirSync(dir).filter(f => f.endsWith('.tmp')), []);
  console.log(`  ${writes} writes, ${reads} reads, ${half} half seen`);
});
