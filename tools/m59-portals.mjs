#!/usr/bin/env node
// #movement: LIVE PLAYER PORTALS AS ROUTE EDGES — a registry of open Shadow Rift portals, the
// liveness rule that decides whether the router may use one, the planner that splices a portal
// into a walking route, and the crossing step that takes it and reads the world back.
//
//   node tools/m59-portals.mjs                     # list every entry, live or not, and why
//   node tools/m59-portals.mjs add --from 50:r12c30 --to 2009:r15c15 --holders t5,t6 [--id tos-kocatan] [--ttl-hours 24]
//   node tools/m59-portals.mjs touch <id> [--holders t5,t6]   # "I just saw it open" — resets the clock
//   node tools/m59-portals.mjs close <id>          # it is gone; the router stops using it at once
//   node tools/m59-portals.mjs remove <id>         # delete the entry
//   node tools/m59-portals.mjs refresh [--watch 60] # ask the broker: a holder in the room, the portal on its square
//   node tools/m59-portals.mjs path <from> <to>    # what the router would plan with the live entries
//
// WHAT A PORTAL IS, FROM THE KOD (shadrift.kod, portal.kod, necport.kod). The second Shadow Rift
// cast with a bound prism creates a NecropolisPortal on the PRISM'S square in the casting room,
// targeted at the exact spot the prism was bound at. It is MOVEON_TELEPORTER: `Portal.SomethingMoved`
// fires when a PLAYER (monsters are refused) moves ONTO its square (coarse row/col equality) and
// `UtilGoNearSquare` puts them at the bind spot with `viMaxDistance = 0` — so if somebody is
// standing ON the landing square the move fails silently ("unable to move" in the server debug log).
// It stays while any player is in its room; when the last one leaves, a 30 s timer deletes it.
// A body already standing on the square is not teleported until it steps off and back on.
// And `PrismCast` refuses to open a portal whose TARGET room already holds a portal — so in a chain
// whose landing room is the next portal's casting room, the portal that LANDS there must be opened
// FIRST and the one cast there second.
//
// WHY A REGISTRY AND NOT THE MAP. A portal is runtime state a person made, for as long as people
// hold it open. The bake is a fact about the world; this is a fact about this afternoon. So it
// lives gitignored in `substrate/portals.json` (shape: `substrate/portals.example.json`), and the
// router reads it only through `livePortals()` — an entry nobody has confirmed within its TTL is
// not an edge. "Never route a body through a portal whose registry entry is stale" is that rule.
//
// WHAT THE CROSSING PROMISES. `crossPortal` refreshes the room, looks for a teleporter on the
// registered square, walks next to it, steps on, and then READS THE ROOM BACK: crossed means the
// session's room number is the entry's destination. Anything else marks the entry failed (so every
// other router stops using it at once) and answers `fallback: true`, which Session.travel turns
// into a re-plan on foot instead of ending the journey. Silence is the default failure in this game.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PORTALS_FILE = process.env.M59_PORTALS || path.join(HERE, '..', 'substrate', 'portals.json');

// An entry nobody has re-confirmed in this long is stale. A holder-run refresh (`refresh --watch`)
// or a body that crossed resets it; a hand registration can ask for longer with `ttl_ms`.
export const DEFAULT_TTL_MS = 15 * 60_000;
// What a portal hop costs in the planner, in room-hops: walking to the square and the step on.
// Prefer a portal only when it is strictly shorter than walking.
export const PORTAL_HOP_COST = 2;

const num = v => (v == null || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);

// "50:r12c30" | "50" | {room,row,col} -> {room,row,col}
export function parseSpot(s) {
  if (s && typeof s === 'object') return { room: num(s.room), row: num(s.row), col: num(s.col) };
  const m = String(s ?? '').trim().match(/^(\d+)(?::r(\d+)c(\d+))?$/i);
  if (!m) return null;
  return { room: Number(m[1]), row: m[2] ? Number(m[2]) : null, col: m[3] ? Number(m[3]) : null };
}
const spotText = s => s ? `${s.room}${s.row != null ? `:r${s.row}c${s.col}` : ''}` : '?';

