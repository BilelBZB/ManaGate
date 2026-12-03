import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";

const [mana,rtk,corpus]=process.argv.slice(2).map(p=>path.resolve(p));
const cache=await fs.realpath(".tmp-dist"),cwd=await fs.realpath(corpus);
if(!/^arch-[^/]+\/corpus$/.test(path.relative(cache,cwd).split(path.sep).join("/")))throw Error("Supply an existing architecture benchmark corpus");
const scratch=await fs.mkdtemp(path.join(cache,"installed-git-"));
const env={...process.env,MANA_HOME:path.join(scratch,"mana"),RTK_DB_PATH:path.join(scratch,"rtk.db"),RTK_RECALL_DB:path.join(scratch,"recall.db"),CLAUDE_CONFIG_DIR:path.join(scratch,"rtk-config"),GIT_CONFIG_GLOBAL:path.join(scratch,"empty"),GIT_CONFIG_NOSYSTEM:"1",LC_ALL:"C",NO_COLOR:"1",TERM:"dumb"};
for(const k of ["MANA_SESSION_ID","MANA_MISSION_ID","MANA_NATIVE_SESSION","MANA_STORAGE","ECC_SESSION_ID","CLAUDE_SESSION_ID"])delete env[k];
function run(binary,args){
  const before=performance.now();
  const r=spawnSync(binary,args,{cwd,env,encoding:"utf8",windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
  const ms=performance.now()-before;
  if(r.status!==0)throw Error(r.error?.message??r.stderr);
  return {ms,text:r.stdout+(r.stderr||"")};
}
const version=run(rtk,["--version"]).text.trim();assert.match(version,/\b0\.49\.0\b/);
const commands=["status","diff"],arms=["git","rtk","mana"],rows=[];
const baseline=Object.fromEntries(commands.map(t=>[t,run("git",[t]).text]));
const bootstrap=run(mana,["reduce","--","git","status"]).ms;
for(let i=0;i<20;i++)for(const task of commands)for(let k=0;k<3;k++){
  const arm=arms[(k+i)%3];
  const r=arm==="git"?run("git",[task]):arm==="rtk"?run(rtk,["git",task]):run(mana,["reduce","--","git",task]);
  let proof=false;
  if(arm==="mana"){
    const id=/\nresult=([0-9A-F]{8})\n?$/.exec(r.text)?.[1];
    if(id){const page=JSON.parse(run(mana,["recall",id,"stdout","0","65536"]).text);assert.equal(page.nextOffset,null);assert.equal(page.text,redactSensitiveText(baseline[task]));proof=true;}
    else assert.equal(r.text,redactSensitiveText(baseline[task]));
  }
  rows.push({arm,task,ms:r.ms,tokens:await countTokens(r.text),proof});
}
const groups={};const q=(xs,f)=>Number(xs.sort((a,b)=>a-b)[Math.ceil(xs.length*f)-1].toFixed(2));
for(const task of commands)for(const arm of arms){const cells=rows.filter(r=>r.arm===arm&&r.task===task);
  groups[task+"."+arm]={n:cells.length,p50Ms:q(cells.map(c=>c.ms),.5),p95Ms:q(cells.map(c=>c.ms),.95),medianTokens:q(cells.map(c=>c.tokens),.5),retrieved:cells.filter(c=>c.proof).length};}
const sha=s=>createHash("sha256").update(s).digest("hex");
console.log(JSON.stringify({os:process.platform,node:process.version,rtk:version,scope:"Installed CLI and separate OS process per sample. Project session bootstrapped once. Retrieval verified outside timings. Counts are local o200k, not provider usage.",bootstrapMs:Number(bootstrap.toFixed(2)),fixtureHashes:Object.fromEntries(commands.map(t=>[t,sha(baseline[t])])),groups},null,2));
