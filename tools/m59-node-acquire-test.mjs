// Socketless node acquisition through real keeper movement primitives and committed geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import {bastionHarness} from './fixtures/bastion-fallback-client.mjs';
import {runNodeRoute,planNodeApproach,planNodeApproachAsync,nodeJumpDeclaration,nodeRailCandidates} from './m59-node-acquire.mjs';
import {nodeObjective} from './m59-node-objectives.mjs';
import {protocolToClient} from './m59-finepos.mjs';
import {script,runSingleNode,checkNodeRequest} from './fleetscripts/mana-node.mjs';
import {enterPeakFromHills} from './m59-peak-node-entry.mjs';
import {loadMap} from './m59-map.mjs';
import {RoomGeometry} from './m59-roo.mjs';
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {auditNodeWalk} from './m59-node-route-audit.mjs';
const h=await bastionHarness();
function fixture(key='victoria',outcome='melded'){
 const f=h.fixture({from:{room:535,x:736,y:992}},{maxPackets:40,maxMs:30000}),messages=[],activations=[];
 const objective={...nodeObjective(key),room:535,target:{row:15,col:11,range:2},approachGoal:{kind:'range',row:15,col:11,within:2},returnGoal:{kind:'square',row:15,col:11}};
 const stone={id:900,name:key==='ukgoth'?'the Heart of Zjiria':'mana node',row:15,col:11,x:736,y:992,flags:0,
  animate:{animation:2,period:150,groupLow:1,groupHigh:5}};
 f.c.room.objects.set(stone.id,stone);let max=20;
 f.c.sock={};f.c.evSeq=10;f.c.statsById=new Map([['karma',{value:0}]]);
 f.c.vitals=()=>({health:{value:100,max:100},vigor:{value:200,max:200},mana:{value:max,max}});
 f.c.eventsSince=seq=>messages.filter(m=>m.seq>seq);
 f.c.activate=id=>{activations.push(id);if(outcome==='melded'){max+=8;messages.push({kind:'message',text:'Reality expands and time collapses',seq:++f.c.evSeq});}
  if(outcome==='already')messages.push({kind:'message',text:'You have already bonded with this mana node.',seq:++f.c.evSeq});};
 return {...f,objective,stone,activations,messages,settings:{objective,wait:async()=>{}}};
}

test('a whole-room node approach is planned in a worker with native and wire proof',async()=>{
 const f=fixture(),goal={kind:'range',row:35,col:11,within:2};
 const plan=await planNodeApproachAsync(f.s.world.geometry,f.s.world.map,protocolToClient(f.c.self),goal,{room:535,maxMs:5000,maxJumps:0});
 assert.equal(plan.ok,true,JSON.stringify(plan));assert.equal(plan.jumps,0);assert.equal(plan.audit.ok,true);
 const end=plan.legs.at(-1).waypoints.at(-1);assert(Math.abs(Math.floor(end.y/1024)+1-35)<=2);
 const r=await runNodeRoute(f.s,{node:'victoria',mode:'approach'},{...f.settings,objective:{...f.objective,approachGoal:goal}});
 assert.equal(r.status,'approached',JSON.stringify(r));assert.equal(r.arrived,true);assert(f.packets.length>0);assert.equal(f.activations.length,0);
});

test('node planning has an internal deadline rather than leaving a runaway timed-out worker',()=>{
 const f=fixture();let tick=0;
 const p=planNodeApproach(f.s.world.geometry,f.s.world.map,protocolToClient(f.c.self),{kind:'square',row:35,col:11},{room:535,maxMs:2,now:()=>tick++});
 assert.equal(p.ok,false);assert.equal(p.reason,'node_route_planning_budget');assert.equal(f.packets.length,0);
});

