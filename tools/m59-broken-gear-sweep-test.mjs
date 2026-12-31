#!/usr/bin/env node
// OFFLINE. The broken-gear sweep covers armour, and a stock name does not save a ruined piece.
//   node tools/m59-broken-gear-sweep-test.mjs
import assert from 'node:assert/strict';
import { Autopilot } from './m59-autopilot.mjs';

const RUINED = 'This leather armor is useless, torn beyond repair.', SOUND = 'This leather armor is in flawless condition.';
function run({ items, using = new Set(), policy = {}, stock = [], duty = [], never = [], held = [], onLook } = {}) {
  const dropped = [], looked = [], names = new Map(items.map(i => [i.id, i.name]));
  let last = null;
  const c = { inventory: items.map(i => ({ id: i.id, nameRsc: i.id, rarity: i.rarity ?? 0 })), using, evSeq: 0,
    rsc: { get: id => names.get(id) ?? '' }, look(id) { looked.push(id); last = id; onLook?.(id, c); },
    waitFor: async () => ({ events: last == null ? [] : [{ kind: 'look', id: last, description: items.find(i => i.id === last)?.desc ?? null }] }),
    drop: specs => dropped.push(...specs.map(x => x.id)), requestInventory() {} };
  const k = Object.assign(Object.create(Autopilot.prototype), { policy: { dropJunk: true, ...policy },
    s: { need: () => c, client: c, pacer: { submit: async (_k, fn) => fn() } },
    protectedItemNames: () => [...stock, ...duty, ...(policy.vaultItems ?? []), ...(policy.protectedItems ?? [])],
    dutyBoundNames: () => duty, neverSoldNames: () => never, heldBackIds: () => new Set(held),
    dropSpec: x => ({ id: x.id }), note() {} });
  return { k, c, dropped, looked };
}
const armour = (id, desc, more = {}) => ({ id, name: 'leather armor', desc, ...more });

{ const t = run({ items: [armour(1, RUINED), armour(2, SOUND), { id: 3, name: 'mushroom', desc: 'A mushroom.' }] });
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [1], 'a ruined spare suit goes, a sound one stays');
  assert(!t.looked.includes(3), 'only gear is looked at'); }
{ const t = run({ items: [armour(1, RUINED), armour(2, SOUND)], stock: ['leather armor'] });
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [1], 'a stock-protected name does not keep a ruined piece, and keeps a sound one'); }
{ const t = run({ items: [armour(1, SOUND)], stock: ['leather armor'] });
  t.c._brokenWeapons = new Set([1]);
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [], 'a hearsay condemnation of a protected piece needs a fresh look');
  assert(!t.c._brokenWeapons.has(1), 'and the fresh look lifts it'); }
for (const [why, opt] of [['the own keep list', { policy: { protectedItems: ['leather armor'] } }], ['the vault list', { policy: { vaultItems: ['leather armor'] } }],
  ['a duty', { duty: ['leather armor'] }], ['the never-sell list', { stock: ['leather armor'], never: ['leather armor'] }],
  ['held-back ids', { stock: ['leather armor'], held: [1] }]]) {
  const t = run({ items: [armour(1, RUINED)], ...opt });
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [], why + ' keeps it whatever its condition'); }
{ const t = run({ items: [armour(1, RUINED, { rarity: 2 })], stock: ['leather armor'] });
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [], 'a graded piece is kept'); }
for (const opt of [{ items: [armour(1, RUINED, { rarity: 2 })] }, { items: [armour(1, RUINED)], held: [1] }]) {
  const t = run(opt);
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [], 'graded or held-back armour is kept with no list naming it'); }
{ const t = run({ items: [armour(1, RUINED)], using: new Set([1]) });
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [], 'worn armour is never dropped'); }
{ const t = run({ items: [armour(1, RUINED)], using: null });
  assert.equal(await t.k.sweepBroken(), null);
  assert.deepEqual(t.dropped, [], 'unknown equipment drops nothing'); }
{ const t = run({ items: [armour(1, RUINED)], onLook: (id, c) => c.using.add(id) });
  await t.k.sweepBroken();
  assert.deepEqual(t.dropped, [], 'a piece put on during the look stays on'); }
{ const t = run({ items: [armour(1, RUINED)], policy: { dropJunk: false } });
  assert.equal(await t.k.sweepBroken(), null, 'the drop switch still controls cleanup'); }
console.log('ok - broken armour is swept; protected, worn, graded and sound pieces are not');
process.exit(0);
