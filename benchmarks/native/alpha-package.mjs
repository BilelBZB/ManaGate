// Assemble a private platform alpha from the existing npm installation on a hosted runner.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {execFileSync,spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const [binary,packlist]=process.argv.slice(2);
if(!process.env.RUNNER_TEMP || !process.env.GITHUB_ACTIONS)throw Error("Use the ephemeral packaging runner");
const root=process.cwd(),work=await fs.mkdtemp(path.join(process.env.RUNNER_TEMP,"mana-package-"));
const stage=path.join(work,"mana"),out=path.join(process.env.RUNNER_TEMP,"private-alpha");
await fs.mkdir(stage);await fs.mkdir(out,{recursive:true});
const launcher=process.platform==="win32"?"mana.exe":"mana";
function safe(rel){
  if(path.isAbsolute(rel)||rel.split(/[\\/]/).some(s=>!s||s==="."||s===".."))throw Error("Unsafe package path "+rel);
  return rel;
}
async function link(src,dst){
  await fs.mkdir(path.dirname(dst),{recursive:true});
  try{await fs.link(src,dst);}catch(e){if(e.code!=="EXDEV")throw e;await fs.copyFile(src,dst);}
}
const [{files}]=JSON.parse((await fs.readFile(packlist,"utf8")).replace(/^\uFEFF/,""));
for(const {path:rel} of files)await link(path.join(root,safe(rel)),path.join(stage,rel));
await link(binary,path.join(stage,launcher));
// Lockfile ownership includes nested and platform-optional dependencies. Keep existing install contents.
const lock=JSON.parse(await fs.readFile("package-lock.json","utf8"));
async function packageFiles(dir,rel){
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
    if(entry.name==="node_modules")continue;
    const sub=path.join(rel,entry.name),src=path.join(dir,entry.name);
    if(entry.isDirectory())await packageFiles(src,sub);
    else if(entry.isFile())await link(src,path.join(stage,sub));
    else throw Error("Unexpected installed dependency link "+sub);
  }
}
for(const [rel,pkg] of Object.entries(lock.packages)){
  if(!rel||pkg.dev||pkg.devOptional)continue;
  const src=path.join(root,safe(rel));
  try{await fs.stat(src);}catch(e){if(pkg.optional&&e.code==="ENOENT")continue;throw e;}
  await packageFiles(src,rel);
}
const archive=path.join(out,"mana-alpha-"+process.platform+"-"+process.arch+".tar.gz");
execFileSync("tar",["-czf",archive,"-C",work,"mana"]);
const digest=createHash("sha256");
for await(const chunk of createReadStream(archive))digest.update(chunk);
await fs.writeFile(archive+".sha256",digest.digest("hex")+"  "+path.basename(archive)+"\n");
// Verify from the extracted archive away from the build installation, including the TS fallback.
const fresh=path.join(work,"unpacked");await fs.mkdir(fresh);
execFileSync("tar",["-xzf",archive,"-C",fresh]);
const exe=path.join(fresh,"mana",launcher),repo=path.join(work,"project space");
await fs.mkdir(repo);execFileSync("git",["init","-q"],{cwd:repo});
const git=process.platform==="win32"?execFileSync("where.exe",["git.exe"],{encoding:"utf8"}).split(/\r?\n/)[0]:execFileSync("which",["git"],{encoding:"utf8"}).trim();
const env={...process.env,MANA_HOME:path.join(work,"should-not-exist"),MANA_STORAGE:"memory",
  MANA_NATIVE_SESSION:"invalid/by/design",GIT_CONFIG_GLOBAL:path.join(work,"empty"),GIT_CONFIG_NOSYSTEM:"1",LC_ALL:"C"};
const command=(args,custom)=>spawnSync(exe,args,{cwd:repo,env:custom,encoding:"utf8",timeout:25000});
const raw=execFileSync(git,["status"],{cwd:repo,env,encoding:"utf8"});
// A selected memory capture ignores store configuration. Advanced calls still use the packaged CLI.
for(const flags of [[],["--memory"]]){
  const r=command(["reduce",...flags,"--","git","status"],{...env,NODE_OPTIONS:"--mana-native-path-check"});
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,raw);
}
const count=path.join(repo,"counter");
const r=command(["reduce","--memory","--",process.execPath,"-e",
  "require('node:fs').appendFileSync(process.argv[1],'x');process.stdout.write('token=synthetic-fixture');process.exitCode=9",count],env);
assert.equal(r.status,9,r.stderr);assert.equal(r.stdout,"token=[REDACTED]");
assert.equal(await fs.readFile(count,"utf8"),"x");
const version=command(["reduce","--memory","--","git","--version"],env);
assert.equal(version.status,0,version.stderr);assert.match(version.stdout,/^git version /);
assert.equal(await fs.stat(env.MANA_HOME).catch(()=>null),null);
await fs.writeFile(path.join(out,"qualification.json"),JSON.stringify({platform:process.platform,arch:process.arch,
  source:process.env.GITHUB_SHA,archiveBytes:(await fs.stat(archive)).size,nativeGitMemory:2,
  fallbackExecutions:1,explicitFormatFallback:true,createdEvidence:false},null,2));
