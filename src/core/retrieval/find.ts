import type {ResultStore} from "../storage/store.js";
import {SessionStateStore} from "../state/store.js";
import {searchEvidence} from "./search.js";

/** Fuse within-result lexical rank and recency, as in Context Mode's project-scope search. */
export async function findEvidence(store:ResultStore,session:string,query:string,source:"cli"|"mcp"){
  if(!query.trim()||query.length>256)throw Error("Supply 1..256 characters");
  const refs=await new SessionStateStore(store.getHome()).recentEvidence(session);
  const hits:{result:string;stream:string;line:number;part:number;excerpt:string;allTerms:boolean;score:number}[]=[];
  let expired=0,visited=0,expiredCopies=0;
  // Probe recent evidence first. Pay the cold index cost only if no hit matches every query term.
  const candidates=refs.slice(0,32);
  for(const [age,ids] of candidates.entries()){
    if(age>=8 && age%8===0 && hits.some(hit=>hit.allTerms))break;
    visited++;
    let available=false;
    for (const id of ids) try{
      const answer=await searchEvidence(store,session,id,query,6,"internal",process.env.MANA_RETRIEVAL_MODE==="hybrid"?"hybrid":"line");
      for(const [index,hit] of answer.hits.entries()){
        hits.push({result:id,stream:String(hit.stream),line:Number(hit.line),part:Number(hit.part),
          excerpt:String(hit.excerpt),allTerms:hit.allTerms===1,score:1/(61+index)+1/(61+age)});
      }
      available=true;break;
    }catch(error){
      if((error as NodeJS.ErrnoException).code==="ENOENT" || error instanceof Error && error.message.startsWith("Unknown or expired result ID"))expiredCopies++;
      else throw error;
    }
    if (!available) expired++;
  }
  hits.sort((a,b)=>Number(b.allTerms)-Number(a.allTerms)||b.score-a.score);
  // A repeated excerpt is a display duplicate. Each original remains addressable in its evidence.
  const seen=new Set<string>(), distinct:typeof hits=[];
  const duplicates:typeof hits=[];
  for (const hit of hits) {
    const key=JSON.stringify([hit.stream,hit.excerpt]);
    if (seen.has(key)) {duplicates.push(hit);continue;}
    seen.add(key);distinct.push(hit);
  }
  const page=[...distinct,...duplicates].sort((a,b)=>Number(b.allTerms)-Number(a.allTerms)).slice(0,8);
  const duplicateExcerpts=duplicates.filter(hit=>!page.includes(hit)).length;
  const result={...(duplicateExcerpts?{duplicateExcerpts}:{}),searched:visited-expired,expired,...(expiredCopies>expired?{expiredCopies}:{}),olderOmitted:refs.length-visited,...(visited>8?{coldSearched:visited-8}:{}),hits:page};
  const ids=[...new Set(page.map(hit=>hit.result))];
  await store.recordRetrieval(session,ids.length===1?ids[0]:undefined,"search",source,JSON.stringify(result),undefined,{kind:"search",candidates:ids});
  return result;
}
