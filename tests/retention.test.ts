import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pruneManaStore } from "../src/core/storage/retention.js";

test("retention removes expired results across sessions", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-"));
  const oldResult = path.join(home, "sessions", "S1", "results", "OLD123");
  const newResult = path.join(home, "sessions", "S2", "results", "NEW123");
  await fs.mkdir(oldResult, { recursive: true });
  await fs.mkdir(newResult, { recursive: true });
  await fs.writeFile(path.join(oldResult, "stdout.log"), "old");
  await fs.writeFile(path.join(newResult, "stdout.log"), "new");
  const oldDate = new Date(Date.now() - 10 * 86_400_000);
  await fs.utimes(oldResult, oldDate, oldDate);

  await pruneManaStore(home, { maxAgeDays: 2, maxSizeBytes: 10_000 });
  await assert.rejects(fs.stat(oldResult));
  assert.equal((await fs.stat(newResult)).isDirectory(), true);
  await fs.rm(home, { recursive: true, force: true });
});
