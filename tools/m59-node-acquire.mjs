// Node objectives through the existing native checked-rail and declared-fall controllers.
// Planning runs in a bounded worker. External prerequisites are observed, never manufactured.
import {Worker,parentPort,workerData} from 'node:worker_threads';
import {RoomGeometry,MAX_STEP_HEIGHT} from './m59-roo.mjs';
import {fineRouter} from './m59-fineroute.mjs';
import {readFileSync} from 'node:fs';
import {protocolToClient,clientToProtocol} from './m59-finepos.mjs';
import {roomExitSquares} from './m59-map.mjs';
import {auditNodeWalk} from './m59-node-route-audit.mjs';
import {coalesceCheckedRailLeg} from './m59-rail-coalesce.mjs';
import {walkCheckedRail} from './m59-rail-walk.mjs';
import {fallJumpsIn} from './m59-falljump.mjs';
import {declaredJumpMoveOptions,prepareDeclaredJump,planDeclaredTakeoff} from './m59-jump-takeoff.mjs';
import {landingCheck} from './m59-railfollow.mjs';
import {avoidUnderworldTriggers} from './m59-underworld-node.mjs';
import {nodeObjective,nodeObjectiveGate} from './m59-node-objectives.mjs';
import {meldVerdict,classifyNode} from './m59-nodecheck.mjs';
import {enterPeakFromHills,HILLS_ROOM,PEAK_ROOM} from './m59-peak-node-entry.mjs';
import {fleetName} from './m59-fleetpath.mjs';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const near=(a,b)=>a&&b&&Math.hypot(a.x-b.x,a.y-b.y)<.1;
export function nodeJumpDeclaration(geo,room,leg){
 const raw=fallJumpsIn(Number(room)).find(j=>j.from.row===leg.from?.row&&j.from.col===leg.from?.col&&j.to.row===leg.to?.row&&j.to.col===leg.to?.col);
 if(!raw||leg.declared!==true)return null;
 const footing=square=>{
  let best=null;for(let i=1;i<8;i++)for(let k=1;k<8;k++){
   const p={x:(square.col-1)*1024+Math.round(1024*i/8),y:(square.row-1)*1024+Math.round(1024*k/8)},floor=geo.floorBaseAtClient(p.x,p.y);
   if(Number.isFinite(floor)&&(!best||floor>best.floor))best={...p,floor};
  }return best;
 };
 const from=raw.from_fine??leg.declared_from??footing(raw.from),to=raw.to_fine??leg.declared_to??footing(raw.to);
 const inside=(p,s)=>p&&Math.floor(p.x/1024)+1===s.col&&Math.floor(p.y/1024)+1===s.row;
 if(!inside(from,raw.from)||!inside(to,raw.to)||raw.from_fine&&!near(raw.from_fine,leg.declared_from??leg.declaration?.from_fine)||raw.to_fine&&!near(raw.to_fine,leg.declared_to??leg.declaration?.to_fine))return null;
 return {...raw,from_fine:from,to_fine:to};
}

export function inNodeGoal(body,goal){
 if(!body||!goal)return false;
 if(goal.kind==='point'){const p=protocolToClient(body);return Math.hypot(p.x-goal.x,p.y-goal.y)<=32;}
 return Math.abs(body.row-goal.row)<=Number(goal.within??goal.range??0)&&Math.abs(body.col-goal.col)<=Number(goal.within??goal.range??0);
}
const clientInGoal=(p,goal)=>goal.kind==='point'?Math.hypot(p.x-goal.x,p.y-goal.y)<=32:
 Math.abs(Math.floor(p.y/1024)+1-goal.row)<=Number(goal.within??goal.range??0)&&Math.abs(Math.floor(p.x/1024)+1-goal.col)<=Number(goal.within??goal.range??0);
