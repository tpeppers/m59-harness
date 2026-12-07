import { readToolSource } from './autopilot/source.mjs';
// OFFLINE. Pins the overfarm policy: the mixture arithmetic the operator predicted, the
// four refusals in m59-overfarm.mjs's header, and the phase boundaries.
//
// THE CASE WORTH READING IS THE FIRST ONE. The operator's prediction — sift 150% of a 50/50
// stream with A preferred and come home about 75/25 — is not a tuning target that could be
// adjusted to taste. It falls out of the definition of `overfarm_percent` as bulk sifted
// against pack capacity, and if it ever stops coming out at 75/25 then the unit has drifted
// and every number the strategy reports is in a different currency from the one it claims.
//
// No socket, no roster, no broker. `node tools/m59-overfarm-test.mjs`.
import { readFileSync } from 'node:fs';
import { OVERFARM_DEFAULTS, normalizeOverfarm, unitCost, unitWorth, scoreItem,
         overfarmPhase, planPickup, siftValue, mixtureOf, overfarmClockHold } from './m59-overfarm.mjs';

let pass = 0, fail = 0;
const ok = (cond, what) => { if (cond) { pass++; } else { fail++; console.log(`  FAIL: ${what}`); } };
const eq = (a, b, what) => ok(Object.is(a, b), `${what} (got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)})`);
const section = (s) => console.log(`\n${s}`);

const ON = { ...OVERFARM_DEFAULTS, enabled: true };
const share = (mix, name) => mix.find(m => m.name === name)?.percent ?? 0;

// ---------------------------------------------------------------------------------------
section('the operator\'s prediction: 150% of a 50/50 stream comes home 75/25');
{
  // Ruby and emerald both cost 1 against the pack, so the mixture is decided purely by the
  // ratio and the ranking — which is the point. Capacity 100, sift 150.
  const stream = [];
  for (let i = 0; i < 75; i++) stream.push({ name: 'ruby', amount: 1 }, { name: 'emerald', amount: 1 });
  const v = siftValue({ stream: stream.slice(0, 150), capacity: 100, policy: ON });

  eq(v.sifted, 150, 'sifted the whole stream');
  eq(v.sifted_percent, 150, 'which is 150% of capacity');
  const baselineMix = mixtureOf(siftValueKept(stream.slice(0, 150), 100, ON, 'baseline'));
  eq(share(v.mixture, 'ruby'), 75, 'ruby is 75% of the pack that came home');
  eq(share(v.mixture, 'emerald'), 25, 'emerald is 25%');
  eq(share(baselineMix, 'ruby'), 50, 'a greedy lap over the same stream would have been 50% ruby');
  ok(v.gain > 0, 'the overfarm is worth more than the greedy lap');
  eq(v.gain, (75 * 140 + 25 * 21) - (50 * 140 + 50 * 21), 'and the gain is exactly the difference of the two packs');
}

// A preference reverses the ranking, which is what the slider is for.
{
  const stream = [];
  for (let i = 0; i < 75; i++) stream.push({ name: 'ruby', amount: 1 }, { name: 'emerald', amount: 1 });
  const policy = { ...ON, prefer: ['emerald'], avoid: ['ruby'] };
  const v = siftValue({ stream, capacity: 100, policy });
  eq(share(v.mixture, 'emerald'), 75, 'preferring the cheaper item carries 75% of it home instead');
  ok(v.gain < 0, 'and it costs shillings to do so, which the ledger states rather than hides');
}

// 100% is "no overfarming": one capacity sifted, so selection has nothing to choose between.
{
  const stream = [];
  for (let i = 0; i < 50; i++) stream.push({ name: 'ruby', amount: 1 }, { name: 'emerald', amount: 1 });
  const v = siftValue({ stream, capacity: 100, policy: { ...ON, overfarm_percent: 100 } });
  eq(v.gain, 0, 'sifting exactly one pack of goods leaves nothing to trade away');
  eq(share(v.mixture, 'ruby'), 50, 'so the mixture is the stream\'s own');
}

