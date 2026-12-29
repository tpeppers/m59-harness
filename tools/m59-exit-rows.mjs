// THE LIVE WORLD'S OWN EXIT ROWS, FOR SOMEBODY WATCHING THIS CHARACTER.
//
// An RTS client draws a door only if the snapshot has it, and an order names the row it was given:
// `selectTacticalExit` wants kind, destination, square, how and trigger back exactly. So these are
// `World.exits()` rows and never the map's. That call can hold the event loop for a long time in a
// large room, so nothing here calls it: the same search runs a few milliseconds at a time between
// the keeper's own work (`World.exitSurvey`), begun by a reader and only once per room.
//
// The rows stay the same while the character walks about, because a player clicks one and it has to
// be there still. They are dropped when the room, a door, a portal or an illusion wall changes, and
// withheld on ground they were not measured for (over a drop, behind a door).
import { performance } from 'node:perf_hooks';

const FIELDS = ['kind', 'direction', 'to', 'to_name', 'name', 'id', 'stand_on', 'steps_away', 'reachable',
  'verified', 'how', 'trigger', 'condition', 'destination_known'];
const view = (row, here) => Object.fromEntries(FIELDS.filter(f => row[f] !== undefined)
  .map(f => [f, f === 'steps_away' && !here ? null : row[f]]));

export class ExitRows {
  constructor(world, { settleMs = 700, sliceMs = 3, restMs = 12, regions = 4,
                       wait = (fn, ms) => setTimeout(fn, ms).unref?.(), now = () => performance.now() } = {}) {
    Object.assign(this, { world, settleMs, sliceMs, restMs, regions, wait, now });
    this.epoch = null; this.known = []; this.job = null; this.cost = null;
  }

  // The answer for the ground the character stands on, or null. Costs nothing and starts nothing.
  current() {
    const world = this.world(), epoch = world?.exitEpoch?.() ?? null;
    if (epoch !== this.epoch) { this.epoch = epoch; this.known = []; this.job = null; }
    if (epoch === null) return null;
    const at = world.origin(), square = `${at.row},${at.col}`;
    const hit = this.known.find(k => k.region.has(square));
    return hit ? { rows: hit.rows, here: square === hit.from, hit } : null;
  }

  // What a reader is shown: the rows, or null for "not known yet". Asking is what gets them measured.
  read() {
    let found = null;
    try { found = this.current(); } catch { return null; }
    if (found) return found.hit[found.here ? 'near' : 'far'] ??= found.rows.map(row => view(row, found.here));
    if (this.epoch !== null && !this.job) this.begin();
    return null;
  }

  begin() {
    const job = this.job = { epoch: this.epoch, survey: null, slices: 0, busy_ms: 0, longest_ms: 0, asked: this.now() };
    const step = () => {
      try {
        // A character passing through is not measured, and neither is a room that changed under us.
        if (this.job !== job) return;
        const known = this.current();
        if (this.job !== job) return;
        if (known) { this.job = null; return; }
        job.survey ??= this.world().exitSurvey();
        const began = this.now();
        let turn;
        do turn = job.survey.next(); while (!turn.done && this.now() - began < this.sliceMs);
        const took = this.now() - began;
        job.slices++; job.busy_ms += took; job.longest_ms = Math.max(job.longest_ms, took);
        if (!turn.done) return this.wait(step, this.restMs);
        this.job = null;
        if (!turn.value) return;
        this.known = [turn.value, ...this.known].slice(0, this.regions);
        this.cost = { rows: turn.value.rows.length, slices: job.slices, busy_ms: Math.round(job.busy_ms),
          longest_ms: Math.round(job.longest_ms * 10) / 10, known_after_ms: Math.round(this.now() - job.asked) };
      } catch (error) {
        // Unknown stays unknown. The next reader tries again after the same wait.
        if (this.job === job) this.job = null;
        this.cost = { error: String(error?.message ?? error).slice(0, 200) };
      }
    };
    this.wait(step, this.settleMs);
  }
}
