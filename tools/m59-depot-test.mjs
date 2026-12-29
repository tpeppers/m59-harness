#!/usr/bin/env node
// THE DEPOT FARM, OFFLINE: the ledger (m59-depot.mjs), the bank trip (fleetscripts/depot-haul.mjs) and its trigger
// (m59-depot-farm.mjs). No socket, no roster.
//
//   node tools/m59-depot-test.mjs
//
// What this pins:
//   * a haul puts in every hauled reagent the pack holds less its keep, counted by WHOLE name (never "mushroom" for every
//     mushroom), in the pack's own spelling;
//   * the run: depot walk arrives -> deposit there, home, one `deposit` receipt with the amounts read off the pack;
//     depot walk fails on the island -> the island hall, recorded as a fallback with a `route` receipt; fails off the
//     island -> no fallback, home, `no_deposit`; a door refusal -> home, `no_deposit`; nothing to haul -> walks nowhere;
//   * the island fallback hall is read from guild-halls.json, then chest readings, then 713;
//   * the ledger sums deposits per day per character, and stock against targets with the chests' 24,000-bulk ceiling;
//   * the trigger hauls only a full pack of depot reagents, never a piloted, dead or cooling body, fullest first.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'm59-depot-'));
process.env.M59_STORAGE_DIR = join(tmp, 'storage');
process.env.M59_DEPOT_LEDGER = join(tmp, 'depot-ledger.ndjson');
process.env.M59_NEVER_SELL_FILE = join(tmp, 'never-sell.json');
process.env.M59_HALL_DEPOT_FILE = join(tmp, 'hall-depot.json');
writeFileSync(process.env.M59_NEVER_SELL_FILE, JSON.stringify({ items: ['yrxl sap', 'shaman blood', 'vial of solagh'] }));
writeFileSync(process.env.M59_HALL_DEPOT_FILE, JSON.stringify({ hall: 704, keeper: true, guilds: null }));

const D = await import('./m59-depot.mjs');
const F = await import('./m59-depot-farm.mjs');
const { script, ISLAND_RANGE, haulItems } = await import('./fleetscripts/depot-haul.mjs');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`ok ${name}`); };
const ledger = () => D.readDepotLedger().rows;
const clearLedger = () => rmSync(process.env.M59_DEPOT_LEDGER, { force: true });

// A RUNNER WITH THE FLEETSCRIPT'S OWN SKIP RULES (m59-fleetscript.mjs runOne): a step whose `when` is false is skipped
// as done; a failed OPTIONAL walk skips every following step up to the next walk or `anywhere` step; any other failure
// unwinds to the `always` steps. `world.walk(to)` decides whether a walk arrives and moves the body.
async function run(steps, world) {
  const trace = [];
  let failed = false;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (failed && !s.always) continue;
    if (typeof s.when === 'function' && !s.when({})) { trace.push(`skip:${s.do}`); continue; }
    let r;
    if (s.do === 'walk') r = world.walk(Number(s.to));
    else if (s.do === 'verify') { const v = await s.fn({ agent: 't6', call: world.call, state: {}, fleet: 'prod' }); r = v === true || v?.ok ? { ok: true } : { ok: false, why: v?.why }; }
    else r = { ok: true };
    trace.push(`${s.do}${s.do === 'walk' ? `:${s.to}` : ''}:${r.ok ? 'ok' : 'fail'}`);
    if (!r.ok) {
      if (s.optional) {
        if (s.do === 'walk') while (i + 1 < steps.length && steps[i + 1].do !== 'walk' && !steps[i + 1].anywhere) { i++; trace.push('skipped'); }
        continue;
      }
      failed = true;
    }
  }
  return trace;
}
function world({ pack, room = 2133, reach = () => true, door = () => true } = {}) {
  const w = { room, pack: { ...pack }, deposits: [] };
  w.walk = to => { if (!reach(to, w.room)) return { ok: false }; w.room = to; return { ok: true }; };
  w.call = async (name, args) => {
    if (name === 'inventory') return { items: Object.entries(w.pack).map(([name, amount]) => ({ name, amount })) };
    if (name === 'fleet') return { fleet: [{ agent: 't6', character: 'Beaker' }] };
    if (name === 'look') return { room: { num: w.room } };
    if (name === 'hall_withdraw') {
      if (!door(w.room)) return { ok: false, why: 'the hall refused the stranger' };   // not a passage refusal: no 15 s retry
      w.deposits.push({ hall: w.room, deposit: args.deposit });
      // A stack put in whole LEAVES the pack (amount 0 on the wire is ONE unstackable item, not none).
      for (const d of args.deposit) { const left = (w.pack[d.item] ?? 0) - d.amount; if (left > 0) w.pack[d.item] = left; else delete w.pack[d.item]; }
      return { ok: true };
    }
    throw new Error(`unexpected call ${name}`);
  };
  return w;
}

