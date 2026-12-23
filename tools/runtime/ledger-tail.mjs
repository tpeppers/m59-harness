// THE ROWS OF ONE KIND FROM THE DAY FILES, EACH LINE READ ONCE.
//
//   const kills = new LedgerTail({ words: ['killed'], keep: o => o.kind === 'killed' ? { t: o.t } : null });
//   kills.read(files)      // files: absolute paths in order -> the kept rows, in file and line order
//
// The board asks how many kills the last half hour had, and the answer used to cost a parse of the whole
// UTC day (30 MB and 90,000 rows by evening) every time. A day file only grows, so this remembers where it
// stopped, reads what was added, and parses only lines that hold one of `words` at all.
//
// THE ANSWER IS THE WHOLE-FILE READER'S ANSWER (readLedger in m59-ledger.mjs), including:
//   a last line without its newline   counted if it parses, as readLedger does, but never remembered: it is read
//                                     again with the rest of it. The place kept is always after a newline byte,
//                                     so a half-written letter is never decoded into something else for good.
//   a file replaced, cut short, or    read again from its start. Known by its file id, its size, a change of time
//   written over in place             without growth, or by the bytes at its start and just before the place kept.
//   midnight UTC                      a new file in the list is a new entry; one no longer asked for is dropped
//                                     by keepOnly().
// Not seen: an edit in the middle of a file that is also longer afterwards. No tool here
// rewrites a day file at all.
//
// Every process has its own places, and nothing is written, so any number of readers do not meet.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const MARK = 256, NL = 10;

export class LedgerTail {
  // words: plain ASCII. A row is parsed only if one of them is in its line (or an escape that could spell one).
  constructor({ words, keep, chunkBytes = 4 << 20 }) {
    this.needles = [...words.map(w => Buffer.from(w)), Buffer.from('\\u00')];
    this.keep = keep; this.chunkBytes = chunkBytes; this.files = new Map();
    this.stats = { bytes: 0, parsed: 0, restarts: 0 };
  }
  keepOnly(paths) { const s = new Set(paths); for (const p of this.files.keys()) if (!s.has(p)) this.files.delete(p); }

  read(paths) {
    const out = [];
    for (const p of paths) { const { rows, last } = this.#file(p); for (const r of rows) out.push(r); for (const r of last) out.push(r); }
    return out;
  }

  #file(path) {
    const fd = openSync(path, 'r');
    try {
      const st = fstatSync(fd, { bigint: true }), size = Number(st.size), id = `${st.dev}:${st.ino}`;
      let f = this.files.get(path);
      if (f && f.id === id && f.size === size && f.mtime === st.mtimeNs) return f;
      if (f && !(f.id === id && size > f.size && this.#same(fd, f))) { f = null; this.stats.restarts++; }
      f ??= { id, size: 0, mtime: null, at: 0, rows: [], last: [], head: null, tail: null };
      // Changed only when everything was read: a read that fails half way leaves no half answer behind.
      const added = []; let at = f.at, carry = Buffer.alloc(0), pos = f.at, end = size;
      while (pos < end) {
        const buf = Buffer.allocUnsafe(carry.length + Math.min(this.chunkBytes, end - pos));
        carry.copy(buf);
        const n = readSync(fd, buf, carry.length, buf.length - carry.length, pos);
        if (!n) { end = pos; break; }                                          // cut short while being read
        pos += n; this.stats.bytes += n;
        const have = buf.subarray(0, carry.length + n), cut = have.lastIndexOf(NL) + 1;
        this.#lines(have.subarray(0, cut), added);
        at += cut; carry = Buffer.from(have.subarray(cut));
      }
      const last = []; if (carry.length) this.#lines(carry, last);
      const next = { id, size: end, mtime: st.mtimeNs, at, rows: added.length ? f.rows.concat(added) : f.rows, last,
        head: this.#bytes(fd, 0, Math.min(MARK, at)), tail: this.#bytes(fd, Math.max(0, at - MARK), Math.min(MARK, at)) };
      this.files.set(path, next);
      return next;
    } finally { closeSync(fd); }
  }

  #bytes(fd, from, length) { const b = Buffer.alloc(length); return b.subarray(0, length ? readSync(fd, b, 0, length, from) : 0); }
  #same(fd, f) { return this.#bytes(fd, 0, f.head.length).equals(f.head) && this.#bytes(fd, f.at - f.tail.length, f.tail.length).equals(f.tail); }

  // Only the lines that hold a needle are cut out and decoded, in their order.
  #lines(buf, into) {
    const next = this.needles.map(n => buf.indexOf(n));
    for (let from = 0; ;) {
      let hit = -1;
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== -1 && next[i] < from) next[i] = buf.indexOf(this.needles[i], from);
        if (next[i] !== -1 && (hit === -1 || next[i] < hit)) hit = next[i];
      }
      if (hit === -1) return;
      const start = buf.lastIndexOf(NL, hit) + 1, nl = buf.indexOf(NL, hit), end = nl === -1 ? buf.length : nl;
      let o; this.stats.parsed++;
      try { o = JSON.parse(buf.toString('utf8', start, end)); } catch { o = null; }
      const kept = o && this.keep(o); if (kept) into.push(kept);
      from = end + 1; if (from >= buf.length) return;
    }
  }
}
