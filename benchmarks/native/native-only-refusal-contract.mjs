#!/usr/bin/env node
/**
 * Contract: the native-only package (no `dist/` next to the launcher) refuses what it cannot
 * answer without leaking arguments, environment values or hook input, with TypeScript's outcome
 * shape: nothing on stdout, one `Error: …` line on stderr, exit code 1. Valid hook events stay
 * native (no refusal).
 *
 * Usage: node benchmarks/native/native-only-refusal-contract.mjs <mana-launcher>
 *
 * Only synthetic secrets are used. Local only: no network, no provider call.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: native-only-refusal-contract.mjs <mana-launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"native-only-refusal-"));
const pkg=path.join(work,"pkg"),project=path.join(work,"project");
fs.mkdirSync(pkg);fs.mkdirSync(project);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
assert.ok(!fs.existsSync(path.join(pkg,"dist")),"the package under test must not carry dist/");

// Synthetic secrets: distinctive values that must never appear in any output or trace.
const secrets=["sk-ant-api03-SYNTHETICSECRET0000000000000000000000000000000","ghp_SYNTHETICTOKEN000000000000000000000000",
  "password=Synth3ticP4ss!","AKIASYNTHETIC0000000"];
const base={...process.env,MANA_HOME:path.join(work,"home"),MANA_NATIVE_TRACE:"1",NODE_OPTIONS:"--require="+path.join(work,"missing.cjs")};
for(const k of ["MANA_SESSION_ID","MANA_MISSION_ID","MANA_PROFILE_FILE","MANA_STORAGE"])delete base[k];
const run=(args,{input="",env={}}={})=>spawnSync(bin,args,{cwd:project,env:{...base,...env},input,encoding:"utf8",windowsHide:true});
const clean=s=>s.split("\n").filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").trim();
const noLeak=(label,r)=>{for(const s of secrets){assert.ok(!r.stdout.includes(s),label+": secret on stdout");assert.ok(!r.stderr.includes(s),label+": secret on stderr");}
  for(const f of fs.readdirSync(work,{recursive:true})){const file=path.join(work,f);if(fs.statSync(file).isFile()&&file!==bin){const t=fs.readFileSync(file,"latin1");
    for(const s of secrets)assert.ok(!t.includes(s),label+": secret written to "+f);}}};
const refused=(label,r)=>{
  assert.equal(r.status,1,label+": exit code "+r.stderr);
  assert.equal(r.stdout,"",label+": stdout must be empty");
  const lines=clean(r.stderr).split("\n");
  // TypeScript's own error texts are reproduced where known: `Error:` and V8's `SyntaxError:` on
  // one line, or zod's multi-line `ZodError:` dump. Never the input itself.
  if(!lines[0].startsWith("ZodError: "))assert.equal(lines.length,1,label+": one stderr line");
  assert.match(lines[0],/^(Error|SyntaxError|ZodError): /,label+": error line");
  noLeak(label,r);
};
const cases=[];
// CLI refusals: arguments carry the secrets.
for(const args of [["graph","validate",secrets[0]],["observe",secrets[1]],
  ["result","report",secrets[3]],["no-such-command",secrets[0],secrets[1]],[secrets[2]]]){
  const r=run(args);refused("cli "+args[0],r);cases.push({case:"cli "+args[0],status:r.status});
}
// Answered natively now (usage, exit 2): still no secret anywhere.
{const r=run(["adoption","label","codex",secrets[2],"requested"]);assert.equal(r.status,2,"adoption usage");assert.equal(r.stdout,"");noLeak("adoption usage",r);cases.push({case:"cli adoption usage",status:r.status});}
// Hook rejections: input and environment carry the secrets.
const event=(over={})=>JSON.stringify({cwd:project,session_id:"contract",hook_event_name:"PostToolUse",tool_name:"Bash",
  tool_input:{command:"git status"},tool_response:{stdout:"ok\n",stderr:"",interrupted:false},...over});
for(const [label,input,env] of [["malformed json","{"+secrets[0],{}],["malformed json quoting a secret","x"+secrets[0],{}],
  ["malformed json quoting a secret's start","[1,2,3,4,5,6,7,8,9,1,x"+secrets[0].slice(0,9),{}],["invalid named session",event(),{MANA_SESSION_ID:"../"+secrets[1]}],
  ["invalid mission",event(),{MANA_MISSION_ID:secrets[3]}]]){
  const r=run(["hook","claude"],{input,env});refused("hook "+label,r);cases.push({case:"hook "+label,status:r.status});
}
// Valid events stay native and answer exactly as before (no refusal path).
for(const [label,input] of [["short output",event({tool_input:{command:"echo "+secrets[2]}})],
  ["prompt",event({hook_event_name:"UserPromptSubmit",prompt:"find "+secrets[3]})]]){
  const r=run(["hook","claude"],{input});
  assert.equal(r.status,0,"hook "+label+": "+r.stderr);
  assert.ok(/"path":"hook-native"/.test(r.stderr),"hook "+label+": answered natively");
  cases.push({case:"hook "+label,status:r.status});
}
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
console.log(JSON.stringify({format:"mana.native-only-refusal.v1",platform:process.platform,cases:cases.length,secrets:secrets.length,result:"PASS"}));
