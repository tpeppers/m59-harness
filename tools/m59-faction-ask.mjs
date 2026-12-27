#!/usr/bin/env node
// ASKING THE COURT — a keeper standing idle beside one of the seven NPCs who answer faction
// questions says ONE bare word, reads the reply back, and writes down only what the reply says.
//
//   node tools/m59-faction-ask.mjs                 # the fleet's effective policy, what is still worth asking, the last asks
//   node tools/m59-faction-ask.mjs --fleet prod --json
//
// Read-only. The asking itself is SocialPart.factionAsk (tools/autopilot/social.mjs), run from the
// keeper's pass preamble; this module is its table, its vocabulary, its policy, its pure decision
// (askVerdict / chooseWord / needsFrom) and the FactionAsker that pairs each word with its reply.
// The argument is docs/m59-economy.md "Faction standings — asking the court".
//
// WHO ANSWERS (all seven rooms are NO_COMBAT, room flag 0x0002 in substrate/m59-map.json):
//   town rumour NPCs — say a liege's bare name, get ONE random court rumour (CourtStateRumor,
//     parlia.kod:709-805): 59% a power line, 30% a membership line, 11% scandal filler. No cooldown,
//     no faction check, and 10% of power lines are re-rolled at random (about 8% wrong).
//   the three lieges — say a councilor's name (CouncilorReport, tokngame.kod:876-958, exact),
//     'members' (CourtNumberRumor about the liege's own faction, exact), or 'token' (TokenLocRumor,
//     tokngame.kod:764-874: members of that faction only, everyone else is refused).
// Nobody answers about Neutral: the &towns 'court' entries are commented out (library.kod:1295-1299).
// The other innkeepers have no rumour entries at all, so "any inn" is wrong.
//
// EARSHOT DECIDES THE DESIGN. Holder.SomeoneSaid delivers speech to a monster only if SayRangeCheck
// passes (holder.kod:585-627): squared distance in SQUARES ≤ SAY_RADIUS 50, about seven squares, and
// none of these NPCs is MOB_FULL_TALK. It clips BOTH ways: a word said from further is dropped with
// nothing sent back, and the NPC's SAY_RESOURCE reply reaches only users within about seven squares
// of the NPC. So the asker measures (m59-sayrange.mjs), treats an unknown position as a refusal, and
// records `in_earshot` on every ask. Player-to-player speech is NOT clipped: every player in the room
// hears our word, which is why a stranger in the room stops the asking by default.
//
// SILENCE IS NOT AN ANSWER. Every word is an `ask` row and exactly one `ask_result` row: answered,
// filler, refused, unparsed (the NPC's own sentence kept), no_answer, anonymous or left_room. Only a
// parsed reply becomes an observation. Every fleet keeper within earshot hears the same reply, so an
// ask in flight is held in a shared state under a lock (first writer wins, as in m59-sightings.mjs)
// and the fold de-duplicates one sentence by its utterance hash.
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNCILORS, FOLD_DEFAULTS, INTEL_FILE, ANONYMOUS_RE, IntelTail,
         parseFactionLine, recordIntel, uttKey } from './m59-faction-intel.mjs';
import { SAY_RADIUS, squaredDistance, sayApproachSquare, withinSayRange } from './m59-sayrange.mjs';
import { takeLock } from './m59-sightings.mjs';

const SUBSTRATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'substrate');
export const FACTION_STATUS_DIR = join(SUBSTRATE, 'faction-status');

// ------------------------------------------------------------------ who answers, and where
//
// Rooms and squares from the kod (checked by the test when a tree is present) and against the prod
// server's own world book (2026-12-24, all seven on the same square). `col`/`row` are SQUARES.
export const ASK_NPCS = Object.freeze([
  { key: 'paddock', name: 'Paddock', kind: 'town', room: 52, col: 9, row: 7, where: "Tos inn 'Familiars'",
    cite: 'tosinn.kod:101, TsInnK.kod:21, library.kod:1366-1374', cls: 'tosinnkeeper' },
  { key: 'dfranco', name: "D'Franco", kind: 'town', room: 153, col: 11, row: 3, where: "Cor Noth 'Cibilo Creek Inn'",
    cite: 'corinn.kod:65, cninnk.kod:19, library.kod:1562-1568', cls: 'cornothinnkeeper' },
  { key: 'ranerhoth', name: "Ran er'Hoth", kind: 'town', room: 200, col: 37, row: 80, where: 'Marion town square',
    cite: 'marion.kod:174, MrElder.kod:19, library.kod:1534-1540', cls: 'marionelder' },
  { key: 'yevitan', name: 'Yevitan', kind: 'town', room: 376, col: 5, row: 8, where: "'The Royal Bank of Jasper'",
    cite: 'jasbank.kod:65, jsbanker.kod:19, library.kod:1625-1631', cls: 'jasperbanker' },
  { key: 'duke', name: 'Duke Akardius', kind: 'liege', faction: 'duke', room: 952, col: 20, row: 11, where: "the Duke's court",
    cite: 'duke.kod:50-52, library.kod:1302-1311', cls: 'DukeLiege' },
  { key: 'princess', name: 'Princess Kateriina', kind: 'liege', faction: 'princess', room: 852, col: 23, row: 33, where: "the Princess's court",
    cite: 'princess.kod:41-43, library.kod:1302-1311', cls: 'PrincessLiege' },
  { key: 'jonas', name: "Jonas D'Accor", kind: 'liege', faction: 'rebel', room: 371, col: 5, row: 7, where: "Jasper 'Pietro's Wicked Brews'",
    cite: 'rebel.kod:48-50, library.kod:1302-1311', cls: 'RebelLiege' },
]);
export const ASK_ROOMS = Object.freeze(ASK_NPCS.map(n => n.room));

