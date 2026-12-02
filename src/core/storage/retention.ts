import { promises as fs } from "node:fs";
import path from "node:path";

export interface RetentionPolicy {
  readonly maxAgeDays: number;
  readonly maxSizeBytes: number;
}

interface StoredDirectory {
  readonly path: string;
  readonly mtimeMs: number;
  readonly sizeBytes: number;
}

async function directorySize(directory: string): Promise<number> {
  let size = 0;
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) size += await directorySize(full);
    else size += (await fs.stat(full)).size;
  }
  return size;
}

/**
 * Applies age-based then LRU-like size-based eviction across every Mana session.
 * Result directory mtimes are refreshed on retrieval, making the policy approximate LRU.
 */
export async function pruneManaStore(home: string, policy: RetentionPolicy): Promise<void> {
  const sessionsRoot = path.join(home, "sessions");
  const sessions = await fs.readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  const now = Date.now();
  const maxAgeMs = policy.maxAgeDays * 86_400_000;
  const results: StoredDirectory[] = [];

  for (const session of sessions.filter((entry) => entry.isDirectory())) {
    const resultsRoot = path.join(sessionsRoot, session.name, "results");
    const entries = await fs.readdir(resultsRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.filter((item) => item.isDirectory())) {
      const full = path.join(resultsRoot, entry.name);
      const stat = await fs.stat(full);
      if (now - stat.mtimeMs > maxAgeMs) {
        await fs.rm(full, { recursive: true, force: true });
        continue;
      }
      results.push({ path: full, mtimeMs: stat.mtimeMs, sizeBytes: await directorySize(full) });
    }
  }

  let total = results.reduce((sum, item) => sum + item.sizeBytes, 0);
  results.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const item of results) {
    if (total <= policy.maxSizeBytes) break;
    await fs.rm(item.path, { recursive: true, force: true });
    total -= item.sizeBytes;
  }

  // Remove empty result/session directories as best-effort housekeeping.
  for (const session of sessions.filter((entry) => entry.isDirectory())) {
    const sessionDir = path.join(sessionsRoot, session.name);
    const resultsRoot = path.join(sessionDir, "results");
    const remaining = await fs.readdir(resultsRoot).catch(() => []);
    if (remaining.length === 0) {
      await fs.rmdir(resultsRoot).catch(() => undefined);
      const rest = await fs.readdir(sessionDir).catch(() => []);
      if (rest.length === 0) await fs.rmdir(sessionDir).catch(() => undefined);
    }
  }
}
