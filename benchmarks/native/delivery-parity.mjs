/**
 * Contract: native delivery selection (native/src/delivery.rs) against `makeAnchor` and
 * `chooseDelivery` (src/core/context/delivery.ts), including `minimalDelivery` and
 * `ResultStore.holdTargets`.
 *
 * Inputs (seeded), in a temporary result store shared by both implementations:
 *  - results of every family the selection distinguishes: short CLI output (plain `raw`), JSON
 *    arrays and API envelopes (`table`), long logs (`reference`, `pack`, goal anchors), failures
 *    with critical lines missing from the reducer text (supplements), Maven runs with
 *    `structured_reports=none_fresh` and framework frames (`diagnostics`), Git status (protected),
 *    SEARCH/NPM/TYPESCRIPT/ANGULAR (native line expansion), MCP and client captures, timeouts,
 *    signals, unknown exit codes, integrity evidence (facts, structured, uncertain);
 *  - histories: identical reruns (`unchanged`), earlier `full` deliveries repeated in the new text
 *    (`spans`, with pinned targets), other consumers, generations, withdrawn and expired anchors;
 *  - Adaptive books written through `recordEngineCost`, and `MANA_CONTEXT_BUDGET` (valid, hex,
 *    out of range, not a number), `MANA_CONTEXT_MODE` (`minimal`, `reduce`) and
 *    `MANA_ENGINE_FEEDBACK=fixed`.
 *
 * Anchors and deliveries are compared as `JSON.stringify` text. The bounded `reference` preview
 * can legitimately differ when the deflate check of `novelty.rs` lands on the other side of its
 * threshold (see novelty-parity): such cases are recomputed and reported as `compressorFlips`,
 * never silently accepted. `Date.now` is frozen in the oracle. Reducer texts are well-formed
 * UTF-16 (cut by code point): a lone surrogate cannot cross into a Rust string.
 *
 * Usage: node benchmarks/native/delivery-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {deflateSync} from "node:zlib";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: delivery-parity.mjs <mana-launcher>");
for(const k of ["MANA_CONTEXT_ID","CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID","MANA_CONTEXT_BUDGET","MANA_CONTEXT_MODE","MANA_ENGINE_FEEDBACK","MANA_PROFILE_FILE"])delete process.env[k];
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {makeAnchor,chooseDelivery}=await imp("core/context/delivery.js");
const {recordEngineCost,ENGINE_POLICY,engineScope}=await imp("core/context/engine-cost.js");
const {ResultStore}=await imp("core/storage/store.js");
const {countTokens}=await imp("core/metrics/tokenizer.js");
const {excerpt}=await imp("core/context/excerpt.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??400);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const pick=(r,l)=>l[Math.floor(r()*l.length)];
const sha=t=>createHash("sha256").update(t).digest("hex");
const home=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"delivery-parity-"));
const store=new ResultStore(home);
const realNow=Date.now;let clock=1_800_000_000_000;Date.now=()=>clock;
const cwd=path.join(home,"work");fs.mkdirSync(path.join(cwd,".git"),{recursive:true});

const words=["Compiling","module","resolved","dependency","checking","src/app/core","Downloading","artifact","passed","payment","invoice","é","日本","😀"];
const line=(r,i)=>Array.from({length:3+Math.floor(r()*7)},()=>pick(r,words)).join(" ")+" #"+(i??Math.floor(r()*1e4));
const lines=(r,n)=>Array.from({length:n},(_,i)=>line(r,i)).join("\n");
let ids=0;const nextId=()=>{const n=(ids++).toString(36).toUpperCase();return ("R"+"0".repeat(7)+n).slice(-8).replace(/^./,"R");};

/** One command family: streams, reducer text, status, kind, args. */
function family(r){
  const p=r();
  if(p<0.12){const out=lines(r,1+Math.floor(r()*6))+"\n";return {kind:"GENERIC",args:["echo"],stdout:out,stderr:"",status:"PASS",text:out.trim()};}
  if(p<0.24){const rows=Array.from({length:2+Math.floor(r()*30)},(_,i)=>({id:i,name:line(r,i),ok:r()<0.5}));const doc=r()<0.5?rows:{total:rows.length,items:rows,next:null};
    const out=r()<0.5?JSON.stringify(doc):JSON.stringify(doc,null,2)+"\n";return {kind:"GENERIC",args:["api"],stdout:out,stderr:"",status:"PASS",text:"json items="+rows.length+"\n"+[...out].slice(0,300).join("")};}
  if(p<0.42){const out=lines(r,40+Math.floor(r()*400))+"\n";return {kind:"GENERIC",args:["build"],stdout:out,stderr:"",status:"PASS",text:out.split("\n").slice(0,30+Math.floor(r()*60)).join("\n")+"\nsummary lines="+out.split("\n").length};}
  if(p<0.55){const out=lines(r,20)+"\nERROR in src/pay.ts:12 cannot find name\n"+lines(r,10)+"\n";const err=r()<0.5?"FATAL: build failed\n":"";
    return {kind:"GENERIC",args:["tsc"],stdout:out,stderr:err,status:"FAIL",text:"build failed\nERROR in src/pay.ts:12 cannot find name",exitCode:2};}
  if(p<0.65){const out="[INFO] Scanning\n[ERROR] Tests run: 3, Failures: 1\n[ERROR]   PaymentTest.pays:42 expected <1> but was <2>\n\tat org.junit.Assert.fail(Assert.java:89)\n\tat com.acme.PaymentTest.pays(PaymentTest.java:42)\n[ERROR] BUILD FAILURE\n"+lines(r,10)+"\n";
    return {kind:"MAVEN",args:["test"],stdout:out,stderr:"",status:"FAIL",exitCode:1,text:"maven FAIL\nstructured_reports=none_fresh\nreports_total=0\ndiagnostics_total=1",integrity:r()<0.5?{facts:"exit=1 failures=1"}:undefined};}
  if(p<0.72){const out="On branch main\nChanges not staged:\n\tmodified:   src/a.ts\n"+lines(r,Math.floor(r()*30))+"\n";return {kind:"GIT",args:["status"],stdout:out,stderr:"",status:"PASS",text:"branch=main modified=1"};}
  if(p<0.82){const k=pick(r,["SEARCH","NPM","TYPESCRIPT","ANGULAR"]);const out=Array.from({length:5+Math.floor(r()*60)},(_,i)=>"src/f"+i+".ts:"+(i+1)+":"+line(r,i)).join("\n")+"\n";
    return {kind:k,args:["x"],stdout:out,stderr:"",status:"PASS",text:out.split("\n").map(l=>l.replace(/^src\//,"")).join("\n")+"\nmatches="+out.split("\n").length};}
  const out=lines(r,5+Math.floor(r()*80))+"\n";
  return {kind:"GENERIC",args:["misc"],stdout:out,stderr:r()<0.2?"warning: deprecated\n":"",status:pick(r,["PASS","PASS","UNKNOWN","FAIL"]),text:out.split("\n").slice(0,20).join("\n")};
}

async function storeResult(r,session,f,override={}){
  const id=nextId(),paths=store.paths(session,id);
  fs.mkdirSync(paths.directory,{recursive:true});
  fs.writeFileSync(paths.stdout,f.stdout);fs.writeFileSync(paths.stderr,f.stderr);
  const source=override.source??(r()<0.8?"cli":"mcp");
  const result={resultId:id,kind:f.kind,status:f.status,text:f.text,returnedTokenEstimate:await countTokens(f.text),rawTokenEstimate:await countTokens(f.stdout+f.stderr),retrievable:r()<0.95,
    ...(f.integrity?{integrity:f.integrity}:{}),...(r()<0.05?{diagnostics:[{line:1}]}:{})};
  if(r()<0.04)result.integrity={structured:true,facts:"x"};else if(r()<0.03)result.integrity={uncertain:true,facts:"exit=0"};
  fs.writeFileSync(paths.reduced,JSON.stringify(result));
  const execution={sessionId:session,cwd,source,executable:f.args[0],args:f.args,stdoutPath:paths.stdout,stderrPath:paths.stderr,
    exitCode:override.exitCode!==undefined?override.exitCode:(f.exitCode??(f.status==="PASS"?0:r()<0.1?null:1)),signal:r()<0.03?"SIGTERM":null,timedOut:r()<0.03,
    captureOrigin:r()<0.1?"client":"process",consumerId:override.consumerId??"consumer-A"};
  return {id,result,execution,f};
}

const child=spawn(launcher,["internal","delivery"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const out=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await out.next()).value);};
const nov=spawn(launcher,["internal","novelty"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const novOut=createInterface({input:nov.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const askNovelty=async req=>{nov.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await novOut.next()).value);};
const mismatches=[];const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
const stats={cases:0,errors:0,modes:{},compressorFlips:0,anchors:0};

/** Did the bounded preview's deflate check flip between Node's zlib and miniz_oxide? */
async function compressorFlip(text,budget){
  const m=Math.min(640,budget),sample=excerpt(text,m).slice(0,m).split("\n");
  const t=await askNovelty({op:"keep",lines:sample.map(s=>s.toWellFormed())});
  if(t.beforeDeflate===null)return false;
  const ratio=b=>b.length?deflateSync(b,{level:1}).length/b.length:1;
  const nodeGap=Math.abs(ratio(Buffer.from(sample.join("\n")))-ratio(Buffer.from(sample.slice(0,t.beforeDeflate).join("\n"))));
  return (nodeGap>0.15)!==(t.gap>0.15);
}

for(let c=0;c<generated;c++){
  const r=rng(c+9001);stats.cases++;
  clock=1_800_000_000_000+c*7_000;
  const session="S"+(c%5);
  const env={};
  const q=r();
  if(q<0.06)env.MANA_CONTEXT_BUDGET=pick(r,["0x100","63","70000","abc"," 512 ","1e3"]);else if(q<0.3)env.MANA_CONTEXT_BUDGET=String(pick(r,[64,128,256,768,2048]));
  if(r()<0.06)env.MANA_CONTEXT_MODE=pick(r,["minimal","reduce"]);
  if(r()<0.05)env.MANA_ENGINE_FEEDBACK="fixed";
  for(const k of ["MANA_CONTEXT_BUDGET","MANA_CONTEXT_MODE","MANA_ENGINE_FEEDBACK"]){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}
  const consumerId=r()<0.9?"consumer-A":"consumer-B";
  // Earlier deliveries in the history.
  const history=[];const earlier=[];
  for(let k=0;k<Math.floor(r()*5);k++){
    clock-=60_000;
    const f=r()<0.3&&earlier.length?earlier[earlier.length-1].f:family(r);
    const e=await storeResult(r,session,f,{consumerId:r()<0.9?consumerId:"other"});
    const a=await makeAnchor(e.result,e.execution);
    Object.assign(a,{generation:r()<0.9?0:1,mode:r()<0.8?"full":pick(r,["reference","raw"]),textSha:r()<0.95?sha(e.result.text):undefined,presented:r()<0.95?undefined:false});
    if(r()<0.1)a.recalledSha=a.textSha;
    history.unshift(a);earlier.push(e);
  }
  clock=1_800_000_000_000+c*7_000;
  // The new result: fresh, an identical rerun, or a repeat of earlier text.
  let f=family(r);
  if(earlier.length&&r()<0.25)f={...earlier.at(-1).f};
  else if(earlier.length&&r()<0.25){const prev=earlier.at(-1).result.text;f={...f,text:prev.split("\n").slice(0,40).join("\n")+"\n"+f.text};}
  const e=await storeResult(r,session,f,{consumerId});
  const anchorJs=await makeAnchor(e.result,e.execution);
  const anchorRs=(await ask({op:"anchor",result:e.result,execution:e.execution,env,now:clock,processConsumer:"unused"}));
  stats.anchors++;
  if(JSON.stringify({ok:anchorJs})!==JSON.stringify(anchorRs))record({c,kind:"anchor",want:anchorJs,got:anchorRs});
  const anchor={...anchorJs,generation:0};
  if(r()<0.3){ // Adaptive feedback for this group.
    const scope=await engineScope(store,e.result,e.execution);
    if(scope&&!scope.fixed)for(let k=0;k<1+Math.floor(r()*6);k++)await recordEngineCost(store,{project:scope.project,group:scope.group,engine:pick(r,["full","reference","raw","table","spans","pack"]),version:ENGINE_POLICY},"S/R"+k,
      r()<0.7?{raw:Math.floor(r()*4000),delivered:Math.floor(r()*500),envelope:Math.floor(r()*40)}:{recall:Math.floor(r()*300)});
  }
  const goal=pick(r,["","fix payment","latest build","invoice module error"]);
  let want;try{want={ok:await chooseDelivery(e.result,e.execution,anchor,history,goal,store)};}catch(err){want={error:err.message};}
  const got=await ask({op:"choose",result:e.result,execution:e.execution,anchor,history,goal,home,env,now:clock});
  if(want.error){stats.errors++;if(!got.error)record({c,kind:"choose-error",want,got:JSON.stringify(got).slice(0,300)});continue;}
  stats.modes[want.ok.mode]=(stats.modes[want.ok.mode]??0)+1;
  if(JSON.stringify(want)===JSON.stringify(got))continue;
  const involves=["reference","pack"].includes(want.ok.mode)||["reference","pack"].includes(got.ok?.mode);
  if(involves&&await compressorFlip(e.result.text,want.ok.budget)){stats.compressorFlips++;continue;}
  record({c,kind:"choose",env,family:f.kind,want:JSON.stringify(want).slice(0,600),got:JSON.stringify(got).slice(0,600)});
}
child.stdin.end();nov.stdin.end();
await Promise.all([new Promise(r=>child.on("close",r)),new Promise(r=>nov.on("close",r))]);
Date.now=realNow;fs.rmSync(home,{recursive:true,force:true});
const report={format:"mana.delivery-parity.v1",platform:process.platform,...stats,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"delivery parity mismatches");
