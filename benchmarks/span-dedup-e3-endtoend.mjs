/**
 * Cross-turn deduplication end to end, through the real CLI and the real stdio MCP server.
 *
 * `span-dedup-e3.mjs` measures the mechanism: it calls `dedupBlocks` directly on the recorded
 * six-observation sequence and counts tokens. That is the right comparison against Headroom, but
 * it is not what a client pays. This benchmark replays an equivalent sequence through the two
 * surfaces an agent actually uses, and counts everything the model receives.
 *
 * The recorded sequence itself cannot go through MCP: its commands are `cat`, `sed` and
 * `git diff --no-index`, and the MCP allow-list admits only `mvn`, `git` and `rg` with a narrow
 * set of arguments. Rather than loosen that, the sequence here is the same shape built from
 * allow-listed commands — the same question asked twice with a flag that changes nothing in the answer, which is what
 * actually repeats when an agent re-reads the same ground.
 * Both surfaces run byte-identical commands, so the two columns are comparable with each other.
 *
 * The control is charged with both streams, because that is what Mana is given.
 *
 * What is counted:
 *
 * - `delivered`: the text each surface returned, envelopes and headers included, exactly as the
 *   CLI printed it or as the tool result carried it;
 * - `schema`: what the surface costs before any observation. For MCP that is the tool list the
 *   client must read once per connection; for the CLI it is nothing;
 * - `recall`: resolving the references. Every distinct result a pointer names is fetched once
 *   through `mana result show` and charged in full. This is the worst case: a model that needs
 *   none of them pays nothing, one that needs them all pays this.
 *
 * `total` is the sum, against `raw`, the same observations delivered whole. No model is involved
 * and no provider is called.
 *
 * Usage: node benchmarks/span-dedup-e3-endtoend.mjs
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = path.join(root, "dist/cli/index.js");

/**
 * Six observations over one repository, all allow-listed.
 *
 * Each pair asks the same question with a different flag that changes nothing in the answer, so
 * the second of the pair is a different command, a different delivery scope, and byte-identical
 * output: exactly the case a cross-turn pointer exists for. `git status` is the control, because
 * its inventory is deliberately never replaced by a representation.
 */
const steps = [
  {name: "git diff --name-only", args: ["diff", "--name-only"]},
  {name: "git diff --name-only --no-ext-diff", args: ["diff", "--name-only", "--no-ext-diff"]},
  {name: "git diff --stat", args: ["diff", "--stat"]},
  {name: "git diff --stat --no-ext-diff", args: ["diff", "--stat", "--no-ext-diff"]},
  {name: "git status --porcelain (control)", args: ["status", "--porcelain"]},
  {name: "git diff --name-only --no-textconv", args: ["diff", "--name-only", "--no-textconv"]},
];

