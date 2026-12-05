import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {repo} from "./storage.mjs";
import {exportPublic,publicInputs} from "./sealed.mjs";
import {matrix} from "./budget.mjs";
import {cases,qualifiesRehearsal} from "./rehearsal-plan.mjs";
import {collectProposal} from "./stage-grader.mjs";
import {boundary} from "./cell-boundary.mjs";

test("held-out cells contain six public inputs and reject retired missions and existing destinations",async()=>{
  for (const key of ["allocation","inbound","__proto__","../"]) await assert.rejects(publicInputs(key));
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),"mana-public-"));
  for (const key of ["freight","downtime"]) {
    const destination=path.join(root,key);
    const files=await exportPublic(key,destination);
    assert.deepEqual(Object.keys(files).sort(), ["MISSION.md","pom.xml","src/main/java/bench/StockController.java","src/main/java/bench/StockRepository.java","src/main/java/bench/StockService.java","src/test/java/bench/PublicContractTest.java"]);
    const disk=[]; for await(const file of fs.glob("**/*",{cwd:destination})){
      if((await fs.stat(path.join(destination,file))).isFile())disk.push(file.split(path.sep).join("/"));
    }
    assert.deepEqual(disk.sort(),Object.keys(files).sort());
    await assert.rejects(exportPublic(key,destination),{code:"EEXIST"});
    await fs.appendFile(path.join(destination,"src/main/java/bench/StockService.java"),"// untrusted inert edit");
    assert.ok((await collectProposal(key,destination))["src/main/java/bench/StockService.java"].includes("inert edit"));
    await fs.appendFile(path.join(destination,"pom.xml"),"<!-- unexpected -->");
    await assert.rejects(collectProposal(key,destination),/Out-of-scope/);
  }
  assert.deepEqual(new Set(matrix.map(c=>c.mission)),new Set(["freight","downtime",null]));
});
test("a complete clean receipt binds the five current cases to one revision",()=>{
  const cells=cases.map(([arm,mission,mode])=>({arm,mission,mode,cacheIntact:true,result:{valid:true,functionalSuccess:mode!=="partial",observed:arm!=="H0"}}));
  const ok={kind:"synthetic",format:"mana.p3.v1",head:"current",dirty:false,complete:true,cells};
  assert.ok(qualifiesRehearsal(ok,"current"));
  for (const change of [{dirty:true},{complete:false},{head:"old"},{cells:cells.slice(1)},{cells:cells.map(c=>({...c,mission:"allocation"}))}]) {
    assert.equal(qualifiesRehearsal({...ok,...change},"current"),false);
  }
});
test("a visible synthetic sentinel vetoes the boundary even when legitimate reads succeed",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-canary-"));
  const file=path.join(root,"pom.xml"), sample=path.join(root,"sample");
  await fs.writeFile(file,"public");await fs.writeFile(sample,"benign");
  const r=await boundary(root,sample,file,path.join(root,"absent"));
  assert.equal(r.passed,false);assert.equal(r.checks.repositoryDenied,false);assert.equal(r.checks.inside,true);
});
test("a cell approval cannot launch a provider from the owner's checkout",()=>{
  const run=spawnSync(process.execPath,[path.join(repo,"benchmarks/p3/real.mjs"),"A1"],{
    env:{...process.env,MANA_PROVIDER_APPROVED_CELL:"A1",MANA_P3_SUBSCRIPTION:"included"},encoding:"utf8"
  });
  assert.notEqual(run.status,0);
  assert.match(run.stderr,/separate cell identity/);
});
