/** `mana self` contract (R4b native installation layer, portable part).
 * From a real native package (scripts/package-native.mjs) in scratch directories only:
 * verify; install into a fresh root; the installed launcher runs (doctor) without Node; an
 * update executed BY the installed launcher replaces its own running executable; a tampered
 * package and an unpinned or wrongly pinned update are refused without changing bin/; rollback
 * restores the previous bytes; uninstall needs --yes and removes only the root; the Mana home
 * is byte-identical before and after every operation.
 * Windows-only behaviour (open image semantics, PATH) belongs to the Windows qualification.
 * Usage: node benchmarks/native/self-install-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Usage: self-install-contract.mjs <launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"self-install-"));
const exe=process.platform==="win32"?"mana.exe":"mana";
const p1=path.join(work,"pkg-1");
const packaged=spawnSync(process.execPath,[path.join(repo,"scripts","package-native.mjs"),launcher,p1],{encoding:"utf8"});
assert.equal(packaged.status,0,packaged.stderr);
// Second version: same files, one changed reference, new version, recomputed manifest.
const p2=path.join(work,"pkg-2");fs.cpSync(p1,p2,{recursive:true});
const m2=JSON.parse(fs.readFileSync(path.join(p2,"MANIFEST.json"),"utf8"));
m2.version=m2.version+"-next";
const changed=m2.files.find(f=>f.path.endsWith(".md")&&f.path!=="README.md");
fs.appendFileSync(path.join(p2,changed.path),"\n<!-- next -->\n");
for(const f of m2.files){const b=fs.readFileSync(path.join(p2,f.path));f.size=b.length;f.sha256=crypto.createHash("sha256").update(b).digest("hex");}
fs.writeFileSync(path.join(p2,"MANIFEST.json"),JSON.stringify(m2,null,2)+"\n");
const sha=f=>crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const h1=sha(path.join(p1,"MANIFEST.json")),h2=sha(path.join(p2,"MANIFEST.json"));
const home=path.join(work,"mana-home");fs.mkdirSync(path.join(home,"sessions","KEEP"),{recursive:true});
fs.writeFileSync(path.join(home,"sessions","KEEP","state.json"),"{\"keep\":true}\n");
const homeDigest=()=>{const out=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else out.push(path.relative(home,p)+":"+sha(p));}};walk(home);return out.sort().join("\n");};
const homeBefore=homeDigest();
const noNode=path.join(work,"no-node.cjs");fs.writeFileSync(noNode,"throw new Error('no-node-allowed');\n");
const root=path.join(work,"root");
const env={...process.env,MANA_HOME:home,NODE_OPTIONS:"--require="+noNode,PATH:process.platform==="win32"?process.env.PATH:"/usr/bin:/bin"};
const self=(bin,args)=>{const r=spawnSync(bin,["self",...args,"--root",root],{env,encoding:"utf8",timeout:120000});if(r.error)throw r.error;return r;};
const json=r=>{assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
assert.equal(json(self(path.join(p1,exe),["verify",p1,"--sha256",h1])).manifestSha256,h1);
assert.equal(json(self(path.join(p1,exe),["install",p1,"--sha256",h1])).action,"installed");
const installed=path.join(root,"bin",exe);
const doctor=spawnSync(installed,["doctor"],{env,encoding:"utf8"});
assert.equal(doctor.status,0,doctor.stderr);assert.equal(JSON.parse(doctor.stdout).runtime,"rust");
const tampered=path.join(work,"pkg-bad");fs.cpSync(p2,tampered,{recursive:true});fs.appendFileSync(path.join(tampered,changed.path),"tamper");
const binBefore=sha(path.join(root,"bin",changed.path));
for(const args of [["update",p2],["update",p2,"--sha256",h1],["update",tampered,"--sha256",h2]]){
  const r=self(installed,args);assert.equal(r.status,1,args.join(" "));assert.match(r.stderr,/^Error: /);
  assert.equal(sha(path.join(root,"bin",changed.path)),binBefore,"refused update changed bin/");
}
// The installed launcher updates its own running executable.
const up=json(self(installed,["update",p2,"--sha256",h2]));
assert.equal(up.action,"updated");assert.equal(up.state.current.version,m2.version);
assert.equal(sha(path.join(root,"bin",changed.path)),sha(path.join(p2,changed.path)));
assert.equal(spawnSync(installed,["doctor"],{env}).status,0,"updated launcher runs");
assert.equal(json(self(installed,["update",p2,"--sha256",h2])).action,"unchanged");
const back=json(self(installed,["rollback"]));
assert.equal(back.state.current.manifestSha256,h1);
assert.equal(sha(path.join(root,"bin",changed.path)),sha(path.join(p1,changed.path)));
const status=json(self(installed,["status"]));
assert.deepEqual(status.state.history.map(h=>h.action),["install","update","rollback"]);
assert.equal(self(installed,["uninstall"]).status,1,"uninstall needs --yes");
assert.ok(fs.existsSync(installed));
const removed=json(self(path.join(p1,exe),["uninstall","--yes"]));
assert.equal(removed.removed,true);assert.ok(!fs.existsSync(root));
assert.equal(homeDigest(),homeBefore,"the Mana home changed");
assert.ok(fs.existsSync(path.join(p1,"MANIFEST.json")),"source package intact");
console.log(JSON.stringify({format:"mana.self-install-contract.v1",platform:process.platform,files:m2.files.length,
  operations:["verify","install","refused-x3","self-update","unchanged","rollback","uninstall"],result:"PASS"}));
