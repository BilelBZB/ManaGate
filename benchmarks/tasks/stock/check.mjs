// Benchmark-only adapter. Every arm receives the same fixed checks inside the client's shell.
import {spawnSync} from "node:child_process";
import path from "node:path";
import {readFileSync,existsSync,mkdirSync} from "node:fs";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL(".",import.meta.url));
const tasks={spring:["mvn",["-B","test"],root],angular:["npm",["test"],path.join(root,"ui")],sql:[process.execPath,["sql-acceptance.mjs"],path.join(root,"ui")]};
// Client shells can omit parent environment variables. Only benchmark-generated settings apply here.
const local=path.join(root,".mana","arm.json");
const config=existsSync(local)?JSON.parse(readFileSync(local,"utf8")):{};
if((config.MANA_BENCH_ARM??process.env.MANA_BENCH_ARM)==="B"){
  const directory=path.join(root,".mana","rtk-config");mkdirSync(directory,{recursive:true});process.env.CLAUDE_CONFIG_DIR=directory;
}
for(const key of ["MANA_RENDERER","MANA_BENCH_NATIVE","MANA_BENCH_ARM","MANA_BENCH_CLI","MANA_BENCH_RTK","MANA_HOME","MANA_CONTEXT_ID","RTK_DB_PATH","RTK_RECALL_DB"])if(typeof config[key]==="string")process.env[key]=config[key];
const task=process.argv[2], arm=process.env.MANA_BENCH_ARM??"A";
// G (Context Mode) runs the checks natively like A: Context Mode is the agent's MCP server, not
// a wrapper of these commands.
if(!Object.hasOwn(tasks,task)||!["A","B","C","D","E","F","G","M","H"].includes(arm))throw Error("Expected spring, angular or sql and an arm A-G");
const [tool,args,cwd]=tasks[task];
const env={...process.env,MANA_CONTEXT_MODE:arm==="C"?"reduce":"auto"};
let bin=tool,argv=args;
if(arm==="B"){
  if(!process.env.MANA_BENCH_RTK)throw Error("Set MANA_BENCH_RTK to the portable RTK binary");
  bin=process.env.MANA_BENCH_RTK;
  // RTK's raw proxy is used only for the unregistered Node SQL acceptance runner.
  argv=task==="sql"?["proxy",tool,...args]:[tool,...args];

}else if(arm==="M"||arm==="H"){
  if(!process.env.MANA_BENCH_NATIVE)throw Error("Installed Mana launcher required");
  bin=process.env.MANA_BENCH_NATIVE;argv=[arm==="M"?"reduce":"run","--",tool,...args];
}else if(process.platform==="win32" && (tool==="mvn"||tool==="npm")){
  // Only the two literal command lines above reach cmd.exe.
  bin=process.env.ComSpec??"cmd.exe";argv=["/d","/c",tool+".cmd",...args];
}
const capture=!["A","B","G","M","H"].includes(arm);
if(capture && !process.env.MANA_BENCH_CLI)throw Error("Set MANA_BENCH_CLI to the native mana launcher (or the historical dist/cli/index.js)");
// The native launcher is run directly; the historical TypeScript CLI through Node.
const observer=capture&&!/\.[cm]?js$/.test(process.env.MANA_BENCH_CLI)?[process.env.MANA_BENCH_CLI,[]]:[process.execPath,[process.env.MANA_BENCH_CLI]];
const startedAt=new Date().toISOString();
const r=spawnSync(bin,argv,{cwd,env,stdio:capture?"pipe":"inherit",encoding:"utf8",maxBuffer:12*1024*1024,windowsHide:true});
if(capture && !r.error){
  const input=JSON.stringify({executable:tool,args,stdout:r.stdout??"",stderr:r.stderr??"",exitCode:r.status,signal:r.signal,timedOut:false,startedAt,finishedAt:new Date().toISOString()});
  const o=spawnSync(observer[0],[...observer[1],"observe","-"],{cwd,env,input,stdio:["pipe","inherit","inherit"],windowsHide:true});
  if(o.error || o.status!==(r.status??1))throw Error("Observation adapter failed");
}
if(r.error)console.error(r.error.message);
process.exitCode=r.status??1;
