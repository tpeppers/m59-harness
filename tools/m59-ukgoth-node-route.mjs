// The one-use Relic is an external action. Get to its approach first, then
// cross only in the observed ten-second cycle. The subsequent fall is separate.
import { readFileSync } from 'node:fs';
import { cutFineRailAsync } from './m59-fine-rail.mjs';
import { clientToProtocol, protocolToClient } from './m59-finepos.mjs';
import { coalesceCheckedRailLeg } from './m59-rail-coalesce.mjs';
import { walkCheckedRail } from './m59-rail-walk.mjs';
import { roomExitSquares } from './m59-map.mjs';

export const ukgothNodeRails = JSON.parse(readFileSync(new URL('../substrate/m59-ukgoth-node-rails.json', import.meta.url),'utf8'));
const room = 599;
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const gap = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const floor = (g,p) => g.floorBaseAtClient(p.x,p.y,g.leafAtClient(p.x,p.y));
const fits = (g,a,b,options={}) => {
  if(gap(a,b)<0.01)return Number.isFinite(floor(g,a));
  const trace=g.traceFineMoveClient(a.x,a.y,b.x,b.y,{...options,slide:false});
  return trace?.arrived===true&&!trace.blocked&&gap(trace,b)<0.05;
};

export function ukgothRelicWindow(event, now=Date.now()) {
  if(event?.type!==4 || event.height!==340 || !Number.isFinite(event.at) || event.at>now ||
     !Number.isFinite(event.speed) || event.speed<0) return null;
  const start=event.from??440;
  if(!Number.isFinite(start)||start<340||start>440) return null;
  const clears=event.speed===0?event.at:event.at+Math.ceil((start-340)*1000/event.speed)+100;
  const deadline=event.at+10000;
  return now<deadline&&clears<deadline?{clears,deadline}:null;
}

export async function reachUkgothInnerPath(session,{deadline=Date.now()+600000,isInterrupted=()=>false,stageOnly=false}={}) {
  const c=session.need(),roomId=c.room.id,id=c.selfId,socket=c.sock,generation=session.movementGeneration;
  const gate=ukgothNodeRails.gate;
  const geo=()=>session.world.geometry;
  const current=()=>session.client===c&&c.sock===socket&&c.selfId===id&&c.room.id===roomId&&
    Number(session.world.room.num)===room&&!session.movementWasCancelled(generation)&&!isInterrupted();
  const stop=()=>!current()||Date.now()>=deadline;
  const confirm=async()=>!stop()&&!!await session.confirmPosition()&&!stop()&&!!c.self&&!c.self.predicted;
  const pos=()=>protocolToClient(c.self);
  const position=()=>({room,row:c.self.row,col:c.self.col,x:c.self.x,y:c.self.y});
  const collision=()=>({roomFlags:c.room.flags??0,overrideDepths:c.room.overrideDepths});
  const remaining=()=>Math.max(0,deadline-Date.now());
  const refusal=reason=>({arrived:false,status:'stopped',reason});
  if(!current()||!geo()?.collisionReady||geo().security!==ukgothNodeRails.security)
    return refusal('ukgoth_geometry_mismatch');
  if(!await confirm())return refusal('ukgoth_position_unconfirmed');
  const g=geo(),here=pos(),z=floor(g,here);
  // A confirmed same-shelf connection to the clear-side path avoids a needless
  // return across the lift when resuming a route on the inner side.
  const [upper,,lower]=ukgothNodeRails.approach.legs;
  const inner=[...upper.waypoints.slice(2),...lower.waypoints];
  if(inner.some(p=>gap(here,p)<=1024&&Math.abs(floor(g,p)-z)<=16&&fits(g,here,p,collision())))
    return {arrived:true,status:'inner_path_ready',position:position()};
  const avoid=roomExitSquares(session.world.map.rooms[room],{
    rows:g.rows,cols:g.cols,includeInland:true,from:{row:c.self.row,col:c.self.col,confirmed:true},
  });
  const walk=points=>{
    const leg=coalesceCheckedRailLeg(geo(),{kind:'walk',waypoints:points},{avoidSquares:avoid,maxDistance:64});
    return walkCheckedRail(session,{room,leg,timeoutMs:remaining()});
  };
  let prefix;
  if(gap(here,gate.stage)<=48)prefix=[gate.stage];
  else {
    const candidates=gate.before.map((point,index)=>({point,index,distance:gap(here,point)}))
      .filter(p=>p.distance<=2048).sort((a,b)=>a.distance-b.distance||b.index-a.index);
    const joined=candidates.find(p=>Math.abs(floor(g,p.point)-z)<=384&&fits(g,here,p.point,collision()));
    if(joined)prefix=gate.before.slice(joined.index);
    else {
      const cut=await cutFineRailAsync(g,c.self,clientToProtocol(gate.stage),{
        ...collision(),objects:c.room.objects,selfId:c.selfId,avoidSquares:avoid,maxMs:Math.min(6000,remaining()),
      },{cancelled:stop,timeoutMs:Math.min(8000,remaining())});
      if(!cut.ok||!cut.bridgeOk||cut.partial||gap(cut.waypoints.at(-1),gate.stage)>128)
        return refusal(cut.why??cut.reason??'ukgoth_gate_stage_unproved');
      prefix=[...cut.waypoints,gate.stage];
    }
  }
  if(stop())return refusal('ukgoth_gate_order_interrupted');
  if(!prefix.slice(1).every((p,i)=>fits(geo(),prefix[i],p,collision())))
    return refusal('ukgoth_gate_approach_geometry_changed');
  const staged=await walk(prefix);
  if(!staged.arrived||!await confirm()||gap(pos(),gate.stage)>48)
    return refusal(staged.reason??'ukgoth_gate_stage_unconfirmed');
  if(stageOnly)return {arrived:true,status:'relic_stage_ready',position:position()};

  let event,window;
  while(!stop()) {
    event=c.room.sectorHeights?.get(1);
    window=ukgothRelicWindow(event);
    if(window&&Date.now()>=window.clears&&window.deadline-Date.now()>1200)break;
    await sleep(Math.min(50,remaining()));
  }
  if(stop())return current()?{arrived:false,staged:true,status:'awaiting_relic_floor',reason:'external_relic_floor_not_observed',position:position()}:
    refusal('ukgoth_gate_order_interrupted');
  const live=()=>!stop()&&c.room.sectorHeights?.get(1)?.at===event.at&&
    c.room.sectorHeights?.get(1)?.height===340&&Date.now()<window.deadline;
  let from=pos();
  for(const aim of gate.near.slice(1)) {
    if(!live()||!fits(geo(),from,aim,collision()))return refusal('ukgoth_relic_crossing_unproved');
    const target=clientToProtocol(aim);
    const step=await session.stepFine(target.x,target.y,{bodyDetour:true,movementGeneration:generation,beforeMutation:live});
    if(!step.moved||step.left_room)return refusal(step.reason??'ukgoth_relic_crossing_refused');
    from=pos();
    if(gap(from,aim)>48)return refusal('ukgoth_relic_crossing_deviated');
  }
  if(!await confirm()||gap(pos(),gate.clear)>48)return refusal('ukgoth_inner_path_unconfirmed');
  return {arrived:true,status:'inner_path_ready',gateObservedAt:event.at,position:position()};
}

