// FREEZES, COOPERATIVE LOGOFF, PLAYING DEAD, ASKING FOR HELP.
//
// PART OF THE KEEPER. These are methods of `Autopilot` (tools/m59-autopilot.mjs), moved here
// verbatim so the keeper reads as a set of faculties instead of one 33,000-line class. They are
// installed onto Autopilot.prototype by `installParts` (tools/autopilot/parts.mjs) right after
// the class is defined, so `this` is the keeper exactly as before. Do not import this file
// directly: import tools/m59-autopilot.mjs, which loads it. `autopilotSource()`
// (tools/autopilot/source.mjs) rebuilds the original single-file text for source-shape tests;
// the `@part` markers are what it splices on.
//
// 14 methods: checkFreeze, playerThreatPresent, passCooperative, recordCooperativeKill, tryOceanCooperativeEscape,
//   fleetLogoff, resumeCooperativeReturn, playDead, spentAndCornered, sessionSpotHere, logoffDeclined, playDeadObserved,
//   askForHelp, restockReagents
import { closeIfHealed, mayLogoff, mayOverrideLogoff, noteLogoff, readSession, SPENT_EXIT_RETRY_MS, spentLogoffReplacement, spentWallVerdict } from '../m59-healing-session.mjs';
import { abortPreparingCooperativeLogoff, configureCooperativeLogoff, cooperativeAssist, cooperativeReturnRefuge, oceanRockThreats, requestCooperativeLogoff } from '../m59-cooperative-logoff.mjs';
import { isFood } from '../m59-items.mjs';
import { keeperOrigin } from '../m59-move-origin.mjs';
import { OF, buyLines } from '../m59-parse.mjs';
import * as party from '../m59-party.mjs';
import { purchaseKey } from '../m59-purchase-plan.mjs';
import { isStalledRefugeRetry } from '../m59-recovery-refuge.mjs';
import { continuingProvenRefugeLeg } from '../m59-refuge-leg.mjs';
import { turnAtProvedRefuge } from '../m59-refuge-activation.mjs';
import * as skills from '../m59-skills.mjs';
import { chooseSurvivalDecision, currentSurvivalDecision, finishSurvivalDecision, updateSurvivalDecision } from '../m59-survival-decision.mjs';
import { CONTINUE, DEBUG_STATES, HANDLED, LOGOFF_REFRESH_MS, LOGOFF_UNDER_ATTACK_MS, REST_VIGOR_CAP, bearingIn, pct, purchaseEnabled, vigorOf } from '../m59-autopilot.mjs';
import { survivalOffOf } from '../m59-hazards.mjs';

export class CooperativePart {
  // @part 1

  // LOG OFF RATHER THAN DIE.
  //
  // This is the single most effective survival move in the game and it is not a
  // trick so much as a documented mechanic. NotifyMonstersOfPresence
  // (user.kod:3114) carries the comment: "When a player first enters the room, the
  // game will prevent AIs from attacking that player until that player takes an
  // action." That grace period is real, it applies on every entry including a
  // reconnect, and PFLAG_MOVED_SINCE_ENTRY is what ends it.
  //
  // Crucially, UC_REST goes straight to StartResting (user.kod:1480) WITHOUT calling
  // NotifyMonstersOfPresence — so resting does not wake anything. Moving, turning,
  // attacking, casting and picking things up all do.
  //
  // The honest limit, because the same flag gates two different things: HealthTimer
  // also requires PFLAG_MOVED_SINCE_ENTRY, so while frozen we recover VIGOR and not
  // health. That is still the right trade. A death costs a point of maximum health
  // permanently plus everything carried; this costs a minute and buys back the vigor
  // that sets the regeneration rate for when we do move.
  //
  // ALL OF THAT CHANGES IF WE ARE STANDING IN A SAFE SPOT, and it changes for the
  // better, because the reason to stay frozen disappears. Logging back in puts us
  // back exactly where we logged off; the walls have not moved; so the grace period
  // is no longer the thing keeping us alive — the geometry is. That means we can
  // afford to SPEND the grace period rather than hoard it: turn once, which wakes
  // everything and arms HealthTimer, and then rest to full while the things that
  // noticed us stand there unable to do anything about it.
  //
  // The frozen version buys a minute of vigor. This version buys a full heal in the
  // middle of a monster room, and it is the difference between a fight we lost and a
  // fight we get to have again.
  checkFreeze() {
    if(survivalOffOf(this.policy)){this.frozenUntil=null;this.freezeSample=null;return false;}
    if (!this.frozenUntil) return false;
    const c = this.s.client, me = c?.self;
    const sample = { health: c?.vitals?.()?.health?.value ?? null,
      room: this.s.world?.room?.num ?? null, col: me?.col ?? null, row: me?.row ?? null };
    const before = this.freezeSample ?? { ...sample, health: this.frozeAt ?? sample.health };
    const hurt = sample.health != null && before.health != null && sample.health < before.health;
    const moved = ['room', 'col', 'row'].some(k =>
      sample[k] != null && before[k] != null && sample[k] !== before[k]);
    const dead = sample.room === 1 || sample.health === 0;
    const expired = Date.now() >= this.frozenUntil;
    if (!hurt && !moved && !dead && !expired) { this.freezeSample = sample; return true; }
    this.frozenUntil = null;
    this.freezeSample = null;
    const why = dead ? 'dead' : hurt ? 'damage while playing dead'
      : moved ? 'moved while playing dead' : 'freeze deadline reached';
    const holding = this.hold ? { room: this.hold.room, row: this.hold.row, col: this.hold.col } : null;
    if (hurt || moved) this.wantsForwardShelter = why;
    if (hurt && !moved) {
      this.noteFailedRestSpot(before.room, before.col, before.row);
      if (this.hold) this.releaseHold('damage while playing dead');
    }
    this.note('unfreezing', { why, before, now: sample, holding });
    return false;
  }

  /**
   * IS A PERSON HERE — the only thing an open freeze works on.
   *
   * Room-wide rather than the 2-square radius the travel ladder uses for `strangers`: a
   * player closes that distance while the pass is deciding, and the question here is "is
   * this PVP", not "is it adjacent".
   *
   * IT CAN ONLY EVER SAY "SOMEBODY IS HERE", NEVER "NOBODY IS" — a room we cannot read
   * reports nobody, exactly as the wall gate above it does. That bias is the safe one for
   * the caller: an unreadable room refuses the open freeze and falls through to something
   * that MOVES.
   */
  playerThreatPresent() {
    const c = this.s?.client;
    const here = c?.room?.objects ? [...c.room.objects.values()] : [];
    return here.some(o => o.id !== c.selfId && (o.flags & OF.PLAYER)
                          && !party.isFleetmate(c.rsc?.get(o.nameRsc)));
  }

  async passCooperative() {
    try { return await cooperativeAssist(this) ? HANDLED : CONTINUE; }
    catch(e) { this.note('cooperative assistance unavailable',{why:e.message}); return CONTINUE; }
  }

  recordCooperativeKill(f,request) {
    if(!f?.killed)return;
    this.tally.kills=(this.tally.kills??0)+1;
    this.killTimes?.push(Date.now());
    if(this.killTimes?.length>500)this.killTimes.shift();
    this.ledgerEvent('killed',{creature:f.target,room_num:request.room,rounds:f.rounds,
      cooperative_distraction:true,request_id:request.id,from_safe_spot:!!this.currentRecoveryWall()});
    this.farmStrategyHook('onKill',{creature:f.target,room:request.room,looted:[]});
  }

