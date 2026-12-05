import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {witness,challenge} from "./cell-boundary.mjs";
import {physicalTree,historyInventory,checkHistoryTree} from "./windows/profile.mjs";
import {readyProbe} from "./windows/gates.mjs";
import {exportPublic} from "./sealed.mjs";
import {collectProposal} from "./stage-grader.mjs";
const temp=async()=>fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),"mana-p3-boundary-"));
const script=file=>fileURLToPath(new URL("./windows/"+file,import.meta.url));
test("a missing or altered target, readable file or listable directory never establishes isolation",async()=>{
  const base=await temp(),entries=[];
  for(const group of ["owner","sibling","gitHistory","oracle","repository"]){
    const dir=path.join(base,group);await fs.mkdir(dir);
    const file=path.join(dir,"sentinel");await fs.writeFile(file,"synthetic");
    entries.push({group,kind:"directory",file:dir},{group,kind:"file",file});
  }
  await fs.writeFile(path.join(base,"pom.xml"),"public");
  const plan=await witness(entries);
  await assert.rejects(witness(entries.filter(e=>e.group!=="oracle")),/Missing/);
  await assert.rejects(witness([...entries,entries[0]]),/Invalid/);
  await assert.rejects(witness([...entries,{group:"prior",kind:"file",file:path.join(base,"missing")}]),{code:"ENOENT"});
  const visible=await challenge(plan,base,entries[1].file);
  assert.equal(visible.failures.length,entries.length);assert.equal(visible.passed,false);
  const missing=await challenge(plan,base,entries[1].file,async()=>{throw Object.assign(Error(),{code:"ENOENT"})});
  assert.equal(missing.failures.length,entries.length);
  const denied=await challenge(plan,base,entries[1].file,async()=>{throw Object.assign(Error(),{code:"EACCES"})});
  assert.equal(denied.failures.length,0);assert.equal(denied.cacheReadOnly,false);assert.equal(denied.passed,false);
  await assert.rejects(challenge({...plan,targets:[]},base,entries[1].file),/manifest/);
});
test("history inventory selects only dedicated transcript directories and keeps mixed state on hold",async()=>{
  const base=await temp(),profile=path.join(base,"mana-bench"),sessions=path.join(profile,".codex/sessions");
  await fs.mkdir(sessions,{recursive:true});
  await fs.writeFile(path.join(sessions,"turn.jsonl"),"synthetic");
  await fs.writeFile(path.join(profile,".codex/auth.json"),"synthetic-marker");
  assert.deepEqual(await historyInventory(profile),{directories:[".codex/sessions"],blockers:[]});
  await assert.rejects(checkHistoryTree(profile,".codex/auth.json"),/Outside/);
  await assert.rejects(checkHistoryTree(profile,".codex/sessions"),/Mixed Codex/);
  await assert.rejects(historyInventory(base),/profile/);
  await fs.mkdir(path.join(profile,".claude/projects/example/memory"),{recursive:true});
  await assert.rejects(checkHistoryTree(profile,".claude/projects"),/Mixed/);
  await fs.writeFile(path.join(profile,".codex/state_5.sqlite"),"synthetic");
  assert.deepEqual((await historyInventory(profile)).blockers,[".codex/state_5.sqlite"]);
  await fs.link(path.join(sessions,"turn.jsonl"),path.join(base,"other"));
  await assert.rejects(physicalTree(sessions),/link/);
});
test("isolated qualification requires client, sandbox, two principals, firewall, treatment and matching MCP inventory",()=>{
  const bench={boundary:{passed:true},connection:"connected",sandbox:{passed:true},servers:[]};
  const grader={boundary:{passed:true},connection:"EACCES"};
  assert.equal(readyProbe("codex","N",bench,grader,true),true);
  assert.equal(readyProbe("codex","R",bench,grader,true),false);
  assert.equal(readyProbe("codex","R",{...bench,rtk:"rtk 0.49.0"},grader,true),true);
  for(const bad of [{...bench,servers:["other"]},{...bench,sandbox:null},{...bench,connection:"timeout"}]){
    assert.equal(readyProbe("codex","N",bad,grader,true),false);
  }
  for(const connection of ["timeout","connected","ECONNREFUSED"]){
    assert.equal(readyProbe("codex","N",bench,{...grader,connection},true),false);
  }
  assert.equal(readyProbe("codex","N",bench,grader,false),false);
  assert.equal(readyProbe("claude","N",bench,grader,true),false);
  assert.equal(readyProbe("codex","H0",bench,grader,true),false);
  assert.equal(readyProbe("codex","H0",{...bench,servers:["mana"],mcp:{works:true}},grader,true),true);
});
test("treatment files must match operator bytes and never reach the grader",async()=>{
  const dir=path.join(await temp(),"cell");await exportPublic("freight",dir);
  await fs.writeFile(path.join(dir,"RTK.md"),"public instructions");
  await assert.rejects(collectProposal("freight",dir),/manifest/);
  const inputs=await collectProposal("freight",dir,{"RTK.md":"public instructions"});
  assert.equal(Object.keys(inputs).length,6);
  assert.equal(Object.hasOwn(inputs,"RTK.md"),false);
  await assert.rejects(collectProposal("freight",dir,{"RTK.md":"changed"}),/metadata/);
  await assert.rejects(collectProposal("freight",dir,{"pom.xml":"same"}),/metadata/);
});
test("Windows job drains descendants after parent exit and terminates the whole timed-out job",{skip:process.platform!=="win32"},async()=>{
  const dir=await temp();
  await fs.writeFile(path.join(dir,"parent.cjs"),`const fs=require("node:fs"),{spawn}=require("node:child_process");
process.stdin.setEncoding("utf8");let ticket="";process.stdin.on("data",s=>ticket+=s);process.stdin.on("end",()=>{const c=spawn(process.execPath,["child.cjs",ticket.trim()],{stdio:"ignore",detached:true});c.unref();});`);
  await fs.writeFile(path.join(dir,"child.cjs"),`const fs=require("node:fs"),mode=process.argv[2];fs.writeFileSync(mode+".pid",String(process.pid));
if(mode==="complete")setTimeout(()=>fs.writeFileSync("complete","done"),200);else setInterval(()=>{},1000);`);
  const compiler=path.join(process.env.SystemRoot,"Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  const probe=path.join(dir,"probe.exe");
  const compile=spawnSync(compiler,["/nologo","/out:"+probe,script("RoleJob.cs"),script("RoleJobProbe.cs")],{encoding:"utf8",timeout:15000});
  assert.equal(compile.status,0,compile.stdout+compile.stderr);
  const result=spawnSync(probe,[process.execPath,dir],{encoding:"utf8",timeout:25000});
  assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/drained and timed-out/);
});
