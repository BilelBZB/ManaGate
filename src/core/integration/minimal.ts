export const minimalGuide=[
  "<!-- mana:codex-minimal -->",
  "Standalone git status/diff/log, rg -n, Maven/npm tests: `mana reduce --`. Recall: `mana recall <id> --grep <text>`. Read-only: add --memory before --. Keep pipelines, explicit formats and other commands native; preserve approvals.",
  "<!-- /mana:codex-minimal -->",
].join("\n");

/** Fixed context MCP profile; the remaining capabilities are explicit CLI paths. */
export const adoptionHint="Use mana_lookup with kind graph for unfamiliar components, evidence for earlier results, skill for specialist workflows. For large output use mana run -- or mana reduce --. Resume with mana state resume; hand off with mana bridge handoff. Keep small reads, interactive and unsupported commands native. Respect permission denials.";

export function addGuide(original:string|null, client:"codex"|"gemini"|"claude"="codex",check?:string){
  const text=check?minimalGuide.replace(minimalGuide.split("\n")[1]!,adoptionHint+" Guide check: "+check+"."):minimalGuide;
  const guide=text.replaceAll("mana:codex-minimal","mana:"+client+"-minimal");
  if(original?.includes(guide.split("\n")[0]!))throw Error("Existing unmanaged Mana instructions");
  const eol=original?.includes("\r\n")?"\r\n":"\n";
  return (original??"")+(original?eol+eol:"")+guide.replaceAll("\n",eol)+eol;
}

/** Remove only our uniquely identified text, even when the user has edited surrounding instructions. */
export function removeGuide(current:string|null,original:string|null,installed:string,client:"codex"|"gemini"|"claude"="codex"){
  const startMarker="<!-- mana:"+client+"-minimal -->", endMarker="<!-- /mana:"+client+"-minimal -->";
  if(current===installed)return original;
  if(current===null || !current.includes(startMarker)){
    if(current?.includes(endMarker))throw Error("Mana instructions were edited");
    return current;
  }
  const begin=installed.indexOf(startMarker),end=installed.indexOf(endMarker,begin);
  const block=begin>=0&&end>=0?installed.slice(begin,end+endMarker.length):null;
  if(!block)throw Error("Invalid activation journal");
  const start=current.indexOf(block);
  if(start<0||current.indexOf(startMarker,start+1)!==-1)throw Error("Mana instructions were edited");
  const suffix=installed.slice(original?.length??0);
  const position=current.indexOf(suffix);
  if(position>=0)return current.slice(0,position)+current.slice(position+suffix.length);
  return current.slice(0,start)+current.slice(start+block.length);
}
