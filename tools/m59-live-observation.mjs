// WHERE A CHARACTER IS AND WHAT IS AROUND IT, WHOEVER IS PLAYING IT.
//
// `/rts/v1/read` (C&C, the atlas, the web pages) asks this once per frame. The broker hands in the
// looks it has plus a few facts per agent; this chooses CONTENTS and POSITION separately, says where
// each came from and how old it is, and keeps the row through a change of control.
//
//   contents  the room view of the connected keeper (or of the keeper that watches a person), at most
//             3 s old. Otherwise `none`: `objects` and `exits` are EMPTY and the last known creatures
//             go to `held_objects`, for display only, so no reader can click on something old.
//   position  first match: keeper, watcher, the person's own client file, another fleet character that
//             sees them, the last known one (`held`).
//
// THREE RULES THAT ARE NOT OBVIOUS:
//   * Field presence proves nothing. A disconnected keeper still answers from memory with
//     in_game:true, so `connected`, `in_game`, the pid and the age must all agree.
//   * A person's own walking is never echoed by the server. A watcher knows it only when the proxy
//     copies it (`self_forward`); without that, the watcher's idea of "me" is where they came in.
//   * Never go back in time: a source older than what was already published, and more than a square
//     away from it, is passed over.
//
// No sockets and no broker import. The only file reads are in `clientReader`, two small files of one pid.
//
// facts(agent) -> { holder:'keeper'|'person', watchActive, transferring, claimPid, account, character,
//   server, connected, inGame, keeperPid, currentKeeperPid, roomViewAt, selfPosAt, selfForward,
//   loggedOff, legacyKeeper }
//   roomViewAt    when the broker received the room view that `looks[agent]` was made from.
//   selfPosAt     when the keeper last learned its own position (own move, turn, or entering a room).
//   transferring  also true while a keeper is starting or is about to be started.
//   loggedOff     a CONFIRMED logoff or dormancy with nobody playing. It ends the row at once.
//   legacyKeeper  the keeper does not report the new fields; `connected`/`inGame` then come from the
//                 broker's own liveness sample.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGuideRequest } from './m59-guide-format.mjs';
import { dirName } from './m59-world.mjs';
import { canonicalRoomWire, sameRoomWire } from './m59-room-wire.mjs';

export const CONTENTS_FRESH_MS = 3000;
export const CLIENT_FRESH_MS = 6000;
export const HOLD_MS = 10_000;          // the last known row, normally
export const HANDOFF_HOLD_MS = 60_000;  // the same, while control is changing hands
const CLOCK_SKEW_MS = 1000, WIRE = 64;

export const wireFromNative = v => Math.floor(v / 16) + 64;

// resource id -> every map room that uses it. Eight resources are shared by two rooms.
export function indexRooms(map) {
  const index = new Map();
  for (const room of Object.values(map?.rooms ?? {})) {
    if (!room?.roomRsc) continue;
    if (!index.has(room.roomRsc)) index.set(room.roomRsc, []);
    index.get(room.roomRsc).push(room);
  }
  return index;
}

const age = (at, now) => Number.isFinite(at) && at > 0 ? now - at : Infinity;
const fresh = (at, now, limit) => { const a = age(at, now); return a >= -CLOCK_SKEW_MS && a <= limit; };
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && a !== '' && a.toLowerCase() === b.toLowerCase();
// One side may name the port and the other not.
const sameServer = (a, b) => sameText(a, b) || (typeof a === 'string' && typeof b === 'string' &&
  a.includes(':') !== b.includes(':') && sameText(a.split(':')[0], b.split(':')[0]));
const wireOf = place => canonicalRoomWire(place?.wire);
const sameRoom = (a, b) => !!a && !!b && (wireOf(a) && wireOf(b) ? sameRoomWire(a.wire, b.wire) : a.room?.num === b.room?.num);
const point = p => ({ x: Number.isFinite(p.x) ? p.x : p.col * WIRE + WIRE / 2, y: Number.isFinite(p.y) ? p.y : p.row * WIRE + WIRE / 2 });
function squaresApart(a, b) {
  if (!sameRoom(a, b)) return Infinity;
  const p = point(a.you), q = point(b.you);
  return Math.hypot(p.x - q.x, p.y - q.y) / WIRE;
}
const placeOf = (look, extra) => ({ room: look.room, wire: canonicalRoomWire(look.room_wire), you: look.you, ...extra });