// ------------------------------------------------------------------ the registry

let cache = { file: null, mtimeMs: -1, size: -1, doc: null, error: null };

// Missing file = no portals. An unparseable file is NOT an empty one — it is reported (`error`) and
// routes as "no portals", which is the behaviour from before this module existed.
export function loadPortals(file = PORTALS_FILE) {
  let st;
  try { st = fs.statSync(file); } catch { return { version: 1, portals: [] }; }
  if (cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) {
    if (cache.error) { const e = Error(cache.error); e.unparseable = true; throw e; }
    return cache.doc;
  }
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!doc || !Array.isArray(doc.portals)) throw Error('no "portals" array');
    cache = { file, mtimeMs: st.mtimeMs, size: st.size, doc, error: null };
    return doc;
  } catch (e) {
    cache = { file, mtimeMs: st.mtimeMs, size: st.size, doc: null, error: `${file}: ${e.message}` };
    const err = Error(cache.error); err.unparseable = true; throw err;
  }
}

export function savePortals(doc, file = PORTALS_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...doc, portals: doc.portals ?? [] }, null, 2) + '\n');
  fs.renameSync(tmp, file);
  cache = { file: null, mtimeMs: -1, size: -1, doc: null, error: null };
}

// Read-modify-write. Concurrent writers (two keepers marking the same entry) are low-stakes:
// the worst case is one lost timestamp, which the next observation restores.
export function updatePortals(fn, file = PORTALS_FILE) {
  let doc;
  try { doc = loadPortals(file); } catch (e) { if (e.unparseable) throw e; doc = { version: 1, portals: [] }; }
  const next = structuredClone(doc);
  const out = fn(next);
  savePortals(next, file);
  return out;
}

export function normalizeEntry(e, { now = Date.now() } = {}) {
  const from = parseSpot(e.from), to = parseSpot(e.to);
  if (!from?.room || !to?.room) throw Error('a portal needs from.room and to.room');
  if (from.row == null || from.col == null)
    throw Error('a portal needs the square it stands on (from: "<room>:r<row>c<col>") — the crossing walks onto it');
  if (from.room === to.room) throw Error('a portal to its own room is refused by the server (DeathsDoor_room_loop)');
  return {
    id: String(e.id || `${from.room}-${to.room}`),
    from, to,
    opened_at: e.opened_at ?? new Date(now).toISOString(),
    seen_at: e.seen_at ?? new Date(now).toISOString(),
    holders: [...new Set((e.holders ?? []).map(String).filter(Boolean))],
    ...(e.ttl_ms != null ? { ttl_ms: Number(e.ttl_ms) } : {}),
    ...(e.cost != null ? { cost: Number(e.cost) } : {}),
    ...(e.prism ? { prism: e.prism } : {}),
    ...(e.note ? { note: String(e.note) } : {}),
    source: e.source ?? 'cli',
  };
}

export function upsertPortal(entry, { file = PORTALS_FILE, now = Date.now() } = {}) {
  const e = normalizeEntry(entry, { now });
  return updatePortals(doc => {
    // One portal per casting room: the server refuses a second nearby one (DeathsDoor_already).
    doc.portals = doc.portals.filter(p => p.id !== e.id && !(Number(parseSpot(p.from)?.room) === e.from.room && !p.closed_at));
    doc.portals.push(e);
    return e;
  }, file);
}

const byId = (doc, id) => doc.portals.find(p => p.id === id);

export function touchPortal(id, { file = PORTALS_FILE, now = Date.now(), holders = null, by = null } = {}) {
  return updatePortals(doc => {
    const p = byId(doc, id);
    if (!p) return null;
    p.seen_at = new Date(now).toISOString();
    delete p.failed_at; delete p.failed_why;
    if (holders) p.holders = [...new Set(holders.map(String))];
    if (by) p.seen_by = by;
    return p;
  }, file);
}

