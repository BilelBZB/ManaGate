#!/usr/bin/env node
/**
 * Assemble the native-only Mana Gate package: the `mana` launcher and the reviewed upstream
 * assets it reads at run time, without `dist/`, Node.js or Python.
 *
 * Usage: node scripts/package-native.mjs <mana-launcher> [output-directory] [--smoke]
 *
 * - The launcher must already be built (`npm run native:build`); this script never compiles,
 *   so it never starts a release build (see the 25 GiB rule in docs/r2c).
 * - Layout: `<out>/mana[.exe]`, `references/…` exactly as the launcher resolves them next to the
 *   executable (skills snapshots, the public-apis catalog, notices and licences), `README.md`,
 *   `docs/security.md`, and `MANIFEST.json` (size and SHA-256 of every file, launcher included).
 * - No `dist/cli/index.js` is copied: the launcher detects the native-only package and never
 *   delegates. Refused variants and invalid hook inputs return a nonzero exit; valid ignored
 *   hook events answer `{}`.
 * - `--smoke` runs commands from the package with a restricted PATH, no discoverable Node
 *   or Python, and a deliberately invalid Node preload as an additional guard.
 *
 * The output directory must not exist yet: nothing is overwritten or deleted.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2).filter(a=>!a.startsWith("--"));
const smoke=process.argv.includes("--smoke");
const launcher=args[0]&&path.resolve(args[0]);
if(!launcher||!fs.statSync(launcher,{throwIfNoEntry:false})?.isFile())
  throw Error("usage: package-native.mjs <mana-launcher> [output-directory] [--smoke]");
const version=JSON.parse(fs.readFileSync(path.join(root,"package.json"),"utf8")).version;
const name=`mana-${version}-${process.platform}-${process.arch}`;
const out=path.resolve(args[1]??path.join(root,".tmp-dist","native-package",name));
if(fs.existsSync(out))throw Error(`Refusing to overwrite ${out}; choose a new output directory`);

/** Run-time assets: what `native/src/skills.rs` and `catalog.rs` read, plus notices and licences. */
const patterns=[
  "README.md","docs/security.md",
  "references/upstream/notices/**",
  "native/vendor/bpe-openai/LICENSE",
  "native/vendor/bpe-openai/PROVENANCE.md",
  "references/upstream/snapshots/public-apis/README.md",
  "references/upstream/snapshots/ecc/skills/**/SKILL.md",
  "references/upstream/snapshots/anthropic-skills/skills/webapp-testing/SKILL.md",
  "references/upstream/snapshots/claude-plugins/plugins/code-review/commands/code-review.md",
  "references/upstream/snapshots/**/LICENSE*",
  "references/upstream/snapshots/**/NOTICE",
];
const files=new Set();
for(const pattern of patterns){
  const found=fs.globSync(pattern,{cwd:root}).filter(f=>fs.statSync(path.join(root,f)).isFile());
  if(!found.length)throw Error(`No file matches ${pattern}`);
  for(const f of found)files.add(f.split(path.sep).join("/"));
}

const exe=process.platform==="win32"?"mana.exe":"mana";
fs.mkdirSync(out,{recursive:true});
const manifest=[];
const add=(source,target)=>{
  const dest=path.join(out,...target.split("/"));
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
  const bytes=fs.readFileSync(dest);
  manifest.push({path:target,size:bytes.length,sha256:crypto.createHash("sha256").update(bytes).digest("hex")});
};
add(launcher,exe);
if(process.platform!=="win32")fs.chmodSync(path.join(out,exe),0o755);
for(const f of [...files].sort())add(path.join(root,f),f);
fs.writeFileSync(path.join(out,"MANIFEST.json"),JSON.stringify({format:"mana.native-package.v1",name,version,
  platform:process.platform,arch:process.arch,nodeRequired:false,files:manifest},null,2)+"\n",{flag:"wx"});
