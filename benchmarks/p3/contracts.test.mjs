import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import os from "node:os";
import {repo} from "./storage.mjs";
import {reserve,settle,matrix} from "./budget.mjs";
import {clientEnv} from "./env.mjs";
import {mavenScratchEnv} from "./maven-scratch.mjs";
import {snapshot} from "./verifier.mjs";
import {graderChecksPass} from "./grader-sandbox.mjs";
import {measure,verdict} from "./metrics.mjs";
const ok={allow:true,accountVerified:true,quotaSafe:true,isolated:true};
const usage={type:"turn.completed",usage:{input_tokens:100,output_tokens:25,reasoning_output_tokens:5,cached_input_tokens:80}};
const row=(command,id)=>({type:"item.completed",item:{type:"command_execution",command,id,exit_code:0}});
test("unknown submissions require positive evidence for each grader boundary",()=>{
  const sound={inside:true,outerReadDenied:true,outerWriteDenied:true,toolWriteDenied:true,network:"EACCES"};
  assert.ok(graderChecksPass(sound));
  for(const key of ["inside","outerReadDenied","outerWriteDenied","toolWriteDenied"]){
    assert.equal(graderChecksPass({...sound,[key]:false}),false);
  }
  for(const network of ["connected","timeout","ECONNREFUSED",undefined])assert.equal(graderChecksPass({...sound,network}),false);
  assert.equal(graderChecksPass(null),false);
});
test("cell Maven scratch replaces inherited JVM settings and stays outside the proposal",async()=>{
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),"mana p3 scratch "));
  const env=await mavenScratchEnv(root,{Path:"known",Tmp:"host",Temp:"host",_JAVA_OPTIONS:"untrusted",Jdk_Java_Options:"untrusted",maven_opts:"untrusted",Java_Tool_Options:"untrusted"});
  const tmp=path.join(root,".tmp");
  assert.deepEqual(env,{Path:"known",TMP:tmp,TEMP:tmp,JAVA_TOOL_OPTIONS:'"-Djava.io.tmpdir='+tmp.split(path.sep).join("/")+'"',MAVEN_OPTS:'"-Djava.io.tmpdir='+tmp.split(path.sep).join("/")+'"'});
  await fs.writeFile(path.join(tmp,"scratch.txt"),"synthetic");
  assert.deepEqual(await snapshot(root),{});
  const child=path.join(root,"other");await fs.mkdir(child);
  await fs.symlink(tmp,path.join(child,".tmp"),process.platform==="win32"?"junction":"dir");
  await assert.rejects(mavenScratchEnv(child,{}),/Linked/);
  await assert.rejects(snapshot(child),/link/);
});
test("synthetic usage, subsets, repeated reads and actual tool invocation",async()=>{
  const m=await measure([row("echo mana graph",1),row("cat src/Stock.java",2),row("cat src/Stock.java",3),row("mana recall A --lines 2:5",4),usage],"/fixture",true);
  assert.equal(m.provider,null);assert.equal(m.syntheticUsage.total,125);assert.equal(m.syntheticUsage.uncached,20);
  assert.equal(m.activity.mana,1);assert.equal(m.activity.recallTargeted,1);assert.equal(m.activity.repeatedReads,1);
});
test("duplicate events, absent and inconsistent counters are explicit",async()=>{
  assert.equal((await measure([],"/")).reason,"missing-counters");
  assert.equal((await measure([row("rg a",1),row("rg b",1),usage],"/")).reason,"duplicate-item");
  assert.equal((await measure([{...usage,usage:{...usage.usage,cached_input_tokens:101}}],"/")).reason,"inconsistent-counters");
});
test("adoption, functional validity and infrastructure failures are independent",async()=>{
  const metrics=await measure([usage],"/",true),defaults={metrics,verification:{passed:true},activated:true,available:true};
  assert.deepEqual([verdict("H0",defaults).observed,verdict("H0",defaults).valid],[false,true]);
  assert.equal(verdict("R",{...defaults,verification:{passed:false}}).valid,true);
  for(const delta of [{available:false},{interrupted:true},{denied:true},{cacheIntact:false}]){
    assert.equal(verdict("H0",{...defaults,...delta}).valid,false);
  }
  assert.ok(!("OPENAI_API_KEY" in clientEnv({OPENAI_API_KEY:"synthetic",CODEX_API_KEY:"synthetic"})));
});
test("concurrent launch reservations and interruption survive reopening",async()=>{
  const file=path.join(await fs.mkdtemp(path.join(os.tmpdir(),"mana-p3-budget-")),"ledger.json");
  const pair=await Promise.allSettled([reserve(file,"A1","A1",ok),reserve(file,"A1","A1",ok)]);
  assert.equal(pair.filter(x=>x.status==="fulfilled").length,1);
  await assert.rejects(reserve(file,"A2","A2",ok));await settle(file,"A1",{tokens:null,valid:false,reason:"harness-failure"});
  await assert.rejects(reserve(file,"A1","A1",ok));await assert.rejects(reserve(file,"A2","A2",ok));
  await reserve(file,"S1","S1",{...ok,replaces:"A1"});await settle(file,"S1",{tokens:3,valid:true});
  await assert.rejects(reserve(file,"S2","S2",{...ok,replaces:"A1"}));await reserve(file,"A2","A2",ok);
});
test("matrix, hard launch maximum, budget and zero-approval mode",async()=>{
  const file=path.join(await fs.mkdtemp(path.join(os.tmpdir(),"mana-p3-budget-")),"ledger.json");
  await assert.rejects(reserve(file,"A1","A1",{...ok,allow:false}));await assert.rejects(reserve(file,"A1","A2",ok));
  await assert.rejects(reserve(file,"B1","B1",ok));await assert.rejects(reserve(file,"S1","S1",ok));
  for(const m of matrix.slice(0,10)){await reserve(file,m.id,m.id,{...ok,improved:"H1"});await settle(file,m.id,{tokens:150000,valid:true});}
  await assert.rejects(reserve(file,"A4","A4",ok));await assert.rejects(reserve(file,"S2","S2",ok));
  const l=JSON.parse(await fs.readFile(file,"utf8"));l.launches[0].tokens=4000000;
  l.launches[1].reason="harness-failure";l.launches[1].valid=false;
  await fs.writeFile(file,JSON.stringify(l));await assert.rejects(reserve(file,"S1","S1",{...ok,replaces:"A2"}),/envelope/);
  l.launches[0].tokens=1;l.launches.push({id:"old1"},{id:"old2"});
  await fs.writeFile(file,JSON.stringify(l));await assert.rejects(reserve(file,"S1","S1",{...ok,replaces:"A2"}),/spent/);
  const r=spawnSync(process.execPath,[path.join(repo,"benchmarks/p3/real.mjs"),"A1"],{env:clientEnv(),encoding:"utf8"});
  assert.notEqual(r.status,0);assert.match(r.stderr,/approved matrix cell/);
  const dry=spawnSync(process.execPath,[path.join(repo,"benchmarks/p3/dry.mjs"),"--real"],{env:clientEnv(),encoding:"utf8"});
  assert.notEqual(dry.status,0);assert.match(dry.stderr,/no client or command/);
});

test("aggregate includes paid failures, excludes synthetic counters and separates mismatched arms",async()=>{
  const {consolidate}=await import("./report.mjs");
  const receipt={id:"A1",kind:"provider",format:"mana.p3.v1",arm:"N",mission:"allocation",revision:"frozen",version:"same",metrics:{provider:{total:125,models:["fixture"],efforts:["medium"]}},result:{valid:true,functionalSuccess:false,observed:null}};
  const r=consolidate([receipt,{...receipt,id:"A2",result:{valid:false,reason:"interrupted"}}]);
  assert.equal(r.knownChargedTokens,250);assert.equal(r.groups[0].arms.N[0].passed,false);assert.equal(r.invalid.length,1);
  assert.throws(()=>consolidate([{...receipt,kind:"synthetic"}]));
  assert.throws(()=>consolidate([receipt,receipt]));
});
