// THE HUNT'S SETUP: fight floor, loadout, hunt area and priority, and the farm-strategy binding.
//
// PART OF THE KEEPER. These are methods of `Autopilot` (tools/m59-autopilot.mjs), moved here
// verbatim so the keeper reads as a set of faculties instead of one 33,000-line class. They are
// installed onto Autopilot.prototype by `installParts` (tools/autopilot/parts.mjs) right after
// the class is defined, so `this` is the keeper exactly as before. Do not import this file
// directly: import tools/m59-autopilot.mjs, which loads it. `autopilotSource()`
// (tools/autopilot/source.mjs) rebuilds the original single-file text for source-shape tests;
// the `@part` markers are what it splices on.
//
// 38 methods: wantedFightFloor, fightFloor, declareInterest, loadout, packAsItems,
//   bannedWeaponsNow, huntsTrolls, bareHandedByTraining, touchSpellNow, huntAreaHere,
//   nearestHuntAreaSquare, huntPriorityOrder, huntPriorityStatus, gangUpPlayersHere, gangUpVerdict,
//   gangUpBars, gangUpLapsedPull, gangUpFilter, gangUpStatus, patrolHere, patrolEngageFilter,
//   patrolWalk, patrolStatus, applyFarmStrategy, secondWindFarming,
//   overmatch, overmatchPvp, overmatchVigor, overmatchVigorRest, overmatchRested, overmatchSpentWait,
//   farmStrategyHook, farmStrategyStatus, policyForOrders, farmStrategyPushEcho,
//   farmStrategyGate, farmStrategyFarming, rereadWeapons
import { spellCost } from '../m59-deskpractice.mjs';
import { gangUpQuorum, gangUpRuleFor } from '../m59-gang-up.mjs';
import { closeIfRecovered, readSession } from '../m59-healing-session.mjs';
import { huntPriorityProblems, orderByHuntPriority, priorityRankOf } from '../m59-hunt-priority.mjs';
import { recordEvent } from '../m59-ledger.mjs';
import { loadoutFor, wantsOf } from '../m59-loadout.mjs';
import { OF } from '../m59-parse.mjs';
import { engageFilter, normPatrol, patrolNext, patrolState, replayOnMover } from '../m59-patrol-farm.mjs';
import * as party from '../m59-party.mjs';
import { SHORTFALL_TTL_MS, shortfallTargets } from '../m59-sharing.mjs';
import * as skills from '../m59-skills.mjs';
import { FarmStrategyEngine } from '../m59-strategy-engine.mjs';
import { touchSpellSpec } from '../m59-touchspell.mjs';
import { MIN_FIGHT_VIGOR, ORDINARY_VIGOR_FLOOR, pct, reachableFightFloor, reagentTargetFor, REST_VIGOR_CAP, restVigorCapOf, SPAWN_FILE, STARVED_FIGHT_VIGOR, STRATEGIES, VIGOR_CAP } from '../m59-autopilot.mjs';
import { OVERMATCH_VIGOR_MARGIN, overmatchVerdict } from '../m59-overmatch.mjs';
import { poisonersAmong } from '../m59-poison.mjs';
import { secondWindVerdict } from '../m59-second-wind.mjs';
import { loadSpawns } from '../m59-spawns.mjs';

// The faculties whose lease means the farm is not this keeper's to pace (the same list farmVigorWorkReady asks about).
const OVERMATCH_FACULTIES = Object.freeze(['work', 'movement', 'survival', 'recovery', 'combat']);
// How long after a player last hit this character the ordinary lines stay in force. A person is not in the spawn table.
const OVERMATCH_PVP_QUIET_MS = 5 * 60_000;

export class HuntSetupPart {
  // @part 1

  // HOW MUCH HEALTH IS ACTUALLY SAFE, derived rather than guessed.
  //
  // A lawful hit is capped at (base_max_health + 2) / 3 (player.kod:4612), so a
  // single blow can take A THIRD of a 25-health character's bar. Breaking off is not
  // instant either — the withdraw walk is a round or two during which it keeps
  // swinging.
  //
  // A flat "flee at 40%" ignores all three. Forty percent of 25 is ten health, which
  // is one hit plus change: Isolde was killed by a BABY SPIDER while nominally
  // obeying that threshold. Three hits of margin is the number that actually
  // survives, and before 30 it should never be tested at all — every death costs a
  // point of max health permanently, which is the very thing being farmed.
  // PROVISIONING: A ZONE AND A CYCLE, NOT A THRESHOLD.
  //
  // The old rule was one number — top up if below it, then fight regardless. That is
  // not how the mechanic rewards you. Three facts from the kod set the shape:
  //
  //   the stomach caps at 100 and drains 0.12 a second, so a full one takes 13.9
  //     minutes to clear (player.kod:45-51, 1347, 5703)
  //   eating converts nutrition to vigor by removing exertion (player.kod:5738)
  //   "Need empty stomach to get vigor boost from food" — the kod's own note
  //
  // So vigor is not a tap you open when low. Stomach room is the scarce resource,
  // and it refills on a clock you cannot hurry. Eating at 199 vigor wastes the room;
  // arriving at a fight with a full stomach means no top-ups for a quarter of an hour.
  //
  // What a player does, and what this now does:
  //
  //   CLIMB    eat what fits, wait for room, eat again, until vigor reaches the
  //            ceiling. The waiting is not idleness — it is the digestion clock.
  //   TOP OFF  at the ceiling, wait until there is room for one more meal before
  //            setting out, so the fighting stretch can be fed as it goes.
  //   FIGHT    eat opportunistically whenever there is room and vigor is off the
  //            ceiling. This never blocks the fight.
  //   FALL     when vigor drops through the FLOOR and the stomach is too full to do
  //            anything about it, stop and climb again.
  //
  // The floor and ceiling are what give it hysteresis. A single threshold makes the
  // character oscillate across one number, which is the thrashing this replaces.
  //
  // Returns true if the caller should NOT start a fight this pass.
  // THE ONE PLACE THAT DECIDES HOW TIRED IS TOO TIRED, because there used to be two
  // and they disagreed. provision() climbed to vigorFloor while the fight gate let the
  // character swing at fightAboveVigor, so `wellfed` ate its way to 120 and then
  // engaged at 70 anyway, and the whole strategy comparison was measuring nothing.
  // The floor this character WANTS, before an empty larder or poor farming lowers it.
  wantedFightFloor(plan = STRATEGIES[this.policy.strategy] || {}) {
    const p = this.policy;
    // fightAboveVigor was the old single knob; it still works, as the floor.
    return Math.max(MIN_FIGHT_VIGOR,
      p.vigorFloor ?? plan.vigorFloor ?? p.fightAboveVigor ?? plan.fightAboveVigor ?? 0);
  }

  // This character's resting ceiling (Second Wind included), as a fraction of the bar. See restVigorCapOf.
  restVigorCap() { return restVigorCapOf(this.s?.client?.vitals?.()); }

