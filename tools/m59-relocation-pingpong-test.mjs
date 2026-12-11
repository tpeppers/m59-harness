#!/usr/bin/env node
// OFF THE ASSIGNMENT IS A REASON TO GO TO THE ASSIGNMENT, NOT TO THE NEXT ROOM WITH THE SAME PREY.
//
//   node tools/m59-relocation-pingpong-test.mjs
//
// Offline: the pure decision `relocationTargetWorthIt`, then the same decision fed by
// Autopilot.prototype.preyRooms bound to a rig on the real spawn table (as
// m59-assigned-room-test.mjs and m59-confined-relocation-test.mjs do), then one look at the
// keeper's source to see the farm pass still asks it. Opens no socket.
//
// PROD 2026-12-11. Zoot, farm strategy ukgoth-599-trolls, policy.assignedRoom 599, hunting
// trolls. Three trips to 599 failed ('gave up after 14 hops', 'route_progressing_exits_exhausted')
// and 599 went on the keeper's session `unreachable` list. From then on he stood in 578, which
// generates trolls, so `preyHere` was true — but he was not in 599, so `offAssignment` was true on
// every pass too, and the hunt relocation sent him to `preyRooms()[0]`: 598, the other troll room.
// In 598 the same rule sent him back to 578. Placement: 38 relocations, held 66%, drifted_to 578
// and 598, one kill in twenty minutes. Rowlf had done 136 relocations the same way, 578 <-> 598.
import { Autopilot, relocationTargetWorthIt, shouldRelocateToAssignedRoom, SPAWN_FILE } from './m59-autopilot.mjs';
import { huntMatcher, loadSpawns } from './m59-spawns.mjs';
import { autopilotSource } from './autopilot/source.mjs';

let passed = 0, failed = 0;
const ok = (what, cond, extra = '') => { if (cond) { passed++; console.log(`  ok   ${what}`); }
                                         else { failed++; console.log(`  FAIL ${what}${extra ? '  ' + extra : ''}`); } };

const ASSIGNED = 599;
const OTHER_TROLL_ROOM = { room: 598, room_name: 'The Cragged Mountains' };
const HOME = { room: ASSIGNED, room_name: 'Ukgoth, Holy Land of Trolls' };
const go = (o) => relocationTargetWorthIt({ assignedRoom: ASSIGNED, ...o });

console.log('\nthe decision on its own');
{
  ok('(1) prey here, off the assignment, [0] is another prey room: stay and hunt',
     go({ preyHere: true, offAssignment: true, target: OTHER_TROLL_ROOM }) === false);
  ok('(2) prey here, off the assignment, [0] IS the assignment: go home, as before',
     go({ preyHere: true, offAssignment: true, target: HOME }) === true);
  ok('(3) no prey here: leave for [0] even when it is not the assignment',
     go({ preyHere: false, offAssignment: true, target: OTHER_TROLL_ROOM }) === true);
  ok('    ... and with no assignment pulling at all',
     go({ preyHere: false, offAssignment: false, target: OTHER_TROLL_ROOM }) === true);
  ok('    ... and when [0] is the assignment',
     go({ preyHere: false, offAssignment: true, target: HOME }) === true);
  ok('(4) prey here and not off the assignment: no relocation, unchanged',
     go({ preyHere: true, offAssignment: false, target: OTHER_TROLL_ROOM }) === false);
  ok('    ... even when [0] happens to be the assignment',
     go({ preyHere: true, offAssignment: false, target: HOME }) === false);
  ok('nothing on offer is never a trip', go({ preyHere: false, offAssignment: true, target: null }) === false);
  ok('a row without a room is not a destination', go({ preyHere: false, offAssignment: true, target: {} }) === false);
  ok('the confined station fallback is the assignment, so it is still gone home to',
     go({ preyHere: true, offAssignment: true, target: { ...HOME, station_fallback: true } }) === true);
  ok('a room number written as a string still matches the assignment',
     go({ preyHere: true, offAssignment: true, target: { room: '599' } }) === true);
  ok('with no assignment, being "off" it cannot make another prey room worth the trip',
     relocationTargetWorthIt({ preyHere: true, offAssignment: true, target: OTHER_TROLL_ROOM, assignedRoom: null }) === false);
}

