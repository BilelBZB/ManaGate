/**
 * Displayed digest contract (native launcher and TypeScript oracle).
 *
 * Delivery markers show `sha256_16=<first 16 hex>` of the raw evidence for the reader. This
 * contract checks, for each engine, that:
 *  - the delivered text carries the 16-character prefix and never the full digest;
 *  - the full SHA-256 stays in the stored anchor (state.json) and the result stays retrievable
 *    by its `result=<id>`;
 *  - "unchanged" is decided on the full digest: a stored anchor that shares the 16-character
 *    prefix but differs afterwards is NOT treated as the same output (forced prefix collision),
 *    while the same edit with the exact full digest still is (control);
 *  - both engines give the same verdicts.
 * It also measures the tokens of the unchanged marker with the full and the short digest.
 *
 * Usage: node benchmarks/native/delivery-digest-contract.mjs <mana-launcher>
 * Local only, temporary folders, nothing deleted.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {encode} from "gpt-tokenizer/encoding/o200k_base";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Expected a native launcher");
const repo=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1")),"../..");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(os.tmpdir(),"mana-digest-"));
const pkg=path.join(work,"pkg");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));
fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
fs.symlinkSync(path.join(repo,"node_modules"),path.join(pkg,"node_modules"),windows?"junction":"dir");
fs.copyFileSync(path.join(repo,"package.json"),path.join(pkg,"package.json"));
const cli=path.join(repo,"dist","cli","index.js");
const data=path.join(work,"data");fs.mkdirSync(data);
fs.writeFileSync(path.join(data,"a.txt"),Array.from({length:400},(_,i)=>"line number "+(i+1)).join("\n")+"\n");
const reader=windows?["cmd",["/d","/c","type","a.txt"]]:["cat",["a.txt"]];
const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^MANA_/.test(k)&&
  !["NODE_OPTIONS","ECC_SESSION_ID","CLAUDE_SESSION_ID","CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID"].includes(k)));
const tokens=(t)=>encode(t,{disallowedSpecial:new Set()}).length;

function engine(name){
  const home=path.join(work,"home-"+name);
  const env={...clean,MANA_HOME:home,MANA_SESSION_ID:"digest",MANA_CONTEXT_ID:"digest"};
  const run=()=>{
    const args=["run","--",reader[0],...reader[1]];
    const r=name==="native"?spawnSync(bin,args,{cwd:data,env,encoding:"utf8",windowsHide:true})
      :spawnSync(process.execPath,[cli,...args],{cwd:data,env,encoding:"utf8",windowsHide:true});
    if(r.error)throw r.error;
    assert.equal(r.status,0,r.stderr);
    return r.stdout;
  };
  const stateFile=()=>{
    const s=fs.readdirSync(path.join(home,"sessions"));assert.equal(s.length,1);
    return path.join(home,"sessions",s[0],"state.json");
  };
  const first=run();
  const state=JSON.parse(fs.readFileSync(stateFile(),"utf8"));
  const full=state.observations[0].raw;
  assert.match(full,/^[0-9a-f]{64}$/,"full SHA-256 kept in the stored anchor");
  const id=/\bresult=([A-Z0-9]{8})\b/.exec(first)?.[1];
  const show=name==="native"?spawnSync(bin,["result","show",id],{cwd:data,env,encoding:"utf8",windowsHide:true})
    :spawnSync(process.execPath,[cli,"result","show",id],{cwd:data,env,encoding:"utf8",windowsHide:true});
  const repeat=run();
  // Forced prefix collision: same first 16 hex, different afterwards.
  const tamper=(raw)=>{const st=JSON.parse(fs.readFileSync(stateFile(),"utf8"));for(const o of st.observations)o.raw=raw;fs.writeFileSync(stateFile(),JSON.stringify(st));};
  const other=full.slice(0,16)+[...full.slice(16)].map(c=>((parseInt(c,16)+1)%16).toString(16)).join("");
  tamper(other);const collided=run();
  tamper(full);const control=run();
  const shortIn=(t)=>t.includes("sha256_16="+full.slice(0,16));
  return {
    firstShowsShort:shortIn(first)||shortIn(repeat),
    fullDigestNeverDisplayed:![first,repeat,collided,control].some(t=>t.includes(full)),
    retrievable:show.status===0&&show.stdout.includes("line number 400"),
    repeatUnchanged:/\bunchanged=/.test(repeat),
    collisionNotUnchanged:!/\bunchanged=/.test(collided),
    controlUnchanged:/\bunchanged=/.test(control),
    marker:repeat.split("\n").find(l=>/\bunchanged=/.test(l))??"",
    full,
  };
}
const nat=engine("native"),ts=engine("typescript");
const checks=["firstShowsShort","fullDigestNeverDisplayed","retrievable","repeatUnchanged","collisionNotUnchanged","controlUnchanged"];
const failures=[];
for(const [label,r] of [["native",nat],["typescript",ts]])for(const c of checks)if(!r[c])failures.push(label+":"+c);
for(const c of checks)if(nat[c]!==ts[c])failures.push("parity:"+c);
const short=nat.marker,longMarker=short.replace(/sha256_16=[0-9a-f]{16}/,"sha256="+nat.full);
const report={format:"mana.delivery-digest-contract.v1",platform:process.platform,native:Object.fromEntries(checks.map(c=>[c,nat[c]])),
  typescript:Object.fromEntries(checks.map(c=>[c,ts[c]])),markerTokens:{full:tokens(longMarker),short:tokens(short)},failures};
console.log(JSON.stringify(report));
process.exitCode=Number(failures.length>0);
