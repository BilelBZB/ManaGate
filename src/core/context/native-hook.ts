import { promises as fs } from "node:fs";
import { z } from "zod";
import { resolveSessionId } from "../state/session.js";
import { continuitySupport } from "../integration/activate.js";
import { SessionStateStore } from "../state/store.js";
import { ResultStore } from "../storage/store.js";
import { observe } from "../execution/observe.js";
import {timed} from "../metrics/profile.js";
import { countTokens } from "../metrics/tokenizer.js";
import {classifyPipeline} from "../execution/pipeline.js";
import { commandRoute } from "../execution/registry.js";

const event = z.object({
  cwd: z.string(),
  session_id: z.string().min(1),
  hook_event_name: z.string(),
  tool_name: z.string().optional(),
  tool_input: z.unknown().optional(),
  tool_response: z.unknown().optional(),
  duration_ms: z.number().int().min(0).optional(),
  /** `SessionStart`: startup | resume | clear | compact | fork. */
  source: z.string().max(64).optional(),
  /** `UserPromptSubmit`: the text the operator just submitted. */
  prompt: z.string().max(65536).optional(),
});
const shell = z
  .object({
    stdout: z.string(),
    stderr: z.string(),
    isImage: z.literal(false).optional(),
    noOutputExpected: z.literal(false).optional(),
    interrupted: z.literal(false),
    exitCode: z.number().int().optional(),
  })
  .strict();
const command = z.object({ command: z.string().max(4096) });

/** Project hook. It receives completed observations and never starts the captured command. */
export async function nativeHook(
  client: string,
  input: unknown,
  root: string,
  store = new ResultStore(),
  observeOnly=false,
) {
  const parsed = event.safeParse(input);
  if (!parsed.success) return {};
  const data = parsed.data;
  if(observeOnly && (client!=="claude" || data.hook_event_name!=="PostToolUse" || data.tool_name!=="Bash"))return {};
  if (
    (await fs.realpath(data.cwd).catch(() => null)) !==
    (await fs.realpath(root))
  )
    return {};
  // The client's own conversation id decides the Mana session, so two conversations open on one
  // checkout stay apart: each keeps its own evidence, and a compaction in one leaves the other's
  // span pointers valid. A resume carries the same id, so it rejoins its own session. Only
  // `MANA_MISSION_ID`, which `resolveSessionId` honours first, shares a session on purpose.
  const session = await resolveSessionId(root, store.getHome(), undefined, JSON.stringify({session_id: data.session_id}));
  const ledger=new SessionStateStore(store.getHome());
  const keep=async(reason:string)=>{await ledger.countHook(session,client+"."+reason);return {};};
  if (
    ((client === "codex" || client === "claude") &&
      data.hook_event_name === "PreCompact") ||
    (client === "gemini" && data.hook_event_name === "PreCompress")
  ) {
    try{await ledger.checkpoint(session,root,[]);}
    catch(e){await ledger.forgetPresentations(session);if(!(e instanceof Error && e.message.includes("git rev-parse")))throw e;}
    return keep("compaction");
  }
  // Continuity events. Both carry their answer in `additionalContext`, which the client prepends to
  // the turn. An empty pack returns nothing at all, so a hook that has nothing to say costs nothing.
  if (continuitySupport(client).includes(data.hook_event_name)) {
    if (data.hook_event_name === "SessionStart") {
      // Only a context that was just rebuilt needs restating; a fresh start has nothing to restore.
      if (!["compact", "resume"].includes(data.source ?? "")) return keep("session-start-ignored");
      const {resumePack} = await import("./resume-pack.js");
      const pack = await timed("hook.pack",()=>resumePack(session,store));
      if (!pack) return keep("session-start-empty");
      await timed("hook.ledger",()=>ledger.countHook(session,client+".session-start"));
      // What the model is actually charged for this injection, counted exactly, in the ledger.
      await timed("hook.retrieval",()=>store.recordRetrieval(session,"","continuity","cli",pack));
      return {hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: pack}};
    }
    if (!data.prompt) return keep("prompt-empty");
    const {promptPack} = await import("./resume-pack.js");
    const pack = await promptPack(session, store, data.prompt);
    if (!pack) return keep("prompt-unmatched");
    await ledger.countHook(session, client + ".prompt-evidence");
    await store.recordRetrieval(session, "", "continuity", "cli", pack);
    return {hookSpecificOutput: {hookEventName: "UserPromptSubmit", additionalContext: pack}};
  }
  if (
    client !== "claude" ||
    data.hook_event_name !== "PostToolUse" ||
    data.tool_name !== "Bash"
  )
    return {};
  const response = shell.safeParse(data.tool_response),
    request = command.safeParse(data.tool_input);
  if (
    !response.success || !request.success
  )return keep("unsupported-shape");
  if(response.data.stdout.length<2048)return keep("short-output");
  let [executable, ...args] = request.data.command.trim().split(/\s+/);
  if (!/^[a-zA-Z0-9_./:= +@,-]+$/.test(request.data.command)) {
    const verdict = classifyPipeline(request.data.command, "bash");
    if (!verdict.enabled || !verdict.reducer) {
      return keep("pipeline-" + (verdict.candidate ? "unqualified" : verdict.reason));
    }
    ({executable, args} = verdict.reducer);
  }
  if(response.data.stderr !== "")return keep("nonempty-stderr");
  if (!executable || commandRoute({executable,args,cwd:root}).mode==="native") return keep("unregistered-command");
  const ended = Date.now();
  const observation = await observe(
    {
      executable,
      args,
      stdout: response.data.stdout,
      stderr: "",
      exitCode: response.data.exitCode ?? null,
      timedOut: false,
      startedAt: new Date(ended - (data.duration_ms ?? 0)).toISOString(),
      finishedAt: new Date(ended).toISOString(),
    },
    root,
    session,
    store,
    data.session_id,observeOnly,
  );
  if(observeOnly)return keep("simulated");
  const original = await countTokens(response.data.stdout);
  if (observation.returnedTokenEstimate >= original) {
    await new SessionStateStore(store.getHome()).markNotPresented(session,observation.resultId);
    const paths = store.paths(session, observation.resultId);
    const canonical = await store.readReduced(session, observation.resultId);
    if (canonical?.delivery)
      await store.writeJson(paths.reduced, {
        ...canonical,
        delivery: { ...canonical.delivery, tokens: original, headerTokens: 0 },
      });
    return keep("no-token-benefit");
  }
  await ledger.countHook(session,client+".replaced");
  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      updatedToolOutput: { ...response.data, stdout: observation.text },
    },
  };
}
