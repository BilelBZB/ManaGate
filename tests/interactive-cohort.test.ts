import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("interactive metering binds session, prompt, model and effort to one verified cell",async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-rollout-test-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const prompt="test-only synthetic mission",time="2026-01-02T10:00:00Z";
  const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
  const baseline={mode:"interactive",trialSha:digest(dir.replace(/^[a-z]:/i,drive=>drive.toUpperCase())),promptSha:digest(prompt),startedAt:time,endedAt:time,model:"test-model",effort:"low",success:false};
  const cell=path.join(dir,"results.jsonl"),roll=path.join(dir,"rollout.jsonl");
  await fs.writeFile(cell,JSON.stringify(baseline));
  const trace=[
    {type:"session_meta",timestamp:time,payload:{cwd:dir}},
    {type:"turn_context",payload:{model:"test-model",effort:"low"}},
    {type:"response_item",payload:{role:"user",content:[{text:prompt}]}},
    {type:"event_msg",payload:{type:"token_count",info:{total_token_usage:{input_tokens:100,output_tokens:30,cached_input_tokens:80,reasoning_output_tokens:20,total_tokens:130}}}},
  ].map(e=>JSON.stringify(e)).join("\n");
  const attach=()=>spawnSync(process.execPath,["benchmarks/attach-stock-rollout.mjs",cell,roll],{encoding:"utf8"});
  await fs.writeFile(roll,trace);
  assert.equal(attach().status,0);
  assert.equal(attach().status,0);
  const metered=JSON.parse(await fs.readFile(path.join(dir,"results.metered.jsonl"),"utf8"));
  assert.equal(metered.providerTotal,130);
  assert.equal(metered.metrics.uncached,20);
  assert.equal(metered.success,false);
  assert.equal(metered.traceSha,digest(trace));
  for(const [a,b] of [[prompt,"wrong prompt"],["test-model","wrong model"],[time,"2024-01-01T10:00:00Z"],['"low"','"high"']]){
    await fs.writeFile(roll,trace.replace(a!,b!));
    assert.notEqual(attach().status,0);
  }
  assert.equal(JSON.parse(await fs.readFile(cell,"utf8")).providerTotal,undefined);
});
