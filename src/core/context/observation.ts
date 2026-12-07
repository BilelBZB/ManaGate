import {createHash} from "node:crypto";
import type {CommandExecution,ManaResult} from "../../domain/types.js";
import type {ResultStore} from "../storage/store.js";
import {countTokens} from "../metrics/tokenizer.js";
import {chooseDelivery,makeAnchor} from "./delivery.js";

/** Simulate one independent observation. Nothing is presented, leased as a span, or learned as a delivery. */
export async function recordSimulation(result:ManaResult,execution:CommandExecution,store:ResultStore):Promise<ManaResult>{
  const anchor=await makeAnchor(result,execution);
  const choice=await chooseDelivery(result,execution,anchor,[],"",store);
  const candidateTokens=choice.rawStreams?choice.cost:await countTokens(choice.text+(execution.captureOrigin==="client"?"":"\n"));
  const simulation={mode:choice.mode,candidateTokens,rawTokens:result.rawTokenEstimate};
  const recorded:ManaResult={...result,simulation,delivery:{mode:"raw",tokens:result.rawTokenEstimate,headerTokens:0,
    fullTokens:result.returnedTokenEstimate,budget:choice.budget,rawSha256:anchor.raw,
    canonicalSha256:createHash("sha256").update(result.text).digest("hex")}};
  await store.writeJson(store.paths(result.sessionId,result.resultId).reduced,recorded);
  return recorded;
}