test('node worker retains an argv-only fleet and explicit unnamed binding before dependency initialization',()=>{
 const directory=mkdtempSync(join(tmpdir(),'m59-node-worker-fleet-')),marker=join(directory,'fleet-default'),child=join(directory,'check.mjs');
 writeFileSync(marker,'!require-explicit\n');
 const module=file=>new URL(file,import.meta.url).href;
 writeFileSync(child,`import assert from 'node:assert/strict';
import {loadMap} from ${JSON.stringify(module('./m59-map.mjs'))};
import {sharedRoomGeometry} from ${JSON.stringify(module('./m59-roo.mjs'))};
import {fleetName} from ${JSON.stringify(module('./m59-fleetpath.mjs'))};
import {planNodeApproachAsync} from ${JSON.stringify(module('./m59-node-acquire.mjs'))};
const expected=process.argv.at(-1)==='-'?'':process.argv.at(-1);
assert.equal(fleetName(),expected);
const map=loadMap(),geo=sharedRoomGeometry(map.rooms[515]);
const plan=await planNodeApproachAsync(geo,map,{x:31232,y:50688},{kind:'square',row:20,col:17},{room:515,maxMs:5000,maxJumps:2});
assert.equal(plan.ok,true,JSON.stringify(plan));
console.log(JSON.stringify({fleet:fleetName(),ok:plan.ok,source:plan.source}));\n`);
 try{
  for(const [fleet,environmentFleet] of [['node-argv-only',''],['-','bad/fleet']]){
   const output=execFileSync(process.execPath,[child,'--fleet',fleet],{windowsHide:true,encoding:'utf8',timeout:15000,
    env:{...process.env,M59_FLEET:environmentFleet,M59_FLEET_DEFAULT_FILE:marker}});
   const result=JSON.parse(output.trim().split(/\r?\n/).at(-1));
   assert.equal(result.fleet,fleet==='-'?'':fleet);assert.equal(result.ok,true);assert.match(result.source,/m59-peak-node-rails/);
  }
 }finally{unlinkSync(child);unlinkSync(marker);rmdirSync(directory);}
});

test('worker initialization, exit and timeout failures cannot authorize ordinary movement',async()=>{
 for(const reason of ['node_route_worker_error','node_route_worker_exit','node_route_worker_budget','node_route_planning_error']){
  const f=fixture(),goal={kind:'square',row:35,col:11};let nativeCalls=0;
  f.s.walkTo=async()=>{nativeCalls++;throw Error('infrastructure failure must not move');};
  const result=await runNodeRoute(f.s,{node:'victoria',mode:'approach'},{...f.settings,objective:{...f.objective,approachGoal:goal},
   plan:async()=>({ok:false,reason,error:'worker dependency initialization failed'})});
  assert.equal(result.reason,reason);assert.equal(result.arrived,false);assert.equal(nativeCalls,0);assert.equal(f.packets.length,0);assert.equal(f.activations.length,0);
 }
 const f=fixture(),failedGeometry={toJSON(){throw Error('geometry serialization failed');}};
 const result=await planNodeApproachAsync(failedGeometry,f.s.world.map,{x:0,y:0},{kind:'square',row:35,col:11},{room:535});
 assert.equal(result.reason,'node_route_worker_error');assert.equal(result.error,'geometry serialization failed');assert.equal(f.packets.length,0);
});

test('an approach records location without activating or granting memory',async()=>{
 const f=fixture();f.c.room.objects.delete(900);
 const r=await runNodeRoute(f.s,{node:'victoria',mode:'approach'},f.settings);
 assert.equal(r.status,'approached');assert.equal(r.arrived,true);assert.equal(f.activations.length,0);
});

for(const outcome of ['melded','already'])test(outcome+' is attested with a single paced activation',async()=>{
 const f=fixture('victoria',outcome),r=await runNodeRoute(f.s,{node:'victoria',mode:'meld'},f.settings);
 assert.equal(r.status,outcome,JSON.stringify(r));assert.equal(r.arrived,true);assert.deepEqual(f.activations,[900]);
});

test('old server messages and a silent activation cannot certify a new node',async()=>{
 const f=fixture('victoria','silent');f.messages.push({seq:1,kind:'message',text:'Reality expands'});
 const r=await runNodeRoute(f.s,{node:'victoria'},f.settings);
 assert.equal(r.status,'unknown');assert.equal(r.arrived,false);assert.equal(f.activations.length,1);
});

