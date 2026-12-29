#!/usr/bin/env node
// NEVER SOLD, NEVER THROWN AWAY -- offline guard for tools/m59-never-sell.mjs and every path that has to honour it.
//
//   node tools/m59-never-sell-test.mjs
//
// Operator 2026-12-29: farm the island reagents into the Wryn's Keep (704) "and make sure you mark things as not to be
// sold". What this pins:
//   * the list's four rules: silence holds nothing, an unparseable file says so and holds nothing, an unknown key is
//     reported, a whole name matches singular or plural and never as a substring;
//   * the sale plan blocks a listed reagent AFTER the island ten-cast ceiling, a loadout's overflow and an explicit sell
//     disposition -- and on Ko'catan, where the island sale would otherwise sell it to Zala;
//   * saleBlocked refuses it at the counter by its LIVE name, and sellAll offers it to nobody;
//   * the drop side: dropProtectedNames carries it, the overfarm swap keeps no floor for it, makeRoom / the chalice /
//     the unarmed remedy read it;
//   * protectedItemNames does NOT carry it -- the co-op deposit filter and the giveable larder still move it between our
//     own characters and into the chests (the 2026-09-17 deadlock is unsellable AND undepositable).
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readToolSource } from './autopilot/source.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'm59-never-sell-'));
const listFile = join(scratch, 'never-sell.json');
process.env.M59_NEVER_SELL_FILE = listFile;
process.env.M59_LEDGER_DIR ??= join(scratch, 'ledger');
process.env.M59_GUILD_PLAN = join(scratch, 'no-guild-plan.json');
process.env.M59_STORAGE_DIR = join(scratch, 'storage');
process.env.M59_INVENTORY_INTENT_DIR = join(scratch, 'intent');
process.env.M59_REAGENT_RESERVE_FILE = join(scratch, 'reagent-reserve.json');

const NS = await import('./m59-never-sell.mjs');
const A = await import('./m59-autopilot.mjs');
const S = await import('./m59-skills.mjs');
const I = await import('./m59-items.mjs');
const { saleBlocked } = await import('./m59-inventory-intent.mjs');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`ok ${name}`); };
let tick = 1;
const put = v => {   // a fresh mtime every write, so the stat cache sees each one
  writeFileSync(listFile, typeof v === 'string' ? v : JSON.stringify(v));
  const t = new Date(Date.UTC(2026, 0, 1) + (tick++) * 1000); utimesSync(listFile, t, t);
};

// ----------------------------------------------------------------------------- the island keeper rig (as island-sale-test)
const LOADOUT = { character: 'Farmer', keep: [], sell: [], gear: { weapon: ['axe'], slots: {} },
  carry: [{ item: 'yrxl sap', min: 0, max: 10, match: 'exact' }] };   // a loadout CEILING of 10 sap: the overflow would sell
const PACK = [['axe', 0], ['shilling', 500], ['yrxl sap', 120], ['shaman blood', 80], ['dragonfly eye', 40],
  ['rainbow fern', 30], ['meat pie', 4]];
function rig({ room = 2133, pack = PACK, loadout = LOADOUT, merchants = [] } = {}) {
  const sold = [];
  const inventory = pack.map(([name, amount], i) => ({ id: 100 + i, nameRsc: name, amount }));
  const objects = new Map(merchants.map((name, i) => [990001 + i, { id: 990001 + i, nameRsc: name, flags: 0xffffffff }]));
  const c = { inventory, rsc: { get: x => x }, stat: k => (k === 'might' ? 50 : null),
    using: new Set(inventory.filter(o => o.nameRsc === 'axe').map(o => o.id)), spells: [], room: { objects },
    requestInventory: () => {}, waitFor: async () => ({ events: [] }) };
  const s = { name: 'farmer', client: c, need: () => c, world: { room: { num: room } }, reserveWho: null,
    pacer: { submit: async (_k, f) => f() },
    sellOne: async (merchant, offer, accept) => {
      if (!accept) return { offered_price: 10 * (offer.amount || 1) };
      const live = c.inventory.find(o => o.id === offer.id);
      const k = offer.amount || 1;
      if (live) { if ((live.amount || 0) > k) live.amount -= k; else c.inventory.splice(c.inventory.indexOf(live), 1); }
      sold.push({ name: live?.nameRsc, amount: k });
      return { sold: true, offered_price: 10 * k };
    } };
  const k = Object.assign(Object.create(A.Autopilot.prototype), {
    s, name: 'farmer', policy: { maxWeapons: 1, minSellTripValue: 0, maxCarry: 50, protectedItems: ['entroot berry'] },
    tally: {}, note: () => {}, tradeFact: () => {}, progress: () => {},
    loadout: () => loadout, weaponPriorityNow: () => ['axe'], rouletteTarget: () => null, heldBackIds: () => new Set(),
    guildWantedNames: () => [], chestSourcedNames: () => [], stockpileKeptNames: () => [],
  });
  return { k, c, s, sold };
}
const planOf = k => S.inventorySalePlan(k.s, { keep: I.MARKET_KEEP, protect: k.islandSaleRelease(k.protectedItemNames()),
  loadout: k.saleLoadout(), maxWeapons: 1, weaponPriority: ['axe'] });
