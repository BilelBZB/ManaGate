import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { classifyCommand, isAllowedViaMcp } from "../src/core/security/classifier.js";

const cwd = process.cwd();

test("destructive git force push is classified and denied through MCP", () => {
  const command = { executable: "git", args: ["push", "--force"], cwd };
  assert.equal(classifyCommand(command), "DESTRUCTIVE");
  assert.equal(isAllowedViaMcp(command), false);
});

test("read-only git diff is MCP allow-listed", () => {
  assert.equal(isAllowedViaMcp({ executable: "git", args: ["diff"], cwd }), true);
});

test("safe Maven test is allow-listed but deploy is not", () => {
  assert.equal(isAllowedViaMcp({ executable: "./mvnw", args: ["test"], cwd }), true);
  assert.equal(isAllowedViaMcp({ executable: "./mvnw", args: ["deploy"], cwd }), false);
});

test("watch/serve processes are classified as streaming", () => {
  assert.equal(classifyCommand({ executable: "ng", args: ["serve"], cwd }), "STREAMING");
  assert.equal(classifyCommand({ executable: "tail", args: ["-f", "app.log"], cwd }), "STREAMING");
});

test("arbitrary shell is not MCP allow-listed", () => {
  assert.equal(isAllowedViaMcp({ executable: "bash", args: ["-lc", "echo hi"], cwd }), false);
});

test("docker follow and editor-opening git commit are not treated as finite", () => {
  assert.equal(classifyCommand({ executable: "docker", args: ["logs", "-f", "api"], cwd }), "STREAMING");
  assert.equal(classifyCommand({ executable: "git", args: ["commit"], cwd }), "INTERACTIVE");
  assert.equal(classifyCommand({ executable: "git", args: ["commit", "-m", "msg"], cwd }), "NORMAL");
});

test("MCP path guard keeps execution inside its configured root", async () => {
  const { isPathWithinRoot, isSafeMcpExecutablePath } = await import("../src/core/security/classifier.js");
  const root = path.resolve(cwd, "workspace-root");
  assert.equal(isPathWithinRoot(root, path.join(root, "backend")), true);
  assert.equal(isPathWithinRoot(root, path.resolve(root, "..", "outside")), false);
  assert.equal(isSafeMcpExecutablePath({ executable: "git", args: ["status"], cwd: root }, root), true);
  assert.equal(isSafeMcpExecutablePath({ executable: "/tmp/git", args: ["status"], cwd: root }, root), false);
  assert.equal(isSafeMcpExecutablePath({ executable: "./mvnw", args: ["test"], cwd: root }, root), true);
});
