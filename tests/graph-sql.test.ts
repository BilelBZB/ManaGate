import assert from "node:assert/strict";
import test from "node:test";
import { sqlObjects, sqlTables } from "../src/core/graph/sql.js";

test("SQL migrations preserve qualified table names and skip literal or commented DDL", () => {
  const sql=[
    "-- create table mistaken(x text);",
    "do $body$ begin execute 'create table fictive(i int)'; end $body$;",
    "/* outer /* nested */ create table also_wrong(i int); */",
    'CREATE TABLE IF NOT EXISTS "public"."Invoice" (id int);',
    "select 'CREATE TABLE phantom (id int)';",
    "create table accounts (id int);",
  ].join("\n");
  assert.deepEqual(sqlTables(sql).map(t=>[t.label,t.line]),[['"public"."Invoice"',4],["accounts",6]]);
});

test("PostgreSQL views and materialized views keep literal names and source lines",()=>{
  const ddl='-- CREATE VIEW ghost AS SELECT 1;\nCREATE OR REPLACE VIEW shipping.pending AS SELECT 1;\nCREATE MATERIALIZED VIEW IF NOT EXISTS "In Transit" AS SELECT 1;';
  assert.deepEqual(sqlObjects(ddl).map(t=>[t.label,t.line,t.relation]),[["shipping.pending",2,"declares_view"],['"In Transit"',3,"declares_view"]]);
  assert.deepEqual(sqlTables(ddl),[]);
});