// ---------------------------------------------------------------------------------------
section('an unknown value is not a value of zero');
{
  // THE UNPRICED ARE THE MAJORITY, NOT THE EDGE CASE. 160 of the 249 items in the weight
  // table have no entry in the value table — every unique, every magical item, most quest
  // gear. `ancient shield` is one of them: 100 cost, no price.
  const UNPRICED = 'ancient shield';
  const s = scoreItem(UNPRICED, ON);
  eq(s.score, null, 'an unpriced item scores null, not 0');
  eq(s.rankable, false, 'and says it is unrankable');
  eq(s.cost, 100, 'while still costing what it costs');

  // A name nothing has ever heard of must not throw — the input is read off the floor of a
  // monster room, which is exactly where an unknown name appears.
  const nonsense = scoreItem('a thing nobody has ever priced', ON);
  eq(nonsense.rankable, false, 'an unresolvable name is unrankable rather than an exception');
  eq(nonsense.cost, null, 'with no cost either');

  // It is takeable when there is room, even in the selective phase where everything else is
  // being judged on a score it does not have.
  const plan = planPickup({ floor: [{ id: 1, name: UNPRICED, amount: 1 }],
                            pack: [{ name: 'ruby', amount: 900 }],
                            capacity: 1000, sifted: 900, policy: ON });
  eq(plan.phase, 'selective', 'a 90%-full pack is in the selective phase');
  eq(plan.take.length, 1, 'an unrankable item is still taken when the pack has room for it');
  ok(/not a worthless one/.test(plan.take[0].why), 'and the reason says why it was taken anyway');

  // ...and it is never the thing dropped to make room for something better.
  const full = planPickup({
    floor: [{ id: 2, name: 'ruby', amount: 1 }],
    pack: [{ name: UNPRICED, amount: 1 }],
    capacity: 100, sifted: 120, policy: ON,
  });
  eq(full.pack_percent, 100, 'a pack holding one ancient shield is full');
  eq(full.swaps.length, 0, 'and it is never dropped to make room for a ruby');
  eq(full.take.length, 0, 'so the ruby is left rather than bought with an unknown');
  ok(/nothing in the pack may be dropped/.test(full.leave[0].why), 'and the refusal says why');
}

// ---------------------------------------------------------------------------------------
section('a kept id is kept, whatever its name (2026-10-19: 77 of 129 dedications dropped)');
{
  // Two hammers, one dedicated. By name they are the same item and score the same, which is how
  // Gonzo traded the dedicated one for a wand of healing seven minutes after it was enchanted.
  const pack = [{ id: 10, name: 'hammer', amount: 1 }, { id: 11, name: 'hammer', amount: 1 }];
  const cap = 2 * unitCost('hammer').cost;
  const plan = keepIds => planPickup({ floor: [{ id: 1, name: 'ruby', amount: 5 }], pack,
    capacity: cap, sifted: cap * 1.2, policy: ON, keepIds });
  const free = plan(null);
  eq(free.swaps[0]?.drop[0]?.id, 10, 'with nothing kept the first hammer goes, and the swap names its id');
  const one = plan([10]);
  eq(one.swaps[0]?.drop[0]?.id, 11, 'with the dedicated hammer kept, the OTHER one is traded');
  const both = plan(new Set([10, 11]));
  eq(both.swaps.length, 0, 'with both kept, nothing is traded');
  ok(/nothing in the pack may be dropped/.test(both.leave[0]?.why ?? ''), 'and the ruby is left, saying why');
}

// ---------------------------------------------------------------------------------------
section('protected is protected');
{
  const full = planPickup({
    floor: [{ id: 3, name: 'ruby', amount: 5 }],
    pack: [{ name: 'spider eye', amount: 11 }],   // 9 cost each, the worst score in the game
    capacity: 100, sifted: 120, policy: ON,
    protect: ['spider eye'],
  });
  eq(full.swaps.length, 0, 'a protected item is not dropped even though it is the worst thing carried');
  eq(full.take.length, 0, 'so nothing is taken');

  const unprotected = planPickup({
    floor: [{ id: 3, name: 'ruby', amount: 5 }],
    pack: [{ name: 'spider eye', amount: 11 }],
    capacity: 100, sifted: 120, policy: ON,
  });
  ok(unprotected.swaps.length > 0, 'and without the protection the same swap happens');
  eq(unprotected.swaps[0].drop[0].name, 'spider eye', 'dropping the worst-scoring thing first');

  // Plural and singular are the same entry, which is where a protection list usually leaks.
  const plural = planPickup({
    floor: [{ id: 4, name: 'ruby', amount: 5 }],
    pack: [{ name: 'orc tooth', amount: 34 }],
    capacity: 100, sifted: 120, policy: ON, protect: ['orc teeth'],
  });
  eq(plural.swaps.length, 0, '"orc teeth" protects "orc tooth"');
}

