/** Export only completed stage submissions and aggregate counters. No tool output leaves the private journals. */
import fs from "node:fs/promises";
import path from "node:path";
import {repo,sha} from "../storage.mjs";
import {providerLedger,matrix} from "../budget.mjs";
import {coherent,pairKey} from "../qualification.mjs";
import {mission,protocol,protocolSha256,publishable,sources} from "./external.mjs";

export async function packet(stage){
  if(!["A","B"].includes(stage))throw Error("Stage A or B required");
  const dir=path.join(repo,".mana-validation/p3"),dest=path.join(repo,"benchmarks/results/p3a-v2",stage);
  const ledger=JSON.parse(await fs.readFile(providerLedger(),"utf8")),files=sources().files;
  const cells=[],artifacts=new Map();
  for(const {id,arm} of matrix.filter(slot=>slot.id[0]===stage)){
    const row=ledger.launches.find(r=>r.client==="codex"&&r.id===id&&r.mission===mission);
    if(!row||row.state!=="finished")throw Error("Unfinished stage");
    const r=JSON.parse(await fs.readFile(path.join(dir,"external-codex-"+id+".json")));
    if(r.protocolSha256!==protocolSha256||r.revision!==protocol.fixtureSha256||r.id!==id||r.arm!==arm||row.arm!==arm||
      r.oracleSha256!==protocol.oracleSha256||!pairKey(r.identity))throw Error("Receipt identity mismatch");
    const u=r.metrics.provider;
    if((u&&!coherent(u))||(u?.total??null)!==row.tokens)throw Error("Provider ledger mismatch");
    let file=null;
    if(r.answerPublic){
      const raw=await fs.readFile(path.join(dir,"external-answer-"+id+".txt"),"utf8");
      if(sha(raw)!==r.answerSha256||!publishable(raw,files))throw Error("Answer privacy or integrity failure");
      file=id+".answer."+(r.verification.format==="invalid-json"?"txt":"json");
      artifacts.set(file,raw);
    }
    const fields=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj?.[k]??null]));
    cells.push({id,arm,head:r.head,model:r.identity.model,effort:r.identity.effort,clientVersion:r.version,
      protocolSha256,fixtureSha256:r.revision,identity:r.identity,answer:file,answerSha256:r.answerSha256,
      format:r.verification.format,grading:"external-pending",complete:r.complete,valid:row.valid&&r.result.valid,
      reason:r.result.reason,access:r.access,adoption:r.result.observed,latencyMs:r.wallMs,
      provider:fields(u,["input","cached","uncached","output","reasoning","total","requests","turns","compactions","models","efforts"]),
      activity:r.metrics.activity,reads:r.reads,costs:r.costs});
  }
  const metrics={mission,stage,source:protocol.source,revision:protocol.revision,fixtureSha256:protocol.fixtureSha256,
    missionSha256:protocol.missionSha256,protocolSha256,oracleSha256:protocol.oracleSha256,cells};
  artifacts.set("metrics.json",JSON.stringify(metrics,null,2)+"\n");
  await fs.mkdir(dest,{recursive:true});
  for(const [name,bytes] of artifacts){
    const target=path.join(dest,name);
    try{await fs.writeFile(target,bytes,{flag:"wx"});}catch(e){
      if(e.code!=="EEXIST"||!(await fs.readFile(target)).equals(Buffer.from(bytes)))throw e;
    }
  }
  return metrics;
}
if(import.meta.url===(await import("node:url")).pathToFileURL(process.argv[1]??"").href){
  const m=await packet(process.argv[2]);
  console.log(JSON.stringify(m.cells.map(({id,valid,access,provider,answer})=>({id,valid,access:access.status,tokens:provider.total,answer}))));
}
