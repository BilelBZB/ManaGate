import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import {promises as fs} from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {getManaHome} from "../storage/paths.js";
import {workspaceKey} from "../state/session.js";
import {activationFiles, clientBinary} from "./activate.js";

type Agent = "claude" | "codex";
type Recognition = "recognized" | "project-untrusted" | "approval-pending" | "unknown" | "instructions-only" | "observation-only" | "inactive" | "changed";
interface ConfigView {
  config?:{mcp_servers?:{mana?:{command?:string;args?:string[];enabled?:boolean;env?:Record<string,string>}}};
  layers?:{name?:{type?:string;dotCodexFolder?:string};disabledReason?:string|null;config?:ConfigView["config"]}[];
}

/** Only an enabled project declaration matching the effective command and arguments proves recognition. */
export function codexRecognition(view:ConfigView,root:string):Recognition {
  const local=view.layers?.find(layer=>layer.name?.type==="project" && layer.name.dotCodexFolder &&
    path.relative(path.join(root,".codex"),layer.name.dotCodexFolder)==="" && layer.config?.mcp_servers?.mana);
  const declared=local?.config?.mcp_servers?.mana, active=view.config?.mcp_servers?.mana;
  if(local?.disabledReason && /trust/i.test(local.disabledReason))return "project-untrusted";
  if(!local?.disabledReason && declared?.command && active?.enabled!==false && active?.command===declared.command &&
    JSON.stringify(active.args)===JSON.stringify(declared.args) &&
    Object.entries(declared.env??{}).every(([key,value])=>active.env?.[key]===value))return "recognized";
  return "unknown";
}

/** Query the installed CLI selected on PATH, including its Windows command shim. Only fixed argv is used. */
async function probe(client:Agent,bin:string,cwd:string):Promise<Recognition>{
  const {processTimeout}=await import("../process/runner.js");
  const launch:typeof spawn=process.platform==="win32"?createRequire(import.meta.url)("cross-spawn").spawn:spawn;
  return new Promise(resolve=>{
    let answer:Recognition="unknown", total=0, output="";
    const codex=client==="codex";
    const child=launch(bin,codex?["app-server","--listen","stdio://"]:["mcp","get","mana"],
      {cwd,windowsHide:true,stdio:["pipe","pipe","ignore"]});
    const stopTimer=processTimeout(child,8000);
    child.once("error",()=>{stopTimer();resolve("unknown");});
    child.stdin!.on("error",()=>{});
    child.stdout!.on("data",(chunk:Buffer)=>{
      total+=chunk.length;
      if(total>2*1024*1024){child.stdin!.end();child.stdout!.destroy();return;}
      if(!codex)output+=chunk.toString();
    });
    child.once("close",code=>{
      const {timedOut}=stopTimer();
      resolve(timedOut || total>2*1024*1024?"unknown":codex?answer:code===0?claudeRecognition(output):"unknown");
    });
    if(!codex){child.stdin!.end();return;}
    const lines=createInterface({input:child.stdout!});
    const send=(message:unknown)=>child.stdin!.write(JSON.stringify(message)+"\n");
    lines.on("line",line=>{
      try{
        const m=JSON.parse(line);
        if(m.id===1 && m.result){send({method:"initialized"});send({id:2,method:"config/read",params:{cwd,includeLayers:true}});}
        if(m.id===2||m.error){answer=m.result?codexRecognition(m.result,cwd):"unknown";lines.close();child.stdin!.end();}
      }catch{lines.close();child.stdin!.end();}
    });
    send({id:1,method:"initialize",params:{clientInfo:{name:"mana-doctor",version:"1"},capabilities:{experimentalApi:true}}});
  });
}

/** Distinguish an installed project server awaiting consent from one the installed client connected to. */
export function claudeRecognition(text:string):Recognition {
  if(!/^\s*Scope:\s*project\b/im.test(text))return "unknown";
  const status=/^\s*Status:\s*(.*)$/im.exec(text)?.[1]??"";
  if(/pending approval|needs approval|requires approval/i.test(status))return "approval-pending";
  return /\bconnected\b/i.test(status) && !/not connected|disconnected/i.test(status)?"recognized":"unknown";
}

const marker=(root:string,client:Agent)=>path.join(getManaHome(),"workspaces",workspaceKey(root),"adoption",client);
/** MCP supplies the client identity at initialization. Generic diagnostic clients stay unattributed. */
export function adoptionAgent(name:string|undefined):Agent|null {
  return name==="codex-mcp-client"?"codex":name==="claude-code"||name==="claude-ai"?"claude":null;
}
/** Record one positive local witness. A tool list, failed call, or unidentified MCP client supplies no witness. */
export async function witnessMcpUse(root:string,name:string|undefined){
  const agent=adoptionAgent(name);
  if(!agent)return;
  await fs.mkdir(marker(await fs.realpath(root),agent),{recursive:true});
}

/** Report current installation and recognition separately from prior tool use in this workspace. */
export async function clientAdoption(cwd:string,client:Agent,installed:"active"|"inactive"|"changed") {
  const root=await fs.realpath(cwd);
  const used=await fs.stat(marker(root,client)).then(s=>s.isDirectory(),()=>false);
  let recognition:Recognition="unknown";
  if(installed!=="active")recognition=installed;
  else {
    const files=await activationFiles(root,client);
    if(!files.includes(client==="codex"?".codex/config.toml":".mcp.json"))recognition=client==="codex"?"instructions-only":"observation-only";
    else {
      const binary=await clientBinary(client);
      if(binary)recognition=await probe(client,binary.path,root);
    }
  }
  const action=recognition==="project-untrusted"?"Open codex in this project. Review and accept the folder trust prompt, then check /mcp.":
    recognition==="approval-pending"?"Open claude in this project. Review the project MCP approval prompt for mana, then check /mcp.":
    recognition==="changed"?"Review the edited project configuration.":recognition==="unknown"?
    (client==="codex"?"Open codex in the project and check /mcp.":"Open claude in the project and check /mcp.") : null;
  return {installed,recognition,successfulMcpUse:used?"observed":"not-observed",action};
}
