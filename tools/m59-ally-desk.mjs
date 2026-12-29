// LEADING BOTS FROM THE GAME CLIENT: the plan desk's half of the Allies list, the order menu and
// typed orders in the debug client (docs/m59-ally-client.md).
//
// The orders themselves are m59-ally-orders.mjs, reached through the RTS gateway's own functions, in this
// process: same request checks, same commander lease, same broker. No gateway has to be running and no
// second port opens. This file adds three things: who the person at the client is, what their words mean,
// and what to tell them afterwards.
//
// WHO MAY LEAD. Only the person the broker says is playing that character, from that very client process.
// The request file alone proves nothing: anything on this PC could write one.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TWIN_ROOMS, placesOf, safeSpotsOf } from './m59-ally-data.mjs';
import { plain } from './m59-plain-words.mjs';
import { ScriptRuns } from './m59-script-runs.mjs';
import { BrokerReader, createAllyOrders, dispatchAllyRequest, dispatchCommanderRequest } from './m59-rts-gateway.mjs';
import { RoomSceneStore } from './m59-rts-scene.mjs';
import { LISTED_KINDS, allyRoster } from './m59-ally-orders.mjs';
import { createAlerts } from './m59-ally-alerts.mjs';
import { PERSON_KINDS } from './m59-person-orders.mjs';
import { movementMapFile } from './m59-map-path.mjs';
import { REMOTE_PID_BASE } from './m59-plan-relay.mjs';

const SEATED_MS = 6_000;       // a borrowed body shows as a person's by then, or the lease ended for another reason
const LEASE_MS = 20_000, BEAT_MS = 7_000, TICK_MS = 500;
const PLAYING_MS = 3_000;        // how old "the broker says you are playing" may be
const GONE_MS = 10_000;          // no request file for this long and the client is gone
const SHOWN_MS = 400;            // vitals alone, of the bots a visible client lists: a wound is on its screen within 2 s
const ROSTER_MS = 2_000, ROSTER_IDLE_MS = 5_000;
const ROSTER_BLIND_MS = 30_000;  // a client from before protocol 3 shows no allies; an order reads afresh anyway
const ANSWER_MS = 2_500;         // an order that takes longer to hand over is answered later
const STUCK_MS = 4_000;

const list = v => Array.isArray(v) ? v : [];
const fold = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const single = s => s.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');
const sameKind = (a, b) => fold(a) === fold(b) || single(fold(a)) === single(fold(b));
const apart = (a, b) => a && b ? Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) : 0;
const why = e => String(e?.message ?? e).slice(0, 300), sentence = (e, otherwise) => plain(why(e), otherwise);
const refuse = m => { throw Object.assign(new Error(m), { ours: true }); };      // already a sentence for the player

// ---------------------------------------------------------------- words
export const ORDER_WORDS = {
  follow: ['follow', 'come'], assist: ['assist', 'fight', 'help'], attack: ['attack', 'kill'], take: ['take', 'get', 'loot', 'fetch'],
  go: ['go'], hold: ['hold', 'stay', 'guard'], rest: ['rest', 'sit'], stand_down: ['stop', 'dismiss', 'as you were', 'stand down'],
  heal: ['heal'], cast: ['cast'], bring: ['bring'], safety: ['safety'],
};
const VERBS = Object.entries(ORDER_WORDS).flatMap(([kind, w]) => w.map(x => [x, kind])).sort((a, b) => b[0].length - a[0].length);
const EVERYONE = ['all', 'everyone', 'everybody'];
const USAGE = 'order <name, group, all or fleet> follow | assist | attack [all] <creature> | take [all] <item> | go here | go <room number> | hold | rest | heal [name] | cast <spell> [at <name>] | bring [<how many>] <item> | safety on, safety off | stop';
const startsWord = (text, word) => text === word || text.startsWith(word + ' ') || text.startsWith(word + ',');
const verbAt = (text, verbs = VERBS) => verbs.find(([w]) => startsWord(text, w));
// The words of protocol 5. An older client's typed line is read exactly as before, so these are never tried for it.
const WORDS5 = { retreat: ['retreat', 'flee'], buff: ['buff'], gear_up: ['gear up'], equip: ['equip', 'wear', 'wield', 'put on'], unequip: ['unequip', 'take off', 'remove'], use: ['use'], eat: ['eat'],
  buy: ['buy'], sell: ['sell'], bank: ['bank'], restock: ['restock'], receive: ['accept', 'receive'], give: ['give'], formation: ['formation', 'form'], passive: ['passive'], defensive: ['defensive'], aggressive: ['aggressive'],
  say: ['say'], tell: ['tell'] };
const VERBS5 = [...VERBS, ...Object.entries(WORDS5).flatMap(([kind, w]) => w.map(x => [x, kind]))].sort((a, b) => b[0].length - a[0].length);
const USAGE5 = `${USAGE} | retreat [<room number>] | buff | wear <item> | gear up | take off <item> | use <item> | eat [<item>] | buy [<n>] <item> | sell | bank | restock | accept [<n> <item>, <n> shillings] | give [<n>] <item> | formation line, column, wedge [here] | passive | defensive | aggressive | say <words> | tell <name> <words> | rest until recovered. "one of <who>" picks one, "then" before the order puts it after the others`;
const HOW_MANY = /^(?:me\s+)?(?:(\d{1,6})\s+)?(?:(?:the|a|an|some)\s+)?(.+)$/;

