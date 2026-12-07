/** Format regression on the two opened controls. The selector runs once per question. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {readSkill} from "../dist/core/tools/skills.js";
import {selectSkillSections} from "../dist/core/tools/skill-sections.js";
import {compactSkillSelection} from "../dist/core/tools/skill-envelope.js";
import {verifyEnvelope} from "./skill-envelope-contract.mjs";

const reports = [];
for (const name of ["oj4-section-control", "oj4-multi-control"]) {
  const url = new URL("./fixtures/" + name + ".json", import.meta.url);
  const bytes = await readFile(url);
  const digest = createHash("sha256").update(bytes).digest("hex");
  assert.equal(digest, (await readFile(new URL(url.href + ".sha256"), "utf8")).split(/\s/)[0]);
  const rows = [];
  for (const q of JSON.parse(bytes)) {
    const goal = q.goal ?? q.question;
    const body = await readSkill(q.skill);
    const selection = await selectSkillSections(q.skill, body, goal);
    const compact = compactSkillSelection(selection);
    verifyEnvelope(compact, selection);
    const base = "mana skills select " + q.skill + " --multi ";
    const full = await countTokens(selection.fullCommand) + await countTokens(body);
    const legacy = await countTokens(base + goal) + await countTokens(JSON.stringify(selection) + "\n");
    const formatted = await countTokens(base + "--compact " + goal) + await countTokens(compact);
    const titles = q.sections ?? (q.section ? [q.section] : []);
    const visible = selection.mode === "sections" ? [...selection.passages, ...selection.constraints].map(p => p.text) :
      selection.mode === "full" ? [body] : [];
    const critical = q.critical ?? [];
    const found = critical.filter(f => visible.some(text => text.includes(f))).length;
    const missing = selection.mode !== "full" && titles.some(t => !selection.passages?.some(s => s.title === t));
    const recall = (missing || found < critical.length) ? full : 0;
    rows.push({id:q.id ?? rows.length + 1, mode:selection.mode, legacy, compact:formatted, full, simulatedRecall:recall,
      annotatedCritical:q.critical ? critical.length : null, visibleCritical:q.critical ? found : null});
  }
  const sum = key => rows.reduce((total,row) => total + row[key],0);
  reports.push({name,sha256:digest,rows,exactRoundTrips:rows.length,direct:{json:sum("legacy"),compact:sum("compact")},
    includingSimulatedRecalls:{json:sum("legacy")+sum("simulatedRecall"),compact:sum("compact")+sum("simulatedRecall")},
    allFull:sum("full"),abstentions:rows.filter(r=>r.mode==="abstain").length});
}
console.log(JSON.stringify({encoding:"o200k_base",kind:"format-regression",reports},null,2));