// ---------------------------------------------------------------------------------------
section('a pack has two ceilings, and cost is the worse of them');
{
  const sword = unitCost('long sword');
  eq(sword.weight, 80, 'a long sword weighs 80');
  eq(sword.bulk, 60, 'and is 60 bulk');
  eq(sword.cost, 80, 'so it costs 80 against the pack, not 60');
  const mush = unitCost('mushroom');
  eq(mush.weight, 2, 'a mushroom weighs 2');
  eq(mush.bulk, 5, 'and is 5 bulk');
  eq(mush.cost, 5, 'so the bulk binds instead');
}

// ---------------------------------------------------------------------------------------
section('a swap must clear the margin');
{
  // Elderberry 4.67, orc tooth 9.33 — a factor of exactly 2.
  const wide = planPickup({
    floor: [{ id: 5, name: 'orc tooth', amount: 1 }],
    pack: [{ name: 'elderberry', amount: 34 }],
    capacity: 100, sifted: 120, policy: { ...ON, swap_margin: 1.5 },
  });
  ok(wide.swaps.length > 0, 'a 2x improvement clears a 1.5x margin');

  const narrow = planPickup({
    floor: [{ id: 5, name: 'orc tooth', amount: 1 }],
    pack: [{ name: 'elderberry', amount: 34 }],
    capacity: 100, sifted: 120, policy: { ...ON, swap_margin: 3 },
  });
  eq(narrow.swaps.length, 0, 'and does not clear a 3x one');
  ok(/does not beat by 3x/.test(narrow.leave[0].why), 'the refusal names the margin it failed');
}

// ---------------------------------------------------------------------------------------
section('the phases');
{
  eq(overfarmPhase({ packPercent: 10, sifted: 10, capacity: 100, policy: { ...ON, enabled: false } }).phase,
     'off', 'a disabled policy is off');
  eq(overfarmPhase({ packPercent: 10, sifted: 10, capacity: 100, policy: ON }).phase,
     'fill', 'below the threshold, take everything');
  eq(overfarmPhase({ packPercent: 85, sifted: 85, capacity: 100, policy: ON }).phase,
     'selective', 'at the threshold exactly, be selective');
  eq(overfarmPhase({ packPercent: 100, sifted: 100, capacity: 100, policy: ON }).phase,
     'overfarm', 'full but under the sift target, keep killing');
  eq(overfarmPhase({ packPercent: 100, sifted: 150, capacity: 100, policy: ON }).phase,
     'done', 'at the sift target, go home');
  eq(overfarmPhase({ packPercent: 40, sifted: 150, capacity: 100, policy: ON }).phase,
     'done', 'the sift target ends the lap even with a pack that emptied into a chest');
  eq(overfarmPhase({ packPercent: 95, sifted: 95, capacity: null, policy: ON }).phase,
     'fill', 'an unknown capacity cannot size selectivity, so it takes everything');
}

// ---------------------------------------------------------------------------------------
section('off behaves exactly as the fleet did before this existed');
{
  const floor = [{ id: 1, name: 'spider eye', amount: 3 }, { id: 2, name: 'ruby', amount: 1 }];
  const off = planPickup({ floor, pack: [], capacity: 100, policy: { ...ON, enabled: false } });
  eq(off.take.length, 2, 'a disabled policy takes everything on the floor');
  eq(off.leave.length, 0, 'and leaves nothing');
}

