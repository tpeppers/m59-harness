// WHO NEEDS HELP, ONCE. The roster says how everybody is now; this turns the changes into events a client can show
// once each. Pure: it is fed the roster rows (allyRoster in m59-ally-orders.mjs) and a time, and remembers.
//
//   const watch = createAlerts(); watch.note(rows, now); watch.list() -> [{ id, agent, kind, at, room, text }]
//
//   hurt   below 30 % health; again only after it was above 50 %
//   dead   health at nothing, or found in the Underworld; again only after it lived somewhere else
//   lost   was seen, and is not seen for a second; again only after it was seen again
//          Not while the harness says it is coming back: its keeper is being replaced, or a person has just let go of it.
//   stuck  an order says it is stuck, or the harness says somebody must look; again after 20 s without
//
// The first look at anybody raises nothing but `hurt`: a gateway that starts while a bot is offline has not seen it lost.
export const HURT_BELOW = 0.30, HURT_OVER = 0.50, UNDERWORLD = 1;
const KEEP = 20, LOST_AFTER_MS = 1_000, UNSTUCK_MS = 20_000, SILENT_MS = 2_000;
// A keeper whose process lives and that has not said it is out of the game is only busy: route geometry has held one for 3.5 s.
// One that says so is out: told by then, so that a client shows it within 3 s.
const BUSY_MS = 8_000, OUT_MS = 1_500;
// How long somebody on the way back is waited for: a stop, the 45 s rejoin sweep, its 30 s pause after a second restart (95 s seen) and a login. After that it is lost all the same.
const COMING_MS = 130_000;

// Somebody who is lost is not standing there in good health: his row says what the roster says of one nobody sees.
const unseen = row => Object.assign(row, { driver: 'offline', room: null, at: null, object_id: null, health: null, mana: null, vigor: null, alerts: [{ kind: 'lost', text: 'no contact' }] });

export function createAlerts({ keep = KEEP } = {}) {
  const known = new Map(), events = []; let last = null, from = null;
  const raise = (row, kind, at, text, room = row.room) => {
    events.push({ id: `${row.agent}-${kind}-${at}`, agent: row.agent, kind, at,
      room: room ? { num: room.num ?? null, name: room.name ?? null } : null, text });
    if (events.length > keep) events.splice(0, events.length - keep);
  };
  return {
    /** `contact`: { agent: when its own process last answered }, asked anew on every read (the broker's contact_at).
     *  `coming`: who is on the way back, by the broker. `broker`: its pid; a new one has to find its bots first.
     *  `gone`: whose process has ended and left no word of coming back, by the broker; that needs no two seconds of silence.
     *  `out`: whose keeper answers that it is not in the game. An older broker does not say; then 2 s of silence count.
     *  THE ROW OF ONE WHO IS LOST IS TURNED OFFLINE HERE, so that it and the event change together, both ways. */
    note(rows, now = Date.now(), contact = null, { coming = null, broker = null, gone = null, out = null } = {}) {
      const watched = last !== null && now - last < SILENT_MS; last = now;       // silence counts while somebody asks
      if (broker && from && broker !== from) for (const k of known.values()) k.finding = true;
      from = broker ?? from;
      for (const row of rows ?? []) {
        const k = known.get(row.agent) ?? { seen: false, hurt: false, dead: false, stuck: null, lost: false, room: null, finding: false, waited: null, fresh: 0 };
        known.set(row.agent, k);
        const who = row.character ?? row.agent, where = r => r?.name ? ` in ${r.name}` : '';
        const has = kind => (row.alerts ?? []).find(a => a.kind === kind);
        // The roster keeps showing the last picture for many seconds after a connection died. The bot itself has gone quiet.
        const back = !!coming?.includes(row.agent); if ((back && !k.lost) || row.driver === 'person') k.fresh = now;      // its silence counts from when it is back
        const said = contact?.[row.agent], at = Number.isFinite(said) ? Math.max(said, k.fresh) : null, 
          silent = row.driver === 'bot' && Number.isFinite(at) && (((watched || k.lost) && now - at > (!out ? SILENT_MS : out.includes(row.agent) ? OUT_MS : BUSY_MS)) || (!back && !!gone?.includes(row.agent)));
        if (silent && k.seen && !k.lost) k.since ??= at;
        if (silent || row.driver === 'offline' || (row.driver !== 'person' && has('lost'))) {
          if (!k.lost && (back || k.finding) && now - (k.waited ??= now) < COMING_MS) { k.since = null; continue; }
          k.since ??= now;
          if (k.seen && !k.lost && now - k.since >= LOST_AFTER_MS) { k.lost = true; raise(row, 'lost', now, `no contact with ${who}, last seen${where(k.room) || ' a moment ago'}`, k.room); }
          if (k.lost) unseen(row);
          continue;
        }
        k.since = k.waited = null; k.lost = k.finding = false; k.seen = true;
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
