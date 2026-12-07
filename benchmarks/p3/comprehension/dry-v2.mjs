import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import http from "node:http";
import {execFileSync,spawn,spawnSync} from "node:child_process";
import {repo,sha} from "../storage.mjs";
import {createCell} from "./fixture.mjs";
import {version} from "./external.mjs";
import {assertVault} from "./evidence-v3.mjs";
import {externalBoundary} from "./boundary.mjs";
import {clientArgs} from "./client.mjs";
import {sources,protocol,prompt,protocolSha256,collect,qualifiesExternal} from "./external.mjs";
import {runAudited} from "../post-access.mjs";

/** Run the same executable and argv without an account. All model traffic terminates at an unusable loopback address. */
async function offlineThread(trial,b,args){
  const home=await fs.mkdtemp(path.join(b.treatment.home,"anonymous-"));
  // A short-lived loopback transport refuses the anonymous request without logging its body.
  const sink=http.createServer((req,res)=>{req.resume();res.writeHead(401,{connection:"close"});res.end();});
  sink.on("connection",socket=>socket.on("error",()=>socket.destroy()));
  sink.on("connect",(_req,conn)=>conn.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  sink.on("upgrade",(_req,conn)=>conn.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  await new Promise((ok,fail)=>{sink.once("error",fail);sink.listen(0,"127.0.0.1",ok);});
  try{
  const endpoint="http://127.0.0.1:"+sink.address().port;
  await fs.writeFile(path.join(home,"config.toml"),['cli_auth_credentials_store = "file"',
    'openai_base_url = "'+endpoint+'/v1"','chatgpt_base_url = "'+endpoint+'"','[analytics]','enabled = false'].join("\n"));
  const env={...b.treatment.env,CODEX_HOME:home,OPENAI_BASE_URL:endpoint+"/v1",HTTP_PROXY:endpoint,
    HTTPS_PROXY:endpoint,ALL_PROXY:endpoint,NO_PROXY:"127.0.0.1"};
  const account=spawnSync(b.config.bin,["login","status"],{env,cwd:trial.dir,encoding:"utf8",timeout:10000});
  if(account.status!==1||!/not logged in/i.test(account.stdout+account.stderr))throw Error("Offline probe requires an anonymous client");
  const child=spawn(b.config.bin,args,{env,cwd:trial.dir,stdio:["ignore","pipe","pipe"],windowsHide:true});
  const done=new Promise((ok,fail)=>{child.once("close",ok);child.once("error",fail);});
  const observed=new Set();let failed=false,started=false,unexpected=false,stopped=false,diagnostic="";
  const stop=()=>{
    if(stopped||child.exitCode!==null||!child.pid)return;
    stopped=true;
    const killed=spawnSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,timeout:10000});
    if(killed.status!==0)unexpected=true;
  };
  const timer=setTimeout(()=>{unexpected=true;stop();},60000);
  child.stderr.setEncoding("utf8");child.stderr.on("data",s=>{diagnostic=(diagnostic+s).slice(-1000);});
  const lines=readline.createInterface({input:child.stdout});
  lines.on("line",s=>{
    try{const row=JSON.parse(s);observed.add([row.type,row.item?.type].filter(Boolean).join("/"));if(row.type==="turn.failed")failed=true;
      if(row.type==="thread.started"&&typeof row.thread_id==="string"){started=true;}
      if(row.type==="turn.completed"||row.type==="item.completed"&&["command_execution","mcp_tool_call","file_change"].includes(row.item?.type))unexpected=true;
    }catch{unexpected=true;stop();}
  });
  try{await done;}finally{clearTimeout(timer);lines.close();}
  if(!started||unexpected)console.error(JSON.stringify({started,unexpected,failed,observed:[...observed],diagnostic:diagnostic.replaceAll(process.env.USERPROFILE,"<profile>")}));
  return started&&failed&&!unexpected;
  }finally{sink.closeAllConnections();await new Promise(ok=>sink.close(ok));}
}

const git=(...args)=>execFileSync("git",args,{cwd:repo,encoding:"utf8"}).trim();
const head=git("rev-parse","HEAD"),source=sources(),dir=path.join(repo,".mana-validation/p3");
await fs.mkdir(dir,{recursive:true});
const receipt=path.join(dir,"external-dry-"+Date.now()+".json");
const report={kind:"external-format-rehearsal",head,dirty:Boolean(git("status","--porcelain")),fixtureSha256:source.revision,protocolSha256,cases:[],complete:false};
const valid=JSON.stringify({facts:protocol.ids.map(id=>({id,answer:"Synthetic",references:["LICENSE:1-1"]}))});
const inputs=[valid,"{",valid.replace("LICENSE:1-1","no-such-fixture-file.java:1-1")];
try{
  for(const [i,raw] of inputs.entries()){
    const arm=protocol.matrix[i],trial=await createCell(source),b=await externalBoundary(trial,arm);
    try{
      if(version==="v3")b.receipt.vault=await assertVault(trial,b.config);
      const args=clientArgs(trial,arm,b.config,b.treatment,process.env.MANA_P3_MODEL,prompt);
      const threadStarted=await offlineThread(trial,b,args);
      if(!threadStarted)throw Error("Exact client invocation did not start an offline thread ("+arm+")");
      const events=[{type:"thread.started"},{type:"item.completed",item:{type:"agent_message",id:"answer",text:raw}},{type:"turn.completed"}];
      const audit=await runAudited(process.execPath,["-e","process.stdout.write(process.argv[1])",events.map(x=>JSON.stringify(x)).join("\n")+"\n"],trial,b.treatment,dir,b.config.packageRoot);
      const answer=collect(audit.events,audit.complete,source.files);
      report.cases.push({arm,threadStarted,format:answer.format,exact:answer.raw===raw&&answer.digest===sha(raw),boundary:b.receipt});
    }finally{await b.treatment.close({retain:true});}
  }
  report.complete=!report.dirty&&!git("status","--porcelain")&&git("rev-parse","HEAD")===head;
  if(!qualifiesExternal(report,head))throw Error("External rehearsal did not qualify");
}finally{
  await fs.writeFile(receipt,JSON.stringify(report,null,2),{flag:"wx"});
  console.log(JSON.stringify({receipt,head,cases:report.cases,qualified:qualifiesExternal(report,head)}));
}
