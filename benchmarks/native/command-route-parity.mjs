/**
 * Contract: native execution routing (native/src/exec_route.rs) against `commandRoute`
 * (src/core/execution/registry.ts), including declarative filter profiles and `MANA_FILTERS`.
 *
 * Fixed cases cover each family and reason, the git global options, the ls-tree, stash, worktree
 * and branch corners, rg flag sets, psql machine formats and every profile command of the policy;
 * seeded generation mixes executables (paths, extensions, casing), flags and operands.
 * `find` is checked with the host platform, as `commandRoute` reads `process.platform`.
 *
 * Usage: node benchmarks/native/command-route-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: command-route-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {commandRoute}=await imp("core/execution/registry.js");
const {commands,profiles}=await imp("reducers/filter-data.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??5000);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);

const fixed=[
  ["git",["status"]],["git",["-C","x","status"]],["git",["-C","","status"]],["git",["--no-pager","-C","a","log","-n5"]],["git",["status","-uno"]],
  ["git",["status","--untracked-files=all"]],["git",["status","-s"]],["git",["status","--porcelain"]],["git",["diff","--cached"]],["git",["diff","--stat"]],
  ["git",["log","-n"]],["git",["log","--max-count=3"]],["git",["log","--max-count="]],["git",["log","-n١"]],["git",["branch"]],["git",["branch","-a"]],
  ["git",["branch","feature"]],["git",["branch","--list","feat*"]],["git",["stash"]],["git",["stash","list"]],["git",["worktree","list"]],["git",["worktree","add","x"]],
  ["git",["ls-tree","--name-only","-r","HEAD"]],["git",["ls-tree","-rt","--abbrev=7","--name-status","HEAD"]],["git",["ls-tree","HEAD"]],["git",["ls-tree","--name-only","-z","HEAD"]],
  ["git",["diff","--","--stat"]],["git",["--","status"]],["git",[]],["git",["show","HEAD"]],["git",["push","--force"]],["git",["commit"]],
  ["rg",["--files"]],["rg",["--files","--hidden","--","src"]],["rg",["-n","x"]],["rg",["-nF","x"]],["rg",["--line-number","-i","x","src"]],["rg",["x"]],["rg",["--json","-n","x"]],
  ["find",[".","-name","*.ts","-print"]],["find",[".","-print"]],["find",[".","-maxdepth","1","-print"]],["find",["."]],["ls",["-1"]],["ls",["-1","src"]],["ls",["-la"]],["ls",[]],
  ["cat",["x"]],["tsc",["--noEmit"]],["tsc",["--pretty","false"]],["ng",["build"]],["ng",["serve"]],["ng",["version"]],["ng",[]],["psql",["-c","select 1"]],["psql",["-At","-c","x"]],
  ["psql",["-c","x","-1"]],["psql",["-c","x","-x"]],["mvn",["test"]],["mvn",["-q","--format=json"]],["mvnw.cmd",["verify"]],["./mvnw",["test"]],["mvnd",["test"]],
  ["liquibase",["update"]],["LIQUIBASE.BAT",["status"]],["npm",["test"]],["npm",["run","dev"]],["npm",["ls","--json"]],["docker",["ps"]],["docker",["logs","-f","c"]],
  ["C:\\tools\\GIT.EXE",["status"]],["/usr/bin/git",["status"]],["dir/",[]],["",[]],["vim",["x"]],["env",[]],["curl",["https://x"]],["kubectl",["delete","pod"]],
  ["make",["--version"]],["gcc",["--version"]],["g++",["x.cpp"]],["java",["-jar","app.jar"]],["gradle",["bootRun"]],["terraform",["plan"]],["terraform",["destroy"]],
  ["pnpm",["nx","build"]],["ps",["aux"]],["df",["-h"]],["jq",[".a"]],["ping",["-c","1","x"]],["ssh",["host","ls"]],["uv",["sync"]],["systemctl",["status","x"]],
  ["pulumi",["up"]],["pulumi",["preview"]],["tofu",["plan"]],["mix",["compile"]],["mix",["format"]],["dotnet",["build"]],["swift",["build"]],["helm",["list"]],
];
for(const [cmd,names] of Object.entries(commands)){
  fixed.push([cmd,[]]);
  for(const name of names){
    const pattern=profiles[name].command;
    const words=pattern.replace(/[\\^$()?:|*+[\]{}.]/g," ").split(/\s+/).filter(w=>/^[a-z][a-z-]*$/i.test(w)&&w!==cmd);
    fixed.push([cmd,words.slice(0,3)]);fixed.push([cmd,words.slice(0,1)]);fixed.push([cmd.toUpperCase()+".exe",words.slice(0,2)]);
  }
}
const exes=["git","GIT","git.exe","/usr/bin/git","C:\\g\\git.cmd","rg","find","ls","cat","tsc","ng","psql","mvn","mvnw","mvnd","liquibase","npm","docker","make","gcc","g++",
  "java","gradle","terraform","tofu","pnpm","pulumi","ps","df","mix","curl","node","x","ſ","İ"];
const words=["status","diff","log","branch","stash","worktree","ls-tree","list","show","-C","dir","--no-pager","--","-n","-n3","--max-count=2","--cached","--stat","-a","-r","-s",
  "--name-only","-rt","--abbrev=8","HEAD","--files","--hidden","-F","-i","-H","--json","--format=x","--pretty","--porcelain","--output","--null","-print","-name","-type",
  "-1","-la","build","test","lint","serve","-c","-At","-x","-H","verify","update","run","dev","--version","-jar","bootRun","plan","up","preview","install","sync","aux","-h",
  "--watch","--follow","-f","rm","-rf","DROP TABLE","é","\u00a0","--untracked-files=no","-uall","feature"];
const cases=fixed.map(([e,a])=>({executable:e,args:a}));
for(let i=0;i<generated;i++){const r=rng(i+11);const n=Math.floor(r()*6);
  cases.push({executable:exes[Math.floor(r()*exes.length)],args:Array.from({length:n},()=>{let w=words[Math.floor(r()*words.length)];if(r()<0.1)w=w.toUpperCase();return w;})});}

const filterSets=[undefined,"",Object.values(commands).flat().filter((_,i)=>i%2).join(","),"nx, ps ,df","make"];
const child=spawn(launcher,["internal","route"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const mismatches=[];const modes={};let total=0;
for(const filters of filterSets){
  if(filters===undefined)delete process.env.MANA_FILTERS;else process.env.MANA_FILTERS=filters;
  for(const c of (filters===undefined?cases:cases.slice(0,Math.max(400,fixed.length)))){
    const want=commandRoute({...c,cwd:root});
    child.stdin.write(JSON.stringify({...c,windows:process.platform==="win32",filters})+"\n");
    const got=JSON.parse((await lines.next()).value);
    total++;modes[want.mode]=(modes[want.mode]??0)+1;
    const plain={...want,args:[...want.args]};if(plain.profile===undefined)delete plain.profile;
    try{assert.deepEqual(got,plain);}catch{mismatches.push({...c,filters,want:plain,got});}
  }
}
delete process.env.MANA_FILTERS;
child.stdin.end();await new Promise(r=>child.on("close",r));
const report={format:"mana.command-route-parity.v1",platform:process.platform,cases:total,modes,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,5))console.error(JSON.stringify(m).slice(0,600));
assert.equal(mismatches.length,0,"command route parity mismatches");
