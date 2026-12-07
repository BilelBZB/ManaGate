import { promises as fs } from "node:fs";
import {recordTime} from "../metrics/profile.js";
import path from "node:path";

export interface FileLockOptions {
  readonly timeoutMs?: number;
  readonly retryMs?: number;
  readonly staleMs?: number;
}

/** Returns true when a recorded lock owner still appears to be alive. */
function processAppearsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EPERM means a process exists but we are not allowed to signal it.
    return code === "EPERM";
  }
}

/**
 * A dead owner's lock is reclaimed only once it is at least this old.
 *
 * Owners hold the lock for milliseconds. Without this grace period, a contender could read the PID
 * of an owner that then releases and exits normally, see that PID dead, and delete the lock that a
 * new owner has just created: two processes would run the critical section together (lost
 * updates, reproduced under contention on Linux and Windows). A lock left by a crash ages past the
 * grace period and is reclaimed; a lock that was just released and recreated is always younger.
 */
export const DEAD_OWNER_GRACE_MS = 1_000;

/**
 * Best-effort cleanup for a lock left behind by a crashed process. `true` means "try again now".
 *
 * The decision is checked again just before the unlink: the file must still hold the same content
 * with the same modification time, and be older than {@link DEAD_OWNER_GRACE_MS}.
 */
async function clearStaleLock(lockPath: string, staleMs: number): Promise<boolean> {
  try {
    const [stat, content] = await Promise.all([
      fs.stat(lockPath),
      fs.readFile(lockPath, "utf8").catch(() => ""),
    ]);
    const pid = Number.parseInt(content.trim(), 10);
    const validPid = Number.isInteger(pid) && pid > 0;
    const tooOld = Date.now() - stat.mtimeMs > staleMs;

    // Never break a lock owned by a process that is still alive, even if the
    // critical section took longer than the nominal stale interval. Reclaim
    // a dead owner's lock once past the grace period; only use age as a fallback for a
    // malformed/legacy lock that has no trustworthy owner PID.
    if (validPid && processAppearsAlive(pid)) return false;
    if (!validPid && !tooOld) return false;

    // The owner read above may have released and exited meanwhile, and a new owner taken the lock.
    const [again, current] = await Promise.all([
      fs.stat(lockPath),
      fs.readFile(lockPath, "utf8").catch(() => undefined),
    ]);
    if (current !== content || again.mtimeMs !== stat.mtimeMs || Date.now() - again.mtimeMs <= DEAD_OWNER_GRACE_MS) return false;

    await fs.unlink(lockPath).catch(() => undefined);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    return false;
  }
}

/**
 * Executes an operation while holding a small cross-process filesystem lock.
 *
 * The lock file stores the owner PID and stale locks are reclaimed after a crash.
 * This is intentionally limited to Mana's tiny state/index critical sections rather
 * than being used around command execution itself.
 */
export async function withFileLock<T>(
  lockPath: string,
  operation: () => Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const retryMs = options.retryMs ?? 25;
  const staleMs = options.staleMs ?? 30_000;
  const started=performance.now();
  const deadline = Date.now() + timeoutMs;
  await fs.mkdir(path.dirname(lockPath), { recursive: true });

  let sharingSince=0;
  while (true) {
    let handle;
    try { handle=await fs.open(lockPath,"wx"); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows can report access denied while the previous owner's lock is delete-pending.
      // Retry only acquisition; the protected operation has not started yet.
      if(process.platform==="win32" && (code==="EPERM" || code==="EACCES" || code==="EBUSY")){
        sharingSince ||= Date.now();
        if(Date.now()-sharingSince<250 && Date.now()<deadline){
          await new Promise(resolve=>setTimeout(resolve,retryMs));
          continue;
        }
      }
      if (code !== "EEXIST") throw error;
      sharingSince=0;
      if (await clearStaleLock(lockPath, staleMs)) continue;
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for lock: ${lockPath}`);
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      continue;
    }
    try {
      await handle.writeFile(`${process.pid}\n`, "utf8");
      recordTime("lock.acquire",performance.now()-started);
      return await operation();
    } finally {
      await handle.close().catch(() => undefined);
      await fs.unlink(lockPath).catch(() => undefined);
    }
  }
}
