import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {repo} from "./storage.mjs";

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
  for(const name of (await fs.readdir(dir)).sort()){
    if(/^provider-(?:[AB][1-3]|Q[1-4]|S[12])\.json$/.test(name))receipts.push(JSON.parse(await fs.readFile(path.join(dir,name),"utf8")));
  }
  console.log(JSON.stringify(consolidate(receipts),null,2));
}
