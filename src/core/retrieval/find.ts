import type {ResultStore} from "../storage/store.js";
import {SessionStateStore} from "../state/store.js";
import {searchEvidence} from "./search.js";

/** Fuse within-result lexical rank and recency, as in Context Mode's project-scope search. */
export async function findEvidence(store:ResultStore,session:string,query:string,source:"cli"|"mcp"){
  if(!query.trim()||query.length>256)throw Error("Supply 1..256 characters");
  const refs=await new SessionStateStore(store.getHome()).recentEvidence(session);
  const hits:{result:string;stream:string;line:number;part:number;excerpt:string;allTerms:boolean;score:number}[]=[];
  let expired=0;
  const candidates=refs.slice(0,8);
  for(const [age,id] of candidates.entries()){
    try{
      const answer=await searchEvidence(store,session,id,query,6,"internal");
      for(const [index,hit] of answer.hits.entries()){
        hits.push({result:id,stream:String(hit.stream),line:Number(hit.line),part:Number(hit.part),
          excerpt:String(hit.excerpt),allTerms:hit.allTerms===1,score:1/(61+index)+1/(61+age)});
      }
    }catch(error){
      if((error as NodeJS.ErrnoException).code==="ENOENT" || error instanceof Error && error.message.startsWith("Unknown or expired result ID"))expired++;
      else throw error;
    }
  }
  hits.sort((a,b)=>Number(b.allTerms)-Number(a.allTerms)||b.score-a.score);
  const result={searched:candidates.length-expired,expired,olderOmitted:refs.length-candidates.length,hits:hits.slice(0,8)};
  await store.recordRetrieval(session,"","search",source,JSON.stringify(result));
  return result;
}
