import {createHash} from "node:crypto";

/** Expose verbatim, version-bound passages of reviewed skills. Coordinates are one-based source lines. */
export function skillExcerpt(body:string,operation:string,args:string[]):string {
  const digest=createHash("sha256").update(body).digest("hex");
  const lines=body.match(/[^\n]*\n|[^\n]+$/g)??[];
  const sections:{line:number;level:number;title:string}[]=[];
  let fence="";
  for(const [index,line] of lines.entries()){
    if(fence){
      const close=/^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if(close?.[1]&&close[1][0]===fence[0]&&close[1].length>=fence.length)fence="";
      continue;
    }
    const open=/^ {0,3}(`{3,}|~{3,})/.exec(line);
    if(open?.[1]){fence=open[1];continue;}
    const match=/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/.exec(line.trimEnd());
    if(match?.[1]&&match[2])sections.push({line:index+1,level:match[1].length,title:match[2]});
  }
  if(operation==="sections"&&!args.length)return [digest,...sections.map(s=>s.line+" "+s.title)].join("\n")+"\n";
  if(operation!=="show"||args.length!==3||args[0]!=="--section"||args[2]!==digest||!/^\d+$/.test(args[1]??""))
    throw Error("Use skills sections for current line numbers and revision");
  const section=sections.find(s=>s.line===Number(args[1]));
  if(!section)throw Error("Unknown skill section");
  const next=sections.find(s=>s.line>section.line&&s.level<=section.level);
  return lines.slice(section.line-1,next?next.line-1:undefined).join("");
}
