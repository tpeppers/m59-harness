#!/usr/bin/env node
// Offline tests for the prism registry (m59-prism-registry.mjs) and the look parser it reads
// (parsePrismLook in m59-prism-sides.mjs): which prism is bound where, and where it was last seen,
// one record per physical prism across id renumbering.
//
// Pins: the parser on every charge ending x bound/unbound x 3/5/7 sides, against prism.kod's own
// sentences; the icon -> sides map and the .rsc reader; the matching rules A-D and the missing mark;
// id renumbering across a save; vault and chest readings ingested once; the label text.
//
//   node tools/m59-prism-registry-test.mjs
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parsePrismLook, parsePrismSides, sidesFromIconName, PrismSideCache } from './m59-prism-sides.mjs';
import { PrismRegistry, holderKey, compatibility, boundText, parseRscIcons, DEFAULT_PRISM_ICONS,
         loadRegistry, saveRegistry, updateRegistry } from './m59-prism-registry.mjs';
import { StorageCache } from './m59-storage.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}  (got ${JSON.stringify(a)})`);

// prism.kod prism_desc_rsc (verbatim), the cardinal, one of the five endings, then optionally
// prism_desc_location_rsc + the room's name (rooms are ARTICLE_NONE) + ".".
const DESC = 'When held up to the light, this prism refracts a pretty rainbow of colors.  ' +
  'If the legends of these magical items hold true, however, ' +
  'its true worth lies in its ability to focus the magical energies of multiple ' +
  'spellcasters for the casting of certain special spells.  ' +
  'According to the mages of antiquity, a prism must be placed upon the ground before a spell ' +
  'may be focused through it.  Once casting has begun, as many mages as the prism has sides ' +
  'may contribute to the energies stored within, and at least one mage must be casting at all ' +
  'times to keep the stored energy from dissipating.  The spell being chanted will fire ' +
  'when enough magical power has been stored in the prism and there is exactly one caster ' +
  'for each side of the prism.  This prism has ';
const LOC = '  If you peer closely you can see a miniature landscape inside the prism, it appears to be ';
const ENDINGS = [
  [' sides.', null],
  [' sides and glows faintly from within.', 'faint'],
  [' sides and is glowing from a point at its center.', 'point'],
  [' sides and is glowing fairly brightly.', 'bright'],
  [' sides and glows extremely brightly.', 'extreme'],
];
const look = (word, end = ' sides.', room = null) => DESC + word + end + (room ? LOC + room + '.' : '');

console.log('parsePrismLook: 3 sides x 5 endings x unbound/bound');
for (const [word, n] of [['three', 3], ['five', 5], ['seven', 7]])
  for (const [end, glow] of ENDINGS) {
    eq(parsePrismLook(look(word, end)), { sides: n, glow, bound: null }, `${word}${end} UNBOUND`);
    eq(parsePrismLook(look(word, end, 'East Jasper')), { sides: n, glow, bound: { room_name: 'East Jasper' } }, `${word}${end} bound East Jasper`);
  }
eq(parsePrismLook(look('three', ' sides.', "Ko'catan, the Island Settlement"))?.bound, { room_name: "Ko'catan, the Island Settlement" },
   'a room name with a comma and an apostrophe is kept whole');
eq(parsePrismLook(look('three', ' sides.', 'The Streets of Tos'))?.bound, { room_name: 'The Streets of Tos' }, 'a room name starting "The"');
eq(parsePrismLook(look('five', ' sides.', 'Mt. Something'))?.bound, { room_name: 'Mt. Something' }, 'a period inside the room name (greedy to the last one)');
eq(parsePrismLook(look('three', ' sides.', 'East Jasper').replace(/  /g, '\n')).bound, { room_name: 'East Jasper' }, 'line breaks are whitespace');
eq(parsePrismLook('A plain long sword.'), null, 'not a prism');
eq(parsePrismLook(null), null, 'no text');
eq(parsePrismSides(look('seven', ' sides.', 'East Jasper')), { sides: 7, glow: null }, 'parsePrismSides is unchanged by a location');

console.log('icons');
eq([sidesFromIconName('prism3.bgf'), sidesFromIconName('PRISM5.BGF'), sidesFromIconName('prism7.bgf'), sidesFromIconName('wand6.bgf')], [3, 5, 7, null], 'by name');
{
  // the compiled file's own layout: RSC\x01, version, count, then (u32 id, cstring)*
  const parts = [Buffer.from('RSC\x01', 'latin1'), Buffer.alloc(8)];
  parts[1].writeUInt32LE(4, 0); parts[1].writeUInt32LE(4, 4);
  for (const [id, s] of [[29117, 'prism'], [29118, 'prism3.bgf'], [29119, 'prism5.bgf'], [29120, 'prism7.bgf']]) {
    const b = Buffer.alloc(4); b.writeUInt32LE(id, 0); parts.push(b, Buffer.from(s + '\0', 'latin1'));
  }
  eq(parseRscIcons(Buffer.concat(parts)), { 29118: 3, 29119: 5, 29120: 7 }, 'parseRscIcons reads prism.rsc');
  eq(parseRscIcons(Buffer.from('nope')), {}, 'a non-rsc buffer is empty');
  eq({ ...DEFAULT_PRISM_ICONS }, { 29118: 3, 29119: 5, 29120: 7 }, 'the built-in map is the compiled one');
}

