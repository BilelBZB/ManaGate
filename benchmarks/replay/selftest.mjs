import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {qualify} from "./qualification-test.mjs";
import {pipeArgs} from "../rtk-offline-replay.mjs";
import {explorationOf} from "./exploration.mjs";
import {listSources} from "./sources.mjs";
import {readSession} from "./transcript.mjs";
import {runReplay} from "../offline-replay.mjs";

/** Synthetic receipts only. The permission boundary also covers libraries retaining their own spawn binding. */
const root=path.resolve(process.argv[2]);await fs.mkdir(root,{recursive:true});
assert.ok(!process.permission?.has("child"));
assert.throws(()=>spawnSync(process.execPath,["--version"]),e=>e.code==="ERR_ACCESS_DENIED");
const canary=path.join(root,"real-home-sentinel");await fs.mkdir(canary);
process.env.MANA_HOME=canary;await fs.writeFile(path.join(canary,"sentinel"),"intact");
const secret="ghp_"+"s".repeat(34),label="CLIENT_PRIVATE_FILE_824",outside="SYNTHETIC_PRODUCTION_PATH",prompt="SYNTHETIC_PROMPT_941";
const transcript=path.join(root,"fixture.jsonl"),manifest=path.join(root,"sources.txt");
const date="2026-10-01T10:00:00Z",rows=[],row=(type,payload)=>({type,payload,timestamp:date});
let n=0;
function usage(i){
  return row("event_msg",{type:"token_count",info:{total_token_usage:{input_tokens:i*200,cached_input_tokens:i*100,output_tokens:i*5,total_tokens:i*205},
    last_token_usage:{input_tokens:200,cached_input_tokens:100,output_tokens:5}}});
}
function call(cmd,out){
  const id="call"+ ++n;
  rows.push(row("response_item",{type:"function_call",name:"exec_command",call_id:id,arguments:JSON.stringify({cmd})}),
    row("response_item",{type:"function_call_output",call_id:id,output:JSON.stringify({output:out,metadata:{exit_code:0}})}),usage(n));
}
rows.push(row("session_meta",{id:"s",cwd:"C:/"+outside}),row("response_item",{type:"message",role:"user",content:[{text:prompt}]}));
const body=Array.from({length:110},(_,i)=>"src/"+label+"_"+i+".java").join("\n")+"\nSQLSTATE 42P01 synthetic diagnostic\n"+secret+"\n";
call("git diff --name-only",body);call("git diff --name-only --no-ext-diff",body);
rows.push({...rows.at(-2)},usage(n),row("compacted",{}),row("event_msg",{type:"context_compacted"}));
call("git diff --name-only",body);call("cat src/"+label+".java","source\n");call("cat src/"+label+".java","source\n");
call("git status","[output truncated]");call("echo NO_EXECUTION > forbidden-marker","already recorded");
rows.push(row("response_item",{type:"local_shell_call",id:"local",action:{command:["git","status"]}}),
  row("response_item",{type:"local_shell_call_output",call_id:"local",output:"status"}),
  row("response_item",{type:"function_call",name:"shell",call_id:"missing",arguments:"{}"}));
const hidden=Buffer.from("synthetic-key-material-4832").toString("base64");
const pem=["-----BEGIN PRIVATE KEY-----",hidden,"-----END PRIVATE KEY-----"].join("\n");
const nested={chunk_id:"synthetic",exit_code:0,output:"nested credential "+secret+"\n"+pem};
rows.push(row("response_item",{type:"custom_tool_call",name:"exec",call_id:"code",input:'text(await tools.exec_command({cmd:"git status"}))'}),
  row("response_item",{type:"custom_tool_call_output",call_id:"code",output:[{type:"text",text:"Script completed\nWall time: 1s"},{type:"text",text:JSON.stringify(nested)}]}));
