import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {parse} from "smol-toml";

const script=fileURLToPath(import.meta.url);
if(process.argv[2]==="--worker"){
  const start=performance.now();
  const mode=process.argv[3];
  const {countTokens}=await import("../dist/core/metrics/tokenizer.js");
  let text="";
  for await (const chunk of process.stdin)text+=chunk;
  process.env.MANA_CONTEXT_MODE=mode;
  const counts=[];
  for(const input of JSON.parse(text))counts.push(await countTokens(input));
  console.log(JSON.stringify({counts,workerWallMs:performance.now()-start,peakRssBytes:process.resourceUsage().maxRSS*1024}));
}else{
  const dir="references/upstream/snapshots/rtk/src/filters",items=[];
  for(const file of (await fs.readdir(dir)).filter(n=>n.endsWith(".toml")).sort()){
    const tests=parse(await fs.readFile(path.join(dir,file),"utf8")).tests;
    for(const c of Object.values(tests).flat())items.push(c.input,c.expected);
  }
  const sets={ascii:items.filter(s=>!/[^\x00-\x7f]/.test(s)),mixed:items,fallback:["a".repeat(4096),"東京".repeat(350),"branch "+("x".repeat(96)+" ").repeat(1400)]};
  const rows=[];
  for(const [corpus,inputs] of Object.entries(sets)){
    let reference;
    for(const order of [["auto","minimal"],["minimal","auto"],["auto","minimal"]])for(const mode of order){
      const start=performance.now();
      const p=spawnSync(process.execPath,[script,"--worker",mode],{input:JSON.stringify(inputs),encoding:"utf8",timeout:60000});
      if(p.status!==0)throw Error(p.error?.message??p.stderr);
      const {counts,...metrics}=JSON.parse(p.stdout);
      reference??=counts;
      const mismatches=counts.filter((n,i)=>n!==reference[i]).length;
      rows.push({corpus,mode,inputs:inputs.length,mismatches,processWallMs:performance.now()-start,...metrics});
      if(mismatches)process.exitCode=1;
    }
  }
  console.log(JSON.stringify({scope:"Cold child process, identical serialized fixture texts in both modes. Worker timing includes reading stdin. Mixed corpus includes Unicode. Oversize pieces and texts exercise fallback.",rows},null,2));
}