export function markPortalFailed(id, why, { file = PORTALS_FILE, now = Date.now(), by = null } = {}) {
  return updatePortals(doc => {
    const p = byId(doc, id);
    if (!p) return null;
    p.failed_at = new Date(now).toISOString();
    p.failed_why = String(why ?? 'failed');
    if (by) p.failed_by = by;
    return p;
  }, file);
}

export function closePortal(id, { file = PORTALS_FILE, now = Date.now(), why = null } = {}) {
  return updatePortals(doc => {
    const p = byId(doc, id);
    if (!p) return null;
    p.closed_at = new Date(now).toISOString();
    if (why) p.closed_why = why;
    return p;
  }, file);
}

export function removePortal(id, { file = PORTALS_FILE } = {}) {
  return updatePortals(doc => {
    const n = doc.portals.length;
    doc.portals = doc.portals.filter(p => p.id !== id);
    return doc.portals.length < n;
  }, file);
}

// ------------------------------------------------------------------ liveness

const ms = v => { const t = Date.parse(v ?? ''); return Number.isFinite(t) ? t : null; };

// THE ONE RULE the router obeys: an entry is an edge only while somebody has confirmed it
// within its TTL, it has not been closed, and nothing has failed to cross it since.
export function portalLiveness(e, { now = Date.now() } = {}) {
  const from = parseSpot(e?.from), to = parseSpot(e?.to);
  if (!from?.room || !to?.room || from.row == null || from.col == null) return { live: false, why: 'malformed entry' };
  if (e.closed_at) return { live: false, why: `closed ${e.closed_at}${e.closed_why ? ` (${e.closed_why})` : ''}` };
  const seen = ms(e.seen_at), failed = ms(e.failed_at);
  if (seen == null) return { live: false, why: 'never seen open' };
  if (failed != null && failed >= seen)
    return { live: false, why: `a crossing failed at ${e.failed_at} (${e.failed_why ?? '?'}) and nobody has seen it open since` };
  const ttl = Number.isFinite(Number(e.ttl_ms)) && Number(e.ttl_ms) > 0 ? Number(e.ttl_ms) : DEFAULT_TTL_MS;
  const age = now - seen;
  if (age > ttl) return { live: false, why: `stale: last seen ${Math.round(age / 60_000)} min ago (ttl ${Math.round(ttl / 60_000)} min)` };
  return { live: true, why: `seen ${Math.round(age / 1000)} s ago`, age_ms: age };
}

// The live edges, normalized for the planner. `exclude` is a set of ids this caller has watched
// fail (Session's own memory, so a failed crossing is never retried even if the file write lost).
export function livePortals({ file = PORTALS_FILE, now = Date.now(), exclude = null, portals = null } = {}) {
  let list = portals;
  if (!list) { try { list = loadPortals(file).portals; } catch { return []; } }
  return list.filter(p => !exclude?.has?.(p.id) && portalLiveness(p, { now }).live)
    .map(p => ({ id: p.id, from: parseSpot(p.from), to: parseSpot(p.to),
                 cost: Number.isFinite(Number(p.cost)) ? Number(p.cost) : PORTAL_HOP_COST }));
}

// ------------------------------------------------------------------ the planner

export function portalHop(p, names = {}) {
  return {
    from: p.from.room, to: p.to.room, kind: 'portal', portal_id: p.id,
    from_name: names[p.from.room] ?? null, to_name: names[p.to.room] ?? null,
    stand_on: { col: p.from.col, row: p.from.row },
    arrive: p.to.row != null ? { col: p.to.col, row: p.to.row } : null,
    how: `step onto the shadow-rift portal at r${p.from.row}c${p.from.col} (live player portal ${p.id}) — ` +
         `it puts you in room ${p.to.room}${p.to.row != null ? ` at r${p.to.row}c${p.to.col}` : ''}`,
  };
}

