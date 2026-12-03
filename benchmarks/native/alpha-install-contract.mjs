import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import assert from "node:assert/strict";

/** Exercise a staged installation from a separate workspace on the host OS. */
export async function verifyInstallation(exe,work){
  const repo=path.join(work,"project space");
  await fs.mkdir(repo);execFileSync("git",["init","-q"],{cwd:repo});
  const git=process.platform==="win32"?execFileSync("where.exe",["git.exe"],{encoding:"utf8"}).split(/\r?\n/)[0]:execFileSync("which",["git"],{encoding:"utf8"}).trim();
  const env={...process.env,MANA_HOME:path.join(work,"should-not-exist"),MANA_STORAGE:"memory",
    MANA_NATIVE_SESSION:"invalid/by/design",GIT_CONFIG_GLOBAL:path.join(work,"empty"),GIT_CONFIG_NOSYSTEM:"1",LC_ALL:"C"};
  const command=(args,custom)=>spawnSync(exe,args,{cwd:repo,env:custom,encoding:"utf8",timeout:25000});
  const batchHelp=command([],{...env,MANA_HOME:path.join(work,"help home")});assert.doesNotMatch(batchHelp.stdout+batchHelp.stderr,/\x1b\[\?1049h/);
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
  for(let i=0;i<42;i++)await fs.writeFile(path.join(repo,"review notes "+i+".txt"),"test");
  const scoped={...env,MANA_STORAGE:"auto",MANA_HOME:path.join(work,"proof store")};
  const reduced=command(["reduce","--","git","status"],scoped);
  assert.equal(reduced.status,0,reduced.stderr);
  const id=/result=([0-9A-F]{8})/.exec(reduced.stdout)?.[1];assert.ok(id,reduced.stdout);
  const recall=command(["recall",id],scoped);assert.equal(recall.status,0,recall.stderr);
  assert.equal(JSON.parse(recall.stdout).text,execFileSync(git,["status"],{cwd:repo,env:scoped,encoding:"utf8"}));
  const gain=command(["gain"],scoped);assert.equal(gain.status,0,gain.stderr);
  const stats=JSON.parse(gain.stdout);assert.equal(stats.reducedResults,1);assert.ok(stats.rawTokens>stats.returnedTokens);
  assert.equal(stats.retrievalCount,1);
  const aged=command(["recall",id,"--preview","stdout","30"],scoped);
  assert.equal(aged.status,0,aged.stderr);assert.ok(aged.stdout.includes("mana recall "+id+" stdout"),aged.stdout);
  const metered=JSON.parse(command(["gain"],scoped).stdout);assert.equal(metered.retrievalCount,2);
  const warm=command(["reduce","--","git","status"],{...scoped,NODE_OPTIONS:"--mana-native-path-check"});assert.equal(warm.status,0,warm.stderr);
  execFileSync(git,["-c","user.name=Mana","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture"],{cwd:repo,env:scoped});
  const saved=command(["state","checkpoint"],scoped);assert.equal(saved.status,0,saved.stderr);
  assert.ok(JSON.parse(saved.stdout).native.receipts.some(v=>v.id===id));
  const resumed=command(["state","resume"],scoped);assert.equal(resumed.status,0,resumed.stderr);
  assert.ok(JSON.parse(resumed.stdout).receipts.some(v=>v.id===id&&v.available));
  const evidencePath=path.join(scoped.MANA_HOME,"sessions",stats.sessionId,"results",id,"stdout.log");
  await fs.appendFile(evidencePath,"tampered fixture");assert.notEqual(command(["recall",id],scoped).status,0);
  const after=command(["state","resume"],scoped);assert.equal(after.status,0,after.stderr);assert.ok(JSON.parse(after.stdout).receipts.some(v=>v.id===id&&!v.available));
}
