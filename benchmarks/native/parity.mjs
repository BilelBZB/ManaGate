import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {parse} from "smol-toml";
import {parse as yaml} from "yaml";
import {encode} from "gpt-tokenizer/encoding/o200k_base";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";
import {filteredBody,filterProfile} from "../../dist/reducers/filter-pipeline.js";
const binary=process.argv[2],rows=[],failures=[];
const counts={filterBodies:0,bpeRtk:0,redaction:0,mavenStreams:0,routes:0,additionalBpe:0};
function add(raw,key,extra={}){rows.push({raw,key,...extra});}
const root="references/upstream/snapshots/rtk/src/filters";
for(const f of (await fs.readdir(root)).filter(f=>f.endsWith(".toml")).sort()){
  const profile=f.slice(0,-5);
  for(const [index,c] of parse(await fs.readFile(path.join(root,f),"utf8")).tests[profile].entries()){
    add(c.input,"rtk/input/"+profile+"/"+index,{profile,expected:c.expected});
    add(c.expected,"rtk/output/"+profile+"/"+index);
  }
}
for(const [executable,args] of [["make",[]],["docker",["ps"]],["pnpm",["nx","build"]],["gcc",["-c","thing.c"]],["unknown",[]]]){
  add("","route/"+executable,{executable,args});
}
for(const [i,t] of ["plain","AKIAABCDEFGHIJKLMNOP","ghp_"+"q".repeat(36),"token=synth&db=test","postgresql://alice:sample@unit.invalid/db","Bearer aaaabbbbccccddddeeee","-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----","-----BEGIN PRIVATE KEY-----\nabc","réservé","re\u0301serve\u0301","عربي 中文 😀","<|endoftext|>"].entries())add(t,"edge/"+i);
const maven=[];
for(const fixture of (await fs.readdir("benchmarks/fixtures")).sort()){
  const dir="benchmarks/fixtures/"+fixture+"/";
  if(yaml(await fs.readFile(dir+"fixture.yaml","utf8")).kind!=="maven")continue;
  const critical=yaml(await fs.readFile(dir+"critical.yaml","utf8"));
  const out=await fs.readFile(dir+"raw.stdout","utf8"),err=await fs.readFile(dir+"raw.stderr","utf8");
  const required=critical?.must_include??[];
  maven.push({fixture,required:required.length,absentFromOriginalStreams:required.filter(s=>!(out+"\n"+err).includes(s)).length});
  add(out,"maven/"+fixture+"/stdout");add(err,"maven/"+fixture+"/stderr");
}
const payload=rows.map(({raw,profile,executable,args})=>JSON.stringify({raw,profile,executable,args})).join("\n")+"\n";
const run=spawnSync(binary,["parity"],{encoding:"utf8",input:payload,maxBuffer:16*1024*1024,timeout:120000});
if(run.status!==0)throw Error(run.error?.message??run.stderr);
const results=run.stdout.trimEnd().split("\n").map(line=>JSON.parse(line));
if(results.length!==rows.length)throw Error("Incomplete parity run");
for(const [i,c] of rows.entries()){
  const result=results[i],check=(name,ok)=>{if(ok)counts[name]++;else failures.push({case:c.key,criterion:name});};
  check(c.key.startsWith("rtk/")?"bpeRtk":"additionalBpe",result.tokens===encode(c.raw,{disallowedSpecial:new Set()}).length);
  if(c.profile)check("filterBodies",result.body.trimEnd()===c.expected.trimEnd()&&result.body.trimEnd()===filteredBody(c.raw,c.profile).trimEnd());
  if(c.executable)check("routes",result.route===(filterProfile(c.executable,c.args)??null));
  const canonical=c.raw==="-----BEGIN PRIVATE KEY-----\nabc"?"[REDACTED PRIVATE KEY]":redactSensitiveText(c.raw);
  check("redaction",result.redacted===canonical);
  if(c.key.startsWith("maven/"))check("mavenStreams",result.redacted===canonical);
}
const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-native-no-store-"));
const env={...process.env,MANA_HOME:path.join(temp,"absent")};
const denied=spawnSync(binary,["capture","memory","git","status"],{cwd:temp,env,encoding:"utf8"});
if(denied.status===0||!denied.stderr.includes("not a git repository")||await fs.stat(env.MANA_HOME).catch(()=>null))failures.push({case:"memory",criterion:"preserve failing Git exit/stderr; create no proof"});
console.log(JSON.stringify({scope:"Independent golden bodies, exact ordinary o200k, synthetic redaction, routing and memory fallback. Maven compares redacted original streams only. Structured XML/status parity remains open.",corpusSha256:createHash("sha256").update(payload).digest("hex"),counts,maven,failures},null,2));
if(failures.length)process.exitCode=1;
