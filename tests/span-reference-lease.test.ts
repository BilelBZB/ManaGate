import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { observe } from "../src/core/execution/observe.js";
import { pruneManaStore } from "../src/core/storage/retention.js";
import { ResultStore } from "../src/core/storage/store.js";
import { createShortId } from "../src/core/storage/ids.js";

/**
 * A span pointer names an earlier result, and size-based eviction removes the oldest first.
 *
 * The oldest result is exactly the one a pointer is most likely to name, so without a hold the
 * store evicts the text the model was told it could read back. The delivery now leases every result
 * it references, for as long as the pointer is valid.
 */
test("a result named by a span pointer survives size pressure, and stays readable", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-span-lease-"));
  const previousBudget = process.env.MANA_CONTEXT_BUDGET;
  process.env.MANA_CONTEXT_BUDGET = "16384";
  try {
    const store = new ResultStore(dir);
    const session = "SLEASE";
    const run = (args: string[], stdout: string) =>
      observe(
        {
          executable: "inventory-export", args, stdout, stderr: "",
          exitCode: 0, timedOut: false,
          startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
        },
        dir, session, store,
      );
    const lines = Array.from({ length: 120 }, (_, i) => "component inventory key SKU-" + i + " warehouse north");
    const first = await run(["--all"], lines.join("\n") + "\n");
    assert.equal(first.delivery?.mode, "full", JSON.stringify(first.delivery));
    const again = await run(["--all", "--verbose"], lines.join("\n") + "\ncomponent inventory total 120 rows\n");
    assert.equal(again.delivery?.mode, "spans", JSON.stringify(again.delivery));
    const pointer = /\[↑\d+L same as result ([0-9A-Z]{8})/.exec(again.text);
    assert.ok(pointer, "no pointer in " + again.text.slice(0, 160));
    assert.equal(pointer[1], first.resultId);

    // The referenced result is the older of the two, so a size-based eviction would take it first.
    const referenced = store.paths(session, first.resultId).directory;
    const other = store.paths(session, again.resultId).directory;
    const older = (await fs.stat(referenced)).mtimeMs, newer = (await fs.stat(other)).mtimeMs;
    assert.ok(older <= newer, "the referenced result is not the oldest, the test proves nothing");

    // Squeeze the store well below what it holds.
    await pruneManaStore(dir, { maxAgeDays: 14, maxSizeBytes: 1024 });
    assert.ok(await fs.stat(referenced).catch(() => null), "the referenced result was evicted");
    const reduced = JSON.parse(await fs.readFile(store.paths(session, first.resultId).reduced, "utf8")) as {text: string};
    assert.ok(reduced.text.includes(lines[59]!), "the referenced text is no longer readable");

    // Nothing holds the newer, unreferenced result, so pressure is still relieved somewhere.
    assert.equal(await fs.stat(other).catch(() => null), null, "eviction did nothing at all");
  } finally {
    if (previousBudget === undefined) delete process.env.MANA_CONTEXT_BUDGET;
    else process.env.MANA_CONTEXT_BUDGET = previousBudget;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/**
 * The lease file names a result, and result ids are not hexadecimal.
 *
 * `createShortId` draws from an unambiguous 32-character alphabet, so most ids contain letters
 * past F. Retention used to recognise only `[0-9A-F]{8}`, which silently ignored every lease
 * written for a result the TypeScript side created.
 */
test("retention honours a lease whatever letters the result id uses", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-lease-alphabet-"));
  try {
    const store = new ResultStore(dir);
    const session = "SALPHA";
    // An id from the real generator, forced to contain letters past F.
    const id = "WXYZ" + createShortId(4);
    const results = path.join(dir, "sessions", session, "results", id);
    await fs.mkdir(results, { recursive: true });
    await fs.writeFile(path.join(results, "stdout.log"), "x".repeat(8192));
    await store.lease(session, id, 30 * 60 * 1000);

    await pruneManaStore(dir, { maxAgeDays: 14, maxSizeBytes: 1024 });
    assert.ok(await fs.stat(results).catch(() => null), "a lease on " + id + " was ignored");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
