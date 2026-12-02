#!/usr/bin/env node
// Offline acceptance of the actual node-route planner. Opens no connection.
// --run [--node key] [--case id] [--max-ms 5000] [--out FILE]; default lists cases.
import {readFileSync,writeFileSync,mkdirSync,renameSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';
import {RoomGeometry,applySectorHeights} from './m59-roo.mjs';
import {nodeAcceptanceCases,nodeObjective,nodeObjectiveGate,iceObjectiveGeometry,objectiveEndpointMatches} from './m59-node-objectives.mjs';
import {auditNodeWalk} from './m59-node-route-audit.mjs';
import {proveCandidateFall} from './m59-fineroute.mjs';
import {fallJumpsIn} from './m59-falljump.mjs';
export function auditObjectivePlan(geo,plan,goal){
 const walk=auditNodeWalk(plan,geo),failures=[...walk.failures];
 if(plan.ok&&plan.all_declared!==true)failures.push({reason:'undeclared-route'});
 for(const [index,leg]of(plan.legs??[]).entries())if(leg.kind==='jump'){
  if(leg.declared!==true){failures.push({index,reason:'undeclared-jump'});continue;}
  const from=leg.declared_from??leg.fromFine,to=leg.declared_to??leg.toFine;
  const near=(a,b)=>a&&b&&Math.hypot(a.x-b.x,a.y-b.y)<=.05;
  const known=fallJumpsIn(plan.room??geo.roomNum).find(j=>j.from.row===leg.from?.row&&j.from.col===leg.from?.col&&j.to.row===leg.to?.row&&j.to.col===leg.to?.col);
  if(!known||known.from_fine&&!near(known.from_fine,from)||known.to_fine&&!near(known.to_fine,to)){
   failures.push({index,reason:'jump-not-in-current-declaration-registry'});continue;
  }
  const proof=proveCandidateFall(geo,{fromFine:from,toFine:to});
  if(!proof.model_proved)failures.push({index,reason:proof.reason});
 }
 const endpoint=plan.legs?.at(-1)?.waypoints?.at(-1);
 if(plan.ok&&!objectiveEndpointMatches(goal,endpoint))failures.push({reason:'endpoint-outside-goal',endpoint,goal});
 return{ok:plan.ok===true&&walk.ok&&failures.length===0,endpoint,walk,failures};
}
export async function acceptNodeCase(c,{map,plan,maxMs=5000}={}){
 const objective=nodeObjective(c.node);
 if(objective.guestOnly)return{case:c,status:'policy-refusal',gate:nodeObjectiveGate(c.node,{}, {purpose:'approach'})};
 if(c.expectation==='controller-sequence')return{case:c,status:'controller-required',reason:'multi-state native controller; covered separately by controller tests and real receipts'};
 if(!c.from)return{case:c,status:'unresolved',reason:c.expectation};
 let geometry;
 if(c.room===750){const state=c.state??'closed';geometry=iceObjectiveGeometry(map,{previewYeti:state==='preview-first-only',manaOpen:state==='mana-open'}).geometry;}
 else{geometry=RoomGeometry.fromJSON(map.rooms[c.room].roo);geometry.roomNum=c.room;const mask=geometry.buildStepMask();if(mask)geometry.attachStepMask(mask);}
 if(c.state==='floor1-open'){
  const index=geometry.sectors.findIndex(s=>s.serverId===1);
  if(index<0)return{case:c,status:'unavailable',reason:'source-floor-sector-missing'};
  applySectorHeights(geometry,[{index,floor:5440}],{mask:new Uint8Array(geometry.rows*geometry.cols)});
 }
 const from=c.from.kind==='point'?{x:c.from.x,y:c.from.y}:geometry.standPoint(c.from.row,c.from.col);
 if(!from)return{case:c,status:'unavailable',reason:'start-has-no-native-footing'};
 const began=performance.now();let p;
 if(c.railLabel){const{iceNodeRail}=await import('./m59-ice-node-route.mjs');const leg=iceNodeRail(geometry,c.railLabel);p=leg?{ok:true,room:750,all_declared:true,jumps:0,legs:[leg],source:'ice-controller:'+c.railLabel}:{ok:false,reason:'ice-controller-rail-not-proved'};}
 else p=await plan(geometry,map,from,c.goal,{room:c.room,maxMs,maxJumps:c.maxJumps??0});
 const audit=auditObjectivePlan(geometry,p,c.goal),first=p.legs?.[0]?.waypoints?.[0];
 if(p.ok&&(!first||Math.hypot(first.x-from.x,first.y-from.y)>.05)){audit.ok=false;audit.failures.push({reason:'start-not-current-origin',from,first});}
 const status=c.expectation==='blocked'?p.ok?'unexpected-route':'blocked-control-passed':audit.ok?'passed':c.expectation==='unresolved'?'unresolved':'not-proved';
 return{case:c,status,elapsedMs:performance.now()-began,reason:p.reason??p.why??null,audit,plan:p};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),has=n=>args.includes('--'+n),flag=n=>args[args.indexOf('--'+n)+1];
 const cases=nodeAcceptanceCases().filter(c=>(!has('node')||c.node===nodeObjective(flag('node'))?.key)&&(!has('case')||c.id===flag('case')));
 if(!cases.length)throw Error('no matching node acceptance cases');
 if(!has('run'))console.log(JSON.stringify(cases,null,2));
 else{
  const {planNodeApproachAsync}=await import('./m59-node-acquire.mjs');
  const identities=()=>Object.fromEntries(['m59-node-objective-acceptance.mjs','m59-node-objectives.mjs','m59-node-acquire.mjs','m59-ice-node-route.mjs','m59-roo.mjs','m59-fineroute.mjs','../substrate/m59-map.json','../substrate/m59-falljumps.json',...readdirSync(new URL('../substrate/',import.meta.url)).filter(f=>/node.*rails.*\.json$/.test(f)).map(f=>'../substrate/'+f)].map(file=>[file,createHash('sha256').update(readFileSync(new URL(file,import.meta.url))).digest('hex')]));
  const sourceBefore=identities(),map=JSON.parse(readFileSync(new URL('../substrate/m59-map.json',import.meta.url))),results=[];
  const maxMs=has('max-ms')?Number(flag('max-ms')):5000;
  if(!Number.isFinite(maxMs)||maxMs<=0||maxMs>60000)throw Error('max-ms must be in1..60000');
  for(const c of cases){const result=await acceptNodeCase(c,{map,plan:planNodeApproachAsync,maxMs});results.push(result);console.log(JSON.stringify({id:c.id,status:result.status,reason:result.reason,elapsedMs:result.elapsedMs}));}
  const report={format:'m59-node-objective-acceptance/1',created:new Date().toISOString(),scope:'Offline current planner/native geometry and wire proof; no server, activation, combat, grant or external prerequisite supplied',sourceBefore,sourceAfter:identities(),results};
  report.sourceStable=JSON.stringify(report.sourceBefore)===JSON.stringify(report.sourceAfter);
  if(has('out')){const file=resolve(flag('out')),temporary=file+'.'+process.pid+'.tmp';mkdirSync(dirname(file),{recursive:true});writeFileSync(temporary,JSON.stringify(report,null,2)+'\n');renameSync(temporary,file);}
  console.log(JSON.stringify({summary:results.reduce((a,r)=>(a[r.status]=(a[r.status]??0)+1,a),{}),sourceStable:report.sourceStable}));
  if(!report.sourceStable||results.some(r=>['unexpected-route','unavailable','not-proved'].includes(r.status)||r.plan?.ok&&!r.audit?.ok))process.exitCode=1;
  else if(results.some(r=>['unresolved','controller-required'].includes(r.status)))process.exitCode=2;
 }
}
