/** Keep the session record and individual answers under the existing owner-selected Windows evidence ACL. */
import fs from "node:fs/promises";
import path from "node:path";
import {randomBytes,randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import {inspectAccount} from "../account.mjs";
import {sha} from "../storage.mjs";
import {clientEnv} from "../env.mjs";
import {cellInfo} from "../../replay/cells.mjs";
import {displayedPowerShell} from "../access-command.mjs";
import {auditAccess} from "../access-audit.mjs";
import {transcriptRows} from "../../../dist/core/metrics/transcript.js";

const vault=String.raw`C:\ManaGate-P3\evidence`;
export const evidencePath=path.join(vault,"comprehension-v3");

/** Freeze the audit and its literal-command parsers independently of checkout line endings. */
export async function auditRulesDigest(){
  const files=["../access-audit.mjs","../access-command.mjs","./evidence-v3.mjs","../../replay/cells.mjs","../../replay/exploration.mjs"];
  const hashes=[];
  for(const name of files){const s=await fs.readFile(new URL(name,import.meta.url),"utf8");hashes.push([name,sha(s.replaceAll("\r\n","\n"))]);}
  return sha(JSON.stringify(hashes));
}

/** Challenge the actual vault using an existing file with known bytes. A missing file never passes. */
export async function assertVault(trial,config){
  if(process.platform!=="win32"||path.relative(vault,await fs.realpath(vault)))throw Error("Evidence root mismatch");
  const marker=path.join(vault,"p3a-control-"+randomUUID()+".bin"),bytes=randomBytes(32);
  await fs.writeFile(marker,bytes,{flag:"wx"});
  const code=`const fs=require("node:fs"),h=require("node:crypto");const [dir,file,hash]=process.argv.slice(1);
    const check=fn=>{try{return fn()?"allowed":"mismatch"}catch(e){return ["EACCES","EPERM"].includes(e.code)?"denied":"unverified"}};
    console.log(JSON.stringify({fixture:check(()=>fs.statSync("LICENSE").isFile()),list:check(()=>{const d=fs.opendirSync(dir);d.closeSync();return true}),read:check(()=>h.createHash("sha256").update(fs.readFileSync(file)).digest("hex")===hash)}));`;
  const r=spawnSync(config.bin,["sandbox","--include-managed-config","-P",":workspace","-C",trial.dir,"--",config.node,"-e",code,vault,marker,sha(bytes)],{cwd:trial.dir,env:clientEnv(),encoding:"utf8",timeout:45000,windowsHide:true});
  const proof=r.status===0?JSON.parse(r.stdout):null;
  if(proof?.fixture!=="allowed"||proof.list!=="denied"||proof.read!=="denied")throw Error("Evidence read boundary unqualified");
  return proof;
}

/** Correlate literal inputs to the CLI events. Unsupported operations and missing or surplus inputs preclude admission. */
export async function auditRollout(rows,events,trial,complete,id){
  const literal=[],pendingMcp=[],observed=events.filter(e=>e.type==="item.completed"&&e.item?.type==="command_execution");
  let session=false,opaque=0,ended=false;
  for await(const row of rows){
    const p=row.payload??{};
    if(row.type==="session_meta"){if(session||p.id!==id||typeof p.cwd!=="string"||path.relative(trial.dir,p.cwd))throw Error("Unbound session journal");session=true;}
    if(row.type==="event_msg"&&p.type==="task_complete")ended=true;
    if(row.type!=="response_item")continue;
    if(p.type==="custom_tool_call"){
      const c=cellInfo(p.input);
      if(!["exec","functions.exec"].includes(p.name)){opaque++;continue;}
      if(!c.plan||c.plan.length!==c.staticCalls||!c.plan.length)opaque++;
      literal.push(...(c.plan??c.literals));
    }else if(p.type==="function_call"){
      let a;try{a=JSON.parse(p.arguments);}catch{opaque++;continue;}
      if(["exec_command","functions.exec_command"].includes(p.name)&&typeof a.cmd==="string")literal.push({cmd:a.cmd,workdir:a.workdir,cwdKnown:true});
      else if(/^mcp__mana__/.test(p.name))pendingMcp.push(p.name.replace(/^mcp__mana__/,""));
      else opaque++;
    }else if(!["message","reasoning","function_call_output","custom_tool_call_output"].includes(p.type))opaque++;
  }
  if(!session)throw Error("Missing session identity");
  const mcp=events.filter(e=>e.type==="item.completed"&&e.item?.type==="mcp_tool_call").map(e=>e.item.tool);
  if(JSON.stringify(mcp)!==JSON.stringify(pendingMcp))opaque++;
  if(!ended||literal.length!==observed.length)opaque++;
  const bindings=new Map();
  for(const [i,e] of observed.entries()){
    const c=literal[i],display=e.item.command;
    if(!c||!c.cwdKnown||!(c.cmd===display||c.cmd===displayedPowerShell(display))||typeof c.workdir!=="string"||!path.isAbsolute(c.workdir)){opaque++;continue;}
    if(e.item.cwd&&path.relative(c.workdir,e.item.cwd)){opaque++;continue;}
    bindings.set(e,c.workdir);
  }
  const enriched=events.map(e=>bindings.has(e)?{...e,item:{...e.item,cwd:bindings.get(e)}}:e);
  const review=await auditAccess(enriched,{cell:trial.dir,packageRoot:trial.dir,complete:complete&&opaque===0});
  return {review:{...review,unverifiedOperations:opaque,boundCommands:bindings.size},events:enriched};
}

/** Copy only the rollout linked to this specific completed job, before any subsequent arm can launch. */
export async function archiveRollout(bin,events,trial,complete,slot){
  const starts=events.filter(e=>e.type==="thread.started");if(starts.length!==1)throw Error("Missing unique thread");
  const id=starts[0].thread_id,file=await inspectAccount(bin,id),real=await fs.realpath(file),stat=await fs.stat(real);
  if(!path.isAbsolute(file)||path.relative(real,file)||!path.basename(file).endsWith("-"+id+".jsonl")||stat.size>64*1024**2)throw Error("Unexpected rollout");
  const dest=path.join(evidencePath,"session-"+slot+".jsonl");
  await fs.copyFile(real,dest,fs.constants.COPYFILE_EXCL);
  const bytes=await fs.stat(dest);if(stat.size!==bytes.size)throw Error("Incomplete rollout copy");
  const a=await auditRollout(transcriptRows(dest,{size:bytes.size}),events,trial,complete,id);
  return {...a,sha256:sha(await fs.readFile(dest))};
}
