#!/usr/bin/env node
// Explicit whitelist projection of owned node-lab receipts; never reads a roster.
import{readFileSync,readdirSync,existsSync,mkdirSync,writeFileSync,renameSync}from'node:fs';
import{resolve,join,dirname,basename}from'node:path';import{fileURLToPath}from'node:url';import{createHash}from'node:crypto';
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const status=s=>['approached','returned','melded','already','inner_path_ready','arrived','stopped','survived_window'].includes(s)?s:null;
function position(p,floor=null){
 if(!p)return null;const q=p.protocol??p;
 const out=pick(q,['room','row','col','x','y','predicted']);
 return{units:'protocol64/square',...out,client:Number.isFinite(q.x)&&Number.isFinite(q.y)?{x:(q.x-64)*16,y:(q.y-64)*16}:null,
  floorClient:p.floor??floor??null};
}
const server=t=>pick(t?.server_attestation,['image_id','source_commit','patch_sha256','temporary_account_delete']);
const harness=t=>pick(t?.execution_provenance?.harness,['commit','source_sha256','dirty','node']);
function events(es){return(es??[]).filter(e=>['fall_landing','route_endpoint'].includes(e.kind)).map(e=>({
 kind:e.kind,...(['approach','return'].includes(e.label)?{label:e.label}:{}),legIndex:e.legIndex,
 landing:pick(e.landing,['ok','distance','floor','wantedFloor','tolerance','floorKnown']),
 goal:e.goal?pick(e.goal,['kind','row','col','x','y','within']):undefined,matched:e.matched,
 pose:e.pose?{room:e.pose.room,...position(e.pose.protocol,e.pose.floor),hp:e.pose.hp}:undefined}));}
