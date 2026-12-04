import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {parse} from "smol-toml";
import {parse as yaml} from "yaml";
import {encode} from "gpt-tokenizer/encoding/o200k_base";
import {credentialRules,redactSensitiveText} from "../../dist/core/redaction/value.js";
import {filteredBody,filterProfile,filterStreams} from "../../dist/reducers/filter-pipeline.js";
import {redactionDigest,redactionRules} from "./policy-rules.mjs";
const binary=process.argv[2],rows=[],failures=[];
// The rules `value.ts` declares now, against the rules this binary was compiled with. A rule added
// or reordered in TypeScript without rebuilding the native engine fails here rather than later.
const declaredDigest=redactionDigest(redactionRules(credentialRules));
const compiled=spawnSync(binary,["policy-digest"],{encoding:"utf8",timeout:30000,windowsHide:true});
if(compiled.status!==0)throw Error("policy-digest failed: "+(compiled.error?.message??compiled.stderr));
const compiledDigest=compiled.stdout.trim();
if(compiledDigest!==declaredDigest)failures.push({case:"policy",criterion:
  "native redaction policy out of date with src/core/redaction/value.ts; rebuild the native engine"});
const counts={filterBodies:0,bpeRtk:0,redaction:0,redactionParity:0,mavenStreams:0,routes:0,additionalBpe:0,protectedStreams:0};
function add(raw,key,extra={}){rows.push({raw,key,...extra});}
const root="references/upstream/snapshots/rtk/src/filters";
for(const f of (await fs.readdir(root)).filter(f=>f.endsWith(".toml")).sort()){
  const profile=f.slice(0,-5);
  for(const [index,c] of parse(await fs.readFile(path.join(root,f),"utf8")).tests[profile].entries()){
    const special={jj:"jj log",mise:"mise run",ollama:"ollama run",nx:"nx", "shopify-theme":"shopify theme pull","spring-boot":"mvn spring-boot:run","ansible-playbook":"ansible-playbook","fail2ban-client":"fail2ban-client","pre-commit":"pre-commit"};
    const [executable,...args]=(special[profile]??profile.replace("-"," ")).split(" ");
    if(filterProfile(executable,args)!==profile)throw Error("Invalid corpus invocation: "+profile);
    const stderr="WARNING SQLSTATE 40001 from stderr\n";
    add(c.input,"rtk/input/"+profile+"/"+index,{profile,expected:c.expected,executable,args,stderr,exit:0});
    add(c.input,"failure/"+profile+"/"+index,{executable,args,stderr,exit:7});
    add(c.expected,"rtk/output/"+profile+"/"+index);
  }
}
for(const [executable,args] of [["make",[]],["docker",["ps"]],["pnpm",["nx","build"]],["gcc",["-c","thing.c"]],["unknown",[]]]){
  add("","route/"+executable,{executable,args});
}
for(const [i,t] of ["plain","AKIAABCDEFGHIJKLMNOP","ghp_"+"q".repeat(36),"token=synth&db=test","postgresql://alice:sample@unit.invalid/db","Bearer aaaabbbbccccddddeeee","-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----","-----BEGIN PRIVATE KEY-----\nabc","réservé","re\u0301serve\u0301","عربي 中文 😀","<|endoftext|>"].entries())add(t,"edge/"+i);
// Shared redaction fixture: the same files are streamed by tests/redaction-pem.test.ts and by
// the Rust pem_tests, so TypeScript and Rust are compared on identical bytes.
// `<name>.expected` is the redacted output both engines must produce. `<name>.expected-ts` records
// the one legitimate difference: the complete-text TypeScript rule needs a matching END marker.
const redactionFixtures="benchmarks/native/fixtures/redaction";
const fixtureNames=(await fs.readdir(redactionFixtures)).filter(f=>f.endsWith(".txt")).sort();
for(const file of fixtureNames){
  const name=file.slice(0,-4),read=f=>fs.readFile(path.join(redactionFixtures,f),"utf8");
  const expectedNative=await read(name+".expected");
  const expectedText=await read(name+".expected-ts").catch(e=>{if(e.code!=="ENOENT")throw e;return expectedNative;});
  add(await read(file),"redaction/"+name,{expectedNative,expectedText});
}
// Independent tokenizer oracle. Exercise ASCII split boundaries and fallback on long pieces.
let seed=903;const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8);
const syllables=["AB","foo","A","5","1234","\r","\n","/","."," ", "\v","\f","\t","\0", "é", "LL", "it\u0027s", "\u0027RE", " !?/", "   ", "]]-"];
for(let i=0;i<1024;i++){let t="";for(let j=0;j<20;j++)t+=syllables[next()%syllables.length];add(t,"split/"+i);}
for(let i=0;i<128;i++)add(String.fromCharCode(i).repeat(5)+" Foo123\n","ascii/"+i);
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
const payload=rows.map(({raw,profile,executable,args,stderr,exit})=>JSON.stringify({raw,profile,executable,args,stderr,exit})).join("\n")+"\n";
const run=spawnSync(binary,["parity"],{encoding:"utf8",input:payload,maxBuffer:16*1024*1024,timeout:120000});
if(run.status!==0)throw Error(run.error?.message??run.stderr);
const results=run.stdout.trimEnd().split("\n").map(line=>JSON.parse(line));
if(results.length!==rows.length)throw Error("Incomplete parity run");
for(const [i,c] of rows.entries()){
  const result=results[i],check=(name,ok)=>{if(ok)counts[name]++;else failures.push({case:c.key,criterion:name});};
  check(c.key.startsWith("rtk/")?"bpeRtk":"additionalBpe",result.tokens===encode(c.raw,{disallowedSpecial:new Set()}).length);
  if(c.profile)check("filterBodies",result.body.trimEnd()===c.expected.trimEnd()&&result.body.trimEnd()===filteredBody(c.raw,c.profile).trimEnd());
  if(c.executable)check("routes",result.route===(filterProfile(c.executable,c.args)??null));
  if(c.stderr){const profile=filterProfile(c.executable,c.args),wanted=filterStreams(redactSensitiveText(c.raw),redactSensitiveText(c.stderr),profile,c.exit===0);
    check("protectedStreams",result.streams?.[0]===wanted.stdout&&result.streams?.[1]===wanted.stderr);}
  // The recorded expectation of the shared fixture wins, so the Rust state machine for an
  // interrupted key is stated rather than re-derived here; everything else uses the TypeScript rule.
  const canonical=c.expectedNative??(c.raw==="-----BEGIN PRIVATE KEY-----\nabc"?"[REDACTED PRIVATE KEY]":redactSensitiveText(c.raw));
  check("redaction",result.redacted===canonical);
  if(c.expectedText!==undefined)check("redactionParity",redactSensitiveText(c.raw)===c.expectedText);
  if(c.key.startsWith("maven/"))check("mavenStreams",result.redacted===canonical);
}
const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-native-no-store-"));
const env={...process.env,MANA_HOME:path.join(temp,"absent"),GIT_CEILING_DIRECTORIES:path.dirname(temp),LC_ALL:"C"};
const direct=spawnSync("git",["status"],{cwd:temp,env,encoding:"utf8"});
if(direct.error || !direct.status || !direct.stderr.includes("not a git repository"))throw Error("Invalid non-repository Git control: "+direct.stderr);
const denied=spawnSync(binary,["capture","memory","git","status"],{cwd:temp,env,encoding:"utf8"});
if(denied.status!==direct.status||denied.stderr!==direct.stderr||await fs.stat(env.MANA_HOME).catch(()=>null))failures.push({case:"memory",criterion:"preserve failing Git exit/stderr; create no proof"});
const streamCases=[
  ["é中".repeat(150000),"é中".repeat(150000)],
  ["token="+"x".repeat(800000)+"&next=ok\nSQLSTATE 42P01\n","token=[REDACTED]&next=ok\nSQLSTATE 42P01\n"],
  ["p\n-----BEGIN PRIVATE KEY-----\n"+"q".repeat(780000)+"\n-----END PRIVATE KEY-----\nz","p\n[REDACTED PRIVATE KEY]\nz"],
  ["Bearer\n"+" ".repeat(160000)+"a".repeat(40)+"\nSQLSTATE 40001","Bearer\n"+" ".repeat(160000)+"[REDACTED]\nSQLSTATE 40001"]
 ];
