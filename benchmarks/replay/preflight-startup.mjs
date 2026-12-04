/** Synthetic startup probes only, separate from the no-child replay and from the RTK comparator. */
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../.mana-replay/",import.meta.url));
const p=(xs,f)=>xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*f)-1];
const summary=xs=>({n:xs.length,p50Ms:p(xs,.5),p95Ms:p(xs,.95)});
const bin=await fs.realpath(process.argv[2]);
const times={node:[],native:[]};
for(let i=0;i<10;i++)for(const type of i%2?["native","node"]:["node","native"]){
  const t=performance.now();
  const r=spawnSync(type==="node"?process.execPath:bin,type==="node"?["-e",""]:["internal","render-stream"],{input:"",encoding:"utf8",windowsHide:true,timeout:10000});
  if(r.status!==0)throw Error("Startup probe failed");
  times[type].push(performance.now()-t);
}
const hooks=JSON.parse(await fs.readFile(new URL("../reports/p1-arbitrage/session-start.json",import.meta.url),"utf8"))["hook-after"].cold;
await fs.mkdir(root,{recursive:true});
const dir=await fs.mkdtemp(path.join(root,"startup-"));
await fs.writeFile(path.join(dir,"report.json"),JSON.stringify({node:summary(times.node),native:summary(times.native),
  beforeSessionStart:summary(hooks.map(h=>h.dispatch)),beforeSessionStartSource:"P1, hook-after/cold, includes bootstrap"},null,2));
console.log("Startup aggregate .mana-replay/"+path.basename(dir)+"/report.json");
