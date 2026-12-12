/**
 * Contract: native `graph impact` against the oracle on every identifier of a fixture written
 * to exercise the typing rules of the native evaluator, with positive and negative neighbours:
 * enums, excess literal keys, unions and intersections, namespace imports, qualified and
 * unresolved type names, index signatures, `T["k"]`, `o["k"]`, destructuring declarations and
 * assignments, tuples from array literals, rest elements, `??=`, narrowing by `instanceof` and
 * type guards, returned literals, packages the oracle cannot see.
 *
 * Every position must be identical or refused by the native side, never different; the answered
 * share is reported, and a fixed list of positives must be answered.
 *
 * Usage: node benchmarks/native/graph-impact-rules-contract.mjs <mana-launcher> [--json]
 *        [--reference=<git-ref>] uses the exact dd343a0 fixture tree for stable comparisons.
 * The alternate local ref is useful with a reconstructed bundle; its tree must match exactly.
 */
import {impactResult} from "./graph-impact-result.mjs";
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import {fileURLToPath} from "node:url";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: graph-impact-rules-contract.mjs <mana-launcher>");
const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
const fixture=fileURLToPath(new URL("./fixtures/impact-rules",import.meta.url));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"impact-rules-"));
const root=path.join(work,"ws");
const reference=process.argv.find(a=>a.startsWith("--reference="))?.slice("--reference=".length);
const referenceTree="14c5e8744c492a2ab49d732025d35cefb8a7c5d3";
if(reference!==undefined){
  assert.ok(reference&&!reference.startsWith("-"),"invalid reference ref");
  const repo=fileURLToPath(new URL("../..",import.meta.url));
  const git=(...args)=>execFileSync("git",args,{cwd:repo,maxBuffer:16*1024*1024});
  assert.equal(git("rev-parse",`${reference}:benchmarks/native/fixtures/impact-rules`).toString().trim(),referenceTree,"reference fixture tree changed");
  fs.mkdirSync(root,{recursive:true});
  for(const item of git("ls-tree","-r","-z",referenceTree).toString().split("\0").filter(Boolean)){
    const match=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(item);
    assert.ok(match,"unexpected reference fixture entry");
    const dest=path.resolve(root,match[2]);
    assert.ok(dest.startsWith(root+path.sep),"reference fixture escapes root");
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,git("cat-file","blob",match[1]));
  }
}else fs.cpSync(fixture,root,{recursive:true});
const g=(...a)=>execFileSync("git",["-c","user.email=a@b","-c","user.name=a",...a],{cwd:root});
g("init","-q");g("add","-A");g("commit","-qm","fixture");
const dump=process.env.MANA_IMPACT_DUMP;
if(dump){
  fs.writeFileSync(dump,"",{flag:"wx"});
  fs.writeFileSync(dump+".trace","",{flag:"wx"});
}
const trace=data=>{if(dump)fs.appendFileSync(dump+".trace",JSON.stringify(data)+"\n");};
const ask=(engine,f,l,c)=>{
  const key={engine,f,l,c};
  trace({...key,start:Date.now()});
  const r=engine==="native"
    ?spawnSync(launcher,["graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"n"),MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0"}})
    :spawnSync(process.execPath,[cli,"graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"o")}});
  trace({...key,end:Date.now(),exit:r.status,signal:r.signal,error:r.error?.code,
    stderr:r.stderr?.slice(-2048)});
  return impactResult(engine,r)??"REFUSED";
};
const positions=[];
for(const f of fs.readdirSync(path.join(root,"src")).sort()){
  const name="src/"+f,src=ts.createSourceFile(name,fs.readFileSync(path.join(root,name),"utf8"),ts.ScriptTarget.ESNext,true);
  const visit=n=>{if(ts.isIdentifier(n)){const lc=src.getLineAndCharacterOfPosition(n.getStart());positions.push([name,lc.line+1,lc.character+1,n.text]);}ts.forEachChild(n,visit);};
  visit(src);
}
// Answers the native side must give (each was a refusal or a divergence before its rule).
const requiredCurrent=["src/e.ts:3:3","src/ca.ts:1:36","src/da.ts:1:22","src/da.ts:2:22","src/i.ts:4:26","src/m.ts:1:22","src/q.ts:5:37","src/q.ts:5:47","src/un.ts:1:22","src/rr.ts:1:33","src/u.ts:2:26","src/either.ts:1:27","src/either.ts:4:26","src/either.ts:7:12","src/either.ts:7:29","src/either.ts:10:19","src/keyof.ts:1:26","src/keyof.ts:2:26","src/keyof.ts:3:30","src/keyof.ts:4:31","src/keyof.ts:7:65","src/keyof.ts:7:80","src/spread.ts:1:26","src/spread.ts:2:19","src/spread.ts:4:30","src/spread.ts:5:17","src/spread.ts:6:24","src/spread.ts:7:28","src/spread.ts:8:25","src/spread.ts:9:44","src/enum-calc.ts:1:22","src/enum-calc.ts:1:35","src/enum-calc.ts:1:44","src/enum-calc.ts:1:57","src/enum-calc.ts:1:68","src/enum-calc.ts:1:83","src/enum-calc.ts:2:23","src/enum-calc.ts:2:36","src/enum-calc.ts:2:45","src/enum-calc.ts:3:25","src/enum-calc.ts:3:42","src/enum-calc.ts:3:58","src/enum-calc.ts:4:26","src/enum-calc.ts:4:44","src/enum-calc.ts:5:7","src/enum-calc.ts:6:18","src/enum-calc.ts:7:29","src/enum-calc.ts:8:30","src/enum-calc.ts:9:52","src/enum-client.ts:2:24","src/enum-client.ts:2:36","src/enum-client.ts:2:53","src/enum-client.ts:3:26","src/guard-local.ts:1:22","src/guard-local.ts:2:22","src/guard-local.ts:4:36","src/guard-local.ts:4:56","src/guard-local.ts:7:26","src/guard-local.ts:8:30","src/guard-local.ts:11:28","src/guard-local.ts:11:47","src/guard-local.ts:12:16","src/guard-local.ts:20:29","src/guard-related.ts:20:28","src/guard-related.ts:21:60"];
const fixedReference=["src/a.ts:1:18","src/a.ts:2:14","src/a.ts:2:17","src/a.ts:6:17","src/a.ts:6:22","src/a.ts:7:1","src/a.ts:8:14","src/a.ts:9:14","src/a.ts:10:14","src/a.ts:10:19","src/i.ts:7:71","src/n.ts:3:28","src/n.ts:4:9","src/n.ts:5:32"];
const namespaceRequired=["src/namespace-client.ts:2:9","src/namespace-client.ts:3:31","src/namespace-client.ts:3:53","src/namespace-client.ts:3:83","src/namespace-client.ts:4:29","src/namespace-client.ts:4:60","src/namespace-export.ts:1:18","src/namespace-export.ts:2:17","src/namespace-export.ts:2:29","src/namespace-export.ts:3:14","src/namespace-export.ts:3:25","src/namespace-export.ts:4:14"];
const nullishReference=["src/q.ts:1:22","src/q.ts:2:32","src/q.ts:9:12","src/q.ts:9:22","src/q.ts:9:50","src/q.ts:9:62"];
const nullishRequired=["src/nullish-record.ts:1:34","src/nullish-record.ts:1:57","src/nullish-record.ts:1:80","src/nullish-record.ts:4:39","src/nullish-record.ts:4:57","src/nullish-record.ts:4:81","src/nullish-record.ts:5:19","src/nullish-record.ts:7:34","src/nullish-record.ts:8:68"];
const indexReference=["src/ca.ts:2:39","src/q.ts:3:17"];
const indexRequired=["src/index-parameter.ts:1:14","src/index-parameter.ts:2:27","src/index-parameter.ts:3:30","src/index-parameter.ts:4:27","src/index-parameter.ts:6:31","src/index-parameter.ts:5:35","src/index-parameter.ts:5:69"];
const inlineReference=["src/u.ts:1:21","src/u.ts:1:40","src/u.ts:1:53","src/u.ts:1:68","src/u.ts:1:91","src/u.ts:1:107","src/u.ts:5:14","src/u.ts:6:14","src/u.ts:6:27","src/u.ts:6:38","src/u.ts:7:9","src/u.ts:7:34","src/u.ts:8:30"];
const inlineRequired=["src/discriminated-inline.ts:1:26","src/discriminated-inline.ts:1:44","src/discriminated-inline.ts:1:68","src/discriminated-inline.ts:1:96","src/discriminated-inline.ts:1:114","src/discriminated-inline.ts:1:138","src/discriminated-inline.ts:1:169","src/discriminated-inline.ts:1:187","src/discriminated-inline.ts:1:212","src/discriminated-inline.ts:4:25","src/discriminated-inline.ts:4:43","src/discriminated-inline.ts:4:62","src/discriminated-inline.ts:5:25","src/discriminated-inline.ts:5:43","src/discriminated-inline.ts:5:66","src/discriminated-inline.ts:6:25","src/discriminated-inline.ts:6:43","src/discriminated-inline.ts:6:65","src/discriminated-inline.ts:7:13","src/discriminated-inline.ts:7:47","src/discriminated-inline.ts:8:16","src/discriminated-inline.ts:11:13","src/discriminated-inline.ts:11:47","src/discriminated-inline.ts:12:16","src/discriminated-inline.ts:14:45","src/discriminated-inline.ts:14:63","src/discriminated-inline.ts:15:34","src/discriminated-inline.ts:15:58","src/discriminated-inline.ts:16:68","src/discriminated-inline.ts:16:91"];
const tupleReference=["src/rr.ts:2:37","src/rr.ts:6:64","src/rr2.ts:6:12","src/rr2.ts:6:19","src/rr2.ts:6:39","src/rr2.ts:6:49"];
const tupleRequired=["src/fixed-tuple.ts:1:32","src/fixed-tuple.ts:2:33","src/fixed-tuple.ts:7:16","src/fixed-tuple.ts:7:39","src/fixed-tuple.ts:7:59","src/fixed-tuple.ts:7:78","src/fixed-tuple.ts:7:101"];
const guardExtensionReference=["src/nar.ts:1:18","src/nar.ts:2:22","src/nar.ts:6:32","src/nar.ts:7:24","src/nar.ts:9:32","src/nar.ts:12:79"];
const guardExtensionRequired=["src/guard-alias.ts:1:27","src/guard-alias.ts:2:31","src/guard-alias.ts:5:49","src/guard-alias.ts:5:70","src/guard-field.ts:1:27","src/guard-field.ts:2:31","src/guard-field.ts:5:72","src/guard-field.ts:7:67"];
const compositeReference=["src/ca.ts:1:22","src/ca.ts:5:24","src/fr.ts:1:62","src/i.ts:3:37","src/i.ts:4:41","src/i.ts:5:21","src/i.ts:7:39","src/i.ts:7:46","src/i.ts:8:35","src/keyof.ts:11:30","src/keyof.ts:12:31","src/keyof.ts:13:26","src/keyof.ts:14:28","src/keyof.ts:17:68","src/n.ts:3:37","src/rr.ts:6:49"];
const compositeCurrent=[...compositeReference.filter(key=>key!=="src/rr.ts:6:49"),"src/namespace-client.ts:6:41"];
// Flow-sensitive receivers (early guards, branches, assignments, aliases, this fields) and
// inherited/implemented member families: answers the native side must give (R6 Claude lot A1).
const guardFlowRequired=["src/guard-derived.ts:2:41","src/guard-derived.ts:4:27","src/guard-field-negative.ts:1:34","src/guard-field-negative.ts:2:32","src/guard-field-negative.ts:7:28","src/guard-field-negative.ts:10:73","src/guard-field-negative.ts:12:35","src/guard-field-negative.ts:13:97","src/guard-local.ts:14:24","src/guard-local.ts:15:26","src/guard-local.ts:26:28","src/guard-local.ts:31:28","src/guard-local.ts:33:54","src/guard-related.ts:1:23","src/guard-related.ts:2:37","src/guard-related.ts:4:37","src/guard-related.ts:7:26","src/guard-related.ts:8:43","src/guard-related.ts:11:28","src/guard-flow.ts:1:24","src/guard-flow.ts:2:24","src/guard-flow.ts:3:24","src/guard-flow.ts:5:90","src/guard-flow.ts:6:74","src/guard-flow.ts:7:73","src/guard-flow.ts:9:109","src/guard-family.ts:1:23","src/guard-family.ts:2:42","src/guard-family.ts:4:52","src/guard-family.ts:5:27","src/guard-family.ts:6:58","src/guard-family.ts:7:27","src/guard-family.ts:8:28","src/guard-family.ts:9:50","src/guard-family.ts:10:52"];
// Namespace objects through const aliases and typeof annotations, and members of enums with a
// computed initializer read through the enum object (R6 Claude lot A2).
const namespaceEnumRequired=["src/enum-calc.ts:12:23","src/enum-calc.ts:13:32","src/namespace-escape-client.ts:3:32","src/namespace-escape-client.ts:4:31","src/namespace-escape-client.ts:5:53","src/namespace-escape.ts:1:14","src/namespace-type-client.ts:3:65","src/namespace-type-client.ts:4:34","src/namespace-type-query.ts:1:14","src/namespace-flow-export.ts:1:14","src/namespace-flow-export.ts:2:14","src/namespace-flow.ts:4:38","src/namespace-flow.ts:6:54","src/namespace-flow.ts:6:68","src/namespace-flow.ts:7:56"];
// Nullish table initialisation with extra keys, any values and isolated tables (R6 Claude lot A3).
const nullishFlowRequired=["src/nullish-record-negative.ts:1:40","src/nullish-record-negative.ts:3:63","src/nullish-record-negative.ts:3:91","src/nullish-record-negative.ts:4:33","src/nullish-record-negative.ts:6:67","src/nullish-record-negative.ts:6:104","src/nullish-record-negative.ts:7:35","src/nullish-record-negative.ts:10:69","src/nullish-record-negative.ts:10:95","src/nullish-record-flow.ts:1:27","src/nullish-record-flow.ts:1:48","src/nullish-record-flow.ts:4:80","src/nullish-record-flow.ts:4:96","src/nullish-record-flow.ts:4:136"];
// Tuples read with a key declared exactly number under noLib (R6 Claude lot A4).
const tupleOpenRequired=["src/fixed-tuple-negative.ts:4:36","src/fixed-tuple-negative.ts:5:84","src/fixed-tuple-negative.ts:6:36","src/rr.ts:6:49","src/tuple-open-shapes.ts:2:26","src/tuple-open-shapes.ts:3:27","src/tuple-open-shapes.ts:4:29","src/tuple-open-shapes.ts:8:102","src/tuple-open-shapes.ts:8:123","src/tuple-open-shapes.ts:9:89","src/tuple-open-shapes.ts:10:74","src/tuple-open-shapes.ts:15:74","src/tuple-open-shapes.ts:18:95","src/tuple-open-shapes.ts:18:111"];
const tupleNumberRequired=["src/fixed-tuple-negative.ts:1:39","src/fixed-tuple-negative.ts:2:40","src/tuple-number-index.ts:1:27","src/tuple-number-index.ts:4:62"];
// Catch bindings (any), logical guard composition, imported instanceof targets with a global base, parameter property uses, and catch declaration writes (R6 Claude lot A5).
const catchFlowRequired=["src/guard-flow-error.ts:1:61","src/guard-flow-error.ts:1:86","src/guard-flow-catch.ts:5:25","src/guard-flow-catch.ts:6:18","src/guard-flow-catch.ts:7:9","src/guard-flow-catch.ts:7:49","src/guard-flow-catch.ts:7:55","src/guard-flow-catch.ts:8:12"];
// Arrow guards, absent-global guard targets, loop jumps, iterated expressions, plain call arguments, ambient declaration writes (R6 Claude lot A6).
const loopFlowRequired=["src/guard-flow-loop.ts:3:27","src/guard-flow-loop.ts:3:45","src/guard-flow-loop.ts:4:50","src/guard-flow-loop.ts:4:63","src/guard-flow-loop.ts:5:18","src/guard-flow-loop.ts:8:18","src/guard-flow-loop.ts:12:15","src/guard-flow-loop.ts:13:30","src/guard-flow-loop.ts:14:17","src/guard-flow-loop.ts:15:17"];
// Reads with an any key on literal tables without index signature (R6 Claude lot A7).
const anyKeyRequired=["src/any-key-table.ts:1:41","src/any-key-table.ts:1:58","src/any-key-table.ts:1:82","src/any-key-table.ts:1:99","src/any-key-table.ts:3:28","src/any-key-table.ts:4:52"];
// as const literals and quoted keys of fresh literals (R6 Claude lot A8).
const frozenRequired=["src/any-key-table.ts:10:27","src/any-key-table.ts:10:65","src/any-key-table.ts:11:38","src/any-key-table.ts:11:81"];
// Accesses on a complete inline union family (every variant declares the property): all variants, whatever the narrowing; a partial property stays refused.
// Keys of a literal assigned to a parameter annotated by an inline discriminated union (11 December 2026).
const inlineUnionRequired=["src/discriminated-inline-negative.ts:3:63","src/discriminated-inline-negative.ts:3:81","src/inline-union-family.ts:1:22","src/inline-union-family.ts:1:59","src/inline-union-family.ts:1:96","src/inline-union-family.ts:3:44","src/inline-union-family.ts:8:12","src/inline-union-family.ts:9:28","src/inline-union-family.ts:11:36"];
// A spread assignment has the contextual type of its object literal (typed target and any).
const spreadContextRequired=["src/spread-context.ts:1:25","src/spread-context.ts:2:35","src/spread-context.ts:4:44","src/spread-context.ts:4:59","src/spread-context.ts:6:54","src/spread-context.ts:6:67","src/spread-context.ts:8:45","src/spread-context.ts:8:62"];
// Members of a type literal only reachable through one parameter of an anonymous callback argument: searched inside the callback only.
const confinedLiteralRequired=["src/confined-literal.ts:3:26","src/confined-literal.ts:3:40","src/confined-literal.ts:3:71","src/confined-literal.ts:4:18","src/confined-literal.ts:4:46","src/confined-literal.ts:5:26","src/confined-literal.ts:7:27","src/confined-literal.ts:7:57"];
// Spread of an any operand is any; a property function of a contextually typed literal takes that property's parameter types; any index of any is any.
const spreadAnyRequired=["src/spread-any.ts:1:22","src/spread-any.ts:1:42","src/spread-any.ts:7:36","src/spread-any.ts:7:58","src/spread-any.ts:8:25","src/spread-any.ts:8:45","src/spread-any.ts:8:64","src/spread-any.ts:10:13","src/spread-any.ts:10:26","src/spread-any.ts:10:37","src/spread-any.ts:10:61","src/spread-any.ts:10:77","src/spread-any.ts:11:13","src/spread-any.ts:11:24","src/spread-any.ts:11:44"];
// Local variables typed by a type literal (annotation or as), only accessed by property, are confined to their block; a literal only used as a noLib array element type with an empty initializer is referenced only in its annotation.
const localLiteralRequired=["src/local-literal.ts:1:23","src/local-literal.ts:4:27","src/local-literal.ts:6:41","src/local-literal.ts:6:62","src/local-literal.ts:7:15","src/local-literal.ts:7:51","src/local-literal.ts:12:18","src/local-literal.ts:12:33","src/local-literal.ts:13:44","src/local-literal.ts:13:54"];
// After an assertion proven to intersect an instanceof-narrowed class (11 December 2026).
const assertionRequired=["src/assertion-intersection.ts:1:23","src/assertion-intersection.ts:2:55","src/assertion-intersection.ts:4:60","src/assertion-intersection.ts:8:61","src/assertion-intersection.ts:1:40","src/assertion-intersection.ts:2:76","src/guard-related.ts:14:23","src/guard-related.ts:15:46","src/guard-related.ts:17:56"];
const required=new Set(reference===undefined?[...requiredCurrent,...assertionRequired,...guardFlowRequired,...localLiteralRequired,...spreadAnyRequired,...confinedLiteralRequired,...spreadContextRequired,...inlineUnionRequired,...frozenRequired,...anyKeyRequired,...loopFlowRequired,...catchFlowRequired,...tupleNumberRequired,...tupleOpenRequired,...nullishFlowRequired,...namespaceEnumRequired,...fixedReference,...namespaceRequired,...nullishReference,...nullishRequired,...indexReference,...indexRequired,...inlineReference,...inlineRequired,...tupleReference,...tupleRequired,...guardExtensionReference,...guardExtensionRequired,...compositeCurrent]:[...requiredCurrent.slice(0,30),...fixedReference,...nullishReference,...indexReference,...inlineReference,...tupleReference,...guardExtensionReference,...compositeReference]);
// Required positions must exist and must actually exercise an oracle answer. The previous
// q.ts:5:30 pointed at whitespace before the two literal keys (columns 37 and 47).
// Prudent refusals (11 December 2026): known native coverage limits. The oracle answers these
// positions; the native engine refuses because the exact rule is not demonstrated. They are
// gaps, never successful answers. The list is exhaustive: a native refusal of an
// oracle-answered position outside it fails the contract (unexpectedRefusals), and answering a
// listed position needs a demonstrated rule and an explicit move to the obligations.
const prudentHistorical=["src/any-key-table.ts:8:39","src/any-key-table.ts:9:61","src/confined-literal.ts:2:22","src/confined-literal.ts:6:29","src/confined-literal.ts:6:56","src/enum-computed.ts:2:26","src/enum-computed.ts:2:68","src/enum-computed.ts:3:54","src/enum-computed.ts:5:37","src/guard-family.ts:11:36","src/guard-family.ts:12:51","src/guard-flow-catch.ts:2:24","src/guard-flow-catch.ts:2:41","src/guard-flow-catch.ts:11:107","src/guard-flow.ts:1:37","src/guard-flow.ts:2:37","src/guard-flow.ts:11:87","src/guard-flow.ts:12:90","src/guard-flow.ts:13:80","src/guard-flow.ts:14:83","src/guard-flow.ts:15:99","src/inline-union-family.ts:1:38","src/inline-union-family.ts:1:75","src/inline-union-family.ts:9:55","src/inline-union-family.ts:11:52","src/namespace-flow-bad.ts:1:14","src/namespace-flow-negative.ts:4:38","src/nullish-record-flow.ts:8:31","src/nullish-record-flow.ts:10:105","src/nullish-record-flow.ts:10:126","src/spread-context.ts:10:26","src/spread-context.ts:11:53","src/tuple-number-index.ts:2:28","src/tuple-number-index.ts:4:81"];
const prudentAssertion=["src/assertion-intersection.ts:11:21","src/assertion-intersection.ts:12:53","src/assertion-intersection.ts:14:56","src/assertion-intersection.ts:17:32","src/assertion-intersection.ts:18:51","src/assertion-intersection.ts:23:22","src/assertion-intersection.ts:24:50","src/assertion-intersection.ts:27:38","src/assertion-intersection.ts:30:24","src/assertion-intersection.ts:31:51","src/assertion-intersection.ts:33:62","src/assertion-intersection.ts:36:24","src/assertion-intersection.ts:37:52","src/assertion-intersection.ts:39:74","src/assertion-intersection.ts:42:22","src/assertion-intersection.ts:43:51","src/assertion-intersection.ts:44:51","src/assertion-intersection.ts:46:72","src/assertion-intersection.ts:49:24","src/assertion-intersection.ts:50:55","src/assertion-intersection.ts:52:66"];
const prudentTupleOpen=["src/tuple-open-shapes.ts:5:27","src/tuple-open-shapes.ts:6:26","src/tuple-open-shapes.ts:7:27","src/tuple-open-shapes.ts:11:66","src/tuple-open-shapes.ts:12:69","src/tuple-open-shapes.ts:13:71","src/tuple-open-shapes.ts:17:88"];
const prudent=new Set(reference===undefined?[...prudentHistorical,...prudentAssertion,...prudentTupleOpen]:[]);
for(const key of prudent)assert.ok(!required.has(key),`position both required and prudent: ${key}`);
const available=new Set(positions.map(([f,l,c])=>`${f}:${l}:${c}`));
for(const key of required)assert.ok(available.has(key),`required position not sampled: ${key}`);
for(const key of prudent)assert.ok(available.has(key),`prudent position not sampled: ${key}`);
const batch=process.argv.includes("--batch-diagnostic")?await (await import("./graph-impact-batch-diagnostic.mjs")).batchImpact(launcher,root,work,positions):null;
let identical=0,refused=0,oracleRefused=0;const divergent=[],missing=[],gaps=[],prudentAnswered=[],prudentOracleRefused=[],unexpectedRefusals=[];
// Optional per-position record (MANA_IMPACT_DUMP=<file.jsonl>) for differential comparisons
// between candidates; it does not change any assertion.
for(const [i,[f,l,c,id]] of positions.entries()){
  const o=batch?(batch.answers[i].oracle??"REFUSED"):ask("oracle",f,l,c),n=batch?(batch.answers[i].native??"REFUSED"):ask("native",f,l,c);
  if(dump)fs.appendFileSync(dump,JSON.stringify({key:`${f}:${l}:${c}`,id,oracle:o,native:n})+"\n");
  if(o==="REFUSED"&&prudent.has(`${f}:${l}:${c}`))prudentOracleRefused.push(`${f}:${l}:${c} ${id}`);
  if(o==="REFUSED"){oracleRefused++;if(required.has(`${f}:${l}:${c}`))missing.push(`${f}:${l}:${c} ${id}: oracle refused`);if(n!=="REFUSED")divergent.push([f,l,c,id,"native answered, oracle refused"]);continue;}
  if(n==="REFUSED"){refused++;gaps.push([f,l,c,id]);if(!prudent.has(`${f}:${l}:${c}`))unexpectedRefusals.push(`${f}:${l}:${c} ${id}`);if(required.has(`${f}:${l}:${c}`))missing.push(`${f}:${l}:${c} ${id}`);continue;}
  if(prudent.has(`${f}:${l}:${c}`))prudentAnswered.push(`${f}:${l}:${c} ${id}`);
  if(n===o)identical++;else divergent.push([f,l,c,id,n.slice(0,200),o.slice(0,200)]);
}
if(reference!==undefined){assert.equal(positions.length,617,"reference position count");assert.equal(positions.length-oracleRefused,584,"reference oracle answer count");}
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.graph-impact-rules.v1",platform:process.platform,positions:positions.length,oracleAnswered:positions.length-oracleRefused,identical,nativeRefused:refused,divergent:divergent.length,requiredMissing:missing.length,required:required.size,knownCoverageLimits:prudent.size,prudentAnswered:prudentAnswered.length,prudentOracleRefused:prudentOracleRefused.length,unexpectedRefusals:unexpectedRefusals.length,...(batch?batch.receipt:{}),...(reference!==undefined?{referenceTree}:{} )};
console.log(JSON.stringify(report));
for(const d of divergent.slice(0,5))console.error(JSON.stringify(d));
for(const m of missing)console.error("required answer missing: "+m);
for(const m of prudentAnswered)console.error("prudent refusal answered: "+m);
for(const m of prudentOracleRefused)console.error("prudent position refused by the oracle (stale list): "+m);
for(const m of unexpectedRefusals)console.error("unexpected native refusal (not a known coverage limit): "+m);
if(process.env.MANA_IMPACT_REPORT_REFUSALS)for(const gap of gaps)console.error("native refusal: "+JSON.stringify(gap));
process.exitCode=Number(divergent.length>0||missing.length>0||prudentAnswered.length>0||prudentOracleRefused.length>0||(reference===undefined&&unexpectedRefusals.length>0));
