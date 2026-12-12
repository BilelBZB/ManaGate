import assert from "node:assert/strict";
import {test} from "node:test";
import path from "node:path";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {sha, snapshot, reuseReader, requirements} from "./validation-evidence.mjs";
import {portableLinkFlags} from "./local-validation-env.mjs";

function fixture(){
  const scratch=path.resolve(import.meta.dirname,"../.tmp-dist");
  fs.mkdirSync(scratch,{recursive:true});
  return fs.mkdtempSync(path.join(scratch,"validation-contract-"));
}

test("the alternate tokenizer is compared with the pinned prebuilt from rust-build",()=>{
  for(const label of ["tokenizer-comparison","bom-tokenizer-contract"])
    assert.deepEqual(requirements("tokenizers",label,[]),["alternate-build","rust-build"]);
});

test("GNU defaults respect both host and explicit target/linker",()=>{
  const gnu="x86_64-pc-windows-gnu";
  assert.deepEqual(portableLinkFlags({},gnu,true),["-Clink-self-contained=yes"]);
  assert.deepEqual(portableLinkFlags({RUSTFLAGS:"-C link-self-contained=no"},gnu,true),["-Clink-self-contained=no"]);
  for(const args of [[{},gnu,false],[{},"x86_64-pc-windows-msvc",true],[{CARGO_BUILD_TARGET:"wasm32-unknown-unknown"},gnu,true],[{RUSTFLAGS:"-Clinker=clang"},gnu,true]])
    assert.deepEqual(portableLinkFlags(...args),[]);
});

test("old executable and failed build: no dependent test even with --keep-going",()=>{
  const dir=fixture(),scripts=path.join(dir,"scripts"),target=path.join(dir,"target");
  fs.mkdirSync(scripts);
  for(const name of ["validate","validation-evidence","local-validation-env"])
    fs.copyFileSync(path.join(import.meta.dirname,name+".mjs"),path.join(scripts,name+".mjs"));
  const stale=path.join(target,"debug","mana"+(process.platform==="win32"?".exe":""));
  fs.mkdirSync(path.dirname(stale),{recursive:true});
  fs.writeFileSync(stale,"stale binary");
  const log=path.join(dir,"cargo.log");
  fs.writeFileSync(log,JSON.stringify({reason:"build-finished",success:true}));
  assert.throws(()=>snapshot(log,[["mana",stale,path.join(dir,"pinned")]]),/No Cargo artifact/);
  // Substitute only the subprocess boundary in an isolated copy. No real Cargo invocation.
  fs.writeFileSync(path.join(dir,"fake.mjs"),[
    'import spawn from "cross-spawn";import fs from "node:fs";',
    'spawn.sync=(cmd,args,opts)=>{',
    ' if(cmd==="git")return {status:0,stdout:args.includes("rev-parse")?"test-head":""};',
    ' fs.appendFileSync("calls",JSON.stringify([cmd,...args])+"\\n");',
    ' if(args[0]==="benchmarks/native/export-policy.mjs")fs.writeFileSync(args[1],"policy");',
    ' return {status:cmd==="cargo"&&args[0]==="build"?17:0,signal:null};',
    '};'
  ].join("\n"));
  const r=spawnSync(process.execPath,["--import","./fake.mjs","scripts/validate.mjs","processes","--debug-only","--keep-going"],
    {cwd:dir,env:{...process.env,CARGO_TARGET_DIR:target},encoding:"utf8",windowsHide:true});
  assert.equal(r.status,1,r.stderr);
  const receipts=path.join(dir,".mana-validation");
  const report=JSON.parse(fs.readFileSync(path.join(receipts,fs.readdirSync(receipts)[0],"report.json"),"utf8"));
  const step=label=>report.steps.find(s=>s.label===label);
  assert.equal(step("rust-build").exit,17);
  assert.equal(step("fixture-home-normalization-contract").status,"passed");
  assert.equal(step("graph-impact-result-contract").status,"passed");
  for(const item of report.steps.filter(s=>s.command.some(a=>a.includes("<output>"+path.sep+"bin"))))
    assert.equal(item.status,"blocked",item.label);
  assert.equal(step("child-lifecycle").status,"blocked");
  assert.equal(step("l8-storage-v2-copy-contract").status,"blocked");
  assert.equal(step("run-parity").status,"blocked");
  if(process.platform==="win32"){
    const encoding=step("output-encoding-contract");
    assert.equal(encoding.status,"blocked");
    assert.equal(encoding.command[1],"benchmarks/native/windows-streams-contract.mjs");
  }
  // The fake process boundary cannot detect a typo in a real script path.
  for(const item of report.steps){
    const script=item.command[1];
    if(script?.startsWith("benchmarks/")&&script.endsWith(".mjs"))
      assert.ok(fs.statSync(path.resolve(import.meta.dirname,"..",script)).isFile(),item.label);
  }
  assert.equal(report.status,"failed");
  assert.doesNotMatch(fs.readFileSync(path.join(dir,"calls"),"utf8"),/mana(?:-representation-lab)?(?:\.exe)?"|run-parity|lifecycle-contract/);
  assert.equal(fs.readFileSync(stale,"utf8"),"stale binary");
});

test("reuse audits the full log chain and rejects unknown tools or different HEAD",()=>{
  const home=fixture(),fingerprint={target:"test",tools:{rustc:{version:"test",sha256:"hash"}},locks:{file:"lock"}};
  const report={head:"a",dirty:false,fingerprint};
  const write=(id,extra)=>{
    const dir=path.join(home,id);fs.mkdirSync(dir);
    const step={label:"unit",file:"log",identity:"x",status:"passed",exit:0,logSha256:sha("ok"),...extra};
    const text=JSON.stringify({...report,runId:id,steps:[step]});
    for(const [name,value] of [["log","ok"],["report.json",text],["report.sha256",sha(text)]])fs.writeFileSync(path.join(dir,name),value);
    return sha(text);
  };
  const digest=write("1",{});
  write("2",{reused:"1",chain:[{id:"1",digest}]});
  const read=()=>reuseReader(home,report).find("2","unit","x");
  assert.equal(read().chain.length,2);
  assert.equal(reuseReader(home,report).find("2","unit","y"),null);
  fs.writeFileSync(path.join(home,"1","log"),"changed");
  assert.equal(read(),null);
  assert.throws(()=>reuseReader(home,{...report,head:"b"}).read("1"));
  assert.throws(()=>reuseReader(home,{...report,fingerprint:{...fingerprint,tools:{rustc:null}}}).read("1"));
});