// Recovery beside Peak's measured rail is still ordinary walking. Require the
// exact wire microsteps and keep the entire bridge within one native step of
// its starting floor; an adjacent lower limb is not permission for a new fall.
function peakRailBridge(geo,from,to){
 const distance=Math.hypot(to.x-from.x,to.y-from.y),startFloor=geo.floorBaseAtClient(from.x,from.y);
 if(distance>3072||!Number.isFinite(startFloor))return null;
 const whole=geo.traceFineMoveClient(from.x,from.y,to.x,to.y,{slide:false});
 if(!whole?.arrived||whole.blocked||!near(whole,to))return null;
 const points=[from],n=Math.max(1,Math.ceil(distance/64));let previousFloor=startFloor;
 for(let i=1;i<=n;i++){
  const p=protocolToClient(clientToProtocol({x:from.x+(to.x-from.x)*i/n,y:from.y+(to.y-from.y)*i/n}));
  if(near(points.at(-1),p))continue;
  const floor=geo.floorBaseAtClient(p.x,p.y);
  if(!Number.isFinite(floor)||Math.abs(floor-startFloor)>MAX_STEP_HEIGHT||Math.abs(floor-previousFloor)>MAX_STEP_HEIGHT)return null;
  const previous=points.at(-1),trace=geo.traceFineMoveClient(previous.x,previous.y,p.x,p.y,{slide:false});
  if(Math.hypot(p.x-previous.x,p.y-previous.y)>96||!trace?.arrived||trace.blocked||!near(trace,p))return null;
  points.push(p);previousFloor=floor;
 }
 return near(points.at(-1),to)?{points,distance,startFloor,endFloor:previousFloor}:null;
}
export function nodeRailCandidates(room,security,from,goal,geo=null){
 const candidates=[];
 // Explicit small, source-attested directional books. Every point, wire chord
 // and declared jump is re-proved against the current live geometry below.
 // Ancient (579): the local tour bake's rails were cut with a slide-tolerant edge
 // and fail this planner's exact chord proof, so the room had no usable rail and
 // the fine-router fallback spent the whole planning budget. Its committed book
 // is the same three-fall climb re-cut under slide:false.
 for(const path of ['../substrate/m59-peak-node-rails.json','../substrate/m59-avar-node-rails.json','../substrate/m59-ukgoth-node-rails.json','../substrate/m59-martyr-node-rails.json','../substrate/m59-ancient-node-rails.json','../substrate/node-tour-rails.json','../substrate/node-rails.json']){
  let book;try{book=JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));}catch{continue;}
  if(book.format==='m59-node-rail-set/1'&&(book.room!==Number(room)||book.security!==security))continue;
  const routes=book.format==='m59-node-rail/1'&&book.room===Number(room)&&book.security===security
   ?[book.approach,book.return]:book.stones?.filter(s=>s.room===Number(room)).flatMap(s=>s.routes??[])??[];
  for(const route of routes){
   const first=route?.legs?.find(l=>l.kind==='walk')?.waypoints?.[0],last=route?.legs?.at(-1)?.waypoints?.at(-1);
   if(!first||!last||!clientInGoal(last,goal))continue;
   let boarding=null,bridge=null;
   if(geo){
    const z=geo.floorBaseAtClient(from.x,from.y);
    for(let li=route.legs.length-1;li>=0&&!boarding;li--){const leg=route.legs[li];if(leg.kind!=='walk')continue;
     for(let pi=leg.waypoints.length-1;pi>=0;pi--){const p=leg.waypoints[pi];
      if(Math.hypot(p.x-from.x,p.y-from.y)>1024||!Number.isFinite(z)||Math.abs(geo.floorBaseAtClient(p.x,p.y)-z)>16)continue;
      const trace=geo.traceFineMoveClient(from.x,from.y,p.x,p.y,{slide:false});
      if(near(from,p)||trace?.arrived===true&&!trace.blocked&&near(trace,p)){boarding={li,pi};break;}
     }
    }
    // Keep the canonical one-square boarding choice above unchanged. A body
    // stopped beside Peak's entrance rail may need a short checked connector.
    if(!boarding&&Number(room)===PEAK_ROOM&&path==='../substrate/m59-peak-node-rails.json'){
     for(let li=route.legs.length-1;li>=0&&!boarding;li--){const leg=route.legs[li];if(leg.kind!=='walk')continue;
      for(let pi=leg.waypoints.length-1;pi>=0;pi--){const p=leg.waypoints[pi];
       if(Math.hypot(p.x-from.x,p.y-from.y)>3072)continue;
       const proof=peakRailBridge(geo,from,p);if(proof){boarding={li,pi};bridge=proof;break;}
      }
     }
    }
   }else if(Math.hypot(first.x-from.x,first.y-from.y)<=1024)boarding={li:0,pi:0};
   if(!boarding)continue;
   const legs=structuredClone(route.legs.slice(boarding.li));legs[0].waypoints=legs[0].waypoints.slice(boarding.pi);
   for(const leg of legs)if(leg.kind==='jump'){
    const known=fallJumpsIn(Number(room)).find(j=>near(j.from_fine,leg.declared_from??leg.fromFine)&&near(j.to_fine,leg.declared_to??leg.toFine));
    if(known)Object.assign(leg,{from:known.from,to:known.to,declared_from:known.from_fine,declared_to:known.to_fine,declared:true});
   }
   if(bridge)legs[0].waypoints=[...bridge.points.slice(0,-1),...legs[0].waypoints];
   else if(!near(from,legs[0].waypoints[0]))legs[0].waypoints.unshift(from);
   candidates.push({ok:true,room:Number(room),legs,all_declared:true,jumps:legs.filter(l=>l.kind==='jump').length,source:path,
    ...(bridge?{boarding:{kind:'peak-nearby-native-walk',leg:boarding.li,index:boarding.pi,distance:bridge.distance,startFloor:bridge.startFloor,endFloor:bridge.endFloor,points:bridge.points}}:{})});
  }
 }
 return candidates;
}
export function planNodeApproach(geo,map,from,goal,{room=geo.roomNum,maxMs=5000,maxJumps=4,now=Date.now}={}){
 const until=now()+Math.max(1,maxMs);let expired=false;
 const check=()=>{if(now()>=until){expired=true;throw Error('node_route_planning_budget');}};
 const avoid=roomExitSquares(map.rooms[room],{rows:geo.rows,cols:geo.cols,includeInland:true,
  from:{row:Math.floor(from.y/1024)+1,col:Math.floor(from.x/1024)+1,confirmed:true}});
 const cell=p=>(Math.floor(p.y/1024)+1)+','+(Math.floor(p.x/1024)+1),startCell=cell(from);
 const goalCells=new Set();
 if(goal.kind==='point')goalCells.add(cell(goal));
 else {const radius=Number(goal.within??goal.range??0);for(let dr=-radius;dr<=radius;dr++)for(let dc=-radius;dc<=radius;dc++)goalCells.add((goal.row+dr)+','+(goal.col+dc));}
 // A confirmed boundary arrival may leave its own cell toward the interior.
 // That exemption is directed: an edge from elsewhere cannot re-enter it. A
 // source-backed return goal may stop on its named interior boundary square;
 // the normal outward crossing remains a separate native operation.
 const forbidden=(key,origin)=>avoid.has(key)&&!goalCells.has(key)&&!(key===startCell&&cell(origin)===startCell);
 for(const key of goalCells)if(avoid.has(key)){
  const [row,col]=key.split(',').map(Number),apron=roomExitSquares(map.rooms[room],{rows:geo.rows,cols:geo.cols,includeInland:true,from:{row,col,confirmed:true}});
  for(const previous of avoid)if(!apron.has(previous))avoid.delete(previous);
 }
 const native=Number(room)===1?avoidUnderworldTriggers(geo):geo;
 const guarded=new Proxy(native,{get(target,key){
  if(key==='traceFineMoveClient')return(ax,ay,bx,by,options)=>{
   check();const trace=target.traceFineMoveClient(ax,ay,bx,by,options);
   if(trace.arrived){const n=Math.max(1,Math.ceil(Math.hypot(bx-ax,by-ay)/64));
    for(let i=1;i<=n;i++)if(forbidden((Math.floor((ay+(by-ay)*i/n)/1024)+1)+','+(Math.floor((ax+(bx-ax)*i/n)/1024)+1),{x:ax,y:ay}))
     return {...trace,arrived:false,moved:false,blocked:true,reason:'node_route_exit_exclusion'};
   }return trace;
  };
  if(key==='floorBaseAtClient')return(...args)=>{check();return target.floorBaseAtClient(...args);};
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
 }});
 const validate=plan=>{
  check();if(!plan?.ok||plan.all_declared!==true||(plan.jumps??0)>maxJumps)return null;
  const audit=auditNodeWalk(plan,guarded);if(expired)throw Error('node_route_planning_budget');if(!audit.ok)return null;
  const legs=[];
  for(const leg of plan.legs){
   if(leg.kind==='jump'){
    const declaration=nodeJumpDeclaration(guarded,room,leg);if(!declaration)return null;
    legs.push({...leg,declaration});
   }else if(leg.kind==='walk'){
    // Keep the actually checked points. Re-sampling at a different lattice can
    // invent an unproved shelf lip; the native keeper already understands these
    // original exact points and repeats its own body-aware proof at dispatch.
    for(let i=1;i<leg.waypoints.length;i++)if(!guarded.traceFineMoveClient(leg.waypoints[i-1].x,leg.waypoints[i-1].y,leg.waypoints[i].x,leg.waypoints[i].y,{slide:false})?.arrived)return null;
    legs.push(coalesceCheckedRailLeg(guarded,leg,{avoidSquares:avoid,maxDistance:64}));
   }else return null;
  }
  const last=legs.at(-1)?.waypoints?.at(-1);if(!last||!clientInGoal(last,goal))return null;
  return {ok:true,room:Number(room),goal,legs,jumps:plan.jumps,audit,all_declared:true,source:plan.source??'fine-router',...(plan.boarding?{boarding:plan.boarding}:{})};
 };
 try{
  for(const plan of nodeRailCandidates(room,geo.security,from,goal,guarded)){const hit=validate(plan);if(hit)return hit;}
  const candidates=[];
  if(goal.kind==='point')candidates.push(goal);
  else {const range=Number(goal.within??goal.range??0);
   for(let dr=-range;dr<=range;dr++)for(let dc=-range;dc<=range;dc++){
    const p={row:goal.row+dr,col:goal.col+dc};if(p.row>=1&&p.row<=geo.rows&&p.col>=1&&p.col<=geo.cols)candidates.push(p);
   }
   candidates.sort((a,b)=>Math.hypot((a.col-.5)*1024-from.x,(a.row-.5)*1024-from.y)-Math.hypot((b.col-.5)*1024-from.x,(b.row-.5)*1024-from.y));
  }
  // A direct native-proved line need not flood an entire room first.
  for(const target of candidates){
   check();const to=goal.kind==='point'?target:{x:(target.col-.5)*1024,y:(target.row-.5)*1024};
   if(!guarded.traceFineMoveClient(from.x,from.y,to.x,to.y,{slide:false})?.arrived)continue;
   const n=Math.max(1,Math.ceil(Math.hypot(to.x-from.x,to.y-from.y)/96)),points=Array.from({length:n+1},(_,i)=>({x:from.x+(to.x-from.x)*i/n,y:from.y+(to.y-from.y)*i/n}));
   const hit=validate({ok:true,room:Number(room),all_declared:true,jumps:0,legs:[{kind:'walk',waypoints:points}],source:'native-direct'});if(hit)return hit;
  }
  // The existing square router is a cheap proposal on ordinary terrain. It
  // grants no movement authority: every emitted stand-point chord and its exact
  // wire rounding must pass the same native checks as any fine route.
  for(const target of candidates){
   check();const square=goal.kind==='point'?{row:Math.floor(target.y/1024)+1,col:Math.floor(target.x/1024)+1}:target;
   const proposal=geo.path(Math.floor(from.y/1024)+1,Math.floor(from.x/1024)+1,square.row,square.col,{collision:true,maxNodes:6000,avoid});
   if(!proposal.found||proposal.steps.some(s=>s.fall))continue;
   const points=[from,...proposal.steps.map(s=>geo.standPoint(s.row,s.col))];
   if(points.some(p=>!p))continue;if(goal.kind==='point')points.push(target);
   const hit=validate({ok:true,room:Number(room),all_declared:true,jumps:0,legs:[{kind:'walk',waypoints:points}],source:'native-checked-square-proposal'});if(hit)return hit;
  }
  const router=fineRouter(Number(room),{geometry:guarded,worldMap:map,exactWalk:true});
  for(const target of candidates){
   check();const plan=goal.kind==='point'?router.planWalkToPoint(from,target):router.plan(from,target,{maxJumps,allowCandidates:false});
   if(expired)throw Error('node_route_planning_budget');const hit=validate(plan);if(hit)return hit;
  }
  return {ok:false,reason:expired?'node_route_planning_budget':'node_route_not_proved',goal,max_jumps:maxJumps};
 }catch(error){if(error.message==='node_route_planning_budget')return {ok:false,reason:error.message};throw error;}
}
export function planNodeApproachAsync(geo,map,from,goal,{room,maxMs=5000,maxJumps=4,cancelled=()=>false}={}){
 if(cancelled())return Promise.resolve({ok:false,cancelled:true,reason:'movement_cancelled'});
 return new Promise(resolve=>{
  let worker;
  try{
   // Dependencies resolve their fleet while importing, before the worker body
   // runs. Bind argv explicitly, including '-' when the parent chose unnamed.
   worker=new Worker(new URL(import.meta.url),{execArgv:[],argv:['--fleet',fleetName()||'-'],resourceLimits:{maxOldGenerationSizeMb:256},workerData:{kind:'m59-node-route/1',
    geometry:geo.toJSON({includeSurfaces:false,graphEntrySquares:[],edgeDirections:[]}),stepMask:geo._stepMask,room,map:{rooms:{[room]:Object.fromEntries(Object.entries(map.rooms[room]).filter(([key,value])=>!key.startsWith('_')&&typeof value!=='function'))}},from,goal,maxMs,maxJumps}});
  }catch(error){resolve({ok:false,reason:'node_route_worker_error',error:error.message});return;}
  let done=false;const finish=result=>{if(done)return;done=true;clearTimeout(timer);clearInterval(poll);resolve(result);};
  // Do not terminate a compiling worker: Windows Node25 can crash its keeper.
  // The native-trace deadline throws inside the search, so it also ends naturally.
  const timer=setTimeout(()=>finish({ok:false,reason:'node_route_worker_budget'}),maxMs+1000);
  const poll=setInterval(()=>{if(cancelled())finish({ok:false,cancelled:true,reason:'movement_cancelled'});},25);
  worker.once('message',finish);worker.once('error',e=>finish({ok:false,reason:'node_route_worker_error',error:e.message}));
  worker.once('exit',code=>{if(!done)finish({ok:false,reason:'node_route_worker_exit',code});});
 });
}
const objectName=(c,o)=>o?.name??c.rsc?.get?.(o?.nameRsc)??'';
export function observedNode(session,objective){
 const c=session.client,target=objective.target;
 const found=[...(c.room?.objects?.values?.()??[])].filter(o=>
  Math.abs(o.row-target.row)<=1&&Math.abs(o.col-target.col)<=1&&
  (objective.key==='corpse'?/^rip in space$/i.test(objectName(c,o)):
   (objective.observation?.nodeNames??[]).some(name=>name.toLowerCase()===objectName(c,o).toLowerCase())||/mana node|fey node|avar node/i.test(objectName(c,o))));
 return found.length===1?found[0]:null;
}
export async function runNodeRoute(session,{node,mode='meld',maxMs=600000,maxPlanningMs=5000,maxJumps=4,maxSteps=120,isInterrupted:requestedInterrupt=null}={},
 {plan=planNodeApproachAsync,walk=walkCheckedRail,now=Date.now,wait=sleep,jumpAttempts=3,objective:givenObjective=null,gate=nodeObjectiveGate,reachInner=null,isInterrupted=typeof requestedInterrupt==='function'?requestedInterrupt:()=>false}={}){
 const objective=givenObjective??nodeObjective(node);if(!objective)throw Error('unknown node objective');
 if(!givenObjective&&objective.key==='ukgoth'&&mode==='return'){
  const {runUkgothNodeReturn}=await import('./m59-ukgoth-node-route.mjs');
  return runUkgothNodeReturn(session,{maxMs,isInterrupted});
 }
 if(!givenObjective&&objective.key==='martyr'&&mode==='return'){
  const {runMartyrNodeReturn}=await import('./m59-martyr-node-route.mjs');
  return runMartyrNodeReturn(session,{maxMs,isInterrupted},{routeTo:(s,goal,options={})=>runNodeRoute(s,{node:'martyr',mode:options.mode??'return',maxMs:options.maxMs??maxMs,isInterrupted:options.isInterrupted??isInterrupted},
   {objective:{...objective,returnGoal:goal,approachGoal:goal}})});
 }
 if(!['approach','meld','return','stage'].includes(mode)||mode==='stage'&&objective.key!=='ukgoth')throw Error('node mode must be approach, meld, return or Ukgoth stage');
 const c=session.need(),connection=c.sock,body=c.selfId,generation=session.movementGeneration;
 const until=now()+Math.max(1,Math.min(900000,Number(maxMs)||600000));
 const events=[],emit=(kind,data)=>events.push({kind,at:now(),...data});
 const result=(status,extra={})=>({arrived:['approached','melded','already','returned','relic_stage_ready','inner_path_ready'].includes(status),status,node:objective.key,mode,events,
  position:c.self?{room:session.world.room.num,row:c.self.row,col:c.self.col,x:c.self.x,y:c.self.y,predicted:!!c.self.predicted}:null,...extra});
 if(!givenObjective&&objective.key==='peak'&&mode!=='return'&&Number(session.world.room.num)===HILLS_ROOM){
  const entered=await enterPeakFromHills(session,{deadline:until,isInterrupted},{now,walk});
  emit('peak-entry',{reply:entered});
  if(!entered.arrived||Number(session.world.room.num)!==PEAK_ROOM)return result('stopped',{reason:entered.reason??'peak_entry_crossing_unconfirmed'});
 }
 const roomId=c.room.id;
 const fence=()=>session.client!==c||c.sock!==connection||c.room.id!==roomId||c.selfId!==body||session.movementWasCancelled(generation)||isInterrupted();
 const fresh=async()=>!!await session.confirmPosition()&&!fence()&&!!c.self&&!c.self.predicted;
 if(objective.guestOnly)return result('unavailable',{reason:'guest_only_node'});
 if(!await fresh())return result('stopped',{reason:fence()?'movement_cancelled':'position_confirmation_timeout'});
 const nodeState=()=>{const object=observedNode(session,objective),a=object?.animate??{};return classifyNode(object?.appearance?.animation??{type:a.animation,group:a.group,period:a.period,group_low:a.groupLow,group_high:a.groupHigh});};
 const state=()=>({playerKarma:c.statsById?.get?.('karma')?.value,nodeAlignment:nodeState().state==='normal'?'good':nodeState().state==='cursed'?'evil':null,room:session.world.room.num,alreadyInUnderworld:session.world.room.num===1,nodeObserved:!!observedNode(session,objective),
  centralRipObserved:objective.key==='corpse'&&!!observedNode(session,objective),inMeldBox:inNodeGoal(c.self,{...objective.target,kind:'range',within:2})});
 const approachGate=gate(objective.key,state(),{purpose:'approach',now:now()});
 if(!approachGate.ok)return result('prerequisite_required',{reason:approachGate.reason,missing:approachGate.missing});
 if(Number(session.world.room.num)!==Number(objective.room))return result('stopped',{reason:'node_destination_room_required',destination:objective.room});
 const goal=mode==='return'?objective.returnGoal:mode==='approach'?objective.approachGoal:{kind:'range',...objective.target,within:2};
 if(!goal)return result('unavailable',{reason:'node_return_goal_unavailable'});
 if(objective.key==='ukgoth'&&mode==='stage'&&inNodeGoal(c.self,{kind:'range',...objective.target,within:2}))return result('inner_path_ready');
 if(objective.key==='ukgoth'&&mode!=='return'&&!inNodeGoal(c.self,{kind:'range',...objective.target,within:2})){
  const inner=reachInner??(await import('./m59-ukgoth-node-route.mjs')).reachUkgothInnerPath;
  const reached=await inner(session,{deadline:until,isInterrupted:fence,stageOnly:mode==='stage'});emit('relic-floor',{reply:reached});
  if(!reached.arrived)return result(reached.status??'stopped',{reason:reached.reason,staged:reached.staged??false});
  if(!await fresh())return result('stopped',{reason:'ukgoth_inner_path_not_confirmed'});
  if(mode==='stage')return result(reached.status??'relic_stage_ready');
 }
 if(!inNodeGoal(c.self,goal)){
  let prepared=await plan(session.world.geometry,session.world.map,protocolToClient(c.self),goal,{room:objective.room,maxMs:Math.min(10000,Math.max(1,maxPlanningMs),Math.max(1,until-now())),maxJumps:Math.max(0,Math.min(8,Number(maxJumps)||0)),cancelled:fence});
  emit('plan',{plan:prepared});
  if(!prepared.ok){
   const ordinary=new Set(['victoria','sentinel','ancient','badlands','cave','peak','avar','fey']);
   // A search that reached its own bound can retain the existing native walk.
   // A worker that never initialized has supplied no movement proposal.
   const boundedRefusal=['node_route_not_proved','node_route_planning_budget'].includes(prepared.reason);
   if(!boundedRefusal||!ordinary.has(objective.key)||fence()||now()>=until||prepared.cancelled)
    return result('stopped',{reason:prepared.reason,missing:gate(objective.key,state(),{purpose:'meld',now:now()}).missing});
   // A bounded planning refusal is not a geography claim. Preserve the ordinary
   // native walker on established routes, with exactly one owned attempt. A
   // packet failure is terminal here; it never starts another planner/replay.
   const budget=Math.max(0,Math.min(384,Number(maxSteps)||0));
   const wire=goal.kind==='point'?clientToProtocol(goal):null;
   const token=Symbol('node-route-deadline'),checks=session.movementCancellationChecks??=new Map();
   checks.set(token,()=>fence()||now()>=until);let reply;
   try{reply=wire&&typeof session.approachFine==='function'
    ?await session.approachFine(Math.floor(wire.x/64),Math.floor(wire.y/64),{toX:wire.x,toY:wire.y,maxSteps:budget,movementGeneration:generation,controlToken:token})
    :await session.walkTo(goal.col,goal.row,{maxSteps:budget,hardCap:budget,movementGeneration:generation,controlToken:token,beforeMutation:()=>!fence()&&now()<until});}
   finally{checks.delete(token);}
   emit('ordinary-native-fallback',{planning_reason:prepared.reason,reply});
   if(fence()||reply?.cancelled||reply?.left_room||now()>=until||!await fresh()||!inNodeGoal(c.self,goal))
    return result('stopped',{reason:reply?.reason??'ordinary_node_goal_not_confirmed'});
   prepared={ok:true,legs:[]};
  }
  if(fence()||now()>=until)return result('stopped',{reason:fence()?'movement_cancelled':'node_route_budget'});
  for(const [index,leg] of prepared.legs.entries()){
   if(fence()||now()>=until)return result('stopped',{reason:fence()?'movement_cancelled':'node_route_budget'});
   if(leg.kind==='walk'){
    const next=prepared.legs[index+1],reply=await walk(session,{room:objective.room,leg,
     nextJump:next?.kind==='jump'?next.declaration:null,bodyDetour:true,timeoutMs:Math.max(1,until-now())});
    emit('walk',{index,reply});if(!reply.arrived&&!reply.joined_takeoff){
     if(goal.kind==='range'&&!reply.cancelled&&!reply.left_room&&!fence()&&await fresh()&&inNodeGoal(c.self,goal)){
      emit('activation-region-confirmed',{index});break;
     }
     return result('stopped',{reason:reply.reason??'node_walking_leg_failed'});
    }
   }else {
    if(leg.kind!=='jump')return result('stopped',{reason:'node_leg_kind_unavailable'});
    if(!await fresh())return result('stopped',{reason:'jump_origin_not_confirmed'});
    const declaration=nodeJumpDeclaration(session.world.geometry,objective.room,leg);
    if(!declaration||!near(declaration.from_fine,leg.declaration?.from_fine)||!near(declaration.to_fine,leg.declaration?.to_fine))return result('stopped',{reason:'jump_undeclared'});
    const posture=await prepareDeclaredJump(session,{timeoutMs:Math.min(30000,Math.max(1,until-now()))});
    if(!posture.ok||fence())return result('stopped',{reason:posture.reason??'movement_cancelled'});
    // AN UNSENT REFUSAL IS RETRIED FROM THE DECLARED LIP. A walk leg may stop early where the
    // tracer proves a nearby takeoff (joined_takeoff), and Peak's second fall then took off from
    // r26c8, one square short of its declared r25c8 lip: Beaker and Bunsen were refused there
    // with geometry_blocked (a slide into wall 143), fall_changed_before_send and
    // fall_blocked_by_body, while one identical try flew (receipts node-peak-*-t5/t6,
    // 2026-12-04). None of those sent a packet, so a bounded retry costs nothing irreversible:
    // wait for the scene to change, stand on the lip the lab trials measured, plan again.
    const UNSENT=new Set(['geometry_blocked','fall_changed_before_send','fall_blocked_by_body','object_blocked','casting_hold','exact_move_refused']);
    let reply=null;
    for(let attempt=0;attempt<jumpAttempts;attempt++){
     if(attempt>0){
      await wait(Math.min(1500,Math.max(0,until-now())));
      if(fence()||now()>=until)return result('stopped',{reason:fence()?'movement_cancelled':'node_route_budget'});
      if(!await fresh())return result('stopped',{reason:'jump_origin_not_confirmed'});
      const lip=clientToProtocol(declaration.from_fine);
      if(Math.hypot(c.self.x-lip.x,c.self.y-lip.y)>1){
       const onLip=await session.walkFine(lip.x,lip.y,{maxSteps:12,holdShelf:true,exactArrival:true,arriveWithin:0,movementGeneration:generation});
       emit('jump-lip',{index,attempt,reply:onLip});
       if(onLip.cancelled||onLip.left_room||fence())return result('stopped',{reason:onLip.reason??'movement_cancelled'});
       if(!await fresh())return result('stopped',{reason:'jump_origin_not_confirmed'});
      }
     }
     const takeoff=planDeclaredTakeoff(session.world.geometry,c.self,declaration,{objects:c.room.objects,selfId:c.selfId,roomFlags:c.room.flags??0,overrideDepths:c.room.overrideDepths});
     if(!takeoff.found){if(attempt+1<jumpAttempts)continue;return result('stopped',{reason:takeoff.reason});}
     if(Math.hypot(c.self.x-takeoff.takeoff.x,c.self.y-takeoff.takeoff.y)>1){
      const joined=await session.walkFine(takeoff.takeoff.x,takeoff.takeoff.y,{maxSteps:12,holdShelf:true,exactArrival:true,arriveWithin:0,movementGeneration:generation});
      if(!joined.arrived||!await fresh())return result('stopped',{reason:joined.reason??'jump_takeoff_not_confirmed'});
     }
     const move=declaredJumpMoveOptions(declaration,c.vitals?.()?.vigor?.value);if(!move.ok)return result('stopped',{reason:move.reason});
     if(fence())return result('stopped',{reason:'movement_cancelled'});
     const before={x:c.self.x,y:c.self.y};
     reply=await session.step(declaration.to.col,declaration.to.row,{...move.options,movementGeneration:generation});
     emit('jump',{index,attempt,declaration,reply});
     if(reply.moved||fence())break;
     const unsent=!reply.left_room&&!reply.cancelled&&UNSENT.has(reply.reason)&&c.self&&c.self.x===before.x&&c.self.y===before.y;
     if(!unsent)break;
    }
    if(!reply?.moved||fence())return result('stopped',{reason:reply?.reason??'declared_jump_failed'});
    const settle=Math.max(0,Math.min(5500,(session.collisionVertical?.settleAt??now())-now()));if(settle)await wait(settle);
    if(!await fresh())return result('stopped',{reason:'jump_landing_not_confirmed'});
    const p=protocolToClient(c.self),g=session.world.geometry,landing=landingCheck(p,declaration.to_fine,{floor:g.floorBaseAtClient(p.x,p.y),wantedFloor:g.floorBaseAtClient(declaration.to_fine.x,declaration.to_fine.y)});
    if(!landing.ok)return result('stopped',{reason:'declared_jump_landing_changed',landing});
   }
  }
 }
 if(!await fresh()||!inNodeGoal(c.self,goal))return result('stopped',{reason:'node_goal_not_confirmed'});
 if(mode!=='meld')return result(mode==='return'?'returned':'approached');
 const access=gate(objective.key,state(),{purpose:'meld',now:now()});if(!access.ok)return result('prerequisite_required',{reason:access.reason,missing:access.missing});
 if(nodeState().state==='dead')return result('dead_node',{reason:'dead_node'});
 const target=observedNode(session,objective);if(!target)return result('prerequisite_required',{reason:'node_not_observed'});
 const before=c.vitals?.()?.mana?.max,seq=c.evSeq;
 let sent=false;
 await session.pacer.submit('act',()=>{
  if(fence()||now()>=until||c.self?.predicted||!inNodeGoal(c.self,{kind:'range',...objective.target,within:2})||observedNode(session,objective)?.id!==target.id||nodeState().state==='dead'||!gate(objective.key,state(),{purpose:'meld',now:now()}).ok)return;
  c.activate(target.id);sent=true;
 });
 if(!sent)return result('stopped',{reason:'node_activation_authority_changed'});
 await wait(Math.min(1000,Math.max(0,until-now())));
 if(!await fresh())return result('unknown',{reason:'node_activation_confirmation_lost',activation_sent:true});
 const after=c.vitals?.()?.mana?.max;await wait(Math.min(500,Math.max(0,until-now())));
 const stable=c.vitals?.()?.mana?.max,messages=(c.eventsSince?.(seq)??[]).filter(e=>e.kind==='message').map(e=>e.text),verdict=meldVerdict(messages.join(' '));
 const grant=Number.isFinite(before)&&after>before&&stable===after&&!fence();
 emit('activation',{target:target.id,before,after,stable,messages,verdict,grant});
 if(fence())return result('unknown',{reason:'node_activation_identity_changed',activation_sent:true});
 return result(verdict.verdict==='already'?'already':verdict.verdict==='melded'||grant?'melded':verdict.verdict==='dead'?'dead_node':'unknown',
  {reason:['already','melded'].includes(verdict.verdict)||grant?null:verdict.verdict,activation:{target:target.id,before,after,stable,messages,verdict,grant}});
}
if(parentPort&&workerData?.kind==='m59-node-route/1'){
 const d=workerData,geo=RoomGeometry.fromJSON(d.geometry);if(d.stepMask)geo.attachStepMask(d.stepMask);geo.roomNum=d.room;
 try{parentPort.postMessage(planNodeApproach(geo,d.map,d.from,d.goal,{room:d.room,maxMs:d.maxMs,maxJumps:d.maxJumps}));}
 catch(error){parentPort.postMessage({ok:false,reason:'node_route_planning_error',error:error.message});}
}
