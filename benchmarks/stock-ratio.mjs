/**
 * Paired control-versus-Mana comparison on the stock project's three failing gates.
 *
 * `stock-output-reference.mjs` runs one sample of each arm in sequence, which makes its absolute
 * token counts sensitive to anything that moved on the host: a Maven release, the length of the
 * trial directory's path, an npm version. Comparing those absolutes against a run recorded on
 * another day therefore measures the environment as much as the code.
 *
 * This benchmark pairs instead. Each round runs the control (arm A, no Mana component at all) and
 * Mana (arm D, the adaptive TypeScript path) back to back on the same tree, so the environment is
 * common to both, and reports the ratio Mana/control per round. The verdict is on the median of
 * those ratios against the recorded one: a ratio that did not grow means Mana still removes the
 * same share of the output, whatever the absolutes did.
 *
 * Every round also re-checks that the arm preserved the fixture's diagnostic, its expected value
 * and its exit code, so a cheaper ratio can never be bought by losing evidence.
 *
 * Usage: node benchmarks/stock-ratio.mjs <rtk v0.49.0 binary> [--rounds 5]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

const project = fileURLToPath(new URL("../", import.meta.url));
const rtk = path.resolve(process.argv[2]);
const flag = process.argv.indexOf("--rounds");
const rounds = flag < 0 ? 5 : Number(process.argv[flag + 1]);
assert.ok(Number.isSafeInteger(rounds) && rounds >= 2 && rounds <= 20, "Expected --rounds 2..20");

/** Ratios recorded by the reference run, Mana over control, for each gate. */
const recorded = {
  spring: {control: 1810, mana: 237},
  angular: {control: 221, mana: 221},
  sql: {control: 594, mana: 594},
};
/** A ratio is allowed to grow by this much before it counts as a regression. */
const tolerance = 0.03;

const prep = spawnSync(process.execPath, ["benchmarks/prepare-stock.mjs", "--share-deps"], {cwd: project, encoding: "utf8"});
if (prep.status !== 0) throw Error(prep.stderr);
const {trial, revision} = JSON.parse(prep.stdout);
const logs = await fs.mkdtemp(path.join(project, ".tmp-dist", "stock-ratio-"));

const checks = {
  spring: [/StockControllerTest/, /expected:<0> but was:<-3>/, /Tests run: 4, Failures: 1/],
  angular: [/Unknown/, /'0'/, /acceptance\.mjs/],
  sql: [/over/, /-3/, /unknown/, /null/, /expected/i],
};

/** One gate under one arm, in its own Mana home so no round can see another's evidence. */
async function cell(task, arm, round) {
  const storage = path.join(logs, task + arm + round);
  await fs.mkdir(storage, {recursive: true});
  const env = {...process.env, MANA_BENCH_RTK: rtk, MANA_BENCH_CLI: path.join(project, "dist/cli/index.js"),
    MANA_BENCH_ARM: arm, MANA_HOME: storage, RTK_DB_PATH: path.join(storage, "rtk.db"),
    RTK_RECALL_DB: path.join(storage, "recall.db"), CLAUDE_CONFIG_DIR: path.join(storage, "claude")};
  const started = performance.now();
  const run = spawnSync(process.execPath, ["check.mjs", task], {cwd: trial, env, encoding: "utf8", timeout: 180000, windowsHide: true});
  const text = (run.stdout ?? "") + "\n" + (run.stderr ?? "");
  const preserved = checks[task].every((check) => check.test(text));
  assert.ok(run.status === 1 && preserved, task + " " + arm + " round " + round + " lost the fixture diagnostic or exit code");
  return {tokens: await countTokens(text), ms: Math.round(performance.now() - started)};
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const tasks = [];
for (const task of Object.keys(recorded)) {
  const samples = [];
  for (let round = 0; round < rounds; round++) {
    // Alternating within the round: whatever drifts on this host drifts for both arms.
    const order=round%2?["D","A"]:["A","D"];
    const pair={};
    for(const arm of order)pair[arm]=await cell(task,arm,round);
    const {A:control,D:mana}=pair;
    samples.push({round, control: control.tokens, mana: mana.tokens, ratio: mana.tokens / control.tokens,
      controlMs: control.ms, manaMs: mana.ms});
  }
  const ratio = median(samples.map((s) => s.ratio));
  const reference = recorded[task].mana / recorded[task].control;
  tasks.push({task, samples,
    controlTokens: median(samples.map((s) => s.control)),
    manaTokens: median(samples.map((s) => s.mana)),
    ratio: Math.round(ratio * 10000) / 10000,
    recordedRatio: Math.round(reference * 10000) / 10000,
    ratioChangePercent: Math.round(1000 * (ratio / reference - 1)) / 10,
    withinTolerance: ratio <= reference * (1 + tolerance)});
}

console.log(JSON.stringify({
  scope: "paired control (arm A, no Mana) and Mana (arm D) per round on the same tree; local only, no model",
  fixture: revision, rounds, tolerancePercent: tolerance * 100,
  node: process.version, platform: process.platform,
  tasks, pass: tasks.every((t) => t.withinTolerance),
}, null, 2));
if (!tasks.every((t) => t.withinTolerance)) process.exitCode = 1;
