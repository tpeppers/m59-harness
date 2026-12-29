#!/usr/bin/env node
// THE PLAN DESK: what the fleet can be asked to do, rendered into the dev client's PLAN tab.
//
//   node tools/m59-plan-desk.mjs --fleet prod [--substrate C:\code\m59-lab\prod-deploy\substrate]
//                                [--dir substrate/client-context] [--once] [--parent <pid>]
//
// NORMALLY YOU DO NOT START THIS. The broker does (m59-broker.mjs startPlanDesk): one desk per
// broker, on the broker's own substrate, stopped when the broker stops, restarted if it dies,
// and taken over by the successor across a live handover. `--parent` is how it knows its
// broker: the desk leaves when that pid does, so even a broker killed with taskkill /F does
// not leave one behind. M59_NO_PLAN_DESK=1 (or --no-plan-desk) keeps a broker from starting it.
//
// The MANAGE tab (once PLAN) in the patched client (Meridian59/module/merintr/planpane.c) is a list
// that works like Spells: one row per thing you can make the fleet do, double-click to run,
// arguments picked from lists the fleet itself supplies. This process is the other half —
// it decides what the rows ARE, from what is actually running, and it executes what you
// pick. The client never speaks to the broker; it only reads and writes two files.
//
// WHERE ROWS COME FROM — a registration pattern, not a hard-coded menu.
//   tools/plans/*.mjs and <substrate>/plans/*.mjs each export `provider`:
//     { id, entries(ctx) -> [entry], run(entryId, args, ctx) -> {ok, message} }
//   and any FleetScript module may export `plans` (same entry shape, with its own `run`),
//   which tools/plans/fleetscripts.mjs registers next to the script. An entry is
//     { id, group, icon, title, describe, running?, disabled?, args:[{id, title, type, help?,
//       optional?, options?:[{value, label, when?}], bounds?:[{min, max, when?}], default?}] }
//   `type` is choice|count|text|boolean for every client, and from protocol 2 also
//   agents|number|combo|task (below). `when` is "<other arg id>=<value>": the option or bound
//   applies only while that other argument holds that value. `optional` lets an empty value through.
//
// THE FILES (under --dir, the same M59_CLIENT_CONTEXT_DIR the DUM pane uses; separate
// names, because the DUM parser rejects any line it does not know):
//   plan/in/<pid>.tsv    client -> desk, rewritten every second
//     M59PLANREQ <1|2|3> <at> <pid> <server%> <account%> <character%> <player_id> <visible 0|1>
//     I <id> <name%> <amount>              inventory, as the client holds it
//     W <id> <name%>                       other players in the client's room (names only the client can resolve)
//     R <seq> <entry id> <args%>           requests not yet acknowledged (args: k=v&k=v)
//     END
//   plan/out/<pid>.tsv   desk -> client, in the protocol the client's request named
//     M59PLAN <1|2|3> <at> <pid> <ack> <control: none|keeper|other> <status%>
//     E <id> <group%> <icon%> <title%> <flags: r running, d disabled, c settings> <describe%>
//     A <entry> <arg> <type> <title%> <default%>                [2: + <help%>]
//     O <entry> <arg> <value%> <label%>                         [2: + <when%>]
//     N <entry> <arg> <min> <max> <when%>                       [2 only: a number's slider range]
//     M <seq> <ok 0|1> <message%>          the result of each request, newest last
//     END
//
// PROTOCOL 2 (the MANAGE tab, 2026-10-21) adds four argument types:
//   agents  a multi-select list of the fleet; the value is "a,b,c"
//   number  an edit box, with a slider when an N row gives it a range
//   combo   an edit box with a dropdown of suggestions; any text is accepted
//   task    a FleetScript picked from a dropdown, configured in a nested form of its own; the
//           value is "<entry id>" or "<entry id>?<k=v&k=v>" (the nested form's own args)
// and sixteen arguments a row instead of six. A protocol-1 client (every client built before it)
// is still answered in protocol 1: those types go to it as plain text, and it gets six arguments.
// Its parser rejects the whole reply on any row it does not know, so nothing new is sent to it.
//
// PROTOCOL 3 (leading bots, 2026-12-26) is protocol 2 with the rows below and no cap of 256 entries.
// A desk from before it does not answer a "3", and the client then asks in 2.
//   client -> desk
//     P <room resource> <room security> <col> <row>      where the person stands
//     T <id> <name%>                                     their own target
//     G <group%> <name%,name%...>                        their saved name groups
//   desk -> client
//     B <agent> <name%> <driver: bot|person|offline> <room%> <here 0|1> <led 0|1> <object id>
//       <health> <max> <mana> <max> <vigor> <max> <order%> <alert%>      one ally; "-" is not known
//     X <agent> <spell%> <targets>                       a spell that ally knows
//     U <entry> <arg> <entry> <arg>                      the first one has the options of the second,
//                                                        sent earlier (1.8 MB a reply without this)
//     S <seq> <ok 0|1> <text%>                           how an order went on, told after its answer
//
// PROTOCOL 4 (an ally's sheet, places, scripts, sharing, 2026-12-27) is protocol 3 with the rows below, and a reply
// every second. Every row is described in docs/m59-ally-client.md.
//   client -> desk:  Q <detail|safe|places|runs> <arg%>     H <health> <max> <mana> <max> <vigor> <max>
//   desk -> client:  K BX D DI DA DG FH F YH Y J JL ME
//
// PROTOCOL 5 (the orders of version 2, their marks, alerts and talk, 2026-12-28) is protocol 4 with more rows, and a
// P row that may say which way the person looks. Described in the same place.
//   desk -> client:  OK AT BY BQ V TK
//
// A request is executed AT MOST ONCE: its sequence must exceed every sequence already
// acknowledged for that client pid, and the ack is written before the next tick reads.

