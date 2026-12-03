import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { countTokens } from "../metrics/tokenizer.js";
import { SessionStateStore } from "../state/store.js";
import { ResultStore } from "../storage/store.js";

/**
 * Select and persist the delivered representation for completed commands. The legacy
 * result-only entry point retains its state rendering until callers supply execution evidence.
 */
export async function finalizeResult(
  result: ManaResult,
  store = new ResultStore(),
  stateStore = new SessionStateStore(store.getHome()),
  execution?:CommandExecution,
): Promise<ManaResult> {
  if(execution) return stateStore.deliver(result,execution,store);
  await stateStore.recordResult(result);
  const header = await stateStore.renderHeader(result.sessionId);
  const text = header ? `${header}\n\n${result.text}` : result.text;
  const finalized: ManaResult = {
    ...result,
    text,
    returnedTokenEstimate: await countTokens(text),
  };
  await store.writeJson(store.paths(result.sessionId, result.resultId).reduced, finalized);
  return finalized;
}
