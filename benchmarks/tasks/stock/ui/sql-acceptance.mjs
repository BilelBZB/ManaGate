import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const db=new PGlite();
try {
  await db.exec("CREATE TABLE inventory(sku text PRIMARY KEY, on_hand integer, reserved integer); INSERT INTO inventory VALUES ('normal',10,3),('over',2,5),('unknown',2,NULL),('zero',0,0)");
  await db.exec(await readFile(new URL("../availability.sql",import.meta.url),"utf8"));
  const result=await db.query("SELECT sku, available FROM stock_view ORDER BY sku");
  assert.deepEqual(result.rows.map(row=>[row.sku,row.available]),[["normal",7],["over",0],["unknown",null],["zero",0]]);
  console.log("PASS PostgreSQL availability view, 4 rows");
}finally{await db.close();}
