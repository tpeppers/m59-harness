import test from 'node:test';import assert from 'node:assert/strict';import{sanitizeNodeReceipt,joinedMartyrEvidence}from'./m59-node-evidence.mjs';
test('public node projection excludes credentials, identities and arbitrary source text',()=>{
 const secret='PRIVATE_SENTINEL_MUST_NOT_LEAVE';
 const r=sanitizeNodeReceipt({format:'m59-node-path-lab/1',scope:secret,password:secret,start:{room:515,row:50,col:31,name:secret},poses:[{room:515,row:50,col:31,x:2016,y:3232,hp:36,floor_client:5056,name:secret}],approach:{arrived:true,status:'approached',position:{room:515,row:20,col:17,x:1112,y:1304,name:secret},events:[]},trial:{account_state:{password:secret},server_attestation:{source_commit:'abc',private_name:secret},execution_provenance:{harness:{commit:'abc',files:{[secret]:secret}}}}},{kind:'peak-movement',receiptSha256:'hash'});
 assert(!JSON.stringify(r).includes(secret));assert.equal(r.approach.status,'approached');assert.deepEqual(r.start.sample.client,{x:31232,y:50688});
});
test('external timing keeps actual animation interval without inventing a grant',()=>{
 const r=sanitizeNodeReceipt({events:[{height:340,type:4,speed:16,at:1000},{height:440,type:4,speed:16,at:11017}],baselineRestored:true,result:{arrived:true,status:'inner_path_ready'}},{kind:'ukgoth-timed-crossing',receiptSha256:'hash'});
 assert.equal(r.openingToClosingMs,10017);assert.equal(r.activation,null);assert.equal(r.position,null);assert(r.scope.includes('No relic possession'));assert(r.provenanceLimitation.includes('no independent'));
});
test('typed flight keeps exact confirmed landing and scoped native-model floor',()=>{
 const r=sanitizeNodeReceipt({format:'m59-navmesh-native-lab/1',complete:true,baseline_restored:true,runs:[{trial:1,finished:true,baseline_restored:true,result:{arrived:true},events:[{kind:'fall_landing',label:'approach',landing:{ok:true,distance:0,floor:5920,wantedFloor:5920},pose:{room:599,protocol:{x:3648,y:1984},floor:5920,hp:36}}]}]},{kind:'ukgoth-movement',receiptSha256:'hash'});
 assert.deepEqual(r.runs[0].events[0].pose.client,{x:57344,y:30720});assert(r.scope.includes('floor state held open externally'));assert.equal(r.runs[0].events[0].landing.distance,0);
});

test('a native partial Martyr return never becomes an overall success',()=>{
 const r=sanitizeNodeReceipt({format:'m59-martyr-native-return/1',complete:false,baselineRestored:true,result:{arrived:false,ms:512520,destination:47},events:[{kind:'return',result:{arrived:false,status:'stopped',reason:'martyr_wrap_not_observed'},pose:{room:47,protocol:{x:1824,y:96,row:1,col:28},floor:6144,predicted:false}}]},{kind:'martyr-partial-movement',receiptSha256:'hash'});
 assert.equal(r.complete,false);assert.equal(r.arrived,false);assert.equal(r.observations[0].pose.room,47);assert.deepEqual(r.observations[0].pose.client,{x:28160,y:512});assert(r.scope.includes('overall completed return'));
});

test('split native Martyr sections require the exact observed/authored join and stay split',()=>{
 const p={room:47,client:{x:28160,y:512},floorClient:6144},first={kind:'martyr-partial-movement',tailOnly:false,observations:[{kind:'approach',arrived:true},{kind:'return',pose:p}]},tail={kind:'martyr-partial-movement',tailOnly:true,complete:true,arrived:true,destination:37,start:structuredClone(p),observations:[{kind:'return',pose:{room:37}}]};
 const joined=joinedMartyrEvidence([first,tail]);assert.equal(joined.movementSegmentsVerified,true);assert.equal(joined.connectedSingleRunVerified,false);assert.equal(joined.final.room,37);tail.start.client.x++;assert.equal(joinedMartyrEvidence([first,tail]).movementSegmentsVerified,false);
});

