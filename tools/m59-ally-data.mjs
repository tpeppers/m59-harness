// WHAT A PLAYER MAY READ ABOUT ALLIES AND ROOMS, worked out from what is already held. No packet, no
// socket, no clock of its own: the gateway, the plan desk, the broker and the order book share it.
//
//   allyDetail(...)      pack, vault, abilities and vitals of one ally, each with its own state and age
//   safeSpotsOf(...)     the safe walls of a room, from the same calculation as the `safe_spots` tool
//   placesOf(...)        the rooms that a search matches, nearest first
//   routeBetween(...)    the rooms between two rooms; nextExitSquare(...) the way out toward one
//
// The rule for all of it: NOT KNOWN IS SAID. A part that nobody read is `never-read` or `unknown`,
// never an empty list. See docs/m59-ally-orders.md, "Reads".
import { hazardReason, LEAVE_NAME, selectedEdgeAt, SPELL_WALLS } from './m59-map.mjs';
import { geometryFor, safeSpots } from './m59-safespots.mjs';
import { loadSpells } from './m59-spells.mjs';
import { ROOM_NO_COMBAT } from './m59-hazards.mjs';
import { CITY_INNS } from './m59-underworld.mjs';
import { JUNGLE_SANCTUARIES } from './m59-kocatan-gate.mjs';

export const DETAIL_SCHEMA = 'm59-ally-detail/1', SPOTS_SCHEMA = 'm59-safe-spots/1', PLACES_SCHEMA = 'm59-places/1';
export const DETAIL_PARTS = Object.freeze(['vitals', 'pack', 'vault', 'abilities']);
export const STALE_VITALS_MS = 10_000;          // older vitals than this are not vitals
const MAX_SPOTS = 24, MAX_GAINS = 20, MAX_ITEMS = 400;

const list = v => Array.isArray(v) ? v : [];
const gauge = v => Number.isFinite(v?.value) ? { value: v.value, max: Number.isFinite(v.max) ? v.max : null } : null;
const age = (at, now) => Number.isFinite(at) && at > 0 ? Math.max(0, now - at) : null;

// ---------------------------------------------------------------- one ally
/** Which parts a person shares, from anything: only `true` shares. */
export const shareOf = v => Object.fromEntries(DETAIL_PARTS.map(k => [k, v?.[k] === true]));

/**
 * @param vitals    { at, health, mana, vigor } or null
 * @param pack      { at, items: [{id,name,amount,worn}] } or null
 * @param vaults    StorageCache.readVaults().vaults, or null when nobody can say
 * @param abilities { at, skills:[{name,percent}], spells:[{name,percent,school,targets}], gains } or null
 * @param safety    Meridian's own safety of a bot: true, false, or null when nobody can say (always null for a person)
 * @param shared    null for a bot; for a person the parts they share. A part that is not shared is not in the answer.
 */
export function allyDetail({ agent, character, driver = 'bot', now = Date.now(), shared = null,
                             vitals = null, pack = null, vaults = null, abilities = null, safety = null }) {
  const seen = part => shared === null || shared[part] === true;
  const part = (name, at, body) => !seen(name) ? { state: 'not-shared' }
    : body === null ? { state: 'unknown' } : { state: 'known', at: at ?? null, age_ms: age(at, now), ...body };
  const read = list(vaults).filter(v => v?.reading);
  const vaultAt = read.length ? Math.min(...read.map(v => Number(v.reading.observed_at) || 0)) || null : null;
  return {
    schema: DETAIL_SCHEMA, agent, character: character ?? null, driver, at: now, shared,
    safety: typeof safety === 'boolean' ? safety : null,
    vitals: part('vitals', vitals?.at, vitals && (age(vitals.at, now) ?? Infinity) <= STALE_VITALS_MS
      ? { health: gauge(vitals.health), mana: gauge(vitals.mana), vigor: vitals.vigor ? gauge({ ...vitals.vigor, max: 200 }) : null } : null),
    pack: part('pack', pack?.at, Array.isArray(pack?.items) ? { items: pack.items.slice(0, MAX_ITEMS) } : null),
    vault: !seen('vault') ? { state: 'not-shared' } : !Array.isArray(vaults) ? { state: 'unknown' } : !read.length ? { state: 'never-read' }
      : { state: 'known', at: vaultAt, age_ms: age(vaultAt, now), vaults: read.map(v => ({ where: String(v.where ?? v.npc ?? v.room ?? 'vault'),
          at: Number(v.reading.observed_at) || null, items: list(v.reading.items).slice(0, MAX_ITEMS).map(i => ({ name: String(i?.name ?? ''), amount: i?.amount > 0 ? i.amount : 1 })).filter(i => i.name) })) },
    abilities: part('abilities', abilities?.at, abilities && {
      skills: list(abilities.skills), spells: list(abilities.spells), gains: list(abilities.gains).slice(0, MAX_GAINS) }),
  };
}

