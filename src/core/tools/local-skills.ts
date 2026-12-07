import {createHash} from "node:crypto";
import {existsSync,promises as fs} from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {parse} from "yaml";
import {redactSensitiveText} from "../redaction/value.js";
import {withinBudget} from "../context/resume-pack.js";

const require=createRequire(import.meta.url);
const asset="references/upstream/snapshots/ecc/scripts/lib/context-retrieval.cjs";
const bundled=[new URL("../../../"+asset,import.meta.url),new URL("../../../../"+asset,import.meta.url)].find(u=>existsSync(u));
if(!bundled)throw Error("Mana Gate skill ranking module unavailable");
const ranking=require(fileURLToPath(bundled)) as {
  buildRetrievalIndex(entries:unknown[]):unknown;
  searchRetrieval(index:unknown,query:string,options:{limit:number}):{id:string;exact:boolean;matchedTerms:string[];anchorTerms:string[]}[];
};
const validId=/^[a-z0-9][a-z0-9-]{0,79}$/;
const safe=(v:unknown,n:number)=>typeof v==="string"?redactSensitiveText(v.trim().slice(0,n)):"";
const tags=(v:unknown)=>(Array.isArray(v)?v:[v]).slice(0,12).map(s=>safe(s,100)).filter(Boolean);
export interface SkillMetadata {id:string;description:string;domain:string;technologies:string[];conditions:string[];dependencies:string[];version:string;origin:string;revision:string;estimatedTokens:number}
interface Entry {meta:SkillMetadata;file:string}

/** One physical directory level, explicit roots only, bounded reads; discovery never evaluates a skill or reads its full body for ranking. */
async function inventory(root:string){
  const configured:unknown=JSON.parse(process.env.MANA_SKILL_ROOTS??"[]");
  if(!Array.isArray(configured)||configured.length>4||configured.some(d=>typeof d!=="string"||!path.isAbsolute(d)))throw Error("MANA_SKILL_ROOTS requires up to four absolute local directories");
  const project=await fs.realpath(root),dirs=[path.join(project,".agents","skills"),path.join(project,"skills"),...configured as string[]];
  const found=new Map<string,Entry>(),duplicates=new Set<string>(),visited=new Set<string>();
  let count=0;
  for(const [index,dir] of dirs.entries()){
    if(/^(?:\\\\|\/\/)/.test(dir))throw Error("Select a local skill root");
    const real=await fs.realpath(dir).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return "";throw e;});
    if(!real||path.relative(path.resolve(dir),real)!==""||visited.has(real))continue;
    visited.add(real);
    const directory=await fs.opendir(real);
    for await(const d of directory){
      if(++count>512)throw Error("Skill discovery exceeds the 512-entry budget");
      if(!d.isDirectory()||!validId.test(d.name))continue;
      const file=path.join(real,d.name,"SKILL.md");
      const physical=await fs.realpath(file).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return "";throw e;});
      if(!physical||path.relative(file,physical)!=="")continue;
      const handle=await fs.open(file,"r");
      try{
        const st=await handle.stat();if(!st.isFile()||st.size>131072)continue;
        const buffer=Buffer.alloc(Math.min(st.size,8192)),{bytesRead}=await handle.read(buffer,0,buffer.length,0);
        const header=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(buffer.subarray(0,bytesRead).toString("utf8"));if(!header)continue;
        let v;try{v=parse(header[1]!,{maxAliasCount:0,schema:"core"});}catch{continue;}
        if(!v||v.name!==d.name||typeof v.description!=="string"||!v.description.trim())continue;
        const revision=createHash("sha256").update(header[0]).update([st.ino,st.size,st.mtimeMs,st.ctimeMs].join("/")).digest("hex");
        const meta:SkillMetadata={id:d.name,description:safe(v.description,512),domain:safe(v.domain,80),technologies:tags(v.technologies),
          conditions:tags(v.conditions),dependencies:tags(v.dependencies),version:safe(String(v.version??""),32),origin:index<2?"project":"configured-"+(index-1),revision,estimatedTokens:Math.ceil(st.size/4)};
        if(found.has(meta.id))duplicates.add(meta.id);
        else found.set(meta.id,{meta,file});
      }finally{await handle.close();}
    }
  }
  for(const id of duplicates)found.delete(id);
  return found;
}

/** Score section text with the same pinned ECC ranker as local skill discovery. */
export function skillSectionRanker(entries:{id:string;name:string;description:string;triggers:string[]}[]){
  const index=ranking.buildRetrievalIndex(entries);
  return (query:string)=>ranking.searchRetrieval(index,query,{limit:1})[0];
}

/** Rank only admitted metadata using ECC's pinned field-weighted lexical and n-gram retrieval. */
export function rankSkills(items:SkillMetadata[],query:string):SkillMetadata[]{
  if(!query.trim()||query.length>256)throw Error("Supply 1..256 characters");
  const byId=new Map(items.map(m=>["skill:"+m.id,m]));
  const entries=items.map(m=>({id:"skill:"+m.id,name:m.id,description:m.description,
    triggers:[...m.technologies,...m.conditions],ownerModuleId:m.domain,packId:m.domain}));
  return ranking.searchRetrieval(ranking.buildRetrievalIndex(entries),query,{limit:5}).map(hit=>byId.get(hit.id)!);
}

/** No body is included. Discovered metadata is untrusted and cannot grant permission. */
export async function discoverSkills(root:string,query:string){
  const entries=await inventory(root);
  return rankSkills([...entries.values()].map(e=>e.meta),query);
}

/** Explicit selection requires the current discovery receipt. Refuse duplicates, stale files and path substitutions. */
export async function openSkill(root:string,id:string,revision:string){
  const entry=(await inventory(root)).get(id);
  if(!entry||entry.meta.revision!==revision)throw Error("Skill missing, ambiguous or stale");
  const handle=await fs.open(entry.file,"r");
  try{
    const before=await handle.stat();
    if(!before.isFile()||before.size>131072||path.relative(entry.file,await fs.realpath(entry.file))!=="")throw Error("Skill changed");
    const buffer=Buffer.alloc(before.size);let used=0;
    while(used<buffer.length){const r=await handle.read(buffer,used,buffer.length-used,used);if(!r.bytesRead)throw Error("Skill changed");used+=r.bytesRead;}
    const source=buffer.toString("utf8"),header=/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(source);
    const after=await fs.stat(entry.file);
    if(!header||path.relative(entry.file,await fs.realpath(entry.file))!==""||before.dev!==after.dev||before.ino!==after.ino||
      createHash("sha256").update(header[0]).update([after.ino,after.size,after.mtimeMs,after.ctimeMs].join("/")).digest("hex")!==revision)throw Error("Skill changed");
    const body=redactSensitiveText(source.slice(header[0].length)).trim();
    if(body.length>16384)throw Error("Skill body exceeds the interactive read limit");
    return withinBudget([body],8192);
  }finally{await handle.close();}
}
