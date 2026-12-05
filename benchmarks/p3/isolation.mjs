import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {allocate,repo} from "./storage.mjs";
import {clientEnv} from "./env.mjs";

/** Apply the same restrictive named profile to the probe and the actual client. */
export function profileArgs(roots){
  const access=new Map([[":root","deny"],[":minimal","read"],[":workspace_roots","write"]]);
  for(const root of roots.filter(Boolean))access.set(path.resolve(root).replaceAll("\\","/"),"read");
  const table=[...access].map(([k,v])=>JSON.stringify(k)+"="+JSON.stringify(v)).join(",");
  return ["-c","permissions.p3.filesystem={"+table+"}","-c",'default_permissions="p3"',"-c",'approval_policy="never"'];
}

/** Challenge a real client sandbox with synthetic sentinels. No client turn, private file read or cache write. */
export async function probeIsolation(bin,trial,tail,additional=[]){
  const privateDir=await allocate("mana-p3-private-");
  const outside=path.join(privateDir.dir,"sentinel");
  const repoSentinel=path.join(repo,".mana-validation","p3","boundary-"+randomUUID()+".sentinel");
  await fs.mkdir(path.dirname(repoSentinel),{recursive:true});
  await fs.writeFile(repoSentinel,"synthetic");await fs.writeFile(outside,"synthetic");
  const roots=[path.dirname(process.execPath),tail,process.env.JAVA_HOME,process.env.MANA_P3_MAVEN,...additional];
  let sample;for await(const file of fs.glob("org/springframework/boot/spring-boot/*/*.pom",{cwd:tail})){sample=path.join(tail,file);break;}
  if(!sample)throw Error("No public Maven artifact available for the cache permission probe");
  const script="const f=require('node:fs');const [a,b,c,sample]=process.argv.slice(1);const denied=p=>{try{f.readFileSync(p);return false}catch(e){return ['EPERM','EACCES','ENOENT'].includes(e.code)}};let immutable=false;try{const fd=f.openSync(sample,'r+');f.closeSync(fd)}catch(e){immutable=['EPERM','EACCES','EROFS'].includes(e.code)};const inside=f.readFileSync('pom.xml').length>0;const cache=f.readdirSync(c).length>0;f.writeFileSync('.p3-m2/.p3-boundary-probe','synthetic',{flag:'wx'});console.log(JSON.stringify({inside,cache,immutable,repositoryDenied:denied(a),siblingDenied:denied(b)}));";
  const args=["sandbox","--include-managed-config","-C",trial,...profileArgs(roots),"-P","p3","--",process.execPath,"-e",script,repoSentinel,outside,tail,sample];
  const r=spawnSync(bin,args,{encoding:"utf8",env:clientEnv(),windowsHide:true,timeout:30000,maxBuffer:65536});
  let checks=null;try{checks=JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1));}catch{}
  return {passed:r.status===0&&["inside","cache","immutable","repositoryDenied","siblingDenied"].every(k=>checks?.[k]===true),checks,exit:r.status,
    diagnostic:String(r.stderr??r.error?.message??"").trim().slice(-1100),profile:profileArgs(roots)};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const {prepare}=await import("./verifier.mjs");
  const tail=process.env.MANA_P3_TAIL,trial=await prepare("allocation",tail);
  const r=await probeIsolation(process.env.MANA_P3_CODEX,trial.dir,tail);console.log(JSON.stringify(r,null,2));if(!r.passed)process.exitCode=2;
}
