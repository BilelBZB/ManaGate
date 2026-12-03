import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {searchPassages} from "../src/core/retrieval/passages.js";

test("bounded passages retain stream and location, identify alternate spelling and keep technical IDs literal",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE VIRTUAL TABLE lines USING fts5(body,stream UNINDEXED,line UNINDEXED,part UNINDEXED)");
    const add=db.prepare("INSERT INTO lines VALUES(?,?,?,0)");
    add.run("Settlement ledger","stdout",1);
    add.run("invoice reservation","stdout",2);
    add.run("batch-32 closes at midnight","stdout",3);
    add.run("SQLSTATE 42P01","stderr",1);
    add.run("database context","stderr",2);
    const [hit]=searchPassages(db,["resrevation"],3);
    assert.ok(hit);
    assert.deepEqual(hit.matchedVia,{resrevation:"reservation"});
    assert.equal(hit.allTerms,0);assert.equal(hit.line,2);
    assert.equal(hit.from,1);assert.equal(hit.to,3);
    assert.match(hit.excerpt,/closes at midnight/);
    assert.doesNotMatch(hit.excerpt,/SQLSTATE/);
    const [exact]=searchPassages(db,["reservation"],2);
    assert.equal(exact?.allTerms,1);assert.equal(exact?.matchedVia,undefined);
    assert.deepEqual(searchPassages(db,["42p02"],3),[]);
    assert.deepEqual(searchPassages(db,["42p0"],3),[]);
    assert.deepEqual(searchPassages(db,["invoice_resrevation"],3),[]);
  }finally{db.close();}
});
