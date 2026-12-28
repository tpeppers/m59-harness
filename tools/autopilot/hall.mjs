// THE GUILD HALL: chests, the vault, the stockpile.
//
// PART OF THE KEEPER. These are methods of `Autopilot` (tools/m59-autopilot.mjs), moved here
// verbatim so the keeper reads as a set of faculties instead of one 33,000-line class. They are
// installed onto Autopilot.prototype by `installParts` (tools/autopilot/parts.mjs) right after
// the class is defined, so `this` is the keeper exactly as before. Do not import this file
// directly: import tools/m59-autopilot.mjs, which loads it. `autopilotSource()`
// (tools/autopilot/source.mjs) rebuilds the original single-file text for source-shape tests;
// the `@part` markers are what it splices on.
//
// 12 methods: hallPostTo, reachHallChests, recordHallRun, sayHallPassword, refreshChestCache,
//   refreshVaultCache, vaultRunIfPassing, withdrawFromStockpile, takeFromChest, hallWithdraw,
//   hallDrawIds, hallMove
import { isVaultmanName, vaultsSaid } from '../m59-vaults.mjs';
import { guildPassage, hallPost, SURVEYED_HALLS, chestSectionOf } from '../m59-guild-passage.mjs';
import { SAID_NOTE, hallPassword, inFoyer, foyerFor } from '../m59-hallsecret.mjs';
import { GuildRegistry } from '../m59-guild-registry.mjs';
import { depotFor } from '../m59-hall-depot.mjs';
import { guildPlan } from '../m59-guildwants.mjs';
import { usesOceanCourier } from '../m59-farm-town.mjs';
import { norm } from '../m59-loadout.mjs';
import { keeperOrigin } from '../m59-move-origin.mjs';
import { affordances, dropSpec as dropSpecFor } from '../m59-parse.mjs';
import { parseDeposit, depositEntryFor, depositPut, depositShort } from '../m59-hall-deposit.mjs';
import { gradedRow, gradeOf, drawGradeAllows } from '../m59-items.mjs';
import { categoriesOf } from '../m59-buyers.mjs';
import * as skills from '../m59-skills.mjs';
import { StockpileBook, canEnterHall, savingsOf, sourcePlan } from '../m59-stockpile.mjs';
import { BOOKMAKERS_HALL_ROOM, STOCKPILE_GET_REACH, STOCKPILE_WALK_WITHIN, StorageCache, chestKey,
         isGuildHallRoom, hallName } from '../m59-storage.mjs';
import { detailSettings, saveVaultSnapshot } from '../m59-strategy-stats.mjs';
import { BARLOQUE_VAULT, GUILD_CHEST_SECTION, TITHE_FLEET } from '../m59-autopilot.mjs';
import { dispositionBlock, dispositionNames, inspectDispositionQuality } from '../m59-loot-policy-runtime.mjs';

// IS THIS NAME A WEAPON OR SOMETHING WORN? The by-name draw's grade rule (drawGradeAllows) applies to
// these: the kod buying categories (m59-buyers categoriesOf: Weapon; Armor, Helmet, Gauntlet, Necklace,
// Shield, Pants), and a ring, which IsObjectWearable leaves to IsObjectGem but which is worn, graded and
// cursed like any armour.
export const isGearName = (name) => {
  const { categories } = categoriesOf(name);
  return categories.has('weapon') || categories.has('wearable') || /\bring\b/i.test(String(name ?? ''));
};

// AN ID FROM A CHEST READ IS GOOD UNTIL THE NEXT SERVER SAVE AND NOT A MOMENT LONGER. Every save
// renumbers every object (CLAUDE.md "AN OBJECT ID IS A TEMPORARY HANDLE"); the client counts saves
// (`saveCount`, ended ones) and knows when one is running (`savePausedAt`). This is the stamp a read
// carries and the test an id draw makes against it.
export const idsStamp = (c, at = Date.now()) => ({ read_at: at, saves_seen: Number(c?.saveCount ?? 0) || 0,
                                                   saving: c?.savePausedAt != null });
export const idsStillCurrent = (c, stamp) => !!stamp && !(c?.savePausedAt != null) && !stamp.saving
  && Number(c?.saveCount ?? 0) === Number(stamp.saves_seen);

export class HallPart {
  // @part 1

  // WHICH HALL IS MINE, AND WHICH HALL AM I STANDING IN. The roster can hold more than one guild, each
  // with its own hall, so "the hall" stopped being a constant. A character's OWN hall is where its
  // guild's errands go (deposits, stockpile draws, the chalice's landing); the hall it is STANDING in
  // is whose chests it is touching -- an ally's, possibly -- and every reading is filed under that one.
  //
  // `hall` falls back to 714 only while nothing contradicts the old single-guild world: no hall has
  // ever been recorded and fewer than two guilds are known. Once there is a second guild, a guild with
  // no recorded hall has NO hall, and its errands say so instead of walking into somebody else's.
  guildHall() {
    const c = this.s?.client ?? null;
    const hereNum = Number(this.s?.world?.room?.num ?? NaN);
    const reg = new GuildRegistry();
    const ctx = reg.contextFor(c?.me?.name ?? this.name, { here: Number.isFinite(hereNum) ? hereNum : null,
      guild: c?.guild?.name ?? null, rank: c?.guild?.rank ?? null });
    let hall = ctx.own_hall, hall_source = hall != null ? 'registry' : null;
    if (hall == null && !reg.halls().length && reg.guilds().length < 2) {
      hall = BOOKMAKERS_HALL_ROOM; hall_source = 'single-guild default (no hall recorded yet)';
    }
    return { ...ctx, hall, hall_source,
             why: hall == null ? `no hall is recorded for ${ctx.guild ? `guild "${ctx.guild}"` : 'this character\'s guild (unknown)'} — ` +
               'record one with: node tools/m59-guild-registry.mjs hall --room <701-715> --guild "<name>"' : null };
  }

  // OUR GUILD'S STORES, AND NOBODY ELSE'S: the plan for our hall, our hall's chest readings, our
  // guild's rent. Every keep/sell/deposit/source decision reads this one bundle, so with two guilds
  // in the roster no character weighs its plan against the other hall's chests or the other guild's
  // rent. `plan` is null for a guild with no hall (and no plan), which every caller already reads as
  // "no guild wants" rather than "want nothing".
  // THE HALL THIS CHARACTER'S STORES LIVE IN: its own guild's (guildHall), unless the local depot
  // order (substrate/hall-depot.json, m59-hall-depot.mjs) names a depot with `keeper: true` whose
  // owner admits this guild -- then the depot. Operator 2026-12-28: The Wryn's Keep (704) is the
  // fleet's reagent depot, and the Rowlfs of War own no hall at all, so without this their keepers
  // could neither draw nor deposit anywhere. guildHall() itself is untouched: the chalice still lands
  // in the OWN hall (Rescue, rescue.kod:125), and hallHere still judges the room the body stands in.
  stockHall() {
    const mine = this.guildHall();
    let d;
    try { d = depotFor({ guild: mine.guild, rank: mine.rank, registry: new GuildRegistry() }); }
    catch (e) { d = { hall: null, why: `depot policy unreadable: ${e?.message ?? e}` }; }
    if (d.hall == null) return d.why ? { ...mine, depot_why: d.why } : mine;
    return { ...mine, own_hall: mine.hall, hall: d.hall, hall_source: d.source, depot: true, depot_owner: d.owner, why: null };
  }

  guildStores() {
    const mine = this.stockHall();
    const store = new StorageCache();
    if (mine.hall == null) return { ...mine, store, plan: null, chests: [], rent: null };
    // A single-guild roster whose guild has not been read yet still has the one rent reading there is.
    // A DEPOT'S RENT IS ITS OWNER'S: the hall that is paid for is the one the stores sit in.
    const rent = mine.depot ? store.readRent(mine.depot_owner)
      : mine.guild ? store.readRent(mine.guild)
      : (mine.hall_source === 'registry' ? null : store.readRent());
    return { ...mine, store, plan: guildPlan(mine.hall), chests: store.allChests({ room: mine.hall }), rent };
  }

  // CAN THIS BODY WORK THE CHESTS OF THE HALL IT IS STANDING IN? Three different refusals, each with
  // its own fix: not a hall at all; a hall whose passage nobody has surveyed (714's, 713's, 703's and 704's are, in
  // m59-guild-passage.mjs, and walking one hall's doors in another room would be walking into walls); and
  // a hall whose owner is neither our guild nor an ally (CanEnter, ghall.kod:1039, refuses silently).
  hallHere() {
    const roomNum = Number(this.s?.world?.room?.num ?? NaN);
    if (!isGuildHallRoom(roomNum))
      return { ok: false, room: Number.isFinite(roomNum) ? roomNum : null, why: `not in a guild hall (room ${roomNum})` };
    if (!SURVEYED_HALLS.includes(roomNum))
      return { ok: false, room: roomNum, why: `hall ${roomNum} (${hallName(roomNum)}) has no surveyed passage to its chests — ` +
        `only ${SURVEYED_HALLS.join(', ')} ${SURVEYED_HALLS.length === 1 ? 'is' : 'are'} mapped in m59-guild-passage.mjs` };
    const ctx = this.guildHall();
    if (ctx.may_use_here === false)
      return { ok: false, room: roomNum, owner: ctx.here_owner,
               why: `hall ${roomNum} belongs to "${ctx.here_owner}", and ${ctx.guild ? `"${ctx.guild}"` : 'this character'} is not ` +
                    'its member or ally at rank SIR or above — CanEnter refuses that in silence (ghall.kod:1039)' };
    return { ok: true, room: roomNum, owner: ctx.here_owner, guild: ctx.guild };
  }