// THE LIVE ROOMS. The real spawn table and the real preyRooms; only the keeper is a rig. The
// confinement is the rig's stand-in for whatever narrowed Zoot's live list to the two Cragged
// Mountains rooms — the strategy file is local policy and not in git — and the unconfined case
// below shows the same answer without it.
const TROLLS = ['troll'];
const spawns = loadSpawns(SPAWN_FILE);
const isTroll = huntMatcher(spawns, TROLLS);
const preyHereIn = (num) => (spawns?.rooms?.[num] || []).filter(x => x.huntable).some(x => isTroll(x.creature));
const rig = (policy, extra = {}) => {
  const notes = [];
  const r = { policy, notes, note: (k, d) => notes.push({ k, d }),
    threatCeiling: () => 112, noWallRooms: new Map(), cappedRooms: new Map(),
    unreachable: new Set(), bansDestination: () => false, ...extra };
  r.preyRooms = Autopilot.prototype.preyRooms.bind(r);
  return r;
};
// What the farm pass decides standing in `num`: the enclosing `!preyHere || offAssignment`, then
// the target check, exactly as pass-farm computes both.
const decide = (r, num) => {
  const room = { num };
  const preyHere = preyHereIn(num);
  const offAssignment = shouldRelocateToAssignedRoom(r.policy, room, new Map(), false);
  const known = r.preyRooms(room);
  const oldRule = (!preyHere || offAssignment) && known.length > 0;
  const travels = oldRule && relocationTargetWorthIt({ preyHere, offAssignment, target: known[0],
                                                       assignedRoom: r.policy.assignedRoom });
  return { preyHere, offAssignment, target: known[0]?.room ?? null, oldRule, travels };
};

console.log('\nZoot in the Cragged Mountains, 599 on the unreachable list');
{
  ok('578 and 598 both generate trolls on the real table', preyHereIn(578) && preyHereIn(598));
  const policy = { hunt: TROLLS, assignedRoom: ASSIGNED, confineRooms: [599, 598, 578] };
  const r = rig(policy, { unreachable: new Set([ASSIGNED]) });
  const at578 = decide(r, 578), at598 = decide(r, 598);
  ok('from 578 the first room on offer is 598', at578.target === 598, JSON.stringify(at578));
  ok('from 598 it is 578 -- the two halves of the ping-pong', at598.target === 578, JSON.stringify(at598));
  ok('the old rule travelled from both (the defect, reproduced)', at578.oldRule && at598.oldRule);
  ok('now neither travels: each stays and hunts its own trolls', !at578.travels && !at598.travels);

  const unconfined = rig({ hunt: TROLLS, assignedRoom: ASSIGNED }, { unreachable: new Set([ASSIGNED]) });
  const wide = decide(unconfined, 578);
  ok('unconfined, [0] is some other troll room, and it stays all the same',
     wide.target != null && wide.target !== ASSIGNED && wide.oldRule && !wide.travels, JSON.stringify(wide));
}

console.log('\nwhat is unchanged');
{
  const policy = { hunt: TROLLS, assignedRoom: ASSIGNED, confineRooms: [599, 598, 578] };
  const home = decide(rig(policy), 578);
  ok('with 599 still on offer, 578 goes home to it', home.target === ASSIGNED && home.travels, JSON.stringify(home));
  const inside = decide(rig(policy), ASSIGNED);
  ok('standing in the assignment, nothing relocates', !inside.oldRule && !inside.travels, JSON.stringify(inside));
  // A room inside the confinement that generates no trolls: the old reason to leave, untouched.
  const barren = decide(rig({ ...policy, confineRooms: [599, 598, 578, 2] }, { unreachable: new Set([ASSIGNED]) }), 2);
  ok('a room that cannot produce trolls is still left, for a room that is not the assignment',
     !barren.preyHere && barren.target != null && barren.target !== ASSIGNED && barren.travels, JSON.stringify(barren));
  ok('a leased movement faculty is answered before any of this: not off the assignment',
     shouldRelocateToAssignedRoom(policy, { num: 578 }, new Map(), true) === false);
}

console.log('\nthe farm pass asks it');
{
  const src = autopilotSource();
  const start = src.indexOf('async passFarm(');
  const end = src.indexOf('async recordFarmFightOutcome(', start);
  const farm = start >= 0 && end > start ? src.slice(start, end) : '';
  const asked = farm.indexOf('relocationTargetWorthIt(');
  const prey = farm.indexOf('const known = this.preyRooms(room);');
  const trip = farm.indexOf("keeperOrigin('hunt_relocation')");
  ok('passFarm calls relocationTargetWorthIt', asked >= 0);
  ok('after it reads preyRooms and before the hunt_relocation trip', prey >= 0 && prey < asked && asked < trip);
  ok('and the trip is gated on its answer', /if \(known\.length && !stayAndHunt\)/.test(farm));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
