// A SMALL FILE'S TEXT, READ AGAIN ONLY WHEN THE FILE CHANGED.
//
//   JSON.parse(readKeptText(path))      // where it said JSON.parse(readFileSync(path, 'utf8'))
//
// One `fleet` board opened every character's ability book twice and its bank book once: 78 reads for 26
// characters, on the broker's event loop, and on 2026-12-22 and 23, with the disk busy, reading files was the
// largest single part of the time that loop stood still. Asking a file its time and size costs far less.
//
// THE TEXT IS KEPT AND NOT THE PARSED VALUE, because callers change what they parsed (mergeAbilities) and must
// each have their own. Errors are readFileSync's: a missing file throws, every time.
//
// A CHANGE THE TIME CANNOT SHOW: two writes of the same length within one tick of the file clock, with a read in
// between. So a text is kept only once its file has been left alone for QUIET_MS; until then it is read every time.
import { closeSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';

export const QUIET_MS = 2000;
const MOST = 500, kept = new Map();
export const keptText = { reads: 0, hits: 0 };
const mark = st => `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;

export function readKeptText(path, now = Date.now()) {
  const key = String(path), hit = kept.get(key);
  if (hit) {
    let st; try { st = statSync(key, { bigint: true }); } catch (e) { kept.delete(key); throw e; }
    if (hit.mark === mark(st)) { keptText.hits++; return hit.text; }
    kept.delete(key);
  }
  keptText.reads++;
  const fd = openSync(key, 'r');
  try {
    const before = fstatSync(fd, { bigint: true }), text = readFileSync(fd, 'utf8'), after = mark(fstatSync(fd, { bigint: true }));
    // A clock that went back leaves a file "from the future": not kept either.
    const quiet = now - Number(before.mtimeNs / 1_000_000n);
    if (mark(before) === after && quiet >= QUIET_MS) { if (kept.size >= MOST) kept.delete(kept.keys().next().value); kept.set(key, { mark: after, text }); }
    return text;
  } finally { closeSync(fd); }
}
