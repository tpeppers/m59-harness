// PEOPLE WHO PLAY IN A BRIDGE GAME (Mordhau59, Warband) AND ARE NOT IN THE ROSTER.
//
// A fleet character that a person plays has a keeper watching the room and a debug client that writes a
// file. A bridge player has neither: his bridge tells this broker once a second what the game server
// showed him, and gets back what to draw. Here that report is checked and turned into the same three
// things the order book reads for anybody else: who holds the character, the client's record and the
// room (m59-person-orders.mjs, `facts` and `rec`). So the book has one set of rules for everybody.
//
// IN MEMORY ONLY, and gone 15 s after the last report. What is not shared is refused here, before it is
// stored: turning a part off removes it at that same report.
import { createHash } from 'node:crypto';
import { shareOf, DETAIL_PARTS } from './m59-ally-data.mjs';
import { ORDER_ACTIONS3 } from './m59-guide-format.mjs';

export const GUEST_GONE_MS = 15_000;
export const GUEST_PID = 8_500_000_000_000;       // inside the made-up range: never a process of this computer
const MAX_GUESTS = 16, MAX_OBJECTS = 400, MAX_ITEMS = 400;
const U32 = 0xffffffff;
const text = (s, max = 160) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[\x00-\x1f\x7f]/.test(s);
const int = (n, min = 0, max = U32) => Number.isSafeInteger(n) && n >= min && n <= max;
const num = (n, max = 4097) => Number.isFinite(n) && n >= 0 && n <= max;
const list = v => Array.isArray(v) ? v : [];

export class GuestRefused extends Error { constructor(message) { super(message); this.code = 'bad-request'; this.status = 400; } }
const refuse = why => { throw new GuestRefused(why); };

/** The same character on the same server always has the same id, so a saved group keeps him. */
export const guestAgent = (server, character) => 'p-' + createHash('sha256').update(`${server}\n${character}`.toLowerCase()).digest('hex').slice(0, 12);

export class OrderGuests {
  #guests = new Map(); #serial = 0;
  /** roomBy(resource, security, name resource or null) -> { num, name, size:{cols,rows} } or null, from the broker's map. */
  constructor({ now = Date.now, roomBy = () => null, taken = () => false } = {}) { this.now = now; this.roomBy = roomBy; this.taken = taken; }

