import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { ResultStore } from "../src/core/storage/store.js";
import { observe } from "../src/core/execution/observe.js";
import { ManaBridge, missionSession } from "../src/core/bridge/service.js";

test("client-observed diagnostics remain redacted and Bridge detects edited evidence",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-observed-"));
  try {
    const store=new ResultStore(dir), bridge=new ManaBridge(dir,store);
    const mission=await bridge.import({schema:"mana.mission.v1",spec:{title:"Test",objective:"Analyse",decisions:[],constraints:[],instructions:[],acceptance:["Review TS error"]}});
    const sid=await missionSession(dir,mission.id);
    const capture={executable:"tsc",args:[],stdout:"",stderr:"error TS5023: token=fixture-secret",timedOut:false,exitCode:2,
      startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"};
    const r=await observe(capture,dir,sid,store);
    assert.equal(r.diagnostics?.[0]?.id,"TS5023");
    assert.equal(r.exitCode,2);
    assert.ok(!r.text.includes("fixture-secret"));
    const report=await bridge.report(mission.id,[r.resultId]);
    assert.equal(report.evidence[0]?.origin,"client-reported");
    assert.equal((await bridge.verify(mission.id,report)).verifiedEvidence,1);
    await fs.appendFile(store.paths(sid,r.resultId).stderr,"modified");
    await assert.rejects(bridge.verify(mission.id,report),/does not match/);
  } finally {await fs.rm(dir,{recursive:true,force:true});}
});
