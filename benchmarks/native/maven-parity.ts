import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {parse} from "yaml";
import {countTokens} from "../../src/core/metrics/tokenizer.js";
import {runFixture,validateFixture} from "../run-fixtures.js";
const binary=process.argv[2]!;
const installed=path.join(path.dirname(path.resolve(binary)),process.platform==="win32"?"mana.exe":"mana");
const rows=[],liquibase=[],developer=[];
for(const name of (await fs.readdir("benchmarks/fixtures", {withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort()){
  const dir=path.join("benchmarks/fixtures",name);
  const config=parse(await fs.readFile(path.join(dir,"fixture.yaml"),"utf8"));
  if(["npm","angular","typescript","postgresql"].includes(config.kind)){
    const ts=await runFixture(dir,config),rust=await runFixture(dir,config,installed);
    const critical=parse(await fs.readFile(path.join(dir,"critical.yaml"),"utf8"));
    if(validateFixture(rust.evidence,rust.reduced,critical).failures.length || ts.reduced!==rust.reduced || ts.returnedTokens!==rust.returnedTokens)throw Error("Native developer mismatch "+name);
    developer.push(name);
  }
  if(config.kind==="liquibase"){
    const ts=await runFixture(dir,config),rust=await runFixture(dir,config,installed);
    if(ts.reduced!==rust.reduced || ts.returnedTokens!==rust.returnedTokens || ts.rawTokens!==rust.rawTokens)throw Error("Native Liquibase mismatch "+name);
    liquibase.push(name);
  }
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
  const rendered=await runFixture(dir,config,installed);
  if(ts.rawTokens!==rendered.rawTokens || rendered.returnedTokens!==await countTokens(rendered.reduced))throw Error("Maven BPE mismatch "+name);
  if(ts.indexHash!==rendered.indexHash||JSON.stringify(ts.reportHashes)!==JSON.stringify(rendered.reportHashes))throw Error("Maven evidence digest mismatch "+name);
  const checks=validateFixture(rendered.evidence,rendered.reduced,critical);
  const facts=(s:string)=>s.split("\n").filter(l=>/^(?:process_exit=|tests=|structured_reports=|reports_stale=|test_details_omitted=|timed_out=)/.test(l));
  if(checks.failures.length||JSON.stringify(facts(ts.reduced))!==JSON.stringify(facts(rendered.reduced)))throw Error("Native Maven evidence regression: "+name+" "+checks.failures.join(", "));
  rows.push({name,passedTS:true,nativeRendererPassed:true,nativeStreamEquivalent:candidate.failures.length===0,nativeCriticalRecall:candidate.recall,nativeGaps:candidate.failures});
}
console.log(JSON.stringify({scope:"Frozen fixture corpus, independent validation of TypeScript and Rust rendering. Rust discovers and projects real report files; TypeScript independently discovers and projects the same fixtures. Native XML projections must match the TypeScript archive SHA-256. passedNative counts the historical bare-stream control; nativeRendererPassed counts the opt-in renderer.",liquibase,developer,nativeRendererPassed:rows.length,total:rows.length,passedTS:rows.length,passedNative:rows.filter(r=>r.nativeStreamEquivalent).length,rows},null,2));
