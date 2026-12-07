/**
 * Contract: native command classification, MCP allow-list and argv redaction
 * (native/src/security.rs) against `classifyCommand`, `isAllowedViaMcp` and `redactCommandArgs`.
 *
 * Fixed cases cover every rule and the JavaScript regex corners (ASCII-only `/i`, ECMAScript `\s`,
 * ASCII `\b`, the DELETE…WHERE lookahead across `;` and newlines); seeded generation mixes
 * executables, separators, casing, Unicode look-alikes and secret-bearing arguments.
 *
 * Usage: node benchmarks/native/security-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: security-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {classifyCommand,isAllowedViaMcp}=await imp("core/security/classifier.js");
const {redactCommandArgs}=await imp("core/redaction/value.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??5000);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);

const fixed=[
  ["rm",["-rf","/tmp/x"]],["RM",["-Rf","x"]],["rm",["-r","-f","x"]],["rm",["-fr"]],["rm",["\u00a0-rf"]],["rm",["\ufeff-rf"]],["rm",["\u0085-rf"]],
  ["git",["push","--force"]],["git",["push","origin","main","--force-with-lease"]],["GIT",["PUSH","--FORCE"]],["git",["puſh","--force"]],
  ["terraform",["destroy"]],["kubectl",["delete","pod","x"]],["psql",["-c","DROP TABLE t"]],["psql",["-c","drop\tschema s"]],["psql",["-c","TRUNCATE t"]],
  ["psql",["-c","DELETE FROM t"]],["psql",["-c","DELETE FROM t WHERE id=1"]],["psql",["-c","DELETE FROM t; SELECT 1 WHERE x"]],
  ["psql",["-c","delete from t\nwhere x"]],["psql",["-c","DELETE FROM a WHERE x; DELETE FROM b"]],["psql",["-c","xDELETE FROM t"]],
  ["vim",["f"]],["less",[]],["/usr/bin/top",[]],["tail",["-f","log"]],["docker",["logs","-f","c"]],["docker",["compose","logs","--follow"]],
  ["docker",["Compose","LOGS","-f"]],["npm",["run","dev"]],["ng",["serve"]],["jest",["--watch"]],["mvn",["spring-boot:run"]],
  ["git",["commit"]],["git",["commit","-m","x"]],["git",["commit","--message=x"]],["psql",[]],["psql",["--command","select 1"]],
  ["node",[]],["python3",["x.py"]],["env",[]],["PrintEnv",[]],["set",[]],["mvn",["test"]],["mvn",["-B","verify"]],["mvn",["-X","test"]],
  ["mvn",["deploy"]],["./mvnw",["-q","package"]],["mvnw.cmd",["test"]],["rg",["-n","x"]],["rg",["-n"]],["rg",["--hidden","x"]],["rg.exe",["-F","x"]],
  ["git",["status","-s"]],["git",["status","--porcelain=v2"]],["git",["diff","--cached"]],["git",["log","-1"]],["git",["log","-2"]],["git",["show","HEAD"]],
  ["git",["rev-parse","--abbrev-ref","HEAD"]],["git",[]],["git",["stash"]],["C:\\tools\\git.exe",["status"]],["/opt/git",["status"]],["dir/",["x"]],
  ["curl",["--password","p@ss","--Token","abc","--api-key"]],["x",["token=sk-live-1234567890abcdef","--PASSWD","secret"]],
];
const exes=["git","GIT","rm","mvn","./mvnw","mvnw.cmd","rg","rg.exe","psql","docker","node","python","tail","npm","ng","env","curl","bin/tool","C:\\x\\mvn.cmd","/usr/bin/git"];
const words=["status","-s","push","--force","--force-with-lease","-rf","-r","-f","DELETE FROM t","WHERE","where id=1",";","\n","DROP TABLE x","TRUNCATE","logs","compose",
  "--follow","--watch","test","verify","-B","-X","--password","secret","--token","tok","api_key=abcd1234efgh5678","commit","-m","msg","log","-1","diff","--stat",
  "HEAD","run dev","serve","ſ","K","\u00a0","\ufeff","\u0085","é","😀","-n","x"];
const cases=[...fixed];
for(let i=0;i<generated;i++){const r=rng(i+3);const n=Math.floor(r()*6);
  cases.push([exes[Math.floor(r()*exes.length)],Array.from({length:n},()=>{let w=words[Math.floor(r()*words.length)];if(r()<0.2)w=w.toUpperCase();if(r()<0.1)w+=words[Math.floor(r()*words.length)];return w;})]);}

const child=spawn(launcher,["internal","security"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const mismatches=[];const classes={};
for(const [executable,args] of cases){
  const cmd={executable,args,cwd:root};
  const want={class:classifyCommand(cmd),mcp:isAllowedViaMcp(cmd),argv:redactCommandArgs(args)};
  child.stdin.write(JSON.stringify({executable,args})+"\n");
  const got=JSON.parse((await lines.next()).value);
  classes[want.class]=(classes[want.class]??0)+1;
  try{assert.deepEqual(got,want);}catch{mismatches.push({executable,args,want,got});}
}
child.stdin.end();await new Promise(r=>child.on("close",r));
const report={format:"mana.security-parity.v1",platform:process.platform,cases:cases.length,classes,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,5))console.error(JSON.stringify(m).slice(0,500));
assert.equal(mismatches.length,0,"security parity mismatches");
