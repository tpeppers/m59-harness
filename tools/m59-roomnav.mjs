// ROOM NAVIGATION — the per-room CONNECTOR GRAPH, read and planned on. The runtime half.
//
//   import { loadRoomNav, roomNavNeeded, planRoomNav } from './m59-roomnav.mjs';
//
// A ROOM NUMBER IS NOT ONE CONNECTED FLOOR. Castle Victoria (38) is a hall and four chambers
// joined ONLY by eight `go` exits that lead back into room 38; its upstairs (39) is two halves
// joined only by walking down to 38 and up the other staircase. A move order to a square in
// another part of the room used to get a collision-free plan through the wall, because nothing
// between "walk" and "travel" knew the room had parts.
//
// tools/m59-roomnav-bake.mjs works the parts out offline from the baked footing graph and
// writes substrate/m59-roomnav.json. This module reads ONLY that file — never the 6 MB footing
// table, which is +28 MB of heap per keeper process to parse — lazily, once, in a few ms, and
// answers one question with no geometry at all: from this square to that one, is it a walk, a
// chain of connectors, or nothing we know of?
//
//   component   a strongly connected piece of floor (labels, 0 = the biggest)
//   adj         DIRECTED plain-walk steps between components: a raised chamber can be stepped
//               off and not onto, so reach is a closure over these, never "same label"
//   door        a `go` exit whose destination is this room: stand on the trigger square, go,
//               land near the arrive square
//   bridge      leave by a `go` exit to another room and come straight back by one of ITS exits
//               that lands in a different part of this one
//
//   live        the components a body can actually be in: everything reachable from where
//               another room's exits set bodies down. A wall top is "floor" to the footing
//               bake and nobody stands on one — see AN AMBIGUOUS POSE below
//
// WHY NOT THE STEP MASK. It joins squares through walls wherever a stand point sits on a wall
// line: in 38 it walks chamber B -> D and C -> E, and 756 squares of "hall" against 507 real.
// The footing graph matched an exact body-sized flood in 38 and 39, so it is the oracle.
//
// WHAT THIS DOES NOT KNOW, AND SAYS SO. Operable (moving-sector) doors are not edges here, so a
// room that has them is flagged `moving` and this never answers 'none' in it. Untimed falls and
// declared fall-jumps are `soft` edges: never used to prefer a plan, always used before saying
// 'none'. Edge exits (walk off the room's edge and back) are not bridges in this version.
// 'none' therefore means "components known, no chain of the connectors written down here" —
// name the missing affordance, do not call the square unreachable.
//
// COORDINATES. Squares are named 1-based {row, col}. `from.x/from.y` are KOD/protocol fine
// units (64 a square, as the live pose carries them). See docs/m59-coordinates.md.

import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protocolToClient } from './m59-roo.mjs';
import { finePath, pointOfSquare, boundsAround } from './m59-finepath.mjs';
import { sameRoomDoorPlan, sameRoomIslandBridgePlan } from './m59-world.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOM_NAV_FILE = join(HERE, '..', 'substrate', 'm59-roomnav.json');
export const ROOM_NAV_FORMAT = 'm59-roomnav/1';
// Bump whenever what a label, an adjacency or a connector MEANS changes. A book of another
// version is stale wholesale, exactly as a fine-nav table of another version is refused.
export const ROOM_NAV_VERSION = 1;
// The one fine proof a planning call may make (an ambiguous pose), sized like
// sameRoomDoorPlan's own leg proof so the two cost the same on a keeper loop.
const PROOF_NODES = 4000;
const PROOF_MARGIN = 4;

// ------------------------------------------------------------------------------- the pin

/**
 * The identity of the map's `go` exits. `geometryManifestSha256` covers the .roo geometry and
 * nothing else, but half of this artifact is derived from exits: a kod update that moves or
 * adds a door leaves the geometry pin untouched and every connector here wrong.
 */
