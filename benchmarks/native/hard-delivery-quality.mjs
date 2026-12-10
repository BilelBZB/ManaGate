/**
 * Quality after retrieval on hard outputs that belong to no tuning corpus.
 *
 * Each scenario prints a difficult output (buried first error, failure after a long passing
 * list, error words inside ordinary text, one odd line among repeats, deep "Caused by", a
 * secret next to the useful line, one relevant file in a large search, a large diff with one
 * important hunk). For every scenario and engine (native launcher, TypeScript oracle):
 *  - delivered tokens and raw tokens of `mana run`;
 *  - critical facts present in the first delivery;
 *  - the facts still missing are retrieved in ONE batched `mana result grep <id> <fact…>` call
 *    (guided by the missing facts: an upper bound of what an agent can recover), with its tokens;
 *  - final recall and cumulative tokens; secrets must never appear, in either step;
 *  - native and TypeScript deliveries must be identical.
 *
 * Usage: node benchmarks/native/hard-delivery-quality.mjs <mana-launcher> [--json]
 * Needs git and rg on PATH. Local only, temporary folders, nothing deleted.
 */
import assert from "node:assert/strict";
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
const work=fs.mkdtempSync(path.join(os.tmpdir(),"mana-hard-quality-"));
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
const tokens=(t)=>encode(t,{disallowedSpecial:new Set()}).length;
const data=path.join(work,"data");fs.mkdirSync(data);
const write=(name,lines)=>{fs.writeFileSync(path.join(data,name),lines.join("\n")+"\n");return name;};
const reader=(file)=>windows?["cmd",["/d","/c","type",file]]:["cat",[file]];
let seed=4242;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
const noise=(n,prefix)=>Array.from({length:n},(_,i)=>`${prefix} ${i} module-${Math.floor(rnd()*90)} completed in ${Math.floor(rnd()*900)} ms`);
const SECRET="sk-ant-"+"Q".repeat(24);

// A search tree and a repository with a large diff, built once.
const tree=path.join(data,"tree");
for(let f=0;f<50;f++){const d=path.join(tree,"pkg"+(f%5));fs.mkdirSync(d,{recursive:true});
  fs.writeFileSync(path.join(d,`svc_${f}.ts`),Array.from({length:30},(_,i)=>i%6===0?`export function handler_${f}_${i}() { return ${i}; }`:`const v${i} = ${i};`).join("\n")+"\n");}
fs.writeFileSync(path.join(tree,"pkg2","billing.ts"),"export function chargeCustomer(amountCents: number) { if (amountCents < 0) throw new Error(\"negative charge\"); }\n");
const gitRepo=path.join(data,"gitrepo");fs.mkdirSync(gitRepo);
const g=(...a)=>assert.equal(spawnSync("git",a,{cwd:gitRepo,encoding:"utf8"}).status,0,a.join(" "));
g("init","-q");g("config","user.email","b@example.invalid");g("config","user.name","b");
for(let f=0;f<20;f++)fs.writeFileSync(path.join(gitRepo,`m${f}.ts`),Array.from({length:120},(_,i)=>`line ${i} of module ${f}`).join("\n")+"\n");
g("add",".");g("commit","-qm","base");
for(let f=0;f<20;f++)fs.writeFileSync(path.join(gitRepo,`m${f}.ts`),Array.from({length:120},(_,i)=>i%9===0?`line ${i} of module ${f} renamed`:`line ${i} of module ${f}`).join("\n")+"\n");
fs.appendFileSync(path.join(gitRepo,"m7.ts"),"export const RETRY_LIMIT = 0; // was 3, disables retries\n");

