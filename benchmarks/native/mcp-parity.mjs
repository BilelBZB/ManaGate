/**
 * Contract: native MCP server (native/src/mcp.rs, `developer` profile) against the TypeScript
 * server (`src/mcp/server.ts`, @modelcontextprotocol/sdk) over stdio.
 *
 * Both servers get the same Mana home (copied), the same MCP root (a small Git repository with a
 * workspace-local `mvnw`), the same client name, and the same request sequence; each request waits
 * for its response before the next is sent, so the stores evolve identically. Requests: initialize
 * (supported and unknown protocol versions), ping, unknown methods, tools/list, and tools/call of
 * every tool: `mana_run` (git status/log/diff/branch, rg inside and outside the root, the wrapper,
 * refused commands: destructive, interactive, not allow-listed, outside the root, executable paths),
 * `mana_result_grep`/`mana_result_around` (last, IDs, prefixes, unknown, missing patterns, batched
 *   `patterns` with misses, duplicates, more than 20 items and invalid shapes),
 * `mana_state`, unknown tools and invalid arguments (zod messages).
 *
 * `rg` runs with `--sort path` (single-threaded, ordered output): its default order varies by run.
 * Compared: every response (result IDs relabeled in order of appearance), and the final stores
 * (files and directories, clocks masked) — retrieval ledger with the schema metering, deliveries,
 * session state, the adoption marker.
 *
 * Usage: node benchmarks/native/mcp-parity.mjs <mana-launcher> [--calls=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath,pathToFileURL} from "node:url";

import {normalizeFixtureHome} from "./fixture-home-normalization.mjs";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const given=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(given),"usage: mcp-parity.mjs <mana-launcher>");
const calls=Number(/^--calls=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--calls="))??"")?.[1]??120);
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mcp-parity-"));
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(11);const pick=a=>a[Math.floor(r()*a.length)];

const root=path.join(work,"root");fs.mkdirSync(root);
const gitEnv={...process.env,GIT_AUTHOR_NAME:"A",GIT_AUTHOR_EMAIL:"a@x",GIT_COMMITTER_NAME:"A",GIT_COMMITTER_EMAIL:"a@x",GIT_AUTHOR_DATE:"2026-01-01T00:00:00Z",GIT_COMMITTER_DATE:"2026-01-01T00:00:00Z",GIT_CONFIG_NOSYSTEM:"1",HOME:work};
const git=(...a)=>assert.equal(spawnSync("git",["-c","init.defaultBranch=main",...a],{cwd:root,env:gitEnv}).status,0);
git("init","-q");
fs.mkdirSync(path.join(root,"src"));
for(let i=0;i<8;i++)fs.writeFileSync(path.join(root,"src","f"+i+".ts"),Array.from({length:30},(_,j)=>"line "+j+(j===12?" error TODO":"")).join("\n")+"\n");
git("add",".");git("commit","-qm","first");
fs.writeFileSync(path.join(root,"src","f1.ts"),"changed\n");fs.writeFileSync(path.join(root,"new.txt"),"n\n");
fs.writeFileSync(path.join(root,windows?"mvnw.cmd":"mvnw"),windows?"@echo [INFO] BUILD SUCCESS\r\n":"#!/bin/sh\necho '[INFO] BUILD SUCCESS'\n");
if(!windows)fs.chmodSync(path.join(root,"mvnw"),0o755);
const outside=path.join(work,"outside");fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,"x.txt"),"secret TODO\n");

let bin=given;
if(!fs.existsSync(path.join(path.dirname(given),"dist","cli","index.js"))){
  const pkg=path.join(work,"package");fs.mkdirSync(pkg);
  bin=path.join(pkg,path.basename(given));fs.copyFileSync(given,bin);fs.chmodSync(bin,0o755);
  fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),"junction");
  fs.symlinkSync(path.join(repo,"node_modules"),path.join(pkg,"node_modules"),"junction");
  fs.copyFileSync(path.join(repo,"package.json"),path.join(pkg,"package.json"));
}

// Requests ---------------------------------------------------------------------------------------
const runs=[
  {command:"git",args:["status"]},{command:"git",args:["log","-n","2"]},{command:"git",args:["diff"]},{command:"git",args:["branch"]},
  {command:"rg",args:["-j1","--sort","path","-n","TODO","src"]},{command:"rg",args:["-n","TODO",outside]},{command:"rg",args:["-n","TODO","../outside"]},
  {command:windows?"./mvnw.cmd":"./mvnw",args:["-q"]},{command:"git",args:["push"]},{command:"git",args:["commit","-m","x"]},
  {command:"bash",args:["-c","ls"]},{command:"git",args:["status"],cwd:outside},{command:"git",args:["status"],cwd:"src"},
  {command:"/usr/bin/git",args:["status"]},{command:"rg",args:["--sort","path","--files"]},{command:"git",args:["log","--oneline"]},
];
const sequence=[
  {method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"claude-code",version:"1"}}},
  {notification:"notifications/initialized"},
  {method:"tools/list"},
  {method:"ping"},{method:"bogus/method"},
  {method:"initialize",params:{protocolVersion:"1999-01-01",capabilities:{},clientInfo:{name:"claude-code",version:"1"}}},
];
for(let i=0;i<calls;i++){
  const k=r();
  if(k<0.4)sequence.push({method:"tools/call",params:{name:"mana_run",arguments:pick(runs)}});
  else if(k<0.55)sequence.push({method:"tools/call",params:{name:"mana_result_grep",arguments:{resultId:pick(["last","LAST","ZZZZZZZZ","@1","@2"]),pattern:pick(["TODO","line","error","nothing"]),
    // Batched literals (any match), including misses, duplicates and invalid shapes.
    ...(r()<0.4?{patterns:pick([["line"],["error","nothing"],["TODO","line","error"],["nothing","absent"],["line","line"],Array.from({length:21},(_,i)=>"p"+i),[""],[3],"line"])}:{})}}});
  else if(k<0.7)sequence.push({method:"tools/call",params:{name:"mana_result_around",arguments:{resultId:pick(["last","@1","@3"]),pattern:pick(["TODO","line 3","absent"]),...(r()<0.5?{lines:pick([1,3,20,100])}:{})}}});
  else if(k<0.78)sequence.push({method:"tools/call",params:{name:"mana_state",arguments:{}}});
  else if(k<0.9)sequence.push({method:"tools/call",params:{name:pick(["mana_run","mana_result_grep","mana_result_around"]),arguments:pick([{},{command:3},{command:"git",args:"status"},{command:"git",args:["a",2]},{pattern:""},{pattern:"x",lines:0.5},{pattern:"x",lines:101},{pattern:7,resultId:1},{cwd:false,command:"git"}])}});
  else if(k<0.95)sequence.push({method:"tools/call",params:{name:pick(["mana_lookup","nope"]),arguments:{}}});
  else sequence.push({method:pick(["ping","tools/list","resources/list"])});
}

// Engines ----------------------------------------------------------------------------------------
// Same result IDs on both sides: the native launcher takes them from MANA_TEST_RESULT_IDS, one per
// allocation; TypeScript through this preload, which serves them to the createShortId draws made
// by runCommand (session identifiers stay random and are relabeled).
const A32="23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const fixedIds=Array.from({length:calls+8},(_,n)=>{let s="";for(let i=0;i<8;i++){s=A32[n%32]+s;n=Math.floor(n/32);}return s.replace(/^2/,"Q");});
const preload=path.join(work,"fixed-ids.mjs");
fs.writeFileSync(preload,`import crypto from "node:crypto";import {syncBuiltinESMExports} from "node:module";
const A="${A32}";const ids=(process.env.MANA_TEST_RESULT_IDS??"").split(",");let next=0;const original=crypto.randomBytes;
crypto.randomBytes=function(size,...rest){if(size===8&&rest.length===0&&next<ids.length&&/runCommand/.test(new Error().stack)){const id=ids[next++];return Buffer.from([...id].map(c=>A.indexOf(c)));}return original.call(this,size,...rest);};
syncBuiltinESMExports();`);
async function runServer(engine,home){
  // An explicit session keeps token counts of texts that name it comparable.
  const env={...process.env,MANA_HOME:home,MANA_MCP_ROOT:root,MANA_CONTEXT_ID:"mcp-parity",MANA_TEST_RESULT_IDS:fixedIds.join(","),MANA_SESSION_ID:"mcp-parity-session"};
  for(const k of ["MANA_MCP_PROFILE","MANA_STORAGE","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_RENDERER"])delete env[k];
  if(engine==="native")env.MANA_NATIVE_TRACE="1";
  const child=engine==="native"?spawn(bin,["mcp"],{cwd:root,env,stdio:["pipe","pipe","pipe"],windowsHide:true})
    :spawn(process.execPath,["--import",pathToFileURL(preload).href,path.join(repo,"dist","cli","index.js"),"mcp"],{cwd:root,env,stdio:["pipe","pipe","pipe"],windowsHide:true});
  let stderr="";child.stderr.on("data",d=>stderr+=d);
  const pending=new Map();
  createInterface({input:child.stdout}).on("line",line=>{const m=JSON.parse(line);pending.get(m.id)?.(m);});
  const responses=[];const created=[];let next=1;
  const resultsDir=()=>{const sessions=path.join(home,"sessions");if(!fs.existsSync(sessions))return [];
    return fs.readdirSync(sessions).flatMap(s=>fs.existsSync(path.join(sessions,s,"results"))?fs.readdirSync(path.join(sessions,s,"results")):[]);};
  for(const req of sequence){
    if(req.notification){child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:req.notification})+"\n");continue;}
    const id=next%3===0?"s"+next:next;next++;
    // `@n`: the n-th result created so far in this server's store.
    const params=JSON.parse(JSON.stringify(req.params??{}).replace(/"@(\d)"/g,(_,n)=>JSON.stringify(created[Number(n)-1]??"NONE0000")));
    const before=new Set(resultsDir());
    const reply=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error("timeout "+JSON.stringify(req)));},60000);
      pending.set(id,message=>{clearTimeout(timer);pending.delete(id);resolve(message);});
    });
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method:req.method,...(req.params?{params}:{})})+"\n");
    const m=await reply;
    for(const r of resultsDir())if(!before.has(r))created.push(r);
    responses.push(m);
  }
  child.stdin.end();
  await new Promise(res=>child.on("close",res));
  // Session IDs are random too: relabel them after the result IDs.
  const sessions=path.join(home,"sessions");
  if(fs.existsSync(sessions))created.push(...fs.readdirSync(sessions).sort());
  return {responses,created,native:stderr.includes('"path":"mcp-native"'),stderr};
}
const relabel=(text,ids)=>{for(const [i,id] of ids.entries())if(id.length>=8)text=text.split(id).join("R"+(i+1));return text;};
const CLOCKS=new Set(["at","startedAt","finishedAt","durationMs","reducerMs","lastUsedAt","updatedAt","expiresAt"]);
const mask=v=>Array.isArray(v)?v.map(mask):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,CLOCKS.has(k)?"<clock>":mask(x)])):v;
function snapshot(home,ids){
  const out={};
  const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
    // Span leases are named <id>.<expiry in ms>: the expiry is a clock.
    const rel=relabel(path.relative(home,p).split(path.sep).join("/"),ids).replace(/(\/leases\/[^/]+)\.\d+$/,"$1.<clock>");
    if(e.isDirectory()){out[rel+"/"]="dir";walk(p);continue;}
    if(e.name.endsWith(".lock")||e.name===".last-prune")continue;
    let t=fs.readFileSync(p,"utf8");
    if(rel.endsWith(".jsonl"))t=t.split("\n").map(l=>l?JSON.stringify(normalizeFixtureHome(mask(JSON.parse(l)),home)):l).join("\n");
    else if(rel.endsWith(".json")){try{t=JSON.stringify(normalizeFixtureHome(mask(JSON.parse(t)),home));}catch{}}
    out[rel]=relabel(t.split(home).join("<home>"),ids);}};
  walk(home);return out;
}
const base=path.join(work,"home");fs.mkdirSync(base);
const homes={ts:path.join(work,"home-ts"),native:path.join(work,"home-native")};
for(const h of Object.values(homes))fs.cpSync(base,h,{recursive:true});
const ts=await runServer("ts",homes.ts);
// The repository state changes with `git status` only through index refreshes: reset it.
const nat=await runServer("native",homes.native);
const mismatches=[];
for(const [i,req] of sequence.filter(x=>!x.notification).entries()){
  const a=relabel(JSON.stringify(ts.responses[i]),ts.created),b=relabel(JSON.stringify(nat.responses[i]),nat.created);
  if(a!==b)mismatches.push({i,request:req,want:a.slice(0,700),got:b.slice(0,700)});
}
const A=snapshot(homes.ts,ts.created),B=snapshot(homes.native,nat.created);
for(const k of new Set([...Object.keys(A),...Object.keys(B)]))if(A[k]!==B[k])mismatches.push({file:k,want:A[k]?.slice(0,700),got:B[k]?.slice(0,700)});
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.mcp-parity.v1",platform:process.platform,requests:ts.responses.length,results:ts.created.length,native:nat.native,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,6))console.error(JSON.stringify(m));
assert.ok(nat.native,"the native launcher did not serve MCP itself");
assert.equal(mismatches.length,0,"MCP parity mismatches");
