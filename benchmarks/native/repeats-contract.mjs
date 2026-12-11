/** `mana repeats` contract (R5, advisory repetition report, native only).
 * In a native-only package and in a hybrid package (TypeScript next to the launcher), without
 * Node: identical reruns are counted with their delivered tokens, a rerun after a workspace
 * change is a legitimate `changed` run, single runs are not reported, an argument is a usage
 * error, and nothing is written by the report itself.
 * Usage: node benchmarks/native/repeats-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Usage: repeats-contract.mjs <launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"repeats-"));
const noNode=path.join(work,"no-node.cjs");
fs.writeFileSync(noNode,"throw new Error('no-node-allowed');\n");
const layouts={};
for(const kind of ["native","hybrid"]){
  const dir=path.join(work,kind);fs.mkdirSync(dir);
  const bin=path.join(dir,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
  if(kind==="hybrid")fs.symlinkSync(path.join(repo,"dist"),path.join(dir,"dist"),process.platform==="win32"?"junction":"dir");
  layouts[kind]=bin;
}
const clean={...process.env,MANA_SESSION_ID:"repeats-contract"};
for(const k of ["MANA_HOME","MANA_MISSION_ID","NODE_OPTIONS","MANA_NATIVE_TRACE"])delete clean[k];
const results=[];
for(const [kind,bin] of Object.entries(layouts)){
  const home=path.join(work,"home-"+kind);
  // One fresh project per layout: the change below must be visible in each one.
  const ws=path.join(work,"project-"+kind);fs.mkdirSync(ws);execFileSync("git",["init","--quiet",ws]);
  fs.writeFileSync(path.join(ws,"a.txt"),"one\n");
  execFileSync("git",["-C",ws,"add","a.txt"]);
  execFileSync("git",["-C",ws,"-c","user.name=mana","-c","user.email=mana@localhost","commit","--quiet","-m","init"]);
  const run=(args,extra={})=>{
    const r=spawnSync(bin,args,{cwd:ws,env:{...clean,MANA_HOME:home,...extra},encoding:"utf8",timeout:60000,windowsHide:true});
    if(r.error)throw r.error;return r;
  };
  for(let i=0;i<3;i++)assert.equal(run(["run","--","git","log","--oneline","-1"]).status,0);
  assert.equal(run(["run","--","git","status","--short"]).status,0);
  fs.appendFileSync(path.join(ws,"a.txt"),kind+"\n"); // tracked file: the status output changes
  assert.equal(run(["run","--","git","status","--short"]).status,0);
  assert.equal(run(["run","--","git","status","--short"]).status,0);
  assert.equal(run(["run","--","git","rev-parse","--git-dir"]).status,0);
  const sessions=fs.readdirSync(path.join(home,"sessions"));
  assert.equal(sessions.length,1,kind+": one session");
  const stateFile=path.join(home,"sessions",sessions[0],"state.json");
  const before=fs.readFileSync(stateFile);
  const r=run(["repeats"],{NODE_OPTIONS:"--require="+noNode});
  assert.equal(r.status,0,kind+": "+r.stderr);assert.equal(r.stderr,"");
  assert.deepEqual(fs.readFileSync(stateFile),before,kind+": the report wrote to the session state");
  const report=JSON.parse(r.stdout);
  assert.equal(report.mode,"advisory");assert.equal(report.observations,7);
  const by=Object.fromEntries(report.groups.map(g=>[g.command,g]));
  assert.deepEqual(Object.keys(by).sort(),["git log --oneline -1","git status --short"],kind+": single runs are not reported");
  const log=by["git log --oneline -1"],status=by["git status --short"];
  assert.deepEqual([log.runs,log.identical,log.equivalent,log.changed],[3,2,0,0]);
  assert.ok(log.repeatedTokens>0);
  assert.deepEqual([status.runs,status.identical,status.changed],[3,1,1]);
  assert.equal(report.totals.identical,3);
  const u=run(["repeats","--all"],{NODE_OPTIONS:"--require="+noNode});
  assert.equal(u.status,2);assert.match(u.stderr,/^Mana Gate \(native\)\n\nUsage:\n/);
  results.push({kind,observations:report.observations,identical:report.totals.identical,changed:report.totals.changed,repeatedTokens:report.totals.repeatedTokens});
}
console.log(JSON.stringify({format:"mana.repeats-contract.v1",platform:process.platform,results,result:"PASS"}));
