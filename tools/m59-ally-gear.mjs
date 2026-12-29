// WHAT A PERSON TOLD A BOT TO WEAR, OR TO TAKE OFF, STAYS THAT WAY WHILE HE LEADS IT.
//
// The keeper dresses its character by itself: before a fight, after a gift, when a better piece is in the pack. That is
// right for a bot on its own, and it undid the order of somebody who had just had the mace taken off (seen in play). So
// the bot remembers what was ordered, by name, and `equipBest` and `wearBest` (m59-skills.mjs), which every one of those
// habits goes through, ask here first. The memory is good only under the lead it was given under: when that ends, and
// when he orders "put on your best", the keeper dresses as it likes again.
const key = name => String(name ?? '').trim().toLowerCase();

/** `led()`: who leads this bot now, or null. Kept on the session, because that is where both dressers look. */
export function noteOrderedGear(session, led, action, name = null) {
  const by = led(); if (!by) return;
  if (['equip_best', 'wear_best', 'prepare'].includes(action)) { session.orderedGear = null; return; }
  if (!['item_use', 'item_unuse'].includes(action) || !key(name)) return;
  const was = session.orderedGear?.by === by ? session.orderedGear : { by, led, off: new Set(), on: new Set() };
  const [to, from] = action === 'item_use' ? [was.on, was.off] : [was.off, was.on];
  from.delete(key(name)); to.delete(key(name)); to.add(key(name));      // the last one ordered is the last in the set
  session.orderedGear = was;
}
/** { off, on } while whoever gave the orders still leads, else null. */
export function orderedGear(session) {
  const o = session?.orderedGear; if (!o) return null;
  let by = null; try { by = o.led(); } catch { /* nobody can say: then it does not bind */ }
  if (by !== o.by) { session.orderedGear = null; return null; }
  return o;
}
/** The weapons that may be chosen, best first: never one that was ordered off; the one ordered on last when it is there. */
export function weaponsAsOrdered(session, ranked) {
  const o = orderedGear(session); if (!o) return ranked;
  const may = ranked.filter(r => !o.off.has(key(r.name)));
  for (const name of [...o.on].reverse()) { const it = may.filter(r => key(r.name) === name); if (it.length) return [...it, ...may.filter(r => key(r.name) !== name)]; }
  return may;
}
export const orderedOff = (session, name) => orderedGear(session)?.off.has(key(name)) === true;
export const orderedOn = (session, name) => orderedGear(session)?.on.has(key(name)) === true;
