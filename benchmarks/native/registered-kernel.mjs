// Benchmark-only wiring. The product CLI, MCP server and package contain no Rust dependency.
import {registerHooks} from "node:module";
const target=new URL("../../dist/core/metrics/tokenizer.js",import.meta.url).href;
const replacement=JSON.stringify(new URL("./kernel-client.mjs",import.meta.url).href);
registerHooks({load(url,context,next){
  if(url===target)return {format:"module",shortCircuit:true,source:"export {countTokens} from "+replacement};
  return next(url,context);
}});
