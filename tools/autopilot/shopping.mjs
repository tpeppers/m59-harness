// SHOPPING AND THE BANK RUN.
//
// PART OF THE KEEPER. These are methods of `Autopilot` (tools/m59-autopilot.mjs), moved here
// verbatim so the keeper reads as a set of faculties instead of one 33,000-line class. They are
// installed onto Autopilot.prototype by `installParts` (tools/autopilot/parts.mjs) right after
// the class is defined, so `this` is the keeper exactly as before. Do not import this file
// directly: import tools/m59-autopilot.mjs, which loads it. `autopilotSource()`
// (tools/autopilot/source.mjs) rebuilds the original single-file text for source-shape tests;
// the `@part` markers are what it splices on.
//
// 21 methods: poorVigorFloor, poorFarmingActive, poorShoppingRetryReady, deferUnaffordableShopping,
//   purchaseRequests, purchaseFoodGap, shoppingPlan, saleRelief, townSaleOptions, townHeldBackIds, townReceivedOnTop, ownSalePlan, salePlanView,
//   makeSpaceNow, reserveDropRules, makeRoomBeyondPlan, reserveDroppedStock, postShoppingPlan,
//   ensurePurchaseFunds, bankRun, walkingFloat, bankAboveNow, purseLeaseStatus
import { readBankerLine } from '../m59-bank.mjs';
import { readSession } from '../m59-healing-session.mjs';
import { guildPlan } from '../m59-guildwants.mjs';
import { addStashClaim, dibsFile } from '../m59-dibs.mjs';
import { stashClaim } from '../m59-floor-cache.mjs';
import { intentForSession } from '../m59-inventory-intent.mjs';
import { MARKET_KEEP, isFood, itemNameKey, weighPack } from '../m59-items.mjs';
import { chooseDrops, dropPicks, freeOf, makeSpace, neverDropped, salePlanSummary } from '../m59-make-space.mjs';
import { isQuestItem } from '../m59-quest-items.mjs';
import { WEAPON_SPARES_KEPT, beyondThePlan, isShort, shortOf, unwieldableWhy } from '../m59-weapon-reserve.mjs';
import { spellCost } from '../m59-deskpractice.mjs';
import { bankAboveOf, leaseCarry, walkingFloatOf } from '../m59-purse-lease.mjs';
import { keepTest, norm } from '../m59-loadout.mjs';
import { keeperOrigin } from '../m59-move-origin.mjs';
import { PURCHASE_BANKS, accountBalance, purchaseKey, purchasePlan } from '../m59-purchase-plan.mjs';
import { farmTownKeep, farmTownMenu, farmTownSaleLoadout, usesOceanCourier } from '../m59-farm-town.mjs';
import { floorsFor, keptCastsFor, readReserve, reagentKey, reserveFile, resolveReserve } from '../m59-reagent-reserve.mjs';
import { protectedReceived } from '../m59-received.mjs';
import { runReagentCoop } from '../m59-reagent-coop-runtime.mjs';
import { countsOf, overlayRequests } from '../m59-reagent-autobalance.mjs';
import * as skills from '../m59-skills.mjs';
import { isNeverSold } from '../m59-never-sell.mjs';
import { BANKS, FOOD_SHOP, ITEM_VALUE, MARKET_STOPS, REST_VIGOR_CAP, TITHE_FLEET, VIGOR_CAP, hungerNeedsTown, purchaseEnabled, reagentTargetFor, splitBySourcing, townDestinations , townTable } from '../m59-autopilot.mjs';

// How far around the square it stood on a stack dropped by the unarmed remedy is reserved (dibs `near`). The drop lands
// on the dropper's own square; one square of slack covers a position the client had only predicted.
const RESERVE_DROP_RADIUS = 1;
// The heals a keeper casts on itself and its allies when `heal_spells` names none (null: every heal it knows).
const HEAL_SPELLS = Object.freeze(['minor heal', 'major heal', 'hospice']);

export class ShoppingPart {
  // @part 1

  poorVigorFloor() {
    const value = Number(this.policy.noFoodVigorFloor ?? 70);
    return Number.isFinite(value) ? Math.min(80, Math.max(0, value)) : 70;
  }

  poorFarmingActive() {
    if (!this.poorSupply || this.policy.poorFarming === false) return false;
    // A new purse or bank receipt can reopen shopping without waiting for the retry timer.
    const bank = accountBalance(this.s.bankKnown?.(), this.poorSupply.account);
    const available = this.purseNow() + (bank ?? this.poorSupply.banked ?? 0);
    return available < this.poorSupply.required_purse;
  }

  poorShoppingRetryReady() {
    if (!this.poorFarmingActive()) return true;
    // A timer alone must not recall a penniless farmer halfway home. Recheck an
    // unchanged balance only when a bank is already here; new sufficient funds
    // reopen the saved shopping task from anywhere.
    return Date.now() >= this.poorSupply.retry_at &&
      PURCHASE_BANKS.some(bank => bank.room === this.s.world?.room?.num);
  }

  deferUnaffordableShopping(plan, bank, balance) {
    this.poorSupply = { since: Date.now(), account: bank.account, banked: balance,
      required_purse: plan.required_purse, retry_at: Date.now() + (this.policy.poorSupplyRetryMs ?? 300000) };
    this.purchaseFunding = { ...this.purchaseFunding, pending: false,
      status: 'unaffordable — returning to farming', available_banked: balance };
    if (this.townTrip) {
      this.deferredShoppingTrip = this.townTrip;
      this.townTrip = null;
    }
    this.note('supplies unaffordable — continue farming', {
      required_purse: plan.required_purse, purse: this.purseNow(), banked: balance,
      assigned_room: this.policy.assignedRoom ?? null, vigor_floor: this.poorVigorFloor() });
    return { ready: false, pending: false, unaffordable: true };
  }

  purchaseRequests() {
    // STOCK FOR THE LAP YOU ARE ACTUALLY GOING TO FARM.
    //
    // A loadout is sized for an ordinary lap: fill the pack, go to town. An overfarming
    // character farms overfarm_percent as long before it next sees a merchant, so it burns
    // that much more of everything it consumes. Buying the ordinary amount sends it out
    // under-stocked, the supply trigger fires mid-lap, and it goes to town anyway -- which
    // MOVES the interruption instead of removing it, while fewer trips is the entire point.
    //
    // The shortfall TRIGGER is deliberately not scaled: that one fires at the real floor and
    // means "cannot work", which is true whatever the plan was. This scales what to BUY.
    const scale = this.overfarmScale();
    const upto = n => Math.max(0, Math.ceil((Number(n) || 0) * scale));
    const have = this.reagentCount();
    const requests = new Map([
      ['elderberry', Math.max(0, upto(reagentTargetFor('elderberry', this.policy.reagentTarget)) - have.elderberry)],
      ['herb', Math.max(0, upto(reagentTargetFor('herb', this.policy.reagentTarget)) - have.herbs)],
    ]);
    const pack = this.packAsItems();
    for (const entry of this.loadout()?.carry ?? []) {
      if (!(entry.min > 0)) continue;
      const held = pack.filter(i => purchaseKey(i.name) === purchaseKey(entry.item))
        .reduce((n, i) => n + i.amount, 0);
      // The ceiling scales with the floor, or a max written for an ordinary lap caps the
      // extra straight back off. A loadout that declares no max keeps using its min.
      const target = upto(Math.max(entry.min, Number(entry.max) || 0));
      requests.set(purchaseKey(entry.item), held < upto(entry.min) ? target - held : 0);
    }
    const list = [...requests].filter(([, amount]) => amount > 0).map(([item, amount]) => ({ item, amount }));
    // THE REAGENT AUTOBALANCER, ON A TRIP THAT PLANNED (m59-reagent-autobalance.mjs): each reagent the lap's plan names is
    // asked for up to its total -- planned usable PLUS the PvP floor -- instead of the loadout's fixed number. Only during
    // the trip, so nothing outside town changes; no plan, and this is the list above, untouched.
    const ab = this.townTrip?.autobalance;
    return ab?.ok ? overlayRequests(list, ab, countsOf(pack)) : list;
  }

  purchaseFoodGap() {
    const c = this.s.client, v = c.vitals?.()?.vigor;
    const food = this.larder(c).reduce((n, f) => n + f.food.nutrition * (f.o.amount || 1), 0);
    const max = v?.scale_max ?? 200;
    return Math.max(0, food === 0 ? (this.policy.fightAboveVigor ?? 140) - REST_VIGOR_CAP * max : 0,
      (this.policy.vigorWant ?? 0.9) * max - (v?.value ?? max) - food);
  }

