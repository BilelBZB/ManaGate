/** Offline paired code-navigation benchmark. The oracle scores the delivered source after ranking. */
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import {indexWorkspace,workspaceGraph} from "../dist/core/graph/index.js";
import {repoMap} from "../dist/core/graph/map.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const oracle=JSON.parse(await fs.readFile(new URL("./fixtures/java-orientation.json",import.meta.url)));
const [arms,split,stock,clinic,destination]=process.argv.slice(2);
if(!/^[ABCD]+$/.test(arms)||!["all","tune","control"].includes(split)||!destination)throw Error("Expected arm letters, split, stock, petclinic and local output directory");
const root=path.resolve(destination);
await fs.mkdir(root,{recursive:true});
const run=await fs.mkdtemp(path.join(root,"graph-"));
const rows=[],indices=[];
const sha=b=>createHash("sha256").update(b).digest("hex");
const tokens=countTokens;
const compare=(a,b)=>a<b?-1:a>b?1:0;
const terms=query=>[...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter(t=>t.length>=3&&!/^(?:and|the|its|should|when|that|find|with|for|before|from|than|which)$/.test(t)))];
function rankSearch(cwd,query,files){
  const words=terms(query),args=["--no-config","--ignore-case","--count-matches","--no-heading","--with-filename","--color","never","--path-separator","/","-e",words.join("|"),"--",...files];
  const r=spawnSync("rg",args,{cwd,encoding:"utf8",maxBuffer:8<<20});
  if(r.error||![0,1].includes(r.status))throw r.error??Error(r.stderr);
  return r.stdout.trimEnd().split(/\r?\n/).flatMap(line=>{
    const m=/^(.*):(\d+)$/.exec(line);if(!m)return [];
    return [{file:m[1],matches:Number(m[2]),pathTerms:words.filter(w=>m[1].toLowerCase().includes(w)).length}];
  }).sort((a,b)=>b.pathTerms-a.pathTerms||b.matches-a.matches||compare(a.file,b.file)).map(r=>r.file);
}
async function study(cwd,cohort){
  cwd=await fs.realpath(cwd);
  const old=Object.fromEntries(["GIT_CONFIG_COUNT","GIT_CONFIG_KEY_0","GIT_CONFIG_VALUE_0"].map(k=>[k,process.env[k]]));
  Object.assign(process.env,{GIT_CONFIG_COUNT:"1",GIT_CONFIG_KEY_0:"safe.directory",GIT_CONFIG_VALUE_0:cwd.replaceAll("\\","/")});
  try{
    const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"}).trimEnd();
    const rev=git("rev-parse","HEAD");
    if(cohort==="control"){
      assert.equal(rev,oracle.petclinic);
      assert.equal(git("status","--porcelain"),"");
    }else{
      // prepare-stock writes a deterministic Git tree. Verify both seed and overlay against tracked fixtures.
      const seed=new URL("./tasks/stock/",import.meta.url),overlay=new URL("./tasks/graph-java-overlay/",import.meta.url);
      for(const file of git("ls-files","-z","--cached","--others","--exclude-standard").split("\0").filter(Boolean)){
        const url=file.includes("/holds/")?overlay:seed;
        const expected=await fs.readFile(new URL(file,url));
        assert.deepEqual(await fs.readFile(path.join(cwd,file)),expected,file);
      }
    }
    const files=git("ls-files","-z","--cached","--others","--exclude-standard").split("\0").filter(f=>/\.(?:java|ts|sql)$/.test(f)).sort(compare);
    const sources=new Map();
    for(const f of files)sources.set(f,(await fs.readFile(path.join(cwd,f),"utf8")).replaceAll("\r\n","\n").split("\n"));
    const home=path.join(run,cohort);let start=performance.now();
    const initial=await indexWorkspace(cwd,home),initialMs=performance.now()-start;
    start=performance.now();const warm=await indexWorkspace(cwd,home),warmMs=performance.now()-start;
    const graph=await workspaceGraph(cwd,home);
    const entries=await fs.readdir(path.join(home,"graphs"));
    const bytes=(await fs.stat(path.join(home,"graphs",entries[0],"index.json"))).size;
    const edges={};for(const e of graph.edges){const key=e.relation+"/"+(e.status??e.confidence);edges[key]=(edges[key]??0)+1;}
    const names=new Map(graph.nodes.map(n=>[n.id,n.java?.qualified??n.label]));
    const annotations=oracle.relations.filter(([split])=>split===cohort).map(([,relation,source,target])=>{
      const predicted=graph.edges.filter(e=>e.relation===relation&&names.get(e.source)===source);
      return {relation,source,target,hit:predicted.some(e=>names.get(e.target)===target),predictions:predicted.map(e=>({target:names.get(e.target),status:e.status}))};
    });
    indices.push({cohort,rev,annotations,sourceDigest:sha(JSON.stringify([...sources])),initial,warm,initialMs,warmMs,bytes,edges});
    for(const mission of oracle.missions.filter(m=>m.split===cohort)){
      const expected=mission.requirements.map(r=>{
        const lines=sources.get(r.file);assert.ok(lines,r.file);
        const locate=fragment=>{const hits=lines.flatMap((l,i)=>l.includes(fragment)?[i+1]:[]);assert.ok(hits.length,`Missing frozen fact ${mission.id} ${fragment}`);return hits;};
        return {file:r.file,symbol:r.symbol,definition:locate(r.definition),facts:r.facts.map(locate)};
      });
      for(const arm of arms)for(const budget of oracle.budgets){
        const began=performance.now(),query=mission.query,shown=new Map();
        const add=(file,start,end)=>{let ranges=shown.get(file);if(!ranges)shown.set(file,ranges=[]);ranges.push([start,end]);};
        const has=(file,positions)=>positions.some(n=>shown.get(file)?.some(([a,b])=>a<=n&&n<=b));
        const score=()=>({files:expected.filter(r=>shown.has(r.file)).length,symbols:expected.filter(r=>has(r.file,r.definition)).length,
          facts:expected.reduce((n,r)=>n+r.facts.filter(p=>has(r.file,p)).length,0)});
        const need={files:expected.length,symbols:expected.length,facts:expected.reduce((n,r)=>n+r.facts.length,0)};
        let ranked=[],navigation="",request=await tokens("mana graph "+(arm==="D"?"select":"map")+" "+query),passageTokens=0;
        if(arm==="A"){
          request=await tokens("rg -i --count-matches "+terms(query).join("|"));
          ranked=rankSearch(cwd,query,files);
          for(const f of ranked){const next=navigation+JSON.stringify(f)+"\n";if(await tokens(next)>256)break;navigation=next;}
          ranked=navigation.trimEnd().split("\n").filter(Boolean).map(JSON.parse);
        }else if(arm==="D"){
          const {selectCode}=await import("../dist/core/graph/selection.js");
          const selection=await selectCode(cwd,query,budget-request,home);
          navigation=selection.text;ranked=selection.files;
          for(const p of selection.passages)add(p.file,p.start,p.end);
          passageTokens=await tokens(navigation);
        }else{
          navigation=await repoMap(graph,query,256,arm==="C");
          ranked=navigation.trimEnd().split("\n").filter(Boolean).map(l=>JSON.parse(/^("(?:[^"\\]|\\.)*")/.exec(l)[1]));
        }
        let total=request+await tokens(navigation),readCost=0,readRequests=0,reads=0;
        const complete=()=>{const v=score();return v.symbols===need.symbols&&v.facts===need.facts;};
        for(const file of ranked){
          if(complete())break;
          const lines=sources.get(file);if(!lines)continue;
          const response=await tokens(file+"\n"+lines.join("\n")),req=await tokens("read "+file);
          if(total+response+req>budget)continue;
          total+=response+req;readCost+=response;readRequests+=req;reads++;add(file,1,lines.length);
        }
        const extra=expected.filter(r=>!has(r.file,r.definition)||r.facts.some(p=>!has(r.file,p)));
        let supplemental=0;for(const f of new Set(extra.map(r=>r.file)))supplemental+=await tokens("read "+f)+await tokens(f+"\n"+sources.get(f).join("\n"));
        assert.ok(total<=budget);
        rows.push({cohort,id:mission.id,arm,budget,need,got:score(),queryTokens:request,mapOrPlanTokens:total-request-readCost-readRequests,passagePlanTokens:passageTokens,
          readRequests,readCost,reads,schemaTokens:0,recallTokens:0,total,supplemental,ms:performance.now()-began});
      }
    }
  }finally{for(const [k,v]of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;}
}
if(split!=="control")await study(stock,"tune");
if(split!=="tune")await study(clinic,"control");
await fs.writeFile(path.join(run,"report.json"),JSON.stringify({version:1,oracle:sha(JSON.stringify(oracle)),indices,rows,peakRssKiB:process.resourceUsage().maxRSS},null,2));
console.log(run);
