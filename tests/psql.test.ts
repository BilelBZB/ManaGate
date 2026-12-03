import assert from "node:assert/strict";
import test from "node:test";
import {compactPsql} from "../src/reducers/psql.js";

test("aligned and expanded psql outputs preserve all IDs and late server diagnostics",()=>{
  const keys=Array.from({length:40},(_,i)=>"SKU-"+(100+i));
  const table=[" id | name","----+-----",...keys.map((key,i)=>i+" | "+key),"(40 rows)",""].join("\n");
  const expanded=keys.map((key,i)=>"-[ RECORD "+(i+1)+" ]---\nid | "+key).join("\n")+"\n(40 rows)\n";
  const tail="NOTICE: inventory stale\nDETAIL: retry invoice WH-19";
  for(const sample of [table,expanded,table+expanded]){
    const out=compactPsql(sample+tail)!;
    for(const key of keys)assert.ok(out.includes(key));
    assert.ok(out.endsWith(tail));
  }
  for(const sample of ["COPY 5\n"," id | name\n--+--\n1 | A|B\n(1 row)\n",table.replace("(40 rows)","(39 rows)"),"-[ RECORD 1 ]---\nid | 1\nunexpected continuation\n"])assert.equal(compactPsql(sample),undefined);
});
