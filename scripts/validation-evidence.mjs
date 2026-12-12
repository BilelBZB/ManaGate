import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";

export const sha=data=>createHash("sha256").update(data).digest("hex");
export function shaFile(file) {
  const h=createHash("sha256"),fd=fs.openSync(file,"r"),buf=Buffer.alloc(1<<20);
  try { for(let n;(n=fs.readSync(fd,buf,0,buf.length,null))>0;)h.update(buf.subarray(0,n)); }
  finally { fs.closeSync(fd); }
  return h.digest("hex");
}

/** Resolve through the child PATH, including rustup proxies. Never serialize the whole environment. */
export function fingerprint(env,profile,features) {
  function read(cmd,args) {
    const r=spawnSync(cmd,args,{encoding:"utf8",env,windowsHide:true});
    return r.status===0?r.stdout.trim()||null:null;
  }
  function tool(cmd,args,rust=false) {
    const version=read(cmd,args);
    const proxy=path.isAbsolute(cmd)?cmd:read(process.platform==="win32"?"where.exe":"which",[cmd])?.split(/\r?\n/)[0];
    const actual=rust&&proxy&&fs.existsSync(path.join(path.dirname(proxy),process.platform==="win32"?"rustup.exe":"rustup"))
      ? read("rustup",["which",cmd]) : proxy;
    if(!version||!actual||!fs.existsSync(actual))return null;
    return {path:fs.realpathSync.native(actual),version,sha256:shaFile(actual)};
  }
  const rustc=tool(env.RUSTC||"rustc",["-vV"],!env.RUSTC);
  const target=env.CARGO_BUILD_TARGET??rustc?.version.match(/^host: (\S+)/m)?.[1]??null;
  const zig=env.MANA_ZIG??(env.CC_x86_64_pc_windows_gnu?.split(" ")[0].match(/zig(?:\.exe)?$/i)?.input);
  const tools={node:tool(process.execPath,["-v"]),cargo:tool("cargo",["-Vv"],true),rustc,
    git:tool("git",["--version"]),...(zig?{zig:tool(zig,["version"])}:{})};
  const params=Object.entries(env).filter(([k])=>/^(?:CARGO_(?:BUILD_.*|TARGET_.*_(?:LINKER|RUSTFLAGS)|ENCODED_RUSTFLAGS)|RUST(?:C.*|FLAGS)|(?:CC|CXX|AR|CFLAGS|CXXFLAGS)(?:_.*)?|CRATE_CC_NO_DEFAULTS|MANA_(?:FIXTURE_LINK_FLAGS|OUTPUT_CODEPAGE|EXPERIMENTAL_.*))$/i.test(k)).sort();
  // Only print the documented linkage / path mapping options. Hash other user flags.
  const mappings=params.flatMap(([,v])=>v.split(/[\s\x1f]+/).filter(f=>/^(?:-Clink-self-contained=|--remap-path-prefix=|-ffile-prefix-map=|-O2$|-fno-sanitize=all$)/.test(f)));
  const locks=Object.fromEntries(["package-lock.json","native/Cargo.lock","node_modules/.package-lock.json","node_modules/typescript/lib/typescript.js"].map(f=>[f,fs.existsSync(f)?shaFile(f):null]));
  return {version:2,os:process.platform,arch:process.arch,tools,target,profile,features,locks,
    mappings,settings:sha(JSON.stringify(params)),zigTarget:env.CC_x86_64_pc_windows_gnu?.endsWith(" -target x86_64-windows-gnu")??false};
}

