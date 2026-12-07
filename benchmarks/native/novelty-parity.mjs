/**
 * Contract: native novelty previews (native/src/novelty.rs) against `keepNovelLines` and
 * `noveltyPreview` (src/core/context/novelty.ts).
 *
 * Inputs: previews cut from fixture outputs at the delivery bounds (64 to 640 UTF-16 units, and
 * longer), seeded synthetic logs — repeated lines with counters, near-duplicates, varied prose,
 * CJK lines (character bigrams), Greek capital sigma (final-sigma lowercase), dotted capital I,
 * astral characters and surrogate pairs cut by the bound, whitespace-only and empty lines.
 *
 * The deflate check is the one part that cannot match byte for byte: Node compresses with its
 * bundled zlib, Rust with miniz_oxide (flate2), both at level 1. The contract therefore:
 *  - requires 0 mismatch on everything before that check (SimHash clusters, coverage knee,
 *    diversity floor): the Rust trace exposes the keep count before deflate, and the JavaScript
 *    keep must be exactly that count or its 1.2× widening;
 *  - recomputes the JavaScript gap `|ratio(full) - ratio(subset)|` with `deflateSync` on the same
 *    subset and requires the JavaScript keep to follow it (oracle self-check);
 *  - reports, without failing, the decisions that flip because the two compressors land on
 *    different sides of the 0.15 threshold, and the largest gap difference observed.
 *
 * Usage: node benchmarks/native/novelty-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {deflateSync} from "node:zlib";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: novelty-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {keepNovelLines,noveltyPreview}=await imp("core/context/novelty.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??800);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const wf=s=>s.toWellFormed();

const vocab=["build","ERROR","Test","passed","failed","Σίσυφος ΟΔΟΣ","İstanbul","日本語のログ","오류 발생","支付失败","😀 ok","résumé","at com.acme.X.run(X.java:12)","   ","","\t","Downloading","module","[INFO]","---"];
function line(r,i){
  const p=r();
  if(p<0.25)return "Downloading artifact "+Math.floor(r()*5)+"/"+i;
  if(p<0.35)return vocab[Math.floor(r()*vocab.length)];
  if(p<0.4)return "日本語"+"漢字かな".slice(0,1+Math.floor(r()*3));
  return Array.from({length:1+Math.floor(r()*8)},()=>vocab[Math.floor(r()*vocab.length)]).join(r()<0.8?" ":"  ");
}
const texts=[];
const fixtures=path.join(root,"benchmarks","fixtures");
for(const name of fs.readdirSync(fixtures).sort()){const f=path.join(fixtures,name,"raw.stdout");if(fs.existsSync(f))texts.push(fs.readFileSync(f,"utf8"));}
for(let c=0;c<generated;c++){
  const r=rng(c+53),n=Math.floor(r()*(r()<0.2?400:60));
  const repeat=r()<0.3;
  texts.push(Array.from({length:n},(_,i)=>repeat&&i>2&&r()<0.7?"Downloading artifact 1/"+i:line(r,i)).join("\n"));
}
const bounds=[64,100,200,320,480,640,2000];

const child=spawn(launcher,["internal","novelty"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const ratio=b=>b.length?deflateSync(b,{level:1}).length/b.length:1;
const mismatches=[];let calls=0,checked=0,flips=0,maxGapDiff=0,sumGapDiff=0,previews=0,previewFlips=0;
const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};

/** Compare one line set. Returns "same", "flip" (deflate-only divergence) or "logic". */
async function compare(list){
  calls++;
  const want=keepNovelLines(list);
  const got=await ask({op:"keep",lines:list.map(wf)});
  if(got.beforeDeflate===null){
    if(got.keep!==want){record({kind:"keep",want,got,lines:list.slice(0,6)});return "logic";}
    return "same";
  }
  checked++;
  const k=got.beforeDeflate,n=list.length,widened=Math.min(n,Math.floor(k*1.2));
  const nodeGap=Math.abs(ratio(Buffer.from(list.join("\n")))-ratio(Buffer.from(list.slice(0,k).join("\n"))));
  maxGapDiff=Math.max(maxGapDiff,Math.abs(nodeGap-got.gap));sumGapDiff+=Math.abs(nodeGap-got.gap);
  const nodeKeep=nodeGap>0.15?widened:k;
  if(want!==nodeKeep){record({kind:"oracle-recompute",want,nodeKeep,k,nodeGap});return "logic";}
  if(got.keep===want)return "same";
  if((nodeGap>0.15)!==(got.gap>0.15)){flips++;return "flip";}
  record({kind:"keep-after-deflate",want,got,lines:list.slice(0,6)});return "logic";
}

for(const text of texts){
  for(const bound of bounds){
    const sample=text.slice(0,bound),list=sample.split("\n");
    const outcome=await compare(list);
    previews++;
    const want=wf(noveltyPreview(text,bound).replace(/[\uD800-\uDBFF]$/,""));
    const got=(await ask({op:"preview",text:wf(text),max:bound})).text;
    if(got!==want){
      if(outcome==="flip")previewFlips++;
      else record({kind:"preview",bound,want:JSON.stringify(want).slice(0,200),got:JSON.stringify(got).slice(0,200)});
    }
  }
  await compare(text.split("\n"));
}
// A surrogate pair cut exactly at the bound, in a preview long enough to keep every line.
for(const text of ["a\n😀😀😀","x".repeat(63)+"😀 tail","日本\n😀"]){
  for(const bound of [2,3,4,64,65]){
    previews++;
    const want=wf(noveltyPreview(text,bound).replace(/[\uD800-\uDBFF]$/,""));
    const got=(await ask({op:"preview",text,max:bound})).text;
    if(got!==want)record({kind:"preview-cut",bound,want,got});
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
const report={format:"mana.novelty-parity.v1",platform:process.platform,lineSets:calls,deflateChecks:checked,deflateFlips:flips,
  maxGapDifference:Number(maxGapDiff.toFixed(4)),meanGapDifference:Number((sumGapDiff/Math.max(1,checked)).toFixed(4)),previews,previewFlips,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"novelty parity mismatches (logic, not deflate)");
