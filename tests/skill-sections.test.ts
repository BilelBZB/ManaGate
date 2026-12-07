import test from "node:test";
import assert from "node:assert/strict";
import {skillExcerpt} from "../src/core/tools/skill-sections.js";
test("reviewed skill sections preserve exact nested bytes, skip fenced headings and reject stale coordinates",()=>{
  const text="# Guide\r\n## Same\r\nA\r\n~~~md\r\n## Example\r\n~~~\r\n### Child\r\nB\r\n## Same\r\nC";
  const [sha,...rows]=skillExcerpt(text,"sections",[]).trimEnd().split("\n");
  assert.ok(sha);
  assert.deepEqual(rows,["1 Guide","2 Same","7 Child","9 Same"]);
  assert.equal(skillExcerpt(text,"show",["--section","2",sha]),text.slice(text.indexOf("## Same"),text.lastIndexOf("## Same")));
  assert.equal(skillExcerpt(text,"show",["--section","9",sha]),"## Same\r\nC");
  assert.throws(()=>skillExcerpt(text+"!","show",["--section","2",sha]));
  assert.throws(()=>skillExcerpt(text,"show",["--section","5",sha]));
});