  async tryOceanCooperativeEscape(retry = null) {
    if (retry && this._oceanCooperativeRetry?.decision === retry) return this._oceanCooperativeRetry.promise;
    const s = this.s, c = s.client;
    const liveThreat = () => {
      const damage = s.lastFleetDamage, age = Date.now() - (damage?.at ?? 0);
      const hp = pct(c?.vitals?.()?.health);
      return this.mode === 'farm' && this.policy?.neverAttack !== true && this.oceanRangedRecoveryEnabled() &&
        s.live && s.client === c && c.combatReady === true && !s.combat?.active?.pvp &&
        (!retry || (currentSurvivalDecision(s) === retry && retry.room === s.world?.room?.num &&
          isStalledRefugeRetry(retry) && !continuingProvenRefugeLeg(s) && !this.stopping &&
          !(this.inert && !this.inert.travelling) &&
          !this.facultyHeld('survival') && !this.facultyHeld('recovery') && !this.facultyHeld('combat'))) &&
        hp > 0 && hp < this.safety().fleeAt && c.ailments?.()?.length === 0 &&
        damage?.client === c && damage.bodyId === c.selfId && damage.roomId === c.room.id &&
        age >= 0 && age <= 5000 && !this.currentRecoveryWall() &&
        oceanRockThreats(this, [...c.room.objects.values()], { outsideMelee: true }).length > 0;
    };
    if (!liveThreat() || currentSurvivalDecision(s) !== retry) return false;
    const agent = String(s.name ?? '');
    const afterRecovery = !mayLogoff(agent);
    if (afterRecovery && !mayLogoff(agent, { afterRecovery: true })) return false;
    const why = 'recent damage below the flee line with a ranged mollusk in sight';
    const decision = retry ?? chooseSurvivalDecision(s, { strategy: 'logoff_open', reason: why,
      reason_code: 'ocean_ranged_escape', status: 'pending' });
    const attempt = this.fleetLogoff(why, { afterRecovery, guard: liveThreat, includeOceanRanged: true, retry });
    if (retry) this._oceanCooperativeRetry = { decision: retry, promise: attempt };
    try {
      return await attempt;
    } finally {
      if (retry && this._oceanCooperativeRetry?.promise === attempt) this._oceanCooperativeRetry = null;
      if (!retry && currentSurvivalDecision(s)?.id === decision.id)
        finishSurvivalDecision(s, decision.id, 'refused', 'no cooperative rescue admitted before caster exit');
    }
  }

  async fleetLogoff(why, { afterRecovery = false, guard = null, includeOceanRanged = false, retry = null } = {}) {
    // A NEEDLE KEEPER DOES NOT LOG OFF FOR A DISTRACTION (live 2026-11-06: Camilla went NOT IN GAME at 23:30:44Z and
    // 23:42:08Z, "rejoin: cooperative logoff: wait for distraction", from a threat-0 archer station). Its square is one no
    // monster in reach can see; it stays in the game and the rest of the ladder decides.
    if(this.needleHere?.(this.s?.world?.room?.num)){
      if(!this._needleLogoffSaid||Date.now()-this._needleLogoffSaid>60_000){this._needleLogoffSaid=Date.now();
        this.note('no cooperative logoff: holding a needle slot',{why,room:this.s?.world?.room?.num});}
      return false;
    }
    const s=this.s,client=s.client,generation=s.movementGeneration,room=s.world?.room?.num;
    const decisionId=currentSurvivalDecision(s)?.id;
    const eligible=()=>{
      const active=currentSurvivalDecision(s),health=pct(client?.vitals?.()?.health);
      return s.live && s.client===client && s.movementGeneration===generation && s.world?.room?.num===room &&
        client?.combatReady===true &&
        !this.operatorSurvivalStandDown() && !s.combat?.active?.pvp &&
        active?.id===decisionId && active?.status==='pending' &&
        (active.strategy==='logoff_open' || (guard !== null && active === retry && isStalledRefugeRetry(active))) &&
        health>0 && health<this.safety().fleeAt && client.ailments?.()?.length===0 && !this.currentRecoveryWall() &&
        mayLogoff(String(s.name??''),{afterRecovery}) && (!guard || guard());
    };
    const guarded = afterRecovery || guard !== null;
    if(guarded && !eligible())return false;
    const offered=await configureCooperativeLogoff(this,'request',{ includeOceanRanged });
    const request=offered&&(!guarded||eligible())&&requestCooperativeLogoff(this,offered);
    if(!request)return false;
    if(guarded)this.suspendJourney(why);
    const decision=chooseSurvivalDecision(s,{strategy:'logoff_open',reason:why,
      reason_code:'cooperative_logoff',status:'active',mitigation:'wait offline for confirmed fleetmate distraction hits'},
      {because:'private cooperative strategy and a controlled fleetmate in this room'});
    this.note('cooperative logoff requested',{request_id:request.id,helpers:request.helpers,targets:request.targets});
    this.tally.logoffs=(this.tally.logoffs??0)+1;
    this.survivalInterruptedPass=this.passes;
    s.cancelMovement?.(null,'cooperative logoff',{preserveId:decision.id,origin:keeperOrigin('cooperative_logoff',{run_id:request.id})});
    noteLogoff(String(this.s?.name??''),{why,room:this.s.world?.room?.num??null,cooperative:true});   // this session's one logoff; it then flees to cover (staysPut)
    const result=await this.reconnect('cooperative logoff: wait for distraction');
    if(result.ok){
      this.frozenUntil=null;this.freezeSample=null;
      this.note('cooperative logoff returned',{request_id:request.id,receipt:s.cooperativeLogoffReturn});
      await this.resumeCooperativeReturn({decisionId:decision.id});
    }else {
      this.note('cooperative logoff remains unresolved',{request_id:request.id,why:result.why});
      // Aborted whether or not the socket survived: a `preparing` record left behind refused every
      // later login (Robin, 2026-11-01, 4.5 hours). Still live means the body never left, so the
      // ladder carries on; out means the broker's sweep brings it back now that nothing refuses.
      if(abortPreparingCooperativeLogoff(s,request.id,result.why)&&s.live)return false;
    }
    return true;
  }

  async resumeCooperativeReturn({decisionId=null}={}) {
    const s=this.s,r=s.cooperativeLogoffReturn,current=currentSurvivalDecision(s);
    if(!r||r.cover_attempted_at||!s.live||s.client?.combatReady!==true||this.stopping||
      this.operatorSurvivalStandDown()||s.combat?.active?.pvp||
      ['movement','survival','recovery','combat'].some(k=>this.facultyHeld(k))||
      (decisionId?current?.id!==decisionId:current&&current.reason_code!=='cooperative_logoff'))return false;
    r.cover_attempted_at=Date.now();this.frozenUntil=null;this.freezeSample=null;
    // A login released by the strategy's opt-in max_offline_ms is NOT a distraction: say so,
    // and still go straight for cover rather than standing in an undistracted room.
    // Any other release (preparing_timeout, offline_overrun, store_failure: m59-cooperative-logoff.mjs)
    // is a stuck record ended by its bound -- also undistracted, also straight for cover.
    const deadline=r.released==='deadline',undistracted=r.released!=null;
    const decision=chooseSurvivalDecision(s,{strategy:'nearest_refuge',
      reason:deadline?'cooperative wait reached its opt-in max_offline_ms undistracted; return to cover'
        :undistracted?`cooperative logoff ended by its bound (${r.released}) undistracted; return to cover`
        :'fleetmate resolved every captured threat (hit, or observed gone); return to cover',reason_code:'cooperative_return'},
      {because:deadline?'cooperative wait deadline (opt-in)':undistracted?'stuck cooperative logoff recovered':'confirmed cooperative distraction',outcome:'arrived'});
    const preparedRefuge=cooperativeReturnRefuge(s);
    this.note('cooperative immediate return to cover',{request_id:r.request_id,prepared:!!preparedRefuge,
      login_ready_at:s.client.loginReadyAt??null,released_at:r.released_at});
    r.cover_result=await this.takeRecoverySpot(decision.reason,{decisionId:decision.id,preparedRefuge});
    return true;
  }

