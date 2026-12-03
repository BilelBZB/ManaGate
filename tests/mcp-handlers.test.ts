import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ManaMcpService } from "../src/mcp/handlers.js";
import { ResultStore } from "../src/core/storage/store.js";

const hasRg = spawnSync("rg",["--version"],{windowsHide:true,timeout:5000,stdio:"ignore"}).status===0;

test("MCP service refuses destructive commands before execution", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-home-"));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-root-"));
  try {
    const service = new ManaMcpService(root, new ResultStore(home));
    const result = await service.run({ command: "git", args: ["push", "--force"], cwd: root });
    assert.equal(result.isError, true);
    assert.match(result.text, /MANA_REFUSED_DESTRUCTIVE/);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("MCP service refuses cwd outside configured root", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-home-"));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-root-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-outside-"));
  try {
    const service = new ManaMcpService(root, new ResultStore(home));
    const result = await service.run({ command: "rg", args: ["foo"], cwd: outside });
    assert.equal(result.isError, true);
    assert.match(result.text, /MANA_REFUSED_OUTSIDE_ROOT/);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test("MCP service executes allow-listed rg and supports last retrieval", { skip: !hasRg }, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-home-"));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mana-mcp-root-"));
  try {
    await fs.writeFile(path.join(root, "sample.txt"), "alpha\nneedle-value\nomega\n", "utf8");
    const service = new ManaMcpService(root, new ResultStore(home));
    const run = await service.run({ command: "rg", args: ["needle-value", "."], cwd: root });
    assert.equal(run.isError, undefined);
    assert.match(run.text, /needle-value/);

    const grep = await service.grep("last", "needle-value");
    assert.equal(grep.isError, undefined);
    assert.match(grep.text, /needle-value/);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
  }
});
