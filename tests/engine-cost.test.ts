import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {promisify} from "node:util";
import test from "node:test";
import {decisionFor,ENGINE_POLICY,engineScope,expectedCost,recordEngineCost} from "../src/core/context/engine-cost.js";
import {ResultStore} from "../src/core/storage/store.js";
import {workspaceKey} from "../src/core/state/session.js";
import type {CommandExecution,ManaResult} from "../src/domain/types.js";
import {countTokens} from "../src/core/metrics/tokenizer.js";
import {grepResult} from "../src/core/retrieval/read.js";

const run=promisify(execFile);
const temp=async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),"mana-engine-"));
  await mkdir(path.join(dir,".git"));
  return dir;
};
const specimen={kind:"GENERIC",rawTokenEstimate:512,returnedTokenEstimate:400} as ManaResult;
const execution=(cwd:string,source="cli")=>({cwd,source,args:[]}) as unknown as CommandExecution;
const decision=(cwd:string)=>({version:ENGINE_POLICY,group:"GENERIC:9:cli",project:workspaceKey(cwd),engine:"spans" as const});
const filename=(cwd:string)=>path.join(cwd,"workspaces",workspaceKey(cwd),"engine-cost.json");

test("two processes merge 200 observations each and a new process reads the project total",async()=>{
  const cwd=await temp();
  const base=new URL("../src/core/",import.meta.url);
  const imports="import {recordEngineCost,engineScope} from "+JSON.stringify(new URL("context/engine-cost.js",base).href)+
    ";import {ResultStore} from "+JSON.stringify(new URL("storage/store.js",base).href)+";";
  const common=imports+"const store=new ResultStore("+JSON.stringify(cwd)+");";
  const worker=common+"for(let i=0;i<200;i++)await recordEngineCost(store,"+JSON.stringify(decision(cwd))+
    ",process.pid+'/'+i,{raw:512,delivered:100,envelope:2});";
  await Promise.all([run(process.execPath,["--input-type=module","-e",worker]),run(process.execPath,["--input-type=module","-e",worker])]);
  const check=common+"console.log(JSON.stringify(await engineScope(store,"+JSON.stringify(specimen)+","+JSON.stringify(execution(cwd))+")));";
  const {stdout}=await run(process.execPath,["--input-type=module","-e",check]);
  const row=JSON.parse(stdout).rows[0];
  assert.deepEqual([row.observations,row.raw,row.delivered,row.envelope,row.recent.length],[400,400*512,40000,800,4]);
});

test("recalls penalize the originating channel and engine, with deterministic re-exploration",async()=>{
  const cwd=await temp(), store=new ResultStore(cwd), session="TEST", receipt=decision(cwd);
  const target="ABCDEFGH", paths=await store.create(session,target);
  await store.writeJson(paths.reduced,{text:"safe",delivery:{engine:receipt}});
  const body="meaningful row repeated ".repeat(120);
  await writeFile(paths.stdout,body); await writeFile(paths.stderr,"");
  await recordEngineCost(store,receipt,session+"/"+target,{raw:512,delivered:100,envelope:1});
  await grepResult(session,target,"meaningful",20,store,"cli");
  await grepResult(session,target,"meaningful",20,store,"mcp");
  const scope=await engineScope(store,specimen,execution(cwd));
  const recalls=await countTokens(body)+await countTokens(JSON.stringify({content:[{type:"text",text:body}]}));
  assert.equal(scope?.rows[0]?.recall,recalls);
  // One independently metered response per request, including an unattributable lookup.
  const unassigned="workspace search results";
  await store.recordRetrieval(session,undefined,"search","cli",unassigned,undefined,{kind:"search",candidates:[target]});
  const events=(await readFile(path.join(cwd,"sessions",session,"retrievals.jsonl"),"utf8")).trim().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual(events.map(e=>e.attribution),["spans","spans","unattributed"]);
  const payloads=await Promise.all([body,body,unassigned].map(t=>countTokens(t)));
  assert.deepEqual(events.map(e=>e.tokens),payloads);
  const envelope=recalls-payloads[0]!-payloads[1]!;
  assert.equal(scope!.rows[0]!.recall+events[2].tokens,payloads.reduce((a,b)=>a+b,0)+envelope);
  assert.equal(expectedCost(scope,"spans",100,8,true),101,"historical transport envelope still applies");
  assert.ok(expectedCost(scope,"spans",100,8)>expectedCost(scope,"full",400,0));
  assert.equal((await engineScope(store,specimen,execution(cwd,"mcp")))?.rows.length,0);
  for(let i=0;i<6;i++)await recordEngineCost(store,{...receipt,engine:"full"},session+"/"+i,{raw:512,delivered:400,envelope:0});
  const retry=await engineScope(store,specimen,execution(cwd));
  assert.equal(retry?.exploring,true);
  assert.equal(expectedCost(retry,"spans",100,8),100);
  assert.equal(decisionFor(retry,"spans",512,100)?.observations,1);
  const file=filename(cwd), book=JSON.parse(await readFile(file,"utf8"));
  await writeFile(file,JSON.stringify({...book,version:"old"}));
  assert.deepEqual((await engineScope(store,specimen,execution(cwd)))?.rows,[]);
  await recordEngineCost(store,{...receipt,version:"old"},"old",{recall:100});
  assert.equal(JSON.parse(await readFile(file,"utf8")).version,"old");
  await writeFile(file,"{broken");
  assert.deepEqual((await engineScope(store,specimen,execution(cwd)))?.rows,[]);
});

test("two standalone CLI observes in different conversations share engine costs only",async()=>{
  const cwd=await temp(),home=path.join(cwd,"home");
  const capture=path.join(cwd,"capture.json"),cli=path.resolve("dist/cli/index.js");
  await writeFile(capture,JSON.stringify({executable:"inventory-export",args:[],stdout:Array.from({length:140},(_,i)=>"component "+i+" inventory in the warehouse").join("\n"),stderr:"",exitCode:0,timedOut:false,startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"}));
  for (const conversation of ["FIRST","SECOND"]){
    const env={...process.env,MANA_HOME:home,MANA_CONTEXT_ID:conversation,MANA_SESSION_ID:conversation,MANA_CONTEXT_BUDGET:"16384",MANA_CONTEXT_MODE:"adaptive"};
    await run(process.execPath,[cli,"observe",capture],{cwd,env});
    const {stdout}=await run(process.execPath,[cli,"gain","--history"],{cwd,env});
    const row=JSON.parse(stdout).history[0];
    assert.equal(row.decision.observations,conversation==="FIRST"?0:1);
    assert.equal(row.mode,"full");
  }
});
