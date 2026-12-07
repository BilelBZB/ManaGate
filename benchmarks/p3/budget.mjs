import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {withFileLock} from "../../dist/core/locking/file-lock.js";
import {repo} from "./storage.mjs";

/** All linked worktrees spend the same twelve slots. */
export function providerLedger(){
  const common=execFileSync("git",["-c","safe.directory="+path.resolve(repo).replaceAll("\\","/"),"-C",repo,"rev-parse","--path-format=absolute","--git-common-dir"],{encoding:"utf8"}).trim();
  return path.join(path.dirname(common),".mana-validation/p3/provider-ledger.json");
}
export const matrix=[
  ["A1","N"],["A2","R"],["A3","H0"],["B1","H0"],["B2","R"],["B3","N"],
  ["Q1","H0"],["Q2","HX"],["Q3","HX"],["Q4","H0"],["S1","reserve"],["S2","reserve"]
].map(([id,arm],i)=>({id,arm,mission:i<6?"freight":i<10?"downtime":null}));
/** Fresh slot identities keep both historical attempts in the same global ledger. */
export const standardMatrix=matrix.slice(0,6).map(slot=>({...slot,id:slot.id.replace("A","C").replace("B","D"),mission:"initializr-comprehension-v2"}));
export const v3Protocol="comprehension-external-v3";
export const v3Matrix=["N","R","H0"].map((arm,i)=>({id:"V"+(i+1),arm,mission:"initializr-comprehension-v3"}));
const limit=12,alert=400000,total=4000000;
async function edit(file,update){
  return withFileLock(file+".lock",async()=>{
    let log;try{log=JSON.parse(await fs.readFile(file,"utf8"));}catch(e){if(e.code!=="ENOENT")throw e;log={version:1,launches:[]};}
    if(log.version!==1||!Array.isArray(log.launches)||new Set(log.launches.map(x=>(x.client??"codex")+":"+x.id)).size!==log.launches.length)throw Error("Invalid budget ledger");
    const result=update(log);const tmp=file+"."+randomUUID()+".tmp";
    await fs.writeFile(tmp,JSON.stringify(log,null,2)+"\n",{flag:"wx",mode:0o600});await fs.rename(tmp,file);return result;
  });
}

/** Reserve once, under a lock, before spawning. A crash or spawn failure still consumes the slot. */
export async function reserve(file,id,approval,controls){
  const v3=controls.protocol===v3Protocol,standard=controls.protocol==="comprehension-standard-v2",schedule=v3?v3Matrix:standard?standardMatrix:matrix;
  if(approval!==id||!schedule.some(m=>m.id===id)||controls.allow!==true)throw Error("Cell is not authorised");
  if(controls.protocol==="comprehension-v1")throw Error("Retired comprehension protocol");
  return edit(file,log=>{
    const client=controls.client??"codex",comprehension=v3||standard||controls.protocol==="comprehension-v2";
    const audited=comprehension||controls.protocol==="post-access-v1",entry=schedule.find(m=>m.id===id);
    if(comprehension&&(client!=="codex"||!(v3?/^V[123]$/:standard?/^[CD][123]$/:/^[AB][123]$/).test(id)||controls.externalProtocolQualified!==true))throw Error("Comprehension cell is not qualified");
    if(!["claude","codex"].includes(client)||client==="claude"&&!/^[AB][123]$/.test(id))throw Error("Unauthorised client or slot");
    const rows=log.launches.filter(r=>(r.client??"codex")===client);
    if(v3&&(!controls.vaultDenied||rows.some(r=>r.protocol===v3Protocol&&(!["finished"].includes(r.state)||["INVALID_ACCESS","HARNESS_ERROR","harness-failure"].includes(r.reason)))))throw Error("Protected evidence or previous cell failed");
    if(standard&&rows.some(r=>r.protocol===controls.protocol&&["HARNESS_ERROR","INVALID_ACCESS","harness-failure"].includes(r.reason)))throw Error("Final pilot stopped");
    if(rows.length>=(client==="claude"?6:limit)||rows.some(r=>r.id===id)||log.launches.some(r=>r.state==="reserved"))throw Error("Slot spent or unresolved reservation");
    if(!controls.accountVerified||!(controls.isolated||audited&&controls.auditReady===true)||!controls.quotaSafe)throw Error("Preflight failed");
    if(log.launches.reduce((s,r)=>s+(r.tokens??alert),0)+alert>total)throw Error("Insufficient token envelope");
    let arm=entry.arm,mission=v3?entry.mission:comprehension?"initializr-comprehension-v2":entry.mission,replaces=null;
    if(comprehension&&!v3&&rows.some(r=>(r.protocol!==controls.protocol&&!(standard&&r.protocol==="comprehension-v2"))||r.mission!==mission))throw Error("Cannot mix protocol cohorts");
    if(arm==="reserve"){
      const failed=rows.find(r=>r.id===controls.replaces&&r.valid===false&&r.reason==="harness-failure");
      if(!failed||rows.some(r=>r.replaces===failed.id))throw Error("Reserve requires a unique invalid harness cell");
      arm=failed.arm;mission=failed.mission;replaces=failed.id;
    }else{
      const prior=schedule.slice(0,schedule.indexOf(entry));
      const pilot=audited&&/^[ACV]/.test(id);
      if(prior.some(p=>!rows.some(r=>(r.id===p.id||r.replaces===p.id)&&r.state==="finished"&&(pilot?r.protocol===controls.protocol:r.valid===true))))throw Error("Missing comparable preceding cell");
      if(id[0]==="Q"&&!["H1","H2"].includes(controls.improved))throw Error("Document a selected experimental variant first");
      if(arm==="HX")arm=controls.improved;
      if(id[0]==="Q"&&rows.some(r=>r.id.startsWith("Q")&&r.improved!==controls.improved))throw Error("Adoption variant changed");
    }
    const row={id,client,protocol:controls.protocol??"isolation",arm,mission,replaces,improved:id[0]==="Q"?controls.improved:null,state:"reserved",pid:process.pid,at:new Date().toISOString()};
    log.launches.push(row);return row;
  });
}
export async function settle(file,id,data){
  if(data.tokens!==null&&(!Number.isSafeInteger(data.tokens)||data.tokens<0))throw Error("Invalid token count");
  return edit(file,log=>{
    const row=log.launches.find(r=>(r.client??"codex")===(data.client??"codex")&&r.id===id&&r.state==="reserved");if(!row)throw Error("No pending reservation");
    Object.assign(row,{state:"finished",tokens:data.tokens,valid:data.valid===true,reason:data.reason??null,finished:new Date().toISOString()});
  });
}