for(const change of ['generation','socket','position','node'])test('paced '+change+' change revokes activation before its packet',async()=>{
 const f=fixture(),submit=f.s.pacer.submit;
 f.s.pacer.submit=async function(kind,run,...rest){if(kind==='act'){
  if(change==='generation')f.s.movementGeneration++;
  if(change==='socket')f.c.sock={};
  if(change==='position')f.c.room.objects.set(f.c.selfId,{...f.c.self,x:1500,col:23});
  if(change==='node')f.c.room.objects.delete(900);
 }return submit.call(this,kind,run,...rest);};
 const r=await runNodeRoute(f.s,{node:'victoria'},f.settings);
 assert.equal(r.arrived,false);assert.equal(f.activations.length,0);assert.equal(r.reason,'node_activation_authority_changed');
});

test('wrong Fey alignment and an alignment change while paced send no dangerous activation',async()=>{
 for(const paced of [false,true]){
  const f=fixture('fey');f.c.statsById.set('karma',{value:paced?0:-10});
  if(paced){const submit=f.s.pacer.submit;f.s.pacer.submit=async function(kind,run,...rest){if(kind==='act')f.c.statsById.set('karma',{value:-10});return submit.call(this,kind,run,...rest);};}
  const r=await runNodeRoute(f.s,{node:'fey',mode:'meld'},f.settings);
  assert.equal(r.arrived,false);assert.equal(f.activations.length,0);
 }
});

test('actual Ukgoth access remains sufficient after its relic door closes behind the body',async()=>{
 const f=fixture('ukgoth'),r=await runNodeRoute(f.s,{node:'ukgoth',mode:'meld'},f.settings);
 assert.equal(r.status,'melded',JSON.stringify(r));assert.equal(f.activations.length,1);
});

test('a missing node and an unproved route cannot trigger activation',async()=>{
 const f=fixture();f.c.room.objects.delete(900);
 const missing=await runNodeRoute(f.s,{node:'victoria'},f.settings);
 assert.equal(missing.arrived,false);assert.equal(f.activations.length,0);
 const blocked=await runNodeRoute(f.s,{node:'victoria'}, {...f.settings,objective:{...f.objective,target:{row:35,col:11}},plan:async()=>({ok:false,reason:'node_route_not_proved'})});
 assert.equal(blocked.arrived,false);assert.equal(blocked.reason,'node-observed');assert.equal(f.activations.length,0);
});

test('all thirteen catalog nodes have a public FleetScript selector and five-node defaults remain separate',async()=>{
 assert.equal(script.params.agents.required,true);
 for(const key of ['victoria','sentinel','ancient','badlands','cave','peak','ice','fey','corpse','ukgoth','martyr','avar','mausoleum']){
  const steps=await script.steps({node:key});assert(steps.length>=3);
  if(key==='corpse'||key==='mausoleum')assert.equal(steps.some(s=>s.do==='walk'),false);
 }
 const martyr=await script.steps({node:'martyr'});assert.deepEqual(martyr.filter(s=>s.do==='walk').map(s=>s.candidates),[[598,599,47],[599,47]]);
 const peak=await script.steps({node:'peak',mode:'meld'});assert.deepEqual(peak.filter(s=>s.do==='walk').map(s=>s.candidates),[[516,515]]);
 const returning=await script.steps({node:'peak',mode:'return'});assert.equal(returning.some(s=>s.do==='walk'),false);
});

function rpcFixture(status,{key='victoria',mode='meld',portal=false}={}){
 const objective=nodeObjective(key),scene={pid:7,connection_revision:2,character:'Fixture',you:{id:12,row:objective.target.row,col:objective.target.col},room:{num:portal?599:objective.room},objects:portal?[{id:88,name:'portal',row:25,col:61}]:[]};
 const actions=[],memory=[];const observer=async()=>structuredClone(scene);
 observer.action=async(name,args)=>{actions.push({name,args});if(name==='walk'){scene.room.num=47;return {left_room:true};}return {arrived:true,status};};
 const ctx={agent:'fixture',fleet:'test',state:{nodeIdentity:{fleet:'test',character:'Fixture',server:{host:'localhost',port:15959}}}};
 return {ctx,scene,actions,memory,options:{node:key,mode},deps:{observer,writeReceipt:async()=>'/offline/receipt.json',remember:async(...args)=>memory.push(args)}};
}

test('only attested meld/already outcomes update node memory through the FleetScript dispatcher',async()=>{
 for(const [status,mode,count] of [['melded','meld',1],['already','meld',1],['approached','approach',0],['awaiting_mana_gate','meld',0]]){
  const f=rpcFixture(status,{mode}),r=await runSingleNode(f.ctx,f.options,f.deps);
  assert.equal(f.memory.length,count);assert.equal(f.actions.length,1);
  assert.equal(r.ok,status!=='awaiting_mana_gate');
 }
});

