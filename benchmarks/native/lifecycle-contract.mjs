import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const binary=path.resolve(process.argv[2]);
const work=await fs.mkdtemp(path.join(os.tmpdir(),"mana-lifecycle-"));
const repo=path.join(work,"repo"),home=path.join(work,"store");
await fs.mkdir(repo);
const env={...process.env,MANA_HOME:home,LC_ALL:"C",GIT_CONFIG_NOSYSTEM:"1",
  GIT_CONFIG_GLOBAL:path.join(work,"config"),MANA_NATIVE_SESSION:"LIFECYCLE"};
function git(args){
  const r=spawnSync("git",args,{cwd:repo,env,encoding:"utf8"});
  assert.equal(r.status,0,r.stderr);
}
git(["init","-q"]);
await fs.writeFile(path.join(repo,"invoice"),"old\n");
git(["add","invoice"]);
await fs.writeFile(path.join(repo,"invoice"),"new\n");
await fs.writeFile(path.join(repo,"helper.cjs"),[
  'const {spawn}=require("node:child_process"), fs=require("node:fs");',
  'fs.appendFileSync(process.env.STARTED,"x");',
  'const code="const fs=require(\'node:fs\');fs.writeFileSync(process.env.READY,\'1\');console.error(\'SQLSTATE 42P01 token=synthetic-secret\');setTimeout(()=>fs.writeFileSync(process.env.LATE,\'orphan\'),2200)";',
  'const child=spawn(process.execPath,["-e",code],{stdio:["ignore","inherit","inherit"]});',
  'if(process.env.EARLY==="1"){child.unref();process.exit(0)}',
  'setTimeout(()=>{},5000);',
].join("\n"));
const probes=[["deadline",false,false],["leader-exits",true,false]];
if(process.platform!=="win32")probes.push(["cancel",false,true]);
const results=await Promise.all(probes.map(async([name,early,cancel])=>{
  const ready=path.join(work,name+"-ready"),late=path.join(work,name+"-late"),started=path.join(work,name+"-started");
  // Git's external diff is a synthetic process tree in this test repository only.
  const child=spawn(binary,["capture","store","git","diff"],{cwd:repo,env:{...env,GIT_EXTERNAL_DIFF:"node helper.cjs",
    MANA_NATIVE_TIMEOUT_MS:cancel?"10000":"1500",EARLY:early?"1":"0",STARTED:started,READY:ready,LATE:late},
    stdio:["ignore","pipe","pipe"],windowsHide:true});
  let stdout="",stderr="";
  child.stdout.on("data",b=>stdout+=b);child.stderr.on("data",b=>stderr+=b);
  const closed=new Promise((resolve,reject)=>{child.once("close",resolve);child.once("error",reject);});
  for(let i=0;i<100 && !await fs.stat(ready).catch(()=>null);i++)await delay(20);
  assert.ok(await fs.stat(ready).catch(()=>null),name+" descendant did not start");
  if(cancel)assert.equal(child.kill("SIGTERM"),true);
  assert.equal(await closed,cancel?130:124,name+" "+stderr);
  assert.ok(stderr.includes("SQLSTATE 42P01 token=[REDACTED]"));
  assert.equal(stdout,"");assert.equal(await fs.readFile(started,"utf8"),"x");
  await delay(2400);
  assert.equal(await fs.stat(late).catch(()=>null),null,name+" descendant survived");
  return name;
}));
const dir=path.join(home,"sessions","LIFECYCLE","results");
const metadata=await Promise.all((await fs.readdir(dir)).map(async id=>JSON.parse(await fs.readFile(path.join(dir,id,"metadata.json"),"utf8"))));
assert.equal(metadata.filter(m=>m.timedOut&&m.exitCode===124).length,2);
assert.equal(metadata.filter(m=>m.cancelled&&m.exitCode===130).length,results.includes("cancel")?1:0);
console.log(JSON.stringify({os:process.platform,probes:results,proofs:metadata.length},null,2));
