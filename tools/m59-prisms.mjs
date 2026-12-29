#!/usr/bin/env node
// EVERY PRISM WE KNOW OF: sides, where it is bound (or UNBOUND), who holds it as last observed, and
// how old that observation is. The registry and its matching rule: m59-prism-registry.mjs.
//
//   node tools/m59-prisms.mjs --fleet prod                   the list (folds in the cached vault and
//                                                            chest readings first; writes nothing)
//   node tools/m59-prisms.mjs --fleet prod --refresh         plan a live refresh: which packs hold
//                                                            prisms and would be looked at (dry)
//   node tools/m59-prisms.mjs --fleet prod --refresh --apply look_at every prism in every live,
//                                                            unpiloted pack (read-only calls through
//                                                            the broker) and save the registry
//   node tools/m59-prisms.mjs --fleet prod --json            the records, for a script
//   node tools/m59-prisms.mjs --fleet prod --missing         include records gone from where last seen
//   --skip a,b    never look through these agents or character names (a person may be playing them)
//   --root <dir>  whose substrate to read (default: the broker's /health root, else this checkout)
//
// The broker keeps the registry current by itself (its prism sweep: every held pack each pass,
// vault and chest readings every ten minutes), so --refresh is for "right now, and say so".
// A piloted character is never looked through: the person playing owns that connection.
import { resolve, join } from 'node:path';
import { StorageCache } from './m59-storage.mjs';
import { resolveFleetName, stateFileFor, resolveControlUrl } from './m59-fleetpath.mjs';
import { controlRpc } from './m59-control-client.mjs';
import { parsePrismLook, isPrismName } from './m59-prism-sides.mjs';
import { loadRegistry, saveRegistry, loadRoomsByName, loadPrismIconMap, registryPath, boundText, sidesText,
         holderText, PrismRegistry } from './m59-prism-registry.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };
const has = (name) => argv.includes(name);

export function ageText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** The table as text lines. Bound prisms one per line; unbound/unread ones grouped by holder and sides. */
export function renderList(reg, { now = Date.now(), includeMissing = false } = {}) {
  const rows = reg.list({ includeMissing, now });
  const out = [];
  const bound = rows.filter(p => p.bound && p.status !== 'missing');
  const rest = rows.filter(p => !p.bound && p.status !== 'missing');
  const gone = rows.filter(p => p.status === 'missing');
  out.push(`BOUND (${bound.length})`);
  for (const p of bound)
    out.push(`  ${p.pid.padEnd(5)} ${sidesText(p).padEnd(8)} ${boundText(p).padEnd(52)} ${holderText(p.holder).padEnd(34)} seen ${ageText(now - p.observed_at)} ago`);
  if (!bound.length) out.push('  (none known — a binding is read from a look at a carried prism, or recorded by a shadow-rift run)');
  const groups = new Map();
  for (const p of rest) {
    const k = `${p.holder_key}|${p.sides ?? '?'}|${p.bound_known ? 'u' : 'n'}`;
    const g = groups.get(k) ?? { p, n: 0, pids: [], newest: 0 };
    g.n++; g.pids.push(p.pid); g.newest = Math.max(g.newest, p.observed_at ?? 0);
    groups.set(k, g);
  }
  out.push(`NOT BOUND OR NOT READ (${rest.length})`);
  for (const g of [...groups.values()].sort((a, b) => (a.p.sides ?? 99) - (b.p.sides ?? 99) || holderText(a.p.holder).localeCompare(holderText(b.p.holder))))
    out.push(`  ${sidesText(g.p).padEnd(8)} x${String(g.n).padEnd(3)} ${(g.p.bound_known ? 'UNBOUND' : 'binding not read').padEnd(17)} ${holderText(g.p.holder).padEnd(34)} seen ${ageText(now - g.newest)} ago  ${g.pids.length <= 4 ? g.pids.join(',') : g.pids.slice(0, 3).join(',') + ',…'}`);
  const tally = {};
  for (const p of [...bound, ...rest]) tally[sidesText(p)] = (tally[sidesText(p)] ?? 0) + 1;
  out.push(`TOTAL ${bound.length + rest.length}: ${Object.entries(tally).sort().map(([k, v]) => `${v} ${k}`).join(', ')}`);
  if (includeMissing) {
    out.push(`MISSING (${gone.length}) — gone from where last seen, not seen since`);
    for (const p of gone)
      out.push(`  ${p.pid.padEnd(5)} ${sidesText(p).padEnd(8)} ${boundText(p).padEnd(52)} last in ${holderText(p.holder)}, gone ${ageText(now - (p.missing_since ?? p.observed_at))} ago`);
  } else if (gone.length) out.push(`(${gone.length} missing record(s) hidden: --missing)`);
  return out;
}

async function brokerHealth(url) {
  try { return await (await fetch(new URL('/health', url), { signal: AbortSignal.timeout(8000) })).json(); }
  catch { return null; }
}

