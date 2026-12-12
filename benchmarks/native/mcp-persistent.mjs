// Mana Gate vs Context Mode, both as persistent MCP servers on identical scenarios.
//
// node benchmarks/native/mcp-persistent.mjs --rust=<mana[.exe]> [--repo=<checkout>|--revision=<full SHA>] [--runs=20]
//   [--context-mode=<unpacked context-mode package dir> --context-node=<node >= 24.15>
//    --context-agent=<agent> (default codex)] [--order=mana-first|context-first] [--out=<report.json>]
//
// Per server: cold start (spawn → initialize → tools/list), first call of each scenario, then
// `runs` identical calls (p50/p95).
//
// Quality is the recall of facts computed by Git or rg themselves in machine formats (paths,
// abbreviated commit ids, branch). Every reference command must exit 0 and every fact list
// must be non-empty: a failed reference stops the run instead of scoring 100 % on nothing.
// A reply that points to earlier results instead of repeating them (`unchanged=<id>`,
// `[↑nL same as result <id>…]`) is scored on its text plus the content of those results, and
// only if they were delivered earlier in the same session.
//
// Content follow-up (rg): the matched lines themselves, retrieved file by file with the same
// tools, with their recall and cumulative tokens; recovering the text costs about the raw size.
//
// Follow-up retrieval: when the first call misses facts, the benchmark retrieves them with the
// server's own search tool (Mana Gate `mana_result_grep`, Context Mode `ctx_search`), guided by
// the missing facts, and reports the cumulative calls, tokens and time to reach the final recall.
// The guidance is an upper bound on what an agent could recover; it is labelled as such.
//
// Resources: CPU and peak memory of the server process itself, and separately its child
// processes (Linux: CPU of waited children from /proc, peak RSS of descendants sampled every
// 2 ms during calls, a lower bound; other platforms: null).
//
// Isolation: both servers get the same minimal environment (PATH and the system variables a
// process needs on Windows), a fresh HOME/USERPROFILE/APPDATA, an empty global Git config and
// no other variable from the caller (no tokens, credentials or agent settings). Local only: no
// provider call, no network. Nothing is installed and nothing is deleted.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encode } from "gpt-tokenizer/encoding/o200k_base";
import { foundFacts, foundLines, lineEvidence, manaContentRequests, rgReference, statusHeader } from "./mcp-persistent-facts.mjs";

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rust = arg("rust") && path.resolve(arg("rust"));
if (!rust || !fs.existsSync(rust)) throw new Error("--rust=<mana binary> is required");
const runs = Number(arg("runs", "20"));
const contextMode = arg("context-mode");
const contextNode = arg("context-node", process.execPath);
const contextAgent = arg("context-agent", "codex");
const revision = arg("revision");
if (revision !== undefined && (arg("repo") || !/^[0-9a-f]{40}$/.test(revision))) {
  throw new Error("--revision needs a full SHA and is exclusive with --repo");
}
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "mana-mcp-persistent-"));
const tokens = (text) => encode(text, { disallowedSpecial: new Set() }).length;
const pct = (values, p) => {
  const s = [...values].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10;
};
const round = (v) => Math.round(v * 10) / 10;

// Minimal environment shared by both servers and by the reference commands.
const isolatedHome = path.join(work, "home");
fs.mkdirSync(isolatedHome, { recursive: true });
const emptyGitConfig = path.join(work, "gitconfig");
fs.writeFileSync(emptyGitConfig, "[user]\n\tname = bench\n\temail = bench@example.invalid\n");
const keep = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "COMSPEC", "PATHEXT", "SystemDrive", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "LANG", "LC_ALL"];
const baseEnv = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
Object.assign(baseEnv, {
  HOME: isolatedHome, USERPROFILE: isolatedHome, APPDATA: path.join(isolatedHome, "AppData", "Roaming"),
  LOCALAPPDATA: path.join(isolatedHome, "AppData", "Local"), TEMP: path.join(work, "tmp"), TMP: path.join(work, "tmp"),
  TMPDIR: path.join(work, "tmp"), GIT_CONFIG_GLOBAL: emptyGitConfig, GIT_CONFIG_NOSYSTEM: "1", NO_COLOR: "1", LC_ALL: "C",
});
for (const dir of [baseEnv.APPDATA, baseEnv.LOCALAPPDATA, baseEnv.TEMP]) fs.mkdirSync(dir, { recursive: true });

function exec(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, env: baseEnv, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });
  if (r.error) throw new Error(`${command} ${args.join(" ")}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} exited ${r.status}: ${(r.stderr ?? "").slice(0, 300)}`);
  return r.stdout;
}

