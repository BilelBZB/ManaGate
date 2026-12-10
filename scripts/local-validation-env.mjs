import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";

/** Select the existing toolchain and a shared Cargo target on this host. Never install dependencies. */
export function localEnvironment(root, work, release = false) {
  const env={...process.env};
  for(const name of ["TMPDIR","TEMP","TMP"])env[name]=work;
  env.MANA_VALIDATION_DIR=work;
  const pathKey=Object.keys(env).find(k=>k.toUpperCase()==="PATH")??"PATH";
  const cache=path.join(root,".tmp-dist","rust-local");
  const cachedCargo=path.join(cache,"cargo","bin","cargo.exe");
  const portable=process.platform==="win32" && !env.RUSTUP_HOME && !env.CARGO_HOME &&
    fs.existsSync(cachedCargo) && spawnSync("cargo",["--version"],{stdio:"ignore",windowsHide:true}).status!==0;
  if(portable){
    env.CARGO_HOME=path.join(cache,"cargo");
    env.RUSTUP_HOME=path.join(cache,"rustup");
    const bin=path.join(env.RUSTUP_HOME,"toolchains","stable-x86_64-pc-windows-gnu","lib","rustlib","x86_64-pc-windows-gnu","bin","self-contained");
    const git=spawnSync("where.exe",["git.exe"],{encoding:"utf8",windowsHide:true}).stdout?.trim().split(/\r?\n/)[0];
    const gitDll=git && path.resolve(path.dirname(git),"../mingw64/bin");
    env[pathKey]=[bin,path.join(cache,"ucrt64","bin"),path.join(env.CARGO_HOME,"bin"),env[pathKey],gitDll].filter(Boolean).join(path.delimiter);
  }
  env.CARGO_TARGET_DIR=path.resolve(env.CARGO_TARGET_DIR??(portable?path.join(cache,"target"):path.join(root,"native","target")));
  env.CARGO_NET_OFFLINE="true";
  env.CARGO_BUILD_JOBS??="2";
  env.MANA_LAB_POLICY=portable?path.join(cache,"policy.json"):path.join(root,".tmp-dist","local-validation","policy.json");
  if (release) {
    const prior = env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ?? (env.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean);
    const roots = [[os.homedir(), "/build/home"], [env.CARGO_HOME, "/build/cargo"],
      [env.RUSTUP_HOME, "/build/rustup"], [root, "/build/mana"]];
    for (const [source, replacement] of roots) {
      if (!source) continue;
      for (const spelling of new Set([path.resolve(source), path.resolve(source).replaceAll("\\", "/")])) {
        prior.push("--remap-path-prefix=" + spelling + "=" + replacement);
      }
    }
    env.CARGO_ENCODED_RUSTFLAGS = prior.join("\x1f");
    // C and C++ dependencies (tree-sitter grammars, SQLite…) embed __FILE__ in assertions: the
    // rustc remapping does not reach them. -ffile-prefix-map is understood by gcc, clang and zig cc.
    // The cc crate splits these variables on whitespace, so a root containing a space cannot be
    // remapped this way: it is reported, and the release privacy check must then fail visibly.
    const cflags = [];
    for (const [source, replacement] of roots) {
      if (!source) continue;
      for (const spelling of new Set([path.resolve(source), path.resolve(source).replaceAll("\\", "/")])) {
        if (/\s/.test(spelling)) { console.error("warning: cannot remap a C source root containing a space: " + spelling); continue; }
        cflags.push("-ffile-prefix-map=" + spelling + "=" + replacement);
      }
    }
    for (const name of ["CFLAGS", "CXXFLAGS"]) env[name] = [env[name], ...cflags].filter(Boolean).join(" ");
  }
  return env;
}
