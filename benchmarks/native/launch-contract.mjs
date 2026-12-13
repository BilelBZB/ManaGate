/** Local contract only. All children are fixtures. Never start a model or execute a transcript. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
const bin=path.resolve(process.argv[2]);
assert.ok(fs.statSync(bin).isFile());
const base=fs.mkdtempSync(path.resolve(".tmp-dist/launch-"));
const cwd=path.join(base,"working tree");fs.mkdirSync(cwd);
const env={...process.env,MANA_LAUNCH_ROOT:cwd,MANA_SESSION_ID:"scope1",MANA_HOME:path.join(base,"store"),GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:path.join(base,"empty")};
const digest=x=>createHash("sha256").update(x).digest("hex");
function call(file,args,input=""){
  const r=spawnSync(file,args,{windowsHide:true,env,cwd,input,encoding:"utf8",timeout:30000,shell:false});
  assert.equal(r.status,0,r.stderr);return r.stdout;
}
call("git",["init","-q"]);
for(let i=0;i<180;i++) fs.writeFileSync(path.join(cwd,"module "+i+".txt"),"unique sample "+i+"\n",{flag:"wx"});
const git=call("git",["status"]),rg=call("rg",["-n","sample","."]);
const event=(command,stdout)=>({hook_event_name:"PostToolUse",cwd,tool_name:"Bash",session_id:"fixture",tool_input:{command},tool_response:{stdout,stderr:"",interrupted:false,isImage:false,exitCode:0}});
const send=(v,client="claude")=>JSON.parse(call(bin,["post-shell",client],JSON.stringify(v)));
const reject=[
  ...["git status > file","git status | more","cd x && git status","git status; git status","rg --json -n sample","Get-Content 'module 1.txt'","mana run git status","git status --porcelain","npm install"].map(s=>event(s,git)),
  ...[{interrupted:true},{stderr:"warning\n"},{isImage:true},{exitCode:2},{stdout:"ok"},{stdout:"\0"+git}].map(o=>{const e=event("git status",git);Object.assign(e.tool_response,o);return e}),
  {...event("git status",git),cwd:base},{...event("git status",git),hook_event_name:"PreToolUse"},
  {...event("git status",git),tool_name:"Write"}
];
for(const v of reject)assert.deepEqual(send(v),{});
assert.equal(fs.existsSync(env.MANA_HOME),false);
const results=[];fs.mkdirSync(path.join(cwd,"folder with spaces"));
fs.writeFileSync(path.join(cwd,"folder with spaces","text"),"sample\n".repeat(400));
for(const [cmd,raw] of [["git status",git],["rg -n sample .",rg],["rg -n sample 'folder with spaces'",call("rg",["-n","sample","folder with spaces"])]]){
  const v=event(cmd,raw);
  const a=send(v);
  assert.equal(a.permissionDecision,undefined);
  const t=a.hookSpecificOutput?.updatedToolOutput?.stdout;
  if(t){
    const id=t.match(/\bresult=([A-Z0-9]{8})\b/)?.[1];
    assert.ok(id);
    const mid=Math.floor(raw.split(/\r?\n/).length/2);
    const r=JSON.parse(call(bin,["recall",id,"--lines","stdout",String(mid+1),"1"]));
    assert.equal(r.text.split(/\r?\n/)[0],raw.split(/\r?\n/)[mid]);
    assert.deepEqual(a.hookSpecificOutput.updatedToolOutput,{...v.tool_response,stdout:t});
  }
  results.push({raw:digest(raw),chars:raw.length,delivered:t?.length??raw.length,changed:!!t});
}
assert.ok(results[0].changed&&results[1].changed);
env.MANA_SESSION_ID="nostatus";
const missing=event("git status",git);
delete missing.tool_response.exitCode;
const unknown=send(missing).hookSpecificOutput.updatedToolOutput;
assert.equal(unknown.exitCode,undefined);
assert.match(unknown.stdout,/exit unknown, result=/);
const denied={...event("git status",git),tool_response:{exit_code:1,output:git}};
assert.deepEqual(send(denied,"codex"),{});
const success={...denied,tool_response:{exit_code:0,output:git}};
env.MANA_SESSION_ID="scope2";
const reply=send(success,"codex");
assert.equal(reply.continue,false);
assert.match(reply.stopReason,/Exit code: 0[\s\S]+result=/);
assert.equal(fs.readFileSync(path.join(cwd,"module 0.txt"),"utf8"),"unique sample 0\n");
const report={binary:digest(fs.readFileSync(bin)),native:reject.length+1,results,codexSynthetic:true};
fs.writeFileSync(path.join(base,"contract.json"),JSON.stringify(report));
console.log(JSON.stringify({base,...report}));
