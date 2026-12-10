import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Git index fingerprint recorded after each run (`results/<id>/git-index.json`): a digest of the
 * index entries' content (mode, object ID, flags, path), never of their stat fields, so that a
 * read-only Git command refreshing the stat cache does not count as a change while any staging,
 * commit or checkout does. Versions 2 and 3 only; version 4 or a malformed index give `null`.
 * Same bytes as `native/src/git_index.rs`.
 */
export function findGitDir(cwd: string): string | undefined {
  let dir = cwd;
  for (;;) {
    const candidate = path.join(dir, ".git");
    const stat = fs.statSync(candidate, {throwIfNoEntry: false});
    if (stat?.isDirectory()) return candidate;
    if (stat?.isFile()) {
      const first = fs.readFileSync(candidate, "utf8").split(/\r?\n/)[0] ?? "";
      if (!first.startsWith("gitdir:")) return undefined;
      const target = first.slice("gitdir:".length).trim();
      return path.isAbsolute(target) ? target : path.join(dir, target);
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Digest of the index entries' content, or `null`. */
export function gitIndexDigest(index: Buffer): string | null {
  if (index.length < 12 || index.subarray(0, 4).toString("latin1") !== "DIRC") return null;
  const version = index.readUInt32BE(4);
  if (version !== 2 && version !== 3) return null;
  const count = index.readUInt32BE(8);
  const hash = crypto.createHash("sha256");
  const v = Buffer.alloc(4); v.writeUInt32BE(version); hash.update(v);
  let at = 12;
  for (let i = 0; i < count; i++) {
    if (at + 62 > index.length) return null;
    const flags = index.readUInt16BE(at + 60);
    const extended = version === 3 && (flags & 0x4000) !== 0;
    const header = extended ? 64 : 62;
    const nameStart = at + header;
    const nul = index.indexOf(0, nameStart);
    if (nul < 0) return null;
    hash.update(index.subarray(at + 24, at + 28));
    hash.update(index.subarray(at + 40, at + 60));
    hash.update(index.subarray(at + 60, at + 62));
    if (extended) hash.update(index.subarray(at + 62, at + 64));
    hash.update(index.subarray(nameStart, nul));
    hash.update(Buffer.from([0]));
    at += (header + (nul - nameStart) + 8) & ~7;
  }
  return hash.digest("hex");
}

/** The fingerprint written next to a run's metadata, or `undefined` outside any repository. */
export function gitIndexFingerprint(cwd: string): {format: "mana.git-index.v1"; index: string | null} | undefined {
  const git = findGitDir(cwd);
  if (!git) return undefined;
  let index: string | null = null;
  try { index = gitIndexDigest(fs.readFileSync(path.join(git, "index"))); } catch { index = null; }
  return {format: "mana.git-index.v1", index};
}