test('Peak dispatch lets the same keeper own the final map crossing and meld',async()=>{
 const f=rpcFixture('melded',{key:'peak'});
 f.scene.room.num=516;
 const action=f.deps.observer.action;
 f.deps.observer.action=async(...args)=>{
  const reply=await action(...args);
  f.scene.room.num=515;
  return reply;
 };
 const result=await runSingleNode(f.ctx,f.options,f.deps);
 assert.equal(result.status,'melded');
 assert.deepEqual(f.actions.map(a=>[a.name,a.args.node,a.args.mode]),[['node_route','peak','meld']]);
 assert.equal(result.end.room,515);
});

test('Peak entry cuts from the standard arrival and the reported failure pose to the exact north opening',async()=>{
 const map=loadMap(),geometry=RoomGeometry.fromJSON(map.rooms[516].roo);
 for(const start of [{row:41,col:7,x:480,y:2656},{row:34,col:33,x:2174,y:2182}]){
  const client={self:start,selfId:12,sock:{},room:{id:16}};
  const world={room:{num:516},geometry,map};
  const session={client,world,need:()=>client,confirmPosition:async()=>client.self,
   movementGeneration:1,movementWasCancelled:()=>false};
  const result=await enterPeakFromHills(session,{deadline:Date.now()+15000},{walk:async(_session,{leg,exit})=>{
   assert.deepEqual(exit,{to:515,row:1,col:20});
   const from=leg.waypoints[0],end=leg.waypoints.at(-1);
   assert.deepEqual({x:from.x,y:from.y},protocolToClient(start));
   assert.deepEqual({x:end.x,y:end.y},{x:19872,y:512});
   assert(leg.waypoints.slice(1).every((p,i)=>{
    const a=leg.waypoints[i];return geometry.traceFineMoveClient(a.x,a.y,p.x,p.y,{slide:false}).arrived;
   }));
   world.room={num:515};client.room={id:15};client.self={row:50,col:31,x:2016,y:3232};
   return {arrived:true,left_room:true};
  }});
  assert.equal(result.arrived,true,JSON.stringify(result));
  assert.deepEqual(result.opening,{x:1306,y:96});
  assert.deepEqual(result.landing,{room:515,row:50,col:31,x:2016,y:3232});
 }
});

test('an already observed Martyr portal is crossed once before its keeper-local node route',async()=>{
 const f=rpcFixture('melded',{key:'martyr',portal:true}),r=await runSingleNode(f.ctx,f.options,f.deps);
 assert.equal(r.ok,true,JSON.stringify(r));assert.deepEqual(f.actions.map(a=>a.name),['node_route','walk','node_route']);
 const absent=rpcFixture('melded',{key:'martyr',portal:true});absent.scene.objects=[];
 const refused=await runSingleNode(absent.ctx,absent.options,absent.deps);
 assert.equal(refused.ok,false);assert.deepEqual(absent.actions.map(a=>a.name),['node_route']);
});

test('identity changes and transport ambiguity never replay a node RPC or update memory',async()=>{
 const f=rpcFixture('melded');f.deps.observer.action=async()=>{f.actions.push('once');throw Error('ambiguous transport timeout');};
 const r=await runSingleNode(f.ctx,f.options,f.deps);assert.equal(r.ok,false);assert.equal(f.actions.length,1);assert.equal(f.memory.length,0);
 const changed=rpcFixture('melded'),act=changed.deps.observer.action;changed.deps.observer.action=async(...a)=>{const r=await act(...a);changed.scene.connection_revision++;return r;};
 const q=await runSingleNode(changed.ctx,changed.options,changed.deps);assert.equal(q.ok,false);assert.equal(changed.memory.length,0);
});

test('normal characters cannot start a guest acquisition or travel to the Underworld',async()=>{
 const health={fleet:'test',game_server:{host:'127.0.0.1',port:15959},session_characters:{fixture:'Fixture'}},ctx={agent:'fixture',fleet:'test',state:{},call:async()=>({room:{num:2}})};
 await assert.rejects(checkNodeRequest(ctx,{node:'mausoleum'},{health,rostered:health.game_server}),/guest_only/);
 await assert.rejects(checkNodeRequest(ctx,{node:'corpse'},{health,rostered:health.game_server}),/existing-underworld/);
});

