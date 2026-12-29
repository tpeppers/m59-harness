// A JOURNEY THAT STARTS INSIDE A ROOM STILL RIDES THE ROOM'S TRACK. Offline: real rideTrack and
// tracksLeavingBy over a temporary book; no socket, no roster.
//
// Kardde's Canyon (49), prod 2026-10-19: every re-issued or resumed walk to 45 began mid-room, so
// rideTrack was asked for `49:?>45` (no entry door), found nothing, and the crossing was planned
// bare into the fence pocket at r20-23 c17-18 — 40 to 67 minutes per character against a crossing
// the threaded 49:593>45 does in under a minute.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(tmpdir(), 'm59-track-midroom-'));
process.env.M59_EVIDENCE_DIR = dir;
process.env.M59_UPTIME_FILE = path.join(dir, 'uptime.jsonl');
process.env.M59_TRACKS = path.join(dir, 'tracks.json');
process.env.M59_TRACK_STRIKES = path.join(dir, 'strikes.json');
const { Session } = await import('./m59-game.mjs');
const { tracksLeavingBy } = await import('./m59-tracks.mjs');

const { readFileSync } = await import('node:fs');
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const wp = (col, row = 3) => ({ x: col * 64 + 32, y: row * 64 + 32 });
const geo = { rows: 9, cols: 9, walkable: (r, c) => r >= 1 && r <= 9 && c >= 1 && c <= 9,
              canMove: (_r, _c, _r2, _c2, o) => !!o?.fine };

function fixture({ tracks, strikes = {}, at = wp(2) }) {
  writeFileSync(process.env.M59_TRACKS, JSON.stringify({ tracks }));
  writeFileSync(process.env.M59_TRACK_STRIKES, JSON.stringify({ strikes }));
  const f = { moves: [] };
  const exitX = new Set(Object.values(tracks).map(t => t.waypoints.at(-1).x));
  const c = { room: { id: 1, objects: new Map() }, self: { ...at, row: Math.floor(at.y / 64), col: Math.floor(at.x / 64) },
    state: 'game', selfId: 1, vitals: () => ({ health: { value: 100, max: 100 } }),
    stats() {}, waitFor: async () => ({}), face() {} };
  const s = Object.assign(Object.create(Session.prototype), {
    client: c, world: { room: { num: 49 }, geometry: geo }, movementGeneration: 0,
    need: () => c, pacer: { submit: async (_l, fn) => fn() },
    movementWasCancelled(g) { return this.movementGeneration !== g; }, cancelledMovementTokens: new Set(),
    stepFine: async (x, y) => {
      f.moves.push([x, y]);
      c.self = { x, y, row: Math.floor(y / 64), col: Math.floor(x / 64) };
      if (exitX.has(x)) { c.room.id++; return { left_room: true }; }
      return { arrived: true };
    },
    walkFine: async (x, y) => s.stepFine(x, y),
    walkTo: async () => ({ arrived: true }),
  });
  return { f, s };
}

// tracksLeavingBy: every door in, one door out, struck ones left out.
{
  const t = { waypoints: [wp(2), wp(4)] };
  const found = tracksLeavingBy(49, 45, { '49:593>45': t, '49:50>45': t, '49:593>50': t, '50:49>45': t, '49:?>45': t },
                                { '49:50>45': 3 });
  ok(found.map(o => o.from).sort().join() === '593,', 'only tracks in this room out by this door, struck one excluded, ? is null');
}

// The incident: no entry door, one threaded track out by 45. It is ridden, not planned bare.
{
  const { f, s } = fixture({ tracks: { '49:593>45': { waypoints: [wp(2), wp(3), wp(4)] } } });
  const r = await s.rideTrack(null, 45);
  ok(r.rode === true && r.left_room === true, `a mid-room journey rides 49:593>45: ${JSON.stringify(r)}`);
  ok(f.moves.length >= 2, 'it walked the stations');
}

// Two tracks out by the same door: the one whose stations are nearest is the one ridden.
{
  const near = { waypoints: [wp(2, 6), wp(3, 6), wp(6, 6)] };
  const far = { waypoints: [wp(8, 1), wp(8, 2), wp(7, 2)] };
  const { f, s } = fixture({ tracks: { '49:50>45': far, '49:593>45': near }, at: wp(2, 6) });
  const r = await s.rideTrack(null, 45);
  ok(r.rode === true && f.moves.at(-1)[0] === wp(6, 6).x, `the nearer track is ridden: ${JSON.stringify(f.moves)}`);
}

