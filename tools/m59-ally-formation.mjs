// WHO STANDS WHERE: a line, a column or a wedge, as squares. Pure: no world, no clock, no socket. The order book
// uses it for bots, the desk and the gateway use it for people, so both stand in one formation.
//
//   formationSquare({ shape, place, at, facing, walkable, steps, leader }) -> { col, row, moved } or null
//
// Places count from 1, by position in the order's `agents`; 1 is the front: the point of a wedge, the head of a
// column, the right end of a line. With a fixed square, place 1 stands ON it. Round a leader, the whole formation
// stands behind him, and his own square is never one of the places.
//
//   facing   0 is east, 90 is north, as everywhere in the harness. `row` grows to the SOUTH.
//   steps    (col, row, toCol, toRow): can that one step be made on foot? Two squares of floor may have a ledge between.
//   moved    the place itself cannot be stood on, and this is the nearest square that can. Say so.
//
// Every place before this one is worked out too. That is what makes the answer the same for everybody who asks,
// in whatever process: two asked separately never get one square.
export const SHAPES_OF_FORMATION = Object.freeze(['line', 'column', 'wedge']);
export const SPACING = 2;          // squares between neighbours: two bodies side by side do not block each other
export const MAX_PLACE = 80;       // 40 bots and 40 people after them
const REPLACE_WITHIN = 3;          // a blocked place is replaced by a square at most this far off

const apart = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));

/** The place before anybody asks whether it can be stood on. May be off the map. */
export function idealPlace({ shape, place, at, facing = 90, leader = null }) {
  const turn = facing * Math.PI / 180, ahead = { col: Math.cos(turn), row: -Math.sin(turn) }, right = { col: -ahead.row, row: ahead.col };
  const n = place - 1;
  let back = 0, side = 0;
  if (shape === 'column') back = n;
  else if (shape === 'wedge') { back = Math.ceil(n / 2); side = n === 0 ? 0 : n % 2 ? back : -back; }
  else side = -n;                                       // a line runs to the left from its right end
  if (leader) { back += 1; if (shape === 'line') side += 1; }   // one row behind him; a line begins at his right hand
  const from = leader ?? at;
  return { col: Math.round(from.col + SPACING * (side * right.col - back * ahead.col)),
           row: Math.round(from.row + SPACING * (side * right.row - back * ahead.row)) };
}

/**
 * A square beyond a wall is near on the map and a long walk away, and whoever stands there stands alone. So only a
 * square counts that can be walked to from the front without going far round, over no ledge that `steps` knows. The answer
 * must not depend on who asks, so neither does the distance. Clear ground between costs a glance; only else it is walked.
 */
const ROUND = 24, DETOUR = 6;      // squares: looked at from the front, and walked more than the straight way
function sideOf(from, walkable, steps) {
  if (!walkable(from.col, from.row)) return () => true;      // the leader stands where nobody can: then nobody can say
  const seen = new Map([[`${from.col},${from.row}`, 0]]), next = [from]; let i = 0;
  const step = (p, dc, dr) => walkable(p.col + dc, p.row + dr) && (!dc || !dr || walkable(p.col + dc, p.row) || walkable(p.col, p.row + dr)) && steps(p.col, p.row, p.col + dc, p.row + dr);   // not between two corners that touch
  const glance = to => { let p = from; while (apart(p, to)) { const dc = Math.sign(to.col - p.col), dr = Math.sign(to.row - p.row); if (!step(p, dc, dr)) return false; p = { col: p.col + dc, row: p.row + dr }; } return true; };
  return to => {
    if (apart(from, to) > ROUND || glance(to)) return true;
    for (const k = `${to.col},${to.row}`; !seen.has(k) && i < next.length; i++) {
      const p = next[i], far = seen.get(`${p.col},${p.row}`) + 1;
      for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
        const q = { col: p.col + dc, row: p.row + dr }, key = `${q.col},${q.row}`;
        if (seen.has(key) || q.col < 1 || q.row < 1 || apart(q, from) > ROUND || !step(p, dc, dr)) continue;
        seen.set(key, far); next.push(q);
      }
    }
    return (seen.get(`${to.col},${to.row}`) ?? Infinity) <= apart(from, to) + DETOUR;
  };
}

export function formationSquare({ shape, place, at = null, facing = 90, walkable = () => true, steps = () => true, leader = null }) {
  const from = leader ?? at;
  if (!SHAPES_OF_FORMATION.includes(shape) || !Number.isSafeInteger(place) || place < 1 || place > MAX_PLACE || !from) return null;
  const taken = new Set(leader ? [`${leader.col},${leader.row}`] : []);
  let near = leader ? sideOf(leader, walkable, steps) : () => true;      // on this side of the wall, seen from the front
  const free = p => p.col >= 1 && p.row >= 1 && !taken.has(`${p.col},${p.row}`) && walkable(p.col, p.row) && near(p);
  let answer = null;
  for (let n = 1; n <= place; n++) {
    const want = idealPlace({ shape, place: n, at, facing, leader });
    let got = free(want) ? want : null;
    for (let r = 1; !got && r <= REPLACE_WITHIN; r++) {
      const ring = [];
      for (let dc = -r; dc <= r; dc++) for (let dr = -r; dr <= r; dr++) {
        const p = { col: want.col + dc, row: want.row + dr };
        if (apart(p, want) === r && free(p)) ring.push(p);
      }
      // The straight neighbours before the corners; then a fixed order, so everybody picks the same.
      ring.sort((a, b) => Math.hypot(a.col - want.col, a.row - want.row) - Math.hypot(b.col - want.col, b.row - want.row) || a.col - b.col || a.row - b.row);
      got = ring[0] ?? null;
    }
    if (got) taken.add(`${got.col},${got.row}`);
    if (n === 1 && !leader && got) near = sideOf(got, walkable, steps);
    if (n === place) answer = got ? { ...got, moved: apart(got, want) > 0 } : null;
  }
  return answer;
}

/**
 * Which way a leader looks, from where he walked: the eight points of the compass, and only after two squares, so
 * that a step to the side does not turn everybody round. `was` is the last answer ({at, facing}) or null.
 */
export function headingOf(was, at, first = 90) {
  if (!was) return { at: { ...at }, facing: first };
  const dc = at.col - was.at.col, dr = at.row - was.at.row, far = Math.max(Math.abs(dc), Math.abs(dr));
  if (far < 2) return was;
  if (far > 12) return { at: { ...at }, facing: was.facing };      // another room, or carried off: not a direction
  return { at: { ...at }, facing: (Math.round(Math.atan2(-dr, dc) / (Math.PI / 4)) * 45 + 360) % 360 };
}
