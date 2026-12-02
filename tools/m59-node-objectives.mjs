// Source-backed node objectives. Movement, acquisition and outside actions are
// separate claims. CLIENT points use1024units/square; squares are1-based.
import {STONES,stoneKeyed,holdsRequired} from './m59-stones.mjs';
import {nodeBit} from './m59-node-memory.mjs';
import {RoomGeometry} from './m59-roo.mjs';
import {applyCeilingDoors,previewOpenedDoor} from './m59-ceiling-doors.mjs';
const point = (x, y) => ({ kind: 'point', x, y, units: 'client' });
const square = (row, col) => ({ kind: 'square', row, col });
const range = (row, col, within) => ({ kind: 'range', row, col, within });
const details = {
  victoria: { routeStatus: 'quiet-native-connected', approachGoal: point(46320, 12848),
    entry: point(28160, 7680), returnGoal: point(26912, 8176),
    requirements: [], source: '.claude/skills/node-runner/nodes/victoria.md:3-18' },
  sentinel: { routeStatus: 'quiet-native-connected', approachGoal: point(31760, 45088),
    entry: point(43520, 20992), returnGoal: point(112, 43040),
    requirements: ['running declared fall r35c16 -> r38c19', 'enter from room599; return through west exit to579'],
    source: '.claude/skills/node-runner/nodes/sentinel.md:3-23' },
  ancient: { routeStatus: 'quiet-native-connected', approachGoal: point(29952, 52256),
    entry: point(72192, 39424), returnGoal: point(16432, 0),
    requirements: ['three declared running falls', 'third fall uses timed gravity and sliding', 'wire endpoint must retain its shelf'],
    source: '.claude/skills/node-runner/nodes/ancient.md:13-42' },
  badlands: { routeStatus: 'native-connected', approachGoal: point(46080, 64448),
    entry: point(53760, 512), returnGoal: point(54208, 960),
    requirements: ['known strict fine route; ordinary coarse route can stay under the mesa', 'return historically required 64-unit flood cap1500000'],
    source: '.claude/skills/node-runner/nodes/badlands.md:70-79; docs/m59-node-tour.md' },
  cave: { routeStatus: 'quiet-native-connected-experimental-fall', approachGoal: point(53760, 23040),
    entry: point(46592, 57856), returnGoal: square(57, 45),
    requirements: ['inferred running fall r36c46 -> r34c46 remains experimental', 'exit staging must be followed by a separate normal crossing to587'],
    source: '.claude/skills/node-runner/nodes/cave.md:3-26; docs/m59-node-tour.md' },
  peak: { routeStatus: 'quiet-native-entrance-round-trip', approachGoal: square(20, 17),
    entry: point(31232, 50688), upperEntry: point(5824, 24000), returnGoal: square(50, 31),
    requirements: ['two non-uphill running falls verified in two complete quiet native room-local round trips', 'requires the existing declared boarding and upper-stair falls; quiet traversal does not establish town travel, activation or monster tolerance'],
    source: 'docs/m59-vale-peak-node-pathing.md; .claude/skills/node-runner/nodes/peak.md' },
  ice: { routeStatus: 'quiet-native-chamber-round-trip', approachGoal: square(25, 20),
    entry: point(25088, 46592), returnGoal: point(25088, 46592),
    requirements: ['first door sector1: go at r24c10 or inside r24c11; 4.35s animation within10s cycle',
      'prepare conditional route before press; observe actual opening before execution',
      'independent mana gate sector2 requires observed yeti kill, excluding node-caused kill, and opens for2s'],
    source: 'docs/m59-ice-node-pathing.md; tools/m59-node-path-test.mjs' },
  fey: { routeStatus: 'quiet-native-spawn-round-trip', approachGoal: point(29696, 22528),
    entry: point(29184, 512), returnGoal: square(1, 29),
    requirements: ['spawn access does not create the stone', 'eight-room extreme karma alignment; observed karma also changes floors'],
    source: 'docs/m59-vale-peak-node-pathing.md; exact source spawn protocol{x:1920,y:1472}' },
  corpse: { routeStatus: 'quiet-native-conditional-puzzle', approachGoal: range(16, 16, 2),
    entry: point(18944, 23040), returnGoal: square(16, 16),
    requirements: ['already in the Underworld; this objective never requests a death', 'five-brazier unlit-only puzzle',
      '60s central rip; activate within2 squares to bond, then step onto portal separately', 'avoid city/Hell portals during approaches'],
    source: 'docs/m59-underworld-node.md; tools/m59-underworld-node-test.mjs' },
  ukgoth: { routeStatus: 'conditional-unverified-node-route', approachGoal: range(27, 61, 2), entry: null, returnGoal: null,
    requirements: ['Relic of Qor in speaker pack is consumed by saying Qor the Vile', '10s floor door; game hour0 for node existence', 'a road crossing through Ukgoth is not node acquisition'],
    source: 'tools/m59-stones.mjs; .claude/skills/node-runner/nodes/ukgoth.md' },
  martyr: { routeStatus: 'normal-approach-unresolved', approachGoal: range(57, 45, 2), entry: null, returnGoal: null,
    requirements: ['ActivatePortal must place the node', 'normal town approach into room32/47 remains unresolved'],
    source: 'tools/m59-stones.mjs; docs/m59-vale-peak-node-pathing.md' },
  avar: { routeStatus: 'conditional-unverified-node-route', approachGoal: range(34, 52, 2), entry: null, returnGoal: null,
    requirements: ['village node value reaches>=2000 or<=-2000; compatible player karma matters', 'node can disappear on60s timer; confirm the actual object'],
    source: 'tools/m59-stones.mjs; docs/m59-vale-peak-node-pathing.md' },
  mausoleum: { routeStatus: 'guest-only-by-design', approachGoal: range(35, 5, 2), entry: null, returnGoal: null,
    requirements: ['guest demonstration only; broad all-nodes intent cannot make normal-player access available'],
    source: 'tools/m59-stones.mjs: NODE_GUEST; rooms1006/1016' }
};

