import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {parse} from "yaml";
import {runFixture,validateFixture} from "../run-fixtures.js";
const binary=process.argv[2]!;
const rows=[];
for(const name of (await fs.readdir("benchmarks/fixtures")).sort()){
  const dir=path.join("benchmarks/fixtures",name);
  const config=parse(await fs.readFile(path.join(dir,"fixture.yaml"),"utf8"));
  if(config.kind!=="maven")continue;
  const critical=parse(await fs.readFile(path.join(dir,"critical.yaml"),"utf8"));
  const ts=await runFixture(dir,config);
  const args=["raw.stdout","raw.stderr"];
  const payload=await Promise.all(args.map(f=>fs.readFile(path.join(dir,f),"utf8")));
  const p=spawnSync(binary,["parity"],{input:payload.map(raw=>JSON.stringify({raw})).join("\n")+"\n",encoding:"utf8",timeout:15000});
  if(p.status!==0)throw Error(p.stderr);
  const native=p.stdout.trimEnd().split("\n").map(line=>String(JSON.parse(line).redacted)).join("\n");
  const baseline=validateFixture(ts.evidence,ts.reduced,critical),candidate=validateFixture(ts.evidence,native,critical);
  if(baseline.failures.length)throw Error("TypeScript baseline regression: "+name);
  rows.push({name,passedTS:true,nativeStreamEquivalent:candidate.failures.length===0,nativeCriticalRecall:candidate.recall,nativeGaps:candidate.failures});
}
console.log(JSON.stringify({scope:"Same YAML assertions and complete evidence for both representations. Rust tested on its fallback streams, including criteria requiring structured XML or test status.",total:rows.length,passedTS:rows.length,passedNative:rows.filter(r=>r.nativeStreamEquivalent).length,rows},null,2));
