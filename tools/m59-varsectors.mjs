#!/usr/bin/env node
// THE DOORS THAT ARE FLOORS — every sector the world MOVES, and which of them gate a step.
//
//   node tools/m59-varsectors.mjs                 # the table, worst first
//   node tools/m59-varsectors.mjs --write         # rebuild substrate/m59-variable-sectors.json
//   node tools/m59-varsectors.mjs --gating        # only the ones that block a character
//
// WHY THIS EXISTS. A Meridian 59 door is often not a wall and not an object — it is a
// FLOOR that lifts. `SetSector` raises a sector's height, and a character cannot climb
// more than MAX_STEP_HEIGHT (384 client units), so a floor at 420 is a locked door and the
// same floor at 356 is an open one. Nothing about it looks like a door to a collision
// model: it is the same square, with the same walls, at a different height.
//
// AND OUR BAKE IS A SNAPSHOT. `substrate/m59-map.json` reduces each room to a static
// collision grid taken from the .roo, which carries the AUTHORED height — for a door, the
// state it was drawn in. The mover then enforces that snapshot, so a door baked shut is
// shut for ever, whatever the server says. This repository's own rule is that the
// collision map is evidence about a server and never authority over one; a moving floor
// is where that rule bites hardest, because the map cannot even be wrong loudly. It is
// simply a wall that was never there.
//
// WHAT IT COST. The Duke's Feast Hall (953) is entered from Blackstone Keep (951) through
// FEAST_DOOR_CLOSED/FEAST_DOOR_OPEN, which lift between 356 and 420 — one either side of
// the step limit. On 2026-09-04 a fleet walked eleven hops to the hall four separate
// times, arrived at 951, and could not take the last step: `m59-walksim` says `no route,
// plan 0 steps` from r9c14 to the door square, and every square west of column 13 on that
// row is unreachable in the bake. The doctrine driving it concluded THE HALL IS LOCKED,
// because a journey that never arrives is the only symptom it has — and it said so for a
// day while the hall stood open. The operator had to say "it is genuinely open" before
// anybody looked at the floor.
//
// SO THE POINT OF THE TABLE IS THAT THE BAKE STOPS BEING SILENT. A room in here is a room
// whose geometry is a claim with a timestamp, not a fact, and `gates` marks the sectors
// where being wrong means a character cannot move rather than a character mis-steps.
//
// DERIVED, NOT MAINTAINED. Every row comes from the kod with its file and line, because a
// hand-kept list of doors is a list that is wrong the first time somebody adds one.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// The same constant the walker enforces, restated with its citation rather than imported,
// so this tool still runs against a checkout whose mover has been refactored.
// m59-roo.mjs: MAX_STEP_HEIGHT_KOD = 24, heightKodToClient shifts by 4.
export const MAX_STEP_HEIGHT = 384;
// m59-roo.mjs: PLAYER_HEIGHT = 3 * CLIENT_FINENESS / 4 (game.c:262). A ceiling that drops
// below this stops a character fitting through, which is a door made of headroom.
export const PLAYER_HEIGHT = 768;
// blakston.khd:2372
export const ANIMATE_FLOOR_LIFT = 4, ANIMATE_CEILING_LIFT = 5;

const KOD_ROOT = process.env.M59_ROOT
  ? join(process.env.M59_ROOT, 'kod')
  : 'C:/code/Meridian59/kod';

/**
 * RID_* -> room number, out of the game's own header.
 *
 * KEYED UPPERCASE, BECAUSE KOD IDENTIFIERS ARE CASE-INSENSITIVE AND THE GAME USES BOTH.
 * `blakston.khd` declares `RID_CAVE3 = 5` and `RID_GUEST6 = 1006`; the room files that claim
 * those numbers write `piRoom_num = RID_cave3` and `RID_guest6` in lower case, and `cave3.kod`
 * itself refers to `RID_CAVE2` upper case four lines away. The compiler does not care.
 *
 * This function and its caller both used `RID_[A-Z0-9_]+`, so neither the declaration lookup
 * nor the claim matched, and both rooms reported their number as `?`. A room with no number
 * cannot be joined to a bake, so it can never enter `m59-variable-sectors.json` and no door
 * mask is ever baked for it — silently, because "we could not number it" and "it has no doors"
 * look identical downstream. It hid FIFTEEN moving sectors: room 5's five-tread SECTOR_STAIR
 * chain, and room 1006's SECTOR_NODE1/NODE2, which are the floor the Mausoleum's mana node
 * rides 500 units up until the chamber is cleared.
 */
export function parseRoomIds(src) {
  const out = new Map();
  for (const m of src.matchAll(/^\s*(RID_[A-Za-z0-9_]+)\s*=\s*(\d+)/gm))
    out.set(m[1].toUpperCase(), Number(m[2]));
  return out;
}

