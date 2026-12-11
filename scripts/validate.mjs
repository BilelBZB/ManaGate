import fs from "node:fs";
import {createHash} from "node:crypto";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {performance} from "node:perf_hooks";
import spawn from "cross-spawn";
import {localEnvironment} from "./local-validation-env.mjs";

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
//  --keep-going      record a failed step and run the remaining steps; the receipt stays failed;
//  --reuse=<runId>   skip check steps that passed in that receipt when everything they depend on
//                    is identical: HEAD on clean trees, platform and architecture (a Linux receipt
//                    never stands in for Windows), Node, rustc and cargo, the lockfiles, the
//                    binaries the step ran against, its normalized command line, and the receipt's
//                    own integrity (report.sha256 and the step log digest). Builds, compilations
//                    and packages always run again.
const keepGoing=options.includes("--keep-going");
const reuseFrom=options.find(o=>o.startsWith("--reuse="))?.slice(8);
const rest=options.filter(o=>o!=="--keep-going"&&!o.startsWith("--reuse="));
const debugOnly=["full","processes"].includes(profile) && rest.length===1 && rest[0]==="--debug-only";
if(profile==="--help"){console.log("node scripts/validate.mjs <"+Object.keys(groups).join("|")+"> [--samples=2..50 for benchmark] [--debug-only for full or processes] [--keep-going] [--reuse=<runId>]");process.exit(0);}
if(!Object.hasOwn(groups,profile) || rest.length>1 || reuseFrom==="" || !debugOnly && rest.some(s=>profile!=="benchmark"||!/^--samples=(?:[2-9]|[1-4]\d|50)$/.test(s)))throw Error("Unknown profile or option. See --help.");
if(process.env.GITHUB_ACTIONS==="true")throw Error("Mana Gate validation requires a local host");
const require=createRequire(import.meta.url);
const git=(...args)=>{const r=spawn.sync("git",["-c","safe.directory="+path.resolve(root).replaceAll("\\","/"),...args],{encoding:"utf8"});if(r.status!==0)throw Error(r.stderr||"Git failed");return r.stdout.trim();};
const head=git("rev-parse","HEAD"),dirty=()=>Boolean(git("status","--porcelain"));
if(profile==="release"&&dirty())throw Error("A release requires a clean committed source tree");
const runId=new Date().toISOString().replaceAll(":","-")+"-"+process.pid;
const scratch=path.join(root,".tmp-dist","local-validation"), home=path.join(root,".mana-validation");
fs.mkdirSync(scratch,{recursive:true});fs.mkdirSync(home,{recursive:true});
const lock=path.join(scratch,"active.lock");
fs.writeFileSync(lock,JSON.stringify({pid:process.pid,runId,head}),{flag:"wx"});
const output=path.join(home,runId),work=path.join(scratch,runId);
const free=p=>{const s=fs.statfsSync(p);return s.bsize*s.bavail;};
const sha=(data)=>createHash("sha256").update(data).digest("hex");
const shaFile=(file)=>{const h=createHash("sha256"),fd=fs.openSync(file,"r"),buf=Buffer.alloc(1<<20);
  try{for(let n;(n=fs.readSync(fd,buf,0,buf.length,null))>0;)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}return h.digest("hex");};
