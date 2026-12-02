#!/usr/bin/env node
// Offline geometry evidence for the three conditional node approaches. This
// neither opens a portal/door nor supplies an undeclared running fall.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadMap} from './m59-map.mjs';
import {RoomGeometry,applySectorHeights,STEP_MASK_VERSION} from './m59-roo.mjs';
import {cutRail,flood} from './m59-railcut.mjs';
import {KOD_ROOT} from './m59-stones.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const point=(row,col,fineRow=32,fineCol=32)=>({x:(col-1)*1024+fineCol*16,y:(row-1)*1024+fineRow*16});
const square=p=>({row:Math.floor(p.y/1024)+1,col:Math.floor(p.x/1024)+1});
const at=(row,col,range=0)=>({row,col,range});
const sourceFiles={
 martyr:'object/active/holder/room/monsroom/objroom/canyon2.kod',
 ukgoth:'object/active/holder/room/monsroom/i9.kod',
 avar:'object/active/holder/room/monsroom/kcforest/ke4.kod',
 avarNode:'object/passive/mananode/avarnode.kod',
 portal:'object/active/portal.kod',node:'object/passive/mananode.kod'
};

export const CONDITIONAL_NODE_GEOMETRY_CASES=Object.freeze([
 {id:'martyr-portal-to-node',room:47,from:point(27,61),to:point(57,45),goal:at(57,45,2),door:340},
 {id:'martyr-node-to-return-portal',room:47,from:point(57,45),to:point(25,61),goal:at(25,61),door:340},
 {id:'martyr-node-to-south-wrap',room:47,from:point(57,45),to:point(71,2),goal:at(71,2),door:340},
 {id:'martyr-after-south-wrap-to-portal',room:47,from:point(1,28),to:point(25,61),goal:at(25,61),door:340},
 {id:'avar-entry-to-node',room:2154,from:point(16,1),to:point(34,52,48,0),goal:at(34,52,2)},
 {id:'avar-node-to-entry',room:2154,from:point(34,52,48,0),to:point(16,1),goal:at(16,1)},
 ...[440,340].flatMap(door=>[
  {id:`ukgoth-east-entry-${door}`,room:599,from:point(4,63),to:point(27,61,48,40),goal:at(27,61,2),door},
  {id:`ukgoth-north-entry-${door}`,room:599,from:point(2,27),to:point(27,61,48,40),goal:at(27,61,2),door},
  {id:`ukgoth-south-entry-${door}`,room:599,from:point(67,3),to:point(27,61,48,40),goal:at(27,61,2),door}
 ])
]);

// Preserve the exact integer wire positions that were checked. Resetting a long
// chord's samples to another phase can change a tight stair's collision result.
function checkedSegment(geo,a,b){
 const count=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/96)),points=[];
 let previous=a;
 for(let i=1;i<=count;i++){
  const p={x:Math.round((a.x+(b.x-a.x)*i/count)/16)*16,y:Math.round((a.y+(b.y-a.y)*i/count)/16)*16};
  if(p.x===previous.x&&p.y===previous.y)continue;
  const trace=geo.traceFineMoveClient(previous.x,previous.y,p.x,p.y,{slide:false});
  if(trace.arrived!==true||trace.blocked===true)return null;
  points.push(p);previous=p;
 }
 return points;
}
export {checkedSegment as checkedConditionalSegment};

function fromParents(parents,end){
 const path=[];let p=end;
 while(p){path.push({x:p.x,y:p.y});p=parents.get(`${p.x},${p.y}`);}
 return path.reverse();
}

