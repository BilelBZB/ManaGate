/** Native MCP must execute the explicitly allowed Maven goals on each host without a generic
 * shell, using the existing Windows shim quoting only for a verified Maven target.
 * Synthetic wrappers record every launch and arguments; no real Maven, network or provider.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";

const bin=path.resolve(process.argv[2]??"");
assert.ok(fs.statSync(bin,{throwIfNoEntry:false})?.isFile(),"usage: mcp-maven-shim-contract.mjs <mana-launcher>");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mcp-maven-shim-"));
const root=path.join(work,"workspace"),tools=path.join(work,"tools with spaces"),home=path.join(work,"home");
const empty=path.join(root,"empty"),outside=path.join(work,"outside"),marker=path.join(work,"invocations.log");
for(const dir of [root,tools,home,empty,outside])fs.mkdirSync(dir,{recursive:true});
const shim=(dir,name)=>{
  const file=path.join(dir,name+(windows?".cmd":""));
  fs.writeFileSync(file,windows
    ?'@echo off\r\n>>"%MANA_SHIM_TEST_MARKER%" echo launch %*\r\necho [INFO] BUILD SUCCESS\r\nexit /b 0\r\n'
    :'#!/bin/sh\nprintf "launch %s\\n" "$*" >> "$MANA_SHIM_TEST_MARKER"\nprintf "[INFO] BUILD SUCCESS\\n"\n');
  if(!windows)fs.chmodSync(file,0o755);
  return file;
};
shim(tools,"mvn");const wrapper=shim(root,"mvnw");shim(outside,"mvnw");
// A bare mvnw found outside the project must not bypass the resolved-wrapper check on Windows.
shim(tools,"mvnw");
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toUpperCase()!=="PATH"));
for(const key of ["MANA_STORAGE","MANA_MISSION_ID","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_RENDERER","MANA_MAVEN_RENDERER","MANA_ADOPTION_RECEIPTS","NODE_OPTIONS"])delete env[key];
Object.assign(env,{MANA_HOME:home,MANA_MCP_ROOT:root,MANA_MCP_PROFILE:"developer",MANA_SESSION_ID:"mcp-maven-shim",MANA_NATIVE_TRACE:"1",MANA_SHIM_TEST_MARKER:marker,PATH:[tools,...(windows?[path.join(process.env.SystemRoot,"System32")]:["/usr/bin","/bin"])].join(path.delimiter)});
if(windows){env.PATHEXT=".COM;.EXE;.BAT;.CMD";env.COMSPEC=path.join(work,"must-not-execute.exe");}
const child=spawn(bin,["mcp"],{cwd:root,env,stdio:["pipe","pipe","pipe"],windowsHide:true});
let stderr="";child.stderr.on("data",b=>stderr+=b);
const closed=new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",resolve);});
const pending=new Map();let id=0;
createInterface({input:child.stdout}).on("line",line=>{const m=JSON.parse(line);pending.get(m.id)?.(m);});
function request(method,params){
  const n=++id;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(`MCP timeout: ${method}`)),30000);
    pending.set(n,m=>{clearTimeout(timer);pending.delete(n);resolve(m);});
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:n,method,...(params?{params}:{})})+"\n");
  });
}
const readMarker=()=>fs.existsSync(marker)?fs.readFileSync(marker,"utf8").trim().split(/\r?\n/):[];
let checks=0;
try{
  const init=await request("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"shim-contract",version:"1"}});
  assert.ok(init.result);child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const call=(command,args,cwd)=>request("tools/call",{name:"mana_run",arguments:{command,args,...(cwd?{cwd}:{})}});
  for(const [command,args,expected] of [["mvn",["-o","-B","-ntp","-q","verify"],"-o -B -ntp -q verify"],[`./${path.basename(wrapper)}`,["-q","verify"],"-B -q verify"]]){
    const before=readMarker().length,reply=await call(command,args);
    assert.ok(reply.result&&!reply.result.isError,JSON.stringify(reply));
    const text=reply.result.content.map(c=>c.text??"").join("\n");
    assert.doesNotMatch(text,/ENOENT|MANA_REFUSED/);
    const launches=readMarker();assert.equal(launches.length,before+1,"exactly one invocation");
    // cmd's %* preserves the quoted arguments; shell's $* yields their unquoted values.
    assert.equal(launches.at(-1),"launch "+(windows?expected.split(" ").map(a=>'"'+a+'"').join(" "):expected));checks++;
  }
  const denied=[["mvn",["deploy"]],["mvn",["test","& echo unwanted"]],[`../outside/mvnw${windows?".cmd":""}`,["test"]],[windows?"cmd":"sh",["/c","echo unwanted"]]];
  if(windows)denied.push(["mvnw.cmd ",["test"]],["mvnw",["test"],empty]);
  for(const [command,args,cwd] of denied){
    const before=readMarker().length,reply=await call(command,args,cwd);
    assert.equal(reply.result?.isError,true,JSON.stringify(reply));assert.match(reply.result.content[0].text,/MANA_REFUSED/);
    assert.equal(readMarker().length,before,"refused command must not launch");checks++;
  }
  child.stdin.end();assert.equal(await closed,0,stderr);assert.match(stderr,/"path":"mcp-native"/);
  const files=fs.globSync("sessions/*/results/*/metadata.json",{cwd:home});assert.equal(files.length,2,"only allowed executions have evidence");
  for(const file of files){const dir=path.dirname(path.join(home,file)),meta=JSON.parse(fs.readFileSync(path.join(home,file),"utf8"));assert.equal(meta.exitCode,0);assert.equal(meta.source,"mcp");assert.match(fs.readFileSync(path.join(dir,"stdout.log"),"utf8"),/BUILD SUCCESS/);}
  console.log(JSON.stringify({format:"mana.mcp-maven-shim.v1",platform:process.platform,checks,launches:2,evidence:files.length,windowsShimsExercised:windows,mismatches:0,work}));
}catch(error){child.kill();throw error;}