// ------------------------------------------------------------------ what to say
//
// CLOSED AND LITERAL: one bare word per line. Triggers match by SUBSTRING, so the line holds nothing
// else, and never 'duke' or 'princess' (mood triggers at D'Franco, Yevitan and Jonas). The test checks
// every word against library.kod and against every mood trigger and quest phrase.
export const TOWN_WORDS = Object.freeze({ duke: 'Akardius', princess: 'Kateriina', rebel: 'Jonas' });
export const LIEGE_WORDS = Object.freeze([...COUNCILORS, 'members', 'token']);
export const VOCABULARY = Object.freeze([...Object.values(TOWN_WORDS), ...LIEGE_WORDS]);
// The mood triggers (4th key, spam-filtered, they change the NPC's mood) on these NPCs, library.kod:1332-1340, 1366-1374,
// 1534-1540, 1562-1568, 1625-1631. Documentation and test fixture; the test also reads them from the kod.
export const MOOD_TRIGGERS = Object.freeze({
  paddock: ['shut up', 'mend', 'mending'],
  ranerhoth: ['alarm', 'father', 'apple', 'old', 'quest', 'errand', 'favor', 'crazy', 'mad', 'lunatic', 'dream'],
  dfranco: ['princess'], yevitan: ['tos', 'duke', 'king', 'whiskey'],
  jonas: ['rebel', 'rebellion', 'duke', 'princess', 'orc'],
});
// Quest-engine trigger phrases that must never be a substring of an ask word (questengine / blakston.khd QST_*).
export const QUEST_PHRASES = Object.freeze(['hello', 'join', 'loyalty', 'tax', 'soldier', 'resign', 'service', 'help', 'quest', 'teach', 'learn']);

export const npcEntry = key => ASK_NPCS.find(n => n.key === key) ?? null;
export function npcForRoom(room, { rooms = null } = {}) {
  const r = Number(room);
  if (!Number.isFinite(r)) return null;
  if (Array.isArray(rooms) && !rooms.includes(r)) return null;
  return ASK_NPCS.find(n => n.room === r) ?? null;
}
/** Does a said-event name belong to this table NPC? */
export const npcMatches = (entry, name) => !!entry && !!name &&
  String(name).toLowerCase().includes(entry.name.toLowerCase());
export const npcByName = name => ASK_NPCS.find(n => npcMatches(n, name)) ?? null;
/** Is `word` one this NPC answers? Anything else only produces silence or a mood change. */
export function wordAllowedAt(entry, word) {
  if (!entry) return false;
  return entry.kind === 'town' ? Object.values(TOWN_WORDS).includes(word) : LIEGE_WORDS.includes(word);
}
export const vocabularyWord = text => VOCABULARY.find(w => w.toLowerCase() === String(text ?? '').trim().toLowerCase()) ?? null;

// ------------------------------------------------------------------ policy
//
// ON BY DEFAULT. Three levels, OFF wins at every one: M59_FACTION_ASK=0 in the keeper's environment;
// the character's autopilot key faction_ask (true | false | null = the fleet's); the fleet file
// substrate/faction-ask-<fleet>.json (gitignored; substrate/faction-ask.example.json is the shape).
export const DEFAULT_FACTION_ASK = Object.freeze({
  enabled: true,
  approach: true,                    // may walk inside the room into earshot, once per visit
  approach_max_squares: 20,          // furthest NPC to walk toward
  strangers: 'skip',                 // 'skip': do not speak while a non-fleet player is in the room; 'ask'
  in_transit: false,                 // phase 2: a word at a hop boundary. Not wired yet; reported if set.
  word_gap_ms: Object.freeze({ town: 8000, liege: 5000 }),   // per character
  character_hour_cap: 20,            // words per character per hour
  npc_gap_ms: 8000,                  // per NPC, fleet-wide, enforced under the shared lock
  npc_hour_cap: 40,                  // per NPC, fleet-wide
  reply_timeout_ms: 4000,
  rooms: null,                       // null = the kod table; a list can only narrow it
  needs: Object.freeze({ ...FOLD_DEFAULTS }),
});