// Default scenario repository: a shared clone of this checkout's HEAD inside the work dir, with a
// few edits so `git status` and `git diff` have real content. --repo uses a checkout as it is.
function scenarioRepo() {
  if (arg("repo")) return path.resolve(arg("repo"));
  const dir = path.join(work, "repo");
  exec("git", ["clone", "--quiet", "--shared", ...(revision ? ["--no-checkout"] : []), root, dir], work);
  if (revision) {
    exec("git", ["checkout", "--quiet", "--detach", revision], dir);
    if (exec("git", ["rev-parse", "HEAD"], dir).trim() !== revision) throw new Error("Wrong fixture revision");
  }
  const edit = (file, change) => { const f = path.join(dir, file); fs.writeFileSync(f, change(fs.readFileSync(f, "utf8"))); };
  edit("native/src/value.rs", (t) => t + "\n// benchmark edit\n");
  edit("native/src/reuse.rs", (t) => t.replace(/\n/, "\n// benchmark edit\n"));
  edit("src/cli/usage.ts", (t) => t.split("\n").slice(1).join("\n"));
  fs.writeFileSync(path.join(dir, "BENCH_NOTES.md"), "untracked benchmark file\n");
  return dir;
}
const repo = scenarioRepo();
const git = (...args) => exec("git", args, repo);
const lines = (text) => text.split("\n").map((l) => l.trimEnd()).filter(Boolean);

// Only commands both servers accept: the Mana Gate MCP allow-list (security.rs
// allowed_via_mcp) is not widened for the benchmark.
const branch = git("branch", "--show-current").trim();
const header = statusHeader(branch, git("status"));
const rg = rgReference(exec("rg", ["-l", "pub fn", "native/src"], repo), exec("rg", ["-n", "pub fn", "native/src"], repo));
if (revision === "ec3a0230f2634d92ba9d3c133667c74aefcc6975" && (rg.facts.length !== 87 || rg.content.size !== 481)) {
  throw new Error(`Frozen rg reference changed: ${rg.facts.length} files, ${rg.content.size} lines`);
}
const scenarios = [
  { name: "git status", command: "git", args: ["status"],
    facts: [header, ...lines(git("status", "--porcelain=v1", "-uall")).map((l) => l.slice(3).replace(/^.* -> /, ""))] },
  { name: "git diff", command: "git", args: ["diff"],
    facts: lines(git("diff", "--numstat")).map((l) => l.split("\t")[2]) },
  { name: "git show --stat", command: "git", args: ["show", "--stat", "HEAD"],
    facts: [git("rev-parse", "--short=7", "HEAD").trim(), ...lines(git("show", "--numstat", "--format=", "HEAD")).map((l) => l.split("\t")[2])] },
  { name: "git log --oneline", command: "git", args: ["log", "--oneline", "--no-decorate"],
    facts: lines(git("log", "--format=%h")) },
  { name: "rg pub fn", command: "rg", args: ["-n", "pub fn", "native/src"], ...rg },
];
for (const s of scenarios) {
  s.facts = [...new Set(s.facts.filter(Boolean))];
  if (!s.facts.length) throw new Error(`${s.name}: no reference facts (the reference command produced nothing)`);
}
const found = (text, facts) => foundFacts(text, facts, header);
const recall = (text, facts) => found(text, facts).length / facts.length;