console.log('PrismSideCache keeps the binding');
{
  const c = new PrismSideCache({ now: () => 1 });
  c.want('t6', 5);
  const e = c.record('t6', 5, look('three', ' sides.', 'East Jasper'));
  eq([e.sides, e.bound], [3, { room_name: 'East Jasper' }], 'entry has sides and bound');
  eq(c.record('t6', 6, look('three'))?.bound, null, 'unbound is null');
}

console.log('compatibility');
{
  const u3 = { sides: 3, bound_known: true, bound: null };
  const j3 = { sides: 3, bound_known: true, bound: { room_name: 'East Jasper' } };
  const q = { sides: null, bound_known: false, bound: null };
  ok(compatibility(u3, { sides: 5 }) === null, 'sides differ: never');
  ok(compatibility(j3, { sides: 3, bound: { room_name: 'The Streets of Tos' } }) === null, 'bindings differ: never');
  ok(compatibility(j3, { sides: 3, bound: null }) === null, 'a bound prism does not become unbound');
  ok(compatibility(u3, { sides: 3, bound: { room_name: 'East Jasper' } }) != null, 'an unbound one may become bound (the bind)');
  ok(compatibility(j3, { sides: 3, bound: { room_name: 'east jasper' } }) > compatibility(u3, { sides: 3, bound: { room_name: 'East Jasper' } }),
     'the same binding outranks a bind transition (case-insensitive)');
  ok(compatibility(q, { sides: 7 }) != null && compatibility(u3, { sides: null }) != null, 'unknown sides fit anything');
}

const B = (name) => ({ room_name: name });
console.log('registry: continuity within a holder, and id renumbering across a save');
{
  const reg = new PrismRegistry();
  const beaker = { kind: 'character', name: 'Beaker', agent: 't6' };
  let r = reg.observeHolder(beaker, [{ id: 100, sides: 3, bound: null }, { id: 101, sides: 3, bound: B('East Jasper') }],
                            { at: 1000, generation: 50 });
  eq(r.created.length, 2, 'two prisms first seen: two records');
  const jasper = reg.prisms.find(p => p.bound?.room_name === 'East Jasper');
  const plain = reg.prisms.find(p => p.bound === null);
  // a save renumbers both: ids 7 and 9 now, in the other order
  r = reg.observeHolder(beaker, [{ id: 7, sides: 3, bound: B('East Jasper') }, { id: 9, sides: 3, bound: null }],
                        { at: 2000, generation: 60 });
  eq(r.created, [], 'after a save renumbers the ids, no new record');
  eq(reg.prisms.length, 2, 'still two prisms');
  eq(reg.byPid(jasper.pid).last_id, 7, 'the bound one is linked by its binding, whatever its id');
  eq(reg.byPid(plain.pid).last_id, 9, 'the unbound one by holder continuity');
  // a recycled id: another generation's id 7 is not proof of anything
  r = reg.observeHolder(beaker, [{ id: 7, sides: 3, bound: null }, { id: 8, sides: 3, bound: B('East Jasper') }], { at: 3000, generation: 70 });
  eq(reg.byPid(jasper.pid).last_id, 8, 'an id recycled after a save does not drag the wrong record (binding wins)');
  eq(reg.byPid(plain.pid).last_id, 7, 'and the unbound one takes the recycled id');
  // same generation, same id: rule A, even with a not-yet-read binding
  r = reg.observeHolder(beaker, [{ id: 7, sides: 3 }, { id: 8, sides: 3 }], { at: 3500, generation: 70 });
  eq([r.linked.find(l => l.pid === plain.pid)?.how, r.linked.find(l => l.pid === jasper.pid)?.how], ['same-object', 'same-object'], 'same id in the same generation is the same object');
  eq(reg.byPid(jasper.pid).bound?.room_name, 'East Jasper', 'an unread binding does not erase a known one');
  // an older reading is ignored
  r = reg.observeHolder(beaker, [], { at: 2500 });
  eq(r.applied, false, 'a reading older than the last one of that holder is skipped');
}

