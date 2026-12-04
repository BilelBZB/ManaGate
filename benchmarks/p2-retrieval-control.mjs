/** Independent source-scoped control. Extra RAW read charged once per miss, queries and answers counted separately. */
import fs from "node:fs/promises";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {ResultStore} from "../dist/core/storage/store.js";
import {searchEvidence} from "../dist/core/retrieval/search.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const {retrieval}=JSON.parse(await fs.readFile(new URL("./fixtures/p2-control.json",import.meta.url)));
const home=await fs.mkdtemp(path.resolve(".tmp-dist/p2-retrieval-")),store=new ResultStore(home),session="CONTROL";
const docs=new Map();
for(const [i,[name,lines]] of retrieval.documents.entries()){
  const id=i.toString(16).padStart(8,"0"),raw=lines.join("\n"),p=await store.create(session,id);
  await fs.writeFile(p.stdout,raw);await fs.writeFile(p.stderr,"");
  await fs.writeFile(p.metadata,JSON.stringify({id,sessionId:session,finishedAt:"2026-01-01T00:00:00Z"}));
  docs.set(name,{id,raw});
}
const results={};
for(const mode of ["line","passage","auto","hybrid","full"]){
  const t={queries:0,responses:0,r5:0,r10:0,mrr:0,recalls:0,recallTokens:0,ms:[]};
  for(const [name,q,expected] of retrieval.queries){
    const {id,raw}=docs.get(name),start=performance.now();
    const out=mode==="full"?raw:await searchEvidence(store,session,id,q,10,"internal",mode);
    t.ms.push(performance.now()-start);
    const rank=typeof out==="string"?(out.includes(expected)?1:0):out.hits.findIndex(h=>h.excerpt.replace(/\[([^\][\n]+)\]/g,"$1").includes(expected))+1;
    t.r5+=Number(rank>0&&rank<=5);t.r10+=Number(rank>0);t.mrr+=rank?1/rank:0;
    t.queries+=await countTokens(mode==="full"?"read "+id:"search "+id+" "+q);
    t.responses+=await countTokens(typeof out==="string"?out:JSON.stringify(out));
    if(!rank){t.recalls++;t.recallTokens+=await countTokens("read "+id)+await countTokens(raw);}
  }
  t.ms.sort((a,b)=>a-b);results[mode]={...t,ms:undefined,p50:t.ms[4],p95:t.ms[9],mrr:t.mrr/retrieval.queries.length};
}
console.log(JSON.stringify({n:retrieval.queries.length,results,peakRssKiB:process.resourceUsage().maxRSS}));
