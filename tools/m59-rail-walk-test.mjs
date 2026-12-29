import { readToolSource } from './autopilot/source.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bastionHarness} from './fixtures/bastion-fallback-client.mjs';
import {walkCheckedRail} from './m59-rail-walk.mjs';
import {clientToProtocol} from './m59-finepos.mjs';
import {ensureBraxApproach} from './m59-brax.mjs';
import {applyAncientFloors} from './m59-moving-platform.mjs';
const h=await bastionHarness(),{withBodyCommand}=await h.imp('m59-body-command.mjs');
const route=JSON.parse(readToolSource(ensureBraxApproach())).stones[0].routes[0];
const source=route.legs[0],leg={...source,sourceWaypoints:source.waypoints,waypoints:source.aims};
const f=h.fixture({from:{room:579,...clientToProtocol(leg.waypoints[0])}},{maxPackets:4096,maxMs:60000});
const next=route.legs[1],nextJump={room:579,from:next.from,to:next.to,from_fine:next.declared_from??next.fromFine,to_fine:next.declared_to??next.toFine};
const r=await withBodyCommand(f.s,()=>walkCheckedRail(f.s,{room:579,leg,nextJump}),'offline-native-rail');
assert(r.arrived||r.joined_takeoff,JSON.stringify(r));assert(f.packets.length>0);assert(f.packets.length<450,'normal strides avoid the old eight-unit packet crawl');
console.log('native Ancient first leg:',r.completed_aims,'aims,',f.packets.length,'ordinary packets, joins declared takeoff:',!!r.joined_takeoff);
const cancelled=h.fixture({from:{room:579,...clientToProtocol(leg.waypoints[0])}});let once=false;
const stopped=await withBodyCommand(cancelled.s,()=>walkCheckedRail(cancelled.s,{room:579,leg},{onProgress:()=>{if(!once){once=true;cancelled.s.movementGeneration++;}}}),'offline-native-cancel');
assert(stopped.cancelled);assert.equal(stopped.completed_aims,0);
const wrong=h.fixture({from:{room:579,...clientToProtocol(leg.waypoints[0])}});
assert.equal((await withBodyCommand(wrong.s,()=>walkCheckedRail(wrong.s,{room:826,leg}),'offline-native-room')).reason,'rail_room_or_geometry_changed');assert.equal(wrong.packets.length,0);
console.log('native rail generation cancellation and room fences passed');

for(const [index,source]of route.legs.entries()){
 if(index===0||source.kind!=='walk')continue;
 const leg={...source,sourceWaypoints:source.waypoints,waypoints:source.aims};
 const f=h.fixture({from:{room:579,...clientToProtocol(leg.waypoints[0])}},{maxPackets:4096,maxMs:60000});
 const r=await withBodyCommand(f.s,()=>walkCheckedRail(f.s,{room:579,leg}),'offline-native-rest-of-climb');
 assert(r.arrived,JSON.stringify({index,...r}));console.log('native Ancient walking leg',index,':',f.packets.length,'packets');
}

{
 const sample=JSON.parse(readToolSource(new URL('./fixtures/brax-south-queue.json',import.meta.url))),body=sample.actors[0];
 const make=()=>{
  const f=h.fixture({from:{room:579,...body},bodies:sample.actors.slice(1)},{bodies:true,maxPackets:100});
  applyAncientFloors({rooms:{579:{}}},579,new Map(Object.entries(sample.floors).map(([id,height])=>[Number(id),{height,type:4}])),null,{geometryOf:()=>f.s.world.geometry});return f;
 };
 const leg={kind:'walk',waypoints:[sample.goal]},queued=make();
 const q=await withBodyCommand(queued.s,()=>walkCheckedRail(queued.s,{room:579,leg,queueEnd:true}),'offline-native-terminal-queue');
 assert(q.queue_ready&&!q.arrived,'a physical terminal crowd is queue-ready, never false exact arrival');
 const waiting=make();let wakes=0;
 const done=await withBodyCommand(waiting.s,()=>walkCheckedRail(waiting.s,{room:579,leg},{wait:async()=>{wakes++;for(const b of sample.actors.slice(1))waiting.c.room.objects.delete(b.id);}}),'offline-native-body-gap');
 assert(done.arrived);assert(wakes>0);assert(done.body_waits>0);assert.equal(waiting.s.railProgress.phase,'arrived');
 console.log('native captured South queue: waits locally behind a body and proceeds when its gap opens');
}