/** The same, off the game's header. Split so the parsing can be tested without a kod tree. */
export function readRoomIds(kodRoot = KOD_ROOT) {
  return parseRoomIds(readFileSync(join(kodRoot, 'include/blakston.khd'), 'utf8'));
}

/** The `RID_*` a room file claims as its own number, case-folded to match `parseRoomIds`. */
export function claimedRoomId(src) {
  const m = /piRoom_num\s*=\s*(RID_[A-Za-z0-9_]+)/.exec(src);
  return m ? m[1].toUpperCase() : null;
}

const kodFiles = (dir) => {
  const out = [];
  (function walk(d) {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.kod')) out.push(p);
    }
  })(dir);
  return out;
};

/**
 * Every `SetSector` in one kod file, with the sector resolved through the file's own
 * constants. A sector named by a constant is the ordinary case and the name is worth
 * keeping — `FEAST_DOOR_CLOSED` says what the number is for, and the number does not.
 */
// A kod file's `constants:` block, which is where a door's sector number is almost always
// written. Separate from the scan because a caller looking at ONE BLOCK of a file still
// needs the whole file's constants — see groupsInSource, where not passing them resolved
// `FEAST_DOOR_OPEN` to nothing and lost the Duke's feast hall from the group list.
export function constantsInSource(src) {
  const consts = new Map();
  // MIXED CASE AFTER THE FIRST LETTER. orcpit1.kod (2506) writes `SECTOR_DOOR1a = 1` and
  // `H_DOOR1a_UP = 380`; an all-capitals pattern dropped every door in the Lair of the Orc Pit Boss,
  // so the router planned through its shut door 1 and `travel 2506>2509` ran out of budget there.
  for (const c of src.matchAll(/^\s*([A-Z][A-Za-z0-9_]*)\s*=\s*(\d+)\s*$/gm))
    consts.set(c[1], Number(c[2]));
  return consts;
}

