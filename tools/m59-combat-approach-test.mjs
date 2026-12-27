#!/usr/bin/env node
import { readToolSource } from './autopilot/source.mjs';
// Socketless real movement/collision, plus explicit range-only attack replies.
// No broker, keeper process, server, combat damage or claim of native survival.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bastionHarness} from './fixtures/bastion-fallback-client.mjs';
const entry=JSON.parse(readToolSource(new URL('./fixtures/cragged-combat-approach.json',import.meta.url)));
const h=await bastionHarness(),{fight}=await h.imp('m59-skills.mjs'),{Autopilot}=await h.imp('m59-autopilot.mjs');
const {planBodyDetour}=await h.imp('m59-body-detour.mjs');

function fixture({captured=true}={}){
  const f=h.fixture(entry,{bodies:captured,maxPackets:384,maxMs:60000});
  if(!captured)f.c.room.objects.set(10,{id:10,flags:9,row:30,col:36,x:2336,y:1952,name:'troll'});
  for(const b of f.c.room.objects.values())if(b.id!==1){b.nameRsc=b.id;f.c.rsc.set(b.id,b.name??'troll');}
  f.c.stats=()=>{};f.c.equipment=()=>({equipped:[]});
  const swings=[];f.s.attackRounds=async id=>{
    const me=f.c.self,foe=f.c.room.objects.get(id),distance=Math.hypot(me.row-foe.row,me.col-foe.col);
    swings.push({distance,position:{...me}});
    return {messages:[distance<=2?'You hit the troll.':'The troll is too far away.'],vitals:f.c.vitals()};
  };
  return {...f,swings};
}

test('an exact landed-hit observer runs before post-round reads; incoming hits and misses do not notify',async()=>{
  for(const [message,expected]of [['You hit the troll.',1],['The troll hits you.',0],['Your attack misses the troll.',0]]){
    const f=fixture({captured:false}),receipts=[];let afterRound=false;
    f.c.stats=()=>{if(afterRound&&expected)assert.equal(receipts.length,1,'notify before post-round stats');};
    f.s.attackRounds=async()=>{afterRound=true;return{messages:[message],vitals:f.c.vitals()};};
    await fight(f.s,{target:'troll',exactTargetId:10,rounds:1,reach:2,equip:false,loot:false,onLandedHit:hit=>receipts.push(hit)});
    assert.equal(receipts.length,expected);if(expected){assert.equal(receipts[0].target_id,10);assert.equal(receipts[0].landed_hits,1);}
  }
});

test('a streamed distracting hit is not held for attackRounds internal cleanup or counted twice',async()=>{
  const f=fixture({captured:false}),receipts=[];
  f.s.attackRounds=async(_id,_swings,options)=>{
    await options.onMessages(['The troll hits you.']);assert.equal(receipts.length,0);
    await options.onMessages(['You hit the troll.']);assert.equal(receipts.length,1,'callback already released before native exchange returns');
    return{messages:['You hit the troll.'],vitals:f.c.vitals()};
  };
  await fight(f.s,{target:'troll',exactTargetId:10,rounds:1,reach:2,equip:false,loot:false,onLandedHit:hit=>receipts.push(hit)});
  assert.equal(receipts.length,1);
});

test('Cragged blocked coarse approach returns confirmed position and bodies without grinding or swinging',async()=>{
  const f=fixture(),coarse=f.s.world.approachSquare(33,35);
  assert.deepEqual({row:coarse.row,col:coarse.col},{row:34,col:34});
  const r=await fight(f.s,{target:'troll',exactTargetId:entry.target_id,reach:2,equip:false,loot:false});
  assert.equal(r.fought,false);assert.equal(r.reason,'combat_approach_blocked');assert.equal(r.approach_blocked,true);
  assert.deepEqual(r.position,{row:33,col:34,x:2224,y:2170});assert.ok(r.blockers.some(b=>b.id===entry.target_id));
  assert.equal(f.packets.length,0);assert.equal(f.swings.length,0);assert.equal(f.c.self.predicted,false);
});

test('one fine pour accepts a reachable melee square when the adjacent stand point is blocked',()=>{
  const f=fixture({captured:false}),geo=f.s.world.geometry;
  const p=planBodyDetour(geo,f.c.self,{x:2208,y:2208},{goalSquares:[{row:34,col:34},{row:32,col:36}],
    objects:f.c.room.objects,selfId:1,maxNodes:3000,maxMs:200});
  assert.equal(p.found,true,JSON.stringify(p));
  const end=p.waypoints.at(-1);assert.equal(Math.floor(end.y/64),32);assert.equal(Math.floor(end.x/64),36);
});

