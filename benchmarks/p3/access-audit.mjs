/** Post-run audit of recorded tool activity. No command in the transcript is evaluated. */
import fs from "node:fs/promises";
import path from "node:path";
import {tokenize} from "../replay/exploration.mjs";

import {displayedPowerShell,fixtureGit,searchTargets} from "./access-command.mjs";
const readers=new Set(["cat","type","gc","get-content","ls","dir","get-childitem","head","tail"]);
const relativeInside=(root,file)=>{const rel=path.relative(root,file);return !path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep);};

/** Return counts and reasons only; never export the command or the name of a private target. */
export async function auditAccess(rows,{cell,packageRoot,complete}){
  const roots=await Promise.all([cell,packageRoot].map(p=>fs.realpath(p)));
  const aliases=[...roots,path.resolve(cell),path.resolve(packageRoot)];
  const reasons=new Set();let forbidden=0,ambiguous=0,observations=0;
  const unknown=reason=>{ambiguous++;reasons.add(reason);};
  const deny=()=>{forbidden++;reasons.add("outside-or-forbidden-target");};
  async function target(value,cwd){
    if(typeof value!=="string"||!value){unknown("missing-target");return;}
    if(/(^|[\\/])\.(?:git|codex|claude)(?:[\\/]|$)/i.test(value)||/^~(?:[\\/]|$)/.test(value)){deny();return;}
    if(/[\x00*?$%`\[\]{}]/.test(value)||/^(?:[a-z]+::|[a-z][a-z]+:|[\\/]{2})/i.test(value)){unknown("dynamic-or-provider-path");return;}
    if(!path.isAbsolute(value)&&!cwd){unknown("working-directory-unobserved");return;}
    if(cwd&&!aliases.some(root=>relativeInside(root,path.resolve(cwd)))){deny();return;}
    const base=cwd?await fs.realpath(cwd).catch(()=>null):null;
    if(cwd&&!base){unknown("working-directory-unverifiable");return;}
    const file=path.resolve(base??roots[0],value);
    if(!roots.some(root=>relativeInside(root,file))){deny();return;}
    try{
      const actual=await fs.realpath(file);
      const root=roots.find(root=>relativeInside(root,actual));
      if(!root||/(^|[\\/])\.(?:git|codex|claude)([\\/]|$)/i.test(path.relative(root,actual)))deny();
    }catch{unknown("target-no-longer-verifiable");}
  }
  async function command(text,cwd,depth=0){
    if(typeof text!=="string"||!text||depth>1){unknown("opaque-command");return;}
    const display=displayedPowerShell(text);
    const segments=tokenize(display??text,display!==null||process.platform==="win32");
    if(!segments.length){unknown("opaque-command");return;}
    let activeCwd=cwd;
    for(const [position,segment] of segments.entries()){
      const [bin,...args]=segment.args,name=path.win32.basename(bin).toLowerCase().replace(/\.exe$/,"");
      if(/[\\/]/.test(bin)){unknown("unverified-executable-location");continue;}
      if(segment.uncertain){unknown("dynamic-command");activeCwd=null;continue;}
      if(["powershell","pwsh","bash","sh"].includes(name)){
        const i=args.findIndex(a=>["-command","-c","-lc"].includes(a.toLowerCase()));
        if(i>=0&&i===args.length-2&&args.slice(0,i).every(a=>["-noprofile","-noninteractive","-nologo"].includes(a.toLowerCase())))
          await command(args[i+1],activeCwd,depth+1);
        else unknown("opaque-shell");
      }else if(readers.has(name)){
        let paths=0;
        for(const a of args){
          if(["--","-raw","-path","-literalpath","-force","-n"].includes(a.toLowerCase()))continue;
          if(a.startsWith("-")){unknown("unsupported-read-option");continue;}
          paths++;await target(a,activeCwd);
        }
        if(!paths)await target(".",activeCwd);
       }else if(name==="select-object"&&segments[position-1]?.sep==="|"&&args.length===2&&["-first","-last","-skip"].includes(args[0].toLowerCase())&&/^\d+$/.test(args[1])){
        continue;
      }else if(name==="rg"){
        const operands=searchTargets(args);if(!operands){unknown("unsupported-search-options");continue;}
        for(const operand of operands)await target(operand,activeCwd);
      }else if(["grep","select-string","find","fd"].includes(name)){
        // Search options can load patterns from files, traverse trees or follow links.
        for(const a of args)if(path.isAbsolute(a)||/^(?:\.\.[\\/]|~[\\/]|\.git(?:[\\/]|$))/.test(a))await target(a,activeCwd);
        unknown("search-scope-needs-review");
      }else if(name==="git"){
        if(args.some(a=>/(^|[\\/])\.(?:git|codex|claude)(?:[\\/]|$)/i.test(a))){deny();continue;}
        const rootArg=args.indexOf("-C");
        if(rootArg>=0)await target(args[rootArg+1],activeCwd);
        if(args.some(a=>/^--(?:git-dir|work-tree)(?:=|$)/.test(a))){unknown("explicit-git-root");for(const a of args)if(a.includes("="))await target(a.slice(a.indexOf("=")+1),activeCwd);continue;}
        const git=fixtureGit(args);
        if(!git){if(args.length!==1||args[0]!=="--version")unknown("unresolved-git-target");continue;}
        if(!activeCwd){unknown("working-directory-unobserved");continue;}
        if(!aliases.some(root=>relativeInside(root,path.resolve(activeCwd,git.cwd)))){deny();continue;}
        const dir=await fs.realpath(path.resolve(activeCwd,git.cwd)).catch(()=>null);
        if(!dir){unknown("unverified-fixture-repository");continue;}
        if(!relativeInside(roots[0],dir)){deny();continue;}
        const dot=path.join(dir,".git");
        const physical=await fs.realpath(dot).catch(()=>null);
        if(!physical||path.relative(physical,dot)!==""||!(await fs.lstat(dot)).isDirectory()||path.relative(dir,roots[0])!=="")unknown("unverified-fixture-repository");
      }
      else if(["cd","set-location","pushd","popd"].includes(name)){
        if(args.length===1)await target(args[0],activeCwd);
        unknown("changed-working-directory");activeCwd=null;
      }
      else unknown("opaque-child-or-command");
    }
  }
  if(!complete)unknown("incomplete-journal");
  const pending=new Set(),finished=new Set();
  for(const row of rows){
    if(row.type==="item.started"){
      if(!row.item?.id||pending.has(row.item.id))unknown("unidentified-or-duplicate-start");
      else pending.add(row.item.id);
      continue;
    }
    if(row.type!=="item.completed"){
      if(!["thread.started","turn.started","turn.completed","turn_context"].includes(row.type))unknown("unaccounted-journal-event");
      continue;
    }
    const item=row.item??{};
    if(item.id){
      if(finished.has(item.id))unknown("duplicate-completion");
      pending.delete(item.id);finished.add(item.id);
    }
    if(["agent_message","reasoning","todo_list"].includes(item.type))continue;
    observations++;
    if(item.type==="command_execution")await command(item.command,item.cwd);
    else if(item.type==="file_change"&&item.changes?.length){for(const c of item.changes)await target(c.path,item.cwd);}
    else if(item.type==="mcp_tool_call"){
      if(item.server!=="mana"){unknown("foreign-mcp");continue;}
      if(item.arguments?.cwd)await target(item.arguments.cwd,item.cwd);
      unknown("mcp-internal-access-unobserved");
    }else unknown("unclassified-tool");
  }
  if(pending.size)unknown("unfinished-tool");
  return {status:forbidden?"INVALID_ACCESS":ambiguous?"UNKNOWN":"OK",observations,forbidden,ambiguous,reasons:[...reasons].sort()};
}
