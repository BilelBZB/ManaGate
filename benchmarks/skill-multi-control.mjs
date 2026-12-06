/** Evaluate both selectors on the precommitted control. Expected answers never enter the product. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {readSkill} from "../dist/core/tools/skills.js";
import {selectSkillSection,selectSkillSections} from "../dist/core/tools/skill-sections.js";
const control=new URL("./fixtures/oj4-multi-control.json",import.meta.url),bytes=await readFile(control);
const sha256=createHash("sha256").update(bytes).digest("hex");
assert.equal(sha256,(await readFile(new URL(control.href+".sha256"),"utf8")).split(/\s/)[0]);
const modes={};
for(const mode of ["single","multi"]){
  const rows=[];
  for(const {id,skill,goal,sections,critical} of JSON.parse(bytes)){
    const body=await readSkill(skill),lines=body.match(/[^\n]*\n|[^\n]+$/g)??[];
    for(const fact of critical)assert.ok(body.includes(fact),id);
    const reply=mode==="multi"?await selectSkillSections(skill,body,goal):await selectSkillSection(skill,body,goal);
    assert.equal(reply.sha256,createHash("sha256").update(body).digest("hex"));
    const passages=reply.passages??(reply.section?[reply.section]:[]);
    for(const p of [...passages,...reply.constraints??[]])assert.equal(p.text,lines.slice(p.start-1,p.end).join(""),id);
    if(reply.mode==="full")assert.equal(reply.text,body);
    const visible=reply.mode==="full"?[reply.text]:[...passages,...reply.constraints??[]].map(p=>p.text);
    const relevant=sections.filter(title=>passages.some(p=>p.title===title)).length;
    const seen=critical.filter(f=>visible.some(t=>t.includes(f))).length;
    const required=sections.length>0&&reply.mode!=="full"&&(relevant<sections.length||seen<critical.length);
    const cost=await countTokens("mana skills select "+skill+(mode==="multi"?" --multi ":" ")+goal)+await countTokens(JSON.stringify(reply)+"\n");
    const complete=await countTokens(reply.fullCommand)+await countTokens(body);
    rows.push({id,mode:reply.mode??(passages.length?"sections":"abstain"),selected:passages.length,relevant,expected:sections.length,seen,critical:critical.length,readFullIfMissing:required,cost,complete});
  }
  const sum=f=>rows.reduce((n,r)=>n+f(r),0),direct=sum(r=>r.cost),net=sum(r=>r.cost+(r.readFullIfMissing?r.complete:0)),full=sum(r=>r.complete);
  modes[mode]={rows,sectionRecall:[sum(r=>r.relevant),sum(r=>r.expected)],sectionPrecision:[sum(r=>r.relevant),sum(r=>r.selected)],
    criticalDirect:[sum(r=>r.seen),sum(r=>r.critical)],completeDelivered:rows.filter(r=>r.mode==="full").length,
    extraFullReadsSimulated:rows.filter(r=>r.readFullIfMissing).length,correctAbstentions:rows.filter(r=>r.mode==="abstain"&&!r.expected).length,
    criticalAfterSimulatedRecall:[sum(r=>r.readFullIfMissing?r.critical:r.seen),sum(r=>r.critical)],
    directTokens:direct,netSimulatedTokens:net,allFullTokens:full,netRatio:net/full,
    meanPerQuestionRatio:sum(r=>(r.cost+(r.readFullIfMissing?r.complete:0))/r.complete)/rows.length};
}
console.log(JSON.stringify({sha256,encoding:"o200k_base",modes},null,2));