  // SECOND WIND FARMING (m59-second-wind.mjs): against prey far smaller than us, the skill is the larder. The verdict for
  // this room, recomputed at most every 30 s or on a room change. Read by fightFloor (0 while active) and provision
  // (no meals while active, unless `eat`). Survival, health resting and the meal before a journey are untouched.
  secondWindFarming() {
    const c = this.s?.client, room = this.s?.world?.room?.num ?? null, now = Date.now();
    const memo = this._secondWind;
    // 'auto' with no ratio of its own asks the overmatch predicate, which is live (a stronger creature walking in turns
    // it off at once), so the memo is good only while that answer has not moved.
    let overmatch = null;
    try { overmatch = this.overmatch?.() ?? null; } catch { overmatch = null; }
    const om = !!overmatch?.active;
    if (memo && memo.room === room && memo.policy === this.policy?.secondWindFarming && memo.om === om && now - memo.at < 30_000) return memo.verdict;
    const named = (c?.skills ?? []).some(s => /^second wind$/i.test(String(c?.rsc?.get?.(s?.nameRsc) ?? s?.name ?? '').trim()));
    const ability = c?.abilityOf?.('second wind');
    const knows = Number.isFinite(ability) ? ability > 0 : named;
    let preyLevels = [];
    try {
      const table = loadSpawns(SPAWN_FILE)?.rooms?.[String(room)] ?? [];
      preyLevels = table.filter(x => x?.huntable).map(x => x.level);
    } catch { preyLevels = []; }
    const verdict = { ...secondWindVerdict({ policy: this.policy?.secondWindFarming, farming: this.mode === 'farm',
      knows, maxHealth: c?.vitals?.()?.health?.max, preyLevels, overmatch }), ability: Number.isFinite(ability) ? ability : null };
    if (verdict.active && !memo?.verdict?.active)
      this.note('second wind farming: no meals, no vigor floor', { ...verdict,
        how: 'fights down to the trigger at 25 vigor; the skill refills 40 + stamina/2 + ability and rolls to improve' });
    this._secondWind = { room, policy: this.policy?.secondWindFarming, om, at: now, verdict };
    return verdict;
  }

  // OVERMATCH (m59-overmatch.mjs): IS THIS FARMER FAR STRONGER THAN EVERYTHING THAT CAN STAND IN ITS ROOM? The one
  // predicate the combat wall (holdWorthwhile), the health lines (safety, healthLines), the rest gate (passFleeAndRest),
  // the fight floor and Second Wind farming all ask, so none of them can answer it differently from another.
  //
  // LIVE, NOT MEMOISED: a stronger creature walking into view, a player's blow, a journey starting or a lease landing
  // turns it off on the very next question, and the 1-second ladder asks through safety(). The spawn table is read once
  // per process (loadSpawns) and a creature's level once per name, so asking costs one walk over the room's objects.
  //
  // OFF WHILE THE BODY IS NOT THE FARM'S: a journey keeps its own lines (travel_guard, travelHoldBelow), an errand and a
  // lease are somebody else's pacing, death recovery rests to whole, poison shelters in place, and a person is not in
  // the spawn table.
  overmatch() {
    const s = this.s, c = s?.client, policy = this.policy ?? {};
    const farming = this.mode === 'farm' && !!policy.hunt && policy.neverAttack !== true;
    const input = { policy: policy.overmatch, farming };
    // BETWEEN CONNECTIONS THERE IS NO ANSWER, AND THAT IS NOT AN EDGE. A play-dead logoff takes the client away for a
    // dozen seconds; the lines a body had going down are not the news, so nothing is journalled and the edge memory
    // is left as it was. The verdict itself is still the honest one for the moment: off, for want of a body to read.
    if (farming && !c) return overmatchVerdict({ ...input, held: 'no connection to the game at this moment' });
    const room = s?.world?.room?.num ?? null;
    if (farming && c) {
      if (this.stopping) input.held = 'the keeper is stopping';
      else if (this.inert) input.held = this.inert.travelling ? 'travelling: a journey keeps its own lines'
                                                               : 'on an errand: the keeper is inert';
      else if (this.suspendedJourney) input.held = 'a suspended journey is waiting to resume';
      else if (typeof this.facultyHeld === 'function') {
        const leased = OVERMATCH_FACULTIES.find(f => this.facultyHeld(f));
        if (leased) input.held = `the ${leased} faculty is held by ${this.facultyOwner?.(leased) ?? 'another owner'}`;
      }
      input.maxHealth = c.vitals?.()?.health?.max ?? null;
      input.recovering = !!this.recoverUntilWhole;
      // Poison and disease have their own rule (shelter in place until it ends, then heal): the same enchantments
      // farmVigorWorkReady and the poison rung read.
      let ailments = [];
      try { ailments = c.ailments?.() ?? []; } catch { ailments = []; }
      input.ailing = ailments.length ? [...new Set(ailments.map(a => String(a?.name ?? a ?? 'ailing').trim().toLowerCase()))].join(' and ') : null;
      // AND A POISON STILL TICKING AFTER ITS ICON WENT (m59-poison.mjs PoisonWatch). Waldorf (t4), 2026-11-19: the first of
      // two stacked poisons ended at 10/146, the ailment list emptied, and this verdict turned ON again at 7% health while
      // the second stack still drained -- "rest below 34%, break off below 25%" for a body one blow from death.
      if (!input.ailing && s?.poisonWatch?.ticking?.(Date.now(), false)) input.ailing = 'poison still ticking after its icon went';
      input.pvp = this.overmatchPvp();
      let spawns = null;
      try { spawns = loadSpawns(SPAWN_FILE); } catch { spawns = null; }
      const table = room == null ? null : spawns?.rooms?.[String(room)];
      // EVERY row, huntable or not: what can stand in the room, not what these orders hunt. A row with no level is a
      // townsperson the room creates (a priestess in the Badlands) unless the table says it is huntable or generated,
      // and then it is something that can stand here whose strength nobody knows.
      const levelled = x => Number.isFinite(Number(x?.level)) && Number(x.level) > 0;
      input.roomLevels = Array.isArray(table) ? table.filter(levelled).map(x => Number(x.level)) : null;
      input.roomUnknown = Array.isArray(table)
        ? table.filter(x => !levelled(x) && (x?.huntable || (x?.how && x.how !== 'create'))).map(x => String(x?.creature ?? 'unnamed'))
        : [];
      if (this._overmatchLevels?.of !== (spawns?.creatures ?? null))
        this._overmatchLevels = { of: spawns?.creatures ?? null, by: new Map() };
      const known = this._overmatchLevels.by;
      const visibleLevels = [], visibleUnknown = [];
      for (const o of c.room?.objects?.values?.() ?? []) {
        if (o.id === c.selfId || !(o.flags & OF.ATTACKABLE) || (o.flags & OF.PLAYER)) continue;
        const name = String(c.rsc?.get?.(o.nameRsc) ?? o.name ?? '').toLowerCase();
        if (!known.has(name)) known.set(name, name ? this.creatureLevel(name) : null);
        const level = known.get(name);
        if (Number.isFinite(level) && level > 0) visibleLevels.push(level);
        else visibleUnknown.push(name || 'an unnamed creature');
      }
      input.visibleLevels = visibleLevels;
      input.visibleUnknown = visibleUnknown;
      // Reported, never a reason to be off (m59-overmatch.mjs: a room whose spawns poison).
      input.poisoners = poisonersAmong(Array.isArray(table) ? table.map(x => x?.creature) : []);
    }
    const verdict = overmatchVerdict(input);
    // ONE NOTE ON EACH EDGE, never one a pass: this is asked dozens of times a second.
    const was = this._overmatchWas;
    if ((was?.active ?? false) !== verdict.active) {
      if (verdict.active)
        this.note('overmatch on: fighting in the open, resting only when badly hurt', { ...verdict,
          how: `no wall for a fight; rest below ${Math.round(verdict.rest_below * 100)}% and up again at ` +
               `${Math.round(verdict.resume_above * 100)}%; break off below ${Math.round(verdict.flee_below * 100)}%; ` +
               'vigor is a reason to sit only when spent' });
      else
        this.note('overmatch off: back to the ordinary lines and walls', { ...verdict, was: was?.why ?? null });
    }
    this._overmatchWas = { active: verdict.active, why: verdict.why };
    // FOR THE POST-MORTEM (death.mjs): the last moment the verdict was on, and the lines it gave. A death record is
    // written from the Underworld, where the verdict is off and safety() answers the ordinary flee line.
    if (verdict.active)
      this.overmatchLast = { at: Date.now(), room, ratio: verdict.ratio, prey_level: verdict.prey_level,
                             rest_below: verdict.rest_below, flee_below: verdict.flee_below };
    return verdict;
  }