// A struck-out track is not ridden mid-room either — the strike still means what it meant.
{
  const { s } = fixture({ tracks: { '49:593>45': { waypoints: [wp(2), wp(3), wp(4)] } }, strikes: { '49:593>45': 3 } });
  const r = await s.rideTrack(null, 45);
  ok(r.rode === false && r.why === 'no track', `a struck track stays retired: ${JSON.stringify(r)}`);
}

// A journey that DID come in by a door still asks for its own track first.
{
  const { s } = fixture({ tracks: { '49:593>45': { waypoints: [wp(2), wp(3), wp(4)] } } });
  const r = await s.rideTrack(593, 45);
  ok(r.rode === true, 'the exact key still rides');
}

// A TRACK IS BOARDED AT THE STATION'S OWN SQUARE. The conversion used to add one to the row and the
// column. Streets of Tos (50) into Frisconar's (53): the track's last station is the shop door, r25c24,
// and the body was sent to r26c25, up on the block behind the wall, so it paced to and fro at the door.
// The door and the walls here are the real room's.
{
  const { sharedRoomGeometry } = await import('./m59-roo.mjs');
  const map = JSON.parse(readFileSync(new URL('../substrate/m59-map.json', import.meta.url), 'utf8'));
  const tos = sharedRoomGeometry(map.rooms[50]), door = { x: 1584, y: 1625 };
  const { s } = fixture({ tracks: { '49:52>53': { waypoints: [{ x: 1251, y: 2768 }, door] } }, at: wp(24, 30) });
  s.world.geometry = tos;
  const boarded = [];
  s.walkTo = async (col, row) => { boarded.push({ col, row }); s.client.self = { ...wp(col, row), row, col }; return { arrived: true }; };
  await s.rideTrack(null, 53);
  assert.deepEqual(boarded, [{ col: 24, row: 25 }], 'boarded on the door square, not one down and one right of it');
  ok(map.rooms[50].goExits.some(e => e.to === 53 && e.row === boarded[0].row && e.col === boarded[0].col), 'which is a door of the room');
}

// A LAST STATION CAN BE THE CROSSING ITSELF, OUTSIDE THE GRID. The Twisted Wood (597) into 587: col 0, row 5. Sent
// there, walkTo has no plan, walks the body's own trail back into the wood and sticks there (80 s, 2026-12-29).
// The room, its track and its walls here are the real ones; so is every walk.
{
  const { bastionHarness } = await import('./fixtures/bastion-fallback-client.mjs');
  const real = JSON.parse(readFileSync(new URL('../substrate/m59-tracks.json', import.meta.url), 'utf8')).tracks['597:596>587'];
  writeFileSync(process.env.M59_TRACKS, JSON.stringify({ tracks: { '597:596>587': real } }));
  writeFileSync(process.env.M59_TRACK_STRIKES, JSON.stringify({ strikes: {} }));
  ok(real.waypoints.at(-1).x < 64, 'the last station lies outside the grid');
  const h = await bastionHarness();
  for (const from of [null, 596]) {
    const f = h.fixture({ from: { room: 597, ...wp(18, 21) } }, { maxPackets: 900, maxMs: 60000 });
    for (const [col, row] of [[14, 22], [8, 24], [7, 23], [10, 17], [7, 11], [1, 7]]) await f.s.walkTo(col, row, { maxSteps: 120 });
    assert.deepEqual([f.c.self.col, f.c.self.row], [1, 7], 'he stands beside the door, his trail behind him');
    const before = f.packets.length;
    const r = await f.s.rideTrack(from, 587);
    const sent = f.packets.slice(before);
    ok(r.rode === true && sent.length <= 3, `to the crossing, not back: ${JSON.stringify({ r, sent: sent.length })}`);
    ok(sent.every(p => p.x <= 2 * 64 + 63) && sent.at(-1).x < 64, 'every step stays at the door, the last one is the crossing');
  }
}

console.log(`m59-track-midroom-test: ${passed} passed`);
