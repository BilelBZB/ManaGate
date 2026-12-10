// Mana Gate vs Context Mode, both as persistent MCP servers on identical scenarios.
//
// node benchmarks/native/mcp-persistent.mjs --rust=<mana[.exe]> [--repo=<git checkout with local edits>] [--runs=20]
//   [--context-mode=<unpacked context-mode package dir> --context-node=<node >= 24.15>
//    --context-agent=<agent> (default codex)] [--out=<report.json>]
//
// For each server: cold start (spawn → initialize → tools/list), first call of each scenario,
// then `runs` warm calls (p50/p95). CPU seconds and peak memory are the server process totals at
// the end (the commands' own child processes are not included, for either side). Delivered
// tokens are o200k_base on the text content returned. Quality is the recall of facts derived
// from Git itself for the same command (paths, abbreviated commit ids, branch), so it does not
// depend on either tool's format. A tool error stops the run: an error message is never scored.
//
// Local only: no provider call, no network. Mana Gate gets a fresh MANA_HOME; Context Mode a
// fresh data dir, HOME and USERPROFILE. Nothing is installed and nothing is deleted.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encode } from "gpt-tokenizer/encoding/o200k_base";

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../..");
const rust = arg("rust") && path.resolve(arg("rust"));
if (!rust || !fs.existsSync(rust)) throw new Error("--rust=<mana binary> is required");
const runs = Number(arg("runs", "20"));
const contextMode = arg("context-mode");
const contextNode = arg("context-node", process.execPath);
const contextAgent = arg("context-agent", "codex");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mana-mcp-persistent-"));
// Default scenario repository: a shared clone of this checkout's HEAD inside the work dir, with a
// few edits so `git status` and `git diff` have real content. --repo uses a checkout as it is.
function scenarioRepo() {
  if (arg("repo")) return path.resolve(arg("repo"));
  const dir = path.join(work, "repo");
  const r = spawnSync("git", ["clone", "--quiet", "--shared", root, dir], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error("git clone: " + r.stderr);
  const edit = (file, change) => { const f = path.join(dir, file); fs.writeFileSync(f, change(fs.readFileSync(f, "utf8"))); };
  edit("native/src/value.rs", (t) => t + "\n// benchmark edit\n");
  edit("native/src/reuse.rs", (t) => t.replace(/\n/, "\n// benchmark edit\n"));
  edit("src/cli/usage.ts", (t) => t.split("\n").slice(1).join("\n"));
  fs.writeFileSync(path.join(dir, "BENCH_NOTES.md"), "untracked benchmark file\n");
  return dir;
}
const repo = scenarioRepo();
const tokens = (text) => encode(text).length;
const pct = (values, p) => {
  const s = [...values].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10;
};
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const lines = (text) => text.split("\n").map((l) => l.trimEnd()).filter(Boolean);

// Scenarios and the facts each delivery must keep, computed from Git with machine formats.
const branch = git("rev-parse", "--abbrev-ref", "HEAD").trim();
// Only commands both servers accept: the Mana Gate MCP allow-list (security.rs
// allowed_via_mcp) is not widened for the benchmark.
const scenarios = [
  { name: "git status", command: "git", args: ["status"],
    facts: [branch, ...lines(git("status", "--porcelain=v1", "-uall")).map((l) => l.slice(3).replace(/^.* -> /, ""))] },
  { name: "git diff", command: "git", args: ["diff"],
    facts: lines(git("diff", "--numstat")).map((l) => l.split("\t")[2]) },
  { name: "git show --stat", command: "git", args: ["show", "--stat", "HEAD"],
    facts: [git("rev-parse", "--short=7", "HEAD").trim(), ...lines(git("show", "--numstat", "--format=", "HEAD")).map((l) => l.split("\t")[2])] },
  { name: "git log --oneline", command: "git", args: ["log", "--oneline", "--no-decorate"],
    facts: lines(git("log", "--format=%h")) },
  { name: "rg pub fn", command: "rg", args: ["-n", "pub fn", "native/src"],
    facts: [...new Set(lines(spawnSync("rg", ["-l", "pub fn", "native/src"], { cwd: repo, encoding: "utf8", windowsHide: true }).stdout ?? "").map((f) => f.replace(/\\/g, "/")))] },
];
const raw = (s) => spawnSync(s.command, s.args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true }).stdout ?? "";
const recall = (text, facts) => {
  if (!facts.length) return 1;
  const normalized = text.replace(/\\/g, "/");
  return facts.filter((f) => normalized.includes(f)).length / facts.length;
};

