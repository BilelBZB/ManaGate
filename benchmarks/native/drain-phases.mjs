/**
 * Split the cost of bounding a descendant that inherited the capture pipes.
 *
 * One capture per row: the leader spawns a descendant which holds stdout and stderr for
 * `--descendant` ms, while the capture deadline is far away (30 s). Three phases are timed:
 *
 * - `startupMs`: spawn of the capture process until the descendant announces itself. This is
 *   Node and the laboratory binary loading, and the fixture compiling nothing; no Mana logic.
 * - `waitAndStopMs`: that announcement until the capture process has exited. This is what the
 *   drain actually costs: the grace, then killing the tree and draining both pipes to EOF.
 * - `totalMs`: the two together, which is what a wall-clock measurement of the whole process sees.
 *
 * The case is run at several graces. `waitAndStopMs` should be the grace plus a constant, so the
 * intercept of that line is the stop cost and the slope is the wait. A grace of zero cannot serve
 * as the baseline: the tree would be killed before the descendant has announced itself.
 *
 * The descendant announcement is a proxy for the leader exiting: with EARLY=1 the leader spawns
 * and returns immediately, so the two are within a scheduling quantum of each other.
 *
 * Usage: node benchmarks/native/drain-phases.mjs <mana-representation-lab> [--descendant 12000]
 */
import assert from "node:assert/strict";
import {spawn, spawnSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {fileURLToPath} from "node:url";

const binary = path.resolve(process.argv[2]);
const flag = process.argv.indexOf("--descendant");
const descendantMs = flag < 0 ? 12000 : Number(process.argv[flag + 1]);
assert.ok(Number.isSafeInteger(descendantMs) && descendantMs > 0, "Expected --descendant <ms>");

const work = await fs.mkdtemp(path.join(os.tmpdir(), "mana-drain-phases-"));
const repo = path.join(work, "repo"), home = path.join(work, "store");
await fs.mkdir(repo);
const fake = path.join(repo, process.platform === "win32" ? "gcc.exe" : "gcc");
const source = fileURLToPath(new URL("./fixtures/process_tree.rs", import.meta.url));
const build = spawnSync("rustc", ["--edition=2021", source, "-o", fake], {cwd: work, encoding: "utf8"});
assert.equal(build.status, 0, build.stderr);
const env = {...process.env, MANA_HOME: home, LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: path.join(work, "config"), MANA_NATIVE_SESSION: "DRAINPHASE"};
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
env[pathKey] = repo + path.delimiter + env[pathKey];

/** One capture. `grace` is the MANA_NATIVE_DRAIN_MS to apply, or undefined for the built-in default. */
async function probe(name, grace) {
  const ready = path.join(work, name + "-ready"), late = path.join(work, name + "-late");
  const started = path.join(work, name + "-started");
  const begin = performance.now();
  const child = spawn(binary, ["capture", "store", "gcc", "--version"], {cwd: repo, env: {...env,
    MANA_NATIVE_TIMEOUT_MS: "30000", ...grace === undefined ? {} : {MANA_NATIVE_DRAIN_MS: String(grace)},
    DESCENDANT_MS: String(descendantMs), EARLY: "1", STARTED: started, READY: ready, LATE: late},
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true});
  let stderr = "";
  child.stderr.on("data", (b) => (stderr += b));
  const closed = new Promise((resolve, reject) => {child.once("close", resolve); child.once("error", reject);});
  let announced;
  for (let i = 0; i < 1500 && announced === undefined; i++) {
    if (await fs.stat(ready).catch(() => null)) announced = performance.now();
    else await delay(2);
  }
  assert.ok(announced !== undefined, name + " descendant did not start: " + stderr);
  const exit = await closed;
  const end = performance.now();
  await delay(descendantMs + 500);
  return {
    name, graceMs: grace ?? 2000, exit,
    startupMs: Math.round(announced - begin),
    waitAndStopMs: Math.round(end - announced),
    totalMs: Math.round(end - begin),
    descendantSurvived: Boolean(await fs.stat(late).catch(() => null)),
    redacted: stderr.includes("SQLSTATE 42P01 token=[REDACTED]"),
  };
}

const rows = [];
for (const grace of [2000, 1000, 500]) rows.push(await probe("grace-" + grace, grace));
// waitAndStopMs = grace + stop. Each row gives one estimate of the stop; they must agree.
const stops = rows.map((row) => row.waitAndStopMs - row.graceMs);
const reference = rows[0];
console.log(JSON.stringify({
  scope: "one capture per row, 30 s deadline, descendant holding both inherited pipes; no network",
  node: process.version, platform: process.platform, descendantMs, rows,
  stopOnlyMs: {perGrace: stops, max: Math.max(...stops)},
  waitOnlyMs: reference.graceMs,
  budgetMs: reference.graceMs + 500,
  withinBudget: rows.every((row) => row.waitAndStopMs <= row.graceMs + 500),
  allInterrupted: rows.every((row) => row.exit === 124 && !row.descendantSurvived && row.redacted),
}, null, 2));
await fs.rm(work, {recursive: true, force: true}).catch(() => undefined);
