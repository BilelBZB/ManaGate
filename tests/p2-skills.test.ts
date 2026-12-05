import assert from "node:assert/strict";
import test from "node:test";
import {promises as fs} from "node:fs";
import path from "node:path";
import os from "node:os";
import {discoverSkills,openSkill} from "../src/core/tools/local-skills.js";
test("skills require explicit, current, unambiguous admission and body retrieval",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-skills-"));
  const text="---\nname: build-check\ndescription: Maven test verification\n---\nCHECK_BODY\n";
  const file=path.join(root,"skills","build-check","SKILL.md");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,text);
  const hits=await discoverSkills(root,"Maven test verification");
  assert.equal(hits[0]?.id,"build-check");assert.ok(!JSON.stringify(hits).includes("CHECK_BODY"));
  assert.match(await openSkill(root,"build-check",hits[0]!.revision),/CHECK_BODY/);
  await fs.appendFile(file,"changed");await assert.rejects(openSkill(root,"build-check",hits[0]!.revision));
  const other=path.join(root,".agents","skills","build-check");await fs.mkdir(other,{recursive:true});await fs.writeFile(path.join(other,"SKILL.md"),text);
  assert.deepEqual(await discoverSkills(root,"Maven test verification"),[]);
});
