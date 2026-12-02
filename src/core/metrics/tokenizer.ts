type TokenizerModule = typeof import("gpt-tokenizer/encoding/o200k_base");

let tokenizerPromise: Promise<TokenizerModule> | undefined;

/** Lazy-loads the relatively heavy BPE tables only after a command has completed. */
function tokenizer(): Promise<TokenizerModule> {
  tokenizerPromise ??= import("gpt-tokenizer/encoding/o200k_base");
  return tokenizerPromise;
}

/**
 * Counts tokens with OpenAI's o200k_base BPE instead of a chars/4 approximation.
 *
 * This is exact for models using o200k_base and remains an explicit estimate for
 * providers with another tokenizer. Provider-reported usage remains the source of
 * truth for the final A/B benchmark.
 */
export async function countTokens(text: string): Promise<number> {
  const module = await tokenizer();
  return module.countTokens(text);
}
