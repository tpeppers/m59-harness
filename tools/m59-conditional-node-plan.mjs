#!/usr/bin/env node
// Offline held-lab candidate preparation. These falls are not declarations and
// cannot authorize a production jump. No account, server or relic is touched.
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadMap} from './m59-map.mjs';
import {RoomGeometry,applySectorHeights} from './m59-roo.mjs';
import {cutRail} from './m59-railcut.mjs';
import {proveCandidateFall} from './m59-fineroute.mjs';
import {checkedConditionalSegment} from './m59-conditional-node-audit.mjs';

const square=p=>({row:Math.floor(p.y/1024)+1,col:Math.floor(p.x/1024)+1});
const takeoff={x:56576,y:30976},landing={x:57344,y:30720};
function walk(geo,from,to){
 const edge=(a,b)=>checkedConditionalSegment(geo,a,b)!==null;
 const rail=cutRail(from,to,{edge,bounds:{w:geo.cols*1024,h:geo.rows*1024},lattice:128,deadline:performance.now()+10000});
 if(!rail.ok||!rail.bridgeOk)throw Error(`candidate walk not proved: ${JSON.stringify({from,to,why:rail.why,visited:rail.visited})}`);
 const waypoints=[{...from}];
 for(const p of rail.waypoints.slice(1)){
  const checked=checkedConditionalSegment(geo,waypoints.at(-1),p);
  if(!checked)throw Error('candidate microstep reproof failed');waypoints.push(...checked);
 }
 return {kind:'walk',from,to:waypoints.at(-1),waypoints,walk_proof:{checked:true,integer_wire:true,visited:rail.visited,
  max_gap_client:waypoints.slice(1).reduce((n,p,i)=>Math.max(n,Math.hypot(p.x-waypoints[i].x,p.y-waypoints[i].y)),0)}};
}

function gateChoreography(map,room,waypoints){
 const closed=RoomGeometry.fromJSON(map.rooms[room].roo),bad=[];
 for(let i=1;i<waypoints.length;i++)if(!checkedConditionalSegment(closed,waypoints[i-1],waypoints[i]))bad.push(i);
 if(!bad.length)return null;
 const first=bad[0]-1,last=bad.at(-1),gatePoints=waypoints.map((p,i)=>({p,i}))
  .filter(({p})=>closed.leafAtClient(p.x,p.y)?.sector?.serverId===1);
 const lastGate=gatePoints.at(-1);
 if(!lastGate)throw Error('height-dependent candidate has no sector1 crossing');
 let end=lastGate.i+1;
 while(end<waypoints.length&&Math.hypot(waypoints[end].x-lastGate.p.x,waypoints[end].y-lastGate.p.y)<512)end++;
 if(end>=waypoints.length)throw Error('candidate has no clear side after sector1');
 const frozenHeightChecks=[];
 for(const height of [440,355,354,340]){
  const g=RoomGeometry.fromJSON(map.rooms[room].roo),index=g.sectors.findIndex(s=>s.serverId===1);
  applySectorHeights(g,[{index,floor:height*16}],{mask:new Uint8Array(g.rows*g.cols)});
  const failed=[];for(let i=first+1;i<=end;i++)if(!checkedConditionalSegment(g,waypoints[i-1],waypoints[i]))failed.push(i);
  frozenHeightChecks.push({height,proved:failed.length===0,failed});
 }
 const windowWaypoints=waypoints.slice(first,end+1);
 return {sector:1,closedHeightKod:440,openHeightKod:340,animationSpeedKodPerSecond:16,
  ...(room===599?{timerMs:10000}:{}),fullyLoweredAfterMs:6250,
  lastClosedSideIndex:first,lastDependentChordIndex:last,firstClearSideIndex:end,
  stage:waypoints[first],clear:waypoints[end],windowWaypoints,windowSteps:end-first,
  windowDistanceClient:windowWaypoints.slice(1).reduce((n,p,i)=>n+Math.hypot(p.x-windowWaypoints[i].x,p.y-windowWaypoints[i].y),0),
  remainingToFallSteps:waypoints.length-1-end,
  closedBeforeProved:bad.every(i=>i>first),closedAfterProved:bad.every(i=>i<=end),frozenHeightChecks,
  scope:'Frozen-height collision and closed-side split only; native timed opening/crossing/closure must be observed.'};
}

export function conditionalNodeCandidatePlan({room=599,from=null,map=loadMap()}={}){
 if(![47,599].includes(room))throw Error('candidate only researched for47/599');
 const geo=RoomGeometry.fromJSON(map.rooms[room].roo);geo.roomNum=room;
 const index=geo.sectors.findIndex(s=>s.serverId===1);
 applySectorHeights(geo,[{index,floor:5440}],{mask:new Uint8Array(geo.rows*geo.cols)});
 const start=from??(room===599?{x:64000,y:3584}:{x:28160,y:512});
 if(![start.x,start.y].every(v=>Number.isFinite(v)&&v%16===0))throw Error('observed start must be integer wire CLIENT');
 const goal=room===599?{x:62080,y:27392}:{x:61952,y:25088};
 const model=proveCandidateFall(geo,{fromFine:takeoff,toFine:landing});
 if(!model.model_proved)throw Error(`candidate fall not proved: ${model.reason}`);
 const approach=walk(geo,start,takeoff),after=walk(geo,landing,goal);
 return {format:'m59-typed-candidate-plan/1',room,ok:true,from:start,goal:{kind:'square',...square(goal)},jumps:1,all_declared:false,
  source_entry:room===599?{fromRoom:598,kind:'edge',direction:'south',row:4,col:63,fineRow:32,fineCol:32,
   landing:from?'caller-supplied observed start':'source-default nominal; exact native arrival must be checked before execution'}:
   {kind:'self-wrap',direction:'south',row:1,col:28,fineRow:32,fineCol:32,
    landing:from?'caller-supplied observed start':'source-default nominal after47south boundary wrap'},
  geometry:{security:geo.security,sectors:[{serverId:1,index,floor:5440}],state:'floor1@340 frozen'},
  candidate:{declared:false,takeoffFloor:model.from_floor_client,landingFloor:model.to_floor_client,
   scope:'offline model proof only; held lab observation required before a declaration',
   timed_access:'599 approach to takeoff needs the relic floor open. This frozen-state plan does not prove the10second crossing window.'},
  gate_choreography:gateChoreography(map,room,approach.waypoints),
  legs:[approach,{kind:'jump',declared:false,requires:{running:true},from:square(takeoff),to:square(landing),
   fromFine:{...takeoff},toFine:{...landing},model_proof:model},after]};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),flag=n=>args[args.indexOf('--'+n)+1],has=n=>args.includes('--'+n);
 const room=has('room')?Number(flag('room')):599;
 const from=has('from-client')?JSON.parse(flag('from-client')):null;
 if(!has('out'))throw Error('--out required');
 const plan=conditionalNodeCandidatePlan({room,from}),file=resolve(flag('out'));
 mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(plan,null,2)+'\n');
 console.log(JSON.stringify({file,room:plan.room,from:plan.from,goal:plan.goal,
  legs:plan.legs.map(l=>({kind:l.kind,from:l.from,to:l.to,points:l.waypoints?.length,checked:l.walk_proof?.checked})),
  candidate:plan.candidate}));
}