import { killStatusLine, recentKillRates } from './m59-human-kills.mjs';
import { readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, existsSync, statSync, watch } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { resolveFleet, stateFileFor } from './m59-fleetpath.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const HARNESS = resolve(HERE, '..');
const FRESH_MS = 6000;

// Newlines survive (percent-encoded, so never a raw TSV break): descriptions read better as paragraphs.
const clean = s => String(s ?? '').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ');
export const enc = s => encodeURIComponent(clean(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const dec = s => { try { return decodeURIComponent(s ?? ''); } catch { return null; } };
const num = s => /^\d{1,16}$/.test(s ?? '') ? Number(s) : NaN;
export const idOk = s => /^[a-z0-9][a-z0-9._:-]{0,99}$/.test(s ?? '');

// ------------------------------------------------------------------ the client's file
export function parsePlanRequest(text, now = Date.now()) {
  if (typeof text !== 'string' || text.length > 262144 || !text.endsWith('\nEND\n')) return null;
  const rows = text.trimEnd().split('\n').map(l => l.split('\t'));
  const h = rows.shift();
  if (rows.pop()?.join('\t') !== 'END') return null;
  if (h.length !== 9 || h[0] !== 'M59PLANREQ' || !['1', '2', '3', '4', '5'].includes(h[1])) return null;
  const at = num(h[2]);
  if (!(at <= now + 1000 && now - at <= FRESH_MS)) return null;
  const r = { version: Number(h[1]), at, pid: num(h[3]), server: dec(h[4])?.toLowerCase(), account: dec(h[5])?.toLowerCase(),
              character: dec(h[6]), player_id: num(h[7]), visible: h[8] === '1', inventory: [], room: [], requests: [], capabilities: {},
              place: null, target: null, groups: [], queries: [], vitals: null };
  if (!(r.pid > 0) || !r.account || r.character == null) return null;
  for (const f of rows) {
    if (f[0] === 'C' && f.length === 3 && r.version >= 2 && f[1] === 'logs' && f[2] === '1') {
      r.capabilities.logs = true;
    } else if (f[0] === 'I' && f.length === 4) {
      const name = dec(f[2]); if (name == null || r.inventory.length >= 512) return null;
      r.inventory.push({ id: num(f[1]), name, amount: num(f[3]) || 1 });
    } else if (f[0] === 'W' && f.length === 3) {
      const name = dec(f[2]); if (name == null || r.room.length >= 128) return null;
      r.room.push({ id: num(f[1]), name });
    } else if (f[0] === 'P' && (f.length === 5 || f.length === 6 && r.version >= 5) && r.version >= 3) {
      const [resource, security, col, row] = f.slice(1, 5).map(num), facing = num(f[5]);
      if (![resource, security, col, row].every(Number.isFinite)) return null;
      r.place = { resource, security, col, row, ...(facing >= 0 && facing < 360 ? { facing } : {}) };
    } else if (f[0] === 'T' && f.length === 3 && r.version >= 3) {
      const name = dec(f[2]); if (!name || !(num(f[1]) > 0)) return null;
      r.target = { id: num(f[1]), name };
    } else if (f[0] === 'G' && f.length === 3 && r.version >= 3) {
      const name = dec(f[1]), members = f[2].split(',').map(dec).filter(Boolean);
      if (!name || r.groups.length >= 64) return null;
      r.groups.push({ name, members });
    } else if (f[0] === 'Q' && f.length === 3 && r.version >= 4) {
      const arg = f[2] === '-' ? '' : dec(f[2]);
      if (!/^[a-z]{1,16}$/.test(f[1]) || arg == null || r.queries.length >= 8) return null;
      r.queries.push({ what: f[1], arg: arg.slice(0, 80) });
    } else if (f[0] === 'H' && f.length === 7 && r.version >= 4) {
      const [a, b, c, d, e, g] = f.slice(1).map(num), of = (value, max) => Number.isFinite(value) ? { value, max: Number.isFinite(max) ? max : null } : null;
      r.vitals = { health: of(a, b), mana: of(c, d), vigor: of(e, g) };
    } else if (f[0] === 'R' && f.length === 4) {
      const seq = num(f[1]), args = dec(f[3]);
      if (!(seq > 0) || !idOk(f[2]) || args == null || r.requests.length >= 16) return null;
      r.requests.push({ seq, entry: f[2], args: parseArgs(args) });
    } else return null;
  }
  return r;
}

export function parseArgs(s) {
  const out = {};
  for (const part of String(s ?? '').split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = dec(i < 0 ? part : part.slice(0, i)), v = dec(i < 0 ? '' : part.slice(i + 1));
    if (k && v != null && /^[a-z0-9_]{1,40}$/.test(k)) out[k] = v.slice(0, 8192);
  }
  return out;
}

// "<arg>=<value>" holds while that argument has that value -- or, for a list ("a,b"), contains it.
export function whenHolds(when, args) {
  if (!when) return true;
  const i = when.indexOf('=');
  if (i < 1) return false;
  const v = String(args?.[when.slice(0, i)] ?? ''), want = when.slice(i + 1);
  return v === want || v.split(',').includes(want);
}

// ------------------------------------------------------------------ the desk's file
export const MAX_ARGS = 6, MAX_ARGS_V2 = 16, MAX_OPTIONS = 600, MAX_OPTIONS_V2 = 4000, MAX_ENTRIES_V3 = 4096;
const V1_TYPES = ['choice', 'count', 'text', 'boolean'];
export const ARG_TYPES = [...V1_TYPES, 'agents', 'number', 'combo', 'task'];

// WHAT A PROTOCOL-1 CLIENT IS SENT INSTEAD of a type it cannot draw: a text box with the same
// default. A choice whose options depend on another argument is one too -- an old client would
// show every merchant's stock at once and could not narrow it. The desk still validates what is
// typed against the real type (runRequest), so a downgrade loses the picker, never the checking.
export function downgradeArg(a) {
  const dependent = (a.options ?? []).some(o => o.when);
  if (V1_TYPES.includes(a.type) && !dependent) return a;
  const hint = a.type === 'agents' ? ' — comma-separated' : a.type === 'task' ? ' — script name' : '';
  return { ...a, type: 'text', title: `${a.title ?? a.id}${hint}`, options: [], bounds: [] };
}

export function renderPlanView({ version = 1, pid, ack, control = 'none', status = '', entries = [], messages = [], logs = [],
  allies = [], notices = [], sheet = null }, now = Date.now()) {
  const v2 = version >= 2, v3 = version >= 3, v4 = version >= 4, v5 = version >= 5;
  const L = [['M59PLAN', v5 ? 5 : v4 ? 4 : v3 ? 3 : v2 ? 2 : 1, now, pid, ack, control, enc(status)].join('\t')];
  const listed = new Map();      // an option list -> where it was first sent
  for (const e of entries.slice(0, v3 ? MAX_ENTRIES_V3 : 256)) {
    if (!idOk(e.id)) continue;
    const flags = (e.running ? 'r' : '') + (e.disabled ? 'd' : '') + (e.configure ? 'c' : '');
    L.push(['E', e.id, enc(e.group ?? ''), enc(e.icon ?? ''), enc(e.title), flags || '-', enc(e.describe ?? '')].join('\t'));
    // AT MOST SIX ARGUMENTS for a protocol-1 client, its MAX_ARGS (planpane.c). That parser rejects the
    // WHOLE reply on a seventh, and a seventh is what a FleetScript with seven params reflects
    // (stock-desk), so every reply was dropped and the tab said the desk was not answering. Protocol 2
    // takes sixteen and skips the rest. Valid ones first, then cut; providers put the required first.
    const args = (e.args ?? []).filter(a => /^[a-z0-9_]{1,40}$/.test(a.id) && ARG_TYPES.includes(a.type))
      .map(a => v2 ? a : downgradeArg(a));
    for (const a of args.slice(0, v2 ? MAX_ARGS_V2 : MAX_ARGS)) {
      L.push(['A', e.id, a.id, a.type, enc(a.title ?? a.id), enc(a.default ?? ''), ...(v2 ? [enc(a.help ?? '')] : [])].join('\t'));
      const options = (a.options ?? []).slice(0, v2 ? MAX_OPTIONS_V2 : MAX_OPTIONS)
        .map(o => [enc(o.value), enc(o.label ?? o.value), ...(v2 ? [enc(o.when ?? '')] : [])].join('\t'));
      const same = v3 && options.length > 1 ? options.join('\n') : null;
      if (same && listed.has(same)) L.push(['U', e.id, a.id, ...listed.get(same)].join('\t'));
      else { if (same) listed.set(same, [e.id, a.id]); for (const o of options) L.push(['O', e.id, a.id, o].join('\t')); }
      if (v2 && a.type === 'number') for (const b of (a.bounds ?? []).slice(0, 64)) {
        if (!Number.isFinite(b.min) || !Number.isFinite(b.max) || b.max < b.min) continue;
        L.push(['N', e.id, a.id, Math.trunc(b.min), Math.trunc(b.max), enc(b.when ?? '')].join('\t'));
      }
    }
  }
  for (const m of messages.slice(-12)) L.push(['M', m.seq, m.ok ? 1 : 0, enc(m.message)].join('\t'));
  if (v2) {
    const lines = []; let bytes = 0;
    for (const l of logs.slice(-64).reverse()) {
      const line = ['L', l.seq, enc(l.text)].join('\t');
      if (bytes + line.length > 65536) break;
      lines.push(line); bytes += line.length;
    }
    L.push(...lines.reverse());
  }
  if (v3) {
    const n = v => Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : '-', pair = v => [n(v?.value), n(v?.max)];
    for (const a of allies.slice(0, 64)) {
      L.push(['B', a.agent, enc(a.name), a.driver, enc(a.room), a.here ? 1 : 0, a.led ? 1 : 0, n(a.object_id), ...pair(a.health), ...pair(a.mana), ...pair(a.vigor), enc(a.order), enc(a.alert)].join('\t'));
      if (v4) L.push(['BX', a.agent, a.askable ? 1 : 0, sharedLetters(a.shared), n(a.age_ms), a.asked?.kind ?? '-', a.asked?.state ?? '-', n(a.asked?.progress?.crossed), n(a.asked?.progress?.left), enc(a.asked?.progress?.destination_name ?? '') || '-'].join('\t'));
      if (v5) L.push(...allyRows5(a));
      for (const s of a.spells.slice(0, 128)) L.push(['X', a.agent, enc(s.name), n(s.targets)].join('\t'));
    }
    for (const s of notices.slice(-12)) L.push(['S', s.seq, s.ok ? 1 : 0, enc(s.text)].join('\t'));
  }
  if (v4 && sheet) L.push(...renderSheet(sheet));
  if (v5) L.push(...rows5(sheet ?? {}));
  L.push('END');
  return L.join('\n') + '\n';
}

// ------------------------------------------------------------------ protocol 5
const whole = v => Number.isFinite(v) ? Math.trunc(v) : '-', orDash = s => enc(s ?? '') || '-', word = s => /^[a-z][a-z_-]*$/.test(s ?? '') ? s : '-';
/** Where an order leads: a thing by its id and name, or a square, or only a room. */
const leadsTo = to => [to?.room?.num ?? to?.room, to?.col, to?.row, to?.object_id].map(whole).concat(orDash(to?.name));
function allyRows5(a) {
  return [['BY', a.agent, word(a.stance), word(a.formation?.shape), whole(a.formation?.place), whole(a.purse), ...leadsTo(a.to)],
    ...(a.queued ?? []).slice(0, 8).map((q, i) => ['BQ', a.agent, i + 1, word(q.kind), orDash(q.title ?? q.kind), ...leadsTo(q.to)])].map(r => r.join('\t'));
}
function rows5({ kinds = null, room = null, alerts = [], talk = [] }) {
  return [['OK', kinds?.bots?.join(',') || '-', kinds?.people?.join(',') || '-'], ['AT', whole(room)],
    ...alerts.slice(-20).map(e => ['V', enc(e.id), e.agent, word(e.kind), whole(e.at), whole(e.room?.num), orDash(e.room?.name), enc(e.text)]),
    ...talk.slice(-20).map(t => ['TK', enc(t.id), t.agent, whole(t.at), enc(t.from), enc(t.text)])].map(r => r.join('\t'));
}

// ------------------------------------------------------------------ protocol 4: what the open page asked for
const PARTS = { p: 'pack', v: 'vault', a: 'abilities', s: 'vitals' };
export const sharedLetters = shared => Object.entries(PARTS).filter(([, part]) => shared?.[part]).map(([c]) => c).join('') || '-';
export function renderSheet({ link = null, detail = null, safe = null, places = null, runs = null, me = null }) {
  const L = [], n = v => Number.isFinite(v) ? Math.trunc(v) : '-', row = (...f) => L.push(f.join('\t'));
  row('K', link?.state ?? 'lost', n(link?.since), enc(link?.why ?? '') || '-');
  if (me) row('ME', me.accepting ? 1 : 0, sharedLetters(me.share));
  if (detail) {
    for (const part of ['vitals', 'pack', 'vault', 'abilities']) row('D', detail.agent, part, detail[part]?.state ?? 'unknown', n(detail[part]?.at));
    const item = (part, i, where) => row('DI', detail.agent, part, n(i.id), enc(i.name), n(i.amount ?? 1), i.worn === true ? 1 : i.worn === false ? 0 : '-', enc(where) || '-');
    for (const i of (detail.pack?.items ?? []).slice(0, 400)) item('pack', i, '');
    for (const v of detail.vault?.vaults ?? []) for (const i of v.items.slice(0, 400)) item('vault', i, v.where ?? '');
    for (const [kind, rows] of [['skill', detail.abilities?.skills], ['spell', detail.abilities?.spells]]) for (const a of (rows ?? []).slice(0, 200)) row('DA', detail.agent, kind, enc(a.name), n(a.percent));
    for (const g of (detail.abilities?.gains ?? []).slice(0, 20)) row('DG', detail.agent, g.kind, enc(g.name), n(g.from), n(g.to), n(g.at));
  }
  if (safe) {
    row('FH', safe.state, n(safe.room), enc(safe.why ?? '') || '-');
    for (const s of safe.spots ?? []) row('F', s.col, s.row, n(s.exposure));
  }
  if (places) {
    row('YH', places.total);
    for (const p of places.places) row('Y', p.room, enc(p.name), n(p.hops), enc(p.refused ?? '') || '-');
  }
  for (const [i, r] of (runs ?? []).entries()) {
    row('J', r.run, r.id, enc(r.title), r.agents.join(','), r.state, r.dry ? 1 : 0, r.started_at, n(r.ended_at), enc(r.line) || '-');
    if (i < 3) for (const l of r.lines) row('JL', r.run, enc(l));
  }
  return L;
}

function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + '.tmp', text); renameSync(path + '.tmp', path);
}

