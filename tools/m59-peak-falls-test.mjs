import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';
import{loadFallJumps,traversable}from'./m59-falljump.mjs';import{proveDeclaredJump}from'./m59-declared-jump.mjs';
const map=JSON.parse(readFileSync(new URL('../substrate/m59-map.json',import.meta.url))),jumps=loadFallJumps().jumps.filter(j=>j.room===515);
test('Peak restores only the two historically native-proved non-uphill declarations',()=>{
 assert.equal(jumps.length,2);assert.deepEqual(jumps.map(j=>j.from_fine),[{x:9600,y:21712},{x:7952,y:25584}]);assert.deepEqual(jumps.map(j=>j.to_fine),[{x:7264,y:24224},{x:10128,y:23408}]);
 for(const j of jumps){assert.equal(traversable(j,{running:false}).ok,false);assert.equal(traversable(j,{running:true}).ok,true);assert(j.observed_by.includes('quiet'));}
});
test('current native timed motion proves both exact wire endpoints and independent floors',()=>{
 const expected=[[8896,8064],[11136,10080]];for(const[i,j]of jumps.entries()){const p=proveDeclaredJump(map.rooms[515],j);assert.equal(p.proved,true,p.reason);assert.deepEqual([p.proof.from_floor_client,p.proof.to_floor_client],expected[i]);assert.deepEqual(p.proof.from_wire.client,j.from_fine);assert.deepEqual(p.proof.to_wire.client,j.to_fine);}
});
test('preserved public evidence contains four complete quiet trials, no acquisition claim',()=>{
 const r=JSON.parse(readFileSync(new URL('../docs/reproductions/peak-falls-2026-11-12.json',import.meta.url)));assert.equal(r.trials.length,2);assert(r.scope.includes('Historical'));assert(r.scope.includes('reverted'));
 for(const t of r.trials){assert.equal(t.runs.length,2);assert(t.complete&&t.quiet&&t.baselineRestored);for(const run of t.runs){assert(run.arrived&&run.baselineRestored);for(const e of run.events.filter(e=>e.kind==='fall_landing')){assert.equal(e.landing.distance,0);assert.equal(e.landing.floor,e.landing.wantedFloor);}}}
});
