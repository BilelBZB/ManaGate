import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {ResultStore} from "../src/core/storage/store.js";
import {evidenceHash} from "../src/core/context/raw-delta.js";
import {readLineRanges} from "../src/core/retrieval/lines.js";

test("grouped recall returns exact verified windows and records only successful deliveries",async()=>{
  const store=new ResultStore(await fs.mkdtemp(path.join(os.tmpdir(),"mana-range-")));
  const p=await store.create("TEST","ABCD");
  await fs.writeFile(p.stdout,"α\r\n"+"x".repeat(68000)+"\nlast🙂");
  await fs.writeFile(p.stderr,"separate");
  const read=(spec:string)=>readLineRanges(store,"TEST","ABCD","stdout",spec);
  await assert.rejects(read("1,3"),/verified RAW/);
  await store.writeJson(p.reduced,{delivery:{rawSha256:await evidenceHash(p)}});
  assert.deepEqual(await read("1,3"),{stream:"stdout",ranges:[[1,"α\r\n"],[3,"last🙂"]]});
  for(const spec of ["2","3,2","1,4","1-201","0","1-3,3"])await assert.rejects(read(spec));
  await fs.writeFile(p.stderr,"altered");
  await assert.rejects(read("1,3"),/integrity/);
  const receipts=await fs.readFile(path.join(store.getHome(),"sessions","TEST","retrievals.jsonl"),"utf8");
  assert.equal(receipts.trim().split("\n").length,1);
});
