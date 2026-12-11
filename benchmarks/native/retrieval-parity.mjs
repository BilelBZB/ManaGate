/**
 * Contract: native evidence retrieval (native/src/retrieval.rs) and session metrics/state
 * (native/src/stats.rs) against the TypeScript CLI for `mana recall …`, `mana result
 * show|page|grep|around|report|diagnostics …`, `mana debug raw …`, `mana stats`, `mana gain
 * [--history]`, `mana session [policy]`, `mana state`, `mana state goal <text|--clear>`, `mana coverage
 * result <id>` (one report tampered, then one raw stream halfway), `mana codec decode <file>`, `mana context find`
 * and `mana context search [--passages|--hybrid]` (FTS5 index shared on disk, typos, glossary).
 *
 * A store is built once with `mana run` (generated outputs: diagnostics, long, CRLF, invalid UTF-8,
 * multibyte characters on page boundaries, stderr, a > 512 KiB stream, Maven reports through a fake
 * `mvn` on Unix), with a fixed `MANA_CONTEXT_ID` so presentations, spans and recall attribution
 * involve one consumer. The store is copied for each engine; the same generated sequence of
 * retrievals (exact IDs, prefixes, `last`, unknown IDs, offsets inside characters, budgets out of
 * range, line windows and ranges, previews by age, canonical ranges, report numbers, diagnostics
 * pages) runs on both copies, in order.
 *
 * Compared after every command: exit status, stdout, stderr (the native side may hand an error
 * back to TypeScript, which then prints the identical message and stack). Compared at the end: every
 * file of both stores except clocks (`at`, `lastUsedAt`, `updatedAt`, ...) and directory times —
 * `retrievals.jsonl`, `state.json`, engine-cost ledgers.
 * Reported: how many commands the native launcher answered itself (`MANA_NATIVE_TRACE`).
 *
 * Usage: node benchmarks/native/retrieval-parity.mjs <mana-launcher> [--commands=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {usageMapper} from "./native-usage.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const given=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(given),"usage: retrieval-parity.mjs <mana-launcher>");
const mapUsage=usageMapper(given);
const cli=path.join(repo,"dist","cli","index.js");
const total=Number(/^--commands=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--commands="))??"")?.[1]??400);
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"retrieval-parity-"));
// The launcher hands errors back to `dist/cli/index.js` next to itself: stage a package when the
// given binary comes straight from Cargo's target directory.
let bin=given;
if(!fs.existsSync(path.join(path.dirname(given),"dist","cli","index.js"))){
  const pkg=path.join(work,"package");fs.mkdirSync(pkg);
  bin=path.join(pkg,path.basename(given));fs.copyFileSync(given,bin);fs.chmodSync(bin,0o755);
  fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),"junction");
  fs.symlinkSync(path.join(repo,"node_modules"),path.join(pkg,"node_modules"),"junction");
  fs.copyFileSync(path.join(repo,"package.json"),path.join(pkg,"package.json"));
}
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(7);
const pick=a=>a[Math.floor(r()*a.length)];

// Store building -------------------------------------------------------------------------------
const cwd=path.join(work,"ws");fs.mkdirSync(cwd);
const tools=path.join(work,"tools");fs.mkdirSync(tools);
const data=path.join(work,"data");fs.mkdirSync(data);
if(!windows){fs.writeFileSync(path.join(tools,"mvn"),"#!/bin/sh\n[ -n \"$MANA_FAKE_REPORTS\" ] && cp -R \"$MANA_FAKE_REPORTS/.\" .\ncat \"$MANA_FAKE_OUT\"\nexit \"$MANA_FAKE_EXIT\"\n");fs.chmodSync(path.join(tools,"mvn"),0o755);}
const home=path.join(work,"home-base");
const env={...process.env,MANA_HOME:home,MANA_CONTEXT_ID:"retrieval-parity",PATH:tools+path.delimiter+process.env.PATH};
for(const k of ["MANA_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_RENDERER"])delete env[k];
const pieces=["ok","error TS2304: Cannot find name 'x'.","WARNING something","  at com.acme.Foo(Foo.java:12)","Caused by: boom","FAILED tests","é😀 café","\ttab","plain line","same","same","same","résumé €"];
let n=0;
function file(lines,{crlf=false,invalid=false,big=false}={}){
  const p=path.join(data,"f"+(n++)+".txt");
  let text=Array.from({length:lines},(_,i)=>pick(pieces)+(r()<0.3?" "+i:"")).join(crlf?"\r\n":"\n")+"\n";
  if(big)text=text.repeat(Math.ceil(600*1024/Math.max(1,text.length)));
  fs.writeFileSync(p,invalid?Buffer.concat([Buffer.from(text),Buffer.from([0x82,0x0a,0xe2,0x82])]):text);return p;
}
const shell=windows?(o,e,c)=>["cmd","/d","/c",`type "${o}"`+(e?` & type "${e}" 1>&2`:"")+` & exit /b ${c}`]
  :(o,e,c)=>["sh","-c",`cat "$1"; ${e?'cat "$2" >&2; ':""}exit ${c}`,"sh",o,e??""];
const runs=[];
for(let i=0;i<14;i++)runs.push(shell(file(1+Math.floor(r()*(i%4===0?400:40)),{crlf:i%5===1,invalid:i%6===2,big:i===9}),i%3===0?file(5):undefined,i%4===1?1:0));
for(const argv of runs){const res=spawnSync(bin,["run","--",...argv],{cwd,env,windowsHide:true});assert.ok(res.status!==null,"run failed");}
if(!windows){
  const f=path.join(repo,"benchmarks","fixtures");
  for(const name of ["maven-failure-01","maven-success-01","maven-multimodule-failure-01"]){
    const ws=path.join(f,name,"workspace");if(!fs.existsSync(ws))continue;
    spawnSync(bin,["run","--","mvn","test"],{cwd,env:{...env,MANA_FAKE_REPORTS:ws,MANA_FAKE_OUT:path.join(f,name,"raw.stdout"),MANA_FAKE_EXIT:fs.readFileSync(path.join(f,name,"exit_code"),"utf8").trim()},windowsHide:true});
  }
}
const sessionsDir=path.join(home,"sessions");
const session=fs.readdirSync(sessionsDir).find(d=>fs.existsSync(path.join(sessionsDir,d,"results")));
const ids=fs.readdirSync(path.join(sessionsDir,session,"results")).sort();
assert.ok(ids.length>=10,"store has too few results");

// Delta documents for `result restore`: exported by TypeScript from the base store, plus damaged
// variants (wrong digest, extra member, version 3, oversized list).
const patches=[];
for(let i=0;i<4;i++){
  const a=pick(ids),b=pick(ids);
  const res=spawnSync(process.execPath,[cli,"result","delta",a,b],{cwd,env,windowsHide:true});
  if(res.status!==0)continue;
  const doc=JSON.parse(res.stdout.toString());
  const write=(name,value)=>{const p=path.join(data,name);fs.writeFileSync(p,JSON.stringify(value));patches.push([a,p]);};
  write("patch"+i+".json",doc);
  write("patch"+i+"-digest.json",{...doc,base:"0".repeat(64)});
  write("patch"+i+"-extra.json",{...doc,extra:1});
  write("patch"+i+"-v3.json",{...doc,version:3});
}
patches.push([ids[0],path.join(data,"missing.json")]);
// Documents that are not JSON: V8's `SyntaxError` text.
for(const [name,text] of [["truncated.json",'{"format":"mana.delta.v1"'],["empty.json",""],["garbage.json","not a delta document at all, really"]]){
  fs.writeFileSync(path.join(data,name),text);patches.push([ids[0],path.join(data,name)]);
}
// Commands --------------------------------------------------------------------------------------
const reported=ids.filter(id=>fs.existsSync(path.join(sessionsDir,session,"results",id,"reports","index.json")));
const ref=()=>{const id=pick(ids);const k=r();return k<0.6?id:k<0.7?id.slice(0,3).toLowerCase():k<0.8?"last":k<0.85?"ZZZZZZZZ":k<0.9?id.slice(0,1):id;};
const word=()=>pick(["error","same","é","Caused","€","x","TS2304","nothing-here","line","\t"]);
const num=(...v)=>String(pick(v));
// Integrity targets and codec inputs ------------------------------------------------------------
// One result with a tampered raw stream and one with a tampered report, for `coverage result`.
if(reported[1])fs.appendFileSync(path.join(sessionsDir,session,"results",reported[1],"reports","1.json"),"\n");
const {encodeTable}=await import(new URL("file://"+path.join(repo,"dist","core","context","codec.js")).href);
const codecFiles=[];
for(const [i,rows] of [[{a:1,b:"x"},{a:2,b:"y é"}],[{id:"T1",ok:true,ms:12},{id:"T2",ok:false,ms:7.5},{id:"T3",ok:true,ms:0}],Array.from({length:40},(_,k)=>({k,v:"v"+k,n:null}))].entries()){
  const encoded=encodeTable(JSON.stringify(rows,null,i%2?2:0));
  if(encoded){const f=path.join(cwd,"table"+i+".json");fs.writeFileSync(f,encoded);codecFiles.push(f);}
}
fs.writeFileSync(path.join(cwd,"bad.json"),'{"format":"mana.table.v1","keys":["a","a"],"rows":[],"before":"","after":""}');
fs.writeFileSync(path.join(cwd,"broken.json"),'{"format":"mana.table.v1","keys":["a"],');
codecFiles.push(path.join(cwd,"bad.json"),path.join(cwd,"missing.json"),path.join(cwd,"broken.json"),cwd);

const commands=[];
for(let i=0;i<total;i++){
  const k=Math.floor(r()*33);
  const c=[
    ()=>["recall",ref()],
    ()=>["recall",ref(),pick(["stdout","stderr"]),num(0,1,2,3,100,8191,99999999,-1,"abc"),num(4,8192,100,3,65536,65537,7)],
    ()=>["recall",ref(),"--grep",word()],
    ()=>["recall",ref(),"--lines",pick(["stdout","stderr"]),num(1,2,5,40,0,1000),num(1,3,20,200,201)],
    ()=>["recall",ref(),"--ranges",pick(["stdout","stderr"]),pick(["1","1-3","2,4-6","1-2,2-3","5-4","1-300","3-3,10-12","x"])],
    ()=>["recall",ref(),"--preview",pick(["stdout","stderr"]),num(0,9,10,25,-1)],
    ()=>["result","show",ref()],
    ()=>["result","show",ref(),pick(["1-1","1-3","2-5","0-1","3-2","1-9999"])],
    ()=>["result","page",ref(),pick(["stdout","stderr"]),num(0,1,10,5000),num(4,64,8192)],
    ()=>["result","grep",ref(),word()],
    ()=>["result","grep",ref(),word(),word(),...(r()<0.5?[word()]:[])],
    ()=>["result","around",ref(),word(),num(1,3,20,150)],
    ()=>["result","report",reported.length&&r()<0.8?pick(reported):ref(),num(0,1,2,5),num(0,10,100000)],
    ()=>["result","diagnostics",ref(),num(0,1,24,1000)],
    ()=>["debug","raw",ref()],
    ()=>["debug","raw",ref(),num(1,3,50)],
    ()=>["result","show",ref(),"1-2","extra"],
    ()=>["recall",ref(),"--lines","stdout","1"],
    ()=>["stats"],
    ()=>["gain"],
    ()=>["gain","--history"],
    ()=>["session"],
    ()=>["session","policy"],
    ()=>["state"],
    ()=>["state","goal",...pick([["fix","the","build"],["--clear"],["  "],["token sk-abcdefghijklmnopqrstuvwxyz123456"],["fix the build"]])],
    ()=>["gain","--bogus"],
    ()=>["result","delta",ref(),ref()],
    ()=>{const [a,p]=pick(patches);return ["result","restore",r()<0.8?a:ref(),p];},
    ()=>["context","pack",num(32,256,768,31,100000,"x"),...Array.from({length:1+Math.floor(r()*4)},ref)],
    ()=>["context","pack",num(512)],
    ()=>["coverage","result",ref()],
    ()=>["codec","decode",pick(codecFiles)],
    ()=>["context","find",...pick([["error"],["same","line"],["Caused"],["errro"],["TS2304","Cannot"],["nothing-here"],["é","€"],["   "],["!!!"],["x".repeat(300)],["erreur","fichier"]])],
    ()=>["context","search",ref(),...pick([[],["--passages"],["--hybrid"]]),...pick([["error"],["same","line"],["Causde","linne"],["how","does","it","fail"],["TS2304"],["Cannot","find","name"],["erreur"],["!!!"],["the","and"],["unicode","é"]])],
  ][k]();
  commands.push(c);
}

// Engines ---------------------------------------------------------------------------------------
const homes={ts:path.join(work,"home-ts"),native:path.join(work,"home-native")};
for(const h of Object.values(homes))fs.cpSync(home,h,{recursive:true});
const mismatches=[];let native=0;const byCommand={};
for(const [i,c] of commands.entries()){
  // Halfway through, one raw stream is tampered in both stores (integrity checks, find refusal).
  if(i===Math.floor(commands.length/2)&&ids[1])for(const h of Object.values(homes))fs.appendFileSync(path.join(h,path.relative(home,sessionsDir),session,"results",ids[1],"stdout.log"),"tampered\n");
  const run=(engine)=>{
    const e={...env,MANA_HOME:homes[engine]};
    if(engine==="native"){e.MANA_NATIVE_TRACE="1";return spawnSync(bin,c,{cwd,env:e,windowsHide:true,maxBuffer:64*1024*1024});}
    return spawnSync(process.execPath,[cli,...c],{cwd,env:e,windowsHide:true,maxBuffer:64*1024*1024});
  };
  const a=run("ts"),b=run("native");
  const traced=b.stderr.toString().split("\n");
  const handled=traced.some(l=>/"path":"(?:retrieval|stats|codec)-native"/.test(l));
  if(handled)native++;
  const key=["stats","gain","session","state","context","coverage","codec"].includes(c[0])?c.slice(0,2).join(" "):c[0]==="recall"?"recall "+(c[2]?.startsWith("--")?c[2]:c[2]?"page":"default"):c[0]+" "+c[1];
  byCommand[key]=(byCommand[key]??0)+(handled?1:0);
  if(!handled&&process.env.MANA_LIST_DELEGATED)console.error("DELEGATED "+key+" :: status="+a.status+" :: "+a.stderr.toString().split("\n").find(l=>l&&!l.startsWith("(node")&&!l.startsWith("(Use"))?.slice(0,140));
  const bErr=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n");
  // Node's own warning for node:sqlite is a property of the Node runtime, not of Mana.
  const nodeWarning=t=>t.replace(/\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature[^\n]*\n\(Use `node --trace-warnings[^\n]*\n/g,"");
  const want={status:a.status,stdout:a.stdout.toString(),stderr:nodeWarning(mapUsage(a.stderr.toString()).replace(/\n    at .*/g,""))};
  const got={status:b.status,stdout:b.stdout.toString(),stderr:nodeWarning(bErr.replace(/\n    at .*/g,""))};
  try{assert.deepEqual(got,want);}catch{mismatches.push({i,command:c,want:JSON.stringify(want).slice(0,600),got:JSON.stringify(got).slice(0,600)});}
}

