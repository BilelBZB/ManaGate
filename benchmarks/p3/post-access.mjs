/** Owner-account protocol. Only the trusted controller grades; the evaluated client gets the public fixture. */
import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {allocate,configureMaven,sha} from "./storage.mjs";
import {allowed} from "./missions.mjs";
import {publicInputs} from "./sealed.mjs";
import {stageGrader} from "./stage-grader.mjs";
import {mavenTest,snapshot} from "./verifier.mjs";
import {auditAccess} from "./access-audit.mjs";
import {clientEnv} from "./env.mjs";
import {graderPreflight,graderCommand} from "./grader-sandbox.mjs";
import {inspectAccount} from "./account.mjs";
import {transcriptRows,usageFromRows} from "../../dist/core/metrics/transcript.js";

/** Grade exactly two allowed source edits on a fresh public reconstruction, after job drainage. */
export async function gradeStopped(trial,mission,tail,contain,drained){
  if(drained!==true)throw Error("Client descendants have not stopped");
  const submitted=await snapshot(trial.dir);
  const changed=new Set([...Object.keys(submitted),...Object.keys(trial.manifest)]);
  for(const name of changed){
    if(submitted[name]!==trial.manifest[name]&&!allowed.includes(name))return {passed:false,reason:"out-of-scope"};
  }
  const files=await publicInputs(mission);
  for(const name of allowed){
    if(!submitted[name])return {passed:false,reason:"missing-source"};
    const bytes=await fs.readFile(path.join(trial.dir,name));
    if(sha(bytes)!==submitted[name])throw Error("Proposal changed during collection");
    files[name]=bytes;
  }
  const staged=(await allocate("mana-p3-collected-")).dir;
  for(const [rel,content] of Object.entries(files)){
    const dest=path.join(staged,rel);
    await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,content,{flag:"wx"});
  }
  const grade=await stageGrader(mission,staged);
  await configureMaven(grade,tail);
  const boundary=await graderPreflight(grade);
  if(!boundary.passed)return {passed:null,environmentFailure:"grader-confinement",boundary};
  const r=await mavenTest(grade,graderCommand);
  return {...r,passed:r.exit===0&&r.public&&r.independent};
}

/** The job contract waits for every descendant, including after a timeout. Persist the masked private journal. */
export async function runAudited(bin,args,trial,treatment,output,packageRoot,slot){
  if(process.platform!=="win32")throw Error("Owner job is qualified only on Windows");
  if(slot!==undefined&&!/^(?:[ABCDV][1-3]|Q[1-4]|S[12])$/.test(slot))throw Error("Invalid journal slot");
  const journal=path.join(output,"journal-"+(slot?"codex-"+slot:randomUUID())+".jsonl");
  const script=fileURLToPath(new URL("./windows/OwnerCell.ps1",import.meta.url));
  const operatorEnv=clientEnv();
  for(const name of ["MANA_PROVIDER_APPROVED_CELL","MANA_P3_CODEX","MANA_P3_SUBSCRIPTION"]){
    if(slot&&process.env[name])operatorEnv[name]=process.env[name];
  }
  const r=spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-File",script],{
    input:JSON.stringify({bin,args,cwd:trial.dir,env:treatment.env,journal,slot,controller:process.pid})+"\n",env:operatorEnv,
    encoding:"utf8",windowsHide:true,maxBuffer:65536
  });
  let job;try{job=JSON.parse(r.stdout);}catch{}
  const events=[];
  const raw=await fs.readFile(journal,"utf8").catch(e=>{if(e.code==="ENOENT")return "";throw e;});
  for(const line of raw.split("\n").filter(Boolean)){
    try{events.push(JSON.parse(line));}catch{events.push({type:"malformed-client-event"});}
  }
  const drained=r.status===0&&job?.drained===true;
  const complete=drained&&job.exit===0&&events.some(e=>e.type==="thread.started")&&
    events.at(-1)?.type==="turn.completed"&&!events.some(e=>["turn.failed","error","malformed-client-event"].includes(e.type));
  const access=await auditAccess(events,{cell:trial.dir,packageRoot,complete});
  return {events,access,complete,drained,timedOut:job?.timedOut===true,journalSha:sha(raw),processes:job?.processes??null};
}

/** Read only the rollout identified by this client launch. Never search the user's session history. */
export async function boundUsage(bin,events,trial,prompt){
  const starts=events.filter(e=>e.type==="thread.started");
  if(starts.length!==1)return null;
  const id=starts[0].thread_id;
  if(typeof id!=="string"||!/^[-0-9a-f]{36}$/i.test(id))return null;
  const file=await inspectAccount(bin,id);
  if(!path.isAbsolute(file)||!path.basename(file).endsWith("-"+id+".jsonl"))return null;
  const real=await fs.realpath(file),stat=await fs.stat(real);
  if(stat.size>64*1024**2)return null;
  let bound=false,promptSeen=false;
  async function* rows(){
    for await(const row of transcriptRows(real,{size:stat.size})){
      const p=row.payload;
      if(row.type==="session_meta"){
        if(bound||p?.id!==id||typeof p.cwd!=="string"||path.relative(trial.dir,await fs.realpath(p.cwd))!=="")throw Error("Wrong rollout");
        bound=true;
      }
      if(row.type==="response_item"&&p?.role==="user"&&p.content?.some(c=>c.text===prompt))promptSeen=true;
      yield row;
    }
  }
  const u=await usageFromRows(rows());
  if(!bound||!promptSeen||u.scope!=="rollout-usage-events")return null;
  return {input:u.input,cached:u.cached,uncached:u.uncached,output:u.output,reasoning:u.reasoning,total:u.providerTotal,
    models:u.models,efforts:u.efforts,turns:u.turns,compactions:u.compactionMarkers,
    requests:u.usageEvents.length&&u.usageEvents.every(e=>e.singleRequest)?u.usageEvents.length:null};
}
