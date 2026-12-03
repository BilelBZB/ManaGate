import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pruneManaStore } from "../src/core/storage/retention.js";

test("retention removes expired results across sessions", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-retention-"));
  const oldResult = path.join(home, "sessions", "S1", "results", "OLD123");
  const newResult = path.join(home, "sessions", "S2", "results", "NEW123");
  await fs.mkdir(oldResult, { recursive: true });
  await fs.mkdir(newResult, { recursive: true });
  await fs.writeFile(path.join(oldResult, "stdout.log"), "old");
  await fs.writeFile(path.join(newResult, "stdout.log"), "new");
  const oldDate = new Date(Date.now() - 10 * 86_400_000);
  await fs.utimes(oldResult, oldDate, oldDate);

  await pruneManaStore(home, { maxAgeDays: 2, maxSizeBytes: 10_000 });
  await assert.rejects(fs.stat(oldResult));
  assert.equal((await fs.stat(newResult)).isDirectory(), true);
  await fs.rm(home, { recursive: true, force: true });
});

test("live native receipts survive quota and age pruning and expired receipts return to normal retention", async () => {
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-leases-"));
  const session=path.join(home,"sessions","trial"),leases=path.join(session,"leases");
  const proof=path.join(session,"results","ABCDEF01"),expired=path.join(session,"results","ABCDEF02");
  await Promise.all([leases,proof,expired].map(p=>fs.mkdir(p,{recursive:true})));
  await Promise.all([proof,expired].map(p=>fs.writeFile(path.join(p,"stdout.log"),"synthetic evidence")));
  await fs.writeFile(path.join(leases,"ABCDEF01."+(Date.now()+7200000)),"");
  await fs.writeFile(path.join(leases,"ABCDEF02."+(Date.now()-10000)),"");
  await pruneManaStore(home,{maxAgeDays:0,maxSizeBytes:0});
  assert.equal(await fs.readFile(path.join(proof,"stdout.log"),"utf8"),"synthetic evidence");
  await assert.rejects(fs.stat(expired),{code:"ENOENT"});
  assert.equal((await fs.readdir(leases)).length,1);
});
