/** Alternate control and actual arbiter entry for small commands. The work is awaited in both arms. */
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {engineScope} from "../dist/core/context/engine-cost.js";
import {ResultStore} from "../dist/core/storage/store.js";
const store=new ResultStore(),result={kind:"GIT",rawTokenEstimate:18,returnedTokenEstimate:24};
const execution={cwd:process.cwd(),source:"cli",args:["log","-1"]};
const rows=[];
async function run(enabled){
  const before=performance.now();
  const decision=enabled?await engineScope(store,result,execution):await Promise.resolve(undefined);
  assert.equal(decision,undefined);
  return performance.now()-before;
}
for(let i=0;i<256;i++){
  const pair=i%2?[await run(true),await run(false)].reverse():[await run(false),await run(true)];
  if(i>=16)rows.push(pair[1]-pair[0]);
}
rows.sort((a,b)=>a-b);
const ms=rows[Math.ceil(.95*rows.length)-1];
console.log(JSON.stringify({scope:"incremental latency of the arbiter inside small-command delivery, excluding child process",pairs:rows.length,p50Ms:rows[119],p95Ms:ms,limitMs:5}));
assert.ok(ms<=5);