  async playDead(why) {
    if (this.s.combat?.active?.pvp) { await this.s.combat.tick(); return true; }
    if(this.operatorSurvivalStandDown())return false;
    const s = this.s, c = s.client, health = c?.vitals?.()?.health;
    const room = s.world?.room?.num, life = s.lifeBoundary ?? 0;
    const sameLife = () => s.client === c && (s.lifeBoundary ?? 0) === life && s.world?.room?.num === room &&
      room !== 1 && c?.vitals?.()?.health?.value !== 0;
    if (!sameLife()) return false;
    if (this.mode === 'farm' && this.oceanRangedRecoveryEnabled() && health?.max > 0 && health.value === health.max) {
      const decision = currentSurvivalDecision(s);
      const failedApproach = decision?.status === 'pending' && decision.reason === why &&
        ['approach_interrupted', 'fallback_shelter', 'sheltered_replacement'].includes(decision.reason_code);
      if (failedApproach) {
        const hit = s.lastFleetDamage, age = Date.now() - hit?.at;
        const recent = hit?.client === c && hit.bodyId === c.selfId && hit.roomId === c.room?.id &&
          age >= 0 && age < LOGOFF_UNDER_ATTACK_MS;
        // A failed approach is not an attack. Leave the pending decision for the dispatcher to retire and fall through.
        if (!recent) {
          this.note('Ocean path failure did not spend a logoff at full health', { why, health: health.value });
          return false;
        }
      }
    }
    // ONE LOGOFF PER HEALING SESSION (m59-healing-session.mjs). Operator, 2026-10-27: "it should only ever do the play-dead
    // log-to-lose-aggro code once per healing session on a single safe spot until healed full". Any cause. After the one
    // logoff, the body keeps its spot and heals: a second logoff here (a poison tick re-armed it on every tick) only adds
    // 3 s to a harmful enchantment. The session is persisted, so a replacement keeper is held to it too.
    let override=null;
    {
      const me=String(this.s?.name??''),h=this.s.client?.vitals?.()?.health;
      closeIfHealed(me,{hp:h?.value,max:h?.max});
      if(!mayLogoff(me)){
        if(mayLogoff(me,{afterRecovery:true})){
          try { if(await this.fleetLogoff(why,{afterRecovery:true}))return true; }
          catch(e) { this.note('cooperative logoff unavailable',{why:e.message}); }
          if (!sameLife()) return false;
        }
        // PROJECTED DEATH OUTRANKS THE ONE-LOGOFF RULE, ONCE (m59-healing-session.mjs mayOverrideLogoff). Asked here, so
        // every rung that reaches for the logoff -- the flee line, the doomed rung, the recovery dispatcher, the poison
        // exit -- sees through a spent session when the body is poisoned and reached with no health to spare. Waldorf.
        // AND WHEN IT IS WALK-BLOCKED below its flee line (walkBlockedOverrideReason): the safe spot and the way out both
        // failed from here, and something is still reaching it. Beaker. The same one override; never a third logoff.
        override=mayOverrideLogoff(me)?(this.poisonOverrideReason?.()??this.walkBlockedOverrideReason?.()??null):null;
        if(override){
          this.note('LOGOFF OVERRIDE: projected death outranks the one-logoff rule',{why,override,
            rule:'one play-dead logoff per healing session, except once when poisoned or walk-blocked, reached and out of health to spare',
            session:readSession(me)});
        }
      }
      if(!mayLogoff(me)&&!override){
        if(!this._oneLogoffSaid){this._oneLogoffSaid=true;
          this.note('not logging off again this healing session',{why,
            rule:'one play-dead logoff per healing session, until healed to full; keep the spot and heal'});}
        const active=currentSurvivalDecision(this.s);
        if(this.sessionSpotHere()){
          // ...UNLESS THE ATTACKERS REACH THIS WALL (spentWallVerdict; Floyd, Ukgoth 599, 2026-12-10): then it is not a
          // spot, and with the logoff spent the body leaves the room instead of resting where it is being hit.
          if(this.leaveReachedWall(why,active))return false;
          if(active?.strategy!=='rest_safe')chooseSurvivalDecision(this.s,{strategy:'rest_safe',reason:why,
            reason_code:'one_logoff_per_session',status:'recovering',chosen_refuge:this.hold,
            mitigation:'already logged off once this healing session; heal here to full'},{because:'one logoff per healing session'});
          return false;
        }
        // OFF ITS SPOT, THE REFUSAL MUST LEAVE SOMETHING THAT MOVES THE BODY. Scooter (t21), Ko'catan 2115, 2026-10-27:
        // the only replacement here was rest_safe, gated on a hold; a failed pull had released his, so the caller's
        // logoff_open stayed pending and un-executable, and the dispatcher "handled" it every pass for 133 s while he was
        // eaten standing still. No second logoff either way -- see spentLogoffReplacement for what it becomes instead.
        const room=this.s.world?.room?.num??null,tried=this._spentExitTried,hadHold=!!this.hold;
        // A hold the keeper itself has seen fail is given up here, so nothing downstream reads it as a working wall: the
        // ladder's trade/escape rungs refuse any body holding one, and holdWorks() is just "holding one".
        const refused=this.hold&&this.restSpotRefused?.({room:this.hold.room??room,row:this.hold.row,col:this.hold.col});
        if(refused)this.releaseHold?.(`not this healing session's spot any more (${refused}): a rest here was attacked`);
        const next=spentLogoffReplacement({active,onSpot:false,hadHold,
          exitTriedRecently:!!tried&&tried.room===room&&Date.now()-tried.at<SPENT_EXIT_RETRY_MS});
        if(next?.finish){
          if(active)finishSurvivalDecision(this.s,active.id,next.outcome,next.reason);
          this.note('logoff refused and no way to a safe spot or out: the ordinary ladder decides',{why,reason:next.reason});
        } else if(next) {
          const d=chooseSurvivalDecision(this.s,{...next,reason:why,source:'recovery'},
            {because:'one logoff per healing session, and the body is not on a safe spot',outcome:'refused'});
          this.note('not logging off again, and not on a safe spot: moving instead',{why,strategy:d.strategy,
            replaces:active?.strategy??null,mitigation:next.mitigation});
        }
        return false;
      }
      this._oneLogoffSaid=false;
    }
    this.suspendJourney(why);
    const atWall=this.adoptRecoveryWall();
    // THE OPEN FREEZE IS REFUSED AGAINST MONSTERS. Operator, 2026-09-18: "the open freeze
    // should be removed as a tactic or only ever done in PvP, it will not save you from
    // monsters."
    //
    // THIS REVERSES THE 2026-09-10 INSTRUCTION QUOTED IN `playDeadObserved`, and that
    // argument is left in place rather than deleted, because the reversal is about one of
    // its premises and not about its logic. It reasoned that off a wall the choice is not
    // healing-versus-not-healing but "an attack that ends now against one that continues".
    // That is only worth having if the bought seconds are spent on something. They are not:
    //
    //   Animal, 2026-09-17, room 599, in_safe_spot false, hold null. Frozen twelve seconds
    //   at 4/55 with vigor at 135 — never the constraint. Unfroze `before {health: 4} ->
    //   now {health: 4}`: ZERO health across the whole freeze, because a freeze recovers
    //   vigor and never health and there was no wall to turn at. Then "logoff did not
    //   establish recovery", reached for a spot five steps away, and died 1.4s later.
    //
    // And the measurement the ORIGINAL refusal was written from still stands: 2026-08-21,
    // three characters froze at 4, 10 and 13 health in a room of twelve to fifteen monsters
    // and all three died. The 2026-09-10 counter-case concedes its own characters "had no
    // way out either way" — which is an argument that the refusal did not kill them, not an
    // argument that the freeze saves anybody.
    //
    // A WALL IS STILL FINE, because there the freeze is half of a real sequence: reconnect,
    // TURN to set PFLAG_MOVED_SINCE_ENTRY, and heal. Off a wall there is no second half.
    if(!atWall){
      try { if(typeof this.fleetLogoff==='function'&&await this.fleetLogoff(why))return true; }
      catch(e) { this.note('cooperative logoff unavailable',{why:e.message}); }
      if (!sameLife()) return false;
    }
    // EXCEPT A BODY THAT CANNOT MOVE. "The ladder falls through to something that MOVES" is the refusal's whole premise,
    // and a walk-blocked body below its flee line has just been refused by every mover there is: the nearest safe spot
    // ("blocked -- every heading refused") and the way out (object_blocked). Beaker (t6), 2026-11-19, the Barloque sewers:
    // twenty-five seconds on r35c47 from 104 to 0, nothing moving. And the relog this buys is not the freeze the refusal
    // is about: playDeadObserved comes back and FLEES to the nearest reachable spot (operator, 2026-10-27), with the
    // entry grace period handed back, so the crowd that blocked the walk has to notice the body again one at a time.
    const walkBlocked = !atWall ? (this.walkBlockedOverrideReason?.() ?? null) : null;
    if (walkBlocked && !this.playerThreatPresent())
      this.note('logging off in the open: walk-blocked below the flee line', { why, walk_blocked: walkBlocked,
        then: 'reconnect, then the nearest reachable safe spot with the grace period in hand' });
    if (!atWall && !this.playerThreatPresent() && !walkBlocked) {

      this.note('refusing to play dead in the open — it does not work on monsters', {
        why, health: s.client?.vitals?.()?.health?.value ?? null,
        at_wall: false, players_here: false,
        note: 'a freeze recovers vigor and never health, and off a wall there is no turn to ' +
              'arm regeneration with. The ladder falls through to something that MOVES',
      });
      // AND IT MUST LEAVE AN ACTIONABLE DECISION BEHIND, which the first version of this did
      // not. A caller that has already chosen `logoff_open` gets `false` back, and if nothing
      // replaces that decision the character sits on a strategy we have just refused to carry
      // out — refusing the freeze and then stranding the body is worse than freezing. The
      // failed-logoff path below chooses exactly this replacement; a refusal is a failure that
      // happened earlier, so it gets the same treatment.
      chooseSurvivalDecision(s, {
        strategy: 'nearest_refuge',
        reason: 'the open freeze does not work on monsters',
        reason_code: 'open_freeze_refused',
        mitigation: 'find a wall the formula accepts, or leave the room',
      }, { because: 'playing dead off a wall recovers vigor and never health', outcome: 'failed' });
      return false;
    }
    // THE ORDER IS PAUSED, WITH ITS ISSUER. This used to build the note by hand with no origin, no
    // guard and no options, so the resume came back as the keeper's own journey and a FleetScript
    // walk waiting on it could not recognise its order (Robin, 2026-11-05, walk to 713). One
    // definition: suspendJourney (which refuses a journey its caller cancelled).
    this.suspendJourney(why);
    if (atWall && this.hold?.reclaimed && this.turnedAt>=this.hold.takenAt
        && !(s.damagedAt>this.turnedAt)) {
      const active=currentSurvivalDecision(s);
      if (active?.strategy!=='rest_safe') chooseSurvivalDecision(s,{strategy:'rest_safe',reason:why,
        reason_code:'healing_already_armed',status:'recovering',chosen_refuge:this.hold,
        mitigation:'already logged back in and turned at this wall; preserve the running health timer'},
        {because:'logoff already accomplished; continue healing'});
      this.survivalInterruptedPass=this.passes;
      s.cancelMovement?.(null,'continue healing at the safe wall',{preserveId:currentSurvivalDecision(s)?.id,origin:keeperOrigin('play_dead')});
      return false;
    }
    const declined=this.logoffDeclined(why,atWall);
    if (declined) {
      const active=currentSurvivalDecision(s);
      if (active?.strategy!=='rest_safe') chooseSurvivalDecision(s,{strategy:'rest_safe',reason:why,
        reason_code:declined.code,status:'recovering',chosen_refuge:this.hold,
        mitigation:declined.why},{because:'a logoff would buy nothing here; rest at the wall'});
      // A reconnect clears PFLAG_MOVED_SINCE_ENTRY and only a turn sets it again; if the
      // last thing we did here was come back, the turn is still owed before rest pays.
      const rest=currentSurvivalDecision(s);
      if (rest?.strategy==='rest_safe' && this.rejoinedAt>(this.turnedAt??0))
        updateSurvivalDecision(s,rest.id,{phase:'turn_required'});
      this.survivalInterruptedPass=this.passes;
      s.cancelMovement?.(null,'rest at the safe wall instead of logging off',{preserveId:currentSurvivalDecision(s)?.id,origin:keeperOrigin('play_dead')});
      return false;
    }
    let d=currentSurvivalDecision(s);
    const strategy=atWall?'logoff_safe':'logoff_open';
    if (!d || d.strategy!==strategy || d.status!=='pending') d=chooseSurvivalDecision(s,{
      strategy,reason:why,reason_code:atWall?'safe_wall_top_priority':'break_engagement',
      chosen_refuge:atWall?this.hold:null},
      {because:atWall?'logoff is the first choice at the current safe wall':why,
        outcome:d?.arrived_at?'arrived':'cancelled'});
    updateSurvivalDecision(s,d.id,{status:'active',activated_at:Date.now(),path:[],path_length:0,
      path_source:'stationary logoff/reconnect',selected_at:Date.now()});
    let did=false;
    try { did=await this.playDeadObserved(why,d.id,{override}); }
    catch(e) { this.note('play dead failed',{why:e.message}); }
    if (!did && !sameLife()) return false;
    if(currentSurvivalDecision(s)?.id===d.id) {
      if(did) updateSurvivalDecision(s,d.id,{status:'recovering',
        phase:this.frozenUntil>Date.now()?'frozen_without_action'
          :atWall?(this.turnedAt>=this.hold?.takenAt?'reconnected_turn_and_heal':'turn_required'):'frozen_without_action'});
      else {
        chooseSurvivalDecision(s,{strategy:'nearest_refuge',reason:'logoff did not establish recovery',
          reason_code:'logoff_failed',mitigation:'seek another refuge before retrying'},
          {because:'logoff failed or made no progress',outcome:'failed'});
        // The failed logoff does not make a different refuge action unsafe to try.
        // continueSurvivalDecision drains this replacement in the current pass.
      }
    }
    return did;
  }