  // What makes this a player-versus-player moment, or null. The same three records the PvP paths already keep: an
  // active PvP combat order, a player's blow on this character (pvp-response's `playerAttacks`), and the return delay
  // after a death to a player (pvp-return).
  overmatchPvp() {
    if (this.s?.combat?.active?.pvp) return 'a player-versus-player combat order is active';
    const last = this.playerAttacks?.length ? this.playerAttacks[this.playerAttacks.length - 1] : null;
    const ago = last ? Date.now() - Number(last.at) : NaN;
    if (ago >= 0 && ago < OVERMATCH_PVP_QUIET_MS)
      return `${last.name ?? 'a player'} attacked this character ${Math.round(ago / 1000)} s ago`;
    let hold = null;
    try { hold = this.pvpReturnHold?.() ?? null; } catch { hold = null; }
    if (hold) return 'inside the return delay after a death to a player';
    return null;
  }

  // THE VIGOR AN OVERMATCHED FARMER RESTS BY (raw, of 200). It sits down only SPENT (under `floor`), and then:
  //   rest     what that rest reaches for. Second Wind as the vigor supply: just clear of the floor (floor + margin,
  //            above the skill's trigger at 25), because the next exertion below 25 refills it and the resting cap is
  //            a number the skill itself forbids while it runs. Anything else: all that resting can give THIS
  //            character (restVigorCeiling -- 80, less a ring of lethargy), so one walk to a wall buys a full bar.
  //   blocked  sitting down would earn nothing right now: RestTimer awards vigor only below the server's own rest
  //            threshold (player.kod:10037), and Second Wind pins that at 10 while it runs (player.kod:1233-1236).
  // PURE: reads, and changes nothing. `overmatchVigorRest` is the half that keeps the latch.
  overmatchVigor(v = this.s?.client?.vitals?.()) {
    const floor = this.policy?.ordinaryVigorFloor ?? ORDINARY_VIGOR_FLOOR;
    const ceiling = Math.round((this.restVigorCeiling?.() ?? REST_VIGOR_CAP) * skills.VIGOR_MAX);
    let secondWind = false;
    try { secondWind = !!this.secondWindFarming?.()?.active; } catch { secondWind = false; }
    const raw = v?.vigor?.value == null ? NaN : Number(v.vigor.value);
    const threshold = v?.vigor?.rest_threshold == null ? NaN : Number(v.vigor.rest_threshold);
    return { floor, ceiling, rest: secondWind ? Math.min(ceiling, floor + OVERMATCH_VIGOR_MARGIN) : ceiling,
             second_wind: secondWind, raw: Number.isFinite(raw) ? raw : null,
             blocked: Number.isFinite(raw) && Number.isFinite(threshold) && threshold > 0 && raw >= threshold };
  }

  // DOES VIGOR KEEP AN OVERMATCHED FARMER SITTING? Only SPENT sits it down; and a rest begun spent runs to its bar, or the
  // farmer walks to a wall for ten points and back. `spentRestSince` is that latch: set when the body is found spent,
  // cleared at the bar -- or as soon as sitting can earn nothing more above the floor, so a ceiling the keeper did not
  // model can never park a body that is no longer spent. Asked by the rest gate (passFleeAndRest), the survival
  // dispatcher (continueSurvivalDecisionStep) and the wall release (releaseRestedHold), which is why it lives here:
  // the dispatcher runs before the ladder and would otherwise never see the latch move.
  overmatchVigorRest(v = this.s?.client?.vitals?.()) {
    const bar = this.overmatchVigor(v);
    const spent = bar.raw != null && bar.raw < bar.floor;
    if (spent) this.spentRestSince ??= Date.now();
    else if (this.spentRestSince && (bar.raw == null || bar.raw >= bar.rest || bar.blocked)) this.spentRestSince = null;
    return { ...bar, spent, needs: spent || !!this.spentRestSince };
  }

  // IS AN OVERMATCHED FARMER'S REST OVER? Health back at the resume line, and vigor no longer a reason to sit. ONE
  // answer for the three places that end a rest -- the dispatcher's recovery decision, the rest gate's `hurt`, and the
  // release of the wall -- which until now were three numbers (full health and 80 vigor; hold_resume_above; the resting
  // ceiling). False whenever the farmer is not overmatched: then those three keep their own.
  overmatchRested(v = this.s?.client?.vitals?.()) {
    let lines = null;
    try { lines = this.healthLines?.() ?? null; } catch { lines = null; }
    if (!lines?.overmatch) return false;
    const hp = pct(v?.health);
    if (hp == null || hp < lines.resume) return false;
    return !this.overmatchVigorRest(v).needs;
  }

  // A REST THAT ENDED AT THE RESUME LINE ENDS THE HEALING SESSION TOO (m59-healing-session.mjs closeIfRecovered). Called
  // from the two places that end an overmatched farmer's rest as recovered -- the dispatcher's decision and the ladder's
  // own rest -- and from nowhere that merely finds health high: it is the REST ending that closes it. Only for a body
  // whose rests end short of full by design; everybody else still closes at full health (closeIfHealed). Floyd (t16),
  // Ukgoth 599, 2026-12-10: fourteen minutes and several whole fight/rest cycles after his one logoff, "cornered and
  // cannot freeze again yet" at 22 of 148. True when a session was closed.
  closeHealingSessionAtResume(v = this.s?.client?.vitals?.(), how = 'a rest ended at the resume line') {
    let lines = null;
    try { lines = this.healthLines?.() ?? null; } catch { lines = null; }
    if (!lines?.overmatch) return false;
    const me = String(this.s?.name ?? ''), h = v?.health;
    if (!readSession(me)) return false;
    if (closeIfRecovered(me, { hp: h?.value, max: h?.max, resume: lines.resume }) !== null) return false;
    this.note('healing session closed at the resume line', { how, health: h?.value ?? null, max: h?.max ?? null,
      resume_line: lines.resume,
      why: 'an overmatched farmer never rests to full, so "until healed to full" could not end; a rest that ended ' +
           'recovered at its resume line, at least five minutes after the logoff, is this body healed',
      then: 'the next bad moment has its one logoff again' });
    return true;
  }

