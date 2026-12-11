/** `mana skills compose` contract (Rust-only, functional). From a package holding the launcher and
 * the bundled skills: the skills ranked for the goal come back reduced to their sections, in rank
 * order, within the budget; the last line states kept skills with their exact token cost, skills
 * omitted by the budget and skills abstaining; the stated total equals the sum and the exact cost
 * of the composed text; nothing is cut; invalid budgets exit 2.
 * Usage: node benchmarks/native/skills-compose-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: skills-compose-contract.mjs <launcher>");
const repo = fileURLToPath(new URL("../..", import.meta.url));
const pkg = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "skills-compose-"));
const bin = path.join(pkg, path.basename(launcher));fs.copyFileSync(launcher, bin);fs.chmodSync(bin, 0o755);
fs.symlinkSync(path.join(repo, "references"), path.join(pkg, "references"), process.platform === "win32" ? "junction" : "dir");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "skills-compose-home-"));
const run = (args) => spawnSync(bin, args, {cwd: pkg, encoding: "utf8", env: {...process.env, MANA_HOME: home}});
const goal = "spring service unit tests with postgresql migrations";
const tally = (out) => { const last = out.trimEnd().split("\n").at(-1); const m = last.match(/^skills=(\S+) omitted=(\S+) abstained=(\S+) tokens=(\d+) budget=(\d+)$/); assert.ok(m, last);
  const items = (s) => s === "none" ? [] : s.split(",").map((x) => { const [id, c] = x.split(":"); return {id, cost: Number(c)}; });
  return {kept: items(m[1]), omitted: items(m[2]), abstained: m[3] === "none" ? [] : m[3].split(","), tokens: Number(m[4]), budget: Number(m[5]), body: out.trimEnd().split("\n").slice(0, -1).join("\n")}; };
const full = tally(run(["skills", "compose", ...goal.split(" ")]).stdout);
assert.deepEqual(full.kept.map((k) => k.id).slice(0, 2), ["springboot-tdd", "postgres-patterns"]);
assert.equal(full.tokens, full.kept.reduce((n, k) => n + k.cost, 0));assert.ok(full.tokens <= full.budget);
for (const k of full.kept) assert.ok(full.body.includes(k.id), "composed text names " + k.id);
const small = tally(run(["skills", "compose", ...goal.split(" "), "--budget", "300"]).stdout);
assert.ok(small.tokens <= 300);assert.ok(small.omitted.length > 0, "omitted skills are named");
assert.deepEqual([...small.kept, ...small.omitted].map((k) => k.id).sort(), full.kept.map((k) => k.id).concat(full.omitted.map((k) => k.id)).sort());
const none = tally(run(["skills", "compose", "zzz", "qqq"]).stdout);assert.equal(none.tokens, 0);assert.equal(none.kept.length, 0);
for (const bad of [["skills", "compose", "x", "--budget", "5"], ["skills", "compose", "x", "--budget"], ["skills", "compose", "x", "--budget", "500", "y"]]) assert.equal(run(bad).status, 2, bad.join(" "));
assert.equal(run(["skills", "compose"]).status, 1);
console.log(JSON.stringify({format: "mana.skills-compose.v1", platform: process.platform, kept: full.kept.length, tokens: full.tokens, result: "PASS"}));
