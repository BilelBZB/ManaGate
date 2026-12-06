import path from "node:path";
import {spawnSync} from "node:child_process";
import {clientEnv} from "../env.mjs";
import {prompt} from "./fixture.mjs";

/** Materialize project-local treatment settings without inheriting any unrelated MCP server. */
export function clientArgs(trial,arm,config,treatment,model,missionText=prompt){
  const readServers=opts=>{
    const r=spawnSync(config.bin,["-C",trial.dir,...opts,"mcp","list","--json"],{cwd:trial.dir,env:clientEnv(),encoding:"utf8",timeout:20000,windowsHide:true});
    if(r.status!==0)throw Error("MCP inventory unavailable");
    return JSON.parse(r.stdout);
  };
  const opts=[...config.profile,...(config.standard?["-c",'model_provider="openai"']:[]),"-c",'model_reasoning_effort="medium"',"-c","features.memories=false","-c","agents.enabled=false","-c","features.multi_agent=false","-c","features.plugins=false","-c","features.apps=false"];
  for(const s of readServers(opts).filter(s=>s.enabled!==false)){
    if(!/^[a-zA-Z0-9_-]+$/.test(s.name))throw Error("Unsupported server name");
    opts.push("-c","mcp_servers."+s.name+"={command="+JSON.stringify(config.node)+',args=["--version"],enabled=false}');
  }
  if(arm==="H0"){
    const m=config.mcpTransport();
    opts.push("-c","mcp_servers.mana.enabled=true","-c","mcp_servers.mana.command="+JSON.stringify(m.command),
      "-c","mcp_servers.mana.args="+JSON.stringify(m.args),"-c","mcp_servers.mana.cwd="+JSON.stringify(trial.dir));
    for(const k of ["MANA_HOME","MANA_CONTEXT_ID","MANA_MCP_PROFILE","MANA_MCP_ROOT"]){
      opts.push("-c","mcp_servers.mana.env."+k+"="+JSON.stringify(treatment.env[k]));
    }
  }
  for(const k of ["PATH","MANA_HOME","MANA_CONTEXT_ID","MANA_MCP_PROFILE","MANA_MCP_ROOT","RTK_DB_PATH","RTK_RECALL_DB","RTK_TELEMETRY_DISABLED","RTK_TEE","RTK_TEE_DIR","RTK_RECALL"]){
    if(treatment.env[k])opts.push("-c","shell_environment_policy.set."+k+"="+JSON.stringify(treatment.env[k]));
  }
  const enabled=readServers(opts).filter(s=>s.enabled!==false).map(s=>s.name);
  if(JSON.stringify(enabled)!==JSON.stringify(arm==="H0"?["mana"]:[]))throw Error("Unexpected active MCP servers");
  if(!path.isAbsolute(trial.dir))throw Error("Absolute cell required");
  // exec selects the named permission policy through default_permissions. -P is sandbox-only.
  const args=["exec",...(config.standard?[]:["--ignore-user-config"]),"--skip-git-repo-check","--json","-C",trial.dir,"-m",model,...opts];
  const help=spawnSync(config.bin,[...args,"--help"],{cwd:trial.dir,env:clientEnv(),encoding:"utf8",timeout:15000,windowsHide:true});
  if(help.status!==0||!help.stdout.includes("Usage: codex exec"))throw Error("Installed client rejects launch options");
  return [...args,missionText];
}