console.log('registry: moves, missing, binds');
{
  const reg = new PrismRegistry();
  const loial = { kind: 'character', name: 'Loial the Ogier', agent: 'hk1' };
  const lew = { kind: 'character', name: 'Lew', agent: 't20' };
  const chest = { kind: 'chest', room: 714, square: 'r18c2' };
  reg.observeHolder(chest, [{ sides: 3 }, { sides: 3 }, { sides: 5 }, { sides: 7 }], { at: 1000, source: 'chest reading' });
  eq(reg.prisms.length, 4, 'a chest reading makes one record per prism, binding not read');
  ok(reg.prisms.every(p => !p.bound_known), 'a chest reading never claims a binding');
  // Loial takes one 3-sided out: the chest is re-read without it, then his pack shows it
  reg.observeHolder(chest, [{ sides: 3 }, { sides: 5 }, { sides: 7 }], { at: 2000 });
  const gone = reg.prisms.filter(p => p.status === 'missing');
  eq(gone.length, 1, 'the chest read whole without it marks one record missing');
  eq(gone[0].sides, 3, 'the 3-sided one');
  reg.observeHolder(loial, [{ id: 40, sides: 3, bound: null }], { at: 2100, generation: 9 });
  eq(reg.prisms.length, 4, 'it turns up in his pack: linked, not new');
  const p = reg.prisms.find(x => x.holder_key === holderKey(loial));
  eq([p.pid, p.status, p.bound_known, p.bound], [gone[0].pid, 'present', true, null], 'same record, present again, now read UNBOUND');
  ok(p.history.some(h => /moved/.test(h.event)), 'its history says it moved');
  // the rift: Loial drops it in 350 at r40c54 and a run binds it there
  reg.observeHolder({ kind: 'floor', room: 350, square: 'r40c54' },
    [{ sides: 3, bound: { room_name: 'East Jasper', room: 350, square: 'r40c54', by: 'shadow-rift' } }],
    { at: 3000, complete: false, source: 'shadow-rift bind', from: loial });
  eq(reg.prisms.length, 4, 'the run report links to the prism it came from (from=Loial)');
  eq(boundText(reg.byPid(p.pid)), 'bound to East Jasper (350) at r40c54', 'bound, with the witnessed square');
  // Lew picks it up later: the look gives only the room name; the square survives
  reg.observeHolder(loial, [], { at: 3100, generation: 9 });
  reg.observeHolder(lew, [{ id: 3, sides: 3, bound: B('East Jasper') }], { at: 4000, generation: 9 });
  const q = reg.byPid(p.pid);
  eq([q.holder_key, q.bound.square, q.bound.room], ['char:Lew', 'r40c54', 350], 'found again by binding in Lew\'s pack; the bind square is kept');
  eq(reg.prisms.length, 4, 'still four');
  // an unknown-sided vault prism is NOT linked to a missing record by guesswork
  reg.observeHolder(chest, [{ sides: 3 }, { sides: 5 }], { at: 5000 });    // the 7-sided one leaves
  reg.observeHolder({ kind: 'vault', character: 'Janice', room: 114 }, [{ sides: null }], { at: 5100 });
  eq(reg.prisms.length, 5, 'a vault prism with no side count is a new record, not the missing 7-sided one');
  eq(reg.prisms.filter(x => x.status === 'missing').map(x => x.sides), [7], 'the 7-sided one stays missing');
}

console.log('registry: two prisms with the same binding (rule B abstains)');
{
  const reg = new PrismRegistry();
  const a = { kind: 'character', name: 'A' }, b = { kind: 'character', name: 'B' };
  reg.observeHolder(a, [{ sides: 3, bound: B('The Streets of Tos') }], { at: 1 });
  reg.observeHolder(b, [{ sides: 3, bound: B('The Streets of Tos') }], { at: 2 });
  eq(reg.prisms.length, 2, 'two distinct records bound to the same room');
  reg.observeHolder(a, [{ sides: 3, bound: B('The Streets of Tos') }], { at: 3 });
  eq(reg.prisms.find(p => p.holder_key === 'char:A')?.pid, 'P1', 'ambiguous binding falls back to holder continuity');
  eq(reg.prisms.find(p => p.holder_key === 'char:B')?.pid, 'P2', 'and the other stays put');
}

console.log('registry: a bound prism seen in a new pack before the old one is re-read (duplicate, then merge)');
{
  const reg = new PrismRegistry();
  const x = { kind: 'character', name: 'X' }, y = { kind: 'character', name: 'Y' };
  reg.observeHolder(x, [{ sides: 3, bound: { room_name: 'East Jasper', square: 'r40c54' } }], { at: 1 });
  reg.observeHolder(y, [{ sides: 3, bound: B('East Jasper') }], { at: 2 });
  eq(reg.prisms.length, 2, 'two records while X has not been re-read');
  reg.observeHolder(x, [], { at: 3 });
  eq(reg.prisms.length, 1, 'X read without it: merged into one');
  eq([reg.prisms[0].pid, reg.prisms[0].holder_key, reg.prisms[0].bound.square, reg.prisms[0].status], ['P1', 'char:Y', 'r40c54', 'present'],
     'the older pid, the newer whereabouts, the witnessed square kept');
}

