#!/usr/bin/env node
import process from "node:process";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ManaMcpService, type ManaMcpTextResult } from "./handlers.js";

const server = new McpServer({ name: "mana-gate", version: "0.2.0-dev.1" });
const mcpRoot = path.resolve(process.env.MANA_MCP_ROOT ?? process.cwd());
const service = new ManaMcpService(mcpRoot);

function textResult(result: ManaMcpTextResult): { content: Array<{ type: "text"; text: string }>; isError?: boolean } {
  return {
    content: [{ type: "text", text: result.text }],
    ...(result.isError ? { isError: true } : {}),
  };
}

const requestedProfile=process.env.MANA_MCP_PROFILE??"developer";
const profile=requestedProfile==="auto"?(await (await import("../core/context/session-policy.js")).sessionPolicy(mcpRoot)).profile:requestedProfile;
if(!["developer","context","full"].includes(profile))throw Error("Unknown MANA_MCP_PROFILE");
if(profile!=="context")server.tool(
  "mana_run",
  "Run an allow-listed finite developer-tool command through Mana Gate. Destructive/unknown commands are refused and must use the coding agent's normal sandboxed shell path.",
  {
    command: z.string(),
    args: z.array(z.string()).default([]),
    cwd: z.string().optional(),
  },
  async (input) => textResult(await service.run(input)),
);

if(profile!=="developer")server.tool("mana_lookup","Search one project index. Returns bounded matches with sources.",{
  kind:z.enum(["graph","skill","catalog","evidence"]),query:z.string().min(1).max(256),resultId:z.string().max(128).optional(),
},async({kind,query,resultId})=>textResult(await service.lookup(kind,query,resultId)));

if(profile!=="context")server.tool(
  "mana_result_grep",
  "Search a previously stored Mana result using an exact literal pattern. Prefer this over requesting full raw output.",
  {
    resultId: z.string().default("last"),
    pattern: z.string().min(1),
  },
  async ({ resultId, pattern }) => textResult(await service.grep(resultId, pattern)),
);

if(profile!=="context")server.tool(
  "mana_result_around",
  "Return a bounded context window around the first exact literal match in a stored Mana result.",
  {
    resultId: z.string().default("last"),
    pattern: z.string().min(1),
    lines: z.number().int().min(1).max(100).default(20),
  },
  async ({ resultId, pattern, lines }) => textResult(await service.around(resultId, pattern, lines)),
);

if(profile!=="context")server.tool(
  "mana_state",
  "Read Mana's deterministic session state (goal if explicitly provided, latest build status and other verified facts).",
  {},
  async () => textResult(await service.state()),
);

const transport = new StdioServerTransport();
const send = transport.send.bind(transport);
transport.send = async (message) => {
  await send(message);
  if ("result" in message && Array.isArray(message.result.tools)) {
    await service.recordSchemas(message.result.tools).catch(() => console.error("Mana could not meter the tools/list response"));
  }
};
await server.connect(transport);
