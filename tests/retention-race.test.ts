import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pruneManaStore } from "../src/core/storage/retention.js";
import { ResultStore } from "../src/core/storage/store.js";

/**
 * Retention walks a live store: it lists a directory and then stats what it listed. A writer
 * publishing a result, or another prune evicting one, can remove an entry in between. The walk
 * must then treat the entry as gone, not abort the whole pass, or a single concurrent command
 * leaves the store permanently over quota.
 */
test("pruning a store under concurrent writes and evictions never fails", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-race-"));
  const store = new ResultStore(home);
  const session = "RACE";
  const kept = path.join(home, "sessions", session, "results", "KEEP0001");
  await fs.mkdir(kept, { recursive: true });
  await fs.writeFile(path.join(kept, "stdout.log"), "x".repeat(4096));

  let stop = false;
  // writeJson publishes through a temp file, so the directory listing and the stat that follows
  // it see different contents on nearly every pass.
  const writer = (async () => {
    while (!stop) await store.writeJson(path.join(kept, "reduced.json"), { n: Math.random() });
  })();
  // A second remover churns whole result directories, which is the entry retention stats itself.
  const remover = (async () => {
    for (let n = 0; !stop; n++) {
      const churn = path.join(home, "sessions", session, "results", "CHURN" + String(n % 8).padStart(3, "0"));
      await fs.mkdir(churn, { recursive: true }).catch(() => undefined);
      await fs.writeFile(path.join(churn, "stdout.log"), "y".repeat(1024)).catch(() => undefined);
      await fs.rm(churn, { recursive: true, force: true }).catch(() => undefined);
    }
  })();

  const errors: string[] = [];
  for (let pass = 0; pass < 400; pass++) {
    try {
      await pruneManaStore(home, { maxAgeDays: 14, maxSizeBytes: 1 << 30 });
    } catch (error) {
      errors.push((error as NodeJS.ErrnoException).code ?? String(error));
    }
  }
  stop = true;
  await Promise.all([writer, remover]);
  assert.deepEqual(errors, [], "prune aborted on a concurrent change");
  assert.equal((await fs.stat(kept)).isDirectory(), true);
  await fs.rm(home, { recursive: true, force: true });
});
