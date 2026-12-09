#!/usr/bin/env node
// CLAUDE.MD IS LOADED ON EVERY TURN, SO IT IS HELD TO A BUDGET BY A CHECK, NOT BY A PARAGRAPH.
//
//   node tools/m59-claudemd.mjs            # --check: budget, row length, links, rule scoping
//   node tools/m59-claudemd.mjs --report   # the same, plus what each .claude/rules file loads on
//   node tools/m59-claudemd.mjs --staged   # pre-commit: checks only when a commit could break it
//   node tools/m59-claudemd.mjs --hook     # Claude Code PostToolUse: reads the hook JSON on stdin
//
// WHY. The root CLAUDE.md went 2,853 lines -> 506 (2026-08-20, moved verbatim into docs/) ->
// 1,261 lines and 99 KB by 2026-12-08: about 25k tokens in context on every turn of every
// session, six times Claude Code's documented target of 200 lines. Nothing was wrong with any
// one addition. The September growth was lessons appended at the root; the October-December
// growth was one routing-table row per feature, each row fattening (the longest reached 600
// characters). "Stop growing CLAUDE.md" was written down as a recommendation on 2026-09-05 and
// the file grew 58% afterwards — an instruction you have to remember is one you forget. This
// is the structural version. (m59-research sessions/2026-12-08-claude-md-bloat.md has the
// measurements.)
//
// WHERE A LESSON GOES INSTEAD. `.claude/rules/<topic>.md` with a `paths:` list: Claude Code
// loads a rule only when a file matching those globs is read or edited, so a trap about the
// keeper arrives exactly when somebody opens the keeper, and costs nothing otherwise. A rule
// WITHOUT `paths:` loads on every turn like CLAUDE.md itself, so it is refused here — it would
// be the same bloat under a different name. A rule whose globs match no tracked file can never
// load, so that is refused too.
//
// WHAT IS REFUSED. Root over ROOT_MAX_LINES or ROOT_MAX_BYTES; a routing-table row over
// ROW_MAX characters; a relative link (root or rules) to a file or #anchor that does not exist;
// a rule with no parseable `paths:`, with no glob matching a tracked file, or over
// RULE_MAX_BYTES (Claude Code truncates an on-demand file past 40,000 characters). Raising a
// budget is a one-line diff to this file, which is the point: it has to be done on purpose.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep, posix, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_MAX_LINES = 200;
export const ROOT_MAX_BYTES = 16384;
export const ROW_MAX = 200;
export const RULE_MAX_BYTES = 30000;

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// GitHub's heading slug: lower case, drop everything but letters, digits, spaces, _ and -,
// then each space becomes a hyphen (runs are not collapsed).
export function slug(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/ /g, '-');
}