export function goExitsDigest(map) {
  const rows = [];
  for (const key of Object.keys(map?.rooms ?? {}).sort((a, b) => Number(a) - Number(b))) {
    const exits = (map.rooms[key].goExits ?? []).map(e =>
      [e.row ?? null, e.col ?? null, e.to ?? null, e.locked ? 1 : 0, e.arriveRow ?? null, e.arriveCol ?? null]);
    if (exits.length) rows.push([Number(key), exits]);
  }
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

// ------------------------------------------------------------------------------- loading

const BOOKS = new Map();          // resolved path -> book | null

/**
 * Make a parsed (or freshly baked) artifact object a book: check its format, hang the lazy
 * per-room decode on it. The baker and the tests use this to plan on a bake that was never
 * written to disk.
 */
export function roomNavBookFrom(book, path = null) {
  if (!book || typeof book !== 'object' || typeof book.rooms !== 'object' || !book.rooms)
    book = { format: null, version: null, rooms: {}, stale: true, why: 'not a room-nav book' };
  else {
    book.stale = false; book.why = null;
    if (book.format !== ROOM_NAV_FORMAT || book.version !== ROOM_NAV_VERSION) {
      book.stale = true;
      book.why = `room-nav book is ${book.format} v${book.version}; this build reads ${ROOM_NAV_FORMAT} v${ROOM_NAV_VERSION} — rebake`;
    }
  }
  book.path = path;
  Object.defineProperty(book, '_rooms', { value: new Map(), enumerable: false });
  Object.defineProperty(book, '_fits', { value: new WeakMap(), enumerable: false });
  return book;
}

/**
 * Read the artifact. A cached singleton per path; `null` when the file is absent. A book whose
 * format or map pin does not match is still returned — with `stale: true` and a `why` — and
 * is never planned on: planRoomNav falls back to the fine proofs instead.
 *
 * @param {{path?: string, mapManifest?: string}} [opts]  mapManifest = map.geometryManifestSha256
 * @returns {object|null}
 */
export function loadRoomNav({ path = ROOM_NAV_FILE, mapManifest = null } = {}) {
  const file = resolve(path);
  let book = BOOKS.get(file);
  if (book === undefined) {
    book = null;
    if (existsSync(file)) {
      let parsed = null, unreadable = null;
      try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { unreadable = err.message; }
      book = roomNavBookFrom(parsed, file);
      // A file that will not parse is not an empty file, and it is not an absent one.
      if (unreadable) book.why = `room-nav book unreadable: ${unreadable}`;
    }
    BOOKS.set(file, book);
  }
  if (book && !book.stale && mapManifest && book.geometryManifestSha256 !== mapManifest) {
    book.stale = true;
    book.why = 'room-nav book was baked from different geometry — rebake (node tools/m59-roomnav-bake.mjs)';
  }
  return book;
}

/** Drop the cached book for a path (all of them with no argument). For tests and a rebake. */
export function forgetRoomNav(path = null) {
  if (path == null) BOOKS.clear(); else BOOKS.delete(resolve(path));
}

/**
 * May this book be planned on for this map? The geometry pin is a string compare per call; the
 * `go`-exit pin is hashed once per (book, map) — about a millisecond — and remembered.
 */
function bookFits(book, map) {
  if (!book || book.stale || !book.rooms) return false;
  if (!map || typeof map !== 'object') return true;         // nothing to hold it against
  let fit = book._fits?.get(map);
  if (fit === undefined) {
    fit = (!map.geometryManifestSha256 || book.geometryManifestSha256 === map.geometryManifestSha256)
      && (!book.goExitsSha256 || book.goExitsSha256 === goExitsDigest(map));
    book._fits?.set(map, fit);
  }
  return fit;
}

/**
 * Does this room need connector planning at all? True only for rooms present in the artifact —
 * every other room is one floor as far as any connector goes, and a walk is a walk.
 * A missing book answers false: it knows of no such room, which is not the same as there
 * being none, so call planRoomNav anyway when the fine-proof fallback is wanted.
 */
export function roomNavNeeded(book, roomNum) {
  return !!(book && book.rooms && book.rooms[roomNum] != null);
}

// ------------------------------------------------------------------------------- decoding

const cheb = (a, b) => Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));

/** One reach relation over a room's components: closures cached per label. */
function relation(n, pairs) {
  const out = Array.from({ length: n }, () => []);
  for (let i = 0; i + 1 < pairs.length; i += 2) out[pairs[i]].push(pairs[i + 1]);
  const cache = new Array(n).fill(null);
  const closure = label => {
    let seen = cache[label];
    if (seen) return seen;
    seen = cache[label] = new Uint8Array(n);
    seen[label] = 1;
    const queue = [label];
    for (let i = 0; i < queue.length; i++) for (const w of out[queue[i]]) if (!seen[w]) { seen[w] = 1; queue.push(w); }
    return seen;
  };
  const union = labels => {
    if (labels.length === 1) return closure(labels[0]);
    const all = new Uint8Array(n);
    for (const l of labels) { const c = closure(l); for (let i = 0; i < n; i++) if (c[i]) all[i] = 1; }
    return all;
  };
  return { closure, union, landing: [] };
}

