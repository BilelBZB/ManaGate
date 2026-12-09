/**
 * Exact native/TypeScript parity for the independent redundant-suffix preview.
 * Each retained prefix must cover every distinct bounded line, without case folding.
 * Historical compression-based traces are no longer used.
 * Usage: node benchmarks/native/novelty-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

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
const mismatches=[];let calls=0,previews=0;
const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
async function compare(list){
  calls++;
  const values=list.map(wf);
  const want=keepNovelLines(values);
  const got=await ask({op:"keep",lines:values});
  if(got.keep!==want||got.beforeDeflate!==null||got.gap!==null)record({kind:"keep",want,got});
  if(!Number.isInteger(got.keep)||got.keep<0||got.keep>values.length||
      new Set(values.slice(0,got.keep)).size!==new Set(values).size)
    record({kind:"distinct-line-coverage",keep:got.keep,count:values.length});
}
for(const text of texts){
  for(const bound of bounds){
    const sample=text.slice(0,bound).replace(/[\uD800-\uDBFF]$/,"").toWellFormed(),list=sample.split("\n");
    await compare(list);
    previews++;
    const want=wf(noveltyPreview(text,bound).replace(/[\uD800-\uDBFF]$/,""));
    const got=(await ask({op:"preview",text:wf(text),max:bound})).text;
    if(got!==want){
      record({kind:"preview",bound,want:JSON.stringify(want).slice(0,200),got:JSON.stringify(got).slice(0,200)});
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
const report={format:"mana.novelty-parity.v2",policy:"exact-redundant-suffix",platform:process.platform,lineSets:calls,previews,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"novelty parity mismatches");