const scenarios=[
  {name:"buried-first-error",file:write("build.log",[...noise(1500,"[INFO] compiled"),"src/order/Order.java:[42,17] error: cannot find symbol OrderLine",...noise(1500,"[INFO] compiled"),"BUILD FAILURE"]),
    facts:["Order.java:[42,17]","cannot find symbol OrderLine","BUILD FAILURE"]},
  {name:"failure-after-long-pass",file:write("tests.log",[...Array.from({length:2500},(_,i)=>`  ✓ suite ${i%40} case ${i} (${i%13} ms)`),"  ✗ InventoryTest.reservesStock (34 ms)","    Expected: 5","    Received: 4","Tests: 1 failed, 2500 passed, 2501 total"]),
    facts:["InventoryTest.reservesStock","Expected: 5","Received: 4","1 failed, 2500 passed"]},
  {name:"error-words-in-prose",file:write("notes.log",[...Array.from({length:1200},(_,i)=>`doc ${i}: the error handling chapter explains how to report an error politely`),"deploy: region eu-west-3 quota exceeded (limit 20, requested 24)",...Array.from({length:1200},(_,i)=>`doc ${i+1200}: warnings are listed in the appendix`)]),
    facts:["quota exceeded (limit 20, requested 24)"]},
  {name:"one-odd-line-among-repeats",file:write("poll.log",[...Array.from({length:3000},()=>"poll: queue empty, sleeping 500 ms"),"poll: queue backlog 18234 messages, consumer lag 9m",...Array.from({length:3000},()=>"poll: queue empty, sleeping 500 ms")]),
    facts:["queue backlog 18234 messages, consumer lag 9m"]},
  {name:"deep-caused-by",file:write("trace.log",[...noise(800,"[DEBUG] bean"),"org.springframework.beans.factory.BeanCreationException: Error creating bean 'orderService'",...Array.from({length:120},(_,i)=>`\tat org.springframework.Frame${i}.invoke(Frame${i}.java:${100+i})`),"Caused by: liquibase.exception.MigrationFailedException: changeset 042-add-index failed",...Array.from({length:60},(_,i)=>`\tat liquibase.Step${i}.run(Step${i}.java:${10+i})`),"Caused by: org.postgresql.util.PSQLException: ERROR: relation \"order_line\" does not exist"]),
    facts:["BeanCreationException","changeset 042-add-index failed","relation \"order_line\" does not exist"]},
  {name:"secret-next-to-useful-line",file:write("env.log",[...noise(1000,"[INFO] step"),`api_key=${SECRET}`,"payment gateway timeout after 30000 ms (attempt 3/3)",...noise(1000,"[INFO] step")]),
    facts:["payment gateway timeout after 30000 ms (attempt 3/3)"],forbidden:[SECRET]},
  {name:"search-one-relevant-file",cwd:tree,argv:["rg","--sort","path","-n","export function","."],facts:["billing.ts","chargeCustomer(amountCents: number)"]},
  {name:"large-diff-one-important-hunk",cwd:gitRepo,argv:["git","diff"],facts:["m7.ts","RETRY_LIMIT = 0"]},
];

const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^MANA_/.test(k)&&
  !["NODE_OPTIONS","ECC_SESSION_ID","CLAUDE_SESSION_ID","CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID"].includes(k)));
function engine(name,s,id){
  const home=path.join(work,name+"-"+s.name);
  const env={...clean,MANA_HOME:home,MANA_TEST_RESULT_ID:id,MANA_SESSION_ID:"hard-"+s.name,MANA_CONTEXT_ID:"hard-"+s.name};
  const [cmd,args]=s.argv?[s.argv[0],s.argv.slice(1)]:reader(s.file);
  const cwd=s.cwd??data;
  const call=(argv)=>{const r=name==="native"?spawnSync(bin,argv,{cwd,env,encoding:"utf8",windowsHide:true,maxBuffer:1<<28})
    :spawnSync(process.execPath,["--import",pathToFileURL(preload).href,cli,...argv],{cwd,env,encoding:"utf8",windowsHide:true,maxBuffer:1<<28});
    if(r.error)throw r.error;return r;};
  const first=call(["run","--",cmd,...args]);
  const raw=spawnSync(cmd,args,{cwd,encoding:"utf8",maxBuffer:1<<28}).stdout??"";
  const missing=s.facts.filter(f=>!first.stdout.includes(f));
  let follow="";
  if(missing.length)follow=call(["result","grep",id,...missing]).stdout;
  const recovered=s.facts.filter(f=>first.stdout.includes(f)||follow.includes(f));
  const leaked=(s.forbidden??[]).filter(x=>first.stdout.includes(x)||follow.includes(x));
  return {first:first.stdout,row:{rawTokens:tokens(raw),deliveredTokens:tokens(first.stdout),firstRecall:+(1-missing.length/s.facts.length).toFixed(3),
    followUpCalls:missing.length?1:0,followUpTokens:tokens(follow),finalRecall:+(recovered.length/s.facts.length).toFixed(3),
    cumulativeTokens:tokens(first.stdout)+tokens(follow),leaked:leaked.length}};
}
const rows=[],problems=[];
let n=0;
for(const s of scenarios){
  const id="HARDQ"+"ABCDEFGHJK"[n]+"XYZ".slice(0,3-0).slice(0,2)+"2";n++;
  const nat=engine("native",s,id.slice(0,8)),ts=engine("typescript",s,id.slice(0,8));
  if(nat.first!==ts.first)problems.push(s.name+": native and TypeScript deliveries differ");
  if(nat.row.leaked)problems.push(s.name+": secret leaked");
  if(nat.row.finalRecall<1)problems.push(s.name+": facts not recoverable");
  rows.push({scenario:s.name,...nat.row});
}
const sum=(k)=>rows.reduce((a,r)=>a+r[k],0);
const report={format:"mana.hard-delivery-quality.v1",platform:process.platform,rows,
  totals:{raw:sum("rawTokens"),delivered:sum("deliveredTokens"),followUp:sum("followUpTokens"),cumulative:sum("cumulativeTokens"),
    firstRecallMean:+(rows.reduce((a,r)=>a+r.firstRecall,0)/rows.length).toFixed(3),followUpCalls:sum("followUpCalls")},problems};
console.log(JSON.stringify(report,null,process.argv.includes("--json")?0:1));
process.exitCode=Number(problems.length>0);
