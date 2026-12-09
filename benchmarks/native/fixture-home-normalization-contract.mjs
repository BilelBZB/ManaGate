/** Regression for the exact decoded fixture-prefix substitution on both platforms. */
import assert from "node:assert/strict";
import {normalizeFixtureHome} from "./fixture-home-normalization.mjs";
let checks=0;
for(const [a,b,sep] of [["C:\\test fixture\\home-ts","C:\\test fixture\\home-native","\\"],["/fixture/home-ts","/fixture/home-native","/"]]){
  const value=home=>({stdoutPath:`${home}${sep}s${sep}stdout.log`,stderrPath:`${home}${sep}s${sep}stderr.log`,nested:[true,null,{text:`capture ${home}${sep}s`}]});
  const compare=(v,home)=>JSON.stringify(normalizeFixtureHome(JSON.parse(JSON.stringify(v)),home));
  assert.equal(compare(value(a),a),compare(value(b),b));checks++;
  assert.notEqual(compare(value(a),a),compare({...value(b),stderrPath:value(a).stderrPath},b));checks++;
  assert.notEqual(compare(value(a),a),compare({...value(b),stdoutPath:`${b}${sep}different.log`},b));checks++;
  assert.notEqual(compare(value(a),a),compare({...value(b),nested:[true,null,{text:"different output"}]},b));checks++;
  assert.notEqual(compare(value(a),a),compare({...value(b),other:1},b));checks++;
}
console.log(JSON.stringify({format:"mana.fixture-home-normalization.v1",checks,mismatches:0}));
