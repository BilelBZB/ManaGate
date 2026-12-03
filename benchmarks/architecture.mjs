import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {redactSensitiveText} from "../dist/core/redaction/value.js";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";

const project=fileURLToPath(new URL("../",import.meta.url)),cli=path.join(project,"dist/cli/index.js");
const root=await fs.mkdtemp(path.join(project,".tmp-dist","arch-")),repo=path.join(root,"corpus");
const count=Number(process.argv[2]??20);
if(!Number.isInteger(count)||count<2||count>50)throw Error("Choose 2..50 samples");
await fs.mkdir(repo);
const env={...process.env,MANA_HOME:path.join(root,"proofs"),MANA_SESSION_ID:"ARCH",MANA_CONTEXT_ID:"ARCH",MANA_CONTEXT_MODE:"minimal",MANA_PROFILE_FILE:path.join(root,"timings.jsonl"),MANA_BENCH_SAMPLE:path.join(root,"process.jsonl"),LC_ALL:"C",NO_COLOR:"1",TERM:"dumb",GIT_CONFIG_GLOBAL:path.join(root,"empty"),GIT_CONFIG_NOSYSTEM:"1"};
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
async function measure(arm,task,operation){
 const before=new Set(await proofs());
 const start=performance.now(),text=await operation(),ms=performance.now()-start;
 const current=(await proofs()).filter(id=>!before.has(id));
 if(current.length!==1)throw Error(arm+" expected one retained proof");
 const dir=current[0],streams=await Promise.all(["stdout.log","stderr.log"].map(f=>fs.readFile(path.join(dir,f),"utf8")));
 const valid=streams[0]===redactSensitiveText(raw[task])&&streams[1]==="";
 if(!valid)throw Error("Evidence mismatch for "+arm+" "+task);
 const p=arm==="cli"?(await jsonlines(env.MANA_BENCH_SAMPLE)).at(-1):undefined;
 rows.push({arm,task,ms,tokens:await countTokens(text),reconstructed:valid,...p});
}
const args=["--import",pathToFileURL(path.join(project,"benchmarks/architecture-preload.mjs")).href,cli];
const transport=new StdioClientTransport({command:process.execPath,args:[...args,"mcp"],cwd:repo,env});
const client=new Client({name:"architecture-bench",version:"1"});
const bind=performance.now();await client.connect(transport);const connectMs=performance.now()-bind;
try{
 for(let i=0;i<count;i++)for(const task of ["status","diff"]){
  const cmd=commands[task];
  for(const arm of (i%2?["mcp","cli"]:["cli","mcp"])){

   await measure(arm,task,async()=>{
    if(arm==="cli")return run(process.execPath,[...args,"reduce","--","git",...cmd]);
    const r=await client.callTool({name:"mana_run",arguments:{command:"git",args:cmd}});
    if(r.isError)throw Error("MCP refused the benchmark command");return JSON.stringify(r.content);
   });
  }
 }
}finally{await client.close();}
const timings=await jsonlines(env.MANA_PROFILE_FILE);
const q=(xs,f)=>xs.slice().sort((a,b)=>a-b)[Math.ceil(xs.length*f)-1];
const groups={};
for(const arm of ["cli","mcp"])for(const task of Object.keys(commands)){
 const g=rows.filter(r=>r.arm===arm&&r.task===task);if(!g.length)continue;
 groups[arm+"."+task]={n:g.length,p50Ms:q(g.map(r=>r.ms),.5),p95Ms:q(g.map(r=>r.ms),.95),medianTokens:q(g.map(r=>r.tokens),.5),verified:g.filter(r=>r.reconstructed).length};
}
console.log(JSON.stringify({os:process.platform,node:process.version,scope:"Cold CLI and existing persistent MCP on identical synthetic input. Includes actual envelopes. Times are nested; MCP startup reported separately. Process CPU/RSS exclude child Git.",connectMs,fixtureHashes:Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,sha(v)])),groups,rows,profiles:timings.map(({pid,...p})=>p),serverProcess:(await jsonlines(env.MANA_BENCH_SAMPLE)).at(-1)},null,2));