  shoppingPlan({ kind = 'all', items = null, seller = null } = {}) {
    // A FOOD CARRY FLOOR IS A FOOD LINE, NOT A REAGENT ONE. purchaseRequests() lists every loadout
    // floor, and they all used to ride the reagent gate and the guild-plan sourcing below — so a
    // courier with reagent buying off (or bread chest-sourced) walked to a bread shop on its bread
    // floor, dropped the bread line, and bought its own supper instead: cheapest vigor per
    // shilling, apples (2026-09-28: two trips, ~22 apples, 0 bread, against a floor of 30).
    const all = ['all', 'reagents', 'restock', 'food'].includes(kind) ? this.purchaseRequests() : [];
    const foodLines = purchaseEnabled(this.policy, 'food') && ['all', 'food', 'restock'].includes(kind)
      ? all.filter(r => isFood(r.item)) : [];
    let requests = purchaseEnabled(this.policy, 'reagents') && ['all', 'reagents', 'restock'].includes(kind)
      ? all.filter(r => !isFood(r.item)) : [];
    // The stockpile is the only source for these, so they never reach a price. Removed here
    // rather than at the counter: a merchant refusal is a sentence spoken to the room, and an
    // unaffordable TOTAL is what opens the loop this exists to close.
    const split = splitBySourcing(requests, { policy: this.policy, plan: this.guildStores?.().plan ?? guildPlan() });
    requests = [...split.buy, ...foodLines];
    this.chestOnlyWants = split.stockpile;
    this.reagentsOff = split.off;
    if (purchaseEnabled(this.policy, 'reagents') && ['all', 'delivery'].includes(kind)
        && this.policy.farmDelivery?.enabled && this.pendingFarmDelivery) {
      const wanted = this.pendingFarmDelivery.requested;
      const spare = this.deliverableSpare(Object.keys(wanted));
      for (const [item, amount] of Object.entries(wanted))
        if (amount > (spare[item] || 0)) requests.push({ item, amount: amount - (spare[item] || 0) });
    }
    const foodGap = purchaseEnabled(this.policy, 'food') && ['all', 'food', 'restock'].includes(kind)
      ? this.purchaseFoodGap() : 0;
    const defaults = { elderberry: 28, herb: 14, 'loaf of bread': 108 };
    const menu = items ?? [...new Set([...requests.map(r => r.item), 'loaf of bread',
      // A farm town's own food, priced from what we have seen at its counter, so an estimate can fund it.
      ...(this.policy?.farmTown?.buy?.food ?? []).flatMap(c => c.items)])].map(name => {
      const key = purchaseKey(name);
      const value = ITEM_VALUE[norm(name)] ?? ITEM_VALUE[key];
      return { name, cost: this.purchasePrices?.get(key) ?? defaults[key]
        ?? (value > 0 ? Math.ceil(value * 2) : null) };
    });
    // A FARM TOWN (m59-farm-town.mjs) BUYS ONLY ITS LISTED ITEMS: the shelf, or the estimated menu, is cut to them --
    // from the counter we are standing at when it is one of ours (restockReagents passes `seller`), from any listed
    // counter otherwise. With no farm town the menu is untouched.
    const farmTown = this.policy?.farmTown ?? null;
    const shopMenu = farmTown ? farmTownMenu(farmTown, menu, seller) : menu;
    return purchasePlan({ requests, menu: shopMenu, foodGap, estimated: items == null,
      reserve: requests.length || foodGap > 0 ? Math.max(0, this.policy.shopFloor ?? 0,
        ['all', 'delivery'].includes(kind) && this.pendingFarmDelivery ? this.walkingFloat() : 0) : 0 });
  }

  /**
   * What a market visit could take off this pack: the counter's own sale plan, weighed. Null when
   * the plan cannot say (equipment unknown, intent unreadable, no weights) — the caller then goes
   * to town as it always did, because "I cannot tell" is not "there is nothing to sell".
   */
  saleRelief(cap = skills.carryCapacity(this.s.client)) {
    try {
      if (!cap?.known || !cap.load) return null;
      // Unknown equipment blocks every line of the plan, which would read as "nothing to sell".
      if (!skills.equippedNow(this.s.client)) return null;
      // THE SAME TERMS THE COUNTER WILL SELL ON, or the trip judgement and the sale disagree. On Ko'catan that is the island
      // release and reserve (islandSaleRelease, saleLoadout); prod 2026-10-27 dropped every islander's sell trip as "pack
      // full of kept stock" while the stock it was keeping was the island reagents Zala buys. Off the island: unchanged.
      const plan = this.ownSalePlan();
      if (plan?.error) return null;
      const heldBack = this.heldBackIds?.() ?? new Set();
      const sold = (plan?.items ?? []).filter(i => i.state === 'sell' && i.sale_amount > 0 && !heldBack.has(Number(i.id)));
      // A FARM TOWN'S HALL TAKES ITS CARGO ON THE SAME TRIP (town.hall.items, hall weapons). 2026-11-16, the CV skeleton farm:
      // Piggy at 100% bulk, most of it gems bound for the hall, and every trip was held as "full of kept stock" because only
      // the counter's share was counted as relief.
      const c0 = this.s.client;
      const soldIds = new Set(sold.map(i => Number(i.id)));
      const hallIds = new Set([...(this.hallBoundItemIds?.(c0) ?? []), ...(this.hallBoundWeaponIds?.(c0) ?? [])].map(Number));
      const hallRows = (c0?.inventory ?? []).filter(o => hallIds.has(Number(o.id)) && !soldIds.has(Number(o.id)))
        .map(o => ({ name: c0.rsc?.get?.(o.nameRsc) ?? o.name, amount: o.amount || 1 }));
      const w = weighPack([...sold.map(i => ({ name: i.name, amount: i.sale_amount })), ...hallRows]);
      const freedStacks = sold.filter(i => i.sale_amount >= (i.amount || 1)).length + hallRows.length;
      const frac = (v, max) => (max > 0 && Number.isFinite(v) ? v / max : 0);
      const after = Math.max(frac(cap.load.weight - (w?.weight ?? 0), cap.weight_max),
                             frac(cap.load.bulk - (w?.bulk ?? 0), cap.bulk_max));
      const stacksAfter = (this.s.client?.inventory?.length ?? 0) - freedStacks;
      return {
        after, stacksAfter,
        // Under the trigger, or at least a quarter of the pack's capacity freed: a trip that
        // takes a hunter from 97% to 75% is still worth the road.
        fixesLoad: (at, now = 1) => after < at || now - after >= 0.25,
        fixesStacks: (max, now = Infinity) => stacksAfter < max || now - stacksAfter >= 5,
        summary: { fullness: Number(after.toFixed(3)), stacks: stacksAfter, sellable_stacks: sold.length },
      };
    } catch { return null; }
  }

  /**
   * THIS CHARACTER'S OWN SALE PLAN, on the terms the market counter sells on — the same arguments
   * saleRelief passes. `sale_plan` shows it and `make_space` chooses from it, so the two cannot
   * disagree about what is "planned to be sold" (tools/m59-make-space.mjs).
   */
  townSaleOptions(town) {
    const c = this.s?.client;
    const who = this.s?.reserveWho;
    const known = (c?.spells ?? []).map(sp => c.rsc?.get?.(sp.nameRsc) ?? sp.name).filter(Boolean);
    const book = town.sellReserve && who ? readReserve(reserveFile(who.fleet)) : null;
    const reserve = resolveReserve(book, who ?? {});
    const floors = floorsFor(reserve, known);
    const spellFloors = new Map(Object.keys(town.sellReserve ?? {}).map(item => [item, floors.get(reagentKey(item)) ?? 0]));
    if (book && town.sellOverflow?.length) {
      const casts = keptCastsFor(book, who);
      const retained = floorsFor({ spells: casts, items: reserve?.items ?? {} }, known.length ? known : Object.keys(casts));
      for (const item of spellFloors.keys()) {
        const key = reagentKey(item);
        if (town.sellOverflow.some(name => reagentKey(name) === key)) spellFloors.set(item, retained.get(key) ?? 0);
      }
    }
    // ON TOP (town.reserveOnTop, operator 2026-11-11): the sellReserve quantity is usable stock and the PvP spell floor
    // (the reserve book's casts of the spells this character knows, times their reagent cost) is added to it. The book's
    // blanket item reserve (items.sapphire) is the casting guard's rule, not a sale floor, so it is not counted here. An
    // unobserved spell list counts every reserved spell, as the overflow branch above does.
    for (const item of town.reserveOnTop ?? []) {
      const spells = reserve?.spells ?? {};
      const pvp = floorsFor({ spells, items: {} }, known.length ? known : Object.keys(spells)).get(reagentKey(item)) ?? 0;
      spellFloors.set(item, (town.sellReserve?.[item] ?? 0) + pvp);
    }
    // RECEIVED, AS AN AMOUNT (townHeldBackIds): a capped stack released from the stack-wide hold keeps what arrived by
    // trade within the window ON TOP of its cap, so a delivery is still not handed straight back.
    const arrived = this.townReceivedOnTop(town, c);
    for (const item of spellFloors.keys()) {
      const extra = arrived.get(String(item).toLowerCase()) ?? 0;
      if (extra > 0) spellFloors.set(item, Math.max(spellFloors.get(item) ?? 0, town.sellReserve?.[item] ?? 0) + extra);
    }
    // RELEASED (town.release): a roster vault/protect name this town sells, because no hall trip leaves from here.
    const released = new Set((town.release ?? []).map(name => String(name).toLowerCase()));
    return {
      keep: MARKET_KEEP,
      protect: farmTownKeep(town, this.saleProtectedNames()).filter(name => !released.has(String(name).toLowerCase())),
      loadout: farmTownSaleLoadout(town, this.saleLoadout ? this.saleLoadout() : this.loadout(), spellFloors),
      maxWeapons: this.policy.maxWeapons,
      weaponPriority: this.weaponPriorityNow(),
      exclude: new Set([...this.townHeldBackIds(town, c), ...(this.saleExcludeIds?.() ?? [])]),
    };
  }

