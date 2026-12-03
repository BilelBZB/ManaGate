import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runCommand } from "../src/core/process/runner.js";
import { ResultStore } from "../src/core/storage/store.js";

test("runner preserves stdout, stderr and exact exit code", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-test-"));
  const store = new ResultStore(home);
  const fixture = path.resolve("tests/fixtures/exit-7.mjs");
  const execution = await runCommand(
    { executable: process.execPath, args: [fixture], cwd: process.cwd() },
    { sessionId: "STEST", source: "cli", store },
  );

  assert.equal(execution.exitCode, 7);
  assert.equal(execution.source, "cli");
  assert.match(await fs.readFile(execution.stdoutPath, "utf8"), /runner-stdout/);
  assert.match(await fs.readFile(execution.stderrPath, "utf8"), /runner-stderr/);
  await fs.rm(home, { recursive: true, force: true });
});

test("runner marks timeout and terminates a non-ending finite process", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-timeout-"));
  const store = new ResultStore(home);
  const fixture = path.resolve("tests/fixtures/timeout.mjs");
  const execution = await runCommand(
    { executable: process.execPath, args: [fixture], cwd: process.cwd() },
    { sessionId: "STEST", source: "cli", store, timeoutMs: 1_500, killGraceMs: 100 },
  );
  assert.equal(execution.timedOut, true);
  assert.match(await fs.readFile(execution.stdoutPath, "utf8"), /started/);
  await fs.rm(home, { recursive: true, force: true });
});

test("runner redacts secret-bearing command arguments in persisted metadata", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-meta-redact-"));
  const store = new ResultStore(home);
  const fixture = path.resolve("tests/fixtures/exit-7.mjs");
  const secretArg = "postgresql://alice:super-secret@example.test/db";
  const execution = await runCommand(
    { executable: process.execPath, args: [fixture, secretArg], cwd: process.cwd() },
    { sessionId: "STEST", source: "cli", store },
  );
  const metadata = await fs.readFile(store.paths("STEST", execution.id).metadata, "utf8");
  assert.equal(metadata.includes("super-secret"), false);
  assert.match(metadata, /alice:\[REDACTED\]@/);
  await fs.rm(home, { recursive: true, force: true });
});

test("runner redacts separate sensitive flag values in persisted metadata", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-meta-flag-redact-"));
  const store = new ResultStore(home);
  const fixture = path.resolve("tests/fixtures/exit-7.mjs");
  const execution = await runCommand(
    { executable: process.execPath, args: [fixture, "--password", "super-secret-value"], cwd: process.cwd() },
    { sessionId: "STEST", source: "cli", store },
  );
  const metadata = await fs.readFile(store.paths("STEST", execution.id).metadata, "utf8");
  assert.equal(metadata.includes("super-secret-value"), false);
  assert.match(metadata, /--password/);
  assert.match(metadata, /\[REDACTED\]/);
  await fs.rm(home, { recursive: true, force: true });
});

test("runner records a spawn failure as UNKNOWN-compatible metadata without hanging", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-spawn-error-"));
  const store = new ResultStore(home);
  const execution = await runCommand(
    { executable: `mana-command-that-does-not-exist-${Date.now()}`, args: [], cwd: process.cwd() },
    { sessionId: "STEST", source: "cli", store, timeoutMs: 2_000 },
  );
  assert.equal(execution.exitCode, null);
  assert.equal(execution.signal, null);
  assert.match(await fs.readFile(execution.stderrPath, "utf8"), /ENOENT|not found/i);
  await fs.rm(home, { recursive: true, force: true });
});

test("Windows timeout also terminates the child process launched by the timed command",{skip:process.platform!=="win32"},async()=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-timeout-tree-"));
  const file=path.join(home,"child.pid");
  try{
    const execution=await runCommand({executable:process.execPath,args:[path.resolve("tests/fixtures/timeout-tree.mjs"),file],cwd:home},
      {sessionId:"TEST",source:"cli",store:new ResultStore(home),timeoutMs:2200});
    assert.equal(execution.timedOut,true);
    const pid=Number(await fs.readFile(file,"utf8"));
    assert.ok(Number.isInteger(pid)&&pid>0);
    assert.throws(()=>process.kill(pid,0),{code:"ESRCH"});
  }finally{await fs.rm(home,{recursive:true,force:true});}
});
