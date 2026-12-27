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
import { readFileSync } from 'node:fs';
import { BrokerReader, createAllyOrders, dispatchAllyRequest, dispatchCommanderRequest } from './m59-rts-gateway.mjs';
import { RoomSceneStore } from './m59-rts-scene.mjs';
import { allyRoster } from './m59-ally-orders.mjs';
import { movementMapFile } from './m59-map-path.mjs';
import { REMOTE_PID_BASE } from './m59-plan-relay.mjs';

const LEASE_MS = 20_000, BEAT_MS = 7_000, TICK_MS = 500;
const PLAYING_MS = 3_000;        // how old "the broker says you are playing" may be
const GONE_MS = 10_000;          // no request file for this long and the client is gone
const ROSTER_MS = 2_000, ROSTER_IDLE_MS = 5_000;
const ROSTER_BLIND_MS = 30_000;  // a client from before protocol 3 shows no allies; an order reads afresh anyway
const ANSWER_MS = 2_500;         // an order that takes longer to hand over is answered later
const STUCK_MS = 4_000;

const list = v => Array.isArray(v) ? v : [];
const fold = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const single = s => s.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');
const sameKind = (a, b) => fold(a) === fold(b) || single(fold(a)) === single(fold(b));
const apart = (a, b) => a && b ? Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) : 0;
const why = e => String(e?.message ?? e).slice(0, 300);
const refuse = m => { throw new Error(m); };

// ---------------------------------------------------------------- words
export const ORDER_WORDS = {
  follow: ['follow', 'come'], assist: ['assist', 'fight', 'help'], attack: ['attack', 'kill'], take: ['take', 'get', 'loot', 'fetch'],
  go: ['go'], hold: ['hold', 'stay', 'guard'], rest: ['rest', 'sit'], stand_down: ['stop', 'dismiss', 'as you were', 'stand down'],
  heal: ['heal'], cast: ['cast'],
};
const VERBS = Object.entries(ORDER_WORDS).flatMap(([kind, w]) => w.map(x => [x, kind])).sort((a, b) => b[0].length - a[0].length);
const EVERYONE = ['all', 'everyone', 'everybody'];
const USAGE = 'order <name, group, all or fleet> follow | assist | attack [all] <creature> | take [all] <item> | go here | go <room number> | hold | rest | heal [name] | cast <spell> [at <name>] | stop';
const startsWord = (text, word) => text === word || text.startsWith(word + ' ') || text.startsWith(word + ',');
const verbAt = text => VERBS.find(([w]) => startsWord(text, w));

/** "all attack giant rat" -> { who: ['all'], kind: 'attack', ... }. `names` are the words that mean somebody. */
export function parseOrderLine(line, names = []) {
  let rest = fold(line); const who = [];
  const known = [...EVERYONE, 'fleet', ...names.map(fold)].filter(Boolean).sort((a, b) => b.length - a.length);
  while (rest) {
    const exact = known.find(n => startsWord(rest, n));
    const word = /^[^\s,]+/.exec(rest)?.[0] ?? '';
    // Half a name is enough when it is only one person's, unless it is an order word.
    const half = exact || verbAt(rest) ? [] : known.filter(n => n.startsWith(word));
    if (half.length > 1) refuse(`"${word}" could be ${half.slice(0, 4).join(' or ')}`);
    const hit = exact ?? half[0];
    if (!hit) break;
    who.push(hit); rest = rest.slice((exact ?? word).length).trim();
    if (!rest.startsWith(',')) break;
    rest = rest.slice(1).trim();
  }
  const verb = verbAt(rest);
  if (!verb) refuse(rest && !who.length ? `nobody here is called "${rest.split(' ')[0]}". ${USAGE}` : USAGE);
  const [word, kind] = verb; rest = rest.slice(word.length).trim();
  const out = { who: who.length ? who : ['all'], kind };
  if (kind === 'attack' || kind === 'take') {
    const all = /^(?:all|every|each)\b\s*(?:of\s+)?(?:the\s+)?/.exec(rest);
    if (all) { out.kind += '_all'; rest = rest.slice(all[0].length); }
    rest = rest.replace(/^(?:the|a|an|this|that)\b\s*/, '');
    if (rest) out.name = rest;
  } else if (kind === 'go') {
    if (/^\d{1,6}$/.test(rest.replace(/^(?:to )?(?:room )?/, ''))) out.room = Number(/\d+/.exec(rest)[0]);
    else if (rest && rest !== 'here' && rest !== 'to me') refuse('go where? "go here" or "go <room number>"');
  } else if (kind === 'heal') { const at = rest.replace(/^me$/, ''); if (at) out.at = at; }
  else if (kind === 'cast') {
    const m = /^(.*?)(?:\s+(?:at|on)\s+(.+))?$/.exec(rest);
    if (!m[1]) refuse('cast what? cast <spell> [at <name>]');
    out.spell = m[1]; if (m[2]) out.at = m[2];
  } else if (rest && !/^(?:me|here|with me|us)$/.test(rest)) refuse(`"${rest}" after ${word} means nothing here. ${USAGE}`);
  return out;
}

