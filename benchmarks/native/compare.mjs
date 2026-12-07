import fs from "node:fs/promises";
import {existsSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {createHash} from "node:crypto";
import {encode} from "gpt-tokenizer/encoding/o200k_base";
import {compactGitStatus} from "../../dist/reducers/git-status.js";
import {compactDiff} from "../../dist/reducers/git-explore.js";
import {filterStdout} from "../../dist/reducers/filter-pipeline.js";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";

const [first,second]=process.argv.slice(2);
if(!first||!second)throw Error("Supply both experimental binaries");
const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-bpe-"));
const cases=[];
function add(raw,reducer,eligible=true){
  raw=redactSensitiveText(raw);
  cases.push({raw,candidate:reducer(raw)??raw,eligible});
}
for(const [name,reducer] of [["git-status-inventory",compactGitStatus],["git-diff-billing",compactDiff],["make-errors",s=>filterStdout(s,"make")]]){
  add(await fs.readFile("benchmarks/fixtures/"+name+"/raw.stdout","utf8"),reducer);
}
for(const s of ["","<|endoftext|>","réservé","re\u0301serve\u0301"," \n \r\n","\0name\t文件 😀 العربية","𐐷𐐷","a".repeat(8192),"token=example-only "+(" WARN ".repeat(150))]){
  add(s,x=>x.slice(0,20));
}
add("SQLSTATE 23505 failed\n",()=>"OK",false);
const packet=JSON.stringify(cases)+"\n";
const reference=cases.map(({raw,candidate,eligible})=>{
  const count=s=>encode(s,{disallowedSpecial:new Set()}).length;
  return [count(raw),count(candidate),eligible&&count(candidate)<count(raw)];
});
const arms={ts:[process.execPath,"benchmarks/native/replay.mjs"],tiktoken:[first],prebuilt:[second],hybridFallback:[second,"typescript"]};
const rows=[];
// GNU time gives child CPU and peak RSS on Linux. Elsewhere (Windows, macOS without GNU time) the
// parity check and latencies still run; CPU and RSS are reported as null rather than guessed.
const gnuTime=process.platform!=="win32"&&existsSync("/usr/bin/time");
async function run(arm,warm){
  const timeFile=path.join(dir,"resources-"+rows.length);
  const started=performance.now();
  const [exe,...args]=gnuTime?["/usr/bin/time","-o",timeFile,"-f","%U %S %M","--",...arms[arm]]:arms[arm];
  const child=spawn(exe,args,{stdio:["pipe","pipe","inherit"],env:{...process.env,MANA_CONTEXT_MODE:"minimal"},windowsHide:true});
  const done=new Promise((resolve,reject)=>{child.on("error",reject);child.on("close",code=>code===0?resolve():reject(Error("exit "+code)));});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const latencies=[],mismatches=new Set();
  for(let i=0;i<=(warm?25:0);i++){
    const start=i===0?started:performance.now();
    child.stdin.write(packet);
    const line=await lines.next();
    if(line.done)throw Error("Missing selector response");
    const measured=performance.now()-start;
    if(!warm||i>0)latencies.push(measured);
    const result=JSON.parse(line.value);
    if(result.length!==reference.length)throw Error("Missing cases");
    for(let j=0;j<reference.length;j++)if(JSON.stringify(result[j])!==JSON.stringify(reference[j]))mismatches.add(j);
  }
  child.stdin.end();await done;
  const [user,system,rss]=gnuTime?(await fs.readFile(timeFile,"utf8")).trim().split(" ").map(Number):[null,null,null];
  rows.push({arm,warm,latencies,cpuMs:gnuTime?(user+system)*1000:null,peakRssKiB:rss,mismatches:[...mismatches]});
}
const names=Object.keys(arms);
for(let i=0;i<12;i++){
  for(let j=0;j<names.length;j++)await run(names[(i+j)%names.length],false);
}
for(const arm of names)await run(arm,true);
const q=(xs,f)=>xs.some(x=>x===null)?null:xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*f)-1];
const summary={};
for(const arm of names)for(const warm of [false,true]){
  const bucket=rows.filter(r=>r.arm===arm&&r.warm===warm),ms=bucket.flatMap(r=>r.latencies);
  summary[arm+(warm?".warm":".cold")]={n:ms.length,p50Ms:q(ms,.5),p95Ms:q(ms,.95),processCpuMs:q(bucket.map(r=>r.cpuMs),.5),peakRssKiB:q(bucket.map(r=>r.peakRssKiB),.5),mismatches:[...new Set(bucket.flatMap(r=>r.mismatches))]};
}
console.log(JSON.stringify({os:os.release(),arch:os.arch(),node:process.version,scope:"Component replay after redaction, capture and integrity eligibility. Warm process CPU includes startup and 26 packets. Linux time CPU resolution 10 ms. RSS is process high-water, not summed across children."+(gnuTime?"":" GNU time unavailable on this host: processCpuMs and peakRssKiB are null; parity and latency are unaffected."),resourceProbe:gnuTime?"gnu-time":"none",cases:cases.length,corpusSha256:createHash("sha256").update(packet).digest("hex"),reference,bytes:{tiktoken:(await fs.stat(first)).size,prebuilt:(await fs.stat(second)).size},summary,rows},null,2));
if(Object.values(summary).some(group=>group.mismatches.length>0))process.exitCode=1;
