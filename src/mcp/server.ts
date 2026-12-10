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

let witnessed=false;
async function textResult(result: ManaMcpTextResult) {
  if(!result.isError && !witnessed){
    const {witnessMcpUse}=await import("../core/integration/adoption.js");
    await witnessMcpUse(mcpRoot,server.server.getClientVersion()?.name).then(()=>{witnessed=true;},()=>{});
  }
  return {
    content: [{ type: "text" as const, text: result.text }],
    ...(result.isError ? { isError: true } : {}),
  };
}

async function meter(event:Parameters<typeof import("../core/integration/adoption-receipts.js").recordAdoption>[2]){
  if(process.env.MANA_ADOPTION_RECEIPTS!=="1"||profile!=="context")return;
  try {
    const {recordAdoption}=await import("../core/integration/adoption-receipts.js");
    await recordAdoption(mcpRoot,server.server.getClientVersion()?.name,event);
  }catch{console.error("Mana could not record adoption");}
}

const requestedProfile=process.env.MANA_MCP_PROFILE??"developer";
const profile=requestedProfile==="auto"?(await (await import("../core/context/session-policy.js")).sessionPolicy(mcpRoot)).profile:requestedProfile;
if(!["developer","context","full"].includes(profile))throw Error("Unknown MANA_MCP_PROFILE");
if(profile!=="context")server.tool(
  "mana_run",
  "Run an allowed finite command. For refused commands use the normal sandbox and approvals.",
  {
    command: z.string(),
    args: z.array(z.string()).default([]),
    cwd: z.string().optional(),
  },
  async (input) => textResult(await service.run(input)),
);

if(profile!=="developer")server.tool("mana_lookup","Find bounded project matches with sources.",{
  kind:z.enum(["graph","skill","catalog","evidence"]),query:z.string().min(1).max(256),resultId:z.string().max(128).optional(),
},async({kind,query,resultId})=>{
  let success=false;
  try{
    const reply=await textResult(await service.lookup(kind,query,resultId));
    success=!reply.isError;
    return reply;
  }finally{await meter({kind,query,success});}
});

if(profile!=="context")server.tool(
  "mana_result_grep",
  "Find literal matches in stored evidence; patterns adds literals (any match, one call).",
  {
    resultId: z.string().default("last"),
    pattern: z.string().min(1),
    patterns: z.array(z.string().min(1)).max(20).optional(),
  },
  async ({ resultId, pattern, patterns }) => textResult(await service.grep(resultId, [pattern, ...(patterns ?? [])])),
);

if(profile!=="context")server.tool(
  "mana_result_around",
  "Read lines around the first literal match.",
  {
    resultId: z.string().default("last"),
    pattern: z.string().min(1),
    lines: z.number().int().min(1).max(100).default(20),
  },
  async ({ resultId, pattern, lines }) => textResult(await service.around(resultId, pattern, lines)),
);

if(profile!=="context")server.tool(
  "mana_state",
  "Read session goal, build status and verified facts.",
  {},
  async () => textResult(await service.state()),
);

const transport = new StdioServerTransport();
const send = transport.send.bind(transport);
transport.send = async (message) => {
  await send(message);
  if ("result" in message && Array.isArray(message.result.tools)) {
    await meter("schemas");
    await service.recordSchemas(message.result.tools).catch(() => console.error("Mana could not meter the tools/list response"));
  }
};
await server.connect(transport);
