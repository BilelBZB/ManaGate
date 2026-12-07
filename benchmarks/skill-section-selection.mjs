/** Evaluate the committed holdout. Only the skill and the question enter the selector. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {readSkill} from "../dist/core/tools/skills.js";
import {selectSkillSection,skillExcerpt} from "../dist/core/tools/skill-sections.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const fixture=new URL("./fixtures/oj4-section-control.json",import.meta.url);
const bytes=await readFile(fixture);
const sha256=createHash("sha256").update(bytes).digest("hex");
assert.equal(sha256,(await readFile(new URL(fixture.href+".sha256"),"utf8")).split(/\s/)[0]);
const rows=[];
for(const {skill,question,section:expected} of JSON.parse(bytes)){
  const body=await readSkill(skill);
  const selected=await selectSkillSection(skill,body,question);
  const section=selected.section;
  if(section)assert.equal(section.text,skillExcerpt(body,"show",["--section",String(section.start),selected.sha256]));
  const fullTokens=await countTokens(selected.fullCommand)+await countTokens(body);
  const selectTokens=await countTokens("mana skills select "+skill+" "+question)+await countTokens(JSON.stringify(selected)+"\n");
  rows.push({skill,expected,returned:section?.title??null,fullTokens,selectTokens});
}
const matched=rows.filter(r=>r.returned&&r.expected===r.returned).length,returned=rows.filter(r=>r.returned).length,relevant=rows.filter(r=>r.expected).length;
const sum=fn=>rows.reduce((n,r)=>n+fn(r),0);
console.log(JSON.stringify({sha256,matched,returned,relevant,precision:returned?matched/returned:null,recall:matched/relevant,
  at256Tokens:{sectionHits:rows.filter(r=>r.returned&&r.returned===r.expected&&r.selectTokens<=256).length,completeDocuments:rows.filter(r=>r.fullTokens<=256).length},
  abstentions:rows.length-returned,correctAbstentions:rows.filter(r=>!r.expected&&!r.returned).length,
  fullCallsExecuted:0,localTokens:{complete:sum(r=>r.fullTokens),select:sum(r=>r.selectTokens),
  selectPlusFullForEveryMiss:sum(r=>r.selectTokens+(r.expected&&r.returned!==r.expected?r.fullTokens:0))},rows},null,2));
