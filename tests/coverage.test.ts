import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeCoverage } from "../src/core/coverage/analyzer.js";

test("counts modern Codex shell and Mana tool calls", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-cov-codex-"));
  const file = path.join(dir, "rollout-test.jsonl");
  const rows = [
    { timestamp: "x", type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "mvn test" }) } },
    { timestamp: "x", type: "response_item", payload: { type: "function_call", name: "mcp__mana__mana_run", arguments: JSON.stringify({ command: "mvn", args: ["test"] }) } },
    { timestamp: "x", type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "mana run -- rg foo" }) } },
  ];
  await fs.writeFile(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
  const stats = await analyzeCoverage("codex", file);
  assert.equal(stats.directShellCalls, 1);
  assert.equal(stats.manaCalls, 2);
  assert.equal(stats.coveragePercent, 66.7);
  await fs.rm(dir, { recursive: true, force: true });
});

test("counts Claude Bash and Mana tool_use blocks", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-cov-claude-"));
  const file = path.join(dir, "session.jsonl");
  const row = {
    type: "assistant",
    message: {
      content: [
        { type: "tool_use", name: "Bash", input: { command: "git status" } },
        { type: "tool_use", name: "mcp__mana__mana_run", input: { command: "mvn", args: ["test"] } },
      ],
    },
  };
  await fs.writeFile(file, `${JSON.stringify(row)}\n`);
  const stats = await analyzeCoverage("claude", file);
  assert.equal(stats.directShellCalls, 1);
  assert.equal(stats.manaCalls, 1);
  assert.equal(stats.coveragePercent, 50);
  await fs.rm(dir, { recursive: true, force: true });
});