  // NOTHING LEFT TO FLEE WITH. The healing session's one logoff is spent, the refuge search has already failed here and
  // the exit was just tried from this room (leaveRoomForRecovery stamps _spentExitTried before it walks) -- and the body
  // is still here, off any recovery wall. Every flee this keeper owns has been asked and answered no; passFightBack reads
  // this to stop stepping aside "because fleeing outranks it" when there is no flee. Scooter's exit to 2115 stood on the
  // very square a dragonfly was standing on.
  spentAndCornered(now=Date.now()) {
    const room=this.s?.world?.room?.num??null,tried=this._spentExitTried;
    if(!tried||tried.room!==room||now-tried.at>=SPENT_EXIT_RETRY_MS)return false;
    if(mayLogoff(String(this.s?.name??'')))return false;
    let wall=null;try{wall=this.currentRecoveryWall?.();}catch{wall=null;}
    return !wall;
  }

  // IS THE BODY ON ITS ONE SPOT? Asked inside a spent healing session (playDead), where the answer decides between "keep
  // the spot and heal" and "flee". On the held square, or standing on a recovery wall (adopted as the hold, as playDead's
  // own logoff path adopts it). A hold the body has been pushed or pulled off is NOT its spot: pinning that body to
  // "rest here" is what left Scooter standing in the open. An unknown position with a hold keeps the old answer -- not
  // knowing where we are is not evidence of having left. A PREDICTED square is compared like a confirmed one: it is the
  // client's own estimate and was what Scooter's trace carried throughout; the coarse square is what is asked.
  //
  // AND A SPOT THAT HAS FAILED IS NOT THE SPOT, whoever is standing on it. Scooter (t21), Ko'catan 2125, 2026-10-27
  // 16:18-16:20: his hold r17c1 leaked -- a dragonfly at r16c1 hit him while he rested there, so the rest was recorded
  // as failed (noteFailedRestSpot) and the dispatcher would no longer rest on it ("recovery is no longer at a safe
  // wall"). It sent him for a wall 27 steps away through the swarm (object_blocked), the replacement logoff was refused
  // (spent session), and this answered "on the held square" -- so rest_safe again, on the square that had just failed.
  // That cycle ran once a second for 80 s and ended every pass inside the dispatcher: never a swing, and the exit to
  // 2115 one square away was taken only at 7/94, after a blow knocked him off the hold. The keeper's own evidence
  // against the square (restSpotRefused: a failed rest, or a monster on it) now outranks standing on it, so the refusal
  // moves the body (nearest refuge, then out by the exit). Poison does not condemn a square here: restUntil never records
  // poison as an attack, and the one path that can (a freeze broken by health loss, checkFreeze) already gives the hold
  // up itself -- so "shelter in place while poisoned" is unchanged.
  // THE SPENT SESSION'S WALL, WHEN THE ATTACKERS REACH IT (m59-healing-session.mjs spentWallVerdict). The one place that
  // answers it, asked by playDead on its spot and by restBroken when a rest there is broken by an attack: the evidence is
  // live (something in melee reach, health lost in the last SPENT_WALL_HIT_MS, not poisoned), the square is condemned
  // (noteFailedRestSpot, so sessionSpotHere and currentRecoveryWall stop naming it) and the hold given up, and the decision
  // becomes leave_room -- the existing exit rung, with the confinement and the critical-health edge pass it already obeys.
  // At or above SPENT_WALL_FIGHT_FRAC health (Clifford, 2026-12-11) the wall is still condemned and the hold given up, but
  // the decision is only finished: a healthy body fights back where it stands instead of walking out of its farm. Not in
  // a crowd (crowded(), every attackable body counted, 2026-12-11): that is where the keeper stops trusting a fight, so
  // a crowded body leaves at any health, as it did before the health line.
  // Returns true when it acted. `policy.leaveReachedWall: false` restores the old sit-still answer.
  leaveReachedWall(why, active = currentSurvivalDecision(this.s), { onSpot = true, interruptedByAttack = false } = {}) {
    if (this.policy?.leaveReachedWall === false) return false;
    const s = this.s, c = s?.client, me = String(s?.name ?? ''), room = s?.world?.room?.num ?? null;
    if (mayLogoff(me)) return false;
    let inReach = 0;
    try { inReach = (this.inReachOfUs?.() ?? []).length; } catch { inReach = 0; }
    const hitAgoMs = interruptedByAttack ? 0 : (Number.isFinite(s?.damagedAt) ? Date.now() - s.damagedAt : null);
    const tried = this._spentExitTried;
    // How long the body has held this wall: a hit older than that was taken walking to it (Zheng He, 2026-12-10).
    const heldMs = Number.isFinite(this.hold?.takenAt) ? Math.max(0, Date.now() - this.hold.takenAt) : null;
    // Health now: a body this healthy fights back instead of leaving (Clifford, 2026-12-11). null when unknown.
    const frac = pct(c?.vitals?.()?.health);
    // ...unless the room is crowded, where no fight is trusted (2026-12-11, crowd amendment). Every attackable body
    // counts (forFighting false): leaving is a question about walking. Unknown is not crowded, as crowded() answers.
    let crowded = false;
    try { crowded = this.crowded?.() === true; } catch { crowded = false; }
    const v = spentWallVerdict({ spent: true, onSpot, inReach, hitAgoMs, poisoned: !!c?.poisoned?.(), heldMs,
      frac: Number.isFinite(frac) ? frac : null, crowded,
      exitTriedRecently: !!tried && tried.room === room && Date.now() - tried.at < SPENT_EXIT_RETRY_MS });
    if (!v) return false;
    // Either answer gives the wall up: it is reached, whatever the body's health.
    const h = this.hold;
    if (h) {
      this.noteFailedRestSpot?.(h.room ?? room, h.col, h.row);
      this.releaseHold?.('attackers reach this wall and the session logoff is spent');
    }
    if (v.finish) {
      if (active) finishSurvivalDecision(s, active.id, v.outcome, v.reason);
      this.note('attackers reach this wall and the logoff is spent, but not leaving: the ordinary ladder decides',
        { why, in_reach: inReach, health: Number.isFinite(frac) ? Math.round(frac * 100) / 100 : null, crowded,
          reason: v.reason });
      return true;
    }
    const { finish: _f, outcome: _o, ...decision } = v;
    const d = chooseSurvivalDecision(s, { ...decision, reason: why, source: 'recovery' },
      { because: 'one logoff per healing session, and attackers reach this wall', outcome: 'refused' });
    this.note('attackers reach this wall and the session logoff is spent: leaving the room', {
      why, strategy: d?.strategy ?? decision.strategy, in_reach: inReach, hit_ago_ms: hitAgoMs,
      health: Number.isFinite(frac) ? Math.round(frac * 100) / 100 : null, crowded,
      wall: h ? { room: h.room ?? room, row: h.row, col: h.col } : null,
      rule: 'operator 2026-12-10: once the one logoff is spent and attackers can still reach the wall, leave the room' });
    return true;
  }