  /**
   * Get to where the chests can actually be seen: out of the foyer, password spoken, door
   * given time to open, room read back.
   *
   * Returns { ok, why, at, said, chests } and NEVER throws -- the caller records it.
   */
  /**
   * Get to where the chests can actually be seen, using the passage routine that was worked
   * out on a live fleet rather than a fresh guess.
   *
   * `guildPassage` (m59-guild-passage.mjs) knows the hall's sections and each door's exact
   * trigger square, waits on the server's own `sector-height` events rather than a guessed
   * delay -- a guild door animates, and a read taken mid-swing sees a shut door -- retries
   * three times per leg, and says the password only at the secret door's trigger. Section 4
   * is the chest side; the coop runtime asks for the same one.
   *
   * Returns { ok, why, chests, steps } and NEVER throws: the caller records it.
   */
  // THE VAULT BROKER'S POSTS: 'booth' (the window to the foyer), 'chests', 'inside'. Never through
  // the main door; see hallPost. Refuses outside the hall.
  async hallPostTo(where) {
    const where0 = this.hallHere();
    if (!where0.ok) return { ok: false, why: where0.why };
    const r = await hallPost(this, where, () => this.travelInterrupted?.() ?? false)
      .catch(e => ({ ok: false, why: e?.message ?? String(e) }));
    this.note('hall post', { where, ...r });
    return r;
  }

  async reachHallChests() {
    const s = this.s, c = s.need();
    const steps = [];
    // THE PASSAGE IS ONE HALL'S GEOMETRY. Refused in any other room before a single door is tried.
    const where0 = this.hallHere();
    if (!where0.ok) return { ok: false, why: where0.why, steps: [{ step: 'which_hall', ok: false, why: where0.why }],
                             at: { row: c.self?.row ?? null, col: c.self?.col ?? null } };
    // THE CHEST SECTION OF THE HALL WE ARE STANDING IN: 714's is 4 (GUILD_CHEST_SECTION), 713's and 703's are 2, 704's 3.
    const chestSection = where0.room === 714 ? GUILD_CHEST_SECTION : chestSectionOf(where0.room);
    try {
      await guildPassage(this, chestSection, () => false);
      steps.push({ step: 'guild_passage', ok: true, to_section: chestSection });
    } catch (e) {
      const why = e?.message ?? String(e);
      steps.push({ step: 'guild_passage', ok: false, why });
      return { ok: false, why, steps,
               at: { row: c.self?.row ?? null, col: c.self?.col ?? null } };
    }
    await s.pacer.submit('read', () => c.roomContents()).catch(() => {});
    await c.waitFor({ kinds: ['room-contents'], timeoutMs: 3000 }).catch(() => {});
    const chests = [...(c.room?.objects?.values?.() ?? [])]
      .filter(o => /chest/i.test(c.rsc.get(o.nameRsc) || '')).length;
    steps.push({ step: 'read_room', chests_visible: chests });
    return { ok: chests > 0, why: chests ? null : 'through the passage but no chest is visible',
             chests, steps, at: { row: c.self?.row ?? null, col: c.self?.col ?? null } };
  }

  /**
   * Write down what a guild-hall run actually did, on disk, either side of the deposit.
   *
   * ALWAYS, not only on success. The runs worth reading are the ones that moved nothing — a
   * door that did not open, and a `put` that completed its handshake and moved nothing, look
   * identical from a chest that simply never changed. Until this existed that was the only
   * view anyone had, which is why three chests sat at 3394/4570/305 bulk for days with nobody
   * able to say why. `this.note()` goes to an in-memory buffer a keeper restart empties.
   */
  recordHallRun({ before, after, want, contributed, done, hall }) {
    try {
      const moved = {};
      for (const item of new Set([...Object.keys(before?.pack ?? {}), ...Object.keys(after?.pack ?? {})])) {
        const d = (before?.pack?.[item] ?? 0) - (after?.pack?.[item] ?? 0);
        if (d) moved[item] = d;
      }
      const chestDelta = {};
      for (const slot of new Set([...Object.keys(before?.chests ?? {}), ...Object.keys(after?.chests ?? {})])) {
        const b = before?.chests?.[slot] ?? { rows: 0, bulk: 0 };
        const a = after?.chests?.[slot] ?? { rows: 0, bulk: 0 };
        if (a.bulk !== b.bulk || a.rows !== b.rows)
          chestDelta[slot] = { bulk: a.bulk - b.bulk, rows: a.rows - b.rows, now: a };
      }
      this.detailEvent('guild_chest', 'run', {
        ended_at: Date.now(), planned: want?.total ?? 0, contributed,
        // THE TWO HALVES THE OPERATOR ASKED FOR, verbatim rather than summarised.
        pack_before: before?.pack ?? null, pack_after: after?.pack ?? null,
        chests_before: before?.chests ?? null, chests_after: after?.chests ?? null,
        pack_delta: moved, chest_delta: chestDelta,
        // AND WHY, which was missing entirely: the passage, each leg with its own verdict.
        hall: hall ?? null,
        per_chest: done,
        // A run that planned something and moved nothing is the interesting one; say so in a
        // field rather than making every reader derive it. That is the exact signature a
        // bare-id put on a stack produces.
        moved_nothing: (want?.total ?? 0) > 0 && !contributed,
      });
    } catch { /* a record must never cost the deposit it is describing */ }
  }

  async sayHallPassword() {
    // THE HOST HALL'S WORD, NOT OURS. The door compares against the hall OWNER's password
    // (ghall.kod:965), so in an ally's hall it is the ally's word that opens it.
    const hallRoom = Number(this.s?.world?.room?.num ?? NaN);
    const word = hallPassword(TITHE_FLEET, { room: Number.isFinite(hallRoom) ? hallRoom : null });
    if (!word) {
      this.note('no hall password recorded for this hall', { room: Number.isFinite(hallRoom) ? hallRoom : null,
        why: 'the chests sit behind a secret door that only opens for a spoken password, and ' +
             'none is recorded for this hall. Record it with: node tools/m59-hallsecret.mjs set ' +
             '--fleet <name> --room <hall room> --password <word>. Until then every chest read finds nothing ' +
             'and looks exactly like an empty hall.' });
      return { ok: false, why: 'no password recorded' };
    }
    const c = this.s.need();
    const me = this.s?.client?.self ?? null;
    const row = me?.row ?? me?.y ?? null, col = me?.col ?? me?.x ?? null;
    const foyer = inFoyer(row, col, foyerFor(Number.isFinite(hallRoom) ? hallRoom : null));
    if (foyer === true) {
      // REFUSED IN SILENCE, and doubly so: the foyer is also the hall's silence area, so the
      // say would not even be heard by anyone inside. Better to say why than to speak the
      // password into a room where it can be overheard and cannot work.
      this.note('standing in the guild hall foyer, where the password does nothing', {
        at: `r${row}c${col}`,
        why: 'InFoyer (ghall.kod:896) refuses the door for anyone in the foyer box and muffles ' +
             'speech across it — move into the hall proper before saying it' });
      return { ok: false, why: 'in the foyer', at: { row, col } };
    }
    // `foyer === null` means the position is unreadable. Saying it anyway is the right call:
    // the cost of a wasted say is one packet, and refusing on an unknown position would strand
    // the errand every time a snapshot arrived thin.
    await this.s.pacer.submit('say', () => c.say(word, 1)).catch(() => {});
    this.note(SAID_NOTE, {
      at: row == null ? null : `r${row}c${col}`,
      position_known: foyer !== null,
      why: 'opens the secret door for FIVE SECONDS (guildh14.kod:43) — whatever needs to be ' +
           'through the wall has to be beside it already' });
    return { ok: true, said_at: Date.now() };
  }

