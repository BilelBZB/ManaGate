/** Pair offline P2.1 shape trials to the physical P2.0b receipts. Only aggregates leave this process. */
import fs from "node:fs/promises";
import path from "node:path";
import {inventory,lockEnvironment} from "./offline-replay.mjs";
import {materialize,simulate} from "./replay/engines.mjs";
import {prepare,armTotals,scoreFacts} from "./replay/measure.mjs";
import {compositionOf} from "./replay/exploration.mjs";
import {classifyPipeline} from "../dist/core/execution/pipeline.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const root=new URL("../.mana-replay/",import.meta.url);
const restore=lockEnvironment();
const table=()=>({observations:0,native:0,delivery:0,request:0,response:0,critical:0,criticalVisible:0,criticalAfter:0,historical:0,historicalAfter:0,neutral:0,neutralAfter:0});
function add(row,native,wire,request,response,score){
  row.observations++;row.native+=native;row.delivery+=wire;row.request+=request;row.response+=response;
  row.critical+=score.criticalTotal;row.criticalVisible+=score.criticalPresent;row.criticalAfter+=score.criticalAfter;
  row.historical+=score.factsTotal;row.historicalAfter+=score.factsAfterRecall;row.neutral+=score.neutralTotal;row.neutralAfter+=score.neutralAfter;
}
function classifyUnit(unit){
  const cmd=unit.cmd;
  let shell=unit.replayShell,body=cmd;
  if(Array.isArray(cmd)){
    const name=cmd[0]?.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.exe$/,"");
    if(["bash","sh","powershell","pwsh"].includes(name)&&["-c","-lc","-command"].includes(cmd.at(-2)?.toLowerCase())){
      shell=["powershell","pwsh"].includes(name)?"powershell":"bash";body=cmd.at(-1);
    }else return {form:"single",head:"other",reason:"separate-command"};
  }
  if(shell==="unknown"||!shell&&!unit.cwd)return {form:"mixed",head:"other",reason:"unknown-shell"};
  const dialect=shell??(/^[A-Za-z]:[\\/]|^\\\\/.test(unit.cwd)?"powershell":"bash");
  return classifyPipeline(body,dialect);
}
/** Allocate a shared physical envelope once. Telescoping differences preserve the exact BPE sum. */
async function shares(obs,values){
  if(!obs.parts?.length)return [await countTokens(obs.frame(values[0]))];
  const prefix=values.map(()=>""),sizes=[];let previous=0;
  for(let i=0;i<values.length;i++){prefix[i]=values[i];const total=await countTokens(obs.frameParts(prefix));sizes.push(total-previous);previous=total;}
  return sizes;
}
try{
  const [manifest,reference,phase,referenceDashboard]=process.argv.slice(2);
  if(!manifest||!/^run-[A-Za-z0-9]+$/.test(reference??"")||!["rank","shadow","qualified"].includes(phase))throw Error("Expected manifest, reference run and rank|shadow|qualified");
  const baselineDir=new URL(reference+"/",root);
  const prior=JSON.parse(await fs.readFile(new URL("report.json",baselineDir),"utf8"));
  if(!/^summary-b-[A-Za-z0-9]+$/.test(referenceDashboard??""))throw Error("Expected P2.0b dashboard directory");
  const baseline=JSON.parse(await fs.readFile(new URL(referenceDashboard+"/dashboard.json",root),"utf8"));
  const corpus=await inventory(manifest,{expectedFiles:9});
  const out=await fs.mkdtemp(new URL("pipelines-",root)),result={version:1,phase,categories:{},forms:{},subset:{},complete:{},sessions:[],adoption:"counterfactual",instructionDelta:0,schemaDelta:0};
  const get=(t,k)=>t[k]??=table();
  for(const [index,s] of corpus.sessions.entries()){
    const input=await prepare(s);if(!input.observations)continue;
    const priorSession=prior.sessions[index];
    const native=new Map((await fs.readFile(new URL("session-"+index+"/observations.jsonl",baselineDir),"utf8")).trim().split("\n").map(JSON.parse).filter(r=>r.arm==="N").map(r=>[r.ordinal,r.tokens]));
    if(native.size!==input.observations)throw Error("Observation count changed");
    const scoped=new Set(),routes=new Map();
    for(const obs of s.events.filter(e=>e.type==="observation")){
      if(native.get(obs.at)!==obs.rawTokens)throw Error("Native receipt changed");
      if(!["multi-cell-bound","shell-compound-bound"].includes(compositionOf(obs)))continue;
      scoped.add(obs);
      for(const unit of obs.parts??[obs])routes.set(unit,classifyUnit(unit));
    }
    const sessionRoot=path.join(out,"s"+index),project=path.join(sessionRoot,"project");
    await fs.mkdir(path.join(project,".git"),{recursive:true});
    const disk=await fs.statfs(sessionRoot);
    if(disk.bsize*disk.bavail<10*1024**3)throw Error("Disk floor reached");
    const source=await materialize(s,sessionRoot);
    for(const scenario of phase==="shadow"?["targeted"]:phase==="rank"?["none","targeted","raw"]:["none","targeted","canonical","raw"]){
      const shapeTable=result.forms[scenario]??={},physical=get(result.subset,scenario);
      const projectUnit=(unit)=>{
        const v=routes.get(unit);if(!v)return undefined;
        if(phase==="shadow")return v.studyHead??{executable:"opaque-shell",args:[]};
        if(!v.candidate||phase==="qualified"&&!v.enabled)return null;
        return v.reducer;
      };
      const measure=async(obs,units,delivered)=>{
        if(!scoped.has(obs))return;
        const bodies=units.map(u=>u.text), extras=units.flatMap(u=>u.extra);
        const sum=k=>units.reduce((a,u)=>a+u[k],0);
        const scored=armTotals();scoreFacts(scored,obs,bodies.join("\n"),extras);
        add(physical,obs.rawTokens,delivered,sum("request"),sum("response"),scored);
        const original=obs.parts??[obs],before=await shares(obs,original.map(u=>u.body)),after=await shares(obs,bodies);
        if(before.reduce((a,b)=>a+b,0)!==obs.rawTokens||after.reduce((a,b)=>a+b,0)!==delivered)throw Error("Split envelope mismatch");
        for(const [i,p] of original.entries()){
          const v=routes.get(p),key=[v.form,v.head,v.reason].join("/");
          const unit=units[i],q=armTotals();scoreFacts(q,p,unit.text,unit.extra);
          add(get(shapeTable,key),before[i],after[i],unit.request,unit.response,q);
          if(scenario==="none"){const c=result.categories[v.reason]??={units:0,tokens:0};c.units++;c.tokens+=before[i];}
        }
      };
      const {metrics:m}=await simulate(s,{root:sessionRoot,project,source,arm:"M",scenario,projectUnit,measure});
      add(get(result.complete,scenario),input.textTokens,m.delivered,m.recallRequest,m.recallResponse,m);
      result.complete[scenario].observations+=input.observations-1;
      result.complete[scenario].overhead=(result.complete[scenario].overhead??0)+m.instructions+m.schemas;
      result.sessions.push({index,scenario,total:m.total,baseline:priorSession.arms["M/"+scenario+"/cold"].total,priorHypotheticalAdaptive:priorSession.arms["H/"+scenario+"/trained"].total});
    }
  }
  const totals=result.complete.targeted,subset=result.subset.targeted;
  const bound=["multi-cell-bound","shell-compound-bound"].map(k=>baseline.composition[k]);
  if(totals.native!==baseline.input.textTokens || totals.observations!==baseline.input.observations ||
    subset.native!==bound.reduce((n,r)=>n+r.tokens,0) || subset.observations!==bound.reduce((n,r)=>n+r.n,0))throw Error("P2.0b denominator changed");
  for(const [scenario,groups] of Object.entries(result.forms)){
    const physical=result.subset[scenario];
    for(const key of ["native","delivery","request","response"])if(Object.values(groups).reduce((a,r)=>a+r[key],0)!==physical[key])throw Error("Shape totals do not reconcile");
  }
  await fs.writeFile(path.join(out,"report.json"),JSON.stringify(result,null,2));
  console.log("Private aggregate",path.basename(out),phase,"physical",subset.observations);
}catch(e){console.error("Pipeline measurement failed:",e.message?.match(/^(Expected|P2\.0b|Native receipt|Shape totals|Split envelope|Observation count)[^:]*$/)?.[0]??e.code??e.name);process.exitCode=1;}finally{restore();}
