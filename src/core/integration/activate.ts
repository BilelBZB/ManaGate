import {promises as fs} from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {createHash,randomUUID} from "node:crypto";
import {getManaHome} from "../storage/paths.js";
import {withFileLock} from "../locking/file-lock.js";

import {addGuide,removeGuide} from "./minimal.js";
export type ActivationProfile="standard"|"minimal"|"minimal-mcp"|"observe"|"adoption";
const guideFile=(file:string, client:Client)=>client==="claude"?file==="CLAUDE.md":client==="gemini"?file==="GEMINI.md":client==="codex" && (file==="AGENTS.md"||file==="AGENTS.override.md");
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
export const continuityHooks: Record<Client, readonly ContinuityHook[]> = {
  claude: [{event:"SessionStart",matcher:"compact|resume"},{event:"UserPromptSubmit",optional:true}],
  codex: [{event:"SessionStart"},{event:"UserPromptSubmit",optional:true}],
  gemini: [],
};

export interface ContinuityHook {
  readonly event:string;
  readonly matcher?:string;
  /**
   * Installed only when the operator asks for it with `--prompt-evidence`.
   *
   * `UserPromptSubmit` fires on every turn, and `mana hook` is a fresh process that has to load
   * the lexical index before it can tell whether it has anything to say: measured at about half a
   * second per prompt on Windows. `SessionStart` fires only after a compaction or a resume and
   * costs no more than starting the process, so it stays on by default.
   */
  readonly optional?:boolean;
}

/** Event names whose continuity pack this client can receive. Used by the hook itself. */
export function continuitySupport(client:string):readonly string[]{
  return Object.hasOwn(continuityHooks,client)?continuityHooks[client as Client].map(hook=>hook.event):[];
}

/**
 * Client releases whose hook contract was read against `continuityHooks` on a real installation.
 *
 * `mana doctor` reports any other version as unverified: a client is free to rename an event or
 * change what it reads back from a hook, and activation would then install something inert or
 * wrong. Extending this list means re-reading that client's hook reference, not just bumping a
 * number. Gemini is listed although Mana installs no continuity event for it, so that a release
 * which gains one is noticed.
 */
export const verifiedClientVersions: Record<Client, readonly string[]> = {
  claude: ["2.1.336"],
  codex: ["0.172.0"],
  gemini: ["0.67.0"],
};

// A client CLI is a `.cmd` shim on Windows, which only cross-spawn resolves without a shell.
const requireModule=createRequire(import.meta.url);

/** First version-shaped token of a `--version` line, for example `codex-cli 0.172.0` or `1.2.3 (x)`. */
function parseVersion(output:string):string|undefined{
  return /([0-9]+[.][0-9]+(?:[.][0-9]+)?(?:[-+][0-9A-Za-z.]+)?)/.exec(output)?.[1];
}

/** What the cache remembers about one client binary. */
interface CachedVersion {
  readonly path:string;
  readonly mtimeMs:number;
  readonly size:number;
  readonly version:string|null;
}

/**
 * Find a client's binary on PATH without spawning anything.
 *
 * The identity of the file, its path with its size and modification time, is what invalidates the
 * cached version: an upgrade replaces the binary, so the next `doctor` probes again.
 */
export async function clientBinary(client:Client):Promise<{path:string;mtimeMs:number;size:number}|undefined>{
  const extensions=process.platform==="win32"?(process.env.PATHEXT??".COM;.EXE;.BAT;.CMD").split(";"):[""];
  for(const directory of (process.env.PATH??"").split(path.delimiter)){
    if(!path.isAbsolute(directory))continue;
    for(const extension of extensions){
      const candidate=path.join(directory,client+extension.toLowerCase());
      const found=await fs.stat(candidate).catch(()=>undefined);
      if(found?.isFile())return {path:candidate,mtimeMs:found.mtimeMs,size:found.size};
    }
  }
  return undefined;
}

