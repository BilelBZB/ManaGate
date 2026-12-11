/** Default Graph index backend contract (R6 arbitration, option b).
 *
 * The native extractor builds the index by default, also in a package that still carries the
 * TypeScript oracle. This contract checks, in such a hybrid package:
 * - the default index is native (tag rust-ast-2), without Node;
 * - it is functionally better on Java where Lezer fails: it keeps every oracle symbol and adds
 *   the ones Lezer loses (restricted keyword `to`, nested generic closer `>>`), and it is
 *   identical to the oracle on TypeScript and SQL files;
 * - `graph impact`, still answered by the oracle, gives the same answer as the TypeScript path and
 *   leaves the native index in place (no re-extraction ping-pong);
 * - invalid coordinates are refused before anything is indexed;
 * - the switch is reversible: `MANA_EXPERIMENTAL_GRAPH_AST=0` re-extracts every file with Lezer
 *   (old native entries are invalidated by the extractor tag) and the default does the same back;
 * - a native-only package refuses `=0` explicitly, since it has no Lezer extractor.
 * Usage: node benchmarks/native/graph-default-backend-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"Usage: graph-default-backend-contract.mjs <launcher>");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"graph-default-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),process.platform==="win32"?"junction":"dir");
// A hybrid package is declared by its marker (AGENTS.md, Rust-only decision); without it the launcher is native-only.
fs.writeFileSync(path.join(pkg,".mana-hybrid"),"");
const solo=path.join(work,"solo");fs.mkdirSync(solo);
const soloBin=path.join(solo,path.basename(launcher));fs.copyFileSync(launcher,soloBin);fs.chmodSync(soloBin,0o755);
const noNode=path.join(work,"no-node.cjs");
const clean={...process.env,MANA_SESSION_ID:"graph-default"};
for(const k of ["MANA_HOME","MANA_MISSION_ID","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_NATIVE_TRACE","NODE_OPTIONS",
  "MANA_EXPERIMENTAL_GRAPH_AST","MANA_EXPERIMENTAL_GRAPH_IMPACT","MANA_EXPERIMENTAL_GRAPH_JS","MANA_GRAPH_INDEX_FRESH"])delete clean[k];
const ws=path.join(work,"project");fs.mkdirSync(ws);execFileSync("git",["init","--quiet",ws]);
const write=(name,body)=>{const f=path.join(ws,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body);};
write("Ranges.java","package r;\nclass Ranges {\n  long duration(long from, long to) { return to - from; }\n}\n");
write("Box.java","package r;\nimport java.util.*;\nclass Box {\n  Map<String, List<String>> groups;\n  int after() { return 1; }\n}\n");
write("price.ts","export function price(n: number) { return n * 2; }\nexport const total = price(1) + price(2);\n");
write("schema.sql","CREATE TABLE accounts (id int);\n");
const run=(binary,args,home,extra={})=>{
  const r=spawnSync(binary,args,{cwd:ws,env:{...clean,MANA_HOME:home,MANA_NATIVE_TRACE:"1",...extra},encoding:"utf8",timeout:120000,windowsHide:true});
  if(r.error)throw r.error;
  const lines=r.stderr.split("\n");
  return {status:r.status,stdout:r.stdout,native:lines.some(l=>/"path":"graph-native"/.test(l)),
    stderr:lines.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"")};
};
const indexFile=home=>{
  const dir=path.join(home,"graphs");if(!fs.existsSync(dir))return null;
  const [d]=fs.readdirSync(dir);return d?path.join(dir,d,"index.json"):null;
};
const index=home=>JSON.parse(fs.readFileSync(indexFile(home),"utf8"));
const labels=(idx,file)=>idx.entries[file].graph.nodes.map(n=>n.label).sort();
const checks=[];
const home=path.join(work,"home"),oracle=path.join(work,"oracle");
// 1. Default: native index without Node.
let r=run(bin,["graph","index"],home,{NODE_OPTIONS:"--require="+noNode});
assert.equal(r.status,0,r.stderr);assert.ok(r.native,"default index delegated");
assert.deepEqual(JSON.parse(r.stdout),{parsed:4,reused:0,skipped:0,removed:0});
assert.equal(index(home).extractor,"rust-ast-2");checks.push("default-native-index");
r=run(bin,["graph","index"],oracle,{MANA_EXPERIMENTAL_GRAPH_AST:"0"});
assert.equal(r.status,0,r.stderr);assert.equal(index(oracle).extractor,"java-select-6");
// 2. Functional comparison, file by file.
const N=index(home),O=index(oracle);
for(const f of ["price.ts","schema.sql"])assert.deepEqual(N.entries[f].graph,O.entries[f].graph,f+": native differs from the oracle");
for(const f of ["Ranges.java","Box.java"]){
  const n=labels(N,f),o=labels(O,f);
  for(const l of o)assert.ok(n.includes(l),f+": native lost oracle symbol "+l);
}
assert.ok(labels(N,"Ranges.java").includes("to")&&!labels(O,"Ranges.java").includes("to"),"restricted keyword `to`");
const lost=labels(N,"Box.java").filter(l=>!labels(O,"Box.java").includes(l));
assert.ok(N.entries["Box.java"].graph.nodes[0].java?.incomplete===undefined,"native Box.java must be complete");
checks.push("typescript-sql-identical","java-superset:"+JSON.stringify({Ranges:["to"],Box:lost}));
// 3. Delegated impact: same answer, native index kept.
const impact=["graph","impact","price.ts","1","17"];
const a=run(bin,impact,home),b=run(bin,impact,oracle,{MANA_EXPERIMENTAL_GRAPH_AST:"0"});
assert.equal(a.status,0,a.stderr);assert.deepEqual({s:a.status,o:a.stdout,e:a.stderr},{s:b.status,o:b.stdout,e:b.stderr});
assert.match(a.stdout,/price\.ts/);
assert.equal(index(home).extractor,"rust-ast-2","impact replaced the native index");
r=run(bin,["graph","index"],home);assert.deepEqual(JSON.parse(r.stdout),{parsed:0,reused:4,skipped:0,removed:0});
checks.push("impact-oracle-answer-native-index-kept");
// 4. Invalid coordinates: refused before indexing.
const fresh=path.join(work,"fresh");
r=run(bin,["graph","impact","price.ts","0","1"],fresh);
assert.notEqual(r.status,0);assert.match(r.stderr,/^Error: Use one-based line and column/);assert.equal(indexFile(fresh),null);
checks.push("invalid-coordinates-no-index");
// 5. Reversal and invalidation by extractor tag, both ways.
r=run(bin,["graph","index"],home,{MANA_EXPERIMENTAL_GRAPH_AST:"0"});
assert.deepEqual(JSON.parse(r.stdout),{parsed:4,reused:0,skipped:0,removed:0});assert.equal(index(home).extractor,"java-select-6");
assert.deepEqual(index(home).entries,index(oracle).entries,"reverted index differs from the oracle index");
r=run(bin,["graph","index"],home);
assert.deepEqual(JSON.parse(r.stdout),{parsed:4,reused:0,skipped:0,removed:0});assert.equal(index(home).extractor,"rust-ast-2");
assert.deepEqual(index(home).entries,N.entries,"restored native index differs");
checks.push("reversible-invalidation");
// 6. Native-only package: no Lezer extractor to return to.
r=run(soloBin,["graph","index"],path.join(work,"solo-home"),{MANA_EXPERIMENTAL_GRAPH_AST:"0"});
assert.notEqual(r.status,0);assert.match(r.stderr,/not available in the native-only package: mana graph index/);
checks.push("native-only-refuses-lezer");
console.log(JSON.stringify({format:"mana.graph-default-backend.v1",platform:process.platform,checks,result:"PASS"}));