  // READ THE CHEST BACK AND WRITE IT DOWN, because nothing else ever will.
  //
  // `StorageCache.writeChest` had ONE caller in the repository: the broker's `container`
  // tool, invoked by hand with an explicit slot. So every automated deposit and withdrawal
  // left the board showing a reading somebody took by hand at some point, over a timestamp
  // that makes it look like a current fact. The vault half has always done this properly --
  // `refreshVaultCache` runs straight after the deposit -- and the chests never got it.
  //
  // Chest contents are NOT pushed by the server. There is no event, no subscription and no
  // way to learn them except asking while standing there, which is exactly why the one
  // moment a character IS standing there is the moment that must not be wasted.
  //
  // Never allowed to break the errand. A cache is a convenience; the reagents are the job.
  async refreshChestCache(chest, slot, { store = null, why = null } = {}) {
    const c = this.s.need();
    try {
      const since = c.evSeq;
      await this.s.pacer.submit('read', () => c.contents(chest.id));
      const reply = await c.waitFor({ since, kinds: ['container', 'message'], timeoutMs: 5000 })
        .catch(() => ({ events: [] }));
      const box = (reply.events ?? []).find(e => e.kind === 'container' && e.id === chest.id)
               ?? (reply.events ?? []).find(e => e.kind === 'container');
      if (!box) {
        // A CONTAINER ANSWERS THIS AND ANYTHING ELSE SAYS WHY OUT LOUD. Recording an empty
        // list here would turn "it would not tell us" into "the chest is empty", which is
        // the single worst thing this cache could claim: the stockpile reads it to decide
        // whether to walk to a merchant.
        this.note('could not read a guild chest back after touching it', { slot,
          said: (reply.events ?? []).filter(e => e.text).map(e => String(e.text)).slice(0, 3),
          why: 'no contents came back — the cache keeps its previous reading rather than ' +
               'recording an empty one, because "it would not say" is not "it is empty"' });
        return null;
      }
      // WITH EACH OBJECT'S GRADE (gradedRow, m59-items.mjs): the cache keeps it per row, so a
      // planner can tell the plain short sword from the unidentified one beside it.
      const items = (box.items ?? []).map(gradedRow);
      // FILED UNDER THE SQUARE WE JUST READ IT AT, never under a number decided elsewhere.
      // AND UNDER THE HALL WE ARE STANDING IN -- an ally's, possibly -- by its room NUMBER. The
      // `?? c.room?.id` that stood here filed readings under an object handle (2569), which names
      // no hall; writeChest now refuses that, and the catch below says so.
      (store ?? new StorageCache()).writeChest(chest.key ?? chestKey(chest), {
        object_id: chest.id, room: this.s.world?.room?.num ?? null,
        items, by: c.me?.name ?? this.name ?? this.s.name });
      this.note('refreshed the guild chest cache', { slot, stacks: items.length, why });
      return items;
    } catch (error) {
      this.note('could not refresh the guild chest cache', { slot, why: error.message });
      return null;
    }
  }

  async refreshVaultCache(vaultman) {
    const settings = detailSettings(this.policy, 'vault_accumulation');
    const c = this.s.need();
    const since = c.evSeq;
    await this.s.pacer.submit('buy', () => c.buy(vaultman.id ?? vaultman));
    const response = await c.waitFor({ since, kinds: ['shop', 'message'], timeoutMs: 4000 })
      .catch(() => ({ events: [] }));
    const shop = response.events?.find(event => event.kind === 'shop');
    if (!shop) {
      this.detailEvent('vault_accumulation', 'snapshot-failed', {
        why: 'the vaultman did not open a buy list after the deposit',
        messages: response.events?.filter(event => event.text).map(event => event.text).slice(0, 4),
      });
      return null;
    }
    const snapshot = { at: Date.now(), vaultman: shop.seller ?? null,
      items: (shop.items ?? []).map(item => ({ name: item.name, amount: item.amount ?? 1,
        cost: item.cost ?? null })) };
    const who = c.me?.name;
    saveVaultSnapshot(who, snapshot);
    // AND INTO THE ONE STORE THE BOARDS AND TOOLS READ. These were two homes for the same
    // quantity — the keeper wrote strategy-stats/vault-latest/ and the economy board read
    // storage/vaults/ — so a fleet whose vaults were being cached every trip rendered a
    // page of "never read". Same reading, written once to each, rather than a second
    // measurement that can disagree with the first.
    try { new StorageCache().writeVault(who, snapshot.items, { at: snapshot.at, room: this.s?.world?.room?.num ?? null }); }
    catch { /* the record is a convenience; never let it interrupt the errand */ }
    if (settings) this.detailEvent('vault_accumulation', 'snapshot', snapshot);
    return snapshot;
  }

  async vaultRunIfPassing() {
    if (usesOceanCourier(this.policy) && !this.townTrip) return false;
    const wanted = [...new Set([...(Array.isArray(this.policy.vaultItems)
      ? this.policy.vaultItems.map(String).filter(Boolean) : []), ...dispositionNames(this, 'vault')])];
    if (!wanted.length) return false;
    const c = this.s.client;
    if (!c || !(c.inventory || []).some(o => skills.itemIsProtected(c.rsc.get(o.nameRsc), wanted)))
      return false;
    if (Date.now() - (this.vaultTripAt ?? 0) < 300_000) return false;
    const route = this.s.world?.route?.(BARLOQUE_VAULT.room);
    if (!route?.found || route.hops.length > 4) return false;
    this.vaultTripAt = Date.now();
    this.doing = 'travelling';
    if (this.s.world?.room?.num !== BARLOQUE_VAULT.room) {
      const walked = await this.travel(BARLOQUE_VAULT.room, { origin: keeperOrigin('vault_run'),
        maxHops: Math.max(6, (route?.hops?.length ?? 2) + 3),
      }).catch(e => ({ arrived: false, reason: e.message }));
      if (!walked.arrived) {
        this.note('could not reach the Barloque vault', { protected: wanted,
          why: walked.reason || 'the short town route did not complete' });
        return true;
      }
    }
    const vaultman = [...c.room.objects.values()].find(o =>
      isVaultmanName(c.rsc.get(o.nameRsc) || '') &&
      affordances(o.flags).includes('buy'));
    if (!vaultman) {
      this.note('the Barloque vaultman was not at his counter', { room: BARLOQUE_VAULT.room,
        protected: wanted, why: 'deposit packets are never aimed at an inferred NPC' });
      return true;
    }
    this.doing = 'trading';
    await inspectDispositionQuality(this);
    const result = await skills.depositInVault(this.s, { vaultman: vaultman.id, items: wanted,
      allowItem: o => !this.s.lootDisposition?.(o) || !dispositionBlock(this, o) })
      .catch(e => ({ deposited: [], error: e.message }));
    if (result.deposited?.length) this.tradeFact({ deposited: result.deposited });
    this.detailEvent('vault_accumulation', 'deposit', {
      deposited: result.deposited ?? [], refused: result.refused ?? [],
      messages: result.said ?? [], error: result.error ?? null,
    });
    if (result.deposited?.length) {
      this.tally.vaulted = (this.tally.vaulted || 0) +
        result.deposited.reduce((n, item) => n + item.amount, 0);
      this.note('stored protected items in the Barloque vault', {
        deposited: result.deposited, said: result.said,
        why: 'the town loop was already passing within four rooms of the vault' });
      this.progress('vaulted collection items');
    } else this.note('the vault accepted none of the protected items', {
      protected: wanted, refused: result.refused, said: result.said, why: result.error });
    await this.refreshVaultCache(vaultman).catch(error => this.note('could not refresh the vault cache', {
      why: error.message, after: result.deposited ?? [],
    }));
    return true;
  }

