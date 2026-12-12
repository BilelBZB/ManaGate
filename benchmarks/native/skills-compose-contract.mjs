/**
 * Native-only skills composition contract. Expected selections come from fixed goals
 * and whole per-skill compact replies. Count stdout separately with gpt-tokenizer.
 * Usage: node benchmarks/native/skills-compose-contract.mjs <native launcher>
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {checkComposition, skillsFixture} from "./skills-compose-check.mjs";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.statSync(launcher).isFile(), "Usage: skills-compose-contract.mjs <launcher>");
const {run, mana, sha256} = skillsFixture(launcher, "skills-compose-");
const spring = "springboot-tdd", web = "webapp-testing", sql = "postgres-patterns";
const rows = [];

function scenario(goal, ids) {
  const words = goal.split(" ");
  const ranked = ids.map((id) => {
    const raw = mana(["skills", "select", id, "--multi", "--compact", ...words]);
    const header = JSON.parse(raw.split("\n")[0]);
    assert.equal(header.skill, id);
    return {id, wire: header.mode === "abstain" ? null : raw};
  });
  return (expectedIds, budget) => {
    const args = ["skills", "compose", ...words];
    if (budget !== undefined) args.push("--budget", String(budget));
    const out = mana(args);
    const result = checkComposition(out, budget ?? 1500, ranked, expectedIds);
    rows.push(result);
    return {...result, out, ranked};
  };
}

const regular = scenario("spring service unit tests with postgresql migrations", [spring, sql, web]);
const full = regular([spring, sql]);
assert.deepEqual(full.abstained, [web]);
const small = regular([spring], 300);
assert.deepEqual(small.omitted.map((k) => k.id), [sql]);
regular([], 64);
const none = scenario("zzz qqq", [])([]);
assert.equal(none.tokens, 0);
assert.ok(none.delivered > 0);

// java-double, historical overflow: 297 for the first selection, 323 for the old complete reply.
const java = scenario("Where should a test fix its application profile? How do I plan the red, green and refactor stages of the workflow?", [spring, web]);
for (const budget of [299, 300, 301]) {
  const row = java([], budget);
  assert.deepEqual(row.omitted.map((k) => k.id), [spring, web]);
  assert.equal(row.omitted[0].cost, 297);
}
const first = java([spring], 500);
const both = java([spring, web], 1500);
for (const [limit, below, fits] of [[first.delivered, [], [spring]], [both.delivered, [spring], [spring, web]]]) {
  java(below, limit - 1);
  const exact = java(fits, limit);
  assert.equal(exact.delivered, limit);
  assert.ok(exact.out.includes('@ActiveProfiles("test")') && exact.out.includes("Refactor"));
  java(fits, limit + 1);
  // A correct parts tally cannot excuse even a one-token overflow of the complete reply.
  const overflow = exact.out.replace(" budget=" + limit + " ", " budget=" + (limit - 1) + " ");
  assert.throws(() => checkComposition(overflow, limit - 1, exact.ranked, fits), /complete reply exceeds budget/);
}
java([spring, web], 20000);

// A large first choice must not starve a lower-ranked skill that fits intact.
const later = scenario("playwright test application profile and workflow", [web, spring])([spring], 300);
assert.deepEqual(later.omitted.map((k) => k.id), [web]);
const unicode = scenario("The page is an HTML file. Where should I get selectors before invoking Playwright? à 🦀", [web])([web], 1500);
assert.match(unicode.out, /[^\x00-\x7f]/);
assert.ok(unicode.out.includes("Read HTML file directly to identify selectors"));

const help = mana(["help", "skills"]);
for (const text of ["tokens=", "delivered=", "64..20000", "final newline", "exit 1"]) assert.ok(help.includes(text), text);
for (const tail of [["5"], ["63"], ["20001"], [], ["500", "y"]]) {
  const r = run(["skills", "compose", "x", "--budget", ...tail]);
  assert.equal(r.status, 2, tail.join(" "));
  assert.equal(r.stdout, "");
}
assert.equal(run(["skills", "compose"]).status, 1);
console.log(JSON.stringify({format: "mana.skills-compose.v2", platform: process.platform, launcher: sha256,
  kept: full.kept.length, tokens: full.tokens, delivered: full.delivered, cases: rows.length,
  exactLimits: [first.delivered, both.delivered], overflowDetected: true, rows, result: "PASS"}));
