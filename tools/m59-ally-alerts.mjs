// WHO NEEDS HELP, ONCE. The roster says how everybody is now; this turns the changes into events a client can show
// once each. Pure: it is fed the roster rows (allyRoster in m59-ally-orders.mjs) and a time, and remembers.
//
//   const watch = createAlerts(); watch.note(rows, now); watch.list() -> [{ id, agent, kind, at, room, text }]
//
//   hurt   below 30 % health; again only after it was above 50 %
//   dead   health at nothing, or found in the Underworld; again only after it lived somewhere else
//   lost   was seen, and is not seen for a second; again only after it was seen again
//   stuck  an order says it is stuck, or the harness says somebody must look; again after 20 s without
//
// The first look at anybody raises nothing but `hurt`: a gateway that starts while a bot is offline has not seen it lost.
export const HURT_BELOW = 0.30, HURT_OVER = 0.50, UNDERWORLD = 1;
const KEEP = 20, LOST_AFTER_MS = 1_000, UNSTUCK_MS = 20_000, SILENT_MS = 2_000;

export function createAlerts({ keep = KEEP } = {}) {
  const known = new Map(), events = []; let last = null;
  const raise = (row, kind, at, text, room = row.room) => {
    events.push({ id: `${row.agent}-${kind}-${at}`, agent: row.agent, kind, at,
      room: room ? { num: room.num ?? null, name: room.name ?? null } : null, text });
    if (events.length > keep) events.splice(0, events.length - keep);
  };
  return {
    /** `contact`: { agent: when its own process last answered }, asked anew on every read (the broker's contact_at). */
    note(rows, now = Date.now(), contact = null) {
      const watched = last !== null && now - last < SILENT_MS; last = now;       // silence counts while somebody asks
      for (const row of rows ?? []) {
        const k = known.get(row.agent) ?? { seen: false, hurt: false, dead: false, stuck: null, lost: false, room: null };
        known.set(row.agent, k);
        const who = row.character ?? row.agent, where = r => r?.name ? ` in ${r.name}` : '';
        const has = kind => (row.alerts ?? []).find(a => a.kind === kind);
        // The roster keeps showing the last picture for many seconds after a connection died. The bot itself has gone quiet.
        const at = contact?.[row.agent], silent = row.driver === 'bot' && watched && Number.isFinite(at) && now - at > SILENT_MS;
        if (silent && k.seen && !k.lost) k.since ??= at;
        if (silent || row.driver === 'offline' || (row.driver !== 'person' && has('lost'))) {
          k.since ??= now;
          if (k.seen && !k.lost && now - k.since >= LOST_AFTER_MS) { k.lost = true; raise(row, 'lost', now, `no contact with ${who}, last seen${where(k.room) || ' a moment ago'}`, k.room); }
          continue;
        }
        k.since = null; k.lost = false; k.seen = true;
        const h = row.health && row.health.max > 0 ? row.health.value / row.health.max : null;
        const dead = row.room?.num === UNDERWORLD || (h !== null && h <= 0);
        if (dead && !k.dead) { raise(row, 'dead', now, `${who} has died${row.room?.num === UNDERWORLD ? where(k.room) : where(row.room)}`, row.room?.num === UNDERWORLD ? k.room : row.room); k.dead = true; k.hurt = true; }
        if (!dead && h !== null) k.dead = false;
        if (h !== null && h > HURT_OVER) k.hurt = false;
        if (!dead && h !== null && h < HURT_BELOW && !k.hurt) { k.hurt = true; raise(row, 'hurt', now, `${who} is badly hurt${where(row.room)}`); }
        const stuck = has('stuck');
        if (stuck) { if (!k.stuck) raise(row, 'stuck', now, `${who}${where(row.room)}: ${stuck.text}`); k.stuck = now; }
        else if (k.stuck && now - k.stuck > UNSTUCK_MS) k.stuck = null;
        if (row.room && row.room.num !== UNDERWORLD) k.room = row.room;
      }
      return events;
    },
    list: () => events.map(e => ({ ...e })),
  };
}
