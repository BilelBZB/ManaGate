import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEAD_OWNER_GRACE_MS, withFileLock } from "../src/core/locking/file-lock.js";

test("stale lock from dead PID is reclaimed", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-lock-"));
  const lock = path.join(dir, "test.lock");
  await fs.writeFile(lock, "999999999\n");
  const old = new Date(Date.now() - 2 * DEAD_OWNER_GRACE_MS);
  await fs.utimes(lock, old, old);
  const value = await withFileLock(lock, async () => 42, { timeoutMs: 500, staleMs: 60_000 });
  assert.equal(value, 42);
  await assert.rejects(fs.stat(lock));
  await fs.rm(dir, { recursive: true, force: true });
});

test("an old lock owned by a live process is never reclaimed", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-lock-live-"));
  const lock = path.join(dir, "test.lock");
  await fs.writeFile(lock, `${process.pid}\n`);
  const old = new Date(Date.now() - 60_000);
  await fs.utimes(lock, old, old);

  await assert.rejects(
    withFileLock(lock, async () => 42, { timeoutMs: 60, retryMs: 10, staleMs: 1 }),
    /Timed out waiting for lock/,
  );
  assert.equal((await fs.stat(lock)).isFile(), true);
  await fs.rm(dir, { recursive: true, force: true });
});

test("a collision inside a critical section never reruns that operation",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-lock-body-"));
  let calls=0;
  await assert.rejects(withFileLock(path.join(dir,"once.lock"),async()=>{calls++;throw Object.assign(Error("inner collision"),{code:"EEXIST"});}),/inner collision/);
  assert.equal(calls,1);
});

test("a fresh lock of a dead PID waits for the grace period", async () => {
  // The owner may have just released and exited while a new owner recreated the lock.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-lock-fresh-"));
  const lock = path.join(dir, "test.lock");
  await fs.writeFile(lock, "999999999\n");
  await assert.rejects(withFileLock(lock, async () => 42, { timeoutMs: 100, retryMs: 10, staleMs: 60_000 }), /Timed out waiting for lock/);
  assert.equal((await fs.stat(lock)).isFile(), true);
  assert.equal(await withFileLock(lock, async () => 43, { timeoutMs: 3 * DEAD_OWNER_GRACE_MS, retryMs: 25, staleMs: 60_000 }), 43);
  await fs.rm(dir, { recursive: true, force: true });
});
