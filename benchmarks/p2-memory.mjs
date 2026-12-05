/** Synthetic shared mission only. Measure explicit handoff against the complete revision. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {ManaBridge} from "../dist/core/bridge/service.js";
import {ResultStore} from "../dist/core/storage/store.js";
import {serializeMission} from "../dist/core/bridge/mission.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const root=await fs.mkdtemp(path.resolve(".mana-validation/p2-memory-"));
const bridge=new ManaBridge(root,new ResultStore(path.join(root,"home")));
let head=await bridge.import({schema:"mana.mission.v1",spec:{title:"Fixture",objective:"Validate the selected task",
  decisions:[],constraints:["Never touch production data","Keep Java 21"],acceptance:["Verify receipts"],instructions:[]}});
for(let i=0;i<32;i++)head=await bridge.record(head.id,head.hash,{kind:i%2?"task":"hypothesis",text:"Module "+i+" pending calibration"});
head=await bridge.record(head.id,head.hash,{kind:"decision",text:"Rotate rotator on Sundays"});
head=await bridge.record(head.id,head.hash,{kind:"issue",text:"Rotator fallback unresolved"});
const query="rotator",full=serializeMission(await bridge.revision(head.id),"json"),pack=await bridge.handoff(head.id,query);
const facts=["Rotate rotator on Sundays","Rotator fallback unresolved"],hits=facts.filter(f=>pack.includes(f)).length;
// Mandatory part is always present, whatever the query (objective and every constraint).
for(const m of ["Objective: Validate the selected task","Constraint: Never touch production data","Constraint: Keep Java 21"])assert.ok(pack.includes(m),m);
assert.equal(hits,facts.length);
console.log(JSON.stringify({full:await countTokens(full),pack:await countTokens(pack),request:await countTokens("mana bridge handoff "+head.id+" "+query),fullRequest:await countTokens("mana bridge export "+head.id+" json"),hits,oracle:facts.length}));
