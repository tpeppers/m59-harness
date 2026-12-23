#!/usr/bin/env node
// THE BOARDS DRAWN IN THE WORKER ARE THE BOARDS, AND THE CALLER'S LOOP KEEPS TURNING. Offline, scratch folders,
// invented names, no broker.
//
//   node tools/m59-board-worker-test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'm59-board-worker-'));
for (const [k, d] of Object.entries({ LEDGER: 'history', STORAGE: 'storage', BANK: 'banks', ABILITY: 'abilities', TRANSIT: 'transits', GUILD_PLANS: 'plans', EVIDENCE: 'evidence' })) { mkdirSync(join(root, d)); process.env[`M59_${k}_DIR`] = join(root, d); }
process.env.M59_GUILD_PLAN = join(root, 'plan.json');
const { renderBoard } = await import('./m59-board-worker.mjs');
const { withCompendiumRequest } = await import('./m59-compendium-links.mjs');
const inHere = { dashboard: (await import('./m59-dashboard.mjs')).renderDashboard, economy: (await import('./m59-economy-page.mjs')).renderEconomy,
  inventory: (await import('./m59-inventory-page.mjs')).renderInventory, travel: (await import('./m59-travel-page.mjs')).renderTravel };

const WHO = ['Fixture Ada', 'Fixture Bo', 'Fixture Cy'], now = Date.now(), rows = [];
for (let i = 40_000; i > 0; i--) { const t = now - i * 2000, character = WHO[i % 3];
  rows.push(i % 11 === 0 ? { t, type: 'sample', character, level: 30 + i % 3, kills: i % 50, room: 'Tos', room_num: 1, health: '20/30', mana: '5/9', purse: i, elderberry: 3, herbs: 4, strategy: 'baseline', active_s: 5, stalled_s: 1 }
    : i % 5 === 0 ? { t, type: 'event', character, kind: 'killed', creature: 'troll' } : { t, type: 'event', character, kind: 'travel_map_entered', room: 3, pad: 'x'.repeat(200) }); }
const days = new Map(); for (const r of rows) { const d = new Date(r.t).toISOString().slice(0, 10); if (!days.has(d)) days.set(d, []); days.get(d).push(JSON.stringify(r)); }
for (const [d, l] of days) writeFileSync(join(root, 'history', `fleet-${d}.jsonl`), l.join('\n') + '\n');
const live = WHO.map((character, i) => ({ agent: `t${i}`, character, purse: i * 10, wielding: undefined, reagents: { elderberry: 1, herbs: 2 }, pack: { percent: 20, bulk: 1, weight: 2, max: 9, binding: 'bulk', exact: true }, pack_items: [{ name: 'long sword', amount: 1 }] }));
const params = new URLSearchParams({ q: 'hello & <b>' });
const args = { dashboard: { hours: 24, piloted: [WHO[1]], live, communications: { local: true, params, error: 'none here' }, communicationPath: '/fleet' },
  economy: { hours: 168, live, characters: new Set(WHO), view: 'combined' }, inventory: { hours: 168, live, characters: new Set(WHO), hall: null }, travel: { hours: 24, characters: new Set(WHO), sort: 'crossings' } };
// Ages and clocks move between two drawings; everything else must be the same text.
const still = html => html.replace(/\d+(\.\d+)?\s?(ms|s|m|h) ago/g, 'AGE').replace(/\d{1,2}:\d{2}:\d{2}( [AP]M)?/g, 'CLOCK');
const from = (host, f) => new Promise((yes, no) => withCompendiumRequest(() => Promise.resolve().then(f).then(yes, no))({ headers: { host } }, null));

let n = 0; const test = async (name, f) => { await f(); n++; console.log('  ok   ' + name); };
try {
  for (const page of Object.keys(inHere)) await test(`${page}: the same page as drawn in the caller`, async () => {
    const there = await from('10.1.2.3:8902', () => renderBoard(page, args[page])), here = await from('10.1.2.3:8902', () => inHere[page](args[page]));
    assert.ok(here.length > 2000 && here.includes('Fixture Ada')); assert.equal(still(there), still(here)); assert.ok(!there.includes('localhost:8099'), 'links go to the host the browser asked');
  });
  await test('the caller goes on while a board is drawn; two asked for at once are both answered', async () => {
    let worst = 0, last = performance.now(); const t = setInterval(() => { const x = performance.now(); worst = Math.max(worst, x - last); last = x; }, 5);
    const a = performance.now(), here = (inHere.inventory(args.inventory), performance.now() - a); last = performance.now(); worst = 0;
    const got = await Promise.all([renderBoard('inventory', args.inventory), renderBoard('economy', args.economy)]); clearInterval(t);
    assert.ok(got.every(h => h.includes('Fixture Bo'))); console.log(`       drawn here: ${here.toFixed(0)} ms standing still; in the worker: ${worst.toFixed(0)} ms at worst`);
  });
  await test('a row that cannot be handed over goes as JSON', async () => { const html = await renderBoard('inventory', { ...args.inventory, live: live.map(r => ({ ...r, f: () => 1 })) }); assert.ok(html.includes('long sword')); });
  await test('an error is that request\'s own, and the next is answered', async () => {
    await assert.rejects(renderBoard('passwords'), /no such board/); await assert.rejects(renderBoard('dashboard', { hours: 1e300 }), Error); assert.ok((await renderBoard('travel', args.travel)).includes('Travel'));
  });
  await test('one that takes too long is given up, with everybody waiting, and another worker answers', async () => {
    const slow = renderBoard('inventory', args.inventory, { deadlineMs: 1 }), beside = renderBoard('economy', args.economy); await Promise.all([assert.rejects(slow, /not drawn/), assert.rejects(beside, /not drawn/)]);
    assert.ok((await renderBoard('economy', args.economy)).includes('Fixture Cy'));
  });
  await test('the broker draws none of the four itself', () => { const src = readFileSync(fileURLToPath(new URL('./m59-broker.mjs', import.meta.url)), 'utf8');
    assert.doesNotMatch(src, /\brender(Dashboard|Economy|Inventory|Travel)\(/); for (const p of Object.keys(inHere)) assert.match(src, new RegExp(`await renderBoard\\('${p}'`)); });
  console.log(`\n${n} passed, 0 failed`);
} finally { rmSync(root, { recursive: true, force: true }); }
