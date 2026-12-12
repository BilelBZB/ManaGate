import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";

const gnu = "x86_64-pc-windows-gnu";
const canonical = p => fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p);
const flags = env => env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f").filter(Boolean)
  ?? (env.RUSTFLAGS ?? env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS ?? env.CARGO_BUILD_RUSTFLAGS ?? "").split(/\s+/).filter(Boolean);

/** Portable MinGW needs the CRT objects bundled with Rust. Respect explicit linker choices. */
export function portableLinkFlags(env, host, portable) {
  if (!portable || host !== gnu || (env.CARGO_BUILD_TARGET ?? host) !== host) return [];
  const prior = flags(env);
  const choice = prior.findIndex(arg => /^(?:-C)?link-self-contained(?:=|$)/.test(arg));
  if (choice >= 0) return [prior[choice].startsWith("-C") ? prior[choice] : "-C"+prior[choice]];
  if (env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER || prior.some(arg=>/^(?:-C)?linker=/.test(arg))) return [];
  return ["-Clink-self-contained=yes"];
}

/** Check the volume immediately before each compiler invocation, including standalone probes. */
export function compilationSpace(dir, minimumGiB) {
  let probe=path.resolve(dir);
  while(!fs.existsSync(probe))probe=path.dirname(probe);
  const {bsize,bavail}=fs.statfsSync(probe), bytes=bsize*bavail;
  if(bytes<30*1024**3)console.error("Low space before compilation", probe, bytes, "bytes");
  if(bytes<minimumGiB*1024**3)throw Error("Less than "+minimumGiB+" GiB available on "+probe+" ("+bytes+" bytes)");
  return bytes;
}

/** Select the existing toolchain and a shared Cargo target on this host. Never install dependencies. */
export function localEnvironment(root, work, release = false) {
  root=canonical(root);
  const env={...process.env};
  for(const name of ["TMPDIR","TEMP","TMP"])env[name]=work;
  env.MANA_VALIDATION_DIR=work;
  const pathKey=Object.keys(env).find(k=>k.toUpperCase()==="PATH")??"PATH";
  const cache=canonical(path.join(root,".tmp-dist","rust-local"));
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
  for(const key of ["CARGO_HOME","RUSTUP_HOME","MANA_ZIG"])if(env[key])env[key]=canonical(env[key]);
  const host=spawnSync("rustc",["-vV"],{env,encoding:"utf8",windowsHide:true}).stdout?.match(/^host: (\S+)/m)?.[1];
  const link=portableLinkFlags(env,host,portable);
  env.MANA_FIXTURE_LINK_FLAGS=JSON.stringify(link);
  if(link.length && !flags(env).some(arg=>arg.includes("link-self-contained"))) {
    env.CARGO_ENCODED_RUSTFLAGS=[...flags(env),...link].join("\x1f");
  }
  if (process.platform === "win32" && (env.CARGO_BUILD_TARGET??host)===gnu) {
    const zig = env.MANA_ZIG ?? spawnSync("where.exe", ["zig.exe"], {encoding: "utf8", windowsHide: true}).stdout?.trim().split(/\r?\n/)[0];
    if (zig) Object.assign(env, zigCEnvironment(zig, env));
  }
  env.CARGO_TARGET_DIR=canonical(env.CARGO_TARGET_DIR??(portable?path.join(cache,"target"):path.join(root,"native","target")));
  env.CARGO_NET_OFFLINE="true";
  env.CARGO_BUILD_JOBS??="2";
  env.MANA_LAB_POLICY=path.join(root,".tmp-dist","local-validation","policy.json");
  fs.mkdirSync(path.dirname(env.MANA_LAB_POLICY),{recursive:true});
  if (release) {
    const prior = flags(env);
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

/** rustc does not consume Cargo's RUSTFLAGS. Use the same portable tools for test executables. */
export function compileFixture(source, output, cwd) {
  const env = process.env.MANA_FIXTURE_LINK_FLAGS === undefined
    ? localEnvironment(path.resolve(import.meta.dirname,".."),cwd) : process.env;
  const link=JSON.parse(env.MANA_FIXTURE_LINK_FLAGS);
  if(!Array.isArray(link)||link.some(a=>!/^(-Clink-self-contained)(=[\w,+-]+)?$/.test(a)))throw Error("Invalid fixture link option");
  const bytes=compilationSpace(cwd,10);
  const result=spawnSync("rustc",["--edition=2021",...link,source,"-o",output],{cwd,env,encoding:"utf8",windowsHide:true});
  if(env.MANA_COMPILATION_LOG)fs.appendFileSync(env.MANA_COMPILATION_LOG,JSON.stringify({
    source,output,bytes,link,exit:result.status,at:new Date().toISOString()
  })+"\n");
  if(result.error||result.status!==0)throw result.error??Error(result.stderr || "rustc failed");
}

/** The C toolchain variables that make `zig cc` build the C dependencies of the GNU target
 * (SQLite, tree-sitter grammars), as recorded in the Windows qualification of 8aea58f:
 * - the cc crate passes the Clang triple `x86_64-pc-windows-gnu`, which Zig rejects: defaults
 *   are disabled (CRATE_CC_NO_DEFAULTS) and the Zig triple is given with the compiler;
 * - without the crate's defaults no optimisation flag is passed, and Zig then builds in Debug
 *   with UBSan, whose runtime the Rust GNU linker does not have: `-O2 -fno-sanitize=all`.
 * Values already set by the user are kept; a Zig path containing a space is refused. Release path remapping stays in CFLAGS/CXXFLAGS,
 * which the cc crate appends to these target-specific flags. */
export function zigCEnvironment(zig, env = {}) {
  const t = "x86_64_pc_windows_gnu", q = zig;
  // The cc crate splits CC on whitespace (no quoting): a Zig path with a space cannot carry the
  // triple. Report it and set nothing rather than a command that breaks later.
  if (/\s/.test(zig)) { console.error("warning: zig path contains a space, C toolchain not configured: " + zig); return {}; }
  const wanted = {
    ["CC_" + t]: q + " cc -target x86_64-windows-gnu",
    ["CXX_" + t]: q + " c++ -target x86_64-windows-gnu",
    ["AR_" + t]: q + " ar",
    CRATE_CC_NO_DEFAULTS: "1",
    ["CFLAGS_" + t]: "-O2 -fno-sanitize=all",
    ["CXXFLAGS_" + t]: "-O2 -fno-sanitize=all",
  };
  const out = {};
  for (const [name, value] of Object.entries(wanted)) if (env[name] === undefined) out[name] = value;
  return out;
}