// A HEIGHT THAT IS A PARAMETER IS SET BY WHOEVER CALLS THE MESSAGE. The orc pit's chambers
// (orcpita.kod:94-100, orcpitb.kod:273-278) move SOLUTIONSECTOR in `DoSolution(height=500,...)`
// with `#height = height`, and the numbers are in orcpitb.kod's EvaluatePuzzle/ResetPuzzle
// (`send(oRoomA,@DoSolution,#height=SOLUTIONHEIGHTA1)`, `send(Self,@DoSolution,...)`). Reading
// only literals and constants dropped both chambers, so no mask existed for a moved floor and
// `walk(2506)` from a solved chamber walked out the long way (riija-pitboss, 2026-11-14).
//
// `messageParams(src, at)` is the enclosing message's `name(param=default,...)`; `callHeights`
// maps `<room id>|<message>` (lower case) to the heights its callers pass, resolved through
// the CALLER's constants, with the receiver resolved to a room: `self`, an RID in the
// receiver expression, or a local assigned from `@FindRoomByNum,#num=RID_...` in that file.
export function messageParams(src, at) {
  let found = null;
  for (const m of src.slice(0, at).matchAll(/^[ \t]*([A-Za-z_][A-Za-z0-9_]*)\s*\(([^()\n]*)\)\s*$/gm))
    found = m;
  if (!found) return null;
  const params = new Map();
  for (const p of found[2].split(',')) {
    const q = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?\d+|\$|[A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(p);
    if (q) params.set(q[1].toLowerCase(), q[2]);
  }
  return { name: found[1].toLowerCase(), params };
}

export function callHeightsInSource(src, ownRid, { consts = constantsInSource(src) } = {}) {
  const out = [];
  const locals = new Map();
  for (const m of src.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=\s*Send\s*\(\s*SYS\s*,\s*@FindRoomByNum\s*,\s*#num\s*=\s*(RID_[A-Za-z0-9_]+)\s*\)/gi))
    locals.set(m[1].toLowerCase(), m[2].toUpperCase());
  const call = /send\s*\(\s*((?:[^(),]|\([^()]*\))+?)\s*,\s*@([A-Za-z_][A-Za-z0-9_]*)\s*,([^;]{0,200}?)\)\s*;/gi;
  for (const m of src.matchAll(call)) {
    const h = /#height\s*=\s*([A-Za-z0-9_]+)/i.exec(m[3]);
    if (!h) continue;
    const height = /^-?\d+$/.test(h[1]) ? Number(h[1]) : consts.get(h[1]);
    if (!Number.isFinite(height)) continue;
    const recv = m[1].trim();
    const rid = /^self$/i.test(recv) ? ownRid
      : (/(RID_[A-Za-z0-9_]+)/i.exec(recv)?.[1]?.toUpperCase() ?? locals.get(recv.toLowerCase()) ?? null);
    if (rid) out.push({ key: `${rid}|${m[2].toLowerCase()}`, height });
  }
  return out;
}

export function sectorsInSource(src, { consts = constantsInSource(src), callHeights = null, rid = null } = {}) {
  const bySector = new Map();
  // `#height` does not always follow `#sector` immediately — the animation argument sits
  // between them — so this spans a bounded gap rather than requiring adjacency.
  //
  // CASE-INSENSITIVE, AND THAT IS NOT PEDANTRY. kod is not case-sensitive about message
  // names and the world's authors were not consistent: i8.kod writes `@setsector` in lower
  // case, and matching only `@SetSector` silently dropped the Temple of Qor door — the one
  // the operator named first, in a room this fleet crosses daily. A scanner that misses a
  // door is worse than no scanner, because the empty result reads as "no doors here".
  // AND THE HEIGHT IS RESOLVED THROUGH THE CONSTANTS TOO, WHICH IT WAS NOT.
  //
  // `#height` used to require a literal `(-?\d+)` while `#sector` beside it was already
  // resolved through the constants map. Half the world writes the height as a constant, so
  // half the world's doors did not exist as far as this scanner was concerned — and the
  // failure is the one this function's own comment above is about, one argument to the right.
  //
  // What it cost, measured 2026-09-19: room 714, The Bookmaker's Guild House, writes
  // `#height=MAIN_DOOR_OPEN`. All six of its doors were invisible here, so `m59-doorbake.mjs`
  // — which keys its variants off this scan — baked no open-door masks for the hall, so the
  // router only ever saw the shut geometry, in which 714 breaks into 28 regions with its only
  // exit in one the body cannot reach. Zoot, Statler and Pepe were stranded in it. `guildh10`
  // writes `#height = 72` as a literal and was found all along, which is why this looked like
  // it worked.
  for (const m of src.matchAll(/@setsector\s*,\s*#sector\s*=\s*([A-Za-z0-9_]+)[\s\S]{0,200}?#height\s*=\s*([A-Za-z0-9_]+)/gi)) {
    const raw = m[1];
    const sector = /^\d+$/.test(raw) ? Number(raw) : consts.get(raw);
    if (sector == null) continue;          // a sector we cannot resolve is not a claim
    const rawHeight = m[2];
    let heights = [/^-?\d+$/.test(rawHeight) ? Number(rawHeight) : consts.get(rawHeight)];
    if (!Number.isFinite(heights[0])) {
      // A parameter: its default plus every height a caller passes to this room's message.
      const msg = messageParams(src, m.index);
      const def = msg?.params.get(rawHeight.toLowerCase());
      if (def !== undefined && callHeights && rid) {
        const passed = callHeights.get(`${String(rid).toUpperCase()}|${msg.name}`) ?? [];
        const d = /^-?\d+$/.test(def) ? Number(def) : consts.get(def);
        heights = [...(Number.isFinite(d) ? [d] : []), ...passed];
      }
    }
    // A HEIGHT WE CANNOT RESOLVE IS NOT A HEIGHT. Recording `NaN` would put a door into the
    // table with a swing nothing can reason about, which is worse than leaving it out loudly.
    heights = heights.filter(Number.isFinite);
    if (!heights.length) continue;
    const line = src.slice(0, m.index).split('\n').length;
    // WHICH SURFACE IS MOVING decides what "blocked" even means. A floor gates by the step
    // a character can climb; a ceiling gates by whether it can fit underneath. Reading a
    // ceiling with the floor's rule is how the Qor door read as harmless scenery.
    const kind = /ANIMATE_CEILING_LIFT/i.test(m[0]) ? 'ceiling'
      : /ANIMATE_FLOOR_LIFT/i.test(m[0]) ? 'floor' : 'unknown';
    if (!bySector.has(sector))
      bySector.set(sector, { sector, name: /^\d+$/.test(raw) ? null : raw,
                             heights: new Set(), kinds: new Set(), lines: [] });
    for (const height of heights) bySector.get(sector).heights.add(height);
    bySector.get(sector).kinds.add(kind);
    bySector.get(sector).lines.push(line);
  }
  return [...bySector.values()].map(s => ({
    sector: s.sector, name: s.name,
    // 'unknown' only survives when nothing else was seen — a sector set by both is a floor
    // and a ceiling and must be judged by both rules.
    kind: s.kinds.has('floor') && s.kinds.has('ceiling') ? 'both'
      : s.kinds.has('ceiling') ? 'ceiling' : s.kinds.has('floor') ? 'floor' : 'unknown',
    heights: [...s.heights].sort((a, b) => a - b),
    cite_lines: s.lines.slice(0, 4),
  }));
}

/**
 * The sector states this world sets TOGETHER — one entry per kod message that moves more
 * than one sector at once.
 *
 * WHY THIS IS NOT AN EMBELLISHMENT. `duke2.kod`'s `Open()` sets sector 3 to 356 and sector
 * 4 to 419 in the same breath, so the Duke's feast door has a state in which BOTH are off
 * the height the .roo shipped. Measured 2026-09-04: the mask for that pair is not the mask
 * for either sector alone, and is not the baseline — it is its own thing. A bake holding
 * only single-sector variants therefore has no mask for the state the live server is
 * actually in, and picking the closest one would be a confident map of a room nobody is
 * standing in. This is what lets the bake hold the real states.
 *
 * A state is one BRACE BLOCK's worth of sends — see the note in the body for why the
 * enclosing message is far too coarse a unit to find them.
 */
export function groupsInSource(src) {
  // BRACE BLOCKS, NOT MESSAGES, and the difference is the whole answer. duke2.kod puts
  // every door in one `SomethingTryGo`, and the feast hall's two states are the two halves
  // of an if/else inside it: opening sends `{3:356, 4:419}` and closing sends
  // `{3:420, 4:356}` — the same pair of sectors, swapped. Grouped by message those four
  // sends are one indistinguishable heap and every sector has two heights, which is how a
  // first attempt at this found ZERO states in a file that has two.
  //
  // kod comments run from `%` to the end of the line and may contain braces, so they are
  // skipped rather than counted; a brace inside a comment would nest the whole file.
  const consts = constantsInSource(src);
  const blocks = [];                      // { start, end } for every {...}, innermost last
  const stack = [];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '%') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '"') { i++; while (i < src.length && src[i] !== '"') i++; continue; }
    if (ch === '{') stack.push(i);
    else if (ch === '}' && stack.length) blocks.push({ start: stack.pop(), end: i });
  }
  blocks.sort((a, b) => (a.end - a.start) - (b.end - b.start));

  const seen = new Set();
  const out = [];
  for (const m of src.matchAll(/@setsector/gi)) {
    // The innermost block containing this send — `blocks` is shortest-first, so the first
    // hit is it. Two sends in the same branch resolve to the same block and become a state.
    const block = blocks.find(b => m.index > b.start && m.index < b.end);
    if (!block || seen.has(block.start)) continue;
    seen.add(block.start);
    // THE WHOLE FILE'S CONSTANTS, against a single block's text. `FEAST_DOOR_OPEN = 4` is
    // declared in duke2.kod's header and used two hundred lines later; resolving names from
    // the block alone found nothing and quietly dropped the one door this was written for.
    const states = sectorsInSource(src.slice(block.start, block.end), { consts })
      // ONE HEIGHT PER SECTOR, or this is a sequence rather than a position. A branch that
      // sets the same sector twice is animating it, and picking one of the two would be
      // baking a state the room is never at rest in.
      .filter(s => s.heights.length === 1)
      .map(s => ({ sector: s.sector, height: s.heights[0], name: s.name, kind: s.kind }));
    if (states.length < 2) continue;
    out.push({ line: src.slice(0, block.start).split('\n').length,
               states: states.sort((a, b) => a.sector - b.sector) });
  }
  return out;
}

/** `piPos2 = 0` out of a class's `properties:` block — integer initial values only. */
export function propertiesInSource(src) {
  const out = new Map();
  const block = /^\s*properties\s*:\s*$([\s\S]*?)^\s*messages\s*:/im.exec(src)?.[1] ?? '';
  for (const m of block.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?\d+)\s*$/gm))
    out.set(m[1].toLowerCase(), Number(m[2]));
  return out;
}

