import {createHash} from "node:crypto";

/** Expose verbatim, version-bound passages of reviewed skills. Coordinates are one-based source lines. */
function outline(body:string) {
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
  return {digest,lines,sections};
}

/** Read an outline or a section only at its verified revision. */
export function skillExcerpt(body:string,operation:string,args:string[]):string {
  const {digest,lines,sections}=outline(body);
  if(operation==="sections"&&!args.length)return [digest,...sections.map(s=>s.line+" "+s.title)].join("\n")+"\n";
  if(operation!=="show"||args.length!==3||args[0]!=="--section"||args[2]!==digest||!/^\d+$/.test(args[1]??""))
    throw Error("Use skills sections for current line numbers and revision");
  const section=sections.find(s=>s.line===Number(args[1]));
  if(!section)throw Error("Unknown skill section");
  const next=sections.find(s=>s.line>section.line&&s.level<=section.level);
  return lines.slice(section.line-1,next?next.line-1:undefined).join("");
}

/** Rank the section's own lines, then return the complete selected section and its heading ancestry. */
export async function selectSkillSection(id:string,body:string,goal:string){
  if(!goal.trim()||goal.length>512)throw Error("Supply a goal of 1..512 characters");
  const {sections,lines,digest}=outline(body);
  const fullCommand="mana skills show "+id;
  const skip=new Set("a an and are as at by can could do does for from how i in into is it my of on or that the this to what when where which with would le la les des de du en un une pour est je qui que quel quelle dans sur".split(" "));
  const query=(goal.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter(term=>!skip.has(term)).join(" ");
  const {rankSkillSections}=await import("./local-skills.js");
  const entries=sections.map((s,i)=>({id:"skill:"+s.line,name:s.title,triggers:[],
    description:lines.slice(s.line,(sections[i+1]?.line??lines.length+1)-1).join("").slice(0,4096)}));
  const hit=query?rankSkillSections(entries,query):undefined;
  const index=sections.findIndex(s=>hit?.id==="skill:"+s.line);
  const selected=sections[index];
  if(!hit||!selected||!(hit.exact||hit.anchorTerms.length||hit.matchedTerms.length>=2))
    return {skill:id,sha256:digest,fullCommand,section:null};
  const parents:typeof sections=[];
  for(const s of sections.slice(0,index+1)){
    while(parents.length && parents.at(-1)!.level>=s.level)parents.pop();
    parents.push(s);
  }
  const end=(sections.slice(index+1).find(s=>s.level<=selected.level)?.line??lines.length+1)-1;
  return {skill:id,sha256:digest,fullCommand,section:{title:selected.title,start:selected.line,end,
    headings:parents.map(s=>({line:s.line,title:s.title})),text:lines.slice(selected.line-1,end).join("")}};
}
