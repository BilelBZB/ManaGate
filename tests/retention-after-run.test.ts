import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { executeManaCommand } from "../src/core/execution/execute.js";
import { observe } from "../src/core/execution/observe.js";
import { ResultStore } from "../src/core/storage/store.js";

/**
 * Break retention deterministically, without touching anything else.
 *
 * `pruneIfDue` reads `.last-prune`, and writes it back after pruning. A directory at that path
 * makes the read fail, which it tolerates, and then the write fail with EISDIR, which it does not.
 * EISDIR is not one of the codes `storageDenied` recognises, so on the previous code it came out
 * of the runner raw.
 */
async function breakRetention(home: string) {
  await fs.mkdir(path.join(home, ".last-prune"), { recursive: true });
}

/** A command that records each of its own runs, so a replay is visible. */
async function countingCommand(workspace: string) {
  const script = path.join(workspace, "run-once.mjs");
  const ledger = path.join(workspace, "runs.txt");
  await fs.writeFile(
    script,
    [
      'import {appendFileSync} from "node:fs";',
      "appendFileSync(" + JSON.stringify(ledger) + ', "x");',
      'process.stdout.write("inventory line one\\ninventory line two\\n");',
      'process.stderr.write("SQLSTATE 42P01 relation absent\\n");',
      "process.exit(3);",
    ].join("\n"),
    "utf8",
  );
  return { script, ledger };
}

/**
 * Retention is housekeeping. Once a command has run, its exit code and its streams are facts, and
 * a failure to tidy the store afterwards must not turn them into an error the caller may answer by
 * running the command again.
 */
test("a retention failure after the run keeps the exit code and the streams, and runs once", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-run-home-"));
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-run-work-"));
  try {
    const store = new ResultStore(home);
    const { script, ledger } = await countingCommand(workspace);
    await breakRetention(home);

    const outcome = await executeManaCommand(
      { executable: process.execPath, args: [script], cwd: workspace },
      { sessionId: "SRETENTION", source: "cli", store },
    );

    assert.equal(outcome.exitCode, 3, "the real exit code was lost");
    assert.ok(outcome.result, "no result was returned");
    assert.match(outcome.result!.text + "", /42P01/, "the diagnostic was lost");
    assert.equal(await fs.readFile(ledger, "utf8"), "x", "the command ran more than once");

    // The evidence is on disk and readable, even though the store was not tidied.
    const paths = store.paths("SRETENTION", outcome.result!.resultId);
    assert.match(await fs.readFile(paths.stdout, "utf8"), /inventory line one/);
    assert.match(await fs.readFile(paths.stderr, "utf8"), /42P01/);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("a retention failure does not lose a client observation either", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-observe-home-"));
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-observe-work-"));
  try {
    const store = new ResultStore(home);
    await breakRetention(home);
    const result = await observe(
      {
        executable: "inventory-export", args: ["--all"],
        stdout: "inventory line one\ninventory line two\n",
        stderr: "SQLSTATE 42P01 relation absent\n",
        exitCode: 1, timedOut: false,
        startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
      },
      workspace, "SOBSERVE", store,
    );
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /42P01/);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(workspace, { recursive: true, force: true });
  }
});
