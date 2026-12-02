import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { collectSessionStats } from "../src/core/metrics/stats.js";
import { ResultStore } from "../src/core/storage/store.js";

async function writeResult(store: ResultStore, sessionId: string, resultId: string): Promise<void> {
  const paths = await store.create(sessionId, resultId);
  await Promise.all([
    fs.writeFile(paths.stdout, "raw output"),
    fs.writeFile(paths.stderr, ""),
    store.writeJson(paths.metadata, {
      id: resultId,
      sessionId,
      source: "mcp",
      executable: "mvn",
      args: ["test"],
      cwd: process.cwd(),
      exitCode: 0,
      signal: null,
      durationMs: 20,
      startedAt: "2026-09-07T12:00:00.000Z",
      finishedAt: "2026-09-07T12:00:00.020Z",
      stdoutPath: paths.stdout,
      stderrPath: paths.stderr,
      normalizedEnvironment: {},
      securityClass: "NORMAL",
      timedOut: false,
    }),
    store.writeJson(paths.reduced, {
      resultId,
      sessionId,
      kind: "MAVEN",
      status: "PASS",
      text: "PASS",
      rawTokenEstimate: 100,
      returnedTokenEstimate: 10,
      lossy: true,
      retrievable: true,
      reducerMs: 2,
    }),
  ]);
}

test("stats distinguish MCP retrievals from total retrievals", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-stats-"));
  const store = new ResultStore(home);
  await writeResult(store, "S1", "ABCDEF22");
  await store.recordRetrieval("S1", "ABCDEF22", "grep", "mcp");
  await store.recordRetrieval("S1", "ABCDEF22", "around", "cli");

  const stats = await collectSessionStats("S1", store);
  assert.equal(stats.retrievalCount, 2);
  assert.equal(stats.mcpRetrievalCount, 1);
  assert.equal(stats.retrievalRatePercent, 200);
  assert.equal(stats.mcpExecutions, 1);

  await fs.rm(home, { recursive: true, force: true });
});