await fs.writeFile(transcript,rows.map(r=>JSON.stringify(r)).join("\n")+"\n{");
const counterFile=path.join(root,"counters.jsonl");
await fs.writeFile(counterFile,[usage(1),usage(2)].map(r=>JSON.stringify(r)).join("\n"));
const invalid=path.join(root,"invalid.jsonl");await fs.writeFile(invalid,[usage(2),usage(1)].map(r=>JSON.stringify(r)).join("\n"));
await fs.writeFile(manifest,[transcript,transcript,counterFile,invalid,path.join(root,"missing.jsonl")].join("\n"));
const altered=usage(1);altered.payload.info.total_token_usage.cached_input_tokens=99;
const inconsistent=path.join(root,"changed-subset.jsonl");await fs.writeFile(inconsistent,[usage(1),altered].map(x=>JSON.stringify(x)).join("\n"));
const checkManifest=path.join(root,"counter-sources.txt");await fs.writeFile(checkManifest,inconsistent);
assert.ok((await readSession((await listSources(checkManifest)).files[0])).usageBad);
assert.deepEqual(pipeArgs({exe:"git",args:["diff","--","file;echo should-not-run"]}),["pipe","-f","git-diff"]);
assert.equal(pipeArgs({exe:"git",args:["status","--porcelain"]}),null);
const list=await listSources(manifest);assert.equal(list.inventory.duplicates,1);assert.equal(list.inventory.unavailable,1);
const s=await readSession(list.files[0]);assert.equal(s.counts.malformed,1);assert.equal(s.counts.duplicate,1);assert.equal(s.counts.missing,1);
assert.equal(s.events.filter(e=>e.type==="compaction").length,1);assert.equal(s.events.filter(e=>e.type==="observation").length,9);
assert.ok(s.events.some(e=>e.codeMode&&e.body?.startsWith("nested credential")&&e.exit===0));
assert.ok(!JSON.stringify(s).includes(secret));assert.ok(!JSON.stringify(s).includes(hidden));assert.ok(!JSON.stringify(s).includes(prompt));
const cellManifest=await qualify(root);
const cellTrial=await runReplay(cellManifest,path.join(root,"cell-results"));
for(const arm of Object.values(cellTrial.report.sessions[0].arms))assert.equal(arm.observations,10);
const dest=path.join(root,"private"),first=await runReplay(manifest,dest),second=await runReplay(manifest,dest);
assert.deepEqual(first.report,second.report);
const session=first.report.sessions[0],h=session.arms["H/none/cold"];
assert.ok(h.criticalTotal>0);assert.equal(h.criticalPresent,h.criticalTotal);assert.equal(session.input.repeatReadTokens,2);
assert.equal(session.input.compactions,1);assert.equal(session.historicalProvider.total,n*205);
assert.equal(first.report.sessions[1].kind,"counters-only");assert.equal(first.report.sessions[2].usageInconsistent,true);
for(const a of Object.values(session.arms))assert.equal(a.attributed+a.unattributed,a.ledgerPayload);
async function inspect(dir){
  for(const e of await fs.readdir(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name);if(e.isDirectory()){await inspect(p);continue;}
    const contents=await fs.readFile(p,"utf8");assert.ok(!contents.includes(secret)&&!contents.includes(hidden),"secret in evidence");
    if(["report.json","aggregate.json","observations.jsonl","runtime.json"].includes(e.name)){
      for(const token of [label,outside,prompt,"SQLSTATE","already recorded"])assert.ok(!contents.includes(token),"private text in aggregates");
    }
  }
}
assert.equal(process.env.MANA_HOME,canary);assert.deepEqual(await fs.readdir(canary),["sentinel"]);
assert.equal(await fs.readFile(path.join(canary,"sentinel"),"utf8"),"intact");
const literal={shell:true,cwd:"C:/synthetic",cmd:"Get-Content -LiteralPath Test.java | Select-Object -First 12"};
assert.equal(explorationOf(literal).target,explorationOf({...literal,cmd:"cat TEST.java"}).target);
assert.equal(explorationOf({...literal,cmd:"cat A.java; cat B.java"}).certainty,"probable");
await inspect(dest);assert.ok(!await fs.stat(path.join(root,"forbidden-marker")).then(()=>true,()=>false));
console.log("Synthetic offline replay, isolation, redaction, ordering, generations, counts and deterministic reports passed");
