// Client heights use 1024 units per square. move.h starts an ordinary fall at
// -FINENESS * 2 / 3 a second, and moveobj.h adds 5 * FINENESS a second every second. This is an UPPER
// bound on the height, not a guess at it: 500ms of grace, HALF the client's gravity, and the speed
// begins again at every packet. Without gravity the ramp of 2501 (24000 to 15200) kept a body that
// had long landed "possibly at 24000" for ten seconds, and the arch at its foot refused it.
const FINENESS=1024,RATE=FINENESS/1500,GRAVITY=5*FINENESS/2/1e6,GRACE=500,FRAME=60;
const dropped=ms=>RATE*ms+GRAVITY*ms*ms/2;
const fallMs=drop=>Math.ceil((Math.sqrt(RATE*RATE+2*GRAVITY*drop)-RATE)/GRAVITY);
// Wait for the existing bounded model to expire; never substitute a guessed z.
// The caller pins its body, room and movement owner throughout this packet-free wait.
export async function waitForVerticalSettlement(read,{roomId,cancelled=()=>false,maxMs=5000,
 now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const began=now(),deadline=began+maxMs;
 for(;;){
  if(cancelled())return {ok:false,reason:'movement_cancelled',waited_ms:now()-began};
  const vertical=read();
  if(!verticalMotionRange(vertical,roomId,now()))return {ok:true,waited_ms:now()-began};
  if(vertical.settleAt>deadline||now()>=deadline)return {ok:false,reason:'fall_start_unsettled',waited_ms:now()-began};
  await sleep(Math.max(1,Math.min(100,vertical.settleAt-now(),deadline-now())));
 }
}
export function verticalMotionRange(vertical,roomId,now=Date.now()){
 if(!vertical||vertical.roomId!==roomId||!(vertical.settleAt>now)||
   ![vertical.min,vertical.max].every(Number.isFinite))return null;
 // The flight is over; what is left is the walking since.
 if(vertical.mode==='unmodelled'&&Number.isFinite(vertical.flightUntil)&&vertical.flightUntil<=now)
  return verticalMotionRange(vertical.then,roomId,now);
 if(vertical.mode!=='walk'||!Number.isFinite(vertical.updatedAt)||!Number.isFinite(vertical.graceUntil))
  return {min:vertical.min,max:vertical.max};
 // A fall from ground reached since shows one animation frame after its packet.
 const elapsed=Math.max(0,now-Math.max(vertical.updatedAt+FRAME,vertical.graceUntil));
 return {min:vertical.min,max:Math.max(vertical.min,vertical.max-dropped(elapsed))};
}
export function nextVerticalMotion(existing,roomId,source,destinationFloor,now=Date.now(),{normalWalk=true,groundMax=null}={}){
 if(!Number.isFinite(destinationFloor))return existing;
 const lo=Number.isFinite(source?.min)?source.min:Number.isFinite(source)?source:destinationFloor;
 const hi=Number.isFinite(source?.max)?source.max:Number.isFinite(source)?source:destinationFloor;
 const active=verticalMotionRange(existing,roomId,now);
 // ONE FLIGHT, ONE WINDOW. Steps on other floors during or after it used to begin it again at its full
 // height, so on a slope it never ended. The flight keeps its own clock, and the ground walked since is
 // aged beside it (`then`), from the highest floor that packet touched, for when the flight is over.
 if(active&&normalWalk&&existing.mode==='unmodelled'&&Number.isFinite(existing.flightUntil)&&now<existing.flightUntil){
  if(existing.lastFloor===destinationFloor&&hi<=existing.max+1e-6&&!existing.then)return existing;
  const top=Number.isFinite(groundMax)?Math.max(groundMax,destinationFloor):hi;
  const then=nextVerticalMotion(existing.then??null,roomId,{min:destinationFloor,
   max:Math.max(top,verticalMotionRange(existing.then,roomId,now)?.max??-Infinity)},destinationFloor,now);
  return {...existing,min:Math.min(existing.min,destinationFloor),max:Math.max(existing.max,hi),
   lastFloor:destinationFloor,updatedAt:now,then,settleAt:Math.max(existing.flightUntil,then?.settleAt??0)};
 }
 // The flight is over: what is left of it is an ordinary walk.
 if(existing?.mode==='unmodelled'&&existing.flightUntil<=now)existing=active?existing.then:null;
 const min=Math.min(lo,hi,destinationFloor,...(active?[active.min]:[]));
 const max=Math.max(lo,hi,destinationFloor,...(active?[active.max]:[]));
 if(max-min<=1e-6)return null;
 // A timed jump/fall or a range from older code has no ordinary-fall clock.
 // Preserve that uncertainty until its original window ends. Repeated packets
 // on the same floor must not continually renew an unmodelled flight either.
 if(active&&existing.mode!=='walk'){
  if(existing.lastFloor===destinationFloor&&min>=existing.min&&max<=existing.max)return existing;
  normalWalk=false;
 }
 const continuous=normalWalk&&existing?.mode==='walk'&&active&&max<=active.max+1e-6;
 const graceUntil=continuous?existing.graceUntil:now+GRACE;
 const settleMs=Math.min(5000,Math.max(FRAME,graceUntil-now)+(normalWalk?fallMs(max-min):Math.ceil((max-min)/RATE)));
 return {roomId,min,max,lastFloor:destinationFloor,updatedAt:now,graceUntil,
  mode:normalWalk?'walk':'unmodelled',...(normalWalk?{}:{flightUntil:now+settleMs}),settleAt:now+settleMs};
}