const posInt = v => Number.isFinite(Number(v)) && Number(v) >= 0 && Number.isInteger(Number(v));
const VALIDATE = {
  enabled: v => typeof v === 'boolean', approach: v => typeof v === 'boolean', in_transit: v => typeof v === 'boolean',
  approach_max_squares: posInt, character_hour_cap: posInt, npc_gap_ms: posInt, npc_hour_cap: posInt, reply_timeout_ms: posInt,
  strangers: v => v === 'skip' || v === 'ask',
};

/**
 * The fleet file's object, merged over the defaults under the four local-policy rules: absent means
 * the defaults; unparsable is reported and the defaults stand (the caller's job); an unusable value is
 * reported and that key's default stands; an unknown key is reported and never applied. `_` keys are
 * documentation.
 */
export function normalizeFactionAsk(raw) {
  const policy = { ...DEFAULT_FACTION_ASK, word_gap_ms: { ...DEFAULT_FACTION_ASK.word_gap_ms }, needs: { ...DEFAULT_FACTION_ASK.needs } };
  const problems = [], set = [];
  if (raw == null) return { policy, problems, set };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { policy, problems: ['not an object — the defaults stand'], set };
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('_')) continue;
    if (VALIDATE[k]) {
      if (VALIDATE[k](v)) { policy[k] = typeof v === 'boolean' || k === 'strangers' ? v : Number(v); set.push(k); }
      else problems.push(`${k}: ${JSON.stringify(v)} is not usable — the default ${JSON.stringify(DEFAULT_FACTION_ASK[k])} stands`);
    } else if (k === 'word_gap_ms') {
      if (!v || typeof v !== 'object') { problems.push(`word_gap_ms must be {town, liege} — the default stands`); continue; }
      for (const [kk, vv] of Object.entries(v)) {
        if (!(kk in DEFAULT_FACTION_ASK.word_gap_ms)) problems.push(`word_gap_ms.${kk} is not a kind (town, liege) — ignored`);
        else if (!posInt(vv)) problems.push(`word_gap_ms.${kk}: ${JSON.stringify(vv)} is not usable — the default stands`);
        else policy.word_gap_ms[kk] = Number(vv);
      }
      set.push(k);
    } else if (k === 'needs') {
      if (!v || typeof v !== 'object') { problems.push(`needs must be an object — the defaults stand`); continue; }
      for (const [kk, vv] of Object.entries(v)) {
        if (kk.startsWith('_')) continue;
        if (!(kk in DEFAULT_FACTION_ASK.needs)) problems.push(`needs.${kk} is not a need (${Object.keys(DEFAULT_FACTION_ASK.needs).join(', ')}) — ignored`);
        else if (!posInt(vv) || Number(vv) === 0) problems.push(`needs.${kk}: ${JSON.stringify(vv)} is not usable — the default stands`);
        else policy.needs[kk] = Number(vv);
      }
      set.push(k);
    } else if (k === 'rooms') {
      if (v === null) { policy.rooms = null; set.push(k); continue; }
      if (!Array.isArray(v)) { problems.push('rooms must be null or a list of room numbers — the default stands'); continue; }
      const keep = [], dropped = [];
      for (const r of v) (ASK_ROOMS.includes(Number(r)) ? keep : dropped).push(Number(r));
      if (dropped.length) problems.push(`rooms ${dropped.join(', ')} hold nobody who answers (the list can only narrow ${ASK_ROOMS.join(', ')}) — dropped`);
      policy.rooms = keep; set.push(k);
    } else problems.push(`${k} is not a faction_ask setting — ignored, never applied`);
  }
  if (policy.in_transit) problems.push('in_transit is phase 2 and not wired yet — it changes nothing');
  return { policy, problems, set };
}

const fleetCache = new Map();
export const fleetFactionAskFile = (fleet, dir = SUBSTRATE) => {
  const name = String(fleet ?? '').trim();
  return join(dir, name && name !== '-' ? `faction-ask-${name}.json` : 'faction-ask.json');
};
/**
 * The fleet's policy: { policy, problems, set, file, exists }. Re-read when the file's mtime
 * changes; problems are reported (once per version of the file) through `report`.
 */