// The `paths:` list from a rule's frontmatter: a block list of `- glob` lines or an inline
// comma list. null when there is no frontmatter or no usable list — which Claude Code treats as
// "load always", so the caller refuses it.
export function rulePaths(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  const i = lines.findIndex(l => /^paths\s*:/.test(l));
  if (i < 0) return null;
  const unq = s => s.trim().replace(/^["']|["']$/g, '');
  const inline = lines[i].replace(/^paths\s*:/, '').trim();
  let globs = [];
  if (inline) globs = inline.replace(/^\[|\]$/g, '').split(',').map(unq);
  else for (const l of lines.slice(i + 1)) {
    const b = /^\s+-\s+(.+)$/.exec(l);
    if (!b) break;
    globs.push(unq(b[1]));
  }
  globs = globs.filter(Boolean);
  return globs.length ? globs : null;
}

export function tableRows(text) {
  return text.split(/\r?\n/).filter(l => /^\|/.test(l) && !/^\|[\s|:-]+\|?\s*$/.test(l));
}

// Relative markdown links in `text` (a file at `fromRel`) whose target or #anchor is missing.
export function brokenLinks(text, fromRel, repo = REPO) {
  const bad = [];
  const inFences = text.replace(/```[\s\S]*?```/g, '');
  for (const m of inFences.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const [p, anchor] = target.split('#');
    const abs = resolve(repo, dirname(fromRel), p);
    if (!existsSync(abs)) { bad.push(`${fromRel}: link to missing ${target}`); continue; }
    if (anchor && p.endsWith('.md') && statSync(abs).isFile()) {
      const heads = readFileSync(abs, 'utf8').split(/\r?\n/)
        .filter(l => /^#{1,6}\s/.test(l)).map(l => slug(l.replace(/^#+/, '')));
      if (!heads.includes(anchor)) bad.push(`${fromRel}: anchor #${anchor} not found in ${p}`);
    }
  }
  return bad;
}

function trackedFiles(repo) {
  try {
    return execFileSync('git', ['-C', repo, 'ls-files'], { encoding: 'utf8', windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }).split('\n').filter(Boolean);
  } catch { return null; }
}

export function check(repo = REPO, { tracked = trackedFiles(repo) } = {}) {
  const problems = [], report = [];
  const rootPath = join(repo, 'CLAUDE.md');
  const root = readFileSync(rootPath, 'utf8');
  const bytes = Buffer.byteLength(root), lines = root.split(/\r?\n/).length - (root.endsWith('\n') ? 1 : 0);
  report.push(`CLAUDE.md: ${lines}/${ROOT_MAX_LINES} lines, ${bytes}/${ROOT_MAX_BYTES} bytes (~${Math.round(bytes / 4)} tokens, loaded on every turn)`);
  if (lines > ROOT_MAX_LINES) problems.push(`CLAUDE.md is ${lines} lines, over the ${ROOT_MAX_LINES}-line budget by ${lines - ROOT_MAX_LINES}`);
  if (bytes > ROOT_MAX_BYTES) problems.push(`CLAUDE.md is ${bytes} bytes, over the ${ROOT_MAX_BYTES}-byte budget by ${bytes - ROOT_MAX_BYTES}`);
  for (const r of tableRows(root))
    if (r.length > ROW_MAX) problems.push(`CLAUDE.md table row is ${r.length} characters (max ${ROW_MAX}) — put the detail in the doc it points at, or in docs/m59-where-things-are.md:\n      ${r.slice(0, 110)}...`);
  problems.push(...brokenLinks(root, 'CLAUDE.md', repo));

  const rulesDir = join(repo, '.claude', 'rules');
  const rules = existsSync(rulesDir) ? readdirSync(rulesDir).filter(f => f.endsWith('.md')).sort() : [];
  for (const f of rules) {
    const rel = posix.join('.claude/rules', f);
    const text = readFileSync(join(rulesDir, f), 'utf8');
    const size = Buffer.byteLength(text);
    const globs = rulePaths(text);
    if (!globs) { problems.push(`${rel} has no parseable \`paths:\` frontmatter, so Claude Code loads it on EVERY turn — scope it to the code it is about`); continue; }
    if (size > RULE_MAX_BYTES) problems.push(`${rel} is ${size} bytes (max ${RULE_MAX_BYTES}); split it by the code it is about`);
    let matched = 0;
    const dead = [];
    if (tracked) {
      for (const g of globs) {
        const n = tracked.filter(t => matchesGlob(t, g)).length;
        matched += n;
        if (!n) dead.push(g);
      }
      if (!matched) problems.push(`${rel}: no \`paths:\` glob matches a tracked file, so it can never load`);
    }
    problems.push(...brokenLinks(text, rel, repo));
    report.push(`${rel}: ${size} bytes, loads on ${tracked ? matched + ' tracked file(s)' : '(git unavailable)'}` +
                (dead.length ? `; globs matching nothing: ${dead.join(', ')}` : ''));
  }
  return { problems, report };
}

const ADVICE = `
WHERE A LESSON GOES, since it is not the root CLAUDE.md:
  * a repeated operational failure -> a FleetScript guarantee or a refusal in the tool, with a test
  * a trap in a piece of code      -> the .claude/rules/<topic>.md whose paths: cover that code
                                      (a new file with its own paths: if none does)
  * a subsystem's argument         -> its docs/ file; a new routing row -> docs/m59-where-things-are.md
The root changes only when something becomes true of every session. Budgets are constants at the
top of tools/m59-claudemd.mjs; raising one is a deliberate one-line diff.`;

function stagedIsRelevant(repo) {
  try {
    const out = execFileSync('git', ['-C', repo, 'diff', '--cached', '--name-status'],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').filter(Boolean).some(l => {
      const [status, ...paths] = l.split('\t');
      return /^[DR]/.test(status) || paths.some(p => p === 'CLAUDE.md' || p.startsWith('.claude/rules/'));
    });
  } catch { return true; }
}

function hookIsRelevant(stdin) {
  let p = '';
  try { p = JSON.parse(stdin)?.tool_input?.file_path ?? ''; } catch { return false; }
  const rel = relative(REPO, resolve(p)).split(sep).join('/');
  return rel === 'CLAUDE.md' || rel.startsWith('.claude/rules/');
}

function main() {
  const mode = process.argv[2] ?? '--check';
  if (mode === '--staged' && !stagedIsRelevant(REPO)) return 0;
  if (mode === '--hook') {
    let stdin = '';
    try { stdin = readFileSync(0, 'utf8'); } catch { return 0; }
    if (!hookIsRelevant(stdin)) return 0;
  }
  if (!['--check', '--report', '--staged', '--hook'].includes(mode)) {
    console.error(`unknown mode ${mode} — try --check, --report, --staged or --hook`);
    return 2;
  }
  const { problems, report } = check(REPO);
  if (mode === '--report' || (mode === '--check' && !problems.length)) console.log(report.join('\n'));
  if (!problems.length) return 0;
  const out = mode === '--hook' ? console.error : console.error;
  out(`\nCLAUDE.md / .claude/rules check: ${problems.length} problem(s)\n`);
  for (const p of problems) out(`  * ${p}`);
  out(ADVICE);
  if (mode === '--staged') out('\n(`git commit --no-verify` is not blocked, if you genuinely mean it.)');
  return mode === '--hook' ? 2 : 1;
}

if (resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1] ?? '')) process.exitCode = main();
