import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {clientEnv} from "./env.mjs";
import {mavenScratchEnv} from "./maven-scratch.mjs";
import {repo,sha} from "./storage.mjs";

const h1="For unfamiliar symbols, try the project graph. Select source passages for edits, recall specific lines for evidence, look up skills for unfamiliar workflows, and resume the mission after interruption.\n";
const revision="b1c0dc00649c50fbe8930f849c800d4d6ca12091";
function run(cmd,args,cwd,env){
  const r=spawnSync(cmd,args,{cwd,env,encoding:"utf8",timeout:30000,windowsHide:true});
  if(r.status!==0)throw Error("Treatment preparation failed: "+(r.error?.code??r.status));
  return r.stdout;
}

/** All changes are scoped to a newly allocated synthetic project. Returned teardown checks file ownership. */
export async function activate(arm,trial,options={}){
  if(!["N","R","H0","H1","H2"].includes(arm))throw Error("Unknown arm");
  const home=path.join(trial.dir,".p3-state"),cli=options.cli??path.join(repo,"dist/cli/index.js");
  await fs.mkdir(home);
  const base=clientEnv({MANA_HOME:home,MANA_CONTEXT_ID:path.basename(trial.dir),MANA_MCP_ROOT:trial.dir,
    MANA_MCP_PROFILE:"full",RTK_DB_PATH:path.join(home,"rtk.db"),RTK_RECALL_DB:path.join(home,"recall.db"),
    RTK_TELEMETRY_DISABLED:"1",RTK_TEE:"0",RTK_TEE_DIR:home,RTK_RECALL:"0"});
  const env=options.sourceOnly?base:await mavenScratchEnv(trial.dir,base);
  if(arm==="H2")env.MANA_P3_DISCOVERY="contextual";
  const privateFiles=new Map();
  async function add(name,text){await fs.writeFile(path.join(trial.dir,name),text,{flag:"wx"});privateFiles.set(name,text);}
  let instructions="",schemaTokens=0,rtk=null;
  const mana=arm.startsWith("H");
  if(arm==="R"){
    rtk=process.env.MANA_P3_RTK;const cache=process.env.MANA_P3_RTK_SOURCE;
    const version=run(rtk,["--version"],trial.dir,env);if(!/\b0\.49\.0\b/.test(version))throw Error("RTK revision mismatch");
    const awareness=run("git",["--git-dir="+cache,"show",revision+":hooks/rtk-awareness-full.md"],trial.dir,env);
    await add("RTK.md",awareness);await add("AGENTS.md","@RTK.md\n");instructions="@RTK.md\n"+awareness;
    env.PATH=path.dirname(rtk)+path.delimiter+env.PATH;
  }
  if(mana){
    const status=JSON.parse(run(process.execPath,[cli,"activate","codex"],trial.dir,env));
    if(status.state!=="active")throw Error("Project activation unavailable");
    run(process.execPath,[cli,"graph","index"],trial.dir,env);
    if(arm==="H1"){await add("AGENTS.md",h1);instructions=h1;}
  }
  let mcp;
  async function connect(){
    if(!mana)throw Error("MCP unavailable for this arm");
    if(!mcp){mcp=new Client({name:"mana-p3-preflight",version:"1"});
      const spec=options.mcpTransport?.(env)??{command:process.execPath,args:[cli,"mcp"]};
      await mcp.connect(new StdioClientTransport({...spec,cwd:trial.dir,env,stderr:"pipe"}));}
    return mcp;
  }
  if(mana){
    const c=await connect(),tools=(await c.listTools()).tools;
    if(options.sourceOnly&&tools.map(t=>t.name).sort().join()!=="mana_lookup,mana_result_around,mana_result_grep,mana_run,mana_state"){
      await c.close();throw Error("Unexpected comprehension MCP tools");
    }
    schemaTokens=await countTokens(JSON.stringify(tools));
  }
  return {arm,home,env,cli,rtk,instructionTokens:await countTokens(instructions),schemaTokens,
    async checkTool(name,args){return (await connect()).callTool({name,arguments:args});},
    async lookup(kind,query){
      const c=await connect();const result=await c.callTool({name:"mana_lookup",arguments:{kind,query}});
      if(result.isError||typeof result.content?.[0]?.text!=="string")throw Error("Lookup unavailable ("+kind+"): "+String(result.content?.[0]?.text??"").slice(-500));return result.content[0].text;
    },
    async close({retain=false}={}){
      if(mcp)await mcp.close();
      if(retain)return; // Keep project-local evidence in this single-use fixture.
      for(const [name,text] of privateFiles){
        const f=path.join(trial.dir,name);if(sha(await fs.readFile(f))!==sha(text))throw Error("Treatment instructions modified");
        await fs.unlink(f);
      }
      if(mana&&JSON.parse(run(process.execPath,[cli,"deactivate","codex"],trial.dir,env)).state!=="inactive")throw Error("Project deactivation failed");
    }};
}
