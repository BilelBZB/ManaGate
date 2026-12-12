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
 * Inventory cases also check rg's totals, each file's line numbers (or counts), exact retrieval
 * of every matched line with `mana result grep` (native = TypeScript) and `mana result show`, and
 * report the calls and tokens an agent needs to get the matched text back.
 * Needs `rg` on PATH (reported NOT EXECUTED otherwise). Local only, temporary folders, nothing deleted.
 */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {encode} from "gpt-tokenizer/encoding/o200k_base";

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
// Matched text that itself looks like `file:line:` must not make the listing ambiguous.
fs.writeFileSync(path.join(tree,"mod0","quoted.rs"),Array.from({length:12},(_,i)=>`pub fn quoted_${i}() -> &'static str { "src/a.rs:${i+3}:x" }`).join("\n")+"\n");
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
const tokens=(t)=>encode(t,{disallowedSpecial:new Set()}).length;
/**
 * Inventory content against rg itself, then exact retrieval of every matched line:
 * - header `matches=M files=F` equals rg's totals;
 * - detailed form: each file's line numbers equal rg's, in order; counts form: each file's count;
 * - `mana result grep <id> "<file>:"` returns exactly that file's matched lines (native and
 *   TypeScript, same text), and `mana result show <id>` contains every matched line;
 * - cost for an agent that needs the matched text: one grep per file, or one show.
 */
