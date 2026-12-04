import fs from "node:fs/promises";
import path from "node:path";

/** Snapshot only explicit local sources. Never follow a symlink, junction or network path. */
export async function listSources(manifest){
  const files=[],seen=new Set(),visited=new Set();
  const inventory={entries:0,unavailable:0,links:0,duplicates:0};
  const normalize=p=>process.platform==="win32"?p.toLowerCase():p;
  async function visit(p,explicit){
    if(/^(?:\\\\|\/\/)/.test(p)){inventory.unavailable++;return;}
    let stat,real;
    try{stat=await fs.lstat(p,{bigint:true});real=await fs.realpath(p);}
    catch{inventory.unavailable++;return;}
    if(stat.isSymbolicLink() || normalize(real)!==normalize(path.resolve(p))){inventory.links++;return;}
    if(stat.isDirectory()){
      if(visited.has(real))return;
      visited.add(real);
      for(const entry of (await fs.readdir(real,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
        if(entry.isSymbolicLink()){inventory.links++;continue;}
        if(entry.isDirectory() || (entry.isFile() && /\.jsonl$/i.test(entry.name)))await visit(path.join(real,entry.name),false);
      }
    }else if(stat.isFile() && (explicit||/\.jsonl$/i.test(real))){
      const key=stat.ino?stat.dev+"/"+stat.ino:normalize(real);
      if(seen.has(key)){inventory.duplicates++;return;}
      seen.add(key);files.push({file:real,size:Number(stat.size),identity:key});
    }
  }
  for(const s of (await fs.readFile(manifest,"utf8")).replace(/^\uFEFF/,"").split(/\r?\n/)){
    const line=s.trim();if(!line||line.startsWith("#"))continue;
    inventory.entries++;await visit(path.resolve(path.dirname(manifest),line),true);
  }
  return {files,inventory};
}
