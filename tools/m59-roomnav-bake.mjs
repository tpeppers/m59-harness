#!/usr/bin/env node
// BAKE THE ROOM CONNECTOR GRAPH: which parts a room's floor is in, and what joins them.
//
//   node tools/m59-roomnav-bake.mjs                    every room; writes substrate/m59-roomnav.json
//   node tools/m59-roomnav-bake.mjs --check            bake, compare with the file, write nothing (exit 1 on drift)
//   node tools/m59-roomnav-bake.mjs --rooms 38,39      these rooms only: summary, --describe, --check. Never writes
//   node tools/m59-roomnav-bake.mjs --describe         print each kept room's components and connectors
//   node tools/m59-roomnav-bake.mjs --census           entrances per kept room, and the rooms they do not all join in
//   node tools/m59-roomnav-bake.mjs --out some/file.json
//
// tools/m59-roomnav.mjs is the reader and the planner and carries the argument. This is the
// writer, and the only place that opens the footing table (substrate/m59-finenav.json.gz).
//
// PER ROOM, IN ORDER:
//
//   1. COMPONENTS. Strongly connected components of the footing graph over walk, slide and
//      TIMED fall edges. Labels are ordered by size, 0 the biggest, ties to the lowest footing.
//   2. ADJACENCY. Every footing edge that leaves its component, kept DIRECTED: a raised
//      chamber is stepped off and not onto, a drop is one-way. `adj` is the proved set.
//      `soft` is what the square mover also tries and the footing bake did not prove: untimed
//      falls, and declared fall-jumps (substrate/m59-falljumps.json, every footing of the
//      take-off square to every footing of the landing square). The planner never prefers a
//      plan through a soft edge and never says 'none' without trying them.
//   3. LANDINGS. The server puts a body at the CENTRE of an arrive square (or beside it when
//      the square is taken). The landing is the component of every footing that centre is a
//      member of — walks straight to its representative and back — or, when it is in none,
//      of every footing at its own height it can walk INTO: a body set down on a line can
//      step either way, and picking one is how room 536's r2c17 read as a two-square pocket.
//   4. INTERNAL DOORS. Each unlocked `go` exit whose destination is this room
//      (`sameRoomDoors`): every footing of the trigger square -> the landing.
//   5. OUT-AND-BACK BRIDGES. Each unlocked `go` exit to another room M, paired with each
//      unlocked `go` exit of M that returns here — ONLY when the transit in M, from the first
//      exit's landing to the return exit's trigger square, is a plain walk on M's own proved
//      adjacency. Grouped by (M, landing in M, landing here), so every leave door of a group
//      works with every return door of it.
//   6. A connector whose landing its own trigger can already walk to adds nothing and is
//      dropped. A room is KEPT only when a connector survives: every other room needs nothing
//      at runtime, which is what keeps the artifact small.
//   7. LIVE. The components a body can be in: everything reachable, by walking and by the
//      connectors above, from where another room's exits (go or edge) set bodies down. The
//      footing bake calls a wall top floor, and in a castle the wall top steps down into the
//      rooms on both sides of it; a pose on a square the wall runs through is read against
//      the live labels first, or it plans a walk through the wall.
//   8. ENTRANCES, for the census: the live components that hold an arrival from another room
//      or the trigger of an exit to one.
//
// NOT IN THIS BAKE. Bridges through EDGE exits (`room.edgeExits`: walk off the room's edge and
// back) — only `go` exits are paired. Transits that need a door inside M. Operable
// (moving-sector) doors: the base footing graph freezes them, so a room that has any is
// flagged `moving` and the planner never answers 'none' in it. Door-state variants.
//
// THE PIN. geometryManifestSha256 and the fine-nav format/version, exactly what loadFineNav
// checks, plus a digest of every room's `go` exits (the geometry pin does not cover exits).
// `builtAt` is the only field that differs between two bakes of the same inputs.
//
// SHARES CORES WITH THE LIVE FLEET: sequential, no workers, below-normal priority. All 264
// rooms is the footing table's gunzip plus a few seconds of SCCs and landing traces.

