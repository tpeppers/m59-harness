// THE BOARDS THAT READ DAYS OF HISTORY, DRAWN OFF THE BROKER'S EVENT LOOP.
//
//   import { renderBoard } from './m59-board-worker.mjs';
//   const html = await renderBoard('inventory', { hours, live, characters, hall });
//
// /, /fleet, /economy, /inventory and /travel each parse one to three whole ledger days (30 MB each), and an open
// tab asks again every 60 seconds. Drawn in the broker, that was time in which nobody got an answer: of one
// stall of 87 s on 2026-12-23, renderDashboard was 43. Here it is another thread's time. m59-players-worker.mjs did the
// same for /players; this is that arrangement with a name for the page and the caller's live rows passed along.
//
// NOTHING IS KEPT BETWEEN REQUESTS: the live rows differ every time. Requests wait for each other in the worker. One that
// is not answered in DEADLINE_MS ends the worker, everybody waiting gets an error, and the next request starts another.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { compendiumBase, withCompendiumOrigin } from './m59-compendium-links.mjs';

export const DEADLINE_MS = 180_000;
const HERE = fileURLToPath(import.meta.url);

if (!isMainThread && parentPort) {
  const pages = {
    dashboard: async a => (await import('./m59-dashboard.mjs')).renderDashboard(a),
    economy: async a => (await import('./m59-economy-page.mjs')).renderEconomy(a),
    inventory: async a => (await import('./m59-inventory-page.mjs')).renderInventory(a),
    travel: async a => (await import('./m59-travel-page.mjs')).renderTravel(a),
  };
  parentPort.on('message', async ({ id, page, args, origin }) => {
    try {
      if (!Object.hasOwn(pages, page)) throw Error(`no such board: ${page}`);
      if (typeof args.communications?.params === 'string') args.communications.params = new URLSearchParams(args.communications.params);
      parentPort.postMessage({ id, html: await withCompendiumOrigin(origin, () => pages[page](args)) });
    }
    catch (e) { parentPort.postMessage({ id, error: e?.message ?? String(e) }); }
  });
}

let worker = null, seq = 0;
function ensureWorker() {
  if (worker) return worker;
  // The broker's own argv and env, so fleetName() finds the same fleet in there (--fleet prod).
  const w = new Worker(HERE, { argv: process.argv.slice(2), env: process.env });
  w.pending = new Map();                             // its own requests: one that is ended must not touch its successor's
  w.drop = why => { if (worker === w) worker = null; for (const r of w.pending.values()) { clearTimeout(r.timer); r.reject(new Error(why)); } w.pending.clear(); };
  w.on('error', e => w.drop(`board worker failed: ${e?.message ?? e}`));
  w.on('exit', code => w.drop(`board worker exited (${code})`));
  w.on('message', ({ id, html, error }) => {
    const r = w.pending.get(id); if (!r) return;
    w.pending.delete(id); clearTimeout(r.timer); if (!w.pending.size) w.unref();
    if (error) r.reject(new Error(error)); else r.resolve(html);
  });
  w.unref();                                         // after the listeners, which hold the process; a request holds it until answered
  return worker = w;
}

// What a message can carry. The links' origin belongs to the request (m59-compendium-links.mjs) and a filter list is
// a URLSearchParams: neither survives the crossing by itself.
function message(id, page, args) {
  const c = args.communications;
  return { id, page, origin: compendiumBase(), args: c?.params instanceof URLSearchParams ? { ...args, communications: { ...c, params: String(c.params) } } : args };
}

/** The HTML that page's own render function gives for `args`. Never blocks the caller's event loop. */
export function renderBoard(page, args = {}, { deadlineMs = DEADLINE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const w = ensureWorker(), id = ++seq;
    const timer = setTimeout(() => { w.drop(`/${page} was not drawn in ${Math.round(deadlineMs / 1000)} s; worker restarted`); w.terminate().catch(() => {}); }, deadlineMs);
    timer.unref?.(); w.pending.set(id, { resolve, reject, timer }); w.ref();
    const m = message(id, page, args);
    try { w.postMessage(m); }
    catch {                                          // a row holding something that cannot be handed over: as JSON, which is how every other reader gets it
      try { w.postMessage({ ...m, args: { ...m.args, live: m.args.live == null ? m.args.live : JSON.parse(JSON.stringify(m.args.live)) } }); }
      catch (e) { w.pending.delete(id); clearTimeout(timer); if (!w.pending.size) w.unref(); reject(e); }
    }
  });
}
