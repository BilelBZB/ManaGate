export const minimalGuide=[
  "<!-- mana:codex-minimal -->",
  "Use `mana reduce --` for standalone git status/diff/log, rg -n, Maven tests and npm tests. Use `mana recall <id> --grep <text>` for omitted evidence. Run other commands, pipelines and explicit output formats natively. Use --memory before -- in read-only sessions. Keep normal approvals.",
  "<!-- /mana:codex-minimal -->",
].join("\n");

export function addGuide(original:string|null){
  if(original?.includes("<!-- mana:codex-minimal -->"))throw Error("Existing unmanaged Mana instructions");
  const eol=original?.includes("\r\n")?"\r\n":"\n";
  return (original??"")+(original?eol+eol:"")+minimalGuide.replaceAll("\n",eol)+eol;
}

/** Remove only our uniquely identified text, even when the user has edited surrounding instructions. */
export function removeGuide(current:string|null,original:string|null,installed:string){
  if(current===installed)return original;
  if(current===null || !current.includes("<!-- mana:codex-minimal -->")){
    if(current?.includes("<!-- /mana:codex-minimal -->"))throw Error("Mana instructions were edited");
    return current;
  }
  const block=installed.match(/<!-- mana:codex-minimal -->[\s\S]*?<!-- \/mana:codex-minimal -->/)?.[0];
  if(!block)throw Error("Invalid activation journal");
  const start=current.indexOf(block);
  if(start<0||current.indexOf("<!-- mana:codex-minimal -->",start+1)!==-1)throw Error("Mana instructions were edited");
  const suffix=installed.slice(original?.length??0);
  const position=current.indexOf(suffix);
  if(position>=0)return current.slice(0,position)+current.slice(position+suffix.length);
  return current.slice(0,start)+current.slice(start+block.length);
}
