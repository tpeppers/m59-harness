// EVERY TOOL CALL, KEPT: ONE JSONL LINE PER BROKER CALL, PER FLEET, PER DAY.
//
//   substrate/history/<fleet>/calls/YYYY-MM-DD.jsonl      (gitignored with the rest of substrate/history)
//
// WHY (operator, 2026-12-23). Training a model to play through the harness needs the record of
// what was asked, what came back and where the body stood when it was asked. Nothing kept that:
// the per-session flight recorder is a ~30-minute ring buffer, it has no recorder at all for a
// keeper-backed session (so prod wrote 0 call lines), and it never stored results. The best
// surviving record was Claude Code transcripts, which expire on a timer. The inventory is in
// QWEN-59/docs/trajectory-inventory.md.
//
// WHAT A LINE HOLDS. t, tool, agent, caller (transport, local, and the FleetScript telemetry
// context or x-m59-caller tag when the caller sent one), args with secrets redacted, ms, ok,
// error, the result truncated to M59_CALL_LOG_RESULT_CHARS (default 2000) with its full length,
// and state_ref: the room, position and vitals the broker already held for the agent, and how old
// that read was. Nothing here reads the game to fill it in: logging never costs a call a round trip.
//
// IT NEVER COSTS A CALL ANYTHING ELSE EITHER. Lines are buffered and appended asynchronously
// (at most every FLUSH_MS, or sooner past FLUSH_BYTES), flushed synchronously at exit, and every
// failure is swallowed. M59_CALL_LOG=0 turns it off.
//
// A BATCH BEING APPENDED IS STILL OURS until the append has answered: process.exit does not wait for it.
// An orderly exit awaits settle(); any other exit writes that batch again in flushSync, because a line
// written twice is better than a line lost.
import { appendFile, mkdir } from 'node:fs/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const CALL_LOG_FORMAT = 'm59-call/1';
const FLUSH_MS = 1_000;
const SETTLE_MS = 2_000;       // the longest an orderly exit waits for a running append
const FLUSH_BYTES = 256 * 1024;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;   // a wedged disk must not grow the broker without bound

// Keys whose VALUES never reach disk, at any depth: passwords, the RTS control tokens
// redactControlArgs names, and anything that looks like a credential.
const SECRET_KEY = /(^|_)(pass|password|passwd|token|secret|auth|credentials?|cookie|api_?key|private_?key)$/i;

export function redactDeep(value, depth = 0) {
  if (depth > 8 || value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(v => redactDeep(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value))
    out[k] = SECRET_KEY.test(k) && v != null && v !== '' ? '[redacted]' : redactDeep(v, depth + 1);
  return out;
}

/** The result as stored: JSON text cut to `max` characters, with the full length beside it. */
export function clipResult(out, max) {
  let text;
  try { text = typeof out === 'string' ? out : JSON.stringify(redactDeep(out)); } catch { text = String(out); }
  if (text == null) return { result: null, result_chars: 0 };
  return text.length > max
    ? { result: text.slice(0, max), result_chars: text.length, result_truncated: true }
    : { result: text, result_chars: text.length };
}

export function callerTag(caller) {
  if (!caller) return null;
  const tag = { transport: caller.transport ?? null, local: caller.local ?? null };
  if (caller.tag) tag.tag = String(caller.tag).slice(0, 80);
  if (caller.telemetry) tag.telemetry = caller.telemetry;
  return tag;
}

export function createCallLog({ dir, fleet = '', resultChars = 2000, now = Date.now,
  enabled = true, append = appendFile, appendSync = appendFileSync, mkdirp = mkdir, mkdirpSync = mkdirSync,
  setTimer = setTimeout } = {}) {
  let buf = new Map();          // file -> lines[]
  let appending = new Map();    // file -> lines[] whose append has not answered yet
  let bytes = 0, timer = null, flushing = null, dropped = 0, written = 0;
  const live = !!(enabled && dir);

  const fileFor = at => join(dir, `${new Date(at).toISOString().slice(0, 10)}.jsonl`);

  async function flush() {
    if (flushing) return flushing;
    if (!bytes) return;
    const batch = appending = buf; buf = new Map(); bytes = 0;
    flushing = (async () => {
      try {
        await mkdirp(dir, { recursive: true });
        for (const [file, lines] of batch) {
          await append(file, lines.join(''));
          if (batch.delete(file)) written += lines.length;     // false: flushSync wrote it meanwhile
        }
      } catch { for (const lines of batch.values()) dropped += lines.length; batch.clear(); }
    })().finally(() => { flushing = null; });
    return flushing;
  }

  function writeSync(batch) {
    if (!batch.size) return;
    try {
      mkdirpSync(dir, { recursive: true });
      for (const [file, lines] of batch) { appendSync(file, lines.join('')); batch.delete(file); written += lines.length; }
    } catch { for (const lines of batch.values()) dropped += lines.length; batch.clear(); }
  }

  /** At exit: the batch whose append has not answered, then the buffer. */
  function flushSync() {
    writeSync(appending);
    const batch = buf; buf = new Map(); bytes = 0;
    writeSync(batch);
  }

  /** Before an orderly exit: let a running append finish, but never hold the exit past `ms`. */
  async function settle(ms = SETTLE_MS) {
    if (!flushing) return;
    let t;
    await Promise.race([flushing, new Promise(done => { t = setTimeout(done, ms); })]);
    clearTimeout(t);
  }

  function schedule() {
    if (bytes >= FLUSH_BYTES) { flush(); return; }
    if (timer) return;
    timer = setTimer(() => { timer = null; flush(); }, FLUSH_MS);
    timer?.unref?.();
  }

  /** Record one call. Never throws. */
  function record({ tool, args, caller, ms, out, error, declined, stateRef, at = now() }) {
    if (!live) return null;
    try {
      const row = { format: CALL_LOG_FORMAT, t: at, fleet: fleet || 'default', tool,
        agent: args?.agent ?? null, caller: callerTag(caller), args: redactDeep(args ?? null), ms: ms ?? null,
        ok: !error && !declined };
      if (error) row.error = String(error?.message ?? error).slice(0, 2000);
      if (declined) row.declined = String(declined);
      if (!error && !declined) Object.assign(row, clipResult(out, resultChars));
      if (stateRef) row.state_ref = stateRef;
      const line = JSON.stringify(row) + '\n';
      if (bytes + line.length > MAX_BUFFER_BYTES) { dropped++; return null; }
      const file = fileFor(at);
      if (!buf.has(file)) buf.set(file, []);
      buf.get(file).push(line);
      bytes += line.length;
      schedule();
      return row;
    } catch { dropped++; return null; }
  }

  return { record, flush, flushSync, settle, stats: () => ({ enabled: live, dir: dir ?? null, written, dropped, buffered_bytes: bytes }) };
}
