#!/usr/bin/env node
// m59-bt-farm.mjs -- behavior-tree nodes for the keeper's farm (hunting) pass.
//
// Decomposes the ~1,300-line sequential passFarm() into a tree of small,
// testable nodes. Each node has a clear precondition and a single effect.
// The tree is ticked in priority order (selector): the highest-priority
// concern that applies this pass wins, and the rest is skipped.
//
// Priority order (highest first):
//   1. provision       -- eat food if hungry
//   2. gear_upgrade    -- buy missing loadout gear when in a town
//   3. auto_retarget   -- prey pays nothing, switch
//   4. room_invalid    -- this room can't spawn the prey, travel
//   5. bags_full       -- sell/drop junk
//   6. cap_blocked     -- room at spawn cap, clear or leave
//   7. no_hunt_target  -- nothing named to hunt, hibernate
//   8. no_target_found -- empty room, wait or roam
//   9. unarmed         -- arm self
//   10. too_hurt       -- heal or ask for help
//   11. too_tired      -- rest up
//   12. safe_wall      -- take/require a wall
//   13. fight          -- engage, pull, loot
//
// Each node is a factory: it takes a keeper reference and returns a BT node.
// The blackboard (bb) carries the live session state, refreshed by
// updateBlackboard() before each tick.
//
// No broker, no I/O -- the nodes call keeper methods that do the I/O.

import {
  Selector, Sequence, Condition, Action,
  SUCCESS, FAILURE, RUNNING,
} from './m59-bt.mjs';
import { updateBlackboard } from './m59-bt-nodes.mjs';
import { opensFightFromWall } from './m59-policydiff.mjs';
import { gearUpgradeNode } from './m59-bt-gear.mjs';
import * as skills from './m59-skills.mjs';
import { beginPullProgress } from './m59-pull-progress.mjs';
import * as party from './m59-party.mjs';
import { keeperOrigin } from './m59-move-origin.mjs';
import { PLAYER_REACH } from './m59-safespots.mjs';

// The combat/rest skill set, shaped the way the nodes below consume it. This is
// the module that used to be m59-combat.mjs -- it was renamed to m59-skills.mjs
// when the bt-keeper branch merged, and these dynamic imports still pointed at the
// old name. The .catch(() => ({ skills: null })) swallowed the failed import, so
// tooTiredNode called restUntil() on undefined and the character logged "resting"
// every pass while never once sitting. Import statically and hand the nodes a
// live object instead.
const getSkills = () => skills;

// AsyncAction: wraps an async function into a BT Action node.
// The async tick() on the tree handles the awaiting.
class AsyncAction {
  constructor(fn, opts = {}) {
    this.fn = fn;
    this.key = opts.key || `aa_${Math.random().toString(36).slice(2, 10)}`;
    this._name = opts.name || 'AsyncAction';
  }
  // Synchronous tick: starts the promise, returns RUNNING.
  tick(bb) {
    if (!bb._bt) bb._bt = {};
    const slot = bb._bt[this.key];
    if (slot && slot.done) { delete bb._bt[this.key]; return slot.result; }
    if (slot && slot.promise) return RUNNING;
    const p = this.fn(bb, {});
    if (p && typeof p.then === 'function') {
      bb._bt[this.key] = { promise: p, done: false, result: null };
      p.then(r => { bb._bt[this.key].done = true; bb._bt[this.key].result = r; },
             e => { bb._bt[this.key].done = true; bb._bt[this.key].result = FAILURE; });
      return RUNNING;
    }
    return p ?? FAILURE;
  }
  // Async tick: awaits the promise and returns its result.
  async tickAsync(bb) {
    if (!bb._bt) bb._bt = {};
    const slot = bb._bt[this.key];
    if (slot && slot.promise) {
      try {
        const result = await slot.promise;
        delete bb._bt[this.key];
        return result;
      } catch {
        delete bb._bt[this.key];
        return FAILURE;
      }
    }
    const p = this.fn(bb, {});
    if (p && typeof p.then === 'function') {
      try { return await p; } catch { return FAILURE; }
    }
    return p ?? FAILURE;
  }
}

// Helper: create an AsyncAction from an async function
const asyncAction = (fn, opts) => new AsyncAction(fn, opts);

// ---------------------------------------------------------------------------
// Helper: read vitals from the blackboard
// ---------------------------------------------------------------------------

function vitals(bb) {
  return bb.session?.s?.client?.vitals?.() ?? {};
}
function hpFrac(bb) {
  const v = vitals(bb);
  return v.health?.max ? v.health.value / v.health.max : null;
}
function vigorOf(bb) {
  const v = vitals(bb);
  return v.vigor?.value ?? null;
}

// ---------------------------------------------------------------------------
// Node: provision (eat food if hungry)
// ---------------------------------------------------------------------------

