import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadMap} from './m59-map.mjs';
import {auditConditionalNodeGeometry,CONDITIONAL_NODE_GEOMETRY_CASES} from './m59-conditional-node-audit.mjs';
import {conditionalNodeCandidatePlan} from './m59-conditional-node-plan.mjs';

const map=loadMap();
test('source nominal Martyr and Avar arrivals have native-proved integer-wire approaches',()=>{
 const cases=CONDITIONAL_NODE_GEOMETRY_CASES.filter(c=>['martyr-portal-to-node','avar-entry-to-node'].includes(c.id));
 const report=auditConditionalNodeGeometry({map,cases});
 assert.equal(report.results.length,2);
 for(const r of report.results){assert.equal(r.found,true,r.id);assert.ok(r.maxGap<=128);
  assert.ok(r.waypoints.every(p=>p.x%16===0&&p.y%16===0));}
});
test('Ukgoth closed east arrival misses the whole activation box on this bounded lattice',()=>{
 const c=CONDITIONAL_NODE_GEOMETRY_CASES.find(c=>c.id==='ukgoth-east-entry-440');
 const r=auditConditionalNodeGeometry({map,cases:[c]}).results[0];
 assert.equal(r.found,false);assert.equal(r.goalPoints,0);assert.equal(r.componentComplete,true);
 assert.equal(r.status,'not-found-on-bounded-lattice');
});
test('Ukgoth research fall stays undeclared and isolates a short timed floor crossing',()=>{
 const p=conditionalNodeCandidatePlan({map});
 assert.equal(p.format,'m59-typed-candidate-plan/1');assert.equal(p.legs[1].declared,false);
 assert.equal(p.legs[1].model_proof.model_proved,true);
 assert.equal(p.gate_choreography.closedBeforeProved,true);assert.equal(p.gate_choreography.closedAfterProved,true);
 assert.ok(p.gate_choreography.windowDistanceClient<2048);
 assert.equal(p.gate_choreography.frozenHeightChecks.find(h=>h.height===355).proved,false);
 assert.equal(p.gate_choreography.frozenHeightChecks.find(h=>h.height===354).proved,true);
 assert.throws(()=>conditionalNodeCandidatePlan({map,from:{x:64001,y:3584}}),/integer wire/);
});
