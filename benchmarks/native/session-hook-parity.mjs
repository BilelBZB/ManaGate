/**
 * Contract: `mana session hook` natively (`session::hook_cli`) against `resolveSessionId(cwd,
 * home, idle, input)` through the TypeScript CLI: hook JSON with string, blank, non-string or
 * missing `session_id`, arrays, malformed JSON, invalid UTF-8, input over 64 KiB, with and without
 * `ECC_SESSION_ID`, `CLAUDE_SESSION_ID`, `MANA_SESSION_ID` (valid and invalid) and
 * `MANA_MISSION_ID`. Compared: status, stdout, stderr without stack frames, and both homes
 * (session pointers, clocks masked; a new default session's random ID is mapped across sides). Reported: answers given natively.
 *
 * Usage: node benchmarks/native/session-hook-parity.mjs <mana-launcher> [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: session-hook-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"session-hook-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
const cwd=path.join(work,"ws");fs.mkdirSync(cwd);
const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID","MANA_STORAGE"])delete clean[k];
const mask=t=>t.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g,"<clock>").replace(/"(lastUsedAt|createdAt|updatedAt|at)":\d+/g,'"$1":0');
const tree=d=>{const o={};const w=x=>{for(const e of fs.readdirSync(x,{withFileTypes:true})){const p=path.join(x,e.name);if(e.isDirectory())w(p);else if(!e.name.endsWith(".lock"))o[path.relative(d,p)]=mask(fs.readFileSync(p,"utf8"));}};if(fs.existsSync(d))w(d);return o;};
const inputs=[JSON.stringify({session_id:"abc"}),JSON.stringify({session_id:"  "}),JSON.stringify({session_id:7}),JSON.stringify({other:1}),JSON.stringify(["x"]),
  "{bad","",JSON.stringify({session_id:"é😀\u0001"}),JSON.stringify({session_id:"x".repeat(70000)}),Buffer.from([0x7b,0xff,0x7d]),"﻿"+JSON.stringify({session_id:"bom"}),
  JSON.stringify({session_id:"dup",session_id2:"y"}),
  // Invalid UTF-8 inside the ID: surrogate, overlong and truncated sequences (U+FFFD each).
  Buffer.concat([Buffer.from('{"session_id":"a'),Buffer.from([0xed,0xa0,0x80,0xc0,0xaf,0xe2,0x82]),Buffer.from('b"}')]),
  Buffer.concat([Buffer.from('{"session_id":"t'),Buffer.from([0xf0,0x9f,0x98])])];
const envs=[{},{ECC_SESSION_ID:"ecc"},{CLAUDE_SESSION_ID:"cl"},{ECC_SESSION_ID:"  ",CLAUDE_SESSION_ID:"cl2"},{MANA_SESSION_ID:"named-1"},{MANA_SESSION_ID:"../bad"},
  {MANA_MISSION_ID:"123e4567-e89b-12d3-a456-426614174000"},{MANA_MISSION_ID:"nope"}];
let cases=0,native=0;
for(const [i,input] of inputs.entries())for(const [j,extra] of envs.entries()){
  const homes={a:path.join(work,`h${i}-${j}-a`),b:path.join(work,`h${i}-${j}-b`)};
  // A new default session gets a random ID on each side: map the native one onto TypeScript's.
  const ids=new Map();const map=t=>{for(const [x,y] of ids)t=t.split(x).join(y);return t;};
  for(let round=0;round<2;round++){
    const a=spawnSync(bin,["session","hook"],{cwd,input,env:{...clean,...extra,MANA_HOME:homes.a,MANA_NATIVE_TRACE:"1"},windowsHide:true});
    const b=spawnSync(process.execPath,[cli,"session","hook"],{cwd,input,env:{...clean,...extra,MANA_HOME:homes.b},windowsHide:true});
    const traced=a.stderr.toString().split("\n");
    if(traced.some(l=>/"path":"session-hook-native"/.test(l)))native++;
    else if(process.env.MANA_LIST_DELEGATED)console.error(`DELEGATED input ${i} env ${j} round ${round} :: status=${b.status} :: ${b.stderr.toString().split("\n")[0].slice(0,160)}`);
    const errA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
    const label=`input ${i} env ${j} round ${round}`;
    assert.equal(a.status,b.status,label+": status "+errA);
    const outA=a.stdout.toString(),outB=b.stdout.toString();
    if(/^S[0-9A-Z]{7}\n$/.test(outA)&&/^S[0-9A-Z]{7}\n$/.test(outB)&&!ids.has(outA.trim()))ids.set(outA.trim(),outB.trim());
    assert.equal(map(outA),outB,label+": stdout");
    assert.equal(errA,b.stderr.toString().replace(/\n    at .*/g,""),label+": stderr");
    const X=Object.fromEntries(Object.entries(tree(homes.a)).map(([k,v])=>[map(k),map(v)])),Y=tree(homes.b);
    for(const k of new Set([...Object.keys(X),...Object.keys(Y)]))assert.equal(X[k],Y[k],label+": "+k);
    cases++;
  }
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.session-hook-parity.v1",platform:process.platform,cases,native,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
