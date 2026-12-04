import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createShortId } from "../storage/ids.js";
import { getManaHome } from "../storage/paths.js";
import { withFileLock } from "../locking/file-lock.js";
import { deriveHookSessionId, resolveHookSessionId, validateExplicitSessionId } from "./hook-session.js";

interface SessionPointer {
  readonly id: string;
  readonly cwd: string;
  readonly lastUsedAt: string;
}

const DEFAULT_IDLE_MS = 2 * 60 * 60 * 1000;

/** Returns a stable filesystem key for one workspace path. */
export function workspaceKey(cwd: string): string {
  const resolved = path.resolve(cwd);
  const normalized = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

/**
 * Returns a stable Mana session for repeated CLI/MCP calls in the same workspace.
 *
 * Session pointers are isolated per workspace instead of using one global "current"
 * pointer. This prevents two concurrently active repositories from continuously
 * invalidating each other's session continuity.
 */
export async function resolveSessionId(
  cwd = process.cwd(),
  home = getManaHome(),
  idleMs = DEFAULT_IDLE_MS,
  hookInput = "",
): Promise<string> {
  if (process.env.MANA_MISSION_ID) {
    const {missionSession}=await import("../bridge/service.js");
    return missionSession(cwd,process.env.MANA_MISSION_ID);
  }
  if (process.env.MANA_SESSION_ID) {
    const {namedSession}=await import("./named-session.js");
    return namedSession(cwd,home,process.env.MANA_SESSION_ID);
  }
  const hookId = resolveHookSessionId(hookInput);
  if (hookId) return deriveHookSessionId(cwd, hookId);

  const resolvedCwd = path.resolve(cwd);
  const workspaceDir = path.join(home, "workspaces", workspaceKey(resolvedCwd));
  await fs.mkdir(workspaceDir, { recursive: true });
  const pointer = path.join(workspaceDir, "current-session.json");
  const lock = path.join(workspaceDir, ".session.lock");

  return withFileLock(lock, async () => {
    let current: SessionPointer | undefined;
    try {
      current = JSON.parse(await fs.readFile(pointer, "utf8")) as SessionPointer;
    } catch {
      // First run or corrupted pointer: create a new session below.
    }

    const now = Date.now();
    const lastUsed = current ? Date.parse(current.lastUsedAt) : Number.NaN;
    const reusable = current
      && path.resolve(current.cwd) === resolvedCwd
      && Number.isFinite(lastUsed)
      && now - lastUsed <= idleMs;

    const next: SessionPointer = {
      id: reusable && current ? validateExplicitSessionId(current.id) : `S${createShortId(7)}`,
      cwd: resolvedCwd,
      lastUsedAt: new Date(now).toISOString(),
    };
    const temp = `${pointer}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await fs.rename(temp, pointer);
    return next.id;
  });
}