try {
  // ------------------------------------------------------------------------------------------ the arithmetic
  await ok('haulPuts: every hauled item less its keep, by whole name, in the pack\'s spelling', () => {
    const pack = [{ name: 'yrxl sap', amount: 120 }, { name: 'vials of solagh', amount: 30 }, { name: 'purple mushroom', amount: 40 },
      { name: 'mushroom', amount: 5 }, { name: 'shaman blood', amount: 10 }];
    const puts = D.haulPuts(pack, ['yrxl sap', 'vial of solagh', 'mushroom', 'shaman blood'], { 'shaman blood': 10, 'yrxl sap': 20 });
    assert.deepEqual(puts.map(p => [p.item, p.amount]), [['yrxl sap', 100], ['vials of solagh', 30], ['mushroom', 5]]);
    assert.deepEqual(D.haulPuts(pack, []), []);
  });
  await ok('depositedBetween reads amounts off the pack, never what was asked', () => {
    const before = [{ name: 'yrxl sap', amount: 100 }, { name: 'shaman blood', amount: 30 }];
    const after = [{ name: 'yrxl sap', amount: 40 }, { name: 'shaman blood', amount: 30 }];
    assert.deepEqual(D.depositedBetween(before, after, [{ item: 'yrxl sap' }, { item: 'shaman blood' }]), { 'yrxl sap': 60 });
  });
  await ok('the haul\'s island range is the keeper\'s', async () => {
    const A = await import('./m59-autopilot.mjs');
    assert.deepEqual([...ISLAND_RANGE], [...A.ISLAND_ROOMS]);
  });
  await ok('haulItems: items= wins, else the never-sell list', () => {
    assert.deepEqual(haulItems('web moss, firesand'), ['web moss', 'firesand']);
    assert.deepEqual(haulItems(''), ['yrxl sap', 'shaman blood', 'vial of solagh']);
  });
  await ok('islandHall: guild-halls.json first, then chest readings, then 713', () => {
    const storage = process.env.M59_STORAGE_DIR;
    rmSync(storage, { recursive: true, force: true });
    assert.equal(D.islandHall().room, 713); assert.match(D.islandHall().source, /default/);
    mkdirSync(join(storage, 'chests', '705'), { recursive: true });
    assert.equal(D.islandHall().room, 705);
    writeFileSync(join(storage, 'guild-halls.json'), JSON.stringify({ halls: { 704: { guild: 'Hallibearton' }, 713: { guild: 'Rowlfs of War' } } }));
    assert.equal(D.islandHall().room, 713); assert.match(D.islandHall().source, /Rowlfs of War/);
    rmSync(storage, { recursive: true, force: true });
  });

  // ------------------------------------------------------------------------------------------ the run
  await ok('the depot walk arrives: deposit in 704, walk home, one deposit receipt with the pack\'s amounts', async () => {
    clearLedger();
    const w = world({ pack: { 'yrxl sap': 120, 'shaman blood': 80, 'meat pie': 3 } });
    const steps = await script.steps({ agent: 't6' }, { startRoom: 2133 });
    const trace = await run(steps, w);
    assert.deepEqual(trace, ['verify:ok', 'walk:704:ok', 'verify:ok', 'skip:verify', 'skip:walk', 'skip:verify', 'walk:2133:ok', 'verify:ok']);
    assert.deepEqual(w.deposits, [{ hall: 704, deposit: [{ item: 'yrxl sap', amount: 120 }, { item: 'shaman blood', amount: 80 }] }]);
    assert.equal(w.pack['meat pie'], 3);
    const rows = ledger();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, 'deposit'); assert.equal(rows[0].hall, 704); assert.equal(rows[0].fallback, false);
    assert.deepEqual(rows[0].deposited, { 'yrxl sap': 120, 'shaman blood': 80 });
    assert.equal(rows[0].character, 'Beaker'); assert.equal(rows[0].fleet, 'prod'); assert.equal(rows[0].from, 2133);
  });
  await ok('no route from the island: the island hall instead, recorded as a fallback, then home', async () => {
    clearLedger();
    const w = world({ pack: { 'yrxl sap': 50 }, reach: to => to !== 704 });
    const steps = await script.steps({ agent: 't6', fallback: 713 }, { startRoom: 2133 });
    const trace = await run(steps, w);
    assert.deepEqual(trace, ['verify:ok', 'walk:704:fail', 'skipped', 'verify:ok', 'walk:713:ok', 'verify:ok', 'walk:2133:ok', 'verify:ok']);
    assert.deepEqual(w.deposits.map(d => d.hall), [713]);
    const rows = ledger();
    assert.deepEqual(rows.map(r => r.kind), ['route', 'deposit']);
    assert.equal(rows[0].fallback, 713); assert.equal(rows[0].at_room, 2133);
    assert.equal(rows[1].hall, 713); assert.equal(rows[1].fallback, true);
  });
  await ok('the depot walk fails OFF the island: no fallback, home, and a no_deposit receipt', async () => {
    clearLedger();
    let first = true;
    const w = world({ pack: { 'yrxl sap': 50 }, reach: (to, from) => { if (to === 704 && first) { first = false; w.room = 350; return false; } return true; } });
    const steps = await script.steps({ agent: 't6', fallback: 713 }, { startRoom: 2133 });
    const trace = await run(steps, w);
    assert.deepEqual(trace, ['verify:ok', 'walk:704:fail', 'skipped', 'verify:ok', 'skip:walk', 'skip:verify', 'walk:2133:ok', 'verify:ok']);
    assert.deepEqual(w.deposits, []);
    assert.deepEqual(ledger().map(r => r.kind), ['route', 'no_deposit']);
  });
  await ok('fallback=-1: a failed depot walk deposits nothing anywhere and walks home', async () => {
    clearLedger();
    const w = world({ pack: { 'yrxl sap': 50 }, reach: to => to !== 704 });
    const steps = await script.steps({ agent: 't6', fallback: -1 }, { startRoom: 2133 });
    await run(steps, w);
    assert.deepEqual(w.deposits, []); assert.equal(w.room, 2133);
    assert.deepEqual(ledger().map(r => r.kind), ['route', 'no_deposit']);
  });
  await ok('the door refuses (a guild the depot does not admit): the run unwinds home, no_deposit', async () => {
    clearLedger();
    const w = world({ pack: { 'yrxl sap': 50 }, door: room => room !== 704 });
    const steps = await script.steps({ agent: 't6' }, { startRoom: 2133 });
    const trace = await run(steps, w);
    assert.deepEqual(trace, ['verify:ok', 'walk:704:ok', 'verify:fail', 'walk:2133:ok', 'verify:ok']);
    assert.deepEqual(ledger().map(r => r.kind), ['no_deposit']);
  });
  await ok('nothing to haul: walks nowhere and records nothing', async () => {
    clearLedger();
    const w = world({ pack: { 'meat pie': 4 } });
    const steps = await script.steps({ agent: 't6' }, { startRoom: 2133 });
    const trace = await run(steps, w);
    assert.ok(!trace.some(t => /^walk:.*:ok$/.test(t)), trace.join());
    assert.deepEqual(ledger(), []);
  });

  // ------------------------------------------------------------------------------------------ the ledger
  await ok('depositsByDay: per UTC day per character, deposits only, fleet and hall filters', () => {
    const rows = [
      { at: '2026-12-29T01:00:00Z', kind: 'deposit', agent: 't6', character: 'Beaker', fleet: 'prod', hall: 704, deposited: { 'yrxl sap': 100 } },
      { at: '2026-12-29T05:00:00Z', kind: 'deposit', agent: 't6', character: 'Beaker', fleet: 'prod', hall: 704, deposited: { 'yrxl sap': 20, 'shaman blood': 5 } },
      { at: '2026-12-29T06:00:00Z', kind: 'deposit', agent: 't8', character: 'Robin', fleet: 'prod', hall: 713, fallback: true, deposited: { 'shaman blood': 40 } },
      { at: '2026-12-30T01:00:00Z', kind: 'no_deposit', agent: 't6', fleet: 'prod', hall: 704 },
      { at: '2026-12-30T02:00:00Z', kind: 'deposit', agent: 't6', character: 'Beaker', fleet: 'lab', hall: 704, deposited: { 'yrxl sap': 9 } },
    ];
    const all = D.depositsByDay(rows, { fleet: 'prod' });
    assert.equal(all.length, 2);
    assert.deepEqual(all[0], { day: '2026-12-29', who: 'Beaker', hall: 704, fallback: false, items: { 'yrxl sap': 120, 'shaman blood': 5 }, total: 125 });
    assert.equal(all[1].fallback, true);
    assert.equal(D.depositsByDay(rows, { fleet: 'prod', hall: 713 }).length, 1);
  });
  await ok('stock against targets, and the chests\' 24,000-bulk ceiling', async () => {
    const { normalisePlan } = await import('./m59-guildwants.mjs');
    const plan = normalisePlan({ hall_room: 704, chests: { r43c15: { items: [{ item: 'yrxl sap', target: 44100 }, { item: 'wand', target: 10, also: ['lightning wand'] }] } } });
    const stock = D.hallStock([{ slot: 'r43c15', items: [{ name: 'yrxl sap', amount: 600 }, { name: 'lightning wand', amount: 4 }], observed_at: 1 }]);
    const rows = D.stockVsTargets(plan, stock);
    const sap = rows.find(r => r.item === 'yrxl sap');
    assert.equal(sap.have, 600); assert.equal(sap.short, 43500); assert.equal(sap.bulk_each, 5);
    assert.equal(sap.target_bulk, 220500, 'Goal B sap alone is nine chests');
    assert.equal(rows.find(r => r.item === 'wand').have, 4, 'also-names count toward their target');
    assert.ok(stock.chests[0].bulk >= 3000, 'six hundred sap is 3,000 bulk'); assert.ok(Math.abs(stock.chests[0].fullness - stock.chests[0].bulk / 24000) < 1e-9);
  });
  await ok('a receipt is one JSON line; a broken line is counted, never fatal', () => {
    clearLedger();
    D.appendDepotReceipt({ kind: 'deposit', agent: 't6', hall: 704, deposited: { 'yrxl sap': 1 } });
    writeFileSync(process.env.M59_DEPOT_LEDGER, readFileSync(process.env.M59_DEPOT_LEDGER, 'utf8') + '{not json\n');
    const r = D.readDepotLedger();
    assert.equal(r.rows.length, 1); assert.equal(r.bad, 1);
  });

  await ok('the island depot loot list carries every never-sell example reagent (else a looted reagent is sold)', async () => {
    const { DEPOT_LOOT } = await import('../substrate/farm-strategies.example/_island-depot-loot.mjs');
    const { EXAMPLE } = await import('./m59-never-sell.mjs');
    const { itemNameKey } = await import('./m59-items.mjs');
    const loot = new Set(DEPOT_LOOT.map(itemNameKey));
    for (const r of EXAMPLE.items ?? EXAMPLE) assert.ok(loot.has(itemNameKey(r)), `${r} is not on the depot loot list`);
  });

  // ------------------------------------------------------------------------------------------ the trigger
  const names = ['yrxl sap', 'shaman blood'];
  const row = (agent, percent, items, extra = {}) => ({ agent, character: agent.toUpperCase(), health: '150/150',
    pack: { percent }, pack_items: Object.entries(items).map(([name, amount]) => ({ name, amount })), piloted: null, human_held: false, ...extra });
  await ok('decideHauls: a full pack of depot reagents is due, fullest first; the rest say why not', () => {
    const now = 1_000_000;
    const rows = [row('t6', 85, { 'yrxl sap': 300 }), row('t8', 95, { 'shaman blood': 400 }), row('t9', 92, { 'long sword': 9, 'yrxl sap': 10 }),
      row('t5', 60, { 'yrxl sap': 200 }), row('t2', 99, { 'yrxl sap': 500 }, { piloted: { pid: 1 } }),
      row('t3', 99, { 'yrxl sap': 500 }, { health: '0/150' }), row('t4', 99, { 'yrxl sap': 500 })];
    const r = F.decideHauls(rows, { agents: ['t6', 't8', 't9', 't5', 't2', 't3', 't4', 't7'], names, at: 80, minUnits: 50,
      cooldownUntil: { t4: now + 5 * 60_000 }, now });
    assert.deepEqual(r.due.map(d => d.agent), ['t8', 't6']);
    const why = Object.fromEntries(r.skip.map(s => [s.agent, s.why]));
    assert.match(why.t9, /only 10 hauled units/); assert.match(why.t5, /60% < 80%/); assert.match(why.t2, /piloting/);
    assert.match(why.t3, /dead/); assert.match(why.t4, /cooling down for 5 more min/); assert.match(why.t7, /not on the fleet board/);
  });
  await ok('haulLine and the cooldown: a run that moved nothing waits an hour', () => {
    assert.equal(F.haulLine('t6'), 'depot-haul agents=t6');
    assert.equal(F.haulLine('t6', { keep: 'kriipa claw:20', hall: 704, fallback: -1 }), 'depot-haul agents=t6 keep=kriipa%20claw:20 hall=704 fallback=-1');
    // One token per argument as the REPL splits it, and the keep list comes back whole from its %20 decode.
    const toks = F.haulLine('t6', { keep: 'kriipa claw:20,vial of solagh:40' }).split(/\s+/);
    assert.equal(toks.length, 3);
    assert.equal(decodeURIComponent(toks[2]), 'keep=kriipa claw:20,vial of solagh:40');
    assert.equal(F.cooldownAfter({ moved: true, now: 0 }), 20 * 60_000);
    assert.equal(F.cooldownAfter({ moved: false, now: 0 }), 60 * 60_000);
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${n} passed`);