test('Peak preflight reads live broker health at the resolved control URL',async t=>{
 const control='http://127.0.0.1:18901/';
 const previous=process.env.M59_CONTROL_URL;
 process.env.M59_CONTROL_URL=control;
 t.after(()=>{if(previous===undefined)delete process.env.M59_CONTROL_URL;else process.env.M59_CONTROL_URL=previous;});
 const game={host:'192.0.2.59',port:15959};
 const health={fleet:'test',game_server:game,session_characters:{fixture:'Fixture'}};
 const requests=[];
 t.mock.method(globalThis,'fetch',async url=>{
  requests.push(String(url));
  return new Response(JSON.stringify(health));
 });
 const ctx={agent:'fixture',fleet:'test',state:{},call:async name=>{
  assert.equal(name,'look');
  return {room:{num:2}};
 }};
 await assert.rejects(checkNodeRequest(ctx,{node:'peak',mode:'meld'},{rostered:game}),/remote_requires_exact_expected_game/);
 assert.equal(await checkNodeRequest(ctx,{node:'peak',mode:'meld',expectedGame:'192.0.2.59:15959'},{rostered:game}),true);
 assert.deepEqual(requests,[control+'health',control+'health']);
 assert.equal(ctx.state.nodeRequest.mode,'meld');
 assert.equal(ctx.state.nodeEntryRoom,516);
});

test('Peak and Avar reuse narrow native-proved directional books for approach and return',async()=>{
 for(const [room,from,goal,jumps] of [
  [515,{x:31232,y:50688},{kind:'range',row:20,col:17,within:2},2],
  [515,{x:16768,y:19840},{kind:'square',row:50,col:31},0],
  [2154,{x:512,y:15872},{kind:'range',row:34,col:52,within:2},0],
  [2154,{x:52224,y:34560},{kind:'square',row:16,col:1},0]]){
  const f=h.fixture({from:{room,x:from.x/16+64,y:from.y/16+64}},{maxPackets:400,maxMs:30000});
  const p=await planNodeApproachAsync(f.s.world.geometry,f.s.world.map,from,goal,{room,maxMs:5000,maxJumps:jumps});
  assert.equal(p.ok,true,JSON.stringify(p));assert.equal(p.audit.ok,true);assert.equal(p.jumps,jumps);
  assert.match(p.source,/m59-(peak|avar)-node-rails/);
  assert.equal(p.boarding,undefined);
  for(const leg of p.legs.filter(l=>l.kind==='jump'))assert(nodeJumpDeclaration(f.s.world.geometry,room,leg));
 }
});

test('square-only Cave declarations retain existing supported native takeoff/landing semantics',()=>{
 const f=h.fixture({from:{room:27,x:2976,y:2336}},{maxPackets:4,maxMs:10000}),geo=f.s.world.geometry;
 const leg={kind:'jump',declared:true,from:{row:36,col:46},to:{row:34,col:46}};
 const declaration=nodeJumpDeclaration(geo,27,leg);
 assert(declaration);assert.equal(Math.floor(declaration.from_fine.y/1024)+1,36);assert.equal(Math.floor(declaration.to_fine.y/1024)+1,34);
 assert.equal(nodeJumpDeclaration(geo,27,{...leg,to:{row:33,col:46}}),null);
});

test('ordinary native fallback keeps one bounded owned attempt and never replays after movement failure',async()=>{
 const f=fixture(),goal={kind:'range',row:17,col:11,within:0};let calls=0;
 f.s.walkTo=async(col,row,options)=>{calls++;assert.equal(options.movementGeneration,0);assert.equal(options.maxSteps,12);f.c.room.objects.set(f.c.selfId,{...f.c.self,row,col,x:col*64+32,y:row*64+32,predicted:false});return {arrived:true};};
 const r=await runNodeRoute(f.s,{node:'victoria',mode:'approach',maxSteps:12},{...f.settings,objective:{...f.objective,approachGoal:goal},plan:async()=>({ok:false,reason:'node_route_not_proved'})});
 assert.equal(r.arrived,true);assert.equal(calls,1);assert.equal(f.activations.length,0);
 const failed=fixture();failed.s.walkTo=async()=>{calls++;return {arrived:false,reason:'movement_deviation'};};
 const q=await runNodeRoute(failed.s,{node:'victoria',mode:'approach',maxSteps:12},{...failed.settings,objective:{...failed.objective,approachGoal:goal},plan:async()=>({ok:false,reason:'node_route_planning_budget'})});
 assert.equal(q.arrived,false);assert.equal(q.reason,'movement_deviation');assert.equal(calls,2);
});

