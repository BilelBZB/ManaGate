/**
 * Contract: native evidence identity and RAW deltas (native/src/raw_delta.rs) against
 * `evidenceHash`, `bufferHash`, `makeRawDelta`, `restoreRawDelta` (src/core/context/raw-delta.ts)
 * and `lineAnchors` (line-anchors.ts).
 *
 * Inputs: seeded stream pairs — edited, inserted, deleted and moved lines, changes dispersed over
 * hundreds of lines (multi-splice deltas and the fallback past 64 operations), bytes moved between
 * stdout and stderr, CRLF, multibyte and astral text, invalid UTF-8 (lone continuation bytes,
 * truncated sequences, 0xFF) placed at change boundaries, inventories past 16 384 lines, identical
 * and empty streams. Every delta is restored on its base and on a wrong base, then corrupted
 * (version, digests, coordinates, removal past the end, overlapping or unsorted operations, more
 * than 64 operations, wrong types, oversized insertion).
 *
 * Deltas are compared as `JSON.stringify` text; restoration on the restored bytes or on failure.
 *
 * Usage: node benchmarks/native/raw-delta-parity.mjs <mana-launcher> [--cases=N] [--json]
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
assert.ok(fs.existsSync(launcher),"usage: raw-delta-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {evidenceHash,bufferHash,makeRawDelta,restoreRawDelta}=await imp("core/context/raw-delta.js");
const {lineAnchors}=await imp("core/context/line-anchors.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??400);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"raw-delta-parity-"));

const words=["INFO","ERROR","build","é","日本","😀","test","[WARN]","at x.y(Z.java:1)","ok","  ","\t"];
const odd=[Buffer.from([0x80]),Buffer.from([0xe2,0x82]),Buffer.from([0xff]),Buffer.from([0xf0,0x9f]),Buffer.from("\r")];
function lineOf(r,i){
  const parts=Array.from({length:1+Math.floor(r()*6)},()=>words[Math.floor(r()*words.length)]);
  if(r()<0.5)parts.push(String(r()<0.5?i:Math.floor(r()*50)));
  let b=Buffer.from(parts.join(" ")+(r()<0.1?"\r\n":"\n"));
  if(r()<0.04)b=Buffer.concat([b.subarray(0,Math.floor(r()*b.length)),odd[Math.floor(r()*odd.length)],b.subarray(Math.floor(r()*b.length))]);
  return b;
}
function stream(r,n){return Array.from({length:n},(_,i)=>lineOf(r,i));}
function mutate(r,lines){
  const out=[...lines];
  const edits=r()<0.3?Math.floor(r()*200):1+Math.floor(r()*4);
  for(let k=0;k<edits&&out.length;k++){
    const i=Math.floor(r()*out.length),p=r();
    if(p<0.5)out[i]=lineOf(r,i+1000);
    else if(p<0.7)out.splice(i,0,...stream(r,1+Math.floor(r()*5)));
    else if(p<0.85)out.splice(i,1+Math.floor(r()*3));
    else out[i]=Buffer.concat([out[i],odd[Math.floor(r()*odd.length)]]);
  }
  return out;
}
const pairs=[];
for(let c=0;c<generated;c++){
  const r=rng(c+31);
  const n=r()<0.05?16390:Math.floor(r()*(r()<0.3?1500:120));
  const ao=stream(r,n),ae=r()<0.3?stream(r,Math.floor(r()*30)):[];
  let bo=r()<0.1?ao:mutate(r,ao),be=r()<0.5?ae:mutate(r,ae);
  if(r()<0.05){be=[...bo.slice(-3),...be];bo=bo.slice(0,-3);} // move bytes between streams
  const cut=x=>{const b=Buffer.concat(x);return r()<0.2?b.subarray(0,Math.max(0,b.length-1)):b;};
  pairs.push({a:{stdout:cut(ao),stderr:cut(ae)},b:{stdout:cut(bo),stderr:cut(be)}});
}
pairs.push({a:{stdout:Buffer.alloc(0),stderr:Buffer.alloc(0)},b:{stdout:Buffer.alloc(0),stderr:Buffer.alloc(0)}});
pairs.push({a:{stdout:Buffer.from("x"),stderr:Buffer.alloc(0)},b:{stdout:Buffer.alloc(0),stderr:Buffer.from("x")}});

function corrupt(r,text){
  const d=JSON.parse(text);
  const ops=s=>d.version===2?d[s]:(d[s]?[d[s]]:undefined);
  const name=d.stdout?"stdout":"stderr",list=ops(name);
  const muts=[
    ()=>{d.version=3;},()=>{d.version="1";},()=>{d.base=d.base.replace(/^./,c=>c==="0"?"1":"0");},()=>{d.target="0".repeat(64);},
    ()=>{if(list?.[0])list[0].at=-1;},()=>{if(list?.[0])list[0].at=1.5;},()=>{if(list?.[0])list[0].remove=1e9;},
    ()=>{if(list?.[0])list[0].insert=7;},()=>{if(list?.[0])list[0].insert+="x";},()=>{if(list?.[0])list[0].at=2**53;},
    ()=>{if(d.version===2&&list?.length>1)list.reverse();},()=>{if(d.version===2&&list)d[name]=Array.from({length:65},()=>list[0]);},
    ()=>{if(d.version===2)d[name]={at:0,remove:0,insert:""};else d[name]=[d[name]];},()=>{d[name]=null;},()=>{d[name]=0;},
    ()=>{if(list?.[0])list[0].insert="é".repeat(1100000);},()=>{if(d.version===2&&list)list.push(null);},()=>{if(list?.[0])delete list[0].remove;},
  ];
  muts[Math.floor(r()*muts.length)]();
  return JSON.stringify(d);
}

const child=spawn(launcher,["internal","raw-delta"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const hex=s=>({stdout:s.stdout.toString("hex"),stderr:s.stderr.toString("hex")});
const restoreJs=(base,text)=>{try{const s=restoreRawDelta(base,JSON.parse(text));return {ok:hex(s)};}catch{return {error:true};}};
const mismatches=[];let v1=0,v2=0,restores=0,restoredOk=0,anchors=0;
const record=(m)=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
for(const [i,{a,b}] of pairs.entries()){
  const want=JSON.stringify(makeRawDelta(a,b));
  const got=(await ask({op:"make",a:hex(a),b:hex(b)})).delta;
  if(want!==got){record({i,kind:"make",want:want.slice(0,400),got:String(got).slice(0,400)});continue;}
  JSON.parse(want).version===2?v2++:v1++;
  const r=rng(i+7);
  for(const [base,text] of [[a,want],[b,want],[a,corrupt(r,want)],[a,corrupt(r,want)],[a,corrupt(r,want)]]){
    restores++;
    const w=restoreJs(base,text),g=await ask({op:"restore",base:hex(base),delta:text});
    if(w.ok)restoredOk++;
    if(("ok" in w)!==("ok" in g)||JSON.stringify(w.ok)!==JSON.stringify(g.ok))record({i,kind:"restore",delta:text.slice(0,300),want:JSON.stringify(w).slice(0,200),got:JSON.stringify(g).slice(0,200)});
  }
  if(i%4===0){
    anchors++;
    const w=lineAnchors(a.stdout,b.stdout).map(x=>[x.a,x.b,x.length]),g=(await ask({op:"anchors",a:a.stdout.toString("hex"),b:b.stdout.toString("hex")})).anchors;
    try{assert.deepEqual(g,w);}catch{record({i,kind:"anchors",want:JSON.stringify(w).slice(0,200),got:JSON.stringify(g).slice(0,200)});}
  }
  if(i%10===0){
    const paths={stdout:path.join(work,i+".o"),stderr:path.join(work,i+".e")};
    fs.writeFileSync(paths.stdout,b.stdout);fs.writeFileSync(paths.stderr,b.stderr);
    const w=await evidenceHash(paths),g=(await ask({op:"evidence",...paths})).hash;
    if(w!==g||w!==bufferHash(b))record({i,kind:"evidence",want:w,got:g});
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.raw-delta-parity.v1",platform:process.platform,pairs:pairs.length,singleSplice:v1,multiSplice:v2,restores,restoredOk,anchorSets:anchors,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"raw delta parity mismatches");