export function fleetFactionAsk(fleet, { dir = SUBSTRATE, report = m => console.error(`[faction-ask] ${m}`) } = {}) {
  const file = fleetFactionAskFile(fleet, dir);
  let mtime = null;
  try { mtime = statSync(file).mtimeMs; } catch { /* absent */ }
  const hit = fleetCache.get(file);
  if (hit && hit.mtime === mtime) return hit.value;
  let value;
  if (mtime == null) value = { ...normalizeFactionAsk(null), file, exists: false };
  else {
    try { value = { ...normalizeFactionAsk(JSON.parse(readFileSync(file, 'utf8'))), file, exists: true }; }
    catch (e) { value = { ...normalizeFactionAsk(null), problems: [`will not parse (${e.message}) — the committed defaults stand`], file, exists: true }; }
  }
  for (const p of value.problems) report(`${file}: ${p}`);
  fleetCache.set(file, { mtime, value });
  return value;
}

/** Effective on/off and who decided it: env kill → character → fleet file → default. */
export function effectiveFactionAsk({ env = process.env, character = null, fleet = null } = {}) {
  if (String(env?.M59_FACTION_ASK ?? '') === '0') return { on: false, source: 'env' };
  if (character === false) return { on: false, source: 'character' };
  if (character === true) return { on: true, source: 'character' };
  const f = fleet ?? normalizeFactionAsk(null);
  return { on: f.policy?.enabled !== false, source: f.set?.includes('enabled') ? 'fleet' : 'default' };
}

// ------------------------------------------------------------------ what is still worth asking

/** From a FINISHED fold (finishFold/foldIntel with the policy's `needs` as `fresh`). */
export function needsFrom(state, pol = DEFAULT_FACTION_ASK, { now = Date.now() } = {}) {
  const n = { ...DEFAULT_FACTION_ASK.needs, ...(pol?.needs ?? {}) };
  const power = {}, membershipFresh = {}, tokenFresh = {};
  for (const f of ['duke', 'princess', 'rebel']) {
    const p = state.power?.[f];
    power[f] = { current: p?.current ?? 0, enough: (p?.current ?? 0) >= n.power_votes };
    const m = state.membership?.[f];
    membershipFresh[f] = !!m && now - m.at <= n.membership_fresh_ms;
    const t = [...(state.tokenAnswers ?? [])].reverse().find(a => a.faction === f);
    tokenFresh[f] = !!t && now - t.at <= n.token_fresh_ms;
  }
  const councilorsMissing = COUNCILORS.filter(c => {
    const r = state.councilors?.[c];
    return !r || !!r.stale_reason || now - r.at > n.councilor_fresh_ms || r.source === 'thanks' && !r.strength;
  });
  return { power, membershipFresh, councilorsMissing, tokenFresh, epoch: state.epoch ?? null };
}

/**
 * The one word worth saying to `npc` now, or null when the needs are met. At a townsperson: the
 * faction with the fewest current power votes, then any with a stale membership count. At a liege:
 * the councilors not freshly known, then 'members', then 'token' — the last only for its own members.
 */
export function chooseWord(npc, needs, { memberOf = null } = {}) {
  if (!npc || !needs) return null;
  if (npc.kind === 'town') {
    const want = ['duke', 'princess', 'rebel'].filter(f => !needs.power[f].enough);
    if (want.length) {
      const f = want.reduce((a, b) => (needs.power[b].current < needs.power[a].current ? b : a));
      return { word: TOWN_WORDS[f], kind: 'power', target: f };
    }
    const m = ['duke', 'princess', 'rebel'].find(f => !needs.membershipFresh[f]);
    return m ? { word: TOWN_WORDS[m], kind: 'membership', target: m } : null;
  }
  if (needs.councilorsMissing.length) return { word: needs.councilorsMissing[0], kind: 'council', target: needs.councilorsMissing[0] };
  if (!needs.membershipFresh[npc.faction]) return { word: 'members', kind: 'membership', target: npc.faction };
  if (memberOf === npc.faction && !needs.tokenFresh[npc.faction]) return { word: 'token', kind: 'token', target: npc.faction };
  return null;
}

// ------------------------------------------------------------------ the decision

const no = why => ({ act: 'none', why });

/**
 * Pure: say a word, walk into earshot, or nothing — and if nothing, the FIRST gate that failed, so
 * status can name it. `snap` is built by the keeper (SocialPart.factionAsk) from its own state.
 */
