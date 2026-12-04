import {promises as fs} from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {getManaHome} from "../storage/paths.js";
import {withFileLock} from "../locking/file-lock.js";

import {addGuide,removeGuide} from "./minimal.js";
export type ActivationProfile="standard"|"minimal"|"minimal-mcp";
const guideFile=(file:string, client:Client)=>client==="gemini"?file==="GEMINI.md":client==="codex" && (file==="AGENTS.md"||file==="AGENTS.override.md");
export type Client = "codex" | "claude" | "gemini";

/**
 * Continuity hook events each pinned client contract actually defines, with the matcher to install.
 *
 * Claude Code and OpenAI Codex (`40f961b`) both define `SessionStart`, whose `source` is
 * startup | resume | clear | compact | fork, and `UserPromptSubmit`; both read an
 * `additionalContext` string back. Gemini CLI 0.67.0 defines neither, so Mana installs nothing for
 * it beyond the precompression hook it already had.
 *
 * This is the pinned contract rather than a probe of the installed binary: activation writes a
 * restore journal holding exact file contents, so the set of events it installs has to be
 * deterministic and identical at deactivation. `mana doctor` reports what this table installs, and
 * the hook filters on `source` as well, so an unmatched event still costs nothing.
 */
export const continuityHooks: Record<Client, readonly {readonly event:string;readonly matcher?:string}[]> = {
  claude: [{event:"SessionStart",matcher:"compact|resume"},{event:"UserPromptSubmit"}],
  codex: [{event:"SessionStart"},{event:"UserPromptSubmit"}],
  gemini: [],
};

/** Event names whose continuity pack this client can receive. Used by the hook itself. */
export function continuitySupport(client:string):readonly string[]{
  return Object.hasOwn(continuityHooks,client)?continuityHooks[client as Client].map(hook=>hook.event):[];
}

type Change = {file:string; original:string|null; installed:string};
const files = {gemini:[".gemini/settings.json"],codex:[".codex/config.toml",".codex/hooks.json"],claude:[".mcp.json",".claude/settings.local.json"]};

