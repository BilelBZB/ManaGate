import { createHash } from "node:crypto";
import path from "node:path";

// Port of affaan-m/ECC scripts/lib/hook-session.js (ad53d08).
// Copyright 2026 Affaan Mustafa; MIT. See references/upstream/snapshots/ecc/LICENSE.
/** Resolve the session supplied by a hook before legacy environment fallbacks. */
export function resolveHookSessionId(rawInput: string, env: NodeJS.ProcessEnv = process.env): string {
  let sessionId: unknown;
  try {
    const input: unknown = JSON.parse(rawInput);
    if (input && typeof input === "object" && !Array.isArray(input)) {
      sessionId = (input as Record<string, unknown>).session_id;
    }
  } catch {
    // Empty or malformed hook input can still use an environment session ID.
  }
  return [sessionId, env.ECC_SESSION_ID, env.CLAUDE_SESSION_ID]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0) || "";
}

/** Never use an external hook ID as a path. Namespace it by workspace. */
export function deriveHookSessionId(cwd: string, rawId: string): string {
  const resolved = path.resolve(cwd);
  const workspace = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  return `H${createHash("sha256").update(JSON.stringify([workspace, rawId])).digest("hex").slice(0, 32).toUpperCase()}`;
}

/** Validate an explicit local override before it reaches the storage paths. */
export function validateExplicitSessionId(id: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(id)) {
    throw new Error("Invalid MANA_SESSION_ID: use 1–128 safe characters, not a path or a reserved device name.");
  }
  return id;
}
