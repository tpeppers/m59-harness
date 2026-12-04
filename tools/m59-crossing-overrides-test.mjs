// #movement: an ORDINARY journey takes Seafarer's Peak's checked entry, outlet and stone approach
// (m59-crossing-overrides.mjs). Offline, through the real Session.travel, real collision and the
// real Peak procedures on the committed 515/516 geometry; only the walker's world is the harness.
//
//   node tools/m59-crossing-overrides-test.mjs
//
// What each case pins, and the incident it stands for:
//   1. the table answers by hop, by node box, and by node name — and nothing else;
//   2. `travel 515` from the 516 arrival AND from Animal's stalled pose crosses by peak-entry —
//      before the override the same journey ended `route_progressing_exits_exhausted` at the
//      straddling r1c19/r1c20 anchors (measured at 23be8434 on this harness);
//   3. "to the node" — `travel 515 arriveAt r20c17` — reaches the stone through both declared falls,
//      and an unsent refusal of the second fall is retried from its declared lip (Beaker/Bunsen,
//      2026-12-04: geometry_blocked / fall_changed_before_send from r26c8);
//   4. travel OUT of 515 stages on the return goal first and is skipped when already staged;
//   5. a body that will not leave the entry rail ends as a bounded, NAMED stall rather than a
//      ten-minute `rail_wait_budget_exhausted` (Animal, 516 r5c42, twice);
//   6. a cancelled override cancels the journey (a keeper rung owns the body; resume re-enters).
import test from 'node:test';
import assert from 'node:assert/strict';
import {bastionHarness} from './fixtures/bastion-fallback-client.mjs';
import {crossingOverrideFor,destinationOverrideFor,nodeDestination,CROSSING_OVERRIDES} from './m59-crossing-overrides.mjs';
import {walkCheckedRail} from './m59-rail-walk.mjs';
import {enterPeakFromHills} from './m59-peak-node-entry.mjs';
import {protocolToClient,clientToProtocol} from './m59-finepos.mjs';

const h=await bastionHarness(),{withBodyCommand}=await h.imp('m59-body-command.mjs');
const ARRIVAL={x:312,y:2552},ANIMAL={x:2696,y:352},STONE={x:1112,y:1304},STAGE={x:2016,y:3232};
const make=(room,from,options={})=>{
 const f=h.fixture({from:{room,...from},...(options.bodies?{bodies:options.bodies}:{})},{maxPackets:8192,maxMs:300000,bodies:!!options.bodies});
 f.c.statsById=new Map([['karma',{value:0}]]);return f;
};
const go=(f,to,opts={})=>withBodyCommand(f.s,()=>f.s.travel(to,{allowRescue:false,...opts}),'offline-crossing-override');

test('the table answers by hop, by meld box and by node name, and nothing else',()=>{
 assert.equal(crossingOverrideFor(516,515).id,'peak-entry');
 assert.equal(crossingOverrideFor(515,516).id,'peak-outlet');
 assert.equal(crossingOverrideFor(526,516),null);assert.equal(crossingOverrideFor(516,526),null);
 assert.equal(destinationOverrideFor(515,{row:20,col:17}).id,'peak-stone');
 assert.equal(destinationOverrideFor(515,{row:22,col:15}).id,'peak-stone','the whole 5x5 meld box');
 assert.equal(destinationOverrideFor(515,{row:50,col:31}),null,'another square in 515 is ordinary arrival');
 assert.equal(destinationOverrideFor(516,{row:20,col:17}),null);
 assert.deepEqual(nodeDestination('peak'),{node:'peak',room:515,at:{row:20,col:17}});
 assert.equal(nodeDestination('nowhere'),null);
 for(const row of CROSSING_OVERRIDES){assert(row.why&&row.evidence,`${row.id} says why and cites evidence`);}
 assert.throws(()=>crossingOverrideFor(1,2,{table:[{id:'x',kind:'entry',from:1,to:2}]}),/names no procedure/);
});

test('an ordinary travel to 515 crosses by the checked north-ledge entry, from the arrival and from the stalled pose',async()=>{
 for(const from of [ARRIVAL,ANIMAL]){
  const f=make(516,from),r=await go(f,515);
  assert.equal(r.arrived,true,JSON.stringify(r).slice(0,1500));assert.equal(f.s.world.room.num,515);
  const row=r.log.find(l=>l.crossing_override);assert.equal(row.crossing_override,'peak-entry');assert.equal(row.crossed,true);
  assert.deepEqual(row.detail.exit,{to:515,row:1,col:20});
  assert.deepEqual({x:f.c.self.x,y:f.c.self.y},STAGE,'lands on the r50c31 the Peak rails start from');
 }
});

