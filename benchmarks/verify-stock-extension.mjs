import {execFileSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
const project=fileURLToPath(new URL("../",import.meta.url));
const proposal=await fs.realpath(process.argv[2]);
const reference=process.argv.includes("--share-deps");
const {trial}=JSON.parse(execFileSync(process.execPath,["benchmarks/prepare-stock.mjs",...(reference?["--share-deps"]:[])],{cwd:project,encoding:"utf8"}));
const allowed=["src/main/java/bench/StockController.java","ui/stock.component.ts","availability.sql"];
for(const file of allowed){
  const source=await fs.realpath(path.join(proposal,file));
  if(path.relative(proposal,source).split(path.sep).join("/")!==file)throw Error("Invalid proposal file");
  await fs.copyFile(source,path.join(trial,file));
}
await fs.copyFile(path.join(project,"benchmarks/acceptance/StockExtensionTest.java"),path.join(trial,"src/test/java/bench/StockExtensionTest.java"));
await fs.copyFile(path.join(project,"benchmarks/acceptance/stock-extension.mjs"),path.join(trial,"ui/extension.mjs"));
if(process.env.MANA_BENCH_MAVEN_CACHE){
  await fs.mkdir(path.join(trial,".mvn"));
  await fs.writeFile(path.join(trial,".mvn/maven.config"),"-o\n-Dmaven.repo.local="+path.resolve(process.env.MANA_BENCH_MAVEN_CACHE).replaceAll("\\","/")+"\n");
}
const env={...process.env,MANA_BENCH_ARM:"A"};
const run=(bin,args,cwd)=>execFileSync(bin,args,{cwd,env,stdio:"inherit",windowsHide:true});
const ui=path.join(trial,"ui");
if(!reference){
  if(process.platform==="win32")run(process.env.ComSpec??"cmd.exe",["/d","/c","npm.cmd","ci"],ui);
  else run("npm",["ci"],ui);
}
for(const task of ["spring","angular","sql"])run(process.execPath,["check.mjs",task],trial);
run(process.execPath,["extension.mjs"],ui);
console.log("PASS independent stock extension "+path.basename(trial));
