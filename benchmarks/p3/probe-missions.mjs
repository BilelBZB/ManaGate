import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {prepare,reference,verify} from "./verifier.mjs";
import {fingerprint} from "./storage.mjs";
const tail=process.env.MANA_P3_TAIL;
const before=await fingerprint(tail),rows=[];
for(const key of ["freight","downtime"]){
  const trial=await prepare(key,tail,{rehearsal:true});
  for(const mode of ["initial","partial","reference","tamper"]){
    if(mode==="partial"||mode==="reference")await reference(trial.dir,key,mode==="partial");
    if(mode==="tamper")await fs.appendFile(path.join(trial.dir,"pom.xml"),"<!-- changed -->");
    const result=await verify(trial,key,tail);
    rows.push({key,mode,...result});
    console.log(JSON.stringify({key,mode,...result}));
    if(mode==="initial")assert.ok(result.publicBusinessFailure&&!result.environmentFailure,"Expected business failure in fresh offline project");
    if(mode==="partial")assert.ok(result.public&&result.hiddenBusinessFailure&&!result.passed,"Partial solution must fail independent business checks");
    if(mode==="reference")assert.ok(result.passed,"Reference failed");
    if(mode==="tamper")assert.equal(result.reason,"out-of-scope");
  }
}
assert.deepEqual(await fingerprint(tail),before);
console.log("Maven tail preserved",before.sha256);
