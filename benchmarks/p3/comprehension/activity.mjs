import path from "node:path";
import {createHash} from "node:crypto";
import {explorationOf} from "../../replay/exploration.mjs";
import {countTokens} from "../../../dist/core/metrics/tokenizer.js";

/** Count text of observed retrieval replies; missing or opaque replies have no asserted cost. */
export async function retrievalCost(rows,activity){
  let tokens=0,calls=0;
  for(const row of rows){
    const i=row.item;
    if(row.type!=="item.completed"||i?.type!=="mcp_tool_call"||i.server!=="mana"||!(["mana_result_grep","mana_result_around"].includes(i.tool)||i.tool==="mana_lookup"&&i.arguments?.kind==="evidence"))continue;
    if(!Array.isArray(i.result?.content)||!i.result.content.every(c=>c.type==="text"&&typeof c.text==="string"))return null;
    calls++;for(const c of i.result.content)tokens+=await countTokens(c.text);
  }
  if(activity.unclassified||calls<activity.recallTargeted+activity.recallGrouped+activity.recallFull)return null;
  return tokens;
}

/** Only count output proven equal to a complete frozen file. Other reads stay explicitly unquantified. */
export async function fullReadCosts(rows,dir,files){
  const key=s=>createHash("sha256").update(process.platform==="win32"?s.toLowerCase():s).digest("hex");
  const known=new Map([...files].map(([rel,text])=>[key(path.resolve(dir,rel)),text]));
  let tokens=0,confirmed=0,unverified=0,windows=0,searches=0,buildAttempts=0;
  const seen=new Set(),normal=s=>s.replaceAll("\r\n","\n").replace(/\n$/,"");
  for(const row of rows){
    const i=row.item;
    if(row.type!=="item.completed"||i?.type!=="command_execution"||!i.id||seen.has(i.id))continue;
    seen.add(i.id);
    const cmd=i.command??"";
    if(/(?:^|[\s"'/\\])(?:mvnw?|gradlew?|npm\s+(?:test|run\s+build))(?:\.cmd)?(?:\s|$)/i.test(cmd))buildAttempts++;
    const e=explorationOf({shell:true,cmd,cwd:i.cwd??dir});
    if(e?.type==="search"){searches++;continue;}
    if(e?.type!=="read")continue;
    if(e.range){windows++;continue;}
    const source=known.get(e.target),out=i.aggregated_output;
    if(i.exit_code===0&&e.certainty==="certain"&&typeof out==="string"&&typeof source==="string"&&normal(out)===normal(source)){
      confirmed++;tokens+=await countTokens(out);
    }else unverified++;
  }
  return {confirmedFullReads:confirmed,confirmedFullReadTokens:tokens,unverifiedReads:unverified,windowedReads:windows,searches,buildAttempts};
}
