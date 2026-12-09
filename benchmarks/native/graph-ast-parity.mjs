/** Cold and incremental AST contract against the TypeScript workspace index. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.statSync(launcher).isFile(), "Expected the native launcher");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "graph-ast-"));
const project = path.join(work, "fixture");
fs.mkdirSync(project);
execFileSync("git", ["init", "--quiet", project]);
const write = (file, value) => fs.writeFileSync(path.join(project, file), value);
write(".gitignore", "excluded.ts\n");
write("excluded.ts", "function excluded() {}");
write("schema.sql", "CREATE TABLE stock(id int);\n");
write("Stock.java", [
  "package inventory;",
  "import org.springframework.web.bind.annotation.*;",
  "@RestController @RequestMapping(\"/api\") class Stock {",
  "  @GetMapping(\"/stock\") int available(int reserved) { return total() - reserved; }",
  "  int total() { return 17; }",
  "}",
].join("\r\n"));
write("client.ts", [
  "/* \u{1f980} */ import { HttpClient as Http } from '@angular/common/http';",
  "class Client {",
  "  constructor(private http: Http) {}",
  "  list() { return this.http.get('/api/stock'); }",
  "}",
].join("\n"));
const oracle = path.join(work, "oracle");
const native = path.join(work, "native");
const env = { ...process.env };
for (const name of ["NODE_OPTIONS", "MANA_PROFILE_FILE", "MANA_NATIVE_TRACE", "MANA_CONTEXT_MODE"]) {
  delete env[name];
}
const cli = path.join(repo, "dist", "cli", "index.js");
const windows = process.platform === "win32";
const locate = windows ? path.join(process.env.SystemRoot, "System32", "where.exe") : "which";
const git = execFileSync(locate, [windows ? "git.exe" : "git"], {encoding:"utf8"}).split(/\r?\n/)
  .map(line=>line.trim()).filter(path.isAbsolute)
  .find(file => !fs.existsSync(path.join(path.dirname(file), windows ? "node.exe" : "node")));
assert.ok(git, "The native fixture requires a Git directory without Node");
assert.ok(!fs.existsSync(path.join(path.dirname(launcher), windows ? "node.exe" : "node")));
const runtimeEnv = Object.fromEntries(Object.entries(env).filter(([key])=>key.toLowerCase()!=="path"));
runtimeEnv.PATH = path.dirname(git);
function index(home, useNative) {
  const cmd = useNative ? launcher : process.execPath;
  const args = [...(useNative ? [] : [cli]), "graph", "index"];
  return spawnSync(cmd, args, {
    cwd: project,
    env: { ...(useNative ? runtimeEnv : env), MANA_HOME: home, MANA_EXPERIMENTAL_GRAPH_AST: useNative ? "1" : "0", MANA_EXPERIMENTAL_GRAPH_JS: useNative ? "1" : "0" },
    encoding: "utf8",
    timeout: 60000,
  });
}
function read(home) {
  const graphs = path.join(home, "graphs");
  const [key] = fs.readdirSync(graphs);
  return fs.readFileSync(path.join(graphs, key, "index.json"), "utf8");
}

const reference = index(oracle, false);
assert.equal(reference.status, 0, reference.stderr);
const cold = index(native, true);
assert.equal(cold.status, 0, cold.stderr);
assert.deepEqual(JSON.parse(cold.stdout), { parsed: 3, reused: 0, skipped: 0, removed: 0 });
const initial = read(native);
const parsed = JSON.parse(initial);
assert.equal(parsed.extractor, "rust-ast-2", "Index must be produced by the native AST route");
const expected = JSON.parse(read(oracle)).entries;
assert.deepEqual(Object.keys(parsed.entries).sort(), ["Stock.java", "client.ts", "schema.sql"]);
const incremental = index(native, true);
assert.equal(incremental.status, 0, incremental.stderr);
assert.deepEqual(JSON.parse(incremental.stdout), { parsed: 0, reused: 3, skipped: 0, removed: 0 });
write("client.ts", "function invalid(");
const invalid = index(native, true);
assert.equal(invalid.status, 1, invalid.stderr);
assert.equal(read(native), initial, "An extraction error must keep the previous index intact");
write("client.ts", "function changed() { return 17; }");
fs.renameSync(path.join(project, "Stock.java"), path.join(project, "Warehouse.java"));
const changed = index(native, true);
assert.equal(changed.status, 0, changed.stderr);
assert.deepEqual(JSON.parse(changed.stdout), { parsed: 2, reused: 1, skipped: 0, removed: 1 });
assert.deepEqual(Object.keys(JSON.parse(read(native)).entries).sort(), ["Warehouse.java", "client.ts", "schema.sql"]);

write("module.js", "export function total() { return Math.abs(-1); }");
const javascript = index(native, true);
assert.equal(javascript.status, 0, javascript.stderr);
assert.deepEqual(JSON.parse(javascript.stdout), { parsed: 1, reused: 3, skipped: 0, removed: 0 });
const jsGraph = JSON.parse(read(native)).entries["module.js"].graph;
assert.deepEqual(jsGraph.nodes.map(n => n.label), ["module.js", "total", "abs"]);
assert.equal(jsGraph.edges[1].source, jsGraph.nodes[1].id);

// Deletion from the visible source set (move the synthetic file to an unindexed suffix).
fs.renameSync(path.join(project,"module.js"),path.join(project,"module.retained"));
const removed=index(native,true);
assert.equal(removed.status,0,removed.stderr);
assert.deepEqual(JSON.parse(removed.stdout),{parsed:0,reused:3,skipped:0,removed:1});
assert.ok(!Object.hasOwn(JSON.parse(read(native)).entries,"module.js"));

// A fresh package without dist must refuse an index produced by the oracle, including
// when the source bytes are unchanged. Reindexing must not reuse entries across engines.
const pkg=path.join(work,"native-only");fs.mkdirSync(pkg);
const packaged=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,packaged);
fs.chmodSync(packaged,0o755);
const latestOracle=index(oracle,false);
assert.equal(latestOracle.status,0,latestOracle.stderr);
const oracleIndex=read(oracle);
const cross=spawnSync(packaged,["graph","search","changed"],{cwd:project,encoding:"utf8",
  env:{...runtimeEnv,MANA_HOME:oracle,MANA_EXPERIMENTAL_GRAPH_AST:"1"}});
assert.equal(cross.status,1,cross.stderr);
assert.match(cross.stderr,/Graph index was built by another extractor/);
assert.equal(read(oracle),oracleIndex,"A read refusal must not change the cache");
const switched=index(oracle,true);
assert.equal(switched.status,0,switched.stderr);
assert.deepEqual(JSON.parse(switched.stdout),{parsed:3,reused:0,skipped:0,removed:0});
assert.equal(JSON.parse(read(oracle)).extractor,"rust-ast-2");

const files = Object.keys(expected).sort();
let mismatches = 0;
for (const file of files) {
  try {
    assert.deepEqual(parsed.entries[file], expected[file]);
  } catch (error) {
    console.error(file, error.message);
    ++mismatches;
  }
}
console.log(JSON.stringify({format:"mana.graph-ast-parity.v1",platform:process.platform,files:files.length,nativeOnlyJavaScript:1,removedEntries:1,crossExtractorRefused:true,crossExtractorReparsed:3,nodeOnPath:false,mismatches}));
process.exitCode = Number(mismatches !== 0);