// SPLICE LIVE PORTALS INTO A WALKING ROUTE, WITHOUT TOUCHING THE WALKING ROUTER.
//
// `findPath` is the most load-bearing function in the repository, cached per map and recursive in
// half a dozen places; threading a dynamic edge through it would invalidate every cache it has.
// Portals are few (one per casting room, a handful in the world), so this plans OVER them instead:
// a Dijkstra whose nodes are "the start" and "just came out of portal i", whose edge costs are
// ordinary walking routes (each one a plain findPath answer, with every guarantee it carries), and
// whose portal legs cost `cost` hops. With no live portal this does nothing at all.
//
//   start(b)   -> the walking route from where the body stands to room b (the caller's own, live)
//   onFoot(a,b)-> the walking route from room a to room b (a plain graph answer)
//   direct     -> start(to), already computed by the caller
// Returns null when walking is as good, else { found, hops, via_portals, cost, walk_cost }.
export function planWithPortals({ from, to, portals, start, onFoot, direct = null, names = {} }) {
  from = Number(from); to = Number(to);
  if (!portals?.length || from === to) return null;
  const memo = new Map();
  const leg = (a, b, fromStart) => {
    if (a === b) return { found: true, hops: [] };
    const k = `${fromStart ? 'S' : a}>${b}`;
    if (!memo.has(k)) memo.set(k, (fromStart ? start(b) : onFoot(a, b)) ?? { found: false });
    return memo.get(k);
  };
  const dcost = direct?.found ? direct.hops.length : Infinity;
  // node -1 = start; node i = standing at portals[i].to
  const dist = new Map([[-1, 0]]), prev = new Map(), done = new Set();
  let best = { cost: Infinity, node: null };
  for (;;) {
    let u = null, du = Infinity;
    for (const [n, d] of dist) if (!done.has(n) && d < du) { u = n; du = d; }
    if (u == null || du >= Math.min(best.cost, dcost)) break;
    done.add(u);
    const at = u === -1 ? from : portals[u].to.room;
    if (u !== -1) {
      const tail = leg(at, to, false);
      if (tail.found && du + tail.hops.length < best.cost) best = { cost: du + tail.hops.length, node: u };
    }
    portals.forEach((p, i) => {
      if (done.has(i) || i === u) return;
      const l = leg(at, p.from.room, u === -1);
      if (!l.found) return;
      const d = du + l.hops.length + (Number.isFinite(p.cost) ? p.cost : PORTAL_HOP_COST);
      if (d < (dist.get(i) ?? Infinity)) { dist.set(i, d); prev.set(i, u); }
    });
  }
  if (best.node == null || !(best.cost < dcost)) return null;
  const chain = [];
  for (let n = best.node; n !== -1; n = prev.get(n)) chain.unshift(n);
  const hops = [];
  let at = from, fromStart = true;
  for (const i of chain) {
    const p = portals[i];
    hops.push(...leg(at, p.from.room, fromStart).hops, portalHop(p, names));
    at = p.to.room; fromStart = false;
  }
  hops.push(...leg(at, to, false).hops);
  return { found: true, hops, via_portals: chain.map(i => portals[i].id), cost: best.cost,
           walk_cost: Number.isFinite(dcost) ? dcost : null };
}

// ------------------------------------------------------------------ the crossing

const sleep = t => new Promise(r => setTimeout(r, t));

// Is there a teleporter on (or, for an imprecise registration, beside) the registered square?
// Objects are runtime perception: the flag is certain, the id is a temporary handle.
export function findPortalObject(objects, spot, { isTeleporter, within = 1 } = {}) {
  let best = null;
  for (const o of objects ?? []) {
    if (!isTeleporter(o.flags ?? 0)) continue;
    const d = Math.max(Math.abs(o.row - spot.row), Math.abs(o.col - spot.col));
    if (d > within) continue;
    if (!best || d < best.d) best = { o, d };
  }
  return best?.o ?? null;
}

