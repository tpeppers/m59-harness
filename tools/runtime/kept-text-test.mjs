// readKeptText says what readFileSync says, whatever happens to the file, and reads an unchanged one once. Offline.
//   node tools/runtime/kept-text-test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keptText, readKeptText } from './kept-text.mjs';

const dir = mkdtempSync(join(tmpdir(), 'm59-kept-')), f = join(dir, 'a.json'), age = (p = f) => { const t = new Date(Date.now() - 60_000 - Math.random() * 1e6); utimesSync(p, t, t); };
const same = what => assert.equal(readKeptText(f), readFileSync(f, 'utf8'), what);
try {
  assert.throws(() => readKeptText(f), { code: 'ENOENT' });
  writeFileSync(f, '{"ä":1}'); same('new'); let n = keptText.reads; same('still new'); assert.equal(keptText.reads, n + 1, 'a file just written is not kept');
  age(); same('quiet'); n = keptText.reads; for (let i = 0; i < 9; i++) same('unchanged'); assert.equal(keptText.reads, n, 'read once');
  writeFileSync(f, '{"ä":2}'); same('same length'); writeFileSync(f, '{"ä":3}'); same('and at once again');
  age(); same(''); writeFileSync(f + '.new', '{"ä":4}'); age(f + '.new'); renameSync(f + '.new', f); same('replaced');
  age(); same(''); writeFileSync(f, ''); same('emptied'); age(); same('');
  rmSync(f); assert.throws(() => readKeptText(f), { code: 'ENOENT' }); assert.throws(() => readKeptText(f), { code: 'ENOENT' }); writeFileSync(f, 'back'); same('back');
  const later = new Date(Date.now() + 9e6); utimesSync(f, later, later); same(''); n = keptText.reads; same(''); assert.equal(keptText.reads, n + 1, 'a time in the future is not trusted');
  for (let i = 0; i < 3000; i++) { const r = Math.random(); if (r < .3) writeFileSync(f, 'x'.repeat(3) + i % 7); else if (r < .5) age(); same(`step ${i}`); }
  // The book on top of it: each caller has its own, so changing one changes nobody else's.
  process.env.M59_ABILITY_DIR = dir; const { loadBook, saveBook } = await import('../m59-abilities.mjs');
  saveBook({ ...loadBook('Fix'), skills: { axe: { ability: 1 } } }); age(join(dir, 'Fix.json')); loadBook('Fix');
  const mine = loadBook('Fix'); mine.skills.axe.ability = 9; mine.history.push(1); assert.equal(loadBook('Fix').skills.axe.ability, 1); assert.deepEqual(loadBook('Fix').history, []);
  saveBook(mine); assert.equal(loadBook('Fix').skills.axe.ability, 9); assert.equal(loadBook('Nobody').character, 'Nobody');
  console.log('kept-text: ok');
} finally { rmSync(dir, { recursive: true, force: true }); }