export function provisionNode(keeper) {
  return asyncAction(async (bb) => {
    const plan = keeper._btFarmStrategy();
    const result = await keeper.provision(plan, vitals(bb));
    // 'ate'  -- a real meal raised the vigor; the pass is spent.
    // 'waiting' -- provision is deliberately holding the pass so the stomach can
    //   drain and the character can eat its way up to the fight floor. Treating this
    //   as FAILURE (the old behaviour) let the tooTired node run next, but resting is a
    //   no-op when the character is already above the resting cap, so the pass spun at
    //   "too tired to start a fight" for ever while the larder sat full. Let it through.
    if (result === 'ate' || result === 'waiting') {
      return SUCCESS;
    }
    // false -- nothing to eat and nothing to make it from; fall through to the fight
    //   gate, which decides whether the character can set out at its current vigor.
    return FAILURE;
  });
}

// ---------------------------------------------------------------------------
// Node: auto_retarget (prey pays nothing, switch)
// ---------------------------------------------------------------------------

export function autoRetargetNode(keeper) {
  return asyncAction(async (bb) => {
    const p = keeper.policy;
    if (!p.purpose || !p.hunt) return FAILURE;
    const yc = keeper.yieldCheck();
    if (!yc || yc.paying !== false) return FAILURE;

    const { loadSpawns, scorePrey } = await import('./m59-spawns.mjs');
    const spawns = loadSpawns(keeper._btFarmSpawnFile());
    const maxHealth = keeper.s.client?.vitals?.()?.health?.max ?? 0;
    const stamina = keeper.s.client?.statsById?.get?.('stamina')?.value;
    if (!spawns || !maxHealth) return FAILURE;

    const result = scorePrey(spawns, {
      maxHealth,
      stamina: Number.isFinite(stamina) && stamina > 0 ? stamina : 0,
      purpose: p.purpose,
      goals: p.goals ?? [],
      over: typeof p.maxThreatOver === 'number' ? p.maxThreatOver : 20,
      limit: 1,
      want: p.karma ?? null,
    });
    const best = result.candidates?.[0];
    if (!best || best.creature === p.hunt) return FAILURE;

    keeper.note('auto-retarget: prey pays nothing, switching', {
      was: p.hunt, now: best.creature,
      reason: (yc.why ? [].concat(yc.why).join('; ') : 'yieldCheck: paying=false'),
      best_room: best.best_room,
      purpose: p.purpose,
    });
    p.hunt = best.creature;
    if (p.assignedRoom != null) {
      keeper.note('auto-retarget: clearing assignedRoom that was for old prey', {
        cleared: p.assignedRoom });
      p.assignedRoom = null;
    }
    keeper.unreachable.clear();
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: room_invalid (this room can't spawn the prey, travel)
// ---------------------------------------------------------------------------

export function roomInvalidNode(keeper) {
  return asyncAction(async (bb) => {
    const room = bb.room;
    if (!room) return FAILURE;
    const p = keeper.policy;

    const { loadSpawns, creatureMatchesHunt } = await import('./m59-spawns.mjs');
    const spawns = loadSpawns(keeper._btFarmSpawnFile());
    const here = (spawns?.rooms?.[room.num] || []).filter(x => x.huntable);
    const preyHere = here.some(x => creatureMatchesHunt(x, p.hunt));

    const denied = keeper._btFarmDeniedRooms();
    const offAssignment = keeper._btFarmShouldRelocate(room, denied);

    if (preyHere && !offAssignment) return FAILURE;

    const known = keeper.preyRooms(room);
    if (!known.length) return FAILURE;
    const target = known[0];

    if (!await keeper.readyToLeaveSanctuary(target.room_name)) return RUNNING;

    keeper.note(offAssignment ? 'leaving for the explicitly assigned farming room'
                              : 'this room cannot produce our prey -- leaving now', {
      room: room.name, hunting: p.hunt,
      going_to: target.room_name,
    });
    keeper.doing = 'travelling';
    const hold = await keeper.leaveHold('travelling to a room that generates our prey');
    if (hold.refused) return RUNNING;

    const r0 = await keeper.travel(target.room, { origin: keeperOrigin('bt_farm'), maxHops: 14 })
                         .catch(e => ({ arrived: false, reason: e.message }));
    if (r0.arrived) {
      keeper.homeRoom = target.room;
      keeper.emptyPasses = 0;
      keeper.progress('moved to a room that generates the prey');
    } else {
      keeper.noProgress('cannot reach anywhere that generates ' + p.hunt);
    }
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: bags_full (sell/drop junk)
// ---------------------------------------------------------------------------

export function bagsFullNode(keeper) {
  return asyncAction(async (bb) => {
    const c = bb.client;
    const p = keeper.policy;
    // Sweep broken gear first (cheap, runs on its own clock)
    await keeper.sweepBroken().catch(() => {});
    await keeper.sweepGearCondition().catch(() => {});

    if (c.inventory.length < p.maxCarry) return FAILURE;
    const freed = await keeper.makeRoom();
    keeper.note('bags full -- ' + freed.did, {
      carrying: c.inventory.length, max: p.maxCarry, ...freed.detail });
    if (freed.ok) keeper.progress('made room in bags');
    else keeper.noProgress('bags full and could not make room');
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: cap_blocked (room at spawn cap, clear or leave)
// ---------------------------------------------------------------------------

export function capBlockedNode(keeper) {
  return asyncAction(async (bb) => {
    const room = bb.room;
    if (!room || keeper.policy.clearWeak === false) return FAILURE;
    const capped = keeper.capBlockers(room);
    if (!capped?.should_clear && !(capped?.full && !capped.clearable.length && capped.blocked.length))
      return FAILURE;

    if (capped.should_clear && capped.clearable.length) {
      const target = capped.clearable[0];
      const shot = keeper._btFarmFindCreature(target.name);
      if (shot.length) {
        keeper.clearing = target.name;
        keeper.note('clearing the room so it can spawn again', {
          killing: target.name, of_them: target.count,
          room: room?.name, at_cap: `${capped.present}/${capped.cap}`,
        });
        // Fall through to the fight node by returning FAILURE
        return FAILURE;
      }
    }

    if (capped.full && !capped.clearable.length && capped.blocked.length) {
      const reason = `spawn cap ${capped.present}/${capped.cap} is occupied by ` +
        capped.blocked.map(b => `${b.count}x ${b.name}`).join(', ');
      (keeper.cappedRooms ??= new Map()).set(room.num, reason);
      keeper.note('this room is capped by things we will not fight', {
        room: room?.name, at_cap: `${capped.present}/${capped.cap}`,
      });
      const elsewhere = keeper.preyRooms(room);
      if (elsewhere.length) {
        keeper.doing = 'travelling';
        await keeper.leaveHold('leaving a room whose spawn cap cannot recover',
                               { force: true }).catch(() => {});
        const go = elsewhere[0];
        const moved = await keeper.travel(go.room, { origin: keeperOrigin('bt_farm'), maxHops: 14 })
                                .catch(e => ({ arrived: false, reason: e.message }));
        if (moved.arrived) {
          keeper.homeRoom = go.room;
          keeper.emptyPasses = 0;
          keeper.progress('left a room whose spawn cap cannot recover');
          return SUCCESS;
        }
      }
      keeper.noProgress('room capped by creatures we will not fight');
      return SUCCESS;
    }
    return FAILURE;
  });
}

// ---------------------------------------------------------------------------
// Node: no_hunt_target (nothing named to hunt)
// ---------------------------------------------------------------------------

export function noHuntTargetNode(keeper) {
  return asyncAction(async (bb) => {
    if (keeper.policy.hunt) return FAILURE;
    if (await keeper.hibernate('farm mode with nothing named to hunt').catch(() => false))
      return SUCCESS;
    keeper.note('idle: nothing to hunt', { hint: 'set policy.hunt to a creature name' });
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: scavenge (unarmed character punches weak creatures for XP)
// ---------------------------------------------------------------------------
// When the character is unarmed and the hunt creature is not present, look
// for any weak creature in the room (max health <= 1.5x our max health) and
// fight it with fists. This breaks the "unarmed + no hunt target = idle" loop
// and earns slow XP while the gear node saves up for a real weapon.

export function scavengeNode(keeper) {
  return asyncAction(async (bb) => {
    const c = bb.client;
    const room = bb.room;
    if (!room || !c) return FAILURE;

    // Only when unarmed.
    if (keeper.armed()) return FAILURE;

    // Find any attackable creature in the room (not a player).
    const { findCreature, fight } = keeper.constructor._combatSkills || {};
    if (!findCreature || !fight) return FAILURE;
    const all = findCreature(keeper.s, '', { attackableOnly: true, includePlayers: false });
    if (!all.length) return FAILURE;

    // Filter to weak creatures: max health <= 1.5x our max health.
    // This runs even when hunt targets are present: an unarmed character
    // should punch the rat next to it, not try to fight the fungus beast.
    const myMaxHp = c.vitals?.()?.health?.max ?? 30;
    const weak = all.filter(o => {
      const hp = o.health?.max ?? o.health?.value ?? 0;
      return hp > 0 && hp <= myMaxHp * 1.5;
    });
    if (!weak.length) return FAILURE;

    // Check we can fight: not too hurt, not too tired.
    const hp = c.vitals?.()?.health;
    const hpFrac = hp?.max ? hp.value / hp.max : 1;
    const safe = keeper.safety?.() ?? { engageAt: 0.5 };
    if (hpFrac < safe.engageAt) return FAILURE; // too_hurt will handle this

    const target = weak[0];
    const targetName = c.rsc.get(target.nameRsc) || 'something';

    // Take a wall if we don't have one. COMBAT, so it asks the opening-pull flag, not
    // `useSafeSpots` — that one is the always-on non-combat facility and is forced true.
    if (opensFightFromWall(keeper.policy) && !keeper.hold) {
      await keeper.takeSafeSpot('scavenging: taking a wall before punching', target).catch(() => {});
    }

    keeper.note('scavenging: punching a weak creature while unarmed', {
      target: targetName,
      target_hp: target.health?.value ?? target.health?.max ?? null,
      our_max_hp: myMaxHp,
      our_hp: Math.round(hpFrac * 100) + '%',
      room: room?.name,
    });

    // Fight it with fists.
    const holding = !!keeper.hold;
    const r = await fight(keeper.s, {
      target: targetName,
      preferId: target.id,
      rounds: 10,
      disengageAt: safe.fleeAt ?? 0.3,
      loot: true,
      equip: true,
      holdPosition: holding,
      reach: 3,
    }).catch(e => ({ ok: false, why: e.message }));

    if (r.ok && r.killed) {
      keeper.note('scavenge kill', { target: targetName, xp: r.xp ?? null });
      keeper.progress('killed a weak creature with fists');
      keeper.foeId = target.id;
      keeper.swungAt = target.id;
    } else if (r.ok) {
      keeper.note('scavenge: disengaged', { target: targetName, hp_after: r.hp_after ?? null });
      if (r.hp_after != null && r.hp_after < 0.3) {
        keeper.doing = 'recovering';
        await keeper._btFarmRestWhileWaiting?.().catch(() => {});
      }
    } else {
      keeper.note('scavenge failed', { target: targetName, why: r.why });
    }

    return SUCCESS; // handled this pass
  });
}

// ---------------------------------------------------------------------------
// Node: no_target_found (empty room, wait or roam)
// ---------------------------------------------------------------------------

export function noTargetFoundNode(keeper) {
  return asyncAction(async (bb) => {
    const room = bb.room;
    const found = keeper._btFarmFoundTargets();
    if (found.length) return FAILURE;

    // Holding a wall in a spawning room: waiting is the job -- and a waiting
    // character SITS. Standing still regens nothing, so without this the
    // character idles at whatever vigor a fight left it at, with no path back to
    // fighting strength. Sitting is always safe in a proven spot, and restUntil()
    // aborts the moment every vital is at its cap or something hits us.
    const waitingInASpot = !!keeper.hold && keeper.holdWorks() && !keeper.sanctuary(room);
    if (waitingInASpot) {
      keeper.doing = 'waiting';
      const v = vitals(bb);
      const vigPct = v.vigor?.max ? v.vigor.value / v.vigor.max : null;
      const hp = v.health?.max ? v.health.value / v.health.max : 1;
      const whole = (vigPct ?? 1) >= 0.4 && (hp ?? 1) >= 0.98;
      if (!whole) {
        await keeper._btFarmRestWhileWaiting?.().catch(() => {});
        keeper.tally.rests = (keeper.tally.rests || 0) + 1;
        keeper.note('resting in a proven spot while we wait for a spawn', {
          vigor: v.vigor?.value, health: v.health?.value,
        });
      }
      return SUCCESS;
    }

    keeper.emptyPasses++;
    const inSanctuary = keeper.sanctuary(room);
    if (inSanctuary && keeper.emptyPasses >= 2) {
      const home = keeper.policy.assignedRoom ?? keeper.homeRoom;
      if (home != null && home !== room?.num) {
        if (!await keeper.readyToLeaveSanctuary(home)) return RUNNING;
        keeper.note('this room spawns nothing at all -- going back to work', {
          room: room?.name, going_to: home });
        keeper.doing = 'travelling';
        const moved = await keeper.travel(home, { origin: keeperOrigin('bt_farm_home'), maxHops: 20 })
                              .catch(e => ({ arrived: false, reason: e.message }));
        if (moved.arrived) { keeper.emptyPasses = 0; keeper.progress('left a room that spawns nothing'); return SUCCESS; }
      }
    }
    if (keeper.policy.roam && keeper.emptyPasses >= keeper.policy.roamAfterEmptyPasses) {
      await keeper.roam(room);
    } else {
      // In the right room, nothing to fight yet: wait for a spawn. Standing still
      // regens nothing, so if we are below the regen ceiling we sit and recover
      // vigor/health/mana while the room cycles. restUntil() aborts the moment a
      // rat spawns in reach or anything hits us, so a spawn never delays the fight
      // by more than one 3s tick. (Same call as the hold-a-spot branch above -- a
      // character with no hold is the more common case: it is here, not holding.
      //) Without this, a character parked in a valid room with no rat present idled
      // at whatever vigor a fight left it at, for ever, doing nothing.
      const v = vitals(bb);
      const vigPct = v.vigor?.max ? v.vigor.value / v.vigor.max
                                    : (v.vigor?.scale_max ? v.vigor.value / v.vigor.scale_max : null);
      const hp = v.health?.max ? v.health.value / v.health.max : 1;
      const whole = (vigPct ?? 1) >= 0.4 && (hp ?? 1) >= 0.98;
      if (!whole) {
        keeper.doing = 'waiting';
        await keeper._btFarmRestWhileWaiting?.().catch(() => {});
        keeper.tally.rests = (keeper.tally.rests || 0) + 1;
        keeper.note('resting while we wait for a spawn', {
          looking_for: keeper.policy.hunt, room: room?.name,
          vigor: v.vigor?.value, health: v.health?.value,
        });
      } else {
        keeper.note('nothing to hunt here', {
          looking_for: keeper.policy.hunt, room: room?.name,
          empty_passes: keeper.emptyPasses,
        });
      }
    }
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: unarmed (arm self)
// ---------------------------------------------------------------------------

export function unarmedNode(keeper) {
  return asyncAction(async (bb) => {
    const c = bb.client;
    const skills = getSkills();
    if (!skills) {
      // Fall back to the keeper's own check
      if (keeper.armed()) return FAILURE;
    }
    const weapons = skills ? skills.weaponsOf(c) : (keeper.armed() ? [c] : []);
    if (weapons.length) {
      keeper.clearRefusal('UNARMED_NO_DONOR');
      if (keeper.waitingOn?.code === 'MANA_FOR_CREATE_WEAPON') keeper.doneWaiting();
      return FAILURE;
    }
    // armSelf() tries: (1) wield a weapon from the pack, (2) conjure via create weapon
    // spell. It does NOT spawn the outfit process — that is passArm()'s job, and the
    // BT keeper's gear_upgrade node handles the purchase natively. So this is safe to
    // call even when the BT keeper is active: it only costs mana (conjure) or nothing
    // (wield from pack). If it fails, the character fights with fists and the
    // gear_upgrade node will buy a weapon when the purse covers it.
    const armed = await keeper.armSelf().catch(() => false);
    if (!armed) {
      keeper.note('unarmed, will buy gear when purse allows', {
        mana: c?.vitals?.()?.mana?.value,
        purse: keeper.purseNow?.() ?? 0,
      });
    }
    return armed ? SUCCESS : FAILURE;
  });
}

// ---------------------------------------------------------------------------
// Node: too_hurt (heal or ask for help)
// ---------------------------------------------------------------------------

export function tooHurtNode(keeper) {
  return asyncAction(async (bb) => {
    const hp = hpFrac(bb);
    if (hp == null) return FAILURE;
    const safe = keeper.safety();
    if (hp >= safe.engageAt) return FAILURE;

    const skills = getSkills();
    if (!skills) return FAILURE;
    const h = await skills.healUp(keeper.s, { target: 0.95 }).catch(() => ({ healed: false }));
    keeper.recordHealUse(h, 'too hurt to start the fight in front of us');
    if (h.healed) {
      keeper.note('healed before engaging', { used: h.used, health: h.health });
      return FAILURE; // healed, fall through to fight
    }
    keeper.note('too hurt to start a fight', {
      health: Math.round(hp * 100) + '%',
      need: Math.round(safe.engageAt * 100) + '%',
    });
    if (hp < 0.35)
      await keeper.askForHelp('badly hurt and out of flasks').catch(() => {});
    keeper.doing = 'recovering';
    keeper.progress('recovering to fighting strength');
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: too_tired (rest up)
// ---------------------------------------------------------------------------

export function tooTiredNode(keeper) {
  return asyncAction(async (bb) => {
    const v = vigorOf(bb);
    const floor = keeper.fightFloor();
    if (v == null || v >= floor) return FAILURE;

    keeper.vigor.waited++;
    keeper.doing = 'recovering';
    // NON-COMBAT: a rest presupposes somewhere nothing can reach us. Unconditional.
    if (!keeper.hold && bb.room)
      await keeper.takeSafeSpot('too tired to fight -- need somewhere safe to rest', null).catch(() => {});
    const skills = getSkills();
    const r = skills
      ? await skills.restUntil(keeper.s, { health: 0.98, vigor: 0.4, maxSeconds: 120 }).catch(() => null)
      : null;
    keeper.tally.rests++;
    keeper.note('too tired to start a fight', {
      vigor: v, need: floor,
    });
    keeper.progress('resting up to fighting vigor');
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// Node: fight (engage, pull, loot)
// ---------------------------------------------------------------------------

export function fightNode(keeper) {
  return asyncAction(async (bb) => {
    const c = bb.client;
    const room = bb.room;
    let found = keeper._btFarmFoundTargets();
    // A cooling quarry is skipped unless it is within PLAYER_REACH -- the same exemption as passFarm's filter, so a
    // backed-off monster swinging at us is fought even when our own position is predicted (no proximity reset).
    if (typeof keeper.pullTargetCooling === 'function') {
      const me = c?.self;
      found = found.filter(o => !keeper.pullTargetCooling(room?.num, o.id) ||
        (!!me && Math.hypot(o.col - me.col, o.row - me.row) <= PLAYER_REACH));
    }
    if (!found.length) return FAILURE;

    // Rank quarries
    const { rankQuarries, claimQuarry, releaseQuarry } = await import('./m59-autopilot.mjs').catch(() => ({}));
    if (rankQuarries && claimQuarry) {
      const agreed = party?.agreedTarget?.(keeper.s.name);
      const preferId = found.some(o => o.id === keeper.pendingPull?.target_id)
        ? keeper.pendingPull.target_id
        : found.some(o => o.id === keeper.foeId) ? keeper.foeId
        : found.some(o => o.id === agreed?.id) ? agreed.id : null;
      const ranked = rankQuarries(keeper.s.name, room?.num, found, { preferId });
      found = ranked;
      claimQuarry(keeper.s.name, room?.num, ranked[0]?.id);
    } else {
      releaseQuarry?.(keeper.s.name);
    }

    // Check for bystander (something hitting us).
    // STICKY TARGET: if we already have a foeId and that target is still in the
    // room, do NOT switch to a bystander. The whipsawing between a hunt target
    // and an adjacent bystander looked like "fighting two things at once" —
    // the character swings at A, then B, then A again. Only switch if the
    // current foe is gone (dead or left the room).
    const adjacent = keeper.inReachOfUs?.() ?? [];
    const want = String(keeper.clearing || keeper.policy.hunt || '').toLowerCase();
    const currentFoeAlive = keeper.foeId && found.some(o => o.id === keeper.foeId);
    const bystander = currentFoeAlive ? null : adjacent.find(o =>
      !(c.rsc.get(o.nameRsc) || '').toLowerCase().includes(want));

    let engageName = bystander ? c.rsc.get(bystander.nameRsc)
                               : (keeper.clearing || keeper.policy.hunt);

    // TAKE A WALL BEFORE FIGHTING. The legacy pass() takes a safe spot when it
    // sees hostiles in a spawn room (line 8570: wantWall). The BT farm tree
    // skipped this entirely, so a BT character walked into the room, found
    // prey, and swung in the open -- taking hits from every direction while
    // the wall was never even tried. Without a wall, "fighting two things at
    // once" is the norm: the character is in the middle of the room with a
    // fungus beast on each side.
    //
    // Only take a wall if we don't already have one (proven or not) and safe
    // spots are enabled. The spot may not be proven yet -- proving it takes
    // a few seconds of standing still with enemies adjacent. But even an
    // unproven wall is better than no wall: it blocks at least one direction.
    // Bystander selection happened above; the wall and fight must use the same exact
    // quarry rather than validating the hunt-list head and then switching targets.
    const wallQuarry = bystander ?? found[0] ?? null;
    if (opensFightFromWall(keeper.policy) && keeper.hold && wallQuarry
        && keeper.hold.quarry_id !== wallQuarry.id && !adjacent.length
        && !keeper.pendingPull && typeof keeper.releaseHold === 'function') {
      keeper.releaseHold('the selected quarry changed -- recomputing its closest safe spot');
    }
    if (opensFightFromWall(keeper.policy) && !keeper.hold) {
      await keeper.takeSafeSpot(
        'taking a wall before fighting in a spawn room',
        wallQuarry
      ).catch(() => {});
      if (keeper.hold) {
        keeper.note?.('took a wall before the fight', {
          col: keeper.hold.col, row: keeper.hold.row,
          proven: keeper.hold.proven,
          monsters_in_room: found.length,
        });
      }
    }

    // Fight
    const safe = keeper.safety();
    const f = await keeper._btFarmFight(
      engageName, found, room, safe, wallQuarry?.id ?? null);

    // The legacy fight path (m59-autopilot.mjs:9776) does four things after fight() that
    // this node used to skip. Skipping them is why a BT character fights worse than a
    // legacy one in the same room: it never resumes the rat it was already wounding
    // (foe_id is thrown away, so the next fight re-picks a healed rat), it never sets
    // swungAt (the stall detector reads that), it treats a stale object id as a lost
    // fight, and when it breaks off at low health it just sits and waits to be hit
    // again instead of resting behind the wall or retreating.
    keeper.swungAt = Date.now();
    // Log a target switch so the journal shows when the character changes
    // focus. This makes "fighting two things" visible instead of silent.
    if (f.foe_id && keeper._prevFoeId && f.foe_id !== keeper._prevFoeId) {
      keeper.note?.('target switch', {
        from: keeper._prevFoeId, to: f.foe_id, target: f.target,
      });
    }
    keeper._prevFoeId = f.foe_id;
    keeper.foeId = f.foe_id ?? null;
    if ((f.landed_hits ?? 0) > 0 || f.killed)
      keeper.pullConverted?.(f.target_id ?? f.foe_id, f.target ?? engageName);

    if (f.killed) {
      releaseQuarry?.(keeper.s.name);
      keeper.tally.kills++;
      keeper.progress('killed something');
      keeper.note('killed', { target: f.target, rounds: f.rounds });
    } else if (f.died) {
      releaseQuarry?.(keeper.s.name);
      keeper.noProgress('died in a fight');
      keeper.note('died', { target: f.target, rounds: f.rounds });
    } else if (f.stale_identity) {
      // fight() proved the character is alive; its object id just went stale (a save
      // renumbered ids under a live session). Reconnect for a fresh id rather than
      // looping forever on a fight that reads as lost.
      keeper.note('stale object id during a fight -- reconnecting', { why: f.note });
      await keeper.reconnect('clearing a stale object id mid-fight').catch(() => {});
      keeper.noProgress('reconnected after a stale object id');
    } else if (f.out_of_reach) {
      // Holding position and nothing matching is within melee reach. The fight did NOT
      // swing -- it reported the nearest quarry and walked away. Without a response the
      // next pass re-fights the same distant quarry, reports the same out_of_reach, and
      // the character loops "broke off, landed_hits 0" for ever while a monster sits
      // across the room. The legacy pass does the pull here: walk to it, hit it once
      // (which wounds and aggros it so it follows), walk back to the wall, and fight
      // where we chose. Delegate to the same pull() the legacy uses -- it knows the
      // safe-spot geometry and the return-to-spot step. When there is no safe spot to
      // pull back to, just let the next pass approach it the ordinary way.
      if (keeper.hold && typeof keeper.pull === 'function') {
        const waiting = keeper.pendingPullWait?.() ?? null;
        if (waiting?.missing || waiting?.stalled) {
          await keeper.switchFromStalledPull?.(
            waiting, found,
            waiting.missing
              ? 'the pulled quarry disappeared'
              : `it stopped closing for ${waiting.non_closing_samples} sampled checks`,
            { cooldown: !waiting.missing });
          return SUCCESS;
        }
        if (waiting) {
          keeper.doing = 'waiting';
          return SUCCESS;
        }
        const quarryId = f.nearest?.id ?? wallQuarry?.id ?? null;
        const quarry = quarryId != null
          ? c.room?.objects?.get?.(quarryId) ?? found.find(o => o.id === quarryId) ?? null
          : null;
        if (quarry) {
          const p = await keeper.pull(quarry).catch(() => ({ pulled: false, why: 'pull failed' }));
          if (p.pulled && p.back) {
            const now = Date.now();
            const wall = { room: keeper.hold.room, col: keeper.hold.col, row: keeper.hold.row };
            const live = keeper.s.client?.room?.objects?.get?.(quarry.id) ?? quarry;
            const waitMs = keeper.pullFollowWaitMs?.(p.steps) ?? 60_000;
            keeper.pendingPull = {
              at: now, waitUntil: now + waitMs, wait_ms: waitMs,
              target: p.target, target_id: quarry.id, steps: p.steps,
              ...beginPullProgress(live, wall, { now }),
            };
            keeper.note('waiting for it at the wall', {
              target: p.target, pull_steps: p.steps,
              why: 'hit once and walked back; its position will be sampled every few seconds',
            });
          } else {
            keeper.note('could not bring it to the wall', { why: p.why, target: p.target });
            keeper.noProgress('the pull did not complete: ' + (p.why || 'unknown'));
          }
        }
      } else if (f.nearest) {
        // NOBODY APPROACHES ON THE NEXT PASS. THAT IS THE WHOLE OF ISSUE #50.
        //
        // This said "let the ordinary (non-holding) fight approach next pass", and so did
        // the note fight() writes on its way out ("the GOAP will travel closer on the next
        // pass"). Neither is implemented: fight() caps its own approach at 6 grid steps /
        // 8 raw cells and returns `out_of_reach` past it, and nothing between here and the
        // next fight() walks. A quarry 22 cells away is therefore permanently out of reach
        // and the character stands still reporting a fresh intention every 1.5 seconds --
        // measured at 2 hours, 0 kills, 0 rooms moved, in its own assigned farm room.
        //
        // `closeOnQuarry` is the walk that promise was describing: the same approach square
        // and the same walkTo that `pull()` uses, without the walk back, because with no
        // wall there is nowhere to walk back TO. The legacy pass calls it here for exactly
        // this case; the tree calling it too is what keeps them one behaviour.
        const nearId = f.nearest?.id ?? null;
        const nearFoe = nearId != null
          ? c.room?.objects?.get?.(nearId) ?? found.find(o => o.id === nearId) ?? null
          : null;
        const closed = nearFoe && typeof keeper.closeOnQuarry === 'function'
          ? await keeper.closeOnQuarry(nearFoe).catch(e => ({ closed: false, why: e.message }))
          : { closed: false, why: 'no live object for the nearest quarry' };
        if (closed.closed)
          keeper.progress('closed on ' + closed.target + ' -- no wall to fetch it to, so the '
                          + 'fight happens where it stands');
        else
          keeper.noProgress('could not close on the quarry: ' + (closed.why ?? 'no reason given'));
      } else {
        keeper.noProgress('out of reach and nothing to pull');
      }
      return SUCCESS;
    } else if (f.disengaged) {
      // Broke off at low health mid-fight. The recovery move depends on where we stand.
      // Behind ANY wall (proven or not), rest here rather than running. An unproven
      // wall is still a wall -- it is blocking at least one direction, and the
      // disengage means we stopped swinging, so the monster has to walk around the
      // corner to hit us. Running away from an unproven wall throws away the position
      // and the next pass has to re-take it from scratch. Only run when there is no
      // wall at all -- then the monster is in the open with us and resting is suicide.
      const atWall = !!keeper.hold;
      const proven = atWall && keeper.holdWorks?.();
      if (f.disengaged.unarmed) {
        const reason = f.disengaged.reason
          ?? 'the weapon was lost and no verified replacement could be equipped';
        if (atWall) await keeper.leaveHold?.(reason, { force: true }).catch(() => null);
        const away = await keeper.retreatToSafety?.({
          because: reason,
          mid_round: !!f.disengaged.mid_round,
          unarmed: true,
        }).catch(() => ({ arrived: false, refused: 'the retreat threw' }));
        // Only a retreat that happened is progress -- see issue #51. `retreatToSafety`
        // refuses outright while `retreat_to_inn` is off, and calling that progress is
        // how a motionless character stays invisible to the stall machinery.
        if (away?.arrived) keeper.progress('retreated after losing the weapon');
        else keeper.noProgress('unarmed and could not retreat: ' + (away?.refused ?? 'no reason given'));
      } else if (atWall) {
        keeper.note('broke off at the wall -- resting here rather than running', {
          at_health: f.disengaged.at_health, mid_round: !!f.disengaged.mid_round,
          proven,
          why: proven ? 'a proven wall blocks the hit; resting here is free'
                      : 'an unproven wall still blocks one direction; the monster '
                        + 'has to walk around the corner, and re-taking this spot '
                        + 'costs more than the time it buys',
        });
        const skills = getSkills();
        await skills.restUntil(keeper.s, { health: 0.95, vigor: 0.4, maxSeconds: 120 }).catch(() => null);
        keeper.progress('rested after breaking off a fight');
      } else {
        await keeper.retreatToSafety?.({
          because: f.disengaged.reason
            ?? ('broke off a fight at ' + (f.disengaged.at_health ?? '?')),
          mid_round: !!f.disengaged.mid_round,
        }).catch(() => {});
        keeper.progress('retreated after breaking off a fight');
      }
    } else {
      // A fight that ended with no kill, no death, no disengage, no stale id: it ran
      // the rounds out or the target slipped out of reach. Name what actually happened
      // instead of the generic line.
      const why = f.drifted_out_of_reach
        ? 'broke off -- the prey moved out of reach while holding position'
        : (f.landed_hits > 0
           ? 'broke off with hits landed but no kill (resuming the wounded prey)'
           : 'broke off without a landed hit or a kill');
      keeper.noProgress(why);
      keeper.note(f.drifted_out_of_reach ? 'prey drifted out of reach' : 'broke off', {
        target: f.target, rounds: f.rounds, landed_hits: f.landed_hits ?? 0,
      });
    }
    return SUCCESS;
  });
}

// ---------------------------------------------------------------------------
// The farm tree
// ---------------------------------------------------------------------------

/**
 * Build the farm behavior tree.
 *
 * @param {object} opts
 * @param {object} opts.session - the keeper instance
 * @returns {Selector} the farm tree root
 */
export function getFarmTree(opts = {}) {
  const keeper = opts.session?.keeper;
  if (!keeper) throw new Error('getFarmTree: no keeper supplied');

  const children = [
    Object.assign(provisionNode(keeper), { _name: 'provision' }),
    Object.assign(gearUpgradeNode(keeper), { _name: 'gear_upgrade' }),
    Object.assign(autoRetargetNode(keeper), { _name: 'auto_retarget' }),
    Object.assign(roomInvalidNode(keeper), { _name: 'room_invalid' }),
    Object.assign(bagsFullNode(keeper), { _name: 'bags_full' }),
    Object.assign(capBlockedNode(keeper), { _name: 'cap_blocked' }),
    Object.assign(noHuntTargetNode(keeper), { _name: 'no_hunt_target' }),
    Object.assign(noTargetFoundNode(keeper), { _name: 'no_target_found' }),
    Object.assign(scavengeNode(keeper), { _name: 'scavenge' }),
    Object.assign(unarmedNode(keeper), { _name: 'unarmed' }),
    Object.assign(tooHurtNode(keeper), { _name: 'too_hurt' }),
    Object.assign(tooTiredNode(keeper), { _name: 'too_tired' }),
    Object.assign(fightNode(keeper), { _name: 'fight' }),
  ];

  return {
    // Exposed for the decision trace (m59-keeper-bt.mjs _traceTree). The
    // trace wrapper reads .children to wrap each node with a result logger.
    children,
    // Synchronous tick (for compatibility with the existing BT framework)
    tick: (bb) => {
      for (const child of children) {
        const r = child.tick(bb);
        if (r === SUCCESS || r === RUNNING) return r;
      }
      return FAILURE;
    },
    // Async tick: awaits each node's promise before moving to the next
    tickAsync: async (bb) => {
      for (const child of children) {
        if (typeof child.tickAsync === 'function') {
          const r = await child.tickAsync(bb);
          if (r === SUCCESS || r === RUNNING) return r;
        } else {
          const r = child.tick(bb);
          if (r === SUCCESS || r === RUNNING) return r;
        }
      }
      return FAILURE;
    },
  };
}
