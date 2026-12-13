#!/usr/bin/env node
// EACH CHARACTER'S BASE (RAW) INTELLECT — the number the learn gate actually reads.
//
//   node tools/m59-base-intellect.mjs                      every character on record
//   node tools/m59-base-intellect.mjs <character>          one, with its evidence (name first)
//   node tools/m59-base-intellect.mjs <character> --refused <threshold> [--ability <a>] [--have <n>]
//   node tools/m59-base-intellect.mjs <character> --learned <threshold> [--ability <a>] [--have <n>]
//
// WHY THIS EXISTS. PlayerCanLearn prices the next level with GetRawIntellect (player.kod:10839),
// which is `bound(piIntellect,1,50)` (player.kod:6404) — the creation stat, written exactly once
// (player.kod:2092) and never again. The status bar and every packet the client receives carry
// GetIntellect (player.kod:6374), piIntellect + piIntellectMod, and EVERYTHING that changes
// intellect after creation writes the mod through AddIntellect (player.kod:9889):
//
//   Princess army shield   +3 at ranks 3-6, +5 at 7-10           prinshld.kod UpdateRankPowers
//   Amulet of the Three    + up to ~10, hunger/karma driven       necroam.kod
//   Sword of the Hunt      -2 to -5                               huntsw.kod
//   "intellect effect"     a quest boon, either sign, temporary   intboon.kod, questnode.kod:1273
//   dementia / disease     a loss                                 dementia.kod, cdisease.kod
//   quest STATISTIC prize  a PERMANENT gain, and nothing shows it questnode.kod:1203
//
// No packet carries piIntellect (the only message that prints it, player_Debug_playercanlearn,
// goes to a DM scryer), so the displayed number minus what we can see is an ESTIMATE, and the
// last row is why it cannot be more than that: Lew (displayed 15, no visible modifier) was
// computed at have 221 vs need 220 for bramble wall and refused on 2026-12-13 — at raw 14 the
// need is 223. So the estimate carries an allowance for what cannot be seen, and the teacher's
// answers narrow it to the truth:
//
//   offered and learned at threshold T (intellectToLearn, compendium/tools/learn.mjs) -> raw >= T
//   not offered at threshold T, when the arithmetic decided                           -> raw <  T
//
// m59-learn-run.mjs records both, when the broker hands it the threshold. The book is runtime
// state, one file per CHARACTER (an agent name is a reassigned slot), gitignored:
// substrate/base-intellect/<character>.json.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));
export const BASE_INTELLECT_DIR = process.env.M59_BASE_INTELLECT_DIR || here('../substrate/base-intellect');

/** Invisible permanent gains (a quest statistic prize) are allowed for until evidence says otherwise.
 *  Two points: Lew's refusal needed one; a second is ~2.8 points of need, cheap insurance. */
export const UNSEEN_ALLOWANCE = 2;
const MAX_EVIDENCE = 40;
const RAW_MIN = 1, RAW_MAX = 50;   // bound(piIntellect,1,50), and the creation screen's own range

const nameOf = e => String(typeof e === 'string' ? e : e?.name ?? '');

/** What we can SEE adding to or taking from displayed intellect: {min, max, sources}, where the
 *  true visible bonus lies in [min, max]. `princessRank` null = unknown rank (0..5). */
export function visibleIntellectModifiers({ equipment = [], enchantments = [], princessRank = null } = {}) {
  let min = 0, max = 0;
  const sources = [];
  const worn = (Array.isArray(equipment) ? equipment : []).map(nameOf);
  const add = (source, lo, hi) => { min += lo; max += hi; sources.push({ source, min: lo, max: hi }); };
  if (worn.some(n => /shield of the princess/i.test(n))) {
    // A rank may be a number or the shield-ranker's {min, max} (a title names a band of ranks).
    const bonus = r => r <= 2 ? 0 : r <= 6 ? 3 : 5;
    const rmin = Number(princessRank?.min ?? princessRank), rmax = Number(princessRank?.max ?? princessRank);
    if (princessRank == null || !Number.isFinite(rmin) || !Number.isFinite(rmax)) add('Princess shield, rank unknown', 0, 5);
    else add(`Princess shield, rank ${rmin === rmax ? rmin : `${rmin}-${rmax}`}`, bonus(rmin), bonus(rmax));
  }
  if (worn.some(n => /amulet of the three/i.test(n))) add('Amulet of the Three', 0, 10);
  if (worn.some(n => /sword of the hunt/i.test(n))) add('Sword of the Hunt', -6, -2);
  const ench = (Array.isArray(enchantments) ? enchantments : []).map(nameOf);
  if (ench.some(n => /^intellect effect$/i.test(n.trim()))) add('intellect effect (boon)', -10, 10);
  if (ench.some(n => /^dementia$/i.test(n.trim()))) add('dementia', -10, 0);
  return { min, max, sources };
}

