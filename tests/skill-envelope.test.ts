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
  const shown = {skill: identity.skill, sha256_16: "a".repeat(16)};
  assert.deepEqual(JSON.parse(single.slice(0, firstLF)), {...shown,format: "mana.skill.v2", mode: "sections",
    passages: [{lines: [2,3],bytes: Buffer.byteLength(text),headings: [[1,"A"],[2,"☃"]]}],
    constraints: [{lines: [5,5],bytes: Buffer.byteLength(notice)}]});
  assert.equal(single.slice(firstLF + 1),text + notice);
  const full = compactSkillSelection({...identity,mode: "full",start: 1,end: 3,text});
  assert.equal(full.slice(full.indexOf("\n") + 1),text);
  const abstain = compactSkillSelection({...identity,mode: "abstain"});
  // Abstention keeps the explicit way to the full document; elsewhere it is implied by `skill`.
  assert.deepEqual(JSON.parse(abstain), {...shown,format: "mana.skill.v2",mode: "abstain",fullCommand: identity.fullCommand});
  assert.ok(!JSON.parse(full.slice(0, full.indexOf("\n"))).fullCommand);
  const custom = compactSkillSelection({...identity,fullCommand: "mana skills show other",mode: "full",start: 1,end: 3,text});
  assert.equal(JSON.parse(custom.slice(0, custom.indexOf("\n"))).fullCommand, "mana skills show other");
  // The full revision is never displayed in the compact header.
  for (const frame of [single, full, abstain]) assert.ok(!frame.includes("a".repeat(17)));
});
