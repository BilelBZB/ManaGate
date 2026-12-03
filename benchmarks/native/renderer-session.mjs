import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {performance} from "node:perf_hooks";

/** Compare identical redacted observations using the two transports of one installed executable. */
export async function qualifyRenderSession(exe){
  const module=pathToFileURL(path.join(path.dirname(exe),"dist/reducers/native-render.js"));
  const {renderObservation}=await import(module);
  const runs=12,cold=[],warm=[];
  const request=i=>JSON.stringify({id:(i+1).toString(16).padStart(8,"0"),exit:1,timedOut:false,
    stdout:"Starting Liquibase at test\n",stderr:"ERROR SQLSTATE 42P01 synthetic_ref_"+i+"\n"});
  for(let i=0;i<runs;i++){
    const input=request(i),start=performance.now();
    const one=await renderObservation("liquibase-render",input,exe);
    cold.push(performance.now()-start);
    const mid=performance.now();
    const persistent=await renderObservation("liquibase-render",input,exe,true);
    warm.push(performance.now()-mid);
    assert.deepEqual(one,persistent);assert.match(one.text,new RegExp("synthetic_ref_"+i+"\\b"));
    assert.equal(one.status,"FAIL");
  }
  await assert.rejects(renderObservation("maven-render","{}",exe,true));
  assert.equal((await renderObservation("liquibase-render",request(0),exe,true)).status,"FAIL");
  const percentile=(xs,p)=>Number([...xs].sort((a,b)=>a-b)[Math.ceil(p*xs.length)-1].toFixed(2));
  return {runs,oneShotP50Ms:percentile(cold,.5),oneShotP95Ms:percentile(cold,.95),
    workerFirstMs:Number(warm[0].toFixed(2)),workerWarmP50Ms:percentile(warm.slice(1),.5),workerWarmP95Ms:percentile(warm.slice(1),.95),
    equalOutputs:runs,invalidFrameRecovery:true};
}