/** The abilities part from the book on disk (m59-abilities.mjs), with the names and schools the client holds now. */
export function abilitiesFrom(book, live = null) {
  const names = kind => list(live?.[kind]).filter(x => typeof x?.name === 'string' && x.name);
  const has = book?.read_at || Object.keys(book?.skills ?? {}).length || Object.keys(book?.spells ?? {}).length;
  if (!has && !names('skills').length && !names('spells').length) return null;
  const rows = kind => {
    const out = new Map(Object.entries(book?.[kind] ?? {}).map(([name, v]) => [name.toLowerCase(), { name, percent: Number.isFinite(v?.ability) ? v.ability : null }]));
    for (const x of names(kind)) {
      const had = out.get(x.name.toLowerCase());
      out.set(x.name.toLowerCase(), { name: x.name, percent: Number.isFinite(x.ability) ? x.ability : had?.percent ?? null,
        ...(kind === 'spells' ? { school: x.school ?? null, targets: x.targets ?? null } : {}) });
    }
    // The client's own list, once it has come, is all there is: what was lost stays in the book.
    if (live?.read?.[kind] || names(kind).length) { const now = new Set(names(kind).map(x => x.name.toLowerCase())); for (const k of [...out.keys()]) if (!now.has(k)) out.delete(k); }
    return [...out.values()].map(r => kind === 'spells' ? { school: null, targets: null, ...r } : r).sort((a, b) => a.name.localeCompare(b.name));
  };
  const times = [book?.read_at?.skills ?? book?.read_at, book?.read_at?.spells].map(t => typeof t === 'string' ? Date.parse(t) : Number(t)).filter(t => t > 0);
  return { at: live?.at ?? (times.length ? Math.max(...times) : null), skills: rows('skills'), spells: rows('spells'),
    gains: list(book?.history).filter(h => h?.name && Number.isFinite(h.from) && Number.isFinite(h.to) && h.from !== h.to).slice(-MAX_GAINS).reverse()
      .map(h => ({ kind: h.kind === 'spell' ? 'spell' : 'skill', name: h.name, from: h.from, to: h.to, at: typeof h.at === 'string' ? Date.parse(h.at) || null : h.at ?? null })) };
}

// ---------------------------------------------------------------- spells
let harmfulByName = null;
/** What a cast may do, from Meridian's own class flags. A spell nobody knows counts as the worst. */
export function spellSafety(name, aimed) {
  if (!harmfulByName) { try { harmfulByName = new Map(loadSpells().spells.map(s => [String(s.name).toLowerCase(), s.harmful === true])); } catch { harmfulByName = new Map(); } }
  const harmful = harmfulByName.get(String(name ?? '').toLowerCase()) ?? true;
  return { harmful, area: harmful && !aimed };
}

// ---------------------------------------------------------------- rooms
const roomOf = (map, num) => map?.rooms?.[String(num)] ?? null;
// Eight rooms of Hazar and eight of Raza are drawn from the same eight files, so resource and security are
// the same in both. The room's NAME resource is the server's own difference (BP_PLAYER sends the three).
export const TWIN_ROOMS = new Set([1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1011, 1012, 1013, 1014, 1015, 1016, 1017, 1018]);
/** By number, or by what a client without map numbers has: the room's resource, security and name resource. */
export function findRoom(map, { room = null, resource = null, security = null, nameResource = null } = {}) {
  if (room !== null) return roomOf(map, room);
  const hits = Object.values(map?.rooms ?? {}).filter(r => r.roomRsc === resource && resource !== null);
  const exact = hits.filter(r => security !== null && (r.roo?.security >>> 0) === (security >>> 0));
  const named = exact.length > 1 && nameResource !== null ? exact.filter(r => r.nameRsc === nameResource) : [];
  return named.length === 1 ? named[0] : exact.length === 1 ? exact[0] : hits.length === 1 && security === null ? hits[0] : null;
}

