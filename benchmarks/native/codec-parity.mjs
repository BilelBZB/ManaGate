/**
 * Contract: native JSON table codec (native/src/codec.rs) against `tableCandidates` and
 * `decodeTable` (src/core/context/codec.ts, json-layout.ts, nested-table.ts).
 *
 * Inputs: JSON fixture outputs and seeded synthetic documents — flat and nested record arrays,
 * keyed records, API envelopes, mismatched keys, array-index keys ("0", "10") that JavaScript
 * enumerates first, duplicate keys, numbers whose text changes on re-serialisation (1.50, 1e5, -0),
 * escapes and astral characters, JavaScript-only whitespace around the document (NBSP, BOM,
 * U+2028), pretty layouts (1 to 12 spaces, tabs, CRLF) — then every candidate decoded, plus
 * corrupted encodings (wrong format, duplicate or missing keys, short rows, bad envelope, non-blank
 * before/after, deep or oversized columns). Lone surrogates are excluded: a Rust string cannot hold
 * them and the native codec reports no candidate instead (documented in codec.rs).
 *
 * Decoding is compared on the restored text, and on success versus failure (error messages are
 * not part of the contract: JSON syntax messages differ between engines).
 *
 * Usage: node benchmarks/native/codec-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: codec-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {tableCandidates,decodeTable}=await imp("core/context/codec.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??600);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);

const strings=["a","ok","résumé","x\"y","line\nbreak","tab\tsep"," ","😀 smile","back\\slash","\u0001ctl","","   ","Zahlung","支付"];
const numbers=["1","2.5","1.50","1e5","-0","0.1","123456789012345678901","-3","1E-7","0.30000000000000004"];
const keysPool=["id","name","0","10","a","b","status","__x","nested","é","2"];
function scalar(r){
  const p=r();
  if(p<0.3)return JSON.stringify(strings[Math.floor(r()*strings.length)]);
  if(p<0.6)return numbers[Math.floor(r()*numbers.length)];
  if(p<0.7)return "null";if(p<0.8)return r()<0.5?"true":"false";
  if(p<0.9)return "["+Array.from({length:Math.floor(r()*3)},()=>numbers[Math.floor(r()*numbers.length)]).join(",")+"]";
  return "{}";
}
/** A record as text, so duplicate keys and non-canonical numbers survive until JSON.parse. */
function recordText(r,keys,depth){
  return "{"+keys.map(k=>JSON.stringify(k)+":"+(depth<2&&r()<0.15?recordText(r,keys.slice(0,1+Math.floor(r()*2)),depth+1):scalar(r))).join(",")+"}";
}
function documentText(r){
  const n=Math.floor(r()*6);
  const keys=[...new Set(Array.from({length:1+Math.floor(r()*4)},()=>keysPool[Math.floor(r()*keysPool.length)]))];
  if(r()<0.1)keys.push(keys[0]); // duplicate key
  const nestedKeys=keys.slice(0,1+Math.floor(r()*2));
  const row=()=>{
    if(r()<0.3)return "{"+keys.map((k,i)=>JSON.stringify(k)+":"+(i===0?recordText(r,nestedKeys,1):scalar(r))).join(",")+"}";
    if(r()<0.08)return recordText(r,[...keys].reverse(),0);
    return recordText(r,keys,0);
  };
  const shape=r();
  if(shape<0.5)return "["+Array.from({length:n},row).join(",")+"]";
  if(shape<0.7)return "{"+Array.from({length:n},(_,i)=>JSON.stringify(r()<0.2?String(i):"k"+i)+":"+row()).join(",")+"}";
  if(shape<0.9)return "{\"total\":"+n+",\"items\":["+Array.from({length:n},row).join(",")+"],\"more\":["+Array.from({length:Math.floor(r()*3)},row).join(",")+"],\"next\":null}";
  return ["[","{","[1,2","not json","{\"a\":}","[{\"a\":1},]"][Math.floor(r()*6)];
}
const pads=["",""," ","\n","\r\n"," ","﻿"," "," \t\n"];
const indents=[" ","  ","\t","    ","          ","           "];
function variants(r,text){
  const out=[text];
  try{
    const doc=JSON.parse(text);
    const ind=indents[Math.floor(r()*indents.length)];
    let pretty=JSON.stringify(doc,null,ind);
    if(r()<0.3)pretty=pretty.replaceAll("\n","\r\n");
    out.push(pretty);
    if(r()<0.2)out.push(pretty.replace(": ",":")); // a layout JSON.stringify would not produce
  }catch{}
  return out.map(t=>pads[Math.floor(r()*pads.length)]+t+pads[Math.floor(r()*pads.length)]);
}

