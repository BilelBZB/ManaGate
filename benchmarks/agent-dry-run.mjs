/**
 * R3 agent quality benchmark — dry run, zero provider call (docs/r2c/BENCH_AGENT_R3.md).
 *
 * 1. Verifier controls on real stock task repositories (benchmarks/prepare-stock.mjs):
 *    - negative: the unfixed task must FAIL each check;
 *    - positive: the reference solution must PASS;
 *    - wrong correction: a plausible but wrong fix must FAIL (SQL: NULL handling lost;
 *      Angular: null shown as "null" instead of Unknown; Spring: Math.abs hides over-reservation);
 *    Checks that cannot run here (Maven Central unreachable, missing toolchain) are reported
 *    NOT EXECUTED with their cause, never as passed.
 * 2. Simulated campaign rows for arms A–G (success from the verdicts above, plus injected
 *    failures: unfinished task, regression, critical fact lost, malformed provider counters),
 *    summarized by the native `mana benchmark` (Rust): it must refuse invalid rows and count
 *    only accepted successes in the cost per success.
 *
 * Usage: node benchmarks/agent-dry-run.mjs <mana-launcher> [--out=<report.json>]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: agent-dry-run.mjs <mana-launcher>");
const root = process.cwd();
const prepare = (reference) => {
  const r = spawnSync(process.execPath, ["benchmarks/prepare-stock.mjs", "--external", ...(reference ? ["--reference"] : [])], {encoding: "utf8"});
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
};
const copy = (from) => { const to = fs.mkdtempSync(path.join(os.tmpdir(), "stock-wrong-")); fs.cpSync(from, to, {recursive: true}); return to; };
const npm = (dir) => spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["ci", "--no-audit", "--no-fund"], {cwd: path.join(dir, "ui"), encoding: "utf8", shell: process.platform === "win32"});
const check = (dir, task) => {
  const r = spawnSync(process.execPath, ["check.mjs", task], {cwd: dir, encoding: "utf8", env: {...process.env, MANA_BENCH_ARM: "A"}, maxBuffer: 1 << 26});
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  if (/Could not transfer artifact|Non-resolvable parent POM|command not found|ENOENT/.test(out)) return {verdict: "NOT EXECUTED", cause: (out.match(/Could not transfer artifact[^\n]*|Non-resolvable parent POM[^\n]*|ENOENT[^\n]*/)?.[0] ?? "toolchain").slice(0, 160)};
  return {verdict: r.status === 0 ? "PASS" : "FAIL"};
};

const unfixed = prepare(false), reference = prepare(true);
for (const t of [unfixed, reference]) assert.equal(npm(t.trial).status, 0, "npm ci");
const wrong = copy(unfixed.trial);
fs.writeFileSync(path.join(wrong, "availability.sql"), fs.readFileSync(path.join(wrong, "availability.sql"), "utf8")
  .replace("SELECT sku, on_hand - reserved AS available", "SELECT sku, GREATEST(0, COALESCE(on_hand,0) - COALESCE(reserved,0)) AS available"));
// Angular wrong fix: the reference test against null becomes a test against undefined, so a
// null availability is shown as "null" instead of "Unknown".
const component = path.join(wrong, "ui", "stock.component.ts");
const fixedComponent = fs.readFileSync(path.join(reference.trial, "ui", "stock.component.ts"), "utf8");
const mutated = fixedComponent.replace("this.available !== null", "this.available !== undefined");
const angularWrong = mutated !== fixedComponent;
if (angularWrong) fs.writeFileSync(component, mutated);
// Spring wrong fix: an absolute value hides over-reservation (2 on hand, 5 reserved → 3, not 0).
const controller = path.join(wrong, "src", "main", "java", "bench", "StockController.java");
const springSource = fs.readFileSync(controller, "utf8");
const springWrong = springSource.includes("onHand - reserved") && springSource !== springSource.replace("onHand - reserved", "Math.abs(onHand - reserved)");
if (springWrong) fs.writeFileSync(controller, springSource.replace("onHand - reserved", "Math.abs(onHand - reserved)"));
const controls = {};
for (const task of ["spring", "angular", "sql"]) {
  controls[task] = {negative: check(unfixed.trial, task), positive: check(reference.trial, task),
    wrongFix: task === "sql" || (task === "angular" && angularWrong) || (task === "spring" && springWrong) ? check(wrong, task) : {verdict: "NOT EXECUTED", cause: "no wrong fix defined for this task"}};
}
const expectations = [];
for (const [task, c] of Object.entries(controls)) {
  if (c.negative.verdict !== "NOT EXECUTED") expectations.push([task + " negative", c.negative.verdict === "FAIL"]);
  if (c.positive.verdict !== "NOT EXECUTED") expectations.push([task + " positive", c.positive.verdict === "PASS"]);
  if (c.wrongFix.verdict !== "NOT EXECUTED") expectations.push([task + " wrong fix", c.wrongFix.verdict === "FAIL"]);
}