const external=(id,description)=>({id,external:true,description});
const extra={
 ice:{defaultMode:'approach',returnStart:point(19456,24592),returnGoal:square(46,25),movement:{status:'native-current-quiet-chamber-round-trip',source:'docs/reproductions/mana-node-movement-2026-12-01.json; docs/m59-ice-node-pathing.md'},prerequisites:[external('mana-gate-access','The independent gate opens for2000ms after a non-node Yeti kill, but a confirmed body already in the meld box can activate without crossing it')],access:{kind:'ceiling',sector:2,type:5,closed:380,open:510,windowMs:2000},actions:[{id:'normal-first-door',sector:1,outside:{row:24,col:10},inside:{row:24,col:11}},{id:'yeti-kill',external:true}]},
 fey:{defaultMode:'approach',spawn:{x:1920,y:1472,units:'protocol'},prerequisites:[external('fey-node-present','Eight Fey rooms share one extreme karma alignment; an actual visible node supplies this otherwise hidden fact'),external('matching-player-karma','Opposite-sign Fey activation lashes10damage; neutral0 can meld either but later appearance can strip ownership')],observation:{nodeNames:["kii\'elhai","kii\'dirhai"],alignmentAnimation:{good:{period:150,groups:[1,5]},evil:{period:250,groups:[6,7]}}}},
 corpse:{observation:{nodeNames:['rip in space']},prerequisites:[external('existing-underworld','Already in room1; never request a death'),external('central-rip-present','An existing-body five-brazier puzzle creates the central rip for60000ms')],travelPolicy:'already-in-underworld',entry:{kind:'already-there',room:1},actions:[{id:'underworld-unlit-only-solver'},{id:'activate-rip-before-step'}],exit:{kind:'corpse-rip',trigger:{row:16,col:16},destination:null}},
 ukgoth:{maxJumps:1,start:point(64000,3584),entry:{kind:'ordinary',room:599,landing:point(64000,3584)},returnStart:point(62080,27392),returnGoal:point(1280,71696),returnController:'ukgoth-node-return',returnStatus:'native-public-wrapper-fresh-destination589-confirmed',exit:{kind:'edge',trigger:{row:71,col:2},destination:589},movement:{status:'native-current-stage-timed-approach-and-outlet-crossing',source:'docs/reproductions/mana-node-movement-2026-12-01.json'},spawn:{x:3944,y:1776,units:'protocol'},access:{kind:'floor',sector:1,type:4,closed:440,open:340,speed:16,windowMs:10000},prerequisites:[external('relic-in-pack','Scepter in speaker pack is consumed by exact words Qor the Vile'),external('hour-zero-node','Actual node appears athour0; disappears athour1')],observation:{nodeNames:['the Heart of Zjiria']},actions:[{id:'say-Qor-the-Vile',consumes:'relic of Qor',requiresPurpose:'prepare'}]},
 martyr:{maxJumps:1,maxReturnJumps:1,returnController:'martyr-node-return',start:point(61952,27136),entry:{kind:'portal',room:599,portalName:'portal',trigger:{row:25,col:61},destination:47,landing:square(27,61),landingMayVaryWithin:3},returnGoal:square(25,61),returnStart:point(45568,57856),returnStatus:'native-segments-exact-join;connected-run-not-verified',spawn:{x:2912,y:3680,units:'protocol'},
  exit:{kind:'portal',portalName:'portal',trigger:{row:25,col:61},destination:37,nominalLanding:square(5,4)},
  movement:{status:'native-portal-approach-wrap-and-return-split-sections',source:'docs/reproductions/mana-node-movement-2026-12-01.json; experiments/check/conditional-node-geometry.json; kod/object/active/holder/room/monsroom/i9.kod:228-350; objroom/canyon2.kod:89-125'},
  prerequisites:[external('martyr-portal-present','With pbPuzzle, five token classes must be on ground in Ukgothr25..29,c59..63; cast Martyrs Battleground, or Truce when PK is disabled')],actions:[{id:'five-token-placement-and-spell',external:true},{id:'observed-portal-entry'}]},
 avar:{start:point(512,15872),entry:{kind:'ordinary',room:2154,landing:point(512,15872)},returnGoal:point(512,15872),returnStart:point(52224,34560),movement:{status:'native-current-quiet-entry-return',source:'docs/reproductions/mana-node-movement-2026-12-01.json; experiments/check/conditional-node-geometry.json; kod/object/active/holder/room/monsroom/kcforest/ke4.kod'},spawn:{x:3328,y:2224,units:'protocol'},exit:{kind:'edge',destination:2144,nominalLanding:square(33,65)},
  prerequisites:[external('avar-node-present','NodeChange>=2000 or<=-2000, including equality, creates a node for60000ms; FirstUserEntered resets the value'),external('matching-player-karma','Good node rejects negative player karma; evil rejects positive; neutral0 passes both')],observation:{alignmentAnimation:{good:{period:150,groups:[1,5]},evil:{period:250,groups:[6,7]}}},actions:[{id:'food-offerings-or-faction-combat',external:true}]},
 mausoleum:{guestOnly:true,travelPolicy:'guest-only',entry:{kind:'guest',room:1006},spawn:{x:320,y:2240,units:'protocol'},prerequisites:[external('guest-character','Guest demonstration is not normal-player acquisition'),external('guest-column-ready','The guest/newbie variant and final chamber monster/column state matter')]},
 peak:{returnStart:point(16768,19840),maxJumps:2,movement:{status:'native-current-quiet-room-round-trip',currentRouteProof:'offline-native-walk-and-wire-round-trip-proved',source:'docs/reproductions/mana-node-movement-2026-12-01.json; docs/reproductions/peak-falls-2026-11-12.json'},actions:[{id:'declared-running-falls'}]},
 cave:{maxJumps:1,entry:{kind:'region-trigger',room:587,trigger:{row:16,col:4},destination:27,landing:point(46592,57856)},exit:{kind:'ordinary',destination:587}},
 sentinel:{maxJumps:1},ancient:{maxJumps:4}
};
export function nodeObjectives(){
 return Object.entries(STONES).map(([key,s])=>{
  const d=structuredClone(details[key]),x=structuredClone(extra[key]??{}),start=d.entry;
  return {key,room:s.room,rooms:[...(s.rooms??[s.room])],node:s.node,bit:nodeBit(key),target:{row:s.row,col:s.col,range:2},
   defaultMode:'meld',guestOnly:false,travelPolicy:'ordinary',maxJumps:0,prerequisites:[],actions:[],
   approachGoal:d.approachGoal,start,returnGoal:d.returnGoal,upperEntry:d.upperEntry,
   entry:{kind:'ordinary',room:s.room,landing:start},movement:{status:d.routeStatus,source:d.source},...x};
 });
}
export function nodeObjective(name){
 const named=stoneKeyed(name),numeric=Number(name);
 return nodeObjectives().find(o=>o.key===named?.key||Number.isInteger(numeric)&&o.rooms.includes(numeric))??null;
}
// State must come from the current native session. prepare is checked before a
// consumable/portal entry; meld is checked again at the observed body endpoint.
// Door/time restrictions are access conditions: TryActivate itself checks node
// existence/state, same room and the+/-2 box, not whether a door closed behind us.
export function nodeObjectiveGate(name,state={},options={}){
 const o=nodeObjective(name),purpose=options.purpose??options.mode??'meld',now=options.now??Date.now(),missing=[];
 if(!o)return{ok:false,reason:'unknown_node',missing:['known-node'],objective:null};
 if(!['approach','prepare','meld'].includes(purpose))throw TypeError('unknown node objective purpose');
 if(o.guestOnly&&state.guest!==true)missing.push('guest-character');
 if(o.key==='corpse'&&state.alreadyInUnderworld!==true)missing.push('existing-underworld');
 if(purpose==='meld'&&state.nodeDead===true)missing.push('live-node');
 if(purpose==='meld'&&['fey','avar'].includes(o.key)){
  if(!Number.isFinite(state.playerKarma)||!['good','evil'].includes(state.nodeAlignment))missing.push('matching-player-karma-unobserved');
  else if(state.nodeAlignment==='good'&&state.playerKarma<0||state.nodeAlignment==='evil'&&state.playerKarma>0)missing.push('matching-player-karma');
 }
 if(purpose!=='approach'){
  const inside=purpose==='meld'&&state.inMeldBox===true&&state.nodeObserved===true;
  if(o.key==='ukgoth'&&!inside){
   if(state.gameHour!==0)missing.push('hour-zero-node');
   if(state.nodeObserved!==true)missing.push('node-observed');
   if(purpose==='prepare'&&state.hasRelic!==true&&!holdsRequired(STONES.ukgoth,state.inventory))missing.push('relic-in-pack');
   if(purpose==='meld'){
    const h=state.sectorHeights?.get?.(1)??state.sectorHeights?.[1],age=now-state.relicDoorOpenedAt;
    if(h?.type!==4||h.height!==340||!Number.isFinite(age)||age<0||age>=10000)missing.push('relic-floor-window');
   }
  }else if(o.key==='martyr'&&purpose==='prepare'){
   if(state.portalObserved!==true)missing.push('martyr-portal-present');
  }else if(o.key==='ice'){
   if(purpose==='meld'&&!inside){
    const h=state.sectorHeights?.get?.(2)??state.sectorHeights?.[2],age=now-(state.manaGateOpenedAt??state.yetiKilledAt);
    if(h?.type!==5||h.height!==510||!Number.isFinite(age)||age<0||age>=2000||state.yetiKilledByNode===true)missing.push('fresh-mana-gate');
   }
   if(purpose==='meld'&&state.nodeObserved!==true)missing.push('node-observed');
  }else if(o.key==='corpse'){
   if(purpose==='meld'&&state.centralRipObserved!==true&&state.ripObserved!==true)missing.push('central-rip-present');
   if(purpose==='meld'&&state.ripAppearedAt!=null){const age=now-state.ripAppearedAt;if(!Number.isFinite(age)||age<0||age>=60000)missing.push('central-rip-window');}
  }else if(purpose==='meld'&&state.nodeObserved!==true)missing.push('node-observed');
 }
 return{ok:missing.length===0,reason:missing[0]??(purpose==='approach'?'location_only':'prerequisites_only'),missing,objective:o.key};
}
export function objectiveEndpointMatches(goal,p){
 if(![p?.x,p?.y].every(Number.isFinite))return false;
 if(goal.kind==='point')return Math.hypot(goal.x-p.x,goal.y-p.y)<=.05;
 const row=Math.floor(p.y/1024)+1,col=Math.floor(p.x/1024)+1,r=goal.kind==='range'?goal.within:0;
 return Math.abs(row-goal.row)<=r&&Math.abs(col-goal.col)<=r;
}
export function iceObjectiveGeometry(map,{yetiOpen=false,manaOpen=false,previewYeti=false}={}){
 const geometry=RoomGeometry.fromJSON(map.rooms[750].roo);geometry.roomNum=750;
 const observed=new Map([[1,{type:5,height:yetiOpen?448:380}],[2,{type:5,height:manaOpen?510:380}]]);
 const applied=applyCeilingDoors(map,750,observed,null,{geometryOf:()=>geometry});
 if(!applied)throw Error('ice_observed_door_state_unavailable');
 if(!previewYeti)return{geometry,observed,state:applied.state,conditional:false};
 const preview=previewOpenedDoor(map,750,1,{observed});
 if(!preview)throw Error('ice_first_door_preview_unavailable');
 return{...preview,observed,closedGeometry:geometry};
}
export function nodeAcceptanceCases(){
 const out=[];
 for(const o of nodeObjectives()){
  out.push({id:o.key+'-approach',node:o.key,room:o.room,from:o.start,goal:o.approachGoal,maxJumps:o.maxJumps,
   expectation:o.key==='ice'?'controller-sequence':o.start?'route-requires-current-proof':'requires-native-entry',controller:o.key==='ice'?'ice-node-route':undefined,state:['martyr','ukgoth'].includes(o.key)?'floor1-open':undefined,source:o.movement.source});
  const from=o.returnStart??(o.approachGoal.kind==='point'?o.approachGoal:null);
  if(o.returnGoal)out.push({id:o.key+'-return',node:o.key,room:o.room,from,goal:o.returnGoal,maxJumps:o.maxReturnJumps??0,
   expectation:o.key==='ice'||o.returnController?'controller-sequence':o.returnStatus==='unresolved-native-search'?'unresolved':from?'route-requires-current-proof':'requires-measured-start',controller:o.key==='ice'?'ice-node-route':o.returnController,state:['martyr','ukgoth'].includes(o.key)?'floor1-open':undefined,source:o.movement.source});
 }
 out.push(
  {id:'ice-both-closed-trigger',node:'ice',room:750,from:point(25088,46592),goal:square(24,10),state:'closed',expectation:'route',railLabel:'door-approach'},
  {id:'ice-first-only-chamber',node:'ice',room:750,from:point(9216,23568),goal:square(25,20),state:'preview-first-only',expectation:'route',conditional:true,railLabel:'node-approach'},
  {id:'ice-chamber-inside-trigger',node:'ice',room:750,from:point(19456,24592),goal:square(24,11),state:'closed',expectation:'route',railLabel:'return-door'},
  {id:'ice-open-first-door-return',node:'ice',room:750,from:point(10688,23584),goal:square(46,25),state:'preview-first-only',expectation:'route',conditional:true,railLabel:'return'},
  {id:'ice-chamber-closed-outside',node:'ice',room:750,from:square(25,20),goal:square(24,10),state:'closed',expectation:'blocked'},
  {id:'ice-closed-gate-activation-range',node:'ice',room:750,from:square(25,20),goal:square(25,21),state:'closed',expectation:'route'},
  {id:'ice-closed-mana-ring',node:'ice',room:750,from:square(25,20),goal:square(25,22),state:'closed',expectation:'blocked'},
  {id:'ice-observed-open-mana-ring',node:'ice',room:750,from:square(25,20),goal:square(25,22),state:'mana-open',expectation:'route',conditional:true});
 return out;
}