/**
 * Version of each installed client, and whether `continuityHooks` was verified against it.
 *
 * Purely local: no network, no project file read, and at most one `--version` per client. The
 * answer is cached in Mana's own home against the binary's path, size and modification time, so
 * repeated `doctor` calls cost nothing until the client is upgraded. An absent or unreadable
 * client reports `version: null` and is not treated as a mismatch, because Mana only writes into
 * a project the operator activated. A version outside the table is reported, never blocking.
 */
export async function clientVersions(home=getManaHome()):Promise<Record<Client,{version:string|null;verified:boolean;cached:boolean;expected:readonly string[]}>>{
  const cacheFile=path.join(home,"client-versions.json");
  let cache:Partial<Record<Client,CachedVersion>>={};
  try{cache=JSON.parse((await read(cacheFile))??"{}") as Partial<Record<Client,CachedVersion>>;}catch{cache={};}
  const {spawn}=await import("node:child_process");
  // A client CLI is usually a `.cmd` shim on Windows, which plain spawn will not resolve.
  const launch=(process.platform==="win32"?requireModule("cross-spawn").spawn:spawn) as typeof spawn;
  const probe=async(client:Client)=>{
    const output=await new Promise<string>(resolve=>{
      let text="",done=false;
      const settle=(value:string)=>{if(!done){done=true;resolve(value);}};
      try{
        const child=launch(client,["--version"],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
        const timer=setTimeout(()=>{child.kill();settle("");},5000);
        const take=(chunk:Buffer|string)=>{if(text.length<4096)text+=chunk;};
        child.stdout?.on("data",take);child.stderr?.on("data",take);
        child.once("error",()=>{clearTimeout(timer);settle("");});
        child.once("close",()=>{clearTimeout(timer);settle(text);});
      }catch{settle("");}
    });
    return parseVersion(output)??null;
  };
  const fresh:Partial<Record<Client,CachedVersion>>={};
  const entries=await Promise.all((Object.keys(verifiedClientVersions) as Client[]).map(async client=>{
    const binary=await clientBinary(client);
    if(!binary)return [client,{version:null,verified:false,cached:false,expected:verifiedClientVersions[client]}] as const;
    const known=cache[client];
    const hit=known&&known.path===binary.path&&known.mtimeMs===binary.mtimeMs&&known.size===binary.size;
    const version=hit?known.version:await probe(client);
    fresh[client]={...binary,version};
    return [client,{version,verified:version!==null&&verifiedClientVersions[client].includes(version),
      cached:Boolean(hit),expected:verifiedClientVersions[client]}] as const;
  }));
  // Best effort: a home that cannot take the cache must not fail a diagnostic.
  try{await save(cacheFile,JSON.stringify(fresh,null,2));}catch{/* a diagnostic never fails on its cache */}
  return Object.fromEntries(entries) as Record<Client,{version:string|null;verified:boolean;cached:boolean;expected:readonly string[]}>;
}
/**
 * Which continuity events this project actually carries for `client`, read from its own files.
 *
 * Reported by `mana doctor` and used to refuse a re-activation that would silently change the set.
 * Only hooks whose command is Mana's own are counted; anything the operator added is ignored.
 */
export async function installedContinuity(cwd:string,client:Client):Promise<string[]>{
  const file=client==="claude"?".claude/settings.local.json":client==="codex"?".codex/hooks.json":".gemini/settings.json";
  const raw=await read(path.join(cwd,file));
  if(!raw)return [];
  let doc:{hooks?:Record<string,{hooks?:{command?:string}[]}[]>};
  // A client may have written its settings with a byte order mark, as `install` also tolerates.
  const body=raw.charCodeAt(0)===0xfeff?raw.slice(1):raw;
  // Unreadable settings are reported as carrying nothing rather than failing a diagnostic.
  try{doc=JSON.parse(body);}catch{return [];}
  const command="mana hook "+client;
  return continuityHooks[client].map(hook=>hook.event).filter(event=>
    doc.hooks?.[event]?.some(entry=>entry?.hooks?.some(h=>h.command===command)));
}

type Change = {file:string; original:string|null; installed:string; profile?:"adoption";check?:string};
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
function install(file:string,old:string|null,client:Client,cli:string,promptEvidence:boolean,observeOnly=false,adoptionRoot?:string){
  if(file.endsWith(".toml")){
    if(/^\s*\[\s*["']?mcp_servers["']?(?:\s*\]|\s*\.\s*["']?mana["']?\s*[.\]])/m.test(old??"") || /^\s*mcp_servers\s*[.=]/m.test(old??""))throw Error("Existing MCP configuration needs an explicit merge");
    return (old??"")+"\n[mcp_servers.mana]\ncommand = "+JSON.stringify(process.execPath)+"\nargs = "+JSON.stringify([cli,"mcp"])+"\n";
  }
  const doc=old===null?{}:JSON.parse(old.replace(/^\uFEFF/,""));
  if(!doc||typeof doc!=="object"||Array.isArray(doc))throw Error("Invalid client settings: "+file);
  if(file===".mcp.json" || client==="gemini"){
    const servers=doc.mcpServers??={};
    if(typeof servers!=="object"||Array.isArray(servers)||Object.hasOwn(servers,"mana"))throw Error("Existing MCP server named mana or invalid mcpServers");
    servers.mana={command:process.execPath,args:[cli,"mcp"],...(adoptionRoot?{env:{MANA_MCP_PROFILE:"context",MANA_ADOPTION_RECEIPTS:"1",MANA_MCP_ROOT:adoptionRoot}}:client==="gemini"?{env:{MANA_MCP_PROFILE:"context"}}:{})};
  }
  if(file!==".mcp.json"){
    const hooks=doc.hooks??={};
    if(typeof hooks!=="object"||Array.isArray(hooks))throw Error("Invalid hooks");
    // Literal command resolved through the user's installed mana shim. The client owns hook trust.
    const add=(event:string,matcher?:string)=>{
      const list=hooks[event]??=[];
      if(!Array.isArray(list))throw Error("Invalid "+event+" hook list");
      const command="mana hook "+client+(observeOnly?" --observe":"");
      if(list.some(x=>x?.hooks?.some?.((h:{command?:string})=>h.command===command)))return;
      list.push({...matcher?{matcher}:{},hooks:[{type:"command",command}]});
    };
    if(observeOnly){add("PostToolUse","Bash");return JSON.stringify(doc,null,2)+"\n";}
    add(client==="gemini"?"PreCompress":"PreCompact");if(client==="claude")add("PostToolUse","Bash");
    // Continuity after a compaction or a resume, only on the events this client defines. The
    // per-turn event is installed only when the operator asked for it.
    for(const hook of continuityHooks[client])if(!hook.optional||promptEvidence)add(hook.event,hook.matcher);
  }
  return JSON.stringify(doc,null,2)+"\n";
}
/** Files managed by Mana for this client in this workspace. */
export async function activationFiles(root:string,client:Client):Promise<string[]> {
  const raw=await read(journal(root,client));
  return raw?(JSON.parse(raw) as Change[]).map(change=>change.file):[];
}

/** A generated check identifies the opt-in profile in the current activation journal. */
export async function adoptionCheck(root:string,client:"codex"|"claude"){
  const raw=await read(journal(root,client));
  if(!raw)return null;
  const change=(JSON.parse(raw) as Change[])[0];
  return change?.profile==="adoption" && /^check-[0-9a-f]{8}$/.test(change.check??"")?change.check!:null;
}

export async function activeClient(cwd:string,client:Client):Promise<"active"|"inactive"|"changed">{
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
/**
 * Stage the complete two-file change before editing either file. A partial write can be retried or reversed.
 *
 * `promptEvidence` opts into the per-turn `UserPromptSubmit` hook. It is part of what the restore
 * journal records, so an already active project is not quietly re-wired: changing the answer needs
 * a deactivation first, which is reported rather than silently ignored.
 */
export async function configureClient(cwd:string,client:Client,enable:boolean,cli:string,profile:ActivationProfile="standard",promptEvidence=false){
  if(profile==="observe" && (client!=="claude" || promptEvidence))throw Error("Observation hook requires Claude Bash");
  if(profile==="adoption"&&(client==="gemini"||promptEvidence))throw Error("Adoption requires Codex or Claude without optional hooks");
  if(client==="claude"&&profile!=="standard"&&profile!=="observe"&&profile!=="adoption")throw Error("Minimal activation requires Codex or Gemini");
  if(promptEvidence&&!continuityHooks[client].some(hook=>hook.optional))throw Error("This client defines no per-turn continuity event");
  const root=await fs.realpath(cwd),marker=journal(root,client);
  return withFileLock(marker+".lock",async()=>{
    const raw=await read(marker);
    if(!raw&&!enable)return "inactive";
    const changes:Change[]=raw?JSON.parse(raw):[];
    if(raw&&enable){
      const optional=continuityHooks[client].filter(hook=>hook.optional).map(hook=>hook.event);
      const present=(await installedContinuity(root,client)).filter(event=>optional.includes(event));
      if(present.length>0!==promptEvidence)throw Error("Deactivate before changing the per-turn continuity hook");
    }
    if(!raw){
      const config=client==="claude"?".mcp.json":client==="gemini"?".gemini/settings.json":".codex/config.toml";
      const guide=client==="claude"?"CLAUDE.md":client==="gemini"?"GEMINI.md":profile!=="standard" && (await read(await safeFile(root,"AGENTS.override.md")))?.trim()?"AGENTS.override.md":"AGENTS.md";
      const paths=profile==="observe"?[".claude/settings.local.json"]:profile==="standard"?files[client]:profile==="minimal"?[guide]:[guide,config];
      for(const file of paths){
        const original=await read(await safeFile(root,file));
        const adoption=profile==="adoption";
        const check=adoption&&file===guide?"check-"+randomUUID().slice(0,8):undefined;
        const installed=guideFile(file,client)?addGuide(original,client,check):install(file,original,client,cli,promptEvidence,profile==="observe",adoption?root:undefined)+
          ((profile==="minimal-mcp"||adoption)&&client==="codex"?'[mcp_servers.mana.env]\nMANA_MCP_PROFILE = "context"\n'+(adoption?'MANA_ADOPTION_RECEIPTS = "1"\nMANA_MCP_ROOT = '+JSON.stringify(root)+'\n':""):"");
        changes.push({file,original,installed,...(adoption&&file===guide?{profile:"adoption" as const,check}:{})});
      }
      await save(marker,JSON.stringify(changes));
    }
    const minimal=changes.length>0 && guideFile(changes[0]!.file,client);
    const observing=client==="claude" && changes.length===1 && changes[0]!.file===".claude/settings.local.json";
    const expected=observing?[".claude/settings.local.json"]:minimal?(changes.length===1?[changes[0]!.file]:[changes[0]!.file,client==="claude"?".mcp.json":client==="gemini"?".gemini/settings.json":".codex/config.toml"]):files[client];
    if(changes.length!==expected.length||changes.some((c,i)=>c.file!==expected[i]))throw Error("Invalid activation journal");
    const existing=minimal&&changes[0]?.profile==="adoption"?"adoption":observing?"observe":minimal?(changes.length===1?"minimal":"minimal-mcp"):"standard";
    if(enable && existing!==profile)throw Error("Deactivate the installed profile before changing profiles");
    const targetFor=(c:Change,value:string|null)=>{
      if(minimal && guideFile(c.file,client)){
        if(!enable)return removeGuide(value,c.original,c.installed,client);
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
