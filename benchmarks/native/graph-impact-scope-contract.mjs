/**
 * Contract: native `graph impact` sees exactly the oracle's universe (`src/core/graph/impact.ts`):
 * the indexed sources only, fixed NodeNext options, no tsconfig, no `node_modules`, no `@types`.
 *
 * One fixture is queried twice: without anything on disk beyond its sources, then with an
 * installed `rxjs` package, `@types/node`, and a tsconfig whose `paths`/`baseUrl` would map the
 * bare specifiers. The oracle must not change, and the native answers must equal the oracle's
 * in both runs (or be refused in both, never differ). Positive and negative cases cover the rules
 * this scope decides: members of values from unresolved imports (`any`), literal-valued enums,
 * excess literal keys, union constituents and an unrelated homonym member, a relative import
 * naming no indexed source.
 *
 * Usage: node benchmarks/native/graph-impact-scope-contract.mjs <mana-launcher> [--json]
 */
import {impactResult} from "./graph-impact-result.mjs";
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: graph-impact-scope-contract.mjs <mana-launcher>");
const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"impact-scope-"));
const root=path.join(work,"ws");fs.mkdirSync(path.join(root,"src"),{recursive:true});
const write=(name,text)=>{fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.writeFileSync(path.join(root,name),text);};
write("src/model.ts",`export enum LoadingState {
  NOT_LOADED = "NOT_LOADED",
  LOADED = "LOADED",
}
export interface Comment { id: string; body: string; }
export interface Other { text: string; kind: string; }
export type Sel = { kind: "full" } | { kind: "raw"; text?: string; ranges: number[] };
`);
write("src/use.ts",`import { BehaviorSubject } from "rxjs";
import { readFileSync } from "node:fs";
import { Missing } from "./not-indexed.js";
import { LoadingState, type Comment, type Other, type Sel } from "./model.js";
export class Service {
  private subject = new BehaviorSubject<string | null>(null);
  public current = this.subject.asObservable();
  state = LoadingState.NOT_LOADED;
}
export class View {
  constructor(private readonly service: Service, private readonly missing: Missing) {}
  go(o: Other, s: Sel): string {
    this.service.current.pipe().subscribe({
      next: (v: string) => v,
    });
    this.missing.anything.subscribe({ next: 1 });
    this.service.state = LoadingState.LOADED;
    const c: Comment = { id: "1", body: "b", extra: "x" };
    void readFileSync;
    return c.id + o.text + o.kind + s.kind;
  }
}
`);
const g=(...a)=>execFileSync("git",["-c","user.email=a@b","-c","user.name=a",...a],{cwd:root});
g("init","-q");g("add","-A");g("commit","-qm","fixture");
const source=f=>fs.readFileSync(path.join(root,f),"utf8").split("\n");
const at=(f,line,word,nth=1)=>{const s=source(f)[line-1];let i=-1;for(let k=0;k<nth;k++)i=s.indexOf(word,i+1);assert.ok(i>=0,word);return [f,line,i+1];};
const positions=[
  at("src/use.ts",14,"next"),          // key of a literal passed to a member of `any` (rxjs unresolved)
  at("src/use.ts",16,"next"),          // same through a relative import naming no indexed source
  at("src/use.ts",17,"LOADED"),        // enum member
  at("src/model.ts",3,"LOADED"),       // its declaration
  at("src/model.ts",2,"NOT_LOADED"),   // the other member: negative neighbour
  at("src/use.ts",18,"extra"),         // excess literal key
  at("src/use.ts",18,"id"),            // declared literal key: Comment.id
  at("src/model.ts",6,"text"),         // Other.text: homonym of a union constituent member
  at("src/model.ts",6,"kind"),         // Other.kind: idem
  at("src/use.ts",7,"current"),        // field typed from an unresolved package
];
const ask=(engine,[f,l,c],home)=>{
  const r=engine==="native"
    ?spawnSync(launcher,["graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:home,MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0"}})
    :spawnSync(process.execPath,[cli,"graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:home}});
  return impactResult(engine,r)??"REFUSED";
};
const runs=[];
for(const installed of [false,true]){
  if(installed){
    write("node_modules/rxjs/package.json",'{"name":"rxjs","types":"index.d.ts"}');
    write("node_modules/rxjs/index.d.ts","export declare class BehaviorSubject<T> { constructor(v: T); asObservable(): { pipe(): { subscribe(o: { next(v: T): void }): void } }; }\n");
    write("node_modules/@types/node/fs.d.ts",'declare module "node:fs" { export function readFileSync(p: string): string; }\n');
    write("tsconfig.json",'{"compilerOptions":{"baseUrl":".","paths":{"rxjs":["node_modules/rxjs/index.d.ts"]}}}\n');
  }
  const home=path.join(work,"home-"+installed);
  runs.push(positions.map(p=>({oracle:ask("oracle",p,home+"-o"),native:ask("native",p,home+"-n")})));
}
let answered=0,refused=0;
for(const [i,p] of positions.entries()){
  const [bare,installed]=[runs[0][i],runs[1][i]];
  assert.equal(installed.oracle,bare.oracle,`${p.join(":")}: the oracle must not see installed packages`);
  for(const run of [bare,installed]){
    if(run.native==="REFUSED"){assert.equal(run.oracle,"REFUSED",`${p.join(":")}: native refused an oracle answer`);refused++;continue;}
    assert.equal(run.native,run.oracle,`${p.join(":")}: native differs from the oracle`);
    answered++;
  }
  assert.equal(installed.native,bare.native,`${p.join(":")}: native changed with packages on disk`);
}
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.graph-impact-scope.v1",platform:process.platform,positions:positions.length,answered,refused,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