function usage(pid) {
  if (!pid) return { cpuSeconds: null, peakMiB: null };
  try {
    if (process.platform === "linux") {
      const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
      return { cpuSeconds: Number(((Number(stat[11]) + Number(stat[12])) / 100).toFixed(3)),
        peakMiB: Number((Number(/VmHWM:\s+(\d+)/.exec(status)[1]) / 1024).toFixed(1)) };
    }
    if (process.platform === "win32") {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-Command",
        `$p=Get-Process -Id ${pid};@{cpu=$p.TotalProcessorTime.TotalSeconds;rss=$p.PeakWorkingSet64/1MB}|ConvertTo-Json -Compress`],
        { encoding: "utf8", windowsHide: true });
      const j = JSON.parse(r.stdout.trim());
      return { cpuSeconds: Number(j.cpu.toFixed(3)), peakMiB: Number(j.rss.toFixed(1)) };
    }
  } catch {}
  return { cpuSeconds: null, peakMiB: null };
}

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");

async function measure(label, transportSpec, tool, argsFor) {
  const started = process.hrtime.bigint();
  const transport = new StdioClientTransport({ ...transportSpec, cwd: repo, stderr: "ignore" });
  const client = new Client({ name: "mana-mcp-persistent", version: "1" });
  await client.connect(transport);
  const listed = (await client.listTools()).tools.map((t) => t.name);
  const coldStartMs = Number(process.hrtime.bigint() - started) / 1e6;
  if (!listed.includes(tool)) throw new Error(`${label}: ${tool} not listed (${listed.join(",")})`);
  const call = async (s) => {
    const t = process.hrtime.bigint();
    const r = await client.callTool({ name: tool, arguments: argsFor(s) });
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    if (r.isError) throw new Error(`${label} ${tool} error: ${text.slice(0, 300)}`);
    return { ms, text };
  };
  // First call: the content the agent receives. Repeats of an identical command: Mana Gate
  // answers "unchanged=<previous result id>" when the output did not change (the content is
  // already in the agent's context), so quality is judged on the first call and the repeat
  // shape is reported separately.
  const rows = [];
  for (const s of scenarios) {
    const first = await call(s);
    const warm = [];
    let last = first;
    for (let i = 0; i < runs; i++) { last = await call(s); warm.push(last.ms); }
    rows.push({ scenario: s.name, facts: s.facts.length,
      first: { ms: Math.round(first.ms * 10) / 10, deliveredTokens: tokens(first.text), recall: Number(recall(first.text, s.facts).toFixed(4)) },
      repeat: { p50ms: pct(warm, 50), p95ms: pct(warm, 95), deliveredTokens: tokens(last.text),
        recall: Number(recall(last.text, s.facts).toFixed(4)), unchangedReference: /\bunchanged=[A-Z0-9]+/.test(last.text),
        identicalToFirst: first.text === last.text } });
  }
  const server = usage(transport.pid);
  await client.close();
  return { label, tools: listed.length, coldStartMs: Math.round(coldStartMs * 10) / 10, server, scenarios: rows };
}

const report = { format: "mana.mcp-persistent.v1", platform: `${process.platform}-${process.arch}`, node: process.version,
  repo, head: git("rev-parse", "HEAD").trim(), runs, rawTokens: {}, servers: [] };
// Warm Git and the file cache before either server (twice), so the first measured call of
// neither side pays the fresh clone's first index refresh.
for (let i = 0; i < 2; i++) for (const s of scenarios) report.rawTokens[s.name] = tokens(raw(s));

const order = arg("order", "mana-first");
const jobs = [];
const manaHome = path.join(work, "mana-home");
fs.mkdirSync(manaHome, { recursive: true });
jobs.push(() => measure("Mana Gate",
  { command: rust, args: ["mcp"], env: { ...process.env, MANA_HOME: manaHome, NO_COLOR: "1" } },
  "mana_run", (s) => ({ command: s.command, args: s.args, cwd: repo })));

if (contextMode) {
  const data = path.join(work, "context-mode");
  fs.mkdirSync(data, { recursive: true });
  const quote = (a) => /^[A-Za-z0-9_./:=@%+~-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'";
  jobs.push(() => measure("Context Mode",
    { command: contextNode, args: [path.join(path.resolve(contextMode), "server.mjs"), "--agent", contextAgent],
      env: { ...process.env, CONTEXT_MODE_DATA_DIR: data, HOME: data, USERPROFILE: data, NO_COLOR: "1" } },
    "ctx_execute", (s) => ({ language: "shell", code: [s.command, ...s.args].map(quote).join(" ") })));
  report.contextMode = { package: path.resolve(contextMode), agent: contextAgent };
}

if (order === "context-first") jobs.reverse();
report.order = order;
for (const job of jobs) report.servers.push(await job());

const out = arg("out");
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
console.error(`work dir kept: ${work}`);
