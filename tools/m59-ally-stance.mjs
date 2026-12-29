// HOW A LED BOT BEHAVES BESIDE ITS ORDER: passive, defensive, aggressive. Methods of the order book.
//
//   passive      strikes nothing by itself and does not answer a blow
//   defensive    answers what attacks it, or attacks whoever leads it
//   aggressive   that, and it takes on creatures nearby
//
// NO STANCE EVER TOUCHES A PLAYER. The candidates come from `creature()`, which has no players in it, and only names
// from Meridian's own table of monsters count (`io.monster`): a shopkeeper can be struck too, and is nobody's enemy.
// `safety` and an order decide about players, never this.
//
// SURVIVAL IS THE KEEPER'S. At 35 % health no fight is begun and one that runs is ended by the bot itself, as for
// every ordered attack. `retreat`, journeys and short tasks are not interrupted; a bot sent away from a fight goes.
//
// WHAT COUNTS AS AN ATTACK. The server tells nobody who hit him. So: health went down in the last seconds while the
// creature stood within reach. For the leader the same when his health is known here, or a creature that came up to
// him and stays. A bot that `hold`s without a stance answers like a defensive one: a guard that lets itself be eaten
// guards nothing.
//
// A stance lasts as long as the lead. It is cleared when the lease ends and by "as you were".
import { headingOf } from './m59-ally-formation.mjs';
const list = v => Array.isArray(v) ? v : [];
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const sq = o => Number.isFinite(o?.col) && Number.isFinite(o?.row) ? { col: Math.floor(o.col), row: Math.floor(o.row) } : null;
const apart = (a, b) => a && b ? Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) : Infinity;

const HURT_MS = 6_000, REACH = 2, NEARBY = 8, LEASH = 14, CAME_MS = 1_500, MOVED_MS = 6_000, REST_MS = 2_000;
const FIT = { defensive: 0.35, aggressive: 0.5 };
/** Orders a stance may step in for. Everything else is finished first. */
const YIELDS = new Set(['follow', 'hold', 'formation', 'assist', 'rest']);

