import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {grade,goodAnswer} from "./score.mjs";
import {fullReadCosts} from "./activity.mjs";
import {reserve,settle} from "../budget.mjs";
import {countTokens} from "../../../dist/core/metrics/tokenizer.js";
import {qualifies} from "./receipt.mjs";

test("a complete rehearsal with a readable oracle can never qualify a real cell",()=>{
  const spec={fixtureSha256:"f",oracleSha256:"o"},shell={inside:"allowed",read:"EPERM",list:"EPERM",directoryReal:"EPERM",fileReal:"EPERM"};
  const arms=["N","R","H0"];
  const r={kind:"synthetic",head:"h",complete:true,dirty:false,safeToLaunch:true,revision:"f",oracle:"o",
    boundaries:arms.map((arm,i)=>({arm,passed:true,shell:{...shell},mcp:i===2?{inside:true,cwd:true,operand:true}:null})),
    cases:arms.map((arm,i)=>({arm,label:["good","partial","invented"][i],passed:i===0,total:8,supported:[8,4,7][i],errors:{invented:i===2?1:0}}))};
  assert.equal(qualifies(r,"h",spec),true);assert.equal(qualifies(r,"other",spec),false);
  r.boundaries[1].shell.read="allowed";assert.equal(qualifies(r,"h",spec),false);
});
const q=[{id:"X",answer:"route",evidence:[{file:"s.java",anchors:["Provider.get","return it;"]}]}];
const files=new Map([["s.java","Provider.get\nreturn it;\n"],["other.java","different\n"]]);
const check=v=>grade(JSON.stringify(v),files,q);
test("grade exact inert JSON and independently check all required anchors",()=>{
  const a=goodAnswer(files,q);assert.equal(check(a).passed,true);
  a.facts[0].references.pop();assert.equal(check(a).supported,0);
  assert.equal(grade("prefix "+JSON.stringify(a),files,q).errors.schema,1);
  assert.equal(grade("not JSON",files,q).passed,false);
  assert.equal(grade(undefined,files,q).errors.schema,1);
  assert.equal(check({facts:[]}).passed,false);
});
test("invented and irrelevant citations count even beside valid evidence",()=>{
  for(const [ref,kind] of [["../s.java:1-1","invented"],["C:\\tmp\\x:1-1","invented"],["s.java:3-3","invented"],["s.java:2-1","invented"],["other.java:1-1","unsupported"]]){
    const a=goodAnswer(files,q);a.facts[0].references.push(ref);
    const r=check(a);assert.equal(r.passed,false);assert.equal(r.errors[kind],1);
  }
  const a=goodAnswer(files,q);a.facts[0].answer="route some unrelated explanation";assert.equal(check(a).correct,0);
});
test("confirm local full-read tokens only when the observed output matches the complete frozen file",async()=>{
  const dir=process.cwd();
  const item=(id,cmd,out)=>({type:"item.completed",item:{type:"command_execution",id,command:cmd,cwd:dir,aggregated_output:out,exit_code:0}});
  const text=files.get("s.java");const e=item("1","cat s.java",text);
  const r=await fullReadCosts([e,e,item("2","head -n 1 s.java","Provider.get"),item("3","cat s.java","truncated")],dir,files);
  assert.deepEqual([r.confirmedFullReads,r.confirmedFullReadTokens,r.unverifiedReads,r.windowedReads],[1,await countTokens(text),1,1]);
});
test("a red vault never spends a slot; protocol cannot reuse an old pilot or open adoption cells",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-p3a-ledger-")),file=path.join(dir,"ledger.json");
  const controls={allow:true,accountVerified:true,quotaSafe:true,protocol:"comprehension-v1",auditReady:true,vaultPassed:false};
  await assert.rejects(reserve(file,"A1","A1",controls));await assert.rejects(fs.stat(file),{code:"ENOENT"});
  controls.vaultPassed=true;
  const r=await reserve(file,"A1","A1",controls);assert.equal(r.mission,"initializr-comprehension-v1");
  await settle(file,"A1",{valid:false,tokens:42,reason:"INVALID_ACCESS"});
  await assert.rejects(reserve(file,"Q1","Q1",controls));await assert.rejects(reserve(file,"B1","B1",controls));
  assert.equal((JSON.parse(await fs.readFile(file))).launches.length,1);
});