{
 const {Autopilot,scriptedWalkDefersArming}=await h.imp('m59-autopilot.mjs');
 const pilot={mode:'idle',policy:{},suspendedJourney:null,travelGuard:()=>({arm:false}),facultyOwner:()=> 'fleetscript:convoy',clearRefusal(){},waitingOn:null};
 assert(scriptedWalkDefersArming(pilot));
 for(const change of [{mode:'farm'},{facultyOwner:()=> 'keeper'},{travelGuard:()=>({arm:true})},{facultyOwner:key=>key==='movement'?'fleetscript:convoy':'keeper'}])assert(!scriptedWalkDefersArming({...pilot,...change}));
 await Autopilot.prototype.passArm.call(pilot,{s:{},c:{},room:{num:579}});
 console.log('scripted fine travel shares the normal arm=false doctrine; farming and explicit arm=true retain rearming');
}

{
 const f=h.fixture({from:{room:579,...clientToProtocol(leg.waypoints[0])}});let holds=2,wakes=0;
 f.s.pacer.holdStatus=()=>({active:holds>0});
 const r=await withBodyCommand(f.s,()=>walkCheckedRail(f.s,{room:579,leg:{...leg,waypoints:leg.waypoints.slice(0,3)}},{wait:async()=>{assert.equal(f.packets.length,0);holds--;wakes++;}}),'offline-native-trance-wait');
 assert(r.arrived);assert.equal(wakes,2);console.log('native rail waits an evidenced casting hold before submitting movement');
}

{
 const {crossCheckedRailExit}=await import('./m59-rail-walk.mjs');let calls=0,confirms=0,clock=0;
 const mock={movementGeneration:7,movementWasCancelled:g=>g!==7,world:{room:{num:579},exits:()=>[17,62].map(col=>({kind:'edge',to:578,direction:'north',stand_on:{row:1,col}}))},
  confirmPosition:async()=>{confirms++;return true;},leaveViaAny:async(candidates,options)=>{calls++;assert(options.exact);assert.equal(candidates.length,1);assert.equal(candidates[0].stand_on.col,62);return calls===1?{left:false,tried:[{stage:'walk',crossing_packet_sent:false,why:'object_blocked'}]}:{left:true};}};
 assert((await crossCheckedRailExit(mock,{to:578,row:1,col:62},{timeoutMs:1000,now:()=>clock,wait:async ms=>{clock+=ms;}})).left);assert.equal(calls,2);assert.equal(confirms,1);
 calls=0;assert.equal((await crossCheckedRailExit(mock,{to:578,row:1,col:62},{movementGeneration:6})).reason,'movement_cancelled');assert.equal(calls,0);
 assert.equal((await crossCheckedRailExit(mock,{to:578,row:99,col:62})).reason,'checked_exit_not_published');assert.equal(calls,0);
 mock.leaveViaAny=async()=>{calls++;return {left:false,tried:[{stage:'cross',crossing_packet_sent:true,why:'object_blocked'}]};};
 assert(!(await crossCheckedRailExit(mock,{to:578,row:1,col:62})).left);assert.equal(calls,1,'an already-sent or ambiguous crossing is not repeated');
 console.log('native exact exit: published branch, actual cancellation generation, bounded unsent-body retry and no repeated ambiguous crossing');
}

