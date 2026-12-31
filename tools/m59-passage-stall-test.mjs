#!/usr/bin/env node
// OFFLINE. A keeper that stops moving gives a narrow passage back, and only when its body is outside it.
//   node tools/m59-passage-stall-test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configureSpotClaimStore, filePassageSnapshot } from './m59-spotclaims.mjs';
import { claimPassageMove, releaseStalledPassage, PASSAGE_STALL_MS } from './m59-passage-admission.mjs';

const geo = { rows: 5, cols: 9, collisionReady: true, walkable: (r, c) =>
  (r >= 2 && r <= 4 && ((c >= 1 && c <= 3) || (c >= 7 && c <= 9))) || (r === 3 && c >= 4 && c <= 6) };
const point = (row, col, predicted = false) => ({ x: col * 64 + 32, y: row * 64 + 32, row, col, predicted });
const body = (name, col, truth) => { const s = { name, reads: 0, client: { host: 'lab', port: 9, selfId: name, self: point(3, col),
  room: { id: 999, objects: new Map() } }, world: { room: { num: 99 }, geometry: geo } };
  s.confirmPosition = async () => { s.reads++; const at = truth?.(); if (at) s.client.self = at; return at ?? null; }; return s; };
const later = { now: () => Date.now() + PASSAGE_STALL_MS + 1 };
const dir = mkdtempSync(join(tmpdir(), 'm59-stall-'));
try {
  for (const file of [false, true]) {
    configureSpotClaimStore(file ? { directory: dir, namespace: 'stall' } : { enabled: false });
    const how = file ? 'file' : 'local';
    // The Icky Cave: refused at the mouth, position still predicted, errand hung.
    const a = body('a' + how, 3, () => point(3, 3)), b = body('b' + how, 7);
    assert.equal(claimPassageMove(a, point(3, 4)), null);
    a.client.self = point(3, 4, true);
    assert.equal(claimPassageMove(b, point(3, 6)).traffic, 'passage_admission');
    assert.equal(await releaseStalledPassage(a), false, how + ': a fresh claim is left alone');
    assert.equal(a.reads, 0, how + ': and costs no read');
    assert.equal(await releaseStalledPassage(a, later), true, how + ': a stalled body outside gives it back');
    if (file) assert.deepEqual(filePassageSnapshot(), []);
    assert.equal(claimPassageMove(b, point(3, 6)), null, how + ': the waiter is admitted');
    // b now walks in and stops inside: it keeps the passage however long it stands there.
    b.confirmPosition = async () => { b.client.self = point(3, 5); return b.client.self; };
    assert.equal(await releaseStalledPassage(b, later), false, how + ': a body inside is never evicted');
    assert.equal(claimPassageMove(a, point(3, 4)).traffic, 'passage_admission');
    // No answer proves nothing.
    b.client.self = point(3, 7, true); b.confirmPosition = async () => null;
    assert.equal(await releaseStalledPassage(b, later), false, how + ': an unread position releases nothing');
    // A step taken while the position was being read keeps its ticket.
    b.client.self = point(3, 5);
    b.confirmPosition = async () => { b.client.self = point(3, 7); b._passage.touched = Date.now() + 2 * PASSAGE_STALL_MS; return b.client.self; };
    assert.equal(await releaseStalledPassage(b, later), false, how + ': movement during the read keeps the claim');
    b._passage.touched = 0; b.confirmPosition = async () => b.client.self;
    assert.equal(await releaseStalledPassage(b, later), true);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log('ok - a stalled holder outside gives the passage back; a body inside keeps it');
