import test from "node:test";
import assert from "node:assert/strict";
import {selectSkillSections} from "../src/core/tools/skill-sections.js";

test("multi-goal results preserve exact source, marked restrictions, CRLF and nonoverlapping sections",async()=>{
  const text=["# Task","## Preparation","Important:","Use the approved inputs only.","","## Dependencies","Requires a local copy.","","## Render tiles","Use the rasterizer.","## Check colors","Use the swatches.","## Other","Unrelated padded material. ".repeat(600)].join("\r\n");
  const reply=await selectSkillSections("demo",text,"Render tiles? Check colors? Render tiles?");
  assert.equal(reply.mode,"sections");
  if(reply.mode!=="sections")assert.fail();
  assert.deepEqual(reply.passages.map(p=>p.title),["Render tiles","Check colors"]);
  assert.ok(reply.constraints.some(r=>r.text.includes("Use the approved inputs only.")));
  assert.ok(reply.constraints.some(r=>r.text.includes("Requires a local copy.")));
  const lines=text.match(/[^\n]*\n|[^\n]+$/g)!;
  for(const p of [...reply.constraints,...reply.passages])assert.equal(p.text,lines.slice(p.start-1,p.end).join(""));
  const missing=await selectSkillSections("demo",text,"Render tiles? Lunar geodesy?");
  assert.equal(missing.mode,"full");if(missing.mode==="full")assert.equal(missing.text,text);
  assert.equal((await selectSkillSections("demo",text,"Lunar geodesy?")).mode,"abstain");
  await assert.rejects(selectSkillSections("demo",text,"x".repeat(513)));
});
