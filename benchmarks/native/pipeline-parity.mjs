/**
 * Contract: `mana internal pipeline-classify` (native/src/pipeline.rs) against `classifyPipeline`
 * (src/core/execution/pipeline.ts), for both shells, on generated command lines: recognized and
 * unknown heads, `.exe` and mixed case, Git global options, search and build flags, machine
 * formats, windows, writes and redirects, quotes (doubled quotes in PowerShell, escapes in Bash),
 * variables, subexpressions, every separator spelling, control and Unicode spaces, smart quotes,
 * non-BMP text, and the 65536-unit size limit. Compared: the whole verdict as JSON.
 *
 * Usage: node benchmarks/native/pipeline-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: pipeline-parity.mjs <mana-launcher>");
const cases=Number(process.argv.find(a=>a.startsWith("--cases="))?.split("=")[1]??20000);
const {classifyPipeline}=await import(pathToFileURL(path.join(repo,"dist","core","execution","pipeline.js")).href);

const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(424242);
const pick=a=>a[Math.floor(r()*a.length)];
const heads=["git","Git.exe","GIT","rg","grep","Select-String","Get-ChildItem","ls","find","fd","cat","type","head","tail","nl","sed","gc","Get-Content",
  "mvn","mvnw","mvnd","npm","ng","tsc","cargo","dotnet","gradle","gradlew","tee","rm","Set-Content","Out-File","mkdir","select","Select-Object",
  "Format-Table","ConvertTo-Json","echo","python","wc","sort","uniq","awk","node.exe","Σίσυφος","x"];
const args=["status","diff","log","show","add","commit","checkout","-C","repo","-c","safe.directory=*","-c","SAFE.Directory=/r","--no-pager","--no-color","--cached",
  "--staged","--untracked-files=all","--untracked-files=bogus","-n5","-n","--max-count=3","--max-count=","--","src/a.ts","-n","-H","-i","-F","-nHi","--line-number",
  "--with-filename","--ignore-case","--fixed-strings","--no-heading","--color=never","--files","-g","--glob","*.ts","-e","-Pattern","-simplematch","-Path","-LiteralPath",
  "test","verify","compile","package","-o","--offline","-q","run","build","typecheck","lint","--noEmit","check","install","--json","--JSON","--porcelain","--format=%H",
  "--pretty","--stat","-z","-ojson","-o","json","JSON","--short","--name-only","-First","-Last","5","-Skip","-TotalCount","-Tail","-head","-m","-m3","-M2","-delete",
  "-name","x.java","TODO","error","Building","é","😀","a\\ b","$HOME","$(pwd)","${X}","`id`","(x)","{a}","#c","a*b","a?b","[x]","@args","2>&1",">out","<in",
  "'quoted text'","'it''s'","\"dq $x\"","\"dq\\\"esc\"","\"plain dq\"","\"`tick\"","'unterminated","\"open","‘smart’","“dq”","a b","a\u000bb","a\u0001b","a b","\\","`"];
const seps=[" | "," |"," ; ","; ","\n","\r\n"," && "," || "," & ","|&"," ;; ","&","\n\n"," | | ","|"];
const gen=()=>{
  if(r()<0.003)return "x".repeat(65537);
  const stages=1+Math.floor(r()*(r()<0.5?2:4));let out=r()<0.05?pick(["","  ","\n","| x"]):"";
  for(let s=0;s<stages;s++){
    if(s)out+=pick(seps);
    out+=pick(heads);const n=Math.floor(r()*5);
    for(let k=0;k<n;k++)out+=(r()<0.9?" ":"\t")+pick(args);
  }
  if(r()<0.05)out+=pick([" |"," &&","\\","'"," #x"]);
  return out;
};
// Clean shapes, so candidates and every late reason are reached too.
const sources=["git status","git --no-pager diff --cached","git -C repo log -n5","git log --max-count=2 -- src/x.ts","git diff --stat","rg -n TODO src","rg -g '*.ts' TODO",
  "grep -n error build.log","Select-String -Pattern error -Path x.log","mvn -q test","mvnw verify -o","npm test","npm run build","ng lint","tsc --noEmit","cargo test",
  "dotnet build","gradle check","npm install","ls src","find . -name x","git commit -m x","cat a.txt","git status --porcelain"];
const filters=["grep -n ERROR","rg -i warn","Select-String -SimpleMatch x","grep -v x","head -5","Select-Object -First 3","sort","rg --files","grep -F -- -x"];
const clean=()=>{const n=1+Math.floor(r()*3);let out=pick(sources);for(let k=1;k<n;k++)out+=pick([" | "," | "," | "," ; ","\n"])+(r()<0.7?pick(filters):pick(sources));return out.replace(/\\n/g,"\n");};
const inputs=Array.from({length:cases},()=>({input:r()<0.45?clean():gen(),shell:r()<0.5?"bash":"powershell"}));
const p=spawnSync(launcher,["internal","pipeline-classify"],{input:inputs.map(x=>JSON.stringify(x)).join("\n")+"\n",maxBuffer:1<<30,windowsHide:true});
assert.equal(p.status,0,p.stderr.toString());
const got=p.stdout.toString().split("\n").filter(Boolean);
assert.equal(got.length,inputs.length,"one verdict per request");
const reasons={};let candidates=0;
inputs.forEach(({input,shell},i)=>{
  const want=JSON.stringify(classifyPipeline(input,shell));
  assert.equal(got[i],want,`case ${i} ${shell} ${JSON.stringify(input.slice(0,200))}`);
  const v=JSON.parse(want);reasons[v.reason]=(reasons[v.reason]??0)+1;if(v.candidate)candidates++;
});
const report={format:"mana.pipeline-parity.v1",platform:process.platform,cases:inputs.length,candidates,reasons,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