/** The decoded, query-shaped room. Built on first use and kept. */
function roomOf(book, roomNum) {
  const key = String(roomNum);
  let R = book._rooms.get(key);
  if (R !== undefined) return R;
  const raw = book.rooms[key];
  if (!raw) { book._rooms.set(key, null); return null; }
  const n = raw.n, cells = raw.rows * raw.cols;
  const grid = new Int16Array(cells).fill(-1);
  for (let i = 0, at = 0; i + 1 < raw.grid.length; i += 2) {
    const v = raw.grid[i], run = raw.grid[i + 1];
    if (v !== -1) grid.fill(v, at, at + run);
    at += run;
  }
  const single = Array.from({ length: n }, (_, i) => [i]);
  const multi = raw.multi ?? [];
  const labelsAt = (row, col) => {
    if (!(row >= 1 && row <= raw.rows && col >= 1 && col <= raw.cols)) return null;
    const v = grid[(row - 1) * raw.cols + (col - 1)];
    return v < 0 ? null : v < n ? single[v] : multi[v - n];
  };
  // WHERE A BODY STANDING ON A SQUARE IS. A square a wall runs through carries a label per
  // side, and in a castle one of them is very often the WALL TOP: body-clear floor nobody can
  // walk onto, from which the footing graph steps down into the rooms on BOTH sides. Planning
  // from it answers "walk" through the wall. Measured in room 38: 163 of 1106 labelled squares
  // are multi-label and nearly all pair the hall or a chamber with such a ledge. So a pose is
  // read against the LIVE labels first — the components reachable from where bodies arrive —
  // and only a square with two live sides is genuinely ambiguous.
  const live = new Uint8Array(n);
  for (const l of raw.live ?? []) live[l] = 1;
  const multiLive = multi.map(labels => { const kept = labels.filter(l => live[l]); return kept.length ? kept : labels; });
  const standingAt = (row, col) => {
    if (!(row >= 1 && row <= raw.rows && col >= 1 && col <= raw.cols)) return null;
    const v = grid[(row - 1) * raw.cols + (col - 1)];
    return v < 0 ? null : v < n ? single[v] : multiLive[v - n];
  };
  // Connectors as search nodes: every door, then every bridge. `trig` is where the body has to
  // be able to walk to; `land` is where it can walk from afterwards (a union: a body put on a
  // line can step into more than one footing).
  const conns = [];
  for (const d of raw.doors ?? [])
    conns.push({ kind: 'door', row: d.row, col: d.col, arriveRow: d.arriveRow, arriveCol: d.arriveCol,
                 key: `${d.row},${d.col}`, trig: labelsAt(d.row, d.col) ?? [], land: d.land,
                 pos: { row: d.arriveRow, col: d.arriveCol } });
  for (const b of raw.bridges ?? [])
    conns.push({ kind: 'bridge', via: b.via, viaName: b.viaName ?? null, land: b.land,
                 leave: b.leave.map(([row, col]) => ({ row, col, key: `${row},${col}`, trig: labelsAt(row, col) ?? [] })),
                 back: b.back.map(([row, col, arriveRow, arriveCol]) => ({ row, col, arriveRow, arriveCol })),
                 pos: { row: b.back[0][2], col: b.back[0][3] } });
  const strict = relation(n, raw.adj ?? []);
  const loose = raw.soft?.length ? relation(n, [...(raw.adj ?? []), ...raw.soft]) : null;
  for (const rel of [strict, loose]) if (rel) rel.landing = conns.map(c => rel.union(c.land));
  R = { num: Number(roomNum), raw, n, grid, labelsAt, standingAt, live, conns, strict, loose, moving: !!raw.moving };
  book._rooms.set(key, R);
  return R;
}

// ------------------------------------------------------------------------------- the search

const touches = (reach, labels) => { for (const l of labels) if (reach[l]) return true; return false; };

