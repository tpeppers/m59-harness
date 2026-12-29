#!/usr/bin/env node
// A person who leads a bot outranks every script; the script waits and has the bot back afterwards
// (tools/m59-faculty-claim.mjs, Autopilot.pauseOthers, callOffOwnTrip). Offline.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Autopilot } from './m59-autopilot.mjs';
import { LED_WORDS, ledBy, pauseRefusal } from './m59-faculty-claim.mjs';
import { callOffOwnTrip, isOutsideWork } from './m59-rts-command.mjs';
const ME = 'commander:1:lease_a', DRILL = 'script:farm-practice', RUN = 'fleetscript:buy-spell';
const DIR = ['work', 'movement', 'economy'], ALL = [...DIR, 'social'];
let passed = 0;
const check = (name, value, detail = '') => { assert.ok(value, `${name} ${detail}`); passed++; console.log(`  ok ${name}`); };
const keeper = (over = {}) => Object.assign(Object.create(Autopilot.prototype), { running: true, claims: new Map(), policy: {}, busy: null,
  s: { cancelMovement: () => ({ cancelled: true }), client: {} }, note() {}, progress() {}, clearSurvivalJam() {}, ...over });
const owners = ap => DIR.map(f => ap.facultyOwner(f)).join();
const lead = (ap, pauseOthers = true) => ap.claimFaculties({ faculties: ALL, by: ME, why: 'Ann', leaseMs: 20_000, pauseOthers });

{ // the fault of 2026-12-27, as it happened
  const ap = keeper(); lead(ap);
  const r = ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 20_000 });
  check('a script cannot claim over a person', r.granted.length === 0 && r.refused.every(x => x.code === 'commander'));
  check('and is told who leads, in words it can wait on', LED_WORDS.test(r.refused[0].why) && r.refused[0].why.includes('Ann'));
  check('the lease is untouched and renews whole', owners(ap) === [ME, ME, ME].join() &&
    ap.heartbeatFaculties({ by: ME, leaseMs: 20_000 }).renewed.length === 4);
  check('nor may it mark the body busy', !!ap.declareBusy({ by: DRILL, kind: 'drill' }).refused);
  ap.releaseFaculties({ faculties: ALL, by: ME });
  check('after the release it may', ap.claimFaculties({ faculties: DIR, by: DRILL }).granted.length === 3);
}
{ // set aside and given back
  const ap = keeper(); ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 20_000 });
  const r = lead(ap);
  check('acquire sets a script aside and names it', r.granted.length === 4 && r.paused === 'farm-practice');
  check('status says who waits', ap.pausedStatus().name === 'farm-practice');
  const hb = ap.heartbeatFaculties({ by: DRILL, leaseMs: 60_000 });
  check('its heartbeat keeps its place but renews nothing', hb.renewed.length === 0 && ap.paused.claims.get('work').until > Date.now() + 50_000);
  ap.releaseFaculties({ faculties: ALL, by: ME });
  check('it has the bot back when the person lets go', owners(ap) === [DRILL, DRILL, DRILL].join() && !ap.paused);
}
{ // farm-practice renews by claiming again, not by a heartbeat: in the lab its place ran out after 20 s
  const ap = keeper(); ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 20_000 }); lead(ap);
  for (const c of ap.paused.claims.values()) c.until = Date.now() + 5;
  const r = ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 20_000 });
  check('asking again is refused but keeps its place', !r.granted.length && [...ap.paused.claims.values()].every(c => c.until > Date.now() + 15_000));
  ap.claimFaculties({ faculties: DIR, by: 'script:other', leaseMs: 90_000 });
  check('somebody else asking does not', [...ap.paused.claims.values()].every(c => c.owner === DRILL && c.until < Date.now() + 30_000));
  ap.releaseFaculties({ faculties: ALL, by: ME });
  check('and it has the bot back', owners(ap) === [DRILL, DRILL, DRILL].join());
}
{ // a person whose game died
  const ap = keeper(); ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 60_000 }); lead(ap);
  for (const c of ap.claims.values()) c.until = Date.now() - 1;
  check('a lapsed person cannot be renewed back', ap.heartbeatFaculties({ by: ME }).renewed.length === 0);
  check('and the script has the bot back by itself', owners(ap) === [DRILL, DRILL, DRILL].join());
}
{ // a script that finished, or died, while it waited
  const ap = keeper(); ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 60_000 }); lead(ap);
  ap.releaseFaculties({ faculties: DIR, by: DRILL }); ap.releaseFaculties({ faculties: ALL, by: ME });
  check('one that finished meanwhile gets nothing back', owners(ap) === 'keeper,keeper,keeper');
  ap.claimFaculties({ faculties: DIR, by: DRILL, leaseMs: 60_000 }); lead(ap);
  for (const c of ap.paused.claims.values()) c.until = Date.now() - 1;
  ap.releaseFaculties({ faculties: ALL, by: ME });
  check('one that went quiet gets nothing back', owners(ap) === 'keeper,keeper,keeper');
}
{ // money and goods
  const mk = cargo => { const ap = keeper(); ap.claimFaculties({ faculties: DIR, by: RUN, leaseMs: 60_000 });
    ap.declareBusy({ by: RUN, kind: 'fleetscript', label: 'buy-spell', leaseMs: 60_000, cargo }); return ap; };
  const buying = mk(true), r = lead(buying);
  check('an errand with goods in flight refuses, with the reason', !r.granted.length && /money or goods: buy-spell/.test(r.refused[0].why));
  check('and nothing of it is touched', owners(buying) === [RUN, RUN, RUN].join() && !buying.paused && buying.busyStatus().by === RUN);
  check('one that does not say is taken to be carrying', !lead(mk(null)).granted.length);
  const idle = mk(false);
  check('one that carries nothing stands aside', lead(idle).granted.length === 4 && !idle.busyStatus());
  idle.declareBusy({ by: RUN, kind: 'fleetscript', leaseMs: 60_000 }); idle.releaseFaculties({ faculties: ALL, by: ME });
  check('and has its busy mark back too', idle.busyStatus()?.by === RUN && idle.busyStatus().cargo === false);
  idle.declareBusy({ by: RUN, kind: 'fleetscript', leaseMs: 60_000 });
  check('a beat that does not mention cargo keeps what was said', idle.busyStatus().cargo === false);
  check('an open trade refuses', /trade/.test(pauseRefusal({ trading: true })));
}
check('without the flag a claimed bot is left alone, as before', (() => { const ap = keeper();
  ap.claimFaculties({ faculties: DIR, by: RUN }); ap.declareBusy({ by: RUN, kind: 'x', cargo: false }); return !lead(ap, false).granted.length; })());
