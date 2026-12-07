import {createHash} from "node:crypto";

/** Expose verbatim, version-bound passages of reviewed skills. Coordinates are one-based source lines. */
function outline(body:string) {
  const digest=createHash("sha256").update(body).digest("hex");
  const lines=body.match(/[^\n]*\n|[^\n]+$/g)??[];
  const sections:{line:number;level:number;title:string}[]=[];
  const notices:number[]=[];
  let fence="";
  for(const [index,line] of lines.entries()){
    if(fence){
      const close=/^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if(close?.[1]&&close[1][0]===fence[0]&&close[1].length>=fence.length)fence="";
      continue;
    }
    const open=/^ {0,3}(`{3,}|~{3,})/.exec(line);
    if(open?.[1]){fence=open[1];continue;}
    if(/^\s*(?:>\s*)?(?:\*\*)?(?:warning|important|remember|prerequisites?|restrictions?|dependencies)(?:\*\*)?\s*:/i.test(line))notices.push(index+1);
    const match=/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/.exec(line.trimEnd());
    if(match?.[1]&&match[2])sections.push({line:index+1,level:match[1].length,title:match[2]});
  }
  return {digest,lines,sections,notices};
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

/** Build one ECC index for the bounded queries on this skill revision. */
async function prepareSelector(id:string,body:string){
  const {sections,lines,digest,notices}=outline(body);
  const fullCommand="mana skills show "+id;
  const skip=new Set("a an and are as at by can could do does for from how i in into is it my of on or that the this to what when where which with would le la les des de du en un une pour est je qui que quel quelle dans sur".split(" "));
  const {skillSectionRanker}=await import("./local-skills.js");
  const entries=sections.map((s,i)=>({id:"skill:"+s.line,name:s.title,triggers:[],
    description:lines.slice(s.line,(sections[i+1]?.line??lines.length+1)-1).join("").slice(0,4096)}));
  const rank=skillSectionRanker(entries);
  const select=(goal:string)=>{
    const query=(goal.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter(term=>!skip.has(term)).join(" ");
    const hit=query?rank(query):undefined;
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
  };
  return {select,digest,lines,sections,notices,fullCommand};
}

/** Return a single complete section using the historical selection rules. */
export async function selectSkillSection(id:string,body:string,goal:string){
  validateGoal(goal);
  return (await prepareSelector(id,body)).select(goal);
}

function validateGoal(goal:string){
  if(!goal.trim()||goal.length>512)throw Error("Supply a goal of 1..512 characters");
}

/** Cover independent subquestions and retain marked requirements even outside the chosen sections. */
export async function selectSkillSections(id:string,body:string,goal:string){
  validateGoal(goal);
  const {select,digest,lines,sections,notices,fullCommand}=await prepareSelector(id,body);
  const meta={skill:id,sha256:digest,fullCommand};
  const full=()=>({...meta,mode:"full" as const,start:1,end:lines.length,text:body});
  const clauses=goal.split(/[?;\n]+|\b(?:and|et)\s+(?=(?:how|which|where|why|what|comment|quel\w*|où)\b)/iu).map(s=>s.trim()).filter(Boolean);
  if(clauses.length>4)return full();
  const hits=clauses.map(q=>select(q).section);
  const matches=hits.filter(s=>s!==null).sort((a,b)=>a.start-b.start||b.end-a.end);
  if(!matches.length)return {...meta,mode:"abstain" as const};
  if(matches.length<hits.length)return full();
  const passages=matches.filter((s,i)=>!matches.slice(0,i).some(p=>s.start>=p.start&&s.end<=p.end));
  const required:{start:number;end:number}[]=[];
  for(const s of sections){
    if(/^(?:prerequisites?|requirements?|restrictions?|dependencies|safety|warnings?|préconditions?|prérequis)\b/iu.test(s.title))
      required.push({start:s.line,end:(sections.find(n=>n.line>s.line&&n.level<=s.level)?.line??lines.length+1)-1});
  }
  for(const start of notices){
    let end=start;
    while(end<lines.length && lines[end]!.trim() && !sections.some(s=>s.line===end+1))end++;
    required.push({start,end});
  }
  const constraints=required.sort((a,b)=>a.start-b.start||b.end-a.end)
    .filter((r,i,all)=>![...passages,...all.slice(0,i)].some(p=>r.start>=p.start&&r.end<=p.end))
    .map(r=>({...r,text:lines.slice(r.start-1,r.end).join("")}));
  const answer={...meta,mode:"sections" as const,passages,constraints};
  const {countTokens}=await import("../metrics/tokenizer.js");
  return await countTokens(JSON.stringify(answer))>=await countTokens(body)?full():answer;
}
