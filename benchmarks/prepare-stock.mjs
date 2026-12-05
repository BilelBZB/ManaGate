import {execFileSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
const project=fileURLToPath(new URL("../",import.meta.url));
const seed=path.join(project,"benchmarks/tasks/stock");
const cache=path.join(project,".tmp-dist");
await fs.mkdir(cache,{recursive:true});
const trial=await fs.mkdtemp(path.join(process.argv.includes("--external")?os.tmpdir():cache,"stock-"));
const files=[".gitignore","pom.xml","src/main/java/bench/StockController.java","src/test/java/bench/StockControllerTest.java",
  "ui/stock.component.ts","ui/acceptance.mjs","ui/package.json","ui/package-lock.json","ui/tsconfig.json","availability.sql","ui/sql-acceptance.mjs","check.mjs"];
for(const file of files){
  await fs.mkdir(path.dirname(path.join(trial,file)),{recursive:true});
  await fs.copyFile(path.join(seed,file),path.join(trial,file));
}
const git=(...args)=>execFileSync("git",args,{cwd:trial,encoding:"utf8",stdio:["ignore","pipe","pipe"],env:{...process.env,
  GIT_AUTHOR_DATE:"2026-01-01T12:00:00Z",GIT_COMMITTER_DATE:"2026-01-01T12:00:00Z",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:path.join(cache,"empty-gitconfig")}});
git("init","-b","main");git("-c","core.autocrlf=false","add",".");
git("-c","user.name=Mana benchmark","-c","user.email=fixture@example.invalid","commit","-m","Stock acceptance seed");
if(process.argv.includes("--share-deps")){
  const deps=process.env.MANA_BENCH_READONLY_NODE??path.join(seed,"ui/node_modules");await fs.access(deps);
  await fs.symlink(deps,path.join(trial,"ui/node_modules"),process.platform==="win32"?"junction":"dir");
}
// Only the independent positive control receives a known correction.
const extension=process.argv.includes("--reference-extension");
if(extension || process.argv.includes("--reference")){
  for(const [file,from,to] of [[files[2],"onHand - reserved","Math.max(0, onHand - reserved)"],
    ["availability.sql","on_hand - reserved AS","CASE WHEN on_hand IS NULL OR reserved IS NULL THEN NULL ELSE GREATEST(0, on_hand - reserved) END AS"],
    ["ui/stock.component.ts","return this.available ?","return this.available !== null ?"]]){
    const target=path.join(trial,file),source=await fs.readFile(target,"utf8");
    if(!source.includes(from))throw Error("Reference correction no longer matches "+file);
    await fs.writeFile(target,source.replace(from,to));
  }
}
if(extension){
  const java=path.join(trial,files[2]),component=path.join(trial,"ui/stock.component.ts"),view=path.join(trial,"availability.sql");
  await fs.writeFile(java,(await fs.readFile(java,"utf8")).replace("Availability(int available)","Availability(int available, boolean backordered)").replace("onHand - reserved));","onHand - reserved), reserved > onHand);"));
  await fs.writeFile(component,(await fs.readFile(component,"utf8")).replace("  get label()", '  @Input() backordered: boolean | null = null;\n  get backorderLabel(): string {return this.backordered === null ? "Unknown" : this.backordered ? "Backordered" : "Available";}\n\n  get label()'));
  await fs.writeFile(view,(await fs.readFile(view,"utf8")).replace(" AS available"," AS available, reserved > on_hand AS backordered"));
}
console.log(JSON.stringify({trial,revision:git("rev-parse","HEAD").trim(),reference:extension||process.argv.includes("--reference")}));
