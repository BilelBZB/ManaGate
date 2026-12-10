#!/usr/bin/env node
// Position-by-position differential of two graph-impact-rules dumps (MANA_IMPACT_DUMP) taken on
// the same corpus: node graph-impact-diff.mjs <reference.jsonl> <candidate.jsonl>
// Fails when a position the reference answered exactly is lost (new refusal or different text)
// or when the candidate diverges from the oracle anywhere. The oracle text must be identical in
// both dumps (same oracle perimeter).
import fs from "node:fs";
const load = (f) => new Map(fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((d) => [d.key, d]));
const [ref, cand] = process.argv.slice(2).map(load);
const lost = [], refusals = [], divergent = [], oracleChanged = [], gained = [], missing = [];
for (const [key, r] of ref) if (!cand.has(key)) missing.push(key);
for (const [key, c] of cand) {
  const r = ref.get(key);
  if (r && r.oracle !== c.oracle) oracleChanged.push(key);
  if (c.oracle === "REFUSED") { if (c.native !== "REFUSED") divergent.push(key); continue; }
  if (c.native !== "REFUSED" && c.native !== c.oracle) divergent.push(key);
  if (!r) continue;
  const wasExact = r.native === r.oracle, isExact = c.native === c.oracle;
  if (wasExact && !isExact) (c.native === "REFUSED" ? refusals : lost).push(key);
  if (!wasExact && isExact) gained.push(key);
}
const report = { format: "mana.graph-impact-diff.v1", positions: cand.size, lost: lost.length, newRefusals: refusals.length,
  divergent: divergent.length, oracleChanged: oracleChanged.length, missingPositions: missing.length, gained: gained.length,
  examples: { lost: lost.slice(0, 10), newRefusals: refusals.slice(0, 10), divergent: divergent.slice(0, 10), oracleChanged: oracleChanged.slice(0, 10), missing: missing.slice(0, 10) } };
console.log(JSON.stringify(report));
if (lost.length || refusals.length || divergent.length || oracleChanged.length || missing.length) process.exitCode = 1;
