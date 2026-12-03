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
  const meta=profiles.map(({id,tags})=>({id,tags}));
  if (!query.trim()) return meta;
  const terms=[...new Set(query.toLowerCase().match(/[\p{L}\d]+/gu)??[])];
  const scores=new Map(meta.map(p=>[p,0]));
  for (const term of terms) {
    const matched=meta.filter(p=>(p.id+" "+p.tags).split(/[ -]/).some(word=>word===term || term.length>=4 && word.startsWith(term)));
    const weight=Math.log1p(meta.length/(matched.length||1));
    for (const p of matched) scores.set(p,scores.get(p)!+weight);
  }
  return meta.filter(p=>scores.get(p)!>0).sort((a,b)=>scores.get(b)!-scores.get(a)!);
}

/** Read one reviewed profile by exact identifier from the bundled snapshots. */
export async function readSkill(id:string) {
  const p=profiles.find(p=>p.id===id);
  if (!p) throw new Error("Unknown skill identifier");
  return readFile(new URL("../../../references/upstream/snapshots/"+p.file,import.meta.url),"utf8");
}
