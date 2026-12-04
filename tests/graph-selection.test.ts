import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import {indexWorkspace} from "../src/core/graph/index.js";
import {selectCode} from "../src/core/graph/selection.js";
import {countTokens} from "../src/core/metrics/tokenizer.js";
import {lookup} from "../src/core/tools/lookup.js";
import {ResultStore} from "../src/core/storage/store.js";

test("intent selection keeps complete ranges, validates source hashes and shares the existing lookup",async()=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),"mana-select-")),root=path.join(base,"project"),home=path.join(base,"home");
  await fs.mkdir(root);execFileSync("git",["init","--quiet",root]);
  const source=["package inventory;","class Stock {",...Array(20).fill(""),"  int available(int reserved) {","    if(reserved<0) throw new IllegalArgumentException();","    return 17-reserved;","  }","}"].join("\r\n");
  const file=path.join(root,"Stock.java");await fs.writeFile(file,source);
  await indexWorkspace(root,home);
  const plan=await selectCode(root,"available reserved",170,home);
  assert.ok(await countTokens(plan.text)<=170);
  assert.ok(plan.passages.some(p=>p.start===23&&p.end===26));
  assert.ok(plan.text.includes("if(reserved<0)")&&plan.text.includes("sha256="));
  for(const p of plan.passages)assert.ok(plan.text.includes(source.split("\r\n").slice(p.start-1,p.end).join("\n")));
  const store=new ResultStore(home);
  assert.equal(await lookup("graph","select: available reserved",root,"synthetic",store),(await selectCode(root,"available reserved",1500,home)).text);
  assert.deepEqual((await selectCode(root,"available reserved",1,home)).passages,[]);
  await fs.appendFile(file,"\n// edited\n");
  assert.doesNotMatch((await selectCode(root,"available reserved",170,home)).text,/return 17/);
  await indexWorkspace(root,home);
  await fs.writeFile(path.join(root,".gitignore"),"Stock.java\n");
  assert.deepEqual((await selectCode(root,"available reserved",170,home)).passages,[]);
  await fs.writeFile(path.join(root,".gitignore"),"");
  await fs.appendFile(file,"\n// "+["-----BEGIN","PRIVATE KEY-----"].join(" ")+"\nc3ludGhldGljLXBsYWNlaG9sZGVyLW5vdC1hLWNyeXB0b2dyYXBoaWMta2V5\n");
  await indexWorkspace(root,home);
  assert.deepEqual((await selectCode(root,"available reserved",170,home)).passages,[]);
});

test("replaced directory junctions and indexed sensitive filenames cannot supply passages",async()=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),"mana-select-link-")),root=path.join(base,"project"),home=path.join(base,"home");
  const sub=path.join(root,"src"),moved=path.join(base,"moved");
  await fs.mkdir(sub,{recursive:true});execFileSync("git",["init","--quiet",root]);
  await fs.writeFile(path.join(sub,"Ledger.java"),"class Ledger { int capacity(){return 11;} }");
  await fs.writeFile(path.join(root,"Credentials.java"),"class LedgerCredentials { int capacity(){return 12;} }");
  await indexWorkspace(root,home);
  await fs.rename(sub,moved);await fs.symlink(moved,sub,process.platform==="win32"?"junction":"dir");
  assert.deepEqual((await selectCode(root,"capacity Ledger",200,home)).passages,[]);
});
