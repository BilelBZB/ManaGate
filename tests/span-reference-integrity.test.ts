import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { observe } from "../src/core/execution/observe.js";
import { ResultStore } from "../src/core/storage/store.js";

async function store() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-span-integrity-"));
  return { dir, store: new ResultStore(dir) };
}

const run = (dir: string, store: ResultStore, session: string, args: string[], stdout: string) =>
  observe(
    {
      executable: "inventory-export", args, stdout, stderr: "",
      exitCode: 0, timedOut: false,
      startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
    },
    dir, session, store,
  );

const pointers = (text: string) => [...text.matchAll(/same as result ([0-9A-Z]{8})/g)].map((m) => m[1]!);

const budgeted = async (body: () => Promise<void>) => {
  const previous = process.env.MANA_CONTEXT_BUDGET;
  process.env.MANA_CONTEXT_BUDGET = "16384";
  try { await body(); } finally {
    if (previous === undefined) delete process.env.MANA_CONTEXT_BUDGET;
    else process.env.MANA_CONTEXT_BUDGET = previous;
  }
};

test("one delivery can point at several earlier results, and leases all of them", async () => {
  const { dir, store: results } = await store();
  await budgeted(async () => {
    const session = "SMULTI";
    const blockA = Array.from({ length: 130 }, (_, i) => "component alpha key SKU-" + i + " warehouse north").join("\n");
    const blockB = Array.from({ length: 130 }, (_, i) => "component beta key SKU-" + i + " warehouse south").join("\n");
    const first = await run(dir, results, session, ["--alpha"], blockA + "\n");
    const second = await run(dir, results, session, ["--beta"], blockB + "\n");
    assert.equal(first.delivery?.mode, "full", JSON.stringify(first.delivery));
    assert.equal(second.delivery?.mode, "full", JSON.stringify(second.delivery));

    // A third observation repeating both runs must name both of them, not just the nearest.
    const both = await run(dir, results, session, ["--all"], blockA + "\n" + blockB + "\ncomponent inventory total 260 rows\n");
    assert.equal(both.delivery?.mode, "spans", JSON.stringify(both.delivery));
    assert.equal(both.rawStreams, undefined, "the CLI must emit the selected pointers");
    const named = pointers(both.text).sort();
    assert.deepEqual(named, [first.resultId, second.resultId].sort(), both.text.slice(0, 300));

    // Both are held, so neither can be evicted while the pointers stand.
    const leases = await fs.readdir(path.join(dir, "sessions", session, "leases"));
    for (const id of named) {
      assert.ok(leases.some((name) => name.startsWith(id + ".")), "no lease for " + id + " in " + leases.join(", "));
    }
  });
  await fs.rm(dir, { recursive: true, force: true });
});

/**
 * A pointer is a claim about text the model has already seen. If the stored copy no longer matches
 * what was delivered, the claim cannot be checked, so the observation is delivered in full instead.
 */
test("evidence that no longer matches what was delivered is never referenced", async () => {
  const { dir, store: results } = await store();
  await budgeted(async () => {
    const session = "SALTERED";
    const lines = Array.from({ length: 120 }, (_, i) => "component inventory key SKU-" + i + " warehouse north");
    const first = await run(dir, results, session, ["--all"], lines.join("\n") + "\n");
    assert.equal(first.delivery?.mode, "full", JSON.stringify(first.delivery));

    // Someone rewrote the stored copy: one line differs from what the model was shown.
    const reduced = results.paths(session, first.resultId).reduced;
    const stored = JSON.parse(await fs.readFile(reduced, "utf8")) as {text: string};
    stored.text = stored.text.replace("SKU-59", "SKU-tampered");
    await results.writeJson(reduced, stored);

    const again = await run(dir, results, session, ["--all", "--verbose"], lines.join("\n") + "\ncomponent inventory total 120 rows\n");
    assert.notEqual(again.delivery?.mode, "spans", "a pointer was issued against altered evidence");
    assert.deepEqual(pointers(again.text), [], again.text.slice(0, 200));
    assert.ok(again.text.includes("SKU-59"), "the observation was not delivered in full");
  });
  await fs.rm(dir, { recursive: true, force: true });
});

test("two deliveries racing on one session both land, and the ledger keeps both", async () => {
  const { dir, store: results } = await store();
  await budgeted(async () => {
    const session = "SRACE";
    const lines = Array.from({ length: 130 }, (_, i) => "component inventory key SKU-" + i + " warehouse north");
    const seed = await run(dir, results, session, ["--all"], lines.join("\n") + "\n");
    assert.equal(seed.delivery?.mode, "full", JSON.stringify(seed.delivery));

    const [left, right] = await Promise.all([
      run(dir, results, session, ["--left"], lines.join("\n") + "\nleft tail line\n"),
      run(dir, results, session, ["--right"], lines.join("\n") + "\nright tail line\n"),
    ]);
    for (const [name, outcome] of [["left", left], ["right", right]] as const) {
      assert.ok(outcome.delivery, name + " produced no delivery");
      assert.ok(outcome.text.length > 0, name + " produced no text");
      // Whatever each chose, it must not claim a pointer whose target it did not verify.
      for (const id of pointers(outcome.text)) {
        assert.ok(await fs.stat(results.paths(session, id).reduced).catch(() => null), name + " points at a missing " + id);
      }
    }
    const state = JSON.parse(await fs.readFile(path.join(dir, "sessions", session, "state.json"), "utf8")) as
      {observations?: {id: string}[]};
    const ids = (state.observations ?? []).map((o) => o.id);
    for (const outcome of [seed, left, right]) {
      assert.ok(ids.includes(outcome.resultId), "the ledger lost " + outcome.resultId + ": " + ids.join(", "));
    }
  });
  await fs.rm(dir, { recursive: true, force: true });
});
