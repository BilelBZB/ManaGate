import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {extractFile,indexWorkspace,workspaceGraph} from "../src/core/graph/index.js";
import {resolveJava} from "../src/core/graph/java-resolve.js";
import {repoMap} from "../src/core/graph/map.js";
import {parseGraph} from "../src/core/graph/validate.js";

function graphOf(sources:Record<string,string>) {
  const parts=Object.entries(sources).map(([f,s])=>extractFile(f,s));
  const graph={nodes:parts.flatMap(g=>g.nodes),edges:parts.flatMap(g=>g.edges)};
  resolveJava(graph);return parseGraph(graph);
}
test("Java static resolution uses package, imported owner and typed overload arguments",()=>{
  const graph=graphOf({
    "src/main/java/a/Port.java":"package a; public interface Port { int read(int i); int read(String s); }",
    "src/main/java/b/Port.java":"package b; public interface Port { void write(); }",
    "src/main/java/c/Use.java":'package c; import a.Port; class Use { Port port; Use(Port p) {port=p;} int run(int i) {port.read(i);port.read("x");return port.read(unknown());} Missing missing; }',
    "src/main/java/c/Impl.java":"package c; import a.Port; abstract class Impl implements Port {} record Pair(int id) {} enum State { OK }"
  });
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const calls=graph.edges.filter(e=>e.relation==="calls"&&nodes.get(e.site!)?.label==="read");
  assert.deepEqual(calls.map(e=>[e.status,nodes.get(e.target)?.java?.signature]),[
    ["resolved","read(int)"],["resolved","read(String)"],["ambiguous","read(int)"],["ambiguous","read(String)"]]);
  assert.ok(calls.every(e=>nodes.get(e.target)?.java?.qualified==="a.Port#read"));
  assert.ok(graph.edges.some(e=>e.relation==="implements"&&e.status==="resolved"&&nodes.get(e.target)?.java?.qualified==="a.Port"));
  assert.ok(graph.edges.some(e=>e.relation==="type_ref"&&e.status==="unresolved"&&nodes.get(e.target)?.label==="Missing"));
  for(const entry of ["c.Pair","c.State","c.Use#Use"])assert.ok(graph.nodes.some(n=>n.java?.qualified===entry));
  assert.ok(graph.edges.every(e=>e.status));
});
test("duplicate module symbols, wildcard imports and unknown overloads remain explicit",()=>{
  const graph=graphOf({
    "one/src/main/java/p/T.java":"package p; public class T {}",
    "two/src/main/java/p/T.java":"package p; public class T {}",
    "three/src/main/java/q/Use.java":"package q; import p.T; class Use { T data; }",
    "one/src/main/java/p/Use.java":"package p; class Use { T data; }",
    "one/src/main/java/r/Use.java":"package r; import absent.T; class Use { T data; }"
  });
  const refs=graph.edges.filter(e=>e.relation==="type_ref");
  assert.equal(refs.filter(e=>e.status==="ambiguous").length,2);
  assert.equal(refs.filter(e=>e.status==="resolved").length,1);
  assert.equal(refs.filter(e=>e.status==="unresolved").length,1);
});
test("dependent Java edges follow uncommitted changes, rename, delete and branch changes",async()=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),"mana-java-")),root=path.join(base,"project"),home=path.join(base,"home");
  await fs.mkdir(root);
  const git=(...args:string[])=>execFileSync("git",args,{cwd:root,stdio:"pipe"});
  git("init","-q","-b","original");
  await fs.writeFile(path.join(root,"Use.java"),"class Use { Port p; }");
  await fs.writeFile(path.join(root,"Port.java"),"class Port {}");
  git("add",".");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-qm","seed");
  async function refs(){await indexWorkspace(root,home);return (await workspaceGraph(root,home)).edges.filter(e=>e.relation==="type_ref");}
  assert.equal((await refs())[0]?.status,"resolved");
  git("switch","-qc","changed");git("mv","Port.java","New.java");
  assert.match((await refs())[0]!.target,/New\.java/);
  await fs.writeFile(path.join(root,"New.java"),"class Other {}");
  assert.equal((await refs())[0]?.status,"unresolved");
  git("rm","-f","New.java");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-qm","remove fixture");
  assert.equal((await refs())[0]?.status,"unresolved");
  git("switch","-q","original");assert.equal((await refs())[0]?.status,"resolved");
});
test("Spring wiring records constructor, field, factory and JUnit evidence without selecting a runtime bean",()=>{
  const graph=graphOf({
    "src/main/java/demo/Services.java":'package demo; import org.springframework.stereotype.*; import org.springframework.beans.factory.annotation.Autowired; import org.springframework.context.annotation.*; interface Repo {} @Repository class Db implements Repo {} @Service class Consumer { @Autowired Repo repo; Consumer(Repo r){} } @Configuration class Factory { @Bean Repo make(){return new Db();} } @Component class Mixed { Mixed(){} Mixed(Repo r){} }',
    "src/test/java/demo/Checks.java":"package demo; import org.junit.jupiter.api.Test; class Checks { @Test void verify(){ new Consumer(null); } }",
    "src/main/java/demo/Imposter.java":"package demo; import other.Service; @Service class Imposter { Imposter(Repo r) {} }"
  });
  const named=new Map(graph.nodes.map(n=>[n.id,n.java?.qualified??n.label]));
  const triples=graph.edges.filter(e=>["injects","bean_product","tests_type"].includes(e.relation)).map(e=>[named.get(e.source),e.relation,named.get(e.target),e.status]);
  assert.equal(triples.filter(e=>e[0]==="demo.Consumer"&&e[2]==="demo.Repo").length,2);
  assert.ok(triples.some(e=>e[0]==="demo.Factory#make"&&e[2]==="demo.Repo"));
  assert.ok(triples.some(e=>e[0]==="demo.Checks"&&e[2]==="demo.Consumer"));
  assert.ok(triples.every(e=>e[3]==="inferred"&&e[0]!=="demo.Mixed"&&e[0]!=="demo.Imposter"));
});

test("the default repository map preserves legacy rankings when Java edges are available",async()=>{
  const graph=graphOf({"Runner.java":"class Runner { Tool tool; void run(){tool.perform();} }","Tool.java":"class Tool { void perform(){} }"});
  const legacy={...graph,edges:graph.edges.filter(e=>!e.site)};
  assert.equal(await repoMap(graph,"Runner",256),await repoMap(legacy,"Runner",256));
  assert.match(await repoMap(graph,"Runner",256,true),/Tool\.java/);
});
