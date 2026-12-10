/**
 * Tokenizer parity on non-ASCII text: the shipped binary (`mana internal token-count`, the same
 * counter as every token estimate) against gpt-tokenizer o200k_base, the TypeScript reference.
 *
 * Corpus (deterministic at a given revision): every non-ASCII text file of the checkout under
 * 400 KB, whole and line by line, plus 60 000 seeded random strings of accents, CJK, emoji,
 * combining marks, Arabic, Unicode spaces, long s, Kelvin sign, contractions and digits.
 * 61 994 texts at c8d496a. Run it on each profile built (release and debug).
 *
 * Usage: node benchmarks/native/token-unicode-parity.mjs <mana-launcher>
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {encode} from "gpt-tokenizer/encoding/o200k_base";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Expected a native launcher");
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1")),"../..");
const ascii=/^[\x00-\x7f]*$/;
const cases=[];
const skip=new Set(["node_modules",".git","target",".tmp-dist",".tmp-test","references"]);
const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){
  if(skip.has(e.name))continue;const p=path.join(d,e.name);
  if(e.isDirectory())walk(p);
  else if(/\.(md|ts|rs|txt|yaml|json|stdout|stderr|xml|java|mjs)$/.test(e.name)&&fs.statSync(p).size<400000){
    const t=fs.readFileSync(p,"utf8");if(!ascii.test(t)){cases.push(t);for(const l of t.split("\n"))if(!ascii.test(l))cases.push(l);}}}};
walk(root);
const fileCases=cases.length;
let seed=12345;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
const pool=["é","è","à","ç","ù","É","À","ſ","K","Å","ß","ẞ","ﬁ","ǅ","İ","ı","中","文","日本","한국","😀","🦀","👍🏽","́","̈","ا","ل","ع","ر","ب","ي"," ","　"," "," "," "," "," "," "," ","  ","\n","\r\n","\t","'s","'S","'ſ","'ll","'LL","'re","123","4567","١٢٣","Ⅻ","²","½","a","Z","Hello","WORLD","camelCase","!","?","...","/","\\","—","–","«","»","€","£","¥","™","©","ø","Ø","Ω","π","Ж","ж","Ꭰ","ꭰ","ǈ","ᾈ","ﬀ","𝐀","𝒜"];
for(let i=0;i<60000;i++){let s="";const n=1+Math.floor(rnd()*12);for(let j=0;j<n;j++)s+=pool[Math.floor(rnd()*pool.length)];if(!ascii.test(s))cases.push(s);}
const r=spawnSync(launcher,["internal","token-count"],{input:cases.map(c=>JSON.stringify(c)).join("\n")+"\n",maxBuffer:1<<30,encoding:"utf8",windowsHide:true});
assert.equal(r.status,0,r.stderr);
const counts=r.stdout.trimEnd().split(/\r?\n/).map(Number);
assert.equal(counts.length,cases.length,"one count per text");
const mismatches=[];
cases.forEach((c,i)=>{const t=encode(c,{disallowedSpecial:new Set()}).length;if(counts[i]!==t&&mismatches.length<10)mismatches.push({text:JSON.stringify(c).slice(0,80),native:counts[i],typescript:t});});
let total=0;cases.forEach((c,i)=>{if(counts[i]!==encode(c,{disallowedSpecial:new Set()}).length)total++;});
console.log(JSON.stringify({format:"mana.token-unicode-parity.v1",platform:process.platform,cases:cases.length,fileCases,mismatches:total,examples:mismatches}));
process.exitCode=Number(total>0);