  // WHAT A FARM TOWN'S SALE HOLDS BACK. heldBackIds protects what just arrived by trade, and it can only name a STACK:
  // 29 elderberries handed to Kermit by two fleet-mates held his whole stack of 167 out of every offer for three hours
  // (prod 2026-11-12, sale_plan "held out of the offer by the caller"), cap or no cap. Under a farm town, a stackable
  // item the town caps (sellReserve) that is held BECAUSE some of it arrived by trade is released from the stack-wide
  // hold, and townSaleOptions keeps the arrived amount on top of the cap instead. Weapons, enchanted items, hall cargo,
  // uncapped stacks and a capped stack held for any other reason stay held exactly as before.
  townHeldBackIds(town, c = this.s?.client) {
    const held = this.heldBackIds?.() ?? new Set();
    const arrived = this.townReceivedOnTop(town, c);
    if (!arrived.size) return held;
    const out = new Set();
    for (const id of held) {
      const o = (c?.inventory ?? []).find(item => Number(item.id) === Number(id));
      const name = String(c?.rsc?.get?.(o?.nameRsc) ?? o?.name ?? '').toLowerCase();
      if (o && Number(o.amount) > 0 && arrived.has(name)) continue;
      out.add(id);
    }
    return out;
  }

  /** name -> units received by trade within the protection window, for the names this farm town caps. */
  townReceivedOnTop(town, c = this.s?.client) {
    const capped = new Set(Object.keys(town?.sellReserve ?? {}).map(name => String(name).toLowerCase()));
    const out = new Map();
    if (!capped.size) return out;
    let received;
    try { received = this.receivedProtection?.() ?? protectedReceived(this.s?.name ?? ''); } catch { return out; }
    for (const [name, amount] of received ?? []) if (capped.has(name) && amount > 0) out.set(name, amount);
    return out;
  }

  ownSalePlan() {
    const town = townTable(this.s?.world?.room?.num, this.policy).farmTown;
    if (town) return skills.inventorySalePlan(this.s, this.townSaleOptions(town));
    return skills.inventorySalePlan(this.s, { keep: MARKET_KEEP,
      protect: this.islandSaleRelease ? this.islandSaleRelease(this.protectedItemNames()) : this.protectedItemNames(),
      loadout: this.saleLoadout ? this.saleLoadout() : this.loadout(),
      maxWeapons: this.policy.maxWeapons, weaponPriority: this.weaponPriorityNow() });
  }

  /** The sale plan, read-only: every row, what make_space could drop, and the sell/keep totals. */
  salePlanView() {
    const c = this.s?.client;
    if (!c) return { ok: false, error: 'no client' };
    const heldBack = this.heldBackIds?.() ?? new Set();
    return { agent: this.s.name ?? null,
             ...salePlanSummary(this.ownSalePlan(), { heldBack, capacity: skills.carryCapacity(c) }) };
  }

  /**
   * DROP SALE-PLAN ITEMS, LEAST VALUABLE FIRST, UNTIL `bulk`/`weight` (each at most 400) IS FREE.
   * Never anything outside ownSalePlan(); see tools/m59-make-space.mjs for the floor under it.
   */
  async makeSpaceNow({ bulk = null, weight = null, why = 'make_space', first = null } = {}) {
    if (!this.s?.client) return { ok: false, refused: 'no client', dropped: [], freed: { bulk: 0, weight: 0 } };
    const r = await makeSpace(this.s, { bulk, weight, why, first,
      planOf: () => this.ownSalePlan(),
      capacityOf: () => skills.carryCapacity(this.s.client),
      heldBack: () => this.heldBackIds?.() ?? new Set() });
    // A drop, or a shortfall the plan could not cover, is worth a row; "already enough room" is not.
    // AND A SHORTFALL SAYS WHAT STAYED (`kept`: the biggest stacks and what protects each). `dropped: []` with nothing
    // beside it was this line's whole answer to four unarmed farmers for hours on 2026-11-18.
    if (r.dropped?.length || (!r.refused && !r.ok)) {
      const kept = (r.kept ?? []).map(k => `${k.amount} ${k.name}: ${k.why}`);
      try { this.ledgerEvent?.('make_space', { needed: r.needed, freed: r.freed, dropped: r.dropped,
        short_by: r.short_by, ok: r.ok, why, room_num: this.s.world?.room?.num ?? null,
        ...(kept.length ? { kept: r.kept } : {}) }); } catch {}
      this.note('made space', { needed: r.needed, freed: r.freed, short_by: r.short_by,
        dropped: (r.dropped ?? []).map(d => `${d.amount} ${d.name}`), ...(kept.length ? { kept } : {}), why });
    }
    return r;
  }

