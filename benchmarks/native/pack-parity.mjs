/**
 * Contract: native context packs and integrity guard (native/src/pack.rs) against
 * `packObservations` (src/core/context/pack.ts) and `preservesIntegrity`
 * (src/core/coverage/integrity.ts).
 *
 * Inputs (seeded): 1 to 34 results (duplicate ids included) built from fixture outputs and
 * synthetic text — protection words in any case and lookalikes (`failed=0`, `failed:0`,
 * `warnings`, `terrors`), statuses, retrievable or not, integrity absent, null, structured or
 * with facts, diagnostics; budgets at and beyond the limits (31, 32, 65536, 65537, 1.5) and
 * between; histories with frozen replacements, changed hashes, null replacements and unknown
 * members; goals in several languages; text holding `<|endoftext|>` (counted as ordinary text).
 * Integrity: canonical texts with required lines (`process_exit=`, `Caused by`, `SQLSTATE`,
 * `ORA-00942`, mixed case) and candidates missing facts, lines, or the structured text.
 *
 * Outputs are compared as `JSON.stringify` text, errors by message.
 *
 * Usage: node benchmarks/native/pack-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: pack-parity.mjs <mana-launcher>");
delete process.env.MANA_CONTEXT_MODE;
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {packObservations}=await imp("core/context/pack.js");
const {preservesIntegrity}=await imp("core/coverage/integrity.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??400);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const pick=(r,list)=>list[Math.floor(r()*list.length)];

const corpus=[];
const fixtures=path.join(root,"benchmarks","fixtures");
for(const name of fs.readdirSync(fixtures).sort()){const f=path.join(fixtures,name,"raw.stdout");if(fs.existsSync(f))corpus.push(fs.readFileSync(f,"utf8").slice(0,6000));}
const words=["ok","compiled","ERROR","Warning","warnings","failed=0","failed:0","failed=1","terrors","Exception","fatal","SQLSTATE","erreur","payment","invoice","facture","日本語","😀","<|endoftext|>","module","passed"];
const synthetic=r=>Array.from({length:1+Math.floor(r()*(r()<0.3?400:40))},()=>Array.from({length:1+Math.floor(r()*8)},()=>pick(r,words)).join(" ")).join("\n");
const goals=["","fix payment invoice","latest build failure","paiement facture","module compiled"];
const sha=t=>createHash("sha256").update(t).digest("hex");

const child=spawn(launcher,["internal","pack"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const mismatches=[];const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
let packs=0,packErrors=0,referenced=0,integrityChecks=0,preserved=0;

for(let c=0;c<generated;c++){
  const r=rng(c+211);
  const n=r()<0.03?33:1+Math.floor(r()*(r()<0.2?12:5));
  const results=Array.from({length:n},(_,i)=>{
    const text=r()<0.4?pick(r,corpus):synthetic(r);
    const res={resultId:r()<0.02&&i?"R0":"R"+i,text:r()<0.5?text.replace(/error|warn|fail|exception|fatal|erreur|sqlstate/gi,"x"):text,status:r()<0.85?"PASS":pick(r,["FAIL","UNKNOWN"]),retrievable:r()<0.9};
    const p=r();
    if(p<0.05)res.integrity=null;else if(p<0.1)res.integrity={facts:"exit=0"};
    if(r()<0.05)res.diagnostics=[{line:1}];else if(r()<0.05)res.diagnostics=[];
    return res;
  });
  if(r()<0.02)results.length=0;
  const history={};
  for(const res of results)if(r()<0.25){
    const q=r();
    history[res.resultId]=q<0.6?{hash:sha(res.text),replacement:"[frozen "+res.resultId+"]"}:q<0.75?{hash:sha(res.text)}:q<0.85?{hash:sha(res.text),replacement:null,note:1}:{hash:"0".repeat(64)};
  }
  const budget=r()<0.1?pick(r,[31,32,65536,65537,1.5]):32+Math.floor(r()*(r()<0.5?400:3000));
  const goal=pick(r,goals);
  let want;
  try{want={ok:await packObservations(results,budget,history,goal)};}catch(e){want={error:e.message};}
  const got=await ask({op:"pack",results,budget,history,goal});
  packs++;if(want.error)packErrors++;else referenced+=want.ok.metrics.referenced.length;
  if(JSON.stringify(want)!==JSON.stringify(got))record({c,kind:"pack",want:JSON.stringify(want).slice(0,500),got:JSON.stringify(got).slice(0,500)});

  const required=["process_exit=1","Caused by: java.lang.IllegalStateException","CAUSED BY: x","ERROR: SQLSTATE 23505","ORA-00942: table","reports_total=3","Timed_Out=true","notcaused byx","diagnostics_total=2"];
  const canon=Array.from({length:3+Math.floor(r()*6)},()=>r()<0.5?pick(r,required):pick(r,words)).join("\n");
  const integrity=pick(r,[undefined,null,{facts:"exit=1 tests=3"},{structured:true},{structured:false,facts:"f"},{}]);
  const kept=canon.split("\n").filter(()=>r()<0.8).join("\n");
  for(const candidate of [canon+"\nexit=1 tests=3 f",kept+"\nexit=1 tests=3 f",kept,"header\n"+canon,"undefined "+kept]){
    integrityChecks++;
    const result={text:canon,integrity};
    const w=preservesIntegrity(result,candidate),g=(await ask({op:"integrity",result,candidate})).ok;
    if(w)preserved++;
    if(w!==g)record({c,kind:"integrity",integrity,canon,candidate,want:w,got:g});
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
const report={format:"mana.pack-parity.v1",platform:process.platform,packs,packErrors,referenced,integrityChecks,preserved,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"pack parity mismatches");