import os from 'node:os';
import { writeFileSync, readFileSync, existsSync, renameSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMap } from './m59-map.mjs';
import { sharedRoomGeometry, roomHasDeclaredFallJump, MAX_STEP_HEIGHT, CLIENT_FINENESS as F } from './m59-roo.mjs';
import { loadFineNav, fineNavRoom, footingsIn, EDGE, STRAIGHT, FINE_NAV_FORMAT, FINE_NAV_VERSION } from './m59-finenav.mjs';
import { sameRoomDoors } from './m59-world.mjs';
import { ROOM_NAV_FILE, ROOM_NAV_FORMAT, ROOM_NAV_VERSION, goExitsDigest, roomNavBookFrom,
         roomNavReach, describeRoomNav } from './m59-roomnav.mjs';

const finite = Number.isFinite;
const sq = (row, col) => `r${row}c${col}`;

// ------------------------------------------------------------------------------- components

/** Iterative Tarjan over footings. `succ[v]` is an array of footing ids. */
function scc(n, succ) {
  const index = new Int32Array(n).fill(-1), low = new Int32Array(n), label = new Int32Array(n).fill(-1);
  const on = new Uint8Array(n), stack = [];
  let counter = 0, count = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] !== -1) continue;
    const work = [[s, 0]];
    while (work.length) {
      const frame = work[work.length - 1], v = frame[0];
      if (frame[1] === 0) { index[v] = low[v] = counter++; stack.push(v); on[v] = 1; }
      const out = succ[v];
      if (frame[1] < out.length) {
        const w = out[frame[1]++];
        if (index[w] === -1) work.push([w, 0]);
        else if (on[w]) low[v] = Math.min(low[v], index[w]);
        continue;
      }
      work.pop();
      if (work.length) { const p = work[work.length - 1][0]; low[p] = Math.min(low[p], low[v]); }
      if (low[v] === index[v]) { let x; do { x = stack.pop(); on[x] = 0; label[x] = count; } while (x !== v); count++; }
    }
  }
  return { label, count };
}

/**
 * Every footing a body set down at `p` is in, or can walk into. `footingAt` answers with ONE;
 * a landing needs all of them (see step 3 of the header).
 */
function footingsAtPoint(geo, g, p) {
  const row = Math.floor(p.y / F) + 1, col = Math.floor(p.x / F) + 1;
  const h = geo.floorBaseAtClient(p.x, p.y);
  const members = [], forward = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++)
    for (const id of footingsIn(g, row + dr, col + dc)) {
      const f = g.footings[id];
      if (h != null && f.floor - h > MAX_STEP_HEIGHT) continue;            // a climb is not a way in
      if (Math.hypot(f.rep.x - p.x, f.rep.y - p.y) < 1) { members.push(id); continue; }
      if (!geo.traceFineMoveClient(p.x, p.y, f.rep.x, f.rep.y, STRAIGHT).arrived) continue;
      if (geo.traceFineMoveClient(f.rep.x, f.rep.y, p.x, p.y, STRAIGHT).arrived) members.push(id);
      else forward.push({ id, drops: h != null && Math.abs(f.floor - h) > MAX_STEP_HEIGHT });
    }
  if (members.length) return { footings: members, how: 'member' };
  // Forward-only: the body's own height first. A step off a ledge is a way in too, but only
  // when nothing level is — the same order footingAt uses, for the same reason.
  const level = forward.filter(x => !x.drops);
  const pick = level.length ? level : forward;
  return pick.length ? { footings: pick.map(x => x.id), how: level.length ? 'walk_in' : 'drop_in' }
                     : { footings: [], how: 'none' };
}

/**
 * A bake context: the map, the footing table, and one analysis per room, made on demand.
 * The decoded footing graph of a room is dropped as soon as its analysis exists — all 264
 * decoded at once is +338 MB, and nothing after the analysis needs a footing.
 */
export function bakeContext(map, { table = null } = {}) {
  if (!table) {
    const got = loadFineNav(map);
    if (!got.table) throw new Error(got.why);
    table = got.table;
  }
  // Where bodies arrive in each room, from every room's exits (its own doors included).
  const arrivals = new Map();
  const arrive = (to, row, col, from, kind) => {
    if (!(Number(to) > 0) || !finite(row) || !finite(col)) return;
    const list = arrivals.get(Number(to)) ?? [];
    list.push({ row, col, from, kind });
    arrivals.set(Number(to), list);
  };
  for (const room of Object.values(map.rooms)) {
    for (const e of room.goExits ?? []) if (!e.locked) arrive(e.to, e.arriveRow, e.arriveCol, Number(room.num), 'go');
    for (const e of room.edgeExits ?? []) arrive(e.to, e.arriveRow, e.arriveCol, Number(room.num), 'edge');
  }
  return { map, table, arrivals, rooms: new Map(), notes: [] };
}

