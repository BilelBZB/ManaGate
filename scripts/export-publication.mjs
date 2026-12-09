#!/usr/bin/env node
// Create a private, review-only source snapshot from an explicit Git file allowlist.
// No network, repository mutation, cleanup, archive extraction, or publication.
import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, basename, join, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';

const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
const LIMIT_FILE = 32 * 1024 * 1024;
const LIMIT_TOTAL = 256 * 1024 * 1024;
const planPath = 'publication/files.json';
const fail = message => { throw new Error(message); };
function run(args, cwd = process.cwd(), input, maxBuffer = LIMIT_FILE + 1024 * 1024) {
  const r = spawnSync('git', args, { cwd, env, windowsHide: true, input, maxBuffer,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  if (r.error || r.signal || r.status !== 0) fail('Git inspection failed; check objects and repository locally.');
  return r.stdout;
}
function inside(parent, child) {
  const r = relative(parent, child);
  return r === '' || (!r.startsWith('..' + sep) && r !== '..' && !isAbsolute(r));
}
function safePath(p) {
  if (typeof p !== 'string' || !p || p.length > 240 || /[\\:\x00-\x1f<>"|?*]/.test(p) || p.startsWith('/')) return false;
  return p.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
}
function forbidden(p) {
  const parts = p.split('/');
  if (parts.some(x => /^(?:\.git|git~[1-9][0-9]*|\.ssh|\.aws|\.gnupg|\.local(?:-.*)?|\.private|node_modules|target|private-data|credentials|secrets|backups|uploads|exports)$/i.test(x))) return true;
  const f = parts.at(-1);
  if (f === '.env.example' || /\.example\.ged(?:com)?$/i.test(f)) return false;
  return /^(?:\.env(?:\..*)?|\.envrc(?:\..*)?|\.npmrc(?:\..*)?|\.netrc|\.pypirc|\.git-credentials|id_rsa|id_ed25519|application-(?:local|private|prod|uat)(?:\..*)?)$/i.test(f)
    || /\.(?:env|key|pem|p12|pfx|jks|keystore|kdbx|db|sqlite3?|dump|bak|backup|ged(?:com)?|log|sql\.gz)$/i.test(f)
    || /(?:^|\/)\.docker\/config\.json$/i.test(p);
}
function entryTree(root, sha) {
  const raw = run(['ls-tree', '-r', '-z', '--full-tree', sha], root).toString('utf8');
  const entries = new Map();
  for (const line of raw.split('\0').filter(Boolean)) {
    const m = /^(\d+) (\w+) ([a-f0-9]{40,64})\t([\s\S]+)$/.exec(line);
    if (!m) fail('Unexpected Git tree record.');
    const [, mode, type, oid, path] = m;
    if (entries.has(path)) fail('Duplicate Git tree path.');
    entries.set(path, { mode, type, oid });
  }
  return entries;
}
function readBlob(root, e) {
  if (!e || e.type !== 'blob' || !['100644', '100755'].includes(e.mode)) fail('An allowlisted path is missing or not a regular Git blob.');
  const size = Number(run(['cat-file', '-s', e.oid], root).toString('utf8').trim());
  if (!Number.isSafeInteger(size) || size < 0 || size > LIMIT_FILE) fail('Blob exceeds size limit.');
  const buf = run(['cat-file', 'blob', e.oid], root);
  if (buf.length !== size) fail('Blob size mismatch.');
  if (buf.subarray(0, 100).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1\n')) fail('LFS objects require separate review.');
  return buf;
}
function exportSnapshot(sha, outArg) {
  if (!/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(sha)) fail('Supply the full reviewed commit SHA, not a branch or tag.');
  const root = realpathSync(run(['rev-parse', '--show-toplevel']).toString('utf8').trim());
  if (run(['rev-parse', '--verify', sha + '^{commit}'], root).toString('utf8').trim() !== sha) fail('Commit verification failed.');
  const entries = entryTree(root, sha);
  const plan = JSON.parse(readBlob(root, entries.get(planPath)).toString('utf8'));
  if (plan.schema !== 1 || plan.purpose !== 'private-review-only' || !Array.isArray(plan.files) || !plan.files.length) fail('No valid review allowlist exists at the requested commit.');
  const keys = new Map();
  const files = plan.files.map(path => {
    if (!safePath(path) || forbidden(path) || path.toLowerCase() === planPath) fail('Unsafe allowlist path.');
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join('/');
      const key = prefix.normalize('NFC').toLowerCase();
      const file = i === parts.length;
      const previous = keys.get(key);
      if (previous && (previous.path !== prefix || previous.file || file)) fail('Conflicting allowlist paths.');
      keys.set(key, { path: prefix, file });
    }
    const entry = entries.get(path);
    if (!entry || entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) fail('An allowlisted path is missing or not a regular Git blob.');
    return { path, ...entry };
  });
  const requests = files.map(file => file.oid).join('\n') + '\n';
  const raw = run(['cat-file', '--batch'], root, requests, LIMIT_TOTAL + files.length * 100);
  let offset = 0;
  let total = 0;
  const payload = files.map(({ path, mode, oid }) => {
    const end = raw.indexOf(10, offset);
    if (end < 0 || end - offset > 100) fail('Invalid Git blob header.');
    const [actual, type, count] = raw.toString('ascii', offset, end).split(' ');
    const size = Number(count);
    if (actual !== oid || type !== 'blob' || !Number.isSafeInteger(size) || size < 0 || size > LIMIT_FILE) fail('Invalid or oversized blob.');
    const next = end + 1 + size;
    if (raw[next] !== 10) fail('Blob size mismatch.');
    const buf = raw.subarray(end + 1, next);
    offset = next + 1;
    total += size;
    if (total > LIMIT_TOTAL) fail('Snapshot exceeds total size limit.');
    if (buf.subarray(0, 100).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1\n')) fail('LFS objects require separate review.');
    return { path, mode, buf, sha256: createHash('sha256').update(buf).digest('hex') };
  });
  if (offset !== raw.length) fail('Unexpected trailing Git blob output.');
  // All source paths and blobs have been checked before any directory is created.
  const abs = resolve(outArg);
  const parent = realpathSync(dirname(abs));
  const leaf = basename(abs);
  if (!safePath(leaf) || leaf.includes('/')) fail('Use a new ordinary output directory name.');
  const out = join(parent, leaf);
  const receipt = out + '.review-manifest.json';
  if (inside(root, out) || inside(out, root)) fail('Output must be outside the source worktree.');
  const parentGit = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: parent, env, windowsHide: true, stdio: 'ignore' });
  if (parentGit.status === 0 || parentGit.error || parentGit.signal || parentGit.status === null) fail('Output parent must be outside any Git worktree.');
  // lstat also detects dangling symlinks. Never overwrite an existing destination.
  for (const p of [out, receipt]) {
    try { lstatSync(p); fail('Output or receipt already exists.'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  mkdirSync(out, { mode: 0o700 });
  for (const { path, mode, buf } of payload) {
    const dest = join(out, ...path.split('/'));
    if (!inside(out, dest)) fail('Invalid destination.');
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, buf, { flag: 'wx', mode: mode === '100755' ? 0o700 : 0o600 });
  }
  const summary = { schema: 1, status: 'PRIVATE_REVIEW_NOT_APPROVED', sourceCommit: sha, fileCount: payload.length, bytes: total,
    files: payload.map(({ path, mode, sha256, buf }) => ({ path, mode, sha256, bytes: buf.length })) };
  writeFileSync(receipt, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Private review snapshot created: ' + payload.length + ' files, ' + total + ' bytes.');
  console.log('No Git history or untracked files included. Keep the snapshot and receipt private.');
  console.log('Run the real secret scanner, review binaries/data/licences and build/test before approval.');
}
try {
  const args = process.argv.slice(2);
  if (args.length !== 2) fail('Usage: node scripts/export-publication.mjs <full-commit-SHA> <new-private-review-directory>');
  exportSnapshot(args[0], args[1]);
} catch (error) {
  console.error('BLOCK: ' + (error instanceof Error && !error.code && !/JSON|Unexpected token|position|property/i.test(error.message) ? error.message : 'Export failed. Inspect the repository and output locally.'));
  console.error('No cleanup performed. Any partial output must remain private.');
  process.exitCode = 1;
}
