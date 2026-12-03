import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveSessionId } from "../src/core/state/session.js";

test("session identity is stable per workspace and isolated across workspaces", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-session-home-"));
  const workspaceA = await fs.mkdtemp(path.join(os.tmpdir(), "mana-session-a-"));
  const workspaceB = await fs.mkdtemp(path.join(os.tmpdir(), "mana-session-b-"));

  try {
    const a1 = await resolveSessionId(workspaceA, home);
    const b1 = await resolveSessionId(workspaceB, home);
    const a2 = await resolveSessionId(workspaceA, home);
    const b2 = await resolveSessionId(workspaceB, home);

    assert.equal(a1, a2);
    assert.equal(b1, b2);
    assert.notEqual(a1, b1);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(workspaceA, { recursive: true, force: true });
    await fs.rm(workspaceB, { recursive: true, force: true });
  }
});

test("expired workspace session rotates while preserving workspace isolation", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "mana-session-home-"));
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "mana-session-expire-"));
  try {
    const first = await resolveSessionId(workspace, home, 0);
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = await resolveSessionId(workspace, home, 0);
    assert.notEqual(first, second);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(workspace, { recursive: true, force: true });
  }
});


test("named sessions are isolated and a proven legacy observation remains accessible",async()=>{
  const {namedSession}=await import("../src/core/state/named-session.js");
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"mana-named-"));
  try{
    const a=path.join(home,"a"),b=path.join(home,"b");await Promise.all([fs.mkdir(a),fs.mkdir(b)]);
    assert.notEqual(await namedSession(a,home,"shared"),await namedSession(b,home,"shared"));
    const legacy=path.join(home,"sessions","shared","results","AAAA");await fs.mkdir(legacy,{recursive:true});
    await fs.writeFile(path.join(legacy,"metadata.json"),JSON.stringify({cwd:a}));
    assert.equal(await namedSession(a,home,"shared"),"shared");assert.notEqual(await namedSession(b,home,"shared"),"shared");
  }finally{await fs.rm(home,{recursive:true,force:true});}
});