  /**
   * WHAT THE UNARMED REMEDY MAY NEVER DROP, WHAT IS USELESS GEAR, AND HOW MUCH OF A STACK MUST STAY: the rules
   * beyondThePlan (tools/m59-weapon-reserve.mjs) sorts the pack by, read from this keeper at the moment of asking.
   *   hard      worn or wielded; money, a bow, arrows, the chalice (m59-make-space neverDropped); a quest item; an id
   *             this keeper holds back (enchanted or dedicated, just delivered, hall-bound magic weapons); an item
   *             bound to a duty (dutyBoundNames: the chalice, a holder's cargo, a curse-cycle keep, the roulette's
   *             weapon); a cursed item; an operator's keep veto or a loot policy that says keep.
   *   unusable  junk; a broken weapon or broken armour; a weapon on the ban list or outside the "only" weapon. Never a
   *             magic-graded or unread weapon: that is loot whose worth nobody has read, not dead weight.
   *   named     for gear: a name the protect / vault / guild lists or the loadout keep.
   *   floors    the working stock of a stack BY QUANTITY: { use: the loadout's carry minimum or its create-food
   *             target, training: the reserve book's training casts, pvp: its PvP casts }, for the spells it knows.
   *   reagentOf the working stock of a stack BY NAME: a reagent of a spell it practises (`training`), or buffs
   *             allies or heals with (`use`). Operator's standing rule: PvP > training > use > vault > sell, so
   *             all of it is dropped only after every unit of product and food, and says so when it is.
   */
  reserveDropRules(c = this.s?.client, { worn = skills.equippedNow(c) ?? new Set(), heldBack = this.heldBackIds?.() ?? new Set() } = {}) {
    const s = this.s;
    const live = id => (c?.inventory ?? []).find(o => Number(o.id) === Number(id)) ?? null;
    const key = n => itemNameKey(n);
    let duty = [], protectedNames = [], floors = {}, pvp = new Map(), kept = new Map(), known = [], banned = null, only = null, keepLoadout = null;
    try { duty = this.dutyBoundNames?.() ?? []; } catch { duty = []; }
    try { protectedNames = this.protectedItemNames?.() ?? []; } catch { protectedNames = []; }
    try { floors = this.carryFloors?.() ?? {}; } catch { floors = {}; }
    try { banned = this.bannedWeaponsNow?.() ?? null; only = this.trainingWeaponOnlyNow?.() ?? null; } catch { /* no ban known */ }
    try { keepLoadout = keepTest(this.loadout?.() ?? null); } catch { keepLoadout = null; }
    try { known = (c?.spells ?? []).map(sp => c.rsc?.get?.(sp.nameRsc) ?? sp.name).filter(Boolean); } catch { known = []; }
    try {
      // THE RESERVE BOOK, IN ITS TWO TIERS (m59-reagent-reserve.mjs): the PvP casts, and the PvP casts plus the training
      // stock. An unread spell list counts every reserved spell, as the sale's floors do.
      const who = s?.reserveWho ?? null;
      const book = who ? readReserve(reserveFile(who.fleet)) : null;
      if (book) {
        const reserve = resolveReserve(book, who), casts = keptCastsFor(book, who);
        const knows = list => (known.length ? known : Object.keys(list));
        pvp = floorsFor({ spells: reserve?.spells ?? {}, items: reserve?.items ?? {} }, knows(reserve?.spells ?? {}));
        kept = floorsFor({ spells: casts, items: reserve?.items ?? {} }, knows(casts));
      }
    } catch { pvp = new Map(); kept = new Map(); }
    const broken = skills.brokenSet(c);
    const hard = row => {
      const o = live(row.id), name = row.name;
      if (!o) return 'no longer in the pack';
      if (row.equipped || worn.has(o.id)) return 'worn or wielded';
      if (neverDropped(name)) return 'never dropped: money, a bow, arrows or the chalice';
      if (isQuestItem(name)) return 'a quest item';
      if (heldBack.has(Number(o.id))) return 'held back: enchanted or dedicated, just delivered, or bound for the hall';
      if (this.wontDrop?.has?.(o.id)) return 'the server will not let it be put down';
      if (skills.itemIsProtected(name, duty)) return "bound to a duty: the chalice, a holder's cargo, a curse-cycle keep or the training weapon";
      if (isNeverSold(name)) return 'never sold or dropped: a depot reagent (substrate/never-sell.json)';
      if (skills.isCursedItem(c, o, name)) return 'cursed: a drop does not put it down';
      if (intentForSession(s, { id: o.id, name })?.state === 'keep') return 'an operator keep veto';
      if (s?.lootDisposition?.(o)?.action === 'keep') return 'a loot policy keeps it';
      return null;
    };
    let surplusIds = new Set();
    try { surplusIds = this.weaponReserveNow?.(c)?.surplusIds ?? new Set(); } catch { surplusIds = new Set(); }
    const unusable = row => {
      const o = live(row.id), name = row.name;
      if (!o) return null;
      if (skills.isJunk(name)) return 'junk';
      if (skills.weaponScore(name) > 0) {
        if (skills.isMagicGrade(o) || (skills.isUnrevealed(o) && !skills.isOwnSummon(c, o))) return null;
        if (broken.has(o.id)) return 'a broken weapon';
        const why = unwieldableWhy(name, { banned, only });
        if (why) return `a weapon it may not wield: ${why}`;
        return surplusIds.has(Number(o.id)) ? `a surplus spare weapon: ${WEAPON_SPARES_KEPT} better ones are kept` : null;
      }
      return skills.armourKind(name) && broken.has(o.id) ? 'broken armour' : null;
    };
    const named = row => {
      if (skills.itemIsProtected(row.name, protectedNames)) return 'a protected name (its protect, vault or guild lists)';
      const kept = keepLoadout?.(row.name);
      return kept ? `its loadout: ${kept}` : null;
    };
    // A reagent's name as the spell catalogue and the pack both spell it: "orctooth" and "orc tooth" are one thing.
    const rkey = n => reagentKey(n).replace(/\s+/g, '');
    const folded = map => new Map([...map].map(([item, n]) => [rkey(item), n]));
    const keptFloors = folded(kept), pvpFloors = folded(pvp);
    const floorsOf = row => {
      let use = 0;
      for (const [name, min] of Object.entries(floors)) if (key(name) === key(row.name)) use = Math.max(use, Number(min) || 0);
      const kind = skills.shareKind(row.name);
      if (kind) use = Math.max(use, Number(reagentTargetFor(kind, this.policy?.reagentTarget)) || 0);
      const pvpN = pvpFloors.get(rkey(row.name)) ?? 0;
      return { use, pvp: pvpN, training: Math.max(0, (keptFloors.get(rkey(row.name)) ?? 0) - pvpN) };
    };
    // BY NAME: what the spells this character practises, buffs with or heals with consume (m59-deskpractice spellCost,
    // the same catalogue the practice drill and the reserve book cost a cast from). Practice outranks use.
    const spellNames = list => [].concat(list ?? []).map(x => String(typeof x === 'string' ? x : x?.name ?? '').trim().toLowerCase()).filter(Boolean);
    const on = cfg => cfg && typeof cfg === 'object' && cfg.enabled !== false;
    const byName = new Map();
    const claim = (spells, cls, what) => {
      for (const spell of spells) {
        let cost = null;
        try { cost = spellCost(spell); } catch { cost = null; }
        for (const [item] of cost?.reagents ?? []) {
          const k = rkey(item), had = byName.get(k);
          if (!had || (had.cls === 'use' && cls === 'training')) byName.set(k, { cls, what, spells: [spell] });
          else if (had.cls === cls && !had.spells.includes(spell)) had.spells.push(spell);
        }
      }
    };
    try {
      const p = this.policy ?? {};
      const heals = Array.isArray(p.healSpells) ? spellNames(p.healSpells) : known.map(n => String(n).toLowerCase()).filter(n => HEAL_SPELLS.includes(n));
      claim(heals, 'use', 'a reagent of the heals it casts');
      if (on(p.buffAllies)) claim(spellNames(p.buffAllies.spells), 'use', 'a reagent of the buffs it casts on allies');
      if (on(p.practiceSpells)) claim(spellNames(p.practiceSpells.spells), 'training', 'a reagent of its practice spells');
    } catch { /* no spell orders readable: quantity floors still stand */ }
    const reagentOf = row => {
      const hit = byName.get(rkey(row.name));
      return hit ? { cls: hit.cls, why: `${hit.what}: ${hit.spells.join(', ')}` } : null;
    };
    return { hard, unusable, named, floors: floorsOf, reagentOf, isFood: row => isFood(row.name), stack: row => (Number(live(row.id)?.amount) || 0) >= 1 };
  }