const row = (plan, name) => plan.items.find(i => i.name === name);

try {
  await ok('silence holds nothing: no file, nothing is never-sold', () => {
    rmSync(listFile, { force: true });
    const r = NS.readNeverSell();
    assert.equal(r.present, false); assert.deepEqual(r.items, []);
    assert.equal(NS.isNeverSold('yrxl sap'), false); assert.deepEqual(NS.neverSoldNames(), []);
  });
  await ok('a whole name, singular or plural, never a substring', () => {
    put({ items: ['yrxl sap', 'vial of solagh', 'mushroom', 'firesand', 'kriipa claws'] });
    assert.equal(NS.isNeverSold('yrxl sap'), true);
    assert.equal(NS.isNeverSold('Yrxl Sap'), true);
    assert.equal(NS.isNeverSold('vials of solagh'), true, 'the kod plural');
    assert.equal(NS.isNeverSold('kriipa claw'), true, 'a plural on the list matches the singular');
    assert.equal(NS.isNeverSold('mushroom'), true);
    assert.equal(NS.isNeverSold('purple mushroom'), false, '"mushroom" is the plain mushroom, not every mushroom');
    assert.equal(NS.isNeverSold('long sword'), false);
    assert.equal(NS.isNeverSold(''), false);
    assert.equal(NS.isNeverSold('herb', { list: ['herbs'] }), true, 'an explicit list overrides the file');
  });
  await ok('the list is re-read when the file changes (a stat per ask, no restart)', () => {
    put({ items: ['web moss'] });
    assert.equal(NS.isNeverSold('web moss'), true); assert.equal(NS.isNeverSold('yrxl sap'), false);
    put(['yrxl sap']);
    assert.equal(NS.isNeverSold('yrxl sap'), true, 'a bare list is accepted'); assert.equal(NS.isNeverSold('web moss'), false);
  });
  await ok('a file that will not parse is not an empty file: it says so, and holds nothing', () => {
    put('{ "items": ["yrxl sap", ');
    const r = NS.readNeverSell();
    assert.ok(r.unreadable); assert.match(r.problems[0], /will not parse/); assert.deepEqual(r.items, []);
    assert.equal(NS.isNeverSold('yrxl sap'), false);
  });
  await ok('an unknown key is reported, never applied; a non-name entry is skipped and said', () => {
    put({ items: ['shaman blood', 7, ''], sell_these: ['x'], _why: 'comments are fine' });
    const r = NS.readNeverSell();
    assert.deepEqual(r.items, ['shaman blood']);
    assert.ok(r.problems.some(p => /unrecognised key "sell_these"/.test(p)));
    assert.equal(r.problems.filter(p => /not an item name/.test(p)).length, 2);
    assert.ok(!r.problems.some(p => /_why/.test(p)));
  });
  await ok('the example names the ten island reagents by their item-index names', () => {
    assert.equal(NS.EXAMPLE.items.length, 10);
    for (const name of NS.EXAMPLE.items) assert.equal(I.resolveItemName(name), name, name);
  });

  // ------------------------------------------------------------------------------------------------- the sale side
  put({ items: ['yrxl sap', 'shaman blood'] });
  await ok("on Ko'catan the island sale would sell sap and blood to Zala; the list blocks them, the rest still sells", () => {
    const { k } = rig();
    const plan = planOf(k);
    for (const name of ['yrxl sap', 'shaman blood']) {
      const r = row(plan, name);
      assert.notEqual(r.state, 'sell', `${name}: ${JSON.stringify(r)}`);
      assert.equal(r.reason, NS.NEVER_SELL_REASON);
    }
    assert.equal(row(plan, 'dragonfly eye').state, 'sell', 'an island reagent NOT on the list still sells (the island rule)');
    assert.equal(row(plan, 'rainbow fern').state, 'sell');
  });
  await ok('the block comes after a loadout ceiling: 110 sap over a max of 10 is still not for sale', () => {
    const { k } = rig({ room: 39 });   // mainland: only the loadout ceiling speaks
    const r = row(planOf(k), 'yrxl sap');
    assert.notEqual(r.state, 'sell'); assert.equal(r.reason, NS.NEVER_SELL_REASON);
  });
  await ok('an explicit sell disposition (a loot policy / an operator click) cannot override it', () => {
    const { k, s } = rig();
    s.lootDisposition = o => (o?.nameRsc === 'yrxl sap' || o?.name === 'yrxl sap' ? { action: 'sell', reason: 'policy says sell' } : null);
    const r = row(planOf(k), 'yrxl sap');
    assert.notEqual(r.state, 'sell'); assert.equal(r.blocked, NS.NEVER_SELL_REASON);
  });
  await ok('saleBlocked refuses it at the counter by its LIVE name, whatever the caller calls it', () => {
    const { s, c } = rig();
    const sap = c.inventory.find(o => o.nameRsc === 'yrxl sap');
    assert.equal(saleBlocked(s, { id: sap.id, name: 'something else' }), NS.NEVER_SELL_REASON);
    const eye = c.inventory.find(o => o.nameRsc === 'dragonfly eye');
    assert.equal(saleBlocked(s, { id: eye.id, name: 'dragonfly eye' }), null);
    assert.equal(saleBlocked(null, { id: 1, name: 'shaman blood' }), NS.NEVER_SELL_REASON, 'no session: still by name');
  });
  await ok("sellAll at Zala's counter sells the eyes and ferns and offers no sap or blood", async () => {
    const { s, sold } = rig({ merchants: ["Zala ix'Mecya"] });
    const r = await S.sellAll(s, { merchant: 990001, keep: I.MARKET_KEEP, protect: [], loadout: LOADOUT, maxWeapons: 1 });
    const names = sold.map(x => x.name);
    assert.ok(!names.includes('yrxl sap') && !names.includes('shaman blood'), JSON.stringify(sold));
    assert.ok(names.includes('dragonfly eye'), JSON.stringify(r));
  });

  // ------------------------------------------------------------------------------------------------- the drop side
  await ok('dropProtectedNames carries the list; protectedItemNames does not (deposit and give still work)', () => {
    const { k } = rig();
    assert.ok(k.dropProtectedNames().includes('yrxl sap'));
    assert.ok(k.dropProtectedNames().includes('entroot berry'), 'the ordinary protect list is still in it');
    assert.ok(!k.protectedItemNames().includes('yrxl sap'), 'the co-op deposit filter must not gain it');
  });
  await ok('every keeper drop path reads it: overfarm swap (no floor), makeRoom, the chalice planner, the unarmed remedy', () => {
    const src = readToolSource(new URL('./m59-autopilot.mjs', import.meta.url), 'utf8');
    assert.match(src, /setOverfarmPolicy\?\.\(this\.policy\.overfarm \?\? null, this\.dropProtectedNames/);
    assert.match(src, /Object\.entries\(this\.carryFloors\(\)\)\.filter\(\(\[k\]\) => !isNeverSold\(k\)\)/);
    assert.equal((src.match(/planRoom\(\{ pack, roomFor: cap\?\.room_for \?\? null, protect: this\.dropProtectedNames/g) ?? []).length, 2);
    assert.match(src, /skills\.itemIsProtected\(name, this\.dropProtectedNames\?\.\(\) \?\? this\.protectedItemNames\(\)\)\) return false;/);
    assert.match(src, /if \(isNeverSold\(name\)\) return 'never sold or dropped/);
  });
  await ok('the overfarm swap: a protected name with a floor offers its overage; with no floor it stays entire', async () => {
    const { planPickup, OVERFARM_DEFAULTS } = await import('./m59-overfarm.mjs');
    const plan = (protect, floors) => planPickup({ floor: [{ id: 1, name: 'diamond', amount: 5 }],
      pack: [{ id: 2, name: 'rainbow fern', amount: 500 }], policy: { ...OVERFARM_DEFAULTS, enabled: true },
      protect, floors, capacity: 2000, sifted: 0 });
    assert.equal(plan([], {}).swaps.length, 1, 'unprotected: the fern is swapped for the diamond');
    assert.equal(plan(['rainbow fern'], { 'rainbow fern': 10 }).swaps.length, 1, 'a floor makes the overage swappable');
    assert.equal(plan(['rainbow fern'], {}).swaps.length, 0, 'which is why the keeper strips never-sold names from the floors');
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(`\n${n} passed`);
