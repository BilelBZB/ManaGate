import {createHash} from "node:crypto";
import {RESUME_PACK_BUDGET,withinBudget} from "../context/resume-pack.js";
import {eventRequest,missionHash,type MissionDocument} from "./mission.js";
import type {ManaBridge} from "./service.js";

/** Only an explicit operator request can append a shared claim. */
export const parseEventRequest=(input:unknown)=>eventRequest.parse(input);

/** Pin the receipt produced by the existing mission-scoped, masked evidence reader. */
export async function pinnedEvidence(bridge:ManaBridge,id:string,result:string){
  const [evidence]=(await bridge.report(id,[result])).evidence;
  if(!evidence)throw Error("Mission evidence unavailable");
  return {result:evidence.result,sha256:createHash("sha256").update(JSON.stringify(evidence)).digest("hex")};
}

/** Rank explicitly shared entries by query coverage then recency, checking only nominated evidence. */
export async function handoffPack(bridge:ManaBridge,doc:MissionDocument,query:string,budget=RESUME_PACK_BUDGET){
  if(query.length>256||!query.trim()||!Number.isInteger(budget)||budget<128||budget>RESUME_PACK_BUDGET)
    throw Error("Supply a query and a 128..600 token budget");
  const terms=(s:string)=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]);
  const wanted=terms(query);
  const items=(doc.events??[]).map((e,i)=>({...e,order:i+1}));
  for(const [kind,values] of [["decision",doc.spec.decisions],["criterion",doc.spec.acceptance],["task",doc.spec.instructions]] as const){
    for(const text of values)items.push({kind,text,order:0});
  }
  const ranked=items.map(e=>{
    const words=terms(e.kind+" "+e.text);
    return {e,score:[...wanted].filter(w=>words.has(w)).length};
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||b.e.order-a.e.order);
  const header="Mission "+doc.id+" v"+doc.version+" "+missionHash(doc)+" | "+ranked.length+" matches; full: mana bridge export "+doc.id+" json";
  const lines=[header];
  let packed=await withinBudget(lines,budget);
  const objective="Objective: "+doc.spec.objective;
  for(const {e} of ranked.slice(0,8)){
    let status="declared";
    if(e.proof){
      try{status=(await pinnedEvidence(bridge,doc.id,e.proof.result)).sha256===e.proof.sha256?"bytes verified":"evidence changed";}
      catch{status="evidence unavailable";}
    }
    const prefix="["+e.kind+"; "+status+(e.proof?"; "+e.proof.result:"")+"] ";
    const line=prefix+e.text.replace(/[\r\n]+/g," ");
    const candidate=await withinBudget([...lines,line],budget);
    if(candidate!==packed){lines.push(line);packed=candidate;}
  }
  return withinBudget([...lines,objective],budget);
}
