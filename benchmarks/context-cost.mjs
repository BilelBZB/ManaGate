import {promises as fs} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {observe} from "../dist/core/execution/observe.js";
import {ResultStore} from "../dist/core/storage/store.js";
import {collectSessionStats} from "../dist/core/metrics/stats.js";
import {findEvidence} from "../dist/core/retrieval/find.js";
import {decodeTable} from "../dist/core/context/codec.js";
import {exportDelta,restoreEvidence} from "../dist/core/retrieval/delta.js";
const project=fileURLToPath(new URL("../",import.meta.url));
const root=path.join(project,".tmp-dist");
await fs.mkdir(root,{recursive:true});
const home=await fs.mkdtemp(path.join(root,"context-cost-")),store=new ResultStore(home);
process.env.MANA_CONTEXT_MODE="auto";process.env.MANA_CONTEXT_BUDGET="16384";
const sid="OBSERVATIONS";
const rows=Array.from({length:160},(_,i)=>({component:"inventory",inventoryKey:"SKU-"+i,availableStock:i%7,warehouseName:"north"}));
const a=JSON.stringify(rows);rows[23].warehouseName="eastgate";
const b=JSON.stringify(rows);
const samples=[];let decodedInitial;const ids=[];
for(const [name,stdout] of [["initial",a],["repeat",a],["change",b]]){
  const cpu=process.cpuUsage(),started=performance.now();
  const r=await observe({executable:"inventory-export",args:[],stdout,stderr:"",exitCode:0,timedOut:false,
    startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},project,sid,store);
  const used=process.cpuUsage(cpu);
  // A byte delta is never delivered any more: nothing here parses JSON out of the presented text.
  if(r.delivery.mode==="delta")throw Error("A byte delta reached the model");
  if(r.delivery.mode==="table")decodedInitial=decodeTable(r.text.slice(r.text.indexOf("\n")+1));
  ids.push(r.resultId);
  samples.push({name,mode:r.delivery.mode,raw:r.rawTokenEstimate,delivered:r.returnedTokenEstimate,wallMs:Math.round(performance.now()-started),
    cpuMs:(used.user+used.system)/1000,processPeakRssBytes:process.resourceUsage().maxRSS*1024});
}
// The delta survives as a recall format: asked for explicitly, it still rebuilds the bytes exactly.
const patch=await exportDelta(store,sid,ids[0],ids[2]);
const restored=JSON.parse(await restoreEvidence(store,sid,ids[0],JSON.parse(patch)));
const result=await findEvidence(store,sid,"eastgate","cli");
if(decodedInitial!==a || restored.stdout!==b || !result.hits.some(hit=>hit.excerpt.includes("eastgate")))throw Error("Evidence validation failed");
async function size(directory){
  let bytes=0;
  for(const entry of await fs.readdir(directory,{withFileTypes:true})){
    const full=path.join(directory,entry.name);bytes+=entry.isDirectory()?await size(full):(await fs.stat(full)).size;
  }
  return bytes;
}
const stats=await collectSessionStats(sid,store);
console.log(JSON.stringify({scope:"single Node process, synthetic structured observations; lifetime high-water RSS; store logical file sizes",
  node:process.version,platform:process.platform,samples,reconstructed:true,deltaDelivered:false,deltaRecallVerified:true,ftsHits:result.hits.length,rawTokens:stats.rawTokens,
  presentedTokens:stats.returnedTokens,retrievalTokens:stats.retrievalTokens,savedAfterRetrieval:stats.savedTokens,storeBytes:await size(home)},null,2));
