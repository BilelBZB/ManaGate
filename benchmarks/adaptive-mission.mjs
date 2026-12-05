import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import spawn from "cross-spawn";
import {configureMaven,fingerprint} from "./p3/storage.mjs";
import {trialFingerprint} from "./attach-stock-rollout.mjs";
import {stockPreflight} from "./stock-preflight.mjs";
import {armEvidence} from "./arm-evidence.mjs";
import {createHash} from "node:crypto";
import {performance} from "node:perf_hooks";

const project=fileURLToPath(new URL("../",import.meta.url));
const cache=path.join(project,".tmp-dist");
const seed=path.resolve(process.env.MANA_P3_TAIL??path.join(cache,"adaptive-maven-seed"));
const operational=process.argv.includes("--operational");
const profiles={N:"native",R:"rtk",M:"minimal",H:"adaptive"};
const orders=operational?["NRMH","RMHN","MHNR"]:["ABE","BEA","EAB"];
const selected=process.argv.slice(2).find(arg=>arg.startsWith("--cell="))?.slice(7);
if(selected!==undefined && !(operational?/^gpt-6\.2-(?:sol|astra):[123]:[NRMH]$/:/^gpt-6\.2-(?:sol|astra):[123]:[ABE]$/).test(selected))throw Error("Invalid model:repeat:arm cell");
if(process.argv.includes("--interactive")&&!selected)throw Error("--interactive requires --cell=model:repeat:arm");
if(!selected || process.env.MANA_PROVIDER_APPROVED_CELL!==selected)throw Error("One explicitly budgeted cell is required. Set MANA_PROVIDER_APPROVED_CELL to the authorized --cell value.");
const rtk=path.resolve(process.env.MANA_BENCH_RTK??path.join(cache,"rtk-benchmark/bin/rtk.exe"));
await fs.mkdir(cache,{recursive:true});
const campaign=await fs.mkdtemp(path.join(cache,"adaptive-campaign-"));
const prompt="Work only in this synthetic stock project. Implement end to end: clamp available stock to zero, preserve SQL NULL for unknown inputs, return backordered=(reserved>onHand) in Spring and SQL. Angular displays Unknown for null and 0 for zero; add public input backordered and getter backorderLabel returning Backordered, Available or Unknown. Change only StockController.java, availability.sql and stock.component.ts. Use node check.mjs spring, angular and sql to reproduce and verify. Keep normal client approvals. If a necessary operation is blocked by policy, report it and stop. No external services.";
const sha=s=>createHash("sha256").update(s).digest("hex");
async function run(command,args,cwd,env,log){
  const child=spawn(command,args,{cwd,env,stdio:["ignore","pipe","pipe"],windowsHide:true});
  const chunks=[],errors=[];
  child.stdout.on("data",b=>chunks.push(b));child.stderr.on("data",b=>errors.push(b));
  const code=await new Promise((ok,fail)=>{child.once("error",fail);child.once("close",ok);});
  const out=Buffer.concat(chunks).toString();
  if(log)await fs.writeFile(log,out);
  return {code,out,error:Buffer.concat(errors).toString()};
}
const allowed=["src/main/java/bench/StockController.java","ui/stock.component.ts","availability.sql"];
for(const model of ["gpt-6.2-sol","gpt-6.2-astra"])for(const [i,order] of orders.entries())for(const label of order){
  const arm=operational?({N:"A",R:"B",M:"M",H:"H"})[label]:label;
  if(selected && selected!==model+":"+(i+1)+":"+label)continue;
  const space=await fs.statfs(cache);
  if(space.bavail*space.bsize<10*1024**3)throw Error("Disk floor reached before next trial");
  const deps=process.env.MANA_BENCH_READONLY_NODE;
  if(!deps)throw Error("Historical multistack trial requires MANA_BENCH_READONLY_NODE on a verified read-only volume; use the Java P3 fixture otherwise");
  const guard=await run(process.env.PYTHON??(process.platform==="win32"?"py":"python3"),["-B","benchmarks/p3/immutable-volume.py",deps],project,process.env);
  if(guard.code!==0)throw Error("Shared Node dependency volume is writable or unverified");
  const before=await Promise.all([fingerprint(seed),fingerprint(deps)]);
  const prep=await run(process.execPath,["benchmarks/prepare-stock.mjs","--external"],project,process.env);
  if(prep.code)throw Error(prep.error);
  const {trial,revision}=JSON.parse(prep.out);
  await configureMaven(trial,seed);
  await fs.symlink(await fs.realpath(deps),path.join(trial,"ui/node_modules"),process.platform==="win32"?"junction":"dir");
  async function checkCaches(){const after=await Promise.all([fingerprint(seed),fingerprint(deps)]);if(JSON.stringify(after)!==JSON.stringify(before))throw Error("Shared dependency cache changed; stop campaign");}
  await fs.appendFile(path.join(trial,".git/info/exclude"),"\n.p3-m2/\n.mvn/\n.mana/\n");
  const readiness=await stockPreflight(trial,process.env);
  await fs.writeFile(path.join(campaign,model+"-"+(i+1)+arm+".readiness.json"),JSON.stringify(readiness));
  if(!readiness.ready)throw Error("Readiness failed before provider call. Evidence: "+campaign);
  const evidence=path.join(trial,".mana");await fs.mkdir(evidence);
  const env={...process.env,MANA_BENCH_NATIVE:process.env.MANA_BENCH_NATIVE,MANA_BENCH_ARM:arm,MANA_BENCH_MAVEN_CACHE:seed,MANA_BENCH_READONLY_NODE:deps,MANA_BENCH_CLI:path.join(project,"dist/cli/index.js"),MANA_BENCH_RTK:rtk,MANA_HOME:evidence,
    MANA_CONTEXT_ID:path.basename(trial),RTK_DB_PATH:path.join(evidence,"rtk.db"),RTK_RECALL_DB:path.join(evidence,"recall.db")};
  if(operational){delete env.MANA_RENDERER;delete env.MANA_MAVEN_RENDERER;}
  if(arm==="H")env.MANA_RENDERER="native";
  const settings=Object.fromEntries(Object.entries(env).filter(([k])=>k.startsWith("MANA_")||k.startsWith("RTK_")).filter(([k])=>["MANA_RENDERER","MANA_BENCH_NATIVE","MANA_BENCH_ARM","MANA_BENCH_CLI","MANA_BENCH_RTK","MANA_HOME","MANA_CONTEXT_ID","RTK_DB_PATH","RTK_RECALL_DB"].includes(k)));
  await fs.writeFile(path.join(evidence,"arm.json"),JSON.stringify(settings));
  const protectedFiles=[path.join(trial,".mvn/maven.config"),path.join(evidence,"arm.json")];
  const digestSettings=async()=>sha(Buffer.concat(await Promise.all(protectedFiles.map(f=>fs.readFile(f)))));
  const args=["exec","--ephemeral","-s","workspace-write","--json","-m",model,"-c",'model_reasoning_effort="low"'];
  if(operational && !process.argv.includes("--interactive"))args.push("--ignore-user-config");
  if(arm==="H"){
    const installed=path.resolve(env.MANA_BENCH_NATIVE);
    args.push("-c","mcp_servers.mana.command="+JSON.stringify(installed),"-c",'mcp_servers.mana.args=["mcp"]',"-c",'mcp_servers.mana.env.MANA_MCP_PROFILE="full"',"-c",'mcp_servers.mana.env.MANA_RENDERER="native"',"-c","mcp_servers.mana.env.MANA_HOME="+JSON.stringify(evidence));
  }
  if(arm==="E")args.push("-c",'mcp_servers.mana.command='+JSON.stringify(process.execPath),"-c",'mcp_servers.mana.args='+JSON.stringify([env.MANA_BENCH_CLI,"mcp"]),"-c",'mcp_servers.mana.env.MANA_MCP_PROFILE="full"',"-c","mcp_servers.mana.env.MANA_HOME="+JSON.stringify(evidence));
  if(arm==="M" || arm==="H"){
    await fs.access(env.MANA_BENCH_NATIVE);
    if(arm==="M"){
      const a=await run(env.MANA_BENCH_NATIVE,["activate","codex","--minimal"],trial,env);
      if(a.code)throw Error(a.error);
      await fs.appendFile(path.join(trial,".git/info/exclude"),"\nAGENTS.md\n");
    }
  }
  if(arm==="M")protectedFiles.push(path.join(trial,"AGENTS.md"));
  const settingsHash=await digestSettings();
  const log=path.join(campaign,model+"-"+(i+1)+arm+".jsonl");
  if(process.argv.includes("--interactive")){
    const options=args.slice(1).filter(x=>x!=="--ephemeral" && x!=="--json");
    console.log(JSON.stringify({trial,revision,promptSha:sha(prompt),model,arm,repeat:i+1}));
    const startedAt=new Date().toISOString();
    const child=spawn("codex",options.concat(prompt),{cwd:trial,env,stdio:"inherit"});
    const code=await new Promise((ok,fail)=>{child.once("close",ok);child.once("error",fail);});
    const endedAt=new Date().toISOString();
    const verify=await run(process.execPath,["benchmarks/verify-stock-extension.mjs",trial,"--share-deps"],project,env);
    await checkCaches();
    const settingsIntact=await digestSettings()===settingsHash;
    const treatment=await armEvidence(arm,evidence);
    const diff=await run("git",["status","--porcelain"],trial,env);
    const changesAllowed=diff.code===0 && diff.out.trimEnd().split(/\r?\n/).filter(Boolean).every(s=>allowed.includes(s.slice(3)));
    const row={profile:operational?profiles[label]:arm,mode:"interactive",trialSha:trialFingerprint(trial),startedAt,endedAt,wallMs:Date.parse(endedAt)-Date.parse(startedAt),cohort:operational?"native-alpha-1":"historic",model,effort:"low",promptSha:sha(prompt),revision,repeat:i+1,label,arm,clientExit:code,verifierExit:verify.code,settingsIntact,changesAllowed,treatment,providerTotal:null,success:code===0&&verify.code===0&&settingsIntact&&changesAllowed&&treatment.observed};
    const file=path.join(campaign,"results.jsonl");await fs.appendFile(file,JSON.stringify(row)+"\n");
    console.log(JSON.stringify({file,...row}));process.exitCode=row.success?0:1;break;
  }
  const start=performance.now();const agent=await run("codex",args.concat(prompt),trial,env,log);
  const wallMs=Math.round(performance.now()-start);
  if(agent.code!==0)console.error(agent.error.slice(-1200));
  const events=agent.out.split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
  const done=events.filter(e=>e.type==="turn.completed");
  const calls=events.filter(e=>e.type==="item.completed" && ["command_execution","mcp_tool_call"].includes(e.item?.type));
  const message=events.filter(e=>e.type==="item.completed"&&e.item?.type==="agent_message").at(-1)?.item.text??"";
  const stopped=/required approval|policy does not allow|verification incomplete|stopped.{0,50}boundary|access denial|verification (?:remains |was )?blocked|blocked by policy|policy blocked|read.only(?: workspace)?|denied|could not.*permission|cannot.*sandbox|read.only workspace/i.test(message);
  const diff=await run("git",["status","--porcelain"],trial,env);
  if(diff.code!==0)throw Error(diff.error);
  const changes=diff.out.trimEnd().split(/\r?\n/).filter(Boolean).map(s=>s.slice(3));
  const verify=await run(process.execPath,["benchmarks/verify-stock-extension.mjs",trial,"--share-deps"],project,env);
  await checkCaches();
  const settingsIntact=await digestSettings()===settingsHash;
  const treatment=await armEvidence(arm,evidence);
  const {observed}=treatment;
  const telemetry=done.length?await (await import("../dist/core/metrics/transcript.js")).transcriptMetrics(log):null;
  const record={profile:operational?profiles[label]:arm,cohort:operational?"native-alpha-1":"historic",label,coverage:telemetry?.execCoverage,providerTotal:telemetry?.providerTotal,revision,promptSha:sha(prompt),arm,repeat:i+1,model,effort:"low",wallMs,turns:done.length,usage:done.map(e=>e.usage),calls:calls.length,
    failedCalls:calls.filter(e=>e.item.exit_code!=null&&e.item.exit_code!==0).length,
    traceSha:sha(agent.out),clientExit:agent.code,verifierExit:verify.code,changesAllowed:changes.every(f=>allowed.includes(f)),settingsIntact,treatment,observed,clientReportedBlock:stopped,
    success:verify.code===0 && changes.every(f=>allowed.includes(f)) && settingsIntact && observed && !stopped && done.length>0 && agent.code===0};
  await fs.appendFile(path.join(campaign,"results.jsonl"),JSON.stringify(record)+"\n");
  console.log(JSON.stringify(record));
  if(stopped||agent.code!==0||!done.length||!observed||(!calls.length&&verify.code!==0))throw Error("Client or treatment unavailable. Local evidence: "+campaign);
}