  // The reagent half, at the counter that actually stocks them. Runs after the food leg
  // because a character with nothing to eat now needs bread now; reagents are for the next
  // hour. Both are one trip and the walk between them is a single room.
  // TAKE WHAT THE FLEET ALREADY OWNS BEFORE BUYING MORE OF IT.
  //
  // This is the half the chests never had. The outbound side has worked for a while —
  // `guildKeepTest` marks an item the guild is short of as keep-not-sell and
  // `contributeGuildWants` deposits it — but nothing ever consulted a chest before walking to
  // the apothecary, so a character needing elderberry walked past three hundred of them and
  // bought more. Every unit moved chest -> pack instead of merchant -> pack saves the SPREAD:
  // the buy price avoided AND the sell price forgone, which is the number the 12,000-a-day
  // hall has to be paid for in.
  //
  // Returns what it managed to take, so the caller buys only the remainder.
  async withdrawFromStockpile(need = []) {
    if (!need.length) return { took: [], saved: 0 };
    // OUR GUILD'S HALL, AND ONLY ITS CHESTS. With two guilds in the roster the other hall's readings
    // are somebody else's stock, and planning a draw against them walks to the wrong building.
    const mine = this.stockHall();
    if (mine.hall == null) { this.note('cannot use the stockpile', { why: mine.why }); return { took: [], saved: 0, why: mine.why }; }
    const store = new StorageCache();
    const chests = store.allChests({ room: mine.hall });
    const available = chests.some(ch => ch && !ch.never_opened);
    const plan = sourcePlan({ need, chests, available,
                              why: 'no chest has ever been opened, so what they hold is unknown' });
    if (!plan.fromChest.length) return { took: [], saved: 0, why: plan.why };

    // THE DOOR IS RANK, NOT MEMBERSHIP. CanEnter (ghall.kod:1039) admits members and allies at
    // rank >= SIR and refuses apprentices by name, so a character that has just been inducted
    // would walk to Barloque and be turned away with no message at all. Check before walking.
    // Compared by NAME: a guild's object id is a handle, and the hall's owner is recorded by name.
    // A DEPOT is an ally's hall: its owner is the hall guild, and stockHall only chose it after the
    // registry said that owner admits us -- so the ally is passed as such rather than as ourselves.
    const door = canEnterHall({ guildId: mine.guild ?? null, rank: mine.rank ?? null,
                                hallGuildId: (mine.depot ? mine.depot_owner : mine.guild) ?? null,
                                allyGuildIds: mine.depot && mine.guild ? [mine.guild] : [] });
    if (!door.ok) { this.note('cannot use the stockpile', { why: door.why }); return { took: [], saved: 0, why: `cannot use the stockpile: ${door.why}` }; }

    // A `const before = snapshot();` STOOD HERE from 5a487a5 (2026-09-17) until 2026-09-25, copied
    // from the deposit run -- where `snapshot` is a local of THAT method. Here it was undefined,
    // so every withdrawal that found something to take threw a ReferenceError before its first
    // step: the fleet's own elderberry/herb draws, standing-order funding and every restock for
    // Loial, for eight days. The value was never read. Found by running this against prod's
    // chest cache with travel stubbed out.
    this.doing = 'travelling';
    const trip = await this.travel(mine.hall, { origin: keeperOrigin('stockpile_withdraw'), maxHops: 14 })
      .catch(error => ({ arrived: false, reason: error.message }));
    if (!trip.arrived) {
      this.note('could not reach the stockpile', { why: trip.reason || 'travel refused' });
      return { took: [], saved: 0, why: `could not reach the stockpile: ${trip.reason || 'travel refused'}` };
    }

    this.doing = 'trading';
    const s = this.s, c = s.need();
    // EVERY WAY OUT THAT TAKES NOTHING SAYS WHY. This returned `{ took: [] }` bare from six
    // places, and the chalice restock filed all of them as "the chests gave nothing": 203 of 234
    // cargo draws from 2026-10-01 to -04, the chests holding 1,255 orc teeth and 401 purple
    // mushrooms throughout, and not one row able to say which branch it was.
    const misses = [];
    // THE WALL COMES BEFORE THE CHESTS. Room contents list what is IN the room, so a chest
    // behind a shut secret door still appears here — which is exactly why this is not
    // optional and not conditional on "can I see a chest". The reachability, not the
    // visibility, is what the password buys.
    // THE FOYER IS WHERE THE PASSWORD DOES NOTHING, AND IT IS WHERE ARRIVALS LAND.
    //
    // `InFoyer` (ghall.kod:896-913) refuses the door for anyone inside the box and ALSO
    // muffles speech across it, so a character standing there is not merely failing to open
    // the door -- nobody in the hall proper can hear it at all. The Bookmaker's hall declares
    // that box as rows 2-3, cols 26-39 (guildh14.kod:145-148) and the chests are at rows
    // 18-20, so the whole of a deposit happens on the far side of a door that will not open
    // for the square you arrive on.
    //
    // `sayHallPassword` already DETECTED this and returned { ok:false, why:'in the foyer' }.
    // The caller then threw the result away with .catch(() => {}), read an empty room, found
    // no chests, and recorded a tidy "no chest stands on that square" for each one. Measured
    // 2026-09-17: three chests holding 3394/4570/305 bulk, unchanged for days, while the
    // planner wanted 45 orc teeth into the first of them on every town trip.
    //
    // So: step out of the box first, then speak, then WAIT -- a guild door is slower than an
    // ordinary one and the read that follows is what decides whether any chest exists.
    const hall = await this.reachHallChests().catch(e => ({ ok: false, why: e?.message ?? String(e) }));
    // THE OTHER TWO CHEST PATHS STOP HERE WHEN THE PASSAGE FAILED, and this one walked on to ask
    // chests on the far side of a shut door. Said, and given up, rather than read as empty chests.
    if (!hall.ok) {
      this.note('could not reach the hall chests', { why: hall.why, steps: hall.steps });
      return { took: [], saved: 0, why: `could not reach the hall chests: ${hall.why ?? 'the passage did not open'}` };
    }
    // EVERY CHEST IN THIS ROOM, EACH NAMED BY ITS OWN SQUARE. No mapping, no ordering and no
    // completeness requirement: the name is read off the object, so a chest seen at r18c6 is
    // r18c6 and a reading that shows two chests is a reading of two chests. An object id is
    // a handle the server recycles — 23% of stored ids named a different object three days
    // later — and nothing here uses one to address anything.
    const here = new Map();
    for (const o of c.room?.objects?.values?.() ?? []) {
      if (!/chest/i.test(c.rsc.get(o.nameRsc) || '')) continue;
      const key = chestKey(o);
      // A chest whose position did not arrive cannot be named, and an unnamed chest must not
      // be guessed at — that is the whole mis-filing hazard, in one branch.
      if (!key) { this.note('a chest here has no readable position', { id: o.id }); continue; }
      here.set(key, { id: o.id, row: o.row, col: o.col, key });
    }

    const book = new StockpileBook({ fleet: TITHE_FLEET });
    const took = [];
    let saved = 0;
    for (const want of plan.fromChest) {
      const target = here.get(String(want.slot)) ?? null;
      if (!target) {
        // THIS USED TO BE A BARE `continue` -- the one branch that said nothing at all. A
        // character walks to Barloque, finds no chest where the stockpile expected one, and
        // buys from the merchant anyway while three hundred elderberry sit a metre away.
        this.note('no chest stands on that square', { chest: want.slot,
          chests_in_room: [...here.keys()],
          why: 'the stockpile expected a chest at that square and this room has none there' });
        misses.push(`no chest at ${want.slot} (room has ${[...here.keys()].join(', ') || 'none'})`);
        continue;
      }

      // WITHIN SEVEN SQUARES, OR THE SERVER WILL NOT HAND IT OVER. UserGet (user.kod) refuses a
      // get whose item is more than 7 squares away, row distance plus column distance, and says
      // so only as `user_err_get_dist` spoken to the player -- nothing on the wire. A PUT has no
      // such check (storebox ReqNewHold), which is why a chalice rider landing at r7c4 deposited
      // its money into r18c2 and then took nothing out of the same chest: Animal, 2026-10-04,
      // 13 squares away. The armour and stash paths always walked within 5 first (`nearChest`);
      // this one never did, and drew only when a rider happened to arrive close enough.
      const dist = () => { const me = c.self;
        return me ? Math.abs(me.row - target.row) + Math.abs(me.col - target.col) : Infinity; };
      if (dist() > STOCKPILE_WALK_WITHIN)
        await s.walkTo(target.col, target.row, { maxSteps: 40, hardCap: 50 }).catch(() => {});
      if (dist() > STOCKPILE_GET_REACH) {
        const d = dist();
        this.note('could not get within reach of the chest', { chest: want.slot, squares: d,
          why: `the server refuses a get from more than ${STOCKPILE_GET_REACH} squares` });
        misses.push(`${want.slot} is ${d} squares away and the walk did not close it (a get reaches ${STOCKPILE_GET_REACH})`);
        continue;
      }

      const before0 = c.evSeq;
      await s.pacer.submit('read', () => c.contents(target.id)).catch(() => {});
      const reply = await c.waitFor({ since: before0, kinds: ['container', 'message'],
                                      timeoutMs: 5000 }).catch(() => null);
      const box = (reply?.events ?? []).find(e => e.kind === 'container');
      // The stockpile is reagents, but a want is a name: the same grade rule as any by-name draw.
      const gearWant = isGearName(want.item);
      const inside = (box?.items ?? []).filter(o => norm(o.name) === norm(want.item)
        && drawGradeAllows(gradedRow(o), want, { gear: gearWant }).ok);
      if (!box) { misses.push(`${want.slot} did not answer a contents request`); continue; }
      if (!inside.length) { misses.push(`${want.slot} holds no ${want.item} (the cache said it did)`); continue; }
      const tookBefore = took.length;
      await this.takeFromChest({ target, want, inside, onTook: (moved) => {
        // PRICES ARE OBSERVED, NEVER ASSUMED — a missing one contributes zero rather than a
        // guess, because a ledger that guessed would always justify the hall it is judging.
        const entry = savingsOf({ item: want.item, amount: moved,
                                  buyPrice: this.policy.reagentBuyPrice ?? null,
                                  sellPrice: this.policy.reagentSellPrice ?? null });
        book.record({ ...entry, to: this.name ?? s.name, from: `chest ${want.slot}` });
        saved += entry.saved;
        took.push({ item: want.item, amount: moved, slot: want.slot });
      } });
      if (took.length === tookBefore)
        misses.push(`${want.slot}: the get moved nothing into the pack (${dist()} squares away)`);
      // WHAT IS LEFT IN THERE, read back now rather than guessed at by subtraction. The
      // reading taken above is already stale -- we have just emptied part of it -- and
      // subtracting what we took would quietly diverge from the chest every time another
      // character deposited between the two moments.
      if (took.some(t => t.slot === want.slot))
        await this.refreshChestCache(target, want.slot, { store, why: 'withdrew' });
    }
    if (took.length) this.note('took reagents from the guild stockpile instead of buying', {
      took, saved, note: 'saved = buy price avoided + sell price forgone' });
    return { took, saved, ...(misses.length ? { why: misses.join('; ') } : {}) };
  }

