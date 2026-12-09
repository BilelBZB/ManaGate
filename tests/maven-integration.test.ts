import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { executeManaCommand } from "../src/core/execution/execute.js";
import { SessionStateStore } from "../src/core/state/store.js";
import { ResultStore } from "../src/core/storage/store.js";

/**
 * Creates a tiny Maven-wrapper impostor used to exercise the complete Mana pipeline
 * without requiring Maven itself in the test environment.
 */
async function createFakeMavenWrapper(workspace: string): Promise<string> {
  const wrapper = path.join(workspace, "mvnw");
  // validate places TMPDIR inside the ESM repository on Unix. Dynamic imports work
  // both in its extensionless wrapper and in the Windows .cjs fixture.
  const script = `#!/usr/bin/env node\n` +
    `(async () => {\n` +
    `const fs = await import("node:fs");\n` +
    `const path = await import("node:path");\n` +
    `fs.appendFileSync(path.join(process.cwd(), "launches.txt"), "1");\n` +
    `fs.writeFileSync(path.join(process.cwd(), "seen-args.txt"), process.argv.slice(2).join(" "));\n` +
    `const reports = path.join(process.cwd(), "target", "surefire-reports");\n` +
    `fs.mkdirSync(reports, { recursive: true });\n` +
    `fs.writeFileSync(path.join(reports, "TEST-com.example.EndToEndTest.xml"), ` +
      "`<testsuite name=\\\"com.example.EndToEndTest\\\" tests=\\\"2\\\" failures=\\\"0\\\" errors=\\\"0\\\" skipped=\\\"0\\\"><testcase classname=\\\"com.example.EndToEndTest\\\" name=\\\"one\\\"/><testcase classname=\\\"com.example.EndToEndTest\\\" name=\\\"two\\\"/></testsuite>`" + `);\n` +
    `for (let i = 0; i < 400; i++) console.log(\"[INFO] verbose build line \" + i);\n` +
    `console.log("[WARNING] sample"); console.log("[WARNING] sample");\n` +
    `console.log(\"[INFO] BUILD SUCCESS\");\n` +
    `})().catch(error => { console.error(error); process.exitCode = 1; });\n`;
  if(process.platform==="win32") {
    await fs.writeFile(path.join(workspace,"fixture.cjs"),script);
    await fs.writeFile(wrapper+".cmd",`@"${process.execPath}" "%~dp0fixture.cjs" %*\r\n`);
    return wrapper+".cmd";
  }
  await fs.writeFile(wrapper, script, { mode: 0o755 });
  await fs.chmod(wrapper, 0o755);
  return wrapper;
}

test("executeManaCommand performs Maven strategy, runner, fresh Surefire reduction and state update", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-maven-e2e-home-"));
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "mana-maven-e2e-work-"));
  const store = new ResultStore(home);
  const wrapper = await createFakeMavenWrapper(workspace);

  try {
    const outcome = await executeManaCommand(
      { executable: wrapper, args: ["test"], cwd: workspace },
      { sessionId: "SMAVENE2E", source: "cli", store },
    );

    assert.equal(await fs.readFile(path.join(workspace,"launches.txt"),"utf8"),"1");
    assert.equal(outcome.exitCode, 0);
    assert.equal(outcome.passthrough, false);
    assert.ok(outcome.result);
    assert.equal(outcome.result.kind, "MAVEN");
    assert.equal(outcome.result.status, "PASS");
    assert.match(outcome.result.text, /tests=2 failed=0 skipped=0/);
    assert.ok(outcome.result.returnedTokenEstimate < outcome.result.rawTokenEstimate);

    assert.match(outcome.result.text,/\[WARNING\] sample \(x2\)/);
    const seenArgs = await fs.readFile(path.join(workspace, "seen-args.txt"), "utf8");
    assert.match(seenArgs, /(?:^|\s)-B(?:\s|$)/);
    assert.match(seenArgs, /(?:^|\s)test(?:\s|$)/);

    const state = await new SessionStateStore(home).read("SMAVENE2E");
    assert.equal(state.lastBuild?.status, "PASS");
    assert.equal(state.lastBuild?.resultId, outcome.result.resultId);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(workspace, { recursive: true, force: true });
  }
});