// Stores ----------------------------------------------------------------------------------------
const CLOCKS=new Set(["at","lastUsedAt","updatedAt","startedAt","finishedAt","durationMs","reducerMs","expiresAt"]);
const mask=v=>Array.isArray(v)?v.map(mask):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,CLOCKS.has(k)?"<clock>":mask(x)])):v;
const norm=(rel,buf)=>{
  if(rel.endsWith(".sqlite"))return buf;
  const t=buf.toString("utf8");
  if(rel.endsWith(".jsonl"))return t.split("\n").map(l=>l?JSON.stringify(mask(JSON.parse(l))):l).join("\n");
  if(rel.endsWith(".json")){try{return JSON.stringify(mask(JSON.parse(t)));}catch{return t;}}
  return t;
};
function snapshot(h){const out={};const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory())walk(p);else if(!e.name.endsWith(".lock")&&e.name!==".last-prune"){const rel=path.relative(h,p).split(path.sep).join("/");out[rel]=norm(rel,fs.readFileSync(p));}}};walk(h);return out;}
const A=snapshot(homes.ts),B=snapshot(homes.native);
// SQLite files are compared byte for byte. Header bytes 92..99 hold the "version-valid-for"
// counter and SQLITE_VERSION_NUMBER of the last writer: they differ only when the oracle's Node
// bundles another SQLite release than the native engine. That stamp is reported, never hidden;
// any other differing byte is a mismatch.
const sqliteWriters=new Set();
for(const k of new Set([...Object.keys(A),...Object.keys(B)])){
  const a=A[k],b=B[k];
  if(Buffer.isBuffer(a)&&Buffer.isBuffer(b)){
    if(a.equals(b))continue;
    const first=[...Array(Math.max(a.length,b.length)).keys()].find(i=>a[i]!==b[i]&&!(i>=92&&i<100));
    if(a.length===b.length&&first===undefined&&a.length>=100){sqliteWriters.add(a.readUInt32BE(96)+"/"+b.readUInt32BE(96));continue;}
    mismatches.push({file:k,firstDifferingByte:first,sizes:[a.length,b.length],writers:[a.length>=100?a.readUInt32BE(96):null,b.length>=100?b.readUInt32BE(96):null]});
    continue;
  }
  if(a!==b)mismatches.push({file:k,want:a?.slice(0,600),got:b?.slice(0,600)});
}

fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.retrieval-parity.v1",platform:process.platform,results:ids.length,reported:reported.length,commands:commands.length,native,byCommand,
  sqliteWriterStampsOracleNative:[...sqliteWriters],mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,6))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"retrieval parity mismatches");