/**
 * Fewest connectors from one start label to any target label, on one reach relation.
 * Cost is (connectors, bridges, squares walked between them), compared in that order: a door
 * beats a bridge at equal count because a bridge leaves the room, and among equals the nearest
 * trigger wins so the answer does not depend on the order doors were declared in.
 */
function search(R, rel, startLabel, targets, from, f) {
  const reach0 = rel.closure(startLabel);
  if (touches(reach0, targets)) return { n: 0 };
  const C = R.conns, N = C.length;
  const run = allowAll => {
    const cnt = new Int32Array(N).fill(1 << 30), br = new Int32Array(N), dist = new Float64Array(N);
    const prev = new Int32Array(N).fill(-2), done = new Uint8Array(N), leave = new Array(N).fill(null);
    let blocked = false;
    const relax = (u, reach, pos, c, b, d) => {
      for (let v = 0; v < N; v++) {
        if (done[v]) continue;
        const k = C[v];
        let dd, usable = null;
        if (k.kind === 'door') {
          if (f.avoid?.has(k.key) || !touches(reach, k.trig)) continue;
          dd = cheb(pos, k);
        } else {
          usable = k.leave.filter(l => !f.avoid?.has(l.key) && touches(reach, l.trig));
          if (!usable.length) continue;
          if (!allowAll && !f.bridgeOk(k.via)) { blocked = true; continue; }
          usable.sort((p, q) => cheb(pos, p) - cheb(pos, q) || p.row - q.row || p.col - q.col);
          dd = cheb(pos, usable[0]);
        }
        const nc = c + 1, nb = b + (k.kind === 'bridge' ? 1 : 0), nd = d + dd;
        if (nc < cnt[v] || (nc === cnt[v] && (nb < br[v] || (nb === br[v] && nd < dist[v])))) {
          cnt[v] = nc; br[v] = nb; dist[v] = nd; prev[v] = u; leave[v] = usable;
        }
      }
    };
    relax(-1, reach0, from, 0, 0, 0);
    for (;;) {
      let u = -1;
      for (let v = 0; v < N; v++) {
        if (done[v] || prev[v] === -2) continue;
        if (u < 0 || cnt[v] < cnt[u] || (cnt[v] === cnt[u] && (br[v] < br[u] || (br[v] === br[u] && dist[v] < dist[u])))) u = v;
      }
      if (u < 0) return { chain: null, blocked };
      done[u] = 1;
      if (touches(rel.landing[u], targets)) {
        const chain = [];
        for (let at = u; at >= 0; at = prev[at]) chain.unshift({ conn: C[at], leave: leave[at] });
        return { chain, blocked };
      }
      if (cnt[u] < f.max) relax(u, rel.landing[u], C[u].pos, cnt[u], br[u], dist[u]);
    }
  };
  const got = run(false);
  if (got.chain) return { n: got.chain.length, chain: got.chain };
  if (got.blocked) {
    // A chain exists only through a bridge the caller forbade. Say which room, so the refusal
    // names the affordance instead of reading as a wall.
    const any = run(true);
    const first = any.chain?.find(s => s.conn.kind === 'bridge' && !f.bridgeOk(s.conn.via));
    if (first) return { n: Infinity, reason: 'bridge_not_permitted', viaRoom: first.conn.via };
  }
  return { n: Infinity, reason: 'no_connector_route' };
}

/** One start label's answer: the proved relation first, the soft one before any 'none'. */
function solve(R, startLabel, targets, from, f) {
  let got = search(R, R.strict, startLabel, targets, from, f);
  if (got.n === Infinity && R.loose) {
    const soft = search(R, R.loose, startLabel, targets, from, f);
    if (soft.n !== Infinity || soft.reason === 'bridge_not_permitted') got = soft;
  }
  // An operable door is not an edge in this graph. Where the room has moving sectors a
  // missing chain is "cannot tell", and the caller walks as it does today.
  if (got.n === Infinity && R.moving) got = { n: 0 };
  return got;
}

function legsOf(R, chain, map) {
  return chain.map(({ conn: k, leave }) => k.kind === 'door'
    ? { kind: 'door', door: { row: k.row, col: k.col, arriveRow: k.arriveRow, arriveCol: k.arriveCol, to: R.num } }
    : { kind: 'bridge', viaRoom: k.via, viaName: map?.rooms?.[k.via]?.name ?? k.viaName ?? null,
        leave: leave.map(l => ({ row: l.row, col: l.col, to: k.via })),
        back: k.back.map(b => ({ row: b.row, col: b.col, to: R.num, arriveRow: b.arriveRow, arriveCol: b.arriveCol })) });
}

