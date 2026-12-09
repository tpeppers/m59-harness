#!/usr/bin/env node
// Import recorded melds from old receipts into node memory. DRY BY DEFAULT; --write applies.
//
//   node tools/m59-node-backfill.mjs                       what it WOULD add, changes nothing
//   node tools/m59-node-backfill.mjs --server <prod-server>:5959 --write
//   node tools/m59-node-backfill.mjs --as t4=Waldorf       name a character for agent-only receipts
//
// Sources, under --substrate (default this checkout's substrate/):
//   node-tours/ and node-campaign/ (recursive)  m59-node-tour/1 rows with status melded/already;
//                                               they carry character and game_server themselves.
//                                               m59-node-acquisition/1 receipts carry only an
//                                               AGENT, so they are used only with a character in
//                                               the receipt or an explicit --as agent=Character
//                                               (an agent id is reused when a character is
//                                               rerolled — hk2 was Marco Polo, is now Zheng He).
//   mananodes/<agent>.json                     the September hand-written records; each names its
//                                               character, but no server, so --server is needed.
// Existing node memory is the store itself and is never rewritten: a candidate is skipped when
// the character's memory already holds an observation of that node at the same time or later,
// or a history entry with the same evidence. Running it twice adds nothing the second time.
import {readdirSync,readFileSync,statSync,existsSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {STONES} from './m59-stones.mjs';
import {meldVerdict} from './m59-nodecheck.mjs';
import {readNodeMemory,updateNodeMemory,nodeBit,NODE_BITS} from './m59-node-memory.mjs';

const OK=new Set(['melded','already']);
const keyForNodeName=name=>{
  const n=String(name??'').trim().split(/\s/)[0];
  return Object.entries(STONES).find(([k,s])=>s.node===n||k===String(name))?.[0]??(NODE_BITS[n]?n:null);
};
const iso=at=>{const t=typeof at==='number'?at:Date.parse(at);return Number.isFinite(t)?new Date(t).toISOString():null;};

function* jsonFiles(dir){
  if(!existsSync(dir))return;
  for(const f of readdirSync(dir)){const p=join(dir,f);let s;try{s=statSync(p);}catch{continue;}
    if(s.isDirectory())yield* jsonFiles(p);else if(f.endsWith('.json'))yield p;}
}
const readJson=p=>{try{return JSON.parse(readFileSync(p,'utf8'));}catch{return null;}};

/** Every candidate observation in the substrate, plus why the rest were skipped. Pure read. */
export function collectCandidates({substrate,server=null,as={}}={}){
  const out=[],skipped=[],rel=p=>relative(substrate,p).replace(/\\/g,'/');
  for(const sub of ['node-tours','node-campaign'])for(const p of jsonFiles(join(substrate,sub))){
    const j=readJson(p);if(!j?.format)continue;
    if(j.format==='m59-node-tour/1'){
      const srv=j.game_server?.host?`${j.game_server.host}:${j.game_server.port??5959}`:server;
      for(const n of j.nodes??[]){
        if(!OK.has(n?.status)||!nodeBit(n.stone))continue;
        if(!j.character||!srv){skipped.push({evidence:rel(p),why:'tour row without character or server'});continue;}
        const heard=(n.observation?.events??[]).find(e=>e.kind==='message'&&OK.has(meldVerdict(e.text).verdict));
        out.push({server:srv,character:j.character,node:n.stone,status:n.status,at:iso(heard?.at)??iso(j.at),evidence:rel(p)});
      }
    }else if(j.format==='m59-node-acquisition/1'){
      const status=j.status??j.result?.status,node=j.node??j.result?.node;
      if(!OK.has(status)||!nodeBit(node))continue;
      const character=j.character??as[j.agent],srv=j.server??(j.game_server?.host?`${j.game_server.host}:${j.game_server.port??5959}`:server);
      if(!character||!srv){skipped.push({evidence:rel(p),why:`acquisition receipt names only agent ${j.agent}; pass --as ${j.agent}=<character as of ${j.at}>${srv?'':' and --server'}`});continue;}
      out.push({server:srv,character,node,status,at:iso(j.at),evidence:rel(p)});
    }
  }
  for(const p of jsonFiles(join(substrate,'mananodes'))){
    const j=readJson(p);if(!j||!Array.isArray(j.melded))continue;
    for(const m of j.melded){
      const node=keyForNodeName(m.node);if(!node||!nodeBit(node))continue;
      if(!j.character||!server){skipped.push({evidence:rel(p),why:j.character?'legacy record has no server; pass --server host:port':'legacy record names no character'});continue;}
      out.push({server,character:j.character,node,status:'melded',at:iso(m.at),evidence:rel(p)});
    }
  }
  return {candidates:out.filter(c=>c.at),skipped:[...skipped,...out.filter(c=>!c.at).map(c=>({evidence:c.evidence,why:'no usable timestamp'}))]};
}

/** Decide add/skip against node memory; with write:true, apply the adds. Idempotent. */
export async function backfill({substrate,server=null,as={},dir,write=false,read=readNodeMemory,update=updateNodeMemory}={}){
  const {candidates,skipped}=collectCandidates({substrate,server,as});
  candidates.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const opts=dir?{dir}:{},memo=new Map(),plan=[];
  for(const c of candidates){
    const who={server:c.server,character:c.character},k=JSON.stringify(who).toLowerCase(),bit=nodeBit(c.node);
    if(!memo.has(k))memo.set(k,await read(who,opts));
    const m=memo.get(k),obs=m.observations?.[bit];
    let why=null;
    if(obs&&Date.parse(obs.at)>=Date.parse(c.at))why=`already recorded (${obs.status} at ${obs.at})`;
    else if((m.history??[]).some(h=>h.kind==='observe'&&nodeBit(h.node)===bit&&h.evidence===c.evidence))why='this evidence is already in history';
    if(why){plan.push({...c,action:'skip',why});continue;}
    plan.push({...c,action:write?'added':'would add'});
    if(write)memo.set(k,await update(who,{kind:'observe',node:c.node,status:c.status,at:c.at,evidence:c.evidence},opts));
    else{m.observations={...m.observations,[bit]:{at:c.at,status:c.status,evidence:c.evidence}};}
  }
  return {write,plan,skipped};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const argv=process.argv.slice(2),a={as:{}};
  for(let i=0;i<argv.length;i++){const k=argv[i];
    if(k==='--write')a.write=true;else if(k==='--json')a.json=true;
    else if(k==='--as'){const [ag,...ch]=String(argv[++i]).split('=');a.as[ag]=ch.join('=');}
    else if(k==='--server'||k==='--substrate'||k==='--dir')a[k.slice(2)]=argv[++i];
    else{console.error('Usage: m59-node-backfill.mjs [--write] [--server host:port] [--as agent=Character]... [--substrate dir] [--dir node-memory-dir] [--json]');process.exit(2);}}
  const substrate=resolve(a.substrate??fileURLToPath(new URL('../substrate/',import.meta.url)));
  const r=await backfill({substrate,server:a.server??null,as:a.as,dir:a.dir,write:!!a.write});
  if(a.json)console.log(JSON.stringify(r,null,2));
  else{
    for(const p of r.plan)console.log(`${p.action.padEnd(9)} ${p.character} ${p.node} ${p.status} ${p.at}  ${p.evidence}${p.why?'  ('+p.why+')':''}`);
    for(const s of r.skipped)console.log(`unusable  ${s.evidence}  (${s.why})`);
    const adds=r.plan.filter(p=>p.action!=='skip').length;
    console.log(`\n${adds} ${r.write?'added':'to add'}, ${r.plan.length-adds} already recorded, ${r.skipped.length} unusable.${r.write||!adds?'':' Dry run: pass --write to apply.'}`);
  }
}
