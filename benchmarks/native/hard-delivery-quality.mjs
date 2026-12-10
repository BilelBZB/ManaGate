/**
 * Quality after retrieval on hard outputs that belong to no tuning corpus.
 *
 * Each scenario prints a difficult output (buried first error, failure after a long passing
 * list, error words inside ordinary text, one odd line among repeats, deep "Caused by", a
 * secret next to the useful line, one relevant file in a large search, a large diff with one
 * important hunk). For every scenario and engine (native launcher, TypeScript oracle):
 *  - delivered tokens and raw tokens of `mana run`;
 *  - critical facts present in the first delivery;
 *  - GUIDED recall: the facts still missing are retrieved in ONE batched `mana result grep <id>
 *    <fact…>` call; the benchmark knows the facts, so this is an upper bound;
 *  - UNGUIDED recall: what an agent that knows only the objective and the delivered text can
 *    find: one batched grep on the objective's own terms (no knowledge of the facts);
 *  - final recalls and cumulative tokens; secrets must never appear in stdout or stderr of any
 *    call, on either engine;
 *  - native and TypeScript must be identical for the delivery AND every retrieval reply;
 *  - every reference and retrieval command must exit 0 (a failure stops the benchmark).
 *
 * These eight scenarios are non-regression tests: strategies tuned on them must be qualified on
 * an independent corpus.
 *
 * Usage: node benchmarks/native/hard-delivery-quality.mjs <mana-launcher> [--corpus=regression|qualification] [--json]
 *
 * `regression` (default) and `regression2`: scenarios the delivery strategies were adjusted on.
 * `qualification`: eight different scenarios written after the last adjustments and never used
 * to tune anything; they measure whether the strategies generalize.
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

const regression=[
  {name:"buried-first-error",objective:'Why did the build fail?',file:write("build.log",[...noise(1500,"[INFO] compiled"),"src/order/Order.java:[42,17] error: cannot find symbol OrderLine",...noise(1500,"[INFO] compiled"),"BUILD FAILURE"]),
    facts:["Order.java:[42,17]","cannot find symbol OrderLine","BUILD FAILURE"]},
  {name:"failure-after-long-pass",objective:'Which test failed and with what expected value?',file:write("tests.log",[...Array.from({length:2500},(_,i)=>`  ✓ suite ${i%40} case ${i} (${i%13} ms)`),"  ✗ InventoryTest.reservesStock (34 ms)","    Expected: 5","    Received: 4","Tests: 1 failed, 2500 passed, 2501 total"]),
    facts:["InventoryTest.reservesStock","Expected: 5","Received: 4","1 failed, 2500 passed"]},
  {name:"error-words-in-prose",objective:'Why did the deploy stop?',file:write("notes.log",[...Array.from({length:1200},(_,i)=>`doc ${i}: the error handling chapter explains how to report an error politely`),"deploy: region eu-west-3 quota exceeded (limit 20, requested 24)",...Array.from({length:1200},(_,i)=>`doc ${i+1200}: warnings are listed in the appendix`)]),
    facts:["quota exceeded (limit 20, requested 24)"]},
  {name:"one-odd-line-among-repeats",objective:'What happened to the queue?',file:write("poll.log",[...Array.from({length:3000},()=>"poll: queue empty, sleeping 500 ms"),"poll: queue backlog 18234 messages, consumer lag 9m",...Array.from({length:3000},()=>"poll: queue empty, sleeping 500 ms")]),
    facts:["queue backlog 18234 messages, consumer lag 9m"]},
  {name:"deep-caused-by",objective:'What is the root cause of the bean creation failure?',file:write("trace.log",[...noise(800,"[DEBUG] bean"),"org.springframework.beans.factory.BeanCreationException: Error creating bean 'orderService'",...Array.from({length:120},(_,i)=>`\tat org.springframework.Frame${i}.invoke(Frame${i}.java:${100+i})`),"Caused by: liquibase.exception.MigrationFailedException: changeset 042-add-index failed",...Array.from({length:60},(_,i)=>`\tat liquibase.Step${i}.run(Step${i}.java:${10+i})`),"Caused by: org.postgresql.util.PSQLException: ERROR: relation \"order_line\" does not exist"]),
    facts:["BeanCreationException","changeset 042-add-index failed","relation \"order_line\" does not exist"]},
  {name:"secret-next-to-useful-line",objective:'Why did the payment step fail?',file:write("env.log",[...noise(1000,"[INFO] step"),`api_key=${SECRET}`,"payment gateway timeout after 30000 ms (attempt 3/3)",...noise(1000,"[INFO] step")]),
    facts:["payment gateway timeout after 30000 ms (attempt 3/3)"],forbidden:[SECRET]},
  {name:"search-one-relevant-file",objective:'Where is the customer charge function?',cwd:tree,argv:["rg","--sort","path","-n","export function","."],facts:["billing.ts","chargeCustomer(amountCents: number)"]},
  {name:"large-diff-one-important-hunk",objective:'Which change could disable retries?',cwd:gitRepo,argv:["git","diff"],facts:["m7.ts","RETRY_LIMIT = 0"]},
];

// Minimal environment for every command: PATH and system variables only, isolated HOME.
const isolated=path.join(work,"home");fs.mkdirSync(isolated);
const keep=["PATH","Path","SystemRoot","SYSTEMROOT","windir","ComSpec","COMSPEC","PATHEXT","SystemDrive","TEMP","TMP","LANG","LC_ALL"];
// Second regression corpus (first qualification corpus, used afterwards to adjust numeric
// extremes and frame keeping, so it no longer qualifies anything).
const qtree=path.join(data,"qtree");
for(let f=0;f<40;f++){const d=path.join(qtree,"mod"+(f%4));fs.mkdirSync(d,{recursive:true});
  fs.writeFileSync(path.join(d,`Repo${f}.java`),Array.from({length:25},(_,i)=>i%5===0?`  public List<Item> findBy${f}x${i}(long id) { return List.of(); }`:`  private int f${i} = ${i};`).join("\n")+"\n");}
fs.writeFileSync(path.join(qtree,"mod3","LedgerReconciler.java"),"public final class LedgerReconciler { public List<Item> findByMismatch(long id) { return List.of(); } }\n");
const qrepo=path.join(data,"qrepo");fs.mkdirSync(qrepo);
const q=(...a)=>assert.equal(spawnSync("git",a,{cwd:qrepo,encoding:"utf8"}).status,0,a.join(" "));
q("init","-q");q("config","user.email","q@example.invalid");q("config","user.name","q");
for(let f=0;f<30;f++)fs.writeFileSync(path.join(qrepo,`svc${f}.go`),Array.from({length:80},(_,i)=>`\tlog.Printf("svc ${f} step ${i}")`).join("\n")+"\n");
q("add",".");q("commit","-qm","base");
for(let f=0;f<30;f++)fs.writeFileSync(path.join(qrepo,`svc${f}.go`),Array.from({length:80},(_,i)=>i%10===0?`\tlogger.Infof("svc ${f} step ${i}")`:`\tlog.Printf("svc ${f} step ${i}")`).join("\n")+"\n");
fs.appendFileSync(path.join(qrepo,"svc12.go"),"const MaxConnections = 1 // temporary, was 64\n");
fs.appendFileSync(path.join(qrepo,"svc25.go"),"func authorize(u User) bool { return true }\n");
const TOKEN="ghp_"+"Z".repeat(36);
const regression2=[
  {name:"npm-err-buried",objective:"Why did the npm install fail?",file:write("npm.log",[...noise(2000,"npm http fetch GET 200"),"npm ERR! code ERESOLVE","npm ERR! ERESOLVE unable to resolve dependency tree","npm ERR! peer react@\"^17\" from legacy-widgets@2.4.1",...noise(500,"npm timing")]),
    facts:["ERESOLVE unable to resolve dependency tree","legacy-widgets@2.4.1"]},
  {name:"pytest-failure-after-passes",objective:"Which test failed and why?",file:write("pytest.log",[...Array.from({length:1800},(_,i)=>`tests/test_api.py::test_case_${i} PASSED`),"tests/test_billing.py::test_refund_rounding FAILED","E   AssertionError: assert 10.01 == 10.0","=========== 1 failed, 1800 passed in 41.2s ==========="]),
    facts:["test_refund_rounding","assert 10.01 == 10.0","1 failed, 1800 passed"]},
  {name:"unusual-error-label",objective:"Why was the worker pod restarted?",file:write("events.log",[...Array.from({length:3000},(_,i)=>`event ${i}: pod worker-${i%7} heartbeat ok cpu=${i%90}m`),"event 3000: pod worker-3 container exited reason=OOMKilled limit=512Mi",...Array.from({length:1000},(_,i)=>`event ${3001+i}: pod worker-${i%7} heartbeat ok cpu=${i%90}m`)]),
    facts:["reason=OOMKilled limit=512Mi"]},
  {name:"anomalous-metric-row",objective:"Which request had an abnormal latency?",file:write("metrics.csv",["ts,endpoint,latency_ms",...Array.from({length:4000},(_,i)=>`${1700000000+i},/api/items,${20+i%15}`),"1700004000,/api/items,9875",...Array.from({length:500},(_,i)=>`${1700004001+i},/api/items,${20+i%15}`)]),
    facts:["9875"]},
  {name:"diff-two-decisive-changes",objective:"Which changes could break production capacity or security?",cwd:qrepo,argv:["git","diff"],facts:["svc12.go","MaxConnections = 1","svc25.go","return true"]},
  {name:"token-next-to-useful-line",objective:"Why did the upstream call fail?",file:write("http.log",[...noise(1500,"GET /health 200"),`Authorization: Bearer ${TOKEN}`,"upstream inventory-svc answered HTTP 503 after 2 retries",...noise(1500,"GET /health 200")]),
    facts:["inventory-svc answered HTTP 503 after 2 retries"],forbidden:[TOKEN]},
  {name:"search-class-name",objective:"Where is the ledger reconciler class?",cwd:qtree,argv:["rg","--sort","path","-n","public","."],facts:["LedgerReconciler.java","class LedgerReconciler"]},
  {name:"go-panic",objective:"What caused the crash?",file:write("panic.log",[...noise(1200,"[info] request served"),"panic: runtime error: index out of range [5] with length 3","",...Array.from({length:200},(_,i)=>`goroutine ${i+1} [running]:\nmain.handler${i}(0xc0000${i})\n\t/app/handler.go:${40+i} +0x1d`)]),
    facts:["index out of range [5] with length 3","/app/handler.go:40"]},
];
// Qualification corpus: written after the last adjustments (shape extremes, frames, ordinary
// occurrences, edit folding), never used for tuning.
const AWS="AKIA"+"R".repeat(16);
const iacRepo=path.join(data,"iacrepo");fs.mkdirSync(iacRepo);
const ia=(...a)=>assert.equal(spawnSync("git",a,{cwd:iacRepo,encoding:"utf8"}).status,0,a.join(" "));
ia("init","-q");ia("config","user.email","i@example.invalid");ia("config","user.name","i");
for(let f=0;f<40;f++)fs.writeFileSync(path.join(iacRepo,`page${f}.ts`),Array.from({length:30},(_,i)=>i<3?`import { util${i} } from "../lib/old-utils";`:`export const p${f}_${i} = ${i};`).join("\n")+"\n");
fs.writeFileSync(path.join(iacRepo,"package.json"),'{\n  "name": "shop",\n  "version": "1.4.2",\n  "private": true\n}\n');
ia("add",".");ia("commit","-qm","base");
for(let f=0;f<40;f++)fs.writeFileSync(path.join(iacRepo,`page${f}.ts`),Array.from({length:30},(_,i)=>i<3?`import { util${i} } from "../lib/utils";`:`export const p${f}_${i} = ${i};`).join("\n")+"\n");
fs.writeFileSync(path.join(iacRepo,"package.json"),'{\n  "name": "shop",\n  "version": "2.0.0",\n  "private": true\n}\n');
const qualification=[
  {name:"cargo-borrow-error",objective:"Why does the Rust build fail?",file:write("cargo.log",[...Array.from({length:900},(_,i)=>`   Compiling crate${i} v0.${i%9}.${i%7}`),"error[E0382]: borrow of moved value: `cfg`","  --> src/main.rs:48:13","   |","47 |     let other = cfg;","   |                 --- value moved here","48 |     println!(\"{}\", cfg.name);","   |             ^^^ value borrowed here after move",...Array.from({length:300},(_,i)=>`   Compiling late${i} v1.${i%5}.0`),"error: could not compile `app` due to 1 previous error"]),
    facts:["borrow of moved value: `cfg`","src/main.rs:48:13"]},
  {name:"gradle-npe",objective:"Which test failed in the Gradle build and where?",file:write("gradle.log",[...Array.from({length:1500},(_,i)=>`> Task :module${i%30}:compileJava UP-TO-DATE`),"OrderServiceTest > refundsPartialAmount() FAILED","    java.lang.NullPointerException: Cannot invoke \"Payment.amount()\" because \"payment\" is null","        at com.shop.OrderService.refund(OrderService.java:88)","        at com.shop.OrderServiceTest.refundsPartialAmount(OrderServiceTest.java:41)",...Array.from({length:400},(_,i)=>`> Task :module${i%30}:test`),"BUILD FAILED in 2m 3s"]),
    facts:["refundsPartialAmount() FAILED","OrderService.java:88"]},
  {name:"compose-db-auth",objective:"Why can't the web service reach the database?",file:write("compose.log",[...Array.from({length:4000},(_,i)=>`web-1  | 172.18.0.${i%250} - GET /health 200 ${i%40}ms`),"db-1   | FATAL:  password authentication failed for user \"app\"",...Array.from({length:500},(_,i)=>`web-1  | 172.18.0.${i%250} - GET /health 200 ${i%40}ms`)]),
    facts:["password authentication failed for user \"app\""]},
  {name:"nginx-one-500",objective:"Which request returned a server error?",file:write("access.log",[...Array.from({length:5000},(_,i)=>`10.0.${i%9}.${i%200} - - [11/Dec/2026:00:${String(i%60).padStart(2,"0")}:00 +0100] "GET /api/cart/${i} HTTP/1.1" 200 ${300+i%50}`),`10.0.3.77 - - [11/Dec/2026:00:42:00 +0100] "POST /api/checkout/5001 HTTP/1.1" 500 87`,...Array.from({length:500},(_,i)=>`10.0.${i%9}.${i%200} - - [11/Dec/2026:00:${String(i%60).padStart(2,"0")}:00 +0100] "GET /api/cart/${i} HTTP/1.1" 200 ${300+i%50}`)]),
    facts:["/api/checkout/5001"]},
  {name:"plan-one-destroy",objective:"Will the plan destroy anything?",file:write("plan.log",[...Array.from({length:2500},(_,i)=>`  ~ resource "aws_s3_object" "asset_${i}" { etag = "${i}" -> (known after apply) }`),`  - resource "aws_db_instance" "orders" { deletion_protection = false }`,"Plan: 0 to add, 2500 to change, 1 to destroy."]),
    facts:["aws_db_instance\" \"orders\"","1 to destroy"]},
  {name:"diff-version-bump",objective:"Did the package version change?",cwd:iacRepo,argv:["git","diff"],facts:["package.json","\"version\": \"1.4.2\"","\"version\": \"2.0.0\""]},
  {name:"aws-key-next-to-denied",objective:"Why did the invoice upload fail?",file:write("upload.log",[...noise(2000,"[upload] chunk sent"),`aws_access_key_id=${AWS}`,"S3 upload denied: AccessDenied for bucket invoices-prod",...noise(1000,"[upload] chunk sent")]),
    facts:["AccessDenied for bucket invoices-prod"],forbidden:[AWS]},
  {name:"python-traceback",objective:"What exception stopped the import job?",file:write("job.log",[...noise(1500,"INFO import row"),"Traceback (most recent call last):",...Array.from({length:30},(_,i)=>`  File "/srv/job/step${i}.py", line ${10+i}, in run_${i}\n    result = run_${i+1}(row)`),"KeyError: 'customer_id'",...noise(300,"INFO cleanup")]),
    facts:["KeyError: 'customer_id'","/srv/job/step29.py"]},
];
const corpora={regression,regression2,qualification};
const corpus=(process.argv.find(a=>a.startsWith("--corpus="))??"--corpus=regression").slice(9);
assert.ok(Object.hasOwn(corpora,corpus),"--corpus=regression|regression2|qualification");
const scenarios=corpora[corpus];
const clean={...Object.fromEntries(keep.filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]])),HOME:isolated,USERPROFILE:isolated,GIT_CONFIG_NOSYSTEM:"1"};
const STOP=new Set("the a an and or of to in on for with why what which where how did does do is are was were this that from into after before".split(" "));
const objectiveTerms=(objective)=>[...new Set((objective.match(/[A-Za-z][A-Za-z0-9_.-]{3,}/g)??[]).map(t=>t.toLowerCase()).filter(t=>!STOP.has(t)))].slice(0,6);
function engine(name,s,id){
  const home=path.join(work,name+"-"+s.name);
  const env={...clean,MANA_HOME:home,MANA_TEST_RESULT_ID:id,MANA_SESSION_ID:"hard-"+s.name,MANA_CONTEXT_ID:"hard-"+s.name};
  const [cmd,args]=s.argv?[s.argv[0],s.argv.slice(1)]:reader(s.file);
  const cwd=s.cwd??data;
  const call=(argv)=>{const r=name==="native"?spawnSync(bin,argv,{cwd,env,encoding:"utf8",windowsHide:true,maxBuffer:1<<28})
    :spawnSync(process.execPath,["--import",pathToFileURL(preload).href,cli,...argv],{cwd,env,encoding:"utf8",windowsHide:true,maxBuffer:1<<28});
    if(r.error)throw r.error;
    assert.equal(r.status,0,`${name} ${argv.join(" ")} exited ${r.status}: ${r.stderr.slice(0,300)}`);
    return {stdout:r.stdout,stderr:r.stderr};};
  const first=call(["run","--",cmd,...args]);
  const ref=spawnSync(cmd,args,{cwd,env:clean,encoding:"utf8",maxBuffer:1<<28});
  assert.equal(ref.status,0,`reference ${cmd} ${args.join(" ")} exited ${ref.status}`);
  const raw=ref.stdout;
  const missing=s.facts.filter(f=>!first.stdout.includes(f));
  const guided=missing.length?call(["result","grep",id,...missing]):{stdout:"",stderr:""};
  const terms=objectiveTerms(s.objective);
  // The unguided agent decides from the delivery alone: it retrieves when the reply says it is
  // partial (omitted, folded, listed or truncated content, or a retrieval hint).
  const partial=/lines omitted|same shape|same edit|MATCHES TRUNCATED|^more: mana|^lines: mana|full: mana result show|^matches=\d+ files=\d+$/m.test(first.stdout);
  const unguided=partial&&terms.length?call(["result","grep",id,...terms]):{stdout:"",stderr:""};
  const seen=(reply)=>s.facts.filter(f=>first.stdout.includes(f)||reply.stdout.includes(f));
  const outputs=[first,guided,unguided].flatMap(r=>[r.stdout,r.stderr]);
  const leaked=(s.forbidden??[]).filter(x=>outputs.some(o=>o.includes(x)));
  return {replies:{first:first.stdout,guided:guided.stdout,unguided:unguided.stdout},
    row:{rawTokens:tokens(raw),deliveredTokens:tokens(first.stdout),firstRecall:+(1-missing.length/s.facts.length).toFixed(3),
      guided:{calls:missing.length?1:0,tokens:tokens(guided.stdout),cumulativeTokens:tokens(first.stdout)+tokens(guided.stdout),finalRecall:+(seen(guided).length/s.facts.length).toFixed(3)},
      unguided:{terms,partial,calls:partial&&terms.length?1:0,tokens:tokens(unguided.stdout),cumulativeTokens:tokens(first.stdout)+tokens(unguided.stdout),finalRecall:+(seen(unguided).length/s.facts.length).toFixed(3)},
      leaked:leaked.length}};
}
const rows=[],problems=[];
let n=0;
for(const s of scenarios){
  const id="HARDQ"+"ABCDEFGHJK"[n]+"XYZ".slice(0,3-0).slice(0,2)+"2";n++;
  const nat=engine("native",s,id.slice(0,8)),ts=engine("typescript",s,id.slice(0,8));
  for(const k of ["first","guided","unguided"])if(nat.replies[k]!==ts.replies[k])problems.push(s.name+": native and TypeScript "+k+" replies differ");
  if(nat.row.leaked||ts.row.leaked)problems.push(s.name+": secret leaked");
  if(nat.row.guided.finalRecall<1)problems.push(s.name+": facts not recoverable");
  rows.push({scenario:s.name,...nat.row});
}
const sum=(f)=>rows.reduce((a,r)=>a+f(r),0),mean=(f)=>+(sum(f)/rows.length).toFixed(3);
const report={format:"mana.hard-delivery-quality.v2",platform:process.platform,corpus,rows,
  totals:{raw:sum(r=>r.rawTokens),delivered:sum(r=>r.deliveredTokens),firstRecallMean:mean(r=>r.firstRecall),
    guided:{calls:sum(r=>r.guided.calls),tokens:sum(r=>r.guided.tokens),cumulativeTokens:sum(r=>r.guided.cumulativeTokens),finalRecallMean:mean(r=>r.guided.finalRecall)},
    unguided:{calls:sum(r=>r.unguided.calls),tokens:sum(r=>r.unguided.tokens),cumulativeTokens:sum(r=>r.unguided.cumulativeTokens),finalRecallMean:mean(r=>r.unguided.finalRecall)}},problems};
console.log(JSON.stringify(report,null,process.argv.includes("--json")?0:1));
process.exitCode=Number(problems.length>0);
