// A PERSON AT A DEBUG CLIENT, for m59-possession-rig.mjs. Started by it; useless alone.
//
// Logs in with the harness's own protocol client, walks at most one step a second as the real client reports
// it, and writes the same files: native/<pid>.tsv, plan/in/<pid>.tsv and guide/in/<pid>.tsv. It reads
// guide/out/<pid>.tsv every 250 ms and does what clientd3d/m59guide.c does with it: `shown` at once, `seen`
// half a second later, `accepted` or `declined` when told, `near` within a square and a half.
//
// Commands, one JSON line each on stdin: login, quit, walk {x,y}, go, obey {how}, menu {display}, freeze {ms}.
//   how: 'follow' does each order as a person would; 'accept' says yes and stands still; 'decline'; 'ignore'.
import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { M59Client } from './m59-client.mjs';
import { parseGuide, renderGuideRequest } from './m59-guide-format.mjs';

const o = JSON.parse(process.argv[2]), pid = process.pid;
const say = (what, more = {}) => process.stdout.write(JSON.stringify({ what, at: Date.now(), ...more }) + '\n');
const c = new M59Client({ host: '127.0.0.1', port: o.port, verbose: false });
let how = 'ignore', goal = null, display = true, session = null, frozen = 0, room = null, view = null, inputAt = Date.now(), swingAt = 0;
const orders = new Map();                                    // id -> { rev, facts:Map, first, seen }
const wire = v => (v - 64) * 16, me = () => c.room.objects.get(c.selfId);
const write = (dir, text) => { const f = join(o.ctx, dir, `${pid}.tsv`); if (!existsSync(join(o.ctx, dir))) return; try { writeFileSync(f + '.tmp', text); renameSync(f + '.tmp', f); } catch { /* being read: next time */ } };
const where = () => ({ player_id: c.selfId, room_object: c.room.id, room_resource: c.roomRsc, room_security: c.room.security >>> 0 });

function contextFiles() {
  const m = me(), at = Date.now(), w = where(); if (!m || !w.room_resource) return;
  const head = [at, pid, encodeURIComponent(o.server), encodeURIComponent(o.account), encodeURIComponent(o.character), w.player_id, w.room_object, w.room_resource, w.room_security].join('\t');
  write('native', `M59CTXREQ\t1\t${head}\nP\t${wire(m.x)}\t${wire(m.y)}\t0\nEND\n`);
  mkdirSync(join(o.ctx, 'plan', 'in'), { recursive: true });
  write('plan/in', ['M59PLANREQ', 1, at, pid, encodeURIComponent(o.server), encodeURIComponent(o.account), encodeURIComponent(o.character), w.player_id, 0].join('\t') + '\nEND\n');
}
function guideFile() {
  const m = me(); if (!o.guide || !m || !session) return;
  write('guide/in', renderGuideRequest({ at: Date.now(), pid, session, server: o.server, account: o.account, character: o.character, ...where(), caps: ['orders'], front: true, display, idle_s: Math.floor((Date.now() - inputAt) / 1000),
    position: { x: wire(m.x), y: wire(m.y), angle: 0 }, target: view?.orders.find(x => x.action === 'attack' && orders.get(x.id)?.facts.has('accepted'))?.object ? { object_id: view.orders[0].object.object_id, name: view.orders[0].object.name } : null,
    facts: [...orders].flatMap(([order_id, s]) => [...s.facts].map(([fact, f]) => ({ order_id, rev: f.rev, fact, distance: f.distance }))) }));
}
const distance = v => { const m = me(), p = v.ground ? { x: v.ground.col * 64 + 32, y: v.ground.row * 64 + 32 } : v.object ? c.room.objects.get(v.object.object_id) : null; return m && p ? { d: Math.hypot(p.x - m.x, p.y - m.y) / 64, p } : null; };

