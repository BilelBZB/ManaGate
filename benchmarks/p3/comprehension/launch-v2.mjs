/** Owner-approved, one-cell comprehension runner. Collects response bytes after job drainage for external grading. */
import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createCell} from "./fixture.mjs";
import {sources,mission,prompt,protocol,protocolSha256,collect,qualifiesExternal,publishable} from "./external.mjs";
import {version} from "./external.mjs";
import {assertVault,archiveRollout,evidencePath,auditRulesDigest} from "./evidence-v3.mjs";
import {v3Matrix,v3Protocol} from "../budget.mjs";
import {externalBoundary} from "./boundary.mjs";
import {clientArgs} from "./client.mjs";
import {fullReadCosts,retrievalCost} from "./activity.mjs";
import {inspectAccount} from "../account.mjs";
import {clientEnv} from "../env.mjs";
import {measure,verdict} from "../metrics.mjs";
import {runAudited,boundUsage} from "../post-access.mjs";
import {coherent,pairKey} from "../qualification.mjs";
import {providerLedger,reserve,settle,standardMatrix} from "../budget.mjs";
import {repo,sha,fingerprint} from "../storage.mjs";

const v3=version==="v3",matrix=v3?v3Matrix:standardMatrix;
const tip=execFileSync("git",["rev-parse","HEAD"],{cwd:repo,encoding:"utf8"}).trim();
const head=process.env.MANA_P3A_REVIEWED_HEAD;
if(!/^[a-f0-9]{40}$/.test(head))throw Error("Qualified source SHA required");
execFileSync("git",["merge-base","--is-ancestor",head,tip],{cwd:repo});
const changes=execFileSync("git",["diff","--name-only",head,tip],{cwd:repo,encoding:"utf8"}).trim();
if(changes&&changes.split("\n").some(n=>!/^benchmarks\/results\/p3a-v2\/[CD]\/(?:[CD][123]\.answer\.(?:json|txt)|metrics\.json)$/.test(n)))throw Error("Source changed since qualification");
const root=path.join(repo,".mana-validation"),qualifications=path.join(root,"p3"),output=v3?evidencePath:qualifications,id=process.argv[2];
if(process.argv.length!==3||!matrix.some(m=>m.id===id)||process.env.MANA_PROVIDER_APPROVED_CELL!==id||
  process.env.MANA_P3_SUBSCRIPTION!=="included")throw Error("Reviewed HEAD, approved cell and included subscription required");
