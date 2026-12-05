import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {repo} from "./storage.mjs";
import {providerLedger} from "./budget.mjs";
import {benchmarkGate,pareto,reconcile} from "./qualification.mjs";
import {transcriptRows,usageFromRows} from "../../dist/core/metrics/transcript.js";

/** Retain unfavourable and invalid cells; compare only pairs with verified equivalent settings. */
export function consolidate(records){
  const groups=new Map(),invalid=[],seen=new Set();let charged=0,unknown=0;
  for(const r of records){
    if(r.kind!=="provider"||r.format!=="mana.p3.v1"||!r.id||seen.has(r.id))throw Error("Expected unique provider receipts");
    seen.add(r.id);const u=r.metrics?.provider;
    if(Number.isSafeInteger(u?.total))charged+=u.total;else unknown++;
    if(!r.result?.valid||!u){invalid.push({id:r.id,reason:r.result?.reason??"missing-counters"});continue;}
    const key=JSON.stringify([r.mission,r.revision,r.version,u.models,u.efforts]);
    if(!groups.has(key))groups.set(key,{mission:r.mission,revision:r.revision,client:r.version,models:u.models,efforts:u.efforts,arms:{}});
    const group=groups.get(key),list=group.arms[r.arm]??=[];
    list.push({id:r.id,tokens:u.total,passed:r.result.functionalSuccess,observed:r.result.observed,ms:r.wallMs});
  }
  return {format:"mana.p3.aggregate.v1",kind:"provider",launchReceipts:records.length,knownChargedTokens:charged,
    receiptsWithUnknownConsumption:unknown,invalid,groups:[...groups.values()]};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const dir=path.join(repo,".mana-validation/p3"),receipts=[];
  for(const name of (await fs.readdir(dir).catch(e=>{if(e.code==="ENOENT")return [];throw e;})).sort()){
    if(/^provider-(?:(?:codex|claude)-)?(?:[AB][1-3]|Q[1-4]|S[12])\.json$/.test(name))receipts.push(JSON.parse(await fs.readFile(path.join(dir,name),"utf8")));
  }
  const ledger=await fs.readFile(providerLedger(),"utf8").then(JSON.parse).catch(e=>{if(e.code==="ENOENT")return {version:1,launches:[]};throw e;});
  if(ledger.version!==1||!Array.isArray(ledger.launches))throw Error("Unrecognised provider ledger");
  const clients={};
  for(const client of ["codex","claude"]){
    const records=receipts.filter(r=>(r.client??"codex")===client);
    const cells=reconcile(records,ledger.launches.filter(r=>(r.client??"codex")===client));
    for(const c of cells){
      if(client!=="codex"||c.charged!==null||!c.issue||!/^(?:[AB][1-3]|Q[1-4]|S[12])$/.test(c.id))continue;
      try{
        const file=path.join(dir,"journal-"+client+"-"+c.id+".jsonl");
        const partial=await usageFromRows(transcriptRows(file,{onMalformed:()=>{}}));
        c.observedTokenLowerBound=partial.providerTotal;
      }catch{c.observedTokenLowerBound=null;}
    }
    const candidates=cells.map(c=>{
      const r=records.find(r=>r.id===c.id);
      return {...c,critical:r?.verification?.passed===true,quality:c.status==="OK"?1:0,tokens:c.usage?.total,
        permanentTokens:r?.costs?.permanentTokens,localCost:r?.costs?.retrievalTokens};
    });
    clients[client]={cells,launches:ledger.launches.filter(r=>(r.client??"codex")===client).length,knownTokens:cells.reduce((s,c)=>s+(c.charged??0),0),
      unknownConsumption:cells.filter(c=>c.charged===null).length,pareto:pareto(candidates)};
  }
  // Frozen evaluator snapshots are explicit inputs to the gate. Never infer one from missing receipts.
  const gateFile=process.argv[2];
  const gate=gateFile?JSON.parse(await fs.readFile(gateFile,"utf8")):{};
  // Keep the historical single-client view available to consumers of the original report.
  const legacy=consolidate(receipts.filter(r=>(r.client??"codex")==="codex"&&!r.access));
  let decision=benchmarkGate(gate.stable,gate.lastAccepted,gate.candidate);
  if(decision.accepted){
    const evaluated=new Set(Object.entries(clients).flatMap(([name,c])=>c.cells
      .filter(row=>["OK","FAIL"].includes(row.status)).map(row=>name+":"+row.id)));
    if(!Array.isArray(gate.candidate.cells)||!gate.candidate.cells.length||
      !gate.candidate.cells.every(id=>evaluated.has(id)))decision={accepted:false,reason:"missing-cell-evaluation"};
  }
  console.log(JSON.stringify({format:"mana.p3.oj1.v1",kind:"provider",legacy,clients,gate:decision},null,2));
}
