/**
 * Parity contract: native span deduplication (native/src/span_dedup.rs) against the TypeScript
 * module (src/core/context/span-dedup.ts) it mirrors.
 *
 * Cases: the pinned Headroom fixture (tests/fixtures/span-dedup), the same blocks with protection
 * and option variations, and a seeded generator of grep-like corpora (shifted line numbers, holes,
 * trivial lines, quotes, control characters, astral and BOM characters, CRLF, very large numbers).
 * Every response must match TypeScript exactly: rewritten blocks, stats and fold coordinates.
 *
 * Usage: node benchmarks/native/span-dedup-parity.mjs <mana-launcher> [--cases=N] [--json]
 * Local only: one launcher process, no file written, no command executed by the launcher.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {dedupBlocks} from "../../dist/core/context/span-dedup.js";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: span-dedup-parity.mjs <mana-launcher>");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??400);

/** Deterministic PRNG so a failure reproduces from its case number. */
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);

const cases=[];
const fixture=path.join(root,"tests","fixtures","span-dedup");
const headroom=[1,2,3,4,5,6].map(n=>fs.readFileSync(path.join(fixture,"b"+n+".txt"),"utf8"));
const labels=headroom.map((_,i)=>"result B"+(i+1));
cases.push({name:"headroom fixture",blocks:headroom.map((text,i)=>({text,label:labels[i]}))});
cases.push({name:"headroom, first protected",blocks:headroom.map((text,i)=>({text,label:labels[i],protected:i===0}))});
cases.push({name:"headroom, all protected but last",blocks:headroom.map((text,i)=>({text,label:labels[i],protected:i<5}))});
cases.push({name:"headroom, minLines 2 minChars 10",blocks:headroom.map((text,i)=>({text,label:labels[i]})),minLines:2,minChars:10});
cases.push({name:"headroom, minLines 6",blocks:headroom.map((text,i)=>({text,label:labels[i]})),minLines:6});

const words=["alpha","beta","gamma","delta","return","pass","});","...","it's","say \"hi\"","tab\there","ctrl\u0001x","é","😀","﻿","　","\u0085",
  "public void run()","import java.util.List;","SELECT * FROM t","  ","","x"];
for(let n=0;n<generated;n++){
  const r=rng(n+1),pick=a=>a[Math.floor(r()*a.length)];
  const base=Array.from({length:3+Math.floor(r()*25)},()=>Array.from({length:1+Math.floor(r()*5)},()=>pick(words)).join(" "));
  const blocks=[];
  const count=2+Math.floor(r()*4);
  for(let b=0;b<count;b++){
    const shift=Math.floor(r()*3)===0?0:Math.floor(r()*200)-50;
    const numbered=r()<0.6,sep=r()<0.8?":":"\t";
    const big=r()<0.05?9007199254740000:0;
    const start=Math.floor(r()*base.length),len=1+Math.floor(r()*(base.length-start));
    const lines=base.slice(start,start+len).map((line,i)=>{
      let out=numbered?String(big+Math.max(1,10+start+i+shift))+sep+line:line;
      if(r()<0.05)out=pick(words);            // a hole that breaks the run
      if(r()<0.03)out+="\r";                   // CRLF leftovers
      return out;
    });
    if(r()<0.3)lines.unshift("header "+b);
    blocks.push({text:lines.join("\n"),label:"result "+String.fromCharCode(65+b)+n,protected:r()<0.15});
  }
  cases.push({name:"generated #"+n,blocks,...(r()<0.3?{minLines:2+Math.floor(r()*3),minChars:Math.floor(r()*80)}:{})});
}

const child=spawn(launcher,["internal","span-dedup"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
let folds=0,mismatches=[];
const started=performance.now();
for(const c of cases){
  const expectedFolds=[];
  const expected=dedupBlocks(c.blocks,{minLines:c.minLines,minChars:c.minChars,onFold:f=>expectedFolds.push(f)});
  child.stdin.write(JSON.stringify(c)+"\n");
  const line=await lines.next();
  if(line.done)throw Error("launcher stopped at "+c.name);
  const got=JSON.parse(line.value);
  const want={blocks:expected.blocks,stats:expected.stats,folds:expectedFolds.map(({block,source,marker,length,delta})=>({block,source,marker,length,delta}))};
  try{assert.deepEqual(got,want);}catch(e){mismatches.push({name:c.name,message:String(e.message).slice(0,600)});}
  folds+=expected.stats.spansFolded;
}
child.stdin.end();
await new Promise(r=>child.on("close",r));
const report={format:"mana.span-dedup-parity.v1",platform:process.platform,cases:cases.length,folds,mismatches:mismatches.length,
  elapsedMs:+(performance.now()-started).toFixed(1)};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,3))console.error(m.name+"\n"+m.message);
assert.equal(mismatches.length,0,"span dedup parity mismatches");
assert.ok(folds>0,"the corpus must exercise folds");