  /**
   * THE UNARMED REMEDY, BEYOND THE SALE PLAN (steps 3 and 4 of Autopilot.unarmedMakeSpace; tools/m59-weapon-reserve.mjs).
   * Until `need` ({ bulk, weight }: the weapon reserve) is free, and not a unit past it:
   *   gear   weapons and armour this body may not use and nothing protects, then
   *   stock  the minimum number of units of the least valuable protected stack (value per unit of the dimension that
   *          is short, m59-make-space chooseDrops), then
   *   food   the same from the larder, never the last of a food.
   * Every drop is by exact id and amount and verified by a re-read (dropPicks). Dropped stock is reserved on the floor
   * for this character in the dibs book, so no other farmer's sweep takes it: this character picks it back up once it
   * has the room, and a fleet-mate or courier takes it by id. One `make_space` ledger row says what, how many and why;
   * `kept` says what stayed and what protects it.
   */
  async makeRoomBeyondPlan({ need, why = 'unarmed: room for a weapon' } = {}) {
    const s = this.s, c = s?.client;
    const none = (refused, whyNot) => ({ ok: false, refused, why: whyNot, needed: need, dropped: [], freed: { bulk: 0, weight: 0 }, kept: [] });
    if (!c) return none('no client', 'no client');
    if (c.trade) return none('trading', 'a trade is open; nothing is dropped mid-offer');
    const worn = skills.equippedNow(c);
    if (!worn) return none('equipment unknown', 'the use list has not been read, so what is worn cannot be told from what is carried');
    const since = c.evSeq;
    await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
    await c.waitFor({ since, kinds: ['inventory'], timeoutMs: 3000 }).catch(() => null);
    const free0 = freeOf(skills.carryCapacity(c));
    if (!free0) return none('capacity unknown', 'might has not been read');
    if (!isShort(shortOf(free0, need)))
      return { ok: true, needed: need, dropped: [], freed: { bulk: 0, weight: 0 }, kept: [], short_by: { bulk: 0, weight: 0 }, why };
    const plan = this.ownSalePlan();
    if (plan?.error) return none('sale plan unavailable', plan.error);
    const heldBack = this.heldBackIds?.() ?? new Set();
    const tiers = beyondThePlan(salePlanSummary(plan, { heldBack }).rows, this.reserveDropRules(c, { worn, heldBack }));
    const dropped = [], refused = [], freed = { bulk: 0, weight: 0 };
    let free = free0;
    // Product before food before working stock; within working stock, use before training before the PvP reserve.
    for (const tier of [tiers.gear, tiers.stock, tiers.food, tiers.working.use, tiers.working.training, tiers.working.pvp]) {
      if (!tier.length || !isShort(shortOf(free, need))) continue;
      const { picks } = chooseDrops(tier.map(r => ({ ...r, droppable: true, sale_amount: r.give })), { free, need });
      const at = c.self ? { row: c.self.row, col: c.self.col } : null;
      const r = await dropPicks(s, picks, { whyOf: p => p.row.drop_why });
      dropped.push(...r.dropped); refused.push(...r.refused);
      freed.bulk += r.freed.bulk; freed.weight += r.freed.weight;
      free = freeOf(skills.carryCapacity(c)) ?? { bulk: free.bulk + r.freed.bulk, weight: free.weight + r.freed.weight };
      for (const d of r.dropped) {
        // Useless gear is not picked straight back up (the looter's shed list); stock is reserved where it lies.
        if (d.tier === 'gear') (s._shedIds ??= new Map()).set(d.id, Date.now());
        else this.reserveDroppedStock(d, at);
      }
    }
    const short_by = shortOf(free, need) ?? need;
    const ok = !isShort(short_by);
    // What stayed, biggest first: the rules' own verdicts, then whatever a tier still holds back at its floor.
    const kept = [...tiers.kept].sort((a, b) => (b.bulk ?? -1) - (a.bulk ?? -1)).slice(0, 8)
      .map(({ name, amount, bulk, weight, why: w }) => ({ name, amount, bulk, weight, why: w }));
    const result = { ok, needed: need, before: { free: free0 }, after: { free }, freed, dropped, short_by, kept,
      ...(dropped.some(d => d.tier === 'working') ? { took_working_stock: dropped.filter(d => d.tier === 'working').map(d => `${d.amount} ${d.name} (${d.stock_class})`) } : {}),
      ...(refused.length ? { refused_items: refused } : {}), why };
    // WORKING STOCK WAS SPENT ON THIS, AND THE RECORD SAYS SO: practice, PvP or loadout stock, by class.
    const tookWorking = dropped.filter(d => d.tier === 'working').map(d => `${d.amount} ${d.name} (${d.stock_class})`);
    if (dropped.length || !ok) {
      try { this.ledgerEvent?.('make_space', { needed: need, freed, dropped, short_by, ok, why, beyond_plan: true,
        ...(tookWorking.length ? { took_working_stock: tookWorking } : {}),
        ...(ok ? {} : { kept }), room_num: s.world?.room?.num ?? null }); } catch { /* bookkeeping only */ }
      this.note(tookWorking.length ? 'made space beyond the sale plan: TOOK WORKING STOCK' : 'made space beyond the sale plan', {
        needed: need, freed, short_by,
        ...(tookWorking.length ? { took_working_stock: tookWorking,
          working_stock_why: 'practice, PvP or loadout stock is dropped last, and only when nothing else is left: re-arming beats practising' } : {}),
        dropped: dropped.map(d => `${d.amount} ${d.name} (${d.why})`),
        ...(ok ? {} : { kept: kept.map(k => `${k.amount} ${k.name}: ${k.why}`) }), why,
        because: 'unarmed with no room for a weapon, and the sale plan had nothing more to give: gear it may not use ' +
                 'first, then the fewest units of the cheapest protected stack that reach the weapon reserve' });
    }
    return result;
  }

  /** Reserve a stack this character just dropped, where it lies, for itself (the dibs book; a stash claim). Never throws. */
  reserveDroppedStock(d, at = null) {
    try {
      const c = this.s?.client, room = this.s?.world?.room?.num ?? null;
      const who = c?.me?.name ?? this.s?.name ?? null;
      if (!who || room == null) return null;
      return addStashClaim(dibsFile(), stashClaim({ room, item: d.name, holder: who, near: at, radius: RESERVE_DROP_RADIUS,
        by: 'weapon-reserve',
        why: `${who} dropped ${d.amount} to make room for a weapon (it was unarmed with a full pack): reserved for ${who}; ` +
             'a pickup that wants it takes it by id' }));
    } catch (e) {
      this.note?.('could not reserve the dropped stock', { item: d?.name, why: e?.message });
      return null;
    }
  }

  postShoppingPlan(plan) {
    const purse = this.purseNow();
    const signature = JSON.stringify([plan.lines, plan.reserve, plan.unpriced, plan.estimated]);
    this.purchaseFunding = { ...plan, purse, shortfall: Math.max(0, plan.required_purse - purse),
      pending: plan.lines.length > 0 || plan.unpriced.length > 0,
      status: purse >= plan.required_purse ? 'funded' : 'bank required',
      // A LINE THAT VANISHES SILENTLY IS INDISTINGUISHABLE FROM ONE NOBODY WANTED. If the plan
      // is smaller because the guild chest owns these, the reader has to be able to see that.
      ...(this.chestOnlyWants?.length
        ? { from_stockpile: this.chestOnlyWants,
            from_stockpile_why: 'not bought by policy — these come from the guild chest, a vault, ' +
                                'or a kill: the guild plan reagents block, or policy.reagentSource' }
        : {}) };
    if (this.townTrip) this.townTrip.purchasePlan = plan;
    if (signature !== this.lastPurchasePlanSignature) {
      this.lastPurchasePlanSignature = signature;
      this.note('shopping cost posted', this.purchaseFunding);
    }
    return this.purchaseFunding;
  }