  /** One report. Returns the agent id it is kept under. */
  report(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) refuse('a report is an object');
    if (!text(v.character) || !text(v.server) || !text(v.session, 64) || !/^[A-Za-z0-9_-]+$/.test(v.session)) refuse('a report names its character, server and session');
    if (!int(v.player_id, 1) || !int(v.room_resource, 1) || !int(v.room_security)) refuse('a report names its player and room');
    const agent = guestAgent(v.server, v.character), now = this.now();
    if (this.taken(v.character)) refuse('that character is in the fleet roster; it is asked through its own client');
    for (const [k, g] of this.#guests) if (now - g.at > GUEST_GONE_MS) this.#guests.delete(k);
    if (!this.#guests.has(agent) && this.#guests.size >= MAX_GUESTS) refuse('too many players here');
    const share = shareOf(v.share), room = this.roomBy(v.room_resource, v.room_security, int(v.room_name_resource, 1) ? v.room_name_resource : null);
    const place = num(v.col) && num(v.row) ? { col: v.col, row: v.row } : null;
    const objects = list(v.objects).slice(0, MAX_OBJECTS).filter(o => int(o?.id, 1) && text(o?.name, 256)).map(o => ({ id: o.id, name: o.name,
      ...(num(o.col) && num(o.row) ? { col: o.col, row: o.row, x: o.col * 64, y: o.row * 64 } : {}),
      is_player: o.is_player !== false, can: list(o.can).filter(c => c === 'attack' || c === 'get') }));
    const carried = new Map(Object.entries(v.carried ?? {}).filter(([k, n]) => text(k) && int(n)).map(([k, n]) => [k.toLowerCase(), n]));
    // WHAT HE WEARS: ids, and by name only what an order asks about (`wearing`, as `carried` does) or what he shares.
    const worn = Array.isArray(v.worn) ? new Set(v.worn.filter(n => int(n, 1)).slice(0, 64)) : null;
    const wearing = new Map(Object.entries(v.wearing ?? {}).filter(([k, on]) => text(k) && typeof on === 'boolean').map(([k, on]) => [k.toLowerCase(), on]));
    const gauge = g => Number.isFinite(g?.value) ? { value: g.value, max: Number.isFinite(g.max) ? g.max : null } : null;
    const before = this.#guests.get(agent);
    const g = {
      agent, at: now, pid: before && before.session === v.session ? before.pid : GUEST_PID + ++this.#serial, session: v.session,
      character: v.character, server: v.server, accepting: v.accepting === true, share, carried, worn, wearing,
      kinds: ORDER_ACTIONS3.filter(k => list(v.kinds).includes(k)),            // of the newest kinds, those his game can draw
      dead: v.dead === true, spells: list(v.spells).filter(s => text(s)).slice(0, 200),
      room: room ?? { num: null, name: null, size: null },
      // Only what is shared is kept.
      vitals: share.vitals && v.vitals ? { at: now, health: gauge(v.vitals.health), mana: gauge(v.vitals.mana), vigor: gauge(v.vitals.vigor) } : null,
      pack: share.pack && Array.isArray(v.pack) ? { at: now, items: v.pack.slice(0, MAX_ITEMS).filter(i => text(i?.name)).map(i => ({ id: int(i.id, 1) ? i.id : null, name: i.name, amount: int(i.amount, 1) ? i.amount : 1, worn: typeof i.worn === 'boolean' ? i.worn : null })) } : null,
      vault: share.vault && Array.isArray(v.vault) ? v.vault.slice(0, 8).map(x => ({ where: text(x?.where) ? x.where : 'vault', reading: int(x?.at, 1, Number.MAX_SAFE_INTEGER) ? { observed_at: x.at, items: list(x.items).filter(i => text(i?.name)).slice(0, MAX_ITEMS) } : null })) : null,
      abilities: share.abilities && v.abilities ? { at: int(v.abilities.at, 1, Number.MAX_SAFE_INTEGER) ? v.abilities.at : now,
        skills: list(v.abilities.skills).filter(s => text(s?.name)).slice(0, 200).map(s => ({ name: s.name, percent: Number.isFinite(s.percent) ? s.percent : null })),
        spells: list(v.abilities.spells).filter(s => text(s?.name)).slice(0, 200).map(s => ({ name: s.name, percent: Number.isFinite(s.percent) ? s.percent : null, school: s.school ?? null, targets: s.targets ?? null })),
        gains: list(v.abilities.gains).filter(s => text(s?.name)).slice(0, 20) } : null,
    };
    g.rec = { at: now, pid: g.pid, session: g.session, server: g.server, account: 'guest', character: g.character, player_id: v.player_id, room_object: 0,
      room_resource: v.room_resource, room_security: v.room_security, caps: ['orders', 'orders2'], kinds: g.kinds, front: v.front !== false, display: v.display === true && g.accepting,
      idle_s: int(v.idle_s) ? v.idle_s : 0,
      position: place && place.col >= 1 && place.row >= 1 ? { x: Math.round((place.col - 1) * 1024), y: Math.round((place.row - 1) * 1024), angle: 0 } : null,
      target: int(v.target?.object_id, 1) && text(v.target?.name, 256) ? { object_id: v.target.object_id, name: v.target.name } : null,
      facts: list(v.facts).slice(0, 64).filter(f => text(f?.order_id, 64) && int(f?.rev, 1) && ['shown', 'seen', 'accepted', 'declined', 'near', 'done'].includes(f?.fact))
        .map(f => ({ order_id: f.order_id, rev: f.rev, fact: f.fact, distance: null })) };
    g.look = { room: { num: g.room.num, name: g.room.name, size: g.room.size }, room_wire: { resolved_room_num: g.room.num, room_resource_id: v.room_resource, room_security_u32: v.room_security },
      you: { object_id: v.player_id, ...(place ?? {}) }, objects,
      observation: { holder: 'person', contents: { source: 'bridge', quality: v.contents === false ? 'none' : 'live', at_ms: now }, position: { source: 'client', quality: 'live', at_ms: now } } };
    this.#guests.set(agent, g);
    return agent;
  }
  leave(agent) { this.#guests.delete(agent); }

  get(agent) { const g = this.#guests.get(agent); return g && this.now() - g.at <= GUEST_GONE_MS ? g : null; }
  /** Listed only while there is something to list: he takes orders, or shares something. */
  agents() { return [...this.#guests.keys()].filter(a => { const g = this.get(a); return g && (g.accepting || DETAIL_PARTS.some(p => g.share[p])); }); }
  rec(agent) { return this.get(agent)?.rec ?? null; }
  facts(agent) {
    const g = this.get(agent);
    if (!g) return null;
    const health = g.vitals?.health;
    return { holder: 'person', guest: true, claimPid: g.pid, lease: { until: g.at + GUEST_GONE_MS }, account: 'guest', character: g.character, server: g.server, look: g.look,
      worn: g.worn && (name => { const n = String(name).toLowerCase(), named = g.pack?.items.filter(i => i.name.toLowerCase() === n && i.id !== null) ?? [];
        return g.wearing.get(n) ?? (named.length ? named.some(i => g.worn.has(i.id)) : null); }),
      health_pct: g.dead ? 0 : health?.max > 0 ? Math.round(100 * health.value / health.max) : null, carried: name => g.carried.get(String(name).toLowerCase()) ?? null };
  }
}
