#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cwd=fileURLToPath(new URL("../",import.meta.url));
const target="BilelBZB/ManaGate";
const remote=`https://github.com/${target}.git`;
const run=(bin,args)=>execFileSync(bin,args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
const tryRun=(bin,args)=>spawnSync(bin,args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
const execute=process.argv.slice(2).includes("--execute");
console.log(`Target: ${target} (PRIVATE), main, no forced updates`);
if(!execute){console.log("Dry run only. Re-run with --execute after reading the delivery report.");process.exit(0);}
if(run("git",["branch","--show-current"])!=="main")throw new Error("Switch to the reviewed main branch before publishing");
if(run("git",["status","--porcelain"]))throw new Error("Uncommitted files: review and commit before publishing");
const login=run("gh",["api","user","--jq",".login"]);
if(login.toLowerCase()!=="bilelbzb")throw new Error(`Unexpected authenticated account: ${login}`);
const head=run("git",["rev-parse","HEAD"]);
const current=tryRun("git",["remote","get-url","origin"]);
const validRemotes=[remote,remote.slice(0,-4),`git@github.com:${target}.git`].map(x=>x.toLowerCase());
if(current.status===0&&!validRemotes.includes(current.stdout.trim().toLowerCase()))throw new Error("origin points elsewhere; refusing to alter it");
const viewArgs=["repo","view",target,"--json","nameWithOwner,isPrivate,url"];
let lookup=tryRun("gh",viewArgs);
if(lookup.status!==0){
  // Distinguish a confirmed 404 from an authentication, permission or network failure.
  const probe=tryRun("gh",["api","--include",`repos/${target}`]);
  if(!/HTTP\/\S+\s+404\b/.test(probe.stdout||"")&&!/\bHTTP 404\b/.test(probe.stderr||""))throw new Error("Cannot establish target status; no repository creation or push attempted");
  console.log(run("gh",["repo","create",target,"--private","--description","Local context optimization for AI coding agents"]));
  lookup=tryRun("gh",viewArgs);
}
if(lookup.status!==0)throw new Error("Cannot verify repository after lookup/creation");
const info=JSON.parse(lookup.stdout);
if(info.nameWithOwner.toLowerCase()!==target.toLowerCase()||info.isPrivate!==true)throw new Error("Destination is not the expected private repository");
if(current.status!==0)run("git",["remote","add","origin",remote]);
if(JSON.parse(run("gh",["api","repos/"+target+"/actions/permissions"])).enabled!==false)throw Error("Actions must be disabled before pushing");
if(run("git",["ls-files","--",".github/workflows/*.yml",".github/workflows/*.yaml"]))throw Error("Executable workflow found; push suspended");
const existing=run("git",["ls-remote","origin","refs/heads/main"]);
if(existing){
  run("git",["fetch","origin","refs/heads/main:refs/remotes/origin/main"]);
  const isAncestor=tryRun("git",["merge-base","--is-ancestor","refs/remotes/origin/main",head]);
  if(isAncestor.status!==0)throw new Error("Remote main has unrelated/new history; no push performed");
}
console.log(run("git",["push","--set-upstream","origin","main"]));
const remoteHead=run("git",["ls-remote","origin","refs/heads/main"]).split(/\s/)[0];
if(remoteHead!==head)throw new Error("Remote SHA does not match local HEAD");
const verified=JSON.parse(run("gh",viewArgs));
if(!verified.isPrivate||verified.nameWithOwner.toLowerCase()!==target.toLowerCase())throw new Error("Post-push privacy verification failed");
console.log(JSON.stringify({repository:verified.url,visibility:"PRIVATE",commit:head,published:true}));
