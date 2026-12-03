import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {promises as fs} from "node:fs";
import {tmpdir} from "node:os";
import {ResultStore} from "../src/core/storage/store.js";
import {readReportPage} from "../src/core/retrieval/page.js";
import {reduceExecution} from "../src/core/execution/execute.js";
import {inspectIntegrity} from "../src/core/coverage/integrity.js";
import {reportFiles} from "../src/reducers/maven/reports.js";
import type {CommandExecution} from "../src/domain/types.js";
import {observe} from "../src/core/execution/observe.js";
import {SessionStateStore} from "../src/core/state/store.js";

test("fresh Surefire and Failsafe evidence survives rebuilds and refuses altered archives",async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),"mana-report-"));
  const home=path.join(root,".mana"),store=new ResultStore(home);
  try{
    const sf=path.join(root,"target/surefire-reports"),ff=path.join(root,"target/failsafe-reports");
    await Promise.all([fs.mkdir(sf,{recursive:true}),fs.mkdir(ff,{recursive:true})]);
    const old=path.join(sf,"TEST-old.xml");await fs.writeFile(old,'<testsuite tests="99"/>');
    const before=await reportFiles(root);
    const xml='<testsuite tests="1" failures="1" errors="0"><properties><property name="db.password" value="never-copy-me"/></properties><testcase classname="a.Stock" name="test"><failure type="AssertionError" message="token=sensitive-value">Caused by: SQLSTATE 23505</failure></testcase></testsuite>';
    const current=path.join(ff,"TEST-stock.xml");await fs.writeFile(current,xml);
    await fs.writeFile(path.join(sf,"TEST-bad.xml"),"<testsuite");
    const paths=await store.create("TEST","REPORT01");
    await Promise.all([fs.writeFile(paths.stdout,"BUILD FAILURE"),fs.writeFile(paths.stderr,"")]);
    const e:CommandExecution={id:"REPORT01",sessionId:"TEST",source:"cli",executable:"mvn",args:["verify"],cwd:root,exitCode:1,signal:null,timedOut:false,
      durationMs:10,startedAt:new Date(Date.now()-1000).toISOString(),finishedAt:new Date().toISOString(),normalizedEnvironment:{},securityClass:"NORMAL",stdoutPath:paths.stdout,stderrPath:paths.stderr};
    const r=await reduceExecution(e,store,before);
    assert.match(r.text,/test_status=FAIL/);assert.match(r.text,/reports_unusable=1/);assert.match(r.text,/reports_stale=1/);
    await fs.writeFile(current,"<testsuite tests=\"0\"/>");
    const manifest=JSON.parse((await readReportPage("TEST",e.id,0,0,store)).text) as {number:number;state:string}[];
    const n=manifest.find(x=>x.state==="captured")!.number;
    const captured=await readReportPage("TEST",e.id,n,0,store);assert.match(captured.text,/SQLSTATE 23505/);
    assert.doesNotMatch(captured.text,/never-copy-me|sensitive-value/);
    assert.equal((await inspectIntegrity(store,"TEST",e.id)).damaged,false);
    await fs.appendFile(path.join(paths.directory,"reports",n+".json"),"x");
    assert.equal((await inspectIntegrity(store,"TEST",e.id)).damaged,true);
    await assert.rejects(readReportPage("TEST",e.id,n,0,store),/integrity/);
    for(const [i,suite,status] of [[2,'<testsuite tests="0"/>',"EMPTY"],[3,'<testsuite tests="2" skipped="2" errors="0" failures="0"><testcase name="first"><skipped/></testcase><testcase name="second"><skipped/></testcase></testsuite>',"SKIPPED"],[4,'<testsuite tests="1"><testcase name="ok"/></testsuite>',"PARTIAL"]] as const){
      const initial=await reportFiles(root);await fs.writeFile(current,suite);
      if(i===4)await fs.writeFile(path.join(ff,"TEST-other.xml"),"invalid");
      const next=await store.create("TEST","NEXT000"+i);await fs.writeFile(next.stdout,"BUILD SUCCESS");await fs.writeFile(next.stderr,"");
      const result=await reduceExecution({...e,id:"NEXT000"+i,stdoutPath:next.stdout,stderrPath:next.stderr,exitCode:0},store,initial);
      assert.match(result.text,new RegExp("test_status="+status));
    }
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("expired bases, changed goals and concurrent deliveries cannot advertise stale deltas",async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),"mana-epoch-")),store=new ResultStore(root);
  try{
    const raw=Array.from({length:450},(_,i)=>"image built stock "+i+" for local warehouse").join("\n");
    const run=(text:string,consumer="first")=>observe({executable:"docker",args:["images"],stdout:text,stderr:"",exitCode:0,timedOut:false,
      startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},root,"TEST",store,consumer);
    const r=await run(raw);
    await fs.unlink(store.paths("TEST",r.resultId).stdout);
    assert.equal((await run(raw)).delivery?.base,undefined);
    await new SessionStateStore(root).setGoal("TEST","warehouse");
    const concurrent=await Promise.all([run(raw),run(raw)]);
    assert.equal(concurrent.filter(x=>!x.delivery?.base).length,1);
    const fresh=concurrent.find(x=>!x.delivery?.base)!;
    assert.ok(concurrent.some(x=>x.delivery?.base===fresh.resultId));
    assert.equal((await run(raw+" changed","second")).delivery?.base,undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