const DOING = { go: 'going there', hold: 'holding', follow: 'following', assist: 'fighting beside you', attack: 'attacking', attack_all: 'attacking all',
  take: 'fetching', take_all: 'fetching all', cast: 'casting', rest: 'resting', stand_down: 'standing down' };
const ASKED = { go: 'go there', hold: 'hold here', follow: 'follow me', assist: 'fight beside me', attack: 'attack', attack_all: 'attack all',
  take: 'take', take_all: 'take all', cast: 'cast', heal: 'heal', rest: 'rest', stand_down: 'as you were' };
const orderText = o => !o ? '' : [DOING[o.kind] + (o.name ? ` ${o.name}` : ''), o.detail].filter(Boolean).join(': ');

// ---------------------------------------------------------------- the desk's side
export function createAllyDesk({ fleet, now = Date.now, log = console.error, fetchImpl = fetch, makeOrders = null, loadMap = null,
  brokerUrl = `http://127.0.0.1:${Number(process.env.M59_PLAN_BROKER_PORT || process.env.M59_BROKER_PORT || 8901)}`, autoTick = true } = {}) {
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
        const { result } = await dispatchCommanderRequest(reader, 'acquire', { order_id: id(), ...binding(state.health.pid), generation: state.sequence,
          agents: [{ agent, character }], owner: `${p.character} (client)`.slice(0, 80), lease_ms: LEASE_MS, interrupt_own_trip: true }, { now: now() });
        const got = list(result?.agents)[0];
        if (!result?.lease_token || !got?.granted) refuse(got?.blocked_reason ?? 'cannot come now');
        p.held.set(agent, { token: result.lease_token, character, pid: state.health.pid, until: now() + LEASE_MS, beatAt: now() });
      } catch (e) { refused.set(agent, why(e).replace(/^agent /, '')); }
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
      if (lost && p.held.get(agent) === l) { p.held.delete(agent); p.told.delete(agent); tell(p, agent, `no longer listens: ${lost}`, false); }
    }));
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
        if (!p.sent.delete(r.order_id)) continue;                     // told once
        if (r.kind === 'stand_down') { if (!s.order) l.letGo = true; } else if (['done', 'failed'].includes(r.state)) tell(p, agent, r.detail ?? r.state, r.state === 'done');
      }
      const o = s.order;
      if (o?.state === 'stuck' && told.stuck !== o.order_id + o.detail && now() - o.changed_at >= STUCK_MS) { told.stuck = o.order_id + o.detail; tell(p, agent, o.detail ?? 'stuck', false); }
      const row = p.rows.find(r => r.agent === agent), alert = row?.alerts.find(a => a.kind !== 'stuck')?.text ?? '';
      if (alert && alert !== told.alert) tell(p, agent, alert.toUpperCase(), false);
      told.alert = alert;
    }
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
        watch(p); await beat(p); flush(p);
        await Promise.all([...p.held].filter(([, l]) => l.letGo).map(([a]) => letGo(p, a)));
      }
      if (!orders.active && ![...people.values()].some(p => p.held.size)) { clearInterval(timer); timer = null; }
    } catch (e) { log(`[allies] ${why(e)}`); } finally { ticking = false; }
  }
  function startTimer() { if (autoTick && !timer) { timer = setInterval(tick, TICK_MS); timer.unref?.(); } }

  // ---------------------------------------------------------------- reading
  async function refresh(p, ctx) {
    const mates = p.agents.filter(a => a !== p.agent);
    await connect(p.agents);
    if (now() - p.playingAt > PLAYING_MS) { p.denied = await notPlaying(ctx); p.playingAt = now(); }
    if (p.denied || !mates.length) { p.rows = []; return; }
    p.world = await reader.readAggregateState(mates);
    if (!p.world) refuse('this broker is too old to lead bots through');
    p.rows = allyRoster(p.world, orders, { agents: mates });
    p.problem = null;
  }
  function person(ctx) {
    const c = ctx.client;
    let p = people.get(c.agent);
    if (!p || p.pid !== c.pid) {
      if (p && now() - p.seenAt < GONE_MS && p.held.size) return p;               // two clients for one character: the first keeps it
      p = { agent: c.agent, pid: c.pid, held: new Map(), told: new Map(), news: new Map(), sent: new Set(), rows: [], world: null, playingAt: 0, readAt: 0, denied: 'asking the harness', problem: null };
      people.set(c.agent, p);
    }
    p.character = c.character; p.seenAt = now(); p.client = c; p.agents = ctx.agents.map(a => a.agent).filter(a => /^[A-Za-z0-9_-]{1,64}$/.test(a)).slice(0, 40);
    if (!p.agents.includes(p.agent)) p.agents = [p.agent, ...p.agents.slice(0, 39)];
    const st = ctx.desk;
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
      p.reading = refresh(p, ctx).catch(e => { p.problem = why(e); p.rows = []; }).finally(() => { p.reading = null; });
    }
    if (p.held.size) focus(p, ctx.client).catch(e => log(`[allies] focus: ${why(e)}`));
    return p;
  }
  // "My target is this one now", for everybody fighting beside this person. Never another player.
  async function focus(p, c) {
    const t = c.target && !c.room.some(o => o.id === c.target.id) ? c.target : null;
    if ((t?.id ?? null) === (p.focus ?? null)) return;
    p.focus = t?.id ?? null;
    for (const l of p.held.values()) await dispatchAllyRequest(reader, book(), 'focus', { order_id: id(), lease_token: l.token, target: t ? { id: t.id, name: t.name } : null });
  }

  // ---------------------------------------------------------------- from words to orders
  function roomOf(p) {
    const w = p.client.place; if (!w) return null;
    for (const look of Object.values(p.world?.looks ?? {}))
      if (look?.room_wire?.room_resource_id === w.resource && look.room_wire.room_security_u32 === w.security && look.room?.num) return Number(look.room.num);
    const same = Object.values(theMap().rooms ?? {}).filter(r => r.roo?.security === w.security);
    return same.length === 1 ? Number(same[0].num) : null;       // twins share a map file: say so rather than guess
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
    if (k === 'heal' || k === 'cast') {
      let at = r.id ? { id: r.id, name: r.name } : null;
      const said = fold(r.at ?? '');
      if (!at && ['target', 'my target', 'it'].includes(said)) at = c.target ?? refuse('you have no target selected');
      else if (!at && said && said !== 'me') { const row = p.rows.find(x => fold(x.character) === said && x.object_id), o = row ? null : [...c.room, ...objects(p, room)].find(x => sameKind(x.name, said));
        at = row ? { id: row.object_id, name: row.character } : o ?? refuse(`there is no ${r.at} here`); }
      else if (!at && (said === 'me' || k === 'heal')) at = { id: c.player_id, name: c.character };
      return each(a => {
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
    if (['hold', 'rest', 'stand_down'].includes(k)) return each(() => ({ kind: k }));
    return refuse(`unknown order "${k}"`);
  }

  async function give(p, args, ctx) {
    await p.reading;
    p.readAt = now(); await refresh(p, ctx);              // who is where now, not two seconds ago
    if (p.denied) refuse(p.denied);
    const r = args.line === undefined ? menuOrder(args)
      : parseOrderLine(args.line, [...p.rows.flatMap(x => [x.character, x.agent]).filter(Boolean), ...p.client.groups.map(g => g.name)]);
    const room = roomOf(p), not = new Map();
    let wanted = listeners(p, r.who, room);
    if (r.kind === 'stand_down') { const idle = wanted.filter(a => !p.held.has(a)); if (idle.length < wanted.length) wanted = wanted.filter(a => p.held.has(a)); else refuse('they are not under your orders'); }
    const each = build(p, r, wanted, room, not);
    for (const [a, reason] of await lead(p, [...each.keys()])) { each.delete(a); not.set(a, reason); }
    await Promise.all([...each].map(async ([agent, order]) => {
      const l = p.held.get(agent), order_id = id();
      try {
        p.sent.add(order_id); if (p.sent.size > 400) p.sent.delete(p.sent.values().next().value);
        await dispatchAllyRequest(reader, book(), 'orders', { order_id, broker_pid: l.pid, agents: [agent], lease_token: l.token, order });
      } catch (e) { each.delete(agent); not.set(agent, why(e)); }
    }));
    startTimer();
    const what = [...each.values()][0], name = r.name ?? what?.name ?? '';
    const label = [ASKED[r.kind], ['attack', 'attack_all', 'take', 'take_all'].includes(r.kind) ? what?.name ?? name : r.kind === 'cast' ? r.spell : r.room ? `(room ${r.room})` : ''].filter(Boolean).join(' ');
    const reasons = new Map(); for (const [a, reason] of not) reasons.set(reason, [...reasons.get(reason) ?? [], nameOf(p, a)]);
    return { ok: each.size > 0, message: [each.size ? `${label}: ${[...each.keys()].map(a => nameOf(p, a)).join(', ')}` : '', ...[...reasons].map(([reason, n]) => `${n.join(', ')}: ${reason}`)].filter(Boolean).join('  |  ') || 'nobody could do that' };
  }

  function menuOrder(args) {
    const n = k => /^\d{1,10}$/.test(args[k] ?? '') && Number(args[k]) > 0 ? Number(args[k]) : undefined, t = k => String(args[k] ?? '').trim() || undefined;
    const r = { who: (t('who') ?? 'all').split(',').map(s => s.trim()).filter(Boolean), kind: args.order, id: n('id'), name: t('name'), col: n('col'), row: n('row'), spell: t('spell'), room: n('room'), at: t('at') };
    if (!r.col !== !r.row) refuse('a spot needs both column and row');
    if (r.id && !r.name) refuse('a target needs its name');
    return r;
  }
  /** From the menu and the form: { who, order, id, name, col, row, spell, room }. From the chat box: { line }. */
  async function order(ctx, args) {
    const p = see(ctx);
    if (!p) return { ok: false, message: 'this account is not in the fleet, so it leads nobody' };
    if (p.pid !== ctx.client.pid) return { ok: false, message: p.denied };
    const work = p.giving = (p.giving ?? Promise.resolve()).then(() => give(p, args, ctx)).catch(e => ({ ok: false, message: why(e) }));   // in the order they were given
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
      order: p.held.has(r.agent) ? orderText(orders?.state(r.agent).order) || 'waiting for orders' : r.activity ?? '',
      alert: r.alerts.map(a => a.text).join(', '), spells: r.driver === 'bot' ? list(p.world?.spells?.[r.agent]).map(s => ({ name: s.name, targets: s.targets })) : [] }));
  }
  // Without the map: only a room some bot stands in can hold a bot.
  const roomOfCheap = p => { const w = p.client.place;
    for (const l of Object.values(p.world?.looks ?? {})) if (l?.room_wire?.room_resource_id === w.resource && l.room_wire.room_security_u32 === w.security) return Number(l.room?.num); return null; };

  return { see, view, order, tick, people, settle: async () => { for (const p of people.values()) { await p.reading; await p.giving; } }, close: async () => { clearInterval(timer); timer = null; for (const p of people.values()) await release(p); } };
}
