import assert from "node:assert/strict";
import test from "node:test";
import {compactSkillSelection} from "../src/core/tools/skill-envelope.js";

test("compact skill frames preserve source bytes, coordinates and revision across formats", () => {
  const identity = {skill: "synthetic", sha256: "a".repeat(64), fullCommand: "mana skills show synthetic"};
  const text = '## ☃\r\n{"mode":"full"}\r\n';
  const notice = "Éviter 🚫";
  const single = compactSkillSelection({...identity, mode: "sections", passages: [
    {start: 2, end: 3, title: "☃", headings: [{line: 1,title: "A"},{line: 2,title: "☃"}], text}
  ], constraints: [{start: 5,end: 5,text: notice}]});
  const firstLF = single.indexOf("\n");
  assert.deepEqual(JSON.parse(single.slice(0, firstLF)), {...identity,format: "mana.skill.v1", mode: "sections",
    passages: [{lines: [2,3],bytes: Buffer.byteLength(text),headings: [[1,"A"],[2,"☃"]]}],
    constraints: [{lines: [5,5],bytes: Buffer.byteLength(notice)}]});
  assert.equal(single.slice(firstLF + 1),text + notice);
  const full = compactSkillSelection({...identity,mode: "full",start: 1,end: 3,text});
  assert.equal(full.slice(full.indexOf("\n") + 1),text);
  const abstain = compactSkillSelection({...identity,mode: "abstain"});
  assert.deepEqual(JSON.parse(abstain), {...identity,format: "mana.skill.v1",mode: "abstain"});
});
