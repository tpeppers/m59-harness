// Two completed Rescue landings, followed by a compulsory guarded jungle refill.
// This module uses ordinary broker tools only; there are no lab or DM imports.
import {readFileSync,mkdirSync,writeFileSync,existsSync,openSync,closeSync,unlinkSync,statSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {itemClassIndex,KODDB} from './m59-itemclass.mjs';
import {ordinaryHop,pause,location,ISLAND_CONVOY_WAIT_MS} from './m59-island-route.mjs';
import {processStartedAt,START_TIME_TOLERANCE_MS} from './runtime/process-identity.mjs';
export const FULL_CUP=/filled to the brim with pure water/i;
export function cupIsFull(description){return FULL_CUP.test(String(description??''));}
const norm=s=>String(s??'').trim().toLowerCase();
// What the East Tower guard lets through into the jungle, worn pieces included.
export const GATE_LIMITS=Object.freeze({weapon:2,armor:1,helmet:1,gauntlet:1,shield:1});
const LIMITS=GATE_LIMITS;
export function guardCategory(chain,alcohol=false){
  const c=new Set(chain.map(norm)),has=n=>c.has(norm(n));
  if(has('NeruditeOreChunk')||alcohol)return 'forbidden';
  if(has('Weapon')&&!has('BlackDagger'))return 'weapon';
  if(has('Gauntlet'))return 'gauntlet';
  if(has('Shield')&&!has('Torch'))return 'shield';
  if(has('Armor')&&!has('Robe')&&!has('LightRobe'))return 'armor';
  if(has('Helmet')&&!has('Circlet')&&!has('IvyCirclet'))return 'helmet';
  return null;
}
export function jungleStashPlan(items,{equipped=[],classify}={}){
  const worn=new Set(equipped.map(x=>norm(x.name??x))),counts={},drop=[],keep=[];
  const wornIds=new Set(equipped.filter(x=>x.id>0).map(x=>x.id));
  const isWorn=i=>wornIds.size?wornIds.has(i.id):worn.has(norm(i.name));
  // Retain worn protection before spare equipment.
  const rows=[...items].sort((a,b)=>Number(isWorn(b))-Number(isWorn(a)));
  for(const item of rows){
    const category=classify(item);
    if(category==='forbidden'||category==='unknown'||category&&((counts[category]??0)>=LIMITS[category]))drop.push({...item,category,was_equipped:isWorn(item)});
    else {keep.push(item);if(category)counts[category]=(counts[category]??0)+1;}
  }
  return {drop,keep,counts};
}
let INDEX,DB;
export function jungleItemClassifier(){
  INDEX??=itemClassIndex();DB??=JSON.parse(readFileSync(KODDB,'utf8')).classes;
  const alcohol=chain=>{
    for(const name of chain){const m=DB[norm(name)]?.messages?.find(m=>norm(m.name)==='isalcohol');if(m)return /return\s+TRUE/i.test(m.body);}
    return false;
  };
  return item=>{
    const candidates=INDEX.byName.get(norm(item.name))??[];
    if(!candidates.length)return 'unknown';
    const categories=candidates.map(c=>{const chain=DB[norm(c.class)]?.chain??[];return guardCategory(chain,alcohol(chain));});
    return categories.every(c=>c===categories[0])?categories[0]:'unknown';
  };
}
export const signature=o=>JSON.stringify([norm(o.name),o.amount??0,o.rarity??o.appearance?.rarity??0,o.translation??o.appearance?.translation??0,o.icon_rsc??o.appearance?.icon_rsc??0]);
export const identity=o=>JSON.stringify([norm(o.name),o.rarity??o.appearance?.rarity??0,o.translation??o.appearance?.translation??0,o.icon_rsc??o.appearance?.icon_rsc??0]);
export const inventoryUnits=(items,item)=>items.filter(i=>identity(i)===identity(item)).reduce((n,i)=>n+(i.amount>0?i.amount:1),0);
export async function pack(ctx){const p=await ctx.call('inventory',{agent:ctx.agent});if(!Array.isArray(p.items))throw Error('inventory_unavailable');return p.items;}
export async function freshPackItem(ctx,item){
  const items=await pack(ctx),matches=items.filter(i=>signature(i)===signature(item));
  let current=matches.find(i=>i.id===item.id);
  if(!current&&matches.length===1)current=matches[0];
  if(!current&&matches.length>1){
    // Equivalent objects inside this character's own pack are interchangeable;
    // preserve worn protection while selecting a spare after save renumbering.
    const eq=await ctx.call('equipment',{agent:ctx.agent});if(!eq.known)throw Error('equipment_unknown');
    const worn=new Set((eq.equipped??[]).map(i=>i.id));
    current=matches.find(i=>item.was_equipped&&!item.unused?worn.has(i.id):!worn.has(i.id));
  }
  if(!current)throw Error('item_changed_before_drop_'+item.name);
  item.id=current.id;return current;
}
async function singleCup(ctx){
  const cups=(await pack(ctx)).filter(i=>/chalice of the rain/i.test(i.name));
  if(cups.length!==1||!(cups[0].id>0))throw Error('requires_exactly_one_chalice');
  return cups[0];
}
async function fullCup(ctx){
  const cup=await singleCup(ctx),l=await ctx.call('look_at',{agent:ctx.agent,target:cup.id});
  if(l.id!==cup.id||!cupIsFull(l.description))throw Error('chalice_must_be_full');
  return cup;
}
async function hop(ctx,to,record){
  // Town doors can send the router through the adjacent bar instead of the
  // direct guest-house exit. Keep that detour explicit and bounded; cave legs
  // retain ordinaryHop's strict one-room default.
  const town=to===2000,maxHops=town?4:1;
  const l=await ordinaryHop(ctx,to,{budgetMs:180000*maxHops,maxHops,
    ...(town?{intermediateRooms:[2000,2001,2008,2013]}:{})});record.travel.push(l);
  if(!l.ok)throw Error('crossing_failed_'+to);
}
// Rescue requires staying still through its delay. Start from a safe wall so
// ordinary keeper shelter/play-dead survival does not interrupt a paid sip.
export async function prepareIslandSip(ctx,record,save){
  const initial=await ctx.call('look',{agent:ctx.agent});
  if(!Number.isFinite(initial.hp?.value)||!Number.isFinite(initial.hp?.max)||initial.hp.max<=0||
     initial.hp.value<=0||initial.room?.num===1)throw Error('sip_shelter_health_unconfirmed');
  if(initial.hp.max<(ctx.fragileBelow??20)||initial.hp.value/initial.hp.max<(ctx.minHealth??1))
    throw Error('sip_shelter_requires_departure_health');
  const agent=ctx.agent,spots=await ctx.call('safe_spots',{agent,limit:4096});
  const candidates=(spots.spots??[]).filter(s=>s.can_reach_you===0&&!s.rim&&s.distance<=10)
    .sort((a,b)=>a.distance-b.distance);
  for(const wall of candidates.slice(0,3)){
    if(spots.standing_at?.row!==wall.row||spots.standing_at?.col!==wall.col)
      await ctx.call('walk_to',{agent,row:wall.row,col:wall.col,max_steps:40,arrive_within:3},60000);
    const l=await ctx.call('look',{agent});
    if(!Number.isFinite(l.hp?.value)||!Number.isFinite(l.hp?.max)||l.hp.value<=0||l.room?.num===1)
      throw Error('sip_shelter_health_unconfirmed');
    if(l.hp.max<initial.hp.max)throw Error('traveller_lost_max_health');
    if(l.room?.num!==spots.room?.num)throw Error('sip_shelter_unexpected_room');
    if(l.you?.row===wall.row&&l.you?.col===wall.col){
      record.departure_shelter=location(l);save();await ctx.call('rest',{agent,stand:true});return;
    }
  }
  throw Error('chalice_requires_reachable_safe_wall');
}
async function sipTo(ctx,to,record,save){
  await ctx.call('rest',{agent:ctx.agent,stand:true});
  const cup=await singleCup(ctx),before=location(await ctx.call('look',{agent:ctx.agent}));
  if(!Number.isFinite(before.hp?.value)||!Number.isFinite(before.hp?.max)||before.hp.max<=0)throw Error('traveller_health_unreadable');
  if(before.room===1||before.hp.value<=0)throw Error('traveller_died');
  if(before.hp.max<(ctx.fragileBelow??20))throw Error('traveller_below_max_health_floor');
  const sip={from:before,to,started_at:new Date().toISOString(),cup_name:cup.name};record.sips.push(sip);save();
  sip.reply=await ctx.call('act',{agent:ctx.agent,verb:'use',target:cup.id});save();
  if((sip.reply.messages??[]).some(m=>/walked the path of peace/i.test(m)))throw Error('pvp_teleport_lockout');
  const until=Date.now()+45000;
  for(;;){
    const l=location(await ctx.call('look',{agent:ctx.agent}));
    if(!Number.isFinite(l.hp?.value)||!Number.isFinite(l.hp?.max)||l.hp.max<=0)throw Error('traveller_health_unreadable');
    if(l.room===1||l.hp?.value<=0)throw Error('traveller_died');
    if(l.hp.max<before.hp.max)throw Error('traveller_lost_max_health');
    if(l.room===to){sip.landed=l;save();return;}
    if(l.room!==before.room)throw Error('unexpected_rescue_landing_'+l.room);
    if(Date.now()>until)throw Error('rescue_landing_not_observed');
    await pause(750);
  }
}
// ARRIVING TO STAY: VAULT WHAT THE JUNGLE GUARD WILL NOT LET THROUGH. Operator, 2026-10-27: "People who arrive at the
// island should vault anything they can't bring into the jungle and prepare to start carefully farming Avar warriors".
// The refill above DROPS contraband at the guard post for a few minutes and picks it back up; a rider who stays would
// leave it on the floor of a shared server. So: Ko'catan's vault (Itzal cha'Nosak, The Hungry Vaults, 2005; m59-vaults.mjs),
// the same plan (jungleStashPlan: worn protection first, the guard's per-category limits), deposited by NAME with a
// `keep` count per name so the kept copies of a name stay, worn ones taken off first, and read back: nothing the guard
// refuses may remain. Unproven on prod as of 2026-10-27 (no record of the fleet ever using this vault).
export const KOCATAN_VAULT=2005;
export async function vaultForJungle(ctx,{record={},save=()=>{}}={}){
  const agent=ctx.agent;
  const here=(await ctx.call('look',{agent})).room?.num;
  if(!(here>=2000&&here<=2699))throw Error('vault_for_jungle_requires_island');
  if(here!==KOCATAN_VAULT){record.travel??=[];if(here!==2000)await hop(ctx,2000,record);await hop(ctx,KOCATAN_VAULT,record);}
  const inv=await pack(ctx),eq=await ctx.call('equipment',{agent});
  if(!eq.known)throw Error('equipment_unknown');
  const plan=jungleStashPlan(inv,{equipped:eq.equipped??[],classify:jungleItemClassifier()});
  record.vault={room:KOCATAN_VAULT,planned:plan.drop.map(i=>({name:i.name,category:i.category??null,was_equipped:!!i.was_equipped}))};save();
  if(!plan.drop.length){record.vault.nothing=true;save();return {ok:true,vaulted:[]};}
  for(const item of plan.drop.filter(i=>i.was_equipped)){
    await freshPackItem(ctx,item);await ctx.call('act',{agent,verb:'unuse',target:item.id});}
  const names=[...new Set(plan.drop.map(i=>i.name))];
  const keep={};for(const n of names){const k=plan.keep.filter(i=>norm(i.name)===norm(n)).reduce((t,i)=>t+(i.amount>0?i.amount:1),0);if(k)keep[n]=k;}
  const r=await ctx.call('vault',{agent,action:'deposit',items:names,...(Object.keys(keep).length?{keep}:{})},120000);
  record.vault.reply={ok:r?.ok??null,deposited:r?.deposited??null,refused:r?.refused??null,reason:r?.reason??null};save();
  if(r?.ok===false)throw Error('vault_refused: '+(r.reason??'unknown'));
  const left=jungleStashPlan(await pack(ctx),{equipped:(await ctx.call('equipment',{agent})).equipped??[],classify:jungleItemClassifier()}).drop;
  if(left.length){record.vault.left=left.map(i=>i.name);save();throw Error('contraband_remains_after_vault: '+left.map(i=>i.name).join(', '));}
  record.vault.done=true;save();
  return {ok:true,vaulted:names,deposited:r?.deposited??null};
}

// RESCUE INSTEAD OF A SIP. Operator, 2026-10-27: "anyone who knows rescue doesn't need to grab a chalice they can just go
// in the first lap and bring 5 emeralds and cast rescue when the chalice would be drank during the trip". It lands
// where the sip lands, because a sip IS a Rescue: chalice.kod NewApplied casts SID_RESCUE at spell power 1, and the
// destination is rescue.kod DoRescue for either (the guild hall if in the same region; Ko'catan Inn from the Pool of
// Vigor or anywhere in Ko'catan; the Pool of Vigor from the orc caves). A cast differs only in its delay (shorter at
// higher power: CastSpell) and in its costs, which the cup skips: 16 mana, one emerald, and karma of +30 (spell.kod
// KarmaCheck; Shal'ille level 3), refused as "not good enough". A failed roll ("You were unsuccessful in casting",
// SpellFailed) costs half the mana and no emerald, so it is retried while mana and attempts last.
export const RESCUE_KARMA=30, RESCUE_MANA=16, RESCUE_LEGS=2;
export const RESCUE_STARTED=/start your rescue preparations|already being rescued/i;
export const RESCUE_ROLL_FAILED=/unsuccessful in casting/i;
// spell.kod spell_too_soon_since_attacking; chalice.kod chalice_cant_use_pkill.
export const RESCUE_LOCKOUT=/attacked a player too recently|walked the path of peace/i;
const units=(items,re)=>items.filter(i=>re.test(String(i.name??''))).reduce((n,i)=>n+(i.amount>0?i.amount:1),0);
/** Can this body ride by casting? { ok, why?, ability, karma, emeralds }. Unreadable is never a yes. */
export async function rescueReady(ctx,{legs=RESCUE_LEGS}={}){
  const ab=await ctx.call('abilities',{agent:ctx.agent,kind:'spells',name:'rescue',known_only:false}).catch(e=>({error:e.message}));
  if(ab?.error||ab?.spells==null)return {ok:false,why:'its spell list is not readable yet'+(ab?.spells_unreadable?': '+ab.spells_unreadable:'')};
  const row=ab.spells.find(x=>/^rescue$/i.test(String(x.name??'')));
  if(!row)return {ok:false,why:'does not know rescue'};
  const st=await ctx.call('status',{agent:ctx.agent}).catch(()=>null);
  const karma=Number(st?.karma?.value??st?.karma);
  if(!Number.isFinite(karma))return {ok:false,why:'karma is not readable'};
  if(karma<RESCUE_KARMA)return {ok:false,why:`karma ${karma}, rescue needs +${RESCUE_KARMA}`};
  const emeralds=units(await pack(ctx),/^emeralds?$/i);
  if(emeralds<legs)return {ok:false,why:`${emeralds} emerald(s) for ${legs} casts`};
  return {ok:true,ability:row.ability??null,karma,emeralds};
}
/** Which way this body rides: 'cup' (one full chalice), 'rescue' (knows it, can pay), or a refusal naming both. */
export async function rideMode(ctx,mode='auto'){
  if(mode==='cup'){await fullCup(ctx);return 'cup';}
  if(mode==='rescue'){const r=await rescueReady(ctx);if(!r.ok)throw Error('rescue_not_ready: '+r.why);return 'rescue';}
  if(mode==='potion'){const n=potionsIn(await pack(ctx));if(n<RESCUE_LEGS)throw Error(`potion_not_ready: ${n} potion(s) of deliverance for ${RESCUE_LEGS} legs`);return 'potion';}
  const items=await pack(ctx),cups=items.filter(i=>/chalice of the rain/i.test(i.name));
  if(mode!=='any'){
    if(cups.length===1){await fullCup(ctx);return 'cup';}
    if(cups.length>1)throw Error('requires_exactly_one_chalice');
  }
  const r=await rescueReady(ctx);
  if(r.ok&&mode!=='any')return 'rescue';
  if(mode!=='any'&&!cups.length&&potionsIn(items)>=RESCUE_LEGS)return 'potion';
  // ANY SOURCE, LEG BY LEG (operator 2026-12-05: "chalice/rescue-potion/rescue-spell are basically interchangeable"):
  // a sip, a cast and a potion all run SID_RESCUE and land in the same room, so two legs may be paid two different ways.
  const one=await rescueReady(ctx,{legs:1}),legs=Math.min(1,cups.length)*RESCUE_LEGS+potionsIn(items)+(one.ok?Math.min(RESCUE_LEGS,one.emeralds):0);
  if(legs>=RESCUE_LEGS)return 'any';
  throw Error('requires_exactly_one_chalice_or_rescue: no chalice, rescue is not available ('+r.why+') and '+potionsIn(items)+' potion(s) of deliverance');
}
// THE POTION OF DELIVERANCE (rescuep.kod: viSpellEffect = SID_RESCUE) is the third way to pay a leg: quaffing it is the
// same Rescue a sip or a cast is, so it lands where they land. A cloudy ("bad") potion may simply fail; the landing watch says.
export const RESCUE_POTION_RX=/^potions? of deliverance$/i;
export const potionsIn=items=>units(items,RESCUE_POTION_RX);
async function potionTo(ctx,to,record,save){
  await ctx.call('rest',{agent:ctx.agent,stand:true});
  const potion=(await pack(ctx)).find(i=>RESCUE_POTION_RX.test(String(i.name??'')));
  if(!potion)throw Error('no_potion_of_deliverance');
  const before=location(await ctx.call('look',{agent:ctx.agent}));
  if(!Number.isFinite(before.hp?.value)||!Number.isFinite(before.hp?.max)||before.hp.max<=0)throw Error('traveller_health_unreadable');
  if(before.room===1||before.hp.value<=0)throw Error('traveller_died');
  if(before.hp.max<(ctx.fragileBelow??20))throw Error('traveller_below_max_health_floor');
  const leg={from:before,to,started_at:new Date().toISOString(),by:'potion'};record.sips.push(leg);save();
  leg.reply=await ctx.call('act',{agent:ctx.agent,verb:'use',target:potion.id});save();
  if((leg.reply.messages??[]).some(m=>RESCUE_LOCKOUT.test(String(m))))throw Error('pvp_teleport_lockout');
  const until=Date.now()+90000;
  for(;;){
    const l=location(await ctx.call('look',{agent:ctx.agent}));
    if(!Number.isFinite(l.hp?.value)||!Number.isFinite(l.hp?.max)||l.hp.max<=0)throw Error('traveller_health_unreadable');
    if(l.room===1||l.hp?.value<=0)throw Error('traveller_died');
    if(l.hp.max<before.hp.max)throw Error('traveller_lost_max_health');
    if(l.room===to){leg.landed=l;save();return;}
    if(l.room!==before.room)throw Error('unexpected_rescue_landing_'+l.room);
    if(Date.now()>until)throw Error('rescue_landing_not_observed');
    await pause(750);
  }
}
async function castTo(ctx,to,record,save,{tries=6}={}){
  const agent=ctx.agent;
  await ctx.call('rest',{agent,stand:true});
  const before=location(await ctx.call('look',{agent}));
  if(!Number.isFinite(before.hp?.value)||!Number.isFinite(before.hp?.max)||before.hp.max<=0)throw Error('traveller_health_unreadable');
  if(before.room===1||before.hp.value<=0)throw Error('traveller_died');
  if(before.hp.max<(ctx.fragileBelow??20))throw Error('traveller_below_max_health_floor');
  const leg={from:before,to,started_at:new Date().toISOString(),by:'rescue',attempts:[]};record.sips.push(leg);save();
  let started=false;
  for(let k=0;k<tries&&!started;k++){
    const r=await ctx.call('cast',{agent,spell:'rescue'},60000).catch(e=>({cast:false,reason:e.message}));
    const said=[...(r.messages??[]),r.reason??''].join(' | ');
    leg.attempts.push({at:new Date().toISOString(),cast:r.cast,reason:r.reason??null,messages:r.messages??[],mana_spent:r.mana_spent??null});save();
    if(RESCUE_LOCKOUT.test(said))throw Error('pvp_teleport_lockout');
    if(r.cast===false){
      if(/karma/i.test(r.reason??''))throw Error('rescue_karma: '+r.reason);
      if(/mana/i.test(r.reason??'')){                       // rest for mana, stand, try again
        await ctx.call('rest',{agent}).catch(()=>null);await pause(30000);await ctx.call('rest',{agent,stand:true}).catch(()=>null);continue;}
      throw Error('rescue_refused: '+(r.reason??'unknown'));
    }
    if(RESCUE_STARTED.test(said)){started=true;break;}
    // SWALLOWED: sent, no line at all, no mana spent. The server bails out of UserCast without a word when the spell's
    // object id is stale (renumbered by a save), so re-read the spell list and try again (prod 2026-10-27, wave 2).
    if(r.cast===true&&!(r.messages??[]).length&&Number(r.mana_spent)===0){
      leg.attempts.at(-1).swallowed=true;save();
      await ctx.call('abilities',{agent,kind:'spells',refresh:true}).catch(()=>null);await pause(1500);continue;}
    if(RESCUE_ROLL_FAILED.test(said)){await pause(2500);continue;}
    started='unconfirmed';                                   // no line heard: watch for the landing anyway
  }
  if(!started)throw Error('rescue_failed_its_roll_'+tries+'_times');
  leg.started=started;save();
  const until=Date.now()+90000;
  for(;;){
    const l=location(await ctx.call('look',{agent}));
    if(!Number.isFinite(l.hp?.value)||!Number.isFinite(l.hp?.max)||l.hp.max<=0)throw Error('traveller_health_unreadable');
    if(l.room===1||l.hp?.value<=0)throw Error('traveller_died');
    if(l.hp.max<before.hp.max)throw Error('traveller_lost_max_health');
    if(l.room===to){leg.landed=l;save();return;}
    if(l.room!==before.room)throw Error('unexpected_rescue_landing_'+l.room);
    if(Date.now()>until)throw Error('rescue_landing_not_observed');
    await pause(750);
  }
}
/** One leg of the ride: a sip of the cup, or a cast of rescue, landing in the same room either way. */
// 'any' pays each leg with what is in hand at that moment: the spell first (it costs an emerald, not an item), then a
// potion, then the cup.
async function anyLeg(ctx,to,record,save){
  if((await rescueReady(ctx,{legs:1})).ok)return castTo(ctx,to,record,save,{tries:ctx.rescueTries??6});
  const items=await pack(ctx);
  if(potionsIn(items)>0)return potionTo(ctx,to,record,save);
  if(items.some(i=>/chalice of the rain/i.test(i.name))){record.cup_used=true;save();return sipTo(ctx,to,record,save);}
  throw Error('no_rescue_left_for_leg_to_'+to);
}
const legTo=(ctx,to,record,save)=>record.mode==='rescue'?castTo(ctx,to,record,save,{tries:ctx.rescueTries??6})
  :record.mode==='potion'?potionTo(ctx,to,record,save):record.mode==='any'?anyLeg(ctx,to,record,save):sipTo(ctx,to,record,save);
// Only a ride that drank from a cup has a cup to refill.
const usedCup=record=>record.mode==='cup'||record.cup_used===true;

// THE POOL OF VIGOR (operator, 2026-10-23: "make sure it uses the pool of vigor to get 200 vigor by drinking it
// ... it's free max vigor on the way because it takes a while to rescue anyway"). The first sip lands in 2510, "A
// spring of vitality" (orccav5x.kod). Standing in the pool (rows 42-46, cols 19-25) and pressing GO is a drink:
// SomethingTryGo -> UserDrink -> EatSomething(nutrition 40, filling 20), said as "You drink from the life-giving
// waters". ReqEatSomething refuses silently once the stomach is full, so a GO with no drink line ends it. A drink is a
// bonus, never a reason to abandon a paid ride: any failure is recorded and the second sip goes ahead.
export const POOL_OF_VIGOR=Object.freeze({room:2510,rows:[42,46],cols:[19,25],aim:{row:44,col:22}});
export const POOL_DRINK_SAID=/drink from the life-giving waters/i;
export const inPool=(you)=>Number.isFinite(you?.row)&&Number.isFinite(you?.col)&&
  you.row>=POOL_OF_VIGOR.rows[0]&&you.row<=POOL_OF_VIGOR.rows[1]&&you.col>=POOL_OF_VIGOR.cols[0]&&you.col<=POOL_OF_VIGOR.cols[1];
export async function drinkPoolOfVigor(ctx,record,save,{target=200,maxDrinks=12}={}){
  const agent=ctx.agent,vigorOf=l=>Number(l?.vigor?.value??l?.vigor);
  const first=await ctx.call('look',{agent});
  if(first.room?.num!==POOL_OF_VIGOR.room)return null;
  const entry={at:new Date().toISOString(),before:vigorOf(first),drinks:0};record.pool=entry;save();
  try{
    if(!inPool(first.you))
      await ctx.call('walk_to',{agent,row:POOL_OF_VIGOR.aim.row,col:POOL_OF_VIGOR.aim.col,max_steps:60,arrive_within:1},60000);
    let l=await ctx.call('look',{agent});
    if(l.room?.num!==POOL_OF_VIGOR.room)throw Error('left_the_pool_room_'+l.room?.num);
    if(!inPool(l.you)){entry.skipped='could_not_stand_in_the_pool';entry.at_square=location(l);return entry;}
    while(entry.drinks<maxDrinks&&!(vigorOf(l)>=target)){
      const r=await ctx.call('act',{agent,verb:'go'});
      if(!(r?.messages??[]).some(m=>POOL_DRINK_SAID.test(String(m)))){entry.stopped='no_drink_said (stomach full)';break;}
      entry.drinks++;await pause(400);l=await ctx.call('look',{agent});
    }
    entry.after=vigorOf(l);
  }catch(e){entry.failure=e.message;}
  finally{save();}
  return entry;
}
async function awaitPack(ctx,test,label){
  const until=Date.now()+12000;
  for(;;){const items=await pack(ctx);if(test(items))return items;if(Date.now()>until)throw Error(label);await pause(400);}
}
export async function dropItem(ctx,item){
  const current=await freshPackItem(ctx,item),before=inventoryUnits(await pack(ctx),item),units=item.amount>0?item.amount:1;
  await ctx.call('act',{agent:ctx.agent,verb:'drop',target:current.id,...(item.amount>0?{amount:item.amount}:{})});
  await awaitPack(ctx,p=>inventoryUnits(p,item)<=before-units,'drop_not_confirmed_'+item.name);
  item.dropped_at=Date.now();
}
export async function retrieve(ctx,item,group=[]){
  const seen=await ctx.call('look',{agent:ctx.agent});
  const floor=(seen.objects??[]).filter(o=>signature(o)===signature(item)&&o.can?.includes('get'));
  // Save renumbering is handled by fresh floor identity, and ambiguity is a refusal.
  let exact=floor.filter(o=>Math.abs(o.row-item.floor.row)<=1&&Math.abs(o.col-item.floor.col)<=1);
  // Multiple identical spares can share a square. Use the original handle only
  // before a save; afterwards an ambiguous name/location must be reviewed.
  if(!(seen.last_save_at>item.dropped_at)&&item.dropped_at){
    const same=exact.filter(o=>o.id===item.id);if(same.length===1)exact=same;
  }
  // The server renumbers every item on save. A verified, initially empty stash
  // can contain several equivalent spares; reclaim that exact remaining group.
  const owned=group.filter(i=>i.dropped&&!i.recovered&&signature(i)===signature(item));
  if(exact.length>1&&owned.length===exact.length)exact=[exact[0]];
  if(exact.length!==1)throw Error('stash_missing_or_ambiguous_'+item.name);
  // A NON-STACK ITEM IS ONE UNIT WHATEVER ITS FLOOR ROW SAYS. A Chalice of the Rain on the floor carries a non-zero
  // amount (its sips) while the pack counts it as 1 (inventoryUnits), so expecting +amount never confirmed a refill
  // pickup that had happened (Animal, Ko'catan 2115, 2026-10-23). Only a stack -- amount > 0 in the pack -- counts its amount.
  const before=inventoryUnits(await pack(ctx),item),units=item.amount>0&&exact[0].amount>0?exact[0].amount:1;
  await ctx.call('act',{agent:ctx.agent,verb:'get',target:exact[0].id});
  await awaitPack(ctx,p=>inventoryUnits(p,item)>=before+units,'pickup_not_confirmed_'+item.name);
}
export async function restoreEquipment(ctx,item,save){
  if(!item.was_equipped||item.reequipped)return;
  const eq=await ctx.call('equipment',{agent:ctx.agent});
  if(!eq.known)throw Error('equipment_unknown');
  const worn=new Set((eq.equipped??[]).map(i=>i.id));
  const matches=(await pack(ctx)).filter(i=>signature(i)===signature(item));
  // Equivalent recovered spares in our own pack are interchangeable.
  const current=matches.find(i=>!worn.has(i.id))??matches.find(i=>worn.has(i.id));
  if(!current)throw Error('restored_equipment_missing');
  if(!worn.has(current.id))await ctx.call('act',{agent:ctx.agent,verb:'use',target:current.id});
  const after=await ctx.call('equipment',{agent:ctx.agent});
  if(!after.known||!(after.equipped??[]).some(i=>i.id===current.id))throw Error('restored_equipment_not_confirmed');
  item.reequipped=true;save();
}
const activeStashTokens=new Set();
const stashLockFile=record=>resolve(dirname(record.receipt),'refill.lock');
const removeStashLock=(file,nonce)=>{try{const current=JSON.parse(readFileSync(file,'utf8'));if(current.token===nonce)unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}};
// The lease can span several FleetScript steps (stash, jungle errand, retrieval):
// acquire returns a token that stays active in this process until released.
export async function acquireStashLease(ctx,record,{budgetMs=ISLAND_CONVOY_WAIT_MS,now=Date.now,wait=pause}={}){
  if(!record.receipt)throw Error('refill_requires_durable_receipt');
  if(!Number.isSafeInteger(budgetMs)||budgetMs<=0)throw Error('invalid_refill_queue_budget');
  const file=stashLockFile(record),token=randomUUID(),deadline=now()+budgetMs;
  const alive=prior=>{try{process.kill(prior.pid,0);}catch(e){if(e.code==='ESRCH')return false;}
    const started=processStartedAt(prior.pid);return !started||!prior.started_at||Math.abs(started-prior.started_at)<=START_TIME_TOLERANCE_MS;};
  const remove=nonce=>removeStashLock(file,nonce);
  for(;;){
    if(now()>=deadline)throw Error('refill_queue_budget');
    try{const fd=openSync(file,'wx');try{writeFileSync(fd,JSON.stringify({token,pid:process.pid,started_at:Date.now()-process.uptime()*1000,agent:ctx.agent,receipt:record.receipt}));}finally{closeSync(fd);}activeStashTokens.add(token);break;}
    catch(e){
      if(e.code!=='EEXIST')throw e;
      let prior;try{prior=JSON.parse(readFileSync(file,'utf8'));}catch(err){if(err.code==='ENOENT'||err instanceof SyntaxError){if(now()>=deadline)throw Error('refill_lock_unreadable');await wait(100);continue;}throw err;}
      const receipt=existsSync(prior.receipt)?JSON.parse(readFileSync(prior.receipt,'utf8')):null;
      const live=alive(prior),ownFinished=prior.pid===process.pid&&!activeStashTokens.has(prior.token);
      if(receipt?.complete||prior.agent===ctx.agent&&(!live||ownFinished)){remove(prior.token);continue;}
      // ABANDONED CARGO RELEASES THE QUEUE. Prod 2026-10-27: Kermit dropped a spare chain armor at the East Tower to pass the
      // guard, rode on and farmed 2125; his finished ride kept refill.lock for ever, and Waldorf's ride at 07:02 failed
      // here, as would every rider after him. A floor item despawns within minutes, so "the owner comes back for it" stops
      // being true long before anybody notices. Once the owner's process is gone and the newest drop is STASH_ABANDON_MS
      // old, the cargo is written off in its receipt (stash.abandoned_at, each item abandoned:true) and the lock released.
      if(!live||ownFinished){
        const drops=(receipt?.stash?.items??[]).filter(i=>i.dropped&&!i.recovered);
        // A drop with no time of its own (an older receipt) is dated by the receipt's last write, never by 0.
        let written=now();try{written=statSync(prior.receipt).mtimeMs;}catch{}
        const newest=Math.max(...drops.map(i=>Number(i.dropped_at)||written));
        if(receipt&&drops.length&&now()-newest>=STASH_ABANDON_MS){
          receipt.stash.abandoned_at=now();
          receipt.stash.abandoned_by=ctx.agent;
          for(const i of drops)i.abandoned=true;
          writeFileSync(prior.receipt,JSON.stringify(receipt,null,2));
          ctx.onAbandon?.({owner:prior.agent,items:drops.map(i=>i.name),age_ms:now()-newest});
          remove(prior.token);continue;
        }
        throw Error('refill_waits_for_unrecovered_stash_'+prior.agent);
      }
      if(now()>=deadline)throw Error('refill_queue_budget');
      await wait(Math.min(1000,Math.max(1,deadline-now())));
    }
  }
  return token;
}
// How long a finished rider's dropped cargo holds the refill queue before it is written off (floor items despawn).
export const STASH_ABANDON_MS=Number(process.env.M59_STASH_ABANDON_MS||20*60_000);
export function releaseStashLease(record,token){
  activeStashTokens.delete(token);
  // Retain ownership of abandoned cargo; a later traveler cannot claim it.
  if(record.complete||record.refill?.complete||!record.stash?.items.some(i=>i.dropped&&!i.recovered))removeStashLock(stashLockFile(record),token);
}
export async function withStashLease(ctx,record,fn,options={}){
  const token=await acquireStashLease(ctx,record,options);
  try{return await fn();}finally{releaseStashLease(record,token);}
}
export function islandRideRecovery(record,room){
  if(!record.sips?.length&&!record.stash)return 'not_started';
  // A CUP-LESS RIDE THAT NEVER LANDED, WITH THE BODY BACK AT THE START, HOLDS NOTHING TO RECOVER: no cup was spent and nothing
  // lies on a floor, so it is archived and the ride starts again (Pepe 2026-12-06: a 2026-10-27 rescue receipt refused his ride).
  if(['rescue','potion','any'].includes(record.mode)&&!record.stash&&!record.cup_used&&!record.sips?.some(s=>s.landed)
     &&(room===27||(room>=2500&&room<=2509)))return 'not_started';
  if(record.sips?.length===1&&room===2510)return 'second_sip';
  if(record.sips?.length===2&&[2000,2001,2008,2013,2115].includes(room))return 'refill';
  return 'unobserved';
}
export async function refillIslandCup(ctx,options={}){
  return withStashLease(ctx,options.record,()=>refillOwned(ctx,options),{budgetMs:options.queueBudgetMs??ISLAND_CONVOY_WAIT_MS});
}
async function refillOwned(ctx,{record,save,keepItems=true}={}){
  if(record.stash)return recoverIslandRefill(ctx,{record,save});
  await hop(ctx,2000,record);await hop(ctx,2013,record);
  const position=await ctx.call('walk_to',{agent:ctx.agent,row:4,col:40,max_steps:100,arrive_within:4},180000);
  const at=location(await ctx.call('look',{agent:ctx.agent}));
  if(at.room!==2013||Math.abs(at.row-4)+Math.abs(at.col-40)>1)throw Error('stash_position_not_reached');
  const inv=await pack(ctx),eq=await ctx.call('equipment',{agent:ctx.agent});
  if(!eq.known)throw Error('equipment_unknown');
  const plan=jungleStashPlan(inv,{equipped:eq.equipped??[],classify:jungleItemClassifier()});
  const floor=(await ctx.call('look',{agent:ctx.agent})).objects??[];
  if(floor.some(o=>plan.drop.some(i=>identity(i)===identity(o))&&Math.abs(o.row-at.row)<=1&&Math.abs(o.col-at.col)<=1))throw Error('stash_area_already_contains_matching_items');
  record.stash={room:2013,position:at,exclusive:true,items:plan.drop.map(i=>({...i,floor:{row:at.row,col:at.col},dropped:false,recovered:false})),keepItems};save();
  for(const item of record.stash.items){
    if(item.was_equipped){await freshPackItem(ctx,item);await ctx.call('act',{agent:ctx.agent,verb:'unuse',target:item.id});item.unused=true;save();}
    await dropItem(ctx,item);item.dropped=true;save();
  }
  if(jungleStashPlan(await pack(ctx),{classify:jungleItemClassifier()}).drop.length)throw Error('contraband_remains');
  await hop(ctx,2115,record);
  const cup=await singleCup(ctx);record.refill={room:2115,before:cup,position:location(await ctx.call('look',{agent:ctx.agent}))};save();
  await dropItem(ctx,cup);
  record.refill.cupDropped=true;save();
  await retrieve(ctx,{...cup,floor:record.refill.position});
  record.refill.cupRecovered=true;save();
  await fullCup(ctx);record.refill.full=true;save();
  await hop(ctx,2013,record);
  await ctx.call('walk_to',{agent:ctx.agent,row:at.row,col:at.col,max_steps:30,arrive_within:4},60000);
  if(keepItems)for(const item of record.stash.items){
    await retrieve(ctx,item,record.stash.items);item.recovered=true;save();
    await restoreEquipment(ctx,item,save);
  }
  await hop(ctx,2000,record);
  record.refill.complete=true;save();
}
// A retry follows the durable cargo record; it never abandons a previous stash or
// starts a fresh sip while the outcome of the previous sip is unknown.
export async function recoverIslandRefill(ctx,{record,save}){
  const room=(await ctx.call('look',{agent:ctx.agent})).room?.num;
  if(![2000,2001,2008,2013,2115].includes(room))throw Error('refill_recovery_requires_island');
  if(room===2001||room===2008)await hop(ctx,2000,record);
  if(room===2000||room===2001||room===2008)await hop(ctx,2013,record);
  if(room!==2115){
    const at=record.stash.position;
    await ctx.call('walk_to',{agent:ctx.agent,row:at.row,col:at.col,max_steps:100,arrive_within:4},180000);
    for(const item of record.stash.items.filter(i=>!i.dropped)){
      const present=(await pack(ctx)).some(i=>signature(i)===signature(item));
      if(present){await freshPackItem(ctx,item);if(item.was_equipped&&!item.unused){await ctx.call('act',{agent:ctx.agent,verb:'unuse',target:item.id});item.unused=true;save();}await dropItem(ctx,item);}
      else {
        const floor=(await ctx.call('look',{agent:ctx.agent})).objects??[];
        if(!floor.some(i=>signature(i)===signature(item)))throw Error('unconfirmed_stash_drop_'+item.name);
      }
      item.dropped=true;save();
    }
    if(!record.refill?.full){
      if(jungleStashPlan(await pack(ctx),{classify:jungleItemClassifier()}).drop.length)throw Error('contraband_remains');
      await hop(ctx,2115,record);
    }
  }
  if(!record.refill?.full){
    const cups=(await pack(ctx)).filter(i=>/chalice of the rain/i.test(i.name));
    if(!cups.length&&record.refill?.before)await retrieve(ctx,{...record.refill.before,floor:record.refill.position});
    const cup=await singleCup(ctx);
    if(!record.refill)record.refill={room:2115,before:cup,position:location(await ctx.call('look',{agent:ctx.agent}))};
    save();await dropItem(ctx,cup);record.refill.cupDropped=true;save();
    await retrieve(ctx,{...cup,floor:record.refill.position});record.refill.cupRecovered=true;save();
    await fullCup(ctx);record.refill.full=true;save();
  }
  await hop(ctx,2013,record);
  const at=record.stash.position;
  await ctx.call('walk_to',{agent:ctx.agent,row:at.row,col:at.col,max_steps:100,arrive_within:4},180000);
  if(record.stash.keepItems)for(const item of record.stash.items.filter(i=>i.dropped&&(!i.recovered||i.was_equipped&&!i.reequipped))){
    if(!item.recovered){await retrieve(ctx,item,record.stash.items);item.recovered=true;save();}
    await restoreEquipment(ctx,item,save);
  }
  await hop(ctx,2000,record);record.refill.complete=true;save();
}
// DEFER THE REFILL (operator 2026-10-30: "add a little 'defer refill' to the chalice ride and use it with the refill deferred").
// deferRefill: true ends the ride at the second landing (2001, the Aerie Guest House) and never walks the jungle to refill:
// an escape, or an island so full of enemies that the operator does the town trips by hand. The cup is left as it is (a
// refill is a later errand); the receipt says refill_deferred.
export async function rideIslandCup(ctx,{evidenceDir='substrate/island-chalice',keepItems=true,queueBudgetMs=ISLAND_CONVOY_WAIT_MS,rideMode:asked='auto',deferRefill=false,pool=true}={}){
  if(!Number.isSafeInteger(queueBudgetMs)||queueBudgetMs<=0)throw Error('invalid_refill_queue_budget');
  const {agent,call,state}=ctx;
  await call('autopilot',{agent,action:'town_trip',op:'drop',hold_ms:0});
  const file=resolve(evidenceDir,agent+'-pending.json');mkdirSync(dirname(file),{recursive:true});
  if(existsSync(file)){
    const previous=JSON.parse(readFileSync(file,'utf8'));
    if(!previous.complete){
      previous.receipt=file;
      const save=()=>writeFileSync(file,JSON.stringify(previous,null,2));
      const room=(await call('look',{agent})).room?.num;
      const recovery=islandRideRecovery(previous,room);
      if(recovery==='second_sip'){
        previous.sips[0].landed??=location(await call('look',{agent}));save();
        if(!previous.pool&&pool!==false)await drinkPoolOfVigor(ctx,previous,save);
        await legTo(ctx,2001,previous,save);
      }
      // Island arrival proves both completed teleports without consuming more water.
      if(recovery==='refill'||recovery==='second_sip'){
        previous.sips[1].landed??=location(await call('look',{agent}));
        if(usedCup(previous)&&!deferRefill)await refillIslandCup(ctx,{record:previous,save,keepItems,queueBudgetMs});
        else if(deferRefill)previous.refill_deferred=true;
        previous.end=location(await call('look',{agent}));previous.complete=true;delete previous.failure;save();
        return {ok:true,evidence:file,recovered:true};
      }
      if(recovery==='not_started')
        writeFileSync(file.replace('-pending','-unstarted-'+Date.now()),JSON.stringify(previous,null,2));
      else throw Error('unfinished_island_ride_requires_observed_landing: '+file);
    }
  }
  // Confirm a full cup, or that this body can cast rescue twice, BEFORE walking or sipping.
  const mode=await rideMode(ctx,asked);
  const room=(await call('look',{agent})).room?.num;
  if(room!==27&&!(room>=2500&&room<=2509))throw Error('island_ride_requires_orc_cave_region');
  const record={format:'m59-island-chalice/1',at:new Date().toISOString(),agent,mode,receipt:file,start:location(await call('look',{agent})),sips:[],travel:[],complete:false};
  const save=()=>writeFileSync(file,JSON.stringify(record,null,2));state.islandChalice=record;save();
  try{
    if(room===27)await hop(ctx,2500,record);
    await prepareIslandSip(ctx,record,save);
    await legTo(ctx,2510,record,save);
    // Free vigor while we are standing at the spring anyway (operator, 2026-10-23); `pool: false` skips it.
    if(pool!==false)await drinkPoolOfVigor(ctx,record,save);else record.pool={skipped:'pool=false'};
    // A second sip (or cast) starts only after the first Rescue has landed.
    await legTo(ctx,2001,record,save);
    // A rescuer carries no cup, so there is nothing to refill.
    if(usedCup(record)&&!deferRefill)await refillIslandCup(ctx,{record,save,keepItems,queueBudgetMs});
    else if(deferRefill)record.refill_deferred=true;
    record.end=location(await call('look',{agent}));record.complete=true;save();
    writeFileSync(file.replace('-pending','-'+Date.now()),JSON.stringify(record,null,2));
    return {ok:true,evidence:file};
  }catch(e){record.failure=e.message;save();throw e;}
}
