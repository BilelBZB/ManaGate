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