/** "all attack giant rat" -> { who: ['all'], kind: 'attack', ... }. `names` are the words that mean somebody. */
export function parseOrderLine(line, names = [], { version = 4 } = {}) {
  let rest = fold(line); const who = [], five = version >= 5, verbs = five ? VERBS5 : VERBS, usage = five ? USAGE5 : USAGE, how = {};
  const known = [...EVERYONE, 'fleet', ...names.map(fold)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (five && startsWord(rest, 'one') && !known.some(n => startsWord(rest, n))) { how.pick = 'one'; rest = rest.slice(3).trim().replace(/^of\s+/, ''); }
  while (rest) {
    if (five && startsWord(rest, 'then')) break;
    const exact = known.find(n => startsWord(rest, n));
    const word = /^[^\s,]+/.exec(rest)?.[0] ?? '';
    // Half a name is enough when it is only one person's, unless it is an order word.
    const half = exact || verbAt(rest, verbs) ? [] : known.filter(n => n.startsWith(word));
    if (half.length > 1) refuse(`"${word}" could be ${half.slice(0, 4).join(' or ')}`);
    const hit = exact ?? half[0];
    if (!hit) break;
    who.push(hit); rest = rest.slice((exact ?? word).length).trim();
    if (!rest.startsWith(',')) break;
    rest = rest.slice(1).trim();
  }
  if (five && startsWord(rest, 'then')) { how.mode = 'queue'; rest = rest.slice(4).trim(); }
  const verb = verbAt(rest, verbs);
  if (!verb) refuse(rest && !who.length ? `nobody here is called "${rest.split(' ')[0]}". ${usage}` : usage);
  const [word, kind] = verb; rest = rest.slice(word.length).trim();
  const out = { who: who.length ? who : ['all'], kind, ...how };
  if (five) {
    const said = String(line).trim().replace(/\s+/g, ' ').slice(-rest.length || Infinity), done = parseNew(out, rest, said, known);
    if (done) return done;
  }
  if (kind === 'attack' || kind === 'take') {
    const all = /^(?:all|every|each)\b\s*(?:of\s+)?(?:the\s+)?/.exec(rest);
    if (all) { out.kind += '_all'; rest = rest.slice(all[0].length); }
    rest = rest.replace(/^(?:the|a|an|this|that)\b\s*/, '');
    if (rest) out.name = rest;
  } else if (kind === 'bring') {
    const m = /^(?:me\s+)?(?:(\d{1,6})\s+)?(?:(?:the|a|an|some)\s+)?(.+)$/.exec(rest);
    if (!m) refuse('bring what? bring [<how many>] <item>');
    if (m[1]) out.amount = Number(m[1]); out.name = m[2];
  } else if (kind === 'go') {
    if (/^\d{1,6}$/.test(rest.replace(/^(?:to )?(?:room )?/, ''))) out.room = Number(/\d+/.exec(rest)[0]);
    else if (rest && rest !== 'here' && rest !== 'to me') refuse('go where? "go here" or "go <room number>"');
  } else if (kind === 'safety') { if (!['on', 'off'].includes(rest)) refuse('safety on, or safety off?'); out.on = rest === 'on'; }
  else if (kind === 'heal') { const at = rest.replace(/^me$/, ''); if (at) out.at = at; }
  else if (kind === 'cast') {
    const m = /^(.*?)(?:\s+(?:at|on)\s+(.+))?$/.exec(rest);
    if (!m[1]) refuse('cast what? cast <spell> [at <name>]');
    out.spell = m[1]; if (m[2]) out.at = m[2];
  } else if (rest && !/^(?:me|here|with me|us)$/.test(rest)) refuse(`"${rest}" after ${word} means nothing here. ${USAGE}`);
  return out;
}

/** The rest of a protocol 5 line; null when the word is an old one. `said` is `rest` as it was typed. */
function parseNew(out, rest, said, known) {
  const kind = out.kind, bare = () => { if (rest && !/^(?:me|here|now)$/.test(rest)) refuse(`"${rest}" after ${kind.replace('_', ' ')} means nothing here`); return out; };
  const counted = need => { const m = HOW_MANY.exec(rest); if (!m) { if (need) refuse(`${kind} what?`); return out; } if (m[1]) out.amount = Number(m[1]); out.name = m[2]; return out; };
  const named = () => { const n = rest.replace(/^(?:the|a|an|your|some)\s+/, ''); if (!n) refuse(`${kind === 'unequip' ? 'take off' : kind} what?`); out.name = n; return out; };
  switch (kind) {
    case 'retreat': { const n = /^(?:to )?(?:room )?(\d{1,6})$/.exec(rest); if (n) { out.room = Number(n[1]); return out; } return bare(); }
    case 'buff': out.kind = 'support'; out.what = 'buff'; return bare();
    case 'gear_up': out.kind = 'equip'; out.what = 'best'; return bare();
    case 'equip': case 'unequip': case 'use': return named();
    case 'eat': return rest ? named() : out;
    case 'buy': out.what = 'buy'; out.kind = 'errand'; if (!rest) refuse('buy what? buy [<how many>] <item>'); return counted(true);
    case 'sell': case 'bank': case 'restock': out.what = kind; out.kind = 'errand'; return bare();
    case 'receive': { const n = /^(\d{1,9}) shillings?$/.exec(rest); if (n) { out.shillings = Number(n[1]); return out; } return rest ? counted(true) : out; }
    case 'give': if (!rest) refuse('give what? give [<how many>] <item>'); return counted(true);
    case 'formation': { const m = /^(?:a |up in a |up )?(line|column|wedge)( here)?$/.exec(rest); if (!m) refuse('which formation? line, column or wedge'); out.shape = m[1]; if (m[2]) out.here = true; return out; }
    case 'passive': case 'defensive': case 'aggressive': out.stance = kind; out.kind = 'stance'; return bare();
    case 'say': if (!said) refuse('say what?'); out.text = said; return out;
    case 'tell': {
      const to = known.find(n => !EVERYONE.includes(n) && n !== 'fleet' && startsWord(rest, n)) ?? /^\S+/.exec(rest)?.[0] ?? '', text = said.slice(to.length).replace(/^[\s,]+/, '');
      if (!to || !text) refuse('tell whom what? tell <name> <words>');
      out.kind = 'say'; out.to = said.slice(0, to.length); out.text = text; return out;
    }
    case 'rest': if (/^(?:until|till) (?:recovered|healed|better)$/.test(rest)) { out.until = 'recovered'; return out; } return null;
    default: return null;
  }
}

const DOING = { go: 'going there', hold: 'holding', follow: 'following', assist: 'fighting beside you', attack: 'attacking', attack_all: 'attacking all',
  take: 'fetching', take_all: 'fetching all', cast: 'casting', rest: 'resting', bring: 'bringing', safety: 'setting their safety', stand_down: 'standing down',
  retreat: 'retreating', support: 'helping you', equip: 'putting on', unequip: 'taking off', use: 'using', eat: 'eating', errand: 'on an errand', receive: 'waiting for your trade', give: 'giving', formation: 'in formation', stance: 'setting their stance', say: 'speaking' };
const ASKED = { go: 'go there', hold: 'hold here', follow: 'follow me', assist: 'fight beside me', attack: 'attack', attack_all: 'attack all',
  take: 'take', take_all: 'take all', cast: 'cast', heal: 'heal', rest: 'rest', bring: 'bring me', safety: 'safety', stand_down: 'as you were',
  retreat: 'retreat', support: 'help me', equip: 'wear', unequip: 'take off', use: 'use', eat: 'eat', errand: 'errand', receive: 'take my trade', give: 'give me', formation: 'formation', stance: 'stance', say: 'say' };
const orderText = o => !o ? '' : [DOING[o.kind] + (o.name ? ` ${o.name}` : ''), o.detail].filter(Boolean).join(': ');

// THE LEASE THE DESK HOLDS, FOR THE SEAT CODE IN THIS PROCESS (tools/plans/seat.mjs, "Be one of my bots").
// It is found by the desk's own state of one client (`ctx.desk`, an object nobody outside this process has), so it is
// that player's lease or none. The token is not enumerable: JSON, a log line and a desk file do not show it.
const holders = new WeakMap();
/** { broker_pid, lease_token } of a bot this player leads just now, else null. The desk keeps it alive as long as it lasts. */
export async function heldLease(ctx, agent) { return await holders.get(ctx?.desk)?.(ctx, agent) ?? null; }

// A bot whose seat just ended has its keeper again after about ten seconds. Until then it cannot be led, and nothing is wrong.
const BACK_MS = 12_000, returned = new Map(), NOT_THERE = /lost contact|(?:is )?not in (?:the )?game|nothing is steering|(?:cannot be led|busy with something else)|cannot come now/i;
export const seatEnded = (agent, at = Date.now()) => { returned.set(agent, at); };
/** What to say of a refusal: the text itself, or that the bot is only on its way back. */
export const whileComingBack = (agent, text, at = Date.now()) => at - (returned.get(agent) ?? -Infinity) < BACK_MS && NOT_THERE.test(text) ? 'coming back, a moment' : text;

// ---------------------------------------------------------------- the desk's side
export function createAllyDesk({ fleet, now = Date.now, log = console.error, fetchImpl = fetch, makeOrders = null, loadMap = null,
  makeAlerts = createAlerts,
  dispatchAlly = dispatchAllyRequest,
  brokerUrl = `http://127.0.0.1:${Number(process.env.M59_PLAN_BROKER_PORT || process.env.M59_BROKER_PORT || 8901)}`, autoTick = true } = {}) {
  const played = new Map();                 // agent -> when a person last played it. Not in `orders`: there are none before the first order
  const people = new Map();                 // the person's own agent -> what they lead and what they were told
  let reader = null, orders = null, map = null, agentsKey = '', timer = null, counter = 0;
  const readMap = loadMap ?? (() => JSON.parse(readFileSync(movementMapFile(), 'utf8')));
  const theMap = () => map ??= readMap();
  const id = () => `desk-${now().toString(36)}-${++counter}-${randomBytes(4).toString('hex')}`;

  async function connect(agents) {
    const key = agents.join();
    if (reader && key === agentsKey) return reader;
    const probe = new BrokerReader({ brokerUrl, expectedFleet: fleet || 'default', fetchImpl });
    const game = (await probe.health()).game_server;
    if (!game) refuse('the fleet is not on one game server');
    if (reader) { for (const p of people.values()) await release(p); }        // the roster changed: start again
    reader = new BrokerReader({ brokerUrl, expectedFleet: fleet || 'default', fetchImpl, ordersEnabled: true, allowedAgents: agents,
      controlServer: { host: game.host, port: game.port }, controlToken: randomBytes(24).toString('hex') });
    agentsKey = key; orders = null;
    return reader;
  }
  // The map is read (20 MB) only when somebody really leads.
  const book = () => orders ??= makeOrders ? makeOrders(reader) : createAllyOrders(reader, { sceneStore: new RoomSceneStore(theMap()), map: theMap(), now, log });
  const binding = pid => ({ fleet: reader.expectedFleet, broker_pid: pid, server_host: reader.controlServer.host, server_port: reader.controlServer.port });

  /** Null when this is really the person playing, else why not. */
  async function notPlaying(ctx) {
    const c = ctx.client;
    const status = await reader.tool('pilot', { action: 'status' }, 8000);
    const row = list(status?.piloted).find(p => p.agent === c.agent && p.alive !== false);
    if (!row) return 'the harness does not see you playing this character yet';
    // A relayed client's pid means nothing here; the broker holds it by a lease from that machine instead.
    if (c.pid >= REMOTE_PID_BASE ? row.binding !== 'lease' : row.pid !== c.pid) return 'another client is playing this character';
    if (row.human_held === false) return 'Keeper has the controls; take them back first';
    return null;
  }

  // ---------------------------------------------------------------- the lease, one for each bot
  async function lead(p, wanted) {
    const refused = new Map();
    await Promise.all(wanted.filter(a => !p.held.has(a)).map(async agent => {
      try {
        const character = p.rows.find(r => r.agent === agent)?.character;
        if (!character) refuse('is not in the game');
        const state = await reader.readAggregateState([agent]);
        // The name and nothing else: a bot obeys the words of the one its lease is named after (m59-ally-talk.mjs).
        const { result } = await dispatchCommanderRequest(reader, 'acquire', { order_id: id(), ...binding(state.health.pid), generation: state.sequence,
          agents: [{ agent, character }], owner: p.character.slice(0, 80), lease_ms: LEASE_MS, interrupt_own_trip: true, pause_scripts: true }, { now: now() });
        const got = list(result?.agents)[0];
        if (!result?.lease_token || !got?.granted) refuse(got?.blocked_reason ?? 'cannot come now');
        p.held.set(agent, { token: result.lease_token, character, pid: state.health.pid, until: now() + LEASE_MS, beatAt: now() });
      } catch (e) { refused.set(agent, whileComingBack(agent, sentence(why(e).replace(/^agent /, ''), 'cannot come now'), now())); }
    }));
    if (p.held.size) startTimer();
    return refused;
  }
  const leaseBody = (agent, l) => ({ order_id: id(), ...binding(l.pid), agents: [{ agent, character: l.character }], lease_token: l.token });
  async function letGo(p, agent) {
    const l = p.held.get(agent); if (!l) return;
    p.held.delete(agent); p.told.delete(agent);
    await dispatchCommanderRequest(reader, 'release', leaseBody(agent, l)).catch(() => {});   // it lapses by itself in 20 s
  }
  const release = p => Promise.all([...p.held.keys()].map(a => letGo(p, a)));
  async function beat(p) {
    await Promise.all([...p.held].filter(([, l]) => now() - l.beatAt >= BEAT_MS).map(async ([agent, l]) => {
      l.beatAt = now();
      let lost = null;
      try {
        const { result } = await dispatchCommanderRequest(reader, 'heartbeat', { ...leaseBody(agent, l), lease_ms: LEASE_MS });
        const a = list(result?.agents)[0];
        if (a?.granted === false) lost = a.blocked_reason ?? 'no longer yours to lead'; else l.until = now() + LEASE_MS;
      } catch (e) { if (now() > l.until || /lease|restart/i.test(why(e))) lost = why(e); }
      if (lost && p.held.get(agent) === l && l.lent) lentOut(p, agent, lost);
      else if (lost && p.held.get(agent) === l) { p.held.delete(agent); p.told.delete(agent); tell(p, agent, `no longer listens: ${plain(lost, 'the harness took them back')}`, false); }
    }));
  }

  // The lease ends when the seat is taken. That is no loss to tell of; whether it was so, the next reads show.
  function lentOut(p, agent, lost) { p.held.delete(agent); p.told.delete(agent); p.lent.set(agent, { at: now(), lost }); }
  function seated(p) {
    const person = a => p.rows.find(r => r.agent === a)?.driver === 'person';
    for (const [agent, l] of [...p.held]) if (l.lent && person(agent)) lentOut(p, agent, null);
    for (const [agent, l] of [...p.lent]) {
      if (!p.held.has(agent) && !person(agent)) { if (now() - l.at < SEATED_MS) continue; if (l.lost) { tell(p, agent, `no longer listens: ${plain(l.lost, 'the harness took them back')}`, false); flush(p); } }
      p.lent.delete(agent);
    }
  }
  async function lend(ctx, agent) {
    const p = people.get(ctx.client?.agent), l = p?.held.get(agent), good = () => p.pid === ctx.client.pid && !p.denied && agent !== p.agent && p.held.get(agent) === l && !l.letGo && now() < l.until;
    if (!l || !good() || await notPlaying(ctx) || !good()) return null;
    l.lent = true;
    return Object.defineProperty({ broker_pid: l.pid }, 'lease_token', { value: l.token, enumerable: false });
  }

  // ---------------------------------------------------------------- what the person is told later
  const nameOf = (p, agent) => p.rows.find(r => r.agent === agent)?.character ?? agent;
  function tell(p, agent, text, ok) { const key = `${ok ? 1 : 0}${text}`; p.news.set(key, [...p.news.get(key) ?? [], nameOf(p, agent)]); }
  function flush(p) {
    for (const [key, names] of p.news) p.notice(`${names.join(', ')}: ${key.slice(1)}`, key[0] === '1');
    p.news.clear();
  }
  function watch(p) {
    for (const [agent, l] of p.held) {
      const s = orders.state(agent), told = p.told.get(agent) ?? {}; p.told.set(agent, told);
      for (const r of [...s.recent].reverse()) {
        if (!p.sent.delete(r.order_id) && !p.sent.delete(`${r.order_id} ${agent}`)) continue;                     // told once
        if (r.kind === 'stand_down') { if (!s.order) l.letGo = true; } else if (['done', 'failed'].includes(r.state)) tell(p, agent, r.detail ?? r.state, r.state === 'done');
      }
      const o = s.order;
      if (alertsOf(p)) continue;                                        // protocol 5 has rows of its own for these
      if (o?.state === 'stuck' && told.stuck !== o.order_id + o.detail && now() - o.changed_at >= STUCK_MS) { told.stuck = o.order_id + o.detail; tell(p, agent, o.detail ?? 'stuck', false); }
      const row = p.rows.find(r => r.agent === agent), alert = row?.alerts.find(a => a.kind !== 'stuck')?.text ?? '';
      if (alert && alert !== told.alert) tell(p, agent, alert.toUpperCase(), false);
      told.alert = alert;
    }
  }

  // ONE EVENT FOR ONE HAPPENING, and what the bots he leads said to him: two lists of twenty (protocol 5).
  const alertsOf = p => p.client?.version >= 5 ? p.alerts ??= makeAlerts() : null;
  const noteAlerts = p => { try { alertsOf(p)?.note(p.rows.filter(r => r.driver !== 'person' || r.health), now(), p.world?.contact_at, { coming: p.world?.coming, gone: p.world?.gone, out: p.world?.out, broker: p.world?.health?.pid }); } catch (e) { log(`[allies] alerts: ${why(e)}`); } };
  function hearTalk(p) {
    for (const l of list(orders?.talk?.list?.())) if (p.held.has(l.agent) && !p.heard.has(l.id)) { p.heard.add(l.id); p.talk = [...p.talk, l].slice(-20); }
    if (p.heard.size > 400) p.heard = new Set([...p.heard].slice(-100));
  }

  let ticking = false;
  async function tick() {
    if (ticking || !orders) return;
    ticking = true;
    try {
      for (const p of people.values()) if (now() - p.seenAt > GONE_MS || p.denied) await release(p);   // nobody at that keyboard any more
      if (orders.active) await orders.tick();
      for (const p of people.values()) {
        if (!p.held.size) { flush(p); continue; }
        watch(p); hearTalk(p); await beat(p); flush(p);
        await Promise.all([...p.held].filter(([, l]) => l.letGo).map(([a]) => letGo(p, a)));
      }
      for (const p of people.values()) if (p.asked.size && now() - p.readAt >= ROSTER_MS && !p.reading) { p.readAt = now(); p.reading = refresh(p, { client: p.client }).catch(() => {}).finally(() => { p.reading = null; }); }
      if (!orders.active && ![...people.values()].some(p => p.held.size || p.asked.size)) { clearInterval(timer); timer = null; }
    } catch (e) { log(`[allies] ${why(e)}`); } finally { ticking = false; }
  }
  function startTimer() { if (autoTick && !timer) { timer = setInterval(tick, TICK_MS); timer.unref?.(); } }

  // ---------------------------------------------------------------- reading
  async function refresh(p, ctx) {
    const mates = p.agents.filter(a => a !== p.agent);
    await connect(p.agents); p.link = { state: 'up', since: p.link?.state === 'up' ? p.link.since : now(), why: null };
    if (now() - p.playingAt > PLAYING_MS) {
      const first = !p.playingAt || !!p.denied, asked = notPlaying(ctx).then(no => { p.denied = no; }); p.playingAt = now();
      if (first) await asked; else asked.catch(() => { p.playingAt = 1; });      // known a moment ago: the list does not wait for it
    }
    if (p.denied) { p.rows = []; return; }
    p.world = await reader.allyState(mates.length ? mates : p.agents);
    if (!p.world) refuse('this broker is too old to lead bots through');
    p.ownRoom = Number(list(p.world.people).find(x => x.agent === p.agent)?.room?.num) || null;
    p.world.people = list(p.world.people).filter(x => x.agent !== p.agent);
    p.rows = allyRoster(p.world, orders, { agents: mates, played, now: now() });
    p.problem = null; noteAlerts(p); seated(p); heardFrom(p);
  }
  // THE BARS, BETWEEN TWO READS. The full read asks every keeper of the fleet for its whole state, so it stays at
  // two seconds. This one asks only the listed bots, and only for three numbers (broker GET /rts/v1/vitals).
  function shown(p) {
    const agents = p.rows.filter(r => r.driver !== 'person').map(r => r.agent);
    if (!agents.length || p.bars || p.denied || !p.world || now() - (p.barsAt ?? 0) < SHOWN_MS) return;
    p.barsAt = now();
    p.bars = reader.allyVitals(agents).then(got => {
      if (!got || !p.world || got.broker_pid !== p.world.health?.pid) return;
      let any = false; p.world.coming = got.coming ?? p.world.coming; p.world.gone = got.gone ?? p.world.gone; p.world.out = got.out ?? p.world.out; p.world.contact_at ??= {};
      for (const [agent, v] of Object.entries(got.vitals)) {
        p.world.contact_at[agent] = v.seen_at;
        const look = p.world.looks?.[agent]; if (!look || look.error || !(v.seen_at > (p.world.seen_at?.[agent] ?? 0))) continue;
        look.vitals = { ...look.vitals, health: v.health, mana: v.mana, vigor: v.vigor }; (p.world.seen_at ??= {})[agent] = v.seen_at; any = true;
      }
      if (any && p.rows.length) p.rows = allyRoster(p.world, orders, { agents: p.agents.filter(a => a !== p.agent), played, now: now() });
      noteAlerts(p);                                    // also when nothing came: who has stopped answering is told by this
    }).catch(() => {}).finally(() => { p.bars = null; });
  }
  // What the people who were asked made of it: told once, when it is over.
  function heardFrom(p) {
    for (const row of p.rows) for (const r of row.recent) {
      if (!p.asked.has(r.order_id)) continue;
      p.asked.delete(r.order_id);
      if (r.state !== 'replaced') p.notice(`${row.character}: ${r.detail || r.state}`, r.state === 'completed');
    }
    for (const [key, at] of p.asked) if (now() - at.at > 5 * 3_600_000) p.asked.delete(key);
  }
  async function ask(p, agent, order) {
    const order_id = id();
    const o = (await reader.personOrders('ask', { id: order_id, agent, order, from: p.character, ...(order.kind === 'formation' ? { heading: book().facingOf?.(p.character) } : {}) })).order;
    if (order.kind !== 'stand_down') { p.asked.set(order_id, { at: now(), agent, order }); startTimer(); }
    return o;
  }

  // ---------------------------------------------------------------- the page that is open (protocol 4)
  // Each is read behind the pass that asks, so that a slow broker never holds up an answer.
  function behind(p, key, every, read) {
    const k = p.pages[key] ??= { at: 0, value: null, pending: null };
    if (!k.pending && now() - k.at >= every) { k.at = now(); k.pending = read().then(v => { k.value = v; }, e => { k.failed?.(e); }).finally(() => { k.pending = null; }); k.pending.catch(() => {}); }
    return k.value;
  }
  function checkLink(p) {
    behind(p, 'link', 1000, async () => {
      const probe = reader ?? new BrokerReader({ brokerUrl, expectedFleet: fleet || 'default', fetchImpl });
      try { await probe.link(); p.linkOk = now(); if (p.link?.state !== 'up') p.link = { state: 'up', since: now(), why: null }; }
      catch (e) { if (p.link?.state !== 'lost' && now() - (p.linkOk ?? 0) > 3000) p.link = { state: 'lost', since: now(), why: sentence(e, 'no word from the harness') }; }
    });
    return p.link;
  }
  function sheet(p, ctx) {
    const c = ctx.client, out = { link: checkLink(p), me: own(ctx) };
    const want = new Map(list(c.queries).map(q => [q.what, q.arg]));
    for (const k of Object.keys(p.pages)) if (k.startsWith('detail:') && k !== 'detail:' + want.get('detail')) delete p.pages[k];
    if (c.version >= 5) Object.assign(out, { kinds: { bots: LISTED_KINDS, people: PERSON_KINDS }, room: p.denied ? null : theRoom(p), alerts: p.denied ? [] : list(p.alerts?.list()), talk: p.denied ? [] : p.talk });
    if (p.denied) return out;
    const agent = want.get('detail');
    if (agent && p.rows.some(r => r.agent === agent)) {
      const key = 'detail:' + agent, v = behind(p, key, 1000, () => reader.allyDetail(agent));
      p.pages[key].failed = () => { p.pages[key].value = { agent }; };
      if (v) out.detail = v;
    } else if (agent) out.detail = { agent };
    const room = want.has('safe') || want.has('places') ? theRoom(p) : null;
    if (want.has('safe')) out.safe = room === null ? { state: 'unknown', why: 'the harness cannot tell which room you are in' } : safeSpotsOf(theMap(), { room });
    if (want.has('places')) out.places = placesOf(theMap(), { q: want.get('places'), from: room, limit: 1000 });
    if (want.has('runs')) out.runs = scriptsFor(ctx).runs().runs;
    return out;
  }
  const theRoom = p => { const w = p.client.place, key = w ? `${w.resource}:${w.security}` : ''; if (p.roomKey !== key || p.roomNum === null) { p.roomKey = key; p.roomNum = roomOf(p); } return p.roomNum; };

  // MY OWN SETTINGS: whether I take orders, and what others see of me. One small file, which the broker reads.
  const parts = ['pack', 'vault', 'abilities', 'vitals'], shareFile = ctx => join(ctx.dir, 'share', `${ctx.client.agent}.json`);
  function settings(ctx) {
    let v = null; try { v = JSON.parse(readFileSync(shareFile(ctx), 'utf8')); } catch { /* the defaults */ }
    if (v?.character !== ctx.client.character) v = null;
    return { accepting: v?.accepting !== false, share: Object.fromEntries(parts.map(k => [k, v?.[k] === true])) };
  }
  function keep(ctx, s) {
    const file = shareFile(ctx), own = s.share.vitals && ctx.client.vitals ? { own: { at: now(), ...ctx.client.vitals } } : {};
    mkdirSync(join(ctx.dir, 'share'), { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify({ character: ctx.client.character, accepting: s.accepting, ...s.share, ...own })); renameSync(file + '.tmp', file);
  }
  function own(ctx) {
    if (!ctx.dir) return null;
    const s = settings(ctx);
    if (s.share.vitals && ctx.client.vitals) try { keep(ctx, s); } catch { /* read again next second */ }
    return s;
  }
  function setOwn(ctx, change) {
    if (!ctx.client.agent || !ctx.dir) return { ok: false, message: 'this account is not in the fleet' };
    const s = settings(ctx), next = { accepting: change.accepting ?? s.accepting, share: { ...s.share, ...change.share } };
    keep(ctx, next);
    const on = parts.filter(k => next.share[k]);
    return { ok: true, message: change.share ? `others see: ${on.join(', ') || 'nothing'}` : next.accepting ? 'orders are shown to you' : 'orders are not shown to you' };
  }

  // SCRIPTS, on the fleet's bots and never on somebody at a keyboard. Bots this person leads go back first.
  let runs = null, runsCtx = null;
  function scriptsFor(ctx) {
    runsCtx = ctx;
    return runs ??= new ScriptRuns({ fleet, substrate: ctx.substrate, harness: ctx.harness, controlUrl: brokerUrl + '/', log,
      agents: () => runsCtx.agents.filter(a => a.agent !== runsCtx.client.agent || runsCtx.control === 'keeper' && runsCtx.keeperRegistered === true),
      state: async agents => {
        const p = people.get(runsCtx.client.agent); await connect(runsCtx.agents.map(a => a.agent).slice(0, 40));
        const w = await reader.allyState(agents);
        return Object.fromEntries(agents.map(a => { const k = w?.control?.[a] ?? {}; return [a, { person: k.holder === 'person', led: k.lease_state === 'active' && !p?.held.has(a) ? k.owner ?? 'somebody else' : null }]; }));
      },
      handBack: async agents => { const p = people.get(runsCtx.client.agent); if (p) await Promise.all(agents.map(a => letGo(p, a))); } });
  }

  function person(ctx) {
    const c = ctx.client;
    let p = people.get(c.agent);
    if (!p || p.pid !== c.pid) {
      if (p && now() - p.seenAt < GONE_MS && p.held.size) return p;               // two clients for one character: the first keeps it
      p = { agent: c.agent, pid: c.pid, held: new Map(), lent: new Map(), told: new Map(), news: new Map(), sent: new Set(), asked: new Map(), talk: [], heard: new Set(), alerts: null, pages: {}, link: { state: 'up', since: now(), why: null }, linkOk: now(), rows: [], world: null, playingAt: 0, readAt: 0, denied: 'asking the harness', problem: null };
      people.set(c.agent, p);
    }
    p.character = c.character; p.seenAt = now(); p.client = c; p.agents = ctx.agents.map(a => a.agent).filter(a => /^[A-Za-z0-9_-]{1,64}$/.test(a)).slice(0, 40);
    if (!p.agents.includes(p.agent)) p.agents = [p.agent, ...p.agents.slice(0, 39)];
    const st = ctx.desk; holders.set(st, lend);
    p.notice = (text, ok) => { st.noticeSeq = Math.max(now(), (st.noticeSeq ?? 0) + 1); st.notices = [...st.notices ?? [], { seq: st.noticeSeq, ok, text }].slice(-12); };
    return p;
  }
  /** Called every desk pass. Never waits: the pass must answer the client within a second or two. */
  function see(ctx) {
    if (!ctx.client.agent) return null;
    const p = person(ctx);
    if (p.pid !== ctx.client.pid) return { ...p, rows: [], denied: 'another client is playing this character' };
    if (!p.reading && now() - p.readAt >= (p.held.size ? ROSTER_MS : ctx.client.version < 3 ? ROSTER_BLIND_MS : ctx.client.visible ? ROSTER_MS : ROSTER_IDLE_MS)) {
      p.readAt = now();
      // One read that failed is not an empty fleet: the list stays until a second one fails too.
      p.reading = refresh(p, ctx).then(() => { p.missed = 0; }, e => {
        p.missed = (p.missed ?? 0) + 1; log(`[allies] read: ${why(e)}`);
        if (p.missed > 1 || !p.rows.length) { p.problem = sentence(e, 'no word from the harness'); p.rows = []; }
      }).finally(() => { p.reading = null; });
    }
    if (ctx.client.visible && ctx.client.version >= 4) shown(p);
    if (p.held.size || p.asked.size) focus(p, ctx.client).catch(e => log(`[allies] focus: ${why(e)}`));
    return p;
  }
  // "My target is this one now", for everybody fighting beside this person. Never another player.
  async function focus(p, c) {
    const t = c.target && !c.room.some(o => o.id === c.target.id) ? c.target : null;
    if ((t?.id ?? null) === (p.focus ?? null)) return;
    p.focus = t?.id ?? null;
    for (const r of p.rows) if (r.driver === 'person' && r.order?.kind === 'assist' && p.asked.has(r.order.order_id))
      await ask(p, r.agent, { kind: 'assist', leader: c.character, ...(t ? { target_id: t.id, target_name: t.name } : {}) }).catch(() => {});
    for (const l of p.held.values()) await dispatchAlly(reader, book(), 'focus', { order_id: id(), lease_token: l.token, target: t ? { id: t.id, name: t.name } : null });
  }

  // ---------------------------------------------------------------- from words to orders
  function roomOf(p) {
    const w = p.client.place; if (!w) return null;
    const seen = roomOfCheap(p); if (seen !== null) return seen;
    const same = Object.values(theMap().rooms ?? {}).filter(r => r.roo?.security === w.security).map(r => Number(r.num));
    return same.length === 1 ? same[0] : same.includes(p.ownRoom) ? p.ownRoom : null;       // twins share a map file: say so rather than guess
  }
  const objects = (p, room) => { const seen = new Map();
    for (const l of Object.values(p.world?.looks ?? {})) if (Number(l?.room?.num) === room) for (const o of list(l.objects)) seen.set(o.id, o);
    return [...seen.values()]; };
  function listeners(p, who, room) {
    const out = new Set();
    for (const w of who.map(fold)) {
      const bots = p.rows.filter(r => r.driver === 'bot');
      if (w === 'fleet') bots.forEach(r => out.add(r.agent));
      // "Everyone" is who is here or already with you, not twenty characters at work in other towns.
      else if (EVERYONE.includes(w)) bots.filter(r => p.held.has(r.agent) || room !== null && r.room?.num === room).forEach(r => out.add(r.agent));
      else {
        const group = p.client.groups.find(g => fold(g.name) === w);
        const names = group ? group.members.map(fold) : [w];
        const hit = p.rows.filter(r => names.includes(fold(r.character)) || names.includes(fold(r.agent)));
        if (!hit.length) refuse(group ? `nobody in the group ${group.name} is in your fleet` : `there is no "${w}" in your fleet`);
        hit.forEach(r => out.add(r.agent));
      }
    }
    if (!out.size) refuse('no bots are in this room with you. "order fleet ..." calls all of them, or use a name');
    return [...out];
  }
  /** One order for each bot: { agent: order }. `not` collects who cannot, and why. */
  function build(p, r, agents, room, not) {
    const c = p.client, k = r.kind, people = new Set(c.room.map(o => o.id));
    const each = f => new Map(agents.map(a => [a, f(a)]).filter(([, o]) => o));
    const here = () => room ?? refuse('the harness cannot tell which room you are in');
    const target = r.id ? { id: r.id, name: r.name } : !r.name && c.target ? c.target : null;
    const creature = t => { if (people.has(t.id) || objects(p, room).some(o => o.id === t.id && o.is_player)) refuse('attack orders are for creatures, not for players'); return t; };
    // The name as the game writes it, from what the bots see; "rats" is "rat".
    const called = (can, name) => objects(p, room).find(o => o.is_player !== true && list(o.can).includes(can) && sameKind(o.name, name))?.name ?? name;
    const nearest = (can, name) => objects(p, room).filter(o => o.is_player !== true && list(o.can).includes(can) && sameKind(o.name, name))
      .sort((a, b) => apart(a, c.place) - apart(b, c.place))[0] ?? refuse(`there is no ${name} here that your bots can see`);
    if (k === 'follow') return each(() => ({ kind: k, leader: c.character }));
    if (k === 'assist') { const t = c.target && !people.has(c.target.id) ? c.target : null; p.focus = t?.id ?? null;
      return each(() => ({ kind: k, leader: c.character, ...(t ? { target_id: t.id, target_name: t.name } : {}) })); }
    if (k === 'attack' || k === 'take') {
      const t = target ?? nearest(k === 'attack' ? 'attack' : 'get', r.name ?? refuse(`${k} what? Name it, or select it first`));
      if (k === 'attack') creature(t);
      // One item is one errand: the nearest listener goes, not all of them.
      const spot = objects(p, room).find(o => o.id === t.id) ?? c.place;
      r.name = t.name;
      if (k === 'take') agents = [agents.map(a => p.rows.find(x => x.agent === a)).sort((a, b) => apart(a.at, spot) - apart(b.at, spot))[0].agent];
      return each(() => ({ kind: k, room: here(), target_id: t.id, ...(k === 'attack' ? { name: t.name } : {}) }));
    }
    if (k === 'attack_all' || k === 'take_all') {
      const name = r.name ?? c.target?.name ?? refuse(`${ASKED[k]} what? Name it, or select one first`);
      if (k === 'attack_all' && target) creature(target);
      return each(() => ({ kind: k, name: called(k === 'attack_all' ? 'attack' : 'get', name) }));
    }
    if (k === 'go') {
      if (r.room) return each(() => ({ kind: k, room: r.room }));
      const at = r.col ? r : c.place ?? refuse('the client did not say where you stand');
      return each(() => ({ kind: k, room: here(), col: at.col, row: at.row }));
    }
    if (k === 'bring') {
      const has = a => list(p.world?.inventory?.[a]).filter(i => sameKind(i.name, r.name)), some = agents.filter(a => has(a).length);
      // One bot brings it: of several, the nearest that has it. Of nobody known to have it, whoever was named says so.
      const near = a => { const x = p.rows.find(y => y.agent === a); return x?.room?.num === room ? apart(x.at, c.place) : 1000; };
      const [one] = (some.length ? some : agents).sort((a, b) => near(a) - near(b));
      if (!some.length && agents.length > 1) refuse(`none of them has ${r.name}`);
      agents = [one]; r.name = has(one)[0]?.name ?? r.name;
      return each(() => ({ kind: k, item: r.name, leader: c.character, ...(r.amount ? { amount: r.amount } : {}) }));
    }
    if (k === 'heal' || k === 'cast') {
      let at = r.id ? { id: r.id, name: r.name } : null;
      const said = fold(r.at ?? '');
      if (!at && ['target', 'my target', 'it'].includes(said)) at = c.target ?? refuse('you have no target selected');
      else if (!at && said && said !== 'me') { const row = p.rows.find(x => fold(x.character) === said && x.object_id), o = row ? null : [...c.room, ...objects(p, room)].find(x => sameKind(x.name, said));
        at = row ? { id: row.object_id, name: row.character } : o ?? refuse(`there is no ${r.at} here`); }
      else if (!at && (said === 'me' || k === 'heal')) at = { id: c.player_id, name: c.character };
      return each(a => {
        if (p.rows.find(x => x.agent === a)?.driver === 'person') {      // only they know their spells
          if (k === 'heal') { not.set(a, 'name the spell for a person: cast <spell> at <name>'); return null; }
          return { kind: 'cast', room: here(), spell: r.spell, ...(at ? { target_id: at.id } : {}) };
        }
        const known = list(p.world?.spells?.[a]);
        const spell = k === 'cast' ? known.find(s => fold(s.name) === fold(r.spell))
          : ['major heal', 'heal', 'minor heal'].map(n => known.find(s => fold(s.name) === n)).find(Boolean);
        if (!spell) { not.set(a, k === 'heal' ? 'knows no healing spell' : `does not know ${r.spell}`); return null; }
        if (spell.targets && !at) { not.set(a, `${spell.name} needs a target: cast ${spell.name} at <name>`); return null; }
        const mine = p.rows.find(x => x.agent === a);
        if (at && mine?.object_id === at.id) { not.set(a, 'cannot cast that at themselves from here'); return null; }
        return { kind: 'cast', room: spell.targets ? here() : mine?.room?.num ?? here(), spell: spell.name, ...(spell.targets ? { target_id: at.id } : {}) };
      });
    }
    if (k === 'safety') return each(() => ({ kind: k, on: r.on }));
    if (c.version >= 5) { const made = buildNew(p, r, room, each, not); if (made) return made; }
    if (['hold', 'rest', 'stand_down'].includes(k)) return each(() => ({ kind: k }));
    return refuse(`unknown order "${k}"`);
  }

  /** The kinds of protocol 5. Null for an old one. */
  function buildNew(p, r, room, each, not) {
    const c = p.client, k = r.kind, me = { leader: c.character }, some = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    const person = a => p.rows.find(x => x.agent === a)?.driver === 'person';
    // The item as the game writes it, from the pack of the one who is asked; "herbs" is "herb".
    const item = a => r.name === undefined ? undefined : list(p.world?.inventory?.[a]).find(i => sameKind(i.name, r.name))?.name ?? r.name;
    switch (k) {
      case 'retreat': return each(() => some({ kind: k, room: r.room }));
      case 'support': if (!['heal', 'buff'].includes(r.what)) refuse('help how? heal or buff'); return each(() => ({ kind: k, ...me, what: r.what }));
      case 'equip': if (r.what !== 'best' && !r.name) refuse('wear what?'); return each(a => r.name ? { kind: k, item: item(a) } : { kind: k, what: 'best' });
      case 'unequip': case 'use': if (!r.name) refuse(`${ASKED[k]} what?`); return each(a => ({ kind: k, item: item(a) }));
      case 'eat': return each(a => some({ kind: k, item: item(a) }));
      case 'errand':
        if (!['buy', 'sell', 'bank', 'restock'].includes(r.what)) refuse('which errand? buy, sell, bank or restock');
        if (r.what === 'buy' && !r.name) refuse('buy what?');
        return each(() => some({ kind: k, what: r.what, ...(r.what === 'buy' ? { item: r.name, amount: r.amount ?? 1 } : {}), bank_rest: r.bank_rest }));
      case 'receive': return each(() => some({ kind: k, ...me, item: r.name, amount: r.amount, shillings: r.shillings }));
      case 'give': if (!r.name) refuse('give what?');
        return each(a => { if (!person(a)) { not.set(a, 'is a bot: use bring'); return null; } return some({ kind: k, ...me, item: r.name, amount: r.amount }); });
      case 'formation': {
        if (!['line', 'column', 'wedge'].includes(r.shape)) refuse('which formation? line, column or wedge');
        const at = r.col ? { col: r.col, row: r.row } : r.here ? c.place && { col: c.place.col, row: c.place.row } : null;
        if (r.here && !at) refuse('the client did not say where you stand');
        return each(() => some({ kind: k, ...me, shape: r.shape, facing: r.facing ?? c.place?.facing ?? undefined, ...at }));
      }
      case 'stance': if (!['passive', 'defensive', 'aggressive'].includes(r.stance)) refuse('which stance? passive, defensive or aggressive'); return each(() => ({ kind: k, stance: r.stance }));
      case 'say': if (!r.text) refuse('say what?'); if (r.text.length > 200) refuse('that is too long: 200 characters at most'); return each(() => some({ kind: k, text: r.text, to: r.to }));
      case 'rest': return each(() => some({ kind: k, until: r.until }));
      default: return null;
    }
  }

  /** One request for several bots, a lease for each: a formation, or "one of you". */
  async function together(p, agents, order, more = {}) {
    const order_id = id(), leases = Object.fromEntries(agents.map(a => [a, p.held.get(a).token]));
    for (const a of agents) p.sent.add(`${order_id} ${a}`);
    return dispatchAlly(reader, book(), 'orders', { order_id, broker_pid: p.held.get(agents[0]).pid, agents, leases, order, ...more });
  }
  /** Which one: the harness chooses among those that can. Only the chosen one changes what it does, and the others go back to their work. */
  async function pickOne(p, each, not) {
    const before = new Set(p.held.keys());
    for (const [a, reason] of await lead(p, [...each.keys()])) { each.delete(a); not.set(a, reason); }
    if (!each.size) return;
    const orders = [...each.values()], first = JSON.stringify(orders[0]);
    // Orders that differ from bot to bot (each its own spell) cannot be one request: then the nearest does it.
    const near = a => { const x = p.rows.find(r => r.agent === a); return x?.room?.num === theRoom(p) ? apart(x.at, p.client.place) : 1000; };
    let chosen = null;
    try {
      const alike = orders.every(o => JSON.stringify(o) === first), agents = alike ? [...each.keys()] : [[...each.keys()].sort((a, b) => near(a) - near(b))[0]];
      const got = await together(p, agents, each.get(agents[0]), agents.length > 1 ? { pick: 'one' } : {});
      chosen = got.picked ?? got.orders?.[0]?.agent ?? agents[0]; not.clear();
    } finally {
      for (const a of [...each.keys()]) if (a !== chosen) { each.delete(a); if (!before.has(a)) await letGo(p, a); }
    }
  }

  async function give(p, args, ctx) {
    await p.reading;
    p.readAt = now(); await refresh(p, ctx);              // who is where now, not two seconds ago
    if (p.denied) refuse(p.denied);
    const five = p.client.version >= 5, r = args.line === undefined ? menuOrder(args, five)
      : parseOrderLine(args.line, [...p.rows.flatMap(x => [x.character, x.agent]).filter(Boolean), ...p.client.groups.map(g => g.name)], { version: p.client.version });
    const room = roomOf(p), not = new Map(), queued = r.mode === 'queue' ? { mode: 'queue' } : {};
    let wanted = listeners(p, r.who, room);
    if (r.pick) {
      wanted = wanted.filter(a => p.rows.some(x => x.agent === a && x.driver === 'bot')); if (!wanted.length) refuse('only bots can be picked from');
      if (r.kind === 'heal' && !r.id && ['', 'me'].includes(fold(r.at ?? ''))) Object.assign(r, { kind: 'support', what: 'heal' });
    }
    if (r.kind === 'stand_down') { const under = a => p.held.has(a) || p.rows.some(x => x.agent === a && x.driver === 'person' && x.order); if (wanted.some(under)) wanted = wanted.filter(under); else refuse('they are not under your orders'); }
    const each = build(p, r, wanted, room, not);
    const persons = new Set(p.rows.filter(x => x.driver === 'person').map(x => x.agent)), said = [];
    if (r.pick) await pickOne(p, each, not);
    // Bots stand in the first places and people after them, so who comes is settled before anybody is asked.
    const ranks = r.kind === 'formation' ? [...each.keys()].filter(a => !persons.has(a)) : [];
    if (ranks.length) {
      for (const [a, reason] of await lead(p, ranks)) { each.delete(a); not.set(a, reason); }
      const come = ranks.filter(a => each.has(a));
      if (come.length) try { for (const x of list((await together(p, come, each.get(come[0]), queued)).refused)) { each.delete(x.agent); not.set(x.agent, sentence(x.error)); } }
      catch (e) { for (const a of come) { each.delete(a); not.set(a, sentence(e)); } }
      let place = come.length; for (const a of each.keys()) if (persons.has(a)) each.set(a, { ...each.get(a), first_place: ++place });
    }
    for (const a of [...each.keys()]) if (persons.has(a)) {
      const row = p.rows.find(x => x.agent === a);
      if (!row.askable) { each.delete(a); not.set(a, 'takes no orders'); continue; }
      if (r.mode === 'queue' && row.order) { each.delete(a); not.set(a, 'takes one order at a time'); continue; }
      try { await ask(p, a, each.get(a)); said.push(a); } catch (e) { each.delete(a); not.set(a, sentence(e)); }
    }
    const single = r.pick || ranks.length ? [] : [...each.keys()].filter(a => !persons.has(a));
    for (const [a, reason] of await lead(p, single)) { each.delete(a); not.set(a, reason); }
    await Promise.all([...each].filter(([a]) => single.includes(a)).map(async ([agent, order]) => {
      const l = p.held.get(agent), order_id = id();
      try {
        p.sent.add(order_id); if (p.sent.size > 400) p.sent.delete(p.sent.values().next().value);
        await dispatchAlly(reader, book(), 'orders', { order_id, broker_pid: l.pid, agents: [agent], lease_token: l.token, order, ...queued });
      } catch (e) { each.delete(agent); not.set(agent, sentence(e)); }
    }));
    startTimer();
    const what = [...each.values()][0], name = r.name ?? what?.name ?? '';
    const label = five && newLabel(r, what) || [ASKED[r.kind], ['attack', 'attack_all', 'take', 'take_all'].includes(r.kind) ? what?.name ?? name : r.kind === 'bring' ? `${r.amount ?? 1} ${what?.item ?? name}` : r.kind === 'cast' ? r.spell : r.kind === 'safety' ? (r.on ? 'on' : 'off') : r.room ? `(room ${r.room})` : ''].filter(Boolean).join(' ');
    const reasons = new Map(); for (const [a, reason] of not) reasons.set(reason, [...reasons.get(reason) ?? [], nameOf(p, a)]);
    return { ok: each.size > 0, message: [each.size ? `${label}: ${[...each.keys()].map(a => nameOf(p, a) + (said.includes(a) && r.kind !== 'stand_down' ? ' (asked)' : '')).join(', ')}` : '', ...[...reasons].map(([reason, n]) => `${n.join(', ')}: ${reason}`)].filter(Boolean).join('  |  ') || 'nobody could do that' };
  }

  function newLabel(r, what) {
    const then = r.mode === 'queue' ? 'then ' : '', item = what?.item ?? r.name ?? '', many = r.amount ? `${r.amount} ` : '';
    const words = { support: r.what === 'buff' ? 'buff me' : 'heal me', equip: r.name ? `wear ${item}` : 'gear up', unequip: `take off ${item}`, use: `use ${item}`, eat: `eat ${item}`.trim(),
      errand: r.what === 'buy' ? `buy ${many}${item}` : r.what, receive: r.shillings ? `take ${r.shillings} shillings from me` : item ? `take ${many}${item} from me` : 'take my trade', give: `give me ${r.amount ?? 1} ${item}`,
      formation: `formation ${r.shape}`, stance: r.stance, say: r.to ? `tell ${r.to}` : 'say', rest: r.until ? 'rest until recovered' : 'rest', retreat: r.room ? `retreat (room ${r.room})` : 'retreat' }[r.kind];
    return words ? then + words : then && `then ${ASKED[r.kind]}${r.name ? ` ${r.name}` : r.room ? ` (room ${r.room})` : ''}`;
  }

  function menuOrder(args, five) {
    const n = k => /^\d{1,10}$/.test(args[k] ?? '') && Number(args[k]) > 0 ? Number(args[k]) : undefined, t = k => String(args[k] ?? '').trim() || undefined;
    const r = { who: (t('who') ?? 'all').split(',').map(s => s.trim()).filter(Boolean), kind: args.order, id: n('id'), name: t('name'), col: n('col'), row: n('row'), spell: t('spell'), room: n('room'), at: t('at'), amount: n('amount') };
    if (['safety_on', 'safety_off'].includes(r.kind)) { r.on = r.kind === 'safety_on'; r.kind = 'safety'; }
    if (five) {
      r.name ??= t('item');
      for (const k of ['what', 'shape', 'stance', 'text', 'to', 'until']) if (t(k)) r[k] = t(k);
      if (t('shillings')) r.shillings = n('shillings') ?? refuse('how many shillings?');
      if (t('facing')) { const turn = /^\d{1,3}$/.test(t('facing')) ? Number(t('facing')) : 360; if (turn > 359) refuse('facing is 0 to 359'); r.facing = turn; }
      if (t('bank_rest')) r.bank_rest = t('bank_rest') === 'true';
      if (t('pick')) { if (t('pick') !== 'one') refuse('pick can only be one'); r.pick = 'one'; }
      if (t('mode') === 'queue') r.mode = 'queue';
    }
    if (r.kind === 'bring' && !r.name) refuse('bring what?');
    if (!r.col !== !r.row) refuse('a spot needs both column and row');
    if (r.id && !r.name) refuse('a target needs its name');
    return r;
  }
  /** From the menu and the form: { who, order, id, name, col, row, spell, room }. From the chat box: { line }. */
  async function order(ctx, args) {
    const p = see(ctx);
    if (!p) return { ok: false, message: 'this account is not in the fleet, so it leads nobody' };
    if (p.pid !== ctx.client.pid) return { ok: false, message: p.denied };
    const work = p.giving = (p.giving ?? Promise.resolve()).then(() => give(p, args, ctx)).catch(e => ({ ok: false, message: e.ours && ctx.client.version >= 5 ? e.message : sentence(e) }));   // in the order they were given
    const first = await Promise.race([work, new Promise(res => setTimeout(res, ANSWER_MS, null).unref?.())]);
    if (first) return first;
    work.then(a => p.notice(a.message, a.ok));
    return { ok: true, message: 'asking them' };
  }

  // ---------------------------------------------------------------- the rows a client shows
  function view(p) {
    if (!p || p.denied) return [];
    const room = p.rows.length ? p.client.place && roomOfCheap(p) : null;
    return p.rows.map(r => ({ agent: r.agent, name: r.character ?? r.agent, driver: r.driver, room: r.room?.name ?? (r.room ? `room ${r.room.num}` : ''),
      here: room !== null && r.room?.num === room, led: p.held.has(r.agent), object_id: r.object_id, health: r.health, mana: r.mana, vigor: r.vigor,
      askable: r.askable, shared: r.shared, age_ms: r.age_ms, asked: r.order ?? (r.recent[0] && now() - (r.recent[0].changed_at ?? 0) < 5000 ? r.recent[0] : null),
      order: r.driver === 'person' ? orderText(r.order) || (r.activity ?? '') : p.held.has(r.agent) ? orderText(orders?.state(r.agent).order) || 'waiting for orders' : r.activity ?? '',
      stance: r.stance ?? null, formation: r.formation ?? r.order?.formation ?? null, purse: r.purse ?? null, to: r.order?.to ?? null, queued: list(r.queued),
      alert: r.alerts.map(a => a.text).join(', '), spells: r.driver === 'bot' ? list(p.world?.spells?.[r.agent]).map(s => ({ name: s.name, targets: s.targets })) : [] }));
  }
  // Without the map: only a room some bot stands in can hold a bot. Hazar and Raza share their files, so
  // there a bot's room is mine only when the broker says that I am in it.
  const roomOfCheap = p => { const w = p.client.place;
    for (const l of Object.values(p.world?.looks ?? {})) if (l?.room_wire?.room_resource_id === w.resource && l.room_wire.room_security_u32 === w.security && l.room?.num) { const num = Number(l.room.num); if (!TWIN_ROOMS.has(num) || num === p.ownRoom) return num; } return null; };

  return { see, view, order, tick, people, sheet, scriptsFor, setOwn, settle: async () => { for (const p of people.values()) { await p.reading; await p.giving; } }, close: async () => { clearInterval(timer); timer = null; for (const p of people.values()) await release(p); } };
}
