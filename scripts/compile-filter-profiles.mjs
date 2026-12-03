import fs from "node:fs";
import {parse} from "smol-toml";
const profiles={};
for(const name of ["gcc","make","markdownlint","nx","oxlint","spring-boot"]){
  const source=fs.readFileSync("references/upstream/snapshots/rtk/src/filters/"+name+".toml","utf8");
  const {filters}=parse(source);
  const {strip_lines_matching:strip=[],keep_lines_matching:keep=[],tail_lines:tail=0,max_lines:head=0,
    on_empty:empty="",truncate_lines_at:width=0,strip_ansi:ansi=false}=filters[name];
  profiles[name]={strip,keep,head,tail,width,empty,ansi};
}
const file="src/reducers/filter-data.ts";
const content="// Generated from the pinned RTK TOML profiles by scripts/compile-filter-profiles.mjs.\nexport const profiles = "+JSON.stringify(profiles,null,2)+" as const;\n";
if(process.argv.includes("--check")){
  if(fs.readFileSync(file,"utf8").replaceAll("\r\n","\n")!==content)throw Error("Embedded RTK profile drift");
}else fs.writeFileSync(file,content);