export function sanitizeNodeReceipt(raw,{kind,receiptSha256,driverSha256=null}={}){
 const common={kind,receiptSha256,driverSha256,at:raw.at??null,baselineRestored:raw.baseline_restored??raw.baselineRestored??false};
 if(kind==='ukgoth-public-return')return{...common,
  scope:'Owned quiet public mode=return trial authored at the exact previously observed node endpoint in599. Independently confirmed the native destination body in589. Separate from the entrance-to-node trial; no relic consumption or acquisition claim.',
  elapsedMs:raw.elapsedMs,arrived:raw.result?.arrived===true,status:status(raw.result?.status),destination:raw.result?.destination,
  start:position(raw.origin),final:position(raw.result?.position),freshDestinationPositionMeasured:raw.result?.position?.room===589&&raw.result?.position?.predicted===false,
  provenanceLimitation:'This dedicated return receipt has no complete replay-attestation block; it does not convert separate approach and return trials into one public round trip.'};
 if(kind==='ukgoth-integrated-movement'){
  const endpoint=r=>({arrived:r?.arrived===true,status:status(r?.status),position:position(r?.position)});
  const sectorEvents=(raw.events??[]).map(e=>pick(e,['height','from','type','speed','at']));
  const opened=sectorEvents.find(e=>e.type===4&&e.height===340),closed=opened&&sectorEvents.find(e=>e.type===4&&e.height===440&&e.at>opened.at);
  const ret=raw.return??{},cross=ret.crossing??{},used=cross.used_exit??{};
  const reported589=ret.left_room===true&&cross.left===true&&used.to===589&&cross.arrived_in==='Under the shadow of the Sentinel';
  return{...common,scope:'Owned quiet authored eastern arrival in599; current public worker staged, crossed an authentic floor animation after the external relic condition was simulated, reached the exact node and used a checked outlet crossing. No relic consumption or node acquisition proof.',
   externalPrerequisiteSimulated:true,stage:endpoint(raw.stage),approach:endpoint(raw.approach),
   sectorEvents,openingToClosingMs:opened&&closed?closed.at-opened.at:null,
   movementEvents:(raw.approach?.events??[]).filter(e=>['relic-floor','plan','walk','jump'].includes(e.kind)).map(e=>({kind:e.kind,at:e.at,
    ...(e.kind==='plan'?{plan:{ok:e.plan?.ok===true,room:e.plan?.room,legs:(e.plan?.legs??[]).filter(l=>['walk','jump'].includes(l.kind)).map(l=>({kind:l.kind,from:pick(l.from,['row','col','x','y']),to:pick(l.to,['row','col','x','y'])}))}}:{})})),
   return:{arrived:ret.arrived===true,leftRoom:ret.left_room===true,originEdgePosition:position(ret.position),
    crossing:{reported:reported589,destination:reported589?589:null,usedExit:pick(used,['kind','direction','to']),standOn:pick(used.stand_on,['row','col'])},freshDestinationPositionMeasured:false},
   provenanceLimitation:'The checked crossing reports destination589; its position is the old room edge, not a fresh destination body. This receipt has no complete replay-attestation block. The separately confirmed public return wrapper is a distinct trial.'};
 }
 if(raw.format==='m59-node-path-lab/1'){
  const poses=raw.poses??[],hps=poses.map(p=>p.hp).filter(Number.isFinite),sampleFloor=p=>poses.find(q=>q.room===p?.room&&q.x===p?.x&&q.y===p?.y)?.floor_client??null;
  const endpoint=r=>({arrived:r?.arrived===true,status:status(r?.status),position:position(r?.position,sampleFloor(r?.position))});
  return{...common,scope:'Owned quiet room-local authored entrance approach and return; no ordinary world entry, combat or node acquisition claimed',quiet:raw.quiet===true,
   finished:raw.finished===true,elapsedMs:raw.elapsed_ms,verified:pick(raw.result,['arrived','approach_verified','return_verified','start_room','end_room']),
   start:{...pick(raw.start,['room','row','col']),sample:position(poses[0],poses[0]?.floor_client)},approach:endpoint(raw.approach),return:endpoint(raw.return),
   sampledHealth:{count:hps.length,min:hps.length?Math.min(...hps):null,max:hps.length?Math.max(...hps):null},
   server:server(raw.trial),harness:harness(raw.trial),
   movementEvents:events(raw.approach?.events),returnEvents:events(raw.return?.events)};
 }
 if(raw.format==='m59-martyr-native-return/1')return{...common,
  scope:raw.result?.tailOnly===true?'Owned quiet authored exact previously observed northern wrap landing; native fall, preportal approach and actual portal crossing to37. Earlier ingress, node approach and wrap are proved by a separate receipt.':'Owned quiet authored Ukgoth portal staging with the external puzzle condition supplied through maintenance. Actual portal ingress, node approach and same-room south wrap are separate from an overall completed return.',
   tailOnly:raw.result?.tailOnly===true,declaredOnly:raw.declaredOnly===true||raw.result?.declaredOnly===true,
  complete:raw.complete===true,arrived:raw.result?.arrived===true,elapsedMs:raw.result?.ms,destination:raw.result?.destination,
  externalPrerequisiteSimulated:true,start:raw.start?{room:raw.start.room,...position(raw.start.protocol,raw.start.floor)}:null,
  observations:(raw.events??[]).filter(e=>['ingress','approach','return','walk_prepared','fall_landing','route_endpoint'].includes(e.kind)).map(e=>({kind:e.kind,
   arrived:e.result?.arrived,status:status(e.result?.status),
   landing:e.landing?pick(e.landing,['ok','distance','floor','wantedFloor','tolerance','floorKnown']):undefined,
   goal:e.goal?pick(e.goal,['kind','row','col','x','y','within']):undefined,matched:e.matched,
   reason:['martyr_wrap_not_observed','movement_cancelled','position_confirmation_timeout'].includes(e.result?.reason)?e.result.reason:null,
   pose:e.pose?{room:e.pose.room,...position(e.pose.protocol,e.pose.floor),predicted:e.pose.predicted}:null})),
  provenanceLimitation:'This custom section receipt has no complete replay-attestation block; partial observations do not become a connected full-return claim.'};
 if(raw.format==='m59-navmesh-native-lab/1')return{...common,
  scope:'Owned quiet authored typed movement using an offline native-proved plan; floor state held open externally, not a relic timing, world-entry or acquisition proof',
  quiet:raw.quiet===true,complete:raw.complete===true,sceneSha256:raw.sceneSha256,planSha256:raw.planSha256,
  runs:(raw.runs??[]).map(run=>({trial:run.trial,finished:run.finished===true,arrived:run.result?.arrived===true,baselineRestored:run.baseline_restored===true,
   elapsedMs:run.replay?.elapsed_ms,start:((p)=>p?{room:p.room,...position(p.protocol,p.floor),hp:p.hp}:null)((run.events??[]).find(e=>e.kind==='walk_prepared')?.pose),server:server(run.replay),harness:harness(run.replay),events:events(run.events)}))};
 // Tiny dedicated timed-event trials do not carry the replay adapter's complete
 // provenance. Keep that limitation visible instead of inheriting another run.
 const sectorEvents=(raw.events??[]).map(e=>pick(e,['sector','height','from','type','speed','at']));
 const opened=sectorEvents.find(e=>e.type===4&&e.height===340),closed=opened&&sectorEvents.find(e=>e.type===4&&e.height===440&&e.at>opened.at);
 return{...common,scope:kind==='ice-timed-meld'
  ?'Owned quiet authored chamber start; external Yeti event simulated through maintenance, actual native gate movement and activation. No Yeti combat proof.'
  :'Owned quiet exact authored gate staging; external relic event simulated through maintenance, actual native floor animation and crossing. No relic possession/consumption or full-route timing proof.',
  outcome:status(raw.outcome),arrived:raw.result?.arrived===true,status:status(raw.result?.status),
  position:position(raw.result?.position),activation:raw.result?.activation?pick(raw.result.activation,['verdict']):null,
  sectorEvents,openingToClosingMs:opened&&closed?closed.at-opened.at:null,
  provenanceLimitation:'This small receipt has no independent max-mana/node-bit measurement or full replay-attestation block.'};
}
export function collectNodeEvidence(input){
 const candidates=[];
 for(const node of ['ice','peak','ukgoth','avar','martyr']){
  const dir=join(input,node);if(!existsSync(dir))continue;
  for(const file of readdirSync(dir))if(/^(node-path|navmesh-native)-\d+\.json$/.test(file))candidates.push({file:join(dir,file),kind:node+'-movement'});
 }
 for(const file of readdirSync(input))if(/^martyr-(?:native|tail-native)-\d+\.json$/.test(file))candidates.push({file:join(input,file),kind:'martyr-partial-movement'});
 for(const [file,kind]of[['ice-mana-window.json','ice-timed-meld'],['ukgoth-relic-window.json','ukgoth-timed-crossing'],['ukgoth-entrance-to-node.json','ukgoth-integrated-movement'],['ukgoth-public-return.json','ukgoth-public-return']])if(existsSync(join(input,file)))candidates.push({file:join(input,file),kind});
 return candidates.flatMap(c=>{const bytes=readFileSync(c.file),driver=c.file.replace(/\.json$/,'.mjs');let raw;
  try{raw=JSON.parse(bytes);}catch{return[];} // A lab may still be writing its current receipt.
   if((raw.baseline_restored??raw.baselineRestored)!==true||!raw.result&&!raw.runs?.length&&!(c.kind==='ukgoth-integrated-movement'&&raw.approach))return[];
  return[sanitizeNodeReceipt(raw,{kind:c.kind,receiptSha256:sha(bytes),driverSha256:existsSync(driver)?sha(readFileSync(driver)):null})];});
}
export function joinedMartyrEvidence(trials){
 const first=trials.find(t=>t.kind==='martyr-partial-movement'&&!t.tailOnly&&t.observations?.some(e=>e.kind==='approach'&&e.arrived));
 const tails=trials.filter(t=>t.kind==='martyr-partial-movement'&&t.tailOnly&&t.complete&&t.arrived&&t.destination===37);
 const tail=tails.find(t=>t.declaredOnly)??tails[0];
 if(!first||!tail)return{status:'awaiting-native-sections',connectedSingleRunVerified:false};
 const observed=first.observations.find(e=>e.kind==='return')?.pose,authored=tail.start;
 const exact=observed?.room===47&&authored?.room===47&&observed.client?.x===authored.client?.x&&observed.client?.y===authored.client?.y&&observed.floorClient===authored.floorClient;
 return{status:exact?'split-native-sections-exact-join':'native-section-join-unproved',connectedSingleRunVerified:false,
  movementSegmentsVerified:exact,phaseReceiptSha256:[first.receiptSha256,tail.receiptSha256],join:{observed,authored,exact},
  externalPuzzleConditionSimulated:true,nodeAcquisitionVerified:false,
  final:tail.observations?.findLast(e=>e.kind==='return')?.pose??null};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const a=process.argv.slice(2),flag=n=>a[a.indexOf('--'+n)+1];if(!a.includes('--in')||!a.includes('--out'))throw Error('--inDIR --outFILE required');
 const trials=collectNodeEvidence(resolve(flag('in'))),out=resolve(flag('out'));
 const report={format:'m59-node-movement-evidence/1',created:new Date().toISOString(),scope:'Explicitly separated owned quiet native movement, simulated external windows and frozen-state sections. No ordinary-server survivability or all-thirteen acquisition/circuit claim.',completedReceiptsOnly:true,martyr:joinedMartyrEvidence(trials),trials};
 mkdirSync(dirname(out),{recursive:true});const temp=out+'.'+process.pid+'.tmp';writeFileSync(temp,JSON.stringify(report,null,2)+'\n');renameSync(temp,out);
 console.log(JSON.stringify({out,receipts:trials.length,restored:trials.every(t=>t.baselineRestored)}));
}
