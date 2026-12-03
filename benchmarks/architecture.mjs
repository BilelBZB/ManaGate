import fs from "node:fs/promises";
import path from "node:path";
import {createInterface} from "node:readline";
import {spawn,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {readResultPage} from "../dist/core/retrieval/page.js";
import {ResultStore} from "../dist/core/storage/store.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {redactSensitiveText} from "../dist/core/redaction/value.js";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";

const project=fileURLToPath(new URL("../",import.meta.url)),cli=path.join(project,"dist/cli/index.js");
await fs.mkdir(path.join(project,".tmp-dist"),{recursive:true});
const root=await fs.mkdtemp(path.join(process.env.MANA_VALIDATION_DIR??path.join(project,".tmp-dist"),"arch-")),repo=path.join(root,"corpus");
const kernel=process.env.MANA_COMPARE_KERNEL;
const arms=kernel?["native-git","rust-cli","rust-warm","cli","hybrid-cli","mcp","hybrid-mcp"]:["cli","mcp"];
if(kernel&&process.env.MANA_COMPARE_RTK)arms.push("rtk");
const count=Number(process.argv[2]??20);
if(!Number.isInteger(count)||count<2||count>50)throw Error("Choose 2..50 samples");
await fs.mkdir(repo);
const env={...process.env,MANA_HOME:path.join(root,"proofs"),MANA_SESSION_ID:"ARCH",MANA_CONTEXT_ID:"ARCH",MANA_CONTEXT_MODE:"minimal",RTK_DB_PATH:path.join(root,"history.db"),RTK_RECALL_DB:path.join(root,"recall.db"),CLAUDE_CONFIG_DIR:path.join(root,"rtk-config"),MANA_PROFILE_FILE:path.join(root,"timings.jsonl"),MANA_BENCH_SAMPLE:path.join(root,"process.jsonl"),LC_ALL:"C",NO_COLOR:"1",TERM:"dumb",GIT_CONFIG_GLOBAL:path.join(root,"empty"),GIT_CONFIG_NOSYSTEM:"1"};
function run(bin,args){const r=spawnSync(bin,args,{cwd:repo,env,encoding:"utf8",windowsHide:true,timeout:30000});if(r.status!==0)throw Error(bin+" failed "+(r.error?.message??r.stderr));return r.stdout;}
run("git",["init","-b","main"]);
run("git",["config","status.showUntrackedFiles","all"]);
run("git",["config","diff.context","12"]);
const file="Réservation client.java";
await fs.writeFile(path.join(repo,file),"class Stock {\n"+Array.from({length:100},(_,i)=>"  // stock detail "+i).join("\n")+"\n}\n");
run("git",["add","--",file]);run("git",["-c","user.name=Bench","-c","user.email=bench@example.invalid","commit","-m","fixture"]);
await fs.appendFile(path.join(repo,file),"// changed invoice\n");
for(const dir of ["orders","catalog","Angular components"]) {
  await fs.mkdir(path.join(repo,dir));
  for(const name of ["invoice parser","tax.v2","order summary","réservation","vendor-map","BillingTest","draft","stock.view"])await fs.writeFile(path.join(repo,dir,name+".ts"),"// synthetic\n");
}
if(kernel)await fs.appendFile(path.join(repo,file),"// SQLSTATE 40001 token=synthetic-redaction-probe\n");
const commands={status:["status"],diff:["diff"]};
const raw=Object.fromEntries(Object.entries(commands).map(([k,v])=>[k,run("git",v)]));
const sha=s=>createHash("sha256").update(s).digest("hex");
async function proofs(){
 let out=[];
 for(const id of await fs.readdir(path.join(env.MANA_HOME,"sessions")).catch(()=>[])){
  const dir=path.join(env.MANA_HOME,"sessions",id,"results");out.push(...(await fs.readdir(dir).catch(()=>[])).map(file=>path.join(dir,file)));
 }
 return out;
}
const jsonlines=async file=>(await fs.readFile(file,"utf8")).trim().split(/\r?\n/).map(x=>JSON.parse(x));
const rows=[];
function cold(argv,environment){
 const wrapped=kernel && process.platform==="linux" ? ["/usr/bin/time","-o",path.join(root,"usage"),"-f","%U %S %M","--",...argv] : process.platform==="win32" && process.env.MANA_BENCH_WINDOWS_USAGE ? [process.env.MANA_BENCH_WINDOWS_USAGE,path.join(root,"usage"),...argv] : argv;
 const result=spawnSync(wrapped[0],wrapped.slice(1),{cwd:repo,env:environment,encoding:"utf8",timeout:30000,windowsHide:true});
 if(result.status!==0)throw Error(result.error?.message??result.stderr);
 return result;
}
async function measure(arm,task,operation){
 const before=new Set(await proofs());
 const start=performance.now(),text=await operation(),ms=performance.now()-start;
 const timedCold = kernel && (process.platform==="linux" || (process.platform==="win32" && process.env.MANA_BENCH_WINDOWS_USAGE)) && (arm.endsWith("cli") || arm==="rtk" || arm==="native-git");
 const resource = timedCold ? (await fs.readFile(path.join(root,"usage"),"utf8")).trim().split(" ").map(Number) : null;
 const usage = !resource ? {} : process.platform==="win32" ? {processCpuMs:resource[0],sampledPeakWorkingSetBytes:resource[1]||null} : {treeCpuMs:(resource[0]+resource[1])*1000,peakRssKiB:resource[2]};
 const current=(await proofs()).filter(id=>!before.has(id));
 if(arm==="rtk"){
   if(current.length)throw Error("Reference modified Mana evidence");
   rows.push({arm,task,ms,...usage,tokens:await countTokens(text),critical:task==="diff"?text.includes("SQLSTATE 40001"):undefined,exposesSyntheticProbe:text.includes("synthetic-redaction-probe")});return;
 }
 if(arm==="native-git"){
   if(current.length||text!==raw[task])throw Error("Native control changed");
   rows.push({arm,task,ms,...usage,tokens:await countTokens(text)});return;
 }
 if(current.length!==1)throw Error(arm+" expected one retained proof");
 const dir=current[0],streams=await Promise.all(["stdout.log","stderr.log"].map(f=>fs.readFile(path.join(dir,f),"utf8")));
 if(arm==="rust-cli"||arm==="rust-warm"){
   const meta=JSON.parse(await fs.readFile(path.join(dir,"metadata.json"),"utf8"));
   if(meta.rawSha256!==sha(sha(streams[0])+":"+sha(streams[1])))throw Error("Native hash mismatch");
   for(const [i,stream] of ["stdout","stderr"].entries())if(run(kernel,["recall",path.basename(dir),stream])!==streams[i])throw Error("Native recovery mismatch");
   const page=await readResultPage("LAB",path.basename(dir),"stdout",0,16384,new ResultStore(env.MANA_HOME));
   if(page.text!==streams[0]||page.nextOffset!==null)throw Error("Cross-runtime page mismatch");
   if(task==="diff" && !run(kernel,["preview",path.basename(dir),"stdout","30"]).includes("SQLSTATE 40001"))throw Error("Native aged preview lost critical evidence");
 }
 const valid=streams[0]===redactSensitiveText(raw[task])&&streams[1]==="";
 if(kernel && (text.includes("synthetic-redaction-probe") || task==="diff" && !text.includes("SQLSTATE 40001")))throw Error("Diagnostic or redaction mismatch");
 if(!valid)throw Error("Evidence mismatch for "+arm+" "+task);
 const p=!kernel&&arm==="cli"?(await jsonlines(env.MANA_BENCH_SAMPLE)).at(-1):undefined;
 rows.push({arm,task,ms,tokens:await countTokens(text),reconstructed:valid,...p,...usage});
}
const args=kernel?[cli]:["--import",pathToFileURL(path.join(project,"benchmarks/architecture-preload.mjs")).href,cli];
const kernelEnv={...env,MANA_LAB_CLI:cli,MANA_LAB_PRELOAD:pathToFileURL(path.join(project,"benchmarks/native/registered-kernel.mjs")).href,MANA_LAB_COUNTER:path.join(root,"counts")};
const clients={},connection={};
const server=kernel?spawn(kernel,["batch"],{cwd:repo,env,stdio:["pipe","pipe","inherit"]}):null;
const replies=server?createInterface({input:server.stdout})[Symbol.asyncIterator]():null;
const closed=server?new Promise((resolve,reject)=>{server.on("error",reject);server.once("close",c=>c===0?resolve():reject(Error("native batch exit "+c)));}):null;
for(const arm of arms.filter(a=>a.endsWith("mcp"))){
 const hybrid=arm==="hybrid-mcp";
 const transport=new StdioClientTransport({command:hybrid?kernel:process.execPath,args:hybrid?["cli","mcp"]:[...args,"mcp"],cwd:repo,env:hybrid?kernelEnv:env});
 const client=new Client({name:"architecture-bench",version:"1"});
 const start=performance.now();await client.connect(transport);connection[arm]=performance.now()-start;clients[arm]=client;
}
try{
 for(let i=0;i<count;i++)for(const task of Object.keys(commands)){
  const cmd=commands[task];
  for(let j=0;j<arms.length;j++){
   const arm=arms[(i+j)%arms.length];
   await measure(arm,task,async()=>{
    if(arm==="rtk"){
      const p=cold([process.env.MANA_COMPARE_RTK,"git",...cmd],env);return p.stdout+(p.stdout&&p.stderr&&!p.stdout.endsWith("\n")?"\n":"")+p.stderr;
    }
    if(arm==="native-git")return cold(["git",...cmd],env).stdout;
    if(arm==="rust-warm"){
      server.stdin.write(JSON.stringify(["store","git",...cmd])+"\n");
      const reply=await replies.next();if(reply.done)throw Error("Native batch closed");
      const result=JSON.parse(reply.value);if(result.exit!==0||result.stderr)throw Error("Native batch command failed");
      return reply.value;
    }
    if(arm.endsWith("cli")){
     const invoke=arm==="rust-cli"?[kernel,"capture","store"]:arm==="hybrid-cli"?[kernel,"cli"]:[process.execPath,...args];
     if(arm==="rust-cli")invoke.push("git",...cmd);else invoke.push("reduce","--","git",...cmd);
     if(!kernel)return run(invoke[0],invoke.slice(1));
     return cold(invoke,kernelEnv).stdout;
    }
    const r=await clients[arm].callTool({name:"mana_run",arguments:{command:"git",args:cmd}});
    if(r.isError)throw Error("MCP refused the benchmark command");return JSON.stringify(r.content);
   });
  }
 }
}finally{for(const client of Object.values(clients))await client.close();if(server){server.stdin.end();await closed;}}
if(process.env.MANA_BENCH_FIXTURE_LOCATOR)await fs.writeFile(process.env.MANA_BENCH_FIXTURE_LOCATOR,repo,"utf8");
const nativeCounts=kernel?(await fs.readFile(kernelEnv.MANA_LAB_COUNTER,"utf8")).trim().split(/\s+/).map(Number):[];
if(kernel && nativeCounts.filter(v=>v>0).length<2*count)throw Error("Missing native calls");
const timings=await jsonlines(env.MANA_PROFILE_FILE);
const q=(xs,f)=>xs.slice().sort((a,b)=>a-b)[Math.ceil(xs.length*f)-1];
const groups={};
for(const arm of arms)for(const task of Object.keys(commands)){
 const g=rows.filter(r=>r.arm===arm&&r.task===task);if(!g.length)continue;
 groups[arm+"."+task]={n:g.length,p50Ms:q(g.map(r=>r.ms),.5),p95Ms:q(g.map(r=>r.ms),.95),medianTokens:q(g.map(r=>r.tokens),.5),verified:g.filter(r=>r.reconstructed).length};
}
console.log(JSON.stringify({os:process.platform,node:process.version,scope:"Cold CLI and existing persistent MCP on identical synthetic input. Includes actual envelopes. Times are nested; MCP startup reported separately. All cold Linux arms use the same time wrapper. Its CPU includes waited children and RSS is a high-water mark. When the local Windows sampler is enabled, cold arms include the same wrapper. CPU is kernel plus user for the root process, and the sampled peak working set excludes descendants.",connection,nativeCounts,fixtureHashes:Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,sha(v)])),groups,rows,profiles:timings.map(({pid,...p})=>p),serverProcess:kernel?undefined:(await jsonlines(env.MANA_BENCH_SAMPLE)).at(-1)},null,2));