  // OVERMATCHED, SPENT, HEALTH ALREADY AT ITS LINE, AND SITTING DOWN CANNOT PAY. Second Wind is still running: the
  // server holds the rest threshold at 10 until it ends (5 to 10 minutes after it fired, secwind.kod GetDuration) and
  // refuses food with it, so a rest here earns nothing -- and used to read as "rested and gained nothing, giving the
  // square up", a reconnect and another wall, once every dozen seconds. The floor still stands (a spent body does not
  // fight); what changes is that it WAITS where it is, on its feet, and says so once a minute. The moment the skill
  // ends the threshold returns, `blocked` clears, and an ordinary rest takes the vigor to its bar. True when it is
  // that moment and the caller should do nothing else with the pass.
  overmatchSpentWait(v = this.s?.client?.vitals?.(), { behindAWall = !!this.hold } = {}) {
    let lines = null;
    try { lines = this.healthLines?.() ?? null; } catch { lines = null; }
    if (!lines?.overmatch) return false;
    const hp = pct(v?.health);
    if (hp == null || hp < lines.resume) return false;      // health still wants this rest: let it run
    const vigor = this.overmatchVigorRest(v);
    if (!(vigor.needs && vigor.blocked)) return false;
    this.doing = 'waiting';
    if (!this._spentWaitNotedAt || Date.now() - this._spentWaitNotedAt > 60_000) {
      this._spentWaitNotedAt = Date.now();
      this.note('spent, and resting cannot pay yet — waiting it out', {
        vigor: vigor.raw, floor: vigor.floor, rest_threshold: v?.vigor?.rest_threshold ?? null, behind_a_wall: behindAWall,
        waited_s: this.spentRestSince ? Math.round((Date.now() - this.spentRestSince) / 1000) : 0,
        why: 'the server awards rest vigor only below its own threshold, and that is at or under what this body ' +
             'already has (Second Wind pins it at 10 while it runs). Sitting down would earn nothing',
        then: `when it ends: rest to ${vigor.rest}, then back to the fight` });
    }
    return true;
  }

  fightFloor(plan = STRATEGIES[this.policy.strategy] || {}) {
    // Second Wind is the vigor supply: a floor would stop the character above 25, the one place the skill pays.
    if (this.secondWindFarming?.()?.active) return 0;
    // OVERMATCHED: the only vigor a strong farmer waits for is the floor no ordinary activity crosses. Holding out for
    // the rested 70 or the fed 140 is what parked the Castle Victoria farmers at 79 of 200 against prey half their size.
    if (this.overmatch?.()?.active) return this.policy.ordinaryVigorFloor ?? ORDINARY_VIGOR_FLOOR;
    if (this.poorFarmingActive()) return this.poorVigorFloor();
    const want = this.wantedFightFloor(plan);
    // An empty larder puts the floor out of reach — resting stops at 80 — so holding
    // out for it would idle the character for ever. Fall back to what resting can
    // deliver, and COUNT it: this is the food supply failing, not a fighting decision,
    // and it should show up as a supply number rather than as a quiet slowdown.
    const larder = this.larder(this.s.client);
    if (!larder.length) {
      this.vigor.starved_passes++;
      // SAY IT ONCE, ON THE EDGE. This is the moment the operator's whole circuit turns on --
      // food is the countdown timer to the next town stop, and this is the alarm going off --
      // but fightFloor() runs every pass, so a level-triggered event here would write
      // thousands of identical rows and drown the ledger it is trying to inform.
      //
      // Fires when the larder goes empty and is armed again only once food is aboard, so a
      // character that finds a mushroom and eats it produces two rows rather than two
      // thousand. Cheap enough to sit on the hot path: one boolean.
      // AN EMPTY READ IS NOT AN EMPTY LARDER.
      //
      // The broker keeps in-process autopilot STUBS beside every keeper-backed session, and a
      // stub has no client -- so `larder()` returns [] and the character reads as starving
      // for ever. Live on prod 2026-09-06 that produced 73 firings for one agent inside an
      // hour, against a handful of real ones, and the giveaway was the `character` column:
      // agent ids (`t15`, `t5`) from stubs mixed with real names (`Clifford`, `Pepe`) from
      // keepers.
      //
      // So require evidence that we could actually SEE a pack. `items` present and an array
      // is the difference between "looked, found nothing" and "never looked". A character
      // genuinely carrying nothing still has an items array; a stub has no client at all.
      const canSeePack = Array.isArray(this.s?.client?.items);
      if (canSeePack && !this._larderWasEmpty) {
        this._larderWasEmpty = true;
        try {
          recordEvent(this.who(), 'larder_empty', {
            room: this.s?.world?.room?.num ?? null,
            room_name: this.s?.world?.room?.name ?? null,
            vigor: this.s?.client?.vitals?.()?.vigor?.value ?? null,
            fight_floor_wanted: want,
            fight_floor_used: Math.min(want, STARVED_FIGHT_VIGOR),
            purse: this.s?.client?.purse?.() ?? null,
            note: 'resting caps vigor at 80 of 200 and only food goes above it, so from here '
                + 'this character cannot reach a fight floor above 80 however long it rests',
          });
        } catch { /* telemetry must never break the thing it is measuring */ }
      }
      return Math.min(want, STARVED_FIGHT_VIGOR);
    }
    this._larderWasEmpty = false;
    // A LARDER THAT IS NOT EMPTY CAN STILL BE TOO SMALL. See reachableFightFloor: resting
    // stops at 80 and the rest has to be eaten, so one mushroom against a floor of 140 is
    // still a floor nothing can reach. Counted the same way, because it is the same fact
    // about supply rather than a fighting decision.
    const carried = larder.reduce((n, item) =>
      n + (Number(item?.food?.nutrition ?? item?.nutrition) || 0) *
          (Number(item?.o?.amount ?? item?.amount ?? 1) || 1), 0);
    const reachable = reachableFightFloor(want, VIGOR_CAP, carried);
    if (reachable < want) this.vigor.starved_passes++;
    return reachable;
  }

