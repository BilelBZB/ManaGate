/** Sealed, synthetic Node control for review. There is deliberately no provider launch path. */
import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import {allocate,repo,sha} from "./storage.mjs";
import {outsideProfile} from "./windows-layout.mjs";
import {privateTrial,qualifyPrivateWork,oracleBytes} from "./sealed.mjs";
import {confinedBuild,offlineCommand} from "./grader-sandbox.mjs";
import {snapshot} from "./verifier.mjs";
import {clientEnv} from "./env.mjs";

const publicNames=["MISSION.md","bookings.mjs","occupancy.mjs","public.test.mjs","report.mjs"];
const allowed=["bookings.mjs","occupancy.mjs"];
const fixture="098771d22ef2cbd78f55ad79a34144dc8b89497afbfddfbbabaf01b289f11c2b";
const node=await outsideProfile(process.env.MANA_P3_NODE);
const command=(dir,exe,args)=>offlineCommand(dir,exe,args,[node]);
const git=(...args)=>execFileSync("git",["-c","safe.directory="+path.resolve(repo).replaceAll("\\","/"),"-C",repo,...args],{encoding:"utf8"}).trim();
if(process.argv.length!==2||git("status","--porcelain"))throw Error("A clean commit and no launch arguments are required");
const head=git("rev-parse","HEAD"),files=new Map();
for(const name of publicNames){
  const text=await fs.readFile(new URL("./fixtures/occupancy/"+name,import.meta.url),"utf8");
  files.set(name,text.replaceAll("\r\n","\n"));
}
if(sha(JSON.stringify([...files].map(([name,text])=>[name,sha(text)])))!==fixture)throw Error("Public Node fixture mismatch");
async function exportFixture(dir){
  for(const [name,text] of files)await fs.writeFile(path.join(dir,name),text,{flag:"wx"});
}
async function checkTests(dir,tests){
  await outsideProfile(dir);
  await snapshot(dir); // Only physical fixture files may use the literal ESM paths below.
  const tmp=path.join(dir,".tmp"),cache=path.join(tmp,"npm-cache");
  await fs.mkdir(cache,{recursive:true});await fs.mkdir(path.join(tmp,"home"),{recursive:true});
  const env=clientEnv({TEMP:tmp,TMP:tmp,npm_config_cache:cache,npm_config_offline:"true",PATH:[path.dirname(node),path.join(process.env.SystemRoot,"System32")].join(path.delimiter)});
  delete env.JAVA_HOME;
  const cmd=confinedBuild(command,dir,node,["--preserve-symlinks","--preserve-symlinks-main","--test","--test-reporter=tap",...tests],env);
  const r=spawnSync(cmd.bin,cmd.args,{cwd:dir,env:cmd.env,encoding:"utf8",timeout:30000,windowsHide:true});
  const output=r.stdout??"",n=tests.length;
  if(r.error||!new RegExp("^# tests "+n+"\\s*$","m").test(output)||!/^# skipped 0\s*$/m.test(output)||
     !/^# cancelled 0\s*$/m.test(output)||!output.includes("the public daily workstation report")||
     (n===2&&!output.includes("P3_INDEPENDENT_occupancy")))throw Error("Node test evidence incomplete");
  if(r.status===0&&new RegExp("^# pass "+n+"\\s*$","m").test(output))return "pass";
  if(r.status===1&&output.includes("ERR_ASSERTION"))return "business-failure";
  throw Error("Unexpected Node verification failure");
}

/** Rebuild the checker fixture and accept only the two known synthetic states of each editable file. */
async function gradeKnown(dir){
  const manifest=await snapshot(dir);
  if(Object.keys(manifest).length!==files.size||[...files].some(([name,text])=>!Object.hasOwn(manifest,name)||(!allowed.includes(name)&&manifest[name]!==sha(text))))return "out-of-scope";
  const control=await privateTrial();await exportFixture(control);
  for(const name of allowed){
    const bytes=await fs.readFile(path.join(dir,name));
    if(sha(bytes)!==manifest[name]||(!bytes.equals(Buffer.from(files.get(name)))&&!bytes.equals(await oracleBytes("occupancy",name))))return "unrecognised-input";
    await fs.writeFile(path.join(control,name),bytes);
  }
  await fs.writeFile(path.join(control,"independent.test.mjs"),await oracleBytes("occupancy","independent.test.mjs"),{flag:"wx"});
  return checkTests(control,["public.test.mjs","independent.test.mjs"]);
}
const baseline=(await allocate("mana-p3-node-")).dir;await exportFixture(baseline);
await qualifyPrivateWork(baseline,{command,inside:"report.mjs",externalFile:node});
const cases=[];
const receipt=path.join(repo,".mana-validation/p3","node-dry-"+Date.now()+".json");
const save=complete=>fs.writeFile(receipt,JSON.stringify({format:"mana.p3.node-dry.v1",kind:"synthetic",head,fixture,cases,complete},null,2));
await save(false);
for(const [mode,expected] of [["initial","business-failure"],["partial","business-failure"],["reference","pass"],["tampered-public-test","out-of-scope"],["unknown-edit","unrecognised-input"]]){
  const dir=mode==="initial"?baseline:await privateTrial();
  if(dir!==baseline)await exportFixture(dir);
  if(mode==="reference"||mode==="partial"){
    for(const name of mode==="reference"?allowed:allowed.slice(0,1))await fs.writeFile(path.join(dir,name),await oracleBytes("occupancy",name));
  }
  if(mode==="tampered-public-test")await fs.appendFile(path.join(dir,"public.test.mjs"),"\n// changed\n");
  if(mode==="unknown-edit")await fs.appendFile(path.join(dir,allowed[0]),"\n// unknown\n");
  const publicTest=["initial","reference","partial"].includes(mode)?await checkTests(dir,["public.test.mjs"]):null;
  const observed=await gradeKnown(dir);
  cases.push({mode,expected,observed,publicTest});await save(false);
  if(observed!==expected||(publicTest!==null&&publicTest!==expected))throw Error("Unexpected Node rehearsal result: "+mode+" "+observed);
}
if(git("status","--porcelain")||git("rev-parse","HEAD")!==head)throw Error("Source changed during rehearsal");
await save(true);console.log(JSON.stringify({receipt,head,cases}));