test('special Ukgoth gate failures cannot use an ordinary fallback and in-box activation skips its external access step',async()=>{
 const f=fixture('ukgoth'),objective={...f.objective,target:{row:27,col:61},approachGoal:{kind:'range',row:27,col:61,within:2}};let calls=0;
 f.s.walkTo=async()=>{throw Error('special link cannot use ordinary fallback');};
 const r=await runNodeRoute(f.s,{node:'ukgoth',mode:'approach'},{...f.settings,objective,reachInner:async()=>{calls++;return {arrived:false,status:'awaiting_relic_floor',reason:'external_relic_floor_not_observed',staged:true};}});
 assert.equal(r.status,'awaiting_relic_floor');assert.equal(calls,1);assert.equal(f.activations.length,0);
 const inside=fixture('ukgoth'),q=await runNodeRoute(inside.s,{node:'ukgoth',mode:'meld'},{...inside.settings,reachInner:async()=>{throw Error('must not redo access for in-box body');}});
 assert.equal(q.status,'melded');
 const back=await runNodeRoute(inside.s,{node:'ukgoth',mode:'return'},{...inside.settings,objective:{...inside.objective,returnGoal:null}});
 assert.equal(back.reason,'node_return_goal_unavailable');
});

test('Ukgoth stage returns readiness before any external action or activation',async()=>{
 const f=fixture('ukgoth'),objective={...f.objective,target:{row:27,col:61}};
 const r=await runNodeRoute(f.s,{node:'ukgoth',mode:'stage'},{...f.settings,objective,reachInner:async(s,options)=>{
  assert.equal(options.stageOnly,true);assert.equal(s,f.s);return {arrived:true,status:'relic_stage_ready'};
 }});
 assert.equal(r.arrived,true);assert.equal(r.status,'relic_stage_ready');assert.equal(f.activations.length,0);
 const rpc=rpcFixture('relic_stage_ready',{key:'ukgoth',mode:'stage'}),receipt=await runSingleNode(rpc.ctx,rpc.options,rpc.deps);
 assert.equal(receipt.ok,true);assert.equal(rpc.memory.length,0);assert.equal(rpc.actions[0].args.mode,'stage');
 await assert.rejects(script.steps({node:'fey',mode:'stage'}),/Ukgoth stage/);
});

test('an actual lower-limb footing boards a native-proved suffix without replaying prior falls',async()=>{
 const f=h.fixture({from:{room:515,x:10128/16+64,y:23408/16+64}},{maxPackets:4,maxMs:30000}),goal={kind:'range',row:20,col:17,within:2};
 const p=await planNodeApproachAsync(f.s.world.geometry,f.s.world.map,{x:10128,y:23408},goal,{room:515,maxMs:5000,maxJumps:0});
 assert.equal(p.ok,true,JSON.stringify(p));assert.equal(p.jumps,0);assert(p.legs.every(l=>l.kind==='walk'));
 assert.deepEqual(p.legs[0].sourceWaypoints?.[0]??p.legs[0].waypoints[0],{x:10128,y:23408});
});

