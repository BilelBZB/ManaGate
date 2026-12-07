import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {configureClient,activeClient} from "../src/core/integration/activate.js";
import {clientAdoption,codexRecognition,claudeRecognition,witnessMcpUse} from "../src/core/integration/adoption.js";
import {collectSessionStats} from "../src/core/metrics/stats.js";
import {observe} from "../src/core/execution/observe.js";
import {nativeHook} from "../src/core/context/native-hook.js";
import {SessionStateStore} from "../src/core/state/store.js";
import {ResultStore} from "../src/core/storage/store.js";

test("recognition requires the matching enabled project configuration",()=>{
  const root=path.resolve("project"), config={mcp_servers:{mana:{command:"node",args:["mana","mcp"]}}};
  const layer={name:{type:"project",dotCodexFolder:path.join(root,".codex")},config};
  assert.equal(codexRecognition({config,layers:[layer]},root),"recognized");
  assert.equal(codexRecognition({config,layers:[{...layer,disabledReason:"Workspace is not trusted"}]},root),"project-untrusted");
  assert.equal(codexRecognition({config,layers:[layer]},root+"-other"),"unknown");
  assert.equal(codexRecognition({config:{mcp_servers:{mana:{command:"other"}}},layers:[layer]},root),"unknown");
  assert.equal(claudeRecognition("Scope: Project\nStatus: Pending approval"),"approval-pending");
  assert.equal(claudeRecognition("Scope: Project\nStatus: Connected"),"recognized");
  assert.equal(claudeRecognition("Scope: User\nStatus: Connected"),"unknown");
});

test("observation hook only records a simulation and restores the local project",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-observation-")), prior=process.env.MANA_HOME;
  const store=new ResultStore(path.join(root,"state"));
  process.env.MANA_HOME=store.getHome();
  try{
    await configureClient(root,"claude",true,"fixture","observe");
    const doc=JSON.parse(await fs.readFile(path.join(root,".claude/settings.local.json"),"utf8"));
    assert.deepEqual(Object.keys(doc.hooks),["PostToolUse"]);
    assert.equal(doc.hooks.PostToolUse[0].matcher,"Bash");
    assert.equal(doc.hooks.PostToolUse[0].hooks[0].command,"mana hook claude --observe");
    await assert.rejects(fs.access(path.join(root,".mcp.json")));
    const start={cwd:root,session_id:"test",hook_event_name:"SessionStart",source:"resume"};
    assert.deepEqual(await nativeHook("claude",start,root,store,true),{});
    const stdout="build artifact already available\n".repeat(220);
    assert.deepEqual(await nativeHook("claude",{...start,hook_event_name:"PostToolUse",tool_name:"Bash",
      tool_input:{command:"git log"},tool_response:{stdout,stderr:"",interrupted:false,exitCode:0}},root,store,true),{});
    const [session]=await fs.readdir(path.join(store.getHome(),"sessions"));
    const stats=await collectSessionStats(session!,store);
    assert.equal(stats.simulation.observations,1);
    assert.ok(stats.simulation.grossPotential>0);
    assert.equal(stats.savedTokens,0);
    assert.deepEqual(Object.keys(stats.engineDecisions!),[]);
    await witnessMcpUse(root,"unidentified");
    const before=await clientAdoption(root,"claude","active");
    assert.equal(before.successfulMcpUse,"not-observed");
    assert.equal(before.recognition,"observation-only");
    await witnessMcpUse(root,"claude-code");
    assert.equal((await clientAdoption(root,"claude","active")).successfulMcpUse,"observed");
    assert.equal((await clientAdoption(root,"codex","inactive")).successfulMcpUse,"not-observed");
    await configureClient(root,"claude",false,"fixture");
    assert.equal(await activeClient(root,"claude"),"inactive");
  }finally{if(prior===undefined)delete process.env.MANA_HOME;else process.env.MANA_HOME=prior;}
});

test("small Git inventory preserves native channels and incurs zero envelope even with a pending goal",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-tiny-status-")),store=new ResultStore(root);
  await new SessionStateStore(root).setGoal("TINY","this goal must not be sent over the native channels");
  const stdout="On branch main\nnothing to commit, working tree clean\n", stderr="";
  const result=await observe({executable:"git",args:["status"],stdout,stderr,exitCode:0,timedOut:false,
    startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},root,"TINY",store);
  assert.deepEqual(result.rawStreams,{stdout,stderr});
  assert.equal(result.delivery?.headerTokens,0);
  assert.equal((await collectSessionStats("TINY",store)).savedTokens,0);
});

test("observer CLI emits only original masked streams, preserves exit and executes once",async()=>{
  const {spawnSync}=await import("node:child_process");
  const {fileURLToPath}=await import("node:url");
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-shadow-cli-")),home=path.join(root,"state");
  const script="require('node:fs').appendFileSync('counter','x');process.stdout.write('item ready\\n'.repeat(220));process.stderr.write('problem\\n');process.exitCode=7";
  const cli=fileURLToPath(new URL("../src/cli/index.js",import.meta.url));
  const child=spawnSync(process.execPath,[cli,"run","--observe","--",process.execPath,"-e",script],
    {cwd:root,env:{...process.env,MANA_HOME:home,MANA_SESSION_ID:"OBSERVER"},encoding:"utf8",timeout:20000});
  assert.equal(child.status,7);
  assert.equal(child.stdout,"item ready\n".repeat(220));
  assert.equal(child.stderr,"problem\n");
  assert.equal(await fs.readFile(path.join(root,"counter"),"utf8"),"x");
  const gain=spawnSync(process.execPath,[cli,"gain"],{cwd:root,env:{...process.env,MANA_HOME:home,MANA_SESSION_ID:"OBSERVER"},encoding:"utf8",timeout:20000});
  assert.equal(gain.status,0);
  const stats=JSON.parse(gain.stdout);
  assert.equal(stats.savedTokens,0);assert.equal(stats.simulation.observations,1);
});

test("successful silent commands stay silent on repeated delivery",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-silent-")),store=new ResultStore(root);
  for(let i=0;i<2;i++){
    const r=await observe({executable:"node",args:[],stdout:"",stderr:"",exitCode:0,timedOut:false,
      startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},root,"SILENT",store);
    assert.deepEqual(r.rawStreams,{stdout:"",stderr:""});assert.equal(r.delivery?.tokens,0);
  }
});

test("a large standalone search keeps native coordinates when grouping costs more",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-search-value-")),store=new ResultStore(root);
  const stdout=Array.from({length:256},(_,i)=>"src/Orders.java:"+(i+1)+": note verified\n").join("");
  const r=await observe({executable:"rg",args:["-n","note"],stdout,stderr:"",exitCode:0,timedOut:false,
    startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},root,"SEARCH",store);
  assert.equal(r.rawStreams?.stdout,stdout);assert.equal(r.delivery?.mode,"raw");
});
