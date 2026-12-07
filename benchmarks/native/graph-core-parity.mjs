/** R6 L7, differential contract for the pure graph operations. Only synthetic inputs, no index
 * writes. The real compiled TypeScript modules and original parsers are the oracle. Rust receives
 * the extracted JSON for Java resolution, NOT source to parse: this does not qualify an AST port.
 * Usage: node benchmarks/native/graph-core-parity.mjs <graph_core_parity> --json
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const bin=path.resolve(process.argv[2]??'');assert.ok(fs.statSync(bin).isFile());
const imp=n=>import(pathToFileURL(path.join(root,'dist','core','graph',n+'.js')).href);
const {validateExtraction,parseGraph,queryGraph}=await imp('validate');
const {sqlObjects}=await imp('sql');const {repoMap,rankedFiles,missionGraph}=await imp('map');
const {resolveJava}=await imp('java-resolve');const {frameworkAnnotations}=await imp('spring');
const {extractFile}=await imp('index');
const normalized=v=>JSON.parse(JSON.stringify(v));
function n(id,label,file,extra={}){return {id,label,file_type:'code',source_file:file,...extra};}
function e(source,target,file,extra={}){return {source,target,relation:'declares',confidence:'EXTRACTED',source_file:file,...extra};}
const graph={nodes:[n('file:src/Service.java','src/Service.java','src/Service.java'),n('service','Service','src/Service.java',{source_location:1,java:{qualified:'demo.Service'},extra:'not projected'}),n('read1','read','src/Service.java',{source_location:3,java:{signature:'read(int)'},startLine:3,endLine:5}),n('read2','read','src/Service.java',{source_location:6,java:{signature:'read(String)'},startLine:6,endLine:8}),n('file:src/client.ts','src/client.ts','src/client.ts'),n('client','ClientHttp','src/client.ts',{source_location:2}),n('file:src/\u{10000}.ts','src/\u{10000}.ts','src/\u{10000}.ts'),n('file:src/\ue000.ts','src/\ue000.ts','src/\ue000.ts')],edges:[e('file:src/Service.java','service','src/Service.java'),e('service','read1','src/Service.java'),e('service','read2','src/Service.java'),e('file:src/client.ts','client','src/client.ts'),e('client','service','src/client.ts',{relation:'calls',confidence:'INFERRED',site:'client',extra:'not projected'})]};
const cases=[];const add=(op,args)=>cases.push({op,...args});
const invalid=[null,[],{}, {nodes:[],links:[]},{nodes:[],edges:null,links:[]},{nodes:[null,[],{},n('a','A','a.ts'),n('a','A','a.ts')],edges:[{},null,e('a','missing','a.ts')]},{nodes:[n('x','\ufeff','a.ts'),n('x','X','a.ts',{file_type:'unknown'})],edges:[e('x','x','a.ts',{confidence:'fake'})]}];
for(const g of [...invalid,graph,{nodes:graph.nodes,links:graph.edges}]){add('validate',{graph:g});add('parse',{graph:g});}
for(const query of ['Service','READ','symbol:/Service/read[0]','symbol:Service/read[1]','symbol:Service/read','symbol:read[2]','symbol:Service//read','symbol:','symbol:/Service/read[0]/','demo.Service','client','\ufeff','missing route','Service Client','ClientHttp','\u{10000}','x'.repeat(257)]){
  for(const limit of [1,3,20,0,101,2.5])add('query',{graph,query,limit});
  for(const limit of [1,5,20]){add('rank',{graph,query,limit});add('mission',{graph,query,limit});}
  for(const budget of [1,12,64,256])for(const javaRelations of [false,true])add('map',{graph,query,budget,javaRelations});
}
const sql=[
  `-- create table mistaken(x text);\ndo $body$ begin execute 'create table fictive(i int)'; end $body$;\n/* outer /* nested */ create table also_wrong(i int); */\nCREATE TABLE IF NOT EXISTS "public"."Invoice" (id int);\nselect 'CREATE TABLE phantom (id int)';\ncreate table accounts (id int);`,
  `-- CREATE VIEW ghost AS SELECT 1;\nCREATE OR REPLACE VIEW shipping.pending AS SELECT 1;\nCREATE MATERIALIZED VIEW IF NOT EXISTS "In Transit" AS SELECT 1;`,
  `-- 😀\nCREATE\n TABLE\tIF NOT EXISTS "a"."b""c" (id int);`,
  `do $$ CREATE TABLE ghost(x int) $$;\nCREATE TABLE real_table(i int);`,
  `select 'abc\\\ncreate table hidden(i int)'; CREATE TABLE shown(i int);`,
  `CREATE OR ALTER MATERIALIZED VIEW x AS SELECT 1; /* unterminated CREATE TABLE nope(x int);`,
  `xCREATE TABLE no1(i int); _CREATE TABLE no2(i int); 9CREATE TABLE no3(i int);\nCREATE\ufeffTABLE yes(i int);`,
  `create table a.b.c(i int); create table "x.y"(id int); create table $bad(i int);`,
  `create table "a\nb" (i int);\ncreate table two(i int);`,
  `create table a. ; create table b.c (i int);`
];
for(const text of sql)add('sql',{text});
let seed=0x5eeda7;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};const pick=a=>a[Math.floor(rand()*a.length)];
for(let i=0;i<200;i++){
  const ddl=pick(['CREATE TABLE','create OR REPLACE view','create materialized view','CREATE\nTABLE IF NOT EXISTS']);
  const name=pick(['accounts','demo.orders','"Quoted Name"','"a"."B"','x$1','_id']);
  const noise=pick(['-- CREATE TABLE fake(i int);\n',"select 'CREATE TABLE fake(i int)';\n",'/* nested /* X */ CREATE TABLE fake(i int); */\n','do $x$ create table hidden(i int); $x$;\n','-- \u{1f600}\n','']);
  add('sql',{text:`${noise}${ddl} ${name} (id int);\n${noise}`});
}
for(let trial=0;trial<80;trial++){
  const nodes=[],edges=[];let count=3+Math.floor(rand()*8);
  for(let i=0;i<count;i++){
    const file=`src/${pick(['Stock','Invoice','Order','Ledger','Client','équipement','HttpClient'])}${i}.${i%2?'java':'ts'}`,id=`file:${file}`;
    nodes.push(n(id,file,file));
    for(let k=0;k<3;k++){const label=pick(['StockCheck','read','persistOrder','Invoice','écriture','HTTP','findClient']);const sid=`${id}#${k}`;nodes.push(n(sid,label,file,{source_location:k+1}));edges.push(e(id,sid,file));}
  }
  for(let k=0;k<count*2;k++){const a=pick(nodes),b=pick(nodes);edges.push(e(a.id,b.id,a.source_file,{relation:'calls',confidence:pick(['INFERRED','RESOLVED','AMBIGUOUS','UNRESOLVED']),...(k%3?{site:a.id}:{})}));}
  const g={nodes,edges},query=pick(['Stock read','Invoice','Order client','écriture','missing xyz','StockCheck','HttpClient']);
  add('rank',{graph:g,query,limit:10});add('map',{graph:g,query,budget:128,javaRelations:trial%2===0});add('mission',{graph:g,query,limit:5});
}
const javaCorpora=[
  {'src/main/java/a/Port.java':'package a; public interface Port { int read(int i); int read(String s); }','src/main/java/b/Port.java':'package b; public interface Port { void write(); }','src/main/java/c/Use.java':'package c; import a.Port; class Use { Port port; Use(Port p) {port=p;} int run(int i) {port.read(i);port.read("x");return port.read(unknown());} Missing missing; }','src/main/java/c/Impl.java':'package c; import a.Port; abstract class Impl implements Port {} record Pair(int id) {} enum State { OK }'},
  {'one/src/main/java/p/T.java':'package p; public class T {}','two/src/main/java/p/T.java':'package p; public class T {}','three/src/main/java/q/Use.java':'package q; import p.T; class Use { T data; }','one/src/main/java/p/Use.java':'package p; class Use { T data; }','one/src/main/java/r/Use.java':'package r; import absent.T; class Use { T data; }'},
  {'src/main/java/demo/Services.java':'package demo; import org.springframework.stereotype.*; import org.springframework.beans.factory.annotation.Autowired; import org.springframework.context.annotation.*; interface Repo {} @Repository class Db implements Repo {} @Service class Consumer { @Autowired Repo repo; Consumer(Repo r){} } @Configuration class Factory { @Bean Repo make(){return new Db();} } @Component class Mixed { Mixed(){} Mixed(Repo r){} }','src/test/java/demo/Checks.java':'package demo; import org.junit.jupiter.api.Test; class Checks { @Test void verify(){ new Consumer(null); } }','src/main/java/demo/Imposter.java':'package demo; import other.Service; @Service class Imposter { Imposter(Repo r) {} }'},
  {'Runner.java':'class Runner { Tool tool; void run(){tool.perform();} }','Tool.java':'class Tool { void perform(){} }'},
  {'src/main/java/p/Outer.java':'package p; class Outer { class Inner { void take(int... xs) {} } Inner field; void use(){field.take(1,2); this.use();} }','src/test/java/p/TestOnly.java':'package p; class TestOnly {}','src/main/java/p/Use.java':'package p; class Use { TestOnly absent; Outer o; }'}
];
for(const sources of javaCorpora){const parts=Object.entries(sources).map(([f,s])=>extractFile(f,s));add('java',{graph:normalized({nodes:parts.flatMap(g=>g.nodes),edges:parts.flatMap(g=>g.edges)})});}
for(const imports of [[],['org.springframework.stereotype.*'],['org.springframework.stereotype.Service'],['other.Service','org.springframework.stereotype.*'],['org.springframework.stereotype.Service','other.Service'],['jakarta.inject.*','org.junit.jupiter.api.Test']])add('annotations',{raw:['Service','org.springframework.stereotype.Service','other.Service','Inject','Test','Bean','RestController'],imports});
async function oracle(c){switch(c.op){
  case 'validate':return validateExtraction(c.graph);case 'parse':return parseGraph(c.graph);case 'sql':return sqlObjects(c.text);
  case 'query':return queryGraph(parseGraph(c.graph),c.query,c.limit);case 'rank':return rankedFiles(parseGraph(c.graph),c.query,c.limit);
  case 'map':return repoMap(parseGraph(c.graph),c.query,c.budget,c.javaRelations);case 'mission':return missionGraph(parseGraph(c.graph),c.query,c.limit);
  case 'annotations':return frameworkAnnotations(c.raw,c.imports);case 'java':{const g=normalized(c.graph);resolveJava(g);return parseGraph(g);}
}}
const child=spawn(bin,[],{stdio:['pipe','pipe','inherit'],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
const report={format:'mana.graph-core-parity.v1',platform:process.platform,cases:0,byOperation:{},mismatches:0};
const examples=[];try{
  for(const c of cases){let want;try{want={value:normalized(await oracle(c))};}catch(e){want={error:String(e.message)};}
    child.stdin.write(JSON.stringify(c)+'\n');let line=await lines.next();if(line.done)throw Error('Native graph example exited early');
    const got=JSON.parse(line.value);report.cases++;report.byOperation[c.op]=(report.byOperation[c.op]??0)+1;
    try{assert.deepEqual(got,want);}catch{report.mismatches++;if(examples.length<4)examples.push({case:c,want,got});}
  }
  child.stdin.end();const exit=await closed;assert.equal(exit.code,0);assert.equal(report.mismatches,0);
  report.status='PASS';
}catch(e){report.status='FAIL';report.error=String(e);process.exitCode=1;child.kill();}
finally{console.log(JSON.stringify(report));for(const e of examples)console.error(JSON.stringify(e).slice(0,6000));}