/** A fresh, empty record. lo/hi are what the evidence proves; null = unbounded on that side. */
export function emptyRecord(character) {
  return { character, version: 1, base: null, lo: null, hi: null, evidence: [], observed: null };
}

/** Fold one teacher answer into a record (pure). `threshold` is intellectToLearn's: the least raw
 *  intellect at which it would be offered. learned -> lo; refused -> hi. Evidence that contradicts
 *  the other bound wins (it is newer) and the old bound is dropped, with a note. */
export function applyEvidence(record, { outcome, threshold, ability = null, have = null, at = Date.now() } = {}) {
  const r = { ...emptyRecord(record?.character ?? null), ...(record ?? {}) };
  const t = Number(threshold);
  if (!Number.isInteger(t) || t < RAW_MIN || t > RAW_MAX || !['learned', 'refused'].includes(outcome)) return r;
  const ev = { at, outcome, ability, have, threshold: t };
  if (outcome === 'learned') {
    ev.implies = `raw >= ${t}`;
    r.lo = Math.max(r.lo ?? RAW_MIN, t);
    if (r.hi != null && r.hi < r.lo) { ev.contradicted = `dropped hi ${r.hi}`; r.hi = null; }
  } else {
    ev.implies = `raw <= ${t - 1}`;
    r.hi = Math.min(r.hi ?? RAW_MAX, t - 1);
    if (r.lo != null && r.lo > r.hi) { ev.contradicted = `dropped lo ${r.lo}`; r.lo = null; }
  }
  r.base = r.lo != null && r.lo === r.hi ? r.lo : null;
  r.evidence = [...(r.evidence ?? []), ev].slice(-MAX_EVIDENCE);
  return r;
}

/**
 * THE INTELLECT TO PRICE LEARNING WITH. Pure.
 *   shown       displayed intellect (GetIntellect)
 *   modifiers   visibleIntellectModifiers(...)
 *   record      the character's book (or null)
 * Returns { intellect, high, low, certain, basis, shown, note }. `intellect` is `low`: readiness is
 * claimed only when it holds for every base intellect still possible. `high` is the optimistic end,
 * so a caller can say "ready only if base is high".
 */
export function resolveBaseIntellect({ shown, modifiers = { min: 0, max: 0, sources: [] }, record = null,
                                       allowance = UNSEEN_ALLOWANCE } = {}) {
  const s = Number(shown);
  const clamp = x => Math.max(RAW_MIN, Math.min(RAW_MAX, x));
  const lo = record?.lo ?? null, hi = record?.hi ?? null;
  const hasEvidence = lo != null || hi != null;
  if (lo != null && lo === hi)
    return { intellect: lo, high: lo, low: lo, certain: true, basis: 'confirmed', shown: Number.isFinite(s) ? s : null,
             note: `base intellect ${lo}, confirmed by the teacher's answers` };
  if (!Number.isFinite(s) || s <= 0) {
    // Unread display: only evidence can speak, and a missing lower bound is the floor.
    const low = lo ?? null, high = hi ?? null;
    return { intellect: low ?? 0, high, low, certain: false, basis: hasEvidence ? 'evidence-only' : 'unknown', shown: null,
             note: 'displayed intellect unread' + (hasEvidence ? '; using the recorded lower bound' : '; pricing at 0') };
  }
  let high = clamp(s - modifiers.min);
  let low = clamp(s - modifiers.max - allowance);
  if (lo != null) { low = Math.max(low, lo); high = Math.max(high, lo); }
  if (hi != null) { high = Math.min(high, hi); low = Math.min(low, hi); }
  const seen = (modifiers.sources ?? []).map(x => x.source).join(', ');
  const why = [`displayed ${s}`, seen ? `less ${seen}` : 'no visible modifier',
               `less up to ${allowance} unseen`].join(', ');
  return {
    intellect: low, high, low, certain: low === high,
    basis: hasEvidence ? 'calibrated' : 'derived', shown: s,
    note: low === high ? `base intellect ${low} (${why})`
      : `base intellect unconfirmed: ${low}-${high} (${why}${hasEvidence ? `; evidence ${lo ?? '?'}..${hi ?? '?'}` : ''}); ` +
        `readiness is priced at ${low}`,
  };
}

