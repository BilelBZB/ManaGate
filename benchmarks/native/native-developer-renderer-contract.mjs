/** Compare the opt-in renderer inside the native launcher with the existing renderer protocol. */
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {reduceDeveloperTool} from "../../dist/reducers/developer-tools.js";

const launcher=path.resolve(process.argv[2]??"");
const root=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mana-native-renderer-"));
const windows=process.platform==="win32";
const bin=path.join(root,"bin");
fs.mkdirSync(bin);
const env=Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>/^(systemroot|windir|comspec|systemdrive|pathext|temp|tmp)$/i.test(name)));
Object.assign(env,{PATH:bin,MANA_RENDERER:"native",MANA_CONTEXT_MODE:"minimal",MANA_NATIVE_TRACE:"1"});
let checked=0;
for(const [tool,kind,args] of [
  ["npm","NPM",["test"]],["ng","ANGULAR",["build"]],["tsc","TYPESCRIPT",["--noEmit"]],
  ["psql","POSTGRESQL",["--csv"]],["psql","POSTGRESQL",[]],
]){
  const work=path.join(root,"case-"+checked);
  fs.mkdirSync(work);
  const marker=path.join(work,"calls.log");
  const toolFile=path.join(bin,tool+(windows?".cmd":""));
  const body=windows
    ? "@echo off\r\n>>calls.log echo called\r\necho warning TS1234: synthetic\r\necho warning TS1234: synthetic\r\n"
    : "#!/bin/sh\nprintf 'called\\n' >>calls.log\nprintf 'warning TS1234: synthetic\\nwarning TS1234: synthetic\\n'\n";
  fs.writeFileSync(toolFile,body,{mode:0o755});
  const home=path.join(work,"store");
  const reply=spawnSync(launcher,["run","--",toolFile,...args],{
    cwd:work,env:{...env,MANA_HOME:home},encoding:"utf8",timeout:20000,windowsHide:true,
  });
  assert.ifError(reply.error);
  assert.equal(reply.status,0,reply.stderr);
  assert.match(reply.stderr,/"path":"run-native"/);
  assert.equal(fs.readFileSync(marker,"utf8").trim(),"called");
  const sessionId=fs.readdirSync(path.join(home,"sessions"))[0];
  const results=path.join(home,"sessions",sessionId,"results");
  const id=fs.readdirSync(results)[0];
  const resultDir=path.join(results,id);
  const stdoutPath=path.join(resultDir,"stdout.log"),stderrPath=path.join(resultDir,"stderr.log");
  if(!fs.existsSync(path.join(resultDir,"reduced.json"))){
    // Passthrough routes (machine formats such as `psql --csv`) store no reduction: the TypeScript
    // CLI must agree, on the same command and environment.
    const oracleHome=path.join(work,"store-ts");
    const ts=spawnSync(process.execPath,[fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url)),"run","--",toolFile,...args],
      {cwd:work,env:{...env,PATH:bin+path.delimiter+path.dirname(process.execPath),MANA_HOME:oracleHome},encoding:"utf8",timeout:20000,windowsHide:true});
    assert.equal(ts.status,0,ts.stderr);
    const tsSession=fs.readdirSync(path.join(oracleHome,"sessions"))[0];
    const tsResults=path.join(oracleHome,"sessions",tsSession,"results");
    assert.ok(!fs.existsSync(path.join(tsResults,fs.readdirSync(tsResults)[0],"reduced.json")),kind+": TypeScript stores a reduction");
    ++checked;continue;
  }
  const cli=JSON.parse(fs.readFileSync(path.join(resultDir,"reduced.json"),"utf8"));
  const oracle=await reduceDeveloperTool({id,sessionId,executable:toolFile,args,exitCode:0,timedOut:false,source:"cli",
    cwd:work,stdoutPath,stderrPath},kind,{args},launcher);
  for(const key of ["kind","status","text","rawTokenEstimate","returnedTokenEstimate","lossy","retrievable","diagnostics","parseStatus"]){
    assert.deepEqual(cli[key],oracle[key],kind+" "+key);
  }
  ++checked;
}
console.log(JSON.stringify({format:"mana.native-developer-renderer-contract.v1",platform:process.platform,
  cases:checked,nativeCommands:checked,nodeOnNativePath:false,mismatches:0}));
