/** Offline checks for the persistent MCP benchmark. No full benchmark, provider or installation.
 * Usage: node benchmarks/native/mcp-persistent-contract.mjs <native launcher>
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { foundFacts, foundLines, lineEvidence, manaContentRequests, rgReference, statusHeader } from "./mcp-persistent-facts.mjs";

// The same scorer runs on either server's reply. Match a whole status header, not HEAD
// mentioned by git restore advice or an unrelated branch name starting with the same prefix.
for (const [branch, header] of [
  ["qualif", "On branch qualif"], ["", "Not currently on any branch."],
  ["", "HEAD detached at ec3a023"], ["", "HEAD detached from qualif"],
]) {
  const expected = statusHeader(branch, header + "\r\nChanges not staged for commit:\r\n");
  assert.deepEqual(foundFacts("[GIT]\n" + header + "\r\nfile.rs", [expected, "file.rs"], expected), [expected, "file.rs"]);
  assert.deepEqual(foundFacts(header + "2\nHEAD\nfile.rs", [expected, "file.rs"], expected), ["file.rs"]);
}
assert.throws(() => statusHeader("qualif", "HEAD detached at ec3a023"));
assert.throws(() => statusHeader("", "On branch qualif"));

// Windows spellings are also covered when running this contract on Unix.
const paths = ["C:\\src A\\café.rs", "native/src\\lot B\\café.rs"];
const body = 'pub fn f() {} // C:\\A:42:é  ';
const reference = rgReference(paths.join("\n").replaceAll("\\", "/"), paths.map(f => f + ":5:" + body).join("\r\n"));
assert.deepEqual(reference.facts, paths);
const [batch] = manaContentRequests(reference.facts, "R1");
assert.deepEqual(batch.args, { resultId: "R1", pattern: paths[0] + ":", patterns: [paths[1] + ":"] });
const one = paths[1] + ":5:" + body;
assert.equal(foundLines(one + "\n" + one, reference.content).size, 1);
assert.equal(foundLines(paths[1].replaceAll("\\", "/") + ":5:" + body, reference.content).size, 1);
for (const miss of ["café.rs:5:" + body, "another/" + one, one.replace(":5:", ":6:"),
  one.trimEnd(), one + "x", one.replaceAll("\\", "/"), paths[1]]) {
  assert.equal(foundLines(miss, reference.content).size, 0);
}
assert.throws(() => rgReference(paths[0], one));
assert.throws(() => rgReference(paths[1], one + "\n" + one));
assert.throws(() => manaContentRequests(paths, undefined));
assert.equal(lineEvidence(reference.content, new Set()).quality, "FAIL");
assert.equal(lineEvidence(reference.content, foundLines(one, reference.content)).quality, "PARTIAL");

assert.ok(process.argv[2], "expected <native launcher>");
const binary = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "persistent-contract-"));
const repo = path.join(work, "fixture");
const env = { ...process.env, MANA_HOME: path.join(work, "home"), LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: path.join(work, "empty.gitconfig"), MANA_MCP_PROFILE: "developer" };
for (const name of ["MANA_SESSION_ID", "MANA_MISSION_ID", "MANA_CONTEXT_MODE"]) delete env[name];
const exec = (command, args) => execFileSync(command, args, { cwd: repo, env, encoding: "utf8", windowsHide: true });
fs.mkdirSync(repo);
exec("git", ["init", "--quiet", "--initial-branch=qualif"]);
for (const folder of ["lot A", "lot B"]) {
  const dir = path.join(repo, "native", "src", folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "café.rs"), "// prelude\r\n" + body + "\r\npub fn g() {}\r\n");
}
const args = ["-n", "pub fn", "native/src"];
const rg = rgReference(exec("rg", ["-l", ...args.slice(1)]), exec("rg", args));
assert.equal(rg.facts.length, 2);
assert.equal(rg.content.size, 4);
const client = new Client({ name: "mana-persistent-contract", version: "1" });
const call = async (name, args) => {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(!reply.isError, JSON.stringify(reply.content));
  return reply.content.map(c => c.text).join("\n");
};
try {
  await client.connect(new StdioClientTransport({ command: binary, args: ["mcp"], cwd: repo, env }));
  const header = statusHeader(exec("git", ["branch", "--show-current"]).trim(), exec("git", ["status"]));
  const status = await call("mana_run", { command: "git", args: ["status"], cwd: repo });
  assert.deepEqual(foundFacts(status, [header], header), [header]);
  const output = await call("mana_run", { command: "rg", args, cwd: repo });
  const resultId = /\bresult=([A-Z0-9]+)/.exec(output)?.[1];
  const [request] = manaContentRequests(rg.facts, resultId);
  const recovered = await call(request.name, request.args);
  const evidence = lineEvidence(rg.content, foundLines(recovered, rg.content));
  assert.equal(evidence.recoveredSha256, evidence.referenceSha256, JSON.stringify(evidence));
  // A slash-only literal cannot retrieve a mixed-separator stored line. Keep the
  // non-hit visible separately from the benchmark's use of the actual rg spelling.
  const literal = request.args.pattern;
  const alternate = process.platform === "win32" ? literal.replaceAll("\\", "/") : literal.replaceAll("/", "\\");
  assert.notEqual(alternate, literal);
  const probe = async pattern => foundLines(await call(request.name, { resultId, pattern }), rg.content).size;
  const exactLines = await probe(literal), alternateLines = await probe(alternate);
  assert.equal(exactLines, 2);
  assert.equal(alternateLines, 0);
  console.log(JSON.stringify({ format: "mana.mcp-persistent-contract.v1", platform: process.platform, resultId,
    attachedHeader: header, detachedHeaders: 3, evidence, literal, exactLines, alternate, alternateLines, result: "PASS" }));
} finally {
  await client.close();
}
