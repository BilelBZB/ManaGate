import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { SessionStateStore } from "../src/core/state/store.js";

test("checkpoint survives restart, retains a concurrent goal, and detects edits and branches", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-checkpoint-"));
  const home=path.join(temp,"home"), cwd=path.join(temp,"repo");
  try {
    await fs.mkdir(cwd);
    const git=(...args:string[])=>execFileSync("git",args,{cwd,stdio:"ignore"});
    git("init","-b","main");
    await fs.writeFile(path.join(cwd,"example.ts"),"let count = 0;\n");
    git("add","example.ts");
    git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-m","fixture");
    const store=new SessionStateStore(home);
    await Promise.all([store.setGoal("S123","check counters"), store.checkpoint("S123",cwd,["example.ts"])]);
    assert.equal((await store.read("S123")).goal,"check counters");
    const fresh=new SessionStateStore(home);
    assert.equal((await fresh.resume("S123",cwd)).stale,false);
    git("switch","-c","other");
    assert.equal((await fresh.resume("S123",cwd)).stale,true);
    await fs.writeFile(path.join(cwd,"example.ts"),"let count = 1;\n");
    assert.deepEqual((await fresh.resume("S123",cwd)).changedFiles,["example.ts"]);
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});
