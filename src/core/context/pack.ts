import { createHash } from "node:crypto";
import { countTokens } from "../metrics/tokenizer.js";
import type { ManaResult } from "../../domain/types.js";
import { createContentReplacementState, generatePreview, partitionByPriorDecision, selectFreshToReplace } from "./claude-result-budget.js";

/** Only presentation choices live in memory. Full observations stay in the shared result store. */
export interface PresentationChoice { hash:string; replacement?:string }
export type PresentationHistory=Record<string,PresentationChoice>;

/** Apply Claude Code's stable/fresh partition and largest-first selection to an explicit group of Mana results. */
export async function packObservations(results:ManaResult[],budget:number,history:PresentationHistory) {
  if(!Number.isInteger(budget) || budget<32 || budget>65536) throw new Error("Context budget must be 32..65536 tokens");
  if(!results.length || results.length>32 || new Set(results.map(r=>r.resultId)).size!==results.length) throw new Error("Choose 1..32 distinct results");
  const state=createContentReplacementState();
  const choices:PresentationHistory={...history};
  const source=new Map<string,string>(), replacement=new Map<string,string>();
  const costs=new Map<string,number>(), compactCosts=new Map<string,number>();
  const candidates=await Promise.all(results.map(async r=>{
    const id=r.resultId;
    const hash=createHash("sha256").update(r.text).digest("hex");
    const previous=history[id];
    if(previous && previous.hash!==hash) throw new Error("Previously presented evidence changed: "+id);
    const full="["+id+"]\n"+r.text;
    const snippet=generatePreview(r.text,180).preview.replace(/[\uD800-\uDBFF]$/,"");
    const ref="["+id+" "+r.status+"]\n"+snippet+"\n[full: mana result show "+id+"]";
    const [fullCost,refCost]=await Promise.all([countTokens(full),countTokens(ref)]);
    source.set(id,full); replacement.set(id,ref); costs.set(id,fullCost); compactCosts.set(id,refCost);
    // Keep failed/unknown observations and warnings visible, even when a budget would otherwise hide them.
    const critical=r.status!=="PASS" || !!r.diagnostics?.length || /\b(?:error|erreur|fatal|exception|warning|warn|sqlstate|failed(?![=:]0)|failure)\b/i.test(r.text);
    if(previous || critical || refCost>=fullCost) state.seenIds.add(id);
    if(previous?.replacement!==undefined) state.replacements.set(id,previous.replacement);
    choices[id]=previous??{hash};
    return {toolUseId:id,content:full,size:Math.max(0,fullCost-refCost)};
  }));
  const {fresh,mustReapply,frozen}=partitionByPriorDecision(candidates,state);
  const presentations=new Map(source);
  for(const entry of mustReapply) presentations.set(entry.toolUseId,entry.replacement);
  const render=()=>results.map(r=>presentations.get(r.resultId)!).join("\n\n")+"\n";
  const fullPayload=results.map(r=>source.get(r.resultId)!).join("\n\n")+"\n";
  const fixed=frozen.reduce((s,r)=>s+costs.get(r.toolUseId)!,0)
    +fresh.reduce((s,r)=>s+compactCosts.get(r.toolUseId)!,0)
    +(await Promise.all(mustReapply.map(r=>countTokens(r.replacement)))).reduce((a,b)=>a+b,0);
  const replace=(id:string)=>{
    const text=replacement.get(id)!;
    presentations.set(id,text);
    choices[id]={hash:choices[id]!.hash,replacement:text};
  };
  if(await countTokens(render())>budget) {
    for(const entry of selectFreshToReplace(fresh,fixed,budget)) replace(entry.toolUseId);
    // Check the actual serialized payload. Separators can change the BPE token count.
    for(const entry of [...fresh].sort((a,b)=>b.size-a.size)) {
      if(await countTokens(render())<=budget) break;
      if(choices[entry.toolUseId]!.replacement===undefined) replace(entry.toolUseId);
    }
  }
  if(Object.keys(choices).length>8192) throw new Error("Context presentation history is full for this session");
  const text=render(), fullTokens=await countTokens(fullPayload), returnedTokens=await countTokens(text);
  return {choices,text,metrics:{encoding:"o200k_base",budget,fullTokens,returnedTokens,savedTokens:fullTokens-returnedTokens,
    overBudgetTokens:Math.max(0,returnedTokens-budget),referenced:results.filter(r=>choices[r.resultId]?.replacement!==undefined).map(r=>r.resultId)}};
}