  // TELL THE REST OF THE FLEET WHAT WE ARE SHORT OF AND WHAT WE CAN SPARE.
  //
  // Cheap, and called every pass, because the whole value is in it being current when
  // somebody else is standing at a merchant deciding what to sell.
  declareInterest() {
    const c = this.s.client;
    if (!c) return;
    const r = this.reagentCount();
    const wants = [], needs = new Map(), spare = new Map(), wantMatches = new Map();
    for (const [kind, have] of [['elderberry', r.elderberry], ['herb', r.herbs]]) {
      const want = reagentTargetFor(kind, this.policy.reagentTarget);
      if (have < want) {
        wants.push(kind);
        needs.set(kind, want - have);
        wantMatches.set(kind, 'exact');
      }
      else if (have > want) spare.set(kind, have - want);
    }
    // No food and nothing to cook with is a want somebody else can answer directly.
    if (!this.larder(c).length && (r.elderberry < 2 || r.herbs < 2)) wants.push('food');
    if (!skills.weaponsOf(c).length) wants.push('weapon');
    // AND WHATEVER THIS CHARACTER'S OWN LIST ASKS FOR. Until now the board could only
    // speak about elderberry and herbs, because they were the only two things with a
    // target — so a caster short of forty mushrooms had no way to stop a crewmate selling
    // them at a counter. A loadout gives every listed item a target, which is exactly what
    // the board needs to protect it.
    const l = this.loadout();
    if (l) {
      const mine = wantsOf(l, this.packAsItems());
      for (const [w, match] of mine.wantMatches) {
        if (!wants.includes(w)) {
          wants.push(w);
          wantMatches.set(w, match);
        } else if (wantMatches.has(w) && match !== 'exact') {
          // An explicitly broad carry order can still want more than the exact reagent target.
          wantMatches.set(w, match);
        }
      }
      for (const [k, n] of mine.spare) if (!spare.has(k)) spare.set(k, n);
      // THE QUANTITIES TOO, and this line is the whole reason a loadout could be ignored by
      // the one mechanism that fetches things. `needs` is what `demandsForRoom` filters and
      // returns, so a shortfall that never reached it was invisible to farm delivery no
      // matter how loudly the loadout asked. Only the two reagents above had a target, so
      // only they were ever delivered — the fleet ran 14 elderberry against 215 herbs while
      // couriers kept buying herbs, because herbs were what the board could say.
      //
      // The reagent targets above win on a tie: they are this character's own floor for the
      // thing it casts with, and a loadout that also lists elderberry is asking for stock,
      // not for a smaller floor than the keeper already runs on.
      for (const [k, n] of mine.needs) if (!needs.has(k) && n > 0) needs.set(k, n);
    }
    // AND A SPELL THIS CHARACTER HAS BEEN CASTING THAT IT CAN NO LONGER AFFORD ONCE MORE. Running out
    // is usually the last cast spending the last reagent, not a refusal: a desk asked for nothing
    // while it has no emerald is never told "you don't have the reagents", because nobody asks it to
    // cast (DUM's desk rule passes on an empty desk). So the spells this client has sent are kept,
    // and one that can no longer be paid for raises the same shortfall the refusal would.
    const sent = c.lastCastSent;
    if (sent?.name) (this._castSpells ??= new Map()).set(String(sent.name).toLowerCase(), sent.at);
    for (const [spell, at] of [...(this._castSpells ?? [])]) {
      if (Date.now() - at > SHORTFALL_TTL_MS) { this._castSpells.delete(spell); continue; }
      const cost = spellCost(spell);
      if (!cost?.reagents?.length) continue;
      const short = cost.reagents.filter(([item, n]) => this.countOfKind(item) < n);
      if (!short.length) continue;
      // FRESH MEANS A REAGENT THAT IS SHORT AND NOT YET ASKED FOR. Asking about every reagent of the spell
      // re-raised it on every pass: the loop below drops the ones the pack already covers, so the next pass
      // found them "new" again -- 888 reagent_shortfall rows from Camilla and 1106 from Raphael in a few
      // hours (2026-10-27), each one a fresh "asking the fleet" note.
      const fresh = short.some(([item]) => !this._reagentShortfall?.has(String(item).toLowerCase()));
      this._reagentShortfall = shortfallTargets(cost, this._reagentShortfall ?? new Map());
      if (fresh) {
        this.note('cannot afford another cast: asking the fleet', { spell, reagents: cost.reagents });
        try { this.ledgerEvent('reagent_shortfall', { spell, by: 'spent', room: this.s.world?.room?.num ?? null }); } catch {}
      }
    }
    // AND WHAT THIS CHARACTER RAN OUT OF IN THE MIDDLE OF A CAST (noteReagentRefusal). A target, not
    // a moment: it stands until the pack holds it, or until nobody has answered for SHORTFALL_TTL_MS.
    if (this._reagentShortfall?.size) {
      const now = Date.now();
      for (const [kind, s] of [...this._reagentShortfall]) {
        const have = this.countOfKind(kind);
        if (have >= s.target || now - s.since > SHORTFALL_TTL_MS) { this._reagentShortfall.delete(kind); continue; }
        needs.set(kind, Math.max(needs.get(kind) ?? 0, s.target - have));
        if (!wants.includes(kind)) {
          wants.push(kind);
          wantMatches.set(kind, 'exact');
        }
        spare.delete(kind);
      }
    }
    this._needsNow = needs;
    this.autobalanceObserve?.();
    // HOW FULL THIS PACK IS, so a courier can tell "short and has room" from "short and full" (courierGate).
    // Declared only on a fleet whose autobalance orders name a courier: silence leaves the board exactly as it was.
    const capNow = this.autobalanceCouriers?.() ? skills.carryCapacity(c) : null;
    const pack = capNow?.known && capNow.load && capNow.load.exact !== false
      ? Number(Math.max(capNow.load.weight / capNow.weight_max, capNow.load.bulk / capNow.bulk_max).toFixed(2)) : null;
    skills.interest.declare(this.name ?? this.s.name, { wants, needs, spare, wantMatches, pack,
      room: this.s.world?.room?.num ?? null, character: c.me?.name ?? null,
      farming: this.mode === 'farm' && this.running && !this.inert,
      // A SERVICE CHARACTER IS WORTH A WALK (m59-sharing.mjs): a chalice holder, a posted room
      // caster, or a donation-taker that is NOT out farming  a desk. Most farmers carry an
      // acceptDonations policy too, and the first live board read 22 of 23 keepers as "service",
      // which would have walked farmers between rooms to top up each other's herbs.
      service: this.isServicePost() });
    // Kept for the party register too. The fleet-wide board is a broadcast — anyone may
    // read it — while a partner needs the same list addressed to it specifically, so
    // that "one of us is short" can become "both of us go to town" rather than each
    // discovering the same shortage separately twenty minutes apart.
    this.wantsNow = wants;
  }

  // ------------------------------------------------------------------ the loadout
  //
  // THIS CHARACTER'S OWN LIST, or null when nobody has written one — and null means "carry
  // on exactly as before", which is why every caller guards on it rather than substituting
  // a default. `loadoutFor` caches on the file's mtime, so this is a stat() on the common
  // path and a parse only when somebody has just saved from the planner. That matters: it
  // is called every pass, for every character.
  //
  // KEYED ON THE CHARACTER NAME, NOT THE AGENT HANDLE. `t1` is this machine's word for a
  // slot in a roster; "Kermit" is the character, and the loadout follows the character
  // across checkouts and re-rolls of the roster file.
  loadout() {
    const who = this.s.client?.me?.name ?? this.s.credentials?.character;
    return who ? loadoutFor(who) : null;
  }

