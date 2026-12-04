import assert from "node:assert/strict";
import {pruneManaStore} from "../../dist/core/storage/retention.js";
import {spawn,spawnSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {performance} from "node:perf_hooks";

const deadlineOnly=process.argv[3]==="--probe=deadline";
if(process.argv.length>4 || process.argv[3]&&!deadlineOnly)throw Error("Expected binary [--probe=deadline]");
const binary=path.resolve(process.argv[2]);
const work=await fs.mkdtemp(path.join(os.tmpdir(),"mana-lifecycle-"));
const repo=path.join(work,"repo"),home=path.join(work,"store");
await fs.mkdir(repo);
const env={...process.env,MANA_HOME:home,LC_ALL:"C",GIT_CONFIG_NOSYSTEM:"1",
  GIT_CONFIG_GLOBAL:path.join(work,"config"),MANA_NATIVE_SESSION:"LIFECYCLE"};
const fake=path.join(repo,process.platform==="win32"?"gcc.exe":"gcc");
const source=fileURLToPath(new URL("./fixtures/process_tree.rs",import.meta.url));
const build=spawnSync("rustc",["--edition=2021",source,"-o",fake],{cwd:work,encoding:"utf8"});
assert.equal(build.status,0,build.stderr);
const pathKey=Object.keys(env).find(k=>k.toUpperCase()==="PATH");
env[pathKey]=repo+path.delimiter+env[pathKey];
// `timeout` is MANA_NATIVE_TIMEOUT_MS, `grace` is MANA_NATIVE_DRAIN_MS (empty = the built-in
// default), `descendant` is how long the inherited-pipe descendant lives, `bound` is the wall
// clock the capture may not exceed and `survives` says whether the descendant gets to finish.
// `drain-grace` is the probe that distinguishes the grace from the deadline: with a 30 s deadline
// and a 2 s grace, a capture that still took ~30 s would mean the grace never fired. `drainBound`
// is the ceiling on the drain alone, timed from the moment the descendant announces itself, which
// with EARLY=1 is the moment the leader has exited. Start-up is excluded on purpose: loading the
// laboratory binary costs most of a second here and is not part of what the grace bounds.
const probes=[
  {name:"deadline",early:false,cancel:false,timeout:1500,descendant:2600,exit:124,bound:3000,survives:false},
  {name:"leader-exits",early:true,cancel:false,timeout:1500,descendant:2600,exit:124,bound:3000,survives:false},
  {name:"drain-grace",early:true,cancel:false,timeout:30000,grace:2000,descendant:2600,exit:124,bound:8000,drainBound:2500,survives:false},
  {name:"short-descendant",early:true,cancel:false,timeout:30000,grace:2000,descendant:300,exit:0,bound:5000,drainBound:1000,survives:true},
];
if(process.platform!=="win32")probes.push({name:"cancel",early:false,cancel:true,timeout:10000,descendant:2600,exit:130,bound:12000,survives:false});
const selected=deadlineOnly?probes.filter(p=>p.name==="deadline"):probes;
const results=await Promise.all(selected.map(async(probe)=>{
  const {name,early,cancel}=probe;
  const ready=path.join(work,name+"-ready"),late=path.join(work,name+"-late"),started=path.join(work,name+"-started");
  const synchronized=process.platform==="win32";
  const armed=path.join(work,name+"-armed");
  const begin=performance.now();
  const child=spawn(binary,[synchronized?"fixture-capture":"capture","store","gcc","--version"],{cwd:repo,env:{...env,
    MANA_NATIVE_TIMEOUT_MS:String(probe.timeout),...probe.grace?{MANA_NATIVE_DRAIN_MS:String(probe.grace)}:{},
    ...(synchronized?{ARMED:armed}:{}),DESCENDANT_MS:String(probe.descendant),EARLY:early?"1":"0",STARTED:started,READY:ready,LATE:late},
    stdio:["ignore","pipe","pipe"],windowsHide:true});
  let stdout="",stderr="";
  child.stdout.on("data",b=>stdout+=b);child.stderr.on("data",b=>stderr+=b);
  const closed=new Promise((resolve,reject)=>{child.once("close",resolve);child.once("error",reject);});
  let announced;
  while(announced===undefined && performance.now()-begin<(synchronized?35000:2000)){
    const signal=await fs.stat(synchronized?armed:ready).catch(()=>null);
    if(signal)announced=synchronized?Math.min(performance.now(),signal.mtimeMs-performance.timeOrigin):performance.now();
    else if(child.exitCode!==null||child.signalCode)break;else await delay(5);
  }
  assert.ok(announced!==undefined,name+" descendant did not start: "+stderr);
  await pruneManaStore(home,{maxAgeDays:0,maxSizeBytes:0});
  if(cancel)assert.equal(child.kill("SIGTERM"),true);
  assert.equal(await closed,probe.exit,name+" "+stderr);
  const ms=Math.round(performance.now()-begin),drainMs=Math.round(performance.now()-announced);
  assert.ok((synchronized?drainMs:ms)<=probe.bound,name+" took "+(synchronized?drainMs:ms)+" ms, bound "+probe.bound+" ms");
  if(probe.drainBound!==undefined)assert.ok(drainMs<=probe.drainBound,
    name+" drained in "+drainMs+" ms, bound "+probe.drainBound+" ms");
  assert.ok(stderr.includes("SQLSTATE 42P01 token=[REDACTED]"),name+" diagnostic: "+JSON.stringify(stderr));
  assert.equal(stdout,"");assert.equal(await fs.readFile(started,"utf8"),"x");
  await delay(2800);
  const survived=Boolean(await fs.stat(late).catch(()=>null));
  assert.equal(survived,probe.survives,name+" descendant survived="+survived);
  return {name,ms,startupMs:Math.round(announced-begin),drainMs,exit:probe.exit};
}));
// Independently pin the distributed absolute deadline, including child startup. The
// ready-gated probe above proves descendant termination even when a cold launch is slow.
if(process.platform==="win32"&&!deadlineOnly){
  const begin=performance.now();
  const control=spawnSync(binary,["capture","memory","gcc","--version"],{cwd:repo,env:{...env,
    MANA_NATIVE_TIMEOUT_MS:"1500",DESCENDANT_MS:"6000",EARLY:"0",STARTED:path.join(work,"absolute-started"),
    READY:path.join(work,"absolute-ready"),LATE:path.join(work,"absolute-late")},encoding:"utf8",timeout:5000,windowsHide:true});
  assert.equal(control.status,124,"production deadline must include startup");
  assert.ok(performance.now()-begin<=3000,"production deadline exceeded its wall bound");
}
// Can a descendant leave the owned tree while keeping the inherited pipes? If it can, a stop
// cannot reach it and the drain falls back to the capture deadline, so the grace is only a bound
// while the stop works. On Windows the Job Object `spawn` installs refuses breakaway outright, and
// this probe pins that: a release that loosened the job would silently make the bound conditional.
const escape=deadlineOnly?null:await (async()=>{
  const ready=path.join(work,"escape-ready"),late=path.join(work,"escape-late");
  const begin=performance.now();
  // Its own store and session: a refused breakaway produces a capture with no diagnostic, which
  // would otherwise show up among the proofs the assertions below describe.
  const child=spawn(binary,["capture","store","gcc","--version"],{cwd:repo,env:{...env,
    MANA_HOME:path.join(work,"escape-store"),MANA_NATIVE_SESSION:"ESCAPE",
    MANA_NATIVE_TIMEOUT_MS:process.platform==="win32"?"8000":"1800",MANA_NATIVE_DRAIN_MS:process.platform==="win32"?"1000":"300",DESCENDANT_MS:"5000",EARLY:"1",ESCAPE:"1",
    STARTED:path.join(work,"escape-started"),READY:ready,LATE:late},stdio:["ignore","pipe","pipe"],windowsHide:true});
  let stderr="";
  child.stderr.on("data",b=>stderr+=b);
  const exit=await new Promise((resolve,reject)=>{child.once("close",resolve);child.once("error",reject);});
  const ms=Math.round(performance.now()-begin);
  await delay(5400);
  const survived=Boolean(await fs.stat(late).catch(()=>null));
  const refused=stderr.includes("ESCAPE_REFUSED");
  if(process.platform==="win32"){
    assert.ok(refused,"the job object allowed a breakaway: the drain bound is now conditional. "+stderr);
    assert.ok(ms<8000,"the capture waited for the deadline instead of failing fast: "+ms+" ms");
  } else {
    assert.equal(refused,false,"the Unix fixture must detach successfully");
    assert.equal(exit,124,"an escaped pipe writer must time out");
    assert.ok(ms>=1700 && ms<4500,"escaped writer held the reader joins: "+ms+" ms");
    assert.ok(stderr.includes("SQLSTATE 42P01 token=[REDACTED]"),"lost pre-timeout diagnostic");
    assert.equal(survived,true,"the escaped writer must have remained outside the group");
  }
  // Wherever breakaway is allowed, the capture must still end and leave nothing of ours running.
  assert.ok(ms<12000,"escape probe took "+ms+" ms");
  assert.equal(survived&&refused,false,"a refused breakaway must not leave a descendant behind");
  return {refused,exit,ms,descendantSurvived:survived};
})();
const dir=path.join(home,"sessions","LIFECYCLE","results");
const metadata=await Promise.all((await fs.readdir(dir)).map(async id=>JSON.parse(await fs.readFile(path.join(dir,id,"metadata.json"),"utf8"))));
for(const m of metadata){
  const recall=spawnSync(binary,["recall",m.id,"stderr"],{env,encoding:"utf8"});
  assert.equal(recall.status,0,recall.stderr);assert.ok(recall.stdout.includes("SQLSTATE 42P01 token=[REDACTED]"));
}
assert.equal(metadata.filter(m=>m.timedOut&&m.exitCode===124).length,selected.filter(p=>p.exit===124).length);
assert.equal(metadata.filter(m=>m.cancelled&&m.exitCode===130).length,selected.some(p=>p.cancel)?1:0);
// A descendant drained inside the grace keeps the leader's own status: not timed out, not cancelled.
assert.equal(metadata.filter(m=>!m.timedOut&&!m.cancelled&&m.exitCode===0).length,selected.filter(p=>p.exit===0).length);
// `drainMs` is timed from the descendant announcing itself, polled every 20 ms, so it can read a
// few ms under the grace. `benchmarks/native/drain-phases.mjs` polls every 2 ms across several
// graces and reports the stop cost on its own.
console.log(JSON.stringify({os:process.platform,probes:results,escape,proofs:metadata.length},null,2));