test('"to the node": travel 515 arriveAt r20c17 reaches the stone; an unsent fall refusal is retried from the lip',async()=>{
 const f=make(516,ARRIVAL),real=f.s.step.bind(f.s);let refusals=0;
 f.s.step=async(col,row,opts)=>{
  // The first flight of the SECOND fall (r25c8 -> r23c10) is refused before sending, as on prod.
  if(opts?.fall&&row===23&&col===10&&refusals===0){refusals++;return {moved:false,left_room:false,reason:'fall_changed_before_send',position:{...f.c.self}};}
  return real(col,row,opts);
 };
 const r=await go(f,515,{arriveAt:{row:20,col:17}});
 assert.equal(r.arrived,true);assert.equal(r.at?.reached,true,JSON.stringify(r.at));assert.equal(r.at.via,'peak-stone');
 assert.equal(refusals,1,'the refusal happened');
 assert.deepEqual({row:f.c.self.row,col:f.c.self.col},{row:20,col:17});
 const events=r.log.find(l=>l.destination_override).detail.events.map(e=>e.kind);
 assert(events.filter(k=>k==='jump').length>=3,'two falls plus the retried one: '+events.join(','));
});

test('travel out of 515 stages on the return goal first, and skips it when already staged',async()=>{
 const f=make(515,STONE),calls=[];
 f.s.crossingOverrideDeps={route:async(s,o)=>{calls.push(o.mode);Object.assign(s.client.room.objects.get(s.client.selfId),{...STAGE,row:50,col:31});return {arrived:true,status:'returned'};}};
 const r=await go(f,516);
 assert.deepEqual(calls,['return']);const row=r.log.find(l=>l.crossing_override);
 assert.equal(row.crossing_override,'peak-outlet');assert.equal(row.staged,true);
 assert.equal(r.arrived,true,JSON.stringify(r).slice(0,1500));assert.equal(f.s.world.room.num,516);
 const staged=make(515,STAGE),none=[];
 staged.s.crossingOverrideDeps={route:async(s,o)=>{none.push(o.mode);return {arrived:false};}};
 const q=await go(staged,516);
 assert.deepEqual(none,[],'already on the stage: no return route');assert.equal(q.log.find(l=>l.crossing_override).skipped,true);
 assert.equal(q.arrived,true);
 const failing=make(515,STONE);failing.s.crossingOverrideDeps={route:async()=>({arrived:false,status:'stopped',reason:'node_walking_leg_failed'})};
 const bad=await go(failing,516);
 assert.equal(bad.arrived,false);assert.equal(bad.outcome,'crossing_override_failed');assert.match(bad.reason,/peak-outlet: node_walking_leg_failed/);
});

test('a body that never leaves the rail is a bounded, NAMED stall, never the whole leg budget',async()=>{
 // Without a stall bound the same wait is the full budget, as Animal's receipts recorded.
 const probe=make(516,ANIMAL);let leg=null;
 await enterPeakFromHills(probe.s,{deadline:Date.now()+15000},{walk:async(_s,a)=>{leg=a.leg;return {arrived:false,reason:'probe'};}});
 const block=clientToProtocol(leg.waypoints[Math.min(6,leg.waypoints.length-1)]);
 const blocker={id:777,x:block.x,y:block.y,flags:1,name:'troll'};
 let t=0;const clock={now:()=>t,wait:async ms=>{t+=ms;}};
 const unbounded=make(516,ANIMAL,{bodies:[blocker]});
 const u=await withBodyCommand(unbounded.s,()=>walkCheckedRail(unbounded.s,{room:516,leg,bodyDetour:true,timeoutMs:15000},clock),'offline-unbounded');
 assert.equal(u.reason,'rail_wait_budget_exhausted');assert(u.body_waits>10);
 t=0;const bounded=make(516,ANIMAL,{bodies:[blocker]});
 const b=await withBodyCommand(bounded.s,()=>walkCheckedRail(bounded.s,{room:516,leg,bodyDetour:true,bodyStallMs:5000,timeoutMs:600000},clock),'offline-bounded');
 assert.equal(b.reason,'rail_body_stall');assert(b.stalled_ms>=5000&&b.stalled_ms<15000);
 assert.deepEqual(b.blockers.map(o=>o.id),[777],'the receipt names what was in the way');
 // The entry procedure re-cuts around the named body and stays bounded either way.
 const entry=make(516,ANIMAL,{bodies:[blocker]});
 const e=await withBodyCommand(entry.s,()=>enterPeakFromHills(entry.s,{deadline:Date.now()+120000,bodyStallMs:1500,bodyStallAttempts:2}),'offline-entry-stall');
 if(e.arrived)assert(e.stalls?.length>=1,'crossed only after re-cutting around the body');
 else {assert.equal(e.reason,'peak_entry_body_stall',JSON.stringify(e).slice(0,800));assert.equal(e.stalls.length,2);assert.deepEqual(e.stalls[0].blockers.map(o=>o.id),[777]);}
});

test('a cancelled override cancels the journey; it is never reported as a failed hop',async()=>{
 const f=make(516,ARRIVAL);
 f.s.crossingOverrideDeps={enter:async s=>{s.movementGeneration++;return {arrived:false,reason:'movement cancelled by a newer command'};}};
 const r=await go(f,515);
 assert.equal(r.cancelled,true,JSON.stringify(r).slice(0,800));assert.equal(f.s.world.room.num,516);
});
