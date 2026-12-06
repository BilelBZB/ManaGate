import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {observedLoops} from "./observed-loops.mjs";

test("completed calls, file URI roots, output changes, visibility and generation boundaries", () => {
  const root = path.resolve("fixture"), view = observedLoops([root]);
  const feed = (id, command, output, options={}) => view.observe({type:"event_msg",payload:{type:"item_completed",
    item:{type:"CommandExecution",id,cwd:pathToFileURL(root).href,command,aggregated_output:output,exit_code:0,...options}}});
  const read=["cat","example.ts"], search=["rg","needle","src"];
  feed("1",read,"first"); feed("1",read,"first"); feed("2",read,"first"); feed("3",read,"changed");
  feed("4",read,null,{exit_code:1}); feed("5",search,"a"); feed("6",search,"a");
  for (const id of ["7","8"]) feed(id,["mana","reduce","--",...search],"a");
  feed("9",read,"outside",{cwd:pathToFileURL(root+"-other").href}); feed("10",["cat","../private"],"outside");
  feed("11",["pwsh","-Command","cat example.ts; rg needle"],"mixed");
  view.observe({type:"compacted"}); feed("12",read,"first");
  const window=["pwsh","-Command","Get-Content example.ts | Select-Object -First 2"];
  feed("13",window,"one"); feed("14",window,"two");
  feed("15",["pwsh","-Command","Get-Content example.ts | Select-Object -First 3"],"three");
  assert.deepEqual(view.totals,{completedShell:14,reads:8,searches:4,repeatedFile:6,repeatedFileNative:6,repeatedFileMana:0,repeatedRequest:6,
    sameMaskedOutput:3,changedMaskedOutput:2,unknownOutput:1,explicitManaRepeats:1,nativeRepeats:5});
});
