/** Windows sharing and ledger checks on separate synthetic homes. No change to a real Mana session. */
import fs from "node:fs";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {fileURLToPath} from "node:url";
import {createInterface} from "node:readline";
const dir=fs.mkdtempSync(path.resolve(process.env.MANA_VALIDATION_DIR??".mana-validation","windows-hook-"));
const pkg=path.join(dir,"pkg"),project=path.join(dir,"MixedCase"),noNode=path.join(dir,"empty");
for(const p of [pkg,project,noNode])fs.mkdirSync(p);
const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
fs.symlinkSync(path.dirname(path.dirname(cli)),path.join(pkg,"dist"),"junction");
const exe=path.join(pkg,"mana.exe");fs.copyFileSync(process.argv[2],exe);
const input=JSON.stringify({cwd:project,session_id:"test",hook_event_name:"PostToolUse",tool_name:"Bash",tool_input:{command:"git status"},tool_response:{stdout:"ok",stderr:"",interrupted:false}});
const session="H"+createHash("sha256").update(JSON.stringify([path.resolve(project).toLowerCase(),"test"])).digest("hex").slice(0,32).toUpperCase();
const env={...process.env,MANA_HOME:path.join(dir,"state")};
for(const key of ["MANA_SESSION_ID","MANA_MISSION_ID","MANA_PROFILE_FILE"])delete env[key];
const stable=["hook","claude"];
const run=(bin,args,e)=>spawnSync(bin,args,{cwd:project,env:e,input,encoding:"utf8",timeout:10000,windowsHide:true});
const withoutNode={...env,Path:noNode,PATH:noNode};
for(let i=0;i<2;i++)assert.equal(run(process.execPath,[cli,...stable],env).status,0);
const file=path.join(env.MANA_HOME,"sessions",session,"state.json"),original=fs.readFileSync(file,"utf8");
const native=run(exe,stable,withoutNode);
assert.equal(native.status,0,native.stderr);const updated=fs.readFileSync(file,"utf8");
assert.equal(JSON.parse(updated).hookCounts["claude.short-output"],3);
const locked=spawn("powershell.exe",["-NoProfile","-NonInteractive","-Command",'$ErrorActionPreference="Stop";$f=[IO.File]::Open($env:HOOK_FILE,"Open","Read","Read");try{[Console]::WriteLine("ready");[Console]::Out.Flush();[Console]::ReadLine()|Out-Null}finally{$f.Dispose()}'],{env:{...env,HOOK_FILE:file},stdio:["pipe","pipe","pipe"],windowsHide:true});
const exit=once(locked,"close"),lines=createInterface({input:locked.stdout});
let renameCode;const copy=path.join(dir,"rename-probe");
try{
  const timer=setTimeout(()=>locked.kill(),15000);
  try{
    const first=await Promise.race([once(lines,"line").then(([line])=>line),exit.then(()=>"closed")]);assert.equal(first,"ready");
    fs.writeFileSync(copy,updated,{flag:"wx"});
    try{fs.renameSync(copy,file);}catch(e){renameCode=e.code;}
    assert.ok(["EACCES","EBUSY","EPERM"].includes(renameCode));
    assert.notEqual(run(exe,stable,withoutNode).status,0);assert.equal(fs.readFileSync(file,"utf8"),updated);
  }finally{clearTimeout(timer);}
}finally{locked.stdin.end("\n");await exit;lines.close();}
const sampler=process.argv[3]&&path.resolve(process.argv[3]);
const samples={};
if(sampler)for(const [kind,binary,args,e] of [["rust",exe,stable,withoutNode],["node",process.execPath,[cli,...stable],env]]){
  const mem=[],cpu=[];
  for(let i=0;i<5;i++){
    const receipt=path.join(dir,kind+"-"+i+".txt");
    const r=run(sampler,[receipt,binary,...args],e);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,native.stdout);
    const [ms,bytes]=fs.readFileSync(receipt,"utf8").trim().split(/\s+/).map(Number);assert.ok(bytes>0);mem.push(bytes);cpu.push(ms);
  }
  samples[kind]={cpuMs:cpu.sort((a,b)=>a-b)[2],peakWorkingSetBytes:mem.sort((a,b)=>a-b)[2]};
}
// A foreign serializer may use an alternative spelling for the same JSON number.
// Delivery must delegate or produce exactly the bytes Node writes.

const numbers = [];
for (const literal of ["0.0", "1.50", "5E-1", "0.0000001", "1e21", "9007199254740993",
    "0.000001", "1.0000000000000001", "-0.0", "1000000000000000.3", "562949953421312.3"]) {
  const foreign = original.replace('"revision": 0', '"revision": ' + literal);
  assert.notEqual(foreign, original);
  fs.writeFileSync(file, foreign);
  const check = run(exe, stable, withoutNode);
  const actual = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, foreign);
  assert.equal(run(process.execPath, [cli, ...stable], env).status, 0);
  const expected = fs.readFileSync(file, "utf8");
  const byteParity = check.status === 0 ? actual === expected : actual === foreign;
  numbers.push({literal, canonical: JSON.stringify(Number(literal)), delegated: check.status !== 0, byteParity});
}
console.log(JSON.stringify({sessionIdMatched: true, renamed: true, renameRefusal: renameCode,
  lockDidNotAdvance: true, samples, stdoutTokens: await countTokens(native.stdout), numbers}, null, 2));
assert.deepEqual(numbers.filter(row => !row.byteParity), [], "Native ledger differs from the TypeScript serialization");
