// A SCRIPT'S RUN IS OVER: WHAT IT LEFT IN THE KEEPER GOES WITH IT.
//
// A FleetScript lives in a process of its own; its walk, its claims and its busy mark live in the keeper. A run that
// was stopped used to end only the process: the bot walked on to the script's goal, and every new order was refused
// with "on an errand with money or goods" until the mark ran out (seen from C&C, 2026-12-28, ask-the-rent).
//
//   end({by, run_id, why})   the runner says so (keeper action `end_errand`): its walk, claims, mark and open trade
//   tick()                   the same for a runner whose process is gone, and what could not be ended at once
//
// ONLY WHAT IS THE RUN'S. The keeper's own walk is not touched, and while the keeper is saving the character its walk
// is left alone too: the script's journey then ends when that is over, and is not taken up again.
import { liveMoveOrder } from './m59-move-origin.mjs';
import { currentSurvivalDecision, isActiveRecoveryDecision } from './m59-survival-decision.mjs';
import { isCommander } from './m59-faculty-claim.mjs';

export const LEASED = Object.freeze(['work', 'movement', 'economy', 'social']);
const AFTER_MS = 60_000, SAVING_MS = 15 * 60_000;   // a late order of the run is ended too; a rescue may take a while
const TRADE_MS = 10_000;                            // the runner died in a trade: the broker may still be finishing it
const sameTrade = (a, b) => !!a && !!b && a.withId === b.withId;   // the client makes a new object at every change of an offer
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Is the keeper keeping the character alive just now? Its own journey for the script (`travelling`) is not that. */
export const isSaving = (session, keeper) => !!(keeper?.inert && !keeper.inert.travelling) ||
  liveMoveOrder(session)?.origin?.source === 'keeper' || isActiveRecoveryDecision(currentSurvivalDecision(session));

/** Ends the walk that `by` ordered, and only that. -> 'none' | 'ended' | 'waits' (the keeper is saving the character). */
export function endErrandWalk(session, keeper, { by, run_id = null, why = 'the script ended', seen = new Set() }) {
  const mine = o => o?.source === 'fleetscript' && `fleetscript:${o.name}` === by && (!run_id || !o.run_id || o.run_id === run_id);
  const job = session.job && !session.job.done && !session.job.leaseToken ? session.job : null, order = liveMoveOrder(session);
  // A tool the script called walks without a name of its own; under the script's claim it is the script's walk.
  const claim = keeper?.claims?.get?.('movement'), holds = claim?.owner === by && claim.until > Date.now();
  // `seen` remembers it for when the claim is gone.
  const key = o => `${o.source}|${o.name}|${o.at}`;
  const nameless = o => { if (!o || ['keeper', 'operator', 'fleetscript', 'bot'].includes(o.source)) return false; if (holds) seen.add(key(o)); return seen.has(key(o)); };
  [job?.origin, order?.origin, keeper?.inert?.travelling && keeper.inert.origin].forEach(o => nameless(o));
  const later = keeper?.suspendedJourney;
  if (later && (mine(later.origin) || nameless(later.origin) || (!later.origin && mine(session.job?.origin) && Number(session.job.to) === Number(later.to)))) keeper.suspendedJourney = null;
  const trip = keeper?.inert?.travelling ? keeper.inert : null;
  if (![job?.origin, order?.origin, trip?.origin].some(o => mine(o) || nameless(o))) return 'none';
  if (isSaving(session, keeper)) { if (trip && (mine(trip.origin) || nameless(trip.origin))) trip.cancelled = true; return 'waits'; }     // marked: never put off for later
  if (job?.cancelled && !order) return 'ended';
  const origin = { source: 'fleetscript', name: by.replace(/^fleetscript:/, ''), ...(run_id ? { run_id } : {}) };
  if (keeper?.cancelJourney) keeper.cancelJourney(why, null, origin); else session.cancelMovement(null, why, { origin });
  return 'ended';
}

export class ErrandWatch {
  constructor({ session, keeper, now = Date.now, alive = pidAlive, log = () => {} }) {
    Object.assign(this, { session, keeper, now, alive, log }); this.owner = null; this.after = []; this.trade = null;
  }
  /** A claim or heartbeat of a runner names its process. */
  note({ by, pid, run_id = null }) { if (/^fleetscript:/.test(by ?? '') && Number.isSafeInteger(pid) && pid > 0) this.owner = { by, pid, run_id }; }
  /** It let go by itself: from here on its process may end. */
  released(by) { if (this.owner?.by === by) this.owner = null; }

  async end({ by, run_id = null, why = 'the script ended', walk_only = false, trade_ms = 0 } = {}) {
    if (!/^fleetscript:./.test(by ?? '')) return { error: 'end_errand is for a FleetScript run' };
    const keeper = this.keeper(), session = this.session(), same = r => r.by === by && r.run_id === run_id, run = { by, run_id, why, seen: this.after.find(same)?.seen ?? new Set() }, at = this.now();
    const walk = endErrandWalk(session, keeper, run);
    this.after = [...this.after.filter(r => !same(r)), { ...run, until: at + (walk === 'waits' ? SAVING_MS : AFTER_MS) }];
    if (walk_only) return { ended: true, walk };
    const held = [...(keeper?.claims?.values?.() ?? [])].some(c => c.owner === by), led = [...(keeper?.claims?.values?.() ?? [])].some(c => isCommander(c.owner));
    let trade = null; const open = session.client?.trade;
    if (open && !led && (held || keeper?.busy?.by === by)) {
      if (trade_ms > 0) { this.trade = { open, until: at + trade_ms }; trade = 'waits'; } else { await this.#callOff(open); trade = 'called-off'; }
    }
    const released = keeper?.releaseFaculties?.({ faculties: [...LEASED], by })?.released ?? [];
    const was = keeper?.freeBusy?.({ by })?.was ?? null;
    this.released(by);
    if (walk !== 'none' || released.length || was) this.log(`the run of ${by} is over (${why}): walk ${walk}${released.length ? `, ${released.join(', ')} back with the keeper` : ''}${trade ? `, trade ${trade}` : ''}`);
    return { ended: true, walk, released, busy: was?.label ?? null, trade };
  }
  async #callOff(open) {
    const s = this.session(), c = s.client;
    if (!sameTrade(c?.trade, open)) return;
    // The server tells the other side and not the one who cancels: without this the offer stays on the books here.
    await s.pacer.submit('trade', () => { if (!sameTrade(c.trade, open)) return; c.cancelOffer(); c.trade = null; c.pendingOfferTo = null; }).catch(() => {});
  }

  /** Once a second. */
  async tick() {
    const t = this.now(), keeper = this.keeper(), session = this.session();
    if (!keeper || !session?.client) return;
    if (this.owner && !this.alive(this.owner.pid)) {
      const { by, run_id } = this.owner; this.owner = null;
      await this.end({ by, run_id, why: 'the script\'s process is gone', trade_ms: TRADE_MS });
    }
    if (this.trade && (!sameTrade(session.client.trade, this.trade.open) || t >= this.trade.until)) { const { open } = this.trade; this.trade = null; await this.#callOff(open); }
    this.after = this.after.filter(r => r.until > t);
    for (const r of this.after) if (r.run_id) endErrandWalk(session, keeper, r);
  }
}
