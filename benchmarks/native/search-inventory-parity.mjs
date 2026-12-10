/**
 * Search inventory contract: large `rg -n` listings delivered by the native launcher and by the
 * TypeScript oracle must be identical (stdout, exit code, every stored file), and must keep every
 * matched file and line number.
 *
 * Usage: node benchmarks/native/search-inventory-parity.mjs <mana-launcher>
 *
 * Cases, each in a fresh MANA_HOME per engine, with the same result ID on both sides:
 *  - listing over budget → `reference` delivery with `matches=… files=…` and every file;
 *  - matched lines containing "error"/"Exception" → still an inventory (source text is data);
 *  - very large listing → counts form, still every file;
 *  - rg error on stderr (missing path, exit 2) → no inventory;
 *  - medium listing (over budget, under 4x and 4 096 tokens) → the usual choice, no inventory;
 *  - small listing → delivered as is.
 * Needs `rg` on PATH (reported NOT EXECUTED otherwise). Local only, temporary folders, nothing deleted.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Expected a native launcher");
const repo=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1")),"../..");
const windows=process.platform==="win32";
if(spawnSync("rg",["--version"],{windowsHide:true}).status!==0){
  console.log(JSON.stringify({format:"mana.search-inventory-parity.v1",verdict:"NOT EXECUTED",reason:"rg not on PATH"}));
  process.exit(0);
}
const work=fs.mkdtempSync(path.join(os.tmpdir(),"mana-search-inventory-"));
const pkg=path.join(work,"pkg");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));
fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
fs.symlinkSync(path.join(repo,"node_modules"),path.join(pkg,"node_modules"),windows?"junction":"dir");
fs.copyFileSync(path.join(repo,"package.json"),path.join(pkg,"package.json"));
const cli=path.join(repo,"dist","cli","index.js");
const preload=path.join(work,"fixed-id.mjs");
fs.writeFileSync(preload,`import crypto from "node:crypto";import {syncBuiltinESMExports} from "node:module";
const A="23456789ABCDEFGHJKLMNPQRSTUVWXYZ";const original=crypto.randomBytes;let id=process.env.MANA_TEST_RESULT_ID;
crypto.randomBytes=function(size,...rest){if(size===8&&id&&rest.length===0){const b=Buffer.from([...id].map(c=>A.indexOf(c)));id=undefined;return b;}return original.call(this,size,...rest);};
syncBuiltinESMExports();`);

// A source tree: 60 files, each with several matching lines (some with "error"/"Exception").
const tree=path.join(work,"tree");
for(let f=0;f<60;f++){
  const dir=path.join(tree,"mod"+(f%6));fs.mkdirSync(dir,{recursive:true});
  const lines=[];
  for(let i=0;i<40;i++)lines.push(i%5===0?`pub fn item_${f}_${i}() -> Result<(), Box<dyn std::error::Error>> {`:
    i%7===0?`// handles IllegalStateException for café ${i}`:`let value_${i} = compute(${i});`);
  fs.writeFileSync(path.join(dir,`file_${f}.rs`),lines.join("\n")+"\n");
}
const huge=path.join(work,"huge");fs.mkdirSync(huge);
for(let f=0;f<40;f++)fs.writeFileSync(path.join(huge,`h${f}.txt`),Array.from({length:250},(_,i)=>`needle ${i}`).join("\n")+"\n");

const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^MANA_/.test(k)&&
  !["NODE_OPTIONS","ECC_SESSION_ID","CLAUDE_SESSION_ID","CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID"].includes(k)));
const cases=[
  {name:"over-budget",cwd:tree,argv:["rg","--sort","path","-n","pub fn","."],expect:"detailed"},
  {name:"error-words-in-matches",cwd:tree,argv:["rg","--sort","path","-n","Exception|Error","."],expect:"detailed"},
  {name:"very-large",cwd:huge,argv:["rg","--sort","path","-n","needle","."],expect:"counts"},
  {name:"stderr-error",cwd:tree,argv:["rg","--sort","path","-n","pub fn",".","missing-dir"],expect:"none"},
  {name:"medium-keeps-text",cwd:tree,argv:["rg","--sort","path","-n","pub fn item_[0-9]_","."],expect:"none"},
  {name:"small",cwd:tree,argv:["rg","--sort","path","-n","item_3_5\\b","."],expect:"none"},
];
function snapshot(home,id){
  const out={};
  const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
    if(e.isDirectory()){walk(p);continue;}
    const rel=path.relative(home,p).split(path.sep).join("/").replace(/(\/leases\/[^/]+)\.\d+$/,"$1.<clock>");
    if(rel===".last-prune")continue;
    let text=fs.readFileSync(p,"utf8").split(home).join("<home>").split(JSON.stringify(home).slice(1,-1)).join("<home>");
    if(rel.endsWith(".json"))text=JSON.stringify(JSON.parse(text),(k,v)=>["at","startedAt","finishedAt","durationMs","reducerMs","lastUsedAt","updatedAt","expiresAt"].includes(k)?"<clock>":v);
    out[rel]=text;}};
  walk(home);return out;
}
const rows=[],mismatches=[];
let n=0;
for(const c of cases){
  const id="SEARCH"+String.fromCharCode(65+n)+String.fromCharCode(65+n);n++;
  const runOne=(engine)=>{
    const home=path.join(work,engine+"-"+c.name);
    const env={...clean,MANA_HOME:home,MANA_TEST_RESULT_ID:id,MANA_SESSION_ID:"inventory-"+c.name,MANA_CONTEXT_ID:"ctx-"+c.name};
    const r=engine==="native"?spawnSync(bin,["run","--",...c.argv],{cwd:c.cwd,env,windowsHide:true,encoding:"utf8"})
      :spawnSync(process.execPath,["--import",pathToFileURL(preload).href,cli,"run","--",...c.argv],{cwd:c.cwd,env,windowsHide:true,encoding:"utf8"});
    if(r.error)throw r.error;
    return {status:r.status,stdout:r.stdout,stderr:r.stderr,files:snapshot(home,id)};
  };
  const nat=runOne("native"),ts=runOne("typescript");
  const same=nat.status===ts.status&&nat.stdout===ts.stdout&&nat.stderr===ts.stderr&&JSON.stringify(nat.files)===JSON.stringify(ts.files);
  if(!same){
    const diff=Object.keys({...nat.files,...ts.files}).filter(k=>nat.files[k]!==ts.files[k]);
    mismatches.push({case:c.name,status:[nat.status,ts.status],stdoutEqual:nat.stdout===ts.stdout,files:diff.slice(0,5)});
  }
  const listed=spawnSync("rg",["-l",c.argv[4],"."],{cwd:c.cwd,encoding:"utf8",windowsHide:true}).stdout.split("\n").filter(Boolean).map(f=>f.replace(/\\/g,"/").replace(/^\.\//,""));
  const out=nat.stdout.replace(/\\/g,"/");
  const kind=/^matches=\d+ files=\d+$/m.test(out)?(/^\S.* \(\d+\)$/m.test(out)?"counts":"detailed"):"none";
  const everyFile=listed.every(f=>out.includes(f));
  rows.push({case:c.name,exit:nat.status,inventory:kind,expected:c.expect,files:listed.length,everyFile,deliveredChars:nat.stdout.length});
  if(kind!==c.expect)mismatches.push({case:c.name,inventory:kind,expected:c.expect});
  if(c.expect!=="none"&&!everyFile)mismatches.push({case:c.name,missingFiles:true});
}
console.log(JSON.stringify({format:"mana.search-inventory-parity.v1",platform:process.platform,rows,mismatches}));
process.exitCode=Number(mismatches.length>0);
