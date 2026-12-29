// The two small text files a person's debug client and the broker exchange about orders:
//   <context>/guide/in/<pid>.tsv    client -> broker   M59GUIDEREQ  parse/renderGuideRequest
//   <context>/guide/out/<pid>.tsv   broker -> client   M59GUIDE     parse/renderGuide
// Pure text in, plain objects out: no files, sockets, processes or clocks. The broker's order book,
// its position reader and the friend gate all use this one parser.
//
// Rows are tab-separated, text is percent-encoded UTF-8, and the last line is END, so a file that
// was cut short never parses. Two kinds of "wrong" are kept apart on purpose:
//   * NEWER than us (unknown row, extra trailing field, unknown fact, action or state): skipped.
//   * BROKEN (bad number, bad text, missing field, repeated row, over 32 KB): the whole file is null.
//
// `now` is for freshness. Pass null to skip that test, for text from ANOTHER COMPUTER whose clock
// may be off: judge it by when it arrived, then write your own `at`.
//
// A pid may be larger than a real one: a client on another computer gets a made-up number of 13 digits
// here (m59-plan-relay.mjs, REMOTE_PID_BASE), so that it can never be a local client's.
//
// request: { at, pid, session, server, account, character, player_id, room_object, room_resource,
//            room_security, caps:[word], front, display, idle_s,
//            position:{x,y,angle}|null, target:{object_id,name}|null,
//            facts:[{order_id,rev,fact,distance|null}] }
//   position is in CLIENT units, 1024 per square and 0-based. distance is in squares.
// view:    { at, pid, session, status, orders:[{ id, rev, action, state, left_ms, room_resource,
//            room_security, quiet, title, ground:{col,row}|null, object:{object_id,name,friendly}|null,
//            destination:{room_resource,name}|null, spell:{name,harmful}|null,
//            marks:[{object_id,name}], count:{done,left}|null, next:{col,row,room,name,rooms_left|null}|null,
//            bring:{item,amount,asker}|null, leader:name|null, from:name|null,
//            item:name|null, formation:{shape,facing}|null }] }
//   ground is a whole 1-based square. A room_resource of 0 means not known.
//   From `marks` on they are for a client with the cap `orders2` (the last two: `orders3`), and are absent when not said; an older reader skips their rows.

export const GUIDE_MAX_BYTES = 32768;
export const GUIDE_FRESH_MS = 6000;
export const GUIDE_FACTS = Object.freeze(['shown', 'seen', 'accepted', 'declined', 'near', 'lost', 'invalid', 'done']);
// The second line needs the client's cap `orders2`: an older client cannot draw them.
export const ORDER_ACTIONS2 = Object.freeze(['attack_all', 'take', 'take_all', 'follow', 'assist', 'bring']);
// And these need `orders3` beside it.
export const ORDER_ACTIONS3 = Object.freeze(['retreat', 'formation', 'give', 'use', 'equip', 'rest']);
export const FORMATION_SHAPES = Object.freeze(['line', 'column', 'wedge']);
export const ORDER_ACTIONS = Object.freeze(['move', 'attack', 'exit', 'cast', 'route', 'hold', 'regroup', ...ORDER_ACTIONS2, ...ORDER_ACTIONS3]);
export const ORDER_ENDED = Object.freeze(['completed', 'declined', 'expired', 'cancelled', 'replaced', 'failed']);
export const ORDER_STATES = Object.freeze(['asked', 'seen', 'accepted', 'doing', 'stalled', ...ORDER_ENDED]);

const MAX_FACTS = 64, MAX_ORDERS = 8, MAX_MARKS = 32, MAX_TEXT = 256;
const U32 = 0xffffffff, MAX_INT = Number.MAX_SAFE_INTEGER, MAX_NATIVE = 1024 * 1024 - 1;
const CONTROL = /[\x00-\x1f\x7f]/g;
const TOKEN = /^[A-Za-z0-9_-]{1,64}$/, WORD = /^[a-z][a-z_-]{0,31}$/, CAPS = /^[A-Za-z0-9_.,-]{1,128}$/;

