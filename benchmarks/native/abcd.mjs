#!/usr/bin/env node
// Mana Gate R6 final benchmark, arms A/B/C/D (docs/r2c/MIGRATION_RUST_ONLY.md, "Banc A/B/C/D").
// A: native tools without Mana Gate. B: hybrid Mana Gate (mana-hybrid-reference, TypeScript CLI).
// C: Rust Mana Gate (one executable). D: third-party tools (RTK) where the comparison makes sense.
// Local only: no provider call, no network. Every arm gets its own fresh MANA_HOME.
//
// node benchmarks/native/abcd.mjs --rust=<mana[.exe]> [--hybrid=<checkout with dist/cli/index.js>]
//   [--rtk=<rtk[.exe]>] [--corpus=<git repository>] [--runs=10] [--impact=<file:line:col>]
//   [--package=<extracted native package dir>] [--out=<report.json>]
// Token counts use o200k_base (gpt-tokenizer) on what each arm prints: local delivered tokens,
// not provider savings. CPU and peak memory come from one extra wrapped run per scenario
// (Linux: getrusage of the child through python3; Windows: polled PeakWorkingSet64 and
// TotalProcessorTime, an approximation). Unavailable measurements are reported as null.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encode } from "gpt-tokenizer/encoding/o200k_base";
import YAML from "yaml";

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../..");
const runs = Number(arg("runs", "10"));
const rust = arg("rust");
const hybrid = arg("hybrid");
const rtk = arg("rtk");
if (!rust) throw new Error("--rust=<mana binary> is required");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mana-abcd-"));
const tokens = (text) => encode(text).length;
const pct = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))].toFixed(1)) : null;
};

// A synthetic, deterministic corpus unless one is given: two commits, enough files for Graph.
function corpus() {
  const given = arg("corpus");
  if (given) return path.resolve(given);
  const dir = path.join(work, "corpus");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  for (let i = 0; i < 40; i++) {
    fs.writeFileSync(path.join(dir, "src", `m${i}.ts`),
      `export interface S${i} { value${i}: number }\nexport function use${i}(s: S${i}) { return s.value${i} + ${i}; }\n` +
      (i ? `import { use${i - 1} } from "./m${i - 1}.js";\nexport const chain${i} = use${i - 1};\n` : ""));
  }
  git("add", "-A");
  git("-c", "user.name=bench", "-c", "user.email=bench@example.invalid", "commit", "-qm", "base");
  for (let i = 0; i < 40; i += 3) fs.appendFileSync(path.join(dir, "src", `m${i}.ts`), `export const extra${i} = ${i};\n`);
  git("-c", "user.name=bench", "-c", "user.email=bench@example.invalid", "commit", "-qam", "change");
  return dir;
}
const repo = corpus();

