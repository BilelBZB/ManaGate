import {createHash} from "node:crypto";
import {promises as fs} from "node:fs";
import path from "node:path";
import {validateExplicitSessionId} from "./hook-session.js";

/** Only reuse an older unscoped session when its surviving evidence identifies this workspace. */
export async function namedSession(cwd:string,home:string,raw:string){
  const name=validateExplicitSessionId(raw);
  const normalize=(value:string)=>process.platform==="win32"?path.resolve(value).toLowerCase():path.resolve(value);
  const root=normalize(await fs.realpath(cwd));
  const digest=createHash("sha256").update(JSON.stringify([root,name])).digest("hex").slice(0,32);
  const scoped=name.slice(0,32)+"_"+digest;
  const legacy=path.join(home,"sessions",name,"results");
  try{
    const entries=(await fs.readdir(legacy,{withFileTypes:true})).filter(entry=>entry.isDirectory());
    if(!entries.length)return scoped;
    for(const entry of entries){
      const record=JSON.parse(await fs.readFile(path.join(legacy,entry.name,"metadata.json"),"utf8"));
      if(typeof record.cwd!=="string" || normalize(await fs.realpath(record.cwd))!==root)return scoped;
    }
    return name;
  }catch{return scoped;}
}
