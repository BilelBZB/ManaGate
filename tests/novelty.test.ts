import assert from "node:assert/strict";
import { test } from "node:test";
import { keepNovelLines, noveltyPreview } from "../src/core/context/novelty.js";

test("independent preview preserves exact distinct evidence", () => {
  const cases: [string[], number][] = [
    [[],0], [["a"],1], [Array(8).fill("same"),8], [Array(40).fill("same"),3],
    [Array.from({length:40},(_,i)=>"progress "+i),40],
    [["x","y","z","q",...Array(20).fill("y")],4],
    [[...Array(40).fill("same"),"ERROR: distinct late diagnostic"],41],
    [[...Array(30).fill("a"),"A"],31], [[...Array(30).fill("a"),"a "],31],
    [["😀","日本語","Σ",...Array(10).fill("😀")],3],
    [[...Array(30).fill("x"),""],31],
  ];
  for (const [lines,want] of cases) assert.equal(keepNovelLines(lines),want);
});
test("preview respects UTF-16 bounds and valid scalar boundaries", () => {
  const cases: [string,number,string][] = [
    ["a😀b",2,"a"], ["a😀b",3,"a😀"], ["abc",0,""], ["abc",-1,""],
    ["abc",Infinity,""], ["abc",2.9,"ab"], ["x\uD800y",3,"x�y"],
  ];
  for(const [text,n,want] of cases) assert.equal(noveltyPreview(text,n),want);
});
test("generated prefixes retain every distinct bounded line", () => {
  let state=31;
  const next=()=> (state=(Math.imul(state,1664525)+1013904223)>>>0);
  const words=["a","A","a ","","😀","日本語","ERROR: module 1","ERROR: module 2","\t","résumé"];
  for(let c=0;c<5000;c++){
    const lines=Array.from({length:next()%200},()=>words[next()%words.length]!);
    const k=keepNovelLines(lines);
    assert.ok(k>=Math.min(lines.length,3)&&k<=lines.length);
    assert.deepEqual([...new Set(lines.slice(0,k))],[...new Set(lines)]);
    if(lines.length>8&&k>3)assert.ok(!lines.slice(0,k-1).includes(lines[k-1]!));
    const text=lines.join("\n"), bound=next()%640;
    const preview=noveltyPreview(text,bound);
    const prefix=text.slice(0,bound).replace(/[\uD800-\uDBFF]$/,"");
    assert.ok(prefix.startsWith(preview));
    assert.ok(preview.length<=bound);
    assert.deepEqual([...new Set(preview.split("\n"))],[...new Set(prefix.split("\n"))]);
  }
});
