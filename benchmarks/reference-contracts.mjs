import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import ts from "typescript";
import {extractFile} from "../dist/core/graph/index.js";
import {queryGraph} from "../dist/core/graph/validate.js";
import {ResultStore} from "../dist/core/storage/store.js";
import {readResultPage} from "../dist/core/retrieval/page.js";

const lock=JSON.parse(await fs.readFile("references/upstream/research.lock.json","utf8")).repositories;
async function upstream(repo,file) {
  const descriptor=lock[repo].files.find(f=>f.path===file);
  const name=path.resolve(".mana-upstream-cache/research",repo,lock[repo].revision,file);
  const bytes=await fs.readFile(name);
  assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),descriptor.sha);
  return {name,text:bytes.toString("utf8")};
}

const schema=await upstream("oraios/serena","src/serena/symbol.py");
const source="class Parcel {\n label(i:number):string;\n label(i:string):string;\n label(i:unknown){return String(i)}\n} class Other {\n label(){return 1}\n}";
const graph=extractFile("Parcel.ts",source);
const patterns=["label","label[0]","label[1]","label[3]","Parcel","Other/label","/Other/label[0]","Parcel/label[2]","/Parcel/label","/label","parcel/label","/Parcel/label[9]"];
const symbols=[[1,[["Parcel",null]]],[2,[["Parcel",null],["label",0]]],[3,[["Parcel",null],["label",1]]],
  [4,[["Parcel",null],["label",2]]],[5,[["Other",null]]],[6,[["Other",null],["label",null]]]];
// Run the two pinned class definitions with their display mixin stubbed. All matching code is original.
const program=[
  "import ast,json,sys","from pathlib import Path","tree=ast.parse(Path(sys.argv[1]).read_text(encoding='utf-8'))",
  "classes=[c for c in tree.body if isinstance(c,ast.ClassDef) and c.name in ('NamePathComponent','NamePathMatcher')]",
  "ns={'ToStringMixin':object,'NAME_PATH_SEP':'/'}",
  "exec('from __future__ import annotations\\n'+'\\n'.join(ast.unparse(c) for c in classes),ns)",
  "patterns,symbols=json.load(sys.stdin)",
  "print(json.dumps([[n for n,parts in symbols if ns['NamePathMatcher'](p,False).matches_reversed_components(iter([ns['NamePathComponent'](*v) for v in reversed(parts)]))] for p in patterns]))"
].join("\n");
const python=spawnSync(process.env.PYTHON??(process.platform==="win32"?"py":"python3"),["-B","-c",program,schema.name],
  {input:JSON.stringify([patterns,symbols]),encoding:"utf8",env:{...process.env,PYTHONUTF8:"1"}});
assert.equal(python.status,0,python.error?.message??python.stderr);
const ref=JSON.parse(python.stdout);
const names=patterns.map((pattern,i)=>{
  const lines=queryGraph(graph,"symbol:"+pattern).nodes.map(n=>n.source_location);
  assert.deepEqual(lines,ref[i],pattern);
  return {pattern,lines};
});

const original=await upstream("Open330/context-compress","src/util/byte-budget.ts");
const js=ts.transpileModule(original.text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {truncateToBytes}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
await fs.mkdir(".tmp-dist",{recursive:true});
const home=await fs.mkdtemp(path.resolve(".tmp-dist/bytes-contract-"));
const store=new ResultStore(home),session="BYTES",id="B0D1CAFE",files=store.paths(session,id);
await fs.mkdir(files.directory,{recursive:true});
const texts=["é界🌱référence".repeat(12),"à🌱\n観測\ntrace-é\n".repeat(9),""];
const pages=[];
for(const [i,raw] of texts.entries()){
  await fs.writeFile(files.stdout,raw);
  for(const size of [4,5,7,13,16,63]){
    let offset=0, rebuilt="",count=0,identical=0;
    do{
      const answer=await readResultPage(session,id,"stdout",offset,size,store);
      const remaining=Buffer.from(raw).subarray(offset).toString("utf8");
      const comparison=truncateToBytes(remaining,size,"");
      assert.ok(Buffer.byteLength(answer.text)<=size);
      if(comparison===answer.text)identical++;
      rebuilt+=answer.text;count++;
      if(answer.nextOffset===null)break;
      assert.ok(answer.nextOffset>offset);offset=answer.nextOffset;
    }while(true);
    assert.equal(rebuilt,raw);
    if(!raw.includes("\n"))assert.equal(identical,count);
    pages.push({text:i,bytes:size,pages:count,samePrefix:identical,reconstructs:true});
  }
}
console.log(JSON.stringify({scope:"Serena matcher with supplied AST hierarchy. Context Compress truncateToBytes with empty marker versus Mana file pages at identical offsets. Mana may prefer a complete line.",serena:lock["oraios/serena"].revision,names,contextCompress:lock["Open330/context-compress"].revision,pages},null,2));