function analyse(ctx, roomNum) {
  const n = Number(roomNum);
  if (ctx.rooms.has(n)) return ctx.rooms.get(n);
  const room = ctx.map.rooms[n];
  const geo = room?.roo ? sharedRoomGeometry(room) : null;
  const g = geo?.collisionReady ? fineNavRoom(ctx.table, n).graph : null;
  let A = null;
  if (g) {
    const count = g.footings.length;
    const found = scc(count, g.footings.map(f => f.edges.filter(e => e.kind !== EDGE.FALL_UNTIMED).map(e => e.to)));
    // stable labels: biggest first, ties to the lowest footing id
    const size = new Int32Array(found.count), first = new Int32Array(found.count).fill(count);
    for (let i = 0; i < count; i++) { size[found.label[i]]++; if (i < first[found.label[i]]) first[found.label[i]] = i; }
    const order = [...size.keys()].sort((a, b) => size[b] - size[a] || first[a] - first[b]);
    const rank = new Int32Array(found.count);
    order.forEach((old, now) => { rank[old] = now; });
    const label = Int32Array.from(found.label, l => rank[l]);
    const comps = found.count;

    const labelsOf = ids => [...new Set(ids.map(id => label[id]))].sort((a, b) => a - b);
    const labelsAt = (row, col) => labelsOf(footingsIn(g, row, col));
    const bySquare = new Map();
    for (const [index, ids] of g.bySquare) bySquare.set(index, labelsOf(ids));

    const strict = new Set(), soft = new Set();
    g.footings.forEach((f, i) => {
      for (const e of f.edges) {
        const a = label[i], b = label[e.to];
        if (a !== b) (e.kind === EDGE.FALL_UNTIMED ? soft : strict).add(a * comps + b);
      }
    });
    if (roomHasDeclaredFallJump(n))
      for (const [index, from] of bySquare) {
        const row = Math.floor(index / g.cols) + 1, col = (index % g.cols) + 1;
        for (const j of geo.declaredFallJumps(row, col))
          for (const a of from) for (const b of labelsAt(j.row, j.col)) if (a !== b) soft.add(a * comps + b);
      }
    for (const k of strict) soft.delete(k);

    const out = Array.from({ length: comps }, () => []);
    for (const k of strict) out[Math.floor(k / comps)].push(k % comps);
    const closures = new Array(comps).fill(null);
    const closure = l => {
      if (closures[l]) return closures[l];
      const seen = closures[l] = new Uint8Array(comps);
      seen[l] = 1;
      const queue = [l];
      for (let i = 0; i < queue.length; i++) for (const w of out[queue[i]]) if (!seen[w]) { seen[w] = 1; queue.push(w); }
      return seen;
    };
    /** Can a body in any of `from` walk (proved edges only) into any of `to`? */
    const walks = (from, to) => from.some(a => { const c = closure(a); return to.some(b => c[b]); });

    const landing = new Map();
    for (const a of ctx.arrivals.get(n) ?? []) {
      const key = `${a.row},${a.col}`;
      if (landing.has(key)) continue;
      const at = footingsAtPoint(geo, g, { x: (a.col - 0.5) * F, y: (a.row - 0.5) * F });
      landing.set(key, { labels: labelsOf(at.footings), how: at.how });
    }
    const edgeExits = g.exits.filter(x => x.kind === 'edge').map(x => ({ to: Number(x.to), label: label[x.footing] }));
    const moving = !!(g.variants || g.moving?.sectors?.length);
    A = { num: n, room, rows: g.rows, cols: g.cols, comps, footings: count, bySquare, labelsAt, strict, soft,
          closure, walks, landing, edgeExits, moving };
  }
  ctx.rooms.set(n, A);
  ctx.table._decoded?.delete(String(n));
  return A;
}

// ------------------------------------------------------------------------------- one room

const pairsOf = (set, comps) => [...set].sort((a, b) => a - b).flatMap(k => [Math.floor(k / comps), k % comps]);

/**
 * The artifact record for one room, or null when no connector joins two parts of it.
 * `stats`, when given, collects what was looked at and why things were left out.
 */