async function main() {
  const { name: fleet } = resolveFleetName(argv);
  const ctl = resolveControlUrl();
  if (!ctl.url && !opt('--root')) { console.error(ctl.why); process.exit(2); }
  const health = ctl.url ? await brokerHealth(ctl.url) : null;
  // A BROKER IS OURS ONLY WHEN ITS ROSTER IS OUR ROSTER (.claude/rules/fleet-identity.md).
  const norm = (x) => resolve(String(x ?? '')).toLowerCase();
  const ours = health && fleet && health.fleet === fleet &&
    [stateFileFor(fleet), join(String(health.root ?? ''), 'substrate', 'fleets', `${fleet}.json`)].some(f => norm(f) === norm(health.state));
  const sameName = health && fleet && health.fleet === fleet;
  const root = opt('--root') ?? (sameName ? health.root : null) ?? process.cwd();
  const path = process.env.M59_PRISM_REGISTRY || registryPath(root);
  const reg = loadRegistry(path, { roomsByName: loadRoomsByName(root) });
  const { map: icons, source: iconSource } = loadPrismIconMap();
  reg.ingestStorage(new StorageCache({ dir: join(resolve(root), 'substrate', 'storage') }), { icons });

  if (has('--refresh')) {
    if (!health || !sameName) {
      console.error(`--refresh needs the broker holding fleet "${fleet ?? '(unnamed)'}" on ${ctl.url}; it answered ` +
                    `${health ? `fleet "${health.fleet}"` : 'nothing'}. Nothing was looked at.`);
      process.exit(2);
    }
    if (!ours) console.error(`note: the broker says fleet "${health.fleet}" but its roster is ${health.state}, not ${stateFileFor(fleet)} — reading through it anyway (look_at is read-only)`);
    const apply = has('--apply');
    const skip = new Set(String(opt('--skip', '')).split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
    const fl = await controlRpc(ctl.url, 'fleet', {});
    const rows = Array.isArray(fl) ? fl : (fl.characters ?? fl.fleet ?? fl.rows ?? []);
    const plan = [];
    for (const r of rows) {
      const agent = r.agent ?? r.name, character = r.character ?? r.name ?? agent;
      const prisms = (r.pack_items ?? []).filter(i => isPrismName(i.name)).reduce((n, i) => n + (Number(i.amount) || 1), 0);
      if (!prisms) continue;
      const why = r.piloted ? 'piloted by a person' : skip.has(String(agent).toLowerCase()) || skip.has(String(character).toLowerCase()) ? '--skip' : null;
      plan.push({ agent, character, prisms, why });
    }
    for (const p of plan) console.log(`  ${p.why ? 'SKIP' : apply ? 'look' : 'would look'}  ${p.character} (${p.agent}): ${p.prisms} prism(s)${p.why ? ' — ' + p.why : ''}`);
    if (!plan.length) console.log('  no live pack holds a prism (by the fleet rows)');
    if (!apply) console.log('dry run: nothing looked at, nothing saved. Add --apply to look (read-only) and save.');
    else {
      for (const p of plan.filter(x => !x.why)) {
        try {
          const inv = await controlRpc(ctl.url, 'inventory', { agent: p.agent, fresh: false });
          const items = [];
          for (const it of (inv.items ?? []).filter(i => isPrismName(i.name))) {
            const r = await controlRpc(ctl.url, 'look_at', { agent: p.agent, target: it.id }).catch(e => ({ note: e.message }));
            const parsed = Number(r?.id) === Number(it.id) ? parsePrismLook(r.description) : null;
            items.push({ id: it.id, sides: parsed?.sides ?? icons[Number(it.icon_rsc)] ?? null,
                         ...(parsed ? { bound: parsed.bound, glow: parsed.glow } : {}) });
            console.log(`    ${p.character} prism ${it.id}: ${parsed ? `${parsed.sides}-sided, ${parsed.bound ? 'bound to ' + parsed.bound.room_name : 'UNBOUND'}` : `look failed (${r?.note ?? 'no prism text'})`}`);
          }
          reg.observeHolder({ kind: 'character', name: p.character, agent: p.agent }, items,
                            { at: Number(inv.ids_as_of) || Date.now(), generation: inv.last_save_at ?? null, complete: true, source: 'm59-prisms --refresh' });
        } catch (e) { console.log(`    ${p.character}: not read (${e.message})`); }
      }
      console.log(`saved ${saveRegistry(reg, path)}`);
    }
  }

  if (has('--json')) { console.log(JSON.stringify({ path, icons: iconSource, prisms: reg.list({ includeMissing: true }) }, null, 1)); return; }
  console.log(`prisms — ${path}${health ? ` (broker fleet ${health.fleet})` : ''}`);
  for (const line of renderList(reg, { includeMissing: has('--missing') })) console.log(line);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')))
  main().catch(e => { console.error(e?.stack ?? e); process.exit(1); });

export { PrismRegistry };
