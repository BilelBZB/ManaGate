import assert from "node:assert/strict";
import { test } from "node:test";
import { validateExtraction } from "../src/core/graph/validate-structure.js";

const node = (id: string) => ({id,label:id,source_file:"example.ts",file_type:"code"});
const edge = (source: string,target: string) => ({source,target,relation:"declares",source_file:"example.ts",confidence:"EXTRACTED"});

test("valid graph records and legacy links have no structural errors", () => {
  assert.deepEqual(validateExtraction({nodes:[node("a"),node("b")],edges:[edge("a","b")]}),[]);
  assert.deepEqual(validateExtraction({nodes:[node("a")],links:[edge("a","a")]}),[]);
});
test("duplicate identifiers and missing endpoints are diagnosed in input order", () => {
  assert.deepEqual(validateExtraction({nodes:[node("a"),node("a"),null,{id:" ",label:3}],edges:[edge("a","b"),{},null]}),[
    "Node 1 duplicate id a","Node 2 must be an object",
    "Node 3 invalid id","Node 3 invalid label","Node 3 invalid source_file","Node 3 invalid file_type",
    "Edge 0 invalid or unknown target",
    "Edge 1 invalid or unknown source","Edge 1 invalid or unknown target","Edge 1 invalid relation","Edge 1 invalid source_file","Edge 1 invalid confidence",
    "Edge 2 must be an object",
  ]);
});
test("explicit edges take priority and sparse or malformed inputs stay invalid", () => {
  assert.deepEqual(validateExtraction({nodes:[],links:[],edges:null}),["edges must be an array"]);
  assert.deepEqual(validateExtraction({nodes:new Array(2),edges:[]}),["Node 0 must be an object","Node 1 must be an object"]);
  assert.deepEqual(validateExtraction(null),["Extraction must be a JSON object"]);
  assert.deepEqual(validateExtraction({}),["nodes must be an array","edges must be an array"]);
});
