/**
 * Contract: native session ledger operations (native/src/session_state.rs) against
 * `SessionStateStore` (src/core/state/store.ts).
 *
 * Each scenario seeds two identical Mana homes, then applies the same operation sequence through
 * TypeScript (home A) and through `mana internal state` (home B). After every operation the two
 * `state.json` files must be byte-identical and `renderHeader` must return the same text. When
 * Rust refuses an operation (shape TypeScript handles unpredictably), the case counts as
 * delegated: TypeScript's ledger is copied to home B and the sequence continues.
 *
 * Usage: node benchmarks/native/session-state-parity.mjs <mana-launcher> [--scenarios=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: session-state-parity.mjs <mana-launcher>");
const {SessionStateStore}=await import(new URL("file://"+path.join(root,"dist","core","state","store.js").split(path.sep).join("/")).href);
const scenarios=Number(/^--scenarios=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--scenarios="))??"")?.[1]??150);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"state-parity-"));

const now=Date.now(),H=3600_000;
const anchor=(id,at,gen,extra={})=>({id,mode:"spans",at,consumer:"c1",generation:gen,presented:true,textSha:"x".repeat(8),...extra});
const seeds=[
  null, // no ledger: emptyState
  {sessionId:"S",changedFiles:[],revision:0,emission:{sinceFull:0}},
  {sessionId:"S",goal:"ship 1.0",generation:2,presentations:{"10":{a:1},"2":{b:2},"x":{c:3}},hookCounts:{"claude.short-output":4},
    observations:[anchor("r1",now-10*H,2),anchor("r2",now+H,2),anchor("r3",now,1)],changedFiles:["a.ts"],
    lastBuild:{status:"PASS",resultId:"R9",updatedAt:"2026-12-01T00:00:00.000Z"},revision:7,emission:{lastHash:"h",sinceFull:3}},
  {sessionId:"S",generation:1,recallHistory:{generation:1,older:[anchor("o1",now+H,1),anchor("o2",now-H,1)],unknownUntil:now+2*H},
    observations:[anchor("r1",now,1)],deliveredState:"sig",revision:1.5,ratio:0.30000000000000004,changedFiles:[],emission:{sinceFull:9}},
  {goal:"  padded goal token=sk-live-1234567890abcdef  ",changedFiles:"oops",revision:"3",emission:null,extra:{"1":1,"0":0}},
  {sessionId:"S",observations:Array.from({length:130},(_,i)=>anchor("a"+i,now-i*1000,0)),changedFiles:[],revision:0,emission:{sinceFull:0}},
];
const ops=r=>{const k=r();
  if(k<0.25)return ["count-hook",["claude.short-output","claude.nonempty-stderr","x.y"][Math.floor(r()*3)]];
  if(k<0.4)return ["set-goal",r()<0.2?undefined:["new goal","ship 1.0","  ","é 😀 goal","password=hunter2 deploy"][Math.floor(r()*5)]];
  if(k<0.55)return ["record-build",r()<0.5?"PASS":"FAIL","R"+Math.floor(r()*99)];
  if(k<0.65)return ["forget"];
  if(k<0.8)return ["not-presented",["r1","r2","o1","a3","zz"][Math.floor(r()*5)]];
  return ["header",[10,1,0,3][Math.floor(r()*4)]];
};
const ledger=home=>path.join(home,"sessions","S","state.json");
const read=f=>fs.existsSync(f)?fs.readFileSync(f,"utf8"):null;
let compared=0,delegated=0;const mismatches=[];
for(let n=0;n<scenarios;n++){
  const r=rng(n+7),seed=seeds[n%seeds.length];
  const homes=[path.join(work,n+"-ts"),path.join(work,n+"-rs")];
  for(const h of homes){fs.mkdirSync(path.join(h,"sessions","S"),{recursive:true});if(seed)fs.writeFileSync(ledger(h),JSON.stringify(seed,null,2)+"\n");}
  const store=new SessionStateStore(homes[0]);
  for(let step=0;step<8;step++){
    const [op,a,b]=ops(r);
    let tsHeader,tsError;
    try{
      if(op==="count-hook")await store.countHook("S",a);
      else if(op==="set-goal")await store.setGoal("S",a);
      else if(op==="record-build")await store.recordResult({kind:"MAVEN",status:a,resultId:b,sessionId:"S"});
      else if(op==="forget")await store.forgetPresentations("S");
      else if(op==="not-presented")await store.markNotPresented("S",a);
      else tsHeader=await store.renderHeader("S",a);
    }catch(e){tsError=String(e.message);}
    const tsText=read(ledger(homes[0]));
    let args=[homes[1],"S",op];
    if(op==="count-hook")args.push(a);
    else if(op==="set-goal"&&a!==undefined)args.push(a);
    else if(op==="record-build")args.push(a,b,JSON.parse(tsText??"{}").lastBuild?.updatedAt??"");
    else if(op==="not-presented")args.push(a,String(Date.now()));
    else if(op==="header")args.push(String(a));
    const rs=spawnSync(launcher,["internal","state",...args],{encoding:"utf8",windowsHide:true});
    if(rs.status!==0){
      delegated++;
      if(tsText===null)fs.rmSync(ledger(homes[1]),{force:true});else fs.writeFileSync(ledger(homes[1]),tsText);
      continue;
    }
    compared++;
    const rsText=read(ledger(homes[1]));
    if(tsError)mismatches.push({n,step,op,why:"TypeScript threw "+tsError+" but Rust succeeded"});
    else if(rsText!==tsText)mismatches.push({n,step,op,a,ts:tsText?.slice(0,300),rs:rsText?.slice(0,300)});
    else if(op==="header"&&rs.stdout!==tsHeader+"\n")mismatches.push({n,step,op,ts:tsHeader,rs:rs.stdout});
    if(mismatches.length)break;
  }
  if(mismatches.length)break;
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.session-state-parity.v1",platform:process.platform,scenarios,compared,delegated,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,3))console.error(JSON.stringify(m,null,1).slice(0,1500));
assert.equal(mismatches.length,0,"session ledger parity mismatches");
assert.ok(compared>delegated,"most operations must be handled natively");
