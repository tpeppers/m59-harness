#!/usr/bin/env node
// Offline: the meld recording hook, the backfill, and the /nodes board. No socket, no roster.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readNodeMemory, updateNodeMemory, nodeBit } from './m59-node-memory.mjs';
import { BASIC_NODES, BASIC_MASK, STONE_BY_ROOM, meldObservation, recordMeldMessage } from './m59-node-record.mjs';
import { backfill, collectCandidates } from './m59-node-backfill.mjs';
import { nodesReport, renderNodes, NODE_COLUMNS } from './m59-nodes-page.mjs';
import { TABS } from './m59-page-chrome.mjs';
import { isDashboardOnlyPath, dashboardRedirectUrl } from './m59-dashboard-route.mjs';

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('  FAIL ' + name); } };
const MELD = 'Closing your eyes, you put yourself in a trancelike state and reach out to bind yourself mystically with the node.  Reality expands and time collapses, until you come to, refreshed and invigorated.';
const ALREADY = 'You are already bonded with this mana node.';
const SERVER = '10.0.0.1:5959';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm59-nodes-'));
try {
  const dir = path.join(root, 'node-memory');

  // ---- the hook
  ok('the seven basic nodes are mask 0x13F', BASIC_MASK === 0x13f && BASIC_NODES.length === 7);
  ok('a room names its stone', STONE_BY_ROOM[27] === 'cave' && STONE_BY_ROOM[599] === 'ukgoth' && STONE_BY_ROOM[1016] === 'mausoleum');
  ok('a meld sentence in a stone room is a meld', meldObservation({ text: MELD, room: 45 })?.node === 'badlands');
  ok('already bonded is recorded as already', meldObservation({ text: ALREADY, room: 39 })?.status === 'already');
  ok('a meld sentence outside a stone room is nothing', meldObservation({ text: MELD, room: 50 }) === null);
  ok('an unknown room is nothing', meldObservation({ text: MELD, room: null }) === null);
  ok('a refusal is not a meld', meldObservation({ text: 'You are not close enough to the node.', room: 27 }) === null &&
     meldObservation({ text: 'You are disappointed.', room: 27 }) === null);
  ok('an ordinary line is nothing', meldObservation({ text: 'Hello there', room: 27 }) === null);

  const r1 = await recordMeldMessage({ server: SERVER, character: 'Alpha', text: MELD, room: 45, at: Date.parse('2026-12-01T00:00:00Z') }, { dir });
  ok('the hook writes node memory', r1 && (r1.mask & nodeBit('badlands')) && r1.observations[nodeBit('badlands')].status === 'melded');
  await recordMeldMessage({ server: SERVER, character: 'Alpha', text: ALREADY, room: 39, at: Date.parse('2026-12-01T01:00:00Z') }, { dir });
  const m1 = await readNodeMemory({ server: SERVER, character: 'Alpha' }, { dir });
  ok('...and an "already" lands as a held node', (m1.mask & nodeBit('victoria')) && m1.observations[nodeBit('victoria')].status === 'already');
  ok('...with evidence naming the room', /room 39/.test(m1.observations[nodeBit('victoria')].evidence));
  ok('a non-meld message writes nothing', (await recordMeldMessage({ server: SERVER, character: 'Alpha', text: 'hi', room: 45 }, { dir })) === null &&
     (await readNodeMemory({ server: SERVER, character: 'Alpha' }, { dir })).revision === m1.revision);
  let reported = null;
  const failed = await recordMeldMessage({ server: SERVER, character: 'Alpha', text: MELD, room: 27 },
    { dir, update: async () => { throw Error('disk full'); }, onError: e => { reported = e.message; } });
  ok('a write that throws resolves null and is reported, never rejected', failed === null && reported === 'disk full');
  let threw = false;
  try { await recordMeldMessage(null); } catch { threw = true; }
  ok('even garbage in never throws', !threw);
  // A stale lock: the hook gives up after the lock wait and still never rejects.
  const lockDir = path.join(root, 'locked');
  await updateNodeMemory({ server: SERVER, character: 'Locked' }, { kind: 'observe', node: 'cave', status: 'melded', evidence: 't', at: '2026-01-01T00:00:00Z' }, { dir: lockDir });
  const { memoryPath } = await import('./m59-node-memory.mjs');
  fs.writeFileSync(memoryPath({ server: SERVER, character: 'Locked' }, lockDir) + '.lock', '');
  const old = Date.now() - 60_000; fs.utimesSync(memoryPath({ server: SERVER, character: 'Locked' }, lockDir) + '.lock', old / 1000, old / 1000);
  const t0 = Date.now();
  const locked = await recordMeldMessage({ server: SERVER, character: 'Locked', text: MELD, room: 45 }, { dir: lockDir });
  ok('a stale .lock loses the write without throwing', locked === null && Date.now() - t0 < 8000);
  const prev = process.env.M59_NODE_RECORD; process.env.M59_NODE_RECORD = '0';
  ok('M59_NODE_RECORD=0 switches it off', (await recordMeldMessage({ server: SERVER, character: 'Off', text: MELD, room: 45 }, { dir })) === null);
  if (prev === undefined) delete process.env.M59_NODE_RECORD; else process.env.M59_NODE_RECORD = prev;

  // ---- the backfill
  const sub = path.join(root, 'substrate');
  fs.mkdirSync(path.join(sub, 'node-tours', 'nested'), { recursive: true });
  fs.mkdirSync(path.join(sub, 'mananodes'), { recursive: true });
  fs.writeFileSync(path.join(sub, 'node-tours', 'nested', 'tour.json'), JSON.stringify({
    format: 'm59-node-tour/1', at: '2026-10-20T04:38:37.867Z', agent: 't5', character: 'Beta',
    game_server: { host: '10.0.0.1', port: 5959 },
    nodes: [{ stone: 'badlands', status: 'melded', observation: { events: [{ kind: 'message', at: Date.parse('2026-10-20T04:45:00Z'), text: MELD }] } },
            { stone: 'cave', status: 'dead_node' }, { stone: 'peak', status: 'unknown' }] }));
  fs.writeFileSync(path.join(sub, 'node-tours', 'acq.json'), JSON.stringify({
    format: 'm59-node-acquisition/1', at: '2026-12-03T01:59:17Z', agent: 't4', node: 'peak', status: 'melded' }));
  fs.writeFileSync(path.join(sub, 'node-tours', 'rail.json'), JSON.stringify({ format: 'm59-rail/1' }));
  fs.writeFileSync(path.join(sub, 'mananodes', 'hk1.json'), JSON.stringify({ agent: 'hk1', character: 'Gamma',
    melded: [{ node: 'NODE_ORCCAVES', at: '2026-09-09T23:19Z' }] }));
  fs.writeFileSync(path.join(sub, 'mananodes', 'hk2.json'), JSON.stringify({ agent: 'hk2', character: 'Gone', melded: [] }));

  const noServer = collectCandidates({ substrate: sub });
  ok('a tour carries its own server and character', noServer.candidates.some(c => c.character === 'Beta' && c.node === 'badlands' && c.at === '2026-10-20T04:45:00.000Z'));
  ok('only melded/already tour rows are candidates', noServer.candidates.filter(c => c.character === 'Beta').length === 1);
  ok('an agent-only receipt is refused without --as', noServer.skipped.some(s => /agent t4/.test(s.why)));
  ok('a legacy record without --server is refused', noServer.skipped.some(s => /no server/.test(s.why)));

  const bdir = path.join(root, 'bf-memory');
  const dry = await backfill({ substrate: sub, server: SERVER, as: { t4: 'Delta' }, dir: bdir });
  ok('dry by default: plans three adds', dry.plan.filter(p => p.action === 'would add').length === 3);
  ok('...and writes nothing', !fs.existsSync(bdir));
  const wet = await backfill({ substrate: sub, server: SERVER, as: { t4: 'Delta' }, dir: bdir, write: true });
  ok('--write adds them', wet.plan.filter(p => p.action === 'added').length === 3);
  ok('...as observations in node memory', ((await readNodeMemory({ server: SERVER, character: 'Gamma' }, { dir: bdir })).mask & nodeBit('cave')) > 0 &&
     ((await readNodeMemory({ server: SERVER, character: 'Delta' }, { dir: bdir })).mask & nodeBit('peak')) > 0);
  const revs = (await readNodeMemory({ server: SERVER, character: 'Beta' }, { dir: bdir })).revision;
  const again = await backfill({ substrate: sub, server: SERVER, as: { t4: 'Delta' }, dir: bdir, write: true });
  ok('a second run adds nothing (idempotent)', again.plan.every(p => p.action === 'skip') &&
     (await readNodeMemory({ server: SERVER, character: 'Beta' }, { dir: bdir })).revision === revs);

  // ---- the board
  await updateNodeMemory({ server: SERVER, character: 'Alpha' }, { kind: 'set', mask: 0, evidence: 'test reset', at: '2026-12-02T00:00:00Z' }, { dir });
  for (const node of ['ukgoth', 'peak', 'sentinel', 'ancient', 'victoria', 'cave'])
    await updateNodeMemory({ server: SERVER, character: 'Alpha' }, { kind: 'observe', node, status: 'melded', evidence: 'test', at: '2026-12-02T01:00:00Z' }, { dir });
  await updateNodeMemory({ server: SERVER, character: 'Omega' }, { kind: 'observe', node: 'badlands', status: 'melded', evidence: 'tour <x>', at: '2026-12-02T01:00:00Z' }, { dir });
  await updateNodeMemory({ server: SERVER, character: 'Omega' }, { kind: 'observe', node: 'cave', status: 'lost', evidence: 'test', at: '2026-12-02T01:00:00Z' }, { dir });
  const report = await nodesReport({ server: SERVER, dir, characters: [
    { agent: 't2', character: 'Omega', max_hp: 90, max_mana: 40 },
    { agent: 't1', character: 'Alpha', max_hp: 120 },
    { agent: 't3', character: 'Newbie', max_hp: 30 },
  ] });
  const row = n => report.rows.find(r => r.character === n);
  ok('the seven basic nodes are the first columns, in order', NODE_COLUMNS.slice(0, 7).map(c => c.key).join() === BASIC_NODES.join() &&
     report.columns.length === NODE_COLUMNS.length && NODE_COLUMNS.some(c => c.key === 'corpse'));
  ok('rows are sorted by name', report.rows.map(r => r.character).join() === 'Alpha,Newbie,Omega');
  ok('Alpha (set mask 0 then six melds) has six of seven, badlands known absent',
     row('Alpha').basic.have === 6 && row('Alpha').cells.find(c => c.key === 'badlands').state === 'absent');
  ok('Omega: badlands melded, cave absent, ukgoth unknown',
     row('Omega').cells.find(c => c.key === 'badlands').state === 'melded' &&
     row('Omega').cells.find(c => c.key === 'cave').state === 'absent' &&
     row('Omega').cells.find(c => c.key === 'ukgoth').state === 'unknown');
  ok('no file at all is all unknown, not "not melded"', !row('Newbie').file_present && row('Newbie').cells.every(c => c.state === 'unknown'));
  ok('over 65 HP and missing a basic node is flagged', row('Alpha').needs_basic && row('Omega').needs_basic && !row('Newbie').needs_basic);
  ok('the summary counts the flagged', report.summary.needs_basic === 2 && report.summary.recorded === 2);
  const noSrv = await nodesReport({ characters: [{ character: 'Alpha' }], dir });
  ok('no single server is an error on the row, not a crash', /server/.test(noSrv.rows[0].error) && noSrv.rows[0].cells.every(c => c.state === 'unknown'));
  ok('the report is JSON-serialisable', JSON.parse(JSON.stringify(report)).format === 'm59-nodes-board/1');

  const html = renderNodes(report, { label: 'test' });
  ok('the tab is marked on', html.includes('href="/nodes" class="on"') && (html.match(/class="on"/g) || []).length === 1);
  ok('characters link to their hero page', html.includes('href="/hero/Alpha"'));
  ok('melded, absent and unknown render distinctly', /data-state="melded"/.test(html) && /data-state="absent"/.test(html) &&
     /data-state="unknown"/.test(html) && html.includes('not melded') && />\?</.test(html));
  ok('evidence is escaped into the tooltip', html.includes('tour &lt;x&gt;') && !html.includes('tour <x>'));
  ok('the highlighted rows are the flagged ones', (html.match(/<tr class="needs"/g) || []).length === 2);
  ok('every column header is there', NODE_COLUMNS.every(c => html.includes(`>${c.label.replace("'", '&#39;')}</th>`) || html.includes(`>${c.label}</th>`)));

  // ---- the tab bar and the redirect
  ok('Nodes is one of the tabs', TABS.some(t => t.key === 'nodes' && t.href === '/nodes'));
  ok('and the broker port redirects it', isDashboardOnlyPath('/nodes') && isDashboardOnlyPath('/nodes.json') &&
     dashboardRedirectUrl('/nodes?who=Alpha', '127.0.0.1', 8902) === 'http://127.0.0.1:8902/nodes?who=Alpha');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