  // The pack in the shape the loadout helpers read: {name, amount}. They are shared with
  // the CLI, which sees inventories over the wire, so they speak display names rather than
  // the client's resource ids.
  packAsItems() {
    const c = this.s.client;
    if (!c) return [];
    return (c.inventory || []).map(o => ({ name: c.rsc.get(o.nameRsc) || '', amount: o.amount || 1 }));
  }

  // WHICH WEAPON TO REACH FOR. An explicit `weapon_priority` over MCP still wins — that is
  // somebody typing an instruction at this character right now — and below it sits the
  // loadout's own preference order, which is the standing answer. Null falls through to
  // ranking by proficiency, which is a feedback loop that only ever rewards what the
  // character is already good at.
  /**
   * Weapons this character must never draw, whatever the priority list says.
   *
   * A priority is a preference and its last entry is still an entry, so ranking a mace
   * last does not stop equip_best reaching it when the pack holds nothing else. Mace
   * fighting is Weaponcraft level 1 and the level-3 unlock reads only level-2 abilities,
   * so a mace trains a number no threshold looks at while displacing bare hands, which
   * train brawling -- level 2, and uncapped on this quarry.
   */
  bannedWeaponsNow() {
    const b = this.policy?.bannedWeapons;
    return Array.isArray(b) && b.length ? b : null;
  }

  /** Is the quarry trolls? Against them every mystic sword is a candidate (skills.isMysticSword). */
  huntsTrolls() {
    const h = this.policy?.hunt;
    return h != null && [].concat(h).some(x => /\btrolls?\b/i.test(String(x ?? '')));
  }

  /**
   * Is this character bare ON PURPOSE right now?
   *
   * `trainingStyle: 'unarmed'` means "train brawling on the quarry", and the keeper already
   * honours it inside a fight -- `prepareTrainingStyle('unarmed')` calls
   * `unuseTrainingWeapon()` and fights with fists. What it did NOT honour is the ARMING
   * side: `armSelf()` is reached from the recovery branch with no style check, so a brawler
   * resting between fights conjured a weapon, walked back out, and had it taken off again on
   * the first swing. Summon, drop, repeat -- 15 mana and 70 bulk a lap, for a weapon the
   * character is not allowed to keep hold of.
   *
   * Scoped to the character's OWN GROUND deliberately, which is what `styleForNonPrey`
   * already encodes. Off its station an unarmed trainer still arms, because the weapon it
   * wants there is for travel and survival rather than for the bout -- the same split
   * meridian59-dum-bot's `TRAINING_PRESET` assumes when it declines to send a weapon
   * priority for `unarmed` at all ("the keeper disarms in the farm room itself").
   */
  bareHandedByTraining() {
    return this.styleForNonPrey(this.s?.world?.room) === 'unarmed';
  }

  // ------------------------------------------------------------- TOUCH SPELL TRAINING
  //
  // A touch spell is a personal enchantment that IS the weapon, and only while the hand is
  // empty (player.kod:4712-4729). So training one is `trainingStyle: 'unarmed'` plus a buff
  // that has to be kept on — and every arming path that would put a weapon back in the hand
  // has to stand down. See m59-touchspell.mjs for the kod and the messages.
  //
  // THE SAME GROUND RULE AS UNARMED PRACTICE: farm mode, standing on the assigned room. A
  // journey, a recovery detour or a strange room keeps the ordinary arm-first survival rule —
  // being bare on the road is how the road kills people.

  /** The configured touch spell's spec, or null when the posture is off. */
  touchSpellNow() { return touchSpellSpec(this.policy?.touchSpell); }

  // HUNT PRIORITY (m59-hunt-priority.mjs). The ordering lives there; this binds it to the
  // keeper's own name reader and hunt matcher, and remembers the last choice for status.
  /** The hunt area's squares for this room (a Set of "row,col"), or null when the whole room is fair game. */
  // A GUARD ZONE in this room is the area; otherwise the strategy's hunt area is (operator 2026-10-16: a drawn
  // zone is an order to one character, and a file assigned to fifteen must not take it back).
  huntAreaHere(roomNum) {
    const g = this.policy?.guardZone;
    const a = g && Number(g.room) === Number(roomNum) ? g : this.policy?.huntArea;
    if (!a || Number(a.room) !== Number(roomNum) || !Array.isArray(a.squares) || !a.squares.length) return null;
    if (this._huntAreaFor !== a) { this._huntAreaFor = a; this._huntAreaSet = new Set(a.squares.map(([r, c]) => `${r},${c}`)); }
    return this._huntAreaSet;
  }

  /** The area square nearest to us that no other body stands on (stacked fleet-mates trap each other), or null. */
  nearestHuntAreaSquare(area, me, taken = new Set()) {
    let best = null, bd = Infinity;
    for (const k of area) {
      if (taken.has(k)) continue;
      const [row, col] = k.split(',').map(Number), d = Math.hypot(row - me.row, col - me.col);
      if (d < bd) { bd = d; best = { row, col }; }
    }
    return best;
  }

  huntPriorityOrder(found, preferId = null) {
    const c = this.s?.client;
    const nameOf = o => c?.rsc?.get?.(o.nameRsc) || o.name || '';
    const matcherFor = n => this.huntMatch(n);
    const ordered = orderByHuntPriority(found, this.policy.huntPriority, { nameOf, matcherFor, preferId });
    const head = ordered[0];
    if (head) this._huntPriorityLast = { target: nameOf(head), id: head.id, at: Date.now(),
      ...priorityRankOf(nameOf(head), this.policy.huntPriority, { matcherFor }),
      resumed: preferId != null && head.id === preferId };
    return ordered;
  }
  huntPriorityStatus() {
    const order = this.policy?.huntPriority;
    if (!Array.isArray(order) || !order.length) return null;
    return { order, ignored: huntPriorityProblems(order, this.policy.hunt, { matcherFor: n => this.huntMatch(n) }),
             last_choice: this._huntPriorityLast ?? null };
  }

  // GANG UP (policy.gangUp, m59-gang-up.mjs): A CREATURE FOUGHT ONLY TWO-ON-ONE, OR MORE.
  //
  // Operator, 2026-10-27, of the Guardians of Zjiria in Ukgoth: "fight it 2-on-1 (or more than 2 against it), that's
  // the only change it should have from regular trolls". The quorum is fleet-mates AT THE MONSTER, read here, from this
  // keeper's own room view, each time it chooses -- because the incident that preceded the order was a script counting
  // crew in the ROOM: Janice (t7) was the only one at the cluster, Bunsen forty rows away, and she fought it alone.
  // Without its quorum a listed creature is handled exactly as if `hunt` did not name it; see m59-gang-up.mjs for
  // every place that asks, and why self-defence is not one of them.

  /** The other players this keeper sees, as { name, row, col } -- the input to every quorum this pass. */
  gangUpPlayersHere() {
    const c = this.s?.client;
    const out = [];
    for (const o of c?.room?.objects?.values?.() ?? []) {
      if (!o || o.id === c.selfId || !(o.flags & OF.PLAYER)) continue;
      if (!Number.isFinite(o.row) || !Number.isFinite(o.col)) continue;
      const name = c.rsc?.get?.(o.nameRsc) || o.name || '';
      // An unresolved resource id (`<dynamic …>`) is nobody we can vouch for.
      if (!name || /^<.*>$/.test(name)) continue;
      out.push({ name, row: o.row, col: o.col });
    }
    return out;
  }