  async ensurePurchaseFunds(plan = this.shoppingPlan()) {
    const s = this.s, c = s.need();
    const pending = reason => {
      this.purchaseFunding = { ...this.purchaseFunding, status: reason, pending: true };
      if (this.townTrip) this.townTrip.nextTryAt = Date.now() + 5000;
      return { ready: false, pending: true, reason };
    };
    this.postShoppingPlan(plan);
    if (this.policy.reagentCoop?.enabled) {
      const supplied = await runReagentCoop(this, 'supply', { plan }, TITHE_FLEET);
      if (supplied.pending) return pending(supplied.reason);
      plan = supplied.plan ?? plan;
      this.postShoppingPlan(plan);
      // The inventory and merchant IDs may have changed during the visit.
      // Let the caller rebuild its quote before spending private/shared money.
      if (supplied.moved) return { ready: false, pending: true, moved: true };
    }
    if (this.poorFarmingActive() && !this.poorShoppingRetryReady()) {
      if (this.townTrip) { this.deferredShoppingTrip = this.townTrip; this.townTrip = null; }
      this.purchaseFunding.pending = false;
      this.purchaseFunding.status = 'unaffordable — returning to farming';
      return { ready: false, pending: false, unaffordable: true };
    }
    if (this.travelInterrupted() || this.suspendedJourney) return pending('paused for survival');
    const inventoryBefore = c.evSeq;
    await s.pacer.submit('read', () => c.requestInventory());
    await c.waitFor({ since: inventoryBefore, kinds: ['inventory'], timeoutMs: 3000 });
    const funding = this.postShoppingPlan(plan);
    if (this.travelInterrupted() || this.suspendedJourney) return pending('paused for survival');
    if (!funding.shortfall) {
      if (!this.poorFarmingActive()) this.poorSupply = null;
      return { ready: true, moved: false };
    }
    const known = s.bankKnown?.() ?? null;
    // A FARM TOWN BANKS ONLY WHERE IT SAYS (its `bank`, or nowhere). With none, a purchase the purse cannot cover is
    // deferred the way poor farming defers one -- never a walk to Tos for the price of a loaf.
    const farmTown = this.policy?.farmTown ?? null;
    const banks = farmTown ? PURCHASE_BANKS.filter(b => farmTown.bank && Number(b.room) === Number(farmTown.bank.room)) : PURCHASE_BANKS;
    if (farmTown && !banks.length) {
      this.note('farm town has no bank: shopping waits for the purse', {
        town: farmTown.name ?? null, shortfall: funding.shortfall, purse: funding.purse, required_purse: plan.required_purse });
      return this.deferUnaffordableShopping(plan, { room: null, account: null }, 0);
    }
    const options = banks.filter(b => !this.bansDestination(b.room)).map(b => {
      const here = Number(s.world?.room?.num) === b.room;
      const route = here ? { found: true, hops: [] } : s.world?.route?.(b.room);
      return { ...b, hops: route?.found ? route.hops.length : Infinity,
        balance: accountBalance(known, b.account) };
    }).filter(b => Number.isFinite(b.hops) && b.hops <= 30)
      // A known funded account is useful. An unknown account is not evidence of
      // funds and must not pull a mainland shopper all the way to Ko'catan.
      .sort((a, b) => Number(b.balance >= funding.shortfall)
        - Number(a.balance >= funding.shortfall) || a.hops - b.hops);
    const bank = options[0];
    if (!bank) return pending('no reachable bank for purchase funding');
    this.purchaseFunding.bank = { room: bank.room, account: bank.account };
    const moved = Number(s.world?.room?.num) !== bank.room;
    if (moved) {
      this.note('bank withdrawal is required before shopping', {
        expected_cost: plan.expected_cost, reserve: plan.reserve, purse: funding.purse,
        shortfall: funding.shortfall, bank: bank.room, account: bank.account });
      const r = await this.travel(bank.room, { origin: keeperOrigin('purchase_funds'), maxHops: 30 });
      if (!r?.arrived || Number(s.world?.room?.num) !== bank.room)
        return pending(r?.reason ?? 'bank journey still pending');
    }
    if (this.travelInterrupted() || this.suspendedJourney) return pending('paused for survival');
    // Ask THIS account now; a cached balance from another island cannot fund this purchase.
    const before = c.evSeq;
    await s.pacer.submit('bank', () => c.balance());
    const reply = await c.waitFor({ since: before, kinds: ['message'], timeoutMs: 3000 });
    const balance = (reply.events ?? []).map(e => readBankerLine(e.text))
      .find(r => r?.observed && r.balance != null)?.balance;
    if (balance == null) return pending('waiting for a confirmed bank balance');
    if (Number(s.world?.room?.num) !== bank.room) return pending('left the bank before withdrawal');
    const gap = Math.max(0, plan.required_purse - this.purseNow());
    if (!gap) return { ready: true, moved };
    if (balance < gap) {
      this.purchaseFunding.available_banked = balance;
      if (this.policy.poorFarming !== false)
        return this.deferUnaffordableShopping(plan, bank, balance);
      return pending('insufficient bank funds for the posted purchase');
    }
    if (this.travelInterrupted() || this.suspendedJourney) return pending('paused for survival');
    const withdrawBefore = c.evSeq;
    const purseBeforeWithdraw = this.purseNow();
    await s.pacer.submit('bank', () => c.withdraw(gap));
    await c.waitFor({ since: withdrawBefore, kinds: ['message'], timeoutMs: 3000 });
    const refreshBefore = c.evSeq;
    await s.pacer.submit('read', () => c.requestInventory());
    await c.waitFor({ since: refreshBefore, kinds: ['inventory'], timeoutMs: 3000 });
    // WHAT CAME OUT OF THE BANK, read off the purse rather than the amount asked for.
    const drewFromBank = this.purseNow() - purseBeforeWithdraw;
    if (drewFromBank > 0) this.tradeFact({ bank_withdrawn: drewFromBank });
    const now = this.postShoppingPlan(plan);
    this.note('purchase funding checked after withdrawal', {
      asked_for: gap, purse: now.purse, required_purse: plan.required_purse,
      funded: now.shortfall === 0, account: bank.account });
    if (now.shortfall) return pending('withdrawal did not fund the purchase');
    this.poorSupply = null;
    return { ready: true, moved };
  }