// A look counts as a room view only if it is one. `keeperView` marks the ones it had to patch
// together from the keeper's slower state answer, and those carry no creatures.
const hasRoomView = look => !!look && !look.error && !look.stale_render && !look.you_source && look.room_view_lag_ms == null &&
  Array.isArray(look.objects) && look.room?.num != null && Number.isFinite(look.you?.col) && Number.isFinite(look.you?.row);

export function contentsAreLive(look, f, now) {
  if (!hasRoomView(look) || !fresh(f.roomViewAt, now, CONTENTS_FRESH_MS)) return false;
  if (f.connected !== true || f.inGame !== true || f.transferring || f.loggedOff) return false;
  if (f.legacyKeeper) return f.holder !== 'person';
  if (!f.keeperPid || f.keeperPid !== f.currentKeeperPid) return false;
  return f.holder !== 'person' || f.watchActive === true;
}

export class LiveObservation {
  constructor({ now = Date.now, roomsByResource, readClient = () => null, selfForward = () => true } = {}) {
    this.now = now;
    this.rooms = typeof roomsByResource === 'function' ? roomsByResource : resource => roomsByResource?.get(resource);
    this.readClient = readClient;
    this.selfForward = selfForward;
    this.memory = new Map();   // agent -> { character, base, contents, last, liveAt, handoffAt }
  }

  forget(agent) { this.memory.delete(agent); }

  // looks: { agent: look | {error} }. Returns a new object; no input is changed.
  compose(looks, facts) {
    const now = this.now(), out = Object.create(null), frame = [];
    const guarded = (agent, run) => {
      try { return run(); }
      catch (e) { out[agent] = { error: `observation: ${String(e?.message ?? e).slice(0, 200)}` }; return null; }
    };
    // Everybody's contents first: a fleetmate may be the witness for somebody else.
    for (const [agent, look] of Object.entries(looks ?? {})) {
      const entry = guarded(agent, () => this._contents(agent, look, facts(agent) ?? {}, now));
      if (entry) frame.push(entry);
    }
    for (const entry of frame) guarded(entry.agent, () => { out[entry.agent] = this._row(entry, frame, now); });
    return out;
  }

  _contents(agent, look, f, now) {
    if (f.loggedOff) this.forget(agent);
    let m = this.memory.get(agent);
    if (m && f.character && m.character !== f.character) m = null;   // another character on this account
    if (!m) { m = { character: f.character ?? null, liveAt: 0, handoffAt: 0 }; if (!f.loggedOff) this.memory.set(agent, m); }
    if (f.holder === 'person' || f.claimPid || f.transferring) m.handoffAt = now;
    const live = contentsAreLive(look, f, now);
    if (live) {
      const place = placeOf(look), before = m.contents;
      const at = Math.min(f.roomViewAt, now);
      m.contents = { ...place, at, objects: look.objects, since: before && sameRoom(before, place) ? before.since : at };
      m.base = look;
    }
    return { agent, look, f, m, live };
  }

  _row({ agent, look, f, m, live }, frame, now) {
    if (f.loggedOff) return { error: 'character has left the game' };
    const person = f.holder === 'person';
    const seen = live ? m.contents : null;
    const client = person ? this._client(f, m, seen, now) : null;
    const candidates = [];
    if (live && !person) candidates.push({ ...placeOf(look), source: 'keeper', at: seen.at });
    if (live && person) {
      const own = { ...placeOf(look), source: 'watcher', at: Math.min(Math.max(f.selfPosAt || 0, seen.since), now) };
      const apart = client ? squaresApart(client, own) : 0;
      if (f.selfForward === true && this.selfForward(agent) !== false && !(client && client.at - own.at >= 3000 && apart > 1)) {
        // Standing still sends nothing. The client's own report of the same square is what keeps the age honest.
        if (client && apart <= 1) own.at = Math.max(own.at, client.at);
        candidates.push(own);
      }
    }
    if (client) candidates.push(client);
    const witness = this._witness(agent, f, client ?? m.last, frame);
    if (witness) {
      candidates.push(witness);
      // A server save renumbers everybody; the fleetmate's newer view has the number now in use.
      if (client && witness.at > client.at && sameRoom(client, witness)) client.you = { ...client.you, object_id: witness.you.object_id };
    }

    const held = m.last && now <= Math.max(m.liveAt + HOLD_MS, Math.min(m.liveAt + HANDOFF_HOLD_MS, m.handoffAt + HOLD_MS)) ? m.last : null;
    const goesBack = c => c.source !== 'keeper' && held && c.at < held.at && squaresApart(c, held) > 1;
    let place = candidates.find(c => !goesBack(c)), quality = 'live';
    if (place) {
      m.last = place; m.liveAt = now;
    } else {
      quality = 'held';
      place = held;
      if (seen) {
        // A watched person whose steps nobody reports (old proxy and no client file). They are in the
        // world, so the row stays, with the place where they were last put and its true age.
        const own = { ...placeOf(look), at: Math.min(Math.max(f.selfPosAt || 0, seen.since), now) };
        if (!place || own.at > place.at || !sameRoom(place, own)) place = own;
        m.last = place; m.liveAt = now;
      }
      if (!place) return { error: look?.error ? String(look.error).slice(0, 240) : 'no current observation of this character' };
      place = { ...place, source: 'last' };
    }
    return this._compose({ look, f, m, place, quality, contentsLive: !!seen && sameRoom(seen, place) });
  }

