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

test("slow workspace evidence does not hold the session lock against a goal update", async t => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-checkpoint-evidence-"));
  const home=path.join(temp,"home"), cwd=path.join(temp,"repo");
  await fs.mkdir(cwd);
  const git=(...args:string[])=>execFileSync("git",args,{cwd,stdio:"ignore"});
  git("init","-b","main");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-m","fixture");
  const original=fs.realpath.bind(fs);
  let enter!:()=>void, finish!:()=>void;
  const entered=new Promise<void>(resolve=>{enter=resolve;});
  const release=new Promise<void>(resolve=>{finish=resolve;});
  t.mock.method(fs,"realpath",async (p:string,...args:[])=>{
    if(p===cwd){enter();await release;}
    return original(p,...args);
  });
  const store=new SessionStateStore(home);
  const pending=store.checkpoint("S123",cwd,[]);
  try{
    await entered;
    // The delay is controlled by a handshake. Check immediately, without a timing threshold.
    const exists=await fs.stat(path.join(home,"sessions","S123",".state.lock")).then(()=>true,(e:NodeJS.ErrnoException)=>{
      if(e.code==="ENOENT")return false;throw e;
    });
    assert.equal(exists,false,"checkpoint held the session lock during workspace evidence");
    await store.setGoal("S123","updated during capture");
  }finally{finish();await pending;}
  assert.equal((await store.read("S123")).goal,"updated during capture");
  assert.equal((await pending).goal,"updated during capture");
});