  sessionSpotHere() {
    const me=this.s?.client?.self,h=this.hold,room=this.s?.world?.room?.num;
    if (!this.recoveryRangedCoverAt(me)) return false;
    if(h&&this.restSpotRefused?.({room:h.room??room,row:h.row,col:h.col}))return false;
    if(h&&(!me||!Number.isFinite(me.row)||!Number.isFinite(me.col)))return true;
    if(h&&(h.room==null||room==null||Number(h.room)===Number(room))&&h.row===me.row&&h.col===me.col)return true;
    let wall=null;try{wall=this.currentRecoveryWall?.();}catch{wall=null;}
    if(!wall)return false;
    try{return !!this.adoptRecoveryWall?.();}catch{return false;}
  }

  // WHETHER A LOGOFF AT THIS WALL WOULD BUY ANYTHING. See LOGOFF_UNDER_ATTACK_MS for the
  // server's side of the bargain. Returns null to allow it, or {code, why} to rest instead.
  //
  // Only ever consulted AT a wall: the open freeze is already refused against monsters above,
  // and with a player in the room a logoff is the answer to a person, so both of those pass.
  // Below the flee line the "is anything hitting us" window is wider, because a body that
  // hurt should not bet on a quiet six seconds — but even there, nothing hitting us at a
  // wall that holds is a character that should be resting, not reconnecting.
  logoffDeclined(why, atWall) {
    if (!atWall || this.playerThreatPresent()) return null;
    const s=this.s,now=Date.now();
    const frac=pct(s.client?.vitals?.()?.health);
    let fleeAt=null; try { fleeAt=this.safety()?.fleeAt; } catch { /* no policy yet */ }
    fleeAt ??= this.policy?.fleeBelow ?? 0.35;
    const low=frac!=null && frac<fleeAt;
    const hitAgo=now-(s.damagedAt||0);
    const loggedIn=Math.max(s.loggedInAt||0,this.rejoinedAt||0);
    let out=null;
    if (hitAgo>=(low?3:1)*LOGOFF_UNDER_ATTACK_MS)
      out={code:'logoff_not_under_attack',
        why:'nothing has hit us for '+Math.round(hitAgo/1000)+'s, so there is no attack for a logoff to stop — '+
            'rest at the wall; every logoff outside an inn is a roll against the logoff-penalty ghost'};
    else if (!low && loggedIn && now-loggedIn<LOGOFF_REFRESH_MS)
      out={code:'logoff_too_soon',
        why:'logged in '+Math.round((now-loggedIn)/1000)+'s ago and above the flee line — a logoff this soon keeps the '+
            'previous ghost\'s penalty deadline; reserved for below '+Math.round(fleeAt*100)+'%'};
    if (!out) return null;
    this.tally.logoffs_declined=(this.tally.logoffs_declined||0)+1;
    // Once per half-minute per reason: this is asked every pass while a character rests.
    if (this._logoffDeclinedNote?.code!==out.code || now-this._logoffDeclinedNote.at>30_000) {
      this._logoffDeclinedNote={code:out.code,at:now};
      this.note('not logging off — resting at the wall instead',{wanted_to:why,code:out.code,why:out.why,
        health:s.client?.vitals?.()?.health?.value??null,hit_ms_ago:Number.isFinite(hitAgo)?hitAgo:null,
        logged_in_ms_ago:loggedIn?now-loggedIn:null});
    }
    return out;
  }

