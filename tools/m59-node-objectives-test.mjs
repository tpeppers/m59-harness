// Pure source/goal/control acceptance; no server or runtime scene mutation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {STONES} from './m59-stones.mjs';
import {CIRCUIT_NODES} from './m59-node-circuit.mjs';
import {nodeObjectives,nodeObjective,nodeObjectiveGate,objectiveEndpointMatches,nodeAcceptanceCases,iceObjectiveGeometry} from './m59-node-objectives.mjs';
const gate=(key,state,purpose='meld',now=100000)=>nodeObjectiveGate(key,state,{purpose,now});
test('all thirteen source nodes retain exact bits, goals and explicit movement evidence',()=>{
 const all=nodeObjectives();assert.equal(all.length,13);assert.equal(new Set(all.map(o=>o.key)).size,13);
 assert.equal(all.reduce((n,o)=>n|o.bit,0),8191);
 for(const o of all){assert.equal(o.node,STONES[o.key].node);assert.equal(o.target.row,STONES[o.key].row);assert.equal(o.target.col,STONES[o.key].col);assert.equal(o.target.range,2);assert(o.movement.source);assert(o.entry.kind);assert(Array.isArray(o.prerequisites));}
 assert.deepEqual(CIRCUIT_NODES,['victoria','sentinel','ancient','badlands','cave']);
});
test('aliases and every source instance resolve without sharing mutable catalog state',()=>{
 assert.equal(nodeObjective('seafarer').key,'peak');assert.equal(nodeObjective(1016).key,'mausoleum');assert.equal(nodeObjective('unknown'),null);
 const a=nodeObjective('ice');a.entry.room=1;a.prerequisites[0].description='bad';assert.equal(nodeObjective('ice').entry.room,750);assert.notEqual(nodeObjective('ice').prerequisites[0].description,'bad');
});
test('source portal entrance and return are separate from a proved room-local path',()=>{
 const m=nodeObjective('martyr');assert.equal(m.entry.room,599);assert.equal(m.entry.destination,47);assert.deepEqual(m.entry.trigger,{row:25,col:61});assert.equal(m.entry.landingMayVaryWithin,3);assert.equal(m.exit.destination,37);assert(m.returnStatus.includes('connected-run-not-verified'));
 assert.deepEqual(nodeObjective('avar').spawn,{x:3328,y:2224,units:'protocol'});assert.deepEqual(nodeObjective('ukgoth').spawn,{x:3944,y:1776,units:'protocol'});
  const u=nodeObjective('ukgoth');assert.deepEqual(u.returnGoal,{kind:'point',x:1280,y:71696,units:'client'});assert.equal(u.exit.destination,589);assert.equal(u.returnController,'ukgoth-node-return');
});
test('all-node intent cannot cross the guest or existing-body boundary',()=>{
 for(const purpose of ['approach','prepare','meld']){assert.equal(gate('mausoleum',{getAll:true,nodeObserved:true,inMeldBox:true},purpose).ok,false);assert.equal(gate('corpse',{getAll:true,nodeObserved:true,inMeldBox:true},purpose).ok,false);}
 assert.equal(gate('mausoleum',{guest:true},'approach').ok,true);assert.equal(gate('corpse',{alreadyInUnderworld:true},'approach').ok,true);
});
test('actual ordinary meld still requires a current live node, not a location-only success',()=>{
 assert.equal(gate('victoria',{}).ok,false);assert.equal(gate('victoria',{nodeObserved:true}).ok,true);assert.equal(gate('victoria',{nodeObserved:true,nodeDead:true}).ok,false);assert.equal(gate('victoria',{},'approach').ok,true);
});
test('Ukgoth consumable preparation requires current pack, clock and actual node',()=>{
 const s={hasRelic:true,gameHour:0,nodeObserved:true};assert.equal(gate('ukgoth',s,'prepare').ok,true);
 for(const bad of [{hasRelic:false},{gameHour:1},{nodeObserved:false}])assert.equal(gate('ukgoth',{...s,...bad},'prepare').ok,false);
 assert.equal(gate('ukgoth',{gameHour:0,nodeObserved:true,inventory:[{name:'a Relic of Qor'}]},'prepare').ok,true);
});
test('Ukgoth observed access window is independent from relic possession after consumption',()=>{
 const s={gameHour:0,nodeObserved:true,sectorHeights:new Map([[1,{type:4,height:340}]]),relicDoorOpenedAt:99000};assert.equal(gate('ukgoth',s).ok,true);
 assert.equal(gate('ukgoth',{...s,relicDoorOpenedAt:90000}).ok,false);assert.equal(gate('ukgoth',{...s,sectorHeights:new Map([[1,{type:5,height:340}]])}).ok,false);
 assert.equal(gate('ukgoth',{nodeObserved:true,inMeldBox:true}).ok,true,'a closed door behind a confirmed body is not an activation prerequisite');
});
test('Martyr preparation requires the real external portal and meld requires the actual node',()=>{
 assert.equal(gate('martyr',{},'prepare').ok,false);assert.equal(gate('martyr',{portalObserved:true},'prepare').ok,true);assert.equal(gate('martyr',{portalObserved:true}).ok,false);assert.equal(gate('martyr',{nodeObserved:true}).ok,true);
});
test('Fey and Avar never guess player alignment or use node names as karma',()=>{
 for(const key of ['fey','avar']){assert.equal(gate(key,{nodeObserved:true}).ok,false);for(const nodeAlignment of ['good','evil']){assert.equal(gate(key,{nodeObserved:true,nodeAlignment,playerKarma:0}).ok,true);assert.equal(gate(key,{nodeObserved:true,nodeAlignment,playerKarma:nodeAlignment==='good'?1:-1}).ok,true);assert.equal(gate(key,{nodeObserved:true,inMeldBox:true,nodeAlignment,playerKarma:nodeAlignment==='good'?-1:1}).ok,false);}}
 assert(nodeObjective('avar').prerequisites[0].description.includes('>=2000'));assert(nodeObjective('avar').prerequisites[0].description.includes('<=-2000'));
});
test('Ice actual observed gate has an independent strict two-second access window',()=>{
 const s={nodeObserved:true,sectorHeights:new Map([[2,{type:5,height:510}]]),manaGateOpenedAt:99000};assert.equal(gate('ice',s).ok,true);
 for(const change of [{manaGateOpenedAt:98000},{manaGateOpenedAt:100001},{yetiKilledByNode:true},{sectorHeights:new Map([[1,{type:5,height:448}],[2,{type:5,height:380}]])}])assert.equal(gate('ice',{...s,...change}).ok,false);
 assert.equal(gate('ice',{nodeObserved:true,inMeldBox:true}).ok,true);assert.equal(gate('ice',{},'approach').ok,true);
});
test('Underworld central rip is a distinct observed timed object, not an ordinary stone',()=>{
 const s={alreadyInUnderworld:true,centralRipObserved:true,ripAppearedAt:99000};assert.equal(gate('corpse',s).ok,true);assert.equal(gate('corpse',{...s,ripAppearedAt:40000}).ok,false);assert.equal(gate('corpse',{alreadyInUnderworld:true,nodeObserved:true}).ok,false);
});
test('every node has an honest acceptance row, and unresolved returns do not become successes',()=>{
 const cases=nodeAcceptanceCases();assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);for(const o of nodeObjectives())assert(cases.some(c=>c.node===o.key));
 assert.equal(cases.find(c=>c.id==='martyr-return').maxJumps,1);assert.equal(cases.find(c=>c.id==='martyr-return').expectation,'controller-sequence');assert.equal(cases.find(c=>c.id==='martyr-return').controller,'martyr-node-return');assert.equal(cases.find(c=>c.id==='ukgoth-approach').expectation,'route-requires-current-proof');assert.equal(cases.find(c=>c.id==='ukgoth-approach').state,'floor1-open');assert.equal(nodeObjective('ukgoth').maxJumps,1);assert.equal(nodeObjective('martyr').maxJumps,1);assert.equal(cases.find(c=>c.id==='peak-approach').maxJumps,2);assert(cases.some(c=>c.id==='peak-return'));
  assert.equal(cases.find(c=>c.id==='ukgoth-return').expectation,'controller-sequence');assert.equal(cases.find(c=>c.id==='ukgoth-return').controller,'ukgoth-node-return');
});
test('point, square and per-axis range goals preserve their own endpoint semantics',()=>{
 assert(objectiveEndpointMatches({kind:'point',x:100,y:200},{x:100,y:200}));assert(!objectiveEndpointMatches({kind:'point',x:100,y:200},{x:101,y:200}));assert(objectiveEndpointMatches({kind:'range',row:25,col:23,within:2},{x:20992,y:25088}));assert(!objectiveEndpointMatches({kind:'range',row:25,col:23,within:2},{x:19968,y:25088}));
});
test('both Ice gates are explicitly closed; first-door preview cannot open the mana ring',()=>{
 const map=JSON.parse(readFileSync(new URL('../substrate/m59-map.json',import.meta.url))),closed=iceObjectiveGeometry(map),preview=iceObjectiveGeometry(map,{previewYeti:true}),open=iceObjectiveGeometry(map,{manaOpen:true});
 assert.equal(closed.state,'380,380');assert.equal(preview.state,'448,380');assert.equal(preview.observed.get(2).height,380);assert.equal(preview.closedGeometry.sectors[171].ceilingHeight,6080);
 const trace=(g,col)=>{const a=g.standPoint(25,20),b=g.standPoint(25,col);return g.traceFineMoveClient(a.x,a.y,b.x,b.y,{slide:false}).arrived;};
 assert(trace(closed.geometry,21),'closed-gate legal footing already lies in the activation box');assert(!trace(closed.geometry,22));assert(!trace(preview.geometry,22));assert(trace(open.geometry,22));assert(!trace(open.geometry,23),'the raised pedestal center is not required for activation');
});
