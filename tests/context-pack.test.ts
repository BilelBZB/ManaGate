import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { SessionStateStore } from "../src/core/state/store.js";
import type { ManaResult } from "../src/domain/types.js";
import { countTokens } from "../src/core/metrics/tokenizer.js";

const result=(id:string,text:string,status:ManaResult["status"]="PASS"):ManaResult=>({
  resultId:id,sessionId:"TEST",kind:"GENERIC",status,text,rawTokenEstimate:0,returnedTokenEstimate:0,lossy:false,retrievable:true,
});
test("Claude budget selection persists largest-first replacement, frozen prefixes and critical evidence",async()=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-pack-"));
  try {
    const store=new SessionStateStore(home);
    const small=result("AAAA2222","small observation");
    const large=result("BBBB3333",Array(400).fill("a complete fixture line").join("\n"));
    const failure=result("CCCC4444","ERROR SQLSTATE 23505 "+"must survive ".repeat(120),"FAIL");
    const packed=await store.pack("TEST",[small,large],110);
    assert.deepEqual(packed.metrics.referenced,[large.resultId]);
    assert.ok(packed.metrics.returnedTokens<=110);
    assert.equal(packed.metrics.returnedTokens,await countTokens(packed.text));
    assert.match(packed.text,/mana result show BBBB3333/);
    const restarted=new SessionStateStore(home);
    const replay=await restarted.pack("TEST",[small,large],5000);
    assert.equal(replay.text,packed.text);
    const extended=await restarted.pack("TEST",[small,large,failure],32);
    assert.ok(extended.text.includes(failure.text));
    assert.ok(extended.metrics.overBudgetTokens>0);
    await assert.rejects(restarted.pack("TEST",[{...large,text:"changed"}],128),/evidence changed/);
  } finally {await fs.rm(home,{recursive:true,force:true});}
});
