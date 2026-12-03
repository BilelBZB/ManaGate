import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {compactGitStatus} from "../src/reducers/git-status.js";
import {foldTreeListing} from "../src/reducers/git-tree.js";

const args=["-r","--name-only","HEAD"];
const fixture="references/upstream/snapshots/rtk/tests/fixtures/git/ls_tree_name_only_raw.txt";
function unfold(folded:string) {
  return folded.trimEnd().split("\n").flatMap(line=>{
    if(line.startsWith('"'))return [line.includes("\\")?line:line.slice(1,-1)];
    const [dir,...paths]=line.split(" ");
    return paths.map(p=>(dir==="./"?"":dir)+p);
  }).join("\n")+"\n";
}

test("RTK git ls-tree corpus reconstructs every path in its original order",()=>{
  const listing=readFileSync(fixture,"utf8").replace(/\r\n/g,"\n"),folded=foldTreeListing(args,listing);
  assert.ok(folded?.startsWith(".cargo/ config.toml\n"));
  assert.equal(unfold(folded!),listing);
  assert.ok(Buffer.byteLength(folded!)<=Buffer.byteLength(listing)*0.8);
  const quotes='Cargo.toml\nREADME.md\ndir with space/a.rs\nmy file.txt\n"quote\\"name"\n"src/\\303\\251.rs"\nsrc/lib.rs\nsrc/main.rs\nsrc/parser.rs\nsrc/runner.rs\n';
  assert.equal(unfold(foldTreeListing(args,quotes)!),quotes);
  const nested="src/a.rs\nsrc/cmds/x.rs\nsrc/cmds/y.rs\nsrc/lib.rs\nsrc/main.rs\n";
  assert.equal(foldTreeListing(args,nested),"src/ a.rs\nsrc/cmds/ x.rs y.rs\nsrc/ lib.rs main.rs\n");
  for(const flags of [["--name-only","HEAD"],["-rt","--name-status","HEAD","src"],["-d","--name-only","--full-name","HEAD"],["--name-only","--full-tree","--abbrev=8","HEAD","--","src"]])
    assert.equal(foldTreeListing(flags,nested),foldTreeListing(args,nested));
  for(const flags of [["HEAD"],["-r","HEAD"],["-l","--name-only"],["--long","--name-only"],["-z","--name-only"],["-rz","--name-only"],["--name-only","--format=%(path)"],["--name-only","--object-only"],["--name-o"],["--name-only","-h"],["HEAD","--","--name-only"]])
    assert.equal(foldTreeListing(flags,listing),undefined);
  for(const text of ["src/main.rs\n","a/x\nb/y\n","src/a.rs\nsrc/b.rs","src/a.rs\n\nsrc/b.rs\n","a/\uFFFD\na/y\na/z\n"])
    assert.equal(foldTreeListing(args,text),undefined);
});

test("Git status number ranges retain gaps and other actionable paths",()=>{
  const names=["001","002","003","004","006","007","008","009"];
  const input="On branch dev\nUntracked files:\n"+names.map(n=>"\tgen-"+n+".sql").join("\n")+"\n\tREADME.md\n";
  const result=compactGitStatus(input)!;
  assert.match(result,/gen-001.sql \.\. gen-004.sql \(step 1, 4 paths\)/);
  assert.match(result,/gen-006.sql \.\. gen-009.sql \(step 1, 4 paths\)/);
  assert.match(result,/README\.md/);
});
