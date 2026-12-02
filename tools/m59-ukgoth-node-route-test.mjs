import assert from 'node:assert/strict';
import test from 'node:test';
import { geometryForDeclaration } from './m59-declared-jump.mjs';
import { loadMap } from './m59-map.mjs';
import { reachUkgothInnerPath, runUkgothNodeReturn, ukgothNodeRails, ukgothRelicWindow } from './m59-ukgoth-node-route.mjs';

const room = loadMap().rooms[599];
const geometry = height => geometryForDeclaration(room, { requires:{ sectors:{ 1:height } } }).geometry;

test('the observed Relic event allows only the settled part of the ten-second cycle', () => {
  const event = { type:4, height:340, at:1000, from:440, speed:16 };
  assert.deepEqual(ukgothRelicWindow(event,1000),{ clears:7350, deadline:11000 });
  assert.equal(ukgothRelicWindow(event,11000),null);
  assert.equal(ukgothRelicWindow({...event,speed:8},1000),null);
  assert.equal(ukgothRelicWindow({...event,type:5},1000),null);
  assert.equal(ukgothRelicWindow({...event,height:440},1000),null);
});

test('the gate staging route works closed and the two crossing chords require the lowered floor', () => {
  const closed = geometry(440), open = geometry(340);
  const { gate } = ukgothNodeRails;
  const trace = (g,a,b) => g.traceFineMoveClient(a.x,a.y,b.x,b.y,{slide:false}).arrived;
  assert.equal(closed.security,ukgothNodeRails.security);
  assert.deepEqual(gate.before[0],gate.from);
  assert.deepEqual(gate.before.at(-1),gate.stage);
  assert(gate.before.slice(1).every((p,index) => trace(closed,gate.before[index],p)));
  assert.deepEqual(gate.near[0],gate.stage);
  assert.deepEqual(gate.near.at(-1),gate.clear);
  assert(!gate.near.slice(1).every((p,index) => trace(closed,gate.near[index],p)));
  assert(gate.near.slice(1).every((p,index) => trace(open,gate.near[index],p)));
});

test('unconfirmed position and a replacement body stop the operation before staging', async () => {
  const client = { sock:{}, selfId:1, room:{id:20}, self:{x:2780,y:3148} };
  const session = { client, need:()=>client, world:{room:{num:599},geometry:geometry(440)},
    movementGeneration:0, movementWasCancelled:()=>false, confirmPosition:async()=>false };
  assert.equal((await reachUkgothInnerPath(session)).reason,'ukgoth_position_unconfirmed');
  session.confirmPosition = async () => { client.selfId++; return client.self; };
  assert.equal((await reachUkgothInnerPath(session)).reason,'ukgoth_position_unconfirmed');
});

test('the native south outlet still traces with the Relic floor closed', () => {
  const geo=geometry(440), {exit,leg}=ukgothNodeRails.outlet;
  assert.deepEqual(exit,{to:589,row:71,col:2});
  assert(leg.waypoints.slice(1).every((p,i)=>{
    const a=leg.waypoints[i];
    return geo.traceFineMoveClient(a.x,a.y,p.x,p.y,{slide:false}).arrived;
  }));
});

test('Ukgoth return requires fresh footing in the expected destination', async () => {
  const client={sock:{},selfId:1,room:{id:20},self:{row:27,col:61,x:3944,y:1776}};
  const session={client,need:()=>client,world:{room:{num:599},geometry:geometry(440)},
    movementGeneration:0,movementWasCancelled:()=>false,confirmPosition:async()=>client.self};
  let arrival=588;
  const walk=async (_session,args)=>{
    assert.equal(args.queuePath,true);
    assert.deepEqual(args.exit,{to:589,row:71,col:2});
    session.world.room.num=arrival;
    client.room.id=21;
    client.self={row:2,col:3,x:224,y:160};
    return {arrived:true,left_room:true};
  };
  assert.equal((await runUkgothNodeReturn(session,{},{walk})).reason,'ukgoth_return_destination_unconfirmed');
  session.world.room.num=599;
  client.self={row:27,col:61,x:3944,y:1776};
  arrival=589;
  const result=await runUkgothNodeReturn(session,{},{walk});
  assert.equal(result.status,'returned');
  assert.equal(result.position.room,589);
});