export function askVerdict(snap) {
  const p = snap.policy ?? {};
  if (!p.on) return no(`faction_ask is off (${p.source ?? 'policy'})`);
  if (snap.watching) return no('watching a person play — this keeper never speaks for them');
  if (!snap.running || snap.stopping || snap.parking) return no('the keeper is not running its own passes');
  if (snap.travelling) return no('on a journey — a journey holds the body (phase 1 asks only at stops)');
  if (snap.inert) return no(`inert: ${snap.inert} — somebody else holds this body`);
  if (snap.socialHeld) return no(`the social faculty is held by ${snap.socialHeld} — this keeper never speaks for them`);
  if (snap.busy) return no(`busy: ${snap.busy}`);
  if (snap.frozen) return no('frozen');
  if (snap.combat) return no('in combat');
  if (!snap.live || !snap.self) return no('not in the world');
  const npc = snap.npc;
  if (!npc) return no('not in a room where anyone answers faction questions');
  if (!snap.roomNoCombat) return no(`room ${snap.room} is not NO_COMBAT`);
  if (!snap.npcSeen) return no(`${npc.name} is not in the room`);
  if (snap.castHold) return no('holding for a cast — a word said in a trance steers or breaks it');
  if (snap.trance) return no('in a trance — a word said in a trance steers or breaks it');
  if (snap.trade) return no('a trade is open');
  if (!(snap.healthFrac >= 0.5)) return no('health under half');
  if (snap.landing) return no('something is landing hits');
  if (snap.pvpWindow) return no('a player killed one of ours in this room recently');
  if (snap.grudges) return no(`${snap.grudges} live grudge(s) — PvP is anticipated`);
  if (snap.strangers && p.strangers !== 'ask') return no(`${snap.strangers} player(s) here who are not ours — every player in the room hears the question`);
  if (!snap.choice) return no('nothing worth asking — the needs are met');
  if (snap.rate && !snap.rate.ok) return no(snap.rate.why);
  const heard = withinSayRange(snap.me, snap.npcSeen, SAY_RADIUS);
  const d2 = squaredDistance(snap.me, snap.npcSeen);
  if (heard === null) return no(`cannot read both positions — unknown is not in earshot`);
  if (heard) return { act: 'say', ...snap.choice, npc: npc.key, in_earshot: true, squared_distance: d2 };
  if (p.approach === false) return no(`out of earshot (squared ${d2} > ${SAY_RADIUS}) and approach is off`);
  if (snap.approachedThisVisit) return no(`out of earshot (squared ${d2} > ${SAY_RADIUS}); already walked toward ${npc.name} this visit`);
  if (snap.movementHeld) return no(`out of earshot and movement is held by ${snap.movementHeld}`);
  if (snap.pinned) return no(`out of earshot and the body is pinned (${snap.pinned})`);
  const max = p.approach_max_squares ?? DEFAULT_FACTION_ASK.approach_max_squares;
  if (Math.sqrt(d2) > max) return no(`out of earshot and ${npc.name} is ${Math.round(Math.sqrt(d2))} squares away (> ${max})`);
  const target = sayApproachSquare(snap.me, snap.npcSeen, { leave: 2 });
  if (!target || target.already) return no('no approach square');
  return { act: 'approach', ...snap.choice, npc: npc.key, target, squared_distance: d2 };
}

// ------------------------------------------------------------------ shared state (a cache, safe to delete)

export const askPaths = dir => ({ dir, state: join(dir, 'faction-ask-state.json'), lock: join(dir, 'faction-ask.lock') });
const emptyAskState = () => ({ v: 1, inflight: {}, last_by_npc: {}, last_by_agent: {}, hour_by_npc: {} });
export function readAskState(p) {
  try { const s = JSON.parse(readFileSync(p.state, 'utf8')); if (s?.v === 1) return { ...emptyAskState(), ...s }; } catch { /* a cache */ }
  return emptyAskState();
}
function writeAskState(p, s) {
  mkdirSync(p.dir, { recursive: true });
  const tmp = p.state + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(s));
  try { renameSync(tmp, p.state); } catch { writeFileSync(p.state, JSON.stringify(s)); try { unlinkSync(tmp); } catch {} }
}
const slot = (room, npcKey) => `${room}|${npcKey}`;

/**
 * Claim the right to speak to one NPC, fleet-wide. Never waits: a busy lock is a skip. Returns
 * { ok } or { ok:false, why }. `ignoreRate` is for a word somebody else already said (a fleetscript):
 * it still marks the ask in flight so peers do not record the reply as overheard.
 */
