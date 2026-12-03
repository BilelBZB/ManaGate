import { collectSessionStats } from "../metrics/stats.js";
import { resolveSessionId } from "../state/session.js";
import { ResultStore } from "../storage/store.js";

/** Choose the profile once per MCP startup using locally attributable session receipts. */
export async function sessionPolicy(root: string, store = new ResultStore()) {
  const session = await resolveSessionId(root, store.getHome());
  const stats = await collectSessionStats(session, store);
  const gross = stats.rawTokens - stats.returnedTokens;
  const overhead = stats.retrievalTokens + stats.schemaTokens + stats.contextTokens;
  const mcp = stats.mcpBudget;
  const mcpNet = mcp.gross - mcp.overhead;
  // A new connection will expose schemas again. Reserve the last measured cost of a run-capable list.
  let reason = "positive-observed-mcp-net";
  if (stats.unmeasuredEvents || !mcp.observations) reason = "insufficient-measurements";
  else if (mcp.runSchemaCost === undefined) reason = "unpriced-run-schema";
  else if (mcpNet <= mcp.runSchemaCost) reason = "insufficient-mcp-net-for-reconnect";
  return {
    session, observations: stats.reducedResults, gross, overhead, net: gross - overhead,
    mcp: { ...mcp, net: mcpNet },
    profile: reason === "positive-observed-mcp-net" ? "developer" as const : "context" as const,
    reason,
  };
}
