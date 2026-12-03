import assert from "node:assert/strict";
import test from "node:test";
import { repoMap, missionGraph } from "../src/core/graph/map.js";
import { extractFile } from "../src/core/graph/index.js";
import { queryGraph } from "../src/core/graph/validate.js";
import { GoalAnchors } from "../src/core/context/goal-anchors.js";
import { tableCandidates, decodeTable } from "../src/core/context/codec.js";
import { countTokens } from "../src/core/metrics/tokenizer.js";
import type { ManaGraph } from "../src/core/graph/validate.js";

test("mission map uses cross-file evidence only, preserves locations and obeys the actual wire budget", async () => {
  const sources = {
    "ui/order-page.ts": "export class OrderPage { reconcileShipment() {} }",
    "svc/Controller.java": "class Controller { void submit() {} }",
    "db/orders.sql": "CREATE TABLE archived_batch(id integer);",
    "misc/empty.ts": "export class Noise {}",
  };
  const slices = Object.entries(sources).map(([f,s]) => extractFile(f,s));
  const graph:ManaGraph = { nodes:slices.flatMap(g=>g.nodes), edges:slices.flatMap(g=>g.edges) };
  const first = graph.nodes.find(n=>n.label === "reconcileShipment")!;
  graph.edges.push({source:first.id,target:"file:svc/Controller.java",relation:"http_route_candidate",confidence:"INFERRED",source_file:first.source_file});
  const map = await repoMap(graph,"reconcile shipment",96);
  assert.match(map,/ui\/order-page\.ts/);
  assert.match(map,/1 "reconcileShipment"/);
  assert.match(map,/svc\/Controller\.java/);
  assert.doesNotMatch(map,/empty\.ts|orders\.sql/);
  assert.deepEqual(await repoMap({...graph,nodes:[...graph.nodes].reverse()},"reconcile shipment",96),map);
  for (const budget of [1,8,15,28]) assert.ok(await countTokens(await repoMap(graph,"reconcile shipment",budget)) <= budget);
  assert.equal(await repoMap(graph,"unrelated phrase",128),"");
  assert.match(await repoMap(graph,"archived batch",32),/db\/orders.sql/);
  assert.ok("rankedFiles" in await missionGraph(graph,"reconcile shipment",6));
  assert.ok(!("rankedFiles" in await missionGraph(graph,"reconcileShipment",6)));
  await assert.rejects(repoMap(graph,"batch",Infinity),/budget/);
});

test("goal anchors cover late evidence, avoid counters and honor explicit recency", () => {
  const anchors = new GoalAnchors("latest settlement invoice");
  for (let i=1;i<=200;i++) anchors.add("Invoice checkpoint "+i,i);
  anchors.add(" ".repeat(480)+"settlement invoice published",201);
  const hits=anchors.render();
  assert.equal(hits.length,2);
  assert.match(hits[0]!,/stdout:200/);
  assert.match(hits[1]!,/stdout:201 .*settlement invoice/);
  const ordinary = new GoalAnchors("invoice");
  ordinary.add("invoice 1",1); ordinary.add("invoice 2",2);
  assert.match(ordinary.render()[0]!,/stdout:1 /);
});

test("keyed and enveloped table candidates reconstruct IDs, SQL null, metadata and byte order",async()=>{
  const rows=Array.from({length:48},(_,i)=>({shipment_identifier:"FR-"+i,amount_in_minor_units:i,settlement_state:i%3===0?null:"paid"}));
  const doc=Object.fromEntries(rows.map((r,i)=>[i===0?"__proto__":"id-"+i,r]));
  for (const raw of [" "+JSON.stringify(doc)+"\r\n",JSON.stringify({cursor:"next",records:rows,more:true})+"\n",
      JSON.stringify(Object.fromEntries([["__proto__",rows],["meta","constructor"]]))]) {
    const candidates=tableCandidates(raw)!;
    assert.ok(candidates.length);
    for(const encoded of candidates) assert.equal(decodeTable(encoded),raw);
    assert.ok(await countTokens(candidates[0]!) < await countTokens(raw));
  }
  const pretty=JSON.stringify({result:rows,meta:{previous:[],note:'"}{\\n'}},null,"\t").replaceAll("\n","\r\n")+"\r\n";
  assert.equal(decodeTable(tableCandidates(pretty)![0]!),pretty);
  assert.equal(tableCandidates('{"data":[ {"x":1},{"x":2}]}'),undefined);
  assert.deepEqual(tableCandidates('{"data":[{"x":0},{"y":8}]}'),[]);
  const broken=JSON.parse(tableCandidates(JSON.stringify(doc))![0]!);
  broken.frame[1]=broken.frame[0];
  assert.throws(()=>decodeTable(JSON.stringify(broken)),/keyed/);
});

test("symbol name paths resolve ownership, absolute names and zero-based overloads",()=>{
  const graph=extractFile("Billing.ts","class Billing {\n schedule(i:number):void;\n schedule(i:string):void;\n schedule(i:unknown){}\n} class Other { schedule() {} }");
  assert.deepEqual(queryGraph(graph,"symbol:/Billing/schedule[1]").nodes.map(n=>n.source_location),[3]);
  assert.equal(queryGraph(graph,"symbol:schedule").totalMatches,4);
  assert.equal(queryGraph(graph,"symbol:/schedule").totalMatches,0);
  assert.equal(queryGraph(graph,"symbol:Other/schedule[0]").totalMatches,0);
  assert.throws(()=>queryGraph(graph,"symbol:Billing//schedule"),/path/);
});

test("skill discovery ranks mission terms and returns only compact metadata",async()=>{
  const {findSkills}=await import("../src/core/tools/skills.js");
  assert.equal(findSkills("diagnose failing Spring Maven tests")[0]?.id,"springboot-tdd");
  assert.deepEqual(findSkills("correct the PostgreSQL migrations").map(x=>x.id),["postgres-patterns"]);
  assert.deepEqual(findSkills("interstellar chemistry"),[]);
  assert.ok(findSkills("").every(p=>Object.keys(p).length===2));
});
