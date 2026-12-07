/** Exercise V2 negotiation, interruption, isolation and rollback on a copied V1 receipt. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const probe=path.resolve(process.argv[2]??"");
assert.ok(fs.statSync(probe).isFile());
const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
const legacyBin=process.argv[3] && process.argv[3]!=="--json" ? path.resolve(process.argv[3]) : null;
if(legacyBin) assert.ok(fs.statSync(legacyBin).isFile());
const root=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mana-v2-copy-"));
const project=path.join(root,"project");
const original=path.join(root,"v1-original");
const isolated=path.join(root,"v2-family");
fs.mkdirSync(project); fs.mkdirSync(isolated);
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const env={...process.env,MANA_SESSION_ID:"storage-test"};
for(const k of ["MANA_PROFILE_FILE","MANA_STORAGE","MANA_MISSION_ID","NODE_OPTIONS"])delete env[k];
const invoke=(binary,args,home)=>spawnSync(binary,args,{cwd:project,env:{...env,MANA_HOME:home},encoding:"utf8",timeout:60000});
function native(op,expected=0){
  const result=invoke(probe,[op,isolated],path.join(root,"unused"));
  assert.ifError(result.error);
  assert.equal(result.status,expected,result.stderr);
  return expected===0?JSON.parse(result.stdout):null;
}
function legacy(args,home){
  return legacyBin ? invoke(legacyBin,args,home) : invoke(process.execPath,[cli,...args],home);
}
const handshake=(result)=>{
  if(result.status!==0)return false;
  try {
    const row=JSON.parse(result.stdout);
    return row.version===2&&row.protocol==="mana.storage.fixture.v2"&&row.lock==="os";
  } catch { return false; }
};
assert.ok(handshake(invoke(probe,["storage-protocol"],path.join(root,"unused"))));
assert.equal(handshake(legacy(["storage-protocol"],original)),false);
assert.ok(!fs.existsSync(original),"Capability checks must happen before opening storage");
const initialized=legacy(["state","goal","Synthetic V1 source for rollback"],original);
assert.equal(initialized.status,0,initialized.stderr);
const session=fs.readdirSync(path.join(original,"sessions"))[0];
assert.ok(session);
const oldState=path.join(original,"sessions",session,"state.json");
const before=digest(fs.readFileSync(oldState));
fs.writeFileSync(path.join(isolated,"fixture.marker"),"synthetic Mana Gate storage protocol\n");
fs.copyFileSync(oldState,path.join(isolated,"legacy-copy.json"));
assert.equal(native("stage").active,1);
assert.ok(!fs.existsSync(path.join(isolated,"native-v2")),"Staging without commit leaves V1 active");
assert.equal(native("commit").active,2);
assert.equal(native("write").active,2);
const active=path.join(isolated,"native-v2");
const nativeHash=()=>digest(Buffer.concat(["format.v2.json","snapshot.v2.json","delta.v2.json"].map(f=>fs.readFileSync(path.join(active,f)))));
const beforeLegacy=nativeHash();
const standalone=legacy(["state","goal","Legacy process in isolated V2 parent"],active);
assert.equal(standalone.status,0,standalone.stderr);
assert.equal(nativeHash(),beforeLegacy,"A direct legacy launch must write outside the native layout");
assert.equal(native("rollback").active,1);
assert.equal(native("status").active,1);
native("write",1);
assert.equal(nativeHash(),beforeLegacy);
assert.equal(digest(fs.readFileSync(oldState)),before);
assert.equal(digest(fs.readFileSync(path.join(isolated,"legacy-copy.json"))),before);
const restored=legacy(["state"],original);
assert.equal(restored.status,0,restored.stderr);
assert.ok(restored.stdout.includes("Synthetic V1 source for rollback"));
console.log(JSON.stringify({format:"mana.storage-v2-copy-contract.v1",platform:process.platform,
  version:2,lock:"os",legacyAdmission:"refused",directLegacyV2Mutation:false,
  legacySource:legacyBin?"packaged-launcher":"typescript-oracle",legacySha256:legacyBin?digest(fs.readFileSync(legacyBin)):null,
  stageKeptV1:true,committedV2:true,rollbackRestoredV1:true,postRollbackWriteRefused:true,status:"PASS"}));
