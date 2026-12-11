/** R6 L5/L6: context and full MCP profiles, lookup schemas, source queries and receipts.
 * Only synthetic project/configuration and stores. The existing TS AST index is deliberately
 * shared as an oracle fixture; native AST extraction is a separate contract.
 */
import assert from "node:assert/strict";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mcp-context-"));
const pkg=path.join(work,"package"),root=path.join(work,"project");
fs.mkdirSync(pkg);fs.mkdirSync(root);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),process.platform==="win32"?"junction":"dir");
// A hybrid package is declared by its marker (AGENTS.md, Rust-only decision); without it the launcher is native-only.
fs.writeFileSync(path.join(pkg,".mana-hybrid"),"");
const cli=path.join(repo,"dist","cli","index.js");
execFileSync("git",["init","--quiet",root]);
fs.writeFileSync(path.join(root,"Stock.java"),"class Stock { int available(int reserved) {return 17-reserved;} }\n");
fs.writeFileSync(path.join(root,"schema.sql"),"CREATE TABLE stock(id int);\n");
const local=path.join(root,"skills","local-sql");fs.mkdirSync(local,{recursive:true});
fs.writeFileSync(path.join(local,"SKILL.md"),"---\nname: local-sql\ndescription: SQL inventory transaction\ndomain: database\n---\nCheck the inventory transaction.\n");
const clean={...process.env,MANA_SESSION_ID:"mcp-context",MANA_CONTEXT_ID:"mcp-context",MANA_MCP_ROOT:root,MANA_SKILL_ROOTS:"[]"};
for(const k of ["MANA_HOME","MANA_MISSION_ID","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_MCP_PROFILE","MANA_NATIVE_TRACE","MANA_RENDERER","MANA_MAVEN_RENDERER","MANA_ADOPTION_RECEIPTS","NODE_OPTIONS"])delete clean[k];
const seed=path.join(work,"seed");
const init=spawnSync(process.execPath,[cli,"graph","index"],{cwd:root,env:{...clean,MANA_HOME:seed},encoding:"utf8"});
assert.equal(init.status,0,init.stderr);
// Seed the same explicit session with one observation for lookup. No provider call.
const capture=spawnSync(process.execPath,[cli,"run","--",process.execPath,"-e","console.log('inventory transaction verified')"],{cwd:root,env:{...clean,MANA_HOME:seed},encoding:"utf8",timeout:60000});
assert.equal(capture.status,0,capture.stderr);
const sessionIds=fs.readdirSync(path.join(seed,"sessions"));
assert.equal(sessionIds.length,1,"The oracle must persist one seeded session");
const [sessionId]=sessionIds;
assert.match(sessionId,/^mcp-context(?:_[0-9a-f]{32})?$/);
const sessionDir=path.join(seed,"sessions",sessionId);
const resultId=fs.readdirSync(path.join(sessionDir,"results"))[0];
assert.ok(resultId);
const lookup=(kind,query,resultId)=>({method:"tools/call",params:{name:"mana_lookup",arguments:{kind,query,...(resultId?{resultId}:{})}}});
const sequence=[
  {method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"claude-code",version:"1"}}},
  {notification:"notifications/initialized"},{method:"tools/list"},{method:"ping"},
  lookup("graph","Stock"),lookup("graph","select: available reserved"),lookup("graph","symbol:/Stock/available"),
  lookup("skill","java spring test"),lookup("skill","discover: SQL inventory"),
  lookup("catalog","weather"),lookup("evidence","inventory",resultId),lookup("evidence","inventory"),
  {method:"tools/call",params:{name:"mana_lookup",arguments:{kind:"graph",query:""}}},
  {method:"tools/list"}
];
const windows=process.platform==="win32";
const locate=windows?path.join(process.env.SystemRoot,"System32","where.exe"):"which";
const git=execFileSync(locate,[windows?"git.exe":"git"],{encoding:"utf8"}).split(/\r?\n/)
  .map(line=>line.trim()).filter(path.isAbsolute)
  .find(file=>!fs.existsSync(path.join(path.dirname(file),windows?"node.exe":"node")));
assert.ok(git,"The native MCP fixture requires a Git directory without Node");
const runtimeEnv=Object.fromEntries(Object.entries(clean).filter(([key])=>key.toLowerCase()!=="path"));
runtimeEnv.PATH=path.dirname(git);
async function run(profile,engine,home){
  fs.cpSync(seed,home,{recursive:true});
  const env={...(engine==="rust"?runtimeEnv:clean),MANA_HOME:home,MANA_MCP_PROFILE:profile,...(engine==="rust"?{MANA_NATIVE_TRACE:"1"}:{})};
  const child=spawn(engine==="rust"?bin:process.execPath,engine==="rust"?["mcp"]:[cli,"mcp"],{cwd:root,env,stdio:["pipe","pipe","pipe"],windowsHide:true});
  let stderr="";child.stderr.on("data",d=>stderr+=d);
  const pending=new Map();
  createInterface({input:child.stdout}).on("line",line=>{const m=JSON.parse(line);pending.get(m.id)?.(m);});
  const closed=new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",resolve);});
  const responses=[];
  try{
    let id=0;
    for(const request of sequence){
      if(request.notification){child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:request.notification})+"\n");continue;}
      const n=++id;
      const response=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error("MCP timeout: "+JSON.stringify(request))),60000);
        pending.set(n,v=>{clearTimeout(timer);pending.delete(n);resolve(v);});
      });
      child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:n,...request})+"\n");
      responses.push(await response);
    }
    child.stdin.end();assert.equal(await closed,0,stderr);
  }catch(e){child.kill();throw e;}
  if(engine==="rust")assert.ok(stderr.includes('"path":"mcp-native"'),"MCP unexpectedly delegated");
  const receipts=path.join(home,"sessions",sessionId,"retrievals.jsonl");
  const ledger=fs.existsSync(receipts)?fs.readFileSync(receipts,"utf8").replace(/"at":"[^"]+"/g,'"at":"<clock>"'):"";
  return {responses,ledger};
}
let cases=0;
const profiles=["developer","context","full","auto"];
for(const profile of profiles){
  const ts=await run(profile,"ts",path.join(work,profile+"-ts"));
  const rust=await run(profile,"rust",path.join(work,profile+"-rust"));
  for(let i=0;i<ts.responses.length;i++){assert.deepEqual(rust.responses[i],ts.responses[i],profile+" request "+i);cases++;}
  assert.equal(rust.ledger,ts.ledger,profile+" retrieval metering");
}
console.log(JSON.stringify({format:"mana.mcp-context-parity.v1",platform:process.platform,profiles:profiles.length,cases,nodeOnPath:false,mismatches:0,work}));
