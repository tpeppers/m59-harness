// WHO GOES AFTER WHOM, and whether an order would close a ring: B follows Anna, and Anna is asked to stand round B.
// Nobody in a ring ever arrives, because everybody's place moves with the next one. Pure: names in, a sentence out.
//
//   circleWords(leader, asked, after) -> 'Kermit follows Anna; ...' or null
//
//   leader   whom the new order goes after
//   asked    the names of those who get it
//   after    Map of lower-case name -> the name that one goes after now
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
export const GOES_AFTER = Object.freeze(['follow', 'formation', 'assist']);

/** Whom an order goes after; null for one that stays where it is, a formation on a fixed square among them. */
export const goesAfter = order => order && GOES_AFTER.includes(order.kind) && order.col === undefined ? order.leader ?? null : null;

export function circleWords(leader, asked, after) {
  const been = new Set();
  // Their own old orders do not count: this one takes their place. So a ring is one that comes back to them.
  for (let at = leader; at && !been.has(at.trim().toLowerCase());) {
    been.add(at.trim().toLowerCase());
    if (asked.some(n => same(n, at))) { if (same(at, leader)) return null; break; }      // after himself: said elsewhere
    const next = after.get(at.trim().toLowerCase());
    const back = next && asked.find(n => same(n, next));
    if (back) return `${same(at, leader) ? leader : `${leader} goes after ${at}, who`} follows ${back} already: nobody would get anywhere`;
    at = next;
  }
  return null;
}
