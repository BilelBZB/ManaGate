import { promises as fs } from "node:fs";
import path from "node:path";
import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { ResultStore } from "../storage/store.js";

export interface SessionStats {
  readonly sessionId: string;
  readonly executions: number;
  readonly mcpExecutions: number;
  readonly cliExecutions: number;
  readonly rawTokens: number;
  readonly returnedTokens: number;
  readonly savedTokens: number;
  readonly reductionPercent: number;
  readonly averageExecutionMs: number;
  readonly averageReducerMs: number;
  readonly reducedResults: number;
  readonly retrievalCount: number;
  readonly mcpRetrievalCount: number;
  readonly retrievalRatePercent: number;
}

/** Aggregates session metrics from immutable result metadata instead of a mutable counter file. */
export async function collectSessionStats(sessionId: string, store = new ResultStore()): Promise<SessionStats> {
  const resultsRoot = path.join(store.getHome(), "sessions", sessionId, "results");
  const entries = await fs.readdir(resultsRoot, { withFileTypes: true }).catch(() => []);
  let executions = 0;
  let mcpExecutions = 0;
  let cliExecutions = 0;
  let rawTokens = 0;
  let returnedTokens = 0;
  let durationMs = 0;
  let reducerMs = 0;
  let reducedResults = 0;
  let retrievalCount = 0;
  let mcpRetrievalCount = 0;

  for (const entry of entries.filter((item) => item.isDirectory())) {
    const paths = store.paths(sessionId, entry.name);
    try {
      const execution = JSON.parse(await fs.readFile(paths.metadata, "utf8")) as CommandExecution;
      executions += 1;
      durationMs += execution.durationMs;
      if (execution.source === "mcp") mcpExecutions += 1;
      if (execution.source === "cli") cliExecutions += 1;
    } catch {
      // Incomplete/expired metadata is ignored.
    }

    try {
      const result = JSON.parse(await fs.readFile(paths.reduced, "utf8")) as ManaResult;
      rawTokens += result.rawTokenEstimate;
      returnedTokens += result.returnedTokenEstimate;
      reducerMs += result.reducerMs ?? 0;
      reducedResults += 1;
    } catch {
      // Passthrough commands intentionally have no reduced result.
    }
  }


  try {
    const retrievalFile = path.join(store.getHome(), "sessions", sessionId, "retrievals.jsonl");
    const content = await fs.readFile(retrievalFile, "utf8");
    const lines = content.split(/\r?\n/).filter(Boolean);
    retrievalCount = lines.length;
    for (const line of lines) {
      try {
        const event = JSON.parse(line) as { source?: string };
        if (event.source === "mcp") mcpRetrievalCount += 1;
      } catch {
        // A malformed historical line still counts as a retrieval, but not as MCP.
      }
    }
  } catch {
    retrievalCount = 0;
    mcpRetrievalCount = 0;
  }

  const savedTokens = Math.max(rawTokens - returnedTokens, 0);
  return {
    sessionId,
    executions,
    mcpExecutions,
    cliExecutions,
    rawTokens,
    returnedTokens,
    savedTokens,
    reductionPercent: rawTokens > 0 ? Number(((savedTokens / rawTokens) * 100).toFixed(1)) : 0,
    averageExecutionMs: executions > 0 ? Math.round(durationMs / executions) : 0,
    averageReducerMs: reducedResults > 0 ? Math.round((reducerMs / reducedResults) * 10) / 10 : 0,
    reducedResults,
    retrievalCount,
    mcpRetrievalCount,
    retrievalRatePercent: reducedResults > 0 ? Number(((retrievalCount / reducedResults) * 100).toFixed(1)) : 0,
  };
}