if(execFileSync("git",["status","--porcelain"],{cwd:repo}).length)throw Error("Dirty candidate");
const json=async file=>JSON.parse(await fs.readFile(file,"utf8"));
let full=false,dry=false;
for(const d of await fs.readdir(root,{withFileTypes:true})){
  if(d.isDirectory()&&/^20/.test(d.name)){
    const r=await json(path.join(root,d.name,"report.json")).catch(()=>null);
    if(["full","release"].includes(r?.profile)&&!r.dirty&&r.head===head&&r.status==="passed")full=true;
  }
}
for(const n of (await fs.readdir(qualifications)).sort().reverse()){
  if(!/^external-dry-\d+\.json$/.test(n))continue;
  const r=await json(path.join(qualifications,n));
  if(r.head===head&&r.protocolSha256===protocolSha256){dry=qualifiesExternal(r,head);break;}
}
if(!full||!dry)throw Error("Missing green qualification and external rehearsal for this HEAD");
const source=sources(),trial=await createCell(source),arm=matrix.find(m=>m.id===id).arm;
const {config,treatment,receipt:guard}=await externalBoundary(trial,arm);
let reserved=false,tokens=null;
try{
  const model=process.env.MANA_P3_MODEL,effort="medium";
  if(v3){if(await auditRulesDigest()!==protocol.accessRulesSha256)throw Error("Access rules differ from frozen protocol");guard.vault=await assertVault(trial,config);await fs.mkdir(output,{recursive:true});if(path.relative(output,await fs.realpath(output)))throw Error("Evidence directory mismatch");}
  const run=args=>execFileSync(config.bin,args,{env:clientEnv(),encoding:"utf8",timeout:20000,stdio:["ignore","pipe","pipe"]}).trim();
  // login status may use stderr; use the typed account and quota response as independent proof.
  const {spawnSync}=await import("node:child_process");
  const login=spawnSync(config.bin,["login","status"],{env:clientEnv(),encoding:"utf8",timeout:20000});
  if(login.status!==0||!/logged in using chatgpt/i.test(login.stdout+login.stderr))throw Error("ChatGPT account login required");
  const account=await inspectAccount(config.bin,undefined,trial.dir);
  if(account.account!=="chatgpt"||account.creditsAvailable!==false||!account.windows.length||!account.windows.every(w=>w.remainingPercent>=35)||
    !account.models.some(m=>m.model===model&&m.efforts.includes(effort)))throw Error("Subscription, quota or served configuration unavailable");
  const version=run(["--version"]),product=(await fingerprint(config.packageRoot)).sha256;
  if(v3&&(version!==protocol.clientVersion||model!==protocol.model||effort!==protocol.effort))throw Error("Frozen client configuration mismatch");
  const commonConfig=sha(JSON.stringify([protocol,model,effort,prompt,config.profile,version]));
  const args=clientArgs(trial,arm,config,treatment,model,prompt);
  const effectiveArgvSha256=sha(JSON.stringify(args));
  const identity={client:"codex",clientVersion:version,mission,fixture:source.revision,model,effort,product,commonConfig,
    verifier:sha(JSON.stringify([protocol.oracleSha256,protocolSha256,sha(await fs.readFile(new URL("./score.mjs",import.meta.url)))])),pair:id[0],repetition:v3||id[0]==="C"?1:2,
    treatmentVersion:arm==="N"?version:arm==="R"?sha(await fs.readFile(treatment.rtk)):product};
  for(const slot of matrix.slice(0,matrix.findIndex(m=>m.id===id))){
    const old=await json(path.join(output,"external-codex-"+slot.id+".json"));
    if(old.head!==head||old.identity.commonConfig!==commonConfig||old.identity.product!==product||old.identity.verifier!==identity.verifier||
      !old.complete||old.metrics.reason||old.access?.status==="INVALID_ACCESS"||old.timedOut||id.startsWith("D")&&!old.result.valid)throw Error("Incomparable previous cell");
  }
  await reserve(providerLedger(),id,id,{allow:true,accountVerified:true,quotaSafe:true,protocol:v3?v3Protocol:"comprehension-standard-v2",vaultDenied:v3&&guard.vault?.read==="denied",auditReady:true,externalProtocolQualified:dry&&guard.passed});
  reserved=true;const start=performance.now();
  const audit=await runAudited(config.bin,args,trial,treatment,output,config.packageRoot,id);
  const wallMs=performance.now()-start;
  let archiveSha256=null;
  if(v3&&audit.drained){
    try{const copy=await archiveRollout(config.bin,audit.events,trial,audit.complete,id);archiveSha256=copy.sha256;audit.events=copy.events;audit.access=copy.review;}
    catch{audit.access={status:audit.access.status==="INVALID_ACCESS"?"INVALID_ACCESS":"UNKNOWN",reasons:["missing-bound-session-archive"]};}
  }
  const metrics=await measure(audit.events,trial.dir);tokens=metrics.provider?.total??null;
  const bound=audit.drained?await boundUsage(config.bin,audit.events,trial,prompt).catch(()=>null):null;
  if(bound&&coherent(bound)&&(tokens===null||tokens===bound.total)){
    metrics.provider=bound;tokens=bound.total;
    if(metrics.reason==="missing-counters")metrics.reason=null;
  }else metrics.reason??="unverified-or-conflicting-provider-usage";
  if(JSON.stringify(bound?.models)!==JSON.stringify([model])||JSON.stringify(bound?.efforts)!==JSON.stringify([effort]))metrics.reason??="served-configuration-mismatch";
  const answer=collect(audit.events,audit.complete,source.files);
  const verification={passed:null,format:answer.format,grading:"external-pending"};
  if(answer.raw===null)metrics.reason??="original-answer-unavailable";
  if(metrics.activity.fileEdits>0)metrics.reason??="source-only-mission-edit";
  const result=verdict(arm,{metrics,verification,available:true,activated:true,interrupted:!audit.complete});
  if(audit.access.status!=="OK"){result.valid=false;result.reason=audit.access.status;}
  if((!audit.complete&&!audit.timedOut||v3&&!archiveSha256)&&audit.access.status!=="INVALID_ACCESS"){result.valid=false;result.reason="HARNESS_ERROR";}
  if(!pairKey(identity))throw Error("Missing pairing identity");
  const reads=await fullReadCosts(audit.events,trial.dir,source.files);
  const retrievalTokens=audit.complete?await retrievalCost(audit.events,metrics.activity):null;
  const permanentTokens=treatment.instructionTokens+treatment.schemaTokens;
  const r={kind:"provider",id,client:"codex",head,mission,arm,identity,revision:source.revision,version,metrics,reads,result,verification,
    wallMs,protocolSha256,oracleSha256:protocol.oracleSha256,answerSha256:answer.digest,complete:audit.complete,access:audit.access,timedOut:audit.timedOut,guard,journalSha:audit.journalSha,
    ...(v3?{archiveSha256,effectiveArgvSha256}:{}),costs:{permanentTokens,retrievalTokens,instructionTokens:treatment.instructionTokens,schemaTokens:treatment.schemaTokens}};
  if(v3&&answer.raw!==null)await fs.writeFile(path.join(output,"submission-"+id+".txt"),answer.raw,{flag:"wx",mode:0o600});
  if(answer.raw!==null&&publishable(answer.raw,source.files)){
    await fs.writeFile(path.join(output,"external-answer-"+id+".txt"),answer.raw,{flag:"wx",mode:0o600});
    r.answerPublic=true;
  }else r.answerPublic=false;
  await fs.writeFile(path.join(output,"external-codex-"+id+".json"),JSON.stringify(r),{flag:"wx"});
  await settle(providerLedger(),id,{tokens,valid:result.valid,reason:result.reason});reserved=false;
  console.log(JSON.stringify({id,arm,valid:result.valid,format:verification.format,grading:verification.grading,access:audit.access.status,tokens}));
}finally{
  try{await treatment.close({retain:true});}finally{if(reserved)await settle(providerLedger(),id,{tokens,valid:false,reason:"harness-failure"});}
}
