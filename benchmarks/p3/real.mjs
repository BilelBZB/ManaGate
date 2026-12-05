/** Owner-approved, single-cell entry. The dry runner never imports this module. */
import fs from "node:fs/promises";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import readline from "node:readline";
import {randomUUID} from "node:crypto";
import {repo,fingerprint,sha} from "./storage.mjs";
import {prepare,verify,mavenTest,snapshot} from "./verifier.mjs";
import {activate} from "./treatment.mjs";
import {providerLedger,matrix,reserve,settle} from "./budget.mjs";
import {measure,verdict} from "./metrics.mjs";
import {probeIsolation,profileArgs} from "./isolation.mjs";
import {preflight} from "./owner-preflight.mjs";
import {boundUsage,gradeStopped,runAudited} from "./post-access.mjs";
import {isSealed,publicInputs,qualifyPrivateWork} from "./sealed.mjs";
import {graderPreflight} from "./grader-sandbox.mjs";
import {qualifiesRehearsal} from "./rehearsal-plan.mjs";
import {inspectAccount} from "./account.mjs";
import {clientEnv} from "./env.mjs";

const audited=process.argv[2]==="--post-access";
const id=process.argv[audited?3:2],slot=matrix.find(m=>m.id===id);
if(process.argv.length!==(audited?4:3)||!slot||process.env.MANA_PROVIDER_APPROVED_CELL!==id||process.env.MANA_P3_SUBSCRIPTION!=="included")throw Error("One approved matrix cell and an included-subscription budget are required");
const ledgerFile=providerLedger(),output=path.join(repo,".mana-validation/p3"),tail=process.env.MANA_P3_TAIL,bin=process.env.MANA_P3_CODEX;
const controlEnv=clientEnv();
const old=await fs.readFile(ledgerFile,"utf8").then(JSON.parse).catch(e=>{if(e.code==="ENOENT")return {launches:[]};throw e;});
const replacement=slot.arm==="reserve"?old.launches.find(r=>r.id===process.env.MANA_P3_REPLACES&&r.reason==="harness-failure"&&!r.valid):null;
const mission=slot.mission??replacement?.mission,improved=process.env.MANA_P3_IMPROVED;
const arm=slot.arm==="reserve"?replacement?.arm:slot.arm==="HX"?improved:slot.arm;
if(!isSealed(mission))throw Error("Public historical missions are retired from provider trials");
// This combined launcher shares its OS identity with the evaluated client. The private
// rehearsal and Git history are readable to that identity even with a workspace write sandbox.
if(!audited&&await fs.lstat(path.join(repo,".git")).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;})){
  throw Error("Provider blocked: separate cell identity and isolated post-cell grader required");
}
const head=await requireQualification();
const trial=await prepare(mission,tail);
if(audited){
  if(!process.env.MANA_P3_CELL_ROOT)throw Error("Owner campaign requires the qualified off-profile layout");
  const boundary=await graderPreflight(trial.dir);
  await fs.writeFile(path.join(output,"grader-boundary-"+id+"-"+randomUUID()+".json"),JSON.stringify(boundary),{flag:"wx"});
  if(!boundary.passed)throw Error("HARNESS_ERROR before reservation: grader confinement not qualified");
  await qualifyPrivateWork(trial.dir);
}
if(!audited){
  const iso=await probeIsolation(bin,trial.dir,tail);
  if(!iso.passed)throw Error("Cell blocked before reservation: external private sentinels must be unreadable");
}
const cli=process.env.MANA_P3_INSTALLED_CLI;
if(!cli||!path.isAbsolute(cli))throw Error("Supply the qualified extracted CLI");
const packageRoot=await fs.realpath(path.join(path.dirname(cli),"../.."));
if(await fs.stat(path.join(packageRoot,"benchmarks/p3/verifier.mjs")).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;}))throw Error("An evaluated client must not see the verifier package");
const tools=[packageRoot,process.env.MANA_P3_RTK];
const challenge=audited?null:await probeIsolation(bin,(await prepare(mission,tail)).dir,tail,tools);
if(challenge&&!challenge.passed)throw Error("Treatment paths invalidate confinement");
const node=process.env.MANA_P3_NODE??process.execPath;
const profile=challenge?.profile??profileArgs([node,tail,process.env.JAVA_HOME,process.env.MANA_P3_MAVEN,...tools]);
function confined(dir,exe,args){return {bin,args:["sandbox","--include-managed-config","-C",dir,...profile,"-P","p3","--",exe,...args],env:controlEnv};}
const check=await preflight(trial,tail,confined);
await fs.writeFile(path.join(output,"preflight-"+id+"-"+randomUUID()+".json"),JSON.stringify(check),{flag:"wx"});
if(!check.ready)throw Error("Cell blocked before reservation: cache or public Maven assertion not qualified");
const login=spawnSync(bin,["login","status"],{env:controlEnv,encoding:"utf8",timeout:10000,windowsHide:true});
if(login.status!==0||!/logged in using chatgpt/i.test(login.stdout+login.stderr))throw Error("ChatGPT login required");
const account=await inspectAccount(bin),model=process.env.MANA_P3_MODEL,effort="medium";
if(account.account!=="chatgpt"||account.creditsAvailable!==false||!account.models.some(m=>m.model===model&&m.efforts?.includes(effort)))throw Error("Included quota, model or effort not established");
if(!account.windows.length||account.windows.some(w=>w.remainingPercent<35))throw Error("Insufficient verified quota reserve for qualification");
const before=await fingerprint(tail),treatment=await activate(arm,trial,{cli}),events=[];
let reserved=false,usage=null,finished=false,start=0;
try{
  const args=["exec",...(audited?[]:["--ephemeral"]),"--json","-C",trial.dir,"-m",model,...profile,
    "-c",'model_reasoning_effort="medium"',"-c",'features.memories=false',"-c",'agents.enabled=false'];
  if(audited)for(const key of ["PATH","JAVA_HOME","MAVEN_OPTS","JAVA_TOOL_OPTIONS","MAVEN_SKIP_RC","TEMP","TMP"]){
    args.push("-c","shell_environment_policy.set."+key+"="+JSON.stringify(treatment.env[key]));
  }
  if(arm.startsWith("H")){
    const mcp=confined(trial.dir,node,[cli,"mcp"]);
    args.push("-c","mcp_servers.mana.command="+JSON.stringify(bin),"-c","mcp_servers.mana.args="+JSON.stringify(mcp.args));
    for(const k of ["MANA_HOME","MANA_MCP_PROFILE","MANA_MCP_ROOT","MANA_CONTEXT_ID","MANA_P3_DISCOVERY"]){
      if(treatment.env[k])args.push("-c","mcp_servers.mana.env."+k+"="+JSON.stringify(treatment.env[k]));
    }
  }
  const overrides=[];
  if(audited){
    // Enumerate names locally. Never publish account configuration or inherit unrelated MCP servers.
    const raw=spawnSync(bin,["-C",trial.dir,"mcp","list","--json"],{cwd:trial.dir,env:controlEnv,encoding:"utf8",timeout:20000,windowsHide:true});
    if(raw.status!==0)throw Error("Cannot inventory configured MCPs");
    for(const s of JSON.parse(raw.stdout)){
      if(!/^[a-zA-Z0-9_-]+$/.test(s.name))throw Error("Unsupported server name");
      if(s.name!=="mana"||!arm.startsWith("H"))args.push("-c","mcp_servers."+s.name+".enabled=false");
    }
    args.push("--ignore-user-config","-P","p3");
  }
  for(let n=0;n<args.length;n++){if(args[n]==="-c")overrides.push("-c",args[++n]);}
  const reviewed=spawnSync(bin,["-C",trial.dir,...overrides,"mcp","list","--json"],{cwd:trial.dir,env:treatment.env,encoding:"utf8",timeout:20000,windowsHide:true});
  if(reviewed.status!==0)throw Error("Could not verify cell MCP exposure");
  const servers=JSON.parse(reviewed.stdout).filter(s=>s.enabled!==false).map(s=>s.name);
  if(JSON.stringify(servers)!==JSON.stringify(arm.startsWith("H")?["mana"]:[]))throw Error("Unexpected active MCP servers");
  args.push((await publicInputs(mission))["MISSION.md"]);
  if(audited)trial.manifest=await snapshot(trial.dir);
  await reserve(ledgerFile,id,process.env.MANA_PROVIDER_APPROVED_CELL,{allow:true,accountVerified:true,quotaSafe:true,isolated:!audited,protocol:audited?"post-access-v1":"isolation",auditReady:audited,improved,replaces:replacement?.id});
  reserved=true;start=performance.now();
  let audit=null,interrupted=false,denied=false,invalid=false;
  if(audited){
    audit=await runAudited(bin,args,trial,treatment,output,packageRoot,id);
    for(const row of audit.events)events.push(row);
    interrupted=!audit.complete;
  }else{
  const child=spawn(bin,args,{cwd:trial.dir,env:treatment.env,stdio:["ignore","pipe","ignore"],windowsHide:true});
  const exit=new Promise((resolve,reject)=>{child.on("error",reject);child.on("close",resolve);});exit.catch(()=>{});
  const timer=setTimeout(()=>child.kill(),15*60*1000),lines=readline.createInterface({input:child.stdout});
  let sum=0,bytes=0;
  try{
    for await(const line of lines){
      bytes+=Buffer.byteLength(line);if(bytes>32*1024**2){interrupted=true;child.kill();break;}
      let event;try{event=JSON.parse(line);}catch{invalid=true;continue;}
      if(event.type==="turn.completed"){sum+=(event.usage?.input_tokens??0)+(event.usage?.output_tokens??0);
        if(sum>=400000){interrupted=true;child.kill();}}
      if(event.type==="turn.failed"||event.type==="error"){interrupted=true;if(/permission|denied/i.test(JSON.stringify(event)))denied=true;}
      events.push(event);
    }
    const code=await exit;if(code!==0)interrupted=true;
  }finally{clearTimeout(timer);lines.close();if(child.exitCode===null&&child.signalCode===null)child.kill();await exit.catch(()=>{});}
  }
  const metrics=await measure(events,trial.dir);usage=metrics.provider?.total??null;
  if(audited&&audit.drained){
    const measured=await boundUsage(bin,events,trial,args.at(-1)).catch(()=>null);
    if(measured){
      if(usage!==null&&measured.total!==usage)metrics.reason="rollout-exec-disagreement";
      else if(measured.total!==null){metrics.provider=measured;metrics.reason=null;usage=measured.total;}
    }
  }
  if(invalid)metrics.reason="inconsistent-transcript";
  if(metrics.provider&&(!metrics.provider.models.includes(model)||!metrics.provider.efforts.includes(effort)))metrics.reason??="served-configuration-unverified";
  let verification;
  if(audited){
    verification=audit.drained?await gradeStopped(trial,mission,tail,confined,true):{passed:null,environmentFailure:"job-drain-unverified"};
    await treatment.close({retain:true});
  }else{await treatment.close();verification=await verify(trial,mission,tail,confined);}
  finished=true;
  const cacheIntact=before.sha256===(await fingerprint(tail)).sha256;
  const result=verdict(arm,{metrics,verification,available:true,activated:true,denied,interrupted,cacheIntact});
  const {armEvidence}=await import("../arm-evidence.mjs");
  const local=await armEvidence(arm==="N"?"A":arm==="R"?"B":"E",treatment.home);
  const receipt={format:"mana.p3.v1",kind:"provider",id,arm,mission,requested:{model,effort},version:spawnSync(bin,["--version"],{encoding:"utf8",env:controlEnv}).stdout?.trim(),
    revision:trial.revision,wallMs:performance.now()-start,metrics,result,quotaBefore:account.windows,
    costs:{instructionTokens:treatment.instructionTokens,schemaTokens:treatment.schemaTokens,retrievalTokens:local.retrievalTokens??null,observations:local.observations?.length??null}};
  if(audited){
    const served=metrics.provider;
    const product=(await fingerprint(packageRoot)).sha256;
    const verifier=sha(Buffer.concat(await Promise.all(["sealed.mjs","stage-grader.mjs","verifier.mjs"]
      .map(name=>fs.readFile(new URL(name,import.meta.url))))));
    receipt.identity={client:"codex",clientVersion:receipt.version,mission,fixture:trial.revision,
      model:served?.models?.length===1?served.models[0]:null,effort:served?.efforts?.length===1?served.efforts[0]:null,
      product,commonConfig:sha(JSON.stringify([model,effort,profile,before.sha256])),
      verifier,pair:id[0],repetition:id[0]==="A"?1:2,
      treatmentVersion:arm==="N"?receipt.version:arm==="R"?sha(await fs.readFile(treatment.rtk)):product};
    Object.assign(receipt,{client:"codex",head,complete:audit.complete,access:audit.access,verification,timedOut:audit.timedOut,
      journalSha:audit.journalSha,processes:audit.processes});
    receipt.costs.permanentTokens=treatment.instructionTokens+treatment.schemaTokens;
    if(audit.access.status!=="OK"){result.valid=false;result.reason=audit.access.status;}
  }
  await fs.writeFile(path.join(output,"provider-"+(audited?"codex-":"")+id+".json"),JSON.stringify(receipt,null,2),{flag:"wx",mode:0o600});
  await settle(ledgerFile,id,{tokens:usage,valid:result.valid,reason:result.reason});reserved=false;
  console.log(JSON.stringify({id,valid:result.valid,success:result.functionalSuccess,observed:result.observed,tokens:usage}));
}finally{
  try{if(!finished)await treatment.close({retain:audited});}finally{if(reserved)await settle(ledgerFile,id,{tokens:usage,valid:false,reason:"harness-failure"});}
}

