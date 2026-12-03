import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const dir=path.resolve(process.argv[2]);
await fs.mkdir(dir,{recursive:true});
if((await fs.readdir(dir)).length) throw new Error("Provide an empty pilot directory");
const seed=path.join(dir,"seed");
await fs.mkdir(seed);
const gitArgs=(cwd,args)=>cwd===project ? ["-c","safe.directory="+project.replaceAll("\\","/"),...args] : args;
const git=(cwd,...args)=>execFileSync("git",gitArgs(cwd,args),{cwd,stdio:["ignore","pipe","pipe"]}).toString().trim();
git(seed,"init","-b","main");
await fs.writeFile(path.join(seed,"Invoice.java"),[
  "class Invoice {",
  "  static int payable(int gross, int credit) { return gross - credit; }",
  "  public static void main(String[] args) {",
  "    System.out.println(payable(Integer.parseInt(args[0]), Integer.parseInt(args[1])));",
  "  }","}","",
].join("\n"));
// Keep the same clean Git revision and test program in every arm.
await fs.writeFile(path.join(seed,".gitignore"),"*.class\n");
await fs.writeFile(path.join(seed,"acceptance.cjs"),[
  "const {execFileSync}=require('node:child_process');",
  "execFileSync('javac',['Invoice.java']);",
  "for(const [gross,credit,expected] of [[10,3,7],[2,5,0],[0,0,0],[5,5,0]]) {",
  "  const actual=Number(execFileSync('java',['-cp','.','Invoice',String(gross),String(credit)],{encoding:'utf8'}).trim());",
  "  if(actual!==expected) {console.error('AssertionFailed: gross='+gross+' credit='+credit+' expected='+expected+' actual='+actual); process.exit(1);}",
  "}","console.log('PASS 4 assertions');","",
].join("\n"));
git(seed,"add",".");
git(seed,"-c","user.name=Mana Fixture","-c","user.email=fixture@example.invalid","commit","-m","Synthetic invoice acceptance baseline");

// Compile the historic execution pipeline directly, sharing the installed compiler and runtime packages.
const baseline="5124703f766ab8baea7a21ca19d27f5ac506b0bf";
const temp=path.join(project,".tmp-dist","java-pilot-"+path.basename(dir));
await fs.mkdir(temp,{recursive:true});
const names=git(project,"ls-tree","-r","--name-only",baseline,"src").split(/\r?\n/);
for(const name of names) {
  const dst=path.join(temp,name);
  await fs.mkdir(path.dirname(dst),{recursive:true});
  await fs.writeFile(dst,execFileSync("git",gitArgs(project,["show",baseline+":"+name]),{cwd:project}));
}
await fs.writeFile(path.join(temp,"tsconfig.json"),JSON.stringify({extends:path.join(project,"tsconfig.json"),
  compilerOptions:{outDir:"dist",rootDir:"src",declaration:false,declarationMap:false},include:["src/core/execution/execute.ts"]}));
execFileSync(process.execPath,[path.join(project,"node_modules/typescript/bin/tsc"),"-p",path.join(temp,"tsconfig.json")],{cwd:project});
const manifest={fixtureCommit:git(seed,"rev-parse","HEAD"),baseline,head:git(project,"rev-parse","HEAD"),seed,
  pipelines:{B:path.join(temp,"dist/core/execution/execute.js"),C:path.join(project,"dist/core/execution/execute.js")}};
await fs.writeFile(path.join(dir,"manifest.json"),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({fixtureCommit:manifest.fixtureCommit,baseline,head:manifest.head}));
