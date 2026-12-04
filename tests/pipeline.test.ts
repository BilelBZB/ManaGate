import test from "node:test";
import assert from "node:assert/strict";
import {classifyPipeline} from "../src/core/execution/pipeline.js";

test("pipeline screening distinguishes a literal from an active shell operator", () => {
  const cmd = "rg -n 'a|b' 'C:\\path with spaces' | Select-String -Pattern 'error'";
  const verdict = classifyPipeline(cmd, "powershell");
  assert.equal(verdict.form, "search");
  assert.equal(verdict.candidate, true);
  assert.equal(verdict.enabled, false);
  assert.deepEqual(verdict.reducer?.args, ["-n", "a|b", "C:\\path with spaces"]);
  assert.equal(classifyPipeline("rg 'a|b'", "bash").form, "single");
  assert.equal(classifyPipeline("rg -g '*.ts' x; rg -g '*.js' y", "bash").candidate, true);
});

test("preserves source windows, explicit formats, writes, expansions and unknown stages", () => {
  for (const [cmd, reason] of [
    ["Get-Content 'a b' | Select-Object -First 80", "explicit-window"],
    ["git status --porcelain | rg U", "explicit-format"],
    ["git status | ConvertTo-Json", "explicit-format"],
    ["git status | Format-Table", "explicit-format"],
    ["rg a | Set-Content out", "write-or-redirect"],
    ["rg a | rg b > out", "write-or-redirect"],
    ["rg a | rg $needle", "variable"],
    ["rg a | rg $(get-item q)", "subexpression"],
    ["Get-Content src | rg q", "preserve-source"],
    ["rg a; git status", "unproven-shape"],
  ] as const) {
    const v = classifyPipeline(cmd, "powershell");
    assert.equal(v.reason, reason);
    assert.equal(v.candidate, false);
  }
  for(const cmd of ["rg x | unknown", "git diff --ext-diff | grep x", "rg x |& rg y", "rg x && rg y", "rg x |", "RG x | grep y"]){
    assert.equal(classifyPipeline(cmd,"bash").candidate,false,cmd);
  }
});
