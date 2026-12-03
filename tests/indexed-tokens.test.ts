import assert from "node:assert/strict";
import test from "node:test";
import {promises as fs} from "node:fs";
import path from "node:path";
import {parse} from "smol-toml";
import {countTokens as reference} from "gpt-tokenizer/encoding/o200k_base";
import {countIndexedTokens} from "../src/core/metrics/indexed-tokens.js";
import {countTokens} from "../src/core/metrics/tokenizer.js";

test("minimal exact counter matches the pinned encoder on all applicable RTK cases and seeded byte and Unicode inputs",async()=>{
  const texts=[""," \r\n","\0\t|foo||bar","<|endoftext|>","<|im_start|>","CASEshouldn't CALLfoo_BAR",Array(21).fill("aaa").join(""),"東京中文한글","👨‍👩‍👧‍👦 stock éΕ","\ud800 X \udc00"];
  let seed=12345678;
  const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
  for(let i=0;i<1000;i++){
    const length=next()%121;
    texts.push(Array.from({length},()=>String.fromCharCode((next()>>>16)%128)).join(""));
  }
  for(let i=0;i<200;i++)texts.push(Array.from({length:1+next()%20},()=>String.fromCodePoint(next()%0x110000)).join(""));
  const dir="references/upstream/snapshots/rtk/src/filters";
  for(const name of (await fs.readdir(dir)).filter(n=>n.endsWith(".toml"))){
    const t=parse(await fs.readFile(path.join(dir,name),"utf8")) as unknown as {tests:Record<string,{input:string;expected:string}[]>};
    for(const c of Object.values(t.tests).flat())texts.push(c.input,c.expected);
  }
  let tested=0;
  for(const text of texts){
    const count=await countIndexedTokens(text);
    if(count===undefined){assert.ok(/[^\x00-\x7F]/.test(text)||text.length>64);continue;}
    assert.equal(count,reference(text,{disallowedSpecial:new Set()}));tested++;
  }
  assert.ok(tested>=1450);
  assert.equal(await countIndexedTokens("stock épuisé"),reference("stock épuisé"));
  assert.equal(await countIndexedTokens("a".repeat(160)),undefined);
  assert.equal(await countTokens("<|endoftext|>"),reference("<|endoftext|>",{disallowedSpecial:new Set()}));
});