// ---- the book -----------------------------------------------------------------------------------

const fileName = character => `${String(character).replace(/[^A-Za-z0-9 _'-]/g, '_')}.json`;

export function loadRecord(character, dir = BASE_INTELLECT_DIR) {
  if (!character) return null;
  try { return { ...emptyRecord(character), ...JSON.parse(readFileSync(join(dir, fileName(character)), 'utf8')) }; }
  catch { return null; }
}

export function saveRecord(record, dir = BASE_INTELLECT_DIR) {
  if (!record?.character) throw new Error('a base-intellect record needs a character');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, fileName(record.character));
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(record, null, 1) + '\n');
  renameSync(tmp, path);
  return path;
}

/** Load, fold one answer in, save. Returns the new record. */
export function recordEvidence(character, evidence, dir = BASE_INTELLECT_DIR) {
  const next = applyEvidence(loadRecord(character, dir) ?? emptyRecord(character), evidence);
  saveRecord(next, dir);
  return next;
}

/** Note what was last seen (display and visible modifiers), only when it changed. Never throws. */
export function noteObservation(character, { shown, modifiers }, dir = BASE_INTELLECT_DIR) {
  try {
    if (!character || !Number.isFinite(Number(shown))) return null;
    const rec = loadRecord(character, dir) ?? emptyRecord(character);
    const obs = { shown: Number(shown), visible_min: modifiers?.min ?? 0, visible_max: modifiers?.max ?? 0,
                  sources: (modifiers?.sources ?? []).map(x => x.source) };
    const prev = rec.observed ?? {};
    if (prev.shown === obs.shown && prev.visible_min === obs.visible_min && prev.visible_max === obs.visible_max) return rec;
    rec.observed = { ...obs, at: Date.now() };
    saveRecord(rec, dir);
    return rec;
  } catch { return null; }
}

export function listRecords(dir = BASE_INTELLECT_DIR) {
  let files = [];
  try { files = readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  return files.map(f => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } })
    .filter(Boolean).sort((a, b) => String(a.character).localeCompare(String(b.character)));
}

// ---- CLI ----------------------------------------------------------------------------------------

function cli(argv) {
  const flag = n => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
  const who = argv[0] && !argv[0].startsWith('--') ? argv[0] : null;
  const outcome = flag('refused') != null ? 'refused' : flag('learned') != null ? 'learned' : null;
  if (who && outcome) {
    const threshold = Number(flag(outcome));
    const have = flag('have') != null ? Number(flag('have')) : null;
    const r = recordEvidence(who, { outcome, threshold, ability: flag('ability'), have });
    console.log(`${who}: ${outcome} at threshold ${threshold} -> lo ${r.lo ?? '?'} hi ${r.hi ?? '?'}` +
                (r.base != null ? ` (base ${r.base})` : ''));
    return 0;
  }
  const rows = who ? [loadRecord(who)].filter(Boolean) : listRecords();
  if (!rows.length) { console.log(who ? `${who}: nothing on record` : 'no base-intellect records'); return 0; }
  for (const r of rows) {
    console.log(`${String(r.character).padEnd(14)} base ${String(r.base ?? '?').padStart(2)}  ` +
                `range ${r.lo ?? '?'}..${r.hi ?? '?'}  shown ${r.observed?.shown ?? '?'}` +
                (r.observed?.sources?.length ? ` (${r.observed.sources.join(', ')})` : ''));
    if (who) for (const e of r.evidence ?? [])
      console.log(`   ${new Date(e.at).toISOString().slice(0, 19)} ${e.outcome} ${e.ability ?? ''} ` +
                  `have ${e.have ?? '?'} threshold ${e.threshold}: ${e.implies}${e.contradicted ? ` (${e.contradicted})` : ''}`);
  }
  return 0;
}

if (resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1] ?? '')) process.exitCode = cli(process.argv.slice(2));