// ---------------------------------------------------------------- fields
export function encodeGuideText(value) {
  const plain = Array.from(String(value ?? '').toWellFormed().replace(CONTROL, ' ')).slice(0, MAX_TEXT).join('');
  return encodeURIComponent(plain).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

// Inside one parse, any bad field abandons the whole file.
const BAD = Symbol('bad guide file');
const bad = () => { throw BAD; };
const text = s => {
  let out; try { out = decodeURIComponent(s ?? bad()); } catch { bad(); }
  // Counted as the encoder counts: whole characters, not UTF-16 halves.
  return out.search(CONTROL) >= 0 || Array.from(out).length > MAX_TEXT ? bad() : out;
};
const int = (s, min = 0, max = U32) => {
  const n = /^\d{1,16}$/.test(s ?? '') ? Number(s) : bad();
  return n >= min && n <= max ? n : bad();
};
const flag = s => s === '1' ? true : s === '0' ? false : bad();
const token = s => TOKEN.test(s ?? '') ? s : bad();
const word = s => WORD.test(s ?? '') ? s : bad();
const squares = s => s === '-' ? null : /^\d{1,5}(\.\d{1,3})?$/.test(s ?? '') ? Number(s) : bad();

function rowsOf(source, magic, minimum) {
  if (typeof source !== 'string' || !source.endsWith('\nEND\n') || Buffer.byteLength(source) > GUIDE_MAX_BYTES) bad();
  const rows = source.slice(0, -5).split('\n').map(line => line.split('\t'));
  const head = rows.shift();
  if (head.length < minimum || head[0] !== magic || head[1] !== '1' || rows.some(r => r[0] === 'END')) bad();
  return [head, rows];
}
const freshAt = (s, now) => {
  const at = int(s, 1, MAX_INT);
  return now === null || (at <= now + 1000 && now - at <= GUIDE_FRESH_MS) ? at : bad();
};
const parsed = read => { try { return read(); } catch (e) { if (e === BAD) return null; throw e; } };

// ---------------------------------------------------------------- client -> broker
export function parseGuideRequest(source, now = Date.now()) {
  return parsed(() => {
    const [h, rows] = rowsOf(source, 'M59GUIDEREQ', 16);
    const caps = CAPS.test(h[12]) ? h[12] : bad();
    const record = { at: freshAt(h[2], now), pid: int(h[3], 1, MAX_INT), session: token(h[4]),
      server: text(h[5]), account: text(h[6]), character: text(h[7]), player_id: int(h[8], 1),
      room_object: int(h[9]), room_resource: int(h[10]), room_security: int(h[11]),
      caps: caps === '-' ? [] : caps.split(',').filter(Boolean),
      front: flag(h[13]), display: flag(h[14]), idle_s: int(h[15], 0, MAX_INT),
      position: null, target: null, facts: [] };
    if (!record.server || !record.account || !record.character) bad();
    const once = new Set();
    const first = kind => once.has(kind) ? bad() : once.add(kind);
    for (const f of rows) {
      if (f[0] === 'P') {
        first('P');
        const [x, y, angle] = f.slice(1, 4).map(s => /^-?\d{1,10}$/.test(s) ? Number(s) : bad());
        if (angle === undefined) bad();
        // Out of the map is a client between rooms: no position, but still a living client.
        if (x >= 0 && x <= MAX_NATIVE && y >= 0 && y <= MAX_NATIVE && angle >= 0 && angle < 4096) record.position = { x, y, angle };
      } else if (f[0] === 'T') {
        first('T');
        const object_id = int(f[1]), name = text(f[2]);
        if (object_id) record.target = { object_id, name };
      } else if (f[0] === 'S') {
        const fact = { order_id: token(f[1]), rev: int(f[2], 1), fact: word(f[3]), distance: squares(f[4]) };
        if (!GUIDE_FACTS.includes(fact.fact)) continue;
        if (record.facts.push(fact) > MAX_FACTS) bad();
      }
    }
    return record;
  });
}

// ---------------------------------------------------------------- broker -> client
export function parseGuide(source, now = Date.now()) {
  return parsed(() => {
    const [h, rows] = rowsOf(source, 'M59GUIDE', 6);
    const view = { at: freshAt(h[2], now), pid: int(h[3], 1, MAX_INT), session: token(h[4]), status: text(h[5]), orders: [] };
    const byId = new Map();
    for (const f of rows) if (f[0] === 'O') {
      const order = { id: token(f[1]), rev: int(f[2], 1), action: word(f[3]), state: word(f[4]), left_ms: int(f[5], 0, MAX_INT),
        room_resource: int(f[6]), room_security: int(f[7]), quiet: flag(f[8]), title: text(f[9]),
        ground: null, object: null, destination: null, spell: null };
      if (byId.has(order.id)) bad();
      byId.set(order.id, order);
      if (!ORDER_ACTIONS.includes(order.action) || !ORDER_STATES.includes(order.state)) continue;
      if (view.orders.push(order) > MAX_ORDERS) bad();
    }
    const DETAIL = {
      G: ['ground', f => ({ col: int(f[2], 1, 4096), row: int(f[3], 1, 4096) })],
      B: ['object', f => ({ object_id: int(f[2], 1), name: text(f[3]), friendly: flag(f[4]) })],
      D: ['destination', f => ({ room_resource: int(f[2]), name: text(f[3]) })],
      Z: ['spell', f => ({ name: text(f[2]), harmful: flag(f[3]) })],
      C: ['count', f => ({ done: int(f[2]), left: int(f[3]) })],
      N: ['next', f => ({ col: int(f[2], 1, 4096), row: int(f[3], 1, 4096), room: int(f[4], 1), name: text(f[5]), rooms_left: f[6] === '-' ? null : int(f[6]) })],
      I: ['bring', f => ({ item: text(f[2]), amount: int(f[3], 1), asker: text(f[4]) })],
      L: ['leader', f => text(f[2])],
      A: ['from', f => text(f[2])],
      E: ['item', f => text(f[2])],
      F: ['formation', f => ({ shape: FORMATION_SHAPES.includes(f[2]) ? f[2] : bad(), facing: int(f[3], 0, 359) })],
    };
    for (const f of rows) if (f[0] === 'M') {
      const order = byId.get(token(f[1])), mark = { object_id: int(f[2], 1), name: text(f[3]) };
      if (order && (order.marks ??= []).push(mark) > MAX_MARKS) bad();
    }
    for (const f of rows) {
      if (!Object.hasOwn(DETAIL, f[0])) continue;
      const order = byId.get(token(f[1]));
      if (!order) continue;
      const [key, read] = DETAIL[f[0]];
      if (order[key]) bad();
      order[key] = read(f);
    }
    return view;
  });
}

// ---------------------------------------------------------------- writing
// A writer never emits what its own reader would refuse: wrong data throws here, in the caller's
// test, and is not discovered as silence on somebody's screen.
const checked = (name, value, ok) => { if (!ok) throw new TypeError(`guide: invalid ${name}: ${String(value).slice(0, 80)}`); return value; };
const outInt = (name, v, min = 0, max = U32) => checked(name, v, Number.isSafeInteger(v) && v >= min && v <= max);
const outToken = (name, v) => checked(name, v, typeof v === 'string' && TOKEN.test(v));
const outText = (name, v) => { checked(name, v, typeof v === 'string' && v.length > 0); return encodeGuideText(v); };
const outOne = (name, v, list) => checked(name, v, list.includes(v));
const outFlag = v => v ? 1 : 0;
const outSquare = (name, v) => outInt(name, Math.floor(v), 1, 4096);   // a door's col,row may carry a fraction
function finish(rows) {
  const out = rows.map(r => r.join('\t')).join('\n') + '\nEND\n';
  if (Buffer.byteLength(out) > GUIDE_MAX_BYTES) throw new RangeError('guide: file over 32 KB');
  return out;
}

export function renderGuideRequest(r) {
  const caps = r.caps?.length ? r.caps.join(',') : '-';
  const rows = [['M59GUIDEREQ', 1, outInt('at', r.at, 1, MAX_INT), outInt('pid', r.pid, 1, MAX_INT), outToken('session', r.session),
    outText('server', r.server), outText('account', r.account), outText('character', r.character),
    outInt('player_id', r.player_id, 1), outInt('room_object', r.room_object), outInt('room_resource', r.room_resource),
    outInt('room_security', r.room_security), checked('caps', caps, CAPS.test(caps)), outFlag(r.front), outFlag(r.display),
    outInt('idle_s', r.idle_s, 0, MAX_INT)]];
  if (r.position) rows.push(['P', outInt('x', r.position.x, 0, MAX_NATIVE), outInt('y', r.position.y, 0, MAX_NATIVE),
    outInt('angle', r.position.angle, 0, 4095)]);
  rows.push(r.target ? ['T', outInt('target', r.target.object_id, 1), encodeGuideText(r.target.name)] : ['T', 0, '']);
  const facts = r.facts ?? [];
  checked('fact count', facts.length, facts.length <= MAX_FACTS);
  for (const s of facts) {
    const d = s.distance ?? null;
    rows.push(['S', outToken('order_id', s.order_id), outInt('rev', s.rev, 1), outOne('fact', s.fact, GUIDE_FACTS),
      d === null ? '-' : Math.round(checked('distance', d, Number.isFinite(d) && d >= 0 && d < 99999) * 100) / 100]);
  }
  return finish(rows);
}

export function renderGuide(v) {
  const rows = [['M59GUIDE', 1, outInt('at', v.at, 1, MAX_INT), outInt('pid', v.pid, 1, MAX_INT), outToken('session', v.session), encodeGuideText(v.status)]];
  const orders = v.orders ?? [];
  checked('order count', orders.length, orders.length <= MAX_ORDERS);
  checked('order ids', 'repeated', new Set(orders.map(o => o.id)).size === orders.length);
  for (const o of orders) {
    const id = outToken('order id', o.id);
    rows.push(['O', id, outInt('rev', o.rev, 1), outOne('action', o.action, ORDER_ACTIONS), outOne('state', o.state, ORDER_STATES),
      outInt('left_ms', Math.max(0, Math.round(o.left_ms)), 0, MAX_INT), outInt('room_resource', o.room_resource),
      outInt('room_security', o.room_security), outFlag(o.quiet), encodeGuideText(o.title)]);
    if (o.ground) rows.push(['G', id, outSquare('col', o.ground.col), outSquare('row', o.ground.row)]);
    if (o.object) rows.push(['B', id, outInt('object_id', o.object.object_id, 1), encodeGuideText(o.object.name), outFlag(o.object.friendly)]);
    if (o.destination) rows.push(['D', id, outInt('destination', o.destination.room_resource ?? 0), encodeGuideText(o.destination.name)]);
    if (o.spell) rows.push(['Z', id, encodeGuideText(o.spell.name), outFlag(o.spell.harmful)]);
    for (const m of (o.marks ?? []).slice(0, MAX_MARKS)) rows.push(['M', id, outInt('mark', m.object_id, 1), encodeGuideText(m.name)]);
    if (o.count) rows.push(['C', id, outInt('done', o.count.done), outInt('left', o.count.left)]);
    if (o.next) rows.push(['N', id, outSquare('col', o.next.col), outSquare('row', o.next.row), outInt('next room', o.next.room, 1),
      encodeGuideText(o.next.name), o.next.rooms_left === null ? '-' : outInt('rooms left', o.next.rooms_left)]);
    if (o.bring) rows.push(['I', id, outText('item', o.bring.item), outInt('amount', o.bring.amount, 1), encodeGuideText(o.bring.asker)]);
    if (o.leader) rows.push(['L', id, outText('leader', o.leader)]);
    if (o.from) rows.push(['A', id, outText('from', o.from)]);
    if (o.item) rows.push(['E', id, outText('item', o.item)]);
    if (o.formation) rows.push(['F', id, outOne('shape', o.formation.shape, FORMATION_SHAPES), outInt('facing', o.formation.facing, 0, 359)]);
  }
  return finish(rows);
}
