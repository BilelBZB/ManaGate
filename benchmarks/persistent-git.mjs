import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
const project=fileURLToPath(new URL("../",import.meta.url));
const {trial}=JSON.parse(execFileSync(process.execPath,["benchmarks/prepare-stock.mjs"],{cwd:project,encoding:"utf8"}));
await fs.appendFile(path.join(trial,"availability.sql"),"\n-- changed\n");
const home=await fs.mkdtemp(path.join(project,".tmp-dist/profile-"));
const profile=path.join(home,"trace.jsonl"),cli=path.join(project,"dist/cli/index.js");
const args=["status","--short","--branch"];
const env={...process.env,MANA_HOME:home,MANA_PROFILE_FILE:profile,MANA_SESSION_ID:"WARM"};
const client=new Client({name:"mana-performance",version:"1"});
const rows=[];
async function measure(arm,fn){
  const start=performance.now(),text=await fn();
  if(!text.includes("availability.sql"))throw Error("Missing modified file for "+arm);
  rows.push({arm,ms:Math.round(performance.now()-start)});
}
const init=performance.now();
await client.connect(new StdioClientTransport({command:process.execPath,args:[cli,"mcp"],cwd:trial,env}));
const connectMs=Math.round(performance.now()-init);
try{
  for(const order of [["native","cli","mcp"],["mcp","native","cli"],["cli","mcp","native"]]){
    for(const arm of order)await measure(arm,async()=>{
      if(arm==="native")return execFileSync("git",args,{cwd:trial,env,encoding:"utf8"});
      if(arm==="cli")return execFileSync(process.execPath,[cli,"run","--","git",...args],{cwd:trial,env,encoding:"utf8"});
      const r=await client.callTool({name:"mana_run",arguments:{command:"git",args}});
      if(r.isError)throw Error(JSON.stringify(r.content));
      return JSON.stringify(r.content);
    });
  }
}finally{await client.close();}
const stages=(await fs.readFile(profile,"utf8")).trim().split(/\r?\n/).map(x=>JSON.parse(x));
console.log(JSON.stringify({scope:"allowed git status --short --branch, one modified SQL file; warm MCP includes stdio latency; setup measured separately",connectMs,rows,stages:stages.map(({pid,...rest})=>rest)},null,2));
