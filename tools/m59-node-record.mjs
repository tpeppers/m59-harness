#!/usr/bin/env node
// Records every mana-node meld the server announces, at the one place that hears all of them.
//
// WHY HERE AND NOT IN THE ERRANDS. Five tools meld a node (node-tour, mana-node, the ice and
// Underworld routes, m59-mananode) and only some wrote node memory, while a meld typed by hand
// or made from the DebugClient wrote nothing at all. Every one of them arrives on the same wire,
// as one of the sentences in MELD_MARKERS (m59-nodecheck.mjs), on the connection the keeper
// holds. So Session.joinOnce's event chain calls recordMeldMessage for every message, and the
// errand that caused the meld does not matter.
//
// WHICH NODE comes from the room, never from the sentence: the sentences do not name the stone.
// There is one stone per room and a meld needs the 5x5 box around it, so the map's own room
// number (world.room.num, never an object id) settles it.
//
// IT MUST NEVER COST THE KEEPER ANYTHING. Writing is fire-and-forget, every error is swallowed
// (reported through onError at most), and a stale .lock simply loses that one write.
// M59_NODE_RECORD=0 turns it off.
import {STONES} from './m59-stones.mjs';
import {meldVerdict} from './m59-nodecheck.mjs';
import {updateNodeMemory,nodeBit} from './m59-node-memory.mjs';

// The operator's seven basic nodes, in the order the board shows them. Mask 0x13F.
export const BASIC_NODES=Object.freeze(['ukgoth','peak','sentinel','ancient','victoria','cave','badlands']);
export const BASIC_MASK=BASIC_NODES.reduce((m,k)=>m|nodeBit(k),0);

export const STONE_BY_ROOM=Object.freeze(Object.fromEntries(Object.entries(STONES)
  .flatMap(([key,s])=>[...new Set([s.room,...(s.rooms??[])])].map(room=>[room,key]))));

/** Pure: {node, status, verdict} for a meld sentence heard in a stone's room, else null. */
export function meldObservation({text,room}){
  const node=STONE_BY_ROOM[Number(room)];
  if(!node||!text)return null;
  const {verdict}=meldVerdict(text);
  if(verdict!=='melded'&&verdict!=='already')return null;
  return {node,status:verdict,verdict};
}

const disabled=()=>process.env.M59_NODE_RECORD==='0';

/**
 * Record one server message if it is a meld. Returns a promise that NEVER rejects: the
 * updated memory, or null when the message was not a meld (or the write failed).
 */
export function recordMeldMessage(input,{dir,update=updateNodeMemory,onError}={}){
  try{
    const {server,character,text,room,at}=input??{};
    if(disabled())return Promise.resolve(null);
    const obs=meldObservation({text,room});
    if(!obs||!server||!character)return Promise.resolve(null);
    const when=new Date(Number.isFinite(Number(at))&&at!=null?Number(at):Date.now()).toISOString();
    const event={kind:'observe',node:obs.node,status:obs.status,at:when,
      evidence:`server message (${obs.status}) heard in room ${Number(room)}`};
    return Promise.resolve().then(()=>update({server,character},event,dir?{dir}:{}))
      .catch(e=>{try{onError?.(e,event);}catch{}return null;});
  }catch(e){try{onError?.(e);}catch{}return Promise.resolve(null);}
}
