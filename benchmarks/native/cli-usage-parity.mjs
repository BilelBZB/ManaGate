/** Native help contract (functional since 11 December 2026; historically a byte parity with the
 * TypeScript usage). The help is now written in Rust (`native/src/help.rs`), an intentional
 * difference: the frozen TypeScript usage cannot document Rust-only commands. Checked from a
 * package holding just the launcher (no Node, no dist):
 * - `mana` without arguments (no terminal): the usage on stderr, exit 2;
 * - `mana --help`, `mana -h`, `mana help`: the same usage on stdout, exit 0;
 * - every invocation form of the frozen TypeScript usage is still documented (nothing dropped);
 * - `mana help <family>` and `mana <family> --help` for every family: description + its lines;
 * - the Rust-only commands are documented, `mana learn` with its whole lifecycle;
 * - an unknown command: exit 2. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const launcher = path.resolve(process.argv[2] ?? "");
const root = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(),"mana-usage-"));
const bin = path.join(root,path.basename(launcher));
fs.copyFileSync(launcher,bin);
fs.chmodSync(bin,0o755);
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>name.toLowerCase()!=="path"&&name!=="NODE_OPTIONS"));
const run = args => spawnSync(bin,args,{env:{...env,PATH:root},cwd:root,encoding:"utf8",input:""});
let cases = 0;
const bare = run([]);
assert.equal(bare.status,2);assert.equal(bare.stdout,"");assert.match(bare.stderr,/^Mana Gate \(native\)\n\nUsage:\n/);
const usage = bare.stderr.trimEnd();cases++;
for(const args of [["--help"],["-h"],["help"]]){
  const r = run(args);
  assert.equal(r.status,0,args.join(" "));assert.equal(r.stderr,"");assert.equal(r.stdout.trimEnd(),usage);cases++;
}
// Nothing documented by the frozen TypeScript usage disappears.
const frozen = fs.readFileSync(fileURLToPath(new URL("../../src/cli/usage.ts",import.meta.url)),"utf8");
const lines = usage.split("\n").map(l=>l.trim());
// Leading command words only (stop at the first argument, option or comment).
const head = l => { const w=[]; for(const t of l.split(/\s+/)){ if(!/^[a-z][a-z-]*$/.test(t)||w.length===3)break; w.push(t);} return w.join(" "); };
for(const old of frozen.split("\n").map(l=>l.trim()).filter(l=>l.startsWith("mana "))){
  // Compare the command words (`mana result grep`, `mana stats | gain` → both documented).
  for(const form of old.split(" | ").map(f=>f.startsWith("mana ")?f:"mana "+f)){
    const words = head(form);
    assert.ok(lines.some(l=>head(l)===words||head(l).startsWith(words+" ")||(words.split(" ").length>2&&head(l)===words.split(" ").slice(0,2).join(" "))),"dropped from the help: "+form);
    cases++;
  }
}
// Every family has its help, both ways.
const families = [...new Set(lines.filter(l=>l.startsWith("mana ")).map(l=>l.split(/\s+/)[1]))];
for(const f of families){
  for(const args of [["help",f],[f,"--help"]]){
    const r = run(args);
    assert.equal(r.status,0,args.join(" "));
    assert.match(r.stdout,new RegExp("^mana "+f+"\\n\\n"));
    for(const l of lines.filter(l=>l.split(/\s+/)[1]===f))assert.ok(r.stdout.includes(l),f+": "+l);
    cases++;
  }
}
for(const rustOnly of ["mana learn promote","mana learn status","mana learn enable <policy-id>","mana learn disable","mana learn reset","mana learn rollback","mana learn audit","mana self update","mana value","mana repeats","mana reuse"])
  assert.ok(lines.some(l=>l.startsWith(rustOnly)),"undocumented: "+rustOnly);
assert.equal(run(["help","no-such-command"]).status,2);cases++;
console.log(JSON.stringify({format:"mana.cli-help.v2",platform:process.platform,families:families.length,cases,mismatches:0}));
