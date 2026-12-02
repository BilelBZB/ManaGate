import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionStateStore } from "../src/core/state/store.js";

function mavenResult(sessionId: string, resultId: string, status: "PASS" | "FAIL") {
  return {
    resultId,
    sessionId,
    kind: "MAVEN",
    status,
    text: "x",
    rawTokenEstimate: 10,
    returnedTokenEstimate: 1,
    lossy: true,
    retrievable: true,
  } as const;
}

test("state emits full header on change then compact unchanged marker", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-state-"));
  const store = new SessionStateStore(home);
  await store.recordResult(mavenResult("S1", "ABC123", "FAIL"));
  const first = await store.renderHeader("S1");
  const second = await store.renderHeader("S1");
  assert.match(first, /\[MANA STATE\]/);
  assert.match(first, /build=FAIL/);
  assert.match(second, /MANA STATE unchanged/);
  await fs.rm(home, { recursive: true, force: true });
});
