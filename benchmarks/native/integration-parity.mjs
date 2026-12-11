/**
 * Contract: `mana doctor --context`, `mana adoption report` and `mana adoption label …` natively
 * (native/src/integration.rs) against `instructionCost`, `adoptionReport` and `labelAdoption`
 * (src/core/integration) through the TypeScript CLI.
 *
 * Each scenario builds a workspace with root instruction files (duplicates that differ only in line
 * ends and trailing spaces, links, directories, an oversized file), activates a client with the
 * TypeScript CLI (standard, minimal or adoption profile) and copies that Mana home for both engines.
 * Receipt ledgers are seeded (valid ones with recent calls, invalid ones), then a random sequence
 * runs on both sides: doctor, report, labels (valid, repeated, expired, already attributed,
 * malformed arguments) and edits of the activated files (guide text appended, configuration
 * changed). Compared after every step: exit status, stdout, stderr without stack frames, and every
 * file of both homes except locks.
 *
 * Usage: node benchmarks/native/integration-parity.mjs <mana-launcher> [--scenarios=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {usageMapper} from "./native-usage.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
const mapUsage=usageMapper(launcher);
assert.ok(fs.existsSync(launcher),"usage: integration-parity.mjs <mana-launcher>");
const SCENARIOS=Number(process.argv.find(a=>a.startsWith("--scenarios="))?.split("=")[1]??40);
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"integration-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE"])delete clean[k];

const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(777);
const pick=a=>a[Math.floor(r()*a.length)];
const tree=dir=>{const out={};const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue;}if(e.name.endsWith(".lock"))continue;out[path.relative(dir,p)]=fs.readFileSync(p,"utf8");}};if(fs.existsSync(dir))walk(dir);return out;};
const key=root=>crypto.createHash("sha256").update(windows?root.toLowerCase():root).digest("hex").slice(0,16);

let steps=0,native=0;const outcomes={};
for(let s=0;s<SCENARIOS;s++){
  const base=path.join(work,"s"+s);fs.mkdirSync(base);
  const project=path.join(base,"project");fs.mkdirSync(project);
  const root=fs.realpathSync.native(project);
  const body="# Rules\nUse mana run.  \n\nKeep it short é😀\n";
  if(r()<0.7)fs.writeFileSync(path.join(project,"AGENTS.md"),body);
  if(r()<0.5)fs.writeFileSync(path.join(project,"CLAUDE.md"),r()<0.5?body.replace(/\n/g,"\r\n").replace("run.","run.\t"):"Other <|endoftext|> text\n");
  if(r()<0.2)fs.symlinkSync(path.join(project,"AGENTS.md"),path.join(project,"GEMINI.md"));
  else if(r()<0.2)fs.mkdirSync(path.join(project,"GEMINI.md"));
  else if(r()<0.1)fs.writeFileSync(path.join(project,"GEMINI.md"),"x".repeat(1024*1024+1));
  if(r()<0.3)fs.writeFileSync(path.join(project,"AGENTS.override.md"),"override\n\n");
  const seed=path.join(base,"home-seed");fs.mkdirSync(seed);
  const client=pick(["codex","claude","codex","claude",null]);
  if(client){
    const profile=pick(["--adoption","--adoption","--adoption",""].concat(client==="codex"?["--minimal"]:[]));
    const p=spawnSync(process.execPath,[cli,"activate",client,...(profile?[profile]:[])],{cwd:project,env:{...clean,MANA_HOME:seed},encoding:"utf8"});
    assert.equal(p.status,0,"activation "+p.stderr);
  }
  const ids={codex:[],claude:[]};
  for(const c of ["codex","claude"]){
    if(r()<0.25)continue;
    const calls=Math.floor(r()*80),recent=Array.from({length:Math.min(calls,64)},(_,i)=>({id:calls-Math.min(calls,64)+i+1,kind:pick(["graph","skill","catalog","evidence"]),success:r()<0.7,origin:pick(["unknown","unknown","requested","spontaneous"])}));
    const requested=recent.filter(x=>x.origin==="requested").length,spontaneous=recent.filter(x=>x.origin==="spontaneous").length;
    const doc={schemaLists:Math.floor(r()*5),calls,successful:recent.filter(x=>x.success).length,requested,spontaneous,guideConfirmed:0,recent,...(r()<0.2?{extra:1}:{})};
    if(r()<0.05)doc.calls=-1;
    ids[c]=recent.map(x=>String(x.id));
    const file=path.join(seed,"workspaces",key(root),"adoption",c+".json");fs.mkdirSync(path.dirname(file),{recursive:true});
    // Damaged receipts: truncated JSON, `null`, other JSON types (each its own TypeScript error).
    const k=r();
    fs.writeFileSync(file,k<0.04?JSON.stringify(doc).slice(0,-3):k<0.06?"null":k<0.08?pick(["[]","7","\"x\"","true"]):JSON.stringify(doc));
  }
  const homes={native:path.join(base,"home-native"),node:path.join(base,"home-node")};
  for(const h of Object.values(homes))fs.cpSync(seed,h,{recursive:true});
  for(let k=0;k<8;k++){
    const op=r();
    if(op<0.1){const f=pick(["AGENTS.md",".mcp.json",".codex/hooks.json","CLAUDE.md"]);if(fs.existsSync(path.join(project,f))&&fs.statSync(path.join(project,f)).isFile())fs.appendFileSync(path.join(project,f),"\nedited\n");continue;}
    const args=op<0.35?["doctor","--context"]:op<0.6?["adoption","report"]:(()=>{const c=r()<0.9?(client??pick(["codex","claude"])):"gemini";const known=ids[c]??[];
      return ["adoption","label",c,known.length&&r()<0.8?pick(known):pick(["1","5","40","79","64","0","07","x"]),r()<0.9?pick(["requested","spontaneous"]):"unknown"];})();
    const a=spawnSync(bin,args,{cwd:project,env:{...clean,MANA_HOME:homes.native,MANA_NATIVE_TRACE:"1"},windowsHide:true});
    const b=spawnSync(process.execPath,[cli,...args],{cwd:project,env:{...clean,MANA_HOME:homes.node},windowsHide:true});
    const traced=a.stderr.toString().split("\n");
    const handled=traced.some(l=>/"path":"integration-native"/.test(l));
    const stderrA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
    const label=`scenario ${s} ${args.join(" ")}`;
    assert.equal(a.status,b.status,`${label}: status ${stderrA}`);
    assert.equal(a.stdout.toString(),b.stdout.toString(),`${label}: stdout`);
    assert.equal(stderrA,mapUsage(b.stderr.toString()).replace(/\n    at .*/g,""),`${label}: stderr`);
    const X=tree(homes.native),Y=tree(homes.node);
    for(const f of new Set([...Object.keys(X),...Object.keys(Y)]))assert.equal(X[f],Y[f],`${label}: ${f}`);
    steps++;if(handled)native++;
    else if(process.env.MANA_LIST_DELEGATED)console.error(`DELEGATED ${args.join(" ")} :: status=${b.status} :: ${b.stderr.toString().split("\n")[0].slice(0,160)}`);
    const o=args.slice(0,2).join(" ")+":"+(b.status===0?"ok":"error")+(handled?":native":":delegated");outcomes[o]=(outcomes[o]??0)+1;
  }
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.integration-parity.v1",platform:process.platform,scenarios:SCENARIOS,steps,native,outcomes,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
