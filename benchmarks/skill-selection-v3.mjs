/** Measure the compact selector on the frozen third holdout. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {readSkill} from "../dist/core/tools/skills.js";
import {selectSkillSections} from "../dist/core/tools/skill-sections.js";
import {compactSkillSelection} from "../dist/core/tools/skill-envelope.js";
import {verifyEnvelope} from "./skill-envelope-contract.mjs";

const fixture = new URL("./fixtures/oj4-control-v3.json", import.meta.url);
const bytes = await readFile(fixture);
const sha256 = createHash("sha256").update(bytes).digest("hex");
assert.equal(sha256, (await readFile(new URL(fixture.href + ".sha256"), "utf8")).split(/\s/)[0]);
const rows = [];
for (const {id,skill,goal,sections,critical} of JSON.parse(bytes)) {
  const body = await readSkill(skill);
  assert.ok(critical.every(fact => body.includes(fact)), id);
  const selection = await selectSkillSections(skill,body,goal);
  const wire = compactSkillSelection(selection);
  verifyEnvelope(wire, selection);
  const lines = body.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const passages = selection.mode === "sections" ? selection.passages : [];
  const constraints = selection.mode === "sections" ? selection.constraints : [];
  for (const p of [...passages,...constraints]) assert.equal(p.text,lines.slice(p.start-1,p.end).join(""),id);
  if (selection.mode === "full") assert.equal(selection.text,body,id);
  const missing = selection.mode === "full" ? [] : critical.filter(fact => ![...passages,...constraints].some(p=>p.text.includes(fact)));
  const topics = selection.mode === "full" ? sections.length : sections.filter(t=>passages.some(p=>p.title===t)).length;
  const complete = await countTokens(selection.fullCommand) + await countTokens(body);
  const direct = await countTokens("mana skills select " + skill + " --multi --compact " + goal) + await countTokens(wire);
  const extra = (missing.length || topics < sections.length) ? complete : 0;
  rows.push({id,mode:selection.mode,direct,extra,complete,topics,expected:sections.length,missing,critical:critical.length});
}
const sum = f => rows.reduce((n,r)=>n+f(r),0);
const reference = {rows,critical:[sum(r=>r.critical-r.missing.length),sum(r=>r.critical)],
  fullReplies:rows.filter(r=>r.mode==="full").length,net:sum(r=>r.direct+r.extra),complete:sum(r=>r.complete)};
console.log(JSON.stringify({sha256,reference},null,2));
