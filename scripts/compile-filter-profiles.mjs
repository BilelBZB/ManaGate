import fs from "node:fs";
import path from "node:path";
import {parse} from "smol-toml";
const root="references/upstream/snapshots/rtk/src/filters";
const profiles={};
for(const file of fs.readdirSync(root).filter(n=>n.endsWith(".toml")).sort()){
  const name=path.basename(file,".toml");
  const {filters}=parse(fs.readFileSync(path.join(root,file),"utf8"));
  const {description,match_command,strip_lines_matching:strip=[],keep_lines_matching:keep=[],tail_lines:tail=0,
    head_lines:head=0,max_lines:max=0,on_empty:empty="",truncate_lines_at:width=0,strip_ansi:ansi=false,
    filter_stderr:stderr=false,match_output:matches=[],...unknown}=filters[name];
  if(Object.keys(unknown).length)throw Error("Unsupported pinned stage: "+name+" "+Object.keys(unknown));
  profiles[name]={command:match_command,strip,keep,head,tail,max,width,empty,ansi,stderr,matches};
}
const file="src/reducers/filter-data.ts";
const content="// Generated from the pinned RTK TOML profiles by scripts/compile-filter-profiles.mjs.\nexport const profiles = "+JSON.stringify(profiles,null,2)+" as const;\n";
if(process.argv.includes("--check")){
  if(fs.readFileSync(file,"utf8").replaceAll("\r\n","\n")!==content)throw Error("Embedded RTK profile drift");
}else fs.writeFileSync(file,content);
