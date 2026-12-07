/**
 * Contract for the native file lock (native/src/file_lock.rs) against the TypeScript lock
 * (src/core/locking/file-lock.ts): both must exclude each other on the same lock file.
 *
 * 1. Mixed contention: TypeScript and Rust processes increment one counter under one lock;
 *    a lost update would leave the final count below the expected total.
 * 2. A lock recorded by a dead PID is reclaimed by Rust at once.
 * 3. A young lock without a valid PID is never broken: Rust times out, like TypeScript.
 *
 * Usage: node benchmarks/native/file-lock-parity.mjs <mana-launcher> [--json]
 * Local only: writes in a temporary directory, which it removes.
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: file-lock-parity.mjs <mana-launcher>");
const lockModule=path.join(root,"dist","core","locking","file-lock.js");
assert.ok(fs.existsSync(lockModule),"run npm run build first");

const dir=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"lock-parity-"));
const lock=path.join(dir,"state",".lock"),counter=path.join(dir,"counter.txt");
const run=(exe,args)=>new Promise((resolve,reject)=>{
  const child=spawn(exe,args,{stdio:["ignore","pipe","pipe"],windowsHide:true});
  let err="";child.stderr.on("data",d=>err+=d);
  child.on("error",reject);child.on("close",code=>resolve({code,err}));
});
const tsWorker=times=>run(process.execPath,["--input-type=module","-e",`
import fs from "node:fs";
import {withFileLock} from ${JSON.stringify(new URL("file://"+lockModule.split(path.sep).join("/")).href)};
for(let i=0;i<${times};i++)await withFileLock(${JSON.stringify(lock)},async()=>{
  const n=Number.parseInt((()=>{try{return fs.readFileSync(${JSON.stringify(counter)},"utf8")}catch{return "0"}})(),10)||0;
  await new Promise(r=>setTimeout(r,1));
  fs.writeFileSync(${JSON.stringify(counter)},String(n+1)+"\\n");
});`]);
const rustWorker=times=>run(launcher,["internal","lock-increment",lock,counter,String(times)]);

const workers=4,times=40;
const started=performance.now();
const results=await Promise.all([...Array(workers)].flatMap(()=>[tsWorker(times),rustWorker(times)]));
for(const r of results)assert.equal(r.code,0,r.err);
const total=Number.parseInt(fs.readFileSync(counter,"utf8"),10);
assert.equal(total,workers*2*times,"lost updates under mixed TypeScript/Rust contention");
assert.ok(!fs.existsSync(lock),"lock released");
const contentionMs=performance.now()-started;

fs.writeFileSync(lock,"999999999\n");
assert.equal((await rustWorker(1)).code,0,"dead owner reclaimed");
assert.equal(Number.parseInt(fs.readFileSync(counter,"utf8"),10),total+1);

fs.writeFileSync(lock,"not-a-pid");
const blocked=await rustWorker(1);
assert.notEqual(blocked.code,0,"a young lock without owner must not be broken");
assert.match(blocked.err,/Timed out waiting for lock/);
assert.ok(fs.existsSync(lock));

fs.rmSync(dir,{recursive:true,force:true});
const report={format:"mana.file-lock-parity.v1",platform:process.platform,contenders:workers*2,increments:total,
  contentionMs:+contentionMs.toFixed(0),staleReclaimed:true,malformedKept:true};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
