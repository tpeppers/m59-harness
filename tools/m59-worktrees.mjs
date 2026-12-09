#!/usr/bin/env node
// CLEANING UP IS PART OF DONE: A WORKTREE WHOSE WORK HAS LANDED IS REMOVED, BY YOU OR BY THE NEXT DEPLOY.
//
//   node tools/m59-worktrees.mjs                 # --audit: every worktree, and why it stays or goes
//   node tools/m59-worktrees.mjs --done [path]   # you landed: remove YOUR worktree and its merged branch
//   node tools/m59-worktrees.mjs --clean         # the sweep: remove every worktree that is safe to remove
//   node tools/m59-worktrees.mjs --hook          # PostToolUse (.claude/settings.json): after a push to main, say what is left
//                                  [--days 7] [--quiet] [--json] [--repo <path>]
//
// WHY. On 2026-12-08 this repository had 465 worktrees. 57 were already gone from disk, 222 were
// clean and idle for over a week, 45 were tool-built replay checkouts holding nothing that was not
// already in main's history — and the rest were mixed in with them, so nobody could tell which
// were somebody's unfinished work. Every agent made worktrees (the git process asks for one per
// task) and none removed them, because nothing said whose job that was. The operator's rule since
// then: a task is DONE when its work has landed on main AND the worktree and branch it used are
// gone. `--done` is that last step; `m59-deploy.mjs --cut --apply` runs `--clean` afterwards so
// whatever an agent forgets — Codex included, which reads none of these files — is swept within a
// week and a deploy.
//
// WHAT "SAFE TO REMOVE" MEANS — every rule here is one that held a real worktree back on 2026-12-08:
//   * never the main checkout, prod (C:/code/m59-lab/prod-deploy, or M59_PROD_DEPLOY), or a locked
//     worktree — `git worktree lock` is how to keep one on purpose;
//   * never one a running process names, or whose substrate/*.pid names a live pid;
//   * never a DETACHED worktree whose HEAD has commits on no branch, tag or remote — removal is the
//     only thing still holding them;
//   * never one with a merge conflict, or with any uncommitted file whose exact bytes are NOT a blob
//     reachable from origin/main. Deletions are fine (the content is in the commit), and so is a file
//     put back to a version main once had — that is how replay builds look. Content that exists
//     nowhere in git is somebody's work, however small;
//   * never one holding the only copy of a roster (substrate/fleets/*.json, fleet-accounts.json):
//     a roster is the only record of its passwords, and it is gitignored, so git will not warn;
//   * never one holding a GITIGNORED file that is not byte-identical to the file at the same path in
//     prod or the main checkout. `git worktree remove` deletes ignored files and `git status` never
//     shows them. The first sweep, on 2026-12-08, counted only history/, recordings/, savelog/ and
//     *.jsonl as data — and the 268 worktrees it removed took every other gitignored file with them
//     (replays, trails, survival decisions, session evidence: 19 GB of it in the 127 that were left).
//     node_modules is the one exception: it is reinstalled, not lost;
//   * and, for the sweep, never one with activity (reflog, HEAD commit, a dirty file) within --days.
// A branch is deleted only after its worktree is removed AND it is an ancestor of origin/main.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const DEFAULT_DAYS = 7;
const PROD = process.env.M59_PROD_DEPLOY || 'C:/code/m59-lab/prod-deploy';
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const norm = p => resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args],
  { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 << 20 }).trim();
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };
const agit = async (cwd, args, input) => {
  const p = run('git', ['-C', cwd, ...args], { encoding: 'buffer', windowsHide: true, maxBuffer: 256 << 20 });
  if (input !== undefined) { p.child.stdin.end(input); }
  try { return (await p).stdout; } catch { return null; }
};