export async function runUkgothNodeReturn(session, { maxMs=600000,isInterrupted=()=>false }={}, { walk=walkCheckedRail }={}) {
  if (!Number.isFinite(maxMs) || maxMs<=0) throw Error('invalid Ukgoth return budget');
  const c=session.need(), socket=c.sock, bodyId=c.selfId, sourceRoomId=c.room.id;
  const generation=session.movementGeneration, deadline=Date.now()+Math.min(maxMs,900000);
  const {exit,leg}=ukgothNodeRails.outlet;
  const liveRoom=()=>Number(session.world?.room?.num);
  const owned=()=>session.client===c&&c.sock===socket&&c.selfId===bodyId&&
    !session.movementWasCancelled(generation)&&!isInterrupted()&&Date.now()<deadline;
  const result=(status,reason=null,extra={})=>({
    arrived:status==='returned', status, reason, node:'ukgoth', mode:'return', ...extra,
    position:c.self?{room:liveRoom(),row:c.self.row,col:c.self.col,x:c.self.x,y:c.self.y,predicted:!!c.self.predicted}:null,
  });
  const fresh=async()=>owned()&&!!await session.confirmPosition()&&owned()&&!!c.self&&!c.self.predicted;
  if (liveRoom()===exit.to) return await fresh()?result('returned',null,{already:true}):result('stopped','ukgoth_return_destination_unconfirmed');
  const geo=session.world?.geometry;
  if (liveRoom()!==room || !geo?.collisionReady || geo.security!==ukgothNodeRails.security)
    return result('stopped','ukgoth_room_or_geometry_mismatch');
  if (!await fresh() || liveRoom()!==room || c.room.id!==sourceRoomId)
    return result('stopped','ukgoth_return_position_unconfirmed');

  const here=protocolToClient(c.self), height=floor(geo,here);
  const collision={roomFlags:c.room.flags??0,overrideDepths:c.room.overrideDepths};
  const joined=leg.waypoints.map((point,index)=>({point,index,distance:gap(here,point)}))
    .filter(p=>p.distance<=1024&&Math.abs(floor(geo,p.point)-height)<=16)
    .sort((a,b)=>a.distance-b.distance||b.index-a.index)
    .find(p=>fits(geo,here,p.point,collision));
  if (!joined) return result('stopped','ukgoth_return_rail_join_unproved');
  const walked=await walk(session,{room,leg:{...leg,waypoints:leg.waypoints.slice(joined.index)},
    exit,queuePath:true,bodyDetour:false,timeoutMs:Math.max(1,deadline-Date.now())});
  if (!walked.arrived || !walked.left_room || liveRoom()!==exit.to || !await fresh() || liveRoom()!==exit.to)
    return result('stopped',walked.reason??'ukgoth_return_destination_unconfirmed',{walk:walked});
  return result('returned',null,{destination:exit.to,walk:walked});
}
