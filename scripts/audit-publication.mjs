#!/usr/bin/env node
// Read-only local preflight. Never publishes, rewrites history or prints scanner findings.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, parse, join } from 'node:path';
import { homedir } from 'node:os';

const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
let blocked = false;
const report = (label, ok) => { console.log((ok ? 'OK ' : 'BLOCK ') + label); if (!ok) blocked = true; };
function run(cmd, args, cwd, quiet = false) {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', windowsHide: true,
    stdio: quiet ? 'ignore' : ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.signal || r.status === null) return { status: -1, stdout: '' };
  return { status: r.status, stdout: r.stdout ?? '' };
}
function git(args, cwd = process.cwd()) {
  const r = run('git', args, cwd);
  if (r.status !== 0) throw new Error('Git inspection failed; check the local repository.');
  return r.stdout;
}
const count = (s, sep = '\0') => s.split(sep).filter(Boolean).length;
function scan(mode, cwd) {
  const args = [mode, '--redact=100', '--no-banner', '--no-color', '--max-archive-depth=2', '--exit-code=23'];
  if (mode === 'git') args.push('--log-opts=--all');
  args.push('.');
  const r = run('gitleaks', args, cwd, true);
  report('Gitleaks ' + mode + ': ' + (r.status === 23 ? 'findings detected' : r.status === 0 ? 'no reported findings' : 'scanner missing or failed'), r.status === 0);
}
function auditRepository() {
  const root = git(['rev-parse', '--show-toplevel']).trim();
  console.log('HEAD ' + git(['rev-parse', 'HEAD'], root).trim());
  report('Complete (non-shallow) local history', git(['rev-parse', '--is-shallow-repository'], root).trim() === 'false');
  const promisor = run('git', ['config', '--get-regexp', '^remote\\..*\\.promisor$'], root);
  report('No configured partial-clone promisor remote', promisor.status === 1);
  const refs = count(git(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'], root), '\n');
  console.log('Local branch/tag references: ' + refs + ' (remote completeness not checked)');
  const pending = count(git(['status', '--porcelain=v1', '-z', '--untracked-files=normal'], root));
  report('Clean working tree/index: ' + pending + ' status entries', pending === 0);
  const ignored = count(git(['ls-files', '-ci', '--exclude-standard', '-z'], root));
  report('Tracked paths matching ignore rules: ' + ignored, ignored === 0);
  const submodules = git(['ls-files', '--stage', '-z'], root).split('\0').filter(s => s.startsWith('160000 ')).length;
  report('Submodules needing separate review: ' + submodules, submodules === 0);
  if (promisor.status === 1) scan('git', root);
}
function auditSnapshot(dir) {
  if (lstatSync(resolve(dir)).isSymbolicLink()) throw new Error('Snapshot must not be a symlink.');
  const root = realpathSync(resolve(dir));
  if (!lstatSync(root).isDirectory() || root === parse(root).root || root === realpathSync(homedir())) throw new Error('Use a dedicated, reviewed export directory.');
  if (run('git', ['rev-parse', '--is-inside-work-tree'], root).status === 0) throw new Error('Snapshot must be outside any Git working tree.');
  let files = 0, forbidden = 0;
  const pending = [root];
  const privateDir = /^(?:\.git|\.ssh|\.aws|\.gnupg|\.local(?:-.*)?|\.private|node_modules|target|private-data|credentials|secrets|backups|uploads|exports)$/i;
  const secretName = /^(?:\.env(?:\..*)?|\.envrc(?:\..*)?|\.npmrc(?:\..*)?|\.netrc|\.pypirc|\.git-credentials|id_rsa|id_ed25519|application-(?:local|private|prod|uat)(?:\..*)?)$/i;
  const sensitiveExt = /\.(?:env|key|pem|p12|pfx|jks|keystore|kdbx|db|sqlite3?|dump|bak|backup|ged(?:com)?|log|sql\.gz)$/i;
  while (pending.length) {
    const parent = pending.pop();
    for (const e of readdirSync(parent, { withFileTypes: true })) {
      const p = join(parent, e.name);
      if (e.isSymbolicLink() || (!e.isDirectory() && !e.isFile())) { forbidden++; continue; }
      if (e.isDirectory()) { if (privateDir.test(e.name)) forbidden++; else pending.push(p); continue; }
      files++;
      if ((secretName.test(e.name) || sensitiveExt.test(e.name) || e.name === '.git') && e.name !== '.env.example' && !/\.example\.ged(?:com)?$/i.test(e.name)) forbidden++;
      if (e.name === 'config.json' && /[\\/]\.docker[\\/]/.test(p)) forbidden++;
    }
  }
  report('Export files inspected: ' + files, files > 0);
  report('Forbidden paths or special entries: ' + forbidden, forbidden === 0);
  report('Root LICENSE or COPYING present (rights still need review)', ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING'].some(p => existsSync(join(root, p))));
  if (!forbidden && files) scan('dir', root);
}
try {
  const args = process.argv.slice(2);
  if (args.length === 0) auditRepository();
  else if (args.length === 2 && args[0] === '--snapshot') auditSnapshot(args[1]);
  else throw new Error('Usage: node scripts/audit-publication.mjs [--snapshot PATH]');
  console.log('Automated preflight only. Manual privacy, provenance, licence, binary, remote-ref and build review remain mandatory. No publication performed.');
  process.exitCode = blocked ? 1 : 0;
} catch (error) {
  // Avoid printing errors that could contain private paths or credentials.
  console.error('BLOCK Preflight failed. Check arguments, local paths and Git/Gitleaks availability.');
  process.exitCode = 2;
}
