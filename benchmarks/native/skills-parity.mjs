/**
 * Contract: `mana skills search|show|sections` and `mana skills show <id> --section <line> <sha256>`
 * natively (native/src/skills.rs) against `findSkills`, `readSkill` and `skillExcerpt`
 * (src/core/tools) through the TypeScript CLI, on every bundled skill: rankings for single and
 * multi-term queries (prefixes, accents, empty), outlines, every section of every skill with the
 * current digest, stale digests, unknown lines and identifiers. Compared: status, stdout, stderr
 * without stack frames and the `skill` recalls charged in `retrievals.jsonl` (clocks masked).
 *
 * Usage: node benchmarks/native/skills-parity.mjs <mana-launcher> [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: skills-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"skills-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),windows?"junction":"dir");
const cwd=path.join(work,"ws");fs.mkdirSync(cwd);
const clean={...process.env,MANA_SESSION_ID:"skills-parity"};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE"])delete clean[k];
const profiles=JSON.parse(fs.readFileSync(path.join(repo,"src","core","tools","skill-profiles.json"),"utf8"));
const homes={a:path.join(work,"ha"),b:path.join(work,"hb")};
const mask=t=>t.replace(/"at":"[^"]+"/g,'"at":"<clock>"');
let cases=0,native=0;
const run=args=>{
  const a=spawnSync(bin,args,{cwd,env:{...clean,MANA_HOME:homes.a,MANA_NATIVE_TRACE:"1"},windowsHide:true});
  const b=spawnSync(process.execPath,[cli,...args],{cwd,env:{...clean,MANA_HOME:homes.b},windowsHide:true});
  const traced=a.stderr.toString().split("\n");if(traced.some(l=>/"path":"skills-native"/.test(l)))native++;
  const errA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
  const label=JSON.stringify(args);
  assert.equal(a.status,b.status,label+": status "+errA);
  assert.equal(a.stdout.toString(),b.stdout.toString(),label+": stdout");
  assert.equal(errA,b.stderr.toString().replace(/\n    at .*/g,""),label+": stderr");
  const r=h=>{const f=path.join(h,"sessions","skills-parity","retrievals.jsonl");return fs.existsSync(f)?mask(fs.readFileSync(f,"utf8")):"";};
  assert.equal(r(homes.a),r(homes.b),label+": retrievals");
  cases++;return b.stdout.toString();
};
for(const q of [[],["java"],["test"],["tests"],["spring","maven"],["postgresql","sql","angular"],["SQL"],["é"],["  "],["play"],["typescript","browser","java"],["unknown"]])run(["skills","search",...q]);
for(const p of profiles){
  run(["skills","show",p.id]);
  const outline=run(["skills","sections",p.id]).split("\n").filter(Boolean);
  const digest=outline[0];
  for(const line of outline.slice(1).map(l=>l.split(" ")[0]))run(["skills","show",p.id,"--section",line,digest]);
  run(["skills","show",p.id,"--section","1",digest]);
  run(["skills","show",p.id,"--section",outline[1]?.split(" ")[0]??"1","0".repeat(64)]);
  run(["skills","sections",p.id,"extra"]);
}
run(["skills","show","nope"]);run(["skills","sections",""]);
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.skills-parity.v1",platform:process.platform,skills:profiles.length,cases,native,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