  _compose({ look, f, m, place, quality, contentsLive }) {
    const observation = {
      holder: f.holder === 'person' ? 'person' : 'keeper',
      contents: { source: contentsLive ? (f.holder === 'person' ? 'watcher' : 'keeper') : 'none',
        quality: contentsLive ? 'live' : 'none', at_ms: m.contents?.at ?? 0 },
      position: { source: place.source, quality, at_ms: Math.max(0, Math.round(place.at)) },
    };
    if (contentsLive && (place.source === 'keeper' || place.source === 'watcher')) return { ...look, observation };

    const { error: _e, stale_render: _s, you_source: _y, room_view_lag_ms: _l, room_view_note: _n,
      room_binding_note: _b, room_wire: _w, held_objects: _h, ...base } = look && !look.error ? look : (m.base ?? {});
    // Appearance is not in a client file; keep the last one seen for this body.
    const known = contentsLive ? look.you : m.contents?.you ?? m.base?.you ?? {};
    const { note: _note, on_walkable: _walk, ...body } = known;
    const you = { ...body, ...place.you, ...(contentsLive ? { object_id: known.object_id ?? place.you.object_id } : {}) };
    const row = { ...base, room: place.room, ...(place.wire ? { room_wire: place.wire } : {}), you, observation };
    if (contentsLive) {
      // Distances were measured from where the watcher believed the person stood.
      row.objects = look.objects.map(o => ({ ...o, distance: Math.round(Math.hypot(o.col - you.col, o.row - you.row)) }))
        .sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999));
      return row;
    }
    row.objects = []; row.exits = [];
    row.ground_effects = []; row.combat = null; row.target = null;
    row.held_objects = m.contents && sameRoom(m.contents, place) && age(m.contents.at, this.now()) <= HANDOFF_HOLD_MS
      ? m.contents.objects : [];
    return row;
  }

  // The claimed client's own file, or null. Identity comes from the roster and the claim, never from
  // "the only client running".
  _client(f, m, seen, now) {
    if (!f.claimPid) return null;
    const r = this.readClient(f.claimPid);
    if (!r?.position || r.pid !== f.claimPid || !fresh(r.at, now, CLIENT_FRESH_MS)) return null;
    if (!sameText(r.account, f.account) || !sameText(r.character, f.character) || !sameServer(r.server, f.server)) return null;
    const matches = this.rooms(r.room_resource) ?? [];
    const previous = [seen, m.last, m.contents].find(p => p && matches.some(room => room.num === p.room?.num));
    const room = matches.length === 1 ? matches[0] : matches.find(x => x.num === previous?.room.num);
    if (!room) return null;
    const x = wireFromNative(r.position.x), y = wireFromNative(r.position.y);
    const col = Math.floor(x / WIRE), row = Math.floor(y / WIRE);
    if (!(col >= 1 && row >= 1 && col <= room.cols && row <= room.rows)) return null;
    const wire = canonicalRoomWire({ resolved_room_num: room.num, room_resource_id: r.room_resource, room_security_u32: r.room_security });
    if (!wire) return null;
    const degrees = Math.round(r.position.angle * 360 / 4096) % 360;
    const place = { source: 'client', at: Math.min(r.at, now), wire,
      room: { num: room.num, name: room.name ?? null, size: { rows: room.rows, cols: room.cols }, size_source: 'world map .roo', resource: room.rooFile },
      you: { object_id: r.player_id, col, row, x, y, angle: r.position.angle, facing: dirName(degrees), facing_degrees: degrees } };
    // The watcher already saw them enter another room; this file was written before that.
    return seen && !sameRoom(seen, place) && r.at < seen.since ? null : place;
  }

  // Another fleet character that has them in view. By NAME: a save can hand an id to somebody else.
  _witness(agent, f, near, frame) {
    let best = null;
    if (!f.character) return null;
    for (const other of frame) {
      if (other.agent === agent || !other.live) continue;
      const seen = other.m.contents;
      if ((near && !sameRoom(near, seen)) || (best && best.at >= seen.at)) continue;
      const found = seen.objects.filter(o => o?.is_player === true && o.name === f.character && Number.isFinite(o.col) && Number.isFinite(o.row));
      if (found.length !== 1) continue;
      const { id, name: _name, distance: _distance, can: _can, is_player: _player, amount: _amount, affordances_source: _source, ...you } = found[0];
      best = { source: 'witness', at: seen.at, room: seen.room, wire: seen.wire, you: { object_id: id, ...you } };
    }
    return best;
  }
}

