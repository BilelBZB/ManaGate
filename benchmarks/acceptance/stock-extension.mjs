import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {StockComponent} from "./dist/stock.component.js";

const input=StockComponent.ɵcmp.inputs.backordered;
assert.ok(input,"Angular public input backordered missing");
const component=new StockComponent();
for(const [state,label] of [[true,"Backordered"],[false,"Available"],[null,"Unknown"]]){
  component.backordered=state;
  assert.equal(component.backorderLabel,label);
}
const db=new PGlite();
try {
  await db.exec("CREATE TABLE inventory(sku text PRIMARY KEY, on_hand integer, reserved integer); INSERT INTO inventory VALUES ('normal',10,3),('over',2,5),('unknown',2,NULL),('zero',0,0)");
  await db.exec(await readFile(new URL("../availability.sql",import.meta.url),"utf8"));
  const r=await db.query("SELECT sku,available,backordered FROM stock_view ORDER BY sku");
  assert.deepEqual(r.rows.map(x=>[x.sku,x.available,x.backordered]),[["normal",7,false],["over",0,true],["unknown",null,null],["zero",0,false]]);
  console.log("PASS backorder contract (Angular and PostgreSQL)");
}finally{await db.close();}
