/** Measure a real CLI launch separately from a resumed hook body. No provider or client login. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {cli,workspace} from "./e3-client-corpus.mjs";
const script=fileURLToPath(import.meta.url);
if(process.argv[2]==="warm"){
  const {nativeHook}=await import("../dist/core/context/native-hook.js");
  const input=JSON.parse(process.argv[3]),times=[];
  for(let i=0;i<21;i++){
    const start=performance.now();
    const result=await nativeHook("claude",input,input.cwd);
    assert.ok(result.hookSpecificOutput?.additionalContext.includes("stock availability"));
    times.push(performance.now()-start);
  }
  console.log(JSON.stringify({first:times.shift(),times}));
}else{
  const output=path.resolve(process.argv[2]),dir=await workspace("hook-phases"),home=path.join(dir,"home");
  const event={cwd:dir,session_id:"phases",hook_event_name:"SessionStart",source:"compact"};
  const {ResultStore}=await import("../dist/core/storage/store.js");
  const {resolveSessionId}=await import("../dist/core/state/session.js");
  const {SessionStateStore}=await import("../dist/core/state/store.js");
  const {observe}=await import("../dist/core/execution/observe.js");
  const ledger=new SessionStateStore(home),session=await resolveSessionId(dir,home,undefined,JSON.stringify(event));
  await ledger.setGoal(session,"restore the stock availability gate");
  await observe({executable:"inventory-export",args:["--all"],stdout:"SQLSTATE 42P01 relation availability_view does not exist\n",stderr:"",exitCode:1,timedOut:false,
    startedAt:new Date().toISOString(),finishedAt:new Date().toISOString()},dir,session,new ResultStore(home));
  await ledger.checkpoint(session,dir,["component-0.txt"]);
  const cold=[],profiles=path.join(dir,"hook-profile.jsonl");
  const env={...process.env,MANA_HOME:home,MANA_PROFILE_FILE:profiles};
  for(let i=0;i<10;i++){
    const start=performance.now();
    const r=spawnSync(process.execPath,[cli,"hook","claude"],{cwd:dir,env,input:JSON.stringify(event),encoding:"utf8"});
    const wall=performance.now()-start;
    assert.equal(r.status,0,r.stderr);assert.ok(JSON.parse(r.stdout).hookSpecificOutput);
    const profile=JSON.parse((await fs.readFile(profiles,"utf8")).trimEnd().split("\n").at(-1));
    const p=profile.stages;
    cold.push({wall,bootstrap:profile.bootstrapMs,dispatch:p["hook.dispatch"].ms,body:p["hook.body"].ms,pack:p["hook.pack"].ms,ledger:p["hook.ledger"].ms,
      retrieval:p["hook.retrieval"].ms,init:p["tokenizer.init"]?.ms??0,index:p["tokenizer.indexed"]?.ms??0});
  }
  const r=spawnSync(process.execPath,[script,"warm",JSON.stringify(event)],{cwd:dir,env,encoding:"utf8"});
  assert.equal(r.status,0,r.stderr);
  await fs.writeFile(output,JSON.stringify({cold,warm:JSON.parse(r.stdout)},null,2));
}
