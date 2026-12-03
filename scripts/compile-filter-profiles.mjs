import fs from "node:fs";
import path from "node:path";
import {parse} from "smol-toml";
const root="references/upstream/snapshots/rtk/src/filters";
const profiles={},commands={};
for(const file of fs.readdirSync(root).filter(n=>n.endsWith(".toml")).sort()){
  const name=path.basename(file,".toml");
  const {filters}=parse(fs.readFileSync(path.join(root,file),"utf8"));
  const {description,match_command,strip_lines_matching:strip=[],keep_lines_matching:keep=[],tail_lines:tail=0,
    head_lines:head=0,max_lines:max=0,on_empty:empty="",truncate_lines_at:width=0,strip_ansi:ansi=false,
    filter_stderr:stderr=false,replace=[],match_output:matches=[],...unknown}=filters[name];
  if(Object.keys(unknown).length)throw Error("Unsupported pinned stage: "+name+" "+Object.keys(unknown));
  if(strip.length && keep.length)throw Error("Conflicting line filters: "+name);
  for(const rule of replace)if(typeof rule.pattern!=="string"||typeof rule.replacement!=="string")throw Error("Invalid replacement in "+name);
  const aliases={gcc:["gcc","g++"],nx:["nx","pnpm"],"spring-boot":["mvn","java","gradle"]};
  const literal=/^\^([a-z0-9-]+)/.exec(match_command)?.[1];
  const bins=aliases[name]??(literal?[literal]:[]);
  if(!bins.length)throw Error("Missing command index for "+name);
  for(const bin of bins)(commands[bin]??=[]).push(name);
  profiles[name]={replace,command:match_command,strip,keep,head,tail,max,width,empty,ansi,stderr,matches};
}
const file="src/reducers/filter-data.ts";
const content="// Generated from the pinned RTK TOML profiles by scripts/compile-filter-profiles.mjs.\nexport const profiles = "+JSON.stringify(profiles,null,2)+" as const;\nexport const commands:Record<string,readonly (keyof typeof profiles)[]>= "+JSON.stringify(commands)+";\n";
if(process.argv.includes("--check")){
  if(fs.readFileSync(file,"utf8").replaceAll("\r\n","\n")!==content)throw Error("Embedded RTK profile drift");
}else fs.writeFileSync(file,content);
