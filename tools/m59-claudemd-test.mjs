#!/usr/bin/env node
// CLAUDE.MD STAYS INSIDE ITS BUDGET, AND A RULE ALWAYS SAYS WHEN IT LOADS — offline, no socket, no roster.
//
//   node tools/m59-claudemd-test.mjs
//
// WHAT THIS PINS. The checker in m59-claudemd.mjs, on fixture repositories built in a temp
// directory, and then once on this repository as it stands. The fixture cases are the ways the
// structure fails SILENTLY: a rule whose frontmatter does not parse is loaded on every turn by
// Claude Code (the bloat comes back under another name, and nothing says so); a rule whose globs
// match nothing never loads (the lesson is written down and never seen); a link that moved with
// its text now points one directory too deep. Each of those reads as fine until it is too late.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, rulePaths, slug, tableRows, brokenLinks,
         ROOT_MAX_LINES, ROOT_MAX_BYTES, ROW_MAX } from './m59-claudemd.mjs';

let pass = 0, fail = 0;
const ok = (what, cond, extra) => {
  if (cond) { pass++; console.log(`  ok   ${what}`); }
  else { fail++; console.log(`  FAIL ${what}${extra ? '  — ' + extra : ''}`); }
};

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'claudemd-'));
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}
const rule = (paths, body = '# r\n') => `---\npaths:\n${paths.map(p => `  - "${p}"\n`).join('')}---\n${body}`;
const TRACKED = ['CLAUDE.md', 'tools/a.mjs', 'tools/autopilot/x.mjs', 'docs/d.md'];

console.log('\nFRONTMATTER: when does a rule load?');
{
  ok('a block list parses', JSON.stringify(rulePaths(rule(['tools/a.mjs', 'docs/**']))) === '["tools/a.mjs","docs/**"]');
  ok('an inline list parses', JSON.stringify(rulePaths('---\npaths: "a/*.mjs", b/**\n---\nx')) === '["a/*.mjs","b/**"]');
  ok('no frontmatter is null (= loads always)', rulePaths('# just a heading\n') === null);
  ok('frontmatter without paths is null', rulePaths('---\ntitle: x\n---\n') === null);
  ok('an empty paths list is null', rulePaths('---\npaths:\n---\n') === null);
}

console.log('\nSLUGS AND ROWS');
{
  ok('a heading slug drops punctuation and keeps hyphens', slug('The swing clock — a swing a second') === 'the-swing-clock--a-swing-a-second');
  ok('backticks and parentheses vanish', slug('Make space (`make_space`, sale_plan)') === 'make-space-make_space-sale_plan');
  ok('the separator row is not a row', tableRows('| a | b |\n|---|---|\n| c | d |\n').length === 2);
}

console.log('\nTHE BUDGET');
{
  const lean = fixture({ 'CLAUDE.md': '# x\n\n| about | read |\n|---|---|\n| a | [d](docs/d.md) |\n', 'docs/d.md': '# D\n' });
  ok('a lean root with a good link passes', check(lean, { tracked: TRACKED }).problems.length === 0,
     JSON.stringify(check(lean, { tracked: TRACKED }).problems));
  const long = fixture({ 'CLAUDE.md': 'x\n'.repeat(ROOT_MAX_LINES + 1) });
  ok('one line over the line budget is refused', check(long, { tracked: TRACKED }).problems.some(p => /line budget/.test(p)));
  const fat = fixture({ 'CLAUDE.md': ('y'.repeat(99) + '\n').repeat(Math.ceil(ROOT_MAX_BYTES / 100) + 1).slice(0, ROOT_MAX_BYTES + 1) });
  ok('one byte over the byte budget is refused', check(fat, { tracked: TRACKED }).problems.some(p => /byte budget/.test(p)));
  const row = fixture({ 'CLAUDE.md': `| ${'z'.repeat(ROW_MAX)} | x |\n` });
  ok('a routing row over ROW_MAX is refused — rows fattened to 600 characters', check(row, { tracked: TRACKED }).problems.some(p => /table row/.test(p)));
  for (const d of [lean, long, fat, row]) rmSync(d, { recursive: true, force: true });
}

console.log('\nLINKS');
{
  const d = fixture({ 'docs/d.md': '# Real heading\n', '.claude/rules/r.md': '' });
  ok('a missing file is reported', brokenLinks('[x](docs/nope.md)', 'CLAUDE.md', d).length === 1);
  ok('a missing anchor is reported', brokenLinks('[x](docs/d.md#fake)', 'CLAUDE.md', d).length === 1);
  ok('a real anchor passes', brokenLinks('[x](docs/d.md#real-heading)', 'CLAUDE.md', d).length === 0);
  ok('a link inside a rule resolves from the rule\'s directory',
     brokenLinks('[x](../../docs/d.md)', '.claude/rules/r.md', d).length === 0);
  ok('...so the root-relative spelling that moved with the text is caught',
     brokenLinks('[x](docs/d.md)', '.claude/rules/r.md', d).length === 1);
  ok('links inside a fenced block are ignored', brokenLinks('```\n[x](nope.md)\n```', 'CLAUDE.md', d).length === 0);
  ok('web links are not checked', brokenLinks('[x](https://example.com/a)', 'CLAUDE.md', d).length === 0);
  rmSync(d, { recursive: true, force: true });
}

console.log('\nRULES: scoped, reachable, and not too big to load');
{
  const base = { 'CLAUDE.md': '# x\n', 'tools/a.mjs': '' };
  const unscoped = fixture({ ...base, '.claude/rules/r.md': '# no frontmatter\n' });
  ok('a rule with no paths is refused — it would load on every turn',
     check(unscoped, { tracked: TRACKED }).problems.some(p => /EVERY turn/.test(p)));
  const dead = fixture({ ...base, '.claude/rules/r.md': rule(['tools/gone-*.mjs']) });
  ok('a rule whose globs match no tracked file is refused — it can never load',
     check(dead, { tracked: TRACKED }).problems.some(p => /never load/.test(p)));
  const live = fixture({ ...base, '.claude/rules/r.md': rule(['tools/autopilot/**', 'tools/gone-*.mjs']) });
  const r = check(live, { tracked: TRACKED });
  ok('one live glob is enough to pass', r.problems.length === 0, JSON.stringify(r.problems));
  ok('...and the dead one is still named in the report', r.report.some(l => /matching nothing: tools\/gone-\*\.mjs/.test(l)));
  const big = fixture({ ...base, '.claude/rules/r.md': rule(['tools/a.mjs'], 'w'.repeat(31000)) });
  ok('a rule over RULE_MAX_BYTES is refused', check(big, { tracked: TRACKED }).problems.some(p => /split it/.test(p)));
  for (const x of [unscoped, dead, live, big]) rmSync(x, { recursive: true, force: true });
}

console.log('\nTHIS REPOSITORY, AS IT STANDS');
{
  const r = check();
  ok('CLAUDE.md and every .claude/rules file pass', r.problems.length === 0, r.problems.join(' | '));
}

console.log('');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
