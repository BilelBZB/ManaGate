/**
 * Contract: native signals, goal anchors, excerpts and Maven supplement policy
 * (native/src/signals.rs) against `scanSignals`, `GoalAnchors`, `excerpt` and `neededSupplement`.
 *
 * Inputs: fixture outputs and seeded synthetic streams (ANSI and OSC sequences, lone CR, CRLF,
 * diagnostics with lookalikes such as `failed=0`, Java/TS locations, Maven boilerplate, goal terms
 * in several languages, long lines past the 1 600-unit clip, astral characters). Lone surrogates
 * produced by JavaScript slicing are compared after `toWellFormed()`, which is how Node writes them.
 *
 * Usage: node benchmarks/native/signals-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: signals-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {scanSignals}=await imp("core/context/signals.js");
const {excerpt}=await imp("core/context/excerpt.js");
const {neededSupplement}=await imp("core/context/diagnostic-policy.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??500);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"signals-parity-"));
const wf=v=>typeof v==="string"?v.toWellFormed():Array.isArray(v)?v.map(wf):v;

const pieces=["ok","ERROR: boom","error x","failed=0","failed: 0","failed=1","tests failed","FAILED","failure","WARN","warning: y","SQLSTATE 23505","ORA-00942","TS2304 nope","NG8001","assertion","Traceback","permission denied",
  "Access Denied","not found","connection refused","cannot open","invalid input","NullPointerException","IOError","at Foo.java:42","src/a.ts:[12","x.ts:7",
  "[ERROR] Failed to execute goal","[INFO] Building","at org.junit.Assert.fail(Assert.java:89)","at com.acme.Service.run(Service.java:12)","-> [Help 1]","BUILD FAILURE","----------",
  "\u001b[31mred error\u001b[0m","\u001b]8;;http://x\u0007link\u001b]8;;\u0007","progress\r50%","résumé payment invoice","Rechnung zahlung","paiement facture 2026","😀 emoji line","   ",""];
const goals=["","fix payment invoice","latest build failure","paiement facture","the and for","récente facture","Zahlung Rechnung prüfen","invoice"];
const cases=[];
const fixtures=path.join(root,"benchmarks","fixtures");
for(const name of fs.readdirSync(fixtures).sort()){const f=path.join(fixtures,name,"raw.stdout");if(fs.existsSync(f))cases.push({stdout:fs.readFileSync(f,"utf8"),stderr:"",goal:"build failure",kind:name.includes("maven")?"MAVEN":"GENERIC",offset:0,limit:24});}
for(let i=0;i<generated;i++){const r=rng(i+9);const n=Math.floor(r()*80);
  const line=()=>{let l=pieces[Math.floor(r()*pieces.length)];if(r()<0.1)l=l.repeat(200);if(r()<0.2)l+=" "+Math.floor(r()*99999);return l;};
  const join=()=>[" \n","\r\n","\n","\r"][Math.floor(r()*4)];
  const stdout=Array.from({length:n},line).map(l=>l+join()).join("").slice(0,r()<0.5?undefined:-1);
  const stderr=r()<0.4?Array.from({length:Math.floor(r()*20)},line).join("\n"):"";
  cases.push({stdout,stderr,goal:goals[Math.floor(r()*goals.length)],kind:r()<0.4?"MAVEN":"GENERIC",offset:r()<0.2?Math.floor(r()*10):0,limit:[24,3,1][Math.floor(r()*3)]});}

const child=spawn(launcher,["internal","signals"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const mismatches=[];let critical=0;
for(const [i,c] of cases.entries()){
  const paths={stdout:path.join(work,i+".o"),stderr:path.join(work,i+".e")};
  fs.writeFileSync(paths.stdout,c.stdout);fs.writeFileSync(paths.stderr,c.stderr);
  const calls=[];
  const ts=await scanSignals(paths,c.goal,c.offset,c.limit,(line,stream,n)=>calls.push([stream,n,neededSupplement(line,c.kind,c.goal)]));
  const want={total:ts.total,signals:wf(ts.signals),relevant:wf(ts.relevant),clipped:ts.clipped,nextOffset:ts.nextOffset,calls};
  critical+=ts.total;
  const got=await ask({op:"scan",...c});
  try{assert.deepEqual(got,want);}catch{mismatches.push({i,want:JSON.stringify(want).slice(0,600),got:JSON.stringify(got).slice(0,600)});}
  for(const limit of [5,40,64,640]){
    const e=wf(excerpt(c.stdout,limit)),g=(await ask({op:"excerpt",text:c.stdout,limit})).text;
    if(e!==g)mismatches.push({i,limit,want:JSON.stringify(e).slice(0,200),got:JSON.stringify(g).slice(0,200)});
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.signals-parity.v1",platform:process.platform,cases:cases.length,criticalLines:critical,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"signals parity mismatches");
