import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {repo,sha} from "../storage.mjs";
import {createCell} from "./fixture.mjs";
import {externalBoundary} from "./boundary.mjs";
import {clientArgs} from "./client.mjs";
import {sources,protocol,prompt,protocolSha256,collect,qualifiesExternal} from "./external.mjs";
import {runAudited} from "../post-access.mjs";

const git=(...args)=>execFileSync("git",args,{cwd:repo,encoding:"utf8"}).trim();
const head=git("rev-parse","HEAD"),source=sources(),dir=path.join(repo,".mana-validation/p3");
await fs.mkdir(dir,{recursive:true});
const receipt=path.join(dir,"external-dry-"+Date.now()+".json");
const report={kind:"external-format-rehearsal",head,dirty:Boolean(git("status","--porcelain")),fixtureSha256:source.revision,protocolSha256,cases:[],complete:false};
const valid=JSON.stringify({facts:protocol.ids.map(id=>({id,answer:"Synthetic",references:["LICENSE:1-1"]}))});
const inputs=[valid,"{",valid.replace("LICENSE:1-1","no-such-fixture-file.java:1-1")];
try{
  for(const [i,raw] of inputs.entries()){
    const arm=protocol.matrix[i],trial=await createCell(source),b=await externalBoundary(trial,arm);
    try{
      clientArgs(trial,arm,b.config,b.treatment,process.env.MANA_P3_MODEL,prompt);
      const events=[{type:"thread.started"},{type:"item.completed",item:{type:"agent_message",id:"answer",text:raw}},{type:"turn.completed"}];
      const audit=await runAudited(process.execPath,["-e","process.stdout.write(process.argv[1])",events.map(x=>JSON.stringify(x)).join("\n")+"\n"],trial,b.treatment,dir,b.config.packageRoot);
      const answer=collect(audit.events,audit.complete,source.files);
      report.cases.push({arm,format:answer.format,exact:answer.raw===raw&&answer.digest===sha(raw),boundary:b.receipt});
    }finally{await b.treatment.close({retain:true});}
  }
  report.complete=!report.dirty&&!git("status","--porcelain")&&git("rev-parse","HEAD")===head;
  if(!qualifiesExternal(report,head))throw Error("External rehearsal did not qualify");
}finally{
  await fs.writeFile(receipt,JSON.stringify(report,null,2),{flag:"wx"});
  console.log(JSON.stringify({receipt,head,cases:report.cases,qualified:qualifiesExternal(report,head)}));
}