console.log('ingestStorage: vault and chest readings, once each, sides from icon_rsc');
{
  const dir = mkdtempSync(join(tmpdir(), 'prism-reg-'));
  try {
    let t = 10_000;
    const st = new StorageCache({ dir, now: () => t });
    st.writeChest('r18c2', { room: 714, items: [{ name: 'prism', amount: 1, icon_rsc: 29118 }, { name: 'prism', amount: 1, icon_rsc: 29120 },
                                                 { name: 'herbs', amount: 40 }], by: 'Lew', at: 10_000 });
    st.writeVault('Janice', [{ name: 'prism', amount: 1 }, { name: 'prism', amount: 1, icon_rsc: 29119 }], { at: 11_000, room: 114 });
    st.writeVault('Kermit', [{ name: 'herbs', amount: 3 }], { at: 11_000, room: 114 });
    const reg = new PrismRegistry();
    let r = reg.ingestStorage(st);
    eq([r.chests, r.vaults], [1, 1], 'one chest and one vault with prisms taken; a prism-less vault adds nothing');
    eq(reg.prisms.map(p => p.sides).sort(), [3, 5, 7, null].sort(), 'sides from icon_rsc; a row without one is "?"');
    r = reg.ingestStorage(st);
    eq([r.chests, r.vaults, reg.prisms.length], [0, 0, 4], 'the same readings again change nothing');
    st.writeVault('Janice', [{ name: 'prism', amount: 1, icon_rsc: 29119 }], { at: 12_000, room: 114 });
    r = reg.ingestStorage(st);
    eq(reg.prisms.filter(p => p.status === 'missing').length, 1, 'a newer vault reading without one marks it missing');
    eq(holderKey({ kind: 'vault', character: 'Janice', room: 114 }), 'vault:114:Janice', 'vault key is per depositor per room');

    // the file round-trip and updateRegistry
    const path = join(dir, 'reg.json');
    saveRegistry(reg, path);
    const back = loadRegistry(path);
    eq(back.prisms.length, 4, 'saved and loaded');
    const u = updateRegistry(rg => rg.observeHolder({ kind: 'character', name: 'Lew' }, [{ sides: 3, bound: null }], { at: 20_000 }).changed,
                             { path, root: dir });
    ok(u.changed && loadRegistry(path).prisms.length === 5, 'updateRegistry loads, applies and saves');
    writeFileSync(path, '{not json');
    let threw = false; try { loadRegistry(path); } catch { threw = true; }
    ok(threw, 'an unparseable registry is refused, never overwritten blind');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

console.log('room numbers from names');
{
  const by = new Map([['east jasper', [350]], ["ko'catan, the island settlement", [2000, 2009]]]);
  const reg = new PrismRegistry(null, { roomsByName: by });
  reg.observeHolder({ kind: 'character', name: 'X' }, [{ sides: 3, bound: B("Ko'catan, the Island Settlement") }, { sides: 3, bound: B('East Jasper') }], { at: 1 });
  eq(reg.prisms.map(boundText), ["bound to Ko'catan, the Island Settlement (2000/2009)", 'bound to East Jasper (350)'],
     'a name with several rooms lists them all');
  eq(boundText({ bound_known: false }), 'binding not read', 'unknown is not UNBOUND');
  eq(boundText({ bound_known: true, bound: null }), 'UNBOUND', 'read unbound');
}

console.log('the /inventory prism section and the CLI list');
{
  const { prismSection } = await import('./m59-inventory-page.mjs');
  const { renderList } = await import('./m59-prisms.mjs');
  const reg = new PrismRegistry();
  reg.observeHolder({ kind: 'character', name: 'Beaker' }, [{ sides: 3, bound: { room_name: 'East Jasper', room: 350, square: 'r40c54' } },
                                                           { sides: 7, bound: null }, { sides: 7, bound: null }], { at: Date.now() });
  reg.observeHolder({ kind: 'chest', room: 714, square: 'r18c2' }, [{ sides: 3 }], { at: Date.now() });
  const html = prismSection({ load: () => reg });
  ok(html.includes('bound to East Jasper (350) at r40c54') && html.includes('x2') && html.includes('binding not read'), 'the page shows the bound one and groups the rest');
  ok(prismSection({ load: () => { throw new Error('bad json'); } }).includes('will not read'), 'an unreadable registry is said, not a crash');
  const text = renderList(reg).join('\n');
  ok(/BOUND \(1\)[\s\S]*East Jasper[\s\S]*7-sided\s+x2\s+UNBOUND[\s\S]*TOTAL 4: 2 3-sided, 2 7-sided/.test(text), 'the CLI list: bound, grouped, total');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
