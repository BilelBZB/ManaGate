/**
 * Contract: `mana_core::v8_json::parse_error(text)` against Node's own `JSON.parse(text)`.
 * Mutated JSON documents (insertions, deletions, substitutions, truncations, line breaks, non-ASCII
 * and astral characters, long sources for the quoted context) must give exactly the `SyntaxError`
 * message V8 gives, or no error when V8 parses. Deterministic seed; zero mismatches required.
 *
 * Usage: node benchmarks/native/v8-json-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";

const launcher=process.argv[2]??"";
assert.ok(fs.existsSync(launcher),"usage: v8-json-parity.mjs <mana-launcher>");
const total=Number(process.argv.find(a=>a.startsWith("--cases="))?.slice(8)??20000);
let seed=0x9e3779b9;
const r=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
const int=n=>Math.floor(r()*n);
const pick=xs=>xs[int(xs.length)];

const atoms=["0","-0","1","-12","3.25","1e5","2E-3","-0.5e+7","true","false","null","\"\"","\"a\"","\"é\"","\"😀\"","\"\\n\\t\\\"\\\\\\/\"","\"\\u00e9\\ud83d\\ude00\""];
function value(depth){
  const k=int(depth>3?1:4);
  if(k===0)return pick(atoms);
  if(k===1)return "["+Array.from({length:int(5)},()=>value(depth+1)).join(pick([",",", ",",\n  "]))+"]";
  return "{"+Array.from({length:int(5)},(_,i)=>JSON.stringify(pick(["a","key","é","😀","x"+i]))+pick([":",": "," : "])+value(depth+1)).join(pick([",",", ",",\r\n"]))+"}";
}
const noise=["x","}","]","{","[",",",":","\"","\\","-",".","e","+","0","9","t","n","f"," ","\n","\r","\t","\u0001","é","😀","\u2028","u","'","N"];
function mutate(text){
  const units=[...text];// code points: never split a pair in the input itself
  for(let n=1+int(3);n>0;n--){
    const at=int(units.length+1),op=int(4);
    if(op===0)units.splice(at,0,pick(noise));
    else if(op===1&&units.length)units.splice(at%units.length,1);
    else if(op===2&&units.length)units[at%units.length]=pick(noise);
    else units.length=Math.min(units.length,at);
  }
  return units.join("");
}
const specials=["","  ","NaN","Infinity","-Infinity","undefined","[object Object]","tru","nul","01","-","1.","1e","\"\\u12\"","\"\\","{","[","{\"a\":1,","[1,]"];
const cases=[...specials];
while(cases.length<total){const doc=value(0);cases.push(r()<0.1?doc:mutate(r()<0.3?" "+doc+pick([""," ","\n"]):doc));}

const expected=cases.map(text=>{try{JSON.parse(text);return null;}catch(e){return e.message;}});
const run=spawnSync(launcher,["internal","v8-json"],{input:cases.map(text=>JSON.stringify({text})).join("\n")+"\n",maxBuffer:1<<28});
assert.equal(run.status,0,run.stderr.toString());
const got=run.stdout.toString().trim().split("\n").map(line=>JSON.parse(line).error);
assert.equal(got.length,cases.length);
let errors=0;const mismatches=[];
for(let i=0;i<cases.length;i++){
  if(expected[i]!==null)errors++;
  // Lone surrogates in V8's quoted context print as U+FFFD once written out.
  const want=expected[i]===null?null:Buffer.from(expected[i],"utf8").toString("utf8");
  if(got[i]!==want)mismatches.push({text:cases[i],want,got:got[i]});
}
const report={format:"mana.v8-json-parity.v1",platform:process.platform,node:process.version,cases:cases.length,errors,mismatches:mismatches.length};
if(mismatches.length){console.error(JSON.stringify(mismatches.slice(0,8),null,1));process.exitCode=1;}
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
