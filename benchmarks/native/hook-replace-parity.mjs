/**
 * Contract: the replacement branch of the native `mana hook claude [--observe]` (long, clean stdout
 * of a plain command; native/src/hook_fast.rs + observe_cli::observe_capture) against
 * `nativeHook` (src/core/context/native-hook.ts).
 *
 * Each case is one PostToolUse event sent to both hooks, each with its own Mana home; the native
 * side runs without `node` on PATH, so a delegation fails the case. Both sides allocate the same
 * result ID (MANA_TEST_RESULT_ID natively, a preload feeding createShortId on the TypeScript side).
 * Compared: the hook answer and the whole home after every case (clocks masked: the observation
 * times come from Date.now()): metadata with consumerId and captureOrigin, redacted logs, reduced
 * result and delivery, `no-token-benefit` rewrites, `markNotPresented`, hook counters, `--observe`
 * simulations.
 *
 * Usage: node benchmarks/native/hook-replace-parity.mjs <mana-launcher> [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

import {normalizeFixtureHome} from "./fixture-home-normalization.mjs";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: hook-replace-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"hook-replace-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
const project=path.join(work,"project");fs.mkdirSync(project);
const projectReal=fs.realpathSync.native(project);
const noNode=path.join(work,"no-node");fs.mkdirSync(noNode);
const homes={native:path.join(work,"home-native"),node:path.join(work,"home-node")};
const preload=path.join(work,"fixed-id.mjs");
fs.writeFileSync(preload,`import crypto from "node:crypto";import {syncBuiltinESMExports} from "node:module";
const A="23456789ABCDEFGHJKLMNPQRSTUVWXYZ";const original=crypto.randomBytes;let id=process.env.MANA_TEST_RESULT_ID;
crypto.randomBytes=function(size,...rest){if(size===8&&id&&rest.length===0&&/observe/.test(new Error().stack)){const b=Buffer.from([...id].map(c=>A.indexOf(c)));id=undefined;return b;}return original.call(this,size,...rest);};
syncBuiltinESMExports();`);
const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE","MANA_CONTEXT_ID"])delete clean[k];

let n=0;
const nextId=()=>{let k=n++,s="";for(let i=0;i<8;i++){s="23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[k%32]+s;k=Math.floor(k/32);}return s.replace(/^2/,"K");};
const CLOCKS=new Set(["at","startedAt","finishedAt","durationMs","reducerMs","lastUsedAt","updatedAt","expiresAt"]);
const mask=v=>Array.isArray(v)?v.map(mask):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,CLOCKS.has(k)?"<clock>":mask(x)])):v;
const tree=dir=>{const out={};const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue;}if(e.name.endsWith(".lock")||e.name===".last-prune")continue;
  const rel=path.relative(dir,p).split(path.sep).join("/").replace(/(\/leases\/[^/]+)\.\d+$/,"$1.<clock>");let t=fs.readFileSync(p,"utf8");
  if(rel.endsWith(".json")){try{t=JSON.stringify(normalizeFixtureHome(mask(JSON.parse(t)),dir));}catch{}}
  out[rel]=t.split(dir).join("<home>");}};if(fs.existsSync(dir))walk(dir);return out;};

const event=(command,stdout,over={})=>JSON.stringify({cwd:projectReal,session_id:"replace-session",hook_event_name:"PostToolUse",tool_name:"Bash",
  tool_input:{command},tool_response:{stdout,stderr:"",interrupted:false,exitCode:0,...(over.response??{})},...(over.duration===undefined?{duration_ms:1234}:over.duration===null?{}:{duration_ms:over.duration})});
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);const r=rng(5);
const pieces=["src/a.ts:12:5 error TS2304: Cannot find name 'x'.","same line","same line","modified:   src/x.ts","é😀 unicode","password=hunter2","[INFO] Building","[ERROR] boom","plain"];
const long=(lines,repeat)=>Array.from({length:lines},(_,i)=>repeat?"same line":pieces[Math.floor(r()*pieces.length)]+" "+i).join("\n")+"\n";
const cases=[
  ["git status",long(300,false)],["git status",long(400,true)],["git log -n 50",long(300,false)],["mvn -q test",long(500,false)],
  ["rg -n TODO src",long(300,false)],["ls -la",long(200,false)],["cat README.md",long(200,true)],["npm test",long(300,false)],
  ["tsc --noEmit",long(300,false)],["unknown-tool --flag",long(300,false)],["   ",long(200,false)],["git   status",long(300,true)],
  ["git status",long(300,false),{response:{exitCode:undefined}}],["git status",long(300,false),{duration:null}],["mvn test",long(300,false),{response:{exitCode:1}}],
  ["git diff","😀".repeat(1024)],["git status",long(300,false),{observe:true}],["mvn -q test",long(400,true),{observe:true}],
];
const results=[];
for(const [i,[command,stdout,over={}]] of cases.entries()){
  const input=event(command,stdout,over);
  const id=nextId();
  const args=["hook","claude",...(over.observe?["--observe"]:[])];
  const a=spawnSync(bin,args,{cwd:project,input,env:{...clean,MANA_HOME:homes.native,MANA_TEST_RESULT_ID:id,PATH:noNode,Path:noNode},windowsHide:true});
  const b=spawnSync(process.execPath,["--import",pathToFileURL(preload).href,cli,...args],{cwd:project,input,env:{...clean,MANA_HOME:homes.node,MANA_TEST_RESULT_ID:id},windowsHide:true});
  assert.equal(a.status,0,`case ${i} ${command}: native failed (delegated?) ${a.stderr}`);
  assert.equal(a.stdout.toString(),b.stdout.toString(),`case ${i} ${command}: answer`);
  assert.equal(a.status,b.status,`case ${i}: status`);
  const A=tree(homes.native),B=tree(homes.node);
  for(const k of new Set([...Object.keys(A),...Object.keys(B)]))assert.equal(A[k],B[k],`case ${i} ${command}: ${k}`);
  results.push({command,replaced:a.stdout.toString().includes("updatedToolOutput")});
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.hook-replace-parity.v1",platform:process.platform,cases:results.length,replaced:results.filter(r=>r.replaced).length,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