  async bankRun() {
    if (this.townTrip) return this.continueTownTrip();
    // DROPPED MEANS DROPPED (m59-town-favors.mjs): no resumed trip and no new one while the hold lasts.
    if (this.townTripHeld()) return false;
    // NOT WHILE HEALING. 2026-10-27 09:03Z: Beaker logged off once to avoid dying (08:58), came back at 68/80 -- above
    // his rest line -- and a bank trip took the body across 2115 at its cap of twelve avars, unarmed; the session had
    // spent its one logoff, so nothing was left to save him. Operator, 2026-10-27: the play-dead logoff happens "once
    // per healing session on a single safe spot until healed full". A trip of any kind, asked-for ones included, waits
    // for the session to close at full health (m59-healing-session.mjs).
    if (readSession(String(this.s?.name ?? ''))) return false;
    // ASKED FOR, by the operator or a `townTrip` strategy: open it now, past the thresholds below.
    if (!usesOceanCourier(this.policy)) await this.askTownStrategy().catch(() => null);
    else if (String(this.operatorTripRequest?.by).startsWith('strategy:')) this.operatorTripRequest = null;
    if (this.operatorTripRequest) return this.openRequestedTownTrip();
    // NO TOWN TRIPS OF ITS OWN (policy.townTrips === false). Operator, 2026-10-06: "Set Raphael to not
    // do any town trips, selling, etc., we want him to be locked in room 2 if I'm not logged in on him
    // for now." The thresholds below each have their own number and none of them means "never"; the
    // town-trip hold (m59-town-favors.mjs) does, but it lives in this process and is gone at the next
    // keeper restart. This is the roster's answer. An operator's or a strategy's request, above, still opens.
    if (this.policy.townTrips === false) { this.deferredShoppingTrip = null; return false; }
    // A hunger trip parked as unaffordable is dropped, not resumed, once food is no reason to go.
    if (this.deferredShoppingTrip?.purpose === 'food' && !hungerNeedsTown(this.wantedFightFloor(),
          this.s.client?.vitals?.()?.vigor?.scale_max ?? VIGOR_CAP))
      this.deferredShoppingTrip = null;
    if (this.deferredShoppingTrip && this.poorShoppingRetryReady()) {
      this.townTrip = this.deferredShoppingTrip;
      this.deferredShoppingTrip = null;
      this.townTrip.nextTryAt = 0;
      this.townTrip.purchasePlan = this.shoppingPlan();
      return this.continueTownTrip();
    }
    const s = this.s, room = s.world?.room;
    if (!room) return false;
    const table = townTable(room.num, this.policy);
    const bankingThreshold = this.bankAboveNow();
    const marketOnly = !bankingThreshold && !!table.farmTown?.sellReserve && table.MARKET_STOPS.length > 0;
    if ((!bankingThreshold && !marketOnly) || table.BANKS.some(b => b.room === room.num)) return false;
    const above = bankingThreshold || Infinity;
    const c = s.need();
    // Wait for the reply, not just the request. Reading c.inventory straight after
    // submitting reads the PREVIOUS snapshot, which is the whole family of bugs this
    // file keeps re-learning.
    await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
    await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
    const carried = (c.inventory || [])
      .filter(o => /shilling/i.test(c.rsc.get(o.nameRsc) || ''))
      .reduce((t, o) => t + (o.amount || 1), 0);
    // A FULL PACK IS ALSO A REASON TO GO TO TOWN, AND WITHOUT IT THE LOOP CANNOT START.
    //
    // The trip fired on money alone: carry more than bankAbove and go and deposit it.
    // But the money comes from SELLING, selling happens in town, and the fleet had no
    // way to get there — twenty-one characters sat between 0 and 491 shillings against
    // a threshold of 500, hauling 1,864 units of mushroom, gem and tooth they could not
    // convert. Rich enough to bank was the only door, and it was the door on the far
    // side of the thing they needed to do.
    //
    // So a pack at or over its cap opens the same trip. The walk pays for itself the
    // moment the goods are sold, which is the whole point of going.
    // FULL IS A WEIGHT, NOT A COUNT OF STACKS, AND THE TWO DISAGREE COMPLETELY.
    //
    // Measured across the fleet in one pass: Kermit held ELEVEN stacks at 99 of 2400 —
    // four per cent loaded — while Statler held SIX at 2084 of 2400, nearly full. Counting
    // stacks sent the empty character to market and left the loaded one in the field, which
    // is exactly backwards, and it is why the fleet was seen queueing at Roq with almost
    // nothing to sell.
    //
    // The server gives the real numbers: `weight_max = 1700 + might * 20` (player.kod:10456)
    // and an exact `load`, both weight and bulk. Either can bind, so the fuller of the two
    // decides. The stack cap is kept as a ceiling — the pack does hold about fourteen — but
    // it is now the second test rather than the only one.
    const stacks = (c.inventory || []).length;
    const cap = this.policy.maxCarry ?? 14;
    // `carryCapacity` is the one place that knows the formula, and it REFUSES to guess:
    // when an item is not in the weight table the load it returns is a lower bound and
    // `room_for` comes back null. Reading it as "there is room" is the failure direction,
    // so an inexact load is treated as a reason to go and sell rather than a reason to
    // carry on — the same rule that file states for making room.
    // ONE DEFINITION, ASKED HERE. `checkIfShouldSell` above owns both the thresholds and
    // the override seam; duplicating the arithmetic at the call site is how a quantity in
    // this repository ends up with two answers.
    const sellCall = this.checkIfShouldSell();
    // A SUPPLY SHORTFALL IS NOT A FULL PACK, AND SENDING IT TO A MARKET IS THE SAME
    // MISTAKE AS SENDING A FULL PACK TO A BANKER — THE ONE THIS FUNCTION ALREADY RECORDS.
    //
    // `supply` was added to checkIfShouldSell long after bankRun learned to read that
    // function's answer as "the pack is full", and the two triggers have OPPOSITE
    // remedies. A full pack becomes money the moment it reaches Roq, which is why the
    // cooldown note below says this trip "cannot spin, because it always achieves
    // something". A reagent shortfall becomes nothing at all there: it is fixed by BUYING,
    // and the money for that is usually in a bank.
    //
    // Measured on the live fleet, 2026-08-16: Fozzie held 2 shillings against a bank
    // balance of 27,282 and made the 110 -> 104 round trip every thirty-five seconds for
    // more than five hours — 155 `buy_declined` in one day, every one of them reading
    // `spendable: 2` — with 0 kills in the last half hour and its purse never once above
    // 13. Twelve of twenty-one characters were in the same loop, while the fleet sat on
    // 666,540 banked shillings. Nothing errored, nothing stalled, and the board said
    // "travelling", which is what it always says.
    //
    // So the trigger is separated here and routed like hunger already is: the character is
    // not poor, it is ILLIQUID, and `needsCashFirst` is the door that was built for
    // exactly that and never wired to this trigger.
    const poor = this.poorFarmingActive();
    const supplyShort = !marketOnly && !poor && sellCall.sell && sellCall.trigger === 'supply';
    const packFull = sellCall.sell && sellCall.trigger !== 'supply';
    const marketLoad = packFull && ['load', 'stacks', 'unweighable'].includes(sellCall.trigger);
    // A FARM TOWN'S OWN ERRANDS (m59-farm-town.mjs): a cursed weapon to lift, or money over bank_above / loot magic weapons
    // for the guild hall. Each opens a trip to the town's counters -- sell first, as the operator ordered -- and the trip's
    // own steps do the rest ('lift the curse', 'hall deposit'). Silence (no farm town, or neither key) is null.
    const farmErrand = this.farmTownErrand?.(carried, above, Date.now(),
      { allowHall: !marketOnly || marketLoad }) ?? null;
    if (marketOnly && !marketLoad && farmErrand?.trigger !== 'curse') return false;

    // AND AN EMPTY LARDER IS THE THIRD REASON, FOR EXACTLY THE REASON THE PACK WAS THE
    // SECOND: the food is in town and the only doors to town were money and a full pack.
    //
    // Everything needed to buy food already worked. restockReagents ranks a shop's menu by
    // vigor per shilling and buys until the gap closes; buyFoodInTown walks the last hop to
    // 103. Neither ever ran, because both hang off the end of a bank trip and the trip
    // needs 500 shillings or fourteen stacks to start. The fleet settles at a 400-shilling
    // walking float and six to twelve stacks, so neither door opens: measured this pass,
    // THREE of twenty-one keepers had any spending recorded at all, while thirteen of
    // twenty-one carried no food. The buying was never the problem; the arriving was.
    //
    // Casting is the cheaper route and stays the first one — but it needs 2 elderberry and
    // 2 herbs in the same pack, and this fleet's reagents segregate by which room each
    // character farms. Five passes running, the almoner has redistributed them and they
    // have re-separated by the next. So the test is "no food AND no way to make any",
    // which is precisely the state a shop fixes and nothing else in the field does.
    //
    // A hunger trip aims at the BREAD SHOP, not a bank. Sending it to a counter that sells
    // no food is the same mistake as aiming a full pack at a banker — the one this file
    // already records as leaving Camilla and Floyd standing at Jasper with sixteen stacks
    // and nobody who would pay for any of it.
    const reag = this.reagentCount();
    const canCook = this.foodCookingAllowed?.() !== false && reag.elderberry >= 2 && reag.herbs >= 2;
    // ENOUGH TO BUY SOMETHING AFTER THE FLOAT IS TAKEN OUT, AND NOT MORE OFTEN THAN THE
    // SHELF CAN CHANGE.
    //
    // The first version of this asked only for 60 shillings, reasoning that the cheapest
    // thing on that shelf is an apple at 45. That ignored the float: restockReagents keeps
    // `hungryFloor` (100) back for the walk home and spends only what is above it, so a
    // character holding 108 arrives with a budget of 8, buys nothing, walks back still
    // starving, and sets off again on the very next pass. It is a closed loop with a walk
    // across the world in it, and it ran: FIVE characters logged one town trip per keeper
    // pass — t13 made 386 trips in 386 passes — until this was capped. The whole fleet's
    // time went into it and the board still said "travelling", which is what it always
    // says.
    //
    // So the test is what will be SPENDABLE on arrival, not what is in the purse, plus a
    // cooldown so a shelf that had nothing affordable is not re-checked every eight
    // seconds. Selling is what fixes a poor character, and the pack-full door already
    // takes it to a market to do that.
    const spendable = carried - (this.policy.hungryFloor ?? 100);
    const FOOD_TRIP_COOLDOWN_MS = 300_000;
    const triedRecently = Date.now() - (this.foodTripAt ?? 0) < FOOD_TRIP_COOLDOWN_MS;
    // A BALANCE IS ALSO MONEY, PROVIDED SOMETHING GOES AND FETCHES IT.
    //
    // Requiring 60 spendable in HAND made the door useless to exactly the characters that
    // needed it: eight of the eleven with no food and no way to cook were carrying 104-115
    // against a 100 float, while holding thousands in the bank. They are not poor, they are
    // illiquid — and withdrawForFood() is now the thing that fixes that, at a counter.
    const balance = s.bankKnown?.()?.balance ?? 0;
    const canFetch = balance >= 200;
    // ...and only when food is what stands between this character and its fight floor. See
    // hungerNeedsTown: a floor resting reaches makes an empty larder no reason to travel.
    const needsFood = hungerNeedsTown(this.wantedFightFloor(),
                                      c.vitals?.()?.vigor?.scale_max ?? VIGOR_CAP);
    const starving = !marketOnly && !poor && needsFood && purchaseEnabled(this.policy, 'food') &&
                     !this.larder(c).length && !canCook &&
                     (spendable >= 60 || canFetch) && !triedRecently;
    // AND THE SAME QUESTION FOR REAGENTS, WHICH IS THE ONE NOBODY ASKED.
    //
    // The bill is what this character's own floors are short of at counter prices, so it
    // is the loadout's number rather than a constant — a caster wanting 200 of each and a
    // fighter wanting six are not on the same errand. `withdrawForFood` sizes its draw from
    // the identical call, so the trip and the withdrawal cannot disagree about what it
    // costs.
    //
    // A COOLDOWN AS WELL AS A DESTINATION, because the destination fix assumes there is a
    // balance to fetch. With an empty bank too, the shortfall is real and unfixable this
    // hour, and the character should be farming rather than walking — the trip is bounded
    // instead of being tried again on the very next pass. Ten minutes, matching the sell
    // trip, because both answer "this walk achieved nothing; do not repeat it immediately".
    const supplyBill = supplyShort ? this.reagentGapCost() : 0;
    const SUPPLY_TRIP_COOLDOWN_MS = 600_000;
    const supplyTriedRecently = Date.now() - (this.supplyTripAt ?? 0) < SUPPLY_TRIP_COOLDOWN_MS;
    const supplyTrip = supplyShort && !supplyTriedRecently;
    // Which counter first. With money in hand the bread shop is the whole trip; without
    // it, the bank comes first and buyFoodInTown walks the last hop afterwards.
    const needsCashFirst = (starving && spendable < 60 && canFetch) ||
                           (supplyTrip && carried < supplyBill && canFetch);

    // NO "BROKE WITH GOODS" DOOR: being broke never opens a sell trip (operator, 2026-10-06; see
    // checkIfShouldSell). A heavy pack is the only reason to go and sell.
    if (poor && !packFull && !farmErrand) return false;
    if (starving && !this.notedStarving) {
      this.notedStarving = true;
      this.note('out of food and cannot cook — going to town for some', {
        purse: carried, reagents: reag, to: FOOD_SHOP.name,
        why: 'resting stops at 80 vigor and everything above it has to be eaten; with no ' +
             'food and not both reagents, a shop is the only source in reach' });
    }
    if (!starving) this.notedStarving = false;

    if (carried <= above && !packFull && !starving && !supplyTrip && !farmErrand) {
      // Say what we saw, occasionally. A threshold that never trips is indistinguishable
      // from one that is never checked, and that cost an eight-minute run to find out.
      if (carried > 0 && (!this.notedPurse || Date.now() - this.notedPurse > 120_000)) {
        this.notedPurse = Date.now();
        this.note('carrying, but under the banking threshold', { carrying: carried, banks_at: above, stacks, pack_cap: cap });
      }
      return false;
    }

    // Jasper and Tos share one account, so the only question is which is nearer.
    // world.route() returns {found, hops:[...]}, NOT an array — taking .length off it
    // gives undefined, every bank scores Infinity, and the character stands in a field
    // with 5,840 shillings reporting that it cannot reach a bank seven hops away.
    // A FULL PACK GOES TO THE MARKET; MONEY GOES TO THE BANK. Aiming a pack-driven trip
    // at a bank is what left Camilla and Floyd standing at the Jasper counter with
    // sixteen stacks each and nobody there who would pay for any of it — the banker
    // being the one NPC that takes goods and gives nothing back.
    // A full pack goes to the market, money goes to the bank, and an empty larder goes to
    // the bread shop — but only when hunger is the ONLY reason. A character that is also
    // rich or also full has business at the counter that pays, and buyFoodInTown runs at
    // the end of that trip anyway, so it gets both out of one walk.
    // THE COUNTERS FOR WHERE WE STAND: the island's on the island, so a trip from it never plans a route off it.
    const destinations = townDestinations({ needsCashFirst, supplyTrip, starving, packFull: packFull || !!farmErrand,
                                            // A bank visit that banked nothing does not reopen for half an hour (the sell
                                            // circuit's rule): it cannot fix what opened it until something changes.
                                            richEnoughToBank: carried > above && !(Date.now() - (this._bankedNothingAt ?? 0) < 1_800_000),
                                            table: townTable(s.world?.room?.num, this.policy) })
      .filter(b => !this.bansDestination(b.room));
    if (!destinations.length) {
      // A FARM TOWN WITH NO COUNTER FOR THIS ERRAND (no bank, usually: Marion has none) is not a ban. Say so once and
      // let the purse ride, as the Avar Village does.
      const t = townTable(s.world?.room?.num, this.policy);
      if (t?.region === 'farm-town') {
        if (!this.warnedFarmTownTrip) {
          this.warnedFarmTownTrip = true;
          this.note('the farm town has no counter for this errand: not making the trip', {
            town: t.name ?? null, carrying: carried, banks: t.BANKS.length, markets: t.MARKETS.length,
            food_shops: t.FOOD_SHOPS.length, reagent_shop: t.REAGENT_SHOP?.room ?? null,
            why: 'a strategy named the town for this farm and it has no counter that answers this; the purse rides until one does' });
        }
        return false;
      }
      if (!this.warnedBannedTrip) {
        this.warnedBannedTrip = true;
        this.note('not making this trip — every destination for it is banned for this character', {
          banned: this.policy.bannedDestinations, carrying: carried, stacks,
          why: 'banned_destinations struck every counter this errand could use; the errand is dropped ' +
               'rather than routed to a room the operator said not to enter',
        });
      }
      return false;
    }
    this.warnedBannedTrip = false;
    this.warnedFarmTownTrip = false;
    const options = destinations
      .map(b => { const r = s.world?.route?.(b.room);
                  return { ...b, hops: r?.found ? r.hops.length : Infinity }; })
      .sort((x, y) => x.hops - y.hops);
    const target = options[0];
    if (!Number.isFinite(target.hops)) {
      if (!this.warnedNoBank) {
        this.warnedNoBank = true;
        this.note("cannot reach a market or bank", { carrying: carried, stacks, tried: options.map(o => o.name) });
      }
      return false;
    }

    // Claim the return cargo while the destination is still unambiguous: this is the
    // farming room the seller is leaving, not whichever shop the town leg ends in.
    this.prepareFarmDelivery(room.num);
    if (packFull) await this.farmCleanupBeforeSale().catch(error => {
      this.coordination.cleanup.refused++;
      this.note('farm clean-up could not finish', { why: error.message, consequence: 'selling trip continues' });
    });

    this.doing = 'travelling';
    // Stamp the attempt, not the success — the cooldown exists to stop a walk that buys
    // nothing from repeating, and "bought nothing" is the case that would otherwise never
    // set it.
    if (starving) this.foodTripAt = Date.now();
    if (supplyTrip) this.supplyTripAt = Date.now();
    // SAY WHICH ERRAND THIS IS, BECAUSE THE LABEL WAS PART OF WHAT HID THE LOOP.
    //
    // Every trip that was not the food one said "going to the bank" — including the ones
    // walking to a market and, until the fix above, the ones walking to a market for
    // reagents. So a character ping-ponging between Roq and the apothecary logged "going
    // to the bank" thirty times an hour, and the RECENT panel read as a fleet doing its
    // banking. It was the only line an operator had, and it named neither the destination
    // nor the reason.
    const errand = supplyTrip
        ? (needsCashFirst ? 'going to the bank to pay for reagents' : 'going to the apothecary')
      : starving && !packFull && carried <= above ? 'going to town for food'
      : needsCashFirst ? 'going to the bank for food money'
      : packFull && carried <= above ? 'going to market'
      : 'going to the bank';
    this.note(errand, {
      carrying: carried, to: target.name, hops: target.hops, keeping: this.walkingFloat(),
      trigger: sellCall.trigger, bill: supplyTrip ? supplyBill : undefined,
      banked: supplyTrip || needsCashFirst ? balance : undefined,
      why: supplyTrip
        ? 'below its own reagent floor with no meals aboard; the shortfall is fixed by ' +
          'buying, so this needs a counter and the money to spend at one'
        : starving && !packFull && carried <= above
        ? 'no food and not both reagents, so the only vigor above the resting cap is bought'
        : packFull && carried <= above
        ? 'make pack room at the equipment, gem and reagent specialists'
        : 'everything carried is dropped on death and usually unrecoverable; a balance is not' });
    // The shopping objective survives every recovery stop. Save the exact service
    // cursor rather than relying on need thresholds and cooldowns to rediscover it.
    // THE CIRCUIT IS ATTACHED ON THE PACK, NOT ON WHICHEVER NEED OPENED THE TRIP. A reagent
    // run and a full pack are not alternatives — a character is routinely both, and it is
    // already walking past the specialists. See `packWantsMarket`.
    const wantsMarket = packFull || !!farmErrand || this.packWantsMarket();
    if (farmErrand?.trigger === 'curse') this._curseTripAt = Date.now();
    if (farmErrand?.trigger === 'hall') this._hallTripAt = Date.now();
    this.openTownTrip(target, { sellCall: farmErrand && !packFull ? { trigger: farmErrand.trigger, why: farmErrand.why } : sellCall,
      errand: farmErrand && !packFull ? `going to ${this.policy?.farmTown?.name ?? 'town'} (${farmErrand.trigger})` : errand,
      wantsMarket, supplyTrip, starving, needsCashFirst });
    if (wantsMarket && !packFull)
      this.note('carrying enough to be worth the circuit while we are here', {
        trigger: sellCall.trigger, stops: townTable(this.s.world?.room?.num, this.policy).MARKET_STOPS.map(m => m.name),
        why: 'the trip was opened by something other than the pack, and the pack is at its ' +
             'ceiling anyway — the equipment and gem counters are on the way' });
    this.postShoppingPlan(this.shoppingPlan());
    return this.continueTownTrip();
  }
  // THE FLOAT EVERY BANKING RULE KEEPS, AND THE PURSE LEASE THAT RAISES IT (m59-purse-lease.mjs). Every deposit path
  // reads its float here, so an errand's leased carry cannot be banked by a standing rule while the lease holds: the
  // chalice holder's deposit, the bank trip, the town trip and the coop alike. It lapses back to walkingMoney by itself.
  walkingFloat() { return walkingFloatOf(this.policy); }
  bankAboveNow() { return bankAboveOf(this.policy); }
  purseLeaseStatus(now = Date.now()) {
    const l = this.policy?.purseLease;
    if (!l) return null;
    const live = leaseCarry(this.policy, now) > 0;
    return { carry: l.carry, owner: l.owner ?? null, until: l.until ?? null, live,
             ...(live ? { left_min: Math.round((l.until - now) / 6000) / 10 } : { lapsed: 'back to the standard float' }) };
  }
  // @end 1
}
