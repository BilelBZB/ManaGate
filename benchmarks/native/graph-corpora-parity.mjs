/** Extended Graph comparison of full assembled graphs and public commands. */
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {indexWorkspace,workspaceGraph} from "../../dist/core/graph/index.js";

const [launcher,snapshot,angular,mana,manaSha]=process.argv.slice(2);
assert.ok(launcher&&snapshot&&angular&&mana&&/^[0-9a-f]{40}$/.test(manaSha),"Supply launcher, graph_snapshot example, pinned Angular checkout, and Mana Gate snapshot with its SHA");
const repo=path.resolve(fileURLToPath(new URL("../../",import.meta.url)));
const cli=path.join(repo,"dist","cli","index.js");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"mana-graph-corpora-"));
const java=path.join(work,"java-fixtures");
fs.mkdirSync(java);
fs.cpSync(path.join(repo,"benchmarks","tasks","stock","src"),path.join(java,"src"),{recursive:true});
fs.cpSync(path.join(repo,"benchmarks","tasks","graph-java-overlay","src"),path.join(java,"src"),{recursive:true});
execFileSync("git",["init","--quiet",java]);
const sha=(text)=>createHash("sha256").update(text).digest("hex");
const windows=process.platform==="win32";
const locate=windows?path.join(process.env.SystemRoot,"System32","where.exe"):"which";
const git=execFileSync(locate,[windows?"git.exe":"git"],{encoding:"utf8"}).split(/\r?\n/)
  .map(line=>line.trim()).filter(path.isAbsolute)
  .find(file=>!fs.existsSync(path.join(path.dirname(file),windows?"node.exe":"node")));
assert.ok(git,"The native corpus requires a Git directory without Node");
const clean={...process.env};
for(const name of Object.keys(clean)) {
  if(name.toLowerCase()==="path"||["NODE_OPTIONS","MANA_NATIVE_TRACE","MANA_PROFILE_FILE"].includes(name)) delete clean[name];
}
const nativeEnv={...clean,PATH:path.dirname(git),MANA_EXPERIMENTAL_GRAPH_AST:"1",MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_JS:"0"};
const oracleEnv={...clean,PATH:process.env.PATH??process.env.Path};
const artifacts=path.join(work,"native-bin");
fs.mkdirSync(artifacts);
const bin=path.join(artifacts,path.basename(launcher));
const graphExample=path.join(artifacts,path.basename(snapshot));
fs.copyFileSync(launcher,bin);
fs.copyFileSync(snapshot,graphExample);
fs.chmodSync(bin,0o755);
fs.chmodSync(graphExample,0o755);
const corpora=[
  {id:"mana-java-fixtures",root:java,query:"holds reservation controller",search:"StockController",impact:[["src/main/java/bench/StockController.java","StockController"]]},
  {id:"angular-realworld",root:path.resolve(angular),query:"ArticlesService HttpClient",search:"AppComponent",impact:[
    ["src/app/app.component.ts","AppComponent"],
    ["src/main.ts","appConfig"],
    ["src/main.ts","error(err)"],
    ["src/app/features/article/services/articles.service.ts","get(slug"],
  ]},
  {id:"mana-gate",root:path.resolve(mana),query:"graph indexWorkspace workspaceGraph",search:"extractFile",impact:[
    ["src/core/graph/index.ts","extractFile"],
    ["src/core/graph/index.ts","visibleSources"],
    ["src/core/graph/index.ts","indexWorkspace"],
    ["src/core/graph/index.ts","workspaceGraph"],
  ]},
];
const stable=(value)=>Array.isArray(value)?value.map(stable):
  value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const json=(value)=>JSON.stringify(stable(value));
