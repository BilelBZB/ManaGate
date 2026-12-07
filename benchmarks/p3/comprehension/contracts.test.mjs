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
import {standardRouting} from "../account.mjs";

test("only the exact built-in ChatGPT route is accepted",()=>{
  const base="https://chatgpt.com/backend-api";
  for(const url of [null,undefined,base,base+"/"])assert.equal(standardRouting({chatgpt_base_url:url}),true);
  for(const url of ["",base+"//",base+"?x",base+"#x",base+".invalid","https://example.invalid/backend-api/",base+"/../backend-api/"])
    assert.equal(standardRouting({chatgpt_base_url:url}),false);
  for(const config of [null,{openai_base_url:""},{openai_base_url:base},{model_providers:{openai:{}}}])assert.equal(standardRouting(config),false);
});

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
  await assert.rejects(reserve(file,"A1","A1",controls),/Retired/);
  controls.protocol="comprehension-v2";
  await assert.rejects(reserve(file,"A1","A1",controls),/not qualified/);
  controls.externalProtocolQualified=true;
  const r=await reserve(file,"A1","A1",controls);assert.equal(r.mission,"initializr-comprehension-v2");
  await settle(file,"A1",{valid:false,tokens:42,reason:"INVALID_ACCESS"});
  await assert.rejects(reserve(file,"Q1","Q1",controls));await assert.rejects(reserve(file,"B1","B1",controls));
  assert.equal((JSON.parse(await fs.readFile(file))).launches.length,1);
});

import {inspectFormat,collect,publishable,protocol as v2,protocolSha256,qualifiesExternal} from "./external.mjs";
import {attachGrade} from "./grades-v2.mjs";
import {sha} from "../storage.mjs";

test("external protocol checks citations against frozen files without interpreting answers",()=>{
  const text=JSON.stringify({facts:[{id:"Q1",answer:"route",references:["s.java:1-2"]}]});
  assert.equal(inspectFormat(text,files),"valid-format");
  assert.equal(inspectFormat("{",files),"invalid-json");
  for(const reference of ["S.java:1-1","s.java:3-3","s.java:0-1","../s.java:1-1","s.java:2-1"])
    assert.equal(inspectFormat(text.replace("s.java:1-2",reference),files),"outside-fixture-or-invalid-reference");
  assert.equal(inspectFormat(text.replace('"id":','"unexpected":'),files),"invalid-schema");
  assert.equal(inspectFormat(text.replace("s.java:1-2","s.java:1-17"),new Map([["s.java","\n".repeat(17)]])),"outside-fixture-or-invalid-reference");
  assert.equal(inspectFormat('{"facts":[]}',files),"valid-format");
  const event={type:"item.completed",item:{type:"agent_message",text},originalAnswerSha256:sha(text)};
  assert.equal(collect([event],true,files).raw,text);
  assert.equal(collect([event],false,files).raw,null);
  assert.equal(collect([{...event,originalAnswerSha256:sha("other")}],true,files).raw,null);
  assert.equal(publishable(text.replace("route","Provider"),files),true);
  assert.equal(publishable(text.replace("route","PrivateUnrelatedData"),files),false);
  assert.equal(publishable(text.replace("route","profile@example.test"),files),false);
});

test("rehearsal binds all three arms, exact collection, MCP checks, revision and protocol",()=>{
  const cases=["valid-format","invalid-json","outside-fixture-or-invalid-reference"].map((format,i)=>{
    const arm=v2.matrix[i];return {arm,format,threadStarted:true,exact:true,boundary:{arm,passed:true,shell:{mode:"workspace-write"},mcp:i===2?{inside:true,cwd:true,operand:true}:null}};
  });
  const receipt={kind:"external-format-rehearsal",head:"h",complete:true,dirty:false,protocolSha256,fixtureSha256:v2.fixtureSha256,cases};
  assert.equal(qualifiesExternal(receipt,"h"),true);
  assert.equal(qualifiesExternal(receipt,"other"),false);
  assert.equal(qualifiesExternal({...receipt,protocolSha256:"other"},"h"),false);
  cases[2].boundary.mcp.operand=false;assert.equal(qualifiesExternal(receipt,"h"),false);
});

test("external OJ1 join binds the answer and never approves a different or withheld submission",()=>{
  const r={id:"A1",answerPublic:true,answerSha256:sha("test"),verification:{format:"valid-format"},result:{valid:false}};
  const g={id:r.id,answerSha256:r.answerSha256,protocolSha256,oracleSha256:v2.oracleSha256,fixtureSha256:v2.fixtureSha256,supported:8,badReferences:0,passed:true};
  assert.equal(attachGrade(r,g).result.functionalSuccess,true);assert.equal(attachGrade(r,g).result.valid,false);
  for(const bad of [{id:"A2"},{answerSha256:"x"},{protocolSha256:"x"},{supported:7},{badReferences:1}])assert.throws(()=>attachGrade(r,{...g,...bad}));
  assert.throws(()=>attachGrade({...r,answerPublic:false},g));
});

import {startupFailure} from "./packet-v2.mjs";

test("only a matching pre-stream refusal can explain an early campaign stop",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-p3a-start-")),file=path.join(dir,"journal-codex-A1.jsonl");
  const receipt={id:"A1",complete:false,timedOut:false,journalSha:sha("")};
  await fs.writeFile(file,"");
  assert.equal(await startupFailure(dir,receipt),null);
  const event={type:"client-start-failed",exit:1,diagnostic:"thread/start failed: cannot enforce split filesystem read restrictions directly"};
  const data=JSON.stringify(event)+"\n";
  await fs.writeFile(file,data);
  await assert.rejects(startupFailure(dir,receipt),/digest/);
  assert.equal(await startupFailure(dir,{...receipt,journalSha:sha(data)}),"client-refused-filesystem-policy");
  const mixed='{"type":"thread.started"}\n'+data;
  await fs.writeFile(file,mixed);
  assert.equal(await startupFailure(dir,{...receipt,journalSha:sha(mixed)}),null);
});

test("the final standard pilot keeps spent slots, rejects retries and stops on a harness error",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-final-pilot-")),file=path.join(dir,"ledger.json");
  const controls={allow:true,accountVerified:true,quotaSafe:true,auditReady:true,externalProtocolQualified:true,protocol:"comprehension-v2"};
  await reserve(file,"A1","A1",controls);await settle(file,"A1",{valid:false,tokens:null,reason:"UNKNOWN"});
  controls.protocol="comprehension-standard-v2";
  await assert.rejects(reserve(file,"A1","A1",controls));
  await assert.rejects(reserve(file,"D1","D1",controls));
  const cell=await reserve(file,"C1","C1",controls);assert.equal(cell.arm,"N");
  await settle(file,"C1",{valid:false,tokens:null,reason:"HARNESS_ERROR"});
  await assert.rejects(reserve(file,"C2","C2",controls),/Final pilot stopped/);
  const rows=JSON.parse(await fs.readFile(file)).launches;
  assert.deepEqual(rows.map(r=>[r.id,r.tokens]),[["A1",null],["C1",null]]);
});