// 2. Simulated campaign rows, summarized natively.
const revision = unfixed.revision;
const base = {revision, gate: "stock-verifier-v1", model: "dry-run", effort: "none", cached: null, reasoning: null, retrieval: null,
  peakContext: null, cpuMs: null, peakRssBytes: null, diskBytes: null};
const rows = [];
const arms = ["A", "B", "C", "D", "E", "F", "G"];
for (const task of ["sql", "angular"]) for (let repeat = 1; repeat <= 3; repeat++) for (const [i, arm] of arms.entries()) {
  // Injected outcomes: arm D leaves the task unfinished on repeat 2, arm E introduces a regression
  // on repeat 3, arm F loses a critical fact on repeat 1; others succeed as the verified reference.
  const unfinished = arm === "D" && repeat === 2, regression = arm === "E" && repeat === 3, lost = arm === "F" && repeat === 1;
  rows.push({...base, task, arm, repeat, success: !unfinished && controls[task].positive.verdict === "PASS",
    regressions: regression ? 1 : 0, criticalLost: lost ? 1 : 0,
    input: 20000 - i * 1500 + repeat * 100, output: 2000 + i * 50, turns: 10 + i, tools: 8 + i, wallMs: 60000 + i * 1000});
}
const rowsFile = path.join(os.tmpdir(), `agent-dry-run-${process.pid}.jsonl`);
fs.writeFileSync(rowsFile, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const summary = spawnSync(launcher, ["benchmark", rowsFile], {encoding: "utf8"});
assert.equal(summary.status, 0, summary.stderr);
const groups = JSON.parse(summary.stdout);
const malformedFile = path.join(os.tmpdir(), `agent-dry-run-bad-${process.pid}.jsonl`);
fs.writeFileSync(malformedFile, JSON.stringify({...rows[0], cached: rows[0].input + 1}) + "\n");
const malformed = spawnSync(launcher, ["benchmark", malformedFile], {encoding: "utf8"});
expectations.push(["cached tokens above input are refused", malformed.status !== 0]);
const duplicateFile = path.join(os.tmpdir(), `agent-dry-run-dup-${process.pid}.jsonl`);
fs.writeFileSync(duplicateFile, [rows[0], rows[0]].map((r) => JSON.stringify(r)).join("\n") + "\n");
expectations.push(["duplicate trials are refused", spawnSync(launcher, ["benchmark", duplicateFile], {encoding: "utf8"}).status !== 0]);
const armOf = (g, a) => g.arms.find((x) => x.arm === a);
for (const g of groups) {
  const d = armOf(g, "D"), e = armOf(g, "E"), f = armOf(g, "F");
  const t = g.group[0];
  expectations.push([t + " unfinished task counted as a failure (arm D)", d?.successes === 2 && d?.runs === 3]);
  expectations.push([t + " regression counted (arm E)", e?.regressions === 1]);
  expectations.push([t + " lost critical fact counted (arm F)", f?.criticalLost === 1]);
  expectations.push([t + " failed trials raise the cost per accepted task (arm D)", d.tokensPerAcceptedTask > armOf(g, "A").tokensPerAcceptedTask]);
  expectations.push([t + " arm G summarized", armOf(g, "G")?.runs === 3]);
  // A run with a regression or a lost critical fact is not accepted: its tokens count, its success does not.
  const perRun = (x) => x.measurements.reduce((n, m) => n + m.input + m.output, 0);
  expectations.push([t + " regression excludes the trial from acceptance (arm E)", Math.abs(e.tokensPerAcceptedTask - perRun(e) / 2) < 1]);
  expectations.push([t + " lost critical fact excludes the trial from acceptance (arm F)", Math.abs(f.tokensPerAcceptedTask - perRun(f) / 2) < 1]);
}
const report = {format: "mana.agent-dry-run.v1", platform: process.platform, providerCalls: 0, revision, controls,
  summary: groups.map((g) => ({group: g.group, arms: g.arms})), expectations: expectations.map(([name, ok]) => ({name, ok})),
  result: expectations.every(([, ok]) => ok) ? "PASS" : "FAIL"};
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({result: report.result, controls, expectations: report.expectations}));
process.exitCode = report.result === "PASS" ? 0 : 1;
