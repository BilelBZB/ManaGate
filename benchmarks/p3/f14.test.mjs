import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {StreamingRedactor} from "../../dist/core/redaction/stream-redactor.js";
import {observe} from "../../dist/core/execution/observe.js";
import {ResultStore} from "../../dist/core/storage/store.js";
import {readCombined} from "../../dist/core/retrieval/verified-raw.js";
import {storageDenied} from "../../dist/core/process/evidence-error.js";
import {runCommand} from "../../dist/core/process/runner.js";

test("F14: a failing masker cannot export its input through an exception, proof or fallback",async t=>{
  const marker="synthetic-f14-"+process.pid,home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-f14-"));
  const store=new ResultStore(home),at=new Date().toISOString();
  const capture={executable:"git",args:["status"],stdout:"password="+marker,stderr:"",
    exitCode:0,timedOut:false,signal:null,startedAt:at,finishedAt:at};
  t.mock.method(StreamingRedactor.prototype,"drain",function(){throw Object.assign(Error(marker),{code:"EACCES"});});
  await assert.rejects(observe(capture,home,"f14",store),e=>!String(e.stack).includes(marker)&&!storageDenied(e));
  const root=path.join(home,"sessions/f14/results");
  for(const id of await fs.readdir(root)){
    const files=await fs.readdir(store.paths("f14",id).directory);
    assert.ok(!files.includes("reduced.json")&&!files.includes("metadata.json"));
    for(const f of files)assert.ok(!(await fs.readFile(path.join(root,id,f),"utf8")).includes(marker));
    const recalled=await readCombined("f14",id,store).catch(()=>"");
    assert.ok(!recalled.includes(marker));
  }
});

test("F14: failed capture drains the single child and publishes no command metadata",async t=>{
  const marker="synthetic-f14-child-"+process.pid,home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-f14-"));
  const store=new ResultStore(home);
  t.mock.method(StreamingRedactor.prototype,"drain",function(){throw Error(marker);});
  const cmd={executable:process.execPath,args:["-e","process.stdout.write('password='+process.argv[1])",marker],cwd:home};
  await assert.rejects(runCommand(cmd,{sessionId:"f14",store,timeoutMs:10000}),/Output redaction failed/);
  const ids=await fs.readdir(path.join(home,"sessions/f14/results"));assert.equal(ids.length,1);
  const paths=store.paths("f14",ids[0]);
  assert.ok(!(await fs.readFile(paths.stdout,"utf8")).includes(marker));
  await assert.rejects(fs.access(paths.metadata),{code:"ENOENT"});
});