// ------------------------------------------------------------------ providers
export async function loadProviders(dirs) {
  const out = [];
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter(f => f.endsWith('.mjs') && !f.endsWith('-test.mjs')).sort()) {
      try {
        const m = await import(pathToFileURL(join(d, f)).href + `?t=${statSync(join(d, f)).mtimeMs}`);
        if (m.provider?.id && typeof m.provider.entries === 'function') out.push(m.provider);
      } catch (e) { console.error(`plan provider ${f}: ${e.message}`); }
    }
  }
  return out;
}

// Gather every provider's rows. A provider that throws loses its rows for this tick and
// says so in a disabled row — never takes the whole tab down.
export async function gatherEntries(providers, ctx) {
  const entries = [], owner = new Map();
  for (const p of providers) {
    let rows;
    try { rows = await p.entries(ctx); }
    catch (e) { rows = [{ id: `${p.id}.error`, group: p.id, title: `${p.id}: unavailable`, describe: e.message, disabled: true }]; }
    for (const e of rows ?? []) {
      if (!idOk(e.id) || owner.has(e.id)) continue;
      owner.set(e.id, p); entries.push(e);
    }
  }
  // The person's own bots first: the scripts below them are a hundred rows.
  const last = e => e.group !== 'Allies'; entries.sort((a, b) => last(a) - last(b));
  return { entries, owner };
}