  async playDeadObserved(why, decisionId, { override = null } = {}) {
    const s = this.s;
    const client = s.client, room = s.world?.room?.num, life = s.lifeBoundary ?? 0;

    // THE LOGOFF IS THE ANSWER, AND IT NO LONGER ASKS PERMISSION. Operator, 2026-09-10:
    //
    //   "implement fall throughs to the singular correct behavior that would have saved any
    //    character that died in this window: the preexisting play_dead() -- it is universally the
    //    best survival mechanism available... everything else in our codebase is wrong about how
    //    to get monsters to stop attacking you. There is truly only one way: The play_dead."
    //
    // WHAT THIS REPLACED, and the argument is kept because it is the reason the refusal existed.
    // This verb used to require `holdWorks()` -- a hold, which came from the safe-spot BOOK -- on
    // the reasoning that a freeze recovers VIGOR and never health (the logoff flag stops
    // HealthTimer with everything else), so off a wall it hands the room several free seconds and
    // changes nothing. The measurement behind it was real: 2026-08-21, shadow fleet, Twisted Wood
    // corridor, three characters froze at 4, 10 and 13 health in rooms of twelve to fifteen
    // monsters and all three died.
    //
    // WHY THAT ARGUMENT IS STILL TRUE AND STILL THE WRONG CONCLUSION. It compares a freeze
    // against a rescue, and the character does not have one. The logoff makes the attacker STOP
    // AT ONCE -- the operator, on the alternative: "waiting and hoping can let the enemy continue
    // attacking for up to dozens of seconds". So the choice off a wall is not between healing
    // and not healing, it is between an attack that ends now and an attack that continues. The
    // three that died in the corridor were not killed by freezing; they were characters with no
    // way out either way, and the refusal that was written from their deaths then spent two more
    // characters tonight: Camilla and Rizzo died in Ukgoth with `at_a_safe_wall: null`, which is
    // exactly the state in which this verb answered no.
    //
    // AND THE LEDGER IS OUT OF IT ENTIRELY. Operator, same message: "do *not* consult the safe
    // spot ledger regarding safe walls, use the formula". A hold proved from the book is a claim
    // that a square held BEFORE, which is not a claim that it holds now -- room 39 has 132 squares
    // tested and zero that held without later failing. Whether a square shelters is geometry, and
    // geometry is answered by `safeWalls`/`exposureAt` at the moment of asking.
    //
    // The one guard that remains is below and is about our OWN state, not about permission: a
    // reconnect clears PFLAG_MOVED_SINCE_ENTRY, so freezing again from a spot we have already
    // come back to and armed would undo the only thing making the last freeze worth anything.
    // WE ARE ALREADY BEHIND THE WALL WITH THE CLOCK RUNNING. DO NOT STOP IT.
    //
    // A reconnect clears PFLAG_MOVED_SINCE_ENTRY, so freezing again from a spot we have
    // already come back to and turned on would UNDO the one thing that made the last
    // freeze worth anything — we would go back to unreachable-and-healing-at-zero, which
    // is the state this whole branch exists to get out of.
    //
    // The livelock guard below catches this eventually, but only on the third attempt and
    // only by counting failures. This catches it on the first, and for the right reason:
    // there is nothing left for a freeze to buy here. Nothing can reach the square, and
    // the health timer is armed. Resting is strictly better, because it actually heals.
    if (this.hold?.reclaimed && this.turnedAt && this.turnedAt >= this.hold.takenAt
        && !(s.damagedAt>this.turnedAt)) {
      this.note('not freezing again — we are on the spot and already healing', {
        health: s.client?.vitals?.()?.health?.value ?? null,
        where: { col: this.hold.col, row: this.hold.row },
        armed_ms_ago: Date.now() - this.turnedAt,
        why: 'logging off would clear the moved-since-entry flag this spot was reclaimed to ' +
             'set, and playing dead recovers vigor and never health. Rest here instead.' });
      return false;      // the caller falls through to resting, which is what we want
    }

    // A FREEZE THAT CHANGED NOTHING MUST NOT BE REPEATED.
    //
    // Freezing buys safety by not acting, and the same flag that keeps the monsters
    // off also keeps HealthTimer off — so it recovers vigor and NEVER health. That is
    // the right trade exactly once. Do it twice from the same health and it is a
    // livelock: wake, see the same danger, freeze again, for ever, at four health,
    // reporting a sensible-looking journal line every eight seconds.
    //
    // So: remember the health we last froze at. If we are back here no better off,
    // the freeze is not working and the answer has to be something that moves.
    const nowHp = s.client?.vitals?.()?.health?.value ?? null;
    if (this.frozeAt != null && nowHp != null && nowHp <= this.frozeAt && !this.currentRecoveryWall()) {
      this.freezesWithoutGain = (this.freezesWithoutGain || 0) + 1;
      if (this.freezesWithoutGain >= 2) {
        this.note('refusing to freeze again — it is not helping', {
          health: nowHp, froze_at: this.frozeAt, times: this.freezesWithoutGain,
          why: 'playing dead recovers vigor and never health, so repeating it from the same ' +
               'health cannot ever end. Something that moves has to happen instead.' });
        return false;      // the caller falls through to withdrawing or resting
      }
    } else this.freezesWithoutGain = 0;
    this.frozeAt = nowHp;

    // TELL THE PILOT NOW, BEFORE THE RECONNECT — this is the only free moment there is.
    //
    // Speaking is not unconditionally an action. UserSayGroup, the handler behind a tell,
    // opens with:
    //
    //   % User took an action!  Wake any AIs in the room to the user's presence!
    //   if NOT (piFlags & PFLAG_MOVED_SINCE_ENTRY)
    //   { Send(self,@NotifyMonstersOfPresence); }        user.kod:4171
    //
    // The wake is GATED on the grace-period flag being clear. Right here the character
    // has been walking and swinging for minutes, so the flag is already set and the
    // branch does not run: the tell costs a point of mana and nothing else.
    //
    // Two lines further down, reconnect() re-enters the world and CLEARS that flag, and
    // from then until the unfreeze every word is a wake-up call to the whole room. So
    // "during the freeze" is precisely the window where a tell would kill the character
    // it is reporting on — and this, the moment the decision is taken, is both free and
    // the earliest the news can possibly travel. The character then sits still for ninety
    // seconds, which is time enough to walk over and watch it.
    this.debug = {
      what: 'frozen', label: DEBUG_STATES['frozen'], at: Date.now(), pass: this.passes,
      room: this.s.world?.room?.name ?? null, room_num: this.s.world?.room?.num ?? null,
      col: s.client?.self?.col ?? null, row: s.client?.self?.row ?? null,
      grid: this.s.world?.geometry ? { rows: this.s.world.geometry.rows, cols: this.s.world.geometry.cols } : null,
      bearing: this.s.world?.geometry && s.client?.self
        ? bearingIn(s.client.self.row, s.client.self.col,
                    this.s.world.geometry.rows, this.s.world.geometry.cols) : null,
      doing: 'about to play dead', mode: this.mode, hunting: this.policy.hunt ?? null,
      health: nowHp, health_max: s.client?.vitals?.()?.health?.max ?? null,
      vigor: vigorOf(s.client?.vitals?.() ?? {}), rest_ceiling: REST_VIGOR_CAP * skills.VIGOR_MAX,
      monsters: s.client?.room ? [...s.client.room.objects.values()].filter(o =>
        o.id !== s.client.selfId && (o.flags & OF.ATTACKABLE) && !(o.flags & OF.PLAYER)).length : null,
      detail: { why, freeze_s: Math.round((this.policy.freezeMs ?? 90_000) / 1000),
                froze_at: this.frozeAt, times: this.freezesWithoutGain ?? 0,
                note: 'sent BEFORE the logoff — during the freeze a tell would wake the room' },
    };
    await this.tellPilot(this.debug).catch(() => {});
    // The paced tell can outlive a death or a newer recovery. Lew was already
    // in the Underworld when an old Ocean recovery spent his next logout.
    if (s.client !== client || s.world?.room?.num !== room || room === 1 || (s.lifeBoundary ?? 0) !== life ||
        client?.vitals?.()?.health?.value === 0 || currentSurvivalDecision(s)?.id !== decisionId) return false;
    // Keep our own copy: rejoin() renumbers everything, and observe() will not have
    // run again by the time we need to know where we were standing.
    const spot = this.hold ? { ...this.hold } : null;
    const inSpot = this.holdWorks();
    this.note('LOGGING OFF TO AVOID DYING', {
      why, health: s.client?.vitals?.()?.health,
      in_safe_spot: inSpot || undefined,
      how: inSpot
        ? 'disconnect, reconnect, and then deliberately turn — we come back standing in a spot ' +
          'nothing can reach us in, so waking the room costs nothing and buys the health timer'
        : 'disconnect, wait, reconnect, and then do NOTHING that counts as an action' });
    this.tally.logoffs = (this.tally.logoffs || 0) + 1;
    this.doing = 'recovering';
    // Invalidate the outstanding walk BEFORE reconnecting. Otherwise its next leg
    // immediately wakes the monsters the reconnect just put to sleep.
    this.survivalInterruptedPass = this.passes;
    s.cancelMovement?.(null, 'playing dead to avoid dying', {preserveId:decisionId,origin:keeperOrigin('play_dead')});

    const d = currentSurvivalDecision(s), before = client.vitals?.()?.health;
    const bodyId = client.selfId, roomId = client.room?.id;
    const canProveRecovery = room === 552 && this.mode === 'farm' && this.oceanRangedRecoveryEnabled() &&
      d?.id === decisionId && d.strategy === 'logoff_safe' && typeof d.epoch === 'string' &&
      !!spot && spot.room === room && client.self?.id === bodyId &&
      Number.isSafeInteger(bodyId) && Number.isSafeInteger(roomId) &&
      before?.value > 0 && before.value < before.max && client.ailments?.()?.length === 0;
    this._safeLogoffRecovery = null;
    const session = noteLogoff(String(s.name ?? ''), { why, room, override }); // the one this session (or its one override)
    const came = await this.reconnect('logging off rather than dying');
    if (!came.ok) {
      this.note('reconnect after logoff failed', { why: came.why });
      return false;
    }

    if (spot) {
      const me = s.client?.self;
      const back = me && me.col === spot.col && me.row === spot.row
        && s.world?.room?.num === spot.room && this.currentRecoveryWall();
      if (back) {
        const returned = s.client, returnedAt = this.rejoinedAt, generation = s.movementGeneration;
        const returnedHealth = returned.vitals?.()?.health;
        const reclaimedHold = this.hold = { ...spot, takenAt: Date.now(), quietMs: 0, reclaimed: true };
        this.tally.mulligans = (this.tally.mulligans || 0) + 1;

        // TURN. NOW. THIS IS THE WHOLE REASON A SAFE SPOT IS WORTH ANYTHING.
        //
        // A reconnect is a fresh entry into the room, so PFLAG_MOVED_SINCE_ENTRY comes
        // back CLEAR and HealthTimer awards nothing until something sets it again
        // (player.kod:5613). That is the same trade playing dead already made — safety
        // bought by not acting — and out in the open there is no way out of it, because
        // the only thing that arms the timer is moving and moving is what gets you hit.
        //
        // On a safe spot there is a way out, and it is the entire point of the spot: a
        // TURN sets the flag and gives up no ground. Nothing can reach this square, so
        // waking the room costs exactly nothing and buys the health timer. Standing here
        // unarmed is being unreachable and healing at zero — which looks identical to
        // working, and is how a character sits behind a wall that holds perfectly at four
        // health until something eventually changes around it.
        //
        // It happens HERE rather than being left to the rest branch on some later pass,
        // because there is no later pass at this health: playing dead recovers vigor and
        // never health, so the next round is still doomed and still sheltered and logs
        // off again. The turn only ever arrived on the third attempt, after
        // freezesWithoutGain tripped — two wasted logoffs at the health that could least
        // afford them.
        //
        // A native Hold can silently refuse the turn. Verify before stamping
        // the timer as armed so the recovery decision retains the retry.
        const armed = await turnAtProvedRefuge(s, { stationaryWall:()=>this.currentRecoveryWall(),
          shouldCancel:()=>this.hold!==reclaimedHold || currentSurvivalDecision(s)!==d }).catch(e=>({confirmed:false,reason:e.message}));
        if (armed.confirmed) this.turnedAt = Date.now();
        // Only this successful, stationary reconnect can supply the post-logoff low reading.
        // The proof is process-local and cannot survive a later reconnect or keeper handoff.
        if (armed.confirmed && canProveRecovery && session?.logoffs === 1 && returned !== client &&
            s.live && s.client === returned && s.client.combatReady === true && s.client.ailments?.()?.length === 0 &&
            returned.selfId === bodyId && returned.self?.id === bodyId && returned.room?.id === roomId &&
            s.world?.room?.num === room && (s.lifeBoundary ?? 0) === life && s.movementGeneration === generation &&
            this.hold === reclaimedHold && currentSurvivalDecision(s) === d &&
            returnedHealth?.max === before.max && returnedHealth.value >= before.value &&
            returnedHealth.value < returnedHealth.max && returnedAt > session.last_logoff_at) {
          this._safeLogoffRecovery = {
            decision: d, decisionId, epoch: d.epoch, client: returned, bodyId, roomId, life, generation,
            hold: reclaimedHold, logoffAt: session.last_logoff_at, returnedAt, returnedHealth: { ...returnedHealth },
          };
        }

        this.note('back on the safe spot', {
          where: { col: spot.col, row: spot.row },
          turned: armed.confirmed === true, facing: armed.confirmed ? returned.self.degrees : null,
          plan: armed.confirmed
            ? 'health regeneration is armed and nothing can reach this square — rest to full here'
            : 'REST WILL PAY NOTHING until something sets the moved-since-entry flag',
          why: armed.confirmed
            ? 'a reconnect clears PFLAG_MOVED_SINCE_ENTRY, and a turn is the only thing that ' +
              'sets it again without giving up the square the walls are protecting'
            : 'the turn did not go through: ' + armed.reason });
        // A turn that did not go through leaves us unreachable and healing at zero, which
        // is not a state to sit in quietly. Say so, and let the rest branch try again.
        if (!armed.confirmed) this.noProgress('back on the safe spot but could not turn to arm healing');
        return true;
      }
      // We came back somewhere else. Say so rather than carry on believing in a
      // square we are not standing on — every branch above trusts this flag.
      this.hold = null;
      this.note('did not come back on the safe spot', {
        expected: { col: spot.col, row: spot.row },
        actually: me ? { col: me.col, row: me.row } : null,
        why: 'fleeing to the nearest reachable safe spot rather than standing still' });
    }

    // BACK IN THE WORLD AND NOT ON A SAFE SPOT: FLEE TO ONE, NEVER STAND STILL. Operator, 2026-10-27: "if it logs in and
    // it's not in a safe spot it basically should never stay still: the log-off for protection behaviors best conditions
    // is on a safe spot to rest, anything else should flee to the safe spot to try to the nearest reachable heal spot
    // there". This replaces the open freeze that used to follow (rest only, no movement for freezeMs), which recovers
    // vigor and never health. The arrival does not log off again: this healing session's one logoff is spent
    // (m59-healing-session.mjs), so playDead at the spot declines and the body rests there.
    if (!this.operatorSurvivalStandDown()) {
      this.frozenUntil = null; this.freezeSample = null;
      this.note('relogged off a safe spot: fleeing to the nearest reachable one', {
        room: s.world?.room?.num ?? null, health: s.client?.vitals?.()?.health?.value ?? null });
      const fled = await this.takeRecoverySpot('relogged off a safe spot: the nearest reachable heal spot')
        .catch(e => ({ took: false, why: e.message }));
      if (fled?.took || fled?.cancelled) return true;
      this.note('no safe spot reached after the relog', { why: fled?.why ?? null,
        then: 'the survival ladder runs next pass and keeps looking; no second logoff this healing session' });
      return true;
    }

    // Frozen (only when the operator has stood survival down, which forbids the walk above). Rest only — no movement, no turning, no looking around, and in
    // particular no room-contents request, because anything that reads as an action
    // hands the grace period back.
    this.frozenUntil = Date.now() + (this.policy.freezeMs ?? 90_000);
    this.freezeSample = { health: s.client?.vitals?.()?.health?.value ?? null,
      room: s.world?.room?.num ?? null,
      col: s.client?.self?.col ?? null, row: s.client?.self?.row ?? null };
    this.note('playing dead', {
      until_s: Math.round((this.frozenUntil - Date.now()) / 1000),
      note: 'monsters cannot attack until this character acts; resting is not an action' });
    return true;
  }

