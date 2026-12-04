// One catalog-backed node objective for any explicitly selected fleet characters.
// External fights, offerings, clocks and consumable rituals remain separate jobs.
import {walk,walkTo,crawlTo,rest,act,verify,currentCallOrigin} from '../m59-fleetscript.mjs';
import {nodeObjectives,nodeObjective,nodeObjectiveGate} from '../m59-node-objectives.mjs';
import {createRailObserver} from '../m59-rail-observer.mjs';
import {railIdentityProblem} from '../m59-node-tour-policy.mjs';
import {rosterGameEndpoint,stateFileFor,resolveControlUrl} from '../m59-fleetpath.mjs';
import {updateNodeMemory} from '../m59-node-memory.mjs';
import {HILLS_ROOM} from '../m59-peak-node-entry.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
export const NODES=Object.freeze(Object.fromEntries(nodeObjectives().map(o=>[o.key,o])));
const root=fileURLToPath(new URL('../../',import.meta.url));
const requested=(node,mode)=>{const objective=nodeObjective(node);if(!objective)throw Error('unknown node: '+node);
 const purpose=mode??objective.defaultMode;if(!['approach','meld','return','stage'].includes(purpose)||purpose==='stage'&&objective.key!=='ukgoth')throw Error('mode must be approach, meld, return or Ukgoth stage');
 return {objective,mode:purpose};};