// THE DECISION, pure: facts in, { remove, why, force } out. Order matters only for which reason is
// reported; every rule that keeps a worktree is independent of the others.
export function verdict(f, { now = Date.now(), days = DEFAULT_DAYS, explicit = false } = {}) {
  const keep = why => ({ remove: false, why });
  if (!f.exists) return { remove: false, why: 'gone from disk (pruned)', prune: true };
  if (f.isMain) return keep('the main checkout');
  if (f.isDeploy) return keep('a deploy checkout');
  if (f.locked) return keep('locked');
  if (f.processes || f.livePidFiles?.length) return keep('in use by a running process');
  if (f.orphanCommits) return keep(`detached, with ${f.orphanCommits} commit(s) on no branch, tag or remote`);
  if (f.conflict) return keep('an unresolved merge conflict');
  if (f.unlanded?.length) return keep(`${f.unlanded.length} file(s) whose content is nowhere in main's history, e.g. ${f.unlanded[0]}`);
  if (f.uniqueRosters?.length) return keep(`the only copy of ${f.uniqueRosters.join(', ')} (a roster is the only record of its passwords)`);
  if (f.ignoredUnique?.length) return keep(`${f.ignoredUnique.length} gitignored file(s), ${(f.ignoredUnique.reduce((t, x) => t + x.size, 0) / 1e6).toFixed(1)} MB, `
    + `that exist nowhere else, e.g. ${f.ignoredUnique[0].path} — git status does not show them, and removal would delete them`);
  if (explicit && !f.headLanded) return keep('its HEAD is not on origin/main yet — push (land) first');
  if (!explicit && now - f.lastActivity < days * 86400e3)
    return keep(`active within ${days} day(s)`);
  return { remove: true, why: f.dirty?.length ? `nothing unique (${f.dirty.length} uncommitted change(s), all in main's history)` : 'clean, nothing unique', force: !!f.dirty?.length };
}

export function parseWorktreeList(text) {
  const out = []; let cur = null;
  for (const l of text.split('\n')) {
    if (l.startsWith('worktree ')) { cur = { path: l.slice(9).trim() }; out.push(cur); }
    else if (!cur) continue;
    else if (l.startsWith('HEAD ')) cur.head = l.slice(5).trim();
    else if (l.startsWith('branch ')) cur.branch = l.slice(7).trim().replace(/^refs\/heads\//, '');
    else if (l.trim() === 'detached') cur.detached = true;
    else if (l.startsWith('locked')) cur.locked = true;
    else if (l.startsWith('prunable')) cur.prunable = true;
  }
  return out;
}

// `git status --porcelain=v1 -z --untracked-files=all` -> [{code, path}], renames split in two.
export function parseStatus(buf) {
  const e = buf.toString('utf8').split('\0'); const out = [];
  for (let i = 0; i < e.length; i++) {
    if (!e[i]) continue;
    const code = e[i].slice(0, 2), path = e[i].slice(3);
    if (code[0] === 'R' || code[0] === 'C') { out.push({ code: ' D', path: e[i + 1] }); out.push({ code: 'A ', path }); i++; }
    else out.push({ code, path });
  }
  return out;
}

// [{pid, ppid, cmd}] for every process EXCEPT this one and its ancestors: `--done` is usually run
// from a shell whose command line names the very worktree it is removing. null = could not list.
export function processList() {
  let text;
  try {
    text = process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-Command',
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine) $($_.ExecutablePath)" }'],
          { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 })
      : execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' });
  } catch { return null; }
  const all = text.split('\n').map(l => l.trim().match(/^(\d+)\s+(\d+)\s*(.*)$/)).filter(Boolean)
    .map(m => ({ pid: +m[1], ppid: +m[2], cmd: m[3].replace(/\\/g, '/').toLowerCase() }));
  const byPid = new Map(all.map(p => [p.pid, p])); const mine = new Set();
  for (let q = process.pid; q && !mine.has(q); q = byPid.get(q)?.ppid) mine.add(q);
  return all.filter(p => !mine.has(p.pid));
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sha = p => { try { return createHash('sha1').update(readFileSync(p)).digest('hex'); } catch { return null; } };
function rosterFiles(wt) {
  const s = join(wt, 'substrate'), out = [];
  const fl = join(s, 'fleets');
  if (existsSync(fl)) for (const f of readdirSync(fl)) if (f.endsWith('.json') && !f.includes('.example')) out.push(join(fl, f));
  for (const f of ['fleet-accounts.json']) if (existsSync(join(s, f))) out.push(join(s, f));
  return out;
}

