/**
 * Contract: `mana benchmark <trials.jsonl>` and `mana benchmark transcript <rollout.jsonl>`
 * natively (native/src/metrics_cli.rs) against `summarizeTrials` and `transcriptMetrics`
 * (src/core/metrics) through the TypeScript CLI.
 *
 * Trials: matched groups over arms A–G with repeats, paired savings and accepted-task costs (fewer
 * and more than three pairs), unknown keys stripped, and rejected inputs (schema violations,
 * duplicates, token subsets, blank lines). Rollouts: Codex exec streams (`turn.completed`,
 * `item.completed` command executions with categories, failures, repeats and output tokens, MCP
 * calls, edits) and interactive rollouts (`token_count` cumulative usage, request increments,
 * `turn_context` models and efforts, tool calls with and without IDs, compactions, completed
 * turns, timestamps), CRLF/CR line ends, byte-order marks, and rejected inputs (reset counters,
 * inconsistent subsets, malformed lines, no usage). Compared: exit status, stdout, stderr without
 * stack frames. Reported: how many runs the native launcher answered itself.
 *
 * Usage: node benchmarks/native/metrics-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: metrics-parity.mjs <mana-launcher>");
const cases=Number(process.argv.find(a=>a.startsWith("--cases="))?.split("=")[1]??200);
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"metrics-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE"])delete clean[k];

const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(31337);
const pick=a=>a[Math.floor(r()*a.length)];
const int=n=>Math.floor(r()*n);
const rev=()=>Array.from({length:40},()=>pick([..."0123456789abcdef"])).join("");

function trials(){
  const revs=[rev(),rev()],lines=[];
  const seen=new Set();
  for(let i=0;i<4+int(30);i++){
    const arm=r()<0.35?"A":pick(["B","C","D","E","F","G"]),repeat=1+int(5);
    const input=int(5)?1000+int(90000):0,output=int(5)?100+int(9000):0;
    const t={task:pick(["t1","t2"]),revision:pick(revs),gate:"g",model:pick(["m","m2"]),effort:"high",arm,repeat,success:r()<0.8,
      regressions:r()<0.9?0:1,criticalLost:r()<0.95?0:1,input,cached:r()<0.5?null:int(Math.min(900,input+1)),output,
      reasoning:r()<0.5?null:int(Math.min(90,output+1)),turns:int(40),tools:int(40),retrieval:r()<0.5?null:int(9),wallMs:int(100000),peakContext:null,cpuMs:r()<0.5?null:int(9999),
      peakRssBytes:null,diskBytes:r()<0.5?null:int(99999),...(r()<0.2?{extra:"dropped"}:{})};
    const id=t.task+t.revision+t.model+arm+repeat;if(seen.has(id)&&r()<0.995)continue;seen.add(id);
    lines.push(JSON.stringify(t));
  }
  const k=r();
  if(k<0.04)lines.push(JSON.stringify({task:"",arm:"A"}));
  else if(k<0.07)lines.push(lines[0]);
  else if(k<0.09)lines.splice(1,0,"");
  else if(k<0.11)lines.push(JSON.stringify({...JSON.parse(lines[0]),cached:999999999,repeat:99}));
  else if(k<0.12)lines.push(JSON.stringify({...JSON.parse(lines[0]),repeat:1.5}));
  return lines.join(pick(["\n","\r\n"]))+pick(["","\n","\n\n"]);
}

const cmds=["git status","rg -n TODO src","cat README.md","Get-Content a.txt","pwsh -Command \"git log\"","npm test && npm run build","node check.mjs spring","ls","python x.py | head","type a.txt"];
function rollout(){
  const rows=[];const exec=r()<0.45;let t=Date.parse("2026-12-01T10:00:00.000Z");
  const stamp=()=>{t+=int(5000);return r()<0.9?new Date(t).toISOString():new Date(t).toISOString().replace(/\.\d{3}Z$/,"Z");};
  if(exec){
    for(let i=0;i<1+int(12);i++){
      for(let j=0;j<int(4);j++){
        const k=r();
        rows.push({type:"item.completed",item:k<0.6?{type:"command_execution",command:pick(cmds),exit_code:pick([0,0,1,null]),...(r()<0.7?{aggregated_output:"line ".repeat(int(60))+"é"}:{})}:
          k<0.8?{type:"mcp_tool_call",tool:"mana_run",status:pick(["completed","failed"])}:{type:"file_change"}});
      }
      const input=1000+int(50000),output=10+int(5000);
      rows.push({type:"turn.completed",usage:{input_tokens:input,output_tokens:output,...(r()<0.9?{cached_input_tokens:int(input)}:{}),...(r()<0.8?{reasoning_output_tokens:int(output)}:{})}});
    }
    if(r()<0.03)rows.push({type:"turn.completed",usage:{input_tokens:5,output_tokens:"x"}});
  }else{
    let i=0,o=0,c=0,re=0;
    rows.push({timestamp:stamp(),type:"session_meta",payload:{id:"x"}});
    for(let k=0;k<2+int(20);k++){
      const kind=r();
      if(kind<0.15)rows.push({timestamp:stamp(),type:"turn_context",payload:{model:pick(["gpt-5","gpt-5-codex"]),effort:pick(["high","medium",5])}});
      else if(kind<0.4)rows.push({timestamp:stamp(),type:"response_item",payload:{type:pick(["function_call","custom_tool_call","local_shell_call","message"]),...(r()<0.85?{call_id:"c"+int(10)}:{})}});
      else if(kind<0.45)rows.push({timestamp:stamp(),type:pick(["compacted","event_msg"]),payload:{type:"context_compacted"}});
      else if(kind<0.55)rows.push({timestamp:stamp(),type:"event_msg",payload:{type:pick(["task_complete","turn_complete"]),...(r()<0.8?{turn_id:"t"+int(5)}:{})}});
      else{
        const same=r()<0.1;
        if(!same){const di=1+int(9000),dout=int(900);i+=di;o+=dout;c+=int(di);re+=int(dout+1);}
        const total={input_tokens:i,output_tokens:o,...(r()<0.9?{cached_input_tokens:Math.min(c,i)}:{}),...(r()<0.9?{reasoning_output_tokens:Math.min(re,o)}:{}),total_tokens:i+o};
        rows.push({timestamp:stamp(),type:"event_msg",payload:{type:"token_count",info:r()<0.95?{total_token_usage:total,last_token_usage:{input_tokens:r()<0.7?i:int(i+1),output_tokens:o}}:null}});
      }
    }
    if(r()<0.03)rows.push({type:"event_msg",payload:{type:"token_count",info:{total_token_usage:{input_tokens:0,output_tokens:0}}}});
  }
  let text=rows.map(x=>(r()<0.03?"﻿":"")+JSON.stringify(x)).join(pick(["\n","\r\n","\r"]))+"\n";
  if(r()<0.03)text+="{broken\n";
  if(r()<0.02)text="\n\n";
  return text;
}

let native=0;const outcomes={};
for(let c=0;c<cases;c++){
  const transcript=r()<0.55;
  const file=path.join(work,"in"+c+".jsonl");fs.writeFileSync(file,transcript?rollout():trials());
  const args=transcript?["benchmark","transcript",file]:["benchmark",file];
  const a=spawnSync(bin,args,{cwd:work,env:{...clean,MANA_NATIVE_TRACE:"1",MANA_HOME:path.join(work,"home")},windowsHide:true,maxBuffer:1<<28});
  const b=spawnSync(process.execPath,[cli,...args],{cwd:work,env:{...clean,MANA_HOME:path.join(work,"home")},windowsHide:true,maxBuffer:1<<28});
  const traced=a.stderr.toString().split("\n");
  const handled=traced.some(l=>/"path":"benchmark-native"/.test(l));
  if(handled)native++;
  if(!handled&&process.env.MANA_LIST_DELEGATED)console.error("DELEGATED "+args[1]+" :: "+b.stderr.toString().split("\n")[0].slice(0,120));
  const stderrA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
  const label=`case ${c} ${args.slice(0,-1).join(" ")}`;
  assert.equal(a.status,b.status,`${label}: status ${stderrA}`);
  assert.equal(a.stdout.toString(),b.stdout.toString(),`${label}: stdout`);
  assert.equal(stderrA,b.stderr.toString().replace(/\n    at .*/g,""),`${label}: stderr`);
  const key=(transcript?"transcript":"trials")+":"+(b.status===0?"ok":"error")+(handled?":native":":delegated");outcomes[key]=(outcomes[key]??0)+1;
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.metrics-parity.v1",platform:process.platform,cases,native,outcomes,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
