/** Validate and publish observation-level E3 traces from completed runs without replaying commands. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
const [input,output]=process.argv.slice(2);
assert.ok(input && output,"usage: node benchmarks/e3-arbitrage-report.mjs INPUT OUTPUT");
await fs.mkdir(output,{recursive:true});
const traces=[],totals=[];
const median=values=>values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)];
for(const phase of ["before","after"]){
  const dir=path.join(input,phase);
  const runs=await Promise.all((await fs.readdir(dir)).filter(f=>f.endsWith(".json")).sort().map(async f=>JSON.parse(await fs.readFile(path.join(dir,f),"utf8"))));
  for(const trial of runs){
    const {surface,scenario,pair,regime,rows,schema}=trial;
    assert.equal(rows.length,6);
    assert.equal(trial.oracleTotal,20);
    const training=runs.find(t=>t.pair===pair && t.surface===surface && t.scenario===scenario && t.regime==="cold");
    const bookDelta=trial.bookRecall-(regime==="trained"?training.bookRecall:0);
    let cumulative=schema,assigned=0,unassigned=0,lastExcess=0;
    for(const [index,row] of rows.entries()){
      assert.deepEqual(row.recallCalls.map(c=>c.target),row.events.map(e=>e.target));
      for(const [i,event] of row.events.entries()){
        assert.ok(row.refs.includes(event.target));
        // Compare with the independently metered canonical payload (wire delimiters are separate).
        if(phase==="after")assert.equal(event.tokens,row.recallCalls[i].payload);
        if(event.owner)assigned+=event.tokens;
        else unassigned+=event.tokens;
      }
      cumulative+=row.delivery+row.recallRequest+row.recallResponse+row.requests-row.raw-row.control;
      if(cumulative>0)lastExcess=index+1;
      traces.push({phase,surface,scenario,pair,regime,observation:index+1,id:row.id,mode:row.mode,group:row.group,
        exploring:row.explore,samples:row.samples,estimatedCost:row.estimatedCost,refs:row.refs,
        previouslyRecalled:row.previouslyRecalled,duplicateFull:row.duplicateFull,repeatTarget:row.repeatTarget,
        events:row.events,raw:row.raw,delivery:row.delivery,controlRequest:row.control,request:row.requests,
        schema:index===0?schema:0,recallRequest:row.recallRequest,recallResponse:row.recallResponse,cumulative,missing:row.missing});
    }
    const envelope=bookDelta-assigned;
    assert.ok(envelope>=0);
    if(surface==="cli" || scenario!=="B")assert.equal(envelope,0);
    if(scenario!=="A")assert.equal(trial.oracleHits,20);
    if(phase==="after" && scenario==="B")assert.ok(trial.saving>=.25);
    if(phase==="after" && scenario==="C" && regime!=="fixed")assert.ok(cumulative<=0);
    totals.push({phase,surface,scenario,pair,regime,hits:trial.oracleHits,lastExcess,assigned,unassigned,envelope,bookDelta,
      raw:trial.raw,delivery:trial.delivery,schema,requests:trial.requests,controlRequests:trial.controlRequests,
      recallRequests:trial.recallRequests,recallResponses:trial.recallResponses,saving:trial.saving,historicalSaving:trial.historicalSaving});
  }
}
const trained=totals.filter(t=>t.phase==="after" && t.scenario==="C" && t.regime==="trained");
for(const surface of ["cli","mcp"]){
  const values=trained.filter(t=>t.surface===surface);
  assert.equal(values.length,5);
  assert.ok(median(values.map(t=>t.historicalSaving))>=(surface==="cli"?.091:.044));
}
for(const [file,data] of [["decisions",traces],["trials",totals]])
  await fs.writeFile(path.join(output,file+".jsonl"),data.map(r=>JSON.stringify(r)).join("\n")+"\n");
console.log(totals.length+" trials, "+traces.length+" observations");