const home = (arm) => {
  const dir = path.join(work, `home-${arm}-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(dir);
  return dir;
};
const arms = {
  A: { label: "native tools", wrap: (cmd, args) => [cmd, args] },
  ...(hybrid ? { B: { label: "Mana Gate hybrid", wrap: (cmd, args) => [process.execPath, [path.join(hybrid, "dist", "cli", "index.js"), ...cmd]].map((x, i) => i ? [...x, ...args] : x), mana: (args) => [process.execPath, [path.join(hybrid, "dist", "cli", "index.js"), ...args]] } } : {}),
  C: { label: "Mana Gate Rust", mana: (args) => [rust, args] },
  ...(rtk ? { D: { label: "RTK", rtk: true } } : {}),
};

function execute(file, args, env, input) {
  const started = process.hrtime.bigint();
  const r = spawnSync(file, args, { cwd: repo, env, input, encoding: "utf8", maxBuffer: 256 << 20, windowsHide: true });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return { ms, status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// One wrapped run for CPU seconds and peak resident memory (MiB).
function resources(file, args, env) {
  if (process.platform === "win32") {
    const ps = `$psi=New-Object Diagnostics.ProcessStartInfo;$psi.FileName=$env:B_FILE;` +
      `foreach($a in ($env:B_ARGS|ConvertFrom-Json)){$psi.ArgumentList.Add($a)};$psi.WorkingDirectory=$env:B_CWD;` +
      `$psi.UseShellExecute=$false;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true;` +
      `$p=[Diagnostics.Process]::Start($psi);$o=$p.StandardOutput.ReadToEndAsync();$e=$p.StandardError.ReadToEndAsync();` +
      `$peak=0;while(!$p.HasExited){try{$peak=[Math]::Max($peak,$p.PeakWorkingSet64)}catch{};Start-Sleep -Milliseconds 2};` +
      `$p.WaitForExit();@{cpu=$p.TotalProcessorTime.TotalSeconds;rss=$peak/1MB}|ConvertTo-Json -Compress`;
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", ps], {
      encoding: "utf8", windowsHide: true,
      env: { ...env, B_FILE: file, B_ARGS: JSON.stringify(args), B_CWD: repo },
    });
    try { const j = JSON.parse(r.stdout.trim()); return { cpuSeconds: Number(j.cpu.toFixed(3)), peakMiB: Number(j.rss.toFixed(1)) }; } catch { return { cpuSeconds: null, peakMiB: null }; }
  }
  const py = "import json,resource,subprocess,sys;a=json.loads(sys.argv[1]);" +
    "subprocess.run(a,cwd=sys.argv[2],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);" +
    "u=resource.getrusage(resource.RUSAGE_CHILDREN);print(json.dumps({'cpu':u.ru_utime+u.ru_stime,'rss':u.ru_maxrss/1024}))";
  const r = spawnSync("python3", ["-I", "-c", py, JSON.stringify([file, ...args]), repo], { encoding: "utf8", env });
  try { const j = JSON.parse(r.stdout); return { cpuSeconds: Number(j.cpu.toFixed(3)), peakMiB: Number(j.rss.toFixed(1)) }; } catch { return { cpuSeconds: null, peakMiB: null }; }
}

function scenario(name, commandFor, { warmup = 1 } = {}) {
  const out = { scenario: name, arms: {} };
  for (const [key, arm] of Object.entries(arms)) {
    const spec = commandFor(key, arm);
    if (!spec) continue;
    const env = { ...process.env, MANA_HOME: home(key), NO_COLOR: "1" };
    for (let i = 0; i < warmup; i++) execute(spec[0], spec[1], env);
    const samples = [];
    let last;
    for (let i = 0; i < runs; i++) { last = execute(spec[0], spec[1], env); samples.push(last.ms); }
    out.arms[key] = {
      p50ms: pct(samples, 50), p95ms: pct(samples, 95), status: last.status,
      outputBytes: Buffer.byteLength(last.stdout + last.stderr), outputTokens: tokens(last.stdout + last.stderr),
      ...resources(spec[0], spec[1], env),
    };
  }
  return out;
}

const live = [["git status", "git", ["status"]], ["git log", "git", ["log", "-n", "30", "--stat"]],
  ["git diff", "git", ["diff", "HEAD~1"]], ["git ls-files", "git", ["ls-files"]]];
const report = { format: "mana.abcd.v1", platform: process.platform, arch: process.arch, runs, corpus: repo,
  arms: Object.fromEntries(Object.entries(arms).map(([k, a]) => [k, a.label])), live: [], graph: [], fixtures: {}, sizes: {} };

for (const [name, cmd, args] of live) {
  report.live.push(scenario(name, (key, arm) => key === "A" ? [cmd, args] : arm.mana ? arm.mana(["run", "--", cmd, ...args])
    : arm.rtk ? [rtk, [cmd, ...args]] : null));
}

// Graph: cold index (fresh home each run), warm index, map, search and an optional impact.
for (const key of Object.keys(arms).filter((k) => arms[k].mana)) {
  const arm = arms[key];
  const cold = [];
  for (let i = 0; i < runs; i++) {
    const [f, a] = arm.mana(["graph", "index"]);
    cold.push(execute(f, a, { ...process.env, MANA_HOME: home(key) }).ms);
  }
  const env = { ...process.env, MANA_HOME: home(key), ...(key === "C" ? { MANA_EXPERIMENTAL_GRAPH_IMPACT: "1" } : {}) };
  const [fi, ai] = arm.mana(["graph", "index"]);
  execute(fi, ai, env);
  const warm = [];
  for (let i = 0; i < runs; i++) warm.push(execute(fi, ai, env).ms);
  const timed = (args) => { const [f, a] = arm.mana(args); const s = []; let r; for (let i = 0; i < runs; i++) { r = execute(f, a, env); s.push(r.ms); } return { p50ms: pct(s, 50), p95ms: pct(s, 95), status: r.status, outputTokens: tokens(r.stdout) }; };
  const impact = arg("impact");
  report.graph.push({ arm: key, indexColdP50ms: pct(cold, 50), indexWarmP50ms: pct(warm, 50),
    map: timed(["graph", "map", "use value chain", "800"]), search: timed(["graph", "search", "use"]),
    ...(impact ? { impact: timed(["graph", "impact", ...impact.split(":")]) } : {}), ...resources(fi, ai, { ...env, MANA_HOME: home(key) }) });
}

// Critical-information retention on the captured fixtures, through the repository's own fixture
// harness (benchmarks/run-fixtures.ts compiled by `tsc -p tsconfig.test.json` into .tmp-test):
// A returns the raw output; B reduces with the hybrid checkout's TypeScript reducers; C reduces
// with the Rust binary through the harness's qualification-binary path. Same workspaces, report
// dates and critical.yaml checks (validateFixture) for every arm.
const harness = async (checkout) => {
  const file = path.join(checkout, ".tmp-test", "benchmarks", "run-fixtures.js");
  if (!fs.existsSync(file)) return null;
  return import(new URL("file:///" + file.replace(/\\/g, "/").replace(/^\/+/, "")).href);
};
const own = await harness(root);
const fixtures = path.join(root, "benchmarks", "fixtures");
if (!own) report.fixtures = { error: "compile the harness first: node node_modules/typescript/bin/tsc -p tsconfig.test.json" };
else {
  const sides = { A: null, ...(hybrid ? { B: await harness(hybrid) } : {}), C: own };
  for (const [key, mod] of Object.entries(sides)) {
    if (key === "B" && !mod) { report.fixtures.B = { error: "hybrid .tmp-test/benchmarks/run-fixtures.js missing" }; continue; }
    let preserved = 0, expected = 0, failing = 0, rawTokens = 0, deliveredTokens = 0, reducerMs = 0;
    const failures = [];
    for (const name of fs.readdirSync(fixtures).sort()) {
      const dir = path.join(fixtures, name);
      if (!fs.existsSync(path.join(dir, "critical.yaml"))) continue;
      const config = YAML.parse(fs.readFileSync(path.join(dir, "fixture.yaml"), "utf8")) ?? {};
      const critical = YAML.parse(fs.readFileSync(path.join(dir, "critical.yaml"), "utf8")) ?? {};
      const raw = ["raw.stdout", "raw.stderr"].map((f) => fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "").join("\n");
      let reduced = raw, evidence = raw;
      if (key !== "A") {
        const g = await mod.runFixture(dir, config, key === "C" ? rust : undefined);
        reduced = g.reduced; evidence = g.evidence; reducerMs += g.reducerMs ?? 0;
      }
      rawTokens += tokens(raw);
      deliveredTokens += tokens(reduced);
      const v = own.validateFixture(evidence, reduced, critical);
      const total = (critical.must_include ?? []).length + (critical.must_match ?? []).length;
      expected += total;
      preserved += Math.round((v.recall ?? 0) * total);
      if (v.failures.length) { failing++; failures.push(`${name}: ${v.failures.slice(0, 2).join("; ")}`); }
    }
    report.fixtures[key] = { preserved, expected, failingFixtures: failing, rawTokens, deliveredTokens, reducerMs: Math.round(reducerMs), failures: failures.slice(0, 20) };
  }
}

const size = (p) => { try { const s = fs.statSync(p); if (!s.isDirectory()) return s.size; return fs.readdirSync(p).reduce((t, e) => t + size(path.join(p, e)), 0); } catch { return null; } };
report.sizes = { rustBinary: size(rust), nativePackage: arg("package") ? size(arg("package")) : null,
  hybridDist: hybrid ? size(path.join(hybrid, "dist")) : null, hybridNodeModules: hybrid ? size(path.join(hybrid, "node_modules")) : null,
  rtkBinary: rtk ? size(rtk) : null };

const out = arg("out");
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