  /**
   * TAKE `want.amount` OF `want.item` OUT OF ONE CHEST, and only that. Calls `onTook(n)` for
   * every stack that actually arrived, measured in the pack. Split out of
   * withdrawFromStockpile so the whole-stack put-back can be tested on its own.
   */
  async takeFromChest({ target, want, inside, onTook = () => {} }) {
    const s = this.s, c = s.need();
    let left = want.amount;
    // COUNT THE THING THAT WAS ASKED FOR. This read `reagentCount()` and mapped every item
    // that was not elderberry onto HERBS, so a shilling draw measured the herb count, saw
    // nothing move, and stopped — Rowlf's weaponcraft order on 2026-09-25 logged
    // `drew: 6000` and left him holding 400 beside 75,000 in the chest.
    const same = (a, b) => { const x = norm(a), y = norm(b);
      return x === y || x === y + 's' || x + 's' === y; };
    const held = () => this.packAsItems().filter(x => same(x.name, want.item))
      .reduce((t, x) => t + (Number(x.amount) || 1), 0);
    for (const item of inside) {
      if (left <= 0) break;
      const had = held();
      // ASK FOR WHAT IS WANTED, NOT THE STACK. BP_REQ_GET_FROM_CONTAINER carries a count after a
      // number-tagged id (user.kod:977 passes it to UserGet as #number, which Splits the stack,
      // user.kod:3669); the ground get, BP_REQ_GET, drops it (user.kod:969). hallWithdraw has
      // asked this way since de163e8; this path still took the whole 75,000 and put 70,000 back.
      // A client without the opcode falls back to the whole-stack get and the put-back below.
      const n = Math.min(left, Number(item.amount) || 1);
      const spec = this.dropSpec(item, Number(item.amount) >= 1 ? n : null);
      await s.pacer.submit('trade', () => (typeof c.getFromContainer === 'function'
        ? c.getFromContainer(spec) : c.get(item.id))).catch(() => {});
      await new Promise(r => setTimeout(r, 400));
      await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
      await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
      // WHAT ARRIVED IN THE PACK, not what the get was asked for. A container refusal here
      // is a sentence spoken to the room and never an error on the wire, so a `get` that
      // reports nothing is not a `get` that worked — the same rule the deposit half follows.
      let moved = Math.max(0, held() - had);
      if (!moved) break;                       // it refused; stop hammering the chest
      // MORE THAN WAS ASKED FOR STILL GOES BACK. The counted get should make this unreachable,
      // but the fallback above takes whole stacks, and the guild's money is one stack of 75,000:
      // taking it to buy a 6,000 lesson would walk the entire treasury down a road. The surplus
      // goes back into the same chest before this character leaves the hall, and it is measured
      // leaving the pack rather than assumed to have.
      if (moved > left) {
        const surplus = moved - left;
        const stack = (c.inventory || []).filter(o => same(c.rsc.get(o.nameRsc) || '', want.item))
          .sort((a, b) => (Number(b.amount) || 1) - (Number(a.amount) || 1))[0];
        const beforePut = held();
        if (stack) {
          await s.pacer.submit('trade', () => c.put(this.dropSpec(stack, Math.min(surplus, stack.amount || 1)), target.id)).catch(() => {});
          await new Promise(r => setTimeout(r, 400));
          await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
          await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
        }
        const returned = Math.max(0, beforePut - held());
        moved -= returned;
        this.note(returned >= surplus ? 'put the rest of the stack back in the chest'
                                      : 'COULD NOT put the rest of the stack back', {
          item: want.item, wanted: left, took: moved + returned, returned, chest: want.slot,
          why: 'the chest handed over more than was asked for; only what the errand needs leaves the hall' });
      }
      left -= moved;
      onTook(moved);
    }
    return left;
  }

