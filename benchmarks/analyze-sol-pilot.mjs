import fs from "node:fs/promises";
import path from "node:path";
import {transcriptMetrics} from "../dist/core/metrics/transcript.js";
import {collectSessionStats} from "../dist/core/metrics/stats.js";
import {ResultStore} from "../dist/core/storage/store.js";

const [a,b,e,home]=process.argv.slice(2);
if(!home)throw Error("Supply three private traces in A B E order, followed by E's Mana home");
const reference=JSON.parse(await fs.readFile("benchmarks/reports/adaptive-sol-abe-2026-12-03.json","utf8"));
const rows=[];
for(const [i,file] of [a,b,e].entries()){
  const metrics=await transcriptMetrics(file),prior=reference.rows[i];
  if(metrics.transcriptSha256!==prior.traceSha || metrics.providerTotal!==prior.usage[0].input_tokens+prior.usage[0].output_tokens)throw Error("Pilot evidence mismatch "+prior.arm);
  rows.push({arm:prior.arm,promptSha:prior.promptSha,independentVerifier:prior.verifierExit,...metrics});
}
const local=[];
for(const session of await fs.readdir(path.join(home,"sessions"))){
  const stats=await collectSessionStats(session,new ResultStore(home));
  local.push(Object.fromEntries(["executions","rawTokens","returnedTokens","headerTokens","retrievalTokens","schemaTokens","contextTokens","unmeasuredEvents","savedTokens","byReducer"].map(k=>[k,stats[k]])));
}
console.log(JSON.stringify({scope:"Historical pilot, one provider turn per variant. Local tool-output estimates overlap provider input. Empty request events mean no per-request attribution available.",rows,local},null,2));
