import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { indexWorkspace, workspaceGraph } from "../src/core/graph/index.js";

test("incremental Java and TypeScript AST index invalidates edits and deleted files", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-graph-"));
  const root=path.join(temp,"project"), home=path.join(temp,"home");
  try {
    await fs.mkdir(root);
    execFileSync("git",["init","--quiet",root]);
    await fs.writeFile(path.join(root,".gitignore"),"ignored.ts\n");
    await fs.writeFile(path.join(root,"ignored.ts"),"class Hidden {}");
    await fs.writeFile(path.join(root,"A.java"),"class Service { void run() { refresh(); } }");
    await fs.writeFile(path.join(root,"a.ts"),"export class Client { run() { refresh(); } }");
    assert.equal((await indexWorkspace(root,home)).parsed,2);
    assert.equal((await indexWorkspace(root,home)).reused,2);
    const graph=await workspaceGraph(root,home);
    for (const label of ["Service","Client","refresh"]) assert.ok(graph.nodes.some(n => n.label===label));
    assert.ok(!graph.nodes.some(n=>n.label==="Hidden"));
    await fs.unlink(path.join(root,"A.java"));
    await fs.writeFile(path.join(root,"a.ts"),"export class NewName {}");
    const stats=await indexWorkspace(root,home);
    assert.equal(stats.removed,1);
    assert.equal(stats.parsed,1);
    assert.ok(!(await workspaceGraph(root,home)).nodes.some(n => n.label==="Client"));
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});
