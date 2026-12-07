import test from "node:test";
import assert from "node:assert/strict";
import {benchmarkGate,coherent,pairKey,pareto,reconcile} from "./qualification.mjs";
import {measure} from "./metrics.mjs";
import {auditAccess} from "./access-audit.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {runAudited,gradeStopped} from "./post-access.mjs";
import {clientEnv} from "./env.mjs";
import {reserve,settle} from "./budget.mjs";

test("post-access pilot accounts independently by client and blocks repetitions after an invalid pilot",async()=>{
  const file=path.join(await fs.mkdtemp(path.join(os.tmpdir(),"oj-slots-")),"ledger.json");
  const ok={allow:true,accountVerified:true,quotaSafe:true,protocol:"post-access-v1",auditReady:true};
  await assert.rejects(reserve(file,"A1","A1",{...ok,auditReady:false}),/Preflight/);
  for(const client of ["codex","claude"]){
    for(const id of ["A1","A2","A3"]){
      await reserve(file,id,id,{...ok,client});
      await settle(file,id,{client,valid:id!=="A1",tokens:id==="A1"?null:100});
    }
    await assert.rejects(reserve(file,"A1","A1",{...ok,client}),/spent/);
    await assert.rejects(reserve(file,"B1","B1",{...ok,client}),/comparable/);
  }
  assert.equal(JSON.parse(await fs.readFile(file,"utf8")).launches.length,6);
});
test("OJ0: every pinned OpenJarvis blob agrees with its published byte counts and hashes",async()=>{
  const root=new URL("../../references/upstream/",import.meta.url);
  const lock=JSON.parse(await fs.readFile(new URL("research.lock.json",root))).repositories["open-jarvis/OpenJarvis"];
  assert.equal(lock.revision,"bffb8bbc1cfc7496887df7485c36c2f089e22411");
  assert.equal(lock.files.length,15);
  for(const entry of lock.files){
    const bytes=await fs.readFile(new URL("snapshots/openjarvis/"+entry.path,root));
    assert.equal(bytes.length,entry.size);
    assert.equal(createHash("sha256").update(bytes).digest("hex"),entry.sha256,entry.path);
    assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),entry.sha,entry.path);
  }
});
const identity={client:"codex",clientVersion:"v1",model:"model",effort:"medium",mission:"freight",fixture:"digest",commonConfig:"config",product:"version",verifier:"verification",pair:"A",repetition:1,treatmentVersion:"native"};
const u={input:100,output:25,total:125,cached:40,uncached:60,reasoning:4,models:["model"],efforts:["medium"]};
const receipt={kind:"provider",id:"A1",arm:"N",client:"codex",mission:"freight",revision:"digest",version:"v1",identity,metrics:{provider:u},result:{valid:true,functionalSuccess:true,observed:false},verification:{passed:true},complete:true,access:{status:"OK"}};
const ledger={id:"A1",arm:"N",mission:"freight",state:"finished",tokens:125,valid:true};
test("funded and interrupted cells conserve charges independently of access, adoption and quality",()=>{
  const row=delta=>reconcile([{...receipt,...delta}],[ledger])[0];
  assert.equal(row({}).status,"OK");assert.equal(row({}).adopted,false);
  assert.equal(row({verification:{passed:false},result:{valid:true,functionalSuccess:false}}).status,"FAIL");
  assert.equal(row({complete:false}).status,"UNKNOWN");
  assert.equal(row({timedOut:true}).status,"TIMEOUT");
  assert.equal(row({access:{status:"INVALID_ACCESS"}}).status,"INVALID_ACCESS");
  assert.equal(row({metrics:{provider:{...u,total:200}}}).status,"HARNESS_ERROR");
  assert.equal(row({identity:{...identity,model:"unserved"}}).status,"UNKNOWN");
  assert.equal(reconcile([],[ledger])[0].charged,125);
  assert.equal(reconcile([],[{...ledger,state:"reserved",tokens:null}])[0].charged,null);
  assert.equal(pairKey({...identity,model:"different"})===pairKey(identity),false);
  assert.equal(pairKey({...identity,treatmentVersion:"rtk"}),pairKey(identity));
  assert.equal(coherent({...u,cached:null,uncached:null,reasoning:null}),true);
  assert.equal(coherent({...u,output:null}),false);assert.equal(coherent({...u,reasoning:26}),false);
});
test("OpenJarvis gate: improve both baselines and retain every critical invariant",()=>{
  const snap=(score,critical={diagnostics:true})=>({score,evaluator:"fixed",cohort:"holdout",critical});
  assert.equal(benchmarkGate(snap(.6),snap(.6),snap(.8)).accepted,true);
  for(const candidate of [snap(.7),snap(.9,{diagnostics:false}),snap(.9,{other:true}),null])
    assert.equal(benchmarkGate(snap(.6),snap(.8),candidate).accepted,false);
});
test("OpenJarvis Pareto: ties and trade-offs, unknown costs, invalid trials and mismatched cohorts",()=>{
  const a={id:"a",key:"1",status:"OK",critical:true,quality:1,tokens:120,latencyMs:5,localCost:0,permanentTokens:0};
  const rows=[a,{...a,id:"b",tokens:100},{...a,id:"c",latencyMs:3},{...a,id:"d",key:"2"},
    {...a,id:"unknown",localCost:null},{...a,id:"failed",status:"FAIL",tokens:1}];
  assert.deepEqual(pareto(rows),["b","c","d"]);assert.deepEqual(pareto([]),[]);
});
test("five MCP tools, grouped recall, successful uses, repeats and unknown tools",async()=>{
  const names=["mana_run","mana_lookup","mana_result_grep","mana_result_around","mana_state","unknown"];
  const tools=names.map((tool,n)=>({type:"item.completed",item:{type:"mcp_tool_call",id:"m"+n,tool,server:"mana",status:"completed",result:{isError:n===0}}}));
  const cmds=[0,0].map((exit_code,n)=>({type:"item.completed",item:{type:"command_execution",id:"c"+n,command:"mana recall ABC --ranges stdout 2:5",exit_code}}));
  const {activity:a}=await measure([...tools,...cmds],"/fixture");
  assert.equal(a.mana,7);assert.equal(a.manaSucceeded,6);assert.equal(a.recallGrouped,2);assert.equal(a.recallFull,0);
  assert.equal(a.retries,0);assert.equal(a.repeatedCommands,1);assert.equal(a.unclassified,1);assert.equal(Object.keys(a.byTool).length,5);
});
test("attribute literal RTK argv in the Codex display wrapper only going forward",async()=>{
  const shell=String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`;
  const commands=[["rtk git status",0],["& 'rtk.exe' git log",0],['badpowershell.exe -Command "rtk git log"',0],[JSON.stringify(shell)+" -Command 'rtk.exe read README.md'",1],
    ["Write-Output 'rtk git log'",0],["rtk git status | Out-String",0],["rtk read $input",0],[JSON.stringify(shell)+" -Command 'rtk read file > tmp'",0]];
  const rows=commands.map(([command,exit_code],i)=>({type:"item.completed",item:{type:"command_execution",id:String(i),command,exit_code}}));
  const {activity}=await measure(rows,"/fixture");
  assert.equal(activity.rtk,3);assert.equal(activity.rtkSucceeded,2);
});
test("post-access audit: distinguish recorded external targets, literal reads and opaque operations",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"oj-access-")),cell=path.join(root,"cell"),pkg=path.join(root,"pkg");
  await fs.mkdir(cell);await fs.mkdir(pkg);await fs.writeFile(path.join(cell,"public.txt"),"fixture");
  const status=async(command,complete=true)=>(await auditAccess([{type:"item.completed",item:{type:"command_execution",cwd:cell,command}}],{cell,packageRoot:pkg,complete})).status;
  assert.equal(await status("cat public.txt"),"OK");
  assert.equal(await status("cat ../sibling"),"INVALID_ACCESS");
  await fs.mkdir(path.join(cell,".git"));
  for(const cmd of ["git status --short","git log --oneline","git ls-files","rg -n '/route|other' .","rg --files | Select-Object -First 2"])assert.equal(await status(cmd),"OK",cmd);
  for(const cmd of ["git -C ../sibling status","git --git-dir=../sibling log","rg -n needle ../sibling","rg ../sibling --files"])assert.equal(await status(cmd),"INVALID_ACCESS",cmd);
  for(const cmd of ["git -c alias.test=other test","rg -f opaque .","rg --follow sample .","git log --ext-diff"])assert.equal(await status(cmd),"UNKNOWN",cmd);
  assert.equal(await status("cat .git/HEAD"),"INVALID_ACCESS");
  assert.equal(await status("cat $target"),"UNKNOWN");assert.equal(await status("mvn test"),"UNKNOWN");
  assert.equal(await status("cat public.txt",false),"UNKNOWN");
  const unfinished=await auditAccess([{type:"item.started",item:{type:"command_execution",id:"p"}}],{cell,packageRoot:pkg,complete:true});
  assert.equal(unfinished.status,"UNKNOWN");
});

test("owner job drains the whole synthetic cell and stores a masked event journal",{skip:process.platform!=="win32"},async()=>{
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"oj-owner-job-")));
  const pkg=path.join(dir,"pkg"),logs=path.join(dir,"private");
  await fs.mkdir(pkg);await fs.mkdir(logs);
  const marker="xoxb-"+"123456789012-123456789012-abcdefghijklmnopqrstuvwx";
  const rows=[{type:"thread.started"},{type:"item.completed",item:{type:"agent_message",text:marker}},
    {type:"turn.completed",usage:{input_tokens:4,output_tokens:1}}];
  const r=await runAudited(process.execPath,["-e","process.stdout.write(process.argv[1])",rows.map(JSON.stringify).join("\n")+"\n"],
    {dir},{env:clientEnv()},logs,pkg);
  assert.equal(r.drained,true);assert.equal(r.complete,true);assert.ok(r.processes>=2);
  assert.ok(!JSON.stringify(r.events).includes(marker));assert.equal(r.access.status,"OK");
  const markerFile=path.join(dir,"unfunded-launch");
  const refused=await runAudited(process.execPath,["-e","require('node:fs').writeFileSync(process.argv[1],'started')",markerFile],{dir},{env:clientEnv()},logs,pkg);
  assert.equal(refused.drained,true);assert.equal(refused.complete,false);
  await assert.rejects(fs.stat(markerFile),{code:"ENOENT"});assert.equal((await fs.readdir(logs)).length,1);
  await assert.rejects(gradeStopped({dir},"freight",null,null,false),/descendants have not stopped/);
});
