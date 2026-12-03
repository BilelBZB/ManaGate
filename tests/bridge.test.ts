import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ManaBridge, missionSession } from "../src/core/bridge/service.js";
import { ResultStore } from "../src/core/storage/store.js";
import { applyDelta, decodeTransfer, missionHash, parseMission, serializeMission } from "../src/core/bridge/mission.js";

const draft={schema:"mana.mission.v1",spec:{title:"Factures",objective:"Reprendre la migration",
  decisions:["Décision approuvée"],constraints:Array.from({length:50},(_,i)=>"Conserver le champ de facture numéro "+i),
  acceptance:["La fixture de migration passe"],instructions:["Lire le rapport"]}};

test("mission transfers round trip, redact credentials and reproduce the exact diff on another agent", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-bridge-"));
  try {
    const store=new ResultStore(path.join(temp,"store")), writer=new ManaBridge(temp,store);
    const imported=await writer.import({...draft,spec:{...draft.spec,objective:"token=synthetic-secret"}});
    const v1=await writer.revision(imported.id);
    assert.ok(!JSON.stringify(v1).includes("synthetic-secret"));
    assert.deepEqual(parseMission(decodeTransfer(serializeMission(v1,"md"))),v1);
    const other=path.join(temp,"other");
    await fs.mkdir(other);
    const reader=new ManaBridge(other,store);
    await assert.rejects(reader.revision(v1.id),/unavailable/);
    await reader.import(v1);
    const spec={...v1.spec,instructions:[...v1.spec.instructions,"Vérifier le total"]};
    const input={...v1,version:2,parent:imported.hash,spec};
    const conflicts=await Promise.allSettled([writer.import(input),writer.import({...input,spec:{...spec,title:"Concurrent"}})]);
    assert.equal(conflicts.filter(r=>r.status==="fulfilled").length,1);
    const v2=await writer.revision(v1.id);
    const transfer=await writer.diff(v1.id,1,2);
    assert.ok(transfer.metrics.savedTokens>0);
    const patch=decodeTransfer(transfer.payload);
    await reader.import(patch);
    assert.deepEqual(await reader.revision(v1.id),v2);
    assert.equal((await reader.import(patch)).created,false);
    assert.throws(()=>applyDelta(v1,{...JSON.parse(transfer.payload),target:"0".repeat(64)}),/hash/);
    assert.equal((await reader.context(v1.id,"migration")).matches.length,1);
    const report=await reader.report(v1.id,[]);
    assert.equal(report.specSha256,missionHash(v2));
    assert.equal(report.acceptance[0]?.status,"unassessed");
    assert.equal((await reader.verify(v1.id,report)).verifiedEvidence,0);
    await assert.rejects(reader.verify(v1.id,{...report,title:"changed"}),/does not match/);
    assert.notEqual(await missionSession(other,v1.id),await missionSession(temp,v1.id));
    await assert.rejects(reader.report(v1.id,["last"]));
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

test("rejects malformed mission structure, oversized transfers and unrecognized fields", () => {
  assert.throws(()=>decodeTransfer("x".repeat(300000)),/exceeds/);
  assert.throws(()=>parseMission({...draft,spec:{...draft.spec,privateNotes:"internal"}}));
  assert.throws(()=>parseMission({...draft,spec:{...draft.spec,acceptance:[]}}));
});
