// Offline guard for tools/m59-hall-depot.mjs, the depot errands and the keeper's stockHall. No socket.
//
//   node tools/m59-hall-depot-test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'm59-hall-depot-'));
const storage = join(tmp, 'storage');
const depotFile = join(tmp, 'hall-depot.json');
process.env.M59_STORAGE_DIR = storage;
process.env.M59_HALL_DEPOT_FILE = depotFile;
const { readHallDepot, depotHall, depotFor, parseStockTargets, stockWants, surplusDeposit, LEGACY_DEPOT_HALL } =
  await import('./m59-hall-depot.mjs');
const { hallDrawSteps, defaultHall, HALL } = await import('./m59-hall-access.mjs');
const { GuildRegistry } = await import('./m59-guild-registry.mjs');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`ok ${name}`); };
const put = v => writeFileSync(depotFile, typeof v === 'string' ? v : JSON.stringify(v));
const clear = () => rmSync(depotFile, { force: true });

try {
  await ok('silence is the old behaviour: no file, errands default to 714 and no keeper switches', () => {
    clear();
    const p = readHallDepot();
    assert.equal(p.present, false); assert.equal(p.hall, null);
    assert.equal(depotHall(), 714); assert.equal(defaultHall(), HALL);
    assert.equal(depotFor({ guild: 'The Second Swines', rank: 3, registry: { ownerOfHall: () => 'Hallibearton', allied: () => true } }).hall, null);
  });
  await ok('a depot of 704 is every errand\'s default, and an explicit hall still wins', () => {
    put({ hall: 704, keeper: false });
    assert.equal(depotHall(), 704);
    assert.equal(defaultHall(), 704);
    const steps = hallDrawSteps({ wants: [{ item: 'herb', amount: 5 }] });
    assert.equal(steps.find(s => s.do === 'walk').to ?? steps.find(s => s.do === 'walk').room, 704);
    const named = hallDrawSteps({ wants: [], hall: 713 });
    assert.equal(named.find(s => s.do === 'walk').to ?? named.find(s => s.do === 'walk').room, 713);
  });
  await ok('the chalice ride is judged against the hall it is meant to reach, not 714', () => {
    put({ hall: 704 });
    const ride = hallDrawSteps({ wants: [], holder: 'hk1' })[0];
    assert.equal(ride.do, 'ride_chalice'); assert.equal(ride.expect, 704); assert.equal(ride.optional, true);
  });
  await ok('a file that will not parse is not an empty file: it says so and keeps the old hall', () => {
    put('{ "hall": 704, ');
    const p = readHallDepot();
    assert.ok(p.unreadable); assert.equal(p.hall, null); assert.match(p.problems[0], /will not parse/);
    assert.equal(depotHall(), 714);
  });
  await ok('an unsurveyed hall is refused (its doors are not mapped), an unknown key reported, never applied', () => {
    put({ hall: 706, keeper: 'yes', colour: 'blue' });
    const p = readHallDepot();
    assert.equal(p.hall, null); assert.equal(p.keeper, false);
    assert.ok(p.problems.some(x => /706 has no surveyed passage/.test(x)));
    assert.ok(p.problems.some(x => /unrecognised key "colour"/.test(x)));
    assert.ok(p.problems.some(x => /keeper must be true or false/.test(x)));
  });
  await ok('depotFor: CanEnter\'s rule — owner or the OWNER\'s ally, rank SIR or better', () => {
    const policy = { hall: 704, keeper: true, guilds: null, file: 'x' };
    const reg = { ownerOfHall: r => (r === 704 ? 'Hallibearton' : null),
                  allied: (a, b) => a === 'Hallibearton' && ['The Second Swines', 'Rowlfs of War'].includes(b) };
    assert.equal(depotFor({ guild: 'Hallibearton', rank: 3, registry: reg, policy }).hall, 704);
    assert.equal(depotFor({ guild: 'Rowlfs of War', rank: 3, registry: reg, policy }).hall, 704, 'a guild with no hall of its own');
    const stranger = depotFor({ guild: 'Strangers', rank: 5, registry: reg, policy });
    assert.equal(stranger.hall, null); assert.match(stranger.why, /does not list "Strangers"/);
    const apprentice = depotFor({ guild: 'The Second Swines', rank: 1, registry: reg, policy });
    assert.equal(apprentice.hall, null); assert.match(apprentice.why, /below SIR/);
    assert.equal(depotFor({ guild: 'Hallibearton', rank: 3, registry: reg, policy: { ...policy, keeper: false } }).hall, null,
      'keeper:false switches only the errands');
    assert.equal(depotFor({ guild: 'The Second Swines', rank: 3, registry: reg, policy: { ...policy, guilds: ['Rowlfs of War'] } }).hall, null,
      'a guilds list switches only the guilds it names');
    const unowned = depotFor({ guild: 'Hallibearton', rank: 3, registry: { ownerOfHall: () => null }, policy });
    assert.equal(unowned.hall, null); assert.match(unowned.why, /no guild is recorded as its owner/);
  });
  await ok('the keeper\'s stockHall: the depot when its owner admits us, its own hall otherwise; guildHall untouched', async () => {
    const reg = new GuildRegistry({ dir: storage });
    reg.recordRoster({ name: 'Hallibearton', members: [{ name: 'Fozzie', rank: 5 }] });
    reg.recordRoster({ name: 'The Second Swines', members: [{ name: 'Zoot', rank: 3 }] });
    reg.recordRoster({ name: 'Strangers', members: [{ name: 'Nobody', rank: 5 }] });
    reg.recordHall(704, 'Hallibearton'); reg.recordHall(714, 'The Second Swines');
    reg.recordAlliance('Hallibearton', 'The Second Swines');
    await import('./m59-autopilot.mjs');   // hall.mjs and the autopilot import each other: the autopilot first
    const { HallPart } = await import('./autopilot/hall.mjs');
    const fake = (guild, hall, rank = 3) => ({ guildHall: () => ({ guild, rank, hall, hall_source: 'registry' }) });
    put({ hall: 704, keeper: true });
    const zoot = HallPart.prototype.stockHall.call(fake('The Second Swines', 714));
    assert.equal(zoot.hall, 704); assert.equal(zoot.own_hall, 714); assert.equal(zoot.depot, true); assert.equal(zoot.depot_owner, 'Hallibearton');
    const stranger = HallPart.prototype.stockHall.call(fake('Strangers', null));
    assert.equal(stranger.hall, null); assert.match(stranger.depot_why, /does not list/);
    put({ hall: 704, keeper: false });
    assert.equal(HallPart.prototype.stockHall.call(fake('The Second Swines', 714)).hall, 714, 'errand-only depot leaves keepers alone');
    clear();
    assert.equal(HallPart.prototype.stockHall.call(fake('The Second Swines', 714)).hall, 714, 'no file, no change');
  });
  await ok('stock targets parse from item:keep lists, JSON lists and JSON maps; nonsense throws', () => {
    assert.deepEqual(parseStockTargets('elderberry:100, herb:120'), [{ item: 'elderberry', keep: 100 }, { item: 'herb', keep: 120 }]);
    assert.deepEqual(parseStockTargets('[{"item":"entroot berry","keep":40}]'), [{ item: 'entroot berry', keep: 40 }]);
    assert.deepEqual(parseStockTargets('{"orc tooth":10}'), [{ item: 'orc tooth', keep: 10 }]);
    assert.throws(() => parseStockTargets('herb'), /item:keep/);
    assert.throws(() => parseStockTargets('herb:-1'), /keep must be/);
  });
  await ok('stockWants draws only the shortfall, by exact name, singular or plural', () => {
    const pack = [{ name: 'herbs', amount: 30 }, { name: 'elderberry', amount: 150 }, { name: 'purple mushroom', amount: 4 }];
    assert.deepEqual(stockWants(pack, parseStockTargets('herb:120,elderberry:100,mushroom:10')).map(w => [w.item, w.amount]),
      [['herb', 90], ['mushroom', 10]], 'a purple mushroom is not a "mushroom" for a draw');
  });
  await ok('surplusDeposit puts in only what is above the floor, counted the way the put matches (substring)', () => {
    const pack = [{ name: 'herbs', amount: 130 }, { name: 'purple mushroom', amount: 15 }, { name: 'red mushroom', amount: 10 }];
    assert.deepEqual(surplusDeposit(pack, parseStockTargets('herb:40,mushroom:20,elderberry:5')).map(w => [w.item, w.amount]),
      [['herb', 90], ['mushroom', 5]]);
  });

  // THE ERRANDS, BUILT AND DRIVEN BY A FAKE: the pack read decides whether anything walks.
  const drive = async (steps, call) => {
    const done = [];
    for (const s of steps) {
      if (typeof s.when === 'function' && !s.when({})) { done.push(`skip:${s.do}`); continue; }
      if (s.do === 'verify') { const v = await s.fn({ agent: 't3', call, state: {} }); done.push(`verify:${v === true || v?.ok ? 'ok' : 'fail'}`); }
      else done.push(`${s.do}:${s.to ?? s.room ?? ''}`);
    }
    return done;
  };
  await ok('depot-stock: a body short of herbs walks to the depot, draws the shortfall and goes back where it started', async () => {
    put({ hall: 704 });
    const { script } = await import('./fleetscripts/depot-stock.mjs');
    const pack = { herb: 30 }; const asked = [];
    const call = async (name, args) => {
      if (name === 'inventory') return { items: Object.entries(pack).map(([name, amount]) => ({ name, amount })) };
      if (name === 'hall_withdraw') { asked.push(args.wants); for (const w of args.wants) pack[w.item] = (pack[w.item] ?? 0) + w.amount;
        return { ok: true, took: {} }; }
      throw new Error(name);
    };
    const steps = await script.steps({ agent: 't3', stock: 'herb:100' }, { startRoom: 350 });
    const done = await drive(steps, call);
    assert.deepEqual(done, ['verify:ok', 'walk:704', 'verify:ok', 'walk:350']);
    assert.deepEqual(asked, [[{ item: 'herb', amount: 70 }]]);
  });
  await ok('depot-stock: a body already at its targets walks nowhere', async () => {
    const { script } = await import('./fleetscripts/depot-stock.mjs');
    const call = async (name) => { if (name === 'inventory') return { items: [{ name: 'herbs', amount: 200 }] }; throw new Error(name); };
    const steps = await script.steps({ agent: 't3', stock: 'herb:100' }, { startRoom: 350 });
    assert.deepEqual(await drive(steps, call), ['verify:ok', 'skip:walk', 'skip:verify', 'skip:walk']);
  });
  await ok('depot-deposit: only the surplus over the floor is put in, as one counted entry', async () => {
    const { script } = await import('./fleetscripts/depot-deposit.mjs');
    const pack = { herbs: 130 }; const deposits = [];
    const call = async (name, args) => {
      if (name === 'inventory') return { items: Object.entries(pack).map(([name, amount]) => ({ name, amount })) };
      if (name === 'hall_withdraw') { deposits.push(args.deposit); pack.herbs -= args.deposit[0].amount; return { ok: true }; }
      throw new Error(name);
    };
    const steps = await script.steps({ agent: 't3', surplus: 'herb:40', hall: 714 }, { startRoom: 38 });
    assert.deepEqual(await drive(steps, call), ['verify:ok', 'walk:714', 'verify:ok', 'walk:38']);
    assert.deepEqual(deposits, [[{ item: 'herb', amount: 90 }]]);
    assert.equal(pack.herbs, 40);
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${n} passed`);