check('a person cannot take another person\'s bot', (() => { const ap = keeper(); lead(ap);
  return !ap.claimFaculties({ faculties: ALL, by: 'commander:1:other', pauseOthers: true }).granted.length; })());
check('survival is never claimable by a commander', !keeper().claimFaculties({ faculties: ['survival'], by: ME }).granted.length);

{ // the walk under way when a person calls
  const call = (source, heldBy, scriptsPause = true) => callOffOwnTrip({ refresh: async () => {}, cancel: async () => ({}), inert: () => ({ why: 'travelling' }),
    state: () => ({ job: { busy: 'walk to X' }, movement: { order: { origin: { source } } } }), heldBy: () => heldBy, scriptsPause },
    { sleep: async () => {}, limitMs: 0 });
  check('a script\'s walk goes to the keeper to decide', (await call('fleetscript', 'keeper')).script === true);
  check('so does an unnamed walk while a script holds the bot', (await call('unattributed', DRILL)).script === true);
  check('an operator\'s walk still refuses', (await call('operator', 'keeper')).free === false);
  check('and so does a script\'s, for a caller that did not ask to pause', (await call('fleetscript', DRILL, false)).free === false);
  check('who counts as outside work', isOutsideWork(DRILL) && isOutsideWork('dum/x') && !isOutsideWork('keeper') && !isOutsideWork('inert:travelling') && !isOutsideWork(ME));
}
{ // WHILE A PERSON LEADS, THE KEEPER'S ROUTINE TRIPS DO NOT START; those that keep the bot alive do
  const { keeperOrigin } = await import('./m59-move-origin.mjs');
  const mk = () => { const noted = [], ap = keeper({ note: w => noted.push(w), travelGuard: () => ({}) }); ap.goes = o => ap.travel(61, { origin: keeperOrigin(o), maxHops: 1 }).catch(() => ({ reason: 'set off' })).then(r => ({ r, dropped: noted.some(n => /own trip dropped/.test(n)) })); return ap; };
  const ROUTINE = ['town_trip', 'hunt_relocation', 'wall_relocation', 'conflict_response', 'bt_farm', 'bt_farm_home', 'gate_vault', 'gate_clear', 'chalice', 'chalice_refill', 'chalice_park', 'roam_home', 'resume_journey'];
  for (const o of ROUTINE) { const ap = mk(); lead(ap); const { r, dropped } = await ap.goes(o); check(`${o} waits`, dropped && /person commands/.test(r.reason)); }
  for (const o of ['survival_exit', 'shelter', 'safe_spot', 'retreat', 'underworld_escape', 'pvp_survival']) { const ap = mk(); lead(ap); check(`${o} goes first`, !(await ap.goes(o)).dropped); }
  const ap = mk(); lead(ap); ap.releaseFaculties({ faculties: ALL, by: ME }); check('and after the lease the routine goes on', !(await ap.goes('wall_relocation')).dropped);
  const { GOAPKeeper } = await import('./m59-keeper-goap.mjs'); let hops = 0;
  const goap = led => GOAPKeeper.prototype._travelOneHop.call({ client: { room: { num: 5 } }, session: { ap: { commanderLeads: () => led }, travel: async () => { hops++; return { arrived: true }; } }, _roomName: () => null }, 9);
  await goap(true); check('nor the planner\'s own hop', hops === 0); await goap(false); check('which it takes when nobody leads', hops === 1);
}
{ // both doors, and the one fixed sentence
  const read = f => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
  const k = read('./m59-keeper-process.mjs'), b = read('./m59-broker.mjs');
  check('the keeper gates /action and /cancel', /LED_ACTIONS\.has\(name\)/.test(k) && /const led = ledByCommander\(asked\.commander_by\)/.test(k));
  const set = /const LED_ACTIONS = new Set\(\[([\s\S]*?)\]\)/.exec(k)[1];
  check('survival, rescue and the commander\'s own steps are not gated', !/'(?:escape_underworld|combat|combat_order|rts_\w+|commander_\w+)'/.test(set));
  check('the broker gates its one door', /const led = ledRefusal\(name, args\);\s+if \(led\) throw/.test(b));
  check('the sentence matches', LED_WORDS.test(ledBy('Ann')) && LED_WORDS.test(ledBy()) && /by C&C;/.test(ledBy('cnc:t4')));
}
{ // COME WHEN CALLED: a journey's rest hears the cancel. Two of the three did not, and sat for up to 90 and 240 s.
  const { restUntil } = await import('./m59-skills.mjs');
  let off = false, stood = 0; const sent = [];
  const c = { evSeq: 0, events: [], stats() {}, waitFor: async () => ({}), vitals: () => ({ health: { value: 10, max: 50 }, vigor: { value: 20, max: 200 } }),
    rest() { sent.push('rest'); }, stand() { stood++; }, ailments: () => [] };
  const s = { need: () => c, client: c, pacer: { submit: async (_k, fn) => fn() } };
  setTimeout(() => { off = true; }, 500);
  const from = Date.now(); await restUntil(s, { health: 1, maxSeconds: 240, shouldCancel: () => off });
  const took = Date.now() - from;
  check('a called-off rest ends within about a second, on its feet', took < 1600 && sent.length === 1 && stood === 1, `${took} ms`);
  const travel = readFileSync(fileURLToPath(new URL('./autopilot/travel.mjs', import.meta.url)), 'utf8');
  const rests = travel.split('skills.restUntil(').slice(1).map(x => x.slice(0, 2600));
  check('every rest on a journey can be called off', rests.length === 3 && rests.every(x => /shouldCancel: \(\) => .*movementWasCancelled/.test(x)));
}
console.log(`${passed} passed`);
