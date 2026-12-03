import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {parse} from "smol-toml";
import {filteredBody,filterStdout} from "../dist/reducers/filter-pipeline.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const dir="references/upstream/snapshots/rtk/src/filters";
const cache=await fs.mkdtemp(path.resolve(".tmp-dist","rtk-parity-"));
const binary=path.resolve(process.argv[2]);
const env={...process.env,CLAUDE_CONFIG_DIR:cache,RTK_DB_PATH:path.join(cache,"history.db"),RTK_RECALL_DB:path.join(cache,"recall.db")};
function native(args){const r=spawnSync(binary,args,{encoding:"utf8",env,cwd:cache,windowsHide:true,timeout:30000});
  if(r.status!==0)throw Error("RTK comparison unavailable: "+args[0]);return r.stdout+r.stderr;}
const cpuStart=process.cpuUsage();
const rows=[],version=native(["--version"]).trim();
for(const file of (await fs.readdir(dir)).filter(n=>n.endsWith(".toml")).sort()){
  const name=file.slice(0,-5),cases=parse(await fs.readFile(path.join(dir,file),"utf8")).tests[name];
  const start=performance.now(),nativeResult=native(["verify","--filter",name]);
  const nativeWallMs=performance.now()-start,counts=/(\d+)\/(\d+) tests passed/.exec(nativeResult);
  let exact=0,protectedExact=0,inputTokens=0,referenceTokens=0,manaTokens=0,manaBodyMs=0;
  for(const t of cases){
    const t0=performance.now(),body=filteredBody(t.input,name),protectedBody=filterStdout(t.input,name);
    manaBodyMs+=performance.now()-t0;
    const golden=t.expected.trimEnd();
    if(body.trimEnd()===golden)exact++;
    if(protectedBody.trimEnd()===golden)protectedExact++;
    inputTokens+=await countTokens(t.input);referenceTokens+=await countTokens(golden);manaTokens+=await countTokens(protectedBody.trimEnd());
  }
  rows.push({name,cases:cases.length,exact,protectedExact,nativePassed:counts?Number(counts[1]):null,nativeTotal:counts?Number(counts[2]):null,
    inputTokens,referenceTokens,manaTokens,manaBodyMs,nativeVerifyWallMs:nativeWallMs});
}
const manifest=JSON.parse(await fs.readFile("references/upstream/snapshots/rtk/.mana-import-manifest.json","utf8"));
console.log(JSON.stringify({referenceCommit:manifest.commit,version,scope:"Pinned TOML expected bodies; protected Mana output; per-filter installed RTK verify in an empty config. Native timing includes startup, Mana body timing is in-process; neither includes child-command latency.",
  rows,harnessCpuMicroseconds:process.cpuUsage(cpuStart),processPeakRssBytes:process.resourceUsage().maxRSS*1024},null,2));
if(rows.some(r=>r.exact!==r.cases))process.exitCode=1;