export function reserveAsk(p, { room, npcKey, ask_id, agent, word, now = Date.now(), pol = DEFAULT_FACTION_ASK, ignoreRate = false, waitMs = 20 }) {
  mkdirSync(p.dir, { recursive: true });
  const release = takeLock(p, { waitMs });
  if (!release) return { ok: false, why: 'the shared ask lock is busy — skipped, never waited' };
  try {
    const s = readAskState(p);
    for (const [k, v] of Object.entries(s.inflight)) if (!(v?.until > now)) delete s.inflight[k];
    const hour = (s.hour_by_npc[npcKey] ?? []).filter(t => now - t < 3_600_000);
    const key = slot(room, npcKey), cur = s.inflight[key];
    if (cur && cur.agent !== agent) return { ok: false, why: `${cur.agent} is already asking (${cur.word})` };
    if (!ignoreRate) {
      const last = s.last_by_npc[npcKey] ?? 0;
      if (now - last < pol.npc_gap_ms) return { ok: false, why: `asked ${Math.round((now - last) / 1000)}s ago fleet-wide (npc_gap_ms ${pol.npc_gap_ms})` };
      if (hour.length >= pol.npc_hour_cap) return { ok: false, why: `${hour.length} words to this NPC in the last hour (npc_hour_cap ${pol.npc_hour_cap})` };
    }
    s.inflight[key] = { ask_id, agent, word, at: now, until: now + (pol.reply_timeout_ms ?? 4000) + 2000 };
    s.last_by_npc[npcKey] = now; s.last_by_agent[agent] = now;
    s.hour_by_npc[npcKey] = [...hour, now];
    writeAskState(p, s);
    return { ok: true };
  } finally { release(); }
}
export function releaseAsk(p, { room, npcKey, ask_id }) {
  const release = takeLock(p, { waitMs: 20 });
  if (!release) return false;              // it expires on its own
  try {
    const s = readAskState(p), key = slot(room, npcKey);
    if (s.inflight[key]?.ask_id === ask_id) { delete s.inflight[key]; writeAskState(p, s); }
    return true;
  } finally { release(); }
}
export function inflightAt(p, { room, npcKey, now = Date.now() }) {
  const v = readAskState(p).inflight[slot(room, npcKey)];
  return v && v.until > now ? v : null;
}

// ------------------------------------------------------------------ the asker: a word, and its reply

const ANSWER_TYPES = new Set(['rumour', 'membership', 'councilor', 'token_rumour', 'token_none']);
const outcomeOf = obs => obs.type === 'rumour_filler' ? 'filler' : obs.type === 'refused' ? 'refused'
  : ANSWER_TYPES.has(obs.type) ? 'answered' : null;
export const NEED_TYPES = Object.freeze(['rumour', 'membership', 'councilor', 'power_shift', 'token_returned', 'scandal',
  'token_rumour', 'token_none', 'refused', 'ask_result']);
const BACKOFF_MS = { no_answer: 10 * 60_000, unparsed: 10 * 60_000, anonymous: 30 * 60_000, left_room: 0, not_sent: 60_000 };

export class FactionAsker {
  /**
   * @param context () => ({ server, character, room, selfId }) — read from the session at each call
   * @param canAsk  false for a watcher or with M59_FACTION_ASK=0: it still records what it overhears
   */
  constructor({ agent = null, fleet = null, dir = null, intelFile = INTEL_FILE, canAsk = true, env = process.env,
                context = () => ({}), memberOf = () => null, log = () => {}, now = () => Date.now(),
                record = recordIntel, policyDir = SUBSTRATE, report } = {}) {
    Object.assign(this, { agent, fleet, intelFile, canAsk, env, context, memberOf, log, now, record, policyDir });
    this.report = report;
    this.paths = askPaths(dir ?? join(SUBSTRATE, 'history', fleet || ''));
    this.tail = new IntelTail({ file: intelFile, types: NEED_TYPES, server: null });
    this.pending = null;
    this.words = [];                   // this character's word times (hour cap)
    this.lastWordAt = { town: 0, liege: 0 };
    this.backoff = new Map();          // npcKey -> until
    this.visit = 0; this.visitRoom = null;
    this.last = null; this.lastVerdict = null; this.seq = 0;
    this.counts = { asked: 0, answered: 0, filler: 0, refused: 0, unparsed: 0, no_answer: 0, anonymous: 0, left_room: 0, not_sent: 0, overheard: 0 };
  }

  fleetPolicy() { return fleetFactionAsk(this.fleet, { dir: this.policyDir, ...(this.report ? { report: this.report } : {}) }); }
  /** The effective policy for this character: { on, source, ...fleet settings, problems }. */
  policyFor(characterValue = null) {
    const fleet = this.fleetPolicy();
    const eff = this.canAsk ? effectiveFactionAsk({ env: this.env, character: characterValue, fleet })
                            : { on: false, source: String(this.env?.M59_FACTION_ASK ?? '') === '0' ? 'env' : 'watching' };
    return { ...fleet.policy, ...eff, problems: fleet.problems };
  }

  needs(pol) {
    const now = this.now();
    let state;
    try { state = this.tail.snapshot({ now, fresh: pol?.needs }); } catch { return null; }
    return needsFrom(state, pol, { now });
  }

  /** Room bookkeeping: a new room is a new visit (one approach per visit), and abandons a pending ask. */
  noteRoom(room) {
    if (room == null || room === this.visitRoom) return;
    this.visitRoom = room; this.visit++;
    if (this.pending && this.pending.room !== room) this.resolve('left_room');
  }

