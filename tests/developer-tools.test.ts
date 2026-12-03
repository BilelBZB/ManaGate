import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compilerDiagnostics, porcelainEntries } from "../src/reducers/developer-tools.js";

test("RTK pretty compiler fixture retains all locations and diagnostic IDs", async () => {
  const raw = await fs.readFile("references/upstream/snapshots/rtk/tests/fixtures/tsc_pretty_raw.txt", "utf8");
  const diagnostics = compilerDiagnostics(raw.replace(/\r?\n/g, "\r\n"), "stderr");
  assert.equal(diagnostics.length, 3);
  assert.ok(diagnostics.every(d => d.stream === "stderr" && d.file === "src/index.ts" && d.rawLine > 0));
});

test("NUL status preserves untracked names, conflicts, rename ordering and partial input", () => {
  const entries = porcelainEntries("?? name\nwith newline\0UU conflicted\0R  new\0old\0");
  assert.deepEqual(entries?.map(e => [e.xy,e.path,e.original]), [
    ["??","name\nwith newline",undefined], ["UU","conflicted",undefined], ["R ","new","old"],
  ]);
  assert.equal(porcelainEntries("R  new\0"), undefined);
});

test("Liquibase fixture through the real CLI preserves stderr and the child's exit code", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-cli-"));
  try {
    const host = path.join(dir, process.platform === "win32" ? "liquibase.exe" : "liquibase");
    // The local Node binary is the fixture process. No database or Liquibase installation is involved.
    await fs.link(process.execPath, host).catch(() => fs.copyFile(process.execPath, host));
    const cli = fileURLToPath(new URL("../src/cli/index.js", import.meta.url));
    const env = {...process.env, MANA_HOME: dir, MANA_SESSION_ID: "LIQFIX"};
    const invoke = (args: string[]) => spawnSync(process.execPath, [cli,...args], {cwd: dir, env, encoding:"utf8"});
    const run = invoke(["run","--",host,"-e","console.error('SQLSTATE 23505 changeset orders::42'); process.exitCode = 7"]);
    assert.equal(run.status, 7, run.stderr);
    assert.match(run.stdout, /LIQUIBASE.*FAIL/);
    const page = invoke(["result","page","last","stderr"]);
    assert.equal(page.status, 0, page.stderr);
    assert.match(JSON.parse(page.stdout).text, /SQLSTATE 23505 changeset orders::42/);
    const empty = invoke(["run","--",host,"-e",""]);
    assert.equal(empty.status, 0);
    assert.match(empty.stdout, /status=UNKNOWN exit_code=0/);
  } finally { await fs.rm(dir, {recursive:true, force:true}); }
});
