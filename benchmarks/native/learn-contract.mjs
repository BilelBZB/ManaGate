/** `mana learn` contract (R5 offline evaluation, native, no Node).
 * Real runs produce Adaptive decisions; the report counts exactly the results that carry one,
 * splits them chronologically, applies nothing, writes nothing, and never contains output text
 * (a unique marker in the outputs must not appear). Flags are validated. Contexts (tool, language,
 * project) and the learned policy (promote, enable, disable, reset, audited application) are checked
 * functionally (Rust-only feature: no TypeScript twin).
 * Usage: node benchmarks/native/learn-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Usage: learn-contract.mjs <launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"learn-"));
const bin=path.join(work,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
const noNode=path.join(work,"no-node.cjs");fs.writeFileSync(noNode,"throw new Error('no-node-allowed');\n");
const ws=path.join(work,"project");fs.mkdirSync(ws);execFileSync("git",["init","--quiet",ws]);
const marker="LEARN-MARKER-7f3c";
const gen=path.join(work,"gen.js");
fs.writeFileSync(gen,`for(let n=1;n<=400;n++)console.log("line "+n+" ${marker} value="+n);\n`);
const home=path.join(work,"home");
const env={...process.env,MANA_HOME:home,MANA_SESSION_ID:"learn"};
for(const k of ["MANA_MISSION_ID","MANA_NATIVE_TRACE","MANA_CONTEXT_MODE","NODE_OPTIONS"])delete env[k];
for(let i=0;i<8;i++){const r=spawnSync(bin,["run","--",process.execPath,gen],{cwd:ws,env,encoding:"utf8"});assert.equal(r.status,0,r.stderr);}
const results=[];
for(const s of fs.readdirSync(path.join(home,"sessions")))for(const id of fs.readdirSync(path.join(home,"sessions",s,"results"))){
  const j=JSON.parse(fs.readFileSync(path.join(home,"sessions",s,"results",id,"reduced.json"),"utf8"));
  if(j.delivery?.engine&&typeof j.delivery.engine==="object")results.push(j);
}
assert.ok(results.length>=6,"Adaptive decisions recorded: "+results.length);
const files=()=>execFileSync("find",[home,"-type","f"]).toString().split("\n").filter(Boolean).sort().map(f=>f+":"+fs.statSync(f).mtimeMs);
const before=files();
const learn=args=>spawnSync(bin,["learn",...args],{cwd:ws,env:{...env,NODE_OPTIONS:"--require="+noNode},encoding:"utf8"});
const r=learn([]);assert.equal(r.status,0,r.stderr);
assert.deepEqual(files(),before,"the evaluation wrote files");
assert.ok(!r.stdout.includes(marker),"output text leaked into the report");
const v=JSON.parse(r.stdout);
assert.equal(v.applied,false);assert.equal(v.mode,"advisory");
assert.equal(v.samples.tuning+v.samples.holdout,results.length);
assert.equal(v.samples.holdout,results.length-Math.floor(results.length*0.7));
assert.ok(v.families.every(f=>["keep","confirmed","rejected","insufficient"].includes(f.verdict)));
const half=JSON.parse(learn(["--holdout","0.5","--min","1"]).stdout);
assert.equal(half.samples.holdout,results.length-Math.floor(results.length*0.5));
for(const bad of [["--holdout","0.95"],["--min","0"],["--bogus"]])assert.equal(learn(bad).status,2,bad.join(" "));
// Contexts: per tool, language and project, same verdict rules; text never leaks.
assert.ok(Array.isArray(v.contexts)&&v.contexts.every(c=>["tool","language","project"].includes(c.level)));
// Learned policy: promote writes confirmed entries only; enable/disable/reset keep evidence.
const promoted=learn(["promote","--min","1"]);assert.equal(promoted.status,0,promoted.stderr);
const policyFile=path.join(home,"learned","policy.json");
const policy=JSON.parse(fs.readFileSync(policyFile,"utf8"));
assert.equal(policy.format,"mana.learned-policy.v1");assert.equal(policy.enabled,true);
assert.ok(policy.entries.every(e=>e.key&&e.engine&&e.savingPerRun>0&&e.evidence),"only confirmed, evidenced entries");
assert.ok(!fs.readFileSync(policyFile,"utf8").includes(marker),"output text leaked into the policy");
// Application: an enabled entry for this run's family lowers its engine's predicted cost and
// is audited; disabled, it is ignored; reset retires it without deleting anything.
const reduced=fs.readdirSync(path.join(home,"sessions")).flatMap(s=>fs.readdirSync(path.join(home,"sessions",s,"results")).map(id=>path.join(home,"sessions",s,"results",id,"reduced.json"))).filter(f=>fs.existsSync(f)).map(f=>JSON.parse(fs.readFileSync(f,"utf8"))).find(r=>r.delivery?.engine?.group);
const group=reduced.delivery.engine.group;
policy.entries=[{key:group,engine:"unchanged",arbiter:"full",savingPerRun:1e9,evidence:{note:"contract"}}];
fs.writeFileSync(policyFile,JSON.stringify(policy));
const audit=path.join(home,"learned","applied.jsonl");
const auditLines=()=>fs.existsSync(audit)?fs.readFileSync(audit,"utf8").split("\n").filter(Boolean).length:0;
const runOnce=()=>{const r=spawnSync(bin,["run","--",process.execPath,gen],{cwd:ws,env,encoding:"utf8"});assert.equal(r.status,0,r.stderr);return r.stdout;};
const a0=auditLines();runOnce();const a1=auditLines();
assert.ok(a1>a0,"an enabled learned entry is applied and audited");
assert.ok(JSON.parse(fs.readFileSync(audit,"utf8").trim().split("\n").at(-1)).key===group);
assert.equal(learn(["disable"]).status,0);runOnce();assert.equal(auditLines(),a1,"a disabled policy is ignored");
assert.equal(JSON.parse(learn(["status"]).stdout).enabled,false);
const reset=JSON.parse(learn(["reset"]).stdout);assert.ok(reset.retired&&fs.existsSync(reset.retired)&&!fs.existsSync(policyFile));
assert.ok(fs.existsSync(audit),"the audit trail is kept");
assert.equal(learn(["enable"]).status,1,"nothing to enable after a reset");
console.log(JSON.stringify({format:"mana.learn-contract.v2",platform:process.platform,samples:results.length,families:v.families.length,contexts:v.contexts.length,promoted:JSON.parse(promoted.stdout).entries.length,result:"PASS"}));
