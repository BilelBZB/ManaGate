import {createHash} from "node:crypto";
import {countTokens} from "../metrics/tokenizer.js";
import type {ManaResult} from "../../domain/types.js";
import {excerpt} from "./excerpt.js";
import {goalTerms} from "./goal-anchors.js";

export interface PresentationChoice { hash:string; replacement?:string }
export type PresentationHistory=Record<string,PresentationChoice>;

/** Freeze previously delivered choices while their recovery and diagnostic contracts still hold. */
export async function packObservations(results:ManaResult[],budget:number,history:PresentationHistory,goal="") {
  if(!Number.isInteger(budget)||budget<32||budget>65536)throw Error("Context budget must be 32..65536 tokens");
  if(!results.length||results.length>32||new Set(results.map(r=>r.resultId)).size!==results.length)throw Error("Choose 1..32 distinct results");
  const choices:PresentationHistory={...history};
  const rows=results.map(result=>{
    const id=result.resultId,hash=createHash("sha256").update(result.text).digest("hex");
    const prior=history[id];
    if(prior && prior.hash!==hash)throw Error("Previously presented evidence changed: "+id);
    const full="["+id+"]\n"+result.text;
    const protect=!result.retrievable || result.integrity!==undefined || result.status!=="PASS" || Boolean(result.diagnostics?.length) ||
      /\b(?:error|erreur|fatal|exception|warning|warn|sqlstate|failed(?![=:]0)|failure)\b/i.test(result.text);
    choices[id]=!prior||protect?{hash}:prior;
    return {id,result,full,visible:choices[id]!.replacement??full,eligible:!prior&&!protect};
  });
  const render=()=>rows.map(row=>row.visible).join("\n\n")+"\n";
  const fullText=rows.map(row=>row.full).join("\n\n")+"\n";
  const fullTokens=await countTokens(fullText);
  let text=render(),returnedTokens=text===fullText?fullTokens:await countTokens(text),evaluatedCandidates=0;
  if (returnedTokens>budget) {
    const terms=goalTerms(goal);
    const candidates=await Promise.all(rows.filter(row=>row.eligible).map(async row=>{
      const compact="["+row.id+" "+row.result.status+"]\n"+excerpt(row.result.text,180)+"\n[full: mana result show "+row.id+"]";
      const [a,b]=await Promise.all([countTokens(row.full),countTokens(compact)]);
      const lower=terms.length?row.result.text.toLowerCase():"";
      const relevance=terms.filter(t=>lower.includes(t)).length;
      return {row,compact,saving:a-b,relevance};
    }));
    evaluatedCandidates=candidates.length;
    for(const {row,compact} of candidates.filter(c=>c.saving>0).sort((a,b)=>a.relevance-b.relevance || b.saving-a.saving)){
      if(returnedTokens<=budget)break;
      row.visible=compact;
      const next=render(),cost=await countTokens(next);
      if(cost>=returnedTokens){row.visible=row.full;continue;}
      choices[row.id]={hash:choices[row.id]!.hash,replacement:compact};
      text=next;returnedTokens=cost;
    }
  }
  if(Object.keys(choices).length>8192)throw Error("Context presentation history is full for this session");
  return {choices,text,metrics:{encoding:"o200k_base",budget,fullTokens,returnedTokens,evaluatedCandidates,savedTokens:fullTokens-returnedTokens,
    overBudgetTokens:Math.max(0,returnedTokens-budget),referenced:rows.filter(r=>choices[r.id]?.replacement!==undefined).map(r=>r.id)}};
}