/** Keep the restore journal in Mana's private cache, outside the project. */
function journal(root:string,client:Client) {
  const key=createHash("sha256").update(process.platform==="win32"?root.toLowerCase():root).digest("hex");
  return path.join(getManaHome(),"activations",key,client+".json");
}
async function read(file:string):Promise<string|null>{
  try{return await fs.readFile(file,"utf8");}
  catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return null;throw e;}
}
async function save(file:string,value:string|null){
  if(value===null){await fs.unlink(file);return;}
  await fs.mkdir(path.dirname(file),{recursive:true});
  const tmp=file+"."+randomUUID()+".tmp";
  await fs.writeFile(tmp,value,{flag:"wx",mode:0o600});await fs.rename(tmp,file);
}
async function safeFile(root:string,relative:string){
  const file=path.join(root,relative);
  for(const entry of [path.dirname(file),file]){
    try{if((await fs.lstat(entry)).isSymbolicLink())throw Error("Linked client configuration: "+relative);}
    catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  }
  return file;
}
function install(file:string,old:string|null,client:Client,cli:string){
  if(file.endsWith(".toml")){
    if(/^\s*\[\s*["']?mcp_servers["']?(?:\s*\]|\s*\.\s*["']?mana["']?\s*[.\]])/m.test(old??"") || /^\s*mcp_servers\s*[.=]/m.test(old??""))throw Error("Existing MCP configuration needs an explicit merge");
    return (old??"")+"\n[mcp_servers.mana]\ncommand = "+JSON.stringify(process.execPath)+"\nargs = "+JSON.stringify([cli,"mcp"])+"\n";
  }
  const doc=old===null?{}:JSON.parse(old.replace(/^\uFEFF/,""));
  if(!doc||typeof doc!=="object"||Array.isArray(doc))throw Error("Invalid client settings: "+file);
  if(file===".mcp.json" || client==="gemini"){
    const servers=doc.mcpServers??={};
    if(typeof servers!=="object"||Array.isArray(servers)||Object.hasOwn(servers,"mana"))throw Error("Existing MCP server named mana or invalid mcpServers");
    servers.mana={command:process.execPath,args:[cli,"mcp"],...(client==="gemini"?{env:{MANA_MCP_PROFILE:"context"}}:{})};
  }
  if(file!==".mcp.json"){
    const hooks=doc.hooks??={};
    if(typeof hooks!=="object"||Array.isArray(hooks))throw Error("Invalid hooks");
    // Literal command resolved through the user's installed mana shim. The client owns hook trust.
    const add=(event:string,matcher?:string)=>{
      const list=hooks[event]??=[];
      if(!Array.isArray(list))throw Error("Invalid "+event+" hook list");
      const command="mana hook "+client;
      if(list.some(x=>x?.hooks?.some?.((h:{command?:string})=>h.command===command)))return;
      list.push({...matcher?{matcher}:{},hooks:[{type:"command",command}]});
    };
    add(client==="gemini"?"PreCompress":"PreCompact");if(client==="claude")add("PostToolUse","Bash");
    // Continuity after a compaction or a resume, only on the events this client defines.
    for(const hook of continuityHooks[client])add(hook.event,hook.matcher);
  }
  return JSON.stringify(doc,null,2)+"\n";
}
export async function activeClient(cwd:string,client:Client){
  const root=await fs.realpath(cwd),raw=await read(journal(root,client));
  if(!raw)return "inactive";
  const changes=JSON.parse(raw) as Change[];
  for(const change of changes){
    if(!files[client].includes(change.file) && !guideFile(change.file,client))return "changed";
    const value=await read(await safeFile(root,change.file));
    if(guideFile(change.file,client) && value?.includes(change.installed.slice(change.original?.length??0)))continue;
    if(value!==change.installed)return "changed";
  }
  return "active";
}
/** Stage the complete two-file change before editing either file. A partial write can be retried or reversed. */
export async function configureClient(cwd:string,client:Client,enable:boolean,cli:string,profile:ActivationProfile="standard"){
  if(client==="claude"&&profile!=="standard")throw Error("Minimal activation requires Codex or Gemini");
  const root=await fs.realpath(cwd),marker=journal(root,client);
  return withFileLock(marker+".lock",async()=>{
    const raw=await read(marker);
    if(!raw&&!enable)return "inactive";
    const changes:Change[]=raw?JSON.parse(raw):[];
    if(!raw){
      const config=client==="gemini"?".gemini/settings.json":".codex/config.toml";
      const guide=client==="gemini"?"GEMINI.md":profile!=="standard" && (await read(await safeFile(root,"AGENTS.override.md")))?.trim()?"AGENTS.override.md":"AGENTS.md";
      const paths=profile==="standard"?files[client]:profile==="minimal"?[guide]:[guide,config];
      for(const file of paths){
        const original=await read(await safeFile(root,file));
        const installed=guideFile(file,client)?addGuide(original,client==="gemini"?"gemini":"codex"):install(file,original,client,cli)+(profile==="minimal-mcp"&&client==="codex"?"[mcp_servers.mana.env]\nMANA_MCP_PROFILE = \"context\"\n":"");
        changes.push({file,original,installed});
      }
      await save(marker,JSON.stringify(changes));
    }
    const minimal=changes.length>0 && guideFile(changes[0]!.file,client);
    const expected=minimal?(changes.length===1?[changes[0]!.file]:[changes[0]!.file,client==="gemini"?".gemini/settings.json":".codex/config.toml"]):files[client];
    if(changes.length!==expected.length||changes.some((c,i)=>c.file!==expected[i]))throw Error("Invalid activation journal");
    const existing=minimal?(changes.length===1?"minimal":"minimal-mcp"):"standard";
    if(enable && existing!==profile)throw Error("Deactivate the installed profile before changing profiles");
    const targetFor=(c:Change,value:string|null)=>{
      if(minimal && guideFile(c.file,client)){
        if(!enable)return removeGuide(value,c.original,c.installed,client==="gemini"?"gemini":"codex");
        if(value?.includes(c.installed.slice(c.original?.length??0)))return value;
      }
      if(value!==c.original&&value!==c.installed)throw Error("Client configuration changed: "+c.file);
      return enable?c.installed:c.original;
    };
    // Do not overwrite any user edits made after activation; leave the journal available for recovery.
    for(const c of changes){
      const value=await read(await safeFile(root,c.file));
      targetFor(c,value);
    }
    for(const c of changes){
      const file=await safeFile(root,c.file),value=await read(file);
      const target=targetFor(c,value);if(value!==target)await save(file,target);
    }
    if(!enable)await fs.unlink(marker);
    return enable?"active":"inactive";
  });
}
