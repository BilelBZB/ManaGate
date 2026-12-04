import {createHash} from "node:crypto";
import {promises as fs} from "node:fs";
import path from "node:path";
import {goalTerms} from "../context/goal-anchors.js";
import {countTokens} from "../metrics/tokenizer.js";
import {redactSensitiveText} from "../redaction/value.js";
import {visibleSources, workspaceGraph} from "./index.js";
import {rankedFiles} from "./map.js";
import type {GraphNode} from "./validate.js";

interface Passage {file:string;start:number;end:number}
interface Candidate extends Passage {score:number;node:GraphNode;lines:string[];hash:string;rank:number}
const tokens=(q:string)=>goalTerms(q.replace(/([a-z0-9])([A-Z])/g,"$1 $2"));
const overlap=(text:string,words:string[])=>words.filter(w=>text.toLowerCase().includes(w)).length;

/** Open only the selected Git-visible physical file. Stale evidence is withheld, including entire sensitive files. */
async function verifiedLines(root:string,file:string,hash:string){
  const absolute=path.resolve(root,file),relative=path.relative(root,absolute);
  if(!relative||relative.startsWith("..")||path.isAbsolute(relative))return;
  try{
    if(path.relative(absolute,await fs.realpath(absolute))!=="")return;
    const handle=await fs.open(absolute,"r");
    try{
      const before=await handle.stat();
      if(!before.isFile()||before.size>2*1024*1024)return;
      const bytes=Buffer.alloc(before.size);
      let offset=0;
      while(offset<bytes.length){
        const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);
        if(!bytesRead)return;
        offset+=bytesRead;
      }
      const after=await fs.stat(absolute);
      if(before.size!==after.size||before.ino!==after.ino||before.dev!==after.dev||
        path.relative(absolute,await fs.realpath(absolute))!==""||createHash("sha256").update(bytes).digest("hex")!==hash)return;
      const source=bytes.toString("utf8");
      if(source.includes("\0")||redactSensitiveText(source)!==source)return;
      return source.split(/\r?\n/);
    }finally{await handle.close();}
  }catch(e){if(["ENOENT","EACCES","EPERM","ENOTDIR","ELOOP"].includes((e as NodeJS.ErrnoException).code??""))return;throw e;}
}

