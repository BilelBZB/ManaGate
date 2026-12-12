/**
 * Build the native launcher outside `validate` without a stale redaction policy.
 *
 * The launcher embeds `MANA_LAB_POLICY` at compile time (`include_str!`). A direct `cargo build`
 * reuses whatever policy file is on disk, possibly generated from an older `dist/`. This script
 * always rebuilds `dist/`, regenerates the policy from it, then runs Cargo with the same local
 * environment as `validate` (shared target, offline, locked, prebuilt tokenizer).
 *
 * Usage: node scripts/build-native.mjs [--debug] [--release-flags]
 *   --debug          build the debug profile (default: release)
 *   --release-flags  also apply release path remapping to a debug build (always on for release)
 * Local only: no network, no provider call.
 */
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {localEnvironment,compilationSpace} from "./local-validation-env.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const debug=process.argv.includes("--debug");
const work=path.join(root,".tmp-dist","build-native");
fs.mkdirSync(work,{recursive:true});
const env=localEnvironment(root,work,!debug||process.argv.includes("--release-flags"));

/** Run one step and stop on the first failure, echoing what ran. */
const step=(label,cmd,args)=>{
  for(const dir of [root,work,env.CARGO_TARGET_DIR])compilationSpace(dir,debug?10:25);
  console.log(`> ${label}`);
  const r=spawnSync(cmd,args,{cwd:root,env,stdio:"inherit",shell:process.platform==="win32"&&cmd==="npm",windowsHide:true});
  if(r.error)throw r.error;
  if(r.status!==0)throw Error(`${label} failed (${r.status})`);
};

step("build dist","npm",["run","build"]);
fs.mkdirSync(path.dirname(env.MANA_LAB_POLICY),{recursive:true});
step("export redaction policy",process.execPath,["benchmarks/native/export-policy.mjs",env.MANA_LAB_POLICY]);
step("cargo build","cargo",["build","--manifest-path","native/Cargo.toml","--offline","--locked",
  ...(debug?[]:["--release"]),"--no-default-features","--features","prebuilt"]);
const exe=path.join(env.CARGO_TARGET_DIR,debug?"debug":"release","mana"+(process.platform==="win32"?".exe":""));
console.log(`built ${exe} (${(fs.statSync(exe).size/1048576).toFixed(2)} MiB), policy ${env.MANA_LAB_POLICY}`);
