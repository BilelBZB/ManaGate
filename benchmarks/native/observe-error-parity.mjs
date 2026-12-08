#!/usr/bin/env node
/**
 * Contract: `mana observe <capture>` on invalid captures, native (zod issues and the process-state
 * error reproduced in native/src/observe_cli.rs) against the TypeScript CLI. Compared: exit status
 * and stderr without stack frames. Valid captures are compared by run-parity.
 *
 * Usage: node benchmarks/native/observe-error-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const bin=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(bin),"usage: observe-error-parity.mjs <mana-launcher>");
const repo=fileURLToPath(new URL("../..",import.meta.url));
const cli=path.join(repo,"dist","cli","index.js");
const cases=Number(process.argv.find(a=>a.startsWith("--cases="))?.slice(8)??300);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"observe-errors-"));
let seed=5;const r=()=>((seed=(seed*1103515245+12345)>>>0)/2**32);const pick=a=>a[Math.floor(r()*a.length)];
const values=[undefined,null,true,1,1.5,-3,"","x","a".repeat(1025),[],["a",2],["b".repeat(4097)],Array(257).fill("x"),{},
  "2026-01-01T00:00:00Z","2026-02-29T10:00:00Z","2024-02-29T10:00:00+01:00","2026-01-01T10:00:00.5-0130","bad","SIGTERM","SIGFAKE"];
const keys=["executable","args","stdout","stderr","exitCode","timedOut","signal","startedAt","finishedAt","extra","zz"];
const clean=t=>t.replace(/\n    at .*/g,"");
const env={...process.env,MANA_SESSION_ID:"observe-errors"};
for(const k of ["MANA_HOME","MANA_MISSION_ID","MANA_PROFILE_FILE","MANA_STORAGE"])delete env[k];
let errors=0,native=0;
for(let i=0;i<cases;i++){
  const capture={executable:"git",args:["status"],stdout:"",stderr:"",exitCode:0,timedOut:false,startedAt:"2026-01-01T00:00:00Z",finishedAt:"2026-01-01T00:00:01Z"};
  for(let k=0;k<1+Math.floor(r()*3);k++){const key=pick(keys),value=pick(values);if(value===undefined)delete capture[key];else capture[key]=value;}
  const doc=r()<0.05?pick([[],"text",3]):capture;
  // A few captures are not JSON at all: V8's `SyntaxError` text, natively.
  const text=r()<0.08?pick(["","{",JSON.stringify(doc).slice(0,-1),JSON.stringify(doc)+"x","{'a':1}","[1,]",JSON.stringify(doc).replace(":",""),"NaN"]):JSON.stringify(doc);
  const file=path.join(work,"c"+i+".json");fs.writeFileSync(file,text);
  const a=spawnSync(bin,["observe",file],{cwd:work,env:{...env,MANA_HOME:path.join(work,"a"+i),MANA_NATIVE_TRACE:"1"},encoding:"utf8",windowsHide:true});
  const b=spawnSync(process.execPath,[cli,"observe",file],{cwd:work,env:{...env,MANA_HOME:path.join(work,"b"+i)},encoding:"utf8",windowsHide:true});
  if(b.status===0)continue;
  errors++;
  const lines=a.stderr.split("\n");
  if(lines.some(l=>/"path":"observe-native"/.test(l)))native++;
  const stderr=lines.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n");
  assert.equal(a.status,b.status,`case ${i}: status ${text.slice(0,200)}`);
  assert.equal(clean(stderr),clean(b.stderr),`case ${i}: stderr ${text.slice(0,200)}`);
}
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.observe-error-parity.v1",platform:process.platform,cases,errors,native,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