  // Ask other players for what the game will not give us.
  //
  // Rate-limited hard, because a broadcast costs a share of max mana and a keeper
  // loops every eight seconds; unthrottled this would be indistinguishable from
  // spam, and would empty the mana bar of the very character that needs it.
  //
  // AND OFF UNLESS ASKED FOR, since 2026-08-27. Twenty-one characters on a shared server,
  // each entitled to one "if anyone can spare a flask or cast a heal on me I would be in
  // your debt" every five minutes, is a fleet begging in public — the operator saw it from
  // the other side and ordered it stopped. Everything this does BEFORE the plea (re-equip,
  // conjure a blade) still runs: those fix the post-death case by themselves and cost
  // nobody anything. Only the asking is gated, on `askForHelp: true`.
  async askForHelp(reason = null) {
    const s = this.s, c = s.need();
    const PLEA_GAP_MS = 5 * 60 * 1000;
    if (this.lastPleaAt && Date.now() - this.lastPleaAt < PLEA_GAP_MS) return;

    // NOBODY NEEDS RESCUING IN AN INN.
    //
    // Being hurt is not being in danger, and broadcasting as though it were is both
    // embarrassing and expensive — it costs a share of maximum mana and it spends
    // other players' attention on a character that is in no trouble whatsoever.
    // Isolde did it from the middle of the Limping Toad, where monsters cannot attack
    // at all. The remedy there is entirely in our own hands: move, which is what arms
    // the regeneration timer, then sit down. That reaches full health and the 80
    // vigor that resting can reach, without anybody being asked for anything.
    //
    // (The pedantic exception is an assassin's game blade, which can strike you in an
    // inn — but it costs no health, no stats and no inventory, so it is not a reason
    // to call for help either.)
    //
    // Being unarmed after a death is different and still worth asking about: no
    // amount of resting produces a sword.
    const hurtOnly = /hurt|heal|flask/i.test(reason || '');
    if (hurtOnly && this.sanctuary()) {
      if (!this.quietedPleaIn || this.quietedPleaIn !== this.s.world?.room?.num) {
        this.quietedPleaIn = this.s.world?.room?.num ?? null;
        this.note('not asking for help — we are somewhere safe', {
          room: this.s.world?.room?.name, reason,
          why: 'nothing can attack us here, so being hurt is a wait rather than an emergency: ' +
               'moving arms the health timer and resting does the rest' });
      }
      return;
    }

    await s.pacer.submit('read', () => c.requestInventory());
    await c.waitFor({ kinds: ['inventory'], timeoutMs: 3000 });

    let eq = await skills.equipBest(s, { priority: this.weaponPriorityNow(), banned: this.bannedWeaponsNow() }).catch(() => null);
    // Before asking a stranger for a blade, try the one we can make. Charity is slow,
    // uncertain, and costs another player something; the spell costs 15 mana.
    if (!eq?.wielding && await this.makeWeapon('the alternative was begging a stranger for a blade')
                                  .catch(() => false))
      eq = await skills.equipBest(s, { priority: this.weaponPriorityNow(), banned: this.bannedWeaponsNow() }).catch(() => eq);
    const armed = !!eq?.wielding;
    const where = c.rsc.get(c.roomNameRsc) || 'somewhere';
    const hurt = /hurt|heal|flask/i.test(reason || '');
    this.note(hurt ? 'asking for a heal' : 'recovering after death',
              { armed, wielding: eq?.wielding, room: where, reason });

    // Rearming solves the post-death case by itself; being hurt never does.
    if (armed && !hurt) { this.progress('rearmed after dying'); return; }

    // THE PLEA ITSELF IS OPT-IN. Same five-minute cadence as a plea would have had, so the
    // rearm attempts above stay as far apart as they always were; and said once in the
    // journal rather than never, because "why did nobody ask" is a question somebody will
    // put to this instrument.
    if (this.policy.askForHelp !== true) {
      this.lastPleaAt = Date.now();
      this.note('not asking for help — broadcasts are off', {
        reason, armed, room: where,
        why: 'askForHelp is not set on this character, and the default since 2026-08-27 is ' +
             'silence: a fleet on a shared server does not beg in public',
      });
      this.noProgress(hurt ? 'hurt with no way to heal — regenerating on the vigor timer, not broadcasting'
                           : 'dead broke and unarmed — not broadcasting for charity; passArm buys or conjures');
      return;
    }

    const v = c.vitals()?.health;
    const name = c.me?.name || 'a traveller';
    // PLAIN HYPHENS, NOT DASHES. The wire is Latin-1 (pstr in m59-client.mjs), and
    // Buffer.from(s, 'latin1') keeps the low byte of anything it cannot encode, so an
    // em-dash (U+2014) went out as 0x14 -- a control character in the middle of the one
    // sentence other players were asked to read.
    const plea = hurt
      ? `${name} here at ${where} - I am down to ${v ? `${v.value} of ${v.max}` : 'almost no'} health ` +
        `and I have nothing to heal with. Resting brings health back slowly in these lands. ` +
        `If anyone can spare a flask or cast a heal on me I would be in your debt.`
      : `${name} here - I was killed and lost everything. I am at ${where} with no weapon ` +
        `or armour. If anyone can spare a blade or a few shillings I would be grateful, ` +
        `and I will pay it forward once I am on my feet.`;
    this.lastPleaAt = Date.now();
    try {
      await s.pacer.submit('say', () => c.broadcast(plea));
      this.note('asked for help', { channel: 'broadcast', room: where });
    } catch (e) {
      // Broadcast costs a share of max mana and is refused when squelched; the
      // room is free and someone may well be standing in the inn.
      try { await s.pacer.submit('say', () => c.say(plea)); this.note('asked for help', { channel: 'say', room: where }); }
      catch { this.note('could not ask for help', { why: e.message }); }
    }
    this.noProgress(hurt ? 'hurt with no way to heal — waiting on a passer-by'
                         : 'dead broke and unarmed — waiting on charity');
  }