const total=manifest.reduce((s,f)=>s+f.size,0);
console.log(`packaged ${out} (${manifest.length} files, ${(total/1048576).toFixed(2)} MiB)`);

if(smoke){
  const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mana-native-smoke-"));
  const windows=process.platform==="win32";
  const system=windows
    ?[path.join(process.env.SystemRoot??"C:\\Windows","System32"),process.env.SystemRoot??"C:\\Windows"]
    :[path.join(work,"bin")];
  // Unix system directories may contain Python (and sometimes Node). Expose only the external
  // commands needed by the smoke, rather than inheriting everything in /usr/bin.
  if(!windows){
    fs.mkdirSync(system[0]);
    for(const tool of ["echo","git"]){
      const source=spawnSync("which",[tool],{encoding:"utf8"});
      if(source.status!==0||!path.isAbsolute(source.stdout.trim()))throw Error(`Smoke requires ${tool}`);
      fs.symlinkSync(source.stdout.trim(),path.join(system[0],tool));
    }
  }
  // Fail closed rather than call the smoke "native-only" on a PATH that carries a runtime.
  const runtimeNames=windows?["node.exe","node.cmd","node.bat","python.exe","python3.exe","py.exe"]:["node","nodejs","python","python3","pypy","pypy3"];
  for(const dir of system)for(const runtime of runtimeNames){
    if(fs.existsSync(path.join(dir,runtime)))throw Error(`Smoke PATH exposes ${runtime}`);
  }
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toUpperCase()!=="PATH"));
  Object.assign(env,{PATH:system.join(path.delimiter),MANA_HOME:path.join(work,"home"),
    NODE_OPTIONS:"--require="+path.join(work,"missing-preload.cjs")});
  for(const k of ["MANA_SESSION_ID","MANA_MISSION_ID","MANA_PROFILE_FILE","MANA_STORAGE"])delete env[k];
  const bin=path.join(out,exe);
  const echo=process.platform==="win32"?["cmd","/d","/c","echo","native"]:["echo","native"];
  const checks=[
    {args:["doctor"],ok:r=>JSON.parse(r.stdout).runtime==="rust"},
    {args:["run","--",...echo],ok:r=>r.stdout.includes("native")},
    {args:["result","show","last"],ok:r=>r.status===0},
    {args:["stats"],ok:r=>r.stdout.startsWith("[MANA STATS]")},
    {args:["skills","search","java"],ok:r=>Array.isArray(JSON.parse(r.stdout))},
    {args:["tools","search","weather"],ok:r=>r.status===0},
    {args:["hook","claude"],input:JSON.stringify({cwd:work,session_id:"smoke",hook_event_name:"Stop"}),ok:r=>r.stdout.trim()==="{}"},
    {args:["hook","claude"],input:"{",status:1,ok:r=>r.stdout===""&&r.stderr.trim()==="SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)"},
    {args:["mcp"],input:[{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"smoke",version:"1"}}},
      {jsonrpc:"2.0",method:"notifications/initialized"},{jsonrpc:"2.0",id:2,method:"tools/list"}].map(m=>JSON.stringify(m)+"\n").join(""),
      ok:r=>r.stdout.trim().split("\n").map(l=>JSON.parse(l)).some(m=>m.id===2&&m.result.tools.some(t=>t.name==="mana_run"))},
  ];
  let failed=0;
  for(const c of checks){
    const r=spawnSync(bin,c.args,{cwd:work,env,input:c.input??"",encoding:"utf8",windowsHide:true});
    let ok=false;try{ok=r.status===(c.status??0)&&c.ok(r);}catch{}
    console.log(`${ok?"PASS":"FAIL"} mana ${c.args.join(" ")}${c.status?` (expected exit ${c.status})`:""}${ok?"":" :: "+(r.stderr||r.stdout).split("\n")[0]}`);
    if(!ok)failed++;
  }
  console.log(`smoke: ${checks.length-failed}/${checks.length}; evidence kept in ${work}`);
  if(failed)process.exitCode=1;
}