test('a reachable local target is approached under real collision checks and then hit',async()=>{
  const f=fixture({captured:false});
  const r=await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.equal(r.fought,true,JSON.stringify(r));assert.equal(r.landed_hits,3);
  assert.ok(f.packets.length>0&&f.packets.length<16);assert.equal(f.c.self.predicted,false);
  assert.ok(f.swings.every(x=>x.distance<=2));
});

test('blocked combat choices rotate briefly, retain threat, and retry a moved quarry or immediate melee contact',async()=>{
  const f=fixture(),notes=[],ap=Object.assign(Object.create(Autopilot.prototype),{s:f.s,policy:{},foeId:entry.target_id,note:(what,detail)=>notes.push({what,detail})});
  const foe=f.c.room.objects.get(entry.target_id),r=await fight(f.s,{target:'troll',exactTargetId:foe.id,reach:2,equip:false,loot:false});
  assert.equal(ap.deferBlockedCombatApproach(r),true);assert.equal(ap.foeId,null);
  assert.equal(ap.combatApproachCooling(598,foe),true);assert.equal(ap.unreachablePreySpots,undefined);
  assert.ok(ap.inReachOfUs().some(o=>o.id===foe.id),'cooldown never removes a monster from threat');
  const previous={...f.c.self};Object.assign(f.c.self,{row:33,col:33,x:2144,y:2144});
  assert.equal(ap.combatApproachCooling(598,foe),false,'a target we can now hit remains urgent');
  Object.assign(f.c.self,previous);foe.x++;
  assert.equal(ap.pullTargetCooling(598,foe.id),null,'even one fine unit of quarry movement reopens planning');
  ap.deferBlockedCombatApproach(r);const record=ap.pullTargetCooling(598,foe.id);
  assert.equal(ap.pullTargetCooling(598,foe.id,record.until+1),null);
  assert.equal(notes.length,2);
});

test('coarse square rejection cannot veto a collision-proved fine melee position',async()=>{
  const f=fixture({captured:false}),geo=f.s.world.geometry,walkable=geo.walkable;
  try{
    geo.walkable=()=>false;
    const r=await f.s.walkToMeleeRange(10,{reach:2});
    assert.equal(r.arrived,true,JSON.stringify(r));assert.equal(f.c.self.predicted,false);
    const foe=f.c.room.objects.get(10);assert.ok(Math.hypot(foe.row-f.c.self.row,foe.col-f.c.self.col)<=2);
  }finally{geo.walkable=walkable;}
});

for(const change of ['generation','token','room','body','quarry'])test(`paced ${change} changes revoke the combat approach before its first packet`,async()=>{
  const f=fixture({captured:false}),submit=f.s.pacer.submit;
  f.s.pacer.submit=async(kind,run)=>{
    if(kind==='move'){
      if(change==='generation')f.s.movementGeneration++;
      if(change==='token')f.s.cancelledMovementTokens.add('flight');
      if(change==='room')f.c.room.id++;
      if(change==='body')f.c.room.objects.set(20,{id:20,flags:9,x:2256,y:2128,row:33,col:35});
      if(change==='quarry')f.c.room.objects.get(10).row--;
    }
    return submit(kind,run);
  };
  const r=await f.s.walkToMeleeRange(10,{reach:2,controlToken:'flight'});
  assert.equal(r.arrived,false,JSON.stringify(r));assert.equal(f.packets.length,0);
});

for(const reason of ['movement_deviation','room_changed_before_move','own_position_unknown','cancelled'])test(`legacy combat fallback preserves ${reason} and sends no further move or attack`,async()=>{
  const f=fixture({captured:false}),calls=[];
  f.s.walkToMeleeRange=undefined;
  f.s.world.approachSquare=()=>({row:31,col:36,steps:3});
  const deviation={confirmed:true,position:{row:33,col:34,x:2224,y:2170},blockers:{objects:[{id:10}]}};
  f.s.walkTo=async(_col,_row,opts)=>{calls.push(opts);return {arrived:false,reason,deviation,...(reason==='cancelled'?{cancelled:true}:{})};};
  f.s.walkFine=async()=>{throw Error('must not fall through to fine movement');};
  const r=await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false,controlToken:'flight'});
  assert.equal(r.fought,false);assert.equal(r.reason,reason);assert.deepEqual(r.deviation,deviation);
  assert.equal(calls.length,1);assert.equal(calls[0].controlToken,'flight');assert.equal(calls[0].movementGeneration,0);
  assert.equal(f.swings.length,0);
});