/**
 * A DOOR WHOSE SECTOR IS A COUNTER, NOT A CONSTANT — and therefore several sectors in a row.
 *
 * The Wryn's Keep (guildh4.kod, room 704) opens its entrance with `#sector=piPos2`, where
 * `piPos2` is a PROPERTY that `OpenEntranceDoor` increments before every send and refuses past
 * 2 (`if piPos2 > 2 { return; }`), re-arming itself on a NEXT_TIME timer: the entrance is three
 * ceiling sectors, 1 then 2 then 3, raised one second apart, and RESET_TIME after the last one
 * `CloseEntranceDoorTimer` lowers them again through `iSectorID = piPos2 - 3`.
 *
 * Every scanner here resolved sector names through `constants:`, so this one was either
 * dropped (here: `piPos2` is not upper case) or — in m59-doors.mjs, whose constant parser is
 * case-insensitive and reads the properties block too — resolved to its INITIAL value, 0. The
 * door table therefore told the walker to wait for sector 0, which never moves, and the
 * ceiling table never held sectors 1-3 at all, so even a door the server opened stayed shut in
 * the mover. A body inside the hall could not leave it: t7, 2026-10-01, six journeys out of
 * 704 in a row.
 *
 * Deliberately narrow. Recognised: a property P used as `#sector=P`, in a message that does
 * `P = P + 1` and guards `if P > N` (or `>= N`). The sectors are init+1 .. the last value the
 * guard lets through. The close half is any OTHER send whose sector is a local `L = P - K`
 * with the same animation — its height is the shut one. Anything else is not claimed.
 *
 * AND THE SAME COUNTER SEEN THROUGH AN OFFSET. The same hall's STORAGE door (the chest room's
 * password door) is `OpenSecretDoor`: `piPos1 = piPos1 + 1; iSectorID = piPos1 + 7;
 * #sector=iSectorID`, guarded `if piPos1 > 6`, a FLOOR run 8..14 lowered 256 -> 132 one second
 * apart; `CloseStorageDoor` raises them again through `#sector=piPos1` itself as the counter
 * runs on from 8 to 14. So a send through a local `L = P + K` in the counting message is the same
 * run shifted by K (sectors init+1+K .. last+K), and a closing send may name P directly. Without
 * this the chest room of 704 stayed a wall in every baked state and no passage could be cut.
 */