export async function checkNodeRequest(ctx,options,{health=null,rostered=null}={}){
 const {objective,mode}=requested(options.node,options.mode);
 let live=health;
 if(!live){
  const control=resolveControlUrl();
  if(!control.url)throw Error(control.why??'node_broker_control_url_required');
  const response=await fetch(new URL('/health',control.url),{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('node_broker_health_http_'+response.status);
  live=await response.json();
 }
 const fleet=ctx.fleet??live.fleet;
 const problem=railIdentityProblem({fleet,agent:ctx.agent,health:live,expectedGame:options.expectedGame,
  rostered:rostered??rosterGameEndpoint(stateFileFor(fleet)),checkedRail:true,candidates:false});
 if(problem)throw Error(problem);
 if(objective.guestOnly)throw Error('guest_only_node: normal fleet acquisition does not enter guest demonstrations');
 const look=await ctx.call('look',{agent:ctx.agent});
 const gate=nodeObjectiveGate(objective.key,{alreadyInUnderworld:look.room?.num===1},{purpose:'approach'});
 if(!gate.ok)throw Error(gate.reason);
 ctx.state.nodeIdentity={fleet,character:live.session_characters[ctx.agent],server:live.session_game_servers?.[ctx.agent]??live.game_server};
 ctx.state.nodeRequest={node:objective.key,mode,prerequisites:objective.prerequisites,movement:objective.movement};
 ctx.state.nodeEntryRoom=look.room?.num===objective.room?objective.room:
  objective.key==='peak'?HILLS_ROOM:objective.entry.kind==='portal'?objective.entry.room:objective.room;
 ctx.state.nodeFirstRoad=['ukgoth','martyr'].includes(objective.key)&&![599,47].includes(look.room?.num)?598:ctx.state.nodeEntryRoom;
 return true;
}
export async function runSingleNode(ctx,options,{observer=null,writeReceipt=null,remember=updateNodeMemory}={}){
 const {objective,mode}=requested(options.node,options.mode),identity=ctx.state.nodeIdentity;
 const observe=observer??createRailObserver({fleet:identity?.fleet??ctx.fleet,agent:ctx.agent});
 const origin=currentCallOrigin(),began=Date.now(),events=[],until=began+Math.max(1,Math.min(900000,Number(options.maxMs)||600000));
 const remaining=()=>{const left=until-Date.now();if(left<=0)throw Error('node_operation_budget');return left;};
 const record={format:'m59-node-acquisition/1',at:new Date(began).toISOString(),agent:ctx.agent,node:objective.key,mode,
  prerequisites:objective.prerequisites,movement:objective.movement,events};ctx.state.nodeAcquisition=record;
 let reply;
 try{
  let scene=await observe();
  if(identity?.character&&scene.character!==identity.character)throw Error('node_character_changed');
  const owner={pid:scene.pid,connection:scene.connection_revision,id:scene.you?.id};
  const sameOwner=s=>s.pid===owner.pid&&s.connection_revision===owner.connection&&s.you?.id===owner.id&&(!identity?.character||s.character===identity.character);
  const checkOwner=s=>{if(!sameOwner(s))throw Error('node_identity_changed');
   const cancel=s.movement?.last_cancel,by=cancel?.by;
   if(cancel?.at>=began&&by?.source!=='keeper'&&(by?.source!==origin?.source||by?.name!==origin?.name||by?.run_id&&by.run_id!==origin?.run_id))throw Error('node_movement_taken_over');};
  if(mode!=='return'&&objective.entry.kind==='portal'&&scene.room?.num===objective.entry.room&&scene.room.num!==objective.room){
   const t=objective.entry.trigger;
   // Reach the verified inner path before checking the external portal at
   // its actual inside stage. This never performs the token or relic ritual.
   const inner=await observe.action('node_route',{node:'ukgoth',mode:'approach',maxMs:remaining(),origin},
    {timeoutMs:remaining()+5000});events.push({kind:'martyr-inner-approach',reply:inner});
   if(!inner.arrived)reply=inner;
   scene=await observe();checkOwner(scene);
   if(!reply){
    const portals=(scene.objects??[]).filter(o=>o.row===t.row&&o.col===t.col&&/^portal$/i.test(o.name??''));
    const gate=nodeObjectiveGate(objective.key,{portalObserved:portals.length===1},{purpose:'prepare'});
    if(!gate.ok)reply={arrived:false,status:'prerequisite_required',reason:gate.reason,missing:gate.missing};
    else {
     // No mutation occurs between this fresh identity/portal proof and the
     // keeper's own paced native walk. An ambiguous response is never replayed.
     const crossed=await observe.action('walk',{col:t.col,row:t.row,maxSteps:80,origin},{timeoutMs:remaining()});
     events.push({kind:'portal-entry',reply:crossed});scene=await observe();checkOwner(scene);
     if(scene.room?.num!==objective.room)reply={arrived:false,status:'stopped',reason:'node_portal_entry_not_confirmed'};
    }
   }
  }
  const peakEntry=objective.key==='peak'&&mode!=='return'&&scene.room?.num===HILLS_ROOM;
  const returnedMartyr=mode==='return'&&objective.key==='martyr'&&scene.room?.num===objective.exit?.destination;
  if(!reply&&scene.room?.num!==objective.room&&!peakEntry&&!returnedMartyr)reply={arrived:false,status:'stopped',reason:'node_destination_room_required',destination:objective.room};
  if(!reply){
   checkOwner(scene);
   const action=objective.key==='ice'?'ice_node_route':'node_route';
   reply=await observe.action(action,{node:objective.key,mode,maxMs:remaining(),
    maxPlanningMs:options.maxPlanningMs??5000,maxJumps:objective.maxJumps,origin},{timeoutMs:remaining()+5000});
  }
  Object.assign(record,{result:reply,status:reply.status??'unknown',finishedAt:new Date().toISOString()});
  const after=await observe();record.end={room:after.room?.num,you:after.you,pid:after.pid,connection_revision:after.connection_revision};
  if(after.pid!==owner.pid||after.connection_revision!==owner.connection||after.you?.id!==owner.id||identity?.character&&after.character!==identity.character)
   Object.assign(record,{status:'unknown',failure:'node_identity_changed'});
  const file=writeReceipt?await writeReceipt(record):(()=>{
   const directory=resolve(root,'substrate/node-tours');mkdirSync(directory,{recursive:true});
   const path=join(directory,'node-'+objective.key+'-'+began+'-'+ctx.agent.replace(/[^a-zA-Z0-9_-]/g,'_')+'.json');
   writeFileSync(path,JSON.stringify(record,null,2)+'\n');return path;
  })();record.receipt=file;
  if(!record.failure&&reply.arrived===true&&['melded','already'].includes(record.status)&&identity?.server&&identity.character){
   record.memory=await remember({server:identity.server.host+':'+identity.server.port,character:identity.character},
    {kind:'observe',node:objective.key,status:record.status,evidence:file,at:record.at});
  }
  // Location-only completion never claims a new node bit. An expired or missing
  // prerequisite is retained as a structured outcome, without repeating an action.
  const ok=!record.failure&&reply.arrived===true&&(mode==='approach'?['approached','awaiting_mana_gate'].includes(record.status):
   mode==='return'?record.status==='returned':mode==='stage'?['relic_stage_ready','inner_path_ready'].includes(record.status):['melded','already'].includes(record.status));
  return {ok,...record};
 }catch(error){record.status='unknown';record.failure=error.message;return {ok:false,...record};}
}
export const script={
 name:'mana-node',describe:'Approach or meld one source-backed node using native checked movement; external prerequisites stay explicit',
 recipe:{run:'mana-node agents=<a,b,...> node=<key> [mode=approach|meld|return|stage] [expectedGame=host:port]',
  needs:['remote fleets require expectedGame=<verified game host:port>','external node appearance/access conditions must be supplied separately','meld proves a fresh server reply or a stable same-connection MAX mana grant'],
  notes:['Ice and Fey default to approach. Use mode=meld after preparing external conditions. Ukgoth mode=stage confirms readiness before spending a separate Relic.','Guest nodes are excluded; corpse is only attempted when already in the Underworld.','get-all-nodes remains the robust promoted five-node circuit. Classic default meld preserves its prior walk/crawl health and body patience; explicit mode=meld selects checked node routing.']},
 params:{agents:{type:'agents',required:true},node:{type:'string',required:true,describe:nodeObjectives().map(o=>o.key).join(', ')},
  mode:{type:'string',describe:'approach, meld, return, or Ukgoth stage; defaults to the catalog objective'},expectedGame:{type:'string'},
  healBelow:{type:'number',default:0.5},bodyRetries:{type:'number',default:8},maxMs:{type:'number',default:600000},maxPlanningMs:{type:'number',default:5000},minHealth:{type:'number',default:1}},
 async steps(options){
  const {objective,mode}=requested(options.node,options.mode);
  const guard=fn=>verify(async ctx=>{try{return await fn(ctx);}catch(error){ctx.state.nodeFailure=error.message;console.error('MANA NODE: '+error.message);return false;}},'node objective stopped; inspect nodeAcquisition/nodeFailure');
  // Not Ancient: its stone is reached only through three declared falls, and the
  // classic walk_to falls into the 3520 valley instead (Waldorf, 2026-12-04).
  const classic=options.mode==null&&['victoria','sentinel','badlands','cave'].includes(objective.key);
  const roads=objective.travelPolicy==='ordinary'&&mode!=='return'
   ?[...(['ukgoth','martyr'].includes(objective.key)?[walk(state=>state.nodeFirstRoad,{candidates:[598,599,objective.room]})]:[]),
    walk(state=>state.nodeEntryRoom,{candidates:[...new Set([objective.key==='peak'?HILLS_ROOM:objective.entry.kind==='portal'?objective.entry.room:objective.room,objective.room])]})]:[];
  return [guard(ctx=>checkNodeRequest(ctx,options)),rest({health:0.99,optional:true}),act('rest',{stand:true}),...roads,act('rest',{stand:true}),
   ...(classic?[
    walkTo(objective.target.col,objective.target.row,{within:4,room:objective.room,optional:true,deadlineMs:300000}),
    crawlTo(objective.target.col,objective.target.row,{within:2,room:objective.room,healBelow:options.healBelow??0.5,bodyRetries:options.bodyRetries??8,deadlineMs:600000})]:[]),
   guard(async ctx=>{const result=await runSingleNode(ctx,{...options,mode});console.log('NODE '+JSON.stringify({node:objective.key,mode,status:result.status,reason:result.result?.reason,receipt:result.receipt}));return result.ok;})];
 }
};
