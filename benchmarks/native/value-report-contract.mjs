/** `mana value` contract (R3 consolidated report, native, no Node).
 * Two sessions over two projects: measured totals equal the sum of `mana gain` per session
 * (rawTokens, returnedTokens), breakdowns by tool/engine/project/task type/source add up to the
 * totals, a recall of a stored result counts as evidence reuse, identical reruns are reported
 * only under `estimated`, `--here` keeps the current project, `--days` and bad flags behave, and
 * the report writes nothing.
 * Usage: node benchmarks/native/value-report-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Usage: value-report-contract.mjs <launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"value-"));
const bin=path.join(work,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
const noNode=path.join(work,"no-node.cjs");fs.writeFileSync(noNode,"throw new Error('no-node-allowed');\n");
const home=path.join(work,"home");
const base={...process.env,MANA_HOME:home,NODE_OPTIONS:"--require="+noNode};
for(const k of ["MANA_MISSION_ID","MANA_NATIVE_TRACE","MANA_SESSION_ID","MANA_CONTEXT_MODE"])delete base[k];
const project=name=>{const ws=path.join(work,name);fs.mkdirSync(ws);execFileSync("git",["init","--quiet",ws]);
  for(let i=0;i<40;i++)fs.writeFileSync(path.join(ws,`file-${i}.txt`),"x\n");
  execFileSync("git",["-C",ws,"add","."]);
  execFileSync("git",["-C",ws,"-c","user.name=mana","-c","user.email=mana@localhost","commit","--quiet","-m","init"]);return ws;};
const alpha=project("alpha"),beta=project("beta");
const run=(cwd,session,args)=>{const r=spawnSync(bin,args,{cwd,env:{...base,MANA_SESSION_ID:session},encoding:"utf8",timeout:60000});if(r.error)throw r.error;return r;};
for(let i=0;i<2;i++)assert.equal(run(alpha,"S-one",["run","--","git","ls-files"]).status,0);
assert.equal(run(alpha,"S-one",["run","--","git","status","--short"]).status,0);
assert.equal(run(beta,"S-two",["run","--","git","log","--oneline"]).status,0);
// Keep a real search-read operation in the second project. Git alone would put
// all five commands in version-control. Include a hidden file as ls -a did.
fs.writeFileSync(path.join(beta,".inventory"),"fixture\n");
const inventory=run(beta,"S-two",["run","--","rg","--files","--hidden","--no-ignore","--max-depth","1","--sort","path"]);
assert.equal(inventory.status,0,inventory.stderr);
const results=fs.readdirSync(path.join(home,"sessions"));
const betaResults=path.join(home,"sessions",results.find(s=>fs.readdirSync(path.join(home,"sessions",s,"results")).length===2),"results");
const reports=fs.readdirSync(betaResults).map(id=>path.join(betaResults,id));
const listing=reports.find(dir=>JSON.parse(fs.readFileSync(path.join(dir,"metadata.json"),"utf8")).executable==="rg");
assert.ok(listing,"missing rg receipt in beta");
const observed=fs.readFileSync(path.join(listing,"stdout.log"),"utf8").trimEnd().split(/\r?\n/).map(f=>f.replace(/^\.[\\/]/,"")).sort();
assert.deepEqual(observed,[".inventory",...Array.from({length:40},(_,i)=>`file-${i}.txt`)].sort(),"complete beta inventory");
const firstResult=fs.readdirSync(path.join(home,"sessions",results.find(s=>fs.readdirSync(path.join(home,"sessions",s,"results")).length===3),"results"))[0];
assert.equal(run(alpha,"S-one",["recall",firstResult]).status,0);
const gain=(cwd,s)=>JSON.parse(run(cwd,s,["gain"]).stdout);
const g1=gain(alpha,"S-one"),g2=gain(beta,"S-two");
// Portable (no find): every file of the Mana home modified after the marker file.
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const marker=fs.statSync(path.join(work,"no-node.cjs")).mtimeMs;
const snapshot=()=>walk(home).filter(f=>fs.statSync(f).mtimeMs>marker).sort();
const before=snapshot().map(f=>[f,fs.statSync(f).mtimeMs]);
const r=run(alpha,"S-one",["value"]);
assert.equal(r.status,0,r.stderr);
const v=JSON.parse(r.stdout);
assert.deepEqual(before,snapshot().map(f=>[f,fs.statSync(f).mtimeMs]),"the report wrote files");
assert.equal(v.sessions,2);
assert.equal(v.measured.runs,g1.executions+g2.executions);
assert.equal(v.measured.rawTokens,g1.rawTokens+g2.rawTokens,"raw tokens equal mana gain");
assert.equal(v.measured.deliveredTokens,g1.returnedTokens+g2.returnedTokens,"delivered tokens equal mana gain");
assert.equal(v.measured.localSavedTokens,v.measured.rawTokens-v.measured.deliveredTokens);
for(const dim of ["byTool","byEngine","byProject","byTaskType","bySource"]){
  const rows=Object.values(v[dim]);
  assert.equal(rows.reduce((n,x)=>n+x.runs,0),v.measured.runs,dim+" runs");
  assert.equal(rows.reduce((n,x)=>n+x.rawTokens,0),v.measured.rawTokens,dim+" raw");
  assert.equal(rows.reduce((n,x)=>n+x.deliveredTokens,0),v.measured.deliveredTokens,dim+" delivered");
}
assert.deepEqual(Object.keys(v.byTool).sort(),["git","rg"]);
assert.ok(v.byTool.rg.rawTokens>0&&v.byTool.rg.deliveredTokens>0);
assert.deepEqual(v.byTool.rg,v.byTaskType["search-read"]);
assert.equal(v.byTaskType["version-control"].runs,4);assert.equal(v.byTaskType["search-read"].runs,1);
assert.equal(Object.keys(v.byProject).length,2);
assert.ok(v.measured.evidenceReuse.count>=1,"recall of a stored result is evidence reuse");
assert.equal(v.estimated.avoidableRepeats.runs,1,"one identical rerun");
assert.ok(!("avoidableRepeats" in v.measured),"estimates stay apart");
const here=JSON.parse(run(beta,"S-two",["value","--here"]).stdout);
assert.equal(here.measured.runs,2);assert.deepEqual(Object.keys(here.byTool).sort(),["git","rg"]);
assert.deepEqual(here.byTool.rg,v.byTool.rg);
assert.equal(JSON.parse(run(alpha,"S-one",["value","--days","1"]).stdout).measured.runs,5);
assert.equal(run(alpha,"S-one",["value","--days","0"]).status,2);
assert.equal(run(alpha,"S-one",["value","--bogus"]).status,2);
const empty=spawnSync(bin,["value"],{cwd:alpha,env:{...base,MANA_HOME:path.join(work,"empty")},encoding:"utf8"});
assert.equal(empty.status,0);assert.equal(JSON.parse(empty.stdout).sessions,0);
console.log(JSON.stringify({format:"mana.value-report-contract.v1",platform:process.platform,
  runs:v.measured.runs,inventoryFiles:observed.length,searchRead:v.byTool.rg,rawTokens:v.measured.rawTokens,deliveredTokens:v.measured.deliveredTokens,result:"PASS"}));