function look() {
  let text = null; try { text = parseGuide(readFileSync(join(o.ctx, 'guide', 'out', `${pid}.tsv`), 'utf8'), Date.now()); } catch { /* none yet */ }
  if (text?.session === session) view = text; else if (!text) view = null;
  const live = new Set(), over = new Set(['completed', 'declined', 'expired', 'cancelled', 'replaced', 'failed']);
  for (const v of display && view ? view.orders : []) {
    live.add(v.id);
    let s = orders.get(v.id);
    if (!s) { orders.set(v.id, s = { first: Date.now(), facts: new Map(), rev: v.rev, state: null }); say('order', { id: v.id, action: v.action, title: v.title }); }
    const mark = JSON.stringify([v.ground, v.object]); if (s.mark !== mark) { s.mark = mark; say('mark', { id: v.id, ground: v.ground, object: v.object }); }
    if (s.state !== v.state) { s.state = v.state; say('order-state', { id: v.id, state: v.state }); }
    if (s.rev !== v.rev) { s.rev = v.rev; s.facts.delete('near'); }
    if (over.has(v.state)) continue;
    const far = distance(v), fact = f => { if (!s.facts.has(f) || s.facts.get(f).rev !== v.rev && f !== 'accepted') { s.facts.set(f, { rev: v.rev, distance: far ? Math.round(far.d * 10) / 10 : null }); return true; } };
    let news = fact('shown');
    for (const f of s.facts.values()) f.distance = far ? Math.round(far.d * 10) / 10 : null;
    if (Date.now() - s.first >= 500 && fact('seen')) news = true;
    if (Date.now() - s.first >= 800 && how !== 'ignore') {
      if (how === 'decline') { if (fact('declined')) news = true; }
      else if (fact('accepted')) { news = true; inputAt = Date.now(); }
    }
    if (far && far.d <= 1.5 && ['move', 'regroup', 'exit', 'hold'].includes(v.action) && fact('near')) news = true;
    if (how === 'follow' && s.facts.has('accepted')) {
      if (['cast', 'hold'].includes(v.action)) { if (Date.now() - s.first >= 2600 && fact('done')) news = true; }
      else if (far) goal = { ...far.p, reach: v.action === 'attack' ? 1.5 : 0.5 };
      if (v.action === 'exit' && far && far.d <= 1.5) c.go();
      if (v.action === 'attack' && far && far.d <= 2 && Date.now() - swingAt > 900) { swingAt = Date.now(); c.attack(v.object.object_id); }
    }
    if (news) guideFile();
  }
  for (const id of orders.keys()) if (!live.has(id)) orders.delete(id);
}
function step() {
  const m = me(); if (!m || !goal) return;
  const dx = goal.x - m.x, dy = goal.y - m.y, d = Math.hypot(dx, dy);
  if (d <= (goal.reach ?? 0) * 64 || d < 2) { goal = null; return; }
  const k = Math.min(1, 160 / d), x = Math.round(m.x + dx * k), y = Math.round(m.y + dy * k);
  c.moveTo(x, y, 36); inputAt = Date.now();
  Object.assign(m, { x, y });                                // the server does not tell us; the real client moves itself
  say('moved', { x, y, room: c.room.id });
}
c.onEvent = e => {
  if (e.kind === 'room-entered') { goal = null; view = null; if (!session) session = Buffer.from(`${pid}-${Date.now()}`).toString('hex').slice(0, 32); }
  if (e.kind === 'room-contents' && me() && room !== c.room.id) { room = c.room.id; if (!c.saidIn) { c.saidIn = true; c.startKeepalive?.(10_000); say('in-game', { id: c.selfId }); } else say('new-room', { id: c.selfId }); contextFiles(); guideFile(); }
  if (e.kind === 'server-save' && e.phase === 'end') c.requestPlayer();
};
c.onConnectionClosed = () => { say('disconnected'); process.exit(0); };
const every = (ms, f) => setInterval(() => { if (Date.now() >= frozen && c.saidIn) try { f(); } catch (e) { say('error', { why: e.message }); } }, ms);
every(500, contextFiles); every(500, guideFile); every(250, look); every(1000, step);
every(200, () => say('state', { x: me()?.x, y: me()?.y, room: c.room.id, rsc: c.roomRsc, id: c.selfId, orders: view?.orders ?? [], status: view?.status ?? '' }));
createInterface({ input: process.stdin }).on('line', async l => {
  const m = JSON.parse(l);
  if (m.cmd === 'login') { try { await c.login(o.account, 'anything'); } catch (e) { console.error(e.message); process.exit(1); } }
  if (m.cmd === 'walk') goal = { x: m.x, y: m.y };
  if (m.cmd === 'go') c.go();
  if (m.cmd === 'obey') { how = m.how; }
  if (m.cmd === 'menu') display = m.display;
  if (m.cmd === 'freeze') frozen = Date.now() + m.ms;        // the window is being dragged: nothing is written
  if (m.cmd === 'quit') process.exit(0);
}).on('close', () => process.exit(0));
say('ready');
