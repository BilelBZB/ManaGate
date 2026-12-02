import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ResultStore } from "../src/core/storage/store.js";

async function writeMetadata(store: ResultStore, sessionId: string, resultId: string, finishedAt: string): Promise<void> {
  const paths = await store.create(sessionId, resultId);
  await Promise.all([
    fs.writeFile(paths.stdout, "x"),
    fs.writeFile(paths.stderr, ""),
    store.writeJson(paths.metadata, {
      id: resultId,
      sessionId,
      source: "cli",
      executable: "node",
      args: [],
      cwd: process.cwd(),
      exitCode: 0,
      signal: null,
      durationMs: 1,
      startedAt: finishedAt,
      finishedAt,
      stdoutPath: paths.stdout,
      stderrPath: paths.stderr,
      normalizedEnvironment: {},
      securityClass: "NORMAL",
      timedOut: false,
    }),
  ]);
}

test("last alias follows execution time, not LRU touch time", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-store-"));
  const store = new ResultStore(home);
  await writeMetadata(store, "S1", "AAAAAA22", "2026-01-01T00:00:00.000Z");
  await writeMetadata(store, "S1", "BBBBBB33", "2026-01-01T00:01:00.000Z");

  assert.equal(await store.resolveResultId("S1", "AAAA"), "AAAAAA22");
  assert.equal(await store.resolveResultId("S1", "last"), "BBBBBB33");
  await fs.rm(home, { recursive: true, force: true });
});

test("result directory creation is exclusive", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-store-"));
  const store = new ResultStore(home);
  await store.create("S1", "ABCDEF22");
  await assert.rejects(store.create("S1", "ABCDEF22"), (error: unknown) => (error as NodeJS.ErrnoException).code === "EEXIST");
  await fs.rm(home, { recursive: true, force: true });
});
