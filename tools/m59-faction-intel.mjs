// FACTION INTEL — WHAT THE FLEET HAS OVERHEARD ABOUT THE STRUGGLE, AND WHAT IT IMPLIES.
//
// The server never tells a client how powerful a faction is. `Parliament` (util/parlia.kod)
// keeps four raw point totals and nothing reads them out over the wire. What it DOES do is
// leak them, a sentence at a time, to anyone standing in the right place:
//
//   flag claims     "All hail X, who has successfully claimed <place> in the name of <liege>!"
//                   — broadcast; the territory game is 1000 points split by flags held
//                   (territry.kod GetPoints, 36 flag rooms in plFlagRIDs).
//   claim attempts  "X has bravely staked a claim to <place> in the name of <liege>!"
//   token returns   "All hail X who has returned <token> to the Meridian Council." — broadcast
//                   (token.kod). The councilor's own thanks names the faction it now leans to
//                   (council.kod CheckWhyWanted); the token game is 1000 points split by
//                   councilor loyalty over five councilors (tokngame.kod GetPoints).
//   councilor news  a liege's "<councilor> is suspected to be a <strength> believer in <cause>."
//   rumours         a townsperson's "I've heard that the Duke and his servants now wield
//                   unsurpassable influence…" — the power BAND itself, one of five (parlia.kod).
//   power shifts    "You sense a shift in the balance of power at the Royal Court." — a band
//                   changed somewhere; it does not say whose.
//   personal hints  1-in-101 on each use, "Techniques learned from <liege> help guide your
//                   attack." (up) or "If <liege> were more favored, you might learn ways to hit
//                   more often." (down) — the only MEASUREMENT of a character's own bonus.
//   shield rank     "Your rank within <army> is: <title>." — read by max-faction-shield.mjs.
//
// Each is prose said once, so it is caught off the event stream on its way past or it is
// lost — the bank-balance pattern. Twenty-one keeper processes hear the same broadcast, so the
// store is APPEND-ONLY JSONL (one short line per sighting, no read-modify-write to race) and
// the reader folds duplicates. Player names in broadcasts are NOT stored: the board is about
// factions, and a claimer's name is a stranger's.
//
// Everything this module infers is an ESTIMATE from what was overheard, and says how much it
// could not see: an unseen flag is unknown, not neutral.

import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Anchored to the checkout, not the cwd: keeper processes, the broker and a fleetscript runner
// must all append to the same file.
export const INTEL_FILE = join(fileURLToPath(new URL('..', import.meta.url)), 'substrate', 'faction-intel.jsonl');
export const FACTIONS = Object.freeze(['duke', 'princess', 'rebel', 'neutral']);

// territry.kod: 24 wilderness/town-edge RIDs plus 12 more consed on (seven wilderness, five
// town flags). Every one is counted into plFlagCounts.
export const FLAG_COUNT = 36;
export const COUNCILORS = Object.freeze(['Alzahakar', 'Bei Naq', 'Cylill', 'Drechx', 'Esseldi']);
export const GAME_POINTS = 1000;            // each of the two games, piTotalPoints
export const BALANCE_FACTOR = 25;           // parlia.kod piBalanceFactor

// parlia.kod FigurePowerFromCount; blakston.khd FACTION_STRONGLY_IN = 5 .. STRONGLY_OUT = 1.
export const POWER_BANDS = Object.freeze({
  5: 'strongly in power', 4: 'in power', 3: 'normal', 2: 'out of power', 1: 'strongly out of power',
});