const spotsByRoom = new WeakMap();
export function safeSpotsOf(map, where) {
  const r = findRoom(map, where);
  const none = why => ({ schema: SPOTS_SCHEMA, state: 'unknown', room: r?.num ?? null, name: r?.name ?? null, why, spots: [] });
  if (!r) return none('that room is not on the map');
  if (spotsByRoom.has(r)) return spotsByRoom.get(r);
  let geo = null; try { geo = geometryFor(r); } catch { /* said below */ }
  const out = !geo ? none('there is no geometry for that room') : { schema: SPOTS_SCHEMA, state: 'known', room: r.num, name: r.name ?? null,
    spots: safeSpots(geo, { limit: MAX_SPOTS }).map(s => ({ col: s.col, row: s.row, exposure: s.can_reach_you, free_shots: s.free_shots })) };
  spotsByRoom.set(r, out);
  return out;
}

// THE GRAPH HERE IS A CHEAP ONE, for a number beside a name and for an arrow. The bots' own walks use
// m59-map.mjs findPath, whose first question takes seconds of geometry: too long inside a gateway that
// has leases to keep alive.
const graphs = new WeakMap();
function graphOf(map) {
  if (graphs.has(map)) return graphs.get(map);
  const out = new Map(), add = (from, to, exit) => {
    if (!roomOf(map, from) || !roomOf(map, to) || Number(from) === Number(to)) return;
    const row = out.get(Number(from)) ?? out.set(Number(from), new Map()).get(Number(from));
    if (!row.has(Number(to))) row.set(Number(to), exit);
  };
  const rooms = Object.values(map?.rooms ?? {});
  for (const r of rooms) {
    for (const g of list(r.goExits)) if (!g.locked && g.to != null) add(r.num, g.to, { kind: 'door', row: g.row, col: g.col });
    for (const e of list(r.edgeExits)) if (e.to != null) add(r.num, e.to, { kind: 'edge', leave: e.leaveName ?? LEAVE_NAME[e.leave], condition: e.condition ?? null });
  }
  // Walking north out of A into B means B's south edge leads back, unless B has no edges of its own.
  const back = { north: 'south', south: 'north', east: 'west', west: 'east' };
  for (const r of rooms) for (const e of list(r.edgeExits))
    if (e.to != null && !e.condition && list(roomOf(map, e.to)?.edgeExits).length) add(e.to, r.num, { kind: 'edge', leave: back[e.leaveName ?? LEAVE_NAME[e.leave]], condition: null });
  graphs.set(map, out);
  return out;
}

/** Every room's distance from one, never through a room nobody may enter. */
function hopsFrom(map, from) {
  const graph = graphOf(map), hops = new Map([[Number(from), 0]]), queue = [Number(from)], prev = new Map();
  for (let i = 0; i < queue.length; i++) {
    if (i > 0 && hazardReason(queue[i])) continue;
    const wall = i > 0 ? SPELL_WALLS.get(queue[i]) : null, came = prev.get(queue[i]) === wall?.alone;      // no way from one half to the other
    for (const to of graph.get(queue[i])?.keys() ?? []) if (!hops.has(to) && !(wall && came !== (to === wall.alone))) { hops.set(to, hops.get(queue[i]) + 1); prev.set(to, queue[i]); queue.push(to); }
  }
  return { hops, prev };
}
const routes = new WeakMap();
function routesFrom(map, from) {
  const kept = routes.get(map) ?? routes.set(map, new Map()).get(map), num = Number(from);
  if (!kept.has(num)) { if (kept.size > 64) kept.delete(kept.keys().next().value); kept.set(num, hopsFrom(map, num)); }
  return kept.get(num);
}

