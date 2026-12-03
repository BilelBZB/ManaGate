import assert from "node:assert/strict";
import test from "node:test";
import { sqlTables } from "../src/core/graph/sql.js";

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