test('Peak recovery boards a checked walk from the exact stopped and survival-adjusted bodies',async()=>{
 const map=loadMap(),geo=RoomGeometry.fromJSON(map.rooms[515].roo),goal={kind:'range',row:20,col:17,within:2};
 for(const source of [{x:1696,y:2464},{x:1696,y:2656},{x:1656,y:2464}]){
  const from=protocolToClient(source),plan=await planNodeApproachAsync(geo,map,from,goal,{room:515,maxMs:5000,maxJumps:2});
  assert.equal(plan.ok,true,JSON.stringify(plan));assert.match(plan.source,/m59-peak-node-rails/);assert.equal(plan.jumps,2);
  assert.equal(plan.boarding.kind,'peak-nearby-native-walk');assert(plan.boarding.distance>1024&&plan.boarding.distance<=3072);
  assert.deepEqual(plan.boarding.points[0],from);assert.deepEqual(plan.legs[0].sourceWaypoints[0],from);
  const floor=geo.floorBaseAtClient(from.x,from.y);
  for(const [index,p] of plan.boarding.points.entries()){
   assert.equal(p.x%16,0);assert.equal(p.y%16,0);assert(Math.abs(geo.floorBaseAtClient(p.x,p.y)-floor)<=384);
   if(index){const a=plan.boarding.points[index-1];assert(Math.hypot(p.x-a.x,p.y-a.y)<=96);assert.equal(geo.traceFineMoveClient(a.x,a.y,p.x,p.y,{slide:false}).arrived,true);}
  }
  assert.equal(auditNodeWalk(plan,geo).ok,true);
 }
 const canonical=await planNodeApproachAsync(geo,map,{x:31232,y:50688},goal,{room:515,maxMs:5000,maxJumps:2});
 assert.equal(canonical.ok,true);assert.equal(canonical.boarding,undefined);
 const completedFalls=await planNodeApproachAsync(geo,map,{x:10128,y:23408},goal,{room:515,maxMs:5000,maxJumps:0});
 assert.equal(completedFalls.ok,true);assert.equal(completedFalls.jumps,0);assert.equal(completedFalls.boarding,undefined);
});

// Ancient 2026-12-04 (Waldorf): the classic walk_to dropped the body into the
// 3520 valley at r42c32 and every checked plan from there, and from both canonical
// entries, spent its whole budget. The local tour bake's rails slide along walls
// and fail the exact chord proof; the committed strict book must plan at once.
test('Ancient plans its three declared falls from the valley and from every entry within budget',()=>{
 const map=loadMap(),geo=RoomGeometry.fromJSON(map.rooms[579].roo),goal={kind:'range',row:52,col:30,within:2};
 geo.roomNum=579;const mask=geo.buildStepMask();if(mask)geo.attachStepMask(mask);
 for(const from of [protocolToClient({x:2104,y:2736}),{x:72192,y:39424},{x:75264,y:38400},{x:16432,y:128}]){
  const began=Date.now(),plan=planNodeApproach(geo,map,from,goal,{room:579,maxMs:5000,maxJumps:4});
  assert.equal(plan.ok,true,JSON.stringify({from,plan}));assert.match(plan.source,/m59-ancient-node-rails/);
  assert.equal(plan.jumps,3);assert(Date.now()-began<5000);assert.equal(auditNodeWalk(plan,geo).ok,true);
  assert.deepEqual(plan.legs.filter(l=>l.kind==='jump').map(l=>`r${l.declaration.from.row}c${l.declaration.from.col}`),['r40c33','r38c33','r38c31']);
  for(const leg of plan.legs.filter(l=>l.kind==='walk'))for(let i=1;i<leg.waypoints.length;i++){const a=leg.waypoints[i-1],b=leg.waypoints[i];
   assert.equal(geo.traceFineMoveClient(a.x,a.y,b.x,b.y,{slide:false}).arrived,true);}
 }
 assert.equal(nodeRailCandidates(579,geo.security+1,{x:75264,y:38400},goal,geo).filter(c=>/ancient/.test(c.source)).length,0);
});

test('Peak recovery cannot bridge a wall or an intermediate committing drop',()=>{
 const map=loadMap(),geo=RoomGeometry.fromJSON(map.rooms[515].roo),from={x:26112,y:38400},goal={kind:'range',row:20,col:17,within:2};
 for(const obstruction of ['wall','drop']){
  const guarded=new Proxy(geo,{get(target,key){
   if(obstruction==='wall'&&key==='traceFineMoveClient')return(ax,ay,bx,by,options)=>ax===from.x&&ay===from.y&&Math.hypot(bx-ax,by-ay)>1024
    ?{arrived:false,blocked:true}:target.traceFineMoveClient(ax,ay,bx,by,options);
   if(obstruction==='drop'&&key==='floorBaseAtClient')return(x,y,...args)=>x>from.x+64&&x<from.x+1024
    ?target.floorBaseAtClient(x,y,...args)-512:target.floorBaseAtClient(x,y,...args);
   const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }});
  assert.equal(nodeRailCandidates(515,geo.security,from,goal,guarded).length,0,obstruction);
 }
});

