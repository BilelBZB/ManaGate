import { promises as fs } from "node:fs";
import {withFileLock} from "../locking/file-lock.js";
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
    try {
      if (entry.isDirectory()) size += await directorySize(full);
      else size += (await fs.stat(full)).size;
    } catch (error) {
      // A writer renamed or removed the entry between readdir and stat: it no longer counts.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return size;
}

/**
 * Applies age-based then LRU-like size-based eviction across every Mana session.
 * Result directory mtimes are refreshed on retrieval, making the policy approximate LRU.
 */
export async function pruneManaStore(home: string, policy: RetentionPolicy): Promise<void> {
  await withFileLock(path.join(home,".proof-retention.lock"),()=>pruneUnlocked(home,policy));
  await (await import("../context/engine-cost.js")).pruneEngineCosts(home);
}

async function pruneUnlocked(home:string, policy:RetentionPolicy):Promise<void> {
  const sessionsRoot = path.join(home, "sessions");
  const sessions = await fs.readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  const now = Date.now();
  const maxAgeMs = policy.maxAgeDays * 86_400_000;
  const results: StoredDirectory[] = [];
  let leasedBytes = 0;

  for (const session of sessions.filter((entry) => entry.isDirectory())) {
    const resultsRoot = path.join(sessionsRoot, session.name, "results");
    const entries = await fs.readdir(resultsRoot, { withFileTypes: true }).catch(() => []);
    // Writers create an immutable lease before making their result directory visible.
    // Listing results first ensures a concurrently discovered result also has a visible lease.
    const leaseDir = path.join(sessionsRoot, session.name, "leases");
    const leases = new Set<string>();
    const markers = await fs.readdir(leaseDir, {withFileTypes:true}).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const marker of markers) {
      // Result ids come from `createShortId`, whose alphabet runs past F, as well as from the
      // native proof id, which is hexadecimal. Accepting only hex silently ignored every lease
      // written for a result the TypeScript side created.
      const fields = /^([0-9A-Z]{8})\.(\d{13})$/.exec(marker.name);
      if (!marker.isFile() || !fields) continue;
      if (Number(fields[2]) > now) leases.add(fields[1]!);
      else await fs.unlink(path.join(leaseDir, marker.name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    for (const entry of entries.filter((item) => item.isDirectory())) {
      const full = path.join(resultsRoot, entry.name);
      if (leases.has(entry.name)) {
        leasedBytes += await directorySize(full);
        continue;
      }
      // Another prune or an evicting writer can remove the result between readdir and stat.
      const stat = await fs.stat(full).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (!stat) continue;
      if (now - stat.mtimeMs > maxAgeMs) {
        await fs.rm(full, { recursive: true, force: true });
        continue;
      }
      results.push({ path: full, mtimeMs: stat.mtimeMs, sizeBytes: await directorySize(full) });
    }
  }

  let total = results.reduce((sum, item) => sum + item.sizeBytes, leasedBytes);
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
