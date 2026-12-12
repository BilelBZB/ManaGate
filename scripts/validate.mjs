import fs from "node:fs";
import {sha,shaFile,fingerprint,requirements,snapshot,reuseReader} from "./validation-evidence.mjs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {performance} from "node:perf_hooks";
import spawn from "cross-spawn";
import {localEnvironment,compilationSpace} from "./local-validation-env.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
process.chdir(root);
const [profile="fast",...options]=process.argv.slice(2);
const groups={
  fast:["sources","typescript","rust","rust-tests"],
  full:["sources","typescript","unit","fixtures","rust","rust-tests","parity","maven","processes","proofs","explore"],
  benchmark:["typescript","rust","compare"],
  // `package` assembles the hybrid alpha (alpha-package.mjs); `native-package` the native-only
  // package (scripts/package-native.mjs --smoke) from the same release binary, no rebuild.
  release:["full","package","native-package"],
  typescript:["typescript"],rust:["typescript","rust"],unit:["typescript","unit"],fixtures:["fixtures"],
  integration:["typescript","rust","maven","processes","proofs","explore"],security:["typescript","unit","rust","parity","proofs"],
  retention:["typescript","rust","proofs","processes"],processes:["typescript","rust","processes"],
  maven:["typescript","rust","maven"],tui:["typescript","rust","rust-tests"],
  research:["typescript","research"],tokenizers:["typescript","rust","tokenizers"]
};
// Options:
//  --samples=2..50   benchmark only;
//  --debug-only      full or processes only (debug build, release-only steps listed as skipped);
//  --keep-going      record a failed step and run the independent steps; the receipt stays failed;
//  --windows-f32786d-10gb  Windows qualification only, stop before compiling below 10 decimal GB.
//  --reuse=<runId>   skip check steps that passed in that receipt when everything they depend on
//                    is identical: HEAD on clean trees, platform and architecture (a Linux receipt
//                    never stands in for Windows), Node, rustc and cargo, the lockfiles, the
//                    binaries the step ran against, its normalized command line, and the receipt's
//                    own integrity (report.sha256 and the step log digest). Builds, compilations
//                    and packages always run again.
const keepGoing=options.includes("--keep-going");
const reuseFrom=options.find(o=>o.startsWith("--reuse="))?.slice(8);
// Bilel's Windows qualification exception replaces only the 25 GiB compilation floor.
const diskFlag="--windows-f32786d-10gb";
const diskException=options.includes(diskFlag);
const rest=options.filter(o=>o!=="--keep-going"&&!o.startsWith("--reuse=")&&o!==diskFlag);
const debugOnly=["full","processes"].includes(profile) && rest.length===1 && rest[0]==="--debug-only";
if(profile==="--help"){console.log("node scripts/validate.mjs <"+Object.keys(groups).join("|")+"> [--samples=2..50 for benchmark] [--debug-only for full or processes] [--keep-going] [--reuse=<runId>]");process.exit(0);}
if(!Object.hasOwn(groups,profile) || rest.length>1 || reuseFrom==="" || !debugOnly && rest.some(s=>profile!=="benchmark"||!/^--samples=(?:[2-9]|[1-4]\d|50)$/.test(s)))throw Error("Unknown profile or option. See --help.");
if(process.env.GITHUB_ACTIONS==="true")throw Error("Mana Gate validation requires a local host");
const require=createRequire(import.meta.url);
const git=(...args)=>{const r=spawn.sync("git",["-c","safe.directory="+path.resolve(root).replaceAll("\\","/"),...args],{encoding:"utf8"});if(r.status!==0)throw Error(r.stderr||"Git failed");return r.stdout.trim();};
const head=git("rev-parse","HEAD"),dirty=()=>Boolean(git("status","--porcelain"));
if(profile==="release"&&dirty())throw Error("A release requires a clean committed source tree");
const source="f32786d86027afecd8cfff9d968bdac210189f5b";
if(diskException){
  if(process.platform!=="win32" || debugOnly || !["fast","full","release"].includes(profile) || dirty()
    || git("diff","--name-only",source,head,"--",".",":(exclude)scripts/validate.mjs",
      ":(exclude)docs/r2c/CORRECTIONS_WINDOWS_FINAL.md",":(exclude)docs/r2c/CONTROLES_PREALABLES_WINDOWS_f32786d.md"))
    throw Error(diskFlag+" requires the clean Windows f32786d qualification tree");
}
const minimumBytes=diskException?10_000_000_000:(debugOnly?10:25)*1024**3;
const minimumGiB=minimumBytes/1024**3;
const runId=new Date().toISOString().replaceAll(":","-")+"-"+process.pid;
const scratch=path.join(root,".tmp-dist","local-validation"), home=path.join(root,".mana-validation");
fs.mkdirSync(scratch,{recursive:true});fs.mkdirSync(home,{recursive:true});
const lock=path.join(scratch,"active.lock");
fs.writeFileSync(lock,JSON.stringify({pid:process.pid,runId,head}),{flag:"wx"});
const output=path.join(home,runId),work=path.join(scratch,runId);
const free=p=>{const s=fs.statfsSync(p);return s.bsize*s.bavail;};
try {
  fs.mkdirSync(output);fs.mkdirSync(work);
  const env=localEnvironment(root,work,!debugOnly);
  const samples=Number(rest[0]?.split("=")[1]??10);
  const selected=debugOnly&&profile==="full"?["sources","typescript","unit","fixtures","rust","rust-tests"]:groups[profile];
  const nativeArgs=["--manifest-path","native/Cargo.toml","--offline","--locked",...(debugOnly?[]:["--release"]),"--no-default-features","--features","prebuilt"];
  const suffix=process.platform==="win32"?".exe":"", buildProfile=debugOnly?"debug":"release";
  const target=path.join(env.CARGO_TARGET_DIR,...(env.CARGO_BUILD_TARGET?[env.CARGO_BUILD_TARGET]:[]),buildProfile);
  const pinned=path.join(output,"bin"), bin=path.join(pinned,"mana"+suffix), lab=path.join(pinned,"mana-representation-lab"+suffix);
  const probe=path.join(pinned,"examples","l8_storage_v2_probe"+suffix),alternate=path.join(pinned,"tiktoken"+suffix);
  const targets={
    "rust-build":[["mana",path.join(target,"mana"+suffix),bin],["mana-representation-lab",path.join(target,"mana-representation-lab"+suffix),lab]],
    "l8-storage-v2-probe":[["l8_storage_v2_probe",path.join(target,"examples","l8_storage_v2_probe"+suffix),probe]],
    "alternate-build":[["mana-representation-lab",path.join(target,"mana-representation-lab"+suffix),alternate]],
  };
  const report={profile:debugOnly?profile+"-debug-only":profile,skipped:debugOnly?groups.full.filter(step=>!selected.includes(step)):[],runId,head,dirty:dirty(),os:process.platform,arch:process.arch,node:process.version,
    root:path.resolve(root),scratch:work,cargoTarget:env.CARGO_TARGET_DIR,freeBefore:free(root),steps:[],status:"running",
    keepGoing,reuseFrom:reuseFrom??null,failures:[],startedAt:new Date().toISOString(),
    fingerprint:fingerprint(env,buildProfile,["prebuilt"]),artifacts:{}};
  if(diskException){
    report.diskException={option:diskFlag,source,previousBytes:25*1024**3,minimumBytes};
    console.log("Windows qualification disk exception",report.diskException);
  }
  env.MANA_COMPILATION_LOG=path.join(output,"compilations.jsonl");
  const save=()=>{
    const text=JSON.stringify(report,null,2)+"\n";
    for(const [name,value] of [["report.json",text],["report.sha256",sha(text)+"\n"]]){
      const file=path.join(output,name);
      fs.writeFileSync(file+".tmp",value);
      fs.renameSync(file+".tmp",file);
    }
  };
  console.log("Local report",output);save();
  const previous=reuseReader(home,report);
  const builds=new Set(["typecheck","typescript","test-compile","rust-build","rust-tests","l8-storage-v2-probe","alternate-build","resource-sampler"]);
  const neverReused=new Set([...builds,"token-index","test-tokenizer","native-policy","rust-version","packlist","package","native-package","git-benchmark"]);
  let group, diskStop=false;
  const results=new Map();
  function fail(step,error) {
    step.error=String(error).slice(-4000);
    report.failures.push({label:step.label,error:step.error,status:step.status});
    save();
    console.log(step.status.toUpperCase(),step.label,step.error.slice(-300));
    if(!keepGoing||diskStop)throw Error(step.label+": "+step.error);
  }
  function run(label,cmd,args,file=label+".log"){
    if(targets[label])args=[...args,"--message-format=json-render-diagnostics"];
    const deps=requirements(group,label,args);
    const command=[cmd===process.execPath?"node":cmd,...args].map(a=>String(a).replaceAll(output,"<output>").replaceAll(work,"<work>"));
    const step={label,command,deps,file,exit:null,signal:null,status:"pending"};
    report.steps.push(step);
    results.set(label,step);
    const blocked=deps.filter(d=>results.get(d)?.status!=="passed");
    if(blocked.length){
      step.status="blocked";step.blockedBy=blocked;
      return fail(step,"Prerequisites not passed: "+blocked.join(", "));
    }
    const logfile=path.join(output,file), child={...env};
    const outputs=file.endsWith(".json")?[label+".stderr.log"]:[];
    if(["graph-impact-rules-contract","graph-impact-composite-contract"].includes(label)){
      const dump=label+".jsonl";
      child.MANA_IMPACT_DUMP=path.join(output,dump);
      child.MANA_IMPACT_REPORT_REFUSALS="1";
      outputs.push(dump);
      if(label==="graph-impact-rules-contract")outputs.push(dump+".trace");
    }
    try {
      if(builds.has(label)){
        try{
          step.freeBefore=[...new Set([root,work,env.CARGO_TARGET_DIR])].map(p=>compilationSpace(p,minimumGiB));
        }catch(error){
          diskStop=diskException;
          if(diskStop)throw Error("Compilation stopped (10 GB minimum). Notify Bilel before retrying. "+error.message);
          throw error;
        }
      }
      step.binaries={};
      for(const [name,artifact] of Object.entries(report.artifacts)){
        if(!args.includes(artifact.path)&&!(label==="git-benchmark"&&artifact.path===lab))continue;
        if(shaFile(artifact.path)!==artifact.sha256)throw Error("Snapshot changed: "+name);
        step.binaries[name]=artifact.sha256;
      }
      const identity=sha(JSON.stringify({command,binaries:step.binaries,policy:report.policy,dependencies:deps.map(d=>results.get(d).identity)}));
      step.identity=identity;
      if(reuseFrom&&!neverReused.has(label)){
        const prior=previous.find(reuseFrom,label,identity);
        if(prior){
          for(const item of prior.files)fs.copyFileSync(path.join(prior.dir,item.file),path.join(output,item.file),fs.constants.COPYFILE_EXCL);
          Object.assign(step,{exit:0,status:"passed",ms:0,reused:reuseFrom,chain:prior.chain,
            originalMs:prior.step.originalMs??prior.step.ms,logSha256:prior.step.logSha256,outputs:prior.step.outputs});
          save();console.log("REUSED",label,"from",reuseFrom);return;
        }
      }
      step.status="running";step.startedAt=new Date().toISOString();save();
      const start=performance.now(),fd=fs.openSync(logfile,"wx");
      let err=fd,r;
      try{
        if(outputs.length)err=fs.openSync(path.join(output,outputs[0]),"wx");
        r=spawn.sync(cmd,args,{cwd:root,env:child,stdio:["ignore",fd,err],windowsHide:true});
      }finally{
        fs.closeSync(fd);if(err!==fd)fs.closeSync(err);
        step.ms=Math.round(performance.now()-start);
        step.endedAt=new Date().toISOString();
        step.wallMs=Date.parse(step.endedAt)-Date.parse(step.startedAt);
        step.timingDisturbed=Math.abs(step.ms-step.wallMs)>2000;
      }
      step.exit=r.status;step.signal=r.signal;step.logSha256=shaFile(logfile);
      step.outputs=outputs.filter(f=>fs.existsSync(path.join(output,f))).map(file=>({file,hash:shaFile(path.join(output,file))}));
      if(r.signal||[130,0xc000013a,-1073741510].includes(r.status)){
        step.status="interrupted";step.timingDisturbed=true;
      }
      if(r.error||r.status!==0)throw r.error??Error("exit "+(r.signal??r.status)+" (see "+[file,...outputs].join(", ")+")");
      if(outputs.length!==step.outputs.length)throw Error("Missing expected evidence");
      if(label==="native-policy")report.policy=shaFile(env.MANA_LAB_POLICY);
      if(targets[label]){
        snapshot(logfile,targets[label]);
        for(const [name,,file] of targets[label])report.artifacts[path.basename(file)]={name,path:file,sha256:shaFile(file),producer:label};
      }
      if(label==="rtk-version"&&!/\b0\.49\.0\b/.test(fs.readFileSync(logfile,"utf8")))throw Error("Expected RTK v0.49.0");
      step.status="passed";save();console.log("PASS",label,step.ms+" ms");
    }catch(error){
      if(step.status!=="interrupted")step.status=step.status==="pending"?"blocked":"failed";
      return fail(step,error.message);
    }
  }
  const node=(name,args,file)=>run(name,process.execPath,args,file);
  const suite=(name,script)=>node(name,["benchmarks/native/"+script+".mjs",lab],name+".json");
  const tsc=require.resolve("typescript/bin/tsc");
  const testDir=path.join(root,".tmp-test"),index="core/metrics/o200k-ranks.bin";
  let compiledTests=false;
  function compileTests(){
    if(compiledTests)return;
    node("test-compile",[tsc,"-p","tsconfig.test.json","--incremental","--tsBuildInfoFile",path.join(scratch,"tests.tsbuildinfo")]);
    node("test-tokenizer",["scripts/build-token-index.mjs",path.join(testDir,"src/core/metrics")]);
    compiledTests=true;
  }
  // Explicit 10 GiB budgets for non-build steps remain independent.
  function diskBudget(gib=minimumGiB){
    for(const dir of [root,work,env.CARGO_TARGET_DIR]){
      let probe=path.resolve(dir);
      while(!fs.existsSync(probe))probe=path.dirname(probe);
      if(free(probe)<gib*1024**3)throw Error("Less than "+gib+" GiB available on "+probe);
    }
  }
  const steps={
    sources(){
      if(fs.existsSync(".github/workflows")&&fs.readdirSync(".github/workflows").some(s=>/\.ya?ml$/i.test(s)))throw Error("Executable GitHub workflows are prohibited");
      node("validation-contracts",["--test","scripts/validation-evidence.test.mjs"]);
      node("filter-source",["scripts/compile-filter-profiles.mjs","--check"]);
      node("context-source",["scripts/verify-context-source.mjs"]);
      // Rust is the only maintained application engine: src/ stays at the frozen reference.
      node("ts-freeze",["scripts/verify-ts-freeze.mjs"]);
    },
    typescript(){
      node("typecheck",[tsc,"-p","tsconfig.dev.json","--incremental","--tsBuildInfoFile",path.join(scratch,"types.tsbuildinfo")]);
      const buildFlags=profile==="release"?["--listEmittedFiles"]:["--incremental","--tsBuildInfoFile",path.join(scratch,"dist.tsbuildinfo")];
      node("typescript",[tsc,"-p","tsconfig.json",...buildFlags]);
      node("token-index",["scripts/build-token-index.mjs"]);
    },
    unit(){
      node("p3-contracts",["--test","benchmarks/p3/comprehension/contracts.test.mjs","benchmarks/p3/comprehension/review-v3.test.mjs","benchmarks/p3/contracts.test.mjs","benchmarks/p3/sealed.test.mjs","benchmarks/p3/windows.test.mjs","benchmarks/p3/qualification.test.mjs","benchmarks/p3/f14.test.mjs","benchmarks/replay/observed-loops.test.mjs"]);compileTests();const files=fs.readdirSync("tests",{recursive:true}).filter(p=>p.endsWith(".test.ts")).sort().map(p=>path.join(testDir,"tests",p.replace(/\.ts$/,".js")));
      if(!files.length)throw Error("No unit tests");
      node("unit",["--test",...files]);},
    fixtures(){compileTests();
      node("fixtures",[path.join(testDir,"benchmarks/run-fixtures.js")]);},
    rust(){node("native-policy",["benchmarks/native/export-policy.mjs",env.MANA_LAB_POLICY]);run("rust-version","rustc",["-vV"]);run("cargo-fmt","cargo",["fmt","--manifest-path","native/Cargo.toml","--all","--check"]);run("rust-build","cargo",["build",...nativeArgs]);},
    "rust-tests"(){run("rust-tests","cargo",["test",...nativeArgs]);},
    parity(){suite("filter-token-redaction","parity");suite("developer-reducers","reducer-contract");},
    maven(){compileTests();
      node("maven-liquibase",[path.join(testDir,"benchmarks/native/maven-parity.js"),lab],"maven-liquibase.json");},
    processes(){suite("child-lifecycle","lifecycle-contract");
      node("pipeline-streams",["benchmarks/native/pipeline-contract.mjs",bin,"--check-only"],"pipeline-streams.json");
      run("l8-storage-v2-probe","cargo",["build",...nativeArgs,"--example","l8_storage_v2_probe"]);
      node("l8-storage-v2-copy-contract",["benchmarks/native/l8-storage-v2-copy-contract.mjs",path.join(path.dirname(bin),"examples","l8_storage_v2_probe"+suffix),"--json"],"l8-storage-v2-copy-contract.json");
      node("profile-native-contract",["benchmarks/native/profile-native-contract.mjs",bin,"--json"],"profile-native-contract.json");
      node("cli-usage-parity",["benchmarks/native/cli-usage-parity.mjs",bin,"--json"],"cli-usage-parity.json");
      node("doctor-native-contract",["benchmarks/native/doctor-native-contract.mjs",bin,"--json"],"doctor-native-contract.json");
      node("fixture-home-normalization-contract",["benchmarks/native/fixture-home-normalization-contract.mjs"],"fixture-home-normalization-contract.json");
      node("mcp-maven-shim-contract",["benchmarks/native/mcp-maven-shim-contract.mjs",bin],"mcp-maven-shim-contract.json");
      node("graph-ast-parity",["benchmarks/native/graph-ast-parity.mjs",bin,"--json"],"graph-ast-parity.json");
      node("native-developer-renderer-contract",["benchmarks/native/native-developer-renderer-contract.mjs",bin],"native-developer-renderer-contract.json");
      node("hook-parity",["benchmarks/native/hook-parity.mjs",bin,"--json"],"hook-parity.json");
      node("file-lock-parity",["benchmarks/native/file-lock-parity.mjs",bin,"--json"],"file-lock-parity.json");
      node("js-json-parity",["benchmarks/native/js-json-parity.mjs",bin,"--cases=20000","--json"],"js-json-parity.json");
      node("v8-json-parity",["benchmarks/native/v8-json-parity.mjs",bin,"--cases=20000","--json"],"v8-json-parity.json");
      node("graph-impact-result-contract",["benchmarks/native/graph-impact-result-contract.mjs"],"graph-impact-result-contract.json");
      node("graph-impact-scope-contract",["benchmarks/native/graph-impact-scope-contract.mjs",bin,"--json"],"graph-impact-scope-contract.json");
      node("graph-impact-composite-contract",["benchmarks/native/graph-impact-composite-contract.mjs",bin],"graph-impact-composite-contract.json");
      node("graph-impact-batch-boundary-contract",["benchmarks/native/graph-impact-batch-boundary-contract.mjs",bin],"graph-impact-batch-boundary-contract.json");
      node("graph-impact-rules-contract",["benchmarks/native/graph-impact-rules-contract.mjs",bin],"graph-impact-rules-contract.json");
      node("zod-mission-parity",["benchmarks/native/zod-mission-parity.mjs",bin,"--cases=5000","--json"],"zod-mission-parity.json");
      node("session-state-parity",["benchmarks/native/session-state-parity.mjs",bin,"--scenarios=150","--json"],"session-state-parity.json");
      node("retention-parity",["benchmarks/native/retention-parity.mjs",bin,"--stores=60","--json"],"retention-parity.json");
      node("security-parity",["benchmarks/native/security-parity.mjs",bin,"--cases=20000","--json"],"security-parity.json");
      node("generic-parity",["benchmarks/native/generic-parity.mjs",bin,"--cases=400","--json"],"generic-parity.json");
      node("developer-tool-parity",["benchmarks/native/developer-tool-parity.mjs",bin,"--cases=3000","--json"],"developer-tool-parity.json");
      node("hook-replace-parity",["benchmarks/native/hook-replace-parity.mjs",bin,"--json"],"hook-replace-parity.json");
      node("pipeline-parity",["benchmarks/native/pipeline-parity.mjs",bin,"--cases=10000","--json"],"pipeline-parity.json");
      node("coverage-parity",["benchmarks/native/coverage-parity.mjs",bin,"--cases=80","--json"],"coverage-parity.json");
      node("native-only-refusal-contract",["benchmarks/native/native-only-refusal-contract.mjs",bin],"native-only-refusal-contract.json");
      node("observe-error-parity",["benchmarks/native/observe-error-parity.mjs",bin,"--cases=200","--json"],"observe-error-parity.json");
      node("metrics-parity",["benchmarks/native/metrics-parity.mjs",bin,"--cases=120","--json"],"metrics-parity.json");
      node("integration-parity",["benchmarks/native/integration-parity.mjs",bin,"--scenarios=30","--json"],"integration-parity.json");
      node("activation-native-contract",["benchmarks/native/activation-native-contract.mjs",bin,"--json"],"activation-native-contract.json")
      // Rust-only functional contracts (11 December 2026): run once per validation, never by hand twice.
      node("learn-contract",["benchmarks/native/learn-contract.mjs",bin],"learn-contract.json");
      node("context-find-sessions-contract",["benchmarks/native/context-find-sessions-contract.mjs",bin],"context-find-sessions-contract.json")
      node("memory-contract",["benchmarks/native/memory-contract.mjs",bin],"memory-contract.json")
      node("skills-compose-contract",["benchmarks/native/skills-compose-contract.mjs",bin],"skills-compose-contract.json");
      node("skills-closure",["benchmarks/skill-closure-native.mjs",bin],"skills-closure.json");
      node("repeats-contract",["benchmarks/native/repeats-contract.mjs",bin],"repeats-contract.json");
      node("repeats-reuse-mcp-contract",["benchmarks/native/repeats-reuse-mcp-contract.mjs",bin],"repeats-reuse-mcp-contract.json");
      node("value-report-contract",["benchmarks/native/value-report-contract.mjs",bin],"value-report-contract.json");
      node("delivery-digest-contract",["benchmarks/native/delivery-digest-contract.mjs",bin],"delivery-digest-contract.json");
      node("graph-default-backend-contract",["benchmarks/native/graph-default-backend-contract.mjs",bin],"graph-default-backend-contract.json");
      node("hard-delivery-quality-regression",["benchmarks/native/hard-delivery-quality.mjs",bin,"--corpus=regression","--json"],"hard-delivery-quality-regression.json");
      node("hard-delivery-quality-qualification",["benchmarks/native/hard-delivery-quality.mjs",bin,"--corpus=qualification","--json"],"hard-delivery-quality-qualification.json");
      node("session-hook-parity",["benchmarks/native/session-hook-parity.mjs",bin,"--json"],"session-hook-parity.json");
      node("catalog-parity",["benchmarks/native/catalog-parity.mjs",bin,"--json"],"catalog-parity.json");
      node("skills-parity",["benchmarks/native/skills-parity.mjs",bin,"--json"],"skills-parity.json");
      node("bridge-parity",["benchmarks/native/bridge-parity.mjs",bin,"--json"],"bridge-parity.json");
      node("graph-workspace-parity",["benchmarks/native/graph-workspace-parity.mjs",bin,"--json"],"graph-workspace-parity.json");
      node("checkpoint-parity",["benchmarks/native/checkpoint-parity.mjs",bin,"--scenarios=40","--json"],"checkpoint-parity.json");
      node("mcp-parity",["benchmarks/native/mcp-parity.mjs",bin,"--calls=150","--json"],"mcp-parity.json");
      node("mcp-context-parity",["benchmarks/native/mcp-context-parity.mjs",bin,"--json"],"mcp-context-parity.json");
      node("retrieval-parity",["benchmarks/native/retrieval-parity.mjs",bin,"--commands=400","--json"],"retrieval-parity.json");
      node("win-shim-parity",["benchmarks/native/win-shim-parity.mjs",bin,"--cases=3000","--json"],"win-shim-parity.json");
      node("span-dedup-parity",["benchmarks/native/span-dedup-parity.mjs",bin,"--cases=2000","--json"],"span-dedup-parity.json");
      node("signals-parity",["benchmarks/native/signals-parity.mjs",bin,"--cases=500","--json"],"signals-parity.json");
      node("codec-parity",["benchmarks/native/codec-parity.mjs",bin,"--cases=600","--json"],"codec-parity.json");
      node("raw-delta-parity",["benchmarks/native/raw-delta-parity.mjs",bin,"--cases=400","--json"],"raw-delta-parity.json");
      node("novelty-parity",["benchmarks/native/novelty-parity.mjs",bin,"--cases=800","--json"],"novelty-parity.json");
      node("engine-cost-parity",["benchmarks/native/engine-cost-parity.mjs",bin,"--cases=300","--json"],"engine-cost-parity.json");
      node("pack-parity",["benchmarks/native/pack-parity.mjs",bin,"--cases=400","--json"],"pack-parity.json");
      node("span-contract-parity",["benchmarks/native/span-contract-parity.mjs",bin,"--cases=500","--json"],"span-contract-parity.json");
      node("delivery-parity",["benchmarks/native/delivery-parity.mjs",bin,"--cases=600","--json"],"delivery-parity.json");
      node("deliver-parity",["benchmarks/native/deliver-parity.mjs",bin,"--cases=60","--json"],"deliver-parity.json");
      node("command-route-parity",["benchmarks/native/command-route-parity.mjs",bin,"--cases=5000","--json"],"command-route-parity.json");
      node("session-resolve-parity",["benchmarks/native/session-resolve-parity.mjs",bin,"--rounds=45","--json"],"session-resolve-parity.json");
      node("run-parity",["benchmarks/native/run-parity.mjs",bin,"--scenarios=24","--json"],"run-parity.json");
      if(process.platform==="win32")node("output-encoding-contract",["benchmarks/native/windows-streams-contract.mjs",bin,"--json"],"output-encoding-contract.json");
      node("status-short-parity",["benchmarks/native/status-short-parity.mjs",bin,"--json"],"status-short-parity.json");
      node("hot-path-profile",["benchmarks/native/hot-path-profile.mjs",bin,"15","--json"],"hot-path-profile.json");
      if(process.platform==="win32")node("hook-windows",["benchmarks/native/hook-windows.mjs",bin],"hook-windows.json");},
    proofs(){diskBudget(10);suite("proofs","contract");},
    explore(){suite("explore","explore-contract");},
    compare(){
      diskBudget(10);
      env.MANA_COMPARE_RTK=path.resolve(process.env.MANA_COMPARE_RTK??path.join(".tmp-dist","rtk-benchmark","bin","rtk"+suffix));
      run("rtk-version",env.MANA_COMPARE_RTK,["--version"]);
      if(process.platform==="win32"){
        env.MANA_BENCH_WINDOWS_USAGE=path.join(work,"windows-usage.exe");
        run("resource-sampler","rustc",["--edition=2021",...JSON.parse(env.MANA_FIXTURE_LINK_FLAGS),"-O","benchmarks/native/windows-usage.rs","-o",env.MANA_BENCH_WINDOWS_USAGE]);
      }
      env.MANA_COMPARE_KERNEL=lab;env.MANA_BENCH_FIXTURE_LOCATOR=path.join(work,"corpus-path.txt");
      node("git-benchmark",["benchmarks/architecture.mjs",String(samples)],"git-benchmark.json");
    },
    research(){
      node("bundled-snapshots",["scripts/import-upstream.mjs","--verify"]);
      node("research-snapshots",["scripts/research-cache.mjs","--verify"]);
      node("retrieval-heldout",["benchmarks/retrieval-heldout.mjs"],"retrieval-heldout.json");
      node("reference-contracts",["benchmarks/reference-contracts.mjs"],"reference-contracts.json");
      node("mission-engines",["benchmarks/mission-engines.mjs"],"mission-engines.json");
      node("headroom",["benchmarks/headroom-parity.mjs"],"headroom.json");
    },
    tokenizers(){diskBudget();const other=nativeArgs.with(-1,"tiktoken");run("alternate-build","cargo",["build",...other]);
      node("tokenizer-comparison",["benchmarks/native/compare.mjs",alternate,lab],"tokenizer-comparison.json");
      node("bom-tokenizer-contract",["benchmarks/native/bom-tokenizer-contract.mjs",lab,alternate,bin],"bom-tokenizer-contract.json");},
    package(){
      diskBudget(10);
      run("packlist","npm",["pack","--offline","--ignore-scripts","--dry-run","--json","--cache",path.join(root,".tmp-dist","npm-pack-cache")],"packlist.json");
      if(["rust-build","packlist","typescript","token-index"].some(k=>results.get(k)?.status!=="passed"))return node("package",["benchmarks/native/alpha-package.mjs",bin]);
      const emitted=new Set(fs.readFileSync(path.join(output,"typescript.log"),"utf8").split(/\r?\n/).filter(l=>l.startsWith("TSFILE: ")).map(l=>path.relative(root,l.slice(8)).split(path.sep).join("/")));
      if(!emitted.has("dist/cli/index.js"))throw Error("Missing emitted CLI");
      emitted.add("dist/"+index);
      const packlist=JSON.parse(fs.readFileSync(path.join(output,"packlist.json"),"utf8"));
      packlist[0].files=packlist[0].files.filter(f=>!f.path.startsWith("dist/")||emitted.has(f.path));
      const qualifiedList=path.join(work,"qualified-packlist.json");fs.writeFileSync(qualifiedList,JSON.stringify(packlist));
      node("package",["benchmarks/native/alpha-package.mjs",bin,qualifiedList,work,path.join(output,"release"),head]);
      if(dirty()||git("rev-parse","HEAD")!==head)throw Error("Source changed during qualification");
    },
    "native-package"(){
      diskBudget(10);
      node("native-package",["scripts/package-native.mjs",bin,path.join(output,"native-package"),"--smoke"]);
      if(dirty()||git("rev-parse","HEAD")!==head)throw Error("Source changed during qualification");
    }
  };
  try{
    if(reuseFrom)previous.read(reuseFrom);
    for(const key of selected.flatMap(k=>k==="full"?groups.full:[k])){
      group=key;
      try{steps[key]();}
      catch(error){
        // A step that throws outside run() (disk budget, missing output…) is a failure too.
        if(!keepGoing||diskStop)throw error;
        report.failures.push({label:key,error:String(error.message).slice(0,4000)});save();
        console.log("FAIL",key,"(keep going)");
      }
    }
    report.sourceChanged=git("rev-parse","HEAD")!==head||(!report.dirty&&dirty());
    if(report.sourceChanged)throw Error("Source changed during qualification");
    for(const a of Object.values(report.artifacts))if(shaFile(a.path)!==a.sha256)throw Error("Binary changed during qualification");
    // Never a pass with a recorded failure, whatever --keep-going did.
    report.status=report.failures.length?"failed":"passed";
    if(report.failures.length)throw Error(report.failures.length+" failed step(s): "+report.failures.map(f=>f.label).join(", "));
  }
  catch(error){report.status=report.steps.some(s=>s.status==="interrupted")?"interrupted":"failed";report.error=error.message;throw error;}
  finally{report.endedAt=new Date().toISOString();report.freeAfter=free(root);save();}
} finally{fs.unlinkSync(lock);}