/** Return source-backed, contiguous ranges and scored coordinates within an exact local token budget. */
export async function selectCode(cwd:string,query:string,budget=1500,home?:string){
  if(!Number.isSafeInteger(budget)||budget<1||budget>8192)throw Error("Select budget must be 1..8192 tokens");
  const root=await fs.realpath(cwd),graph=await workspaceGraph(root,home);
  const initial=rankedFiles(graph,query,20),words=tokens(query);
  const visible=new Set(visibleSources(root)),byFile=new Map<string,GraphNode[]>(),byId=new Map(graph.nodes.map(n=>[n.id,n]));
  // Include incoming test and wiring evidence. A directed dependency PageRank mostly visits callees.
  const seeded=new Set(initial.slice(0,6)),neighborIds=new Set<string>(),neighbors=new Set<string>();
  for(const e of graph.edges){
    if(!["calls","injects","bean_product","tests_type","implements","extends"].includes(e.relation)||!["inferred","resolved"].includes(e.status??""))continue;
    const a=byId.get(e.source),b=byId.get(e.target);
    if(!a||!b||a.source_file===b.source_file)continue;
    for(const [from,to] of [[a,b],[b,a]] as const)if(seeded.has(from.source_file)){
      neighborIds.add(to.id);neighbors.add(to.source_file);
    }
  }
  const ranked=[...new Set([...initial.slice(0,12),...[...neighbors].slice(0,8),...initial])].slice(0,20);
  for(const n of graph.nodes){const list=byFile.get(n.source_file);if(list)list.push(n);else byFile.set(n.source_file,[n]);}
  const candidates:Candidate[]=[],verified=new Set<string>();let withheld=0;
  for(const [rank,file] of ranked.entries()){
    const unit=byId.get("file:"+file),hash=unit?.sha256;
    if(!unit||!hash||!visible.has(file)){withheld++;continue;}
    const lines=await verifiedLines(root,file,hash);
    if(!lines){withheld++;continue;}
    verified.add(file);
    const add=(node:GraphNode,start:number,end:number)=>{
      if(end<start||start<1||end>lines.length)return;
      const body=lines.slice(start-1,end).join("\n");
      if(body.length>32000)return;
      const hits=overlap(body,words),symbolHits=overlap([node.label,node.java?.signature??""].join(" "),words);
      const fileHits=overlap(path.basename(file),words);
      const linked=neighborIds.has(node.id);
      if(!hits&&!symbolHits&&!fileHits&&!linked)return;
      const score=2*hits+3*symbolHits+fileHits+Number(linked)+2/(rank+1);
      candidates.push({file,start,end,lines,hash,score,node,rank});
    };
    if(lines.length<=18){add(unit,1,lines.length);continue;}
    for(const n of byFile.get(file)??[]){
      if((n.java?.kind==="method"||n.java?.kind==="constructor")&&n.startLine&&n.endLine)add(n,n.startLine,n.endLine);
      if(n.java?.kind&&["class","record","interface","enum"].includes(n.java.kind)&&n.startLine&&typeof n.source_location==="number")
        add(n,n.startLine,n.java.headerEndLine??n.source_location);
    }
  }
  candidates.sort((a,b)=>b.score-a.score||a.rank-b.rank||a.start-b.start);
  const passages:Passage[]=[],files:string[]=[],used=new Map<string,number>(),selected=new Set<string>();
  let text="";
  // One high-ranking range per file before filling further ranges; never cut a method to fit.
  const threshold=Math.max(2,(candidates[0]?.score??0)*0.45);
  for(const round of [1,2]){
    for(const c of candidates){
      if(passages.length>=6||c.score<threshold)break;
      if(!used.has(c.file)&&files.length>=3)continue;
      if((used.get(c.file)??0)>=round||passages.some(p=>p.file===c.file&&p.start<=c.end&&c.start<=p.end))continue;
      const symbol=c.node.java?.signature??c.node.java?.qualified??"";
      const head=JSON.stringify(c.file)+" L"+c.start+"-"+c.end+(symbol?" "+symbol:"")+
        (used.has(c.file)?"":" sha256="+c.hash);
      const next=text+head+"\n"+c.lines.slice(c.start-1,c.end).join("\n")+"\n";
      if(await countTokens(next)>budget)continue;
      text=next;selected.add(c.node.id);
      if(c.node.id==="file:"+c.file)for(const n of byFile.get(c.file)??[])selected.add(n.id);
      if(!used.has(c.file))files.push(c.file);
      used.set(c.file,(used.get(c.file)??0)+1);passages.push({file:c.file,start:c.start,end:c.end});
    }
  }
  // Package/import declarations remain separate source ranges, with their original file and coordinates.
  for(const file of files){
    const c=candidates.find(p=>p.file===file)!;
    for(const n of byFile.get(file)??[]){
      if(!n.id.includes("#imports:")||!n.startLine||!n.endLine||passages.some(p=>p.file===file&&p.start<=n.startLine!&&p.end>=n.endLine!))continue;
      const name=n.label.split(".").at(-1)!;
      if(!passages.some(p=>p.file===file&&c.lines.slice(p.start-1,p.end).some(l=>l.includes(name))))continue;
      const textRange=c.lines.slice(n.startLine-1,n.endLine).join("\n");
      const next=text+JSON.stringify(file)+" L"+n.startLine+"-"+n.endLine+" import\n"+textRange+"\n";
      if(await countTokens(next)<=budget){text=next;passages.push({file,start:n.startLine,end:n.endLine});}
    }
  }
  const relations=new Set<string>();
  for(const e of graph.edges){
    if(!["calls","injects","bean_product","tests_type","implements","extends"].includes(e.relation)||(!selected.has(e.source)&&!selected.has(e.target)))continue;
    const a=byId.get(e.source),b=byId.get(e.target);
    if(!a||!b||!verified.has(a.source_file)||!verified.has(b.source_file))continue;
    const line=(a.java?.qualified??a.label)+" "+e.relation+" "+(b.java?.qualified??b.label)+" ["+e.status+"] @ "+JSON.stringify(e.source_file)+":"+e.source_location+"\n";
    if(relations.has(line))continue;relations.add(line);
    if(await countTokens(text+line)<=budget)text+=line;
    if(relations.size>=4)break;
  }
  for(const file of ranked.filter(f=>verified.has(f)&&!files.includes(f)).slice(0,2)){
    const line="Also inspect "+JSON.stringify(file)+" sha256="+byId.get("file:"+file)!.sha256+"\n";
    if(await countTokens(text+line)<=budget){text+=line;files.push(file);}
  }
  const note=withheld?withheld+" candidate file(s) unavailable or changed; reindex before using them.\n":!text?"No verified passage fits this query and budget.\n":"";
  if(note&&await countTokens(text+note)<=budget)text+=note;
  return {text,passages,files};
}