/** A repository with two hundred tracked files, every one of them modified. */
async function workspace(label) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-e3e-" + label + "-"));
  const git = (...args) => {
    const run = spawnSync("git", args, {cwd: dir, encoding: "utf8", env: {...process.env,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig")}});
    assert.equal(run.status, 0, "git " + args.join(" ") + ": " + run.stderr);
  };
  for (let i = 0; i < 200; i++) {
    await fs.writeFile(path.join(dir, "component-" + i + ".txt"), "inventory key SKU-" + i + " warehouse north\n");
  }
  git("init", "-b", "main");
  git("config", "core.autocrlf", "false");
  git("-c", "core.autocrlf=false", "add", ".");
  git("-c", "user.name=Mana bench", "-c", "user.email=bench@example.invalid", "commit", "-m", "seed");
  for (let i = 0; i < 200; i++) {
    await fs.writeFile(path.join(dir, "component-" + i + ".txt"), "inventory key SKU-" + i + " warehouse eastgate\n");
  }
  return dir;
}
const env = (dir, extra = {}) => ({
  ...process.env, MANA_HOME: path.join(dir, "home"), MANA_SESSION_ID: "E2E",

  MANA_CONTEXT_ID: "one-conversation", MANA_CONTEXT_BUDGET: "16384", ...extra,
});

const pointers = (text) => [...text.matchAll(/same as result ([0-9A-Z]{8})/g)].map((m) => m[1]);

/** What the same observations cost delivered whole, measured from the commands themselves. */
async function rawTokens(dir) {
  let total = 0;
  for (const step of steps) {
    const run = spawnSync("git", step.args, {cwd: dir, encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024});
    assert.ok(run.status === 0 || run.status === 1, step.name + " control failed: " + run.stderr);
    total += await countTokens((run.stdout ?? "") + (run.stderr ?? ""));
  }
  return total;
}

/** Charge each distinct referenced result once, at the full cost of reading it back. */
async function recallCost(dir, referenced) {
  let tokens = 0;
  for (const id of referenced) {
    const shown = spawnSync(process.execPath, [cli, "result", "show", id],
      {cwd: dir, env: env(dir), encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024});
    assert.equal(shown.status, 0, "recall of " + id + " failed: " + shown.stderr);
    tokens += await countTokens(shown.stdout);
  }
  return tokens;
}

async function throughCli() {
  const dir = await workspace("cli");
  const raw = await rawTokens(dir);
  const rows = [], referenced = new Set();
  for (const step of steps) {
    const run = spawnSync(process.execPath, [cli, "run", "--", "git", ...step.args],
      {cwd: dir, env: env(dir), encoding: "utf8", timeout: 120000, maxBuffer: 16 * 1024 * 1024});
    assert.ok(run.status === 0 || run.status === 1, step.name + " failed: " + run.stderr);
    for (const id of pointers(run.stdout)) referenced.add(id);
    rows.push({step: step.name, delivered: await countTokens(run.stdout), pointers: pointers(run.stdout).length});
  }
  const recall = await recallCost(dir, referenced);
  await fs.rm(dir, {recursive: true, force: true}).catch(() => undefined);
  return {surface: "cli", raw, rows, schema: 0, recall, recallsNeeded: referenced.size};
}

async function throughMcp() {
  const {Client} = await import("@modelcontextprotocol/sdk/client/index.js");
  const {StdioClientTransport} = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const dir = await workspace("mcp");
  const raw = await rawTokens(dir);
  const client = new Client({name: "mana-e3", version: "1"});
  const rows = [], referenced = new Set();
  let schema = 0;
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [path.join(root, "dist/mcp/server.js")], cwd: dir,
      env: env(dir, {MANA_MCP_ROOT: dir, MANA_MCP_PROFILE: "developer"}),
    }));
    // The tool list is what the client must read before it can call anything: once per connection.
    schema = await countTokens(JSON.stringify((await client.listTools()).tools));
    for (const step of steps) {
      const reply = await client.callTool({name: "mana_run", arguments: {command: "git", args: step.args}});
      assert.ok(!reply.isError, step.name + " failed: " + JSON.stringify(reply.content).slice(0, 300));
      const text = (reply.content ?? []).map((part) => part.text ?? "").join("\n");
      for (const id of pointers(text)) referenced.add(id);
      rows.push({step: step.name, delivered: await countTokens(text), pointers: pointers(text).length});
    }
  } finally {
    await client.close().catch(() => undefined);
  }
  const recall = await recallCost(dir, referenced);
  await fs.rm(dir, {recursive: true, force: true}).catch(() => undefined);
  return {surface: "mcp", raw, rows, schema, recall, recallsNeeded: referenced.size};
}

const surfaces = [];
for (const arm of [throughCli, throughMcp]) {
  const result = await arm();
  const delivered = result.rows.reduce((sum, row) => sum + row.delivered, 0);
  const total = delivered + result.schema + result.recall;
  surfaces.push({...result, delivered, total,
    deliveredOnlyPercent: Math.round(1000 * (1 - delivered / result.raw)) / 10,
    withEnvelopeAndRecallPercent: Math.round(1000 * (1 - total / result.raw)) / 10});
}
console.log(JSON.stringify({
  scope: "an allow-listed equivalent of the recorded sequence, through the real CLI and the real"
    + " stdio MCP server; every distinct referenced result charged once in full; o200k local"
    + " tokenizer, no provider call. The recorded sequence itself uses commands MCP does not admit.",
  node: process.version, platform: process.platform, surfaces,
}, null, 2));