export function bakeRoomNavRoom(ctx, roomNum, stats = null) {
  const A = analyse(ctx, roomNum);
  if (!A) return null;
  const n = A.num, room = A.room;
  const note = text => { ctx.notes.push(`${n} ${room.name}: ${text}`); };
  const bump = key => { if (stats) stats[key] = (stats[key] ?? 0) + 1; };

  const doors = [];
  for (const d of sameRoomDoors(room)) {
    bump('doors_declared');
    const trig = A.labelsAt(d.row, d.col);
    const land = A.landing.get(`${d.arriveRow},${d.arriveCol}`) ?? { labels: [], how: 'none' };
    if (!trig.length) { bump('doors_no_trigger_footing'); note(`door ${sq(d.row, d.col)}: no footing in the trigger square`); continue; }
    if (!land.labels.length) { bump('doors_no_landing_footing'); note(`door ${sq(d.row, d.col)}: landing ${sq(d.arriveRow, d.arriveCol)} is in no footing`); continue; }
    if (land.how !== 'member') note(`door ${sq(d.row, d.col)}: landing ${sq(d.arriveRow, d.arriveCol)} is ${land.how} [${land.labels.join(',')}]`);
    // useful from SOME side of the trigger square: a landing that side cannot already walk to
    if (!trig.some(t => land.labels.some(l => !A.closure(t)[l]))) { bump('doors_redundant'); continue; }
    doors.push({ row: d.row, col: d.col, arriveRow: d.arriveRow, arriveCol: d.arriveCol, land: land.labels });
  }
  doors.sort((a, b) => a.row - b.row || a.col - b.col);

  const groups = new Map();
  for (const x of room.goExits ?? []) {
    const via = Number(x.to);
    if (x.locked || !(via > 0) || via === n || !finite(x.row) || !finite(x.col) || !finite(x.arriveRow) || !finite(x.arriveCol)) continue;
    const trig = A.labelsAt(x.row, x.col);
    if (!trig.length) { bump('exits_no_trigger_footing'); continue; }
    const B = analyse(ctx, via);
    if (!B) continue;
    const there = B.landing.get(`${x.arriveRow},${x.arriveCol}`);
    if (!there?.labels.length) continue;
    for (const y of B.room.goExits ?? []) {
      if (y.locked || Number(y.to) !== n || !finite(y.row) || !finite(y.col) || !finite(y.arriveRow) || !finite(y.arriveCol)) continue;
      bump('bridge_pairs');
      const yTrig = B.labelsAt(y.row, y.col);
      if (!yTrig.length || !B.walks(there.labels, yTrig)) { bump('bridge_pairs_no_plain_transit'); continue; }
      const land = A.landing.get(`${y.arriveRow},${y.arriveCol}`);
      if (!land?.labels.length) continue;
      if (!trig.some(t => land.labels.some(l => !A.closure(t)[l]))) { bump('bridge_pairs_redundant'); continue; }
      const key = `${via}|${there.labels.join(',')}|${land.labels.join(',')}`;
      const group = groups.get(key) ?? { via, viaName: B.room.name ?? null, leave: new Map(), back: new Map(), land: land.labels };
      group.leave.set(`${x.row},${x.col}`, [x.row, x.col]);
      group.back.set(`${y.row},${y.col}`, [y.row, y.col, y.arriveRow, y.arriveCol]);
      groups.set(key, group);
    }
  }
  const byCell = (a, b) => a[0] - b[0] || a[1] - b[1];
  const bridges = [...groups.values()].map(grp => ({
    via: grp.via, viaName: grp.viaName, leave: [...grp.leave.values()].sort(byCell),
    back: [...grp.back.values()].sort(byCell), land: grp.land,
  })).sort((a, b) => a.via - b.via || a.land[0] - b.land[0] || byCell(a.leave[0], b.leave[0]) || byCell(a.back[0], b.back[0]));

  if (stats) { stats.rooms_analysed = (stats.rooms_analysed ?? 0) + 1; if (A.moving) bump('rooms_moving'); }
  if (!doors.length && !bridges.length) return null;

  // The label grid, row-major, run-length: [value, run, value, run, ...]. -1 no footing;
  // < n one component; n + i the i-th entry of `multi` (a square a wall runs through).
  const grid = [], multi = [], multiAt = new Map();
  let last = null, run = 0;
  for (let index = 0; index < A.rows * A.cols; index++) {
    const labels = A.bySquare.get(index);
    let v = -1;
    if (labels?.length === 1) v = labels[0];
    else if (labels?.length > 1) {
      const key = labels.join(',');
      if (!multiAt.has(key)) { multiAt.set(key, multi.length); multi.push(labels); }
      v = A.comps + multiAt.get(key);
    }
    if (v === last) run++;
    else { if (run) grid.push(last, run); last = v; run = 1; }
  }
  if (run) grid.push(last, run);

  const record = {
    name: room.name ?? null, rows: A.rows, cols: A.cols, n: A.comps,
    grid, multi, adj: pairsOf(A.strict, A.comps),
    ...(A.soft.size ? { soft: pairsOf(A.soft, A.comps) } : {}),
    ...(A.moving ? { moving: true } : {}),
    doors, bridges,
  };
  // LIVE: reach from the arrivals, asked of the record itself through the runtime's own
  // reach — so the baker and the planner cannot disagree about what a connector joins.
  const probe = roomNavBookFrom({ format: ROOM_NAV_FORMAT, version: ROOM_NAV_VERSION, rooms: { [n]: record } });
  const liveSet = new Set();
  for (const a of ctx.arrivals.get(n) ?? [])
    if (a.from !== n) for (const l of A.landing.get(`${a.row},${a.col}`)?.labels ?? [])
      if (!liveSet.has(l)) for (const r of roomNavReach(probe, n, l)) liveSet.add(r);
  const live = [...liveSet].sort((a, b) => a - b);
  const standing = labels => { const kept = (labels ?? []).filter(l => liveSet.has(l)); return kept.length ? kept : (labels ?? []); };

  const sites = new Map();
  const site = (all, why) => {
    const labels = standing(all);
    if (!labels?.length) return;
    const key = labels.join(',');
    const s = sites.get(key) ?? { c: labels, why: new Set() };
    s.why.add(why);
    sites.set(key, s);
  };
  for (const x of room.goExits ?? [])
    if (!x.locked && Number(x.to) > 0 && Number(x.to) !== n && finite(x.row) && finite(x.col)) site(A.labelsAt(x.row, x.col), `out:${Number(x.to)}`);
  for (const x of A.edgeExits) site([x.label], `edge:${x.to}`);
  for (const a of ctx.arrivals.get(n) ?? [])
    if (a.from !== n) site(A.landing.get(`${a.row},${a.col}`)?.labels, `in:${a.from}`);
  const entrances = [...sites.values()]
    .map(s => ({ c: s.c, why: [...s.why].sort() }))
    .sort((a, b) => a.c[0] - b.c[0] || a.c.length - b.c.length || a.c.join(',').localeCompare(b.c.join(',')));

  if (stats) { stats.doors_kept = (stats.doors_kept ?? 0) + doors.length; stats.bridges_kept = (stats.bridges_kept ?? 0) + bridges.length; }
  return { ...record, live, entrances };
}

