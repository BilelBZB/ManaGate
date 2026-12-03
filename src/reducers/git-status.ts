/** Compact contiguous numeric siblings only when both boundary paths reconstruct the whole run. */
function numberedPaths(names:string[]) {
  const part=(name:string)=>/^[\t]([A-Za-z0-9._/-]*?)([0-9]{1,12})([A-Za-z._/-]*)$/.exec(name);
  const rows:string[]=[];
  let folded=false;
  for(let i=0;i<names.length;){
    const first=part(names[i]!);
    let end=i+1;
    if(first){
      while(end<names.length){
        const next=part(names[end]!);
        if(!next||next[1]!==first[1]||next[3]!==first[3]||next[2]!.length!==first[2]!.length||
          Number(next[2])!==Number(first[2])+end-i)break;
        end++;
      }
    }
    if(end-i>=4){
      rows.push(names[i]+" .. "+names[end-1]!.trimStart()+" (step 1, "+(end-i)+" paths)");
      folded=true;
    }else rows.push(...names.slice(i,end));
    i=end;
  }
  return folded?rows:undefined;
}
/** Recognize only the standard untracked section. Keep branch state, conflicts, tracked paths and other sections verbatim. */
export function compactGitStatus(raw:string):string|undefined {
  const lines=raw.split(/\r?\n/),start=lines.indexOf("Untracked files:");
  if(start<0)return;
  let first=start+1;
  while(first<lines.length&&!lines[first]!.startsWith("\t")){
    if(lines[first]!.trim()&&!lines[first]!.trimStart().startsWith("("))return;
    first++;
  }
  let end=first;
  while(end<lines.length&&lines[end]!.startsWith("\t"))end++;
  const count=end-first;
  if(count<4)return;
  const ranges=numberedPaths(lines.slice(first,end));
  const section=ranges?["Untracked files ("+count+"):",...ranges]:
    ["Untracked files ("+count+"; first and last shown):",lines[first],lines[end-1]];
  return [...lines.slice(0,start),...section,...lines.slice(end)].join("\n");
}
