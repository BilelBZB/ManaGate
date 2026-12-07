/**
 * Contract: native JavaScript-faithful JSON (native/src/js_json.rs) against
 * `JSON.stringify(JSON.parse(text), null, 2)`.
 *
 * Cases: fixed edge cases (number spellings and decimal ties, exponents, -0, integer-like keys,
 * duplicates, escapes, U+2028, astral characters) plus seeded random documents. Lone surrogate
 * escapes must be refused by Rust (a Rust string cannot hold them), never mis-serialized.
 *
 * Usage: node benchmarks/native/js-json-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: js-json-parity.mjs <mana-launcher>");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??3000);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);

const fixed=[
  "0","-0","1.50","1e2","5E-1","0.0000001","0.000001","1e21","1e20","123456789012345678901234","1000000000000000.3","562949953421312.3",
  "9007199254740993","-1.5e-9","5e-324","1.7976931348623157e308","1e400","2.5","0.1","0.30000000000000004","4.35","1e-7","100","99.99999999999999999",
  '{"b":1,"2":true,"a":[1.50,{"x":null}],"1":"x","b":3}','{"10":1,"9":2,"01":3,"4294967295":4,"4294967294":5,"-1":6,"a":7}',
  '"\\u2028\\u0001\\b\\f\\n\\r\\t\\"\\\\\\/é😀"','"\\ud83d\\ude00"','[[],{},[{}],""]','{"__proto__":1,"constructor":2}',' { "a" : [ 1 , 2 ] } ',
];
const lone=['"\\ud800"','"\\udc00x"','{"k":"\\ud83d"}'];
const num=r=>{const k=r();if(k<0.2)return String(Math.floor(r()*1e6));if(k<0.4)return (r()*1000).toFixed(Math.floor(r()*6));
  if(k<0.55)return (r()*2-1).toExponential(Math.floor(r()*17))+"";if(k<0.7)return String(r()*10**Math.floor(r()*40-20));
  if(k<0.8)return String(Math.floor(r()*2**53))+"."+String(Math.floor(r()*1000));return String((r()-0.5)*1e-300*r());};
const str=r=>{const parts=["a","é","😀","\\n","\\u0007","\\u2028","\\\"","\\\\","key","42","0"," "];let s="";const n=Math.floor(r()*5);for(let i=0;i<n;i++)s+=parts[Math.floor(r()*parts.length)];return '"'+s+'"';};
const doc=(r,depth)=>{const k=r();if(depth>3||k<0.35)return [num(r),str(r),"true","false","null"][Math.floor(r()*5)];
  if(k<0.65){const n=Math.floor(r()*4);return "["+Array.from({length:n},()=>doc(r,depth+1)).join(",")+"]";}
  const n=Math.floor(r()*5);return "{"+Array.from({length:n},()=>(r()<0.3?'"'+Math.floor(r()*20)+'"':str(r))+":"+doc(r,depth+1)).join(",")+"}";};
// Decimal ties: doubles exactly halfway between two shortest candidates (Codex's Windows probe).
const ties=Array.from({length:2000},(_,i)=>{const r=rng(1e6+i);const big=Math.floor(2**(45+r()*8));return String(big)+"."+["25","75","5","125","375"][i%5];});
const cases=[...fixed,...ties,...Array.from({length:generated},(_,i)=>doc(rng(i+1),0))];

const child=spawn(launcher,["internal","js-json"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const ask=async text=>{child.stdin.write(JSON.stringify(text)+"\n");const l=await lines.next();if(l.done)throw Error("launcher stopped");return JSON.parse(l.value);};
const mismatches=[];
for(const text of cases){
  const want=JSON.stringify(JSON.parse(text),null,2);
  const got=await ask(text);
  if(got.ok!==want)mismatches.push({text,want,got});
}
for(const text of lone){const got=await ask(text);if(!got.error)mismatches.push({text,want:"refused",got});}
child.stdin.end();await new Promise(r=>child.on("close",r));
const report={format:"mana.js-json-parity.v1",platform:process.platform,cases:cases.length,refusedLoneSurrogates:lone.length,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,5))console.error(JSON.stringify(m).slice(0,400));
assert.equal(mismatches.length,0,"js-json parity mismatches");
