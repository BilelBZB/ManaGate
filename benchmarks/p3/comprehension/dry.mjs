import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {inputs,createCell,protocol} from "./fixture.mjs";
import {grade,goodAnswer} from "./score.mjs";
import {boundary} from "./boundary.mjs";
import {clientArgs} from "./client.mjs";
import {repo} from "../storage.mjs";

const git=(...args)=>execFileSync("git",args,{cwd:repo,encoding:"utf8"}).trim();
if(process.argv.length!==2)throw Error("Offline rehearsal takes no launch arguments");
const head=git("rev-parse","HEAD"),dirty=Boolean(git("status","--porcelain"));
const source=await inputs(),good=goodAnswer(source.files,source.oracle.questions);
const partial={facts:good.facts.slice(0,4)},fake=structuredClone(good);
fake.facts[0].references.push("no/such/file.java:1-1");
const report={kind:"synthetic",head,dirty,revision:source.revision,oracle:protocol.oracleSha256,complete:false,cases:[],boundaries:[]};
const out=path.join(repo,".mana-validation/p3","comprehension-dry-"+Date.now()+".json");
const save=()=>fs.writeFile(out,JSON.stringify(report,null,2));
await save();
try{
  for(const [arm,label,response] of [["N","good",good],["R","partial",partial],["H0","invented",fake]]){
    const trial=await createCell(source);
    const b=await boundary(trial,arm,{synthetic:true});
    try{
      // Inventory MCP and parse the exact options with --help. No prompt or provider turn.
      clientArgs(trial,arm,b.config,b.treatment,process.env.MANA_P3_MODEL??"synthetic-model");
      report.boundaries.push(b.receipt);
      const measured=grade(JSON.stringify(response),source.files,source.oracle.questions);
      report.cases.push({arm,label,...measured});
      if(measured.passed!==(label==="good")||measured.supported!==({good:8,partial:4,invented:7})[label]||
        measured.errors.invented!==(label==="invented"?1:0))throw Error("Unexpected synthetic verdict");
    }finally{await b.treatment.close({retain:true});await save();}
  }
  report.safeToLaunch=report.boundaries.length===3&&report.boundaries.every(b=>b.passed);
  report.complete=!dirty&&head===git("rev-parse","HEAD")&&!git("status","--porcelain");
}finally{await save();console.log(JSON.stringify({out,head,complete:report.complete,safeToLaunch:report.safeToLaunch,cases:report.cases.map(c=>[c.arm,c.supported,c.errors]),boundaries:report.boundaries}));}