/** The rooms from one to another, both included; null when no way is known. */
export function routeBetween(map, from, to) {
  if (!roomOf(map, from) || !roomOf(map, to)) return null;
  const { hops, prev } = routesFrom(map, from);
  if (!hops.has(Number(to))) return null;
  const way = [Number(to)];
  while (way[0] !== Number(from)) way.unshift(prev.get(way[0]));
  return way;
}

/** Where somebody in trouble goes: `from` itself when nothing can fight there, else the nearest inn or sanctuary; null when no way is known. */
export function safeRoomFrom(map, from) {
  if (roomOf(map, from)?.flags & ROOM_NO_COMBAT) return Number(from);
  if (!roomOf(map, from)) return null;
  const { hops } = routesFrom(map, from);
  return [...Object.values(CITY_INNS).map(x => x.inn), 1001, 1011, ...JUNGLE_SANCTUARIES].filter(n => hops.has(n) && !hazardReason(n)).sort((a, b) => hops.get(a) - hops.get(b))[0] ?? null;
}

/** The square to leave by, toward `to`: { col, row, to, to_name, rooms_left }, or null. `at` picks the nearest of a long edge. */
export function nextExitSquare(map, from, to, at = null) {
  const way = routeBetween(map, from, to);
  if (!way || way.length < 2) return null;
  const here = roomOf(map, from), next = way[1], exit = graphOf(map).get(Number(from)).get(next);
  const said = square => ({ col: square?.col ?? null, row: square?.row ?? null, to: next, to_name: roomOf(map, next)?.name ?? null, rooms_left: way.length - 1 });
  if (exit.kind === 'door') return said(exit);
  let squares = [];
  try {
    squares = list(here.roo?.edgeApproaches?.[exit.leave]).map(([x, y]) => ({ col: Math.floor(x / 64), row: Math.floor(y / 64) }))
      .filter(p => { const e = selectedEdgeAt(here, exit.leave, p); return !e || Number(e.to) === next; });
  } catch { /* the middle of the edge below */ }
  if (!squares.length) {
    const side = exit.leave === 'west' || exit.leave === 'east';
    if (!(here.rows > 0 && here.cols > 0)) return said(null);
    return said(side ? { col: exit.leave === 'west' ? 1 : here.cols, row: Math.ceil(here.rows / 2) } : { col: Math.ceil(here.cols / 2), row: exit.leave === 'north' ? 1 : here.rows });
  }
  const far = p => at ? Math.hypot(p.col - at.col, p.row - at.row) : 0;
  return said(at ? squares.reduce((a, b) => far(b) < far(a) ? b : a) : squares[squares.length >> 1]);
}

export function placesOf(map, { q = '', from = null, limit = 1000 } = {}) {
  const want = String(q ?? '').trim().toLowerCase();
  const { hops } = from !== null && roomOf(map, from) ? routesFrom(map, from) : { hops: new Map() };
  const found = Object.values(map?.rooms ?? {}).filter(r => r?.num > 0 && r.name && (!want || String(r.name).toLowerCase().includes(want) || String(r.num) === want))
    .map(r => { const why = hazardReason(r.num); return { room: r.num, name: r.name, area: null, hops: hops.get(r.num) ?? null, refused: why ? `never sent there: ${why}` : null }; });
  found.sort((a, b) => (a.hops ?? 1e9) - (b.hops ?? 1e9) || a.name.localeCompare(b.name) || a.room - b.room);
  return { schema: PLACES_SCHEMA, total: found.length, places: found.slice(0, Math.max(1, Math.min(1000, limit))) };
}

/** How far a traveller is: `crossed` rooms behind him, `left` to go. `seen` is the rooms he was in, in order. */
export function journeyProgress(map, { here, name = null, to, crossed = 0 }) {
  const way = map && to ? routeBetween(map, here, to) : null;
  return { room: here, room_name: name ?? roomOf(map, here)?.name ?? null, crossed, left: way ? way.length - 1 : null,
    destination: to ?? null, destination_name: to ? roomOf(map, to)?.name ?? null : null };
}
