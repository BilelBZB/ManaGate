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
import {usageMapper} from "./native-usage.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
const mapUsage=usageMapper(launcher);
assert.ok(fs.existsSync(launcher),"usage: skills-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"skills-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),windows?"junction":"dir");
// A hybrid package is declared by its marker (AGENTS.md, Rust-only decision); without it the launcher is native-only.
fs.writeFileSync(path.join(pkg,".mana-hybrid"),"");
const cwd=path.join(work,"ws");fs.mkdirSync(cwd);
const clean={...process.env,MANA_SESSION_ID:"skills-parity"};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE"])delete clean[k];
const profiles=JSON.parse(fs.readFileSync(path.join(repo,"src","core","tools","skill-profiles.json"),"utf8"));
const homes={a:path.join(work,"ha"),b:path.join(work,"hb")};
const mask=t=>t.replace(/"at":"[^"]+"/g,'"at":"<clock>"');
let cases=0,native=0;
const run=(args,expectNative=false)=>{
  const a=spawnSync(bin,args,{cwd,env:{...clean,MANA_HOME:homes.a,MANA_NATIVE_TRACE:"1"},windowsHide:true});
  const b=spawnSync(process.execPath,[cli,...args],{cwd,env:{...clean,MANA_HOME:homes.b},windowsHide:true});
  const traced=a.stderr.toString().split("\n");const routed=traced.some(l=>/"path":"skills-native"/.test(l));if(routed)native++;
  else if(process.env.MANA_LIST_DELEGATED)console.error("DELEGATED "+JSON.stringify(args).slice(0,200)+" :: "+b.status+" :: "+b.stderr.toString().split("\n")[0].slice(0,160));
  if(expectNative)assert.ok(routed,JSON.stringify(args)+": delegated unexpectedly");
  const errA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
  const label=JSON.stringify(args);
  assert.equal(a.status,b.status,label+": status "+errA);
  assert.equal(a.stdout.toString(),b.stdout.toString(),label+": stdout");
  assert.equal(errA,mapUsage(b.stderr.toString()).replace(/\n    at .*/g,""),label+": stderr");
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
// R6 L5: selected sections must be native, including compact and multi-section renderings.
for (const p of profiles) for (const q of ["java spring test","SQL transaction rollback","security permissions","browser validation","unrelated synthetic requirement","test and error handling"]) {
  run(["skills","select",p.id,q],true);
  run(["skills","select",p.id,"--multi",q],true);
  run(["skills","select",p.id,"--multi","--compact",q],true);
}
// The goals of the skills corpora (frozen holdout, multi and single-section controls): title
// preference, title fallback and abstention must be identical on both engines.
for (const name of ["oj4-control-v3","oj4-multi-control","oj4-section-control"]) {
  for (const row of JSON.parse(fs.readFileSync(path.join(repo,"benchmarks","fixtures",name+".json"),"utf8"))) {
    const goal=row.goal??row.question;
    run(["skills","select",row.skill,"--multi","--compact",goal],true);
    run(["skills","select",row.skill,goal],true);
  }
}
// Same physical fixtures for both engines so stat-derived revisions are comparable.
const configured=path.join(work,"configured");
const skill=(root,id,body)=>{const dir=path.join(root,id);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"SKILL.md"),body);};
const fixture=(id,desc,body="Review the transaction before committing.")=>"---\nname: "+id+"\ndescription: "+desc+"\ndomain: database\ntechnologies: [java, sql]\nversion: 1.2\n---\n"+body+"\n";
const local=path.join(cwd,".agents","skills");
skill(local,"sql-safe",fixture("sql-safe","SQL transaction validation"));
skill(local,"java-test",fixture("java-test","Java tests and transaction"));
skill(local,"bad-yaml","---\nname: bad-yaml\ndescription: [invalid\n---\nignored");
skill(configured,"dup",fixture("dup","SQL duplicate"));
skill(local,"dup",fixture("dup","SQL duplicate"));
skill(configured,"yaml-alias","---\nname: yaml-alias\ndescription: &d SQL\ntechnologies: [*d]\n---\nignored");
skill(local,"yaml-literal",fixture("yaml-literal","'SQL A & B * text'").replace("version: 1.2","version: 0o17"));
skill(local,"yaml-infinity",fixture("yaml-infinity","SQL inventory").replace("version: 1.2","version: .Inf"));
skill(local,"yaml-null",fixture("yaml-null","SQL transaction").replace("version: 1.2","version: NULL"));
skill(local,"yaml-anchor",fixture("yaml-anchor","&sample SQL transaction"));
clean.MANA_SKILL_ROOTS=JSON.stringify([configured]);
const credential = "U3ludGhldGljTWFuYVNlY3JldA==";
skill(local,"sql-redaction",fixture("sql-redaction","SQL transaction",
  "Authorization: bAsIc " + credential + "\n-----BEGIN PRIVATE KEY-----\nU3ludGhldGljTWFuYUtleU9ubHk=\n-----END PRIVATE KEY-----"));
const found=JSON.parse(run(["skills","discover","SQL transaction"],true));
assert.ok(found.some(x=>x.id==="sql-safe"));
assert.ok(found.some(x=>x.id==="sql-redaction"));
assert.ok(!found.some(x=>x.id==="dup"||x.id==="bad-yaml"||x.id==="yaml-alias"));
for(const x of found){
  const opened=run(["skills","open-local",x.id,x.revision],true);
  if(x.id==="sql-redaction") {
    assert.ok(opened.includes("[REDACTED]"));
    assert.ok(!opened.includes(credential) && !opened.includes("U3ludGhldGljTWFuYUtleU9ubHk="));
  }
}
const chosen=found.find(x=>x.id==="sql-safe");
fs.appendFileSync(path.join(local,chosen.id,"SKILL.md"),"\nChanged synthetic body.\n");
run(["skills","open-local",chosen.id,chosen.revision],true); // stale receipt: must reject, natively
run(["skills","open-local","no-such-skill","0".repeat(64)],true);
run(["skills","open-local","dup",chosen.revision],true); // ambiguous id
run(["skills","open-local"],true);
run(["skills","show","nope"]);run(["skills","sections",""]);
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.skills-parity.v1",platform:process.platform,skills:profiles.length,cases,native,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
