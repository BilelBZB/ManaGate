/** Explicit BOM and NEXT LINE evidence. Raw tokenizer comparison plus native instruction cost. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {encode} from "gpt-tokenizer/encoding/o200k_base";

const [prebuilt,tiktoken,launcher] = process.argv.slice(2);
assert.ok(prebuilt&&tiktoken&&launcher,"Expected the two labs and a native launcher");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mana-bom-"));
const bin=path.join(work,path.basename(launcher));
fs.copyFileSync(launcher,bin);
fs.chmodSync(bin,0o755);
const env=Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>name.toLowerCase()!=="path"&&
    !["MANA_PROFILE_FILE","MANA_NATIVE_TRACE","MANA_CONTEXT_MODE","NODE_OPTIONS"].includes(name)));
Object.assign(env,{PATH:work,MANA_HOME:path.join(work,"store")});
const cases=[
  ["bom-only","\uFEFF"],
  ["bom-header","\uFEFF# Mana Gate\r\n"],
  ["bom-punctuation","\uFEFF!!"],
  ["bom-before-newline","\uFEFF\n"],
  ["bom-between-text","left\uFEFFright"],
  ["bom-in-whitespace","left \uFEFF right"],
  ["bom-before-numeric","\uFEFF123"],
  ["bom-after-numeric","123\uFEFF"],
  ["bom-trailing","end \uFEFF "],
  ["double-bom","\uFEFF\uFEFF "],
  ["bom-with-unicode","\uFEFF\u{1f980} r\u00e9serv\u00e9"],
  ["nel-before-punctuation","\u0085!!"],
  ["nel-before-newline","\u0085\n"],
  ["bom-and-nel","\uFEFF\u0085 \uFEFF   #\n"],
];
function run(binary,args,input,environment=env){
  const child=spawnSync(path.resolve(binary),args,{cwd:work,env:environment,encoding:"utf8",input,timeout:60000});
  assert.ifError(child.error);
  assert.equal(child.status,0,child.stderr);
  return child.stdout;
}
const packet=cases.map(([,text])=>JSON.stringify(text)).join("\n")+"\n";
const counts=Object.fromEntries(Object.entries({prebuilt,tiktoken}).map(([name,lab])=>
  [name,run(lab,["count"],packet).trimEnd().split("\n").map(line=>JSON.parse(line))]));
const rows=cases.map(([id,text],i)=>{
  const raw={prebuilt:counts.prebuilt[i],tiktoken:counts.tiktoken[i]};
  fs.writeFileSync(path.join(work,"AGENTS.md"),Buffer.from(text,"utf8"));
  const cost=JSON.parse(run(bin,["doctor","--context"]));
  assert.equal(cost.files.length,1);
  return {id,utf8Prefix:Buffer.from(text).subarray(0,4).toString("hex"),
    typescript:encode(text,{disallowedSpecial:new Set()}).length,...raw,nativeContext:cost.files[0].tokens};
});
const mismatches=(arm)=>rows.filter(r=>r[arm]!==r.typescript).length;
console.log(JSON.stringify({format:"mana.bom-tokenizer-contract.v1",platform:process.platform,
  cases:cases.length,rows,baselineMismatches:{prebuilt:mismatches("prebuilt"),tiktoken:mismatches("tiktoken")},
  contextMismatches:mismatches("nativeContext")}));
process.exitCode=Number(mismatches("nativeContext")!==0);
