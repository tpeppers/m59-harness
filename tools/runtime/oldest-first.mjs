// VALUES THAT COST TOO MUCH TO MAKE ALL AT ONCE, kept fresh one at a time, the oldest first.
//
// A reader gets what is there and never waits for a renewal, except the first time a key is asked for.
// A timer calls renew(), which remakes the single oldest value that is over its age. So the age of every
// value has a limit that does not depend on who reads, how often or in which order:
// `ttlMs` + (number of keys) x (the timer's period). Values made together reach it once, then spread out.
export class OldestFirst {
  constructor({ ttlMs, now = Date.now }) { this.ttlMs = ttlMs; this.now = now; this.kept = new Map(); }
  get(key, make) {
    const hit = this.kept.get(key);
    if (hit) return hit.value;
    const value = make();
    this.kept.set(key, { at: this.now(), value });
    return value;
  }
  // live: Map key -> make, everybody who is here now. Returns the key it renewed, or null.
  renew(live) {
    for (const key of this.kept.keys()) if (!live.has(key)) this.kept.delete(key);
    let oldest = null;
    for (const [key, k] of this.kept) if (!oldest || k.at < oldest.k.at) oldest = { key, k };
    if (!oldest || this.now() - oldest.k.at < this.ttlMs) return null;
    // Stamped first: one that cannot be made keeps its last value and does not hold up the others.
    oldest.k.at = this.now();
    oldest.k.value = live.get(oldest.key)();
    return oldest.key;
  }
}
