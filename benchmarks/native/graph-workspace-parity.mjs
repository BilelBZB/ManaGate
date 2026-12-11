/** Native cache and graph query/selection contract. AST extraction/impact are NOT qualified by this test.
 * Since the native extractor became the default index, this contract qualifies the reversible
 * TypeScript-index path (`MANA_EXPERIMENTAL_GRAPH_AST=0`): the hybrid launcher serves the Lezer
 * index from its cache and delegates extraction. The default is graph-default-backend-contract. */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"graph-workspace-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),process.platform==="win32"?"junction":"dir");
// A hybrid package is declared by its marker (AGENTS.md, Rust-only decision); without it the launcher is native-only.
fs.writeFileSync(path.join(pkg,".mana-hybrid"),"");
const cli=path.join(repo,"dist","cli","index.js");
const clean={...process.env,MANA_SESSION_ID:"graph-workspace",MANA_EXPERIMENTAL_GRAPH_AST:"0"};
for(const k of ["MANA_HOME","MANA_MISSION_ID","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_NATIVE_TRACE","NODE_OPTIONS"])delete clean[k];
let cases=0,native=0;
function run(engine,cwd,args,home,requireNative=false){
  const n=engine==="rust";
  const a=spawnSync(n?bin:process.execPath,n?args:[cli,...args],{cwd,env:{...clean,MANA_HOME:home,...(n?{MANA_NATIVE_TRACE:"1"}:{})},encoding:"utf8",timeout:60000,maxBuffer:16*1024*1024,windowsHide:true});
  if(a.error)throw a.error;
  const lines=a.stderr.split("\n");
  if(n){const routed=lines.some(l=>/"path":"graph-native"/.test(l));if(routed)native++;if(requireNative)assert.ok(routed,JSON.stringify(args)+": delegated");}
  return {status:a.status,stdout:a.stdout,stderr:lines.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"")};
}
const ws=path.join(work,"project");fs.mkdirSync(ws);execFileSync("git",["init","--quiet",ws]);
const homes={rust:path.join(work,"rust"),ts:path.join(work,"ts")};
const write=(name,body)=>{const f=path.join(ws,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body);};
function compare(args){
  const a=run("rust",ws,args,homes.rust,true),b=run("ts",ws,args,homes.ts);
  assert.deepEqual(a,b,JSON.stringify(args));assert.equal(a.status,0);cases++;
}
write("schema.sql","-- create table ignored(id int);\nCREATE TABLE accounts (id int);\nCREATE VIEW reporting.account AS SELECT id FROM accounts;\n");
compare(["graph","index"]);compare(["graph","index"]);
compare(["graph","search","account","20"]);compare(["graph","map","account","256"]);
write("Stock.java",["package inventory;","class Stock {",...Array(20).fill(""),"  int available(int reserved) {","    if(reserved<0) throw new IllegalArgumentException();","    return 17-reserved;","  }","}"].join("\r\n"));
write("Orders.java",'import org.springframework.web.bind.annotation.*;\n@RestController @RequestMapping("/api") class Orders { @GetMapping("/orders") String list(){return "";} }');
write("client.ts",'import {HttpClient} from "@angular/common/http"; class Client {constructor(private http:HttpClient) {} list(){return this.http.get("/api/orders")} }');
for(const h of Object.values(homes))assert.equal(run("ts",ws,["graph","index"],h).status,0);
compare(["graph","index"]); // native reuses the already-extracted AST entries
for(const q of ["Stock","symbol:/Stock/available","Orders","GET /api/orders","client","missing"])compare(["graph","search",q,"20"]);
compare(["graph","map","available reserved","256"]);
compare(["graph","select","available reserved","170"]);
fs.appendFileSync(path.join(ws,"Stock.java"),"\n// changed after indexing\n");
compare(["graph","select","available reserved","170"]); // withhold stale evidence
console.log(JSON.stringify({format:"mana.graph-workspace-parity.v1",platform:process.platform,cases,native,mismatches:0,astQualified:false,work}));
