/** Native usage must match the TypeScript oracle from a package with just the launcher. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const launcher = path.resolve(process.argv[2] ?? "");
const cli = fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
const root = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(),"mana-usage-"));
const bin = path.join(root,path.basename(launcher));
fs.copyFileSync(launcher,bin);
fs.chmodSync(bin,0o755);
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>name.toLowerCase()!=="path"&&name!=="NODE_OPTIONS"));
let count = 0;
for(const args of [[],["--help"],["-h"]]){
  const expected = spawnSync(process.execPath,[cli,...args],{env,cwd:root});
  const actual = spawnSync(bin,args,{env:{...env,PATH:root},cwd:root});
  assert.ifError(expected.error);
  assert.ifError(actual.error);
  assert.equal(actual.status,2);
  assert.equal(actual.status,expected.status);
  assert.deepEqual(actual.stdout,expected.stdout);
  assert.deepEqual(actual.stderr,expected.stderr);
  ++count;
}
console.log(JSON.stringify({format:"mana.cli-usage-parity.v1",platform:process.platform,cases:count,mismatches:0}));
