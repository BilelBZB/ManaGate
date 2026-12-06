/** Reproduce the external scores without changing submissions, the ledger or either committed oracle. */
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {sha} from "../storage.mjs";
import {publicSources} from "./fixture.mjs";
import {grade} from "./score.mjs";
const bytes=name=>fs.readFile(new URL(name,import.meta.url));
const json=async name=>JSON.parse(await bytes(name));
const manifest=await json("./protocol-v3.json"),v2=await json("./protocol-v2.json");
const inputs=publicSources(manifest.revision);
assert.equal(inputs.revision,manifest.fixtureSha256);
const oracles=[];
for(const [file,hash] of [["initializr-2.json",v2.oracleSha256],["initializr-3.json",manifest.oracleSha256],
  ["initializr-3.q4-addendum.json","87fe3cb5c6032674a8e0a0a5172ec854eb37094005f8e1713b3d5608ca584074"]]){
  const raw=await bytes("../../results/p3-oracles/"+file);assert.equal(sha(raw),hash);oracles.push(JSON.parse(raw));
}
const [,original,amended]=oracles;
assert.equal(amended.addendum.base_sha256,manifest.oracleSha256);
const withoutQ4=o=>({...o,questions:o.questions.map(q=>q.id==="Q4"?{...q,evidence:[]}:q)});
const {addendum,...rest}=amended;assert.deepEqual(withoutQ4(original),withoutQ4(rest));
const folder="../../results/p3a-v3/V/",packet=await json(folder+"metrics.json"),scores=[];
for(const [i,c] of packet.cells.entries()){
  const data=await bytes(folder+c.answer);assert.equal(sha(data),c.answerSha256);
  const variants=[original,amended].map(o=>grade(data.toString("utf8"),inputs.files,o.questions));
  assert.deepEqual(variants.map(v=>[v.correct,v.supported,v.passed]),[[8,[6,7,6][i],false],[8,[7,8,7][i],i===1]]);
  scores.push({cell:c.id,tokens:c.provider.total,access:c.access.status,exact:8,
    original:{supported:variants[0].supported,passed:variants[0].passed},addendum:{supported:variants[1].supported,passed:variants[1].passed}});
}
console.log(JSON.stringify({fixtureSha256:inputs.revision,scores},null,2));
