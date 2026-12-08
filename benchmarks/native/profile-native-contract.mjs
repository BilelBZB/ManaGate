/** Native profiling is opt-in, keeps stdio clean and honors the no-storage route. */
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(),"mana-profile-native-"));
const bin = path.join(work,path.basename(launcher));
fs.copyFileSync(launcher,bin);
fs.chmodSync(bin,0o755);
const windows = process.platform==="win32";
const locate = windows ? path.join(process.env.SystemRoot,"System32","where.exe") : "which";
const git = execFileSync(locate,[windows?"git.exe":"git"],{encoding:"utf8"}).split(/\r?\n/)
  .map(line=>line.trim()).filter(path.isAbsolute)
  .find(file=>!fs.existsSync(path.join(path.dirname(file),windows?"node.exe":"node")));
assert.ok(git,"The native profile fixture requires Git without Node on PATH");
const home = path.join(work,"store");
const profile = path.join(work,"profile.jsonl");
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>name.toLowerCase()!=="path"&&
    !["MANA_STORAGE","MANA_RENDERER","MANA_MAVEN_RENDERER","MANA_NATIVE_TRACE","MANA_PROFILE_FILE","NODE_OPTIONS"].includes(name)));
Object.assign(env,{PATH:path.dirname(git),MANA_HOME:home,MANA_PROFILE_FILE:profile,MANA_SESSION_ID:"profile-synthetic",MANA_MCP_PROFILE:"context"});
let checks=0;
function run(args,input,extra={}) {
  const result=spawnSync(bin,args,{cwd:work,env:{...env,...extra},encoding:"utf8",input,timeout:60000});
  assert.ifError(result.error);
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,"");
  ++checks;
  return result.stdout;
}
run(["run","--memory","--",git,"--version"]);
assert.ok(!fs.existsSync(profile));
assert.ok(!fs.existsSync(home));
run(["run","--",git,"--version"],undefined,{MANA_PROFILE_FILE:""});
assert.ok(!fs.existsSync(profile));
run(["run","--",git,"--version"]);
const input=JSON.stringify({jsonrpc:"2.0",id:1,method:"ping"})+"\n";
assert.deepEqual(JSON.parse(run(["mcp"],input)),{jsonrpc:"2.0",id:1,result:{}});
const rows=fs.readFileSync(profile,"utf8").trimEnd().split("\n").map(line=>JSON.parse(line));
assert.deepEqual(rows.map(row=>row.route),["run-native","mcp-native"]);
for(const row of rows) {
  assert.equal(row.runtime,"rust");
  assert.equal(row.bootstrapMs,null);
  assert.ok(Number.isInteger(row.pid)&&row.uptimeMs>=0);
  assert.ok(Object.entries(row.stages).every(([name,stage])=>name.startsWith("native.")&&stage.ms>=0&&stage.calls>0));
}
assert.ok(rows[1].stages["native.mcp.serve"]);
assert.ok(!fs.readFileSync(profile,"utf8").includes(work));
console.log(JSON.stringify({format:"mana.native-profile-contract.v1",platform:process.platform,checks,rows:rows.length,mismatches:0}));
