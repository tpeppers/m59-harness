import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {isActiveRecoveryDecision} from './m59-survival-decision.mjs';
const broker=readFileSync(new URL('./m59-broker.mjs',import.meta.url),'utf8');
const keeper=readFileSync(new URL('./m59-keeper-process.mjs',import.meta.url),'utf8');
const calls=[];
class KeeperProxy{
 async walkFine(x,y,options){calls.push({kind:'fine',x,y,options});return {arrived:true};}
 async walkTo(col,row,options){calls.push({kind:'square',col,row,options});return {arrived:true};}
}
const session=new KeeperProxy();
const block=broker.slice(broker.indexOf("name: 'walk_to'"),broker.indexOf("name: 'movement_mode'"));
const first=block.indexOf('run: ')+5,last=block.lastIndexOf('\n    },');
const run=runInNewContext('('+block.slice(first,last)+'\n    })',{
 KeeperProxy,Set,session:()=>session,num:(value,fallback)=>value==null?fallback:Number(value),KOD_FINENESS:64,
 mcpOrigin:()=>({source:'mcp',name:'test'}),WALK_ORDERS_REGISTERED:new WeakSet(),withMoveOrder:(_s,_o,fn)=>fn()
});
for(const request of [{x:2152,y:1392},{col:33,row:21,fine:true},{col:33,row:21,fine:false}]){
 await run({agent:'fixture',...request,avoid_squares:[{row:1,col:41}]});
 assert(calls.at(-1).options.avoidSquares.has('1,41'));
}
function proxyMethod(name){
 const from=broker.indexOf('  async '+name+'('),to=broker.indexOf('\n  }',from)+4;
 assert(from>=0&&to>from);
 return runInNewContext('({'+broker.slice(from,to)+'})',{
  Set,keeperAction:(_name,_index,kind,args)=>{calls.push({kind,args:JSON.parse(JSON.stringify(args))});return args;}
 });
}
for(const name of ['walkFine','walkTo']){
 const proxy=proxyMethod(name);proxy.name='fixture';proxy._index=0;
 await proxy[name](33,21,{avoidSquares:new Set(['1,41'])});
 assert.deepEqual(calls.at(-1).args.avoidSquares,['1,41'],'the JSON boundary must preserve the constraint');
}
// The walk case hands its square to the keeper's own walkOrNavigate (m59-navigate.mjs); lift that too, so the
// constraint is checked through the helper the keeper actually runs, and once more through navigateTo.
const helperFrom=keeper.indexOf('const walkOrNavigate = '),helperTo=keeper.indexOf('\n};',helperFrom)+3;
assert(helperFrom>=0&&helperTo>helperFrom,'the keeper still defines walkOrNavigate');
const walkOrNavigate=runInNewContext('('+keeper.slice(helperFrom,helperTo).replace(/^const walkOrNavigate = /,'').replace(/;$/,'')+')',{});
{
 let nav=null;await walkOrNavigate({navigateTo:async(t,o)=>{nav={t,o};return {};}},{col:33,row:21},{avoidSquares:new Set(['1,41'])});
 assert(nav.o.walkOptions.avoidSquares.has('1,41'),'navigateTo carries the forbidden squares to its last walk');
 assert.equal(JSON.stringify(nav.t),JSON.stringify({row:21,col:33}),'navigateTo gets a named square, not a transposed pair');
}
for(const kind of ['walk','walk_fine']){
 const from=keeper.indexOf("          case '"+kind+"': {"),to=keeper.indexOf('\n          }',from)+12;
 assert(from>=0&&to>from);
 let seen,reply,decision=null;const health={value:13,max:20};
 const execute=runInNewContext('(async function(args){switch('+JSON.stringify(kind)+'){'+keeper.slice(from,to)+'}})',{
  Set,currentSurvivalDecision:()=>decision,isActiveRecoveryDecision,walkOrNavigate,
  session:{client:{vitals:()=>({health})},walkTo:async(_c,_r,options)=>{seen=options;return {};},walkFine:async(_x,_y,options)=>{seen=options;return {};}},
  asWalkOrder:(_args,_label,fn)=>fn(),json:value=>{reply=value;}
 });
 await execute({col:33,row:21,x:2152,y:1392,avoidSquares:['1,41']});
 assert(seen.avoidSquares.has('1,41'),'the keeper reconstructs the forbidden-square set');
 if(kind==='walk_fine'){
  for(const source of ['keeper','recovery','travel','practice',undefined]){
   decision={source,strategy:'nearest_refuge',status:'approaching',ended_at:null};seen=null;
   await execute({x:2152,y:1392,origin:{source:'fleetscript'}});
   assert.equal(seen,null,'an active '+source+' recovery cannot be crossed by a script movement');
   assert.equal(reply.reason,'keeper_recovery_active');
  }
  for(const d of [{strategy:'yield_to_controller',status:'pending'}, {strategy:'nearest_refuge',status:'ended',ended_at:1}]){
   decision=d;seen=null;await execute({x:2152,y:1392,origin:{source:'fleetscript'}});assert(seen);
  }
  decision={source:'recovery',strategy:'nearest_refuge',status:'approaching',ended_at:null};seen=null;
  await execute({x:2152,y:1392,origin:{source:'operator'}});assert(seen,'explicit operator movement retains its override');
  health.value=20;seen=null;await execute({x:2152,y:1392,origin:{source:'fleetscript'}});assert(seen,'a healthy body can resume under a stale recovery label');
 }
}
{
 const from=keeper.indexOf("          case 'walk_fine': {"),to=keeper.indexOf('\n          }',from)+12;
 let dispatched=false,response;
 const execute=runInNewContext('(async function(args){switch("walk_fine"){'+keeper.slice(from,to)+'}})',{
  Set,isActiveRecoveryDecision,currentSurvivalDecision:()=>({id:'owned-recovery',source:'keeper',strategy:'nearest_refuge',status:'approaching',ended_at:null}),
  session:{client:{vitals:()=>({health:{value:14,max:20}})},walkFine:async()=>{dispatched=true;return {};}},
  asWalkOrder:(_args,_label,fn)=>fn(),json:r=>{response=r;}
 });
 await execute({x:2152,y:1392,origin:{source:'fleetscript',name:'courier'}});
 assert.equal(dispatched,false);assert.equal(response.reason,'keeper_recovery_active');
}
console.log('Forbidden squares survive fine/square dispatch, proxy JSON and keeper execution.');
{
 const block=broker.slice(broker.indexOf("name: 'operate_door'"),broker.indexOf("name: 'jump'"));
 const start=block.indexOf('run: ')+5,end=block.lastIndexOf('\n    },');let forwarded;
 const run=runInNewContext('('+block.slice(start,end)+'\n    })',{session:()=>({_index:2,name:'fixture',world:{geometry:null}}),keeperAction:(name,index,kind,args)=>{forwarded={name,index,kind,args};return {opened:true};}});
 const targets=[{row:27,col:65}];assert((await run({agent:'fixture',targets})).opened);assert.equal(forwarded.kind,'operate_door');assert.deepEqual(forwarded.args.targets,targets);
 const a=keeper.indexOf("          case 'operate_door': {"),b=keeper.indexOf('\n          }',a)+12;let seen;
 const execute=runInNewContext('(async function(args){switch("operate_door"){'+keeper.slice(a,b)+'}})',{asWalkOrder:(_args,_label,fn)=>fn(),session:{openOperableDoor:async options=>{seen=options;return {opened:true};}},json:()=>{}});
 await execute({targets});assert.deepEqual(seen.targets,targets,'shared door targeting survives the broker and keeper boundaries');
}