{
 const {Autopilot,scriptedWalkDefersVigorRest}=await h.imp('m59-autopilot.mjs'),{chooseSurvivalDecision,currentSurvivalDecision}=await h.imp('m59-survival-decision.mjs');
 const captured=JSON.parse(readToolSource(new URL('./fixtures/brax-corner-vigor-rest.json',import.meta.url))),v={health:captured.hp,vigor:captured.vigor};
 const s={client:{self:captured.you,selfId:captured.you.id,room:{objects:new Map()},vitals:()=>v,ailments:()=>[]},world:{room:captured.room},movementGeneration:5};
 const pilot={s,mode:'idle',policy:{},stopping:false,facultyOwner:()=> 'fleetscript:walk-to-brax (public)',facultyHeld:()=>false,travelGuard:()=>({rest:false}),operatorSurvivalStandDown:()=>false};
 assert(scriptedWalkDefersVigorRest(pilot,v));
 assert(scriptedWalkDefersVigorRest({...pilot,travelGuard:()=>({rest:true})},v),'work rest policy does not impose80 vigor on a healthy fine journey');
 for(const change of [{mode:'farm'},{stopping:true},{recoverUntilWhole:true},{suspendedJourney:{to:827}},{facultyOwner:()=> 'keeper'},{facultyOwner:k=>k==='movement'?'fleetscript:walk-to-brax (public)':'keeper'},{facultyHeld:()=>true}])assert(!scriptedWalkDefersVigorRest({...pilot,...change},v));
 assert(!scriptedWalkDefersVigorRest(pilot,{...v,health:{value:19,max:20}}));assert(!scriptedWalkDefersVigorRest(pilot,{...v,vigor:{value:39}}));
 assert(!scriptedWalkDefersVigorRest({...pilot,s:{...s,client:{...s.client,ailments:()=>['poison']}}},v));
 { // A REST ENDS AT WHAT RESTING CAN GIVE. A ring of lethargy stops it at 60 of 200; the rest used to wait for 80, for ever.
  const ring=[{name:'ring of lethargy'}],tired=(vigor,threshold)=>({health:{value:20,max:20},vigor:{value:vigor,scale_max:200,rest_threshold:threshold}});
  const rests=async({vigor,threshold,worn=[],owner='keeper',health=20,flatFor=0})=>{
   const vit=tired(vigor,threshold);vit.health.value=health;
   const b={...s,name:'cap',damagedAt:0,client:{...s.client,vitals:()=>vit,equipment:()=>({equipped:worn})}};
   const p=Object.assign(Object.create(Autopilot.prototype),{s:b,mode:'goap',policy:{},claims:new Map(),stopping:false,inert:null,hold:null,facultyOwner:()=>owner,facultyHeld:()=>false,commanderLeads:()=>owner.startsWith('commander:'),overmatchRested:()=>false,closeHealingSessionAtResume(){},note(){}});
   const d=chooseSurvivalDecision(b,{strategy:'rest_safe',reason:'hurt',status:'recovering'});
   for(let t=flatFor;t>0;t-=20_000)p.restIsOver(vit,Date.now()-t);
   const over=p.restIsOver(vit);
   if(over){p._restFlat=null;if(!flatFor){assert.equal(await p.continueSurvivalDecisionStep(),false);assert.equal(currentSurvivalDecision(b),null,'and the keeper lets go');assert.equal(d.outcome,'recovered');}
    else assert.equal(p.restingIsNoUse(vit),true,'low vigor alone does not call it back at once');}
   return over;
  };
  assert.equal(await rests({vigor:80,threshold:80}),true);assert.equal(await rests({vigor:78,threshold:80}),false,'no ring: 80 as before');
  assert.equal(await rests({vigor:60,threshold:60,worn:ring}),true,'one ring: 60 is all there is');assert.equal(await rests({vigor:58,threshold:60,worn:ring}),false);
  assert.equal(await rests({vigor:60,threshold:60,worn:ring,health:19}),false,'health still counts in full');
  assert.equal(await rests({vigor:40,threshold:40,worn:[...ring,...ring],owner:'commander:one'}),true,'two rings, led');
  // Second Wind sends a limit of 10 while it runs. That is no leave to fight at 10 (operator, 2026-10-26).
  assert.equal(await rests({vigor:50,threshold:10}),false);assert.equal(await rests({vigor:50,threshold:10,flatFor:300_000}),false,'on its own it waits');
  assert.equal(await rests({vigor:50,threshold:10,owner:'commander:one'}),false);
  assert.equal(await rests({vigor:50,threshold:10,owner:'commander:one',flatFor:91_000}),true,'led: no more vigor for a minute and a half, so it goes on');
  assert.equal(await rests({vigor:39,threshold:10,owner:'commander:one',flatFor:91_000}),false,'never below the reserve of the road');
  console.log('a rest ends at the vigor this body can reach');
  // A retreat that waits ends the rest too, at half the health. Nothing else does, and not below that.
  const called=async({health=12,ask={at:Date.now(),room:52},owner='commander:one',hitAgo=60_000}={})=>{
   const vit={health:{value:health,max:20},vigor:{value:70,rest_threshold:80}},b={...s,name:'back',job:null,damagedAt:Date.now()-hitAgo,world:{...s.world,route:()=>({hops:[{to:52}]})},client:{...s.client,vitals:()=>vit,ailments:()=>[],room:{...s.client.room,objects:new Map()}}};
   const released=[],p=Object.assign(Object.create(Autopilot.prototype),{s:b,mode:'goap',policy:{},claims:new Map(),stopping:false,inert:null,hold:{room:1},retreatAsked:ask,facultyOwner:()=>owner,facultyHeld:()=>false,commanderLeads:()=>owner.startsWith('commander:'),overmatchRested:()=>false,closeHealingSessionAtResume(){},note(){},releaseHold(w){released.push(w);this.hold=null;}});
   const d=chooseSurvivalDecision(b,{strategy:'rest_safe',reason:'hurt',status:'recovering'}),may=p.retreatGoesOn();
   if(may){assert.equal(await p.continueSurvivalDecisionStep(),false);assert.equal(d.outcome,'retreat');assert.equal(released.length,1);}
   return may;
  };
  assert.equal(await called(),true);
  for(const [what,o] of Object.entries({'under half':{health:9},'nobody asked':{ask:null},'asked long ago':{ask:{at:Date.now()-20_000,room:52}},'not led':{owner:'keeper'},'just hit':{hitAgo:1000}}))assert.equal(await called(o),false,what);
 }
 const pending=chooseSurvivalDecision(s,{strategy:'nearest_refuge',reason:captured.decision.original_reason,status:'pending'});
 assert.equal(await Autopilot.prototype.continueSurvivalDecisionStep.call(pilot),false);
 assert.equal(currentSurvivalDecision(s),null);assert.equal(pending.outcome,'recovered');
 console.log('captured full-health78-vigor lever worker: scripted travel reserve completes nonurgent vigor recovery independently of work rest policy; wounds, exhaustion, ailments, post-death recovery and foreign/protected ownership retain recovery');
}

