import type {selectSkillSections} from "./skill-sections.js";

type Selection = Awaited<ReturnType<typeof selectSkillSections>>;

/** Emit a versioned header, then verbatim UTF-8 passages in the order and lengths it declares. */
export function compactSkillSelection(result: Selection): string {
  const identity = {format: "mana.skill.v1", skill: result.skill, sha256: result.sha256,
    mode: result.mode, fullCommand: result.fullCommand};
  if (result.mode === "abstain") return JSON.stringify(identity) + "\n";
  if (result.mode === "full") {
    return JSON.stringify({...identity, lines: [result.start, result.end]}) + "\n" + result.text;
  }

  const coordinates = (p: {start: number; end: number; text: string}) =>
    ({lines: [p.start, p.end], bytes: Buffer.byteLength(p.text, "utf8")});
  const passages = result.passages.map(p => ({...coordinates(p),
    headings: p.headings.map(h => [h.line, h.title])}));
  const header = {...identity, passages, constraints: result.constraints.map(coordinates)};
  const bodies = [...result.passages, ...result.constraints].map(p => p.text);
  return [JSON.stringify(header) + "\n", ...bodies].join("");
}
