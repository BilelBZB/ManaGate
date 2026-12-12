/** Compare native retrieval with identical evidence and varying SQLite path lengths. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";

if(process.platform!=="win32"){
  console.log("NOT EXECUTED (Windows)");
  process.exit(0);
}
const bin=path.resolve(process.argv[2]);
const root=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"sqlite-"));
const seed=path.join(root,"seed");
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^MANA_/i.test(k)));
function run(home,...args){
  const r=spawnSync(bin,args,{cwd:root,env:{...env,MANA_SESSION_ID:"paths",MANA_HOME:home},windowsHide:true,encoding:"utf8"});
  if(r.error)throw r.error;
  return {code:r.status,out:r.stdout,err:r.stderr};
}
const capture=run(seed,"run","--",process.execPath,"-e","console.log('inventory transaction verified')");
assert.equal(capture.code,0,capture.err);
const session=fs.readdirSync(path.join(seed,"sessions"))[0];
const id=fs.readdirSync(path.join(seed,"sessions",session,"results"))[0];
const tail=path.join("sessions",session,"results",id,"search.sqlite");
const rows=[];
for(const prefix of ["abc","é à"])for(const length of [0,248,252,268]){
  const base=path.join(root,prefix+length);
  const home=base+"x".repeat(length?length-path.join(base,tail).length:0);
  fs.mkdirSync(home);
  for(const entry of fs.readdirSync(seed,{recursive:true})){
    const source=path.join(seed,entry),dest=path.join(home,entry);
    if(fs.statSync(source).isDirectory())fs.mkdirSync(dest,{recursive:true});
    else fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
  }
  const file=path.join(home,tail);
  if(length)assert.equal(file.length,length);
  const dir=path.dirname(file);
  const real=fs.realpathSync.native(dir);
  fs.accessSync(dir,fs.constants.R_OK|fs.constants.W_OK);
  for(const suffix of ["","-journal","-shm","-wal"])fs.writeFileSync(file.replace("search.sqlite","access.sqlite")+suffix,"probe",{flag:"wx"});
  const results=[1,2].map(()=>run(home,"context","search",id,"inventory"));
  const files=fs.readdirSync(dir);
  rows.push({prefix,length:file.length,canonical:real===dir,files,results});
}
console.log(JSON.stringify({sha256:createHash("sha256").update(fs.readFileSync(bin)).digest("hex"),id,rows}));
for(const r of rows){
  assert.ok(r.files.includes("search.sqlite"));
  for(const a of r.results){
    assert.equal(a.code,0,a.err);
    const reply=JSON.parse(a.out);
    assert.equal(reply.result,id);
    assert.equal(reply.hits.length,1);
    assert.equal(reply.hits[0].excerpt,"[inventory] transaction verified");
    assert.equal(reply.hits[0].stream,"stdout");
    assert.equal(reply.hits[0].line,1);
    assert.equal(a.out,rows[0].results[0].out);
  }
}
