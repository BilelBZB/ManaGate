import {createHash} from "node:crypto";
import {RESUME_PACK_BUDGET,withinBudget} from "../context/resume-pack.js";
import {eventRequest,missionHash,type MissionDocument} from "./mission.js";
import type {ManaBridge} from "./service.js";

/** Only an explicit operator request can append a shared claim. */
export const parseEventRequest=(input:unknown)=>eventRequest.parse(input);

/**
 * Integrity of the nominated evidence, never the truth of the claim that cites it.
 *
 * - `declared`: no evidence was nominated; the line is what an operator shared.
 * - `evidence unchanged`: the pinned receipt still matches byte for byte.
 * - `evidence changed` / `evidence unavailable`: the receipt drifted or cannot be read here.
 */
export type EvidenceStatus="declared"|"evidence unchanged"|"evidence changed"|"evidence unavailable";

/** Ranked entries included at most, once the mandatory part is in place. */
const MAX_RANKED=8;
/**
 * Smallest accepted budget. The frame (about 31 o200k tokens) plus the header with the mission id
 * and the full revision digest (about 100 tokens, needed by `mana bridge record`) already exceed
 * 128, so the former 128 floor always produced an empty pack. 192 leaves room for an objective and
 * a few constraints; larger mandatory parts fail explicitly.
 */
export const HANDOFF_MIN_BUDGET=192;

/** Pin the receipt produced by the existing mission-scoped, masked evidence reader. */
export async function pinnedEvidence(bridge:ManaBridge,id:string,result:string){
  const [evidence]=(await bridge.report(id,[result])).evidence;
  if(!evidence)throw Error("Mission evidence unavailable");
  return {result:evidence.result,sha256:createHash("sha256").update(JSON.stringify(evidence)).digest("hex")};
}

/** One physical line per entry, so trimming by line never splits an entry. */
const oneLine=(text:string)=>text.replace(/[\r\n]+/g," ").trim();

/** Frame lines added by `withinBudget` around the body (open marker, note, close marker). */
let frameLines:number|undefined;
async function frameOverhead(){
  return frameLines??=(await withinBudget(["x"],Number.MAX_SAFE_INTEGER)).split("\n").length-1;
}

/**
 * Build the handoff pack for one explicitly shared mission.
 *
 * Order matters because `withinBudget` drops whole lines from the end:
 * 1. Mandatory part, never filtered by the query: header, objective, every constraint. If it does
 *    not fit the budget on its own, fail explicitly rather than hand over an incomplete mission.
 * 2. Ranked part: decisions, acceptance criteria, instructions and shared events, ordered by query
 *    coverage then recency. Each candidate is tried on its own, so an oversized entry is skipped
 *    without blocking shorter ones that follow.
 *
 * The status attached to an entry reports evidence integrity only (see {@link EvidenceStatus}).
 */
export async function handoffPack(bridge:ManaBridge,doc:MissionDocument,query:string,budget=RESUME_PACK_BUDGET){
  if(query.length>256||!query.trim()||!Number.isInteger(budget)||budget<HANDOFF_MIN_BUDGET||budget>RESUME_PACK_BUDGET)
    throw Error("Supply a query and a "+HANDOFF_MIN_BUDGET+".."+RESUME_PACK_BUDGET+" token budget");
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

  const header="Mission "+doc.id+" v"+doc.version+" base "+missionHash(doc)+" | "+ranked.length+
    " matches | full: mana bridge export <id> json | status = evidence integrity, not claim validation";
  const mandatory=[header,oneLine("Objective: "+doc.spec.objective),...doc.spec.constraints.map(c=>oneLine("Constraint: "+c))];
  let packed=await withinBudget(mandatory,budget);
  if(packed.split("\n").length!==mandatory.length+await frameOverhead())
    throw Error("Mission objective and constraints exceed the "+budget+"-token handoff budget; use mana bridge export "+doc.id+" json");

  const lines=[...mandatory];
  let included=0;
  for(const {e} of ranked){
    if(included>=MAX_RANKED)break;
    let status:EvidenceStatus="declared";
    if(e.proof){
      try{status=(await pinnedEvidence(bridge,doc.id,e.proof.result)).sha256===e.proof.sha256?"evidence unchanged":"evidence changed";}
      catch{status="evidence unavailable";}
    }
    const line=oneLine("["+e.kind+"; "+status+(e.proof?"; "+e.proof.result:"")+"] "+e.text);
    const candidate=await withinBudget([...lines,line],budget);
    // An entry that does not fit is trimmed back off by withinBudget: skip it and try the next one.
    if(candidate!==packed){lines.push(line);packed=candidate;included++;}
  }
  return packed;
}
