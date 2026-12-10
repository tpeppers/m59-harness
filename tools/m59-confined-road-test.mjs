// Offline: m59-confined-road.mjs against the real map. Pins the Scooter 2026-12-10 shape (544 -> 113 with 554 missing),
// its fix (554 added: no gap), and the silent cases the confinement gate in Autopilot.travel owns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMap } from './m59-map.mjs';
import { confinedRoadGap } from './m59-confined-road.mjs';

const map = loadMap();
const BARLOQUE = [102, 101, 103, 104, 106, 109, 110, 113];
const ILERIA = [544, 564, 563, 583, 593, ...BARLOQUE];   // the touch-train ileria band as it was on prod

test('Scooter 2026-12-10: 544 -> 113 under the ileria band names 554 as the missing room', () => {
  const gap = confinedRoadGap(map, 544, 113, ILERIA);
  assert.ok(gap, 'a gap is reported');
  assert.deepEqual(gap.outside, [554]);
  assert.equal(gap.road[0], 544); assert.equal(gap.road.at(-1), 113);
  assert.match(gap.why, /554/);
});

test('with 554 in the band, there is no gap', () => {
  assert.equal(confinedRoadGap(map, 544, 113, [...ILERIA, 554]), null);
});

test('the fungus band (563 station) reaches 113 inside itself', () => {
  assert.equal(confinedRoadGap(map, 563, 113, [563, 583, 593, ...BARLOQUE]), null);
});

test('silent: no confinement, empty confinement, start or destination outside, already there', () => {
  assert.equal(confinedRoadGap(map, 544, 113, null), null);
  assert.equal(confinedRoadGap(map, 544, 113, []), null);
  assert.equal(confinedRoadGap(map, 554, 113, ILERIA), null, 'start outside: not this module');
  assert.equal(confinedRoadGap(map, 544, 39, ILERIA), null, 'destination outside: the travel gate refuses that');
  assert.equal(confinedRoadGap(map, 113, 113, ILERIA), null);
});

test('a single-room confinement with the destination elsewhere in it: no exit chain, gap reported', () => {
  const gap = confinedRoadGap(map, 544, 113, [544, 113]);
  assert.ok(gap);
  assert.ok(gap.outside.length >= 5, JSON.stringify(gap.outside));
});

test('the town trip checks the gap before it walks, and drops with a hold rather than retrying', () => {
  const src = readFileSync(new URL('./autopilot/town-trip.mjs', import.meta.url), 'utf8');
  const at = src.indexOf('confinedRoadGap(this.s.world?.map');
  const walk = src.indexOf("await this.travel(trip.target.room, { origin: keeperOrigin('town_trip')");
  assert.ok(at > 0 && walk > at, 'the check comes before the walk');
  assert.match(src.slice(at, walk), /dropTownTrip\(\{[\s\S]*holdMs: CONFINED_ROAD_HOLD_MS/);
  assert.match(src.slice(at, walk), /return false;/);
});
