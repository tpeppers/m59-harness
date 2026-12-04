// /nodes — which mana nodes each fleet character is RECORDED as having melded.
//
// A pure read of node memory (m59-node-memory.mjs): no packet, no keeper. Three states stay
// apart, because a blank is not a "no": MELDED (the bit is in the mask), ABSENT (we know it is
// not: in known_mask, not in mask), and UNKNOWN (nothing recorded either way). Most of the
// fleet's nodes are unknown — every meld before the recording hook (m59-node-record.mjs) was
// heard only by whoever happened to be watching.
//
// Columns: the operator's seven basic nodes first (BASIC_NODES), then every other KOD stone.
// A character over 65 max HP still missing a basic node is flagged — the standing order is that
// every such character holds all seven.
import {stat} from 'node:fs/promises';
import {STONES} from './m59-stones.mjs';
import {readNodeMemory,memoryPath,nodeBit} from './m59-node-memory.mjs';
import {BASIC_NODES} from './m59-node-record.mjs';
import {NAV,STYLE,esc,heroLink} from './m59-page-chrome.mjs';

export const HP_GOAL=65;
const SHORT={ukgoth:'Ukgoth',peak:"Seafarer's Peak",sentinel:'USOS',ancient:'Ancient',victoria:'Castle Victoria',
  cave:'Icky Cave',badlands:'Badlands',corpse:'Underworld',ice:'Ice Caves',fey:'Fey',martyr:"Martyr's",avar:'Avar',
  mausoleum:'Mausoleum'};
export const NODE_COLUMNS=Object.freeze([...BASIC_NODES,...Object.keys(STONES).filter(k=>!BASIC_NODES.includes(k))]
  .filter(k=>nodeBit(k)).map(key=>({key,bit:nodeBit(key),label:SHORT[key]??key,where:STONES[key].where,
    room:STONES[key].room,basic:BASIC_NODES.includes(key)})));

/** One cell: melded | absent | unknown, with the observation that says so. */
export function nodeCell(memory,col){
  const obs=memory?.observations?.[col.bit]??null;
  const att=memory?.attempts?.[col.bit]??null;
  const state=(memory?.mask&col.bit)?'melded':(memory?.known_mask&col.bit)?'absent':'unknown';
  return {key:col.key,state,status:obs?.status??null,at:obs?.at??null,evidence:obs?.evidence??null,
    attempts:att?{count:att.count??0,last_at:att.last_at??null,last_outcome:att.last_outcome??null}:null};
}

/**
 * characters: [{agent, character, max_hp?, max_mana?}]; server: "host:port" (one server, or null).
 * Never throws for one character's bad file: that row carries `error` instead.
 */
export async function nodesReport({characters=[],server=null,dir,read=readNodeMemory,now=Date.now()}={}){
  const opts=dir?{dir}:{};
  const rows=await Promise.all(characters.map(async ch=>{
    const row={agent:ch.agent??null,character:ch.character,max_hp:ch.max_hp??null,max_mana:ch.max_mana??null,
      file_present:false,revision:0,updated_at:null,mask:0,known_mask:0,cells:[],error:null,lock_stale:false};
    let memory=null;
    if(!server)row.error='no single game server for this fleet';
    else try{
      memory=await read({server,character:ch.character},opts);
      row.file_present=memory.revision>0;row.revision=memory.revision;row.updated_at=memory.updated_at??null;
      row.mask=memory.mask;row.known_mask=memory.known_mask;
      try{const s=await stat(memoryPath({server,character:ch.character},dir)+'.lock');row.lock_stale=now-s.mtimeMs>10_000;}catch{}
    }catch(e){row.error=String(e?.message??e);}
    row.cells=NODE_COLUMNS.map(col=>nodeCell(memory,col));
    const basic=row.cells.filter(c=>BASIC_NODES.includes(c.key));
    row.basic={have:basic.filter(c=>c.state==='melded').length,of:BASIC_NODES.length,
      missing:basic.filter(c=>c.state!=='melded').map(c=>c.key)};
    row.total=row.cells.filter(c=>c.state==='melded').length;
    row.needs_basic=Number(row.max_hp)>HP_GOAL&&row.basic.missing.length>0;
    return row;
  }));
  rows.sort((a,b)=>String(a.character).localeCompare(String(b.character)));
  return {format:'m59-nodes-board/1',at:new Date(now).toISOString(),server,hp_goal:HP_GOAL,basic:[...BASIC_NODES],
    columns:NODE_COLUMNS.map(({key,bit,label,where,room,basic})=>({key,bit,label,where,room,basic})),rows,
    summary:{characters:rows.length,recorded:rows.filter(r=>r.file_present).length,
      all_basic:rows.filter(r=>r.basic.missing.length===0).length,needs_basic:rows.filter(r=>r.needs_basic).length}};
}

