/**
 * Contract: native span pointers and receipts (native/src/span_contract.rs) against
 * `foldDeliveredSpans`, `expandSpanBody` and `targetsStillPresented`
 * (src/core/context/span-contract.ts).
 *
 * Inputs (seeded), in a temporary result store:
 *  - up to 10 earlier observations per case, stored as reduced results and recorded in the anchor
 *    history with `full`, `reference` or no mode, matching or stale `textSha`, missing files;
 *  - a new observation that repeats runs of them, unchanged or with line numbers shifted
 *    (`grep -n` style `12:` and `12<TAB>` prefixes), with or without diagnostics (moved
 *    diagnostics and long diagnostic lines must be refused), interleaved with new lines;
 *  - anchors with or without consumer and generation, and the 8-target corpus limit;
 *  - every receipt expanded in its own context, then with a wrong session, consumer, generation,
 *    an expired clock, an edited body, an edited target, and tampered segments (marker out of
 *    order or past the end, unsafe or fractional numbers, wrong delta, missing deadline);
 *  - `targetsStillPresented` on histories where a target was withdrawn, re-delivered in another
 *    mode, changed, or belongs to another consumer or generation, before and after expiry.
 *
 * Outputs are compared as `JSON.stringify` text. `Date.now` is frozen in the oracle.
 *
 * Usage: node benchmarks/native/span-contract-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: span-contract-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {foldDeliveredSpans,expandSpanBody,targetsStillPresented}=await imp("core/context/span-contract.js");
const {ResultStore}=await imp("core/storage/store.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??500);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const pick=(r,l)=>l[Math.floor(r()*l.length)];
const sha=t=>createHash("sha256").update(t).digest("hex");
const home=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"span-contract-parity-"));
const store=new ResultStore(home);
const realNow=Date.now;let clock=1_800_000_000_000;Date.now=()=>clock;

const words=["Compiling","module","resolved","dependency","checking","src/app/core","Downloading","artifact","passed","é","日本","😀"];
const diag=["ERROR in src/a.ts: cannot find name","[ERROR] Failed to execute goal","error[E0308]: mismatched types","FAILED tests/x.test.ts > case","ERROR "+"x".repeat(250)];
function line(r,i,numbered){
  const body=Array.from({length:3+Math.floor(r()*6)},()=>pick(r,words)).join(" ")+" #"+Math.floor(r()*1e4);
  return numbered?(i+1)+(r()<0.8?":":"\t")+body:body;
}
function observation(r){
  const numbered=r()<0.5,n=6+Math.floor(r()*40);
  return Array.from({length:n},(_,i)=>r()<0.08?pick(r,diag):line(r,i,numbered)).join("\n");
}
function repeatOf(r,earlier){
  const out=[];
  for(let k=0;k<1+Math.floor(r()*4);k++){
    const src=pick(r,earlier).split("\n"),start=Math.floor(r()*src.length),len=Math.min(src.length-start,3+Math.floor(r()*10));
    const shift=r()<0.3?Math.floor(r()*20)-5:0;
    for(const l of src.slice(start,start+len))out.push(shift?l.replace(/^[1-9]\d{0,17}(?=[:\t])/,m=>String(Number(m)+shift)):l);
    for(let j=0;j<Math.floor(r()*4);j++)out.push(line(r,j,false));
  }
  if(r()<0.1)out.push(pick(r,diag));
  return out.join("\n");
}

const child=spawn(launcher,["internal","span-contract"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const mismatches=[];const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
const stats={cases:0,folded:0,segments:0,shifted:0,expansions:0,expanded:0,presence:0,presentOk:0};

for(let c=0;c<generated;c++){
  const r=rng(c+3001);stats.cases++;
  clock=1_800_000_000_000+c*1000;
  const session="S"+(c%7),consumer=r()<0.85?"claude:"+(c%3):undefined,generation=r()<0.8?c%2:undefined;
  const earlierCount=1+Math.floor(r()*10),earlier=[],history=[];
  for(let k=0;k<earlierCount;k++){
    const id="R"+c+"x"+k,text=observation(r);earlier.push(text);
    const paths=store.paths(session,id);
    if(r()<0.93){fs.mkdirSync(paths.directory,{recursive:true});fs.writeFileSync(paths.reduced,JSON.stringify({resultId:id,text:r()<0.03?"":text}));}
    const mode=r()<0.85?"full":pick(r,["reference","delta",undefined]);
    const anchor={id,scope:"cli",raw:"r",semantic:"s",at:clock-k*60_000,consumer,generation,presented:r()<0.95?undefined:false,mode,textSha:r()<0.95?sha(text):(r()<0.5?undefined:"0".repeat(64))};
    history.unshift(anchor);
  }
  const text=r()<0.15?observation(r):repeatOf(r,earlier);
  const anchor={id:"R"+c+"new",scope:"cli",raw:"r",semantic:"s",at:clock,consumer,generation,mode:"full",textSha:sha(text)};
  const want=await foldDeliveredSpans(text,anchor,history,session,store);
  const got=(await ask({op:"fold",text,anchor,history,session,home,now:clock})).result;
  if(JSON.stringify(want??null)!==JSON.stringify(got)){record({c,kind:"fold",want:JSON.stringify(want??null).slice(0,500),got:JSON.stringify(got).slice(0,500)});continue;}
  if(!want)continue;
  stats.folded++;stats.segments+=want.contract.segments.length;stats.shifted+=want.contract.segments.filter(s=>s.delta).length;
  const contract=want.contract,body=want.text.slice(0,want.text.indexOf("\nrecall: "));
  const targets=Object.fromEntries(contract.dependencies.map(d=>[d.id,earlier[Number(d.id.split("x")[1])]]));
  const ctx={session,consumer:contract.consumer,generation:contract.generation,now:clock};
  const clone=()=>JSON.parse(JSON.stringify(contract));
  const variants=[
    [contract,body,targets,ctx],
    [contract,body,targets,{...ctx,session:"other"}],[contract,body,targets,{...ctx,consumer:"x"}],
    [contract,body,targets,{...ctx,generation:(ctx.generation??0)+1}],[contract,body,targets,{...ctx,now:contract.expiresAt}],
    [contract,body+"\n",targets,ctx],
    [contract,body,Object.fromEntries(Object.entries(targets).map(([k,v])=>[k,v+" "])),ctx],
    [(()=>{const x=clone();x.segments[0].marker=1e6;return x;})(),body,targets,ctx],
    [(()=>{const x=clone();x.segments[0].source=-1;return x;})(),body,targets,ctx],
    [(()=>{const x=clone();x.segments[0].delta=x.segments[0].delta+1;return x;})(),body,targets,ctx],
    [(()=>{const x=clone();x.segments[0].length=1.5;return x;})(),body,targets,ctx],
    [(()=>{const x=clone();x.segments.reverse();return x;})(),body,targets,ctx],
    [(()=>{const x=clone();delete x.expiresAt;return x;})(),body,targets,{...ctx,now:clock*10}],
    [(()=>{const x=clone();x.version="mana.span.v0";return x;})(),body,targets,ctx],
  ];
  for(const v of variants){
    stats.expansions++;
    const [ct,bd,tg,cx]=v;
    const w=expandSpanBody(ct,bd,new Map(Object.entries(tg)),cx)??null,g=(await ask({op:"expand",contract:ct,body:bd,targets:tg,context:cx})).text;
    if(w!==null)stats.expanded++;
    if(w!==g)record({c,kind:"expand",variant:variants.indexOf(v),want:String(w).slice(0,200),got:String(g).slice(0,200)});
  }
  const withAnchor=[...history,anchor];
  const histories=[withAnchor,withAnchor.map(a=>({...a,presented:false})),withAnchor.map(a=>({...a,mode:"reference"})),
    withAnchor.map(a=>({...a,textSha:"1".repeat(64)})),withAnchor.map(a=>({...a,consumer:"other"})),withAnchor.map(a=>({...a,generation:7}))];
  for(const h of histories)for(const now of [clock,contract.expiresAt]){
    stats.presence++;clock=now;
    const w=targetsStillPresented(contract,h,anchor),g=(await ask({op:"presented",contract,history:h,anchor,now})).ok;
    if(w)stats.presentOk++;
    if(w!==g)record({c,kind:"presented",want:w,got:g});
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
Date.now=realNow;fs.rmSync(home,{recursive:true,force:true});
const report={format:"mana.span-contract-parity.v1",platform:process.platform,...stats,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"span contract parity mismatches");
