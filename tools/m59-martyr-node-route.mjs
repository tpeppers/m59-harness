// Martyr's Battleground returns through a south-edge wrap and an observed
// teleporter. A room-local straight plan cannot represent that world transition.
import {readFileSync} from 'node:fs';
import {walkCheckedRail} from './m59-rail-walk.mjs';
import {coalesceCheckedRailLeg} from './m59-rail-coalesce.mjs';
import {checkedExitCandidates} from './m59-checked-exit-candidates.mjs';
import {fallJumpsIn} from './m59-falljump.mjs';
import {proveCandidateFall} from './m59-fineroute.mjs';
import {auditNodeWalk} from './m59-node-route-audit.mjs';
import {protocolToClient,clientToProtocol} from './m59-finepos.mjs';

const book=JSON.parse(readFileSync(new URL('../substrate/m59-martyr-node-rails.json',import.meta.url),'utf8'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const exact=(a,b)=>a&&b&&distance(a,b)<0.05;
const pointGoal=p=>({kind:'point',x:p.x,y:p.y});
async function defaultRouteTo(session,goal,{maxMs,maxJumps=4,isInterrupted=()=>false}={}){
 const [{runNodeRoute},{nodeObjective}]=await Promise.all([import('./m59-node-acquire.mjs'),import('./m59-node-objectives.mjs')]);
 return runNodeRoute(session,{node:'martyr',mode:'return',maxMs,maxJumps,isInterrupted},
  {objective:{...nodeObjective('martyr'),returnGoal:goal,approachGoal:goal}});
}

export function martyrReturnDeclaration(declarations=fallJumpsIn(47)){
 const candidate=book.return.legs.find(l=>l.kind==='jump');
 return declarations.find(j=>Number(j.room)===47&&exact(j.from_fine,candidate.fromFine)&&exact(j.to_fine,candidate.toFine))??null;
}

export function martyrReturnBook(){return structuredClone(book);}

// executeCandidatePlan is a held-lab injection only. The public keeper adapter
// supplies routeTo, whose native executor accepts canonical declarations only.
export async function runMartyrNodeReturn(session,{maxMs=600000,isInterrupted=()=>false}={},
 {routeTo=defaultRouteTo,walk=walkCheckedRail,now=Date.now,wait=sleep,
  declarations=()=>fallJumpsIn(47),executeCandidatePlan=null}={}){
 if(!Number.isFinite(maxMs)||maxMs<=0)throw Error('invalid Martyr return budget');
 const c=session.need(),sock=c.sock,selfId=c.selfId,generation=session.movementGeneration;
 const deadline=now()+Math.min(900000,maxMs),events=[];
 let phase='preflight',sourceRoomId=c.room?.id;
 const position=()=>c.self?{room:Number(session.world?.room?.num),row:c.self.row,col:c.self.col,x:c.self.x,y:c.self.y,predicted:!!c.self.predicted}:null;
 const result=(status,reason=null,extra={})=>({arrived:status==='returned',status,node:'martyr',mode:'return',reason,phase,position:position(),events,...extra});
 const authority=()=>session.client===c&&c.sock===sock&&c.selfId===selfId&&!session.movementWasCancelled(generation)&&!isInterrupted();
 const current=()=>authority()&&Number(session.world?.room?.num)===47&&c.room?.id===sourceRoomId;
 const stopped=()=>!current()||now()>=deadline;
 const fresh=async()=>!stopped()&&!!await session.confirmPosition()&&!stopped()&&!!c.self&&!c.self.predicted;
 const remaining=()=>Math.max(1,deadline-now());
 const emit=(kind,data)=>events.push({kind,at:now(),...data});
 const geo=()=>session.world?.geometry;
 const route=async goal=>{
  if(stopped())return {arrived:false,reason:'martyr_return_interrupted'};
  const r=await routeTo(session,goal,{mode:'return',maxMs:remaining(),maxJumps:4,isInterrupted:stopped});
  emit('route',{goal,reply:r});return r;
 };
 const portal=()=>[...(c.room?.objects?.values?.()??[])].filter(o=>o.row===book.portal.trigger.row&&o.col===book.portal.trigger.col&&
  (Number(o.flags)&3)===2&&/^portal$/i.test(String(o.name??c.rsc?.get?.(o.nameRsc)??'')));

 if(Number(session.world?.room?.num)===book.portal.destination){
  if(!authority()||!await session.confirmPosition()||!authority()||c.self?.predicted)return result('stopped','martyr_return_confirmation_failed');
  return result('returned',null,{already:true});
 }
 if(!current()||!geo()?.collisionReady||geo().security!==book.security)return result('stopped','martyr_room_or_geometry_mismatch');
 if(!await fresh())return result('stopped','martyr_position_unconfirmed');
 const heldCandidate=typeof executeCandidatePlan==='function';
 if(!martyrReturnDeclaration(declarations())&&!heldCandidate)return result('unavailable','martyr_return_fall_not_declared');
 // Do not descend into the south loop if the normal exit portal is missing.
 if(portal().length!==1)return result('prerequisite_required','martyr_return_portal_absent_or_ambiguous');

 const body=()=>protocolToClient(c.self);
 const south=book.southWrap.leg;
 // Re-entering the controller after the wrap can resume from its checked north
 // landing area. It never infers a wrap from a stale predicted south-edge pose.
 let wrapped=distance(body(),book.southWrap.nominalLanding)<=4096&&c.self.row<=5;
 if(!wrapped){
  phase='south-approach';
  if(distance(body(),south.from)>32){const joined=await route(pointGoal(south.from));if(!joined.arrived||!await fresh())return result('stopped',joined.reason??'martyr_south_rail_join_unconfirmed');}
  if(stopped())return result('stopped','martyr_return_interrupted');
  const preparedSouth=coalesceCheckedRailLeg(geo(),south,{avoidSquares:new Set(),maxDistance:64});
  const walked=await walk(session,{room:47,leg:preparedSouth,bodyDetour:true,timeoutMs:remaining()});
  emit('south-walk',{reply:walked});
  if(!walked.arrived||!await fresh())return result('stopped',walked.reason??'martyr_south_stage_unconfirmed');
  phase='south-wrap';
  const before=body(),candidates=checkedExitCandidates(session,47).filter(e=>e.kind==='edge'&&e.direction==='south');
  candidates.sort((a,b)=>distance(c.self,a.fine_stand_on)-distance(c.self,b.fine_stand_on));
  if(!candidates.length)return result('stopped','martyr_south_wrap_not_published');
  // UtilGoToSquare's same-owner branch sends SomethingMoved rather than
  // NewHold. This wrap can reset the authoritative position without emitting
  // room-entered, so use one ordinary validated crossing, never a batch that
  // may retry another south coordinate after the body is already in the north.
  const crossed=await session.leaveVia(candidates[0],{movementGeneration:generation,expectedRoomId:sourceRoomId});
  emit('south-wrap',{reply:crossed});
  if(!authority()||now()>=deadline)return result('stopped','martyr_return_interrupted');
  if(Number(session.world?.room?.num)!==47)return result('stopped','martyr_wrap_destination_changed');
  sourceRoomId=c.room.id;
  if(!await fresh())return result('stopped','martyr_wrap_landing_unconfirmed');
  wrapped=(crossed.left===true||crossed.crossing_packet_sent===true)&&distance(body(),before)>10240&&distance(body(),book.southWrap.nominalLanding)<=4096&&c.self.row<=5;
  if(!wrapped)return result('stopped','martyr_wrap_not_observed');
 }

 phase='return-circuit';
 if(!martyrReturnDeclaration(declarations())&&!heldCandidate)return result('unavailable','martyr_return_fall_not_declared');
 let circuit;
 if(heldCandidate){
  if(distance(body(),book.return.from)>32){const joined=await route(pointGoal(book.return.from));if(!joined.arrived||!await fresh())return result('stopped',joined.reason??'martyr_north_rail_join_unconfirmed');}
  const plan={format:'m59-typed-candidate-plan/1',room:47,ok:true,from:body(),goal:book.return.goal,
   legs:structuredClone(book.return.legs),jumps:1,all_declared:false};
  const jump=plan.legs.find(l=>l.kind==='jump'),proof=proveCandidateFall(geo(),jump),audit=auditNodeWalk(plan,geo());
  if(!proof.model_proved||!audit.ok)return result('stopped','martyr_candidate_geometry_not_proved',{proof,audit});
  circuit=await executeCandidatePlan(session,plan,{maxMs:remaining(),isInterrupted:stopped});
  emit('held-candidate',{reply:circuit});
 }else circuit=await route(book.return.goal);
 if(!circuit.arrived||!await fresh())return result('stopped',circuit.reason??'martyr_return_circuit_failed');
 if(distance(body(),book.portal.stage)>48)return result('stopped','martyr_portal_stage_unconfirmed');
 if(portal().length!==1)return result('prerequisite_required','martyr_return_portal_absent_or_ambiguous');

 phase='return-portal';
 const intended=portal()[0].id,since=c.evSeq,aim=clientToProtocol(book.portal.target);
 const permitted=()=>!stopped()&&!c.self?.predicted&&portal().length===1&&portal()[0].id===intended&&distance(body(),book.portal.stage)<=128;
 if(!permitted())return result('stopped','martyr_portal_authority_changed');
 const moved=await session.stepFine(aim.x,aim.y,{bodyDetour:true,movementGeneration:generation,beforeMutation:permitted});
 emit('portal-step',{reply:moved});
 if(!authority()||now()>=deadline)return result('stopped','martyr_return_interrupted');
 // A teleporter can change room while stepFine is returning its old-room
 // fence. Confirm the intended native destination instead of treating that as
 // a failed walking endpoint or sending another old-room movement packet.
 if(Number(session.world?.room?.num)===47&&typeof c.waitFor==='function')
  await c.waitFor({since,kinds:['room-entered'],timeoutMs:Math.min(4000,remaining())});
 if(!authority()||now()>=deadline)return result('stopped','martyr_return_interrupted');
 if(Number(session.world?.room?.num)!==book.portal.destination)return result('stopped','martyr_return_portal_not_observed');
 if(!await session.confirmPosition()||!authority()||c.self?.predicted||Number(session.world?.room?.num)!==book.portal.destination)
  return result('stopped','martyr_return_destination_unconfirmed');
 phase='complete';return result('returned',null,{destination:book.portal.destination});
}
