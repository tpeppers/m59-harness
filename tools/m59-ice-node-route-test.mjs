import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCeilingDoors, ceilingPassableKod, previewOpenedDoor } from './m59-ceiling-doors.mjs';
import { iceManaWindow, iceNodeRail, runIceNodeRoute } from './m59-ice-node-route.mjs';
import { loadMap } from './m59-map.mjs';
import { RoomGeometry } from './m59-roo.mjs';

const map = loadMap();
const room = 750;
const sector = (height, extra={})=>({ type:5, height, ...extra });
const closedObservation = new Map([[1,sector(380)],[2,sector(380)]]);
const closed = RoomGeometry.fromJSON(map.rooms[room].roo);
closed.roomNum = room;
applyCeilingDoors(map, room, closedObservation, null, { geometryOf:()=>closed });
const first = previewOpenedDoor(map,room,1,{ observed:closedObservation });
const mana = previewOpenedDoor(map,room,2,{ observed:closedObservation });

test('the confirmed maze rails and separate timed door rails retrace in their correct states', ()=>{
  assert(iceNodeRail(closed,'door-approach'));
  assert(iceNodeRail(closed,'return-door'));
  assert.equal(first.state,'448,380');
  assert.equal(iceNodeRail(closed,'node-approach'),null);
  assert.equal(iceNodeRail(closed,'return'),null);
  assert(iceNodeRail(first.geometry,'node-approach'));
  assert(iceNodeRail(first.geometry,'return'));
});

test('the mana gate foot crossing remains closed when only the first door is raised', ()=>{
  const trace = g => g.traceFineMoveClient(20992,25088,22016,25088,{slide:false});
  assert.equal(trace(first.geometry).arrived,false);
  assert.equal(mana.state,'380,510');
  assert.equal(trace(mana.geometry).arrived,true);
  assert.equal(ceilingPassableKod(map,room,2,{geometry:closed}),428);
});

test('a live two-second event waits for headroom and rejects stale or slow openings', ()=>{
  const event=sector(510,{at:1000,from:380,speed:64});
  assert.deepEqual(iceManaWindow(event,428,1000),{passableAt:1850,deadline:3000});
  assert.equal(iceManaWindow(event,428,3000),null);
  assert.equal(iceManaWindow({...event,speed:16},428,1000),null);
  assert.equal(iceManaWindow({...event,type:4},428,1000),null);
  assert.equal(iceManaWindow(event,428,999),null);
});

test('the keeper refuses a wrong room, cancelled order or unconfirmed approach', async()=>{
  const client={room:{id:42},self:{row:25,col:20,x:1280,y:1600}};
  const session={client,world:{room:{num:room},geometry:closed,map},need:()=>client,
    movementGeneration:0,movementWasCancelled:()=>false,confirmPosition:async()=>null};
  assert.equal((await runIceNodeRoute(session)).reason,'ice_position_unconfirmed');
  session.confirmPosition=async()=>client.self;
  assert.equal((await runIceNodeRoute(session)).status,'approached');
  session.movementWasCancelled=()=>true;
  assert.equal((await runIceNodeRoute(session)).arrived,false);
  session.world.room.num=1;
  assert.equal((await runIceNodeRoute(session)).reason,'ice_room_or_geometry_mismatch');
});