// ---------------------------------------------------------------- the person's own client files
//
// `native/<pid>.tsv` is what every debug client already writes; `guide/in/<pid>.tsv` is the newer one.
// Only the head and the `P` row of the first are read here. `parseNativeContext` is for the plan pane and
// refuses the whole file over an old click or a bad item row, which would lose the position with it.
export function parseNativePosition(text) {
  if (typeof text !== 'string' || !text.endsWith('\nEND\n')) return null;
  const rows = text.split('\n').map(line => line.split('\t')), h = rows[0];
  if (h.length < 11 || h[0] !== 'M59CTXREQ' || h[1] !== '1') return null;
  const int = (s, max = 0xffffffff) => /^\d{1,16}$/.test(s ?? '') && Number(s) <= max ? Number(s) : NaN;
  const p = rows.find(r => r[0] === 'P');
  const position = p ? { x: int(p[1], 1024 * 1024 - 1), y: int(p[2], 1024 * 1024 - 1), angle: int(p[3], 4095) } : null;
  let record;
  try {
    record = { at: int(h[2], Number.MAX_SAFE_INTEGER), pid: int(h[3]), server: decodeURIComponent(h[4]), account: decodeURIComponent(h[5]),
      character: decodeURIComponent(h[6]), player_id: int(h[7]), room_resource: int(h[9]), room_security: int(h[10]) };
  } catch { return null; }
  if (Object.values(record).some(v => Number.isNaN(v)) || !record.player_id || !record.room_resource) return null;
  return { ...record, position: position && Object.values(position).every(Number.isFinite) ? position : null };
}

// (pid) -> the newer of the two files, or null. Asked for every frame, so an answer is kept 100 ms.
// A file caught in the middle of its rename keeps the previous answer, whose own age still applies.
export function clientReader({ dir, now = Date.now, pidAlive = () => true }) {
  const cache = new Map();
  const read = (file, parse) => { try { return parse(readFileSync(file, 'utf8')); } catch { return null; } };
  return pid => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return null;
    const at = now(), kept = cache.get(pid);
    if (kept && at >= kept.read && at - kept.read < 100) return kept.value;
    for (const [other, entry] of cache) if (at - entry.read > CLIENT_FRESH_MS) cache.delete(other);
    let value = null;
    if (pidAlive(pid)) {
      const found = [read(join(dir, 'guide', 'in', `${pid}.tsv`), text => parseGuideRequest(text, at)),
        read(join(dir, 'native', `${pid}.tsv`), parseNativePosition), kept?.value]
        .filter(r => r && r.pid === pid && fresh(r.at, at, CLIENT_FRESH_MS)).sort((a, b) => b.at - a.at);
      const newest = found[0] ?? null;
      value = newest?.position ? newest : newest && (found.find(r => r.position && r.player_id === newest.player_id &&
        r.room_resource === newest.room_resource && r.room_security === newest.room_security) ?? newest);
    }
    cache.set(pid, { read: at, value });
    return value;
  };
}
