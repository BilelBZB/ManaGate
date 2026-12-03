import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("MCP negotiates stdio, lists four tools, and reads isolated state", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-stdio-"));
  const server=fileURLToPath(new URL("../src/mcp/server.js",import.meta.url));
  const client=new Client({name:"mana-fixture",version:"1"});
  const transport=new StdioClientTransport({command:process.execPath,args:[server],cwd:temp,
    env:{MANA_HOME:temp,MANA_SESSION_ID:"FIXTURE",MANA_MCP_ROOT:temp}});
  try {
    await client.connect(transport);
    const tools=await client.listTools();
    assert.deepEqual(tools.tools.map(tool=>tool.name).sort(),["mana_result_around","mana_result_grep","mana_run","mana_state"]);
    const state=await client.callTool({name:"mana_state",arguments:{}});
    assert.match(JSON.stringify(state.content),/FIXTURE/);
  } finally { await client.close(); await fs.rm(temp,{recursive:true,force:true}); }
});


test("context profile exposes only bounded lookup and resolves a technical profile",async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-lookup-"));
  const server=fileURLToPath(new URL("../src/mcp/server.js",import.meta.url));
  const client=new Client({name:"lookup-fixture",version:"1"});
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,args:[server],cwd:temp,env:{MANA_HOME:temp,MANA_MCP_PROFILE:"context"}}));
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name),["mana_lookup"]);
    const reply=await client.callTool({name:"mana_lookup",arguments:{kind:"skill",query:"spring"}});
    assert.ok(!reply.isError);assert.match(JSON.stringify(reply.content),/springboot-tdd/);
  }finally{await client.close();await fs.rm(temp,{recursive:true,force:true});}
});

test("auto MCP negotiates only lookup after CLI savings and uses measured schemas on reconnect", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "mana-auto-profile-"));
  const server = fileURLToPath(new URL("../src/mcp/server.js", import.meta.url));
  const { ResultStore } = await import("../src/core/storage/store.js");
  const { namedSession } = await import("../src/core/state/named-session.js");
  const store = new ResultStore(temp);
  const session = await namedSession(temp, temp, "RECONNECT");
  const list = async (profile: string) => {
    const client = new Client({ name: "profile-contract", version: "1" });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], cwd: temp,
        env: { MANA_HOME: temp, MANA_MCP_PROFILE: profile, MANA_MCP_ROOT: temp, MANA_SESSION_ID: "RECONNECT" } }));
      const { tools } = await client.listTools();
      // Ping on the same connection also exercises the shared transport after listing.
      await client.ping();
      return tools.map(tool => tool.name).sort();
    } finally { await client.close(); }
  };
  try {
    const files = await store.create(session, "CC000001");
    await store.writeJson(files.metadata, { source: "cli" });
    await store.writeJson(files.reduced, { kind: "GIT", rawTokenEstimate: 20000, returnedTokenEstimate: 200 });
    assert.deepEqual(await list("auto"), ["mana_lookup"]);
    assert.ok((await list("developer")).includes("mana_run"));
    assert.deepEqual(await list("auto"), ["mana_lookup"]);
    await store.writeJson(files.metadata, { source: "mcp" });
    assert.ok((await list("auto")).includes("mana_run"));
    await store.recordRetrieval(session, "", "pack", "mcp", " context".repeat(20000));
    assert.deepEqual(await list("auto"), ["mana_lookup"]);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
