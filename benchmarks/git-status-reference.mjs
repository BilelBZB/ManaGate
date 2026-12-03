import {spawnSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const project=fileURLToPath(new URL("../",import.meta.url));
const rtk=path.resolve(process.argv[2]??"");
await fs.access(rtk);
const cache=path.join(project,".tmp-dist");
await fs.mkdir(cache,{recursive:true});
const run=await fs.mkdtemp(path.join(cache,"git-status-"));
const cwd=path.join(run,"repo"),db=path.join(run,"rtk");
await Promise.all([fs.mkdir(cwd),fs.mkdir(db)]);
const env={...process.env,MANA_HOME:path.join(run,"mana"),MANA_SESSION_ID:"GITBENCH",RTK_DB_PATH:path.join(db,"history.db"),
  RTK_RECALL_DB:path.join(db,"recall.db"),CLAUDE_CONFIG_DIR:path.join(db,"claude"),LC_ALL:"C",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:path.join(run,"empty-gitconfig")};
function call(bin,args){
  const start=performance.now();
  const r=spawnSync(bin,args,{cwd,env,encoding:"utf8",timeout:30000,windowsHide:true,maxBuffer:2**20});
  if(r.error || r.status!==0)throw Error(bin+" failed "+(r.error?.message??r.stderr));
  return {text:r.stdout,stderr:r.stderr,ms:Math.round(performance.now()-start)};
}
call("git",["init","-b","main"]);
await fs.writeFile(path.join(cwd,"Invoice.java"),"class Invoice {}\n");
call("git",["add","Invoice.java"]);
call("git",["-c","user.name=Benchmark","-c","user.email=bench@example.invalid","commit","-m","fixture"]);
await fs.appendFile(path.join(cwd,"Invoice.java"),"// changed\n");
const paths=Array.from({length:120},(_,i)=>"generated-"+String(i).padStart(3,"0")+".sql");
for(const name of paths)await fs.writeFile(path.join(cwd,name),"select 1;\n");
const gitArgs=["status","--untracked-files=all"];
const cli=path.join(project,"dist","cli","index.js");
function gate(text){
  const recovered=new Set(paths.filter(name=>text.includes(name)));
  for(const match of text.matchAll(/generated-(\d{3})\.sql \.\. generated-(\d{3})\.sql \(step 1, (\d+) paths\)/g)){
    const begin=Number(match[1]),end=Number(match[2]);
    if(end-begin+1!==Number(match[3]))throw Error("Invalid reported range");
    for(let i=begin;i<=end;i++)recovered.add("generated-"+String(i).padStart(3,"0")+".sql");
  }
  return {modifiedPath:text.includes("Invoice.java"),lastUntracked:text.includes(paths.at(-1)),visibleUntracked:paths.filter(name=>text.includes(name)).length,reconstructedUntracked:recovered.size,complete:paths.every(p=>recovered.has(p))};
}
const version=call(rtk,["--version"]).text.trim();
const mode=process.argv.includes("--minimal")?"reduce":"run";
const rows=[];
for(const order of [["native","rtk","mana"],["rtk","mana","native"],["mana","native","rtk"]]){
  for(const arm of order){
    const r=arm==="native"?call("git",gitArgs):arm==="rtk"?call(rtk,["git",...gitArgs]):call(process.execPath,[cli,mode,"--","git",...gitArgs]);
    rows.push({arm,ms:r.ms,stdoutTokens:await countTokens(r.text),stderrTokens:await countTokens(r.stderr),...gate(r.text)});
  }
}
const recall=call(process.execPath,[cli,"recall","last","--grep",paths[60]]);
console.log(JSON.stringify({version,mode,command:["git",...gitArgs],tokenizer:"o200k_base",scope:"completed command output; three repetitions of unchanged status",rows,
  targetedRecall:{tokens:await countTokens(recall.text),interiorPath:recall.text.includes(paths[60])}},null,2));
