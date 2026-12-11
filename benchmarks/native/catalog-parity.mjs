/**
 * Contract: `mana tools search <query> [catalog] [limit]` natively (native/src/catalog.rs) against
 * `parseCatalog`/`searchCatalog` (src/core/tools/catalog.ts) through the TypeScript CLI: the bundled
 * public-apis catalog and generated catalogs (escaped pipes, credentials, internationalised and
 * upper-case hosts, ports, queries, duplicates, malformed rows, CRLF), queries with several terms,
 * limits in and out of range. Compared: status, stdout, stderr without stack frames and the
 * `catalog` recalls charged in `retrievals.jsonl` (clocks masked).
 *
 * Usage: node benchmarks/native/catalog-parity.mjs <mana-launcher> [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: catalog-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"catalog-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),windows?"junction":"dir");
// A hybrid package is declared by its marker (AGENTS.md, Rust-only decision); without it the launcher is native-only.
fs.writeFileSync(path.join(pkg,".mana-hybrid"),"");
const cwd=path.join(work,"ws");fs.mkdirSync(cwd);
const clean={...process.env,MANA_SESSION_ID:"catalog-parity"};
for(const k of ["MANA_HOME","MANA_API_CATALOG","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE"])delete clean[k];
const custom=path.join(work,"custom.md");
fs.writeFileSync(custom,["# T","### Animals ","| API | Description | Auth | HTTPS | CORS |","|:---|---|---|---|---|",
  "| [Cat Facts](https://Cat.Example.COM) | Daily \\| facts | `apiKey` | Yes | No |","| [Cat Facts](https://cat.example.com/) | dup | | Yes | No |",
  "| [Dogs](https://user:pw@dogs.example) | creds | | Yes | No |","| [Bücher](https://bücher.example/path?q=1#x) | books | OAuth | Yes | Yes |",
  "| [Port](http://example.com:80/a/../b) | normalised | | No | Unknown |","| bad | row |","| [NoDesc](https://x.example) |  | | Yes | No |",
  "|[Tight](https://tight.example)|tight|apiKey|Yes|No|","### Finance\r","| Name | Description | Auth | HTTPS | CORS |","| [Bank](https://BANK.example:443/) | money \\| api | `OAuth` | Yes | Yes |","|",""].join("\n"));
const queries=[["weather"],["animal","facts"],["cat"],["book"],["money","api"],["zzz-nothing"],["   "],["API","DATA","free"],["https"],["oauth"],["é"]];
const limits=[undefined,"1","3","50","51","0","2.5","abc"];
const mask=t=>t.replace(/"at":"[^"]+"/g,'"at":"<clock>"');
let cases=0,native=0;const homes={a:path.join(work,"ha"),b:path.join(work,"hb")};
for(const q of queries)for(const file of [undefined,custom])for(const limit of (file?limits:limits.slice(0,4))){
  if(limit!==undefined&&file===undefined)continue;
  const args=["tools","search",q.join(" "),...(file?[file]:[]),...(limit!==undefined?[limit]:[])];
  const a=spawnSync(bin,args,{cwd,env:{...clean,MANA_HOME:homes.a,MANA_NATIVE_TRACE:"1"},windowsHide:true});
  const b=spawnSync(process.execPath,[cli,...args],{cwd,env:{...clean,MANA_HOME:homes.b},windowsHide:true});
  const traced=a.stderr.toString().split("\n");if(traced.some(l=>/"path":"catalog-native"/.test(l)))native++;
  const errA=traced.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
  const label=JSON.stringify(args.slice(2));
  assert.equal(a.status,b.status,label+": status "+errA);
  assert.equal(a.stdout.toString(),b.stdout.toString(),label+": stdout");
  assert.equal(errA,b.stderr.toString().replace(/\n    at .*/g,""),label+": stderr");
  const r=h=>{const f=path.join(h,"sessions","catalog-parity","retrievals.jsonl");return fs.existsSync(f)?mask(fs.readFileSync(f,"utf8")):"";};
  assert.equal(r(homes.a),r(homes.b),label+": retrievals");
  cases++;
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.catalog-parity.v1",platform:process.platform,cases,native,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
