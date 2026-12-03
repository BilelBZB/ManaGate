import {stripVTControlCharacters} from "node:util";
import {commands,profiles} from "./filter-data.js";
import {recordTime} from "../core/metrics/profile.js";

export type Profile=keyof typeof profiles;
type Replacement={pattern:string;replacement:string};
interface Spec {
  command:string;strip:readonly string[];keep:readonly string[];ansi:boolean;stderr:boolean;
  head:number;tail:number;max:number;width:number;empty:string;
  matches:readonly {pattern:string;unless?:string;message:string}[];replace:readonly Replacement[];
}
function regex(pattern:string,flags=""){
  return new RegExp(pattern.replace("(?i:spring)","[sS][pP][rR][iI][nN][gG]").replaceAll("(?P<","(?<"),flags);
}
export function compileFilter(spec:Spec){
  const start=performance.now();
  const result={...spec,strip:spec.strip.map(s=>regex(s)),keep:spec.keep.map(s=>regex(s)),
    matches:spec.matches.map(r=>({re:regex(r.pattern),unless:r.unless?regex(r.unless):undefined,message:r.message})),
    replace:spec.replace.map(r=>({re:regex(r.pattern,"g"),replacement:r.replacement}))};
  recordTime("profiles.compile",performance.now()-start);return result;
}
const compiled=new Map<Profile,ReturnType<typeof compileFilter>>();
const patterns=new Map<Profile,RegExp>();
function definition(name:Profile){
  let p=compiled.get(name);
  if(!p){p=compileFilter(profiles[name]);compiled.set(name,p);}return p;
}
export function filterProfile(executable:string,args:readonly string[]):Profile|undefined{
  const cmd=executable.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.(cmd|exe|bat)$/,"");
  if(!cmd || !Object.hasOwn(commands,cmd))return;
  const command=[cmd,...args].join(" "),enabled=process.env.MANA_FILTERS;
  for(const name of commands[cmd]!){
    if(enabled && !enabled.split(",").some(s=>s.trim()===name))continue;
    let re=patterns.get(name);
    if(!re){const start=performance.now();re=regex(profiles[name].command);patterns.set(name,re);recordTime("profiles.routeRegex",performance.now()-start);}
    if(cmd==="g++"||re.test(command))return name;
  }
}
function substitute(line:string,rule:{re:RegExp;replacement:string}){
  return line.replace(rule.re,(...args:unknown[])=>{
    const groups=typeof args.at(-1)==="object"?args.at(-1) as Record<string,string>:undefined;
    const values=args.slice(0,groups?-3:-2);
    return rule.replacement.replace(/\$\$|\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z0-9_]+)/g,(literal,a,b)=>{
      const key=a??b;if(!key)return literal==="\x24\x24"?"$":literal;
      return String((/^\d+$/.test(key)?values[Number(key)]:groups?.[key])??"");
    });
  });
}
export function filterStreams(stdout:string,stderr:string,name:Profile,success:boolean){
  if(!success)return {stdout,stderr};
  if(!definition(name).stderr)return {stdout:filterStdout(stdout,name),stderr};
  const merged=stdout+(stdout&&stderr&&!stdout.endsWith("\n")?"\n":"")+stderr;
  return {stdout:filterStdout(merged,name),stderr:""};
}
/** Execute the declarative RTK stages on captured text. This registry cannot launch a command. */
export function filteredBody(raw:string,name:Profile):string{
  return applyFilter(raw,definition(name));
}
export function applyFilter(raw:string,p:ReturnType<typeof compileFilter>){
  if(!p)throw Error("Unknown filter profile");
  let lines=(p.ansi?stripVTControlCharacters(raw):raw).split(/\r?\n/);
  if(lines.at(-1)==="")lines.pop();
  if(p.replace.length)lines=lines.map(line=>p.replace.reduce(substitute,line));
  if(p.matches.length){
    const text=lines.join("\n");
    for(const rule of p.matches)if(rule.re.test(text)&&!rule.unless?.test(text))return rule.message;
  }
  lines=lines.filter(line=>!p.strip.some(re=>re.test(line))&&(!p.keep.length||p.keep.some(re=>re.test(line))));
  if(p.width)lines=lines.map(line=>{
    if(line.length<=p.width)return line;
    const chars=Array.from(line);return chars.length<=p.width?line:chars.slice(0,Math.max(0,p.width-3)).join("")+"...";
  });
  const n=lines.length;
  if(p.head&&p.tail&&n>p.head+p.tail)lines=[...lines.slice(0,p.head),"... ("+(n-p.head-p.tail)+" lines omitted)",...lines.slice(-p.tail)];
  else if(!p.tail&&p.head&&n>p.head)lines=[...lines.slice(0,p.head),"... ("+(n-p.head)+" lines omitted)"];
  else if(!p.head&&p.tail&&n>p.tail)lines=["... ("+(n-p.tail)+" lines omitted)",...lines.slice(-p.tail)];
  if(p.max&&lines.length>p.max)lines=[...lines.slice(0,p.max),"... ("+(lines.length-p.max)+" lines truncated)"];
  const text=lines.join("\n");return !text.trim()&&p.empty?p.empty:text;
}
const critical=/\b(?:ERROR|WARNING|FATAL|SQLSTATE|failed|denied|caused by)\b|\w+(?:Exception|Error)\b|\b(?:TS|NG|MD)\d{3,}/i;
/** Restore otherwise elided diagnostic lines. Nonzero exits and stderr are guarded by the caller. */
export function filterStdout(raw:string,name:Profile){
  const reduced=filteredBody(raw,name);
  const known=new Set(reduced.split("\n").map(line=>line.trim()));
  const missed=new Set<string>();
  for(const line of stripVTControlCharacters(raw).split(/\r?\n/)){
    if(critical.test(line)&&!/^\s*(?:0 (?:errors?|warnings?)(?:\(s\))?[.!]?|\d+ (?:errors?|warnings?) generated\.)\s*$/i.test(line)&&!known.has(line.trim()))missed.add(line);
  }
  return missed.size?[reduced,...missed].join("\n"):reduced;
}