const raws=[];
const fixtures=path.join(root,"benchmarks","fixtures");
for(const name of fs.readdirSync(fixtures).sort()){
  const f=path.join(fixtures,name,"raw.stdout");
  if(fs.existsSync(f)){const t=fs.readFileSync(f,"utf8");if(/^\s*[[{]/.test(t))raws.push(t);}
}
for(let i=0;i<generated;i++){const r=rng(i+17);raws.push(...variants(r,documentText(r)));}
// Size limits: just below and above 2 Mi UTF-16 units, and a large but valid table.
const big=JSON.stringify(Array.from({length:20000},(_,i)=>({id:i,name:"n"+i,tags:{a:i%7,b:"x"}})));
raws.push(big,JSON.stringify(Array.from({length:60000},(_,i)=>({id:i,name:"item-"+i,v:i*1.5}))),"[{\"a\":\""+"é".repeat(2*1024*1024)+"\"},{\"a\":1}]");

function corrupt(r,encoded){
  const d=JSON.parse(encoded);const t=d.table??d;
  const muts=[
    ()=>{d.format="mana.table.v9";},()=>{d.before="x";},()=>{d.after=1;},()=>{delete d.after;},
    ()=>{if(Array.isArray(t.keys)&&t.keys.length)t.keys.push(t.keys[0]);},
    ()=>{if(Array.isArray(t.rows)&&t.rows[0])t.rows[0].pop();},
    ()=>{if(Array.isArray(t.rows))t.rows.push("x");},
    ()=>{if(Array.isArray(t.columns))t.columns.push(t.columns[0]);},
    ()=>{if(Array.isArray(t.columns)){let c=["k"];for(const k of "abcdefghij")c=[[k,c]];t.columns=c;}},
    ()=>{if("field" in d)d.field=d.field===null?"missing":null;},
    ()=>{if(Array.isArray(d.frame))d.frame.push("extra");else if(d.frame&&typeof d.frame==="object")d.frame[d.field]=1;},
    ()=>{if("indent" in d)d.indent=r()<0.5?"           ":1;},()=>{if("newline" in d)d.newline="\r";},
    ()=>{if(d.table)d.table.before=" ";},()=>{if(d.table)d.table={format:"mana.table.v4",table:d.table,indent:" ",newline:"\n",before:"",after:""};},
  ];
  muts[Math.floor(r()*muts.length)]();
  return JSON.stringify(d);
}

const child=spawn(launcher,["internal","codec"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const decodeJs=e=>{try{return {ok:decodeTable(e)};}catch{return {error:true};}};
const mismatches=[];let candidates=0,decodes=0,eligible=0,decodedOk=0;const formats={};
const formatOf=c=>{const d=JSON.parse(c);return [d.format,d.table?.format,d.table?.table?.format].filter(Boolean).join("/");};
for(const [i,raw] of raws.entries()){
  const want=tableCandidates(raw)??null;
  const got=(await ask({op:"candidates",raw})).candidates;
  if(want?.length)eligible++;
  try{assert.deepEqual(got,want);}catch{mismatches.push({i,kind:"candidates",raw:JSON.stringify(raw).slice(0,300),want:JSON.stringify(want).slice(0,300),got:JSON.stringify(got).slice(0,300)});}
  const r=rng(i+101);
  for(const encoded of want??[]){
    candidates++;formats[formatOf(encoded)]=(formats[formatOf(encoded)]??0)+1;
    for(const e of [encoded,corrupt(r,encoded),corrupt(r,encoded)]){
      decodes++;
      const w=decodeJs(e),g=await ask({op:"decode",encoded:e});
      if("ok" in w)decodedOk++;
      if(("ok" in w)!==("ok" in g) || w.ok!==g.ok)mismatches.push({i,kind:"decode",encoded:e.slice(0,300),want:JSON.stringify(w).slice(0,200),got:JSON.stringify(g).slice(0,200)});
    }
  }
}
for(const e of ["null","0","\"\"","[]","{}","{\"before\":\"\",\"after\":\"\"}","{\"format\":\"mana.table.v1\",\"keys\":[],\"rows\":[],\"before\":\"\",\"after\":\"\"}","not json"]){
  decodes++;const w=decodeJs(e),g=await ask({op:"decode",encoded:e});
  if(("ok" in w)!==("ok" in g) || w.ok!==g.ok)mismatches.push({kind:"decode",encoded:e,want:w,got:g});
}
child.stdin.end();await new Promise(r=>child.on("close",r));
const report={format:"mana.codec-parity.v1",platform:process.platform,documents:raws.length,eligible,candidates,formats,decodes,decodedOk,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"codec parity mismatches");