const resultOf = (R, got, map) => got.n === 0 ? { verdict: 'walk', source: 'roomnav' }
  : got.chain ? { verdict: 'connectors', source: 'roomnav', legs: legsOf(R, got.chain, map) }
  : { verdict: 'none', source: 'roomnav', reason: got.reason, ...(got.viaRoom != null ? { viaRoom: got.viaRoom } : {}) };

/** Where a candidate answer first sends the body: its first trigger square, or the target. */
function firstSquare(got, target) {
  if (!got.chain) return got.n === 0 ? { row: target.row, col: target.col } : null;
  const head = got.chain[0];
  return head.conn.kind === 'door' ? { row: head.conn.row, col: head.conn.col }
                                   : { row: head.leave[0].row, col: head.leave[0].col };
}

/**
 * ONE bounded fine proof from the live point to a square. true / false / null — null when the
 * question could not be asked or the search ran out of budget, which is not a "no".
 */
function proves(geo, from, sq) {
  if (!geo?.collisionReady || !Number.isFinite(from.x) || !Number.isFinite(from.y) || !sq) return null;
  const origin = { x: protocolToClient(from.x), y: protocolToClient(from.y) };
  const got = finePath(geo, origin, pointOfSquare(geo, sq.row, sq.col),
    { bounds: boundsAround([from, sq], PROOF_MARGIN), maxNodes: PROOF_NODES, goalSquare: sq });
  return got.found ? true : got.reason === 'no fine route' ? false : null;
}

// ------------------------------------------------------------------------------- the fallback

/**
 * No usable book, or a square the book has no label for: the proofs that existed before it.
 * Never 'none' for want of a proof — absence of a proof is not proof of absence — with one
 * exception that IS a proof: a bridge plan that exists and that the caller forbade.
 */
function fineProof(map, roomNum, geo, from, target, f) {
  const WALK = { verdict: 'walk', source: 'fine-proof' };
  if (!geo || !map) return WALK;
  const doors = sameRoomDoorPlan(map, roomNum, geo, from, [target], { maxDoors: f.max });
  if (doors) {
    if (!doors.doors.length) return WALK;
    if (!doors.doors.some(d => f.avoid?.has(`${d.row},${d.col}`)))
      return { verdict: 'connectors', source: 'fine-proof',
               legs: doors.doors.map(d => ({ kind: 'door',
                 door: { row: d.row, col: d.col, arriveRow: d.arriveRow, arriveCol: d.arriveCol, to: Number(d.to) } })) };
  }
  const bridge = sameRoomIslandBridgePlan(map, roomNum, geo, from, target);
  if (!bridge) return WALK;
  if (!f.bridgeOk(bridge.viaRoom))
    return { verdict: 'none', source: 'fine-proof', reason: 'bridge_not_permitted', viaRoom: bridge.viaRoom };
  const leave = bridge.leaveDoors.filter(d => !f.avoid?.has(`${d.row},${d.col}`));
  if (!leave.length) return WALK;
  return { verdict: 'connectors', source: 'fine-proof',
           legs: [{ kind: 'bridge', viaRoom: bridge.viaRoom, viaName: bridge.viaName ?? null, leave, back: bridge.returnDoors }] };
}

// ------------------------------------------------------------------------------- the planner

/**
 * From this square to that one, inside one room: a walk, a chain of connectors, or none.
 *
 * @param {object} map       the loaded map (pins the book; names the bridge room)
 * @param {number} roomNum
 * @param {object|null} geo  room geometry as the mover enforces it; touched ONLY for the one
 *                           ambiguous-pose proof and for the fine-proof fallback
 * @param {{row:number,col:number,x?:number,y?:number}} from   x,y in KOD fine units when live
 * @param {{row:number,col:number}} target
 * @param {{book?:object|null, allowBridge?:boolean, roomPermitted?:((roomNum:number)=>boolean)|null,
 *          maxConnectors?:number, avoidDoors?:Set<string>|null}} [opts]
 *        avoidDoors names trigger squares OF THIS ROOM ('row,col'): internal doors and the
 *        leaving doors of a bridge.
 * @returns {{verdict:'walk',source:string}
 *          |{verdict:'connectors',source:string,legs:object[]}
 *          |{verdict:'none',source:string,reason:string,viaRoom?:number}}
 */
