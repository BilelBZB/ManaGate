import {timed,recordTime} from "./profile.js";
type TokenizerModule = typeof import("gpt-tokenizer/encoding/o200k_base");

const ordinaryText={disallowedSpecial:new Set<string>()};
let tokenizerPromise: Promise<TokenizerModule> | undefined;

/** Lazy-loads the relatively heavy BPE tables only after a command has completed. */
function tokenizer(): Promise<TokenizerModule> {
  tokenizerPromise ??= timed("tokenizer.init",()=>import("gpt-tokenizer/encoding/o200k_base"));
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
  return countExact(text,process.env.MANA_CONTEXT_MODE==="minimal");
}

/** Fresh continuity processes use the installed exact rank index, with full BPE fallback. */
export function countHookTokens(text:string){return countExact(text,true);}

async function countExact(text:string,preferIndex:boolean):Promise<number>{
  if(preferIndex && !tokenizerPromise){
    const {countIndexedTokens}=await import("./indexed-tokens.js");
    const value=await timed("tokenizer.indexed",()=>countIndexedTokens(text));
    if(value!==undefined)return value;
  }
  const module = await tokenizer();
  const options=text.includes("<|")?ordinaryText:undefined;
  if(!process.env.MANA_PROFILE_FILE)return module.countTokens(text,options);
  const start=performance.now(),tokens=module.countTokens(text,options);recordTime("tokenizer.encode",performance.now()-start);return tokens;
}