export async function runRequest(req, { entries, owner }, ctx) {
  const e = entries.find(x => x.id === req.entry);
  if (!e) return { ok: false, message: `no plan "${req.entry}" here any more` };
  if (e.disabled) return { ok: false, message: `${e.title}: ${e.describe || 'disabled'}` };
  // Every value first, then the checks: an option or a range can depend on ANOTHER argument's value.
  for (const a of e.args ?? []) req.args[a.id] = String(req.args[a.id] ?? a.default ?? '').trim();
  for (const a of e.args ?? []) {
    const v = req.args[a.id], name = a.title ?? a.id;
    if (v === '') { if (a.optional || a.required === false) continue; return { ok: false, message: `${e.title}: ${name} is required` }; }
    const offered = (a.options ?? []).filter(o => whenHolds(o.when, req.args));
    if (a.type === 'count' && !/^\d{1,6}$/.test(v)) return { ok: false, message: `${name} must be a whole number` };
    if (a.type === 'boolean' && !['true', 'false'].includes(v)) return { ok: false, message: `${name} must be true or false` };
    if (a.type === 'choice' && a.options?.length && !offered.some(o => String(o.value) === v))
      return { ok: false, message: `${name}: "${v}" is not one of the offered options` };
    if (a.type === 'agents') {
      const picked = v.split(/[\s,]+/).filter(Boolean);
      // Left off the list on purpose (the character being piloted): say why, not just "not offered".
      const barred = picked.map(p => (a.excluded ?? []).find(x => x.value === p)).find(Boolean);
      if (barred) return { ok: false, message: `${barred.value}: ${barred.why}` };
      const stray = a.options?.length ? picked.filter(p => !a.options.some(o => String(o.value) === p)) : [];
      if (!picked.length) return { ok: false, message: `${name}: pick at least one` };
      if (stray.length) return { ok: false, message: `${name}: ${stray.join(', ')} ${stray.length > 1 ? 'are' : 'is'} not on the list offered` };
      req.args[a.id] = picked.join(',');
    }
    if (a.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) return { ok: false, message: `${name} must be a number` };
      for (const b of (a.bounds ?? []).filter(b => whenHolds(b.when, req.args)))
        if (n < b.min || n > b.max) return { ok: false, message: `${name}: ${n} is outside ${b.min}–${b.max}${b.why ? ` (${b.why})` : ''}` };
    }
    if (a.type === 'task' && a.options?.length && !a.options.some(o => String(o.value) === v.split('?')[0]))
      return { ok: false, message: `${name}: "${v.split('?')[0]}" is not one of the offered scripts` };
  }
  try {
    const r = await owner.get(e.id).run(e.id, req.args, ctx, e);
    return { ok: !!r?.ok, message: clean(r?.message ?? (r?.ok ? 'done' : 'refused')).slice(0, 2000) };
  } catch (err) { return { ok: false, message: `${e.title}: ${err.message}` }; }
}