test('integrated Ukgoth crossing reports its world room without inventing a fresh final body',()=>{
 const secret='PRIVATE_SENTINEL_MUST_NOT_LEAVE';
 const r=sanitizeNodeReceipt({baselineRestored:true,scope:secret,stage:{arrived:true,status:'relic_stage_ready',position:{room:599,row:49,col:43,x:2780,y:3148,name:secret}},approach:{arrived:true,status:'approached',position:{room:599,row:27,col:61,x:3944,y:1776},events:[{kind:'plan',at:2,plan:{ok:true,room:599,private:secret,legs:[{kind:'jump',from:{row:31,col:56},to:{row:31,col:57}}]}}]},return:{arrived:true,left_room:true,position:{x:144,y:4545,name:secret},crossing:{left:true,arrived_in:'Under the shadow of the Sentinel',used_exit:{kind:'edge',direction:'south',to:589,stand_on:{row:71,col:2},private:secret}}},events:[{height:340,type:4,speed:16,at:1000},{height:440,type:4,speed:16,at:11022}]},{kind:'ukgoth-integrated-movement',receiptSha256:'hash'});
 assert(!JSON.stringify(r).includes(secret));assert.equal(r.return.crossing.destination,589);assert.equal(r.return.crossing.reported,true);assert.equal(r.return.freshDestinationPositionMeasured,false);assert.deepEqual(r.return.originEdgePosition.client,{x:1280,y:71696});assert.deepEqual(r.approach.position.client,{x:62080,y:27392});assert.equal(r.openingToClosingMs,10022);
});

test('native public declared return is preferred while the full Martyr route remains split',()=>{
 const p={room:47,client:{x:28160,y:512},floorClient:6144};
 const first={kind:'martyr-partial-movement',observations:[{kind:'approach',arrived:true},{kind:'return',pose:p}]};
 const tail={kind:'martyr-partial-movement',tailOnly:true,complete:true,arrived:true,destination:37,start:structuredClone(p),receiptSha256:'model',observations:[{kind:'return',pose:{room:37}}]};
 const declared={...tail,declaredOnly:true,receiptSha256:'declared'};
 const joined=joinedMartyrEvidence([first,tail,declared]);assert.equal(joined.phaseReceiptSha256[1],'declared');assert.equal(joined.connectedSingleRunVerified,false);
 const projected=sanitizeNodeReceipt({format:'m59-martyr-native-return/1',declaredOnly:true,result:{tailOnly:true}},{kind:'martyr-partial-movement'});assert.equal(projected.declaredOnly,true);
});

test('public Ukgoth return preserves fresh destination confirmation and separate-trial scope',()=>{
 const r=sanitizeNodeReceipt({baselineRestored:true,elapsedMs:127883,origin:{room:599,row:27,col:61,x:3944,y:1776,predicted:false},result:{arrived:true,status:'returned',destination:589,position:{room:589,row:21,col:43,x:2784,y:1376,predicted:false}}},{kind:'ukgoth-public-return',receiptSha256:'hash'});
 assert.equal(r.arrived,true);assert.equal(r.freshDestinationPositionMeasured,true);assert.equal(r.final.room,589);assert.deepEqual(r.start.client,{x:62080,y:27392});assert.deepEqual(r.final.client,{x:43520,y:20992});assert(r.scope.includes('Separate from'));assert.equal(r.elapsedMs,127883);
 const unconfirmed=sanitizeNodeReceipt({result:{position:{room:589,predicted:true}}},{kind:'ukgoth-public-return'});assert.equal(unconfirmed.freshDestinationPositionMeasured,false);
});
