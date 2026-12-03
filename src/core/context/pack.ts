import {createHash} from "node:crypto";
import {countTokens} from "../metrics/tokenizer.js";
import type {ManaResult} from "../../domain/types.js";
import {excerpt} from "./excerpt.js";

export interface PresentationChoice { hash:string; replacement?:string }
export type PresentationHistory=Record<string,PresentationChoice>;

/** Reuse prior presentations within the active generation, then spend the remaining budget on fresh observations. */
export async function packObservations(results:ManaResult[],budget:number,history:PresentationHistory) {
  if(!Number.isInteger(budget)||budget<32||budget>65536)throw Error("Context budget must be 32..65536 tokens");
  if(!results.length||results.length>32||new Set(results.map(r=>r.resultId)).size!==results.length)throw Error("Choose 1..32 distinct results");
  const choices:PresentationHistory={...history};
  const rows=await Promise.all(results.map(async r=>{
    const id=r.resultId,hash=createHash("sha256").update(r.text).digest("hex");
    const prior=history[id];
    if(prior && prior.hash!==hash)throw Error("Previously presented evidence changed: "+id);
    const full="["+id+"]\n"+r.text;
    const visible=prior?.replacement??full;
    choices[id]=prior??{hash};
    const critical=r.integrity!==undefined || r.status!=="PASS" || r.diagnostics?.length || /\b(?:error|erreur|fatal|exception|warning|warn|sqlstate|failed(?![=:]0)|failure)\b/i.test(r.text);
    if(prior||critical)return {id,full,visible,saving:0,compact:""};
    const compact="["+id+" "+r.status+"]\n"+excerpt(r.text,180)+"\n[full: mana result show "+id+"]";
    const [a,b]=await Promise.all([countTokens(full),countTokens(compact)]);
    return {id,full,visible,saving:a-b,compact};
  }));
  const render=()=>rows.map(row=>row.visible).join("\n\n")+"\n";
  const fullTokens=await countTokens(rows.map(row=>row.full).join("\n\n")+"\n");
  let text=render(),returnedTokens=await countTokens(text);
  for(const row of rows.filter(r=>r.saving>0).sort((a,b)=>b.saving-a.saving)){
    if(returnedTokens<=budget)break;
    row.visible=row.compact;
    const next=render(),cost=await countTokens(next);
    if(cost>=returnedTokens){row.visible=row.full;continue;}
    choices[row.id]={hash:choices[row.id]!.hash,replacement:row.compact};
    text=next;returnedTokens=cost;
  }
  if(Object.keys(choices).length>8192)throw Error("Context presentation history is full for this session");
  return {choices,text,metrics:{encoding:"o200k_base",budget,fullTokens,returnedTokens,savedTokens:fullTokens-returnedTokens,
    overBudgetTokens:Math.max(0,returnedTokens-budget),referenced:rows.filter(r=>choices[r.id]?.replacement!==undefined).map(r=>r.id)}};
}
