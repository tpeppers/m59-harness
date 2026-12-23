#!/usr/bin/env node
// Offline. Runs the 3D room page's own script against a stand-in for three.js and a fake /room3d-data/.
import assert from 'node:assert/strict';
import { renderRoom3D, roomPoint } from './m59-room3d.mjs';

// 64 steps to a square, 1-based; the page draws at +0.5. So wire/64 - 1 must come out on screen.
assert.deepEqual(roomPoint({ x: 5 * 64 + 16, y: 3 * 64 + 48, col: 5, row: 3 }, 10, 8), { x: 3.75, z: 2.25 });
assert.deepEqual(roomPoint({ x: 5 * 64 + 32, y: 3 * 64 + 32, col: 5, row: 3 }), roomPoint({ col: 5, row: 3 }));
assert.deepEqual(roomPoint({ x: null, y: null, col: 5, row: 3 }), { x: 4, z: 2 }, 'an older keeper sends squares only');
assert.deepEqual(roomPoint({ x: 99999, y: 0, col: 9, row: 1 }, 10, 8), { x: 9.5, z: -0.5 }, 'kept inside the room');

const cols = 10, rows = 8, step = { x: 5 * 64 + 16, y: 3 * 64 + 48, col: 5, row: 3 };
const heights = Array.from({ length: cols * rows }, (_, i) => i % cols === 4 ? 2 : 0);   // column 5 is a ledge
const html = renderRoom3D('Alder', { cols, rows, self: step, heights: { heights, min: 0, max: 2 },
  objects: [{ ...step, name: 'Alder', is_self: true }, { col: 2, row: 2, name: 'moss crab' }] }, null);
let script = html.match(/<script type="module">([\s\S]*)<\/script>/)[1];
assert.equal((script.match(/await import\(/g) ?? []).length, 2);
script = script.replace(/await import\('[^']*'\)/g, 'STUB');

const spheres = [];
const node = kind => { const children = [];
  return new Proxy(function () {}, { get(t, k) {
    if (k === 'children') return children;
    if (k === 'add') return child => children.push(child);
    if (k === 'remove') return child => { const i = children.indexOf(child); if (i >= 0) children.splice(i, 1); };
    if (k === 'traverse') return f => f({});
    if (k === 'position') return t.pos ??= { set(x, y, z) { Object.assign(this, { x, y, z }); if (kind === 'SphereGeometry') spheres.push([x, y, z].map(v => Math.round(v * 1000) / 1000)); } };
    if (k === Symbol.toPrimitive) return () => 0;
    return t[k] ??= node('');
  }, apply: () => node(''), construct: () => node('') }); };
const STUB = new Proxy({}, { get: (_, kind) => kind === 'then' ? undefined : function (geometry) { return node(kind === 'Mesh' ? geometry?.__kind ?? '' : kind); } });
const withKind = new Proxy(STUB, { get: (t, kind) => kind === 'SphereGeometry' ? function () { return { __kind: 'SphereGeometry' }; } : t[kind] });
const element = () => ({ style: {}, textContent: '', innerHTML: '', getContext: () => ({ fillText() {} }) });
const elements = {}; const errors = [];
const document = { getElementById: id => elements[id] ??= element(), querySelector: () => element(), createElement: element };
const intervals = []; let answer, asked = 0;
const fetchFake = () => { asked++; return new Promise(resolve => { answer = data => resolve({ ok: true, json: async () => data }); }); };
const settle = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));
const AsyncFunction = (async () => {}).constructor;
await new AsyncFunction('STUB', 'document', 'window', 'fetch', 'setInterval', 'requestAnimationFrame', 'addEventListener', 'devicePixelRatio', 'innerWidth', 'innerHeight', script)(
  withKind, document, { location: { reload() { errors.push('reload'); } } }, fetchFake, (run, ms) => intervals.push([run, ms]), () => {}, () => {}, 1, 800, 600);
assert.equal(elements.err?.textContent ?? '', '');

// Own body: 5*64+16 is 4.25 squares in; 3*64+48 is 2.75. Its height is the ledge's, not zero.
assert.deepEqual(spheres, [[4.25, 2.55, 2.75], [1.5, 0.4, 1.5]], 'the first picture');
assert.deepEqual(intervals.map(i => i[1]), [1000], 'once a second');
assert.equal(asked, 1);
intervals[0][0](); assert.equal(asked, 1, 'a slow answer is waited for');
spheres.length = 0;
const moved = roomPoint({ x: step.x + 16, y: step.y, col: 5, row: 3 }, cols, rows);
answer({ roomNum: 1, objects: [{ ...moved, t: 0, n: 'Alder', id: 1 }] }); await settle();
assert.deepEqual(spheres, [[4.5, 2.55, 2.75]], 'a quarter of a square is visible');
intervals[0][0](); assert.equal(asked, 2);
assert.deepEqual(errors, []);
console.log('PASS 3D room: exact places at first draw and on each poll, height of the square stood on, one question a second, none overlapping');
