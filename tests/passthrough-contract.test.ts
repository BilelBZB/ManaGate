import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type {CommandExecution,ManaResult} from "../src/domain/types.js";
import {chooseDelivery,makeAnchor} from "../src/core/context/delivery.js";
import {ResultStore} from "../src/core/storage/store.js";
import {countTokens} from "../src/core/metrics/tokenizer.js";

/** Exercise the production chooser even where an empty RAW would win on token count alone. */
test("passthrough preserves structured facts, process state and transport constraints",async()=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-protected-")),store=new ResultStore(home);
  const p=await store.create("TEST","SAMPLE");
  await fs.writeFile(p.stdout,"");await fs.writeFile(p.stderr,"");
  const e:CommandExecution={id:"SAMPLE",sessionId:"TEST",source:"cli",cwd:home,executable:"probe",args:[],
    stdoutPath:p.stdout,stderrPath:p.stderr,exitCode:0,timedOut:false,signal:null,
    startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:00Z",durationMs:0,normalizedEnvironment:{},securityClass:"NORMAL"};
  const text="process_exit=0\nstructured_reports=1\nsuite=SuiteExact\nresult=SAMPLE";
  const evidence={facts:"suite=SuiteExact",structured:true,uncertain:false,reportHashes:["a".repeat(64)]};
  const base:ManaResult={kind:"GENERIC",status:"PASS",resultId:e.id,sessionId:e.sessionId,text,
    rawTokenEstimate:0,returnedTokenEstimate:await countTokens(text),lossy:false,retrievable:true};
  const cases:[Partial<ManaResult>,Partial<CommandExecution>][]=[
    [{kind:"MAVEN",integrity:evidence},{}],[{kind:"LIQUIBASE"},{}],
    [{kind:"SEARCH",integrity:{...evidence,structured:false}},{}],
    [{},{source:"mcp"}],[{status:"UNKNOWN"},{exitCode:null}],
    [{status:"FAIL"},{timedOut:true,exitCode:124}],[{status:"FAIL"},{signal:"SIGTERM",exitCode:null}],
  ];
  const original=process.env.MANA_CONTEXT_MODE;
  try{
    for(const mode of ["adaptive","minimal","reduce"]){
      process.env.MANA_CONTEXT_MODE=mode;
      for(const [result,execution] of cases){
        const candidate={...base,...result},run={...e,...execution};
        const choice=await chooseDelivery(candidate,run,await makeAnchor(candidate,run),[],"",store);
        assert.equal(choice.rawStreams,undefined,[mode,candidate.kind,run.source,run.signal].join("/"));
        assert.equal(choice.mode,"full");assert.equal(choice.text,text);
      }
    }
    process.env.MANA_CONTEXT_MODE="adaptive";
    const empty=await chooseDelivery(base,e,await makeAnchor(base,e),[],"",store);
    assert.deepEqual(empty.rawStreams,{stdout:"",stderr:""});assert.equal(empty.cost,0);
  }finally{if(original===undefined)delete process.env.MANA_CONTEXT_MODE;else process.env.MANA_CONTEXT_MODE=original;}
});
