/** Join external verdicts to unmodified submissions without importing the oracle. */
import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {mission,protocol,protocolSha256} from "./external.mjs";
import {reconcile,benchmarkGate,pareto} from "../qualification.mjs";
import {providerLedger} from "../budget.mjs";
import {repo} from "../storage.mjs";
import {startupFailure} from "./packet-v2.mjs";

export function attachGrade(receipt,grade){
  if(!grade||grade.id!==receipt.id||grade.protocolSha256!==protocolSha256||grade.oracleSha256!==protocol.oracleSha256||
    grade.fixtureSha256!==protocol.fixtureSha256||!receipt.answerPublic||!receipt.answerSha256||
    grade.answerSha256!==receipt.answerSha256||!Number.isInteger(grade.supported)||grade.supported<0||grade.supported>8||
    !Number.isSafeInteger(grade.badReferences)||grade.badReferences<0||typeof grade.passed!=="boolean"||
    grade.passed!==(grade.supported===8&&grade.badReferences===0&&receipt.verification.format==="valid-format"))
    throw Error("Invalid or unbound external verdict");
  return {...receipt,verification:{...receipt.verification,grading:"external",...grade},result:{...receipt.result,functionalSuccess:grade.passed}};
}

if(import.meta.url===pathToFileURL(process.argv[1]??"").href){
  const pathGrades=process.argv[2],grades=pathGrades?JSON.parse(await fs.readFile(pathGrades,"utf8")):[];
  if(!Array.isArray(grades)||new Set(grades.map(g=>g.id)).size!==grades.length)throw Error("Expected unique external verdicts");
  const log=JSON.parse(await fs.readFile(providerLedger(),"utf8")),local=path.join(repo,".mana-validation/p3");
  const records=[];
  for(const name of (await fs.readdir(local)).filter(n=>/^external-codex-[ABCD][123]\.json$/.test(n))){
    const r=JSON.parse(await fs.readFile(path.join(local,name))),g=grades.find(v=>v.id===r.id);
    const failure=await startupFailure(local,r);
    if(failure)r.verification.environmentFailure=failure;
    records.push(g?attachGrade(r,g):r);
  }
  if(grades.some(g=>!records.some(r=>r.id===g.id)))throw Error("Unknown graded slot");
  const rows=reconcile(records,log.launches.filter(x=>["comprehension-v2","comprehension-standard-v2"].includes(x.protocol)&&x.mission===mission)).map(row=>{
    const r=records.find(r=>r.id===row.id);
    return {...row,tokens:row.charged,critical:r?.verification.passed===true,quality:r?.verification.grading==="external"?r.verification.supported/8:null,
      localCost:r?.costs.retrievalTokens??null,permanentTokens:r?.costs.permanentTokens??null};
  });
  const assessment=r=>r&&["OK","FAIL"].includes(r.status)?{cohort:r.key,evaluator:protocol.oracleSha256,score:r.quality,critical:{supported:r.critical}}:null;
  const gates=rows.filter(r=>r.arm==="H0").map(h=>{
    const n=assessment(rows.find(r=>r.arm==="N"&&r.key===h.key));
    return {id:h.id,...benchmarkGate(n,n,assessment(h))};
  });
  console.log(JSON.stringify({mission,rows,gates,pareto:pareto(rows),promotion:false},null,2));
}