/** A reservation needs a clean full receipt and a complete five-arm rehearsal, both for this exact source revision. */
async function requireQualification(){
  const base=path.join(repo,".mana-validation"),safe="safe.directory="+path.resolve(repo).replaceAll("\\","/");
  const git=(...args)=>{const r=spawnSync("git",["-c",safe,"-C",repo,...args],{encoding:"utf8"});if(r.status!==0)throw Error("Git check failed");return r.stdout.trim();};
  if(git("status","--porcelain"))throw Error("Qualification requires clean sources");
  const head=git("rev-parse","HEAD");let full=false,dry=false;
  for(const entry of await fs.readdir(base,{withFileTypes:true})){if(!entry.isDirectory()||!/^20/.test(entry.name))continue;
    const r=await fs.readFile(path.join(base,entry.name,"report.json"),"utf8").then(JSON.parse).catch(()=>null);if(r?.profile==="full"&&r.status==="passed"&&r.head===head&&!r.dirty){full=true;break;}}
  for(const f of await fs.readdir(output)){if(!/^dry-\d+\.json$/.test(f))continue;const r=JSON.parse(await fs.readFile(path.join(output,f),"utf8"));
    if(qualifiesRehearsal(r,head)&&(!audited||r.layout==="off-profile-v1")){dry=true;break;}}
  if(!full||!dry)throw Error("Missing qualification receipts");
  return head;
}