test('a blocked final stone point is still a confirmed per-axis activation-region arrival',async()=>{
 const f=fixture(),goal={kind:'range',row:20,col:11,within:2};
 const r=await runNodeRoute(f.s,{node:'victoria',mode:'approach'},{...f.settings,objective:{...f.objective,approachGoal:goal},
  plan:async()=>({ok:true,legs:[{kind:'walk',waypoints:[{x:10752,y:19456}]}]}),
  walk:async()=>{f.c.room.objects.set(f.c.selfId,{...f.c.self,row:18,col:11,y:1184,predicted:false});return {arrived:false,reason:'object_blocked'};}});
 assert.equal(r.arrived,true);assert.equal(r.status,'approached');assert.equal(f.activations.length,0);
});

test('classic default meld retains safe rest, stand and the prior health/body crawl controls',async()=>{
 const steps=await script.steps({node:'cave',healBelow:0.7,bodyRetries:12});
 assert(steps.some(s=>s.do==='rest'&&s.optional===true&&s.health===0.99));
 assert.equal(steps.filter(s=>s.do==='act'&&s.tool==='rest'&&s.args?.stand===true).length,2);
 const crawl=steps.find(s=>s.do==='crawl_to');assert.equal(crawl.healBelow,0.7);assert.equal(crawl.bodyRetries,12);assert.equal(crawl.within,2);
 const explicit=await script.steps({node:'cave',mode:'meld'});assert.equal(explicit.some(s=>s.do==='crawl_to'),false);
 // Ancient's stone is reached only by three declared falls; a plain walk_to
 // falls into the valley instead (Waldorf, 2026-12-04), so it has no classic.
 const ancient=await script.steps({node:'ancient'});assert.equal(ancient.some(s=>s.do==='crawl_to'||s.do==='walk_to'&&s.optional),false);
});

test('Ukgoth and Martyr normal roads stage through598 unless already in the destination area',async()=>{
 for(const node of ['ukgoth','martyr']){
  const objective=nodeObjective(node),health={fleet:'test',game_server:{host:'127.0.0.1',port:15959},session_characters:{fixture:'Fixture'}};
  for(const from of [2,599,objective.room]){
   const ctx={agent:'fixture',fleet:'test',state:{},call:async()=>({room:{num:from}})};
   await checkNodeRequest(ctx,{node},{health,rostered:health.game_server});
   assert.equal(ctx.state.nodeFirstRoad,[599,47].includes(from)?(from===objective.room?objective.room:599):598);
   assert.equal(ctx.state.nodeEntryRoom,from===objective.room?objective.room:599);
  }
 }
});

test('portal identity drift is refused at the fresh inside-stage observation before crossing',async()=>{
 const f=rpcFixture('approached',{key:'martyr',mode:'approach',portal:true}),act=f.deps.observer.action;
 f.deps.observer.action=async(...args)=>{const r=await act(...args);if(args[0]==='node_route')f.scene.connection_revision++;return r;};
 const r=await runSingleNode(f.ctx,f.options,f.deps);
 assert.equal(r.ok,false);assert.equal(r.failure,'node_identity_changed');assert.deepEqual(f.actions.map(a=>a.name),['node_route']);
});

test('external interruption after a worker proof stops before any owned movement packet',async()=>{
 const f=fixture();let interrupted=false,walked=0;
 const r=await runNodeRoute(f.s,{node:'victoria',mode:'approach',isInterrupted:()=>interrupted},{...f.settings,
  objective:{...f.objective,approachGoal:{kind:'square',row:20,col:11}},
  plan:async()=>{interrupted=true;return {ok:true,legs:[{kind:'walk',waypoints:[{x:10752,y:19456}]}]};},
  walk:async()=>{walked++;throw Error('interrupted route cannot move');}});
 assert.equal(r.arrived,false);assert.equal(r.reason,'movement_cancelled');assert.equal(walked,0);assert.equal(f.packets.length,0);assert.equal(f.activations.length,0);
});