export function planRoomNav(map, roomNum, geo, from, target, opts = {}) {
  const { allowBridge = true, roomPermitted = null, maxConnectors = 4, avoidDoors = null } = opts;
  const book = opts.book !== undefined ? opts.book : loadRoomNav();
  const permitted = new Map();
  const f = {
    max: maxConnectors, avoid: avoidDoors?.size ? avoidDoors : null,
    bridgeOk: via => {
      if (!allowBridge) return false;
      if (typeof roomPermitted !== 'function') return true;
      if (!permitted.has(via)) permitted.set(via, !!roomPermitted(via));
      return permitted.get(via);
    },
  };
  const named = p => p && Number.isFinite(p.row) && Number.isFinite(p.col);
  if (!named(from) || !named(target)) return { verdict: 'walk', source: 'fine-proof' };
  if (!bookFits(book, map)) return fineProof(map, roomNum, geo, from, target, f);
  const R = roomOf(book, roomNum);
  if (!R) return { verdict: 'walk', source: 'roomnav' };          // one floor: nothing to plan
  const starts = R.standingAt(from.row, from.col), targets = R.labelsAt(target.row, target.col);
  if (!starts || !targets) return fineProof(map, roomNum, geo, from, target, f);
  if (starts.length === 1) return resultOf(R, solve(R, starts[0], targets, from, f), map);

  // AN AMBIGUOUS POSE. The square holds footings in more than one LIVE component (a wall
  // runs through it and bodies stand on both sides) and a square cannot say which side this
  // one is on. Shortest chain first; when the answers differ and the live point is known,
  // ONE fine proof decides between them.
  const cands = starts.map(label => solve(R, label, targets, from, f)).sort((a, b) => (a.n === b.n ? 0 : a.n < b.n ? -1 : 1));
  const best = cands[0];
  const sig = g => { const s = firstSquare(g, target); return s ? `${g.n}@${s.row},${s.col}` : `none:${g.reason}`; };
  const other = cands.find(c => sig(c) !== sig(best));
  if (!other) return resultOf(R, best, map);
  return resultOf(R, proves(geo, from, firstSquare(best, target)) === false ? other : best, map);
}

// ------------------------------------------------------------------------------- for tools and tests

/**
 * The connectors of a room as the artifact holds them, with the component labels each joins.
 * @returns {{doors:object[], bridges:object[]}}  empty lists for a room that needs none
 */
export function connectorsOf(book, roomNum) {
  const R = book?.rooms?.[roomNum] != null ? roomOf(book, roomNum) : null;
  if (!R) return { doors: [], bridges: [] };
  return {
    doors: R.conns.filter(c => c.kind === 'door').map(c => ({
      row: c.row, col: c.col, arriveRow: c.arriveRow, arriveCol: c.arriveCol, to: R.num,
      from: [...c.trig], land: [...c.land] })),
    bridges: R.conns.filter(c => c.kind === 'bridge').map(c => ({
      viaRoom: c.via, viaName: c.viaName,
      leave: c.leave.map(l => ({ row: l.row, col: l.col, to: c.via, from: [...l.trig] })),
      back: c.back.map(b => ({ row: b.row, col: b.col, to: R.num, arriveRow: b.arriveRow, arriveCol: b.arriveCol })),
      land: [...c.land] })),
  };
}

/**
 * The component labels a square carries (null: no footing, or off the grid, or no such room).
 * `standing: true` is the planner's reading of a POSE there: live labels only, when it has any.
 */
export function roomNavLabels(book, roomNum, row, col, { standing = false } = {}) {
  const R = book?.rooms?.[roomNum] != null ? roomOf(book, roomNum) : null;
  const labels = standing ? R?.standingAt(row, col) : R?.labelsAt(row, col);
  return labels ? [...labels] : null;
}

/**
 * Every component reachable from a label by walking and by ANY number of connectors, soft
 * edges included. The census's question, not the planner's: it has no budget and no caller.
 * @returns {Set<number>}
 */
