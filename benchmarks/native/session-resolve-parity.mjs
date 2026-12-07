/**
 * Contract: native session resolution (native/src/session.rs) against `resolveSessionId`
 * (src/core/state/session.ts) and its named, hook and mission branches.
 *
 * Deterministic branches (hook, named, mission) are compared exactly. The workspace pointer is
 * exercised by alternating engines on one store: whichever engine writes a pointer, the other must
 * reuse its session while it is fresh and start a new one (shape `S` + 7 characters of the
 * alphabet) once it is idle, moved, corrupted or missing; the rewritten pointer files must match
 * apart from `lastUsedAt` (and a fresh `id`).
 *
 * Usage: node benchmarks/native/session-resolve-parity.mjs <mana-launcher> [--rounds=N] [--json]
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
assert.ok(fs.existsSync(launcher),"usage: session-resolve-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {resolveSessionId,workspaceKey}=await imp("core/state/session.js");
const rounds=Number(/^--rounds=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--rounds="))??"")?.[1]??40);
const work=fs.realpathSync(fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"session-parity-")));
const keys=["MANA_MISSION_ID","MANA_SESSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID"];
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));

const child=spawn(launcher,["internal","session-resolve"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
async function native(cwd,home,env,extra={}){child.stdin.write(JSON.stringify({cwd,home,env,...extra})+"\n");return JSON.parse((await lines.next()).value);}
async function typescript(cwd,home,env,idle){
  for(const k of keys){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}
  try{return {id:await resolveSessionId(cwd,home,idle)};}catch(e){return {error:String(e.message)};}
  finally{for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
}
const mismatches=[];let checks=0;
const check=(label,ok,detail)=>{checks++;if(!ok)mismatches.push({label,...detail});};
const shape=id=>/^S[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{7}$/.test(id??"");

// Deterministic branches.
const home=path.join(work,"home");fs.mkdirSync(home);
const ws=path.join(work,"ws");fs.mkdirSync(ws);
const envs=[{ECC_SESSION_ID:"abc"},{CLAUDE_SESSION_ID:"x y"},{ECC_SESSION_ID:"   ",CLAUDE_SESSION_ID:"c"},{ECC_SESSION_ID:"é😀\u2028"},
  {MANA_SESSION_ID:"build_1"},{MANA_SESSION_ID:"a".repeat(40)},{MANA_SESSION_ID:"bad/name"},{MANA_SESSION_ID:"COM3"},{MANA_SESSION_ID:"legacy"},
  {MANA_MISSION_ID:"123e4567-e89b-12d3-a456-426614174000"},{MANA_MISSION_ID:"123E4567-E89B-12D3-A456-426614174000",ECC_SESSION_ID:"z"},{MANA_MISSION_ID:"nope"},
  {MANA_SESSION_ID:"n",ECC_SESSION_ID:"h"}];
// A legacy unscoped session owned by this workspace, and one owned by another.
for(const [name,cwd] of [["legacy",ws],["other",work]]){const d=path.join(home,"sessions",name,"results","AAAAAAAA");fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,"metadata.json"),JSON.stringify({cwd}));}
envs.push({MANA_SESSION_ID:"other"});
for(const env of envs){
  const want=await typescript(ws,home,env),got=await native(ws,home,env);
  check("branch",want.error?Boolean(got.error):got.id===want.id,{env,want,got});
}

// Pointer interplay.
const pointerOf=cwd=>path.join(home,"workspaces",workspaceKey(cwd),"current-session.json");
const strip=file=>{const p=JSON.parse(fs.readFileSync(file,"utf8"));delete p.lastUsedAt;return p;};
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
for(let i=0;i<rounds;i++){
  const r=rng(i+17);const cwd=path.join(work,"p"+i);fs.mkdirSync(cwd);
  const first=r()<0.5?"ts":"rust";
  const a=first==="ts"?await typescript(cwd,home,{}):await native(cwd,home,{});
  check("create",shape(a.id),{a});
  const raw=fs.readFileSync(pointerOf(cwd),"utf8");
  check("pointer-format",/^\{\n  "id": "S\w{7}",\n  "cwd": ".*",\n  "lastUsedAt": "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"\n\}\n$/s.test(raw),{raw});
  const b=first==="ts"?await native(cwd,home,{}):await typescript(cwd,home,{});
  check("reuse",b.id===a.id,{a,b,first});
  // Variation: idle, moved, corrupted, absent, other id.
  const kind=["idle","moved","garbage","null","zero","bad-id","fresh","missing","relative"][i%9];
  const p=JSON.parse(raw);
  if(kind==="idle")p.lastUsedAt=new Date(Date.now()-3*3600_000).toISOString();
  if(kind==="moved")p.cwd=work;
  if(kind==="bad-id")p.id="../x";
  if(kind==="fresh")p.lastUsedAt=new Date(Date.now()-60_000).toISOString();
  if(kind==="relative")p.cwd=path.relative(process.cwd(),cwd);
  const text=kind==="garbage"?"{oops":kind==="null"?"null":kind==="zero"?"0":JSON.stringify(p);
  const run=async engine=>{if(kind==="missing")fs.rmSync(pointerOf(cwd),{force:true});else fs.writeFileSync(pointerOf(cwd),text);
    const out=engine==="ts"?await typescript(cwd,home,{}):await native(cwd,home,{});
    return {out,file:fs.existsSync(pointerOf(cwd))?strip(pointerOf(cwd)):undefined};};
  const t=await run("ts"),n=await run("rust");
  const reused=["fresh","relative"].includes(kind);
  if(t.out.error||n.out.error)check("error:"+kind,Boolean(t.out.error)===Boolean(n.out.error),{t,n});
  else if(reused)check("reuse:"+kind,t.out.id===a.id&&n.out.id===a.id,{t,n,a});
  else{check("new:"+kind,shape(t.out.id)&&shape(n.out.id)&&t.out.id!==a.id&&n.out.id!==a.id,{t,n});
    check("file:"+kind,JSON.stringify({...t.file,id:0})===JSON.stringify({...n.file,id:0}),{t:t.file,n:n.file});}
}
child.stdin.end();await new Promise(r=>child.on("close",r));
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.session-resolve-parity.v1",platform:process.platform,checks,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,5))console.error(JSON.stringify(m).slice(0,600));
assert.equal(mismatches.length,0,"session resolution parity mismatches");