{
 const from=keeper.indexOf("          case 'walk_fine': {"),to=keeper.indexOf('\n          }',from)+12;
 let moved=false,reply;const session={keeperRecoveryTravel:{id:'owned-trip'},walkFine:async()=>{moved=true;return{};},client:{vitals:()=>({health:{value:20,max:20}})}};
 const execute=runInNewContext('(async function(args){switch("walk_fine"){'+keeper.slice(from,to)+'}})',{session,currentSurvivalDecision:()=>null,isActiveRecoveryDecision,Set,asWalkOrder:(_a,_l,fn)=>fn(),json:r=>{reply=r;}});
 await execute({x:2160,y:2648,origin:{source:'fleetscript'}});assert.equal(moved,false);assert.equal(reply.reason,'keeper_recovery_trip_active');
 session.keeperRecoveryTravel=null;await execute({x:2160,y:2648,origin:{source:'fleetscript'}});assert(moved,'completed detours release script movement');
}

{
 const from=keeper.indexOf("          case 'walk_rail': {"),to=keeper.indexOf('\n          }',from)+12;
 let reply;const session={keeperRecoveryTravel:{id:'native-owned-trip'}};
 const execute=runInNewContext('(async function(args){switch("walk_rail"){'+keeper.slice(from,to)+'}})',{session,json:r=>{reply=r;}});
 await execute({origin:{source:'fleetscript'}});assert.equal(reply.reason,'keeper_recovery_trip_active','native rail execution cannot compete with a keeper recovery trip');
}


{
 const start=keeper.indexOf("    if (req.method === 'GET' && path === '/movecheck') {"),end=keeper.indexOf("    if (req.method === 'GET' && path === '/log')",start);
 let seen,response,status;const session={client:{self:{id:7,row:32,col:55,x:3520,y:2080},room:{security:8},state:'game'},world:{geometry:{security:8}},collisionVertical:{min:8160,max:8160},validateFineTarget:(x,y,options)=>{seen={x,y,options};return{available:true,moved:true,arrived:true,target:{x,y}};}};
 const execute=runInNewContext('(function(req,path,url){'+keeper.slice(start,end)+'})',{session,json:(r,code)=>{response=r;status=code;},Number});
 execute({method:'GET'},'/movecheck',new URL('http://localhost/movecheck?x=3616&y=1632&slide=1&fall=1&timed_fall=1'));
 assert.equal(seen.x,3616);assert.equal(seen.y,1632);assert(seen.options.slide&&seen.options.fall&&seen.options.timedFall);assert(response.validation.arrived);assert.equal(response.vertical_motion.min,8160);
 seen=null;execute({method:'GET'},'/movecheck',new URL('http://localhost/movecheck?x=3616'));assert.equal(seen,null);assert.equal(status,400,'an incomplete fine target never invokes movement validation');
 execute({method:'GET'},'/movecheck',new URL('http://localhost/movecheck'));assert.equal(response.neighbors.length,4,'existing cardinal diagnostics remain available');
 console.log('native movecheck: named exact target is a read-only validator call; incomplete targets refuse and existing diagnostics remain intact');
}