  /**
   * TAKE NAMED ITEMS OUT OF THE HALL'S CHESTS, FOR AN ERRAND THAT IS ALREADY STANDING IN 714.
   *
   * `withdrawFromStockpile` is the keeper's own restock and cannot serve an errand: it travels
   * on its own, reads only its own wants, and measures what arrived with `reagentCount()`, which
   * knows elderberry and herbs and nothing else — a tooth taken reads as "nothing moved" and it
   * stops after one. The ghost raid needs orc teeth, emeralds and sapphires out of the same
   * chests (162 teeth sat in r18c2 on 2026-09-25 while the whole fleet carried three).
   *
   * So this does only the in-room half: through the passage to the chests, then for each want,
   * exactly the amount still wanted, stack by stack, through the counted container get
   * (BP_REQ_GET_FROM_CONTAINER), until the pack holds the amount more than it did. WHAT ARRIVED IN THE PACK decides, never the get — a container refusal is a
   * sentence, not an error. Does not travel; refuses outside 714 rather than guessing.
   *
   *   wants: [{ item, amount }]  ->  { ok, took: {item: n}, short: {item: n}, steps }
   */
  async hallWithdraw(wants = [], { stash = null, deposit = null, chestIdsAsOf = null } = {}) {
    const s = this.s, c = s.need();
    const nameOf = o => String(c.rsc?.get?.(o.nameRsc) ?? o.name ?? '').toLowerCase().trim();
    const same = (a, b) => norm(a) === norm(b) || String(a).toLowerCase() === String(b).toLowerCase();
    const packCount = async (item) => {
      await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
      await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
      return (c.inventory ?? []).filter(o => same(nameOf(o), item))
        .reduce((n, o) => n + (Number(o.amount) || 1), 0);
    };
    const roomNum = Number(s.world?.room?.num ?? NaN);   // the SESSION's world; `this.world` is undefined and read NaN on prod
    // A REFUSAL IS SHORT OF EVERYTHING IT WAS ASKED FOR. These two returned `short: {}`, which is
    // the shape of a draw that got all it wanted: on 2026-10-04 a mushroom courier walked to the hall,
    // its withdrawal refused, and the script logged `short {}` -- "nothing missing" -- beside a pack
    // that went 0 -> 0. Every want is short on a refusal, and `why` says which refusal it was.
    const allShort = () => Object.fromEntries((wants ?? []).map(w => [String(w.item ?? ''), Number(w.amount) || 0])
      .filter(([k, n]) => k && n > 0));
    const where0 = this.hallHere();
    if (!where0.ok) return { ok: false, why: where0.why, took: {}, short: allShort() };
    const hall = await this.reachHallChests().catch(e => ({ ok: false, why: e?.message ?? String(e) }));
    if (!hall.ok) return { ok: false, why: hall.why, steps: hall.steps, took: {}, short: allShort() };
    const chests = [...(c.room?.objects?.values?.() ?? [])].filter(o => /chest/i.test(nameOf(o)));
    // WALK TO THE CHEST, THEN SAY WHETHER A GET CAN REACH IT. UserGet (user.kod:3634) refuses past a
    // row + column distance of STOCKPILE_GET_REACH (7) with a sentence and nothing on the wire; UserPut has
    // no range at all. The walk's failure used to be swallowed and the gets went out anyway: in 714 on
    // 2026-12-25 six bodies stood in door 3's stub, 12+ squares from every chest, every get "refused"
    // (took 0) while their deposits kept working, which hid the cause for five hours. So the position is
    // re-read after the walk and a chest out of reach is not asked: { ok, distance, position }.
    const reachOf = (chest) => {
      const me = c.self;
      if (!me || !Number.isFinite(chest.row) || !Number.isFinite(chest.col) || !Number.isFinite(me.row) || !Number.isFinite(me.col))
        return { ok: true, distance: null, position: null };
      const distance = Math.abs(me.row - chest.row) + Math.abs(me.col - chest.col);
      return { ok: distance <= STOCKPILE_GET_REACH, distance, position: { row: me.row, col: me.col } };
    };
    const nearChest = async (chest) => {
      const me = c.self;
      if (me && Number.isFinite(chest.row) && Number.isFinite(chest.col)
          && Math.abs(me.row - chest.row) + Math.abs(me.col - chest.col) > STOCKPILE_WALK_WITHIN)
        await s.walkTo(chest.col, chest.row, { maxSteps: 40, hardCap: 50 }).catch(() => {});
      let reach = reachOf(chest);
      // A predicted position is exactly the kind that misses a refused walk: ask once before refusing.
      if (!reach.ok && typeof s.confirmPosition === 'function') {
        await Promise.resolve(s.confirmPosition()).catch(() => {});
        reach = reachOf(chest);
      }
      return reach;
    };
    const outOfReach = new Map();   // chest slot -> { distance, position }, for the reply
    const noteOutOfReach = (chest, reach) =>
      outOfReach.set(chestKey(chest) ?? `id:${chest.id}`, { distance: reach.distance, position: reach.position });
    // MAKE ROOM FIRST: STASH WHAT THE ERRAND DOES NOT NEED. An armorer arrives with a working pack,
    // and on the 2026-09-25 rehearsal one reached the chests with 126 bulk free — less than one
    // knight's shield. `stash` is a keep list (substrings); everything else that is not worn or
    // wielded goes into a chest before anything comes out. Measured by the pack, item by item.
    // `deposit` is the other direction of the same step: put THESE named things in (a prefarm run
    // bringing its gear home), rather than everything BUT a keep list.
    let stashed = 0;
    // `id:<n>` entries name ONE object by id; the rest are name substrings. By id because a revealed
    // permanent attribute often does not rename the item (magicsort's table: seven of twelve), so
    // depositing "long sword" by name would take the rider's ordinary long swords with it.
    // PART OF A STACK: "elderberry:150", "id:<n>:150" or {item|id, amount} put in only that many, as
    // one number-tagged BP_REQ_PUT that UserPut Splits (user.kod:3882) -- what the client's Put dialog
    // sends with a typed amount. Parsing and sizing are pure, in m59-hall-deposit.mjs.
    const depParsed = Array.isArray(deposit) && deposit.length ? parseDeposit(deposit) : null;
    const depEntries = depParsed?.entries ?? [];
    if (depParsed?.refused?.length) this.note('deposit entries refused', { refused: depParsed.refused });
    const dep = depParsed ? { has: o => !!depositEntryFor(depEntries, o, nameOf) } : null;
    const deposited = [];
    const unitsOf = (name) => (c.inventory ?? []).filter(x => nameOf(x) === name)
      .reduce((n, x) => n + (Number(x.amount) || 1), 0);
    if ((Array.isArray(stash) || dep) && chests.length) {
      await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
      await c.waitFor({ kinds: ['inventory', 'equipment'], timeoutMs: 3000 }).catch(() => {});
      // UNKNOWN IS NOT EMPTY. An unread use list defaulted to an empty set, which let the stash put
      // a WIELDED weapon in the chest — an armorer came home unarmed on the 2026-09-25 rehearsal.
      // Ask once more; if the server's use list is still unknown, stash nothing.
      let using = skills.equippedNow(c);
      if (!using) {
        await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
        await c.waitFor({ kinds: ['inventory', 'equipment'], timeoutMs: 4000 }).catch(() => {});
        using = skills.equippedNow(c);
      }
      if (!using) { this.note('stash refused: the use list is unknown', {}); }
      const keep = (stash ?? []).map(k => String(k).toLowerCase());
      const spare = !using ? [] : (c.inventory ?? []).filter(o => !using.has(o.id)
        && (dep ? dep.has(o) : !keep.some(k => nameOf(o).includes(k))));
      for (const chest of chests) {
        if (!spare.length) break;
        await nearChest(chest);
        for (const o0 of [...spare]) {
          const entry = dep ? depositEntryFor(depEntries, o0, nameOf) : null;
          if (dep && !entry) { spare.splice(spare.indexOf(o0), 1); continue; }   // its budget is spent
          if (entry && entry.remaining != null) {
            // A COUNTED PUT IS MEASURED IN UNITS, NOT BY THE ROW VANISHING: the stack stays in the
            // pack under the same id with fewer in it. Size it off the FRESH row, not the one read
            // before the previous put.
            // A REFUSED PUT IS RETRIED SMALLER IN THE SAME CHEST (2026-11-20, 713): a chest refuses a put
            // that does not fit WHOLE, so 206 sapphires were refused by all four chests while 20 went
            // straight in. Halve and retry (down to 1) before calling this chest full and trying the next.
            let cap = Infinity, halvings = 0, chestFull = false, entryDone = false;
            for (;;) {
              // A REFUSED SPLIT REJOINS THE PACK UNDER A NEW ID (713, 2026-11-20: sapphire #20480 -> #21036 after one
              // refused put), so the stack is found again by NAME; a retry by the old id addressed nothing and moved nothing.
              const o = (c.inventory ?? []).find(x => x.id === o0.id)
                ?? (c.inventory ?? []).find(x => nameOf(x) === nameOf(o0) && depositEntryFor(depEntries, x, nameOf) === entry);
              if (!o) { entryDone = true; break; }
              const put = depositPut(o, entry, cap);
              if (!put) { entryDone = true; break; }
              const name = nameOf(o), had = unitsOf(name);
              await s.pacer.submit('trade', () => c.put(put.spec, chest.id)).catch(() => {});
              await new Promise(r => setTimeout(r, 300));
              await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
              await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
              const moved = Math.max(0, Math.min(put.asked, had - unitsOf(name)));
              if (moved) {
                entry.remaining -= moved;
                stashed++;
                deposited.push({ name, amount: moved, ...(moved < put.asked ? { asked: put.asked } : {}) });
                this.tradeFact({ guild_deposited: [{ name, amount: moved }] });
                if (entry.remaining <= 0 || unitsOf(name) <= 0) { entryDone = true; break; }
                if (moved < put.asked) cap = Math.max(1, Math.floor(put.asked / 2));
                continue;
              }
              if (put.asked <= 1 || ++halvings > 10) { chestFull = true; break; }   // even one will not go in
              cap = Math.max(1, Math.floor(put.asked / 2));
            }
            if (chestFull) break;                  // this chest is full or refusing; try the next
            spare.splice(spare.indexOf(o0), 1);
            continue;
          }
          const o = o0;
          const before = (c.inventory ?? []).length;
          // A STACK NEEDS A SPEC — a bare id on a stack completes the handshake and moves
          // nothing (see the coop deposit below). The first stash went out with bare ids and
          // stashed none of the pork or reagents that were filling the packs.
          await s.pacer.submit('trade', () => c.put(dropSpecFor(o), chest.id)).catch(() => {});
          await new Promise(r => setTimeout(r, 300));
          await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
          await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
          if (!(c.inventory ?? []).some(x => x.id === o.id) || (c.inventory ?? []).length < before) {
            stashed++; spare.splice(spare.indexOf(o), 1);
            if (dep) deposited.push({ name: nameOf(o), amount: Number(o.amount) || 1 });
            this.tradeFact({ guild_deposited: [{ name: nameOf(o), amount: Number(o.amount) || 1 }] });
          } else break;                          // this chest is full or refusing; try the next
        }
      }
    }
    const took = {}, short = {}, diag = {};
    // TWO PASSES. Rehearsal 25's runner came back with 0 of elderberry, orc teeth, emeralds and purple
    // mushrooms while the chests held hundreds of each and its pack had room; the first pass's reads
    // and takes are now recorded per item (`diag`) and anything still short is asked for once more.
    // A want naming an OBJECT ({id} or "id:N") is drawn below by hallDrawIds, never by its name here.
    const byId = w => (w && typeof w === 'object' && w.id != null) || /^id:\d+$/i.test(String(w ?? ''));
    const nameWants = (wants ?? []).filter(w => !byId(w));
    const farSeen = new Set();   // item|chest already counted out of reach (the second pass asks again)
    for (let pass = 0; pass < 2; pass++)
    for (const w of nameWants) {
      if (pass === 1 && !(short[String(w.item ?? '')] > 0)) continue;
      const item = String(w.item ?? ''), want = Math.max(0, Number(w.amount) || 0);
      if (!item || !want) continue;
      const d = diag[item] ??= { chests_read: 0, chests_unread: 0, stacks_seen: 0, tries: 0, refused: 0 };
      const start = await packCount(item);
      let have = start;
      for (const chest of chests) {
        if (have - start >= want) break;
        // WITHIN SEVEN SQUARES OF THE CHEST. UserGet (user.kod:3576) measures the item's position —
        // the chest's, for an item inside one — and refuses past a row + column distance of 7 in
        // silence. The passage leaves us where the chest SECTION begins, not beside each chest; on
        // the 2026-09-25 rehearsal an armorer with room for four chain armours took none.
        const reach = await nearChest(chest);
        if (!reach.ok) {
          // NOT ASKED, AND NOT COUNTED AS A REFUSAL: the chest is out of a get's reach.
          const farKey = `${item}|${chestKey(chest) ?? chest.id}`;
          if (!farSeen.has(farKey)) { farSeen.add(farKey); d.chests_out_of_reach = (d.chests_out_of_reach ?? 0) + 1; }
          d.distance = reach.distance; d.position = reach.position;
          noteOutOfReach(chest, reach);
          continue;
        }
        const since = c.evSeq;
        await s.pacer.submit('read', () => c.contents(chest.id)).catch(() => {});
        const reply = await c.waitFor({ since, kinds: ['container', 'message'], timeoutMs: 5000 }).catch(() => null);
        const box = (reply?.events ?? []).find(e => e.kind === 'container');
        if (box) d.chests_read++; else d.chests_unread++;
        // BY NAME, BUT NOT BLIND TO THE GRADE. A by-name draw of a weapon or a wearable takes only
        // its class's plain grade unless the want asks for magic (`magic: true` / `grades`): the chest
        // says which short sword is the unidentified one, and that is the one that wields itself
        // (hall 714, 2026-11-19). Cursed is never taken. drawGradeAllows, m59-items.mjs.
        const gear = isGearName(item);
        const named = (box?.items ?? []).filter(o => same(o.name ?? nameOf(o), item));
        const stacks = named.filter(o => {
          const v = drawGradeAllows(gradedRow(o), w, { gear });
          if (!v.ok) { (d.left_by_grade ??= {})[gradeOf(o)] = (d.left_by_grade[gradeOf(o)] ?? 0) + 1; }
          return v.ok;
        }).sort((a, b) => (Number(b.amount) || 1) - (Number(a.amount) || 1));
        for (const st of stacks) {
          if (have - start >= want) break;
          // TAKE WHAT IS WANTED, NOT THE WHOLE STACK. REQ_GET_FROM_CONTAINER carries an amount
          // (user.kod:977 -> UserGet #number), so forty teeth come out of a 162-stack as forty.
          // A whole-stack REQ_GET was refused as too heavy on the 2026-09-25 rehearsal: 0 of 40
          // teeth, 15 of 120 elderberry, with the stacks sitting in the chest.
          d.stacks_seen++;
          const n = Math.min(want - (have - start), Number(st.amount) || 1);
          const spec = dropSpecFor(st, Number(st.amount) >= 1 ? n : null);
          await s.pacer.submit('trade', () => (typeof c.getFromContainer === 'function'
            ? c.getFromContainer(spec) : c.get(st.id))).catch(() => {});
          await new Promise(r => setTimeout(r, 400));
          d.tries++;
          const now = await packCount(item);
          if (now <= have) d.refused++;
          // Refused — usually too heavy for what the pack has left. A SMALLER stack may still fit, so
          // try the next one rather than giving up on the chest (stacks are largest first).
          if (now <= have) continue;
          have = now;
        }
      }
      took[item] = (pass === 1 ? (took[item] ?? 0) : 0) + (have - start);
      const still = want - (pass === 1 ? took[item] : have - start);
      if (still > 0) short[item] = still; else delete short[item];
    }
    // THE OBJECTS ASKED FOR BY ID: read fresh in this call, checked against the save clock, and the
    // piece that arrives judged by name and grade. `chest_ids_as_of` is the stamp of the read the
    // caller chose the ids from (this call's own `contents` reply).
    const idWants = (wants ?? []).filter(byId).map(w => (typeof w === 'object' ? w : { id: Number(/^id:(\d+)$/i.exec(String(w))[1]) }));
    const ids = idWants.length
      ? await this.hallDrawIds(idWants, chests, { asOf: chestIdsAsOf, nearChest, nameOf, same })
      : null;
    // AND WRITE EVERY CHEST DOWN, ONCE, AFTER EVERYTHING ELSE HAS MOVED. The draws above read the
    // chests they took from and kept nothing; a hall visit is the only moment a chest can be read at
    // all (nothing is pushed), so every chest visible here is read back and filed under THIS hall's
    // room number -- `chests/713/<square>.json` for an ally's hall, the flat layout for 714. So a call
    // with `wants: []` and no stash or deposit is a pure "read and record this hall's chests" errand.
    // Never allowed to fail the run: refreshChestCache notes and returns null on any refusal.
    const recorded = [];
    // THE READING ITSELF, WITH ITS IDS, GOES BACK TO THE CALLER -- stamped. The cache keeps names and
    // grades and no object ids (they are handles, renumbered by every save); this reply is the one place
    // a caller can pick an id from, and `chest_ids_as_of` (taken BEFORE the first read) is what a later
    // id draw is checked against: any save that begins after it voids every id in `contents`.
    const contents = [];
    const chestIdsAsOfOut = idsStamp(c);
    if (chests.length) {
      const store = new StorageCache();
      for (const chest of chests) {
        const slot = chestKey(chest);
        if (!slot) continue;
        await nearChest(chest);
        const items = await this.refreshChestCache(chest, slot, { store, why: 'hall run' });
        if (items) { recorded.push(slot); contents.push({ slot, chest_id: chest.id, items }); }
      }
    }
    // OUT OF REACH SAYS SO, in the reply's `why`, rather than as `refused` counts nobody reads: "not
    // within 7 of any chest (body r7c5)" is the whole diagnosis of the 2026-12-25 door-3 jam.
    for (const x of ids?.chests_out_of_reach ?? []) if (x.slot && !outOfReach.has(x.slot)) outOfReach.set(x.slot, { distance: x.distance, position: x.position });
    const far = [...outOfReach].map(([slot, v]) => ({ slot, distance: v.distance }));
    const body = c.self && Number.isFinite(c.self.row) ? `r${c.self.row}c${c.self.col}` : 'position unknown';
    const anyShort = Object.keys(short).length > 0 || (ids?.short_ids?.length ?? 0) > 0;
    const noneInReach = far.length > 0 && far.length >= chests.length;
    const reachWhy = !far.length ? null
      : noneInReach ? `not within ${STOCKPILE_GET_REACH} of any chest (body ${body}; nearest ${Math.min(...far.map(f => f.distance))} squares)`
      : `${far.length} of ${chests.length} chest(s) out of a get's reach from ${body}: ` +
        far.map(f => `${f.slot} at ${f.distance}`).join(', ');
    const drewNothing = !Object.values(took).some(n => n > 0) && !(ids?.took_ids?.length);
    const reachReply = far.length ? { chests_out_of_reach: far, position: c.self ? { row: c.self.row, col: c.self.col } : null,
                                      ...(anyShort ? { why: reachWhy } : {}) } : {};
    this.note('hall withdrawal for an errand', { took, short, stashed, diag, recorded, ...(far.length ? { chests_out_of_reach: far, why: reachWhy } : {}), ...(ids ? { ids: { took: ids.took_ids.length, short: ids.short_ids.length, refused: ids.refused_ids.length, returned: ids.returned_ids.length, stopped: ids.stopped } } : {}) });
    // WHAT CAME OUT OF THE CHESTS, into an open town trip's book like any other trade.
    const drawn = Object.entries(took).filter(([, n]) => n > 0).map(([name, amount]) => ({ name, amount }));
    for (const t of ids?.took_ids ?? []) drawn.push({ name: t.name, amount: t.amount ?? 1 });
    if (drawn.length) this.tradeFact({ withdrawn: drawn });
    const depShort = depositShort(depEntries);
    const depositReply = depParsed ? { deposited,
      ...(Object.keys(depShort).length ? { deposit_short: depShort } : {}),
      ...(depParsed.refused.length ? { deposit_refused: depParsed.refused } : {}) } : {};
    return { ok: !(noneInReach && anyShort && drewNothing), took, short, stashed, chests: chests.length, recorded, diag, ...depositReply,
             ...(ids ?? {}), ...reachReply, contents,
             chest_ids_as_of: idsStillCurrent(c, chestIdsAsOfOut) ? chestIdsAsOfOut : { ...chestIdsAsOfOut, saving: true, void: 'a save began during the read' } };
  }

