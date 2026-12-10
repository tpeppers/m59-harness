// A CONFINEMENT THAT CANNOT REACH ITS OWN TOWN: SAY SO ONCE, DO NOT WALK AT IT EVERY FIVE SECONDS.
//
//   import { confinedRoadGap } from './m59-confined-road.mjs';
//   node tools/m59-confined-road-test.mjs          offline, the real map
//
// Scooter (t21), prod 2026-12-10: farming 544 Valley of Ileria under the touch-train band's confinement
// [544, 564, 563, 583, 593, 102, 101, 103, 104, 106, 109, 110, 113]. The keeper's own town trip to 113 (the Royal
// Blacksmith, inside the confinement) planned 7 legs, 544 > 554 > 564 > 563 > 583 > 593 > 102 > 113, and the step guard
// refused the first hop, 544 -> 554, because 554 is not in the list. `route_progressing_exits_exhausted`, 0 legs, 5 ms,
// re-issued every 5 s (town-trip.mjs "Physical route failures get a short retry delay"): about 450 refusals in 40
// minutes, and the trip's commitment held the body, so 0 kills. A hand-placed drop with a one-hour hold was the only
// thing that stopped it, and the next keeper handoff forgot the hold and the loop started again 16 s later.
//
// The same shape stranded Floyd in Ukgoth on 2026-12-09 (confined [599, 153], every exit an edge out of it) and Lew on
// 2026-12-06 (544 without 564). It is a fact about the ROOM GRAPH: if no chain of exits stays inside the confinement, no
// journey can, so retrying is not patience, it is a loop. That is decidable before anything walks, from the map alone.
//
// WHAT THIS ANSWERS: null when there is nothing to say (no confinement, a start or destination outside it -- the
// confinement gate in Autopilot.travel owns those -- or a chain of exits that stays inside); otherwise the fewest rooms
// outside the list that any road crosses, which is exactly what the operator has to add.
//
// A NECESSARY CONDITION, NOT A ROUTE. Rooms joined by an exit may still be impassable to the mover; this never says a
// road EXISTS, only that none can. COORDINATES: none; room numbers only.

function neighbours(map, n) {
  const room = map?.rooms?.[n];
  if (!room) return [];
  const out = new Set();
  for (const e of [...(room.edgeExits ?? []), ...(room.goExits ?? [])]) {
    const to = Number(e?.to);
    if (Number.isFinite(to) && to > 0 && to !== Number(n) && map.rooms[to]) out.add(to);
  }
  return [...out];
}

function shortestRoad(map, from, to, allowed = null) {
  const prev = new Map([[from, null]]), queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (n === to) break;
    for (const m of neighbours(map, n)) {
      if (prev.has(m) || (allowed && !allowed.has(m))) continue;
      prev.set(m, n); queue.push(m);
    }
  }
  return prev.has(to) ? unwind(prev, to) : null;
}

// The road that leaves the confinement through the FEWEST rooms (0-1 BFS: a room inside costs 0, outside 1), so the
// answer is the shortest list the operator would have to add. A plain shortest road names whichever of two equally short
// roads the queue met first -- for 544 -> 113 that was 552 > 562 > 108 instead of 554.
function fewestOutsideRoad(map, from, to, inside) {
  const cost = new Map([[from, 0]]), prev = new Map([[from, null]]), deque = [from];
  while (deque.length) {
    const n = deque.shift();
    if (n === to) break;
    for (const m of neighbours(map, n)) {
      const c = cost.get(n) + (inside.has(m) ? 0 : 1);
      if (cost.has(m) && cost.get(m) <= c) continue;
      cost.set(m, c); prev.set(m, n);
      if (inside.has(m)) deque.unshift(m); else deque.push(m);
    }
  }
  return prev.has(to) ? unwind(prev, to) : null;
}

function unwind(prev, to) {
  const road = [];
  for (let n = to; n != null; n = prev.get(n)) road.unshift(n);
  return road;
}

/**
 * `confine` is the keeper's `confineRooms`. Returns null, or
 * `{ from, to, outside: [rooms], road: [from ... to] | null, why }` when no exit chain stays inside it.
 */
export function confinedRoadGap(map, from, to, confine) {
  if (!Array.isArray(confine) || !confine.length || !map?.rooms) return null;
  const inside = new Set(confine.map(Number).filter(Number.isFinite));
  from = Number(from); to = Number(to);
  if (!inside.has(from) || !inside.has(to) || from === to) return null;
  if (shortestRoad(map, from, to, inside)) return null;
  const road = fewestOutsideRoad(map, from, to, inside);
  const outside = road ? road.filter(n => !inside.has(n)) : [];
  return {
    from, to, outside, road,
    why: road
      ? `no chain of exits from ${from} to ${to} stays inside the confinement; the road crosses ` +
        `${outside.join(', ')}, which ${outside.length === 1 ? 'is' : 'are'} not in it`
      : `${to} cannot be reached from ${from} through any exits at all`,
  };
}
