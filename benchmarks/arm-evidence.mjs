import fs from "node:fs/promises";
import path from "node:path";

/** Report aggregate observations only. Raw logs, tool arguments and paths stay local. */
export async function armEvidence(arm,home){
  if(arm==="A")return {observed:true};
  if(arm==="B"){
    const file=path.join(home,"rtk.db");if(!await fs.stat(file).catch(()=>false))return {observed:false};
    const {DatabaseSync}=await import("node:sqlite"),db=new DatabaseSync(file,{readOnly:true});
    try{
      const {count}=db.prepare("SELECT count(*) AS count FROM commands").get();
      return {observed:count>0,rtkCommands:count};
    }finally{db.close();}
  }
  const sessions=path.join(home,"sessions"),observations=[];
  let schemaTokens=0,retrievalTokens=0;
  for(const entry of await fs.readdir(sessions,{withFileTypes:true}).catch(()=>[])){
    if(!entry.isDirectory())continue;
    const directory=path.join(sessions,entry.name);
    const events=await fs.readFile(path.join(directory,"retrievals.jsonl"),"utf8").catch(e=>{if(e.code==="ENOENT")return "";throw e;});
    for(const line of events.trim().split(/\r?\n/).filter(Boolean)){
      const e=JSON.parse(line);
      if(e.operation==="schema")schemaTokens+=e.tokens??0;else retrievalTokens+=e.tokens??0;
    }
    const root=path.join(directory,"results");
    for(const item of await fs.readdir(root,{withFileTypes:true}).catch(()=>[])){
      if(!item.isDirectory())continue;
      const raw=await fs.readFile(path.join(root,item.name,"reduced.json"),"utf8").catch(e=>{if(e.code==="ENOENT")return null;throw e;});
      if(!raw)continue;
      const r=JSON.parse(raw);
      observations.push({kind:r.kind,mode:r.delivery?.mode,raw:r.rawTokenEstimate,sent:r.delivery?.tokens??r.returnedTokenEstimate});
    }
  }
  return {observed:observations.length>0,observations,schemaTokens,retrievalTokens};
}
