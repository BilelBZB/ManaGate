/** Matched read-only renders on private pipes; no shared listener. Collect wall time at the client. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {renderObservation} from "../dist/reducers/native-render.js";
import {startRenderWorker} from "../dist/reducers/native-worker.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {withFileLock} from "../dist/core/locking/file-lock.js";
const bin=await fs.realpath(process.argv[2]),root=await fs.mkdtemp(path.resolve(".tmp-dist/runtime-p2-"));
const raw="SQLSTATE 42P01 synthetic diagnostic\n",input=JSON.stringify({id:"FACE0001",age:35,stream:"stderr",raw});
async function timed(action){const start=performance.now();const value=await action();return {value,ms:performance.now()-start};}
const rows={},push=(k,t)=>(rows[k]??=[]).push(t);
function probe(args){const r=spawnSync(process.execPath,args,{encoding:"utf8",timeout:10000,windowsHide:true});assert.equal(r.status,0,r.stderr);}
const dbFile=path.join(root,"test.sqlite"),db=new DatabaseSync(dbFile);db.exec("CREATE TABLE sample(i);INSERT INTO sample VALUES(42)");db.close();
const first=await timed(()=>countTokens(raw));push("bpeFirst",first.ms);
const worker=startRenderWorker(bin);
try{
  for(let i=0;i<10;i++){
    const cold=async()=>{const t=await timed(()=>renderObservation("age-preview",input,bin,false));assert.equal(t.value,raw);push("coldRender",t.ms);};
    const warm=async()=>{const t=await timed(()=>worker.request("age-preview",input));assert.equal(t.value,raw);push(i?"workerWarm":"workerFirst",t.ms);};
    for(const action of i%2?[cold,warm]:[warm,cold])await action();
    push("node",(await timed(()=>probe(["-e",""]))).ms);
    push("bpeWarm",(await timed(()=>countTokens(raw))).ms);
    push("indexOpenReadClose",(await timed(()=>{const db=new DatabaseSync(dbFile,{readOnly:true});try{assert.equal(db.prepare("SELECT i FROM sample").get().i,42);}finally{db.close();}})).ms);
    push("lock",(await timed(()=>withFileLock(path.join(root,"sample.lock"),async()=>{}))).ms);
  }
  const both=await Promise.allSettled([worker.request("age-preview",input),worker.request("age-preview",input)]);
  assert.equal(both.filter(r=>r.status==="rejected").length,1);
  const a=await timed(()=>Promise.all([1,2].map(()=>withFileLock(path.join(root,"sample.lock"),async()=>new Promise(r=>setTimeout(r,5))))));push("contendedPair",a.ms);
}finally{await worker.stop();}
await assert.rejects(worker.request("age-preview",input));
const fresh=startRenderWorker(bin);try{await assert.rejects(fresh.request("invalid-probe","{}"));assert.equal(await fresh.request("age-preview",input),raw);}finally{await fresh.stop();}
const metrics={};for(const [k,v] of Object.entries(rows)){v.sort((a,b)=>a-b);metrics[k]={n:v.length,p50:v[Math.ceil(v.length*.5)-1],p95:v[Math.ceil(v.length*.95)-1]};}
console.log(JSON.stringify({metrics,cpuClient:process.cpuUsage(),rssClientKiB:process.resourceUsage().maxRSS,concurrency:"busy rejected",stopped:true}));