  /** Per-character limits: word gap by kind, hourly cap, and a back-off after silence. */
  rateCheck(npc, pol) {
    const now = this.now();
    this.words = this.words.filter(t => now - t < 3_600_000);
    if (this.pending) return { ok: false, why: `waiting for ${this.pending.npc.name}'s answer to "${this.pending.word}"` };
    const gap = pol.word_gap_ms?.[npc.kind] ?? DEFAULT_FACTION_ASK.word_gap_ms[npc.kind];
    const since = now - Math.max(this.lastWordAt.town, this.lastWordAt.liege);
    if (since < gap) return { ok: false, why: `said a word ${Math.round(since / 1000)}s ago (word_gap_ms.${npc.kind} ${gap})` };
    if (this.words.length >= pol.character_hour_cap) return { ok: false, why: `${this.words.length} words this hour (character_hour_cap ${pol.character_hour_cap})` };
    const until = this.backoff.get(npc.key) ?? 0;
    if (until > now) return { ok: false, why: `${npc.name} gave nothing usable last time — backing off ${Math.round((until - now) / 60000)} more min` };
    return { ok: true };
  }

  reserve(npc, word, pol, { ignoreRate = false } = {}) {
    const ctx = this.context();
    const ask_id = `${this.agent ?? ctx.character ?? 'k'}-${this.now()}-${++this.seq}`;
    const r = reserveAsk(this.paths, { room: ctx.room, npcKey: npc.key, ask_id, agent: this.agent ?? ctx.character, word,
                                       now: this.now(), pol, ignoreRate });
    return r.ok ? { ok: true, ask_id } : r;
  }

  /** Register a word about to be said (or just said), and write its `ask` row. */
  begin({ npc, word, kind = null, target = null, ask_id, via = 'ask', in_earshot = null, pol = DEFAULT_FACTION_ASK }) {
    const ctx = this.context(), now = this.now();
    if (this.pending) this.resolve('no_answer');
    this.pending = { ask_id, npc, word, kind, target, via, room: ctx.room, at: now, in_earshot,
                     deadline: now + (pol.reply_timeout_ms ?? 4000), heard: [] };
    if (via === 'ask') { this.words.push(now); this.lastWordAt[npc.kind] = now; }
    this.counts.asked++;
    this.write({ type: 'ask', ask_id, word, npc: npc.name, room: ctx.room, kind, target, via, ...(in_earshot != null ? { in_earshot } : {}) }, now);
    return this.pending;
  }

  write(obs, at = this.now()) {
    const ctx = this.context();
    return this.record(obs, { file: this.intelFile, at, server: ctx.server ?? null, character: ctx.character ?? null, agent: this.agent });
  }

  resolve(outcome, { obs = null, ev = null } = {}) {
    const p = this.pending;
    if (!p) return null;
    this.pending = null;
    const now = this.now();
    if (obs) this.write({ ...obs, room: p.room, npc: p.npc.name, via: p.via, ask_id: p.ask_id, word: p.word,
                          utt: uttKey({ server: this.context().server, room: p.room, npc: p.npc.name, text: ev?.text ?? '' }) }, ev?.at ?? now);
    const text = outcome === 'unparsed' ? p.heard.join(' / ').slice(0, 300) : null;
    this.write({ type: 'ask_result', ask_id: p.ask_id, outcome, reply_type: obs?.type ?? null, latency_ms: now - p.at,
                 in_earshot: p.in_earshot, room: p.room, npc: p.npc.name, word: p.word, ...(text ? { text } : {}) }, now);
    this.counts[outcome] = (this.counts[outcome] ?? 0) + 1;
    const back = BACKOFF_MS[outcome];
    if (back) this.backoff.set(p.npc.key, now + back);
    this.last = { word: p.word, npc: p.npc.name, room: p.room, outcome, at: now, via: p.via };
    try { releaseAsk(this.paths, { room: p.room, npcKey: p.npc.key, ask_id: p.ask_id }); } catch { /* expires */ }
    return this.last;
  }

  /**
   * One event off the stream. Returns true when this asker dealt with the line (recorded it, or
   * left it to the keeper whose ask it answers), so the session does not record it a second time.
   */
  observe(ev) {
    try {
      if (!ev) return false;
      const ctx = this.context();
      if (ev.kind === 'room-entered') { this.noteRoom(ctx.room); return false; }
      const p = this.pending;
      if (p && ev.kind === 'message' && ANONYMOUS_RE.test(String(ev.text ?? ''))) { this.resolve('anonymous', { ev }); return true; }
      if (ev.kind !== 'said' || !ev.text) return false;
      if (ctx.selfId != null && ev.speaker === ctx.selfId) return false;
      const npc = npcByName(ev.name);
      if (!npc) return false;
      const obs = parseFactionLine(ev.text, { speaker: ev.name });
      if (p && npc.key === p.npc.key && (ctx.room == null || ctx.room === p.room)) {
        const outcome = obs && outcomeOf(obs);
        if (outcome) { this.resolve(outcome, { obs, ev }); return true; }
        p.heard.push(String(ev.text).replace(/~[A-Za-z]/g, '').trim());
        return !!obs;
      }
      if (!obs) return false;
      // NOT OURS. If any fleet keeper has an ask in flight at this NPC, that keeper writes the answer.
      if (inflightAt(this.paths, { room: ctx.room, npcKey: npc.key, now: this.now() })) return true;
      this.counts.overheard++;
      this.write({ ...obs, room: ctx.room ?? null, npc: ev.name, via: 'overheard',
                   utt: uttKey({ server: ctx.server, room: ctx.room, npc: ev.name, text: ev.text }) }, ev.at ?? this.now());
      return true;
    } catch { return false; }
  }

