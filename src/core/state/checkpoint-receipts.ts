import {promises as fs} from "node:fs";
import path from "node:path";
import {ResultStore} from "../storage/store.js";

export interface CheckpointReceipt {id:string;sha256:string;finishedAt:string}
/** Keep recent committed native receipts alongside Git evidence in the shared checkpoint. */
export async function checkpointReceipts(home:string,session:string){
  const root=path.join(home,"sessions",session,"results");
  const directory=await fs.opendir(root).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return undefined;throw e;});
  const receipts:CheckpointReceipt[]=[];
  let scanned=0,partial=false;
  if(directory)for await(const item of directory){
    if(++scanned>256){partial=true;break;}
    if(!item.isDirectory()||!/^[A-F0-9]{8}$/.test(item.name))continue;
    const file=path.join(root,item.name,"metadata.json");
    try{
      if((await fs.stat(file)).size>65536)continue;
      const m=JSON.parse(await fs.readFile(file,"utf8"));
      if(m.nativeSchema!==1||m.sessionId!==session||m.id!==item.name||!/^[a-f0-9]{64}$/.test(m.rawSha256)||!Number.isFinite(Date.parse(m.finishedAt)))continue;
      receipts.push({id:m.id,sha256:m.rawSha256,finishedAt:m.finishedAt});
    }catch{continue;}
  }
  receipts.sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt)||a.id.localeCompare(b.id));
  return {receipts:receipts.slice(0,8),partial:partial||receipts.length>8};
}
/** A retained ID is only useful if both original streams still pass verification. */
export async function verifyReceipts(home:string,session:string,items:readonly CheckpointReceipt[]){
  const store=new ResultStore(home);
  return Promise.all(items.slice(0,8).map(async item=>{
    if(!/^[A-F0-9]{8}$/.test(item.id))return {id:item.id,available:false};
    try{
      await store.touchResult(session,item.id);
      const m=JSON.parse(await fs.readFile(store.paths(session,item.id).metadata,"utf8"));
      return {id:item.id,available:m.nativeSchema===1&&m.sessionId===session&&m.id===item.id&&m.rawSha256===item.sha256};
    }catch{return {id:item.id,available:false};}
  }));
}