/** Missing producers are blockers too (e.g. exceptions before cargo starts). */
export function requirements(group,label,args) {
  const deps={
    "token-index":["typescript"], "native-policy":["typescript","token-index"],
    "rust-build":["native-policy","rust-version"],"rust-tests":["native-policy","rust-version"],
    "unit":["test-compile","test-tokenizer"],"fixtures":["test-compile","test-tokenizer"],
    "maven-liquibase":["test-compile","test-tokenizer","rust-build"],
    "l8-storage-v2-probe":["native-policy","rust-version"],
    "l8-storage-v2-copy-contract":["l8-storage-v2-probe"],
    "package":["rust-build","packlist","typescript","token-index"],"native-package":["rust-build"],
    "alternate-build":["native-policy","rust-version"],"prebuilt-build":["native-policy","rust-version"],
    "tokenizer-comparison":["alternate-build","prebuilt-build"],"bom-tokenizer-contract":["alternate-build","prebuilt-build"],
    "git-benchmark":["rtk-version","rust-build",...(process.platform==="win32"?["resource-sampler"]:[])],
  };
  if(Object.hasOwn(deps,label))return deps[label];
  if(["test-compile","test-tokenizer"].includes(label))return [];
  if(["processes","parity","proofs","explore"].includes(group)) {
    if(["fixture-home-normalization-contract","graph-impact-result-contract"].includes(label))return [];
    return ["rust-build"];
  }
  if(group==="research"||label==="packlist"||label==="p3-contracts")return ["typescript","token-index"];
  return [];
}

/** A zero exit is insufficient. Require matching Cargo artifacts and pin private copies. */
export function snapshot(log,targets) {
  const messages=fs.readFileSync(log,"utf8").split(/\r?\n/).filter(line=>line.startsWith("{")).map(line=>JSON.parse(line));
  if(!messages.some(m=>m.reason==="build-finished"&&m.success===true))throw Error("No successful Cargo completion");
  for(const [name,source,dest] of targets) {
    const artifact=messages.find(m=>m.reason==="compiler-artifact" && m.target.name===name && m.executable &&
      path.resolve(m.executable)===path.resolve(source));
    if(!artifact)throw Error("No Cargo artifact for "+name);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
    if(shaFile(source)!==shaFile(dest))throw Error("Binary snapshot mismatch for "+name);
  }
}

/** Verify every ancestor and output. A chain stops at a real, non-reused execution. */
export function reuseReader(home,report) {
  const cache=new Map();
  function read(id) {
    if(!/^[\dTZ.-]+$/.test(id)||id==="."||id==="..")throw Error("Invalid receipt id");
    if(cache.has(id))return cache.get(id);
    const dir=path.join(home,id),text=fs.readFileSync(path.join(dir,"report.json"),"utf8");
    const digest=sha(text);
    if(fs.readFileSync(path.join(dir,"report.sha256"),"utf8").trim()!==digest)throw Error("Receipt digest mismatch");
    const prior=JSON.parse(text),fp=report.fingerprint;
    if(prior.runId!==id||prior.head!==report.head||prior.dirty||report.dirty||prior.sourceChanged||
      !fp.target||Object.values(fp.tools).some(t=>!t?.version||!t?.sha256)||Object.values(fp.locks).includes(null)||
      JSON.stringify(prior.fingerprint)!==JSON.stringify(fp))throw Error("Reuse requires the same clean HEAD, verified dependencies and known tools");
    const result={prior,digest,dir};
    cache.set(id,result);
    return result;
  }
  function find(id,label,identity,seen=new Set()) {
    if(seen.has(id))throw Error("Cyclic receipt");
    seen.add(id);
    const {prior,digest,dir}=read(id),step=prior.steps.find(s=>s.label===label);
    if(step?.status!=="passed"||step.exit!==0||step.signal||step.timingDisturbed||
       !step.logSha256||step.identity!==identity||path.basename(step.file)!==step.file)return null;
    const files=[{file:step.file,hash:step.logSha256},...step.outputs??[]];
    if(files.some(({file,hash})=>path.basename(file)!==file||!fs.existsSync(path.join(dir,file))||shaFile(path.join(dir,file))!==hash))return null;
    const parent=step.reused?find(step.reused,label,identity,seen):null;
    if(step.reused&&(!parent||parent.chain[0].digest!==step.chain?.[0]?.digest||parent.step.logSha256!==step.logSha256))return null;
    return {step,dir,files,chain:[{id,digest},...parent?.chain??[]]};
  }
  return {read,find};
}
