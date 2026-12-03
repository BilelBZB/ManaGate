import test from "node:test";
import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {ResultStore} from "../src/core/storage/store.js";
import {executeManaCommand} from "../src/core/execution/execute.js";
import {UnpublishedExecution} from "../src/core/process/evidence-error.js";
import {StreamingRedactor} from "../src/core/redaction/stream-redactor.js";
import {Readable,Writable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {runInMemory} from "../src/core/process/runner.js";
import {CaptureSink} from "../src/core/process/capture-sink.js";

test("explicit memory and denied allocation preserve streams/exit without a result or second execution",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-memory-"));
  const file=path.join(root,"not-a-directory");
  await fs.writeFile(file,"unchanged");
  const cli=fileURLToPath(new URL("../src/cli/index.js",import.meta.url));
  const child=path.join(root,"once.cjs");
  await fs.writeFile(child,"require('fs').appendFileSync('counter','X');process.stdout.write('preuve é\\n');process.stderr.write('token=synthetic-secret\\n');process.exitCode=7");
  for(const flags of [["--memory"],[]]){
    const r=spawnSync(process.execPath,[cli,"reduce",...flags,"--",process.execPath,child],{cwd:root,env:{...process.env,MANA_HOME:path.join(file,"blocked"),MANA_PROFILE_FILE:path.join(root,"unexpected-profile")},encoding:"utf8"});
    assert.equal(r.status,7,r.stderr);assert.equal(r.stdout,"preuve é\n");assert.equal(r.stderr,"token=[REDACTED]\n");
  }
  assert.equal(await fs.readFile(path.join(root,"counter"),"utf8"),"XX");
  assert.deepEqual((await fs.readdir(root)).sort(),["counter","not-a-directory","once.cjs"]);
});
test("storage failure after process exit is never a pre-spawn fallback",async()=>{
  class FailingStore extends ResultStore{
    override async writeJson():Promise<void>{throw Object.assign(Error("proof quota"),{code:"ENOSPC"});}
  }
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),"mana-once-"));
  await assert.rejects(executeManaCommand({executable:process.execPath,args:["-e","require('fs').appendFileSync('counter','X')"],cwd},{sessionId:"TEST",source:"cli",store:new FailingStore(cwd)}),e=>e instanceof UnpublishedExecution && e.execution.exitCode===0 && (e.cause as Error).message==="proof quota");
  assert.equal(await fs.readFile(path.join(cwd,"counter"),"utf8"),"X");
});
test("redaction across large unbroken fields preserves plain UTF-8 and surrounding diagnostics",async()=>{
  const run=async(chunks:string[])=>{
    let text="";for await(const chunk of Readable.from(chunks).pipe(new StreamingRedactor(256)))text+=chunk.toString();return text;
  };
  const long="é中".repeat(22000);
  assert.equal(await run([long,long]),long+long);
  assert.equal(await run(["ERROR token="+long,long,"&next=ok\nSQLSTATE 42P01\n"]),"ERROR token=[REDACTED]&next=ok\nSQLSTATE 42P01\n");
  assert.equal(await run(["before token=\n"," ".repeat(6000),"sensitive\nend"]),"before token=\n"+" ".repeat(6000)+"[REDACTED]\nend");
});

test("a partial disk write replays the verified length exactly once and then streams with backpressure",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-quota-"));
  const file=await fs.open(path.join(root,"stream"),"wx+");
  const chunks:Buffer[]=[];
  const target=new Writable({write(chunk,_enc,cb){chunks.push(Buffer.from(chunk));cb();}});
  let calls=0;
  const backing={read:file.read.bind(file),write:async(buffer:Buffer,offset:number,length:number,position:number)=>{
    if(++calls>1)throw Object.assign(Error("quota"),{code:"ENOSPC"});
    return file.write(buffer,offset,Math.min(length,3),position);
  }} as Pick<typeof file,"read"|"write">;
  try{
    const sink=new CaptureSink(backing,target);
    await pipeline(Readable.from([Buffer.from("préfix"),Buffer.from("e final")]),sink);
    assert.equal(sink.streamed,true);assert.equal(Buffer.concat(chunks).toString(),"préfixe final");
  }finally{await file.close();}
});

test("memory execution uses the same finite command deadline",async()=>{
  const sink=()=>new Writable({write(_chunk,_encoding,done){done();}});
  const result=await runInMemory({executable:process.execPath,args:["-e","setInterval(()=>{},1000)"],cwd:process.cwd()},sink(),sink(),350);
  assert.notEqual(result,0);
});
