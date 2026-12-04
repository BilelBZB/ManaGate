import { promises as fs } from "node:fs";
import { countTokens } from "../metrics/tokenizer.js";
import { SessionStateStore } from "../state/store.js";
import type { ResultStore } from "../storage/store.js";

/** Token ceiling for the pack injected after a compaction or a resume. */
export const RESUME_PACK_BUDGET = 600;
/** Token ceiling for the pack injected alongside a user prompt. */
export const PROMPT_PACK_BUDGET = 300;

/**
 * Drop whole lines from the end until the text fits `budget` o200k tokens.
 *
 * The lines are ordered by decreasing usefulness, so trimming the tail degrades gracefully: the
 * goal and the recall command survive a tight budget, the file and evidence inventories do not.
 *
 * A token encodes at least one character, so a text no longer than `budget` characters is already
 * within budget. Taking that shortcut keeps the tokenizer index out of a hook that runs in a fresh
 * process on every compaction, which is most of its cost there; a longer text is counted exactly.
 */
async function withinBudget(lines: readonly string[], budget: number): Promise<string> {
  const kept = lines.filter((line) => line.length > 0);
  for (let end = kept.length; end > 0; end--) {
    const text = kept.slice(0, end).join("\n");
    if (text.length <= budget || (await countTokens(text)) <= budget) return text;
  }
  return "";
}

/**
 * A short, factual restatement of the session for a client that just compacted or resumed.
 *
 * Everything here is already in Mana's own ledger: the operator-supplied goal, the branch and
 * commit the checkpoint recorded, the files it nominated, the last build verdict and the handles of
 * evidence still on disk. No command output is reproduced, so nothing a redactor has not already
 * seen can leak, and no file of the project is read.
 *
 * This runs inside a client hook on every compaction, so it does no process work: the branch and
 * commit are quoted as the checkpoint recorded them, not re-read from Git, and a handle is kept on
 * the existence of its stored result rather than by rehashing it. Drift against the working tree
 * stays an explicit `mana resume`, which is allowed to spend that time. Returns the empty string
 * when there is nothing to say.
 */
export async function resumePack(
  sessionId: string,
  store: ResultStore,
  budget = RESUME_PACK_BUDGET,
): Promise<string> {
  const ledger = new SessionStateStore(store.getHome());
  const state = await ledger.read(sessionId);
  const groups = await ledger.recentEvidence(sessionId);
  const live = await Promise.all(
    groups.slice(0, 12).map(async (group) => {
      for (const id of group) {
        const reachable = await fs
          .access(store.paths(sessionId, id).reduced)
          .then(() => true, () => false);
        if (reachable) return id;
      }
      return undefined;
    }),
  );
  const handles = live.filter((id): id is string => id !== undefined).slice(0, 8);
  const checkpoint = state.checkpoint;
  if (!state.goal && !handles.length && !checkpoint) return "";
  const lines = [
    "mana session=" + sessionId + (checkpoint ? " checkpoint=" + checkpoint.createdAt : ""),
    state.goal ? "goal=" + state.goal : "",
    checkpoint
      ? "checkpoint_branch=" + checkpoint.evidence.branch + " commit=" + checkpoint.evidence.commit.slice(0, 12)
      : "",
    checkpoint && Object.keys(checkpoint.evidence.files).length
      ? "checkpoint_files=" + Object.keys(checkpoint.evidence.files).slice(0, 12).join(" ")
      : "",
    state.changedFiles.length ? "changed_files=" + state.changedFiles.slice(0, 12).join(" ") : "",
    state.lastBuild ? "last_build=" + state.lastBuild.status + " result=" + state.lastBuild.resultId : "",
    handles.length ? "evidence=" + handles.join(" ") : "",
    groups.length > handles.length ? "expired_or_older=" + (groups.length - handles.length) : "",
    handles.length
      ? "recall: mana result show " + handles[0] + " | mana context search " + handles[0] + ' --passages "<terms>"'
      : "recall: mana session",
    "drift against the working tree: mana resume",
  ];
  return withinBudget(lines, budget);
}

/** Minimum length of a prompt word distinctive enough to be worth searching evidence for. */
const TERM_MIN_LENGTH = 5;
/** Terms carried into one search, so a long prompt cannot turn into an unbounded query. */
const TERM_LIMIT = 12;

/**
 * Distinctive words of a prompt: long enough to name something, in first-seen order.
 *
 * A word is kept on length alone rather than against a stop list, because the test that matters is
 * applied afterwards — the word has to actually occur in this session's evidence.
 */
function citedTerms(prompt: string): string[] {
  const words = prompt.toLowerCase().match(/[a-z0-9_][a-z0-9_.-]*/g) ?? [];
  const terms: string[] = [];
  for (const word of words) {
    if (word.length < TERM_MIN_LENGTH || terms.includes(word)) continue;
    terms.push(word);
    if (terms.length === TERM_LIMIT) break;
  }
  return terms;
}

/**
 * Evidence this session already holds for the terms of a prompt, or the empty string.
 *
 * A prompt earns an injection only when one of its distinctive words actually appears in an
 * excerpt the existing lexical search returns, so an unrelated question pays for nothing. The
 * excerpts come from redacted evidence under this session's own handles, and never from the
 * working tree.
 */
export async function promptPack(
  sessionId: string,
  store: ResultStore,
  prompt: string,
  budget = PROMPT_PACK_BUDGET,
): Promise<string> {
  const terms = citedTerms(prompt);
  if (!terms.length) return "";
  const query = terms.join(" ").slice(0, 256);
  const { findEvidence } = await import("../retrieval/find.js");
  const found = await findEvidence(store, sessionId, query, "cli").catch(() => undefined);
  const cited = found?.hits.filter((hit) => {
    const excerpt = hit.excerpt.toLowerCase();
    return terms.some((term) => excerpt.includes(term));
  }) ?? [];
  if (!cited.length) return "";
  const lines = [
    "mana evidence for this prompt (" + cited.length + " excerpts, " + found!.searched + " observations searched)",
    ...cited.slice(0, 6).map((hit) => "result " + hit.result + " " + hit.stream + ":" + hit.line + " " + hit.excerpt),
    "recall: mana result show " + cited[0]!.result,
  ];
  return withinBudget(lines, budget);
}