// ------------------------------------------------------------------------------- the whole artifact

/** The pin block every bake of these inputs carries. */
export function roomNavPin(map, table) {
  return {
    format: ROOM_NAV_FORMAT, version: ROOM_NAV_VERSION,
    geometryManifestSha256: map.geometryManifestSha256,
    goExitsSha256: goExitsDigest(map),
    finenav: { format: table?.format ?? FINE_NAV_FORMAT, version: table?.version ?? FINE_NAV_VERSION,
               pitch: table?.pitch ?? null, refine: table?.refine ?? null },
  };
}

/**
 * Bake rooms (all of them by default). Returns the artifact object plus `stats` and `notes`
 * that are NOT part of it.
 */
export function bakeRoomNav(map, { rooms = null, ctx = null } = {}) {
  ctx ??= bakeContext(map);
  const list = (rooms ?? Object.keys(map.rooms).map(Number)).map(Number).sort((a, b) => a - b);
  const stats = {};
  const out = {};
  for (const n of list) {
    const record = bakeRoomNavRoom(ctx, n, stats);
    if (record) out[n] = record;
  }
  return { artifact: { ...roomNavPin(map, ctx.table), builtAt: new Date().toISOString(), rooms: out },
           stats, notes: ctx.notes, asked: list };
}

/** One room per line: a rebake that changes one room is a one-line diff. */
export function serializeRoomNav(artifact) {
  const { rooms, ...head } = artifact;
  const lines = Object.keys(rooms).sort((a, b) => Number(a) - Number(b))
    .map(k => `${JSON.stringify(k)}:${JSON.stringify(rooms[k])}`);
  return `${JSON.stringify(head).slice(0, -1)},"rooms":{\n${lines.join(',\n')}\n}}\n`;
}

