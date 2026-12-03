import {createInterface} from "node:readline";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const decisions=[];
  for(const {raw,candidate,eligible} of JSON.parse(line)){
    const full=await countTokens(raw),compact=await countTokens(candidate);
    decisions.push([full,compact,eligible && compact<full]);
  }
  console.log(JSON.stringify(decisions));
}
