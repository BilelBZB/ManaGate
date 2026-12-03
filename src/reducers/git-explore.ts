const critical=/\b(?:conflict|CONFLICT|warning|error|fatal|fixes|reverts|breaking change|sqlstate)\b/i;
/** Retain every changed line and every file/hunk header. Compact only numbered spans of unchanged context. */
export function compactDiff(raw:string){
  const lines=raw.split("\n"),out:string[]=[];
  let old=0,next=0,inHunk=false,changed=false;
  for(let i=0;i<lines.length;){
    const line=lines[i]!,header=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if(header){old=Number(header[1]);next=Number(header[2]);inHunk=true;}
    else if(line.startsWith("diff ")||line.startsWith("@@@"))inHunk=false;
    else if(inHunk&&line.startsWith(" ")){
      let end=i+1;
      if(!critical.test(line)){
        while(end<lines.length && lines[end]!.startsWith(" ") && !critical.test(lines[end]!))end++;
      }
      const n=end-i;
      if(n>3){
        out.push(line,"[context "+(n-2)+" lines old "+(old+1)+" new "+(next+1)+"; raw "+(i+2)+".."+(end-1)+"]",lines[end-1]!);
        changed=true;
      }else for(let j=i;j<end;j++)out.push(lines[j]!);
      old+=n;next+=n;i=end;continue;
    }else if(inHunk&&line.startsWith("+"))next++;
    else if(inHunk&&line.startsWith("-"))old++;
    out.push(line);i++;
  }
  return changed?out.join("\n"):undefined;
}
function compactLog(raw:string){
  if(!/^commit [0-9a-f]{40,64}(?:[ (\r\n]|$)/.test(raw))return;
  const lines=raw.split(/\r?\n/),out:string[]=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i]!;
    if(line.startsWith("    "))out.push(line.slice(4));
    else if(line.startsWith("Author: ")&&lines[i+1]?.startsWith("Date:"))out.push(line.slice(8)+" | "+lines[++i]!.slice(5).trimStart());
    else if(line)out.push(line);
  }
  return out.join("\n");
}
/** Default human-readable listings only. Keep full commit IDs, detached heads, merge markers, paths and stash messages. */
export function gitExploration(sub:string,raw:string){
  if(sub==="diff")return compactDiff(raw);
  if(sub==="log")return compactLog(raw);
  if(sub==="stash")return raw.replace(/^stash@\{(\d+)\}: (WIP on |On )/gm,"stash@{$1} $2");
  if(sub==="worktree")return raw.replace(/^(.+?) {2,}([a-f0-9]{7,64} (?:\[.*\]|\(detached HEAD\)).*)$/gm,"$1\t$2");
  if(sub==="branch")return raw.replace(/^  ([^\r\n]+)$/gm,"$1");
}
