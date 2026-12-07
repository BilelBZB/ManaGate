/** Aggregate only this mission's provider cells. Missing records remain chargeable through the P3 ledger. */
import fs from "node:fs/promises";
import path from "node:path";
import {repo} from "../storage.mjs";
import {providerLedger} from "../budget.mjs";
import {reconcile,pareto,benchmarkGate} from "../qualification.mjs";
import {mission} from "./fixture.mjs";
const output=path.join(repo,".mana-validation/p3");
const read=async p=>JSON.parse(await fs.readFile(p,"utf8"));
const ledger=await read(providerLedger()).catch(e=>{if(e.code==="ENOENT")return {launches:[]};throw e;});
const records=await Promise.all((await fs.readdir(output)).filter(n=>/^comprehension-codex-[AB][123]\.json$/.test(n)).map(n=>read(path.join(output,n))));
const rows=reconcile(records,ledger.launches.filter(x=>x.protocol==="comprehension-v1"&&x.mission===mission));
const candidates=rows.map(row=>{
  const r=records.find(r=>r.id===row.id);
  return {...row,tokens:row.charged,quality:r?.verification.total?r.verification.supported/r.verification.total:null,
    critical:r?.verification.passed===true,localCost:r?.costs.retrievalTokens??null,permanentTokens:r?.costs.permanentTokens??null,
    activity:r?.metrics.activity??null,reads:r?.reads??null};
});
const gates=[];
for(const row of candidates.filter(x=>x.arm==="H0")){
  const native=candidates.find(n=>n.arm==="N"&&n.key&&n.key===row.key);
  const assessment=c=>(c?.status==="OK"||c?.status==="FAIL")?{cohort:c.key,evaluator:"source-facts-v1",score:c.quality,
    critical:{supported:c.critical}}:null;
  // No accepted P3-A improvement exists yet. The matched native is both initial references.
  gates.push({id:row.id,...benchmarkGate(assessment(native),assessment(native),assessment(row))});
}
console.log(JSON.stringify({mission,providerCells:rows.length,knownTokens:rows.reduce((s,r)=>s+(r.charged??0),0),
  unknownTokenCells:rows.filter(r=>r.charged===null).length,rows:candidates,pareto:pareto(candidates),gates,promotion:false},null,2));
