/** Optional fast semantic diagnosis. Both engines use their actual bounded capture/resolver,
 * one frozen snapshot per run. It is not a replacement for end-to-end CLI, packaging, security
 * or reference-platform tests. Fail if a sampled ordinary CLI response differs from the batch.
 */
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {performance} from "node:perf_hooks";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {impactResult} from "./graph-impact-result.mjs";
import {prepareSymbolImpact} from "../../dist/core/graph/impact.js";

export async function batchImpact(launcher,root,work,positions){
  const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8",maxBuffer:16*1024*1024}).trim();
  const frozen=()=>{assert.equal(git("status","--porcelain","--untracked-files=all"),"","batch requires a clean Git corpus");return git("rev-parse","HEAD^{tree}");};
  const tree=frozen();
  const queries=positions.map(([f,l,c])=>[f,l,c]);
  assert.ok(queries.length>0&&queries.length<=2048,"batch query budget");
  const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
  const nenv={...process.env,MANA_HOME:path.join(work,"batch-native"),MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0",MANA_IMPACT_BATCH:"1"};
  delete nenv.MANA_IMPACT_DEBUG;
  const started=performance.now();
  const raw=spawnSync(launcher,["internal","graph-impact-batch"],{cwd:root,encoding:"utf8",env:nenv,input:JSON.stringify(queries),maxBuffer:40*1024*1024,timeout:600000,windowsHide:true});
  assert.ok(!raw.error&&!raw.signal&&raw.status===0,"native batch execution failed");
  const natives=JSON.parse(raw.stdout);assert.ok(Array.isArray(natives)&&natives.length===queries.length,"native batch result count");
  const oracle=await prepareSymbolImpact(root,path.join(work,"batch-oracle"));
  let oracles;
  try{oracles=queries.map(([f,l,c])=>{try{return {status:0,stdout:JSON.stringify(oracle.query(f,l,c)),stderr:""};}catch(e){if(!(e instanceof Error))throw e;return {status:1,stdout:"",stderr:e.toString()};}});}finally{oracle.dispose();}
  // Reuse the normal result decoder; unexpected errors can never become semantic refusals.
  const answers=queries.map((_,i)=>({native:impactResult("native",natives[i]),oracle:impactResult("oracle",oracles[i])}));
  const batchMs=Math.round(performance.now()-started);
  assert.equal(frozen(),tree,"corpus changed during batch");
  // Cross-check evenly spaced positions, including repeated positions where sampled. Do not
  // silently discard any discrepancy or treat a process error as a refusal.
  const count=Math.min(16,queries.length), indices=Array.from({length:count},(_,i)=>count===1?0:Math.floor(i*(queries.length-1)/(count-1)));
  const checkStarted=performance.now();
  for(const i of indices){
    const args=queries[i].map(String);
    const n=spawnSync(launcher,["graph","impact",...args],{cwd:root,encoding:"utf8",env:{...nenv,MANA_HOME:path.join(work,"sample-native")},maxBuffer:16*1024*1024,timeout:120000,windowsHide:true});
    const o=spawnSync(process.execPath,[cli,"graph","impact",...args],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"sample-oracle")},maxBuffer:16*1024*1024,timeout:120000,windowsHide:true});
    assert.equal(impactResult("native",n),answers[i].native,`native batch/CLI mismatch at sample ${i}`);
    assert.equal(impactResult("oracle",o),answers[i].oracle,`oracle batch/CLI mismatch at sample ${i}`);
  }
  assert.equal(frozen(),tree,"corpus changed during CLI cross-checks");
  return {answers,natives,oracles,receipt:{mode:"batch-diagnostic",tree,batchMs,cliCrossChecks:count,cliCrossCheckMs:Math.round(performance.now()-checkStarted)}};
}
