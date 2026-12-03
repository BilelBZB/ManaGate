import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {keepNovelLines} from "../dist/core/context/novelty.js";

const repo="headroomlabs-ai/headroom";
const source=JSON.parse(await fs.readFile("references/upstream/research.lock.json","utf8")).repositories[repo];
const file=path.resolve(".mana-upstream-cache/research",repo,source.revision,"headroom/transforms/adaptive_sizer.py");
const cases=[[],[""],["one","two"],Array(20).fill("a repeated audit line")];
for(const n of [8,9,16,32,64])for(const distinct of [1,3,7,n]){
  cases.push(Array.from({length:n},(_,i)=>["build step","SQL read","東京商品","库存项目","déjà terminé",""].map((x,j)=>x+(i%distinct+j)**2).join(i%3?" ":"-")));
}
const program="import json,sys,runpy\ns=runpy.run_path(sys.argv[1])\nprint(json.dumps([s['compute_optimal_k'](x) for x in json.load(sys.stdin)]))";
const python=spawnSync(process.env.PYTHON??(process.platform==="win32"?"py":"python3"),["-B","-c",program,file],{input:JSON.stringify(cases),encoding:"utf8",env:{...process.env,PYTHONUTF8:"1"}});
if(python.status!==0)throw Error(python.error?.message??python.stderr);
const expected=JSON.parse(python.stdout);
const rows=cases.map((lines,i)=>({n:lines.length,reference:expected[i],mana:keepNovelLines(lines)}));
console.log(JSON.stringify({reference:source.revision,function:"compute_optimal_k, default parameters",scope:"keep count on synthetic ordered lines",rows},null,2));
if(rows.some(r=>r.reference!==r.mana))process.exitCode=1;
