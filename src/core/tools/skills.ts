import { readFile } from "node:fs/promises";

/** Expose selected source instructions only on explicit request. */
const profiles = [
  {id:"springboot-tdd",tags:"java spring maven unit tests",file:"ecc/skills/springboot-tdd/SKILL.md"},
  {id:"postgres-patterns",tags:"postgresql sql database migrations",file:"ecc/skills/postgres-patterns/SKILL.md"},
  {id:"webapp-testing",tags:"angular typescript browser tests playwright",file:"anthropic-skills/skills/webapp-testing/SKILL.md"},
  {id:"code-review",tags:"git debug review pull request",file:"claude-plugins/plugins/code-review/commands/code-review.md"},
];

/** Return metadata only, without executing any upstream instructions. */
export function findSkills(query:string) {
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return profiles.filter(p=>terms.every(t=>(p.id+" "+p.tags).includes(t))).map(({id,tags})=>({id,tags}));
}

/** Read one reviewed profile by exact identifier from the bundled snapshots. */
export async function readSkill(id:string) {
  const p=profiles.find(p=>p.id===id);
  if (!p) throw new Error("Unknown skill identifier");
  return readFile(new URL("../../../references/upstream/snapshots/"+p.file,import.meta.url),"utf8");
}
