/** Local synthetic client probes. The client fixtures never start a model. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.statSync(launcher).isFile(), "Expected the native launcher");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "doctor-native-"));
const project = path.join(work, "project");
const bin = path.join(work, "bin");
fs.mkdirSync(project);
fs.mkdirSync(bin);
const fixture = path.join(bin, "client.mjs");
fs.writeFileSync(fixture, `
  import path from "node:path";
  import {createInterface} from "node:readline";
  const [name, ...args] = process.argv.slice(2);
  if (args[0] === "--version") {
    console.log(name + " " + ({codex:"0.172.0",claude:"2.1.336",gemini:"0.67.0"}[name]));
  } else if (name === "claude" && args.join(" ") === "mcp get mana") {
    console.log("Scope: Project\\nStatus: " + (process.env.MANA_DOCTOR_FIXTURE_TRUST === "yes" ? "Connected" : "Pending approval"));
  } else if (name === "codex" && args.join(" ") === "app-server --listen stdio://") {
    const cli = createInterface({input:process.stdin});
    let initialized = false;
    for await (const line of cli) {
      const m = JSON.parse(line);
      if (m.id === 1 && m.method === "initialize") {
        console.log(JSON.stringify({id:1,result:{}}));
      } else if (m.method === "initialized") {
        initialized = true;
      } else if (m.id === 2 && m.method === "config/read" && initialized && m.params.includeLayers === true) {
        const config = {mcp_servers:{mana:{command:process.env.MANA_DOCTOR_FIXTURE_BIN,args:["mcp"],env:{MANA_MCP_PROFILE:"context"}}}};
        console.log(JSON.stringify({id:2,result:{config,layers:[{
          name:{type:"project",dotCodexFolder:path.join(m.params.cwd,".codex")},
          config,disabledReason:process.env.MANA_DOCTOR_FIXTURE_TRUST === "yes" ? null : "Project trust required"
        }]}}));
      } else {
        process.exitCode = 8;
        break;
      }
    }
  } else {
    process.exitCode = 9;
  }
`);

const windows = process.platform === "win32";
for (const name of ["codex", "claude", "gemini"]) {
  const script = path.join(bin, name + (windows ? ".cmd" : ""));
  const cmd = windows
    ? '@echo off\r\n"' + process.execPath + '" "' + fixture + '" ' + name + ' %*\r\n'
    : '#!/bin/sh\nexec ' + [process.execPath, fixture, name].map(s => "'" + s.replaceAll("'", "'\\''") + "'").join(" ") + ' "$@"\n';
  fs.writeFileSync(script, cmd, {mode:0o755});
}
const env = {...process.env};
for (const key of Object.keys(env)) {
  if (key.toLowerCase() === "path" || ["MANA_CONTEXT_MODE","MANA_PROFILE_FILE","NODE_OPTIONS"].includes(key)) delete env[key];
}
env.PATH = bin;
env.MANA_HOME = path.join(work, "home");
env.MANA_DOCTOR_FIXTURE_BIN = launcher;
let commands = 0;
function run(args, trusted) {
  const result = spawnSync(launcher, args, {
    cwd:project,
    env:{...env,MANA_DOCTOR_FIXTURE_TRUST:trusted?"yes":"no"},
    encoding:"utf8",
    timeout:40000,
    windowsHide:true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, args.join(" ") + ": " + result.stderr);
  ++commands;
  return result.stdout;
}
run(["activate","codex","--adoption"], false);
run(["activate","claude","--adoption"], false);
const pending = JSON.parse(run(["doctor"], false));
assert.equal(pending.runtime, "rust");
assert.equal(pending.fts5, true);
assert.equal(pending.continuity.codex.version, "0.172.0");
assert.equal(pending.continuity.claude.version, "2.1.336");
assert.equal(pending.continuity.gemini.version, "0.67.0");
assert.equal(pending.adoption.codex.recognition, "project-untrusted");
assert.equal(pending.adoption.claude.recognition, "approval-pending");
const ready = JSON.parse(run(["adoption","report","--verify"], true));
assert.deepEqual(ready.clients.map(c=>[c.client,c.recognition,c.successfulMcpUse]),
  [["codex","recognized","not-observed"],["claude","recognized","not-observed"]]);
const passive = JSON.parse(run(["adoption","report"], true));
assert.ok(passive.clients.every(client => !("recognition" in client)));
console.log(JSON.stringify({format:"mana.doctor-native-contract.v1",platform:process.platform,commands,mismatches:0}));