{
 const f=h.fixture({from:{room:579,...clientToProtocol(leg.waypoints[0])}});f.s.confirmPosition=async()=>null;
 const result=await withBodyCommand(f.s,()=>walkCheckedRail(f.s,{room:579,leg,queuePath:true}),'ended-native-confirmation');
 assert.equal(result.reason,'position_confirmation_timeout');assert.equal(result.operationEnded,true);assert.equal(f.s.railProgress.phase,'stopped');assert(f.s.railProgress.endedAt);assert.equal(f.packets.length,0);
 console.log('an ended confirmation failure publishes a stopped native order, without inventing movement or hiding unknown failures');
}

{const{crossCheckedRailExit}=await import('./m59-rail-walk.mjs');for(const sent of[false,undefined,true]){let calls=0,clock=0;const mock={movementGeneration:1,movementWasCancelled:()=>false,world:{room:{num:827},exits:()=>[{kind:'edge',to:826,direction:'west',stand_on:{row:3,col:1}}]},confirmPosition:async()=>true,leaveViaAny:async()=>{calls++;return calls>1?{left:true}:{left:false,tried:[{stage:'edge',crossing_packet_sent:sent,why:'object_blocked'}]};}};const r=await crossCheckedRailExit(mock,{to:826,row:3,col:1},{now:()=>clock,wait:async ms=>clock+=ms,timeoutMs:2000});assert.equal(calls,sent===false?2:1);assert.equal(!!r.left,sent===false);}console.log('captured doorway EDGE blockage waits only for an explicitly unsent crossing; unknown or sent edge actions never retry');}

{const{crossCheckedRailExit}=await import('./m59-rail-walk.mjs'),f=h.fixture({from:{room:827,x:96,y:224},bodies:[{id:400,name:'waiting-peer',flags:5,x:80,y:224,row:3,col:1}]},{bodies:true,wireNames:true,maxPackets:50,maxMs:20000});let waits=0,clock=0;const r=await withBodyCommand(f.s,()=>crossCheckedRailExit(f.s,{to:826,row:3,col:1},{timeoutMs:5000,now:()=>clock,wait:async ms=>{waits++;clock+=ms;f.c.room.objects.delete(400);}}),'real-native-doorway-queue');assert(r.left);assert.equal(f.s.world.room.num,826);assert.equal(waits,1);assert.equal(f.packets.length,1);console.log('real native blocked doorway clears in the same owned crossing, then sends exactly one successful packet');}
