// REPLACE A SMALL FILE THAT SOMEBODY POLLS.
//
// Written beside it, then renamed over it, so a reader sees the old text or the new one. Windows refuses
// the rename while any reader has the file open. "The next round retries" is not enough: a writer and a
// reader that poll in step meet again every round. One of five replacements failed that way in
// write-whole-test.mjs, and in the rehearsal of 2026-12-23 a person's file stood still for six seconds
// while each new one was thrown away, so that every order to them was refused.
//
// So: two short retries, then straight into the file. ONLY for formats whose reader can tell a half
// written file from a whole one (m59-guide-format.mjs: the last line is END).
import { promises as fsp } from 'node:fs';

export async function writeWhole(file, text, { tmp = file + '.tmp', fs = fsp } = {}) {
  await fs.writeFile(tmp, text);
  for (const pause of [5, 15, 0]) {
    try { return await fs.rename(tmp, file); }
    catch (e) { if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; }
    if (pause) await new Promise(r => setTimeout(r, pause));
  }
  await fs.writeFile(file, text);
  await fs.rm(tmp, { force: true }).catch(() => {});
}
