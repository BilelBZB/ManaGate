/** Advisory repetition and reuse through MCP (R5), without any schema change.
 * Native MCP, profile `context`, no Node: `mana_lookup` keeps exactly its schema (one tool, four
 * kinds); `kind: evidence` with `repeats:` returns the session's repetition report and with
 * `reuse: <command>` the reuse advice (reusable right after a run, stale after a file change,
 * stale for a volatile command, none without an earlier run). Any other evidence query keeps
 * the ordinary search. CLI `mana reuse` gives the same verdicts.
 * Usage: node benchmarks/native/repeats-reuse-mcp-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Usage: repeats-reuse-mcp-contract.mjs <launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"reuse-mcp-"));
const bin=path.join(work,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
const noNode=path.join(work,"no-node.cjs");fs.writeFileSync(noNode,"throw new Error('no-node-allowed');\n");
const ws=path.join(work,"project");fs.mkdirSync(ws);execFileSync("git",["init","--quiet",ws]);
fs.writeFileSync(path.join(ws,"a.txt"),"one\n");
execFileSync("git",["-C",ws,"add","a.txt"]);
execFileSync("git",["-C",ws,"-c","user.name=mana","-c","user.email=mana@localhost","commit","--quiet","-m","init"]);
// Files written within the 2 s timestamp margin before a run count as changed: wait it out.
const pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
pause(2200);
const env={...process.env,MANA_HOME:path.join(work,"home"),MANA_SESSION_ID:"reuse-mcp",MANA_MCP_PROFILE:"context",NODE_OPTIONS:"--require="+noNode};
for(const k of ["MANA_MISSION_ID","MANA_NATIVE_TRACE","MANA_ADOPTION_RECEIPTS"])delete env[k];
const cli=args=>{const r=spawnSync(bin,args,{cwd:ws,env,encoding:"utf8",timeout:60000});if(r.error)throw r.error;return r;};
const mcp=queries=>{
  const lines=[{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"t",version:"1"}}},
    {jsonrpc:"2.0",method:"notifications/initialized"},{jsonrpc:"2.0",id:2,method:"tools/list"},
    ...queries.map((q,i)=>({jsonrpc:"2.0",id:10+i,method:"tools/call",params:{name:"mana_lookup",arguments:{kind:"evidence",query:q}}}))];
  const r=spawnSync(bin,["mcp"],{cwd:ws,env,input:lines.map(l=>JSON.stringify(l)).join("\n")+"\n",encoding:"utf8",timeout:60000});
  if(r.error)throw r.error;
  const out=r.stdout.trim().split("\n").map(l=>JSON.parse(l));
  const tools=out.find(o=>o.id===2).result.tools;
  return {tools,answers:queries.map((_,i)=>out.find(o=>o.id===10+i).result)};
};
assert.equal(cli(["run","--","git","status","--short"]).status,0);
assert.equal(cli(["run","--","git","status","--short"]).status,0);
let {tools,answers}=mcp(["repeats:","reuse: git status --short","reuse: git log -1","reuse: git fetch","inventory"]);
assert.deepEqual(tools.map(t=>t.name),["mana_lookup"]);
assert.deepEqual(tools[0].inputSchema.properties.kind.enum,["graph","skill","catalog","evidence"],"schema unchanged");
const text=a=>a.content.map(c=>c.text).join("");
const repeats=JSON.parse(text(answers[0]));
assert.equal(repeats.mode,"advisory");assert.equal(repeats.totals.identical,1);
const fresh=JSON.parse(text(answers[1]));
assert.equal(fresh.verdict,"reusable",JSON.stringify(fresh).slice(0,600));assert.match(fresh.next,/^mana recall [A-Z0-9]+$/);
assert.equal(JSON.parse(text(answers[2])).verdict,"none");
assert.equal(JSON.parse(text(answers[3])).verdict,"none");
assert.doesNotThrow(()=>text(answers[4]));assert.ok(!/"verdict"/.test(text(answers[4])),"ordinary evidence search unchanged");
// Staging right after a run, in the same second, is never missed (Git index fingerprint), while
// the run's own stat refresh is not a change (just checked above: reusable).
fs.writeFileSync(path.join(ws,"staged.txt"),"s\n");
pause(2200);
assert.equal(cli(["run","--","git","diff","--cached","--stat"]).status,0);
assert.equal(JSON.parse(cli(["reuse","--","git","diff","--cached","--stat"]).stdout).verdict,"reusable");
execFileSync("git",["-C",ws,"add","staged.txt"]);
const sameSecond=JSON.parse(cli(["reuse","--","git","diff","--cached","--stat"]).stdout);
assert.equal(sameSecond.verdict,"stale",JSON.stringify(sameSecond));
assert.ok(sameSecond.changedFiles.includes(".git/index"),"staging seen through the index fingerprint");
execFileSync("git",["-C",ws,"reset","--quiet","staged.txt"]);fs.rmSync(path.join(ws,"staged.txt"));
pause(2200);
assert.equal(cli(["run","--","git","fetch","--dry-run"]).status!==undefined,true);
fs.appendFileSync(path.join(ws,"a.txt"),"two\n");
({answers}=mcp(["reuse: git status --short","reuse: git fetch --dry-run"]));
const stale=JSON.parse(text(answers[0]));
assert.equal(stale.verdict,"stale");assert.deepEqual(stale.changedFiles,["a.txt"]);
const volatile=JSON.parse(text(answers[1]));
assert.equal(volatile.verdict,"stale");assert.ok(volatile.reasons.some(r=>/network/.test(r)));
const c=JSON.parse(cli(["reuse","--","git","status","--short"]).stdout);
assert.equal(c.verdict,"stale");assert.equal(c.resultId,stale.resultId);
console.log(JSON.stringify({format:"mana.repeats-reuse-mcp.v1",platform:process.platform,schemaKinds:4,checks:18,result:"PASS"}));