// THE CROSSING STEP. `session` is a Session (m59-game.mjs); `deps` is the test seam.
//   -> { applied, id, kind:'portal', crossed, fallback, cancelled, reason, detail }
export async function crossPortal(session, entry, {
  isInterrupted = () => false, deadline = Date.now() + 120_000, movementGeneration, controlToken,
  file = PORTALS_FILE, now = Date.now, by = null, deps = {},
} = {}) {
  const base = { applied: true, id: entry.id, kind: 'portal' };
  const tele = deps.isTeleporter ?? (await import('./m59-parse.mjs')).isTeleporter;
  const record = deps.record ?? {
    failed: (why) => { try { markPortalFailed(entry.id, why, { file, by }); } catch { /* the session's own memory still holds it */ } },
    seen: () => { try { touchPortal(entry.id, { file, by }); } catch { /* best effort */ } },
  };
  const c = typeof session.need === 'function' ? session.need() : session.client;
  const roomNum = () => num(session.world?.room?.num);
  const src = parseSpot(entry.from), dst = parseSpot(entry.to);
  const fail = (reason, detail = null, { mark = true } = {}) => {
    if (mark) record.failed(reason);
    return { ...base, crossed: false, fallback: true, cancelled: !!isInterrupted(), reason, detail };
  };
  const here = roomNum();
  if (here !== src.room) return fail(`not in the portal's room (in ${here}, portal is in ${src.room})`, null, { mark: false });

  // 1. Is it there? Refresh the room first: an object list from before we arrived says nothing.
  if (session.pacer && typeof c.roomContents === 'function') {
    await session.pacer.submit('read', () => c.roomContents()).catch(() => null);
    await c.waitFor?.({ kinds: ['room-contents'], timeoutMs: 2500 }).catch(() => null);
  }
  const objects = () => [...(c.room?.objects?.values?.() ?? [])].filter(o => o.id !== c.selfId);
  const obj = findPortalObject(objects(), src, { isTeleporter: tele });
  if (!obj) return fail(`no portal seen at r${src.row}c${src.col} in room ${src.room} — it has closed, or the registry square is wrong`);

  // 2. Stand next to it. Stepping onto it IS the crossing, so the approach is its own walk.
  const walkOpts = { movementGeneration, controlToken };
  const spot = session.world?.approachSquare?.(obj.col, obj.row);
  if (spot && spot.steps > 0) {
    await session.walkTo(spot.col, spot.row, { maxSteps: Math.max(40, spot.steps * 3), ...walkOpts }).catch(e => ({ arrived: false, reason: e.message }));
    if (isInterrupted()) return { ...base, crossed: false, fallback: false, cancelled: true, reason: 'cancelled' };
    if (roomNum() !== src.room) return fail(`left room ${src.room} while walking to the portal (now ${roomNum()})`, null, { mark: false });
  }

  // 3. Step on, and read the room back. Up to three steps: a body already on the square is not
  //    teleported until it moves onto it again, and one silence is not an answer.
  const steps = [];
  for (let attempt = 0; attempt < 3 && now() < deadline; attempt++) {
    const before = c.evSeq;
    const me = c.self;
    if (me && me.row === obj.row && me.col === obj.col && spot)
      await session.walkTo(spot.col, spot.row, { maxSteps: 10, ...walkOpts }).catch(() => null);
    let move;
    if (typeof session.stepFine === 'function' && Number.isFinite(obj.x) && Number.isFinite(obj.y))
      move = await session.stepFine(obj.x, obj.y, walkOpts).catch(e => ({ moved: false, reason: e.message }));
    else
      move = await session.walkTo(obj.col, obj.row, { maxSteps: 20, doors: false, ...walkOpts }).catch(e => ({ arrived: false, reason: e.message }));
    await c.waitFor?.({ since: before, kinds: ['room-entered'], timeoutMs: deps.enterWaitMs ?? 3000 }).catch(() => null);
    const after = roomNum();
    steps.push({ attempt, room: after, move: move && { moved: move.moved ?? move.arrived ?? null, reason: move.reason ?? null } });
    if (after === dst.room) {
      record.seen();
      // GET OFF THE LANDING SQUARE. The portal places with viMaxDistance = 0: a body left standing
      // on the bind spot makes every following crossing fail without a word.
      let stepped = null;
      if (dst.row != null && session.world?.approachSquare) {
        const off = session.world.approachSquare(dst.col, dst.row);
        const self = c.self;
        if (off && self && self.row === dst.row && self.col === dst.col)
          stepped = await session.walkTo(off.col, off.row, { maxSteps: 10, ...walkOpts }).catch(() => null);
      }
      return { ...base, crossed: true, fallback: false, cancelled: false, reason: null,
               detail: { steps, portal_object: { col: obj.col, row: obj.row }, stepped_off_landing: !!stepped?.arrived } };
    }
    if (after != null && after !== src.room)
      return fail(`stepped on the portal and landed in room ${after}, not ${dst.room} — the registry names the wrong destination`, { steps });
    if (isInterrupted()) return { ...base, crossed: false, fallback: false, cancelled: true, reason: 'cancelled', detail: { steps } };
    await sleep(deps.retryMs ?? 1000);
  }
  // Still here. Was it ever there? Re-look once: if it vanished while we stood beside it, say so.
  const still = findPortalObject(objects(), src, { isTeleporter: tele });
  return fail(still
    ? `stepped onto the portal at r${obj.row}c${obj.col} ${steps.length} time(s) and stayed in room ${src.room}`
    : `the portal at r${obj.row}c${obj.col} disappeared while we were crossing`, { steps });
}

