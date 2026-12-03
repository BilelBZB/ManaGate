import {promises as fs} from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {getManaHome} from "../storage/paths.js";
import {withFileLock} from "../locking/file-lock.js";

export type Client = "codex" | "claude";
type Change = {file:string; original:string|null; installed:string};
const files = {codex:[".codex/config.toml",".codex/hooks.json"],claude:[".mcp.json",".claude/settings.local.json"]};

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
  if(file===".mcp.json"){
    const servers=doc.mcpServers??={};
    if(typeof servers!=="object"||Array.isArray(servers)||Object.hasOwn(servers,"mana"))throw Error("Existing MCP server named mana or invalid mcpServers");
    servers.mana={command:process.execPath,args:[cli,"mcp"]};
  }else{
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
    add("PreCompact");if(client==="claude")add("PostToolUse","Bash");
  }
  return JSON.stringify(doc,null,2)+"\n";
}
export async function activeClient(cwd:string,client:Client){
  const root=await fs.realpath(cwd),raw=await read(journal(root,client));
  if(!raw)return "inactive";
  const changes=JSON.parse(raw) as Change[];
  for(const change of changes){
    if(!files[client].includes(change.file)||await read(await safeFile(root,change.file))!==change.installed)return "changed";
  }
  return "active";
}
/** Stage the complete two-file change before editing either file. A partial write can be retried or reversed. */
export async function configureClient(cwd:string,client:Client,enable:boolean,cli:string){
  const root=await fs.realpath(cwd),marker=journal(root,client);
  return withFileLock(marker+".lock",async()=>{
    const raw=await read(marker);
    if(!raw&&!enable)return "inactive";
    const changes:Change[]=raw?JSON.parse(raw):[];
    if(!raw){
      for(const file of files[client]){
        const original=await read(await safeFile(root,file));
        changes.push({file,original,installed:install(file,original,client,cli)});
      }
      await save(marker,JSON.stringify(changes));
    }
    if(changes.length!==files[client].length||changes.some((c,i)=>c.file!==files[client][i]))throw Error("Invalid activation journal");
    // Do not overwrite any user edits made after activation; leave the journal available for recovery.
    for(const c of changes){
      const value=await read(await safeFile(root,c.file));
      if(value!==c.original&&value!==c.installed)throw Error("Client configuration changed: "+c.file);
    }
    for(const c of changes){
      const file=await safeFile(root,c.file),value=await read(file);
      if(value!==c.original&&value!==c.installed)throw Error("Client configuration changed: "+c.file);
      const target=enable?c.installed:c.original;if(value!==target)await save(file,target);
    }
    if(!enable)await fs.unlink(marker);
    return enable?"active":"inactive";
  });
}