test('an unconfirmed body cannot plan a combat approach',async()=>{
  const f=fixture({captured:false});f.c.self.predicted=true;f.s.confirmPosition=async()=>null;
  const r=await f.s.walkToMeleeRange(10,{reach:2});assert.equal(r.reason,'own_position_unknown');assert.equal(f.packets.length,0);
});

test('the keeper reports stopped approaches before swing accounting and does not mistake misses for blocked paths',()=>{
  const f=fixture(),notes=[],stalls=[],ap=Object.assign(Object.create(Autopilot.prototype),{s:f.s,policy:{},swungAt:123,
    note:(...args)=>notes.push(args),noProgress:reason=>stalls.push(reason)});
  const failure={fought:false,reason:'movement_deviation',deviation:{confirmed:true,position:entry.from}};
  assert.equal(ap.finishFailedCombatApproach(failure),true);assert.equal(ap.swungAt,123);
  assert.equal(ap.pullTargetCooldowns,undefined);assert.equal(stalls.length,1);assert.equal(notes[0][1].deviation,failure.deviation);
  assert.equal(ap.finishFailedCombatApproach({fought:true,landed_hits:0}),false);
  assert.equal(ap.finishFailedCombatApproach({fought:false,cancelled:true,reason:'cancelled'}),true);
  assert.equal(ap.pullTargetCooldowns,undefined,'ownership cancellation must not blacklist prey');
});

// NO COARSE SQUARE, NO FINE HEADING: t12 in Ukgoth (599), prod 2026-12-25, chose the same Guardian of Zjiria on
// an unreachable spawn square for 18+ minutes, eight 60-step fine walks a pass, never a swing.
function unreachableFixture({arriveOn=null,steps=s=>s}={}){
  const f=fixture({captured:false}),walks=[];
  f.s.walkToMeleeRange=undefined;f.s.world.approachSquare=()=>null;
  const foe=f.c.room.objects.get(10);Object.assign(f.c.self,{row:foe.row+4,col:foe.col,x:foe.x,y:foe.y+256});
  f.s.walkFine=async(fx,fy,opts)=>{walks.push({fx,fy,...opts});
    return walks.length===arriveOn?{arrived:true,steps:3}:{arrived:false,reason:'no_ground_gained',steps:steps(opts.maxSteps)};};
  return {...f,walks,foe};
}