export const stanceOrders = {
  setStance(b, rec) {
    b.stance = { value: rec.order.stance, lease: rec.lease, pid: rec.pid };
    this.end(b, rec, 'done', `they are ${rec.order.stance} now`);
  },
  stanceOf(agent) { return this.agents.get(agent)?.stance?.value ?? null; },
  /**
   * The stance's turn. True when it took this tick: it fights, or stops a fight, and the current order waits.
   * `b.guard` is a record of its own with its own step, so the order underneath keeps its place and its counts.
   */
  async sideline(b, agent, world) {
    const rec = b.current, st = b.stance, held = b.lead;
    this.noteHeading(b, agent, world);
    if (!st && !(rec?.kind === 'hold') && !b.guard) return false;
    const control = world.control?.[agent], pid = st?.pid ?? rec?.pid ?? held?.pid;
    if (control?.lease_state !== 'active' || world.health?.pid !== pid) { b.stance = null; b.guard = null; return false; }
    const mode = st?.value ?? (rec?.kind === 'hold' ? 'defensive' : 'passive');
    const s = this.scene(agent, world), g = b.guard, t = this.now();
    if (!s) return false;
    const mine = !rec || YIELDS.has(rec.kind) && !(rec.kind === 'assist' && rec.order.target_id !== undefined);
    this.look(b, s, world);
    const stop = async () => { b.guard = null; if (g?.step) { b.stopping = { give: null, token: g.step.token, lease: g.lease, since: t, asked: false }; return true; } return false; };
    if (!mine || mode === 'passive' || rec?.state === 'queued') return stop();
    if (g?.step && (s.room !== g.home.room || apart(s.me, g.home) > LEASH)) { b.calm = t + REST_MS; return stop(); }
    const foe = g?.step ? null : this.threat(b, s, world, mode);
    if (!g?.step && !foe) { b.guard = null; return false; }
    const lease = st?.lease ?? rec?.lease ?? held?.lease;
    const guard = b.guard ??= { id: 'stance', agent, kind: 'guard', order: { kind: 'guard' }, lease, pid, state: 'doing', detail: null, at: t, changed_at: t, tries: 0,
      step: null, skip: new Map(), count: 0, home: { ...s.me, room: s.room }, seen_at: t };
    if (rec) rec.seen_at = t;
    // Its walk or its seat is given up first; the order takes it up again when the fight is over.
    if (!guard.step && rec?.step) { await this.stopStep(b, rec); rec.resting = false; return true; }
    const id = guard.step?.target?.object_id ?? foe?.id, name = guard.step?.target?.name ?? foe?.name;
    const out = await this.fight(b, guard, s, world, foe);
    if (rec) { this.set(rec, 'doing', `fighting the ${name}`); rec.tries = 0; rec.moved_at = t; }
    if (out === 'gone') { b.guard = null; b.calm = 0; }
    if (out === 'failed') { (b.spared ??= new Map()).set(id, t); b.guard = null; }
    return true;
  },
  /** The one record of a leader's way: { at, facing } as headingOf keeps it, where he is now, and when he last took a step. */
  heading(name, room, at) {
    const key = name.trim().toLowerCase(), was = this.headings.get(key), here = was?.room === room;
    const now = { ...headingOf(here ? was : was ? { at, facing: was.facing } : null, at), room, now: at, moved: here && was.now && apart(was.now, at) === 0 ? was.moved : this.now() };
    this.headings.set(key, now); return now;
  },
  /** Which way the leader walks, from any bot that sees him: a formation ordered without a direction takes his. */
  noteHeading(b, agent, world) {
    const s = this.scene(agent, world), name = s && this.leaderNameOf(b, world, s), him = name && s.others.find(o => same(o.name, name)), at = him && sq(him);
    if (!at) return;
    this.heading(name, s.room, at);
  },
  /** Keep in mind what the last seconds looked like: who lost health, and which creature came up to whom. */
  look(b, s, world) {
    const t = this.now(), eye = b.eye ??= { health: null, hurtAt: 0, room: null, near: new Map(), leader: {} };
    if (eye.room !== s.room) { eye.room = s.room; eye.near.clear(); }
    const hp = s.look.vitals?.health?.value;
    if (Number.isFinite(hp)) { if (eye.health !== null && hp < eye.health) eye.hurtAt = t; eye.health = hp; }
    const name = this.leaderNameOf(b, world, s), him = name ? s.others.find(o => o.is_player !== false && same(o.name, name)) : null;
    const lh = name ? this.healthOf(world, name) : null;
    if (Number.isFinite(lh)) { if (Number.isFinite(eye.leader.health) && lh < eye.leader.health) eye.leader.hurtAt = t; eye.leader.health = lh; }
    eye.him = him ? sq(him) : null;
    const seen = new Set();
    for (const c of this.creature(s, () => true)) {
      seen.add(c.id);
      const at = sq(c), was = eye.near.get(c.id), row = was ?? { at, movedAt: 0, by: 0 };
      if (was && apart(was.at, at) > 0) { row.movedAt = t; row.at = at; }
      row.by = eye.him && apart(eye.him, at) <= REACH ? row.by || t : 0;
      eye.near.set(c.id, row);
    }
    for (const id of eye.near.keys()) if (!seen.has(id)) eye.near.delete(id);
  },
  threat(b, s, world, mode) {
    const t = this.now(), eye = b.eye;
    if (t < (b.calm ?? 0) || (s.health !== null && s.health <= FIT[mode])) return null;
    for (const [id, at] of b.spared ?? []) if (t - at > 10_000) b.spared.delete(id);
    const foes = this.creature(s, c => !b.spared?.has(c.id) && this.io.monster?.(c.name) === true);
    const mine = t - eye.hurtAt < HURT_MS ? foes.filter(c => apart(s.me, sq(c)) <= REACH) : [];
    const his = !eye.him ? [] : foes.filter(c => {
      if (apart(eye.him, sq(c)) > REACH || apart(s.me, sq(c)) > LEASH) return false;
      const n = eye.near.get(c.id);
      return t - (eye.leader.hurtAt ?? 0) < HURT_MS || (n?.by && t - n.by >= CAME_MS && t - n.movedAt < MOVED_MS);
    });
    return mine[0] ?? his[0] ?? (mode === 'aggressive' ? foes.find(c => apart(s.me, sq(c)) <= NEARBY) : null) ?? null;
  },
  /** Whom this bot looks after: who its order names, else who took the lead. */
  leaderNameOf(b, world, s) {
    return b.current?.order.leader ?? b.lead?.leader ?? this.leadName(world.control?.[b.lead?.agent]?.owner) ?? null;
  },
  healthOf(world, name) {
    const p = list(world.people).find(x => same(x?.character, name));
    if (Number.isFinite(p?.vitals?.health?.value)) return p.vitals.health.value;
    const a = list(world.fleet?.fleet).find(r => same(r?.character, name))?.agent;
    return world.looks?.[a]?.vitals?.health?.value ?? null;
  },
};