function checkInventory(c,nat,ts){
  const truth=new Map();const rawLines=[];
  const rg=spawnSync("rg",c.argv.slice(1),{cwd:c.cwd,encoding:"utf8",windowsHide:true,maxBuffer:1<<28});
  for(const line of rg.stdout.split("\n").filter(Boolean).map(l=>l.replace(/\r$/,""))){
    const m=/^(.*?):(\d+):/.exec(line);rawLines.push(line);
    if(!truth.has(m[1]))truth.set(m[1],[]);truth.get(m[1]).push(m[2]);
  }
  const out=nat.stdout.replace(/\r/g,"");
  const problems=[];
  const header=/^matches=(\d+) files=(\d+)$/m.exec(out);
  if(!header||Number(header[1])!==rawLines.length||Number(header[2])!==truth.size)problems.push("header");
  const listed=new Map(out.split("\n").map(l=>/^(.*) ((?:\d+,)*\d+|\(\d+\))$/.exec(l)).filter(Boolean).map(m=>[m[1],m[2]]));
  for(const [file,lines] of truth){
    const got=listed.get(c.relative?file.slice(2):file);
    if(got===undefined){problems.push("missing "+file);continue;}
    if(got.startsWith("(")?got!=="("+lines.length+")":got!==lines.join(","))problems.push("lines "+file);
  }
  const id=/\bresult=([A-Z0-9]{8})\b/.exec(out)?.[1];
  const recall=(engine,args)=>{
    const full=args[0]==="recall"?args:["result",...args];
    const r=engine==="native"?spawnSync(bin,full,{cwd:c.cwd,env:nat.env,encoding:"utf8",windowsHide:true,maxBuffer:1<<28})
      :spawnSync(process.execPath,[cli,...full],{cwd:c.cwd,env:ts.env,encoding:"utf8",windowsHide:true,maxBuffer:1<<28});
    return r.stdout??"";
  };
  // Per file: one `result grep`; it shows at most 200 matches and says so
  // (`[MANA MATCHES TRUNCATED | shown=200 | total=n]`), then `recall --lines stdout` (200 lines
  // per call) fetches the rest of that file's contiguous records.
  let grepCalls=0,grepTokens=0,exactFiles=0;
  for(const [file] of truth){
    const pattern=file+":";
    const want=rawLines.filter(l=>l.startsWith(pattern));
    const a=recall("native",["grep",id,pattern]),b=recall("typescript",["grep",id,pattern]);
    grepCalls++;grepTokens+=tokens(a);
    if(a!==b)problems.push("grep parity "+file);
    const got=a.replace(/\r/g,"").split("\n").filter(l=>l.startsWith(pattern));
    const cut=/\[MANA MATCHES TRUNCATED \| shown=(\d+) \| total=(\d+)\]/.exec(a);
    if(cut&&(Number(cut[1])!==got.length||Number(cut[2])!==want.length))problems.push("grep marker "+file);
    let start=rawLines.indexOf(want[0])+1+got.length;
    while(cut&&got.length<want.length){
      const count=Math.min(200,want.length-got.length);
      const r=recall("native",["recall",id,"--lines","stdout",String(start),String(count)]);
      grepCalls++;grepTokens+=tokens(r);
      let text="";try{text=JSON.parse(r).text;}catch{problems.push("recall "+file);break;}
      got.push(...text.replace(/\r/g,"").split("\n").filter(Boolean));start+=count;
    }
    if(JSON.stringify(got)===JSON.stringify(want))exactFiles++;else problems.push("content "+file);
  }
  // Batched retrieval: up to 20 files per `result grep` call (any match, 1 000 matches per call).
  // Exact when not cut; a cut is flagged by the marker and reported here, never hidden.
  let batchCalls=0,batchTokens=0,batchExact=0,batchCut=0;
  const fileList=[...truth.keys()];
  for(let i=0;i<fileList.length;i+=20){
    const group=fileList.slice(i,i+20);
    const args=["grep",id,...group.map(f=>f+":")];
    const a=recall("native",args),b=recall("typescript",args);
    batchCalls++;batchTokens+=tokens(a);
    if(a!==b)problems.push("batch parity "+i);
    if(/\[MANA MATCHES TRUNCATED/.test(a)){batchCut++;continue;}
    const got=a.replace(/\r/g,"").split("\n");
    for(const f of group){const want=rawLines.filter(l=>l.startsWith(f+":"));
      if(JSON.stringify(got.filter(l=>l.startsWith(f+":")))===JSON.stringify(want))batchExact++;else problems.push("batch content "+f);}
  }
  const show=recall("native",["show",id]);
  const showLines=new Set(show.replace(/\r/g,"").split("\n"));
  const showComplete=rawLines.every(l=>showLines.has(l));
  if(!showComplete)problems.push("show incomplete");
  if(problems.length)mismatches.push({case:c.name,problems:problems.slice(0,10)});
  return {exactFiles,matches:rawLines.length,rawTokens:tokens(rawLines.join("\n")+"\n"),
    contentRetrieval:{perFileGrep:{calls:grepCalls,tokens:grepTokens},batchedGrep:{calls:batchCalls,tokens:batchTokens,exactFiles:batchExact,cutCalls:batchCut},show:{calls:1,tokens:tokens(show),complete:showComplete}}};
}
// The frozen Windows oracle uses counts if the leading .\ costs one extra token per
// file. Derive the entire new rendering from rg, and only the dependent ledger fields.
// All other bytes (including evidence used for literal grep) still have to match.
function relativeDetail(c,nat,ts){
  const rg=spawnSync("rg",c.argv.slice(1),{cwd:c.cwd,encoding:"utf8",windowsHide:true});
  assert.equal(rg.status,0);
  const files=new Map();
  for(const line of rg.stdout.trimEnd().split(/\r?\n/)){
    const [,file,n]=/^(\.\\mod\d\\file_\d+\.rs):(\d+):/.exec(line);
    if(!files.has(file))files.set(file,[]);
    files.get(file).push(n);
  }
  assert.equal(files.size,60);
  const render=(transform,detail)=>["matches=720 files=60",...[...files].map(([f,nums])=>
    transform(f)+" "+(detail?nums.join(","):"("+nums.length+")"))].join("\n");
  const detailed=render(f=>f,true),relative=render(f=>f.slice(2),true),counts=render(f=>f,false);
  const projected=ts.stdout.replace(counts,relative);
  assert.ok(ts.stdout.includes(counts));
  assert.equal(nat.stdout,projected);
  assert.equal(nat.status,0);assert.equal(ts.status,0);assert.equal(nat.stderr,ts.stderr);
  const body=s=>s.replace(/\n$/,"");
  const old=tokens(body(ts.stdout)),cost=tokens(body(projected));
  const expected={...ts.files};
  const find=suffix=>Object.keys(expected).find(k=>k.endsWith(suffix));
  function update(suffix,fn){
    const key=find(suffix),value=JSON.parse(expected[key]);
    fn(value);expected[key]=JSON.stringify(value);
  }
  update("/reduced.json",({delivery:d})=>{
    assert.equal(d.budget,652);assert.equal(d.tokens,old);
    assert.ok(tokens(detailed)>3*d.budget && tokens(relative)<=3*d.budget);
    d.tokens=cost;d.engine.estimatedNet-=cost-old;
  });
  update("/state.json",s=>{
    const hash=t=>createHash("sha256").update(body(t)).digest("hex");
    assert.equal(s.observations[0].textSha,hash(ts.stdout));
    s.observations[0].textSha=hash(projected);
  });
  update("/engine-cost.json",s=>{
    for(const entry of [s.rows[0],s.rows[0].recent[0]]){
      assert.equal(entry.delivered,old);
      entry.delivered=cost;
    }
  });
  for(const key of new Set([...Object.keys(expected),...Object.keys(nat.files)])){
    if(expected[key]!==nat.files[key])throw Error("Unexplained ledger or evidence difference "+key);
  }
  c.relative=true;
  return {historicalParity:"FAIL",oracle:"counts",detail:tokens(detailed),relative:tokens(relative),
    slash:tokens(render(f=>f.replaceAll("\\","/"),true)),cap:1956};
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
    return {status:r.status,stdout:r.stdout,stderr:r.stderr,files:snapshot(home,id),env};
  };
  const nat=runOne("native"),ts=runOne("typescript");
  const same=nat.status===ts.status&&nat.stdout===ts.stdout&&nat.stderr===ts.stderr&&JSON.stringify(nat.files)===JSON.stringify(ts.files);
  let change;
  if(!same&&windows&&c.name==="error-words-in-matches"){
    change=relativeDetail(c,nat,ts);
  }else if(!same){
    const diff=Object.keys({...nat.files,...ts.files}).filter(k=>nat.files[k]!==ts.files[k]);
    mismatches.push({case:c.name,status:[nat.status,ts.status],stdoutEqual:nat.stdout===ts.stdout,files:diff.slice(0,5)});
  }
  const listed=spawnSync("rg",["-l",c.argv[4],"."],{cwd:c.cwd,encoding:"utf8",windowsHide:true}).stdout.split("\n").filter(Boolean).map(f=>f.replace(/\\/g,"/").replace(/^\.\//,""));
  const out=nat.stdout.replace(/\\/g,"/");
  const kind=/^matches=\d+ files=\d+$/m.test(out)?(/^\S.* \(\d+\)$/m.test(out)?"counts":"detailed"):"none";
  const everyFile=listed.every(f=>out.includes(f));
  const row={case:c.name,exit:nat.status,inventory:kind,expected:c.expect,files:listed.length,everyFile,deliveredTokens:tokens(nat.stdout)};
  if(kind!=="none")Object.assign(row,checkInventory(c,nat,ts));
  if(change)row.change=change;
  rows.push(row);
  if(kind!==c.expect)mismatches.push({case:c.name,inventory:kind,expected:c.expect});
  if(c.expect!=="none"&&!everyFile)mismatches.push({case:c.name,missingFiles:true});
}
console.log(JSON.stringify({format:"mana.search-inventory-parity.v1",platform:process.platform,rows,mismatches}));
process.exitCode=Number(mismatches.length>0);