test('an unreachable quarry carries a machine flag and spends one bounded fine-grid budget across its headings',async()=>{
  const {FINE_FALLBACK_STEP_BUDGET}=await h.imp('m59-skills.mjs');
  const f=unreachableFixture();
  const r=await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.equal(r.fought,false);assert.equal(r.unreachable,true);assert.equal(r.reason,'no approach square and fine-grid walk failed');
  assert.equal(r.target_id,10);assert.deepEqual({row:r.quarry.row,col:r.quarry.col},{row:f.foe.row,col:f.foe.col});
  const total=f.walks.reduce((n,w)=>n+w.maxSteps,0);
  assert.equal(f.walks[0].maxSteps,60,'the first heading keeps its old allowance');
  assert.ok(total<=FINE_FALLBACK_STEP_BUDGET,`total ${total} steps within the budget`);
  assert.ok(f.walks.length<8,'a failed approach no longer walks all eight headings at full length');
  assert.equal(f.swings.length,0);
  // A heading that fails at once costs nothing, so every heading still gets its try.
  const quick=unreachableFixture({steps:()=>0});
  await fight(quick.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.equal(quick.walks.length,8);
  // A walk that reports no step count is charged its whole allowance.
  const silent=unreachableFixture({steps:()=>undefined});
  await fight(silent.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.ok(silent.walks.reduce((n,w)=>n+w.maxSteps,0)<=FINE_FALLBACK_STEP_BUDGET);
});

test('a heading that arrives still fights exactly as before',async()=>{
  const f=unreachableFixture({arriveOn:2,steps:()=>5});
  f.s.walkFine=(orig=>async(fx,fy,opts)=>{const r=await orig(fx,fy,opts);
    if(r.arrived)Object.assign(f.c.self,{row:f.foe.row+1,col:f.foe.col});return r;})(f.s.walkFine);
  const r=await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.equal(f.walks.length,2);assert.equal(f.walks[1].maxSteps,60);
  assert.notEqual(r.unreachable,true);assert.equal(r.fought,true,JSON.stringify(r));
});

test('the keeper remembers an unreachable quarry by square, defers the exact id and chooses another',async()=>{
  const f=unreachableFixture(),notes=[],stalls=[],room=f.s.world.room.num;
  const ap=Object.assign(Object.create(Autopilot.prototype),{s:f.s,policy:{},foeId:10,
    note:(what,detail)=>notes.push({what,detail}),noProgress:reason=>stalls.push(reason)});
  const r=await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.equal(ap.finishFailedCombatApproach(r),true);
  assert.equal(ap.foeId,null);assert.equal(stalls.length,1);
  assert.ok(ap.unreachablePreyIn(room)?.has(`${f.foe.col},${f.foe.row}`),'the square is remembered');
  assert.ok(ap.pullTargetCooling(room,10),'the exact quarry is deferred');
  assert.equal(notes[0].what,'ignoring prey we cannot walk to');
  assert.equal(ap.preyAvoid(room)(f.foe),true,'the next pass filters it out');
  // SURVIVAL IS UNTOUCHED: the same monster within reach of us is fought, square memory or not.
  Object.assign(f.c.self,{row:f.foe.row+1,col:f.foe.col});
  assert.equal(ap.preyAvoid(room)(f.foe),false,'a monster in reach is never "unreachable"');
  assert.equal(ap.combatApproachCooling(room,f.foe),false,'nor cooling');
  // Only the flag counts, and an approach_blocked result keeps its own path (no square memory).
  const other=Object.assign(Object.create(Autopilot.prototype),{s:f.s,policy:{},note(){},noProgress(){}});
  assert.equal(other.finishFailedCombatApproach({fought:false,reason:'no approach square and fine-grid walk failed'}),false);
  assert.equal(other.finishFailedCombatApproach({...r,cancelled:true,reason:'cancelled'}),true);
  assert.equal(other.unreachablePreySpots,undefined,'a cancelled approach proves nothing about the square');
  assert.equal(other.finishFailedCombatApproach({fought:true,landed_hits:1}),false);
});

test('the fine-grid headings start on the side of the target nearest us',async()=>{
  // We stand four rows below the quarry: the heading one row below it is the nearest, and goes first.
  const f=unreachableFixture({steps:()=>0});
  await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  assert.equal(f.walks.length,8);
  const fys=f.walks.map(w=>w.fy),fxs=f.walks.map(w=>w.fx);
  assert.equal(f.walks[0].fy,Math.max(...fys),'the first heading is on our (south) side');
  assert.ok(f.walks[0].fx>Math.min(...fxs)&&f.walks[0].fx<Math.max(...fxs),'and straight in line with the quarry');
});

test('a quarry gone from the room is still remembered by the square fight() tested',async()=>{
  const f=unreachableFixture(),room=f.s.world.room.num;
  const ap=Object.assign(Object.create(Autopilot.prototype),{s:f.s,policy:{},foeId:10,note(){},noProgress(){}});
  const r=await fight(f.s,{target:'troll',exactTargetId:10,reach:2,equip:false,loot:false});
  const tested={...r.quarry};f.c.room.objects.delete(10);
  assert.equal(ap.finishFailedCombatApproach(r),true);
  assert.ok(ap.unreachablePreyIn(room)?.has(`${tested.col},${tested.row}`),'the tested square is remembered');
  assert.equal(ap.foeId,null);
});

test('an approach_blocked result still takes the blocked path and leaves no square memory',async()=>{
  const f=fixture(),stalls=[],ap=Object.assign(Object.create(Autopilot.prototype),{s:f.s,policy:{},foeId:entry.target_id,
    note(){},noProgress:reason=>stalls.push(reason)});
  const r=await fight(f.s,{target:'troll',exactTargetId:entry.target_id,reach:2,equip:false,loot:false});
  assert.equal(r.approach_blocked,true);assert.notEqual(r.unreachable,true);
  assert.equal(ap.finishFailedCombatApproach(r),true);assert.match(stalls[0],/blocked/);
  assert.equal(ap.unreachablePreySpots,undefined);
});

test('hold-position combat retains its wall and never calls the approach planner',async()=>{
  const f=fixture();f.s.walkToMeleeRange=async()=>{throw Error('must retain held position');};
  const r=await fight(f.s,{target:'troll',exactTargetId:entry.target_id,reach:2,holdPosition:true,equip:false,loot:false});
  assert.equal(r.out_of_reach,true);assert.equal(f.packets.length,0);
});

test('the captured farming pocket still reaches Castle Victoria with frozen bodies under Bastion routing',async()=>{
  const f=fixture(),r=await f.s.travel(38,{maxHops:16,maxStumbles:2});
  assert.equal(r.arrived,true,JSON.stringify(r));assert.equal(f.s.world.room.num,38);
  assert.equal(f.c.self.predicted,false);assert.ok(f.packets.length<384);
});
