import assert from "node:assert/strict";
import test from "node:test";
import {summarizeTrials} from "../src/core/metrics/trials.js";

test("paired totals charge failures, keep missing provider components null and reject invalid subsets",()=>{
  const base={task:"stock",revision:"0".repeat(40),gate:"stock-v1",model:"gpt-6.2-sol",effort:"low",arm:"A",repeat:1,
    success:true,regressions:0,criticalLost:0,input:100,cached:40,output:20,reasoning:null,turns:1,tools:1,retrieval:null,
    wallMs:10,peakContext:null,cpuMs:null,peakRssBytes:null,diskBytes:null};
  const rows=[1,2,3].flatMap(repeat=>[{...base,repeat},{...base,arm:"D",repeat,input:60,success:repeat!==2}]);
  const arm=summarizeTrials(rows)[0]!.arms.find(r=>r.arm==="D")!;
  assert.equal(arm.successes,2);assert.equal(arm.tokensPerAcceptedTask,120);
  assert.equal(arm.pairedGainPerAcceptedTaskPercent,0);
  assert.equal(summarizeTrials(rows.slice(0,2))[0]?.arms[3]?.medianPairedTokenSavingPercent,null);
  assert.throws(()=>summarizeTrials([base,base]),/Duplicate/);
  assert.throws(()=>summarizeTrials([{...base,cached:120}]),/subsets/);
});
