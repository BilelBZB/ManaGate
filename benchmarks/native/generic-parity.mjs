/**
 * Contract: native generic reducer (native/src/generic.rs) against `reduceGeneric`
 * (src/reducers/generic/reducer.ts).
 *
 * Inputs: every fixture `raw.stdout` under benchmarks/fixtures, plus seeded synthetic outputs
 * (ANSI codes, lone CR, CRLF, repeated lines, diagnostics in English and French with accents,
 * Unicode look-alikes, sizes on both sides of the 2 000-token threshold, timeouts and null exits).
 *
 * Usage: node benchmarks/native/generic-parity.mjs <mana-launcher> [--cases=N] [--json]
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
assert.ok(fs.existsSync(launcher),"usage: generic-parity.mjs <mana-launcher>");
const {reduceGeneric}=await import(new URL("file://"+path.join(root,"dist","reducers","generic","reducer.js").split(path.sep).join("/")).href);
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??400);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"generic-parity-"));

const inputs=[];
const fixtures=path.join(root,"benchmarks","fixtures");
for(const name of fs.readdirSync(fixtures).sort()){
  const f=path.join(fixtures,name,"raw.stdout");
  if(fs.existsSync(f))inputs.push({stdout:fs.readFileSync(f,"utf8"),stderr:"",exitCode:1,timedOut:false});
}
const pieces=["ok","\u001b[31mred\u001b[0m","progress\r50%\r100%","line\r\n","ERROR boom","error: x","WARNING: y","warn z","ÉCHEC du test","xÉCHEC","échec","ERREUR fatale","FAILED","failure","Exception in thread","AVERTISSEMENT","avertiſſement","Kelvin","same","same","same","é😀","\ttab","   ","",
  "at com.acme.Foo(Foo.java:42)","[INFO] Building","BUILD SUCCESS","FATAL: disk"];
for(let i=0;i<generated;i++){
  const r=rng(i+5);const n=r()<0.5?Math.floor(r()*40):400+Math.floor(r()*1500);
  const line=()=>pieces[Math.floor(r()*pieces.length)]+(r()<0.3?" "+Math.floor(r()*1000):"");
  const stdout=Array.from({length:n},line).join(r()<0.2?"\r\n":"\n")+(r()<0.5?"\n":"");
  const stderr=r()<0.4?Array.from({length:Math.floor(r()*30)},line).join("\n"):"";
  inputs.push({stdout,stderr,exitCode:[0,1,2,null][Math.floor(r()*4)],timedOut:r()<0.1});
}
const child=spawn(launcher,["internal","generic"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const mismatches=[];let lossy=0;
for(const [i,c] of inputs.entries()){
  const id="ID"+String(i).padStart(6,"0");
  const stdoutPath=path.join(work,i+".out"),stderrPath=path.join(work,i+".err");
  fs.writeFileSync(stdoutPath,c.stdout);fs.writeFileSync(stderrPath,c.stderr);
  const ts=await reduceGeneric({id,sessionId:"S",stdoutPath,stderrPath,exitCode:c.exitCode,timedOut:c.timedOut});
  child.stdin.write(JSON.stringify({...c,id})+"\n");
  const got=JSON.parse((await lines.next()).value);
  const want={status:ts.status,text:ts.text,rawTokenEstimate:ts.rawTokenEstimate,returnedTokenEstimate:ts.returnedTokenEstimate,lossy:ts.lossy};
  if(ts.lossy)lossy++;
  try{assert.deepEqual(got,want);}catch{mismatches.push({i,want:JSON.stringify(want).slice(0,400),got:JSON.stringify(got).slice(0,400)});}
}
child.stdin.end();await new Promise(r=>child.on("close",r));
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.generic-parity.v1",platform:process.platform,cases:inputs.length,lossy,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,3))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"generic reducer parity mismatches");