const tool=(cmd,args)=>{const r=spawn.sync(cmd,args,{encoding:"utf8",windowsHide:true});return r.status===0?r.stdout.trim():null;};
try {
  fs.mkdirSync(output);fs.mkdirSync(work);
  const env=localEnvironment(root,work,profile === "release");
  const samples=Number(rest[0]?.split("=")[1]??10);
  const selected=debugOnly&&profile==="full"?["sources","typescript","unit","fixtures","rust-tests"]:groups[profile];
  const report={profile:debugOnly?profile+"-debug-only":profile,skipped:debugOnly?groups.full.filter(step=>!selected.includes(step)):[],runId,head,dirty:dirty(),os:process.platform,arch:process.arch,node:process.version,
    root:path.resolve(root),scratch:work,cargoTarget:env.CARGO_TARGET_DIR,freeBefore:free(root),steps:[],status:"running",
    keepGoing,reuseFrom:reuseFrom??null,failures:[],
    // What a check depends on besides the sources: compared field by field by --reuse.
    fingerprint:{os:process.platform,arch:process.arch,node:process.version,rustc:tool("rustc",["-vV"]),cargo:tool("cargo",["-V"]),
      locks:Object.fromEntries(["package-lock.json","native/Cargo.lock"].map(f=>[f,fs.existsSync(f)?shaFile(f):null]))}};
  // Reusable checks: steps that passed in the named receipt, for the same HEAD, on a clean tree,
  // in both runs. Builds and packages are never reused: later steps need their outputs.
  const neverReused=new Set(["typecheck","typescript","token-index","test-compile","test-tokenizer","native-policy","rust-version","rust-build","packlist","package","native-package","l8-storage-v2-probe","alternate-build","resource-sampler"]);
  const reusable=new Map();
  if(reuseFrom){
    const dir=path.join(home,reuseFrom),text=fs.readFileSync(path.join(dir,"report.json"),"utf8");
    if(!fs.existsSync(path.join(dir,"report.sha256"))||fs.readFileSync(path.join(dir,"report.sha256"),"utf8").trim()!==sha(text))
      throw Error("--reuse: the receipt digest does not match its report");
    const previous=JSON.parse(text);
    if(previous.head!==head||previous.dirty||report.dirty)throw Error("--reuse needs a receipt of the same HEAD and clean trees on both runs");
    const differs=Object.keys(report.fingerprint).filter(k=>JSON.stringify(previous.fingerprint?.[k])!==JSON.stringify(report.fingerprint[k]));
    if(differs.length)throw Error("--reuse: the receipt was made with a different "+differs.join(", ")+" (platform, toolchain or dependencies)");
    for(const step of previous.steps??[])if(step.exit===0&&!step.reused&&!neverReused.has(step.label)&&step.logSha256&&step.command)reusable.set(step.label,step);
  }
  // Binaries a step runs against, by digest (cached on size and mtime).
  const digests=new Map();
  const binaries=()=>Object.fromEntries([["bin",bin],["lab",lab]].map(([k,f])=>{
    if(!fs.existsSync(f))return [k,null];
    const st=fs.statSync(f),key=f+"|"+st.size+"|"+st.mtimeMs;
    if(!digests.has(key))digests.set(key,shaFile(f));
    return [k,digests.get(key)];
  }));
  // Command line without the run-specific folders, so two runs of the same check compare equal.
  const normalized=(cmd,args)=>[cmd===process.execPath?"node":cmd,...args].map(a=>String(a).split(output).join("<output>").split(work).join("<work>"));
  // The receipt and its digest are written together; --reuse refuses a receipt whose digest or
  // step logs no longer match.
  const save=()=>{const text=JSON.stringify(report,null,2)+"\n";fs.writeFileSync(path.join(output,"report.json"),text);
    fs.writeFileSync(path.join(output,"report.sha256"),sha(text)+"\n");};
  console.log("Local report",output);save();
  function run(label,cmd,args,file=label+".log"){
    const prior=reusable.get(label);
    const command=normalized(cmd,args),against=binaries();
    if(prior){
      const log=path.join(home,reuseFrom,prior.file);
      const same=JSON.stringify(prior.command)===JSON.stringify(command)&&JSON.stringify(prior.binaries)===JSON.stringify(against)&&
        fs.existsSync(log)&&shaFile(log)===prior.logSha256;
      if(same){
        fs.copyFileSync(log,path.join(output,file));
        report.steps.push({label,file,exit:0,signal:null,ms:0,reused:reuseFrom,originalMs:prior.ms,command,binaries:against,logSha256:prior.logSha256});save();
        console.log("REUSED",label,"from",reuseFrom);
        return;
      }
      console.log("RERUN",label,"(command, binaries or log differ from",reuseFrom+")");
    }
    const logfile=path.join(output,file),fd=fs.openSync(logfile,"w"),start=performance.now();
    let r;
    try{r=spawn.sync(cmd,args,{cwd:root,env,stdio:["ignore",fd,file.endsWith(".json")?"inherit":fd],windowsHide:true});}finally{fs.closeSync(fd);}
    const step={label,file,exit:r.status,signal:r.signal,ms:Math.round(performance.now()-start),command,binaries:against,logSha256:shaFile(logfile)};
    report.steps.push(step);save();
    if(r.error||r.status!==0){
      const size=fs.statSync(logfile).size,tail=Buffer.alloc(Math.min(size,3800)),input=fs.openSync(logfile,"r");
      try{fs.readSync(input,tail,0,tail.length,size-tail.length);}finally{fs.closeSync(input);}
      const message=label+" failed "+(r.error?.message??r.signal??r.status)+"\n"+tail.toString();
      if(!keepGoing)throw Error(message);
      report.failures.push({label,error:message.slice(0,4000)});save();
      console.log("FAIL",label,step.ms+" ms (keep going)");
      return;
    }
    console.log("PASS",label,step.ms+" ms");
  }
  const node=(name,args,file)=>run(name,process.execPath,args,file);
  const nativeArgs=["--manifest-path","native/Cargo.toml","--offline","--locked",...(debugOnly?[]:["--release"]),"--no-default-features","--features","prebuilt"];
  const suffix=process.platform==="win32"?".exe":"";
  const lab=path.join(env.CARGO_TARGET_DIR,debugOnly?"debug":"release","mana-representation-lab"+suffix),bin=path.join(path.dirname(lab),"mana"+suffix);
  const suite=(name,script)=>node(name,["benchmarks/native/"+script+".mjs",lab],name+".json");
  const tsc=require.resolve("typescript/bin/tsc");
  const testDir=path.join(root,".tmp-test"),index="core/metrics/o200k-ranks.bin";
  let compiledTests=false;
  function compileTests(){
    if(compiledTests)return;
    node("test-compile",[tsc,"-p","tsconfig.test.json","--incremental","--tsBuildInfoFile",path.join(scratch,"tests.tsbuildinfo")]);
    if(!fs.existsSync(path.join("dist",index)))node("test-tokenizer",["scripts/build-token-index.mjs",path.join(testDir,"src/core/metrics")]);
    else{fs.mkdirSync(path.join(testDir,"src/core/metrics"),{recursive:true});fs.copyFileSync(path.join("dist",index),path.join(testDir,"src",index));}
    compiledTests=true;
  }
  // A release compilation needs 25 GiB free (docs/r2c rule); other steps keep 10 GiB.
  function diskBudget(gib=debugOnly?10:25){
    for(const dir of [root,work,env.CARGO_TARGET_DIR]){
      let probe=path.resolve(dir);
      while(!fs.existsSync(probe))probe=path.dirname(probe);
      if(free(probe)<gib*1024**3)throw Error("Less than "+gib+" GiB available on "+probe);
    }
  }
  const steps={
    sources(){
      if(fs.existsSync(".github/workflows")&&fs.readdirSync(".github/workflows").some(s=>/\.ya?ml$/i.test(s)))throw Error("Executable GitHub workflows are prohibited");
      node("filter-source",["scripts/compile-filter-profiles.mjs","--check"]);node("context-source",["scripts/verify-context-source.mjs"]);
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
      if(!files.length)throw Error("No unit tests");node("unit",["--test",...files]);},
    fixtures(){compileTests();node("fixtures",[path.join(testDir,"benchmarks/run-fixtures.js")]);},
    rust(){diskBudget();node("native-policy",["benchmarks/native/export-policy.mjs",env.MANA_LAB_POLICY]);run("rust-version","rustc",["-vV"]);run("cargo-fmt","cargo",["fmt","--manifest-path","native/Cargo.toml","--all","--check"]);run("rust-build","cargo",["build",...nativeArgs]);},
    "rust-tests"(){diskBudget();run("rust-tests","cargo",["test",...nativeArgs]);},
    parity(){suite("filter-token-redaction","parity");suite("developer-reducers","reducer-contract");},
    maven(){compileTests();node("maven-liquibase",[path.join(testDir,"benchmarks/native/maven-parity.js"),lab],"maven-liquibase.json");},
    processes(){suite("child-lifecycle","lifecycle-contract");node("pipeline-streams",["benchmarks/native/pipeline-contract.mjs",bin,"--check-only"],"pipeline-streams.json");
      run("l8-storage-v2-probe","cargo",["build",...nativeArgs,"--example","l8_storage_v2_probe"]);
      node("l8-storage-v2-copy-contract",["benchmarks/native/l8-storage-v2-copy-contract.mjs",path.join(path.dirname(bin),"examples","l8_storage_v2_probe"+suffix),"--json"],"l8-storage-v2-copy-contract.json");
      node("profile-native-contract",["benchmarks/native/profile-native-contract.mjs",bin,"--json"],"profile-native-contract.json");
      node("cli-usage-parity",["benchmarks/native/cli-usage-parity.mjs",bin,"--json"],"cli-usage-parity.json");
      node("doctor-native-contract",["benchmarks/native/doctor-native-contract.mjs",bin,"--json"],"doctor-native-contract.json");
      node("fixture-home-normalization-contract",["benchmarks/native/fixture-home-normalization-contract.mjs"],"fixture-home-normalization-contract.json");
      node("mcp-maven-shim-contract",["benchmarks/native/mcp-maven-shim-contract.mjs",bin],"mcp-maven-shim-contract.json");
      node("graph-ast-parity",["benchmarks/native/graph-ast-parity.mjs",bin,"--json"],"graph-ast-parity.json");
      node("native-developer-renderer-contract",["benchmarks/native/native-developer-renderer-contract.mjs",bin],"native-developer-renderer-contract.json");
      node("hook-parity",["benchmarks/native/hook-parity.mjs",bin,"--json"],"hook-parity.json");node("file-lock-parity",["benchmarks/native/file-lock-parity.mjs",bin,"--json"],"file-lock-parity.json");node("js-json-parity",["benchmarks/native/js-json-parity.mjs",bin,"--cases=20000","--json"],"js-json-parity.json");node("v8-json-parity",["benchmarks/native/v8-json-parity.mjs",bin,"--cases=20000","--json"],"v8-json-parity.json");node("graph-impact-result-contract",["benchmarks/native/graph-impact-result-contract.mjs"],"graph-impact-result-contract.json");node("graph-impact-scope-contract",["benchmarks/native/graph-impact-scope-contract.mjs",bin,"--json"],"graph-impact-scope-contract.json");node("graph-impact-composite-contract",["benchmarks/native/graph-impact-composite-contract.mjs",bin],"graph-impact-composite-contract.json");node("graph-impact-batch-boundary-contract",["benchmarks/native/graph-impact-batch-boundary-contract.mjs",bin],"graph-impact-batch-boundary-contract.json");node("graph-impact-rules-contract",["benchmarks/native/graph-impact-rules-contract.mjs",bin],"graph-impact-rules-contract.json");node("zod-mission-parity",["benchmarks/native/zod-mission-parity.mjs",bin,"--cases=5000","--json"],"zod-mission-parity.json");node("session-state-parity",["benchmarks/native/session-state-parity.mjs",bin,"--scenarios=150","--json"],"session-state-parity.json");node("retention-parity",["benchmarks/native/retention-parity.mjs",bin,"--stores=60","--json"],"retention-parity.json");node("security-parity",["benchmarks/native/security-parity.mjs",bin,"--cases=20000","--json"],"security-parity.json");node("generic-parity",["benchmarks/native/generic-parity.mjs",bin,"--cases=400","--json"],"generic-parity.json");node("developer-tool-parity",["benchmarks/native/developer-tool-parity.mjs",bin,"--cases=3000","--json"],"developer-tool-parity.json");node("hook-replace-parity",["benchmarks/native/hook-replace-parity.mjs",bin,"--json"],"hook-replace-parity.json");node("pipeline-parity",["benchmarks/native/pipeline-parity.mjs",bin,"--cases=10000","--json"],"pipeline-parity.json");node("coverage-parity",["benchmarks/native/coverage-parity.mjs",bin,"--cases=80","--json"],"coverage-parity.json");node("native-only-refusal-contract",["benchmarks/native/native-only-refusal-contract.mjs",bin],"native-only-refusal-contract.json");node("observe-error-parity",["benchmarks/native/observe-error-parity.mjs",bin,"--cases=200","--json"],"observe-error-parity.json");node("metrics-parity",["benchmarks/native/metrics-parity.mjs",bin,"--cases=120","--json"],"metrics-parity.json");node("integration-parity",["benchmarks/native/integration-parity.mjs",bin,"--scenarios=30","--json"],"integration-parity.json");node("activation-native-contract",["benchmarks/native/activation-native-contract.mjs",bin,"--json"],"activation-native-contract.json")
      // Rust-only functional contracts (11 December 2026): run once per validation, never by hand twice.
      node("learn-contract",["benchmarks/native/learn-contract.mjs",bin],"learn-contract.json");node("context-find-sessions-contract",["benchmarks/native/context-find-sessions-contract.mjs",bin],"context-find-sessions-contract.json")
      node("memory-contract",["benchmarks/native/memory-contract.mjs",bin],"memory-contract.json")
      node("skills-compose-contract",["benchmarks/native/skills-compose-contract.mjs",bin],"skills-compose-contract.json");node("repeats-contract",["benchmarks/native/repeats-contract.mjs",bin],"repeats-contract.json");node("repeats-reuse-mcp-contract",["benchmarks/native/repeats-reuse-mcp-contract.mjs",bin],"repeats-reuse-mcp-contract.json");node("value-report-contract",["benchmarks/native/value-report-contract.mjs",bin],"value-report-contract.json");node("delivery-digest-contract",["benchmarks/native/delivery-digest-contract.mjs",bin],"delivery-digest-contract.json");node("graph-default-backend-contract",["benchmarks/native/graph-default-backend-contract.mjs",bin],"graph-default-backend-contract.json");node("hard-delivery-quality-regression",["benchmarks/native/hard-delivery-quality.mjs",bin,"--corpus=regression","--json"],"hard-delivery-quality-regression.json");node("hard-delivery-quality-qualification",["benchmarks/native/hard-delivery-quality.mjs",bin,"--corpus=qualification","--json"],"hard-delivery-quality-qualification.json");node("session-hook-parity",["benchmarks/native/session-hook-parity.mjs",bin,"--json"],"session-hook-parity.json");node("catalog-parity",["benchmarks/native/catalog-parity.mjs",bin,"--json"],"catalog-parity.json");node("skills-parity",["benchmarks/native/skills-parity.mjs",bin,"--json"],"skills-parity.json");node("bridge-parity",["benchmarks/native/bridge-parity.mjs",bin,"--json"],"bridge-parity.json");node("graph-workspace-parity",["benchmarks/native/graph-workspace-parity.mjs",bin,"--json"],"graph-workspace-parity.json");node("checkpoint-parity",["benchmarks/native/checkpoint-parity.mjs",bin,"--scenarios=40","--json"],"checkpoint-parity.json");node("mcp-parity",["benchmarks/native/mcp-parity.mjs",bin,"--calls=150","--json"],"mcp-parity.json");node("mcp-context-parity",["benchmarks/native/mcp-context-parity.mjs",bin,"--json"],"mcp-context-parity.json");node("retrieval-parity",["benchmarks/native/retrieval-parity.mjs",bin,"--commands=400","--json"],"retrieval-parity.json");node("win-shim-parity",["benchmarks/native/win-shim-parity.mjs",bin,"--cases=3000","--json"],"win-shim-parity.json");node("span-dedup-parity",["benchmarks/native/span-dedup-parity.mjs",bin,"--cases=2000","--json"],"span-dedup-parity.json");node("signals-parity",["benchmarks/native/signals-parity.mjs",bin,"--cases=500","--json"],"signals-parity.json");node("codec-parity",["benchmarks/native/codec-parity.mjs",bin,"--cases=600","--json"],"codec-parity.json");node("raw-delta-parity",["benchmarks/native/raw-delta-parity.mjs",bin,"--cases=400","--json"],"raw-delta-parity.json");node("novelty-parity",["benchmarks/native/novelty-parity.mjs",bin,"--cases=800","--json"],"novelty-parity.json");node("engine-cost-parity",["benchmarks/native/engine-cost-parity.mjs",bin,"--cases=300","--json"],"engine-cost-parity.json");node("pack-parity",["benchmarks/native/pack-parity.mjs",bin,"--cases=400","--json"],"pack-parity.json");node("span-contract-parity",["benchmarks/native/span-contract-parity.mjs",bin,"--cases=500","--json"],"span-contract-parity.json");node("delivery-parity",["benchmarks/native/delivery-parity.mjs",bin,"--cases=600","--json"],"delivery-parity.json");node("deliver-parity",["benchmarks/native/deliver-parity.mjs",bin,"--cases=60","--json"],"deliver-parity.json");node("command-route-parity",["benchmarks/native/command-route-parity.mjs",bin,"--cases=5000","--json"],"command-route-parity.json");node("session-resolve-parity",["benchmarks/native/session-resolve-parity.mjs",bin,"--rounds=45","--json"],"session-resolve-parity.json");node("run-parity",["benchmarks/native/run-parity.mjs",bin,"--scenarios=24","--json"],"run-parity.json");node("status-short-parity",["benchmarks/native/status-short-parity.mjs",bin,"--json"],"status-short-parity.json");node("hot-path-profile",["benchmarks/native/hot-path-profile.mjs",bin,"15","--json"],"hot-path-profile.json");
      if(process.platform==="win32")node("hook-windows",["benchmarks/native/hook-windows.mjs",bin],"hook-windows.json");},
    proofs(){diskBudget(10);suite("proofs","contract");},
    explore(){suite("explore","explore-contract");},
    compare(){
      diskBudget(10);
      env.MANA_COMPARE_RTK=path.resolve(process.env.MANA_COMPARE_RTK??path.join(".tmp-dist","rtk-benchmark","bin","rtk"+suffix));
      run("rtk-version",env.MANA_COMPARE_RTK,["--version"]);
      if(!/\b0\.49\.0\b/.test(fs.readFileSync(path.join(output,"rtk-version.log"),"utf8")))throw Error("Expected RTK v0.49.0");
      if(process.platform==="win32"){
        env.MANA_BENCH_WINDOWS_USAGE=path.join(work,"windows-usage.exe");
        run("resource-sampler","rustc",["--edition=2021","-O","benchmarks/native/windows-usage.rs","-o",env.MANA_BENCH_WINDOWS_USAGE]);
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
    tokenizers(){diskBudget();const other=nativeArgs.with(-1,"tiktoken");run("alternate-build","cargo",["build",...other]);const alternate=path.join(work,"tiktoken"+suffix);fs.copyFileSync(lab,alternate);run("prebuilt-build","cargo",["build",...nativeArgs]);node("tokenizer-comparison",["benchmarks/native/compare.mjs",alternate,lab],"tokenizer-comparison.json");node("bom-tokenizer-contract",["benchmarks/native/bom-tokenizer-contract.mjs",lab,alternate,bin],"bom-tokenizer-contract.json");},
    package(){
      diskBudget(10);
      run("packlist","npm",["pack","--offline","--ignore-scripts","--dry-run","--json","--cache",path.join(root,".tmp-dist","npm-pack-cache")],"packlist.json");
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
    for(const key of selected.flatMap(k=>k==="full"?groups.full:[k])){
      try{steps[key]();}
      catch(error){
        // A step that throws outside run() (disk budget, missing output…) is a failure too.
        if(!keepGoing)throw error;
        report.failures.push({label:key,error:String(error.message).slice(0,4000)});save();
        console.log("FAIL",key,"(keep going)");
      }
    }
    // Never a pass with a recorded failure, whatever --keep-going did.
    report.status=report.failures.length?"failed":"passed";
    if(report.failures.length)throw Error(report.failures.length+" failed step(s): "+report.failures.map(f=>f.label).join(", "));
  }
  catch(error){report.status="failed";report.error=error.message;throw error;}
  finally{report.freeAfter=free(root);save();}
} finally{fs.unlinkSync(lock);}
