import {stripVTControlCharacters} from "node:util";
import {profiles} from "./filter-data.js";

export type Profile=keyof typeof profiles;
function regex(pattern:string){
  // The Spring rule has a scoped ASCII case modifier in Rust regex.
  return new RegExp(pattern.replace("(?i:spring)","[sS][pP][rR][iI][nN][gG]"));
}
const compiled=Object.entries(profiles).map(([name,spec])=>({
  ...spec,name:name as Profile,command:regex(spec.command),strip:spec.strip.map(regex),keep:spec.keep.map(regex),
  matches:spec.matches.map(rule=>({re:regex(rule.pattern),unless:"unless" in rule?regex(rule.unless):undefined,message:rule.message})),
}));
const byName=new Map(compiled.map(f=>[f.name,f]));
export function filterProfile(executable:string,args:readonly string[]):Profile|undefined{
  const cmd=executable.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.(cmd|exe|bat)$/,"");
  if(!cmd)return;
  const command=[cmd,...args].join(" ");
  const name=cmd==="g++"?"gcc":compiled.find(f=>f.command.test(command))?.name;
  if(!name)return;
  const enabled=process.env.MANA_FILTERS;
  if(enabled&&!enabled.split(",").some(s=>s.trim()===name))return;
  return name;
}
/** Execute the declarative RTK stages on captured text. This registry cannot launch a command. */
export function filteredBody(raw:string,name:Profile):string{
  const p=byName.get(name);
  if(!p)throw Error("Unknown filter profile");
  let lines=(p.ansi?stripVTControlCharacters(raw):raw).split(/\r?\n/);
  if(lines.at(-1)==="")lines.pop();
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
