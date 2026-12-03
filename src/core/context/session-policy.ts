import {collectSessionStats} from "../metrics/stats.js";
import {resolveSessionId} from "../state/session.js";
import {ResultStore} from "../storage/store.js";

/** Select an existing MCP profile once at startup. Provider totals are never inferred from local estimates. */
export async function sessionPolicy(root:string,store=new ResultStore()){
  const id=await resolveSessionId(root,store.getHome());
  const s=await collectSessionStats(id,store);
  const gross=s.rawTokens-s.returnedTokens,overhead=s.retrievalTokens+s.schemaTokens+s.contextTokens;
  const evidence=s.reducedResults>0&&s.unmeasuredEvents===0;
  return {session:id,observations:s.reducedResults,gross,overhead,net:gross-overhead,
    profile:evidence&&gross>overhead?"developer" as const:"context" as const,
    reason:!evidence?"insufficient-measurements":gross>overhead?"positive-observed-local-net":"native-shell-with-lookup"};
}