/**
 * Does the artifact on disk say what a bake of these rooms says now? `rooms: null` is every
 * room, and then a room on disk that the bake would not keep is a difference too.
 * @returns {{ok:boolean, problems:string[], baked:object}}
 */
export function checkRoomNav(map, { rooms = null, file = ROOM_NAV_FILE, ctx = null } = {}) {
  const baked = bakeRoomNav(map, { rooms, ctx });
  const problems = [];
  let disk = null;
  if (!existsSync(file)) problems.push(`no artifact at ${file}`);
  else try { disk = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { problems.push(`artifact unreadable: ${err.message}`); }
  if (disk) {
    const { rooms: _a, builtAt: _b, ...pinNow } = baked.artifact;
    const { rooms: _c, builtAt: _d, ...pinDisk } = disk;
    if (JSON.stringify(pinNow) !== JSON.stringify(pinDisk))
      problems.push(`pin differs: on disk ${JSON.stringify(pinDisk)}, now ${JSON.stringify(pinNow)}`);
    for (const n of baked.asked) {
      const now = baked.artifact.rooms[n] ?? null, was = disk.rooms?.[n] ?? null;
      if (JSON.stringify(now) === JSON.stringify(was)) continue;
      problems.push(!was ? `room ${n}: the bake keeps it, the artifact does not have it`
                  : !now ? `room ${n}: the artifact has it, the bake would not keep it`
                  : `room ${n}: differs (${Object.keys(now).filter(k => JSON.stringify(now[k]) !== JSON.stringify(was[k])).join(', ')})`);
    }
    if (!rooms) for (const k of Object.keys(disk.rooms ?? {})) if (!baked.artifact.rooms[k] && !baked.asked.includes(Number(k)))
      problems.push(`room ${k}: in the artifact, not in the map`);
  }
  return { ok: !problems.length, problems, baked };
}

// ------------------------------------------------------------------------------- the census

/**
 * For every room in a book: the entrance sites (a component, or the set of components one
 * square straddles, holding an arrival from another room or the trigger of an exit to one),
 * and whether a body at any of them can get to every other by walking and connectors.
 * Rooms where it cannot are the next missing-affordance candidates — a door, jump, lift or
 * edge crossing this bake does not know — and NOT a statement that the far side is unreachable.
 */
export function roomNavCensus(book) {
  const rows = [];
  for (const key of Object.keys(book.rooms).sort((a, b) => Number(a) - Number(b))) {
    const raw = book.rooms[key], sites = raw.entrances ?? [];
    const reach = sites.map(s => { const all = new Set(); for (const l of s.c) for (const r of roomNavReach(book, key, l)) all.add(r); return all; });
    const gets = (i, j) => sites[j].c.some(l => reach[i].has(l));
    // classes of mutually reachable sites
    const cls = new Array(sites.length).fill(-1);
    let classes = 0;
    for (let i = 0; i < sites.length; i++) {
      if (cls[i] !== -1) continue;
      cls[i] = classes;
      for (let j = i + 1; j < sites.length; j++) if (cls[j] === -1 && gets(i, j) && gets(j, i)) cls[j] = classes;
      classes++;
    }
    const oneWay = [];
    for (let i = 0; i < sites.length; i++) for (let j = 0; j < sites.length; j++)
      if (i !== j && !gets(i, j)) oneWay.push(`[${sites[i].c.join(',')}] cannot reach [${sites[j].c.join(',')}]`);
    rows.push({ room: Number(key), name: raw.name, sites: sites.length, joined: classes <= 1, classes,
                groups: Array.from({ length: classes }, (_, c) => sites.filter((_, i) => cls[i] === c)), missing: oneWay });
  }
  return rows;
}

export function censusText(rows) {
  const out = [];
  const open = rows.filter(r => !r.joined);
  out.push(`census: ${rows.length} kept rooms, ${rows.length - open.length} with every entrance mutually reachable, ${open.length} without`);
  for (const r of rows)
    out.push(`  ${String(r.room).padStart(4)} ${r.name}: ${r.sites} entrance component${r.sites === 1 ? '' : 's'}, ` +
             (r.joined ? 'all joined' : `NOT joined (${r.classes} groups)`));
  if (open.length) out.push('NOT JOINED — missing-affordance candidates (a door, jump, lift or edge crossing not in this bake):');
  for (const r of open) {
    out.push(`  ${r.room} ${r.name}`);
    r.groups.forEach((grp, i) => out.push(`    group ${i + 1}: ${grp.map(s => `[${s.c.join(',')}] ${s.why.join(' ')}`).join('; ')}`));
  }
  return out.join('\n');
}

// ------------------------------------------------------------------------------- CLI

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
  const argv = process.argv.slice(2);
  const flag = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt; };
  const has = name => argv.includes('--' + name);
  const file = flag('out', ROOM_NAV_FILE);
  const rooms = flag('rooms', null)?.split(',').map(Number).filter(finite) ?? null;
  const started = Date.now();
  const map = loadMap();
  let result, problems = null;
  if (has('check')) { const c = checkRoomNav(map, { rooms, file }); result = c.baked; problems = c.problems; }
  else result = bakeRoomNav(map, { rooms });
  const { artifact, stats, notes } = result;
  const kept = Object.keys(artifact.rooms).map(Number);
  const body = serializeRoomNav(artifact);
  const book = roomNavBookFrom(JSON.parse(body));

  console.log(`room-nav bake: ${stats.rooms_analysed ?? 0} room(s) analysed in ${((Date.now() - started) / 1000).toFixed(1)}s, ` +
              `${kept.length} kept, ${(Buffer.byteLength(body) / 1024).toFixed(1)} KiB`);
  console.log(`  internal doors: ${stats.doors_declared ?? 0} declared, ${stats.doors_kept ?? 0} kept, ${stats.doors_redundant ?? 0} redundant (landing already a walk), ` +
              `${stats.doors_no_trigger_footing ?? 0} with no footing in the trigger square, ${stats.doors_no_landing_footing ?? 0} with no landing footing`);
  console.log(`  out-and-back: ${stats.bridge_pairs ?? 0} leave/return pairs, ${stats.bridge_pairs_no_plain_transit ?? 0} without a plain transit, ` +
              `${stats.bridge_pairs_redundant ?? 0} redundant, ${stats.bridges_kept ?? 0} bridge group(s) kept` +
              `${stats.exits_no_trigger_footing ? `; ${stats.exits_no_trigger_footing} exit trigger square(s) with no footing` : ''}`);
  console.log(`  kept: ${kept.map(n => `${n}${artifact.rooms[n].moving ? '*' : ''}`).join(' ') || '(none)'}   (* moving sectors: never answers none)`);
  if (has('notes')) for (const line of notes) console.log(`  note: ${line}`);
  else if (notes.length) console.log(`  ${notes.length} note(s); --notes prints them`);
  if (has('describe')) for (const n of kept) console.log('\n' + describeRoomNav(book, n));
  if (has('census')) console.log('\n' + censusText(roomNavCensus(book)));

  if (problems) {
    if (problems.length) { console.log(`\nCHECK FAILED against ${file}:`); for (const p of problems) console.log(`  ${p}`); process.exit(1); }
    console.log(`\ncheck: ${file} matches ${rooms ? `for room(s) ${rooms.join(', ')}` : 'for every room'}`);
  } else if (rooms) {
    console.log('\nnot written: a partial bake never replaces the artifact (run without --rooms)');
  } else {
    // unchanged inputs keep the file byte for byte, builtAt included: no restamp, no diff
    let same = false;
    if (existsSync(file)) try {
      const disk = JSON.parse(readFileSync(file, 'utf8'));
      same = serializeRoomNav({ ...artifact, builtAt: disk.builtAt }) === readFileSync(file, 'utf8');
    } catch { same = false; }
    if (same) console.log(`\nunchanged: ${file} already says this (${statSync(file).size} bytes)`);
    else {
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, body);
      renameSync(tmp, file);
      console.log(`\nwrote ${file}: ${kept.length} room(s), ${statSync(file).size} bytes`);
    }
  }
}