export function auditConditionalNodeGeometry({map=loadMap(),cases=CONDITIONAL_NODE_GEOMETRY_CASES,maxMs=5000,waypoints=true}={}){
 const geometries=new Map(),results=[];
 for(const c of cases){
  const key=`${c.room}:${c.door??'shipped'}`;
  if(!geometries.has(key)){
   const geo=RoomGeometry.fromJSON(map.rooms[c.room].roo);geo.roomNum=c.room;
   if(c.door!=null){
    const index=geo.sectors.findIndex(s=>s.serverId===1);
    if(index<0)throw Error(`room${c.room} has no server sector1`);
    applySectorHeights(geo,[{index,floor:c.door*16}],{mask:new Uint8Array(geo.rows*geo.cols)});
   }
   geo.attachStepMask(geo.buildStepMask());geometries.set(key,geo);
  }
  const geo=geometries.get(key),started=performance.now(),bounds={w:geo.cols*1024,h:geo.rows*1024};
  const edge=(a,b)=>checkedSegment(geo,a,b)!==null;
  let rail=cutRail(c.from,c.to,{edge,bounds,lattice:128,deadline:started+maxMs});
  let visited=rail.visited,complete=false,goalPoints=null;
  // A mana node accepts any square in its +/-2 box. A failed exact point is
  // insufficient evidence, so inspect the entire directed walking component.
  if(!rail.ok||!rail.bridgeOk){
   const parents=flood(c.from,{edge,bounds,lattice:128,deadline:started+maxMs});
   complete=parents.complete!==false&&parents.size<400000;visited=parents.size;goalPoints=0;
   let end=null,best=Infinity;
   for(const key of parents.keys()){
    const [x,y]=key.split(',').map(Number),s=square({x,y});
    if(Math.abs(s.row-c.goal.row)>c.goal.range||Math.abs(s.col-c.goal.col)>c.goal.range)continue;
    goalPoints++;const distance=Math.hypot(x-c.to.x,y-c.to.y);
    if(distance<best){best=distance;end={x,y};}
   }
   if(end)rail={ok:true,bridgeOk:true,waypoints:fromParents(parents,end)};
  }
  const checked=[{...c.from}];let bad=null,maxDrop=0,maxGap=0;
  if(rail.ok&&rail.bridgeOk)for(const p of rail.waypoints.slice(1)){
   const source=checked.at(-1),micro=checkedSegment(geo,source,p);
   if(!micro){bad={from:source,to:p};break;}
   for(const q of micro){const previous=checked.at(-1);maxGap=Math.max(maxGap,Math.hypot(q.x-previous.x,q.y-previous.y));maxDrop=Math.max(maxDrop,geo.floorBaseAtClient(previous.x,previous.y)-geo.floorBaseAtClient(q.x,q.y));checked.push(q);}
  }
  const found=rail.ok&&rail.bridgeOk&&!bad;
  results.push({...c,security:geo.security,collisionDigest:sha(JSON.stringify(map.rooms[c.room].roo)),
   found,status:found?'native-walk-model-proved':'not-found-on-bounded-lattice',
   visited,componentComplete:complete,goalPoints,reason:bad?'stored-microstep-reproof-failed':found?null:rail.why,
   points:found?checked.length:0,endpoint:found?checked.at(-1):null,maxGap,maxDrop,
   ms:Math.round(performance.now()-started),...(found&&waypoints?{waypoints:checked}:{})});
 }
 const sources={};for(const [key,file]of Object.entries(sourceFiles)){
  try{sources[key]={file:`kod/${file}`,sha256:sha(readFileSync(join(KOD_ROOT,file)))};}catch{sources[key]={file:`kod/${file}`,available:false};}
 }
 return {format:'m59-conditional-node-geometry/1',created:new Date().toISOString(),predicateVersion:STEP_MASK_VERSION,
  units:'CLIENT1024/square; integer wire coordinates at16CLIENT; source KOD row/col1-based',
  limits:['Offline collision-model evidence; no native acquisition or world crossing claimed.',
   'A bounded fixed-lattice miss is not proof that a room is impossible.',
   'Portal destinations are nominal: UtilGoNearSquare can select a nearby landing within3squares.',
   'Animated floor endpoints are frozen states, not a timed traversal proof.'],sources,results};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const outAt=process.argv.indexOf('--out'),report=auditConditionalNodeGeometry();
 if(outAt>=0){if(!process.argv[outAt+1])throw Error('--out requires a file');writeFileSync(resolve(process.argv[outAt+1]),JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify({...report,results:report.results.map(({waypoints,...result})=>result)},null,2));
}
