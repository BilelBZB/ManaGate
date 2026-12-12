import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import os from "node:os";
import {promisify} from "node:util";
import {execFile,spawn} from "node:child_process";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
const exec=promisify(execFile),binary=process.argv[2];
const work=await fs.mkdtemp(path.join(os.tmpdir(),"mana-contract-"));
const bin=path.join(work,"bin"),home=path.join(work,"proofs"),invalid=path.join(work,"regular-file");
await fs.mkdir(bin);await fs.writeFile(invalid,"fixture");
const fake=path.join(bin,process.platform==="win32"?"make.exe":"make");
import {compileFixture} from "../../scripts/local-validation-env.mjs";
compileFixture(fileURLToPath(new URL("./fixtures/capture_streams.rs",import.meta.url)),fake,work);
const pathKey=Object.keys(process.env).find(k=>k.toUpperCase()==="PATH");
async function run(args,extra={}){
  const env={...process.env,MANA_HOME:home,[pathKey]:bin+path.delimiter+process.env[pathKey],...extra};
  try{const r=await exec(binary,args,{cwd:work,env,maxBuffer:2*1024*1024,timeout:15000});return {...r,code:0};}
  catch(e){if(typeof e.code!=="number")throw e;return e;}
}
const capture=(policy,extra)=>run(["capture",policy,"make","--version"],extra);
const root=path.join(home,"sessions","LAB","results");
const successful=await Promise.all(Array.from({length:6},()=>capture("store")));
assert.ok(successful.every(r=>r.code===0&&r.stdout.includes("ERROR ORD-42")&&r.stdout.includes("result=")));
const ids=await fs.readdir(root);
assert.equal(ids.length,6);
for(const id of ids){
  const raw=await run(["recall",id,"stdout"]);
  assert.equal(raw.code,0);assert.ok(raw.stdout.includes("make[1]: Entering directory"));
}
const source=path.join(root,ids[0]),copy=path.join(root,"FFFFFFFF");
assert.ok(!ids.includes("FFFFFFFF"));await fs.mkdir(copy);
const meta=JSON.parse(await fs.readFile(path.join(source,"metadata.json"),"utf8"));
meta.id="FFFFFFFF";
await fs.writeFile(path.join(copy,"metadata.json"),JSON.stringify(meta));
await fs.writeFile(path.join(copy,"stdout.log"),"unverified");
await fs.writeFile(path.join(copy,"stderr.log"),"");
const invalidProof=await run(["recall","FFFFFFFF","stdout"]);
assert.notEqual(invalidProof.code,0);assert.equal(invalidProof.stdout,"");
const refused=await capture("store",{MANA_HOME:invalid});
assert.equal(refused.code,0);assert.equal(refused.stdout, (await run(["recall",ids[0],"stdout"])).stdout);
for(const policy of ["memory","store","auto"]){
  const oversized=await capture(policy,{FIXTURE_LARGE:"1",FIXTURE_EXIT:"7"});
  assert.equal(oversized.code,7);assert.equal(oversized.stdout,"plain row\n".repeat(70000));
  assert.equal(oversized.stderr,"SQLSTATE 42P01 token=[REDACTED]\n");
}
const largeIds=(await fs.readdir(root)).filter(id=>!ids.includes(id)&&id!=="FFFFFFFF");
assert.equal(largeIds.length,2);
for(const oversizedId of largeIds){
assert.equal((await run(["recall",oversizedId,"stdout"])).stdout,"plain row\n".repeat(70000));
assert.equal((await run(["recall",oversizedId,"stderr"])).stdout,"SQLSTATE 42P01 token=[REDACTED]\n");
assert.equal((await run(["recall",oversizedId,"stdout"],{MANA_NATIVE_SESSION:"separate"})).stdout,"");
}
const auto=await capture("auto");assert.equal(auto.code,0);assert.match(auto.stdout,/result=[A-F0-9]{8}/);
const hidden=await capture("auto",{MANA_HOME:invalid});assert.equal(hidden.code,0);assert.equal(hidden.stdout,refused.stdout);
const cleanHome=path.join(work,"clean-proofs");
await exec("git",["init","-q"],{cwd:work});
const short=await run(["capture","auto","git","diff"],{MANA_HOME:cleanHome});
assert.equal(short.code,0);assert.equal(short.stdout,"");assert.equal(await fs.stat(cleanHome).catch(()=>null),null);
await run(["capture","store","git","diff"],{MANA_HOME:cleanHome});
assert.equal((await fs.readdir(path.join(cleanHome,"sessions","LAB","results"))).length,1);
const isolated=await capture("auto",{MANA_NATIVE_SESSION:"mission_2",FIXTURE_EXIT:"2"});
assert.equal(isolated.code,2);assert.equal((await fs.readdir(path.join(home,"sessions","mission_2","results"))).length,1);
const known=new Set(await fs.readdir(root));
const both=await capture("auto",{FIXTURE_LARGE:"1",FIXTURE_BOTH:"1",FIXTURE_EXIT:"7"});
assert.equal(both.code,7);assert.equal(both.stdout,"plain row\n".repeat(70000));
assert.equal(both.stderr,"noisy err\n".repeat(70000)+"SQLSTATE 42P01 token=[REDACTED]\n");
const fresh=(await fs.readdir(root)).filter(id=>!known.has(id));assert.equal(fresh.length,1);
for(const stream of ["stdout","stderr"]){const replay=await run(["recall",fresh[0],stream]);assert.equal(replay.code,0);assert.equal(replay.stdout,both[stream]);}
// At and above the 64 MiB proof ceiling, hash forwarded bytes without buffering them in the harness.
const block=Buffer.alloc(16384,"q");block[block.length-1]=10;
const boundary=[];
async function streamed(args,env){
  const child=spawn(binary,args,{cwd:work,env,stdio:["ignore","pipe","pipe"],windowsHide:true,timeout:90000});
  const digest=createHash("sha256");let bytes=0,stderr="";
  child.stdout.on("data",b=>{digest.update(b);bytes+=b.length;});child.stderr.on("data",b=>stderr+=b);
  const code=await new Promise((ok,fail)=>{child.on("error",fail);child.on("close",ok);});
  assert.equal(code,0,stderr);assert.equal(stderr,"");return {bytes,sha256:digest.digest("hex")};
}
for(const variant of ["at","over"]){
  const session="CAP_"+variant,env={...process.env,MANA_HOME:home,MANA_NATIVE_SESSION:session,FIXTURE_CAP:variant,[pathKey]:bin+path.delimiter+process.env[pathKey]};
  const expected=createHash("sha256");for(let i=0;i<4096;i++)expected.update(block);if(variant==="over")expected.update("!");
  const output=await streamed(["capture","store","make","--version"],env);
  assert.equal(output.sha256,expected.digest("hex"));assert.equal(output.bytes,64*2**20+Number(variant==="over"));
  const dir=path.join(home,"sessions",session,"results"),ids=await fs.readdir(dir);assert.equal(ids.length,1);
  const meta=await fs.stat(path.join(dir,ids[0],"metadata.json")).catch(()=>null);
  assert.equal(!!meta,variant==="at");
  if(meta)assert.deepEqual(await streamed(["recall",ids[0],"stdout"],env),output);
  boundary.push({bytes:output.bytes,sha256:output.sha256,published:!!meta});
}
const executions=(await fs.readFile(path.join(work,"counter"),"utf8")).length;
assert.equal(executions,16);
console.log(JSON.stringify({boundary,bothLargeStreamsVerified:true,selectivePersistence:true,largeExplicitProofRecovered:true,sessionIsolation:true,concurrentCaptures:ids.length,recovered:ids.length,rejectedCorruptProof:true,storageFailureDeliveredRaw:true,oversizePolicies:["memory","store","auto"],bytesPerOversizeStdout:700000,expectedExit:7,childExecutions:executions},null,2));
