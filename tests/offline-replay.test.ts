import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {promisify} from "node:util";

test("offline replay uses only synthetic listed sessions under a no-child permission boundary",async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),"mana-replay-test-"));
  const {stdout}=await promisify(execFile)(process.execPath,["--permission","--allow-fs-read=*","--allow-fs-write="+root,
    "benchmarks/replay/selftest.mjs",root],{timeout:180000});
  assert.match(stdout,/deterministic reports passed/);
});
