import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {createInterface} from "node:readline";
import type {ResultStore} from "../storage/store.js";
import {SessionStateStore} from "../state/store.js";
import {consumerKey} from "./delivery.js";
import {ENGINE_POLICY,type Decision} from "./engine-cost.js";

/** Zero-based, half-open ranges in either the canonical reduced text or one RAW view. */
export type Range=readonly [number,number];
export type RecallSelection={kind:"full"}|{kind:"reduced";ranges:Range[]}|
  {kind:"raw";stream:"stdout"|"stderr"|"combined";ranges:Range[];text?:string}|
  {kind:"search";candidates:string[]};
interface Origin {id:string;engine:Decision}
const digest=(text:string)=>createHash("sha256").update(text).digest("hex");

/** Translate RAW coordinates only when a contiguous alignment or unique line proves correspondence.
 * Repeated lines in a partial projection are intentionally left unresolved.
 */
async function canonicalLines(store:ResultStore,session:string,id:string,canonical:string,
  view:Extract<RecallSelection,{kind:"raw"}>):Promise<Set<number>>{
  const lines=canonical.split(/\r?\n/), unique=new Map<string,number>(),seen=new Set<string>();
  for(const [n,line] of lines.entries())unique.set(line,unique.has(line)?-1:n);
  const selected=new Set<number>(),selectedUnique=new Set<string>(),duplicates=new Set<string>();
  let row=0,offset=-1;
  function consume(line:string){
    const pos=unique.get(line);
    if(row===0)offset=pos??-1;
    if(offset>=0 && lines[offset+row]!==line)offset=-1;
    if(pos!==undefined && pos>=0){
      if(seen.has(line))duplicates.add(line);
      seen.add(line);
    }
    if(view.ranges.some(([a,b])=>row>=a && row<b)){
      selected.add(row);
      if(line.trim() && pos!==undefined && pos>=0)selectedUnique.add(line);
    }
    row++;
  }
  if(view.text!==undefined){
    const rawLines=view.text.split(/\r?\n/);
    if(rawLines.at(-1)==="")rawLines.pop();
    for(const line of rawLines)consume(line);
  }else if(view.stream!=="combined"){
    const input=createReadStream(store.paths(session,id)[view.stream]);
    try{for await(const line of createInterface({input,crlfDelay:Infinity}))consume(line);}
    finally{input.destroy();}
  }
  if(offset>=0)return new Set([...selected].map(n=>n+offset));
  return new Set([...selectedUnique].filter(s=>!duplicates.has(s)).map(s=>unique.get(s)!));
}

/** Resolve one live referring observation. Ambiguity, expired receipts and search remain global costs. */
export async function recallOrigin(store:ResultStore,session:string,id:string|undefined,view?:RecallSelection):
  Promise<{origin?:Origin;candidates?:string[]}>{
  if(view?.kind==="search")return {candidates:[...new Set(view.candidates)]};
  if(!id)return {};
  const target=await store.readReduced(session,id);
  if(!target)return {};
  const direct=target.delivery?.engine;
  if(direct && direct.engine!=="full"){
    if(direct.version!==ENGINE_POLICY)return {};
    const contract=target.delivery?.span;
    if(contract){
      const state=await new SessionStateStore(store.getHome()).presentationScope(session);
      if(contract.session!==session || contract.generation!==state.generation || contract.consumer!==consumerKey() ||
        !(Date.now()<contract.expiresAt) || !state.observations.some(a=>a.id===id && a.presented!==false))return {};
    }
    return {origin:{id,engine:direct}};
  }
  if(!view)return {};
  const consumer=consumerKey(),state=await new SessionStateStore(store.getHome()).presentationScope(session);
  if(!state.complete)return {};
  const hash=digest(target.text),now=Date.now();
  const candidates: {id:string;engine?:Decision}[]=[];
  let positions:Set<number>|undefined;
  for(const anchor of state.observations){
    if(anchor.mode!=="spans" || anchor.presented===false || anchor.generation!==state.generation || anchor.consumer!==consumer)continue;
    const delivery=(await store.readReduced(session,anchor.id))?.delivery, contract=delivery?.span;
    if(!contract || contract.version!=="mana.span.v1" || contract.session!==session || contract.generation!==state.generation ||
       contract.consumer!==consumer || !(now<contract.expiresAt) || !contract.dependencies.some(d=>d.id===id && d.textSha===hash))continue;
    const segments=contract.segments.filter(s=>s.target===id);
    if(!segments.length)continue;
    if(view.kind==="raw")positions??=await canonicalLines(store,session,id,target.text,view);
    const covers=segments.some(s=>view.kind==="full" || (view.kind==="reduced"
      ? view.ranges.some(([a,b])=>a<s.source+s.length && s.source<b)
      : [...positions!].some(n=>s.source<=n && n<s.source+s.length)));
    if(covers)candidates.push({id:anchor.id,engine:delivery?.engine});
  }
  const only=candidates.length===1?candidates[0]:undefined;
  return {candidates:candidates.map(c=>c.id),origin:only?.engine?.engine==="spans" && only.engine.version===ENGINE_POLICY?{id:only.id,engine:only.engine}:undefined};
}