  /** Null when policy.gangUp does not list this creature; otherwise its quorum (gangUpQuorum), met or not. */
  gangUpVerdict(o, players = null) {
    const spec = this.policy?.gangUp;
    if (!spec || !o) return null;
    const c = this.s?.client;
    const name = (typeof o.name === 'string' && o.name) || (o.nameRsc != null ? c?.rsc?.get?.(o.nameRsc) : '') || '';
    // One hunt matcher per listed name, kept while the spec object is the same one (a write replaces it).
    if (this._gangUpSpecFor !== spec) { this._gangUpSpecFor = spec; this._gangUpMatchers = new Map(); }
    const matcherFor = k => {
      let m = this._gangUpMatchers.get(k);
      if (!m) { m = this.huntMatch(k); this._gangUpMatchers.set(k, m); }
      return m;
    };
    const rule = gangUpRuleFor(spec, name, { matcherFor });
    if (!rule) return null;
    const v = gangUpQuorum(rule, o, players ?? this.gangUpPlayersHere(), { isFleetmate: n => party.isFleetmate(n) });
    return { ...v, name, id: o.id ?? null, ...(rule.fightInPlace ? { fightInPlace: true } : {}),
             at: Number.isFinite(o.row) && Number.isFinite(o.col) ? `r${o.row}c${o.col}` : null };
  }

  /** The verdict when this creature is listed AND its quorum is not met -- it may not be chosen -- else null. */
  gangUpBars(o, players = null) {
    const v = this.gangUpVerdict(o, players);
    return v && !v.met ? v : null;
  }

  /**
   * A PULL OUT FOR A GANG-UP CREATURE IS RE-ASKED EVERY PASS (passFarm, beside the vanished-quarry check). The quorum
   * chose it; when the fleet-mates are no longer at it, it is no longer ours to wait for -- the selection has already
   * chosen without it, and if it comes to us it is a bystander like any creature these orders do not name. True when
   * the caller should drop the pull; says so. The wall is not charged: the quarry did not fail to follow.
   */
  gangUpLapsedPull(pulled) {
    const gang = pulled ? this.gangUpBars(pulled) : null;
    if (!gang) return false;
    this.note('gang-up: dropping the pull -- not enough of us at it any more', {
      target: this.pendingPull?.target ?? gang.name, target_id: this.pendingPull?.target_id ?? gang.id, at: gang.at,
      need: gang.need, mates: gang.mates, radius: gang.radius,
      note: 'the wall is not charged: the quarry did not fail to follow, the quorum lapsed' });
    return true;
  }

  /**
   * THE PREY LIST WITHOUT WHAT MAY NOT BE TAKEN ON ALONE. Called by passFarm after the confinement, avoid and hunt
   * area filters and before ranking, so nothing downstream -- the wall chosen for the quarry, the fight, the pull, the
   * close -- ever sees a creature short of its quorum. A NEW array; silence (no gangUp) returns the list untouched.
   */
  gangUpFilter(found) {
    const list = Array.isArray(found) ? found : [];
    if (!this.policy?.gangUp || !list.length) return list.slice();
    const players = this.gangUpPlayersHere();
    const kept = [], skipped = [], taken = [];
    for (const o of list) {
      const v = this.gangUpVerdict(o, players);
      if (!v) { kept.push(o); continue; }
      if (v.met) { kept.push(o); taken.push(v); } else skipped.push(v);
    }
    const now = Date.now();
    const brief = v => ({ creature: v.name, id: v.id, at: v.at, need: v.need, radius: v.radius,
                          mates: v.mates, strangers_near: v.strangers_near });
    if (skipped.length || taken.length)
      this._gangUpLast = { at: now, room: this.s?.world?.room?.num ?? null,
                           skipped: skipped.map(brief), taken: taken.map(brief) };
    // SAID ONCE A MINUTE PER CREATURE AND OUTCOME, not every pass: a guardian standing in the room is a state.
    this._gangUpNoted ??= new Map();
    const say = (key, what, v) => {
      if (now - (this._gangUpNoted.get(key) ?? 0) < 60_000) return;
      this._gangUpNoted.set(key, now);
      this.note(what, { ...brief(v), have: v.mates.length,
        why: `gang_up: a ${v.creature} is fought only ${v.min}-on-1 or more -- at least ${v.need} other fleet-mate(s) ` +
             `within ${v.radius} squares of it, in this room view` });
    };
    for (const v of skipped) say(`skip:${v.creature}`, 'gang-up: leaving it alone -- not enough of us at it', v);
    for (const v of taken) say(`take:${v.creature}`, 'gang-up: enough of us at it -- it is quarry', v);
    return kept;
  }

  /** Status: the rules in force, any that `hunt` never produces, and the last decision. Null when unset. */
  gangUpStatus() {
    const spec = this.policy?.gangUp;
    if (!spec || typeof spec !== 'object') return null;
    const hunt = this.policy?.hunt;
    const names = (Array.isArray(hunt) ? hunt : hunt == null ? [] : [hunt]).filter(Boolean);
    let accepts = () => false;
    try { if (names.length) accepts = this.huntMatch(names); } catch { accepts = () => false; }
    const ignored = Object.keys(spec).filter(k => !accepts(k)).map(name => ({ name,
      why: names.length ? `not in hunt (${names.join(', ')}): gang_up only restricts what hunt allows, so this rule never applies`
                        : 'nothing is being hunted' }));
    return { rules: spec, ignored, last: this._gangUpLast ?? null };
  }

  // PATROL FARMING (policy.patrol, m59-patrol-farm.mjs). #movement
  //
  // Operator, 2026-11-04, of the Icky Cave: "walk across all the various spawn locations and kill any monsters
  // seen ... in an infinite loop, killing everything it comes across." passFarm asks these three at the two
  // places it already answers "which quarry" and "nothing to do"; with no patrol for this room every one of them
  // answers the old way (null / the list unchanged / false), so silence is the behaviour that was already there.

  /** The normalised patrol for this room, or null. A new policy object resets the loop state. */
  patrolHere(roomNum) {
    const p = this.policy?.patrol;
    if (!p || typeof p !== 'object' || Number(p.room) !== Number(roomNum)) return null;
    if (this._patrolFor !== p) {
      let norm = null;
      try { norm = normPatrol(p); } catch { norm = null; }
      this._patrolFor = p; this._patrolNorm = norm; this._patrol = patrolState();
    }
    return this._patrolNorm;
  }

  /** Quarry within the patrol's radius (and whatever we are already fighting or pulling). A choice to fight marks
   *  the loop for resuming at the nearest waypoint once the room is clear. */
  patrolEngageFilter(found, self, patrol, walks = null) {
    const { kept, dropped, off_foot } = engageFilter(found, self, patrol, [this.foeId, this.pendingPull?.target_id], walks);
    const st = (this._patrol ??= patrolState());
    if (kept.length) st.resume = true;
    st.lastFilter = { at: Date.now(), engaged: kept.length, left_for_the_loop: dropped, ...(off_foot ? { far_on_foot: off_foot } : {}) };
    return kept;
  }