// THE FACTS about every worktree. `ctx.processes` lets the test supply a process list instead of
// asking the OS; `ctx.only` (a path) gathers full facts for that one worktree and only the roster
// hashes of the rest — all `--done` and `--hook` need, in seconds instead of a minute.
export async function survey(repo = HERE, ctx = {}) {
  const main = norm(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir').replace(/\/\.git$/, '').replace(/\\\.git$/, ''));
  const list = parseWorktreeList(git(repo, 'worktree', 'list', '--porcelain'));
  const reach = new Set(git(repo, 'rev-list', '--objects', 'origin/main').split('\n').map(l => l.split(' ')[0]));
  const procs = 'processes' in ctx ? ctx.processes : processList();
  const only = ctx.only ? norm(ctx.only) : null;
  const prod = ctx.prod ?? PROD;
  const facts = [];
  const queue = list.map((w, i) => ({ w, i })); const workers = [];
  for (let k = 0; k < 8; k++) workers.push((async () => {
    for (let job; (job = queue.shift());) {
      const { w, i } = job; const p = w.path; const f = { ...w, exists: existsSync(p) };
      facts[i] = f;
      if (!f.exists) continue;
      // Rosters first, for every worktree: a copy that matches prod's or main's is not the only one.
      f.rosters = Object.fromEntries(rosterFiles(p).map(r => [r.slice(p.length + 1).replace(/\\/g, '/'), sha(r)]));
      f.isMain = i === 0 || norm(p) === main;
      if (only && norm(p) !== only) { f.partial = true; continue; }   // a git call per worktree is the slow part
      // Prod is ONE path (M59_PROD_DEPLOY, the same one m59-deploy.mjs moves). Being detached at a
      // deploy-* tag proves nothing: on 2026-12-08 that described prod, 126 replay builds and seven
      // old experiment checkouts — the other rules are what keep one that matters.
      f.isDeploy = norm(p) === norm(prod);
      if (f.isMain || f.isDeploy) continue;
      const lp = norm(p);
      f.processes = procs === null ? 1 : procs.filter(x => x.cmd.includes(lp + '/') || x.cmd.trimEnd().endsWith(lp)).length;
      f.processCheck = procs !== null;
      f.livePidFiles = [];
      const sub = join(p, 'substrate');
      if (existsSync(sub)) for (const pf of readdirSync(sub).filter(x => x.endsWith('.pid'))) {
        const pid = parseInt(readFileSync(join(sub, pf), 'utf8'), 10);
        if (pid && alive(pid)) f.livePidFiles.push(pf);
      }
      const st = await agit(p, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
      f.dirty = st === null ? [{ code: '??', path: '<git status failed>' }] : parseStatus(st);
      f.conflict = f.dirty.some(d => d.code.includes('U') || d.code === 'AA' || d.code === 'DD');
      const content = f.dirty.filter(d => !d.code.includes('D') && existsSync(join(p, d.path)) && statSync(join(p, d.path)).isFile());
      f.unlanded = [];
      if (content.length) {
        const out = await agit(p, ['hash-object', '--stdin-paths'], content.map(d => d.path).join('\n'));
        const hs = out ? out.toString().split('\n') : [];
        content.forEach((d, k) => { if (!reach.has((hs[k] || '').trim())) f.unlanded.push(d.path); });
      }
      if (st === null) f.unlanded.push('<git status failed>');
      f.orphanCommits = w.detached ? Number(tryGit(repo, 'rev-list', '--count', w.head, '--not', '--branches', '--tags', '--remotes') || 0) : 0;
      f.headLanded = tryGit(repo, 'merge-base', '--is-ancestor', w.head, 'origin/main') !== null;
      // Gitignored files: unique unless the same path in prod or the main checkout holds the same bytes.
      // Rosters are judged by the roster rule (an identical copy in ANY surviving worktree will do).
      const ig = await agit(p, ['ls-files', '-o', '-i', '--exclude-standard', '-z']);
      const rosterSet = new Set(Object.keys(f.rosters));
      f.ignoredUnique = [];
      for (const rel of (ig ? ig.toString('utf8').split('\0') : [])) {
        if (!rel || rel.split('/').includes('node_modules') || rosterSet.has(rel)) continue;
        let size; try { size = statSync(join(p, rel)).size; } catch { continue; }
        const twin = [prod, main].some(base => {
          const q = join(base, rel);
          try { return statSync(q).size === size && sha(q) === sha(join(p, rel)); } catch { return false; }
        });
        if (!twin) f.ignoredUnique.push({ path: rel, size });
      }
      if (ig === null) f.ignoredUnique.push({ path: '<git ls-files failed>', size: 0 });
      const gd = (() => { try { return readFileSync(join(p, '.git'), 'utf8').split('gitdir:')[1].trim(); } catch { return null; } })();
      const times = [];
      if (gd) for (const x of ['logs/HEAD', 'HEAD']) { try { times.push(statSync(join(gd, x)).mtimeMs); } catch {} }
      const ct = Number(tryGit(repo, 'show', '-s', '--format=%ct', w.head)); if (ct) times.push(ct * 1000);
      for (const d of f.dirty) { try { times.push(statSync(join(p, d.path)).mtimeMs); } catch {} }
      f.lastActivity = times.length ? Math.max(...times) : 0;
    }
  })());
  await Promise.all(workers);
  return { repo: main, facts };
}

// Verdicts for all, with the roster rule applied against what STAYS: a roster may go with a
// worktree only if an identical copy survives somewhere else.
export function decide(facts, opts = {}) {
  const v = facts.map(f => verdict(f, opts));
  const kept = new Set();
  facts.forEach((f, i) => { if (!v[i].remove) for (const h of Object.values(f.rosters || {})) kept.add(h); });
  for (const [i, f] of facts.entries()) {
    if (!v[i].remove) continue;
    const uniq = Object.entries(f.rosters || {}).filter(([, h]) => h && !kept.has(h)).map(([r]) => r);
    if (uniq.length) {
      v[i] = verdict({ ...f, uniqueRosters: uniq }, opts);
      for (const h of Object.values(f.rosters)) kept.add(h);
    }
  }
  return v;
}

// One worktree's verdict, its rosters checked against every OTHER worktree (none of which is being
// removed by this call), main and deploy checkouts included.
export function decideOne(facts, f, opts = {}) {
  const elsewhere = new Set(facts.filter(x => x !== f).flatMap(x => Object.values(x.rosters || {})));
  const uniq = Object.entries(f.rosters || {}).filter(([, h]) => h && !elsewhere.has(h)).map(([r]) => r);
  return verdict(uniq.length ? { ...f, uniqueRosters: uniq } : f, opts);
}

const winPath = p => (p || '').trim().replace(/^["']|["']$/g, '').replace(/^\/([a-z])\//i, '$1:/');
// After `git push ... HEAD:main` (or `main`) succeeds in a worktree, tell the agent what is left of it.
// Silent for every other command, for the main checkout, and for a push that did not land.
export function pushedFrom(input) {
  const cmd = String(input?.tool_input?.command ?? '');
  if (!/\bgit\b[^;&|\n]*\bpush\b[^;&|\n]*(\bHEAD:(refs\/heads\/)?main\b|\s(origin\s+)?main\s*($|[;&|]))/.test(cmd)) return null;
  const cands = [];
  for (const m of cmd.matchAll(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)[^;&|\n]*\bpush\b/g)) cands.push(winPath(m[1]));
  for (const m of cmd.matchAll(/\b(?:cd|Set-Location|pushd)\s+(?:-LiteralPath\s+)?("[^"]+"|'[^']+'|[^\s;&|]+)/g)) cands.push(winPath(m[1]));
  if (input?.cwd) cands.push(winPath(input.cwd));
  return cands;
}

function removeOne(repo, f, v) {
  const args = ['worktree', 'remove', ...(v.force ? ['--force'] : []), f.path];
  try { git(repo, ...args); }
  catch { try { git(repo, '-c', 'core.longpaths=true', ...args); } catch (e) { return `FAILED: ${String(e.message).split('\n')[0]}`; } }
  let note = 'removed';
  if (f.branch && tryGit(repo, 'merge-base', '--is-ancestor', f.branch, 'origin/main') !== null
      && tryGit(repo, 'branch', '-D', f.branch) !== null) note += `, branch ${f.branch} deleted (merged)`;
  else if (f.branch) note += `, branch ${f.branch} kept (not on origin/main)`;
  return note;
}

async function main() {
  const argv = process.argv.slice(2);
  const mode = argv.find(a => ['--audit', '--done', '--clean', '--hook'].includes(a)) || '--audit';
  if (mode === '--hook') return hook();
  const di = argv.indexOf('--days');   // 0 is a real answer, so not `|| DEFAULT_DAYS`
  const days = di >= 0 && Number.isFinite(Number(argv[di + 1])) ? Number(argv[di + 1]) : DEFAULT_DAYS;
  const quiet = argv.includes('--quiet'), json = argv.includes('--json');
  const at = argv.indexOf('--repo');   // for the test: any repository, not just this one
  const repoArg = at >= 0 ? argv[at + 1] : HERE;
  if (mode === '--done') {
    const target = argv[argv.indexOf('--done') + 1];
    const asked = target && !target.startsWith('--') ? target : process.cwd();
    const top = tryGit(asked, 'rev-parse', '--show-toplevel');
    if (!top) { console.error(`${asked} is not inside a git worktree.`); return 1; }
    const { repo, facts } = await survey(repoArg, { only: top });   // prod: M59_PROD_DEPLOY or the default
    const f = facts.find(x => x.exists && norm(x.path) === norm(top));
    if (!f || f.isMain) { console.error(`${top} is not a linked worktree of this repository (the main checkout is never removed).`); return 1; }
    const v = decideOne(facts, f, { explicit: true });
    if (!v.remove) { console.error(`NOT REMOVED: ${f.path} — ${v.why}.`); return 1; }
    process.chdir(repo);   // a process cannot remove the directory it stands in
    const r = removeOne(repo, f, v);
    console.log(`${f.path}: ${r}`);
    return r.startsWith('FAILED') ? 1 : 0;
  }
  const { repo, facts } = await survey(repoArg);
  const v = decide(facts, { days });
  if (mode === '--clean' && facts.some(f => f.exists && !f.isMain && !f.isDeploy && f.processCheck === false)) {
    console.error('could not list running processes, so nothing can be shown idle: --clean refused.'); return 1;
  }
  const rows = facts.map((f, i) => ({ path: f.path, branch: f.branch ?? null, ...v[i] }));
  if (json && mode === '--audit') { console.log(JSON.stringify(rows, null, 1)); return 0; }
  const go = rows.filter(r => r.remove);
  const why = {};
  for (const r of rows.filter(r => !r.remove)) { const k = r.why.replace(/\d+(\.\d+)?/g, 'N').replace(/, e\.g\. .*/, '').replace(/the only copy of .*\(/, 'the only copy of a roster ('); why[k] = (why[k] || 0) + 1; }
  if (mode === '--audit') {
    console.log(`${facts.length} worktree(s): ${go.length} safe to remove (--clean), ${rows.length - go.length} staying:`);
    for (const [k, n] of Object.entries(why).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
    if (!quiet) for (const r of go) console.log(`  remove  ${r.path}  — ${r.why}`);
    return 0;
  }
  let removed = 0, failed = 0;
  process.chdir(repo);
  for (const r of go) {
    const res = removeOne(repo, facts[rows.indexOf(r)], r);
    if (res.startsWith('FAILED')) failed++; else removed++;
    if (!quiet || res.startsWith('FAILED')) console.log(`  ${r.path}: ${res}`);
  }
  tryGit(repo, 'worktree', 'prune');
  console.log(`worktree sweep: ${removed} removed, ${failed} failed, ${rows.length - go.length} staying (` +
    Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join('; ') + ')');
  return failed ? 1 : 0;
}

async function hook() {
  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { return 0; }
  const cands = pushedFrom(input);
  if (!cands) return 0;
  for (const c of cands) {
    const top = c && existsSync(c) ? tryGit(c, 'rev-parse', '--show-toplevel') : null;
    if (!top) continue;
    const { facts } = await survey(top, { only: top });
    const f = facts.find(x => x.exists && norm(x.path) === norm(top));
    if (!f || f.isMain || f.isDeploy || !f.headLanded) return 0;
    const v = decideOne(facts, f, { explicit: true });
    const text = v.remove
      ? `DEFINITION OF DONE: ${f.path} has landed and holds nothing that is not on main. When you have no more `
        + `work for it, finish the task by removing it (and its merged branch): node tools/m59-worktrees.mjs --done "${f.path}"`
      : `DEFINITION OF DONE: ${f.path} has landed, but the worktree cannot be removed yet — ${v.why}. Land what is `
        + `worth keeping, delete what was scratch, then: node tools/m59-worktrees.mjs --done "${f.path}"`;
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }));
    return 0;
  }
  return 0;
}

if (resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1] ?? '')) main().then(c => { process.exitCode = c; });
