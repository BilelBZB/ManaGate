/** Export only completed stage submissions and aggregate counters. No tool output leaves the private journals. */
import fs from "node:fs/promises";
import path from "node:path";
import {repo,sha} from "../storage.mjs";
import {evidencePath} from "./evidence-v3.mjs";
import {providerLedger,matrix,standardMatrix,v3Matrix} from "../budget.mjs";
import {coherent,pairKey} from "../qualification.mjs";
import {version,mission,protocol,protocolSha256,publishable,sources} from "./external.mjs";

/** A startup error is publishable as a category only after checking the original private receipt. */
export async function startupFailure(dir,r){
  if(r.complete||r.timedOut)return null;
  const bytes=await fs.readFile(path.join(dir,"journal-codex-"+r.id+".jsonl"));
  if(sha(bytes)!==r.journalSha)throw Error("Private journal digest mismatch");
  const lines=bytes.toString("utf8").split("\n").filter(Boolean);
  if(lines.length!==1)return null;
  const event=JSON.parse(lines[0]);
  return event.type==="client-start-failed"&&event.exit!==0&&
    event.diagnostic?.includes("thread/start failed")&&event.diagnostic.includes("cannot enforce split filesystem read restrictions directly")
    ?"client-refused-filesystem-policy":null;
}

export async function packet(stage,{stopped=false}={}){
  const v3=version==="v3";
  if(!(v3?["V"]:["A","B","C","D"]).includes(stage))throw Error("Unknown stage");
  const schedule=v3?v3Matrix:["C","D"].includes(stage)?standardMatrix:matrix;
  const dir=v3?evidencePath:path.join(repo,".mana-validation/p3"),dest=path.join(repo,"benchmarks/results/p3a-"+version,stage);
  const ledger=JSON.parse(await fs.readFile(providerLedger(),"utf8")),files=sources().files;
  const cells=[],notLaunched=[],artifacts=new Map();
  for(const {id,arm} of schedule.filter(slot=>slot.id[0]===stage)){
    const row=ledger.launches.find(r=>r.client==="codex"&&r.id===id&&r.mission===mission);
    if(stopped&&!row){notLaunched.push({id,arm});continue;}
    if(!row||row.state!=="finished")throw Error("Unfinished stage");
    const r=JSON.parse(await fs.readFile(path.join(dir,"external-codex-"+id+".json")));
    if(r.protocolSha256!==protocolSha256||r.revision!==protocol.fixtureSha256||r.id!==id||r.arm!==arm||row.arm!==arm||
      r.oracleSha256!==protocol.oracleSha256||!pairKey(r.identity))throw Error("Receipt identity mismatch");
    const failure=await startupFailure(dir,r),u=r.metrics.provider;
    if((u&&!coherent(u))||(u?.total??null)!==row.tokens)throw Error("Provider ledger mismatch");
    let file=null;
    if(r.answerPublic&&(!v3||r.access.status!=="INVALID_ACCESS"&&r.archiveSha256)){
      const raw=await fs.readFile(path.join(dir,"external-answer-"+id+".txt"),"utf8");
      if(sha(raw)!==r.answerSha256||!publishable(raw,files))throw Error("Answer privacy or integrity failure");
      file=id+".answer."+(r.verification.format==="invalid-json"?"txt":"json");
      artifacts.set(file,raw);
    }
    const fields=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj?.[k]??null]));
    cells.push({id,arm,head:r.head,model:r.identity.model,effort:r.identity.effort,clientVersion:r.version,
      protocolSha256,fixtureSha256:r.revision,identity:r.identity,answer:file,answerSha256:r.answerSha256,
      format:r.verification.format,grading:file?"external-pending":"no-submission",startupFailure:failure,status:failure?"HARNESS_ERROR":r.access.status==="INVALID_ACCESS"?"INVALID_ACCESS":"UNKNOWN",complete:r.complete,valid:row.valid&&r.result.valid,...(v3?{sessionArchived:Boolean(r.archiveSha256),effectiveArgvSha256:r.effectiveArgvSha256,vault:r.guard.vault,eligibleForComparison:r.complete&&r.access.status==="OK"&&row.valid&&r.result.valid}:{}),
      reason:r.result.reason,access:r.access,adoption:r.complete?r.result.observed:null,latencyMs:r.wallMs,
      provider:fields(u,["input","cached","uncached","output","reasoning","total","requests","turns","compactions","models","efforts"]),
      activity:r.complete?r.metrics.activity:null,reads:r.complete?r.reads:null,costs:r.costs});
  }
  if(stopped&&(!notLaunched.length||!cells.some(r=>r.startupFailure||!r.complete||r.provider.total==null||r.reason==="HARNESS_ERROR"||r.access.status==="INVALID_ACCESS")))throw Error("No verified pre-stream failure for early stop");
  const metrics={mission,stage,stopped,notLaunched,source:protocol.source,revision:protocol.revision,fixtureSha256:protocol.fixtureSha256,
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
  const m=await packet(process.argv[2],{stopped:process.argv[3]==="--stopped"});
  console.log(JSON.stringify(m.cells.map(({id,valid,access,provider,answer})=>({id,valid,access:access.status,tokens:provider.total,answer}))));
}