  /**
   * TAKE EXACTLY THESE OBJECTS, BY ID, OUT OF WHICHEVER CHEST HOLDS THEM. `idWants`:
   * [{id, item?, grade?, grades?, magic?, amount?}]. A by-name draw of "short sword" takes whichever
   * short sword the chest lists first, and on 2026-11-19 that was the unidentified, cursed one. An id
   * names one object -- until the next server save renumbers everything (CLAUDE.md "AN OBJECT ID IS A
   * TEMPORARY HANDLE"), and within hours a recycled id can name something else entirely. So three rules,
   * each a refusal rather than a guess:
   *
   *   1. THE CALLER'S READ MUST STILL BE CURRENT. `asOf` is the `chest_ids_as_of` stamp of the reply the
   *      ids came from; if a save has begun since (or was running then), nothing is drawn and the reply
   *      says `chest_ids_stale: true` -- re-read the chests and re-select by name and grade. Each chest is
   *      read again here too, and a save between that read and the get stops the draw.
   *   2. THE OBJECT IN THE CHEST MUST BE WHAT WAS ASKED FOR: its name (when `item` is given) and its grade
   *      (`grade`, exactly; otherwise drawGradeAllows' by-name rule, so gear defaults to its plain grade).
   *   3. THE PIECE THAT ARRIVES IS JUDGED, by id, NAME and GRADE in the pack. Anything else that arrived
   *      -- a different object, a different grade -- is put straight back into the same chest and the
   *      draw STOPS (`stopped` says why): a lap that drew the wrong thing once does not draw again.
   *
   * Returns { took_ids: [{id, name, grade, slot}], short_ids: [{id, why}], refused_ids: [{id, why}],
   *           returned_ids: [{id, name, grade, why}], stopped: null | why, chest_ids_stale }.
   */
  async hallDrawIds(idWants, chests, { asOf = null, nearChest = async () => {}, nameOf, same } = {}) {
    const s = this.s, c = s.need();
    const out = { took_ids: [], short_ids: [], refused_ids: [], returned_ids: [], stopped: null, chest_ids_stale: false };
    const pending = new Map(idWants.filter(w => Number(w.id) > 0).map(w => [Number(w.id), w]));
    for (const w of idWants) if (!(Number(w.id) > 0)) out.refused_ids.push({ id: w.id ?? null, why: 'not an object id' });
    if (!pending.size) return out;
    if (!idsStillCurrent(c, asOf)) {
      out.chest_ids_stale = true;
      out.stopped = asOf ? 'a server save has begun since the chest read these ids came from (every save renumbers ' +
                           'every object): re-read the chests and re-select by name and grade'
                         : 'no chest_ids_as_of stamp: an id draw needs the stamp of the chest read the ids came from';
      for (const id of pending.keys()) out.short_ids.push({ id, why: out.stopped });
      return out;
    }
    const readPack = async () => {
      await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
      await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
      return (c.inventory ?? []).map(x => gradedRow({ id: x.id, name: nameOf(x), amount: x.amount, rarity: x.rarity, iconRsc: x.iconRsc, flags: x.flags }));
    };
    const putBack = async (row, chest, why) => {
      const raw = (c.inventory ?? []).find(x => Number(x.id) === Number(row.id));
      if (raw) {
        await s.pacer.submit('trade', () => c.put(dropSpecFor(raw), chest.id)).catch(() => {});
        await new Promise(r => setTimeout(r, 300));
      }
      const still = (await readPack()).some(x => Number(x.id) === Number(row.id));
      out.returned_ids.push({ id: row.id, name: row.name, grade: gradeOf(row), why, put_back: !still });
    };
    for (const chest of chests) {
      if (!pending.size || out.stopped) break;
      // OUT OF A GET'S REACH (row + col > 7, UserGet): not read for ids and not asked. What stays pending
      // is reported short below with the distance, not as a refused get.
      const reach = await nearChest(chest);
      if (reach && reach.ok === false) {
        (out.chests_out_of_reach ??= []).push({ slot: chestKey(chest), distance: reach.distance, position: reach.position });
        continue;
      }
      const since = c.evSeq;
      await s.pacer.submit('read', () => c.contents(chest.id)).catch(() => {});
      const reply = await c.waitFor({ since, kinds: ['container', 'message'], timeoutMs: 5000 }).catch(() => null);
      const box = (reply?.events ?? []).find(e => e.kind === 'container' && e.id === chest.id)
               ?? (reply?.events ?? []).find(e => e.kind === 'container');
      if (!box) continue;
      const stamp = idsStamp(c);
      for (const o of box.items ?? []) {
        if (out.stopped) break;
        const w = pending.get(Number(o.id));
        if (!w) continue;
        pending.delete(Number(o.id));
        const row = gradedRow(o);
        const wantName = w.item ?? w.name ?? null;
        if (wantName && !same(row.name, wantName)) {
          out.refused_ids.push({ id: row.id, why: `id ${row.id} names "${row.name}" in the chest now, not "${wantName}" (a renumbered or recycled handle)` });
          continue;
        }
        const g = gradeOf(row);
        const allow = w.grade != null
          ? (g === String(w.grade).toLowerCase() && g !== 'cursed'
             ? { ok: true } : { ok: false, why: `graded ${g} in the chest, asked for ${w.grade}` })
          : drawGradeAllows(row, w, { gear: isGearName(row.name) });
        if (!allow.ok) { out.refused_ids.push({ id: row.id, name: row.name, grade: g, why: allow.why }); continue; }
        const before = await readPack();
        const had = new Set(before.map(x => Number(x.id)));
        // The last moment before the get: a save that has begun since this chest was read voids the id.
        if (!idsStillCurrent(c, stamp)) {
          out.chest_ids_stale = true;
          out.stopped = 'a server save began between the chest read and the get: nothing more is drawn by id this visit';
          out.short_ids.push({ id: row.id, why: out.stopped });
          break;
        }
        const n = Number(o.amount) >= 1 ? Math.min(Number(o.amount), Number(w.amount) > 0 ? Number(w.amount) : Number(o.amount)) : null;
        await s.pacer.submit('trade', () => (typeof c.getFromContainer === 'function'
          ? c.getFromContainer(dropSpecFor(o, n)) : c.get(o.id))).catch(() => {});
        await new Promise(r => setTimeout(r, 400));
        const after = await readPack();
        const fresh = after.filter(x => !had.has(Number(x.id)));
        const current = idsStillCurrent(c, stamp);
        const mine = current ? fresh.filter(x => Number(x.id) === Number(row.id)) : [];
        const stray = current ? fresh.filter(x => Number(x.id) !== Number(row.id)) : fresh;
        // WHAT ARRIVED, judged by NAME and GRADE as well as id: a recycled id can name a different object.
        const good = mine.find(x => same(x.name, row.name) && gradeOf(x) === g) ?? null;
        const wrong = [...mine.filter(x => x !== good), ...stray];
        if (!current) out.chest_ids_stale = true;
        if (wrong.length || (!good && !current && fresh.length)) {
          for (const x of wrong) await putBack(x, chest, `arrived as "${x.name}" graded ${gradeOf(x)} for a draw of #${row.id} "${row.name}" graded ${g}`);
          out.stopped = `the draw of #${row.id} ${row.name} (${g}) brought back ${wrong.map(x => `#${x.id} ${x.name} (${gradeOf(x)})`).join(', ')}: put back, and the draw stops`;
          if (!good) out.short_ids.push({ id: row.id, why: out.stopped });
        }
        if (good) out.took_ids.push({ id: row.id, name: good.name, grade: gradeOf(good), slot: chestKey(chest), amount: Number(good.amount) || 1 });
        else if (!out.stopped) out.short_ids.push({ id: row.id, why: 'the get moved nothing into the pack (too heavy, too far, or refused)' });
        if (!current && !out.stopped) out.stopped = 'a server save began during the get: nothing more is drawn by id this visit';
      }
    }
    const farWhy = out.chests_out_of_reach?.length
      ? `not in any chest read in this visit; ${out.chests_out_of_reach.length} chest(s) were out of a get's reach ` +
        `(${out.chests_out_of_reach.map(x => `${x.slot} at ${x.distance}`).join(', ')}; a get reaches ${STOCKPILE_GET_REACH})` : null;
    for (const id of pending.keys())
      out.short_ids.push({ id, why: out.stopped ?? farWhy ?? 'not in any chest read in this visit (taken already, or an id from before a save)' });
    return out;
  }

