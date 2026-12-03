import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import {promises as fs} from "node:fs";
import {ResultStore} from "../src/core/storage/store.js";
import {sessionPolicy} from "../src/core/context/session-policy.js";

test("session policy falls back on missing and negative evidence, counting retrieval overhead once",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-policy-"));
  try{
    const store=new ResultStore(path.join(root,"mana"));
    const first=await sessionPolicy(root,store);
    assert.equal(first.profile,"context");
    const result=await store.create(first.session,"AA000001");
    await store.writeJson(result.reduced,{kind:"GIT",rawTokenEstimate:700,returnedTokenEstimate:200,delivery:{tokens:200,headerTokens:12}});
    assert.equal((await sessionPolicy(root,store)).profile,"developer");
    await fs.writeFile(path.join(store.getHome(),"sessions",first.session,"retrievals.jsonl"),JSON.stringify({operation:"schema",source:"mcp",tokens:510})+"\n");
    const next=await sessionPolicy(root,store);
    assert.equal(next.profile,"context");
    assert.equal(next.net,-10);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
