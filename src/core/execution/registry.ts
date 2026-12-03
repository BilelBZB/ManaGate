import type {ParsedCommand} from "../../domain/types.js";
import {filterProfile,type Profile} from "../../reducers/filter-pipeline.js";
import {classifyCommand} from "../security/classifier.js";

export type RouteMode="specialized"|"filter"|"generic"|"native";
export interface Route {mode:RouteMode; recognized:boolean; family:string; args:readonly string[]; profile?:Profile; reason:string}
export const executableName=(value:string)=>value.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.(?:exe|cmd|bat)$/,"")??"";
const families:Record<string,string>={git:"GIT",rg:"SEARCH",tsc:"TYPESCRIPT",ng:"ANGULAR",docker:"DOCKER",psql:"POSTGRESQL",npm:"NPM",ls:"LIST",find:"FIND",cat:"READ",mvn:"MAVEN",mvnd:"MAVEN",mvnw:"MAVEN",liquibase:"LIQUIBASE"};
/** Classify the original argv. Normalized operands are for parsing output only. */
export function commandRoute(command:ParsedCommand):Route {
  const name=executableName(command.executable),family=Object.hasOwn(families,name)?families[name]!:"GENERIC";
  let args=command.args;
  const route=(mode:RouteMode,reason:string):Route=>({mode,reason,args,family,recognized:family!=="GENERIC"});
  const security=classifyCommand({...command,executable:name});
  if(security!=="NORMAL")return route("native",security.toLowerCase());
  if(name==="git"){
    let i=0;
    while(i<args.length){
      if(args[i]==="-C" && args[i+1])i+=2;
      else if(args[i]==="--no-pager")i++;
      else break;
    }
    args=args.slice(i);
    const sub=args[0]??"",end=args.indexOf("--");
    const flags=args.slice(1,end<0?undefined:end).filter(x=>x.startsWith("-"));
    const plain:Record<string,RegExp>={status:/^(?:--untracked-files(?:=(?:all|normal|no))?|-u(?:all|normal|no)?)$/,diff:/^(?:--cached|--staged|--no-color|--no-ext-diff)$/,log:/^(?:--no-color|-n\d*|--max-count=\d+)$/,branch:/^(?:--list|-a|-r)$/,stash:/^$/,worktree:/^$/};
    if(sub==="ls-tree" && flags.some(f=>f==="--name-only"||f==="--name-status")&&flags.every(f=>/^(?:-[rdt]+|--(?:name-only|name-status|full-tree|full-name|abbrev(?:=\d+)?))$/.test(f)))return route("specialized","git-tree");
    if(!Object.hasOwn(plain,sub)||!flags.every(f=>plain[sub]!.test(f)))return route("native","explicit-format-or-subcommand");
    if((sub==="stash"||sub==="worktree")&&(args.length!==2||args[1]!=="list") || sub==="branch"&&args.length>1&&!args.includes("--list")&&args.some((f,j)=>j>0&&!f.startsWith("-")))return route("native","not-a-listing");
    return route("specialized","git-"+sub);
  }
  if(name==="rg"){
    const flags=args.filter(a=>a.startsWith("-"));
    if(flags.includes("--files")&&flags.every(f=>["--files","--hidden","--"].includes(f)))return route("specialized","paths");
    if(flags.some(f=>["--line-number","-n"].includes(f))&&flags.every(f=>["--line-number","-n","-F","-i","--","--fixed-strings","--ignore-case","--with-filename","-H"].includes(f)))return route("specialized","matches");
    return route("native","search-format");
  }
  if(name==="find")return route(process.platform!=="win32" && args.at(-1)==="-print"&&args.every(a=>!a.startsWith("-")||["-type","-name","-print"].includes(a))?"specialized":"native","find-listing");
  if(name==="ls")return route(args.includes("-1")&&args.every(a=>!a.startsWith("-")||a==="-1")?"specialized":"native","ls-format");
  if(name==="cat")return route("native","exact-code-read");
  if(args.some(a=>/^--(?:json|format|pretty|csv|porcelain|null|output)(?:=|$)/.test(a)))return route("native","explicit-format");
  if(name==="psql"&&args.some(a=>/^-[a-zA-Z]*[AHtFPRz0]/.test(a)))return route("native","explicit-format");
  if(name==="ng" && !["build","test","lint"].includes(args[0]??""))return route("native","not-a-build");
  if(["mvn","mvnw","mvnd","liquibase","tsc","ng","psql"].includes(name))return route("specialized","diagnostics");
  if(name==="npm"||name==="docker")return route("generic","line-runs");
  const profile=filterProfile(command.executable,args);
  if(profile)return {mode:"filter",family:profile.toUpperCase(),recognized:true,reason:"declarative",profile,args};
  return route("native","unregistered");
}

/** Decode only a literal standalone invocation for telemetry. Shell code is never rewritten or executed here. */
export function classifyInvocation(command:unknown){
  if(Array.isArray(command)&&command.every(a=>typeof a==="string"))return classifyWords(command);
  if(typeof command!=="string")return;
  let text=command.trim();
  // Codex exec JSON contains a displayed PowerShell wrapper. Remove only its exact framing.
  const wrapper=/^(?:"[^"]*(?:powershell|pwsh)\.exe"|[^\s"]*(?:powershell|pwsh)(?:\.exe)?)\s+-(?:NoProfile\s+-)?Command\s+(?:"([^"]*)"|\x27([^\x27]*)\x27)$/i.exec(text);
  if(wrapper)text=wrapper[1]??wrapper[2]!;
  if(!text || /[;&|<>$\x60\r\n()^%!*?{}\[\]#~]/.test(text))return;
  const tokens=text.match(/"[^"]*"|'[^']*'|[^\s'"]+/g);
  if(!tokens || tokens.join(" ")!==text.replace(/\s+/g," ").trim())return;
  return classifyWords(tokens.map(t=>/^["']/.test(t)?t.slice(1,-1):t));
}
function classifyWords(words:string[]){
  if(!words.length)return;
  const mana=executableName(words[0]!)==="mana";
  if(mana&&words[1]==="recall")return {used:false,recall:true,route:undefined};
  const used=mana && ["run","reduce"].includes(words[1]??"");
  const flagsEnd=used&&words[2]==="--memory"?3:2;
  const start=used?(words[flagsEnd]==="--"?flagsEnd+1:flagsEnd):0;
  if(!words[start])return;
  return {used,recall:false,route:commandRoute({executable:words[start]!,args:words.slice(start+1),cwd:""})};
}
