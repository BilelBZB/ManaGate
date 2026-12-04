/** Offline session measurement. The process must have no permission to create children. */
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {installAblations} from "./replay/ablation.mjs";
import {listSources} from "./replay/sources.mjs";
import {readSession,hash} from "./replay/transcript.mjs";
import {prepare} from "./replay/measure.mjs";
const repo=fileURLToPath(new URL("../",import.meta.url));
export async function folderBytes(dir){
  let bytes=0;
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
    const p=path.join(dir,entry.name);
    if(entry.isDirectory())bytes+=await folderBytes(p);else if(entry.isFile())bytes+=(await fs.stat(p)).size;
  }
  return bytes;
}

/** Reconcile duplicate files by session identity. Conflicting histories cannot define one ordered trial. */
export async function inventory(manifest,options={}){
  const {files,inventory:counts}=await listSources(path.resolve(manifest));
  if(options.expectedFiles!==undefined&&files.length!==options.expectedFiles)throw Error("Authorized snapshot file count changed");
  const groups=new Map();
  for(const file of files){
    const s=await readSession(file,options);
    const signature=hash(JSON.stringify([s.events.map(e=>[e.at,e.time,e.cmd,e.wire==null?null:hash(e.wire),e.type]),s.provider,s.requests,s.counts]));
    const group=s.identity??signature;
    if(!groups.has(group))groups.set(group,{s,signature,conflict:false});
    else if(groups.get(group).signature===signature)counts.duplicates++;
    else groups.get(group).conflict=true;
  }
  const sessions=[];
  counts.conflicts=0;counts.unrecognized=0;
  for(const g of groups.values()){
    if(g.conflict)counts.conflicts++;else if(!g.s.recognized)counts.unrecognized++;else sessions.push(g.s);
  }
  return {counts,sessions,files:files.length};
}
export function lockEnvironment(){
  if(!process.permission || process.permission.has("child") || process.permission.has("worker"))
    throw Error("Run under node --permission with no child or worker permission");
  const previous={};
  for(const k of Object.keys(process.env).filter(k=>k.startsWith("MANA_"))){previous[k]=process.env[k];delete process.env[k];}
  process.env.MANA_RENDERER="typescript";process.env.MANA_MAVEN_RENDERER="typescript";
  return ()=>{for(const k of Object.keys(process.env).filter(k=>k.startsWith("MANA_")))delete process.env[k];Object.assign(process.env,previous);};
}

/** Run locally, retaining evidence exclusively under a freshly created ignored private directory. */
export async function runReplay(manifest,destination,options={}){
  const restore=lockEnvironment(),loader=installAblations();
  try{
    const {materialize,simulate}=await import("./replay/engines.mjs");
    await fs.mkdir(destination,{recursive:true});
    const privateRoot=await fs.mkdtemp(path.join(destination,"run-"));
    const data=await inventory(manifest,options),report={version:2,inventory:data.counts,files:data.files,sessions:[]},runtime=[];
    for(const [index,s] of data.sessions.entries()){
      const root=path.join(privateRoot,"session-"+index),project=path.join(root,"project");
      await fs.mkdir(path.join(project,".git"),{recursive:true});
      const stats=await prepare(s);
      const row={index,kind:stats.observations?(stats.eligible?"replayable":"visible-only"):s.provider?"counters-only":"no-output",input:stats,
        historicalProvider:s.provider,usageInconsistent:s.usageBad,sourceCounts:s.counts,sessionStartHooks:s.sessionStartHooks,arms:{}};
      report.sessions.push(row);
      if(!stats.observations)continue;
      const disk=await fs.statfs(root);if(disk.bavail*disk.bsize<10*1024**3)throw Error("Disk floor reached");
      const source=await materialize(s,root),observationFile=await fs.open(path.join(root,"observations.jsonl"),"wx",0o600);
      try{
        async function run(arm,scenario,trained=false){
          const batch=[];
          const res=await simulate(s,{root,project,source,arm,scenario,trained,onObservation:o=>batch.push(JSON.stringify(o))});
          await observationFile.writeFile(batch.join("\n")+"\n");
          const key=[arm,scenario,trained?"trained":"cold"].join("/");
          row.arms[key]=res.metrics;runtime.push({index,key,...res.runtime});
        }
        if(options.legacy){
          await run("H","full");
          await run("H","full",true);
        }else{
          await run("N","none");
          for(const arm of ["M","H"])for(const scenario of ["none","targeted","canonical","raw"]){
            await run(arm,scenario);
            if(arm==="H")await run(arm,scenario,true);
          }
          for(const arm of ["noHistory","noCodec","fixed"])await run(arm,"none");
        }
      }finally{await observationFile.close();}
      await fs.writeFile(path.join(root,"aggregate.json"),JSON.stringify(row));
      console.log("Finished session group "+(index+1)+" of "+data.sessions.length);
    }
    await fs.writeFile(path.join(privateRoot,"report.json"),JSON.stringify(report,null,2)+"\n");
    await fs.writeFile(path.join(privateRoot,"runtime.json"),JSON.stringify({arms:runtime,peakRssKiB:process.resourceUsage().maxRSS,
      logicalBytes:await folderBytes(privateRoot)},null,2)+"\n");
    return {report,privateRoot};
  }finally{loader.deregister();restore();}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length>4||!process.argv[2]||process.argv[3]&&process.argv[3]!=="--legacy-full")throw Error("Expected explicit manifest [--legacy-full]");
    const {privateRoot}=await runReplay(process.argv[2],path.join(repo,".mana-replay"),{expectedFiles:9,legacy:process.argv[3]==="--legacy-full"});
    console.log("Aggregate report .mana-replay/"+path.basename(privateRoot)+"/report.json");
  }catch(e){console.error("Replay failed ("+(e.code??e.name)+"); no transcript content logged.");process.exitCode=1;}
}