// ------------------------------------------------------------------ CLI

async function brokerCall(name, args) {
  const port = Number(process.env.M59_BROKER_PORT) || 8899;
  const res = await fetch(`http://127.0.0.1:${port}/`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = JSON.parse(await res.text());
  const text = body?.result?.content?.[0]?.text ?? '';
  if (body?.result?.isError) throw Error(text || 'tool error');
  try { return JSON.parse(text); } catch { return { text }; }
}

// For `refresh`: one holder's look of its room -> did it see the portal on its square?
export function observeFromLook(entry, look, { isTeleporter }) {
  const src = parseSpot(entry.from);
  const room = num(look?.room?.num ?? look?.room_num ?? look?.room);
  if (room !== src.room) return { present: false, why: `holder is in room ${room ?? '?'}, not ${src.room}` };
  const objs = (look?.objects ?? []).map(o => ({ ...o, flags: o.flags ?? (o.teleporter ? 'T' : 0) }));
  const tele = f => f === 'T' || isTeleporter(f);
  const hit = findPortalObject(objs, src, { isTeleporter: tele })
    ?? (look?.objects ?? []).find(o => /portal/i.test(String(o?.name ?? '')) &&
         Math.max(Math.abs(o.row - src.row), Math.abs(o.col - src.col)) <= 1);
  return hit ? { present: true, at: { row: hit.row, col: hit.col } } : { present: false, why: `no portal at r${src.row}c${src.col}` };
}

async function refreshOnce({ file }) {
  const { isTeleporter } = await import('./m59-parse.mjs');
  let doc; try { doc = loadPortals(file); } catch (e) { console.error(e.message); return; }
  for (const e of doc.portals.filter(p => !p.closed_at)) {
    let verdict = null;
    for (const h of e.holders ?? []) {
      const look = await brokerCall('look', { agent: h }).catch(err => ({ error: err.message }));
      if (look?.error) { verdict ??= { present: false, why: `${h}: ${look.error}`, unread: true }; continue; }
      verdict = { ...observeFromLook(e, look, { isTeleporter }), by: h };
      if (verdict.present) break;
    }
    if (verdict?.present) { touchPortal(e.id, { file, by: verdict.by }); console.log(`${e.id}: seen open by ${verdict.by}`); }
    else if (verdict && !verdict.unread) { markPortalFailed(e.id, verdict.why, { file, by: verdict.by }); console.log(`${e.id}: NOT seen — ${verdict.why}`); }
    else console.log(`${e.id}: not checked — ${verdict?.why ?? 'no holders named'} (left as it was)`);
  }
}

function printList(file) {
  let doc; try { doc = loadPortals(file); } catch (e) { console.error(e.message); process.exit(1); }
  if (!doc.portals.length) { console.log(`no portals registered (${file})`); return; }
  for (const p of doc.portals) {
    const l = portalLiveness(p);
    console.log(`${l.live ? 'LIVE ' : 'stale'}  ${p.id.padEnd(16)} ${spotText(parseSpot(p.from)).padEnd(14)} -> ${spotText(parseSpot(p.to)).padEnd(14)} ` +
                `holders ${(p.holders ?? []).join(',') || '-'}  ${l.why}`);
  }
}

if (import.meta.filename === process.argv[1]) {
  const argv = process.argv.slice(2);
  const flag = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  const file = flag('--file', PORTALS_FILE);
  const [cmd, ...rest] = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
  const holders = flag('--holders') ? flag('--holders').split(',').map(s => s.trim()).filter(Boolean) : null;
  try {
    if (!cmd || cmd === 'list') printList(file);
    else if (cmd === 'add') {
      const ttlH = flag('--ttl-hours');
      const e = upsertPortal({ id: flag('--id'), from: flag('--from'), to: flag('--to'), holders: holders ?? [],
        ttl_ms: ttlH != null ? Number(ttlH) * 3_600_000 : undefined, cost: flag('--cost') ?? undefined,
        note: flag('--note'), source: 'cli' }, { file });
      console.log(`registered ${e.id}: ${spotText(e.from)} -> ${spotText(e.to)} (${portalLiveness(e).why})`);
    } else if (cmd === 'touch') {
      const p = touchPortal(rest[0], { file, holders }); console.log(p ? `${p.id}: seen now` : `no entry ${rest[0]}`); if (!p) process.exit(1);
    } else if (cmd === 'close') {
      const p = closePortal(rest[0], { file, why: flag('--why') }); console.log(p ? `${p.id}: closed` : `no entry ${rest[0]}`); if (!p) process.exit(1);
    } else if (cmd === 'remove') {
      const ok = removePortal(rest[0], { file }); console.log(ok ? `${rest[0]}: removed` : `no entry ${rest[0]}`); if (!ok) process.exit(1);
    } else if (cmd === 'refresh') {
      const every = Number(flag('--watch'));
      do { await refreshOnce({ file }); if (every > 0) await sleep(every * 1000); } while (every > 0);
    } else if (cmd === 'path') {
      const { loadMap, movementMapFile, findPath } = await import('./m59-map.mjs');
      const map = loadMap(movementMapFile());
      const a = Number(rest[0]), b = Number(rest[1]);
      const plain = (x, y) => findPath(map, x, y);
      const direct = plain(a, b);
      const names = Object.fromEntries(Object.values(map.rooms).map(r => [r.num, r.name]));
      const via = planWithPortals({ from: a, to: b, portals: livePortals({ file }), start: y => plain(a, y), onFoot: plain, direct, names });
      const r = via ?? direct;
      if (!r.found) { console.log(r.reason ?? 'no route'); process.exit(1); }
      console.log(`${a} -> ${b}: ${r.hops.length} hop(s)${via ? ` via portal ${via.via_portals.join(', ')} (walking: ${via.walk_cost ?? 'no route'})` : ' on foot'}`);
      for (const h of r.hops) console.log(`  ${String(h.kind).padEnd(7)} ${h.from} -> ${h.to}  ${h.how ?? ''}`);
    } else { console.error('usage: m59-portals.mjs [list|add|touch|close|remove|refresh|path] — see the header'); process.exit(1); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
