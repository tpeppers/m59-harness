// PRESS: walk straight at one point and keep pushing until a gate opens, for up to a minute.
//
// Operator, 2026-12-05: "a 'continuous walk' order that will try to walk someone from point A-to-B for, say, up to a
// minute without re-routing around walls or similar things ... they can then just grind against the wall until it
// comes down." The Ukgoth relic floor is the case it was made for: ten bodies line up pressing against the raised
// lift, one of them says the line, the floor drops for about ten seconds and every one of them walks through at once,
// with no turn-taking and no "walk onto the stage, then wait, then step" relay.
//
// What it does, and what it deliberately does not:
//   - Every step is a short stride along the STRAIGHT line from where the body is to the target, sent through the
//     ordinary local collision check (stepFine). The geometry already takes a moved sector's height the moment the
//     server announces it, so a step refused while the floor is up passes once it is down. Nothing is asked of the
//     server to judge.
//   - NO SLIDE AND NO DETOUR (bodyDetour: true = all-or-nothing). A refused step sends no packet and the body stays
//     where it is: grinding against the wall, never sidling along it into a neighbour or off the edge. Then it tries
//     again tickMs later.
//   - A body in the way is the same as a wall: refused, retried. A column of bodies pressing at one target closes up
//     behind its leader and follows it through.
//   - It ends when the body is within arriveWithin of the target, the budget runs out, the room changes, or the
//     movement is cancelled (a keeper survival decision cancels it like any other walk).
// Coordinates are KOD WIRE units (the same space as stepFine and `you.x/y` in look).

export const PRESS_DEFAULTS = Object.freeze({ maxMs: 60_000, tickMs: 150, strideKod: 48, arriveWithin: 4 });
export const PRESS_MAX_MS = 120_000;

/**
 * Press toward (x, y). Pure of everything but the session's own movement API, so the test drives it with a fake.
 * @returns {{arrived:boolean,status:string,reason?:string,tries:number,steps:number,refusals:Object,ms:number,position:Object|null}}
 */
export async function pressFine(session, { x, y, maxMs, tickMs, strideKod, arriveWithin, isInterrupted = () => false,
                                           now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const tx = Number(x), ty = Number(y);
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return { arrived: false, status: 'refused', reason: 'press_target_invalid', tries: 0, steps: 0, refusals: {}, ms: 0, position: null };
  const budget = Math.max(1, Math.min(PRESS_MAX_MS, Number(maxMs) || PRESS_DEFAULTS.maxMs));
  const tick = Math.max(50, Math.min(2000, Number(tickMs) || PRESS_DEFAULTS.tickMs));
  const stride = Math.max(4, Math.min(64, Number(strideKod) || PRESS_DEFAULTS.strideKod));
  const within = Math.max(1, Math.min(64, Number(arriveWithin) || PRESS_DEFAULTS.arriveWithin));
  const c = session.need();
  const roomId = c.room?.id, generation = session.movementGeneration;
  const began = now(), until = began + budget;
  const refusals = {}; let tries = 0, steps = 0, lastReason = null;
  const here = () => c.self ? { x: c.self.x, y: c.self.y, row: c.self.row, col: c.self.col } : null;
  const out = (arrived, status, reason = null) => ({ arrived, status, ...(reason ? { reason } : {}), tries, steps, refusals,
    ms: now() - began, position: here(), target: { x: tx, y: ty } });
  for (;;) {
    if (session.client !== c || c.room?.id !== roomId) return out(false, 'stopped', 'press_left_room');
    if (session.movementWasCancelled?.(generation) || isInterrupted()) return out(false, 'stopped', 'movement_cancelled');
    const p = here();
    if (!p) return out(false, 'stopped', 'own_position_unknown');
    const d = Math.hypot(tx - p.x, ty - p.y);
    if (d <= within) return out(true, 'pressed');
    if (now() >= until) return out(false, 'stopped', `press_budget: ${lastReason ?? 'never refused'}`);
    const k = Math.min(stride, d) / d;
    const aim = { x: Math.round(p.x + (tx - p.x) * k), y: Math.round(p.y + (ty - p.y) * k) };
    tries++;
    const r = await session.stepFine(aim.x, aim.y, { bodyDetour: true, movementGeneration: generation });
    if (r?.left_room) return out(false, 'stopped', 'press_left_room');
    if (r?.moved) { steps++; continue; }
    lastReason = r?.reason ?? 'refused';
    refusals[lastReason] = (refusals[lastReason] ?? 0) + 1;
    if (['position_confirmation_timeout', 'own_position_unknown'].includes(lastReason)) return out(false, 'stopped', lastReason);
    await sleep(Math.min(tick, Math.max(0, until - now())));
  }
}