export function roomNavReach(book, roomNum, label) {
  const R = book?.rooms?.[roomNum] != null ? roomOf(book, roomNum) : null;
  const seen = new Set();
  if (!R || !(label >= 0 && label < R.n)) return seen;
  const rel = R.loose ?? R.strict;
  const queue = [label];
  const admit = reach => { for (let i = 0; i < R.n; i++) if (reach[i] && !seen.has(i)) { seen.add(i); queue.push(i); } };
  admit(rel.closure(label));
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    R.conns.forEach((c, ci) => {
      const trig = c.kind === 'door' ? c.trig : c.leave.flatMap(l => l.trig);
      if (trig.includes(at)) admit(rel.landing[ci]);
    });
  }
  return seen;
}

const sqName = (row, col) => `r${row}c${col}`;

/**
 * The room's components and connectors as text — for debugging and for the docs.
 * A component is listed when a body can be in it (live) or a connector ends in it; the rest —
 * wall tops, sealed interiors, one-square pockets on wall lines — are counted, and listed
 * too with `all: true`.
 */
export function describeRoomNav(book, roomNum, { all = false } = {}) {
  const R = book?.rooms?.[roomNum] != null ? roomOf(book, roomNum) : null;
  if (!R) return `room ${roomNum}: not in the room-nav book (one floor as far as any connector goes)`;
  const raw = R.raw, n = R.n;
  const box = Array.from({ length: n }, () => ({ squares: 0, r0: Infinity, r1: -Infinity, c0: Infinity, c1: -Infinity }));
  for (let row = 1; row <= raw.rows; row++) for (let col = 1; col <= raw.cols; col++) {
    for (const l of R.labelsAt(row, col) ?? []) {
      const b = box[l];
      b.squares++; b.r0 = Math.min(b.r0, row); b.r1 = Math.max(b.r1, row); b.c0 = Math.min(b.c0, col); b.c1 = Math.max(b.c1, col);
    }
  }
  const ends = new Set();
  for (const c of R.conns) for (const l of c.land) ends.add(l);
  for (let l = 0; l < n; l++) if (R.live[l]) ends.add(l);
  const entrances = raw.entrances ?? [];
  for (const e of entrances) for (const l of e.c) ends.add(l);
  const shown = l => all || ends.has(l);
  const out = [];
  out.push(`room ${roomNum} ${raw.name ?? ''}: ${raw.rows}x${raw.cols}, ${n} components, ` +
           `${(raw.doors ?? []).length} internal doors, ${(raw.bridges ?? []).length} bridges` +
           `${raw.moving ? ', MOVING SECTORS (never answers none)' : ''}${raw.soft?.length ? `, ${raw.soft.length / 2} soft edges` : ''}`);
  let hidden = 0, hiddenSquares = 0;
  for (let l = 0; l < n; l++) {
    const b = box[l];
    if (!shown(l)) { hidden++; hiddenSquares += b.squares; continue; }
    const why = [...new Set(entrances.filter(e => e.c.includes(l)).flatMap(e => e.why))];
    out.push(`  [${l}] ${b.squares} squares r${b.r0}-${b.r1} c${b.c0}-${b.c1}${R.live[l] ? '' : '  (no body arrives here)'}` +
             (why.length ? `  entrances: ${why.join(' ')}` : ''));
  }
  if (hidden) out.push(`  (+${hidden} components, ${hiddenSquares} squares, that no body arrives in and no connector lands in: wall tops, sealed interiors, pockets)`);
  const pairs = raw.adj ?? [], steps = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) if (shown(pairs[i]) && shown(pairs[i + 1])) steps.push(`[${pairs[i]}]>[${pairs[i + 1]}]`);
  out.push(`  one-way walks between listed components: ${steps.length ? steps.join(' ') : 'none'}`);
  const lab = ls => ls.map(l => `[${l}]`).join('');
  for (const c of R.conns) {
    if (c.kind === 'door') out.push(`  door ${sqName(c.row, c.col)} -> ${sqName(c.arriveRow, c.arriveCol)}   ${lab(c.trig)} -> ${lab(c.land)}`);
    else out.push(`  bridge via ${c.via} ${c.viaName ?? ''}: leave ${c.leave.map(l => sqName(l.row, l.col) + lab(l.trig)).join(' ')}, ` +
                  `back ${c.back.map(b => `${sqName(b.row, b.col)}=>${sqName(b.arriveRow, b.arriveCol)}`).join(' ')}   -> ${lab(c.land)}`);
  }
  return out.join('\n');
}
