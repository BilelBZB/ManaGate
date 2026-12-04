import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {reportFiles,collectReports} from "../src/reducers/maven/reports.js";
import type {CommandExecution} from "../src/domain/types.js";

const xml="<testsuite tests='1'><testcase name='ok'/></testsuite>";
async function fixture(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-fallback-")),cwd=path.join(root,"project");
  const dir=path.join(cwd,"target","surefire-reports");await fs.mkdir(dir,{recursive:true});
  const execution={cwd,stdoutPath:path.join(root,"stdout"),startedAt:new Date(0).toISOString()} as CommandExecution;
  return {root,cwd,dir,collect:()=>collectReports(execution)};
}
test("workerless Maven refuses over 4096 reports before certifying any suite",async()=>{
  const f=await fixture();
  for(let n=0;n<4097;n+=100)await Promise.all(Array.from({length:Math.min(100,4097-n)},(_,i)=>fs.writeFile(path.join(f.dir,"TEST-"+(n+i)+".xml"),"")));
  const inventory=await reportFiles(f.cwd);
  assert.equal(inventory.files.size,0);assert.ok(inventory.unreadable>0);
  assert.equal((await f.collect()).valid,0);
});
test("workerless Maven refuses malformed, oversized, too-deep and linked reports",async()=>{
  const f=await fixture(),deep=path.join(f.cwd,...Array(25).fill("d"),"target","surefire-reports");
  const outside=path.join(f.root,"outside");await fs.mkdir(deep,{recursive:true});await fs.mkdir(path.join(outside,"target","surefire-reports"),{recursive:true});
  await fs.writeFile(path.join(deep,"TEST-deep.xml"),xml);
  await fs.writeFile(path.join(outside,"target","surefire-reports","TEST-linked.xml"),xml);
  await fs.symlink(outside,path.join(f.cwd,"linked"),process.platform==="win32"?"junction":"dir");
  await fs.writeFile(path.join(f.dir,"TEST-bad.xml"),"<testsuite>");
  const big=await fs.open(path.join(f.dir,"TEST-big.xml"),"w");try{await big.truncate(16*1024*1024+1);}finally{await big.close();}
  const e=await f.collect();assert.equal(e.valid,0);assert.equal(e.invalid,2);assert.ok(e.unreadable>0);assert.equal(e.total.tests,0);
});
test("workerless Maven refuses invalid UTF-8 before parsing otherwise plausible XML",async()=>{
  const f=await fixture();await fs.writeFile(path.join(f.dir,"TEST-utf8.xml"),Buffer.concat([Buffer.from("<testsuite tests='1'><testcase name='"),Buffer.from([255]),Buffer.from("'/></testsuite>")]));
  const e=await f.collect();assert.equal(e.valid,0);assert.equal(e.invalid,1);
});

test("workerless Maven refuses an inventory exceeding the native projection budget",async()=>{
  const f=await fixture();
  const xml="<testsuite tests='1' failures='1'><testcase name='x'><failure>"+"x".repeat(4*1024*1024)+"</failure></testcase></testsuite>";
  for(const name of ["A","B"])await fs.writeFile(path.join(f.dir,"TEST-"+name+".xml"),xml);
  const e=await f.collect();assert.equal(e.valid,0);assert.ok(e.unreadable>0);
});

test("workerless Maven skips a file symlink to a valid external report",async t=>{
  const f=await fixture(),target=path.join(f.root,"outside.xml");await fs.writeFile(target,xml);
  try{await fs.symlink(target,path.join(f.dir,"TEST-link.xml"),"file");}catch(e){
    if(process.platform==="win32" && (e as NodeJS.ErrnoException).code==="EPERM"){t.skip("Windows file symlink privilege unavailable; directory junction tested independently");return;}
    throw e;
  }
  const e=await f.collect();assert.equal(e.valid,0);assert.equal(e.total.tests,0);
});