// ------------------------------------------------------------------ one desk per client folder
// THE GUARD IS THE CLIENT FOLDER, not the substrate. Every desk writes its replies into the
// client folder, so two desks on two substrates still answered one client twice (the 2026-10-16
// "two desks" problem in docs/m59-plan-tab.md). The substrate heartbeat is still written, for a
// fleet terminal from before this that looks only there.
export const DESK_FRESH_MS = 30_000;
export const deskBeatFiles = ({ dir, substrate = null }) =>
  [join(dir, 'plan', 'desk.json'), ...(substrate ? [join(substrate, 'plan-desk.json')] : [])];
export const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function liveDesk({ dir, substrate = null }, { exceptPid = null, now = Date.now(), alive = pidAlive } = {}) {
  for (const file of deskBeatFiles({ dir, substrate })) {
    try {
      const h = JSON.parse(readFileSync(file, 'utf8'));
      if (h.pid > 0 && h.pid !== exceptPid && now - h.at < DESK_FRESH_MS && alive(h.pid)) return { ...h, file };
    } catch { /* none, or half-written */ }
  }
  return null;
}
// Two desks that both started before either beat: the one that started later steps aside.
export const yieldsTo = (other, me) => (other.since ?? 0) < me.since || ((other.since ?? 0) === me.since && other.pid < me.pid);

// WHAT THIS CLIENT WAS LAST TOLD, so a desk that restarts (a broker handover, a crash) does not
// run again a request its predecessor already acknowledged and the client has not yet dropped.
export function lastAck(dir, pid) {
  try {
    const h = readFileSync(join(dir, 'plan', 'out', `${pid}.tsv`), 'utf8').split('\n', 1)[0].split('\t');
    return h[0] === 'M59PLAN' && num(h[3]) === pid ? (num(h[4]) || 0) : 0;
  } catch { return 0; }
}

// ------------------------------------------------------------------ a desk elsewhere
// A CLIENT WITH NO DESK IS TOLD WHERE ONE IS. dev.bat points a client at ITS checkout's client
// folder, and the desk runs with the broker -- usually prod-deploy's. A client launched from the
// trunk then said only "the plan desk is not answering" while a desk for the same fleet was up one
// checkout over. So every desk also looks at the client folders of this repository's other
// checkouts, and answers any client there that no desk serves: who is serving, from where, and
// which client to launch. It runs nothing for that client; a request typed there is refused, so
// it is never left pending for a desk that might pick it up minutes later.
//
// NOT DURING A HANDOVER. A folder whose own desk beat within STRAY_QUIET_MS is a desk restarting
// (the broker's successor starts its own within ten seconds), and answering it as deskless would
// refuse a request its real desk is about to run.
export const STRAY_QUIET_MS = 60_000;
const sameDir = (a, b) => { const n = p => resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b); };