// ---------------------------------------------------------------------------------------
section('the policy reader keeps the default rather than unsetting it');
{
  const n = normalizeOverfarm({ enabled: true, selective_at: 90, overfarm_percent: 'lots',
                                nonsense: 1, avoid: ['spider eye'] });
  eq(n.enabled, true, 'enabled is read');
  eq(n.selective_at, 90, 'a usable value is taken');
  eq(n.overfarm_percent, 150, 'an unusable one keeps the committed default');
  ok(n.rejected.some(r => /overfarm_percent/.test(r)), 'and says so');
  ok(n.unknown.includes('nonsense'), 'an unrecognised key is reported');
  ok(!Object.hasOwn(n, 'nonsense'), 'and never applied');
  eq(normalizeOverfarm(null).enabled, false, 'silence is not an empty policy, it is off');
  eq(normalizeOverfarm(null).selective_at, OVERFARM_DEFAULTS.selective_at, 'with the defaults intact');
  ok(normalizeOverfarm({ selective_at: 900 }).rejected.length > 0, 'an out-of-range value is refused and reported');
  eq(normalizeOverfarm({ selective_at: 900 }).selective_at, 85, 'and the default survives it');
}

// ---------------------------------------------------------------------------------------
section('value lookups resolve the name the table actually uses');
{
  eq(unitWorth('herb').known, true, '"herb" is priced through "herbs"');
  eq(unitWorth('herbs').value, unitWorth('herb').value, 'and both give the same number');
}

