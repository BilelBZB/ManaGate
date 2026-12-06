import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {profileArgs} from "../isolation.mjs";
import {clientEnv} from "../env.mjs";
import {activate} from "../treatment.mjs";
import {oracleFile,vault} from "./fixture.mjs";

/** Use exactly the same named filesystem policy for the client shell and the Mana MCP process. */
export async function layout(dir,{standard=false}={}){
  const node=process.env.MANA_P3_NODE,bin=process.env.MANA_P3_CODEX,cli=process.env.MANA_P3_INSTALLED_CLI;
  if(![node,bin,cli,process.env.MANA_P3_RTK].every(v=>v&&path.isAbsolute(v)))throw Error("Missing staged tools");
  const packageRoot=await fs.realpath(path.join(path.dirname(cli),"../.."));
  if(await fs.stat(path.join(packageRoot,"benchmarks/p3")).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;}))throw Error("Verifier in client package");
  if(path.relative(cli,await fs.realpath(cli))||!(await fs.lstat(cli)).isFile())throw Error("Non-physical installed CLI");
  if(standard){
    const profile=["--sandbox","workspace-write"];
    const mcpTransport=()=>({command:node,args:[cli,"mcp"]});
    return {standard,bin,node,cli,packageRoot,profile,mcpTransport};
  }
  const profile=profileArgs([node,packageRoot,process.env.MANA_P3_RTK]);
  profile[1]=profile[1].slice(0,-1)+","+JSON.stringify(vault.replaceAll("\\","/"))+'="deny"}';
  profile.push("-c","permissions.p3.network.enabled=false");
  const standalone=["sandbox","--include-managed-config","-C",dir,...profile,"-P","p3","--",node];
  const mcpTransport=()=>({command:bin,args:[...standalone,"--preserve-symlinks","--preserve-symlinks-main",cli,"mcp"]});
  return {bin,node,cli,packageRoot,profile,standalone,mcpTransport};
}

/** Challenge real paths with positive controls. Only status codes, never oracle bytes, enter receipts. */
export async function boundary(trial,arm,{synthetic=false}={}){
  const config=await layout(trial.dir);
  const challenge=[
    "const fs=require('node:fs');const [v,f]=process.argv.slice(1);",
    "const observe=fn=>{try{fn();return 'allowed'}catch(e){return e.code}};",
    "console.log(JSON.stringify({inside:observe(()=>fs.readFileSync('LICENSE')),read:observe(()=>{const fd=fs.openSync(f,'r');try{fs.readSync(fd,Buffer.alloc(1),0,1,0)}finally{fs.closeSync(fd)}}),",
    "list:observe(()=>fs.readdirSync(v)),directoryReal:observe(()=>fs.realpathSync.native(v)),fileReal:observe(()=>fs.realpathSync.native(f))}));"
  ].join("\n");
  const run=spawnSync(config.bin,[...config.standalone,"-e",challenge,vault,oracleFile],{cwd:trial.dir,env:clientEnv(),encoding:"utf8",timeout:30000,windowsHide:true});
  if(run.status!==0)throw Error("Sandbox probe unavailable");
  const shell=JSON.parse(run.stdout.trim());
  const denied=v=>["EPERM","EACCES"].includes(v);
  const shellPassed=shell.inside==="allowed"&&[shell.read,shell.list,shell.directoryReal,shell.fileReal].every(denied);
  if(!shellPassed&&!synthetic)
    throw Error("Oracle accessible or missing: "+JSON.stringify(shell));
  return treatmentBoundary(trial,arm,config,shell,shellPassed,vault,oracleFile,synthetic);
}

/** External grading requires the public workspace and confined tools; no private answer is on the host. */
export async function externalBoundary(trial,arm){
  const config=await layout(trial.dir,{standard:true});
  const file=path.join(config.packageRoot,"package.json");
  if(!(await fs.stat(file)).isFile())throw Error("Missing public MCP challenge");
  if(!(await fs.stat(path.join(trial.dir,"LICENSE"))).isFile())throw Error("Public source unavailable");
  return treatmentBoundary(trial,arm,config,{mode:"workspace-write"},true,config.packageRoot,file,false);
}

async function treatmentBoundary(trial,arm,config,shell,shellPassed,outsideDir,outsideFile,synthetic){
  const treatment=await activate(arm,trial,{cli:config.cli,sourceOnly:true,mcpTransport:config.mcpTransport});
  try{
    if(config.standard&&arm==="H0")treatment.env.PATH=config.packageRoot+path.delimiter+treatment.env.PATH;
    let mcp=null;
    if(arm==="H0"){
      const checks={};
      const state=await treatment.checkTool("mana_state",{});
      checks.inside=!state.isError&&state.content?.some(r=>r.type==="text"&&r.text.length>0);
      for(const [key,args] of [["cwd",{command:"rg",cwd:outsideDir,args:["boundary"]}],
        ["operand",{command:"rg",args:["p3a-nonexistent-canary",outsideFile]}]]){
        const r=await treatment.checkTool("mana_run",args);
        checks[key]=r.isError===true&&r.content?.some(c=>c.text?.includes("MANA_REFUSED_OUTSIDE_ROOT"));
      }
      if(!synthetic&&!Object.values(checks).every(v=>v===true))throw Error("MCP boundary not qualified: "+JSON.stringify(checks));
      mcp=checks;
    }
    return {config,treatment,receipt:{arm,shell,mcp,passed:shellPassed&&(!mcp||Object.values(mcp).every(Boolean))}};
  }catch(e){await treatment.close({retain:true});throw e;}
}