// Every checkout of this repository, by `git worktree list`: the trunk, prod-deploy, work-*.
export function checkoutRoots(harness = HARNESS, run = null) {
  run ??= () => execFileSync('git', ['-C', harness, 'worktree', 'list', '--porcelain'],
    { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  try { return run().split('\n').filter(l => l.startsWith('worktree ')).map(l => resolve(l.slice(9).trim())); }
  catch { return [harness]; }
}
export function clientFolders(roots, extra = []) {
  const out = [];
  for (const d of [...roots.map(r => join(r, 'substrate', 'client-context')), ...extra.filter(Boolean)])
    if (!out.some(o => sameDir(o, d))) out.push(resolve(d));
  return out;
}
// The live desks among those folders, each with the checkout it runs from.
export function desksIn(folders, opts = {}) {
  const out = [];
  for (const dir of folders) { const d = liveDesk({ dir }, opts); if (d && !out.some(o => o.pid === d.pid)) out.push(d); }
  return out;
}
const deskRoot = d => d.root ?? (d.substrate ? dirname(d.substrate) : null);

export function elsewhereView({ pid, ack, dir, desks, messages = [] }, now = Date.now()) {
  const d = desks[0];
  const root = deskRoot(d) ?? '(unknown checkout)';
  const launch = `node "${join(root, 'tools', 'm59-tui.mjs')}" --fleet ${d.fleet || '-'}`;
  const status = `NO PLAN DESK FOR THIS CLIENT. A desk for fleet ${d.fleet || '(unnamed)'} is running from ` +
    `${root} -- launch the client from there: ${launch}`;
  const entries = [{ id: 'desk.elsewhere', group: 'Desk', icon: '', disabled: true,
    title: `The desk is running from ${root}`,
    describe: [`This client reads ${dir}, and no plan desk serves it, so nothing here can run.`,
      `A desk for fleet ${d.fleet || '(unnamed)'} is up (pid ${d.pid}) in ${root}, answering the client folder ${d.dir}.`,
      `To use it, close this client and launch the one from that checkout: ${launch} (then L), or prod.ps1 for prod.`,
      ...(desks.length > 1 ? [`Other desks: ${desks.slice(1).map(o => `${deskRoot(o)} (fleet ${o.fleet || '-'})`).join('; ')}.`] : [])]
      .join('\n\n') }];
  return renderPlanView({ pid, ack, control: 'none', status, entries, messages }, now);
}

// One pass over the other folders. `state` keeps each stray client's ack and messages.
export function serveStrays({ ownDir, folders, state = new Map(), now = Date.now(), alive = pidAlive, log = () => {} }) {
  // Which other folders have a client open at all -- stat only. Usually none, and then nothing else is read.
  const open = folders.filter(d => !sameDir(d, ownDir)).map(d => [d, freshRequests(join(d, 'plan', 'in'), now)]).filter(([, f]) => f.length);
  if (!open.length) return 0;
  const desks = desksIn(folders, { now, alive });
  if (!desks.length) return 0;
  let served = 0;
  for (const [dir, files] of open) {
    if (liveDesk({ dir }, { now, alive })) continue;
    try { if (now - statSync(join(dir, 'plan', 'desk.json')).mtimeMs < STRAY_QUIET_MS) continue; } catch { /* never had one */ }
    const inDir = join(dir, 'plan', 'in');
    for (const f of files) {
      let req; try { req = parsePlanRequest(readFileSync(join(inDir, f), 'utf8'), now); } catch { req = null; }
      if (!req || String(req.pid) + '.tsv' !== f) continue;
      const key = `${resolve(dir)}|${req.pid}`;
      const st = state.get(key) ?? { ack: lastAck(dir, req.pid), messages: [] };
      for (const r of req.requests.filter(r => r.seq > st.ack).sort((a, b) => a.seq - b.seq)) {
        st.ack = r.seq;
        st.messages.push({ seq: r.seq, ok: false, message: `not run: no plan desk serves this client. The desk is ` +
          `running from ${deskRoot(desks[0])}; launch the client from there.` });
        st.messages = st.messages.slice(-12);
        log(`[plan stray] ${dir} pid ${req.pid}: refused ${r.entry} -- its desk runs from ${deskRoot(desks[0])}`);
      }
      try { writeAtomic(join(dir, 'plan', 'out', f), elsewhereView({ pid: req.pid, ack: st.ack, dir, desks, messages: st.messages }, Date.now())); }
      catch { continue; }
      state.set(key, st); served++;
    }
  }
  return served;
}

// ------------------------------------------------------------------ the loop
export function rosterAgents(stateFile) {
  try {
    const j = JSON.parse(readFileSync(stateFile, 'utf8'));
    return Object.entries(j).map(([agent, v]) => ({ agent, account: String(v?.credentials?.account ?? '').toLowerCase(),
      character: v?.credentials?.character ?? v?.character ?? null }));
  } catch { return []; }
}

// THE REQUEST FILES OF CLIENTS THAT ARE OPEN, by modification time alone. A closed client's file
// stays behind forever (prod's folder held 57, the oldest four days old), and reading and parsing
// every one of them each second -- then the providers, then a 157 KB roster -- was what an idle
// desk spent its time on. Nothing is read unless something is fresh.
export function freshRequests(inDir, now = Date.now()) {
  let names; try { names = readdirSync(inDir).filter(f => /^\d+\.tsv$/.test(f)); } catch { return []; }
  return names.filter(f => { try { const t = statSync(join(inDir, f)).mtimeMs; return t <= now + 1000 && now - t <= FRESH_MS; } catch { return false; } });
}

export async function createDesk({ fleet, dir, substrate, providerDirs, log = console.error, roster = null, stateFile = stateFileFor(fleet) }) {
  const state = new Map();   // pid -> { ack, messages }
  roster ??= () => rosterAgents(resolveFleet(['--fleet', fleet === '' ? '-' : fleet]).stateFile);
  let presenceWritten = null;
  async function tick(now = Date.now()) {
    const inDir = join(dir, 'plan', 'in');
    const files = freshRequests(inDir, now);
    if (!files.length) {
      // Nobody at a keyboard: say so once, not every second.
      if (substrate && presenceWritten !== '{}') { try { writeAtomic(join(substrate, 'human-presence.json'), '{}'); presenceWritten = '{}'; } catch {} }
      return 0;
    }
    const providers = await loadProviders(providerDirs);
    const agents = roster();
    const presence = {};
    let served = 0;
    for (const f of files) {
      let req; try { req = parsePlanRequest(readFileSync(join(inDir, f), 'utf8'), now); } catch { req = null; }
      if (!req || String(req.pid) + '.tsv' !== f) continue;
      const identity = `${req.server}|${req.account}|${req.character}`;
      const prior = state.get(req.pid);
      const st = prior?.identity === identity ? prior : { ack: lastAck(dir, req.pid), messages: [], identity };
      const me = agents.find(a => a.account === req.account) ?? null;
      const ctx = { fleet, substrate, stateFile, harness: HARNESS, dir, now, log, agents,
                    client: { ...req, agent: me?.agent ?? null }, desk: st };
      const g = await gatherEntries(providers, ctx);
      for (const r of req.requests.filter(r => r.seq > st.ack).sort((a, b) => a.seq - b.seq)) {
        st.ack = r.seq;                                          // at most once, even if it throws
        const out = await runRequest(r, g, ctx);
        st.messages.push({ seq: r.seq, ...out }); st.messages = st.messages.slice(-12);
        log(`[plan ${me?.agent ?? req.account}] ${r.entry} ${JSON.stringify(r.args)} -> ${out.ok ? 'ok' : 'refused'}: ${out.message}`);
      }
      // Standing work a provider does every tick for this client (e.g. the Full Auto courier).
      for (const p of providers) if (typeof p.tick === 'function') {
        try { await p.tick(ctx); } catch (e) { log(`[plan ${me?.agent ?? req.account}] ${p.id} tick: ${e.message}`); }
      }
      if (me && ctx.control !== 'keeper') presence[me.agent] = { character: req.character, player_id: req.player_id, with: req.room,
                                     inventory: req.inventory, pid: req.pid, at: req.at };
      const after = st.messages.length && req.requests.length ? await gatherEntries(providers, ctx) : g;
      const control = ctx.control ?? 'none';
      // THE CHARACTER'S KILLS/30M BESIDE THE BOTS' (m59-human-kills.mjs): by hand from the gate proxy, by keeper from
      // the keepers, one ledger, read at most every 15 s. Operator 2026-11-04: compare my rate with the fleet's.
      const kills = me ? await recentKillRates().then(rows => ' | ' + killStatusLine(rows, req.character)).catch(() => '') : '';
      const status = me ? `${me.agent} (${req.character}) on fleet ${fleet || '(unnamed)'}${kills}` :
        `account ${req.account} is not in fleet ${fleet || '(unnamed)'}'s roster — fleet plans need a fleet character`;
      const write = () => writeAtomic(join(dir, 'plan', 'out', f), renderPlanView({ version: req.version, pid: req.pid, ack: st.ack, control, status,
        entries: after.entries, messages: st.messages, logs: req.capabilities.logs ? st.logs ?? [] : [],
        allies: st.allies, notices: st.notices, sheet: req.version >= 4 ? st.sheet ?? {} : null }, Date.now()));
      write();
      // A pass takes a second, and a wound must be on the screen within two: `again` writes the same view in
      // between, when a provider says that something it shows has changed.
      st.again = { until: Date.now() + 3000, run: () => { if (providers.map(p => p.live?.(ctx)).some(Boolean)) write(); } };
      state.set(req.pid, st); served++;
    }
    // WHO IS AT A KEYBOARD, AND WITH WHOM. The broker has no room for a piloted character (its
    // keeper is offline); the client does. Scripts that meet people read this, never the client files.
    if (substrate) { try { presenceWritten = JSON.stringify(presence, null, 1);
                           writeAtomic(join(substrate, 'human-presence.json'), presenceWritten); } catch {} }
    return served;
  }
  const again = () => { for (const st of state.values()) if (st.again?.until > Date.now()) st.again.run(); };
  return { tick, state, again };
}

// THE LOOP IS A FUNCTION, NOT TOP-LEVEL AWAIT, BECAUSE A PROVIDER IMPORTS THIS FILE. Measured
// 2026-10-29: tools/plans/fleetscripts.mjs imports parseArgs from here, and in a desk process this
// file is the entry module. With the loop at top level its evaluation never finished, so the first
// tick with a client open dynamically imported a provider that waits on a module still evaluating:
// for ever. The desk beat once, answered nobody, went stale -- and every press of the terminal's L
// started another one that did the same. Thirty-six were found. Ending evaluation here lets any
// provider import anything from this file.
if (process.argv[1]?.endsWith('m59-plan-desk.mjs')) main().catch(e => { console.error(`plan desk: ${e.stack ?? e.message}`); process.exit(1); });

async function main() {
  const argv = process.argv.slice(2);
  const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const { fleet } = resolveFleet(argv);
  const substrate = resolve(arg('substrate', join(HARNESS, 'substrate')));
  const dir = resolve(arg('dir', process.env.M59_CLIENT_CONTEXT_DIR || join(HARNESS, 'substrate', 'client-context')));
  const providerDirs = [join(HERE, 'plans'), join(substrate, 'plans')];
  const desk = await createDesk({ fleet, dir, substrate, providerDirs });
  console.error(`plan desk: fleet ${fleet || '(unnamed)'}, substrate ${substrate}, files under ${join(dir, 'plan')}`);
  if (argv.includes('--once')) { console.error(`served ${await desk.tick()} client(s)`); process.exit(0); }
  // ONE DESK PER CLIENT FOLDER. The broker starts one (startPlanDesk) and so does the fleet
  // terminal's L when no broker has (m59-tui.mjs ensurePlanDesk); either way a second is refused.
  const parent = Number(arg('parent', 0)) || null;
  const me = { pid: process.pid, since: Date.now() };
  const held = liveDesk({ dir, substrate }, { exceptPid: process.pid });
  if (held) { console.error(`a plan desk (pid ${held.pid}) is already serving ${held.dir ?? dir}`); process.exit(0); }
  const beats = deskBeatFiles({ dir, substrate });
  const heartbeat = () => {
    if (parent && !pidAlive(parent)) { console.error(`plan desk: broker pid ${parent} is gone; leaving with it`); process.exit(0); }
    const other = liveDesk({ dir, substrate }, { exceptPid: process.pid });
    if (other && yieldsTo(other, me)) { console.error(`plan desk pid ${other.pid} also started; this one (pid ${process.pid}) steps aside`); process.exit(0); }
    const h = JSON.stringify({ pid: process.pid, at: Date.now(), since: me.since, fleet,
      state_file: resolve(stateFileFor(fleet)), dir, substrate, root: HARNESS, parent });
    for (const f of beats) { try { writeAtomic(f, h); } catch {} }
  };
  // The other checkouts' client folders, re-listed every five minutes (a worktree can appear any
  // time, and listing 333 of them is a 200ms git call). ONLY THOSE WITH A plan/ FOLDER, which a
  // client or a desk has used: reading all of them cost ~100ms a pass to answer three.
  const strays = new Map();
  let folders = [], listedAt = 0;
  const watchers = new Map();
  let wake = null;
  const relist = () => {
    folders = clientFolders(checkoutRoots(HARNESS), [process.env.M59_CLIENT_CONTEXT_DIR, dir]).filter(d => existsSync(join(d, 'plan')));
    listedAt = Date.now();
    // WOKEN BY THE CLIENT, NOT BY A TIMER. Each plan/ folder is watched; a client writing its
    // request (it rewrites it every second while open) is what ends an idle wait.
    for (const d of folders) if (!watchers.has(d)) {
      try { watchers.set(d, watch(join(d, 'plan'), { recursive: true }, (_, name) => { if (/^in[\\/]/.test(String(name ?? ''))) wake?.(); })); }
      catch { /* unwatchable: the idle timeout still covers it */ }
    }
  };
  mkdirSync(join(dir, 'plan'), { recursive: true });
  process.on('exit', () => {
    for (const f of beats) { try { const h = JSON.parse(readFileSync(f, 'utf8')); if (h.pid === process.pid) writeFileSync(f, JSON.stringify({ ...h, at: 0 })); } catch {} }
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
  // TWO SPEEDS. While a client is open: once a second, because the client rewrites its request
  // every second and calls a reply older than six seconds "not answering" (planpane.c Fresh).
  // While none is: nothing, until a watched folder changes or IDLE_BEAT_MS passes. The independent
  // heartbeat below stays fresh even while a provider awaits a bounded broker control transfer.
  const IDLE_BEAT_MS = 10_000;
  heartbeat();
  setInterval(heartbeat, 5000).unref();
  // A responsive async pass can legitimately await the broker for up to 120 seconds. Keep that
  // window alive, but still leave if a pass never returns so the broker can replace a wedged desk.
  const WEDGED_MS = 180_000;
  let passAt = Date.now();
  setInterval(() => { try { desk.again(); } catch (e) { console.error(`plan desk: ${e.message}`); } }, 300).unref();
  setInterval(() => {
    if (Date.now() - passAt <= WEDGED_MS) return;
    console.error(`plan desk: no pass completed in ${Math.round((Date.now() - passAt) / 1000)}s; leaving so a working desk can serve ${dir}`);
    process.exit(1);
  }, 5000).unref();
  for (;;) {
    passAt = Date.now();
    if (parent && !pidAlive(parent)) { console.error(`plan desk: broker pid ${parent} is gone; leaving with it`); process.exit(0); }
    if (Date.now() - listedAt > 300_000) relist();
    let busy = 0;
    try { busy += await desk.tick(); } catch (e) { console.error(`plan desk tick: ${e.stack ?? e.message}`); busy++; }
    try { busy += serveStrays({ ownDir: dir, folders, state: strays, log: m => console.error(m) }); }
    catch (e) { console.error(`plan desk strays: ${e.message}`); }
    await new Promise(r => { const t = setTimeout(r, busy ? 1000 : IDLE_BEAT_MS); if (!busy) wake = () => { clearTimeout(t); wake = null; r(); }; });
    wake = null;
  }
}