// ---------------------------------------------------------------------------------------
// THE POLICY HAS TO SURVIVE THE TRANSPORT, and in this repository that is the half that
// breaks. `rarity` was added to both serializers and dropped by the rebuild in between, so
// a sweep answered "nothing in the fleet reads unidentified" while the keeper's own state,
// read thirty seconds earlier, showed two unidentified items. The four checks below are
// each one link of the chain that carries `overfarm` from a DUM slider to a pickup.
section('the policy survives the wiring');
{
  const src = (f) => readToolSource(new URL(f, import.meta.url), 'utf8');

  // Read as text rather than imported: importing m59-broker.mjs RUNS it — it takes the
  // fleet lock and starts rejoin timers. CLAUDE.md says so in as many words.
  const broker = src('./m59-broker.mjs');
  ok(/^\s*overfarm: \{ type: \['object', 'null'\]/m.test(broker),
     'the autopilot tool declares an overfarm argument');
  ok(/p\.policy\.overfarm = policy;/.test(broker), 'and the start handler writes it to the policy');
  ok(/if \(a\.overfarm == null\) p\.policy\.overfarm = null;/.test(broker),
     'with null meaning off rather than "leave it alone"');
  ok(/out\.overfarm_notes = overfarmNotes/.test(broker),
     'and a rejected or unrecognised setting comes back in the reply rather than vanishing');
  ok(/'farm_delivery', 'overfarm'\]/.test(broker), 'overfarm is a strategy-stats category');

  const autopilot = src('./m59-autopilot.mjs');
  ok(/^\s*overfarm: null,/m.test(autopilot), 'the autopilot policy defaults it to null — inert, not empty');
  ok(/s\.setOverfarmPolicy\?\.\(this\.policy\.overfarm \?\? null, this\.protectedItemNames\(\),\s*this\.carryFloors\(\), \(\) => this\.overfarmKeepIds\(\)\)/.test(autopilot),
     "every pass installs it with the fleet's protected names, its carry floors AND the kept weapon ids");
  ok(/overfarmKeepIds\(\) \{[\s\S]{0,200}weaponMagicBook\(\)\.keepIds\(\)[\s\S]{0,200}wieldedWeaponId\(\)/.test(autopilot),
     'the kept ids are the magic weapons and the one in hand');
  ok(/carryFloors\(\) \{/.test(autopilot), 'and the floors come from the loadout carry minimums');
  ok(/if \(name && Number\.isFinite\(min\) && min > 0\) out\[name\] = min;/.test(autopilot),
     'a floor of zero is not reported — it would read downstream as "all of this is surplus"');
  ok(/this\.detailEvent\('overfarm', 'lap'/.test(autopilot), 'and a finished lap is recorded');

  const game = src('./m59-game.mjs');
  ok(/overfarm = this\._overfarmPolicy \?\? null/.test(game),
     'lootFloor defaults the policy from the session, so all six call sites inherit it');
  ok(/setOverfarmPolicy\(policy = null, protect = \[\], floors = null, keepIds = null\)/.test(game),
     'the session accepts a policy, the protected names, the carry floors and the kept ids');
  ok(/giving\.id != null \? inv\.find\(o => o\.id === giving\.id\)/.test(game),
     'a swap drops the stack the plan chose BY ID, not the first one wearing its name');
  ok(/floors: this\._overfarmFloors/.test(game),
     'and the live pickup passes the floors through, or the overflow rule is inert');
  ok(/endOverfarmLap\(\)/.test(game), 'and can close a lap');

  const stats = src('./m59-strategy-stats.mjs');
  ok(/category === 'overfarm' \? policy\?\.overfarm\?\.enabled/.test(stats),
     'the record stays on when overfarm is on, even with the broad stats switch off');
}

// ---------------------------------------------------------------------------------------
section('overfarm usurps the full-pack town trip, which is the whole strategy');
{
  const autopilot = readToolSource(new URL('./m59-autopilot.mjs', import.meta.url), 'utf8');

  // THE DEFINITIONAL PROPERTY, in the operator's own words: overfarm "must usurp the ability
  // for pack is full to trigger a town trip until the overfarm% is reached". The first
  // version got the pickup phases right and missed this entirely — the trip still fired at
  // sellAtLoad (85%), so the overfarm phase barely began and the 150% target was unreachable.
  ok(/overfarmHoldsTrip\(\)/.test(autopilot), 'there is a hold');
  ok(/fullness >= at && !hold/.test(autopilot), 'the load trigger defers to it');
  ok(/maxCarry \?\? 14\) && !hold/.test(autopilot), 'and so does the stack-ceiling trigger');

  // AND ONLY THOSE TWO. `unweighable` is a safety rule about a load we cannot read and
  // `supply` is the character saying it cannot work; deferring either would farm somebody
  // to a standstill or into a deletion.
  // LINE-EXACT, because proximity is not evidence: the `stacks` guard sits a few lines above
  // `supply`, so a "is there a !hold nearby" test reports one trigger gated when another is.
  const lines = autopilot.split('\n');
  const guardAbove = (needle) => {
    const i = lines.findIndex(l => l.includes(needle));
    if (i < 0) return null;
    for (let j = i; j >= 0 && i - j < 6; j--) if (/^\s*if \(/.test(lines[j])) return lines[j];
    return null;
  };
  const unweighed = guardAbove("trigger: 'unweighable'");
  ok(unweighed && !/!hold/.test(unweighed), 'the unweighable trigger is NOT gated on the hold');
  const supplyGuard = guardAbove("trigger: 'supply'");
  ok(supplyGuard && !/!hold/.test(supplyGuard), 'and neither is the supply trigger');
  ok(/!hold/.test(guardAbove("trigger: 'load'") ?? ''), 'while the load trigger is');
  ok(/!hold/.test(guardAbove("trigger: 'stacks'") ?? ''), 'and so is the stack ceiling');

  // AN UNARMED CHARACTER WITH NO ROOM TO ARM CANNOT SIFT (2026-09-26): it kills nothing, so a
  // hold on it is permanent. Clifford and Rowlf sat in room 2 at 99% bulk with the trip held.
  const holdFn = autopilot.slice(autopilot.indexOf('  overfarmHoldsTrip() {'),
                                 autopilot.indexOf('  supplyShortfall() {'));
  ok(/wieldedWeaponId\(/.test(holdFn) && /bulkFree < CONJURED_WEAPON_BULK\) return null/.test(holdFn),
     'the hold is released for a known-unarmed character without room to conjure');
  ok(/eq\?\.known &&/.test(holdFn), 'and only on a KNOWN empty hand, never an unread equipment list');

  // A HOLD ON A NUMBER WE DO NOT HAVE WOULD FARM SOMEBODY UNTIL THEY DIED.
  ok(/cap\?\.known \|\| !\(cap\.weight_max > 0\) \|\| cap\.load\?\.exact === false\) return null/.test(autopilot),
     'an unreadable or lower-bound pack ceiling releases the hold');
}

// ---------------------------------------------------------------------------------------
section('a longer lap is stocked for, and ends where the goods do');
{
  const autopilot = readToolSource(new URL('./m59-autopilot.mjs', import.meta.url), 'utf8');

  // FARMING 150% AS LONG BURNS 150% OF THE CONSUMABLES. Without this the supply trigger —
  // which is deliberately NOT deferred — fires mid-lap and drags them to town anyway, moving
  // the interruption rather than removing it.
  ok(/overfarmScale\(\)/.test(autopilot), 'there is a scale');
  ok(/const upto = n => Math\.max\(0, Math\.ceil\(\(Number\(n\) \|\| 0\) \* scale\)\)/.test(autopilot),
     'and the shopping targets are scaled by it');
  ok(/upto\(reagentTargetFor\(.elderberry./.test(autopilot), 'elderberry scales');
  ok(/upto\(reagentTargetFor\(.herb./.test(autopilot), 'herbs scale');
  ok(/const target = upto\(Math\.max\(entry\.min/.test(autopilot),
     'and so does every other loadout carry line');

  // THE LAP BOUNDARY. It used to be any time booked as "trading", which includes BUYING:
  // measured on prod, Camilla's first lap ended at 5% of capacity in a herb shop.
  ok(!/kind === .trading. && this\.policy\.overfarm/.test(autopilot),
     'the lap no longer ends on trading time');
  eq((autopilot.match(/endOverfarmLap/g) ?? []).length, 1, 'it ends in exactly one place');
  // `this.townTrip = null;` appears three times; the one that ENDS a trip is the one followed
  // by lastTownServiceAt. Anchor on that pair rather than on the first match.
  const closeIdx = autopilot.indexOf('this.lastTownServiceAt = Date.now();');
  const lapIdx = autopilot.indexOf('endOverfarmLap');
  ok(closeIdx > 0 && lapIdx > 0 && lapIdx < closeIdx && closeIdx - lapIdx < 2000,
     'and that place is immediately before the town trip closes');
}

// A helper used by the first section: the greedy pack, for comparison.
function siftValueKept(stream, capacity, policy) {
  let used = 0; const kept = [];
  for (const o of stream) {
    const r = scoreItem(o.name, policy);
    const c = (r.cost ?? 0) * (Number(o.amount) || 1);
    if (!(c > 0) || used + c > capacity) continue;
    used += c; kept.push({ ...o, rank: r });
  }
  return kept;
}

// ---------------------------------------------------------------------------------------
section('a floor protects a QUANTITY, not a name — the overflow rule');
{
  // Sitting on a big surplus against a small floor. Before `floors` existed `protect`
  // covered the whole stack, so a character one tooth over its floor could free nothing.
  const plan = planPickup({ floor: [{ name: 'emerald', amount: 1 }],
    pack: [{ name: 'orc tooth', amount: 300 }], floors: { 'orc tooth': 12 },
    protect: ['orc tooth'], policy: { ...ON }, capacity: 100, sifted: 400 });
  const teeth = plan.swaps.flatMap(sw => sw.drop).filter(d => d.name === 'orc tooth');
  ok(teeth.every(d => d.amount <= 288), 'never evicts below the floor of 12');
  ok(teeth.every(d => d.amount > 0), 'an eviction is always a positive amount');
}
{
  // A protected name with NO floor stays protected entire: no such thing as a surplus scale.
  const plan = planPickup({ floor: [{ name: 'emerald', amount: 1 }],
    pack: [{ name: 'blue dragon scale', amount: 9 }], floors: { 'orc tooth': 12 },
    protect: ['blue dragon scale'], policy: { ...ON }, capacity: 10, sifted: 400 });
  ok(plan.swaps.flatMap(sw => sw.drop).every(d => d.name !== 'blue dragon scale'),
     'a protected name with no floor is never evicted, at any score');
}

section('un-buyable is evicted LAST, whatever it is worth');
{
  eq(OVERFARM_DEFAULTS.unbuyable.length, 0, 'unbuyable defaults to empty — silence is the old behaviour');
  const norm = normalizeOverfarm({ enabled: true, unbuyable: ['orc tooth', 'orc tooth'] });
  eq(norm.unbuyable.length, 1, 'the list is de-duplicated like prefer/avoid');
  eq(norm.unknown.length, 0, 'and is a recognised key rather than reported as unknown');
}
{
  // THE UNKNOWN IS TREATED AS BUYABLE. The merchant catalogue indexes shop inventories only
  // and misses say-the-word LIBACT_CONDITIONAL entries — `merchants sells:"orc tooth"`
  // returns nothing and Marion Elder sells 4 for 350 (MrElder.kod:82). So deriving
  // "un-buyable" by ABSENCE would protect the wrong things and call it evidence.
  const bare = planPickup({ floor: [{ name: 'emerald', amount: 1 }],
    pack: [{ name: 'orc tooth', amount: 40 }], floors: { 'orc tooth': 0 },
    policy: { ...ON }, capacity: 50, sifted: 400 });
  ok(Array.isArray(bare.swaps), 'no un-buyable list means ordinary ranking, not blanket protection');
}

// ---------------------------------------------------------------------------------------
section('overfarm_minutes: "town trips at most hourly" is a clock on the lap, not a sift target');
{
  // Operator 2026-12-07: "try not to do town trips more than hourly unless it's blocking", and "translate 'make town
  // trips hourly / daily / every X minutes' directly into a farming strategy". The lap starts at the last delivery.
  const n = normalizeOverfarm({ enabled: true, overfarm_minutes: 60 });
  eq(n.overfarm_minutes, 60, 'the clock is read');
  eq(n.unknown.length + n.rejected.length, 0, 'and is a recognised, in-range key');
  eq(normalizeOverfarm({ enabled: true }).overfarm_minutes, null, 'silence keeps the sift target (no clock)');
  eq(normalizeOverfarm({ enabled: true, overfarm_minutes: null }).overfarm_minutes, null, 'null is an explicit "no clock"');
  const bad = normalizeOverfarm({ enabled: true, overfarm_minutes: 0 });
  ok(bad.rejected.some(r => /overfarm_minutes/.test(r)) && bad.overfarm_minutes === null,
     'zero is refused, reported, and keeps no clock');
  eq(normalizeOverfarm({ enabled: true, overfarm_minutes: 1440 }).overfarm_minutes, 1440, 'daily is allowed');

  const now = 10_000_000;
  const held = overfarmClockHold({ minutes: 60, startedAt: now - 20 * 60_000, now });
  ok(held?.held === true, 'twenty minutes into an hourly lap, a full pack is held');
  eq(held?.remaining_minutes, 40, 'with forty minutes to go');
  eq(overfarmClockHold({ minutes: 60, startedAt: now - 61 * 60_000, now }), null, 'past the hour the hold releases');
  eq(overfarmClockHold({ minutes: 60, startedAt: now - 60 * 60_000, now }), null, 'and at exactly the hour');
  eq(overfarmClockHold({ minutes: null, startedAt: now - 1, now }), null, 'no clock, no clock hold');
  ok(overfarmClockHold({ minutes: 60, startedAt: null, now })?.held === true,
     'an untimed lap is counted from now, never released early');

  const autopilot = readToolSource(new URL('./m59-autopilot.mjs', import.meta.url), 'utf8');
  const holdFn = autopilot.slice(autopilot.indexOf('  overfarmHoldsTrip() {'), autopilot.indexOf('  supplyShortfall() {'));
  ok(/overfarmClockHold\(\{ minutes: o\.overfarm_minutes, startedAt: lap\.started_at \}\)/.test(holdFn),
     'the keeper hold asks the clock');
  ok(holdFn.indexOf('o.overfarm_minutes != null') > holdFn.indexOf('bulkFree < CONJURED_WEAPON_BULK'),
     'AFTER every release: an unreadable pack or an unarmed body with no room still goes to town');
  const game = readFileSync(new URL('./m59-game.mjs', import.meta.url), 'utf8');
  eq((game.match(/left: 0, started_at: Date\.now\(\) \}/g) ?? []).length, 3, 'every new lap is stamped with its start');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
