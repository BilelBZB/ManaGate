/** Deterministic actions only. This entry point has no provider launcher or account client. */
import fs from "node:fs/promises";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {execFileSync,spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {fingerprint,repo} from "./storage.mjs";
import {prepare,reference,verify} from "./verifier.mjs";
import {activate} from "./treatment.mjs";
import {cases} from "./rehearsal-plan.mjs";
import {measure,verdict} from "./metrics.mjs";
import {armEvidence} from "../arm-evidence.mjs";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {qualifyPrivateWork} from "./sealed.mjs";

export async function dryCell(arm,mission,mode="reference"){
  const t=performance.now(),cpu=process.cpuUsage(),tail=process.env.MANA_P3_TAIL;
  const before=await fingerprint(tail),trial=await prepare(mission,tail,{rehearsal:true});
  const a=await activate(arm,trial);const events=[];
  const item=data=>events.push({type:"item.completed",item:{...data,id:"i"+events.length}});
  let hintTokens=0,verification,metrics;
  try{
    const rel="src/main/java/bench/StockService.java";
    const original=await fs.readFile(path.join(trial.dir,rel),"utf8");
    item({type:"command_execution",command:"cat "+rel,exit_code:0,aggregated_output:original});
    if(arm==="R"&&mode!=="no-adoption"){
      const r=spawnSync(a.rtk,["git","status","--short"],{cwd:trial.dir,env:a.env,encoding:"utf8",timeout:15000});
      if(r.status!==0)throw Error("Pinned RTK fixture command failed: "+(r.error?.code??r.status)+" "+r.stderr?.slice(-500));
      item({type:"command_execution",command:"rtk git status --short",exit_code:r.status,aggregated_output:r.stdout});
    }
    if(arm.startsWith("H")&&mode!=="no-adoption"){
      for(const [kind,query] of [["graph","Stock"],["graph","select: StockService"],["skill","Spring"]]){
        const reply=await a.lookup(kind,query);
        if(query==="Stock"){const obj=JSON.parse(reply);if(obj.readNext){const initial={...obj};delete initial.readNext;
          hintTokens=await countTokens(reply)-await countTokens(JSON.stringify(initial));}}
        item({type:"mcp_tool_call",server:"mana",tool:"mana_lookup",arguments:{kind,query},status:"completed"});
      }
    }
    await reference(trial.dir,mission,mode==="partial");
    item({type:"file_change"});
    events.push({type:"turn.completed",usage:{input_tokens:1200,cached_input_tokens:400,output_tokens:230,reasoning_output_tokens:31}});
    metrics=await measure(events,trial.dir,true);
  }finally{await a.close();}
  verification=await verify(trial,mission,tail);
  const after=await fingerprint(tail),cacheIntact=after.sha256===before.sha256;
  const result=verdict(arm,{metrics,verification,available:true,activated:true,cacheIntact});
  const footprint=await fingerprint(trial.dir),control=verification.control?await fingerprint(verification.control):{bytes:0};
  const state=await fingerprint(a.home),local=await armEvidence(arm==="N"?"A":arm==="R"?"B":"E",a.home);
  return {kind:"synthetic",arm,mission,mode,revision:trial.revision,metrics,result,cacheIntact,sharedBytes:before.bytes,
    fixtureBytes:footprint.bytes,controlBytes:control.bytes,stateBytes:state.bytes,preparationMs:trial.ms,wallMs:performance.now()-t,
    orchestratorCpuUs:process.cpuUsage(cpu),orchestratorPeakRssKiB:process.resourceUsage().maxRSS,
    costs:{instructionTokens:a.instructionTokens,schemaTokens:a.schemaTokens,conditionalTokens:hintTokens,retrievalTokens:local.retrievalTokens??0}};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.slice(2).length)throw Error("Dry rehearsal accepts no client or command argument");
  const out=path.join(repo,".mana-validation/p3");await fs.mkdir(out,{recursive:true});
  // Bind the rehearsal to the exact source revision it qualified, like the full receipt.
  const git=(...a)=>execFileSync("git",["-c","safe.directory="+path.resolve(repo).replaceAll("\\","/"),"-C",repo,...a],{encoding:"utf8"}).trim();
  const head=git("rev-parse","HEAD"),dirty=git("status","--porcelain")!=="";
  const layout=process.env.MANA_P3_CELL_ROOT?"off-profile-v1":"legacy";
  if(layout==="off-profile-v1"){
    const probe=await prepare("freight",process.env.MANA_P3_TAIL);
    await qualifyPrivateWork(probe.dir);
  }
  const cells=[],name="dry-"+Date.now()+".json";
  for(const [arm,key,mode] of cases){
    const cell=await dryCell(arm,key,mode);cells.push(cell);await fs.writeFile(path.join(out,name),JSON.stringify({format:"mana.p3.v1",kind:"synthetic",head,layout,dirty,complete:false,cells},null,2));
    console.log(JSON.stringify({arm,mode,valid:cell.result.valid,passed:cell.result.functionalSuccess,observed:cell.result.observed,costs:cell.costs,file:name}));
    if(!cell.result.valid||cell.result.functionalSuccess!==(mode!=="partial")||arm==="H0"&&cell.result.observed)throw Error("Dry contract failed");
  }
  if(dirty||git("rev-parse","HEAD")!==head||git("status","--porcelain"))throw Error("Sources changed during rehearsal");
  await fs.writeFile(path.join(out,name),JSON.stringify({format:"mana.p3.v1",kind:"synthetic",head,layout,dirty,complete:true,cells},null,2));
}
