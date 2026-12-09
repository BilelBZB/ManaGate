/** Regressions for the subprocess-result boundary, separate from semantic parity. */
import assert from "node:assert/strict";
import {impactResult} from "./graph-impact-result.mjs";
const result=(status,stdout="",stderr="",extra={})=>({status,stdout,stderr,signal:null,...extra});
const reply=backend=>JSON.stringify({backend,scope:"fixture",references:[{file:"src/a.ts",line:1,column:1,write:false}],total:1,omitted:0,tests:[]});
const native=result(0,reply("oxc-lexical")),oracle=result(0,reply("typescript-language-service"));
assert.equal(impactResult("native",native),impactResult("oracle",oracle));
assert.equal(impactResult("native",result(1,"","Error: No unambiguous lexical TypeScript binding at this position\n")),null);
assert.equal(impactResult("oracle",result(1,"","Error: No resolvable TypeScript symbol at this position\n    at fixture\n")),null);
const invalid=[
  result(null,"","",{signal:"SIGKILL"}),result(null,"","",{error:{code:"ENOENT"}}),
  result(1,"","Error: synthetic test infrastructure failure"),result(2,"","Error: No unambiguous lexical TypeScript binding at this position"),
  result(0,""),result(0,"not JSON"),oracle,result(0,reply("oxc-lexical").replace('"total":1','"total":2')),
  result(1,"unexpected output","Error: No unambiguous lexical TypeScript binding at this position"),
];
for(const r of invalid)assert.throws(()=>impactResult("native",r),/Graph impact native:/);
assert.throws(()=>impactResult("oracle",result(1,"","Error: Cannot find module fixture")),/unexpected exit/);
console.log(JSON.stringify({format:"mana.graph-impact-result.v1",cases:13,mismatches:0}));
