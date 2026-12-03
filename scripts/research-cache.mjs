import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync,existsSync} from "node:fs";
import path from "node:path";
const repos = {
  "headroomlabs-ai/headroom": /(?:compressors\/|transforms\/|test_.*(?:compress|cache))/i,
  "ojuschugh1/sqz": /(?:compress|dedup|reduc|filter|benchmark)/i,
  "Open330/context-compress": /(?:compress|context|budget|compact)/i,
  "OpenHands/software-agent-sdk": /(?:condenser|condensation)/i,
  "mksglu/context-mode": /(?:search|fts|store|bm25)/i,
  "atlassian-labs/mcp-compressor": /(?:compress|schema|tool)/i,
  "oraios/serena": /(?:symbol|language_server)/i,
  "Aider-AI/aider": /(?:repomap|ranked_tags)/i,
  "toon-format/toon": /(?:encode|decode|tabular)/i,
  "microsoft/LLMLingua": /(?:prompt_compressor|test_compress)/i,
  "ehk2509/ai-coding-context-optimizer": /(?:context|compress|optim)/i,
  "greyok00/slimtoken": /(?:compress|token|filter|optim)/i,
};
const required = {
  "headroomlabs-ai/headroom":["LICENSE","NOTICE"],
  "mksglu/context-mode":["src/core/store/fts.ts"],
  "toon-format/toon":["packages/toon/src/encode/tabular.ts","packages/toon/src/encode/normalize.ts"],
  "greyok00/slimtoken":["src/slimtoken/tool_result_compress.py","src/slimtoken/context_prune.py","src/slimtoken/token_budget.py"],
  "ojuschugh1/sqz":["sqz_engine/src/json_projection.rs","sqz_engine/src/cascade_compressor.rs","sqz/tests/quality_bench.rs"],
  "OpenHands/software-agent-sdk":["openhands-sdk/openhands/sdk/context/condenser/pipeline_condenser.py","tests/sdk/context/condenser/test_rolling_condenser.py"],
};
const manifestPath="references/upstream/research.lock.json";
const manifest=existsSync(manifestPath)?JSON.parse(readFileSync(manifestPath,"utf8")):{schema:1,repositories:{}};
const api=(endpoint)=>JSON.parse(execFileSync("gh",["api",endpoint],{maxBuffer:32*1024*1024,encoding:"utf8"}));
const verifyOnly=process.argv.includes("--verify");
if (verifyOnly) {
  for (const repo of Object.keys(repos)) {
    const locked=manifest.repositories[repo];
    if (!locked || !/^[0-9a-f]{40}$/.test(locked.revision)) throw Error("Missing revision "+repo);
    const root=path.resolve(".mana-upstream-cache","research",repo,locked.revision);
    for(const file of locked.files){
      const target=path.resolve(root,file.path);
      if(!target.startsWith(root+path.sep))throw Error("Invalid locked path");
      const bytes=readFileSync(target);
      const digest=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
      if(bytes.length!==file.size||digest!==file.sha)throw Error("Modified source: "+file.path);
    }
    console.log(repo,locked.revision,locked.files.length);
  }
  process.exit(0);
}
let failures=0;
for(const [repo,pattern] of Object.entries(repos)){
  try {
    const locked=manifest.repositories[repo];
    const commit=locked?.revision??api("repos/"+repo+"/commits/HEAD").sha;
    const cache=path.resolve(".mana-upstream-cache","research",repo,commit);
    mkdirSync(cache,{recursive:true});
    let blobs=locked?.files;
    const extra=required[repo]??[];
    if(!blobs || extra.some(wanted=>!blobs.some(b=>b.path===wanted))){
      const tree=api("repos/"+repo+"/git/trees/"+commit+"?recursive=1");
      if(tree.truncated)throw Error("truncated source tree");
      const source=tree.tree.filter(e=>e.type==="blob" && e.size<192*1024 && /\.(?:rs|py|ts|go|js|mjs)$/.test(e.path) && !/(?:node_modules|vendor|dist|fixtures)\//i.test(e.path));
      const relevant=source.filter(e=>pattern.test(e.path));
      const matches=relevant.length?relevant:source;
      const isTest=e=>/(?:^|[/. _-])tests?(?:[/._-]|$)|spec\./i.test(e.path);
      const scored=matches.sort((a,b)=>a.path.split("/").length-b.path.split("/").length||a.path.localeCompare(b.path,"en"));
      blobs=[...scored.filter(e=>!isTest(e)).slice(0,3),...scored.filter(isTest).slice(0,2)].map(({path,sha,size})=>({path,sha,size}));
      for(const wanted of extra){const e=tree.tree.find(x=>x.path===wanted && x.type==="blob"); if(!e)throw Error("missing "+wanted); if(!blobs.some(b=>b.path===wanted))blobs.push({path:e.path,sha:e.sha,size:e.size});}
      if(!blobs.length)throw Error("no implementation matched");
    }
    for(const file of blobs){
      const target=path.resolve(cache,file.path);
      if(!target.startsWith(cache+path.sep))throw Error("invalid path");
      const bytes=existsSync(target)?readFileSync(target):Buffer.from(api("repos/"+repo+"/git/blobs/"+file.sha).content,"base64");
      const digest=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
      if(digest!==file.sha||bytes.length!==file.size)throw Error("blob verification failed: "+file.path);
      mkdirSync(path.dirname(target),{recursive:true});
      if(!existsSync(target))writeFileSync(target,bytes);
    }
    manifest.repositories[repo]={revision:commit,files:blobs};
    writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+"\n");
    console.log(repo,commit,blobs.length);
  }catch(error){failures++;console.error(repo,String(error.message).split("\n")[0]);}
}
process.exitCode=failures?1:0;
