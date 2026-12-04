import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {searchPassages} from "../src/core/retrieval/passages.js";

test("opt-in symbol postings match split identifiers and preserve the original stream and text",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE VIRTUAL TABLE lines USING fts5(body,stream UNINDEXED,line UNINDEXED,part UNINDEXED)");
    db.prepare("INSERT INTO lines VALUES(?,?,?,?)").run("raise maximumBackoffTicks during rotation","stderr",42,0);
    assert.deepEqual(searchPassages(db,["ticks"],5),[]);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='symbols_v1'").get(),undefined);
    const hits=searchPassages(db,["backoff","ticks"],5,true);
    assert.equal(hits[0]?.line,42);
    assert.equal(hits[0]?.stream,"stderr");
    assert.match(hits[0]!.excerpt,/maximumBackoffTicks/);
  }finally{db.close();}
});