  /**
   * Nothing in reach: walk one bounded piece of the loop. Returns true when the pass was spent on the patrol
   * (walked, or refused to leave a wall while hurt), false to let passFarm's ordinary empty-pass branch answer
   * (no position, no geometry, movement leased to someone else, or nothing on the loop reachable from here).
   */
  async patrolWalk(ctx, patrol) {
    const s = this.s, c = s?.client, geo = s?.world?.geometry, self = c?.self;
    if (!patrol || !self || !geo || typeof geo.path !== 'function') return false;
    if (this.facultyHeld('movement')) {
      const owner = this.facultyOwner('movement');
      if (this._patrolHeldNoted !== owner) {
        this._patrolHeldNoted = owner;
        this.note('patrol paused: movement is leased', { owner, why: 'the holder decides where this body walks' });
      }
      return false;
    }
    this._patrolHeldNoted = null;
    const st = (this._patrol ??= patrolState());
    // The walker's own planner, replayed on the mover -- the same proof `m59-patrol-farm.mjs check` gives offline.
    // walkTo would otherwise fall back to a collision-free plan and grind into the wall it could not see.
    const plans = new Map();
    const planTo = i => {
      if (!plans.has(i)) {
        const w = patrol.loop[i];
        let p = null;
        try { p = geo.path(self.row, self.col, w.row, w.col); } catch { p = null; }
        const walks = !!p?.found && (p.steps.length === 0 || replayOnMover(geo, self, p.steps).walks);
        plans.set(i, walks ? p : null);
      }
      return plans.get(i);
    };
    const next = patrolNext(patrol, st, self, i => !!planTo(i));
    if (next.action !== 'walk') {
      if (!this._patrolStuckAt || Date.now() - this._patrolStuckAt > 60_000) {
        this._patrolStuckAt = Date.now();
        this.note('patrol: no waypoint reachable from here', { at: `r${self.row}c${self.col}`, why: next.why,
          consequence: 'the ordinary empty-pass branch decides this pass (hold a wall, relocate, roam)' });
      }
      return false;
    }
    const left = await this.leaveHold('patrolling to the next spawn point').catch(e => ({ refused: true, why: e.message }));
    if (left?.refused) { this.doing = 'waiting'; return true; }
    // ONE PIECE OF THE LEG, NOT THE WHOLE LEG. walkTo walks a proved route in one go once it has one, so a long
    // leg would carry the body past everything it should stop for. Aim at the plan's legSteps-th square instead;
    // the next pass looks at the room again and plans on from wherever this piece ended.
    const plan = planTo(next.index);
    const aim = plan?.steps?.length > patrol.legSteps ? plan.steps[patrol.legSteps - 1] : next.target;
    this.emptyPasses = 0;
    this.doing = 'patrolling';
    const w = await s.walkTo(aim.col, aim.row, { maxSteps: patrol.legSteps + 8 })
      .catch(e => ({ arrived: false, steps: 0, reason: e.message }));
    const moved = (w?.steps ?? 0) > 0 || w?.arrived === true;
    st.lastWalk = { at: Date.now(), waypoint: next.index, to: `r${next.target.row}c${next.target.col}`,
      aim: `r${aim.row}c${aim.col}`, arrived: w?.arrived === true, steps: w?.steps ?? 0, reason: w?.arrived ? null : (w?.reason ?? null) };
    if (moved) { st.stalls = 0; this.progress('patrolling'); return true; }
    // A piece that moved nothing three times running gives that waypoint up for this lap, so one bad square cannot
    // hold the whole loop; the next lap tries it again.
    st.stalls = (st.stalls ?? 0) + 1;
    if (st.stalls >= 3) {
      const t = patrol.loop[next.index], k = `r${t.row}c${t.col}`;
      st.skipped[k] = (st.skipped[k] ?? 0) + 1;
      st.index = (next.index + 1) % patrol.loop.length;
      st.stalls = 0;
    }
    this.noProgress('patrol walk did not move: ' + (w?.reason ?? 'no reason given'));
    return true;
  }

  /** Status: the loop, where in it we are, and the last walk and engagement decision. Null when unset. */
  patrolStatus() {
    const p = this.policy?.patrol;
    if (!p || typeof p !== 'object') return null;
    const here = this.patrolHere(this.s?.world?.room?.num ?? null);
    const st = this._patrol ?? null;
    return { room: p.room, loop: (Array.isArray(p.loop) ? p.loop : []).map(w => `r${w?.row}c${w?.col}`),
      engage_within: here?.engageWithin ?? p.engageWithin ?? null, in_patrol_room: !!here,
      waypoint: st?.index ?? null, laps: st?.laps ?? 0, arrivals: st?.arrivals ?? 0, skipped: st?.skipped ?? {},
      last_walk: st?.lastWalk ?? null, last_engagement: st?.lastFilter ?? null };
  }

  // FARMING STRATEGY FILES (m59-strategy-engine.mjs). Binding only: the engine loads, validates,
  // applies (faculty by faculty — it yields whatever a bot or lease holds) and runs the hooks; the
  // keeper reads no field of a strategy. Never throws into a pass.
  async applyFarmStrategy(reason = 'pass') {
    if (!this.policy?.farmStrategy && !this._farmStrategy) return null;
    try { return await (this._farmStrategy ??= new FarmStrategyEngine(this)).converge(reason); }
    catch (e) { this.note('farm strategy failed to apply', { reason, why: e.message }); return null; }
  }
  farmStrategyHook(hook, payload = {}) { return this._farmStrategy?.dispatch(hook, payload); }
  farmStrategyStatus() {
    return this._farmStrategy?.status()
      ?? (this.policy?.farmStrategy ? { assigned: this.policy.farmStrategy, state: 'not applied yet' } : null);
  }
  /** The policy as the ORDERS say it — the strategy's overlay taken back out — for anything that persists. */
  policyForOrders() { return this._farmStrategy ? this._farmStrategy.ordersView(this.policy) : { ...this.policy }; }
  /** Which keys of an incoming push merely echo the strategy's overlay (m59-strategy-engine.mjs pushEcho). */
  farmStrategyPushEcho(fields = {}) { return this._farmStrategy?.pushEcho(fields) ?? { echo: [], restated: [] }; }
  /** Should the farm run at all: the file's `requires` and kill-rate `floor` (m59-strategy-gate.mjs). Null: no opinion. */
  farmStrategyGate() { try { return this._farmStrategy?.gate() ?? null; } catch { return null; } }
  /** A farming pass reached the hunt: the floor's clock advances. */
  farmStrategyFarming() { try { return this._farmStrategy?.farming() ?? null; } catch { return null; } }
  /** Forget every weapon reading so the next sweep looks again: a tripped floor's first suspect is a lapsed dedication. */
  rereadWeapons() {
    const ids = this.packWeapons().map(w => w.id);
    this.weaponMagicBook().forget(ids);
    this._weaponMagicAt = 0;
    return ids.length;
  }
  // @end 1
}
