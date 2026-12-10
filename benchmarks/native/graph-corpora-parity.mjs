/** Extended Graph comparison of full assembled graphs and public commands. */
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {indexWorkspace,workspaceGraph} from "../../dist/core/graph/index.js";
import {parser as javaParser} from "@lezer/java";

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
const graphs={};
const commandOutputs=[];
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
  graphs[id]={root,native:nativeGraph,oracle};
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
    commandOutputs.push({corpus:id,args,native,original});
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
// Structured classification against the exhaustive list of legitimate differences
// (benchmarks/native/graph-corpora-legitimate.json). No tolerance threshold: every difference must
// be listed nominatively and its justification is re-checked here; an unlisted difference, a
// listed difference that disappeared or a failed justification is blocking.
const legitimate=JSON.parse(fs.readFileSync(path.join(repo,"benchmarks","native","graph-corpora-legitimate.json"),"utf8"));
const problems=[];
const graphKey=e=>e.id??JSON.stringify([e.source,e.target,e.relation,e.site??null]);
const flat=(value,prefix="",out={})=>{for(const [k,v] of Object.entries(value)){
  if(v&&typeof v==="object"&&!Array.isArray(v))flat(v,prefix+k+".",out);else out[prefix+k]=json(v);}return out;};
const graphDifferences=(native,oracle)=>{
  const found=[];
  for(const kind of ["nodes","edges"]){
    const n=new Map(native[kind].map(e=>[graphKey(e),e])),o=new Map(oracle[kind].map(e=>[graphKey(e),e]));
    for(const key of [...new Set([...n.keys(),...o.keys()])].sort()){
      const a=n.get(key),b=o.get(key);
      if(a&&b&&json(a)===json(b))continue;
      const entry={kind:kind.slice(0,-1),key,side:a&&b?"both":a?"native":"oracle"};
      if(a&&b){const fa=flat(a),fb=flat(b);entry.fields=[...new Set([...Object.keys(fa),...Object.keys(fb)])].filter(f=>fa[f]!==fb[f]).sort();}
      found.push(entry);
    }
  }
  return found;
};
const signature=e=>json({kind:e.kind,key:e.key,side:e.side,fields:e.fields??null});
const classification={};
for(const [id,{root,native,oracle}] of Object.entries(graphs)){
  if(!native){problems.push(id+": no native graph");continue;}
  const expected=legitimate.corpora[id]?.differences??[];
  const found=graphDifferences(native,oracle);
  const expectedSet=new Set(expected.map(signature)),foundSet=new Set(found.map(signature));
  const unlisted=found.filter(e=>!expectedSet.has(signature(e))),vanished=expected.filter(e=>!foundSet.has(signature(e)));
  for(const e of unlisted)problems.push(`${id}: unlisted ${e.kind} difference ${e.key} (${e.side}${e.fields?": "+e.fields.join(","):""})`);
  for(const e of vanished)problems.push(`${id}: listed difference no longer observed ${e.kind} ${e.key}`);
  // Re-check every justification: Lezer errors only on `to` / `>>`, complete native unit.
  const justified=[];
  for(const file of legitimate.corpora[id]?.files??[]){
    const source=fs.readFileSync(path.join(root,file),"utf8");
    const errors=[];javaParser.parse(source).iterate({enter(n){if(n.type.isError)errors.push([n.from,n.to]);}});
    const covered=errors.filter(([a,b])=>b>a).map(([a,b])=>source.slice(a,b));
    const markers=errors.filter(([a,b])=>a===b).every(([a])=>errors.some(([x,y])=>y>x&&/^>>>?$/.test(source.slice(x,y))&&source.slice(y,a).trim()===""));
    const ok=errors.length>0&&covered.every(t=>t==="to"||/^>>>?$/.test(t))&&markers;
    const unit=native.nodes.find(n=>n.id==="file:"+file);
    if(!ok)problems.push(`${id}: ${file} has Lezer errors outside the listed oracle defects: ${JSON.stringify(covered)}`);
    if(!unit||unit.java?.incomplete)problems.push(`${id}: ${file} is not a complete native unit`);
    justified.push({file,lezerErrors:covered,nativeComplete:Boolean(unit&&!unit.java?.incomplete)});
  }
  classification[id]={differences:found.length,listed:expected.length,unlisted:unlisted.length,vanished:vanished.length,justified};
}
// Commands: exact output, except (1) impact answers equal once the engine-identifying fields are
// set aside, (2) the listed common refusals (same exit status; the oracle prints a stack trace),
// (3) validate, whose counts must differ exactly by the listed graph differences.
const ignored=legitimate.commands.impactIgnoredFields;
const refusalListed=(corpus,args)=>legitimate.commands.refusals.some(r=>r.corpus===corpus&&r.command===args[0]&&
  (r.anchor===args[1]||r.anchor===args.slice(1).join(":")));
for(const {corpus,args,native,original} of commandOutputs){
  const label=`${corpus}: ${args.slice(0,args[0]==="impact"?4:1).join(" ")}`;
  if(native.stdout===original.stdout&&native.stderr===original.stderr&&native.status===original.status)continue;
  if(args[0]==="impact"&&native.status===0&&original.status===0){
    const strip=v=>{const c={...JSON.parse(v)};for(const f of ignored)delete c[f];return json(c);};
    if(strip(native.stdout)!==strip(original.stdout))problems.push(label+": impact answers differ beyond "+ignored.join(", "));
    continue;
  }
  if(refusalListed(corpus,args)&&native.status!==0&&native.status===original.status&&native.stdout===""&&original.stdout===""){
    if(!/^Error: /.test(native.stderr)||native.stderr.trim().split("\n").length!==1)problems.push(label+": native refusal is not a single diagnostic line");
    continue;
  }
  if(args[0]==="validate"&&native.status===0&&original.status===0){
    const a=JSON.parse(native.stdout),b=JSON.parse(original.stdout),g=graphs[corpus];
    if(!(a.status==="VALID"&&b.status==="VALID"&&a.nodes-b.nodes===g.native.nodes.length-g.oracle.nodes.length&&a.edges-b.edges===g.native.edges.length-g.oracle.edges.length))
      problems.push(label+": validate differs beyond the listed graph differences");
    continue;
  }
  problems.push(label+": output differs");
}
console.log(JSON.stringify({format:"mana.graph-corpora-parity.v3",platform:process.platform,nodeOnNativePath:false,
  verdict:problems.length?"FAIL":"PASS",problems,classification,corpora:rows},null,2));
process.exitCode=Number(problems.length>0||rows.some(r=>r.nativeIndex.status!==0||!r.snapshot));
