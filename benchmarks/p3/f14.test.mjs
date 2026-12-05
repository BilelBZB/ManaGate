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
import {ManaBridge,missionSession} from "../../dist/core/bridge/service.js";
import {showReduced} from "../../dist/core/retrieval/reduced.js";
import {credentialRules,redactSensitiveText} from "../../dist/core/redaction/value.js";

test("F14: an in-memory rule failure cannot leak an argument or a Bridge mission",async t=>{
  const marker="synthetic-f14-mission-"+process.pid,home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-f14-"));
  const rule=credentialRules.find(r=>!r.requires);
  const original=rule.pattern;
  const faulty=new RegExp(original.source,original.flags);
  faulty[Symbol.replace]=function(value,replacement){
    if(value.includes(marker))throw Error(marker);
    return original[Symbol.replace](value,replacement);
  };
  rule.pattern=faulty;
  t.after(()=>{rule.pattern=original;});
  assert.throws(()=>redactSensitiveText("password="+marker),e=>!String(e).includes(marker));
  const bridge=new ManaBridge(home,new ResultStore(home));
  await assert.rejects(bridge.import({schema:"mana.mission.v1",spec:{title:"F14",objective:marker,decisions:[],constraints:[],acceptance:["Safe"],instructions:[]}}),e=>!String(e).includes(marker));
  for await(const name of fs.glob("**/*",{cwd:home})){
    const file=path.join(home,name);
    if((await fs.stat(file)).isFile())assert.ok(!(await fs.readFile(file,"utf8")).includes(marker));
  }
});

test("F14: a failing masker cannot export its input through an exception, proof or fallback",async t=>{
  const marker="synthetic-f14-"+process.pid,home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-f14-"));
  const store=new ResultStore(home),at=new Date().toISOString(),bridge=new ManaBridge(home,store);
  const mission=await bridge.import({schema:"mana.mission.v1",spec:{title:"F14",objective:"Verify export",decisions:[],constraints:[],acceptance:["Clean receipt"],instructions:[]}});
  const session=await missionSession(home,mission.id);
  const capture={executable:"git",args:["status"],stdout:"password="+marker,stderr:"",
    exitCode:0,timedOut:false,signal:null,startedAt:at,finishedAt:at};
  t.mock.method(StreamingRedactor.prototype,"drain",function(){throw Object.assign(Error(marker),{code:"EACCES"});});
  await assert.rejects(observe(capture,home,session,store),e=>!String(e.stack).includes(marker)&&!storageDenied(e));
  const root=path.join(home,"sessions",session,"results"),ids=await fs.readdir(root);
  assert.equal(ids.length,1);
  for(const id of ids){
    const files=await fs.readdir(store.paths(session,id).directory);
    assert.ok(!files.includes("reduced.json")&&!files.includes("metadata.json"));
    for(const f of files)assert.ok(!(await fs.readFile(path.join(root,id,f),"utf8")).includes(marker));
    const recalled=await readCombined(session,id,store).catch(e=>String(e));
    assert.ok(!recalled.includes(marker));
    assert.equal(await showReduced(store,session,id),undefined);
    await assert.rejects(bridge.report(mission.id,[id]),e=>!String(e).includes(marker));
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
