/** `mana learn` contract (R5 offline evaluation, native, no Node).
 * Real runs produce Adaptive decisions; the report counts exactly the results that carry one,
 * splits them chronologically, applies nothing, writes nothing, and never contains output text
 * (a unique marker in the outputs must not appear). Flags are validated. Contexts (tool, language,
 * project) and the learned policy lifecycle are checked functionally (Rust-only feature, no
 * TypeScript twin): promote never replaces a policy when nothing is promotable and writes a
 * disabled policy; enable needs the policy id (explicit authorization); a stale generation or a
 * tampered policy is never applied; the audit separates the adjustment from the strategy chosen
 * and its outcome; disable, reset and rollback keep the evidence; concurrent changes leave a
 * whole policy and no temporary file. Portable: no shell tool (find, ls) is used.
 * Usage: node benchmarks/native/learn-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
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
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const files=()=>walk(home).sort().map(f=>f+":"+fs.statSync(f).mtimeMs);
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
// Promotion thresholds are reported apart from the experimental --min.
assert.equal(v.promotionThresholds.minSamples,20);assert.ok(v.families.every(f=>typeof f.promotable==="boolean"&&Array.isArray(f.promotionBlockers)));
// Learned policy. 8 runs never meet the promotion thresholds: nothing is written.
const policyFile=path.join(home,"learned","policy.json");
const promoted=JSON.parse(learn(["promote","--min","1"]).stdout);
assert.equal(promoted.promoted,false);assert.ok(!fs.existsSync(policyFile),"an empty promotion wrote a policy");
// A reviewed policy, as promote would write it (disabled), with its content id.
const canonical=v=>Array.isArray(v)?"["+v.map(canonical).join(",")+"]":v&&typeof v==="object"?"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}":JSON.stringify(v);
const status0=JSON.parse(learn(["status"]).stdout);assert.equal(status0.present,false);
const reduced=walk(path.join(home,"sessions")).filter(f=>f.endsWith("reduced.json")).map(f=>JSON.parse(fs.readFileSync(f,"utf8"))).find(r=>r.delivery?.engine?.group);
const group=reduced.delivery.engine.group;
const make=(gen,entries,enabled=false)=>{const p={format:"mana.learned-policy.v2",enabled,generation:gen,samples:{tuning:70,holdout:30},entries};
  p.id=createHash("sha256").update(canonical({entries:p.entries,generation:p.generation,samples:p.samples})).digest("hex").slice(0,16);return p;};
const entries=[{key:group,engine:"unchanged",arbiter:"full",savingPerRun:1000000000,evidence:{note:"contract"}}];
const audit=path.join(home,"learned","applied.jsonl");
const auditLines=()=>fs.existsSync(audit)?fs.readFileSync(audit,"utf8").split("\n").filter(Boolean):[];
const runOnce=()=>{const r=spawnSync(bin,["run","--",process.execPath,gen],{cwd:ws,env,encoding:"utf8"});assert.equal(r.status,0,r.stderr);return r.stdout;};
fs.mkdirSync(path.dirname(policyFile),{recursive:true});
// Generation is reported by status once a policy exists.
fs.writeFileSync(policyFile,JSON.stringify(make("probe",entries)));
const current=JSON.parse(learn(["status"]).stdout).currentGeneration;assert.ok(current,"current generation reported");
assert.equal(JSON.parse(learn(["status"]).stdout).state,"stale");
// Disabled: never applied.
const policy=make(current,entries);fs.writeFileSync(policyFile,JSON.stringify(policy));
let st=JSON.parse(learn(["status"]).stdout);assert.equal(st.state,"valid");assert.equal(st.enabled,false);assert.equal(st.applied,false);assert.equal(st.id,policy.id);
const a0=auditLines().length;runOnce();assert.equal(auditLines().length,a0,"a disabled policy was applied");
// Enabling needs the exact id.
assert.equal(learn(["enable"]).status,2,"enable without id");
assert.equal(learn(["enable","0000000000000000"]).status,1,"enable with a wrong id");
assert.equal(JSON.parse(fs.readFileSync(policyFile,"utf8")).enabled,false);
assert.equal(learn(["enable",policy.id]).status,0);
st=JSON.parse(learn(["status"]).stdout);assert.equal(st.applied,true);
// Applied and audited: the adjustment line, apart from the chosen strategy and its outcome.
runOnce();const lines=auditLines();assert.ok(lines.length>a0,"an enabled policy is applied and audited");
const last=JSON.parse(lines.at(-1));
assert.equal(last.format,"mana.learned-audit.v2");assert.equal(last.key,group);assert.equal(last.recommended,"unchanged");assert.equal(last.policy,policy.id);
assert.equal(last.predictedAfter,last.predictedBefore-1000000000);assert.equal(typeof last.decisive,"boolean");
assert.ok(!("chosen" in last)&&!("outcome" in last),"the audit line claims a decision or an outcome");
const rep=JSON.parse(learn(["audit"]).stdout);assert.equal(rep.adjustments,lines.length);assert.ok(rep.chosenAsRecommended<=rep.adjustments);
// A tampered policy (changed after review) is invalid and ignored, even enabled.
const tampered={...JSON.parse(fs.readFileSync(policyFile,"utf8"))};tampered.entries=[{...entries[0],savingPerRun:5}];
fs.writeFileSync(policyFile,JSON.stringify(tampered));assert.equal(JSON.parse(learn(["status"]).stdout).state,"invalid");
const a2=auditLines().length;runOnce();assert.equal(auditLines().length,a2,"a tampered policy was applied");
fs.writeFileSync(policyFile,JSON.stringify({...policy,enabled:true}));
// Concurrent changes: whole policy, no temporary file left.
const procs=[];const {spawn}=await import("node:child_process");
for(let i=0;i<8;i++)procs.push(new Promise(res=>spawn(bin,["learn",i%2?"disable":"enable",...(i%2?[]:[policy.id])],{cwd:ws,env,stdio:"ignore"}).on("exit",res)));
await Promise.all(procs);
const after=JSON.parse(fs.readFileSync(policyFile,"utf8"));assert.equal(after.id,policy.id);
assert.deepEqual(fs.readdirSync(path.dirname(policyFile)).filter(n=>n.endsWith(".tmp")),[],"temporary file left");
// Disable, reset, rollback: evidence kept; a restored policy comes back disabled.
assert.equal(learn(["disable"]).status,0);const a3=auditLines().length;runOnce();assert.equal(auditLines().length,a3,"a disabled policy is ignored");
const reset=JSON.parse(learn(["reset"]).stdout);assert.ok(reset.retired&&fs.existsSync(reset.retired)&&!fs.existsSync(policyFile));
assert.ok(fs.existsSync(audit),"the audit trail is kept");
assert.equal(learn(["enable",policy.id]).status,1,"nothing to enable after a reset");
const back=JSON.parse(learn(["rollback"]).stdout);assert.equal(back.id,policy.id);assert.equal(back.enabled,false);assert.equal(back.state,"valid");
assert.equal(JSON.parse(learn(["status"]).stdout).applied,false);
assert.ok(fs.existsSync(reset.retired),"rollback deleted a retired policy");
for(const bad of [["status","--min","3"],["reset","x"]])assert.equal(learn(bad).status,2,bad.join(" "));
console.log(JSON.stringify({format:"mana.learn-contract.v3",platform:process.platform,samples:results.length,families:v.families.length,contexts:v.contexts.length,audited:auditLines().length,result:"PASS"}));
