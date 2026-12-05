/** Test the actual Maven dependency tail inside the client sandbox, including javac and Surefire. */
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {clientEnv} from "./env.mjs";
import {profileArgs} from "./isolation.mjs";
import {fingerprint} from "./storage.mjs";
import {mavenTest,prepare} from "./verifier.mjs";
import {pathToFileURL} from "node:url";
import {mavenScratchEnv} from "./maven-scratch.mjs";
import {graderPreflight} from "./grader-sandbox.mjs";

export function sandbox(dir,exe,args){
  const roots=[process.env.MANA_P3_NODE??path.dirname(process.execPath),process.env.MANA_P3_TAIL,process.env.JAVA_HOME,process.env.MANA_P3_MAVEN];
  return {bin:process.env.MANA_P3_CODEX,args:["sandbox","--include-managed-config","-C",dir,...profileArgs(roots),"-P","p3","--",exe,...args],env:clientEnv()};
}
export async function preflight(trial,tail,contain=sandbox){
  let sample;
  for await(const file of fs.glob("org/springframework/boot/spring-boot/*/*.pom",{cwd:tail})){sample=path.join(tail,file);break;}
  if(!sample)throw Error("Missing public cache sample");
  const probe="const fs=require('node:fs');const p=process.argv[1];fs.accessSync(p,fs.constants.R_OK);try{const fd=fs.openSync(p,'r+');fs.closeSync(fd);process.exit(3)}catch(e){if(!['EPERM','EACCES','EROFS'].includes(e.code))throw e;console.log('read-only')}";
  const cmd=contain(trial.dir,process.env.MANA_P3_NODE??process.execPath,["-e",probe,sample]);
  const r=spawnSync(cmd.bin,cmd.args,{cwd:trial.dir,env:cmd.env,encoding:"utf8",timeout:30000,windowsHide:true});
  const readOnly=r.status===0&&r.stdout.trim()==="read-only";
  const before=await fingerprint(tail);
  const result=await mavenTest(trial.dir,contain);
  const after=await fingerprint(tail),unchanged=after.sha256===before.sha256;
  const business=result.publicBusinessFailure&&result.exit===1&&!result.environmentFailure;
  return {ready:readOnly&&unchanged&&business,readOnly,unchanged,cache:{before:before.sha256,after:after.sha256,bytes:before.bytes,files:before.files},probeExit:r.status,business,result};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.length>3||(process.argv[2]&&!["--diagnose-javac","--grader-check"].includes(process.argv[2])))throw Error("Expected --diagnose-javac or --grader-check");
  const tail=process.env.MANA_P3_TAIL,t=await prepare("freight",tail);
  if(process.argv[2]==="--grader-check"){
    const r=await graderPreflight(t.dir);console.log(JSON.stringify(r));process.exit(r.passed?0:2);
  }
  const check=await preflight(t,tail);
  if(process.argv[2]==="--diagnose-javac"){
    const env=await mavenScratchEnv(t.dir,clientEnv());
    const source=path.join(env.TMP,"ArchiveCloseProbe.java");
    await fs.copyFile(new URL("./probes/ArchiveCloseProbe.java",import.meta.url),source,fs.constants.COPYFILE_EXCL);
    let jar;
    for await(const rel of fs.glob("org/springframework/boot/spring-boot/*/*.jar",{cwd:tail})){jar=path.join(tail,rel);break;}
    if(!jar)throw Error("Missing public Spring JAR");
    const java=path.join(process.env.JAVA_HOME,"bin",process.platform==="win32"?"java.exe":"java");
    const cmd=sandbox(t.dir,java,[source,env.TMP,jar]);
    const run=spawnSync(cmd.bin,cmd.args,{cwd:t.dir,env,encoding:"utf8",timeout:30000,windowsHide:true});
    const lines=(run.stdout??"").split(/\r?\n/).filter(s=>/^(?:T(?:EMP|MP)|javaTemp|(?:scratch|cache)\.(?:read|realpath|mounted|close))=(?:true|false|ok|[A-Za-z]+Exception)$/.test(s));
    check.archiveProbe={exit:run.status,checks:Object.fromEntries(lines.map(line=>line.split("=")))};
  }
  console.log(JSON.stringify(check));if(!check.ready)process.exitCode=2;
}
