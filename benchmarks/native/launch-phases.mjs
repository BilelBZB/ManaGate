/** Where the time of one native launcher call goes, phase by phase (R6 performance work).
 * For each scenario: median wall time seen by the caller, and the in-process phases reported by
 * MANA_NATIVE_TRACE=1 (milliseconds between consecutive marks). Wall minus `total` is process
 * creation, image loading and teardown, outside the launcher. A direct `git` call gives the
 * floor. Scratch repository and Mana home only; nothing else is written.
 *
 * Phases of `mana run`: pre-package, pre-run, run-cli, classify (security), reducer-route
 * (route + argument redaction, first secret-rule compilation), dispatch, session, shim-plan,
 * allocate (result directory), process-drained (child run and pipes drained), metadata,
 * git-index, read-logs, reducer, deliver (tokenizer, delivery, session state), output.
 * Usage: node benchmarks/native/launch-phases.mjs <native launcher> [runs=15] */
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";import path from "node:path";import os from "node:os";
const bin=path.resolve(process.argv[2]??""),N=Number(process.argv[3]??15);
if(!fs.existsSync(bin))throw Error("Usage: launch-phases.mjs <launcher> [runs]");
const root=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"launch-phases-"));
const ws=path.join(root,"repo");fs.mkdirSync(ws);execFileSync("git",["init","-q",ws]);
for(let i=0;i<40;i++)fs.writeFileSync(path.join(ws,`f${i}.txt`),"x\n".repeat(20));
execFileSync("git",["-C",ws,"add","."]);execFileSync("git",["-C",ws,"-c","user.name=mana","-c","user.email=mana@localhost","commit","-qm","init"]);
for(let i=0;i<40;i++)fs.appendFileSync(path.join(ws,`f${i}.txt`),"y\n");
const home=path.join(root,"home");
const med=a=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.floor(s.length/2)]:null;};
const scenarios=[["mana --version",["--version"]],["git status (direct)",null,["status"]],["git diff (direct)",null,["diff"]],
  ["mana run git status",["run","--","git","status"]],["mana run git diff",["run","--","git","diff"]],
  ["mana run git log",["run","--","git","log","--oneline"]],["mana run git ls-files",["run","--","git","ls-files"]]];
const out={};
for(const [name,args,direct] of scenarios){
  const walls=[],phases={};
  for(let i=0;i<N;i++){
    const t=process.hrtime.bigint();
    const r=args?spawnSync(bin,args,{cwd:ws,env:{...process.env,MANA_HOME:home,MANA_NATIVE_TRACE:"1",MANA_SESSION_ID:"phases"},encoding:"utf8",windowsHide:true})
      :spawnSync("git",direct,{cwd:ws,encoding:"utf8",windowsHide:true});
    walls.push(Number(process.hrtime.bigint()-t)/1e6);
    const line=(r.stderr||"").split("\n").find(l=>l.includes("manaNativeTrace"));
    if(line){const tr=JSON.parse(line).manaNativeTrace;let prev=0;for(const [p,us] of tr.phases){(phases[p]??=[]).push((us-prev)/1000);prev=us;}(phases.total??=[]).push(tr.total/1000);}
  }
  const p=Object.fromEntries(Object.entries(phases).map(([k,v])=>[k,+med(v).toFixed(2)]));
  const wall=+med(walls).toFixed(2);
  out[name]={wallMs:wall,outsideProcessMs:p.total!==undefined?+(wall-p.total).toFixed(2):null,phasesMs:p};
}
console.log(JSON.stringify({format:"mana.launch-phases.v1",platform:process.platform,arch:process.arch,cpus:os.cpus().length,runs:N,launcher:bin,scenarios:out},null,1));
