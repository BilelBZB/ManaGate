/** `mana learn` contract (R5 offline evaluation, native, no Node).
 * Real runs produce Adaptive decisions; the report counts exactly the results that carry one,
 * splits them chronologically, applies nothing, writes nothing, and never contains output text
 * (a unique marker in the outputs must not appear). Flags are validated.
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
console.log(JSON.stringify({format:"mana.learn-contract.v1",platform:process.platform,samples:results.length,families:v.families.length,result:"PASS"}));