const day=at=>at?String(at).slice(0,10):'';
function cellHtml(c,col){
  const how=[c.status&&`${c.status}`,c.at&&`at ${c.at}`,c.evidence&&`evidence: ${c.evidence}`,
    c.attempts&&`${c.attempts.count} attempt(s), last ${c.attempts.last_outcome ?? '?'}`].filter(Boolean).join('\n');
  if(c.state==='melded')return `<td class="node melded" data-state="melded" title="${esc(`${col.where}: melded\n${how}`)}"><span class="good">${c.status==='already'?'already':'melded'}</span><br><small class="dim">${esc(day(c.at))}</small></td>`;
  if(c.state==='absent')return `<td class="node absent" data-state="absent" title="${esc(`${col.where}: known NOT melded\n${how}`)}"><span class="bad">not melded</span><br><small class="dim">${esc(day(c.at))}</small></td>`;
  return `<td class="node unknown" data-state="unknown" title="${esc(`${col.where}: nothing recorded either way${c.attempts?'\n'+how:''}`)}"><span class="dim">?</span></td>`;
}

export function renderNodes(report,{label=''}={}){
  const cols=report.columns,s=report.summary;
  const head=cols.map(c=>`<th class="${c.basic?'basic':'extra'}" title="${esc(`${c.where} (room ${c.room})${c.basic?' — basic':''}`)}">${esc(c.label)}</th>`).join('');
  const body=report.rows.map(r=>{
    const missing=r.basic.missing.map(k=>cols.find(c=>c.key===k)?.label??k);
    return `<tr${r.needs_basic?' class="needs"':''} data-character="${esc(r.character)}">
<td>${heroLink(r.character)}${r.error?`<br><small class="bad" data-nolink>${esc(r.error)}</small>`:''}${r.lock_stale?'<br><small class="warn">stale .lock: writes are failing</small>':''}</td>
<td class="dim">${esc(r.agent??'')}</td>
<td class="num${r.needs_basic?' warn':''}" title="${r.needs_basic?esc(`over ${report.hp_goal} HP and missing: ${missing.join(', ')}`):''}">${r.max_hp??'<span class="dim">?</span>'}</td>
<td class="num">${r.max_mana??'<span class="dim">?</span>'}</td>
<td class="num${r.basic.missing.length?'':' good'}" title="${esc(missing.length?'missing or unknown: '+missing.join(', '):'all seven recorded')}">${r.basic.have}/${r.basic.of}</td>
<td class="num">${r.total}</td>
<td class="dim" title="${esc(r.updated_at??'no node memory file')}"><small>${r.file_present?esc(day(r.updated_at)):'none'}</small></td>
${r.cells.map((c,i)=>cellHtml(c,cols[i])).join('')}</tr>`;}).join('\n')||`<tr><td colspan="${7+cols.length}" class="dim">No characters in this fleet.</td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Nodes · ${esc(label)}</title>
<style>${STYLE}
td.node{text-align:center;white-space:nowrap} th.basic{background:rgba(120,160,255,.12)}
td.node.melded{background:rgba(80,200,120,.10)} td.node.absent{background:rgba(230,80,80,.10)}
tr.needs td:first-child{box-shadow:inset 3px 0 0 #d9a400} .legend span{margin-right:1.2em}
</style></head><body><div class="wrap"><h1>Mana nodes</h1>${NAV('nodes')}
<p>${esc(label)}${report.server?` · ${esc(report.server)}`:''} · ${s.characters} characters · ${s.recorded} with a node record · ${s.all_basic} hold all seven basic nodes · <b class="${s.needs_basic?'warn':'good'}">${s.needs_basic}</b> over ${report.hp_goal} HP still missing a basic node</p>
<p class="legend"><span><span class="good">melded</span> recorded meld (or "already bonded")</span><span><span class="bad">not melded</span> known absent</span><span><span class="dim">?</span> nothing recorded — NOT the same as not melded</span><span>highlighted HP: over ${report.hp_goal} and missing a basic node</span></p>
<div class="panel scroller"><table><thead><tr><th>Character</th><th>Agent</th><th class="num">Max HP</th><th class="num">Max mana</th><th class="num" title="the seven basic nodes">Basic</th><th class="num">Total</th><th>Updated</th>${head}</tr></thead><tbody>
${body}
</tbody></table></div>
<p class="dim">Recorded from the server's own meld sentences on each keeper's connection (m59-node-record.mjs), from node-tour receipts, and from <code>m59-node-backfill.mjs</code>. Hover a cell for when and how it was recorded. A meld made before recording began reads <b>?</b> until the character melds or is told "already bonded" there. JSON: <a href="/nodes?format=json" data-nolink>/nodes?format=json</a>.</p>
</div></body></html>`;
}
