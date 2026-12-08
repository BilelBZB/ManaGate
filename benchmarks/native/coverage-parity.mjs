/**
 * Contract: `mana coverage|discover|session codex|claude <path>` natively (native/src/coverage.rs) against
 * `analyzeCoverage` (src/core/coverage/analyzer.ts) through the TypeScript CLI.
 *
 * Generated transcripts: Codex `item.completed` command executions (strings, PowerShell wrappers,
 * argv arrays, mana run/reduce/recall, pipelines and metacharacters), Codex MCP calls, Codex
 * `function_call` items with string or object arguments, Claude assistant messages with tool_use
 * blocks (Bash, mana_run, other tools), byte-order marks, CRLF and lone CR line ends, blank lines,
 * invalid UTF-8, nested directories with other files and links, and a share of malformed inputs
 * (invalid JSON line or arguments, non-string command) that TypeScript rejects; the native side
 * must then delegate and end identically. Compared: exit status, stdout and stderr (stack frames
 * removed). Reported: how many runs the native launcher answered itself.
 *
 * Usage: node benchmarks/native/coverage-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: coverage-parity.mjs <mana-launcher>");
const cases=Number(process.argv.find(a=>a.startsWith("--cases="))?.split("=")[1]??120);
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"coverage-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
const cwd=path.join(work,"ws");fs.mkdirSync(cwd);
const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID","MANA_STORAGE"])delete clean[k];
clean.MANA_SESSION_ID="coverage-parity";

const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(9090);
const pick=a=>a[Math.floor(r()*a.length)];
const commands=["mana run -- git status","mana run --memory -- mvn test","mana reduce -- rg -n TODO","MANA.EXE run git log","/usr/bin/mana.cmd reduce --","mana run --",
  "mana recall last","git status","mvn -q test","npm test | tail","rg -n x src","cat a.txt > b","echo $HOME","ls -la",'"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "mana run -- git status"',
  "powershell.exe -NoProfile -Command 'git diff'","pwsh -Command \"ls\"","  mana   run   --   git  status  ","mana run -- \"quoted arg\" 'x'","git commit -m \"a b\"","","   ","é😀 run","mana\trun\t--\tls",
  "node check.mjs spring","Get-Content a.txt","type x","Get-ChildItem src","git diff HEAD","psql -c x","docker ps","tsc --noEmit","mvn package"];
const commandValue=()=>{const k=r();return k<0.8?pick(commands):k<0.9?pick(commands).split(" ").filter(Boolean):k<0.95?null:undefined;};
const row=provider=>{
  const k=r();
  if(provider==="codex"){
    if(k<0.35)return {type:"item.completed",item:{type:"command_execution",command:commandValue(),exit_code:pick([0,1,null]),aggregated_output:pick(["ok\n","x".repeat(50),undefined])}};
    if(k<0.45)return {type:"item.completed",item:{type:"mcp_tool_call",tool:pick(["mana_run","other"]),server:pick(["mana","x"]),status:pick(["completed","failed"])}};
    if(k<0.5)return {type:"item.completed",item:{type:"file_change"}};
    if(k<0.8){const args={[pick(["cmd","command"])]:commandValue()};return {type:"response_item",payload:{type:"function_call",name:pick(["shell","exec_command","shell_command","mana_run","mcp__mana__mana_run","apply_patch","Bash"]),arguments:r()<0.6?JSON.stringify(args):args}};}
    return {type:pick(["event_msg","turn_context","response_item"]),payload:{type:"message"}};
  }
  if(k<0.7){
    const blocks=Array.from({length:1+Math.floor(r()*3)},()=>r()<0.2?{type:"text",text:"hi"}:{type:"tool_use",name:pick(["Bash","mana_run","mcp__mana__mana_run","Read","Edit"]),input:{command:commandValue(),...(r()<0.2?{cmd:commandValue()}:{})}});
    return {type:"assistant",message:{role:"assistant",content:r()<0.95?blocks:"text"}};
  }
  return {type:pick(["user","system","assistant"]),message:{content:[{type:"tool_result"}]}};
};
const ends=["\n","\n","\r\n","\r"];
const transcript=(provider,bad)=>{
  const lines=[];
  for(let i=0;i<5+Math.floor(r()*40);i++){
    let line=JSON.stringify(row(provider));
    if(r()<0.05)line="\uFEFF"+line;
    if(r()<0.05)line="   "+line+"  ";
    lines.push(line);
    if(r()<0.05)lines.push(pick(["","  ","\t"]));
  }
  if(bad==="json")lines.splice(Math.floor(r()*lines.length),0,"{not json");
  if(bad==="args")lines.push(JSON.stringify({type:provider==="codex"?"response_item":"assistant",...(provider==="codex"?{payload:{type:"function_call",name:"shell",arguments:"{bad"}}:{message:{content:[{type:"tool_use",name:"Bash",input:"x"}]}})}));
  if(bad==="command")lines.push(JSON.stringify({type:"item.completed",item:{type:"command_execution",command:42}}));
  let text="";for(const l of lines)text+=l+pick(ends);
  const buf=Buffer.from(text,"utf8");
  return r()<0.05?Buffer.concat([buf,Buffer.from([0xff,0x0a])]):buf;
};
let native=0;const outcomes={};
for(let c=0;c<cases;c++){
  const provider=r()<0.5?"codex":"claude";
  const bad=r()<0.12?pick(["json","args","command"]):undefined;
  const base=path.join(work,"case"+c);fs.mkdirSync(base);
  let target;
  if(r()<0.4){target=path.join(base,"one.jsonl");fs.writeFileSync(target,transcript(provider,bad));}
  else{
    target=path.join(base,"tree");fs.mkdirSync(path.join(target,"a","b"),{recursive:true});
    for(let f=0;f<1+Math.floor(r()*4);f++)fs.writeFileSync(path.join(target,pick(["","a","a/b"]),"t"+f+".jsonl"),transcript(provider,f===0?bad:undefined));
    fs.writeFileSync(path.join(target,"notes.txt"),"{bad");
    fs.writeFileSync(path.join(target,"a","x.json"),"{bad");
    if(!windows&&r()<0.3)fs.symlinkSync(path.join(target,"notes.txt"),path.join(target,"link.jsonl"));
    if(r()<0.1){target=path.join(base,"empty");fs.mkdirSync(target);}
  }
  if(r()<0.03)target=path.join(base,"missing");
  // Same scan, three printers: the coverage report, and the JSON analysis of `discover` / `session`.
  const args=[["coverage","discover","session"][c%3],provider,target];
  const home=path.join(base,"home");
  const a=spawnSync(bin,args,{cwd,env:{...clean,MANA_HOME:home+"-native",MANA_NATIVE_TRACE:"1"},windowsHide:true});
  const b=spawnSync(process.execPath,[cli,...args],{cwd,env:{...clean,MANA_HOME:home+"-node"},windowsHide:true});
  const traced=a.stderr.toString().split("\n");
  const handled=traced.some(l=>/"path":"retrieval-native"/.test(l));
  if(handled)native++;
  else if(process.env.MANA_LIST_DELEGATED)console.error(`DELEGATED ${args[0]} ${bad??"valid"} :: status=${b.status} :: ${b.stderr.toString().split("\n")[0].slice(0,140)}`);
  const stderrA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
  const label=`case ${c} ${provider} ${bad??"valid"}`;
  assert.equal(a.status,b.status,`${label}: status ${stderrA}`);
  assert.equal(a.stdout.toString(),b.stdout.toString(),`${label}: stdout`);
  assert.equal(stderrA,b.stderr.toString().replace(/\n    at .*/g,""),`${label}: stderr`);
  const key=(b.status===0?"ok":"error")+(handled?":native":":delegated");outcomes[key]=(outcomes[key]??0)+1;
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.coverage-parity.v1",platform:process.platform,cases,native,outcomes,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