function procUsage(pid) {
  if (!pid || process.platform !== "linux") return null;
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
    return { cpuSeconds: (Number(stat[11]) + Number(stat[12])) / 100, childCpuSeconds: (Number(stat[13]) + Number(stat[14])) / 100,
      peakMiB: Number(/VmHWM:\s+(\d+)/.exec(status)[1]) / 1024 };
  } catch { return null; }
}
function serverUsage(pid) {
  const linux = procUsage(pid);
  if (linux) return { cpuSeconds: Number(linux.cpuSeconds.toFixed(2)), peakMiB: round(linux.peakMiB) };
  if (process.platform === "win32" && pid) {
    try {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-Command",
        `$p=Get-Process -Id ${pid};@{cpu=$p.TotalProcessorTime.TotalSeconds;rss=$p.PeakWorkingSet64/1MB}|ConvertTo-Json -Compress`],
        { encoding: "utf8", windowsHide: true });
      const j = JSON.parse(r.stdout.trim());
      return { cpuSeconds: Number(j.cpu.toFixed(3)), peakMiB: Number(j.rss.toFixed(1)) };
    } catch {}
  }
  return { cpuSeconds: null, peakMiB: null };
}
// Peak RSS of the server's descendants, sampled (Linux only; short-lived children can be missed).
function descendantSampler(pid) {
  if (!pid || process.platform !== "linux") return { stop: () => null };
  let peak = 0;
  const children = (p) => {
    const out = [];
    try {
      for (const t of fs.readdirSync(`/proc/${p}/task`)) {
        const list = fs.readFileSync(`/proc/${p}/task/${t}/children`, "utf8").trim();
        if (list) out.push(...list.split(" ").map(Number));
      }
    } catch {}
    return out;
  };
  const sample = () => {
    let total = 0;
    const stack = children(pid);
    while (stack.length) {
      const c = stack.pop();
      try { total += Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${c}/status`, "utf8"))?.[1] ?? 0); } catch {}
      stack.push(...children(c));
    }
    peak = Math.max(peak, total);
  };
  const timer = setInterval(sample, 2);
  return { stop: () => { clearInterval(timer); return round(peak / 1024); } };
}

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");

/**
 * spec.run       (scenario) → tools/call arguments of the execution tool
 * spec.retrieve  (missing facts, first result id) → follow-up tools/call requests
 * spec.ids       (text) → { result } id printed by the server, if any
 * spec.refs      (text) → ids of earlier results the reply points to instead of repeating them
 */
async function measure(label, transportSpec, spec) {
  const started = process.hrtime.bigint();
  const transport = new StdioClientTransport({ ...transportSpec, cwd: repo, stderr: "ignore" });
  const client = new Client({ name: "mana-mcp-persistent", version: "1" });
  await client.connect(transport);
  const listed = (await client.listTools()).tools.map((t) => t.name);
  const coldStartMs = round(Number(process.hrtime.bigint() - started) / 1e6);
  for (const tool of spec.tools) if (!listed.includes(tool)) throw new Error(`${label}: ${tool} not listed (${listed.join(",")})`);
  const sampler = descendantSampler(transport.pid);
  const call = async (name, args) => {
    const t = process.hrtime.bigint();
    const r = await client.callTool({ name, arguments: args });
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    if (r.isError) throw new Error(`${label} ${name} error: ${text.slice(0, 300)}`);
    return { ms, text };
  };
  const delivered = new Map(); // result id → text that carried content to the agent
  // Content the agent holds through this reply: its own text plus, recursively, the earlier
  // replies it points to (`unchanged=<id>`, `[↑nL same as result <id>…]`). null when a reference
  // points to a result that was not delivered in this session.
  const contentOf = (text, seen = new Set()) => {
    let content = text;
    for (const id of spec.refs(text)) {
      if (seen.has(id)) continue;
      if (!delivered.has(id)) return null;
      seen.add(id);
      const inner = contentOf(delivered.get(id), seen);
      if (inner === null) return null;
      content += "\n" + inner;
    }
    return content;
  };
  const rows = [];
  for (const s of scenarios) {
    const first = await call(spec.runTool, spec.run(s));
    const firstIds = spec.ids(first.text);
    if (firstIds.result) delivered.set(firstIds.result, first.text);
    const warm = [];
    let last = first, unresolved = 0, referenced = 0;
    for (let i = 0; i < runs; i++) {
      last = await call(spec.runTool, spec.run(s));
      warm.push(last.ms);
      const ids = spec.ids(last.text);
      if (ids.result) delivered.set(ids.result, last.text);
      if (spec.refs(last.text).length) { referenced++; if (contentOf(last.text) === null) unresolved++; }
    }
    const lastContent = contentOf(last.text);
    // Follow-up retrieval of what the first call missed.
    const missing = s.facts.filter((f) => !found(first.text, [f]).length);
    let followCalls = 0, followTokens = 0, followMs = 0, recovered = found(first.text, s.facts);
    if (missing.length) {
      const seen = new Set(recovered);
      for (const request of spec.retrieve(missing, firstIds.result)) {
        const r = await call(request.name, request.args);
        followCalls++; followTokens += tokens(r.text); followMs += r.ms;
        for (const f of found(r.text, missing)) seen.add(f);
      }
      recovered = [...seen];
    }
    // Content follow-up: the matched lines, retrieved file by file with the server's own tool.
    let content;
    if (s.content) {
      const files = s.facts;
      const seen = foundLines(first.text, s.content);
      const firstCount = seen.size;
      let calls = 0, toks = 0, ms = 0;
      for (const request of spec.retrieveContent(files, firstIds.result)) {
        const r = await call(request.name, request.args);
        calls++; toks += tokens(r.text); ms += r.ms;
        for (const key of foundLines(r.text, s.content)) seen.add(key);
      }
      content = { lines: s.content.size, firstCallRecall: Number((firstCount / s.content.size).toFixed(4)),
        guided: true, firstResultId: firstIds.result, ...lineEvidence(s.content, seen),
        calls, tokens: toks, ms: round(ms), finalRecall: Number((seen.size / s.content.size).toFixed(4)),
        cumulativeTokens: tokens(first.text) + toks };
    }
    rows.push({ scenario: s.name, facts: s.facts.length, ...(content ? { content } : {}),
      first: { ms: round(first.ms), deliveredTokens: tokens(first.text), recall: Number(recall(first.text, s.facts).toFixed(4)) },
      repeat: { p50ms: pct(warm, 50), p95ms: pct(warm, 95), deliveredTokens: tokens(last.text),
        repliesWithReferences: referenced, unresolvedReferences: unresolved,
        recallThroughReference: lastContent === null ? 0 : Number(recall(lastContent, s.facts).toFixed(4)),
        identicalToFirst: first.text === last.text },
      followUp: { guided: true, calls: followCalls, tokens: followTokens, ms: round(followMs),
        finalRecall: Number((recovered.length / s.facts.length).toFixed(4)),
        cumulativeTokens: tokens(first.text) + followTokens } });
  }
  const children = { childCpuSeconds: procUsage(transport.pid)?.childCpuSeconds ?? null, childPeakMiBSampled: sampler.stop() };
  const server = serverUsage(transport.pid);
  await client.close();
  return { label, tools: listed.length, coldStartMs, server, children, scenarios: rows };
}

const report = { format: "mana.mcp-persistent.v3", platform: `${process.platform}-${process.arch}`, node: process.version,
  binarySha256: createHash("sha256").update(fs.readFileSync(rust)).digest("hex"),
  gitStatus: { attached: !!branch, header },
  repo, head: git("rev-parse", "HEAD").trim(), runs, rawTokens: {}, servers: [] };
// Warm Git and the file cache before either server (twice), so the first measured call of
// neither side pays the fresh clone's first index refresh.
for (let i = 0; i < 2; i++) for (const s of scenarios) report.rawTokens[s.name] = tokens(exec(s.command, s.args, repo));

const order = arg("order", "mana-first");
const jobs = [];
const manaHome = path.join(work, "mana-home");
fs.mkdirSync(manaHome, { recursive: true });
jobs.push(() => measure("Mana Gate", { command: rust, args: ["mcp"], env: { ...baseEnv, MANA_HOME: manaHome } }, {
  tools: ["mana_run", "mana_result_grep"], runTool: "mana_run",
  run: (s) => ({ command: s.command, args: s.args, cwd: repo }),
  ids: (text) => ({ result: /^result=([A-Z0-9]+)/m.exec(text)?.[1] ?? /\bresult=([A-Z0-9]+)/.exec(text)?.[1] }),
  refs: (text) => [...text.matchAll(/(?:\bunchanged=|same as result )([A-Z0-9]{8})\b/g)].map((m) => m[1]),
  retrieve: (missing, resultId) => missing.map((pattern) => ({ name: "mana_result_grep", args: { resultId: resultId ?? "last", pattern } })),
  retrieveContent: manaContentRequests,
}));

if (contextMode) {
  const data = path.join(work, "context-mode");
  fs.mkdirSync(data, { recursive: true });
  const quote = (a) => /^[A-Za-z0-9_./:=@%+~-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'";
  const batches = (items, n) => Array.from({ length: Math.ceil(items.length / n) }, (_, i) => items.slice(i * n, i * n + n));
  jobs.push(() => measure("Context Mode",
    { command: contextNode, args: [path.join(path.resolve(contextMode), "server.mjs"), "--agent", contextAgent],
      env: { ...baseEnv, CONTEXT_MODE_DATA_DIR: data } }, {
      tools: ["ctx_execute", "ctx_search"], runTool: "ctx_execute",
      run: (s) => ({ language: "shell", code: [s.command, ...s.args].map(quote).join(" ") }),
      ids: () => ({}), refs: () => [],
      retrieve: (missing) => batches(missing, 10).map((queries) => ({ name: "ctx_search", args: { queries, scope: "session" } })),
      retrieveContent: (files) => batches(files, 10).map((queries) => ({ name: "ctx_search", args: { queries, scope: "session" } })),
    }));
  report.contextMode = { package: path.resolve(contextMode), agent: contextAgent };
}

if (order === "context-first") jobs.reverse();
report.order = order;
for (const job of jobs) report.servers.push(await job());

// Keep both measurements on disk even when Mana fails the content qualification.
const mana = report.servers.find(s => s.label === "Mana Gate");
if (mana.scenarios.find(s => s.content).content.quality !== "PASS") process.exitCode = 1;
const out = arg("out");
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
console.error(`work dir kept: ${work}`);