const clean = s => String(s ?? '').replace(/~[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();

const LIEGE = [
  [/Duke Akardius|the Duke\b|Duke's/i, 'duke'],
  [/Princess Kateriina|Princess'/i, 'princess'],
  [/rebel forces|Jonas|rebel/i, 'rebel'],
  [/unfactioned/i, 'neutral'],
];
const liegeOf = s => LIEGE.find(([re]) => re.test(String(s ?? '')))?.[1] ?? null;

// parlia.kod rumour suffixes -> band
const RUMOUR_BANDS = [
  ['wield unsurpassable influence', 5], ['show considerable influence', 4],
  ['back to normal levels', 3], ["just don't seem to have much influence", 2],
  ['completely lack any influence', 1],
];
const RUMOUR_PREFACE = [
  [/I've heard that the Duke and his servants now/i, 'duke'],
  [/lately Princess Kateriina and her followers/i, 'princess'],
  [/The rumors about Jonas say his rebels/i, 'rebel'],
  [/Currently at the Court, the unfactioned/i, 'neutral'],
];

// tokngame.kod parl_factioned_* — the "self" forms are unique per faction, so the speaker's
// own faction is never needed to read them.
const COUNCIL_CAUSE = [
  [/the trivial causes of the Duke|our causes/i, 'duke'],
  [/the misguided hopes of Princess Kateriina|our desires/i, 'princess'],
  [/the harmful rebellion of Jonas|our fight for freedom/i, 'rebel'],
  [/the foolishness of factions|Shal'ille's guidance instead of our ideas/i, 'neutral'],
];
// council.kod con_*_delivered_rsc
const COUNCIL_LEAN = [
  [/matters which concern the Duke/i, 'duke'],
  [/favor on the Princess Kateriina's ideas/i, 'princess'],
  [/look upon rebellion as a sign of good change/i, 'rebel'],
  [/as impartial at the court as ye/i, 'neutral'],
];

// parlia.kod parliament_*_up / _down. The %s is the liege's name.
const BONUS_LINES = [
  ['price', true, /association with (.+?) gets you the best possible price/i],
  ['damage', true, /Techniques learned from (.+?) help your attack do more damage/i],
  ['hit', true, /Techniques learned from (.+?) help guide your attack/i],
  ['learn', true, /Inspired by (.+?), you take a moment to study/i],
  ['spell', true, /Techniques learned from (.+?) give your spells more power/i],
  ['defense', true, /(.+?)'s techniques help you to defend yourself/i],
  ['regen', true, /(.+?)'s guidance helps you to recuperate faster/i],
  ['vigor', true, /(.+?)'s guidance helps you retain some of your vigor/i],
  ['price', false, /if (.+?) were more favored, merchant's prices/i],
  ['damage', false, /if (.+?) were more favored, you would be shown ways to do more damage/i],
  ['hit', false, /If (.+?) were more favored, you might learn ways to hit/i],
  ['learn', false, /if (.+?) were more favored, you would learn faster/i],
  ['spell', false, /If (.+?) were more favored, your spells would have more power/i],
  ['defense', false, /If (.+?) were more favored, you could defend yourself/i],
  ['regen', false, /if (.+?) were more favored, you could recuperate faster/i],
  ['vigor', false, /if (.+?) were more favored, you use your vigor slower/i],
];

const RANK_RE = /Your rank within (.+?) is: (.+?)\./i;

// ------------------------------------------------------------------ what the court says when ASKED
//
// The answers below come only when someone says the right bare word to the right NPC, in earshot
// (m59-faction-ask.mjs has the table, the vocabulary and the argument). Every sentence is the
// kod's own resource; the test reads them back out of the tree when one is present.

// parlia.kod:65-72 parliament_rumor_number + the five suffixes; "mine" when a liege answers about
// its own faction (CourtNumberRumor, parlia.kod:827-902). The bucket is EXACT (no wrong chance).
export const MEMBERSHIP_BUCKETS = Object.freeze({
  1: 'few but get much direct instruction',
  2: 'small but growing in power',
  3: 'an average sized group that is given many advantages',
  4: 'large in number but not given much individual attention',
  5: 'an incredibly large and unruly group',
});
const MEMBERSHIP_RE = new RegExp(`Ah, followers of (.+?) are (${Object.values(MEMBERSHIP_BUCKETS).join('|')})`, 'i');
// parlia.kod:77 — said in 11% of town answers, carries no fact.
const FILLER_RE = /someone on the Meridian Council is accepting favors from a faction in exchange for his vote/i;
// tokngame.kod:35 (DoScandal, 474-490): the named councilor becomes neutral and weak.
const SCANDAL_RE = /Under suspicion of accepting favors in exchange for votes, Councilman (.+?) undertakes a pilgrimage/i;
// tokngame.kod:37-41.
const TOKEN_SECRET_RE = /only tell members of my faction information on the rumored whereabouts of tokens/i;
const TOKEN_LIEGE_RE = /Our spy network reports (.+?) was last seen near (.+?)\. See if thou/i;
const TOKEN_NONE_RE = /Our spy network indicates that all the tokens are safely in the presence of their Councilor/i;
const TOKEN_TOWN_RE = /I heard a rumor that (.+?) had teleported away from its Councilor again, and was seen near (.+?)\. Hopefully/i;
// monster.kod:75-76 — an anonymous or morphed asker is ignored, privately. Not an observation:
// the asker reads it as the outcome `anonymous`.
export const ANONYMOUS_RE = /looks at you with a peculiar expression, and does not respond/i;
// tokngame.kod TokenLocRumor: 15% of the places named are a random room (blakston.khd:2338).
export const TOKEN_LOCATION_WRONG_CHANCE = 15;
// blakston.khd:2337: 10% of power lines are re-rolled at random(1,5), so about 8% are wrong.
export const COURT_STATE_WRONG_CHANCE = 10;

// Token N belongs to seat N: tokngame.kod RecreateTokens/RecreateCouncilors build both from the
// same plSenate entry (First(i)), TokenClass/CouncilorClass at :413-470; names token1-5.kod:19,
// onecon-fivecon.kod name resources.
export const TOKEN_SEAT = Object.freeze({
  'runed coffer': 'Alzahakar', 'jeweled egg': 'Bei Naq', 'jade cat': 'Cylill',
  'demon skull': 'Drechx', 'crystal sphere': 'Esseldi',
});
// The councilors' home rooms (council/onecon.kod … fivecon.kod viHomeroom), for the levers note.
export const COUNCILOR_HOMES = Object.freeze({ Alzahakar: 37, 'Bei Naq': 576, Cylill: 563, Drechx: 2, Esseldi: 526 });
export const seatOfToken = token => {
  const t = String(token ?? '').toLowerCase();
  return Object.entries(TOKEN_SEAT).find(([k]) => t.includes(k))?.[1] ?? null;
};
const stripArticle = s => String(s ?? '').trim().replace(/^(the|a|an) /i, '');

/**
 * One line of prose -> one typed observation, or null. `speaker` is the name on a `said`
 * event (a councilor, a liege, a townsperson): consulted for councilor thanks, and for the
 * liege's "followers of mine" and token answers, whose faction is the speaker's own.
 */
export function parseFactionLine(text, { speaker = null } = {}) {
  const t = clean(text);
  if (!t) return null;
  let m;
  if (/sense a shift in the balance of power at the Royal Court/i.test(t)) return { type: 'power_shift' };
  if ((m = MEMBERSHIP_RE.exec(t))) {
    const mine = /^mine$/i.test(m[1].trim());
    const faction = mine ? liegeOf(speaker) : liegeOf(m[1]);
    const bucket = Number(Object.entries(MEMBERSHIP_BUCKETS).find(([, s]) => s.toLowerCase() === m[2].toLowerCase())?.[0]);
    if (faction && bucket) return { type: 'membership', faction, bucket, from: mine ? 'liege' : 'town' };
  }
  if (FILLER_RE.test(t)) return { type: 'rumour_filler' };
  if ((m = SCANDAL_RE.exec(t))) {
    const councilor = COUNCILORS.find(c => m[1].includes(c)) ?? null;
    if (councilor) return { type: 'scandal', councilor };
  }
  if (TOKEN_SECRET_RE.test(t)) return { type: 'refused', reason: 'token_secret', faction: liegeOf(speaker) };
  if (TOKEN_NONE_RE.test(t)) return { type: 'token_none', source: 'liege', faction: liegeOf(speaker) };
  if ((m = TOKEN_LIEGE_RE.exec(t)) || (m = TOKEN_TOWN_RE.exec(t))) {
    const token = stripArticle(m[1]);
    return { type: 'token_rumour', token, seat: seatOfToken(token), place: m[2].trim(),
             source: TOKEN_LIEGE_RE.test(t) ? 'liege' : 'town', wrong_chance: TOKEN_LOCATION_WRONG_CHANCE };
  }
  if ((m = /who has successfully claimed (.+?) in the name of (.+?)!/i.exec(t)))
    return { type: 'flag', place: m[1].trim(), holder: liegeOf(m[2]) };
  if ((m = /has bravely staked a claim to (.+?) in the name of (.+?)!/i.exec(t)))
    return { type: 'claim_attempt', place: m[1].trim(), faction: liegeOf(m[2]) };
  if ((m = /has valiantly defended (.+?) against/i.exec(t)))
    return { type: 'claim_failed', place: m[1].trim() };
  if ((m = /who has returned (.+?) to the Meridian Council/i.exec(t)))
    return { type: 'token_returned', token: m[1].trim().replace(/^(the|a|an) /i, '') };
  if ((m = /^(?:Thank you\. You have done me a great service\.)/i.exec(t))) {
    const lean = COUNCIL_LEAN.find(([re]) => re.test(t))?.[1];
    const councilor = COUNCILORS.find(c => String(speaker ?? '').includes(c)) ?? null;
    if (lean) return { type: 'councilor', councilor, faction: lean, source: 'thanks' };
  }
  if ((m = /(?:^|\s)(\S.*?) is suspected to be a (weak|strong|dedicated) believer in (.+?)\.?$/i.exec(t))) {
    const councilor = COUNCILORS.find(c => m[1].includes(c)) ?? null;
    const faction = COUNCIL_CAUSE.find(([re]) => re.test(m[3]))?.[1] ?? null;
    if (councilor && faction) return { type: 'councilor', councilor, faction, strength: m[2].toLowerCase(), source: 'liege' };
  }
  const pre = RUMOUR_PREFACE.find(([re]) => re.test(t));
  if (pre) {
    const band = RUMOUR_BANDS.find(([s]) => t.toLowerCase().includes(s.toLowerCase()))?.[1];
    if (band) return { type: 'rumour', faction: pre[1], band };
  }
  for (const [kind, up, re] of BONUS_LINES) {
    if ((m = re.exec(t))) return { type: 'bonus', kind, up, faction: liegeOf(m[1]) };
  }
  if ((m = RANK_RE.exec(t))) return { type: 'rank', army: m[1].trim(), title: m[2].trim() };
  return null;
}

// ------------------------------------------------------------------ the log

const lastBonus = new Map();          // per process: one bonus sighting per kind per 10 min
const BONUS_THROTTLE_MS = 10 * 60_000;

/**
 * A short hash of one spoken sentence where it was heard: server|room|npc|text. Every fleet keeper
 * within earshot of an NPC hears the SAME reply (holder.kod:585-627 clips only by distance), so one
 * sentence must fold to one vote however many processes wrote it down.
 */
export function uttKey({ server = null, room = null, npc = null, text = '' } = {}) {
  return createHash('sha1').update(`${server ?? ''}|${room ?? ''}|${npc ?? ''}|${clean(text)}`).digest('hex').slice(0, 12);
}

/** Append one observation. Never throws: bookkeeping must not cost an event. */
export function recordIntel(obs, { file = INTEL_FILE, at = Date.now(), server = null,
                                   character = null, agent = null } = {}) {
  if (!obs) return null;
  try {
    if (obs.type === 'bonus') {
      const key = `${character}|${obs.kind}|${obs.up}`;
      if (at - (lastBonus.get(key) ?? 0) < BONUS_THROTTLE_MS) return null;
      lastBonus.set(key, at);
    }
    const row = { at, ...(server ? { server } : {}), ...(character ? { character } : {}),
                  ...(agent ? { agent } : {}), ...obs };
    const path = resolve(file);
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify(row) + '\n');
    return row;
  } catch { return null; }
}

/**
 * Parse and record in one step; what a keeper's event hook calls. `room` (world.room.num) and the
 * speaker's name ride along on every row a keeper observes, so the board can say WHO said it WHERE;
 * `via` is 'broadcast' for a system message and 'overheard' for an NPC line nobody of ours asked for.
 */
export function noteFactionLine(ev, ctx = {}) {
  const npc = ev?.kind === 'said' ? (ev?.name ?? null) : null;
  const obs = parseFactionLine(ev?.text, { speaker: ev?.name ?? null });
  if (!obs) return null;
  const { room = null, via = null, ...rest } = ctx;
  const tag = { ...(room != null ? { room } : {}), ...(npc ? { npc } : {}),
                via: via ?? (npc ? 'overheard' : 'broadcast'),
                ...(npc ? { utt: uttKey({ server: rest.server, room, npc, text: ev.text }) } : {}) };
  return recordIntel({ ...obs, ...tag }, { ...rest, at: ev?.at ?? Date.now() });
}

export function readIntelRows({ file = INTEL_FILE, server = null, sinceMs = null, now = Date.now() } = {}) {
  const path = resolve(file);
  if (!existsSync(path)) return [];
  const rows = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (server && r.server && r.server !== server) continue;
      if (sinceMs && now - r.at > sinceMs) continue;
      rows.push(r);
    } catch { /* a torn last line is not a reason to lose the rest */ }
  }
  return rows.sort((a, b) => a.at - b.at);
}

// ------------------------------------------------------------------ the fold
//
// TWO HALVES so the log can be read INCREMENTALLY: `foldRows` accumulates rows into a state in log
// order (cheap, mutates, called again with only the new rows), and `finishFold` derives the
// time-dependent views (current votes, staleness, the last day's asks) without touching it.
// `foldIntel(rows)` is both at once and is what the CLI and the tests use.

export const UTT_DEDUPE_MS = 3_000;      // the same sentence from two keepers within this is one sentence
export const FOLD_DEFAULTS = Object.freeze({
  power_votes: 3,                        // a majority of at least three lines (8% are wrong)
  power_fresh_ms: 6 * 3_600_000,
  membership_fresh_ms: 2 * 3_600_000,
  councilor_fresh_ms: 12 * 3_600_000,
  token_fresh_ms: 30 * 60_000,
});
const VOTES_KEPT = 50, TOKEN_RUMOURS_KEPT = 20, ASK_RESULTS_KEPT = 2000;

export function emptyFold() {
  return { flags: {}, councilors: {}, rumours: {}, shifts: [], tokens: [], attempts: [],
           bonuses: {}, ranks: {},
           // asked-for state (2026-12-24, m59-faction-ask.mjs)
           votes: { duke: [], princess: [], rebel: [], neutral: [] }, epoch: null,
           membership: {}, tokenRumours: [], tokenAnswers: [], scandals: [],
           askRows: [], askResults: [], fillers: 0, _utt: new Map(), _rows: 0 };
}

const by = r => r.character ?? r.agent ?? null;
const ctxOf = r => ({ npc: r.npc ?? null, room: r.room ?? null, by: by(r), via: r.via ?? null });

/** Accumulate rows (in log order) into `s`. Unknown types are ignored, so old readers stay valid. */
export function foldRows(s, rows) {
  for (const r of rows) {
    s._rows++;
    if (r.utt) {                         // one sentence, many keepers
      const prev = s._utt.get(r.utt);
      if (prev != null && Math.abs(r.at - prev) <= UTT_DEDUPE_MS) continue;
      s._utt.set(r.utt, r.at);
      if (s._utt.size > 2000) for (const [k, t] of s._utt) { if (r.at - t > UTT_DEDUPE_MS) s._utt.delete(k); }
    }
    switch (r.type) {
      case 'flag': if (r.place && r.holder) s.flags[r.place] = { holder: r.holder, at: r.at }; break;
      case 'claim_attempt': s.attempts.push({ place: r.place, faction: r.faction, at: r.at }); break;
      case 'councilor': if (r.councilor) s.councilors[r.councilor] = { faction: r.faction, strength: r.strength ?? null, at: r.at, source: r.source,
        ...(r.npc || r.room != null ? ctxOf(r) : {}), stale_reason: null }; break;
      case 'rumour': {
        s.rumours[r.faction] = { band: r.band, at: r.at };
        const v = (s.votes[r.faction] ??= []);
        v.push({ band: r.band, at: r.at, ...ctxOf(r) });
        if (v.length > VOTES_KEPT) v.shift();
        break;
      }
      case 'power_shift':
        if (!s.shifts.length || r.at - s.shifts.at(-1) > 60_000) s.shifts.push(r.at);
        s.epoch = Math.max(s.epoch ?? 0, r.at);
        break;
      case 'token_returned': {
        if (!s.tokens.some(x => x.token === r.token && Math.abs(x.at - r.at) < 60_000)) s.tokens.push({ token: r.token, at: r.at });
        const seat = seatOfToken(r.token), c = seat && s.councilors[seat];
        if (c && c.at < r.at) c.stale_reason = `its token (${r.token}) was returned ${new Date(r.at).toISOString()}`;
        break;
      }
      case 'scandal': {
        if (!r.councilor) break;
        s.scandals.push({ councilor: r.councilor, at: r.at });
        s.councilors[r.councilor] = { faction: 'neutral', strength: 'weak', at: r.at, source: 'scandal', stale_reason: null,
                                      ...ctxOf(r) };
        break;
      }
      case 'membership': {
        const cur = s.membership[r.faction];
        // A liege's own count beats a townsperson's that came soon after (both exact; the liege is
        // the one asked on purpose, the town answer is a 30% side effect of a power question).
        if (cur && cur.from === 'liege' && r.from === 'town' && r.at - cur.at < FOLD_DEFAULTS.membership_fresh_ms) break;
        s.membership[r.faction] = { bucket: r.bucket, at: r.at, from: r.from ?? null, ...ctxOf(r) };
        break;
      }
      case 'rumour_filler': s.fillers++; break;
      case 'token_rumour':
        s.tokenRumours.push({ token: r.token, seat: r.seat ?? seatOfToken(r.token), place: r.place, source: r.source,
                              wrong_chance: r.wrong_chance ?? TOKEN_LOCATION_WRONG_CHANCE, at: r.at, ...ctxOf(r) });
        if (s.tokenRumours.length > TOKEN_RUMOURS_KEPT) s.tokenRumours.shift();
        if (r.source === 'liege') s.tokenAnswers.push({ at: r.at, kind: 'location', faction: liegeOf(r.npc), by: by(r) });
        break;
      case 'token_none': s.tokenAnswers.push({ at: r.at, kind: 'none', faction: r.faction ?? liegeOf(r.npc), by: by(r) }); break;
      case 'refused': if (r.reason === 'token_secret') s.tokenAnswers.push({ at: r.at, kind: 'refused', faction: r.faction ?? liegeOf(r.npc), by: by(r) }); break;
      case 'ask': s.askRows.push({ ask_id: r.ask_id, word: r.word, npc: r.npc, room: r.room, kind: r.kind, at: r.at, by: by(r) });
        if (s.askRows.length > ASK_RESULTS_KEPT) s.askRows.shift(); break;
      case 'ask_result':
        s.askResults.push({ ask_id: r.ask_id, outcome: r.outcome, at: r.at, room: r.room ?? null, npc: r.npc ?? null,
                            word: r.word ?? null, by: by(r), latency_ms: r.latency_ms ?? null, text: r.text ?? null });
        if (s.askResults.length > ASK_RESULTS_KEPT) s.askResults.shift();
        break;
      case 'bonus': {
        const who = by(r); if (!who) break;
        const b = (s.bonuses[who] ??= {});
        const k = (b[r.kind] ??= { up: 0, down: 0, last: null, last_at: null });
        k[r.up ? 'up' : 'down']++; k.last = r.up ? 'up' : 'down'; k.last_at = r.at;
        break;
      }
      case 'rank': {
        const who = by(r); if (!who) break;
        s.ranks[who] = { title: r.title, army: r.army ?? null, min: r.min ?? null, max: r.max ?? null, at: r.at };
        break;
      }
    }
  }
  return s;
}

/** The majority band of a list of votes, ties to the newest. */
function majority(votes) {
  const n = new Map();
  for (const v of votes) n.set(v.band, (n.get(v.band) ?? 0) + 1);
  let best = null, bestN = 0;
  for (const v of [...votes].reverse()) { const k = n.get(v.band); if (k > bestN) { best = v.band; bestN = k; } }
  return { band: best, agree: bestN };
}

/** Derive the time-dependent views. Never mutates `s`. */
export function finishFold(s, { now = Date.now(), fresh = {} } = {}) {
  const f = { ...FOLD_DEFAULTS, ...fresh };
  const power = {};
  for (const fac of FACTIONS) {
    const all = s.votes?.[fac] ?? [];
    const since = Math.max(s.epoch ?? 0, now - f.power_fresh_ms);
    const current = all.filter(v => v.at > since && v.at >= (s.epoch ?? 0));
    const m = majority(current);
    power[fac] = {
      votes: all.slice(-12), current: current.length, majority: m.band, agree: m.agree, n: current.length,
      newest_at: all.at(-1)?.at ?? null, newest: all.at(-1) ?? null,
      // Votes exist but none is current: the band moved (a shift) or they aged out.
      stale: all.length > 0 && current.length === 0,
      stale_reason: all.length > 0 && current.length === 0
        ? (s.epoch && all.at(-1).at < s.epoch ? 'a power shift was heard after the last rumour' : 'older than the freshness limit')
        : null,
      enough: current.length >= f.power_votes,
    };
  }
  const councilors = {};
  for (const [name, c] of Object.entries(s.councilors ?? {})) {
    const old = now - c.at > f.councilor_fresh_ms;
    councilors[name] = { ...c, stale_reason: c.stale_reason ?? (old ? 'older than the freshness limit' : null) };
  }
  const membership = {};
  for (const [fac, m] of Object.entries(s.membership ?? {}))
    membership[fac] = { ...m, M: membershipFactor(m.bucket), stale: now - m.at > f.membership_fresh_ms };
  const day = (s.askResults ?? []).filter(a => now - a.at <= 24 * 3_600_000);
  const by_outcome = {}, by_room = {};
  for (const a of day) {
    by_outcome[a.outcome] = (by_outcome[a.outcome] ?? 0) + 1;
    const k = a.room ?? '?';
    (by_room[k] ??= {})[a.outcome] = (by_room[k][a.outcome] ?? 0) + 1;
  }
  const asks = { day: day.length, by_outcome, by_room, last_at: (s.askResults ?? []).at(-1)?.at ?? null,
                 last: (s.askResults ?? []).at(-1) ?? null,
                 unparsed: (s.askResults ?? []).filter(a => a.outcome === 'unparsed' && a.text).slice(-10).reverse() };
  const { _utt, ...rest } = s;
  return { ...rest, power, councilors, membership, asks, fresh: f };
}

/** Fold the log into the latest known state. Later sightings win. */
export function foldIntel(rows, opts = {}) {
  return finishFold(foldRows(emptyFold(), rows), opts);
}

// ------------------------------------------------------------------ reading the log incrementally
//
// THE LOG IS 11 MB AND GROWING (87,503 rows on prod by 2026-12-24, 55k of them bonus hints), and the
// broker serves /faction from it while each of ~24 keepers wants the asked-for rows to decide what is
// still worth asking. Re-reading it whole per request is how a broker stalls (the lesson of the
// ledger readers, 9e335dac). So: remember where the read stopped, read only what was appended, and
// JSON-parse only lines that hold one of the wanted `"type":"…"` needles. The place kept is always
// just after a newline, so a half-written last line is read again whole next time. A file that got
// SHORTER, or whose identity changed, is read again from the start.
export class IntelTail {
  constructor({ file = INTEL_FILE, types = null, server = null, chunkBytes = 4 << 20 } = {}) {
    this.file = resolve(file); this.server = server; this.chunkBytes = chunkBytes;
    this.needles = types ? types.map(t => Buffer.from(`"type":"${t}"`)) : null;
    this.reset();
  }
  reset() { this.state = emptyFold(); this.pos = 0; this.id = null; this.stats = { bytes: 0, parsed: 0, restarts: 0, rows: 0 }; }

  /** Read whatever was appended since last time into the accumulated state; returns that state. */
  read() {
    let fd;
    try { fd = openSync(this.file, 'r'); } catch { if (this.pos) this.reset(); return this.state; }
    try {
      const st = fstatSync(fd), id = `${st.dev}:${st.ino}:${st.birthtimeMs}`;
      if ((this.id && this.id !== id) || st.size < this.pos) { this.reset(); this.stats.restarts++; }
      this.id = id;
      let carry = Buffer.alloc(0);
      while (this.pos + carry.length < st.size) {
        const want = Math.min(this.chunkBytes, st.size - this.pos - carry.length);
        const buf = Buffer.allocUnsafe(carry.length + want);
        carry.copy(buf);
        const n = readSync(fd, buf, carry.length, want, this.pos + carry.length);
        if (!n) break;
        this.stats.bytes += n;
        const have = buf.subarray(0, carry.length + n), cut = have.lastIndexOf(10) + 1;
        if (cut) { this.#lines(have.subarray(0, cut)); this.pos += cut; carry = Buffer.from(have.subarray(cut)); }
        else carry = Buffer.from(have);
      }
    } finally { closeSync(fd); }
    return this.state;
  }

  #lines(buf) {
    const rows = [];
    let from = 0;
    while (from < buf.length) {
      const nl = buf.indexOf(10, from), end = nl === -1 ? buf.length : nl;
      const line = buf.subarray(from, end);
      from = end + 1;
      if (line.length < 2) continue;
      if (this.needles && !this.needles.some(n => line.includes(n))) continue;
      this.stats.parsed++;
      let r; try { r = JSON.parse(line.toString('utf8')); } catch { continue; }
      if (this.server && r.server && r.server !== this.server) continue;
      rows.push(r);
    }
    this.stats.rows += rows.length;
    foldRows(this.state, rows);
  }

  /** The derived view, as foldIntel would give it for the rows read so far. */
  snapshot(opts = {}) { return finishFold(this.read(), opts); }
}

// ------------------------------------------------------------------ the estimate

/** parlia.kod FigurePowerFromCount, with the balance taken from the total. */
export function powerBand(points, total = 2 * GAME_POINTS, neutral = false) {
  const balance = Math.floor(total * (neutral ? 100 - 3 * BALANCE_FACTOR : BALANCE_FACTOR) / 100);
  if (!balance) return 3;
  if (points >= 2 * balance) return 5;
  if (points >= Math.floor(3 * balance / 2)) return 4;
  if (points >= balance) return 3;
  if (points >= Math.floor(balance / 2)) return 2;
  return 1;
}

/** parlia.kod CalcFactionBonus: the power half, as a percent of the base (-10..150). */
export function powerContribution(points, total = 2 * GAME_POINTS, neutral = false) {
  const balance = Math.floor(total * (neutral ? 100 - 3 * BALANCE_FACTOR : BALANCE_FACTOR) / 100);
  if (!balance) return 100;
  const p = points <= balance ? Math.floor(110 * points / balance) - 10
                              : 100 + Math.floor(50 * (points - balance) / balance);
  return Math.max(-10, Math.min(150, p));
}

/**
 * Each faction's points as a RANGE: low counts only what was seen, high also hands it every
 * flag and councilor nobody has reported. A rumour, when heard, is the server's own band and
 * is shown beside the estimate rather than blended into it.
 */
export function estimatePower(state, { flagCount = FLAG_COUNT } = {}) {
  const flags = Object.values(state.flags);
  const seenFlags = Math.min(flagCount, flags.length);
  const unseenFlags = flagCount - seenFlags;
  const cons = Object.values(state.councilors);
  const unseenCons = COUNCILORS.length - cons.length;
  const out = {};
  for (const f of FACTIONS) {
    const fl = flags.filter(x => x.holder === f).length;
    const co = cons.filter(x => x.faction === f).length;
    const territory = [fl, fl + unseenFlags].map(n => Math.floor(n * GAME_POINTS / flagCount));
    const tokens = [co, co + unseenCons].map(n => Math.floor(n * GAME_POINTS / COUNCILORS.length));
    const points = [territory[0] + tokens[0], territory[1] + tokens[1]];
    const neutral = f === 'neutral';
    out[f] = {
      flags: fl, councilors: co, territory, tokens, points,
      band: points.map(p => powerBand(p, 2 * GAME_POINTS, neutral)),
      contribution: points.map(p => powerContribution(p, 2 * GAME_POINTS, neutral)),
      rumour: state.rumours[f] ?? null,
    };
  }
  return { factions: out, seen_flags: seenFlags, unseen_flags: unseenFlags,
           seen_councilors: cons.length, unseen_councilors: unseenCons };
}

// ------------------------------------------------------------------ what a member gets

// parlia.kod "Effects Part". base = what CalcFactionBonus scales (100% at the balance point,
// 150% at most); flat = what a NON-intriguing member gets instead (PFLAG_INTRIGUING needs the
// PK switch on AND 40 base max health or a level-5 spell, player.kod PlayerIsIntriguing);
// fixed = not power-scaled at all. `applies` says which factions get the kind and on what.
//
// REBELS GET NO SPELL POWER IN ANY SCHOOL. GetFactionSpellPowerBonus returns 0 for FACTION_REBEL
// before it looks at the school; this table said 'every school' until 2026-12-09, which made the
// /faction page credit every Jonas member with a spell bonus the server never pays.
// LEARN CHANCE is not the teacher's purchase roll: it is added to GetInitialChance (skill.kod /
// spell.kod), the gate ImproveAbility rolls on EVERY use before the improvement roll itself, so it
// speeds practice. Rebels get it on every ability that is not a Spell (iSchool = $): weapon
// proficiencies, slash/thrust, punch, brawling, parry, second wind, archery. Duke and Princess
// get it only on their three schools' spells, never on a skill.
export const BENEFITS = Object.freeze([
  { kind: 'spell', label: 'spell power', unit: '', base: 10, flat: 3,
    applies: { duke: 'Qor, Riija, Kraanan spells', princess: "Shal'ille, Faren, Jala spells", neutral: 'every school' } },
  { kind: 'learn', label: 'learn chance', unit: '', base: 10, flat: 2,
    applies: { duke: 'Qor, Riija, Kraanan spells', princess: "Shal'ille, Faren, Jala spells", rebel: 'every skill (weapons, fists, parry, archery), no spell', neutral: 'everything' } },
  { kind: 'hit', label: 'to-hit', unit: '', base: 100, flat: 50,
    applies: { rebel: 'every attack', neutral: 'every attack' } },
  { kind: 'defense', label: 'defense', unit: '', base: 200, flat: 50,
    applies: { princess: 'always', neutral: 'always' } },
  { kind: 'regen', label: 'regen', unit: ' ms faster', base: 700, flat: 200,
    applies: { princess: 'mana only', rebel: 'health only', neutral: 'health and mana' } },
  { kind: 'vigor', label: 'vigor use', unit: '% less', base: 30, flat: 5,
    applies: { duke: 'always', neutral: 'always' } },
  { kind: 'price', label: 'shop prices', unit: '% better', fixed: 5, applies: { princess: 'buying and selling' } },
  { kind: 'damage', label: 'damage', unit: ' extra', fixed: 2, applies: { rebel: 'every hit' } },
  { kind: 'murderer', label: 'murderer may shop', fixed: null, applies: { duke: 'lawful merchants serve a murderer' } },
]);

/**
 * What one benefit is worth to a member of `faction`, given a power contribution percent
 * (-10..150) and a membership percent (25..100, unknown to us — the server counts members
 * itself). Returns null when the faction gets nothing of this kind.
 */
export function benefitValue(b, faction, { contribution = 100, members = 100, intriguing = true } = {}) {
  if (!b.applies[faction]) return null;
  if (b.base == null) return { value: b.fixed, max: b.fixed, fixed: true };
  if (!intriguing) return { value: b.flat, max: b.flat, flat: true };
  let v = contribution > 0 ? Math.floor(b.base * contribution * members / 10000)
                           : Math.floor(b.base * contribution / 100);
  let max = Math.floor(b.base * 150 / 100);
  if (faction === 'neutral') { v = Math.max(0, Math.floor(v / 4)); max = Math.floor(max / 4); }
  return { value: v, max };
}

// ------------------------------------------------------------------ what the court's answers imply
//
// A power band is a RANGE of raw points, a membership bucket is a RANGE of the membership factor,
// and the bonus a member gets is base × A × M / 10000 (parlia.kod CalcFactionBonus, :998-1074). So
// every answer heard narrows a range, and the board prints ranges rather than pretending to a number.

// The source defaults on a server where nobody has touched the faction game (territry.kod:131-141,
// 284-366; flag.kod:81): each liege holds its city and three capture points, everything else is
// Neutral. Shown on the board as a PRIOR, labelled as such, never as an observation.
export const LAZY_DEFAULT_FLAGS = Object.freeze({ duke: 4, princess: 4, rebel: 4, neutral: 24 });
export const COUNCILOR_POINTS = GAME_POINTS / COUNCILORS.length;   // 200: one seat of the token game
export const FLAG_POINTS = GAME_POINTS / FLAG_COUNT;               // ~27.8: one flagpole of the territory game

/**
 * The raw points a power band means, out of `total` (FigurePowerFromCount, parlia.kod:481-519).
 * RedoPower never passes bNeutral (and the neutral test reads the karma constant), so every faction's
 * balance is total × 25%: band 5 ≥ 2b, 4 ≥ 1.5b, 3 ≥ b, 2 ≥ b/2, 1 below.
 */
export function bandPoints(band, total = 2 * GAME_POINTS) {
  const b = Math.floor(total * BALANCE_FACTOR / 100);
  switch (Number(band)) {
    case 5: return [2 * b, total];
    case 4: return [Math.floor(3 * b / 2), 2 * b - 1];
    case 3: return [b, Math.floor(3 * b / 2) - 1];
    case 2: return [Math.floor(b / 2), b - 1];
    case 1: return [0, Math.floor(b / 2) - 1];
    default: return null;
  }
}

/**
 * The membership factor M (percent, 25..100) a bucket means. CalcFactionBonus: M = 100 when
 * n ≤ b, otherwise 150 − 50n/b bounded 25..100, with b = intriguers × 25%. `tiny` (b < 3, fewer
 * than 12 intriguers on the server) means no penalty at all, whatever the bucket says.
 */
export function membershipFactor(bucket, { tiny = false } = {}) {
  if (tiny) return [100, 100];
  switch (Number(bucket)) {
    case 1: case 2: return [100, 100];
    case 3: return [50, 100];
    case 4: return [25, 50];
    case 5: return [25, 25];
    default: return null;
  }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Per faction: what the answers heard so far imply. `state` is a FINISHED fold (finishFold or
 * foldIntel), `est` is estimatePower(state). The server's own band, when a current majority exists,
 * outranks the arithmetic; the two are intersected, and a disagreement is reported, not hidden.
 */
export function inferStandings(state, est = estimatePower(state), { now = Date.now() } = {}) {
  const census = COUNCILORS.every(c => state.councilors?.[c] && !state.councilors[c].stale_reason);
  const out = {};
  for (const f of FACTIONS) {
    const pw = state.power?.[f] ?? null;
    const e = est.factions[f];
    const band = pw?.majority ?? null;
    const bandRange = band ? bandPoints(band) : null;
    let points = e.points, conflict = false;
    if (bandRange) {
      const lo = Math.max(bandRange[0], e.points[0]), hi = Math.min(bandRange[1], e.points[1]);
      if (lo <= hi) points = [lo, hi]; else { points = bandRange; conflict = true; }
    }
    const seats = census ? COUNCILORS.filter(c => state.councilors[c].faction === f).length : null;
    const council = census ? [seats * COUNCILOR_POINTS, seats * COUNCILOR_POINTS] : e.tokens;
    const flags = [clamp(Math.floor((points[0] - council[1]) / FLAG_POINTS), 0, FLAG_COUNT),
                   clamp(Math.ceil((points[1] - council[0]) / FLAG_POINTS), 0, FLAG_COUNT)];
    const neutral = f === 'neutral';
    const A = [powerContribution(points[0], 2 * GAME_POINTS, neutral), powerContribution(points[1], 2 * GAME_POINTS, neutral)];
    const mem = state.membership?.[f] ?? null;
    const M = mem ? membershipFactor(mem.bucket) : [25, 100];
    const benefits = BENEFITS.map(b => {
      const lo = benefitValue(b, f, { contribution: A[0], members: M[0] });
      if (!lo) return null;
      const hi = benefitValue(b, f, { contribution: A[1], members: M[1] });
      return { kind: b.kind, label: b.label, unit: b.unit, on: b.applies[f], low: lo.value, high: hi.value, max: lo.max,
               fixed: !!lo.fixed };
    }).filter(Boolean);
    out[f] = {
      band, band_phrase: band ? RUMOUR_BANDS.find(([, n]) => n === band)?.[0] ?? null : null,
      votes: pw, points, band_points: bandRange, estimate_points: e.points, conflict,
      council_points: council, census, seats, flags_implied: flags, prior_flags: LAZY_DEFAULT_FLAGS[f],
      A, M, members_known: !!mem, membership: mem, benefits,
      never_rumoured: neutral,     // parlia.kod: the &towns 'court' entries are commented out (library.kod:1295-1299)
    };
  }
  return { factions: out, census, at: now };
}
