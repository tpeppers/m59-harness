#!/usr/bin/env node
// A WORKTREE IS REMOVED ONLY WHEN NOTHING IN IT EXISTS NOWHERE ELSE — offline, no socket, no roster.
//
//   node tools/m59-worktrees-test.mjs
//
// WHAT THIS PINS. m59-worktrees.mjs deletes directories, and a worktree holds things git never
// sees: an untracked file, a gitignored roster (the only record of its passwords), a run's ledgers.
// Every rule that keeps one was a real worktree on 2026-12-08, when 465 were swept by hand to 140.
// This builds a throwaway repository with one worktree per rule, runs the REAL --audit, --clean and
// --done against it, and checks that exactly the safe ones went — and that the branches of the
// removed ones went only when they were already on origin/main.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdict, decide, decideOne, survey, parseStatus, pushedFrom } from './m59-worktrees.mjs';

let pass = 0, fail = 0;
const ok = (what, cond, extra) => {
  if (cond) { pass++; console.log(`  ok   ${what}`); }
  else { fail++; console.log(`  FAIL ${what}${extra ? '  — ' + extra : ''}`); }
};
const TOOL = join(dirname(fileURLToPath(import.meta.url)), 'm59-worktrees.mjs');
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a],
  { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (p, text) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const OLD = Date.now() + 30 * 86400e3;

console.log('\nTHE DECISION, on facts');
{
  const base = { exists: true, dirty: [], unlanded: [], rosters: {}, ignoredUnique: [], lastActivity: 0, headLanded: true };
  ok('clean and idle is removed', verdict(base, { now: OLD }).remove);
  ok('...and not forced', !verdict(base, { now: OLD }).force);
  ok('dirty but all in history is removed WITH force', verdict({ ...base, dirty: [{}] }, { now: OLD }).force);
  ok('recent activity keeps it', !verdict({ ...base, lastActivity: Date.now() }, { now: Date.now() }).remove);
  ok('...unless you name it yourself (--done)', verdict({ ...base, lastActivity: Date.now() }, { explicit: true }).remove);
  ok('--done refuses a HEAD that is not on origin/main', !verdict({ ...base, headLanded: false }, { explicit: true }).remove);
  ok('the sweep does not care: the branch survives removal', verdict({ ...base, headLanded: false }, { now: OLD }).remove);
  for (const [k, v] of [['isMain', true], ['isDeploy', true], ['locked', true], ['processes', 1], ['orphanCommits', 2],
                        ['conflict', true], ['unlanded', ['x']], ['uniqueRosters', ['r']], ['ignoredUnique', [{ path: 'substrate/replays/x', size: 1 }]]])
    ok(`${k} keeps it`, !verdict({ ...base, [k]: v }, { now: OLD, explicit: true }).remove);
  const roster = { ...base, rosters: { 'substrate/fleets/lab.json': 'H' } };
  const d = decide([{ ...roster }, { ...roster, unlanded: ['y'] }], { now: OLD });
  ok('a roster may go when an identical copy STAYS', d[0].remove && !d[1].remove);
  const d2 = decide([{ ...roster }, { ...roster }], { now: OLD });
  ok('two copies both up for removal: the first one stays', !d2[0].remove && d2[1].remove);
  ok('--done checks a roster against EVERY other worktree, prod included',
     decideOne([{ ...base, isDeploy: true, rosters: { r: 'H' } }, roster], roster, { explicit: true }).remove
     && !decideOne([{ ...base, isDeploy: true, rosters: {} }, roster], roster, { explicit: true }).remove);
  const P = c => pushedFrom({ tool_input: { command: c }, cwd: 'C:/x' });
  ok('a push to main is seen: HEAD:main', P('git push origin HEAD:main')?.length > 0);
  ok('...and `git push origin main`', P('git push origin main && echo ok')?.length > 0);
  ok('...the worktree comes from -C, then cd, then the session cwd',
     JSON.stringify(P('cd /c/code/wt && git -C "C:/code/wt2" push origin HEAD:main')) === '["C:/code/wt2","c:/code/wt","C:/x"]');
  ok('other commands are ignored (the hook is silent and fast)', P('git status') === null && P('git push origin feature') === null);
  ok('a rename parses as a deletion plus an addition',
     JSON.stringify(parseStatus(Buffer.from('R  new.txt\0old.txt\0'))) === '[{"code":" D","path":"old.txt"},{"code":"A ","path":"new.txt"}]');
}

console.log('\nA REAL REPOSITORY, one worktree per rule');
const T = mkdtempSync(join(tmpdir(), 'wt-'));
try {
  g(T, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  execFileSync('git', ['clone', '-q', join(T, 'origin.git'), join(T, 'main')], { windowsHide: true, stdio: 'ignore' });
  const M = join(T, 'main');
  put(join(M, '.gitignore'), '/substrate/\nnode_modules/\n'); put(join(M, 'a.txt'), 'version one\n');
  g(M, 'add', '-A'); g(M, 'commit', '-qm', 'one');
  put(join(M, 'a.txt'), 'version two\n'); g(M, 'commit', '-qam', 'two');
  g(M, 'push', '-q', 'origin', 'HEAD:main'); g(M, 'fetch', '-q');
  g(M, 'tag', 'deploy-2026-01-01');
  const W = n => join(T, n);
  const add = (n, ...a) => g(M, 'worktree', 'add', '-q', W(n), ...a);
  add('clean', '-b', 't-clean', 'origin/main');
  add('history', '-b', 't-history', 'origin/main'); put(join(W('history'), 'a.txt'), 'version one\n');
  add('deletion', '-b', 't-deletion', 'origin/main'); unlinkSync(join(W('deletion'), 'a.txt'));
  add('newwork', '-b', 't-newwork', 'origin/main'); put(join(W('newwork'), 'b.txt'), 'nobody has this\n');
  add('orphan', '--detach', 'origin/main'); put(join(W('orphan'), 'c.txt'), 'x\n'); g(W('orphan'), 'add', '-A'); g(W('orphan'), 'commit', '-qm', 'lonely');
  add('roster', '-b', 't-roster', 'origin/main'); put(join(W('roster'), 'substrate/fleets/lab.json'), '{"password":"only here"}');
  add('rundata', '-b', 't-rundata', 'origin/main'); put(join(W('rundata'), 'substrate/history/big.jsonl'), 'x'.repeat(2 << 20));
  add('pid', '-b', 't-pid', 'origin/main'); put(join(W('pid'), 'substrate/broker.pid'), String(process.pid));
  add('deploy', '--detach', 'deploy-2026-01-01'); put(join(W('deploy'), 'substrate/loadouts/lab.json'), '{"same":1}');
  add('olddeploy', '--detach', 'deploy-2026-01-01');
  add('smallignored', '-b', 't-smallignored', 'origin/main'); put(join(W('smallignored'), 'substrate/replays/r1.json'), '{}');
  add('twinignored', '-b', 't-twinignored', 'origin/main'); put(join(W('twinignored'), 'substrate/loadouts/lab.json'), '{"same":1}');
  add('nodemods', '-b', 't-nodemods', 'origin/main'); put(join(W('nodemods'), 'node_modules/x/index.js'), 'x'.repeat(4096));
  add('unpushed', '-b', 't-unpushed', 'origin/main'); put(join(W('unpushed'), 'd.txt'), 'y\n'); g(W('unpushed'), 'add', '-A'); g(W('unpushed'), 'commit', '-qm', 'not pushed');

  const ENV = { ...process.env, M59_PROD_DEPLOY: W('deploy') };   // the fixture's own "prod"
  const { facts } = await survey(M, { processes: [], prod: W('deploy') });
  const by = n => facts.find(f => f.path.replace(/\\/g, '/').toLowerCase().endsWith('/' + n));
  const v = decide(facts, { now: OLD });
  const goes = n => v[facts.indexOf(by(n))].remove;
  ok('the main checkout stays', !v[0].remove);
  ok('clean goes', goes('clean'));
  ok('a file put back to a version main once had goes (replay builds look like this)', goes('history'));
  ok('an uncommitted deletion goes — the content is in the commit', goes('deletion'));
  ok('a new file nobody else has STAYS', !goes('newwork'));
  ok('a detached HEAD with a commit on no ref STAYS', !goes('orphan'));
  ok('the only copy of a roster STAYS, though git ignores it', !goes('roster'));
  ok('2 MB of run data STAYS', !goes('rundata'));
  ok('ONE small gitignored file nobody else has STAYS (the first sweep deleted these)', !goes('smallignored'));
  ok('a gitignored file identical to prod\'s at the same path goes', goes('twinignored'));
  ok('node_modules is not data: it goes', goes('nodemods'));
  ok('a live pid file STAYS', !goes('pid'));
  ok('prod STAYS', !goes('deploy'));
  ok('an old checkout detached at a deploy tag is not prod: it goes', goes('olddeploy'));
  ok('an unpushed commit on a branch goes (the branch keeps it)', goes('unpushed'));

  const out = execFileSync(process.execPath, [TOOL, '--clean', '--days', '0', '--quiet', '--repo', M],
    { encoding: 'utf8', windowsHide: true, env: ENV });
  ok('--clean reports what it did', /worktree sweep: 7 removed, 0 failed/.test(out), out.trim().split('\n').pop());
  for (const n of ['clean', 'history', 'deletion', 'unpushed', 'twinignored', 'nodemods', 'olddeploy']) ok(`${n}: directory gone`, !existsSync(W(n)));
  for (const n of ['newwork', 'orphan', 'roster', 'rundata', 'pid', 'deploy', 'smallignored']) ok(`${n}: still there`, existsSync(W(n)));
  const branches = g(M, 'branch', '--format=%(refname:short)').split('\n');
  ok('a removed worktree\'s merged branch is deleted', !branches.includes('t-clean') && !branches.includes('t-history'));
  ok('...but an unmerged one is kept, with its commit', branches.includes('t-unpushed'));

  add('landed', '-b', 't-landed', 'origin/main');
  const done = execFileSync(process.execPath, [TOOL, '--done', W('landed'), '--repo', M], { encoding: 'utf8', windowsHide: true, env: ENV });
  ok('--done removes your landed worktree at once, however recent', !existsSync(W('landed')), done.trim());
  let refused = '';
  try { execFileSync(process.execPath, [TOOL, '--done', W('newwork'), '--repo', M], { encoding: 'utf8', windowsHide: true, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { refused = String(e.stderr); }
  ok('--done refuses a worktree with unlanded work, and says why', /NOT REMOVED.*nowhere in main's history/.test(refused), refused.trim());

  add('pushing', '-b', 't-pushing', 'origin/main');
  put(join(W('pushing'), 'e.txt'), 'shipped\n'); g(W('pushing'), 'add', '-A'); g(W('pushing'), 'commit', '-qm', 'ship');
  const hook = cmd => execFileSync(process.execPath, [TOOL, '--hook'], { encoding: 'utf8', windowsHide: true, env: ENV,
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: M }) });
  ok('the hook says nothing about a push that has not landed', hook(`git -C "${W('pushing')}" push origin HEAD:main --dry-run`).trim() === '');
  g(W('pushing'), 'push', '-q', 'origin', 'HEAD:main');
  const said = hook(`git -C "${W('pushing')}" push origin HEAD:main`);
  ok('after a landed push the hook tells the agent to finish with --done',
     /"additionalContext":"DEFINITION OF DONE: .*has landed and holds nothing.*--done/.test(said), said.trim().slice(0, 160));
  put(join(W('pushing'), 'scratch.txt'), 'notes\n');
  ok('...and names what still holds it back', /cannot be removed yet.*nowhere in main's history/.test(hook(`git -C "${W('pushing')}" push origin HEAD:main`)));
  ok('the hook is silent for the main checkout', hook(`git -C "${M}" push origin HEAD:main`).trim() === '');
} finally {
  try { rmSync(T, { recursive: true, force: true }); } catch {}
}

console.log('');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
