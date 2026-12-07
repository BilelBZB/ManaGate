/**
 * Contract for the native file lock (native/src/file_lock.rs) against the TypeScript lock
 * (src/core/locking/file-lock.ts): both must exclude each other on the same lock file.
 *
 * 1. Mixed contention: TypeScript and Rust processes increment one counter under one lock;
 *    a lost update would leave the final count below the expected total.
 * 2. Exit churn: many short-lived TypeScript and Rust workers, so that owners release and exit
 *    while contenders inspect their PID. Before the dead-owner grace period, a contender could
 *    delete the lock a new owner had just created (lost updates, first seen on Windows at
 *    47bde08, reproduced on Linux in TypeScript alone).
 * 2b. A fresh lock recorded by a dead PID is kept; once older than the grace period it is
 *    reclaimed by Rust.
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

const churnRounds=Number(/^--churn=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--churn="))??"")?.[1]??20);
let churnExpected=0;
const churnStarted=performance.now();
for(let round=0;round<churnRounds;round++){
  fs.writeFileSync(counter,"0\n");
  const plan=[...Array(16)].map((_,w)=>({rust:w%3!==0,times:1+w%3}));
  const runs=await Promise.all(plan.map(p=>p.rust?rustWorker(p.times):tsWorker(p.times)));
  for(const r of runs)assert.equal(r.code,0,r.err);
  const expected=plan.reduce((n,p)=>n+p.times,0),got=Number.parseInt(fs.readFileSync(counter,"utf8"),10);
  assert.equal(got,expected,`lost updates under exit churn, round ${round}`);
  churnExpected+=expected;
}
const churnMs=performance.now()-churnStarted;
fs.writeFileSync(counter,String(total)+"\n");

fs.writeFileSync(lock,"999999999\n");
const fresh=await run(launcher,["internal","lock-increment",lock,counter,"1"]);
assert.equal(fresh.code,0,"a fresh dead-owner lock is reclaimed after the grace period, within the timeout");
assert.ok(Number.parseInt(fs.readFileSync(counter,"utf8"),10)===total+1);
fs.writeFileSync(counter,String(total)+"\n");
fs.writeFileSync(lock,"999999999\n");
const old=new Date(Date.now()-5000);fs.utimesSync(lock,old,old);
assert.equal((await rustWorker(1)).code,0,"dead owner reclaimed");
assert.equal(Number.parseInt(fs.readFileSync(counter,"utf8"),10),total+1);

fs.writeFileSync(lock,"not-a-pid");
const blocked=await rustWorker(1);
assert.notEqual(blocked.code,0,"a young lock without owner must not be broken");
assert.match(blocked.err,/Timed out waiting for lock/);
assert.ok(fs.existsSync(lock));

fs.rmSync(dir,{recursive:true,force:true});
const report={format:"mana.file-lock-parity.v1",platform:process.platform,contenders:workers*2,increments:total,
  contentionMs:+contentionMs.toFixed(0),churnRounds,churnIncrements:churnExpected,churnMs:+churnMs.toFixed(0),staleReclaimed:true,malformedKept:true};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