for(const [i,[input,expected]] of streamCases.entries()){
 const p=spawnSync(binary,["redact-stream"],{input,encoding:"utf8",maxBuffer:4*1024*1024,timeout:15000});
 if(p.status!==0||p.stdout!==expected)failures.push({case:"stream-"+i,criterion:"bounded redaction, exact text"});
}
const utf8=Buffer.from("A\ue000\ue100\ue0ff😀");
const invalid=Buffer.from([0xff,0x80,0xe2,0x82]);
const octets=Buffer.concat([utf8,invalid,Buffer.from(" token=hidden-"),invalid,Buffer.from(" &end "),utf8,invalid]);
const redactedOctets=Buffer.concat([utf8,invalid,Buffer.from(" token=[REDACTED] &end "),utf8,invalid]);
const probe=spawnSync(binary,["redact-stream"],{input:octets});
if(probe.status!==0||!redactedOctets.equals(probe.stdout))failures.push({case:"mixed-octets",criterion:"invalid bytes and literal marker characters survive outside secrets"});
console.log(JSON.stringify({mixedOctets:probe.status===0&&redactedOctets.equals(probe.stdout),streamCases:streamCases.length,redactionPolicyDigest:compiledDigest,redactionPolicyCurrent:compiledDigest===declaredDigest,scope:"Independent golden bodies, exact ordinary o200k, synthetic redaction, routing and memory fallback. Maven compares redacted original streams only. Structured XML/status parity is checked separately by maven-parity.ts.",corpusSha256:createHash("sha256").update(payload).digest("hex"),counts,maven,failures},null,2));
if(failures.length)process.exitCode=1;
