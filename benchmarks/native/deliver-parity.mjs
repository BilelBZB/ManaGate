/**
 * Contract: native `deliver` (native/src/delivery.rs) against `SessionStateStore.deliver`
 * (src/core/state/store.ts) — the step that commits a delivery to the session ledger.
 *
 * Integration, not isolated calls: each case replays a seeded sequence of 2 to 14 commands of
 * mixed families (plain output, JSON, long logs, failures, Maven, Git status, search) in one
 * session, twice — through TypeScript in one Mana home and through Rust in another, with
 * identical streams and the same frozen clock. History therefore builds up naturally: identical
 * reruns become `unchanged`, repeated runs become span pointers, the goal and last-build header
 * appears and disappears, Adaptive feedback accumulates, and the 128-observation window spills
 * into the recall history. Session goals are set between commands through the TypeScript store
 * in both homes.
 *
 * After every delivery: the returned result (as JSON), then `state.json`, the result's
 * `reduced.json` and the workspace `engine-cost.json` are compared byte for byte. Bounded
 * `reference` previews may differ through the deflate check (see novelty-parity); such a case is
 * counted as `compressorFlips` and the sequence stops there, since the histories then diverge.
 *
 * Usage: node benchmarks/native/deliver-parity.mjs <mana-launcher> [--cases=N] [--json]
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
assert.ok(fs.existsSync(launcher),"usage: deliver-parity.mjs <mana-launcher>");
for(const k of ["MANA_CONTEXT_ID","CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID","MANA_CONTEXT_BUDGET","MANA_CONTEXT_MODE","MANA_ENGINE_FEEDBACK","MANA_PROFILE_FILE"])delete process.env[k];
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {SessionStateStore}=await imp("core/state/store.js");
const {ResultStore}=await imp("core/storage/store.js");
const {countTokens}=await imp("core/metrics/tokenizer.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??60);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const pick=(r,l)=>l[Math.floor(r()*l.length)];
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"deliver-parity-"));
const realNow=Date.now;let clock=1_800_000_000_000;Date.now=()=>clock;
const cwd=path.join(work,"repo");fs.mkdirSync(path.join(cwd,".git"),{recursive:true});

const words=["Compiling","module","resolved","dependency","checking","src/app/core","Downloading","artifact","passed","payment","invoice","é","日本","😀"];
const line=(r,i)=>Array.from({length:3+Math.floor(r()*7)},()=>pick(r,words)).join(" ")+" #"+i;
const lines=(r,n)=>Array.from({length:n},(_,i)=>line(r,i)).join("\n");
function family(r){
  const p=r();
  if(p<0.15){const out=lines(r,1+Math.floor(r()*6))+"\n";return {kind:"GENERIC",args:["echo"],stdout:out,stderr:"",status:"PASS",text:out.trim()};}
  if(p<0.27){const rows=Array.from({length:2+Math.floor(r()*20)},(_,i)=>({id:i,name:line(r,i)}));const out=JSON.stringify(rows,null,2)+"\n";
    return {kind:"GENERIC",args:["api"],stdout:out,stderr:"",status:"PASS",text:"json items="+rows.length+"\n"+[...out].slice(0,300).join("")};}
  if(p<0.5){const out=lines(r,40+Math.floor(r()*300))+"\n";return {kind:"GENERIC",args:["build"],stdout:out,stderr:"",status:"PASS",text:out.split("\n").slice(0,50).join("\n")+"\nsummary"};}
  if(p<0.62){const out=lines(r,15)+"\nERROR in src/pay.ts:12 cannot find name\n";return {kind:"GENERIC",args:["tsc"],stdout:out,stderr:"",status:"FAIL",exitCode:2,text:"build failed"};}
  if(p<0.72)return {kind:"MAVEN",args:["test"],stdout:"[ERROR] Tests run: 3, Failures: 1\n[ERROR]   PaymentTest.pays:42 expected\n\tat org.junit.Assert.fail(Assert.java:89)\n",stderr:"",status:r()<0.5?"FAIL":"PASS",exitCode:1,text:"maven\nstructured_reports=none_fresh\nreports_total=0"};
  if(p<0.8){const out="On branch main\n\tmodified:   src/a.ts\n";return {kind:"GIT",args:["status"],stdout:out,stderr:"",status:"PASS",text:"branch=main modified=1"};}
  const out=Array.from({length:5+Math.floor(r()*40)},(_,i)=>"src/f"+i+".ts:"+(i+1)+":"+line(r,i)).join("\n")+"\n";
  return {kind:"SEARCH",args:["rg"],stdout:out,stderr:"",status:"PASS",text:out+"matches"};
}

const child=spawn(launcher,["internal","delivery"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const out=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await out.next()).value);};
const mismatches=[];const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
const stats={sequences:0,deliveries:0,modes:{},headers:0,compressorFlips:0};
const read=f=>fs.existsSync(f)?fs.readFileSync(f,"utf8"):null;
const engineFiles=home=>{const d=path.join(home,"workspaces");return fs.existsSync(d)?fs.readdirSync(d).sort().map(p=>read(path.join(d,p,"engine-cost.json"))).join("\n--\n"):"";};

for(let c=0;c<generated;c++){
  const r=rng(c+4242);stats.sequences++;
  const homes={js:path.join(work,"js"+c),rs:path.join(work,"rs"+c)};
  const session="S"+c;
  const env={};if(r()<0.3)env.MANA_CONTEXT_BUDGET=String(pick(r,[64,256,512,2048]));
  for(const k of ["MANA_CONTEXT_BUDGET"]){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}
  const stateJs=new SessionStateStore(homes.js),storeJs=new ResultStore(homes.js),stateGoal=new SessionStateStore(homes.rs);
  let previous;
  const steps=c===0?140:2+Math.floor(r()*13); // the first sequence overflows the 128-observation window
  for(let s=0;s<steps;s++){
    clock+=c===0?Math.floor(r()*5_000):Math.floor(r()*120_000);
    if(r()<0.15){const goal=r()<0.8?pick(r,["fix payment","latest build","invoice module"]):undefined;await stateJs.setGoal(session,goal);await stateGoal.setGoal(session,goal);}
    const f=previous&&r()<0.3?previous:family(r);previous=f;
    const id=("R"+(c*100+s).toString(36).toUpperCase().padStart(7,"0")).slice(-8);
    const base={resultId:id,sessionId:session,kind:f.kind,status:f.status,text:f.text,returnedTokenEstimate:await countTokens(f.text),rawTokenEstimate:await countTokens(f.stdout+f.stderr),retrievable:true,lossy:r()<0.2};
    const make=home=>{
      const dir=path.join(home,"sessions",session,"results",id);fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,"stdout.log"),f.stdout);fs.writeFileSync(path.join(dir,"stderr.log"),f.stderr);
      return {sessionId:session,cwd,source:r()<0.8?"cli":"mcp",executable:f.args[0],args:f.args,stdoutPath:path.join(dir,"stdout.log"),stderrPath:path.join(dir,"stderr.log"),
        exitCode:f.exitCode??0,signal:null,timedOut:false,captureOrigin:"process",consumerId:"consumer-A",finishedAt:new Date(clock).toISOString()};
    };
    const seed=r();const execJs=make(homes.js);const rr=rng(Math.floor(seed*1e9));
    const execRs={...execJs,stdoutPath:path.join(homes.rs,"sessions",session,"results",id,"stdout.log"),stderrPath:path.join(homes.rs,"sessions",session,"results",id,"stderr.log")};
    fs.mkdirSync(path.dirname(execRs.stdoutPath),{recursive:true});fs.writeFileSync(execRs.stdoutPath,f.stdout);fs.writeFileSync(execRs.stderrPath,f.stderr);
    void rr;
    let want;try{want={ok:await stateJs.deliver(base,execJs,storeJs)};}catch(e){want={error:e.message};}
    const got=await ask({op:"deliver",home:homes.rs,result:base,execution:execRs,env,now:clock,processConsumer:"unused"});
    stats.deliveries++;
    if(want.error||got.error){if(!(want.error&&got.error))record({c,s,kind:"deliver-error",want,got:JSON.stringify(got).slice(0,300)});break;}
    stats.modes[want.ok.delivery.mode]=(stats.modes[want.ok.delivery.mode]??0)+1;
    if(want.ok.delivery.headerTokens)stats.headers++;
    const files=home=>[read(path.join(home,"sessions",session,"state.json")),read(path.join(home,"sessions",session,"results",id,"reduced.json")),engineFiles(home)];
    const [a,b]=[files(homes.js),files(homes.rs)];
    const same=JSON.stringify(want)===JSON.stringify(got)&&a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2];
    if(!same){
      if([want.ok.delivery.mode,got.ok?.delivery?.mode].some(m=>m==="reference"||m==="pack")&&JSON.stringify(want.ok.delivery.mode)!==JSON.stringify(got.ok?.delivery?.mode)){stats.compressorFlips++;break;}
      const which=JSON.stringify(want)!==JSON.stringify(got)?"result":a[0]!==b[0]?"state.json":a[1]!==b[1]?"reduced.json":"engine-cost.json";
      const [x,y]=which==="result"?[JSON.stringify(want),JSON.stringify(got)]:which==="state.json"?[a[0],b[0]]:which==="reduced.json"?[a[1],b[1]]:[a[2],b[2]];
      let k=0;while(k<x.length&&x[k]===y?.[k])k++;
      record({c,s,kind:which,family:f.kind,at:k,want:String(x).slice(Math.max(0,k-150),k+250),got:String(y).slice(Math.max(0,k-150),k+250)});
      break;
    }
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
Date.now=realNow;fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.deliver-parity.v1",platform:process.platform,...stats,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"deliver parity mismatches");