  /**
   * MOVE STOCK FROM ONE NAMED GUILD CHEST TO ANOTHER, through this pack. `moves`:
   * [{item, amount, from: 'r18c6', to: 'r18c2'}] — chests are named by their square (m59-storage
   * chestKey), never a number. The take is from `from` only and the put into `to` only, so a chest's
   * overstock can be rebalanced into one with room (operator, 2026-09-28: "Over stocking the unfull
   * chests also works, particularly for items of value"). hall_withdraw cannot do this: it takes
   * from whichever chest it reaches first.
   *
   * Only what this call took is put back down: the character's own stock of the same item stays in
   * its pack. A put the destination refuses (full, storebox.kod ReqNewHold) goes back into `from`,
   * so nothing is left carried; whatever still cannot be put back is reported `carried`.
   */
  async hallMove(moves = []) {
    const s = this.s, c = s.need();
    const nameOf = o => String(c.rsc?.get?.(o.nameRsc) ?? o.name ?? '').toLowerCase().trim();
    const same = (a, b) => norm(a) === norm(b) || String(a).toLowerCase() === String(b).toLowerCase();
    const packCount = async (item) => {
      await s.pacer.submit('read', () => c.requestInventory()).catch(() => {});
      await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 }).catch(() => {});
      return (c.inventory ?? []).filter(o => same(nameOf(o), item)).reduce((n, o) => n + (Number(o.amount) || 1), 0);
    };
    const roomNum = Number(s.world?.room?.num ?? NaN);
    const where0 = this.hallHere();
    if (!where0.ok) return { ok: false, why: where0.why, moves: [] };
    const hall = await this.reachHallChests().catch(e => ({ ok: false, why: e?.message ?? String(e) }));
    if (!hall.ok) return { ok: false, why: hall.why, moves: [] };
    const chests = [...(c.room?.objects?.values?.() ?? [])].filter(o => /chest/i.test(nameOf(o)));
    const bySquare = new Map(chests.map(ch => [chestKey(ch), ch]));
    const nearChest = async (chest) => {
      const me = c.self;
      if (me && Number.isFinite(chest.row) && Number.isFinite(chest.col)
          && Math.abs(me.row - chest.row) + Math.abs(me.col - chest.col) > 5)
        await s.walkTo(chest.col, chest.row, { maxSteps: 40, hardCap: 50 }).catch(() => {});
    };
    const putBack = async (item, n, chest) => {
      let left = n;
      await nearChest(chest);
      for (const o of [...(c.inventory ?? [])].filter(x => same(nameOf(x), item))) {
        if (left <= 0) break;
        const k = Number(o.amount) >= 1 ? Math.min(left, Number(o.amount)) : 1;
        const before = await packCount(item);
        await s.pacer.submit('trade', () => c.put(dropSpecFor(o, Number(o.amount) >= 1 ? k : null), chest.id)).catch(() => {});
        await new Promise(r => setTimeout(r, 300));
        left -= Math.max(0, before - await packCount(item));
      }
      return n - left;
    };
    const out = [];
    for (const m of moves) {
      const item = String(m.item ?? ''), want = Math.max(0, Number(m.amount) || 0);
      const from = bySquare.get(String(m.from)), to = bySquare.get(String(m.to));
      if (!item || !want || !from || !to || from === to) { out.push({ ...m, moved: 0, why: !from || !to ? 'chest not in this hall' : 'nothing to move' }); continue; }
      const start = await packCount(item);
      await nearChest(from);
      const since = c.evSeq;
      await s.pacer.submit('read', () => c.contents(from.id)).catch(() => {});
      const reply = await c.waitFor({ since, kinds: ['container', 'message'], timeoutMs: 5000 }).catch(() => null);
      const box = (reply?.events ?? []).find(e => e.kind === 'container');
      const stacks = (box?.items ?? []).filter(o => same(o.name ?? nameOf(o), item)).sort((a, b) => (Number(b.amount) || 1) - (Number(a.amount) || 1));
      let have = start;
      for (const st of stacks) {
        if (have - start >= want) break;
        const n = Math.min(want - (have - start), Number(st.amount) || 1);
        await s.pacer.submit('trade', () => (typeof c.getFromContainer === 'function' ? c.getFromContainer(dropSpecFor(st, Number(st.amount) >= 1 ? n : null)) : c.get(st.id))).catch(() => {});
        await new Promise(r => setTimeout(r, 400));
        have = Math.max(have, await packCount(item));
      }
      const took = have - start;
      const put = took ? await putBack(item, took, to) : 0;
      const returned = took - put ? await putBack(item, took - put, from) : 0;
      out.push({ item, from: m.from, to: m.to, asked: want, took, moved: put, returned, carried: took - put - returned,
                 ...(took < want ? { short: want - took } : {}), ...(put < took ? { refused_by: m.to } : {}) });
    }
    this.note('hall move', { moves: out });
    return { ok: true, moves: out };
  }
  // @end 1
}
