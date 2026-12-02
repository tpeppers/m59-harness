import test from 'node:test';
import assert from 'node:assert/strict';
import {loadMap} from './m59-map.mjs';
import {RoomGeometry,applySectorHeights} from './m59-roo.mjs';
import {clientToProtocol} from './m59-finepos.mjs';
import {runMartyrNodeReturn,martyrReturnBook} from './m59-martyr-node-route.mjs';

const book=martyrReturnBook(),map=loadMap();
function fixture({wrap=true,removePortal=false}={}){
 const geometry=RoomGeometry.fromJSON(map.rooms[47].roo);
 applySectorHeights(geometry,[{index:63,floor:5440}],{mask:new Uint8Array(geometry.rows*geometry.cols)});
 const portal={id:99,name:'portal',flags:2,row:25,col:61};
 const c={sock:{},selfId:1,room:{id:47,objects:new Map([[99,portal]])},rsc:new Map(),evSeq:0};
 const actions=[],world={room:{num:47},geometry,map};
 const set=p=>{const wire=clientToProtocol(p);c.self={id:1,...wire,row:Math.floor(wire.y/64),col:Math.floor(wire.x/64),predicted:false};};
 set(book.southWrap.from);
 const s={client:c,world,movementGeneration:0,need:()=>c,movementWasCancelled:g=>g!==s.movementGeneration,
  confirmPosition:async()=>c.self,
  leaveVia:async()=>{actions.push('wrap');if(wrap)set(book.southWrap.nominalLanding);return{left:false,crossing_packet_sent:true};},
  stepFine:async(_x,_y,options)=>{if(removePortal)c.room.objects.delete(99);if(!options.beforeMutation())return{moved:false};actions.push('portal');world.room={num:37};c.room.id=37;set({x:3584,y:4608});return{moved:true,left_room:true};}};
 const jump=book.return.legs.find(l=>l.kind==='jump'),declaration={room:47,from_fine:jump.fromFine,to_fine:jump.toFine};
 const settings={declarations:()=>[declaration],
  walk:async(_s,args)=>{actions.push('south-walk');set(args.leg.waypoints.at(-1));return{arrived:true};},
  routeTo:async(_s,goal)=>{actions.push('return-circuit');set(goal);return{arrived:true};}};
 return{s,c,actions,settings};
}

test('an undeclared return fall refuses before walking into the south loop',async()=>{
 const f=fixture(),r=await runMartyrNodeReturn(f.s,{}, {...f.settings,declarations:()=>[]});
 assert.equal(r.reason,'martyr_return_fall_not_declared');assert.deepEqual(f.actions,[]);
});
test('a real south position reset and observed portal destination complete the return',async()=>{
 const f=fixture(),r=await runMartyrNodeReturn(f.s,{},f.settings);
 assert.equal(r.status,'returned',JSON.stringify(r));assert.equal(r.position.room,37);
 assert.deepEqual(f.actions,['south-walk','wrap','return-circuit','portal']);
});
test('a crossing reply without the same-room position reset cannot authorize the north route',async()=>{
 const f=fixture({wrap:false}),r=await runMartyrNodeReturn(f.s,{},f.settings);
 assert.equal(r.reason,'martyr_wrap_not_observed');assert.deepEqual(f.actions,['south-walk','wrap']);
});
test('a portal removed before its movement packet revokes the crossing',async()=>{
 const f=fixture({removePortal:true});f.c.waitFor=async()=>({events:[]});
 const r=await runMartyrNodeReturn(f.s,{},f.settings);
 assert.equal(r.arrived,false);assert.equal(r.reason,'martyr_return_portal_not_observed');
 assert.deepEqual(f.actions,['south-walk','wrap','return-circuit']);
});
