import type {selectSkillSections} from "./skill-sections.js";

type Selection = Awaited<ReturnType<typeof selectSkillSections>>;

/**
 * Emit a versioned header, then verbatim UTF-8 passages in the order and lengths it declares.
 *
 * `mana.skill.v2` shows the skill revision as `sha256_16`, the first 16 hex characters of the
 * body's SHA-256, for the reader only. The full digest is never replaced by it: `mana skills
 * sections <id>` prints the full SHA-256 first, and `mana skills show <id> --section <line>
 * <sha256>` accepts only the full digest (a prefix is refused).
 *
 * `fullCommand` is omitted when it is exactly `mana skills show <skill>` (the reader rebuilds it
 * from `skill`), except on abstention, where it stays as the explicit way to the full document.
 */
export function compactSkillSelection(result: Selection): string {
  const implied = result.fullCommand === "mana skills show " + result.skill && result.mode !== "abstain";
  const identity = {format: "mana.skill.v2", skill: result.skill, sha256_16: result.sha256.slice(0, 16),
    mode: result.mode, ...(implied ? {} : {fullCommand: result.fullCommand})};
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
