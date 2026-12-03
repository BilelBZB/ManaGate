import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
if(process.argv[2]==="worker"){
  const row={nodeBootstrap:performance.nodeTiming.bootstrapComplete};
  let t=performance.now();
  const {profiles}=await import("../dist/reducers/filter-data.js");row.specsImport=performance.now()-t;
  t=performance.now();const {compileFilter,filterProfile}=await import("../dist/reducers/filter-pipeline.js");row.pipelineImport=performance.now()-t;
  t=performance.now();const {commandRoute}=await import("../dist/core/execution/registry.js");row.registryImport=performance.now()-t;
  t=performance.now();commandRoute({executable:"git",args:["status"],cwd:"."});row.gitClassification=performance.now()-t;
  t=performance.now();const selected=filterProfile("make",[]);row.singleRoute=performance.now()-t;
  t=performance.now();compileFilter(profiles[selected]);row.singleCompile=performance.now()-t;
  t=performance.now();for(const spec of Object.values(profiles))compileFilter(spec);row.eagerRegexCompile=performance.now()-t;
  row.profiles=Object.keys(profiles).length;
  console.log(JSON.stringify(row));
}else{
  const rows=[];
  for(let n=0;n<20;n++){
    const start=performance.now();const p=spawnSync(process.execPath,[fileURLToPath(import.meta.url),"worker"],{encoding:"utf8"});
    if(p.status!==0)throw Error(p.stderr);rows.push({...JSON.parse(p.stdout),wholeWorker:performance.now()-start});
  }
  const stages={};
  for(const name of Object.keys(rows[0]).filter(k=>k!=="profiles")){
    const samples=rows.map(r=>r[name]).toSorted((a,b)=>a-b);
    stages[name]={p50:samples[9],p95:samples[18]};
  }
  console.log(JSON.stringify({os:process.platform,node:process.version,n:rows.length,profiles:rows[0].profiles,scope:"Independent cold workers; eager cost is an explicit counterfactual. Git does not compile TOML regexes.",stages,rows},null,2));
}
