import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ManaResult, ManaState } from "../../domain/types.js";
import { withFileLock } from "../locking/file-lock.js";
import { getManaHome } from "../storage/paths.js";
import { redactSensitiveText } from "../redaction/value.js";

interface StoredState extends ManaState {
  readonly emission: {
    readonly lastHash?: string;
    readonly sinceFull: number;
  };
}

function emptyState(sessionId: string): StoredState {
  return {
    sessionId,
    changedFiles: [],
    revision: 0,
    emission: { sinceFull: 0 },
  };
}

function semanticHash(state: StoredState): string {
  const payload = JSON.stringify({
    goal: state.goal,
    changedFiles: state.changedFiles,
    lastBuild: state.lastBuild,
    revision: state.revision,
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Persistent deterministic session state.
 *
 * State mutation is protected by a per-session file lock because the ephemeral CLI
 * and the persistent MCP process may update the same session concurrently.
 */
export class SessionStateStore {
  public constructor(private readonly home = getManaHome()) {}

  private statePath(sessionId: string): string {
    return path.join(this.home, "sessions", sessionId, "state.json");
  }

  private lockPath(sessionId: string): string {
    return path.join(this.home, "sessions", sessionId, ".state.lock");
  }

  public async read(sessionId: string): Promise<ManaState> {
    const stored = await this.readStored(sessionId);
    return this.publicState(stored);
  }

  /** Stores an optional human-supplied goal. No agent inference is persisted here. */
  public async setGoal(sessionId: string, goal: string | undefined): Promise<ManaState> {
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const next: StoredState = {
        ...current,
        goal: goal?.trim() ? redactSensitiveText(goal.trim()) : undefined,
        revision: current.revision + 1,
      };
      await this.writeStored(next);
      return this.publicState(next);
    });
  }

  /** Updates the latest build/test status from deterministic reducer evidence. */
  public async recordResult(result: ManaResult): Promise<ManaState> {
    if (result.kind !== "MAVEN") return this.read(result.sessionId);

    return withFileLock(this.lockPath(result.sessionId), async () => {
      const current = await this.readStored(result.sessionId);
      const next: StoredState = {
        ...current,
        lastBuild: {
          status: result.status,
          resultId: result.resultId,
          updatedAt: new Date().toISOString(),
        },
        revision: current.revision + 1,
      };
      await this.writeStored(next);
      return this.publicState(next);
    });
  }

  /**
   * Renders a compact re-anchoring header. Full state is emitted only when changed
   * or every `fullEvery` unchanged results, avoiding a constant token tax.
   */
  public async renderHeader(sessionId: string, fullEvery = 10): Promise<string> {
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const hash = semanticHash(current);
      const changed = current.emission.lastHash !== hash;
      const forceFull = current.emission.sinceFull >= Math.max(fullEvery - 1, 0);
      const hasUsefulState = Boolean(current.goal || current.lastBuild || current.changedFiles.length > 0);

      if (!hasUsefulState) return "";

      let header: string;
      let emission: StoredState["emission"];
      if (changed || forceFull) {
        const lines = ["[MANA STATE]"];
        if (current.goal) lines.push(`goal=${current.goal}`);
        if (current.lastBuild) lines.push(`build=${current.lastBuild.status} result=${current.lastBuild.resultId}`);
        if (current.changedFiles.length > 0) lines.push(`changed_files=${current.changedFiles.length}`);
        header = lines.join("\n");
        emission = { lastHash: hash, sinceFull: 0 };
      } else {
        const bits = ["[MANA STATE unchanged"];
        if (current.lastBuild) bits.push(`build=${current.lastBuild.status}`);
        if (current.changedFiles.length > 0) bits.push(`changed_files=${current.changedFiles.length}`);
        header = `${bits.join(" | ")}]`;
        emission = { lastHash: hash, sinceFull: current.emission.sinceFull + 1 };
      }

      await this.writeStored({ ...current, emission });
      return header;
    });
  }

  private async readStored(sessionId: string): Promise<StoredState> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.statePath(sessionId), "utf8")) as Partial<StoredState>;
      return {
        sessionId,
        goal: parsed.goal,
        changedFiles: Array.isArray(parsed.changedFiles) ? parsed.changedFiles : [],
        lastBuild: parsed.lastBuild,
        revision: typeof parsed.revision === "number" ? parsed.revision : 0,
        emission: parsed.emission ?? { sinceFull: 0 },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return emptyState(sessionId);
    }
  }

  private async writeStored(state: StoredState): Promise<void> {
    const file = this.statePath(state.sessionId);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await fs.rename(temp, file);
  }

  private publicState(state: StoredState): ManaState {
    return {
      sessionId: state.sessionId,
      goal: state.goal,
      changedFiles: state.changedFiles,
      lastBuild: state.lastBuild,
      revision: state.revision,
    };
  }
}
