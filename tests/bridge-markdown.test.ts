import assert from "node:assert/strict";
import { test } from "node:test";
import { parse as parseYaml } from "yaml";
import { markdownMetadata } from "../src/core/bridge/markdown-metadata.js";
import { decodeTransfer, missionHash, parseMission, serializeMission } from "../src/core/bridge/mission.js";

test("JSON front matter is also valid YAML and cannot inject a delimiter", () => {
  const values = ["true","42","null","0xABCDEF","Decision: preserve",
    "A \"quote\" and ' apostrophe","A\tB\nC\rD","\u0000\u0007\u001b\u007f\u0085\u009f",
    "A\u2028B\u2029C","\ufffe\uffff","😀 日本語 é Σ","---\n# Mana Bridge\n&alias *ref",
    " ".repeat(100)+"value","A long string ".repeat(35)];
  let state=123;
  const next=()=>state=(Math.imul(state,1664525)+1013904223)>>>0;
  const chars=[0,7,9,10,13,27,65,127,133,159,233,8232,8233,0xfffe,0xffff,0x1f680,0x65e5];
  for(let i=0;i<1000;i++) values.push(Array.from({length:next()%80},()=>String.fromCodePoint(chars[next()%chars.length]!)).join(""));
  for(const text of values) {
    const metadata={schema:"mana.mission.v1",id:"00000000-0000-4000-8000-000000000001",version:2,
      parent:"0".repeat(64),events:[{kind:"decision",text,proof:{result:"ABCD1234",sha256:"1".repeat(64)}}]};
    const encoded=markdownMetadata(metadata);
    assert.deepEqual(JSON.parse(encoded),metadata);
    assert.deepEqual(parseYaml(encoded,{maxAliasCount:0}),metadata);
    assert.ok(!encoded.includes("\n---\n"));
  }
});

test("new Markdown round trip preserves the canonical mission digest", () => {
  const doc=parseMission({schema:"mana.mission.v1",id:"00000000-0000-4000-8000-000000000001",
    version:1,spec:{title:"Synthetic",objective:"Preserve evidence",decisions:[],constraints:[],acceptance:["Checks pass"],instructions:[]},
    events:[{kind:"decision",text:"true: A\nB 😀 &alias *ref"}]});
  const md=serializeMission(doc,"md");
  assert.ok(md.startsWith("---\n{\n"));
  const restored=parseMission(decodeTransfer(md));
  assert.deepEqual(restored,doc);
  assert.equal(missionHash(restored),missionHash(doc));
});

test("legacy YAML front matter remains readable", () => {
  const legacy="---\nschema: mana.mission.v1\nid: 00000000-0000-4000-8000-000000000001\nversion: 1\n---\n# Mana Bridge\n\n## Titre\n> Synthetic\n\n## Objectif\n> Preserve evidence\n\n## Décisions validées\n\n## Contraintes\n\n## Critères d’acceptation\n- Checks pass\n\n## Instructions\n";
  assert.equal(parseMission(decodeTransfer(legacy)).spec.title,"Synthetic");
});
