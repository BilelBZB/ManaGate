import test from "node:test";
import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import {transcriptMetrics} from "../src/core/metrics/transcript.js";

test("rollout totals use final cumulative usage and deduplicate call IDs",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-usage-"));
  try{
    const usage={input_tokens:100,cached_input_tokens:20,output_tokens:8,reasoning_output_tokens:3,total_tokens:108};
    const counter={type:"event_msg",payload:{type:"token_count",info:{total_token_usage:usage,last_token_usage:usage}}};
    const call={type:"response_item",payload:{type:"function_call",call_id:"c1",arguments:"private fixture"}};
    const rows=[{type:"turn_context",payload:{model:"m",effort:"low"}},call,counter,call,counter,{type:"event_msg",payload:{type:"task_complete",turn_id:"t"}}];
    const file=path.join(dir,"run.jsonl");
    await fs.writeFile(file,rows.map(r=>JSON.stringify(r)).join("\n"));
    const r=await transcriptMetrics(file);
    assert.deepEqual([r.input,r.uncached,r.output,r.reasoning,r.turns,r.tools,r.maxReportedRequestInput],[100,80,8,3,1,1,100]);
    assert.ok(!JSON.stringify(r).includes("private fixture"));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