  // BUY THE INGREDIENTS, NOT THE MEAL, and only while we are already at a counter.
  //
  // Buying from a vendor pays their spread, which is why this is a top-up rather than
  // the supply plan: the fleet's own herbs are free and are handled by not selling them
  // in the first place. But `create food` refuses silently without 2 ElderBerry and 2
  // Herbs, and a character stuck at 80 vigor for want of four items is losing far more
  // than the markup. Bounded by reagentTarget and by walkingMoney, so it can never eat
  // the money a character needs to get home.
  async restockReagents(seller) {
    const s = this.s, c = s.need();
    if (!purchaseEnabled(this.policy, 'food') && !purchaseEnabled(this.policy, 'reagents')) return [];
    const pending = (reason, got = []) => Object.assign(got, { pending: true, reason });
    await this.makeRoomToBuy(seller?.id ?? seller).catch(() => {});
    if (this.travelInterrupted()) return pending('paused for survival');
    const before = c.evSeq;
    await s.pacer.submit('buy', () => c.buy(seller.id ?? seller));
    const ev = await c.waitFor({ since: before, kinds: ['shop', 'message'], timeoutMs: 4000 });
    const shop = ev.events?.find(e => e.kind === 'shop');
    if (!shop) return pending('waiting for merchant prices');
    this.purchasePrices ??= new Map();
    for (const item of shop.items ?? [])
      if (Number.isFinite(item.cost) && item.cost >= 0)
        this.purchasePrices.set(purchaseKey(item.name), item.cost);
    // THE NAME OF THE COUNTER WE ARE AT, so a farm town buys from it only what it lists for IT (m59-farm-town.mjs).
    const sellerName = seller?.nameRsc != null ? c.rsc.get(seller.nameRsc) : null;
    const plan = this.shoppingPlan({ kind: 'restock', items: shop.items ?? [], seller: sellerName });
    this.postShoppingPlan(plan);
    if (plan.unpriced.length) return pending('merchant price unreadable');
    if (!plan.lines.length) return [];
    const room = s.world?.room?.num;
    const funded = await this.ensurePurchaseFunds(plan);
    // Leaving the shop invalidates its seller and item IDs. Retry this purchase
    // after returning and reading a fresh quote, even if the bank supplied all cash.
    if (!funded.ready || funded.moved) return pending(funded.reason ?? 'return to merchant after banking');
    const count = name => this.packAsItems().filter(i => purchaseKey(i.name) === purchaseKey(name))
      .reduce((n, i) => n + i.amount, 0);
    const got = [];
    const byId = new Map(plan.lines.map(l => [Number(l.id), l]));
    for (const line of buyLines(plan.lines.map(l => ({ id: l.id, amount: l.amount })))) {
      if (this.travelInterrupted() || s.world?.room?.num !== room)
        return pending('purchase interrupted', got);
      const item = byId.get(line.id);
      if (this.purseNow() < item.unit_cost * line.amount + plan.reserve)
        return pending('purchase funding changed', got);
      const held = count(item.item);
      const purchaseBefore = c.evSeq;
      await s.pacer.submit('buy', () => c.buyItems(shop.sellerId, [line]));
      const inventoryBefore = c.evSeq;
      await s.pacer.submit('read', () => c.requestInventory());
      await c.waitFor({ since: inventoryBefore, kinds: ['inventory'], timeoutMs: 3000 });
      const gained = Math.min(line.amount, Math.max(0, count(item.item) - held));
      for (let n = 0; n < gained; n++) {
        got.push(`${item.item} @${item.unit_cost}`);
        this.recordPurchase(item.item, item.unit_cost, {
          kind: skills.shareKind(item.item) || (isFood(item.item) ? 'food' : null),
          from: seller?.nameRsc ? c.rsc.get(seller.nameRsc) : null,
          why: 'the posted shopping list, funded before purchase' });
      }
      if (gained < line.amount) {
        const refusal = (c.eventsSince?.(purchaseBefore) ?? []).find(e =>
          (e.kind === 'message' || (e.kind === 'said' && e.speaker === shop.sellerId)) &&
          /unable to give you[\s\S]*perhaps you carry too much/i.test(e.text ?? ''));
        if (refusal) {
          // Pending repeats this step every five seconds with the same full pack.
          // A confirmed capacity refusal ends this visit; missing receipts still retry.
          this.note('shopping stopped — merchant refused the carried load', { item: item.item, said: refusal.text });
          return got;
        }
        return pending('merchant did not deliver the requested quantity', got);
      }
    }
    this.postShoppingPlan(this.shoppingPlan());
    if (got.length) this.note('restocked from the funded shopping list', { bought: got });
    return got;
  }
  // @end 1
}