function call(exe,args,cwd,home,env){
  const child=spawnSync(exe,args,{cwd,env:{...env,MANA_HOME:home},encoding:"utf8",
    timeout:120000,maxBuffer:96*1024*1024,windowsHide:true});
  if(child.error)return {status:child.status,stdout:child.stdout??"",stderr:String(child.error)};
  return {status:child.status,stdout:child.stdout,stderr:child.stderr};
}
function diff(native,oracle,key){
  const n=native[key],o=oracle[key];
  const remaining=new Map();
  for(const entry of o){const item=json(entry);remaining.set(item,(remaining.get(item)??0)+1);}
  let extra=0;
  const examples=[];
  const identity=row=>row.id??(row.target?JSON.stringify([row.source,row.target,row.relation]):JSON.stringify([row.file,row.line,row.column]));
  const existing=new Map(o.map(row=>[identity(row),row]));
  for(const entry of n) {
    const item=json(entry),count=remaining.get(item)??0;
    if(count)remaining.set(item,count-1);
    else {
      ++extra;
      if(examples.length<4) {
        const previous=existing.get(identity(entry));
        const changed=previous&&Object.keys({...previous,...entry}).filter(name=>json(previous[name])!==json(entry[name]));
        examples.push({id:entry.id,source:entry.source,target:entry.target,relation:entry.relation,file:entry.file,line:entry.line,column:entry.column,write:entry.write,changed});
      }
    }
  }
  return {native:n.length,oracle:o.length,exact:json(n)===json(o),
    nativeOnly:extra,oracleOnly:[...remaining.values()].reduce((a,b)=>a+b,0),nativeExamples:examples};
}
function position(root,[file,symbol]){
  const source=fs.readFileSync(path.join(root,file),"utf8");
  const index=source.indexOf(symbol);
  assert.ok(index>=0,"Expected a stable impact anchor in "+file);
  const lines=source.slice(0,index).split("\n");
  return [file,String(lines.length),String(lines.at(-1).length+1)];
}
const rows=[];
for(const {id,root,query,search,impact} of corpora){
  const nativeHome=path.join(work,id+"-native"),oracleHome=path.join(work,id+"-oracle");
  const revision=id==="angular-realworld"?
    execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim():manaSha;
  const stats=await indexWorkspace(root,oracleHome);
  const oracle=await workspaceGraph(root,oracleHome);
  const indexed=call(bin,["graph","index"],root,nativeHome,nativeEnv);
  let snapshotResult=null;
  let nativeGraph;
  if(indexed.status===0) {
    const native=call(graphExample,[],root,nativeHome,nativeEnv);
    if(native.status===0){
      const graph=nativeGraph=JSON.parse(native.stdout);
      snapshotResult={nodes:diff(graph,oracle,"nodes"),edges:diff(graph,oracle,"edges"),
        nativeSha:sha(json(graph)),oracleSha:sha(json(oracle))};
    } else snapshotResult={status:native.status,error:native.stderr};
  }
  const commands=[];
  const nativeGraphPath=path.join(work,id+"-native-graph.json");
  const oracleGraphPath=path.join(work,id+"-oracle-graph.json");
  fs.writeFileSync(oracleGraphPath,JSON.stringify(oracle));
  if(nativeGraph) fs.writeFileSync(nativeGraphPath,JSON.stringify(nativeGraph));
  const argsByEngine=[
    [["validate",nativeGraphPath],["validate",oracleGraphPath]],
    [["query",nativeGraphPath,search,"12"],["query",oracleGraphPath,search,"12"]],
    ...[["search",search,"12"],["map",query,"1024"],["select",query,"1024"],...impact.map(anchor=>["impact",...position(root,anchor)])]
      .map(args=>[args,args]),
  ];
  for(const [args,oracleArgs] of argsByEngine){
    const original=call(process.execPath,[cli,"graph",...oracleArgs],root,oracleHome,oracleEnv);
    const native=call(bin,["graph",...args],root,nativeHome,nativeEnv);
    const compareReferences=args[0]==="impact"&&native.status===0&&original.status===0;
    const nativeImpact=compareReferences?JSON.parse(native.stdout):null;
    const oracleImpact=compareReferences?JSON.parse(original.stdout):null;
    commands.push({command:args[0],...(args[0]==="impact"?{position:args.slice(1)}:{}),nativeStatus:native.status,oracleStatus:original.status,
      exactOutput:native.stdout===original.stdout,
      exactStderr:native.stderr===original.stderr,
      nativeBytes:Buffer.byteLength(native.stdout),oracleBytes:Buffer.byteLength(original.stdout),
      nativeOutputSha:sha(native.stdout),oracleOutputSha:sha(original.stdout),
      ...(compareReferences?{
        nativeBackend:nativeImpact.backend,oracleBackend:oracleImpact.backend,
        references:diff(nativeImpact,oracleImpact,"references"),
        countsMatch:nativeImpact.total===oracleImpact.total&&nativeImpact.omitted===oracleImpact.omitted,
        testsMatch:json(nativeImpact.tests)===json(oracleImpact.tests),
      }:{}),
      ...(native.status!==0?{nativeReason:native.stderr.split("\n")[0]}:{}),
      ...(original.status!==0?{oracleReason:original.stderr.split("\n")[0]}:{})});
  }
  rows.push({id,revision,oracleIndex:stats,nativeIndex:{status:indexed.status,
    ...(indexed.status===0?JSON.parse(indexed.stdout):{error:indexed.stderr})},
    snapshot:snapshotResult,commands});
}
console.log(JSON.stringify({format:"mana.graph-corpora-parity.v2",platform:process.platform,nodeOnNativePath:false,corpora:rows},null,2));
process.exitCode=Number(rows.some(r=>r.nativeIndex.status!==0||!r.snapshot?.edges?.exact||
  !r.snapshot?.nodes?.exact||r.commands.some(cmd=>!cmd.exactOutput||!cmd.exactStderr||cmd.nativeStatus!==cmd.oracleStatus)));