  /** Deadlines and room changes; the keeper calls this every pass and on a timer. */
  tick() {
    const ctx = this.context();
    this.noteRoom(ctx.room);
    const p = this.pending;
    if (p && this.now() >= p.deadline) this.resolve(p.heard.length ? 'unparsed' : 'no_answer');
  }

  /**
   * A vocabulary word said through the keeper's /action say (a fleetscript, the broker's say tool, a
   * bot): attributed like our own ask when an answering NPC is in this room. No rate check — the word
   * is already said — but it is marked in flight so peers leave the reply to us.
   */
  noteOutgoing(text, { npcInRoom = null } = {}) {
    try {
      const word = vocabularyWord(text);
      if (!word) return null;
      const ctx = this.context();
      const npc = npcForRoom(ctx.room);
      if (!npc || !wordAllowedAt(npc, word)) return null;
      if (npcInRoom && !npcInRoom(npc)) return null;
      const pol = this.fleetPolicy().policy;
      const r = this.reserve(npc, word, pol, { ignoreRate: true });
      const ask_id = r.ask_id ?? `${this.agent}-${this.now()}-${++this.seq}`;
      return this.begin({ npc, word, ask_id, via: 'fleetscript', pol });
    } catch { return null; }
  }

  status(characterValue = null) {
    const pol = this.policyFor(characterValue);
    return { effective: pol.on, source: pol.source, approach: pol.approach, strangers: pol.strangers,
             can_ask: this.canAsk, last: this.last, pending: this.pending ? { word: this.pending.word, npc: this.pending.npc.name, at: this.pending.at } : null,
             why_not: this.lastVerdict?.act === 'none' ? this.lastVerdict.why : null, counts: this.counts,
             problems: pol.problems?.length ? pol.problems : undefined };
  }
}

// ------------------------------------------------------------------ CLI (read-only)

async function main(argv) {
  const { fleetName, ledgerDirFor } = await import('./m59-fleetpath.mjs');
  const { foldIntel, readIntelRows } = await import('./m59-faction-intel.mjs');
  const json = argv.includes('--json');
  let fleet = null;
  try { fleet = fleetName(argv); } catch (e) { console.error(e.message); process.exit(2); }
  const fp = fleetFactionAsk(fleet, { report: () => {} });
  const eff = effectiveFactionAsk({ fleet: fp });
  const now = Date.now();
  const state = foldIntel(readIntelRows({ now }).filter(r => NEED_TYPES.includes(r.type) || r.type === 'ask'), { now, fresh: fp.policy.needs });
  const needs = needsFrom(state, fp.policy, { now });
  const shared = readAskState(askPaths(ledgerDirFor(fleet)));
  const next = ASK_NPCS.map(n => ({ npc: n.name, room: n.room, kind: n.kind, next: chooseWord(n, needs, { memberOf: n.faction })?.word ?? null }));
  const out = { fleet, file: fp.file, exists: fp.exists, effective: eff, policy: fp.policy, problems: fp.problems,
                needs, next_word: next, asks: state.asks, inflight: shared.inflight };
  if (json) { console.log(JSON.stringify(out, null, 2)); return; }
  console.log(`faction_ask for fleet ${fleet || '(unnamed)'}: ${eff.on ? 'ON' : 'OFF'} (${eff.source})  file ${fp.exists ? fp.file : '(absent: committed defaults)'}`);
  for (const p of fp.problems) console.log(`  ! ${p}`);
  console.log('power votes (current):', Object.entries(needs.power).map(([f, v]) => `${f} ${v.current}${v.enough ? '✓' : ''}`).join('  '));
  console.log('membership fresh:', JSON.stringify(needs.membershipFresh), ' councilors to ask:', needs.councilorsMissing.join(', ') || 'none');
  for (const n of next) console.log(`  ${n.npc.padEnd(20)} room ${String(n.room).padEnd(4)} next word: ${n.next ?? '— (nothing needed)'}`);
  console.log(`asks in the last 24h: ${state.asks.day}`, JSON.stringify(state.asks.by_outcome));
  for (const u of state.asks.unparsed) console.log(`  unparsed from ${u.npc}: ${u.text}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
}