export function counterSectorsInSource(src, { consts = constantsInSource(src) } = {}) {
  const props = propertiesInSource(src);
  if (!props.size) return [];
  // Top-level message bodies, skipping comments and strings as groupsInSource does.
  const bodies = [];
  let depth = 0, start = -1;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '%') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '"') { i++; while (i < src.length && src[i] !== '"') i++; continue; }
    if (ch === '{') { if (!depth++) start = i; }
    else if (ch === '}' && depth) { if (!--depth) bodies.push({ start, end: i, text: src.slice(start, i) }); }
  }
  const resolve = raw => /^-?\d+$/.test(raw) ? Number(raw) : consts.get(raw) ?? consts.get(raw.toUpperCase());
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sends = [...src.matchAll(/@setsector\s*,\s*#sector\s*=\s*([A-Za-z0-9_]+)[\s\S]{0,200}?#height\s*=\s*([A-Za-z0-9_]+)/gi)]
    .map(m => ({ raw: m[1], height: resolve(m[2]), at: m.index,
                 kind: /ANIMATE_CEILING_LIFT/i.test(m[0]) ? 'ceiling'
                     : /ANIMATE_FLOOR_LIFT/i.test(m[0]) ? 'floor' : 'unknown',
                 line: src.slice(0, m.index).split('\n').length }));
  const bodyOf = at => bodies.find(b => at > b.start && at < b.end);
  const timers = text => [...text.matchAll(/createtimer\s*\([^,]*,\s*@[A-Za-z0-9_]+\s*,\s*([A-Za-z_][A-Za-z0-9_]*|\d+)\s*\)/gi)]
    .map(t => ({ name: t[1], ms: resolve(t[1]) })).filter(t => Number.isFinite(t.ms));
  const out = [];
  const seen = new Set();
  for (const s of sends) {
    if (/^\d+$/.test(s.raw) || consts.has(s.raw)) continue;
    const body = bodyOf(s.at);
    if (!body || !Number.isFinite(s.height)) continue;
    // The counter: the sector name itself, or a local `L = P + K` set in the same message.
    let prop = s.raw.toLowerCase(), offset = 0, counter = s.raw;
    if (!props.has(prop)) {
      const via = new RegExp(`\\b${esc(s.raw)}\\s*=\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\+\\s*(\\d+)\\s*;`, 'i').exec(body.text);
      if (!via || !props.has(via[1].toLowerCase())) continue;
      prop = via[1].toLowerCase(); offset = Number(via[2]); counter = via[1];
    }
    if (seen.has(prop)) continue;
    const P = esc(counter);
    if (!new RegExp(`\\b${P}\\s*=\\s*${P}\\s*\\+\\s*1\\b`, 'i').test(body.text)) continue;
    const guard = new RegExp(`\\bif\\s*\\(?\\s*${P}\\s*(>=|>)\\s*(\\d+)`, 'i').exec(body.text);
    if (!guard) continue;
    const first = props.get(prop) + 1 + offset;
    const last = (guard[1] === '>' ? Number(guard[2]) + 1 : Number(guard[2])) + offset;
    if (!(last >= first) || last - first > 16) continue;
    // The shut height: a send through a local derived from this counter (or the counter itself,
    // in another message), same surface.
    const closes = sends.filter(o => {
      if (o === s || o.kind !== s.kind || !Number.isFinite(o.height) || o.height === s.height) return false;
      const ob = bodyOf(o.at);
      if (!ob) return false;
      if (offset && ob !== body && o.raw.toLowerCase() === prop) return true;
      return new RegExp(`\\b${esc(o.raw)}\\s*=\\s*${P}\\s*-\\s*\\d+`, 'i').test(ob.text);
    });
    const closedHeights = [...new Set(closes.map(o => o.height))];
    const ts = timers(body.text).sort((a, b) => a.ms - b.ms);
    seen.add(prop);
    out.push({
      property: counter, ...(offset ? { via: s.raw, offset } : {}),
      sectors: Array.from({ length: last - first + 1 }, (_, i) => first + i),
      kind: s.kind, open: s.height,
      closed: closedHeights.length === 1 ? closedHeights[0] : null,
      // Each send re-arms the next on the SHORT timer and the last one on the LONG: the
      // sectors rise `step_ms` apart and stay up `hold_ms` after the last one started.
      step_ms: ts[0]?.ms ?? null, step_from: ts[0]?.name ?? null,
      hold_ms: ts.length > 1 ? ts[ts.length - 1].ms : null,
      hold_from: ts.length > 1 ? ts[ts.length - 1].name : null,
      cite_lines: [s.line, ...closes.map(o => o.line)].slice(0, 4),
    });
  }
  return out;
}

/**
 * Does moving this sector change whether a character can cross it?
 *
 * A sector that only ever moves BELOW the step limit is scenery — a rising platform you
 * can always climb, a floor that ripples. One that crosses the limit is a door, whatever
 * it is called, and a bake that catches it on the wrong side is a wall that does not exist.
 */
// ====================== THIS PREDICATE COMPARES TWO DIFFERENT UNITS ======================
//
// MEASURED 2026-09-10, NOT FIXED IN THE SAME COMMIT, AND THE REASON IS BELOW.
//
// `heights` are the numbers the kod writes in `#height=`, and those are KOD units — the same
// units as `MAX_STEP_HEIGHT_KOD = 24`, sixteen client units each. `MAX_STEP_HEIGHT` here is
// 384 CLIENT units. So the comparison is off by a factor of sixteen, and two independent
// checks say so rather than one reading of a constant:
//
//   * `m59-doorbake.mjs:161` applies these very numbers as `heightKodToClient(want.height)`.
//     The baker already treats them as kod units; only this predicate does not.
//   * Room 27's kod sets its five illusion sectors to 24/32/40/48/56/128, and the BAKED .roo
//     for room 27 holds sector floors of 384/512/640/768/896/2048 — six distinct values, all
//     at exactly 16x. The units are not in doubt.
//
// WHAT THAT MEANS FOR THE LIST. The test only ever fires for heights that happen to land
// near 384 when read as if they were client units, which is why every flagged sector in the
// table sits in the 290-544 band. Room 27's illusion staircase moves a floor 1664 client
// units — over four steps — and is not flagged. Room 589's QOR_DOOR moves 960 and is not
// flagged.
//
// AND FIXING THE UNIT IN PLACE WOULD MAKE IT STRICTLY WORSE. Read correctly, `lo < 24 AND
// hi >= 24` is false for every door in the world — 599's [340,440], 47's [340,440] and the
// Duke's feast hall [356,420] all have `lo` far above 24 — so all twelve currently-flagged
// sectors would go dark. The absolute-height test is not a test with a unit bug; it is
// incoherent, and it produces a plausible list only BECAUSE of the bug.
//
// SO THE REPLACEMENT IS `gateRisk`, AND IT IS NOT WIRED UP YET. The honest question a kod
// height can answer is how far the floor TRAVELS, not where it ends up — see below. On this
// world that flags 56 of 61 moving floors against the current 12, and `doorStates` in
// `m59-doorbake.mjs` bakes a variant mask per gating sector. Switching the baker over is a
// routing change for a live fleet, so it is a decision with its own commit and its own
// before/after, not a tail-end edit. Until then this stays exactly as it was, wrong and
// documented, because a silently changed routing input is the worse failure.
export function gatesMovement(heights, kind = 'floor') {
  if (!Array.isArray(heights) || heights.length < 2) return false;
  const lo = Math.min(...heights), hi = Math.max(...heights);
  // ONLY A FLOOR CAN BE DECIDED FROM THE KOD ALONE, and claiming otherwise made this
  // useless. A floor gates when it crosses the step a character can climb, and both
  // numbers are right here. A CEILING gates when `ceiling - floor` drops below
  // PLAYER_HEIGHT — and the kod says nothing about the floor under it, so the same
  // reading applied to a ceiling marked 59 of 109 sectors as doors, which is not a list
  // anybody can act on. See `headroomRisk`: a moving ceiling is a QUESTION for the bake,
  // not an answer from here.
  if (kind === 'ceiling') return false;
  return lo < MAX_STEP_HEIGHT && hi >= MAX_STEP_HEIGHT;
}

/**
 * HOW FAR DOES THIS FLOOR TRAVEL, against the step a character can climb — in ONE unit.
 *
 * This is the question a kod height can actually answer. Where a floor ENDS UP says nothing
 * about whether it gates, because gating is a fact about the floor and its NEIGHBOUR: a door
 * at 420 is only a wall if what you are standing on is more than a step below it. Travel is
 * different — a floor that moves further than a step can turn a crossable edge into an
 * uncrossable one, and a floor that moves less than a step never can, whatever it is beside.
 *
 * It is deliberately a RISK and not a verdict, the same shape as `headroomRisk`: the thing
 * it cannot see is the neighbour, and the neighbour may move with it. Room 27 is exactly
 * that case — its five illusion sectors rise together to 32/40/48/56, consecutive treads
 * 8 kod apart, a staircase anyone can climb — while sector 1 goes to 128 and leaves a
 * 72-kod cliff above the fourth tread. Travel flags all five; only the last one is a wall.
 * Which is why the answer belongs to the bake, and this only says where to look.
 */
export function gateRisk(heights, kind = 'floor') {
  if (!Array.isArray(heights) || heights.length < 2) return false;
  if (kind === 'ceiling') return false;
  const travel = Math.max(...heights) - Math.min(...heights);
  return heightKodToClient(travel) > MAX_STEP_HEIGHT;
}

/** kod height -> client, restated here with its citation. m59-roo.mjs shifts by 4. */
export const heightKodToClient = kod => kod * 16;

/**
 * A moving ceiling MIGHT gate, and only the bake can say.
 *
 * The Temple of Qor door (room 598, i8.kod) lifts its ceiling between 284 and 348. Whether
 * that stops a character depends entirely on the floor beneath it, which is in the .roo and
 * not in the kod. So this marks the sector as one whose passability must be computed at
 * BOTH heights and compared — which is what baking an alternate grid does — rather than
 * predicted here.
 */
export const headroomRisk = (heights, kind) =>
  (kind === 'ceiling' || kind === 'both') && Array.isArray(heights) && heights.length > 1;

/** Every height this sector is ever set to — the states an alternate grid must cover. */
export const statesFor = sector => [...new Set(sector.heights)].sort((a, b) => a - b);

export function scan(kodRoot = KOD_ROOT) {
  const rid = readRoomIds(kodRoot);
  const rooms = [];
  // Heights passed to a message by its callers, any file -> any room (see callHeightsInSource).
  const callHeights = new Map();
  for (const file of kodFiles(kodRoot)) {
    const src = readFileSync(file, 'utf8');
    if (!/#height/i.test(src)) continue;
    for (const c of callHeightsInSource(src, claimedRoomId(src)?.toUpperCase() ?? null))
      callHeights.set(c.key, [...new Set([...(callHeights.get(c.key) ?? []), c.height])]);
  }
  for (const file of kodFiles(kodRoot)) {
    const src = readFileSync(file, 'utf8');
    // CASE-INSENSITIVE HERE TOO. This cheap pre-filter sat in front of a regex that had
    // already been made case-insensitive, and skipped the file before the regex ever ran —
    // so the Temple of Qor door (i8.kod, `@setsector` in lower case) stayed missing after
    // the fix that was supposed to find it. A guard in front of a search has to agree with
    // the search, or it is a second, stricter search nobody remembers writing.
    if (!/@setsector/i.test(src)) continue;
    const sequences = counterSectorsInSource(src);
    // A counter's sectors join the list as ordinary sectors, tagged with the counter that
    // moves them, so the ceiling bake can treat the run as ONE door. See counterSectorsInSource.
    const named = sectorsInSource(src, { callHeights, rid: claimedRoomId(src) });
    const sectors = [...named, ...sequences.flatMap(q => q.closed == null ? [] :
      q.sectors.filter(sector => !named.some(n => n.sector === sector)).map(sector => ({ sector, name: q.property, kind: q.kind,
        heights: [q.closed, q.open].sort((a, b) => a - b), cite_lines: q.cite_lines,
        sequence: q.property })))];
    if (!sectors.length) continue;
    // Case-insensitive on BOTH sides — see parseRoomIds. `RID_cave3` and `RID_guest6` are
    // written lower case by the rooms that claim them.
    const claimed = claimedRoomId(src);
    rooms.push({
      // A room we cannot number is still reported — it is a door somebody should look at —
      // but it cannot be matched to a bake, and saying so is the point.
      room: claimed ? (rid.get(claimed) ?? null) : null,
      rid: claimed,
      file: relative(kodRoot, file).replace(/\\/g, '/'),
      sectors: sectors.map(s => ({ ...s, gates: gatesMovement(s.heights, s.kind),
                                    gate_risk: gateRisk(s.heights, s.kind),
                                    headroom_risk: headroomRisk(s.heights, s.kind) })),
      // Only groups in which at least two GATING sectors move together are worth a mask —
      // a message that also nudges a bit of scenery is still one door as far as the bake
      // is concerned, and the scenery would multiply the states for nothing.
      ...(sequences.length ? { sequences } : {}),
      groups: groupsInSource(src)
        .map(g => ({ ...g, states: g.states.filter(st =>
              sectors.some(s => s.sector === st.sector && gatesMovement(s.heights, s.kind))) }))
        .filter(g => g.states.length >= 2),
      // Keep complete simultaneous floor states for explicit --risk bakes. A floor
      // that travels more than a step can obstruct movement even when its absolute
      // heights do not straddle the legacy threshold. Do not split the cave's five
      // Dispel sectors into independent masks.
      risk_groups: groupsInSource(src).filter(g => g.states.some(st =>
        sectors.some(s => s.sector === st.sector && gateRisk(s.heights, s.kind))))
        .map(g => ({...g, states:g.states.filter(st =>
          sectors.some(s => s.sector === st.sector && s.kind !== 'ceiling'))}))
        .filter(g => g.states.length >= 2),
    });
  }
  rooms.sort((a, b) => (a.room ?? 1e9) - (b.room ?? 1e9));
  return rooms;
}

// ---------------------------------------------------------------------------- cli
const isMain = process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1].replace(/\\/g, '/').replace(/^([a-z]):/, (s) => s.toUpperCase());
if (isMain || process.argv[1]?.endsWith('m59-varsectors.mjs')) {
  const argv = process.argv.slice(2);
  const rooms = scan();
  const gatingOnly = argv.includes('--gating');
  let gating = 0, moving = 0, headroom = 0, atRisk = 0, floors = 0;

  console.log('room   file                        sector                      kind     heights                 gates?');
  for (const r of rooms) {
    for (const s of r.sectors) {
      moving++;
      if (s.gates) gating++;
      if (s.headroom_risk) headroom++;
      if (s.kind !== 'ceiling') floors++;   // the same set gateRisk judges
      if (s.gate_risk) atRisk++;
      if (gatingOnly && !s.gates && !s.headroom_risk && !s.gate_risk) continue;
      console.log(
        String(r.room ?? '?').padEnd(6),
        r.file.split('/').pop().padEnd(27),
        (String(s.sector) + (s.name ? ` (${s.name})` : '')).padEnd(27),
        (s.kind ?? '?').padEnd(8),
        JSON.stringify(s.heights).padEnd(23),
        s.gates ? 'GATES — a floor across the step limit'
          : s.headroom_risk ? 'headroom — the bake must decide'
          : s.gate_risk ? 'travels further than a step — the bake must decide (gateRisk)' : '');
    }
  }
  console.log('');
  console.log(`${rooms.length} room(s) move a sector, ${moving} sector(s) in total: ` +
              `${gating} floor(s) cross the ${MAX_STEP_HEIGHT}-unit step limit and definitely gate, ` +
              `and ${headroom} moving ceiling(s) may gate on headroom — only the bake can say.`);
  console.log(`AND ${atRisk} of the ${floors} moving floor(s) TRAVEL further than one step ` +
              `(gateRisk), against the ${gating} that this table calls gating.`);
  console.log('That gap is a unit bug, measured and deliberately not yet fixed — see the note');
  console.log('above gatesMovement. The kod writes heights in KOD units and the threshold here');
  console.log('is in CLIENT units, sixteen times larger, so only doors that happen to sit near');
  console.log('384 when misread are flagged at all. Switching the door baker to gateRisk is a');
  console.log('routing change for a live fleet and wants its own commit and its own before/after.');
  console.log('A gating sector baked on the wrong side is a wall that does not exist, and ' +
              'nothing downstream can tell.');

  if (argv.includes('--write')) {
    const out = fileURLToPath(new URL('../substrate/m59-variable-sectors.json', import.meta.url));
    const selected = argv.includes('--room') ? Number(argv[argv.indexOf('--room')+1]) : null;
    if(selected != null && !rooms.some(r=>r.room===selected))throw Error('room not found: '+selected);
    if(selected != null){
      const prior=JSON.parse(readFileSync(out,'utf8'));
      const fresh=rooms.find(n=>n.room===selected);
      // A room the previous scan missed entirely is ADDED, in room order -- replacing only would
      // leave the one the fix was for out of the table.
      prior.rooms=prior.rooms.some(r=>r.room===selected)?prior.rooms.map(r=>r.room===selected?fresh:r)
        :[...prior.rooms,fresh].sort((a,b)=>(a.room??1e9)-(b.room??1e9));
      writeFileSync(out,JSON.stringify(prior,null,1)+'\n');
      console.log(`wrote room ${selected} to ${out}`);
      process.exit(0);
    }
    writeFileSync(out, JSON.stringify({
      note: 'Sectors the world MOVES, derived from the kod by tools/m59-varsectors.mjs. ' +
            'A sector whose height crosses MAX_STEP_HEIGHT (384) is a door: the same square ' +
            'is passable at one height and not at the other, and a static bake cannot tell. ' +
            'Regenerate with --write; do not hand-edit.',
      max_step_height: MAX_STEP_HEIGHT,
      built_at: new Date().toISOString(),
      rooms,
    }, null, 1) + '\n');
    console.log(`\nwrote ${relative(process.cwd(), out).replace(/\\/g, '/')}`);
  }
}
