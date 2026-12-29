import assert from 'node:assert/strict';
import {verticalMotionRange,nextVerticalMotion,waitForVerticalSettlement} from './m59-vertical-motion.mjs';
import {roomGeometry} from './m59-ground.mjs';
let v=nextVerticalMotion(null,7,15200,14000,0);
assert.deepEqual(verticalMotionRange(v,7,400),{min:14000,max:15200});
const at1=verticalMotionRange(v,7,750);assert(at1.max<15200&&at1.max>14000);
v=nextVerticalMotion(v,7,at1,13500,750);assert.equal(v.graceUntil,500);assert(v.max<15200);
const at2=verticalMotionRange(v,7,1200);v=nextVerticalMotion(v,7,at2,12391,1200);
assert.equal(v.graceUntil,500);assert(v.max<14500);
const at3=verticalMotionRange(v,7,1500);assert(at3.max<v.max);
assert.equal(verticalMotionRange(v,8,1500),null);assert.equal(verticalMotionRange(v,7,v.settleAt),null);
const old={roomId:7,min:12391,max:15200,settleAt:10000};
assert.deepEqual(verticalMotionRange(old,7,9000),{min:12391,max:15200});
const airborne=nextVerticalMotion(null,7,15200,12391,0,{normalWalk:false});
assert.deepEqual(verticalMotionRange(airborne,7,2000),{min:12391,max:15200});
assert.equal(nextVerticalMotion(airborne,7,verticalMotionRange(airborne,7,2000),12391,2000),airborne);
assert.equal(nextVerticalMotion(old,7,verticalMotionRange(old,7,9000),old.lastFloor??12391,9000).mode,'unmodelled');
const rising=nextVerticalMotion(v,7,at3,16000,1500);assert.equal(rising.max,16000);assert.equal(rising.graceUntil,2000);
// The actual rejected Konima chord: floor-only planning proved it, while a
// repeatedly renewed high range refused it after the normal body had fallen.
const geo=roomGeometry(2505),from={x:3857,y:1618},goal={x:3897,y:1570},p=x=>(x-64)*16;
const fall=nextVerticalMotion(null,7,15200,12391,0);
const trace=z=>geo.traceFineMoveClient(p(from.x),p(from.y),p(goal.x),p(goal.y),{slide:false,motionZ:z});
assert(trace({min:12391,max:15200}).blocked);
assert(trace(verticalMotionRange(fall,7,3500)).arrived);
console.log('Normal walking fall ranges age monotonically across floor changes; the real Konima chord opens after settling without a fabricated z or packet.');
{
 let now=0;const active=nextVerticalMotion(null,7,16000,15200,now),original={...active};
 const from={x:60928,y:27136},to={x:66048,y:27136};
 const trace=()=>geo.traceFineMoveClient(from.x,from.y,to.x,to.y,{slide:false,fall:true,timedFall:true,motionZ:verticalMotionRange(active,7,now)});
 assert.equal(trace().reason,'fall_start_unsettled','normal approach height uncertainty can temporarily refuse the known native jump');
 const waited=await waitForVerticalSettlement(()=>active,{roomId:7,now:()=>now,sleep:async ms=>{now+=ms;}});
 assert(waited.ok&&waited.waited_ms>0&&waited.waited_ms<=5000);assert.deepEqual(active,original,'waiting never rewrites the physical envelope');
 assert(trace().arrived,'the unchanged stock timed tracer admits the crossing after the clock settles');
}
for(const cancelAfter of [0,100]){
 let now=0,cancelled=false;const active=nextVerticalMotion(null,7,16000,15200,0);
 const result=await waitForVerticalSettlement(()=>active,{roomId:7,now:()=>now,cancelled:()=>cancelled||now>=cancelAfter,sleep:async ms=>{now+=ms;}});
 assert(!result.ok&&result.reason==='movement_cancelled');assert(now<=100,'a new controller/body/room can interrupt within one observation interval');
}
{
 const tooLong={roomId:7,min:12000,max:16000,settleAt:10000};
 const r=await waitForVerticalSettlement(()=>tooLong,{roomId:7,now:()=>0,sleep:async()=>assert.fail('unbounded flight must not wait or clear uncertainty')});
 assert.equal(r.reason,'fall_start_unsettled');assert.equal(tooLong.settleAt,10000);
}

// NEVER BELOW THE REAL BODY. The client's own vertical motion (move.c, moveobj.c), 16 to 60 ms a frame, over
// random ground: whatever it is doing, its height is at or under the bound. This is what lets the bound fall faster.
{
 let seed=7;const rnd=n=>((seed=(Math.imul(seed,1103515245)+12345)>>>0)>>>8)%n;let asked=0,late=0;
 for(let run=0;run<400;run++){
  let now=0,z=80000,v=0,floor=80000,state=null;
  for(let step=0;step<25;step++){
   const dest=floor-(rnd(4)?rnd(3000):-rnd(380)),gap=100+rnd(900),flight=!rnd(8);
   const carried=verticalMotionRange(state,7,now),top=Math.max(floor,dest);
   state=nextVerticalMotion(state,7,{min:Math.min(carried?.min??floor,floor,dest),max:Math.max(carried?.max??floor,top)},dest,now,{normalWalk:!flight,groundMax:top});
   floor=dest;if(floor>z&&v<=0)v=4608;else if(floor<z&&v>=0)v=-683;
   for(const end=now+gap;now<end;){
    const dt=16+rnd(45);now+=dt;const dz=Math.trunc(dt*v/1000);z+=dz;
    if(v>0){if(z>=floor){z=floor;v=0;}}else if(v<0){if(z<=floor){z=floor;v=0;}else v+=Math.trunc(-5120*dt/1000);}
    const range=verticalMotionRange(state,7,now),bound=Math.max(range?.max??floor,floor);
    asked++;assert(z<=bound,`run ${run} step ${step}: body at ${z}, bound ${bound}, floor ${floor}`);if(z>floor)late++;
   }
  }
 }
 assert(asked>50000&&late>5000,`${asked} frames, ${late} in the air`);
}
// A FLIGHT HAS ONE WINDOW. Room 2501, live: a drop from 24000, then steps back and forth on a slope every second.
// Each began the flight again at 24000, so an arch that needs 16828 stayed shut for minutes.
{
 let state=nextVerticalMotion(null,7,24000,15475,0,{normalWalk:false});const until=state.flightUntil;assert.equal(until,5000);
 for(let t=800;t<12000;t+=800){
  const range=verticalMotionRange(state,7,t),dest=t%1600?15372:15475;
  if(t<until)assert.equal(range.max,24000,'while it lasts nothing is assumed');
  else assert((range?.max??dest)<=15475,`${t} ms: ${range?.max}`);
  state=nextVerticalMotion(state,7,{min:15372,max:Math.max(range?.max??0,15475)},dest,t,{groundMax:15475});
 }
 // A second real flight does get its own.
 state=nextVerticalMotion(nextVerticalMotion(null,7,24000,15475,0,{normalWalk:false}),7,24000,14000,3000,{normalWalk:false});
 assert.equal(state.flightUntil,8000);
}
console.log('The bound is never under the client\'s own falling body, and a flight is not begun again by walking.');
