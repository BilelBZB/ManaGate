/** Owner-approved, one-cell comprehension runner. Evaluates response data after job drainage. */
import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {inputs,createCell,mission,prompt,protocol} from "./fixture.mjs";
import {grade} from "./score.mjs";
import {boundary} from "./boundary.mjs";
import {clientArgs} from "./client.mjs";
import {qualifies} from "./receipt.mjs";
import {fullReadCosts,retrievalCost} from "./activity.mjs";
import {inspectAccount} from "../account.mjs";
import {clientEnv} from "../env.mjs";
import {measure,verdict} from "../metrics.mjs";
import {runAudited,boundUsage} from "../post-access.mjs";
import {coherent,pairKey} from "../qualification.mjs";
import {providerLedger,reserve,settle,matrix} from "../budget.mjs";
import {repo,sha,fingerprint} from "../storage.mjs";

const head=execFileSync("git",["rev-parse","HEAD"],{cwd:repo,encoding:"utf8"}).trim();
const root=path.join(repo,".mana-validation"),output=path.join(root,"p3"),id=process.argv[2];
if(process.argv.length!==3||!/^([AB][123])$/.test(id)||process.env.MANA_PROVIDER_APPROVED_CELL!==id||
  process.env.MANA_P3A_REVIEWED_HEAD!==head||process.env.MANA_P3_SUBSCRIPTION!=="included")throw Error("Reviewed HEAD, approved cell and included subscription required");
if(execFileSync("git",["status","--porcelain"],{cwd:repo}).length)throw Error("Dirty candidate");
const json=async file=>JSON.parse(await fs.readFile(file,"utf8"));
let full=false,dry=false;
for(const d of await fs.readdir(root,{withFileTypes:true})){
  if(d.isDirectory()&&/^20/.test(d.name)){
    const r=await json(path.join(root,d.name,"report.json")).catch(()=>null);
    if(r?.profile==="full"&&!r.dirty&&r.head===head&&r.status==="passed")full=true;
  }
}
for(const n of (await fs.readdir(output)).sort().reverse()){
  if(!/^comprehension-dry-\d+\.json$/.test(n))continue;
  const r=await json(path.join(output,n));
  if(r.head===head){dry=qualifies(r,head,protocol);break;}
}
if(!full||!dry)throw Error("Missing green qualification and vault receipt for this HEAD");
const source=await inputs(),trial=await createCell(source),arm=matrix.find(m=>m.id===id).arm;
const {config,treatment,receipt:guard}=await boundary(trial,arm);
let reserved=false,tokens=null;
try{
  const model=process.env.MANA_P3_MODEL,effort="medium";
  const run=args=>execFileSync(config.bin,args,{env:clientEnv(),encoding:"utf8",timeout:20000,stdio:["ignore","pipe","pipe"]}).trim();
  // login status may use stderr; use the typed account and quota response as independent proof.
  const {spawnSync}=await import("node:child_process");
  const login=spawnSync(config.bin,["login","status"],{env:clientEnv(),encoding:"utf8",timeout:20000});
  if(login.status!==0||!/logged in using chatgpt/i.test(login.stdout+login.stderr))throw Error("ChatGPT account login required");
  const account=await inspectAccount(config.bin);
  if(account.account!=="chatgpt"||account.creditsAvailable!==false||!account.windows.length||!account.windows.every(w=>w.remainingPercent>=35)||
    !account.models.some(m=>m.model===model&&m.efforts.includes(effort)))throw Error("Subscription, quota or served configuration unavailable");
  const version=run(["--version"]),product=(await fingerprint(config.packageRoot)).sha256;
  const commonConfig=sha(JSON.stringify([protocol,model,effort,prompt,config.profile,version]));
  const args=clientArgs(trial,arm,config,treatment,model);
  const identity={client:"codex",clientVersion:version,mission,fixture:source.revision,model,effort,product,commonConfig,
    verifier:sha(await fs.readFile(new URL("./score.mjs",import.meta.url))),pair:id[0],repetition:id[0]==="A"?1:2,
    treatmentVersion:arm==="N"?version:arm==="R"?sha(await fs.readFile(treatment.rtk)):product};
  for(const slot of matrix.slice(0,matrix.findIndex(m=>m.id===id))){
    const old=await json(path.join(output,"comprehension-codex-"+slot.id+".json"));
    if(old.head!==head||old.identity.commonConfig!==commonConfig||old.identity.product!==product||old.identity.verifier!==identity.verifier||
      id.startsWith("B")&&!old.result.valid)throw Error("Incomparable previous cell");
  }
  await reserve(providerLedger(),id,id,{allow:true,accountVerified:true,quotaSafe:true,protocol:"comprehension-v1",auditReady:true,vaultPassed:guard.passed});
  reserved=true;const start=performance.now();
  const audit=await runAudited(config.bin,args,trial,treatment,output,config.packageRoot,id);
  const wallMs=performance.now()-start;
  const metrics=await measure(audit.events,trial.dir);tokens=metrics.provider?.total??null;
  const bound=audit.drained?await boundUsage(config.bin,audit.events,trial,prompt).catch(()=>null):null;
  if(bound&&coherent(bound)&&(tokens===null||tokens===bound.total)){
    metrics.provider=bound;tokens=bound.total;
    if(metrics.reason==="missing-counters")metrics.reason=null;
  }else metrics.reason??="unverified-or-conflicting-provider-usage";
  if(JSON.stringify(bound?.models)!==JSON.stringify([model])||JSON.stringify(bound?.efforts)!==JSON.stringify([effort]))metrics.reason??="served-configuration-mismatch";
  const last=audit.events.filter(e=>e.type==="item.completed"&&e.item?.type==="agent_message").at(-1)?.item?.text;
  const verification=audit.drained?grade(last,source.files,source.oracle.questions):{passed:null,environmentFailure:"job-drain-unverified"};
  if(metrics.activity.fileEdits>0)metrics.reason??="source-only-mission-edit";
  const result=verdict(arm,{metrics,verification,available:true,activated:true,interrupted:!audit.complete});
  if(audit.access.status!=="OK"){result.valid=false;result.reason=audit.access.status;}
  if(!pairKey(identity))throw Error("Missing pairing identity");
  const reads=await fullReadCosts(audit.events,trial.dir,source.files);
  const retrievalTokens=audit.complete?await retrievalCost(audit.events,metrics.activity):null;
  const permanentTokens=treatment.instructionTokens+treatment.schemaTokens;
  const r={kind:"provider",id,client:"codex",head,mission,arm,identity,revision:source.revision,version,metrics,reads,result,verification,
    wallMs,complete:audit.complete,access:audit.access,timedOut:audit.timedOut,guard,journalSha:audit.journalSha,
    costs:{permanentTokens,retrievalTokens,instructionTokens:treatment.instructionTokens,schemaTokens:treatment.schemaTokens}};
  await fs.writeFile(path.join(output,"comprehension-codex-"+id+".json"),JSON.stringify(r),{flag:"wx"});
  await settle(providerLedger(),id,{tokens,valid:result.valid,reason:result.reason});reserved=false;
  console.log(JSON.stringify({id,arm,valid:result.valid,quality:verification.supported,tokens}));
}finally{
  try{await treatment.close({retain:true});}finally{if(reserved)await settle(providerLedger(),id,{tokens,valid:false,reason:"harness-failure"});}
}
