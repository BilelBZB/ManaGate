import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { ResultStore } from "../src/core/storage/store.js";
import { sessionPolicy } from "../src/core/context/session-policy.js";

test("automatic tool exposure requires attributable MCP savings and prices reconnection", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mana-policy-"));
  const store = new ResultStore(path.join(root, "mana"));
  try {
    const first = await sessionPolicy(root, store);
    assert.equal(first.profile, "context");
    const result = await store.create(first.session, "AA000001");
    await store.writeJson(result.reduced, { kind: "GIT", rawTokenEstimate: 700, returnedTokenEstimate: 200,
      delivery: { tokens: 200, headerTokens: 12 } });
    assert.equal((await sessionPolicy(root, store)).net, 500);
    assert.equal((await sessionPolicy(root, store)).profile, "context"); // Legacy, source unknown.
    await store.writeJson(result.metadata, { source: "cli" });
    assert.equal((await sessionPolicy(root, store)).profile, "context");
    await store.writeJson(result.metadata, { source: "mcp" });
    const check = () => sessionPolicy(root, store);
    assert.equal((await check()).reason, "unpriced-run-schema");
    const ledger = path.join(store.getHome(), "sessions", first.session, "retrievals.jsonl");
    const event = (operation: string, tokens: number, schemaIncludesRun?: boolean) =>
      fs.appendFile(ledger, JSON.stringify({ operation, source: "mcp", tokens, schemaIncludesRun }) + "\n");
    await event("schema", 15, false);
    await event("schema", 10); // Older receipt does not identify which tools were exposed.
    assert.equal((await check()).profile, "context");
    await event("schema", 100, true);
    assert.equal((await check()).profile, "developer");
    await event("grep", 200);
    await fs.appendFile(ledger, JSON.stringify({ operation: "around", source: "cli", resultId: "AA000001", tokens: 75 }) + "\n");
    const equal = await check();
    assert.equal(equal.profile, "context");
    assert.equal(equal.mcp.net, 100);
    assert.equal(equal.net, 100);
    await event("schema", -50, true);
    assert.equal((await check()).reason, "insufficient-measurements");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
